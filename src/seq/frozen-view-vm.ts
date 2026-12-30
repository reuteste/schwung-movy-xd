/* What a frozen (or freezing) track's screen draws, as data
 * (renderer/frozen-view.ts).
 *
 * Frozen: the selected clip's waveform laid out on the Loop strip's own bars
 * (`stripWindow`), so a bar of audio sits over its strip segment and the
 * playhead is the strip's, extended up through the wave (the note view's
 * inverted column, seq/frozen-playhead.ts). Only the playable part: a
 * Loop-mode cut narrows the window inside the stretch it was recorded over.
 *
 * Freezing: the clip being recorded, across the whole width, growing as the
 * engine draws it; the playhead is where the capture writes.
 *
 * An AUDIO track (seq/audio-track.ts) draws the same screen on its synth
 * slot (seq/audio-view.ts): the whole take, its region solid, lower, with the
 * knobs' names and values under it (audio-cells.ts). */

import { seqState, loopBarCount, loopStartBar } from './state.js';
import { frozenName, freezePeaksSeq, freezeCaptureAt, isFrozen as isFrozenTrack } from './freeze.js';
import { frozenWave, type FrozenWave } from './freeze-wave.js';
import { stripPlayheadX, stripWindow } from './loop-strip.js';
import { trackIsAudio } from '../track/track-type.js';
import { audioInputLevel, audioWavesSeq } from './audio-track.js';
import { AUDIO_PAGES, audioClipPage, audioClipSettings, audioPageName, audioPagesOpen } from './audio-clip-page.js';
import { audioClipMode, MODES } from './audio-clip-state.js';
import { audioCells, audioReading, PLAY_CELLS, type AudioCell } from './audio-cells.js';
import { audioHighlight, audioScreenSig, audioSliceBounds } from './audio-screen.js';
import { audioLayout, audioPlayX, audioTakeLength } from './audio-view.js';

export const WAVE_COLS = 128;
export const WAVE_TOP = 11;      // under the header and the slot bar
const WAVE_BOT = 57;             // over the toast / strip band
const WAVE_BOT_CELLS = 43;       // over an audio track's two rows of cells
/* Not recorded (outside the window, or not reached yet): blank. 0 is recorded
 * silence, which draws a flat line so the recorded stretch reads as one. */
const NONE = -1;

export type FrozenViewVM = {
    /** The header: the track's number in the tab, FROZEN, FREEZING or an audio
     *  page's name beside it, and one fact on the right. */
    tab: string;
    title: string;
    name: string;
    slot: number;
    slotCount: number;
    /** 0..255 per screen column; NONE where nothing was recorded. */
    cols: number[];
    empty: boolean;
    /** An audio clip's region in columns [x0, x1); the rest draws dimmed. */
    region?: [number, number];
    /** A STEPS / HITS clip's slice starts, as columns (X15). */
    marks?: number[];
    /** What is pressed or held, as columns [x0, x1): drawn inverted (X9). */
    hilite?: [number, number];
    /** An audio track's knobs, under the wave. */
    cells?: AudioCell[];
    /** Where they stand, [left edge, width]; even without it. */
    cellsAt?: [number, number][];
};

/** Peak of `wave` over steps [s0, s1) of the clip. */
function peakOver(wave: FrozenWave, s0: number, s1: number): number {
    const n = wave.peaks.length;
    const i0 = Math.floor(((s0 - wave.recStart) / wave.recLen) * n);
    const i1 = Math.max(i0 + 1, Math.floor(((s1 - wave.recStart) / wave.recLen) * n));
    let m = 0;
    for (let i = Math.max(0, i0); i < Math.min(n, i1); i++) m = Math.max(m, wave.peaks[i]);
    return m;
}

function selectedSlot(track: number): { slot: number; exists: boolean } {
    const st = seqState.session[track];
    const slot = st ? st.selected : 0;
    return { slot, exists: !!st && (st.exist & (1 << slot)) !== 0 };
}

/** Where the wave ends. */
export function waveBottom(vm: FrozenViewVM): number { return vm.cells ? WAVE_BOT_CELLS : WAVE_BOT; }

/** The right of an audio track's header: what is pressed (X9), a SHAPE knob's
 *  value while it is touched, its input level
 *  while armed, else the clip's mode. */
function audioFact(track: number): string {
    const pressed = audioHighlight(track, audioTakeLength(track))?.label;
    if (pressed) return pressed;
    const reading = audioTakeLength(track) > 0 ? audioReading() : null;
    if (reading) return reading;
    const l = audioInputLevel();
    return l < 0 ? MODES[audioClipMode()] : 'IN ' + Math.min(100, Math.round(l / 10)) + '%';
}

export function buildFrozenViewVM(track: number, chainIdx: number, slotCount: number): FrozenViewVM {
    const { slot, exists } = selectedSlot(track);
    const audio = trackIsAudio(track);
    if (audio) {
        const a = exists && seqState.lenSteps > 0 ? audioLayout(track, slot, WAVE_COLS, NONE) : null;
        const steps = audioTakeLength(track);
        const colOf = (s: number): number => Math.max(0, Math.min(WAVE_COLS, Math.round((s / steps) * WAVE_COLS)));
        const h = a && steps > 0 ? audioHighlight(track, steps) : null;
        const marks = a && steps > 0 ? audioSliceBounds().slice(0, -1).map(colOf) : undefined;
        const hilite: [number, number] | undefined = h ? [colOf(h.start), Math.max(colOf(h.start) + 1, colOf(h.start + h.len))] : undefined;
        const bar = audioPagesOpen() ? { slot: audioClipPage(), slotCount: AUDIO_PAGES } : { slot: chainIdx, slotCount };
        return { tab: String(track + 1), title: audioPageName(), name: audioFact(track), ...bar,
                 cols: a ? a.cols : new Array(WAVE_COLS).fill(NONE), empty: !exists, region: a?.region, marks, hilite,
                 cells: audioCells(steps <= 0), cellsAt: audioClipPage() === 0 ? PLAY_CELLS : undefined };
    }
    const wave = !exists || seqState.lenSteps <= 0 ? null : frozenWave(track, slot);
    const cols = new Array(WAVE_COLS).fill(NONE);
    if (wave) {
        const { fromBar, segW } = stripWindow();
        const x0 = (loopStartBar() - fromBar) * segW;
        const width = loopBarCount() * segW;
        /* The strip's own mapping (loop-strip.ts `playheadX`): from the loop's
         * first bar, over at least one bar — so the playhead lands on the
         * audio it plays. Outside the playable window: nothing. */
        const len = seqState.lenSteps;
        const first = loopStartBar() * 16;
        const span = Math.max(len, 16);
        for (let x = Math.max(0, x0); x < Math.min(WAVE_COLS, x0 + width); x++) {
            const s0 = first + ((x - x0) / width) * span;
            if (s0 < seqState.loopStart || s0 >= seqState.loopStart + len) continue;
            cols[x] = peakOver(wave, s0, s0 + span / width);
        }
    }
    return { tab: String(track + 1), title: 'FROZEN', name: frozenName(track), slot: chainIdx, slotCount, cols, empty: !exists };
}

export function buildFreezingViewVM(track: number, chainIdx: number, slotCount: number): FrozenViewVM {
    const c = freezeCaptureAt();
    const wave = c && c.track === track ? frozenWave(track, c.slot) : null;
    const cols = new Array(WAVE_COLS).fill(NONE);
    if (wave) {
        const reached = freezingPlayX();
        for (let x = 0; x < reached; x++) {
            const s0 = wave.recStart + (x / WAVE_COLS) * wave.recLen;
            cols[x] = peakOver(wave, s0, s0 + wave.recLen / WAVE_COLS);
        }
    }
    return { tab: String(track + 1), title: 'FREEZING', name: frozenName(track), slot: chainIdx, slotCount, cols, empty: false };
}

/** The lit run of column `x`: the wave, centred. */
export function waveSpans(vm: FrozenViewVM, x: number): [number, number][] {
    const v = vm.cols[x] ?? NONE;
    if (v < 0) return [];
    const bot = waveBottom(vm), mid = (WAVE_TOP + bot) >> 1;
    if (v === 0) return [[mid, 1]];
    const h = Math.max(1, Math.round((v / 255) * ((bot - WAVE_TOP) >> 1)));
    return [[mid - h, 2 * h]];
}

/** Whether track `t`'s screen on chain slot `chainIdx` is the wave view: a
 *  frozen track's every slot but MIX, an audio track's synth slot. */
export function showsWave(t: number, chainIdx: number, isMix: boolean, isSynthSlot: boolean): boolean {
    return trackIsAudio(t) ? isSynthSlot : isFrozenTrack(t) && !isMix;
}

/** The frozen screen's playhead: the strip's, while the selected clip plays. */
export function frozenPlayX(track: number): number {
    if (trackIsAudio(track)) return audioPlayX(track, WAVE_COLS);
    const st = seqState.session[track];
    return st && st.playing >= 0 && st.playing === st.selected ? stripPlayheadX() : -1;
}

/** The freezing screen's playhead: where the capture writes. */
export function freezingPlayX(): number {
    const c = freezeCaptureAt();
    return c ? Math.min(WAVE_COLS - 1, Math.floor(c.at * WAVE_COLS)) : -1;
}

/** What the frozen screen depends on besides its playhead (freeze-screen.ts). */
export function frozenViewSig(track: number): string {
    const { slot } = selectedSlot(track);
    const w = stripWindow();
    const audio = trackIsAudio(track) ? ':' + audioWavesSeq() + ':' + Math.round(audioInputLevel() / 10)
        + ':' + JSON.stringify(audioClipSettings()) + JSON.stringify(audioCells(audioTakeLength(track) <= 0)) + ':' + audioPageName() + ':' + audioScreenSig() : '';
    return slot + ':' + seqState.loopStart + ':' + seqState.lenSteps + ':' + w.fromBar + ':' + w.bars
        + ':' + freezePeaksSeq() + audio;
}
