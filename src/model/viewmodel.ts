import type { ViewModel, AutomationView } from '../types/viewmodel.js';
import type { ModelState } from './state.js';
import { drumOverrideFor } from './drum-override.js';

/* The header's pad icon follows the track's TYPE too (drum-override.ts). */
function effectivePadCount(s: ModelState): number {
    const o = s.componentKey === 'synth' && s.port.track ? drumOverrideFor(s.port.track.index) : null;
    return o ? (o.cfg?.padCount ?? 0) : s.drumPadCount;
}

/* What movy draws around a module's page: the header names the module (or
 * the focused pad, for a declared rack) and says when a held step has filled
 * the lane pool. The page itself is Schwung's. */
export function buildViewModel(s: ModelState, auto?: AutomationView): ViewModel {
    return {
        moduleName:         s.activeModuleName,
        isEmpty:            s.moduleId === '' && s.activeModuleName === '—',
        drumPadCount:       effectivePadCount(s),
        drumCurrentPad:     s.drumCurrentPad,
        drumCurrentPhysPad: s.drumCurrentPhysPad,
        drumPadName:        (s.drumPadNames || [])[s.drumCurrentPad - 1] || '',
        automationHeld:     !!auto?.held,
        automationPoolFull: !!auto?.poolFull,
        stepPagePresent:    false,
        stepPageSelected:   false,
    };
}
