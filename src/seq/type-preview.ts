/* type-preview.ts — the pads while SELECT TYPE is open (X3): dimly, the
 * layout the type under the cursor would give the track. A keyboard (the
 * Set's layout, root pads in the track colour), a drum kit (the left 4×4) or
 * an audio track's two 4×4 blocks (slices left, mode / length / lanes right,
 * seq/audio-pad-grid.ts). It owns the pads while it is up: app/tick.ts skips
 * the other pad painters, and they repaint from scratch once it closes. */

import type { TrackType } from '../track/track-type.js';
import { resolveType } from './type-picker-vm.js';
import { C_BLACK, C_DARKGREY, trackColorDim } from './colors.js';
import { padMapFor, keyboardState, chordSlotAt, keysLayoutOf } from '../keyboard/state.js';
import { COLS, LAYOUT_LINE } from '../keyboard/layouts.js';
import { monoPreviewColor } from './mono-colors.js';
import { inScaleFor } from './scales.js';
import { modeOf, sliceOf } from './audio-pad-grid.js';
import { PAD } from './audio-pads.js';

export const PREVIEW_PADS = 32;

/** Pad `i`'s preview colour (0-31 from the bottom left). */
export function typePreviewColor(i: number, track: number, ty: TrackType, autoDrum: boolean): number {
    const shown = resolveType(ty, autoDrum);
    const left = (i & 7) < 4;
    if (shown === 'drum') return left && (i >> 3) < 4 ? trackColorDim(track) : C_BLACK;
    if (shown === 'audio') {
        if (sliceOf(i) >= 0) return trackColorDim(track);
        const m = modeOf(i);
        return m >= 0 ? PAD.mode[m][1] : C_DARKGREY;
    }
    /* A chord pad has no single pitch (padMapFor gives -1), but it is a
     * playing pad: shown dim, not black, so a Chords layout still reads. */
    const layout = shown === 'mono' ? LAYOUT_LINE : keysLayoutOf(track);
    if (chordSlotAt(track, i, layout) >= 0) return C_DARKGREY;
    if (shown === 'mono' && i >= 2 * COLS) return monoPreviewColor(i);
    const pitch = padMapFor(track, layout)[i] ?? -1;
    if (pitch < 0) return C_BLACK;
    if ((((pitch - keyboardState.rootPc) % 12) + 12) % 12 === 0) return trackColorDim(track);
    return inScaleFor(pitch, keyboardState.rootPc, keyboardState.scale) ? C_DARKGREY : C_BLACK;
}

const cache = new Int16Array(PREVIEW_PADS).fill(-1);
let shown = false;

/** Paints the preview, or returns false (nothing up). `send` takes the pad
 *  index and colour and returns false when the frame's LED budget is spent. */
export function typePreviewPaint(ty: TrackType | null, track: number, autoDrum: boolean,
                                 send: (i: number, color: number) => boolean): boolean {
    if (ty === null) { if (shown) { shown = false; cache.fill(-1); } return false; }
    shown = true;
    for (let i = 0; i < PREVIEW_PADS; i++) {
        const c = typePreviewColor(i, track, ty, autoDrum);
        if (cache[i] === c) continue;
        if (!send(i, c)) break;
        cache[i] = c;
    }
    return true;
}

/** Whether the preview owns the pads (set by the last paint). */
export function typePreviewShown(): boolean { return shown; }
