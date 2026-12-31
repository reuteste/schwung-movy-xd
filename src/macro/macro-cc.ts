/* macro-cc.ts — an external controller's CCs moving the macros, and learning
 * one: hold a macro's knob on the MACRO page and move the control. */

import { markUiStateDirty } from '../seq/ui-dirty.js';
import { MACRO_COUNT, macroMapChanged, macros } from './macro-state.js';
import { setMacroValue } from './macros.js';

/** The mod wheel stays with the synth (engine ext_route.rs plays it). */
export const MOD_WHEEL_CC = 1;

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
        macroMapChanged();
        markUiStateDirty();
        return { kind: 'learnt', macro: i, cc };
    }
    let hit = false;
    for (let i = 0; i < MACRO_COUNT; i++) {
        if (macros[i].cc === cc) { setMacroValue(i, val); hit = true; }
    }
    return hit ? { kind: 'moved' } : null;
}
