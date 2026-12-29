/* What the screen says about the jog while a finger is on it. Two answers:
 *
 * THE HINT ("CLICK PAGE", a page's bottom row) is a hold gesture, like
 * hold-a-knob → LFO assign: it appears only after HOLD_MS of a finger resting
 * on the jog without turning it. Someone who grabs the jog to scroll never sees
 * it flash; someone who pauses, unsure what the jog does here, gets told. A
 * turn (or release, or leaving the view) clears it until the next touch.
 *
 * THE ROW of the chain's places (app/chain-row-vm.ts) is there the other way
 * round: a turn brings it at once, a resting finger after the same hold. It
 * goes a moment after the finger does, or at once when a knob is touched. */

import { HOLD_MS } from '../model/constants.js';

export const ROW_LINGER_MS = 700;

const state = { down: false, pressMs: 0, shown: false, row: false, rowUntil: 0 };

/** Take both off the screen; the finger may stay where it is. True when
 *  something visible went — the caller has to repaint without it. */
export function jogHintDrop(): boolean {
    const was = state.shown || state.row;
    state.pressMs = 0;
    state.shown = state.row = false;
    return was;
}

/** Arm on touch; clear on release or view change. True as above. */
export function jogHintTouch(down: boolean): boolean {
    const was = jogHintDrop();
    state.down = down;
    if (down) state.pressMs = Date.now();
    return was;
}

/** The jog touched or let go where the row is its screen: a row on screen
 *  stays, and leaves a moment after the finger. */
export function jogRowTouch(down: boolean): void {
    const up = state.shown || state.row;
    jogHintTouch(down);
    if (!up) return;
    state.pressMs = 0;
    state.row = true;
    state.rowUntil = down ? 0 : Date.now() + ROW_LINGER_MS;
}

/** The jog turned in a chain. */
export function jogRowTurn(): void {
    jogHintDrop();
    state.row = true;
    state.rowUntil = state.down ? 0 : Date.now() + ROW_LINGER_MS;
}

/** Promote a HOLD_MS touch-without-turn to a visible hint, and take a row off
 *  that has had its moment. True: repaint. */
export function jogHintTick(): boolean {
    const now = Date.now();
    if (state.row && state.rowUntil && now >= state.rowUntil) return jogHintDrop();
    if (state.shown || !state.pressMs) return false;
    if (now - state.pressMs < HOLD_MS) return false;
    state.shown = true;
    return true;
}

export function jogHintVisible(): boolean { return state.shown; }
export function jogRowVisible(): boolean { return state.shown || state.row; }
/* A finger on the jog right now, no hold wait: the generator preview names
 * its option at once, since there the jog does only one thing. */
export function jogTouched(): boolean { return state.pressMs > 0 || state.shown; }
