/* The knobs of a clip, on the whole clip and locked on a step, and what lies
 * around it: tempo, mute, another file, a file that is none. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, PLAY, SHAPE, seq, listen, pattern } = k;
const ALL = seq(0, 16), HOLD = 8;
k.boot();
/** The loudest of the middles of the sixteenths, and how long each sounds. */
const peaks = () => { const by = new Map(); for (const b of k.heard) { const s = Math.floor(b.tick / 24); by.set(s, [...(by.get(s) ?? []), b.peak]); } return [...by].sort((a, b) => a[0] - b[0]).map(([, l]) => l); };
const loud = (s) => Math.max(...peaks()[s].slice(8, -8)), ms = (s) => peaks()[s].filter((p) => p > 200).length * 128 / 44.1;
const near = (v, want, by = 0.06) => Math.abs(v / want - 1) < by;

// ── on the clip ─────────────────────────────────────────────────────────────
k.fresh(1); k.openPages();
listen(1);
const full = loud(4);
k.turn(PLAY.gain, -1, 12);
listen(1);
check('GAIN 6 dB down is half as loud', near(loud(4) / full, 0.5), true);
k.turn(PLAY.gain, 1, 12);
k.turn(PLAY.start, 1, 4); k.turn(PLAY.len, -1, 8);
check('START and LEN', [k.clip.audioRegionStart(), k.clip.audioRegionLen()], [4, 4]);
check('that part goes round', listen(1), new Array(4).fill([4, 5, 6, 7]).flat());

k.fresh(1, MODE.steps);
k.tapSlice(6); k.tapStep(0); k.tapSlice(3); k.tapStep(8);
const on = pattern(1, [[0, 6], [8, 3]]);
k.turn(PLAY.rate, -1, 3);
check('RATE -1X on slices: each backwards, on its step', [k.clip.audioClipSettings().reverse, listen(1)], [true, on]);
k.turn(PLAY.rate, 1, 3);
k.jog(1);
listen(1); const whole = ms(0);
k.turn(SHAPE.size, -1, 10);          // 60 ms: a sixteenth is 125
listen(1);
check('SIZE makes each hit shorter', [ms(0) < whole * 0.8, ms(8) < whole * 0.8, ms(0) > 0], [true, true, true]);
k.turn(SHAPE.size, 1, 10);
k.jog(-1); k.turn(PLAY.cut, -1, 107); k.jog(1);
listen(1);
check('CUT switches a low-pass on, and far down it takes the high slice away', [k.clip.audioClipSettings().fType, loud(0) < full * 0.3], [1, true]);
k.turn(SHAPE.type, -1, 1);
check('OFF: as it was', listen(1), on);
k.jog(-1);

/* HOLD: a held slice goes round until it is let go. */
k.turn(PLAY.rtrg, 1, HOLD);
k.clearHeard(); k.note(PAD.slice(5), true); k.run(80);
check('RTRG at HOLD: a held pad goes on past the end of its slice', k.sliceOfHz(k.pitchOf(k.heard.slice(-60))), 5);
k.note(PAD.slice(5), false); k.run(20); k.clearHeard(); k.run(10);
check('and ends when it is let go', k.pitchOf(k.heard), 0);
k.turn(PLAY.rtrg, -1, HOLD);

// ── locked on a step ────────────────────────────────────────────────────────
k.fresh(2, MODE.steps);                // two bars: a slice is longer than its step
k.tapSlice(6); k.tapStep(2); k.tapStep(10);
const lock = (page, knob, d, n) => { k.jog(page); k.holding(k.stepKey(2), () => { k.run(10); k.turn(knob, d, n); }); k.jog(-page); };
listen(2); const before = [loud(2), loud(10)];
lock(0, PLAY.gain, -1, 12);
listen(2);
check('GAIN locked: half as loud on that step only', [near(loud(2) / before[0], 0.5), near(loud(10) / before[1], 1)], [true, true]);
k.tapCc(CC.undo);
for (const [d, n] of [[1, 7], [-1, 5]]) {
    lock(0, PLAY.pitch, d, n);
    const there = listen(2, { shift: d * n })[2], here = listen(2)[10];
    check(`PITCH locked ${d * n} half steps: every turn counts`, [there, here], [6, 6]);
    k.tapCc(CC.undo);
}
/* At once: the engine does not know yet which step is held. */
const seven = (keys) => {
    for (const key of keys) k.note(key, true);
    k.run(2); k.note(PLAY.pitch, true, 127);
    for (let i = 0; i < 7; i++) { k.cc(71 + PLAY.pitch, 1); k.run(5); }
    k.midi(0x90, PLAY.pitch, 0);
    for (const key of keys) k.note(key, false);
    k.run(6);
};
for (const [what, keys, on] of [['a step just pressed', [2], [2]], ['two steps held', [2, 10], [2, 10]]]) {
    seven(keys.map(k.stepKey));
    const h = listen(2, { shift: 7 });
    check(`PITCH turned with ${what}: every turn counts`, on.map((s) => h[s]), on.map(() => 6));
    k.tapCc(CC.undo);
}
lock(1, SHAPE.size, -1, 10);
listen(2);
check('SIZE locked: shorter on that step only', [ms(2) < 70, ms(10) > 100], [true, true]);
k.tapCc(CC.undo);
listen(2);
check('Undo takes a lock off', [near(loud(2) / before[0], 1), ms(2) > 100], [true, true]);
lock(0, PLAY.pitch, 1, 12);
k.holdingCc(CC.del, () => { k.note(PLAY.pitch, true, 127); k.run(3); k.midi(0x90, PLAY.pitch, 0); });
check('Delete + a knob clears its locks, not the clip', listen(2), pattern(2, [[2, 6], [10, 6]]));

// ── around the clip ─────────────────────────────────────────────────────────
k.fresh(1, MODE.steps);
k.tapSlice(6); k.tapStep(2); k.tapSlice(9); k.tapStep(10);
const steps = pattern(1, [[2, 6], [10, 9]]);
for (const bpm of [80, 174]) {
    k.engineSet('cmd', `bpm ${bpm * 100}`); k.run(10);
    const h = listen(1, { shift: 12 * Math.log2(bpm / 120) });
    check(`at ${bpm} BPM the slices stay on their steps`, h, steps);
}
k.engineSet('cmd', 'bpm 12000'); k.run(10);
k.tapCc(CC.loop); if (k.seqState.loopMode) k.tapCc(CC.loop);
check('Loop pressed and left changes nothing', listen(1), steps);
k.engineSet('cmd', 'mute 0 1'); k.run(10);
const muted = listen(1);
k.engineSet('cmd', 'mute 0 0'); k.run(10);
check('muted it is silent, and then as before', [muted, listen(1)], [pattern(1, []), steps]);

k.loadWav(k.wavFile('other.wav', 1, 120, { hz: (n) => k.sliceHz(15 - n) }));
check('another file: its sound on the same steps', listen(1), pattern(1, [[2, 9], [10, 6]]));
k.tapCc(CC.undo); k.run(30);
check('Undo: the first file again', listen(1), steps);
{
    const bad = k.wavFile('bad.wav', 1);
    writeFileSync(join(k.root, 'fs', bad), 'this is no sound');
    let said = '';
    try { k.loadWav(bad); } catch (e) { said = e.message; }
    check('a file that is no sound is refused', /aload: \d+:(notwav|format|empty)/.test(said), true);
    check('and the clip stays', [k.notes(), listen(1)], ['2:42 10:45', steps]);
}
k.done();
