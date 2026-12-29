/* pad-pressure.ts — each track's PRESSURE: what pressing a pad harder sends to
 * its chain. POLY (the pads' own: aftertouch for the note under the finger),
 * CHANNEL (channel pressure, the hardest-pressed pad) or OFF. The engine does
 * the work (movy-dsp pad_pressure.rs); a USB keyboard's aftertouch is played
 * as the keyboard sends it.
 *
 * Kept in ui-state.json, undone as a UI field ('pressure'), and told to the
 * engine by comparison (`padpress`, the selected track's). */

import { TRACK_COUNT } from './ref.js';

/** The values, as the engine reads them. */
export const PRESSURE_MODES = ['OFF', 'POLY', 'CHANNEL'];
const DEFAULT = 1;

const modes: number[] = new Array(TRACK_COUNT).fill(DEFAULT);

export function pressureOf(t: number): number { return modes[t] ?? DEFAULT; }

export function setPressure(t: number, v: number): void {
    if (t >= 0 && t < TRACK_COUNT && PRESSURE_MODES[v]) modes[t] = v;
}

export function pressureSnapshot(): number[] { return modes.slice(); }

/** Tolerant: a Set written before this has every track on POLY. */
export function restorePressure(o: unknown): void {
    modes.fill(DEFAULT);
    if (Array.isArray(o)) for (let t = 0; t < TRACK_COUNT; t++) setPressure(t, o[t]);
}

let pushed = -1;

export function syncPressure(send: (key: string, value: string) => void, active: number): void {
    const v = pressureOf(active);
    if (v === pushed) return;
    pushed = v;
    send('padpress', String(v));
}

export function resetPressureSync(): void { pushed = -1; }
