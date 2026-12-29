/* mixer-page.ts — the Session mixer's lifecycle: hold Session, see the faders.
 *
 * Only from a LATCHED Session view: the first press of an unlatched Session is
 * already the Session peek, and stacking a second meaning on its hold would
 * make the peek open the mixer. Opened once the press has been held
 * MIXER_HOLD_MS with nothing done under it (a step selecting a track or a pad
 * launching a clip makes it a modifier press, and it stays one). It LATCHES:
 * letting go keeps it open, so the pads, steps and track buttons are free to
 * play the mixer grid (mixer-grid.ts). The next Note/Session press, or Back,
 * closes it. Shift + Note/Session and Shift + Step 4 open it from anywhere.
 *
 * Being open IS `currentView === VIEW_MIXER`, like the param pages — no flag
 * to fall out of step with the view the tick draws. */

import { appState, VIEW_MIXER } from '../app/state.js';
import { momentaryCancel, momentaryPlainHold } from './momentary.js';
import { CC_NOTE_SESSION } from './constants.js';
import { resetMixerGrid } from './mixer-grid.js';
import { closeParamPage, paramPageActive } from './param-page.js';
import { seqState } from './state.js';

/* Shorter than the momentary's 500 ms revert threshold on purpose: the mixer
 * is the thing this hold is FOR, so it should not feel like a timeout. */
export const MIXER_HOLD_MS = 300;

let armed = false;
let origin = VIEW_MIXER;
let originSession = true;
/* The current Session press opened or closed the mixer: its release is spent. */
let pressSpent = false;

export function mixerPageActive(): boolean {
    return appState.currentView === VIEW_MIXER;
}

/** A Session press. `latched`: Session was already showing before it. */
export function mixerHoldArm(latched: boolean): void {
    armed = latched;
}

/** Per tick: open once the hold has matured. True when it opened. */
export function mixerHoldTick(nowMs: number): boolean {
    if (!armed || mixerPageActive()) return false;
    if (!momentaryPlainHold(CC_NOTE_SESSION, nowMs, MIXER_HOLD_MS)) {
        /* Released or used: this press is not a mixer press any more. A
         * premature check (not yet held long enough) leaves it armed. */
        if (!momentaryPlainHold(CC_NOTE_SESSION, nowMs, 0)) armed = false;
        return false;
    }
    armed = false;
    mixerOpen();
    /* The press is spent on the mixer: its release must not read as a tap
     * (Session -> Note) or run the peek's restore. */
    momentaryCancel(CC_NOTE_SESSION);
    pressSpent = true;
    return true;
}

/** Open the mixer over whatever is showing (the hold, or Shift + Step 4). */
export function mixerOpen(): void {
    if (paramPageActive()) closeParamPage();
    if (mixerPageActive()) return;
    origin = appState.currentView;
    originSession = seqState.sessionMode;
    /* Session mode on underneath: the pad router already treats the pads as
     * a clip grid there (no live notes to strand), which the mixer grid is. */
    seqState.sessionMode = true;
    appState.currentView = VIEW_MIXER;
    resetMixerGrid();
    appState.dirty = true;
}

/** Close the mixer, back to the view (and Note/Session mode) it opened over. */
export function mixerClose(): void {
    if (!mixerPageActive()) return;
    appState.currentView = origin;
    seqState.sessionMode = originSession;
    appState.dirty = true;
}

/** Leave a param page for another view. The mixer it was opened over goes too:
 *  shown again without the Session mode it runs on, its pads and steps would
 *  be the clip grid's and the tracks'. */
export function leaveParamPage(): void {
    if (!paramPageActive()) return;
    closeParamPage();
    mixerClose();
}

/** A Session press. True when it closed the open mixer (and is spent). */
export function mixerSessionPress(): boolean {
    if (!mixerPageActive()) return false;
    mixerClose();
    pressSpent = true;
    return true;
}

/** Shift + Session: open at once (X2). The press is spent, so its release is
 *  no tap and the mixer stays. */
export function mixerShiftPress(): void {
    mixerOpen();
    pressSpent = true;
}

/** The Session release. True when its press opened or closed the mixer. */
export function mixerRelease(): boolean {
    armed = false;
    const spent = pressSpent;
    pressSpent = false;
    return spent;
}

/* The meters move every block, the knobs only when turned, so the page asks
 * for its own frames — at most one per METER_FRAME_MS, the cap the canvas
 * pages already run at, and only when the engine's numbers changed. */
const METER_FRAME_MS = 33;
let lastMeter = '';
let lastMeterMs = -Infinity;
let lastMutes = -1;

/** `muted` too: a mute or solo redraws the strips' numbers even when no meter
 *  moves (stopped, silent). A bitmask, so the tick allocates nothing. */
export function mixerMeterDue(nowMs: number, raw: string, muted: ArrayLike<boolean>): boolean {
    if (!mixerPageActive()) return false;
    let mask = 0;
    for (let t = 0; t < muted.length; t++) if (muted[t]) mask |= 1 << t;
    if (mask !== lastMutes) { lastMutes = mask; lastMeterMs = nowMs; return true; }
    if (raw === lastMeter || nowMs - lastMeterMs < METER_FRAME_MS) return false;
    lastMeter = raw;
    lastMeterMs = nowMs;
    return true;
}

/* The master MIX page's meters, on the same cap (its caller checks the page
 * is the one showing). */
let lastBus = '';
let lastBusMs = -Infinity;
export function busMeterDue(nowMs: number, raw: string): boolean {
    if (raw === lastBus || nowMs - lastBusMs < METER_FRAME_MS) return false;
    lastBus = raw;
    lastBusMs = nowMs;
    return true;
}

export function resetMixerPage(): void {
    armed = false;
    pressSpent = false;
    mixerClose();
}
