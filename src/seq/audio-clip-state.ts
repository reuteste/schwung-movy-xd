/* audio-clip-state.ts — the selected audio clip's settings (R5): what the
 * engine reports, what the clip page and the pads write, and the region the
 * clip plays.
 *
 * The engine reports them as `acl=<gain>,<cents>,<rev>,<mode>,<off>,<warp>,
 * <grain>,<flux>,<sl start>,<sl len>,<sounding>,<slices>,<sens>,<size>,
 * <filter type>,<cutoff>,<reso>,<env>,<decay>,<loop>,<rate>,<rtrg>,<rtim>,<hits>`; a value written here wins
 * over a report for a moment, so the display does not jump back while the
 * engine catches up. The engine's MODE has four values: 0 LOOP, 1 KEYS, and
 * SLICE as 2 (cut into 16 equal slices) or 3 (at its recording's hits, 16 at
 * most). <hits> says the same in LOOP, for the places its notes jump to, and
 * is kept in every mode.
 *
 * The region: a LOOP or KEYS clip plays its loop window, which starts on a
 * bar, plus `offset` steps. A STEPS clip cuts its own slice region into 16
 * slices (seq-core engine/audio_steps.rs), and its loop window is the
 * pattern's, as on a drum track. */

import { seqCmd } from './engine.js';
import { noteLocalWrite } from './local-writes.js';
import { seqState } from './state.js';
import { MODE_KEYS, MODE_SLICE } from './audio-knobs.js';

export type AudioClipSettings = { gain: number; cents: number; reverse: boolean; oneshot: boolean; steps: boolean;
                                  offset: number; warp: number; grain: number; flux: number;
                                  slStart: number; slLen: number; sounding: number;
                                  hits: boolean; slices: number; sens: number;
                                  size: number; fType: number; cutoff: number; reso: number; env: number; decay: number; looped: boolean;
                                  rate: number; rtrg: number; rtim: number };

export const MODES = ['LOOP', 'KEYS', 'SLICE'];
/* The engine's two kinds of SLICE. */
const EQUAL = 2, HITS = 3;
const SLICES = 16;
/** SIZE in ms, from long to short; 0 = FULL, to the end of the slice (seq-core clip.rs SIZES_MS). */
export const SIZES_MS = [0, 500, 400, 300, 250, 200, 150, 120, 100, 80, 60, 50, 40, 30, 25, 20, 15, 12, 10, 8, 6, 5, 4, 3, 2, 1];
const DEFAULTS: AudioClipSettings = { gain: 0, cents: 0, reverse: false, oneshot: false, steps: false, offset: 0, warp: 0,
                                      grain: 60, flux: 20, slStart: 0, slLen: 0, sounding: -1,
                                      hits: false, slices: SLICES, sens: 5,
                                      size: 0, fType: 0, cutoff: 80, reso: 20, env: 0, decay: 40, looped: false,
                                      rate: 0, rtrg: 0, rtim: 0 };
const STEPS_PER_BAR = 16;
const HOLD_MS = 500;

let clip: AudioClipSettings = DEFAULTS;
let wroteAt = -1e9;

/** `acl=`: the watched audio clip's settings. */
export function audioClipStatus(val: string, nowMs = Date.now()): void {
    const [g, c, r, o, f, w, gr, fx, ss, sl, snd, n, se, sz, ft, cu, re, en, de, lo, ra, rg, rm, hi] = val.split(',').map(Number);
    const or = (v: number, d: number): number => (Number.isFinite(v) ? v : d);
    const sounding = Number.isFinite(snd) ? snd : -1;
    const slices = Number.isFinite(n) ? n : SLICES;
    /* While a write settles, only what the engine alone works out is taken:
     * the slice sounding, and the count of a clip cut at its hits (a turn of SLICES moves it,
     * and the marks already follow `ahs=`). */
    if (nowMs - wroteAt < HOLD_MS) { clip = { ...clip, sounding, slices }; return; }
    clip = { gain: g || 0, cents: c || 0, reverse: r === 1, oneshot: o === 1, steps: o >= EQUAL, offset: f || 0, warp: w || 0,
             grain: gr || DEFAULTS.grain, flux: Number.isFinite(fx) ? fx : DEFAULTS.flux,
             slStart: ss || 0, slLen: sl || 0, sounding, hits: o === HITS || hi === 1, slices,
             sens: se >= 1 && se <= 9 ? se : DEFAULTS.sens,
             size: or(sz, DEFAULTS.size), fType: or(ft, DEFAULTS.fType), cutoff: or(cu, DEFAULTS.cutoff),
             reso: or(re, DEFAULTS.reso), env: or(en, DEFAULTS.env), decay: or(de, DEFAULTS.decay), looped: lo === 1,
             rate: or(ra, 0), rtrg: or(rg, 0), rtim: or(rm, 0) };
}

export function audioClipSettings(): AudioClipSettings { return clip; }

/** MODE: LOOP, KEYS or SLICE. */
export function audioClipMode(): number { return clip.steps ? MODE_SLICE : clip.oneshot ? MODE_KEYS : 0; }
const engineMode = (): number => (clip.steps ? (clip.hits ? HITS : EQUAL) : +clip.oneshot);

/** MODE as the pads and the menu have it. SLICE is cut as SLICES says. */
export function audioSetMode(t: number, mode: number, nowMs = Date.now()): void {
    if (mode === audioClipMode()) return;
    audioSetField(t, 3, mode === MODE_SLICE ? (clip.hits ? HITS : EQUAL) : mode, nowMs);
}

/** SLICES: 0 for 16 equal ones, 1-9 for the hits, from only the loudest on. */
export function audioSlices(): number { return clip.hits ? clip.sens : 0; }
export function audioSetSlices(t: number, v: number, nowMs = Date.now()): void {
    if (v > 0 !== clip.hits) audioWriteField(t, 21, +(v > 0), { ...clip, hits: v > 0, slices: SLICES }, nowMs);
    if (v > 0 && v !== clip.sens) audioWriteField(t, 10, v, { ...clip, sens: v }, nowMs);
}

/** `aclip <t> <f> <v>`, with `next` the settings it leaves. */
export function audioWriteField(t: number, f: number, v: number, next: AudioClipSettings, nowMs = Date.now()): void {
    clip = next;
    seqCmd('aclip ' + t + ' ' + f + ' ' + v);
    wroteAt = nowMs;
}

/** Where the region starts in the take, in steps. */
export function audioRegionStart(): number { return clip.steps ? clip.slStart : seqState.loopStart + clip.offset; }

/** How long the region is, in steps. */
export function audioRegionLen(): number { return clip.steps ? clip.slLen : seqState.lenSteps; }

/** PITCH (1, cents), REVERSE (2) or the engine's MODE (3). */
export function audioSetField(t: number, f: 1 | 2 | 3, v: number, nowMs = Date.now()): void {
    if ((f === 1 ? clip.cents : f === 2 ? +clip.reverse : engineMode()) === v) return;
    if (f !== 3) {
        audioWriteField(t, f, v, f === 1 ? { ...clip, cents: v } : { ...clip, reverse: v === 1 }, nowMs);
        return;
    }
    /* The engine moves the region between the loop and the slices (audio_steps.rs
     * `audio_set_mode`); the mirror does the same until it reports. */
    const steps = v >= EQUAL;
    let next = { ...clip, oneshot: v === 1, steps, hits: steps ? v === HITS : clip.hits, slices: SLICES };
    if (steps && !clip.steps) {
        next = { ...next, slStart: audioRegionStart(), slLen: seqState.lenSteps, offset: 0 };
        mirrorRegion(0, seqState.lenSteps);
    } else if (!steps && clip.steps && clip.slLen > 0) {
        next = { ...next, offset: clip.slStart % STEPS_PER_BAR };
        mirrorRegion(clip.slStart - next.offset, clip.slLen);
    }
    audioWriteField(t, 3, v, next, nowMs);
}

/** The region `start` (steps into the take) and `len`, inside the take. A
 *  STEPS clip's is its slice region. Otherwise the loop moves by bars (`loop`
 *  keeps at least one), START's steps past the bar are the clip's offset, and
 *  `clen` sets the exact length. `waits`: the ops land on the next 1/16
 *  (audio-pads.ts): all go, and the mirror follows the status. */
export function audioSetRegion(t: number, start: number, want: number, takeSteps: number, nowMs = Date.now(), waits = false): void {
    start = Math.max(0, Math.min(takeSteps - 1, start));
    const len = Math.max(1, Math.min(takeSteps - start, want));
    if (clip.steps) {
        if (waits || start !== clip.slStart) audioWriteField(t, 8, start, { ...clip, slStart: start }, nowMs);
        if (waits || len !== clip.slLen) audioWriteField(t, 9, len, { ...clip, slLen: len }, nowMs);
        return;
    }
    const bar = start - (start % STEPS_PER_BAR);
    if (waits || bar !== seqState.loopStart) {
        seqCmd('loop ' + t + ' ' + bar + ' ' + Math.max(STEPS_PER_BAR, len));
        if (!waits) mirrorRegion(bar, Math.max(STEPS_PER_BAR, len));
    }
    if (waits || start % STEPS_PER_BAR !== clip.offset) audioWriteField(t, 4, start % STEPS_PER_BAR, { ...clip, offset: start % STEPS_PER_BAR }, nowMs);
    if (waits || len !== seqState.lenSteps) {
        seqCmd('clen ' + t + ' ' + len);
        if (!waits) mirrorRegion(seqState.loopStart, len);
    }
}

/** The loop as the engine will have it, held until a status that knows: the
 *  next turn of START or LEN goes on from here. */
function mirrorRegion(start: number, len: number): void {
    seqState.loopStart = start;
    seqState.lenSteps = len;
    noteLocalWrite('len');
}

/* `ahs=`: where a clip cut at its hits is cut, in steps of the take (X15), and
 * on a LOOP clip `aht=`, the same for the whole take, which its pads pick from.
 * Cleared at every status parse, as `aocc` is: a status without them has none. */
let hitStarts: number[] = [], takeHits: number[] = [];
const stepsOf = (hex: string): number[] => Array.from({ length: hex.length >> 2 }, (_, i) => parseInt(hex.substr(i * 4, 4), 16) / 16);
export function audioHitStartsFromHex(hex: string): void { hitStarts = stepsOf(hex); }
export function audioTakeHitsFromHex(hex: string): void { takeHits = stepsOf(hex); }
export function resetAudioHitStarts(): void { if (hitStarts.length) hitStarts = []; if (takeHits.length) takeHits = []; }
export function audioHitStarts(): readonly number[] { return hitStarts; }

/** Where the clip is cut, in steps of the take, then where the region ends: a
 *  SLICE clip's slices, or the places a LOOP clip's notes jump to. At the hits,
 *  or on the even grid (16 equal ones, or until the hits are in). */
export function audioCuts(): number[] {
    const start = audioRegionStart(), len = audioRegionLen();
    if (clip.oneshot || len <= 0) return [];
    const even = Array.from({ length: SLICES }, (_, i) => start + (i * len) / SLICES);
    return [...(clip.hits && hitStarts.length ? hitStarts : even), start + len];
}

/** Part `n` of a LOOP clip's whole take, which its pads pick, as [from, to] in
 *  steps, or null past the last hit. */
export function audioTakePart(n: number, takeSteps: number): [number, number] | null {
    if (!clip.hits || !takeHits.length) return [(n * takeSteps) / SLICES, ((n + 1) * takeSteps) / SLICES];
    return n < takeHits.length ? [takeHits[n], takeHits[n + 1] ?? takeSteps] : null;
}

/** Where slice `n` of a SLICE clip starts, in steps of the take: at
 *  its hit, or on the even grid (STEPS, and HITS until the hits are in). */
export function audioSliceStart(n: number): number {
    return (clip.hits ? hitStarts[n] : undefined) ?? clip.slStart + (n * clip.slLen) / 16;
}

export function resetAudioClipState(): void {
    resetAudioHitStarts();
    clip = DEFAULTS;
    wroteAt = -1e9;
}
