/* Record stems — the UI half (plans/2026-10-23-stems-freeze-export-wifi.md, F1).
 *
 * The engine does the work (movy-dsp stems.rs, stem_writer.rs): armed, a take
 * waits for the transport, starts on the next downbeat and stops on Stop or
 * on disarm; every track that made a sound becomes its own WAV. This file
 * reads what the status line says, raises the toasts, and arms / disarms
 * (Shift + Step 13, or STEMS on the Set page's second page). With the
 * transport stopped the same press EXPORTS the active clips instead: every
 * track's selected clip from the top, silent, two passes of the longest one,
 * and it stops by itself (movy-dsp `stemsx`). Arming is not a
 * Set edit: never saved with the Set, never undone. MASTER (a master.wav too)
 * is a machine preference, on unless turned off.
 *
 * Status (lib.rs): `stm=<phase>:<seconds>:<dropped>:<export %|->` — phase
 * `-` off, `a` arming, `w` waiting for the downbeat, `r` recording, `c`
 * saving — and
 * `stme=<seq>:<code>:<stems>:<dropped>`, the last event. */

import { paramSet } from '../host/param.js';
import { seqToast } from './render.js';
import { stemsArmPayload, stemTakeDir, type StemChannel } from './stems-arm.js';
import { readPrefStemsMaster, writePrefStemsMaster } from './prefs.js';
import { appState } from '../app/state.js';

export type StemsPhase = 'off' | 'arming' | 'armed' | 'rec' | 'saving';

const PHASES: Record<string, StemsPhase> = { '-': 'off', a: 'arming', w: 'armed', r: 'rec', c: 'saving' };
/* An arm the status has not answered yet: the cell and the shortcut treat it
 * as armed, so a second press disarms instead of arming twice. */
const PENDING_MS = 3000;

let phase: StemsPhase = 'off';
let secs = 0;
let drops = 0;
let shownDrops = 0;
let lastSeq = -1;
let pendingAt = 0;
let master: boolean | null = null;
/* The export's percent while one runs, else -1; shown in steps of 10, as a
 * freeze's is (each new toast text is a full repaint). */
let exportPct = -1;
/* An export from its press until the engine's closing event (done, a
 * refusal or nothing recorded): while true it owns the device (stems-modal.ts). */
let exportRun = false;

const MESSAGES: Record<string, (n: number, d: number) => string> = {
    done:  (n, d) => (d > 0 ? `STEMS SAVED: ${n}, ${d} BLOCKS LOST` : `STEMS SAVED: ${n} TRACK${n === 1 ? '' : 'S'}`),
    full:  (n) => `DISK FULL: ${n} STEMS SAVED`,
    empty: () => 'STEMS: NOTHING RECORDED',
    io:    () => 'STEMS: WRITE FAILED',
    space: () => 'STEMS: NOT ENOUGH SPACE',
    busy:  () => 'STEMS: STILL SAVING',
    noclip: () => 'STEMS: NO CLIP TO EXPORT',
    playing: () => 'STEMS: STOP FIRST',
};

export function stemsStatusField(key: string, val: string, nowMs = Date.now()): void {
    if (key === 'stm') {
        const [p, s, d, x] = val.split(':');
        const next = PHASES[p] ?? 'off';
        if (next !== 'off') pendingAt = 0;
        const pct = next === 'off' || x === undefined || x === '-' ? -1 : Math.floor((Number(x) || 0) / 10) * 10;
        /* An export's progress is the modal's, repainted when it moves. */
        if (exportRun && (pct !== exportPct || next !== phase || (Number(s) || 0) !== secs)) appState.dirty = true;
        if (pct < 0) {
            if (next === 'armed' && phase === 'arming') seqToast('STEMS ARMED: PLAY TO RECORD');
            if (next === 'rec' && phase !== 'rec') seqToast('RECORDING STEMS');
        }
        if (next === 'rec' && phase !== 'rec') shownDrops = 0;
        exportPct = pct;
        phase = next;
        secs = Number(s) || 0;
        drops = Number(d) || 0;
        /* Lost blocks are said while the take runs, not only at its end. */
        if (phase === 'rec' && drops > shownDrops) {
            seqToast(`STEMS: ${drops} BLOCKS LOST`);
            shownDrops = drops;
        }
    } else if (key === 'stme') {
        const [seqS, code, nS, dS] = val.split(':');
        const seq = Number(seqS);
        /* The first status after a boot reports an old event: say nothing. */
        if (lastSeq >= 0 && seq !== lastSeq) {
            const msg = MESSAGES[code];
            if (msg) seqToast(msg(Number(nS) || 0, Number(dS) || 0));
            pendingAt = 0;
            if (exportRun) { exportRun = false; appState.dirty = true; }
        }
        lastSeq = seq;
    }
    if (pendingAt > 0 && nowMs - pendingAt > PENDING_MS) pendingAt = 0;
    /* Never stranded: an export the engine is not running is over. */
    if (exportRun && phase === 'off' && pendingAt === 0) { exportRun = false; appState.dirty = true; }
}

/** What the engine says, with an unanswered arm counted as arming. */
export function stemsPhase(): StemsPhase {
    return phase === 'off' && pendingAt > 0 ? 'arming' : phase;
}

/** An export (not a live take) is running. */
export function stemsExporting(): boolean {
    return exportPct >= 0;
}

/** The export modal's view, or null when no export runs. */
export function stemsExportView(): { pct: number; secs: number; saving: boolean } | null {
    if (!exportRun) return null;
    return { pct: Math.max(0, exportPct), secs: phase === 'rec' ? secs : 0, saving: phase === 'saving' };
}

/** The STEMS cell: OFF, ARMED, REC m:ss, EXPORT n%, SAVING. */
export function stemsLabel(): string {
    const p = stemsPhase();
    if (exportPct >= 0 && p !== 'saving') return 'EXPORT ' + exportPct + '%';
    if (p === 'rec') return 'REC ' + Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
    return p === 'off' ? 'OFF' : p === 'saving' ? 'SAVING' : 'ARMED';
}

export function stemsMaster(): boolean {
    if (master === null) master = readPrefStemsMaster();
    return master;
}

export function setStemsMaster(on: boolean): void {
    if (on === stemsMaster()) return;
    master = on;
    writePrefStemsMaster(on);
}

/** Arm. `channels`: each track's (then each return's) name and colour. */
export function armStems(setName: string, channels: StemChannel[], nowMs = Date.now()): void {
    const p = stemsPhase();
    if (p === 'saving') { seqToast(MESSAGES.busy(0, 0)); return; }
    if (p !== 'off') return;
    paramSet('stems', stemsArmPayload(stemsMaster(), stemTakeDir(setName, new Date(nowMs)), setName, channels));
    pendingAt = nowMs;
}

/** Export the active clips (transport stopped). */
export function exportStems(setName: string, channels: StemChannel[], nowMs = Date.now()): void {
    const p = stemsPhase();
    if (p === 'saving') { seqToast(MESSAGES.busy(0, 0)); return; }
    if (p !== 'off') return;
    paramSet('stemsx', stemsArmPayload(stemsMaster(), stemTakeDir(setName, new Date(nowMs)), setName, channels));
    pendingAt = nowMs;
    exportRun = true;
    appState.dirty = true;
}

export function disarmStems(): void {
    const p = stemsPhase();
    if (p === 'off' || p === 'saving') return;
    paramSet('unstems', '');
    if (exportPct >= 0) seqToast('EXPORT STOPPED');
    else if (p !== 'rec') seqToast('STEMS OFF');
    pendingAt = 0;
}

export function resetStemsForTest(): void {
    phase = 'off'; secs = 0; drops = 0; shownDrops = 0; lastSeq = -1; pendingAt = 0; master = null; exportPct = -1;
    exportRun = false;
}
