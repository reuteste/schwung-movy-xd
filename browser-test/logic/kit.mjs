/* browser-test/logic/kit.mjs — movy's shared chrome (src/renderer/kit.ts): what
 * has to FIT, and the rules a screenshot cannot state.
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, ok, _log } from './harness.mjs';

/* Every rect a draw makes, as [x, y, w, h, colour]. */
function rects(draw) {
    const out = [], prev = globalThis.fill_rect;
    globalThis.fill_rect = (...r) => { out.push(r); };
    try { draw(); } finally { globalThis.fill_rect = prev; }
    return out;
}
const inside = (rs) => rs.length > 0
    && rs.every(([x, y, w, h]) => x >= 0 && y >= 0 && w >= 0 && h >= 0 && x + w <= 128 && y + h <= 64);

export async function run() {
    _log('\nkit:');
    const kit = await import('../../dist/esm/renderer/kit.js');
    const { drawTabHeader } = await import('../../dist/esm/renderer/header.js');
    const { drawActionToast } = await import('../../dist/esm/renderer/overlay.js');
    const { numberChange, drawUndoOverlay } = await import('../../dist/esm/renderer/undo-overlay.js');
    const { drawVolumeOverlay } = await import('../../dist/esm/renderer/volume-overlay.js');
    const { drawLeaveModal } = await import('../../dist/esm/renderer/leave-modal-view.js');
    const { renderLoadingView } = await import('../../dist/esm/renderer/loading-view.js');
    const { fontWidth } = await import('../../dist/esm/font/index.js');

    /* ── hints fit the screen ────────────────────────────────────────────── */
    const bars = {
        'chain': [['SHIFT+CLICK', 'SWAP'], ['CLICK', 'OPEN']],
        'keys': [['L/R', 'OCT'], ['U/D', 'SEMI'], ['S+L', 'MOD']],
        'backups confirm': [['CLICK', 'RESTORE'], ['BACK', 'CANCEL']],
        'macro ranges': [['KNOB 1', 'FROM'], ['KNOB 2', 'TO']],
        /* The longest assign prompt (lfo/assign-mode.ts). */
        'assign': [['CLICK', 'REMOVE FROM <MACRO8>']],
    };
    for (const [name, hints] of Object.entries(bars)) {
        ok('hints fit: ' + name, kit.hintsWidth(hints) <= 128);
        ok('...and stay on the screen: ' + name, inside(rects(() => kit.drawHintBar(hints))));
    }
    /* A key is a cap on dark ground; a message is an inverted band. */
    const lead = (f) => rects(f)[0];
    eq('an action clears the band', lead(() => drawActionToast('CLICK: MODULATE <LFO1>'))[4], 0);
    eq('a message fills it', lead(() => drawActionToast('SAVED'))[4], 1);

    /* ── the header gives the right-hand end its room ────────────────────── */
    const long = 'A MODULE NAME THAT NEVER ENDS AT ALL';
    for (const [tab, right] of [['1', 'MAIN'], ['16', 'A LONG PAGE NAME'], ['MASTER', 'RETURNS']]) {
        const from = 128 - 2 - fontWidth(right);
        const spill = rects(() => drawTabHeader(tab, long, right))
            .filter(([x, , w]) => x < from && x + w > from - 3);
        eq('the name stops short of ' + right, spill.length, 0);
    }

    /* A master effect's own page is the master's, whichever track is active. */
    {
        const { renderKnobsView } = await import('../../dist/esm/renderer/knob-view.js');
        const vm = { moduleName: 'REVERB', drumPadName: '', drumPadCount: 0 };
        const tabOf = (slot) => rects(() => renderKnobsView(vm, false, slot))[0][2];
        eq('a track page: its number in the tab', tabOf(11), fontWidth('12') + 5);
        eq('a master page: MASTER in the tab', tabOf('MASTER'), fontWidth('MASTER') + 5);
    }

    /* ── lists ───────────────────────────────────────────────────────────── */
    eq('no scrollbar while every row shows',
        rects(() => kit.drawScrollbar(11, { first: 0, visible: 6, count: 6 })).length, 0);
    const thumb = (first) => rects(() => kit.drawScrollbar(11, { first, visible: 6, count: 200 })).at(-1);
    eq('the thumb starts at the top', thumb(0)[1], 11);
    eq('and ends at the bottom', thumb(194)[1] + thumb(194)[3], 11 + 6 * 7 - 1);
    ok('text ends clear of the scrollbar', kit.listRight({ first: 0, visible: 6, count: 7 }) <= 124);

    /* ── undo: numbers big, everything else in words ─────────────────────── */
    eq('one number', JSON.stringify(numberChange('T1: 16 -> 9')), JSON.stringify({ target: 'T1', from: '16', to: '9' }));
    eq('without a target', numberChange('-3 -> +2.5')?.target, '');
    eq('a module swap is words', numberChange('T1: wurl -> plaits'), null);
    eq('a count is words', numberChange('T2 CLIP 3: 12 NOTES'), null);
    for (const detail of ['T1: 0.42 -> 0.31', 'T16: -12.55 -> -10.25', 'T1: 1/16 -> 1/32',
                          'T2 CLIP 3: A VERY LONG SAMPLE FILE NAME.WAV', '']) {
        ok('undo stays on the screen: ' + (detail || 'no detail'), inside(rects(() =>
            drawUndoOverlay({ head: 'UNDO', verb: 'CLEAR AUTOMATION', detail }))));
    }

    /* ── panels stay on the screen ───────────────────────────────────────── */
    for (const [value, frac] of [[0, 0], [4, 1], [1, 0.8]]) {
        ok('volume at ' + value, inside(rects(() =>
            drawVolumeOverlay({ title: 'T16 VOLUME', value, frac, unityFrac: 0.8 }))));
    }
    ok('master volume, unity at the end', inside(rects(() =>
        drawVolumeOverlay({ title: 'MASTER VOLUME', value: 1, frac: 1, unityFrac: 1 }))));
    ok('the leave dialog', inside(rects(() => drawLeaveModal(['Background', 'Close Movy XD'], 0))));
    ok('...with a note', inside(rects(() =>
        drawLeaveModal(['Background', 'Close Movy XD'], 1, 'Leave Movy XD?', 'Playback will stop'))));

    /* ── the splash's cells follow the count ─────────────────────────────── */
    globalThis.clear_screen = globalThis.clear_screen ?? (() => {});
    for (const [loaded, total] of [[0, 1], [3, 8], [16, 16], [7, 120], [120, 120], [9, 8]]) {
        ok('splash ' + loaded + '/' + total, inside(rects(() =>
            renderLoadingView('settling', '', { step: 'modules', loaded, total }))));
    }
}
