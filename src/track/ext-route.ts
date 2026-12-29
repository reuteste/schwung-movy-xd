/* The engine's route for an external USB-A keyboard (engine ext_route.rs): which
 * chain the keys play, and on a drum track which note each key's pad plays.
 *
 * Pushed by comparison every tick, as pad-route.ts does and for its reason: the
 * things that change it (track switch, module change, a rack redeclaring its
 * voices) are a list that would rot. Unlike the pad map it ignores Session view
 * and held buttons — those change what the PADS mean, not the keyboard. */

import { appState } from '../app/state.js';
import { drumNoteOfPad } from '../keyboard/drum-grid.js';
import type { DrumConfig } from '../types/param.js';
import { drumConfigFor } from './pad-route.js';
import { chainInstance } from './ref.js';
import { noteDest } from './track-type.js';
import { MACRO_COUNT, macroCc, macroLearnIdx, macroMapEpoch, macroTargets } from '../macro/macros.js';

/* Note the first drum pad sits on: the GM / Move kick. One key per pad upward. */
export const EXT_DRUM_BASE = 36;

let pushed = '';
let pushedCc = '';
let ccKey = '';
/* What `pushed` was written from (pad-route.ts does the same): the chain and
 * the rack, which is a new object when it changes. -2 = write it out. */
let fromChain = -2;
let fromDrum: DrumConfig | null = null;

/** The pitch an external key plays on this drum rack, or -1 for a key with no pad. */
export function extDrumPitch(note: number, cfg: DrumConfig): number {
    const pad = note - EXT_DRUM_BASE + 1;
    return pad >= 1 && pad <= cfg.padCount ? drumNoteOfPad(pad, cfg) : -1;
}

function buildMap(chain: number, drum: DrumConfig | null): string {
    const parts: number[] = [chain];
    if (drum && drum.padCount < 1) return '-1';   // a rack with no pads: the bare chain would play it melodically
    if (drum) for (let pad = 1; pad <= drum.padCount; pad++) parts.push(drumNoteOfPad(pad, drum));
    return parts.join(',');
}

/** The CCs that belong to a macro with something to turn, so the synth must not
 *  hear them too. All of them while a macro waits to learn one: whichever comes
 *  first is the macro's. */
export function claimedCcs(): string {
    if (macroLearnIdx() >= 0) return 'all';
    const out: number[] = [];
    for (let i = 0; i < MACRO_COUNT; i++) if (macroCc(i) >= 0 && macroTargets(i).length > 0) out.push(macroCc(i));
    return out.join(',');
}

export function syncExtRoute(send: (key: string, value: string) => void): void {
    const t = appState.activeTrack.index;
    const drum = drumConfigFor(t);
    const chain = chainInstance(noteDest(t));
    if (chain !== fromChain || drum !== fromDrum) {
        fromChain = chain;
        fromDrum = drum;
        const next = buildMap(chain, drum);
        if (next !== pushed) {
            pushed = next;
            send('extmap', next);
        }
    }
    const key = macroMapEpoch() + ':' + macroLearnIdx();
    if (key === ccKey) return;
    ccKey = key;
    const ccs = claimedCcs();
    if (ccs === pushedCc) return;
    pushedCc = ccs;
    send('extcc', ccs);
}

/** Teardown: take the keyboard off its chain, which lets go of a pedal, wheel
 *  or pressure still held there — and on whatever a MIDI Out module feeds. */
export function releaseExtRoute(send: (key: string, value: string) => void): void {
    pushed = '-1';
    fromChain = -2;
    send('extmap', pushed);
}

/** A re-dlopened engine has no route and no claimed CC; forget what the last
 *  one was told. */
export function resetExtRoute(): void {
    pushed = '';
    fromChain = -2;
    pushedCc = '';
    ccKey = '';
}
