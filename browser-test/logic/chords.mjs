/* browser-test/logic/chords.mjs — R9 chord mode: the Chords layout, each
 * track's chords (octave-relative, inversions, names), the chord pads'
 * gestures (save by holding, Shift to replace, Delete, the jog), undo, the
 * engine's pad map, and saving with the Set.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine,
         resetUndoState, resetUndoGroups, undoOnce, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: chord mode (R9)');

const L = await import('../../dist/esm/keyboard/layouts.js');
const ch = await import('../../dist/esm/keyboard/chords.js');
const cp = await import('../../dist/esm/keyboard/chord-pads.js');
const { keyboardState } = await import('../../dist/esm/keyboard/state.js');
const pr = await import('../../dist/esm/track/pad-route.js');
const tt = await import('../../dist/esm/track/track-type.js');
const ui = await import('../../dist/esm/seq/ui-state.js');
const { seqToastText } = await import('../../dist/esm/seq/render.js');

const PAD_MIN = 68;

_log('\nTest: the Chords layout');
{
    const four = L.buildPadMap(L.MODE_CHROMATIC, L.LAYOUT_FOURTHS, 0, 48);
    const chords = L.buildPadMap(L.MODE_CHROMATIC, L.LAYOUT_CHORDS, 0, 48);
    eq('the bottom three rows are the 4th layout', [...chords.slice(0, 24)].join(), [...four.slice(0, 24)].join());
    ok('the top row plays no key', [...chords.slice(24)].every((p) => p === -1));
    eq('pad 25 is chord 1', L.chordSlotOfPad(L.LAYOUT_CHORDS, 24), 0);
    eq('pad 32 is chord 8', L.chordSlotOfPad(L.LAYOUT_CHORDS, 31), 7);
    eq('a keyboard pad is no chord', L.chordSlotOfPad(L.LAYOUT_CHORDS, 23), -1);
    eq('nor is any pad in 4th', L.chordSlotOfPad(L.LAYOUT_FOURTHS, 24), -1);
}

_log('\nTest: chords, inversions and names');
{
    ch.resetChords();
    keyboardState.octave[0] = 4;               // base 48
    ch.setChord(0, 2, [67, 60, 64, 60]);
    eq('sorted, no doubles', ch.chordNotes(0, 2).join(), '60,64,67');
    eq('named', ch.chordLabel(ch.chordNotes(0, 2)), 'C (C E G)');
    keyboardState.octave[0] = 5;
    eq('the octave moves it', ch.chordNotes(0, 2).join(), '72,76,79');
    keyboardState.octave[0] = 4;
    ok('invert up', ch.invertChord(0, 2, 1));
    eq('the lowest note goes up', ch.chordNotes(0, 2).join(), '64,67,72');
    eq('an inversion is named over its bass', ch.chordName(ch.chordNotes(0, 2)), 'C/E');
    ch.invertChord(0, 2, -1);
    eq('and back down', ch.chordNotes(0, 2).join(), '60,64,67');
    eq('maj7', ch.chordName([60, 64, 67, 71]), 'Cmaj7');
    eq('Am7', ch.chordName([57, 60, 64, 67]), 'Am7');
    eq('notes only when unknown', ch.chordLabel([60, 61, 62]), 'C C# D');
    eq('chords are per track', ch.chordFilled(1, 2), false);
}

_log('\nTest: the engine plays chord pads');
{
    const eng = installMockEngine();
    try {
        appState.activeTrack = appState.activeTrack ?? { index: 0 };
        keyboardState.chordPads.fill(1);
        keyboardState.mode = L.MODE_CHROMATIC;
        const sent = [];
        pr.resetPadRoute();
        pr.syncPadRoute((k, v) => { if (k === 'padmap') sent.push(v); });
        const map = sent[0].split(',');
        const t = appState.activeTrack.index;
        ch.setChord(t, 0, [60, 64, 67]);
        sent.length = 0;
        pr.syncPadRoute((k, v) => { if (k === 'padmap') sent.push(v); });
        const m2 = sent[0].split(',');
        eq('chord 1 carries its notes', m2[1 + 24], '60+64+67');
        eq('an empty chord pad is dead', m2[1 + 25], '-1');
        eq('the keyboard rows are unchanged', m2.slice(1, 25).join(), map.slice(1, 25).join());
        tt.setTrackType(t, 'mono');
        sent.length = 0;
        pr.syncPadRoute((k, v) => { if (k === 'padmap') sent.push(v); });
        eq('MONO has pads of its own there', sent[0].split(',')[1 + 24], '-1');
        tt.resetTrackTypes();
        appState.shiftHeld = true;
        sent.length = 0;
        pr.syncPadRoute((k, v) => { if (k === 'padmap') sent.push(v); });
        eq('Shift silences it (CHORD REC)', sent[0].split(',')[1 + 24], '-1');
        appState.shiftHeld = false;
    } finally {
        uninstallMockEngine(); resetSeqEngine();
        void eng;
    }
}

_log('\nTest: saving, replacing, clearing and inverting on the pads');
{
    ch.resetChords();
    cp.resetChordPads();
    const eng = installMockEngine();
    resetUndoState(); resetUndoGroups();
    const t = appState.activeTrack.index;
    keyboardState.octave[t] = 4;
    const pad = PAD_MIN + 24 + 3;              // chord 4
    try {
        eq('the pad is chord 4', cp.chordPadSlot(t, pad, PAD_MIN), 3);
        cp.chordPadPress(pad, 3, t, 100, false);
        eq('an empty pad asks for notes', seqToastText(), 'CHORD 4: PLAY NOTES');
        ok('notes join it', cp.chordCaptureNote(57) && cp.chordCaptureNote(60) && cp.chordCaptureNote(64));
        eq('the toast follows', seqToastText(), 'CHORD 4: Am (A C E)');
        ok('the release is the chord pad\'s', cp.chordPadRelease(pad));
        eq('saved', ch.chordNotes(t, 3).join(), '57,60,64');
        ok('no pad collecting: notes play as usual', !cp.chordCaptureNote(62));

        cp.chordPadPress(pad, 3, t, 100, false);
        ok('a filled pad plays, it does not collect', !cp.chordCaptureNote(62));
        ok('the jog inverts the held pad', cp.chordPadJog(1));
        eq('one inversion up', ch.chordNotes(t, 3).join(), '60,64,69');
        cp.chordPadJog(1);
        cp.chordPadRelease(pad);
        eq('two', ch.chordNotes(t, 3).join(), '64,69,72');
        ok('no pad held: the jog is not ours', !cp.chordPadJog(1));
        undoOnce();
        eq('undo takes the inversions back together', ch.chordNotes(t, 3).join(), '57,60,64');

        const other = PAD_MIN + 24;                // chord 1
        cp.chordPadPress(other, 0, t, 100, true);
        cp.chordPadRelease(other);
        ok('Shift + a chord pad turns CHORD REC on', cp.chordRecActive());
        eq('and says what to do', seqToastText(), 'CHORD REC: PLAY NOTES, THEN A CHORD PAD');
        ok('nothing was saved on that pad', !ch.chordFilled(t, 0));
        ok('notes (pads or external keyboard) are collected', cp.chordCaptureNote(62));
        cp.chordCaptureNote(65); cp.chordCaptureNote(69);
        eq('the toast names them', seqToastText(), 'CHORD REC: Dm (D F A)');
        cp.chordPadPress(pad, 3, t, 100, false);
        cp.chordPadRelease(pad);
        eq('pushing a chord pad saves them there', ch.chordNotes(t, 3).join(), '62,65,69');
        ok('and ends CHORD REC', !cp.chordRecActive());
        ok('notes play as usual again', !cp.chordCaptureNote(60));
        undoOnce();
        eq('undo brings the old chord back', ch.chordNotes(t, 3).join(), '57,60,64');

        cp.chordPadPress(other, 0, t, 100, true);
        cp.chordCaptureNote(50);
        cp.chordPadPress(other, 0, t, 100, true);
        ok('Shift + a chord pad again cancels', !cp.chordRecActive());
        eq('saving nothing', ch.chordFilled(t, 0), false);
        cp.chordPadPress(other, 0, t, 100, true);
        ok('Back cancels too', cp.chordRecCancel() && !cp.chordRecActive());
        cp.chordPadPress(other, 0, t, 100, true);
        cp.chordPadPress(pad, 3, t, 100, false);
        eq('a chord pad with no notes collected changes nothing', ch.chordNotes(t, 3).join(), '57,60,64');
        ok('but ends it', !cp.chordRecActive());
    } finally {
        cp.resetChordPads();
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
        void eng;
    }
}

_log('\nTest: saved with the Set');
{
    ch.resetChords();
    keyboardState.octave[2] = 4;
    ch.setChord(2, 7, [48, 52, 55]);
    const blob = ui.serializeUiState();
    ui.resetUiState();
    eq('a new Set has no chords', ch.chordFilled(2, 7), false);
    ui.applyUiState(blob);
    keyboardState.octave[2] = 4;
    eq('the Set brings them back', ch.chordNotes(2, 7).join(), '48,52,55');
    ch.resetChords();
    keyboardState.chordPads.fill(0);
}

}
