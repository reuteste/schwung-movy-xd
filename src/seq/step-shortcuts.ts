/* The shifted step functions: Shift + a step button, Move's own convention.
 *
 * Split out of router-steps.ts because two different branches now reach them —
 * the step row in Track view, and the TRACK SELECTOR in Session view, where the
 * row means tracks but Shift still means these. They are global: the only one
 * that is not is Clip Params, which edits a single clip and so has nowhere to
 * point in Session view. */

import { appState, VIEW_MAIN_PARAMS, VIEW_CLIP_PARAMS, VIEW_CPU, VIEW_FLAGS, VIEW_MIXER, VIEW_SETS } from '../app/state.js';
import { beginGesture } from '../undo/edit.js';
import { trackLabel } from '../undo/label.js';
import {
    MAIN_PAGE_STEPS, STEP_CLIP_PARAMS, STEP_FLAGS, STEP_METRO, STEP_SETS,
    STEP_FULL_VEL, STEP_DOUBLE_LOOP, STEP_QUANTIZE, STEP_CPU, STEP_MACROS, STEP_MIXER, STEP_PUNCH, STEP_STEMS,
} from './constants.js';
import { mapActive, mapDone } from '../macro/map-mode.js';
import { toggleMasterPlace } from '../app/master-jump.js';
import { MASTER_MACRO_INDEX, MASTER_PUNCH_INDEX } from '../chain/config.js';
import { mixerClose, mixerOpen } from './mixer-page.js';
import { openCpuPage } from './cpu-page.js';
import { openSetsPage } from './sets-page.js';
import { currentSetUuid } from './set-session.js';
import { closeParamPage, openParamPage } from './param-page.js';
import { openFlagsPage } from './flags-page.js';
import { seqCmd } from './engine.js';
import { doubleLoop } from './loop-mode.js';
import { seqToast } from './render.js';
import { seqState, setFullVelocity } from './state.js';
import { nextQuantCandidate } from './quant.js';
import { writeClipQuant } from './clip-quant.js';
import { armQuantOverlay } from './quant-overlay.js';
import { watchedTrack } from './watch.js';
import { mlog } from '../log.js';
import { openStemsMenu } from './stems-menu.js';

/** The page a shifted step opens, or -1. (The STEMS dialog closes itself.) */
function pageOfStep(step: number): number {
    if (step in MAIN_PAGE_STEPS) return VIEW_MAIN_PARAMS;
    return step === STEP_SETS ? VIEW_SETS : step === STEP_FLAGS ? VIEW_FLAGS : step === STEP_CLIP_PARAMS ? VIEW_CLIP_PARAMS
        : step === STEP_MIXER ? VIEW_MIXER : step === STEP_CPU ? VIEW_CPU : -1;
}

/* Shift + step button = Move's shifted step functions. Step 10 toggles Full
 * Velocity; further entries (Double Loop = Step 15, Quantize = Step 16) land
 * in later steps. Steps 5/7/9 (0-indexed 4/6/8) open the Main Params page. */
export function shiftStepFunction(step: number): void {
    /* The press that opened a page closes it. */
    if (pageOfStep(step) === appState.currentView) {
        if (step === STEP_MIXER) mixerClose(); else closeParamPage();
        appState.dirty = true;
        return;
    }
    if (step in MAIN_PAGE_STEPS) {
        openParamPage(VIEW_MAIN_PARAMS);
        appState.dirty = true;
        return;
    }
    /* Settings. Reachable in every build — what a release build hides is the
     * measurement flags on it, not the page (flags-visible.ts). */
    /* Sets. Global like Settings: which Set is open is not a Track-view
     * question. */
    if (step === STEP_SETS) {
        openSetsPage(currentSetUuid());
        appState.dirty = true;
        return;
    }
    if (step === STEP_FLAGS) {
        openFlagsPage();
        appState.dirty = true;
        return;
    }
    // Clip Params edits the active/playing clip, so it only opens in Track view
    // (Session view shows the clip grid, not a single clip's params).
    if (step === STEP_CLIP_PARAMS) {
        if (!seqState.sessionMode) openParamPage(VIEW_CLIP_PARAMS);
        appState.dirty = true;
        return;
    }
    if (step === STEP_MIXER) {
        mixerOpen();
        return;
    }
    /* The macros and the punch pads: places of the master chain, from anywhere.
     * The same press goes back. */
    if (step === STEP_MACROS || step === STEP_PUNCH) {
        /* Adding knobs to a macro: done, and that is the MACRO page already. */
        if (mapActive()) { mapDone(); if (step === STEP_MACROS) return; }
        toggleMasterPlace(step === STEP_MACROS ? MASTER_MACRO_INDEX : MASTER_PUNCH_INDEX);
        return;
    }
    if (step === STEP_CPU) {
        openCpuPage();
        appState.dirty = true;
        return;
    }
    if (step === STEP_FULL_VEL) {
        setFullVelocity(!seqState.fullVelocity);
        seqToast(seqState.fullVelocity ? 'Full Velocity On' : 'Full Velocity Off');
    } else if (step === STEP_DOUBLE_LOOP) {
        doubleLoop();
    } else if (step === STEP_METRO) {
        seqCmd('metro ' + (seqState.metro ? 0 : 1));
        seqToast(seqState.metro ? 'Metronome Off' : 'Metronome On');
    } else if (step === STEP_QUANTIZE) {
        cycleQuantize();
    } else if (step === STEP_STEMS) {
        openStemsMenu();
    }
}

/* Shift+Step 16: advance the watched clip's quantization to the next candidate
 * (0 / set default / 100) and show the panel. One gesture key for the whole
 * audition, so pressing through 0 -> 70 -> 100 is a single undo back to where
 * you started rather than three; the panel is the feedback, so no toast. */
export function cycleQuantize(): void {
    const track = watchedTrack();
    const next = nextQuantCandidate(seqState.clipQuant, seqState.defaultQuant);
    mlog('quant: cycle t' + track + ' ' + seqState.clipQuant + '->' + next + ' def ' + seqState.defaultQuant);
    beginGesture('quant:' + track, 'CLIP QUANT', trackLabel(track));
    writeClipQuant(track, next);
    armQuantOverlay(Date.now());
}
