/* A frozen track's chain view, and the screen while one is being frozen
 * (seq/frozen-view-vm.ts). Its chain is unloaded behind recorded loops, so
 * there is no module page to draw: the waveform instead. The playhead is
 * painted over it per tick (seq/frozen-playhead.ts). No instruction text: a
 * knob touch or a jog press shows the way out (the big freeze toast). The slot
 * bar stays, so the jog still reaches the MIX slot. An audio clip's take
 * draws dimmed outside the region the clip plays (seq/audio-view.ts).
 *
 * Pure, like every renderer: same inputs, same pixels. */

import type { FrozenViewVM } from '../seq/frozen-view-vm.js';
import { WAVE_BOT, WAVE_TOP, waveSpans } from '../seq/frozen-view-vm.js';
import { fontPrint, fontWidth } from '../font/index.js';
import { drawBankBar, drawHeader, drawTabHeader } from './header.js';
import { W } from './layout.js';

const MARK_GAP = 3;

export function renderFrozenView(vm: FrozenViewVM): void {
    clear_screen();
    const name = vm.name.toUpperCase();
    /* Inverted while it is live: a value under your hand, or the capture. */
    if (vm.held || vm.recording) drawHeader(vm.label + ' ' + vm.tag, name || null, true);
    else drawTabHeader(vm.label.slice(1), vm.tag, name);
    drawBankBar(vm.slot, vm.slotCount);
    if (vm.empty) {
        const t = 'EMPTY CLIP';
        fontPrint(Math.floor((W - fontWidth(t)) / 2), ((WAVE_TOP + WAVE_BOT) >> 1) - 2, t, 1);
        return;
    }
    const r = vm.region, hl = vm.hilite;
    /* What is pressed: its span inverted, the wave dark over it (X9). */
    if (hl) fill_rect(hl[0], WAVE_TOP, hl[1] - hl[0], WAVE_BOT - WAVE_TOP, 1);
    for (let x = 0; x < vm.cols.length; x++) {
        // Outside an audio clip's region: every other column, one rect each.
        if (r && (x < r[0] || x >= r[1]) && (x & 1)) continue;
        const c = hl && x >= hl[0] && x < hl[1] ? 0 : 1;
        for (const [y, h] of waveSpans(vm, x)) fill_rect(x, y, 1, h, c);
    }
    /* Slice starts (X15): a dotted line, each dot the opposite of what is
     * under it, so it reads over the wave and the gaps alike. */
    if (vm.marks) for (const x of vm.marks) {
        const inHl = !!hl && x >= hl[0] && x < hl[1];
        const spans = waveSpans(vm, x);
        for (let y = WAVE_TOP; y < WAVE_BOT; y += MARK_GAP) {
            const onWave = spans.some(([y0, h]) => y >= y0 && y < y0 + h);
            fill_rect(x, y, 1, 1, onWave === inHl ? 1 : 0);
        }
    }
}
