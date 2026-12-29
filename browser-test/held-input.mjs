#!/usr/bin/env node
/* browser-test/held-input.mjs — what is held when something else changes, and
 * what the engine reports back about undo and saving.
 *
 * The real app loop (init / onMidiMessageInternal / tick) against the mock
 * engine: a pad, step, track button or Delete is held, the view, the track or
 * the take changes under it, and then it is let go. Run from movy root. */

import { installEnv } from './env.mjs';
import { installMockEngine } from './mock-engine.mjs';
import { MOCK_SYNTHS } from './mock-synth.mjs';

const env = installEnv();
const engine = installMockEngine();
globalThis.setLED = () => {};
globalThis.setButtonLED = () => {};
const log = console.log.bind(console);
console.log = (...a) => { if (!String(a[0]).startsWith('[movy]')) log(...a); };

await import('../dist/esm/app/globals.js');
const { appState } = await import('../dist/esm/app/state.js');
const { SYNTH_CHAIN_INDEX } = await import('../dist/esm/chain/config.js');
const { seqState, resetSeqState } = await import('../dist/esm/seq/state.js');
const { resetSeqEngine } = await import('../dist/esm/seq/engine.js');
const { anyStepHeld } = await import('../dist/esm/seq/step-edit.js');
const { deleteActive } = await import('../dist/esm/seq/edit-ops.js');
const { heldChordPitches } = await import('../dist/esm/seq/router-pads.js');
const { keyboardState, chordSlotAt } = await import('../dist/esm/keyboard/state.js');
const { setChord } = await import('../dist/esm/keyboard/chords.js');
const { chordPadHeld } = await import('../dist/esm/keyboard/chord-pads.js');
const { undoOnce, redoOnce } = await import('../dist/esm/undo/apply.js');
const { undoToastVM } = await import('../dist/esm/undo/label.js');
const { seqToastText } = await import('../dist/esm/seq/render.js');
const { resetUndoState } = await import('../dist/esm/undo/state.js');
const { resetUndoGroups } = await import('../dist/esm/undo/group.js');
const { resetRecPass } = await import('../dist/esm/undo/rec-pass.js');

let failures = 0;
function eq(label, got, want) {
    const a = JSON.stringify(got), b = JSON.stringify(want);
    if (a === b) { log(`  \x1b[32m✓\x1b[0m ${label}`); return; }
    log(`  \x1b[31m✗\x1b[0m ${label}: expected ${b}, got ${a}`);
    failures++;
}

const SESSION = 50, SHIFT = 49, REC = 86, DELETE = 119, VOLUME = 79, T1 = 43, T2 = 42;
const midi = (...b) => globalThis.onMidiMessageInternal(b);
const cc = (n, on) => midi(0xB0, n, on ? 127 : 0);
const tap = (n) => { cc(n, 1); cc(n, 0); };
const pad = (n, on) => midi(on ? 0x90 : 0x80, n, on ? 100 : 0);
const step = (i, on) => midi(on ? 0x90 : 0x80, 16 + i, on ? 127 : 0);
const advance = (n = 1) => { for (let i = 0; i < n; i++) globalThis.tick(); };
const ops = (re) => engine.ops.filter((o) => re.test(o));

function reset(synth) {
    engine.reset();
    env.setParams(MOCK_SYNTHS[synth]);
    resetSeqState(); resetSeqEngine(); resetUndoState(); resetUndoGroups(); resetRecPass();
    globalThis.init();
    appState.trackModels[0][SYNTH_CHAIN_INDEX].reload();
    advance(12);
    engine.ops.length = 0;
}
const melodic = () => reset('303');

log('\nheld: a pad let go in Session view');
{
    melodic();
    pad(70, 1); advance();
    const [non] = ops(/^non /);
    cc(SESSION, 1); advance(); pad(70, 0); advance(); cc(SESSION, 0); advance(2);
    eq('its recorded note ends', ops(/^nof /), ['nof ' + non.split(' ').slice(1, 3).join(' ')]);
    eq('its pitch is no longer held', heldChordPitches(), []);
}

log('\nheld: a pad that launched a clip');
{
    melodic();
    tap(SESSION); advance(2); engine.ops.length = 0;
    pad(68, 1); pad(68, 0); advance(2);
    eq('ends no note', ops(/^nof /), []);
    tap(SESSION);
}

log('\nheld: a pad let go after a track change');
{
    melodic();
    pad(70, 1); advance(); tap(T2); advance(); pad(70, 0); advance();
    eq('the note ends on the track it was played on', ops(/^nof /).map((o) => o.split(' ')[1]), ['0']);
    tap(T1); advance();
}

log('\nheld: a pad let go under Rec');
{
    melodic();
    pad(70, 1); advance(); cc(REC, 1); pad(70, 0); advance(); cc(REC, 0); advance(2);
    eq('its note ends', ops(/^nof /).length, 1);
    eq('its pitch is no longer held', heldChordPitches(), []);
}

log('\nheld: two chord pads that share notes');
{
    melodic();
    keyboardState.chordPads[0] = 1;
    setChord(0, 0, [60, 64, 67]); setChord(0, 1, [57, 60, 64]);
    advance(3);
    const pads = [0, 1].map((s) => { for (let i = 0; i < 32; i++) if (chordSlotAt(0, i) === s) return 68 + i; });
    engine.ops.length = 0;
    pad(pads[0], 1); pad(pads[1], 1); pad(pads[0], 0); advance();
    eq('the first ends only its own note', ops(/^nof /), ['nof 0 67']);
    engine.ops.length = 0;
    pad(pads[1], 0); advance();
    eq('the last ends the shared ones', ops(/^nof /).sort(), ['nof 0 57', 'nof 0 60', 'nof 0 64']);

    pad(pads[0], 1); advance(); cc(SESSION, 1); advance(); pad(pads[0], 0); cc(SESSION, 0); advance();
    eq('a chord pad let go in Session is let go', chordPadHeld(pads[0]), false);
    keyboardState.chordPads[0] = 0;
}

log('\nheld: a step under a track change');
{
    melodic();
    step(3, 1); advance(); tap(T2); advance();
    eq('is no longer held', anyStepHeld(), false);
    step(3, 0); advance();
    eq('and enters nothing', ops(/^l?tog /), []);
    eq('its hold ended on its own track', ops(/^hold 0 -1/).length > 0, true);
    step(3, 1); step(3, 0); advance();
    eq('the next press works there', ops(/^tog 1 3 /).length, 1);
    tap(T1); advance();
}

log('\nheld: two track buttons at once');
{
    melodic();
    engine.params['ch0:mix'] = '0.2500,-0.5,0,0.3,0';
    engine.params['ch1:mix'] = '1.0000,0,0,0,0.7';
    cc(T1, 1); advance(3); cc(T2, 1); advance(2); cc(T1, 0); advance(2);
    midi(0xB0, VOLUME, 127); advance(3);
    eq('track 1 is left alone', engine.params['ch0:mix'], '0.2500,-0.5,0,0.3,0');
    eq('track 2 keeps its own pan and sends', engine.params['ch1:mix'].split(',').slice(1), ['0', '0', '0', '0.7']);
    eq('and moves from its own level', Math.abs(parseFloat(engine.params['ch1:mix']) - 1) < 0.2, true);
    cc(T2, 0); advance(2);
}

log('\nheld: Delete while the view changes');
{
    melodic();
    cc(DELETE, 1); advance(); cc(SESSION, 1); cc(DELETE, 0); cc(SESSION, 0); advance(2);
    eq('Delete is let go', deleteActive(), false);
    eq('and cleared no clip', ops(/^clipdel/), []);
    if (seqState.sessionMode) tap(SESSION);

    cc(SESSION, 1); advance(2); cc(DELETE, 1); advance(); pad(68, 1); pad(68, 0);
    cc(SESSION, 0); advance(); cc(DELETE, 0); advance(2);
    tap(SESSION); advance(2); engine.ops.length = 0;
    pad(69, 1); pad(69, 0); advance(2);
    eq('the next pad in Session deletes nothing', ops(/^clipdelat/), []);
    if (seqState.sessionMode) tap(SESSION);

    engine.ops.length = 0;
    tap(DELETE); advance();
    eq('a plain tap still clears the clip', ops(/^clipdel /).length, 1);
}

log('\nheld: a volume change during a take');
{
    melodic();
    engine.status.play = 1; engine.status.len = 16; engine.status.step = 0; advance(5);
    tap(REC); engine.status.rec = 1; advance(5);
    cc(T1, 1); midi(0xB0, VOLUME, 1); advance(2); cc(T1, 0); advance(2);
    /* The engine finds nothing recorded in the first pass and says so. */
    engine.status.unop = ops(/^ucommit/)[0].split(' ')[1]; advance(6);
    engine.ops.length = 0;
    pad(70, 1); advance(2); pad(70, 0); advance(4);
    tap(REC); engine.status.rec = 0; advance(6);
    const seq = ops(/^(usnap|non|nof|ucommit)/).map((o) => o.split(' ')[0]);
    eq('the notes after it are in a pass of their own', seq[seq.length - 1], 'ucommit');
    engine.ops.length = 0;
    undoOnce(); advance();
    eq('and Undo takes the recording back', ops(/^uswap/).length, 1);
}

log('\nheld: a note played while the volume turns');
{
    melodic();
    engine.status.play = 1; engine.status.len = 16; engine.status.step = 0; advance(5);
    tap(REC); engine.status.rec = 1; advance(5);
    cc(T1, 1); midi(0xB0, VOLUME, 1); engine.ops.length = 0;
    pad(70, 1); midi(0xB0, VOLUME, 1); pad(70, 0); advance(2); cc(T1, 0); advance(2);
    const seq = ops(/^(usnap|non|nof|ucommit)/).map((o) => o.split(' ')[0]);
    eq('each end of the note has a snapshot right before it',
        ['non', 'nof'].map((v) => seq[seq.indexOf(v) - 1]), ['usnap', 'usnap']);
    tap(REC); engine.status.rec = 0; advance(6);
}

log('\nundo: a step the engine had no room for');
{
    melodic();
    for (let i = 0; i < 3; i++) { step(i, 1); step(i, 0); advance(2); }
    const ids = ops(/^usnap/).map((o) => +o.split(' ')[1]);
    eq('three edits, three snapshots', ids.length, 3);
    engine.status.ugone = ids[1]; advance(6);
    engine.ops.length = 0;
    eq('the newest is undone', undoOnce().ok, true); advance();
    eq('from its own snapshot', ops(/^uswap/).map((o) => +o.split(' ')[1]), [ids[2]]);
    const r = undoOnce();
    eq('then the screen says the rest is gone', [undoToastVM(r, false).verb, undoToastVM(r, false).detail], ['NO OLDER STEPS', 'THE REST WAS DROPPED']);
    engine.ops.length = 0;
    eq('redo still works', redoOnce().ok, true); advance();
    /* The redone step has the newest snapshot of all; one edit later the
     * engine drops what was taken before it. */
    const [, taken] = ops(/^uswap/)[0].split(' ').slice(1).map(Number);
    step(9, 1); step(9, 0); advance(2);
    engine.status.ugone = taken - 1; advance(6);
    eq('a redone step is not taken for an old one', [undoOnce().ok, undoOnce().ok], [true, true]);
    delete engine.status.ugone;
    melodic();
    eq('a fresh Set just has nothing to undo', undoToastVM(undoOnce(), false).verb, 'NOTHING TO UNDO');
}

log('\nsave: the Set cannot be written');
{
    melodic();
    engine.status.unsaved = 1; advance(6);
    eq('the screen says so', seqToastText(), 'SET NOT SAVED');
    engine.status.unsaved = 0; advance(6);
    eq('and when it is over', seqToastText(), 'SET SAVED');
}

if (failures === 0) log('\n\x1b[32m\x1b[1mALL HELD-INPUT CHECKS PASSED\x1b[0m');
else { log(`\n\x1b[31m\x1b[1m${failures} HELD-INPUT CHECK(S) FAILED\x1b[0m`); process.exit(1); }
