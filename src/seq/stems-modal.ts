/* The export modal: while Shift + Step 13 exports the active clips (stems.ts,
 * transport stopped), movy is busy for the export's length and says so. The
 * screen shows the progress and the time; every press is swallowed except
 * Back, which stops the export and keeps what was recorded. Releases pass, so
 * nothing held when it opened is stranded; the power and leave dialogs still
 * answer, as they do over an AI request (ai/job.ts). */

import { leaveModalActive } from '../app/leave-modal.js';
import { disarmStems, stemsExportView } from './stems.js';

export function stemsModalActive(): boolean {
    return stemsExportView() !== null;
}

/** `true`: the event is the modal's (Back stops the export, other presses
 *  do nothing). */
export function stemsModalInput(data: number[]): boolean {
    if (!stemsModalActive() || leaveModalActive()) return false;
    const kind = data[0] & 0xF0;
    const press = (kind === 0x90 || kind === 0xB0) && data[2] > 0;
    if (kind === 0xB0 && data[1] === MoveBack && press) { disarmStems(); return true; }
    return press;
}

/** The time line: `0:12`. */
export function stemsModalTime(secs: number): string {
    return Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
}
