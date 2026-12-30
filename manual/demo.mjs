/* Draws the animation of README.md, manual/images/demo.gif: what is new since Movy, played on Movy XD's own UI with the
 * test suite's mock engine. Every frame is what it drew and lit. Needs Google Chrome (or CHROME=/path/to/it) and ffmpeg.
 *   npm run build:browser && node manual/demo.mjs [scene,scene]     (with scenes: only those, into a file of the temp folder) */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { panel } from '../scripts/site/panel.mjs';
import { dumped, led, png, studio } from './shots.mjs';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const W = 900, H = 978, PER = 8, only = process.argv[2]?.split(',');
const s = await studio();
const { engine, run, midi, press, release, tap, occ, keyboardState, chords, types, line, chosen, st, CC, hold, let_go, none, fb, notes, buttons, SESSION } = s;
const { seqState } = await s.load('seq/state.js'), { seqLedsInvalidate } = await s.load('seq/leds.js'), macro = await s.load('macro/macros.js');
const { renderList } = await s.load('renderer/list-view.js'), { buildSoundListVM } = await s.load('sound/sound-menu.js');

const TRACK = [43, 42, 41, 40], frames = [];
const pad = (p, v = 110) => midi(0x90, 68 + p, v), unpad = (p) => midi(0x80, 68 + p, 0), padName = (p) => `pad${3 - (p >> 3)}_${p & 7}`;
const touch = (k) => midi(0x90, k, 127), untouch = (k) => midi(0x90, k, 0), turn = (k, d) => midi(0xb0, CC.KNOB + k, d > 0 ? d : 128 + d), jog = (d) => midi(0xb0, CC.JOG, d > 0 ? d : 128 + d);
const fresh = () => { seqLedsInvalidate(); run(12); };
let scene;
/** One frame of `ms`, with these controls drawn as held. */
const snap = (ms, held = []) => frames.push({ scene, ms, held, px: fb.slice(), play: seqState.playing, pads: Array.from({ length: 32 }, (_, p) => led(notes[68 + p])),
    steps: Array.from({ length: 16 }, (_, i) => led(notes[16 + i])), tracks: TRACK.map((c) => led(buttons[c])) });

/* a drum loop of two bars */
const DRUM = '32:' + Array.from({ length: 128 }, (_, i) => { const d = i % 16, h = [1, .35, .8, .5, 1, .3, .9, .6][i >> 4]; return Math.round(255 * Math.max(.05, h * Math.exp(-d / 5))).toString(16).padStart(2, '0'); }).join('');
const obxd = (o = {}) => { s.start(dumped('obxd')); st({ len: 16, occ: occ(0, 3, 6, 10, 12), ...o }); };
const audio = (o) => { s.start(dumped('obxd')); types.setTrackType(0, 'audio'); engine.params['audpk_0_0'] = DRUM; st({ sess: '01.0.-.0' + ',00.-.-.0'.repeat(15), play: 1, step: 0, ...o }); run(40); fresh(); };
const beat = (n) => { obxd({ play: 1, step: 0 }); tap(CC.CLICK); run(20); fresh(); for (let i = 0; i < n; i++) { const k = i % 16; st({ step: k, pos: k * 24, tick: i * 24 }); snap(125); } };

/* title, line below it, what is played */
const SCENES = {
    intro: ['Movy XD', "A fork of Movy. Here is what's new.", () => beat(14)],
    audio: ['Audio tracks', 'Record the input, a track or the whole mix. Or load a file.', () => {
        audio({ len: 32, occ: occ(), pos: 0, acl: '0,0,0,0,0,0,60,20,0,32,-1,16,5', audp: 0 });
        for (let i = 0; i < 24; i++) { st({ step: i, pos: i * 24, audp: i, tick: i * 24 }); snap(105); }
    }],
    slices: ['Slices', 'Every step plays its own slice of the recording.', () => {
        const hits = { 0: 0, 3: 4, 4: 8, 6: 2, 7: 4, 10: 12, 12: 8, 14: 6 }; let sounding = 0;
        audio({ len: 16, occ: occ(...Object.keys(hits).map(Number)) });
        for (let i = 0; i < 18; i++) { const k = i % 16; if (k in hits) sounding = hits[k]; st({ step: k, pos: k * 24, tick: i * 24, acl: `0,0,0,2,0,0,60,20,0,32,${sounding},16,5` }); snap(120); }
    }],
    shape: ['Down to one millisecond', 'Short slices, and a filter that follows the loudness.', () => {
        const at = (size, type, cut, reso, env, dec) => st({ acl: `0,0,0,2,0,0,60,20,0,32,-1,16,5,${size},${type},${cut},${reso},${env},${dec}` });
        audio({ len: 16, occ: occ(0, 3, 4, 6, 7, 10, 12, 14), play: 0 }); at(0, 0, 100, 0, 0, 40); tap(CC.CLICK); run(20); jog(1); run(20); jog(1); run(300); snap(600);
        const show = (k, n, d, ms) => { touch(k); run(6); for (let i = 0; i < n; i++) { turn(k, d); run(8); snap(ms, ['knob' + (k + 1)]); } snap(450, ['knob' + (k + 1)]); untouch(k); run(10); };
        show(0, 30, -12, 60); show(1, 2, 3, 200); show(2, 10, -4, 80); show(4, 10, 6, 80);
    }],
    types: ['Track types', 'Keyboard, drums, one-note synth or audio.', () => {
        s.start(dumped('8w8')); st({ len: 16, occ: occ(0, 4, 8, 12) }); tap(CC.CLICK); run(40);
        press(CC.SHIFT); run(4); press(TRACK[0]); release(TRACK[0]); release(CC.SHIFT); run(20); for (let i = 0; i < 8; i++) { jog(-1); run(6); } snap(700, ['shift', 'track1']);
        tap(CC.CLICK); run(20); fresh(); snap(520, ['jog']);
        for (let i = 0; i < 4; i++) { jog(1); run(20); fresh(); snap(520, ['jog']); }
        for (let i = 0; i < 3; i++) tap(CC.BACK);
    }],
    line: ['Pads that shape a line', 'Accent, tie, short and roll, on tracks with one note.', () => {
        s.start(dumped('obxd')); types.setTrackType(0, 'mono'); Object.assign(keyboardState, { mode: 1 });
        const L = [[0, 57], [2, 60], [4, 64], [7, 57], [10, 62], [12, 55]].map(([at, note]) => ({ at, note, vel: 100, gate: 24, slide: 0, roll: 1 }));
        const seed = () => line.seedLineForTest(L.map((n) => [n.at, n.note, n.vel, n.gate, n.slide, n.roll].join('.')).join(','));
        seed(); st({ len: 16, occ: occ(...L.map((n) => n.at)) }); chosen.chooseStep(4); fresh(); snap(500);
        const does = (p, change, ms = 650) => { pad(p); run(8); snap(170, [padName(p)]); unpad(p); change?.(); seed(); run(12); fresh(); snap(ms); };
        does(16, () => { L[2].vel = 127; }); does(19, () => { L[2].roll = 2; }, 250); does(19, () => { L[2].roll = 3; });
        does(23, null, 200); does(23, null, 200); does(23, null, 400); does(27, () => { L[3].note += 12; }); does(17, () => { L[3].gate = 72; });
        does(31, () => { [57, 64, 60, 69, 55, 62].forEach((n, i) => { L[i].note = n; }); }, 900);
    }],
    chords: ['Chord pads', 'Save your own chords, or have them made from the key.', () => {
        obxd({ occ: occ() }); keyboardState.chordPads[0] = 1;
        [[57, 60, 64], [53, 57, 60], [48, 52, 55, 59], [55, 59, 62], [50, 53, 57, 60], [52, 56, 59, 62], [57, 60, 64, 67], [53, 57, 60, 64]].forEach((c, i) => chords.setChord(0, i, c));
        tap(CC.CLICK); run(20); fresh(); snap(400);
        for (const c of [0, 1, 2, 3]) { pad(24 + c); run(10); snap(550, [padName(24 + c)]); unpad(24 + c); run(6); snap(80); }
    }],
    build: ['Chords from switches', 'Add a 7th, a 9th or a bass note while it sounds.', () => {
        obxd({ occ: occ() }); Object.assign(keyboardState, { mode: 1 }); keyboardState.chordPads[0] = 1; keyboardState.chordSource[0] = 2; s.build.setBuild(0, { on: 3, inv: 0, open: false, bass: false });
        tap(CC.CLICK); run(20); fresh(); snap(400); pad(0); run(10); snap(500, [padName(0)]);
        for (const p of [18, 19, 25, 27]) { pad(p); run(10); snap(420, [padName(0), padName(p)]); unpad(p); run(10); snap(420, [padName(0)]); }
        unpad(0); run(10); pad(3); run(10); snap(700, [padName(3)]); unpad(3); run(10); snap(150);
    }],
    step: ['Pitch, slide and bend', 'Hold a step and set them for this step only.', () => {
        obxd(); tap(CC.CLICK); run(20); hold(6); st({ ...none, hlen: 1, hnotes: '57', hvel: 96, hgate: 24, hleg: 0, hlmax: 96 }); run(80); snap(500, ['step7']); jog(-1); run(6); jog(-1); run(20); snap(700, ['step7', 'jog']);
        /* what the engine would answer to the three knobs */
        const answer = () => { for (const op of engine.ops.splice(0)) { const f = op.split(' '); if (f[0] === 'eleg') engine.status.hleg = +f[5]; if (f[0] === 'etrn') engine.status.hnotes = String(+engine.status.hnotes + +f[5]); } };
        engine.ops.length = 0;
        const go = (k, n, d, ms) => { const h = ['step7', 'knob' + (k + 1)]; touch(k); run(6); snap(200, h); for (let i = 0; i < n; i++) { turn(k, d); run(8); answer(); run(6); snap(ms, h); } snap(250, h); untouch(k); run(10); };
        go(5, 12, 2, 60); go(6, 16, 4, 50); go(7, 10, 4, 70); let_go(6); run(20); st(none);
    }],
    macro: ['Macros', 'One knob moves up to eight parameters, on any tracks.', async () => {
        obxd(); const { schwungPageFor, schwungGridReload } = await s.load('renderer/schwung-grid.js'), { renderChainView } = await s.load('renderer/chain-view.js');
        const { MASTER_FX_SLOTS, MASTER_MACRO_INDEX, MACRO_COMPONENT } = await s.load('chain/config.js'), { resetPorts } = await s.load('track/registry.js');
        macro.resetMacros(); const inf = (key, target) => ({ gi: 0, key, ioKey: key, target, value: 0, min: 0, max: 1, type: 'float', automatable: true });
        for (const [m, t, key, to] of [[0, 0, 'cutoff', 'synth'], [0, 1, 'resonance', 'synth'], [0, 2, 'decay', 'synth'], [1, -1, 'mix', 'mfx:fx1'], [2, 3, 'attack', 'synth']]) macro.toggleMacroTarget(m, t, inf(key, to));
        macro.setMacroValue(0, 10); macro.setMacroValue(1, 30); macro.setMacroValue(2, 80); resetPorts(); schwungGridReload();
        const sp = schwungPageFor(0, MACRO_COMPONENT), draw = (n) => { for (let i = 0; i < n; i++) sp.tick(); globalThis.clear_screen(); renderChainView({ name: 'MACRO', isEmpty: false }, MASTER_MACRO_INDEX, false, 'MASTER', 'MACRO', MASTER_FX_SLOTS, () => sp.render(''), sp.chrome(false)); };
        for (let i = 0; i < 720 && !sp.ready; i++) sp.tick();
        draw(40); snap(500); sp.knobTouch(0, true);
        for (let i = 0; i < 12; i++) { sp.knobTurn(0, 8); s.wait(40); draw(6); snap(110, ['knob1']); }
        sp.knobTouch(0, false); draw(20); snap(400); macro.resetMacros(); resetPorts(); schwungGridReload();
    }],
    mixer: ['A mixer that stays open', 'With clips on the pads, and mute and solo on the steps.', () => {
        const mix = [[0, 2, -1], [-3, -10, -9], [-6, -2, -4], [-1.5, -4, -5], [-12, -6, -9], [-9, -30, -28], [-4.5, -1, -3], [0, -2, -3], [-6, -12, -12], [-99, -99, -99], [-18, -10, -14], [-3, -7, -6], [2, -1, -2], [-24, -16, -19], [-7.5, -15, -14], [-10, -4, -8]];
        const gain = mix.map((m) => m[0]), swing = (t, i) => [1, .5, .8, .6][(i + t) % 4], byte = (db) => (db <= -60 ? 0 : Math.round(1 + (db + 60) * 2)).toString(16).padStart(2, '0');
        const mtr = (i) => mix.flatMap(([was, l, r], t) => { const d = (l < -90 ? 0 : (1 - swing(t, i)) * -22) + gain[t] - was; return [gain[t], l + d, r + d]; }).map(byte).join('');
        obxd({ play: 1, sess: SESSION, mtr: mtr(0) }); press(CC.SHIFT); hold(3); let_go(3); release(CC.SHIFT); run(300); fresh();
        for (let i = 0; i < 6; i++) { st({ mtr: mtr(i) }); snap(110); }
        touch(3); run(6); for (let i = 0; i < 10; i++) { turn(3, i < 5 ? -4 : 4); gain[3] += i < 5 ? -1.2 : 1.2; st({ mtr: mtr(i) }); snap(110, ['knob4']); } untouch(3); run(10);
        for (let i = 0; i < 4; i++) { st({ mtr: mtr(i) }); snap(110); }
    }],
    sounds: ['Saved sounds', 'Save the whole chain of a track. Load it in any Set.', () => {
        obxd(); const L = [['Acid Bass', 'Hush1'], ['Glass Pad', 'Obxd'], ['Kit 808', '8W8'], ['Warm Keys', 'Dexed']];
        for (let i = 0; i < 4; i++) { globalThis.clear_screen(); renderList({ ...buildSoundListVM(), tab: '1', selected: i, rows: L.map(([name, value]) => ({ name, value })) }); snap(550, ['jog']); }
    }],
    stems: ['Stems', 'Every track as a WAV file, with an Ableton Live Set.', () => {
        obxd({ sess: '1f.1.-.1,0b.1.-.1' }); press(CC.SHIFT); hold(12); run(10); let_go(12); release(CC.SHIFT); run(20); snap(1000, ['shift', 'step13']); tap(CC.CLICK); run(4);
        for (let i = 0; i <= 10; i++) { st({ stm: `r:${i * 3}:0:${i * 10}` }); snap(160); }
        st({ stm: 'c:30:0:100' }); snap(500); st({ stm: '-:0:0:-' });
    }],
    outro: ['Free and open source', 'github.com/reuteste/schwung-movy-xd', () => beat(26)],
};
const names = Object.keys(SCENES).filter((n) => !only || only.includes(n));
for (scene of names) {
    if (frames.length) { s.wait(5000); run(20); }   // the last message of the scene before goes
    await SCENES[scene][2]();
}

/* equal neighbours become one longer frame */
const key = (f) => JSON.stringify([f.scene, Buffer.from(f.px).toString('latin1'), f.pads, f.steps, f.tracks, f.held, f.play]), F = [];
for (const f of frames) { const l = F.at(-1); if (l && key(l) === key(f)) l.ms += f.ms; else F.push({ ...f }); }

/* tall sheets of eight frames, drawn by Chrome, four at a time */
const tmp = mkdtempSync(join(tmpdir(), 'demo-'));
const css = `*{box-sizing:border-box}body{margin:0;font-family:Archivo,"Helvetica Neue",Arial,sans-serif;color:#161616}section{width:${W}px;height:${H}px;background:#ff5b45;padding:22px 30px 0;overflow:hidden}
.bar{display:flex;gap:6px;margin-bottom:20px}.bar b{flex:1;height:6px;border-radius:3px;background:rgba(22,22,22,.2)}.bar b.on{background:#161616}
h1{margin:0;font-size:58px;line-height:1;font-weight:800;font-stretch:120%;letter-spacing:-.03em;white-space:nowrap}p{margin:8px 0 16px;font-size:31px;line-height:1.2;font-weight:500;white-space:nowrap}
.glass{background:#000;border-radius:12px;height:424px;display:grid;place-items:center;margin-bottom:16px}.glass img{width:768px;height:384px;image-rendering:pixelated}svg{display:block;width:100%;height:auto}`;
const html = (f, n) => {
    const file = join(tmp, `s${n}.png`), at = names.indexOf(f.scene), [title, sub] = SCENES[f.scene]; writeFileSync(file, png(f.px));
    const o = { screen: file, title: 'Movy XD', held: f.held, leds: { ...Object.fromEntries(f.tracks.map((c, i) => ['track' + (i + 1), c])), ...(f.play ? { play: '#3cff28' } : {}) },
        pads: Object.fromEntries(f.pads.map((c, p) => [`${3 - (p >> 3)}_${p & 7}`, c])), steps: Object.fromEntries(f.steps.map((c, i) => [i + 1, c])) };
    return `<section><i class="bar">${names.map((_, i) => `<b class="${i <= at ? 'on' : ''}"></b>`).join('')}</i><h1>${title}</h1><p>${sub}</p><div class="glass"><img src="file://${file}"></div>${panel(o)}</section>`;
};
async function draw(at) {
    const n = String(at / PER).padStart(3, '0'), page = join(tmp, `p${n}.html`), shot = join(tmp, `sheet-${n}.png`), part = F.slice(at, at + PER);
    writeFileSync(page, `<!DOCTYPE html><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@75..125,400..800&display=block"><style>${css}</style>${part.map((f, k) => html(f, at + k)).join('')}`);
    const c = spawn(CHROME, ['--headless=new', '--hide-scrollbars', '--no-first-run', '--allow-file-access-from-files', '--user-data-dir=' + join(tmp, 'chrome' + n), `--window-size=${W},${H * part.length}`,
        '--virtual-time-budget=6000', '--screenshot=' + shot, 'file://' + page], { stdio: 'ignore' });
    /* Chrome writes the picture and then sometimes does not end by itself */
    const size = () => (existsSync(shot) ? statSync(shot).size : 0);
    for (let i = 0, was = 0; ; i++) { await new Promise((r) => setTimeout(r, 200)); const now = size(); if (now && now === was) break; was = now; if (i > 200) { c.kill(); throw new Error('Chrome made no picture'); } }
    c.kill(); await new Promise((r) => (c.exitCode !== null || c.signalCode ? r() : c.once('exit', r)));
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', shot, '-vf', `untile=1x${part.length}`, '-start_number', String(at), join(tmp, 'f%04d.png')]);
}
const jobs = Array.from({ length: Math.ceil(F.length / PER) }, (_, i) => i * PER);
await Promise.all([0, 1, 2, 3].map(async () => { while (jobs.length) await draw(jobs.shift()); }));
const file = (i) => join(tmp, `f${String(i).padStart(4, '0')}.png`), out = only ? join(tmpdir(), 'demo-part.gif') : fileURLToPath(new URL('images/demo.gif', import.meta.url));
if (readdirSync(tmp).filter((f) => /^f\d+\.png$/.test(f)).length !== F.length) throw new Error('frames are missing');
writeFileSync(join(tmp, 'list.txt'), F.map((f, i) => `file '${file(i)}'\nduration ${f.ms / 1000}`).join('\n') + `\nfile '${file(F.length - 1)}'`);
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(tmp, 'list.txt'), '-vf', 'split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
    '-fps_mode', 'vfr', '-loop', '0', out]);
rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
s.log(`${out}: ${names.length} scenes, ${F.length} frames, ${F.reduce((a, f) => a + f.ms, 0) / 1000} s, ${Math.round(statSync(out).size / 1000)} KB`);
process.exit(0);
