/* audio-clip-page.ts — the knobs on an AUDIO track's waveform view (R5).
 *
 * Three pages (X9). Like a synth's, they are opened with a click on the place
 * AUDIO; then the jog turns PLAY, SETUP, SHAPE and stops at both ends. In the
 * chain it moves along the places, with the last page's knobs under the wave.
 * PLAY is what a step can lock or you play with:
 * 1 GAIN, 2 PITCH (tape), 3 REVERSE, 4 START and 5 LENGTH of the region it
 * plays, 6 LOOP: a slice or key goes round for as long as its note or pad is
 * held (not in the mode LOOP, where the whole region does).
 * SETUP is set once a clip: 1 MODE (LOOP / ONE-SHOT / STEPS / HITS), 2 WARP
 * (OFF = tape; BEATS and TEXTURE keep the pitch at any tempo), 3 GRAIN
 * (TEXTURE only; Shift: FLUX), 4 SENS (HITS: how quiet a hit may be, X17).
 * SHAPE: 1 SIZE (how long a hit sounds at most, FULL down to 1 ms; not in
 * LOOP), then the filter: 2 TYPE (OFF / LP / BP / HP), 3 CUTOFF, 4 RESO,
 * 5 ENV (how far the loudness opens it, or closes it), 6 DECAY.
 * While a step is held, PLAY shows, or SHAPE if that was up; the jog changes
 * between these two. Below, knobs go by their LOGICAL index
 * (KNOB_NAMES); `logical` maps a physical knob on the page to it. START / LENGTH are the region
 * (audio-clip-state.ts): the clip's loop window, or a STEPS clip's slices.
 * Shift + turn: PITCH in cents, START / LENGTH in whole bars.
 *
 * With steps held, GAIN, PITCH, REVERSE, LOOP, SIZE and CUTOFF lock those steps instead
 * (audio-locks.ts, R5 H).
 *
 * Each turn is one undo step per touch (`aclip` / `loop`, both engine edits).
 * The settings themselves live in audio-clip-state.ts. */

import { appState, VIEW_CHAIN, VIEW_KNOBS } from '../app/state.js';
import { CHAIN_SLOTS } from '../chain/config.js';
import { trackIsAudio } from '../track/track-type.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { audioWave } from './audio-track.js';
import { audioClipMode, audioClipSettings, audioRegionLen, audioRegionStart, audioSetField, audioSetRegion, audioWriteField,
         MODES, resetAudioClipState, SIZES_MS, type AudioClipSettings } from './audio-clip-state.js';
import { audioLockClear, audioLockKnob, audioLockRecRelease, audioLockTurn, CUTOFF, LOOP, SIZE } from './audio-locks.js';
import { deleteActive, markDeleteActed } from './edit-ops.js';
import { seqState } from './state.js';
import { anyStepHeld } from './step-edit.js';

export { audioClipSettings, audioClipStatus, audioRegionLen, audioRegionStart, audioSetField, audioSetRegion } from './audio-clip-state.js';
export type { AudioClipSettings } from './audio-clip-state.js';

/* Written out, for the undo toast; the cells have shorter ones (audio-cells.ts). */
const KNOB_NAMES = ['GAIN', 'PITCH', 'REVERSE', 'MODE', 'START', 'LENGTH', 'WARP', 'GRAIN', 'SENS',
                    'SIZE', 'FILTER', 'CUTOFF', 'RESO', 'ENV', 'DECAY', 'LOOP'];
/* PLAY, SETUP, SHAPE: logical knobs. SIZE, CUTOFF and LOOP: audio-locks.ts. */
const PAGES = [[0, 1, 2, 4, 5, LOOP], [3, 6, 7, 8], [SIZE, 10, CUTOFF, 12, 13, 14]];
const PAGE_NAMES = ['PLAY', 'SETUP', 'SHAPE'];
const SETUP = 1, SHAPE = 2;
export const FILTER_TYPES = 4;   // OFF, LP, BP, HP
export const SENS = 8;
const SENS_MIN = 1, SENS_MAX = 9;
const WARPS = 3;   // OFF, BEATS, TEXTURE
export const TEXTURE = 2;
const GRAIN_MIN = 10, GRAIN_MAX = 200;   // GRAIN in ms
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

/** The knobs are this page's: an audio track's synth slot, in the chain or opened. */
export function audioClipPageActive(): boolean {
    if (seqState.sessionMode || (appState.currentView !== VIEW_CHAIN && appState.currentView !== VIEW_KNOBS)) return false;
    const t = appState.activeTrack.index;
    return trackIsAudio(t) && CHAIN_SLOTS[appState.trackChainIndex[t]]?.componentKey === 'synth';
}

/** Opened: the jog turns the pages. */
export function audioPagesOpen(): boolean { return appState.currentView === VIEW_KNOBS && audioClipPageActive(); }

/** The page on screen: one with locks while a step is held. */
export function audioClipPage(): number { return anyStepHeld() && page !== SHAPE ? 0 : page; }
export function audioPageName(): string { return PAGE_NAMES[audioClipPage()]; }

/** Physical knob `k` on the page shown, as a logical knob; -1 for none. */
function logical(k: number): number { return PAGES[audioClipPage()][k] ?? -1; }

/** The jog on the opened pages; SETUP has no locks, so a held step skips it. */
export function audioClipJog(dir: number): void {
    let to = audioClipPage() + Math.sign(dir);
    if (to === SETUP && anyStepHeld()) to += Math.sign(dir);
    if (to >= 0 && to < PAGES.length) page = to;
}
export const AUDIO_PAGES = PAGES.length;

/** The page's knobs from left to right, as logical ones. */
export function audioPageKnobs(): number[] { return PAGES[audioClipPage()]; }
/** GRAIN was last turned with Shift: it shows FLUX. */
export function audioFluxShown(): boolean { return fluxShown; }

/** Logical knob `k` is touched, or was just turned with none touched. */
export function audioKnobLit(k: number, nowMs: number): boolean {
    return touched.size ? touched.has(k) : nowMs < shown.until && shown.knob === k;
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
        if (k >= 0) audioLockClear(appState.activeTrack.index, k);
        markDeleteActed();
        return true;
    }
    if (k >= 0 && (k !== 7 || audioClipSettings().warp === TEXTURE)) touched.add(k);
    return true;
}

function writeClamped(t: number, f: number, key: 'size' | 'fType' | 'cutoff' | 'reso' | 'env' | 'decay', d: number,
                      lo: number, hi: number, clip: AudioClipSettings, nowMs: number): void {
    const v = Math.max(lo, Math.min(hi, clip[key] + d));
    if (v !== clip[key]) audioWriteField(t, f, v, { ...clip, [key]: v }, nowMs);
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
    if ((k === SIZE || k === LOOP) && audioClipMode() === 0) return true;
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
    } else if (k === SIZE) {
        /* Left is shorter: the list runs from long to short. */
        writeClamped(t, 11, 'size', -Math.sign(delta), 0, SIZES_MS.length - 1, clip, nowMs);
    } else if (k === 10) {
        writeClamped(t, 12, 'fType', Math.sign(delta), 0, FILTER_TYPES - 1, clip, nowMs);
    } else if (k === CUTOFF) {
        writeClamped(t, 13, 'cutoff', delta, 0, 127, clip, nowMs);
    } else if (k === 12) {
        writeClamped(t, 14, 'reso', delta, 0, 100, clip, nowMs);
    } else if (k === 13) {
        writeClamped(t, 15, 'env', delta, -100, 100, clip, nowMs);
    } else if (k === 14) {
        writeClamped(t, 16, 'decay', delta, 0, 100, clip, nowMs);
    } else if (k === LOOP) {
        const on = delta > 0;
        if (on !== clip.looped) audioWriteField(t, 17, +on, { ...clip, looped: on }, nowMs);
    } else if (k === SENS) {
        const v = Math.max(SENS_MIN, Math.min(SENS_MAX, clip.sens + Math.sign(delta)));
        if (v !== clip.sens) audioWriteField(t, 10, v, { ...clip, sens: v }, nowMs);
    } else if (k === 6) {
        const w = Math.max(0, Math.min(WARPS - 1, clip.warp + Math.sign(delta)));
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
