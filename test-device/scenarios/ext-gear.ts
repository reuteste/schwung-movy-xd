/* EXT tracks: the `movy-gear` module (engine/crates/gear) in a track's synth
 * slot plays and controls a synth on USB-A.
 *
 * Covers, each as the bytes that leave on cable 2:
 *   G1 the module loads from where launch.sh links it, with the file it is told
 *   G2 nothing leaves before a control is touched: the synth's patch is its own
 *   G3 a pad's note on and off
 *   G4 a control as CC, as NRPN and as SysEx; the last two from a file put
 *      where a user puts theirs, taken away again afterwards
 *   G5 the channel set on the track moves notes and controls
 *   G6 RESEND sends the touched control again, and only that one
 *   G7 a device that goes ends its notes first
 *   G8 an LFO on a control is still sent after seconds of silence: a track
 *      without sound of its own does not go to sleep
 *   G9 four tracks with LFOs together stay under the cable's speed, and a note
 *      still gets out between them, never inside a SysEx
 * With a synth plugged in it hears all of this; nothing is stored in it.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { until } from '../wait.js';
import { PAD_NOTE_BASE } from '../midi.js';
import { SSH_OPTS } from '../ssh.js';

const run = promisify(execFile);

const MODULE = 'movy-gear';
const CC = 'Korg minilogue xd', OWN = 'movy-xd device test';
/* F0 7D is the number for tests: no maker's gear listens to it. */
const OWN_FILE = JSON.stringify({ name: OWN, pages: [{ name: 'Test', params: [
    { name: 'Wide', max: 200, nrpn: 257 }, { name: 'Long', max: 63, syx: 'F0 7D 3y 03 41 02 xx F7' }] }] });
const GEAR = '/data/UserData/UserLibrary/Movy-XD/Gear';
/* How many bytes a USB-MIDI packet carries, by its code index. */
const SIZE = [0, 0, 2, 3, 3, 1, 2, 3, 3, 3, 3, 3, 2, 2, 3, 1];
/* A 5-pin cable carries 3125 bytes a second, and a frame lasts 2.9 ms. */
const CABLE_PER_FRAME = 3125 * 128 / 44100;

scenario('ext-gear', async (t) => {
    fixture.setHost(t.host);
    const ssh = (cmd: string): Promise<unknown> => run('ssh', [...SSH_OPTS, `ableton@${t.host}`, cmd]);
    await ssh(`mkdir -p ${GEAR} && printf '%s' '${OWN_FILE}' > '${GEAR}/${OWN}.json'`);
    t.need.register(async () => { await ssh(`rm -f '${GEAR}/${OWN}.json'`); });
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const hb = t.tx.hostBus!;
    const ep = (key: string, value: string): Promise<void> => t.tx.engineSetQueued(key, value);
    const get = (key: string): Promise<string> => t.tx.engineGet(key).catch(() => '');

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    await dev.selectTrack(0);
    for (const ch of [0, 1, 2, 3]) {
        const module = await get(`ch${ch}:synth_module`), state = module ? await get(`ch${ch}:synth:state`) : '';
        t.need.register(async () => {
            await ep(`ch${ch}:lfo1:enabled`, '0');
            await ep(`ch${ch}:synth:module`, module);
            if (state) await ep(`ch${ch}:synth:state`, state);
        });
    }

    /** What leaves on USB-A while `play` runs and `frames` after it, as bytes. */
    const sent = async (play: () => Promise<void>, frames = 60): Promise<number[]> => {
        await hb.subscribeMidiOut();
        await play();
        await t.tx.frames(frames);
        return (await hb.dumpMidiOut()).filter((e) => (e.bytes[0] >> 4) === 2)
            .flatMap((e) => e.bytes.slice(1, 1 + SIZE[e.bytes[0] & 15]));
    };
    const hex = (b: number[]): string => b.map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');
    const put = async (ch: number, file: string): Promise<string> => {
        await ep(`ch${ch}:synth:module`, MODULE);
        await ep(`ch${ch}:synth:state`, JSON.stringify({ file }));
        return until(t.tx, `${file} on track ${ch + 1}`, () => get(`ch${ch}:synth:name`), (v) => v === file,
            { within: 6000, every: 100 }).catch(() => get(`ch${ch}:synth:name`));
    };
    /** The key of a control, by what the device's file calls it. */
    const key = async (ch: number, name: string): Promise<string> => {
        const all = JSON.parse(await get(`ch${ch}:synth:chain_params`) || '[]') as { key: string; name: string }[];
        return all.find((p) => p.name === name)?.key ?? 'gone';
    };
    const grade = (id: string, what: string, want: string, got: number[]): void => {
        t.check(id, what, hex(got) === want, { expected: want || '(nothing)', actual: hex(got).slice(0, 300) || '(nothing)' });
    };

    let loaded = '';
    const quiet = await sent(async () => { loaded = await put(0, CC); });
    t.check('loads', 'the module loads with the file it is told', loaded === CC, { expected: CC, actual: loaded || '(nothing)' });
    const heard = hex(quiet).replace(/B. 7B 00 ?/g, '').trim();
    t.check('untouched', 'a device just loaded sends none of its controls', heard === '', { expected: '(nothing)', actual: heard });

    /* Its velocity is the user's setting (FULL VELOCITY), so it is only taken over. */
    const tap = await sent(() => dev.tap.note(PAD_NOTE_BASE, 100));
    const n = tap[1] ?? 0, v = tap[2] || 1;
    grade('note', 'a pad leaves as its note on and off', `90 ${hex([n, v])} 80 ${hex([n, 0])}`, tap);

    const level = await key(0, 'Shape');
    grade('cc', 'a control leaves as its CC', 'B0 24 63', await sent(() => ep(`ch0:synth:${level}`, '99')));
    grade('resend', 'RESEND sends the one control that was touched', 'B0 24 63', await sent(() => ep('ch0:synth:gear_resend', '1')));
    await ep('ch0:synth:gear_channel', '5');
    grade('channel', 'the track\'s channel moves it', 'B4 24 0A', await sent(() => ep(`ch0:synth:${level}`, '10')));
    grade('channel-note', 'and the notes', `94 ${hex([n, v])} 84 ${hex([n, 0])}`, await sent(() => dev.tap.note(PAD_NOTE_BASE, 100)));

    const pad = (status: number, val: number): Promise<void> => t.tx.uiMidi([status >> 4, status, PAD_NOTE_BASE, val]);
    const ends = `94 ${hex([n, v])} 84 ${hex([n, 0])} B4 7B 00`;
    const swap = await sent(async () => { await pad(0x90, 100); await t.tx.frames(30); loaded = await put(0, OWN); });
    await pad(0x80, 0);
    await t.tx.frames(30);
    t.check('swap', 'a device that goes ends the note that is held', hex(swap) === ends && loaded === OWN,
        { expected: `${ends}, then ${OWN}`, actual: `${hex(swap)}, ${loaded}` });
    grade('nrpn', 'an NRPN leaves as its four CCs', 'B0 63 02 B0 62 01 B0 06 01 B0 26 48', await sent(async () => { await ep(`ch0:synth:${await key(0, 'Wide')}`, '200'); }));

    grade('sysex', 'a SysEx control leaves as its message', 'F0 7D 30 03 41 02 15 F7', await sent(async () => { await ep(`ch0:synth:${await key(0, 'Long')}`, '21'); }));

    /* An LFO after five seconds without a note. */
    const lfo = async (ch: number, param: string, hz: string): Promise<void> => {
        for (const [k, v] of [['target', 'synth'], ['target_param', param], ['sync', '0'], ['rate_hz', hz], ['depth', '1.0'], ['shape', '0'], ['enabled', '1']]) {
            await ep(`ch${ch}:lfo1:${k}`, v);
        }
    };
    await lfo(0, await key(0, 'Long'), '2');
    await t.tx.frames(1700);
    const moved = await sent(async () => {}, 350);
    const messages = hex(moved).split('F0 ').filter(Boolean).length;
    t.check('awake', 'an LFO still moves the control after seconds of silence', messages >= 5,
        { expected: 'at least 5 messages in a second', actual: String(messages) });

    /* Four of them, as fast as an LFO goes. */
    for (const ch of [1, 2, 3]) await put(ch, OWN);
    for (const ch of [0, 1, 2, 3]) await lfo(ch, await key(ch, 'Long'), '20');
    await t.tx.frames(200);
    const FRAMES = 1000;
    const busy = await sent(async () => { await t.tx.frames(FRAMES / 2); await dev.tap.note(PAD_NOTE_BASE, 100); }, FRAMES / 2);
    const perFrame = busy.length / FRAMES;
    t.note('bytesPerFrame', perFrame);
    t.check('paced', 'four LFOs together stay under the cable\'s speed', perFrame > 0.5 && perFrame < CABLE_PER_FRAME,
        { expected: `0.5 to ${CABLE_PER_FRAME.toFixed(1)} bytes a frame`, actual: perFrame.toFixed(2) });
    let open = false, broken = 0, notes = 0;
    for (const b of busy) {
        if (b === 0xF0) { if (open) broken++; open = true; }
        else if (b === 0xF7) open = false;
        else if (b & 0x80) { if (open) broken++; if ((b & 0xF0) === 0x90) notes++; }
    }
    t.check('whole', 'a note gets out between them and never cuts a SysEx', broken === 0 && notes >= 1,
        { expected: 'at least 1 note, 0 cut messages', actual: `${notes} notes, ${broken} cut` });
});
