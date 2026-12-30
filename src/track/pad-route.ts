/* Handing live pad input to the engine, so a movy track's notes stop costing a
 * blocking param write each.
 *
 * A host track's pad note is one non-blocking `shadow_send_midi_to_dsp`. A movy
 * track has no shadow slot, so every note went out as a BLOCKING engine param
 * write — 2.12 ms of IPC per tick on device against 0.30 ms for a host track,
 * and it multiplies with chords because it blocks.
 *
 * The shim already delivers pad notes to the overtake DSP on the audio thread
 * (`schwung_shim.c:6950`; confirmed by probe on real presses), so the engine can
 * answer them itself. This module keeps the engine's copy of the pad→pitch map
 * current; the mapping itself stays here, where scale, octave, layout and drum
 * lane live.
 *
 * **Pushed by comparison, not by event.** The map is compared each tick and sent
 * only when it differs from what was last sent. Enumerating the things that
 * change it — track switch, octave, root, scale, layout, drum lane, module
 * change — is a list that would silently rot; comparing the actual value cannot.
 * What is compared first is what the 32 pads are read FROM — the chain, and the
 * rack or the keyboard's own pad map, which are new objects when they change —
 * so writing the map out is left for the ticks where one of them did.
 */

import { appState, synthModelOf } from '../app/state.js';
import { drumNoteOfPhys, drumShiftSelect } from '../keyboard/drum-grid.js';
import { seqState } from '../seq/state.js';
import { PAD_MIN } from '../seq/constants.js';
import { padPitch } from '../seq/pads.js';
import { padsPlayNotes } from '../seq/router-pads.js';
import type { DrumConfig } from '../types/param.js';
import { chainInstance } from './ref.js';
import { noteDest, trackIsMono } from './track-type.js';
import { chordSlotAt, layoutOf, padMapFor } from '../keyboard/state.js';
import { LAYOUT_CHORDS } from '../keyboard/layouts.js';
import { chordNotes } from '../keyboard/chords.js';
import { chordRecActive, chordRecFollow } from '../keyboard/chord-pads.js';
import { accentHeld } from '../seq/line-lent.js';
import { padsTaken } from '../seq/pads-taken.js';
import { resetPressureSync, syncPressure } from './pad-pressure.js';

const PAD_COUNT = 32;

/* What the engine currently believes. Empty until the first push. */
let pushed = '';
let pushedVel = '';

/* What `pushed` was written from: the chain, and the rack (drum) or pad map
 * (melodic) its notes came from. `null` = write the map out and compare it. */
let fromChain = -1;
let fromNotes: DrumConfig | Int16Array | null = null;

/* The active track's drum rack, or null when its synth is melodic. Read from
 * the SYNTH slot like every other drum question, so browsing an
 * FX page cannot change what a pad plays. */
export function drumConfigFor(track: number): DrumConfig | null {
    return synthModelOf(track)?.getDrumConfig() ?? null;
}

/** The chain that plays the active track's pads. `-1` = the UI keeps pads
 *  (host track, no movy chain selected, or the pads are not playing notes at
 *  all — in Session view they are the clip grid, and the engine cannot see a UI
 *  mode, so launching a clip sounded the synth underneath it).
 *
 *  A drum track maps its pads through the RACK, not the keyboard: the note a
 *  drum pad plays is a pad address. Sending the melodic map here is what made
 *  one press sound twice — the UI's kick and the engine's chromatic note, which
 *  on a 36-based rack is another pad entirely.
 *
 *  Shift on a drum track makes the pads a selector, and whether the selected pad
 *  also sounds is a per-module decision the UI holds — so the pads go back to
 *  the UI for as long as Shift is down. It is pushed on the tick that sees the
 *  button, so pressing Shift and a pad inside one tick period (~5-15 ms) can
 *  still let the engine answer the press; holding Shift first, as the gesture
 *  is played, cannot. */
function padChain(t: number, drum: DrumConfig | null): number {
    /* A held button the engine cannot see takes the pads back on a drum track
     * for as long as it is down: Shift makes them a SELECTOR, Mute makes the
     * press a per-voice MUTE. Both are silent actions, and silence has to be
     * decided HERE — the engine builds the live note on the audio thread, so a
     * `return` in the UI's pad handler arrives after it has already sounded.
     *
     * Shift's timing caveat applies to Mute too: this is pushed on the tick that
     * sees the button, so a button and a pad landing inside one tick period
     * (~5-15 ms) can still let the engine answer. Holding the button first, as
     * both gestures are played, cannot. */
    const shiftSelect  = drumShiftSelect(appState.shiftHeld, drum);
    const muteGesture  = appState.muteHeld && drum !== null;
    /* A screen that swallows pad presses in the UI (the track menu with its
     * SELECT TYPE preview, the rename keyboard): no answer from the engine. */
    const owns = padsPlayNotes() && !shiftSelect && !muteGesture && !padsTaken();
    return owns ? chainInstance(noteDest(t)) : -1;
}

/** The map string for the active track: the chain, then a note per pad. */
function buildMap(t: number, drum: DrumConfig | null, chain: number): string {
    const parts: (string | number)[] = [chain];
    for (let i = 0; i < PAD_COUNT; i++) {
        const pad = PAD_MIN + i;
        const slot = drum ? -1 : chordSlotAt(t, i);
        parts.push(chain < 0 ? -1
            : drum ? drumNoteOfPhys(pad, PAD_MIN, drum)
            : slot >= 0 ? chordEntry(t, slot)
            : padPitch(t, pad, PAD_MIN));
    }
    return parts.join(',');
}

/* A chord pad (R9): its notes as `60+64+67`, the lowest only on a MONO track.
 * Shift silences it — Shift + a chord pad turns CHORD REC on or off, and the
 * engine cannot see Shift. An empty pad is dead. */
function chordEntry(t: number, slot: number): string | number {
    /* CHORD REC: a chord pad is where the notes go, not something to hear. */
    if (appState.shiftHeld || chordRecActive()) return -1;
    const notes = chordNotes(t, slot);
    if (notes.length === 0) return -1;
    return trackIsMono(t) ? notes[0] : notes.join('+');
}

/** True when the ENGINE is answering pads for this track, so the UI must not
 *  also send them — two sources would double-trigger every note. */
export function engineOwnsPads(track: number): boolean {
    return pushed !== '' && pushed.startsWith(chainInstance(noteDest(track)) + ',');
}

/** Push the map and Full Velocity if either changed. Called once per tick;
 *  cheap when nothing moved.
 *
 *  Full Velocity (and ACCENT held on a MONO track) travels with the map because it belongs to the note the ENGINE
 *  builds: for a movy track the UI sends no pad notes at all, so applying it
 *  only where the UI sends (midi/router.ts) left the toggle working on host
 *  tracks and doing nothing anywhere else. Pushed by comparison for the same
 *  reason as the map — including the first push, which states the value rather
 *  than assuming the engine's default. */
export function syncPadRoute(send: (key: string, value: string) => void): void {
    const t = appState.activeTrack.index;
    const drum = drumConfigFor(t);
    chordRecFollow(t, drum !== null);
    const chain = padChain(t, drum);
    /* Chord pads carry notes of their own (chordEntry), so that layout is
     * written out every tick. */
    const notes = drum ?? (layoutOf(t) === LAYOUT_CHORDS ? null : padMapFor(t));
    if (notes === null || notes !== fromNotes || chain !== fromChain) {
        fromNotes = notes;
        fromChain = chain;
        const next = buildMap(t, drum, chain);
        if (next !== pushed) {
            pushed = next;
            send('padmap', next);
        }
    }
    const vel = seqState.fullVelocity || accentHeld() ? '1' : '0';
    if (vel !== pushedVel) {
        pushedVel = vel;
        send('padvel', vel);
    }
    /* After the map: a track change ends the old track's pressure in the old
     * track's terms. */
    syncPressure(send, t);
}

/** Forget the pushed state. Used on teardown and engine reload — a re-dlopened
 *  engine has no map, and believing otherwise would leave pads dead. */
/** Teardown: take the pads back from the engine. A changed map makes it close
 *  every pad note it still holds (`drain_held`), so a pad held through Close
 *  Movy is released on its chain — and on anything a MIDI Out module behind
 *  it feeds — before the engine is unloaded. */
export function releasePadRoute(send: (key: string, value: string) => void): void {
    pushed = [-1, ...new Array(PAD_COUNT).fill(-1)].join(',');
    fromNotes = null;
    send('padmap', pushed);
}

export function resetPadRoute(): void {
    pushed = '';
    pushedVel = '';
    fromNotes = null;
    resetPressureSync();
}
