/* browser-test/logic/track-types.mjs — R3 TYPE (AUTO / INSTR / DRUM) and R4
 * NOTES TO: the drum answer each gives, the one-hop rule, the track menu's
 * pick, undo, saving with the Set, and the engine sync.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine,
         resetUndoState, resetUndoGroups, undoOnce, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: track TYPE and NOTES TO (R3/R4)');

const tt = await import('../../dist/esm/track/track-type.js');
const ov = await import('../../dist/esm/model/drum-override.js');
const menu = await import('../../dist/esm/seq/track-menu.js');
const below = await import('../../dist/esm/seq/track-menu-below.js');
const pp = await import('../../dist/esm/track/pad-pressure.js');
const tp = await import('../../dist/esm/seq/type-picker-vm.js');
const tv = await import('../../dist/esm/seq/type-preview.js');
const ui = await import('../../dist/esm/seq/ui-state.js');

const kit = { padCount: 8, padNoteStart: 36, rawMidi: false, padNotes: [36, 38, 42, 46, 49, 51, 39, 37],
              currentPadParam: 'cur_pad' };
/* Like the real synth model: the override (TYPE) answers first. */
const fake = (t, native) => ({
    getNativeDrumConfig: () => native,
    getDrumConfig: () => { const o = ov.drumOverrideFor(t); return o ? o.cfg : native; },
    getDrumPadNames: () => (native ? ['KICK', 'SNARE'] : []),
    getDrumPadRoles: () => (native ? ['kick', 'snare'] : []),
});
const models = { 0: fake(0, null), 1: fake(1, kit), 2: fake(2, null) };

_log('\nTest: TYPE');
{
    tt.resetTrackTypes();
    tt.installTrackTypeResolver((t) => models[t] ?? null);
    eq('AUTO leaves the synth to decide', ov.drumOverrideFor(0), null);
    tt.setTrackType(1, 'instr');
    eq('INSTR on a drum synth: no kit', ov.drumOverrideFor(1)?.cfg, null);
    tt.setTrackType(0, 'drum');
    eq('DRUM on a plain synth: the plain kit', JSON.stringify(ov.drumOverrideFor(0)?.cfg), JSON.stringify(tt.PLAIN_KIT));
    eq('a 4x4 rack from C1', `${tt.PLAIN_KIT.padCount},${tt.PLAIN_KIT.padNoteStart},${tt.PLAIN_KIT.rawMidi}`, '16,36,false');
    tt.setTrackType(1, 'drum');
    eq('DRUM on a drum synth: its own kit stands', ov.drumOverrideFor(1), null);
}

_log('\nTest: MONO');
{
    tt.resetTrackTypes();
    tt.setTrackType(1, 'mono');
    eq('MONO on a drum synth: no kit', ov.drumOverrideFor(1)?.cfg, null);
    ok('the track is mono', tt.trackIsMono(1));
    tt.setNoteTo(2, 1);
    ok('a track sending to it is mono too', tt.trackIsMono(2));
    ok('the others are not', !tt.trackIsMono(0));
    tt.resetMonoSync();
    const cmds = [], params = [];
    tt.monoSyncTick((c) => cmds.push(c), (k, v) => params.push(k + '=' + v), 2);
    eq('only the mono tracks are told', cmds.join(','), 'tmono 1 1,tmono 2 1');
    eq('the active track plays mono live', params.join(','), 'livemono=1');
    cmds.length = 0; params.length = 0;
    tt.monoSyncTick((c) => cmds.push(c), (k, v) => params.push(k + '=' + v), 0);
    eq('only the change goes out', `${cmds.length} ${params.join(',')}`, '0 livemono=0');
    tt.setTrackType(1, 'auto');
    tt.monoSyncTick((c) => cmds.push(c), (k, v) => params.push(k + '=' + v), 0);
    eq('back to AUTO', cmds.join(','), 'tmono 1 0,tmono 2 0');
    tt.resetTrackTypes();
}

_log('\nTest: NOTES TO');
{
    tt.resetTrackTypes();
    eq('every track plays its own notes', tt.noteDest(2), 2);
    ok('T3 to T2', tt.setNoteTo(2, 1));
    eq('T3\'s notes go to T2', tt.noteDest(2), 1);
    const o = ov.drumOverrideFor(2);
    eq('the kit follows the notes', JSON.stringify(o?.cfg?.padNotes), JSON.stringify(kit.padNotes));
    eq('with its names', o?.names.join(','), 'KICK,SNARE');
    eq('but not the destination\'s pad params', o?.cfg?.currentPadParam, undefined);
    tt.setTrackType(1, 'instr');
    eq('and its TYPE', ov.drumOverrideFor(2)?.cfg, null);
    tt.setTrackType(1, 'auto');
    ok('a destination cannot send', !tt.setNoteTo(1, 0));
    eq('nor offers anything', tt.noteToChoices(1).length, 0);
    ok('a sender is no destination', tt.noteToChoices(0).indexOf(2) < 0);
    ok('nor is the track itself', tt.noteToChoices(0).indexOf(0) < 0);
    ok('OWN again', tt.setNoteTo(2, -1));
    eq('back on its own chain', tt.noteDest(2), 2);
    tt.restoreTrackTypes({ noteTo: [1, 2, -1] });
    eq('a loaded chain is cut to one hop', tt.trackTypeSnapshot().noteTo.slice(0, 3).join(','), '-1,2,-1');
}

_log('\nTest: the engine is told each destination once');
{
    tt.resetTrackTypes();
    tt.resetNoteToSync();
    const sent = [];
    tt.noteToSyncTick((t, v) => sent.push(t + '=' + v));
    eq('all sixteen at first', sent.length, 16);
    sent.length = 0;
    tt.setNoteTo(4, 9);
    tt.noteToSyncTick((t, v) => sent.push(t + '=' + v));
    eq('then only a change', sent.join(' '), '4=9');
    sent.length = 0;
    tt.noteToSyncTick((t, v) => sent.push(t + '=' + v));
    eq('and nothing when nothing moved', sent.length, 0);
}

_log('\nTest: the track menu picks, sets and undoes');
{
    tt.resetTrackTypes();
    const eng = installMockEngine();
    resetUndoState(); resetUndoGroups();
    try {
        menu.openTrackMenu(0);
        menu.trackMenuJog(-1); menu.trackMenuJog(-1);
        eq('a jog up to TYPE', menu.trackMenuRow(), menu.ROW_TYPE);
        eq('it shows AUTO', menu.buildTrackMenuVM().rows[0].value, 'AUTO');
        eq('no SELECT TYPE before the click', menu.trackMenuTypeCursor(), null);
        menu.trackMenuClick('');
        ok('a click starts the pick', menu.trackMenuPicking());
        eq('SELECT TYPE opens on the current type', menu.trackMenuTypeCursor(), 'auto');
        menu.trackMenuJog(1); menu.trackMenuJog(1);
        eq('the jog picks', menu.buildTrackMenuVM().rows[0].value, '< DRUM >');
        eq('the cursor follows the jog', menu.trackMenuTypeCursor(), 'drum');
        {
            const vm = tp.buildTypePickerVM(0, 'drum', 'auto', true, false);
            eq('SELECT TYPE title', vm.title, 'SELECT TYPE (T1)');
            eq('five types, in order', vm.rows.map((r) => r.label).join(' '), 'AUTO INSTR DRUM MONO AUDIO');
            eq('icons: AUTO resolves to the kit', vm.rows.map((r) => r.icon).join(' '), 'drum keys drum note wave');
            eq('AUTO on a melodic synth shows keys', tp.buildTypePickerVM(0, 'auto', 'auto', false, false).rows[0].icon, 'keys');
            eq('the cursor row', vm.rows.findIndex((r) => r.selected), 2);
            eq('the dot on the current type', vm.rows.findIndex((r) => r.current), 0);
            eq('the description is the cursor type', vm.desc, tp.TYPE_HINTS.drum);
            eq('AUDIO armed asks', tp.buildTypePickerVM(0, 'audio', 'auto', false, true).desc, tp.AUDIO_CONFIRM);
            /* The pads preview: a kit lights the left 4x4 only; an audio
             * track both blocks, the mode row in its dim colours. */
            const kit = [...Array(32).keys()].map((i) => tv.typePreviewColor(i, 0, 'drum', false));
            ok('DRUM: left 4x4 lit', kit.every((c, i) => ((i & 7) < 4) === (c !== 0)));
            const aud = [...Array(32).keys()].map((i) => tv.typePreviewColor(i, 0, 'audio', false));
            ok('AUDIO: every pad lit', aud.every((c) => c !== 0));
            eq('AUDIO: the mode row dim', aud.slice(28, 32).join(','), '108,80,96,70');
            eq('AUTO previews what it resolves to', tv.typePreviewColor(5, 0, 'auto', true), 0);
            const sent = [];
            ok('the preview owns the pads', tv.typePreviewPaint('drum', 0, false, (i, c) => { sent.push(i); return true; }));
            eq('it paints all 32 once', sent.length, 32);
            sent.length = 0;
            tv.typePreviewPaint('drum', 0, false, (i) => { sent.push(i); return true; });
            eq('then nothing when nothing moved', sent.length, 0);
            tv.typePreviewPaint('audio', 0, false, (i) => { sent.push(i); return true; });
            ok('a new type repaints what changed', sent.length > 0 && sent.length < 32);
            ok('closed, it lets go', !tv.typePreviewPaint(null, 0, false, () => true) && !tv.typePreviewShown());
        }
        eq('nothing is set yet', tt.trackType(0), 'auto');
        menu.trackMenuClick('');
        eq('the second click sets it', tt.trackType(0), 'drum');
        ok('and leaves the menu open', menu.trackMenuActive() && !menu.trackMenuPicking());

        menu.trackMenuJog(1);
        eq('NOTES TO below', menu.trackMenuRow(), menu.ROW_NOTETO);
        eq('it shows OWN', menu.buildTrackMenuVM().rows[1].value, 'OWN');
        menu.trackMenuClick(''); menu.trackMenuJog(1); menu.trackMenuJog(1);
        eq('the first choices skip the track itself', menu.buildTrackMenuVM().rows[1].value, '< T3 >');
        menu.trackMenuCancelPick();
        eq('Back leaves it as it was', tt.noteToOf(0), -1);
        menu.trackMenuClick(''); menu.trackMenuJog(1); menu.trackMenuClick('');
        eq('T1 sends to T2', tt.noteToOf(0), 1);
        eq('TYPE says it follows', menu.buildTrackMenuVM().rows[0].value, '(T2)');
        menu.closeTrackMenu();
        menu.openTrackMenu(1);
        eq('the destination shows - for NOTES TO', menu.buildTrackMenuVM().rows[1].value, '-');
        menu.closeTrackMenu();

        /* PRESSURE, below LOAD SOUND: pads send poly aftertouch unless told. */
        menu.openTrackMenu(0);
        for (let i = 0; i < 9; i++) menu.trackMenuJog(1);
        const press = () => menu.buildTrackMenuVM().rows[below.ROW_PRESSURE];
        const { wrapWords } = await import('../../dist/esm/renderer/wrap.js');
        const { HINT_LINES, HINT_W } = await import('../../dist/esm/renderer/flags-view.js');
        const fits = pp.PRESSURE_MODES.map((_, v) => wrapWords(below.belowHint(0, below.ROW_PRESSURE, v), HINT_W, 9).length <= HINT_LINES);
        eq('every PRESSURE hint fits its band', fits.join(), 'true,true,true');
        eq('PRESSURE is the last row', `${press().name} ${press().value} ${press().selected}`, 'PRESSURE POLY true');
        menu.trackMenuClick(''); menu.trackMenuJog(1);
        eq('the jog picks', press().value, '< CHANNEL >');
        const chanHint = menu.buildTrackMenuVM().hint;
        eq('nothing is set yet', pp.pressureOf(0), 1);
        menu.trackMenuClick('');
        eq('the click sets it, on this track alone', `${pp.pressureOf(0)},${pp.pressureOf(1)}`, '2,1');
        eq('the hint explained the picked value', menu.buildTrackMenuVM().hint, chanHint);
        menu.closeTrackMenu();
        undoOnce();
        eq('undo takes PRESSURE back', pp.pressureOf(0), 1);

        undoOnce();
        eq('undo takes NOTES TO back', tt.noteToOf(0), -1);
        eq('one step at a time', tt.trackType(0), 'drum');
        undoOnce();
        eq('then TYPE', tt.trackType(0), 'auto');
    } finally {
        menu.closeTrackMenu();
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
        void eng;
    }
}

_log('\nTest: saved with the Set');
{
    tt.resetTrackTypes();
    tt.setTrackType(5, 'instr');
    tt.setNoteTo(6, 3);
    pp.setPressure(7, 0);
    const blob = ui.serializeUiState();
    ui.resetUiState();
    eq('a new Set starts on AUTO and OWN', `${tt.trackType(5)},${tt.noteToOf(6)}`, 'auto,-1');
    ui.applyUiState(blob);
    eq('the Set brings both back', `${tt.trackType(5)},${tt.noteToOf(6)}`, 'instr,3');
    eq('and PRESSURE', pp.pressureSnapshot().slice(6, 9).join(','), '1,0,1');
    ui.applyUiState(JSON.stringify({ pressure: [2, 9, 'x'] }));
    eq('a value from nowhere reads POLY', pp.pressureSnapshot().slice(0, 4).join(','), '2,1,1,1');
    ui.applyUiState(JSON.stringify({}));
    eq('a Set written before has POLY everywhere', pp.pressureSnapshot().join(''), '1'.repeat(16));
    eq('a Set written before has none', `${tt.trackType(5)},${tt.noteToOf(6)}`, 'auto,-1');
    tt.resetTrackTypes();
    /* Hand the real models back the resolver the app installs. */
    tt.installTrackTypeResolver((t) => appState.trackModels[t]?.[2] ?? null);
}

}
