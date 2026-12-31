/* virtual-page-sources.ts — the registry mapping a virtual component's key to
 * its `PageParamSource` (SP-53).
 *
 * One seam, several components: Clip Params and Set Params today; the step
 * page's held-trig contract (SP-54) is a mechanical addition to this one
 * function, not a new mechanism (see `plans/sp-53-virtual-component-seam.md`).
 * Kept apart from `renderer/schwung-grid.ts` so that renderer file does not
 * import every component's own contract module by name — one lookup instead,
 * and `renderer/` stays clear of `seq/`'s specifics (R12-adjacent: the
 * renderer asks a question, `seq/` owns the answer).
 */

import type { PageParamSource } from '../renderer/schwung-page-source.js';
import { CLIP_PARAMS_COMPONENT, MACRO_COMPONENT, MASTER_MIX_COMPONENT, MIXER_COMPONENT, PUNCH_COMPONENT, SET_PARAMS_COMPONENT, STEP_PARAMS_COMPONENT } from '../chain/config.js';
import { clipParamsSource } from './clip-params-contract.js';
import { setParamsSource } from './set-params-contract.js';
import { stepParamsSource } from './step-params-contract.js';
import { macroSource } from '../macro/macro-contract.js';
import { punchSource } from '../punch/punch-contract.js';
import { mixerSource } from '../mixer/mixer-contract.js';
import { masterMixSource } from '../mixer/master-mix-contract.js';

export function virtualSourceFor(componentKey: string): PageParamSource | null {
    if (componentKey === CLIP_PARAMS_COMPONENT) return clipParamsSource();
    if (componentKey === SET_PARAMS_COMPONENT) return setParamsSource();
    if (componentKey === STEP_PARAMS_COMPONENT) return stepParamsSource();
    if (componentKey === MIXER_COMPONENT) return mixerSource();
    if (componentKey === MASTER_MIX_COMPONENT) return masterMixSource();
    if (componentKey === MACRO_COMPONENT) return macroSource();
    if (componentKey === PUNCH_COMPONENT) return punchSource();
    return null;
}
