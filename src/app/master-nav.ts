/* master-nav.ts — where the jog and ◀ ▶ are in the master chain, which Session
 * view shows: on its row of places, or drilled into one place's pages. */

import { appState, VIEW_BROWSE, VIEW_FILE_BROWSE } from './state.js';
import { pageOwnerOf } from './page-owner.js';
import { LAST_MASTER_INDEX } from '../chain/config.js';
import { paramPageActive } from '../seq/param-page.js';
import { mixerPageActive } from '../seq/mixer-page.js';
import { seqState } from '../seq/state.js';

export function masterModel() { return appState.masterFxModels[appState.masterChainIndex]; }

/** The master chain is what the screen shows: Session view, with no browser,
 *  page or mixer over it. */
export function masterOnScreen(): boolean {
    return seqState.sessionMode && !paramPageActive() && !mixerPageActive()
        && appState.currentView !== VIEW_BROWSE && appState.currentView !== VIEW_FILE_BROWSE;
}
export function masterDetailActive(): boolean { return masterOnScreen() && appState.masterDetail; }
export function masterGridActive(): boolean { return masterOnScreen() && !appState.masterDetail; }

/** ◀ or ▶ (or a turn): the next place, or the next page of the one drilled into. */
export function masterStep(dir: number): void {
    if (appState.masterDetail) pageOwnerOf(masterModel()).changePage(dir);
    else appState.masterChainIndex = Math.max(0, Math.min(LAST_MASTER_INDEX, appState.masterChainIndex + dir));
}

/** Where ◀ ▶ stand and how far they reach, for their lights. */
export function masterArrows(): { at: number; last: number } {
    if (!masterOnScreen()) return { at: 0, last: 0 };
    if (!appState.masterDetail) return { at: appState.masterChainIndex, last: LAST_MASTER_INDEX };
    const o = pageOwnerOf(masterModel());
    return { at: o.pageIndex, last: Math.max(0, o.pageCount - 1) };
}
