/* master-jump.ts — straight to one place of the master chain (Shift + Step 8:
 * the macros, Shift + Step 11: PUNCH), and back to where that was asked for. */

import { appState, VIEW_BROWSE, VIEW_CHAIN, VIEW_FILE_BROWSE, VIEW_KNOBS } from './state.js';
import { masterDetailActive } from './master-nav.js';
import { closeParamPage, paramPageActive } from '../seq/param-page.js';
import { mixerClose } from '../seq/mixer-page.js';
import { seqState } from '../seq/state.js';

/* Where the last jump came from; null once the user has gone elsewhere. */
let from: { session: boolean; view: number; at: number; detail: boolean; to: number } | null = null;

export function masterPlaceOpen(index: number): boolean {
    return masterDetailActive() && appState.masterChainIndex === index;
}

export function openMasterPlace(index: number): void {
    if (paramPageActive()) closeParamPage();
    mixerClose();
    from = { session: seqState.sessionMode, view: appState.currentView,
             at: appState.masterChainIndex, detail: appState.masterDetail, to: index };
    if (appState.currentView === VIEW_BROWSE || appState.currentView === VIEW_FILE_BROWSE) {
        appState.currentView = from.view = VIEW_CHAIN;
    }
    seqState.sessionMode = true;
    appState.masterChainIndex = index;
    appState.masterDetail = true;
    appState.dirty = true;
}

/** Shift + step: open the place, or, on it, go back. */
export function toggleMasterPlace(index: number): void {
    if (!masterPlaceOpen(index)) { openMasterPlace(index); return; }
    const f = from && from.to === index ? from : null;
    from = null;
    seqState.sessionMode = f ? f.session : true;
    appState.masterDetail = !!f && f.session && f.detail && f.at !== index;
    if (f && f.session) appState.masterChainIndex = f.at;
    appState.dirty = true;
}

/** From the master chain to the selected track's own. */
export function leaveMasterFor(): void {
    from = null;
    seqState.sessionMode = false;
    appState.masterDetail = false;
    if (appState.currentView !== VIEW_KNOBS) appState.currentView = VIEW_CHAIN;
    appState.dirty = true;
}
