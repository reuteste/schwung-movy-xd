/* What the knobs of SHAPE do in the modes that had no job for them before:
 * WARP on slices and keys, SIZE and SLICES on a LOOP clip. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, PLAY, SHAPE, seq, listen, pattern } = k;
const ALL = seq(0, 16);
/** On SHAPE: knob `n`, `by` detents. */
const shape = (n, by) => { k.jog(1); k.turn(n, Math.sign(by), Math.abs(by)); k.jog(-1); };
/** How much of each of `from`'s sixteenths sounds, in percent of a sixteenth. */
const sounds = (steps, bars = 1) => {
    k.stop(); k.run(30); k.clearHeard(); k.play(); k.fromTheTop();
    while (k.now() < bars * 384 + 12) k.run(1);
    const r = steps.map((s) => { const l = k.heard.filter((b) => b.tick >= s * 24 + 1 && b.tick < s * 24 + 25); return Math.round(l.filter((b) => b.peak > 300).length / l.length * 100); });
    k.stop();
    return r;
};
const near = (a, b, by = 6) => a.every((x, i) => Math.abs(x - b[i]) <= by) ? 'as said' : a.join();
k.boot();

// ── SIZE in LOOP ────────────────────────────────────────────────────────────
k.fresh(1); k.openPages();
shape(SHAPE.size, -11);
check('SIZE on a LOOP clip', k.clip.SIZES_MS[k.clip.audioClipSettings().size], 50);
check('each sixteenth sounds for 50 ms, 40% of it', near(sounds([0, 1, 2, 7, 15]), [40, 40, 40, 40, 40]), 'as said');
check('and is the loop\'s own', listen(1).length, 16);
shape(SHAPE.size, 11);
check('FULL: the loop as it was', listen(2), [...ALL, ...ALL]);
k.holding(k.stepKey(6), () => { k.run(10); k.jog(1); k.turn(SHAPE.size, -1, 11); });
k.jog(-1);
check('on a step only', near(sounds([5, 6, 7]), [100, 40, 100]), 'as said');
k.tapCc(CC.undo);
check('Undo takes it off', listen(1), ALL);

// ── SLICES in LOOP ──────────────────────────────────────────────────────────
const CUTS = [0, 3, 6, 8, 11, 14];
k.fresh(1, MODE.loop, { name: 'hits', gate: 0.6, cuts: CUTS }); k.openPages();
shape(SHAPE.slices, 5);
k.until('the hits', () => k.clip.audioHitStarts().length === CUTS.length);
check('a LOOP clip knows its hits', k.clip.audioHitStarts().map(Math.round), CUTS);
check('and still loops', k.modeNow(), MODE.loop);
const place = (step, n) => k.holding(k.stepKey(step), () => { k.run(4); k.tapSlice(n); });
place(0, 4);
check('a step jumps to the fifth hit', listen(1)[0], 4);
k.holding(k.stepKey(9), () => { k.run(4); k.tapSlice(9); });
check('there is no tenth: its pad does nothing, the step is a plain tap', k.notes(), '0:40 9:40');
k.tapStep(9); k.tapStep(0);
k.tapSlice(3);
check('a pad starts the loop at its hit', [k.clip.audioRegionStart(), listen(1)[0]], [8, 3]);
k.note(PAD.slice(1), true); k.run(4); k.tapSlice(2); k.note(PAD.slice(1), false); k.run(4);
check('two pads: from the second hit to the end of the third', [k.clip.audioRegionStart(), k.clip.audioRegionLen()], [3, 5]);
check('a pad past the last hit is dark', [k.leds[PAD.slice(5)] !== 0, k.leds[PAD.slice(6)]], [true, 0]);
k.tapNote(PAD.fn(2));
k.setMode(MODE.hits);
k.until('the slices', () => k.clip.audioClipSettings().slices === CUTS.length);
check('SLICE is cut where LOOP was', k.modeNow(), MODE.hits);
k.setMode(MODE.loop); shape(SHAPE.slices, -5);
check('16: even places again', [k.clip.audioSlices(), k.leds[PAD.slice(6)] !== 0], [0, true]);

// ── WARP on slices ──────────────────────────────────────────────────────────
k.fresh(1, MODE.steps); k.openPages();
for (const [s, n] of [[2, 6], [9, 12]]) { k.tapSlice(n); k.tapStep(s); }
k.engineSet('cmd', 'bpm 9000'); k.run(8);
const slower = listen(1);
check('a slower Set: on tape the slices sound lower', slower[2] === 6, false);
shape(SHAPE.warp, 1);
check('WARP BEATS: at their own pitch', listen(1), pattern(1, [[2, 6], [9, 12]]));
shape(SHAPE.warp, 1);
check('and TEXT', listen(1), pattern(1, [[2, 6], [9, 12]]));
check('as long as the step', near(sounds([1, 2, 3]), [0, 100, 0]), 'as said');
k.turn(PLAY.pitch, 1, 12);
check('an octave up: as long, only higher', [listen(1, { shift: 12 }), near(sounds([1, 2, 3]), [0, 100, 0])], [pattern(1, [[2, 6], [9, 12]]), 'as said']);
k.turn(PLAY.pitch, -1, 12);
k.turn(PLAY.rtrg, 1, 1); k.turn(PLAY.rtim, 1, 5);
check('struck twice, a sixteenth apart', listen(1), pattern(1, [[2, 6], [3, 6], [9, 12], [10, 12]]));

// ── WARP on keys ────────────────────────────────────────────────────────────
/* A key is held as long as its note: here the region is one sixteenth of a bar. */
k.fresh(1, MODE.oneShot); k.openPages();
k.turn(PLAY.len, -1, 14);
const held = (n) => {
    k.stop(); k.run(30); k.clearHeard();
    k.note(PAD.slice(n), true); k.run(200); const b = k.heard.slice(); k.note(PAD.slice(n), false); k.run(20);
    return b.filter((x) => x.peak > 300).length;
};
const low = held(0), high = held(12);
check('on tape a higher key is shorter', high < low * 0.7, true);
shape(SHAPE.warp, 2);
const low2 = held(0), high2 = held(12);
check('with WARP they last as long', [Math.abs(low2 - high2) <= 4, Math.abs(low2 - 86) <= 6], [true, true]);
k.done();
