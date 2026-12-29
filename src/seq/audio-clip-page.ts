/* audio-clip-page.ts — the knobs on an AUDIO track's waveform view (R5).
 *
 * Two pages (X9), the jog turning from PLAY to SETUP before it moves on to
 * the next slot. PLAY is what a step can lock or you play with: 1 GAIN,
 * 2 PITCH (tape), 3 REVERSE, 4 START and 5 LENGTH of the region it plays.
 * SETUP is set once a clip: 1 MODE (LOOP / ONE-SHOT / STEPS / HITS), 2 WARP
 * (OFF = tape; BEATS and TEXTURE keep the pitch at any tempo), 3 GRAIN
 * (TEXTURE only; Shift: FLUX), 4 SENS (HITS: how quiet a hit may be, X17).
 * While a step is held, PLAY shows. Below, knobs go by their LOGICAL index
 * (KNOB_NAMES); `logical` maps a physical knob on the page to it. START / LENGTH are the region
 * (audio-clip-state.ts): the clip's loop window, or a STEPS clip's slices.
 * Shift + turn: PITCH in cents, START / LENGTH in whole bars.
 *
 * With steps held, GAIN, PITCH and REVERSE lock those steps instead
 * (audio-locks.ts, R5 H).
 *
 * Each turn is one undo step per touch (`aclip` / `loop`, both engine edits).
 * The settings themselves live in audio-clip-state.ts. */

import { appState, VIEW_CHAIN } from '../app/state.js';
import { CHAIN_SLOTS } from '../chain/config.js';
import { trackIsAudio } from '../track/track-type.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { audioWave } from './audio-track.js';
import { audioClipMode, audioClipSettings, audioRegionLen, audioRegionStart, audioSetField, audioSetRegion, audioWriteField,
         MODES, resetAudioClipState } from './audio-clip-state.js';
import { audioLockClear, audioLockKnob, audioLockRecRelease, audioLockRecValue, audioLockTurn, audioLockValue } from './audio-locks.js';
import { deleteActive, markDeleteActed } from './edit-ops.js';
import { seqState } from './state.js';
import { anyStepHeld } from './step-edit.js';

export { audioClipSettings, audioClipStatus, audioRegionLen, audioRegionStart, audioSetField, audioSetRegion } from './audio-clip-state.js';
export type { AudioClipSettings } from './audio-clip-state.js';

export const KNOB_NAMES = ['GAIN', 'PITCH', 'REVERSE', 'MODE', 'START', 'LENGTH', 'WARP', 'GRAIN', 'SENS'];
const PAGES = [[0, 1, 2, 4, 5], [3, 6, 7, 8]];   // PLAY, SETUP: logical knobs
const PAGE_NAMES = ['PLAY', 'SETUP'];
const SENS = 8, SENS_MIN = 1, SENS_MAX = 9;
const WARP_MODES = ['OFF', 'BEATS', 'TEXTURE'];
const TEXTURE = 2, GRAIN_MIN = 10, GRAIN_MAX = 200;   // GRAIN in ms
const GAIN_MIN = -48;
const GAIN_MAX = 24;
const CENTS_MAX = 2400;
const STEPS_PER_BAR = 16;
const SHOW_MS = 1200;

let fluxShown = false;   // GRAIN's last turn was Shift: FLUX
let page = 0;
let shown = { knob: -1, until: 0 };
const touched = new Set<number>();
/* Physical knob → the logical knob it was touched as: a held step (PLAY) or
 * the jog can change the page before the release, which must end what the
 * touch began. */
const touchedAs = new Map<number, number>();

/** The knobs are this page's: an audio track's synth slot, in the chain view. */
export function audioClipPageActive(): boolean {
    if (seqState.sessionMode || appState.currentView !== VIEW_CHAIN) return false;
    const t = appState.activeTrack.index;
    return trackIsAudio(t) && CHAIN_SLOTS[appState.trackChainIndex[t]]?.componentKey === 'synth';
}

/** The page on screen: PLAY while a step is held. */
export function audioClipPage(): number { return anyStepHeld() ? 0 : page; }
export function audioPageName(): string { return PAGE_NAMES[audioClipPage()]; }

/** Physical knob `k` on the page shown, as a logical knob; -1 for none. */
function logical(k: number): number { return PAGES[audioClipPage()][k] ?? -1; }

/** The jog on the page: PLAY → SETUP, SETUP → PLAY. False when it moves on
 *  to the next slot instead (or the page is not on screen). */
export function audioClipJog(dir: number): boolean {
    if (!audioClipPageActive() || anyStepHeld()) return false;
    if ((dir > 0 && page === 0) || (dir < 0 && page === 1)) { page = dir > 0 ? 1 : 0; return true; }
    return false;
}

/** Arriving on the page from the next slot lands on its last page. */
export function audioClipLand(fromRight: boolean): void { page = fromRight ? 1 : 0; }

const signed = (n: number, s: string): string => (n > 0 ? '+' : '') + s;

/** Steps as bars.beats.sixteenths: a position from 1.1.1, a length from 0.0.0. */
function bbs(steps: number, from: number): string {
    return (Math.floor(steps / 16) + from) + '.' + (Math.floor((steps % 16) / 4) + from) + '.' + (steps % 4 + from);
}

export function knobValue(k: number): string {
    let clip = audioClipSettings();
    const lock = audioLockKnob(k) ? audioLockRecValue(k) ?? audioLockValue(k) : null;   // a held step's (or a recording touch's) value
    if (lock !== null) clip = k === 0 ? { ...clip, gain: lock } : k === 1 ? { ...clip, cents: lock } : { ...clip, reverse: lock === 1 };
    switch (k) {
        case 0: return clip.gain <= GAIN_MIN ? '-24.0 DB' : signed(clip.gain, (clip.gain / 2).toFixed(1)) + ' DB';
        case 1: return clip.cents % 100 === 0
            ? signed(clip.cents, String(clip.cents / 100)) + ' ST'
            : signed(clip.cents, (clip.cents / 100).toFixed(2)) + ' ST';
        case 2: return clip.reverse ? 'ON' : 'OFF';
        case 3: return MODES[audioClipMode()];
        case 4: return bbs(audioRegionStart(), 1);
        case 5: return bbs(audioRegionLen(), 0);
        case 6: return WARP_MODES[clip.warp] ?? 'OFF';
        case 7: return fluxShown ? clip.flux + '%' : clip.grain + ' MS';
        case SENS: return String(clip.sens);
        default: return '';
    }
}

/** What the header shows while a knob is touched or just turned, else null. */
export function audioClipReadout(nowMs = Date.now()): string | null {
    const k = touched.size ? Math.min(...touched) : nowMs < shown.until ? shown.knob : -1;
    if (k === 7 && audioClipSettings().warp !== TEXTURE) return null;
    const name = k === 7 && fluxShown ? 'FLUX' : KNOB_NAMES[k];
    return k >= 0 && k < KNOB_NAMES.length ? name + ' ' + knobValue(k) : null;
}

/** The selected clip's take length in steps, or -1 when it has none. */
export function audioTakeSteps(t: number): number {
    const st = seqState.session[t];
    if (!st || (st.exist & (1 << st.selected)) === 0) return -1;
    const w = audioWave(t, st.selected);
    return w ? (w.steps || seqState.loopStart + seqState.lenSteps) : -1;
}

/** A knob touch on the page; false when the page is not on screen. */
export function audioClipTouch(knob: number, on: boolean, nowMs = Date.now()): boolean {
    const k = on ? logical(knob) : touchedAs.get(knob) ?? logical(knob);
    if (!on) {
        touchedAs.delete(knob);
        const was = touched.delete(k);
        audioLockRecRelease(k);
        endEdit('aclip:' + appState.activeTrack.index + ':' + k);
        if (was) shown = { knob: k, until: nowMs + SHOW_MS };
        return was || audioClipPageActive();
    }
    if (!audioClipPageActive()) return false;
    touchedAs.set(knob, k);
    /* Delete + a knob is the knob's gesture, never the clip's delete. */
    if (deleteActive()) {
        if (k >= 0 && k < 3) audioLockClear(appState.activeTrack.index, k);
        markDeleteActed();
        return true;
    }
    if (k >= 0 && (k !== 7 || audioClipSettings().warp === TEXTURE)) touched.add(k);
    return true;
}

/** A knob turn on the page; false when the page is not on screen. */
export function audioClipTurn(knob: number, delta: number, shift: boolean, nowMs = Date.now()): boolean {
    if (!audioClipPageActive()) return false;
    const k = logical(knob);
    const t = appState.activeTrack.index;
    const takeSteps = audioTakeSteps(t);
    if (k < 0 || takeSteps <= 0 || delta === 0) return true;
    const clip = audioClipSettings();
    if (k === 7 && clip.warp !== TEXTURE) return true;
    if (audioLockKnob(k)) {
        audioLockTurn(t, k, delta, clip);
        shown = { knob: k, until: nowMs + SHOW_MS };
        return true;
    }
    beginEdit({ key: 'aclip:' + t + ':' + k, verb: KNOB_NAMES[k], target: 'T' + (t + 1),
                close: CLOSE.TOUCH_RELEASE, seq: true });
    if (k === 0) {
        const g = Math.max(GAIN_MIN, Math.min(GAIN_MAX, clip.gain + delta));
        if (g !== clip.gain) audioWriteField(t, 0, g, { ...clip, gain: g }, nowMs);
    } else if (k === 1) {
        audioSetField(t, 1, Math.max(-CENTS_MAX, Math.min(CENTS_MAX, clip.cents + delta * (shift ? 1 : 100))), nowMs);
    } else if (k === 2) {
        audioSetField(t, 2, delta > 0 ? 1 : 0, nowMs);
    } else if (k === 3) {
        audioSetField(t, 3, Math.max(0, Math.min(MODES.length - 1, audioClipMode() + Math.sign(delta))), nowMs);
    } else if (k === 7) {
        fluxShown = shift;
        const f = shift ? Math.max(0, Math.min(100, clip.flux + delta))
                        : Math.max(GRAIN_MIN, Math.min(GRAIN_MAX, clip.grain + delta * (clip.grain < 50 ? 1 : 5)));
        if (f !== (shift ? clip.flux : clip.grain)) audioWriteField(t, shift ? 7 : 6, f, shift ? { ...clip, flux: f } : { ...clip, grain: f }, nowMs);
    } else if (k === SENS) {
        const v = Math.max(SENS_MIN, Math.min(SENS_MAX, clip.sens + Math.sign(delta)));
        if (v !== clip.sens) audioWriteField(t, 10, v, { ...clip, sens: v }, nowMs);
    } else if (k === 6) {
        const w = Math.max(0, Math.min(WARP_MODES.length - 1, clip.warp + Math.sign(delta)));
        if (w !== clip.warp) audioWriteField(t, 5, w, { ...clip, warp: w }, nowMs);
    } else {
        const step = shift ? STEPS_PER_BAR : 1;
        const was0 = audioRegionStart(), len = audioRegionLen();
        const start = k === 4 ? Math.max(0, Math.min(takeSteps - 1, was0 + delta * step)) : was0;
        audioSetRegion(t, start, k === 5 ? len + delta * step : len, takeSteps, nowMs);
    }
    shown = { knob: k, until: nowMs + SHOW_MS };
    return true;
}

export function resetAudioClipPage(): void {
    resetAudioClipState();
    fluxShown = false;
    page = 0;
    shown = { knob: -1, until: 0 };
    touched.clear();
    touchedAs.clear();
}
