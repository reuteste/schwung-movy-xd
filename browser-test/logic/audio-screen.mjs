/* browser-test/logic/audio-screen.mjs — refinement round 2 on the audio clip
 * screen: slice marks (X15), what a press or a held step shows (X9), the
 * HITS slice starts from the engine, landing on the knob pages from the
 * right, and knob turns recorded as locks while Rec rolls (X18).
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine,
         resetUndoState, resetUndoGroups, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: audio clip screen (X9, X15, X18)');

const tt = await import('../../dist/esm/track/track-type.js');
const at = await import('../../dist/esm/seq/audio-track.js');
const cp = await import('../../dist/esm/seq/audio-clip-page.js');
const fv = await import('../../dist/esm/seq/frozen-view-vm.js');
const se = await import('../../dist/esm/seq/engine.js');
const st = await import('../../dist/esm/seq/state.js');
const cfg = await import('../../dist/esm/chain/config.js');
const pads = await import('../../dist/esm/seq/audio-pads.js');
const rt = await import('../../dist/esm/seq/router.js');
const eo = await import('../../dist/esm/seq/edit-ops.js');
const sp = await import('../../dist/esm/seq/audio-steps-pads.js');
const { fontWidth } = await import('../../dist/esm/font/index.js');

const SYNTH = cfg.CHAIN_SLOTS.findIndex((s) => s.componentKey === 'synth');
const S = (n) => (n >> 2) * 8 + (n & 3);
const LANE = (l) => (1 - (l >> 2)) * 8 + 4 + (l & 3);

{
    const eng = installMockEngine();
    se.seqEngineTick(); se.seqEngineTick();
    resetUndoState(); resetUndoGroups();
    tt.resetTrackTypes(); at.resetAudioTrack(); cp.resetAudioClipPage(); pads.resetAudioPads();
    const saved = { view: appState.currentView, track: appState.activeTrack.index, chain: appState.trackChainIndex[4] };
    const ss = st.seqState;
    const sess = { ...ss.session[4] };
    const since = (n) => { se.seqEngineTick(); return eng.ops.slice(n); };
    try {
        tt.setTrackType(4, 'audio');
        appState.activeTrack.index = 4;
        appState.currentView = 3; appState.trackChainIndex[4] = SYNTH;
        ss.sessionMode = false; ss.playing = false; ss.recording = false;
        Object.assign(ss.session[4], { selected: 0, exist: 1, playing: -1 });
        ss.loopStart = 0; ss.lenSteps = 16;
        eng.params['audpk_4_0'] = '64:' + 'ff'.repeat(128);   // 4 bars, 64 steps
        at.audioStatusField('audp', '21');

        _log('\nTest: slice marks and a pressed slice on the screen');
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,64,-1,16', 0);   // STEPS over the whole take
        let vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('16 marks, one a slice start (X15)', vm.marks.length, 16);
        eq('every 8 columns', JSON.stringify(vm.marks.slice(0, 3)), '[0,8,16]');
        ok('nothing highlighted', vm.hilite === undefined);
        pads.audioPadEvent(S(5), true, 90);
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('a held slice pad is highlighted (X9)', JSON.stringify(vm.hilite), '[40,48]');
        eq('and named in the header, as a value under your hand', vm.name + ' ' + vm.held, 'SLICE 6 true');
        pads.audioPadEvent(S(5), false);
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('let go: gone, and the header is a tab again', [vm.hilite, vm.held].join(), ',false');

        _log('\nTest: a HITS clip\'s marks are the engine\'s');
        se.parseStatusForTest('play=0 acl=0,0,0,3,0,0,60,20,0,64,-1,3,5 ahs=000000a00200');
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('three slices, at the hits', JSON.stringify(vm.marks), '[0,20,64]');
        se.parseStatusForTest('play=0 acl=0,0,0,3,0,0,60,20,0,64,-1,16,5');
        eq('until they are in: the grid', fv.buildFrozenViewVM(4, SYNTH, 6).marks.length, 16);

        _log('\nTest: a held step shows its slice and its locks');
        cp.resetAudioClipPage();
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,64,-1,16', 0);
        pads.audioPadEvent(S(2), true, 90); pads.audioPadEvent(S(2), false);   // selects slice 3
        ss.barOffset = 0;
        rt.seqHandleMidi([0x90, 16 + 4, 127], false);   // hold step 5
        ss.heldAudioLocks.set(101, 67); ss.heldAudioLocks.set(102, 1);
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('the step row\'s slice', JSON.stringify(vm.hilite), '[16,24]');
        eq('with its locks', vm.name, 'SLICE 3 +3ST REV');
        eq('and PLAY, whatever the page', vm.tag, 'PLAY');
        rt.seqHandleMidi([0x80, 16 + 4, 0], false);
        ss.heldAudioLocks.clear();

        _log('\nTest: on a LOOP clip an eighth shows its span');
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', Date.now() + 1000);
        pads.audioPadEvent(LANE(1), true);
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('the second eighth of the 1-bar region', JSON.stringify(vm.hilite), '[4,8]');
        eq('named', vm.name, 'EIGHTH 2');
        pads.audioPadEvent(LANE(1), false);

        _log('\nTest: from the next slot the jog lands on SETUP');
        cp.audioClipLand(true);
        eq('SETUP', cp.audioPageName(), 'SETUP');
        cp.audioClipLand(false);
        eq('from the left: PLAY', cp.audioPageName(), 'PLAY');

        _log('\nTest: knob turns are recorded while Rec rolls (X18)');
        ss.recording = true; ss.countingIn = false; ss.playing = true;
        ss.posTick = 7 * 24 + 5;   // in step 8
        let n = eng.ops.length;
        cp.audioClipTouch(1, true, Date.now() + 2000);
        cp.audioClipTurn(1, 2, false, Date.now() + 2000);
        ok('PITCH locks the step playing', since(n).includes('aset 4 101 7 66 1'));
        eq('the readout shows what it wrote', cp.audioClipReadout(Date.now() + 2000), 'PITCH +2 ST');
        ss.posTick = 9 * 24;
        ss.recording = true; ss.playing = true;
        n = eng.ops.length;
        cp.audioClipTurn(1, 1, false, Date.now() + 2000);
        ok('the next turn goes on from there, on the step now', since(n).includes('aset 4 101 9 67 1'));
        ok('the clip itself is not edited', !eng.ops.some((o) => o.startsWith('aclip 4 1 ')));
        cp.audioClipTouch(1, false, Date.now() + 2000);

        ss.recording = false; ss.playing = false; ss.posTick = 0;

        _log('\nTest: a held step with many locks still fits the header');
        cp.resetAudioClipPage(); pads.resetAudioPads();
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,64,-1,16', 0);
        pads.audioPadEvent(S(11), true, 90); pads.audioPadEvent(S(11), false);   // slice 12
        rt.seqHandleMidi([0x90, 16 + 4, 127], false);
        ss.heldAudioLocks.set(100, 71); ss.heldAudioLocks.set(101, 76); ss.heldAudioLocks.set(102, 1);
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('shortened', vm.name, 'S12 +12ST +3.5DB R');
        ok('beside "T16 PLAY"', fontWidth(vm.name) + fontWidth('T16 PLAY') + 8 <= 128);
        ss.heldAudioLocks.delete(100);
        eq('a short one keeps its words', fv.buildFrozenViewVM(4, SYNTH, 6).name, 'SLICE 12 +12ST REV');
        rt.seqHandleMidi([0x80, 16 + 4, 0], false);
        ss.heldAudioLocks.clear();

        _log('\nTest: Delete + a knob with nothing on it does nothing');
        eo.deleteButton(true);
        n = eng.ops.length;
        cp.audioClipTouch(7, true, 50_000);
        ok('no clear of an undefined lane', !since(n).some((o) => o.includes('undefined')));
        cp.audioClipTouch(7, false, 50_000);
        eo.deleteButton(false);

        _log('\nTest: a release after the page changed ends its own knob');
        cp.resetAudioClipPage();
        cp.audioClipLand(true);   // SETUP
        cp.audioClipTouch(0, true, 60_000);   // MODE
        ok('MODE is read out', (cp.audioClipReadout(60_000) ?? '').startsWith('MODE'));
        rt.seqHandleMidi([0x90, 16 + 4, 127], false);   // a held step: PLAY
        cp.audioClipTouch(0, false, 60_100);
        rt.seqHandleMidi([0x80, 16 + 4, 0], false);
        eq('the readout lets go of MODE', cp.audioClipReadout(70_000), null);

        _log('\nTest: a MODE change with a pad held strands nothing');
        /* Past any write's settling window (a region edit stamps real time). */
        const T0 = Date.now() + 10_000;
        cp.resetAudioClipPage(); pads.resetAudioPads();
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', T0);   // LOOP
        pads.audioPadEvent(S(2), true, 90);
        eq('a LOOP slice pad held', pads.audioRegionHeldSlice(), 2);
        cp.audioClipStatus('0,0,0,3,0,0,60,20,0,64,-1,16,5', T0 + 1000);   // HITS
        pads.audioPadEvent(S(2), false);
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', T0 + 2000);   // LOOP again
        eq('let go under HITS: no slice left held', pads.audioRegionHeldSlice(), -1);

        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,64,-1,16', T0 + 3000);   // STEPS
        pads.audioPadEvent(S(4), true, 90);
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', T0 + 4000);   // LOOP
        n = eng.ops.length;
        pads.audioPadEvent(S(4), false);
        ok('let go under LOOP: the STEPS note ends', since(n).includes('nof 4 40'));
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,64,-1,16', T0 + 5000);
        eq('and no slice stays held', sp.audioHeldSlice(), -1);

        _log('\nTest: a HITS clip\'s slice count follows a SENS turn at once');
        cp.audioClipStatus('0,0,0,3,0,0,60,20,0,64,-1,16,5', T0 + 6000);
        cp.resetAudioClipPage();
        cp.audioClipLand(true);
        cp.audioClipTouch(3, true, 150_000);
        cp.audioClipTurn(3, 1, false, 150_000);   // SENS 6
        cp.audioClipStatus('0,0,0,3,0,0,60,20,0,64,-1,9,6', 150_100);
        eq('the pads know the new count', cp.audioClipSettings().slices, 9);
        cp.audioClipTouch(3, false, 150_200);
    } finally {
        ss.sessionMode = false; ss.playing = false; ss.recording = false; ss.posTick = 0;
        ss.heldAudioLocks.clear();
        appState.activeTrack.index = saved.track;
        appState.currentView = saved.view; appState.trackChainIndex[4] = saved.chain;
        Object.assign(ss.session[4], sess);
        tt.resetTrackTypes(); at.resetAudioTrack(); cp.resetAudioClipPage(); pads.resetAudioPads();
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
        tt.installTrackTypeResolver((t) => appState.trackModels[t]?.[2] ?? null);
    }
}

}
