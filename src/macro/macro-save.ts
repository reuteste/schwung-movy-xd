/* macro-save.ts — the macros in the Set's UI file, and what undo restores. */

import { DEFAULT_CC_BASE, freshMacros, MACRO_COUNT, macroMapChanged, macros, MAX_TARGETS } from './macro-state.js';
import { validTarget, type MacroTarget } from './macro-target.js';
import { setMacroLearn } from './macro-cc.js';

/** The longest name the keyboard's text is kept to; the page shows what fits. */
export const NAME_MAX = 12;
export const cleanName = (s: unknown): string =>
    (typeof s === 'string' ? s.trim().toUpperCase().slice(0, NAME_MAX) : '');

/** The mapping half (names, targets and CCs) — what undo restores. */
export function macroMapSnapshot(): string {
    return JSON.stringify(macros.map((m) => ({ cc: m.cc, name: m.name || undefined, targets: m.targets })));
}

export function restoreMacroMap(json: string): void {
    try {
        const arr = JSON.parse(json);
        if (!Array.isArray(arr)) return;
        for (let i = 0; i < MACRO_COUNT; i++) {
            const o = arr[i] ?? {};
            macros[i].cc = typeof o.cc === 'number' && o.cc >= -1 && o.cc <= 127 ? o.cc | 0 : DEFAULT_CC_BASE + i;
            macros[i].name = cleanName(o.name);
            macros[i].targets = Array.isArray(o.targets) ? o.targets.filter(validTarget).slice(0, MAX_TARGETS) : [];
        }
        macroMapChanged();
    } catch { /* keep what is there */ }
}

/** The whole state, for the Set's UI file. */
export function macroSnapshot(): { v: number; cc: number; name?: string; targets: MacroTarget[] }[] {
    return macros.map((m) => ({ v: m.v, cc: m.cc, name: m.name || undefined, targets: m.targets.map((x) => ({ ...x })) }));
}

/** Restore from the Set's UI file. Values are not re-written to the params:
 *  the chains saved their own values alongside. */
export function restoreMacros(o: unknown): void {
    freshMacros();
    setMacroLearn(-1);
    if (!Array.isArray(o)) return;
    restoreMacroMap(JSON.stringify(o));
    for (let i = 0; i < MACRO_COUNT; i++) {
        const v = (o[i] as { v?: unknown } | undefined)?.v;
        if (typeof v === 'number' && isFinite(v)) macros[i].v = Math.max(0, Math.min(127, v | 0));
    }
}
