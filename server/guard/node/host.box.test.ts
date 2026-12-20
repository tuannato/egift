// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer as netServer, connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDb } from './db';
import { LIMITS, start, type Listen, type Started } from './main';

/*
 * The guard's host as it runs: over a real Unix socket and a real port, and as the bundled file in a process of its
 * own, stopped by its signal or killed in the middle of its writes, with a copy taken while another process writes.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const HOST = 'gift.example';
const ORIGIN = `https://${HOST}`;
const PAGE = 'https://page.example';
const SALT = Buffer.alloc(32, 8).toString('base64');
const ENV = { GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: SALT, GUARD_PAGES: PAGE };

let dir = '';
let guardFile = '';
let writerFile = '';
const children: ChildProcess[] = [];
const started: Started[] = [];

/** A file of a process that writes to the database without end: links made, seats taken, links ended and removed. */
const WRITER = (root: string): string => `
import { openDb } from ${JSON.stringify(join(root, 'server/guard/node/db.ts'))};
import { dbSql } from ${JSON.stringify(join(root, 'server/guard/host/serve.ts'))};
import { sqlEntries, sqlStore } from ${JSON.stringify(join(root, 'server/guard/host/sql.ts'))};
const db = openDb(process.env.GUARD_DB);
const sql = dbSql(db);
const clock = { now: () => Math.floor(Date.now() / 1000) };
const store = sqlStore(sql, { clock, mostLinks: 1e9, mostRows: 1e9 });
const entries = sqlEntries(sql);
const pad = 'x'.repeat(Number(process.env.PAD ?? '20000'));
const pause = Number(process.env.PAUSE_MS ?? '0');
const lidOf = n => { const b = Buffer.alloc(16); b.writeUInt32BE(n, 12); return b.toString('base64url'); };
let n = 0;
for (;;) {
    const lid = lidOf(n);
    await store.put(lid, JSON.stringify({ n, pad }), null);
    for (let s = 0; s < 3; s++) await entries.add(lid, 1000, 'seat' + s, 'net' + (s % 2), 'r' + s, 5, 50);
    const got = await store.get(lid);
    if (n % 3 === 0) await store.delete(lid, got.version);
    else if (n % 3 === 1) await store.end(lid, JSON.stringify({ n }), got.version);
    n++;
    if (n % 10 === 0) process.stdout.write(n + '\\n');
    if (pause > 0) await new Promise(done => setTimeout(done, pause));
}
`;

beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'gb-'));
    const script = pathToFileURL(join(ROOT, 'scripts/guard-bundle.mjs')).href;
    const { bundle } = (await import(/* @vite-ignore */ script)) as { bundle(o: { entry?: string; outDir: string; commit: string }): Promise<string> };
    guardFile = resolve(await bundle({ outDir: join(dir, 'guard'), commit: 'abcdef1234567' }));
    const entry = join(dir, 'writer.ts');
    writeFileSync(entry, WRITER(ROOT));
    writerFile = resolve(await bundle({ entry, outDir: join(dir, 'writer'), commit: 'abcdef1234567' }));
});

afterEach(async () => {
    for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    for (const s of started.splice(0)) await s.stop();
});

afterAll(() => {
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
});

const fresh = (): string => mkdtempSync(join(dir, 'c-'));

/* ---- Asking ---- */

interface Said {
    readonly status: number;
    readonly headers: Record<string, string | string[] | undefined>;
    readonly body: string;
}

/** One request over a socket's path or a port. */
function ask(to: Listen, method: string, path: string, headers: Record<string, string>, body?: string | Buffer): Promise<Said> {
    return new Promise((done, fail) => {
        const req = httpRequest({ ...('path' in to ? { socketPath: to.path } : { host: '127.0.0.1', port: (to as { port: number }).port }), method, path, headers, agent: false }, res => {
            const parts: Buffer[] = [];
            res.on('data', c => parts.push(c));
            res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts).toString('utf8') }));
            res.on('error', fail);
        });
        req.on('error', fail);
        req.end(body);
    });
}

const POST = { host: HOST, origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.4' };

/**
 * On one connection: a request to `ask` with a body of `size` bytes, and once its answer is in, a request for
 * `version`. The answers as they came, each whole, and the error the connection met, if any.
 */
function twice(to: Listen, size: number): Promise<{ answers: string[]; error: string | null }> {
    return new Promise(done => {
        const socket: Socket = 'path' in to ? connect(to.path) : connect((to as { port: number }).port, '127.0.0.1');
        const head = (op: string, length: number): string =>
            `POST /api/guard/${op} HTTP/1.1\r\nhost: ${HOST}\r\norigin: ${ORIGIN}\r\ncontent-type: application/json\r\ncf-connecting-ip: 203.0.113.4\r\ncontent-length: ${length}\r\n\r\n`;
        let text = '';
        let error: string | null = null;
        let second = false;
        const answers = (): string[] =>
            text
                .split(/(?=HTTP\/1\.1 )/)
                .filter(a => a.length > 0)
                .filter(a => {
                    const length = /content-length: (\d+)/i.exec(a);
                    return length !== null && Buffer.byteLength(a.slice(a.indexOf('\r\n\r\n') + 4)) === Number(length[1]);
                });
        socket.on('data', chunk => {
            text += chunk.toString('utf8');
            const now = answers();
            if (now.length === 1 && !second) {
                second = true;
                if (!socket.destroyed && socket.writable) socket.write(`${head('version', 2)}{}`);
            }
            if (now.length === 2) socket.end();
        });
        socket.on('error', e => (error = (e as NodeJS.ErrnoException).code ?? 'error'));
        socket.on('close', () => done({ answers: answers(), error }));
        socket.write(head('ask', size));
        socket.write(Buffer.alloc(size, 0x61), () => undefined);
    });
}

/** A port no process listens on now. */
function freePort(): Promise<number> {
    return new Promise(done => {
        const s = netServer();
        s.listen(0, '127.0.0.1', () => {
            const port = (s.address() as { port: number }).port;
            s.close(() => done(port));
        });
    });
}

/** Calls `then` once `child` has ended. */
const onExit = (child: ChildProcess, then: (code: number | null, signal: string | null) => void): void =>
    void (child as unknown as { once(event: 'exit', listener: (code: number | null, signal: string | null) => void): void }).once('exit', then);

/** Waits until `child` writes a line for which `seen` is true; fails if it ends first. */
function until(child: ChildProcess, seen: (text: string) => boolean): Promise<string> {
    return new Promise((done, fail) => {
        let text = '';
        const on = (chunk: Buffer): void => {
            text += chunk.toString('utf8');
            if (seen(text)) {
                child.stdout!.off('data', on);
                done(text);
            }
        };
        child.stdout!.on('data', on);
        onExit(child, code => fail(new Error(`ended with ${code} before: ${text}`)));
    });
}

const exited = (child: ChildProcess): Promise<{ code: number | null; signal: string | null }> =>
    child.exitCode !== null || child.signalCode !== null ? Promise.resolve({ code: child.exitCode, signal: child.signalCode }) : new Promise(done => onExit(child, (code, signal) => done({ code, signal })));

function run(file: string, args: string[], env: Record<string, string>, input?: string): { child: ChildProcess; out: Promise<{ code: number | null; out: string; err: string }> } {
    const child = spawn(process.execPath, [file, ...args], { env: { PATH: process.env.PATH ?? '', ...env }, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    children.push(child);
    let out = '';
    let err = '';
    child.stdout!.on('data', c => (out += c));
    child.stderr!.on('data', c => (err += c));
    if (input !== undefined) child.stdin!.end(input);
    return { child, out: exited(child).then(({ code }) => ({ code, out, err })) };
}

/* ---- The checks a database must pass ---- */

/** The database's own check, and the four the operator runs: each count agrees with the rows. */
function consistent(file: string): void {
    const db = new DatabaseSync(file);
    try {
        expect(db.prepare('PRAGMA integrity_check').all().map(r => r.integrity_check)).toEqual(['ok']);
        const one = (sql: string): number => Number(Object.values(db.prepare(sql).get() as object)[0]);
        expect(one('SELECT count(*) FROM links WHERE live = 1')).toBe(one("SELECT (SELECT v FROM meta WHERE k = 'made') - (SELECT v FROM meta WHERE k = 'ended')"));
        expect(one('SELECT count(*) FROM links')).toBe(one("SELECT (SELECT v FROM meta WHERE k = 'made') - (SELECT v FROM meta WHERE k = 'gone')"));
        expect(one('SELECT count(*) FROM windows w WHERE closed = 0 AND n <> (SELECT count(*) FROM entries e WHERE e.lid = w.lid AND e.release = w.release)')).toBe(0);
        expect(one('SELECT count(*) FROM nets x WHERE n <> (SELECT count(*) FROM entries e WHERE e.lid = x.lid AND e.release = x.release AND e.net = x.net)')).toBe(0);
    } finally {
        db.close();
    }
}

/* ---- The tests ---- */

describe('over a real socket', () => {
    async function begin(listen: Listen, limits = LIMITS): Promise<Started> {
        const db = openDb(join(fresh(), 'guard.db'));
        const s = await start({ env: ENV, db, listen, limits, sweeps: false });
        started.push(s);
        return s;
    }

    for (const kind of ['socket', 'port'] as const)
        it(`over a ${kind}: CORS for the page alone, 200 bad for a body too long with the connection kept, 503 without the address`, async () => {
            const to: Listen = kind === 'socket' ? { path: join(fresh(), 'g.sock') } : { port: await freePort() };
            await begin(to);
            if ('path' in to) expect(statSync(to.path).mode & 0o777).toBe(0o660);

            const look = await ask(to, 'POST', '/api/guard/look', POST, '{"lid":"AAAAAAAAAAAAAAAAAAAAAA"}');
            expect(look.status).toBe(200);
            expect(JSON.parse(look.body)).toEqual({ refused: 'unknown' });
            expect(look.headers['access-control-allow-origin']).toBeUndefined();

            const paged = await ask(to, 'POST', '/api/guard/look', { ...POST, origin: PAGE, 'sec-fetch-site': 'same-site' }, '{"lid":"AAAAAAAAAAAAAAAAAAAAAA"}');
            expect(paged.status).toBe(200);
            expect(paged.headers['access-control-allow-origin']).toBe(PAGE);
            const pre = await ask(to, 'OPTIONS', '/api/guard/ask', { host: HOST, origin: PAGE, 'access-control-request-method': 'POST' });
            expect(pre.status).toBe(204);
            expect(pre.headers['access-control-allow-origin']).toBe(PAGE);
            const other = await ask(to, 'OPTIONS', '/api/guard/ask', { host: HOST, origin: 'https://else.example', 'access-control-request-method': 'POST' });
            expect(other.status).toBe(405);
            expect(other.headers['access-control-allow-origin']).toBeUndefined();

            // A body of 30 kB to `ask`: answered in full, with no error on the connection, which then answers the
            // next request too.
            const both = await twice(to, 30_000);
            expect(both.error).toBeNull();
            expect(both.answers).toHaveLength(2);
            expect(both.answers[0]).toMatch(/^HTTP\/1\.1 200 [^]*\{"refused":"bad"\}$/);
            expect(both.answers[1]).toMatch(/^HTTP\/1\.1 200 [^]*"schema":2/);
            // A body far past what is let go after the answer: the answer still comes first, whole.
            const huge = await twice(to, 4_000_000);
            expect(huge.answers[0]).toMatch(/^HTTP\/1\.1 200 [^]*\{"refused":"bad"\}$/);

            const { 'cf-connecting-ip': _, ...bare } = POST;
            const none = await ask(to, 'POST', '/api/guard/look', bare, '{}');
            expect(none.status).toBe(503);
            expect(JSON.parse(none.body)).toEqual({ refused: 'busy' });
        });

    it('ends a request whose body or head does not come in time, and goes on answering others', async () => {
        const to: Listen = { path: join(fresh(), 'g.sock') };
        await begin(to, { ...LIMITS, headersMs: 1000, requestMs: 1500, checkMs: 100 });
        const stalled = (text: string): Promise<string> =>
            new Promise(done => {
                const socket: Socket = connect(to.path);
                let said = '';
                socket.on('data', c => (said += c));
                socket.on('close', () => done(said));
                socket.on('error', () => undefined);
                socket.write(text);
            });
        const head = 'POST /api/guard/look HTTP/1.1\r\nhost: gift.example\r\norigin: https://gift.example\r\ncontent-type: application/json\r\ncf-connecting-ip: 203.0.113.4\r\n';
        const started = Date.now();
        const [slowBody, noBody, slowHead] = await Promise.all([stalled(`${head}content-length: 100\r\n\r\n{"lid":`), stalled(`${head}content-length: 50\r\n\r\n`), stalled(head)]);
        expect(Date.now() - started).toBeLessThan(10_000);
        for (const said of [slowBody, noBody, slowHead]) expect(said === '' || /^HTTP\/1\.1 (408|200|400)/.test(said)).toBe(true);
        // The head that never ended is refused by the server itself, with the headers of every answer.
        expect(slowHead).toMatch(/^HTTP\/1\.1 408 /);
        expect(slowHead).toContain('\r\nx-content-type-options: nosniff\r\n');
        expect(slowHead).toContain('\r\ncache-control: no-store\r\n');
        expect((await ask(to, 'POST', '/api/guard/version', POST, '{}')).status).toBe(200);
    });

    it("answers what it cannot read with the headers of every answer, and no body of Node's", async () => {
        const to: Listen = { path: join(fresh(), 'g.sock') };
        await begin(to);
        const raw = (text: string): Promise<string> =>
            new Promise(done => {
                const socket: Socket = connect(to.path);
                let said = '';
                socket.on('data', c => (said += c));
                socket.on('close', () => done(said));
                socket.on('error', () => undefined);
                socket.end(text);
            });
        const cases: [string, string][] = [
            ['GET / HTTP/1.1\r\nhost gift.example\r\n\r\n', '400'],
            ['NOT A REQUEST\r\n\r\n', '400'],
            [`POST /api/guard/look HTTP/1.1\r\nhost: gift.example\r\nx-big: ${'a'.repeat(LIMITS.headerBytes + 10)}\r\n\r\n`, '431'],
            ['POST /api/guard/look HTTP/1.1\r\nhost: gift.example\r\ncontent-length: 2\r\ntransfer-encoding: chunked\r\n\r\n', '400'],
        ];
        for (const [text, status] of cases) {
            const said = await raw(text);
            expect(said, text.slice(0, 30)).toMatch(new RegExp(`^HTTP/1\\.1 ${status} `));
            expect(said).toContain('\r\nx-content-type-options: nosniff\r\n');
            expect(said).toContain('\r\ncache-control: no-store\r\n');
            expect(said.endsWith('\r\n\r\n')).toBe(true);
        }
        // A method the door cannot make into a request.
        const trace = await ask(to, 'TRACE', '/api/guard/look', { host: HOST });
        expect(trace.status).toBe(400);
        expect(trace.headers['x-content-type-options']).toBe('nosniff');
        expect(trace.headers['cache-control']).toBe('no-store');
        expect((await ask(to, 'POST', '/api/guard/version', POST, '{}')).status).toBe(200);
    });

    it('takes the path of a socket a stopped process left, and not one another process listens on', async () => {
        const path = join(fresh(), 'g.sock');
        const left = spawn(process.execPath, ['-e', `require('node:net').createServer().listen(${JSON.stringify(path)}, () => console.log('up'))`], { stdio: ['ignore', 'pipe', 'ignore'] });
        children.push(left);
        await until(left, t => t.includes('up'));
        await expect(begin({ path })).rejects.toThrow(/listens/);
        left.kill('SIGKILL');
        await exited(left);
        expect(existsSync(path)).toBe(true);
        await begin({ path });
        expect((await ask({ path }, 'POST', '/api/guard/version', POST, '{}')).status).toBe(200);
        const file = join(fresh(), 'plain');
        writeFileSync(file, '');
        await expect(begin({ path: file })).rejects.toThrow(/something else/);
    });
});

describe('the bundled file', () => {
    it('listens on a socket handed over to it, as the service manager hands one over', async () => {
        const c = fresh();
        const db = join(c, 'guard.db');
        // A listening socket of this process, handed to the child as its fourth descriptor.
        const handed = netServer();
        await new Promise<void>(done => handed.listen(0, '127.0.0.1', done));
        const port = (handed.address() as { port: number }).port;
        const fd = (handed as unknown as { _handle: { fd: number } })._handle.fd;
        expect(fd).toBeGreaterThan(2);
        const child = spawn(process.execPath, [guardFile], { env: { PATH: process.env.PATH ?? '', ...ENV, GUARD_DB: db, LISTEN_FDS: '1', GUARD_PORT: '1' }, stdio: ['ignore', 'pipe', 'pipe', fd] });
        children.push(child);
        await until(child, t => t.includes('guard: listening'));
        // This process takes no more connections on it: the child does.
        await new Promise<void>(done => handed.close(() => done()));
        const version = await ask({ port }, 'POST', '/api/guard/version', POST, '{}');
        expect(JSON.parse(version.body)).toEqual({ version: { schema: 2, commit: 'abcdef1234567' } });
        child.kill('SIGTERM');
        expect((await exited(child)).code).toBe(0);
    });

    it('serves version and look, and on SIGTERM stops, closes the database whole, and ends with 0', async () => {
        const c = fresh();
        const db = join(c, 'guard.db');
        const path = join(c, 'g.sock');
        const { child, out } = run(guardFile, [], { ...ENV, GUARD_DB: db, GUARD_SOCKET: path });
        await until(child, t => t.includes('guard: listening'));
        const version = await ask({ path }, 'POST', '/api/guard/version', POST, '{}');
        expect(JSON.parse(version.body)).toEqual({ version: { schema: 2, commit: 'abcdef1234567' } });
        const look = await ask({ path }, 'POST', '/api/guard/look', POST, '{"lid":"AAAAAAAAAAAAAAAAAAAAAA"}');
        expect(JSON.parse(look.body)).toEqual({ refused: 'unknown' });
        expect(existsSync(`${db}-wal`)).toBe(true);
        // Its own timer runs the sweep, a second after it listens.
        const reader = new DatabaseSync(db, { readOnly: true });
        const swept = (): number => Number((reader.prepare("SELECT v FROM meta WHERE k = 'swept'").get() as { v: number }).v);
        for (let i = 0; i < 100 && swept() === 0; i++) await new Promise(done => setTimeout(done, 50));
        expect(swept()).toBeGreaterThan(0);
        reader.close();
        child.kill('SIGTERM');
        const said = await out;
        expect(said.code).toBe(0);
        expect(said.out).toBe(`guard: listening on ${path}, commit abcdef1234567\nguard: stopped\n`);
        // The last connection closed folds the log into the database and removes it.
        expect(existsSync(`${db}-wal`)).toBe(false);
        consistent(db);
    });

    it('tells how it is used, and its operator commands read the database', async () => {
        expect((await run(guardFile, ['nothing'], {}).out).code).toBe(2);
        expect((await run(guardFile, [], {}).out).code).toBe(2);
        const db = join(fresh(), 'guard.db');
        openDb(db).close();
        expect(await run(guardFile, ['ops', 'soon', '0', '60'], { GUARD_DB: db }).out).toMatchObject({ code: 0, out: '0 0\n' });
        expect(await run(guardFile, ['ops', 'clears'], { GUARD_DB: db }).out).toMatchObject({ code: 0, out: '0\n' });
        expect(await run(guardFile, ['ops', 'salt-check'], { GUARD_DB: db, GUARD_SALT: SALT }, '203.0.113.4\n').out).toMatchObject({ code: 0, out: 'no\n' });
    });

    for (const after of [60, 200, 400])
        it(`killed in the middle of its writes (after ${after}), leaves a database whole and agreeing with its counts`, async () => {
            const db = join(fresh(), 'guard.db');
            const { child } = run(writerFile, [], { GUARD_DB: db, PAD: '30000' });
            await until(child, t => Number(t.trim().split('\n').pop()) >= after);
            child.kill('SIGKILL');
            expect((await exited(child)).signal).toBe('SIGKILL');
            consistent(db);
            const rows = new DatabaseSync(db, { readOnly: true });
            expect(Number((rows.prepare("SELECT v FROM meta WHERE k = 'made'").get() as { v: number }).v)).toBeGreaterThanOrEqual(after);
            rows.close();
        });

    it('copies the database while another process writes every few milliseconds, and the copy is whole', async () => {
        const c = fresh();
        const db = join(c, 'guard.db');
        const { child } = run(writerFile, [], { GUARD_DB: db, PAD: '20000', PAUSE_MS: '2' });
        await until(child, t => Number(t.trim().split('\n').pop()) >= 50);
        const copy = join(c, 'copy.db');
        const made = await run(guardFile, ['backup', copy], { GUARD_DB: db }).out;
        expect(made).toMatchObject({ code: 0, out: 'ok\n' });
        // The writer was still writing after the copy.
        const seen = await until(child, t => t.trim().split('\n').length >= 2);
        expect(seen.length).toBeGreaterThan(0);
        child.kill('SIGKILL');
        await exited(child);
        expect(statSync(copy).mode & 0o777).toBe(0o600);
        consistent(copy);
        const rows = new DatabaseSync(copy, { readOnly: true });
        expect(Number((rows.prepare('SELECT count(*) AS n FROM links').get() as { n: number }).n)).toBeGreaterThan(0);
        rows.close();
        // A copy is never made over a file that is there.
        expect((await run(guardFile, ['backup', copy], { GUARD_DB: db }).out).code).toBe(1);
    });
});
