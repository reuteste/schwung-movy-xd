/* ext-track.ts — EXT tracks, the UI's half: a track that plays and controls a
 * synth outside the Move.
 *
 * The device sits in the synth slot as a module of movy's own (`movy-gear`,
 * engine/crates/gear) that sends MIDI instead of making sound, so clips, pages,
 * locks, LFOs, macros, undo and saving are the ones every synth has. TYPE says
 * EXT exactly while that module is there: every way a synth can change asks
 * `typeFollowsSynth`. */

import { appState, VIEW_CHAIN, VIEW_KNOBS } from '../app/state.js';
import { withoutLfosOn } from '../track/lfo-persist.js';
import { portFor } from '../track/registry.js';
import { extPlays, setExtPlays, setTrackType, TYPE_LABELS, trackIsExt, trackType, trackTypeSnapshot,
         type TrackType } from '../track/track-type.js';
import { applySound, captureSound, soundSettled, type SoundRecord } from '../sound/sound-record.js';
import { rereadTrack } from '../sound/sound-preview.js';
import { seqToast } from '../seq/render.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';
import { GEAR_MODULE, gearFileOf, gearPlays, gearState } from './gear-files.js';

/** Leaving AUDIO, the pages of its waveform go; there is nothing yet to show instead. */
export function leaveAudioPages(t: number): void {
    if (trackType(t) !== 'audio') return;
    if (appState.trackView[t] === VIEW_KNOBS) appState.trackView[t] = VIEW_CHAIN;
    if (appState.activeTrack.index === t && appState.currentView === VIEW_KNOBS) appState.currentView = VIEW_CHAIN;
}

/** Another synth (or none) on `t`, and the type that goes with it, as one edit. */
function swapSynth(t: number, synth: { m: string; s: string; name: string } | null, ty: TrackType, verb: string, detail: string): string[] {
    const beforeType = JSON.stringify(trackTypeSnapshot());
    const before = captureSound(t, '');
    const comp = before.comp.filter((c) => c.c !== 'synth');
    if (synth) comp.push({ c: 'synth', m: synth.m, s: synth.s });
    const after: SoundRecord = { ...before, comp, synth: synth?.name ?? '', lfo: withoutLfosOn('synth', before.lfo) };
    beginEdit({ key: 'tracktype:' + t, verb, target: 'T' + (t + 1), detail, close: CLOSE.IMMEDIATE, seq: false });
    const missing = applySound(t, after);
    recordUiOp('sound', JSON.stringify({ t, rec: before }), JSON.stringify({ t, rec: after }));
    leaveAudioPages(t);
    setTrackType(t, ty);
    if (synth) setExtPlays(t, gearPlays(gearFileOf(synth.s)));
    recordUiOp('tracktype', beforeType, JSON.stringify(trackTypeSnapshot()));
    endEdit();
    rereadTrack(t);
    return missing;
}

/** `file` on track `t`, which is an EXT track from here. */
export function makeExtTrack(t: number, file: string): void {
    const verb = trackIsExt(t) ? 'DEVICE' : 'TYPE';
    const missing = swapSynth(t, { m: GEAR_MODULE, s: gearState(file), name: file }, 'ext', verb,
                              verb === 'TYPE' ? 'EXT' : file.toUpperCase());
    if (missing.length) { seqToast('EXT NEEDS A RESTART OF MOVY XD'); return; }
    checking = t;
}

/** TYPE away from EXT: the device goes, and the synth slot is empty. */
export function leaveExtTrack(t: number, ty: TrackType): void { swapSynth(t, null, ty, 'TYPE', TYPE_LABELS[ty]); }

/** The synth of `t` is now `module`: TYPE goes with it. Call inside the edit
 *  that changed it. */
export function typeFollowsSynth(t: number, module: string, state?: string): void {
    const ext = module === GEAR_MODULE;
    if (ext === trackIsExt(t)) return;
    const before = JSON.stringify(trackTypeSnapshot());
    if (ext) { leaveAudioPages(t); setTrackType(t, 'ext'); setExtPlays(t, gearPlays(gearFileOf(state))); }
    else setTrackType(t, 'auto');
    recordUiOp('tracktype', before, JSON.stringify(trackTypeSnapshot()));
}

/** PLAYS AS as the menu shows it. */
export const PLAYS_MODES = ['keys', 'drum', 'mono'] as const;
export function playsIndex(t: number): number { return PLAYS_MODES.indexOf(extPlays(t)); }

/* A device just picked: whether its file was any good is known once it loaded. */
let checking = -1;
export function extTrackTick(): void {
    if (checking < 0 || !soundSettled()) return;
    const err = portFor(checking).getParam('synth:gear_error');
    checking = -1;
    if (err) seqToast(err);
}

export function resetExtTrack(): void { checking = -1; }
