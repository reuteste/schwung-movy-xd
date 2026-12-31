/* The stems of a Set with their Ableton Live Set (stems.rs, stem_writer.rs,
 * live_set.rs). The cargo tests pin the files; the box adds the real writer
 * beside the real audio thread, and the folder as it is copied to a computer.
 * A copy is left in .test-out/stems, to be opened in Live.
 *
 * Covers:
 *   S1 an export ends by itself, without a dropped block
 *   S2 the folder holds the Live Set, its project folder, a WAV a track, and
 *      the mix, with the volume knob all the way down
 *   S3 every file the Live Set names is there, at its full length
 *   S4 every pattern is a looping clip in the Session, inside its file, in the
 *      row of its scene
 *   S5 the selected clips are what they were
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { repoRoot } from '../engine.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { SSH_OPTS } from '../ssh.js';
import { until } from '../wait.js';

const run = promisify(execFile);
const SECOND = 6;
const NAME = 'movy-test-stems';
const DIR = `/data/UserData/movy-xd/exports/${NAME}`;

scenario('stems', async (t) => {
    fixture.setHost(t.host);
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const status = () => t.tx.engineGet('status');
    const field = (s: string, k: string): string => new RegExp(`(?:^| )${k}=(\\S+)`).exec(s)?.[1] ?? '';
    const ssh = (cmd: string) => run('ssh', [...SSH_OPTS, `ableton@${t.host}`, cmd]);

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    await t.tx.frames(300);
    /* The knob is not in the files: all the way down, the mix is there (S2). */
    const vol = await t.tx.engineGet('mfx:vol');
    await t.tx.engineSetQueued('mfx:vol', '0.0000');
    await ssh(`rm -rf ${DIR}`);
    t.need.register(async () => {
        await t.tx.engineSetQueued('mfx:vol', vol);
        await t.tx.engineSet('unstems', '');
        await t.tx.engineSet('cmd', `clipdel ${SECOND} 0;clipdel ${SECOND} 2`);
        await t.tx.engineSetQueued(`ch${SECOND}:synth:module`, '');
        await ssh(`rm -rf ${DIR}`);
    });
    /* A silent track gets no file, and the fixture's drum track has no
     * samples: a second synth beside its first track. */
    const line = `chain ${SECOND}: synth = obxd`, had = (await dev.logLines(line)).length;
    await t.tx.engineSetQueued(`ch${SECOND}:synth:module`, 'obxd');
    await until(t.tx, 'the second synth', () => dev.logLines(line), (v) => v.length > had, { within: 4000, every: 120 });
    /* A clip in scene 1, and one in scene 3, which the first track has none in. */
    await t.tx.engineSet('cmd', `stop;clipsel 0 0;clipsel ${SECOND} 2;tog ${SECOND} 0 60 100;clipsel ${SECOND} 0;tog ${SECOND} 0 48 100;tog ${SECOND} 10 55 100`);
    await t.tx.frames(200);

    const names = Array.from({ length: 16 }, (_, i) => [`Track ${i + 1}`, String(3 + i)]).concat([['', ''], ['', ''], ['', '']]);
    const before = await status(), was = field(before, 'stme');
    await t.tx.engineSet('stemsx', ['1', DIR, NAME, ...names.flat()].join('\t'));
    const end = await until(t.tx, 'the export to end', async () => field(await status(), 'stme'), (v) => v !== was,
        { within: 24000, every: 100 }).catch(() => '');
    const [, code, stems, drops] = end.split(':');
    t.note('export', end);
    const sess = field(await status(), 'sess');
    t.check('ends', 'the export ends by itself, without a dropped block',
        code === 'done' && Number(stems) >= 2 && drops === '0', { expected: '<n>:done:<stems>:0', actual: end || 'nothing' });

    const out = join(repoRoot(), '.test-out/stems');
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    await run('scp', ['-q', '-r', ...SSH_OPTS, `ableton@${t.host}:${DIR}`, out + '/']);
    const files = readdirSync(join(out, NAME));
    const wavs = files.filter((f) => f.endsWith('.wav'));
    t.check('folder', 'the folder holds the Live Set, its project folder, and a WAV for each track and the mix',
        files.includes(`${NAME}.als`) && files.includes('Ableton Project Info')
        && wavs.filter((f) => f.endsWith(' - scene 1.wav')).length === Number(stems) + 1 && wavs.filter((f) => f.endsWith(' - scene 3.wav')).length === 2
        && wavs.length === Number(stems) + 3,
        { expected: `${NAME}.als, Ableton Project Info, ${stems} + 1 WAVs of scene 1 and 2 of scene 3`, actual: files.join(', ') });

    const xml = files.includes(`${NAME}.als`) ? gunzipSync(readFileSync(join(out, NAME, `${NAME}.als`))).toString() : '';
    const named = [...new Set([...xml.matchAll(/<RelativePath Value="([^"]*\.wav)"/g)].map((m) => m[1]))];
    const sizes = [1, 3].map((s) => [...new Set(wavs.filter((f) => f.endsWith(` - scene ${s}.wav`)).map((f) => statSync(join(out, NAME, f)).size))]);
    t.check('linked', 'every file the Live Set names is there, and those of a scene have one length',
        named.length === wavs.length && named.every((f) => wavs.includes(f)) && sizes.every((s) => s.length === 1 && s[0] > 100000),
        { expected: wavs.join(', '), actual: `${named.join(', ')}; sizes ${sizes.map((s) => s.join('/')).join(', ')}` });
    /* Two passes of the longest clip: the first ends where the loop begins. */
    const session = (xml.match(/<ClipSlot><Value><AudioClip /g) ?? []).length;
    const loops = [...xml.matchAll(/<LoopStart Value="([^"]*)"\/><LoopEnd Value="([^"]*)"\/>/g)].map((m) => [Number(m[1]), Number(m[2])]);
    t.check('session', 'every pattern is a clip in the Session that loops its second pass',
        session === wavs.length && !xml.includes('<Events><AudioClip ') && loops.length === session && loops.every(([a, b]) => a > 0 && b === 2 * a)
        && (xml.match(/<Name Value="Scene [13]"\/>/g) ?? []).length === 2,
        { expected: `${wavs.length} clips, each loop as long as what is before it`, actual: `${session} clips, loops ${loops.map((l) => l.join('-')).join(', ')}` });
    t.check('selection', 'the selected clips are what they were, not those of the last scene',
        sess !== '' && sess === field(before, 'sess'), { expected: field(before, 'sess'), actual: sess });
}, { optIn: 'writes an export to the box' });
