/* browser-test/logic/mono-pads.mjs — the pads of a MONO track: two rows of
 * keys, two that shape the line (keyboard/mono-pads.ts). Which steps they work
 * on, what they send, what holding them does to the notes played meanwhile,
 * and their lights.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine,
         resetUndoState, resetUndoGroups, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: MONO pads');

const L = await import('../../dist/esm/keyboard/layouts.js');
const mp = await import('../../dist/esm/keyboard/mono-pads.js');
const { keyboardState, layoutOf, keysLayoutOf, padMapFor } = await import('../../dist/esm/keyboard/state.js');
const line = await import('../../dist/esm/seq/line.js');
const lent = await import('../../dist/esm/seq/line-lent.js');
const cs = await import('../../dist/esm/seq/chosen-step.js');
const tt = await import('../../dist/esm/track/track-type.js');
const pr = await import('../../dist/esm/track/pad-route.js');
const { seqState, resetSeqState } = await import('../../dist/esm/seq/state.js');
const { seqToastText } = await import('../../dist/esm/seq/render.js');
const { peekSeqCmdQueue } = await import('../../dist/esm/seq/engine.js');
const se = await import('../../dist/esm/seq/step-edit.js');
const sr = await import('../../dist/esm/seq/step-rec.js');
const rp = await import('../../dist/esm/seq/router-pads.js');
const { padColor } = await import('../../dist/esm/seq/pads.js');
const { typePreviewColor } = await import('../../dist/esm/seq/type-preview.js');
const C = await import('../../dist/esm/seq/colors.js');

const PAD_MIN = 68;
const AT = { accent: 16, tie: 17, short: 18, roll: 19, back: 22, on: 23, down12: 24, down1: 25, up1: 26, up12: 27, turn: 30, dice: 31 };
const t = 0;

/* What a press and its release send, without the undo snapshots. */
const sent = (fn) => {
    const before = peekSeqCmdQueue().length;
    fn();
    return peekSeqCmdQueue().slice(before).filter((o) => !/^(usnap|ucommit|udrop)/.test(o));
};
const press = (pad, shift = false, at = 1000) => mp.monoPadPress(PAD_MIN + AT[pad], AT[pad], t, shift, at);
const release = (pad, at = 1100) => mp.monoPadRelease(PAD_MIN + AT[pad], at);
const tap = (pad, shift = false) => sent(() => { press(pad, shift); release(pad); }).join(' | ');
const light = (pad) => mp.monoLight(AT[pad], PAD_MIN + AT[pad], 9000).on;

function setUp(list, len = 16) {
    resetSeqState(); se.resetStepEdit(); mp.resetMonoPads(); lent.resetLent(); cs.resetChosenStep(); sr.resetStepRec();
    resetUndoState(); resetUndoGroups();
    appState.activeTrack = { index: t };
    seqState.lenSteps = len;
    line.seedLineForTest(list);
}

const eng = installMockEngine();
try {
    appState.activeTrack = { index: t };
    tt.resetTrackTypes();
    tt.setTrackType(t, 'mono');
    keyboardState.octave[t] = 4; keyboardState.rootPc = 0; keyboardState.scale = 0; keyboardState.mode = L.MODE_CHROMATIC;
    keyboardState.layout = L.LAYOUT_FOURTHS;

    _log('\nTest: two rows of keys, two that shape');
    {
        const piano = L.buildPadMap(L.MODE_CHROMATIC, L.LAYOUT_PIANO, 0, 48);
        eq('Chromatic: the piano\'s first two rows', [...padMapFor(t)].slice(0, 16).join(), [...piano].slice(0, 16).join());
        ok('the upper rows play no key', [...padMapFor(t)].slice(16).every((p) => p === -1));
        keyboardState.mode = L.MODE_IN_KEY;
        eq('In Key: the key and an octave up', [...padMapFor(t)].slice(0, 16).join(), '48,50,52,53,55,57,59,60,60,62,64,65,67,69,71,72');
        keyboardState.mode = L.MODE_CHROMATIC;
        eq('LAYOUT still says what the others have', keysLayoutOf(t), L.LAYOUT_FOURTHS);
        keyboardState.chordPads[t] = 1;
        eq('MONO goes before Chords', layoutOf(t), L.LAYOUT_LINE);
        ok('and has no chord pads', !(await import('../../dist/esm/keyboard/chord-pads.js')).chordRecActive());
        keyboardState.chordPads[t] = 0;
        tt.setTrackType(1, 'instr');
        ok('a track that sends its notes to it', tt.setNoteTo(2, t) && layoutOf(2) === L.LAYOUT_LINE);
        tt.setNoteTo(2, -1);
        eq('the others keep theirs', layoutOf(1), L.LAYOUT_FOURTHS);
        const out = [];
        pr.resetPadRoute();
        pr.syncPadRoute((k, v) => { if (k === 'padmap') out.push(v); });
        ok('the engine leaves the upper rows alone', out[0].split(',').slice(17).every((v) => v === '-1'));
    }

    _log('\nTest: on the step touched last');
    {
        setUp('0.60.100.24.0.1,4.62.100.24.0.1');
        eq('ACCENT', tap('accent'), 'evel 0 0 0 -1 27');
        ok('its light', light('accent'));
        eq('and off again', tap('accent'), 'evel 0 0 0 -1 -27');
        se.editStepDown(4); se.editStepUp(4);
        eq('a step touched is the one meant', tap('accent'), 'evel 0 4 4 -1 27');
        eq('SHORT', tap('short'), 'slen 0 4 4 -1 6');
        eq('a full step again', tap('short'), 'slen 0 4 4 -1 24');
        eq('ROLL', [1, 2, 3, 4].map(() => tap('roll')).join(' | '), 'eroll 0 4 4 -1 2 | eroll 0 4 4 -1 3 | eroll 0 4 4 -1 4 | eroll 0 4 4 -1 1');
        eq('it says so', seqToastText(), 'STEP 5 ROLL OFF');
        eq('+1', tap('up1'), 'etrn 0 4 4 -1 1');
        eq('it names the note', seqToastText(), 'STEP 5 D#4');
        eq('-12', tap('down12'), 'etrn 0 4 4 -1 -12');
        cs.chooseStep(2);
        eq('an empty step', tap('accent') + seqToastText(), 'EMPTY STEP');
        eq('has nothing to move', tap('up1') + seqToastText(), 'EMPTY STEP');
    }

    _log('\nTest: one step in the key');
    {
        setUp('0.64.100.24.0.1');
        keyboardState.mode = L.MODE_IN_KEY;
        eq('E to F', tap('up1'), 'etrn 0 0 0 -1 1');
        eq('F to G', tap('up1'), 'etrn 0 0 0 -1 2');
        seqState.clipTranspose = 1;        // 67 is heard as G#
        eq('as it is heard: to A, not past it', tap('up1'), 'etrn 0 0 0 -1 1');
        keyboardState.mode = L.MODE_CHROMATIC;
    }

    _log('\nTest: TIE belongs to the note before');
    {
        setUp('0.60.100.24.0.1,4.62.100.24.0.1');
        cs.chooseStep(4);
        ok('not tied', !light('tie'));
        eq('on', tap('tie'), 'ltie 0 4 1');
        ok('the light', light('tie'));
        ok('it is held over the steps between', line.lineHeld(2) !== null);
        eq('off', tap('tie'), 'ltie 0 4 0');
        cs.chooseStep(2);
        eq('an empty step: held over it', tap('tie'), 'ltie 0 2 1');
        ok('and lit there', light('tie') && line.lineHeld(1) !== null && line.lineHeld(3) === null);
        cs.chooseStep(0);
        eq('the first one ties to the last', tap('tie'), 'ltie 0 0 1');
        ok('around the loop', light('tie'));
        setUp('4.62.100.24.0.1');
        cs.chooseStep(1);
        eq('nothing before it', tap('tie') + seqToastText(), 'NO NOTE BEFORE');
        setUp('0.60.100.24.2.1,4.62.100.24.0.1');
        cs.chooseStep(4);
        eq('a slide shows as one', mp.monoLight(AT.tie, 0, 0).light, 'slide');
        eq('SHORT lets a tied note go', (cs.chooseStep(0), tap('short')), 'slen 0 0 0 -1 6 | eleg 0 0 0 -1 0');
    }

    _log('\nTest: held steps, and all of them at once');
    {
        setUp('0.60.100.24.0.1,4.62.127.24.0.1,6.65.90.24.0.1');
        se.editStepDown(0); se.editStepDown(4); se.editStepDown(6);
        eq('as for the first', sent(() => press('accent')).join(' | '), 'evel 0 0 0 -1 27 | evel 0 6 6 -1 37');
        eq('letting go does nothing more', sent(() => release('accent')).length, 0);
        ok('and the steps are not toggled', !se.editStepUp(0) && !se.editStepUp(4) && !se.editStepUp(6));
    }

    _log('\nTest: < and > walk around the loop');
    {
        setUp('0.60.100.24.0.1,31.62.100.24.0.1', 32);
        press('back'); release('back');
        eq('back from the first is the last', cs.chosenStep(), 31);
        eq('the step row goes along', seqState.barOffset, 1);
        eq('its note', seqToastText(), 'STEP 32 D4');
        press('on'); release('on');
        eq('and on', cs.chosenStep(), 0);
        seqState.barOffset = 1;
        eq('another bar: the same place in it', cs.chosenStep(), 16);
        seqState.barOffset = 5;
        eq('outside the loop there is none', cs.chosenStep(), -1);
    }

    _log('\nTest: TURN and DICE');
    {
        setUp('0.60.100.24.0.1,4.62.100.24.0.1');
        eq('one on', tap('turn'), 'lturn 0 1');
        eq('the chosen step goes along', cs.chosenStep(), 1);
        eq('Shift: back', tap('turn', true), 'lturn 0 -1');
        keyboardState.rootPc = 2; keyboardState.scale = 9;
        const d = tap('dice').split(' ');
        eq('DICE: the key\'s note and its scale', d.slice(0, 4).join(' '), 'ldice 0 50 ' + (1 | 1 << 2 | 1 << 4 | 1 << 7 | 1 << 9));
        ok('a seed', Number(d[4]) > 0);
        keyboardState.rootPc = 0; keyboardState.scale = 0;
        setUp('');
        eq('nothing to turn', tap('turn') + seqToastText(), 'NO NOTES YET');
        eq('nor to throw', tap('dice') + seqToastText(), 'NO NOTES YET');
    }

    _log('\nTest: held for what is played meanwhile');
    {
        setUp('0.60.100.24.0.1');
        ok('not yet', !lent.accentHeld());
        press('accent');
        ok('ACCENT: the notes are loud', lent.accentHeld());
        const vel = [];
        pr.resetPadRoute();
        pr.syncPadRoute((k, v) => { if (k === 'padvel') vel.push(v); });
        eq('in the engine too', vel.join(), '1');
        rp.seqNotePadPlayed(t, PAD_MIN, 60, 127);
        eq('letting go is no tap then', sent(() => release('accent')).length, 0);
        rp.seqNotePadReleased(PAD_MIN);

        press('short'); press('roll'); press('tie');
        se.editStepDown(8);
        eq('a note put on a held step', sent(() => rp.seqNotePadPlayed(t, PAD_MIN, 64, 100)).join(' | '),
            'ltog 0 8 64 100 | slen 0 8 8 -1 6 | eroll 0 8 8 -1 3 | ltie 0 8 1');
        se.editStepUp(8);
        eq('and nothing on release', sent(() => { release('short'); release('roll'); release('tie'); }).length, 0);

        eq('held long: no tap either', sent(() => { press('accent', false, 1000); release('accent', 2000); }).length, 0);
    }

    _log('\nTest: while a clip records');
    {
        setUp('0.60.100.24.0.1,4.62.100.24.0.1');
        seqState.playing = true; seqState.recording = true; seqState.curStep = 6;
        eq('the note that sounds is meant', tap('accent'), 'evel 0 4 4 -1 27');
        press('short');
        lent.lentTick(t);
        eq('an empty step passes', sent(() => lent.lentTick(t)).length, 0);
        line.seedLineForTest('0.60.100.24.0.1,4.62.127.24.0.1,6.64.100.24.0.1');
        seqState.curStep = 7;
        eq('its note arrives later', sent(() => lent.lentTick(t)).join(), 'slen 0 6 6 -1 6');
        eq('once', sent(() => lent.lentTick(t)).length, 0);
        eq('and letting go is no tap', sent(() => release('short')).length, 0);
    }

    _log('\nTest: while step recording');
    {
        setUp('');
        sr.stepRecDownAt(0);
        sr.stepRecPad(PAD_MIN, 60, 100); sr.stepRecPadRelease(PAD_MIN);
        line.seedLineForTest('0.60.100.24.0.1');
        eq('the one just written', tap('accent'), 'evel 0 0 0 -1 27');
        const ops = tap('tie');
        ok('TIE holds it over the next step', ops.includes('ltie 0 1 1'));
        eq('which is passed', sr.stepRecHead(), 2);
        eq('the note stays the one meant', sr.stepRecLast(), 0);
        press('roll');
        ok('ROLL held: the next note rolls', sent(() => sr.stepRecPad(PAD_MIN, 62, 100)).includes('eroll 0 2 2 -1 3'));
        release('roll');
        sr.stepRecPadRelease(PAD_MIN);
        sr.stepRecEnd();
    }

    _log('\nTest: lights');
    {
        setUp('0.60.127.6.0.3,4.62.100.24.0.1');
        const c = (pad) => padColor(PAD_MIN + AT[pad], PAD_MIN, t, false);
        eq('what the step has is bright', [light('accent'), light('tie'), light('short'), light('roll')].join(), 'true,false,true,true');
        ok('TIE has the step row\'s colour', (cs.chooseStep(4), tap('tie'), c('tie')) === C.C_TIE);
        ok('no other pad has the slide\'s', ['accent', 'short', 'roll', 'up1', 'up12', 'turn'].every((p) => c(p) !== C.C_SLIDE && c(p) !== C.C_TIE));
        eq('the gap is dark', padColor(PAD_MIN + 20, PAD_MIN, t, false), C.C_BLACK);
        ok('a gap does nothing', sent(() => mp.monoPadPress(PAD_MIN + 20, 20, t, false)).length === 0 && mp.monoPadRelease(PAD_MIN + 20));
        ok('a key keeps its colour', padColor(PAD_MIN, PAD_MIN, t, false) === C.trackColor(t));
        tt.setTrackType(t, 'instr');
        ok('SELECT TYPE shows them for MONO', typePreviewColor(16, t, 'mono', false) !== C.C_BLACK && typePreviewColor(20, t, 'mono', false) === C.C_BLACK);
        ok('and the keyboard for INSTR', typePreviewColor(20, t, 'instr', false) !== C.C_BLACK);
        tt.setTrackType(t, 'mono');
        ok('INSTR on a MONO track, too', typePreviewColor(20, t, 'instr', false) !== C.C_BLACK);
        const now = 5000;
        press('up1', false, now);
        eq('the step is pointed out', mp.monoShown(now) && mp.monoPointsAt(), 4);
        release('up1', now);
        mp.resetMonoPads();
        eq('not for long', mp.monoPointsAt(), -1);
    }

    _log('\nTest: another track\'s line');
    {
        setUp('0.60.100.24.0.1');
        seqState.reportedTrack = 3;
        ok('is not this one\'s', !line.lineReady() && line.lineAt(0) === null);
        eq('nothing is sent for it', tap('accent'), '');
        seqState.reportedTrack = 0;
    }
} finally {
    tt.resetTrackTypes(); mp.resetMonoPads(); lent.resetLent(); cs.resetChosenStep(); line.resetLine(); sr.resetStepRec(); se.resetStepEdit();
    keyboardState.mode = 0; keyboardState.scale = 0; keyboardState.rootPc = 0; keyboardState.chordPads.fill(0);
    pr.resetPadRoute();
    resetSeqState(); uninstallMockEngine(); resetSeqEngine(); resetUndoState(); resetUndoGroups();
    void eng;
}
}
