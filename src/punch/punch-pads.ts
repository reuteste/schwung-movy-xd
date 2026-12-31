/* punch-pads.ts — what each pad of the PUNCH page is.
 *
 * `i` counts as the pads do: 0 is the bottom left one. The engine
 * (movy-dsp/src/punch/) has the same table for the pads it plays itself: the
 * top two rows, the three throws and DRY. The rest are the UI's. */

import { SEND_BUSES } from '../chain/config.js';
import { MASTER_FX } from '../mixer/master-mfx-cells.js';

export type PunchKind = 'fx' | 'throw' | 'mfx' | 'dry' | 'macro';
export interface PunchPad { kind: PunchKind; n: number }

export const PUNCH_COLS = 8, PUNCH_ROWS = 4;
export const PUNCH_PADS = PUNCH_COLS * PUNCH_ROWS;

/** The internal effects, from the top left pad. */
export const FX_NAMES = [
    'REPEAT 1/4', 'REPEAT 1/8', 'REPEAT 1/16', 'REPEAT 1/32', 'TRIPLET', 'REVERSE', 'SCATTER', 'TAPE STOP',
    'LOW PASS', 'HIGH PASS', 'BAND PASS', 'GATE 1/8', 'GATE 1/16', 'CRUSH', 'DOWNSAMPLE', 'KILL LOW',
] as const;

const TABLE: PunchPad[] = Array.from({ length: PUNCH_PADS }, (_, i): PunchPad => {
    const col = i % PUNCH_COLS;
    if (i < 8) return { kind: 'macro', n: col };
    if (i >= 24) return { kind: 'fx', n: col };
    if (i >= 16) return { kind: 'fx', n: 8 + col };
    if (col < SEND_BUSES) return { kind: 'throw', n: col };
    return col < SEND_BUSES + MASTER_FX ? { kind: 'mfx', n: col - SEND_BUSES } : { kind: 'dry', n: 0 };
});

export function punchPad(i: number): PunchPad { return TABLE[i]; }
