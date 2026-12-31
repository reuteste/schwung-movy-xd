/* browser-test/logic/audio-clip-page.mjs — R5's audio clip page: the knobs
 * on an AUDIO track's waveform (GAIN, PITCH, REVERSE, MODE, START, LENGTH),
 * their undo steps and engine commands, the readout, the dimmed region and
 * the playhead.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine,
         resetUndoState, resetUndoGroups, appState } from './harness.mjs';

export async function run() {

const sent0 = (eng, o) => { se.seqEngineTick(); return eng.ops.includes(o); };

_log('\nlogic: audio clip page (R5)');

const tt = await import('../../dist/esm/track/track-type.js');
const at = await import('../../dist/esm/seq/audio-track.js');
const cp = await import('../../dist/esm/seq/audio-clip-page.js');
const ce = await import('../../dist/esm/seq/audio-cells.js');
/* The knob under your hand, as the row under the wave shows it. */
const readout = (now) => { const c = ce.audioCells(false, now).find((x) => x.lit); return c ? c.name + ' ' + c.value : null; };
const av = await import('../../dist/esm/seq/audio-view.js');
const ab = await import('../../dist/esm/seq/audio-browse.js');
const fv = await import('../../dist/esm/seq/frozen-view-vm.js');
const se = await import('../../dist/esm/seq/engine.js');
const st = await import('../../dist/esm/seq/state.js');
const cfg = await import('../../dist/esm/chain/config.js');
const pads = await import('../../dist/esm/seq/audio-pads.js');
const col = await import('../../dist/esm/seq/colors.js');
const sp = await import('../../dist/esm/seq/audio-steps-pads.js');
const rt = await import('../../dist/esm/seq/router.js');
const jp = await import('../../dist/esm/seq/audio-jump-pads.js');
const ir = await import('../../dist/esm/app/input-reset.js');
const eo = await import('../../dist/esm/seq/edit-ops.js');

const SYNTH = cfg.CHAIN_SLOTS.findIndex((s) => s.componentKey === 'synth');
/* X10's 4×4 blocks (audio-pad-grid.ts): slice n, MODE m, function f, lane l. */
const S = (n) => (n >> 2) * 8 + (n & 3);
const MODE_PAD = (m) => 28 + m;
const FN = (f) => 20 + f;
const LANE = (l) => (1 - (l >> 2)) * 8 + 4 + (l & 3);

_log('\nTest: the knobs edit the clip, one undo step a touch');
{
    const eng = installMockEngine();
    se.seqEngineTick(); se.seqEngineTick();   // booted, as on device
    resetUndoState(); resetUndoGroups();
    tt.resetTrackTypes(); at.resetAudioTrack(); cp.resetAudioClipPage();
    const saved = { view: appState.currentView, track: appState.activeTrack.index, chain: appState.trackChainIndex[4] };
    const ss = st.seqState;
    const sess = { ...ss.session[4] };
    try {
        tt.setTrackType(4, 'audio');
        appState.activeTrack.index = 4;
        appState.currentView = 3;   // VIEW_CHAIN
        appState.trackChainIndex[4] = SYNTH;
        ss.sessionMode = false;
        Object.assign(ss.session[4], { selected: 0, exist: 1, playing: 0 });
        ss.loopStart = 0; ss.lenSteps = 32;
        eng.params['audpk_4_0'] = '64:' + 'ff'.repeat(128);   // a 4-bar take
        at.audioStatusField('audp', '9');
        ok('the page is up on the synth slot', cp.audioClipPageActive());

        const T = 10_000;
        ok('a touch is the page\'s', cp.audioClipTouch(0, true, T));
        eq('the header reads the knob', readout(T), 'GAIN 0.0');
        cp.audioClipTurn(0, -6, false, T);
        se.seqEngineTick();
        ok('the turn sends the gain', eng.ops.includes('aclip 4 0 -6'));
        ok('after the undo snapshot', eng.ops.findIndex((o) => o.startsWith('usnap')) < eng.ops.indexOf('aclip 4 0 -6'));
        eq('in half dB', readout(T), 'GAIN -3.0');
        cp.audioClipStatus('0,0,0,0,0', T + 100);
        eq('a report just after the write does not jump it back', cp.audioClipSettings().gain, -6);
        cp.audioClipTouch(0, false, T + 200);
        se.seqEngineTick();
        ok('the release ends the undo step', eng.ops.some((o) => o.startsWith('ucommit')));

        cp.audioClipTurn(1, 7, false, T);
        cp.audioClipTurn(1, 5, true, T);
        eq('PITCH: semitones, cents on Shift', readout(T), 'PITCH +7.05');
        cp.audioClipTurn(2, 1, false, T);
        eq('PLAY is the first page (X9)', cp.audioPageName(), 'PLAY');
        const turned = (dir) => { cp.audioClipJog(dir); return cp.audioPageName(); };
        eq('the jog turns the pages and stops at both ends', [-1, 1, 1, 1, -1].map(turned).join(), 'PLAY,SETUP,SHAPE,SHAPE,SETUP');
        cp.audioClipJog(-1);
        cp.audioClipTurn(5, 1, false, T);
        se.seqEngineTick();
        ok('LOOP does nothing in the mode LOOP', !eng.ops.some((o) => o.startsWith('aclip 4 17')));
        eq('and shows a dash', ce.audioCells(false, T + 9000)[5].value, '-');
        cp.audioClipJog(1);
        cp.audioClipTurn(0, 1, false, T);
        eq('MODE', readout(T), 'MODE SHOT');
        se.seqEngineTick();
        ok('pitch, reverse and mode reach the engine',
           ['aclip 4 1 705', 'aclip 4 2 1', 'aclip 4 3 1'].every((o) => eng.ops.includes(o)));
        cp.audioClipTurn(2, 3, false, T);
        eq('GRAIN does nothing without TEXTURE', readout(T), 'MODE SHOT');
        cp.audioClipTurn(1, 1, false, T);
        eq('WARP steps to BEATS', readout(T), 'WARP BEATS');
        cp.audioClipTurn(1, 3, false, T);
        eq('then TEXTURE, and stops there', readout(T), 'WARP TEXT');
        se.seqEngineTick();
        ok('WARP reaches the engine a step at a time',
           eng.ops.filter((o) => o === 'aclip 4 5 1' || o === 'aclip 4 5 2').length === 2);
        cp.audioClipTurn(2, -3, false, T);
        eq('GRAIN: 5 ms steps from 50 ms up', readout(T), 'GRAIN 45 MS');
        cp.audioClipTurn(2, -40, false, T);
        eq('1 ms steps below, down to 10 ms', readout(T), 'GRAIN 10 MS');
        cp.audioClipTurn(2, 15, true, T);
        eq('Shift: FLUX', readout(T), 'FLUX 35%');
        se.seqEngineTick();
        ok('GRAIN and FLUX reach the engine', ['aclip 4 6 10', 'aclip 4 7 35'].every((o) => eng.ops.includes(o)));
        const was = cp.audioClipSettings();
        const gf = () => JSON.stringify([cp.audioClipSettings().grain, cp.audioClipSettings().flux]);
        cp.audioClipStatus('0,0,0,0,0,2,80,5', T + 5000);
        eq('the report carries both', gf(), '[80,5]');
        cp.audioClipStatus('0,0,0,0,0,1', T + 5000);
        eq('an older report keeps the defaults', gf(), '[60,20]');
        const loop = (more) => { cp.audioClipStatus('0,0,0,1,0,0,60,20,0,0,-1,16,5,0,0,80,20,0,40' + more, T + 5000); return cp.audioClipSettings(); };
        eq('LOOP is the last field', [loop(',1').looped, loop(',1').decay, loop('').looped].join(), 'true,40,false');
        cp.audioClipStatus([was.gain, was.cents, +was.reverse, +was.oneshot, was.offset, was.warp, was.grain, was.flux].join(','), T + 5000);
        cp.audioClipTurn(1, -1, false, T);
        cp.audioClipTurn(1, -1, false, T);
        eq('and back to tape', readout(T), 'WARP OFF');
        cp.audioClipTurn(3, 2, false, T);
        eq('SENS a step a turn (X17)', readout(T), 'SENS 6');
        ok('SENS reaches the engine', sent0(eng, 'aclip 4 10 6'));
        cp.audioClipJog(1);   // SHAPE, on a ONE-SHOT clip
        cp.audioClipTurn(0, 1, false, T);
        eq('SIZE starts at its longest', readout(T), 'SIZE FULL');
        cp.audioClipTurn(0, -4, false, T);
        eq('left is shorter, a time a turn', [readout(T), ce.audioReading(T)].join(), 'SIZE 500,500 MS');
        for (let i = 0; i < 40; i++) cp.audioClipTurn(0, -1, false, T);
        eq('down to 1 ms', ce.audioReading(T), '1 MS');
        cp.audioClipTurn(2, 5, false, T);
        eq('CUTOFF can be set ahead of TYPE', ce.audioReading(T), '2.0 KHZ');
        eq('but shows a dash until then', ce.audioCells(false, T + 9000)[2].value, '-');
        cp.audioClipTurn(1, 1, false, T);
        eq('TYPE', readout(T), 'TYPE LP');
        cp.audioClipTurn(3, 30, false, T); cp.audioClipTurn(4, -45, false, T);
        eq('ENV closes it to the left', ce.audioReading(T), '-45%');
        cp.audioClipTurn(5, 60, false, T);
        eq('DECAY', ce.audioReading(T), '2.0 S');
        se.seqEngineTick();
        ok('all of SHAPE reaches the engine', ['aclip 4 11 1', 'aclip 4 11 25', 'aclip 4 13 85', 'aclip 4 12 1', 'aclip 4 14 50', 'aclip 4 15 -45', 'aclip 4 16 100']
            .every((o) => eng.ops.includes(o)));
        cp.audioClipJog(-1);
        cp.audioClipJog(-1);
        eq('the jog turns back to PLAY', cp.audioPageName(), 'PLAY');
        eq('LOOP is off', ce.audioCells(false, T + 9000)[5].value, 'OFF');
        cp.audioClipTurn(5, 1, false, T); cp.audioClipTurn(5, 1, false, T);
        eq('right: on', readout(T), 'LOOP ON');
        se.seqEngineTick();
        eq('sent once', eng.ops.filter((o) => o === 'aclip 4 17 1').length, 1);
        cp.audioClipTurn(5, -1, false, T);
        ok('left: off', sent0(eng, 'aclip 4 17 0'));

        cp.audioClipTurn(3, 3, false, T);
        eq('START moves by steps: an offset past the bar', readout(T), 'START 1.1.4');
        cp.audioClipTurn(3, 1, true, T);
        se.seqEngineTick();
        ok('Shift moves the loop a bar', eng.ops.includes('loop 4 16 32'));
        eq('START 2.1.4', readout(T), 'START 2.1.4');
        cp.audioClipTurn(4, -28, false, T);
        se.seqEngineTick();
        ok('LENGTH is the exact clip length', eng.ops.includes('clen 4 4'));
        eq('a quarter bar', readout(T), 'LEN 0.1.0');
        cp.audioClipTurn(4, 99, false, T);
        eq('never past the take', ss.lenSteps, 64 - 19);

        const vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('the region is dimmed around', JSON.stringify(vm.region), '[38,128]');
        eq('the whole take is drawn', vm.cols.filter((c) => c === 255).length, 128);
        ss.lenSteps = 4;
        ss.posTick = 16 * 24 + 48;
        const x = av.audioPlayX(4, 128);
        ok('the playhead is inside the region: ' + x, x >= 38 && x < 40);
        cp.audioClipStatus('0,0,0,1,3', T + 5_000);
        ss.posTick = 16 * 24 + 95;
        eq('a one-shot\'s playhead stays inside its pass', av.audioPlayX(4, 128), 45);
        cp.audioClipStatus('0,1200,0,0,3,1', T + 5_000);
        ss.posTick = 16 * 24 + 48;
        eq('with WARP the playhead runs at the clip\'s speed, whatever the pitch', av.audioPlayX(4, 128), 42);
        cp.audioClipStatus('0,0,0,0,0', T + 5_000);
        eq('later reports win', cp.audioClipSettings().oneshot, false);

        appState.trackChainIndex[4] = SYNTH + 1;
        ok('not on an FX slot', !cp.audioClipPageActive() && !cp.audioClipTouch(0, true, T));
        ok('the browser lists AIFF too', ab.AUDIO_EXTS.includes('.aif') && ab.AUDIO_EXTS.includes('.aiff'));
    } finally {
        appState.currentView = saved.view;
        appState.activeTrack.index = saved.track;
        appState.trackChainIndex[4] = saved.chain;
        Object.assign(ss.session[4], sess);
        tt.resetTrackTypes(); at.resetAudioTrack(); cp.resetAudioClipPage();
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
        tt.installTrackTypeResolver((t) => appState.trackModels[t]?.[2] ?? null);
    }
}

_log('\nTest: the pads are the clip\'s loop controller');
{
    const eng = installMockEngine();
    se.seqEngineTick(); se.seqEngineTick();
    resetUndoState(); resetUndoGroups();
    tt.resetTrackTypes(); at.resetAudioTrack(); cp.resetAudioClipPage(); pads.resetAudioPads();
    const saved = { track: appState.activeTrack.index };
    const ss = st.seqState;
    const sess = { ...ss.session[4] };
    const sent = (o) => { se.seqEngineTick(); return eng.ops.includes(o); };
    const press = (i) => pads.audioPadEvent(i, true);
    const release = (i) => pads.audioPadEvent(i, false);
    try {
        tt.setTrackType(4, 'audio');
        appState.activeTrack.index = 4;
        ss.sessionMode = false; ss.playing = false;
        Object.assign(ss.session[4], { selected: 0, exist: 1, playing: -1 });
        ss.loopStart = 0; ss.lenSteps = 16;
        eng.params['audpk_4_0'] = '64:' + 'ff'.repeat(128);   // 4 bars: a slice is a beat
        at.audioStatusField('audp', '11');
        ok('the pads are the audio track\'s', pads.audioPadsActive(4) && !pads.audioPadsActive(3));

        press(S(1));   // slice 1
        ok('a slice moves the start there', sent('aclip 4 4 4'));
        ok('as one undo step', eng.ops.some((o) => o.startsWith('ucommit')));
        press(S(3));   // held 1, then 3: slices 1-3
        ok('two slices span the region', sent('clen 4 12'));
        release(S(1)); release(S(3));
        press(FN(0));    // /2
        ok('/2 halves it', sent('clen 4 6'));
        appState.shiftHeld = true;
        press(FN(1));    // Shift + x2: x4
        appState.shiftHeld = false;
        ok('Shift + x2 is x4', sent('clen 4 24'));
        eq('LOOP is lit on a LOOP clip (X10)', pads.audioPadColor(MODE_PAD(0), 4), 22);
        eq('STEPS is very dark', pads.audioPadColor(MODE_PAD(2), 4), 96);
        press(MODE_PAD(2));
        ok('STEPS makes it a STEPS clip', sent('aclip 4 3 2'));
        eq('and lights', pads.audioPadColor(MODE_PAD(2), 4), 16);
        eq('LOOP goes dark', pads.audioPadColor(MODE_PAD(0), 4), 108);
        eq('the region becomes the slices\'', JSON.stringify([cp.audioClipSettings().slStart, cp.audioClipSettings().slLen]), '[4,24]');
        press(MODE_PAD(0));
        ok('LOOP: a LOOP clip again', sent('aclip 4 3 0'));
        press(FN(2));   // WHOLE
        ok('WHOLE is the whole take', sent('aclip 4 4 0') && sent('clen 4 64'));
        press(FN(3));   // REVERSE
        ok('REVERSE', sent('aclip 4 2 1'));
        eq('REVERSE lit when on', pads.audioPadColor(FN(3), 4), 26);
        eq('ONE-SHOT very dark when not the mode', pads.audioPadColor(MODE_PAD(1), 4), 80);
        ok('the length pads are one colour',
           [FN(0), FN(1), FN(2)].every((p) => pads.audioPadColor(p, 4) === col.C_LIGHTGREY));
        eq('a slice in the region is lit', pads.audioPadColor(S(15), 4), col.trackColor(4));

        press(LANE(3));    // hold the fourth eighth (stopped: nothing plays)
        eq('a held eighth shows held', pads.audioPadColor(LANE(3), 4), col.C_WHITE);
        release(LANE(3));
        eq('and not once let go', pads.audioPadColor(LANE(3), 4), 93);

        ss.playing = true; ss.posTick = 10; ss.engineTick = 10;
        Object.assign(ss.session[4], { playing: 0 });
        const n = eng.ops.length;
        pads.audioPadEvent(S(2), true);   // slice 2
        se.seqEngineTick();
        const landed = eng.ops.slice(n);
        ok('while playing it goes at once, marked for the next 1/16',
           landed[0] === 'aq 4' && landed.includes('aclip 4 4 8') && landed[landed.length - 1] === 'aqe');
        ok('with its undo step inside', landed.some((o) => o.startsWith('usnap')) && landed.some((o) => o.startsWith('ucommit')));
        ok('and every part of the region, whatever the mirror says', landed.includes('loop 4 0 56') && landed.includes('clen 4 56'));
        eq('the mirror waits for the engine', ss.loopStart, 0);
        pads.audioPadEvent(S(2), false);
        ss.lenSteps = 56;  // the engine's status, once it landed
        ss.posTick = 30;   // 1.25 steps into the region, which starts at slice 2
        // REVERSE is on: 1.25 steps in reads from the region's far end, slice 15.
        eq('the playing slice is white, reversed too', pads.audioPadColor(S(15), 4), col.C_WHITE);
        // A quick tap: the repeat waits in the engine, and letting go drops it there.
        ss.posTick = 50; ss.engineTick = 50;
        const m = eng.ops.length;
        pads.audioPadEvent(LANE(5), true);
        pads.audioPadEvent(LANE(5), false);
        se.seqEngineTick();
        const tap = eng.ops.slice(m);
        ok('a tap sends its eighth (place 16 + 5) to wait, then lets go after it',
           tap.join(';').includes('aq 4;ajmp 4 21 100;aqe') && tap.join(';').includes('aq 4;ajmp 4 -1;aqe')
           && tap.indexOf('ajmp 4 21 100') < tap.indexOf('ajmp 4 -1'));
        // Two quick presses in one 1/16 both go; /2 twice builds on the first.
        const q = eng.ops.length;
        pads.audioPadEvent(FN(3), true); pads.audioPadEvent(MODE_PAD(1), true);
        ss.lenSteps = 16;
        pads.audioPadEvent(FN(0), true); pads.audioPadEvent(FN(0), true);
        se.seqEngineTick();
        ok('two presses in one 1/16 both go', eng.ops.slice(q).includes('aclip 4 2 0') && eng.ops.slice(q).includes('aclip 4 3 1'));
        ok('/2 twice in one 1/16 is /4', eng.ops.slice(q).includes('clen 4 8') && eng.ops.slice(q).includes('clen 4 4'));
        ss.sessionMode = true;
        ok('Session view keeps the pads', !pads.audioPadEvent(24, true));
    } finally {
        ss.sessionMode = false; ss.playing = false; ss.posTick = 0;
        appState.activeTrack.index = saved.track;
        Object.assign(ss.session[4], sess);
        tt.resetTrackTypes(); at.resetAudioTrack(); cp.resetAudioClipPage(); pads.resetAudioPads();
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
        tt.installTrackTypeResolver((t) => appState.trackModels[t]?.[2] ?? null);
    }
}


_log('\nTest: a STEPS clip plays slices like a drum track (R5 F)');
{
    const eng = installMockEngine();
    se.seqEngineTick(); se.seqEngineTick();
    resetUndoState(); resetUndoGroups();
    tt.resetTrackTypes(); at.resetAudioTrack(); cp.resetAudioClipPage(); pads.resetAudioPads();
    const saved = { track: appState.activeTrack.index, view: appState.currentView, chain: appState.trackChainIndex[4] };
    const ss = st.seqState;
    const sess = { ...ss.session[4] };
    const sent = (o) => { se.seqEngineTick(); return eng.ops.includes(o); };
    const since = (n) => { se.seqEngineTick(); return eng.ops.slice(n); };
    try {
        tt.setTrackType(4, 'audio');
        appState.activeTrack.index = 4;
        ss.sessionMode = false; ss.playing = false; ss.recording = false;
        Object.assign(ss.session[4], { selected: 0, exist: 1, playing: -1 });
        ss.loopStart = 0; ss.lenSteps = 16;
        eng.params['audpk_4_0'] = '64:' + 'ff'.repeat(128);
        at.audioStatusField('audp', '12');
        cp.audioClipStatus('0,0,0,2,0,0,60,20,16,32,-1', 0);
        eq('the region is the slices\'', JSON.stringify([cp.audioRegionStart(), cp.audioRegionLen()]), '[16,32]');

        let n = eng.ops.length;
        pads.audioPadEvent(S(2), true, 90);   // slice 2
        let ops = since(n);
        ok('a slice pad plays it at once', ops.includes('ahit 4 2 90'));
        ok('and goes to the engine as a note, to record', ops.includes('non 4 38 90'));
        eq('it is the step row\'s lane', sp.audioStepsLane(4), 38);
        eq('selected: lit', pads.audioPadColor(S(2), 4), col.trackColor(4));
        eq('the others dim', pads.audioPadColor(S(0), 4), col.trackColorDim(4));
        pads.audioPadEvent(S(2), false);
        ops = since(n);
        ok('letting go ends the note', ops.includes('nof 4 38'));
        ok('and tells the engine, for LOOP', ops.includes('ahit 4 2 0'));
        cp.audioClipStatus('0,0,0,2,0,0,60,20,16,32,9', 1);
        eq('the slice sounding is white', pads.audioPadColor(S(9), 4), col.C_WHITE);
        eq('and the playhead is on it', av.audioTakePos(4), 16 + 9 * 2);

        n = eng.ops.length;
        pads.audioPadEvent(LANE(2), true);        // 1/16
        pads.audioPadEvent(S(1), true, 110);  // slice 1
        pads.audioPadEvent(S(3), true, 110);  // slice 3
        ops = since(n);
        ok('a rate pad and slices repeat them', ops.includes('anr 4 24 110 1 3'));
        eq('the rate pad shows held', pads.audioPadColor(LANE(2), 4), col.C_WHITE);
        ok('triplets have their own colour', pads.audioPadColor(LANE(6), 4) !== pads.audioPadColor(LANE(1), 4));
        pads.audioPadEvent(LANE(2), false);
        ok('letting go of the rate stops it', sent('anr 4 0'));
        pads.audioPadEvent(S(1), false); pads.audioPadEvent(S(3), false);

        /* Back opens the leave dialog: what is held is let go, or LOOP would never end. */
        pads.audioPadEvent(S(5), true, 90); pads.audioPadEvent(LANE(2), true);
        n = eng.ops.length;
        ir.resetHeldInput(true);
        ops = since(n);
        ok('a reset lets go of a held slice and its repeat', ops.includes('ahit 4 5 0') && ops.includes('anr 4 0'));
        n = eng.ops.length;
        pads.audioPadEvent(S(5), false); pads.audioPadEvent(LANE(2), false);
        ok('and the late release does nothing more', !since(n).some((o) => /^(ahit|anr) /.test(o)));

        pads.audioPadEvent(FN(0), true);   // /2 edits the slices
        ok('/2 halves the slice region', sent('aclip 4 9 16'));
        eq('ONE-SHOT is very dark', pads.audioPadColor(MODE_PAD(1), 4), 80);
        eq('STEPS is lit', pads.audioPadColor(MODE_PAD(2), 4), 16);

        /* HITS (R5 I): the HITS pad cuts the slices at the hits. */
        pads.audioPadEvent(MODE_PAD(3), true);
        ok('the HITS pad makes it a HITS clip', sent('aclip 4 3 3'));
        cp.audioClipStatus('0,0,0,3,0,0,60,20,16,16,-1,5', Date.now() + 1000);
        eq('MODE is HITS', cp.audioClipSettings().hits && cp.audioClipSettings().steps, true);
        eq('HITS is orange (X16)', pads.audioPadColor(MODE_PAD(3), 4), 3);
        ok('no pad says playing or recording', [0, 1, 2, 3].every((m) => ![col.C_GREEN, col.C_REC_RED].includes(pads.audioPadColor(MODE_PAD(m), 4))));
        eq('STEPS very dark beside it', pads.audioPadColor(MODE_PAD(2), 4), 96);
        ok('a pad with a slice is lit', pads.audioPadColor(S(4), 4) !== 0);
        eq('a pad past the last slice is dark', pads.audioPadColor(S(5), 4), 0);
        n = eng.ops.length;
        pads.audioPadEvent(S(5), true, 90); pads.audioPadEvent(S(5), false);
        ok('and does nothing', !since(n).some((o) => /^(ahit|non) /.test(o)));
        pads.audioPadEvent(MODE_PAD(2), true);
        ok('the STEPS pad: back to STEPS', sent('aclip 4 3 2'));
        cp.resetAudioClipPage();   // the pads wrote at the real time: let the reports in
        cp.audioClipStatus('0,0,0,2,0,0,60,20,16,16,-1,16', 0);
        eq('16 slices again', pads.audioPadColor(S(5), 4) !== 0, true);

        appState.currentView = 3; appState.trackChainIndex[4] = SYNTH;
        cp.audioClipJog(1);   // SETUP
        cp.audioClipTouch(0, true, 5000);
        eq('MODE reads STEPS', readout(5000), 'MODE STEPS');
        cp.audioClipTurn(0, -1, false, 5000);
        ok('MODE turns back to ONE-SHOT', sent('aclip 4 3 1'));
        cp.audioClipTouch(0, false, 5000);
        cp.audioClipJog(-1);  // PLAY

        cp.audioClipStatus('0,0,0,2,0,0,60,20,16,32,-1', 9000);
        n = eng.ops.length;
        rt.seqHandleMidi([0xB0, 118, 127], false);
        ops = since(n);
        ok('Sample on a STEPS clip makes it a LOOP clip, then records audio',
           ops.indexOf('aclip 4 3 0') >= 0 && ops.indexOf('aclip 4 3 0') < ops.indexOf('rec 4 1'));

        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', Date.now() + 1000);
        ss.recording = false; ss.countingIn = false; ss.playing = true;
        n = eng.ops.length;
        rt.seqHandleMidi([0xB0, 86, 127], false); rt.seqHandleMidi([0xB0, 86, 0], false);
        ok('Rec on a recorded LOOP clip records notes (R5 G)', since(n).includes('rec 4'));
        rt.seqHandleMidi([0xB0, 86, 127], false); rt.seqHandleMidi([0xB0, 86, 0], false);
        Object.assign(ss.session[4], { exist: 0 });
        se.seqEngineTick(); n = eng.ops.length;
        rt.seqHandleMidi([0xB0, 86, 127], false); rt.seqHandleMidi([0xB0, 86, 0], false);
        ok('Rec on an empty clip records nothing', !since(n).some((o) => o.startsWith('rec')));
        ss.recording = true;
        rt.seqHandleMidi([0xB0, 86, 127], false); rt.seqHandleMidi([0xB0, 86, 0], false);
        ok('but stops a take Sample started', since(n).includes('rec 4'));
        ss.recording = false; ss.playing = false;
        Object.assign(ss.session[4], { exist: 1 });

        /* R5 G1: a ONE-SHOT clip's top pads are a keyboard from the octave. */
        cp.audioClipStatus('0,0,0,1,0,0,60,20,0,0,-1', Date.now() + 2000);
        n = eng.ops.length;
        pads.audioPadEvent(S(0), true, 80);   // the block's bottom-left pad: C3
        ops = since(n);
        ok('a key plays its pitch at once', ops.includes('ahit 4 48 80'));
        ok('and goes to the engine as that note', ops.includes('non 4 48 80'));
        eq('it is the note the step row enters', ss.lastPitch[4], 48);
        pads.audioPadEvent(S(0), false);
        ok('letting go ends it', sent('ahit 4 48 0'));
        n = eng.ops.length;
        pads.audioPadEvent(S(9), true, 90);   // third row, second pad: C3 + 9
        ok('the keys run on up the block', since(n).includes('ahit 4 57 90'));
        pads.audioPadEvent(S(9), false);
        eq('C is lit', pads.audioPadColor(S(0), 4), col.trackColor(4));
        eq('the other keys dim', pads.audioPadColor(S(1), 4), col.trackColorDim(4));
        cp.audioClipStatus('0,0,0,1,0,0,60,20,0,0,57', Date.now() + 2001);
        eq('the key sounding is white', pads.audioPadColor(S(9), 4), col.C_WHITE);
        n = eng.ops.length;
        pads.audioPadEvent(LANE(3), true); pads.audioPadEvent(S(1), true, 100);
        ok('note repeat repeats the held keys', since(n).includes('anr 4 12 100 49'));
        pads.audioPadEvent(LANE(3), false); pads.audioPadEvent(S(1), false);

        /* R5 G2: on a LOOP clip a top pad is a region edit, or a jump note
         * while notes are entered. */
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', Date.now() + 3000);
        n = eng.ops.length;
        pads.audioPadEvent(S(2), true, 90); pads.audioPadEvent(S(2), false);
        ops = since(n);
        ok('without Rec a top pad edits the region', ops.some((o) => o.startsWith('loop 4') || o.startsWith('aclip 4 4')) && !ops.some((o) => o.startsWith('non')));
        ss.recording = true; ss.playing = true;
        n = eng.ops.length;
        pads.audioPadEvent(S(2), true, 90);
        ops = since(n);
        ok('with Rec it jumps on the next 1/16, the note with it', ops.join(';').includes('aq 4;ajmp 4 2 90;non 4 38 90;aqe'));
        eq('its place is the step row\'s lane', jp.audioJumpLane(4), 38);
        ss.recording = true; ss.playing = true;   // a status the tick parsed may have said stopped
        pads.audioPadEvent(S(2), false);
        ops = since(n);
        ok('letting go slips back on a 1/16 too, ending the note', ops.join(';').includes('aq 4;ajmp 4 -1;nof 4 38;aqe'));
        n = eng.ops.length;
        ss.recording = true; ss.playing = true;
        pads.audioPadEvent(LANE(2), true, 70);
        ok('with Rec the eighths are recorded too (36 + 16 + k)', since(n).join(';').includes('aq 4;ajmp 4 18 70;non 4 54 70;aqe'));
        eq('and is the step row\'s lane', jp.audioJumpLane(4), 54);
        pads.audioPadEvent(LANE(2), false);
        ss.recording = false; ss.playing = false;

        /* Delete + a pad is the pad's: letting go of Delete used to delete the clip. */
        for (const [pad, name, op] of [[S(4), 'a place', 'del 4 0 255 40'], [LANE(1), 'an eighth', 'del 4 0 255 53'], [MODE_PAD(2), 'a mode pad', null], [FN(0), 'a length pad', null]]) {
            n = eng.ops.length;
            eo.deleteButton(true);
            pads.audioPadEvent(pad, true, 90); pads.audioPadEvent(pad, false);
            eo.deleteButton(false);
            ops = since(n).filter((o) => /^(del|clipdel|aclip|loop|clen|ajmp)/.test(o));
            eq('Delete + ' + name + (op ? ' clears its notes, no more' : ' does nothing'), ops.join(), op ?? '');
        }

        /* R5 H: hold a step and turn GAIN, PITCH or REVERSE: the step is locked. */
        appState.currentView = 3; appState.trackChainIndex[4] = SYNTH;
        ss.barOffset = 0;   // a parsed status may have followed the playhead
        rt.seqHandleMidi([0x90, 16 + 4, 127], false);   // hold step 5
        n = eng.ops.length;
        cp.audioClipTouch(1, true, Date.now() + 4000);
        cp.audioClipTurn(1, 3, false, Date.now() + 4000);
        ok('PITCH locks the held step in semitones', since(n).includes('aset 4 101 4 67 1'));
        eq('the readout shows the step\'s value', readout(Date.now() + 4000), 'PITCH +3');
        cp.audioClipTouch(1, false, Date.now() + 4000);
        cp.audioClipTurn(2, 1, false, Date.now() + 4000);
        ok('REVERSE locks it on', sent('aset 4 102 4 1 1'));
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,16,-1,16', Date.now() + 8000);   // STEPS
        cp.audioClipTurn(5, 1, false, Date.now() + 4000);
        ok('LOOP locks it on', sent('aset 4 106 4 1 1'));
        eq('and shows it', [5].map((i) => { const c = ce.audioCells(false)[i]; return c.name + c.value + c.lock; }).join(), 'LOOPONtrue');
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', Date.now() + 8001);
        cp.audioClipJog(1); cp.audioClipJog(1);   // SHAPE stays up under a held step
        eq('SHAPE keeps its page', cp.audioPageName(), 'SHAPE');
        eq('SIZE has nothing to do in a LOOP', ce.audioCells(false)[0].value, '-');
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,16,-1,16', Date.now() + 9000);   // STEPS
        cp.audioClipTurn(0, -1, false, Date.now() + 4000);
        ok('SIZE locks the step', sent('aset 4 104 4 1 1'));
        cp.audioClipTurn(2, -8, false, Date.now() + 4000);
        ok('and so does CUTOFF', sent('aset 4 105 4 72 1'));
        eq('the cell shows the lock', ce.audioCells(false)[0].value + ce.audioCells(false)[0].lock, '500true');
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', Date.now() + 9000);
        cp.audioClipJog(-1); cp.audioClipJog(-1);
        n = eng.ops.length;
        rt.seqHandleMidi([0x80, 16 + 4, 0], false);
        ok('letting go of the step adds no note', !since(n).some((o) => o.startsWith('tog') || o.startsWith('ltog')));
        cp.audioClipTurn(1, 3, false, Date.now() + 4000);
        ok('with no step held PITCH edits the clip', sent('aclip 4 1 300'));
        eo.deleteButton(true);
        n = eng.ops.length;
        cp.audioClipTouch(1, true, Date.now() + 5000);
        ok('Delete + PITCH clears its locks on the clip', since(n).includes('aclr 4 101'));
        cp.audioClipTouch(1, false, Date.now() + 5000);
        n = eng.ops.length;
        eo.deleteButton(false);
        ok('and the clip is not deleted', !since(n).some((o) => o.startsWith('clipdel')));
    } finally {
        ss.sessionMode = false; ss.playing = false;
        appState.activeTrack.index = saved.track;
        appState.currentView = saved.view; appState.trackChainIndex[4] = saved.chain;
        Object.assign(ss.session[4], sess);
        tt.resetTrackTypes(); at.resetAudioTrack(); cp.resetAudioClipPage(); pads.resetAudioPads();
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
        tt.installTrackTypeResolver((t) => appState.trackModels[t]?.[2] ?? null);
    }
}

_log('\nTest: an audio clip\'s step row shows every event');
{
    const ao = await import('../../dist/esm/seq/audio-occ.js');
    const ss = st.seqState;
    const lane = ss.watchLane;
    try {
        tt.setTrackType(4, 'audio');
        ss.watchLane = 36;
        se.parseStatusForTest('play=0 occ=8000 aocc=8800');
        ok('a step of another slice shows', ao.audioOccOther(4, 4));
        ok('an empty step does not', !ao.audioOccOther(4, 5));
        ok('nor on a track that is not audio', !ao.audioOccOther(3, 4));
        ss.watchLane = -1;
        ok('nor with no lane (ONE-SHOT: every note is its own)', !ao.audioOccOther(4, 4));
        ss.watchLane = 36;
        se.parseStatusForTest('play=0 occ=8000');
        ok('a status without aocc clears it', !ao.audioOccOther(4, 4));
    } finally {
        ss.watchLane = lane;
        ao.resetAudioOcc(); tt.resetTrackTypes();
        tt.installTrackTypeResolver((t) => appState.trackModels[t]?.[2] ?? null);
    }
}

}
