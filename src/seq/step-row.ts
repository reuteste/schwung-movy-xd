/* step-row.ts — the step row's colours in Track view: one meaning a colour.
 *
 *   white        a note                    green       the playhead on a note
 *   amber        a note that ties          dark green  the playhead on an empty step
 *   magenta      a note that slides        red         the playhead while recording
 *   light grey   another note than the pad held down, another slice of an
 *                audio clip, or the length of the step held down
 *   purple       locks and no note         dark grey   a note of an audio clip whose
 *                                                      slice is not there any more
 *   track, dim   empty, inside the loop    dark        outside it */

import { C_BLACK, C_DARKGREY, C_GREEN, C_GREEN_DARK, C_LIGHTGREY, C_LOCK, C_REC_RED, C_SLIDE, C_TIE, C_WHITE, trackColorDim } from './colors.js';
import { audioOccOther, audioStepSilent } from './audio-occ.js';
import { stepHasLock, stepOfOtherNote } from './clip-lights.js';
import { LEG_SLIDE, occHasStep, seqState, stepInLoop, stepLeg } from './state.js';

/* Length-span overlay while a step is held: the steps AFTER the held step, up
 * to its note length, light light-grey (distinct from in-clip dim and brighter
 * than out-of-clip dark-grey; overrides occupied steps as it paints first).
 * Returns -1 when `absStep` is not a span step (caller keeps the normal color). */
export function lengthSpanColor(absStep: number, holdStep: number, holdLen: number, _track: number): number {
    if (holdStep < 0 || holdLen <= 1) return -1;
    if (absStep > holdStep && absStep <= holdStep + holdLen - 1) return C_LIGHTGREY;
    return -1;
}

/* Empty-clip visual metronome: which 4-step beat-group is lit (one per beat, cycling). */
export function metronomeStep(stepInBar: number, engineTick: number): boolean {
    return Math.floor(stepInBar / 4) === Math.floor(engineTick / 96) % 4; // 96 = PPQN
}

/** Absolute step `step` of the clip on `track`, the watched one. */
export function stepColor(step: number, track: number): number {
    if (seqState.lenSteps === 0 && seqState.playing) {
        return metronomeStep(step % 16, seqState.engineTick) ? C_GREEN : C_BLACK;
    }
    /* Outside the loop is not part of the pattern: fully off, over occupancy
     * and playhead, which never land out here. */
    if (seqState.lenSteps > 0 && !stepInLoop(step)) return C_BLACK;
    const span = lengthSpanColor(step, seqState.holdStep, seqState.holdLen, track);
    if (span >= 0) return span;
    const note = occHasStep(step), other = audioOccOther(track, step);
    const silent = (note || other) && audioStepSilent(track, step);
    if (seqState.playing && step === seqState.curStep) {
        if (seqState.recording) return C_REC_RED;
        return (note || other) && !silent ? C_GREEN : C_GREEN_DARK;
    }
    if (silent) return C_DARKGREY;
    if (note) {
        if (stepOfOtherNote(step)) return C_LIGHTGREY;
        const leg = stepLeg(step);
        return leg === 0 ? C_WHITE : leg === LEG_SLIDE ? C_SLIDE : C_TIE;
    }
    if (other) return C_LIGHTGREY;
    if (stepHasLock(step)) return C_LOCK;
    return seqState.lenSteps > 0 ? trackColorDim(track) : C_DARKGREY;
}
