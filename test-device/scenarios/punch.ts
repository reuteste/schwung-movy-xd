/* The PUNCH page's pads and what they cost on the audio thread.
 *
 * What each effect does to the sound is proven off the device
 * (engine/crates/movy-dsp/src/punch/tests.rs). Here: that Shift + Step 11
 * opens the page, that raw pad MIDI reaches the effects while it is open and
 * lets go of them, and that three at once stay inside their share of a block.
 * `punlog` is the read-back: the engine logs what is held and what its blocks
 * have cost since the last one.
 *
 *   P1  Shift + Step 11 opens PUNCH, and the engine knows
 *   P2  three pads are three effects, held
 *   P3  they cost less than their budget per block
 *   P4  let go, they end, and the idle page costs next to nothing
 *   P5  Shift + the pad keeps one; Back leaves it on
 *   P6  Shift + DRY ends it
 */
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { until } from '../wait.js';

/* test-device/dist/scenarios/punch.js at run time. */

const SHIFT = 49, BACK = 51, SESSION = 50;
const STEP_11 = 16 + 10;
const DRY = 83;
/* Repeat 1/16, low pass, high pass: the dearest three that make musical sense. */
const PADS = [94, 84, 85], LOW_PASS_BIT = 1 << 8;
const PUNCH_SLOT = 10;
/* 2 % of a 2902 us block, on the mean; the worst block may hold a preemption. */
const BUDGET_NS = 60_000, WORST_NS = 400_000;
const LINE = 'punch: open=';

interface Report { open: number; held: number; latched: number; ran: number; ns: number; max: number }
const parse = (l: string): Report => {
    const f = (k: string, base = 10): number => parseInt((l.match(new RegExp(` ${k}=([0-9a-f]+)`)) ?? [])[1] ?? '-1', base);
    return { open: f('open'), held: f('held', 16), latched: f('latched', 16), ran: f('ran'), ns: f('ns'), max: f('max') };
};

scenario('punch', async (t) => {
    fixture.setHost(t.host);
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    await dev.selectTrack(0);

    const pad = (status: number, note: number, val: number): Promise<void> => t.tx.uiMidi([status >> 4, status, note, val]);
    const report = async (what: string): Promise<Report> => {
        const before = (await dev.logLines(LINE)).length;
        await t.tx.engineSetQueued('punlog', '1');
        const ls = await until(t.tx, what, () => dev.logLines(LINE), (v) => v.length > before,
            { within: 1500, every: 100 }).catch(() => [] as string[]);
        return parse(ls[ls.length - 1] ?? '');
    };
    /* Whatever a failed check leaves on is off for the next scenario. */
    t.need.register(async () => { await t.tx.engineSetQueued('punoff', '1'); });

    await dev.holdCc(SHIFT, () => dev.tap.note(STEP_11));
    await t.tx.frames(60);
    const page = await probe.page().catch(() => ({} as any));
    const up = await report('the engine to answer punlog');
    t.check('open', 'Shift + Step 11 opens PUNCH and the engine knows',
        page.masterDetail === true && page.masterSlot === PUNCH_SLOT && up.open === 1,
        { expected: `masterDetail masterSlot=${PUNCH_SLOT} open=1`, actual: JSON.stringify({ d: page.masterDetail, s: page.masterSlot, ...up }) });

    for (const p of PADS) { await pad(0x90, p, 100); await pad(0xA0, p, 100); }
    await t.tx.frames(60);
    await report('the measurement to start');
    await t.tx.frames(700);   // two seconds: every step of the bar is in it
    const on = await report('the cost of three');
    t.note('three', on);
    const want = PADS.reduce((m, p) => m | 1 << (p >= 92 ? p - 92 : p - 84 + 8), 0);
    t.check('held', 'three pads are three effects', on.held === want && on.ran > 500,
        { expected: `held=${want.toString(16)} ran>500`, actual: JSON.stringify(on) });
    t.check('cost', 'three effects stay inside their share of a block', on.ns > 0 && on.ns < BUDGET_NS && on.max < WORST_NS,
        { expected: `mean < ${BUDGET_NS} ns, worst < ${WORST_NS} ns`, actual: `mean ${on.ns} ns, worst ${on.max} ns` });

    for (const p of PADS) await pad(0x80, p, 0);
    await t.tx.frames(60);
    await report('the measurement to start again');
    await t.tx.frames(300);
    const off = await report('the idle page');
    t.note('idle', off);
    t.check('released', 'let go, they end', off.held === 0 && off.latched === 0, { expected: 'held=0 latched=0', actual: JSON.stringify(off) });

    await dev.holdCc(SHIFT, async () => { await pad(0x90, 84, 100); await t.tx.frames(20); await pad(0x80, 84, 0); });
    await dev.tap.cc(BACK);
    await t.tx.frames(60);
    const kept = await report('the kept effect');
    t.check('kept', 'Shift + the pad keeps it, and Back leaves it on', kept.open === 0 && kept.latched === LOW_PASS_BIT,
        { expected: `open=0 latched=${LOW_PASS_BIT.toString(16)}`, actual: JSON.stringify(kept) });

    await dev.holdCc(SHIFT, async () => { await dev.tap.note(STEP_11); await t.tx.frames(30); await pad(0x90, DRY, 100); await pad(0x80, DRY, 0); });
    await t.tx.frames(60);
    const none = await report('everything off');
    t.check('all-off', 'Shift + DRY ends them all', none.latched === 0 && none.held === 0, { expected: 'latched=0', actual: JSON.stringify(none) });

    await dev.tap.cc(BACK);
    if ((await probe.page().catch(() => ({} as any))).session) await dev.tap.cc(SESSION);
    await t.tx.frames(60);
});
