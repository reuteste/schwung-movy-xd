/* chosen-step.ts — the step the MONO pads work on while none is held: the one
 * touched last. It goes along with the bar on the step row, so the pads never
 * change a step that cannot be seen. */

import { NUM_STEP_BUTTONS } from './constants.js';
import { seqState } from './state.js';

let place = 0;      // within the bar on the step row
let clip = '';

/* Another track or clip starts at its first step again. */
function follow(): void {
    const t = seqState.reportedTrack;
    const now = t + ':' + (seqState.session[t]?.selected ?? 0);
    if (now === clip) return;
    clip = now;
    place = 0;
}

/** The chosen step, or -1 when the bar shown has none that plays. */
export function chosenStep(): number {
    follow();
    const bar = seqState.barOffset * NUM_STEP_BUTTONS;
    const first = Math.max(bar, seqState.loopStart);
    const last = Math.min(bar + NUM_STEP_BUTTONS, seqState.loopStart + seqState.lenSteps) - 1;
    return last < first ? -1 : Math.max(first, Math.min(last, bar + place));
}

/** A step was touched. The bar on the step row follows. */
export function chooseStep(step: number): void {
    follow();
    place = step % NUM_STEP_BUTTONS;
    seqState.barOffset = Math.min(Math.floor(step / NUM_STEP_BUTTONS), 15);
}

export function resetChosenStep(): void { place = 0; clip = ''; }
