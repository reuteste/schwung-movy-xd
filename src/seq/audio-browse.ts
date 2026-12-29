/* audio-browse.ts — loading a library WAV or AIFF into an AUDIO track's clip (R5).
 *
 * Jog click on an audio track's synth slot (its waveform) opens the file
 * browser (browser/file-handler.ts) on WAVs, in the folder used last
 * (UserLibrary/Samples at first), listing WAV and AIFF files. The file under the cursor plays through
 * the track once the cursor rests (`aprev`); a click loads it into the
 * selected clip slot (`aload`): the engine reads, converts and fits it off
 * the audio thread (movy-dsp audio_import.rs) and reports `ald=<req>:<code>`.
 * The load is one undo step: its group opens before `aload` and closes when
 * the engine says it is done, so the snapshot holds the new clip. */

import { paramSet } from '../host/param.js';
import { seqCmdFlush } from './engine.js';
import { seqToast } from './render.js';
import { seqState } from './state.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import type { FileBrowserState } from '../app/state.js';

export const AUDIO_BROWSE_KEY = '__audio';
export const AUDIO_EXTS = ['.wav', '.aif', '.aiff'];
const ROOT = '/data/UserData/UserLibrary';
export const PREVIEW_REST_MS = 150;

let lastDir = ROOT + '/Samples';
let target = { track: -1, slot: 0 };
let pending = { path: '', at: 0 };
let previewing = false;
/* The load waited on: its undo key and the `ald` it must move past. */
let waiting: { key: string; name: string } | null = null;
let lastAld = '';

const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

export function isAudioBrowse(st: FileBrowserState | null): boolean {
    return !!st && st.componentKey === AUDIO_BROWSE_KEY;
}

/** Where the browser opens for `track`, which it now loads into. */
export function audioBrowseStart(track: number): { root: string; start: string } {
    target = { track, slot: seqState.session[track]?.selected ?? 0 };
    pending = { path: '', at: 0 };
    return { root: ROOT, start: lastDir };
}

function stopPreview(): void {
    pending = { path: '', at: 0 };
    if (previewing) paramSet('aprev', '-1');
    previewing = false;
}

/** The cursor moved: preview the file under it once it rests. */
export function audioBrowseCursor(st: FileBrowserState, now: number): void {
    const it = st.items[st.selectedIndex];
    stopPreview();
    if (it && !it.isDir) pending = { path: it.path, at: now };
}

/** A folder was entered: silence, and remember it. */
export function audioBrowseDir(st: FileBrowserState): void {
    stopPreview();
    lastDir = st.currentDir;
}

/** Per tick while the browser is open. */
export function audioBrowseTick(now: number): void {
    if (!pending.path || now - pending.at < PREVIEW_REST_MS) return;
    paramSet('aprev', target.track + ' ' + pending.path);
    previewing = true;
    pending = { path: '', at: 0 };
}

export function audioBrowseCancel(st: FileBrowserState | null): void {
    stopPreview();
    if (st) lastDir = st.currentDir;
}

/** A WAV picked: load it into the slot, as one undo step. */
export function audioBrowsePick(st: FileBrowserState, path: string): void {
    stopPreview();
    lastDir = st.currentDir;
    const { track, slot } = target;
    if (track < 0) return;
    const key = 'aload:' + track + ':' + slot;
    beginEdit({ key, verb: 'LOAD AUDIO', target: 'T' + (track + 1) + ' CLIP ' + (slot + 1),
                detail: base(path).toUpperCase(), close: CLOSE.TOUCH_RELEASE, seq: true });
    seqCmdFlush();   // the group's snapshot reaches the engine before the load
    paramSet('aload', track + ' ' + slot + ' ' + path);
    waiting = { key, name: base(path) };
    seqToast('LOADING ' + base(path).toUpperCase());
}

const MESSAGES: Record<string, string> = {
    notwav: 'NOT A WAV OR AIFF FILE', format: 'CAN\'T READ THIS FILE', empty: 'THE FILE IS EMPTY',
    read: 'CAN\'T READ THE FILE', write: 'CAN\'T SAVE INTO THE SET', mem: 'NOT ENOUGH MEMORY',
    bad: 'CAN\'T LOAD THE FILE',
};

/** `ald=<req>:<code>`: a load finished. The first one seen is history. */
export function audioLoadStatus(val: string): void {
    if (val === lastAld) return;
    const first = lastAld === '';
    lastAld = val;
    if (first || !waiting) return;
    const code = val.slice(val.indexOf(':') + 1);
    endEdit(waiting.key);
    seqToast(code === 'ok' ? waiting.name.toUpperCase() : MESSAGES[code] ?? 'CAN\'T LOAD THE FILE');
    waiting = null;
}

export function resetAudioBrowse(): void {
    target = { track: -1, slot: 0 };
    pending = { path: '', at: 0 };
    previewing = false;
    waiting = null;
    lastAld = '';
}
