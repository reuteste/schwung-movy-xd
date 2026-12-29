/* What the module and file browsers show, as data (renderer/list-view.ts).
 *
 * The loaded module comes from the slot's live model, not from what the
 * browser read when it opened. */

import { CHAIN_SLOTS, MASTER_FX_SLOTS } from '../chain/config.js';
import type { FileBrowserState } from '../app/state.js';
import type { ListVM } from '../renderer/list-view.js';
import type { SlotIcon } from '../renderer/slot-icons.js';
import { browserState } from './state.js';

type LoadedModule = { getModuleId(): string; getModuleName(): string };

function iconFor(type: string | undefined): SlotIcon {
    return type === 'sound_generator' ? 'synth' : type === 'midi_fx' ? 'midi' : 'effect';
}

export function buildBrowseVM(model: LoadedModule | null | undefined): ListVM {
    const { modules, browseIndex, componentKey } = browserState;
    const slot = [...CHAIN_SLOTS, ...MASTER_FX_SLOTS].find((s) => s.componentKey === componentKey);
    const id = model?.getModuleId() ?? '';
    const loaded = modules.findIndex((m) => m.id === id);
    return {
        tab: slot?.label ?? 'MODULE', name: modules[loaded]?.name ?? model?.getModuleName() ?? '',
        large: true, icon: iconFor(slot?.expectedType),
        rows: modules.map((m, i) => ({ name: m.name, sign: i === loaded ? 'here' as const : undefined })),
        selected: browseIndex, empty: 'NO MODULES FOUND',
        hints: modules.length ? [['CLICK', 'LOAD'], ['BACK', 'CANCEL']] : [['BACK', 'CANCEL']],
    };
}

/** The file browser: the folder's name in the tab, folders first, the loaded
 *  file marked. */
export function buildFileBrowseVM(st: FileBrowserState): ListVM {
    const item = st.items[st.selectedIndex];
    return {
        tab: st.currentDir.slice(st.currentDir.lastIndexOf('/') + 1) || '/',
        rows: st.items.map((it) => ({ name: it.name, sign: it.isDir ? 'folder' as const
            : it.path === st.loadedPath ? 'here' as const : undefined })),
        selected: st.selectedIndex, empty: 'NO FILES',
        hints: item ? [['CLICK', item.isDir ? 'OPEN' : 'LOAD'], ['BACK', 'CANCEL']] : [['BACK', 'CANCEL']],
    };
}
