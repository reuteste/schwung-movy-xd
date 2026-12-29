/* mixer-input.ts — what the knobs and the jog do while the Session mixer is up.
 *
 * Schwung's page does the work (touch → held toast, turn → the cell's own
 * absolute write, jog → the next custom page); this file only routes to it and
 * closes the undo gesture the write opened, which is the MIX page's own key
 * (`applyMixFieldAbs`), so a mixer turn and a MIX turn undo the same way. */

import { appState } from '../app/state.js';
import { pageOwnerForComponent } from '../app/page-owner-virtual.js';
import { MIXER_COMPONENT } from '../chain/config.js';
import { endEdit } from '../undo/group.js';
import { mixGestureKey } from '../mixer/mix-io.js';
import { fieldOfMixerKey, trackOfMixerKey, MIXER_FIELDS, MIXER_KNOBS } from '../mixer/mixer-contract.js';
import { seqToast } from './render.js';

const owner = () => pageOwnerForComponent(MIXER_COMPONENT);

export function mixerKnobTouch(k: number, down: boolean): void {
    if (k >= MIXER_KNOBS) return;
    const page = owner().page;
    if (!page) return;
    /* Asked BEFORE the release reaches the page: the slot's key is the track
     * whose gesture is closing, and it cannot change under a held knob. */
    const key = page.keyAt(k) ?? undefined;
    const track = trackOfMixerKey(key);
    page.knobTouch(k, down);
    if (!down && track >= 0) endEdit(mixGestureKey(track, fieldOfMixerKey(key) ?? 'gain'));
    appState.dirty = true;
}

export function mixerKnobTurn(k: number, delta: number): void {
    if (k >= MIXER_KNOBS) return;
    owner().page?.knobTurn(k, delta);
    appState.dirty = true;
}

/* Pages are field-major, two per field (tracks 1-8, 9-16): the jog moves
 * between the halves of the field showing, Shift + +/− between fields. */
export function mixerJog(delta: number): void {
    const o = owner();
    const at = o.pageIndex;
    o.goToPage((at & ~1) | (delta > 0 ? 1 : 0));
    appState.dirty = true;
}

/** Shift + +/−: the next or previous field (VOL, PAN, SEND1-3), same tracks. */
export function mixerFieldStep(dir: number): void {
    const o = owner();
    const at = o.pageIndex;
    const field = Math.max(0, Math.min(MIXER_FIELDS.length - 1, (at >> 1) + (dir > 0 ? 1 : -1)));
    o.goToPage(field * 2 + (at & 1));
    seqToast(['Volume', 'Pan', 'Send 1', 'Send 2', 'Send 3'][field]);
    appState.dirty = true;
}
