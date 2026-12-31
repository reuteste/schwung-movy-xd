/* STEPS: slices on the pads and on the steps, as on a drum track. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, listen, pattern } = k;
k.boot();
const ALL = k.seq(0, 16);

k.fresh(1, MODE.steps);
check('no steps, no sound', listen(1), pattern(1, []));
/** What one pad press sounds like: the slices heard, then silence. */
const pressed = (n, ticks = 4, after = 30) => {
    k.clearHeard(); k.tapSlice(n, ticks); k.run(after);
    const on = k.heard.filter((b) => b.peak > 200);
    return [k.sliceOfHz(k.pitchOf(on.slice(4, -8))), k.heard.slice(-20).every((b) => b.peak < 200)];
};
check('every pad plays its slice to its end, and only it', ALL.map((n) => pressed(n)), ALL.map((n) => [n, true]));

/* Issue 5: the slice lands on the step, on every bar, by every gesture. */
const gestures = {
    'pad, then step': (s, n) => { k.tapSlice(n); k.tapStep(s); },
    'step held, then pad': (s, n) => k.holding(k.stepKey(s), () => k.tapSlice(n)),
    'pad held, then step': (s, n) => k.holding(PAD.slice(n), () => k.tapStep(s)),
};
for (const bars of [1, 2, 4]) {
    for (const [name, put] of Object.entries(gestures)) {
        k.fresh(bars, MODE.steps);
        const on = [];
        for (let b = 0; b < bars; b++) {
            k.toBar(b);
            for (const [s, n] of [[0, 3 + b], [5, 14 - b], [10, 8], [15, b]]) { put(s, n); on.push([b * 16 + s, n]); }
        }
        check(`${bars} bar${bars > 1 ? 's' : ''}, ${name}: on its step`, k.notes(), on.map(([s, n]) => `${s}:${36 + n}`).join(' '));
        check('  and heard there, and nowhere else', listen(bars), pattern(bars, on));
    }
}

/* What a step holds. */
k.fresh(2, MODE.steps);
k.toBar(1);
k.tapSlice(4); k.tapStep(4);
k.tapSlice(8); k.tapStep(4);
check('another slice takes the place of the first', k.notes(), '20:44');
k.tapStep(4);
check('the same one again takes it off', k.notes(), '');
k.tapCc(CC.undo);
check('Undo puts it back', k.notes(), '20:44');
k.holdingCc(CC.del, () => k.tapStep(4));
check('Delete + step clears the step', k.notes(), '');
k.tapCc(CC.undo);
k.tapSlice(2); k.tapStep(0); k.tapStep(8);
check('three steps, two slices', k.notes(), '16:38 20:44 24:38');
k.run(12);
check('the row: this slice white, the other light grey',
    [0, 4, 8].map((s) => k.leds[k.stepKey(s)]), [k.colors.C_WHITE, k.colors.C_LIGHTGREY, k.colors.C_WHITE]);
k.holdingCc(CC.del, () => k.tapSlice(2));
check('Delete + pad clears that slice from the whole clip', [k.notes(), k.seqState.lenSteps], ['20:44', 32]);
check('and the bar stays', k.seqState.barOffset, 1);
k.tapCc(CC.undo);
k.holdingCc(CC.copy, () => { k.tapStep(4); k.tapStep(12); });
check('Copy: a step to another', k.notes(), '16:38 20:44 24:38 28:44');
check('all of it heard', listen(2), pattern(2, [[16, 2], [20, 8], [24, 2], [28, 8]]));

/* While it plays: entry lands where it is pressed, and sounds the next time. */
k.fresh(1, MODE.steps);
k.play(); k.run(25);
k.tapSlice(6); k.tapStep(3);
k.holding(k.stepKey(11), () => k.tapSlice(9));
check('entered while it plays', k.notes(), '3:42 11:45');
check('and it plays so', listen(1), pattern(1, [[3, 6], [11, 9]]));

/* A lock on a step. Two bars: a slice lasts two sixteenths, one when pitched. */
k.fresh(2, MODE.steps);
k.tapSlice(6); k.tapStep(3); k.tapStep(11);
k.holding(k.stepKey(3), () => { k.run(10); k.turn(k.PLAY.pitch, 1, 12); });
{
    const l = listen(2), up = listen(2, { shift: 12 });
    check('PITCH locked on a step: an octave up there', up[3], 6);
    check('and only there', l[11], 6);
}
k.tapCc(CC.undo);
check('Undo takes the lock back', listen(2), pattern(2, [[3, 6], [11, 6]]));

/* Note repeat: a rate pad and a slice. */
k.fresh(1, MODE.steps);
k.clearHeard(); k.play(); k.run(12);
k.note(PAD.lane(2), true); k.run(2); k.note(PAD.slice(5), true); k.run(60);
k.note(PAD.slice(5), false); k.run(2); k.note(PAD.lane(2), false); k.run(30);
{
    const h = k.bySixteenth().map((x) => k.sliceOfHz(x.hz));
    check('note repeat sounds the slice on every sixteenth', h.slice(3, 6), [5, 5, 5]);
    check('and ends when let go', h.slice(-1), [-1]);
}
k.stop();

/* Rec: pads played in land on the steps they were played on. */
k.fresh(1, MODE.steps);
k.clearHeard(); k.tapCc(CC.rec, 1); k.run(6); k.fromTheTop();
check('Rec starts the transport, a bar ahead', [k.seqState.playing, k.field('cin')], [true, '1']);
k.runTo(16 + 4); k.tapSlice(7, 4);
k.runTo(16 + 10); k.tapSlice(1, 4);
k.runTo(48);
k.tapCc(CC.rec, 1); k.stop();
check('recorded slices land on their steps', k.notes(), '4:43 10:37');
{
    /* Played a little late, so each rings a little into the next 1/16. */
    const h = listen(1);
    check('and are heard there', [h[4], h[10], h.filter((n, i) => n >= 0 && ![4, 5, 10, 11].includes(i))], [7, 1, []]);
}

/* A step plays what its pad plays: the whole slice, here a quarter long. */
{
    const sounding = (from = 0) => k.heard.slice(from).filter((b) => b.peak > 200).length * 128 / 44.1;
    const near = (a, b) => Math.abs(a - b) < 12;
    k.fresh(4, MODE.steps);
    k.clearHeard(); k.tapSlice(9, 2); k.run(80);
    const pad = sounding();
    k.tapStep(4);
    const step = () => { listen(1); return sounding(); };
    check('a tap on the pad plays the whole slice, a quarter', near(pad, 500), true);
    check('and so does its step', near(step(), pad), true);
    k.openPages(); k.turn(k.PLAY.rtrg, 1, 8);
    check('with RTRG at HOLD not less', near(step(), pad), true);
    k.turn(k.PLAY.rtrg, -1, 8); k.jog(1); k.turn(k.SHAPE.size, -1, 5);
    check('SIZE makes it shorter: 200 ms', near(step(), 200), true);
    k.turn(k.SHAPE.size, 1, 5); k.jog(-1);

    k.clearHeard(); k.play(); k.fromTheTop(); k.runTo(5); k.tapCc(CC.play, 1);
    const at = k.heard.length; k.run(80);
    check('Stop ends it', sounding(at) < 20, true);
    k.clearHeard(); k.tapSlice(9, 2); k.run(80);
    check('and leaves the pad as it was', near(sounding(), pad), true);

    k.tapSlice(3); k.tapStep(6);
    check('the next slice cuts it', listen(1), [-1, -1, -1, -1, 9, 9, 3, 3, 3, 3, -1, -1, -1, -1, -1, -1]);
}
k.done();
