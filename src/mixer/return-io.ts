/* return-io.ts — the send returns' levels in the engine (`mfx:rtn<n>`): one
 * level per Set, whatever page or lane sets it. The key answers and saves the
 * KNOB's level; `:live` is what a lane has it at (send_bus.rs, X11). */

import { paramGet, paramSet } from '../host/param.js';
import { SEND_BUSES } from '../chain/config.js';

export const returnKey = (n: number): string => 'mfx:rtn' + (n + 1);
/** The MIX page's cell for return `n`; `mix:<this>` is its lane's target. */
export const returnCellKey = (n: number): string => 'rtn' + (n + 1);

/** The return a lane target or engine key names, or -1. */
export function returnOf(key: string): number {
    const m = /^(?:mix|mfx):rtn([0-9])$/.exec(key);
    const n = m ? Number(m[1]) - 1 : -1;
    return n < SEND_BUSES ? n : -1;
}

/** A return's level as its knob left it (unity until told otherwise). */
export function readReturn(n: number): number {
    const raw = paramGet(returnKey(n));
    const v = raw === null || raw === '' ? NaN : Number(raw);
    return Number.isFinite(v) ? v : 1;
}

export function readReturnLive(n: number): number {
    const raw = paramGet(returnKey(n) + ':live');
    const v = raw === null || raw === '' ? NaN : Number(raw);
    return Number.isFinite(v) ? v : readReturn(n);
}

/** A lane on `target` is gone: put its return back at the knob's level. Every
 *  track shares it, so it would otherwise stay where the lane left it. */
export function releaseReturn(target: string): void {
    const n = returnOf(target);
    if (n >= 0) paramSet(returnKey(n), readReturn(n).toFixed(4));
}
