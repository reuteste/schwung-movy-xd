#!/usr/bin/env node
/* Turn Ctrlr panels into gear files for Movy XD's EXT tracks.
 *
 *   node scripts/ctrlr-to-gear.mjs Panel.bpanelz [more...] [-o folder]
 *                                  [--name "Roland SE-02"] [--plays drum|mono]
 *
 * Writes "<name>.json" and prints what could not come along. The panels
 * themselves belong to their authors: neither they nor files made from them
 * go into this repository without their say. */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPanel } from './lib/ctrlr-panel.mjs';
import { convert, parts, report, write } from './lib/ctrlr-to-gear.mjs';

const args = process.argv.slice(2), files = [], opt = {};
while (args.length) {
    const a = args.shift();
    if (a === '-o') opt.dir = args.shift();
    else if (a === '--name') opt.name = args.shift();
    else if (a === '--plays') opt.plays = args.shift();
    else files.push(a);
}
if (!files.length || (opt.name && files.length > 1)) {
    console.error('usage: ctrlr-to-gear.mjs <panel>... [-o folder] [--name NAME] [--plays drum|mono]');
    process.exit(2);
}
let failed = 0;
for (const f of files) {
    try {
        const r = convert(readPanel(readFileSync(f)), opt);
        console.log(report(r));
        if (!r.done) { console.log('  nothing to write'); failed++; continue; }
        const dir = opt.dir ?? '.';
        mkdirSync(dir, { recursive: true });
        for (const g of parts(r.gear)) writeFileSync(join(dir, `${g.name.replace(/[\/\\:]/g, '-')}.json`), write(g));
    } catch (e) {
        console.log(`${f}: ${e.message}`);
        failed++;
    }
}
process.exit(failed ? 1 : 0);
