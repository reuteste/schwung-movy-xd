/* browser-test/logic/mono-screen.mjs — the screen of a MONO track's line
 * (seq/line-vm.ts, line-walk.ts, line-screen.ts): when it is up, where the
 * little figure is, and that a moving figure repaints its own rows only.
 *
 * Run by browser-test/logic.mjs.
 */

import { ok, eq, _log, installMockEngine, uninstallMockEngine, resetSeqEngine, appState } from './harness.mjs';

export async function run() {

_log('\nlogic: MONO screen');

const mp = await import('../../dist/esm/keyboard/mono-pads.js');
const line = await import('../../dist/esm/seq/line.js');
const { lineScreenActive, buildLineVM } = await import('../../dist/esm/seq/line-vm.js');
const { walk } = await import('../../dist/esm/seq/line-walk.js');
const { drawLineScreen, lineScreenTick, resetLineScreen } = await import('../../dist/esm/seq/line-screen.js');
const cs = await import('../../dist/esm/seq/chosen-step.js');
const se = await import('../../dist/esm/seq/step-edit.js');
const tt = await import('../../dist/esm/track/track-type.js');
const { seqState, resetSeqState } = await import('../../dist/esm/seq/state.js');
const { VIEW_CHAIN, VIEW_KNOBS, VIEW_SETS } = await import('../../dist/esm/app/state.js');

const PAD_MIN = 68, ON = 23, t = 0;
const touch = (at) => { mp.monoPadPress(PAD_MIN + ON, ON, t, false, at); mp.monoPadRelease(PAD_MIN + ON, at); };
const view = appState.currentView, rect = globalThis.fill_rect;

function setUp(list, len = 16) {
    resetSeqState(); mp.resetMonoPads(); cs.resetChosenStep(); resetLineScreen();
    appState.activeTrack = { index: t };
    appState.currentView = VIEW_CHAIN;
    seqState.lenSteps = len;
    line.seedLineForTest(list);
}

installMockEngine();
try {
    tt.resetTrackTypes();
    tt.setTrackType(t, 'mono');

    _log('\nTest: up while an upper pad is touched, and two seconds after');
    {
        setUp('0.60.100.24.0.1');
        ok('not by itself', !lineScreenActive(1000));
        touch(1000);
        ok('a touch brings it', lineScreenActive(1000) && lineScreenActive(2999));
        ok('for two seconds', !lineScreenActive(3000));
        mp.monoPadPress(PAD_MIN + 16, 16, t, false, 3000);
        ok('as long as the pad is held', lineScreenActive(9000));
        mp.monoAway();
        ok('a knob brings its page back at once', !lineScreenActive(9000));
        mp.monoPadRelease(PAD_MIN + 16, 9000);
        ok('letting go of the pad does not bring the line again', !lineScreenActive(9001));
        touch(9100);
        ok('the next touch does', lineScreenActive(9100));
        appState.currentView = VIEW_KNOBS;
        ok('on a module page, too', lineScreenActive(9100));
        appState.currentView = VIEW_SETS;
        ok('not over a list', !lineScreenActive(9100));
        appState.currentView = VIEW_CHAIN;
        seqState.sessionMode = true;
        ok('not in Session view', !lineScreenActive(9100));
        seqState.sessionMode = false; seqState.loopMode = true;
        ok('nor over the notes of Loop mode', !lineScreenActive(9100));
        seqState.loopMode = false;
        tt.setTrackType(t, 'instr');
        ok('nor on another type of track', !lineScreenActive(9100));
        tt.setTrackType(t, 'mono');
    }

    _log('\nTest: a held step keeps it up');
    {
        setUp('0.60.100.24.0.1');
        se.resetStepEdit();
        const ticks = (from, to) => { for (let at = from; at <= to; at += 10) mp.monoTick(t, at); };
        se.editStepDown(4); ticks(1000, 1100);
        ok('a step alone does not bring it', !lineScreenActive(1100));
        se.editStepUp(4);
        touch(2000); se.editStepDown(4); ticks(2010, 9000);
        ok('up as long as the step is held', lineScreenActive(9000));
        mp.monoKnobTouched();
        ok('a finger on a knob does not take it away', lineScreenActive(9000));
        se.editStepUp(4); ticks(9010, 10999);
        ok('two seconds more after it', lineScreenActive(10999) && !lineScreenActive(11000));
        touch(12000); se.editStepDown(4); ticks(12010, 13000);
        mp.monoAway(); ticks(13010, 14000);
        ok('a turn takes it away, and the held step does not bring it back', !lineScreenActive(14000));
        se.editStepUp(4);
        touch(15000); mp.monoKnobTouched();
        ok('with no step held a finger is enough', !lineScreenActive(15000));
        se.resetStepEdit();
    }

    _log('\nTest: the blocks');
    {
        setUp('0.60.127.24.1.1,1.72.100.6.0.1,4.60.100.60.0.3', 12);
        const vm = buildLineVM(0), c = vm.cells;
        ok('a higher note stands higher', c[1].y < c[0].y);
        ok('accent, short and roll', c[0].accent && c[1].short && c[4].roll === 3);
        eq('a tie starts at the note before', c[1].tieFrom, c[0].y);
        ok('a held note goes on over the empty step', c[5].y === c[4].y && !c[5].on && c[7].y === null);
        eq('nothing outside the loop', c[12], null);
        seqState.clipTranspose = 12;
        eq('the note as it is heard', buildLineVM(0).note, 'C5');
        seqState.barOffset = 1;
        ok('a bar outside the loop is empty', buildLineVM(0).cells.every((q) => q === null) && buildLineVM(0).figure === null);
        setUp('');
        ok('no notes: it says so, and nothing is out of place', buildLineVM(0).empty && buildLineVM(0).figure.y === 37);
    }

    _log('\nTest: the figure plays the line');
    {
        setUp('0.60.100.24.0.1,4.67.100.24.0.1,5.65.100.72.0.1');
        eq('it stands on what sounds', walk(0.3).x, 0);
        ok('crouching just after it landed', walk(0.1).low && !walk(0.3).low);
        const mid = walk(2.2);
        ok('it hops to the next note', mid.k > 0 && mid.k < 1 && mid.a === 0 && mid.b === 4 && mid.jump > 0);
        ok('it gets there', Math.abs(walk(3.999).x - 4) < 0.01);
        eq('it walks along a held note', walk(6.4).x, 6.4);
        const over = walk(14);
        ok('over the end of the loop to the first note', over.b === 0 && over.x > 8 && over.x < 16.01);
        setUp('4.60.100.24.0.1');
        ok('one note: from it to itself', walk(12).a === 4 && walk(12).b === 4);
        ok('before it: still hopping from the last round', walk(2).b === 4 && walk(2).x < 4);
        setUp('');
        eq('no line, no figure', walk(3), null);
        setUp('0.60.100.24.1.1,1.67.100.24.0.1');
        eq('a tie is walked, not hopped', walk(0.9).jump, 0);
    }

    _log('\nTest: it waits on the chosen step, and hops to another');
    {
        setUp('0.60.100.24.0.1,8.60.100.24.0.1');
        eq('on the first', buildLineVM(1000).figure.xs[0], 4);
        cs.chooseStep(8);
        buildLineVM(1100);
        const half = buildLineVM(1185).figure, there = buildLineVM(1400).figure;
        ok('on its way', half.xs[0] > 4 && half.xs[0] < 68 && half.y < there.y);
        eq('there', there.xs[0], 68);
        ok('a clock set back does not throw it off', Number.isFinite(buildLineVM(10).figure.y));
    }

    _log('\nTest: what a moving figure costs');
    {
        setUp('0.60.100.24.0.1,4.67.100.24.0.1,8.65.127.24.0.4,12.60.100.24.0.1');
        let rects = 0, top = 99, low = -1;
        globalThis.fill_rect = (x, y, w, h) => { rects++; top = Math.min(top, y); low = Math.max(low, y + h); };
        seqState.playing = true; seqState.posTick = 0;
        drawLineScreen(1000);
        rects = 0; top = 99; low = -1;
        seqState.posTick = 40;
        eq('not before the next frame is due', [lineScreenTick(1010), rects].join(), 'false,0');
        eq('then its rows', lineScreenTick(1040), false);
        ok('only its rows', rects > 0 && top >= 8 && low <= 40);
        ok(`few rects (${rects})`, rects < 120);
        rects = 0;
        lineScreenTick(1080);
        eq('nothing while nothing moves', rects, 0);
        seqState.lenSteps = 16; cs.chooseStep(4);
        eq('another step: the whole screen', lineScreenTick(1120), true);
    }
} finally {
    globalThis.fill_rect = rect;
    appState.currentView = view;
    tt.resetTrackTypes(); mp.resetMonoPads(); cs.resetChosenStep(); resetLineScreen(); line.resetLine();
    resetSeqState(); uninstallMockEngine(); resetSeqEngine();
}
}
