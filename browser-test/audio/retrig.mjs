/* RATE, RTRG and RTIM, and START and LEN of a step: set with the knobs, on the
 * clip and on a step, in each mode, and listened to. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, PLAY, SHAPE, seq, listen, pattern } = k;
const ALL = seq(0, 16), twice = (l) => l.flatMap((n) => [n, n]);
const T = { quarter: 1, eighth: 3, sixteenth: 5, thirtysecond: 7 };   // RTIM's places after FULL
/** RTRG `n` times (9: HOLD), at RTIM `t`, on the clip or on `step`. */
const retrig = (n, t, step = -1) => {
    const hands = () => { k.turn(PLAY.rtrg, 1, n - 1); if (t) k.turn(PLAY.rtim, 1, t); };
    if (step < 0) hands(); else k.holding(k.stepKey(step), () => { k.run(10); hands(); });
};
const set = () => { const c = k.clip.audioClipSettings(); return [c.reverse, c.rate, c.rtrg, c.rtim, c.looped]; };
k.boot();

// ── LOOP ────────────────────────────────────────────────────────────────────
k.fresh(1); k.openPages();
retrig(4, T.sixteenth);
check('LOOP, 4 times 1/16: every beat strikes its first sixteenth', listen(2), [...[0, 4, 8, 12, 0, 4, 8, 12].flatMap((n) => [n, n, n, n])]);
k.turn(PLAY.rtrg, -1, 9);
check('OFF: the loop as it was, RTIM stays', [listen(1), set()], [ALL, [false, 0, 0, T.sixteenth, false]]);
k.turn(PLAY.rtim, -1, 12);
retrig(4, T.thirtysecond, 4);
check('on a step: 4 times 1/32, and the loop goes on in time', listen(1), [0, 1, 2, 3, 4, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
k.tapCc(CC.undo); k.tapCc(CC.undo);
check('two knobs, two steps of Undo', listen(1), ALL);
k.holding(k.stepKey(4), () => { k.run(10); k.holdingCc(CC.shift, () => k.turn(PLAY.start, 1, 8)); });
check('START on a step: 8 turns with Shift are half of the part', listen(1), [0, 1, 2, 3, 8, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
k.holdingCc(CC.del, () => { k.note(PLAY.start, true, 127); k.run(3); k.midi(0x90, PLAY.start, 0); });
check('Delete + the knob clears it', listen(1), ALL);
check('and START of the clip is where it was', [k.clip.audioRegionStart(), k.clip.audioRegionLen()], [0, 16]);

k.fresh(2); k.openPages();
k.turn(PLAY.rate, 1, 1);
check('RATE 2X reads twice as fast, an octave up', listen(2, { shift: 12 }), [...ALL, ...ALL]);
k.jog(1); k.turn(SHAPE.warp, 1, 1); k.jog(-1);
check('with WARP the pitch stays', listen(2), [...ALL, ...ALL]);
k.jog(1); k.turn(SHAPE.warp, -1, 1); k.jog(-1);
k.turn(PLAY.rate, -1, 1);
check('1X: as recorded', [listen(2), set()], [twice(ALL), [false, 0, 0, 0, false]]);
k.turn(PLAY.rate, -1, 3);
check('RATE -1X plays backwards', listen(2), twice([...ALL].reverse()));
check('and lights the pad REV', k.leds[PAD.fn(3)], 26);
k.tapNote(PAD.fn(3));
check('REV is the way back', [listen(2), set()], [twice(ALL), [false, 0, 0, 0, false]]);

// ── SLICE ───────────────────────────────────────────────────────────────────
k.fresh(1, MODE.steps); k.openPages();
k.tapSlice(6); k.tapStep(2); k.tapSlice(9); k.tapStep(12);
retrig(3, T.eighth, 2);
check('a slice on a step, 3 times 1/8: a sixteenth each, with gaps', listen(1), pattern(1, [[2, 6], [4, 6], [6, 6], [12, 9]]));
k.tapCc(CC.undo); k.tapCc(CC.undo);
check('Undo: once', listen(1), pattern(1, [[2, 6], [12, 9]]));
retrig(9, T.eighth);
k.clearHeard(); k.note(PAD.slice(5), true); k.run(150); k.note(PAD.slice(5), false); k.run(40);
{
    /* Each strike lasts a sixteenth, 43 blocks of 128 frames, every 86. */
    const on = k.heard.map((b) => b.peak > 200), starts = on.map((x, i) => x && !on[i - 1] ? i : -1).filter((i) => i >= 0);
    check('HOLD at 1/8: a held pad strikes on, evenly', [starts.length, starts.slice(1).every((s, i) => Math.abs(s - starts[i] - 86) <= 1)], [7, true]);
    check('and ends when it is let go', on.slice(-20).some(Boolean), false);
}
k.turn(PLAY.rtrg, -1, 9); k.turn(PLAY.rtim, -1, 12);
k.fresh(2, MODE.steps); k.openPages();
k.tapSlice(6); k.tapStep(2); k.tapStep(10);
k.holding(k.stepKey(2), () => { k.run(10); k.turn(PLAY.rate, -1, 3); });
check('RATE -1X on a step is a lock, not the clip', [set()[0], listen(2)], [false, pattern(2, [[2, 6], [10, 6]])]);
k.holding(k.stepKey(10), () => { k.run(10); k.holdingCc(CC.shift, () => k.turn(PLAY.len, -1, 8)); });
{
    listen(2);
    const long = (step) => k.heard.filter((b) => b.tick >= step * 24 && b.tick < (step + 3) * 24 && b.peak > 200).length * 128 / 44.1;
    check('LEN on a step: half of the slice', [Math.abs(long(2) - 250) < 12, Math.abs(long(10) - 125) < 12], [true, true]);
}

// ── KEYS ────────────────────────────────────────────────────────────────────
k.fresh(1, MODE.oneShot); k.openPages();
retrig(3, T.quarter);
check('KEYS without notes: the part strikes 3 times, then plays on', listen(1), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 4, 5, 6, 7]);
k.turn(PLAY.rtrg, -1, 9); k.turn(PLAY.rtim, -1, 12);
k.tapSlice(0); k.tapStep(0);
k.holding(k.stepKey(0), () => { k.run(10); k.holdingCc(CC.shift, () => k.turn(PLAY.start, 1, 4)); });
check('START on a key\'s step: a quarter into the part', listen(1)[0], 4);

// ── a knob switches its part on ─────────────────────────────────────────────
k.fresh(1); k.openPages(); k.jog(1);
k.turn(SHAPE.grain, 1, 1);
check('GRAIN turns WARP to TEXTURE', k.clip.audioClipSettings().warp, 2);
k.jog(-1);
k.turn(PLAY.cut, 1, 5);
check('CUT to the right of open does nothing', k.clip.audioClipSettings().fType, 0);
k.turn(PLAY.cut, -1, 5);
check('to the left it switches the filter on, from open', [k.clip.audioClipSettings().fType, k.clip.audioClipSettings().cutoff], [1, 122]);

// ── the same take in every mode, and back at the hits ──────────────────────
k.fresh(1, MODE.hits, { name: 'hits', cuts: [0, 3, 4, 8, 10, 11, 14], gate: 0.7 });
k.until('the hits', () => k.field('ahs') !== '');
k.setMode(MODE.loop); k.tapNote(PAD.mode(2)); k.run(20);
check('SLICE comes back cut as it was', k.modeNow(), MODE.hits);
k.openPages(); k.jog(1);
k.turn(SHAPE.slices, -1, 9);
check('SLICES down to 16: equal ones', [k.modeNow(), k.clip.audioSlices()], [MODE.steps, 0]);
k.turn(SHAPE.slices, 1, 3);
check('up: the hits, from the loudest on', [k.modeNow(), k.clip.audioSlices()], [MODE.hits, 3]);
k.done();
