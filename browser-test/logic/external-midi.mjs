/* browser-test/logic/external-midi.mjs — a USB-A keyboard (cable 2): the route
 * the engine is pushed (extmap) and the recording the UI forwards.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, lastMusicalOp, _log } from './harness.mjs';

export async function run() {
    _log('\nexternal MIDI keyboard:');
    const { installMockEngine, uninstallMockEngine } = await import('../mock-engine.mjs');
    const { seqEngineTick, resetSeqEngine } = await import('../../dist/esm/seq/engine.js');
    const { seqState, resetSeqState } = await import('../../dist/esm/seq/state.js');
    const { resetStepRec } = await import('../../dist/esm/seq/step-rec.js');
    const { resetSeqChord } = await import('../../dist/esm/seq/router-pads.js');
    const { selectTrack } = await import('../../dist/esm/track/focus.js');
    const { appState } = await import('../../dist/esm/app/state.js');
    const { onMidiMessageExternal } = await import('../../dist/esm/midi/external.js');

    const engine = installMockEngine();
    const reset = () => { resetSeqEngine(); resetSeqState(); resetStepRec(); resetSeqChord(); engine.reset(); };
    const lastOp = () => lastMusicalOp(engine.ops);
    const ext = (...b) => { onMidiMessageExternal(b); seqEngineTick(); };

    /* Fake the active track's synth slot as a drum rack (or not). */
    const setDrum = (t, cfg) => {
        const prev = appState.trackModels[t];
        appState.trackModels[t] = [prev?.[0], prev?.[1], { getDrumConfig: () => cfg }, ...(prev?.slice(3) ?? [])];
        return () => { appState.trackModels[t] = prev; };
    };

    reset();
    selectTrack(3);
    seqEngineTick(); seqEngineTick();   // the first tick only boots the engine
    eq('a melodic track routes the keyboard to its chain', engine.params.extmap, '3');

    selectTrack(5);
    seqEngineTick();
    eq('a track switch re-routes it', engine.params.extmap, '5');

    /* Session view changes what the PADS mean, not the keyboard. */
    seqState.sessionMode = true;
    seqEngineTick();
    eq('Session view keeps the keyboard on the track', engine.params.extmap, '5');
    seqState.sessionMode = false;

    /* Recording: a key is recorded like a pad, on any channel, with its velocity. */
    reset(); selectTrack(5); seqEngineTick();
    ext(0x93, 60, 90);
    eq('a key-on records on the active track', lastOp(), 'non 5 60 90');
    ext(0x83, 60, 0);
    eq('a key-off closes the capture', lastOp(), 'nof 5 60');

    /* The ledger: a key held through a track switch closes where it started. */
    ext(0x90, 62, 100);
    selectTrack(2);
    ext(0x90, 62, 0);
    eq('the capture-off follows the key, not the new track', lastOp(), 'nof 5 62');

    /* Wheels are live only. */
    const before = engine.ops.length;
    ext(0xB0, 1, 64);
    ext(0xE0, 0, 0x60);
    eq('mod wheel and pitch bend record nothing', engine.ops.length, before);

    /* A drum track: one key per pad, from note 36. */
    reset();
    const undo = setDrum(4, { padCount: 3, padNoteStart: 36, rawMidi: false, padNotes: [36, 38, 42] });
    selectTrack(4); seqEngineTick(); seqEngineTick();
    eq('a drum track pushes its pads\' notes', engine.params.extmap, '4,36,38,42');
    ext(0x90, 38, 80);
    eq('key 38 records the third pad\'s note', lastOp(), 'non 4 42 80');
    ext(0x80, 38, 0);
    const n = engine.ops.length;
    ext(0x90, 39, 80);
    ext(0x90, 35, 80);
    eq('keys outside the rack record nothing', engine.ops.length, n);

    /* The CCs of a macro with a target stay away from the synth. */
    const macros = await import('../../dist/esm/macro/macros.js');
    const { claimedCcs } = await import('../../dist/esm/track/ext-route.js');
    macros.resetMacros(); seqEngineTick();
    eq('a macro with nothing to turn claims no CC', claimedCcs(), '');
    macros.toggleMacroTarget(2, 0, { automatable: true, target: 'synth', ioKey: 'cutoff', key: 'cutoff', type: 'float', min: 0, max: 1 });
    seqEngineTick();
    eq('one with a target claims its own', engine.params.extcc, '22');
    macros.setMacroLearn(5); seqEngineTick();
    eq('while one learns, every CC is for it', engine.params.extcc, 'all');
    ext(0xB0, 74, 10);
    macros.setMacroLearn(-1); seqEngineTick();
    eq('learnt, but M6 turns nothing: the synth keeps CC 74', engine.params.extcc, '22');

    /* PRESSURE belongs to the selected track. */
    const pp = await import('../../dist/esm/track/pad-pressure.js');
    pp.restorePressure(null); seqEngineTick();
    eq('the engine is told the default', engine.params.padpress, '1');
    eq('and every track\'s, for what its clips recorded', engine.params.seqpress, '1'.repeat(16));
    pp.setPressure(6, 2); selectTrack(6); seqEngineTick();
    eq('and the selected track\'s own', engine.params.padpress, '2');
    eq('beside the others', engine.params.seqpress, '1111112111111111');
    pp.restorePressure(null); selectTrack(4); seqEngineTick();

    /* A re-dlopened engine knows no route. */
    resetSeqEngine();
    for (const k of ['extmap', 'extcc', 'padpress', 'seqpress']) engine.params[k] = undefined;
    seqEngineTick(); seqEngineTick();
    eq('the route is pushed again after an engine reset', engine.params.extmap, '4,36,38,42');
    eq('with the claimed CCs and the pressure', `${engine.params.extcc} ${engine.params.padpress} ${engine.params.seqpress}`, '22 1 ' + '1'.repeat(16));
    macros.resetMacros();
    undo();

    uninstallMockEngine();
    reset();
}
