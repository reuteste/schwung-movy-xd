/* macro-ranges.ts — a macro's list: what it turns and how far (X22), a row
 * that adds knobs (map-mode.ts) and one that names it.
 *
 * On the MACRO page, hold a macro's knob and click the jog. The jog picks a
 * parameter, knob 1 sets its FROM (the macro at 0) and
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
import { textEntry } from '../renderer/text-entry-lib.js';
import { appState } from '../app/state.js';
import { seqToast } from '../seq/render.js';
import { macroLabel, macroMapSnapshot, macroName, macroSetEpoch, macroTargets, macroValue, removeTargetAt, setMacroName,
         setTargetEnd } from './macros.js';
import { readTarget, targetBounds, targetEnds, targetName, targetPlace, targetValue, unitsLabel, unitsValue, writeTargetRaw,
         type MacroTarget } from './macro-target.js';
import { mapStart } from './map-mode.js';

/* `edit`: the end the jog turns (0 FROM, 1 TO), or -1 while it picks a row. */
const list = { macro: -1, sel: 0, edit: -1, of: 0 };
/* The rows under the parameters. */
const ROW_ADD = 0, ROW_NAME = 1, EXTRA_ROWS = 2;
const accum: number[] = [];
/* The parameter as it was before the first turn under the cursor. `followed`:
 * it stood where the macro had put it. */
let heard: { value: string; followed: boolean } | null = null;
/* The map before the touch being made, for its undo step. */
let before: string | null = null;

/* A Set load puts other macros under an open list: that closes it. */
export function macroListActive(): boolean { return list.macro >= 0 && list.of === macroSetEpoch(); }
export function macroListMacro(): number { return list.macro; }
const current = (): MacroTarget | undefined => macroTargets(list.macro)[list.sel];

/** Open the list for macro `i`. */
export function openMacroList(i: number): void {
    listOpened();
    list.macro = i; list.sel = 0; list.edit = -1; list.of = macroSetEpoch();
    accum.length = 0; heard = null; before = null;
}

function record(detail: string, was: string, verb = 'MACRO RANGE'): void {
    beginEdit({ key: 'macrorange', verb, target: 'M' + (list.macro + 1), detail,
                close: CLOSE.IMMEDIATE, seq: false });
    recordUiOp('macros', was, macroMapSnapshot());
    endEdit();
}

/** The knob let go: what it did becomes one undo step. */
export function macroListRelease(): void {
    const x = current();
    if (before !== null && x) record(targetName(x), before);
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
    const to = listMove(list.sel, macroTargets(list.macro).length + EXTRA_ROWS, delta);
    if (to !== list.sel) { leaveTarget(); list.sel = to; }
}

/* A jog detent is as much as eight encoder units: one step of a short list. */
const JOG_UNITS = 8;

/** The keyboard, for the macro's own name; an empty one takes it back. */
function rename(i: number): void {
    const te = textEntry();
    if (!te) { seqToast('RENAME NEEDS NEWER SCHWUNG'); return; }
    te.openTextEntry({
        title: '', initialText: macroName(i),
        onConfirm: (text: string) => {
            const was = macroMapSnapshot();
            setMacroName(i, text);
            if (macroMapSnapshot() !== was) record(macroLabel(i), was, 'MACRO NAME');
            appState.dirty = true;
        },
        onCancel: () => { appState.dirty = true; },
    });
}

/** Jog click on a parameter: change FROM, then TO, then done, one undo step
 *  each. Under them: add knobs, and the name. */
export function macroListClick(): void {
    macroListRelease();
    const i = list.macro, extra = list.sel - macroTargets(i).length;
    if (extra === ROW_NAME) { rename(i); return; }
    if (extra === ROW_ADD) { closeMacroList(); mapStart(i); return; }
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
    record('- ' + targetName(x), was);
    list.edit = -1;
    list.sel = Math.min(list.sel, macroTargets(list.macro).length);
}

export function resetMacroList(): void { list.macro = -1; list.sel = 0; list.edit = -1; heard = null; before = null; }

/* ── drawing ─────────────────────────────────────────────────────────────── */

export function buildMacroListVM(): ListVM {
    const params = macroTargets(list.macro), onParam = list.sel < params.length;
    const rows: ListVM['rows'] = params.map((x, i) => {
        const [lo, hi] = targetEnds(x), edit = i === list.sel ? list.edit : -1;
        const a = unitsLabel(x, lo), b = unitsLabel(x, hi);
        return { name: targetPlace(x) + ' ' + targetName(x),
                 value: edit === 0 ? '< ' + a + ' >' : edit === 1 ? '< ' + b + ' >' : a + ' > ' + b };
    });
    rows.push({ name: 'ADD KNOBS', sign: 'plus' }, { name: 'NAME', value: macroName(list.macro) || 'AUTO' });
    return {
        tab: 'M' + (list.macro + 1), name: macroLabel(list.macro),
        rows, selected: list.sel,
        help: list.edit === 0 ? 'FROM: the value at 0.' : list.edit === 1 ? 'TO: the value at 127.'
            : onParam ? 'Knob 1: from. Knob 2: to.'
            : list.sel === params.length ? 'Go to any page and turn the knobs it should move.' : 'What the MACRO page calls it.',
        hints: list.edit >= 0 ? [['JOG', 'CHANGE'], ['CLICK', list.edit === 0 ? 'NEXT' : 'DONE']]
            : onParam ? [['CLICK', 'CHANGE'], [{ icon: 'delete' }, 'TAKE OFF']]
            : [['CLICK', list.sel === params.length ? 'ADD' : 'RENAME'], ['BACK', 'CLOSE']],
    };
}
