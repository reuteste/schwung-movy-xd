/* browser-test/logic/audio-clip-page.mjs — R5's audio clip page: the knobs
 * on an AUDIO track's waveform (audio-knobs.ts), what they switch on,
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
const kn = await import('../../dist/esm/seq/audio-knobs.js');
const sl = await import('../../dist/esm/seq/audio-clip-state.js');
const menu = await import('../../dist/esm/seq/track-menu.js');

/* Where a knob stands, 10 and up on PLAY, 20 and up on SHAPE: the order asked
 * for in issue 5. `hand(k)` turns to its page and says which knob it is. */
const K = { slices: 10, size: 11, pitch: 12, start: 13, len: 14, rate: 15, warp: 16, grain: 17,
            gain: 20, type: 21, cut: 22, reso: 23, env: 24, dec: 25, rtrg: 26, rtim: 27 };
const hand = (k) => { cp.audioClipJog(k < 20 ? -1 : 1); return k % 10; };
const cellOf = (k, now) => { const i = hand(k); return ce.audioCells(false, now)[i]; };
const valueOf = (k, now) => cellOf(k, now).value;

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
        const turn = (k, d, shift = false) => cp.audioClipTurn(k, d, shift, T);
        const cells = (now = T + 9000) => [-1, 1].flatMap((d) => { cp.audioClipJog(d); return ce.audioCells(false, now).map((c) => c.name + ' ' + c.value); });
        eq('sixteen knobs in the order of issue 5', cells().map((c) => c.split(' ')[0]).join(), 'SLICES,SIZE,PITCH,START,LEN,RATE,WARP,GRAIN,GAIN,TYPE,CUT,RESO,ENV,DEC,RTRG,RTIM');
        const went = (...ops) => { se.seqEngineTick(); return ops.every((o) => eng.ops.includes(o)); };
        ok('a touch is the page\'s', cp.audioClipTouch(hand(K.gain), true, T));
        eq('the readout is the knob', readout(T), 'GAIN 0.0');
        turn(hand(K.gain), -6);
        ok('the turn sends the gain', went('aclip 4 0 -6'));
        ok('after the undo snapshot', eng.ops.findIndex((o) => o.startsWith('usnap')) < eng.ops.indexOf('aclip 4 0 -6'));
        eq('in half dB', readout(T), 'GAIN -3.0');
        cp.audioClipStatus('0,0,0,0,0', T + 100);
        eq('a report just after the write does not jump it back', cp.audioClipSettings().gain, -6);
        cp.audioClipTouch(hand(K.gain), false, T + 200);
        se.seqEngineTick();
        ok('the release ends the undo step', eng.ops.some((o) => o.startsWith('ucommit')));

        const turned = (dir) => { cp.audioClipJog(dir); return cp.audioPageName(); };
        eq('the jog turns the two pages and stops at both ends', [-1, 1, 1, -1, -1].map(turned).join(), 'PLAY,SHAPE,SHAPE,PLAY,PLAY');
        turn(hand(K.pitch), 7); turn(hand(K.pitch), 5, true);
        eq('PITCH: semitones, cents on Shift', readout(T), 'PITCH +7.05');
        const rates = [];
        for (const d of [1, 1, -1, -1, -1, -1, -1, -1]) { turn(hand(K.rate), d); rates.push(readout(T).slice(5)); }
        eq('RATE: slower, then backwards, and it ends at both ends', rates.join(), '2X,2X,1X,1/2,-1/2,-1X,-2X,-2X');
        ok('the engine has direction and speed apart', went('aclip 4 1 705', 'aclip 4 18 1', 'aclip 4 18 -1', 'aclip 4 2 1'));
        for (let i = 0; i < 3; i++) turn(hand(K.rate), 1);
        eq('forwards at half speed', [cp.audioClipSettings().reverse, cp.audioClipSettings().rate].join(), 'false,-1');
        turn(hand(K.rate), 1);
        const rt9 = [];
        for (let i = 0; i < 9; i++) { turn(hand(K.rtrg), 1); rt9.push(readout(T).slice(5)); }
        eq('RTRG: two to eight times, then HOLD', rt9.join(), '2,3,4,5,6,7,8,HOLD,HOLD');
        ok('which is the engine\'s LOOP', went('aclip 4 19 8', 'aclip 4 19 0', 'aclip 4 17 1'));
        eq('sent once', eng.ops.filter((o) => o === 'aclip 4 17 1').length, 1);
        turn(hand(K.rtrg), -1);
        ok('and back to 8', went('aclip 4 17 0') && readout(T) === 'RTRG 8');
        turn(hand(K.rtim), 5);
        eq('RTIM a place a turn', readout(T), 'RTIM 1/4');
        for (let i = 0; i < 12; i++) turn(hand(K.rtim), 1);
        eq('to 1/64 triplets', readout(T), 'RTIM 1/64T');
        ok('sent as its place', went('aclip 4 20 1', 'aclip 4 20 10'));
        for (let i = 0; i < 12; i++) { turn(hand(K.rtim), -1); turn(hand(K.rtrg), -1); }

        /* What is off is switched on by its knobs. */
        eq('CUT says that the filter is off', valueOf(K.cut, T + 9000), 'OFF');
        turn(hand(K.cut), 3);
        ok('to the right it is open already', !went('aclip 4 12 1'));
        turn(hand(K.cut), -10);
        ok('to the left it switches a low-pass on, from open', went('aclip 4 13 127', 'aclip 4 12 1', 'aclip 4 13 117'));
        ok('open first, so nothing jumps', eng.ops.indexOf('aclip 4 13 127') < eng.ops.indexOf('aclip 4 12 1'));
        eq('in Hertz', readout(T), 'CUT 12 K');
        turn(hand(K.type), -1);
        turn(hand(K.reso), 15);
        eq('so do RESO, ENV and DEC', [cp.audioClipSettings().fType, readout(T)].join(), '1,RESO 35%');
        turn(hand(K.env), -45); eq('ENV closes it to the left', readout(T), 'ENV -45%');
        turn(hand(K.dec), 60); eq('DEC', readout(T), 'DEC 2.0 S');
        turn(hand(K.type), 1); eq('TYPE', readout(T), 'TYPE BP');
        turn(hand(K.grain), 3);
        eq('GRAIN turns WARP to TEXTURE', [cp.audioClipSettings().warp, readout(T)].join(), '2,GRAIN 75 MS');
        ok('all of it reaches the engine', went('aclip 4 14 35', 'aclip 4 15 -45', 'aclip 4 16 100', 'aclip 4 12 2', 'aclip 4 5 2', 'aclip 4 6 75'));
        turn(hand(K.grain), -7);
        eq('GRAIN: 5 ms steps from 50 ms up', readout(T), 'GRAIN 40 MS');
        turn(hand(K.grain), -40);
        eq('1 ms steps below, down to 10 ms', readout(T), 'GRAIN 10 MS');
        turn(hand(K.grain), 15, true);
        eq('Shift: FLUX', readout(T), 'FLUX 35%');
        ok('sent', went('aclip 4 6 10', 'aclip 4 7 35'));
        turn(hand(K.warp), -1); eq('WARP', readout(T), 'WARP BEATS');
        turn(hand(K.warp), -1); turn(hand(K.warp), -1); eq('and back to tape', readout(T), 'WARP OFF');

        /* SLICES and SIZE on a LOOP clip: its notes' places, and its sixteenths. */
        turn(hand(K.slices), 1); eq('SLICES cuts a LOOP clip at its hits too', readout(T), 'SLICES HITS 1');
        turn(hand(K.size), -1); eq('and SIZE shortens it', readout(T), 'SIZE 500 MS');
        ok('as the engine has it', went('aclip 4 21 1', 'aclip 4 10 1', 'aclip 4 11 1'));
        turn(hand(K.size), 1); turn(hand(K.slices), -1);
        ok('and back', went('aclip 4 21 0', 'aclip 4 11 0'));
        for (const m of [0, 1, 2]) {
            const idle = kn.PAGES.flat().filter((k) => kn.idle(k, m));
            eq(`${sl.MODES[m]}: the knobs without a job`, idle.join(), ['', String(kn.SLICES), ''][m]);
        }
        eq('sixteen knobs, each once', new Set(kn.PAGES.flat()).size, 16);

        const was = cp.audioClipSettings();
        const gf = () => JSON.stringify([cp.audioClipSettings().grain, cp.audioClipSettings().flux]);
        cp.audioClipStatus('0,0,0,0,0,2,80,5', T + 5000);
        eq('the report carries both', gf(), '[80,5]');
        cp.audioClipStatus('0,0,0,0,0,1', T + 5000);
        eq('an older report keeps the defaults', gf(), '[60,20]');
        const late = (more) => { cp.audioClipStatus('0,0,0,1,0,0,60,20,0,0,-1,16,5,0,0,80,20,0,40' + more, T + 5000);
            const c = cp.audioClipSettings(); return [c.looped, c.decay, c.rate, c.rtrg, c.rtim].join(); };
        eq('the last fields', [late(',1,-1,6,9'), late(',1'), late('')].join(' '), 'true,40,-1,6,9 true,40,0,0,0 false,40,0,0,0');

        /* KEYS and SLICE. */
        eq('SIZE starts at its longest', valueOf(K.size, T + 9000), 'FULL');
        cp.audioClipTurn(hand(K.size), -4, false, T + 6000);
        eq('left is shorter, a time a turn', readout(T + 6000), 'SIZE 500 MS');
        for (let i = 0; i < 40; i++) cp.audioClipTurn(hand(K.size), -1, false, T + 6000);
        eq('down to 1 ms', readout(T + 6000), 'SIZE 1 MS');
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,32,-1,16,5', T + 9000);
        eq('SLICE, equal', valueOf(K.slices, T + 20000), '16');
        cp.audioClipTurn(hand(K.slices), 1, false, T + 9000);
        eq('one to the right: at the loudest hits', readout(T + 9000), 'SLICES HITS 1');
        for (let i = 0; i < 12; i++) cp.audioClipTurn(hand(K.slices), 1, false, T + 9000);
        eq('to the quietest', readout(T + 9000), 'SLICES HITS 9');
        ok('as the engine has it', went('aclip 4 21 1', 'aclip 4 10 1', 'aclip 4 10 9'));
        for (let i = 0; i < 12; i++) cp.audioClipTurn(hand(K.slices), -1, false, T + 9000);
        ok('and back to 16', readout(T + 9000) === 'SLICES 16' && went('aclip 4 21 0'));
        eq('every knob has a job there', cells().filter((c) => c.endsWith(' -')).join(), '');
        cp.audioClipStatus('0,0,0,1,0,0,60,20,0,0,-1,16,5', T + 20000);
        eq('KEYS is not cut', cells(T + 30000).filter((c) => c.endsWith(' -')).join(), 'SLICES -');
        cp.audioClipStatus([was.gain, was.cents, +was.reverse, +was.oneshot, was.offset, was.warp, was.grain, was.flux].join(','), T + 60000);

        /* START and LEN. */
        cp.audioClipJog(-1);
        const T2 = T + 70000, on = (k, d, shift = false) => cp.audioClipTurn(k, d, shift, T2);
        on(hand(K.start), 3);
        eq('START moves by steps: an offset past the bar', readout(T2), 'START 1.1.4');
        on(hand(K.start), 1, true);
        ok('Shift moves the loop a bar', went('loop 4 16 32'));
        eq('START 2.1.4', readout(T2), 'START 2.1.4');
        on(hand(K.len), -28);
        ok('LEN is the exact clip length', went('clen 4 4'));
        eq('a quarter bar', readout(T2), 'LEN 0.1.0');
        on(hand(K.len), 99);
        eq('never past the take', ss.lenSteps, 64 - 19);

        /* Issue 5: START to the right took the end off the loop, and to the left
         * did not give it back. */
        const part = () => [cp.audioRegionStart(), cp.audioRegionLen()].join('+');
        on(hand(K.start), 5); eq('START near the end leaves a shorter loop', part(), '24+40');
        on(hand(K.start), -5); eq('and back it is as long again', part(), '19+45');
        on(hand(K.start), 5); on(hand(K.len), -1); on(hand(K.start), -5); eq('a turn of LEN is the new length', part(), '19+39');
        on(hand(K.len), 99); on(hand(K.start), -3); eq('LEN turned past the end asks for no more than there is', part(), '16+45');
        on(hand(K.start), 3);
        /* A KEYS clip has its part apart from its pattern, as a SLICE clip. */
        cp.audioClipStatus('0,0,0,1,0,0,60,20,8,48', T2 + 9000);
        ss.loopStart = 0; ss.lenSteps = 10;
        eq('KEYS: the part, not the pattern', part(), '8+48');
        cp.audioClipTurn(hand(K.start), 12, false, T2 + 9000); cp.audioClipTurn(hand(K.len), -4, false, T2 + 9000);
        ok('START and LEN are settings there', went('aclip 4 8 20', 'aclip 4 9 44', 'aclip 4 9 40') && !eng.ops.slice(-3).some((o) => /^(loop|clen)/.test(o)));
        eq('and leave the pattern', ss.lenSteps, 10);
        cp.audioClipTurn(hand(K.start), -12, false, T2 + 9000); eq('one length for START', part(), '8+40');
        cp.audioClipStatus('0,0,0,0,3', T2 + 20000);
        ss.loopStart = 16; ss.lenSteps = 64 - 19;

        /* MODE stands in the track menu too. */
        menu.openTrackMenu(4); menu.trackMenuJog(20);
        const row = () => { const vm = menu.buildTrackMenuVM(); return vm.rows[vm.selected].name + ' ' + vm.rows[vm.selected].value; };
        eq('the last row', row(), 'MODE LOOP');
        menu.trackMenuClick(''); menu.trackMenuJog(1);
        eq('picked like TYPE', row(), 'MODE < KEYS >');
        ok('with a line about it', menu.buildTrackMenuVM().help.includes('keyboard'));
        menu.trackMenuClick('');
        ok('a click sets it, as one undo step', went('aclip 4 3 1') && row() === 'MODE KEYS');
        menu.closeTrackMenu(); menu.openTrackMenu(5); tt.setTrackType(5, 'audio'); menu.trackMenuJog(20);
        eq('not for a track that is not the one you see', row(), 'MODE -');
        menu.trackMenuClick(''); ok('a click there picks nothing', row() === 'MODE -');
        menu.closeTrackMenu(); tt.setTrackType(5, 'auto');
        cp.audioClipStatus('0,0,0,0,3', Date.now() + 5000);
        ss.loopStart = 16; ss.lenSteps = 64 - 19;

        const vm = fv.buildFrozenViewVM(4, SYNTH, 6);
        eq('the region is dimmed around', JSON.stringify(vm.region), '[38,128]');
        eq('the whole take is drawn', vm.cols.filter((c) => c === 255).length, 128);
        ss.lenSteps = 4;
        ss.posTick = 16 * 24 + 48;
        const x = av.audioPlayX(4, 128);
        eq('the playhead is inside the region, two steps on', x, 42);
        cp.audioClipStatus('0,0,0,1,3', Date.now() + 9000);
        ss.posTick = 16 * 24 + 95;
        eq('a one-shot\'s playhead stays inside its pass', av.audioPlayX(4, 128), 45);
        cp.audioClipStatus('0,0,0,1,0,0,60,20,40,2', Date.now() + 9000);
        eq('which ends with its part, not with the pattern', av.audioPlayX(4, 128), -1);
        cp.audioClipStatus('0,1200,0,0,3,1', Date.now() + 9000);
        ss.posTick = 16 * 24 + 48;
        eq('with WARP the playhead runs at the clip\'s speed, whatever the pitch', av.audioPlayX(4, 128), 42);
        cp.audioClipStatus('0,0,0,0,3,1,60,20,0,0,-1,16,5,0,0,80,20,0,40,0,1', Date.now() + 9000);
        ss.posTick = 16 * 24 + 24;
        eq('and twice as fast at RATE 2X', av.audioPlayX(4, 128), 42);
        cp.audioClipStatus('0,0,0,0,0', Date.now() + 9000);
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
        eq('SLICE is very dark', pads.audioPadColor(MODE_PAD(2), 4), 96);
        press(MODE_PAD(2));
        ok('SLICE makes it a SLICE clip', sent('aclip 4 3 4'));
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
        eq('KEYS very dark when not the mode', pads.audioPadColor(MODE_PAD(1), 4), 80);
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
        ss.lenSteps = 16;
        pads.audioPadEvent(FN(0), true); pads.audioPadEvent(FN(0), true);
        pads.audioPadEvent(FN(3), true); pads.audioPadEvent(MODE_PAD(1), true);
        pads.audioPadEvent(FN(1), true);
        se.seqEngineTick();
        ok('two presses in one 1/16 both go', eng.ops.slice(q).includes('aclip 4 2 0') && eng.ops.slice(q).includes('aclip 4 3 1'));
        ok('/2 twice in one 1/16 is /4', eng.ops.slice(q).includes('clen 4 8') && eng.ops.slice(q).includes('clen 4 4'));
        ok('and into KEYS the part goes as it will be, x2 from there', cp.audioRegionLen() === 8 && eng.ops.slice(q).includes('aclip 4 9 8'));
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
        eq('KEYS is very dark', pads.audioPadColor(MODE_PAD(1), 4), 80);
        eq('SLICE is lit', pads.audioPadColor(MODE_PAD(2), 4), 16);

        /* HITS (R5 I): the fourth pad cuts the slices at the hits. */
        eq('HITS is dark while they are equal', pads.audioPadColor(MODE_PAD(3), 4), 70);
        pads.audioPadEvent(MODE_PAD(3), true);
        ok('the pad HITS cuts them there', sent('aclip 4 21 1'));
        cp.audioClipStatus('0,0,0,3,0,0,60,20,16,16,-1,5', Date.now() + 1000);
        eq('still SLICE', [sl.audioClipMode(), cp.audioClipSettings().hits].join(), '2,true');
        eq('HITS is orange (X16)', pads.audioPadColor(MODE_PAD(3), 4), 3);
        ok('no pad says playing or recording', [0, 1, 2, 3].every((m) => ![col.C_GREEN, col.C_REC_RED].includes(pads.audioPadColor(MODE_PAD(m), 4))));
        eq('and SLICE lit beside it', pads.audioPadColor(MODE_PAD(2), 4), 16);
        ok('a pad with a slice is lit', pads.audioPadColor(S(4), 4) !== 0);
        eq('a pad past the last slice is dark', pads.audioPadColor(S(5), 4), 0);
        n = eng.ops.length;
        pads.audioPadEvent(S(5), true, 90); pads.audioPadEvent(S(5), false);
        ok('and does nothing', !since(n).some((o) => /^(ahit|non) /.test(o)));
        n = eng.ops.length;
        pads.audioPadEvent(MODE_PAD(2), true);
        ok('SLICE again changes nothing', !since(n).some((o) => o.startsWith('aclip')));
        pads.audioPadEvent(MODE_PAD(3), true);
        ok('HITS again: equal ones', sent('aclip 4 21 0'));
        cp.resetAudioClipPage();   // the pads wrote at the real time: let the reports in
        cp.audioClipStatus('0,0,0,2,0,0,60,20,16,16,-1,16', 0);
        eq('16 slices again', pads.audioPadColor(S(5), 4) !== 0, true);

        appState.currentView = 3; appState.trackChainIndex[4] = SYNTH;
        /* Left for LOOP while cut at the hits, SLICE comes back so. */
        cp.audioClipStatus('0,0,0,3,0,0,60,20,16,16,-1,5', Date.now() + 5000);
        n = eng.ops.length;
        pads.audioPadEvent(MODE_PAD(0), true); pads.audioPadEvent(MODE_PAD(2), true);
        eq('from LOOP back to the hits', since(n).filter((o) => o.startsWith('aclip 4 3')).join(), 'aclip 4 3 0,aclip 4 3 4');
        pads.audioPadEvent(MODE_PAD(1), true); pads.audioPadEvent(MODE_PAD(3), true);
        ok('HITS from KEYS goes there at once', sl.audioClipMode() === 2 && cp.audioClipSettings().hits);
        pads.resetAudioPads(); cp.resetAudioClipPage();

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

        se.seqEngineTick();
        /* Delete + a pad is the pad's: letting go of Delete used to delete the clip. */
        for (const [pad, name, op] of [[S(4), 'a place', 'del 4 0 255 40'], [LANE(1), 'an eighth', 'del 4 0 255 53'], [MODE_PAD(2), 'a mode pad', null], [FN(0), 'a length pad', null]]) {
            n = eng.ops.length;
            eo.deleteButton(true);
            pads.audioPadEvent(pad, true, 90); pads.audioPadEvent(pad, false);
            eo.deleteButton(false);
            ops = since(n).filter((o) => /^(del|clipdel|aclip|loop|clen|ajmp)/.test(o));
            eq('Delete + ' + name + (op ? ' clears its notes, no more' : ' does nothing'), ops.join(), op ?? '');
        }

        /* R5 H: hold a step and turn a knob of PLAY, or SIZE: the step is locked. */
        appState.currentView = 3; appState.trackChainIndex[4] = SYNTH;
        ss.barOffset = 0;   // a parsed status may have followed the playhead
        const at4 = () => Date.now() + 4000;
        const lock = (k, d, shift = false) => cp.audioClipTurn(k, d, shift, at4());
        rt.seqHandleMidi([0x90, 16 + 4, 127], false);   // hold step 5
        n = eng.ops.length;
        cp.audioClipTouch(hand(K.pitch), true, at4());
        lock(hand(K.pitch), 3);
        ok('PITCH locks the held step in semitones', since(n).includes('aset 4 101 4 67 1'));
        eq('the readout shows the step\'s value', readout(at4()), 'PITCH +3');
        cp.audioClipTouch(hand(K.pitch), false, at4());
        eq('a step held: START and LEN are its own, all of it', [K.start, K.len].map((k) => cellOf(k)).map((c) => c.value + c.lock).join(), '0%false,100%false');
        lock(hand(K.start), 1); lock(hand(K.start), 1, true); lock(hand(K.len), -8, true);
        eq('in 128ths, with Shift eight at once', [K.start, K.len].map((k) => cellOf(k)).map((c) => c.value + c.lock).join(), '7%true,50%true');
        ok('sent so', sent('aset 4 107 4 9 1') && sent('aset 4 108 4 63 1'));
        ok('and the clip\'s part is left alone', !since(n).some((o) => /^(loop|clen|aclip)/.test(o)));
        for (let i = 0; i < 3; i++) lock(hand(K.rate), -1);
        ok('RATE locks its place in the list', sent('aset 4 109 4 1 1') && cellOf(K.rate).value === '-1X');
        lock(hand(K.rtrg), 1); ok('RTRG locks the count', sent('aset 4 110 4 2 1'));
        for (let i = 0; i < 9; i++) lock(hand(K.rtrg), 1);
        ok('HOLD is the last', sent('aset 4 110 4 9 1') && cellOf(K.rtrg).value === 'HOLD');
        lock(hand(K.rtim), 1); ok('RTIM', sent('aset 4 111 4 1 1'));
        lock(hand(K.gain), -2); ok('GAIN', sent('aset 4 100 4 62 1'));
        n = eng.ops.length;
        lock(hand(K.cut), 4); eq('CUT, to the right of an open filter: nothing', since(n).length, 0);
        lock(hand(K.cut), -8);
        ops = since(n);
        ok('to the left: the filter goes on, open for the clip, and the step closes it',
           ops.includes('aclip 4 12 1') && ops.includes('aclip 4 13 127') && ops.includes('aset 4 105 4 119 1'));
        eq('as one undo step', ops.filter((o) => o.startsWith('usnap')).length, 1);
        eq('all eight are marked', [-1, 1].flatMap((d) => { cp.audioClipJog(d); return ce.audioCells(false); }).filter((c) => c.lock).length, 8);

        /* What a Set from before RATE and RTRG has on a step. */
        for (const l of [109, 110]) { ss.heldAudioLocks.delete(l); ss.heldAudioTurns.delete(l); }
        ss.heldAudioLocks.set(102, 1); ss.heldAudioLocks.set(106, 1);
        eq('REVERSE and LOOP show as RATE and RTRG', [K.rate, K.rtrg].map((k) => { const c = cellOf(k); return c.value + c.lock; }).join(), '-1Xtrue,HOLDtrue');
        lock(hand(K.rate), -1);
        ok('and go on from there', sent('aset 4 109 4 0 1'));

        cp.audioClipJog(1);   // SHAPE stays up under a held step
        eq('SHAPE keeps its page', cp.audioPageName(), 'SHAPE');
        lock(hand(K.size), -1);
        ok('SIZE locks a LOOP clip\'s step', sent('aset 4 104 4 1 1'));
        ss.heldAudioLocks.delete(104); ss.heldAudioTurns.delete(104);
        cp.audioClipStatus('0,0,0,2,0,0,60,20,0,16,-1,16', Date.now() + 9000);   // SLICE
        lock(hand(K.size), -1);
        ok('SIZE locks the step', sent('aset 4 104 4 1 1'));
        eq('the cell shows the lock', cellOf(K.size).value + cellOf(K.size).lock, '500 MStrue');
        cp.audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', Date.now() + 9000);
        cp.audioClipJog(-1);
        n = eng.ops.length;
        rt.seqHandleMidi([0x80, 16 + 4, 0], false);
        ok('letting go of the step adds no note', !since(n).some((o) => o.startsWith('tog') || o.startsWith('ltog')));
        lock(hand(K.pitch), 3);
        ok('with no step held PITCH edits the clip', sent('aclip 4 1 300'));
        eo.deleteButton(true);
        n = eng.ops.length;
        cp.audioClipTouch(hand(K.rate), true, Date.now() + 5000);
        ok('Delete + RATE clears its locks on the clip, the older ones too', ((o) => o.includes('aclr 4 109') && o.includes('aclr 4 102'))(since(n)));
        cp.audioClipTouch(hand(K.rate), false, Date.now() + 5000);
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

        /* Issue 5: fewer hits than slices used. Those steps stay, silent and dark. */
        const row = await import('../../dist/esm/seq/step-row.js');
        const colors = (status) => { const sum = ao.audioOccSum(); se.parseStatusForTest('play=0 trk=4 len=16 lstart=0 ' + status); return [0, 4, 5].map((i) => row.stepColor(i, 4)).join() + (ao.audioOccSum() !== sum); };
        const [W, L, D, E] = [col.C_WHITE, col.C_LIGHTGREY, col.C_DARKGREY, col.trackColorDim(4)];
        eq('two steps with a slice', colors('occ=8000 aocc=8800'), [W, L, E].join() + 'true');
        eq('without one: dark grey, and the row is painted again', colors('occ=8000 aocc=8800 asil=8800'), [D, D, E].join() + 'true');
        eq('there again', colors('occ=8000 aocc=8800'), [W, L, E].join() + 'true');
        se.parseStatusForTest('play=1 trk=4 step=4 occ=8000 aocc=8800 asil=0800');
        eq('the playhead on a silent step is dark green', row.stepColor(4, 4), col.C_GREEN_DARK);
    } finally {
        ss.watchLane = lane; ss.playing = false; ss.lenSteps = 0; ss.curStep = 0;
        ao.resetAudioOcc(); tt.resetTrackTypes();
        tt.installTrackTypeResolver((t) => appState.trackModels[t]?.[2] ?? null);
    }
}

}
