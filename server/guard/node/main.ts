/*
 * The hosted guard on a host that keeps running between requests: one Node process, built-in modules alone, over one
 * SQLite file (`db.ts`). Every request is made into a Web `Request` and handed to the same `serve` the platform's file
 * calls, and its `Response` is written back as it is; the door, the guard and its database adapters are the ones the
 * platform runs. What differs is only what the platform did around them:
 *  - It listens where the service manager says: on the socket it hands over (`LISTEN_FDS`), on a Unix socket at
 *    `GUARD_SOCKET`, opened for its owner and group, or on a port of the machine's own address (`GUARD_PORT`).
 *  - It runs the timed sweep by a timer of its own (`sweepOnce`), one run at a time, and no request runs it.
 *  - What a request leaves for after its answer is kept until it is done, and waited for when the process stops.
 *  - When the service manager watches it (`NOTIFY_SOCKET`), it says when it is ready, and then that it is alive,
 *    from the event loop, so that a loop that stops answering stops saying so.
 *  - On SIGTERM or SIGINT it stops taking connections, waits for what is under way (STOP_MS at the most), closes
 *    the database and ends.
 *
 * It writes one line when it starts and one when it stops, and nothing of any request: no address, header, body or
 * text of an error.
 */
import { execFile } from 'node:child_process';
import { chmodSync, lstatSync, unlinkSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { SWEEP_EVERY_LEAST, serve, sweepOnce, type HostContext, type HostEnv, type SweepTurn } from '../host/serve';
import { openDb, type FileDb } from './db';
import { envOf, type Environment } from './env';

/* ---- What the server takes, and for how long ---- */

/** The limits of the server. Each bounds what one connection may hold of the process, in bytes or in time. */
export interface Limits {
    /** The most bytes of a request's head. */
    readonly headerBytes: number;
    /** How long the head of a request may take to come, in milliseconds. */
    readonly headersMs: number;
    /** How long a whole request may take to come, its body included, in milliseconds. */
    readonly requestMs: number;
    /** How long a connection is kept open between two requests, in milliseconds. */
    readonly keepAliveMs: number;
    /** How often the times above are checked, in milliseconds. */
    readonly checkMs: number;
    /** The most bytes of a body read and let go after its answer, when the door read less of it. */
    readonly drainBytes: number;
}

/**
 * The limits the service runs with. A connection is kept open between requests for longer than the one in front of
 * the guard keeps it idle, so that the guard is never the one to close a connection the other is about to use.
 */
export const LIMITS: Limits = {
    headerBytes: 16 * 1024,
    headersMs: 10_000,
    requestMs: 30_000,
    keepAliveMs: 120_000,
    checkMs: 2_000,
    drainBytes: 1024 * 1024,
};

/** How long the process waits, when it is told to stop, for what is under way. */
export const STOP_MS = 10_000;

/* ---- A request of Node's to a Web request, and back ---- */

/** A host as a request's head may name it: a name or an address, and a port. Anything else is not taken as one. */
const HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:.]{2,45}\])(?::[0-9]{1,5})?$/;
/** Said in place of a host that is not one: no host the guard answers on is spelt so. */
const NO_HOST = 'host.invalid';

/**
 * The body of a request as a stream that is read only as it is asked for. Giving it up (`cancel`) only stops the
 * reading: the connection is left as it is, and what is left of the body is read and let go after the answer
 * (`drain`), so that the answer is never cut short.
 */
function bodyOf(req: IncomingMessage): ReadableStream<Uint8Array> {
    let started = false;
    let over = false;
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    const onData = (chunk: Buffer): void => {
        if (over || controller === null) return;
        controller.enqueue(new Uint8Array(chunk));
        if ((controller.desiredSize ?? 0) <= 0) req.pause();
    };
    const onEnd = (): void => {
        if (over) return;
        over = true;
        detach();
        controller?.close();
    };
    const onFail = (): void => {
        if (over) return;
        over = true;
        detach();
        controller?.error(new Error('The body could not be read'));
    };
    const detach = (): void => {
        req.off('data', onData);
        req.off('end', onEnd);
        req.off('error', onFail);
        req.off('aborted', onFail);
        req.off('close', onClose);
    };
    // A request that closes before its body ended has ended without the rest of it.
    const onClose = (): void => {
        if (!req.complete) onFail();
    };
    return new ReadableStream<Uint8Array>(
        {
            start(c) {
                controller = c;
            },
            pull() {
                if (over) return;
                if (!started) {
                    started = true;
                    if (req.complete && req.readableEnded) {
                        onEnd();
                        return;
                    }
                    req.on('data', onData);
                    req.on('end', onEnd);
                    req.on('error', onFail);
                    req.on('aborted', onFail);
                    req.on('close', onClose);
                }
                req.resume();
            },
            cancel() {
                over = true;
                detach();
                req.pause();
            },
        },
        { highWaterMark: 1 },
    );
}

/**
 * The Web request of one request of Node's: its URL from its `Host` and its path, on https as the one in front of the
 * guard took it; its method; its headers as they came; its body as a stream. A host or a path that cannot be read is
 * replaced by one that names nothing the guard answers on.
 */
export function requestOf(req: IncomingMessage): Request {
    const rawHost = req.headers.host;
    const host = typeof rawHost === 'string' && HOST.test(rawHost) ? rawHost : NO_HOST;
    const rawPath = typeof req.url === 'string' ? req.url : '';
    const path = rawPath.startsWith('/') && !rawPath.startsWith('//') ? rawPath : '/';
    let url: URL;
    try {
        url = new URL(`https://${host}${path}`);
    } catch {
        url = new URL(`https://${NO_HOST}/`);
    }
    const headers = new Headers();
    const raw = req.rawHeaders;
    for (let i = 0; i + 1 < raw.length; i += 2) {
        try {
            headers.append(raw[i]!, raw[i + 1]!);
        } catch {
            /* a header the Web's rules do not take is left out */
        }
    }
    const method = typeof req.method === 'string' ? req.method : 'GET';
    const bodied = method !== 'GET' && method !== 'HEAD';
    return new Request(url, {
        method,
        headers,
        ...(bodied ? { body: bodyOf(req), duplex: 'half' } : {}),
    } as RequestInit);
}

/**
 * What is left of a body the door did not read whole is read after the answer and let go, `most` bytes at the most;
 * past that, or when the connection is idle for the request's time, the connection is closed.
 */
function drain(req: IncomingMessage, most: number): void {
    if (req.complete || req.destroyed) return;
    let read = 0;
    req.on('data', (chunk: Buffer) => {
        read += chunk.byteLength;
        if (read > most) req.socket?.destroy();
    });
    req.on('error', () => undefined);
    req.resume();
}

/** Writes a Web response as the answer to one request of Node's. A connection gone meanwhile is left as it is. */
export async function answer(res: ServerResponse, response: Response): Promise<void> {
    const body = response.body === null ? null : new Uint8Array(await response.arrayBuffer());
    if (res.destroyed || res.writableEnded) return;
    res.statusCode = response.status;
    for (const [name, value] of response.headers) res.setHeader(name, value);
    if (body === null || body.byteLength === 0) res.end();
    else res.end(body);
}

/**
 * The answer when a request could not be made into one the door reads: nothing to read, kept by no cache, and read as
 * nothing but what it says it is (ports.ts, point 10).
 */
function nothing(res: ServerResponse): void {
    if (res.destroyed || res.writableEnded) return;
    try {
        res.statusCode = 400;
        res.setHeader('cache-control', 'no-store');
        res.setHeader('x-content-type-options', 'nosniff');
        res.end();
    } catch {
        res.destroy();
    }
}

/* ---- What Node's server answers itself ---- */

/** What a connection is, as far as a refusal of Node's server reads it. */
export interface RefusedSocket {
    readonly writable: boolean;
    readonly writableEnded: boolean;
    readonly destroyed: boolean;
    readonly _httpMessage?: { readonly headersSent?: boolean } | null;
    end(text: string): unknown;
    destroy(): unknown;
}

/**
 * The answer Node's server gives on its own, before any request reaches the handler: a head that cannot be read (400),
 * one too large (431), a request that did not come in time (408). Like every answer of the guard it is kept by no
 * cache and read as nothing but what it says it is; it has no body.
 */
export function refusalOf(code: string | undefined): string {
    const status = code === 'HPE_HEADER_OVERFLOW' ? '431 Request Header Fields Too Large' : code === 'ERR_HTTP_REQUEST_TIMEOUT' ? '408 Request Timeout' : '400 Bad Request';
    return `HTTP/1.1 ${status}\r\ncache-control: no-store\r\nx-content-type-options: nosniff\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`;
}

/**
 * In place of Node's own answer to a request it could not take: the guard's refusal, then the connection closed. A
 * connection that was reset, can no longer be written to, or has an answer under way already is only closed. Never
 * throws.
 */
export function onClientError(err: { readonly code?: string } | null | undefined, socket: RefusedSocket): void {
    try {
        if (err?.code === 'ECONNRESET' || socket.destroyed || !socket.writable || socket.writableEnded || socket._httpMessage?.headersSent === true) {
            socket.destroy();
            return;
        }
        socket.end(refusalOf(err?.code));
    } catch {
        try {
            socket.destroy();
        } catch {
            /* gone already */
        }
    }
}

/* ---- The process ---- */

/** Where the server listens. */
export type Listen = { readonly fd: number } | { readonly path: string } | { readonly port: number };

/** What the process keeps of work under way: requests, work left for after an answer, the sweep. */
export class Work {
    private readonly under = new Set<Promise<unknown>>();

    /** Keeps `promise` until it settles. Its result and its failure are both let go. */
    keep(promise: Promise<unknown>): void {
        const kept: Promise<unknown> = Promise.resolve(promise)
            .catch(() => undefined)
            .finally(() => this.under.delete(kept));
        this.under.add(kept);
    }

    get size(): number {
        return this.under.size;
    }

    /** Waits until nothing is under way, work started while it waits included, or until `ms` have passed. Says which. */
    async settled(ms: number): Promise<boolean> {
        const end = Date.now() + ms;
        while (this.under.size > 0) {
            const left = end - Date.now();
            if (left <= 0) return false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const late = new Promise<'late'>(done => (timer = setTimeout(() => done('late'), left)));
            const said = await Promise.race([Promise.all([...this.under]), late]);
            clearTimeout(timer);
            if (said === 'late') return this.under.size === 0;
        }
        return true;
    }
}

/** The handler of every request: each is handed to `serve`, which never throws, and its answer written back. */
export function handlerOf(env: HostEnv, work: Work, limits: Limits = LIMITS): (req: IncomingMessage, res: ServerResponse) => void {
    const ctx: HostContext = { waitUntil: promise => work.keep(promise) };
    return (req, res) => {
        res.on('error', () => undefined);
        req.on('error', () => undefined);
        // What is left of a body the door did not read is read and let go once the answer is out.
        res.on('finish', () => setImmediate(() => drain(req, limits.drainBytes)));
        work.keep(
            (async () => {
                let request: Request;
                try {
                    request = requestOf(req);
                } catch {
                    nothing(res);
                    return;
                }
                try {
                    await answer(res, await serve(request, env, ctx, { timed: true }));
                } catch {
                    nothing(res);
                }
            })(),
        );
    };
}

/** What a started guard gives its caller. */
export interface Started {
    readonly server: Server;
    /** Where it listens, in words for its one line. */
    readonly where: string;
    /** Stops it as SIGTERM does, and says whether everything under way ended in time. The database is closed. */
    stop(): Promise<boolean>;
}

export interface StartOptions {
    readonly env: HostEnv;
    readonly db: FileDb;
    readonly listen: Listen;
    readonly limits?: Limits;
    /** Whether the timed sweep runs; it does unless this says no. */
    readonly sweeps?: boolean;
}

/** How long one run of the timed sweep is waited for before the next is armed all the same, in milliseconds. */
export const SWEEP_RUN_MS = 5 * 60_000;
/** When a run did not tell when to come again (it failed, or was not over in time): the next, in seconds. */
export const SWEEP_AGAIN_SEC = SWEEP_EVERY_LEAST;

/** The longest delay a timer holds, in milliseconds: a longer one would fire at once. */
export const TIMER_MOST_MS = 2 ** 31 - 1;

/** The timer of the timed sweep, and how to stop it. */
export interface SweepTimer {
    stop(): void;
}

/**
 * Runs `run` by a timer, one run at a time: the first after `firstMs`, each next after what the last one said. A run
 * that fails, throws, or is not over within `runMs` is followed all the same, after SWEEP_AGAIN_SEC: whatever one run
 * does, the sweep goes on for as long as the timer is not stopped. Every run is handed to `keep`, so that it is waited
 * for when the process stops.
 */
export function sweepTimer(run: () => Promise<SweepTurn>, keep: (work: Promise<unknown>) => void, firstMs = 1000, runMs = SWEEP_RUN_MS): SweepTimer {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number): void => {
        if (!over) timer = setTimeout(tick, Math.min(ms, TIMER_MOST_MS));
    };
    const tick = (): void => {
        timer = undefined;
        if (over) return;
        let ran: Promise<SweepTurn>;
        try {
            ran = Promise.resolve(run());
        } catch {
            arm(SWEEP_AGAIN_SEC * 1000);
            return;
        }
        keep(ran);
        let late: ReturnType<typeof setTimeout> | undefined;
        const timedOut = new Promise<null>(done => (late = setTimeout(() => done(null), Math.min(runMs, TIMER_MOST_MS))));
        void Promise.race([ran.catch(() => null), timedOut]).then(turn => {
            clearTimeout(late);
            // A run that resolved to nothing tells nothing either.
            const told = turn?.againSec;
            const again = typeof told === 'number' && Number.isFinite(told) && told > 0 ? told : SWEEP_AGAIN_SEC;
            arm(again * 1000);
        });
    };
    arm(firstMs);
    return {
        stop() {
            over = true;
            clearTimeout(timer);
        },
    };
}

/** Waits until the server listens; a failure to listen is thrown. */
function listening(server: Server, listen: Listen): Promise<void> {
    return new Promise((done, fail) => {
        const failed = (err: Error): void => fail(err);
        server.once('error', failed);
        const ok = (): void => {
            server.off('error', failed);
            done();
        };
        if ('fd' in listen) server.listen({ fd: listen.fd }, ok);
        else if ('path' in listen) server.listen(listen.path, ok);
        else server.listen(listen.port, '127.0.0.1', ok);
    });
}

/** Whether a process answers on the Unix socket at `path`. */
function answers(path: string): Promise<boolean> {
    return new Promise(done => {
        const socket = connect(path);
        socket.once('connect', () => {
            socket.destroy();
            done(true);
        });
        socket.once('error', () => done(false));
    });
}

/**
 * Makes a Unix socket's path free to listen on: a socket left by a process that ended is removed; a socket some
 * process still answers on, or anything that is not a socket, is not, and the guard does not start.
 */
async function freePath(path: string): Promise<void> {
    let stat;
    try {
        stat = lstatSync(path);
    } catch {
        return;
    }
    if (!stat.isSocket()) throw new Error('The socket path names something else');
    if (await answers(path)) throw new Error('Another process listens on the socket path');
    unlinkSync(path);
}

/** Starts the guard's server, and its timer when it sweeps. */
export async function start(options: StartOptions): Promise<Started> {
    const limits = options.limits ?? LIMITS;
    const work = new Work();
    const env: HostEnv = { ...options.env, DB: options.db };
    const server = createServer(
        {
            maxHeaderSize: limits.headerBytes,
            headersTimeout: limits.headersMs,
            requestTimeout: limits.requestMs,
            keepAliveTimeout: limits.keepAliveMs,
            connectionsCheckingInterval: limits.checkMs,
        },
        handlerOf(env, work, limits),
    );
    // Node's own answers to what it cannot take carry the headers of every answer of the guard.
    server.on('clientError', (err: Error & { code?: string }, socket) => onClientError(err, socket as unknown as RefusedSocket));
    const { listen } = options;
    if ('path' in listen) await freePath(listen.path);
    await listening(server, listen);
    // A socket is made with the process's mask: it is opened here for its owner and group.
    if ('path' in listen) chmodSync(listen.path, 0o660);
    const where = 'fd' in listen ? `the socket handed over (${listen.fd})` : 'path' in listen ? listen.path : `127.0.0.1:${listen.port}`;

    // The timed sweep: one run at a time, the next after what the last one says. The first runs a second after the
    // server listens; `sqlSweep` lets it do nothing if the last was too recent.
    const sweeping = options.sweeps !== false ? sweepTimer(() => sweepOnce(env), w => work.keep(w)) : null;

    let stopped: Promise<boolean> | null = null;
    const stop = (): Promise<boolean> =>
        (stopped ??= (async () => {
            sweeping?.stop();
            server.close();
            server.closeIdleConnections();
            const ended = await work.settled(STOP_MS);
            server.closeAllConnections();
            options.db.close();
            return ended;
        })());
    return { server, where, stop };
}

/* ---- The service manager ---- */

/** How a program is run, as `execFile` runs it: given to `notifierOf` so that a test can see what it is given. */
export type Exec = (file: string, args: readonly string[], options: { readonly env: Record<string, string>; readonly timeout: number }, done: () => void) => unknown;

const EXEC: Exec = (file, args, options, done) => execFile(file, [...args], { env: options.env, timeout: options.timeout }, () => done());

/**
 * How the process tells the service manager `state`: by running its own program, with no more of the environment than
 * that program needs (where to send it, and where programs are); none of the guard's settings goes with it. Whatever it
 * says, or fails at, is let go.
 */
export function notifierOf(source: Environment, exec: Exec = EXEC): (state: string, done?: () => void) => void {
    const env: Record<string, string> = {};
    for (const name of ['NOTIFY_SOCKET', 'PATH'] as const) {
        const value = source[name];
        if (typeof value === 'string') env[name] = value;
    }
    return (state, done = () => undefined) => {
        try {
            exec('systemd-notify', [state], { env, timeout: 5000 }, done);
        } catch {
            done();
        }
    };
}

/** Says, every third of the time the service manager waits, that the process is alive. Never two at once. */
function watchdog(source: Environment, notify: (state: string, done?: () => void) => void): () => void {
    const usec = Number(source.WATCHDOG_USEC ?? '');
    const pid = source.WATCHDOG_PID;
    if (!Number.isSafeInteger(usec) || usec <= 0 || (pid !== undefined && pid !== String(process.pid))) return () => undefined;
    const every = Math.max(1000, Math.floor(usec / 3000));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const ping = (): void => {
        if (over) return;
        notify('WATCHDOG=1', () => {
            if (!over) timer = setTimeout(ping, every);
        });
    };
    timer = setTimeout(ping, every);
    return () => {
        over = true;
        clearTimeout(timer);
    };
}

/** Where to listen, from the environment: the first of the socket handed over, a socket's path, a port. */
export function listenOf(source: Environment): Listen | null {
    if (source.LISTEN_FDS === '1' && (source.LISTEN_PID === undefined || source.LISTEN_PID === String(process.pid))) return { fd: 3 };
    const path = source.GUARD_SOCKET;
    if (typeof path === 'string' && path.length > 0) return { path };
    const port = Number(source.GUARD_PORT ?? '');
    if (Number.isSafeInteger(port) && port > 0 && port < 65536) return { port };
    return null;
}

/**
 * The guard's settings, read once from `source`; the salt is then taken out of it, so that later reads of `source`
 * do not find it and no program the process starts later is handed it. The environment the process was started with
 * is not changed by this.
 */
export function takeSettings(source: Record<string, string | undefined>): HostEnv {
    const env = envOf(source);
    delete source.GUARD_SALT;
    return env;
}

/** The guard as a service: from the environment, until SIGTERM or SIGINT. Says the code to exit with when it cannot start. */
export async function serveMain(source: Environment = process.env): Promise<number> {
    const file = source.GUARD_DB;
    const listen = listenOf(source);
    if (typeof file !== 'string' || file.length === 0 || listen === null) {
        process.stderr.write('guard: GUARD_DB and one of LISTEN_FDS, GUARD_SOCKET or GUARD_PORT are needed\n');
        return 2;
    }
    const env = takeSettings(source as Record<string, string | undefined>);
    let db: FileDb;
    try {
        db = openDb(file);
    } catch {
        process.stderr.write('guard: the database could not be opened\n');
        return 1;
    }
    let started: Started;
    try {
        started = await start({ env, db, listen });
    } catch {
        db.close();
        process.stderr.write('guard: could not listen\n');
        return 1;
    }
    const watched = typeof source.NOTIFY_SOCKET === 'string' && source.NOTIFY_SOCKET.length > 0;
    let unwatch: () => void = () => undefined;
    if (watched) {
        const notify = notifierOf(source);
        notify('READY=1');
        unwatch = watchdog(source, notify);
    }
    process.stdout.write(`guard: listening on ${started.where}, commit ${env.GUARD_COMMIT ?? 'unknown'}\n`);
    // A second signal while it stops changes nothing: it is stopping already.
    const end = (): void => {
        unwatch();
        void started.stop().then(ended => {
            process.stdout.write(`guard: stopped${ended ? '' : ', some work cut short'}\n`);
            process.exit(0);
        });
    };
    process.on('SIGTERM', end);
    process.on('SIGINT', end);
    return 0;
}
