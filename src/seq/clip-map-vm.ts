/* clip-map-vm.ts — the Clip Parameters page's picture of the clip: every step,
 * whether it holds a note, and the loop LEN sets over them. The engine keeps
 * the notes a shorter LEN cuts off and reports them still, so they show too.
 *
 * A drum track's steps are the selected pad's (`occ` follows the watched
 * lane), so the header names the pad. An audio clip shows every event it has. */

import { appState } from '../app/state.js';
import { trackIsAudio } from '../track/track-type.js';
import { audioOccOther, audioOccSum } from './audio-occ.js';
import { occHasStep, occSum, seqState } from './state.js';

const BAR = 16;
const MAX_STEPS = 256;

export interface ClipMapVM {
    /** The loop, in steps: [start, start + len). */
    start: number;
    len: number;
    /** Steps drawn, whole bars: the loop and every note outside it. */
    total: number;
    /** `total` entries, 1 = a note starts here. */
    hits: Uint8Array;
    /** The header's right end: the clip's length, or the pad shown. */
    label: string;
}

export function clipLengthLabel(steps: number): string {
    const bars = Math.floor(steps / BAR), rest = steps % BAR;
    if (bars === 0) return rest + (rest === 1 ? ' STEP' : ' STEPS');
    // Two digits of bars leave no room for the spaces beside the page's tab.
    const plus = bars < 10 ? ' + ' : '+';
    return bars + (bars === 1 ? ' BAR' : ' BARS') + (rest ? plus + rest : '');
}

function drumPad(track: number): number {
    if (seqState.watchLane < 0 || trackIsAudio(track)) return 0;
    return appState.trackModels[track]?.[1]?.getDrumCurrentPad() ?? 0;
}

/** Null with no clip in the slot: there is nothing to show. */
export function buildClipMapVM(track: number): ClipMapVM | null {
    const start = seqState.loopStart, len = seqState.lenSteps;
    if (len <= 0) return null;
    const lit = (s: number): boolean => occHasStep(s) || audioOccOther(track, s);
    let end = Math.min(MAX_STEPS, start + len);
    for (let s = MAX_STEPS - 1; s >= end; s--) if (lit(s)) end = s + 1;
    const total = Math.min(MAX_STEPS, Math.ceil(end / BAR) * BAR);
    const hits = new Uint8Array(total);
    for (let s = 0; s < total; s++) hits[s] = lit(s) ? 1 : 0;
    const pad = drumPad(track);
    return { start, len, total, hits, label: pad > 0 ? 'PAD ' + pad : clipLengthLabel(len) };
}

/** What the picture depends on, cheap enough to ask every tick (tick.ts). */
export function clipMapSig(track: number): string {
    return seqState.loopStart + ':' + occSum() + ':' + audioOccSum() + ':' + drumPad(track);
}
