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
 * most). <hits> says the same in LOOP, for the places its notes jump to; each of
 * the two keeps its own SLICES (<hits>, <sens>) while the clip is in another mode.
 *
 * The region: a LOOP clip plays its loop window, which starts on a bar, plus
 * `offset` steps. A SLICE clip cuts `slStart` and `slLen`, and a KEYS clip's
 * keys play them; their loop window is the pattern's, as on a drum track, so
 * START and LEN leave the steps alone. Each mode has steps of its own
 * (seq-core engine/audio_modes.rs). */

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
/* The engine's two kinds of SLICE, and what to send for SLICE cut as it was. */
const EQUAL = 2, HITS = 3, AS_IT_WAS = 4;
export const SLICES = 16;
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
/* MODE changed, and only the engine knows how the clip is cut in the new one. */
let cutUnknown = false;

/** `acl=`: the watched audio clip's settings. */
export function audioClipStatus(val: string, nowMs = Date.now()): void {
    const [g, c, r, o, f, w, gr, fx, ss, sl, snd, n, se, sz, ft, cu, re, en, de, lo, ra, rg, rm, hi] = val.split(',').map(Number);
    const or = (v: number, d: number): number => (Number.isFinite(v) ? v : d);
    const sounding = Number.isFinite(snd) ? snd : -1;
    const slices = Number.isFinite(n) ? n : SLICES;
    /* While a write settles, only what the engine alone works out is taken:
     * the slice sounding, and the count of a clip cut at its hits (a turn of SLICES moves it,
     * and the marks already follow `ahs=`). */
    if (nowMs - wroteAt < HOLD_MS) {
        clip = { ...clip, sounding, slices };
        if (cutUnknown && Math.min(o, MODE_SLICE) === audioClipMode()) clip = { ...clip, hits: o === HITS || hi === 1, sens: se || clip.sens };
        return;
    }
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

/** MODE as the pads and the menu have it. SLICE comes back cut as it was, or
 *  with `atHits` at the hits. `part`: the region by then, when a press before
 *  this one still waits for its 1/16. */
export function audioSetMode(t: number, mode: number, nowMs = Date.now(), atHits = false, part = { start: audioRegionStart(), len: audioRegionLen() }): void {
    if (mode === audioClipMode()) return;
    /* The engine takes the region along (audio_modes.rs); the mirror does the
     * same until it reports. The steps of the other mode, and how long their
     * pattern is, only the engine knows. */
    const { start, len } = part;
    const next = { ...clip, oneshot: mode === MODE_KEYS, steps: mode === MODE_SLICE, hits: clip.hits || atHits, slices: SLICES };
    if (mode !== 0) Object.assign(next, { slStart: start, slLen: len, offset: 0 });
    else {
        next.offset = start % STEPS_PER_BAR;
        mirrorRegion(start - next.offset, len);
    }
    audioWriteField(t, 3, mode !== MODE_SLICE ? mode : atHits ? HITS : AS_IT_WAS, next, nowMs);
    cutUnknown = true;
}

/** SLICES: 0 for 16 equal ones, 1-9 for the hits, from only the loudest on. */
export function audioSlices(): number { return clip.hits ? clip.sens : 0; }
export function audioSetSlices(t: number, v: number, nowMs = Date.now()): void {
    cutUnknown = false;
    if (v > 0 !== clip.hits) audioWriteField(t, 21, +(v > 0), { ...clip, hits: v > 0, slices: SLICES }, nowMs);
    if (v > 0 && v !== clip.sens) audioWriteField(t, 10, v, { ...clip, sens: v }, nowMs);
}

/** `aclip <t> <f> <v>`, with `next` the settings it leaves. */
export function audioWriteField(t: number, f: number, v: number, next: AudioClipSettings, nowMs = Date.now()): void {
    clip = next;
    seqCmd('aclip ' + t + ' ' + f + ' ' + v);
    wroteAt = nowMs;
}

/* The part is apart from the loop window (seq-core clip.rs `Clip::region`). */
const ownPart = (): boolean => (clip.steps || clip.oneshot) && clip.slLen > 0;

/** Where the region starts in the take, in steps. */
export function audioRegionStart(): number { return ownPart() ? clip.slStart : seqState.loopStart + clip.offset; }

/** How long the region is, in steps. */
export function audioRegionLen(): number { return ownPart() ? clip.slLen : seqState.lenSteps; }

/* The length START and the region pads go on with: a part moved towards the end
 * of the recording gets shorter, and has its length back once there is room.
 * Forgotten as soon as the region is another one than they wrote. */
let wish = { t: -1, start: 0, len: 0, want: 0 };
export function audioRegionWant(t: number, start = audioRegionStart(), len = audioRegionLen()): number {
    return wish.t === t && wish.start === start && wish.len === len ? wish.want : len;
}

/** PITCH (1, cents) or REVERSE (2). */
export function audioSetField(t: number, f: 1 | 2, v: number, nowMs = Date.now()): void {
    if ((f === 1 ? clip.cents : +clip.reverse) === v) return;
    audioWriteField(t, f, v, f === 1 ? { ...clip, cents: v } : { ...clip, reverse: v === 1 }, nowMs);
}

/** The region `start` (steps into the take) and `len`, inside the take. A
 *  SLICE or KEYS clip's is a setting. A LOOP clip's loop moves by bars (`loop`
 *  keeps at least one), START's steps past the bar are the clip's offset, and
 *  `clen` sets the exact length. `waits`: the ops land on the next 1/16
 *  (audio-pads.ts): all go, and the mirror follows the status. `keep`: where the
 *  take is too short for `want`, it is still what the next move asks for. */
export function audioSetRegion(t: number, start: number, want: number, takeSteps: number, nowMs = Date.now(), waits = false, keep = false): void {
    start = Math.max(0, Math.min(takeSteps - 1, start));
    const len = Math.max(1, Math.min(takeSteps - start, want));
    wish = { t, start, len, want: keep ? want : len };
    if (clip.steps || clip.oneshot) {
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

export function resetAudioClipState(): void {
    clip = DEFAULTS;
    wroteAt = -1e9;
    cutUnknown = false;
    wish = { t: -1, start: 0, len: 0, want: 0 };
}
