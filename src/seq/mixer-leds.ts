/* mixer-leds.ts — the lights of the open Session mixer (mixer-grid.ts says what
 * each control does; this says what it shows).
 *
 * Pads: the clip grid of the eight tracks under the knobs, one column each,
 * same cell colours as Session view. Steps: a pair per shown track — the mute
 * step in the track's colour, dark while it is muted; the solo step white while
 * that track is soloed, dark grey otherwise. Track buttons: the row they
 * launch, lit where any of the sixteen tracks has a clip in that slot. Mute:
 * off (it does nothing here). +/−: lit where there is a slot bank to move to. */

import { trackIsAudio } from '../track/track-type.js';
import { ANIM_NONE, C_BLACK, C_DARKGREY, C_WHITE, trackColor, WHITE_BRIGHT, WHITE_DIM, WHITE_OFF } from './colors.js';
import { CC_TRACK_END, NUM_STEP_BUTTONS, PAD_MIN, STEP_NOTE_BASE } from './constants.js';
import { isSoloed } from '../mixer/track-mutes.js';
import { TRACK_COUNT } from '../track/ref.js';
import { GRID_COLS, GRID_ROWS, SLOT_BANKS, mixerFirstTrack, mixerSlotBank, mixerStepTarget, rowSlot } from './mixer-grid.js';
import { sessionCellColor, type CellLed } from './session.js';
import { seqState } from './state.js';

type AnimSetter = (note: number, base: number, anim: number, channel: number) => void;
type ButtonSetter = (cc: number, color: number) => void;

const CC_MUTE = 88, CC_PLUS = 55, CC_MINUS = 54;

export function mixerPaintGrid(setLed: AnimSetter): void {
    const first = mixerFirstTrack();
    for (let idx = 0; idx < GRID_ROWS * GRID_COLS; idx++) {
        const track = first + (idx % GRID_COLS);
        const slot = rowSlot(GRID_ROWS - 1 - Math.floor(idx / GRID_COLS));
        const st = seqState.session[track];
        if (!st) { setLed(PAD_MIN + idx, C_BLACK, C_BLACK, ANIM_NONE); continue; }
        const led = sessionCellColor({
            exists: (st.exist & (1 << slot)) !== 0, isSel: st.selected === slot,
            isPlaying: st.playing === slot, isQueued: st.queued === slot,
            track, muted: seqState.muted[track], audio: trackIsAudio(track),
        });
        setLed(PAD_MIN + idx, led.base, led.anim, led.channel);
    }
}

/** A step's light: `solo` = it is the track's solo step, not its mute step. */
export function mixerStepLed(track: number, solo: boolean, muted: boolean, soloed: boolean): CellLed {
    if (track >= TRACK_COUNT) return { base: C_BLACK, anim: C_BLACK, channel: ANIM_NONE };
    const c = solo ? (soloed ? C_WHITE : C_DARKGREY)
                   : (muted ? C_BLACK : trackColor(track));
    return { base: c, anim: c, channel: ANIM_NONE };
}

export function mixerPaintSteps(setLed: AnimSetter): void {
    const first = mixerFirstTrack();
    for (let i = 0; i < NUM_STEP_BUTTONS; i++) {
        const { track, solo } = mixerStepTarget(i, first);
        const led = mixerStepLed(track, solo, seqState.muted[track] === true, isSoloed(track));
        setLed(STEP_NOTE_BASE + i, led.base, led.anim, led.channel);
    }
}

/** A row's track button: bright when the row's slot is playing anywhere,
 *  dim when it holds a clip somewhere, off when the slot is empty on all. */
export function mixerRowColor(slot: number): number {
    let any = false;
    for (let t = 0; t < TRACK_COUNT; t++) {
        const st = seqState.session[t];
        if (!st) continue;
        if (st.playing === slot) return WHITE_BRIGHT;
        if (st.exist & (1 << slot)) any = true;
    }
    return any ? WHITE_DIM : WHITE_OFF;
}

export function mixerPaintRows(setButton: ButtonSetter): void {
    for (let r = 0; r < GRID_ROWS; r++) setButton(CC_TRACK_END - r, mixerRowColor(rowSlot(r)));
}

/** Mute and +/− while the mixer is open, or -1 for a button it leaves alone. */
export function mixerButtonColor(cc: number): number {
    if (cc === CC_MUTE) return WHITE_OFF;
    if (cc === CC_MINUS) return mixerSlotBank() < SLOT_BANKS - 1 ? WHITE_DIM : WHITE_OFF;
    if (cc === CC_PLUS) return mixerSlotBank() > 0 ? WHITE_DIM : WHITE_OFF;
    return -1;
}
