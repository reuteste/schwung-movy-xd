/* What the Settings page draws, as data.
 *
 * Same split as the other pages: the renderer is pure and takes this, so the
 * list can be asserted in a logic test without a framebuffer. */

import type { ListVM } from '../renderer/list-view.js';
import { listQuestion } from './list-input.js';
import { ACTION_ROWS, flagsPageState } from './flags-page.js';
import { clickVolumeDb, clickVolumeLabel } from './click-volume.js';
import { linkSettingLabel, linkSettingOn } from './link-setting.js';
import { CLICK_DB_MAX } from './prefs.js';
import { migrateRowHint, migrateRowValue } from './migrate-action.js';

const rowIndex = (name: string) => ACTION_ROWS.findIndex((r) => r.name === name);
const MIGRATE_ROW = rowIndex('MIGRATE FROM MOVE');
const CLICK_ROW = rowIndex('CLICK VOLUME');
const LINK_ROW = rowIndex('LINK');

export function buildFlagsPageVM(): ListVM {
    const sel = Math.max(0, Math.min(ACTION_ROWS.length - 1, flagsPageState.selected));
    const editing = flagsPageState.editing !== null;
    return {
        tab: 'SETTINGS',
        rows: ACTION_ROWS.map((a, i) => ({
            name: a.name,
            value: i === MIGRATE_ROW ? migrateRowValue()
                : i === CLICK_ROW ? (editing ? '< ' + clickVolumeLabel() + ' >' : clickVolumeLabel())
                : i === LINK_ROW ? linkSettingLabel() : '>',
        })),
        selected: sel,
        help: sel === MIGRATE_ROW ? migrateRowHint() : ACTION_ROWS[sel].hint,
        hints: editing ? [['JOG', 'CHANGE'], ['CLICK', 'DONE']]
            : [['CLICK', sel === CLICK_ROW || sel === LINK_ROW ? 'CHANGE' : sel === MIGRATE_ROW ? 'RUN' : 'OPEN'], ['BACK', 'CLOSE']],
        ask: listQuestion(),
    };
}

/** Knob 1's LED on this page, 0..1 across the selected row's range as on a
 *  parameter page, or null (dark) on a row the knob does not edit. */
export function flagsKnobLevel(): number | null {
    const sel = Math.max(0, Math.min(ACTION_ROWS.length - 1, flagsPageState.selected));
    if (sel === CLICK_ROW) return clickVolumeDb() / CLICK_DB_MAX;
    if (sel === LINK_ROW) return linkSettingOn() ? 1 : 0;
    return null;
}
