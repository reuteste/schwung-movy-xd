import type { DrumConfig } from '../types/param.js';
import { C_LIGHTGREY, C_MUTED, trackColor } from '../seq/colors.js';
import { drumPadOfPhys } from './drum-grid.js';

export interface DrumPadState {
    /** Under a finger. */
    held: boolean;
    /** The clip plays it now. */
    playing: boolean;
    /** Muted, or another voice is soloed. */
    silent: boolean;
    /** The clip has notes, but none for this voice (seq/clip-lights.ts). */
    unused: boolean;
}

export function drumPadLedColor(
    padNote:        number,
    padMin:         number,
    drumConfig:     DrumConfig,
    currentPhysPad: number,
    track:          number,
    s:              DrumPadState,
): number {
    if (drumPadOfPhys(padNote, padMin, drumConfig) < 0) return Black;
    /* The selected pad stays white while the clip plays it: the step row shows
     * exactly that voice, and the pad must be found at a glance. Sounding and
     * selected both outrank silenced: a muted voice whose gate is open must
     * still be green. Grey is what a silenced voice looks like AT REST — that
     * is the whole difference between a mute you can read off the grid and one
     * you have to remember. */
    if (s.held)                       return NeonGreen;
    if (padNote === currentPhysPad)   return White;
    if (s.playing)                    return NeonGreen;
    if (s.silent)                     return C_MUTED;
    return s.unused ? C_LIGHTGREY : trackColor(track);
}
