/* Draws the pictures of README.md into manual/images/, from the same screens
 * and lights as the manual. Needs Google Chrome (or CHROME=/path/to/it).
 *   npm run build:browser && node manual/readme.mjs */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { panel } from '../scripts/site/panel.mjs';
import { shoot, png, baseline, HERO } from './shots.mjs';

const OUT = fileURLToPath(new URL('images/', import.meta.url));
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const { screens, looks } = await shoot(), tmp = mkdtempSync(join(tmpdir(), 'readme-'));
mkdirSync(OUT, { recursive: true });

/* file name: screen of the manual */
const SCREENS = {
    pages: 'page_config_pad', step: 'step page', audio: 'audio loop', macros: 'macro_ranges', types: 'track_menu_type',
    sounds: 'sound_list', loop: 'note_view_chords', songs: 'scenes', mixer: 'mixer_p1', stems: 'stems_export',
    generators: 'ai_preview_var8', freeze: 'frozen_view', lfo: 'page_lfo', sets: 'versions_list',
};

/* a screen four times as large, with the dark glass around it */
const K = 4, EDGE = 12, W = 128 * K + 2 * EDGE, H = 64 * K + 2 * EDGE;
for (const [file, name] of Object.entries(SCREENS)) {
    const px = screens[name] ?? baseline(name), big = new Uint8Array(W * H);
    px.forEach((v, i) => {
        if (v) for (let y = 0; y < K; y++) { const at = (EDGE + (i >> 7) * K + y) * W + EDGE + (i & 127) * K; big.fill(1, at, at + K); }
    });
    writeFileSync(OUT + file + '.png', png(big, W, H));
}

/* the picture on top: Move with step 7 held and knob 1 turned */
const screen = join(tmp, 'lock.png');
writeFileSync(screen, png(screens.lock));
writeFileSync(join(tmp, 'page.html'), `<!DOCTYPE html><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@75..125,400..800&display=block"><style>
body{margin:0;font-family:Archivo,"Helvetica Neue",Arial,sans-serif;color:#161616}main{box-sizing:border-box;width:1000px;height:575px;background:#ff5b45;border-radius:14px;padding:40px 40px 0;overflow:hidden}
.t{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:28px}h1{margin:0;font-size:92px;line-height:.86;font-weight:800;font-stretch:125%;letter-spacing:-.035em}p{margin:0;font-size:21px;line-height:1.35;font-weight:500}
b.n{display:inline-grid;place-items:center;width:25px;height:25px;border-radius:50%;background:#161616;color:#fff;font-size:14px;margin-right:9px;vertical-align:2px}svg{display:block;width:100%;height:auto}</style>
<main><div class="t"><h1>Movy XD</h1><p><b class="n">1</b>Hold a step.<br><b class="n">2</b>Turn a knob. Only this step changes.</p></div>${panel(HERO(looks.lock, screen, 'Movy XD'))}</main>`);

/* Chrome writes the picture and then sometimes does not end by itself */
const shot = join(tmp, 'banner.png');
const chrome = spawn(CHROME, ['--headless=new', '--hide-scrollbars', '--no-first-run', '--user-data-dir=' + join(tmp, 'chrome'), '--default-background-color=00000000',
    '--force-device-scale-factor=2', '--window-size=1000,575', '--virtual-time-budget=8000', '--screenshot=' + shot, 'file://' + join(tmp, 'page.html')], { stdio: 'ignore' });
const size = () => (existsSync(shot) ? statSync(shot).size : 0);
for (let i = 0, was = 0; ; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const now = size();
    if (now && now === was) break;
    was = now;
    if (i > 80) { chrome.kill(); throw new Error('Chrome made no picture'); }
}
chrome.kill();
await new Promise((r) => (chrome.exitCode !== null || chrome.signalCode ? r() : chrome.once('exit', r)));
renameSync(shot, OUT + 'banner.png');
rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log('manual/images: banner and ' + Object.keys(SCREENS).length + ' screens');
process.exit(0);
