/* punch-state.ts — the PUNCH page's pads as they are held.
 *
 * The page is open while the PUNCH place of the master chain is (clicked into,
 * or Shift + Step 11); only then are the pads effects. The engine plays its own
 * pads from the raw MIDI, on the audio thread; what is kept here for those is
 * the picture. The master FX switches and the macros are played from here.
 *
 * Every pad gives back on its release what it changed at its press, wherever
 * the user is by then; with Shift it stays. */

import { masterPlaceOpen } from '../app/master-jump.js';
import { appState } from '../app/state.js';
import { MASTER_PUNCH_INDEX } from '../chain/config.js';
import { macroTargets, macroValue, setMacroValue } from '../macro/macros.js';
import { masterModuleName, mfxOn, pokeMfxOn, writeMfxOn } from '../mixer/master-mfx-cells.js';
import { PAD_MIN } from '../seq/constants.js';
import { seqToast } from '../seq/render.js';
import { punchPad, type PunchPad } from './punch-pads.js';

/** Internal effects at once: the engine's MAX_ON (movy-dsp/src/punch/mod.rs). */
export const PUNCH_MAX = 3;

interface Held { peak: number; pressure: number; release: (() => void) | null; move: ((amount: number) => void) | null }
const held = new Map<number, Held>();
/** Pads the engine keeps on, and how hard each was pressed. */
const latched = new Map<number, number>();
type Send = (key: string, value: string) => void;
let queue: [string, string][] = [];
let openInEngine = false;

export function punchOpen(): boolean { return masterPlaceOpen(MASTER_PUNCH_INDEX); }
export function punchHeld(i: number): boolean { return held.has(i); }
export function punchLatched(i: number): boolean { return latched.has(i); }
export function punchLatchCount(): number { return latched.size; }
/** The right end of the page's header: how many pads are on, held or kept. */
export function punchOnText(): string {
    const n = new Set([...held.keys(), ...latched.keys()]).size;
    return n > 0 ? n + ' ON' : '';
}
/** 0..1, as the engine reads it (voice.rs `amount`). */
export function punchAmount(i: number): number { return amount(held.get(i)?.pressure ?? latched.get(i) ?? 0); }

const amount = (p: number): number => Math.max(0, Math.min(1, (p - 20) / 100));

/** Something to switch, throw into or turn; the internal effects always are. */
export function punchReady(p: PunchPad): boolean {
    if (p.kind === 'throw') return masterModuleName('snd' + p.n) !== '';
    if (p.kind === 'mfx') return masterModuleName('mfx:fx' + (p.n + 1)) !== '';
    return p.kind !== 'macro' || macroTargets(p.n).length > 0;
}

function fxOn(): number {
    let n = 0;
    for (const i of new Set([...held.keys(), ...latched.keys()])) if (punchPad(i).kind === 'fx') n++;
    return n;
}

export function punchPress(i: number, shift: boolean): void {
    const p = punchPad(i), h: Held = { peak: 0, pressure: 0, release: null, move: null };
    if (!punchReady(p)) { seqToast(EMPTY[p.kind]); return; }
    if (p.kind === 'fx' || p.kind === 'throw') {
        const was = latched.delete(i);   // the finger has it now: let go, it ends
        if (p.kind === 'fx' && !was && fxOn() >= PUNCH_MAX) { seqToast(PUNCH_MAX + ' EFFECTS AT ONCE'); return; }
        if (shift && !was) { latched.set(i, 0); queue.push(['punlatch', String(PAD_MIN + i)]); }
    } else if (p.kind === 'dry') {
        if (shift) { latched.clear(); queue.push(['punoff', '1']); }
    } else if (p.kind === 'mfx') {
        const on = mfxOn(p.n);
        if (shift) writeMfxOn(p.n, !on);
        else { pokeMfxOn(p.n, !on); h.release = () => pokeMfxOn(p.n, on); }
    } else {
        const from = macroValue(p.n), at = (a: number): number => from + (127 - from) * a;
        h.move = (a) => setMacroValue(p.n, at(a));
        h.release = () => setMacroValue(p.n, shift ? at(amount(h.peak)) : from);
    }
    held.set(i, h);
    appState.dirty = true;
}
const EMPTY: Record<string, string> = { throw: 'THIS SEND IS EMPTY', mfx: 'NO EFFECT THERE', macro: 'THIS MACRO TURNS NOTHING' };

export function punchPressure(i: number, v: number): void {
    const h = held.get(i);
    if (!h) return;
    h.pressure = v;
    h.peak = Math.max(h.peak, v);
    h.move?.(amount(v));
    moved = true;
}

export function punchRelease(i: number): void {
    const h = held.get(i);
    if (!h) return;
    held.delete(i);
    if (latched.has(i)) latched.set(i, h.peak);
    h.release?.();
    appState.dirty = true;
}

/* Pressure moves far faster than the screen has to. */
const FRAME_MS = 33;
let moved = false, movedAt = -Infinity;

/** Per tick: tell the engine whose the pads are, and what Shift kept. */
export function punchTick(send: Send, nowMs: number): void {
    for (const [k, v] of queue) send(k, v);
    queue = [];
    const open = punchOpen();
    if (open !== openInEngine) {
        openInEngine = open;
        send('punch', open ? '1' : '0');
        if (!open) {
            for (const i of [...held.keys()]) punchRelease(i);
            if (latched.size > 0) seqToast(latched.size + (latched.size === 1 ? ' EFFECT STAYS ON' : ' EFFECTS STAY ON'));
        }
    }
    if (open && moved && nowMs - movedAt >= FRAME_MS) { moved = false; movedAt = nowMs; appState.dirty = true; }
}

/** Another Set, or a fresh engine: everything off. */
export function resetPunch(): void {
    held.clear();
    latched.clear();
    openInEngine = false;
    queue = [['punch', '0'], ['punoff', '1']];
}
