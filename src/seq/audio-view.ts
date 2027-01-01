/* audio-view.ts — an AUDIO track's waveform screen, as data (R5).
 *
 * The selected clip's whole take across the screen; the region the clip plays
 * (seq/audio-clip-page.ts START / LENGTH) drawn solid, the rest dimmed. The
 * playhead is where in the take the clip reads now: its loop position, sped
 * up by PITCH and turned round by REVERSE, as the engine reads it
 * (seq-core engine/audio.rs `audio_position`), or a held pad's repeat. */

import { seqState } from './state.js';
import { audioWave } from './audio-track.js';
import { audioClipSettings, audioRegionLen, audioRegionStart } from './audio-clip-state.js';
import { audioSliceStart } from './audio-cuts.js';

const TICKS_PER_STEP = 24; // mirror of seq-core

export type AudioLayout = { cols: number[]; region: [number, number] };

/** The take's length in steps: the file's, or the clip while it records. */
function takeSteps(track: number, slot: number): number {
    const w = audioWave(track, slot);
    return w ? (w.steps || seqState.loopStart + seqState.lenSteps) : 0;
}

/** Columns 0-255 (or `none` past the take) and the region's columns [x0, x1). */
export function audioLayout(track: number, slot: number, width: number, none: number): AudioLayout | null {
    const w = audioWave(track, slot);
    const steps = takeSteps(track, slot);
    if (!w || steps <= 0) return null;
    const n = w.peaks.length;
    const cols = new Array(width).fill(none);
    for (let x = 0; x < width; x++) {
        const i0 = Math.floor((x / width) * n);
        const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / width) * n));
        let m = 0;
        for (let i = i0; i < Math.min(n, i1); i++) m = Math.max(m, w.peaks[i]);
        cols[x] = m;
    }
    const s0 = audioRegionStart();
    const x0 = Math.floor((s0 / steps) * width);
    const x1 = Math.max(x0 + 1, Math.ceil(((s0 + audioRegionLen()) / steps) * width));
    return { cols, region: [x0, Math.min(width, x1)] };
}

/* A held pad's slice repeat (seq/audio-pads.ts), mirrored here so the
 * playhead and the pads show it: steps of the take, and the master tick it
 * was pressed on. */
let repeat: { start: number; len: number; tick: number } | null = null;

export function setAudioRepeat(r: { start: number; len: number; tick: number } | null): void { repeat = r; }

/** Where the playing selected clip reads its take, in steps; -1 when it is
 *  not the selected clip, does not play, or a one-shot has played (STEPS:
 *  the slice sounding). */
export function audioTakePos(track: number): number {
    const st = seqState.session[track];
    /* STEPS and HITS: the slice sounding, at its start, the transport running or not. */
    const c = audioClipSettings();
    if (c.steps) return c.sounding < 0 || c.slLen <= 0 ? -1 : audioSliceStart(c.sounding);
    if (!st || st.playing < 0 || st.playing !== st.selected) return -1;
    const steps = takeSteps(track, st.selected);
    const len = (c.oneshot ? audioRegionLen() : seqState.lenSteps) * TICKS_PER_STEP;   // KEYS: its part, not the pattern
    if (steps <= 0 || len <= 0) return -1;
    const a = audioClipSettings();
    // Tape: the take runs at the pitch's speed. WARP: at the clip's. RATE moves both.
    const speed = Math.pow(2, a.rate + (a.warp > 0 ? 0 : a.cents / 1200));
    if (repeat) {
        const r = repeat.len * TICKS_PER_STEP;
        let p = (Math.max(0, seqState.engineTick - repeat.tick) * speed) % r;
        if (a.reverse) p = r - 1 - p;
        return repeat.start + p / TICKS_PER_STEP;
    }
    const rel = Math.max(0, seqState.posTick - seqState.loopStart * TICKS_PER_STEP);
    const sped = rel * speed;
    if (a.oneshot && sped >= len) return -1;
    let inRegion = sped % len;
    if (a.reverse) inRegion = len - 1 - inRegion;
    return audioRegionStart() + inRegion / TICKS_PER_STEP;
}

/** The same as a screen column; -1 when nothing plays. */
export function audioPlayX(track: number, width: number): number {
    const st = seqState.session[track];
    const steps = st ? takeSteps(track, st.selected) : 0;
    const at = audioTakePos(track);
    return at < 0 || steps <= 0 ? -1 : Math.min(width - 1, Math.floor((at / steps) * width));
}

export function audioTakeLength(track: number): number {
    const st = seqState.session[track];
    return st ? takeSteps(track, st.selected) : 0;
}
