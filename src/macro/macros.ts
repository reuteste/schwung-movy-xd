/* macros.ts — eight Set-wide macros (R8).
 *
 * A macro is a value 0-127 and up to MAX_TARGETS parameters it drives, on any
 * track's chain or on the master effects. Turning the macro (its knob on the
 * MACRO page, or an external controller's CC) sets each parameter's own value,
 * scaled over that target's range (the parameter's whole one until it is
 * narrowed, macro-ranges.ts) — exactly what turning that knob by
 * hand writes, so an LFO on the same parameter still modulates around it.
 *
 * Value moves are a PERFORMANCE control and stay out of undo (a CC stream
 * would flood it); mapping and unmapping, and a learnt CC, are undoable
 * through the 'macros' UI field. All of it is saved with the Set
 * (seq/ui-state.ts). Moves are not recorded as automation.
 *
 * Writes are coalesced: a move marks the macro pending and `macroFlush`, run
 * once per tick, writes each of its parameters at most once — a controller
 * can send far faster than a param round trip. */

import type { KnobParamInfo } from '../model/store.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';
import { validTarget, writeTarget, type MacroTarget } from './macro-target.js';

export const MACRO_COUNT = 8;
export const MAX_TARGETS = 8;
/** M1-M8 listen to CC 20-27 until one is learnt: unassigned in the MIDI spec. */
export const DEFAULT_CC_BASE = 20;
/** The mod wheel stays with the synth (engine ext_route.rs plays it). */
export const MOD_WHEEL_CC = 1;

interface Macro { v: number; cc: number; targets: MacroTarget[]; }

const macros: Macro[] = [];
let pending = 0;   // bit per macro with a value not yet written
/** Bumped on every mapping change, so the MACRO page knows to re-plan. */
let mapEpoch = 0;

function fresh(): Macro[] {
    return Array.from({ length: MACRO_COUNT }, (_, i) => ({ v: 0, cc: DEFAULT_CC_BASE + i, targets: [] }));
}

export function resetMacros(): void {
    macros.length = 0;
    macros.push(...fresh());
    pending = 0;
    mapEpoch++;
    learnIdx = -1;
}
resetMacros();

export function macroValue(i: number): number { return macros[i]?.v ?? 0; }
export function macroCc(i: number): number { return macros[i]?.cc ?? -1; }
export function macroTargets(i: number): readonly MacroTarget[] { return macros[i]?.targets ?? []; }
export function macroMapEpoch(): number { return mapEpoch; }

/** The page cell's label: the first target's name, or M1-M8. */
export function macroLabel(i: number): string {
    const t = macros[i]?.targets[0];
    return t ? t.n.toUpperCase().slice(0, 5) : 'M' + (i + 1);
}

export function setMacroValue(i: number, v: number): void {
    const m = macros[i];
    if (!m) return;
    const nv = Math.max(0, Math.min(127, Math.round(v)));
    if (nv === m.v) return;
    m.v = nv;
    pending |= 1 << i;
    markUiStateDirty();
}

/* ── mapping ─────────────────────────────────────────────────────────────── */

/** Whether a knob's param can be a macro target: a number, list or switch on
 *  a chain module — not the MIX page (movy's own mixer, packed values). */
export function macroCanTarget(info: KnobParamInfo | null): boolean {
    return !!info && info.automatable && info.target !== 'mix'
        && (info.type === 'enum' ? !!info.options && info.options.length > 0
            : isFinite(info.min) && isFinite(info.max) && info.max > info.min);
}

const sameParam = (a: MacroTarget, t: number, c: string, k: string): boolean =>
    a.t === t && a.c === c && a.k === k;

export function macroHasTarget(i: number, track: number, info: KnobParamInfo): boolean {
    return !!macros[i]?.targets.some((x) => sameParam(x, track, info.target, info.ioKey));
}

export type MapResult = 'added' | 'removed' | 'full' | 'refused';

/** Add the knob's param to macro `i`, or take it off if it is there.
 *  `track` = -1 for the master chain. Undo is the caller's (it owns the
 *  gesture); this returns what happened. */
export function toggleMacroTarget(i: number, track: number, info: KnobParamInfo): MapResult {
    const m = macros[i];
    if (!m || !macroCanTarget(info)) return 'refused';
    const at = m.targets.findIndex((x) => sameParam(x, track, info.target, info.ioKey));
    if (at >= 0) {
        m.targets.splice(at, 1);
    } else {
        if (m.targets.length >= MAX_TARGETS) return 'full';
        m.targets.push({
            t: track, c: info.target, k: info.ioKey,
            min: info.min, max: info.max, type: info.type,
            options: info.options ? info.options.slice() : undefined,
            wiresNames: info.wiresNames,
            n: info.key,
        });
    }
    mapEpoch++;
    markUiStateDirty();
    return at >= 0 ? 'removed' : 'added';
}

/* ── writing ─────────────────────────────────────────────────────────────── */

/** Set one end of a target's range (X22). Undo is the caller's. */
export function setTargetEnd(i: number, at: number, end: 0 | 1, raw: number): void {
    const x = macros[i]?.targets[at];
    if (!x) return;
    if (end === 0) x.lo = raw; else x.hi = raw;
    markUiStateDirty();
}

/** Take target `at` off macro `i`. Undo is the caller's. */
export function removeTargetAt(i: number, at: number): void {
    if (!macros[i]?.targets[at]) return;
    macros[i].targets.splice(at, 1);
    mapEpoch++;
    markUiStateDirty();
}

/** Write every macro moved since the last call. Once per tick. Returns
 *  whether anything was written (the page needs a redraw). */
export function macroFlush(): boolean {
    if (!pending) return false;
    const due = pending;
    pending = 0;
    for (let i = 0; i < MACRO_COUNT; i++) {
        if (!(due & (1 << i))) continue;
        for (const x of macros[i].targets) writeTarget(x, macros[i].v);
    }
    return true;
}

/* ── external CC ─────────────────────────────────────────────────────────── */

let learnIdx = -1;

/** A macro knob is held on the MACRO page: the next CC that arrives is learnt
 *  for it. -1 = no knob held. */
export function setMacroLearn(i: number): void { learnIdx = i; }
export function macroLearnIdx(): number { return learnIdx; }

export type CcResult = { kind: 'moved' } | { kind: 'learnt'; macro: number; cc: number } | null;

/** A CC from the USB-A port (any channel). Learns while a macro knob is
 *  held, else moves every macro listening to it. */
export function macroExternalCc(cc: number, val: number): CcResult {
    if (cc === MOD_WHEEL_CC || cc < 0 || cc > 127) return null;
    if (learnIdx >= 0) {
        const i = learnIdx;
        learnIdx = -1;
        /* One macro per CC: a learnt CC leaves the macro that had it. */
        for (const m of macros) if (m.cc === cc) m.cc = -1;
        macros[i].cc = cc;
        mapEpoch++;
        markUiStateDirty();
        return { kind: 'learnt', macro: i, cc };
    }
    let hit = false;
    for (let i = 0; i < MACRO_COUNT; i++) {
        if (macros[i].cc === cc) { setMacroValue(i, val); hit = true; }
    }
    return hit ? { kind: 'moved' } : null;
}

/* ── saving and undo ─────────────────────────────────────────────────────── */

/** The mapping half (targets and CCs) — what undo restores. */
export function macroMapSnapshot(): string {
    return JSON.stringify(macros.map((m) => ({ cc: m.cc, targets: m.targets })));
}

export function restoreMacroMap(json: string): void {
    try {
        const arr = JSON.parse(json);
        if (!Array.isArray(arr)) return;
        for (let i = 0; i < MACRO_COUNT; i++) {
            const o = arr[i] ?? {};
            macros[i].cc = typeof o.cc === 'number' && o.cc >= -1 && o.cc <= 127 ? o.cc | 0 : DEFAULT_CC_BASE + i;
            macros[i].targets = Array.isArray(o.targets) ? o.targets.filter(validTarget).slice(0, MAX_TARGETS) : [];
        }
        mapEpoch++;
    } catch { /* keep what is there */ }
}

/** The whole state, for the Set's UI file. */
export function macroSnapshot(): { v: number; cc: number; targets: MacroTarget[] }[] {
    return macros.map((m) => ({ v: m.v, cc: m.cc, targets: m.targets.map((x) => ({ ...x })) }));
}

/** Restore from the Set's UI file. Values are not re-written to the params:
 *  the chains saved their own values alongside. */
export function restoreMacros(o: unknown): void {
    resetMacros();
    if (!Array.isArray(o)) return;
    restoreMacroMap(JSON.stringify(o));
    for (let i = 0; i < MACRO_COUNT; i++) {
        const v = (o[i] as { v?: unknown } | undefined)?.v;
        if (typeof v === 'number' && isFinite(v)) macros[i].v = Math.max(0, Math.min(127, v | 0));
    }
}
