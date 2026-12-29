/* browser-test/logic/chords-per-track.mjs — issue 2: the chord pads (LAYOUT
 * Chords, ROWS, SOURCE, VOICING) are a setting of the track. They were one for
 * the whole Set, so choosing them for one track put them on every other, and
 * turning them off on a second track took them from the first.
 *
 * Turned through the Set page's own cells, read from the map the engine plays.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: chord pads are per track (issue 2)');

const L = await import('../../dist/esm/keyboard/layouts.js');
const st = await import('../../dist/esm/keyboard/state.js');
const ch = await import('../../dist/esm/keyboard/chords.js');
const cp = await import('../../dist/esm/keyboard/chord-pads.js');
const pr = await import('../../dist/esm/track/pad-route.js');
const ui = await import('../../dist/esm/seq/ui-state.js');
const { selectTrack } = await import('../../dist/esm/track/focus.js');
const { padColor } = await import('../../dist/esm/seq/pads.js');
const { setParamsSource } = await import('../../dist/esm/seq/set-params-contract.js');
const C = await import('../../dist/esm/seq/colors.js');

const { keyboardState } = st;
const PAD_MIN = 68, LEAD = 0, BASS = 1;
const page = setParamsSource();
const turn = (key, v) => page.setParam('setparams:' + key, String(v));
const read = (...keys) => keys.map((k) => page.getParam('setparams:' + k)).join();
const [FOURTH, PIANO, CHORDS] = [0, 1, 2], ALL = 2, KEY = 1, NINTH = 4;

const before = appState.activeTrack;
const eng = installMockEngine();
try {
    const map = () => { let m = ''; pr.resetPadRoute(); pr.syncPadRoute((k, v) => { if (k === 'padmap') m = v; }); return m.split(',').slice(1); };
    ui.resetUiState();
    selectTrack(BASS);
    const plain = map().join();

    _log('\nTest: chord pads on one track leave the next as it was');
    selectTrack(LEAD);
    turn('layout', CHORDS); turn('chordrows', ALL); turn('chordsrc', KEY); turn('voicing', NINTH);
    ok('the first track plays chords on every pad', map().every((p) => p.includes('+')));
    selectTrack(BASS);
    eq('the second still plays its keys', map().join(), plain);
    eq('and the Set page shows its own settings', read('layout', 'chordrows', 'chordsrc', 'voicing'), '0,0,0,0');
    ok('no pad of it is a chord pad', Array.from({ length: 32 }, (_, i) => st.chordSlotAt(BASS, i)).every((s) => s === -1));

    _log('\nTest: changing them on the second track leaves the first');
    turn('layout', CHORDS); turn('chordrows', 1); turn('chordrows', 0);
    eq('its top row is empty chord pads', padColor(PAD_MIN + 24, PAD_MIN, BASS, false), C.C_DARKGREY);
    turn('layout', FOURTH);
    eq('and its keys come back', map().join(), plain);
    selectTrack(LEAD);
    eq('the first keeps its settings', read('layout', 'chordrows', 'chordsrc', 'voicing'), [CHORDS, ALL, KEY, NINTH].join());
    ok('and its chords', map().every((p) => p.includes('+')));
    eq('lit in its colour', padColor(PAD_MIN + 24, PAD_MIN, LEAD, false), C.trackColor(LEAD));

    _log('\nTest: 4th, Piano and MODE are still the whole Set\'s');
    selectTrack(BASS);
    turn('layout', PIANO);
    selectTrack(3);
    eq('Piano reaches the other tracks', read('layout'), String(PIANO));
    selectTrack(LEAD);
    eq('but not one with chord pads', read('layout'), String(CHORDS));
    turn('mode', 1);
    eq('MODE leaves the chord pads', read('mode', 'layout'), '1,' + CHORDS);
    selectTrack(BASS);
    eq('and reaches every track', read('mode'), '1');

    _log('\nTest: turning past Piano to Chords does not leave the others on Piano');
    const clock = Date.now; let now = 1e6;
    Date.now = () => now;
    try {
        ui.resetUiState(); selectTrack(LEAD);
        turn('layout', PIANO); now += 300; turn('layout', CHORDS);
        eq('the others are still on 4th', [st.layoutOf(LEAD), st.layoutOf(BASS)].join(), [CHORDS, FOURTH].join());
        now += 300; turn('layout', PIANO); now += 300; turn('layout', CHORDS);
        eq('nor after going back and forth', st.layoutOf(BASS), FOURTH);
        now += 5000; turn('layout', PIANO); now += 300; turn('layout', FOURTH);
        eq('back down: 4th everywhere', [st.layoutOf(LEAD), st.layoutOf(BASS)].join(), [FOURTH, FOURTH].join());
        now += 5000; turn('layout', PIANO); now += 5000; turn('layout', CHORDS);
        eq('a Piano that was chosen stays the Set\'s', st.layoutOf(BASS), PIANO);
        ui.resetUiState(); now += 5000;
        turn('layout', PIANO); selectTrack(BASS); now += 300; turn('layout', CHORDS);
        eq('and so does one chosen on another track', st.layoutOf(LEAD), PIANO);
    } finally { Date.now = clock; }
    ui.resetUiState();
    selectTrack(LEAD); turn('layout', CHORDS); turn('voicing', NINTH);

    _log('\nTest: a Set keeps them per track');
    selectTrack(5); turn('layout', CHORDS); turn('voicing', 2);
    const blob = ui.serializeUiState();
    ui.resetUiState();
    eq('a new Set has none', keyboardState.chordPads.join(''), '0'.repeat(16));
    ui.applyUiState(blob);
    eq('the Set brings them back', keyboardState.chordPads.join(''), '1000010000000000');
    eq('each with its own voicing', [keyboardState.voicing[LEAD], keyboardState.voicing[5], keyboardState.voicing[BASS]].join(), [NINTH, 2, 0].join());

    _log('\nTest: a Set from 0.39.0 opens as it was');
    ui.applyUiState(JSON.stringify({ oct: new Array(16).fill(4), rootPc: 0, scale: 0, mode: 0, layout: 2, chordRows: 1, chordSource: 1, voicing: 3 }));
    eq('chord pads on every track', [keyboardState.chordPads, keyboardState.chordRows, keyboardState.chordSource, keyboardState.voicing]
        .map((a) => a.join('')).join(), [1, 1, 1, 3].map((v) => String(v).repeat(16)).join());
    selectTrack(BASS); turn('layout', FOURTH);
    selectTrack(LEAD);
    eq('and one track can leave them', read('layout'), String(CHORDS));
    ui.applyUiState(JSON.stringify({ oct: new Array(16).fill(4), mode: 0, layout: 1 }));
    eq('Piano stays Piano', keyboardState.layout + ':' + keyboardState.chordPads.join(''), '1:' + '0'.repeat(16));

    _log('\nTest: CHORD REC does not follow to a track without chord pads');
    ui.resetUiState(); cp.resetChordPads();
    selectTrack(LEAD); turn('layout', CHORDS);
    cp.chordPadPress(PAD_MIN + 24, 0, LEAD, 100, true);
    map();
    ok('CHORD REC stays on where it began', cp.chordRecActive());
    selectTrack(2); turn('layout', CHORDS); map();
    ok('and on another track with chord pads', cp.chordRecActive());
    selectTrack(BASS); map();
    ok('a track without them ends it', !cp.chordRecActive());
    ok('so its notes play as usual', !cp.chordCaptureNote(60));
} finally {
    cp.resetChordPads(); ui.resetUiState(); pr.resetPadRoute();
    uninstallMockEngine(); resetSeqEngine(); void eng;
    if (before) selectTrack(before.index);
}

}
