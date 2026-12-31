/* sound-record.ts — a track's sound as one record (R2, track presets).
 *
 * The same shape movy already keeps per track inside a Set (chain-persist.ts's
 * ChainTrackState): each real chain slot's module and its whole preset blob,
 * plus the track's two LFOs. Level, pan, sends and mute are NOT part of it —
 * loading a bass must not change how loud the track sits in the mix.
 *
 * Loading writes each slot's module, then its blob: the engine attaches a
 * `:state` written behind a queued load to that load (ChainSlots::set_state),
 * so the preset lands on the new module rather than the outgoing one. The
 * LFOs are plain forwards to the chain, so they wait for the loads to drain
 * (`soundTick`). */

import { CHAIN_SLOTS, isVirtualSlot, moduleReadKey } from '../chain/config.js';
import { scanModules } from '../browser/handler.js';
import { captureModuleState } from '../undo/module-dump.js';
import { lfoPairs, lfoStateKeys } from '../track/lfo-persist.js';
import { portFor } from '../track/registry.js';
import { releaseAllLive } from '../keyboard/release.js';
import { seqState } from '../seq/state.js';
import { GEAR_MODULE } from '../gear/gear-files.js';
import { mlog } from '../log.js';

export interface SoundComponent { c: string; m: string; s?: string; }
export interface SoundRecord {
    v: 1;
    name: string;
    /** Epoch ms, for newest-first. */
    saved: number;
    /** The synth's display name, for the list. */
    synth: string;
    comp: SoundComponent[];
    lfo?: string[];
}

const slots = () => CHAIN_SLOTS.filter((s) => !isVirtualSlot(s));

function moduleName(componentKey: string, id: string): string {
    const slot = CHAIN_SLOTS.find((s) => s.componentKey === componentKey);
    return (slot && scanModules(slot).find((m) => m.id === id)?.name) || id;
}

/** What `track` holds now. */
export function captureSound(track: number, name: string, nowMs: number = Date.now()): SoundRecord {
    const port = portFor(track);
    const comp: SoundComponent[] = [];
    for (const s of slots()) {
        const m = port.getParam(moduleReadKey(s.componentKey)) || '';
        if (!m) continue;
        const state = captureModuleState(track, s.componentKey);
        comp.push(state ? { c: s.componentKey, m, s: state } : { c: s.componentKey, m });
    }
    const lfo = lfoStateKeys().map((k) => port.getParam(k) ?? '');
    const synth = comp.find((c) => c.c === 'synth');
    return { v: 1, name, saved: nowMs, synth: !synth ? '' : synth.m === GEAR_MODULE ? port.getParam('synth:name') || '' : moduleName('synth', synth.m),
             comp, lfo: lfo.some((v) => v !== '') ? lfo : undefined };
}

/** A record read from disk, or null when it is not one. */
export function parseSound(raw: string | null): SoundRecord | null {
    if (!raw) return null;
    try {
        const r = JSON.parse(raw) as Partial<SoundRecord>;
        if (r.v !== 1 || typeof r.name !== 'string' || !Array.isArray(r.comp)) return null;
        const comp = r.comp.filter((c): c is SoundComponent =>
            !!c && typeof c.c === 'string' && typeof c.m === 'string' && c.m !== '');
        return { v: 1, name: r.name, saved: Number(r.saved) || 0, synth: String(r.synth ?? ''),
                 comp, lfo: Array.isArray(r.lfo) ? r.lfo.map(String) : undefined };
    } catch {
        return null;
    }
}

/* LFO writes waiting for the loads to drain, and the status ticks seen since:
 * one tick can still show a count taken before the loads were queued. */
let lfoWait: { track: number; pairs: [string, string][]; ticks: number } | null = null;

/** The modules `rec` needs that are not installed. */
export function missingModules(rec: SoundRecord): string[] {
    return slots().flatMap((s) => {
        const id = rec.comp.find((c) => c.c === s.componentKey)?.m ?? '';
        return id && !scanModules(s).some((m) => m.id === id) ? [id] : [];
    });
}

/** Put `rec` on `track`. Returns the modules it needs that are not installed
 *  (those slots are left empty). */
export function applySound(track: number, rec: SoundRecord): string[] {
    const port = portFor(track);
    const missing = missingModules(rec);
    releaseAllLive();   // the outgoing modules must hear their note-offs
    for (const s of slots()) {
        const want = rec.comp.find((c) => c.c === s.componentKey);
        let id = want?.m ?? '';
        if (missing.includes(id)) id = '';
        port.setParam(s.componentKey + ':module', id);
        if (id && want?.s) port.setParam(s.componentKey + ':state', want.s);
    }
    const pairs = lfoPairs(rec.lfo) ?? lfoStateKeys().map((k): [string, string] =>
        [k, k.endsWith(':enabled') ? '0' : '']).filter(([, v]) => v !== '');
    lfoWait = { track, pairs, ticks: 0 };
    mlog('sound: load t=' + track + ' "' + rec.name + '" comp=' + rec.comp.length
        + (missing.length ? ' missing=' + missing.join(',') : ''));
    return missing;
}

/** Every load is through, and the LFOs with it. */
export function soundSettled(): boolean { return lfoWait === null && seqState.chainPending === 0; }

/** Per tick: deliver the LFOs once the loads have drained. */
export function soundTick(): void {
    if (!lfoWait) return;
    if (++lfoWait.ticks < 3 || seqState.chainPending > 0) return;
    if (lfoWait.pairs.length) portFor(lfoWait.track).setMany(lfoWait.pairs);
    lfoWait = null;
}

export function resetSound(): void { lfoWait = null; }
