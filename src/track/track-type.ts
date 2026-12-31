/* track-type.ts — each track's TYPE (R3) and NOTES TO destination (R4).
 *
 * TYPE: AUTO (the synth decides: drum voices make a drum track), INSTR (always
 * chromatic), DRUM (always a kit; a synth without voices gets PLAIN_KIT) or
 * MONO (chromatic, one note at a time: the engine's `tmono` for the clips,
 * `livemono` for the pads and keyboard — see `monoSyncTick`).
 *
 * NOTES TO: a track's notes — its clips, its pads, the external keyboard while
 * it is selected — play another track's synth. Everything else stays the
 * sending track's own (clips, length, speed, mute, trig settings). The kit
 * follows the notes: a sending track takes its destination's TYPE and kit.
 * One hop only: a track that sends cannot itself be a destination.
 *
 * AUDIO (R5, seq/audio-track.ts) reaches the engine as `taud`.
 *
 * EXT (gear/ext-track.ts): a synth outside the Move, which cannot say whether
 * it is a kit or plays one note at a time, so PLAYS AS says it.
 * Both are saved with the Set (seq/ui-state.ts) and undoable (the 'tracktype'
 * UI field). The engine is told each destination as `ch<N>:noteto`
 * (`noteToSyncTick`), and delivers that track's notes there. */

import { TRACK_COUNT } from './ref.js';
import type { DrumConfig } from '../types/param.js';
import { setDrumOverride, type DrumOverride } from '../model/drum-override.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';

export type TrackType = 'auto' | 'instr' | 'drum' | 'mono' | 'audio' | 'ext';
export const TRACK_TYPES: readonly TrackType[] = ['auto', 'instr', 'drum', 'mono', 'audio', 'ext'];
/** PLAYS AS, an EXT track's. */
export type ExtPlays = 'keys' | 'drum' | 'mono';
export const TYPE_LABELS: Record<TrackType, string> = { auto: 'AUTO', instr: 'INSTR', drum: 'DRUM', mono: 'MONO', audio: 'AUDIO', ext: 'EXT' };

/** DRUM on a synth with no drum voices: a 4x4 rack on the left half, pad 1 =
 *  note 36 (GM kick) upward, nothing pad-scoped (drum-grid.ts). */
export const PLAIN_KIT: DrumConfig = { padCount: 16, padNoteStart: 36, rawMidi: false };

const types: TrackType[] = new Array(TRACK_COUNT).fill('auto');
const noteTo: number[] = new Array(TRACK_COUNT).fill(-1);
const plays: ExtPlays[] = new Array(TRACK_COUNT).fill('keys');

export function trackType(t: number): TrackType { return types[t] ?? 'auto'; }
/** The track whose synth plays `t`'s notes: `t` itself unless NOTES TO is set. */
export function noteDest(t: number): number {
    const d = noteTo[t] ?? -1;
    return d >= 0 && d < TRACK_COUNT ? d : t;
}
/** Whether `t` plays one note at a time: its own TYPE, or its destination's
 *  (the TYPE follows the notes). */
export function trackIsMono(t: number): boolean {
    const d = noteDest(t);
    return trackType(d) === 'mono' || (trackIsExt(d) && plays[d] === 'mono');
}

/** AUDIO (R5): records its input into clips; no synth, no notes. */
export function trackIsAudio(t: number): boolean { return trackType(t) === 'audio'; }

/** EXT: its synth is outside the Move, so it has no sound here. */
export function trackIsExt(t: number): boolean { return trackType(t) === 'ext'; }
export function extPlays(t: number): ExtPlays { return plays[t] ?? 'keys'; }

/** NOTES TO as set: -1 = OWN. */
export function noteToOf(t: number): number { return noteTo[t] ?? -1; }

/** Whether another track sends its notes to `t`. */
export function isNoteDestination(t: number): boolean {
    return noteTo.some((d, i) => i !== t && d === t);
}

/** The destinations `t` may send to: every other track that does not itself
 *  send (one hop), and none at all if something already sends to `t`. */
export function noteToChoices(t: number): number[] {
    if (isNoteDestination(t)) return [];
    const out: number[] = [];
    for (let d = 0; d < TRACK_COUNT; d++) if (d !== t && noteTo[d] < 0 && !trackIsAudio(d)) out.push(d);
    return out;
}

export function setTrackType(t: number, ty: TrackType): void {
    if (t < 0 || t >= TRACK_COUNT || types[t] === ty) return;
    types[t] = ty;
    markUiStateDirty();
}

export function setExtPlays(t: number, p: ExtPlays): void {
    if (t < 0 || t >= TRACK_COUNT || plays[t] === p) return;
    plays[t] = p;
    markUiStateDirty();
}

/** Set `t`'s destination (-1 = OWN). Refuses a chain (see `noteToChoices`). */
export function setNoteTo(t: number, d: number): boolean {
    if (t < 0 || t >= TRACK_COUNT) return false;
    if (d >= 0 && noteToChoices(t).indexOf(d) < 0) return false;
    if (noteTo[t] === d) return true;
    noteTo[t] = d;
    markUiStateDirty();
    return true;
}

/* ── saving and undo ─────────────────────────────────────────────────────── */

export function trackTypeSnapshot(): { types: TrackType[]; noteTo: number[]; plays: ExtPlays[] } {
    return { types: types.slice(), noteTo: noteTo.slice(), plays: plays.slice() };
}

export function restoreTrackTypes(o: unknown): void {
    types.fill('auto');
    noteTo.fill(-1);
    plays.fill('keys');
    const v = o as { types?: unknown; noteTo?: unknown; plays?: unknown } | null;
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v.types)) {
        for (let t = 0; t < TRACK_COUNT; t++) {
            const ty = v.types[t];
            if (TRACK_TYPES.indexOf(ty) >= 0) types[t] = ty;
        }
    }
    if (Array.isArray(v.plays)) {
        for (let t = 0; t < TRACK_COUNT; t++) if (v.plays[t] === 'drum' || v.plays[t] === 'mono') plays[t] = v.plays[t];
    }
    if (Array.isArray(v.noteTo)) {
        for (let t = 0; t < TRACK_COUNT; t++) {
            const d = v.noteTo[t];
            if (typeof d === 'number' && d >= 0 && d < TRACK_COUNT && d !== t) noteTo[t] = d | 0;
        }
        /* One hop: a destination that itself sends is cut back to OWN. */
        for (let t = 0; t < TRACK_COUNT; t++) if (noteTo[t] >= 0 && noteTo[noteTo[t]] >= 0) noteTo[t] = -1;
    }
}

export function resetTrackTypes(): void { restoreTrackTypes(null); }

/* ── the engine's half ───────────────────────────────────────────────────── */

const sent = new Array(TRACK_COUNT).fill(-2) as number[];

/** Tell the engine each destination that changed (`ch<t>:noteto`). Per tick. */
export function noteToSyncTick(send: (track: number, value: string) => void): void {
    for (let t = 0; t < TRACK_COUNT; t++) {
        const d = noteToOf(t);
        if (sent[t] === d) continue;
        sent[t] = d;
        send(t, String(d));
    }
}

/** A fresh or reloaded engine has every track on its own chain. */
export function resetNoteToSync(): void { sent.fill(-2); }

/* What the engine holds. A fresh engine has no mono anywhere, so only a
 * change from that is sent. */
const monoSent = new Array(TRACK_COUNT).fill(0) as number[];
let liveMonoSent = 0;

/** Tell the engine which tracks are MONO (`tmono`, for the clips) and whether
 *  the active track is (`livemono`, for the pads and keyboard). Per tick, by
 *  comparison. */
export function monoSyncTick(cmd: (c: string) => void, param: (k: string, v: string) => void, active: number): void {
    for (let t = 0; t < TRACK_COUNT; t++) {
        const m = trackIsMono(t) ? 1 : 0;
        if (monoSent[t] === m) continue;
        monoSent[t] = m;
        cmd('tmono ' + t + ' ' + m);
    }
    const live = active >= 0 && active < TRACK_COUNT && trackIsMono(active) ? 1 : 0;
    if (live !== liveMonoSent) {
        liveMonoSent = live;
        param('livemono', String(live));
    }
}

/** A fresh or reloaded engine has no track mono. */
export function resetMonoSync(): void { monoSent.fill(0); liveMonoSent = 0; audioSent.fill(0); }

/* What the engine holds as AUDIO; a fresh engine has none. */
const audioSent = new Array(TRACK_COUNT).fill(0) as number[];

/** `taud` per track that changed. Per tick. */
export function audioSyncTick(cmd: (c: string) => void): void {
    for (let t = 0; t < TRACK_COUNT; t++) {
        const a = trackIsAudio(t) ? 1 : 0;
        if (audioSent[t] === a) continue;
        audioSent[t] = a;
        cmd('taud ' + t + ' ' + a);
    }
}

/* ── what the synth model says about drums ───────────────────────────────── */

export interface DrumSource {
    getNativeDrumConfig(): DrumConfig | null;
    getDrumConfig(): DrumConfig | null;
    getDrumPadNames(): string[];
    getDrumPadRoles(): string[];
}

/** Installs the resolver the synth models consult. `synthOf(t)` = track t's
 *  synth model. */
export function installTrackTypeResolver(synthOf: (t: number) => DrumSource | null | undefined): void {
    setDrumOverride((t: number): DrumOverride | null => {
        const d = noteToOf(t);
        if (d >= 0) {
            /* The kit follows the notes: the destination's own answer, its
             * TYPE applied (it does not send, so this does not recurse). */
            const m = synthOf(d);
            if (!m) return { cfg: null, names: [], roles: [] };
            /* Only the notes travel: the per-pad param addressing belongs to
             * the destination's synth, which this track's pages do not show. */
            const c = m.getDrumConfig();
            const cfg: DrumConfig | null = c
                ? { padCount: c.padCount, padNoteStart: c.padNoteStart, rawMidi: c.rawMidi,
                    ...(c.padNotes ? { padNotes: c.padNotes.slice() } : {}) }
                : null;
            return { cfg, names: m.getDrumPadNames(), roles: m.getDrumPadRoles() };
        }
        const ty = trackType(t);
        if (ty === 'auto') return null;
        if (ty === 'instr' || ty === 'mono' || ty === 'audio' || (ty === 'ext' && plays[t] !== 'drum')) return { cfg: null, names: [], roles: [] };
        /* DRUM: a synth's own kit stands; one without voices gets the plain kit. */
        if (synthOf(t)?.getNativeDrumConfig()) return null;
        return { cfg: PLAIN_KIT, names: [], roles: [] };
    });
}
