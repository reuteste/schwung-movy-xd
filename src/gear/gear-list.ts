/* gear-list.ts — DEVICE: the list an EXT track's synth is picked from
 * (gear-files.ts). Drawn and steered like LOAD SOUND: the jog chooses, a click
 * puts the device on the track, Back leaves the track as it was. A synth that
 * would go is asked about first. */

import { appState, synthModelOf, VIEW_CHAIN } from '../app/state.js';
import { moduleReadKey } from '../chain/config.js';
import { freezeGuard } from '../seq/freeze.js';
import { listAsk, listMove, listOpened, listQuestion } from '../seq/list-input.js';
import { seqToast } from '../seq/render.js';
import type { ListVM } from '../renderer/list-view.js';
import { selectTrack } from '../track/focus.js';
import { portFor } from '../track/registry.js';
import { makeExtTrack } from './ext-track.js';
import { GEAR_MODULE, listGear } from './gear-files.js';

const list = { track: -1, rows: [] as string[], sel: 0, here: '' };

export function gearListActive(): boolean { return list.track >= 0; }
export function gearListRow(): number { return list.sel; }
export function closeGearList(): void { list.track = -1; list.rows = []; list.sel = 0; }

export function openGearList(track: number): void {
    if (freezeGuard(track)) return;
    const rows = listGear();
    if (rows.length === 0) { seqToast('No device files'); return; }
    listOpened();
    const here = portFor(track).getParam('synth:gear_file') || '';
    Object.assign(list, { track, rows, here, sel: Math.max(0, rows.indexOf(here)) });
    appState.dirty = true;
}

export function gearListJog(delta: number): void { list.sel = listMove(list.sel, list.rows.length, delta); }

function pick(t: number, file: string): void {
    closeGearList();
    makeExtTrack(t, file);
    selectTrack(t);
    appState.currentView = VIEW_CHAIN;
}

export function gearListClick(): void {
    const t = list.track, file = list.rows[list.sel];
    if (t < 0 || !file) return;
    const synth = portFor(t).getParam(moduleReadKey('synth')) || '';
    if (synth === '' || synth === GEAR_MODULE) { pick(t, file); return; }
    listAsk({ verb: 'UNLOAD', name: (synthModelOf(t)?.getModuleName() || synth).toUpperCase(),
              run: () => pick(t, file), live: () => list.track === t && list.rows[list.sel] === file });
}

/** While the list is up, every press is its own; releases pass. */
export function gearListMidi(data: number[]): boolean {
    if (!gearListActive()) return false;
    const type = data[0] & 0xF0, d1 = data[1], d2 = data[2];
    if (type === 0xB0 && d1 === MoveMainKnob) { gearListJog(decodeDelta(d2)); return true; }
    if (type === 0xB0 && d2 > 0 && d1 === MoveBack) { closeGearList(); return true; }
    if (type === 0xB0 && d2 > 0 && d1 === MoveMainButton) { gearListClick(); return true; }
    return ((type === 0x90 || type === 0xB0) && d2 > 0) || type === 0xA0 || type === 0xE0;
}

export function buildGearListVM(): ListVM {
    return {
        tab: String(list.track + 1), name: 'DEVICE', large: true,
        rows: list.rows.map((name) => ({ name, sign: name === list.here ? 'here' : undefined })),
        selected: list.sel,
        hints: [['CLICK', 'LOAD'], ['BACK', 'CLOSE']],
        ask: listQuestion(),
    };
}

/** Changes whenever the list would draw differently. */
export function gearListSig(): string {
    return list.track < 0 ? '' : 'G' + list.track + ':' + list.sel + ':' + list.rows.length + (listQuestion() ? 'q' : '');
}
