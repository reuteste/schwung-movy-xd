/* Issue 5, as its reporter had it: a short recording that is no loop, a pattern
 * of ten steps, and then the mode pads, the length pads and the knobs. Each
 * mode has steps of its own; only what is meant to change a step does. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, KNOB, seqState } = k;
const C = k.colors, MODES = [MODE.loop, MODE.oneShot, MODE.steps, MODE.hits];
const NAMES = ['LOOP', 'KEYS', 'SLICE', 'SLICE at the hits'];
k.boot();

/** The pattern `n` steps long, as LENGTH on the clip page has it. */
const length = (n) => { k.engineSet('cmd', `clen 0 ${n}`); k.run(20); };
/** The step row of every bar of the clip: W a step of the row's lane, g another,
 *  x one that plays nothing, - empty, and nothing outside. */
function row() {
    const say = { [C.C_WHITE]: 'W', [C.C_LIGHTGREY]: 'g', [C.C_DARKGREY]: 'x', [C.C_BLACK]: '' }, was = seqState.barOffset;
    let out = '';
    for (let b = 0; b * 16 < seqState.lenSteps; b++) { k.toBar(b); k.run(10); for (let i = 0; i < 16; i++) out += say[k.leds[k.stepKey(i)]] ?? '-'; }
    k.toBar(was); k.run(6);
    return out;
}
/** Which steps are lit; `cut` with those that have no slice told apart. */
const lit = (r) => [...r].map((c) => (c === '-' || c === 'x' ? c : 'o')).join('');
const steps = () => ({ notes: k.notes(), len: Number(k.field('len')), shown: seqState.lenSteps, row: lit(row()) });
/** What each step of the pattern or loop sounds like. */
const heard = () => { const n = Number(k.field('len')); return k.listen(Math.ceil(n / 16)).slice(0, n).join(' '); };
const press = (m) => { k.setMode(m); if (m === MODE.hits) k.until('the hits', () => k.field('ahs') !== ''); k.run(20); };

for (const secs of [1.1, 2.6, 4.3]) {
    k.stop(); k.engineSet('cmd', 'clipsel 0 0;clipdel 0 0;bpm 12000'); k.run(20);
    if (k.types.trackType(0) !== 'audio') k.audioTrack();
    k.loadWav(k.wavFile(`field${secs}.wav`, secs / 2, 120, { cuts: [0, 3, 6, 9], gate: 0.85 }));
    const whole = k.clip.audioRegionLen();

    /* Something of its own in each. */
    press(MODE.steps);
    for (const [s, n] of [[0, 3], [2, 8], [4, 1], [6, 12]]) { k.tapSlice(n); k.tapStep(s); }
    length(10);
    k.holding(k.stepKey(2), () => { k.run(10); k.turn(KNOB.pitch, -1, 4); });
    press(MODE.oneShot);
    check(`${secs} s, a first time in KEYS: no step is taken over`, [k.notes(), seqState.lenSteps], ['', 10]);
    k.tapSlice(0); k.tapStep(1); k.tapSlice(12); k.tapStep(5);
    length(7);
    press(MODE.loop);
    check('  nor in LOOP, and the loop is the recording', [k.notes(), seqState.lenSteps, k.clip.audioRegionLen()], ['', whole, whole]);
    k.toBar(0); k.holding(k.stepKey(3), () => k.tapSlice(9));
    const want = {};
    for (const m of MODES) { press(m); want[m] = { ...steps(), heard: heard() }; }
    check('  each has its own', MODES.map((m) => [want[m].notes, want[m].len]), [['3:45', whole], ['1:48 5:60', 7], ...new Array(2).fill(['0:39 2:44 4:37 6:48', 10])]);

    // ── every switch, stopped and while it plays ────────────────────────────
    for (const from of MODES) for (const to of MODES) {
        if (from === to) continue;
        press(from); press(to);
        check(`  ${NAMES[from]} to ${NAMES[to]}: its steps, length, lights and sound`, { ...steps(), heard: heard() }, want[to]);
        press(from);
        k.clearHeard(); k.play(); k.fromTheTop();
        k.runTo(5); k.tapNote(PAD.mode(to === MODE.hits ? 3 : to === MODE.steps && from === MODE.hits ? 3 : to));
        k.runTo(8);
        const mode = k.modeNow();
        k.runTo(50);
        const at = want[to].heard.split(' '), wrong = k.bySixteenth(20).filter((x) => x.step < 48 && String(k.sliceOfHz(x.hz)) !== at[x.step % want[to].len]).map((x) => `${x.step}: ${k.sliceOfHz(x.hz)}`);
        k.stop();
        /* A hit that started before is still heard, so from the 20th on. KEYS
         * sounds an octave up on one of its steps, which is no slice. */
        check('    while it plays too, on the beat', [mode, to === MODE.oneShot ? [] : wrong], [to, []]);
    }

    // ── what is not meant to touch a step does not ──────────────────────────
    for (const m of [MODE.oneShot, MODE.steps, MODE.hits]) {
        const touched = [];
        const acts = [...[0, 1, 2, 3].map((n) => ['pad ' + ['/2', 'x2', 'ALL', 'REV'][n], () => k.tapNote(PAD.fn(n))]), ['a rate pad', () => k.tapNote(PAD.lane(2))], ['a pad', () => k.tapSlice(0)],
                      ...Object.entries(KNOB).flatMap(([n, knob]) => [1, -1].map((d) => [`${n} ${d > 0 ? 'right' : 'left'}`, () => k.turn(knob, d, 3)]))];
        press(m);
        for (const [what, act] of acts) {
            act(); k.run(20);
            const all = ({ notes, len, shown, row }) => JSON.stringify([notes, len, shown, row.replaceAll('x', 'o')]), s = steps();
            if (all(s) !== all(want[m])) { touched.push(what, s); break; }
        }
        check(`  ${NAMES[m]}: no pad and no knob takes a step or cuts the pattern`, touched, []);
        k.stop();
    }
}

// ── Undo, and two mode pads within one 1/16 ─────────────────────────────────
k.fresh(1, MODE.steps);
k.tapSlice(6); k.tapStep(2); length(10);
k.tapNote(PAD.mode(1)); k.run(10);
k.tapCc(CC.undo); k.run(20);
check('Undo of a switch: the mode, its steps and its length', [k.modeNow(), k.notes(), seqState.lenSteps], [MODE.steps, '2:42', 10]);
k.holdingCc(CC.shift, () => k.tapCc(CC.undo)); k.run(20);
check('and Redo', [k.modeNow(), k.notes(), seqState.lenSteps], [MODE.oneShot, '', 10]);
k.setMode(MODE.steps);
k.play(); k.run(20);
for (const n of [1, 0, 2, 0, 1, 2]) { k.note(PAD.mode(n), true); k.run(1); k.note(PAD.mode(n), false); }
k.run(40); k.stop();
check('six mode pads in a row while it plays: where the last one goes', [k.modeNow(), k.notes(), seqState.lenSteps], [MODE.steps, '2:42', 10]);

// ── few hits: silent, but shown ─────────────────────────────────────────────
k.fresh(1, MODE.steps, { name: 'few', cuts: [0, 5, 9], gate: 0.8 });
for (const [s, n] of [[0, 0], [3, 2], [6, 7], [9, 12]]) { k.tapSlice(n); k.tapStep(s); }
const sixteen = row();
press(MODE.hits);
check('at three hits two of four steps have no slice: dark, not gone', [sixteen, row(), k.notes()], ['g--g--g--W------', 'g--W--x--x------', '0:36 3:38 6:43 9:48']);
k.tapStep(6); k.run(10);
check('a tap gives such a step the last slice there is', [row()[6], k.notes()], ['W', '0:36 3:38 6:38 9:48']);
k.tapCc(CC.undo); k.run(10);
press(MODE.steps);
check('cut in sixteen again they all play', row(), sixteen);

// ── the bar on screen ───────────────────────────────────────────────────────
k.fresh(2);
k.toBar(1); k.tapSlice(15); k.run(10);
check('LOOP cut to its last sixteenth: the bar with the loop is on screen', [seqState.lenSteps, seqState.barOffset, Math.floor(seqState.loopStart / 16)], [2, 1, 1]);
k.tapSlice(0); k.run(10);
k.toBar(1); k.tapNote(PAD.fn(0)); k.run(10);
check('halved: back on the first bar, not on a dark one', [seqState.lenSteps, seqState.barOffset], [16, 0]);
k.done();
