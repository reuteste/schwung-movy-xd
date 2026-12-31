/* browser-test/logic/ext-track.mjs — EXT tracks, the UI's half: the list of
 * devices, what picking one puts on the track, PLAYS AS, the menu's rows, and
 * TYPE going with the synth through every way it can change.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockFs, uninstallMockFs, installMockEngine, uninstallMockEngine,
         resetSeqEngine, resetUndoState, resetUndoGroups, undoOnce, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: EXT tracks');

const tt = await import('../../dist/esm/track/track-type.js');
const ov = await import('../../dist/esm/model/drum-override.js');
const gf = await import('../../dist/esm/gear/gear-files.js');
const gl = await import('../../dist/esm/gear/gear-list.js');
const et = await import('../../dist/esm/gear/ext-track.js');
const menu = await import('../../dist/esm/seq/track-menu.js');
const li = await import('../../dist/esm/seq/list-input.js');
const rec = await import('../../dist/esm/sound/sound-record.js');
const snd = await import('../../dist/esm/sound/sound-menu.js');
const br = await import('../../dist/esm/browser/handler.js');
const { browserState } = await import('../../dist/esm/browser/state.js');
const { withoutLfosOn, lfoStateKeys } = await import('../../dist/esm/track/lfo-persist.js');
const { padsTaken } = await import('../../dist/esm/seq/pads-taken.js');
const { wrapWords } = await import('../../dist/esm/renderer/wrap.js');
const { HELP_LINES, HELP_W } = await import('../../dist/esm/renderer/list-view.js');
const { CHAIN_SLOTS } = await import('../../dist/esm/chain/config.js');
const { seqState } = await import('../../dist/esm/seq/state.js');

const MODS = '/data/UserData/schwung/modules', OWN = MODS + '/tools/movy-xd/movy-gear/gear';
const synth = (id, name) => ({ [`${MODS}/sound_generators/${id}/module.json`]: JSON.stringify({ id, name, component_type: 'sound_generator' }) });
const realOs = globalThis.os;
const fs = installMockFs({
    ...synth('wt', 'Wavetable'), ...synth('movy-gear', 'External Gear'),
    [OWN + '/Mono One.json']: '{"name":"Mono One","plays":"mono"}',
    [OWN + '/Box.json']: '{"name":"Box","plays":"drum"}',
    [gf.GEAR_DIR + '/Box.json']: '{"name":"My Box","plays":"keys"}',
    [gf.GEAR_DIR + '/Broken.json']: '{',
    [gf.GEAR_DIR + '/notes.txt']: 'x',
});
globalThis.os = { ...(realOs || {}), readdir: (dir) => {
    const kids = new Set();
    for (const p of Object.keys(fs.files)) if (p.startsWith(dir + '/')) kids.add(p.slice(dir.length + 1).split('/')[0]);
    return [[...kids], 0];
} };
const eng = installMockEngine();
const has = (t, m) => { eng.params[`ch${t}:synth_module`] = m; };
const click = () => li.listQuestionInput([0xB0, globalThis.MoveMainButton, 127]);
const asked = () => { const a = gl.buildGearListVM().ask; return a ? a.verb + ' ' + a.name : ''; };
const row = (name) => menu.buildTrackMenuVM().rows.find((r) => r.name === name)?.value;
const toRow = (name) => { menu.trackMenuJog(-20); menu.trackMenuJog(menu.buildTrackMenuVM().rows.findIndex((r) => r.name === name)); };
const fresh = () => { tt.resetTrackTypes(); resetUndoState(); resetUndoGroups(); eng.params = {}; seqState.chainPending = 0; rec.resetSound(); };

try {
_log('\nTest: the files');
{
    eq('one list of both folders, each device once', gf.listGear().join(), 'Box,Broken,Mono One');
    eq('the user\'s file of a name wins', gf.gearPlays('Box'), 'keys');
    eq('a file says how it is played', gf.gearPlays('Mono One'), 'mono');
    eq('one that cannot be read is keys', gf.gearPlays('Broken') + gf.gearPlays('gone'), 'keyskeys');
}

_log('\nTest: TYPE → EXT');
{
    fresh();
    menu.openTrackMenu(2);
    menu.trackMenuJog(-2); menu.trackMenuClick(''); menu.trackMenuJog(9);
    eq('EXT is the last TYPE', menu.buildTrackMenuVM().rows[0].value, '< EXT >');
    menu.trackMenuClick('');
    ok('it goes on to the devices', !menu.trackMenuActive() && gl.gearListActive());
    ok('the pads are the list\'s', padsTaken());
    gl.gearListMidi([0xB0, globalThis.MoveBack, 127]);
    eq('Back leaves the track as it was', `${gl.gearListActive()} ${tt.trackType(2)}`, 'false auto');

    gl.openGearList(2);
    gl.gearListJog(2);
    gl.gearListClick();
    eq('a click makes it EXT', `${tt.trackType(2)} ${tt.extPlays(2)}`, 'ext mono');
    eq('with the module', eng.params['ch2:synth:module'], 'movy-gear');
    eq('and the file it plays', eng.params['ch2:synth:state'], '{"file":"Mono One"}');
    eq('on that track', appState.activeTrack.index, 2);
    undoOnce();
    eq('one undo takes all of it back', `${tt.trackType(2)} ${tt.extPlays(2)} [${eng.params['ch2:synth:module']}]`, 'auto keys []');
}

_log('\nTest: a synth that would go is asked about');
{
    fresh();
    has(2, 'wt');
    gl.openGearList(2); gl.gearListClick();
    ok('it asks', /^UNLOAD /.test(asked()));
    eq('nothing has happened', tt.trackType(2), 'auto');
    gl.gearListJog(1);
    eq('the answer belongs to the row it was asked on', asked(), '');
    gl.gearListJog(-1); gl.gearListClick(); click();
    eq('yes', `${tt.trackType(2)} ${eng.params['ch2:synth:state']}`, 'ext {"file":"Box"}');
    has(2, 'movy-gear');
    gl.openGearList(2); gl.gearListClick();
    ok('one device for another is not', !gl.gearListActive());
}

_log('\nTest: LFOs of the synth that went');
{
    const keys = lfoStateKeys();
    const v = keys.map((k) => ({ 'lfo1:enabled': '1', 'lfo1:target': 'synth', 'lfo1:target_param': 'cutoff', 'lfo2:enabled': '1', 'lfo2:target': 'fx1' })[k] ?? 'x');
    const o = Object.fromEntries(withoutLfosOn('synth', v).map((x, i) => [keys[i], x]));
    eq('the one on it lets go', `${o['lfo1:enabled']}[${o['lfo1:target']}${o['lfo1:target_param']}]`, '0[]');
    eq('the other stays', `${o['lfo2:enabled']} ${o['lfo2:target']}`, '1 fx1');
    eq('its shape stays', o['lfo1:shape'], 'x');
}

_log('\nTest: PLAYS AS');
{
    fresh();
    tt.installTrackTypeResolver(() => null);
    tt.setTrackType(1, 'ext');
    eq('keys: no kit', ov.drumOverrideFor(1)?.cfg, null);
    tt.setExtPlays(1, 'drum');
    eq('drum: the plain kit', ov.drumOverrideFor(1)?.cfg, tt.PLAIN_KIT);
    ok('not mono', !tt.trackIsMono(1));
    tt.setExtPlays(1, 'mono');
    ok('mono', tt.trackIsMono(1));
    tt.setNoteTo(4, 1);
    ok('and for a track that sends to it', tt.trackIsMono(4));
    const saved = JSON.parse(JSON.stringify(tt.trackTypeSnapshot()));
    tt.resetTrackTypes();
    tt.restoreTrackTypes(saved);
    eq('saved with the Set', `${tt.trackType(1)} ${tt.extPlays(1)}`, 'ext mono');
    tt.restoreTrackTypes({ types: ['mono'], plays: ['nonsense', 3] });
    eq('nonsense is keys', tt.extPlays(0) + tt.extPlays(1), 'keyskeys');
    tt.installTrackTypeResolver((t) => appState.trackModels[t]?.[2] ?? null);
}

_log('\nTest: the menu\'s rows');
{
    fresh();
    tt.setTrackType(3, 'ext');
    Object.assign(eng.params, { 'ch3:synth:name': 'Box', 'ch3:synth:gear_channel': '4', 'ch3:synth:gear_clock': '0', 'ch3:synth:gear_error': '' });
    has(3, 'movy-gear');
    menu.openTrackMenu(3);
    const rows = menu.buildTrackMenuVM().rows;
    eq('its own, above PADS and PRESSURE', rows.slice(5).map((r) => `${r.name}=${r.value}`).join(' '),
       'DEVICE=Box PLAYS AS=KEYS CHANNEL=4 CLOCK=OFF RESEND=> PADS=KEYS 4TH PRESSURE=POLY');
    eq('nothing to freeze', row('FREEZE'), '-');
    menu.trackMenuClick('Box');
    ok('a freeze click does nothing', menu.trackMenuActive());
    for (let i = 0; i < rows.length; i++) {
        menu.trackMenuJog(-20); menu.trackMenuJog(i);
        const vm = menu.buildTrackMenuVM();
        ok(`${rows[i].name} says what it does`, vm.help && wrapWords(vm.help, HELP_W).length <= HELP_LINES);
    }
    toRow('CHANNEL'); menu.trackMenuClick(''); menu.trackMenuJog(3);
    eq('the jog picks', row('CHANNEL'), '< 7 >');
    menu.trackMenuClick('');
    eq('a click sets it', `${eng.params['ch3:synth:gear_channel']} ${row('CHANNEL')}`, '7 7');
    undoOnce();
    eq('undo sends the old one', eng.params['ch3:synth:gear_channel'], '4');
    toRow('PLAYS AS'); menu.trackMenuClick(''); menu.trackMenuJog(1); menu.trackMenuClick('');
    eq('PLAYS AS', `${tt.extPlays(3)} ${row('PLAYS AS')}`, 'drum DRUM');
    undoOnce();
    eq('undone', tt.extPlays(3), 'keys');
    toRow('PRESSURE'); menu.trackMenuClick(''); menu.trackMenuJog(1);
    eq('PRESSURE still picks its own', row('PRESSURE'), '< CHANNEL >');
    menu.trackMenuCancelPick();
    toRow('RESEND'); menu.trackMenuClick('');
    eq('RESEND asks the module', eng.params['ch3:synth:gear_resend'], '1');
    menu.openTrackMenu(3); toRow('DEVICE'); menu.trackMenuClick('');
    ok('DEVICE opens the list', !menu.trackMenuActive() && gl.gearListActive());
    gl.closeGearList();
    eng.params['ch3:synth:gear_error'] = 'Box.json is missing';
    menu.openTrackMenu(3); toRow('DEVICE');
    eq('a file that is gone is said there', menu.buildTrackMenuVM().help, 'Box.json is missing');
    menu.closeTrackMenu();
}

_log('\nTest: away from EXT');
{
    fresh();
    tt.setTrackType(3, 'ext'); has(3, 'movy-gear');
    menu.openTrackMenu(3); menu.trackMenuJog(-2); menu.trackMenuClick('Box'); menu.trackMenuJog(-9); menu.trackMenuClick('Box');
    eq('it asks', menu.buildTrackMenuVM().ask?.verb, 'UNLOAD');
    click();
    eq('the device goes with the type', `${tt.trackType(3)} [${eng.params['ch3:synth:module']}]`, 'auto []');
    undoOnce();
    eq('and comes back with it', `${tt.trackType(3)} ${eng.params['ch3:synth:module']}`, 'ext movy-gear');
    menu.closeTrackMenu();
}

_log('\nTest: TYPE goes with the synth');
{
    fresh();
    const sound = (m, s) => ({ v: 1, name: 'S', saved: 0, synth: '', comp: [{ c: 'synth', m, ...(s ? { s } : {}) }] });
    snd.loadSound(1, sound('movy-gear', '{"file":"Mono One","vals":{}}'));
    eq('a saved EXT sound makes an EXT track', `${tt.trackType(1)} ${tt.extPlays(1)}`, 'ext mono');
    has(1, 'movy-gear');
    snd.loadSound(1, sound('wt'));
    eq('a synth\'s sound ends it', tt.trackType(1), 'auto');
    undoOnce();
    eq('undone', tt.trackType(1), 'ext');
    tt.setTrackType(1, 'drum');
    snd.loadSound(1, sound('wt'));
    eq('any other TYPE is the user\'s', tt.trackType(1), 'drum');
    eng.params['ch1:synth:name'] = 'Mono One'; has(1, 'movy-gear');
    eq('a saved one is named by its device', rec.captureSound(1, 'x').synth, 'Mono One');
}

_log('\nTest: the browser of synths');
{
    fresh();
    br.openBrowser(CHAIN_SLOTS.find((s) => s.componentKey === 'synth'), 0, () => {});
    eq('leaves the module out', browserState.modules.map((m) => m.id).join(), ',wt');
    appState.currentView = appState.browseOrigin;
}

_log('\nTest: a device whose file is no good');
{
    fresh();
    et.makeExtTrack(0, 'Broken');
    eng.params['ch0:synth:gear_error'] = 'line 1: this is not JSON';
    seqState.chainPending = 1; et.extTrackTick();
    ok('it is asked once it loaded', !rec.soundSettled());
    seqState.chainPending = 0;
    for (let i = 0; i < 4; i++) rec.soundTick();
    et.extTrackTick();
    const { seqToastText } = await import('../../dist/esm/seq/render.js');
    eq('and said', seqToastText(), 'line 1: this is not JSON');
}
} finally {
    menu.closeTrackMenu(); gl.closeGearList(); et.resetExtTrack();
    globalThis.os = realOs;
    uninstallMockEngine(); uninstallMockFs(); resetSeqEngine();
    resetUndoState(); resetUndoGroups(); tt.resetTrackTypes(); rec.resetSound();
    seqState.chainPending = 0;
}
}
