/* The BACKUPS page: a scrolled list of this Set's kept versions, and the one
 * gesture that puts one back. A restore replaces live work, so it asks first.
 *
 * The Set's uuid arrives as an argument rather than being read here: this
 * module would otherwise import the set lifecycle. */

import { appState, VIEW_VERSIONS } from '../app/state.js';
import { openParamPage } from './param-page.js';
import { refreshVersionRows, versionRows } from './version-wire.js';
import { restoreVersion } from './version-restore.js';
import { agoLabel } from './versions-page-vm.js';
import { listAsk, listMove, listOpened } from './list-input.js';

export const versionsPageState = {
    selected: 0,
};

export function versionsPageActive(): boolean {
    return appState.currentView === VIEW_VERSIONS;
}

export function openVersionsPage(): void {
    resetVersionsPage();
    listOpened();
    /* Once, here: the page's viewmodel is rebuilt every frame and must not buy
     * an engine read per repaint. */
    refreshVersionRows();
    openParamPage(VIEW_VERSIONS);
}

export function resetVersionsPage(): void {
    versionsPageState.selected = 0;
}

export function versionsPageJog(delta: number): void {
    versionsPageState.selected = listMove(versionsPageState.selected, versionRows().length, delta);
}

/** Jog click asks; the yes asks the engine for the restore. The reload follows
 *  when it answers (`restoreTick`). */
export function versionsPageClick(uuid: string): void {
    const rec = versionRows()[versionsPageState.selected];
    if (!rec) return;
    /* The note is the honest half: Schwung's own four track slots live in
     * Move's set file, which movy cannot write. */
    listAsk({ verb: 'RESTORE', name: agoLabel(rec.ms, Date.now()), note: 'SCHWUNG SLOTS NOT INCLUDED',
              run: () => restoreVersion(uuid, rec.n), live: versionsPageActive });
}
