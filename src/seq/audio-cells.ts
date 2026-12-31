/* audio-cells.ts — the knobs of an AUDIO track's page as the two rows under its
 * waveform show them (seq/audio-clip-page.ts): name and value of each, four a
 * row, as they lie under the screen. A knob without a job in this mode shows a
 * dash; while a step is held, its locks show, marked. */

import { audioClipMode, audioClipSettings, audioRegionLen, audioRegionStart, audioSlices, SIZES_MS } from './audio-clip-state.js';
import { audioLockKnob, audioLockRecValue, audioLockRest, audioLockValue } from './audio-locks.js';
import { audioFluxShown, audioKnobLit, audioPageKnobs } from './audio-clip-page.js';
import { anyStepHeld } from './step-edit.js';
import { CUTOFF, DECAY, ENV, GAIN, GRAIN, idle, LEN, PITCH, RATE, rateOf, RATES, RESO, RTIM, RTIMS, RTRG, rtrgOf, RTRGS, SIZE, SLICES, START, TYPE,
         WARP } from './audio-knobs.js';

export interface AudioCell { name: string; value: string; lit: boolean; lock: boolean }

const NAMES: Record<number, string> = { [GAIN]: 'GAIN', [PITCH]: 'PITCH', [RATE]: 'RATE', [START]: 'START', [LEN]: 'LEN', [WARP]: 'WARP', [GRAIN]: 'GRAIN',
    [SLICES]: 'SLICES', [SIZE]: 'SIZE', [TYPE]: 'TYPE', [CUTOFF]: 'CUT', [RESO]: 'RESO', [ENV]: 'ENV', [DECAY]: 'DEC', [RTRG]: 'RTRG', [RTIM]: 'RTIM' };
const WARP_WORDS = ['OFF', 'BEATS', 'TEXT'];
const TYPE_WORDS = ['OFF', 'LP', 'BP', 'HP'];
const NONE = '-';
const GAIN_MIN = -48;

const signed = (n: number, s: string): string => (n > 0 ? '+' : '') + s;

/** Steps as bars.beats.sixteenths: a position from 1.1.1, a length from 0.0.0. */
function bbs(steps: number, from: number): string {
    return (Math.floor(steps / 16) + from) + '.' + (Math.floor((steps % 16) / 4) + from) + '.' + (steps % 4 + from);
}

const semis = (cents: number): string => signed(cents, cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

/** CUTOFF in Hz (movy-dsp clip_filter.rs `cutoff_hz`). */
function hz(cutoff: number): string {
    const f = 20 * Math.pow(1000, cutoff / 127);
    return f < 1000 ? Math.round(f) + ' HZ' : (f / 1000).toFixed(f < 9950 ? 1 : 0) + ' K';
}

/** DECAY as a time (`decay_seconds`). */
function decayTime(d: number): string {
    const ms = 5 * Math.pow(400, d / 100);
    return ms < 999.5 ? Math.round(ms) + ' MS' : (ms / 1000).toFixed(1) + ' S';
}

const percent = (n: number): string => Math.round(n / 1.28) + '%';

/** Knob `k`'s value; `lock`: a step's, in the units of audio-locks.ts, or null. */
function valueOf(k: number, lock: number | null): string {
    const clip = audioClipSettings();
    switch (k) {
        case GAIN: { const g = lock ?? clip.gain; return g <= GAIN_MIN ? '-24.0' : signed(g, (g / 2).toFixed(1)); }
        case PITCH: return semis(lock ?? clip.cents);
        case RATE: return RATES[lock ?? rateOf(clip)] ?? NONE;
        /* A step's are a part of what it plays. */
        case START: return lock === null ? bbs(audioRegionStart(), 1) : percent(lock);
        case LEN: return lock === null ? bbs(audioRegionLen(), 0) : percent(lock + 1);
        case RTRG: return RTRGS[lock ?? rtrgOf(clip)] ?? NONE;
        case RTIM: return RTIMS[lock ?? clip.rtim] ?? NONE;
        case SLICES: { const s = audioSlices(); return s ? 'HITS ' + s : '16'; }
        case SIZE: { const ms = SIZES_MS[lock ?? clip.size] ?? 0; return ms === 0 ? 'FULL' : ms + ' MS'; }
        case WARP: return WARP_WORDS[clip.warp] ?? 'OFF';
        case GRAIN: return audioFluxShown() ? clip.flux + '%' : clip.grain + ' MS';
        case TYPE: return TYPE_WORDS[clip.fType] ?? 'OFF';
        case CUTOFF: return clip.fType === 0 ? 'OFF' : hz(lock ?? clip.cutoff);
        case RESO: return clip.reso + '%';
        case ENV: return signed(clip.env, clip.env + '%');
        case DECAY: return decayTime(clip.decay);
        default: return NONE;
    }
}

/** The page's knobs; `empty`: the clip has no recording, so none does anything. */
export function audioCells(empty: boolean, nowMs = Date.now()): AudioCell[] {
    return audioPageKnobs().map((k) => {
        const lit = !empty && audioKnobLit(k, nowMs);
        const locks = !empty && audioLockKnob(k), lock = locks ? audioLockRecValue(k) ?? audioLockValue(k) : null;
        /* While Rec rolls the two show the clip's until they are touched. */
        const rest = locks && (k === START || k === LEN) && (lit || anyStepHeld()) ? audioLockRest(k, audioClipSettings()) : null;
        return { name: k === GRAIN && lit && audioFluxShown() ? 'FLUX' : NAMES[k],
                 value: empty || idle(k, audioClipMode()) ? NONE : valueOf(k, lock ?? rest), lit, lock: lock !== null };
    });
}
