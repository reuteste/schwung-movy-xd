/* audio-cuts.ts — where an AUDIO track's clip is cut: the slices of a SLICE
 * clip, the places a LOOP clip's notes jump to and the parts of the recording
 * its pads pick. 16 equal ones, or at the hits the engine reports. */

import { audioClipSettings, audioRegionLen, audioRegionStart, SLICES } from './audio-clip-state.js';

/* `ahs=`: where a clip cut at its hits is cut, in steps of the take (X15), and
 * on a LOOP clip `aht=`, the same for the whole take, which its pads pick from.
 * Cleared at every status parse, as `aocc` is: a status without them has none. */
let hitStarts: number[] = [], takeHits: number[] = [];
const stepsOf = (hex: string): number[] => Array.from({ length: hex.length >> 2 }, (_, i) => parseInt(hex.substr(i * 4, 4), 16) / 16);
export function audioHitStartsFromHex(hex: string): void { hitStarts = stepsOf(hex); }
export function audioTakeHitsFromHex(hex: string): void { takeHits = stepsOf(hex); }
export function resetAudioHitStarts(): void { if (hitStarts.length) hitStarts = []; if (takeHits.length) takeHits = []; }
export function audioHitStarts(): readonly number[] { return hitStarts; }

/** Where the clip is cut, in steps of the take, then where the region ends: a
 *  SLICE clip's slices, or the places a LOOP clip's notes jump to. At the hits,
 *  or on the even grid (16 equal ones, or until the hits are in). */
export function audioCuts(): number[] {
    const clip = audioClipSettings(), start = audioRegionStart(), len = audioRegionLen();
    if (clip.oneshot || len <= 0) return [];
    const even = Array.from({ length: SLICES }, (_, i) => start + (i * len) / SLICES);
    return [...(clip.hits && hitStarts.length ? hitStarts : even), start + len];
}

/** Part `n` of a LOOP clip's whole take, which its pads pick, as [from, to] in
 *  steps, or null past the last hit. */
export function audioTakePart(n: number, takeSteps: number): [number, number] | null {
    if (!audioClipSettings().hits || !takeHits.length) return [(n * takeSteps) / SLICES, ((n + 1) * takeSteps) / SLICES];
    return n < takeHits.length ? [takeHits[n], takeHits[n + 1] ?? takeSteps] : null;
}

/** Where slice `n` of a SLICE clip starts, in steps of the take: at
 *  its hit, or on the even grid (STEPS, and HITS until the hits are in). */
export function audioSliceStart(n: number): number {
    const clip = audioClipSettings();
    return (clip.hits ? hitStarts[n] : undefined) ?? clip.slStart + (n * clip.slLen) / SLICES;
}
