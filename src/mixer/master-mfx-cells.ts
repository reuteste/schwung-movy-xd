/* master-mfx-cells.ts — the master MIX page's knobs 5-8 (X12): each master
 * FX position on or bypassed.
 *
 * The flag is the chain host's own (`fxN:bypassed`, reached through movy's
 * `mfx:` door), so what is heard and what is shown are one value. Turning right
 * is ON, left is OFF. The ON option is the module's name, so the cell says
 * WHAT it switches; an empty position has one option, a dash, and a turn does
 * nothing. Loading another module into the position clears its bypass (the
 * chain host's rule), which is what a fresh effect should do anyway. */

import type { VirtualCellSpec } from '../renderer/schwung-virtual-source.js';
import { setChainParam } from '../chain/set-param.js';
import { MASTER_PREFIX } from '../chain/master-prefix.js';
import { paramGetMany } from '../host/param.js';
import { engineRootPort } from '../track/registry.js';
import { beginGesture } from '../undo/edit.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';
import { appState } from '../app/state.js';
import { MASTER_FX_SLOTS } from '../chain/config.js';

export const MASTER_FX = 4;
const EMPTY = ['\u2014'];

export const bypassKey = (n: number): string => `${MASTER_PREFIX}fx${n + 1}:bypassed`;

/** What a place of the master chain holds, or ''. */
export function masterModuleName(componentKey: string): string {
    const i = MASTER_FX_SLOTS.findIndex((s) => s.componentKey === componentKey);
    const m = i >= 0 ? appState.masterFxModels[i] : undefined;
    return m && m.getModuleId() ? (m.getModuleName() || m.getModuleId()).toUpperCase() : '';
}
const moduleName = (n: number): string => masterModuleName(`${MASTER_PREFIX}fx${n + 1}`);

/* The four flags, read together. Each cell's get() was a blocking engine GET,
 * and a virtual page skips the page cache: four of them per contract read,
 * plus two per detent. One bulk read serves a short window; a write here
 * updates it at once, and anything else (an undo, a module load) shows within
 * the window. */
const FLAGS_MS = 200;
let flags: (string | null)[] = [];
let flagsAt = -1e9;

function bypassed(n: number, nowMs = Date.now()): boolean {
    if (nowMs - flagsAt >= FLAGS_MS || flags.length !== MASTER_FX) {
        flags = paramGetMany(Array.from({ length: MASTER_FX }, (_, i) => bypassKey(i)));
        flagsAt = nowMs;
    }
    return flags[n] === '1';
}

/** Test hook / Set load: forget the flags read. */
export function resetMfxFlags(): void { flags = []; flagsAt = -1e9; }

/** On = not bypassed. An empty position reads as its only option. */
export function mfxOn(n: number): boolean { return !bypassed(n); }

export function writeMfxOn(n: number, on: boolean): void {
    if (!moduleName(n)) return;
    const before = bypassed(n) ? '1' : '0';
    const v = on ? '0' : '1';
    if (before === v) return;
    beginGesture('mfx' + (n + 1), 'MIX', 'MFX' + (n + 1), false);
    setChainParam(engineRootPort(), bypassKey(n), v, before);
    flags[n] = v;
    markUiStateDirty();   // rides the Set's chain document
}

/** Switch it for as long as a pad is held (punch/): not an edit, so neither
 *  undone nor a reason to save. */
export function pokeMfxOn(n: number, on: boolean): void {
    const v = on ? '0' : '1';
    engineRootPort().setParam(bypassKey(n), v);
    flags[n] = v;
}

export function mfxCell(n: number): VirtualCellSpec {
    return {
        key: 'mfx' + (n + 1), name: `Master FX ${n + 1}`, shortName: 'MFX' + (n + 1),
        type: 'enum',
        options: () => { const m = moduleName(n); return m ? ['OFF', m] : EMPTY; },
        get: () => (moduleName(n) && mfxOn(n) ? '1' : '0'),
        set: (v: string) => writeMfxOn(n, Math.round(Number(v)) >= 1),
    };
}
