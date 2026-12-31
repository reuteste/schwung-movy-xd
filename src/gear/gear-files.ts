/* gear-files.ts — the devices an EXT track can play: one JSON file each, the
 * user's own in GEAR_DIR (beside movy's Sets) and the ones movy brings. The
 * engine's gear module reads them itself, in the same order (engine/crates/gear
 * lib.rs): the user's file of a name wins. */

import { platform } from '../platform/index.js';
import { MOVY_MODULE_DIR } from '../seq/constants.js';
import { LIBRARY_ROOT } from '../seq/set-source.js';
import type { ExtPlays } from '../track/track-type.js';

/** The synth module that plays them. */
export const GEAR_MODULE = 'movy-gear';
export const GEAR_DIR = LIBRARY_ROOT + '/Gear';
const OWN_DIR = MOVY_MODULE_DIR + '/movy-gear/gear';

function names(dir: string): string[] {
    try {
        const [entries] = os.readdir(dir) as [string[], number];
        return Array.isArray(entries) ? entries.filter((e) => /^[^.].*\.json$/i.test(e)).map((e) => e.slice(0, -5)) : [];
    } catch {
        return [];
    }
}

/** Every device, by name. The user's folder is made, so there is one to copy to. */
export function listGear(): string[] {
    platform.ensureDir(GEAR_DIR);
    return [...new Set([...names(GEAR_DIR), ...names(OWN_DIR)])].sort((a, b) => a.localeCompare(b));
}

/** Whose file a device is played from: the user's, the one movy brings, or none. */
export function gearFileOwner(file: string): 'user' | 'movy' | null {
    if (platform.fileExists(GEAR_DIR + '/' + file + '.json')) return 'user';
    return platform.fileExists(OWN_DIR + '/' + file + '.json') ? 'movy' : null;
}

/** How `file` says its device is played; keys when it does not. */
export function gearPlays(file: string): ExtPlays {
    try {
        const raw = platform.readFile(GEAR_DIR + '/' + file + '.json') || platform.readFile(OWN_DIR + '/' + file + '.json');
        const plays = (JSON.parse(raw || '{}') as { plays?: unknown }).plays;
        return plays === 'drum' || plays === 'mono' ? plays : 'keys';
    } catch {
        return 'keys';
    }
}

/** The state a freshly picked device starts with. */
export function gearState(file: string): string { return JSON.stringify({ file }); }

/** The file a gear module's saved state names, or ''. */
export function gearFileOf(state: string | undefined): string {
    try { return String((JSON.parse(state || '{}') as { file?: unknown }).file ?? ''); } catch { return ''; }
}
