/* browser-test/logic/chords-x6.mjs — X6, the refined chord mode: ROWS (how
 * many pad rows are chords), SOURCE KEY with VOICING (chords from ROOT and
 * KEY), and saving those with the Set.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: refined chord mode (X6)');

const L = await import('../../dist/esm/keyboard/layouts.js');
const ch = await import('../../dist/esm/keyboard/chords.js');
const kc = await import('../../dist/esm/keyboard/key-chords.js');
const st = await import('../../dist/esm/keyboard/state.js');
const ui = await import('../../dist/esm/seq/ui-state.js');
const { keyboardState } = st;

_log('\nTest: ROWS decides how many rows are chords');
{
    eq('1 row: the top row', [L.chordSlotOfPad(L.LAYOUT_CHORDS, 24, 1), L.chordSlotOfPad(L.LAYOUT_CHORDS, 23, 1)].join(), '0,-1');
    eq('2 rows: the second row down is chords 9-16', L.chordSlotOfPad(L.LAYOUT_CHORDS, 16, 2), 8);
    eq('2 rows: the row below is keyboard', L.chordSlotOfPad(L.LAYOUT_CHORDS, 15, 2), -1);
    eq('ALL: the bottom-right pad is chord 32', L.chordSlotOfPad(L.LAYOUT_CHORDS, 7, 4), 31);
    eq('ALL: the top row is still chords 1-8', L.chordSlotOfPad(L.LAYOUT_CHORDS, 31, 4), 7);
    const m2 = L.buildPadMap(0, L.LAYOUT_CHORDS, 0, 48, 2);
    ok('2 rows: two keyboard rows left', m2[0] === 45 && m2[8] === 50 && m2[16] === -1 && m2[24] === -1);
    ok('ALL: no keyboard', [...L.buildPadMap(0, L.LAYOUT_CHORDS, 0, 48, 4)].every((p) => p === -1));
    keyboardState.chordPads.fill(1);
    keyboardState.chordRows.fill(2);
    eq('the Set state reaches the pads', st.chordSlotAt(0, 0), 24);
    eq('and the pad map', st.padMapFor(0)[0], -1);
    keyboardState.chordRows.fill(0);
    eq('back to 1 row', st.padMapFor(0)[0] >= 0, true);
    ch.resetChords();
    ch.setChord(1, 31, [60, 64, 67]);
    ok('a track keeps 32 chord slots', ch.chordFilled(1, 31));
    ch.resetChords();
}

_log('\nTest: SOURCE KEY builds the chords from ROOT and KEY');
{
    eq('C major, degree 1: C E G', kc.keyChordNotes(48, 0, 0, 0).join(), '48,52,55');
    eq('degree 2: D F A', kc.keyChordNotes(48, 0, 0, 1).join(), '50,53,57');
    eq('degree 7: B D F', kc.keyChordNotes(48, 0, 0, 6).join(), '59,62,65');
    eq('pad 8: degree 1 an octave up', kc.keyChordNotes(48, 0, 0, 7).join(), '60,64,67');
    eq('7TH on degree 5: G7', kc.keyChordNotes(48, 0, 1, 4).join(), '55,59,62,65');
    eq('SUS2', kc.keyChordNotes(48, 0, 2, 0).join(), '48,50,55');
    eq('SUS4', kc.keyChordNotes(48, 0, 3, 0).join(), '48,53,55');
    eq('9TH', kc.keyChordNotes(48, 0, 4, 0).join(), '48,52,55,59,62');
    eq('POWER: root, fifth, octave', kc.keyChordNotes(48, 0, 5, 1).join(), '50,57,62');
    eq('A minor key gives its minor chord on 1', kc.keyChordNotes(57, 1, 0, 0).join(), '57,60,64');
    eq('the next row is the next voicing', kc.keyChordNotes(48, 0, 0, 8).join(), '48,52,55,59');
    eq('and wraps', kc.keyChordNotes(48, 0, 5, 8).join(), '48,52,55');

    ch.resetChords();
    keyboardState.octave[0] = 4;
    keyboardState.rootPc = 0;
    keyboardState.scale = 0;
    keyboardState.chordSource.fill(1);
    ok('every pad is filled', ch.chordFilled(0, 0) && ch.chordFilled(0, 31));
    eq('the track plays the key chord', ch.chordNotes(0, 0).join(), '48,52,55');
    keyboardState.rootPc = 2;
    eq('ROOT moves it', ch.chordNotes(0, 0).join(), '50,54,57');
    ch.setChord(0, 0, [1, 2, 3]);
    ok('nothing is saved over a key chord', !ch.invertChord(0, 0, 1));
    keyboardState.chordSource.fill(0);
    eq('USER: the saved chords untouched', ch.chordFilled(0, 0), false);
    keyboardState.rootPc = 0;
}

_log('\nTest: the pads are silent while the track menu (SELECT TYPE) is up');
{
    const pr = await import('../../dist/esm/track/pad-route.js');
    const tm = await import('../../dist/esm/seq/track-menu.js');
    const eng = installMockEngine();
    try {
        appState.activeTrack = appState.activeTrack ?? { index: 0 };
        const sent = [];
        const sync = () => { sent.length = 0; pr.syncPadRoute((k, v) => { if (k === 'padmap') sent.push(v); }); };
        pr.resetPadRoute();
        sync();
        ok('with no menu the engine plays the pads', Number(sent[0].split(',')[0]) >= 0);
        tm.openTrackMenu(appState.activeTrack.index);
        sync();
        eq('menu open: no chain answers a pad', sent[0].split(',')[0], '-1');
        tm.closeTrackMenu();
        sync();
        ok('closed: the pads play again', Number(sent[0].split(',')[0]) >= 0);
    } finally {
        uninstallMockEngine(); resetSeqEngine(); void eng;
    }
}

_log('\nTest: SELECT TYPE previews chord rows dimly, not black');
{
    const tp = await import('../../dist/esm/seq/type-preview.js');
    const C = await import('../../dist/esm/seq/colors.js');
    keyboardState.chordPads.fill(1);
    keyboardState.chordRows.fill(2);   // ALL
    eq('a chord pad in the INSTR preview', tp.typePreviewColor(0, 0, 'instr', false), C.C_DARKGREY);
    keyboardState.chordRows.fill(0);
    keyboardState.chordPads.fill(0);
}

_log('\nTest: SOURCE KEY ends a CHORD REC begun under USER');
{
    const cp = await import('../../dist/esm/keyboard/chord-pads.js');
    const mpa = await import('../../dist/esm/seq/main-page-apply.js');
    ch.resetChords(); cp.resetChordPads();
    keyboardState.chordSource.fill(0);
    cp.chordPadPress(68 + 24, 0, 0, 100, true);   // Shift + chord pad: CHORD REC
    ok('CHORD REC on', cp.chordRecActive());
    mpa.applyChordSetting('chordSource', 1, 2);
    ok('SOURCE KEY turns it off', !cp.chordRecActive());
    mpa.applyChordSetting('chordSource', 0, 2);
    cp.resetChordPads();
}

_log('\nTest: ROWS, SOURCE and VOICING are saved with the Set');
{
    keyboardState.chordRows.fill(2); keyboardState.chordSource.fill(1); keyboardState.voicing.fill(4);
    const blob = ui.serializeUiState();
    ui.resetUiState();
    eq('a new Set: 1 row, USER, TRIAD', [keyboardState.chordRows[5], keyboardState.chordSource[5], keyboardState.voicing[5]].join(), '0,0,0');
    ui.applyUiState(blob);
    eq('the Set brings them back', [keyboardState.chordRows[5], keyboardState.chordSource[5], keyboardState.voicing[5]].join(), '2,1,4');
    ui.resetUiState();
    keyboardState.chordPads.fill(0);
}


}
