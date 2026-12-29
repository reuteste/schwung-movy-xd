/* sound-edit.ts — rename and delete in the LOAD SOUND list (X21).
 *
 * Neither is undoable: the library is not part of the Set. Delete asks first.
 * Tracks hold their own copy of a sound, so nothing playing changes. The list
 * closes while Schwung's keyboard is up (both would own every control) and
 * comes back on the same row. */

import { appState } from '../app/state.js';
import { textEntry } from '../renderer/text-entry-lib.js';
import { seqToast } from '../seq/render.js';
import { mlog } from '../log.js';
import { closeSoundList, openSoundList, soundListAskDelete, soundListDeleting, soundListRow, soundListSelected,
         soundListTrack } from './sound-menu.js';
import { deleteSound, renameSound, safeName, listSounds } from './sound-files.js';

/** Delete pressed: ask. */
export function soundDeletePress(): void { soundListAskDelete(true); }

/** The click that answers the question. False when none was asked. */
export function soundDeleteClick(): boolean {
    if (!soundListDeleting()) return false;
    const s = soundListSelected(), t = soundListTrack(), row = soundListRow();
    const ok = !!s && deleteSound(s.folder);
    mlog('sound: delete "' + (s?.folder ?? '') + '" ok=' + ok);
    closeSoundList();
    openSoundList(t, row);   // says so when that was the last one
    seqToast(ok ? 'Deleted ' + s!.name : 'DELETE FAILED');
    return true;
}

/** Shift + click: the keyboard with the sound's name. */
export function soundRenameFlow(): void {
    const s = soundListSelected(), t = soundListTrack(), row = soundListRow();
    if (!s) return;
    const te = textEntry();
    if (!te) { seqToast('RENAME NEEDS NEWER SCHWUNG'); return; }
    closeSoundList();
    te.openTextEntry({
        title: '',
        initialText: s.name,
        onConfirm: (text: string) => {
            if (text.trim() && text.trim() !== s.name) {
                const r = renameSound(s, text);
                seqToast(r === 'ok' ? 'Renamed ' + safeName(text) : r === 'taken' ? 'NAME TAKEN' : 'RENAME FAILED');
                mlog('sound: rename "' + s.folder + '" -> "' + safeName(text) + '" ' + r);
            }
            const at = listSounds().findIndex((x) => x.folder === safeName(text));
            openSoundList(t, at >= 0 ? at : row);
            appState.dirty = true;
        },
        onCancel: () => { openSoundList(t, row); appState.dirty = true; },
    });
}
