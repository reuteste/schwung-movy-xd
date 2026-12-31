/* What a Ctrlr control sends for each of its positions, byte for byte as
 * Ctrlr does it (CtrlrModulatorProcessor, CtrlrMidiMessage and
 * CtrlrSysexProcessor in its public source). Anything a panel works out in a
 * script of its own cannot be known here: it is an `Unknown`, with the reason. */

export class Unknown extends Error {}

const num = (s, or = 0) => { const n = parseFloat(s); return Number.isFinite(n) ? n : or; };
export const isSet = (s) => !!s && !['', '-- None'].includes(s.trim());

// --- value formulas ------------------------------------------------------

const pick = (test) => (a, b, yes, no) => (test(a, b) ? yes : no);
const FUNCS = {
    abs: Math.abs, ceil: Math.ceil, floor: Math.floor, sin: Math.sin, cos: Math.cos, tan: Math.tan,
    fmod: (a, b) => a % b, pow: Math.pow, max: Math.max, min: Math.min,
    gte: pick((a, b) => a >= b), gt: pick((a, b) => a > b), lte: pick((a, b) => a <= b),
    lt: pick((a, b) => a < b), eq: pick((a, b) => a === b),
    setBit: (v, bit, on) => (on ? (v | (1 << bit)) : (v & ~(1 << bit))) >>> 0,
    clearBit: (v, bit) => (v & ~(1 << bit)) >>> 0,
    isBitSet: (v, bit) => (v >>> bit) & 1,
    getBitRangeAsInt: (v, from, n) => Math.floor(v / 2 ** from) % 2 ** n,
};

/* "lt (modulatorValue, 0, 8, modulatorValue)" → a function of the names in it. */
export function formula(text) {
    const toks = text.match(/\d+\.?\d*|\.\d+|[A-Za-z_][\w.]*|\S/g) ?? [];
    let i = 0;
    const bad = () => new Unknown(`its formula "${text.trim()}" cannot be read`);
    const atom = () => {
        const t = toks[i++];
        if (t === '-') { const a = atom(); return (n) => -a(n); }
        if (t === '+') return atom();
        if (t === '(') { const e = sum(); if (toks[i++] !== ')') throw bad(); return e; }
        if (t === undefined) throw bad();
        if (/^[\d.]/.test(t)) return () => parseFloat(t);
        if (toks[i] === '(') {
            const f = FUNCS[t];
            if (!f) throw new Unknown(`its value depends on other controls (${t})`);
            const args = [];
            do { i++; args.push(sum()); } while (toks[i] === ',');
            if (toks[i++] !== ')' || (f.length > 0 && args.length !== f.length)) throw bad();
            return (n) => f(...args.map((a) => a(n)));
        }
        return (n) => { if (!(t in n)) throw new Unknown(`its value depends on other controls (${t})`); return n[t]; };
    };
    const chain = (sub, ops) => () => {
        let a = sub();
        while (toks[i] in ops) { const op = ops[toks[i++]], l = a, r = sub(); a = (n) => op(l(n), r(n)); }
        return a;
    };
    const product = chain(atom, { '*': (a, b) => a * b, '/': (a, b) => a / b });
    const sum = chain(product, { '+': (a, b) => a + b, '-': (a, b) => a - b });
    const e = sum();
    if (i < toks.length && toks[i] !== ',') throw bad(); // JUCE stops at a comma
    return e;
}

// --- positions -----------------------------------------------------------

/* "Saw\nTri=5" → its lines. Without a number a line sends its place. */
function lines(content) {
    const t = (content ?? '').replace(/\r/g, '').trim();
    if (!t) return [];
    return t.split('\n').map((l, i) => {
        const [name, v, more] = l.split('=');
        if (more !== undefined) return { name: l, value: 0 };
        return { name: name.replace(/["']/g, '').trim(), value: v === undefined ? i : Math.trunc(num(v.replace(/["']/g, ''))) };
    }).filter((l) => !l.name.startsWith('__'));
}

/* Lowest and highest position of any control, for the panel's scripts. */
export function rangeOf(mod, comp) {
    const value = Math.trunc(num(mod.attr.modulatorValue));
    try {
        const { names, list } = positions(mod, comp, true);
        if (!names) return { min: list[0].value, max: list[list.length - 1].value, value };
        return { min: 0, max: list.length - 1, value, map: list.map((l) => l.value), names: list.map((l) => l.name) };
    } catch {
        return { min: Math.trunc(num(mod.attr.modulatorMin)), max: Math.trunc(num(mod.attr.modulatorMax, 127)), value };
    }
}

/* Every position of a control: what it is called and what goes into the
 * message. `names` is false for a plain number range. */
export function positions(mod, comp, raw = false) {
    const a = comp.attr, type = a.uiType;
    const list = type === 'uiCombo' ? lines(a.uiComboContent)
        : type === 'uiListBox' ? lines(a.uiListBoxContent)
        : /^uiFixed/.test(type) ? lines(a.uiFixedSliderContent)
        : type === 'uiButton' || type === 'uiHyperlink' ? lines(a.uiButtonContent)
        : type === 'uiImageButton' ? lines(a.uiImageButtonContent)
        : null;
    let pos, names = true;
    if (type === 'uiToggleButton' || (/Button$/.test(type) && !list?.length && a.uiButtonIsToggle === '1')) {
        pos = [{ name: 'OFF', value: num(a.uiButtonFalseValue, 0) }, { name: 'ON', value: num(a.uiButtonTrueValue, 1) }];
    } else if (list) {
        if (type === 'uiButton' && (list.length < 2 || new Set(list.map((l) => l.name)).size < 2)) {
            throw new Unknown('a push button, not a value');
        }
        if (!list.length) throw new Unknown('its list is filled by a script');
        if (list.length < 2) throw new Unknown('it has only one value');
        pos = list;
    } else if (/Slider$/.test(type)) {
        let lo = Math.trunc(num(mod.attr.modulatorMin, num(a.uiSliderMin)));
        let hi = Math.trunc(num(mod.attr.modulatorMax, num(a.uiSliderMax, 127)));
        if (lo > hi) [lo, hi] = [hi, lo];
        if (lo === hi) throw new Unknown('it has only one value');
        if (hi - lo > 65535) throw new Unknown('its range is not a MIDI range');
        const step = raw ? 1 : Math.max(1, Math.trunc(num(a.uiSliderInterval, 1)));
        names = step > 1;
        pos = [];
        for (let v = lo; v <= hi; v += step) pos.push({ name: String(v), value: v, index: v });
    } else {
        throw new Unknown('its look and its values come from a script');
    }
    const expr = (mod.attr.modulatorValueExpression ?? '').trim();
    const f = !raw && expr && expr !== 'modulatorValue' ? formula(expr) : null;
    const max = names ? pos.length - 1 : pos[pos.length - 1].value;
    return {
        names,
        list: pos.map((p, i) => ({
            name: p.name,
            /* A formula sees the place in the list, not the line's number. */
            value: Math.trunc(f ? f({
                modulatorValue: p.index ?? i, modulatorMappedValue: p.value, modulatorMax: max,
                modulatorMin: names ? 0 : pos[0].value, vstIndex: num(mod.attr.vstIndex),
            }) : p.value),
        })),
    };
}

// --- messages ------------------------------------------------------------

/* The message as the tokens of a gear file, plus `bytes(value)`: what Ctrlr
 * itself sends on MIDI channel 1. */
export function message(midi, globals) {
    const type = Math.trunc(num(midi.attr.midiMessageType, 9));
    const number = Math.trunc(num(midi.attr.midiMessageCtrlrNumber, 1));
    const channel = Math.min(16, Math.max(1, Math.trunc(num(midi.attr.midiMessageChannel, 1))));
    if (type === 0) {
        return { toks: ['By', hex(Math.min(number, 127)), 'xx'], bytes: (v) => [0xb0, Math.min(number, 127), top(v)], channel };
    }
    if (type === 5) return { channel, ...sysex(midi.attr.midiMessageSysExFormula ?? '', globals) };
    if (type === 6) return { channel, ...multi(midi.attr.midiMessageMultiList ?? '', number) };
    throw new Unknown({ 1: 'it sends aftertouch', 2: 'it sends channel pressure', 3: 'it plays a note', 4: 'it ends a note',
        7: 'it changes the program', 8: 'it bends the pitch' }[type] ?? 'it sends nothing itself, only a script does');
}

const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const top = (v) => Math.min(Math.max(v, 0), 127);

function multi(text, number) {
    const toks = [], parts = [];
    if (!text.trim()) throw new Unknown('its message is empty');
    for (const one of text.trim().split(':')) {
        const [kind, nFlag, vFlag, n, v] = one.split(',').map((s) => s.trim());
        if (kind !== 'CC' || v === undefined) throw new Unknown('its list of messages holds other kinds than CC');
        const flag = (f, x) => (f === 'MSB7bitValue' ? (x >> 7) & 127 : f === 'LSB7bitValue' ? x & 127 : x);
        const cc = flag(nFlag, num(n, -1) >= 0 ? num(n) : number);
        const over = num(v, -1);
        if (cc > 127) throw new Unknown('its CC number is above 127');
        const fixed = over === -2 ? top(flag(vFlag, number)) : over >= 0 ? top(flag(vFlag, over)) : null;
        toks.push('By', hex(cc), fixed !== null ? hex(fixed) : { MSB7bitValue: 'MS', LSB7bitValue: 'LS' }[vFlag] ?? 'xx');
        parts.push((x) => [0xb0, cc, fixed ?? top(flag(vFlag, Math.max(0, x)))]);
    }
    if (!toks.some((t) => /^(MS|LS|xx)$/.test(t))) throw new Unknown('its messages carry no value');
    return { toks, bytes: (v) => parts.flatMap((p) => p(v)) };
}

/* "F0 01 23 B1 63 00 62 02 06 MS 26 LS F7": a CC written as a SysEx, the way
 * some panels send an NRPN in one go. The status ends the SysEx, and what
 * arrives is a row of CCs that share it. */
function smuggled(toks, parts, at) {
    const data = toks.length - at - 2;
    if (!/^B/.test(toks[at]) || data < 2 || data % 2 || toks.slice(at + 1, -1).some((t) => /^([89A-F]|[wz]).$/.test(t))) {
        throw new Unknown('it sends several messages at once');
    }
    const out = [], fs = [];
    for (let i = at + 1; i < toks.length - 1; i += 2) {
        out.push('By', toks[i], toks[i + 1]);
        fs.push(() => 0xb0, parts[i], parts[i + 1]);
    }
    if (!out.some((t) => /^(xx|MS|LS|ms|ls)$/.test(t))) throw new Unknown('its message carries no value: a request or a command');
    return { toks: out, channel: parseInt(toks[at][1], 16) + 1, bytes: (v) => fs.map((f) => f(v, [])) };
}

function sysex(text, globals) {
    const words = text.trim().split(/[ :;]+/).filter(Boolean);
    if (!words.length) throw new Unknown('its message is empty');
    const toks = [], parts = [], used = new Set();
    words.forEach((w, at) => {
        const sum = (n, b) => b.slice(at - n, at).reduce((a, x) => a + x, 0);
        const add = (tok, f) => { toks.push(tok); parts.push(f); };
        const c = w[0], n = parseInt(w[1], 16);
        if (/^[0-9a-f]{1,2}$/i.test(w)) add(hex(parseInt(w, 16)), () => parseInt(w, 16));
        else if (w === 'xx') add('xx', (v) => v & 255);
        else if (w === 'yy') add('yy', () => 0);
        else if (/^[0-7]y$/.test(w)) add(w, () => parseInt(c, 16) << 4);
        else if (w === 'LS') add('LS', (v) => v & 127);
        else if (w === 'MS') add('MS', (v) => (v >> 7) & 255);
        else if (w === 'ls') add('ls', (v) => v & 15);
        else if (w === 'ms') add('ms', (v) => (v >> 4) & 15);
        else if (/^r[1-4]$/.test(w)) add(w, (v) => (v < 0 ? 255 : (v >> (4 * (4 - n))) & 15));
        else if (/^[kpno][0-9a-f]$/.test(w)) {
            used.add(n);
            const g = globals[n] ?? -1;
            /* A variable nobody has set leaves the text's own hex digits. */
            const b = g >= 0 ? g & 255 : parseInt(w.replace(/[^0-9a-f]/g, ''), 16);
            add(hex(b), () => b);
        } else if (/^z[0-9a-f]$/.test(w)) add(w, (v, b) => (128 - (sum(n, b) % 128)) % 128);
        else if (/^w[0-9a-f]$/.test(w)) add(w, (v, b) => sum(n, b) & 127);
        else if (/^[uv]/.test(w)) throw new Unknown('its message is put together by a script');
        else {
            /* Ctrlr reads the hex digits and drops the rest: "OC" is 0C. */
            const b = Math.min(parseInt(w.replace(/[^0-9a-f]/gi, '') || '0', 16), 255);
            add(hex(b), () => b);
        }
    });
    if (toks[0] !== 'F0' || toks[toks.length - 1] !== 'F7') throw new Unknown('its message is no complete SysEx');
    const inner = toks.findIndex((t, i) => i > 0 && /^[89A-F][0-9A-F]$/.test(t));
    if (inner < toks.length - 1) return smuggled(toks, parts, inner);
    if (!toks.some((t) => /^(xx|MS|LS|ms|ls|r[1-4])$/.test(t))) throw new Unknown('its message carries no value: a request or a command');
    if (toks.length > 48) throw new Unknown('its message is longer than 48 bytes');
    return {
        toks, globals: used,
        bytes: (v) => { const b = []; for (const p of parts) b.push(p(v, b)); return b; },
    };
}
