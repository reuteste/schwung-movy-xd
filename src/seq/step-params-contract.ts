/* step-params-contract.ts — the virtual-component cell table for the step
 * page (SP-54), the seam's third component after Clip/Set Params.
 *
 * FURTHER NATIVE THAN SP-53 COULD GO: LENGTH/PROBABILITY/CONDITION already
 * have a fixed label array (`LENGTH_LABELS`/`PROB_LABELS`/`COND_LABELS` in
 * `step-page-vm.ts`), so all three map straight onto Schwung's own
 * enum-square with no widget at all — INVERT is `toggle`, exactly like Set
 * Params' LINK.
 *
 * VELOCITY'S PICTURE CAME BACK WITHOUT A MOVY WIDGET (SP-57). This entry used
 * to record the `vbar` as lost, on the reasoning that taking it back meant
 * hand-drawing and pixel-verifying a canvas widget. It did not: `chain_params`
 * is movy's string to write, a declared `viz` reaches `viz.mjs` through it, and
 * Schwung ships a fader of its own. The follow-up was one field, not a widget.
 *
 * WRITES GO THROUGH THE SAME FIVE FUNCTIONS THE DELTA PATH USES
 * (`seq/step-edit.ts`'s `applyStep*`) — one writer, two callers; see that
 * file's header.
 *
 * A SINGLETON, like Clip/Set Params: this object is stateless (every read
 * closes over live `seqState.hold*` fields), so nothing here needs rebuilding
 * per hold. What DOES need a per-hold reset is the cached `SchwungPage`
 * wrapping it — `seq/step-page.ts` drops that on every session end via
 * `schwungGridDrop`, not by rebuilding this source.
 */

import { seqState } from './state.js';
import {
    lengthStops, PROB_LABELS, PROB_VALUES, COND_LABELS,
    lengthIndexForTicks, probIndexForPct, condIndexFor,
} from './step-page-vm.js';
import {
    applyStepVelocityAbs, applyStepLenIdx, applyStepProbIdx,
    applyStepCondIdx, applyStepInvertOn,
    applyStepLeg, applyStepPitchAbs, heldPitch, LEG_NONE, LEG_TIE, LEG_SLIDE,
} from './step-edit.js';
import { midiNoteName } from '../keyboard/notes.js';
import { applyStepBend, formatBend, heldBend } from './step-bend.js';
import { createVirtualSource, type VirtualCellSpec } from '../renderer/schwung-virtual-source.js';
import type { PageParamSource } from '../renderer/schwung-page-source.js';
import { STEP_PARAMS_COMPONENT } from '../chain/config.js';

const asIndex = (v: string): number => Math.round(Number(v)) || 0;
const LEG_LABELS = ['OFF', 'TIE', 'SLIDE'];
/** A drum lane takes no PITCH, LEG or BEND: all three are a bare "-" there, with
 *  no box or dial that would move under the hand and then fall back (issue 1). */
const onDrumLane = (): boolean => seqState.watchLane >= 0;
const bareOnDrums = (): 'big' | undefined => (onDrumLane() ? 'big' : undefined);

const cells: VirtualCellSpec[] = [
    {
        key: 'vel', name: 'Velocity', shortName: 'VEL', type: 'int', min: 0, max: 127, step: 8,
        /* The `vbar` picture this file's header recorded as lost, taken back as
         * SCHWUNG'S OWN fader rather than a movy widget — the page stays native
         * and nothing has to be registered or drawn here.
         *
         * Declared because nothing detects it: the fader detector matches on
         * NAME against a closed list of fourteen, `vel` is not among them, and
         * measured over this contract no detector claims any cell at all. A
         * unipolar 0..127 level is what `drawFader` draws honestly — the
         * detector's own "no negative minimum" rule is about guessing, and does
         * not gate a declaration. */
        viz: { kind: 'fader' },
        get: () => String(seqState.holdVel),
        set: (v) => applyStepVelocityAbs(asIndex(v)),
    },
    {
        key: 'len', name: 'Length', shortName: 'LEN', type: 'enum',
        /* Ends at the held note's room (`lengthStops`), so the knob offers no
         * length it could not play. The list moves with `hlmax`, which lands a
         * status after the hold opens; Schwung's re-plan check picks it up,
         * like Set Params' LAYOUT. */
        options: () => lengthStops(seqState.holdMaxGate).labels,
        /* "1/4" and "16" fit the square whole, so the option panel would cover
         * a legible answer with the same answer. The old page raised no
         * overlay here at all (`step-page-vm.ts` built `overlay: null`). */
        peek: false,
        get: () => String(lengthIndexForTicks(seqState.holdGate, seqState.holdMaxGate)),
        set: (v) => applyStepLenIdx(asIndex(v)),
        /* No "indeterminate" shape in `chain_params` (the ledger's own
         * finding) — the arc rests on whichever length the first held step
         * reports (same tradeoff Clip Params' drum-track TRANSPOSE already
         * made), and only the PRINTED text says the held steps disagree. */
        format: (_raw, _surface) => (
            seqState.holdLeg === LEG_TIE ? 'TIE'
                : seqState.holdLeg === LEG_SLIDE ? 'SLIDE'
                    : seqState.holdGateMixed ? '...' : null),
    },
    {
        key: 'prob', name: 'Probability', shortName: 'PROB', type: 'enum',
        /* Schwung's own turn convention is FIXED, not something a contract can
         * flip: CW always INCREASES the wire index (`knob_engine.mjs`'s enum
         * branch adds a positive step for a positive direction). `PROB_VALUES`
         * is stored DESCENDING (100% first) to match movy's OWN off-arm math,
         * which SUBTRACTS a CW detent from the index for exactly this reason
         * (`step-edit.ts`'s knob-2 branch) — so under delegation the wire has
         * to present the REVERSED list, or a delegated CW turn would LOWER
         * probability, backwards from every other arm of this control. */
        options: [...PROB_LABELS].reverse(),
        peek: false,          /* "80%" fits the square — see LEN */
        get: () => String(PROB_VALUES.length - 1 - probIndexForPct(seqState.holdProb)),
        set: (v) => applyStepProbIdx(PROB_VALUES.length - 1 - asIndex(v)),
    },
    {
        key: 'cond', name: 'Condition', shortName: 'COND', type: 'enum', options: COND_LABELS,
        /* THE BIG FACE, as the old page drew it (`renderStyle: 'preset'`).
         * No overlay: a big enum whose options all fit does not peek. */
        display: 'big',
        get: () => String(condIndexFor(seqState.holdCondA, seqState.holdCondB)),
        set: (v) => applyStepCondIdx(asIndex(v)),
    },
    {
        key: 'invert', name: 'Invert', shortName: 'INV', type: 'toggle',
        get: () => (seqState.holdInvert ? '1' : '0'),
        set: (v) => applyStepInvertOn(asIndex(v) === 1),
    },
    {
        /* The held step's lowest note, by name; a detent moves every held
         * note a semitone (the + / − transpose). Nothing to show or move on a
         * drum lane, whose note IS the voice. */
        key: 'pitch', name: 'Pitch', shortName: 'PITCH', type: 'int', min: 0, max: 127, step: 1,
        display: 'big',
        get: () => String(Math.max(0, heldPitch())),
        set: (v) => applyStepPitchAbs(asIndex(v)),
        format: () => {
            const p = heldPitch();
            return p < 0 ? '-' : midiNoteName(p);
        },
    },
    {
        /* TIE and SLIDE in one knob (X8 needed the room): OFF, TIE, SLIDE. */
        key: 'leg', name: 'Leg', shortName: 'LEG', type: 'enum',
        options: () => (onDrumLane() ? ['-'] : LEG_LABELS),
        display: bareOnDrums,
        peek: false,
        /* Three options: at the enum rate (2) one flick crossed all of them.
         * 6 makes an option 24 raw units, so a flick lands on the next one. */
        rawPerDetent: 6,
        get: () => String(seqState.holdLeg),
        set: (v) => applyStepLeg(Math.max(LEG_NONE, Math.min(LEG_SLIDE, asIndex(v)))),
    },
    {
        /* The held step's pitch bend (X8, step-bend.ts): -64..+63, a glide to
         * the next step's value. "-" until the step has one. */
        key: 'bend', name: 'Bend', shortName: 'BEND', type: 'int', min: -64, max: 63, step: 1,
        /* One raw unit a value, as the macro knobs: at the int default (8) a
         * full sweep took 1000 raw units. */
        rawPerDetent: 1,
        display: bareOnDrums,
        get: () => String(heldBend() ?? 0),
        set: (v) => applyStepBend(Number(v) || 0),
        format: () => formatBend(heldBend()),
    },
];

/** How many knobs the page answers — the router's gate. */
export const STEP_PAGE_CELL_COUNT = cells.length;

let source: PageParamSource | null = null;
export function stepParamsSource(): PageParamSource {
    return source ?? (source = createVirtualSource(STEP_PARAMS_COMPONENT, cells));
}
