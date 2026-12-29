/* Record stems: the two doors (Shift + Step 13, and STEMS on the Set page)
 * and what they hand the arm — the Set's name and each track's name and
 * colour as movy shows them (seq/stems.ts does the rest). */

import { appState } from '../app/state.js';
import { trackType } from '../track/track-type.js';
import { currentSetName } from './set-session.js';
import { frozenName, isFrozen } from './freeze.js';
import { trackColor } from './colors.js';
import { armStems, disarmStems, exportStems, stemsPhase } from './stems.js';
import { seqState } from './state.js';
import type { StemChannel } from './stems-arm.js';

const TRACKS = 16;
const RETURNS = 3;

/** Each track's name as movy shows it: its synth, AUDIO, or what it froze as.
 *  The colour is Move's palette index (export.json `color`). */
export function stemChannels(): StemChannel[] {
    const out: StemChannel[] = [];
    for (let t = 0; t < TRACKS; t++) {
        const synth = isFrozen(t) ? frozenName(t) : appState.trackModels[t]?.[1]?.getModuleName() ?? '';
        out.push({ name: trackType(t) === 'audio' ? 'Audio' : synth, color: String(trackColor(t)) });
    }
    for (let r = 0; r < RETURNS; r++) out.push({ name: '', color: '' });
    return out;
}

/** Shift + Step 13: off and stopped, export the active clips; off and
 *  playing, arm a take from the next bar; on, stop (or cancel) it. */
export function toggleStems(nowMs = Date.now()): void {
    const p = stemsPhase();
    /* Saving: the arm refuses with a toast until the files are closed. */
    if (p !== 'off' && p !== 'saving') { disarmStems(); return; }
    if (seqState.playing) armStems(currentSetName(), stemChannels(), nowMs);
    else exportStems(currentSetName(), stemChannels(), nowMs);
}

/** The Set page's STEMS cell: 1 starts (an export when stopped, a take when
 *  playing), 0 stops. */
export function setStemsArmed(on: boolean, nowMs = Date.now()): void {
    if (on === (stemsPhase() !== 'off')) return;
    toggleStems(nowMs);
}
