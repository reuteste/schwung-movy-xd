/* pad-release.ts — letting go of a pad that played a note.
 *
 * Taken ahead of every view and overlay: what the press started is ended by
 * its release, wherever the user is by then. Each of the ledgers below names
 * the track of the press. False when the pad owes nothing (it launched a clip,
 * or an overlay took the press), which leaves the release to whoever did. */

import { appState } from '../app/state.js';
import { chordPadRelease } from '../keyboard/chord-pads.js';
import { drumPadOff } from '../keyboard/drum-handler.js';
import { noteOff } from '../keyboard/handler.js';
import { monoPadRelease } from '../keyboard/mono-pads.js';
import { buildPadRelease } from '../keyboard/build-pads.js';
import { isSounding, soundingTrack } from '../keyboard/held-notes.js';
import { audioPadOwed, audioPadRelease } from '../seq/audio-pads.js';
import { PAD_MAX, PAD_MIN } from '../seq/constants.js';
import { heldPads } from '../seq/held-pads.js';
import { seqNotePadReleased } from '../seq/router-pads.js';
import { stepRecHoldsPad } from '../seq/step-rec.js';
import { drumConfigFor } from '../track/pad-route.js';

export function padReleased(data: number[]): boolean {
    const type = data[0] & 0xF0, pad = data[1];
    if (pad < PAD_MIN || pad > PAD_MAX) return false;
    if (type !== 0x80 && !(type === 0x90 && data[2] === 0)) return false;
    if (audioPadOwed(pad - PAD_MIN)) {
        audioPadRelease(pad - PAD_MIN);
        appState.dirty = true;
        return true;
    }
    if (chordPadRelease(pad) || monoPadRelease(pad) || buildPadRelease(pad)) { appState.dirty = true; return true; }
    if (!isSounding(pad) && !heldPads.has(pad) && !stepRecHoldsPad(pad)) return false;
    const track = soundingTrack(pad);
    if (track !== undefined && drumConfigFor(track)) drumPadOff(pad);
    else noteOff(pad, PAD_MIN);
    seqNotePadReleased(pad);
    return true;
}
