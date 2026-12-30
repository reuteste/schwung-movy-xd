/* type-preview.ts — the pads while SELECT TYPE or PADS is open (X3): dimly, the
 * layout the choice under the cursor would give the track. A keyboard or chord
 * pads (as LAYOUT and SOURCE say, root pads in the track colour), a drum kit (the left 4×4) or
 * an audio track's two 4×4 blocks (slices left, mode / length / lanes right,
 * seq/audio-pad-grid.ts). It owns the pads while it is up: app/tick.ts skips
 * the other pad painters, and they repaint from scratch once it closes. */

import type { TrackType } from '../track/track-type.js';
import { resolveType } from './type-picker-vm.js';
import { C_BLACK, C_DARKGREY, trackColorDim } from './colors.js';
import { padMapFor, keyboardState } from '../keyboard/state.js';
import { chordRowCount, chordSlotOfPad, COLS, LAYOUT_CHORDS, LAYOUT_FOURTHS, LAYOUT_LINE, LAYOUT_PIANO } from '../keyboard/layouts.js';
import { PADS_MODES, padsModeOf, type PadsMode } from '../keyboard/pads-mode.js';
import { buildOnRoot } from '../keyboard/build-pads.js';
import { buildPreviewColor, monoPreviewColor } from './mono-colors.js';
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
    if (shown === 'mono') return i >= 2 * COLS ? monoPreviewColor(i) : keyPreview(i, track, LAYOUT_LINE);
    return padsPreviewColor(i, track, padsModeOf(track));
}

/** The same for a choice of PADS. */
export function padsPreviewColor(i: number, track: number, m: PadsMode): number {
    if (m === 'fourths' || m === 'piano') return keyPreview(i, track, m === 'piano' ? LAYOUT_PIANO : LAYOUT_FOURTHS);
    if (m === 'build') return i >= 2 * COLS ? buildPreviewColor(i) : buildOnRoot(track, i) ? trackColorDim(track) : C_DARKGREY;
    /* A chord pad has no single pitch, but it is a playing pad: shown dim, not
     * black, so the rows of chords still read. */
    const slot = chordSlotOfPad(LAYOUT_CHORDS, i, chordRowCount(keyboardState.chordRows[track]));
    return slot >= 0 ? C_DARKGREY : keyPreview(i, track, LAYOUT_FOURTHS);
}

function keyPreview(i: number, track: number, layout: number): number {
    const pitch = padMapFor(track, layout)[i] ?? -1;
    if (pitch < 0) return C_BLACK;
    if ((((pitch - keyboardState.rootPc) % 12) + 12) % 12 === 0) return trackColorDim(track);
    return inScaleFor(pitch, keyboardState.rootPc, keyboardState.scale) ? C_DARKGREY : C_BLACK;
}

const isPads = (c: TrackType | PadsMode): c is PadsMode => (PADS_MODES as readonly string[]).includes(c);
const cache = new Int16Array(PREVIEW_PADS).fill(-1);
let shown = false;

/** Paints the preview, or returns false (nothing up). `send` takes the pad
 *  index and colour and returns false when the frame's LED budget is spent. */
export function typePreviewPaint(ty: TrackType | PadsMode | null, track: number, autoDrum: boolean,
                                 send: (i: number, color: number) => boolean): boolean {
    if (ty === null) { if (shown) { shown = false; cache.fill(-1); } return false; }
    shown = true;
    for (let i = 0; i < PREVIEW_PADS; i++) {
        const c = isPads(ty) ? padsPreviewColor(i, track, ty) : typePreviewColor(i, track, ty, autoDrum);
        if (cache[i] === c) continue;
        if (!send(i, c)) break;
        cache[i] = c;
    }
    return true;
}

/** Whether the preview owns the pads (set by the last paint). */
export function typePreviewShown(): boolean { return shown; }
