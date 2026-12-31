/* track-menu-ext.ts — the track menu's rows for an EXT track (seq/track-menu.ts,
 * gear/ext-track.ts), below LOAD SOUND: DEVICE opens the list it is picked
 * from, RESEND sends every control touched so far again, and the three between
 * them are picked like TYPE, each set one undo step. */

import { PLAYS_MODES, playsIndex } from '../gear/ext-track.js';
import { openGearList } from '../gear/gear-list.js';
import { portFor } from '../track/registry.js';
import { setExtPlays, trackTypeSnapshot } from '../track/track-type.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordParamOp, recordUiOp } from '../undo/record.js';
import { seqToast } from './render.js';

export const ROW_DEVICE = 5, ROW_PLAYS = 6, ROW_CHANNEL = 7, ROW_CLOCK = 8, ROW_RESEND = 9, EXT_ROWS = 5;
const NAMES = ['DEVICE', 'PLAYS AS', 'CHANNEL', 'CLOCK', 'RESEND'];
const HINTS = [
    'The synth on the USB port this track plays.',
    'The pads: a keyboard, a drum kit or one line.',
    'The MIDI channel the synth listens to.',
    'Sends the tempo, start and stop to the synth.',
    'Sends every control you have changed again.',
];
const CHANNELS = Array.from({ length: 16 }, (_, i) => i + 1);

/* What the module says, asked when the menu opens and after a change: the menu
 * asks what it would draw every tick. */
const seen = { track: -1, name: '', error: '', channel: 1, clock: 0 };
export function readExt(t: number): void {
    const [name, error, channel, clock] = portFor(t).getMany(
        ['synth:name', 'synth:gear_error', 'synth:gear_channel', 'synth:gear_clock']);
    Object.assign(seen, { track: t, name: name || '', error: error || '', channel: Number(channel) || 1, clock: clock === '1' ? 1 : 0 });
}
const ext = (t: number): typeof seen => { if (seen.track !== t) readExt(t); return seen; };
/** The menu opened or closed: ask again. */
export function forgetExt(): void { seen.track = -1; }

export function extChoices(row: number): number[] {
    return row === ROW_PLAYS ? [0, 1, 2] : row === ROW_CHANNEL ? CHANNELS : row === ROW_CLOCK ? [0, 1] : [];
}

export function extCurrent(t: number, row: number): number {
    return row === ROW_PLAYS ? playsIndex(t) : row === ROW_CHANNEL ? ext(t).channel : ext(t).clock;
}

function label(row: number, v: number): string {
    return row === ROW_PLAYS ? PLAYS_MODES[v].toUpperCase() : row === ROW_CLOCK ? ['OFF', 'ON'][v] : String(v);
}

export function extHint(t: number, row: number): string {
    return row === ROW_DEVICE && ext(t).error ? ext(t).error : HINTS[row - ROW_DEVICE] ?? '';
}

export function extSig(t: number): string { return JSON.stringify(ext(t)) + playsIndex(t); }

/** A click on DEVICE or RESEND; false on a row that has a value to pick. */
export function extAction(t: number, row: number, close: () => void): boolean {
    if (row === ROW_DEVICE) { close(); openGearList(t); return true; }
    if (row !== ROW_RESEND) return false;
    portFor(t).setParam('synth:gear_resend', '1');
    seqToast('SENDING TO ' + ext(t).name.toUpperCase());
    close();
    return true;
}

export function extSet(t: number, row: number, v: number, close: number): void {
    beginEdit({ key: 'ext:' + t + row, verb: NAMES[row - ROW_DEVICE], target: 'T' + (t + 1), detail: label(row, v), close, seq: false });
    if (row === ROW_PLAYS) {
        const before = JSON.stringify(trackTypeSnapshot());
        setExtPlays(t, PLAYS_MODES[v]);
        recordUiOp('tracktype', before, JSON.stringify(trackTypeSnapshot()));
    } else {
        const key = row === ROW_CHANNEL ? 'synth:gear_channel' : 'synth:gear_clock';
        recordParamOp(t, key, String(extCurrent(t, row)), String(v));
        portFor(t).setParam(key, String(v));
        if (row === ROW_CHANNEL) seen.channel = v; else seen.clock = v;
    }
    if (close === CLOSE.IMMEDIATE) endEdit();
}

export function extRowsVM(t: number, selected: number, picked: number | null): { name: string; value: string }[] {
    return NAMES.map((name, i) => {
        const row = ROW_DEVICE + i;
        const value = row === ROW_DEVICE ? ext(t).name : row === ROW_RESEND ? '>'
            : selected === row && picked !== null ? '< ' + label(row, picked) + ' >' : label(row, extCurrent(t, row));
        return { name, value };
    });
}
