/* The track menu's input (seq/track-menu.ts), first look in the router while
 * it is open: Back closes, the jog picks a row, a click acts, every other press
 * is swallowed (releases pass, so nothing held at the open sticks). The LOAD
 * SOUND list (sound/sound-menu.ts) takes the same controls while it is up, and
 * Delete and Shift + click for its delete and rename (sound/sound-edit.ts). */

import { appState, synthModelOf, VIEW_CHAIN } from '../app/state.js';
import { selectTrack } from '../track/focus.js';
import { closeTrackMenu, trackMenuActive, trackMenuClick, trackMenuJog, trackMenuRow, trackMenuTrack, ROW_FREEZE,
         trackMenuPicking, trackMenuCancelPick } from './track-menu.js';
import { closeSoundList, soundListActive, soundListAskDelete, soundListClick, soundListDeleting, soundListJog } from '../sound/sound-menu.js';
import { PAD_MIN } from './constants.js';
import { padsPlayNotes } from './router-pads.js';
import { soundDeleteClick, soundDeletePress, soundRenameFlow } from '../sound/sound-edit.js';

const CC_DELETE = 119, CC_PLAY = 85, CC_VOLUME = 79, VOLUME_TOUCH = 8;
const jogDelta = (d2: number): number => (d2 >= 1 && d2 <= 63 ? d2 : d2 >= 65 ? d2 - 128 : 0);

/* Shift pressed while the list is up: Shift still down from the Shift + track
 * that opened the menu must not turn the load into a rename. */
let listShift = false;

function soundListMidi(type: number, d1: number, d2: number): boolean {
    if (type === 0xB0 && d1 === MoveShift) { listShift = d2 > 0; return d2 > 0; }
    if (type === 0xB0 && d1 === MoveBack && d2 > 0) {
        if (soundListDeleting()) soundListAskDelete(false); else closeSoundList();
        return true;
    }
    if (type === 0xB0 && d1 === MoveMainButton && d2 > 0) {
        if (soundDeleteClick()) return true;
        if (listShift) { listShift = false; soundRenameFlow(); } else soundListClick();
        return true;
    }
    if (type === 0xB0 && d1 === MoveMainKnob) { if (jogDelta(d2)) soundListJog(jogDelta(d2)); return true; }
    if (type === 0xB0 && d1 === CC_DELETE && d2 > 0) { soundDeletePress(); return true; }
    /* To try the sound (X20): the pads, Play, the volume knob and its touch.
     * In Session view the pads launch clips, so there they stay off. */
    if ((type === 0x90 || type === 0xA0) && d1 >= PAD_MIN && d1 < PAD_MIN + 32 && padsPlayNotes()) return false;
    if ((type === 0xB0 && (d1 === CC_PLAY || d1 === CC_VOLUME)) || (type === 0x90 && d1 === VOLUME_TOUCH)) return false;
    return ((type === 0x90 || type === 0xB0) && d2 > 0) || type === 0xA0 || type === 0xE0;
}

/** `true` = consumed. */
export function trackMenuMidi(data: number[]): boolean {
    const type = data[0] & 0xF0, d1 = data[1], d2 = data[2];
    const press = (type === 0x90 || type === 0xB0) && d2 > 0;
    if (soundListActive()) return soundListMidi(type, d1, d2);
    listShift = false;
    if (!trackMenuActive()) return false;
    if (type === 0xB0 && d1 === MoveBack && d2 > 0) {
        if (trackMenuPicking()) trackMenuCancelPick(); else closeTrackMenu();
        return true;
    }
    if (type === 0xB0 && d1 === MoveMainButton && d2 > 0) {
        const t = trackMenuTrack();
        const freezeRow = trackMenuRow() === ROW_FREEZE;
        trackMenuClick(synthModelOf(t)?.getModuleName() ?? '');
        /* Freeze or unfreeze, the click lands on its track: a freeze shows its
         * waveform growing while it records, an unfreeze its synth coming
         * back. An armed click (menu still open) has done nothing yet. */
        if (freezeRow && !trackMenuActive()) {
            selectTrack(t);
            appState.currentView = VIEW_CHAIN;
        }
        return true;
    }
    if (type === 0xB0 && d1 === MoveMainKnob) { if (jogDelta(d2)) trackMenuJog(jogDelta(d2)); return true; }
    /* Knob touches (notes 0-9) and turns are presses too. */
    return press || type === 0xA0 || type === 0xE0;
}
