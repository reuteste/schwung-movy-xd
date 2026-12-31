/* macro-target.ts — one parameter a macro turns: its range, and the values the
 * macro writes to it. */

import { componentPort } from '../track/registry.js';
import { TRACK_COUNT } from '../track/ref.js';

export interface MacroTarget {
    /** Track index, or -1 for a master-chain component. */
    t: number;
    /** Component key as the knob reports it: `synth`, `fx1`, `mfx:fx2`, `snd0`. */
    c: string;
    /** The param's io key. */
    k: string;
    min: number;
    max: number;
    type: string;
    options?: string[];
    wiresNames?: boolean;
    /** What the module calls it (a Set from before 0.45: its key). */
    n: string;
    /** The macro's two ends for this parameter, in its own units (an enum's
     *  option index); absent = the whole range, lo > hi = inverted (X22). */
    lo?: number;
    hi?: number;
}

/** From a saved Set: the fields a target cannot do without. */
export function validTarget(x: unknown): x is MacroTarget {
    const o = x as MacroTarget;
    return !!o && typeof o.t === 'number' && typeof o.c === 'string' && typeof o.k === 'string'
        && typeof o.min === 'number' && typeof o.max === 'number' && typeof o.type === 'string'
        && typeof o.n === 'string';
}

/** The value string macro position `v` (0-127) writes to `x`. */
export function targetValue(x: MacroTarget, v: number): string {
    const f = Math.max(0, Math.min(127, v)) / 127;
    const [lo, hi] = targetEnds(x);
    return unitsValue(x, lo + f * (hi - lo));
}

/** What a target can be set to: its range, an enum's option indexes. */
export function targetBounds(x: MacroTarget): [number, number] {
    return x.type === 'enum' && x.options && x.options.length > 0 ? [0, x.options.length - 1] : [x.min, x.max];
}

/** The target's values with the macro at 0 and at 127. */
export function targetEnds(x: MacroTarget): [number, number] {
    const [min, max] = targetBounds(x);
    const inside = (v: number | undefined, d: number): number =>
        typeof v === 'number' && isFinite(v) ? Math.max(min, Math.min(max, v)) : d;
    return [inside(x.lo, min), inside(x.hi, max)];
}

/** The wire string of `raw`, a value in the target's own units. */
export function unitsValue(x: MacroTarget, raw: number): string {
    if (x.type === 'enum' && x.options && x.options.length > 0) {
        const idx = Math.round(raw);
        return x.wiresNames ? x.options[idx] : String(idx);
    }
    if (x.type === 'int' || x.type === 'bool') return String(Math.round(raw));
    return String(Math.round(raw * 10000) / 10000);
}

/** ...and as the screen shows it. */
export function unitsLabel(x: MacroTarget, v: number): string {
    if (x.type === 'enum' && x.options?.length) return (x.options[Math.round(v)] ?? '').toUpperCase().slice(0, 6);
    if (x.type !== 'float') return String(Math.round(v));
    const span = x.max - x.min;
    return v.toFixed(span <= 2 ? 2 : span <= 20 ? 1 : 0);
}

/** What the parameter is called. */
export function targetName(x: MacroTarget): string { return x.n.replace(/_/g, ' ').toUpperCase(); }
/** Where it is: T1-T16, or M for the master chain. */
export function targetPlace(x: MacroTarget): string { return x.t < 0 ? 'M' : 'T' + (x.t + 1); }

/** The parameter as its module holds it. */
export function readTarget(x: MacroTarget): string | null {
    return x.t >= TRACK_COUNT ? null : componentPort(x.t < 0 ? 0 : x.t, x.c).getParam(x.c + ':' + x.k);
}
/** Write a wire string to it. */
export function writeTargetRaw(x: MacroTarget, val: string): void {
    if (x.t < TRACK_COUNT) componentPort(x.t < 0 ? 0 : x.t, x.c).setParam(x.c + ':' + x.k, val);
}
/** Write where macro position `v` puts it. */
export function writeTarget(x: MacroTarget, v: number): void { writeTargetRaw(x, targetValue(x, v)); }
