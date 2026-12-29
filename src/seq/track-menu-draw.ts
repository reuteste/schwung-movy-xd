/* The track menu on the screen and the pads (seq/track-menu.ts): its list, or
 * while TYPE is being picked the SELECT TYPE screen (X3) and its pads
 * preview. */

import { appState } from '../app/state.js';
import { trackType } from '../track/track-type.js';
import { trackMenuActive, trackMenuTrack, trackMenuTypeCursor, trackMenuAudioArmed, buildTrackMenuVM } from './track-menu.js';
import { buildTypePickerVM } from './type-picker-vm.js';
import { typePreviewPaint } from './type-preview.js';
import { renderFlagsView } from '../renderer/flags-view.js';
import { renderTypePicker } from '../renderer/type-picker-view.js';

/** AUTO's answer on `t`: the synth's own drum voices make it a kit. */
function autoDrum(t: number): boolean {
    return !!appState.trackModels[t]?.[1]?.getNativeDrumConfig();
}

export function drawTrackMenu(): void {
    const t = trackMenuTrack();
    const cursor = trackMenuTypeCursor();
    if (cursor) renderTypePicker(buildTypePickerVM(t, cursor, trackType(t), autoDrum(t), trackMenuAudioArmed()));
    else renderFlagsView(buildTrackMenuVM(), 'T' + (t + 1));
}

/** Paints the preview while SELECT TYPE is up; true = it owns the pads. */
export function trackMenuPadsTick(send: (i: number, color: number) => boolean): boolean {
    const t = trackMenuActive() ? trackMenuTrack() : -1;
    return typePreviewPaint(t >= 0 ? trackMenuTypeCursor() : null, t, t >= 0 && autoDrum(t), send);
}
