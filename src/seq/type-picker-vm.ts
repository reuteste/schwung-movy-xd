/* type-picker-vm.ts — the SELECT TYPE screen (X3), as data.
 *
 * Clicking TYPE in the track menu (seq/track-menu.ts) opens a full screen
 * like the Octatrack's machine list: AUTO, INSTR, DRUM, MONO and AUDIO, one
 * per row, each with an icon of what its pads become. AUTO shows the icon of
 * the type it resolves to (the synth's own drum voices make it a kit). The
 * cursor row is inverted, a dot marks the current type, and the type under
 * the cursor is described beside the list. Pure: the renderer is
 * renderer/type-picker-view.ts, the pads preview seq/type-preview.ts. */

import { TRACK_TYPES, TYPE_LABELS, type TrackType } from '../track/track-type.js';

export type TypeIcon = 'keys' | 'drum' | 'note' | 'wave';

export type TypePickerRow = { label: string; icon: TypeIcon; current: boolean; selected: boolean };

export type TypePickerVM = { title: string; rows: TypePickerRow[]; desc: string };

/** What each type does, beside the list. Short: the column is narrow. */
export const TYPE_HINTS: Record<TrackType, string> = {
    auto: 'The synth decides: drum voices make a drum track.',
    instr: 'Always melodic: the pads are a keyboard.',
    drum: 'Always a drum kit.',
    mono: 'Melodic, one note at a time. Ties and slides join notes.',
    audio: 'Records the audio input into clips. Plays them through FX 1 and FX 2.',
};

export const AUDIO_CONFIRM = 'Click again: the synth and MIDI FX are unloaded.';

/** The type AUTO stands for on a track: DRUM when its synth has drum voices. */
export function resolveType(ty: TrackType, autoDrum: boolean): TrackType {
    return ty === 'auto' ? (autoDrum ? 'drum' : 'instr') : ty;
}

const ICONS: Record<TrackType, TypeIcon> = { auto: 'keys', instr: 'keys', drum: 'drum', mono: 'note', audio: 'wave' };

export function typeIcon(ty: TrackType, autoDrum: boolean): TypeIcon {
    return ICONS[resolveType(ty, autoDrum)];
}

/** `cursor`: the row under the jog; `armed`: AUDIO asks before it unloads. */
export function buildTypePickerVM(track: number, cursor: TrackType, current: TrackType,
                                  autoDrum: boolean, armed: boolean): TypePickerVM {
    return {
        title: 'SELECT TYPE (T' + (track + 1) + ')',
        rows: TRACK_TYPES.map((ty) => ({
            label: TYPE_LABELS[ty], icon: typeIcon(ty, autoDrum),
            current: ty === current, selected: ty === cursor,
        })),
        desc: armed ? AUDIO_CONFIRM : TYPE_HINTS[cursor],
    };
}
