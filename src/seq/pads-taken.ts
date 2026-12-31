/* pads-taken.ts — screens that take every pad press for themselves.
 *
 * The UI drops the press there, but the engine plays pads by itself on the
 * audio thread and cannot see a screen: track/pad-route.ts asks here and takes
 * the pads back for as long as one of these is up. The rename keyboard was the
 * one that was missing, and a pad sounded under it. */

import { gearListActive } from '../gear/gear-list.js';
import { macroListActive } from '../macro/macro-ranges.js';
import { textEntryActive } from '../renderer/text-entry-lib.js';
import { stemsModalActive } from './stems-modal.js';
import { trackMenuActive } from './track-menu.js';

export function padsTaken(): boolean {
    return trackMenuActive() || gearListActive() || textEntryActive() || macroListActive() || stemsModalActive();
}
