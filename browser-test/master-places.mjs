#!/usr/bin/env node
/* browser-test/master-places.mjs — the MACRO page's map mode and the PUNCH
 * page, on the real router and tick against the mock engine: what is pressed,
 * what the engine is told, what the pads show. Run from movy root. */

import { readFileSync } from 'node:fs';
import { installEnv } from './env.mjs';
import { installMockEngine } from './mock-engine.mjs';
import { MOCK_SYNTHS } from './mock-synth.mjs';

const env = installEnv();
const engine = installMockEngine();
const lights = new Map();
globalThis.setLED = (n, c) => lights.set(n, c);
globalThis.setButtonLED = (n, c) => lights.set('b' + n, c);
const log = console.log.bind(console);
console.log = (...a) => { if (!String(a[0]).startsWith('[movy]')) log(...a); };

await import('../dist/esm/app/globals.js');
const { appState, VIEW_CHAIN, VIEW_KNOBS } = await import('../dist/esm/app/state.js');
const { SYNTH_CHAIN_INDEX, MASTER_MACRO_INDEX, MASTER_PUNCH_INDEX, MASTER_FX_SLOTS } = await import('../dist/esm/chain/config.js');
const { seqState, resetSeqState } = await import('../dist/esm/seq/state.js');
const { resetSeqEngine } = await import('../dist/esm/seq/engine.js');
const mac = await import('../dist/esm/macro/macros.js');
const tgt = await import('../dist/esm/macro/macro-target.js');
const map = await import('../dist/esm/macro/map-mode.js');
const rng = await import('../dist/esm/macro/macro-ranges.js');
const pu = await import('../dist/esm/punch/punch-state.js');
const { punchPad } = await import('../dist/esm/punch/punch-pads.js');
const { punchPadLed } = await import('../dist/esm/punch/punch-leds.js');
const { buildPunchVM } = await import('../dist/esm/punch/punch-contract.js');
const { buildChainRowVM, forgetChainRow } = await import('../dist/esm/app/chain-row-vm.js');
const { leaveModalActive } = await import('../dist/esm/app/leave-modal.js');
const { undoOnce } = await import('../dist/esm/undo/apply.js');
const { soundingCount: heldNotes } = await import('../dist/esm/keyboard/held-notes.js');
const ui = await import('../dist/esm/seq/ui-state.js');

let failures = 0;
function eq(label, got, want) {
    const a = JSON.stringify(got), b = JSON.stringify(want);
    if (a === b) { log(`  \x1b[32m✓\x1b[0m ${label}`); return; }
    log(`  \x1b[31m✗\x1b[0m ${label}: expected ${b}, got ${a}`);
    failures++;
}

const SHIFT = 49, SESSION = 50, BACK = 51, CLICK = 3, KNOB1 = 71, STEP = 16;
let now = Date.now();
Date.now = () => now;
const midi = (...b) => globalThis.onMidiMessageInternal(b);
const cc = (n, on) => midi(0xB0, n, on ? 127 : 0);
const tap = (n) => { cc(n, 1); cc(n, 0); };
const turn = (n, d) => midi(0xB0, n, d < 0 ? 128 + d : d);
const touch = (n, on) => midi(0x90, n, on ? 127 : 0);
const advance = (n = 1) => { for (let i = 0; i < n; i++) { now += 23; globalThis.tick(); } };
const shiftStep = (n) => { cc(SHIFT, 1); midi(0x90, STEP + n - 1, 127); midi(0x80, STEP + n - 1, 0); cc(SHIFT, 0); advance(2); };
const pad = (n, on, p) => { midi(on ? 0x90 : 0x80, n, on ? 100 : 0); if (on && p !== undefined) midi(0xA0, n, p); };
/* Everything the engine is told, in order. */
const sent = [];
const set = globalThis.host_module_set_param;
globalThis.host_module_set_param = (k, v) => { sent.push(k + ' ' + v); return set(k, v); };
const told = (re) => { const r = sent.filter((s) => re.test(s)); sent.length = 0; return r; };

engine.reset();
env.setParams(MOCK_SYNTHS.test8);
resetSeqState(); resetSeqEngine();
globalThis.init();
appState.trackModels[0][SYNTH_CHAIN_INDEX].reload();
advance(200);

log('\nmaster places: Shift + Step 8 and 11');
{
    eq('starts on the track', [seqState.sessionMode, appState.currentView], [false, VIEW_CHAIN]);
    shiftStep(8);
    eq('the macros', [seqState.sessionMode, appState.masterDetail, appState.masterChainIndex], [true, true, MASTER_MACRO_INDEX]);
    shiftStep(11);
    eq('PUNCH', [appState.masterDetail, appState.masterChainIndex], [true, MASTER_PUNCH_INDEX]);
    shiftStep(11);
    eq('again: back to the macros', [appState.masterDetail, appState.masterChainIndex], [true, MASTER_MACRO_INDEX]);
    tap(BACK); advance(2);
    eq('Back: the row', [seqState.sessionMode, appState.masterDetail], [true, false]);
    tap(SESSION); advance(2);
    shiftStep(8); shiftStep(8);
    eq('from the track and back to it', [seqState.sessionMode, appState.currentView], [false, VIEW_CHAIN]);
}

log('\nmaster places: map mode');
{
    mac.resetMacros();
    shiftStep(8);
    touch(0, 1); tap(CLICK); touch(0, 0); advance(2);
    eq('an empty macro opens its list, on ADD KNOBS', [rng.macroListActive(), rng.buildMacroListVM().rows[0].name], [true, 'ADD KNOBS']);
    tap(CLICK); advance(2);
    eq('which goes to the track', [map.mapActive(), rng.macroListActive(), seqState.sessionMode], [true, false, false]);
    appState.trackChainIndex[0] = SYNTH_CHAIN_INDEX; appState.currentView = VIEW_KNOBS; advance(60);
    eq('and says so', map.buildMapBarVM('x').text, 'TURN A KNOB TO ADD IT');
    touch(0, 1); advance(40);
    touch(0, 0); advance(2);
    eq('touched, held and not turned: nothing', mac.macroTargets(0).length, 0);
    touch(0, 1); turn(KNOB1, 20); advance(2);
    const live = map.buildMapBarVM('x').text;
    touch(0, 0); advance(2);
    const x = mac.macroTargets(0)[0];
    eq('turned and let go: added', [mac.macroTargets(0).length, x?.t, x?.c, x?.lo < x?.hi], [1, 0, 'synth', true]);
    eq('the bar said the range while turning', live, map.buildMapBarVM('x').text.slice(2));
    told(/./);
    advance(20);
    eq('and the parameter goes to where the macro has it', told(new RegExp('synth:' + x.k)).map((s) => s.split(' ').pop()), [tgt.unitsValue(x, x.lo)]);
    const first = JSON.stringify(x);
    touch(0, 1); turn(KNOB1, 40); advance(1); touch(0, 0); advance(20);
    eq('turned again: new ends', [mac.macroTargets(0).length, JSON.stringify(mac.macroTargets(0)[0]) !== first], [1, true]);
    undoOnce();
    eq('which undo takes back', JSON.stringify(mac.macroTargets(0)[0]), first);
    tap(BACK); advance(1);
    eq('Back leaves the page', [map.mapActive(), appState.currentView], [true, VIEW_CHAIN]);
    tap(BACK); advance(2);
    eq('and from the chain it is done', [map.mapActive(), leaveModalActive(), appState.masterChainIndex, appState.masterDetail], [false, false, MASTER_MACRO_INDEX, true]);
    map.mapStart(2); shiftStep(8);
    eq('so does Shift + Step 8', [map.mapActive(), appState.masterChainIndex, appState.masterDetail], [false, MASTER_MACRO_INDEX, true]);
    map.mapStart(2); shiftStep(11);
    eq('and Shift + Step 11, on PUNCH', [map.mapActive(), appState.masterChainIndex, appState.masterDetail], [false, MASTER_PUNCH_INDEX, true]);
    tap(BACK); tap(SESSION); advance(2);
    map.mapStart(2);
    ui.applyUiState('{}');
    eq('another Set ends it', map.mapActive(), false);
}

/* Something in the sends and master slots 1 and 2. */
const real = appState.masterFxModels.slice();
const has = (key, name) => {
    const i = MASTER_FX_SLOTS.findIndex((s) => s.componentKey === key);
    appState.masterFxModels[i] = { ...real[i], getModuleId: () => name, getModuleName: () => name };
};

log('\nmaster places: the PUNCH pads');
{
    advance(2); told(/./);
    has('snd0', 'verb'); has('mfx:fx1', 'eq');
    seqState.sessionMode = false; advance(1);
    pad(94, 1); pad(94, 0);
    advance(2);
    eq('shut, the pads are nobody\'s here', told(/^pun/), []);
    pad(94, 1); advance(1);
    shiftStep(11);
    eq('open, the engine is told once', told(/^pun/), ['punch 1']);
    eq('a note held till then', heldNotes(), 1);
    pad(94, 0);
    eq('ends with its pad', heldNotes(), 0);
    pad(94, 1, 70); advance(1);
    eq('held: on, by name', buildPunchVM().on, [{ name: 'REPEAT 1/16', level: 0.5, kept: false }]);
    eq('white while held', punchPadLed(26).base, 120);
    eq('and no clip is launched', told(/launch/), []);
    pad(94, 0); advance(1);
    eq('let go: off', buildPunchVM().on, []);

    cc(SHIFT, 1); pad(84, 1, 120); pad(84, 0); cc(SHIFT, 0); advance(1);
    eq('Shift keeps it on', [told(/^pun/), buildPunchVM().on], [['punlatch 84'], [{ name: 'LOW PASS', level: 1, kept: true }]]);
    pad(85, 1); pad(86, 1); pad(87, 1); advance(1);
    eq('three effects at once', [buildPunchVM().on.map((o) => o.name), pu.punchOnText()], [['LOW PASS', 'HIGH PASS', 'BAND PASS'], '3 ON']);
    pad(76, 1); eq('a throw is not one of them', pu.punchHeld(8), true); pad(76, 0);
    pad(85, 0); pad(86, 0); pad(87, 0);
    pad(77, 1); eq('an empty send does nothing', [pu.punchHeld(9), punchPadLed(9).base], [false, 0]); pad(77, 0);

    tap(BACK); advance(2);
    forgetChainRow();
    eq('left, the kept one stays on, and the row says so', [told(/^pun/), buildChainRowVM().places[MASTER_PUNCH_INDEX].name], [['punch 0'], '1 ON']);
    shiftStep(11); told(/./);
    pad(84, 1); pad(84, 0); advance(1);
    eq('pressed again and let go: off', [buildPunchVM().on, told(/^punl/)], [[], []]);
    cc(SHIFT, 1); pad(84, 1); pad(84, 0); pad(83, 1); pad(83, 0); cc(SHIFT, 0); advance(1);
    eq('Shift + DRY ends them all', [buildPunchVM().on, told(/^pun/)], [[], ['punlatch 84', 'punoff 1']]);
}

log('\nmaster places: master effects and macros on the pads');
{
    env.params['mfx:fx1:bypassed'] = '0'; advance(20); told(/./);
    pad(79, 1); advance(1);
    eq('a master effect goes off while held', told(/bypassed/), ['mfx:fx1:bypassed 1']);
    pad(79, 0); advance(1);
    eq('and back on', told(/bypassed/), ['mfx:fx1:bypassed 0']);
    cc(SHIFT, 1); pad(79, 1); pad(79, 0); cc(SHIFT, 0); advance(1);
    eq('with Shift it stays off', told(/bypassed/), ['mfx:fx1:bypassed 1']);

    mac.resetMacros();
    pad(68, 1); eq('a macro without knobs does nothing', pu.punchHeld(0), false); pad(68, 0);
    mac.toggleMacroTarget(0, 0, { gi: 0, key: 'cutoff', ioKey: 'cutoff', target: 'synth', value: 0, min: 0, max: 127, type: 'int', automatable: true });
    mac.setMacroValue(0, 27); advance(2);
    pad(68, 1); eq('pressing it changes nothing yet', mac.macroValue(0), 27);
    midi(0xA0, 68, 70); eq('pressure moves it up', mac.macroValue(0), 77);
    midi(0xA0, 68, 127); eq('to the top', mac.macroValue(0), 127);
    midi(0xA0, 68, 0); pad(68, 0); eq('let go: where it was', mac.macroValue(0), 27);
    cc(SHIFT, 1); pad(68, 1, 70); midi(0xA0, 68, 0); pad(68, 0); cc(SHIFT, 0);
    eq('with Shift it stays where it was pressed to', mac.macroValue(0), 77);
    pad(68, 1, 127); shiftStep(11);
    eq('leaving lets go of what is held', [mac.macroValue(0), pu.punchHeld(0)], [77, false]);
    pad(68, 0);
    shiftStep(11); advance(60);
    touch(0, 1); turn(KNOB1, 5); touch(0, 0); advance(20);
    eq('the knobs are the macros', [mac.macroValue(0) > 77, pu.punchOpen()], [true, true]);
}

log('\nmaster places: another Set is a clean start');
{
    mac.toggleMacroTarget(0, 0, { gi: 0, key: 'cutoff', ioKey: 'cutoff', target: 'synth', value: 0, min: 0, max: 127, type: 'int', automatable: true });
    mac.setMacroValue(0, 3);
    ui.applyUiState(JSON.stringify({ macros: [{ v: 9, cc: 20, targets: [{ t: 0, c: 'synth', k: 'cutoff', n: 'CUTOFF', min: 0, max: 127, type: 'int' }] }] }));
    told(/./); advance(2);
    eq('a macro moved just before writes nothing into it', [mac.macroTargets(0).length, told(/cutoff/)], [1, []]);
    cc(SHIFT, 1); pad(84, 1); pad(84, 0); cc(SHIFT, 0); advance(1); told(/./);
    ui.resetUiState(); advance(1);
    eq('everything off, the page still open', [told(/^pun/), pu.punchLatchCount()], [['punch 0', 'punoff 1', 'punch 1'], 0]);
}

log('\nmaster places: the pads the engine plays are the pads shown');
{
    const rs = readFileSync(new URL('../engine/crates/movy-dsp/src/punch/mod.rs', import.meta.url), 'utf8');
    const num = (name) => Number(rs.match(new RegExp(name + ': \\w+ = (\\d+)'))[1]);
    eq('three at once', pu.PUNCH_MAX, num('MAX_ON'));
    eq('throws', [punchPad(num('THROW_PAD')).kind, punchPad(num('THROW_PAD') - 1).kind], ['throw', 'macro']);
    eq('DRY', punchPad(num('DRY_PAD')).kind, 'dry');
    eq('effects: the top row first', [punchPad(24), punchPad(16), punchPad(23)], [{ kind: 'fx', n: 0 }, { kind: 'fx', n: 8 }, { kind: 'fx', n: 15 }]);
}


log(failures ? `\n\x1b[31m\x1b[1m${failures} MASTER-PLACE CHECK(S) FAILED\x1b[0m` : '\n\x1b[32m\x1b[1mALL MASTER-PLACE CHECKS PASSED\x1b[0m');
process.exit(failures ? 1 : 0);
