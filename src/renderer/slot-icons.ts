/* slot-icons.ts — what a chain place holds, as an 11x11 picture: a synth, a
 * MIDI effect (the DIN plug) or an audio effect. Shown at twice that size. */

import { drawBits } from './primitives.js';

export type SlotIcon = 'synth' | 'midi' | 'effect';

const SIZE = 11, SCALE = 2;
export const SLOT_ICON_SIZE = SIZE * SCALE;

/* Rows of 11 pixels, bit 10 = leftmost. */
const ICON_BITS: Record<SlotIcon, number[]> = {
    synth: [
        0b00000000000, 0b01000010000, 0b01100011000, 0b01010010100, 0b01001010010, 0b01000110001,
        0b00000000000, 0b11111111111, 0b10101010101, 0b10101010101, 0b11111111111,
    ],
    midi: [
        0b00011111000, 0b00100100100, 0b01000000010, 0b10000000001, 0b10100000101, 0b10000000001,
        0b10010001001, 0b10000100001, 0b01000000010, 0b00100000100, 0b00011111000,
    ],
    effect: [
        0b00000000000, 0b00000000000, 0b11110100010, 0b10000010100, 0b10000010100, 0b11100001000,
        0b10000010100, 0b10000010100, 0b10000100010, 0b00000000000, 0b00000000000,
    ],
};

export function drawSlotIcon(x: number, y: number, icon: SlotIcon): void {
    drawBits(x, y, ICON_BITS[icon], SIZE, 1, SCALE);
}
