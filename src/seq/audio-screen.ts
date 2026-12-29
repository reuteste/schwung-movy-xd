/* audio-screen.ts — what the audio clip screen marks besides the wave (X9,
 * X15): where each slice starts, and the span of what you press.
 *
 *   marks      a STEPS or HITS clip's slice starts (a HITS clip's from the
 *              engine's `ahs=`, the grid until they are in).
 *   highlight  the span of the pad held last: a slice, a jump place or an
 *              eighth, or a LOOP clip's region pad. With no pad held and a
 *              step held on a STEPS or HITS clip: the slice the step row
 *              edits (its locks show in the cells, audio-cells.ts).
 *
 * All of it in steps of the take; frozen-view-vm.ts turns them into columns. */

import { appState } from '../app/state.js';
import { audioClipSettings, audioHitStarts, audioRegionLen, audioRegionStart } from './audio-clip-state.js';
import { audioRegionHeldSlice } from './audio-pads.js';
import { audioJumpHeldPlace } from './audio-jump-pads.js';
import { audioHeldSlice, audioSelectedSlice } from './audio-steps-pads.js';
import { anyStepHeld } from './step-edit.js';

const SLICES = 16, EIGHTHS = 8;

export type AudioSpan = { start: number; len: number; label: string };

/** A STEPS or HITS clip's slice starts, then the region's end; [] else. */
export function audioSliceBounds(): number[] {
    const a = audioClipSettings();
    if (!a.steps || a.slLen <= 0) return [];
    const end = a.slStart + a.slLen;
    const hits = a.hits ? audioHitStarts() : [];
    if (hits.length) return [...hits, end];
    return Array.from({ length: SLICES + 1 }, (_, n) => a.slStart + (n * a.slLen) / SLICES);
}

function sliceSpan(n: number, label: string): AudioSpan | null {
    const b = audioSliceBounds();
    return n >= 0 && n + 1 < b.length ? { start: b[n], len: b[n + 1] - b[n], label } : null;
}

/** What the screen highlights on track `t`'s selected clip, or null. */
export function audioHighlight(t: number, takeSteps: number): AudioSpan | null {
    const a = audioClipSettings();
    if (a.steps) {
        const held = audioHeldSlice();
        if (held >= 0) return sliceSpan(held, 'SLICE ' + (held + 1));
        if (!anyStepHeld()) return null;
        const n = audioSelectedSlice(t);
        return sliceSpan(n, 'SLICE ' + (n + 1));
    }
    if (a.oneshot) return null;
    const place = audioJumpHeldPlace();
    const r0 = audioRegionStart(), rl = audioRegionLen();
    if (place >= SLICES) {
        const k = place - SLICES;
        return { start: r0 + (k * rl) / EIGHTHS, len: rl / EIGHTHS, label: 'EIGHTH ' + (k + 1) };
    }
    if (place >= 0) return { start: r0 + (place * rl) / SLICES, len: rl / SLICES, label: 'PLACE ' + (place + 1) };
    const s = audioRegionHeldSlice();
    if (s >= 0 && takeSteps > 0) return { start: (s * takeSteps) / SLICES, len: takeSteps / SLICES, label: 'SLICE ' + (s + 1) };
    return null;
}

/** The repaint key of all the above (frozenViewSig). */
export function audioScreenSig(): string {
    const h = audioHighlight(appState.activeTrack.index, 1);
    return audioHitStarts().join(',') + '|' + (h ? h.start + ':' + h.len + ':' + h.label : '');
}
