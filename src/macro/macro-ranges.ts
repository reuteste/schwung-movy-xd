/* macro-ranges.ts — a macro's targets and their ranges (X22).
 *
 * On the MACRO page, hold a macro's knob and click the jog: a list of what it
 * turns. The jog picks a parameter, knob 1 sets its FROM (the macro at 0) and
 * knob 2 its TO (at 127); FROM above TO inverts it. Clicks go through the two
 * as well: FROM, TO, done, with the jog turning the value. The parameter follows the
 * turn, so an end is set by ear, and goes back when the cursor moves on or
 * Back closes the list: to where the macro has it if the macro had it, else
 * to the value it was found at. Delete takes the parameter off the macro.
 * One undo step per touch. */

import type { ListVM } from '../renderer/list-view.js';
import { listMove, listOpened } from '../seq/list-input.js';
import { countDetents } from '../seq/detent.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';
import { macroMapSnapshot, macroTargets, macroValue, removeTargetAt, setTargetEnd } from './macros.js';
import { readTarget, targetBounds, targetEnds, targetValue, unitsValue, writeTargetRaw,
         type MacroTarget } from './macro-target.js';

/* `edit`: the end the jog turns (0 FROM, 1 TO), or -1 while it picks a row. */
const list = { macro: -1, sel: 0, edit: -1 };
const accum: number[] = [];
/* The parameter as it was before the first turn under the cursor. `followed`:
 * it stood where the macro had put it. */
let heard: { value: string; followed: boolean } | null = null;
/* The map before the touch being made, for its undo step. */
let before: string | null = null;

/* A Set load empties the targets under an open list: that closes it. */
export function macroListActive(): boolean { return list.macro >= 0 && macroTargets(list.macro).length > 0; }
export function macroListMacro(): number { return list.macro; }
const current = (): MacroTarget | undefined => macroTargets(list.macro)[list.sel];

/** Open the list for macro `i`; false when it turns nothing. */
export function openMacroList(i: number): boolean {
    if (macroTargets(i).length === 0) return false;
    listOpened();
    list.macro = i; list.sel = 0; list.edit = -1; accum.length = 0; heard = null; before = null;
    return true;
}

function record(detail: string, was: string): void {
    beginEdit({ key: 'macrorange', verb: 'MACRO RANGE', target: 'M' + (list.macro + 1), detail,
                close: CLOSE.IMMEDIATE, seq: false });
    recordUiOp('macros', was, macroMapSnapshot());
    endEdit();
}

/** The knob let go: what it did becomes one undo step. */
export function macroListRelease(): void {
    const x = current();
    if (before !== null && x) record(x.n.toUpperCase(), before);
    before = null;
}

function leaveTarget(): void {
    macroListRelease();
    const x = current();
    if (x && heard) writeTargetRaw(x, heard.followed ? targetValue(x, macroValue(list.macro)) : heard.value);
    heard = null; accum.length = 0;
}

export function closeMacroList(): void { leaveTarget(); list.macro = -1; list.sel = 0; list.edit = -1; }

export function macroListJog(delta: number): void {
    if (list.edit >= 0) { macroListTurn(list.edit as 0 | 1, delta * JOG_UNITS); return; }
    const to = listMove(list.sel, macroTargets(list.macro).length, delta);
    if (to !== list.sel) { leaveTarget(); list.sel = to; }
}

/* A jog detent is as much as eight encoder units: one step of a short list. */
const JOG_UNITS = 8;

/** Jog click: change FROM, then TO, then done. One undo step each. */
export function macroListClick(): void {
    macroListRelease();
    list.edit = list.edit === 1 ? -1 : list.edit + 1;
}

/** Back while an end is being changed only stops changing it. */
export function macroListStopEdit(): boolean {
    if (list.edit < 0) return false;
    macroListRelease();
    list.edit = -1;
    return true;
}

const same = (a: string, b: string): boolean =>
    a === b || (a.trim() !== '' && b.trim() !== '' && Math.abs(Number(a) - Number(b)) < 1e-3);

/** Knob 1 (`end` 0, FROM) or 2 (1, TO), in raw encoder units. */
export function macroListTurn(end: 0 | 1, delta: number): void {
    const x = current();
    if (!x) return;
    const [min, max] = targetBounds(x), whole = x.type !== 'float';
    /* A list or a short count steps once per 8 units; the rest cross their
     * range in 200, as the MIX page's knobs do. */
    const steps = whole && max - min <= 48 ? countDetents(accum, end, delta) : delta;
    if (steps === 0) return;
    const size = whole ? Math.max(1, Math.round((max - min) / 200)) : (max - min) / 200;
    const to = Math.max(min, Math.min(max, targetEnds(x)[end] + steps * size));
    if (!heard) {
        const value = readTarget(x);
        if (value !== null) heard = { value, followed: same(value, targetValue(x, macroValue(list.macro))) };
    }
    if (before === null) before = macroMapSnapshot();
    setTargetEnd(list.macro, list.sel, end, to);
    writeTargetRaw(x, unitsValue(x, to));
}

/** Delete: take the parameter under the cursor off the macro. */
export function macroListRemove(): void {
    const x = current();
    if (!x) return;
    leaveTarget();
    const was = macroMapSnapshot();
    removeTargetAt(list.macro, list.sel);
    record('- ' + x.n.toUpperCase(), was);
    list.edit = -1;
    const left = macroTargets(list.macro).length;
    if (left === 0) list.macro = -1;
    list.sel = Math.max(0, Math.min(list.sel, left - 1));
}

export function resetMacroList(): void { list.macro = -1; list.sel = 0; list.edit = -1; heard = null; before = null; }

/* ── drawing ─────────────────────────────────────────────────────────────── */

function endLabel(x: MacroTarget, v: number): string {
    if (x.type === 'enum' && x.options?.length) return x.options[Math.round(v)].slice(0, 6);
    if (x.type !== 'float') return String(Math.round(v));
    const span = x.max - x.min;
    return v.toFixed(span <= 2 ? 2 : span <= 20 ? 1 : 0);
}

export function buildMacroListVM(): ListVM {
    return {
        tab: 'M' + (list.macro + 1), name: 'RANGES',
        rows: macroTargets(list.macro).map((x, i) => {
            const [lo, hi] = targetEnds(x), edit = i === list.sel ? list.edit : -1;
            const a = endLabel(x, lo), b = endLabel(x, hi);
            return { name: ((x.t < 0 ? 'M' : 'T' + (x.t + 1)) + ' ' + x.n.replace(/_/g, ' ')).slice(0, 14),
                     value: edit === 0 ? '< ' + a + ' >' : edit === 1 ? '< ' + b + ' >' : a + ' > ' + b };
        }),
        selected: list.sel,
        help: list.edit === 0 ? 'FROM: the value at 0.' : list.edit === 1 ? 'TO: the value at 127.' : 'Knob 1: from. Knob 2: to.',
        hints: list.edit >= 0 ? [['JOG', 'CHANGE'], ['CLICK', list.edit === 0 ? 'NEXT' : 'DONE']]
            : [['CLICK', 'CHANGE'], [{ icon: 'delete' }, 'TAKE OFF']],
    };
}
