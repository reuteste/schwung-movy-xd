/* audio-occ.ts — every event on an audio clip's step row.
 *
 * A STEPS, HITS or LOOP clip's step row edits one lane, as a drum track's
 * does: the selected slice or jump place (`wlane`). Its own steps are white;
 * the engine also reports the steps holding any other slice (`aocc=`, the
 * same 64 hex as `occ=`), lit light grey so the whole pattern shows. A KEYS clip
 * is melodic and shows every note already.
 *
 * Cut at the hits a clip can have fewer slices or places than its steps were
 * made with. Steps whose notes play none come as `asil=` and are dark grey. */

import { trackIsAudio } from '../track/track-type.js';
import { occSum, seqState } from './state.js';

const all = new Uint8Array(32), silent = new Uint8Array(32);

function fromHex(to: Uint8Array, hex: string): void {
    for (let i = 0; i < 32; i++) to[i] = i * 2 + 2 <= hex.length ? parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0 : 0;
}

/** `aocc=`: the steps with any event on the watched audio clip. */
export function audioOccFromHex(hex: string): void { fromHex(all, hex); }

/** `asil=`: those of them that play nothing. */
export function audioSilentFromHex(hex: string): void { fromHex(silent, hex); }

/** Step `step` of audio track `t`'s clip holds an event of another lane. */
export function audioOccOther(t: number, step: number): boolean {
    if (!trackIsAudio(t) || seqState.watchLane < 0 || step < 0 || step > 255) return false;
    return (all[step >> 3] & (0x80 >> (step & 7))) !== 0;
}

/** Step `step` of audio track `t`'s clip has a note, and no slice for it. */
export function audioStepSilent(t: number, step: number): boolean {
    return step >= 0 && step <= 255 && (silent[step >> 3] & (0x80 >> (step & 7))) !== 0 && trackIsAudio(t);
}

/** Moves when any lane's events do (`occSum`), or the silent steps. */
export function audioOccSum(): string { return occSum(all) + '.' + occSum(silent); }

export function resetAudioOcc(): void { all.fill(0); silent.fill(0); }
