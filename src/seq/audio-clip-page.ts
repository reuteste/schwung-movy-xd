/* audio-clip-page.ts — the knobs on an AUDIO track's waveform view (R5): two
 * pages of eight, the same ones in every mode (audio-knobs.ts).
 *
 * Like a synth's, the pages are opened with a click on the place AUDIO; then
 * the jog turns PLAY and SHAPE. In the chain it moves along the places, with
 * the last page's knobs under the wave. START / LEN are the region
 * (audio-clip-state.ts): a LOOP clip's loop, or what a SLICE clip cuts and a
 * KEYS clip's keys play.
 * Shift + turn: PITCH in cents, START / LEN in whole bars, GRAIN is FLUX.
 *
 * With steps held, or while Rec rolls, the knobs a step can have of its own lock
 * those steps instead (audio-locks.ts, R5 H).
 *
 * A knob whose part is off switches it on: GRAIN turns WARP to TEXTURE, the
 * filter's knobs turn TYPE to LP, wide open, so that nothing jumps.
 *
 * Each turn is one undo step per touch (`aclip` / `loop`, both engine edits).
 * The settings themselves live in audio-clip-state.ts. */

import { appState, VIEW_CHAIN, VIEW_KNOBS } from '../app/state.js';
import { CHAIN_SLOTS } from '../chain/config.js';
import { trackIsAudio } from '../track/track-type.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { audioWave } from './audio-track.js';
import { audioClipMode, audioClipSettings, audioRegionLen, audioRegionStart, audioRegionWant, audioSetField, audioSetRegion, audioSetSlices, audioSlices,
         audioWriteField, resetAudioClipState, SIZES_MS, type AudioClipSettings } from './audio-clip-state.js';
import { CUTOFF, DECAY, ENV, GAIN, GRAIN, idle, LEN, needsFilter, PAGE_NAMES, PAGES, PITCH, RATE, rateFields, rateOf, RATES, RESO, RTIM, RTIMS,
         RTRG, rtrgFields, rtrgOf, RTRGS, SIZE, SLICES, START, TYPE, WARP } from './audio-knobs.js';
import { audioLockClear, audioLockKnob, audioLockRecRelease, audioLockTurn } from './audio-locks.js';
import { deleteActive, markDeleteActed } from './edit-ops.js';
import { seqState } from './state.js';

export { audioClipSettings, audioClipStatus, audioRegionLen, audioRegionStart, audioSetField, audioSetRegion } from './audio-clip-state.js';
export type { AudioClipSettings } from './audio-clip-state.js';

/* Written out, for the undo toast; the cells have shorter ones (audio-cells.ts). */
const VERBS: Record<number, string> = { [GAIN]: 'GAIN', [PITCH]: 'PITCH', [RATE]: 'RATE', [START]: 'START', [LEN]: 'LENGTH', [WARP]: 'WARP',
    [GRAIN]: 'GRAIN', [SLICES]: 'SLICES', [SIZE]: 'SIZE', [TYPE]: 'FILTER', [CUTOFF]: 'CUTOFF', [RESO]: 'RESO', [ENV]: 'ENV', [DECAY]: 'DECAY',
    [RTRG]: 'RETRIG', [RTIM]: 'RETRIG TIME' };
const FILTER_TYPES = 4;   // OFF, LP, BP, HP
const WARPS = 3;          // OFF, BEATS, TEXTURE
export const TEXTURE = 2;
const SENS_MAX = 9;
const GRAIN_MIN = 10, GRAIN_MAX = 200;   // GRAIN in ms
const OPEN = 127;                        // CUTOFF with nothing taken away
const GAIN_MIN = -48;
const GAIN_MAX = 24;
const CENTS_MAX = 2400;
const STEPS_PER_BAR = 16;
const SHOW_MS = 1200;

let fluxShown = false;   // GRAIN's last turn was Shift: FLUX
let page = 0;
let shown = { knob: -1, until: 0 };
const touched = new Set<number>();
/* Physical knob → the knob it was touched as: the jog can change the page
 * before the release, which must end what the touch began. */
const touchedAs = new Map<number, number>();

/** The knobs are this page's: an audio track's synth slot, in the chain or opened. */
export function audioClipPageActive(): boolean {
    if (seqState.sessionMode || (appState.currentView !== VIEW_CHAIN && appState.currentView !== VIEW_KNOBS)) return false;
    const t = appState.activeTrack.index;
    return trackIsAudio(t) && CHAIN_SLOTS[appState.trackChainIndex[t]]?.componentKey === 'synth';
}

/** Opened: the jog turns the pages. */
export function audioPagesOpen(): boolean { return appState.currentView === VIEW_KNOBS && audioClipPageActive(); }

/** The page on screen. */
export function audioClipPage(): number { return page; }
export function audioPageName(): string { return PAGE_NAMES[page]; }
export const AUDIO_PAGES = PAGES.length;

/** The jog on the opened pages; it stops at both ends. */
export function audioClipJog(dir: number): void {
    page = Math.max(0, Math.min(PAGES.length - 1, page + Math.sign(dir)));
}

/** The page's knobs from left to right. */
export function audioPageKnobs(): number[] { return PAGES[page]; }
/** GRAIN was last turned with Shift: it shows FLUX. */
export function audioFluxShown(): boolean { return fluxShown; }

/** Knob `k` is touched, or was just turned with none touched. */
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
    const k = on ? PAGES[page][knob] ?? -1 : touchedAs.get(knob) ?? PAGES[page][knob] ?? -1;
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
    if (k >= 0 && !idle(k, audioClipMode())) touched.add(k);
    return true;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Write what a turn changed: [field, value] each, `next` the settings after it. */
function write(t: number, fields: [number, number][], next: Partial<AudioClipSettings>, nowMs: number): void {
    const after = { ...audioClipSettings(), ...next };
    for (const [f, v] of fields) audioWriteField(t, f, v, after, nowMs);
}

/** Switch on what knob `k` is a part of. */
function wake(t: number, k: number, nowMs: number): void {
    const clip = audioClipSettings();
    if (k === GRAIN && clip.warp !== TEXTURE) write(t, [[5, TEXTURE]], { warp: TEXTURE }, nowMs);
    else if (needsFilter(k) && clip.fType === 0) write(t, [[13, OPEN], [12, 1]], { fType: 1, cutoff: OPEN }, nowMs);
}

/** A number that ends where it ends: field `f`, setting `key`. */
function number(t: number, f: number, key: 'gain' | 'size' | 'warp' | 'fType' | 'cutoff' | 'reso' | 'env' | 'decay' | 'flux' | 'grain' | 'rtim',
                d: number, lo: number, hi: number, nowMs: number): void {
    const v = clamp(audioClipSettings()[key] + d, lo, hi);
    if (v !== audioClipSettings()[key]) write(t, [[f, v]], { [key]: v }, nowMs);
}

function turnClip(t: number, k: number, delta: number, shift: boolean, takeSteps: number, nowMs: number): void {
    const clip = audioClipSettings(), one = Math.sign(delta);
    switch (k) {
        case GAIN: number(t, 0, 'gain', delta, GAIN_MIN, GAIN_MAX, nowMs); break;
        case PITCH: audioSetField(t, 1, clamp(clip.cents + delta * (shift ? 1 : 100), -CENTS_MAX, CENTS_MAX), nowMs); break;
        case RATE: {
            const now = rateFields(clamp(rateOf(clip) + one, 0, RATES.length - 1));
            const fields: [number, number][] = [];
            if (now.reverse !== clip.reverse) fields.push([2, +now.reverse]);
            if (now.rate !== clip.rate) fields.push([18, now.rate]);
            write(t, fields, now, nowMs);
            break;
        }
        case RTRG: {
            const now = rtrgFields(clamp(rtrgOf(clip) + one, 0, RTRGS.length - 1));
            const fields: [number, number][] = [];
            if (now.looped !== clip.looped) fields.push([17, +now.looped]);
            if (now.rtrg !== clip.rtrg) fields.push([19, now.rtrg]);
            write(t, fields, now, nowMs);
            break;
        }
        case RTIM: number(t, 20, 'rtim', one, 0, RTIMS.length - 1, nowMs); break;
        case SLICES: audioSetSlices(t, clamp(audioSlices() + one, 0, SENS_MAX), nowMs); break;
        /* Left is shorter: the list runs from long to short. */
        case SIZE: number(t, 11, 'size', -one, 0, SIZES_MS.length - 1, nowMs); break;
        case WARP: number(t, 5, 'warp', one, 0, WARPS - 1, nowMs); break;
        case GRAIN:
            fluxShown = shift;
            if (shift) number(t, 7, 'flux', delta, 0, 100, nowMs);
            else number(t, 6, 'grain', delta * (clip.grain < 50 ? 1 : 5), GRAIN_MIN, GRAIN_MAX, nowMs);
            break;
        case TYPE: number(t, 12, 'fType', one, 0, FILTER_TYPES - 1, nowMs); break;
        case CUTOFF: number(t, 13, 'cutoff', delta, 0, OPEN, nowMs); break;
        case RESO: number(t, 14, 'reso', delta, 0, 100, nowMs); break;
        case ENV: number(t, 15, 'env', delta, -100, 100, nowMs); break;
        case DECAY: number(t, 16, 'decay', delta, 0, 100, nowMs); break;
        default: {
            const step = delta * (shift ? STEPS_PER_BAR : 1), was = audioRegionStart();
            if (k === START) audioSetRegion(t, clamp(was + step, 0, takeSteps - 1), audioRegionWant(t), takeSteps, nowMs, false, true);
            else audioSetRegion(t, was, audioRegionLen() + step, takeSteps, nowMs);
        }
    }
}

/** A knob turn on the page; false when the page is not on screen. */
export function audioClipTurn(knob: number, delta: number, shift: boolean, nowMs = Date.now()): boolean {
    if (!audioClipPageActive()) return false;
    const k = PAGES[page][knob] ?? -1, t = appState.activeTrack.index, takeSteps = audioTakeSteps(t);
    if (k < 0 || takeSteps <= 0 || delta === 0 || idle(k, audioClipMode())) return true;
    /* The filter is off, so it is as open as it gets. */
    if (k === CUTOFF && delta > 0 && audioClipSettings().fType === 0) return true;
    const locks = audioLockKnob(k);
    /* A lock's undo step is its own; what it switches on belongs to it. */
    if (!locks) beginEdit({ key: 'aclip:' + t + ':' + k, verb: VERBS[k], target: 'T' + (t + 1), close: CLOSE.TOUCH_RELEASE, seq: true });
    if (locks) audioLockTurn(t, k, delta, shift, () => wake(t, k, nowMs));
    else { wake(t, k, nowMs); turnClip(t, k, delta, shift, takeSteps, nowMs); }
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
