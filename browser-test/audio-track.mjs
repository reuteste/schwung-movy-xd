/* browser-test/audio-track.mjs — an AUDIO track end to end: the real UI on the
 * whole engine, played with the pads, steps and knobs, and listened to
 * (browser-test/audio/kit.mjs). Each part is a process of its own, a few at once.
 *
 *   node browser-test/audio-track.mjs            every part
 *   node browser-test/audio/<part>.mjs           one, with all it checks
 *   node browser-test/audio/random.mjs 1 200     more random players
 */
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
execFileSync('cargo', ['build', '--release', '--quiet', '--example', 'ui_rig'],
    { cwd: join(HERE, '../engine'), stdio: ['ignore', 'inherit', 'pipe'] });

/* `fast`: with the UI at the box's highest tick rate (kit.mjs). */
const PARTS = [['loop'], ['steps'], ['oneshot-hits'], ['modes'], ['switching'], ['grid'], ['knobs'], ['record'], ['retrig'], ['warp'], ['sets'], ['random', '1', '12'], ['random', '13', '24'],
    ['fast', 'loop'], ['fast', 'steps'], ['fast', 'oneshot-hits'], ['fast', 'modes'], ['fast', 'switching'], ['fast', 'grid'], ['fast', 'knobs'], ['fast', 'record'], ['fast', 'retrig'], ['fast', 'warp'], ['fast', 'random', '25', '34']];
const run = (part) => new Promise((resolve) => {
    let out = '';
    const fast = part[0] === 'fast', [name, ...args] = fast ? part.slice(1) : part;
    const p = spawn(process.execPath, [join(HERE, 'audio', name + '.mjs'), ...args],
        { env: { ...process.env, KIT_BLOCKS: fast ? '1' : '4' } });
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ name: part.join(' '), code, out }));
});

const AT_ONCE = 4;
const results = [], waiting = PARTS.map((p, i) => async () => { results[i] = await run(p); });
await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (waiting.length) await waiting.shift()(); }));

let failed = 0;
for (const { name, code, out } of results) {
    const said = out.trimEnd().split('\n');
    /* A part that died before its last line has not passed. */
    const ok = code === 0 && / passed, 0 failed$/.test(said[said.length - 1]);
    if (!ok) failed++;
    console.log(`${ok ? '\u2713' : '\u2717'} audio track, ${name}: ${said[said.length - 1]}`);
    if (!ok) console.log(said.filter((l) => !l.startsWith('  \u2713')).join('\n'));
}
console.log(failed ? `\n${failed} PART(S) FAILED` : '\nALL AUDIO TRACK CHECKS PASSED');
process.exit(failed ? 1 : 0);
