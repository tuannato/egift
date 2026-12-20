// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { BODY_MAX } from '../wire';
import type { HostEnv } from '../host/serve';
import { openDb, type FileDb } from './db';
import { SETTINGS, envOf } from './env';
import { LIMITS, SWEEP_AGAIN_SEC, TIMER_MOST_MS, Work, handlerOf, listenOf, notifierOf, onClientError, refusalOf, requestOf, serveMain, sweepTimer, takeSettings, type Exec, type RefusedSocket } from './main';
import type { SweepTurn } from '../host/serve';

/*
 * The host's own part, without a socket: a request of Node's made into the Web request `serve` reads, and the answer
 * written back; the settings read from the environment; where it listens.
 */

const HOST = 'gift.example';
const ORIGIN = `https://${HOST}`;
const SALT = Buffer.alloc(32, 6).toString('base64');

const dirs: string[] = [];
const dbs: FileDb[] = [];
afterEach(() => {
    for (const db of dbs.splice(0)) db.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const dirOf = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-main-'));
    dirs.push(dir);
    return dir;
};

/** A request as Node's server hands it over: a stream of its body, with its head. */
interface FakeReq extends PassThrough {
    headers: Record<string, string>;
    rawHeaders: string[];
    url: string;
    method: string;
    complete: boolean;
    socket: { destroyed: number; destroy(): void };
}

function fakeReq(method: string, url: string, headers: Record<string, string>): FakeReq {
    const req = new PassThrough() as FakeReq;
    req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    req.rawHeaders = Object.entries(headers).flat();
    req.url = url;
    req.method = method;
    req.complete = false;
    req.socket = {
        destroyed: 0,
        destroy() {
            this.destroyed++;
        },
    };
    req.on('end', () => (req.complete = true));
    return req;
}

/** An answer as Node's server takes it: its status, its headers, its body, and `finish` once it is out. */
class FakeRes extends EventEmitter {
    statusCode = 200;
    readonly headers = new Map<string, string>();
    body = '';
    destroyed = false;
    writableEnded = false;
    readonly done: Promise<void>;
    private finished: () => void = () => undefined;
    constructor() {
        super();
        this.done = new Promise(done => (this.finished = done));
    }
    setHeader(name: string, value: string): void {
        this.headers.set(name.toLowerCase(), value);
    }
    end(body?: Uint8Array): void {
        if (body !== undefined) this.body = Buffer.from(body).toString('utf8');
        this.writableEnded = true;
        this.emit('finish');
        this.finished();
    }
    destroy(): void {
        this.destroyed = true;
    }
}

const POST_HEADERS = { Host: HOST, Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' };

function envFor(more: Partial<HostEnv> = {}): HostEnv {
    const db = openDb(join(dirOf(), 'guard.db'));
    dbs.push(db);
    return { DB: db, GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: SALT, GUARD_COMMIT: 'abcdef1', ...more };
}

/** One request through the handler, its body written in `pieces`, and the answer once it is out. */
async function through(env: HostEnv, req: FakeReq, pieces: (string | Buffer)[], limits = LIMITS): Promise<{ res: FakeRes; work: Work }> {
    const work = new Work();
    const res = new FakeRes();
    handlerOf(env, work, limits)(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    for (const p of pieces) req.write(p);
    req.end();
    await res.done;
    await work.settled(1000);
    return { res, work };
}

describe('a request of Node\'s, as the door reads it', () => {
    it('is on https at its host and path, with its method, its headers as they came, and its body', async () => {
        const req = fakeReq('POST', '/api/guard/look?own=1', { ...POST_HEADERS, 'X-Two': 'a' });
        req.rawHeaders.push('X-Two', 'b');
        const request = requestOf(req as unknown as IncomingMessage);
        expect(request.url).toBe(`${ORIGIN}/api/guard/look?own=1`);
        expect(request.method).toBe('POST');
        expect(request.headers.get('cf-connecting-ip')).toBe('203.0.113.9');
        expect(request.headers.get('x-two')).toBe('a, b');
        req.end('{"lid":"x"}');
        expect(await request.text()).toBe('{"lid":"x"}');
    });

    it('names no host the guard answers on when its host or its path cannot be read', () => {
        for (const [host, url, want] of [
            ['gift.example/x', '/api/guard/look', 'https://host.invalid/api/guard/look'],
            ['gift.example@other', '/api/guard/look', 'https://host.invalid/api/guard/look'],
            ['', '/api/guard/look', 'https://host.invalid/api/guard/look'],
            ['x'.repeat(300), '/', 'https://host.invalid/'],
            [HOST, 'https://gift.example/api/guard/look', `${ORIGIN}/`],
            [HOST, '//other/api/guard/look', `${ORIGIN}/`],
            ['[2001:db8::1]:8443', '/a', 'https://[2001:db8::1]:8443/a'],
        ] as const) {
            const req = fakeReq('POST', url, { Host: host });
            if (host === '') delete req.headers.host;
            expect(requestOf(req as unknown as IncomingMessage).url, `${host} ${url}`).toBe(want);
        }
    });

    it('has a body that, given up, only stops being read: the request is not closed', async () => {
        const req = fakeReq('POST', '/api/guard/ask', POST_HEADERS);
        const reader = requestOf(req as unknown as IncomingMessage).body!.getReader();
        req.write('abc');
        expect(new TextDecoder().decode((await reader.read()).value)).toBe('abc');
        await reader.cancel();
        expect(req.destroyed).toBe(false);
        expect(req.socket.destroyed).toBe(0);
        expect(req.isPaused()).toBe(true);
    });
});

describe('the handler', () => {
    it('answers as `serve` does, headers and body, with the commit the host was given', async () => {
        const { res } = await through(envFor(), fakeReq('POST', '/api/guard/version', POST_HEADERS), ['{}']);
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toEqual({ version: { schema: 2, commit: 'abcdef1' } });
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
        expect(res.headers.has('access-control-allow-origin')).toBe(false);
    });

    it('answers a body longer than its operation reads with 200 bad, reads the rest after the answer, and keeps the connection', async () => {
        const req = fakeReq('POST', '/api/guard/ask', POST_HEADERS);
        const piece = Buffer.alloc(1000, 0x61);
        const { res } = await through(envFor(), req, Array.from({ length: 30 }, () => piece));
        expect(30 * piece.length).toBeGreaterThan(BODY_MAX);
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toEqual({ refused: 'bad' });
        await new Promise(done => setImmediate(done));
        await new Promise(done => setImmediate(done));
        expect(req.socket.destroyed).toBe(0);
        expect(req.readableEnded).toBe(true);
    });

    it('closes the connection once more than it lets go of a body has come after the answer', async () => {
        const req = fakeReq('POST', '/api/guard/ask', POST_HEADERS);
        const work = new Work();
        const res = new FakeRes();
        handlerOf(envFor(), work, { ...LIMITS, drainBytes: 5000 })(req as unknown as IncomingMessage, res as unknown as ServerResponse);
        for (let i = 0; i < 26; i++) req.write(Buffer.alloc(1000, 0x61));
        await res.done;
        expect(JSON.parse(res.body)).toEqual({ refused: 'bad' });
        await new Promise(done => setImmediate(done));
        for (let i = 0; i < 6; i++) req.write(Buffer.alloc(1000, 0x61));
        await new Promise(done => setTimeout(done, 10));
        expect(req.socket.destroyed).toBeGreaterThan(0);
    });

    it('answers 503 busy without the address the platform names, and lets a page the operator named read it', async () => {
        const headers: Record<string, string> = { ...POST_HEADERS, Origin: 'https://page.example', 'Sec-Fetch-Site': 'same-site' };
        delete headers['CF-Connecting-IP'];
        const { res } = await through(envFor({ GUARD_PAGES: 'https://page.example' }), fakeReq('POST', '/api/guard/look', headers), ['{"lid":"x"}']);
        expect(res.statusCode).toBe(503);
        expect(JSON.parse(res.body)).toEqual({ refused: 'busy' });
        expect(res.headers.get('access-control-allow-origin')).toBe('https://page.example');
        const pre = await through(envFor({ GUARD_PAGES: 'https://page.example' }), fakeReq('OPTIONS', '/api/guard/look', { Host: HOST, Origin: 'https://page.example' }), []);
        expect(pre.res.statusCode).toBe(204);
        expect(pre.res.body).toBe('');
        expect(pre.res.headers.get('access-control-allow-methods')).toBe('POST');
        const other = await through(envFor({ GUARD_PAGES: 'https://page.example' }), fakeReq('OPTIONS', '/api/guard/look', { Host: HOST, Origin: 'https://else.example' }), []);
        expect(other.res.statusCode).toBe(405);
        expect(other.res.headers.has('access-control-allow-origin')).toBe(false);
    });

    it('answers 200 bad when the body breaks off, and keeps nothing under way', async () => {
        const req = fakeReq('POST', '/api/guard/look', POST_HEADERS);
        const work = new Work();
        const res = new FakeRes();
        handlerOf(envFor(), work)(req as unknown as IncomingMessage, res as unknown as ServerResponse);
        req.write('{"lid":');
        await new Promise(done => setTimeout(done, 5));
        req.emit('aborted');
        await res.done;
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toEqual({ refused: 'bad' });
        expect(await work.settled(1000)).toBe(true);
        expect(work.size).toBe(0);
    });

    it('answers nothing on a host it was not set up for, and touches no database while it is off', async () => {
        const off = await through({ GUARD_MODE: 'off' }, fakeReq('POST', '/api/guard/look', POST_HEADERS), ['{}']);
        expect(off.res.statusCode).toBe(404);
        const other = await through(envFor(), fakeReq('POST', '/api/guard/look', { ...POST_HEADERS, Host: 'other.example' }), ['{}']);
        expect(other.res.statusCode).toBe(404);
    });
});

describe('the settings', () => {
    it('are the guard\'s names alone, the salt from the service\'s credentials when they hold it, the commit written in or set', () => {
        const all = Object.fromEntries(SETTINGS.map(n => [n, `${n}-value`]));
        const env = envOf({ ...all, GUARD_SALT: 'from-setting', GUARD_COMMIT: 'abcdef1', CF_PAGES_COMMIT_SHA: 'b'.repeat(40), PATH: '/bin', GUARD_DB: '/x', HOME: '/h' });
        expect(Object.keys(env).sort()).toEqual([...SETTINGS, 'GUARD_SALT', 'GUARD_COMMIT'].sort());
        expect(env.GUARD_SALT).toBe('from-setting');
        expect(env.GUARD_COMMIT).toBe('abcdef1');
        expect(Object.isFrozen(env)).toBe(true);
        const credentials = dirOf();
        expect(envOf({ GUARD_SALT: 'from-setting', CREDENTIALS_DIRECTORY: credentials }).GUARD_SALT).toBe('from-setting');
        writeFileSync(join(credentials, 'guard-salt'), 'from-file\n');
        expect(envOf({ GUARD_SALT: 'from-setting', CREDENTIALS_DIRECTORY: credentials }).GUARD_SALT).toBe('from-file\n');
        expect(envOf({})).toEqual({});
    });

    it('say where to listen: the socket handed over first, then a socket\'s path, then a port', () => {
        expect(listenOf({ LISTEN_FDS: '1', GUARD_SOCKET: '/s', GUARD_PORT: '8080' })).toEqual({ fd: 3 });
        expect(listenOf({ LISTEN_FDS: '1', LISTEN_PID: String(process.pid) })).toEqual({ fd: 3 });
        expect(listenOf({ LISTEN_FDS: '1', LISTEN_PID: '1', GUARD_SOCKET: '/s' })).toEqual({ path: '/s' });
        expect(listenOf({ LISTEN_FDS: '2', GUARD_PORT: '8080' })).toEqual({ port: 8080 });
        expect(listenOf({ GUARD_PORT: '70000' })).toBeNull();
        expect(listenOf({ GUARD_PORT: 'x' })).toBeNull();
        expect(listenOf({})).toBeNull();
        // A socket handed to another process is not this one's; nor are two sockets, nor none.
        expect(listenOf({ LISTEN_FDS: '1', LISTEN_PID: String(process.pid + 1), GUARD_PORT: '8080' })).toEqual({ port: 8080 });
        expect(listenOf({ LISTEN_FDS: '0', LISTEN_PID: String(process.pid), GUARD_SOCKET: '/s' })).toEqual({ path: '/s' });
        expect(listenOf({ LISTEN_FDS: '1 ', GUARD_SOCKET: '' })).toBeNull();
    });

    it('are read once, and the salt is then taken out of the environment they were read from', () => {
        const source: Record<string, string | undefined> = { GUARD_MODE: 'on', GUARD_SALT: 'the-salt', PATH: '/bin' };
        const env = takeSettings(source);
        expect(env.GUARD_SALT).toBe('the-salt');
        expect(source).toEqual({ GUARD_MODE: 'on', PATH: '/bin' });
        expect('GUARD_SALT' in source).toBe(false);
    });
});

describe('the work under way', () => {
    it('is waited for, work started while waiting included, and no longer than it is given', async () => {
        const work = new Work();
        let late: () => void = () => undefined;
        work.keep(new Promise<void>(done => setTimeout(() => (work.keep(new Promise<void>(more => setTimeout(more, 5))), done()), 5)));
        work.keep(Promise.reject(new Error('let go')));
        expect(await work.settled(1000)).toBe(true);
        expect(work.size).toBe(0);
        work.keep(new Promise<void>(done => (late = done)));
        expect(await work.settled(20)).toBe(false);
        late();
        expect(await work.settled(1000)).toBe(true);
    });
});

describe('the service manager', () => {
    it('is told through its own program, which is given where to send it and where programs are, and nothing else', () => {
        const runs: { file: string; args: readonly string[]; env: Record<string, string> }[] = [];
        const exec: Exec = (file, args, options, done) => {
            runs.push({ file, args, env: options.env });
            done();
        };
        const source = { NOTIFY_SOCKET: '/run/n', PATH: '/usr/bin', GUARD_SALT: 'the-salt', GUARD_MODE: 'on', GUARD_DB: '/d', HOME: '/h' };
        let told = 0;
        notifierOf(source, exec)('READY=1', () => told++);
        notifierOf({ NOTIFY_SOCKET: '/run/n' }, exec)('WATCHDOG=1');
        expect(runs).toEqual([
            { file: 'systemd-notify', args: ['READY=1'], env: { NOTIFY_SOCKET: '/run/n', PATH: '/usr/bin' } },
            { file: 'systemd-notify', args: ['WATCHDOG=1'], env: { NOTIFY_SOCKET: '/run/n' } },
        ]);
        expect(told).toBe(1);
        // A program that cannot be started is let go, and the caller goes on.
        notifierOf(source, () => {
            throw new Error('no such program');
        })('READY=1', () => told++);
        expect(told).toBe(2);
    });
});

describe("Node's own answers", () => {
    /** A connection as a refusal reads it. */
    const socket = (more: Partial<RefusedSocket> = {}): RefusedSocket & { said: string[]; closed: number } => {
        const s = {
            writable: true,
            writableEnded: false,
            destroyed: false,
            said: [] as string[],
            closed: 0,
            end(text: string) {
                s.said.push(text);
            },
            destroy() {
                s.closed++;
            },
            ...more,
        };
        return s;
    };

    it('say they are not to be kept or guessed at, keep their status, and have no body', () => {
        for (const [code, status] of [
            [undefined, '400 Bad Request'],
            ['HPE_INVALID_METHOD', '400 Bad Request'],
            ['HPE_HEADER_OVERFLOW', '431 Request Header Fields Too Large'],
            ['ERR_HTTP_REQUEST_TIMEOUT', '408 Request Timeout'],
        ] as const) {
            const text = refusalOf(code);
            expect(text.startsWith(`HTTP/1.1 ${status}\r\n`)).toBe(true);
            expect(text).toContain('\r\ncache-control: no-store\r\n');
            expect(text).toContain('\r\nx-content-type-options: nosniff\r\n');
            expect(text).toContain('\r\ncontent-length: 0\r\n');
            expect(text.endsWith('\r\n\r\n')).toBe(true);
            const s = socket();
            onClientError({ code }, s);
            expect(s.said).toEqual([text]);
        }
    });

    it('only close a connection that was reset, cannot be written to, or has an answer under way, and never throw', () => {
        for (const [err, more] of [
            [{ code: 'ECONNRESET' }, {}],
            [{ code: 'HPE_INVALID_METHOD' }, { writable: false }],
            [{ code: 'HPE_INVALID_METHOD' }, { writableEnded: true }],
            [{ code: 'HPE_INVALID_METHOD' }, { destroyed: true }],
            [{ code: 'ERR_HTTP_REQUEST_TIMEOUT' }, { _httpMessage: { headersSent: true } }],
        ] as const) {
            const s = socket(more);
            onClientError(err, s);
            expect(s.said).toEqual([]);
            expect(s.closed).toBe(1);
        }
        const broken = socket({
            end() {
                throw new Error('gone');
            },
            destroy() {
                throw new Error('gone too');
            },
        });
        expect(() => onClientError(null, broken)).not.toThrow();
    });
});

describe('the timer of the timed sweep', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('goes on after a run that fails, throws, or never ends, and after one that tells it when', async () => {
        vi.useFakeTimers();
        const kept: Promise<unknown>[] = [];
        let calls = 0;
        const run = (): Promise<SweepTurn> => {
            calls++;
            if (calls === 1) return Promise.reject(new Error('failed once'));
            if (calls === 2) throw new Error('threw once');
            if (calls === 3) return new Promise<SweepTurn>(() => undefined);
            return Promise.resolve({ waiting: calls === 4, againSec: calls === 4 ? 30 : 600 });
        };
        const timer = sweepTimer(run, w => void kept.push(w), 1000, 5000);
        await vi.advanceTimersByTimeAsync(999);
        expect(calls).toBe(0);
        await vi.advanceTimersByTimeAsync(1);
        expect(calls).toBe(1);
        // A run that failed: the next comes after the time for a run that told nothing.
        await vi.advanceTimersByTimeAsync(SWEEP_AGAIN_SEC * 1000);
        expect(calls).toBe(2);
        // One that threw at once: the same.
        await vi.advanceTimersByTimeAsync(SWEEP_AGAIN_SEC * 1000);
        expect(calls).toBe(3);
        // One that never ends: given up after its time, and the next armed all the same.
        await vi.advanceTimersByTimeAsync(5000 + SWEEP_AGAIN_SEC * 1000 - 1);
        expect(calls).toBe(3);
        await vi.advanceTimersByTimeAsync(1);
        expect(calls).toBe(4);
        // One that tells when: links wait, so the next comes after 30 seconds, and then after the interval.
        await vi.advanceTimersByTimeAsync(30_000);
        expect(calls).toBe(5);
        await vi.advanceTimersByTimeAsync(599_999);
        expect(calls).toBe(5);
        await vi.advanceTimersByTimeAsync(1);
        expect(calls).toBe(6);
        expect(kept).toHaveLength(5);
        timer.stop();
        await vi.advanceTimersByTimeAsync(3_600_000);
        expect(calls).toBe(6);
    });

    it('arms nothing more once stopped while a run is going, when that run ends', async () => {
        vi.useFakeTimers();
        let calls = 0;
        let end: (turn: SweepTurn) => void = () => undefined;
        const run = (): Promise<SweepTurn> => {
            calls++;
            return new Promise<SweepTurn>(done => (end = done));
        };
        const timer = sweepTimer(run, () => undefined, 1000, 5000);
        await vi.advanceTimersByTimeAsync(1000);
        expect(calls).toBe(1);
        timer.stop();
        end({ waiting: false, againSec: 60 });
        await vi.advanceTimersByTimeAsync(3_600_000);
        expect(calls).toBe(1);
    });

    it('waits no longer than a timer can hold, and goes on after a run that tells nothing', async () => {
        vi.useFakeTimers();
        let calls = 0;
        const run = (): Promise<SweepTurn> => {
            calls++;
            if (calls === 1) return Promise.resolve(undefined as unknown as SweepTurn);
            return Promise.resolve({ waiting: false, againSec: 3_000_000 });
        };
        const timer = sweepTimer(run, () => undefined, 1000, 5000);
        await vi.advanceTimersByTimeAsync(1000);
        expect(calls).toBe(1);
        // Nothing told: the next after the time for a run that told nothing.
        await vi.advanceTimersByTimeAsync(SWEEP_AGAIN_SEC * 1000);
        expect(calls).toBe(2);
        // More than a timer holds: the next after the longest it holds, not at once.
        await vi.advanceTimersByTimeAsync(1000);
        expect(calls).toBe(2);
        await vi.advanceTimersByTimeAsync(TIMER_MOST_MS - 1001);
        expect(calls).toBe(2);
        await vi.advanceTimersByTimeAsync(1);
        expect(calls).toBe(3);
        timer.stop();
    });
});

describe('the guard as a service', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('takes its settings so that the salt is gone from the environment it was started with once it serves', async () => {
        const dir = dirOf();
        const source: Record<string, string | undefined> = {
            GUARD_DB: join(dir, 'g.db'),
            GUARD_SOCKET: join(dir, 'g.sock'),
            GUARD_SALT: SALT,
            PATH: '/bin',
        };
        const signals = new Map<string, () => void>();
        vi.spyOn(process, 'on').mockImplementation(((name: string, fn: () => void) => {
            signals.set(name, fn);
            return process;
        }) as typeof process.on);
        let exited: (code: unknown) => void = () => undefined;
        const exit = new Promise(done => (exited = done));
        vi.spyOn(process, 'exit').mockImplementation(((code: unknown) => {
            exited(code);
        }) as typeof process.exit);
        const said: string[] = [];
        vi.spyOn(process.stdout, 'write').mockImplementation(((text: string) => {
            said.push(String(text));
            return true;
        }) as typeof process.stdout.write);
        expect(await serveMain(source)).toBe(0);
        expect('GUARD_SALT' in source).toBe(false);
        expect(source.GUARD_DB).toBe(join(dir, 'g.db'));
        expect(said[0]).toMatch(/^guard: listening on /);
        signals.get('SIGTERM')!();
        expect(await exit).toBe(0);
        expect(said.at(-1)).toBe('guard: stopped\n');
    });
});
