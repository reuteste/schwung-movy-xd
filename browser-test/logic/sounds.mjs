/* browser-test/logic/sounds.mjs — track sounds (R2): the record, the files,
 * loading one onto a track, undo, and the track menu's rows.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockFs, uninstallMockFs, installMockEngine, uninstallMockEngine,
         resetSeqEngine, resetUndoState, resetUndoGroups, undoOnce, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: track sounds');

const rec = await import('../../dist/esm/sound/sound-record.js');
const files = await import('../../dist/esm/sound/sound-files.js');
const menu = await import('../../dist/esm/sound/sound-menu.js');
const tm = await import('../../dist/esm/seq/track-menu.js');
const { seqState } = await import('../../dist/esm/seq/state.js');

const MODS = '/data/UserData/schwung/modules';
const realOs = globalThis.os;
const fs = installMockFs({
    [MODS + '/sound_generators/wt/module.json']: JSON.stringify({ id: 'wt', name: 'Wavetable', component_type: 'sound_generator' }),
    [MODS + '/audio_fx/verb/module.json']: JSON.stringify({ id: 'verb', name: 'Reverb', component_type: 'audio_fx' }),
    ...Object.fromEntries(['chord', 'arp'].map((id) => [MODS + `/midi_fx/${id}/module.json`, JSON.stringify({ id, name: id, component_type: 'midi_fx' })])),
});
/* readdir over the mock files: the direct children of `dir`. */
globalThis.os = { ...(realOs || {}), readdir: (dir) => {
    const kids = new Set();
    for (const p of Object.keys(fs.files)) if (p.startsWith(dir + '/')) kids.add(p.slice(dir.length + 1).split('/')[0]);
    return [[...kids], 0];
} };
const eng = installMockEngine();

try {
_log('\nTest: names and records');
{
    eq('a slash cannot leave the folder', files.safeName('a/b\\c'), 'a b c');
    eq('an empty name is still a name', files.safeName('  ..  '), 'Sound');
    eq('long names are cut', files.safeName('x'.repeat(80)).length, files.SOUND_NAME_MAX);
    eq('garbage is not a sound', rec.parseSound('{"v":2}'), null);
    const r = rec.parseSound(JSON.stringify({ v: 1, name: 'Bass', saved: 5, synth: 'Wavetable',
        comp: [{ c: 'synth', m: 'wt', s: 'BLOB' }, { c: 'fx1', m: '' }, null] }));
    eq('a record keeps only real components', r.comp.length, 1);
}

_log('\nTest: files, newest first, free names');
{
    const mk = (name, saved) => ({ v: 1, name, saved, synth: 'Wavetable', comp: [{ c: 'synth', m: 'wt' }] });
    ok('writes', files.writeSound(mk('Old', 1)));
    ok('writes again', files.writeSound(mk('New', 2)));
    eq('listed newest first', files.listSounds().map((s) => s.name).join(','), 'New,Old');
    eq('a taken name gets a number', files.freeName('new'), 'new 2');
    eq('a free one stays', files.freeName('Lead'), 'Lead');
    ok('one folder per sound', fs.files[files.SOUNDS_DIR + '/Old/sound.json'] !== undefined);
}

_log('\nTest: loading puts every slot and its preset on the track');
{
    eng.params = {};
    const missing = rec.applySound(2, { v: 1, name: 'Pad', saved: 0, synth: 'Wavetable',
        comp: [{ c: 'synth', m: 'wt', s: 'BLOB' }, { c: 'fx1', m: 'verb' }, { c: 'fx2', m: 'gone' }] });
    eq('the synth loads', eng.params['ch2:synth:module'], 'wt');
    eq('with its preset', eng.params['ch2:synth:state'], 'BLOB');
    eq('the reverb loads', eng.params['ch2:fx1:module'], 'verb');
    eq('a slot the sound leaves empty is emptied', eng.params['ch2:midi_fx1:module'], '');
    eq('a module that is not installed is skipped', eng.params['ch2:fx2:module'], '');
    eq('and named', missing.join(','), 'gone');
    seqState.chainPending = 1;
    rec.soundTick(); rec.soundTick(); rec.soundTick();
    eq('the LFOs wait for the loads', eng.params['ch2:lfo1:enabled'], undefined);
    seqState.chainPending = 0;
    rec.soundTick();
    eq('then switch off the LFOs a sound without them', eng.params['ch2:lfo1:enabled'], '0');
}

_log('\nTest: a load is one undo step back to the old sound');
{
    resetUndoState(); resetUndoGroups();
    eng.params = {};
    menu.loadSound(1, { v: 1, name: 'Keys', saved: 0, synth: 'Wavetable', comp: [{ c: 'synth', m: 'wt' }] });
    eq('loaded', eng.params['ch1:synth:module'], 'wt');
    eng.params = {};
    undoOnce();
    ok('undo writes the track\'s chain back', 'ch1:synth:module' in eng.params);
    ok('to what it was, not the sound', eng.params['ch1:synth:module'] !== 'wt');
}

_log('\nTest: both MIDI FX are part of a sound, and leave an audio track');
{
    const { makeAudioTrack } = await import('../../dist/esm/seq/audio-track.js');
    const tt = await import('../../dist/esm/track/track-type.js');
    resetUndoState(); resetUndoGroups();
    eng.params = {};
    for (const [k, m] of [['midi_fx1', 'chord'], ['midi_fx2', 'arp'], ['synth', 'wt'], ['fx1', 'verb']]) eng.params[`ch3:${k}_module`] = m;
    const midi = () => `${eng.params['ch3:midi_fx1:module']},${eng.params['ch3:midi_fx2:module']}`;
    eq('a saved sound holds both', rec.captureSound(3, 'Two').comp.map((c) => c.c + '=' + c.m).join(' '),
       'midi_fx1=chord midi_fx2=arp synth=wt fx1=verb');
    makeAudioTrack(3);
    eq('AUDIO plays no notes: both go', midi(), ',');
    eq('FX 1 stays', eng.params['ch3:fx1:module'], 'verb');
    undoOnce();
    eq('undo brings both back, in their places', midi(), 'chord,arp');
    tt.resetTrackTypes();
}

_log('\nTest: the track menu');
{
    tm.openTrackMenu(4);
    eq('seven rows', tm.buildTrackMenuVM().rows.map((r) => r.name).join(','), 'TYPE,NOTES TO,FREEZE,SAVE SOUND,LOAD SOUND,PADS,PRESSURE');
    for (let i = 0; i < 6; i++) tm.trackMenuJog(1);
    eq('the jog stops on the last row', tm.trackMenuRow(), tm.ROW_LOAD + 2);
    tm.trackMenuJog(-1); tm.trackMenuJog(-1);
    tm.trackMenuClick('');
    ok('LOAD SOUND closes the menu', !tm.trackMenuActive());
    ok('and opens the list', menu.soundListActive());
    eq('for that track', menu.soundListTrack(), 4);
    eq('newest first, synth beside it', JSON.stringify(menu.buildSoundListVM().rows[0]),
       '{"name":"New","value":"Wavetable"}');
    menu.soundListJog(1);
    eq('the jog moves the choice', menu.buildSoundListVM().selected, 1);
    eng.params = {};
    menu.soundListClick();
    ok('a click loads it and closes the list', !menu.soundListActive() && eng.params['ch4:synth:module'] === 'wt');
    eq('and lands on that track', appState.activeTrack.index, 4);
}

_log('\nTest: resting on a sound plays it (X20)');
{
    const pv = await import('../../dist/esm/sound/sound-preview.js');
    const { previewHeldTrack } = await import('../../dist/esm/sound/preview-hold.js');
    const { validateTrackLane } = await import('../../dist/esm/app/automated-keys.js');
    const { trackMenuMidi } = await import('../../dist/esm/seq/track-menu-input.js');
    const sess = await import('../../dist/esm/seq/set-session.js');
    const { selectTrack } = await import('../../dist/esm/track/focus.js');
    const { canUndo } = await import('../../dist/esm/undo/state.js');
    const { env } = await import('./harness.mjs');
    const phase = sess.sessionPhase();
    sess.setPhase('ready');
    let t = 10_000;
    /* One app tick: the LFO wait, the list, the hand-back. */
    const tick = (ms = 10, n = 1) => { for (let i = 0; i < n; i++) { t += ms; rec.soundTick(); menu.soundListTick(false, t); pv.previewSettleTick(); } };
    const seat = () => {
        resetUndoState(); resetUndoGroups(); pv.resetPreview(); rec.resetSound(); menu.closeSoundList();
        seqState.chainPending = 0; seqState.sessionMode = false; selectTrack(1);
        eng.params = {};
        env.setParams({ '4|synth_module': 'wt', '4|synth:state': 'MINE' });
        menu.openSoundList(4);
    };
    ok('ready to load', sess.sessionReady());

    seat();
    tick(10); tick(100);
    eq('scrolling past loads nothing', eng.params['ch4:synth:module'], undefined);
    tick(100); menu.soundListJog(1); tick(10); tick(300);
    eq('the rest starts over on the next row', eng.params['ch4:synth:module'], undefined);
    tick(200);
    eq('a rest loads it', eng.params['ch4:synth:module'], 'wt');
    eq('the engine keeps saving the old sound', eng.params['ch4:sndhold'], '1');
    eq('the pads play that track', appState.activeTrack.index, 4);
    eq('no undo step for listening', canUndo(), false);
    eq('its lanes are left alone', validateTrackLane(4, 'synth:gone'), 'hold');
    ok('another track\'s are not', validateTrackLane(3, 'synth:gone') !== 'hold');
    eq('the bottom row says it is loading', menu.buildSoundListVM().status, 'LOADING...');

    eng.params['ch4:synth:module'] = 'x';
    menu.soundListJog(-1); seqState.chainPending = 1; tick(500, 4);
    eq('never a second load while one runs', eng.params['ch4:synth:module'], 'x');
    seqState.chainPending = 0; tick(500, 2);
    eq('then it does', eng.params['ch4:synth:module'], 'wt');
    tick(10, 4);
    eq('and says what the click does', menu.buildSoundListVM().hints[0].join(' '), 'CLICK KEEP');
    ok('pads reach the track', !trackMenuMidi([0x90, 70, 100]) && !trackMenuMidi([0xB0, 85, 127]));
    ok('steps do not', trackMenuMidi([0x90, 20, 100]));
    seqState.sessionMode = true;
    ok('nor pads in Session view, where they launch clips', trackMenuMidi([0x90, 70, 100]));
    seqState.sessionMode = false;

    trackMenuMidi([0xB0, globalThis.MoveBack, 127]);
    tick(10);
    eq('Back puts the old sound back', eng.params['ch4:synth:state'], 'MINE');
    eq('on the track you were on', appState.activeTrack.index, 1);
    seqState.chainPending = 1; tick(10, 5);
    eq('the hold lasts until it is in', `${eng.params['ch4:sndhold']} ${previewHeldTrack()}`, '1 4');
    seqState.chainPending = 0; tick(10);
    eq('then the track is the Set\'s again', `${eng.params['ch4:sndhold']} ${previewHeldTrack()}`, '0 -1');
    eq('and there is nothing to undo', canUndo(), false);

    seat(); tick(10); tick(500); tick(10, 5);
    eng.params['ch4:synth:module'] = 'untouched';
    menu.soundListClick();
    eq('a click keeps what is playing without loading it again', eng.params['ch4:synth:module'], 'untouched');
    eq('and it is the Set\'s at once', eng.params['ch4:sndhold'], '0');
    tick(10, 3);
    undoOnce();
    eq('one undo step back to the sound from before the list', eng.params['ch4:synth:state'], 'MINE');

    seat(); tick(10); tick(500); tick(10, 5);
    menu.soundListJog(1); eng.params['ch4:synth:module'] = 'other';
    menu.soundListClick();
    eq('a click on another row loads that one', eng.params['ch4:synth:module'], 'wt');
    undoOnce();
    eq('and still undoes to the old sound', eng.params['ch4:synth:state'], 'MINE');

    /* A module that can't answer its state could not be put back. */
    seat();
    env.setParams({ '4|synth_module': 'wt' });
    eng.params = {};
    tick(10); tick(500); tick(500);
    ok('not previewed', !pv.previewActive() && eng.params['ch4:synth:module'] === undefined);
    ok('and says why', menu.buildSoundListVM().status.startsWith('No preview: wt'));

    /* The list gone some other way (the last sound deleted). */
    seat(); tick(10); tick(500); tick(10, 5);
    menu.closeSoundList(); tick(10);
    eq('any other way out puts it back too', eng.params['ch4:synth:state'], 'MINE');

    seat(); pv.resetPreview(); rec.resetSound(); menu.closeSoundList(); selectTrack(4);
    sess.setPhase(phase);
}

_log('\nTest: rename and delete in the list (X21)');
{
    const { trackMenuMidi } = await import('../../dist/esm/seq/track-menu-input.js');
    const li = await import('../../dist/esm/seq/list-input.js');
    /* As the router hands them on. */
    const cc = (d1, d2 = 127) => { const e = [0xB0, d1, d2]; li.listShiftMidi(e); return li.listQuestionInput(e) || trackMenuMidi(e); };
    const names = () => files.listSounds().map((s) => s.name).join(',');
    const JOG = globalThis.MoveMainKnob, CLICK = globalThis.MoveMainButton, BACK = globalThis.MoveBack, SHIFT = globalThis.MoveShift;
    const byName = (n) => files.listSounds().find((s) => s.name === n);

    eq('a name another sound has is refused', files.renameSound(byName('New'), 'OLD'), 'taken');
    eq('and nothing changed', names(), 'New,Old');
    eq('a free one is taken', files.renameSound(byName('New'), 'Lead/1'), 'ok');
    eq('the old folder is gone, the order stays', names(), 'Lead 1,Old');
    ok('written under its folder-safe name', fs.files[files.SOUNDS_DIR + '/Lead 1/sound.json'] !== undefined);

    /* A folder copied on a computer: its name is not the sound's. */
    fs.files[files.SOUNDS_DIR + '/Old copy/sound.json'] = fs.files[files.SOUNDS_DIR + '/Old/sound.json'];
    const copy = files.listSounds().find((s) => s.folder === 'Old copy');
    eq('the copy still reads as Old', copy.name, 'Old');
    ok('deleting it', files.deleteSound(copy.folder));
    eq('leaves the original', names(), 'Lead 1,Old');
    ok('a path is refused', !files.deleteSound('') && !files.deleteSound('..') && !files.deleteSound('a/b'));

    const failing = globalThis.host_write_file;
    globalThis.host_write_file = () => false;
    eq('a write that fails keeps the old sound', files.renameSound(byName('Old'), 'Else'), 'failed');
    globalThis.host_write_file = failing;
    eq('still there', names(), 'Lead 1,Old');

    menu.openSoundList(4);
    cc(119);
    eq('Delete asks', [li.listQuestion()?.verb, menu.buildSoundListVM().ask?.name].join(), 'DELETE,Lead 1');
    cc(JOG, 1);
    ok('the jog is a no, and does not move', !li.listQuestion() && menu.buildSoundListVM().selected === 0);
    cc(119); cc(BACK);
    ok('Back is a no, and the list stays', !li.listQuestion() && menu.soundListActive());
    eng.params = {};
    cc(119); cc(CLICK);
    eq('a click deletes', names(), 'Old');
    ok('loads nothing, and the list stays', menu.soundListActive() && !('ch4:synth:module' in eng.params));
    cc(SHIFT); cc(CLICK);
    ok('Shift + click never loads', !('ch4:synth:module' in eng.params));
    cc(SHIFT, 0);
    globalThis.__textEntryCancel();   // it asks for a new name
    cc(52);
    eq('Capture asks for it too', globalThis.__textEntryLast?.initialText, 'Old');
    globalThis.__textEntryCancel();
    menu.openSoundList(4);
    cc(119); cc(CLICK);
    ok('deleting the last one closes the list', !menu.soundListActive() && names() === '');
}
} finally {
    menu.closeSoundList(); tm.closeTrackMenu(); rec.resetSound();
    uninstallMockEngine(); resetSeqEngine(); uninstallMockFs();
    globalThis.os = realOs;
    resetUndoState(); resetUndoGroups();
}

}
