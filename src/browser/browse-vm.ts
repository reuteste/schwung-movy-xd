/* What the module browser's screen shows, as data (renderer/browse-view.ts).
 *
 * The loaded module comes from the slot's live model, not from what the
 * browser read when it opened. */

import { CHAIN_SLOTS, MASTER_FX_SLOTS } from '../chain/config.js';
import type { SlotIcon } from '../renderer/slot-icons.js';
import { browserState } from './state.js';

export interface BrowseVM {
    /** The chain place being filled: SYNTH, FX 1, SEND 2. */
    slot: string;
    icon: SlotIcon;
    modules: { name: string }[];
    index: number;
    /** The row that is loaded now; -1 when the list does not hold it. */
    loaded: number;
    loadedName: string;
}

type LoadedModule = { getModuleId(): string; getModuleName(): string };

function iconFor(type: string | undefined): SlotIcon {
    return type === 'sound_generator' ? 'synth' : type === 'midi_fx' ? 'midi' : 'effect';
}

export function buildBrowseVM(model: LoadedModule | null | undefined): BrowseVM {
    const { modules, browseIndex, componentKey } = browserState;
    const slot = [...CHAIN_SLOTS, ...MASTER_FX_SLOTS].find((s) => s.componentKey === componentKey);
    const id = model?.getModuleId() ?? '';
    const loaded = modules.findIndex((m) => m.id === id);
    return {
        slot: slot?.label ?? 'MODULE', icon: iconFor(slot?.expectedType),
        modules, index: browseIndex, loaded,
        loadedName: modules[loaded]?.name ?? model?.getModuleName() ?? '',
    };
}
