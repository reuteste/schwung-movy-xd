/* browser-test/logic/gear-online.mjs — MORE DEVICES: the list of
 * movy-xd-gear, a device fetched from it, and everything that can go wrong on
 * the way (src/gear/gear-online.ts, gear-list.ts).
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockFs, uninstallMockFs, installMockEngine, uninstallMockEngine,
         resetSeqEngine, resetUndoState, resetUndoGroups, undoOnce, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: MORE DEVICES');

const tt = await import('../../dist/esm/track/track-type.js');
const gf = await import('../../dist/esm/gear/gear-files.js');
const gl = await import('../../dist/esm/gear/gear-list.js');
const go = await import('../../dist/esm/gear/gear-online.js');
const li = await import('../../dist/esm/seq/list-input.js');
const rec = await import('../../dist/esm/sound/sound-record.js');
const { fontWidth } = await import('../../dist/esm/font/index.js');
const { W } = await import('../../dist/esm/renderer/layout.js');

const MODS = '/data/UserData/schwung/modules', OWN = MODS + '/tools/movy-xd/movy-gear/gear', MINE = gf.GEAR_DIR;
const RAW = 'https://raw.githubusercontent.com/reuteste/movy-xd-gear/main/';
const synth = (id, name) => ({ [`${MODS}/sound_generators/${id}/module.json`]: JSON.stringify({ id, name, component_type: 'sound_generator' }) });
const realOs = globalThis.os;
const fs = installMockFs({ ...synth('wt', 'Wavetable'), ...synth('movy-gear', 'External Gear'),
    [OWN + '/Korg minilogue xd.json']: '{"name":"xd","pages":[]}', [MINE + '/My synth.json']: '{"name":"My synth","pages":[]}' });
globalThis.os = { ...(realOs || {}), readdir: (dir) => {
    const kids = new Set();
    for (const p of Object.keys(fs.files)) if (p.startsWith(dir + '/')) kids.add(p.slice(dir.length + 1).split('/')[0]);
    return [[...kids], 0];
} };
const eng = installMockEngine();

/* The net: what is asked, and an answer when the test gives one. */
const net = { asked: [], path: '', code: -2, cancelled: 0, starts: true };
globalThis.host_fetch = (url, path) => { if (!net.starts) return false; net.asked.push(url.replace(RAW, '')); net.path = path; net.code = -1; return true; };
globalThis.host_fetch_result = () => { const c = net.code; if (c !== -1) net.code = -2; return c; };
globalThis.host_fetch_cancel = () => { net.cancelled++; net.code = -2; };
const answer = (code, text) => { if (code === 0) fs.files[net.path] = text; net.code = code; go.onlineTick(); };

const LIST = JSON.stringify({ format: 1, titles: { TE: 'Teenage Engineering' }, makers: {
    '': ['Goom'], Korg: ['M3', 'minilogue xd', 'TRITON'], 'Hughes & Kettner': ['GrandMeister'], TE: ['OP-1', 'OP-Z'] } });
const FILE = '{"name":"Korg M3","plays":"drum","pages":[{"name":"A","params":[]}]}';
const press = (cc) => gl.gearListMidi([0xB0, cc, 127]);
const back = () => press(globalThis.MoveBack);
const vm = () => gl.buildGearListVM();
const names = () => vm().rows.map((r) => (r.sign === 'folder' ? '>' : '') + r.name + (r.value ? '=' + r.value : '')).join(',');
const to = (name) => { gl.gearListJog(-999); gl.gearListJog(vm().rows.findIndex((r) => r.name === name)); };
const click = (name) => { to(name); gl.gearListClick(); };
const yes = () => li.listQuestionInput([0xB0, globalThis.MoveMainButton, 127]);
const asked = () => { const a = vm().ask; return a ? `${a.verb} ${a.name}` : ''; };
const fresh = () => { gl.closeGearList(); go.resetOnline(); tt.resetTrackTypes(); resetUndoState(); resetUndoGroups(); eng.params = {}; rec.resetSound();
    Object.assign(net, { asked: [], code: -2, cancelled: 0, starts: true }); delete fs.files[MINE + '/Korg M3.json']; fs.failWrites = null; };
const toKorg = () => { gl.openGearList(2); click('MORE DEVICES'); if (net.code === -1) answer(0, LIST); click('Korg'); };

try {
_log('\nTest: the list');
{
    fresh();
    gl.openGearList(2);
    eq('what is on the Move comes first, then the way to the rest', names(), 'Korg minilogue xd,My synth,>MORE DEVICES');
    for (let i = 0; i < 50; i++) go.onlineTick();
    eq('opening it asks nothing of the net', net.asked.length, 0);
    click('MORE DEVICES');
    eq('a click does', net.asked.join(), 'index.json');
    eq('and says so', vm().status, 'ASKING GITHUB');
    const at = gl.gearListRow();
    gl.gearListJog(-1); gl.gearListClick(); go.onlineTick();
    eq('while it waits, the jog and the click do nothing', `${gl.gearListRow()} ${net.asked.length}`, `${at} 1`);
    answer(0, LIST);
    eq('makers, and those of one device as that device', names(), 'Goom,Hughes & Kettner GrandMeister,>Korg=3,>Teenage Engineering=2');
    eq('nothing more to say', vm().status, undefined);
    click('Korg');
    eq('its devices by their own names, the one that is here marked', `${vm().name} ${names()}`, 'KORG M3,minilogue xd=ON MOVE,TRITON');
    back(); eq('Back goes up, to the row it came from', vm().rows[gl.gearListRow()].name, 'Korg');
    back(); eq('and again', vm().rows[gl.gearListRow()].name, 'MORE DEVICES');
    click('MORE DEVICES');
    eq('the list is asked for once', `${net.asked.length} ${vm().name}`, '1 GITHUB');
    back(); back();
    ok('Back from the first closes', !gl.gearListActive());
    eq('and the track is as it was', tt.trackType(2), 'auto');
}

_log('\nTest: a device comes');
{
    fresh(); toKorg(); click('M3');
    eq('its file is asked for', net.asked[1], 'gear/Korg%20M3.json');
    eq('it says which', vm().status, 'LOADING KORG M3');
    ok('nothing has happened to the track', tt.trackType(2) === 'auto');
    go.onlineTick();
    ok('still waiting', gl.gearListActive());
    answer(0, FILE);
    eq('it is in the user\'s folder', fs.files[MINE + '/Korg M3.json'], FILE);
    eq('and on the track, played as it says', `${tt.trackType(2)} ${tt.extPlays(2)} ${eng.params['ch2:synth:state']}`, 'ext drum {"file":"Korg M3"}');
    ok('the list is gone', !gl.gearListActive());
    eq('on that track', appState.activeTrack.index, 2);
    undoOnce();
    eq('undo takes it off the track', tt.trackType(2), 'auto');
    gl.openGearList(2);
    eq('from now on it is there without a net', names(), 'Korg M3,Korg minilogue xd,My synth,>MORE DEVICES');
    fresh(); gl.openGearList(1); click('MORE DEVICES'); answer(0, LIST); click('Hughes & Kettner GrandMeister');
    eq('signs in a name are written for an address', net.asked[1], 'gear/Hughes%20%26%20Kettner%20GrandMeister.json');
}

_log('\nTest: one that is there already');
{
    fresh(); toKorg(); click('minilogue xd');
    eq('movy\'s own needs no net', `${net.asked.length} ${eng.params['ch2:synth:state']}`, '1 {"file":"Korg minilogue xd"}');
    ok('and is not copied over the one movy updates', !((MINE + '/Korg minilogue xd.json') in fs.files));
    fresh(); fs.files[MINE + '/Korg M3.json'] = '{"mine":1}';
    toKorg(); click('M3');
    eq('the user\'s is asked about', `${asked()} / ${vm().ask?.note}`, 'REPLACE KORG M3 / YOUR CHANGES TO IT GO');
    eq('nothing was fetched', net.asked.length, 1);
    gl.gearListJog(1); eq('another row takes the question away', asked(), '');
    click('M3'); yes(); answer(0, FILE);
    eq('yes', fs.files[MINE + '/Korg M3.json'], FILE);
    fresh(); fs.files[MINE + '/Korg M3.json'] = '{"mine":1}'; eng.params['ch2:synth_module'] = 'wt';
    toKorg(); click('M3'); yes();
    ok('a synth that would go is asked about next', /^UNLOAD /.test(asked()) && net.asked.length === 1);
    yes(); answer(22);
    eq('a failure leaves both', `${fs.files[MINE + '/Korg M3.json']} ${tt.trackType(2)}`, '{"mine":1} auto');
}

_log('\nTest: no net, and nonsense from it');
{
    const said = [];
    const fails = (label, want, list, code, text) => {
        fresh();
        if (list) { gl.openGearList(2); click('MORE DEVICES'); } else { toKorg(); click('M3'); }
        answer(code, text);
        said.push(vm().status ?? '');
        eq(label, `${vm().status} / ${vm().name} / ${tt.trackType(2)}`, `${want} / ${list ? 'DEVICE' : 'KORG'} / auto`);
        ok('  no file is left', !((MINE + '/Korg M3.json') in fs.files));
    };
    fails('no net', 'NO ANSWER. IS WI-FI ON?', true, 6);
    gl.gearListClick(); answer(0, LIST);
    eq('the next click tries again', vm().name, 'GITHUB');
    fails('a list that is none', 'GITHUB SENT NO USABLE FILE', true, 0, '<html>');
    fails('an empty one', 'GITHUB SENT NO USABLE FILE', true, 0, '{"format":1,"makers":{}}');
    fails('one of a later form', 'NEEDS A NEWER MOVY XD', true, 0, '{"format":2,"makers":{"A":["B"]}}');
    fails('the net goes in between', 'NO ANSWER. IS WI-FI ON?', false, 28);
    fails('a file that is not there', 'NOT ON GITHUB ANY MORE', false, 22);
    fails('half a file', 'GITHUB SENT NO USABLE FILE', false, 0, FILE.slice(0, 30));
    fails('something else', 'GITHUB SENT NO USABLE FILE', false, 0, '{"message":"no"}');
    fresh(); toKorg(); click('M3'); fs.failWrites = true; answer(0, FILE);
    said.push(vm().status); eq('a full disk', `${vm().status} ${tt.trackType(2)}`, 'COULD NOT SAVE THE FILE auto');
    fresh(); net.starts = false; gl.openGearList(2); click('MORE DEVICES');
    eq('no curl', vm().status, 'NO ANSWER. IS WI-FI ON?');
    gl.gearListJog(-1); eq('the next move takes the line away', vm().status, undefined);
    for (const s of new Set(said)) ok(`fits the row: ${s}`, fontWidth(s) <= W - 4, fontWidth(s));
    const sneaky = go.parseOnlineList(JSON.stringify({ makers: { Korg: ['../../x', 'a/b', '.hid', 'a\\b', 3, null, 'M3'], '../up': ['x'], A: 'text' } }));
    eq('a name never leads out of the folder', JSON.stringify(sneaky), '[{"name":"Korg","title":"Korg","devices":["M3"]}]');
}

_log('\nTest: Back while it loads');
{
    fresh(); toKorg(); click('M3');
    back();
    eq('it is given up, the list stays', `${net.cancelled} ${gl.gearListActive()} ${vm().status}`, '1 true undefined');
    net.code = 0; fs.files[net.path] = FILE; go.onlineTick();
    eq('and an answer too late does nothing', `${(MINE + '/Korg M3.json') in fs.files} ${tt.trackType(2)}`, 'false auto');
    click('M3'); gl.closeGearList();
    eq('a list that goes takes its request along', `${net.cancelled} ${go.onlineBusy()}`, '2 false');
}
} finally {
    gl.closeGearList(); go.resetOnline();
    for (const k of ['host_fetch', 'host_fetch_result', 'host_fetch_cancel']) delete globalThis[k];
    globalThis.os = realOs;
    uninstallMockEngine(); uninstallMockFs(); resetSeqEngine();
    resetUndoState(); resetUndoGroups(); tt.resetTrackTypes(); rec.resetSound();
}
}
