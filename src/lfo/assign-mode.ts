/* Hold-a-knob → assign it as a slot-LFO target or a macro target. A 500ms
 * hold (no turn) of an automatable module param opens assign mode: a bottom
 * toast, the jog cycles LFO1, LFO2 (where an LFO here can reach the param)
 * and MACRO 1-8, jog-click commits (assign or remove). Mode lives only while
 * the knob is held. Pure state + shadow target IO; navigation is done by the
 * router. */

import type { KnobParamInfo } from '../model/store.js';
import { assignLfoTarget, clearLfoTarget, lfoTargetsParam } from './assign.js';
import { targetComponent, type LfoScope } from './scope.js';
import { HOLD_MS } from '../model/constants.js';
import { MACRO_COUNT, macroCanTarget, macroHasTarget, macroMapSnapshot, toggleMacroTarget } from '../macro/macros.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';

interface Held { scope: LfoScope; physK: number; info: KnobParamInfo; pressMs: number; }
/* `lfoSel` indexes `opts`: 0/1 = LFO1/LFO2, 2.. = MACRO 1-8 (OPT_MACRO + i). */
const OPT_MACRO = 2;
const state = { held: null as Held | null, active: false, lfoSel: 0, opts: [] as number[] };

/** The macro target's track: -1 for the master chain. */
function macroTrack(h: Held): number { return h.scope.id === 'm' ? -1 : h.scope.slot; }

function optionsFor(scope: LfoScope, info: KnobParamInfo): number[] {
    const o: number[] = [];
    if (reachable(scope, info)) o.push(0, 1);
    if (macroCanTarget(info)) for (let i = 0; i < MACRO_COUNT; i++) o.push(OPT_MACRO + i);
    return o;
}

/** What the jog is on: an LFO index or a macro index. */
function selected(): { lfo: number } | { macro: number } {
    const o = state.opts[state.lfoSel] ?? 0;
    return o >= OPT_MACRO ? { macro: o - OPT_MACRO } : { lfo: o };
}

/* The component as the LFO names its target. A master FX knob's component key
 * carries the `mfx:` namespace; the LFO's target field does not. */
function comp(h: Held): string { return targetComponent(h.scope, h.info.target); }

/* Whether this scope's LFOs can address the knob's component at all.
 *
 * `scope.components` is already the list the LFO page's target picker walks;
 * the hold gesture used to skip it and offer whatever component the knob
 * happened to belong to. On the master page that includes movy's SEND buses,
 * which the master chain's LFOs cannot reach: `mfx:lfoN:target` routes only
 * `fx<N>` (or the sibling LFO). A `snd0` target was therefore dropped on the
 * floor, so the toast promised a modulation that could never happen AND the
 * commit overwrote whatever that LFO was legitimately driving. */
function reachable(scope: LfoScope, info: KnobParamInfo): boolean {
    return scope.components.indexOf(targetComponent(scope, info.target)) >= 0;
}

export function holdTouch(scope: LfoScope, physK: number, info: KnobParamInfo | null): void {
    state.active = false;
    state.held = (info && info.automatable && optionsFor(scope, info).length > 0)
        ? { scope, physK, info, pressMs: Date.now() } : null;
}

export function holdTurnCancel(): void { state.held = null; if (state.active) resetAssignMode(); }

export function holdRelease(physK: number): void {
    if (state.held && state.held.physK !== physK) return;
    state.held = null;
    if (state.active) resetAssignMode();
}

/* Promote a HOLD_MS hold-without-turn to assign mode. Returns true on activation. */
export function holdTick(): boolean {
    if (state.active || !state.held) return false;
    if (Date.now() - state.held.pressMs < HOLD_MS) return false;
    state.active = true;
    const h = state.held;
    state.opts = optionsFor(h.scope, h.info);
    /* Open on whatever already drives the param, so a hold-and-click removes it. */
    const on = state.opts.findIndex((o) => o < OPT_MACRO
        ? lfoTargetsParam(h.scope, o, comp(h), h.info.ioKey)
        : macroHasTarget(o - OPT_MACRO, macroTrack(h), h.info));
    state.lfoSel = on >= 0 ? on : 0;
    return true;
}

export function assignActive(): boolean { return state.active; }

export function assignCycle(dir: number): void {
    if (!state.active || state.opts.length === 0) return;
    const n = state.opts.length;
    state.lfoSel = (state.lfoSel + (dir < 0 ? n - 1 : 1)) % n;
}

/** A commit: an LFO (`lfoIdx`) or a macro (`macro`, with what happened). */
export type AssignResult =
    { assigned: boolean; lfoIdx: number; macro?: undefined }
    | { assigned: boolean; macro: number; full: boolean; lfoIdx?: undefined };

export function assignCommit(): AssignResult | null {
    if (!state.active || !state.held) return null;
    const h = state.held;
    const sel = selected();
    if ('macro' in sel) {
        const before = macroMapSnapshot();
        beginEdit({ key: 'macromap', verb: 'MACRO', target: 'M' + (sel.macro + 1),
                    detail: h.info.key.toUpperCase(), close: CLOSE.IMMEDIATE, seq: false });
        const r = toggleMacroTarget(sel.macro, macroTrack(h), h.info);
        if (r === 'added' || r === 'removed') recordUiOp('macros', before, macroMapSnapshot());
        endEdit();
        resetAssignMode();
        return { assigned: r === 'added', macro: sel.macro, full: r === 'full' };
    }
    const lfoIdx = sel.lfo;
    const already = lfoTargetsParam(h.scope, lfoIdx, comp(h), h.info.ioKey);
    if (already) clearLfoTarget(h.scope, lfoIdx);
    else assignLfoTarget(h.scope, lfoIdx, comp(h), h.info.ioKey);
    resetAssignMode();
    return { assigned: !already, lfoIdx };
}

export function assignToastText(): string {
    if (!state.active || !state.held) return '';
    const h = state.held;
    const sel = selected();
    if ('macro' in sel) {
        const name = 'MACRO' + (sel.macro + 1);
        return macroHasTarget(sel.macro, macroTrack(h), h.info)
            ? 'CLICK: REMOVE FROM <' + name + '>'
            : 'CLICK: ADD TO <' + name + '>';
    }
    const name = 'LFO' + (sel.lfo + 1);
    return lfoTargetsParam(h.scope, sel.lfo, comp(h), h.info.ioKey)
        ? 'CLICK: REMOVE <' + name + '> MOD'
        : 'CLICK: MODULATE <' + name + '>';
}

export function resetAssignMode(): void { state.held = null; state.active = false; state.lfoSel = 0; state.opts = []; }
