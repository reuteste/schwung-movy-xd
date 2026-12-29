/* return-cell.ts — RTN1-3 as knobs: on the master MIX page, and on page 2 of
 * every track's MIX page, where a lock or a take lands in that track's clip
 * (X11). One writer, so both pages, undo and the lanes agree on the level. */

import type { VirtualCellSpec } from '../renderer/schwung-virtual-source.js';
import { paramGet } from '../host/param.js';
import { setChainParam } from '../chain/set-param.js';
import { engineRootPort } from '../track/registry.js';
import { beginGesture } from '../undo/edit.js';
import { automationRegistry } from '../seq/automation.js';
import { laneBase, noteLaneBase } from '../seq/automation-base.js';
import { toLane7 } from '../seq/lane-value.js';
import { seqCmd } from '../seq/engine.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';
import { dbFrac, fracToAmp, SEND_TOP_DB } from './db-ladder.js';
import { formatDb } from './mix-io.js';
import { readReturn, returnCellKey, returnKey, returnOf } from './return-io.js';

const clamp01 = (v: number): number => Math.max(0, Math.min(1, Number(v) || 0));
export const posOf = (amp: number): string => dbFrac(amp, SEND_TOP_DB).toFixed(4);
export const ampOf = (pos: string): number => fracToAmp(clamp01(Number(pos)), SEND_TOP_DB);
export const formatPos = (raw: string | null): string | null => raw === null ? null : formatDb(ampOf(raw));

/** The knob's level is what every lane on this return goes back to, on
 *  whichever track it is. */
function syncLaneBases(n: number, amp: number): void {
    const pos = Number(posOf(amp)), target = 'mix:' + returnCellKey(n);
    automationRegistry().forEach((lanes, t) => lanes.forEach((e, l) => {
        if (e?.targetParam !== target) return;
        const was = laneBase(t, l), v7 = toLane7(pos, e);
        noteLaneBase(t, l, pos);
        if (was === null || toLane7(was, e) !== v7) seqCmd('abaseq ' + t + ' ' + l + ' ' + v7);
    }));
}

export function writeReturn(n: number, amp: number): void {
    const before = paramGet(returnKey(n));
    const v = clamp01(amp).toFixed(4);
    if (before === v) return;
    beginGesture('rtn' + (n + 1), 'MIX', 'RTN' + (n + 1), false);
    setChainParam(engineRootPort(), returnKey(n), v, before);
    syncLaneBases(n, Number(v));
    markUiStateDirty();   // the level rides the Set's chain document
}

/** Undo wrote `key`: when it is a return's level, its lanes follow. */
export function returnRestored(key: string, value: string): void {
    const n = returnOf(key);
    if (n >= 0 && Number.isFinite(Number(value))) syncLaneBases(n, Number(value));
}

export function returnCell(n: number): VirtualCellSpec {
    return {
        key: returnCellKey(n), name: `Return ${n + 1}`, shortName: 'RTN' + (n + 1),
        type: 'float', min: 0, max: 1, step: 1 / 64, rawPerDetent: 1,
        get: () => posOf(readReturn(n)),
        set: (v: string) => writeReturn(n, ampOf(v)),
        format: formatPos,
    };
}
