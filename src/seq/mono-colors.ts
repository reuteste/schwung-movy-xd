/* mono-colors.ts — what the upper pads of a MONO track and of BUILD look like
 * (keyboard/mono-pads.ts, keyboard/build-pads.ts). TIE has the colour a tied step has on the step row,
 * and shows a slide in the slide's; the others keep off those two.
 *
 * On and off are clear at a glance on the device (the user, 2026-12-30). */

import { C_BLACK, C_DARKGREY, C_LIGHTGREY, C_SLIDE, C_TIE, C_WHITE } from './colors.js';
import { monoPadAt, type MonoLight } from '../keyboard/mono-pads.js';
import type { BuildLight } from '../keyboard/build-pads.js';

/* [on, off] */
const COLORS: Record<MonoLight, readonly [number, number]> = {
    off:     [C_BLACK, C_BLACK],
    pressed: [C_WHITE, C_WHITE],
    accent:  [3, 69],                  // Bright Orange, dim
    tie:     [C_TIE, 73],              // Light Amber, a dark amber
    slide:   [C_SLIDE, 73],
    short:   [9, 81],                  // Bright Lime, dim
    roll:    [46, 95],                 // Pale Cyan, a dark blue
    moves:   [17, 97],                 // Royal Blue, dim
    moves12: [16, 97],                 // Azure Blue, dim
    go:      [C_LIGHTGREY, C_LIGHTGREY],
    line:    [7, C_DARKGREY],          // Vivid Yellow
};

export function monoColor(light: MonoLight, on: boolean): number { return COLORS[light][on ? 0 : 1]; }

const PREVIEW: Record<string, MonoLight> = { down12: 'moves12', up12: 'moves12', down1: 'moves', up1: 'moves', back: 'go', on: 'go' };

/** The dim one, for the pads while SELECT TYPE is open. */
export function monoPreviewColor(i: number): number {
    const pad = monoPadAt(i);
    if (pad === null) return C_BLACK;
    if (pad === 'turn' || pad === 'dice') return 77;
    const l = PREVIEW[pad] ?? pad as MonoLight;
    return l === 'go' ? C_DARKGREY : COLORS[l][1];
}

const BUILD: Record<BuildLight, readonly [number, number]> = {
    switch: [3, 69],                   // Bright Orange, dim
    shape:  [9, 81],                   // Bright Lime, dim
    set:    [C_LIGHTGREY, C_DARKGREY],
};

export function buildColor(light: BuildLight, on: boolean): number { return BUILD[light][on ? 0 : 1]; }

/** The dim one of pad `i` (16-31), for the pads while PADS is being picked. */
export function buildPreviewColor(i: number): number { return i < 24 ? BUILD.switch[1] : i < 28 ? BUILD.shape[1] : C_DARKGREY; }
