/* list-input.ts — what every list does the same way: how the jog moves, what
 * Shift adds to it, and the one question a list may ask (delete, restore,
 * unload).
 *
 * There is one question for all of them because only one list is ever open. It
 * owns the click, Back and the jog while it stands: click is yes, Back or a
 * turn is no. It carries its own `live`, so a question whose list or reason
 * went away can never be answered by a later click. */

import { appState } from '../app/state.js';

const CC_CAPTURE = 52, CC_COPY = 60, CC_DELETE = 119;

/** Rows a jog detent moves with Shift held. */
export const LIST_JUMP = 8;

export interface ListQuestion {
    /** "DELETE" + "NIGHT DRIVE": asked as one line, and the click's label. */
    verb: string;
    name: string;
    note?: string;
    run(): void;
    live(): boolean;
}

let asked: ListQuestion | null = null;
/* Shift pressed since the list opened. Shift still down from the gesture that
 * opened it (Shift + step, Shift + track, Shift + click) is not meant for it. */
let shift = false;

/** Every list calls this as it opens. */
export function listOpened(): void { shift = false; asked = null; }

/** Hears every event, first in the router. */
export function listShiftMidi(data: number[]): void {
    if ((data[0] & 0xF0) === 0xB0 && data[1] === MoveShift) shift = data[2] > 0;
}
export function listShiftHeld(): boolean { return shift; }

/** Where a turn lands. The whole delta counts (movy-host sums a tick's detents
 *  into one event, so its sign alone would move a fast spin by one row), Shift
 *  jumps, and the ends hold. */
export function listMove(selected: number, count: number, delta: number): number {
    return Math.max(0, Math.min(count - 1, selected + delta * (shift ? LIST_JUMP : 1)));
}

export function listAsk(q: ListQuestion): void { asked = q; appState.dirty = true; }

export function listQuestion(): ListQuestion | null {
    if (asked && !asked.live()) asked = null;
    return asked;
}

/** `true` = the event was the question's. */
export function listQuestionInput(data: number[]): boolean {
    const q = listQuestion();
    if (!q || (data[0] & 0xF0) !== 0xB0) return false;
    const d1 = data[1], d2 = data[2];
    if (d1 === MoveMainKnob) {
        if (decodeDelta(d2) !== 0) asked = null;
    } else if (d2 === 0) {
        return false;                       // releases always pass
    } else if (d1 === MoveBack) {
        asked = null;
    } else if (d1 === MoveMainButton) {
        asked = null;
        q.run();
    } else {
        /* The list's own buttons and the knobs wait for the answer. */
        return d1 === CC_CAPTURE || d1 === CC_COPY || d1 === CC_DELETE || (d1 >= 71 && d1 <= 78);
    }
    appState.dirty = true;
    return true;
}
