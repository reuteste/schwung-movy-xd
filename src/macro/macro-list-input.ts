/* macro-list-input.ts — input while a macro's range list is open
 * (macro-ranges.ts), first look in the router like the track menu's. Play
 * passes, so an end can be set against the running Set; every other press the
 * list does not use is swallowed, and releases pass. */

import { closeMacroList, macroListActive, macroListClick, macroListJog, macroListRelease, macroListRemove,
         macroListStopEdit, macroListTurn } from './macro-ranges.js';

const CC_DELETE = 119, CC_PLAY = 85, CC_KNOB1 = 71;
const signed = (d2: number): number => (d2 >= 1 && d2 <= 63 ? d2 : d2 >= 65 ? d2 - 128 : 0);

/** `true` = consumed. */
export function macroListMidi(data: number[]): boolean {
    if (!macroListActive()) return false;
    const type = data[0] & 0xF0, d1 = data[1], d2 = data[2];
    if (type === 0xB0) {
        if (d1 === MoveMainKnob) { if (signed(d2)) macroListJog(signed(d2)); return true; }
        if (d1 >= CC_KNOB1 && d1 < CC_KNOB1 + 8) {
            const k = d1 - CC_KNOB1;
            if (k < 2 && signed(d2)) macroListTurn(k as 0 | 1, signed(d2));
            return true;
        }
        if (d1 === MoveBack && d2 > 0) { if (!macroListStopEdit()) closeMacroList(); return true; }
        if (d1 === MoveMainButton && d2 > 0) { macroListClick(); return true; }
        if (d1 === CC_DELETE && d2 > 0) { macroListRemove(); return true; }
        if (d1 === CC_PLAY) return false;
        return d2 > 0;
    }
    /* Knob touches are notes 0-7: letting go ends the undo step. */
    if (d1 < 8 && (type === 0x80 || (type === 0x90 && d2 === 0))) { macroListRelease(); return false; }
    return (type === 0x90 && d2 > 0) || type === 0xA0 || type === 0xE0;
}
