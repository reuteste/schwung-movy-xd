/* mixer-grid.ts — what the pads, steps and buttons mean while the Session
 * mixer is open (mixer-page.ts owns opening and closing it).
 *
 * The pads are the clip grid turned on its side: eight COLUMNS = the eight
 * tracks whose faders the knobs hold (1-8 or 9-16, following the jog), four
 * ROWS = clip slots, + / − switching slots 1-4 and 5-8. The track buttons
 * launch a row as a scene on all sixteen tracks. The steps are two per pad
 * column — step 1 mutes and step 2 solos the first of the eight tracks, steps
 * 3/4 the second, and so on — so a track's two buttons sit under its column.
 * Mute does nothing here. Everything else — knobs, jog, Delete, Copy,
 * Shift + step — keeps its usual handler. */

import { pageOwnerForComponent } from '../app/page-owner-virtual.js';
import { MIXER_COMPONENT } from '../chain/config.js';
import { trackOfMixerKey, MIXER_KNOBS } from '../mixer/mixer-contract.js';
import { toggleMute, toggleSolo } from '../mixer/track-mutes.js';
import { TRACK_COUNT } from '../track/ref.js';
import { CC_MUTE, CC_TRACK_END, CC_TRACK_START, NUM_STEP_BUTTONS, PAD_MAX, PAD_MIN, STEP_NOTE_BASE } from './constants.js';
import { seqCmd } from './engine.js';
import { sessionCellPress } from './session.js';
import { mixerFieldStep } from './mixer-input.js';

export const GRID_COLS = 8;
export const GRID_ROWS = 4;
export const SLOT_BANKS = 2;            // 8 slots per track, 4 rows at a time
const CC_PLUS = 55, CC_MINUS = 54, CC_BACK = 51;

let slotBank = 0;
/* Presses this module took: their releases are ours too, or the usual
 * handler would see a release with no press (steps: a bit per step). */
let stepPresses = 0;
let ccPresses = new Set<number>();

export function mixerSlotBank(): number { return slotBank; }

/** What a step does: the track it addresses and whether it solos (odd steps,
 *  counted from 0) or mutes (even). `first`: for a caller asking for all 16 —
 *  finding it means finding the mixer's page. */
export function mixerStepTarget(step: number, first = mixerFirstTrack()): { track: number; solo: boolean } {
    return { track: first + (step >> 1), solo: (step & 1) === 1 };
}

/** The first of the eight tracks the knobs (and so the pad columns) address. */
export function mixerFirstTrack(): number {
    const page = pageOwnerForComponent(MIXER_COMPONENT).page;
    const t = trackOfMixerKey(page?.keyAt(0) ?? undefined);
    return t >= 0 ? t - (t % MIXER_KNOBS) : 0;
}

/** Clip slot of a pad row counted from the TOP (row 0 = the top row). */
export function rowSlot(rowFromTop: number): number { return slotBank * GRID_ROWS + rowFromTop; }

/** Track and slot under a pad, or null off the grid. Pad 68 is bottom-left. */
export function mixerPadCell(padNote: number): { track: number; slot: number } | null {
    const idx = padNote - PAD_MIN;
    if (idx < 0 || idx >= GRID_ROWS * GRID_COLS) return null;
    const rowFromTop = GRID_ROWS - 1 - Math.floor(idx / GRID_COLS);
    return { track: mixerFirstTrack() + (idx % GRID_COLS), slot: rowSlot(rowFromTop) };
}

/** Fresh state for each opening: slots 1-4. */
export function resetMixerGrid(): void {
    slotBank = 0;
    stepPresses = 0;
    ccPresses = new Set<number>();
}

function cc(d1: number, on: boolean, press: () => void): boolean {
    if (on) { ccPresses.add(d1); press(); return true; }
    if (!ccPresses.has(d1)) return false;
    ccPresses.delete(d1);
    return true;
}

/** Input while the mixer is open. True = consumed. `close` closes the mixer. */
export function mixerGridInput(data: number[], shiftHeld: boolean, close: () => void): boolean {
    const type = data[0] & 0xF0, d1 = data[1], d2 = data[2];
    const on = (type === 0x90 || type === 0xB0) && d2 > 0;
    if ((type === 0x90 || type === 0x80) && d1 >= PAD_MIN && d1 <= PAD_MAX) {
        const cell = on ? mixerPadCell(d1) : null;
        if (cell) sessionCellPress(cell.track, cell.slot);
        return true;                       // the grid owns every pad event
    }
    if ((type === 0x90 || type === 0x80) && d1 >= STEP_NOTE_BASE && d1 < STEP_NOTE_BASE + NUM_STEP_BUTTONS) {
        const step = d1 - STEP_NOTE_BASE, bit = 1 << step;
        if (!on) {
            if (!(stepPresses & bit)) return false;
            stepPresses &= ~bit;
            return true;
        }
        if (shiftHeld) return false;   // Shift + step: the shortcuts
        stepPresses |= bit;
        const { track, solo } = mixerStepTarget(step);
        if (track < TRACK_COUNT) { if (solo) toggleSolo(track); else toggleMute(track); }
        return true;
    }
    if (type !== 0xB0) return false;
    /* Mute's own jobs (mute the active track, Mute + step) would fight the
     * step pairs, so the mixer swallows it. */
    if (d1 === CC_MUTE) return cc(d1, on, () => {});
    if (d1 === CC_PLUS || d1 === CC_MINUS) return cc(d1, on, () => {
        /* Shift: what the knobs set (VOL, PAN, SEND1-3); + is up the list. */
        if (shiftHeld) { mixerFieldStep(d1 === CC_PLUS ? -1 : 1); return; }
        slotBank = Math.max(0, Math.min(SLOT_BANKS - 1, slotBank + (d1 === CC_MINUS ? 1 : -1)));
    });
    if (d1 >= CC_TRACK_START && d1 <= CC_TRACK_END) return cc(d1, on, () => {
        seqCmd('song ' + rowSlot(CC_TRACK_END - d1));   // CC 43 = the top row
    });
    if (d1 === CC_BACK && on) { close(); return true; }
    return false;
}
