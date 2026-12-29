/* browser-test/logic/clip-map.mjs — the clip's steps on the Clip Parameters
 * page: which steps are drawn, what LEN cuts off, the header's words, and that
 * the picture stays in the page's free rows for every loop there is.
 *
 * Run by browser-test/logic.mjs.
 */

import { appState, eq, ok, _log } from './harness.mjs';

export async function run() {
    const { buildClipMapVM, clipLengthLabel, clipMapSig } = await import('../../dist/esm/seq/clip-map-vm.js');
    const { renderClipMap } = await import('../../dist/esm/renderer/clip-map-view.js');
    const { seqState, resetSeqState, occToggleStep } = await import('../../dist/esm/seq/state.js');
    const { audioOccFromHex, resetAudioOcc } = await import('../../dist/esm/seq/audio-occ.js');
    const { resetTrackTypes, setTrackType } = await import('../../dist/esm/track/track-type.js');
    const { fontWidth } = await import('../../dist/esm/font/index.js');
    const { tabWidth } = await import('../../dist/esm/renderer/kit.js');
    const clip = (start, len, steps) => {
        resetSeqState(); resetAudioOcc();
        seqState.loopStart = start; seqState.lenSteps = len;
        for (const s of steps) occToggleStep(s);
    };
    const hitsOf = (vm) => [...vm.hits].flatMap((h, i) => (h ? [i] : [])).join();

    _log('\nclip map: what is drawn');
    {
        clip(0, 0, []);
        eq('no clip: nothing', buildClipMapVM(0), null);
        clip(0, 16, [0, 6]);
        let vm = buildClipMapVM(0);
        eq('one bar', [vm.total, hitsOf(vm), vm.label].join(' '), '16 0,6 1 BAR');
        clip(0, 24, [0, 23, 24, 30]);
        vm = buildClipMapVM(0);
        eq('notes LEN cuts off still show', [vm.total, hitsOf(vm), vm.label].join(' '), '32 0,23,24,30 1 BAR + 8');
        clip(32, 16, [4, 40]);
        vm = buildClipMapVM(0);
        eq('a loop later in the clip', [vm.start, vm.total, hitsOf(vm), vm.label].join(' '), '32 48 4,40 1 BAR');
        clip(0, 256, [255]);
        eq('the longest clip', buildClipMapVM(0).total, 256);
    }

    _log('\nclip map: the header');
    {
        eq('lengths in words', [1, 5, 16, 24, 64, 241].map(clipLengthLabel).join('|'), '1 STEP|5 STEPS|1 BAR|1 BAR + 8|4 BARS|15 BARS+1');
        const room = 128 - 2 - tabWidth('CLIP PARAMETERS');
        const wide = Array.from({ length: 256 }, (_, i) => i + 1).filter((n) => fontWidth(clipLengthLabel(n)) > room);
        eq('every length fits beside the tab', wide.join(), '');

        const saved = appState.trackModels;
        appState.trackModels = [[null, null, { getDrumCurrentPad: () => 5 }]];
        clip(0, 32, [4]);
        eq('no watched lane: the length', buildClipMapVM(0).label, '2 BARS');
        seqState.watchLane = 40;
        eq('a drum track names the pad shown', buildClipMapVM(0).label, 'PAD 5');
        setTrackType(0, 'audio');
        audioOccFromHex('08' + '00'.repeat(31));
        const vm = buildClipMapVM(0);
        eq('an audio clip: every event, and its length', hitsOf(vm) + ' ' + vm.label, '4 2 BARS');
        resetTrackTypes(); resetAudioOcc();
        appState.trackModels = saved;
    }

    _log('\nclip map: repaints when the clip changes');
    {
        clip(0, 16, [0]);
        const a = clipMapSig(0);
        eq('nothing moved: same', clipMapSig(0), a);
        occToggleStep(9);
        ok('a step entered', clipMapSig(0) !== a);
        const b = clipMapSig(0);
        seqState.loopStart = 16;
        ok('the loop moved', clipMapSig(0) !== b);
    }

    _log('\nclip map: the picture');
    {
        const prev = globalThis.fill_rect;
        let fb, rects, off;
        const draw = () => {
            fb = new Uint8Array(128 * 64); rects = 0; off = 0;
            globalThis.fill_rect = (x, y, w, h, c) => {
                rects++;
                if (x < 0 || x + w > 128 || y < 35 || y + h > 57 || w < 1 || h < 1) off++;
                for (let b = y; b < y + h; b++) for (let a = x; a < x + w; a++) fb[b * 128 + a] = c;
            };
            renderClipMap(buildClipMapVM(0));
            globalThis.fill_rect = prev;
        };
        const lit = (x0, x1) => { let n = 0; for (let y = 35; y < 57; y++) for (let x = x0; x < x1; x++) n += fb[y * 128 + x]; return n; };
        clip(0, 24, [2, 26]); draw();
        eq('a note in the loop is solid', lit(8, 12), 39);
        ok('one outside it is dots', lit(104, 108) > 6 && lit(104, 108) < 20);
        eq('an empty beat is taller than an empty step', [lit(16, 20), lit(20, 24)].join(), '9,3');

        const all = Array.from({ length: 256 }, (_, i) => i);
        let worst = 0, outside = 0;
        for (const steps of [[], all, all.filter((s) => s % 3 === 0)]) {
            for (let start = 0; start < 256; start += 16) for (const len of [1, 7, 16, 24, 64, 100, 256]) {
                if (start + len > 256) continue;
                clip(start, len, steps); draw();
                worst = Math.max(worst, rects); outside += off;
            }
        }
        eq('always inside the free rows (35-56)', outside, 0);
        ok(`never more than 400 rects (${worst})`, worst <= 400);
        resetSeqState(); resetAudioOcc();
    }
}
