/* Draws the animations of README.md and of the manual's chapter "New since Movy" into manual/images/new/: one GIF for each
 * thing that is new, and one picture of it as NAME.png for readers who want no motion. Every frame is what Movy XD's own UI
 * drew and lit, played with the test suite's mock engine. Needs Google Chrome (or CHROME=/path/to/it) and ffmpeg.
 *   npm run build:browser && node manual/gifs.mjs [name,name]
 * The ones called vs-* play the same gestures on the original Movy, on the left, and on Movy XD. They need a built Movy 0.38.1,
 * and are left as they are without one:
 *   git clone -b v0.38.1 https://github.com/DimaDake/schwung-movy /tmp/movy && cd /tmp/movy && npm install
 *   SCHWUNG=/path/to/schwung node build/browser.mjs, then MOVY=/tmp/movy node manual/gifs.mjs */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { H as PANEL_H, W as PANEL_W, panel } from '../scripts/site/panel.mjs';
import { dumped, led, png, studio } from './shots.mjs';

const ME = fileURLToPath(import.meta.url), OUT = fileURLToPath(new URL('images/new/', import.meta.url)), CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/* ---- the hands ---------------------------------------------------------------------------------------------------------- */
const TRACK = [43, 42, 41, 40];
async function hands(app, xd) {
    const s = await studio(app), { midi, run, press, release, tap, st, start, occ, CC, fb, notes, buttons, engine, types } = s, frames = [];
    const { seqState } = await s.load('seq/state.js'), { seqLedsInvalidate } = await s.load('seq/leds.js');
    const h = {
        ...s, xd, frames, seqState,
        pad: (p, v = 110) => midi(0x90, 68 + p, v), unpad: (p) => midi(0x80, 68 + p, 0), padName: (p) => `pad${3 - (p >> 3)}_${p & 7}`,
        touch: (k) => midi(0x90, k, 127), untouch: (k) => midi(0x90, k, 0), turn: (k, d) => midi(0xb0, CC.KNOB + k, d > 0 ? d : 128 + d), jog: (d) => midi(0xb0, CC.JOG, d > 0 ? d : 128 + d),
        fresh: () => { seqLedsInvalidate(); run(12); },
        /** One frame of `ms`, with these controls drawn as held. */
        snap: (ms, held = []) => frames.push({ ms, held, px: Array.from(fb), play: seqState.playing, pads: Array.from({ length: 32 }, (_, p) => led(notes[68 + p])),
            steps: Array.from({ length: 16 }, (_, i) => led(notes[16 + i])), tracks: TRACK.map((c) => led(buttons[c])), rec: seqState.recording || seqState.countingIn }),
        obxd: (o = {}) => { start(dumped('obxd')); st({ len: 16, occ: occ(0, 3, 6, 10, 12), ...o }); },
        audio: (o) => { start(dumped('obxd')); types.setTrackType(0, 'audio'); engine.params['audpk_0_0'] = DRUM; st({ sess: '01.0.-.0' + ',00.-.-.0'.repeat(15), play: 1, step: 0, ...o }); run(40); h.fresh(); },
        /** Shift and something, let go again. */
        shift: (f) => { press(CC.SHIFT); run(4); f(); release(CC.SHIFT); run(20); },
        step: (i) => { s.hold(i); s.let_go(i); },
        /** Files that the UI finds, beside those of the test suite. */
        files: (files) => {
            const read = globalThis.host_read_file, there = globalThis.host_file_exists;
            globalThis.host_read_file = (p) => files[p] ?? read?.(p) ?? null; globalThis.host_file_exists = (p) => p in files || !!there?.(p);
            globalThis.os.readdir = (dir) => [[...new Set(Object.keys(files).filter((p) => p.startsWith(dir + '/')).map((p) => p.slice(dir.length + 1).split('/')[0]))], 0];
        },
    };
    return h;
}

/* a drum loop of two bars */
const PEAKS = Array.from({ length: 128 }, (_, i) => { const d = i % 16, h = [1, .35, .8, .5, 1, .3, .9, .6][i >> 4]; return Math.round(255 * Math.max(.05, h * Math.exp(-d / 5))).toString(16).padStart(2, '0'); });
const DRUM = '32:' + PEAKS.join('');
const MODULES = Object.fromEntries([['sound_generators', 'sound_generator', ['303', '9W9', 'Braids', 'Chordism', 'Dexed', 'Forge', 'Hera', 'Hush1', 'Mini-JV', 'OB-Xd', 'Plaits', 'Surge XT']], ['audio_fx', 'audio_fx', ['Dragonfly', 'TapeDelay']], ['midi_fx', 'midi_fx', ['Arp', 'Chord']]]
    .flatMap(([dir, type, names]) => names.map((name) => { const id = name.toLowerCase().replace(/[^a-z0-9]/g, ''); return [`/data/UserData/schwung/modules/${dir}/${id}/module.json`, JSON.stringify({ id, name, component_type: type })]; })));

/* ---- what is new: Movy XD alone --------------------------------------------------------------------------------------- */
const NEW = {
    /* Sample is pressed, the picture fills from the left, then the loop plays */
    audio: (h) => {
        const { st, snap, engine, audio, occ } = h, blank = PEAKS.map(() => '00');
        audio({ len: 32, occ: occ(), pos: 0, acl: '0,0,0,0,0,0,60,20,0,32,-1,16,5', audp: 0 });
        for (let i = 1; i <= 32; i++) { engine.params['audpk_0_0'] = '0:' + [...PEAKS.slice(0, i * 4), ...blank.slice(i * 4)].join(''); st({ rec: 1, audp: 100 + i, step: i - 1, pos: (i - 1) * 24, tick: i * 24, ain: Math.round(parseInt(PEAKS[i * 4 - 4], 16) * 3.2) }); snap(100, i < 4 ? ['sample'] : []); }
        engine.params['audpk_0_0'] = DRUM; delete engine.status.ain;
        for (let i = 0; i < 32; i++) { st({ rec: 0, audp: 200, step: i, pos: i * 24, tick: i * 24 }); snap(100); }
    },
    slices: (h) => {
        const { st, snap, audio, occ } = h, hits = { 0: 0, 3: 4, 4: 8, 6: 2, 7: 4, 10: 12, 12: 8, 14: 6 }; let sounding = 0;
        audio({ len: 16, occ: occ(...Object.keys(hits).map(Number)) });
        for (let i = 0; i < 32; i++) { const k = i % 16; if (k in hits) sounding = hits[k]; st({ step: k, pos: k * 24, tick: i * 24, acl: `0,0,0,2,0,0,60,20,0,32,${sounding},16,5` }); snap(120); }
    },
    shape: (h) => {
        const { st, snap, audio, occ, tap, CC, run, jog, touch, turn, untouch } = h;
        audio({ len: 16, occ: occ(0, 3, 4, 6, 7, 10, 12, 14), play: 0 }); st({ acl: '0,0,0,2,0,0,60,20,0,32,-1,16,5,0,0,100,0,0,40,0' }); tap(CC.CLICK); run(300); snap(600);
        const show = (k, n, d, ms) => { touch(k); run(6); for (let i = 0; i < n; i++) { turn(k, d); run(8); snap(ms, ['knob' + (k + 1)]); } snap(450, ['knob' + (k + 1)]); untouch(k); run(10); };
        /* what the engine would report once the knobs were turned */
        const is = (size, rtrg, rtim) => st({ acl: `0,0,0,2,0,0,60,20,0,32,-1,16,5,${size},0,100,0,0,40,0,0,${rtrg},${rtim}` });
        jog(1); run(300); snap(500, ['jog']); show(6, 3, 1, 250); is(0, 4, 0); show(7, 7, 1, 140); is(0, 4, 7); jog(-1); run(300); snap(500, ['jog']);
        show(1, 10, -1, 120); is(10, 4, 7); jog(1); run(300); snap(500, ['jog']); show(2, 14, -5, 90); snap(500);
    },
    types: (h) => {
        const { start, st, occ, tap, CC, run, press, release, jog, snap, fresh } = h;
        start(dumped('8w8')); st({ len: 16, occ: occ(0, 4, 8, 12) }); tap(CC.CLICK); run(40);
        press(CC.SHIFT); run(4); press(TRACK[0]); release(TRACK[0]); release(CC.SHIFT); run(20); for (let i = 0; i < 8; i++) { jog(-1); run(6); } snap(700, ['shift', 'track1']);
        tap(CC.CLICK); run(20); fresh(); snap(700, ['jog']);
        for (let i = 0; i < 5; i++) { jog(1); run(20); fresh(); snap(700, ['jog']); }
        for (let i = 0; i < 3; i++) tap(CC.BACK);
    },
    /* TYPE goes to EXT, the synth is chosen, and its filter is turned */
    ext: (h) => {
        const { start, st, occ, engine, files, press, release, tap, jog, run, fresh, snap, touch, turn, untouch, wait, CC } = h;
        const NAME = 'Korg minilogue xd', gear = JSON.parse(readFileSync(new URL(`../engine/crates/gear/module/gear/${NAME}.json`, import.meta.url), 'utf8'));
        const key = (p, c) => (p.name + '_' + c.name).toLowerCase().replace(/[^a-z0-9]+/g, '_'), pages = gear.pages, first = [...pages.filter((p) => p.name === 'Filter'), ...pages.filter((p) => p.name !== 'Filter')];
        const params = {
            synth_module: 'movy-gear', 'synth:name': NAME, 'synth:gear_file': NAME, 'synth:gear_channel': '1', 'synth:gear_clock': '0', 'synth:gear_error': '',
            'synth:chain_params': JSON.stringify(first.flatMap((p) => p.params.map((c) => ({ key: key(p, c), name: c.name, ...(c.options ? { type: 'enum', options: c.options } : { type: 'int', min: 0, max: 127, step: 1 }) })))),
            'synth:ui_hierarchy': JSON.stringify({ levels: { root: { name: NAME, params: first.map((p, i) => ({ level: 'p' + i, label: p.name })), knobs: [] }, ...Object.fromEntries(first.map((p, i) => ['p' + i, { name: p.name, knobs: p.params.map((c) => key(p, c)) }])) } }),
            ...Object.fromEntries(first.flatMap((p) => p.params.map((c) => ['synth:' + key(p, c), String(c.default ?? 0)]))),
        };
        files({ [`/data/UserData/schwung/modules/tools/movy-xd/movy-gear/gear/${NAME}.json`]: JSON.stringify(gear), '/data/UserData/UserLibrary/Movy-XD/Gear/Bass box.json': '{}', '/data/UserData/UserLibrary/Movy-XD/Gear/My synth.json': '{}' });
        start({}); st({ len: 16, occ: occ(0, 3, 6, 8, 11, 14) }); run(40); fresh();
        press(CC.SHIFT); run(4); press(TRACK[0]); release(TRACK[0]); release(CC.SHIFT); run(20); for (let i = 0; i < 8; i++) { jog(-1); run(6); } snap(700, ['shift', 'track1']);
        tap(CC.CLICK); run(20); snap(300, ['jog']); for (let i = 0; i < 5; i++) { jog(1); run(20); fresh(); snap(i === 4 ? 900 : 130, ['jog']); }
        tap(CC.CLICK); run(20); fresh(); snap(500, ['jog']); jog(1); run(12); snap(900, ['jog']);
        tap(CC.CLICK); for (const [k, v] of Object.entries(params)) for (const c of ['', 'ch0:']) engine.params[c + k] = v;
        for (let i = 0; i < 40; i++) { wait(50); run(4); } h.reload(0); run(60); fresh(); snap(900, ['jog']);
        tap(CC.CLICK); for (let i = 0; i < 10; i++) { wait(50); run(4); } fresh(); snap(800, ['jog']);
        for (const [k, d, n] of [[0, -8, 12], [1, 8, 10], [0, 8, 5]]) { const on = ['knob' + (k + 1)]; touch(k); run(6); for (let i = 0; i < n; i++) { turn(k, d); wait(30); run(6); snap(90, on); } snap(500, on); untouch(k); run(10); snap(250); }
        snap(600); for (let i = 0; i < 3; i++) tap(CC.BACK);
    },
    /* one chord is saved: hold an empty pad, play notes, let go. Then the row is played */
    chords: (h) => {
        const { obxd, occ, keyboardState, chords, tap, CC, run, fresh, snap, pad, unpad, padName, wait } = h;
        obxd({ occ: occ() }); keyboardState.chordPads[0] = 1; [[57, 60, 64], [53, 57, 60], [48, 52, 55, 59], [55, 59, 62]].forEach((c, i) => chords.setChord(0, i, c));
        tap(CC.CLICK); run(20); fresh(); snap(500);
        const notes = [3, 9, 11, 17]; pad(28); run(10); snap(700, [padName(28)]);
        notes.forEach((p, i) => { pad(p); run(10); snap(400, [28, ...notes.slice(0, i + 1)].map(padName)); }); notes.forEach(unpad); run(4); unpad(28); run(10); snap(900); wait(5000); run(30); fresh();
        for (const c of [0, 1, 2, 3, 4]) { pad(24 + c); run(10); snap(600, [padName(24 + c)]); unpad(24 + c); run(6); snap(80); }
    },
    build: (h) => {
        const { obxd, occ, keyboardState, tap, CC, run, fresh, snap, pad, unpad, padName, build } = h;
        obxd({ occ: occ() }); Object.assign(keyboardState, { mode: 1 }); keyboardState.chordPads[0] = 1; keyboardState.chordSource[0] = 2; build.setBuild(0, { on: 3, inv: 0, open: false, bass: false });
        tap(CC.CLICK); run(20); fresh(); snap(500); pad(0); run(10); snap(700, [padName(0)]);
        for (const p of [18, 19, 25, 27]) { pad(p); run(10); snap(450, [padName(0), padName(p)]); unpad(p); run(10); snap(550, [padName(0)]); }
        unpad(0); run(10); pad(3); run(10); snap(800, [padName(3)]); unpad(3); run(10); snap(200);
    },
    line: (h) => {
        const { start, types, keyboardState, line, st, occ, chosen, fresh, snap, pad, unpad, run, padName } = h;
        start(dumped('obxd')); types.setTrackType(0, 'mono'); Object.assign(keyboardState, { mode: 1 });
        const L = [[0, 57], [2, 60], [4, 64], [7, 57], [10, 62], [12, 55]].map(([at, note]) => ({ at, note, vel: 100, gate: 24, slide: 0, roll: 1 }));
        const seed = () => line.seedLineForTest(L.map((n) => [n.at, n.note, n.vel, n.gate, n.slide, n.roll].join('.')).join(','));
        seed(); st({ len: 16, occ: occ(...L.map((n) => n.at)) }); chosen.chooseStep(4); fresh(); snap(500);
        const does = (p, change, ms = 700) => { pad(p); run(8); snap(170, [padName(p)]); unpad(p); change?.(); seed(); run(12); fresh(); snap(ms); };
        does(16, () => { L[2].vel = 127; }); does(19, () => { L[2].roll = 2; }, 300); does(19, () => { L[2].roll = 3; });
        does(23, null, 250); does(23, null, 250); does(23, null, 450); does(27, () => { L[3].note += 12; }); does(17, () => { L[3].gate = 72; });
        does(31, () => { [57, 64, 60, 69, 55, 62].forEach((n, i) => { L[i].note = n; }); }, 1100);
    },
    /* ADD KNOBS, two knobs of the synth are turned, then the macro moves both */
    macro: async (h) => {
        const { obxd, macros, run, snap, touch, turn, untouch, press, release, tap, CC, wait, shift, step } = h;
        const tick = (n) => { for (let i = 0; i < n; i++) { wait(23); run(2); } };
        obxd(); macros.resetMacros(); shift(() => step(7)); tick(60); snap(700, ['shift', 'step8']);
        touch(0); tick(4); snap(700, ['knob1']); press(CC.CLICK); release(CC.CLICK); untouch(0); tick(4); snap(900, ['knob1', 'jog']);
        tap(CC.CLICK); tick(4); tap(CC.CLICK); tick(60); snap(900, ['jog']);
        for (const [k, d] of [[0, 3], [1, 3]]) { touch(k); tick(2); for (let i = 0; i < 9; i++) { turn(k, d); tick(2); snap(110, ['knob' + (k + 1)]); } snap(300, ['knob' + (k + 1)]); untouch(k); tick(16); snap(800); }
        shift(() => step(7)); tick(20); snap(800, ['shift', 'step8']);
        touch(0); for (let i = 0; i < 14; i++) { turn(0, 6); tick(2); snap(110, ['knob1']); } snap(900, ['knob1']);
        untouch(0); tick(4); snap(700); macros.resetMacros();
    },
    /* a repeat, a filter that closes under the finger, and one that stays on */
    punch: (h) => {
        const { obxd, rack, macros, knob, SESSION, midi, pad, unpad, padName, press, release, CC, wait, run, shift, step, snap } = h;
        const tick = (n) => { for (let i = 0; i < n; i++) { wait(23); run(2); } }, push = (p, v) => { midi(0xa0, 68 + p, v); tick(2); };
        obxd({ sess: SESSION, play: 1 }); rack({ snd0: 'MVerb', snd1: 'TapeDelay', 'mfx:fx1': 'EQ', 'mfx:fx2': 'Drive' }); macros.resetMacros(); for (const m of [0, 1, 2]) macros.toggleMacroTarget(m, 0, knob('cutoff'));
        tick(4); shift(() => step(10)); tick(60); snap(900, ['shift', 'step11']);
        pad(26); for (let v = 20; v <= 90; v += 10) { push(26, v); snap(90, [padName(26)]); } snap(500, [padName(26)]);
        pad(16); for (let v = 20; v <= 120; v += 10) { push(16, v); snap(90, [padName(26), padName(16)]); } snap(500, [padName(26), padName(16)]);
        unpad(26); unpad(16); tick(4); snap(500);
        press(CC.SHIFT); pad(19); push(19, 80); snap(500, ['shift', padName(19)]); unpad(19); release(CC.SHIFT); tick(4); snap(1200);
        pad(19); unpad(19); tick(4); macros.resetMacros();
    },
    /* the names of the list are files, so it is the real one */
    sounds: (h) => {
        const { obxd, files, press, release, CC, run, jog, tap, snap, wait } = h, L = [['Acid Bass', 'Hush1'], ['Glass Pad', 'Obxd'], ['Kit 808', '8W8'], ['Tape Choir', 'Chordism'], ['Warm Keys', 'Dexed']];
        files(Object.fromEntries(L.map(([name, synth], i) => [`/data/UserData/UserLibrary/Movy-XD/Sounds/${name}/sound.json`, JSON.stringify({ v: 1, name, saved: 9 - i, synth, comp: [{ c: 'synth', m: 'obxd' }] })])));
        obxd({ play: 1 }); press(CC.SHIFT); run(4); press(TRACK[0]); release(TRACK[0]); release(CC.SHIFT); run(20); for (let i = 0; i < 8; i++) { jog(-1); run(6); } snap(500, ['shift', 'track1']);
        for (let i = 0; i < 4; i++) { jog(1); run(12); snap(i === 3 ? 600 : 220, ['jog']); }
        tap(CC.CLICK); run(20); snap(700, ['jog']); for (let i = 0; i < 4; i++) { jog(1); run(12); snap(650, ['jog']); }
        wait(100); for (let i = 0; i < 3; i++) tap(CC.BACK);
    },
    stems: (h) => {
        const { obxd, press, release, CC, hold, let_go, run, snap, tap, st } = h;
        obxd({ sess: '1f.1.-.1,0b.1.-.1', stme: '0:done:0:0' }); press(CC.SHIFT); hold(12); run(10); let_go(12); release(CC.SHIFT); run(20); snap(1200, ['shift', 'step13']); tap(CC.CLICK); run(4);
        for (let i = 0; i <= 20; i++) { st({ stm: `r:${i * 3}:0:${i * 5}` }); snap(130); }
        st({ stm: 'c:60:0:100' }); snap(800); st({ stm: '-:0:0:-', stme: '1:done:8:0' }); run(10); snap(1500);
    },
    /* Rec from a standstill: four beats, then a loop of one bar that gets more notes with each pass */
    count: (h) => {
        const { obxd, occ, st, run, snap, tap, CC, fresh, pad, unpad, padName } = h, pass = [{ 0: 0, 4: 7, 8: 10, 12: 7 }, { 2: 14, 10: 17 }, { 6: 19, 14: 21, 15: 22 }], done = [];
        obxd({ occ: occ(), rlen: 1 }); tap(CC.CLICK); run(20); fresh(); snap(500);
        for (let b = 0; b < 4; b++) { st({ play: 1, cin: 1, tick: b * 96, step: b * 4 }); fresh(); snap(500, b ? [] : ['rec']); }
        st({ cin: 0, rec: 1, tick: 384 }); run(20);
        pass.forEach((p, n) => { for (let k = 0; k < 16; k++) { const key = p[k]; if (key !== undefined) { pad(key); done.push(k); } st({ step: k, pos: k * 24, tick: 384 * (n + 1) + k * 24, occ: occ(...done) }); snap(105, key !== undefined ? [padName(key)] : []); if (key !== undefined) unpad(key); } });
        st({ rec: 0 }); run(4);
    },
    returns: (h) => {
        const { start, st, occ, SESSION, tap, CC, run, jog, wait, snap, touch, turn, untouch, engine } = h;
        const level = [-6, -14, 0, -2], hex = (db) => Math.round(1 + (db + 60) * 2).toString(16).padStart(2, '0');
        const bmtr = (i) => level.map((db, b) => { const d = [2, 7, 4, 9][(i + b) % 4]; return hex(db) + hex(db - d - 3) + hex(db - d - 5); }).join('');
        start(dumped('obxd')); st({ len: 16, occ: occ(0, 3, 6, 10, 12), sess: SESSION, play: 1, bmtr: bmtr(0) }); Object.assign(engine.params, { 'mfx:rtn1': '0.5', 'mfx:rtn2': '0.2', 'mfx:rtn3': '1.0' });
        tap(CC.SESSION); run(20); for (let i = 0; i < 12; i++) { jog(1); run(6); } jog(-1); run(6); jog(-1); run(6); tap(CC.CLICK); wait(3000); run(400); snap(700);
        for (const [k, d] of [[0, -5], [1, 5], [3, -3]]) { touch(k); run(10); for (let i = 0; i < 12; i++) { turn(k, d); level[k] += d / 6; st({ bmtr: bmtr(i) }); snap(110, ['knob' + (k + 1)]); } snap(400, ['knob' + (k + 1)]); untouch(k); run(10); }
        for (let i = 0; i < 6; i++) { st({ bmtr: bmtr(i) }); snap(110); }
    },
};

/* ---- the same gestures on Movy and on Movy XD ------------------------------------------------------------------------------ */
const mix = [[0, 2, -1], [-3, -10, -9], [-6, -2, -4], [-1.5, -4, -5], [-12, -6, -9], [-9, -30, -28], [-4.5, -1, -3], [0, -2, -3], [-6, -12, -12], [-99, -99, -99], [-18, -10, -14], [-3, -7, -6], [2, -1, -2], [-24, -16, -19], [-7.5, -15, -14], [-10, -4, -8]];
const meters = (i) => mix.flatMap(([gain, l, r], t) => { const d = l < -90 ? 0 : (1 - [1, .5, .8, .6][(i + t) % 4]) * -22; return [gain, l + d, r + d]; }).map((db) => (db <= -60 ? 0 : Math.round(1 + (db + 60) * 2)).toString(16).padStart(2, '0')).join('');
const chain = () => ({ ...dumped('obxd'), ...dumped('chord'), ...dumped('dragonfly-hall'), ...Object.fromEntries(Object.entries({ sync: '0', rate_hz: '2.0', depth: '0.65', shape: '0', polarity: '1', enabled: '1', target: 'synth', target_param: 'cutoff' }).map(([k, v]) => ['lfo1:' + k, v])) });
const VS = {
    'vs-chain': (h) => {
        const { xd, start, st, occ, files, jog, run, snap, press, tap, release, CC, wait } = h;
        files(MODULES); start(chain()); st({ len: 16, occ: occ(0, 3, 6, 10, 12) }); run(60); for (let i = 0; i < 8; i++) { jog(-1); run(6); } wait(4000); run(40); snap(600);
        for (let i = 0; i < 6; i++) { jog(1); run(12); snap(600, ['jog']); } for (let i = 0; i < 6; i++) { jog(-1); run(6); }
        /* to SYNTH: Movy XD has one place more before it */
        for (let i = xd ? 2 : 1; i--;) { jog(1); run(12); } press(CC.SHIFT); run(4); tap(CC.CLICK); release(CC.SHIFT); run(20); snap(700, ['shift', 'jog']);
        for (let i = 0; i < 6; i++) { jog(-1); run(12); snap(350, ['jog']); } snap(500); tap(CC.BACK); run(20);
    },
    'vs-step': (h) => {
        const { obxd, tap, CC, run, hold, st, none, snap, jog, touch, turn, untouch, let_go, engine } = h;
        obxd(); tap(CC.CLICK); run(20); snap(400); hold(6); st({ ...none, hlen: 1, hnotes: '57', hvel: 96, hgate: 24, hleg: 0, hlmax: 96 }); run(80); snap(500, ['step7']);
        jog(-1); run(6); jog(-1); run(20); snap(900, ['step7', 'jog']);
        /* what the engine would answer to the knobs */
        const answer = () => { for (const op of engine.ops.splice(0)) { const f = op.split(' '); if (f[0] === 'eleg') engine.status.hleg = +f[5]; if (f[0] === 'etrn') engine.status.hnotes = String(+engine.status.hnotes + +f[5]); if (f[0] === 'eprob') engine.status.hprob = Math.max(10, Math.min(100, engine.status.hprob + +f.at(-1))); } };
        engine.ops.length = 0;
        for (const [k, n, d, ms] of [[5, 12, 2, 70], [6, 16, 4, 60], [7, 10, 4, 80]]) { const on = ['step7', 'knob' + (k + 1)]; touch(k); run(6); snap(200, on); for (let i = 0; i < n; i++) { turn(k, d); run(8); answer(); run(6); snap(ms, on); } snap(350, on); untouch(k); run(10); }
        snap(500, ['step7']); let_go(6); run(20); st(none);
    },
    'vs-mixer': (h) => {
        const { obxd, st, tap, CC, run, press, release, snap, SESSION, touch, turn, untouch, pad, unpad, padName, fresh } = h;
        obxd({ play: 1, sess: SESSION, mtr: meters(0) }); tap(CC.SESSION); run(300); fresh(); snap(900);
        press(CC.SESSION); run(100); fresh(); for (let i = 0; i < 8; i++) { st({ mtr: meters(i) }); snap(140, ['session']); }
        release(CC.SESSION); run(20); fresh(); for (let i = 0; i < 8; i++) { st({ mtr: meters(i) }); fresh(); snap(140); }
        for (const p of [25, 20]) { pad(p); run(6); snap(300, [padName(p)]); unpad(p); for (let i = 0; i < 4; i++) { st({ mtr: meters(i) }); snap(140); } }
        touch(2); run(6); for (let i = 0; i < 8; i++) { turn(2, -4); mix[2][0] -= 1.2; st({ mtr: meters(i) }); snap(120, ['knob3']); } untouch(2); run(10); mix[2][0] = -6; snap(500);
    },
    'vs-clip': (h) => {
        const { obxd, st, press, release, CC, hold, let_go, run, snap, touch, turn, untouch, tap, engine, fresh, occ } = h;
        obxd({ occ: occ(0, 2, 3, 6, 8, 10, 11, 14) }); tap(CC.CLICK); run(20); press(CC.SHIFT); hold(2); let_go(2); release(CC.SHIFT); run(300); fresh(); snap(1000, ['shift', 'step3']);
        touch(1); run(6); for (let i = 15; i >= 12; i--) { turn(1, -4); run(4); st({ len: i }); run(8); snap(350, ['knob2']); } for (let i = 13; i <= 16; i++) { st({ len: i }); run(8); snap(250, ['knob2']); } untouch(1); run(10); snap(500); tap(CC.BACK);
        engine.ops.length = 0;
    },
};

/* the picture that stands for the whole, as a part of its time */
const STILL = { ext: .6, slices: .3, types: .7, chords: .4, macro: .8, punch: .6, sounds: .75, stems: .45, count: .1, returns: .3, 'vs-chain': .3, 'vs-step': .85 };

/* ---- drawing ------------------------------------------------------------------------------------------------------------ */
const same = (f) => JSON.stringify([f.px.join(''), f.pads, f.steps, f.tracks, f.held, f.play, f.rec]);
/** Equal neighbours become one longer frame. */
const merged = (frames, key) => { const F = []; for (const f of frames) { const l = F.at(-1); if (l && l.key === key(f)) l.ms += f.ms; else F.push({ ...f, key: key(f) }); } return F; };
const css = `*{box-sizing:border-box}body{margin:0;background:#000;font-family:Archivo,"Helvetica Neue",Arial,sans-serif;color:#fff}section{overflow:hidden;background:#000}svg{display:block;width:100%;height:auto}img.s{display:block;image-rendering:pixelated}
.one{padding:22px 20px 0}.one .s{width:640px;height:320px;margin:0 auto 20px}.vs{display:grid;grid-template-columns:512px 512px;gap:0 24px;padding:14px 16px 0}.vs b{display:block;font-size:26px;line-height:1.1;font-weight:650;margin-bottom:12px}.vs .s{width:512px;height:256px;margin-bottom:16px}.vs div:first-child b{color:#a9a69d}`;
const ONE = { w: 720, h: 22 + 320 + 20 + Math.round(680 * PANEL_H / PANEL_W) + 20, per: 8 }, TWO = { w: 1080, h: 14 + 41 + 256 + 16 + Math.round(512 * PANEL_H / PANEL_W) + 16, per: 8 };
let shots = 0;
function device(f, tmp) {
    const file = join(tmp, `s${shots++}.png`); writeFileSync(file, png(Uint8Array.from(f.px)));
    return [`<img class="s" src="file://${file}">`, panel({ screen: file, title: 'Move', held: f.held, leds: { ...Object.fromEntries(f.tracks.map((c, i) => ['track' + (i + 1), c])), ...(f.play ? { play: '#3cff28' } : {}), ...(f.rec ? { rec: '#ff2828' } : {}) },
        pads: Object.fromEntries(f.pads.map((c, p) => [`${3 - (p >> 3)}_${p & 7}`, c])), steps: Object.fromEntries(f.steps.map((c, i) => [i + 1, c])) })];
}
/** Chrome draws a tall sheet of some frames, and ffmpeg cuts it. */
async function sheet(html, at, { w, h }, tmp) {
    const page = join(tmp, `p${at}.html`), shot = join(tmp, `sheet-${at}.png`);
    writeFileSync(page, `<!DOCTYPE html><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@75..125,400..800&display=block"><style>${css}section{width:${w}px;height:${h}px}</style>${html.join('')}`);
    const c = spawn(CHROME, ['--headless=new', '--hide-scrollbars', '--no-first-run', '--allow-file-access-from-files', '--user-data-dir=' + join(tmp, 'chrome' + at), `--window-size=${w},${h * html.length}`, '--virtual-time-budget=6000', '--screenshot=' + shot, 'file://' + page], { stdio: 'ignore' });
    /* Chrome writes the picture and then sometimes does not end by itself */
    const size = () => (existsSync(shot) ? statSync(shot).size : 0);
    for (let i = 0, was = 0; ; i++) { await new Promise((r) => setTimeout(r, 200)); const now = size(); if (now && now === was) break; was = now; if (i > 200) { c.kill(); throw new Error('Chrome made no picture'); } }
    c.kill(); await new Promise((r) => (c.exitCode !== null || c.signalCode ? r() : c.once('exit', r)));
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', shot, '-vf', `untile=1x${html.length}`, '-start_number', String(at), join(tmp, 'f%04d.png')]);
}
async function gif(name, F, html, size) {
    const tmp = mkdtempSync(join(tmpdir(), 'gifs-')), jobs = Array.from({ length: Math.ceil(F.length / size.per) }, (_, i) => i * size.per), out = join(OUT, name + '.gif');
    await Promise.all([0, 1, 2, 3].map(async () => { while (jobs.length) { const at = jobs.shift(); await sheet(F.slice(at, at + size.per).map((f) => html(f, tmp)), at, size, tmp); } }));
    const file = (i) => join(tmp, `f${String(i).padStart(4, '0')}.png`);
    let left = (STILL[name] ?? .55) * F.reduce((a, f) => a + f.ms, 0); const still = F.findIndex((f) => (left -= f.ms) <= 0);
    if (readdirSync(tmp).filter((f) => /^f\d+\.png$/.test(f)).length !== F.length) throw new Error(name + ': frames are missing');
    writeFileSync(join(tmp, 'list.txt'), F.map((f, i) => `file '${file(i)}'\nduration ${f.ms / 1000}`).join('\n') + `\nfile '${file(F.length - 1)}'`);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(tmp, 'list.txt'), '-vf', 'split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-fps_mode', 'vfr', '-loop', '0', out]);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', file(still), '-vf', 'split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none', join(OUT, name + '.png')]);
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    console.error(`${name}: ${F.length} frames, ${F.reduce((a, f) => a + f.ms, 0) / 1000} s, ${Math.round(statSync(out).size / 1000)} KB`);
}

const XD = fileURLToPath(new URL('../', import.meta.url));
/* ---- each animation is played in a process of its own, so none starts with what another left ------------------------------ */
if (process.argv[2] === '--play') {
    const [, , , name, app, file] = process.argv, h = await hands(pathToFileURL(resolve(app) + '/'), resolve(app) === resolve(XD));
    await (NEW[name] ?? VS[name])(h);
    writeFileSync(file, JSON.stringify(h.frames)); process.exit(0);
}
const play = (name, app) => { const dir = mkdtempSync(join(tmpdir(), 'play-')), file = join(dir, 'frames.json'); execFileSync(process.execPath, [ME, '--play', name, app, file], { stdio: ['ignore', 'ignore', 'inherit'] }); const f = JSON.parse(readFileSync(file)); rmSync(dir, { recursive: true }); return f; };
const only = process.argv[2]?.split(','), MOVY = process.env.MOVY;
mkdirSync(OUT, { recursive: true });
for (const name of Object.keys({ ...NEW, ...VS }).filter((n) => !only || only.includes(n))) {
    if (NEW[name]) { await gif(name, merged(play(name, XD), same), (f, tmp) => `<section class="one">${device(f, tmp).join('')}</section>`, ONE); continue; }
    if (!MOVY) { console.error(name + ': left as it is, there is no MOVY='); continue; }
    const a = play(name, MOVY), b = play(name, XD); if (a.length !== b.length) throw new Error(name + ': the two do not run together');
    const F = merged(a.map((f, i) => ({ ms: f.ms, a: f, b: b[i] })), (f) => same(f.a) + same(f.b));
    await gif(name, F, (f, tmp) => `<section class="vs"><div><b>Movy 0.38.1</b>${device(f.a, tmp).join('')}</div><div><b>Movy XD</b>${device(f.b, tmp).join('')}</div></section>`, TWO);
}
process.exit(0);
