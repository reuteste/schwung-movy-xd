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
const ce = await import('../../dist/esm/seq/audio-cells.js');
/* The knob under your hand, as the row under the wave shows it. */
const readout = (now) => { const c = ce.audioCells(false, now).find((x) => x.lit); return c ? c.name + ' ' + c.value : null; };
const cs = await import('../../dist/esm/seq/audio-clip-state.js');
const fv = await import('../../dist/esm/seq/frozen-view-vm.js');
const av = await import('../../dist/esm/seq/audio-view.js');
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
        eq('and named in the header', vm.name, 'SLICE 6');
        pads.audioPadEvent(S(5), false);
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('let go: gone, and the header names the mode again', [vm.hilite, vm.name].join(), ',SLICE');

        _log('\nTest: a HITS clip\'s marks are the engine\'s');
        se.parseStatusForTest('play=0 acl=0,0,0,3,0,0,60,20,0,64,-1,3,5 ahs=000000a00200');
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('three slices, at the hits', JSON.stringify(vm.marks), '[0,20,64]');
        const playhead = (sounding, hits) => {
            se.parseStatusForTest(`play=0 acl=0,0,0,3,0,0,60,20,0,64,${sounding},3,5${hits}`);
            return av.audioPlayX(4, 128);
        };
        eq('the playhead stands on the mark of the slice sounding', [0, 1, 2, -1].map((n) => playhead(n, ' ahs=000000a00200')).join(), '0,20,64,-1');
        eq('on the grid until the hits are in', playhead(2, ''), 16);
        se.parseStatusForTest('play=0 acl=0,0,0,3,0,0,60,20,0,64,-1,16,5');
        eq('until they are in: the grid', fv.buildFrozenViewVM(4, SYNTH, 6).marks.length, 16);

        _log('\nTest: a LOOP clip cut at its hits: its places and its pads are the hits');
        /* Its region is steps 0-31 of 64; hits at 0, 10 and 32 of the take. */
        const loopCut = ' acl=0,0,0,0,0,0,60,20,0,0,-1,16,5,0,0,100,0,0,40,0,0,0,0,1';
        ss.lenSteps = 32;
        se.parseStatusForTest('play=0 len=32' + loopCut + ' ahs=000000a0 aht=000000a00200');
        eq('two places in the region', JSON.stringify(cs.audioCuts()), '[0,10,32]');
        eq('three parts of the take for the pads', [0, 1, 2, 3].map((n) => JSON.stringify(cs.audioTakePart(n, 64) ?? null)).join(' '), '[0,10] [10,32] [32,64] null');
        eq('a pad with a hit is lit, one past the last is dark', [0, 1, 2, 3, 15].map((n) => pads.audioPadColor(S(n), 4) !== 0).join(), 'true,true,true,false,false');
        se.parseStatusForTest('play=0 len=32' + loopCut.replace(/1$/, '0'));
        eq('16 equal places again', [cs.audioCuts().length, pads.audioPadColor(S(15), 4) !== 0].join(), '17,true');
        ss.lenSteps = 16;

        _log('\nTest: while Rec rolls START and LEN are the clip\'s until they are touched');
        cp.resetAudioClipPage();
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', 0);
        const two = () => fv.buildFrozenViewVM(4, SYNTH, 6).cells.slice(1, 3).map((c) => c.value).join();
        ss.recording = true; ss.playing = true;
        eq('as at rest', two(), '1.1.1,1.0.0');
        cp.audioClipTouch(1, true, Date.now());
        eq('START is touched: a part of the step', two(), '0%,1.0.0');
        cp.audioClipTouch(1, false, Date.now()); cp.resetAudioClipPage();
        ss.recording = false; ss.playing = false;

        _log('\nTest: a held step shows its slice and its locks');
        cp.resetAudioClipPage();
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,64,-1,16', 0);
        pads.audioPadEvent(S(2), true, 90); pads.audioPadEvent(S(2), false);   // selects slice 3
        ss.barOffset = 0;
        rt.seqHandleMidi([0x90, 16 + 4, 127], false);   // hold step 5
        ss.heldAudioLocks.set(101, 67); ss.heldAudioLocks.set(102, 1);
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('the step row\'s slice', JSON.stringify(vm.hilite), '[16,24]');
        eq('named', vm.name, 'SLICE 3');
        eq('its locks are in the cells, marked', vm.cells.map((c) => c.name + ' ' + c.value + (c.lock ? '*' : '')).join(),
            'PITCH +3*,START 0%,LEN 100%,RATE -1X*,RTRG OFF,RTIM FULL,GAIN 0.0,CUT OFF');
        eq('and PLAY, whatever the page', vm.title, 'PLAY');
        rt.seqHandleMidi([0x80, 16 + 4, 0], false);
        ss.heldAudioLocks.clear();

        _log('\nTest: on a LOOP clip an eighth shows its span');
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', Date.now() + 1000);
        pads.audioPadEvent(LANE(1), true);
        vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('the second eighth of the 1-bar region', JSON.stringify(vm.hilite), '[4,8]');
        eq('named', vm.name, 'EIGHTH 2');
        pads.audioPadEvent(LANE(1), false);

        _log('\nTest: knob turns are recorded while Rec rolls (X18)');
        ss.recording = true; ss.countingIn = false; ss.playing = true;
        ss.posTick = 7 * 24 + 5;   // in step 8
        let n = eng.ops.length;
        cp.audioClipTouch(0, true, Date.now() + 2000);
        cp.audioClipTurn(0, 2, false, Date.now() + 2000);
        ok('PITCH locks the step playing', since(n).includes('aset 4 101 7 66 1'));
        eq('the readout shows what it wrote', readout(Date.now() + 2000), 'PITCH +2');
        ss.posTick = 9 * 24;
        ss.recording = true; ss.playing = true;
        n = eng.ops.length;
        cp.audioClipTurn(0, 1, false, Date.now() + 2000);
        ok('the next turn goes on from there, on the step now', since(n).includes('aset 4 101 9 67 1'));
        ok('the clip itself is not edited', !eng.ops.some((o) => o.startsWith('aclip 4 1 ')));
        cp.audioClipTouch(0, false, Date.now() + 2000);

        ss.recording = false; ss.playing = false; ss.posTick = 0;

        _log('\nTest: a cell is wide enough for what it says');
        for (const [status, page] of [['0,0,0,0,0,0,60,20,0,0,-1', 0], ['0,0,0,0,0,0,60,20,0,0,-1', 1], ['-47,-2400,1,0,0,2,200,20,0,0,-1,16,5,0,1,113,100,-100,88,1,1,0,10', 0],
                                       ['-47,1255,1,1,0,2,200,20,0,0,-1,16,5,25,1,113,100,-100,88', 1], ['24,-2355,0,2,0,1,60,20,0,64,-1,16,5,0,3,72,20,0,40,0,-1,8,6', 0],
                                       ['0,0,0,3,0,0,60,20,0,64,-1,3,5,1,3,72,100,100,50', 1], ['0,-1255,1,0,0,0,60,20,0,0,-1,16,5,0,2,127,20,0,40,0,-1', 0]]) {
            cp.resetAudioClipPage();
            for (let i = 0; i < page; i++) cp.audioClipJog(1);
            cp.audioClipStatus(status, 0);
            const cells = ce.audioCells(false);
            const wide = cells.filter((c) => Math.max(fontWidth(c.name), fontWidth(c.value)) > 128 / 4 - 2);
            eq(cp.audioPageName() + ' ' + cells.map((c) => c.value).join(' '), wide.map((c) => c.value).join(), '');
        }
        eq('an empty clip: nothing to turn', ce.audioCells(true).map((c) => c.value).join(''), '--------');

        _log('\nTest: Delete + a knob with nothing on it does nothing');
        eo.deleteButton(true);
        n = eng.ops.length;
        cp.audioClipTouch(7, true, 50_000);
        ok('no clear of an undefined lane', !since(n).some((o) => o.includes('undefined')));
        cp.audioClipTouch(7, false, 50_000);
        eo.deleteButton(false);

        _log('\nTest: a release after the page changed ends its own knob');
        cp.resetAudioClipPage();
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,64,-1,16', 0);   // SLICE
        cp.audioClipJog(1);
        cp.audioClipTouch(0, true, 60_000);
        ok('SLICES is read out', (readout(60_000) ?? '').startsWith('SLICES'));
        cp.audioClipJog(-1);
        cp.audioClipTouch(0, false, 60_100);
        eq('the readout lets go of it', readout(70_000), null);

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

        _log('\nTest: the slice count follows a turn of SLICES at once');
        cp.audioClipStatus('0,0,0,3,0,0,60,20,0,64,-1,16,5', T0 + 6000);
        cp.resetAudioClipPage();
        cp.audioClipJog(1);
        cp.audioClipTouch(0, true, 150_000);
        cp.audioClipTurn(0, 1, false, 150_000);
        cp.audioClipStatus('0,0,0,3,0,0,60,20,0,64,-1,9,6', 150_100);
        eq('the pads know the new count', cp.audioClipSettings().slices, 9);
        cp.audioClipTouch(0, false, 150_200);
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
