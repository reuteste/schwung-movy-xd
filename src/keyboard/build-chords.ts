/* build-chords.ts — SOURCE BUILD: chords put together with switches, after
 * Bitlock's Build. A chord on each note of the key, and for all of them the
 * same switches: which notes of the key are stacked on the root, how often the
 * chord is turned over, whether it is opened, and a bass note. Four sets of
 * switches can be stored. Kept per track, with the Set (seq/ui-state.ts).
 *
 * The pads are keyboard/build-pads.ts's; this file only knows the chords. */

import { TRACK_COUNT } from '../track/ref.js';
import { SCALES } from '../seq/scales.js';
import { baseNoteFor, keyboardState } from './state.js';
import { COLS, degreeToPitch } from './layouts.js';
import { midiNoteName } from './notes.js';

/** In the order of the pads: the name, and how many notes of the key above the root. */
export const PARTS: readonly (readonly [string, number])[] =
    [['3RD', 2], ['5TH', 4], ['7TH', 6], ['9TH', 8], ['11TH', 10], ['13TH', 12], ['SUS2', 1], ['SUS4', 3]];
/* 3rd, sus2 and sus4: one of them at a time, so with the bass there are never
 * more than eight notes (MAX_CHORD_NOTES). */
const THIRDS = 0b11000001;
/* Triad, 7th, 9th and sus4. */
const SETS = [0b11, 0b111, 0b1101, 0b10000010];

export interface Build { on: number; inv: number; open: boolean; bass: boolean; sets: number[]; }

const fresh = (): Build => ({ on: SETS[0], inv: 0, open: false, bass: false, sets: SETS.slice() });
let builds: Build[] = Array.from({ length: TRACK_COUNT }, fresh);

export function buildOf(t: number): Build { return builds[t]; }

const count = (bits: number): number => { let n = 0; for (let b = bits; b; b &= b - 1) n++; return n; };

/** Change `t`'s switches. A chord is never turned over more often than it has notes. */
export function setBuild(t: number, change: Partial<Build>): void {
    const b = builds[t] = { ...builds[t], ...change };
    b.inv = Math.max(0, Math.min(count(b.on), b.inv));
}

/** Switch `part` (0-7) the other way. */
export function toggled(on: number, part: number): number {
    const bit = 1 << part;
    if (on & bit) return on & ~bit;
    return (THIRDS & bit ? on & ~THIRDS : on) | bit;
}
/** The switches a press on `part` can move. */
export const groupOf = (part: number): number => (THIRDS >> part & 1 ? THIRDS : 1 << part);

const scale = (): number[] => (SCALES[keyboardState.scale] ?? SCALES[0]).degrees;
/* The second row of chords is the first an octave up. */
const degreeOf = (slot: number): number => (slot & 7) + (slot >> 3) * scale().length;

/** The notes of chord `slot` (0-15, from the bottom left), low to high; none
 *  when one of them is outside MIDI. */
export function buildNotes(t: number, slot: number, b: Build = builds[t]): number[] {
    if (slot < 0 || slot >= 2 * COLS) return [];
    const base = baseNoteFor(t), at = degreeOf(slot), up = (x: number, y: number): number => x - y;
    const root = degreeToPitch(base, scale(), at);
    let n = [root];
    PARTS.forEach(([, d], i) => { if (b.on >> i & 1) n.push(degreeToPitch(base, scale(), at + d)); });
    n.sort(up);
    for (let i = 0; i < b.inv && i < n.length - 1; i++) n = [...n.slice(1), n[0] + 12].sort(up);
    if (b.open) n = n.map((p, i) => (i % 2 ? p + 12 : p));
    if (b.bass) n.push(root - 12);
    n = [...new Set(n)].sort(up);
    return n[0] < 0 || n[n.length - 1] > 127 ? [] : n;
}

const pc = (p: number): string => midiNoteName(p).replace(/-?\d+$/, '');

/** Its name in capitals, as the font has no others: `C MAJ9`, `G 7 SUS4`,
 *  `C/E`. A key without seven notes has no thirds to name: the notes. */
export function buildName(t: number, slot: number): string {
    const b = builds[t], notes = buildNotes(t, slot);
    if (notes.length === 0) return '-';
    if (scale().length !== 7) return notes.map(pc).join(' ');
    const root = degreeToPitch(baseNoteFor(t), scale(), degreeOf(slot));
    const iv = (part: number): number => (b.on >> part & 1
        ? degreeToPitch(baseNoteFor(t), scale(), degreeOf(slot) + PARTS[part][1]) - root : -1);
    const [third, fifth, seventh, ninth, eleventh, thirteenth] = [0, 1, 2, 3, 4, 5].map(iv);
    const sus = b.on >> 6 & 1 ? ' SUS2' : b.on >> 7 & 1 ? ' SUS4' : '';
    let q = '', num = '', more = '';
    const add: string[] = [];
    if (third === 3) q = fifth === 6 && (seventh < 0 || seventh === 9) ? 'DIM' : 'MIN';
    if (seventh >= 0) {
        if (seventh === 11) q += q ? ' MAJ' : 'MAJ';
        num = ninth !== 14 ? '7' : thirteenth === 21 ? '13' : eleventh === 17 ? '11' : '9';
        if (eleventh === 17 && Number(num) < 11) add.push('11');
        if (thirteenth === 21 && Number(num) < 13) add.push('13');
    } else {
        if (thirteenth === 21) num = ninth === 14 ? '6/9' : '6'; else if (ninth === 14) add.push('9');
        if (eleventh === 17) add.push('11');
        if (third === 4 && fifth === 8) q = 'AUG'; else if (third === 4 && !num && add.length === 0) q = 'MAJ';
    }
    if (add.length > 0) more = ' ADD' + add.join(' ');
    more = sus + more;
    if (third < 0 && !sus) {
        if (b.on === 0b10 && fifth === 7) num = '5'; else if (b.on) more += ' NO3';
    }
    if (fifth === 6 && q !== 'DIM') more += '-5';
    if (fifth === 8 && q !== 'AUG') more += '+5';
    if (ninth === 13) more += '-9'; else if (ninth === 15) more += '+9';
    if (eleventh === 16) more += '-11'; else if (eleventh === 18) more += '+11';
    if (thirteenth === 20) more += '-13';
    const low = b.bass ? root : notes[0];
    return `${pc(root)} ${q}${num}${more}`.replace(/ +/g, ' ').trim() + (pc(low) === pc(root) ? '' : '/' + pc(low));
}

/* ── the chord played last ───────────────────────────────────────────────── */

/* What a switch names, and how a held switch knows that it was played with. */
const last = { slot: new Array(TRACK_COUNT).fill(0) as number[], plays: 0 };
export function buildPlayed(t: number, slot: number): void { last.slot[t] = slot; last.plays++; }
export function buildLastSlot(t: number): number { return last.slot[t]; }
export function buildPlays(): number { return last.plays; }

/* ── saving ──────────────────────────────────────────────────────────────── */

/** `[switches, turns, open, bass, set 1-4]` for each track. */
export function buildSnapshot(): number[][] {
    return builds.map((b) => [b.on, b.inv, b.open ? 1 : 0, b.bass ? 1 : 0, ...b.sets]);
}

const bits = (v: unknown, fallback: number): number =>
    typeof v === 'number' && v >= 0 && v < 256 ? v & 0xFF : fallback;
/* A file may say more than one of 3rd, sus2 and sus4: the lowest stays. */
const single = (on: number): number => { const g = on & THIRDS; return on & ~THIRDS | g & -g; };

export function restoreBuild(o: unknown): void {
    builds = Array.from({ length: TRACK_COUNT }, fresh);
    if (!Array.isArray(o)) return;
    for (let t = 0; t < TRACK_COUNT; t++) {
        const v: unknown = o[t];
        if (!Array.isArray(v)) continue;
        setBuild(t, { on: single(bits(v[0], SETS[0])), inv: bits(v[1], 0), open: v[2] === 1, bass: v[3] === 1,
            sets: SETS.map((d, i) => single(bits(v[4 + i], d))) });
    }
}

export function resetBuild(): void { restoreBuild(null); last.slot.fill(0); }
