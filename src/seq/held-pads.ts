/* held-pads.ts — the pads and external keys whose notes are being entered, with
 * the track each was pressed on (seq/router-pads.ts writes it).
 *
 * The release goes by this, never by what is on screen: letting go in Session
 * view, on another track or under Rec used to leave the pitch in every step
 * entered from then on, or end the recording of the wrong track's note. */

import { held as chordPads } from '../keyboard/chord-held.js';

export interface HeldPad { track: number; pitch: number; }

/** padNote (or external key) → what it plays, in press order. */
export const heldPads = new Map<number, HeldPad>();

/** Another pad or key is still down on this note, and its release will end the
 *  recording: two chords that share a note, or one pitch on two pads. */
export function noteStillHeld(track: number, pitch: number): boolean {
    for (const h of heldPads.values()) if (h.track === track && h.pitch === pitch) return true;
    for (const c of chordPads.values()) {
        if (c.track === track && (c.started.indexOf(pitch) >= 0 || c.sounding.indexOf(pitch) >= 0)) return true;
    }
    return false;
}
