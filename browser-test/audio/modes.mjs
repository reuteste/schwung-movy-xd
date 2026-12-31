/* Another mode, in every state a clip can be in: nothing hangs, nothing plays
 * at a pitch the recording does not have, and the way back is as it was. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, seq, listen, pattern } = k;
k.boot();
const NAMES = ['LOOP', 'ONE-SHOT', 'STEPS', 'HITS'];
const ALL = seq(0, 16);
/** Sounds that are neither a slice at its own pitch nor, once the notes are
 *  keys, the recording's start at the pitch of one. */
const strange = (keys) => k.bySixteenth().filter((x) => Number.isNaN(k.sliceOfHz(x.hz)) && !keys.some((p) => Math.abs(x.hz / (k.sliceHz(0) * 2 ** ((p - 48) / 12)) - 1) < 0.04))
    .map((x) => `${x.step}:${Math.round(x.hz)} Hz`);
const silent = () => { k.run(40); return k.heard.slice(-60).every((b) => b.peak < 200); };

for (const from of [0, 1, 2, 3]) for (const to of [0, 1, 2, 3]) {
    if (from === to) continue;
    const name = `${NAMES[from]} to ${NAMES[to]}`;
    k.fresh(1, from, { name: 'gated', gate: 0.8 });
    if (from >= 2) { k.until('16 slices', () => k.clip.audioClipSettings().slices === 16); k.tapSlice(5); k.tapStep(2); k.tapSlice(9); k.tapStep(10); }
    const notes = k.notes(), was = listen(1);

    // while it plays, a pad held across the change
    k.clearHeard(); k.play(); k.fromTheTop();
    k.runTo(6);
    const pad = from === 0 ? PAD.lane(2) : PAD.slice(0);
    k.note(pad, true); k.run(3);
    k.tapNote(PAD.mode(to));
    k.runTo(12);
    k.note(pad, false);
    k.runTo(40);
    check(`${name} while it plays, a pad held: the mode`, k.clip.audioClipMode(), to);
    check('  every sound is a slice at its own pitch', strange(to === MODE.oneShot || from === MODE.oneShot ? notes.split(' ').filter(Boolean).map((x) => Number(x.split(':')[1])) : []), []);
    k.stop();
    check('  and it stops', silent(), true);
    k.setMode(from);
    if (from === 3) k.until('16 slices', () => k.clip.audioClipSettings().slices === 16);
    check('  the way back: the same notes', k.notes(), notes);
    check('  and the same sound', listen(1), was);
}

/* A pad let go in another mode is not still held for the lights. */
k.fresh(1, MODE.oneShot);
k.tapSlice(5); k.tapStep(2);
k.note(PAD.slice(0), true); k.run(12);
check('a key held: the step of another note is grey', k.leds[k.stepKey(2)], k.colors.C_LIGHTGREY);
k.tapNote(PAD.mode(MODE.steps)); k.note(PAD.slice(0), false); k.run(12);
k.tapSlice(5); k.tapStep(6); k.run(12);
check('STEPS, the key let go: the slice picked is white', k.leds[k.stepKey(6)], k.colors.C_WHITE);

/* STEPS and HITS share their notes; the part comes back with LOOP. */
k.fresh(1);
k.tapNote(PAD.fn(0)); k.tapSlice(4);
const part = [k.clip.audioRegionStart(), k.clip.audioRegionLen()];
check('a part of the recording', part, [4, 8]);
k.setMode(MODE.steps);
k.tapSlice(0); k.tapStep(0); k.tapSlice(15); k.tapStep(4);
{
    const h = listen(1);
    check('STEPS cuts that part: its first slice is where the part begins', h[0], 4);
}
k.setMode(MODE.loop);
check('LOOP again: the part is the same', [k.clip.audioRegionStart(), k.clip.audioRegionLen()], part);
k.done();
