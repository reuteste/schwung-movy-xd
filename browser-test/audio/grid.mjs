/* The two pad grids of an AUDIO track, pad by pad in every mode: what a pad
 * does, that its light says so, and that a dark one does nothing. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, KNOB, seq } = k;
const ALL = seq(0, 16), C = k.colors, UP = 55, DOWN = 54;
const CUTS = [0, 4, 6, 12];
k.boot();

const settings = () => { const c = k.clip.audioClipSettings(); return [k.modeNow(), k.clip.audioRegionStart(), k.clip.audioRegionLen(), c.reverse, k.notes(), k.field('len')].join(); };
const lights = (pads) => pads.map((p) => k.leds[p] ?? 0);
const LEFT = ALL.map(PAD.slice), LANES = seq(0, 8).map(PAD.lane), FNS = seq(0, 4).map(PAD.fn), MODES = seq(0, 4).map(PAD.mode);
check('the two grids are the 32 pads, each once', [...LEFT, ...LANES, ...FNS, ...MODES].sort((a, b) => a - b), seq(68, 32));
check('the left one counts as a drum rack does: from the bottom left, four a row', [0, 3, 4, 15].map(PAD.slice), [68, 71, 76, 95]);

/** What a held pad sounds like, its pitch in half steps above slice 1's. */
const sound = (pad, ticks = 16) => { k.clearHeard(); k.note(pad, true); k.run(ticks); const hz = k.pitchOf(k.heard.slice(4, ticks * 4 - 24)); k.note(pad, false); k.run(24); return hz ? Math.round(12 * Math.log2(hz / 300) * 10) / 10 : null; };
const near = (a, b) => a.length === b.length && a.every((x, i) => x !== null && Math.abs(x - b[i]) < 0.35) ? 'as said' : a.join();
const RATES = [96, 48, 24, 12, 64, 32, 16, 8];   // 1/4 1/8 1/16 1/32, and the same as triplets
/** What each of the eight lane pads strikes, with pad 1 held: ticks between strikes. */
function rates() {
    return LANES.map((lane) => {
        k.stop(); k.run(30); k.clearHeard(); k.play(); k.fromTheTop();
        k.runTo(1); k.note(lane, true); k.note(PAD.slice(0), true); k.runTo(20);
        const on = new Set();
        for (let i = 1; i < k.heard.length; i++) if (k.heard[i].tick > 72 && k.heard[i].peak > 1500 && k.heard[i - 1].peak <= 1500) on.add(k.heard[i].tick);
        k.note(PAD.slice(0), false); k.note(lane, false); k.stop();
        const t = [...on], gaps = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
        const gap = gaps[gaps.length >> 1];
        return RATES.find((r) => Math.abs(r - gap) <= 1) ?? gap;   // heard in blocks of half a tick
    });
}

// ── what is the same in every mode: the right grid's upper half ─────────────
for (const [name, mode] of [['LOOP', 0], ['KEYS', 1], ['SLICE', 2], ['SLICE at hits', 3]]) {
    k.fresh(2, mode, { name: 'grid', cuts: CUTS, gate: 0.9 });
    if (mode === 3) k.until('the hits', () => k.field('ahs') !== '');
    const on = lights(MODES);
    check(`${name}: of LOOP, KEYS and SLICE its own pad is the bright one, HITS with it at the hits`, on, [[22, 108], [8, 80], [16, 96], [3, 70]].map(([b, d], i) => (i === Math.min(mode, 2) || (i === 3 && mode === 3) ? b : d)));
    const part = () => [k.clip.audioRegionStart(), k.clip.audioRegionLen()];
    const walk = [];
    for (const f of [0, 0, 1, 2]) { k.tapNote(PAD.fn(f)); k.run(8); walk.push(part()[1]); }
    k.holdingCc(CC.shift, () => k.tapNote(PAD.fn(0))); walk.push(part()[1]);
    k.holdingCc(CC.shift, () => k.tapNote(PAD.fn(1))); walk.push(part()[1]);
    check('  half, half, twice, all of it, with Shift a quarter and four times', walk, [16, 8, 16, 32, 8, 32]);
    k.tapNote(PAD.fn(3)); const rev = [k.clip.audioClipSettings().reverse, k.leds[PAD.fn(3)]];
    k.tapNote(PAD.fn(3)); rev.push(k.clip.audioClipSettings().reverse);
    check('  REV on, lit, and off', rev, [true, 26, false]);
}

// ── LOOP ────────────────────────────────────────────────────────────────────
k.fresh(2); k.toBar(0);
k.tapNote(PAD.fn(0));
check('LOOP: the pads of the part that plays are lit, the others dim', lights(LEFT), ALL.map((n) => (n < 8 ? C.trackColor(0) : C.trackColorDim(0))));
check('  each moves the part to its sixteenth of the recording, as long as before while there is room', ALL.map((n) => { k.tapSlice(n); k.run(6); return [k.clip.audioRegionStart(), k.clip.audioRegionLen()].join('+'); }),
    ALL.map((n) => [2 * n, Math.min(16, 32 - 2 * n)].join('+')));
k.tapSlice(0); k.run(6);
check('  back on the first: all of its length again', k.clip.audioRegionLen(), 16);
k.tapNote(PAD.fn(2));
const eighths = LANES.map((lane) => {
    k.clearHeard(); k.play(); k.fromTheTop();
    k.runTo(2); k.note(lane, true); k.runTo(14); k.note(lane, false); k.stop(); k.run(20);
    return [...new Set(k.bySixteenth().filter((x) => x.step >= 5 && x.step < 13).map((x) => k.sliceOfHz(x.hz)))].sort((a, b) => a - b).join('-');
});
check('  the eight lower pads each hold an eighth of it', eighths, seq(0, 8).map((n) => `${2 * n}-${2 * n + 1}`));

/* While a step is held they are the 16 places of the part, and lit as those. */
k.fresh(2); k.tapNote(PAD.fn(0)); k.toBar(0);
const asPlaces = (body = () => {}) => { let r; k.holding(k.stepKey(4), () => { k.run(10); body(); r = lights(LEFT); }); return r; };
k.holding(k.stepKey(4), () => k.tapSlice(12));
check('  a step held, a pad: its place in the part, here half the recording', [k.notes(), k.listen(1)[4]], ['4:48', 6]);
check('  and the pads are lit so, the one picked last bright', asPlaces(), ALL.map((n) => (n === 12 ? C.trackColor(0) : C.trackColorDim(0))));
check('  let go they are the recording\'s again, white where it plays from', lights(LEFT), ALL.map((n) => (n === 0 ? C.C_WHITE : n < 8 ? C.trackColor(0) : C.trackColorDim(0))));
k.fresh(2, MODE.loop, { name: 'grid', cuts: CUTS, gate: 0.9 }); k.turn(KNOB.slices, 1, 5);
k.until('the hits', () => k.cuts.audioHitStarts().length === CUTS.length);
k.tapNote(PAD.fn(0)); k.run(20);
check('  a part with three of four hits: three places', asPlaces().map((c) => c !== 0), ALL.map((n) => n < 3));
check('  and four parts of the recording', lights(LEFT).map((c) => c !== 0), ALL.map((n) => n < 4));

// ── KEYS ────────────────────────────────────────────────────────────────────
k.fresh(2, MODE.oneShot, { name: 'grid1', cuts: [0] });
check('KEYS: a half step up a pad, from C3 as recorded', near(LEFT.map((p) => sound(p)), ALL), 'as said');
const keys = () => lights(LEFT).map((c, n) => (c === C.trackColor(0) ? n : -1)).filter((n) => n >= 0);
check('  the Cs are lit', keys(), [0, 12]);
k.tapCc(UP);
check('  Octave up: the grid is an octave higher', near(LEFT.slice(0, 4).map((p) => sound(p, 50)), seq(12, 4)), 'as said');
k.tapCc(DOWN); k.tapCc(DOWN);
check('  and down an octave lower', near(LEFT.slice(0, 4).map((p) => sound(p, 100)), seq(-12, 4)), 'as said');
k.tapCc(UP);
k.fresh(1, MODE.oneShot, { name: 'tick', cuts: [0, 0.2], hz: (n) => (n ? 0 : 600) });
check('  the eight lower pads repeat a key: 1/4 to 1/32, below them as triplets', rates(), RATES);

// ── SLICE ───────────────────────────────────────────────────────────────────
k.fresh(2, MODE.steps, { name: 'plain2' });
check('SLICE: pad n is slice n', near(LEFT.map((p) => sound(p)), ALL.map((n) => 4 * n)), 'as said');
check('  the one pressed last is the bright one', lights(LEFT).map((c) => c === C.trackColor(0)), ALL.map((n) => n === 15));
const before = settings();
k.tapCc(UP); k.tapCc(DOWN); k.tapCc(DOWN);
check('  Octave changes neither clip nor grid', [settings() === before, near([sound(PAD.slice(0)), sound(PAD.slice(15))], [0, 60])], [true, 'as said']);
k.tapCc(UP);
k.fresh(1, MODE.steps, { name: 'tick2', gate: 0.25 });
check('  the eight lower pads repeat a slice', rates(), RATES);

/* At the hits: as many pads as there are slices, and none for the rest. */
for (const mode of [MODE.hits, MODE.loop]) {
    k.fresh(2, mode, { name: 'grid', cuts: CUTS, gate: 0.9 });
    if (mode === MODE.loop) k.turn(KNOB.slices, 1, 5);
    k.until('the hits', () => k.cuts.audioHitStarts().length === CUTS.length);
    k.run(20);
    check(`${mode ? 'SLICE' : 'LOOP'} at four hits: four pads`, lights(LEFT).map((c) => c !== 0), ALL.map((n) => n < 4));
    const was = settings();
    check('  the dark ones are silent and change nothing', [LEFT.slice(4).map((p) => sound(p)).filter((x) => x !== null), settings() === was], [[], true]);
    if (mode) check('  the others are the hits', near(LEFT.slice(0, 4).map((p) => sound(p)), [0, 4, 8, 12]), 'as said');
}
/* And without a recording there is nothing to press. */
k.stop(); k.engineSet('cmd', 'clipsel 0 0;clipdel 0 0'); k.run(30);
check('an empty clip: every pad is dark', [...new Set(lights(seq(68, 32)))], [0]);
const empty = settings();
for (const p of seq(68, 32)) k.tapNote(p, 2);
check('  and does nothing', [settings() === empty, k.heard.slice(-200).every((b) => b.peak < 200)], [true, true]);
k.done();
