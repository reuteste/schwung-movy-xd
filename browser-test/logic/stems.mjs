/* browser-test/logic/stems.mjs — Record stems' UI half (src/seq/stems.ts,
 * stems-arm.ts, stems-gesture.ts): the status fields and their toasts, the
 * arm payload and the take's folder name, the two doors (Shift + Step 13 and
 * the Set page's STEMS / MASTER cells). The engine half is movy-dsp's cargo
 * tests (stem_ring, stem_tap, stem_writer, stem_golden_tests).
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, ok, _log } from './harness.mjs';

export async function run() {
    const st = await import('../../dist/esm/seq/stems.js');
    const arm = await import('../../dist/esm/seq/stems-arm.js');
    const gesture = await import('../../dist/esm/seq/stems-gesture.js');
    const { seqToastText } = await import('../../dist/esm/seq/render.js');
    const { shiftStepFunction } = await import('../../dist/esm/seq/step-shortcuts.js');
    const { STEP_STEMS } = await import('../../dist/esm/seq/constants.js');
    const { seqState } = await import('../../dist/esm/seq/state.js');
    const modal = await import('../../dist/esm/seq/stems-modal.js');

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
    eq('off', st.stemsLabel(), 'OFF');
    ok('an old event says nothing', seqToastText() !== 'STEMS SAVED: 3 TRACKS');
    st.stemsStatusField('stm', 'a:0:0');
    st.stemsStatusField('stm', 'w:0:0');
    eq('armed: the engine took it', seqToastText(), 'STEMS ARMED: PLAY TO RECORD');
    eq('ARMED', st.stemsLabel(), 'ARMED');
    st.stemsStatusField('stm', 'r:75:0');
    eq('the downbeat started it', seqToastText(), 'RECORDING STEMS');
    eq('the cell shows the take time', st.stemsLabel(), 'REC 1:15');
    st.stemsStatusField('stm', 'r:76:2');
    eq('lost blocks are said while it runs', seqToastText(), 'STEMS: 2 BLOCKS LOST');
    st.stemsStatusField('stm', 'c:80:2');
    eq('saving', st.stemsLabel(), 'SAVING');
    st.stemsStatusField('stm', '-:0:2');
    st.stemsStatusField('stme', '5:done:3:2');
    eq('the end says how many and what was lost', seqToastText(), 'STEMS SAVED: 3, 2 BLOCKS LOST');
    st.stemsStatusField('stme', '6:space:0:0');
    eq('a refused arm says why', seqToastText(), 'STEMS: NOT ENOUGH SPACE');
    st.stemsStatusField('stme', '7:full:9:0');
    eq('the disk floor stops a take', seqToastText(), 'DISK FULL: 9 STEMS SAVED');
    st.stemsStatusField('stme', '8:done:1:0');
    eq('singular', seqToastText(), 'STEMS SAVED: 1 TRACK');

    _log('\nstems: Shift + Step 13, stopped, exports the active clips');
    st.resetStemsForTest();
    st.stemsStatusField('stme', '18:-:0:0');   // the boot's old event
    seqState.playing = false;
    writes.length = 0;
    shiftStepFunction(STEP_STEMS);
    eq('stopped: an export, not an arm', writes.map(w => w[0]).join(' '), 'stemsx');
    eq('with the same payload as an arm', writes[0][1].split('\t').length, 3 + 19 * 2);
    ok('the export modal is up at once', modal.stemsModalActive());
    eq('at 0 %', JSON.stringify(st.stemsExportView()), '{"pct":0,"secs":0,"saving":false}');
    st.stemsStatusField('stm', 'a:0:0:0');
    st.stemsStatusField('stm', 'w:0:0:0');
    ok('no ARMED toast for an export', seqToastText() !== 'STEMS ARMED: PLAY TO RECORD');
    st.stemsStatusField('stm', 'r:1:0:7');
    eq('the cell shows it', st.stemsLabel(), 'EXPORT 0%');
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
    eq('saving', st.stemsLabel(), 'SAVING');
    ok('the modal stays while saving', st.stemsExportView()?.saving === true);
    st.stemsStatusField('stm', '-:0:0:-');
    st.stemsStatusField('stme', '19:done:4:0');
    ok('over', !st.stemsExporting() && !modal.stemsModalActive());
    eq('the notification', seqToastText(), 'STEMS SAVED: 4 TRACKS');
    ok('input is normal again', !modal.stemsModalInput([0x90, 70, 100]));
    shiftStepFunction(STEP_STEMS);
    ok('a refused export', modal.stemsModalActive());
    st.stemsStatusField('stme', '20:noclip:0:0');
    st.stemsStatusField('stme', '21:noclip:0:0');
    eq('no clip selected anywhere', seqToastText(), 'STEMS: NO CLIP TO EXPORT');
    ok('closes the modal', !modal.stemsModalActive());
    st.stemsStatusField('stme', '22:playing:0:0');
    eq('a stale export asked while playing', seqToastText(), 'STEMS: STOP FIRST');

    _log('\nstems: Shift + Step 13, playing, arms a take and stops it');
    st.resetStemsForTest();
    seqState.playing = true;
    writes.length = 0;
    shiftStepFunction(STEP_STEMS);
    eq('one arm write', writes.length, 1);
    eq('it is `stems`', writes[0][0], 'stems');
    const fields = writes[0][1].split('\t');
    eq('master on by default', fields[0], '1');
    ok('into the exports folder', fields[1].startsWith('/data/UserData/movy-xd/exports/'));
    eq('16 tracks and 3 returns, a name and a colour each', fields.length, 3 + 19 * 2);
    eq('unanswered, it already reads as armed', st.stemsPhase(), 'arming');
    shiftStepFunction(STEP_STEMS);
    eq('a second press cancels', writes.map(w => w[0]).join(' '), 'stems unstems');
    eq('cancelled', st.stemsPhase(), 'off');
    st.stemsStatusField('stm', 'r:3:0');
    writes.length = 0;
    shiftStepFunction(STEP_STEMS);
    eq('recording: the press stops it', writes.map(w => w[0]).join(' '), 'unstems');
    st.stemsStatusField('stm', 'c:3:0');
    writes.length = 0;
    shiftStepFunction(STEP_STEMS);
    eq('saving: no arm until the files are closed', writes.length, 0);
    eq('and it says so', seqToastText(), 'STEMS: STILL SAVING');
    seqState.playing = false;

    _log('\nstems: the Set page cells');
    st.resetStemsForTest();
    seqState.playing = true;
    const { setParamsSource } = await import('../../dist/esm/seq/set-params-contract.js');
    const src = setParamsSource();
    const keys = JSON.stringify(src);
    ok('the source builds', typeof src === 'object' && keys !== undefined);
    writes.length = 0;
    gesture.setStemsArmed(true);
    eq('STEMS -> ARM arms', writes.map(w => w[0]).join(' '), 'stems');
    gesture.setStemsArmed(true);
    eq('arming twice sends nothing more', writes.length, 1);
    gesture.setStemsArmed(false);
    eq('STEMS -> OFF stops', writes.map(w => w[0]).join(' '), 'stems unstems');
    seqState.playing = false;
    st.resetStemsForTest();
    writes.length = 0;
    gesture.setStemsArmed(true);
    eq('stopped, STEMS -> ARM exports', writes.map(w => w[0]).join(' '), 'stemsx');
    st.resetStemsForTest();
    const { platform, setPlatformForTest } = await import('../../dist/esm/platform/index.js');
    const { PREFS_PATH } = await import('../../dist/esm/seq/prefs.js');
    const real = platform;
    const files = {};
    setPlatformForTest({ ...real, readFile: (f) => files[f] ?? null, writeFile: (f, c) => { files[f] = c; return true; } });
    try {
        st.resetStemsForTest();
        eq('MASTER is on until turned off', st.stemsMaster(), true);
        st.setStemsMaster(false);
        eq('MASTER off', st.stemsMaster(), false);
        eq('is a machine preference', JSON.parse(files[PREFS_PATH]).stemsMaster, false);
        st.resetStemsForTest();
        eq('and comes back from it', st.stemsMaster(), false);
    } finally {
        setPlatformForTest(real);
    }
    st.resetStemsForTest();
    globalThis.host_module_set_param = savedSet;
}
