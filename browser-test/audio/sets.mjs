/* Clips beside each other, Undo, and the Set closed and opened again. */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, seq, listen, pattern } = k;
const ALL = seq(0, 16);
const select = (slot) => { k.tapCc(CC.session); k.tapNote(PAD.clip(slot)); if (k.seqState.sessionMode) k.tapCc(CC.session); k.run(20); };
const everything = () => ({ notes: [0, 1, 2].map((s) => k.notes(0, s)), clip: k.field('acl'), type: k.types.trackType(0) });

if (process.argv[2] === 'again') {
    k.boot();
    k.until('the takes', () => k.field('acl') !== '');
    k.run(200);
    check('opened again: every clip and setting', everything(), JSON.parse(process.argv[3]));
    check('the STEPS clip sounds as before', listen(1), JSON.parse(process.argv[4]));
    k.toBar(0); k.tapSlice(1); k.tapStep(1);
    check('and its steps go on', listen(1)[1], 1);
    k.done();
}

k.boot();
k.fresh(1, MODE.steps);
k.tapSlice(4); k.tapStep(0); k.tapSlice(9); k.tapStep(6);
const first = pattern(1, [[0, 4], [6, 9]]);
check('clip 1: a pattern of slices', listen(1), first);

/* Copy + clip, clip: the same, and then its own. */
k.tapCc(CC.session); k.holdingCc(CC.copy, () => { k.tapNote(PAD.clip(0)); k.tapNote(PAD.clip(1)); });
if (k.seqState.sessionMode) k.tapCc(CC.session);
select(1);
check('a copy has the notes', k.notes(0, 1), '0:40 6:45');
k.setMode(MODE.steps); k.tapSlice(2); k.tapStep(3);
check('an edit of the copy', k.notes(0, 1), '0:40 3:38 6:45');
check('leaves the first alone', k.notes(0, 0), '0:40 6:45');

/* Another recording in a third clip, and a launch between them. */
select(2);
k.loadWav(k.wavFile('third.wav', 1, 120, { hz: (n) => k.sliceHz(15 - n) }));
check('a LOOP clip with its own recording', listen(1), [...ALL].reverse());
select(0);
check('back to the first', listen(1), first);
k.clearHeard(); k.play(); k.fromTheTop();
k.runTo(4); k.tapCc(CC.session); k.tapNote(PAD.clip(2)); if (k.seqState.sessionMode) k.tapCc(CC.session);
k.runTo(33);
{
    const h = k.bySixteenth().map((x) => k.sliceOfHz(x.hz));
    check('launched while it plays: the first to the end of its bar', h.slice(5, 16), first.slice(5));
    check('then the third from its start', h.slice(16, 32), [...ALL].reverse());
}
k.stop();

/* Undo, a step at a time, back to the beginning and forth again. */
select(0);
k.fresh(1, MODE.steps);
const states = [k.notes()];
const edits = [
    () => { k.tapSlice(3); k.tapStep(2); }, () => { k.tapSlice(8); k.tapStep(2); },
    () => k.holding(k.stepKey(9), () => k.tapSlice(5)), () => k.holdingCc(CC.del, () => k.tapSlice(8)),
    () => k.holdingCc(CC.copy, () => { k.tapStep(9); k.tapStep(14); }),
];
for (const e of edits) { e(); states.push(k.notes()); }
check('five edits', states, ['', '2:39', '2:44', '2:44 9:41', '9:41', '9:41 14:41']);
const back = [];
for (let i = 0; i < edits.length; i++) { k.tapCc(CC.undo); k.run(8); back.push(k.notes()); }
check('Undo takes them back one by one', back, states.slice(0, -1).reverse());
const forth = [];
for (let i = 0; i < edits.length; i++) { k.holdingCc(CC.shift, () => k.tapCc(CC.undo)); k.run(8); forth.push(k.notes()); }
check('Shift + Undo puts them on again', forth, states.slice(1));

/* A lock, a part, a pitch: then closed, and opened by another process. */
k.holding(k.stepKey(9), () => { k.run(10); k.turn(k.PLAY.pitch, -1, 5); k.turn(k.PLAY.start, 1, 30); k.turn(k.PLAY.rtrg, 1, 3); });
k.turn(k.PLAY.gain, -1, 6); k.turn(k.PLAY.rtim, 1, 7);
const now = everything(), sound = listen(1);
k.run(900);                            // the autosave
globalThis.onUnload?.();
k.run(20); k.until('the save', () => /dirty=0/.test(k.engineGet('set') ?? ''));
k.run(200);
try {
    console.log(execFileSync(process.execPath, [fileURLToPath(import.meta.url), 'again', JSON.stringify(now), JSON.stringify(sound)],
        { env: { ...process.env, KIT_ROOT: k.root }, encoding: 'utf8' }).trimEnd());
} catch (e) { console.log(e.stdout); check('the Set opened again', 'failed', 'passed'); }
k.done();
