/* audio-pad-grid.ts — where things sit on an AUDIO track's pads (X10).
 *
 * Two 4×4 blocks, pad index 0-31 from the bottom left (row = i >> 3):
 *
 *   left block    the 16 slices (or places, or keys), from the bottom left
 *                 like Move's drum pads: 1-4 on the bottom row, 13-16 on top.
 *   right block   top row     MODE: LOOP, ONE-SHOT, STEPS, HITS
 *                 second row  ÷2, ×2 (Shift: ÷4, ×4), WHOLE, REVERSE
 *                 bottom two  eight "lane" pads, top-left first: a LOOP
 *                             clip's eighths, else note repeat's rates.
 *
 * Every pad module reads its geometry here, so the layout is one table. */

export const SLICE_PADS = 16;
export const LANE_PADS = 8;

/** Mode pads, left to right (MODE's own order). */
export const MODE_LOOP = 0, MODE_ONE_SHOT = 1, MODE_STEPS = 2, MODE_HITS = 3;
/** Function pads, left to right. */
export const FN_SHORTER = 0, FN_LONGER = 1, FN_WHOLE = 2, FN_REVERSE = 3;

const row = (i: number): number => i >> 3;
const col = (i: number): number => i & 7;
const right = (i: number): number => (col(i) >= 4 ? col(i) - 4 : -1);

/** Slice 0-15 of pad `i` (the left block), or -1. */
export function sliceOf(i: number): number { return col(i) < 4 ? row(i) * 4 + col(i) : -1; }

/** The pad of slice `n`. */
export function padOfSlice(n: number): number { return (n >> 2) * 8 + (n & 3); }

/** MODE 0-3 of pad `i` (the right block's top row), or -1. */
export function modeOf(i: number): number { return row(i) === 3 ? right(i) : -1; }

/** Function 0-3 of pad `i` (the right block's second row), or -1. */
export function fnOf(i: number): number { return row(i) === 2 ? right(i) : -1; }

/** Lane 0-7 of pad `i` (the right block's bottom two rows), or -1. */
export function laneOf(i: number): number {
    const c = right(i);
    return c >= 0 && row(i) <= 1 ? (1 - row(i)) * 4 + c : -1;
}
