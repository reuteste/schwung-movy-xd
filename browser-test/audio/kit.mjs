/* browser-test/audio/kit.mjs — an AUDIO track played for real, off the box:
 * the real UI (dist/esm) on the whole engine (movy-dsp's example `ui_rig`),
 * with a Set on disk, a WAV to load, an audio input and ears.
 *
 * The take has a pitch of its own in each of its sixteen slices, so what is
 * heard says which slice sounds, and how fast. One process is one Movy: the UI
 * keeps its state in modules. */

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installEnv } from '../env.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/* KIT_RIG: another version's engine, to compare the two. */
const RIG = process.env.KIT_RIG ?? join(REPO, 'engine/target/release/examples/ui_rig');
const ESM = join(REPO, 'dist/esm');

// ── the clock ───────────────────────────────────────────────────────────────
/* The UI ticks every four blocks, or, as on the box when there is little to
 * draw, every block (KIT_BLOCKS=1). What the suites count in is four blocks
 * either way, so a hand is as fast. Wall time does not count: the UI reads this. */
const BLOCKS = Number(process.env.KIT_BLOCKS ?? 4), RATE = 44100;
const PER = 4 / BLOCKS;
export const TICK_MS = BLOCKS * 128 / RATE * 1000;
let clock = 1_800_000_000_000;
Date.now = () => clock;

// ── the engine, over two FIFOs ──────────────────────────────────────────────
/* KIT_ROOT: the folder of a Movy that was closed, opened again (sets.mjs). */
const again = process.env.KIT_ROOT;
export const root = again ?? mkdtempSync(join(tmpdir(), 'movy-audio-'));
const [toRig, fromRig] = ['in', 'out'].map((n) => join(root, n + process.pid));
execFileSync('mkfifo', [toRig, fromRig]);
const rig = spawn(RIG, [toRig, fromRig], { stdio: ['ignore', 'inherit', 'inherit'] });
const wfd = openSync(toRig, 'w'), rfd = openSync(fromRig, 'r');
unlinkSync(toRig); unlinkSync(fromRig);
process.on('exit', () => { rig.kill(); if (!again) rmSync(root, { recursive: true, force: true }); });

/* The tracks are mixed once a chain host is there; this one has no modules. */
const chainDir = join(root, 'chain');
mkdirSync(chainDir, { recursive: true });
execFileSync('cc', ['-shared', '-fPIC', '-o', join(chainDir, 'dsp.so'), join(dirname(fileURLToPath(import.meta.url)), 'chain-stub.c')]);

const chunk = Buffer.alloc(1 << 20);
let tail = '';
function ask(line) {
    writeSync(wfd, line.replaceAll('\n', '\u0001') + '\n');
    for (;;) {
        const nl = tail.indexOf('\n');
        if (nl >= 0) { const r = tail.slice(0, nl); tail = tail.slice(nl + 1); return r.replaceAll('\u0001', '\n'); }
        const n = readSync(rfd, chunk, 0, chunk.length, null);
        if (n === 0) throw new Error('the engine is gone');
        tail += chunk.toString('utf8', 0, n);
    }
}
/** The box's paths, inside this run's own folder. */
const real = (p) => join(root, 'fs', p);
export const engineSet = (k, v) => { ask('S ' + k + ' ' + v); return true; };
export const engineGet = (k) => { const a = ask('G ' + k); return a === '-' ? null : a.slice(1); };

// ── the host's half ─────────────────────────────────────────────────────────
const env = installEnv();
env.setParams({});
let submitted = 0, snapSeq = 0;
export const sent = [];                   // every batched op, in order
globalThis.host_module_set_param = (k, v) => {
    submitted++;
    if (k === 'cmd') sent.push(...String(v).split(';'));
    if (k === 'setsdir') return engineSet(k, real(v));
    if (k === 'aload' || k === 'aprev') return engineSet(k, String(v).replace(/\/data\//, real('/data') + '/'));
    /* One lane: helper threads wait at full speed, and one track needs none. */
    if (k === 'chain_host') return engineSet(k, chainDir + '|' + chainDir) && engineSet('chlanes', '1');
    return engineSet(k, String(v));
};
globalThis.host_module_set_param_blocking = globalThis.host_module_set_param;
globalThis.host_module_get_param = (k) => engineGet(k);
globalThis.movy_engine_submitted = () => submitted;
/* As on the box: the status of the last block, stamped with the requests that
 * were in the engine when it was taken. What the UI sent since is not in it. */
let snap = { seq: 0, served: 0, text: '' };
globalThis.movy_engine_snapshot_seq = () => snap.seq;
globalThis.movy_engine_snapshot = () => snap;
const shipped = globalThis.host_read_file;
globalThis.host_read_file = (p) => { try { return readFileSync(real(p), 'utf8'); } catch { return shipped(p); } };
globalThis.host_write_file = (p, c) => { mkdirSync(dirname(real(p)), { recursive: true }); writeFileSync(real(p), c); return true; };
globalThis.host_file_exists = (p) => existsSync(real(p));
globalThis.host_ensure_dir = (p) => { mkdirSync(real(p), { recursive: true }); return true; };
globalThis.host_remove_dir = (p) => { rmSync(real(p), { recursive: true, force: true }); return true; };
globalThis.os.stat = (p) => { try { const s = statSync(real(p)); return [{ mode: s.isDirectory() ? 0o40755 : 0o100644, size: s.size, mtime: 0 }, 0]; } catch { return [null, 2]; } };
globalThis.os.readdir = (p) => { try { return [readdirSync(real(p)), 0]; } catch { return [[], 2]; } };

export const leds = {}, buttons = {};
globalThis.setLED = (n, c) => { leds[n] = c; };
globalThis.setButtonLED = (n, c) => { buttons[n] = c; };
export const movyLog = [];
const say = console.log;
console.log = (...a) => { if (String(a[0]).startsWith('[movy]')) movyLog.push(a.join(' ')); else say(...a); };

await import(join(ESM, 'app/globals.js'));
const load = (p) => import(join(ESM, p));
export const { appState } = await load('app/state.js');
export const { seqState } = await load('seq/state.js');
export const clip = await load('seq/audio-clip-state.js');
export const cuts = await load('seq/audio-cuts.js');
export const page = await load('seq/audio-clip-page.js');
export const types = await load('track/track-type.js');
export const colors = await load('seq/colors.js');
export const session = await load('seq/set-session.js');
const browse = await load('seq/audio-browse.js');

// ── time and sound ──────────────────────────────────────────────────────────
/** What was heard: a block each, `{ tick, cross, peak }`. */
export let heard = [];
export function run(ticks = 1) {
    for (let i = 0; i < ticks * PER; i++) {
        const answer = ask('R ' + BLOCKS), bar = answer.indexOf('|');
        const tick = Number(/(?:^| )tick=(\d+)/.exec(snap.text)?.[1] ?? 0);   // where these blocks began
        for (const b of answer.slice(0, bar).trim().split(' ')) {
            const [cross, peak] = b.split(',').map(Number);
            heard.push({ tick, cross, peak });
        }
        snap = { seq: ++snapSeq, served: submitted, text: answer.slice(bar + 1) };
        clock += TICK_MS;
        globalThis.tick();
    }
}
/** The audio input: a tone, or silence. */
export const input = (hz, level = 12000) => ask(`I ${hz} ${hz ? level : 0}`);
export function status() { return engineGet('status'); }
export const field = (k) => new RegExp(`(?:^| )${k}=(\\S+)`).exec(status())?.[1] ?? '';

/* Slice n's pitch: thirds of an octave, so a slice is never another's octave
 * by less than three of them. */
export const sliceHz = (n) => 300 * 2 ** (n / 3);
const hzOf = (blocks) => blocks.reduce((a, b) => a + b.cross, 0) / 2 / (blocks.length * 128 / RATE);
/** The pitch of what sounds in a run of blocks, 0 when nothing does. A block
 *  that fades in or out counts half a wave wrong, so the edges are left out. */
export function pitchOf(blocks) {
    const on = blocks.filter((b, i) => b.peak > 200 && (blocks[i - 1]?.peak ?? 201) > 200 && (blocks[i + 1]?.peak ?? 201) > 200);
    return on.length < 3 ? 0 : hzOf(on);
}
/** The slice a pitch is, -1 for silence, NaN for none of them. */
export function sliceOfHz(hz) {
    if (hz === 0) return -1;
    const n = Math.round(3 * Math.log2(hz / 300));
    return n >= 0 && n < 16 && Math.abs(hz / sliceHz(n) - 1) < 0.06 ? n : NaN;
}
/** What each 1/16 sounded like since `heard` was cleared: its middle, by the
 *  step of the master clock. */
export function bySixteenth(from = 0) {
    const steps = new Map();
    for (const b of heard) {
        const s = Math.floor(b.tick / 24);
        if (!steps.has(s)) steps.set(s, []);
        steps.get(s).push(b);
    }
    return [...steps].filter(([s, l]) => s >= from && l.length > 20)
        .sort((a, b) => a[0] - b[0]).map(([s, l]) => ({ step: s, hz: pitchOf(l.slice(8, -8)) }));
}
export const clearHeard = () => { heard = []; };
/** The master clock's tick, as last heard. */
export const now = () => heard[heard.length - 1]?.tick ?? 0;
/** Run to 1/16 `step` of the master clock. */
export function runTo(step) { while (now() < step * 24) run(1); }
/** Forget what was heard before the clock went back to 0. */
export function fromTheTop() {
    for (let i = heard.length - 1; i > 0; i--) if (heard[i].tick < heard[i - 1].tick) { heard = heard.slice(i); return; }
}

// ── hands ───────────────────────────────────────────────────────────────────
export const midi = (...m) => globalThis.onMidiMessageInternal(m);
export const cc = (n, v) => midi(0xB0, n, v);
export const note = (n, on, v = 100) => midi(on ? 0x90 : 0x80, n, on ? v : 0);
export const CC = { shift: 49, session: 50, back: 51, undo: 56, loop: 58, copy: 60, left: 62, right: 63, play: 85, rec: 86, del: 119, tracks: [43, 42, 41, 40] };
export const PAD = { slice: (n) => 68 + (n >> 2) * 8 + (n & 3), lane: (n) => 68 + (1 - (n >> 2)) * 8 + 4 + (n & 3), fn: (n) => 88 + n, mode: (n) => 96 + n, clip: (n) => 92 + n };
/* What a clip's notes do: the engine's four, SLICE being two of them. */
export const MODE = { loop: 0, oneShot: 1, steps: 2, hits: 3 };
export const modeNow = () => { const c = clip.audioClipSettings(); return c.steps ? 2 + c.hits : +c.oneshot; };
/** The knobs by name: 10 and up on the page PLAY, 20 and up on SHAPE. `turn`,
 *  `touch` and `locking` turn to the page; 0-7 is a knob whatever the page. */
export const KNOB = { slices: 10, size: 11, pitch: 12, start: 13, len: 14, rate: 15, warp: 16, grain: 17,
                      gain: 20, type: 21, cut: 22, reso: 23, env: 24, dec: 25, rtrg: 26, rtim: 27 };
export const stepKey = (n) => 16 + n;
export function tapCc(n, t = 3) { cc(n, 127); run(t); cc(n, 0); run(4); }
export function tapNote(n, t = 5) { note(n, true); run(t); note(n, false); run(4); }
export function holding(n, body) { note(n, true); run(4); body(); note(n, false); run(4); }
export function holdingCc(n, body) { cc(n, 127); run(3); body(); cc(n, 0); run(4); }
export const tapSlice = (n, t) => tapNote(PAD.slice(n), t);
export const tapStep = (n, t) => tapNote(stepKey(n), t);
/** By the pads: SLICE, and the pad HITS where it is cut the other way. */
export function setMode(m) {
    const press = (n) => { tapNote(PAD.mode(n)); if (seqState.playing) run(12); };
    if (m < 2) { press(m); return; }
    if (modeNow() < 2) press(m);
    if (modeNow() !== m) press(3);
}
/** Where knob `k` stands under the hand, its page on screen. */
function place(k) {
    if (k < 10) return k;
    const want = Math.floor(k / 10) - 1, open = page.audioPagesOpen();
    if (page.audioClipPage() !== want) {
        if (!open) openPages();
        jog(want - page.audioClipPage());
        if (!open) tapCc(CC.back);
    }
    return k % 10;
}
/** Knob `k`: `n` detents of `d`, touched as a hand would. */
export function turn(k, d, n = 1) { touch(k, (p) => { for (let i = 0; i < n; i++) { cc(71 + p, d > 0 ? d : 128 + d); run(1); } }); }
/** Knob `k` touched, and let go after `body`. */
export function touch(k, body = () => run(1)) {
    const p = place(k);
    note(p, true, 127); run(2);
    body(p);
    midi(0x90, p, 0); run(4);
}
/** Open the clip's pages, on PLAY; Back closes them. */
export function openPages() { cc(3, 127); run(2); cc(3, 0); run(6); }
export function jog(n) { for (let i = 0; i < Math.abs(n); i++) { cc(14, n > 0 ? 1 : 127); run(4); } }
export function toBar(n) {
    for (let i = 0; i < 32 && seqState.barOffset !== n; i++) tapCc(seqState.barOffset < n ? CC.right : CC.left);
}
export function play() { if (!seqState.playing) tapCc(CC.play, 1); }
export function stop() { if (seqState.playing) { tapCc(CC.play, 1); run(20); } }

// ── a Set with a take ───────────────────────────────────────────────────────
/** A WAV of `bars` at `bpm`, a pitch in each sixteenth of it; or from each of
 *  `cuts` (in sixteenths of it) to the next. `gate`: how much of each sounds. */
export function wavFile(name, bars, bpm = 120, { hz = sliceHz, gate = 1, cuts = seq(0, 16) } = {}) {
    const n = Math.round(bars * 4 * 60 / bpm * RATE), b = Buffer.alloc(44 + n * 4);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(RATE, 24);
    b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(n * 4, 40);
    let phase = 0, c = 0;
    for (let i = 0; i < n; i++) {
        const at = i / n * 16;
        while (at >= (cuts[c + 1] ?? 16)) c++;
        phase += hz(c) / RATE;
        const v = at - cuts[c] < gate * ((cuts[c + 1] ?? 16) - cuts[c]) ? Math.round(Math.sin(phase * 2 * Math.PI) * 12000) : 0;
        b.writeInt16LE(v, 44 + i * 4); b.writeInt16LE(v, 46 + i * 4);
    }
    const path = '/data/UserData/UserLibrary/Samples/' + name;
    mkdirSync(dirname(real(path)), { recursive: true });
    writeFileSync(real(path), b);
    return path;
}
const nap = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
/** Run until `f` holds. What the engine does on its own threads takes wall
 *  time, so this gives it some. */
export function until(what, f, ticks = 1500) {
    for (let i = 0; i < ticks; i++) { if (f()) return; run(1); nap(); }
    throw new Error('never came: ' + what);
}
export function boot() {
    globalThis.init();
    until('the Set', () => session.sessionReady() && /phase=ready/.test(engineGet('set') ?? ''));
    run(20);
}
/** `path` into the selected clip, as picked in the browser. */
export function loadWav(path) {
    const was = field('ald');
    browse.audioBrowseStart(appState.activeTrack.index);
    browse.audioBrowsePick({ currentDir: dirname(path), items: [], selectedIndex: 0 }, path);
    until('the file', () => field('ald') !== was);
    if (!field('ald').endsWith(':ok')) throw new Error('aload: ' + field('ald'));
    run(20);
}
export function audioTrack(t = 0) { types.setTrackType(t, 'audio'); run(8); }

// ── verdicts ────────────────────────────────────────────────────────────────
let failed = 0, passed = 0;
export function check(what, got, want) {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g === w) { passed++; say('  \u2713 ' + what); return true; }
    failed++; say(`  \u2717 ${what}\n      got  ${g}\n      want ${w}`);
    return false;
}
export function done() { say(`${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0); }

// ── what a pass sounds like ─────────────────────────────────────────────────
/** Play from the top for `bars`: the slice heard on each 1/16 (-1 silence, NaN
 *  something that is no slice at its own pitch; `shift` in half steps when the
 *  clip is pitched). */
export function listen(bars = 1, { shift = 0, during = null } = {}) {
    stop();
    run(30);
    clearHeard();
    play();
    if (during) during();
    fromTheTop();
    const end = bars * 16 * 24;
    while (now() < end + 12) run(1);
    const r = bySixteenth().filter((x) => x.step < bars * 16);
    stop();
    return r.map((x) => sliceOfHz(x.hz / 2 ** (shift / 12)));
}
/** `[[step, slice], …]` as listen() answers it: each to its end, `len`
 *  sixteenths on (`bars` of a recording cut in 16), or to the next one, and
 *  silence everywhere else. */
export const pattern = (bars, on, len = bars) => {
    const p = new Array(bars * 16).fill(-1);
    for (const [s, n] of [...on].sort((a, b) => a[0] - b[0])) p.fill(n, s, s + len).fill(-1, s + len);
    return p;
};
export const seq = (from, n, step = 1) => Array.from({ length: n }, (_, i) => from + i * step);
/** The clip's notes as the Set file has them: `step:pitch`, in order. */
export function notes(t = 0, slot = 0) {
    const line = engineGet('state').split('\n').find((l) => l.startsWith(`cl ${t} ${slot} `)) ?? '';
    return line.split(/[ ,;]/).filter((x) => /^\d+:\d+:\d+:/.test(x)).map((x) => x.split(':')).map(([tick, , pitch]) => [Math.round(tick / 24), Number(pitch)])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x.join(':')).join(' ');
}
/** A fresh clip on track 1: `bars` long, in `mode`. */
export function fresh(bars = 1, mode = MODE.loop, opts = {}) {
    stop();
    engineSet('cmd', 'clipsel 0 0;clipdel 0 0;bpm 12000'); run(20);
    if (types.trackType(0) !== 'audio') audioTrack();
    loadWav(wavFile(`t${bars}-${opts.name ?? 'plain'}.wav`, bars, 120, opts));
    if (mode !== MODE.loop) setMode(mode);
    run(10);
    toBar(0);
}
