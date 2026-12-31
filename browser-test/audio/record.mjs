/* Recording: Sample takes the input from the next bar on, and what plays back
 * stands where it was played. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, seq, listen, pattern } = k;
const SAMPLE = 118;
k.boot();
const ALL = seq(0, 16);

/** Play a tone a sixteenth into the input, a slice's pitch each: what a player
 *  who hears the music hears back `late` frames later. */
function perform(toStep, hz = (n) => k.sliceHz(n)) {
    while (k.now() < toStep * 24) { k.input(hz(Math.floor(k.now() / 24) % 16)); k.run(1); }
}
const press = () => k.tapCc(SAMPLE, 1);
/** Sample, pressed on 1/16 `at` while the player goes on. */
function pressAt(at, hz) { perform(at, hz); k.cc(SAMPLE, 127); perform(at + 1, hz); k.cc(SAMPLE, 0); }

k.audioTrack();
k.engineSet('cmd', 'bpm 12000'); k.run(10);
k.clearHeard(); press(); k.fromTheTop();
check('Sample starts the transport and waits for the bar', k.seqState.playing, true);
pressAt(16 + 8);                       // in the bar it records: it ends with it
perform(40);
k.input(0);
k.stop();
k.until('the take', () => k.clip.audioRegionLen() > 0 && (k.seqState.session[0].exist & 1) === 1);
k.run(40);
check('one bar is recorded', k.seqState.lenSteps, 16);
check('and plays back in time', listen(2), [...ALL, ...ALL]);

/* Again into the same clip: what was there is replaced, and Undo has it back. */
k.clearHeard(); press(); k.fromTheTop();
const down = (n) => k.sliceHz(15 - n);
pressAt(16 + 8, down); perform(40, down);
k.input(0); k.stop(); k.run(60);
check('recorded over: the new take plays', listen(1), [...ALL].reverse());
k.tapCc(CC.undo); k.run(40);
check('Undo: the first take again', listen(1), ALL);

/* STEPS on what was just recorded: the way of issue 5. */
k.setMode(MODE.steps);
k.tapSlice(6); k.tapStep(4); k.holding(k.stepKey(12), () => k.tapSlice(2));
check('its slices go on steps', listen(1), pattern(1, [[4, 6], [12, 2]]));

/* Two bars, REC LEN. */
k.engineSet('cmd', 'clipsel 0 1'); k.run(20);
k.engineSet('cmd', 'rlen 2'); k.run(20);
check('REC LEN is two bars', k.field('rlen'), '2');
k.clearHeard(); press(); k.fromTheTop();
perform(16 + 32 + 8);
k.input(0); k.stop(); k.run(60);
check('it ends by itself after two bars', k.seqState.lenSteps, 32);
check('and plays them', listen(2), [...ALL, ...ALL]);

k.done();
