/* gear-door.ts — the click that swaps a track's module: the module browser, or
 * the list of devices on an EXT track's synth. */

import { openBrowser } from '../browser/handler.js';
import type { ChainSlot } from '../chain/config.js';
import { trackIsExt } from '../track/track-type.js';
import { openGearList } from './gear-list.js';

export function browseChainSlot(slot: ChainSlot, track: number, reload: () => void): void {
    if (slot.componentKey === 'synth' && trackIsExt(track)) openGearList(track);
    else openBrowser(slot, track, reload);
}
