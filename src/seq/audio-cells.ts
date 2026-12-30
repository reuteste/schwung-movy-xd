/* audio-cells.ts — the knobs of an AUDIO track's page as the row under its
 * waveform shows them (seq/audio-clip-page.ts): name and value of each, in the
 * order of the knobs. A knob that does nothing in this mode shows a dash; while
 * a step is held, its locks show, marked. */

import { audioClipMode, audioClipSettings, audioRegionLen, audioRegionStart, SIZES_MS } from './audio-clip-state.js';
import { audioLockKnob, audioLockRecValue, audioLockValue, CUTOFF, LOOP, SIZE } from './audio-locks.js';
import { audioFluxShown, audioKnobLit, audioPageKnobs, SENS, TEXTURE } from './audio-clip-page.js';

export interface AudioCell { name: string; value: string; lit: boolean; lock: boolean }

/* A cell is 32 pixels wide on SETUP, 21 on SHAPE (whose values the header
 * writes out while a knob is touched, `audioReading`), and on PLAY as wide as
 * its words need (`PLAY_CELLS`). The mode is written out in the
 * header beside them. */
const NAMES = ['GAIN', 'PITCH', 'REV', 'MODE', 'START', 'LEN', 'WARP', 'GRAIN', 'SENS', 'SIZE', 'TYPE', 'CUT', 'RESO', 'ENV', 'DEC', 'LOOP'];
const MODE_WORDS = ['LOOP', 'SHOT', 'STEPS', 'HITS'];
const WARP_WORDS = ['OFF', 'BEATS', 'TEXT'];
const TYPE_WORDS = ['OFF', 'LP', 'BP', 'HP'];
/** PLAY's six cells, [left edge, width]: six even ones would cut START, PITCH
 *  and a bar from 10 up, so the words stand at even gaps instead. */
export const PLAY_CELLS: [number, number][] = [[-1, 22], [20, 22], [43, 17], [61, 24], [84, 24], [106, 22]];
const NONE = '-';
const HITS = 3;
const GAIN_MIN = -48;

const signed = (n: number, s: string): string => (n > 0 ? '+' : '') + s;

/** Steps as bars.beats.sixteenths: a position from 1.1.1, a length from 0.0.0. */
function bbs(steps: number, from: number): string {
    return (Math.floor(steps / 16) + from) + '.' + (Math.floor((steps % 16) / 4) + from) + '.' + (steps % 4 + from);
}

function semis(cents: number): string {
    if (cents % 100 === 0) return signed(cents, String(cents / 100));
    /* From ten up the cell has no room for a plus, nor for a minus and the
     * second decimal. */
    return cents > 1000 ? (cents / 100).toFixed(2) : signed(cents, (cents / 100).toFixed(cents < -1000 ? 1 : 2));
}

/** CUTOFF in Hz (movy-dsp clip_filter.rs `cutoff_hz`). */
function hz(cutoff: number): string {
    const f = 20 * Math.pow(1000, cutoff / 127);
    return f < 1000 ? String(Math.round(f)) : (f / 1000).toFixed(f < 9950 ? 1 : 0) + 'K';
}

/** DECAY as a time (`decay_seconds`). */
function decayTime(d: number): string {
    const ms = 5 * Math.pow(400, d / 100);
    return ms < 999.5 ? String(Math.round(ms)) : (ms / 1000).toFixed(1) + 'S';
}

function valueOf(k: number, lock: number | null): string {
    const clip = audioClipSettings();
    switch (k) {
        case 0: { const g = lock ?? clip.gain; return g <= GAIN_MIN ? '-24.0' : signed(g, (g / 2).toFixed(1)); }
        case 1: return semis(lock ?? clip.cents);
        case 2: return (lock !== null ? lock === 1 : clip.reverse) ? 'ON' : 'OFF';
        case 3: return MODE_WORDS[audioClipMode()];
        case 4: return bbs(audioRegionStart(), 1);
        case 5: return bbs(audioRegionLen(), 0);
        case 6: return WARP_WORDS[clip.warp] ?? 'OFF';
        case 7: return clip.warp !== TEXTURE ? NONE : audioFluxShown() ? clip.flux + '%' : clip.grain + ' MS';
        case SIZE: { const ms = SIZES_MS[lock ?? clip.size] ?? 0; return ms === 0 ? 'FULL' : String(ms); }
        case 10: return TYPE_WORDS[clip.fType] ?? 'OFF';
        case CUTOFF: return hz(lock ?? clip.cutoff);
        case LOOP: return (lock !== null ? lock === 1 : clip.looped) ? 'ON' : 'OFF';
        case 12: return clip.reso + '%';
        case 13: return signed(clip.env, String(clip.env));
        case 14: return decayTime(clip.decay);
        default: return String(clip.sens);
    }
}

/** The page's knobs; `empty`: the clip has no recording, so none does anything. */
export function audioCells(empty: boolean, nowMs = Date.now()): AudioCell[] {
    return audioPageKnobs().map((k) => {
        const lit = !empty && audioKnobLit(k, nowMs);
        const lock = audioLockKnob(k) ? audioLockRecValue(k) ?? audioLockValue(k) : null;
        /* SENS can be set ahead of HITS: its value shows under the finger. */
        const off = empty || (k === SENS && audioClipMode() !== HITS && !lit) || ((k === SIZE || k === LOOP) && audioClipMode() === 0)
            || (k > 10 && k !== LOOP && audioClipSettings().fType === 0 && !lit);
        return { name: k === 7 && lit && audioFluxShown() ? 'FLUX' : NAMES[k], value: off ? NONE : valueOf(k, lock),
                 lit, lock: !empty && lock !== null };
    });
}

/** The touched knob of SHAPE with its unit, for the header; null for none. */
export function audioReading(nowMs = Date.now()): string | null {
    const c = audioCells(false, nowMs).find((x) => x.lit);
    if (!c || c.value === NONE) return null;
    const plain = /^\d+$/.test(c.value);
    switch (c.name) {
        case 'SIZE': return plain ? c.value + ' MS' : c.value;
        case 'DEC': return plain ? c.value + ' MS' : c.value.replace('S', ' S');
        case 'CUT': return c.value.replace('K', ' K') + (plain ? ' HZ' : 'HZ');
        case 'ENV': return c.value + '%';
        default: return null;
    }
}
