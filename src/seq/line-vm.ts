/* line-vm.ts — the screen of a MONO track's line (Bitlock's): the sixteen steps
 * of the step row as blocks, higher for a higher note, and a little figure that
 * plays them. It is up while one of the upper pads is touched and a moment
 * after, and then for as long as a step is held (keyboard/mono-pads.ts); a knob
 * or the wheel brings its page back at once.
 *
 * All places are worked out here; renderer/line-view.ts only draws. */

import { appState, VIEW_CHAIN, VIEW_KNOBS } from '../app/state.js';
import { keyboardState, layoutOf } from '../keyboard/state.js';
import { LAYOUT_LINE, MODE_IN_KEY } from '../keyboard/layouts.js';
import { midiNoteName } from '../keyboard/notes.js';
import { monoHow, monoShown, monoTarget, monoWild } from '../keyboard/mono-pads.js';
import { NUM_STEP_BUTTONS } from './constants.js';
import { chosenStep } from './chosen-step.js';
import { isAccent, isShort, lineAt, lineHeld, lineReady, lineSounds, LINE_TPS, type LineStep } from './line.js';
import { walk } from './line-walk.js';
import { noteViewActive } from './note-view.js';
import { SCALES } from './scales.js';
import { seqState } from './state.js';
import { anyStepHeld } from './step-edit.js';
import { stepRecActive, stepRecHead } from './step-rec.js';

/** `y` is the block's row; null: the step is silent. */
export interface LineCell { y: number | null; on: boolean; accent: boolean; short: boolean; roll: number; tieFrom: number | null; }
/** 0 upright, 1 crouching, 2 asleep. `xs`: more than one where the loop's end is near. */
export interface LineFigure { xs: number[]; y: number; pose: 0 | 1 | 2; }
export interface LineVM {
    tab: string; name: string; right: string;
    /** null: outside the loop. */
    cells: (LineCell | null)[];
    cur: number; writes: boolean; empty: boolean;
    figure: LineFigure | null;
    note: string;
    how: { name: string; on: boolean }[];
}

const STEP_W = 8, FLOOR = 36, HIGHEST = 15, MIDDLE = 27, LOW_SPAN = 12;
const AIR = 14;                 // the figure's highest row
const HOP_MS = 170, BREATH_MS = 2600, NAP_MS = 150;
const HOW = ['ACC', 'TIE', 'SHORT', 'ROLL'];

/** Whether the line is what the screen shows. */
export function lineScreenActive(nowMs = Date.now()): boolean {
    if (seqState.sessionMode || noteViewActive() || !monoShown(nowMs) || !lineReady()) return false;
    const v = appState.currentView;
    return (v === VIEW_CHAIN || v === VIEW_KNOBS) && layoutOf(appState.activeTrack.index) === LAYOUT_LINE;
}

const heard = (n: LineStep): number => n.pitch + seqState.clipTranspose;

/* The hop from the step chosen before to the one chosen now. */
let hop: { x: number; y: number; fromX: number; fromY: number; at: number } | null = null;

function standing(x: number, y: number, now: number): LineFigure {
    const part = (h: { at: number }): number => Math.max(0, Math.min(1, (now - h.at) / HOP_MS));
    if (!hop) hop = { x, y, fromX: x, fromY: y, at: now - 2 * HOP_MS };
    else if (hop.x !== x || hop.y !== y) {
        const k = part(hop);
        hop = { x, y, fromX: hop.fromX + (hop.x - hop.fromX) * k, fromY: hop.fromY + (hop.y - hop.fromY) * k, at: now };
    }
    const k = part(hop), high = hop.fromX === x ? 3 : 8;
    const pose = k < 1 ? 0 : now - hop.at < HOP_MS + 60 ? 1 : now % BREATH_MS > BREATH_MS - NAP_MS ? 2 : 0;
    return { xs: [Math.round(hop.fromX + (x - hop.fromX) * k)],
        y: Math.round(Math.max(AIR, hop.fromY + (y - hop.fromY) * k - high * 4 * k * (1 - k))), pose };
}

export function buildLineVM(nowMs = Date.now()): LineVM {
    const track = appState.activeTrack.index;
    const off = seqState.barOffset * NUM_STEP_BUTTONS, from = seqState.loopStart, len = seqState.lenSteps;
    const inBar = Array.from({ length: NUM_STEP_BUTTONS }, (_, i) => off + i);
    const starts = inBar.map(lineAt).filter((n): n is LineStep => n !== null).map(heard);
    const top = Math.max(...starts), bottom = Math.min(...starts);
    const mid = (top + bottom) / 2, span = Math.max(LOW_SPAN, top - bottom);
    const wild = monoWild(nowMs);
    const rowOf = (n: LineStep, i: number): number => wild ? 18 + (wild * 7 + i * 11) % 15
        : starts.length === 0 ? FLOOR
        : Math.max(HIGHEST, Math.min(FLOOR, Math.round(MIDDLE - (heard(n) - mid) / span * 15)));

    const cells = inBar.map((s, i): LineCell | null => {
        if (s < from || s >= from + len) return null;
        const n = lineAt(s), before = lineHeld(s), sounds = n ?? before;
        return { y: sounds ? rowOf(sounds, i) : null, on: n !== null,
            accent: n !== null && isAccent(n), short: n !== null && isShort(n), roll: n?.roll ?? 1,
            tieFrom: n && before ? rowOf(before, i - 1) : null };
    });

    /* What the figure stands on: the note, higher on an accent. */
    const topOf = (s: number): number => {
        const n = lineAt(s);
        if (!n) { const h = lineHeld(s); return h ? rowOf(h, s - off) : FLOOR + 1; }
        return rowOf(n, s - off) - (isAccent(n) ? 3 : n.roll > 1 ? 1 : 0);
    };
    const target = monoTarget(), held = anyStepHeld(), writes = stepRecActive() && !held;
    const w = seqState.playing && seqState.curStep >= 0 ? walk(seqState.posTick / LINE_TPS) : null;
    let figure: LineFigure | null = null;
    if (w) {
        hop = null;
        const low = w.held ? rowOf(lineAt(w.a)!, w.a - off) : topOf(w.a);
        const y = w.k === null ? low : Math.max(AIR, low + (topOf(w.b!) - low) * w.k - w.jump * 4 * w.k * (1 - w.k));
        const x = Math.round((w.x - off) * STEP_W) + 4;
        const xs = [x - len * STEP_W, x, x + len * STEP_W].filter((q) => q > -4 && q < 132);
        if (xs.length > 0) figure = { xs, y: Math.round(y), pose: w.k === null && w.low ? 1 : 0 };
    } else {
        const s = target[0] ?? chosenStep();
        if (s >= off && s < off + NUM_STEP_BUTTONS) figure = standing((s - off) * STEP_W + 4, topOf(s), nowMs);
    }

    const cur = writes ? stepRecHead() : target[0] ?? -1;
    const about = cur < 0 ? null : lineSounds(target[0] ?? cur);
    const scale = SCALES[keyboardState.scale] ?? SCALES[0];
    return {
        tab: String(track + 1),
        name: writes ? 'STEP REC' : seqState.playing && seqState.recording && !held ? 'RECORDING'
            : target.length > 1 ? target.length + ' STEPS' : target.length === 1 ? 'STEP ' + (target[0] + 1) : '',
        right: keyboardState.mode === MODE_IN_KEY
            ? midiNoteName(keyboardState.rootPc).replace(/-?\d+$/, '') + ' ' + scale.name.toUpperCase() : 'ALL NOTES',
        cells, cur: cur - off, writes, empty: starts.length === 0, figure,
        note: about ? midiNoteName(heard(about)) : '-',
        how: HOW.map((name, i) => ({ name, on: monoHow(i) })),
    };
}

export function resetLineVM(): void { hop = null; }
