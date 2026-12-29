/* sound-files.ts — where saved sounds live: one folder per sound under
 * SOUNDS_DIR (beside movy's Sets), holding `sound.json`. A folder rather than a bare file because
 * the host can delete a directory but not a file: that is how a sound is
 * deleted on the device. UserLibrary survives a Movy update, and the folder can be
 * copied between Moves. */

import { platform } from '../platform/index.js';
import { LIBRARY_ROOT } from '../seq/set-source.js';
import { parseSound, type SoundRecord } from './sound-record.js';

export const SOUNDS_DIR = LIBRARY_ROOT + '/Sounds';
const FILE = 'sound.json';
export const SOUND_NAME_MAX = 40;

/** A folder-safe version of a name: no slashes or control characters, no
 *  leading dot, trimmed, at most SOUND_NAME_MAX characters. */
export function safeName(name: string): string {
    const s = name.replace(/[\/\\\u0000-\u001f:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim()
        .replace(/^\.+/, '').slice(0, SOUND_NAME_MAX).trim();
    return s || 'Sound';
}

function folders(): string[] {
    try {
        const [entries] = os.readdir(SOUNDS_DIR) as [string[], number];
        return Array.isArray(entries) ? entries.filter((e) => e !== '.' && e !== '..') : [];
    } catch {
        return [];
    }
}

/** A sound in the library, with the folder it was read from: a folder copied or
 *  renamed on a computer need not match the name inside it. */
export interface StoredSound extends SoundRecord { folder: string; }

/** Every readable sound, newest first. */
export function listSounds(): StoredSound[] {
    const out: StoredSound[] = [];
    for (const f of folders()) {
        const rec = parseSound(platform.readFile(SOUNDS_DIR + '/' + f + '/' + FILE));
        if (rec) out.push({ ...rec, folder: f });
    }
    return out.sort((a, b) => b.saved - a.saved || a.name.localeCompare(b.name));
}

/** A name not taken yet: `base`, else `base 2`, `base 3` … */
export function freeName(base: string): string {
    const taken = new Set(folders().map((f) => f.toLowerCase()));
    const b = safeName(base);
    if (!taken.has(b.toLowerCase())) return b;
    for (let n = 2; ; n++) {
        const c = safeName(b.slice(0, SOUND_NAME_MAX - 4) + ' ' + n);
        if (!taken.has(c.toLowerCase())) return c;
    }
}

/** Write `rec` under its (safe) name, replacing a sound of the same name.
 *  Read back and compared, like a Set's files. */
export function writeSound(rec: SoundRecord): boolean {
    const name = safeName(rec.name);
    const dir = SOUNDS_DIR + '/' + name;
    platform.ensureDir(SOUNDS_DIR);
    platform.ensureDir(dir);
    const body = JSON.stringify({ ...rec, name });
    if (!platform.writeFile(dir + '/' + FILE, body)) return false;
    return platform.readFile(dir + '/' + FILE) === body;
}

/** Delete a sound's folder. False when it is still there. The folder is one
 *  `listSounds` read, never a path: the host's delete is recursive. */
export function deleteSound(folder: string): boolean {
    if (!folder || folder === '.' || folder === '..' || folder.indexOf('/') >= 0) return false;
    return platform.removeDir(SOUNDS_DIR + '/' + folder);
}

/** Rename a sound: written and read back under the new name before the old
 *  folder goes, so a failure leaves the old one. Never onto another sound. */
export function renameSound(s: StoredSound, to: string): 'ok' | 'taken' | 'failed' {
    const name = safeName(to);
    const { folder, ...rec } = s;
    if (folders().some((f) => f !== folder && f.toLowerCase() === name.toLowerCase())) return 'taken';
    if (!writeSound({ ...rec, name })) return 'failed';
    return folder === name || deleteSound(folder) ? 'ok' : 'failed';
}
