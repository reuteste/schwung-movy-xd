/* The volume knob with no track held. It drives the engine's master stage
 * (`mfx:vol`, master_chain.rs).
 *
 * Same ladder and feel as hold-track+volume (one detent, one dB), topped at
 * unity: the stage clamps there, and a master that boosts would only meet the
 * limiter. The value lives in prefs.json (seq/prefs.ts says why), written once
 * per gesture on release rather than per detent. */

import { mlog } from '../log.js';
import { paramSet } from '../host/param.js';
import { readPrefMasterVolume, writePrefMasterVolume } from '../seq/prefs.js';
import { ampToIdx, dbFrac, idxToAmp } from './db-ladder.js';

const TOP = ampToIdx(1);
const UNITY_DB = 0;

/* The level itself, not a ladder index: the knob walks the ladder one dB a
 * detent, the master MIX page's MASTER cell sets it continuously, and both
 * must leave the other where it put it. -1 = not read from prefs yet. */
let level = -1;
let touched = false;
let unsaved = false;
let changedMs = 0;

function amp(): number {
    if (level < 0) level = Math.min(1, Math.max(0, readPrefMasterVolume()));
    return level;
}

/** The master level (linear, 0..1). */
export function masterVolumeAmp(): number { return amp(); }

/** Set the master level from anywhere but the knob (the master MIX page).
 *  Saved to prefs once it has stopped moving (`masterVolumeFlush`). */
export function setMasterVolumeAmp(a: number, nowMs: number = Date.now()): void {
    const v = Math.min(1, Math.max(0, Number(a) || 0));
    if (v === amp()) return;
    level = v;
    paramSet('mfx:vol', v.toFixed(4));
    unsaved = true;
    changedMs = nowMs;
}

/* Per tick: a page-driven change is written to prefs a second after the last
 * one — a knob turn there has no release this module hears. */
export function masterVolumeFlush(nowMs: number): void {
    if (unsaved && !touched && nowMs - changedMs >= 1000) {
        writePrefMasterVolume(amp());
        unsaved = false;
    }
}

/* Every engine (re)boot: a re-dlopened engine starts at unity. */
export function pushMasterVolume(set: (key: string, value: string) => void): void {
    set('mfx:vol', amp().toFixed(4));
}

/* CC 79 with no track held. True when the value moved. */
export function masterVolumeKnob(d2: number): boolean {
    const delta = d2 >= 1 && d2 <= 63 ? d2 : d2 >= 65 ? d2 - 128 : 0;
    if (delta === 0) return false;
    level = idxToAmp(Math.min(TOP, Math.max(0, ampToIdx(amp()) + delta)));
    paramSet('mfx:vol', amp().toFixed(4));
    unsaved = true;
    mlog('mastervol d=' + delta + ' v=' + amp().toFixed(4));
    return true;
}

export function masterVolumeTouch(on: boolean): void {
    touched = on;
    if (!on && unsaved) {
        writePrefMasterVolume(amp());
        unsaved = false;
    }
}

/* The slider while the knob is touched, on the track gesture's renderer. */
export function masterVolumeOverlay():
    { title: string; value: number; frac: number; unityFrac: number } | null {
    if (!touched) return null;
    return { title: 'MASTER VOLUME', value: amp(), frac: dbFrac(amp(), UNITY_DB), unityFrac: 1 };
}

export function resetMasterVolume(): void {
    level = -1;
    touched = false;
    unsaved = false;
}
