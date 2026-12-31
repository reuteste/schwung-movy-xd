/* A Ctrlr panel → a gear file (engine/crates/gear/src/device.rs) and the list
 * of what could not come along. Every position of every control is compared
 * with what Ctrlr sends before it is written down. */

import { walk } from './ctrlr-panel.mjs';
import { pattern, runScripts } from './ctrlr-scripts.mjs';
import { isSet, message, positions, rangeOf, Unknown } from './ctrlr-values.mjs';

const kid = (n, tag) => n.kids.find((k) => k.tag === tag);
const clean = (s) => (s ?? '').replace(/<[^>]*>/g, ' ').replace(/[_\s]+/g, ' ').replace(/^[\s\-:.|*]+|[\s\-:.|*]+$/g, '').trim();
/* "modulator-12", "Slider 3", "": names nobody gave. */
const unnamed = (s) => /^((ui)?(modulator|slider|knob|button|combo|toggle|group|image|fixed|component|label|tabs?|copy|new)[\s-]*)*\d*$/i.test(clean(s));

export function convert(root, opts = {}) {
    const panel = [...walk(root)].find((n) => n.tag === 'panel') ?? root;
    const mods = [...walk(panel)].filter((n) => n.tag === 'modulator' && kid(n, 'component'));
    const globals = (panel.attr.panelGlobalVariables ?? '').split(':').map((v) => parseInt(v, 10));
    const places = layout(mods);
    const left = [], found = [], used = new Set(), sent = new Set(), calls = [];
    const attempt = (c, f) => {
        try { f(); } catch (e) {
            if (!(e instanceof Unknown)) throw e;
            left.push({ name: c.name, reason: e.message });
            c.out = true;
        }
    };
    const all = [];
    for (const m of mods) {
        const midi = kid(m, 'midi'), comp = kid(m, 'component');
        const changed = isSet(m.attr.luaModulatorValueChange) && m.attr.luaModulatorValueChange;
        const kind = midi ? Math.trunc(parseFloat(midi.attr.midiMessageType ?? '9')) : 9;
        /* An empty SysEx sends nothing: the script does, as with "None". */
        const none = kind === 9 || (kind === 5 && changed && !(midi.attr.midiMessageSysExFormula ?? '').trim());
        if (none && !changed) continue; // a picture, a text, a group
        const label = clean(comp.attr.componentVisibleName);
        const c = { mod: m, comp, name: [label, clean(m.attr.name)].find((s) => !unnamed(s)) ?? clean(m.attr.name) };
        all.push(c);
        attempt(c, () => {
            const worked = isSet(m.attr.luaModulatorGetValueForMIDI) && m.attr.luaModulatorGetValueForMIDI;
            c.pos = positions(m, comp, none);
            if (none) {
                if (c.pos.list.length > 1024) throw new Unknown('its range is too long for a script');
                calls.push({ kind: 'send', call: changed, mod: m, of: c });
                return;
            }
            if (/\bsetGlobal\b/.test(m.attr.modulatorValueExpression ?? '')) throw new Unknown('it shares one byte with other controls');
            c.msg = message(midi, globals);
            c.own = midi.attr.midiMessageChannelOverride === '1';
            c.script = !!changed;
            if (worked) calls.push({ kind: 'value', call: worked, mod: m, of: c, map: c.pos.list.map((p) => p.value) });
        });
    }
    const looks = new Map();
    runScripts(panel, mods, calls, (m) => rangeOf(m, kid(m, 'component'))).forEach((r, i) => {
        const c = calls[i].of;
        attempt(c, () => {
            if (r.error) throw new Unknown(`its script needs more than there is here (${r.error})`);
            if (r.reads) r.reads.split(', ').forEach((n) => looks.set(n, (looks.get(n) ?? 0) + 1));
            if (calls[i].kind === 'value') { r.values.forEach((v, k) => { c.pos.list[k].value = v; }); return; }
            const p = pattern(r.bytes, r.other);
            if (typeof p === 'string') throw new Unknown(p);
            if (p.wire.some((w, k) => String(build(p.toks, w)) !== String(r.bytes[k]))) throw new Unknown('its message has no plain pattern');
            c.msg = { toks: p.toks, wire: p.wire };
        });
    });
    /* One channel is the device's. Panels with several parts use more. */
    const tally = new Map();
    const ours = all.filter((c) => !c.out && c.msg.channel && c.msg.toks.some((t) => /y$/.test(t)));
    for (const c of ours) tally.set(c.msg.channel, (tally.get(c.msg.channel) ?? 0) + 1);
    const main = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0];
    for (const c of ours) {
        const { channel, toks } = c.msg;
        if (channel === main || !(c.own || tally.size > 2)) continue;
        c.fixed = toks.map((t) => (t === 'yy' ? '0y' : t)).map((t) => (/^.y$/.test(t) ? t[0] + (channel - 1).toString(16).toUpperCase() : t));
    }
    for (const c of all) {
        if (!c.out) attempt(c, () => {
            const param = control(c.pos, c.msg);
            param.toks = c.fixed ?? param.toks;
            const twin = JSON.stringify([param.toks, param.wire]);
            if (sent.has(twin)) throw new Unknown('it sends the same as another control');
            sent.add(twin);
            c.msg.globals?.forEach((g) => used.add(g));
            found.push({ ...c, ...param, ...places.of(c.mod) });
        });
    }
    const total = all.length;
    const notes = [];
    for (const g of [...used].sort()) notes.push(`variable k${g.toString(16)} is fixed at ${Math.max(0, globals[g] ?? -1)}, the panel's start value`);
    const cut = found.filter((p) => p.cut);
    for (const p of cut) notes.push(`${p.name}: ${p.cut}`);
    const scripts = found.filter((p) => p.script).length;
    if (scripts) notes.push(`${scripts} controls also run a script in the panel, which is not carried over`);
    for (const [n, k] of [...looks].sort((a, b) => b[1] - a[1]).slice(0, 5)) notes.push(`${k} controls depend on "${n}", taken as the panel starts`);
    const title = opts.name ?? (clean(panel.attr.name) || 'Device');
    const gear = { name: title, from: `Ctrlr panel "${clean(panel.attr.name)}"${panel.attr.panelAuthorName ? ` by ${clean(panel.attr.panelAuthorName)}` : ''}` };
    gear.channel = 1;
    if (opts.plays) gear.plays = opts.plays;
    gear.pages = pages(found, places);
    const plain = lighter(gear);
    if (plain) notes.push(`${plain} long lists of names became plain numbers, the file was too large`);
    return { gear, left, notes, total, done: found.length };
}

// --- size ------------------------------------------------------------------

/* What the reader (device.rs) has room for, with some to spare. */
const ROOM = 60000, MOST = 1000;
const weight = (c) => 95 + 2 * c.name.length + (c.options ? JSON.stringify(c.options).length : 0);
const heavy = (list) => list.reduce((a, p) => a + p.params.length, 0) > MOST || list.reduce((a, p) => a + p.params.reduce((b, c) => b + weight(c), 0), 0) > ROOM;

/* Names of waves and patterns take the most room: the longest go first. */
function lighter(gear) {
    const long = gear.pages.flatMap((p) => p.params).filter((c) => c.options?.length > 24).sort((a, b) => weight(a) - weight(b));
    let n = 0;
    while (long.length && heavy(gear.pages)) {
        const c = long.pop();
        c.max = c.options.length - 1;
        delete c.options;
        n++;
    }
    return n;
}

/* A device that is still too large becomes several files, whole pages each:
 * one per track, on the same channel. */
export function parts(gear) {
    const out = [[]];
    for (const p of gear.pages) {
        const last = out[out.length - 1];
        if (last.length && heavy([...last, p])) out.push([p]);
        else last.push(p);
    }
    return out.map((list, i) => ({ ...gear, name: out.length > 1 ? `${gear.name} ${i + 1}` : gear.name, pages: list }));
}

// --- one control ---------------------------------------------------------

const LIMITS = [['xx', 127], ['MS', 16383], ['LS', 127], ['r1', 65535], ['r2', 4095], ['r3', 255], ['ms', 255]];
const limitOf = (toks) => LIMITS.find(([t]) => toks.includes(t))?.[1] ?? 15;

/* What a written control was made from, for checks against the engine. */
export const source = new WeakMap();

/* The engine's side (message.rs), to prove each value before it is written. */
export function build(toks, v) {
    const b = [];
    toks.forEach((t, at) => {
        const n = parseInt(t[1], 16);
        const sum = () => b.slice(at - n, at).reduce((a, x) => a + x, 0);
        b.push(t === 'xx' || t === 'LS' ? v & 127 : t === 'MS' ? (v >> 7) & 127 : t === 'ms' ? (v >> 4) & 15 : t === 'ls' ? v & 15
            : t === 'yy' ? 0 : /^[0-9A-E]y$/.test(t) ? parseInt(t[0], 16) << 4
            : /^r/.test(t) ? (v >> (4 * (4 - n))) & 15 : /^z/.test(t) ? (128 - (sum() % 128)) % 128 : /^w/.test(t) ? sum() & 127
            : parseInt(t, 16));
    });
    return b;
}

/* One or more complete messages, as message.rs wants them. */
function whole(toks) {
    const status = (t) => /^[89A-F][0-9A-Fy]$/.test(t);
    for (let i = 0; i < toks.length;) {
        const n = toks[i] === 'F0' ? toks.indexOf('F7', i) - i : /^[CD]/.test(toks[i]) ? 1 : 2;
        const data = toks.slice(i + 1, i + n + (toks[i] === 'F0' ? 0 : 1));
        if (!status(toks[i]) || n < 1 || i + n >= toks.length || data.some(status)) return false;
        i += n + 1;
    }
    return true;
}

function control({ names, list }, msg) {
    const { toks } = msg, limit = limitOf(toks), sysex = toks[0] === 'F0';
    const wires = msg.wire ?? list.map((p) => {
        /* Ctrlr cuts a CC's value down to what fits. Those positions go. */
        if (!sysex && (p.value < 0 || p.value > limit)) return null;
        const wire = p.value & limit;
        const want = msg.bytes(p.value);
        const valid = want.every((b, i) => b >= 0 && (b < 128 || toks[i] === 'F0' || toks[i] === 'F7' || toks[i] === 'By'));
        return valid && String(build(toks, wire)) === String(want) ? wire : null;
    });
    /* The longest stretch that is valid MIDI: a range may run one too far. */
    let best = [0, 0];
    for (let a = 0, i = 0; i <= wires.length; i++) {
        if (i < wires.length && wires[i] !== null) continue;
        if (i - a > best[1] - best[0]) best = [a, i];
        a = i + 1;
    }
    const kept = list.slice(...best), wire = wires.slice(...best);
    if (!whole(toks)) throw new Unknown('its values are not valid MIDI');
    if (new Set(wire).size < 2) throw new Unknown(kept.length < 2 ? 'its values are not valid MIDI' : 'every position sends the same');
    const p = { toks, wire };
    if (kept.length < list.length) p.cut = `only ${kept[0].name} to ${kept[kept.length - 1].name}, the rest is not valid MIDI`;
    const first = Number(kept[0].name);
    const counts = kept.every((k, i) => /^[+-]?\d+$/.test(k.name) && Number(k.name) === first + i);
    if (names && !counts && kept.length <= 128) {
        /* "ON=127, OFF=0" turns the wrong way: low values first. */
        const by = kept.map((k, i) => [k.name || '-', wire[i]]).sort((a, b) => a[1] - b[1]);
        p.options = by.map((b) => b[0]);
        by.forEach((b, i) => { wire[i] = b[1]; });
        p.min = 0;
    } else {
        p.min = counts ? first : 0;
        p.max = p.min + kept.length - 1;
    }
    const add = wire[0] - p.min;
    if (wire.every((w, i) => w === p.min + i + add)) {
        if (add) p.add = add;
    } else if (wire.length > 1024) {
        throw new Unknown('its range is too long for a list of values');
    } else {
        p.send = wire;
    }
    return p;
}

/* The short forms of a gear file. */
function short(toks) {
    const t = toks.join(' '), n = (h) => parseInt(h, 16);
    let m;
    if ((m = /^By (..) xx$/.exec(t))) return { cc: n(m[1]) };
    if ((m = /^By (..) MS By (..) LS$/.exec(t))) return { cc: [n(m[1]), n(m[2])] };
    if ((m = /^By 63 (..) By 62 (..) By 06 (MS By 26 LS|xx|LS)$/.exec(t)) && !/[A-Zxy]/.test((m[1] + m[2]).replace(/[A-F]/g, ''))) {
        return { nrpn: n(m[1]) * 128 + n(m[2]), ...(m[3].length === 2 ? { bytes: 1 } : {}) };
    }
    if (toks[0] !== 'F0') return { midi: t };
    /* These makers put the channel into this digit; panels often hold a 1. */
    return { syx: t.replace(/^F0 (42 3|42 4|43 1)[0-9A-F](?= )/, 'F0 $1y') };
}

// --- where it sits -------------------------------------------------------

function layout(mods) {
    const byName = new Map(mods.map((m) => [m.attr.name, m]));
    const at = (m) => (kid(m, 'component').attr.componentRectangle ?? '').split(' ').map(Number).concat(0, 0, 0, 0).slice(0, 4);
    const type = (m) => kid(m, 'component').attr.uiType;
    const direct = (m) => {
        const a = kid(m, 'component').attr;
        const g = isSet(a.componentGroupName) && byName.get(a.componentGroupName);
        if (g && g !== m && type(g) === 'uiGroup') return { box: g, id: g.attr.name, tab: 0 };
        const t = isSet(a.componentTabName) && byName.get(a.componentTabName);
        const tab = parseInt(a.componentTabId, 10);
        if (t && t !== m && type(t) === 'uiTabs' && tab >= 0) return { box: t, id: `${t.attr.name}/${tab}`, tab };
        return null;
    };
    const groups = mods.filter((m) => type(m) === 'uiGroup').map((m) => ({ m, r: at(m), id: direct(m)?.id }));
    /* Many panels only draw a group around controls that do not know it. */
    const around = (m) => {
        const [x, y, w, h] = at(m), id = direct(m)?.id;
        const cx = x + w / 2, cy = y + h / 2;
        const g = groups.filter((g) => g.m !== m && g.id === id && titled(g.m) && cx > g.r[0] && cx < g.r[0] + g.r[2] && cy > g.r[1] && cy < g.r[1] + g.r[3]
            && g.r[2] * g.r[3] > w * h).sort((a, b) => a.r[2] * a.r[3] - b.r[2] * b.r[3])[0]?.m;
        return g ? { box: g, id: g.attr.name, tab: 0 } : null;
    };
    const titled = (g) => { const a = kid(g, 'component').attr; return [a.uiGroupText, a.componentVisibleName, g.attr.name].map(clean).find((s) => !unnamed(s)) ?? ''; };
    const title = (c) => (type(c.box) === 'uiTabs'
        ? clean(kid(c.box, 'component').kids.find((k) => k.attr.uiTabsTabIndex === String(c.tab))?.attr.uiTabsTabName)
        : titled(c.box));
    const labels = mods.filter((m) => type(m) === 'uiLabel').map((m) => ({
        text: clean(kid(m, 'component').attr.uiLabelText), r: at(m), id: direct(m)?.id,
    })).filter((l) => l.text && l.text.length < 24 && !unnamed(l.text));

    return {
        of(m) {
            const boxes = [], key = [], r = at(m);
            const spot = (x, size) => [Math.round((x[1] + x[3] / 2) / size), x[0]];
            let here = m;
            for (let i = 0; i < 12; i++) {
                const c = (here === m ? around(here) : null) ?? direct(here);
                key.unshift(...(here === m ? spot(r, 40) : [Math.round(at(here)[1] / 60), at(here)[0]]));
                if (!c) break;
                key.unshift(c.tab);
                boxes.unshift({ id: c.id, title: title(c) });
                here = c.box;
            }
            return { boxes: boxes.filter((b) => b.title && !unnamed(b.title)), key };
        },
        /* The text printed next to a control, for those without a name. */
        text(m) {
            const [x, y, w, h] = at(m), id = direct(m)?.id;
            const gap = (l) => Math.max(0, l.r[0] - x - w, x - l.r[0] - l.r[2]) + Math.max(0, l.r[1] - y - h, y - l.r[1] - l.r[3])
                + Math.abs(l.r[0] + l.r[2] / 2 - x - w / 2) / 8;
            return labels.filter((l) => l.id === id && gap(l) < 24).sort((a, b) => gap(a) - gap(b))[0]?.text;
        },
    };
}

// --- pages ---------------------------------------------------------------

const order = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0); return 0; };
const words = (s) => clean(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-zA-Z]{2})(\d)/g, '$1 $2').replace(/(\d)([A-Z][a-z])/g, '$1 $2');

function pages(found, places) {
    /* Controls in no box: "FLT_CUTOFF" and its siblings make a page. */
    const prefix = (p) => /^([A-Za-z]+ ?\d*)[_\- .]+\S/.exec(p.mod.attr.name ?? '')?.[1].trim();
    const count = new Map();
    for (const p of found) if (!p.boxes.length) count.set(prefix(p), (count.get(prefix(p)) ?? 0) + 1);
    const all = new Map();
    for (const p of [...found].sort((a, b) => order(a.key, b.key))) {
        const pre = !p.boxes.length && prefix(p);
        if (pre && !unnamed(pre) && count.get(pre) > 1) p.boxes = [{ id: `:${pre}`, title: words(pre) }];
        const id = p.boxes.map((b) => b.id).join('\n');
        if (!all.has(id)) all.set(id, { boxes: p.boxes, list: [] });
        all.get(id).list.push(p);
    }
    const list = [...all.values()];
    /* The innermost title; as many outer ones as it takes to tell two apart. */
    const title = (g, n) => g.boxes.slice(-n).map((b) => b.title).filter((t, i, a) => t !== a[i - 1]).join(' ') || 'Main';
    for (const g of list) g.name = title(g, 1);
    for (let n = 2; n < 5; n++) {
        const same = (g) => list.some((o) => o !== g && o.name === g.name);
        list.filter(same).forEach((g) => { g.next = title(g, n); });
        for (const g of list) { g.name = g.next ?? g.name; g.next = undefined; }
    }
    const taken = new Map();
    return list.map((g) => {
        const nth = (taken.get(g.name) ?? 0) + 1;
        taken.set(g.name, nth);
        return { name: nth > 1 ? `${g.name} ${nth}` : g.name, params: labelled(g, places) };
    });
}

function labelled(g, places) {
    const page = g.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const last = clean(g.boxes[g.boxes.length - 1]?.title).toLowerCase().replace(/[^a-z0-9]/g, '');
    /* "osc1Shape" on the page "Oscillator 1" is "Shape". */
    const bare = (s) => {
        const w = words(s).split(' ');
        while (w.length > 1) {
            const head = w[0].toLowerCase(), no = /^\d+$/.test(w[1]) && w.length > 2 ? w[1] : '';
            const stem = head.replace(/\d+$/, ''), digit = no || head.slice(stem.length);
            const known = [page, last].some((p) => p && stem.length > 1 && p.startsWith(stem) && (!digit || p.endsWith(digit)));
            if (!known) break;
            w.splice(0, no ? 2 : 1);
        }
        return w.join(' ');
    };
    const names = g.list.map((p) => {
        const own = clean(p.comp.attr.componentVisibleName);
        const mine = unnamed(own) ? (unnamed(p.mod.attr.name) ? places.text(p.mod) : p.mod.attr.name) : own;
        return bare(mine ?? 'Control');
    });
    const twice = (n) => names.filter((o) => o.toLowerCase() === n.toLowerCase()).length > 1;
    g.list.forEach((p, i) => {
        const alt = bare(p.mod.attr.name ?? '');
        if (twice(names[i]) && !unnamed(alt)) p.alt = alt;
    });
    g.list.forEach((p, i) => { names[i] = p.alt ?? names[i]; });
    const seen = new Map();
    return g.list.map((p, i) => {
        const n = (seen.get(names[i].toLowerCase()) ?? 0) + 1;
        seen.set(names[i].toLowerCase(), n);
        const out = { name: twice(names[i]) ? `${names[i]} ${n}` : names[i] };
        if (p.options) out.options = p.options;
        else { if (p.min) out.min = p.min; if (p.max !== 127) out.max = p.max; }
        Object.assign(out, short(p.toks));
        if (p.add) out.add = p.add;
        if (p.send) out.send = p.send;
        source.set(out, p);
        return out;
    });
}

// --- text ----------------------------------------------------------------

/* One control per line: these files are meant to be read and changed. */
export function write(gear) {
    const line = (o) => JSON.stringify(o, null, 1).replace(/\n\s*/g, ' ').replace(/([[{]) | ([\]}])/g, '$1$2');
    const { pages: list, ...head } = gear;
    const page = (p) => `    { "name": ${JSON.stringify(p.name)}, "params": [\n${p.params.map((c) => `      ${line(c)}`).join(',\n')}\n    ] }`;
    return `{\n${Object.entries(head).map(([k, v]) => `  "${k}": ${JSON.stringify(v)}`).join(',\n')},\n  "pages": [\n${list.map(page).join(',\n')}\n  ]\n}\n`;
}

export function report({ gear, left, notes, total, done }) {
    const why = new Map();
    for (const l of left) why.set(l.reason, [...(why.get(l.reason) ?? []), l.name]);
    const some = (a) => (a.length > 6 ? `${a.slice(0, 6).join(', ')} and ${a.length - 6} more` : a.join(', '));
    return [`${gear.name}: ${done} of ${total} controls, ${gear.pages.length} pages`,
        ...[...why].sort((a, b) => b[1].length - a[1].length).map(([r, n]) => `  left out ${n.length}, ${r}: ${some(n)}`),
        ...notes.map((n) => `  note: ${n}`)].join('\n');
}
