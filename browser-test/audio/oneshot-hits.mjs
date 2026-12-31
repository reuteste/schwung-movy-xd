/* ONE-SHOT, as one hit and as a keyboard; HITS, cut where the hits are. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, seq, listen, pattern } = k;
k.boot();
const ALL = seq(0, 16);

k.fresh(1, MODE.oneShot);
check('ONE-SHOT without notes plays the part once', listen(2), [...ALL, ...new Array(16).fill(-1)]);
k.tapNote(PAD.fn(0));
check('half of it, once', listen(1), [...seq(0, 8), ...new Array(8).fill(-1)]);

/* Two bars: a slice lasts two sixteenths, so an octave up still has a pitch
 * of its own on each one. */
k.fresh(2, MODE.oneShot);
const key = (n) => { k.clearHeard(); k.tapSlice(n, 20); k.run(5); return Math.round(12 * Math.log2(k.pitchOf(k.heard.slice(0, 40)) / k.sliceHz(0))); };
check('each pad is a half step above the last', ALL.map(key), ALL);
k.tapSlice(0); k.tapStep(0); k.tapSlice(12); k.tapStep(8);
k.toBar(1); k.tapSlice(7); k.tapStep(4);
check('keys on steps', k.notes(), '0:48 8:60 20:55');
{
    const at = (shift) => listen(2, { shift });
    check('C3 at its own pitch, for a sixteenth', at(0).slice(0, 3), [0, -1, -1]);
    check('an octave up', at(12)[8], 0);
    check('a fifth up, on the second bar', at(7)[20], 0);
}
k.holding(k.stepKey(4), () => k.tapSlice(3));
check('another key on a held step takes its place', k.notes(), '0:48 8:60 20:51');
k.tapStep(4);
check('a tap clears the step, as on a synth track', k.notes(), '0:48 8:60');

/* HITS. Uneven hits: a slice runs from its hit to the next. */
const cuts = [0, 3, 4, 8, 10, 11, 14];
k.fresh(1, MODE.hits, { name: 'hits', cuts, gate: 0.7 });
k.until('the hits', () => k.field('ahs') !== '');
check('one slice a hit', k.field('ahs').length / 4, cuts.length);
const lit = ALL.filter((n) => k.leds[PAD.slice(n)] !== k.colors.C_BLACK && k.leds[PAD.slice(n)] !== 0);
check('and a pad for each', lit.length, cuts.length);
const pressed = (n) => { k.clearHeard(); k.tapSlice(n, 4); k.run(60); return k.sliceOfHz(k.pitchOf(k.heard)); };
check('each pad plays its hit', cuts.map((_, n) => pressed(n)), cuts.map((_, n) => n));
k.tapSlice(3); k.tapStep(2); k.tapSlice(6); k.tapStep(13);
check('hits on steps, each to its end', listen(1), pattern(1, [[2, 3], [13, 6]], 2));
k.tapSlice(5);
check('the row edits the hit picked last', k.seqState.watchLane, 36 + 5);
k.holdingCc(CC.del, () => k.tapSlice(12));
check('Delete + a pad past the last hit does nothing', [k.notes(), k.seqState.lenSteps], ['2:39 13:42', 16]);
k.holdingCc(CC.del, () => k.tapNote(PAD.lane(3)));
check('nor does Delete + a rate pad', [k.notes(), k.seqState.lenSteps], ['2:39 13:42', 16]);
k.done();
