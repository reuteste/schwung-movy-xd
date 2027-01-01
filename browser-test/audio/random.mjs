/* A player who presses everything, in any order: after each move the rules of
 * an audio track hold. `random.mjs [from] [to] [moves]`; a failure names its
 * seed and the moves before it, and is the same every time it is run alone. */
import * as k from './kit.mjs';
const { check, CC, PAD, MODE, seqState } = k;
const load = (p) => import('../../dist/esm/' + p);
const { audioStepsLane } = await load('seq/audio-steps-pads.js');
const { audioJumpLane } = await load('seq/audio-jump-pads.js');
const { anyStepHeld } = await load('seq/step-edit.js');
const { heldChordPitches } = await load('seq/router-pads.js');
const { resetUndoState } = await load('undo/state.js');
const { resetUndoGroups } = await load('undo/group.js');
const [from = 1, to = 6, moves = 90] = process.argv.slice(2).map(Number);

let seed = 0;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
const some = () => 2 + rnd(20);
const slot = (n) => { k.tapCc(CC.session); k.tapNote(PAD.clip(n)); if (seqState.sessionMode) k.tapCc(CC.session); };
/* [how often, name, what the hands do] */
const MOVES = [
    [8, 'pad', () => k.tapSlice(rnd(16), some())],
    [8, 'step', () => k.tapStep(rnd(16), 2 + rnd(12))],
    [6, 'step held + pad', () => { const s = k.stepKey(rnd(16)), p = PAD.slice(rnd(16)); k.note(s, true); k.run(some()); k.note(p, true); k.run(some()); const a = rnd(2) ? [p, s] : [s, p]; for (const n of a) { k.note(n, false); k.run(3); } }],
    [3, 'pad held + step', () => k.holding(PAD.slice(rnd(16)), () => k.tapStep(rnd(16)))],
    [3, 'mode', () => k.tapNote(PAD.mode(rnd(4)))],
    [2, 'length', () => k.tapNote(PAD.fn(rnd(4)))],
    [1, 'Shift + length', () => k.holdingCc(CC.shift, () => k.tapNote(PAD.fn(rnd(4))))],
    [2, 'lane + pad', () => { const l = PAD.lane(rnd(8)), p = PAD.slice(rnd(16)); k.note(l, true); k.run(3); k.note(p, true); k.run(10 + rnd(60)); const a = rnd(2) ? [p, l] : [l, p]; for (const n of a) { k.note(n, false); k.run(3); } }],
    [4, 'Right', () => k.tapCc(CC.right)], [3, 'Left', () => k.tapCc(CC.left)],
    [3, 'Play', () => k.tapCc(CC.play)], [2, 'Rec', () => k.tapCc(CC.rec)],
    [2, 'Undo', () => k.tapCc(CC.undo)], [1, 'Redo', () => k.holdingCc(CC.shift, () => k.tapCc(CC.undo))],
    [1, 'Delete + step', () => k.holdingCc(CC.del, () => k.tapStep(rnd(16)))],
    [1, 'Delete + pad', () => k.holdingCc(CC.del, () => k.tapSlice(rnd(16)))],
    [2, 'Copy a step', () => k.holdingCc(CC.copy, () => { k.tapStep(rnd(16)); k.tapStep(rnd(16)); })],
    [2, 'knob', () => k.turn(rnd(8), rnd(2) ? 1 : -1, 1 + rnd(6))],
    [2, 'lock', () => k.holding(k.stepKey(rnd(16)), () => { k.run(10); k.turn(rnd(8), rnd(2) ? 1 : -1, 3); })],
    [1, 'page', () => { k.openPages(); k.jog(rnd(2) ? 1 : -1); k.tapCc(CC.back); }],
    [2, 'clip', () => slot(rnd(3))],
    [1, 'other track, a pad held', () => { const p = PAD.slice(rnd(16)); k.note(p, true); k.run(4); k.tapCc(CC.tracks[1]); k.note(p, false); k.run(4); k.tapCc(CC.tracks[0]); }],
];
const all = MOVES.reduce((a, m) => a + m[0], 0);

/** The rules, as `[broken rule, what was seen]`, or null. */
function broken(last, had) {
    const held = [anyStepHeld() && 'a step', heldChordPitches().length > 0 && 'a pad', seqState.stepAutoMode && 'the step page'].filter(Boolean);
    if (held.length) return ['nothing is held once the hands are off', held.join()];
    if (seqState.sessionMode) return ['the view is the clip', 'Session'];
    const at = seqState.session[0].selected, m = k.modeNow();
    const notes = k.notes(0, at).split(' ').filter(Boolean).map((x) => x.split(':').map(Number));
    const len = Number(k.field('len')), first = Number(k.field('lstart'));
    if (seqState.lenSteps !== len) return ['the length on the screen is the clip\'s', `${seqState.lenSteps} for ${len}`];
    if (last === 'Delete + pad' && had && !len) return ['Delete + pad leaves the clip', 'it is gone'];
    if (len && seqState.barOffset > Math.ceil((first + len) / 16)) return ['the bar shown is one of the clip', `bar ${seqState.barOffset + 1} of ${len} steps`];
    const slices = Number(k.field('acl').split(',')[11]);
    const lane = m === MODE.oneShot ? -1 : m === MODE.loop ? audioJumpLane(0) : audioStepsLane(0);
    if (seqState.watchLane !== lane) return ['the row edits the pad picked last', `${seqState.watchLane} for ${lane}`];
    if (len && !seqState.playing && !seqState.loopMode) for (let i = 0; i < 16; i++) {
        const s = seqState.barOffset * 16 + i, on = notes.filter((x) => x[0] === s).map((x) => x[1]);
        if (s < first || s >= first + len) continue;
        const { C_WHITE, C_LIGHTGREY, C_DARKGREY } = k.colors, lit = k.leds[k.stepKey(i)];
        const plays = (p) => m === MODE.oneShot || p - 36 < slices || (m === MODE.loop && p >= 52 && p < 60);
        const want = !on.length ? null : !on.some(plays) ? C_DARKGREY : lane < 0 || on.includes(lane) ? C_WHITE : C_LIGHTGREY;
        if (want ? lit !== want : lit === C_WHITE || lit === C_LIGHTGREY) return ['a step is lit as it is set', `step ${s + 1}: colour ${lit}, notes ${on.join() || 'none'}, row ${lane}`];
    }
    return null;
}

const now = () => { const slot = seqState.session[0].selected, m = k.modeNow(); return { slot, kind: Math.min(m, 2), notes: k.notes(0, slot), len: Number(k.field('len')) }; };
/** Issue 5: a mode has its own steps, and only a LOOP clip's length is that of
 *  the part that plays. */
function mixed(name, was, left) {
    const at = now();
    if (at.slot !== was.slot || /Undo|Redo/.test(name)) { left.clear(); return null; }
    if (at.kind !== was.kind) {
        left.set(was.kind, was);
        const then = left.get(at.kind);
        if (then && then.notes !== at.notes) return ['a mode has its steps back', `${at.notes} for ${then.notes}`];
        if (then && at.kind > 0 && then.len !== at.len) return ['a pattern has its length back', `${at.len} for ${then.len}`];
    } else if (at.kind > 0 && at.len !== was.len && /knob|length|mode/.test(name)) return ['knobs and pads leave the pattern as long as it is', `${at.len} for ${was.len}`];
    return null;
}

k.boot();
for (let n = from; n <= to; n++) {
    seed = n * 7919;
    const log = [];
    let fail = null;
    k.stop();
    k.engineSet('cmd', 'clipsel 0 0;clipdel 0 0;clipdel 0 1;clipdel 0 2;uclr'); k.run(20);
    resetUndoState(); resetUndoGroups();   // Undo stays within this player's moves
    k.fresh([1, 2, 4, 8][rnd(4)]);
    let had = seqState.lenSteps, recorded = false, was = now();
    const left = new Map();            // what each mode's steps were when it was left
    for (let i = 0; i < moves && !fail; i++) {
        let r = rnd(all);
        const [, name, hands] = MOVES.find((m) => (r -= m[0]) < 0);
        log.push(name); recorded ||= name === 'Rec';
        /* A report is a few ticks behind: broken is what stays so. */
        try { hands(); k.run(8); fail = broken(name, had); if (fail) { k.run(30); fail = broken(name, had); } } catch (e) { fail = ['no exception', e.stack.split('\n').slice(0, 3).join(' ')]; }
        had = seqState.lenSteps;
        if (!fail && !recorded) fail = mixed(name, was, left);
        was = now();
        if (!fail && !recorded) {
            const steps = k.notes(0, seqState.session[0].selected).split(' ').filter(Boolean).map((x) => x.split(':')[0]);
            if (new Set(steps).size !== steps.length) fail = ['a step holds one note', k.notes(0, seqState.session[0].selected)];
        }
    }
    if (!fail) {                       // hands off, stopped: it goes quiet
        k.stop();
        for (let i = 0; i < seqState.lenSteps + 4; i++) { k.clearHeard(); k.run(22); if (k.heard.every((b) => b.peak < 200)) break; }
        if (k.heard.some((b) => b.peak > 200)) fail = ['stopped, it is silent', `peak ${Math.max(...k.heard.map((b) => b.peak))}`];
    }
    check(`seed ${n}: ${log.length} moves`, fail && [...fail, log.slice(-8).join(' > ')], null);
}
k.done();
