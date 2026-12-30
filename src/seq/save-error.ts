/* What went wrong inside the engine, as messages.
 *
 * The engine could not write the Set (a full disk) and keeps trying: status
 * `unsaved`. Said when it starts, again while it lasts, and when it is over.
 *
 * It caught a fault and went on (faults.rs): status `flt`, `<count>:<kind>`.
 * Its text and place are in movy-glitch.log. A fault of the saver (kind 2) is
 * not said here: `unsaved` is what the user can act on. */

import { seqToast } from './render.js';

const AGAIN_MS = 30000;
let unsaved = false;
let saidAt = 0;

export function saveErrorField(on: boolean): void {
    const now = Date.now();
    if (on && (!unsaved || now - saidAt >= AGAIN_MS)) {
        seqToast('SET NOT SAVED');
        saidAt = now;
    } else if (!on && unsaved) {
        seqToast('SET SAVED');
    }
    unsaved = on;
}

const FAULT_TEXT: Record<string, string> = { '1': 'SOUND ENGINE FAULT', '3': 'A MODULE HANGS' };
let faults = 0;
let faultSaidAt = 0;

export function faultField(val: string): void {
    const [n, kind] = val.split(':');
    const count = Number(n) || 0;
    const now = Date.now();
    if (count > faults && FAULT_TEXT[kind] && now - faultSaidAt >= AGAIN_MS) {
        seqToast(FAULT_TEXT[kind]);
        faultSaidAt = now;
    }
    faults = count;
}
