/* drum-override.ts — the seam through which a track's TYPE (R3) and its NOTES
 * TO destination (R4) change what its synth model says about drums.
 *
 * A synth model answers "am I a drum rack, and which kit" from its module
 * (`getDrumConfig`). The app may override that per TRACK: INSTR makes a drum
 * synth chromatic, DRUM gives a melodic synth a plain kit, and a track whose
 * notes go to another track takes that track's kit. The model only knows its
 * own module, so the decision is the app's (track/track-type.ts), registered
 * here to keep the model free of app imports. */

import type { DrumConfig } from '../types/param.js';

export interface DrumOverride {
    cfg: DrumConfig | null;
    names: string[];
    roles: string[];
}

/** `null` = the module's own answer stands. */
type Resolver = (track: number) => DrumOverride | null;

let resolver: Resolver | null = null;

export function setDrumOverride(r: Resolver | null): void { resolver = r; }

export function drumOverrideFor(track: number): DrumOverride | null {
    return resolver ? resolver(track) : null;
}
