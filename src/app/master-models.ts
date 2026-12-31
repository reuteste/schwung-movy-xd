/* The MASTER page's models.
 *
 * `componentPort` and not `portFor(0)`: an `mfx:` key and a send are
 * engine-root keys, which is exactly the choice componentPort makes.
 * `portFor(0)` would namespace them `ch0:…` and send master edits into a synth. */

import { createModel } from '../model/index.js';
import { createScopedLfoModel } from '../lfo/model.js';
import { masterScope } from '../lfo/scope.js';
import { componentPort } from '../track/registry.js';
import { MASTER_FX_SLOTS, MASTER_MIX_COMPONENT, MACRO_COMPONENT, PUNCH_COMPONENT, isMasterLfoSlot, isMasterMixSlot, isMasterMacroSlot, isMasterPunchSlot } from '../chain/config.js';
import { createVirtualSlotModel } from '../model/virtual-slot.js';
import { appState } from './state.js';

export function buildMasterModels(): void {
    appState.masterFxModels = MASTER_FX_SLOTS.map((s, i) => isMasterLfoSlot(i)
        ? createScopedLfoModel(masterScope())
        : isMasterMixSlot(i)
            ? createVirtualSlotModel('MIX', MASTER_MIX_COMPONENT)
            : isMasterMacroSlot(i)
                ? createVirtualSlotModel('MACRO', MACRO_COMPONENT)
                : isMasterPunchSlot(i)
                    ? createVirtualSlotModel('PUNCH', PUNCH_COMPONENT)
                    : createModel(componentPort(0, s.componentKey), s.componentKey));
    appState.masterChainIndex = 0;
    appState.masterDetail     = false;
}
