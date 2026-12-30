/* A module that hangs costs its own track, not the Set (chain_away.rs,
 * render_pool.rs). The cargo tests pin the pool and the chain with a fake
 * host; only the box has the real priorities, the cores and the real time.
 *
 * The module is test-device/modules/movy-hang: a tone whose next block takes as
 * long as the param `hang` says. It is built and installed here, and taken away
 * at the end. It must sit on a helper's lane: a module that hangs on the audio
 * thread's own (lane 0) stops everything, a known limit.
 *
 * Covers:
 *   H1 the module sounds, on a helper's lane
 *   H2 while it hangs the engine keeps its time and another track sounds
 *   H3 it is said: `flt` of kind 3, and the glitch log names the chain
 *   H4 it comes back by itself and sounds again
 *   H5 one that stays away makes room: another module loads on its track, and
 *      the helper's late return harms nothing
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { repoRoot } from '../engine.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { SSH_OPTS } from '../ssh.js';
import { until } from '../wait.js';

const run = promisify(execFile);
const MODULE = 'movy-hang';
const DIR = `/data/UserData/schwung/modules/sound_generators/${MODULE}`;
const TRY = [5, 6, 7, 8];                // chains no other scenario leaves loaded
const WELL = 10, SYNTH = 'obxd', NOTE = 60;
const FRAME_MS = 128 / 44.1;
const SOUNDS = 300;

scenario('hang', async (t) => {
    fixture.setHost(t.host);
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const ep = (key: string, value: string): Promise<void> => t.tx.engineSetQueued(key, value);
    const ssh = async (cmd: string): Promise<string> =>
        (await run('ssh', [...SSH_OPTS, `ableton@${t.host}`, cmd])).stdout.trim();

    const src = join(repoRoot(), 'test-device/modules', MODULE);
    const tmp = mkdtempSync(join(tmpdir(), 'movy-hang-'));
    try {
        await run('aarch64-unknown-linux-gnu-gcc', ['-O2', '-shared', '-fPIC', '-I',
            join(process.env.SCHWUNG ?? join(repoRoot(), '../schwung'), 'src'), join(src, 'hang.c'), '-o', join(tmp, 'dsp.so')]);
        await ssh(`mkdir -p ${DIR}`);
        t.need.register(async () => { await ssh(`rm -rf ${DIR}`); });
        await run('scp', ['-q', ...SSH_OPTS, join(src, 'module.json'), join(tmp, 'dsp.so'), `ableton@${t.host}:${DIR}/`]);
    } finally { rmSync(tmp, { recursive: true, force: true }); }

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);

    const newLine = async (text: string, act: () => Promise<void>, within: number): Promise<string> => {
        const n = (await dev.logLines(text)).length;
        await act();
        const l = await until(t.tx, `"${text}"`, () => dev.logLines(text), (v) => v.length > n, { within, every: 60 });
        return l[l.length - 1];
    };
    const load = (c: number, module: string, within = 4000) =>
        newLine(`chain ${c}: synth = ${module}`, () => ep(`ch${c}:synth:module`, module), within).then(() => true, () => false);
    const peaks = async (): Promise<number[]> => (await t.tx.engineGet('chpeak').catch(() => '')).split(',').map(Number);
    const loudest = async (c: number, n = 8): Promise<number> => {
        let max = 0;
        for (let i = 0; i < n; i++) { max = Math.max(max, (await peaks())[c] || 0); await t.tx.frames(8); }
        return max;
    };
    const faults = async (): Promise<string> => /(?:^| )flt=(\S+)/.exec(await t.tx.engineGet('status'))?.[1] ?? '';
    const laneOf = async (c: number): Promise<number> => {
        const l = await newLine('chain render: lanes=', () => ep('chrenderlog', '1'), 3000);
        return (/plan=(\S*)/.exec(l)?.[1] ?? '').split('|').findIndex((x) => x.split(',').includes(String(c)));
    };

    // ── H1 ───────────────────────────────────────────────────────────────────
    const wellOk = await load(WELL, SYNTH);
    await ep(`ch${WELL}:midi`, `144.${NOTE}.100`);
    let sick = -1, lane = -1;
    t.need.register(async () => {
        await ep(`ch${WELL}:midi`, `128.${NOTE}.0`);
        for (const c of [WELL, sick]) if (c >= 0) await ep(`ch${c}:synth:module`, '');
    });
    for (const c of TRY) {
        if (!(await load(c, MODULE))) break;
        sick = c;
        await ep(`ch${c}:midi`, `144.${NOTE}.100`);
        await t.tx.frames(200);
        lane = await laneOf(c);
        if (lane > 0) break;
        await ep(`ch${c}:synth:module`, '');
        await t.tx.frames(100);
    }
    const p1 = sick < 0 ? 0 : await loudest(sick);
    t.note('lane', `chain ${sick} on lane ${lane}`);
    t.check('sounds', 'the test module and another synth load and sound, the module on a helper\'s lane',
        wellOk && lane > 0 && p1 > SOUNDS && await loudest(WELL) > SOUNDS,
        { expected: `lane > 0, peaks > ${SOUNDS}`, actual: `well=${wellOk} chain ${sick} lane ${lane} peak ${p1}` });
    if (lane <= 0) return;

    // ── H2, H3 ───────────────────────────────────────────────────────────────
    const f0 = await faults();
    const backs = (await dev.logLines(`chain ${sick}: back after`)).length;   // debug.log keeps the last run's
    const named = (): Promise<number> => ssh(`grep -c 'chain ${sick}: did not come back' /data/UserData/schwung/movy-glitch.log || true`).then(Number);
    const named0 = await named();
    const away = await newLine(`chain ${sick}: did not come back`, () => ep(`ch${sick}:synth:hang`, '6000'), 1500).catch(() => '');
    const hungAt = Date.now();
    await t.tx.frames(1);
    const t0 = Date.now();
    await t.tx.frames(500);
    const took = Date.now() - t0;
    const well = await loudest(WELL);
    const f1 = await faults();
    const during = Date.now() - hungAt;
    t.note('hang', `500 frames in ${took} ms, other track ${well}, read within ${during} ms, flt ${f0} -> ${f1}`);
    t.check('others-play', 'while it hangs the engine keeps its time and the other track sounds',
        away !== '' && during < 5500 && took < 500 * FRAME_MS * 1.25 && well > SOUNDS,
        { expected: `500 frames in about ${Math.round(500 * FRAME_MS)} ms, peak > ${SOUNDS}, read before it is back`,
          actual: `${took} ms, peak ${well}, ${during} ms after` });
    const glitch = await named() - named0;
    t.check('said', 'the fault is counted for the screen, and the glitch log names the chain',
        f1 !== f0 && f1.endsWith(':3') && glitch > 0,
        { expected: 'flt=<more>:3 and a line in movy-glitch.log', actual: `flt ${f0} -> ${f1}, ${glitch} new lines` });

    // ── H4 ───────────────────────────────────────────────────────────────────
    const back = await until(t.tx, 'the chain to be back', () => dev.logLines(`chain ${sick}: back after`),
        (v) => v.length > backs, { within: 2600, every: 60 }).then((v) => v[v.length - 1], () => '');
    await t.tx.frames(60);
    const again = await loudest(sick);
    t.check('back', 'the module answers again, and its track sounds without being touched',
        back !== '' && again > SOUNDS, { expected: `"back after …", peak > ${SOUNDS}`, actual: `"${back}", peak ${again}` });

    // ── H5 ───────────────────────────────────────────────────────────────────
    const lane2 = await laneOf(sick);
    t.note('lane', `second time on lane ${lane2}`);
    if (lane2 > 0) {
        await newLine(`chain ${sick}: did not come back`, () => ep(`ch${sick}:synth:hang`, '9000'), 1500).catch(() => '');
        const t1 = Date.now();
        const other = await load(sick, SYNTH, 2600);
        const after = Date.now() - t1;
        await ep(`ch${sick}:midi`, `144.${NOTE}.100`);
        await t.tx.frames(60);
        const fresh = await loudest(sick);
        const before = Date.now() - t1 < 8500;
        while (Date.now() - t1 < 10500) await t.tx.frames(100);
        const late = await loudest(sick), still = await loudest(WELL);
        t.note('replaced', `after ${after} ms, peak ${fresh}, after the helper's return ${late} and ${still}`);
        t.check('replaced', 'another module loads on the track that stays away, and sounds before and after the late return',
            other && before && fresh > SOUNDS && late > SOUNDS && still > SOUNDS,
            { expected: `loaded within 7 s, all peaks > ${SOUNDS}`, actual: `loaded=${other} in ${after} ms, ${fresh} / ${late} / ${still}` });
        await ep(`ch${sick}:midi`, `128.${NOTE}.0`);
    } else t.check('replaced', 'the module is on a helper\'s lane for the second hang', false, { expected: 'lane > 0', actual: `${lane2}` });
}, { optIn: 'installs a module that hangs on purpose' });
