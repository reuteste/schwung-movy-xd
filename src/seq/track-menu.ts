/* The track menu: Shift + a track button (list-view.ts). TYPE and NOTES TO
 * (track/track-type.ts), FREEZE or UNFREEZE, SAVE SOUND and LOAD SOUND
 * (sound/sound-menu.ts), then the rows of track-menu-below.ts. It opens for
 * the pressed track WITHOUT switching to it (user, 2026-11-08): freeze T5
 * while working on T2.
 *
 * A click opens a value, the jog picks, a click sets it and Back leaves it.
 * Knob 1 changes it at once; TYPE and PADS wait for the click: they are seen on
 * the pads first, and a type can cost the synth.
 *
 * Unfreeze with the transport running stops it (the synth reload blocks the
 * audio, lib.rs `unfrz`), and TYPE → AUDIO on a track with a synth or clips
 * unloads the synth and MIDI FX (seq/audio-track.ts): both ask first
 * (seq/list-input.ts). TYPE → EXT goes on to the list of devices
 * (gear/gear-list.ts), and away from it unloads the device. An audio and an EXT
 * track have nothing to freeze. */

import { seqState } from './state.js';
import { isFrozen, freezeConfirm } from './freeze.js';
import type { ListVM } from '../renderer/list-view.js';
import { listAsk, listMove, listOpened, listQuestion } from './list-input.js';
import { countDetents } from './detent.js';
import { appState, VIEW_CHAIN } from '../app/state.js';
import { selectTrack } from '../track/focus.js';
import { openSoundList, saveSoundFlow } from '../sound/sound-menu.js';
import { TRACK_TYPES, TYPE_LABELS, type TrackType, trackType, noteToOf, noteToChoices, isNoteDestination,
         setTrackType, setNoteTo, trackTypeSnapshot } from '../track/track-type.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';
import { audioNeedsConfirm, makeAudioTrack } from './audio-track.js';
import { TYPE_HINTS } from './type-picker-vm.js';
import { PADS_MODES, type PadsMode } from '../keyboard/pads-mode.js';
import { forgetExt } from './track-menu-ext.js';
import { leaveAudioPages, leaveExtTrack } from '../gear/ext-track.js';
import { openGearList } from '../gear/gear-list.js';
import { belowAction, belowVerb, belowRow, belowChoices, belowCurrent, belowHint, belowSet, belowRowsVM, belowSig, padsRow, rowCount } from './track-menu-below.js';

/* `pick` >= 0 while a TYPE or NOTES TO value is being chosen: an index into
 * `choices()`. */
const state = { track: -1, row: 0, pick: -1 };
const turned: number[] = [];
export const ROW_TYPE = 0, ROW_NOTETO = 1, ROW_FREEZE = 2, ROW_SAVE = 3, ROW_LOAD = 4;

export function trackMenuActive(): boolean { return state.track >= 0; }
export function trackMenuTrack(): number { return state.track; }
export function openTrackMenu(track: number): void {
    listOpened();
    forgetExt();
    state.track = track;
    turned.length = 0;
    state.row = ROW_FREEZE;   // freeze stays one click; TYPE is a jog up
    state.pick = -1;
}

export function trackMenuRow(): number { return state.row; }

/** Whether a TYPE or NOTES TO value is being picked (Back cancels it). */
export function trackMenuPicking(): boolean { return state.pick >= 0; }
export function trackMenuCancelPick(): void { state.pick = -1; }

/** The type under the cursor while TYPE is being picked (the SELECT TYPE
 *  screen, seq/type-picker-vm.ts), else null. */
export function trackMenuTypeCursor(): TrackType | null {
    return state.track >= 0 && state.pick >= 0 && state.row === ROW_TYPE ? TRACK_TYPES[state.pick] ?? null : null;
}

/** The same for PADS. */
export function trackMenuPadsCursor(): PadsMode | null {
    return state.track >= 0 && state.pick >= 0 && padsRow(state.track, state.row) ? PADS_MODES[state.pick] ?? null : null;
}

const noteToLabel = (d: number): string => (d < 0 ? 'OWN' : 'T' + (d + 1));

/** The values the picking row offers, as track-type values. */
function choices(): (string | number)[] {
    if (state.row === ROW_TYPE) return TRACK_TYPES.slice();
    if (belowRow(state.row)) return belowChoices(state.track, state.row);
    return [-1, ...noteToChoices(state.track)];
}

function current(): string | number {
    if (belowRow(state.row)) return belowCurrent(state.track, state.row);
    return state.row === ROW_TYPE ? trackType(state.track) : noteToOf(state.track);
}

export function trackMenuJog(delta: number): void {
    if (state.pick >= 0) { state.pick = listMove(state.pick, choices().length, delta); return; }
    state.row = listMove(state.row, rowCount(state.track), delta);
    turned.length = 0;
}

/** Knob 1, in raw encoder units. */
export function trackMenuKnob(delta: number): void {
    const row = state.row, list = row === ROW_TYPE || row === ROW_NOTETO || belowRow(row) ? choices() : [];
    if (list.length === 0) return;
    /* A long list needs a finer turn, or its far end is out of reach. */
    const steps = countDetents(turned, 0, delta, list.length > 12 ? 4 : 8);
    if (steps === 0) return;
    const at = state.pick >= 0 ? state.pick : Math.max(0, list.indexOf(current()));
    const to = Math.max(0, Math.min(list.length - 1, at + steps));
    if (state.pick >= 0 || row === ROW_TYPE || padsRow(state.track, row)) { state.pick = to; return; }
    if (to !== at) setValue(state.track, list[to], CLOSE.TOUCH_RELEASE);
}

export function closeTrackMenu(): void { state.track = -1; state.pick = -1; }

const noSound = (t: number): boolean => trackType(t) === 'audio' || trackType(t) === 'ext';
function stops(): boolean { return isFrozen(state.track) && seqState.playing; }

/** Freeze or unfreeze, and land on the track: a freeze shows its waveform
 *  growing while it records, an unfreeze its synth coming back. */
function freezeRow(t: number, name: string): void {
    freezeConfirm(t, isFrozen(t), name);
    closeTrackMenu();
    selectTrack(t);
    appState.currentView = VIEW_CHAIN;
}

/** Jog click on the row. `name` is the track's synth, while it is loaded (the
 *  frozen screen names it afterwards). */
export function trackMenuClick(name: string): void {
    const t = state.track;
    if (t < 0) return;
    if (belowRow(state.row) && belowAction(t, state.row, closeTrackMenu)) return;
    if (state.row === ROW_TYPE || state.row === ROW_NOTETO || belowRow(state.row)) { pickClick(t, name !== ''); return; }
    if (state.row === ROW_SAVE) { closeTrackMenu(); saveSoundFlow(t); return; }
    if (state.row === ROW_LOAD) { closeTrackMenu(); openSoundList(t); return; }
    if (noSound(t)) return;   // nothing to freeze
    if (!stops()) { freezeRow(t, name); return; }
    listAsk({ verb: 'UNFREEZE', name: 'T' + (t + 1), note: 'PLAY STOPS',
              run: () => freezeRow(t, name), live: () => state.track === t && state.row === ROW_FREEZE && stops() });
}

/* First click opens the pick on the value as it is; the second sets the
 * picked value as one undoable edit and leaves the menu open. */
function pickClick(t: number, synthLoaded: boolean): void {
    const list = choices();
    if (list.length === 0) return;
    if (state.pick < 0) {
        state.pick = Math.max(0, list.indexOf(current()));
        return;
    }
    const v = list[state.pick];
    if (state.row === ROW_TYPE && v === 'audio' && v !== current()) {
        const run = (): void => { state.pick = -1; makeAudioTrack(t); };
        if (!audioNeedsConfirm(t, synthLoaded)) { run(); return; }
        listAsk({ verb: 'UNLOAD', name: 'SYNTH AND MIDI FX', run,
                  live: () => state.track === t && state.row === ROW_TYPE && state.pick >= 0 });
        return;
    }
    if (state.row === ROW_TYPE && v !== current()) {
        if (v === 'ext') { closeTrackMenu(); openGearList(t); return; }
        if (current() === 'ext') {
            listAsk({ verb: 'UNLOAD', name: 'THE DEVICE', run: () => { state.pick = -1; leaveExtTrack(t, v as TrackType); },
                      live: () => state.track === t && state.row === ROW_TYPE && state.pick >= 0 });
            return;
        }
    }
    state.pick = -1;
    if (v !== undefined && v !== current()) setValue(t, v, CLOSE.IMMEDIATE);
}

/** Set the row's value as an edit that closes as `close` says: a click is one
 *  undo step, and so is a turn of the knob. */
function setValue(t: number, v: string | number, close: number): void {
    if (belowRow(state.row)) { belowSet(t, state.row, v as number, close); return; }
    const before = JSON.stringify(trackTypeSnapshot());
    const isType = state.row === ROW_TYPE;
    if (isType) {
        leaveAudioPages(t);
        setTrackType(t, v as typeof TRACK_TYPES[number]);
    }
    else if (!setNoteTo(t, v as number)) return;
    beginEdit({ key: 'tracktype:' + t + state.row, verb: isType ? 'TYPE' : 'NOTES TO', target: 'T' + (t + 1),
                detail: isType ? TYPE_LABELS[v as typeof TRACK_TYPES[number]] : noteToLabel(v as number),
                close, seq: false });
    recordUiOp('tracktype', before, JSON.stringify(trackTypeSnapshot()));
    if (close === CLOSE.IMMEDIATE) endEdit();
}

/** Changes whenever the menu would draw differently (freeze-screen.ts). */
export function trackMenuSig(): string {
    return state.track < 0 ? '' : state.track + ':' + state.row + (listQuestion() ? 'q' : '') + (isFrozen(state.track) ? 'f' : '')
        + (seqState.playing ? 'p' : '') + ':' + state.pick + ':' + trackType(state.track) + noteToOf(state.track) + belowSig(state.track);
}

export function buildTrackMenuVM(): ListVM {
    const t = state.track;
    const frozen = isFrozen(t);
    const isAudio = trackType(t) === 'audio';
    if (state.row >= rowCount(t)) { state.row = ROW_FREEZE; state.pick = -1; }
    const row = state.row, picking = state.pick >= 0;
    const picked = (r: number): string | number | null => (picking && row === r ? choices()[state.pick] ?? null : null);
    const sending = noteToOf(t) >= 0;
    const pt = picked(ROW_TYPE), pn = picked(ROW_NOTETO), pb = picked(row) as number | null;
    const help = belowRow(row) ? belowHint(t, row, pb) : [
        sending ? 'Follows ' + noteToLabel(noteToOf(t)) + ', which plays its notes.' : TYPE_HINTS[trackType(t)],
        isNoteDestination(t) ? 'Another track sends its notes here.' : 'Plays this track\'s notes on another track\'s synth.',
        isAudio ? 'An audio track plays its recordings: nothing to freeze.'
            : trackType(t) === 'ext' ? 'The sound is the synth\'s: nothing here to freeze.'
            : frozen ? 'Brings the synth back.' + (stops() ? ' Stops play.' : '') : 'Records every clip. Saves CPU.',
        'Saves this track\'s sound under a name.', 'Puts a saved sound on this track.',
    ][row];
    const typeName = (ty: string | number): string => TYPE_LABELS[ty as TrackType];
    return {
        tab: String(t + 1), name: 'TRACK',
        rows: [
            { name: 'TYPE', value: pt !== null ? '< ' + typeName(pt) + ' >'
                : sending ? '(' + noteToLabel(noteToOf(t)) + ')' : typeName(trackType(t)) },
            { name: 'NOTES TO', value: pn !== null ? '< ' + noteToLabel(pn as number) + ' >'
                : isNoteDestination(t) ? '-' : noteToLabel(noteToOf(t)) },
            { name: frozen ? 'UNFREEZE' : 'FREEZE', value: noSound(t) ? '-' : '>' },
            { name: 'SAVE SOUND', value: '>' },
            { name: 'LOAD SOUND', value: '>' },
            ...belowRowsVM(t, row, pb),
        ],
        selected: row,
        help,
        hints: picking ? [['JOG', 'CHANGE'], ['CLICK', 'SET']]
            : [['CLICK', row === ROW_TYPE || row === ROW_NOTETO ? 'CHANGE' : belowRow(row) ? belowVerb(t, row) : row === ROW_FREEZE ? 'START' : 'OPEN'], ['BACK', 'CLOSE']],
        ask: listQuestion(),
    };
}

export function resetTrackMenu(): void { closeTrackMenu(); }
