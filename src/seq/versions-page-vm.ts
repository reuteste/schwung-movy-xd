/* What the BACKUPS page draws — computed without pixels, so the wording and the
 * time labels are testable on their own. */

import { versionRows } from './version-wire.js';
import type { VersionWhy } from './version-wire.js';
import type { ListVM } from '../renderer/list-view.js';
import { listQuestion } from './list-input.js';

/* Short on purpose: three columns share 128 pixels, and the reason is the least
 * load-bearing of them. PRE- rather than BEFORE because "WIPE" alone reads as
 * what this version IS rather than what it came before. */
const WHY_LABEL: Record<VersionWhy, string> = {
    'open': 'OPENED', 'auto': 'AUTOSAVE', 'exit': 'ON EXIT',
    'pre-wipe': 'PRE-WIPE', 'pre-restore': 'PRE-UNDO', 'adopted': 'FOUND',
};

const MIN = 60_000, HOUR = 3600_000, DAY = 24 * HOUR;

/** Relative time, because absolute dates neither fit nor help at this size.
 *
 *  A timestamp that is missing, zero or in the future cannot be aged — say
 *  OLDEST rather than invent a date. The list is ordered by generation and
 *  never by the clock, so an unusable one costs only its label. */
export function agoLabel(ms: number, now: number): string {
    if (!(ms > 0) || ms > now) return 'OLDEST';
    const d = now - ms;
    if (d < MIN) return 'JUST NOW';
    if (d < HOUR) return Math.floor(d / MIN) + 'M AGO';
    if (d < DAY) return Math.floor(d / HOUR) + 'H AGO';
    if (d < 2 * DAY) return 'YESTERDAY';
    return Math.floor(d / DAY) + 'D AGO';
}

export function buildVersionsPageVM(now: number, selected: number): ListVM {
    const rows = versionRows().map((r) => ({
        name: agoLabel(r.ms, now),
        mid: WHY_LABEL[r.why],
        /* The star: neither half beside the sequence, which comes back while
         * everything else stays as it is. A version carrying chains alone still
         * restores instruments. */
        value: (r.clips === 1 ? '1 CLIP' : r.clips + ' CLIPS') + (!r.ui && !r.ch ? '*' : ''),
    }));
    return { tab: 'BACKUPS', rows, selected: Math.max(0, Math.min(selected, rows.length - 1)), empty: 'NO BACKUPS YET',
             hints: rows.length ? [['CLICK', 'RESTORE'], ['BACK', 'CLOSE']] : [['BACK', 'CLOSE']], ask: listQuestion() };
}
