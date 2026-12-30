/* A third, tiny domain: set-level state that lives in the UI rather than in
 * the engine or in schwung.
 *
 * Root note and scale are musical settings the design puts in scope, but they
 * live in keyboardState and are persisted through seq/ui-state.ts — so neither
 * an engine snapshot nor a chain-param write can restore them. Rather than let
 * those knobs record an entry that silently does nothing, they get a named
 * field here with an explicit reader and writer.
 *
 * Deliberately a closed list. A generic "any UI field" mechanism would let
 * view state (which page is open, which pad is focused) become undoable by
 * accident, and design §1 excludes exactly that. */

import { keyboardState } from '../keyboard/state.js';
import { mutesSnapshot, restoreMutes } from '../mixer/track-mutes.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';
import { seqState } from '../seq/state.js';
import { seqCmd } from '../seq/engine.js';
import { writePrefDefaultQuant } from '../seq/prefs.js';

import { writeSoundField } from '../sound/sound-menu.js';
import { macroMapSnapshot, restoreMacroMap } from '../macro/macros.js';
import { trackTypeSnapshot, restoreTrackTypes } from '../track/track-type.js';
import { audioInputSnapshot, restoreAudioInputs } from '../track/audio-input.js';
import { pressureSnapshot, restorePressure } from '../track/pad-pressure.js';
import { chordsSnapshot, restoreChords } from '../keyboard/chords.js';
import { padsSnapshot, restorePads } from '../keyboard/pads-mode.js';
export type UiField = 'rootPc' | 'scale' | 'mutes' | 'defaultQuant' | 'sound' | 'macros' | 'tracktype' | 'chords' | 'audioinput' | 'pressure' | 'pads';

export function readUiField(f: UiField): string {
    if (f === 'rootPc') return String(keyboardState.rootPc);
    if (f === 'mutes') return JSON.stringify(mutesSnapshot());
    if (f === 'defaultQuant') return String(seqState.defaultQuant);
    if (f === 'macros') return macroMapSnapshot();
    if (f === 'tracktype') return JSON.stringify(trackTypeSnapshot());
    if (f === 'chords') return JSON.stringify(chordsSnapshot());
    if (f === 'audioinput') return JSON.stringify(audioInputSnapshot());
    if (f === 'pressure') return JSON.stringify(pressureSnapshot());
    if (f === 'pads') return JSON.stringify(padsSnapshot());
    return String(keyboardState.scale);
}

export function writeUiField(f: UiField, v: string): void {
    /* Solo bookkeeping: which track is soloed and the user's own mutes held
     * underneath it. The engine holds the DERIVED mutes and a seq snapshot
     * restores those; this is the half that lives only in movy, and without it
     * an undo would leave the two disagreeing — a latched solo over mutes that
     * no longer match it. */
    /* A whole track sound (sound/sound-menu.ts): `{t, rec}`. */
    if (f === 'sound') { writeSoundField(v); markUiStateDirty(); return; }
    /* The macros' mappings and CCs (macro/macros.ts); values are not undone. */
    if (f === 'macros') { restoreMacroMap(v); markUiStateDirty(); return; }
    /* Every track's TYPE and NOTES TO (track/track-type.ts). */
    /* Every track's chord pads (keyboard/chords.ts). */
    if (f === 'chords') {
        try { restoreChords(JSON.parse(v)); } catch {}
        markUiStateDirty();
        return;
    }
    if (f === 'audioinput') {
        try { restoreAudioInputs(JSON.parse(v)); } catch {}
        markUiStateDirty();
        return;
    }
    if (f === 'pressure') {
        try { restorePressure(JSON.parse(v)); } catch {}
        markUiStateDirty();
        return;
    }
    /* Every track's PADS, and BUILD's stored sets (keyboard/pads-mode.ts). */
    if (f === 'pads') {
        try { restorePads(JSON.parse(v)); } catch {}
        markUiStateDirty();
        return;
    }
    if (f === 'tracktype') {
        try { restoreTrackTypes(JSON.parse(v)); } catch {}
        markUiStateDirty();
        return;
    }
    if (f === 'mutes') {
        try { restoreMutes(JSON.parse(v)); } catch {}
        markUiStateDirty();
        return;
    }
    const n = Number(v);
    if (!isFinite(n)) return;
    /* The engine consumes the default (it stamps clips on creation) but does
     * not persist it, and the prefs file is what carries it into the next new
     * set — so all three have to move together. */
    if (f === 'defaultQuant') {
        const q = Math.max(0, Math.min(100, n));
        seqState.defaultQuant = q;
        seqCmd('dq ' + q);
        writePrefDefaultQuant(q);
        markUiStateDirty();
        return;
    }
    if (f === 'rootPc') keyboardState.rootPc = n;
    else keyboardState.scale = n;
    markUiStateDirty();
}
