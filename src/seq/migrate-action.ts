/* The Settings row that runs the migration from Move again.
 *
 * The migration runs once on its own at the first start (set_migrate.rs) and
 * never again by itself. This row is the one way to run it a second time, and
 * it REPLACES every Set that came from Move — so it asks first, and what it
 * replaces is kept in BACKUPS. Sets made in
 * movy are not touched by it.
 *
 * The engine does the work on its saver thread; this side sends the command,
 * shows the progress, and waits for the open Set to be handed back the way a
 * restore hands it back (version-restore.ts), which reloads it. */

import { paramGet } from '../host/param.js';
import { mlog } from '../log.js';
import { libMigrateCmd, libSend, libState } from './sets-lib.js';
import { awaitMigration, migrationPending } from './version-restore.js';
import { listAsk } from './list-input.js';
import { flagsPageActive } from './flags-page.js';

let progress = '';
let polls = 0;

/* `migp` is an engine GET, which blocks a few ms — read it at a fraction of the
 * tick rate, and only while something is waiting on a migration. */
const POLL_TICKS = 8;

/** Jog click on the row. */
export function migrateRowClick(openId: string): void {
    if (migrationPending()) return;
    listAsk({ verb: 'MIGRATE', name: 'FROM MOVE', note: 'OLD VERSIONS STAY IN BACKUPS',
              live: () => flagsPageActive() && !migrationPending(),
              run: () => {
                  mlog('migrate: manual run from Settings');
                  libSend(libMigrateCmd(true));
                  awaitMigration(openId);
              } });
}

const pad2 = (n: number): string => (n < 10 ? '0' : '') + n;

function dateOf(ms: number): string {
    const d = new Date(ms);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

export function migrateRowValue(): string {
    if (progress) return progress;
    if (migrationPending()) return '...';
    return '>';
}

export function migrateRowHint(): string {
    /* Two lines (list-view.ts HELP_LINES); sets.mjs holds every state to it. */
    const mig = libState()?.mig ?? 0;
    return mig > 0
        ? 'Ran ' + dateOf(mig) + '. Again replaces Move Sets.'
        : 'Bring every Set over from Move.';
}

/** Called every tick; reads the engine only while `watching`. */
export function pollMigrationProgress(watching: boolean): void {
    if (!watching) { progress = ''; polls = 0; return; }
    if (++polls < POLL_TICKS) return;
    polls = 0;
    progress = paramGet('migp') ?? '';
}

/** `done/total` while a migration runs, else ''. */
export function migrationProgress(): string { return progress; }

export function resetMigrateAction(): void { progress = ''; polls = 0; }
