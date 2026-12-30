/* The STEMS dialog, Shift + Step 13: the master file on or off (jog turn) and
 * the start (jog click). What the click does follows the transport, as the
 * press alone used to: stopped, it exports every scene's clips; playing, it
 * records from the next bar. While a take runs the dialog shows its time and
 * the click stops it. An export has a screen of its own (stems-modal.ts).
 *
 * Any other press closes it and still does its job, by the leave dialog's own
 * rules: Shift and the transport leave it open, the knobs do nothing. */

import { appState } from '../app/state.js';
import { leaveModalActive, leaveModalPass } from '../app/leave-modal.js';
import { STEP_NOTE_BASE, STEP_STEMS } from './constants.js';
import { seqState } from './state.js';
import { setStemsMaster, stemsMaster, stemsPhase, stemsTime } from './stems.js';
import { toggleStems } from './stems-gesture.js';

export interface StemsMenuView {
    title: string;
    /** The master file, or null while a take runs: it was fixed at the start. */
    master: boolean | null;
    /** The line in the master's place while a take runs. */
    note: string;
    /** What the click does, or '' for nothing. */
    click: string;
}

let open = false;
let drawn = '';

export function stemsMenuActive(): boolean { return open; }
export function openStemsMenu(): void { open = true; appState.dirty = true; }
export function closeStemsMenu(): void { open = false; appState.dirty = true; }

export function stemsMenuView(): StemsMenuView {
    switch (stemsPhase()) {
        case 'off': return { title: seqState.playing ? 'RECORD STEMS' : 'EXPORT STEMS', master: stemsMaster(), note: '',
                             click: seqState.playing ? 'RECORD' : 'EXPORT' };
        case 'rec': return { title: 'RECORDING STEMS', master: null, note: stemsTime(), click: 'STOP' };
        case 'saving': return { title: 'SAVING STEMS', master: null, note: 'PLEASE WAIT', click: '' };
        default: return { title: 'STEMS ARMED', master: null, note: 'STARTS ON THE NEXT BAR', click: 'STOP' };
    }
}

/** Repaint when the take's time or the transport moved under the dialog. */
export function stemsMenuTick(): void {
    if (!open) return;
    const now = stemsPhase() + stemsTime() + seqState.playing;
    if (now !== drawn) { drawn = now; appState.dirty = true; }
}

/** `true`: the event was the dialog's. */
export function stemsMenuInput(data: number[], shift: boolean): boolean {
    if (!open || leaveModalActive()) return false;
    const kind = data[0] & 0xF0, d1 = data[1], d2 = data[2];
    if (kind === 0xB0 && d1 === MoveMainKnob) {
        const d = decodeDelta(d2);
        /* By direction, not a flip per detent: a flick would end anywhere. */
        if (d !== 0 && stemsPhase() === 'off') { setStemsMaster(d > 0); appState.dirty = true; }
        return true;
    }
    if (d2 === 0 || kind === 0x80) return false;   // releases always pass
    if (kind === 0xB0 && d1 === MoveBack) { closeStemsMenu(); return true; }
    if (kind === 0xB0 && d1 === MoveMainButton) {
        if (stemsPhase() !== 'saving') { closeStemsMenu(); toggleStems(); }
        return true;
    }
    if (kind === 0x90 && shift && d1 === STEP_NOTE_BASE + STEP_STEMS) { closeStemsMenu(); return true; }
    const pass = leaveModalPass(data);
    if (pass === 'dismiss') closeStemsMenu();
    return pass === 'swallow';
}
