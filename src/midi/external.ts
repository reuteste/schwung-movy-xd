/* A USB-A keyboard (cable 2). The ENGINE sounds it (ext_route.rs), at pad
 * latency; this side only RECORDS, through the pad path, so a key behaves like a
 * pad under Rec, step record and a held step. Controllers and channel
 * aftertouch are played by the engine and deliberately not recorded; it records
 * poly aftertouch with the note itself. */

import { appState } from '../app/state.js';
import { drumConfigFor } from '../track/pad-route.js';
import { extDrumPitch } from '../track/ext-route.js';
import { seqNotePadPlayed, seqNotePadReleased } from '../seq/router-pads.js';
import { freezeBusy, freezeGuard } from '../seq/freeze.js';
import { macroExternalCc, macroLearnIdx, macroMapSnapshot } from '../macro/macros.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';
import { seqToast } from '../seq/render.js';
import { ledsTouch } from '../seq/led-cache.js';

/* A key is held under a number above the pad range (68..99), so its entry in
 * seq/held-pads.ts can never collide with a pad's. */
const EXT_KEY_BASE = 1000;

export function onMidiMessageExternal(data: number[]): void {
    if (!data || data.length < 3) return;
    const type = data[0] & 0xF0, note = data[1] & 0x7F, vel = data[2];
    if (type === 0xA0 || type >= 0xD0) return;   // pressure and bend: the engine's
    ledsTouch();
    /* A controller's knob: the macros (macro/macros.ts). The mod wheel is the
     * engine's, which plays it on the active track's synth. */
    if (type === 0xB0) {
        const before = macroLearnIdx() >= 0 ? macroMapSnapshot() : null;
        const r = macroExternalCc(note, vel & 0x7F);
        if (r?.kind === 'learnt' && before !== null) {
            beginEdit({ key: 'macrocc', verb: 'LEARN CC', target: 'M' + (r.macro + 1),
                        detail: 'CC ' + r.cc, close: CLOSE.IMMEDIATE, seq: false });
            recordUiOp('macros', before, macroMapSnapshot());
            endEdit();
            seqToast('M' + (r.macro + 1) + ' = CC ' + r.cc);
            appState.dirty = true;
        } else if (r) appState.dirty = true;
        return;
    }
    const key = EXT_KEY_BASE + note;
    if (type === 0x90 && vel > 0) {
        const track = appState.activeTrack.index;
        /* Not into a frozen clip, and nothing while a freeze is recorded (the
         * engine refuses both too: freeze_lock.rs, ext_route.rs). */
        if (freezeBusy(Date.now())) return;
        if (freezeGuard(track)) { appState.dirty = true; return; }
        const drum = drumConfigFor(track);
        const pitch = drum ? extDrumPitch(note, drum) : note;
        if (pitch < 0) return;
        /* A retrigger before the off: close the first capture so it is not orphaned. */
        seqNotePadReleased(key);
        seqNotePadPlayed(track, key, pitch, vel);
    } else if (type === 0x80 || type === 0x90) {
        seqNotePadReleased(key);
    }
}
