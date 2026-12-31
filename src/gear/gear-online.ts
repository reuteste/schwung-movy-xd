/* gear-online.ts — the devices of https://github.com/reuteste/movy-xd-gear:
 * its list, and the file of the one that is picked.
 *
 * Nothing is asked of the net before somebody opens MORE DEVICES. The list is
 * asked for once and kept while Movy XD runs. A file that came stays in the
 * user's own folder (GEAR_DIR), where it plays without a net and can be edited.
 *
 * One request at a time; `onlineTick` hands its end to whoever asked, and
 * `onlineCancel` forgets it. */

import { mlog } from '../log.js';
import { platform } from '../platform/index.js';
import { GEAR_DIR } from './gear-files.js';

const REPO = 'https://raw.githubusercontent.com/reuteste/movy-xd-gear/main/';
/* Outside the user's library, so a half finished one is never in a list. */
const TMP = '/data/UserData/tmp/movy-xd';
/** The list's form this version reads. */
const FORMAT = 1;

/** `title`: the whole name of one that is short in the names of its files. */
export interface OnlineMaker { name: string; title: string; devices: string[] }

export type OnlineError = 'NO ANSWER. IS WI-FI ON?' | 'NOT ON GITHUB ANY MORE' | 'GITHUB SENT NO USABLE FILE'
    | 'NEEDS A NEWER MOVY XD' | 'COULD NOT SAVE THE FILE';

let makers: OnlineMaker[] | null = null;
let job: { path: string; done: (err: OnlineError | null, text: string) => void } | null = null;

/** The file of a maker's device; some devices have no maker. */
export function onlineFile(maker: string, device: string): string { return maker ? maker + ' ' + device : device; }

export function onlineBusy(): boolean { return job !== null; }

export function onlineCancel(): void {
    if (!job) return;
    job = null;
    platform.fetchCancel();
}

/** Per tick, and nothing without a request. */
export function onlineTick(): void {
    if (!job) return;
    const code = platform.fetchResult();
    if (code === null) return;
    const { path, done } = job;
    job = null;
    mlog('gear online: ' + path + ' ended with ' + code);
    if (code === 0) done(null, platform.readFile(path) || '');
    else done(code === 22 ? 'NOT ON GITHUB ANY MORE' : 'NO ANSWER. IS WI-FI ON?', '');
}

function ask(url: string, name: string, done: (err: OnlineError | null, text: string) => void): void {
    platform.ensureDir(TMP);
    const path = TMP + '/' + name;
    if (platform.fetchStart(REPO + url, path)) job = { path, done };
    else done('NO ANSWER. IS WI-FI ON?', '');
}

/* A name becomes a path: nothing in it may lead out of the folder. */
const plain = (s: unknown): s is string => typeof s === 'string' && s.length < 80 && !/[/\\\x00-\x1f]|\.\.|^\.|^ | $/.test(s);

/** `null` for a list that is none. */
export function parseOnlineList(text: string): OnlineMaker[] | 'newer' | null {
    try {
        const j = JSON.parse(text) as { format?: unknown; makers?: Record<string, unknown>; titles?: Record<string, unknown> };
        if (typeof j.format === 'number' && j.format > FORMAT) return 'newer';
        const out: OnlineMaker[] = [];
        for (const [name, list] of Object.entries(j.makers ?? {})) {
            const devices = Array.isArray(list) ? list.filter(plain) : [];
            if ((name === '' || plain(name)) && devices.length) {
                const title = j.titles?.[name];
                out.push({ name, title: typeof title === 'string' ? title : name, devices });
            }
        }
        return out.length ? out : null;
    } catch {
        return null;
    }
}

/** The list, now or when it is here. */
export function onlineList(done: (err: OnlineError | null, list: OnlineMaker[]) => void): void {
    if (makers) { done(null, makers); return; }
    ask('index.json', 'index.json', (err, text) => {
        if (err) { done(err, []); return; }
        const list = parseOnlineList(text);
        if (list === 'newer') done('NEEDS A NEWER MOVY XD', []);
        else if (!list) done('GITHUB SENT NO USABLE FILE', []);
        else { makers = list; done(null, list); }
    });
}

function isDevice(text: string): boolean {
    try { return Array.isArray((JSON.parse(text) as { pages?: unknown }).pages); } catch { return false; }
}

/** `file` into the user's folder, over the one of that name. */
export function onlineGet(file: string, done: (err: OnlineError | null) => void): void {
    ask('gear/' + encodeURIComponent(file) + '.json', 'device.json', (err, text) => {
        if (err) { done(err); return; }
        if (!isDevice(text)) { done('GITHUB SENT NO USABLE FILE'); return; }
        platform.ensureDir(GEAR_DIR);
        done(platform.writeFile(GEAR_DIR + '/' + file + '.json', text) ? null : 'COULD NOT SAVE THE FILE');
    });
}

/** A session reset; the suites. */
export function resetOnline(): void { onlineCancel(); makers = null; }
