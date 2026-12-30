/* The track menu on the screen and the pads (seq/track-menu.ts): its list, or
 * while TYPE or PADS is being picked a screen of its own (X3) and a preview on
 * the pads. */

import { synthModelOf } from '../app/state.js';
import { trackType } from '../track/track-type.js';
import { trackMenuActive, trackMenuTrack, trackMenuPadsCursor, trackMenuTypeCursor, buildTrackMenuVM } from './track-menu.js';
import { buildPadsPickerVM, buildTypePickerVM } from './type-picker-vm.js';
import { padsModeOf } from '../keyboard/pads-mode.js';
import { typePreviewPaint } from './type-preview.js';
import { listQuestion } from './list-input.js';
import { renderList } from '../renderer/list-view.js';
import { renderTypePicker } from '../renderer/type-picker-view.js';

/** AUTO's answer on `t`: the synth's own drum voices make it a kit. */
function autoDrum(t: number): boolean {
    return !!synthModelOf(t)?.getNativeDrumConfig();
}

export function drawTrackMenu(): void {
    const t = trackMenuTrack();
    const cursor = trackMenuTypeCursor(), pads = trackMenuPadsCursor();
    /* A question is asked over the menu's list, as in every other list. */
    if (cursor && !listQuestion()) renderTypePicker(buildTypePickerVM(t, cursor, trackType(t), autoDrum(t)));
    else if (pads && !listQuestion()) renderTypePicker(buildPadsPickerVM(t, pads, padsModeOf(t)));
    else renderList(buildTrackMenuVM());
}

/** Paints the preview while TYPE or PADS is picked; true = it owns the pads. */
export function trackMenuPadsTick(send: (i: number, color: number) => boolean): boolean {
    const t = trackMenuActive() ? trackMenuTrack() : -1;
    return typePreviewPaint(t >= 0 ? trackMenuTypeCursor() ?? trackMenuPadsCursor() : null, t, t >= 0 && autoDrum(t), send);
}
