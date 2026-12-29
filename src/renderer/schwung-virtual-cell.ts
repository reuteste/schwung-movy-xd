/* schwung-virtual-cell.ts — what a virtual component declares per cell: the one
 * table schwung-virtual-source.ts writes both halves of the page contract from
 * and answers every read and write out of. */

export interface VirtualCellSpec {
    /** Bare key — what the contract's `knobs` array names and what every
     *  read/write arrives as once the component prefix is stripped. */
    key: string;
    name: string;
    /** The under-knob cell label — schwung's own `short_name` field. Without
     *  one, `render_page_movy.mjs` auto-abbreviates `name`/`key` to fit a
     *  5-char cell, and the algorithm reads a multi-word name as running
     *  letters (measured: "Play Link" -> "PLLINK", "Pad Layout" -> "PLAYOU").
     *  movy already has a hand-picked short label for every one of these
     *  cells (`main-page-vm.ts`/`clip-page-vm.ts`'s own `shortName`) — reused
     *  here rather than left to the auto-fitter a second time. */
    shortName?: string;
    type: 'int' | 'float' | 'enum' | 'toggle';
    /** A DECLARED graphic, carried verbatim into `chain_params`.
     *
     *  `param_meta`'s `normalize` spreads a chain entry whole, so this lands on
     *  the meta, and `viz.mjs`'s `collectDeclared` builds a single-key group
     *  from it — Schwung's own widget, with no `vizOverrides` hook and no
     *  widget registration.
     *
     *  IT IS THE ONLY WAY A VIRTUAL CELL GETS ONE. The detectors work on NAME
     *  (`vel`, `len`, `prob` are none of the words they know) and measured over
     *  all three contracts they claim NOTHING, so an undeclared cell is an arc
     *  or an enum square by construction rather than by choice. */
    viz?: Record<string, unknown>;
    /** Schwung's `display: "big"` (1.5.0): the value is read, not aimed, so it
     *  draws in the big face: `format()`'s text, else the option, else the
     *  number. Text too wide for the cell keeps the widget, so this cannot
     *  spill. A FUNCTION where it depends on the lane, like `options`. */
    display?: 'big' | (() => 'big' | undefined);
    /** Set false where the cell's square already shows the whole value, so the
     *  turn does not also raise the option panel over it — the old pages
     *  raised an overlay only for SCALE and KEY/MODE/LAYOUT, whose values are
     *  words that do not fit a 30px box, and never for a "3:4" or an "80%".
     *  Default (absent) is to raise it. */
    peek?: boolean;
    /** Raw CC units one detent costs, overriding the by-kind default below
     *  (`rawPerDetent`). The 8 a number cell pays by default is the
     *  pre-delegation INT rate; a float whose position units are already
     *  movy's own knob units (MIX) pays 1, or it crawls at an eighth of the
     *  page it replaced. */
    rawPerDetent?: number;
    min?: number;
    max?: number;
    step?: number;
    /** Index-addressed, matching movy's own convention (`quantIndexForPct`,
     *  `rationalToIdx`) so an enum's wire value never needs a second
     *  translation between "movy's index" and "the wire's index". A FUNCTION
     *  for a list whose length depends on another cell's current value (Set
     *  Params' LAYOUT, gated on MODE) — resolved fresh on every contract
     *  read, same reasoning as the rest of this file. */
    options?: readonly string[] | (() => readonly string[]);
    /** Current value as the wire wants it — an int, or an enum's index, as a
     *  decimal string. */
    get(): string;
    /** The ABSOLUTE value Schwung computed (never a delta: the detent-to-step
     *  math is this cell's own `step`/`options`, resolved one layer up in
     *  Schwung's controller, not here). */
    set(value: string): void;
    /** Overrides the PRINTED text only, never the arc/position — SP-53's
     *  "n/a on a drum track" / "120 EXT" case. Absent or a null return falls
     *  through to Schwung's own formatting. */
    format?(raw: string | null, surface: 'cell' | 'header'): string | null;
}
