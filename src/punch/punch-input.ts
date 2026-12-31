/* punch-input.ts — the pads while the PUNCH page is open, first look in the
 * router. Everything but the pads keeps its usual handler. */

import { PAD_MAX, PAD_MIN } from '../seq/constants.js';
import { punchOpen, punchPress, punchPressure, punchRelease } from './punch-state.js';

/* Pads whose press was taken here. Any other release is not ours, even with the
 * page open: a note held in Note view when it came up has to end. */
const ours = new Set<number>();

/** `true` = consumed. */
export function punchInput(data: number[], shiftHeld: boolean): boolean {
    const type = data[0] & 0xF0, d1 = data[1], d2 = data[2];
    if ((type !== 0x90 && type !== 0x80) || d1 < PAD_MIN || d1 > PAD_MAX) return false;
    if (type === 0x80 || d2 === 0) {
        punchRelease(d1 - PAD_MIN);
        return ours.delete(d1);
    }
    if (!punchOpen()) return false;
    ours.add(d1);
    punchPress(d1 - PAD_MIN, shiftHeld);
    return true;
}

/** Pad pressure, which nothing else in the UI reads. */
export function punchTouch(d1: number, d2: number): void {
    if (d1 >= PAD_MIN && d1 <= PAD_MAX) punchPressure(d1 - PAD_MIN, d2);
}
