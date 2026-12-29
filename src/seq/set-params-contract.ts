/* set-params-contract.ts — the virtual-component cell table for Set Params
 * (SP-53), the seam's second component after Clip Params.
 *
 * Same shape as `clip-params-contract.ts`: one table feeds both halves of the
 * contract movy hands Schwung and the read/write for each key. NATIVE FIRST,
 * same rule — TEMPO/SWING/ROOT are Schwung's ordinary numeric/enum cells, not
 * movy's big-font "preset" look.
 *
 * LAYOUT IS THE ONE NEW SHAPE THIS FILE ADDS: its option list is a FUNCTION
 * (`() => layoutNames(keyboardState.mode)`), because it depends on MODE's
 * current value — `createVirtualSource` resolves it fresh on every contract
 * read, so a mode change reaches the next re-plan rather than staying stuck
 * on the list the page opened with.
 *
 * WRITES GO THROUGH THE SAME FUNCTIONS THE DELTA PATH USES
 * (`seq/main-page-apply.ts`) — one writer, two callers; see that file's header.
 */

import { seqState } from './state.js';
import { keyboardState } from '../keyboard/state.js';
import { SCALE_NAMES } from './scales.js';
import { MODE_NAMES, layoutNames, CHORD_ROWS_NAMES } from '../keyboard/layouts.js';
import { VOICING_NAMES } from '../keyboard/key-chords.js';
import { NOTE_NAMES } from '../keyboard/notes.js';
import { QUANT_LABELS, quantIndexForPct } from './quant.js';
import { linkTempoText } from './link-status.js';
import { applyTempoX100, applySwing, applyDefaultQuantIdx,
         applyRootPc, applyScaleIdx, applyModeIdx, applyLayoutIdx, applyRecLenIdx,
         applyChordSetting } from './main-page-apply.js';
import { REC_LEN_BARS, REC_LEN_LABELS } from './main-page-constants.js';
import { createVirtualSource, type VirtualCellSpec } from '../renderer/schwung-virtual-source.js';
import type { PageParamSource } from '../renderer/schwung-page-source.js';
import { SET_PARAMS_COMPONENT } from '../chain/config.js';
import { stemsLabel, stemsMaster, setStemsMaster, stemsPhase } from './stems.js';
import { setStemsArmed } from './stems-gesture.js';

const CHORD_SOURCE_NAMES = ['USER', 'KEY'];
const asIndex = (v: string): number => Math.round(Number(v)) || 0;

const cells: VirtualCellSpec[] = [
    {
        key: 'tempo', name: 'Tempo', shortName: 'TEMPO', type: 'int', min: 20, max: 300, step: 1,
        get: () => String(Math.round(seqState.bpmX100 / 100)),
        set: (v) => applyTempoX100(asIndex(v) * 100),
        /* The raw value stays a plain bpm number (so the arc/knob-state math
         * stays sane); only the PRINTED text carries a suffix, matching the
         * `off` arm's own displayValue (`main-page-vm.ts`).
         *
         * EXT WINS OVER THE UNIT, and only one of them can be shown: when the
         * clock is external, WHERE the tempo comes from is the more useful
         * reading of the two. The unit then rides the HEADER alone — "120 bpm"
         * does not fit a 30px cell, where the label underneath already says
         * TEMPO. */
        format: (raw, surface) => {
            if (raw === null) return null;
            const link = linkTempoText(raw, surface);
            if (link !== undefined) return link;
            if (seqState.extSync) return raw + ' EXT';
            return surface === 'header' ? raw + ' bpm' : null;
        },
    },
    {
        key: 'swing', name: 'Swing', shortName: 'SWING', type: 'int', min: 50, max: 80, step: 1,
        get: () => String(seqState.swingPct),
        set: (v) => applySwing(asIndex(v)),
        /* THE PERCENT SIGN IS THE READING, not decoration. Swing is the one
         * value on this page whose bare number reads as a count — 54 of what?
         * — and it is short enough for the 30px cell, so unlike tempo's unit it
         * goes on both surfaces. The `off` arm printed it the same way
         * (`main-page-vm.ts`'s `swing + '%'`). */
        format: (raw) => (raw === null ? null : raw + '%'),
        /* "Show swing the same way as before": the old page drew it in the big
         * preset face with its percent sign. `display: 'big'` draws the text
         * `format()` already gives (widest "80%", 30px of a 30px cell). */
        display: 'big',
    },
    {
        key: 'quant', name: 'Default Quantize', shortName: 'QUANT', type: 'enum', options: QUANT_LABELS,
        peek: false,          /* the labels fit their square */
        get: () => String(quantIndexForPct(seqState.defaultQuant)),
        set: (v) => applyDefaultQuantIdx(asIndex(v)),
    },
    {
        key: 'root', name: 'Root', shortName: 'ROOT', type: 'enum', options: NOTE_NAMES,
        /* Big, as the old page drew it. A big enum raises no overlay
         * (Schwung's `drawnBig`: every option fits, so the cell is legible).
         * KEY below keeps its overlay — scale names are words that do not fit
         * a 30px box, which is exactly the case the panel exists for. */
        display: 'big',
        get: () => String(keyboardState.rootPc),
        set: (v) => applyRootPc(asIndex(v)),
    },
    {
        key: 'key', name: 'Key', shortName: 'KEY', type: 'enum', options: SCALE_NAMES,
        get: () => String(keyboardState.scale),
        set: (v) => applyScaleIdx(asIndex(v)),
    },
    {
        key: 'mode', name: 'Note Mode', shortName: 'MODE', type: 'enum', options: MODE_NAMES,
        get: () => String(keyboardState.mode),
        set: (v) => applyModeIdx(asIndex(v)),
    },
    {
        key: 'layout', name: 'Pad Layout', shortName: 'LAYOUT', type: 'enum',
        options: () => layoutNames(keyboardState.mode),
        get: () => String(Math.min(keyboardState.layout, layoutNames(keyboardState.mode).length - 1)),
        set: (v) => applyLayoutIdx(asIndex(v)),
    },
    {
        key: 'reclen', name: 'Record Length', shortName: 'REC LEN', type: 'enum', options: REC_LEN_LABELS,
        get: () => String(Math.max(0, REC_LEN_BARS.indexOf(seqState.recLenBars))),
        set: (v) => applyRecLenIdx(asIndex(v)),
    },
    /* Page 2 (X6): the Chords layout. The planner pages past eight knobs. */
    {
        key: 'chordrows', name: 'Chord Rows', shortName: 'ROWS', type: 'enum', options: CHORD_ROWS_NAMES,
        peek: false,
        get: () => String(keyboardState.chordRows),
        set: (v) => applyChordSetting('chordRows', asIndex(v), CHORD_ROWS_NAMES.length),
    },
    {
        key: 'chordsrc', name: 'Chord Source', shortName: 'SOURCE', type: 'enum', options: CHORD_SOURCE_NAMES,
        get: () => String(keyboardState.chordSource),
        set: (v) => applyChordSetting('chordSource', asIndex(v), CHORD_SOURCE_NAMES.length),
    },
    {
        key: 'voicing', name: 'Chord Voicing', shortName: 'VOICING', type: 'enum', options: VOICING_NAMES,
        get: () => String(keyboardState.voicing),
        set: (v) => applyChordSetting('voicing', asIndex(v), VOICING_NAMES.length),
    },
    /* Record stems (seq/stems.ts): arming is not a Set edit, so neither cell
     * opens an undo gesture. The header reads the take's time while it runs. */
    {
        key: 'stems', name: 'Record Stems', shortName: 'STEMS', type: 'enum', options: ['OFF', 'ARM'],
        peek: false,
        get: () => (stemsPhase() === 'off' ? '0' : '1'),
        set: (v) => setStemsArmed(asIndex(v) === 1),
        format: (raw, surface) => {
            if (raw === null) return null;
            const label = stemsLabel();
            return surface === 'header' ? label : label.startsWith('REC') ? 'REC' : label.startsWith('EXPORT') ? 'EXP' : label === 'SAVING' ? 'SAVE' : label === 'ARMED' ? 'ARM' : 'OFF';
        },
    },
    {
        key: 'stemsmaster', name: 'Stems Master', shortName: 'MASTER', type: 'enum', options: ['OFF', 'ON'],
        peek: false,
        get: () => (stemsMaster() ? '1' : '0'),
        set: (v) => setStemsMaster(asIndex(v) === 1),
    },
];

/* One instance for the process — see clip-params-contract.ts's own note on
 * why a virtual source needs no per-(track,component) lifetime. */
let source: PageParamSource | null = null;
export function setParamsSource(): PageParamSource {
    if (!source) source = createVirtualSource(SET_PARAMS_COMPONENT, cells);
    return source;
}

