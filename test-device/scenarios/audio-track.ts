/* An audio track from the buttons, on the box. What is heard, slice by slice,
 * is browser-test/audio/'s; here are the real recorder, disk, blocks and pads.
 *
 * Covers:
 *   T1 Sample records another track for a bar, and the take sounds
 *   T2 slices on steps as on a drum track (reuteste/schwung-movy-xd issue 5),
 *      on the second bar: a pad then a step, a step held then a pad, and
 *      another slice in the place of the first
 *   T3 each slice sounds on its step, all of it as from its pad, and nothing
 *      sounds anywhere else
 *   T4 every turn of a knob counts: a lock on a step just pressed, LEN on the clip
 *   T5 every mode while it plays, a pad held across the change, RTRG at its
 *      fastest with each WARP, and a LOOP clip cut short by SIZE: it sounds, no
 *      block comes late, and it is quiet after a stop. What was put on steps
 *      in SLICE is in no other mode, and there when one comes back
 *   T6 Delete + a pad leaves a LOOP clip
 *   T7 closed and opened again: the notes, the settings and the sound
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
import { CC_BACK, CC_DELETE, CC_PLAY, CC_TRACK_BASE, PAD_NOTE_BASE, STEP_NOTE_BASE } from '../midi.js';

const run = promisify(execFile);
const WAV = '/data/UserData/schwung/movy-test-take.wav';
const SHIFT = 49, CC_RIGHT = 63, CC_SAMPLE = 118, SYNTH = 6;
const modePad = (m: number): number => PAD_NOTE_BASE + 28 + m;
const slicePad = (n: number): number => PAD_NOTE_BASE + (n >> 2) * 8 + (n & 3);
const stepKey = (n: number): number => STEP_NOTE_BASE + n;

/* Four seconds of a 220 Hz square wave, two bars at the fixture's tempo: a hit
 * on every eighth, so on each of the sixteen slices too. */
function wav(): Buffer {
    const rate = 44100, n = rate * 4, b = Buffer.alloc(44 + n * 4);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(rate, 24);
    b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(n * 4, 40);
    for (let i = 0; i < n; i++) {
        const v = i % (n / 16) > n / 20 ? 0 : i % 200 < 100 ? 6000 : -6000;
        b.writeInt16LE(v, 44 + i * 4); b.writeInt16LE(v, 46 + i * 4);
    }
    return b;
}

/* `occ`/`aocc`: a bit a step, step 0 the highest of the first byte. */
const stepsOf = (hex: string): number[] =>
    [...Array(hex.length * 4).keys()].filter((s) => (parseInt(hex[s >> 2], 16) >> (3 - (s & 3))) & 1);

scenario('audio-track', async (t) => {
    fixture.setHost(t.host);
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const field = async (k: string): Promise<string> => new RegExp(`(?:^| )${k}=(\\S+)`).exec(await t.tx.engineGet('status'))?.[1] ?? '';
    const turn = async (n: number): Promise<void> => {
        for (let i = 0; i < Math.abs(n); i++) { await dev.tap.jogTurn(n > 0 ? 1 : -1); await t.tx.frames(20); }
    };
    const click = async (): Promise<void> => { await dev.tap.jog(); await t.tx.frames(60); };
    const tap = async (note: number): Promise<void> => { await dev.tap.note(note); await t.tx.frames(60); };
    const slice = (n: number): Promise<void> => tap(slicePad(n));
    /** The steps slice `n` is on: picking it shows them. */
    const on = async (n: number): Promise<string> => { await slice(n); return stepsOf(await field('occ')).join(); };

    /** The clip's settings; not the slice sounding, nor how many there are. */
    const settings = async (): Promise<string> => (await field('acl')).split(',').filter((_, i) => i !== 10 && i !== 11).join();
    /** The engine's mode: LOOP, KEYS, and SLICE as 2 (equal) or 3 (at the hits).
     *  The pad SLICE goes to either, as the clip was cut last; the pad HITS changes it. */
    const modeNow = async (): Promise<number> => Number((await field('acl')).split(',')[3]);
    const press = async (pad: number, want: (m: number) => boolean): Promise<number> => {
        await tap(modePad(pad));
        return until(t.tx, `mode pad ${pad}`, modeNow, want, { within: 1500, every: 20 });
    };
    const mode = async (m: number): Promise<void> => {
        let now = await modeNow();
        if (now === m) return;
        if (m < 2) { await press(m, (x) => x === m); return; }
        if (now < 2) now = await press(2, (x) => x >= 2);
        if (now !== m) await press(3, (x) => x === m);
    };
    /** The loudest the audio track gets in the next `frames`, or until it is
     *  over `enough`. `chpeak` is the last block's alone, so this keeps asking. */
    const peak = async (frames: number, enough = Infinity): Promise<number> => {
        let most = 0;
        for (const end = Date.now() + frames * 2.9; Date.now() < end && most <= enough;) {
            most = Math.max(most, Number((await t.tx.engineGet('chpeak')).split(',')[0]) || 0);
            await t.tx.frames(4);
        }
        return most;
    };

    const tmp = mkdtempSync(join(tmpdir(), 'movy-take-'));
    try {
        writeFileSync(join(tmp, 's.wav'), wav());
        await run('scp', ['-q', ...SSH_OPTS, join(tmp, 's.wav'), `ableton@${t.host}:${WAV}`]);
        t.need.register(async () => { await run('ssh', [...SSH_OPTS, `ableton@${t.host}`, `rm -f ${WAV}`]); });
    } finally { rmSync(tmp, { recursive: true, force: true }); }

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    await t.tx.engineSet('cmd', 'stop;clipsel 0 0;clipdel 0 0');
    await dev.selectTrack(0);
    // TYPE is two rows above the one the menu opens on; AUDIO four below AUTO.
    await dev.holdCc(SHIFT, () => dev.tap.cc(CC_TRACK_BASE + 3));
    await t.tx.frames(60);
    await turn(-2);
    await click();
    await turn(4);
    await click();
    await click();   // yes, the fixture's synth goes
    await until(t.tx, 'the audio track', () => field('acl'), (v) => v !== '', { within: 3000, every: 30 });
    await dev.tap.cc(CC_BACK);       // the menu stays open, and has the pads
    await t.tx.frames(60);

    // ── T1 ───────────────────────────────────────────────────────────────────
    const line = `chain ${SYNTH}: synth = obxd`, had = (await dev.logLines(line)).length;
    await t.tx.engineSetQueued(`ch${SYNTH}:synth:module`, 'obxd');
    t.need.register(async () => {
        await t.tx.engineSet('cmd', `stop;clipdel ${SYNTH} 0;clipdel 0 0;mute ${SYNTH} 0`);
        await t.tx.engineSetQueued(`ch${SYNTH}:synth:module`, '');
    });
    await until(t.tx, 'the synth', () => dev.logLines(line), (v) => v.length > had, { within: 4000, every: 120 });
    await t.tx.engineSet('cmd', `clipsel ${SYNTH} 0;${[0, 4, 8, 12].map((b) => `tog ${SYNTH} ${b} 48 110`).join(';')}`);
    await t.tx.engineSet('ainp', `0 ${3 + SYNTH} 0 0`);
    const takes = await field('audp');
    await dev.tap.cc(CC_SAMPLE);
    await until(t.tx, 'the second bar', async () => Number(await field('tick')), (v) => v > 16 * 24 + 60, { within: 3000, every: 20 });
    await dev.tap.cc(CC_SAMPLE);
    const taken = await until(t.tx, 'the take', () => field('audp'), (v) => v !== takes, { within: 4000, every: 40 }).catch(() => '');
    const bars = await field('len');
    await dev.tap.cc(CC_PLAY);
    await t.tx.engineSet('cmd', `mute ${SYNTH} 1`);
    await t.tx.frames(300);
    await dev.tap.cc(CC_PLAY);
    const loud = await peak(700, 200);
    await dev.tap.cc(CC_PLAY);
    t.check('records', 'Sample records another track for a bar, and the take sounds',
        taken !== '' && bars === '16' && loud > 200, { expected: 'a take of 16 steps, peak > 200', actual: `${taken ? 'a take' : 'no take'} of ${bars} steps, peak ${loud}` });

    const was = await field('ald');
    await t.tx.engineSet('aload', `0 0 ${WAV}`);
    const loaded = await until(t.tx, 'the WAV', () => field('ald'), (v) => v !== was, { within: 3000, every: 30 });
    await t.tx.frames(200);
    await mode(2);
    t.note('clip', `${loaded}, ${await field('len')} steps`);

    // ── T2 ───────────────────────────────────────────────────────────────────
    await dev.tap.cc(CC_RIGHT);
    await t.tx.frames(60);
    await slice(4);
    await tap(stepKey(4));
    const first = await on(4);
    t.check('pad-then-step', 'a slice pad, then a step puts the slice on that step of the bar shown',
        first === '20', { expected: 'slice 5 on step 20', actual: `on ${first || 'no step'}` });

    await dev.hold(stepKey(12), async () => { await t.tx.frames(60); await slice(7); });
    await t.tx.frames(60);
    const held = await on(7);
    t.check('step-then-pad', 'so does a step held while a slice pad is pressed',
        held === '28', { expected: 'slice 8 on step 28', actual: `on ${held || 'no step'}` });

    await slice(8);
    await tap(stepKey(4));
    const next = await on(8), old = await on(4), all = stepsOf(await field('aocc')).join();
    t.check('last-wins', 'another slice on a step that has one takes its place',
        next === '20' && old === '' && all === '20,28',
        { expected: 'slice 9 on step 20, slice 5 on none, steps 20,28 in all', actual: `slice 9 on ${next || 'none'}, slice 5 on ${old || 'none'}, ${all || 'none'} in all` });

    // ── T3 ───────────────────────────────────────────────────────────────────
    await dev.tap.cc(CC_PLAY);
    await t.tx.frames(400);
    /* When slices 9 and 8 first and last sounded, a pass each: a slice is two 1/16. */
    const rings: Record<number, number[][]> = { 7: [], 8: [] };
    const heard = new Set<string>();
    for (const end = Date.now() + 8500; Date.now() < end;) {   // twice round
        const s = await t.tx.engineGet('status');
        const step = Number(/(?:^| )step=(\S+)/.exec(s)?.[1]), n = Number(/(?:^| )acl=(\S+)/.exec(s)?.[1].split(',')[10]);
        if (n >= 0) heard.add(`${step}:${n + 1}`);
        if (rings[n]) {
            const r = rings[n][rings[n].length - 1];
            if (r && Date.now() - r[1] < 1000) r[1] = Date.now(); else rings[n].push([Date.now(), Date.now()]);
        }
        await t.tx.frames(7);
    }
    await dev.tap.cc(CC_PLAY);
    /* It starts a tick after its step (engine/audio_steps.rs HIT) and is two
     * long, so its last 6 ms are in the third: `whole` says it ends there. */
    const said = [...heard].sort().join(' ');
    t.check('sounds', 'each slice sounds on its step, and nothing anywhere else',
        heard.has('20:9') && heard.has('28:8') && [...heard].every((h) => ['20:9', '21:9', '22:9', '28:8', '29:8', '30:8'].includes(h)),
        { expected: '20:9 28:8 (step:slice)', actual: said || 'silence' });
    const longest = [8, 7].map((n) => Math.max(0, ...rings[n].map(([a, b]) => b - a)));
    t.check('whole', 'a step plays the whole slice, two sixteenths, not one', heard.has('21:9') && heard.has('29:8') && longest.every((l) => l > 180 && l < 320),
        { expected: '~250 ms, still on in the step after', actual: `${longest.join(' and ')} ms, ${said || 'silence'}` });

    // ── T4 ───────────────────────────────────────────────────────────────────
    const PITCH = 2, LEN = 4, PITCH_LANE = 101, ZERO = 64;
    let lock = '';
    await dev.hold(stepKey(4), async () => {
        await dev.knobHold(PITCH, async () => { for (let i = 0; i < 7; i++) { await dev.tap.knob(PITCH, 1); await t.tx.frames(5); } });
        await t.tx.frames(200);              // the engine knows the step held
        lock = await field('hauto');
    });
    await t.tx.frames(60);
    await mode(0);
    await dev.knobHold(LEN, async () => { for (let i = 0; i < 8; i++) { await dev.tap.knob(LEN, -1); await t.tx.frames(5); } });
    await t.tx.frames(60);
    const len = await field('len');
    t.check('turns', 'every turn of a knob counts, on a held step and on the clip',
        lock.split('.').includes(`${PITCH_LANE}:${ZERO + 7}`) && len === '24',
        { expected: `PITCH ${PITCH_LANE}:${ZERO + 7}, 24 steps`, actual: `${lock || 'no lock'}, ${len} steps` });

    // ── T5 ───────────────────────────────────────────────────────────────────
    /* KEYS has none of SLICE's steps, and without any it plays once a launch. */
    await mode(1);
    const keys = stepsOf(await field('occ')).join();
    await t.tx.engineSet('cmd', 'ltog 0 2 60 100;ltog 0 14 60 100');
    await mode(2);
    const late = async (): Promise<number> => (await t.tx.hostBus!.state()).late_frames;
    const from = await late();
    const quiet: string[] = [];
    await dev.tap.cc(CC_PLAY);
    await t.tx.frames(100);
    for (const m of [3, 1, 0, 2, 0, 1, 3, 2]) {
        await dev.hold(slicePad(1), async () => { await t.tx.frames(60); await mode(m); });
        if (await peak(1600, 200) < 200) quiet.push(String(m));
    }
    /* RTRG at its fastest, in every mode and with each WARP: a new start every
     * 1/64 triplet, with WARP on each a voice of its own. */
    await t.tx.engineSet('cmd', 'aclip 0 17 1;aclip 0 20 10');
    for (const w of [0, 1, 2]) {
        await t.tx.engineSet('cmd', `aclip 0 5 ${w}`);
        for (const m of [0, 1, 2]) {
            await mode(m);
            await dev.hold(slicePad(1), async () => { if (await peak(700, 200) < 200) quiet.push(`${m} struck, WARP ${w}`); });
        }
    }
    /* SIZE and SLICES on a LOOP clip: its sixteenths cut to 30 ms, at the hits. */
    await mode(0);
    await t.tx.engineSet('cmd', 'aclip 0 17 0;aclip 0 20 0;aclip 0 11 13;aclip 0 21 1');
    if (await peak(1600, 200) < 200) quiet.push('LOOP with SIZE');
    await t.tx.engineSet('cmd', 'aclip 0 5 0;aclip 0 11 0;aclip 0 21 0');
    const own = [keys, stepsOf(await field('aocc')).join()];
    await mode(1);
    own.push(stepsOf(await field('occ')).join());      // no lane is picked there: all its notes
    await mode(2);
    own.push(stepsOf(await field('aocc')).join(), await field('len'));
    const more = await late() - from;
    await dev.tap.cc(CC_PLAY);
    await t.tx.frames(1500);
    const after = await peak(200);
    t.check('modes', 'each mode sounds, no block comes late, and a stop is quiet', quiet.length === 0 && more === 0 && after < 30,
        { expected: 'no silent mode, 0 late, peak < 30 after', actual: `silent: ${quiet.join() || 'none'}, ${more} late, peak ${after} after` });
    t.check('own-steps', 'each mode has steps and a length of its own', own.join(' | ') === ' |  | 2,14 | 20,28 | 32',
        { expected: 'none in KEYS at first and in LOOP, then 2,14 in KEYS, 20,28 of 32 in SLICE', actual: own.join(' | ') });

    // ── T6 ───────────────────────────────────────────────────────────────────
    await mode(0);
    await dev.holdCc(CC_DELETE, async () => { await t.tx.frames(20); await tap(modePad(1)); await slice(3); });
    await t.tx.frames(100);
    const left = await field('len');
    t.check('delete', 'Delete + a pad leaves the clip', left === '24', { expected: '24 steps', actual: `${left} steps` });

    // ── T7 ───────────────────────────────────────────────────────────────────
    await mode(2);
    await slice(8);
    const now = async (): Promise<string> => `${await settings()} ${await field('len')} ${await field('aocc')}`;
    const before = await now();
    await t.tx.frames(1200);                 // the autosave
    await dev.reopen(probe);
    await dev.selectTrack(0);
    await until(t.tx, 'the clip', () => field('acl'), (v) => v !== '', { within: 6000, every: 60 }).catch(() => '');
    await t.tx.frames(300);
    await slice(8);
    const again = await now();
    await dev.tap.cc(CC_PLAY);
    const sound = await peak(1600, 200);
    await dev.tap.cc(CC_PLAY);
    t.check('reopened', 'closed and opened again, the notes, the settings and the sound are there', again === before && sound > 200,
        { expected: `${before}, peak > 200`, actual: `${again}, peak ${sound}` });
}, { needs: 'testbus' });
