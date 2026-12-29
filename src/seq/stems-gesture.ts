/* Record stems: what the dialog's click does (stems-menu.ts) and what it hands
 * the arm — the Set's name and each track's name and colour as movy shows
 * them (seq/stems.ts does the rest). */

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

/** Off and stopped, export the active clips; off and
 *  playing, arm a take from the next bar; on, stop (or cancel) it. */
export function toggleStems(nowMs = Date.now()): void {
    const p = stemsPhase();
    /* Saving: the arm refuses with a toast until the files are closed. */
    if (p !== 'off' && p !== 'saving') { disarmStems(); return; }
    if (seqState.playing) armStems(currentSetName(), stemChannels(), nowMs);
    else exportStems(currentSetName(), stemChannels(), nowMs);
}
