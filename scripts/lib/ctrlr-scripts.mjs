/* Many panels put their messages together in Lua. This runs those scripts in
 * a closed box (ctrlr-scripts.lua) once for every position of a control, and
 * works out the pattern from the bytes that came out. */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walk } from './ctrlr-panel.mjs';
import { isSet } from './ctrlr-values.mjs';

const RUNNER = fileURLToPath(new URL('./ctrlr-scripts.lua', import.meta.url));

/* A Lua string that holds any bytes. */
const str = (s) => `"${Array.from(Buffer.from(String(s)), (b) => (b >= 32 && b < 127 && b !== 34 && b !== 92 ? String.fromCharCode(b) : `\\${String(b).padStart(3, '0')}`)).join('')}"`;
const lua = (v) => (Array.isArray(v) ? `{${v.map(lua).join(',')}}`
    : v && typeof v === 'object' ? `{${Object.entries(v).filter(([, x]) => x !== undefined && x !== null).map(([k, x]) => `[${str(k)}]=${lua(x)}`).join(',')}}`
    : typeof v === 'number' ? String(v) : str(v));

/* `calls`: [{ mod, kind: 'value'|'send', call, map }] with `mod` a panel node.
 * Answers one entry per call: { values } or { bytes, other } or { error },
 * each with `reads`, the other controls the script looked at. */
export function runScripts(panel, mods, calls, range) {
    if (!calls.length) return [];
    const short = (a) => Object.fromEntries(Object.entries(a).filter(([k, v]) => v.length < 4000 && !/^lua/.test(k)));
    const job = {
        prop: short(panel.attr),
        globals: (panel.attr.panelGlobalVariables ?? '').split(':').map((v) => parseInt(v, 10) || 0),
        code: [...walk(panel)].filter((n) => /^luaMethod$/i.test(n.tag) && n.attr.luaMethodName && n.attr.luaMethodCode)
            .map((n) => ({ name: n.attr.luaMethodName, code: n.attr.luaMethodCode })),
        start: ['luaPanelBeforeLoad', 'luaPanelLoaded'].map((k) => panel.attr[k]).filter(isSet),
        mods: mods.map((m) => {
            const r = range(m);
            return {
                name: m.attr.name ?? '', min: r.min, max: r.max, value: r.value, map: r.map, names: r.names,
                prop: short(m.attr), cprop: short(m.kids.find((k) => k.tag === 'component').attr),
            };
        }),
        calls: calls.map((c) => ({ mod: mods.indexOf(c.mod) + 1, kind: c.kind, call: c.call, map: c.map })),
    };
    const dir = mkdtempSync(join(tmpdir(), 'ctrlr-'));
    let text;
    try {
        const file = join(dir, 'job.lua');
        writeFileSync(file, `return ${lua(job)}`);
        text = execFileSync(process.env.LUA ?? 'lua', [RUNNER, file], { encoding: 'utf8', maxBuffer: 1 << 30, timeout: 600000 });
    } catch (e) {
        if (e.code === 'ENOENT') throw new Error('this panel needs Lua 5.4 for its scripts (brew install lua)');
        throw e;
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    const res = calls.map(() => ({ values: [], bytes: [], other: [], reads: '' }));
    for (const l of text.split('\n')) {
        if (!l) continue;
        const [i, , ch, r] = l.split('\t');
        const o = res[i - 1], rest = r.slice(1);
        if (r[0] === 'E') o.error ??= rest;
        else if (r[0] === 'R') o.reads = rest;
        else if (r[0] === 'V') o.values.push(Number(rest));
        else (ch === '1' ? o.bytes : o.other).push(unwrap([...(rest.match(/../g) ?? [])].map((h) => parseInt(h, 16))));
    }
    return res;
}

/* A status ends a SysEx. Some scripts send their CCs inside one: what arrives
 * is "Bn d d" for every pair (see `smuggled` in ctrlr-values.mjs). */
function unwrap(b) {
    const out = [];
    for (let i = 0; i < b.length;) {
        const end = b[i] === 0xf0 ? b.indexOf(0xf7, i) : -1;
        const at = end < 0 ? -1 : b.findIndex((v, k) => k > i && k < end && v >> 4 === 11);
        if (at < 0) { out.push(b[i++]); continue; }
        for (let k = at + 1; k + 1 < end; k += 2) out.push(b[at], b[k], b[k + 1]);
        i = end + 1;
    }
    return out;
}

/* The pattern behind recorded messages: { toks, wire } or an error text.
 * `other` is the first and the last position on MIDI channel 2. */
export function pattern(bytes, other) {
    const n = bytes[0].length;
    if (bytes.every((b) => !b.length)) return 'its script sends nothing for it';
    if (bytes.some((b) => b.length !== n) || other.some((b) => b.length !== n)) return 'its message changes its length';
    if (n > 48) return 'its message is longer than 48 bytes';
    const col = (k) => bytes.map((b) => b[k]);
    const toks = new Array(n).fill(null), vary = [];
    for (let k = 0; k < n; k++) {
        const c = col(k), d = other[0][k] - c[0];
        if (c.some((v) => v !== c[0])) { vary.push(k); continue; }
        const hi = c[0] >> 4;
        if (d === 1 && c[0] % 16 === 0) toks[k] = c[0] ? `${hi.toString(16).toUpperCase()}y` : 'yy';
        else if (d) return 'its message follows the channel in a way of its own';
        else toks[k] = c[0].toString(16).toUpperCase().padStart(2, '0');
    }
    if (!vary.length) return 'every position sends the same';
    if (vary.some((k) => col(k).some((v) => v > 127))) return 'its values are not valid MIDI';
    /* A checksum is a sum over the bytes before it, up to 15 of them. */
    for (const k of vary.length > 1 ? [...vary].reverse() : []) {
        const sum = (b, m) => b.slice(k - m, k).reduce((a, x) => a + x, 0);
        for (let m = Math.min(15, k - 1); m > 0 && !toks[k]; m--) {
            if (!vary.some((v) => v !== k && v >= k - m && v < k && !toks[v])) break;
            const h = m.toString(16).toUpperCase();
            if (bytes.every((b) => b[k] === (128 - (sum(b, m) % 128)) % 128)) toks[k] = `z${h}`;
            else if (bytes.every((b) => b[k] === (sum(b, m) & 127))) toks[k] = `w${h}`;
        }
    }
    const open = vary.filter((k) => !toks[k]);
    /* Columns that always hold the same value are one. */
    const kinds = [];
    for (const k of open) {
        const id = String(col(k));
        const have = kinds.find((o) => o.id === id);
        if (have) have.at.push(k);
        else kinds.push({ id, at: [k], v: col(k) });
    }
    const small = kinds.every((o) => o.v.every((v) => v < 16));
    const names = kinds.length === 1 ? ['xx'] : small && kinds.length === 2 ? ['ms', 'ls'] : small && kinds.length <= 4 ? ['r1', 'r2', 'r3', 'r4'].slice(-kinds.length)
        : kinds.length === 2 ? ['MS', 'LS'] : null;
    if (!names) return 'its value is spread over too many bytes';
    const bits = names[0] === 'MS' ? 7 : 4;
    kinds.forEach((o, i) => o.at.forEach((k) => { toks[k] = names[i]; }));
    const wire = bytes.map((_, p) => kinds.reduce((a, o) => a * 2 ** bits + o.v[p], 0));
    return { toks, wire };
}
