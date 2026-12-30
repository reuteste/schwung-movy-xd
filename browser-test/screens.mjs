#!/usr/bin/env node
/* browser-test/screens.mjs — the screens that come and go by themselves: the
 * beats before a recording (seq/count-in.ts), a chain's row of places
 * (app/chain-row-vm.ts) and an audio track's knobs (seq/audio-cells.ts).
 *
 * The real router, tick and screen, against the mock engine. What each one
 * looks like is screenshot.mjs's; here it is when it appears, what it says and
 * when it goes. Run from movy root. */

import { installEnv } from './env.mjs';
import { installMockEngine } from './mock-engine.mjs';
import { MOCK_SYNTHS } from './mock-synth.mjs';

const env = installEnv();
const engine = installMockEngine();
globalThis.setLED = () => {};
globalThis.setButtonLED = () => {};
let rects = 0, frame = [];
globalThis.fill_rect = (x, y, w, h, c) => { rects++; frame.push([x, y, w, h, c].join()); };
globalThis.clear_screen = () => { frame = []; };
const log = console.log.bind(console);
console.log = (...a) => { if (!String(a[0]).startsWith('[movy]')) log(...a); };

await import('../dist/esm/app/globals.js');
const { appState, VIEW_CHAIN, VIEW_KNOBS, VIEW_BROWSE, VIEW_FILE_BROWSE, VIEW_FLAGS } = await import('../dist/esm/app/state.js');
const { CHAIN_SLOTS, SYNTH_CHAIN_INDEX, LFO_CHAIN_INDEX, LAST_MASTER_INDEX } = await import('../dist/esm/chain/config.js');
const { seqState, resetSeqState } = await import('../dist/esm/seq/state.js');
const { resetSeqEngine } = await import('../dist/esm/seq/engine.js');
const { countInView } = await import('../dist/esm/seq/count-in.js');
const { renderCountView } = await import('../dist/esm/renderer/count-view.js');
const { renderChainRow } = await import('../dist/esm/renderer/chain-row.js');
const { audioHints, buildChainRowVM, forgetChainRow } = await import('../dist/esm/app/chain-row-vm.js');
const { jogHintVisible } = await import('../dist/esm/app/jog-hint.js');
const { buildFrozenViewVM } = await import('../dist/esm/seq/frozen-view-vm.js');
const { renderFrozenView } = await import('../dist/esm/renderer/frozen-view.js');
const { moduleIcon } = await import('../dist/esm/chain/module-icon.js');
const { hintsWidth } = await import('../dist/esm/renderer/kit.js');
const { setTrackType, trackType } = await import('../dist/esm/track/track-type.js');
const { audioClipStatus, audioPageName } = await import('../dist/esm/seq/audio-clip-page.js');
const { audioStatusField } = await import('../dist/esm/seq/audio-track.js');
const { audioCells } = await import('../dist/esm/seq/audio-cells.js');
const { freezeStatusField, resetFreeze } = await import('../dist/esm/seq/freeze.js');

let failures = 0;
function eq(label, got, want) {
    const a = JSON.stringify(got), b = JSON.stringify(want);
    if (a === b) { log(`  \x1b[32m✓\x1b[0m ${label}`); return; }
    log(`  \x1b[31m✗\x1b[0m ${label}: expected ${b}, got ${a}`);
    failures++;
}

const SHIFT = 49, SESSION = 50, BACK = 51, REC = 86, JOG = 14, JOG_TOUCH = 9, CLICK = 3, KNOB1 = 71;
let now = Date.now();
Date.now = () => now;
const midi = (...b) => globalThis.onMidiMessageInternal(b);
const cc = (n, on) => midi(0xB0, n, on ? 127 : 0);
const tap = (n) => { cc(n, 1); cc(n, 0); };
const turn = (n, d) => midi(0xB0, n, d < 0 ? 128 + d : d);
const touch = (n, on) => midi(0x90, n, on ? 127 : 0);
/* Ticks, and the time they take: about 23 ms each on the device. */
const advance = (n = 1) => { for (let i = 0; i < n; i++) { now += 23; globalThis.tick(); } };
/* What a renderer draws, to know it by on the real screen. */
const picture = (draw) => { const f = frame, r = rects; draw(); const p = frame; frame = f; rects = r; return p.join(' '); };
const shows = (draw) => { const p = picture(draw); return frame.join(' ').startsWith(p); };
const row = () => shows(() => renderChainRow(buildChainRowVM()));
const count = () => [4, 3, 2, 1].find((n) => [false, true].some((w) => shows(() => renderCountView('1', n, w)))) ?? null;
const kind = () => countInView()?.wait ? 'NEXT BAR' : 'COUNT-IN';

engine.reset();
env.setParams(MOCK_SYNTHS['303']);
resetSeqState(); resetSeqEngine();
globalThis.init();
appState.trackModels[0][SYNTH_CHAIN_INDEX].reload();
advance(200);
const status = (o) => { Object.assign(engine.status, o); advance(4); };
const BEAT = 96;

log('\nscreens: the beats before a recording');
{
    appState.currentView = VIEW_CHAIN;
    eq('not there at rest', count(), null);
    status({ play: 1, tick: 0, cin: 1, rec: 0 });
    eq('Rec while stopped: four beats, COUNT-IN', [count(), kind()], [4, 'COUNT-IN']);
    const seen = [];
    for (let t = 0; t < 4 * BEAT; t += 24) { status({ tick: t }); seen.push(count()); }
    eq('it counts down', [...new Set(seen)], [4, 3, 2, 1]);
    rects = 0; status({ tick: 4 * BEAT - 10 }); advance(20);
    eq('nothing is drawn while the number stays', rects, 0);
    status({ tick: 4 * BEAT });
    eq('on the bar line, a status before the end: never up again', count(), 1);
    status({ cin: 0, rec: 1 });
    eq('recording: gone', count(), null);

    status({ rec: 0, tick: 10 * BEAT + 5 });
    status({ cin: 1 });
    eq('a first take while playing: what is left of the bar, NEXT BAR', [count(), kind()], [2, 'NEXT BAR']);
    touch(0, true); advance(2);
    eq('a knob brings its page back', count(), null);
    touch(0, false); status({ tick: 11 * BEAT + 5 });
    eq('for the rest of this count', count(), null);
    status({ cin: 0 }); status({ cin: 1, tick: 12 * BEAT });
    eq('the next one shows again', count(), 4);
    turn(KNOB1, 1); advance(2);
    eq('a turn does the same', count(), null);
    status({ cin: 0 }); status({ cin: 1 });
    turn(JOG, 1); advance(2);
    eq('so does the jog', count(), null);
    appState.trackChainIndex[0] = SYNTH_CHAIN_INDEX;

    status({ cin: 0 }); status({ cin: 1 });
    cc(SHIFT, 1); midi(0x90, 17, 127); midi(0x80, 17, 0); cc(SHIFT, 0); advance(2);
    eq('a page you open stays readable', [appState.currentView === VIEW_FLAGS, count()], [true, null]);
    tap(BACK); advance(2);
    eq('and closes onto the count', count(), 4);
    const n = engine.ops.length;
    tap(REC); advance(2);
    eq('Rec cancels it', engine.ops.slice(n).filter((o) => o.startsWith('rec')).length, 1);
    status({ cin: 0, play: 0, tick: 0 });
    eq('and it goes', count(), null);
}

log('\nscreens: the chain as a row of places');
{
    advance(60);
    appState.currentView = VIEW_CHAIN; appState.trackChainIndex[0] = SYNTH_CHAIN_INDEX;
    touch(JOG_TOUCH, true); advance(3);
    eq('a hand on the jog shows nothing yet', row(), false);
    turn(JOG, 1); advance(1);
    eq('a turn brings it at once, one place on', [row(), appState.trackChainIndex[0]], [true, SYNTH_CHAIN_INDEX + 1]);
    advance(100);
    eq('it stays while the hand does', row(), true);
    touch(JOG_TOUCH, false); advance(10);
    eq('and a moment after', row(), true);
    advance(40);
    eq('then the knobs are back', row(), false);

    touch(JOG_TOUCH, true); advance(60);
    eq('resting on it brings it too', [row(), appState.trackChainIndex[0]], [true, SYNTH_CHAIN_INDEX + 1]);
    for (const [how, up] of [['a note-on at 0', () => touch(JOG_TOUCH, false)], ['a note-off', () => midi(0x80, JOG_TOUCH, 0)]]) {
        touch(JOG_TOUCH, true); advance(60); up(); advance(10);
        const soon = row(); advance(40);
        eq('and letting go takes it away: ' + how, [soon, row()], [true, false]);
    }
    touch(JOG_TOUCH, true); advance(60);
    touch(0, true); advance(1);
    eq('a knob takes it away at once', row(), false);
    advance(60);
    eq('and it stays away', row(), false);
    touch(0, false); touch(JOG_TOUCH, false);

    let asked = 0;
    forgetChainRow();   // the checks above have asked for it themselves
    const get = globalThis.host_module_get_param;
    globalThis.host_module_get_param = (k) => { if (k.endsWith('midi_fx1_module')) asked++; return get(k); };
    turn(JOG, -1); advance(1); turn(JOG, -1); advance(1); turn(JOG, 1); advance(1);
    eq('the names are asked for once, not at every turn', asked, 1);
    globalThis.host_module_get_param = get;
    const vm = buildChainRowVM();
    eq('all places, in the order the sound runs', vm.places.map((p) => p.place), CHAIN_SLOTS.map((s) => s.label));
    eq('the chosen one', [vm.at, vm.tab, vm.places[vm.at].icon], [SYNTH_CHAIN_INDEX, '1', 'synth']);
    rects = 0; advance(5);
    eq('nothing is drawn while it stands', rects, 0);

    appState.trackChainIndex[0] = LFO_CHAIN_INDEX;
    eq('LFO opens, and has nothing to swap', buildChainRowVM().hints, [['CLICK', 'OPEN']]);
    const empty = vm.places.findIndex((p) => !p.icon);
    appState.trackChainIndex[0] = empty;
    turn(JOG, 0); advance(1);
    eq('an empty place says how to fill it', buildChainRowVM().hints, [['CLICK', 'ADD MODULE']]);
    tap(CLICK); advance(1);
    eq('and the click does', appState.currentView, VIEW_BROWSE);
    tap(BACK); advance(60);
    touch(JOG_TOUCH, true); turn(JOG, 1); turn(JOG, -1); tap(CLICK); touch(JOG_TOUCH, false); tap(BACK); advance(60);
    eq('a finger lifted in the browser: no row left behind', [appState.currentView, row()], [VIEW_CHAIN, false]);
    touch(JOG_TOUCH, true); turn(JOG, 1); turn(JOG, -1); tap(CLICK); touch(JOG_TOUCH, false); tap(CLICK);
    appState.currentView = VIEW_CHAIN; advance(60);
    eq('nor when a module is picked there', row(), false);
    turn(JOG, 0);
    appState.trackChainIndex[0] = SYNTH_CHAIN_INDEX;
    turn(JOG, 1); turn(JOG, -1); tap(CLICK); advance(1);
    eq('the click opens the place as before', [appState.currentView, row()], [VIEW_KNOBS, false]);
    turn(JOG, 1); advance(1);
    eq('on a page the jog turns pages, without the row', row(), false);
    tap(BACK); advance(60);
    eq('the hints fit', [vm.hints, [['SHIFT+CLICK', 'SWAP'], ['CLICK', 'OPEN']]].every((h) => hintsWidth(h) <= 128), true);
}

log('\nscreens: the master chain, longer than the screen');
{
    tap(SESSION); appState.masterDetail = false; appState.masterChainIndex = 0; advance(3);
    eq('the page first', row(), false);
    turn(JOG, 1); advance(1);
    eq('a turn: the row', [row(), buildChainRowVM().tab, buildChainRowVM().at], [true, 'MASTER', 1]);
    for (let i = 0; i < 20; i++) turn(JOG, 1);
    advance(1);
    eq('to its end', [row(), buildChainRowVM().at, buildChainRowVM().places.length], [true, LAST_MASTER_INDEX, LAST_MASTER_INDEX + 1]);
    tap(CLICK); advance(1);
    eq('inside a place: no row', [appState.masterDetail, row()], [true, false]);
    turn(JOG, 1); advance(1);
    eq('nor when the jog turns its pages', row(), false);
    appState.masterDetail = false;
    tap(SESSION); advance(60);
}

log('\nscreens: which picture a module gets');
eq('by id, by a word, by kind', [['belt', 'Belt', 'audio_fx'], ['x', 'Big Reverb', 'audio_fx'], ['x', 'Room Synth', 'sound_generator'],
    ['x', 'Para EQ', 'audio_fx'], ['x', 'Sequel', 'audio_fx'], ['x', 'Unknown', 'midi_fx'], ['x', 'Unknown', 'audio_fx']].map((a) => moduleIcon(...a)),
   ['voice', 'space', 'synth', 'eq', 'effect', 'midi', 'effect']);

log('\nscreens: a frozen track keeps its own');
{
    freezeStatusField('frz', '1');
    turn(JOG, 1); advance(1);
    eq('no row', row(), false);
    resetFreeze(); advance(60);
    appState.trackChainIndex[0] = SYNTH_CHAIN_INDEX;
}

log('\nscreens: an audio track');
{
    setTrackType(0, 'audio');
    const clips = (first) => ({ sess: first + ',00.-.-.0'.repeat(15) });
    status(clips('01.-.-.0'));
    seqState.loopStart = 0; seqState.lenSteps = 16;
    engine.params['audpk_0_0'] = '64:' + 'ff'.repeat(128);
    audioStatusField('audp', '3');
    audioClipStatus('0,0,0,0,0,0,60,20,0,0,-1', now);
    const cells = () => audioCells(false, now).map((c) => c.name + ' ' + c.value + (c.lit ? '!' : ''));
    advance(3);
    eq('every knob of the page, without touching one', cells(), ['GAIN 0.0', 'PITCH 0', 'REV OFF', 'START 1.1.1', 'LEN 1.0.0', 'LOOP -']);
    const place = () => { const v = buildChainRowVM(); return [row(), v.places[v.at].place, v.places[v.at].name]; };
    turn(JOG, 1); turn(JOG, -1); advance(1);
    eq('in the chain it is one place, as a synth is', place(), [true, 'AUDIO', 'LOOP']);
    eq('and says what a click does', buildChainRowVM().hints, [['SHIFT+CLICK', 'LOAD'], ['CLICK', 'OPEN']]);
    const open = () => [appState.currentView, row(), audioPageName(), appState.trackChainIndex[0]];
    tap(CLICK); advance(1);
    eq('the click opens it', open(), [VIEW_KNOBS, false, 'PLAY', SYNTH_CHAIN_INDEX]);
    const wave = () => buildFrozenViewVM(0, SYNTH_CHAIN_INDEX, CHAIN_SLOTS.length);
    const bar = () => { const v = wave(); return [v.title, v.slot, v.slotCount]; };
    eq('and draws its first page', [bar(), shows(() => renderFrozenView(wave()))], [['PLAY', 0, 3], true]);
    const seen = [1, 1, 1, 1].map(() => { turn(JOG, 1); advance(1); return [...open(), ...bar()].join(); });
    eq('there the jog turns the pages, without the row, and stops at the last', seen,
       ['SETUP,2', 'SHAPE,2', 'SHAPE,2', 'SHAPE,2'].map((p) => `${VIEW_KNOBS},false,${p},${p.split(',')[0]},${p[1] === 'E' ? 1 : 2},3`));
    turn(JOG, -1); advance(1);
    eq('a knob with nothing to do shows a dash', cells(), ['MODE LOOP', 'WARP OFF', 'GRAIN -', 'SENS -']);
    touch(0, true); advance(1);
    eq('the touched one is lit in place', cells()[0], 'MODE LOOP!');
    touch(0, false);
    for (let i = 0; i < 3; i++) turn(JOG, -1);
    advance(1);
    eq('and stops at the first', open(), [VIEW_KNOBS, false, 'PLAY', SYNTH_CHAIN_INDEX]);

    touch(JOG_TOUCH, true); advance(60);
    eq('a resting finger: no row, and where files are', [row(), jogHintVisible(), audioHints(0, true)], [false, true, [['SHIFT+CLICK', 'LOAD FILE']]]);
    touch(JOG_TOUCH, false); advance(2);
    tap(CLICK); advance(1);
    eq('a second click changes nothing', open(), [VIEW_KNOBS, false, 'PLAY', SYNTH_CHAIN_INDEX]);
    midi(0xB0, SHIFT, 127); tap(CLICK); midi(0xB0, SHIFT, 0); advance(1);
    eq('Shift + click loads a file', appState.currentView, VIEW_FILE_BROWSE);
    tap(BACK); advance(1);
    eq('and Back is on the page again', open(), [VIEW_KNOBS, false, 'PLAY', SYNTH_CHAIN_INDEX]);

    midi(0x90, 16, 127); advance(1);
    turn(JOG, 1); advance(1);
    eq('a held step skips the page without locks', open()[2], 'SHAPE');
    turn(JOG, -1); advance(1);
    eq('and back', open()[2], 'PLAY');
    midi(0x80, 16, 0); advance(1);

    turn(JOG, 1); tap(BACK); advance(60);
    eq('Back: the chain, with the page left there', open(), [VIEW_CHAIN, false, 'SETUP', SYNTH_CHAIN_INDEX]);
    turn(JOG, 1); advance(1);
    eq('where the jog goes to the next place at once', place().slice(0, 2), [true, CHAIN_SLOTS[SYNTH_CHAIN_INDEX + 1].label]);
    turn(JOG, -1); advance(60);

    status(clips('00.-.-.0'));
    eq('an empty clip has nothing to open', [place()[2], buildChainRowVM().hints], ['EMPTY CLIP', [['CLICK', 'LOAD FILE']]]);
    tap(CLICK); advance(1);
    eq('its click loads a file', appState.currentView, VIEW_FILE_BROWSE);
    tap(BACK); advance(1);

    status(clips('01.-.-.0')); tap(CLICK); advance(1);
    const opened = appState.currentView;
    midi(0xB0, SHIFT, 127); tap(43); midi(0xB0, SHIFT, 0); advance(3);
    turn(JOG, -9); tap(CLICK); turn(JOG, -1); tap(CLICK); advance(3); tap(BACK); advance(3);
    eq('another type closes the pages: there is no synth yet', [opened, trackType(0) !== 'audio', appState.currentView], [VIEW_KNOBS, true, VIEW_CHAIN]);
    eq('the hints fit', [audioHints(0, false), [['SHIFT+CLICK', 'LOAD'], ['CLICK', 'OPEN']], [['SHIFT+CLICK', 'LOAD FILE']]].every((h) => hintsWidth(h) <= 128), true);
    setTrackType(0, 'midi');
}

log(failures ? `\n\x1b[31m\x1b[1m${failures} SCREEN CHECK(S) FAILED\x1b[0m` : '\n\x1b[32m\x1b[1mALL SCREEN CHECKS PASSED\x1b[0m');
process.exit(failures ? 1 : 0);
