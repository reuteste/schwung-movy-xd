/* chain-row-vm.ts — the chain's row of places (renderer/chain-row.ts), as data:
 * where it is the jog's screen, and what each place holds.
 *
 * Only the place on screen has a model that keeps itself current; the others
 * may still name the last Set's module. So the names are asked of the engine,
 * all in one read, when the row comes up, and kept until it goes. */

import { appState, VIEW_CHAIN } from './state.js';
import { masterGridActive } from './master-nav.js';
import { aiPreviewActive } from '../ai/preview.js';
import { CHAIN_SLOTS, isVirtualSlot, MASTER_FX_SLOTS, moduleReadKey, type ChainSlot } from '../chain/config.js';
import { moduleIcon } from '../chain/module-icon.js';
import type { ChainPlace, ChainRowVM } from '../renderer/chain-row.js';
import type { Hint } from '../renderer/kit.js';
import type { SlotIcon } from '../renderer/slot-icons.js';
import { assignActive } from '../lfo/assign-mode.js';
import { audioClipMode, MODES } from '../seq/audio-clip-state.js';
import { audioTakeSteps } from '../seq/audio-clip-page.js';
import { isFrozen } from '../seq/freeze.js';
import { noteViewActive } from '../seq/note-view.js';
import { punchLatchCount } from '../punch/punch-state.js';
import { seqState } from '../seq/state.js';
import { stepPageAvailable, stepPageState } from '../seq/step-page.js';
import { componentPort } from '../track/registry.js';
import { trackIsAudio, trackIsExt } from '../track/track-type.js';

const VIRTUAL: Record<string, SlotIcon> = { lfo: 'mod', 'mfx:lfo': 'mod', mix: 'mix', mastermix: 'mix', macros: 'knobs', punch: 'pads' };
const STEP: ChainPlace = { place: 'STEP', name: 'STEP', icon: 'steps' };

/** The jog moves along a chain here. A frozen track has none: it keeps its own
 *  screen; and while an LFO is being assigned the jog picks that. */
export function chainRowHere(): boolean {
    if (aiPreviewActive() || assignActive()) return false;
    if (seqState.sessionMode) return masterGridActive();
    return appState.currentView === VIEW_CHAIN && !noteViewActive() && !isFrozen(appState.activeTrack.index);
}

let kept: { key: string; places: ChainPlace[] } | null = null;

/** The row went: the next one asks again. */
export function forgetChainRow(): void { kept = null; }

function readPlaces(slots: ChainSlot[], track: number): ChainPlace[] {
    const real = slots.filter((s) => !isVirtualSlot(s));
    const got = componentPort(track, real[0].componentKey)
        .getMany(real.flatMap((s) => [moduleReadKey(s.componentKey), s.componentKey + ':name']));
    return slots.map((s) => {
        if (isVirtualSlot(s)) return { place: s.label, name: s.label, icon: VIRTUAL[s.componentKey] };
        const i = real.indexOf(s) * 2, id = got[i] || '', name = got[i + 1] || id;
        return id ? { place: s.label, name, icon: moduleIcon(id, name, s.expectedType) } : { place: s.label };
    });
}

/** The jog on the waveform of `track`: an empty clip has no pages to open. */
export function audioHints(track: number, open: boolean): Hint[] {
    if (audioTakeSteps(track) <= 0) return [['CLICK', 'LOAD FILE']];
    return open ? [['SHIFT+CLICK', 'LOAD FILE']] : [['SHIFT+CLICK', 'LOAD'], ['CLICK', 'OPEN']];
}

function hintsFor(p: ChainPlace, virtual: boolean): Hint[] {
    if (virtual) return [['CLICK', 'OPEN']];
    return p.icon ? [['SHIFT+CLICK', 'SWAP'], ['CLICK', 'OPEN']] : [['CLICK', 'ADD MODULE']];
}

export function buildChainRowVM(): ChainRowVM {
    const master = seqState.sessionMode, track = appState.activeTrack.index;
    const slots = master ? MASTER_FX_SLOTS : CHAIN_SLOTS;
    const at = master ? appState.masterChainIndex : appState.trackChainIndex[track];
    /* The place on screen notices a module that has changed under the row. */
    const live = (master ? appState.masterFxModels[at] : appState.trackModels[track]?.[at])?.getModuleName() ?? '';
    const key = master ? 'M' : 'T' + track;
    const shown = kept?.places[at]?.name;
    if (kept?.key !== key || (shown !== undefined && live !== '—' && live !== shown && !isVirtualSlot(slots[at]))) {
        kept = { key, places: readPlaces(slots, track) };
    }
    const audio = !master && trackIsAudio(track), wave = audio && slots[at].componentKey === 'synth';
    const places = kept.places.slice();
    if (audio) {
        const name = audioTakeSteps(track) > 0 ? MODES[audioClipMode()] : 'EMPTY CLIP';
        places[slots.findIndex((s) => s.componentKey === 'synth')] = { place: 'AUDIO', name, icon: 'sampler' };
    }
    if (!master && trackIsExt(track)) {
        const i = slots.findIndex((s) => s.componentKey === 'synth');
        places[i] = { ...places[i], place: 'EXT' };
    }
    /* An effect Shift has kept on is heard on every page: the row says so. */
    if (master && punchLatchCount() > 0) {
        places[slots.findIndex((s) => s.componentKey === 'punch')] = { place: 'PUNCH', name: punchLatchCount() + ' ON', icon: 'pads' };
    }
    const vm = { tab: master ? 'MASTER' : String(track + 1), places, at,
                 hints: wave ? audioHints(track, false) : hintsFor(places[at], isVirtualSlot(slots[at])) };
    if (master || !stepPageAvailable()) return vm;
    /* A held step's page stands before the first place. */
    return { ...vm, places: [STEP, ...places], at: stepPageState.selected ? 0 : at + 1,
             hints: stepPageState.selected ? [['CLICK', 'OPEN']] : vm.hints };
}
