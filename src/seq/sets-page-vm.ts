/* What the SETS page draws — computed without pixels, so the rows and the open
 * Set's mark are testable on their own. */

import type { ListVM } from '../renderer/list-view.js';
import { listQuestion } from './list-input.js';
import type { LibRow } from './sets-lib.js';

/** `rows` null: the library has not answered yet. NEW SET is a row but not a
 *  Set, so the position does not count it. */
export function buildSetsPageVM(rows: LibRow[] | null, openId: string, selected: number): ListVM {
    if (!rows) return { tab: 'SETS', rows: [], selected: 0, empty: 'READING SETS...', hints: [['BACK', 'CLOSE']] };
    const sel = Math.max(0, Math.min(selected, rows.length));
    return {
        tab: 'SETS',
        pos: sel > 0 ? sel + '/' + rows.length : String(rows.length),
        rows: [{ name: 'NEW SET', sign: 'plus' },
               ...rows.map((r) => ({ name: r.name, value: String(r.clips), sign: r.id === openId ? 'here' as const : undefined }))],
        selected: sel,
        hints: sel === 0 ? [['CLICK', 'NEW SET'], ['BACK', 'CLOSE']]
            : [[{ icon: 'capture' }, 'NAME'], [{ icon: 'copy' }, 'COPY'], [{ icon: 'delete' }, 'DEL']],
        ask: listQuestion(),
    };
}
