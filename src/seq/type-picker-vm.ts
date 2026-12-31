/* type-picker-vm.ts — the SELECT TYPE screen (X3), as data.
 *
 * Clicking TYPE in the track menu (seq/track-menu.ts) opens a full screen
 * like the Octatrack's machine list: AUTO, INSTR, DRUM, MONO, AUDIO and EXT, one
 * per row, each with an icon of what its pads become. AUTO shows the icon of
 * the type it resolves to (the synth's own drum voices make it a kit). The
 * cursor row is inverted, a dot marks the current type, and the type under
 * the cursor is described beside the list. PADS opens the same screen for what
 * the pads of the track are. Pure: the renderer is
 * renderer/type-picker-view.ts, the pads preview seq/type-preview.ts. */

import { TRACK_TYPES, TYPE_LABELS, type TrackType } from '../track/track-type.js';
import { PADS_MODES, padsModeHint, padsModeLabel, type PadsMode } from '../keyboard/pads-mode.js';

export type TypeIcon = 'keys' | 'drum' | 'note' | 'wave' | 'fourths' | 'own' | 'chords' | 'switches' | 'din';

export type TypePickerRow = { label: string; icon: TypeIcon; current: boolean; selected: boolean };

export type TypePickerVM = { tab: string; title: string; rows: TypePickerRow[]; desc: string };

/** What each type does, beside the list. Short: the column is narrow. */
export const TYPE_HINTS: Record<TrackType, string> = {
    auto: 'The synth decides: drum voices make a drum track.',
    instr: 'Always melodic: the pads are a keyboard.',
    drum: 'Always a drum kit.',
    mono: 'One note at a time. The upper pads shape the line.',
    audio: 'Records the audio input into clips. Plays them through FX 1 and FX 2.',
    ext: 'Plays and controls a synth outside the Move.',
};

/** The type AUTO stands for on a track: DRUM when its synth has drum voices. */
export function resolveType(ty: TrackType, autoDrum: boolean): TrackType {
    return ty === 'auto' ? (autoDrum ? 'drum' : 'instr') : ty;
}

const ICONS: Record<TrackType, TypeIcon> = { auto: 'keys', instr: 'keys', drum: 'drum', mono: 'note', audio: 'wave', ext: 'din' };

export function typeIcon(ty: TrackType, autoDrum: boolean): TypeIcon {
    return ICONS[resolveType(ty, autoDrum)];
}

/** `cursor`: the row under the jog. */
export function buildTypePickerVM(track: number, cursor: TrackType, current: TrackType,
                                  autoDrum: boolean): TypePickerVM {
    return {
        tab: String(track + 1),
        title: 'TYPE',
        rows: TRACK_TYPES.map((ty) => ({
            label: TYPE_LABELS[ty], icon: typeIcon(ty, autoDrum),
            current: ty === current, selected: ty === cursor,
        })),
        desc: TYPE_HINTS[cursor],
    };
}

const PADS_ICONS: Record<PadsMode, TypeIcon> = { fourths: 'fourths', piano: 'keys', own: 'own', key: 'chords', build: 'switches' };

export function buildPadsPickerVM(track: number, cursor: PadsMode, current: PadsMode): TypePickerVM {
    return {
        tab: String(track + 1), title: 'PADS',
        rows: PADS_MODES.map((m) => ({ label: padsModeLabel(m), icon: PADS_ICONS[m], current: m === current, selected: m === cursor })),
        desc: padsModeHint(cursor),
    };
}
