/* audio-knobs.ts — the knobs of an AUDIO track's clip: which there are, where
 * they stand, and the values that are a list (seq-core clip.rs AudioClip).
 *
 * Two pages of eight, the same in every mode, laid out as the knobs lie under
 * the screen: PLAY has which part of the recording plays and how fast, SHAPE its
 * level, filter and repeats (the order is from issue 5). A knob keeps its place
 * and its job from mode to mode; `idle` says where one has none. Which ones a
 * step can lock: audio-locks.ts.
 *
 *   PLAY    SLICES  SIZE  PITCH  START     SHAPE   GAIN  TYPE  CUT   RESO
 *           LEN     RATE  WARP   GRAIN             ENV   DEC   RTRG  RTIM   */

import type { AudioClipSettings } from './audio-clip-state.js';

export const GAIN = 0, PITCH = 1, RATE = 2, START = 4, LEN = 5, WARP = 6, GRAIN = 7, SLICES = 8, SIZE = 9,
             TYPE = 10, CUTOFF = 11, RESO = 12, ENV = 13, DECAY = 14, RTRG = 15, RTIM = 16;

export const PAGES = [[SLICES, SIZE, PITCH, START, LEN, RATE, WARP, GRAIN], [GAIN, TYPE, CUTOFF, RESO, ENV, DECAY, RTRG, RTIM]];
export const PAGE_NAMES = ['PLAY', 'SHAPE'];

export const MODE_LOOP = 0, MODE_KEYS = 1, MODE_SLICE = 2;

/** Knob `k` has no job in `mode`: a key plays the whole region, which is cut
 *  nowhere. Every other knob has one in every mode. */
export function idle(k: number, mode: number): boolean {
    return k === SLICES && mode === MODE_KEYS;
}

/** The filter's knobs: a turn of one of them switches the filter on. */
export const needsFilter = (k: number): boolean => k === CUTOFF || k === RESO || k === ENV || k === DECAY;

/** RATE: backwards to the left. The engine has the direction and the speed apart. */
export const RATES = ['-2X', '-1X', '-1/2', '1/2', '1X', '2X'];
export const rateOf = (c: Pick<AudioClipSettings, 'reverse' | 'rate'>): number => (c.reverse ? 1 - c.rate : 4 + c.rate);
export const rateFields = (i: number): { reverse: boolean; rate: number } => (i <= 2 ? { reverse: true, rate: 1 - i } : { reverse: false, rate: i - 4 });

/** RTRG: once, two to eight times, or for as long as the step or pad lasts. */
export const RTRGS = ['OFF', '2', '3', '4', '5', '6', '7', '8', 'HOLD'];
const HOLD = RTRGS.length - 1;
export const rtrgOf = (c: Pick<AudioClipSettings, 'looped' | 'rtrg'>): number => (c.looped ? HOLD : c.rtrg > 1 ? c.rtrg - 1 : 0);
export const rtrgFields = (i: number): { looped: boolean; rtrg: number } => ({ looped: i === HOLD, rtrg: i > 0 && i < HOLD ? i + 1 : 0 });
/** The engine's lane has the count itself, and 9 for HOLD. */
export const rtrgLane = (i: number): number => (i === 0 ? 0 : i + 1);
export const rtrgFromLane = (v: number): number => (v < 2 ? 0 : Math.min(v - 1, HOLD));

/** RTIM: as long as one of them sounds, or a note value (T: triplet). */
export const RTIMS = ['FULL', '1/4', '1/4T', '1/8', '1/8T', '1/16', '1/16T', '1/32', '1/32T', '1/64', '1/64T'];
