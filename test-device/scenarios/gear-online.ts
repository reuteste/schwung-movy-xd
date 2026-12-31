/* MORE DEVICES: a device's file from GitHub, picked and loaded on the Move
 * itself (src/gear/gear-online.ts, host/fetch.c). Needs the Move on the net.
 *
 *   O1 DEVICE, MORE DEVICES: the list comes, asked for by the Move's own curl
 *   O2 the first device of the first maker: its file is in the user's folder,
 *      the same bytes GitHub has, and the device is on the track
 *   O3 no frame came late while either was on its way, and movy-host never
 *      forked: with the engine playing, a stall here is a click in the music.
 *      The frame that puts the device's module on the track is not counted: the
 *      engine loads every synth in one (`load=`), chosen here or from the chain
 *   O4 Back while a file is on its way: nothing is left of it
 * The first maker has the largest file of all as its first device. The user's
 * folder is as it was afterwards.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { until } from '../wait.js';
import { CC_BACK, CC_PLAY, CC_TRACK_BASE } from '../midi.js';
import { SSH_OPTS } from '../ssh.js';

const run = promisify(execFile);
const RAW = 'https://raw.githubusercontent.com/reuteste/movy-xd-gear/main/';
const GEAR = '/data/UserData/UserLibrary/Movy-XD/Gear', ASIDE = '/data/UserData/tmp/movy-xd-test-gear';
const SHIFT = 49, DEVICE_ROW = 3, MODULE = 'movy-gear';

scenario('gear-online', async (t) => {
    fixture.setHost(t.host);
    const ssh = async (cmd: string): Promise<string> => (await run('ssh', [...SSH_OPTS, `ableton@${t.host}`, cmd])).stdout.trim();
    const list = await (await fetch(RAW + 'index.json')).json() as { makers: Record<string, string[]> };
    const maker = Object.keys(list.makers).filter((m) => m).sort((a, b) => a.localeCompare(b))[0];
    const file = `${maker} ${list.makers[maker][0]}`;
    const size = (await (await fetch(`${RAW}gear/${encodeURIComponent(file)}.json`)).arrayBuffer()).byteLength;
    t.note('device', `${file}, ${size} bytes`);

    /* The user may have this very file: theirs goes aside and comes back. */
    await ssh(`mkdir -p ${GEAR} ${ASIDE} && if [ -f '${GEAR}/${file}.json' ]; then mv '${GEAR}/${file}.json' ${ASIDE}/; fi`);
    t.need.register(async () => {
        await ssh(`rm -f '${GEAR}/${file}.json'; if [ -f '${ASIDE}/${file}.json' ]; then mv '${ASIDE}/${file}.json' ${GEAR}/; fi; rmdir ${ASIDE}`);
    });

    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const hb = t.tx.hostBus!;
    const get = (key: string): Promise<string> => t.tx.engineGet(key).catch(() => '');
    const turn = async (n: number): Promise<void> => {
        for (let i = 0; i < Math.abs(n); i++) { await dev.tap.jogTurn(n > 0 ? 1 : -1); await t.tx.frames(12); }
    };
    const click = async (): Promise<void> => { await dev.tap.jog(); await t.tx.frames(60); };
    const late = async (): Promise<number> => (await hb.state()).late_frames;
    /** How the request that began after `from` ended, or ''. */
    const ended = async (from: number, name: string): Promise<string> => {
        const line = async (): Promise<string> =>
            (await hb.logTail(from, 'gear online:')).lines.map((l) => l.text).find((x) => x.includes(name + ' ended with')) ?? '';
        return until(t.tx, name, line, (l) => l !== '', { within: 12000, every: 100 }).catch(() => '');
    };

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    await dev.selectTrack(0);
    await dev.tap.cc(CC_PLAY);
    await t.tx.frames(300);

    /* TYPE is two rows above the one the menu opens on; EXT five below AUTO. */
    await dev.holdCc(SHIFT, () => dev.tap.cc(CC_TRACK_BASE + 3));
    await t.tx.frames(60);
    await turn(-2); await click(); await turn(5); await click();
    const rows = Number(await ssh(`ls ${GEAR}/*.json 2>/dev/null | wc -l`)) + DEVICE_ROW;
    await turn(rows);                       // past the last row: the list holds there
    const from = await hb.logSeq(), before = await late();
    await click();
    const index = await ended(from, 'index.json');
    t.check('list', 'the list comes', /ended with 0$/.test(index), { expected: 'ended with 0', actual: index || 'no answer: is the Move on the net?' });
    if (!/ended with 0$/.test(index)) return;

    await click();                          // the first maker
    await click();                          // its first device
    await click();                          // ...and yes, the fixture's synth goes
    const name = await until(t.tx, 'the device', () => get('ch0:synth_module'), (v) => v === MODULE, { within: 12000, every: 100 })
        .catch(() => get('ch0:synth_module'));
    const there = await ssh(`wc -c < '${GEAR}/${file}.json'`).catch(() => 'no file');
    const plays = await get('ch0:synth:gear_file');
    t.check('device', 'its file is here, whole, and on the track', name === MODULE && Number(there) === size && plays === file,
        { expected: `${file}, ${size} bytes`, actual: `${plays || name}, ${there}` });

    /* The frame of the load, and a late transfer right behind it. */
    let loadAt = -9;
    const loads = (await hb.logTail(from, 'audio: ')).lines.map((l) => l.text).filter((l) => {
        const at = Number(/(?:frame|transfer) (\d+)/.exec(l)?.[1]);
        if (Number(/ load=(\d+)/.exec(l)?.[1]) > 1000) loadAt = at;
        return at - loadAt >= 0 && at - loadAt <= 3;
    }).length;
    const all = await late() - before, stalls = all - loads;
    const forks = (await hb.logTail(from, 'fork by')).lines.map((l) => l.text);
    t.check('smooth', 'no frame came late, and nothing was forked', stalls === 0 && forks.length === 0,
        { expected: '0 late, no fork', actual: `${stalls} late (${all} with the load of the module), ${forks.join('; ') || 'no fork'}` });

    await ssh(`rm -f '${GEAR}/${file}.json'`);
    await dev.holdCc(SHIFT, () => dev.tap.cc(CC_TRACK_BASE + 3));
    await t.tx.frames(60);
    await turn(3); await click();           // DEVICE
    await turn(rows); await click();        // MORE DEVICES: the list is kept
    await click();
    await dev.tap.jog();                    // the device, and out again at once
    await dev.tap.cc(CC_BACK);
    await t.tx.frames(1200);
    const left = await ssh(`ls '${GEAR}/${file}.json' /data/UserData/tmp/movy-xd/*.part 2>/dev/null; true`);
    t.check('back', 'Back gives it up, and nothing is left', left === '', { expected: '(nothing)', actual: left || '(nothing)' });
    await dev.tap.cc(CC_BACK); await dev.tap.cc(CC_BACK); await dev.tap.cc(CC_BACK);
    await dev.tap.cc(CC_PLAY);
});
