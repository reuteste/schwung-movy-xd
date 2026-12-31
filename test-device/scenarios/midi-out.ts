/* The third-party MIDI Out module (chaolue/schwung-midi-out) in a movy track's
 * MIDI FX slot must put the track's notes on USB-A.
 *
 * What it proves: a pad played on track 0 reaches the module's on_midi through
 * movy's chain host, the module's midi_send_external lands on movy's vtable
 * copy, and the packets leave on cable 2 of the SPI out mailbox, on the channel
 * the module was told — which is what the midi_out tap shows.
 *
 * Covers:
 *   O1 with MIDI Out loaded, a pad press puts note-on and note-off on cable 2,
 *      on the channel set on the module
 *   O2 changing the channel moves the output (the param reaches the module)
 *   O3 control: with the slot emptied the same press puts nothing on cable 2
 *      (O1 is not vacuous — something else on cable 2 would fail this)
 *   O4 Chord in MIDI FX 1 and MIDI Out in MIDI FX 2: one pad leaves as three
 *      notes, so the second slot runs, after the first
 *   O5 pad pressure (injected as the pads send it) leaves as poly aftertouch for
 *      the note, is taken back on release, and as channel pressure under CHANNEL
 *   O6 a USB keyboard's CC, sustain pedal and channel pressure reach the chain
 *   O7 PRESSURE OFF sends none (O5 is not vacuous)
 *   O8 pressure recorded with Rec, and taken by Capture, comes out of the clip
 *      with its note: rising as it was pressed, 0 right before the note-off
 * That a finger on a real pad produces the packet O5 injects is not proven here.
 *
 * The module is third-party and not part of movy, so a box may not have it:
 * the virtual device's /data snapshot predates its install. The scenario then
 * installs the pinned release itself rather than grading the box's inventory.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { until } from '../wait.js';
import { PAD_NOTE_BASE } from '../midi.js';
import { SSH_OPTS } from '../ssh.js';

const run = promisify(execFile);
const MODULE = 'midi-out';
const SLOT = 'ch0:midi_fx1';
const SLOT2 = 'ch0:midi_fx2';
const RELEASE = 'https://github.com/chaolue/schwung-midi-out/releases/download/v0.2.0/midi-out-module.tar.gz';
const MODULES = '/data/UserData/schwung/modules/midi_fx';

/* Staged under /data and swapped in by rename, as the module's own
 * install.sh does: /tmp on a Move sits on a root filesystem that is usually
 * full. */
async function ensureInstalled(host: string): Promise<boolean> {
    const ssh = async (cmd: string) => (await run('ssh', [...SSH_OPTS, `ableton@${host}`, cmd])).stdout;
    if ((await ssh(`test -f ${MODULES}/${MODULE}/dsp.so && echo y || true`)).trim() === 'y') return false;
    const cache = join(tmpdir(), 'movy-test-midi-out');
    const tgz = join(cache, 'midi-out-v0.2.0.tar.gz');
    if (!existsSync(tgz)) {
        mkdirSync(cache, { recursive: true });
        await run('curl', ['-fsSL', '-o', tgz, RELEASE]);
    }
    const stage = '/data/UserData/schwung/.install-staging/midi-out';
    await ssh(`rm -rf ${stage} && mkdir -p ${stage} ${MODULES}`);
    await run('scp', ['-q', ...SSH_OPTS, tgz, `ableton@${host}:${stage}/module.tar.gz`]);
    await ssh(`set -e; cd ${stage}; tar -xzf module.tar.gz; test -f ${MODULE}/dsp.so; `
        + `rm -rf ${MODULES}/${MODULE}; mv ${MODULE} ${MODULES}/${MODULE}; cd /; rm -rf ${stage}`);
    return true;
}

scenario('midi-out', async (t) => {
    t.note('installed', await ensureInstalled(t.host));
    fixture.setHost(t.host);
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const hb = t.tx.hostBus!;
    const ep = (key: string, value: string): Promise<void> => t.tx.engineSetQueued(key, value);

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    await dev.selectTrack(0);
    const before = await t.tx.engineGet(`${SLOT}_module`).catch(() => '');
    t.note('midiFx1Before', before);
    t.need.register(async () => { await ep(`${SLOT}:module`, before); });

    /* Cable 2 is USB-A; a cable-0/1 packet is an LED or Move's own traffic. */
    const usbA = async (chan: number) => {
        await hb.subscribeMidiOut();
        await dev.tap.note(PAD_NOTE_BASE, 100);
        await t.tx.frames(60);
        const evs = await hb.dumpMidiOut();
        return evs.filter((e) => (e.bytes[0] >> 4) === 2 && (e.bytes[1] & 0x0F) === chan - 1);
    };
    const onOff = (evs: { bytes: number[] }[]) => ({
        on: evs.filter((e) => (e.bytes[1] & 0xF0) === 0x90 && e.bytes[3] > 0).length,
        off: evs.filter((e) => (e.bytes[1] & 0xF0) === 0x80 || ((e.bytes[1] & 0xF0) === 0x90 && e.bytes[3] === 0)).length,
    });

    await ep(`${SLOT}:module`, MODULE);
    const loaded = await until(t.tx, 'midi-out to load in midi_fx1', () => t.tx.engineGet(`${SLOT}_module`),
        (v) => v === MODULE, { within: 6000, every: 200 }).catch(() => t.tx.engineGet(`${SLOT}_module`));
    t.check('loaded', 'MIDI Out loads into the track MIDI FX slot',
        loaded === MODULE, { expected: MODULE, actual: loaded || '(empty)' });

    await ep(`${SLOT}:channel`, '5');
    await t.tx.frames(30);
    const e5 = await usbA(5);
    t.note('chan5', e5);
    const c5 = onOff(e5);
    t.check('usb-a-notes', 'a pad press leaves on cable 2 as note-on and note-off on channel 5',
        c5.on >= 1 && c5.off >= 1, { expected: '>=1 note-on and >=1 note-off, cable 2, ch 5', actual: JSON.stringify({ ...c5, evs: e5 }) });

    await ep(`${SLOT}:channel`, '9');
    await t.tx.frames(30);
    const e9 = await usbA(9);
    const stale = (await usbA(5)).length;
    t.check('usb-a-channel', 'changing the module channel moves the output to channel 9',
        onOff(e9).on >= 1 && stale === 0, { expected: 'note-on on ch 9, nothing new on ch 5', actual: JSON.stringify({ ch9: onOff(e9), ch5: stale }) });

    await ep(`${SLOT}:module`, '');
    await until(t.tx, 'the slot to empty', () => t.tx.engineGet(`${SLOT}_module`), (v) => v === '', { within: 6000, every: 200 }).catch(() => '');
    await t.tx.frames(30);
    const none = [...(await usbA(5)), ...(await usbA(9))];
    t.check('usb-a-control', 'with the slot emptied the same press puts nothing on cable 2',
        none.length === 0, { expected: '0 cable-2 channel 5/9 packets', actual: JSON.stringify(none) });

    /* ── The second slot, pressure and the keyboard's controllers ─────────── */
    const before2 = await t.tx.engineGet(`${SLOT2}_module`).catch(() => '');
    t.need.register(async () => { await ep(`${SLOT2}:module`, before2); });
    t.need.register(async () => { await ep('padpress', '1'); });
    const load = async (slot: string, id: string): Promise<string> => {
        await ep(`${slot}:module`, id);
        return until(t.tx, `${id || 'nothing'} in ${slot}`, () => t.tx.engineGet(`${slot}_module`), (v) => v === id,
            { within: 6000, every: 200 }).catch(() => t.tx.engineGet(`${slot}_module`));
    };
    /* What leaves on channel 7 while `play` runs, as "status d1 d2" (hex status). */
    const hears = async (play: () => Promise<void>): Promise<string[]> => {
        await hb.subscribeMidiOut();
        await play();
        await t.tx.frames(60);
        return (await hb.dumpMidiOut()).filter((e) => (e.bytes[0] >> 4) === 2 && (e.bytes[1] & 0x0F) === 6)
            .map((e) => `${(e.bytes[1] & 0xF0).toString(16)} ${e.bytes[2]} ${e.bytes[3]}`);
    };
    const pad = (status: number, val: number): Promise<void> =>
        t.tx.uiMidi([status >> 4, status, PAD_NOTE_BASE, val]);
    const pressed = async (): Promise<void> => {
        await pad(0x90, 100); await t.tx.frames(10);
        await pad(0xA0, 90); await t.tx.frames(10);
        await pad(0x80, 0);
    };
    const count = (evs: string[], kind: string) => evs.filter((e) => e.startsWith(kind)).length;

    const second = await load(SLOT2, MODULE);
    await ep(`${SLOT2}:channel`, '7');
    await t.tx.frames(30);
    t.check('slot2-loads', 'MIDI Out loads into MIDI FX 2 with MIDI FX 1 empty',
        second === MODULE, { expected: MODULE, actual: second || '(empty)' });

    await ep('padpress', '1');
    const poly = await hears(pressed);
    /* The velocity is the user's setting (FULL VELOCITY), so it is only taken over. */
    const [, note, vel] = (poly.find((e) => e.startsWith('90 ')) ?? '').split(' ');
    t.check('pressure-poly', 'pad pressure leaves as poly aftertouch for the note, back to 0 before its note-off',
        !!note && poly.join() === `90 ${note} ${vel},a0 ${note} 90,a0 ${note} 0,80 ${note} 0`,
        { expected: '90 n v, a0 n 90, a0 n 0, 80 n 0', actual: poly.join(', ') || '(nothing)' });

    await ep('padpress', '2');
    const chan = await hears(pressed);
    t.check('pressure-channel', 'under CHANNEL it leaves as channel pressure',
        count(chan, 'd0 90') === 1 && count(chan, 'd0 0') === 1 && count(chan, 'a0') === 0,
        { expected: 'd0 90 and d0 0, no a0', actual: chan.join(', ') || '(nothing)' });

    await ep('padpress', '0');
    const off = await hears(pressed);
    t.check('pressure-off', 'under OFF the note plays and no pressure leaves',
        count(off, '90') === 1 && count(off, 'a0') + count(off, 'd0') === 0,
        { expected: 'one 90, no a0 or d0', actual: off.join(', ') || '(nothing)' });
    await ep('padpress', '1');

    /* A clip of its own in the last slot, a bar long: 1500 frames hold a whole
     * pass of it. */
    const recorded = async (start: string, end: string): Promise<{ ok: boolean; heard: string }> => {
        await t.tx.engineSet('cmd', 'stop;clipdelat 0 7;clipsel 0 7;tog 0 0 24 1;play');
        await t.tx.frames(150);
        if (start) await t.tx.engineSet('cmd', start);
        await t.tx.frames(150);
        await pad(0x90, 100);
        for (let v = 10; v <= 90; v += 10) { await t.tx.frames(8); await pad(0xA0, v); }
        await t.tx.frames(10);
        await pad(0x80, 0);
        await t.tx.frames(60);
        await t.tx.engineSet('cmd', end);
        const all = (await hears(async () => { await t.tx.frames(1500); })).filter((e) => e.split(' ')[1] === note);
        const on = all.findIndex((e) => e.startsWith('90 '));
        const off = all.findIndex((e, i) => i > on && e.startsWith('80 '));
        const pass = on < 0 || off < 0 ? [] : all.slice(on + 1, off);
        const vals = pass.map((e) => Number(e.split(' ')[2]));
        const rise = vals.slice(0, -1);
        return {
            ok: rise.length >= 8 && pass.every((e) => e.startsWith('a0 ')) && rise[0] < 40
                && Math.max(...rise) >= 85 && rise.every((v, i) => !i || v >= rise[i - 1]) && vals[vals.length - 1] === 0,
            heard: (on < 0 ? all : all.slice(on, off + 1)).join(', ') || '(nothing)',
        };
    };
    try {
        const rec = await recorded('rec 0', 'rec 0');
        t.check('pressure-recorded', 'a press recorded with Rec plays back with its note, back to 0 before the note-off',
            rec.ok, { expected: '90 n, a0 n rising past 85, a0 n 0, 80 n', actual: rec.heard });
        const cap = await recorded('', 'cap 0');
        t.check('pressure-captured', 'a press taken by Capture plays back the same way',
            cap.ok, { expected: '90 n, a0 n rising past 85, a0 n 0, 80 n', actual: cap.heard });
    } finally {
        await t.tx.engineSet('cmd', 'stop;clipdelat 0 7;clipsel 0 0').catch(() => {});
        await t.tx.frames(30);
    }

    const keys = await hears(async () => {
        await t.tx.uiMidi([0x2B, 0xB3, 74, 33]);
        await t.tx.uiMidi([0x2B, 0xB3, 64, 127]);
        await t.tx.uiMidi([0x2D, 0xD3, 55, 0]);
        await t.tx.uiMidi([0x2D, 0xD3, 0, 0]);
        await t.tx.uiMidi([0x2B, 0xB3, 64, 0]);
    });
    t.check('keyboard-controllers', 'a USB keyboard\'s CC 74, pedal and channel pressure reach the chain in order',
        keys.join() === 'b0 74 33,b0 64 127,d0 55 0,d0 0 0,b0 64 0',
        { expected: 'b0 74 33, b0 64 127, d0 55 0, d0 0 0, b0 64 0', actual: keys.join(', ') || '(nothing)' });

    const first = await load(SLOT, 'chord');
    await ep(`${SLOT}:type`, 'major');
    await t.tx.frames(30);
    const three = await hears(() => dev.tap.note(PAD_NOTE_BASE, 100));
    t.check('slot-order', 'Chord in MIDI FX 1 feeds MIDI Out in MIDI FX 2: one pad, three notes on and off',
        first === 'chord' && count(three, '90') === 3 && count(three, '80') === 3,
        { expected: '3 note-ons, 3 note-offs', actual: `${first}: ${three.join(', ') || '(nothing)'}` });
    await load(SLOT, '');
    await load(SLOT2, before2);
});
