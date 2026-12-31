/* Pictures for the manual, made by Movy XD itself. Lights come from the real app loop with the test
 * suite's mock engine; screens are the test baselines plus a few taken from the same loop. */
import { existsSync, readFileSync } from 'node:fs'; import { deflateSync } from 'node:zlib'; import { createRequire } from 'node:module';

const root = new URL('../', import.meta.url), read = (f) => readFileSync(new URL(f, root));
const { PNG } = createRequire(new URL('browser-test/screenshot.mjs', root))('pngjs');

/* 128 x 64 dots, or w x h, one bit each */
const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4), end = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]); len.writeUInt32BE(data.length); end.writeUInt32BE(crc(body)); return Buffer.concat([len, body, end]); };
export function png(px, w = 128, h = 64) {
    const row = 1 + Math.ceil(w / 8), img = Buffer.alloc(row * h), head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
    head.writeUInt32BE(w); head.writeUInt32BE(h, 4);
    px.forEach((v, i) => { const x = i % w; if (v) img[Math.floor(i / w) * row + 1 + (x >> 3)] |= 128 >> (x & 7); });
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(img, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
export const baseline = (name) => { const p = PNG.sync.read(read(`browser-test/screenshots/baseline/${name}.png`)); return Uint8Array.from({ length: 128 * 64 }, (_, i) => +(p.data[i * 4] > 100)); };

/* The colours of Move's lights, from the table in Schwung's constants. An LED is brighter than its entry says, so a
 * colour is shown at full value; the dim partners movy pairs with them are shown dim. */
const HEX = {}, constants = new URL('src/shared/constants.mjs', process.env.SCHWUNG ? `file://${process.env.SCHWUNG}/` : new URL('../schwung/', root));
for (const m of readFileSync(constants, 'utf8').matchAll(/(\d+)(?: :)? +#([0-9A-F]{6})/g)) HEX[m[1]] ??= m[2];
const DIM = new Set([6, 32, 69, 71, 73, 77, 81, 95, 97, 103, 109]);
export function led(i) {
    if (!i) return '#262626';
    if (i === 124) return '#4a4a4a';
    if (i === 118) return '#9a9a9a';
    if (!HEX[i]) throw new Error('no colour for light ' + i);
    const c = [0, 2, 4].map((k) => parseInt(HEX[i].slice(k, k + 2), 16)), f = 255 / Math.max(1, ...c);
    return '#' + c.map((v) => Math.round(DIM.has(i) ? 38 + (v * f - 38) * 0.36 : v * f).toString(16).padStart(2, '0')).join('');
}

/** A module as the device reported it (docs/module-dump), on every track. */
export function dumped(id) {
    const m = JSON.parse(read('docs/module-dump/device-dump.json')).modules.find((x) => x.id === id), k = m.component_key, o = {};
    for (const [key, v] of Object.entries(m.params)) if (!key.startsWith('__')) o[`${k}:${key}`] = v;
    o[k + '_module'] = id; o[k + ':name'] ??= m.module_json?.name ?? id;
    return o;
}

/** Movy XD's own UI with the test suite's mock engine, and the hands to play it. Also gifs.mjs, which gives it the
 *  folder of the original Movy too: what only Movy XD has is missing there. One of them per process. */
export async function studio(app = root) {
    const has = (f) => existsSync(new URL('dist/esm/' + f, app)), { installEnv } = await import(new URL('browser-test/env.mjs', app)), { installMockEngine } = await import(new URL('browser-test/mock-engine.mjs', app));
    const env = installEnv(), engine = installMockEngine(), log = console.log;
    const fb = new Uint8Array(128 * 64), notes = {}, buttons = {};
    globalThis.fill_rect = (x, y, w, h, v) => { for (let b = Math.max(0, y | 0); b < Math.min(64, (y | 0) + (h | 0)); b++) for (let a = Math.max(0, x | 0); a < Math.min(128, (x | 0) + (w | 0)); a++) fb[b * 128 + a] = v ? 1 : 0; };
    globalThis.clear_screen = () => fb.fill(0);
    globalThis.setLED = (n, c) => { notes[n] = c; };
    globalThis.setButtonLED = (n, c) => { buttons[n] = c; };
    /* a pulsing light is shown at its bright end */
    globalThis.move_midi_internal_send = (m) => { if ((m[1] & 0xf0) === 0x90) notes[m[2]] = m[3]; };
    console.log = (...a) => { if (!String(a[0]).startsWith('[movy]')) log(...a); };

    const load = (f) => import(new URL('dist/esm/' + f, app)), own = async (f) => (has(f) ? load(f) : {});
    await load('app/globals.js');
    const { appState } = await load('app/state.js'), { resetSeqState } = await load('seq/state.js'), { resetSeqEngine } = await load('seq/engine.js');
    const { keyboardState } = await load('keyboard/state.js'), chords = await own('keyboard/chords.js'), types = await own('track/track-type.js'), { seqLedsInvalidate } = await load('seq/leds.js');
    const { clearHeldSet } = await load('seq/held.js'), build = await own('keyboard/build-chords.js'), line = await own('seq/line.js'), chosen = await own('seq/chosen-step.js');

    const looks = {}, screens = {};
    let now = 1e6; Date.now = () => now;
    const run = (n = 8) => { for (let i = 0; i < n; i++) { now += 5; globalThis.tick(); } };
    const midi = (...m) => globalThis.onMidiMessageInternal(m), press = (c) => midi(0xb0, c, 127), release = (c) => midi(0xb0, c, 0), tap = (c) => { press(c); release(c); run(2); };
    const keep = (name) => {
        seqLedsInvalidate(); run(12);
        looks[name] = { pads: Array.from({ length: 32 }, (_, p) => led(notes[68 + p])), steps: Array.from({ length: 16 }, (_, i) => led(notes[16 + i])),
            tracks: [43, 42, 41, 40].map((c) => led(buttons[c])), buttons: { ...buttons } };
        screens[name] = fb.slice();
    };
    const start = (params) => {
        engine.reset(); env.setParams(params); resetSeqState(); resetSeqEngine(); types.resetTrackTypes?.(); chords.resetChords?.(); clearHeldSet(0);
        globalThis.init(); appState.trackModels[0][2].reload(); run(40); resetKeys(); run(8);
    };
    const zero = () => new Array(16).fill(0);
    const resetKeys = () => Object.assign(keyboardState, { rootPc: 9, scale: 1, mode: 0, layout: 0, chordPads: zero(), chordRows: zero(), chordSource: zero(), voicing: zero() });
    const occ = (...steps) => { const b = new Uint8Array(32); steps.forEach((s) => { b[s >> 3] |= 0x80 >> (s & 7); }); return Buffer.from(b).toString('hex'); };
    const voices = (...p) => p.reduce((m, n) => m | 1n << BigInt(n), 0n).toString(16).padStart(32, '0');
    const st = (o) => { engine.status = { ...engine.status, ...o }; run(12); };
    const CC = { JOG: 14, CLICK: 3, BACK: 51, SESSION: 50, LOOP: 58, MUTE: 88, SHIFT: 49, KNOB: 71, REC: 86 }, hold = (i) => midi(0x90, 16 + i, 127), let_go = (i) => midi(0x80, 16 + i, 0);
    const none = { hlen: 0, hnotes: '', hvel: 0, hgate: 0, hprob: 100, hcond: '1:1', hinv: 0 };
    /* sixteen clips in four rows, T1 of the group playing clip 1 */
    const SESSION = '1f.1.-.1,0b.1.-.1,1d.0.-.0,16.2.-.2,03.0.-.0,01.0.-.0,07.1.-.1,01.0.-.0';

    /* modules in the places of the master chain, by the name of the place */
    const cfg = await load('chain/config.js'), macros = await own('macro/macros.js');
    const rack = (o) => cfg.MASTER_FX_SLOTS.forEach((slot, i) => { const name = o[slot.componentKey]; if (name) appState.masterFxModels[i] = { ...appState.masterFxModels[i], getModuleId: () => name, getModuleName: () => name }; });
    const knob = (key, target = 'synth') => ({ gi: 0, key, ioKey: key, target, value: 0, min: 0, max: 1, type: 'float', automatable: true });

    const reload = (t) => { appState.trackModels[t][2].reload(); run(40); };
    return { rack, macros, knob, env, build, line, chosen, reload, st, voices, CC, hold, let_go, none, SESSION, engine, run, midi, press, release, tap, keep, start, occ, keyboardState, chords, types,
        screens, looks, fb, notes, buttons, load, log, wait: (ms) => { now += ms; } };
}

export async function shoot() {
    const s = await studio();
    stage(s);
    return { screens: s.screens, looks: s.looks };
}

function stage(s) {
    const { rack, macros, knob, build, line, chosen, reload, st, voices, CC, hold, let_go, none, midi, press, release, tap, keep, run, start, occ, keyboardState, chords, types, engine, SESSION } = s;
    /* the picture on top: step 7 is held and knob 1 turned, on the first page of OB-Xd */
    start(dumped('obxd')); st({ len: 16, occ: occ(0, 3, 6, 10, 12) });
    tap(CC.CLICK); run(20); keep('synth');
    hold(6); st({ hlen: 1, hnotes: '57', hvel: 100, hgate: 24, hprob: 100, hcond: '1:1', hinv: 0 }); run(80);
    midi(0x90, 0, 127); run(4); for (let i = 0; i < 4; i++) { midi(0xb0, CC.KNOB, 5); run(6); } keep('lock');
    midi(0x90, 0, 0); let_go(6); run(20); st(none);
    /* the Step page: left of the first page, for a held step with a note */
    hold(6); st({ hlen: 1, hnotes: '57', hvel: 96, hgate: 24, hprob: 60, hcond: '2:4', hinv: 0 }); run(80); midi(0xb0, CC.JOG, 127); run(6); midi(0xb0, CC.JOG, 127); run(10); keep('step page');
    midi(0xb0, CC.JOG, 1); run(6); midi(0xb0, CC.JOG, 1); let_go(6); run(20); st(none);
    /* a held chord, an LFO offered on a resting knob, and a generator held halfway */
    hold(6); st({ hlen: 3, hnotes: '57.60.64', hvel: 100, hgate: 24, hprob: 100, hcond: '1:1', hinv: 0 }); run(80); keep('held chord'); let_go(6); run(20); st(none);
    midi(0x90, 0, 127); run(300); keep('assign'); midi(0x90, 0, 0); run(300);
    st({ len: 0, occ: occ(), play: 0 }); press(CC.SHIFT); hold(13); run(150); keep('hold to generate'); let_go(13); release(CC.SHIFT); run(20); st({ len: 16 });
    press(CC.REC); midi(0x90, 71, 100); run(4); st({ hlen: 1, hnotes: '57', hvel: 100, hgate: 24 }); keep('step rec'); midi(0x80, 71, 0); release(CC.REC); run(20); st(none);
    /* LFO and MIX, the last two slots of the chain */
    tap(CC.BACK); keep('chain'); for (let i = 0; i < 3; i++) { midi(0xb0, CC.JOG, 1); run(6); } keep('chain lfo'); midi(0xb0, CC.JOG, 1); run(6); keep('chain mix');

    /* what the pads are */
    start(dumped('obxd')); keep('keys');
    keyboardState.layout = 1; keep('piano'); keyboardState.mode = 1; keyboardState.layout = 0; keep('in key'); keyboardState.layout = 1; keep('inline');
    keyboardState.chordPads[0] = 1; [[57, 60, 64], [53, 57, 60], [48, 52, 55, 59], [55, 59, 62], [50, 53, 57, 60]].forEach((c, i) => chords.setChord(0, i, c)); midi(0x90, 92, 110); keep('chords'); midi(0x80, 92, 0); run(6);
    /* chords made with switches: 3rd, 5th and 7th are on, the chord on the root is held */
    start(dumped('obxd')); Object.assign(keyboardState, { mode: 1 }); keyboardState.chordPads[0] = 1; keyboardState.chordSource[0] = 2; build.setBuild(0, { on: 7 }); midi(0x90, 68, 110); keep('build'); midi(0x80, 68, 0); run(6);
    /* a MONO track: ACCENT, a tie and a roll on step 5, which was touched last */
    start(dumped('obxd')); types.setTrackType(0, 'mono'); line.seedLineForTest('0.57.100.24.0.1,2.60.100.24.0.1,4.64.127.24.0.3,7.57.100.24.0.1,10.62.100.24.0.1,12.55.100.24.0.1'); st({ len: 16, occ: occ(0, 2, 4, 7, 10, 12) }); chosen.chooseStep(4); keep('mono');
    start(dumped('8w8')); tap(42); reload(1); run(300); midi(0x90, 76, 100); midi(0x80, 76, 0); run(8); st({ len: 16, occ: occ(0, 4, 8, 12), vox: voices(36, 38, 40, 42, 43) }); keep('drums');
    start(dumped('dr32')); midi(0x90, 68, 100); midi(0x80, 68, 0); run(8); keep('drums 32');

    /* the step row */
    start(dumped('obxd')); st({ len: 32, lstart: 0, play: 1, step: 4, occ: occ(0, 3, 6, 7, 10, 14), legs: '6.10s', plk: occ(3, 12) }); keep('playing');
    st({ len: 48, lstart: 16, step: 36, legs: '', plk: '' }); tap(CC.LOOP); midi(0x90, 17, 127); midi(0x80, 17, 0); keep('loop'); tap(CC.LOOP);
    st({ play: 0, mute: '0010000010000000' }); press(CC.MUTE); hold(2); let_go(2); run(300); keep('mute map'); release(CC.MUTE); run(4);
    st({ mute: '0000000000000000', play: 1, sess: SESSION }); tap(CC.SESSION); run(300); keep('session');
    press(CC.LOOP); midi(0x90, 16, 127); midi(0x80, 16, 0); midi(0x90, 18, 127); midi(0x80, 18, 0); st({ song: '0:0,1,1,2' }); keep('scenes'); release(CC.LOOP); run(5); st({ song: '-' });
    press(CC.SHIFT); hold(3); let_go(3); release(CC.SHIFT); st({ mute: '0010000000000000' }); run(300); keep('mixer'); tap(CC.BACK);

    /* PUNCH: Repeat 1/16 is held, MFX 2 is off, two macros have knobs */
    start(dumped('obxd')); rack({ snd0: 'MVerb', snd1: 'TapeDelay', 'mfx:fx1': 'EQ', 'mfx:fx2': 'Drive' }); engine.params['mfx:fx1:bypassed'] = '0'; engine.params['mfx:fx2:bypassed'] = '1';
    macros.toggleMacroTarget(0, 0, knob('cutoff')); macros.toggleMacroTarget(1, 0, knob('resonance')); press(CC.SHIFT); hold(10); let_go(10); release(CC.SHIFT); run(300);
    midi(0x90, 94, 110); midi(0xa0, 94, 70); keep('punch'); midi(0x80, 94, 0); press(CC.SHIFT); hold(10); let_go(10); release(CC.SHIFT); macros.resetMacros(); run(20);

    /* an audio track: a drum loop of two bars, as a LOOP clip and cut into sixteen STEPS */
    start(dumped('obxd')); types.setTrackType(0, 'audio');
    engine.params['audpk_0_0'] = '32:' + Array.from({ length: 128 }, (_, i) => { const d = i % 16, h = [1, .35, .8, .5, 1, .3, .9, .6][i >> 4]; return Math.round(255 * Math.max(.05, h * Math.exp(-d / 5))).toString(16).padStart(2, '0'); }).join('');
    st({ sess: '01.0.-.0' + ',00.-.-.0'.repeat(15), len: 32, occ: occ(), play: 1, step: 5, pos: 130, acl: '0,0,0,0,0,0,60,20,0,32,-1,16,5', audp: 5 }); run(40); keep('audio loop');
    st({ len: 16, step: 6, occ: occ(0, 4, 7, 10, 12), acl: '0,0,0,2,0,0,60,20,0,32,4,16,5' }); run(40); keep('audio steps');
}

/* the whole Move with step 7 held and knob 1 turned */
export const HERO = (l, file, title) => ({ screen: file, title, held: ['step7', 'knob1'], leds: Object.fromEntries(l.tracks.map((c, i) => ['track' + (i + 1), c])), callouts: [{ n: 1, at: 'step7', dx: 21, dy: -22 }, { n: 2, at: 'knob1', dx: 27, dy: -22 }],
    pads: Object.fromEntries(l.pads.map((c, p) => [`${3 - (p >> 3)}_${p & 7}`, c])), steps: Object.fromEntries(l.steps.map((c, i) => [i + 1, c])) });
