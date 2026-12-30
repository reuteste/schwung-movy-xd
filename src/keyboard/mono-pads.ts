/* mono-pads.ts — the two upper rows of a MONO track (Bitlock's Mono): the two
 * lower rows play, these shape the line.
 *
 *    -12    -1     +1    +12     .      .     TURN   DICE
 *   ACCENT  TIE   SHORT  ROLL    .      .      <      >
 *
 * They work on the steps held down; while a clip records on the note that
 * sounds, while step recording on the one just written, else on the step
 * touched last (seq/chosen-step.ts). < and > move that one and play its note.
 *
 * ACCENT, TIE, SHORT and ROLL count when they are let go, as they may also be
 * held for what is played meanwhile (seq/line-lent.ts). TURN takes the whole
 * loop one step on, with Shift back; DICE throws new notes of the key. */

import { baseNoteFor, keyboardState, layoutOf } from './state.js';
import { COLS, LAYOUT_LINE, MODE_IN_KEY, PAD_COUNT } from './layouts.js';
import { midiNoteName } from './notes.js';
import { deleteActive } from '../seq/edit-ops.js';
import { seqCmd } from '../seq/engine.js';
import { freezeGuard } from '../seq/freeze.js';
import { chooseStep, chosenStep } from '../seq/chosen-step.js';
import { ACCENT, isLent, lend, lentEnd, lentTick, SHORT, TIE } from '../seq/line-lent.js';
import { ACCENT_VEL, isAccent, isShort, lineAt, lineBefore, lineEmpty, lineHeld, lineReady, lineSounds, lineTick,
    LINE_TPS, MAX_ROLL, PLAIN_VEL, SHORT_TICKS, type LineStep } from '../seq/line.js';
import { SCALES, inScaleFor } from '../seq/scales.js';
import { seqToast } from '../seq/render.js';
import { LEG_NONE, LEG_SLIDE, LEG_TIE, seqState } from '../seq/state.js';
import { heldStepList, markHeldGestured, anyStepHeld } from '../seq/step-edit.js';
import { stepRecActive, stepRecHold, stepRecLast } from '../seq/step-rec.js';
import { pluck } from '../seq/step-rec-preview.js';
import { undoableEdit } from '../undo/edit.js';
import { trackLabel } from '../undo/label.js';

/** A press this short, with nothing played meanwhile, is a tap. */
const TAP_MS = 600;
/** How long the pads and the screen keep showing which step they are about. */
export const LINE_SHOWN_MS = 2000;

export type MonoPad = 'accent' | 'tie' | 'short' | 'roll' | 'back' | 'on'
    | 'down12' | 'down1' | 'up1' | 'up12' | 'turn' | 'dice';
const ROW3: readonly (MonoPad | null)[] = ['accent', 'tie', 'short', 'roll', null, null, 'back', 'on'];
const ROW4: readonly (MonoPad | null)[] = ['down12', 'down1', 'up1', 'up12', null, null, 'turn', 'dice'];
const HOW: readonly MonoPad[] = ['accent', 'tie', 'short', 'roll'];   // index = ACCENT, TIE, SHORT, ROLL
const BY: Partial<Record<MonoPad, number>> = { down12: -12, down1: -1, up1: 1, up12: 12 };

/** Whether pad `i` (0-31) of `track` is one of the two upper rows. */
export function isMonoPad(track: number, i: number): boolean {
    return i >= 2 * COLS && i < PAD_COUNT && layoutOf(track) === LAYOUT_LINE;
}
export function monoPadAt(i: number): MonoPad | null { return (i < 3 * COLS ? ROW3 : ROW4)[i % COLS]; }

const held = new Map<number, { pad: MonoPad | null; track: number }>();
let shownUntil = -1;
let diceUntil = -1;
let away = false;

/* ── which steps ─────────────────────────────────────────────────────────── */

/** The steps the pads are about now, the first one first. */
export function monoTarget(): number[] {
    if (anyStepHeld()) return heldStepList();
    if (stepRecActive() && stepRecLast() >= 0) return [stepRecLast()];
    if (seqState.recording && seqState.playing) {
        const n = lineAt(seqState.curStep) ?? lineBefore(seqState.curStep, true);
        return n ? [n.step] : [];
    }
    const s = chosenStep();
    return s < 0 ? [] : [s];
}

const nameOf = (l: number[]): string => l.length > 1 ? l.length + ' STEPS' : 'STEP ' + (l[0] + 1);

function edit(t: number, verb: string, l: number[], fn: () => void): void {
    undoableEdit(verb, trackLabel(t) + (l.length > 0 ? ' ' + nameOf(l) : ''), fn);
}

/* ── the four that say how a step is played ──────────────────────────────── */

/** For all of `l` as for the first of them. */
function change(t: number, which: number, l: number[]): void {
    if (l.length === 0) { seqToast('NO STEP'); return; }
    const say = (what: string): void => seqToast(nameOf(l) + ' ' + what);
    if (which === TIE) {
        const on = lineHeld(l[0]) === null;
        if (on && !lineBefore(l[0], lineAt(l[0]) !== null)) { seqToast('NO NOTE BEFORE'); return; }
        edit(t, 'TIE', l, () => { for (const s of l) tie(t, s, on); });
        say(on ? 'TIED' : 'TIE OFF');
        return;
    }
    const notes = l.map(lineAt).filter((n): n is LineStep => n !== null);
    if (notes.length === 0) { seqToast('EMPTY STEP'); return; }
    const first = notes[0];
    if (which === ACCENT) {
        const vel = isAccent(first) ? PLAIN_VEL : ACCENT_VEL;
        edit(t, 'ACCENT', l, () => { for (const n of notes) {
            if (n.vel === vel) continue;
            seqCmd(`evel ${t} ${n.step} ${n.step} -1 ${vel - n.vel}`);
            n.vel = vel;
        } });
        say(vel === ACCENT_VEL ? 'ACCENT ON' : 'ACCENT OFF');
    } else if (which === SHORT) {
        const on = !isShort(first);
        edit(t, 'SHORT', l, () => { for (const n of notes) {
            n.gate = on ? SHORT_TICKS : LINE_TPS;
            seqCmd(`slen ${t} ${n.step} ${n.step} -1 ${n.gate}`);
            /* A tied note is as long as the way to the next one. */
            if (on && n.leg !== LEG_NONE) { n.leg = LEG_NONE; seqCmd(`eleg ${t} ${n.step} ${n.step} -1 0`); }
        } });
        say(on ? 'SHORT ON' : 'SHORT OFF');
    } else {
        const roll = first.roll >= MAX_ROLL ? 1 : first.roll + 1;
        edit(t, 'ROLL', l, () => { for (const n of notes) {
            n.roll = roll;
            seqCmd(`eroll ${t} ${n.step} ${n.step} -1 ${roll}`);
        } });
        say(roll > 1 ? 'ROLL X' + roll : 'ROLL OFF');
    }
}

function tie(t: number, step: number, on: boolean): void {
    const here = lineAt(step) !== null, n = lineBefore(step, here);
    if (!n) return;
    seqCmd(`ltie ${t} ${step} ${on ? 1 : 0}`);
    n.leg = on && here ? LEG_TIE : LEG_NONE;
    if (!here) n.gate = Math.max(1, (step + (on ? 1 : 0) - n.step) * LINE_TPS);
}

/* ── notes ───────────────────────────────────────────────────────────────── */

const heard = (n: LineStep): number => Math.max(0, Math.min(127, n.pitch + seqState.clipTranspose));

/* One step up or down: in In Key the next note of the key. */
function moved(pitch: number, by: number): number {
    let to = pitch + by;
    if (Math.abs(by) === 1 && keyboardState.mode === MODE_IN_KEY) {
        while (to > 0 && to < 127 && !inScaleFor(to + seqState.clipTranspose, keyboardState.rootPc, keyboardState.scale)) to += by;
    }
    return to < 0 || to > 127 ? pitch : to;
}

function shift(t: number, by: number, l: number[]): void {
    const notes = l.map(lineAt).filter((n): n is LineStep => n !== null);
    if (notes.length === 0) { seqToast(l.length === 0 ? 'NO STEP' : 'EMPTY STEP'); return; }
    edit(t, 'NOTE', l, () => { for (const n of notes) {
        const to = moved(n.pitch, by);
        if (to === n.pitch) continue;
        seqCmd(`etrn ${t} ${n.step} ${n.step} -1 ${to - n.pitch}`);
        n.pitch = to;
    } });
    seqToast(nameOf(notes.map((n) => n.step)) + ' ' + midiNoteName(heard(notes[0])));
    listen(t, notes[0]);
}

/* A line that plays is heard anyway. */
function listen(t: number, n: LineStep | null): void {
    if (n && !seqState.playing) pluck(t, heard(n), n.vel);
}

/** < and >: around the loop. */
function go(t: number, by: number): void {
    const len = seqState.lenSteps, from = seqState.loopStart;
    if (len === 0) { seqToast('NO NOTES YET'); return; }
    const at = Math.max(from, chosenStep());
    chooseStep(from + ((at - from + by) % len + len) % len);
    const s = chosenStep(), n = lineSounds(s);
    seqToast('STEP ' + (s + 1) + (n ? ' ' + midiNoteName(heard(n)) : ''));
    listen(t, n);
}

/* ── the whole line ──────────────────────────────────────────────────────── */

function turn(t: number, by: number): void {
    const len = seqState.lenSteps, from = seqState.loopStart;
    edit(t, by > 0 ? 'TURN' : 'TURN BACK', [], () => seqCmd(`lturn ${t} ${by}`));
    /* The chosen step goes along with its note. */
    const at = chosenStep();
    if (at >= from && len > 1) chooseStep(from + ((at - from + by) % len + len) % len);
    seqToast(by > 0 ? 'TURNED ONE STEP' : 'TURNED BACK');
}

function dice(t: number, nowMs: number): void {
    const bits = SCALES[keyboardState.scale].degrees.reduce((b, d) => b | 1 << d, 0);
    const seed = 1 + Math.floor(Math.random() * 0x3FFFFFFF);
    edit(t, 'DICE', [], () => seqCmd(`ldice ${t} ${baseNoteFor(t)} ${bits} ${seed}`));
    diceUntil = nowMs + 380;
    seqToast('NEW NOTES');
}

/* ── presses ─────────────────────────────────────────────────────────────── */

/** A press on one of the two upper rows. Always consumed. */
export function monoPadPress(padNote: number, i: number, track: number, shiftHeld: boolean, nowMs = Date.now()): void {
    const pad = monoPadAt(i);
    held.set(padNote, { pad, track });
    if (pad === null || deleteActive() || freezeGuard(track)) return;
    away = false;
    shownUntil = nowMs + LINE_SHOWN_MS;
    const steps = anyStepHeld();
    if (steps) markHeldGestured();
    const how = HOW.indexOf(pad);
    if (how >= 0) {
        if (steps) change(track, how, heldStepList()); else lend(how, nowMs);
        return;
    }
    if (pad === 'back' || pad === 'on') { if (!steps) go(track, pad === 'on' ? 1 : -1); return; }
    const by = BY[pad];
    if (by !== undefined) { shift(track, by, monoTarget()); return; }
    if (lineEmpty()) { seqToast('NO NOTES YET'); return; }
    if (pad === 'turn') turn(track, shiftHeld ? -1 : 1); else dice(track, nowMs);
}

/** A release on a pad. True if it was one of these. */
export function monoPadRelease(padNote: number, nowMs = Date.now()): boolean {
    const h = held.get(padNote);
    if (!h) return false;
    held.delete(padNote);
    const how = h.pad === null ? -1 : HOW.indexOf(h.pad);
    if (how < 0) return true;
    shownUntil = nowMs + LINE_SHOWN_MS;
    const ms = lentEnd(how, nowMs);
    if (ms < 0 || ms >= TAP_MS) return true;
    /* While step recording TIE holds the last note over the step it is on. */
    if (how === TIE && stepRecActive() && stepRecLast() >= 0) { stepRecHold(); seqToast('HELD'); return true; }
    change(h.track, how, monoTarget());
    return true;
}

/** One of the upper pads is down, or was a moment ago: the lights and the
 *  screen show which step they are about. */
export function monoShown(nowMs = Date.now()): boolean {
    if (away) return false;
    for (const h of held.values()) if (h.pad !== null) return true;
    return nowMs < shownUntil;
}

/** The step to point out on the step row, or -1: held steps and the head of
 *  step recording speak for themselves. */
export function monoPointsAt(): number {
    return !monoShown() || anyStepHeld() || stepRecActive() ? -1 : monoTarget()[0] ?? -1;
}

/** The line stays up for as long again, if it is up. */
export function monoStays(nowMs = Date.now()): void {
    if (monoShown(nowMs)) shownUntil = nowMs + LINE_SHOWN_MS;
}

/** Per tick with the pads up: the line, which stays while a step is held, and
 *  the pads held while recording. */
export function monoTick(track: number, nowMs = Date.now()): boolean {
    if (anyStepHeld()) monoStays(nowMs);
    const changed = lineTick();
    lentTick(track);
    return changed;
}

/** A knob or the wheel was turned: its page comes back until the next press. */
export function monoAway(): void { shownUntil = -1; away = true; }
/** A finger on a knob is enough, but not while a step is held: then the line
 *  stays until the knob turns. */
export function monoKnobTouched(): void { if (!anyStepHeld()) monoAway(); }

/** Whether ACCENT, TIE, SHORT or ROLL (0-3) is on, for the step they are about
 *  or for what is played now. */
export function monoHow(how: number): boolean {
    const s = monoTarget()[0] ?? -1, n = s >= 0 ? lineAt(s) : null;
    return isLent(how) || (how === TIE ? s >= 0 && lineReady() && lineHeld(s) !== null
        : n !== null && (how === ACCENT ? isAccent(n) : how === SHORT ? isShort(n) : n.roll > 1));
}

/** Counts while DICE is throwing, else 0. */
export function monoWild(nowMs = Date.now()): number { return nowMs < diceUntil ? 1 + Math.floor(nowMs / 60) % 1000 : 0; }

export function resetMonoPads(): void { held.clear(); shownUntil = -1; diceUntil = -1; away = false; }

/* ── lights ──────────────────────────────────────────────────────────────── */

export type MonoLight = 'off' | 'pressed' | 'accent' | 'tie' | 'slide' | 'short' | 'roll'
    | 'moves' | 'moves12' | 'go' | 'line';

/** What pad `i` shows and whether it is on; the colours are seq/pads.ts's. */
export function monoLight(i: number, padNote: number, nowMs = Date.now()): { light: MonoLight; on: boolean } {
    const pad = monoPadAt(i);
    if (pad === null) return { light: 'off', on: false };
    const how = HOW.indexOf(pad);
    const s = monoTarget()[0] ?? -1, n = s >= 0 ? lineAt(s) : null;
    if (how >= 0) {
        if (how === TIE && s >= 0 && lineReady() && lineHeld(s)?.leg === LEG_SLIDE) return { light: 'slide', on: true };
        return { light: pad as MonoLight, on: monoHow(how) };
    }
    if (held.has(padNote)) return { light: 'pressed', on: true };
    if (pad === 'back' || pad === 'on') return { light: 'go', on: true };
    if (pad === 'turn' || pad === 'dice') {
        return pad === 'dice' && nowMs < diceUntil && nowMs % 200 < 100 ? { light: 'pressed', on: true } : { light: 'line', on: !lineEmpty() };
    }
    return { light: Math.abs(BY[pad]!) === 1 ? 'moves' : 'moves12', on: n !== null };
}
