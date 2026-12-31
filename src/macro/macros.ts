/* macros.ts — eight Set-wide macros (R8).
 *
 * A macro is a value 0-127 and up to MAX_TARGETS parameters it drives, on any
 * track's chain or on the master effects. Turning the macro (its knob on the
 * MACRO page, a pad of the PUNCH page, or an external controller's CC) sets
 * each parameter's own value, scaled over that target's range (the parameter's
 * whole one until it is narrowed: map-mode.ts, macro-ranges.ts) — exactly what
 * turning that knob by hand writes, so an LFO on the same parameter still
 * modulates around it.
 *
 * Value moves are a PERFORMANCE control and stay out of undo (a CC stream
 * would flood it); mapping, naming and a learnt CC are undoable through the
 * 'macros' UI field. All of it is saved with the Set (seq/ui-state.ts). Moves
 * are not recorded as automation.
 *
 * Writes are coalesced: a move marks the macro pending and `macroFlush`, run
 * once per tick, writes each of its parameters at most once — a controller
 * can send far faster than a param round trip. */

import type { KnobParamInfo } from '../model/store.js';
import { isVirtualPageComponent } from '../chain/config.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';
import { setMacroLearn } from './macro-cc.js';
import { cleanName } from './macro-save.js';
import { freshMacros, MACRO_COUNT, macroMapChanged, macros, MAX_TARGETS, unwritten } from './macro-state.js';
import { targetName, writeTarget, type MacroTarget } from './macro-target.js';

export { MACRO_COUNT, MAX_TARGETS, DEFAULT_CC_BASE, macroMapEpoch, macroSetEpoch } from './macro-state.js';
export { MOD_WHEEL_CC, macroExternalCc, macroLearnIdx, setMacroLearn, type CcResult } from './macro-cc.js';
export { macroMapSnapshot, macroSnapshot, restoreMacroMap, restoreMacros } from './macro-save.js';

export function resetMacros(): void {
    freshMacros();
    setMacroLearn(-1);
}
freshMacros();

export function macroValue(i: number): number { return macros[i]?.v ?? 0; }
export function macroCc(i: number): number { return macros[i]?.cc ?? -1; }
export function macroTargets(i: number): readonly MacroTarget[] { return macros[i]?.targets ?? []; }
/** The name the user gave it, or ''. */
export function macroName(i: number): string { return macros[i]?.name ?? ''; }

/** What it is called: its name, else the first thing it turns, else M1-M8. */
export function macroLabel(i: number): string {
    const m = macros[i];
    return m?.name || (m?.targets[0] ? targetName(m.targets[0]) : 'M' + (i + 1));
}

export function setMacroValue(i: number, v: number): void {
    const m = macros[i];
    if (!m) return;
    const nv = Math.max(0, Math.min(127, Math.round(v)));
    if (nv === m.v) return;
    m.v = nv;
    unwritten.bits |= 1 << i;
    markUiStateDirty();
}

/* ── mapping: undo is the caller's (it owns the gesture) ─────────────────── */

/** Whether a knob's param can be a macro target: a number, list or switch on
 *  a chain module — not a page of movy's own (its mixer, its settings). */
export function macroCanTarget(info: KnobParamInfo | null): boolean {
    return !!info && info.automatable && info.target !== 'mix' && !isVirtualPageComponent(info.target)
        && (info.type === 'enum' ? !!info.options && info.options.length > 0
            : isFinite(info.min) && isFinite(info.max) && info.max > info.min);
}

const indexOfParam = (i: number, t: number, info: KnobParamInfo): number =>
    macros[i]?.targets.findIndex((x) => x.t === t && x.c === info.target && x.k === info.ioKey) ?? -1;

export function macroHasTarget(i: number, track: number, info: KnobParamInfo): boolean {
    return indexOfParam(i, track, info) >= 0;
}

export type MapResult = 'added' | 'removed' | 'changed' | 'full' | 'refused';

function changed(): void { macroMapChanged(); markUiStateDirty(); }

function newTarget(track: number, info: KnobParamInfo): MacroTarget {
    return {
        t: track, c: info.target, k: info.ioKey,
        min: info.min, max: info.max, type: info.type,
        options: info.options ? info.options.slice() : undefined,
        wiresNames: info.wiresNames,
        n: info.label || info.key,
    };
}

/** Add the knob's param to macro `i`, or take it off if it is there.
 *  `track` = -1 for the master chain. Returns what happened. */
export function toggleMacroTarget(i: number, track: number, info: KnobParamInfo): MapResult {
    const m = macros[i];
    if (!m || !macroCanTarget(info)) return 'refused';
    const at = indexOfParam(i, track, info);
    if (at < 0 && m.targets.length >= MAX_TARGETS) return 'full';
    if (at >= 0) m.targets.splice(at, 1); else m.targets.push(newTarget(track, info));
    changed();
    return at >= 0 ? 'removed' : 'added';
}

/** The knob's param on macro `i` from `lo` (the macro at 0) to `hi` (at 127),
 *  in its own units; one it has already gets the new ends. */
export function mapMacroTarget(i: number, track: number, info: KnobParamInfo, lo: number, hi: number): MapResult {
    const m = macros[i];
    if (!m || !macroCanTarget(info)) return 'refused';
    const at = indexOfParam(i, track, info);
    if (at < 0 && m.targets.length >= MAX_TARGETS) return 'full';
    const x = at >= 0 ? m.targets[at] : newTarget(track, info);
    x.lo = lo; x.hi = hi;
    if (at < 0) m.targets.push(x);
    changed();
    return at >= 0 ? 'changed' : 'added';
}

/** Name macro `i`; '' = back to being named after what it turns. */
export function setMacroName(i: number, name: string): void {
    if (!macros[i]) return;
    macros[i].name = cleanName(name);
    changed();
}

/** Set one end of a target's range (X22). */
export function setTargetEnd(i: number, at: number, end: 0 | 1, raw: number): void {
    const x = macros[i]?.targets[at];
    if (!x) return;
    if (end === 0) x.lo = raw; else x.hi = raw;
    markUiStateDirty();
}

/** Take target `at` off macro `i`. */
export function removeTargetAt(i: number, at: number): void {
    if (!macros[i]?.targets[at]) return;
    macros[i].targets.splice(at, 1);
    changed();
}

/** Write every macro moved since the last call. Once per tick. Returns
 *  whether anything was written (the page needs a redraw). */
export function macroFlush(): boolean {
    const due = unwritten.bits;
    if (!due) return false;
    unwritten.bits = 0;
    for (let i = 0; i < MACRO_COUNT; i++) {
        if (!(due & (1 << i))) continue;
        for (const x of macros[i].targets) writeTarget(x, macros[i].v);
    }
    return true;
}
