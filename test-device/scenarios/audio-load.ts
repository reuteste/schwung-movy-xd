/* What sixteen audio tracks cost, with their filters off and on (clip_filter.rs)
 * and with short slices (`SIZE`). The CPU page does not show it: the takes are
 * read before the chains render, so the number here is movy-host's own, the
 * audio thread's work per block.
 *
 * Covers:
 *   A1 a WAV loads into sixteen audio tracks and all sixteen sound
 *   A2 with every filter on, resonant and moving, the work stays inside a block
 *      and no block comes late
 *   A3 so it does with the shortest slices and the tracks played by hand
 *   A4 a short slice with LOOP on sounds for as long as its pad is held, on all
 *      sixteen at once, inside a block, and ends when it is let go
 *   A5 a HITS clip keeps its slices while it plays and another HITS clip of its
 *      track is selected, and the other has its own once launched
 *   A6 another file in a clip that plays keeps its settings and its notes
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { SSH_OPTS } from '../ssh.js';
import { until } from '../wait.js';

const run = promisify(execFile);
const TRACKS = [...Array(16).keys()];
const WAV = '/data/UserData/schwung/movy-test-noise.wav';
const RATE = 44100, SECONDS = 4;
const WINDOW = 1024;                     // work_avg_us covers this many frames
/* A block is 2902 us; past about 2000 us of work it starts to run late. */
const CEILING_US = 2000;

/* Noise under a beat, so that an envelope has something to follow. */
function noiseWav(): Buffer {
    const n = RATE * SECONDS, b = Buffer.alloc(44 + n * 4);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(RATE, 24);
    b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(n * 4, 40);
    let seed = 1;
    for (let i = 0; i < n * 2; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const at = ((i >> 1) % (RATE / 8)) / (RATE / 8);
        b.writeInt16LE(Math.round(((seed / 0x3fffffff) - 1) * 9000 * (1 - at)), 44 + i * 2);
    }
    return b;
}

scenario('audio-load', async (t) => {
    fixture.setHost(t.host);
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const status = () => t.tx.engineGet('status');
    const cmd = async (list: string[]): Promise<void> => {
        for (let i = 0; i < list.length; i += 16) { await t.tx.engineSet('cmd', list.slice(i, i + 16).join(';')); await t.tx.frames(4); }
    };
    const all = (f: (n: number) => string): string[] => TRACKS.map(f);

    const tmp = mkdtempSync(join(tmpdir(), 'movy-noise-'));
    try {
        writeFileSync(join(tmp, 'n.wav'), noiseWav());
        await run('scp', ['-q', ...SSH_OPTS, join(tmp, 'n.wav'), `ableton@${t.host}:${WAV}`]);
        t.need.register(async () => { await run('ssh', [...SSH_OPTS, `ableton@${t.host}`, `rm -f ${WAV}`]); });
    } finally { rmSync(tmp, { recursive: true, force: true }); }

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    await t.tx.frames(300);
    t.need.register(async () => {
        await cmd(['stop', 'clipdel 0 1', 'clipsel 0 0', ...all((n) => `clipdel ${n} 0`), ...all((n) => `taud ${n} 0`)]);
    });

    // ── A1 ───────────────────────────────────────────────────────────────────
    await cmd([...all((n) => `clipsel ${n} 0`), ...all((n) => `clipdel ${n} 0`), ...all((n) => `taud ${n} 1`)]);
    const ald = async (): Promise<string> => /(?:^| )ald=(\S+)/.exec(await status())?.[1] ?? '';
    let loaded = 0;
    for (const n of TRACKS) {
        const was = await ald();
        await t.tx.engineSet('aload', `${n} 0 ${WAV}`);
        if ((await until(t.tx, `the WAV on track ${n + 1}`, ald, (v) => v !== was, { within: 3000, every: 30 }).catch(() => '')).endsWith(':ok')) loaded++;
    }
    await cmd(['play']);
    await t.tx.frames(400);
    const loud = TRACKS.map(() => 0);
    for (let i = 0; i < 12; i++) {
        (await t.tx.engineGet('chpeak')).split(',').forEach((v, n) => { loud[n] = Math.max(loud[n], Number(v) || 0); });
        await t.tx.frames(20);
    }
    t.check('sound', 'a WAV loads into sixteen audio tracks and all sixteen sound',
        loaded === 16 && loud.every((v) => v > 300), { expected: '16 loaded, every peak > 300', actual: `${loaded} loaded, ${loud.join(',')}` });

    const work = async () => {
        await t.tx.frames(WINDOW * 2);          // out of the window it began in
        const late0 = (await t.tx.hostBus!.state()).late_frames;
        let avg = 0, max = 0;
        for (let i = 0; i < 3; i++) {
            await t.tx.frames(WINDOW);
            const s = await t.tx.hostBus!.state();
            avg += s.work_avg_us / 3; max = Math.max(max, s.work_max_us);
        }
        return { avg: Math.round(avg), max, late: (await t.tx.hostBus!.state()).late_frames - late0 };
    };
    const say = (w: { avg: number; max: number; late: number }): string => `${w.avg} us, at most ${w.max}, ${w.late} late`;

    // ── A2 ───────────────────────────────────────────────────────────────────
    const off = await work();
    await cmd(TRACKS.flatMap((n) => [`aclip ${n} 12 ${1 + n % 3}`, `aclip ${n} 13 60`, `aclip ${n} 14 70`, `aclip ${n} 15 60`, `aclip ${n} 16 40`]));
    const on = await work();
    t.note('work', `filters off ${say(off)}; on ${say(on)}; ${((on.avg - off.avg) / 16).toFixed(1)} us a track`);
    t.check('filters', 'sixteen moving filters fit into a block, and none comes late',
        on.avg < CEILING_US && on.late <= off.late, { expected: `< ${CEILING_US} us, no more late than without`, actual: `off ${say(off)}, on ${say(on)}` });

    // ── A3 ───────────────────────────────────────────────────────────────────
    await cmd(TRACKS.flatMap((n) => [`aclip ${n} 3 2`, `aclip ${n} 11 19`]));       // STEPS, 8 ms
    await cmd(all((n) => `anr ${n} 24 100 0 1`));
    const short = await work();
    await cmd(all((n) => `anr ${n} 0`));
    t.note('work', `short slices repeated ${say(short)}`);
    t.check('slices', 'so do short slices on all sixteen',
        short.avg < CEILING_US && short.late <= off.late, { expected: `< ${CEILING_US} us`, actual: say(short) });

    // ── A4 ───────────────────────────────────────────────────────────────────
    const peaks = async (): Promise<number[]> => {
        await t.tx.engineGet('chpeak');         // what sounded before is not asked
        await t.tx.frames(60);
        return (await t.tx.engineGet('chpeak')).split(',').map((v) => Number(v) || 0);
    };
    await cmd(['stop', ...all((n) => `aclip ${n} 17 1`)]);
    await cmd(all((n) => `ahit ${n} 0 100`));
    const looped = await work();
    const held = await peaks();
    await cmd(all((n) => `ahit ${n} 0 0`));
    await t.tx.frames(200);
    const after = await peaks();
    t.note('work', `8 ms slices going round ${say(looped)}`);
    t.check('loop', 'sixteen held slices go round inside a block, and end when let go',
        looped.avg < CEILING_US && looped.late <= off.late && held.length >= 16
        && held.slice(0, 16).every((v) => v > 100) && after.slice(0, 16).every((v) => v < 30),
        { expected: `< ${CEILING_US} us, held > 100, after < 30`, actual: `${say(looped)}; held ${held.join(',')}; after ${after.join(',')}` });

    // ── A5 ───────────────────────────────────────────────────────────────────
    /* The beat has a hit each 1/16, so a slice at its hits sounds for 1/16, and
     * one of sixteen equal ones of the two bars twice as long. A note a 1/4,
     * held longer than both: it sounds a quarter of the time, or half. */
    const was = await ald();
    await cmd([...all((n) => `aclip ${n} 17 0`), 'watch 0']);
    await t.tx.engineSet('aload', `0 1 ${WAV}`);
    await until(t.tx, 'the WAV in the second clip', ald, (v) => v !== was, { within: 3000, every: 30 });
    const starts = async (): Promise<string> => /(?:^| )ahs=(\S+)/.exec(await status())?.[1] ?? '';
    const cut: string[] = [];
    for (const slot of [1, 0]) {
        await cmd([`clipsel 0 ${slot}`, 'aclip 0 3 3', 'aclip 0 11 0', 'aclip 0 12 0',
            ...[...Array(8).keys()].map((b) => `tog 0 ${b * 4} 38 100`), 'slen 0 0 31 38 72']);
        cut.push(await until(t.tx, `the slices of clip ${slot + 1}`, starts, (v) => v !== '', { within: 1500, every: 20 }).catch(() => ''));
    }
    const sounds = async (): Promise<number> => {
        let on = 0;
        const N = 120;
        for (let i = 0; i < N; i++) {
            on += Number(/(?:^| )acl=(\S+)/.exec(await status())?.[1].split(',')[10] ?? -1) >= 0 ? 1 : 0;
            await t.tx.frames(7);
        }
        return Math.round(on / N * 100);
    };
    await cmd(['aclip 0 3 2', 'play']);
    const equal = await sounds();
    await cmd(['aclip 0 3 3']);
    const own = await sounds();
    await cmd(['clipsel 0 1']);
    const other = await sounds();
    await cmd(['launch 0 1']);
    await t.tx.frames(800);                 // past the bar it waits for
    const launched = await sounds();
    const said = `sounding ${equal} % with equal slices, ${own} % at the hits, ${other} % with the other clip selected, ${launched} % once that is launched`;
    t.note('hits', said);
    t.check('two-hits-clips', 'a HITS clip keeps its slices while another one of its track is selected',
        cut.every((c) => c.length === 64) && equal > 42 && [own, other, launched].every((v) => v > 15 && v < 35),
        { expected: '16 slices each; about 50 %, then 25 % three times', actual: `${cut.map((c) => c.length / 4).join(' and ')} slices; ${said}` });

    // ── A6 ───────────────────────────────────────────────────────────────────
    /* Another file into the clip that plays: its settings and its notes stay,
     * so it sounds as often as before. Fields 10 and 11 of acl are not settings. */
    await cmd(['aclip 0 0 -6', 'aclip 0 10 5', 'aclip 0 12 1', 'aclip 0 13 90']);
    const settings = async (): Promise<string> =>
        (/(?:^| )acl=(\S+)/.exec(await status())?.[1] ?? '').split(',').filter((_, i) => i !== 10 && i !== 11).join();
    const set = await settings(), then = await ald();
    await t.tx.engineSet('aload', `0 1 ${WAV}`);
    const answer = await until(t.tx, 'the next WAV in that clip', ald, (v) => v !== then, { within: 3000, every: 30 }).catch(() => '');
    await t.tx.frames(200);
    const kept = await settings(), again = await sounds();
    t.check('next-file', 'another file in a clip that plays keeps its settings and its notes',
        answer.endsWith(':ok') && set !== '' && kept === set && again > 15 && again < 35,
        { expected: `${set}, sounding about 25 %`, actual: `${answer || 'no answer'}, ${kept}, sounding ${again} %` });
}, { needs: 'testbus', optIn: 'a measurement: fills all sixteen tracks' });
