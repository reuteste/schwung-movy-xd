/* Reading a Ctrlr panel (https://ctrlr.org): `.panel` is XML, `.bpanelz` is a
 * zlib-packed JUCE ValueTree. Both come out as the same tree of
 * { tag, attr, kids }, every attribute a string. */

import { inflateSync } from 'node:zlib';

export function readPanel(buf) {
    const xml = buf[0] === 0x3c || (buf[0] === 0xef && buf[1] === 0xbb);
    return xml ? fromXml(buf.toString('utf8')) : fromValueTree(inflateSync(buf, { finishFlush: 2 }));
}

export function* walk(node) {
    yield node;
    for (const k of node.kids) yield* walk(k);
}

function fromValueTree(b) {
    let at = 0;
    const text = () => {
        const end = b.indexOf(0, at);
        const s = b.toString('utf8', at, end);
        at = end + 1;
        return s;
    };
    /* A length byte (its top bit is the sign), then that many bytes. */
    const int = () => {
        const head = b[at++];
        const n = head & 0x7f;
        if (n > 4) throw new Error('not a Ctrlr panel');
        let v = 0;
        for (let i = 0; i < n; i++) v += b[at++] * 2 ** (8 * i);
        return head & 0x80 ? -v : v;
    };
    const value = () => {
        const n = int();
        if (n <= 0) return '';
        const kind = b[at], from = at + 1, end = at + n;
        at = end;
        if (kind === 1) return String(b.readInt32LE(from));
        if (kind === 2) return '1';
        if (kind === 3) return '0';
        if (kind === 4) return String(b.readDoubleLE(from));
        if (kind === 5) return b.toString('utf8', from, end).replace(/\0+$/, '');
        if (kind === 6) return String(b.readBigInt64LE(from));
        return ''; // pictures and arrays
    };
    const node = (depth) => {
        if (depth > 200) throw new Error('not a Ctrlr panel');
        const n = { tag: text(), attr: {}, kids: [] };
        for (let i = int(); i > 0; i--) n.attr[text()] = value();
        for (let i = int(); i > 0; i--) n.kids.push(node(depth + 1));
        return n;
    };
    return node(0);
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s) => (s.includes('&') ? s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) => {
    if (e[0] !== '#') return NAMED[e] ?? all;
    const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ' ';
}) : s);

/* Only what Ctrlr writes. A real XML parser refuses many panels: they hold
 * control characters that XML does not allow. */
function fromXml(s) {
    const root = { tag: '', attr: {}, kids: [] };
    const open = [root];
    let i = 0;
    while ((i = s.indexOf('<', i)) >= 0) {
        const skip = [['<!--', '-->'], ['<![CDATA[', ']]>'], ['<?', '?>'], ['<!', '>']].find(([a]) => s.startsWith(a, i));
        if (skip) {
            const end = s.indexOf(skip[1], i);
            if (end < 0) break;
            i = end + skip[1].length;
            continue;
        }
        if (s[i + 1] === '/') {
            if (open.length > 1) open.pop();
            i++;
            continue;
        }
        const word = /[^\s/>=]+/y;
        const next = () => { word.lastIndex = i; const m = word.exec(s); if (m) i = word.lastIndex; return m?.[0]; };
        const blank = () => { while (/\s/.test(s[i] ?? '')) i++; };
        i++;
        const n = { tag: next() ?? '', attr: {}, kids: [] };
        open[open.length - 1].kids.push(n);
        for (;;) {
            blank();
            if (i >= s.length || s[i] === '>') { open.push(n); break; }
            if (s[i] === '/') { i++; break; }
            const key = next();
            if (!key) { i++; continue; }
            blank();
            if (s[i] !== '=') continue;
            i++;
            blank();
            const q = s[i];
            const end = s.indexOf(q, i + 1);
            if (end < 0) throw new Error('the panel is cut off');
            n.attr[key] = plain(s.slice(i + 1, end));
            i = end + 1;
        }
    }
    return root;
}
