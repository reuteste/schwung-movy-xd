/* macro-state.ts — the eight macros themselves, for the files that work on
 * them: macros.ts (values and mapping), macro-cc.ts (external CC) and
 * macro-save.ts (saving and undo). Everything else imports macros.ts. */

import type { MacroTarget } from './macro-target.js';

export const MACRO_COUNT = 8;
export const MAX_TARGETS = 8;
/** M1-M8 listen to CC 20-27 until one is learnt: unassigned in the MIDI spec. */
export const DEFAULT_CC_BASE = 20;

export interface Macro {
    v: number;
    cc: number;
    /** The user's name for it; '' = named after what it turns. */
    name: string;
    targets: MacroTarget[];
}

export const macros: Macro[] = [];
/** Bit per macro with a value not yet written (`macroFlush`). */
export const unwritten = { bits: 0 };

const epochs = { map: 0, set: 0 };
/** Bumped on every mapping change, so the MACRO page knows to re-plan. */
export function macroMapEpoch(): number { return epochs.map; }
/** Bumped when other macros take their place (a Set load): what is open for
 *  one of them closes. */
export function macroSetEpoch(): number { return epochs.set; }
export function macroMapChanged(): void { epochs.map++; }

export function freshMacros(): void {
    macros.length = 0;
    unwritten.bits = 0;   // what the old ones still owed is not the new ones'
    for (let i = 0; i < MACRO_COUNT; i++) macros.push({ v: 0, cc: DEFAULT_CC_BASE + i, name: '', targets: [] });
    epochs.map++;
    epochs.set++;
}
