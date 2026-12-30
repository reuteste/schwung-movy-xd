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
const { VIEW_MIXER, VIEW_FLAGS, VIEW_KNOBS } = await import('../dist/esm/app/state.js');
const { schwungGridReload } = await import('../dist/esm/renderer/schwung-grid.js');
const { liveTurnValues } = await import('../dist/esm/seq/automation.js');
const { stepRecActive } = await import('../dist/esm/seq/step-rec.js');
const { seqNotePadPlayed, seqNotePadReleased } = await import('../dist/esm/seq/router.js');
const { pageOwnerForComponent } = await import('../dist/esm/app/page-owner-virtual.js');
const { SET_PARAMS_COMPONENT, MIXER_COMPONENT } = await import('../dist/esm/chain/config.js');
const { setTrackType } = await import('../dist/esm/track/track-type.js');
const { seedLineForTest } = await import('../dist/esm/seq/line.js');
const { lineScreenActive } = await import('../dist/esm/seq/line-vm.js');
const { saveSoundFlow } = await import('../dist/esm/sound/sound-menu.js');

let failures = 0;
function eq(label, got, want) {
    const a = JSON.stringify(got), b = JSON.stringify(want);
    if (a === b) { log(`  \x1b[32m✓\x1b[0m ${label}`); return; }
    log(`  \x1b[31m✗\x1b[0m ${label}: expected ${b}, got ${a}`);
    failures++;
}

const SESSION = 50, SHIFT = 49, BACK = 51, LOOP = 58, REC = 86, DELETE = 119, VOLUME = 79, T1 = 43, T2 = 42;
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
    engine.status.flt = '1:2'; advance(6);
    eq('a fault of the saver is left to that message', seqToastText(), 'SET SAVED');
    engine.status.flt = '2:1'; advance(6);
    eq('a fault the engine survived is said', seqToastText(), 'SOUND ENGINE FAULT');
    engine.status.flt = '0:0'; advance(6);
}

log('\nheld: a bar let go after Loop mode is off');
{
    melodic();
    tap(LOOP); advance(); step(2, 1); advance(); tap(LOOP); advance();
    engine.ops.length = 0;
    step(2, 0); advance(2);
    eq('enters no note', ops(/^l?tog /), []);
    tap(LOOP); advance(); engine.ops.length = 0;
    step(5, 1); step(5, 0); advance(2);
    eq('and is not a held bar for the next press', ops(/^loop /), []);
    tap(LOOP); advance();
    step(4, 1); advance(); tap(LOOP); advance(); engine.ops.length = 0;
    step(4, 0); advance(2);
    eq('a step let go in Loop mode enters nothing either', ops(/^l?tog /), []);
    eq('and nothing is held', anyStepHeld(), false);
    tap(LOOP); advance();
}

log('\nheld: a step while the row becomes something else');
{
    melodic();
    step(3, 1); advance(); cc(SESSION, 1); advance(); step(3, 0); cc(SESSION, 0); advance(2);
    eq('Session: it is let go', anyStepHeld(), false);
    eq('and entered nothing', ops(/^l?tog /), []);
    eq('its hold is over', ops(/^hold 0 -1/).length > 0, true);
    if (seqState.sessionMode) tap(SESSION);

    melodic();
    step(3, 1); advance(); cc(LOOP, 1); cc(SESSION, 1); advance(); step(3, 0); cc(SESSION, 0); cc(LOOP, 0); advance(2);
    eq('scene row: it is let go', anyStepHeld(), false);
    if (seqState.sessionMode) tap(SESSION);

    melodic();
    step(3, 1); advance(); cc(REC, 1); pad(70, 1); advance(2); const on = stepRecActive();
    step(3, 0); pad(70, 0); cc(REC, 0); advance(2);
    eq('step recording: it is let go', [on, anyStepHeld()], [true, false]);
}

log('\nheld: Loop with Session pressed on top');
{
    melodic();
    cc(LOOP, 1); advance(); cc(SESSION, 1); cc(SESSION, 0); cc(LOOP, 0); advance(2);
    if (seqState.sessionMode) tap(SESSION);
    advance();
    eq('Loop mode is not left on', seqState.loopMode, false);
    tap(LOOP); advance();
    eq('a tap still turns it on', seqState.loopMode, true);
    cc(LOOP, 1); advance(); cc(SESSION, 1); cc(SESSION, 0); cc(LOOP, 0); advance(2);
    if (seqState.sessionMode) tap(SESSION);
    eq('and it stays on when it was on before', seqState.loopMode, true);
    tap(LOOP);
}

log('\nheld: a knob let go after its page is left');
for (const [name, comp, open] of [
    ['Set Parameters', SET_PARAMS_COMPONENT, () => { cc(SHIFT, 1); step(4, 1); step(4, 0); cc(SHIFT, 0); }],
    ['the mixer', MIXER_COMPONENT, () => { cc(SHIFT, 1); tap(SESSION); cc(SHIFT, 0); }],
]) {
    melodic();
    const header = () => JSON.stringify(pageOwnerForComponent(comp).page.chrome(false).header);
    open(); advance(5); const idle = header();
    midi(0x90, 0, 127); advance(3); const held = header();
    tap(BACK); advance(3); midi(0x90, 0, 0); advance(3);
    open(); advance(10);
    eq(name + ': no longer shown as touched', [held !== idle, header()], [true, idle]);
    tap(BACK); advance(2);
}

log('\nheld: an automated knob over a track change');
{
    reset('obxd_like');
    schwungGridReload();   // the page an earlier block left
    appState.currentView = VIEW_KNOBS;
    engine.status.play = 1; engine.status.rec = 1; advance(40);
    midi(0x90, 0, 127); advance(); midi(0xB0, 71, 5); advance();
    eq('the turn is recorded', [seqState.recording, liveTurnValues(0).size], [true, 1]);
    tap(T2); advance(2);
    midi(0x90, 0, 0); advance(2);
    eq('and ends where it was made', [appState.activeTrack.index, liveTurnValues(0).size], [1, 0]);
}

log('\npads: the last note played, on every track');
{
    for (const t of [0, 4, 15]) {
        melodic();
        seqNotePadPlayed(t, 80, 67, 33); seqNotePadReleased(80);
        eq('track ' + (t + 1), [seqState.lastPitch[t], seqState.lastVel[t]], [67, 33]);
    }
}

log('\nviews: Settings opened from the mixer');
{
    melodic();
    cc(SHIFT, 1); tap(SESSION); cc(SHIFT, 0); advance(3);
    eq('the mixer is open', appState.currentView, VIEW_MIXER);
    cc(SHIFT, 1); step(1, 1); step(1, 0); cc(SHIFT, 0); advance(3);
    eq('then Settings', appState.currentView, VIEW_FLAGS);
    tap(BACK); advance(3);
    eq('Back goes to the mixer again', [appState.currentView, seqState.sessionMode], [VIEW_MIXER, true]);
    cc(SHIFT, 1); step(1, 1); step(1, 0); cc(SHIFT, 0); advance(3);
    tap(SESSION); advance(3);
    eq('Session from there shows the clip grid', [appState.currentView !== VIEW_MIXER, seqState.sessionMode], [true, true]);
    tap(SESSION); advance(2);
    eq('and once more goes back to the notes', seqState.sessionMode, false);

    const settings = () => { cc(SHIFT, 1); tap(SESSION); cc(SHIFT, 0); advance(3); cc(SHIFT, 1); step(1, 1); step(1, 0); cc(SHIFT, 0); advance(3); };
    settings(); tap(T2); advance(3);
    eq('a track button from there shows the track', [appState.activeTrack.index, appState.currentView !== VIEW_MIXER, seqState.sessionMode], [1, true, false]);
    tap(T1); advance(3);
    eq('and the first one is not left on the mixer', appState.currentView !== VIEW_MIXER, true);
    settings(); cc(SHIFT, 1); tap(SESSION); cc(SHIFT, 0); advance(3);
    eq('Shift + Session shows the mixer', appState.currentView, VIEW_MIXER);
    tap(BACK); advance(3);
    eq('which Back can still leave', [appState.currentView !== VIEW_MIXER, seqState.sessionMode], [true, false]);
}

log('\nkeyboard: Shift let go while typing');
{
    melodic();
    cc(SHIFT, 1); saveSoundFlow(0); advance(); cc(SHIFT, 0); advance();
    globalThis.__textEntryConfirm('x'); advance(2);
    eq('is not held afterwards', appState.shiftHeld, false);
}

log('\nkeyboard: the pads while typing');
{
    melodic(); advance(3);
    const chain = () => engine.params.padmap.split(',')[0];
    const before = chain();
    saveSoundFlow(0); advance(2);
    eq('belong to the screen', [before !== '-1', chain()], [true, '-1']);
    globalThis.__textEntryCancel(); advance(2);
    eq('and play again after it', chain(), before);
}

log('\ndrums: the step row of a rack with its own notes');
{
    reset('mrdrums');
    const model = appState.trackModels[0][SYNTH_CHAIN_INDEX], cfg = model.getDrumConfig();
    const was = cfg.padNotes;
    cfg.padNotes = [36, 38, 42, 60];
    pad(70, 1); pad(70, 0); advance(3);
    eq('edits the note the pad plays', [model.getDrumCurrentPad(), seqState.watchLane], [3, 42]);
    cfg.padNotes = was;
}

log('\nMONO: the screen of the line, with a step held');
{
    melodic();
    setTrackType(0, 'mono'); advance(3);
    const realNow = Date.now; let now = realNow(); Date.now = () => now;
    const later = (ms) => { for (let at = 0; at < ms; at += 10) { now += 10; advance(); } };
    const upper = 68 + 16 + 7;   // the step after
    const touchKnob = (k, on) => midi(0x90, k, on ? 127 : 0);
    const open = () => { seqState.lenSteps = 16; seedLineForTest('0.60.100.24.0.1'); pad(upper, 1); pad(upper, 0); advance(); };
    try {
        open();
        eq('a pad brings it', lineScreenActive(), true);
        later(1900); eq('for two seconds', lineScreenActive(), true);
        later(200); eq('and no longer', lineScreenActive(), false);
        open(); step(4, 1); later(5000);
        eq('a held step keeps it', [anyStepHeld(), lineScreenActive()], [true, true]);
        touchKnob(0, 1); later(100);
        eq('with a finger on a knob, too', lineScreenActive(), true);
        midi(0xB0, 71, 1); advance();
        eq('until the knob turns', lineScreenActive(), false);
        touchKnob(0, 0); later(100); step(4, 0); later(100);
        eq('and it stays away', lineScreenActive(), false);
        open(); step(4, 1); later(3000); midi(0xB0, 14, 1); advance();
        eq('the wheel takes it away as well', lineScreenActive(), false);
        step(4, 0); advance();
        open(); touchKnob(0, 1); advance();
        eq('with no step held a finger on a knob is enough', lineScreenActive(), false);
        touchKnob(0, 0);
        cc(REC, 1); pad(70, 1); pad(70, 0); advance(2);
        open(); later(1500); step(3, 1); step(3, 0); later(1500);
        eq('step recording: a step tapped keeps it', [stepRecActive(), lineScreenActive()], [true, true]);
        cc(REC, 0); advance(2);
    } finally { Date.now = realNow; setTrackType(0, 'auto'); }
}

if (failures === 0) log('\n\x1b[32m\x1b[1mALL HELD-INPUT CHECKS PASSED\x1b[0m');
else { log(`\n\x1b[31m\x1b[1m${failures} HELD-INPUT CHECK(S) FAILED\x1b[0m`); process.exit(1); }
