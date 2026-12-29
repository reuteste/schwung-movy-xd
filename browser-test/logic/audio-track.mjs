/* browser-test/logic/audio-track.mjs — R5 AUDIO tracks, the UI's half: the
 * track menu's AUDIO (with its confirm and undo), the engine sync, the
 * status fields, the wave view and the Session look.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine,
         resetUndoState, resetUndoGroups, undoOnce, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: AUDIO tracks (R5)');

const tt = await import('../../dist/esm/track/track-type.js');
const menu = await import('../../dist/esm/seq/track-menu.js');
const at = await import('../../dist/esm/seq/audio-track.js');
const ses = await import('../../dist/esm/seq/session.js');
const col = await import('../../dist/esm/seq/colors.js');
const fv = await import('../../dist/esm/seq/frozen-view-vm.js');
const st = await import('../../dist/esm/seq/state.js');

const toAudio = (synth) => {
    menu.openTrackMenu(2);
    menu.trackMenuJog(-1); menu.trackMenuJog(-1);
    menu.trackMenuClick(synth);
    for (let i = 0; i < 6; i++) menu.trackMenuJog(1);
    eq('AUDIO is the last TYPE', menu.buildTrackMenuVM().rows[0].value, '< AUDIO >');
    menu.trackMenuClick(synth);
};

_log('\nTest: TYPE → AUDIO');
{
    tt.resetTrackTypes();
    const eng = installMockEngine();
    resetUndoState(); resetUndoGroups();
    try {
        toAudio('');
        eq('an empty track turns AUDIO at once', tt.trackType(2), 'audio');
        ok('the menu stays open', menu.trackMenuActive() && !menu.trackMenuPicking());
        eq('nothing to freeze', menu.buildTrackMenuVM().rows[2].value, '-');
        menu.trackMenuJog(1); menu.trackMenuJog(1);
        menu.trackMenuClick('');
        ok('a freeze click does nothing', menu.trackMenuActive());
        menu.closeTrackMenu();
        undoOnce();
        eq('undo takes it back', tt.trackType(2), 'auto');

        toAudio('OB-Xd');
        eq('a track with a synth asks first', menu.buildTrackMenuVM().rows[0].value, 'CONFIRM?');
        ok('saying what goes', /unloaded/.test(menu.buildTrackMenuVM().hint));
        eq('not yet', tt.trackType(2), 'auto');
        menu.trackMenuCancelPick();
        eq('Back leaves it', tt.trackType(2), 'auto');
        ok('and the confirm', menu.buildTrackMenuVM().rows[0].value !== 'CONFIRM?');
        menu.closeTrackMenu();
        toAudio('OB-Xd');
        menu.trackMenuClick('OB-Xd');
        eq('the second click makes it AUDIO', tt.trackType(2), 'audio');
        menu.closeTrackMenu();
        undoOnce();
        eq('one undo puts it back', tt.trackType(2), 'auto');
    } finally {
        menu.closeTrackMenu();
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
        void eng;
    }
}

_log('\nTest: the engine is told, and AUDIO takes no notes');
{
    tt.resetTrackTypes();
    tt.resetMonoSync();
    const cmds = [];
    tt.audioSyncTick((c) => cmds.push(c));
    eq('a fresh engine has none: nothing sent', cmds.length, 0);
    tt.setTrackType(3, 'audio');
    tt.audioSyncTick((c) => cmds.push(c));
    tt.audioSyncTick((c) => cmds.push(c));
    eq('once', cmds.join(','), 'taud 3 1');
    ok('no track sends its notes to an audio track', tt.noteToChoices(0).indexOf(3) < 0);
    tt.setTrackType(3, 'auto');
    tt.audioSyncTick((c) => cmds.push(c));
    eq('and back', cmds.join(','), 'taud 3 1,taud 3 0');
    tt.resetTrackTypes();
}

_log('\nTest: loading a WAV into a clip');
{
    const ab = await import('../../dist/esm/seq/audio-browse.js');
    const se = await import('../../dist/esm/seq/engine.js');
    const eng = installMockEngine();
    se.seqEngineTick(); se.seqEngineTick();   // booted, as on device
    resetUndoState(); resetUndoGroups();
    ab.resetAudioBrowse();
    try {
        const start = ab.audioBrowseStart(2);
        eq('it opens in the Samples folder', start.start, '/data/UserData/UserLibrary/Samples');
        const st = { componentKey: ab.AUDIO_BROWSE_KEY, currentDir: '/x', selectedIndex: 0,
                     items: [{ name: 'Loop.wav', path: '/x/Loop.wav', isDir: false }] };
        ok('the browser knows it is ours', ab.isAudioBrowse(st));
        ab.audioBrowseCursor(st, 1000);
        ab.audioBrowseTick(1100);
        eq('no preview while the cursor moves', eng.params.aprev, undefined);
        ab.audioBrowseTick(1200);
        eq('the file under a resting cursor plays on the track', eng.params.aprev, '2 /x/Loop.wav');
        ab.audioLoadStatus('0:-');
        ab.audioBrowsePick(st, '/x/Loop.wav');
        eq('a pick stops the preview', eng.params.aprev, '-1');
        eq('and loads into the selected slot', eng.params.aload, '2 0 /x/Loop.wav');
        ok('after the undo snapshot', eng.ops.some((o) => o.startsWith('usnap')));
        ok('the step stays open while it loads', !eng.ops.some((o) => o.startsWith('ucommit')));
        ab.audioLoadStatus('1:ok');
        se.seqEngineTick();
        ok('the engine\'s answer closes it', eng.ops.some((o) => o.startsWith('ucommit')));
        eq('the next browse opens where this one was', ab.audioBrowseStart(2).start, '/x');
    } finally {
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
        ab.resetAudioBrowse();
    }
}

_log('\nTest: status, wave view and Session look');
{
    tt.resetTrackTypes();
    at.resetAudioTrack();
    tt.setTrackType(4, 'audio');
    eq('no input level unless armed', at.audioInputLevel(), -1);
    at.audioStatusField('ain', '512');
    eq('the input level while armed', at.audioInputLevel(), 512);
    ok('an audio track shows the wave on its synth slot', fv.showsWave(4, 1, false, true));
    ok('and its FX on the FX slots', !fv.showsWave(4, 2, false, false));
    ok('a plain track shows no wave', !fv.showsWave(5, 1, false, true));
    st.seqState.session[4].selected = 0;
    st.seqState.session[4].exist = 0;
    const vm = fv.buildFrozenViewVM(4, 1, 6);
    eq('the header shows the input', vm.name, 'IN 51%');
    eq('an audio track names its knob page, not FROZEN (X9)', vm.tag, 'PLAY');
    ok('an empty slot draws empty', vm.empty);
    at.audioStatusBegin();
    eq('a status without `ain` clears it', at.audioInputLevel(), -1);
    const rest = ses.sessionCellColor({ exists: true, isSel: false, isPlaying: false, isQueued: false, track: 4, audio: true });
    eq('an audio clip rests dim', rest.base, col.trackColorDim(4));
    const play = ses.sessionCellColor({ exists: true, isSel: false, isPlaying: true, isQueued: false, track: 4, audio: true });
    eq('and plays like any clip', play.base, col.trackColor(4));
    tt.resetTrackTypes();
    at.resetAudioTrack();
    tt.installTrackTypeResolver((t) => appState.trackModels[t]?.[2] ?? null);
}

}
