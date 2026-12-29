/* sound-preview.ts — hear a sound while the cursor rests on it in LOAD SOUND
 * (X20).
 *
 * The sound goes on the track for real, with the old one captured whole first.
 * A click keeps it (one undo step, old to new); Back puts the old one back.
 * Until then nothing about it is the Set's: the engine saves the old sound
 * (`sndhold`, chain_slots.rs), and the lane clean-up leaves the track alone.
 *
 * One load at a time: a module swap can hold the audio thread, so the next
 * waits until the last is through. A track is only previewed when its own sound
 * can be put back: every module it holds has to answer its state. */

import { appState } from '../app/state.js';
import { requestLabelSync, engineGeneration } from '../seq/engine.js';
import { isFrozen } from '../seq/freeze.js';
import { currentSetUuid, sessionReady } from '../seq/set-session.js';
import { seqState } from '../seq/state.js';
import { selectTrack } from '../track/focus.js';
import { portFor } from '../track/registry.js';
import { trackType } from '../track/track-type.js';
import { mlog } from '../log.js';
import { applySound, captureSound, resetSound, soundSettled, type SoundRecord } from './sound-record.js';
import { setPreviewHeldTrack } from './preview-hold.js';

/** How long the cursor rests before its sound loads. */
export const REST_MS = 400;

interface Preview {
    track: number;
    old: SoundRecord;
    /** The Set and engine it belongs to: after a change of either, the old
     *  sound is that Set's business and nothing is put back. */
    owner: string;
    from: { track: number; group: number };
    /** Which sound is on the track, by its folder. */
    folder: string;
    /** Modules it needs that are not installed: those slots are silent. */
    missing: string[];
    fresh: boolean;     // loaded, its models not re-read yet
}
let p: Preview | null = null;
/* Handing the track back: the old sound is loading, or a kept one is. */
let ending: { track: number; old: SoundRecord | null; owner: string } | null = null;
let rest = { folder: '', since: 0 };
/* A track that could not be captured, so the reads are not repeated. */
let refused = { track: -1, why: '' };

const owner = (): string => engineGeneration() + ':' + currentSetUuid();
const hold = (track: number, on: boolean): void => { portFor(track).setParam('sndhold', on ? '1' : '0'); };

type Reloading = { reload?: () => void; reloadNow?: () => void } | undefined;
/** The models and pages follow a chain they did not load themselves. */
export function rereadTrack(track: number, now = false): void {
    for (const m of (appState.trackModels[track] ?? []) as Reloading[]) {
        if (now && m?.reloadNow) m.reloadNow(); else m?.reload?.();
    }
    appState.dirty = true;
}

/** Why `track` can't be previewed, for the list's hint, or ''. */
export function previewRefusal(track: number): string {
    if (isFrozen(track)) return 'T' + (track + 1) + ' is frozen: no preview.';
    if (trackType(track) === 'audio') return 'An audio track: no preview.';
    return refused.track === track ? refused.why : '';
}

/** The folder of the sound that is on the track to be heard, or ''. */
export function previewPlaying(): string { return p && soundSettled() ? p.folder : ''; }
export function previewLoading(): boolean { return !!p && !soundSettled(); }
export function previewMissing(): string[] { return p?.missing ?? []; }
export function previewActive(): boolean { return p !== null; }

/** The list opened: rest starts over, and a refusal is asked again. */
export function previewListOpened(): void {
    rest = { folder: '', since: 0 };
    if (!p) refused = { track: -1, why: '' };
}

function begin(track: number): boolean {
    const old = captureSound(track, '');
    const mute = old.comp.find((c) => !c.s);
    if (mute) {
        refused = { track, why: 'No preview: ' + mute.m + ' could not be put back.' };
        mlog('sound: no preview t=' + track + ', no state from ' + mute.c + '=' + mute.m);
        return false;
    }
    p = { track, old, owner: owner(), folder: '', missing: [], fresh: false,
          from: { track: appState.activeTrack.index, group: appState.focusGroup } };
    hold(track, true);
    setPreviewHeldTrack(track);
    /* The pads play the selected track. In Session view they launch clips. */
    if (!seqState.sessionMode) selectTrack(track);
    return true;
}

/** Per tick while the list is up on `track` with `row` under the cursor;
 *  `row` null while it is not (the keyboard, a question on screen). */
export function previewTick(track: number, row: (SoundRecord & { folder: string }) | null, nowMs: number): void {
    if (p && p.owner !== owner()) previewAbandon();
    if (p && p.fresh && soundSettled()) { p.fresh = false; rereadTrack(p.track, true); }
    if (!row) { rest.folder = ''; return; }
    if (rest.folder !== row.folder) { rest = { folder: row.folder, since: nowMs }; return; }
    if (nowMs - rest.since < REST_MS || p?.folder === row.folder) return;
    if (!sessionReady() || !soundSettled() || ending || previewRefusal(track)) return;
    if (!p && !begin(track)) { appState.dirty = true; return; }
    const { folder, ...rec } = row;
    p!.missing = applySound(track, rec);
    p!.folder = folder;
    p!.fresh = true;
    rereadTrack(track);
}

/** Back, or the list closed without a choice: the old sound returns. */
export function previewCancel(): void {
    if (!p) return;
    const { track, old, from, owner: o } = p;
    p = null;
    if (o !== owner()) { previewAbandon(); return; }
    applySound(track, old);
    if (!seqState.sessionMode) { selectTrack(from.track); appState.focusGroup = from.group; }
    ending = { track, old, owner: o };
    rereadTrack(track);
}

/** The click: the sound under the cursor is the track's now. Returns what it
 *  replaced, and whether it is already loaded; null when nothing was
 *  previewed. */
export function previewKeep(track: number, folder: string): { old: SoundRecord; loaded: boolean } | null {
    if (ending?.track === track && ending.old) return { old: ending.old, loaded: false };
    if (!p || p.track !== track) return null;
    const { old } = p, loaded = p.folder === folder;
    ending = { track, old: null, owner: p.owner };
    p = null;
    hold(track, false);   // the new sound is the Set's from here
    return { old, loaded };
}

/** Every tick: once the last load is through, the track is the Set's again
 *  and its lanes are checked against what it now holds. */
export function previewSettleTick(): void {
    if (!ending) return;
    if (ending.owner !== owner()) { previewAbandon(); return; }
    if (!soundSettled()) return;
    const { track } = ending;
    ending = null;
    rereadTrack(track, true);
    hold(track, false);
    setPreviewHeldTrack(-1);
    requestLabelSync();
}

/** Another Set or a fresh engine: it loads its own chains, and opening them
 *  ended the engine's hold. */
export function previewAbandon(): void {
    p = null; ending = null;
    setPreviewHeldTrack(-1);
    resetSound();
}

export function resetPreview(): void {
    p = null; ending = null; refused = { track: -1, why: '' }; rest = { folder: '', since: 0 };
    setPreviewHeldTrack(-1);
}
