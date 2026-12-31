/* browser-test/logic/macros.mjs — R8's Set-wide macros: scaling a macro onto
 * a parameter, mapping, external CC and learn, the hold-a-knob gesture,
 * saving with the Set, and undo of a mapping.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, env, trackScope, masterScope, holdTouch, holdTick, assignCycle,
         assignCommit, assignToastText, resetAssignMode, installMockEngine, uninstallMockEngine,
         resetSeqEngine, resetUndoState, resetUndoGroups, undoOnce } from './harness.mjs';

export async function run() {

_log('\nlogic: macros (R8)');

const mac = await import('../../dist/esm/macro/macros.js');
const tgt = await import('../../dist/esm/macro/macro-target.js');
const page = await import('../../dist/esm/macro/macro-contract.js');
const ext = await import('../../dist/esm/midi/external.js');
const ui = await import('../../dist/esm/seq/ui-state.js');
const { MACRO_COMPONENT } = await import('../../dist/esm/chain/config.js');

const info = (o = {}) => ({ gi: 0, key: 'cutoff', ioKey: 'cutoff', target: 'synth', value: 0,
    min: 0, max: 1, type: 'float', automatable: true, ...o });

_log('\nTest: a macro scales over the parameter\'s full range');
{
    const f = { t: 0, c: 'synth', k: 'x', min: 20, max: 220, type: 'float', n: 'x' };
    eq('0 is the minimum', tgt.targetValue(f, 0), '20');
    eq('127 is the maximum', tgt.targetValue(f, 127), '220');
    eq('an int rounds', tgt.targetValue({ ...f, type: 'int', min: 0, max: 10 }, 64), '5');
    const e = { ...f, type: 'enum', options: ['Saw', 'Sqr', 'Tri'] };
    eq('an enum by index', tgt.targetValue(e, 127), '2');
    eq('an enum by name', tgt.targetValue({ ...e, wiresNames: true }, 64), 'Sqr');
}

_log('\nTest: mapping');
{
    mac.resetMacros();
    eq('add', mac.toggleMacroTarget(0, 0, info()), 'added');
    eq('the page names the macro after it', mac.macroLabel(0), 'CUTOFF');
    mac.toggleMacroTarget(5, 0, info({ label: 'Filter Freq' }));
    eq('by the name the module gives it', mac.macroLabel(5), 'FILTER FREQ');
    mac.setMacroName(5, ' wobble ');
    eq('or by its own', mac.macroLabel(5), 'WOBBLE');
    mac.setMacroName(5, '');
    eq('an empty name gives that back', mac.macroLabel(5), 'FILTER FREQ');
    eq('an unmapped macro is M2', mac.macroLabel(1), 'M2');
    ok('it is there', mac.macroHasTarget(0, 0, info()));
    ok('not on another track', !mac.macroHasTarget(0, 1, info()));
    eq('the same knob again removes it', mac.toggleMacroTarget(0, 0, info()), 'removed');
    for (let i = 0; i < 8; i++) mac.toggleMacroTarget(1, 0, info({ ioKey: 'p' + i, key: 'p' + i }));
    eq('a ninth is refused', mac.toggleMacroTarget(1, 0, info({ ioKey: 'p9' })), 'full');
    eq('the MIX page is not a target', mac.toggleMacroTarget(2, 0, info({ target: 'mix' })), 'refused');
    eq('a range-less number is not', mac.macroCanTarget(info({ max: 0 })), false);
    eq('nor is a macro', mac.macroCanTarget(info({ target: 'macros', ioKey: 'm1' })), false);
    eq('with its ends', mac.mapMacroTarget(3, 0, info(), 0.2, 0.8), 'added');
    eq('again: new ends, not a second one', [mac.mapMacroTarget(3, 0, info(), 0.7, 0.1), mac.macroTargets(3).length, tgt.targetEnds(mac.macroTargets(3)[0]).join()].join(' '), 'changed 1 0.7,0.1');
}

_log('\nTest: moving a macro writes its parameters once per tick');
{
    mac.resetMacros();
    env.setParams({});
    mac.toggleMacroTarget(0, 0, info({ min: 0, max: 127, type: 'int' }));
    mac.toggleMacroTarget(0, -1, info({ target: 'mfx:fx1', ioKey: 'mix', key: 'mix', min: 0, max: 127, type: 'int' }));
    mac.setMacroValue(0, 10);
    mac.setMacroValue(0, 90);
    eq('nothing is written before the tick', env.params['synth:cutoff'], undefined);
    ok('the flush reports a write', mac.macroFlush());
    eq('the track param gets the last value', env.params['synth:cutoff'], '90');
    eq('the master param too', env.params['mfx:fx1:mix'], '90');
    ok('nothing left to write', !mac.macroFlush());
}

_log('\nTest: external CC');
{
    mac.resetMacros();
    eq('M1 listens to CC 20', mac.macroCc(0), 20);
    eq('M8 to CC 27', mac.macroCc(7), 27);
    ext.onMidiMessageExternal([0xB3, 21, 100]);   // any channel
    eq('CC 21 moves M2', mac.macroValue(1), 100);
    ext.onMidiMessageExternal([0xB0, 1, 99]);
    ok('the mod wheel moves no macro', [0, 1, 2, 3, 4, 5, 6, 7].every((i) => mac.macroValue(i) !== 99));

    const eng = installMockEngine();
    resetUndoState(); resetUndoGroups();
    mac.setMacroLearn(2);
    ext.onMidiMessageExternal([0xB0, 74, 5]);
    eq('a held macro learns the next CC', mac.macroCc(2), 74);
    eq('learning does not move it', mac.macroValue(2), 0);
    eq('learn is spent', mac.macroLearnIdx(), -1);
    mac.setMacroLearn(3);
    ext.onMidiMessageExternal([0xB0, 74, 5]);
    eq('a CC belongs to one macro', `${mac.macroCc(2)},${mac.macroCc(3)}`, '-1,74');
    undoOnce();
    eq('undo gives the CC back', `${mac.macroCc(2)},${mac.macroCc(3)}`, '74,23');
    uninstallMockEngine(); resetSeqEngine();
    resetUndoState(); resetUndoGroups();
    void eng;
}

_log('\nTest: hold a knob, pick a macro');
{
    mac.resetMacros();
    env.setParams({});
    const realNow = Date.now;
    let t = 1000; Date.now = () => t;
    const eng = installMockEngine();
    resetUndoState(); resetUndoGroups();
    try {
        holdTouch(trackScope(3), 0, info());
        t = 2100; holdTick();
        eq('opens on LFO1', assignToastText(), 'CLICK: MODULATE <LFO1>');
        assignCycle(1); assignCycle(1); assignCycle(1);
        eq('two past LFO2 is MACRO 2', assignToastText(), 'CLICK: ADD TO <MACRO2>');
        assignCycle(-1); assignCycle(-1); assignCycle(-1); assignCycle(-1);
        eq('back past LFO1 wraps to MACRO 8', assignToastText(), 'CLICK: ADD TO <MACRO8>');
        assignCycle(1); assignCycle(1); assignCycle(1); assignCycle(1);   // LFO1, LFO2, M1, M2
        const r = assignCommit();
        eq('commit adds to the macro', JSON.stringify(r), JSON.stringify({ assigned: true, macro: 1, full: false }));
        ok('on track 4', mac.macroHasTarget(1, 3, info()));
        eq('no LFO was touched', env.params['lfo1:target'], undefined);

        t = 3000; holdTouch(trackScope(3), 0, info()); t = 4200; holdTick();
        eq('the next hold opens on it', assignToastText(), 'CLICK: REMOVE FROM <MACRO2>');
        resetAssignMode();

        undoOnce();
        ok('undo takes the mapping back', !mac.macroHasTarget(1, 3, info()));

        holdTouch(masterScope(), 0, info({ target: 'mfx:fx2' }));
        t = 6000; holdTick();
        assignCycle(1); assignCycle(1);
        assignCommit();
        eq('a master FX knob maps as track -1', mac.macroTargets(0)[0]?.t, -1);
    } finally {
        Date.now = realNow;
        resetAssignMode();
        uninstallMockEngine(); resetSeqEngine();
        resetUndoState(); resetUndoGroups();
    }
}

_log('\nTest: ranges (X22)');
{
    const rng = await import('../../dist/esm/macro/macro-ranges.js');
    const { macroListMidi } = await import('../../dist/esm/macro/macro-list-input.js');
    const f = { t: 0, c: 'synth', k: 'x', min: 0, max: 100, type: 'float', n: 'x' };
    eq('from 20 to 80, halfway', tgt.targetValue({ ...f, lo: 20, hi: 80 }, 63.5), '50');
    eq('from above to inverts', `${tgt.targetValue({ ...f, lo: 80, hi: 20 }, 0)},${tgt.targetValue({ ...f, lo: 80, hi: 20 }, 127)}`, '80,20');
    eq('an end outside the range is pulled in', tgt.targetValue({ ...f, hi: 500 }, 127), '100');
    eq('an enum between two of its options', tgt.targetValue({ ...f, type: 'enum', options: ['A', 'B', 'C', 'D'], lo: 1, hi: 2 }, 127), '2');

    const cc = (d1, d2 = 127) => macroListMidi([0xB0, d1, d2]);
    const let_go = (k) => macroListMidi([0x80, k, 0]);
    const eng = installMockEngine();
    try {
        mac.resetMacros(); rng.resetMacroList(); env.setParams({});
        resetUndoState(); resetUndoGroups();
        mac.toggleMacroTarget(0, 0, info({ max: 100 }));
        mac.toggleMacroTarget(0, 0, info({ ioKey: 'res', key: 'res', max: 100 }));
        mac.setMacroValue(0, 127); mac.macroFlush();
        rng.openMacroList(0); ok('it opens', rng.macroListActive());
        eq('full range at first', rng.buildMacroListVM().rows[0].value, '0 > 100');
        cc(72, 128 - 40); cc(71, 40);
        eq('knob 1 sets FROM, knob 2 TO', rng.buildMacroListVM().rows[0].value, '20 > 80');
        eq('the parameter follows the turn', env.params['synth:cutoff'], '20');
        let_go(0);
        cc(globalThis.MoveMainKnob, 1);
        eq('the jog puts it where the macro has it', env.params['synth:cutoff'], '80');
        eq('and moves on', rng.buildMacroListVM().selected, 1);
        env.params['0|synth:res'] = '33';
        cc(71, 10); let_go(0);
        eq('knob 1 on the second', rng.buildMacroListVM().rows[1].value, '5 > 100');
        cc(globalThis.MoveBack);
        ok('Back closes', !rng.macroListActive());
        eq('one the macro did not hold goes back to its own value', env.params['synth:res'], '33');

        const blob = ui.serializeUiState();
        undoOnce();
        eq('undo: the second range', tgt.targetEnds(mac.macroTargets(0)[1]).join(), '0,100');
        eq('only that one', tgt.targetEnds(mac.macroTargets(0)[0]).join(), '20,80');
        undoOnce();
        eq('one step for one touch', tgt.targetEnds(mac.macroTargets(0)[0]).join(), '0,100');
        ui.applyUiState(blob);
        eq('ranges are saved with the Set', tgt.targetEnds(mac.macroTargets(0)[0]).join(), '20,80');

        rng.openMacroList(0);
        cc(119); eq('Delete takes it off', mac.macroTargets(0).map((x) => x.k).join(), 'res');
        ok('the list stays while something is left', rng.macroListActive());
        cc(119); eq('and with nothing: it can add', rng.buildMacroListVM().rows.map((r) => r.name).join(), 'ADD KNOBS,NAME');
        cc(119); ok('there Delete does nothing', rng.macroListActive() && mac.macroTargets(0).length === 0);
        cc(globalThis.MoveBack);
        undoOnce(); eq('undoable', mac.macroTargets(0).length, 1);
        ok('closed, it takes nothing', !cc(71, 1));
        rng.openMacroList(0);
        ok('Play passes', !cc(85));
        ok('pads do not', macroListMidi([0x90, 70, 100]));
        ui.resetUiState();
        ok('a Set change closes it', !rng.macroListActive());
    } finally {
        rng.resetMacroList(); mac.resetMacros();
        uninstallMockEngine(); resetSeqEngine(); resetUndoState(); resetUndoGroups();
    }
}

_log('\nTest: saved with the Set');
{
    mac.resetMacros();
    mac.toggleMacroTarget(4, 2, info({ type: 'enum', options: ['A', 'B'], wiresNames: true }));
    mac.setMacroValue(4, 77);
    mac.setMacroName(4, 'space');
    mac.setMacroLearn(4);
    mac.macroExternalCc(80, 0);
    mac.macroFlush();
    const blob = ui.serializeUiState();
    ui.resetUiState();
    eq('a reset empties them', mac.macroTargets(4).length, 0);
    ui.applyUiState(blob);
    eq('the value comes back', mac.macroValue(4), 77);
    eq('the CC comes back', mac.macroCc(4), 80);
    eq('the name comes back', mac.macroLabel(4), 'SPACE');
    eq('the target comes back', JSON.stringify(mac.macroTargets(4)[0].options), '["A","B"]');
    ui.applyUiState(JSON.stringify({ scale: 0 }));
    eq('a Set from before macros gets the defaults', `${mac.macroCc(4)},${mac.macroTargets(4).length}`, '24,0');
    ok('restoring does not write the params', !mac.macroFlush());
}

_log('\nTest: the MACRO page');
{
    mac.resetMacros();
    mac.toggleMacroTarget(0, 0, info());
    const src = page.macroSource();
    const params = JSON.parse(src.getParam(MACRO_COMPONENT + ':chain_params'));
    eq('eight cells and the picture', params.length, 9);
    eq('named after their first target', params.map((p) => p.short_name).slice(0, 3).join(','), 'CUTOFF,M2,M3');
    src.setParam(MACRO_COMPONENT + ':m3', '64');
    eq('a knob sets its macro', mac.macroValue(2), 64);
    eq('and reads it back', src.getParam(MACRO_COMPONENT + ':m3'), '64');
    mac.resetMacros();
}

}
