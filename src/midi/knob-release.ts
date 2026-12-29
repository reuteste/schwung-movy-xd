/* knob-release.ts — what letting go of a knob has to do, noted at the touch.
 *
 * A release that is routed by the page on screen goes to the wrong one when the
 * page, the view or the track changed while the knob was held: the page that
 * was touched then showed the knob as held for good. Each touch leaves its own
 * ending here instead, and the release runs that and nothing else. (The page
 * and model of a module's knob are in knob-page-pin.ts and knob-model-pin.ts.) */

import { createKnobLedger } from './knob-page-pin.js';

const owed = createKnobLedger<() => void>();

export function oweKnobRelease(knob: number, end: () => void): void { owed.set(knob, end); }

/** Run what the touch left. False when it left nothing. */
export function payKnobRelease(knob: number): boolean {
    const end = owed.take(knob);
    end?.();
    return end !== undefined;
}

/** Forget them all: the releases cannot arrive any more (app/input-reset.ts). */
export function clearKnobReleases(): void { owed.clear(); }
