/* browser-test/logic/stems.mjs — Record stems' UI half (src/seq/stems.ts,
 * stems-arm.ts, stems-gesture.ts): the status fields and their toasts, the
 * arm payload and the take's folder name, and the dialog of Shift + Step 13
 * (stems-menu.ts: MASTER on the jog, the click starts). The engine half is movy-dsp's cargo
 * tests (stem_ring, stem_tap, stem_writer, stem_golden_tests).
 *
 * Run by browser-test/logic.mjs.
 */

import { appState, eq, ok, _log } from './harness.mjs';

export async function run() {
    const st = await import('../../dist/esm/seq/stems.js');
    const arm = await import('../../dist/esm/seq/stems-arm.js');
    const { seqToastText } = await import('../../dist/esm/seq/render.js');
    const { shiftStepFunction } = await import('../../dist/esm/seq/step-shortcuts.js');
    const { STEP_STEMS } = await import('../../dist/esm/seq/constants.js');
    const { seqState } = await import('../../dist/esm/seq/state.js');
    const modal = await import('../../dist/esm/seq/stems-modal.js');
    const menu = await import('../../dist/esm/seq/stems-menu.js');
    const { closeLeaveModal, openPowerModal } = await import('../../dist/esm/app/leave-modal.js');
    const cc = (d1, d2) => menu.stemsMenuInput([0xB0, d1, d2], false);
    const click = () => cc(MoveMainButton, 127);
    /* Shift + Step 13, then the click: what the press alone used to do. */
    const start = () => { shiftStepFunction(STEP_STEMS); click(); };

    const savedSet = globalThis.host_module_set_param;
    const writes = [];
    globalThis.host_module_set_param = (k, v) => { writes.push([k, v]); return true; };

    _log('\nstems: the take folder and the payload');
    const d = new Date(2026, 11, 7, 9, 5);
    eq('yyyymmdd-hhmm, local time', arm.stemStamp(d), '20261207-0905');
    eq('the folder is exports/<set>-<stamp>', arm.stemTakeDir('My Set', d), '/data/UserData/movy-xd/exports/My Set-20261207-0905');
    eq('separators cannot leave the exports folder', arm.stemTakeDir('../a/b', d), '/data/UserData/movy-xd/exports/_a_b-20261207-0905');
    eq('an unnamed Set', arm.stemSafeName('   ', 'Set'), 'Set');
    const p = arm.stemsArmPayload(true, '/x/T-1', 'Set\tA', [{ name: 'Surge\tXT', color: '71' }, { name: '', color: '6' }]);
    eq('master, folder, set, then name/colour pairs; tabs never leak in', p.split('\t').join('|'), '1|/x/T-1|Set A|Surge XT|71||6');

    _log('\nstems: status fields');
    st.resetStemsForTest();
    st.stemsStatusField('stm', '-:0:0');
    st.stemsStatusField('stme', '4:done:3:0');      // first status after boot
    eq('off', st.stemsPhase(), 'off');
    ok('an old event says nothing', seqToastText() !== 'STEMS SAVED: 3 TRACKS');
    st.stemsStatusField('stm', 'a:0:0');
    st.stemsStatusField('stm', 'w:0:0');
    eq('armed: the engine took it', seqToastText(), 'STEMS ARMED: PLAY TO RECORD');
    eq('armed', st.stemsPhase(), 'armed');
    st.stemsStatusField('stm', 'r:75:0');
    eq('the downbeat started it', seqToastText(), 'RECORDING STEMS');
    eq('the take time', st.stemsTime(), '1:15');
    st.stemsStatusField('stm', 'r:76:2');
    eq('lost blocks are said while it runs', seqToastText(), 'STEMS: 2 BLOCKS LOST');
    st.stemsStatusField('stm', 'c:80:2');
    eq('saving', st.stemsPhase(), 'saving');
    st.stemsStatusField('stm', '-:0:2');
    st.stemsStatusField('stme', '5:done:3:2');
    eq('the end says how many and what was lost', seqToastText(), 'STEMS SAVED: 3, 2 BLOCKS LOST');
    st.stemsStatusField('stme', '6:space:0:0');
    eq('a refused arm says why', seqToastText(), 'STEMS: NOT ENOUGH SPACE');
    st.stemsStatusField('stme', '7:full:9:0');
    eq('the disk floor stops a take', seqToastText(), 'DISK FULL: 9 STEMS SAVED');
    st.stemsStatusField('stme', '8:done:1:0');
    eq('singular', seqToastText(), 'STEMS SAVED: 1 TRACK');

    _log('\nstems: Shift + Step 13 and a click, stopped, exports the active clips');
    st.resetStemsForTest();
    st.stemsStatusField('stme', '18:-:0:0');   // the boot's old event
    seqState.playing = false;
    writes.length = 0;
    start();
    eq('stopped: an export, not an arm', writes.map(w => w[0]).join(' '), 'stemsx');
    eq('with the same payload as an arm', writes[0][1].split('\t').length, 3 + 19 * 2);
    ok('the export modal is up at once', modal.stemsModalActive());
    eq('at 0 %', JSON.stringify(st.stemsExportView()), '{"pct":0,"secs":0,"saving":false}');
    st.stemsStatusField('stm', 'a:0:0:0');
    st.stemsStatusField('stm', 'w:0:0:0');
    ok('no ARMED toast for an export', seqToastText() !== 'STEMS ARMED: PLAY TO RECORD');
    st.stemsStatusField('stm', 'r:1:0:7');
    ok('an export, not a take', st.stemsExporting());
    st.stemsStatusField('stm', 'r:12:0:43');
    eq('the modal shows percent and time', JSON.stringify(st.stemsExportView()), '{"pct":40,"secs":12,"saving":false}');
    ok('an export', st.stemsExporting());
    writes.length = 0;
    ok('a pad press is swallowed', modal.stemsModalInput([0x90, 70, 100]));
    ok('Play is swallowed', modal.stemsModalInput([0xB0, 85, 127]));
    ok('a step press is swallowed', modal.stemsModalInput([0x90, 28, 127]));
    ok('releases pass', !modal.stemsModalInput([0x80, 70, 0]) && !modal.stemsModalInput([0xB0, 85, 0]));
    eq('nothing was sent', writes.length, 0);
    ok('Back is the modal\'s', modal.stemsModalInput([0xB0, MoveBack, 127]));
    eq('Back stops it', writes.map(w => w[0]).join(' '), 'unstems');
    eq('saying so', seqToastText(), 'EXPORT STOPPED');
    st.stemsStatusField('stm', 'c:12:0:100');
    eq('saving', st.stemsPhase(), 'saving');
    ok('the modal stays while saving', st.stemsExportView()?.saving === true);
    st.stemsStatusField('stm', '-:0:0:-');
    st.stemsStatusField('stme', '19:done:4:0');
    ok('over', !st.stemsExporting() && !modal.stemsModalActive());
    eq('the notification', seqToastText(), 'STEMS SAVED: 4 TRACKS');
    ok('input is normal again', !modal.stemsModalInput([0x90, 70, 100]));
    start();
    ok('a refused export', modal.stemsModalActive());
    st.stemsStatusField('stme', '20:noclip:0:0');
    st.stemsStatusField('stme', '21:noclip:0:0');
    eq('no clip selected anywhere', seqToastText(), 'STEMS: NO CLIP TO EXPORT');
    ok('closes the modal', !modal.stemsModalActive());
    st.stemsStatusField('stme', '22:playing:0:0');
    eq('a stale export asked while playing', seqToastText(), 'STEMS: STOP FIRST');

    _log('\nstems: a track never shown since the Set opened still has its name');
    {
        const { stemChannels } = await import('../../dist/esm/seq/stems-gesture.js');
        const { SYNTH_CHAIN_INDEX } = await import('../../dist/esm/chain/config.js');
        const models = appState.trackModels, bulk = globalThis.shadow_get_params, one = globalThis.host_module_get_param;
        const as = (n) => { const m = []; m[SYNTH_CHAIN_INDEX] = { getModuleName: () => n }; return m; };
        appState.trackModels = Array.from({ length: 16 }, (_, t) => as(t === 0 ? 'ESSAIM' : '\u2014'));
        const says = { 'ch11:synth:name': '9W9', 'ch12:synth_module': 'warploop' }, asked = [];
        const get = (k) => { asked.push(k); return says[k] ?? null; };
        globalThis.host_module_get_param = get;
        globalThis.shadow_get_params = () => null;   // no bulk answer: read one by one
        const names = stemChannels().map((c) => c.name);
        appState.trackModels = models; globalThis.shadow_get_params = bulk; globalThis.host_module_get_param = one;
        eq('the one on screen before keeps its own', names[0], 'ESSAIM');
        ok('and is not asked for again', !asked.some((k) => k.startsWith('ch0:')));
        eq('the engine names one never shown', names[11], '9W9');
        eq('a module without a name says its id', names[12], 'warploop');
        eq('an empty track has none, never a dash', names[13], '');
    }

    _log('\nstems: Shift + Step 13 and a click, playing, arms a take and stops it');
    st.resetStemsForTest();
    seqState.playing = true;
    writes.length = 0;
    start();
    eq('one arm write', writes.length, 1);
    eq('it is `stems`', writes[0][0], 'stems');
    const fields = writes[0][1].split('\t');
    eq('master on by default', fields[0], '1');
    ok('into the exports folder', fields[1].startsWith('/data/UserData/movy-xd/exports/'));
    eq('16 tracks and 3 returns, a name and a colour each', fields.length, 3 + 19 * 2);
    eq('unanswered, it already reads as armed', st.stemsPhase(), 'arming');
    start();
    eq('a second click cancels', writes.map(w => w[0]).join(' '), 'stems unstems');
    eq('cancelled', st.stemsPhase(), 'off');
    st.stemsStatusField('stm', 'r:3:0');
    writes.length = 0;
    start();
    eq('recording: the click stops it', writes.map(w => w[0]).join(' '), 'unstems');
    st.stemsStatusField('stm', 'c:3:0');
    writes.length = 0;
    start();
    eq('saving: no arm until the files are closed', writes.length, 0);
    eq('and the dialog says so', menu.stemsMenuView().title + ', ' + menu.stemsMenuView().note, 'SAVING STEMS, PLEASE WAIT');
    menu.closeStemsMenu();
    seqState.playing = false;

    _log('\nstems: real presses, through the router');
    const { onMidiMessageInternal } = await import('../../dist/esm/midi/router.js');
    const session = await import('../../dist/esm/seq/set-session.js');
    const phaseWas = session.sessionPhase();
    session.setPhase('ready');   // no press counts before a Set is open
    st.resetStemsForTest();
    seqState.playing = false;
    writes.length = 0;
    const midi = (...m) => onMidiMessageInternal(m);
    midi(0xB0, MoveShift, 127); midi(0x90, 28, 127); midi(0x80, 28, 0); midi(0xB0, MoveShift, 0);
    ok('Shift + Step 13 opens the dialog, and letting go keeps it', menu.stemsMenuActive());
    const chainAt = appState.trackChainIndex?.[0], viewAt = appState.currentView;
    midi(0xB0, MoveMainKnob, 1); midi(0xB0, MoveMainKnob, 1);
    ok('the jog is the dialog\'s, not the view\'s', appState.trackChainIndex?.[0] === chainAt && appState.currentView === viewAt);
    const sent = () => writes.map(w => w[0]).filter(k => k.startsWith('stems')).join(' ');
    eq('nothing exported yet', sent(), '');
    midi(0xB0, MoveMainButton, 127); midi(0xB0, MoveMainButton, 0);
    eq('the click exports', sent(), 'stemsx');
    ok('and hands over to the export\'s own screen', !menu.stemsMenuActive() && modal.stemsModalActive());
    session.setPhase(phaseWas);

    _log('\nstems: the dialog of Shift + Step 13');
    st.resetStemsForTest();
    menu.closeStemsMenu();
    seqState.playing = false;
    writes.length = 0;
    ok('closed, it takes nothing', !click() && !cc(MoveMainKnob, 1));
    shiftStepFunction(STEP_STEMS);
    ok('it opens', menu.stemsMenuActive());
    eq('and starts nothing by itself', writes.length, 0);
    eq('stopped: an export', JSON.stringify(menu.stemsMenuView()), '{"title":"EXPORT STEMS","master":true,"note":"","click":"EXPORT"}');
    seqState.playing = true;
    eq('playing: a recording', JSON.stringify(menu.stemsMenuView()), '{"title":"RECORD STEMS","master":true,"note":"","click":"RECORD"}');
    ok('Play and Shift work under it', !cc(85, 127) && !cc(MoveShift, 127) && menu.stemsMenuActive());
    ok('the knobs and their touches do nothing', cc(71, 5) && menu.stemsMenuInput([0x90, 0, 127], false) && menu.stemsMenuActive());
    ok('releases pass', !menu.stemsMenuInput([0x80, 28, 0], true) && !cc(MoveMainButton, 0) && menu.stemsMenuActive());
    ok('Back closes it', cc(MoveBack, 127) && !menu.stemsMenuActive());
    shiftStepFunction(STEP_STEMS);
    ok('so does Shift + Step 13', menu.stemsMenuInput([0x90, 28, 127], true) && !menu.stemsMenuActive());
    shiftStepFunction(STEP_STEMS);
    ok('a pad closes it and still plays', !menu.stemsMenuInput([0x90, 70, 100], false) && !menu.stemsMenuActive());
    shiftStepFunction(STEP_STEMS);
    openPowerModal();
    ok('the power dialog over it has the wheel', !click() && !cc(MoveMainKnob, 1));
    closeLeaveModal('test');
    eq('nothing was sent by any of it', writes.length, 0);
    click();
    eq('the click records', writes.map(w => w[0]).join(' '), 'stems');
    ok('and closes it', !menu.stemsMenuActive());
    st.stemsStatusField('stm', 'w:0:0');
    shiftStepFunction(STEP_STEMS);
    eq('armed', JSON.stringify(menu.stemsMenuView()), '{"title":"STEMS ARMED","master":null,"note":"STARTS ON THE NEXT BAR","click":"STOP"}');
    st.stemsStatusField('stm', 'r:75:0');
    eq('a running take: its time', JSON.stringify(menu.stemsMenuView()), '{"title":"RECORDING STEMS","master":null,"note":"1:15","click":"STOP"}');
    menu.stemsMenuTick();
    appState.dirty = false;
    menu.stemsMenuTick();
    ok('no repaint while nothing moves', !appState.dirty);
    st.stemsStatusField('stm', 'r:76:0');
    menu.stemsMenuTick();
    ok('a repaint for the next second', appState.dirty);
    st.stemsStatusField('stm', 'c:76:0');
    writes.length = 0;
    ok('saving: the click waits', click() && menu.stemsMenuActive() && writes.length === 0);
    menu.closeStemsMenu();
    seqState.playing = false;
    const { platform, setPlatformForTest } = await import('../../dist/esm/platform/index.js');
    const { PREFS_PATH } = await import('../../dist/esm/seq/prefs.js');
    const real = platform;
    const files = {};
    setPlatformForTest({ ...real, readFile: (f) => files[f] ?? null, writeFile: (f, c) => { files[f] = c; return true; } });
    try {
        st.resetStemsForTest();
        eq('MASTER is on until turned off', st.stemsMaster(), true);
        shiftStepFunction(STEP_STEMS);
        cc(MoveMainKnob, 127);
        eq('the jog to the left: MASTER off', st.stemsMaster(), false);
        cc(MoveMainKnob, 127); cc(MoveMainKnob, 120);
        eq('further left: still off', st.stemsMaster(), false);
        writes.length = 0;
        click();
        eq('the export leaves the master out', writes[0][0] + ' ' + writes[0][1].split('\t')[0], 'stemsx 0');
        eq('is a machine preference', JSON.parse(files[PREFS_PATH]).stemsMaster, false);
        st.resetStemsForTest();
        eq('and comes back from it', st.stemsMaster(), false);
        shiftStepFunction(STEP_STEMS);
        cc(MoveMainKnob, 1);
        eq('to the right: MASTER on', st.stemsMaster(), true);
        st.stemsStatusField('stm', 'r:3:0');
        cc(MoveMainKnob, 127);
        eq('not while a take runs', st.stemsMaster(), true);
        menu.closeStemsMenu();
    } finally {
        setPlatformForTest(real);
    }
    st.resetStemsForTest();
    globalThis.host_module_set_param = savedSet;
}
