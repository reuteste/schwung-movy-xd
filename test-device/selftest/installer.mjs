/* installer.mjs — scripts/install-movy-xd.sh against a stand-in for Schwung
 * Manager, with and without the 1.10+ sign-in (schwung-manager/auth_gate.go,
 * auth_login.go: 303 to /login when not signed in, a CSRF token on every POST,
 * the code form named `code`, the token in an HttpOnly cookie).
 *
 * The code is typed on a real pty, because the script reads /dev/tty: piped
 * from curl, its stdin is the script. A `curl` first in PATH sends the GitHub
 * addresses to the stand-in too, so nothing leaves this machine. */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const T = mkdtempSync(join(tmpdir(), 'movy-installer-'));
let fails = 0;
const ok = (name, cond, extra = '') => {
    console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '  ' + extra}`);
    if (!cond) fails++;
};

function manager({ signIn, canShowCode = true, published = true }) {
    const seen = [];
    const srv = createServer((req, res) => {
        let body = '';
        req.on('data', (d) => { body += d; });
        req.on('end', () => {
            const url = new URL(req.url, 'http://x');
            const cookies = req.headers.cookie ?? '';
            const send = (code, text = '', headers = {}) => { res.writeHead(code, headers); res.end(text); };
            if (url.pathname.endsWith('/release.json')) return send(200, '{ "version": "0.39.0" }');
            const headers = cookies.includes('csrf_token=') ? {} : { 'Set-Cookie': 'csrf_token=tok123; Path=/' };
            if (req.method === 'POST' && req.headers['x-csrf-token'] !== 'tok123') return send(403, 'csrf');
            if (req.method === 'POST') seen.push(url.pathname + ' ' + body);
            if (url.pathname === '/login') return send(200, '<form>', headers);
            if (url.pathname === '/login/challenge') return send(200, canShowCode ? '<input id="code" name="code">' : 'unavailable');
            if (url.pathname === '/login/code') {
                if (!body.includes('code=123456')) return send(200, '<input name="code">');
                return send(303, '', { Location: '/modules', 'Set-Cookie': 'Move-Token=good; Path=/; HttpOnly' });
            }
            if (signIn && !cookies.includes('Move-Token=good')) return send(303, '', { Location: '/login?next=%2Fmodules', ...headers });
            if (url.pathname === '/modules/install-custom') return send(303, '', { Location: '/modules?flash=' + (published ? 'Installed+movy-xd+from+GitHub' : 'Could+not+find+release.json') });
            if (/\/install$/.test(url.pathname)) return send(303, '', { Location: '/modules?flash=Installed&flash_type=success' });
            if (url.pathname === '/boot/default') return send(303, '', { Location: '/boot?flash=ok&flash_type=success' });
            return send(200, 'ok', headers);
        });
    });
    return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, seen, base: `http://127.0.0.1:${srv.address().port}` })));
}

/* pty.fork in python: the one way to give the script a /dev/tty it can read. */
writeFileSync(join(T, 'pty.py.txt'), `
import os, pty, sys, select, time
typed = sys.argv[1].split(',') if sys.argv[1] else []
pid, fd = pty.fork()
if pid == 0: os.execvp('sh', ['sh'] + sys.argv[2:])
out = b''; asked = 0; end = time.time() + 30
while time.time() < end:
    if select.select([fd], [], [], 0.2)[0]:
        try: d = os.read(fd, 4096)
        except OSError: break
        if not d: break
        out += d
        while out.count(b'shown on the Move: ') > asked and asked < len(typed):
            os.write(fd, typed[asked].encode() + b'\\n'); asked += 1
_, st = os.waitpid(pid, 0)
sys.stdout.write(out.decode('utf8', 'replace')); sys.exit(os.WEXITSTATUS(st))
`);

async function install(opts, typed, args = []) {
    const m = await manager(opts);
    writeFileSync(join(T, 'curl'), `#!/bin/sh
n=$#; i=0
while [ $i -lt $n ]; do a=$1; shift; case "$a" in https://raw.githubusercontent.com/*) a="${m.base}/\${a#https://}";; esac; set -- "$@" "$a"; i=$((i+1)); done
exec /usr/bin/curl "$@"
`, { mode: 0o755 });
    const p = spawn('python3', [join(T, 'pty.py.txt'), typed.join(','), join(ROOT, 'scripts/install-movy-xd.sh'), '--schwung', 'skip', ...args],
        { env: { ...process.env, PATH: T + ':' + process.env.PATH, MOVY_MANAGER: m.base } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    const rc = await new Promise((r) => p.on('close', r));
    m.srv.close();
    return { rc, out, seen: m.seen };
}

const [open, signed, wrong, noCode, missing] = [
    await install({ signIn: false }, []),
    await install({ signIn: true }, ['123456'], ['--modules', 'dexed,obxd']),
    await install({ signIn: true }, ['000000', '123456']),
    await install({ signIn: true, canShowCode: false }, []),
    await install({ signIn: false, published: false }, []),
];
ok('a manager without sign-in installs with no code asked', open.rc === 0 && !/6-digit/.test(open.out), open.out);
ok('...movy-xd, and makes it the boot default', open.seen.some((s) => s === '/modules/install-custom source=github&url=reuteste/schwung-movy-xd')
    && open.seen.some((s) => s === '/boot/default id=movy-xd'), JSON.stringify(open.seen));
ok('with sign-in: the typed code signs in and everything installs', signed.rc === 0
    && signed.seen.some((s) => s.startsWith('/modules/install-custom'))
    && ['dexed', 'obxd'].every((m) => signed.seen.some((s) => s.startsWith(`/modules/${m}/install`))), signed.out);
ok('a wrong code asks again', wrong.rc === 0 && /did not match/.test(wrong.out), wrong.out);
ok('a Move that cannot show a code stops with what to do', noCode.rc !== 0 && /could not show a sign-in code/.test(noCode.out)
    && !noCode.seen.some((s) => s.includes('/install')), noCode.out);

ok('a failed install is an error, with the reason', missing.rc !== 0 && /Could not find release.json/.test(missing.out)
    && !missing.seen.some((s) => s.startsWith('/boot')), missing.out);

rmSync(T, { recursive: true, force: true });
console.log(fails ? `installer: ${fails} FAILED` : 'installer: all checks passed');
process.exit(fails ? 1 : 0);
