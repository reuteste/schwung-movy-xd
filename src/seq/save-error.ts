/* The engine could not write the Set (a full disk) and keeps trying: status
 * `unsaved`. Said when it starts, again while it lasts, and when it is over. */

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
