/* audio-occ.ts — every event on an audio clip's step row.
 *
 * A STEPS, HITS or LOOP clip's step row edits one lane, as a drum track's
 * does: the selected slice or jump place (`wlane`). Its own steps are white;
 * the engine also reports the steps holding any other slice (`aocc=`, the
 * same 64 hex as `occ=`), lit in the track's colour so the whole pattern
 * shows. A ONE-SHOT clip is melodic and shows every note already. */

import { trackIsAudio } from '../track/track-type.js';
import { occSum, seqState } from './state.js';

const all = new Uint8Array(32);

/** `aocc=`: the steps with any event on the watched audio clip. */
export function audioOccFromHex(hex: string): void {
    for (let i = 0; i < 32; i++) all[i] = i * 2 + 2 <= hex.length ? parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0 : 0;
}

/** Step `step` of audio track `t`'s clip holds an event of another lane. */
export function audioOccOther(t: number, step: number): boolean {
    if (!trackIsAudio(t) || seqState.watchLane < 0 || step < 0 || step > 255) return false;
    return (all[step >> 3] & (0x80 >> (step & 7))) !== 0;
}

/** Moves when any lane's events do (`occSum`). */
export function audioOccSum(): number { return occSum(all); }

export function resetAudioOcc(): void { all.fill(0); }
