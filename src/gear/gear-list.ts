/* gear-list.ts — DEVICE: the list an EXT track's synth is picked from. Drawn
 * and steered like LOAD SOUND: the jog chooses, a click puts the device on the
 * track, Back leaves the track as it was. A synth that would go is asked about
 * first.
 *
 * It opens on the files that are on the Move (gear-files.ts). Its last row,
 * MORE DEVICES, goes on to the ones on GitHub (gear-online.ts), by maker; a
 * click there fetches the file and then does what a click on a local one does. */

import { appState, synthModelOf, VIEW_CHAIN } from '../app/state.js';
import { moduleReadKey } from '../chain/config.js';
import { freezeGuard } from '../seq/freeze.js';
import { listAsk, listMove, listOpened, listQuestion } from '../seq/list-input.js';
import type { ListSign, ListVM } from '../renderer/list-view.js';
import { selectTrack } from '../track/focus.js';
import { portFor } from '../track/registry.js';
import { makeExtTrack } from './ext-track.js';
import { GEAR_MODULE, gearFileOwner, listGear } from './gear-files.js';
import { onlineBusy, onlineCancel, onlineFile, onlineGet, onlineList, type OnlineMaker } from './gear-online.js';

interface Row {
    name: string;
    sign?: ListSign;
    value?: string;
    /** What a click does, as the bottom row says it. */
    verb: 'LOAD' | 'OPEN' | 'GET';
    click(): void;
}
/* One list on screen, and the ones Back returns to below it. */
interface Level { title: string; rows: Row[]; sel: number }

const list = { track: -1, levels: [] as Level[], here: '', note: '' };
const top = (): Level => list.levels[list.levels.length - 1];

export function gearListActive(): boolean { return list.track >= 0; }
export function gearListRow(): number { return gearListActive() ? top().sel : 0; }
export function closeGearList(): void { onlineCancel(); list.track = -1; list.levels = []; list.note = ''; }

function show(title: string, rows: Row[], sel = 0): void {
    list.levels.push({ title, rows, sel });
    appState.dirty = true;
}
function say(note: string): void { list.note = note; appState.dirty = true; }

export function openGearList(track: number): void {
    if (freezeGuard(track)) return;
    closeGearList();
    listOpened();
    list.track = track;
    list.here = portFor(track).getParam('synth:gear_file') || '';
    const files = listGear();
    show('DEVICE', [...files.map(localRow), { name: 'MORE DEVICES', sign: 'folder', verb: 'OPEN', click: more }],
         Math.max(0, files.indexOf(list.here)));
}

function localRow(file: string): Row {
    return { name: file, sign: file === list.here ? 'here' : undefined, verb: 'LOAD', click: () => unloadAsked(file, () => pick(file)) };
}

function more(): void {
    say('ASKING GITHUB');
    onlineList((err, makers) => {
        say(err ?? '');
        if (!err) show('GITHUB', makerRows(makers));
    });
}

/** A maker of one device is that device: a folder for it would be a click for nothing. */
function makerRows(makers: OnlineMaker[]): Row[] {
    const rows: Row[] = [];
    for (const m of makers) {
        if (!m.name || m.devices.length === 1) rows.push(...m.devices.map((d) => onlineRow(onlineFile(m.name, d), onlineFile(m.name, d))));
        else rows.push({ name: m.title, sign: 'folder', value: String(m.devices.length), verb: 'OPEN',
                         click: () => show(m.title.toUpperCase(), m.devices.map((d) => onlineRow(d, onlineFile(m.name, d)))) });
    }
    /* QuickJS sorts capitals first: 1010music, ASM, Abildgard. */
    const key = (r: Row): string => r.name.toLowerCase();
    return rows.sort((a, b) => (key(a) < key(b) ? -1 : 1));
}

function onlineRow(name: string, file: string): Row {
    return { name, value: gearFileOwner(file) ? 'ON MOVE' : undefined, verb: 'GET', click: () => get(file) };
}

/** The user's own file of that name is asked about; movy's own is there already. */
function get(file: string): void {
    const owner = gearFileOwner(file);
    if (owner === 'movy') { unloadAsked(file, () => pick(file)); return; }
    const fetch = (): void => {
        say('LOADING ' + file.toUpperCase());
        onlineGet(file, (err) => { if (err) say(err); else pick(file); });
    };
    if (owner === 'user') ask('REPLACE', file, () => unloadAsked(file, fetch), 'YOUR CHANGES TO IT GO');
    else unloadAsked(file, fetch);
}

/** A question about the row it is asked on. */
function ask(verb: string, name: string, run: () => void, note?: string): void {
    const t = list.track, level = top(), sel = level.sel;
    listAsk({ verb, name: name.toUpperCase(), note, run, live: () => list.track === t && top() === level && level.sel === sel });
}

function unloadAsked(file: string, run: () => void): void {
    const t = list.track, synth = portFor(t).getParam(moduleReadKey('synth')) || '';
    if (synth === '' || synth === GEAR_MODULE) run();
    else ask('UNLOAD', synthModelOf(t)?.getModuleName() || synth, run);
}

function pick(file: string): void {
    const t = list.track;
    closeGearList();
    makeExtTrack(t, file);
    selectTrack(t);
    appState.currentView = VIEW_CHAIN;
}

export function gearListJog(delta: number): void {
    if (onlineBusy()) return;
    say('');
    top().sel = listMove(top().sel, top().rows.length, delta);
}

export function gearListClick(): void {
    if (!gearListActive() || onlineBusy()) return;
    say('');
    top().rows[top().sel]?.click();
}

function gearListBack(): void {
    if (onlineBusy()) onlineCancel();
    else if (list.levels.length > 1) list.levels.pop();
    else { closeGearList(); return; }
    say('');
}

/** While the list is up, every press is its own; releases pass. */
export function gearListMidi(data: number[]): boolean {
    if (!gearListActive()) return false;
    const type = data[0] & 0xF0, d1 = data[1], d2 = data[2];
    if (type === 0xB0 && d1 === MoveMainKnob) { gearListJog(decodeDelta(d2)); return true; }
    if (type === 0xB0 && d2 > 0 && d1 === MoveBack) { gearListBack(); return true; }
    if (type === 0xB0 && d2 > 0 && d1 === MoveMainButton) { gearListClick(); return true; }
    return ((type === 0x90 || type === 0xB0) && d2 > 0) || type === 0xA0 || type === 0xE0;
}

export function buildGearListVM(): ListVM {
    const { title, rows, sel } = gearListActive() ? top() : { title: 'DEVICE', rows: [], sel: 0 };
    return {
        tab: String(list.track + 1), name: title, large: true,
        rows, selected: sel,
        hints: [['CLICK', rows[sel]?.verb ?? 'LOAD'], ['BACK', list.levels.length > 1 ? 'OUT' : 'CLOSE']],
        status: list.note || undefined,
        ask: listQuestion(),
    };
}

/** Changes whenever the list would draw differently. */
export function gearListSig(): string {
    return list.track < 0 ? '' : `G${list.track}:${list.levels.length}:${top().sel}:${top().rows.length}:${list.note}${listQuestion() ? 'q' : ''}`;
}
