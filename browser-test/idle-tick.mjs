#!/usr/bin/env node
/* browser-test/idle-tick.mjs — what a tick does while nothing changes, and that
 * a change is still seen.
 *
 * The real app loop against the mock engine. Everything skipped here is skipped
 * because it would come out the same, so each part has two halves: nothing is
 * drawn or sent at rest, and each kind of change reaches the screen, the lights
 * and the engine. Run from movy root. */

import { installEnv } from './env.mjs';
import { installMockEngine } from './mock-engine.mjs';
import { MOCK_SYNTHS } from './mock-synth.mjs';

const env = installEnv();
const engine = installMockEngine();
const led = {};
globalThis.setLED = (n, c) => { led[n] = c; };
globalThis.setButtonLED = () => {};
let rects = [];
globalThis.fill_rect = (...r) => { rects.push(r); };
const log = console.log.bind(console);
console.log = (...a) => { if (!String(a[0]).startsWith('[movy]')) log(...a); };

await import('../dist/esm/app/globals.js');
const { appState } = await import('../dist/esm/app/state.js');
const { SYNTH_CHAIN_INDEX } = await import('../dist/esm/chain/config.js');
const { seqState, resetSeqState } = await import('../dist/esm/seq/state.js');
const { resetSeqEngine } = await import('../dist/esm/seq/engine.js');
const { seqToast, seqToastActive } = await import('../dist/esm/seq/render.js');
const { ledsDue, ledsTouch, ledFrameReset, ledBudgetTake, cachedSetAnimLED, seqLedsInvalidate, PAINT_TICKS } =
    await import('../dist/esm/seq/led-cache.js');
const { keyboardState } = await import('../dist/esm/keyboard/state.js');
const { setTrackType } = await import('../dist/esm/track/track-type.js');
const { ANIM_PULSE, C_GREEN } = await import('../dist/esm/seq/colors.js');

let failures = 0;
function eq(label, got, want) {
    const a = JSON.stringify(got), b = JSON.stringify(want);
    if (a === b) { log(`  \x1b[32m✓\x1b[0m ${label}`); return; }
    log(`  \x1b[31m✗\x1b[0m ${label}: expected ${b}, got ${a}`);
    failures++;
}

const SHIFT = 49, SESSION = 50, OCT_UP = 55, STEP1 = 16;
const midi = (...b) => globalThis.onMidiMessageInternal(b);
const cc = (n, on) => midi(0xB0, n, on ? 127 : 0);
const tap = (n) => { cc(n, 1); cc(n, 0); };
const advance = (n = 1) => { for (let i = 0; i < n; i++) globalThis.tick(); };
/* Ticks that drew something, out of `n`. */
const drawn = (n, each = () => {}) => {
    let d = 0;
    for (let i = 0; i < n; i++) { each(i); rects = []; globalThis.tick(); if (rects.length) d++; }
    return d;
};
const stripCleared = () => rects.some(([x, y, w, h, v]) => x === 0 && y === 60 && w === 128 && h === 4 && v === 0);
/* The clock moves on: a toast or header still up ends. */
const passTime = (ms) => { const real = Date.now; Date.now = () => real() + ms; advance(2); Date.now = real; };

function reset(synth) {
    engine.reset();
    env.setParams(MOCK_SYNTHS[synth]);
    resetSeqState(); resetSeqEngine();
    globalThis.init();
    appState.trackModels[0][SYNTH_CHAIN_INDEX].reload();
    Object.assign(engine.status, { len: 16, lstart: 0, play: 0, pos: 0, occ: '80' + '0'.repeat(62) });
    advance(1200);          // the page's contract, its values and the toasts settle
    passTime(5000);
    advance(40);
}

log('\nidle: the loop strip');
for (const synth of ['303', 'mrdrums']) {
    reset(synth);
    eq(`${synth}, stopped: 200 ticks draw nothing`, drawn(200), 0);
    engine.status.play = 1;
    const n = drawn(384, (i) => { engine.status.pos = i; });
    eq(`${synth}, playing a bar: drawn as the playhead moves, not every tick`, n > 60 && n <= 130, true);
    engine.status.play = 0;
    rects = []; advance(8);
    eq('stopping takes the playhead away', stripCleared(), true);
}
reset('303');
seqToast('COVERED');
advance(4);
eq('a toast has the rows', seqToastActive(), true);
rects = [];
passTime(5000);
eq('and the strip is drawn again after it', stripCleared(), true);
engine.status.len = 32;
rects = []; advance(8);
eq('a longer clip redraws it', stripCleared(), true);

log('\nidle: when the lights are painted');
{
    reset('303');
    ledFrameReset(); ledsDue();
    const due = [];
    for (let i = 0; i < PAINT_TICKS * 2; i++) due.push(ledsDue());
    eq('untouched: one tick in PAINT_TICKS', due.filter(Boolean).length, 2);
    ledsDue(); ledsTouch();
    eq('touched: the next one', [ledsDue(), ledsDue()], [true, false]);
    while (ledBudgetTake()) { /* fill the frame */ }
    eq('no room left: the next one', ledsDue(), true);
    seqLedsInvalidate(); ledFrameReset(); ledsDue();
    globalThis.move_midi_internal_send = () => {};
    cachedSetAnimLED(68, 0, 5, ANIM_PULSE);
    eq('an animation owed after its base: the next one', ledsDue(), true);
    seqLedsInvalidate();
}

log('\nidle: a change still reaches the lights');
{
    reset('303');
    const P = 68 + 9;
    led[P] = -1; midi(0x90, P, 100); advance(1);
    eq('a pad pressed is green on the next tick', led[P], C_GREEN);
    midi(0x80, P, 0); advance(1);
    eq('and not once it is let go', led[P] !== C_GREEN, true);
    midi(0x90, P, 100); advance(1); ledsDue();
    for (let i = 0; i < PAINT_TICKS - 1; i++) midi(0xA0, P, 40 + i);
    eq('pressing it harder paints nothing', ledsDue(), false);
    midi(0x80, P, 0);
    const before = [...Array(32)].map((_, i) => led[68 + i]).join();
    keyboardState.rootPc = 5; advance(PAINT_TICKS);
    eq('another key repaints the pads', [...Array(32)].map((_, i) => led[68 + i]).join() !== before, true);
    keyboardState.rootPc = 0;
    engine.status.occ = 'c0' + '0'.repeat(62);
    led[STEP1 + 1] = -1; advance(PAINT_TICKS * 2 + 1);
    eq('a step the engine filled lights up', led[STEP1 + 1] !== -1, true);
}

log('\nidle: a change still reaches the engine');
{
    reset('303');
    const sent = [];
    const set = globalThis.host_module_set_param;
    globalThis.host_module_set_param = (k, v) => { if (/^(padmap|extmap|ainp)$/.test(k)) sent.push(k); return set(k, v); };
    const says = (label, change, want) => { sent.length = 0; change(); advance(2); eq(label, [...new Set(sent)].sort().join(), want); };
    says('at rest neither map is sent', () => advance(50), '');
    says('octave: the pads', () => tap(OCT_UP), 'padmap');
    says('key: the pads', () => { keyboardState.rootPc = 3; }, 'padmap');
    says('Session view takes the pads', () => tap(SESSION), 'padmap');
    says('and gives them back', () => tap(SESSION), 'padmap');
    says('TYPE DRUM: both', () => setTrackType(0, 'drum'), 'extmap,padmap');
    says('Shift on a drum track: the pads', () => cc(SHIFT, 1), 'padmap');
    says('let go: the pads', () => cc(SHIFT, 0), 'padmap');
    says('TYPE AUTO again: both', () => setTrackType(0, 'auto'), 'extmap,padmap');
    globalThis.host_module_set_param = set;
    keyboardState.rootPc = 0;
}

log('');
if (failures) { log(`\x1b[31m\x1b[1m${failures} IDLE CHECK(S) FAILED\x1b[0m`); process.exit(1); }
log('\x1b[32m\x1b[1mALL IDLE CHECKS PASSED\x1b[0m');
process.exit(0);
