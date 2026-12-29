/* paste-lanes.ts — automation pasted on another track goes to the same knobs.
 *
 * A lane's number means something only on its own track, so a copy pasted by
 * number moved whatever the other track had on it. The engine remembers which
 * params the copied automation was for (`cblanes`, engine/paste.rs); here each
 * one is looked up on the track pasted on, where it already has a lane or gets
 * one. Automation of a knob that track does not have stays behind (D11). */

import { validateTrackLane } from '../app/automated-keys.js';
import { componentModelOf } from '../app/modulated-keys.js';
import { ownComponentSourceFor } from '../chain/own-component-source.js';
import { fontWidth } from '../font/index.js';
import { paramGet } from '../host/param.js';
import { enumUsesIndex } from '../model/enum-value.js';
import { W } from '../renderer/layout.js';
import { componentPort, portFor } from '../track/registry.js';
import { assignLane, laneForParam } from './automation.js';
import { seqCmdFlush } from './engine.js';
import { isFrozen } from './freeze.js';
import { mappingFor } from './lane-mapping.js';

/** The lane `tp` ("synth:cutoff") has on `track`, given one if needed; -1 when
 *  the track has no such knob, or no lane left for it. */
function laneOn(track: number, tp: string): number {
    const has = laneForParam(track, tp);
    if (has >= 0) return has;
    const target = tp.slice(0, tp.indexOf(':'));
    /* Only the page on screen loads its params by itself. */
    const model = componentModelOf(track, target);
    if (model && !model.hasLoadedParams()) model.reloadNow();
    const range = validateTrackLane(track, tp);
    if (typeof range === 'string') return -1;
    const raw = (ownComponentSourceFor(track, target) ?? componentPort(track, target)).getParam(tp);
    if (raw === null || raw === '') return -1;
    const named = range.options ? range.options.indexOf(raw) : -1;
    const value = named >= 0 ? named : Number(raw);
    if (!Number.isFinite(value)) return -1;
    const key = tp.slice(target.length + 1);
    const info = {
        gi: 0, key, ioKey: key, target, value, automatable: true, ...range,
        ...(range.options ? { wiresNames: !enumUsesIndex(range.options, raw) } : {}),
    };
    return assignLane(track, track, info, mappingFor(info, (k, v) => portFor(track).setParam(k, v)));
}

/** What a paste of the copied clip or steps on another track needs: the end of
 *  its command, and the names of the knobs that track does not have. Inside
 *  the paste's undo step, since it may give the track new lanes. */
export function pasteLanes(track: number, kind: 'clip' | 'step'): { args: string; missing: string[] } {
    const missing: string[] = [];
    if (isFrozen(track)) return { args: '', missing };   // the engine refuses the paste
    seqCmdFlush();   // the copy itself may still be waiting
    const lanes = paramGet('cblanes:' + kind);
    if (!lanes) return { args: '', missing };
    let args = ' 1';
    for (const item of lanes.split('.')) {
        const [lane, tp] = item.split(' ');
        const there = tp ? laneOn(track, tp) : -1;
        if (there >= 0) args += ` ${lane} ${there}`;
        else missing.push(tp ? tp.slice(tp.indexOf(':') + 1) : '?');
    }
    return { args, missing };
}

/** The toast after a paste. */
export function pastedToast(missing: string[]): string {
    if (!missing.length) return 'Pasted';
    const more = missing.length > 1 ? ' +' + (missing.length - 1) : '';
    let name = missing[0].replace(/_/g, ' ');
    while (name.length > 1 && fontWidth('Pasted without ' + name + more) > W - 4) name = name.slice(0, -1);
    return 'Pasted without ' + name + more;
}
