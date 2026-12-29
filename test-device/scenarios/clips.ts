/* The clip edits whose halves meet only on a running movy: Double, a clip
 * pasted on another track, and a loop moved under the playhead.
 *
 *   C1  Shift + step 15 doubles the loop with its lock and its step's chance
 *   C2  a clip pasted on a track with the same synth keeps its automation on
 *       the same knob, on another lane there, and leaves that track's own
 *       automation alone (the engine names the params, the UI finds them on
 *       the module that is really loaded)
 *   C3  pasted on a track without that knob the clip lands, its automation not
 *   C4  the loop moved to bar 2 while bar 1 plays: bar 1 goes on to its end,
 *       bar 2 starts on the bar line
 *
 * The edits are the real gestures. What came of them is read from the engine's
 * `status` and from the Set file the engine saves, which names locks (`lk`),
 * lanes (`au`) and step settings (`tg`) by track and clip. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { CC_NOTE_SESSION, CC_PLAY, STEP_NOTE_BASE } from '../midi.js';
import { SSH_OPTS } from '../ssh.js';
import { until } from '../wait.js';

const run = promisify(execFile);
const CC_SHIFT = 49, CC_COPY = 60, CC_LOOP = 58;
const PAD = 68;
const ACT = 90;
const BAR = 384;                         // engine ticks
const LOCK = 90, CHANCE = 40;
const OCTAVE = 'synth:octave_transpose'; // the fixture's lane 0 on track 1
/* Session: a row of pads for each track, track 1 at the top. */
const clipPad = (track: number, slot: number) => 92 - 8 * track + slot;
const field = (s: string, key: string) => Number(new RegExp(`(?:^| )${key}=(-?\\d+)`).exec(s)?.[1] ?? NaN);

scenario('clips', async (t) => {
    fixture.setHost(t.host);
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const status = () => t.tx.engineGet('status');
    const disk = async (): Promise<string> => (await run('ssh',
        [...SSH_OPTS, `ableton@${t.host}`, `cat '${fixture.movySetDir()}/seq-state.json' 2>/dev/null || true`],
        { maxBuffer: 4 * 1024 * 1024 })).stdout;
    const saved = (what: string, re: RegExp) =>
        until(t.tx, what, disk, (b) => re.test(b), { within: 6000, every: 400 }).catch(disk);
    const line = (blob: string, head: string) => blob.split('\n').find((l) => l.startsWith(head + ' ')) ?? '';

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    await t.tx.frames(300);
    const synth = fixture.fixtureSynth(0);
    t.need.register(async () => {
        if (field(await status(), 'play') === 1) await dev.tap.cc(CC_PLAY);
        await t.tx.engineSetQueued('ch2:synth:module', '');
    });

    // ── C1: Double ───────────────────────────────────────────────────────────
    await dev.selectTrack(0);
    await t.tx.engineSet('cmd', `aset 0 0 4 ${LOCK} 1;eprob 0 4 4 -1 ${CHANCE}`);
    await t.tx.frames(ACT);
    await dev.holdCc(CC_SHIFT, () => dev.tap.note(STEP_NOTE_BASE + 14, 127));
    const s1 = await until(t.tx, 'the loop to be two bars', status, (s) => field(s, 'len') === 32,
        { within: 1500, every: 60 }).catch(status);
    const b1 = await saved('the doubled clip on disk', /^cl 0 0 32 /m);
    const lk1 = line(b1, 'lk 0 0'), tg1 = line(b1, 'tg 0 0');
    t.check('c1-locks', 'Double copies the lock behind the loop',
        field(s1, 'len') === 32 && lk1.includes(`0:4:${LOCK}`) && lk1.includes(`0:20:${LOCK}`),
        { expected: `len=32, lk 0 0 with 0:4:${LOCK} and 0:20:${LOCK}`, actual: `len=${field(s1, 'len')}, "${lk1}"` });
    t.check('c1-chance', 'Double copies the chance of the step',
        new RegExp(`[ ;]4:-?\\d+:${CHANCE}:`).test(tg1) && new RegExp(`[ ;]20:-?\\d+:${CHANCE}:`).test(tg1),
        { expected: `tg 0 0 with ${CHANCE} on 4 and 20`, actual: tg1 });

    // ── Track 3 gets the same synth, and automation of its own on lane 0 ─────
    const loadLine = `chain 2: synth = ${synth}`;
    const before = (await dev.logLines(loadLine)).length;
    await t.tx.engineSetQueued('ch2:synth:module', synth);
    await until(t.tx, `track 3 to load ${synth}`, () => dev.logLines(loadLine),
        (v) => v.length > before, { within: 4000, every: 120 });
    await dev.selectTrack(2);
    await t.tx.frames(300);
    await dev.tap.jog();                 // from the chain to the module's knobs
    await t.tx.frames(ACT);
    for (let i = 0; i < 3; i++) {        // past a page with only the preset
        const named = ((await probe.page()).cells ?? []).filter((c: any) => c);
        if (named.length !== 1 || !/^PRESE/.test(named[0].name)) break;
        await dev.tap.jogTurn(1);
        await t.tx.frames(ACT);
    }
    await dev.tap.note(PAD, 100);
    await dev.tap.note(STEP_NOTE_BASE, 127);
    await t.tx.frames(ACT);
    let turnedTo = '';
    await dev.hold(STEP_NOTE_BASE + 4, async () => {
        for (let i = 0; i < 3; i++) { await dev.tap.knob(4, 12); await t.tx.frames(ACT); }
        turnedTo = /(?:^| )hauto=(\S+)/.exec(await status())?.[1] ?? '';   // `lane:value`
    });
    /* The autosave may catch the turn half way: wait for where it ended. */
    const b2 = await saved('track 3\'s own automation on disk',
        new RegExp(`^lk 2 0 ${turnedTo.replace(':', ':4:')}$`, 'm'));
    const own = line(b2, 'au 2 0'), ownLocks = line(b2, 'lk 2 0');
    t.check('c2-setup', 'track 3 has a lane 0 of its own, for another knob',
        own !== '' && !own.includes(OCTAVE) && ownLocks !== '', { expected: 'au 2 0 <base> <not octave>', actual: `"${own}" "${ownLocks}"` });

    // ── C2, C3: Session, hold Copy, the clip, then a pad of tracks 3 and 2 ───
    await dev.tap.cc(CC_NOTE_SESSION);
    await t.tx.frames(ACT);
    await dev.holdCc(CC_COPY, async () => {
        for (const p of [clipPad(0, 0), clipPad(2, 1), clipPad(1, 1)]) { await dev.tap.note(p, 100); await t.tx.frames(ACT); }
    });
    const b3 = await saved('both pasted clips on disk', /^cl 1 1 32 /m);
    const lane = Number(/^au 2 (\d+) \S+ synth:octave_transpose$/m.exec(b3)?.[1] ?? NaN);
    const lk2 = line(b3, 'lk 2 1');
    t.check('c2-same-knob', 'on track 3 the automation is on the same knob, on a lane of its own',
        lane > 0 && lk2.includes(`${lane}:4:${LOCK}`) && lk2.includes(`${lane}:20:${LOCK}`) && !/[ ;]0:/.test(lk2),
        { expected: `au 2 <n> … ${OCTAVE}, lk 2 1 with <n>:4 and <n>:20`, actual: `lane ${lane}, "${lk2}"` });
    t.check('c2-own-kept', 'track 3\'s own automation is as it was',
        line(b3, 'lk 2 0') === ownLocks && line(b3, 'au 2 0') === own,
        { expected: `${own} / ${ownLocks}`, actual: `${line(b3, 'au 2 0')} / ${line(b3, 'lk 2 0')}` });
    t.check('c3-left-out', 'on track 2 the clip lands without the automation it has no knob for',
        line(b3, 'cl 1 1') !== '' && line(b3, 'lk 1 1') === '' && !/^au 1 /m.test(b3),
        { expected: 'cl 1 1, no lk 1 1, no au 1', actual: `"${line(b3, 'cl 1 1').slice(0, 40)}" "${line(b3, 'lk 1 1')}"` });
    await dev.tap.cc(CC_NOTE_SESSION);
    await t.tx.frames(ACT);

    // ── C4: the loop moved while it plays ────────────────────────────────────
    await dev.selectTrack(0);
    await t.tx.engineSet('cmd', 'clipsel 0 0');
    await t.tx.frames(ACT);
    await dev.tap.cc(CC_LOOP);           // Loop view: a step is a bar
    await t.tx.frames(30);
    await dev.tap.cc(CC_PLAY);
    await until(t.tx, 'bar 1 to play', status, (s) => field(s, 'play') === 1 && field(s, 'pos') > 24,
        { within: 1500, every: 20 });
    await dev.tap.note(STEP_NOTE_BASE + 1, 127);
    await t.tx.frames(10);
    await dev.tap.note(STEP_NOTE_BASE + 1, 127);
    const seen: { tick: number; pos: number; start: number }[] = [];
    await until(t.tx, 'bar 2 to have played', status, (s) => {
        seen.push({ tick: field(s, 'tick'), pos: field(s, 'pos'), start: field(s, 'lstart') });
        return seen.length > 1 && seen[seen.length - 1].tick - seen[0].tick > 2 * BAR;
    }, { within: 4000, every: 15 }).catch(() => {});
    const moved = seen.filter((x) => x.start === 16);
    const still = moved.filter((x) => x.pos < BAR);
    const off = moved.filter((x) => x.pos % BAR !== x.tick % BAR);
    const late = moved.filter((x) => x.pos < BAR && x.tick >= BAR);
    t.note('c4_samples', { moved: moved.length, inBar1: still.length, first: moved[0], last: moved[moved.length - 1] });
    t.check('c4-bar-line', 'bar 1 plays to its end, then bar 2 starts on the bar line',
        still.length > 0 && moved.length > still.length && off.length === 0 && late.length === 0,
        { expected: 'pos in bar 1 until tick 384, in step with the clock, then in bar 2',
          actual: `in bar 1: ${still.length} of ${moved.length}, off the beat: ${JSON.stringify(off.slice(0, 2))}, late: ${JSON.stringify(late.slice(0, 2))}` });
    await dev.tap.cc(CC_PLAY);
    await dev.tap.cc(CC_LOOP);
});
