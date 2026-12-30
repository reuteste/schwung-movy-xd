/* build-pads.ts — the two upper rows of a track whose chords are SOURCE BUILD
 * (keyboard/build-chords.ts). The two lower rows play the chords; they are
 * chord pads (keyboard/chord-pads.ts).
 *
 *   INV -  INV +  OPEN   BASS    SET 1  SET 2  SET 3  SET 4
 *   3RD    5TH    7TH    9TH     11TH   13TH   SUS2   SUS4
 *
 * A tap stays. Held while a chord is played, a switch, OPEN or BASS counts
 * only until it is let go. Shift + a set stores the switches there. A chord
 * that sounds follows, and so does the chord on the step you hold. */

import { baseNoteFor, buildOn, layoutOf } from './state.js';
import { COLS, LAYOUT_CHORDS, PAD_COUNT } from './layouts.js';
import { buildLastSlot, buildName, buildNotes, buildOf, buildPlays, groupOf, PARTS, setBuild, toggled,
         type Build } from './build-chords.js';
import { chordPadsChanged } from './chord-pads.js';
import { editPads } from './pads-mode.js';
import { CLOSE } from '../undo/group.js';
import { editPad, heldStepAbs, anyStepHeld, markHeldGestured } from '../seq/step-edit.js';
import { deleteActive } from '../seq/edit-ops.js';
import { seqState } from '../seq/state.js';
import { seqToast } from '../seq/render.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';

/** Held this long while a chord is played, a switch is only borrowed. */
const LENT_MS = 300;
const SWITCHES = 2 * COLS, SHAPES = 3 * COLS, STORED = SHAPES + 4;

/** Whether pad `i` (0-31) of `track` is one of the two upper rows. */
export function isBuildPad(track: number, i: number): boolean {
    return i >= SWITCHES && i < PAD_COUNT && buildOn(track) && layoutOf(track) === LAYOUT_CHORDS;
}

interface Lent { track: number; at: number; plays: number; was: Build; part: number; field: 'open' | 'bass' | null; }
const held = new Map<number, Lent | null>();

/* The chord on the held step, found among the sixteen by its notes. */
function slotOnStep(track: number): number {
    if (heldStepAbs() < 0 || seqState.holdStep !== heldStepAbs() || seqState.holdNotes.length === 0) return -1;
    const on = seqState.holdNotes.map((p) => p + seqState.clipTranspose).sort((a, b) => a - b).join();
    for (let s = 0; s < SWITCHES; s++) if (buildNotes(track, s).join() === on) return s;
    return -1;
}

/* Set the switches; what sounds and what is on the held step follow. */
function change(track: number, to: Partial<Build>): void {
    const slot = anyStepHeld() ? slotOnStep(track) : -1, was = slot < 0 ? [] : buildNotes(track, slot);
    setBuild(track, to);
    markUiStateDirty();
    chordPadsChanged(track);
    if (slot < 0) return;
    const now = buildNotes(track, slot);
    if (now.length === 0) return;
    const vel = seqState.holdVel > 0 ? seqState.holdVel : 100;
    for (const p of [...was.filter((q) => !now.includes(q)), ...now.filter((q) => !was.includes(q))]) editPad(p, vel);
    seqState.holdNotes = now.map((p) => p - seqState.clipTranspose);
}

/** A press on one of the two upper rows. Always consumed. */
export function buildPadPress(padNote: number, i: number, track: number, shift: boolean, nowMs = Date.now()): void {
    held.set(padNote, null);
    if (deleteActive()) return;
    const b = buildOf(track), was = { ...b };
    if (anyStepHeld()) markHeldGestured();
    let what: string, part = -1;
    let field: Lent['field'] = null;
    if (i < SHAPES) {
        part = i - SWITCHES;
        const on = toggled(b.on, part);
        change(track, { on });
        what = PARTS[part][0] + (on >> part & 1 ? ' ON' : ' OFF');
    } else if (i < SHAPES + 2) {
        change(track, { inv: b.inv + (i === SHAPES ? -1 : 1) });
        what = invText(track);
    } else if (i < STORED) {
        field = i === SHAPES + 2 ? 'open' : 'bass';
        change(track, { [field]: !b[field] });
        what = (field === 'open' ? 'OPEN' : 'BASS') + (b[field] ? ' OFF' : ' ON');
    } else {
        const n = i - STORED;
        if (shift) {
            const sets = b.sets.slice();
            sets[n] = b.on;
            editPads(track, 'STORE SET', String(n + 1), CLOSE.IMMEDIATE, () => setBuild(track, { sets }));
            seqToast('SET ' + (n + 1) + ' STORED');
            return;
        }
        change(track, { on: b.sets[n] });
        what = 'SET ' + (n + 1);
    }
    if (part >= 0 || field) held.set(padNote, { track, at: nowMs, plays: buildPlays(), was, part, field });
    seqToast(what + ': ' + buildName(track, buildLastSlot(track)));
}

const invText = (track: number): string => {
    const n = buildOf(track).inv;
    return n === 0 ? 'ROOT POSITION' : 'INVERSION ' + n;
};

/** The jog while a chord is held: turn it over, as the pads do. */
export function buildTurn(track: number, by: number): void {
    change(track, { inv: buildOf(track).inv + by });
    seqToast(invText(track) + ': ' + buildName(track, buildLastSlot(track)));
}

/** A release on a pad. True if it was one of these. */
export function buildPadRelease(padNote: number, nowMs = Date.now()): boolean {
    const h = held.get(padNote);
    if (h === undefined) return false;
    held.delete(padNote);
    if (!h || h.plays === buildPlays() || nowMs - h.at < LENT_MS) return true;
    /* It was held for the chords played meanwhile: back to what it was. */
    const b = buildOf(h.track);
    if (h.field) change(h.track, { [h.field]: h.was[h.field] });
    else {
        const group = groupOf(h.part);
        change(h.track, { on: b.on & ~group | h.was.on & group, inv: h.was.inv });
    }
    return true;
}

export function resetBuildPads(): void { held.clear(); }

/* ── lights ──────────────────────────────────────────────────────────────── */

export type BuildLight = 'switch' | 'shape' | 'set';

/** What pad `i` (16-31) shows and whether it is on; the colours are
 *  seq/mono-colors.ts's. */
export function buildLight(track: number, i: number): { light: BuildLight; on: boolean } {
    const b = buildOf(track);
    if (i < SHAPES) return { light: 'switch', on: !!(b.on >> (i - SWITCHES) & 1) };
    if (i < STORED) return { light: 'shape', on: i < SHAPES + 2 ? b.inv > 0 : i === SHAPES + 2 ? b.open : b.bass };
    return { light: 'set', on: b.sets[i - STORED] === b.on };
}

/** Chord `slot` stands on the key's root. */
export function buildOnRoot(track: number, slot: number): boolean {
    const root = buildNotes(track, slot, { on: 0, inv: 0, open: false, bass: false, sets: [] })[0];
    return root !== undefined && (root - baseNoteFor(track)) % 12 === 0;
}
