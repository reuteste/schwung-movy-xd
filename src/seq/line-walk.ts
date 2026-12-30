/* line-walk.ts — where the little figure of the MONO screen is while the line
 * plays (Bitlock's `walk`): it stands on what sounds, walks along what is held
 * and hops to the next note. */

import { isAccent, lineAt, lineHeld } from './line.js';
import { seqState } from './state.js';

export interface Walk {
    /** The steps of the note it is on and of the next one. */
    a: number; b: number | null;
    /** Where it is, in steps; may lie past the loop's end. */
    x: number;
    /** How far the hop has gone, null while it stands. */
    k: number | null;
    /** It walks along a held note, or crouches after landing. */
    held: boolean; low: boolean;
    jump: number;
}

const LANDS = 0.18, LEAVES = 0.45, LEAVES_TIED = 0.3;

/** `p`: the playhead in steps, with its fraction. Null on an empty line. */
export function walk(p: number): Walk | null {
    const from = seqState.loopStart, len = seqState.lenSteps;
    if (len === 0) return null;
    const real = (x: number): number => from + ((x - from) % len + len) % len;
    const on = (x: number): boolean => lineAt(real(x)) !== null;
    let a = Math.floor(p);
    const least = a - len;
    while (a > least && !on(a)) a--;
    if (!on(a)) return null;
    let last = a;
    while (last + 1 < a + len && !on(last + 1) && lineHeld(real(last + 1)) !== null) last++;
    let b = last + 1;
    while (b < a + len && !on(b)) b++;
    const held = last > a && p >= a + 1;
    const joined = b === last + 1 && lineHeld(real(b)) !== null;
    const start = joined ? b - LEAVES_TIED : last + LEAVES;
    if (p < start) return { a: real(a), b: null, x: Math.max(a, Math.min(p, last)), k: null, held, low: p - a < LANDS, jump: 0 };
    const k = Math.min(1, (p - start) / (b - start)), x0 = Math.min(start, last);
    return { a: real(a), b: real(b), x: x0 + (b - x0) * k, k, held: last > a, low: false,
        jump: joined ? 0 : Math.min(10, 4 + 2 * (b - last)) + (isAccent(lineAt(real(b))!) ? 3 : 0) };
}
