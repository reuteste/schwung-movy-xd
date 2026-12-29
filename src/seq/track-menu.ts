/* The track menu: Shift + a track button. A list drawn like Settings
 * (flags-view.ts): TYPE and NOTES TO (track/track-type.ts: click, turn the
 * jog to pick, click to set, Back to leave it as it was), FREEZE T3 (UNFREEZE on a frozen track), SAVE SOUND and
 * LOAD SOUND (sound/sound-menu.ts), and on an audio track INPUT, IN GAIN and
 * MONITOR (seq/track-menu-audio.ts). Jog turns pick a row, a click acts, Back
 * closes. It opens for the pressed track
 * WITHOUT switching to it (user, 2026-11-08): freeze T5 while working on T2.
 *
 * Unfreeze with the transport running stops it (the synth reload blocks the
 * audio, lib.rs `unfrz`): the first click arms (`CONFIRM?`, the hint saying
 * play stops), the second unfreezes — Settings' click-twice pattern (migrate-action.ts).
 * TYPE → AUDIO on a track with a synth or clips asks the same way: the synth
 * and MIDI FX are unloaded (seq/audio-track.ts). An audio track has nothing
 * to freeze. */

import { seqState } from './state.js';
import { isFrozen, freezeConfirm } from './freeze.js';
import type { FlagsPageVM } from './flags-page-vm.js';
import { openSoundList, saveSoundFlow } from '../sound/sound-menu.js';
import { TRACK_TYPES, TYPE_LABELS, type TrackType, trackType, noteToOf, noteToChoices, isNoteDestination,
         setTrackType, setNoteTo, trackTypeSnapshot } from '../track/track-type.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';
import { audioNeedsConfirm, makeAudioTrack } from './audio-track.js';
import { TYPE_HINTS, AUDIO_CONFIRM } from './type-picker-vm.js';
import { audioRow, audioChoices, audioCurrent, audioHint, audioSet, audioRowsVM, audioSig } from './track-menu-audio.js';

/* `pick` >= 0 while a TYPE or NOTES TO value is being chosen: an index into
 * `choices()`. */
const state = { track: -1, armed: false, row: 0, pick: -1, audioArmed: false };
export const ROW_TYPE = 0, ROW_NOTETO = 1, ROW_FREEZE = 2, ROW_SAVE = 3, ROW_LOAD = 4;
/* An audio track has its input rows below (seq/track-menu-audio.ts). */
const rowCount = (t: number): number => (trackType(t) === 'audio' ? 8 : 5);

export function trackMenuActive(): boolean {
    return state.track >= 0;
}

export function trackMenuTrack(): number {
    return state.track;
}

export function openTrackMenu(track: number): void {
    state.track = track;
    state.armed = false;
    state.row = ROW_FREEZE;   // freeze stays one click; TYPE is a jog up
    state.pick = -1;
}

export function trackMenuRow(): number { return state.row; }

/** Whether a TYPE or NOTES TO value is being picked (Back cancels it). */
export function trackMenuPicking(): boolean { return state.pick >= 0; }
export function trackMenuCancelPick(): void { state.pick = -1; state.audioArmed = false; }

/** The type under the cursor while TYPE is being picked (the SELECT TYPE
 *  screen, seq/type-picker-vm.ts), else null. */
export function trackMenuTypeCursor(): TrackType | null {
    return state.track >= 0 && state.pick >= 0 && state.row === ROW_TYPE ? TRACK_TYPES[state.pick] ?? null : null;
}
export function trackMenuAudioArmed(): boolean { return state.audioArmed; }


const noteToLabel = (d: number): string => (d < 0 ? 'OWN' : 'T' + (d + 1));

/** The values the picking row offers, as track-type values. */
function choices(): (string | number)[] {
    if (state.row === ROW_TYPE) return TRACK_TYPES.slice();
    if (audioRow(state.row)) return audioChoices(state.track, state.row);
    return [-1, ...noteToChoices(state.track)];
}

function current(): string | number {
    if (audioRow(state.row)) return audioCurrent(state.track, state.row);
    return state.row === ROW_TYPE ? trackType(state.track) : noteToOf(state.track);
}

export function trackMenuJog(delta: number): void {
    if (state.pick >= 0) {
        state.audioArmed = false;
        const n = choices().length;
        state.pick = Math.max(0, Math.min(n - 1, state.pick + (delta > 0 ? 1 : -1)));
        return;
    }
    state.row = Math.max(0, Math.min(rowCount(state.track) - 1, state.row + (delta > 0 ? 1 : -1)));
    state.armed = false;
}

export function closeTrackMenu(): void {
    state.track = -1;
    state.armed = false;
    state.pick = -1;
    state.audioArmed = false;
}

function stops(): boolean {
    return isFrozen(state.track) && seqState.playing;
}

/** Jog click on the row. `name` is the track's synth, while it is loaded (the
 *  frozen screen names it afterwards). */
export function trackMenuClick(name: string): void {
    const t = state.track;
    if (t < 0) return;
    if (state.row === ROW_TYPE || state.row === ROW_NOTETO || audioRow(state.row)) { pickClick(t, name !== ''); return; }
    if (state.row === ROW_SAVE) { closeTrackMenu(); saveSoundFlow(t); return; }
    if (state.row === ROW_LOAD) { closeTrackMenu(); openSoundList(t); return; }
    if (trackType(t) === 'audio') return;   // nothing to freeze
    if (stops() && !state.armed) {
        state.armed = true;
        return;
    }
    freezeConfirm(t, isFrozen(t), name);
    closeTrackMenu();
}

/* First click opens the pick on the value as it is; the second sets the
 * picked value as one undoable edit and leaves the menu open. */
function pickClick(t: number, synthLoaded: boolean): void {
    const list = choices();
    if (state.pick < 0) {
        state.pick = Math.max(0, list.indexOf(current()));
        state.audioArmed = false;
        return;
    }
    const v = list[state.pick];
    if (audioRow(state.row)) { state.pick = -1; if (v !== current()) audioSet(t, state.row, v as number); return; }
    if (v === 'audio' && v !== current()) {
        if (!state.audioArmed && audioNeedsConfirm(t, synthLoaded)) { state.audioArmed = true; return; }
        state.pick = -1;
        state.audioArmed = false;
        makeAudioTrack(t);
        return;
    }
    state.pick = -1;
    if (v === undefined || v === current()) return;
    const before = JSON.stringify(trackTypeSnapshot());
    const isType = state.row === ROW_TYPE;
    if (isType) setTrackType(t, v as typeof TRACK_TYPES[number]);
    else if (!setNoteTo(t, v as number)) return;
    beginEdit({ key: 'tracktype:' + t, verb: isType ? 'TYPE' : 'NOTES TO', target: 'T' + (t + 1),
                detail: isType ? TYPE_LABELS[v as typeof TRACK_TYPES[number]] : noteToLabel(v as number),
                close: CLOSE.IMMEDIATE, seq: false });
    recordUiOp('tracktype', before, JSON.stringify(trackTypeSnapshot()));
    endEdit();
}

/** Changes whenever the menu would draw differently (freeze-screen.ts). */
export function trackMenuSig(): string {
    return state.track < 0 ? '' : state.track + ':' + state.row + (state.armed ? 'a' : '') + (isFrozen(state.track) ? 'f' : '')
        + (seqState.playing ? 'p' : '') + ':' + state.pick + (state.audioArmed ? 'A' : '') + ':' + trackType(state.track) + noteToOf(state.track) + audioSig(state.track);
}

export function buildTrackMenuVM(): FlagsPageVM {
    const label = 'T' + (state.track + 1);
    const frozen = isFrozen(state.track);
    /* An arm the transport no longer needs (Stop pressed meanwhile) is gone. */
    if (!stops()) state.armed = false;
    const isAudio = trackType(state.track) === 'audio';
    if (state.row >= rowCount(state.track)) { state.row = ROW_FREEZE; state.pick = -1; }
    const freezeHint = isAudio ? 'An audio track plays its recordings: nothing to freeze.'
        : state.armed ? 'Click again: play stops, the synth comes back.'
        : frozen ? 'Brings the synth back.' + (stops() ? ' Stops play.' : '')
                 : 'Records every clip. Saves CPU.';
    const t = state.track;
    const sending = noteToOf(t) >= 0;
    const typeHint = state.audioArmed ? AUDIO_CONFIRM
        : sending ? 'Follows ' + noteToLabel(noteToOf(t)) + ', which plays its notes.'
        : TYPE_HINTS[trackType(t)];
    const noteHint = state.pick >= 0 && state.row === ROW_NOTETO ? 'Turn to pick, click to set.'
        : isNoteDestination(t) ? 'Another track sends its notes here.'
        : 'Plays this track\'s notes on another track\'s synth.';
    const hints = [typeHint, noteHint, freezeHint, 'Saves this track\'s sound under a name.', 'Puts a saved sound on this track.'];
    const picking = (row: number): string | number | null =>
        state.pick >= 0 && state.row === row ? choices()[state.pick] ?? null : null;
    const pt = picking(ROW_TYPE), pn = picking(ROW_NOTETO);
    const typeValue = state.audioArmed ? 'CONFIRM?'
        : pt !== null ? '< ' + TYPE_LABELS[pt as typeof TRACK_TYPES[number]] + ' >'
        : sending ? '(' + noteToLabel(noteToOf(t)) + ')' : TYPE_LABELS[trackType(t)];
    const noteValue = pn !== null ? '< ' + noteToLabel(pn as number) + ' >'
        : isNoteDestination(t) ? '-' : noteToLabel(noteToOf(t));
    return {
        rows: [
            { name: 'TYPE', value: typeValue, selected: state.row === ROW_TYPE },
            { name: 'NOTES TO', value: noteValue, selected: state.row === ROW_NOTETO },
            { name: (frozen ? 'UNFREEZE ' : 'FREEZE ') + label, value: isAudio ? '-' : state.armed ? 'CONFIRM?' : '>',
              selected: state.row === ROW_FREEZE },
            { name: 'SAVE SOUND', value: '>', selected: state.row === ROW_SAVE },
            { name: 'LOAD SOUND', value: '>', selected: state.row === ROW_LOAD },
            ...(isAudio ? audioRowsVM(t, state.row, state.pick >= 0 && audioRow(state.row) ? choices()[state.pick] as number : null) : []),
        ],
        selected: state.row,
        hint: audioRow(state.row) ? audioHint(state.row) : hints[state.row],
    };
}

export function resetTrackMenu(): void {
    closeTrackMenu();
}
