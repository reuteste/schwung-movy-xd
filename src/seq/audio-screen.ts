/* audio-screen.ts — what the audio clip screen marks besides the wave (X9,
 * X15): where each slice starts, and the span of what you press.
 *
 *   marks      where each slice of a SLICE clip starts, and the hits a LOOP
 *              clip jumps to (audio-cuts.ts).
 *   highlight  the span of the pad held last: a slice, a jump place or an
 *              eighth, or a LOOP clip's region pad. With no pad held and a
 *              step held on a SLICE clip: the slice the step row
 *              edits (its locks show in the cells, audio-cells.ts).
 *
 * All of it in steps of the take; frozen-view-vm.ts turns them into columns. */

import { appState } from '../app/state.js';
import { audioClipSettings, audioRegionLen, audioRegionStart } from './audio-clip-state.js';
import { audioCuts, audioHitStarts, audioTakePart } from './audio-cuts.js';
import { audioRegionHeldSlice } from './audio-pads.js';
import { audioJumpHeldPlace } from './audio-jump-pads.js';
import { audioHeldSlice, audioSelectedSlice } from './audio-steps-pads.js';
import { anyStepHeld } from './step-edit.js';

const SLICES = 16, EIGHTHS = 8;

export type AudioSpan = { start: number; len: number; label: string };

/** The cuts the wave is marked at, then the region's end; [] for none: a KEYS
 *  clip, and a LOOP clip on the even grid, which its beat lines show. */
export function audioSliceBounds(): number[] {
    const a = audioClipSettings();
    return a.steps || (a.hits && audioHitStarts().length) ? audioCuts() : [];
}

function cutSpan(n: number, label: string): AudioSpan | null {
    const b = audioCuts();
    return n >= 0 && n + 1 < b.length ? { start: b[n], len: b[n + 1] - b[n], label } : null;
}

/** What the screen highlights on track `t`'s selected clip, or null. */
export function audioHighlight(t: number, takeSteps: number): AudioSpan | null {
    const a = audioClipSettings();
    if (a.steps) {
        const held = audioHeldSlice();
        if (held >= 0) return cutSpan(held, 'SLICE ' + (held + 1));
        if (!anyStepHeld()) return null;
        const n = audioSelectedSlice(t);
        return cutSpan(n, 'SLICE ' + (n + 1));
    }
    if (a.oneshot) return null;
    const place = audioJumpHeldPlace();
    const r0 = audioRegionStart(), rl = audioRegionLen();
    if (place >= SLICES) {
        const k = place - SLICES;
        return { start: r0 + (k * rl) / EIGHTHS, len: rl / EIGHTHS, label: 'EIGHTH ' + (k + 1) };
    }
    if (place >= 0) return cutSpan(place, 'PLACE ' + (place + 1));
    const s = audioRegionHeldSlice();
    const part = s >= 0 && takeSteps > 0 ? audioTakePart(s, takeSteps) : null;
    return part && { start: part[0], len: part[1] - part[0], label: 'SLICE ' + (s + 1) };
}

/** The repaint key of all the above (frozenViewSig). */
export function audioScreenSig(): string {
    const h = audioHighlight(appState.activeTrack.index, 1);
    return audioHitStarts().join(',') + '|' + (h ? h.start + ':' + h.len + ':' + h.label : '');
}
