/* An EXT track from the buttons: what `ext-gear` proves of the module, here
 * through the screens a player uses, as the bytes that leave on USB-A.
 *
 *   E1 Shift + track, TYPE, EXT and a device: the module is in the synth slot
 *   E2 a knob of the device's page leaves as its CC
 *   E3 Undo sends where the knob was
 *   E4 a step lock leaves on its step, and the knob's own value after it
 *   E5 a macro turns the control
 *   E6 closed and opened again: the device, its value and its lock are there,
 *      and RESEND (a row only an EXT track has) sends the control
 */
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { until } from '../wait.js';
import { CC_BACK, CC_PLAY, CC_TRACK_BASE, CC_UNDO, STEP_NOTE_BASE } from '../midi.js';

const FILE = 'Korg minilogue xd', MODULE = 'movy-gear';
const SHIFT = 49, STEP_8 = STEP_NOTE_BASE + 7, LOCKED = STEP_NOTE_BASE + 8;
/* VCO 1 SHAPE: knob 4 of the device's first page, CC 36. */
const KNOB = 3, CC = 0x24;
/* Two bars at the fixture's tempo, so that a step comes round at least once. */
const BARS = 1500;

scenario('ext-track', async (t) => {
    fixture.setHost(t.host);
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const hb = t.tx.hostBus!;
    const get = (key: string): Promise<string> => t.tx.engineGet(key).catch(() => '');
    const turn = async (n: number): Promise<void> => {
        for (let i = 0; i < Math.abs(n); i++) { await dev.tap.jogTurn(n > 0 ? 1 : -1); await t.tx.frames(20); }
    };
    const click = async (): Promise<void> => { await dev.tap.jog(); await t.tx.frames(60); };
    const menu = async (rows: number): Promise<void> => {
        await dev.holdCc(SHIFT, () => dev.tap.cc(CC_TRACK_BASE + 3));
        await t.tx.frames(60);
        await turn(rows);
        await click();
    };
    /** The values CC 36 left with while `play` ran and `frames` after it. */
    const sent = async (play: () => Promise<unknown>, frames = 90): Promise<number[]> => {
        await hb.subscribeMidiOut();
        await play();
        await t.tx.frames(frames);
        return (await hb.dumpMidiOut()).filter((e) => (e.bytes[0] >> 4) === 2 && e.bytes[1] === 0xB0 && e.bytes[2] === CC)
            .map((e) => e.bytes[3]);
    };
    /** The page with SHAPE on knob 4, from wherever the track is. */
    const toPage = async (): Promise<string> => {
        const name = async (): Promise<string> => String(((await probe.page()).cells ?? [])[KNOB]?.name ?? '');
        for (let i = 0; i < 2 && !/SHAPE/i.test(await name()); i++) await click();
        return name();
    };
    const played = async (): Promise<number[]> => {
        const v = await sent(() => dev.tap.cc(CC_PLAY), BARS);
        await dev.tap.cc(CC_PLAY);
        await t.tx.frames(60);
        return v;
    };

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    await dev.selectTrack(0);

    // TYPE is two rows above the one the menu opens on; EXT five below AUTO.
    await menu(-2);
    await turn(5);
    await click();
    await click();   // DEVICE: the first of the list
    await click();   // ...and yes, the fixture's synth goes
    const name = await until(t.tx, 'the device', () => get('ch0:synth:name'), (v) => v === FILE, { within: 6000, every: 100 })
        .catch(() => get('ch0:synth:name'));
    const module = await get('ch0:synth_module');
    t.check('type', 'TYPE, EXT and a device put it on the track', name === FILE && module === MODULE,
        { expected: `${MODULE} with ${FILE}`, actual: `${module} with ${name}` });
    if (name !== FILE) return;

    await t.tx.frames(200);
    const cell = await toPage();
    t.note('knob4', cell);
    const first = await sent(() => dev.knobHold(KNOB, () => dev.tap.knob(KNOB, 12)));
    const base = first[first.length - 1] ?? -1;
    t.check('knob', 'a knob of its page leaves as its CC', /SHAPE/i.test(cell) && base > 0,
        { expected: 'SHAPE, B0 24 above 0', actual: `${cell}, ${first.join(' ') || '(nothing)'}` });
    /* Turns that follow each other quickly are one step of Undo. */
    await t.tx.frames(1200);
    const second = await sent(() => dev.knobHold(KNOB, () => dev.tap.knob(KNOB, 12)));
    const back = await sent(() => dev.tap.cc(CC_UNDO));
    t.check('undo', 'Undo sends where the knob was', second.length > 0 && back[back.length - 1] === base,
        { expected: `${base} after ${second.join(' ')}`, actual: back.join(' ') || '(nothing)' });

    await dev.tap.note(STEP_NOTE_BASE, 127);
    await t.tx.frames(60);
    await dev.hold(LOCKED, async () => {
        await t.tx.frames(60);
        for (let i = 0; i < 4; i++) { await dev.tap.knob(KNOB, 12); await t.tx.frames(30); }
        await t.tx.frames(60);
    });
    const run = await played();
    const lock = Math.max(...run, -1), at = run.indexOf(lock);
    t.check('lock', 'a step lock leaves on its step, and the knob\'s value after it', lock > base && run.slice(at).includes(base),
        { expected: `above ${base}, then ${base}`, actual: run.join(' ') || '(nothing)' });

    await dev.holdCc(SHIFT, () => dev.tap.note(STEP_8));
    await t.tx.frames(60);
    await dev.knobHold(0, async () => { await t.tx.frames(30); await dev.tap.jog(); });
    await t.tx.frames(60);
    await click();   // ADD KNOBS
    const there = await toPage();
    await dev.knobHold(KNOB, async () => { await dev.tap.knob(KNOB, 12); await t.tx.frames(60); });
    await t.tx.frames(200);
    await dev.holdCc(SHIFT, () => dev.tap.note(STEP_8));
    await t.tx.frames(60);
    const macro = await sent(() => dev.knobHold(0, async () => {
        for (let i = 0; i < 6; i++) { await dev.tap.knob(0, 12); await t.tx.frames(20); }
    }));
    t.check('macro', 'a macro turns the control', macro.length > 1 && macro[macro.length - 1] > macro[0],
        { expected: 'B0 24, rising', actual: `${there}: ${macro.join(' ') || '(nothing)'}` });
    await dev.tap.cc(CC_BACK);

    await dev.reopen(probe);
    await dev.selectTrack(0);
    const again = await until(t.tx, 'the device after reopening', () => get('ch0:synth:name'), (v) => v === FILE, { within: 6000, every: 100 })
        .catch(() => get('ch0:synth:name'));
    const resent = await sent(() => menu(7));
    t.check('reopen', 'the device is back, and RESEND sends its control', again === FILE && resent.length === 1,
        { expected: `${FILE}, B0 24 once`, actual: `${again}, ${resent.join(' ') || '(nothing)'}` });
    const rerun = await played();
    t.check('reopen-lock', 'and its lock still plays', rerun.includes(lock), { expected: String(lock), actual: rerun.join(' ') || '(nothing)' });
});
