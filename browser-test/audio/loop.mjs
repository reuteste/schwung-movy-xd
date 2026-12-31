/* LOOP: the part of the recording that plays, its jumps and its knobs. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, seq, listen } = k;
k.boot();
const ALL = seq(0, 16);

k.fresh(1);
check('one bar plays its sixteen slices in order, round and round', listen(2), [...ALL, ...ALL]);
for (const bars of [2, 4]) {
    k.fresh(bars);
    check(`${bars} bars keep their length`, k.seqState.lenSteps, bars * 16);
    check('and each slice lasts as many sixteenths', listen(bars), ALL.flatMap((n) => new Array(bars).fill(n)));
}

k.fresh(1);
k.tapNote(PAD.fn(0));
check('a half: the first eight', listen(1), [...seq(0, 8), ...seq(0, 8)]);
k.tapSlice(4);
check('a slice pad moves the start and keeps the length', listen(1), [...seq(4, 8), ...seq(4, 8)]);
k.holding(PAD.slice(2), () => k.tapSlice(5));
check('two slice pads: from one to the other', listen(1), [2, 3, 4, 5, 2, 3, 4, 5, 2, 3, 4, 5, 2, 3, 4, 5]);
k.tapNote(PAD.fn(1));
check('twice as long', listen(1), [...seq(2, 8), ...seq(2, 8)]);
k.holdingCc(CC.shift, () => k.tapNote(PAD.fn(0)));
check('Shift: a quarter', listen(1), new Array(8).fill([2, 3]).flat());
k.tapNote(PAD.fn(2));
check('ALL: the whole recording', listen(1), ALL);
k.tapNote(PAD.fn(3));
check('REV plays it backwards', listen(2), [...ALL].reverse().concat([...ALL].reverse()));
k.tapNote(PAD.fn(3));
check('and forwards again', listen(1), ALL);

/* An eighth held: it goes round, and the clip plays on where it would be. */
k.clearHeard(); k.play(); k.fromTheTop();
k.runTo(4); k.note(PAD.lane(1), true);
k.runTo(10); k.note(PAD.lane(1), false);
k.runTo(16);
{
    const h = k.bySixteenth().map((x) => k.sliceOfHz(x.hz));
    check('an eighth held goes round its two slices', [...new Set(h.slice(5, 10))].sort(), [2, 3]);
    check('let go, the clip is where it would have been', h.slice(11, 16), seq(11, 5));
}
k.stop();

/* Jumps on steps, by both gestures, on the second bar too. */
k.fresh(2);
k.holding(k.stepKey(4), () => k.tapSlice(12));
k.toBar(1);
k.holding(k.stepKey(8), () => k.tapSlice(0));
{
    const want = ALL.flatMap((n) => [n, n]);
    want[4] = 12; want[24] = 0;
    check('a jump on a step of each bar, and the clip goes on in time', listen(2), want);
}
k.holdingCc(CC.del, () => k.tapSlice(12));
check('Delete + the place clears that jump, and only it', [k.notes(), k.seqState.lenSteps], ['24:36', 32]);
k.tapCc(CC.undo);
check('Undo brings it back', k.notes(), '4:48 24:36');

/* The knobs of PLAY. Two bars: a slice lasts two sixteenths, one when pitched. */
k.fresh(2);
k.turn(k.PLAY.pitch, 1, 12);
check('PITCH up an octave reads twice as fast, as tape does', listen(2, { shift: 12 }), [...ALL, ...ALL]);
k.turn(k.PLAY.pitch, -1, 12);
check('and back', listen(2), ALL.flatMap((n) => [n, n]));
k.fresh(1);
k.engineSet('cmd', 'bpm 9000'); k.run(10);
check('a slower tempo stays on the steps, deeper (tape)', listen(1, { shift: 12 * Math.log2(0.75) }), ALL);
k.openPages(); k.jog(1); k.turn(k.SHAPE.warp, 1, 1);
check('WARP, on the page SHAPE, is on', k.clip.audioClipSettings().warp, 1);
check('and keeps the pitch', listen(1), ALL);
k.done();
