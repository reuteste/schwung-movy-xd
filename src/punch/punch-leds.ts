/* punch-leds.ts — the pads of the open PUNCH page: a colour per job, white
 * while pressed, pulsing while Shift keeps it on, dark where there is nothing
 * to play (an empty send, no effect in a master slot, a macro without knobs).
 * A master effect that is switched off is grey. */

import { mfxOn } from '../mixer/master-mfx-cells.js';
import { ANIM_NONE, ANIM_PULSE, C_BLACK, C_DARKGREY, C_LIGHTGREY, C_WHITE } from '../seq/colors.js';
import { PAD_MIN } from '../seq/constants.js';
import type { CellLed } from '../seq/session.js';
import { punchHeld, punchLatched, punchReady } from './punch-state.js';
import { PUNCH_PADS, punchPad, type PunchPad } from './punch-pads.js';

const C_TIME = 95, C_TONE = 3, C_THROW = 23, C_MFX = 7, C_MACRO = 9;

function jobColor(p: PunchPad): number {
    if (p.kind === 'fx') return p.n < 8 ? C_TIME : C_TONE;
    if (p.kind === 'mfx') return mfxOn(p.n) ? C_MFX : C_DARKGREY;
    return p.kind === 'throw' ? C_THROW : p.kind === 'macro' ? C_MACRO : C_LIGHTGREY;
}

export function punchPadLed(i: number): CellLed {
    const p = punchPad(i);
    if (!punchReady(p)) return { base: C_BLACK, anim: C_BLACK, channel: ANIM_NONE };
    const c = jobColor(p);
    if (punchHeld(i)) return { base: C_WHITE, anim: C_WHITE, channel: ANIM_NONE };
    if (punchLatched(i)) return { base: c, anim: C_WHITE, channel: ANIM_PULSE };
    return { base: c, anim: c, channel: ANIM_NONE };
}

export function punchPaintGrid(setLed: (note: number, base: number, anim: number, channel: number) => void): void {
    for (let i = 0; i < PUNCH_PADS; i++) {
        const led = punchPadLed(i);
        setLed(PAD_MIN + i, led.base, led.anim, led.channel);
    }
}
