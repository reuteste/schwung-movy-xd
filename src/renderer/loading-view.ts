/* The screen while movy is not yet live, and the one when it cannot become
 * live.
 *
 * Still on purpose: anything animated here competes for tick budget with the
 * engine boot it is waiting on. The wordmark is a fixed picture and the cells
 * under it fill only when a module really arrived, on the repaint its words
 * already ask for. The failure case is plain for a different reason — it has to be read and
 * acted on, so it says what broke and what the one button does. */

import { fontPrint, fontWidth } from '../font/index.js';
import { centreText, drawHints, roundFill } from './kit.js';
import { W } from './layout.js';

/** set-settle.ts's SettleStage, restated so the renderer imports no state. */
export type SettleView = { step: string; loaded: number; total: number };

/** What the splash is waiting on. Separated from the drawing so the wording is
 *  testable without pixels — and because "loaded" and "playable" are different
 *  things the user is entitled to see the difference between: the Set's state
 *  lands in one blocking write, but its modules arrive one per audio callback
 *  after it. */
export function loadingStage(phase: string, settle: SettleView | null, migrating = ''): string {
    if (phase === 'booting') return 'STARTING ENGINE';
    /* The first start's migration from Move, before any Set can open. */
    if (migrating) return 'MIGRATING SETS ' + migrating;
    if (phase !== 'settling' || !settle) return 'LOADING SET';
    if (settle.step === 'modules') {
        /* A count only once there is one to show: the first status after the
         * open can still read the previous Set's zero. */
        return settle.total > 0 ? 'LOADING MODULES ' + settle.loaded + '/' + settle.total : 'LOADING MODULES';
    }
    /* The saved patches, banks and SoundFonts, applied once the modules exist. */
    return settle.step === 'sounds' ? 'LOADING SOUNDS' : 'PREPARING SET';
}

/** The failure screen's three lines: what happened, why, and what to do.
 *
 *  Separated from the drawing for the same reason as `loadingStage` — and
 *  because WHICH ACTION IS OFFERED is a correctness question, not a wording
 *  one. The only recovery movy has is to blank the set, and that answers
 *  exactly one failure: this set's own file will not parse. Offered against an
 *  engine that never started it is worse than useless — the set is fine, the
 *  engine is not, and a jog click the user reads as "get me out of here"
 *  overwrites their sequencer state with nothing.
 *
 *  An empty string means the line is not drawn.
 */
export function failureLines(reason: string, scope: string): [string, string, string] {
    if (scope === 'engine') {
        /* No "cannot load this set": the set is not what failed, and a user who
         * is told it is will go looking for the damage in the wrong place. Both
         * engine failures are a broken install, which a restart does not fix. */
        return [reason, 'REINSTALL MOVY XD', ''];
    }
    /* Naming the button rather than "press to continue": this wipes the Set's
     * sequencer state, and a user who did not mean to should be able to tell
     * from the screen alone. */
    return ['CANNOT LOAD THIS SET', reason, 'JOG CLICK = START EMPTY'];
}

/* A wait shorter than this is a blank screen, without words. On the device
 * movy-sa went STARTING ENGINE -> PREPARING SET -> its first page in ~50 ms,
 * one frame each, and the user saw the screen "blink weirdly". Blank, not
 * untouched: a Set switch must still cover the previous Set's page at once
 * (app-loop "a session phase change repaints"). A real wait (a Set with
 * modules to load) still gets its words, just later. */
export const SPLASH_DELAY_MS = 250;

let waitingSince = 0;
let splashShown = false;

/** How long movy has been waiting to go live, 0 once it is; `now` in ms. */
export function loadingWaitMs(ready: boolean, now: number): number {
    if (ready) { waitingSince = 0; splashShown = false; return 0; }
    if (waitingSince === 0) waitingSince = now;
    return now - waitingSince;
}

/** True once, on the tick the held-back splash becomes due — the repaint
 *  that draws it, since nothing else marks the screen dirty mid-wait. */
export function splashDue(waited: number): boolean {
    if (splashShown || waited < SPLASH_DELAY_MS) return false;
    splashShown = true;
    return true;
}

/* MOVY in pads, one block a pad and a gap, then XD knocked out of a filled tag. */
const PAD = 3, PITCH = 4, MARK_X = 10, MARK_Y = 13;
const MARK = [
    '#...# .##. #...# #...#',
    '##.## #..# #...# .#.#.',
    '#.#.# #..# #...# ..#..',
    '#...# #..# .#.#. ..#..',
    '#...# .##. ..#.. ..#..',
];
const TAG = ['#.#.##.', '#.#.#.#', '.#..#.#', '#.#.#.#', '#.#.##.'];
const TAG_X = MARK_X + MARK[0].length * PITCH + 1, TAG_DOT = 2, TAG_PAD = 3;
const TAG_W = TAG[0].length * TAG_DOT + 2 * TAG_PAD, TAG_H = MARK.length * PITCH - 1;

function drawCells(rows: string[], x: number, y: number, pitch: number, size: number, on: number): void {
    for (let r = 0; r < rows.length; r++) {
        for (let c = 0; c < rows[r].length; c++) {
            if (rows[r][c] === '#') fill_rect(x + c * pitch, y + r * pitch, size, size, on);
        }
    }
}

function drawWordmark(): void {
    drawCells(MARK, MARK_X, MARK_Y, PITCH, PAD, 1);
    roundFill(TAG_X, MARK_Y, TAG_W, TAG_H, 1);
    drawCells(TAG, TAG_X + TAG_PAD, MARK_Y + ((TAG_H - TAG.length * TAG_DOT) >> 1), TAG_DOT, TAG_DOT, 0);
}

const CELLS_Y = 43, CELL_H = 5, WORDS_Y = 53, SPAN = TAG_X + TAG_W - MARK_X;
/* Past this many a cell is too thin to be one: a single bar instead. */
const MAX_CELLS = 18;

/** The words, and with a count (`... 3/8`) one cell for each thing counted. */
function drawStage(stage: string): void {
    const m = /^(.*) (\d+)\/(\d+)$/.exec(stage);
    if (!m) { centreText(WORDS_Y, stage); return; }
    const count = m[2] + '/' + m[3];
    fontPrint(MARK_X, WORDS_Y, m[1], 1);
    fontPrint(MARK_X + SPAN - fontWidth(count), WORDS_Y, count, 1);
    const total = Number(m[3]), done = Math.min(total, Number(m[2]));
    if (total < 1) return;
    if (total > MAX_CELLS) {
        roundFill(MARK_X, CELLS_Y, SPAN, CELL_H, 1);
        const x = MARK_X + 1 + Math.round((SPAN - 2) * done / total);
        fill_rect(x, CELLS_Y + 1, MARK_X + SPAN - 1 - x, CELL_H - 2, 0);
        return;
    }
    const edge = (i: number): number => MARK_X + Math.floor(i * (SPAN + 1) / total);
    for (let i = 0; i < total; i++) {
        const x = edge(i), w = edge(i + 1) - x - 1;
        roundFill(x, CELLS_Y, w, CELL_H, 1);
        if (i >= done) fill_rect(x + 1, CELLS_Y + 1, w - 2, CELL_H - 2, 0);
    }
}

/** Returns whether any words were drawn. */
export function renderLoadingView(
    phase: string, error: string, settle: SettleView | null = null, failScope = 'set',
    waitedMs = Infinity, migrating = '',
): boolean {
    clear_screen();
    /* A failure is never held back: it is waiting on the user. */
    if (phase !== 'failed' && waitedMs < SPLASH_DELAY_MS) return false;
    if (phase === 'failed') {
        const lines = failureLines(error, failScope);
        /* Two lines sit where three would leave a gap at the bottom, so the
         * block stays vertically centred whichever failure this is. */
        const ys = lines[2] === '' ? [22, 36, 0] : [18, 30, 46];
        centreText(ys[0], lines[0]);
        centreText(ys[1], lines[1]);
        /* `KEY = VERB`, the one button there is. */
        const [key, verb] = lines[2].split(' = ');
        if (verb) drawHints([[key, verb]], ys[2] - 1);
        return true;
    }
    drawWordmark();
    drawStage(loadingStage(phase, settle, migrating));
    return true;
}
