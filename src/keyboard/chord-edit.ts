/* One undoable change to the chords ('chords' UI field): `change` returns
 * false when nothing moved, and nothing is recorded. */

import { chordsSnapshot } from './chords.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';

export function commit(t: number, verb: string, detail: string, key: string, close: number, change: () => boolean): boolean {
    const before = JSON.stringify(chordsSnapshot());
    if (!change()) return false;
    beginEdit({ key, verb, target: 'T' + (t + 1), detail, close, seq: false });
    recordUiOp('chords', before, JSON.stringify(chordsSnapshot()));
    if (close === CLOSE.IMMEDIATE) endEdit();
    return true;
}
