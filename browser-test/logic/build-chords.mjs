/* browser-test/logic/build-chords.mjs — SOURCE BUILD: chords made with
 * switches (keyboard/build-chords.ts), its pads (keyboard/build-pads.ts), and
 * PADS in the track menu (keyboard/pads-mode.ts).
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine,
         resetUndoState, resetUndoGroups, undoOnce, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: BUILD chords and PADS');

const L = await import('../../dist/esm/keyboard/layouts.js');
const st = await import('../../dist/esm/keyboard/state.js');
const ch = await import('../../dist/esm/keyboard/chords.js');
const cp = await import('../../dist/esm/keyboard/chord-pads.js');
const bc = await import('../../dist/esm/keyboard/build-chords.js');
const bp = await import('../../dist/esm/keyboard/build-pads.js');
const pm = await import('../../dist/esm/keyboard/pads-mode.js');
const pr = await import('../../dist/esm/track/pad-route.js');
const tt = await import('../../dist/esm/track/track-type.js');
const ui = await import('../../dist/esm/seq/ui-state.js');
const se = await import('../../dist/esm/seq/step-edit.js');
const tv = await import('../../dist/esm/seq/type-preview.js');
const tp = await import('../../dist/esm/seq/type-picker-vm.js');
const menu = await import('../../dist/esm/seq/track-menu.js');
const below = await import('../../dist/esm/seq/track-menu-below.js');
const { padColor } = await import('../../dist/esm/seq/pads.js');
const { seqState, resetSeqState } = await import('../../dist/esm/seq/state.js');
const { seqToastText } = await import('../../dist/esm/seq/render.js');
const { peekSeqCmdQueue, engineReady, seqEngineTick } = await import('../../dist/esm/seq/engine.js');
const { wrapWords } = await import('../../dist/esm/renderer/wrap.js');
const { DESC_LINES } = await import('../../dist/esm/renderer/type-picker-view.js');
const { fontWidth } = await import('../../dist/esm/font/index.js');
const C = await import('../../dist/esm/seq/colors.js');
const { setParamsSource } = await import('../../dist/esm/seq/set-params-contract.js');
const { SET_PARAMS_COMPONENT } = await import('../../dist/esm/chain/config.js');
const { keyboardState } = st;

const PAD_MIN = 68, t = 0;
/* 3RD 5TH 7TH 9TH 11TH 13TH SUS2 SUS4, then INV- INV+ OPEN BASS and the sets. */
const AT = { p3: 16, p5: 17, p7: 18, p9: 19, p11: 20, p13: 21, s2: 22, s4: 23, down: 24, up: 25, open: 26, bass: 27, set1: 28, set4: 31 };
const press = (k, at = 1000, shift = false) => bp.buildPadPress(PAD_MIN + AT[k], AT[k], t, shift, at);
const release = (k, at = 1100) => bp.buildPadRelease(PAD_MIN + AT[k], at);
const tap = (...ks) => { for (const k of ks) { press(k); release(k); } };
const notes = (slot = 0) => ch.chordNotes(t, slot).join();
const name = (slot = 0) => bc.buildName(t, slot);
const sent = (fn) => { const n = peekSeqCmdQueue().length; fn(); return peekSeqCmdQueue().slice(n).filter((o) => !/^(usnap|ucommit|udrop)/.test(o)).join(' | '); };

function setUp() {
    ui.resetUiState(); resetSeqState(); se.resetStepEdit(); cp.resetChordPads(); bp.resetBuildPads();
    resetUndoState(); resetUndoGroups();
    appState.activeTrack = { index: t };
    pm.setPadsMode(t, 'build');
}

installMockEngine();
try {
    tt.resetTrackTypes();

    _log('\nTest: a chord on each note of the key');
    {
        setUp();
        eq('C major', notes(0), '48,52,55');
        eq('D minor', notes(1), '50,53,57');
        eq('the second row an octave up', notes(8), '60,64,67');
        eq('names', [0, 1, 6].map(name).join(), 'C MAJ,D MIN,B DIM');
        keyboardState.scale = 1; keyboardState.rootPc = 9;
        eq('ROOT and KEY move them', name(0) + ' ' + notes(0), 'A MIN 57,60,64');
        keyboardState.scale = 9; keyboardState.rootPc = 0;
        eq('a key of five notes: the row above is still the octave', notes(8).split(',')[0], '60');
        ok('and it is named by its notes', /^C /.test(name(0)) && name(0).split(' ').length === 3);
    }

    _log('\nTest: the switches');
    {
        setUp();
        tap('p7');
        eq('7TH', name(0) + '/' + name(4), 'C MAJ7/G 7');
        eq('it says so', seqToastText(), '7TH ON: C MAJ7');
        tap('p9');
        eq('9TH', name(0) + ' ' + notes(0), 'C MAJ9 48,52,55,59,62');
        tap('s4');
        eq('SUS4 goes in the place of the 3RD', name(4), 'G 9 SUS4');
        tap('s2');
        eq('SUS2 in the place of SUS4', notes(0), '48,50,55,59,62');
        tap('p3');
        eq('and back', notes(0), '48,52,55,59,62');
        tap('p11', 'p13', 'bass');
        const most = [...Array(16).keys()].map((s) => ch.chordNotes(t, s).length);
        ok('never more than eight notes', Math.max(...most) === 8);
        setUp();
        tap('p3');
        eq('no third', name(0), 'C 5');
        tap('p5');
        eq('nothing but the root', notes(0) + ' ' + name(0), '48 C');
    }

    _log('\nTest: turned over, opened, with a bass note');
    {
        setUp();
        tap('up');
        eq('first inversion', name(0) + ' ' + notes(0), 'C MAJ/E 52,55,60');
        tap('up', 'up', 'up');
        eq('no further than it has notes', bc.buildOf(t).inv, 2);
        tap('p5');
        eq('fewer notes, fewer turns', bc.buildOf(t).inv, 1);
        setUp();
        tap('open');
        eq('OPEN', notes(0), '48,55,64');
        tap('bass');
        eq('BASS', notes(0), '36,48,55,64');
        tap('down');
        eq('root position is the end', seqToastText(), 'ROOT POSITION: C MAJ');
    }

    _log('\nTest: four sets');
    {
        setUp();
        ok('set 1 is on: a triad', bp.buildLight(t, AT.set1).on);
        tap('set4');
        eq('set 4', name(0), 'C SUS4');
        tap('p7');
        ok('none of them now', [0, 1, 2, 3].every((i) => !bp.buildLight(t, AT.set1 + i).on));
        press('set1', 1000, true); release('set1');
        eq('Shift stores', seqToastText(), 'SET 1 STORED');
        eq('without another chord', name(0), 'C 7 SUS4'.replace('7', 'MAJ7'));
        tap('set4', 'set1');
        eq('and it is there', name(4), 'G 7 SUS4');
        undoOnce();
        eq('undo brings the old set back', bc.buildOf(t).sets[0], 0b11);
        eq('not the switches', name(4), 'G 7 SUS4');
        eq('another track has its own', bc.buildOf(1).on, 0b11);
    }

    _log('\nTest: a chord that sounds follows');
    {
        setUp();
        for (let i = 0; i < 40 && !engineReady(); i++) seqEngineTick();
        ok('the engine answers', engineReady());
        cp.chordPadPress(PAD_MIN, 0, t, 90, false);
        eq('7TH while it is held', sent(() => press('p7')), 'non 0 59 90');
        release('p7');
        eq('it sounds', cp.chordPadsSounding().join(), '48,52,55,59');
        eq('and off again', sent(() => tap('p7')), 'nof 0 59');
        eq('SUS4 changes one note', sent(() => tap('s4')), 'nof 0 52 | non 0 53 90');
        eq('the end ends what sounds', sent(() => cp.chordPadRelease(PAD_MIN)), 'nof 0 48 | nof 0 53 | nof 0 55');
        cp.chordPadPress(PAD_MIN, 0, t, 90, false);
        ok('the jog turns it over', cp.chordPadJog(1));
        eq('as INV + does', bc.buildOf(t).inv, 1);
        cp.chordPadRelease(PAD_MIN);
        eq('nothing hangs', cp.chordPadsSounding().length, 0);
    }

    _log('\nTest: held while a chord is played, a switch is only borrowed');
    {
        setUp();
        press('p7', 1000);
        cp.chordPadPress(PAD_MIN, 0, t, 90, false);
        eq('it counts', name(0), 'C MAJ7');
        release('p7', 1500);
        eq('until it is let go', name(0), 'C MAJ');
        cp.chordPadRelease(PAD_MIN);
        press('p7', 1000); release('p7', 5000);
        eq('nothing played: it stays', name(0), 'C MAJ7');
        press('s4', 1000);
        cp.chordPadPress(PAD_MIN, 0, t, 90, false); cp.chordPadRelease(PAD_MIN);
        release('s4', 1500);
        eq('the 3RD comes back for SUS4', name(0), 'C MAJ7');
        press('open', 1000);
        cp.chordPadPress(PAD_MIN, 0, t, 90, false); cp.chordPadRelease(PAD_MIN);
        release('open', 1100);
        ok('a quick one stays', bc.buildOf(t).open);
    }

    _log('\nTest: on a held step');
    {
        setUp();
        seqState.lenSteps = 16;
        se.editStepDown(3);
        seqState.holdStep = 3;
        const put = sent(() => cp.chordPadPress(PAD_MIN, 0, t, 90, false));
        eq('the chord', put, 'ltog 0 3 48 90 | ltog 0 3 52 90 | ltog 0 3 55 90');
        seqState.holdNotes = [48, 52, 55]; seqState.holdVel = 90;
        eq('a switch changes it there', sent(() => tap('p7')), 'ltog 0 3 59 90');
        eq('and once more', sent(() => tap('s4')), 'ltog 0 3 52 90 | ltog 0 3 53 90');
        seqState.holdNotes = [40, 41];
        eq('other notes are left alone', sent(() => tap('p7')), '');
        ok('the step is not toggled', !se.editStepUp(3));
    }

    _log('\nTest: the pads and the engine');
    {
        setUp();
        const map = () => { const out = []; pr.resetPadRoute(); pr.syncPadRoute((k, v) => { if (k === 'padmap') out.push(v); }); return out[0].split(',').slice(1); };
        const m = map();
        eq('chords below', [m[0], m[8]].join(' '), '48+52+55 60+64+67');
        ok('the switches play nothing', m.slice(16).every((v) => v === '-1'));
        keyboardState.chordRows[t] = 1;
        ok('ROWS changes nothing', map().join() === m.join());
        keyboardState.chordRows[t] = 0;
        const col = (i) => padColor(PAD_MIN + i, PAD_MIN, t, false);
        eq('the root in the track\'s colour', [col(0), col(7), col(8)].every((c) => c === C.trackColor(t)), true);
        eq('the others grey', col(1), C.C_LIGHTGREY);
        ok('a switch is bright when it is on', col(AT.p3) !== col(AT.p7) && col(AT.p3) === col(AT.p5));
        tt.setTrackType(t, 'mono');
        ok('a MONO track has its line pads', !bp.isBuildPad(t, 20) && st.layoutOf(t) === L.LAYOUT_LINE);
        tt.resetTrackTypes();
        const cell = (k) => JSON.parse(setParamsSource().getParam(SET_PARAMS_COMPONENT + ':chain_params')).find((p) => p.key === k);
        const rows = cell('chordrows');
        eq('ROWS and VOICING have nothing to say', [rows, cell('voicing')].map((c) => c.options.join()).join(), '-,-');
        cp.chordPadPress(PAD_MIN, 0, t, 90, true);
        eq('Shift + a chord: nothing to save', seqToastText(), 'BUILD: SOURCE USER TO EDIT');
        cp.chordPadRelease(PAD_MIN);
    }

    _log('\nTest: saved with the Set');
    {
        setUp();
        tap('p7', 'up', 'open', 'bass');
        const blob = ui.serializeUiState(), was = JSON.stringify(bc.buildOf(t));
        ui.resetUiState();
        eq('a new Set starts plain', bc.buildOf(t).on + ',' + keyboardState.chordSource[t], '3,0');
        ui.applyUiState(blob);
        eq('and it comes back', JSON.stringify(bc.buildOf(t)) + keyboardState.chordSource[t], was + '2');
        const o = JSON.parse(blob);
        delete o.build; o.chordSource = [1];
        ui.applyUiState(JSON.stringify(o));
        eq('an older Set', bc.buildOf(t).on + ',' + keyboardState.chordSource[t], '3,1');
        o.build = [[0b11000001, 99, 'x', null, -4, 'y'], 'no'];
        ui.applyUiState(JSON.stringify(o));
        eq('a damaged one', JSON.stringify(bc.buildOf(t)), JSON.stringify({ on: 1, inv: 1, open: false, bass: false, sets: [3, 7, 13, 130] }));
    }

    _log('\nTest: PADS in the track menu');
    {
        setUp();
        pm.setPadsMode(t, 'fourths');
        eq('what the pads are', pm.PADS_MODES.map((m) => { pm.setPadsMode(2, m); return pm.padsModeOf(2); }).join(), pm.PADS_MODES.join());
        pm.setPadsMode(2, 'fourths');
        menu.openTrackMenu(2);
        for (let i = 0; i < 3; i++) menu.trackMenuJog(1);
        const row = () => menu.buildTrackMenuVM().rows[below.ROW_PADS];
        eq('three below FREEZE', menu.trackMenuRow() + ' ' + row().name + ' ' + row().value, below.ROW_PADS + ' PADS KEYS 4TH');
        eq('no list before the click', menu.trackMenuPadsCursor(), null);
        menu.trackMenuClick('');
        for (let i = 0; i < 4; i++) menu.trackMenuJog(1);
        eq('the cursor follows the jog', menu.trackMenuPadsCursor(), 'build');
        eq('nothing is set yet', pm.padsModeOf(2), 'fourths');
        menu.trackMenuClick('');
        eq('a click sets it, on the menu\'s track only', [pm.padsModeOf(2), pm.padsModeOf(0), row().value].join(), 'build,fourths,BUILD');
        undoOnce();
        eq('one undo step', pm.padsModeOf(2), 'fourths');
        menu.trackMenuKnob(8); 
        ok('knob 1 opens the list, and does not set', menu.trackMenuPadsCursor() !== null && pm.padsModeOf(2) === 'fourths');
        menu.trackMenuCancelPick();
        tt.setTrackType(2, 'mono');
        menu.trackMenuClick('');
        ok('a MONO track has its own', row().value === '-' && !menu.trackMenuPicking());
        eq('and says so', menu.buildTrackMenuVM().help, 'A MONO track has pads of its own.');
        tt.resetTrackTypes();
        menu.closeTrackMenu();

        for (const mode of [L.MODE_CHROMATIC, L.MODE_IN_KEY]) {
            keyboardState.mode = mode;
            const w = 128 - (12 + 8 + Math.max(...pm.PADS_MODES.map((m) => fontWidth(pm.padsModeLabel(m))))) - 6;
            ok('each text fits beside the list', pm.PADS_MODES.every((m) => wrapWords(pm.padsModeHint(m), w).length <= DESC_LINES));
        }
        eq('In Key has no piano', tp.buildPadsPickerVM(0, 'piano', 'build').rows.map((r) => r.label).join(), 'KEYS 4TH,INLINE,OWN CHORDS,KEY CHORDS,BUILD');
        keyboardState.mode = L.MODE_CHROMATIC;
    }

    _log('\nTest: PADS on the pads, while it is picked');
    {
        setUp();
        const all = (m) => [...Array(32).keys()].map((i) => tv.padsPreviewColor(i, 1, m));
        const seen = pm.PADS_MODES.map((m) => all(m).join());
        ok('the keyboards differ, and BUILD from all', seen[0] !== seen[1] && seen.indexOf(seen[4]) === 4);
        ok('chords above the keys', all('key').slice(24).every((c) => c === C.C_DARKGREY) && all('key').slice(0, 24).includes(C.trackColorDim(1)));
        ok('BUILD: no dark pad', all('build').every((c) => c !== C.C_BLACK));
        const painted = [];
        ok('it owns the pads', tv.typePreviewPaint('build', 1, false, (i, c) => { painted.push(c); return true; }));
        eq('and paints that', painted.join(), all('build').join());
        eq('INSTR shows what the track has', [...Array(32).keys()].map((i) => tv.typePreviewColor(i, t, 'instr', false)).join(),
            [...Array(32).keys()].map((i) => tv.padsPreviewColor(i, t, 'build')).join());
        tv.typePreviewPaint(null, 1, false, () => true);
    }
} finally {
    ui.resetUiState(); tt.resetTrackTypes(); menu.closeTrackMenu();
    cp.resetChordPads(); bp.resetBuildPads(); se.resetStepEdit(); pr.resetPadRoute();
    resetSeqState(); uninstallMockEngine(); resetSeqEngine(); resetUndoState(); resetUndoGroups();
}
}
