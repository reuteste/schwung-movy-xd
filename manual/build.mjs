// Writes manual/index.html from manual/page.html. Screens, lights and the picture of Move are drawn by Movy XD's own code (shots.mjs).
//   {{screen NAME | what it shows}}   {{pads NAME | caption}}   {{panel NAME | what it shows}}   {{steps NAME | what it shows}}   {{light NAME}}   {{gif NAME | what it shows}}   {{do ... }}   {{controls}}
// NAME of a gif is a file of images/new (gifs.mjs). All other names are pictures of shots.mjs or, for screens, a picture of the test suite (browser-test/screenshots/baseline).
// Inside the text **bold** is a control and `X` is a word on the screen. A line in {{do}} is: control it belongs to | what to press | what happens.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { panel } from '../scripts/site/panel.mjs'; import { shoot, png, baseline, led, HERO } from './shots.mjs';
const here = (f) => new URL(f, import.meta.url), { screens, looks } = await shoot(), tmp = mkdtempSync(join(tmpdir(), 'manual-')), used = new Set();
const esc = (t) => t.replace(/&(?!\w+;)/g, '&amp;').replace(/"/g, '&quot;'), plain = (t) => esc(t.replace(/[*`]/g, '')), rich = (t) => t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<samp>$1</samp>'), cut = (t) => t.split('|').map((x) => x.trim());
const look = (n) => { if (!looks[n]) throw new Error('no picture called ' + n); used.add(n); return looks[n]; };
const shot = (n) => { used.add(n); if (screens[n]) return screens[n]; if (!existsSync(here(`../browser-test/screenshots/baseline/${n}.png`))) throw new Error('no screen called ' + n); return baseline(n); };
const screen = (n, alt) => `<img class="oled" src="data:image/png;base64,${png(shot(n)).toString('base64')}" width="384" height="192" alt="${plain(alt)}">`;
/* an animation stays a file of its own; who wants no motion gets the still picture beside it */
const gif = (n, alt) => {
    const f = `images/new/${n}`; for (const x of ['.gif', '.png']) if (!existsSync(here(f + x))) throw new Error(`no ${f + x}: run node manual/gifs.mjs ${n}`);
    const head = readFileSync(here(f + '.gif')); used.add(n);
    return `<picture><source media="(prefers-reduced-motion: reduce)" srcset="${f}.png"><img class="gif" src="${f}.gif" width="${head.readUInt16LE(6)}" height="${head.readUInt16LE(8)}" loading="lazy" alt="${plain(alt)}"></picture>`;
};

/* what stands on the pads, rows from the top */
const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], rows = (f) => [3, 2, 1, 0].map((r) => Array.from({ length: 8 }, (_, c) => f(r, c)));
const MINOR = [9, 11, 0, 2, 4, 5, 7], inKey = (d) => NOTE[MINOR[d % 7]], WHITE = [0, 2, 4, 5, 7, 9, 11, 12], BLACK = [, 1, 3, , 6, 8, 10], clips = (n) => rows((r) => n(r)), none = (n) => Array(n).fill('');
const KIT = (r, c) => c < 4 ? '' + (r * 4 + c + 1) : '', RIGHT = ['1/4', '1/8', '1/16', '1/32'], TRIPLETS = ['1/4T', '1/8T', '1/16T', '1/32T'], MODES = ['LOOP', 'KEYS', 'SLICE', 'HITS'], CUTS = ['&divide;2', '&times;2', 'ALL', 'REV'];
const LABELS = {
    keys: rows((r, c) => NOTE[(57 + r * 5 + c - 3) % 12]), piano: rows((r, c) => r & 1 ? (BLACK[c] === undefined ? '' : NOTE[(9 + BLACK[c]) % 12]) : NOTE[(9 + WHITE[c]) % 12]),
    'in key': rows((r, c) => inKey(r * 3 + c)), inline: rows((r, c) => inKey(c)),
    chords: [['Am', 'F', 'CM7', 'G', 'Dm7', '', '', ''], ...rows((r, c) => inKey(r * 3 + c)).slice(1)],
    build: [['INV&minus;', 'INV+', 'OPEN', 'BASS', 'SET 1', 'SET 2', 'SET 3', 'SET 4'], ['3RD', '5TH', '7TH', '9TH', '11TH', '13TH', 'SUS2', 'SUS4'], ...rows((r, c) => ['Am7', 'B&oslash;7', 'CM7', 'Dm7', 'Em7', 'FM7', 'G7', 'Am7'][c]).slice(2)],
    mono: [['&minus;12', '&minus;1', '+1', '+12', '', '', 'TURN', 'DICE'], ['ACC', 'TIE', 'SHORT', 'ROLL', '', '', '&lt;', '&gt;'], ...rows((r, c) => r & 1 ? (BLACK[c] === undefined ? '' : NOTE[(9 + BLACK[c]) % 12]) : NOTE[(9 + WHITE[c]) % 12]).slice(2)],
    drums: rows(KIT), 'drums 32': rows((r, c) => '' + (r * 4 + (c & 3) + 1 + (c > 3 ? 16 : 0))),
    punch: [['1/4', '1/8', '1/16', '1/32', 'TRI', 'REV', 'SCAT', 'TAPE'], ['LOW', 'HIGH', 'BAND', 'G 1/8', 'G 1/16', 'BITS', 'RATE', '&minus;BASS'], ['SEND 1', 'SEND 2', 'SEND 3', 'MFX 1', 'MFX 2', 'MFX 3', 'MFX 4', 'DRY'], rows((r, c) => 'M' + (c + 1))[3]],
    session: rows((r, c) => '' + (c + 1)), mixer: rows((r, c) => 'T' + (c + 1)),
    'audio loop': rows((r, c) => c < 4 ? KIT(r, c) : r === 3 ? MODES[c - 4] : r === 2 ? CUTS[c - 4] : '&#8539; ' + (r ? c - 3 : c + 1)),
    'audio steps': rows((r, c) => c < 4 ? KIT(r, c) : [TRIPLETS, RIGHT, CUTS, MODES][r][c - 4]),
};
const SIDE = { session: ['Track 1', 'Track 2', 'Track 3', 'Track 4'], mixer: ['Slot 1', 'Slot 2', 'Slot 3', 'Slot 4'], chords: ['Chords', 'Keys', 'Keys', 'Keys'] };
const { C_TIE, C_SLIDE, C_LOCK } = await import('../dist/esm/seq/colors.js'), LIGHTS = { tie: C_TIE, slide: C_SLIDE, lock: C_LOCK };
const dark = (c) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); return r * .3 + g * .59 + b * .11 < 120; };
function pads(n, caption) {
    const l = look(n).pads, t = LABELS[n], side = SIDE[n]; if (!t) throw new Error('no words for the pads of ' + n);
    return `<figure class="pads${side ? ' side' : ''}"><div role="img" aria-label="${plain(caption)}">${t.map((row, r) => row.map((x, c) => { const k = l[(3 - r) * 8 + c]; return `<i style="background:${k};color:${dark(k) ? '#fff' : '#111'}">${x}</i>`; }).join('') + (side ? `<em>${side[r]}</em>` : '')).join('')}</div><figcaption>${rich(caption)}</figcaption></figure>`;
}
function move(n, alt) {
    const file = join(tmp, 'screen.png'); writeFileSync(file, png(shot(n)));
    return panel(HERO(look(n), file, alt)).replace(/ width="920" height="\d+"/, '').replace('<svg ', '<svg class="move" ');
}
const steps = (n, alt) => `<div class="steps" role="img" aria-label="${plain(alt || 'The sixteen step lights')}">${look(n).steps.map((c, i) => `<i style="background:${c};color:${dark(c) ? '#fff' : '#111'}">${i + 1}</i>`).join('')}</div>`;

/* every line of the chapters stands once more in the list of all controls */
const all = []; let chapter = null;
function table(body) {
    const l = body.trim().split('\n').map(cut).map(([g, press, does]) => { if (!does) throw new Error('three parts, please: ' + press); all.push({ g, press: rich(press), does: rich(does), chapter }); return `<tr><td>${rich(press)}</td><td>${rich(does)}</td></tr>`; });
    return `<table class="do"><thead><tr><th>Press</th><th>What happens</th></tr></thead><tbody>${l.join('')}</tbody></table>`;
}
const ORDER = ['Steps', 'Pads', 'Knobs', 'Volume knob', 'Jog wheel', 'Track buttons', 'Note/Session', 'Back', 'Play', 'Rec', 'Capture', 'Sample', 'Loop', 'Mute', 'Delete', 'Copy', 'Undo', '+ and −', 'Arrows', 'Shift', 'Power button'];
function controls() {
    for (const x of all) if (!ORDER.includes(x.g)) throw new Error('no control called ' + x.g);
    return ORDER.map((g) => { const l = all.filter((x) => x.g === g); return l.length ? `<section class="ctl"><h3>${g}</h3><dl>${l.map((x) => `<div><dt>${x.press}</dt><dd>${x.does} <a href="#${x.chapter.id}">${x.chapter.name}</a></dd></div>`).join('')}</dl></section>` : ''; }).join('');
}
const make = (_, kind, rest) => {
    if (kind === 'do') return table(rest); if (kind === 'controls') return controls();
    const [n, t = ''] = cut(rest); if (kind === 'screen') return screen(n, t); if (kind === 'pads') return pads(n, t); if (kind === 'panel') return move(n, t); if (kind === 'steps') return steps(n, t); if (kind === 'gif') return gif(n, t); if (kind === 'light') return `<i style="background:${led(LIGHTS[n])}"></i>`;
    throw new Error('what is ' + kind);
};
if (import.meta.url === `file://${encodeURI(process.argv[1])}`) {
    const version = JSON.parse(readFileSync(here('../module.json'))).version, parts = readFileSync(here('page.html'), 'utf8').replaceAll('{{version}}', version).split(/(?=<section id=)/);
    const out = parts.map((p) => { const h = p.match(/^<section id="([\w-]+)"[\s\S]*?<h2>(.*?)<\/h2>/); if (h) chapter = { id: h[1], name: h[2] }; const [head, body] = p.startsWith('<section') ? ['', p] : [p, '']; const f = (t) => t.replace(/\{\{(\w+)([\s\S]*?)\}\}/g, make); return f(head) + rich(f(body)); }).join('');
    for (const [, id] of out.matchAll(/href="#([\w-]+)"/g)) if (!out.includes(`id="${id}"`)) throw new Error('no place called #' + id);
    writeFileSync(here('index.html'), out); console.log(`manual/index.html: ${Math.round(out.length / 1024)} KB, ${used.size} pictures, ${all.length} controls`);
}
rmSync(tmp, { recursive: true, force: true });
