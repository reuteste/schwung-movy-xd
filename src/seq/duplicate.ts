/* Unified duplicate gesture (Copy button, CC 60): hold → press source → press
 * destination, REPLACING the destination. One gesture across views — the unit
 * is a clip (Session), a step (Note view) or a bar (Loop view). The source
 * stays armed while Copy is held, so it can be stamped to several destinations.
 * The engine owns the clipboard; this module only emits commands + toasts. A
 * drum track's step/bar copy takes the selected voice only (voice-copy.ts). */

import { undoableEdit } from '../undo/edit.js';
import { trackLabel } from '../undo/label.js';
import { seqCmd, requestLabelSync } from './engine.js';
import { seqToast } from './render.js';
import { pasteLanes, pastedToast } from './paste-lanes.js';
import { voiceCopyArgs } from './voice-copy.js';
import { aiForgetClip } from '../ai/preview.js';

export type DupUnit =
    | { kind: 'clip'; track: number; slot: number }
    | { kind: 'step'; track: number; step: number }
    | { kind: 'bar'; track: number; bar: number };

let held = false;
let source: DupUnit | null = null;

export function dupActive(): boolean {
    return held;
}

/* Copy button down/up. Down begins a fresh gesture; up ends it. */
export function copyButton(down: boolean): void {
    held = down;
    source = null;
}

/* A unit (clip/step/bar) pressed while the Copy button is held. The first press
 * captures the source; later presses paste-replace at the destination, keeping
 * the source armed for more destinations. */
export function onUnit(u: DupUnit): void {
    if (!held) return;
    if (source === null) {
        source = u;
        copySource(u);
        seqToast('Copied');
    } else {
        seqToast(pasteTo(u, source));
    }
}

function copySource(u: DupUnit): void {
    if (u.kind === 'clip') seqCmd(`clipcopy ${u.track} ${u.slot}`);
    else if (u.kind === 'step') seqCmd(`cpy ${u.track} ${u.step} ${u.step}${voiceCopyArgs(u.track)}`);
    else seqCmd(`cpy ${u.track} ${u.bar * 16} ${u.bar * 16 + 15}${voiceCopyArgs(u.track)}`);
}

/* Returns what the toast says. */
function pasteTo(dest: DupUnit, from: DupUnit): string {
    const label = dest.kind === 'clip' ? 'PASTE CLIP'
        : dest.kind === 'step' ? 'PASTE STEP' : 'PASTE BAR';
    let missing: string[] = [];
    undoableEdit(label, trackLabel(dest.track), () => {
        /* On another track the automation goes to the same knobs. */
        let args = '';
        if (dest.track !== from.track) ({ args, missing } = pasteLanes(dest.track, dest.kind === 'clip' ? 'clip' : 'step'));
        if (dest.kind === 'clip') {
            aiForgetClip(dest.track, dest.slot);   // a generator session parked on it ends
            seqCmd(`clippaste ${dest.track} ${dest.slot}${args}`);
        }
        else if (dest.kind === 'step') seqCmd(`pst ${dest.track} ${dest.step}${args}`);
        else seqCmd(`pst ${dest.track} ${dest.bar * 16}${args}`);
        if (dest.kind === 'clip' || args) requestLabelSync();
    });
    return pastedToast(missing);
}

export function resetDuplicate(): void {
    held = false;
    source = null;
}
