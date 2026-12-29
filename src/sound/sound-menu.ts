/* sound-menu.ts — SAVE SOUND and LOAD SOUND from the track menu (R2).
 *
 * Save names the sound on Schwung's keyboard, starting from the synth's name
 * plus a free number, so Done alone saves. Load is a list, newest first, the
 * synth beside each name: jog to choose, click to load onto the menu's track,
 * Back to leave. A load is one undo entry whose two sides are whole sound
 * records (`sound` ui field), so undo is just another load.
 *
 * Delete, then a click, deletes the sound under the cursor; Shift + click
 * renames it (X21, sound-edit.ts). Resting on a sound plays it on the track
 * (X20, sound-preview.ts); the click then keeps it. */

import { appState, VIEW_CHAIN } from '../app/state.js';
import { textEntry } from '../renderer/text-entry-lib.js';
import { seqToast } from '../seq/render.js';
import { freezeGuard } from '../seq/freeze.js';
import type { FlagsPageVM } from '../seq/flags-page-vm.js';
import { selectTrack } from '../track/focus.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';
import { mlog } from '../log.js';
import { applySound, captureSound, missingModules, type SoundRecord } from './sound-record.js';
import { previewKeep, previewCancel, previewListOpened, previewLoading, previewMissing, previewPlaying, previewRefusal, previewTick,
         rereadTrack } from './sound-preview.js';
import { freeName, listSounds, writeSound, type StoredSound } from './sound-files.js';

const list = { track: -1, rows: [] as StoredSound[], sel: 0, deleting: false };

export function soundListActive(): boolean { return list.track >= 0; }
export function soundListTrack(): number { return list.track; }

/** SAVE SOUND for `track`: the keyboard, then the file. */
export function saveSoundFlow(track: number): void {
    const rec = captureSound(track, '');
    if (rec.comp.length === 0) { seqToast('Nothing to save'); return; }
    const te = textEntry();
    if (!te) { seqToast('SAVE NEEDS NEWER SCHWUNG'); return; }
    te.openTextEntry({
        title: '',
        initialText: freeName(rec.synth || 'Sound'),
        onConfirm: (text: string) => {
            const name = text.trim();
            if (name) {
                const ok = writeSound({ ...rec, name, saved: Date.now() });
                seqToast(ok ? 'Saved ' + name : 'SAVE FAILED');
                mlog('sound: save t=' + track + ' "' + name + '" ok=' + ok);
            }
            appState.dirty = true;
        },
        onCancel: () => { appState.dirty = true; },
    });
}

/** LOAD SOUND for `track`: open the list, on row `sel`. */
export function openSoundList(track: number, sel = 0): void {
    const rows = listSounds();
    if (rows.length === 0) { seqToast('No saved sounds'); return; }
    list.track = track; list.rows = rows; list.deleting = false;
    list.sel = Math.max(0, Math.min(rows.length - 1, sel));
    previewListOpened();
}

/** Per tick: the preview follows the cursor. A list gone for any reason but a
 *  click or its own keyboard gives the track its sound back. */
export function soundListTick(keyboardUp: boolean, nowMs: number = Date.now()): void {
    if (!soundListActive() && !keyboardUp) previewCancel();
    previewTick(list.track, list.deleting ? null : soundListSelected(), nowMs);
}

/** The sound under the cursor, or null with the list closed. */
export function soundListSelected(): StoredSound | null { return list.rows[list.sel] ?? null; }
export function soundListRow(): number { return list.sel; }
export function soundListDeleting(): boolean { return list.deleting; }
export function soundListAskDelete(on: boolean): void { list.deleting = on && soundListActive(); }

export function closeSoundList(): void { list.track = -1; list.rows = []; list.sel = 0; list.deleting = false; }

export function soundListJog(delta: number): void {
    if (list.deleting) { list.deleting = false; return; }   // the question's "no", not a move
    list.sel = Math.max(0, Math.min(list.rows.length - 1, list.sel + (delta > 0 ? 1 : -1)));
}

/** Load `rec` onto `track` as one undoable edit. */
export function loadSound(track: number, rec: SoundRecord, folder = ''): void {
    if (freezeGuard(track)) return;
    const kept = previewKeep(track, folder);
    const before = kept?.old ?? captureSound(track, '');
    beginEdit({ key: 'sound:' + track, verb: 'LOAD SOUND', target: 'T' + (track + 1),
                detail: rec.name.toUpperCase(), close: CLOSE.IMMEDIATE, seq: false });
    const missing = kept?.loaded ? missingModules(rec) : applySound(track, rec);
    recordUiOp('sound', JSON.stringify({ t: track, rec: before }), JSON.stringify({ t: track, rec }));
    endEdit();
    rereadTrack(track);
    seqToast(missing.length ? 'Missing: ' + missing.join(', ') : rec.name);
}

export function soundListClick(): void {
    const t = list.track, row = list.rows[list.sel];
    closeSoundList();
    if (t < 0 || !row) return;
    const { folder, ...rec } = row;
    loadSound(t, rec, folder);
    selectTrack(t);
    appState.currentView = VIEW_CHAIN;
}

export function buildSoundListVM(): FlagsPageVM {
    const refused = previewRefusal(list.track);
    /* Nothing to say but what the buttons do. */
    const plain = !list.deleting && !previewLoading() && !refused
        && soundListSelected()?.folder !== previewPlaying();
    return {
        rows: list.rows.map((r, i) => ({ name: r.name, value: r.synth, selected: i === list.sel })),
        selected: list.sel,
        hint: list.deleting ? 'DELETE ' + (list.rows[list.sel]?.name ?? '').slice(0, 14) + '? Click: yes. Jog or Back: no.'
            : previewLoading() ? 'Loading...'
            : soundListSelected()?.folder === previewPlaying() ? (previewMissing().length ? 'Missing: ' + previewMissing().join(', ') : 'Pads play it. Click: keep. Back: old sound.')
            : refused || 'Click: load. Shift + click: rename. Delete: delete.',
        caps: plain ? [[['CLICK', 'LOAD'], [{ icon: 'delete' }, 'DELETE']], [['SHIFT+CLICK', 'RENAME']]] : undefined,
    };
}

/** Changes whenever the list would draw differently. */
export function soundListSig(): string {
    return list.track < 0 ? '' : 'L' + list.track + ':' + list.sel + ':' + list.rows.length + (list.deleting ? 'd' : '')
        + (previewLoading() ? '~' : previewPlaying()) + previewRefusal(list.track);
}

/** The ui-field half of undo: put a whole record back on its track. */
export function writeSoundField(v: string): void {
    try {
        const { t, rec } = JSON.parse(v) as { t: number; rec: SoundRecord };
        if (typeof t === 'number' && rec && Array.isArray(rec.comp)) {
            applySound(t, rec);
            rereadTrack(t);
        }
    } catch {}
}
