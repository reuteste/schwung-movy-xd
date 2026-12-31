/* The per-set UI-only state: tonic, scale, mode, pad layout, per-track octave
 * and track mutes. Kept apart from the engine's own serialization because the
 * engine knows nothing about any of it — it is ferried in its own JSON file
 * alongside the state blob. */

import { TRACK_COUNT } from '../track/ref.js';
import { keyboardState, resetChordSettings, resetOctaves, OCT_MIN, OCT_MAX, SOURCE_BUILD } from '../keyboard/state.js';
import { buildSnapshot, resetBuild, restoreBuild } from '../keyboard/build-chords.js';
import { MODE_NAMES, layoutNames, LAYOUT_CHORDS } from '../keyboard/layouts.js';
import { SCALES } from './scales.js';
import { mutesSnapshot, restoreMutes, resetTrackMutes } from '../mixer/track-mutes.js';
import { seqState } from './state.js';
import { seqCmd } from './engine.js';
import { readPrefDefaultQuant } from './prefs.js';
import { macroSnapshot, restoreMacros, resetMacros } from '../macro/macros.js';
import { resetMacroList } from '../macro/macro-ranges.js';
import { resetMapMode } from '../macro/map-mode.js';
import { resetPunch } from '../punch/punch-state.js';
import { trackTypeSnapshot, restoreTrackTypes, resetTrackTypes } from '../track/track-type.js';
import { audioInputSnapshot, restoreAudioInputs } from '../track/audio-input.js';
import { pressureSnapshot, restorePressure } from '../track/pad-pressure.js';
import { chordsSnapshot, restoreChords, resetChords } from '../keyboard/chords.js';

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number =>
    typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v | 0)) : dflt;

/** A setting for each track, from one per track or one for all of them. */
const perTrack = (v: unknown, hi: number): number[] =>
    Array.from({ length: TRACK_COUNT }, (_, t) => clampInt(Array.isArray(v) ? v[t] : v, 0, hi, 0));

/** JSON of the persisted UI state. The chains are not in it: they are
 *  chains.json's, which the engine writes (set-load.ts restores them). */
export function serializeUiState(): string {
    return JSON.stringify({
        // `root` is kept as track 0's absolute base so an older build reading a
        // newer file still lands on a sane note.
        root:   keyboardState.octave[0] * 12 + keyboardState.rootPc,
        rootPc: keyboardState.rootPc,
        scale:  keyboardState.scale,
        mode:   keyboardState.mode,
        layout: keyboardState.layout,
        chordPads: keyboardState.chordPads.slice(),
        chordRows: keyboardState.chordRows.slice(),
        chordSource: keyboardState.chordSource.slice(),
        voicing: keyboardState.voicing.slice(),
        build:  buildSnapshot(),
        oct:    keyboardState.octave.slice(),
        mutes:  mutesSnapshot(),
        defaultQuant: seqState.defaultQuant,
        macros: macroSnapshot(),
        trackTypes: trackTypeSnapshot(),
        audioInput: audioInputSnapshot(),
        pressure: pressureSnapshot(),
        chords: chordsSnapshot(),
    });
}

/** Apply a serialized UI-state blob (tolerant of missing/invalid fields). */
export function applyUiState(blob: string): void {
    try {
        const o = JSON.parse(blob);
        if (Array.isArray(o.oct)) {
            for (let t = 0; t < TRACK_COUNT; t++)
                keyboardState.octave[t] = clampInt(o.oct[t], OCT_MIN, OCT_MAX, 4);
            keyboardState.rootPc = ((clampInt(o.rootPc, -1e6, 1e6, 0) % 12) + 12) % 12;
        } else if (typeof o.root === 'number') {
            // Blob written before the tonic/octave split: one absolute note
            // carried both, so derive the tonic and give every track that octave.
            const r = clampInt(o.root, 0, 103, 48);
            keyboardState.rootPc = r % 12;
            const oct = clampInt(Math.floor(r / 12), OCT_MIN, OCT_MAX, 4);
            for (let t = 0; t < TRACK_COUNT; t++) keyboardState.octave[t] = oct;
        }
        keyboardState.scale  = clampInt(o.scale,  0, SCALES.length - 1, keyboardState.scale);
        keyboardState.mode   = clampInt(o.mode,   0, MODE_NAMES.length - 1, 0);
        /* 0.39.0 had one LAYOUT, ROWS, SOURCE and VOICING for the whole Set:
         * its Chords layout becomes every track's chord pads. */
        const layout = clampInt(o.layout, 0, layoutNames(keyboardState.mode).length - 1, 0);
        const old = layout === LAYOUT_CHORDS;
        keyboardState.layout = old ? 0 : layout;
        keyboardState.chordPads = perTrack(o.chordPads ?? (old ? 1 : 0), 1);
        keyboardState.chordRows = perTrack(o.chordRows, 2);
        keyboardState.chordSource = perTrack(o.chordSource, SOURCE_BUILD);
        restoreBuild(o.build);
        keyboardState.voicing = perTrack(o.voicing, 5);
        if (o.mutes) restoreMutes(o.mutes);
        restoreMacros(o.macros);
        resetPunch();
        restoreTrackTypes(o.trackTypes);
        restoreAudioInputs(o.audioInput);
        restorePressure(o.pressure);
        restoreChords(o.chords);
        /* Absent = a set written before this feature, or a brand new one. Both
         * adopt the machine default rather than snapping to zero — that is the
         * whole point of keeping it outside the set. */
        applyDefaultQuant(typeof o.defaultQuant === 'number'
            ? clampInt(o.defaultQuant, 0, 100, readPrefDefaultQuant())
            : readPrefDefaultQuant());
    } catch { /* corrupt file → keep defaults */ }
}

/* The engine needs the default to stamp clips as they are created, so every
 * path that resolves it also pushes it. */
function applyDefaultQuant(pct: number): void {
    seqState.defaultQuant = pct;
    seqCmd('dq ' + pct);
}

/* Defaults match init(): C tonic, Major, Chromatic/4ths, C3 on every track. */
export function resetUiState(): void {
    keyboardState.rootPc = 0;
    keyboardState.scale = 0;
    keyboardState.mode = 0;
    keyboardState.layout = 0;
    resetChordSettings();
    resetBuild();
    resetOctaves();
    resetTrackMutes();
    resetMacros(); resetMacroList(); resetMapMode(); resetPunch();
    resetTrackTypes();
    restoreAudioInputs(null);
    restorePressure(null);
    resetChords();
    applyDefaultQuant(readPrefDefaultQuant());
}
