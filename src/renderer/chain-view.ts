import type { ViewModel } from '../types/viewmodel.js';
import { fontWidth } from '../font/index.js';
import { drawHeader, drawBankBar, drawTabHeader, PAD_ICON_W, padIconShown } from './header.js';
import { drawEmptySlot, drawHintBar, drawHints, fitText, tabWidth } from './kit.js';
import { W } from './layout.js';
import { CHAIN_SLOTS, isVirtualSlot, type ChainSlot } from '../chain/config.js';
import type { PageChrome } from './schwung-page-chrome.js';
import { drawPageFooter } from './schwung-footer.js';

/* `slots` is the chain being drawn — a track's or the master's. It used to be
 * CHAIN_SLOTS unconditionally, which drew the track chain's five dots over the
 * master's four slots. */
export function renderChainView(vm: ViewModel, chainIndex: number, jogTouched: boolean, trackLabel: string,
                                slotLabel?: string, slots: ChainSlot[] = CHAIN_SLOTS,
                                body: () => void = () => {}, chrome?: PageChrome): void {
    clear_screen();

    const slot = slots[chainIndex] ?? slots[0];
    const effectiveSlotLabel = slotLabel ?? slot.label;
    const virtual = isVirtualSlot(slots[chainIndex]);
    /* The tab is a track's number alone; the master's is its name. */
    const tab = trackLabel.replace(/^T(?=\d)/, '');

    if (vm.isEmpty) {
        drawTabHeader(tab, effectiveSlotLabel, 'EMPTY');
        if (vm.stepPagePresent) {
            const sel = vm.stepPageSelected ? 0 : chainIndex + 1;
            drawBankBar(sel, slots.length + 1, true);
        } else {
            drawBankBar(chainIndex, slots.length);
        }
        /* The hint stands here all the time, so a touched jog adds none. */
        drawEmptySlot(17, true);
        drawHints([['CLICK', 'ADD MODULE']], 44);
        return;
    }

    /* Same precedence as the module page: the held param's readout is the
     * page's own. */
    if (chrome?.header) {
        drawHeader(chrome.header.left, chrome.header.right, chrome.header.inverted);
    } else {
        /* A voice page carries the same pad-grid icon it does on the module
         * page: this view shows that page's knobs, so which voice they belong
         * to is the same question here. */
        const showIcon = padIconShown(vm, chrome);
        const room = W - 2 - tabWidth(tab) - (showIcon ? PAD_ICON_W : 0);
        /* A DECLARED RACK NAMES THE PAD, not the module. The module's name is
         * already the one thing this view's bank bar and slot dots are about,
         * while WHICH DRUM the knobs below belong to is otherwise unsayable —
         * reported from the device as a header that just read "T4 Voice-POC"
         * however many pads you moved through. Falls back to the module name
         * the moment the module has not declared one. */
        /* A virtual slot (the LFO) has no module to name — this end names the
         * PAGE, Schwung's own label (LFO 1 / LFO 2, SP-60). */
        const right = fitText((virtual && chrome?.pageLabel) || vm.drumPadName || vm.moduleName, room);
        /* The slot beside the tab, only where it fits WHOLE and says something
         * the right-hand end does not. */
        const slotFits = fontWidth(effectiveSlotLabel) + 4 + fontWidth(right) <= room;
        const left = !virtual && slotFits && effectiveSlotLabel !== right ? effectiveSlotLabel : '';
        drawTabHeader(tab, left, right, showIcon ? { count: vm.drumPadCount, pad: vm.drumCurrentPad } : null);
    }

    /* THIS BAR STAYS, GRID OR NOT. It counts CHAIN SLOTS, and on this view the
     * jog moves chain slots — `setChainIndex`, never a page owner — so it
     * is live and it is the only thing saying which fx slot you are on.
     * Schwung is asked not to draw a bank bar (see schwung-page.ts) precisely
     * so this one is the only one. */
    if (vm.stepPagePresent) {
        const sel = vm.stepPageSelected ? 0 : chainIndex + 1;
        drawBankBar(sel, slots.length + 1, true);
    } else {
        drawBankBar(chainIndex, slots.length);
    }
    /* THE CHAIN VIEW DRAWS THE KNOB BODY TOO — movy opens on this view. */
    body();

    if (jogTouched) drawHintBar(virtual ? [['CLICK', 'EDIT LFOS']] : [['SHIFT+CLICK', 'SWAP'], ['CLICK', 'OPEN']]);
    /* Only ever the click pair here — the jog moves chain slots, not Schwung's
     * pages, so no jog verb is offered (`clickOnlyFooter`). */
    else if (chrome?.footer?.length) drawPageFooter(chrome.footer);
}
