#!/usr/bin/env node
/* browser-test/lists.mjs — one set of rules, held to every list and page.
 *
 * The real router, tick and screen, against the mock engine. Every list moves,
 * jumps, asks and closes the same way (seq/list-input.ts), and draws in one
 * frame of its own (renderer/list-view.ts); the button that opened a page
 * closes it; the click means the same on every module page. Run from movy root. */

import { installEnv } from './env.mjs';
import { installMockEngine } from './mock-engine.mjs';
import { MOCK_SYNTHS } from './mock-synth.mjs';

const env = installEnv();
const engine = installMockEngine();
const buttons = {};
globalThis.setLED = () => {};
globalThis.setButtonLED = (n, c) => { buttons[n] = c; };
let rects = [];
globalThis.fill_rect = (...r) => { rects.push(r); };
const log = console.log.bind(console);
console.log = (...a) => { if (!String(a[0]).startsWith('[movy]')) log(...a); };

/* Files the sounds are read from. */
const files = {};
const readFile = globalThis.host_read_file, writeFile = globalThis.host_write_file, readdir = globalThis.os.readdir;
const SOUNDS = (await import('../dist/esm/sound/sound-files.js')).SOUNDS_DIR;
globalThis.host_read_file = (p) => files[p] ?? readFile(p);
globalThis.host_write_file = (p, s) => { if (!p.startsWith(SOUNDS)) return writeFile(p, s); files[p] = s; return true; };
globalThis.os.readdir = (d) => (d === SOUNDS
    ? [[...new Set(Object.keys(files).map((p) => p.slice(SOUNDS.length + 1).split('/')[0]))], 0] : readdir?.(d) ?? [[], 2]);

await import('../dist/esm/app/globals.js');
const { appState, VIEW_CHAIN, VIEW_KNOBS, VIEW_BROWSE, VIEW_FILE_BROWSE, VIEW_SETS, VIEW_VERSIONS, VIEW_FLAGS, VIEW_CPU,
        VIEW_MIXER, VIEW_MAIN_PARAMS, VIEW_CLIP_PARAMS } = await import('../dist/esm/app/state.js');
const { SYNTH_CHAIN_INDEX, LAST_MASTER_INDEX } = await import('../dist/esm/chain/config.js');
const { seqState, resetSeqState } = await import('../dist/esm/seq/state.js');
const { resetSeqEngine } = await import('../dist/esm/seq/engine.js');
const { listOpened, listQuestion } = await import('../dist/esm/seq/list-input.js');
const { hintsWidth } = await import('../dist/esm/renderer/kit.js');
const { flagsPageState, resetFlagsPage } = await import('../dist/esm/seq/flags-page.js');
const { buildFlagsPageVM } = await import('../dist/esm/seq/flags-page-vm.js');
const { clickVolumeDb } = await import('../dist/esm/seq/click-volume.js');
const sets = await import('../dist/esm/seq/sets-page.js');
const { buildSetsPageVM } = await import('../dist/esm/seq/sets-page-vm.js');
const { libState, libRefresh } = await import('../dist/esm/seq/sets-lib.js');
const vers = await import('../dist/esm/seq/versions-page.js');
const { buildVersionsPageVM } = await import('../dist/esm/seq/versions-page-vm.js');
const menu = await import('../dist/esm/seq/track-menu.js');
const { freezeStatusField, resetFreeze } = await import('../dist/esm/seq/freeze.js');
const snd = await import('../dist/esm/sound/sound-menu.js');
const macros = await import('../dist/esm/macro/macros.js');
const ranges = await import('../dist/esm/macro/macro-ranges.js');
const { browserState } = await import('../dist/esm/browser/state.js');
const { buildBrowseVM, buildFileBrowseVM } = await import('../dist/esm/browser/browse-vm.js');
const { pageOwnerOf } = await import('../dist/esm/app/page-owner.js');

let failures = 0;
function eq(label, got, want) {
    const a = JSON.stringify(got), b = JSON.stringify(want);
    if (a === b) { log(`  \x1b[32m✓\x1b[0m ${label}`); return; }
    log(`  \x1b[31m✗\x1b[0m ${label}: expected ${b}, got ${a}`);
    failures++;
}

const SHIFT = 49, SESSION = 50, BACK = 51, CAPTURE = 52, DELETE = 119, JOG = 14, CLICK = 3, KNOB1 = 71, LEFT = 62, RIGHT = 63;
const midi = (...b) => globalThis.onMidiMessageInternal(b);
const cc = (n, on) => midi(0xB0, n, on ? 127 : 0);
const tap = (n) => { cc(n, 1); cc(n, 0); };
const turn = (n, d) => midi(0xB0, n, d < 0 ? 128 + d : d);
const step = (n) => { midi(0x90, 15 + n, 127); midi(0x80, 15 + n, 0); };
const advance = (n = 1) => { for (let i = 0; i < n; i++) globalThis.tick(); };
const N = 20;
const many = (f) => Array.from({ length: N }, (_, i) => f(i));

engine.reset();
env.setParams(MOCK_SYNTHS['303']);
engine.lib = { rev: 1, cur: 's0', made: '', err: '', sets: many((i) => ({ id: 's' + i, name: 'Set ' + i, clips: i })) };
globalThis.host_remove_dir = (d) => { for (const p of Object.keys(files)) if (p.startsWith(d + '/')) delete files[p]; return true; };
resetSeqState(); resetSeqEngine();
globalThis.init();
appState.trackModels[0][SYNTH_CHAIN_INDEX].reload();
advance(200);
engine.versions = many((i) => `${N - i} 3 ${Date.now() - i * 60000} auto 2 1 1`).join('\n');
many((i) => { files[`${SOUNDS}/S${i}/sound.json`] = JSON.stringify({ v: 1, name: 'S' + i, saved: 100 - i, synth: 'Wavetable', comp: [{ c: 'synth', m: '303' }] }); });
const info = (i) => ({ gi: i, key: 'k' + i, ioKey: 'k' + i, target: 'synth', value: 0, min: 0, max: 100, type: 'int', automatable: true });

/* `ask`: what makes it ask; `ran`: whether the answer did its work. */
const LISTS = [
    { name: 'Settings', count: 4, open: () => { resetFlagsPage(); cc(SHIFT, 1); step(2); cc(SHIFT, 0); },
      sel: () => flagsPageState.selected, vm: buildFlagsPageVM, up: () => appState.currentView === VIEW_FLAGS,
      ask: () => { turn(JOG, 9); tap(CLICK); }, sent: /^set lib migrate / },
    { name: 'Sets', count: N + 1, open: () => { libRefresh(); sets.openSetsPage('s0'); sets.setsPageState.selected = 0; },
      sel: () => sets.setsPageState.selected, vm: () => buildSetsPageVM(libState()?.rows ?? null, 's0', sets.setsPageState.selected),
      up: () => appState.currentView === VIEW_SETS, ask: () => { turn(JOG, 3); tap(DELETE); }, sent: /^set lib del s2$/ },
    { name: 'Backups', count: N, open: vers.openVersionsPage, sel: () => vers.versionsPageState.selected,
      vm: () => buildVersionsPageVM(Date.now(), vers.versionsPageState.selected), up: () => appState.currentView === VIEW_VERSIONS,
      ask: () => { turn(JOG, 2); tap(CLICK); }, sent: /^set restore / },
    { name: 'the track menu', count: 7, open: () => { menu.openTrackMenu(1); turn(JOG, -9); }, sel: menu.trackMenuRow,
      vm: menu.buildTrackMenuVM, up: menu.trackMenuActive,
      ask: () => { freezeStatusField('frz', '2'); seqState.playing = true; turn(JOG, 2); tap(CLICK); }, sent: /^unfrz/ },
    { name: 'sounds', count: N, open: () => { snd.openSoundList(1); turn(JOG, -N); }, sel: snd.soundListRow, vm: snd.buildSoundListVM,
      up: snd.soundListActive, ask: () => { turn(JOG, 1); tap(DELETE); }, sent: null },
    { name: 'macro ranges', count: 10, open: () => { macros.resetMacros(); for (let i = 0; i < 8; i++) macros.toggleMacroTarget(0, 0, info(i)); ranges.openMacroList(0); },
      sel: () => ranges.buildMacroListVM().selected, vm: ranges.buildMacroListVM, up: ranges.macroListActive },
    { name: 'modules', count: N, sel: () => browserState.browseIndex, vm: () => buildBrowseVM(null), up: () => appState.currentView === VIEW_BROWSE,
      open: () => { listOpened(); Object.assign(browserState, { modules: many((i) => ({ id: 'm' + i, name: 'M' + i })), browseIndex: 0, componentKey: 'synth' });
          appState.browseOrigin = VIEW_CHAIN; appState.currentView = VIEW_BROWSE; } },
    { name: 'files', count: N, sel: () => appState.fileBrowserState.selectedIndex, vm: () => buildFileBrowseVM(appState.fileBrowserState),
      up: () => appState.currentView === VIEW_FILE_BROWSE,
      open: () => { listOpened(); appState.fileBrowserState = { paramSlot: 0, componentKey: 'synth', paramKey: 'x', gi: 0, root: '/', filter: ['.wav'],
          currentDir: '/s', items: many((i) => ({ name: i + '.wav', path: '/s/' + i + '.wav', isDir: false })), selectedIndex: 0 };
          appState.browseOrigin = VIEW_CHAIN; appState.currentView = VIEW_FILE_BROWSE; } },
];

const sent = [];
const set = globalThis.host_module_set_param;
globalThis.host_module_set_param = (k, v) => { sent.push(k + ' ' + v); return set(k, v); };

for (const L of LISTS) {
    log(`\nlists: ${L.name}`);
    const last = L.count - 1, at = (n) => Math.min(last, n);
    appState.currentView = VIEW_CHAIN;
    /* Shift still down from the gesture that opened it is not meant for it. */
    cc(SHIFT, 1); L.open(); turn(JOG, 1);
    eq('a turn moves one row, Shift from before or not', L.sel(), 1);
    cc(SHIFT, 0);
    turn(JOG, 3);
    eq('a fast turn moves as far as it was turned', L.sel(), at(4));
    cc(SHIFT, 1); turn(JOG, -1); cc(SHIFT, 0);
    eq('Shift jumps, and the top holds', L.sel(), 0);
    cc(SHIFT, 1); turn(JOG, 1); cc(SHIFT, 0);
    eq('eight rows down', L.sel(), at(8));
    turn(JOG, 63);
    eq('the end holds', L.sel(), last);
    eq('one row of hints that fits', hintsWidth(L.vm().hints) <= 128, true);
    /* Its own frame, and nothing over it on the ticks after. */
    appState.dirty = true; rects = []; advance();
    eq('it draws', rects.length > 20, true);
    rects = []; advance(8);
    eq('and nothing sweeps its bottom rows', rects.filter(([, y, w]) => w >= 128 && y >= 58).length, 0);

    if (L.ask) {
        const again = () => { cc(BACK, 1); cc(BACK, 0); L.open(); L.ask(); };
        again();
        const sel = L.sel(), q = L.vm().ask;
        eq('it asks, and the hint is the verb', !!q && hintsWidth([['CLICK', q.verb], ['BACK', 'CANCEL']]) <= 128, true);
        turn(KNOB1, 5); tap(CAPTURE);
        eq('the knob and the other buttons wait', !!listQuestion(), true);
        turn(JOG, 1);
        eq('a turn is no, and does not move', [!!listQuestion(), L.sel(), L.up()], [false, sel, true]);
        again(); tap(BACK);
        eq('Back is no, and the list stays', [!!listQuestion(), L.up()], [false, true]);
        sent.length = 0;
        const before = Object.keys(files).length;
        again();
        eq('nothing ran yet', L.sent ? sent.some((s) => L.sent.test(s)) : Object.keys(files).length !== before, false);
        tap(CLICK); advance(2);
        eq('a click is yes', [!!listQuestion(), L.sent ? sent.some((s) => L.sent.test(s)) : L.vm().rows.length],
            [false, L.sent ? true : N - 1]);
        seqState.playing = false; resetFreeze();
        advance(200);                          // a restore reloads the Set
        if (!L.up()) { appState.currentView = VIEW_CHAIN; L.open(); }
    }
    tap(BACK);
    eq('Back closes it', L.up(), false);
    menu.closeTrackMenu(); snd.closeSoundList(); ranges.resetMacroList();
}

log('\nlists: a value is changed by knob 1, or by click, turn, click');
{
    LISTS[0].open();
    const was = clickVolumeDb();
    turn(KNOB1, 2);
    eq('knob 1 in Settings', clickVolumeDb(), was + 2);
    tap(CLICK); turn(JOG, 3);
    eq('the jog, after a click', [clickVolumeDb(), flagsPageState.selected], [was + 5, 0]);
    tap(BACK);
    eq('Back puts it back and stays', [clickVolumeDb(), appState.currentView], [was + 2, VIEW_FLAGS]);
    tap(CLICK); turn(JOG, 1); tap(CLICK); turn(JOG, 1);
    eq('a second click keeps it', [clickVolumeDb(), flagsPageState.selected], [was + 3, 1]);
    tap(BACK);

    menu.openTrackMenu(1); turn(JOG, -9); turn(JOG, 1);
    const value = () => menu.buildTrackMenuVM().rows[1].value;
    turn(KNOB1, 20);
    eq('knob 1 in the track menu', value() !== 'OWN', true);
    turn(JOG, -1); turn(KNOB1, 20);
    eq('but a type is only shown, for the click to set', [menu.trackMenuPicking(), menu.buildTrackMenuVM().rows[0].value[0]], [true, '<']);
    tap(BACK); tap(BACK);
}

log('\npages: the press that opened a page closes it');
for (const [name, n, view] of [['Sets', 1, VIEW_SETS], ['Settings', 2, VIEW_FLAGS], ['Set Params', 5, VIEW_MAIN_PARAMS]]) {
    appState.currentView = VIEW_CHAIN;
    cc(SHIFT, 1); step(n);
    const open = appState.currentView === view;
    step(n); cc(SHIFT, 0);
    eq(name, [open, appState.currentView], [true, VIEW_CHAIN]);
}
{
    const steps = await import('../dist/esm/seq/constants.js');
    for (const [name, i, view] of [['Clip Params', steps.STEP_CLIP_PARAMS, VIEW_CLIP_PARAMS], ['mixer', steps.STEP_MIXER, VIEW_MIXER], ['CPU', steps.STEP_CPU, VIEW_CPU]]) {
        appState.currentView = VIEW_CHAIN;
        cc(SHIFT, 1); step(i + 1);
        const open = appState.currentView === view;
        step(i + 1); cc(SHIFT, 0);
        eq(name, [open, appState.currentView], [true, VIEW_CHAIN]);
    }
}

log('\nsession: ◀ ▶ go through the master chain, and are lit where they lead somewhere');
{
    const lit = () => { advance(8); return [LEFT, RIGHT].map((b) => (buttons[b] ?? 0) !== 0); };
    tap(SESSION);
    appState.masterDetail = false; appState.masterChainIndex = 0;
    eq('at the first place', lit(), [false, true]);
    tap(RIGHT);
    eq('▶ is the next one', [appState.masterChainIndex, ...lit()], [1, true, true]);
    for (let i = 0; i < 20; i++) tap(RIGHT);
    eq('it stops at the last', [appState.masterChainIndex, ...lit()], [LAST_MASTER_INDEX, true, false]);
    tap(LEFT);
    eq('◀ goes back', appState.masterChainIndex, LAST_MASTER_INDEX - 1);
    appState.masterDetail = true;
    const page = () => pageOwnerOf(appState.masterFxModels[appState.masterChainIndex]);
    const count = page().pageCount;
    for (let i = 0; i < 20; i++) tap(RIGHT);
    eq('inside a place they turn its pages', [appState.masterChainIndex, page().pageIndex, lit()[1]], [LAST_MASTER_INDEX - 1, count - 1, false]);
    appState.masterDetail = false;
    cc(SHIFT, 1); step(2); cc(SHIFT, 0);
    const at = appState.masterChainIndex;
    tap(LEFT);
    eq('dark and still while a page is up', [appState.masterChainIndex, ...lit()], [at, false, false]);
    tap(BACK); tap(SESSION);
}

log(failures ? `\n\x1b[31m\x1b[1m${failures} LIST CHECK(S) FAILED\x1b[0m` : '\n\x1b[32m\x1b[1mALL LIST CHECKS PASSED\x1b[0m');
process.exit(failures ? 1 : 0);
