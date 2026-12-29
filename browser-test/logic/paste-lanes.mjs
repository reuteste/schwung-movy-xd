/* browser-test/logic/paste-lanes.mjs — automation pasted on another track goes
 * to the same knobs there, and stays behind where there is none (D11).
 * The engine's half (which params a copy moved, the lanes it lands on) is
 * engine/paste_tests.rs. Run by browser-test/logic.mjs. */

import { _log, appState, createModel, eq, ok, portFor, installMockEngine, uninstallMockEngine,
         resetSeqEngine, TRACK_COUNT } from './harness.mjs';

const SYNTH = (values) => ({
    'synth:name': 'Foo', 'synth_module': 'foo',
    'synth:chain_params': JSON.stringify([
        { key: 'cutoff', name: 'Cutoff', type: 'float', min: 0, max: 1 },
        { key: 'steps', name: 'Steps', type: 'int', min: 0, max: 8 },
        { key: 'wave', name: 'Wave', type: 'enum', options: ['saw', 'square', 'noise'] },
    ]),
    'synth:ui_hierarchy': JSON.stringify({ levels: { root: { label: 'Foo', knobs: ['cutoff', 'steps', 'wave'], params: [] } } }),
    'mix': '1,0,0,0,0',
    ...values,
});

export async function run() {
_log('\nTest: automation pasted on another track (D11)');
const { copyButton, onUnit, resetDuplicate } = await import('../../dist/esm/seq/duplicate.js');
const { resetAutomation, assignLane, automationRegistry, laneForParam } = await import('../../dist/esm/seq/automation.js');
const { pastedToast } = await import('../../dist/esm/seq/paste-lanes.js');
const { seqToastText, resetSeqToast } = await import('../../dist/esm/seq/render.js');
const { takeLabelSync, seqCmdFlush, seqEngineTick: tickEngine } = await import('../../dist/esm/seq/engine.js');

const wasModels = appState.trackModels, wasGet = globalThis.shadow_get_param;
const eng = installMockEngine();
try {
    const store = { 1: SYNTH({ 'synth:cutoff': '0.5', 'synth:steps': '4', 'synth:wave': 'square' }) };
    globalThis.shadow_get_param = (slot, key) => store[slot]?.[key] ?? null;
    const fresh = () => {
        resetSeqEngine(); resetAutomation(); resetDuplicate(); resetSeqToast(); takeLabelSync();
        appState.trackModels = Array.from({ length: TRACK_COUNT }, (_, t) => [createModel(portFor(t), 'synth')]);
        eng.ops.length = 0;
        for (const k of Object.keys(eng.params)) delete eng.params[k];
    };
    const boot = () => { for (let i = 0; i < 6; i++) tickEngine(); };
    const paste = (kind, lanes, from, to) => {
        fresh(); boot();
        eng.params['cblanes:' + (kind === 'clip' ? 'clip' : 'step')] = lanes;
        copyButton(true); onUnit(from); onUnit(to); copyButton(false);
        seqCmdFlush();
        return eng.ops.filter((o) => /^(clippaste|pst|alabel|abase) /.test(o));
    };
    const clip = (track, slot) => ({ kind: 'clip', track, slot });

    /* The track was never opened: its params are read for the paste. */
    eq('a knob that track has gets a lane there, at its own value',
        paste('clip', '3 synth:cutoff', clip(0, 0), clip(1, 2)).join(' | '),
        'alabel 1 0 synth:cutoff | abase 1 0 64 | clippaste 1 2 1 3 0');
    eq('the lane is bound to it', eng.params['ch1:lane'], '0|f|0|1|synth:cutoff');
    ok('and the lanes are read back', takeLabelSync());
    eq('nothing is missing', seqToastText(), 'Pasted');

    paste('clip', '0 synth:wave', clip(0, 0), clip(1, 2));
    eq('a list is read and bound by name', eng.params['ch1:lane'], '0|n|synth:wave|saw|square|noise');
    eq('at the entry it is on', automationRegistry()[1][0].type, 'enum');

    eq('what that track has not stays behind',
        paste('clip', '0 synth:cutoff.4 fx1:mix.5 synth:drive', clip(0, 0), clip(1, 2)).at(-1),
        'clippaste 1 2 1 0 0');
    eq('and is named', seqToastText(), 'Pasted without mix +1');

    fresh(); boot();
    assignLane(1, 1, { gi: 0, key: 'x', ioKey: 'x', target: 'fx1', value: 0, min: 0, max: 1, type: 'float' }, () => true);
    assignLane(1, 1, { gi: 0, key: 'cutoff', ioKey: 'cutoff', target: 'synth', value: 0, min: 0, max: 1, type: 'float' }, () => true);
    seqCmdFlush(); eng.ops.length = 0;
    eng.params['cblanes:step'] = '7 synth:cutoff';
    copyButton(true); onUnit({ kind: 'step', track: 0, step: 2 }); onUnit({ kind: 'step', track: 1, step: 9 }); copyButton(false);
    seqCmdFlush();
    eq('a lane it has already is used', eng.ops.filter((o) => /^(pst|alabel)/.test(o)).join(' | '), 'pst 1 9 1 7 1');

    eq('a full track leaves it behind', (() => {
        fresh(); boot();
        for (let i = 0; i < automationRegistry()[1].length; i++)
            assignLane(1, 1, { gi: 0, key: 'p' + i, ioKey: 'p' + i, target: 'fx1', value: 0, min: 0, max: 1, type: 'float' }, () => true);
        seqCmdFlush(); eng.ops.length = 0;
        eng.params['cblanes:clip'] = '0 synth:cutoff';
        copyButton(true); onUnit(clip(0, 0)); onUnit(clip(1, 0)); copyButton(false);
        seqCmdFlush();
        return [eng.ops.find((o) => o.startsWith('clippaste')), laneForParam(1, 'synth:cutoff'), seqToastText()].join(' | ');
    })(), 'clippaste 1 0 1 | -1 | Pasted without cutoff');

    eq('on its own track it is pasted as it is',
        paste('clip', '3 synth:cutoff', clip(1, 0), clip(1, 2)).join(' | '), 'clippaste 1 2');
    eq('a copy without automation too',
        paste('clip', '', clip(0, 0), clip(1, 2)).join(' | '), 'clippaste 1 2');
    eq('an empty track takes the notes only',
        paste('clip', '3 synth:cutoff', clip(0, 0), clip(5, 2)).join(' | '), 'clippaste 5 2 1');

    ok('a long name is cut to the screen', pastedToast(['a_very_long_parameter_name', 'b']).endsWith(' +1'));
} finally {
    copyButton(false);
    resetDuplicate(); resetAutomation(); resetSeqToast(); takeLabelSync();
    appState.trackModels = wasModels;
    if (wasGet) globalThis.shadow_get_param = wasGet; else delete globalThis.shadow_get_param;
    uninstallMockEngine(); resetSeqEngine();
}
}
