/* map-mode.ts — adding knobs to a macro by turning them.
 *
 * Started from the macro's list (ADD KNOBS). Every page works as always; a
 * parameter knob that is turned and let go joins the macro: the value it had
 * is where the macro starts, the one it was left at is where it ends. Turned
 * again, it gets new ends. Afterwards the parameter goes to where the macro
 * has it, so with the macro at 0 nothing in the sound has changed. Back from
 * the chain, or Shift + Step 8, returns to the MACRO page. */

import { appState, VIEW_CHAIN, VIEW_KNOBS } from '../app/state.js';
import { leaveMasterFor, openMasterPlace } from '../app/master-jump.js';
import { MASTER_MACRO_INDEX } from '../chain/config.js';
import type { KnobParamInfo } from '../model/store.js';
import { anyStepHeld } from '../seq/step-edit.js';
import { seqState } from '../seq/state.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';
import { macroMapSnapshot, macroSetEpoch, macroTargets, macroValue, mapMacroTarget, MAX_TARGETS } from './macros.js';
import { targetName, unitsLabel, writeTarget, type MacroTarget } from './macro-target.js';

interface Grab { track: number; info: KnobParamInfo; now: number }
type Ask = () => KnobParamInfo | null;

const map = { macro: -1, of: 0, said: '' };
const grabs: (Grab | null)[] = new Array(8).fill(null);
/* The page's own last write of a turn is throttled and can come after the
 * finger has gone: the parameter is put in its place once that is over. */
const SETTLE_MS = 250;
let settling: { x: MacroTarget; macro: number; at: number; of: number }[] = [];

/* A Set load puts other macros in their place: that ends it. */
export function mapActive(): boolean { return map.macro >= 0 && map.of === macroSetEpoch(); }

/** Where the bars stand: the pages whose knobs can be added. */
export function mapBarsHere(): boolean {
    return appState.currentView === VIEW_CHAIN || appState.currentView === VIEW_KNOBS;
}

export function mapStart(i: number): void {
    map.macro = i; map.of = macroSetEpoch(); map.said = '';
    grabs.fill(null);
    leaveMasterFor();
}

/** Back to the macro's page. */
export function mapDone(): void {
    map.macro = -1;
    openMasterPlace(MASTER_MACRO_INDEX);
}

export function resetMapMode(): void { map.macro = -1; map.said = ''; grabs.fill(null); settling = []; }

/** A knob taken: what it turns, before it is turned. */
export function mapTouch(k: number, track: number, info: KnobParamInfo | null): void {
    grabs[k] = mapActive() && info && !anyStepHeld() ? { track, info, now: info.value } : null;
}

/** ...turned, with the page asked again for where it is now. */
export function mapTurn(k: number, ask: Ask): void {
    const g = grabs[k];
    if (!g || !mapActive()) return;
    const now = ask();
    if (now && now.ioKey === g.info.ioKey && now.target === g.info.target) g.now = now.value;
    map.said = '';
    appState.dirty = true;
}

/** ...and let go: that is the range. */
export function mapRelease(k: number): void {
    const g = grabs[k];
    grabs[k] = null;
    if (!g || !mapActive() || g.now === g.info.value) return;
    const was = macroMapSnapshot(), i = map.macro;
    const r = mapMacroTarget(i, g.track, g.info, g.info.value, g.now);
    appState.dirty = true;
    if (r === 'full') { map.said = 'M' + (i + 1) + ' IS FULL (' + MAX_TARGETS + ')'; return; }
    if (r === 'refused') { map.said = 'NOT FOR A MACRO'; return; }
    const x = macroTargets(i).find((t) => t.t === g.track && t.c === g.info.target && t.k === g.info.ioKey);
    if (!x) return;
    beginEdit({ key: 'macromap', verb: 'MACRO', target: 'M' + (i + 1), detail: targetName(x), close: CLOSE.IMMEDIATE, seq: false });
    recordUiOp('macros', was, macroMapSnapshot());
    endEdit();
    map.said = '+ ' + rangeText(x);
    settling.push({ x, macro: i, at: Date.now() + SETTLE_MS, of: map.of });
}

/** Per tick: parameters just mapped go to where their macro has them. */
export function mapTick(nowMs: number): void {
    if (settling.length === 0) return;
    const due = settling.filter((s) => nowMs >= s.at);
    if (due.length === 0) return;
    settling = settling.filter((s) => nowMs < s.at);
    for (const s of due) if (s.of === macroSetEpoch()) writeTarget(s.x, macroValue(s.macro));
}

const rangeText = (x: MacroTarget): string =>
    targetName(x).slice(0, 14) + ' ' + unitsLabel(x, x.lo ?? x.min) + ' > ' + unitsLabel(x, x.hi ?? x.max);

export interface MapBarVM { tab: string; where: string; count: string; text: string }

/** What the bars over the page say. */
export function buildMapBarVM(moduleName: string): MapBarVM {
    const n = macroTargets(map.macro).length;
    const g = grabs.find((x) => x && x.now !== x.info.value);
    const live = g ? rangeText({ ...g.info, t: g.track, c: '', k: '', n: g.info.label || g.info.key,
                                 lo: g.info.value, hi: g.now }) : '';
    return {
        tab: 'MAP M' + (map.macro + 1),
        where: (seqState.sessionMode ? 'M' : 'T' + (appState.activeTrack.index + 1)) + ' ' + moduleName.toUpperCase(),
        count: n + (n === 1 ? ' KNOB' : ' KNOBS'),
        text: live || map.said || 'TURN A KNOB TO ADD IT',
    };
}
