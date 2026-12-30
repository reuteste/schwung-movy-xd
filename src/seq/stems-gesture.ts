/* Record stems: what the dialog's click does (stems-menu.ts) and what it hands
 * the arm — the Set's name and each track's name and colour as movy shows
 * them (seq/stems.ts does the rest). */

import { synthModelOf } from '../app/state.js';
import { moduleReadKey } from '../chain/config.js';
import { componentPort } from '../track/registry.js';
import { trackType } from '../track/track-type.js';
import { currentSetName } from './set-session.js';
import { frozenName, isFrozen } from './freeze.js';
import { trackColor } from './colors.js';
import { armStems, disarmStems, exportStems, stemsPhase } from './stems.js';
import { seqState } from './state.js';
import type { StemChannel } from './stems-arm.js';

const TRACKS = 16;
const RETURNS = 3;

/* A track whose page has not been on screen since the Set opened has a model
 * that never asked for its name, and says a dash: ask the engine. A file was
 * called "12 —.wav" (2026-12-30). */
function synthName(t: number): string {
    const shown = synthModelOf(t)?.getModuleName() ?? '';
    if (shown !== '' && shown !== '—') return shown;
    const [name, id] = componentPort(t, 'synth').getMany(['synth:name', moduleReadKey('synth')]);
    return name || id || '';
}

/** Each track's name as movy shows it: its synth, AUDIO, or what it froze as.
 *  The colour is Move's palette index (export.json `color`). */
export function stemChannels(): StemChannel[] {
    const out: StemChannel[] = [];
    for (let t = 0; t < TRACKS; t++) {
        const name = trackType(t) === 'audio' ? 'Audio' : isFrozen(t) ? frozenName(t) : synthName(t);
        out.push({ name, color: String(trackColor(t)) });
    }
    for (let r = 0; r < RETURNS; r++) out.push({ name: '', color: '' });
    return out;
}

/** Off and stopped, export every scene's clips; off and
 *  playing, arm a take from the next bar; on, stop (or cancel) it. */
export function toggleStems(nowMs = Date.now()): void {
    const p = stemsPhase();
    /* Saving: the arm refuses with a toast until the files are closed. */
    if (p !== 'off' && p !== 'saving') { disarmStems(); return; }
    if (seqState.playing) armStems(currentSetName(), stemChannels(), nowMs);
    else exportStems(currentSetName(), stemChannels(), nowMs);
}
