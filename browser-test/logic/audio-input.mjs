/* browser-test/logic/audio-input.mjs — an AUDIO track's INPUT, IN GAIN and
 * MONITOR (R5): the track menu's rows, undo, saving with the Set, and the
 * engine sync (`ainp`).
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine,
         resetUndoState, resetUndoGroups, undoOnce } from './harness.mjs';

export async function run() {

_log('\nlogic: audio track input (R5)');

const tt = await import('../../dist/esm/track/track-type.js');
const ai = await import('../../dist/esm/track/audio-input.js');
const menu = await import('../../dist/esm/seq/track-menu.js');
const rows = await import('../../dist/esm/seq/track-menu-audio.js');
const ui = await import('../../dist/esm/seq/ui-state.js');
const se = await import('../../dist/esm/seq/engine.js');

_log('\nTest: the track menu sets INPUT, IN GAIN and MONITOR, one undo step each');
{
    const eng = installMockEngine();
    se.seqEngineTick(); se.seqEngineTick();
    resetUndoState(); resetUndoGroups();
    tt.resetTrackTypes(); ai.restoreAudioInputs(null);
    try {
        menu.openTrackMenu(2);
        eq('an instrument track has no input rows', menu.buildTrackMenuVM().rows.slice(5).map((r) => r.name).join(), 'PADS,PRESSURE');
        for (let i = 0; i < 9; i++) menu.trackMenuJog(1);
        eq('the jog stops below LOAD SOUND', menu.trackMenuRow(), menu.ROW_LOAD + 2);
        menu.closeTrackMenu();
        tt.setTrackType(2, 'audio');
        menu.openTrackMenu(2);
        const vm = menu.buildTrackMenuVM();
        eq('an audio track has four more', vm.rows.slice(5).map((r) => r.name + ' ' + r.value).join(', '),
           'INPUT STEREO, IN GAIN 0 DB, MONITOR AUTO, MODE -');
        for (let i = 0; i < 3; i++) menu.trackMenuJog(1);
        eq('INPUT below LOAD SOUND', menu.trackMenuRow(), rows.ROW_INPUT);
        menu.trackMenuClick(''); menu.trackMenuJog(1);
        eq('picked like TYPE', menu.buildTrackMenuVM().rows[5].value, '< LEFT >');
        eq('nothing set yet', ai.audioInputOf(2).mode, 0);
        menu.trackMenuClick('');
        eq('the second click sets it', ai.audioInputOf(2).mode, 1);
        menu.trackMenuJog(1);
        menu.trackMenuClick('');
        for (let i = 0; i < 6; i++) menu.trackMenuJog(1);
        menu.trackMenuClick('');
        eq('IN GAIN in dB', menu.buildTrackMenuVM().rows[6].value, '+6 DB');
        menu.trackMenuJog(1); menu.trackMenuClick(''); menu.trackMenuJog(1); menu.trackMenuJog(1);
        menu.trackMenuCancelPick();
        eq('Back leaves MONITOR as it was', ai.audioInputOf(2).mon, 0);
        menu.trackMenuClick(''); menu.trackMenuJog(1); menu.trackMenuClick('');
        eq('MONITOR ON', menu.buildTrackMenuVM().rows[7].value, 'ON');
        se.seqEngineTick();
        eq('the engine is told', eng.params.ainp, '2 1 6 1');
        const inputs = rows.audioChoices(2, rows.ROW_INPUT).map((v) => rows.audioLabel(rows.ROW_INPUT, v));
        eq('INPUT also offers the other tracks and MASTER', inputs.join(' '),
           'STEREO LEFT RIGHT T1 T2 T4 T5 T6 T7 T8 T9 T10 T11 T12 T13 T14 T15 T16 MASTER');
        for (let i = 0; i < 2; i++) menu.trackMenuJog(-1);
        menu.trackMenuClick('');
        for (let i = 0; i < 17; i++) menu.trackMenuJog(1);
        menu.trackMenuClick('');
        eq('resampling the master', menu.buildTrackMenuVM().rows[5].value, 'MASTER');
        eq('MONITOR has no say then', menu.buildTrackMenuVM().rows[7].value, '-');
        se.seqEngineTick();
        eq('the engine is told', eng.params.ainp, '2 19 6 1');
        undoOnce();
        eq('undo takes INPUT back', ai.audioInputOf(2).mode, 1);
        for (let i = 0; i < 2; i++) menu.trackMenuJog(1);
        undoOnce();
        eq('undo takes MONITOR back', ai.audioInputOf(2).mon, 0);
        eq('one step at a time', ai.audioInputOf(2).gain, 6);
        se.seqEngineTick();
        eq('and tells the engine', eng.params.ainp, '2 1 6 0');
        menu.closeTrackMenu();
        tt.setTrackType(2, 'auto');
        menu.openTrackMenu(2);
        menu.trackMenuJog(1); menu.trackMenuJog(1);
        ok('rows that went away are not left selected', menu.buildTrackMenuVM().selected <= menu.ROW_LOAD);
    } finally {
        menu.closeTrackMenu();
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
        tt.resetTrackTypes();
    }
}

_log('\nTest: saved with the Set');
{
    ai.restoreAudioInputs(null);
    ai.setAudioInput(9, { mode: 2, gain: -12, mon: 2 });
    ai.setAudioInput(10, { mode: 77, gain: 99, mon: -1 });
    eq('values are clamped', JSON.stringify(ai.audioInputOf(10)), '{"mode":19,"gain":24,"mon":0}');
    const blob = ui.serializeUiState();
    ui.resetUiState();
    eq('a new Set starts on the defaults', JSON.stringify(ai.audioInputOf(9)), '{"mode":0,"gain":0,"mon":0}');
    ui.applyUiState(blob);
    eq('the Set brings them back', JSON.stringify(ai.audioInputOf(9)), '{"mode":2,"gain":-12,"mon":2}');
    ui.applyUiState(JSON.stringify({}));
    eq('a Set written before has the defaults', JSON.stringify(ai.audioInputOf(9)), '{"mode":0,"gain":0,"mon":0}');
}

}
