/*
 * `a10`: a measure of the host under set loads. It runs the guard's own `serve`, its rules and its database adapters,
 * in this one process, over a NEW database file made by `db.ts` with the settings the service runs with (every
 * commit on the disk), and times what the guard does under a few loads, each the same work on every run:
 *
 *  1. Small commits one after another, through the database's own `batch`: what one write that is on the disk
 *     before it is told done costs here. The guard's rules are not in it.
 *  2. A draw: as many networks as there are seats enter the window of a set time at once, and then read the draw.
 *  3. Names taken ahead of a set time, one after another, and then all of them asking at once at the end of the
 *     window, when the draw is read.
 *  4. One big link: it is taken, its payment read, and then every one of its gifts is asked for by a network of its
 *     own, all at once.
 *  5. The timed sweep (`sweepOnce`) over many payments and records, written straight into the tables beforehand:
 *     one run, and then the runs that read every slice of the payments once.
 *
 * Requests are made as the page makes them and handed to `serve`, as the service hands them; no socket is opened,
 * so neither the network nor the reading of a request off a connection is in the figures. Each request starts on a
 * turn of the event loop of its own, as requests reach the service one event at a time. The database answers within
 * the turn, so a crowd is served one ask after another: its time in all is about what the last of a crowd that
 * came together waits, and the median is what one ask costs. Those told "try again" ask again at once; the time a
 * page waits between two tries is not in the figures. The chain is a pretend one that reaches no network: every
 * place holds a gift, and every payment named is final and pays every gift of its link and the server's fee. The
 * inputs come from a fixed seed, so that two runs do the same work; the guard's own chance (the order of a link's
 * gifts, a draw) is its own, as on the service.
 *
 * It prints one table: for each load, how many operations, their time in all, and the median, the 95th part and the
 * longest of one; how many were told "try again"; and the longest the event loop was held at once. Nothing of any
 * request is printed. The database is left where it was made, with every record the loads made in it.
 *
 * It refuses to run unless `GUARD_DB` names a file that is not there yet and no `GUARD_MODE` is set, so that it can
 * never be pointed at the database of a guard that runs.
 */
import { existsSync } from 'node:fs';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { FEE_BIG_SATS, PROJECT_PKH_HEX } from '../fee';
import type { Chain, Place, TxOutput, TxRead } from '../ports';
import { kept, serve, sweepOnce, type HostEnv, type Kept } from '../host/serve';
import { b64, proofHash } from '../wire';
import { openDb, type FileDb } from './db';
import type { Environment } from './env';

/* ---- The loads ---- */

/** How big each load is. `--quick` takes a tenth of each, or as near as a load allows. */
export interface Sizes {
    readonly commits: number;
    readonly drawSeats: number;
    readonly checkins: number;
    /** More than a hundred: a link of a hundred gifts or fewer is not a big link. */
    readonly bigGifts: number;
    readonly funds: number;
    readonly records: number;
}

export const FULL: Sizes = { commits: 200, drawSeats: 300, checkins: 1000, bigGifts: 1000, funds: 200_000, records: 20_000 };
export const QUICK: Sizes = { commits: 20, drawSeats: 30, checkins: 100, bigGifts: 110, funds: 20_000, records: 2_000 };

/** The gifts of the links that hold a draw: as many as a link with a window may hold. */
const DRAW_GIFTS = 100;
/** The share of the payments written for the sweep that belong to no record, which the sweep removes. */
const ORPHANS_IN = 100;
/** The most tries one asker makes before the load is told unfinished. */
const TRIES_MOST = 40;
/** The most runs of the sweep for one pass of every slice. */
const PASS_RUNS_MOST = 2048;

/** The host the requests are sent to. It names nothing outside this process. */
const HOST = 'a10.invalid';
const ORIGIN = `https://${HOST}`;
/** The time the loads start at, in whole seconds: a whole minute, the same on every run. */
const START = 1_800_000_000;
/** The seed of every input. */
const SEED = 20261221;
/** The sweep's interval, as the service sets it. */
const SWEEP_EVERY = 60;

/* ---- Inputs from a fixed seed ---- */

/** Numbers from a fixed seed: the same sequence on every run. */
function seeded(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

interface Inputs {
    bytes(n: number): Uint8Array;
    hex(n: number): string;
}

function inputs(seed: number): Inputs {
    const next = seeded(seed);
    const bytes = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => Math.floor(next() * 256));
    return { bytes, hex: n => Buffer.from(bytes(n)).toString('hex') };
}

/** A link as the giver's page sends it, with what its receivers and the payment need kept beside it. */
interface Made {
    readonly lid: string;
    readonly kProof: string;
    readonly places: readonly string[];
    readonly body: Record<string, unknown>;
}

function madeLink(src: Inputs, gifts: number, rule: Record<string, unknown>): Made {
    const kProof = src.bytes(32);
    const places = Array.from({ length: gifts }, () => b64(src.bytes(20)));
    const lid = b64(src.bytes(16));
    const body = {
        lid,
        kHash: b64(proofHash(kProof)),
        pwHash: b64(proofHash(src.bytes(32))),
        giverHash: b64(proofHash(src.bytes(32))),
        rule,
        gifts: places.map(pkh => ({ sealed: b64(src.bytes(60)), pkh })),
    };
    return { lid, kProof: b64(kProof), places, body };
}

/** The name of seat number `n` of a load: 16 bytes. */
function seatOf(load: number, n: number): string {
    const bytes = new Uint8Array(16);
    bytes[0] = 0xa1;
    bytes[1] = load;
    bytes[13] = (n >> 16) & 0xff;
    bytes[14] = (n >> 8) & 0xff;
    bytes[15] = n & 0xff;
    return b64(bytes);
}

/*
 * The addresses of the loads are made up, from the ranges set aside for documentation and tests (198.18.0.0/15 for
 * the askers; 192.0.2.0/24, 198.51.100.0/24 and 203.0.113.0/24 for the givers). They only name an asker to the guard
 * inside this process; nothing is sent to them.
 */

/** Askers per load: each load has a block of its own. */
const ASKERS_MOST = 4096;
/** The address of asker number `n` of a load: each a network of its own. */
export function addressOf(load: number, n: number): string {
    const at = load * ASKERS_MOST + n;
    if (!Number.isSafeInteger(at) || n < 0 || n >= ASKERS_MOST || load < 0 || at >= 1 << 17) throw new Error('a10: no address for this asker');
    return `198.${18 + (at >> 16)}.${(at >> 8) & 0xff}.${at & 0xff}`;
}
const GIVER_BLOCKS = ['192.0.2', '198.51.100', '203.0.113'];
/** The address of the giver of link number `n`. */
export function giverOf(n: number): string {
    const block = GIVER_BLOCKS[n >> 8];
    if (!Number.isSafeInteger(n) || n < 0 || block === undefined) throw new Error('a10: no address for this giver');
    return `${block}.${n & 0xff}`;
}

/* ---- The pretend chain ---- */

const placeBytes = (pkh: string): Uint8Array => new Uint8Array(Buffer.from(pkh, 'base64url'));
const PROJECT = new Uint8Array(Buffer.from(PROJECT_PKH_HEX, 'hex'));

/**
 * A chain that reaches no network: every place holds a gift, and a payment named by a link (`pay`) is final, pays
 * every gift of that link, and pays the server's fee for a big link.
 */
function pretendChain(): Chain & { pay(txid: string, places: readonly string[]): void } {
    const paid = new Map<string, readonly string[]>();
    const outputs = (txid: string): TxOutput[] | null => {
        const places = paid.get(txid);
        if (places === undefined) return null;
        return [...places.map(pkh => ({ pkh: placeBytes(pkh), spent: false, sats: 1_000_000n, token: false })), { pkh: PROJECT, spent: false, sats: BigInt(FEE_BIG_SATS), token: false }];
    };
    return {
        pay: (txid, places) => void paid.set(txid, places),
        at: async (): Promise<Place> => ({ sats: 1_000_000n, token: false }),
        spentOf: async txid => outputs(txid) ?? 'unknown',
        tx: async (txid): Promise<TxRead | 'unknown'> => {
            const outs = outputs(txid);
            return outs === null ? 'unknown' : { final: true, outputs: outs };
        },
    };
}

/* ---- Timing ---- */

/** One row of the table. */
export interface Row {
    readonly load: string;
    readonly count: number;
    readonly totalMs: number;
    readonly medianMs: number;
    readonly p95Ms: number;
    readonly maxMs: number;
    /** Answers "try again", each asked again. */
    readonly busy: number;
    /** The longest the event loop was held at once while the load ran, in milliseconds. */
    readonly loopMs: number;
    /** Whether every operation of the load got the answer it waited for. */
    readonly done: boolean;
}

/** The value at the part `p` (0 to 1) of times put in order. */
function partOf(sorted: readonly number[], p: number): number {
    if (sorted.length === 0) return 0;
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

/**
 * One turn of the event loop. Requests reach the service one event at a time, so each operation of a load starts on
 * a turn of its own, and the event loop's own timer, which measures how long it is held, can run between two.
 */
const turn = (): Promise<void> => new Promise(done => setImmediate(done));

/** Runs `work`, which tells the time of each of its operations, and makes its row. */
async function timed(load: string, work: (times: number[]) => Promise<{ busy: number; done: boolean }>): Promise<Row> {
    const loop = monitorEventLoopDelay({ resolution: 1 });
    const times: number[] = [];
    loop.enable();
    // The event loop's timer has started before the load does, and runs once more after it: its last stretch is
    // measured then.
    const pause = (): Promise<void> => new Promise(done => setTimeout(done, 5));
    await pause();
    const from = performance.now();
    const { busy, done } = await work(times);
    const totalMs = performance.now() - from;
    await pause();
    loop.disable();
    const sorted = [...times].sort((a, b) => a - b);
    return {
        load,
        count: times.length,
        totalMs,
        medianMs: partOf(sorted, 0.5),
        p95Ms: partOf(sorted, 0.95),
        maxMs: sorted.length === 0 ? 0 : sorted[sorted.length - 1]!,
        busy,
        loopMs: loop.max / 1e6,
        done,
    };
}

/* ---- The guard in this process ---- */

interface Here {
    readonly db: FileDb;
    readonly env: HostEnv;
    readonly chain: ReturnType<typeof pretendChain>;
    readonly clock: { t: number; now(): number };
    readonly kept: Kept;
    /** What a request left for after its answer. */
    readonly later: Promise<unknown>[];
    readonly src: Inputs;
    /** How many links were made, for a giver's network of each. */
    links: number;
}

/** One request to the guard, as the page sends it, and its answer as the page reads it. */
async function say(here: Here, op: string, body: unknown, address: string): Promise<Record<string, unknown>> {
    const request = new Request(`${ORIGIN}/api/guard/${op}`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': address },
        body: JSON.stringify(body),
    });
    const response = await serve(request, here.env, { waitUntil: p => void here.later.push(p) }, { chain: here.chain, clock: here.clock, kept: here.kept, timed: true });
    if (response.status !== 200) throw new Error(`a10: the guard answered ${response.status}`);
    return (await response.json()) as Record<string, unknown>;
}

const isBusy = (a: Record<string, unknown>): boolean => a.refused === 'busy';

/** A new link, paid by one payment, taken by the guard; its time is told when `times` is given. */
async function take(here: Here, gifts: number, rule: Record<string, unknown>, times?: number[]): Promise<Made> {
    const link = madeLink(here.src, gifts, rule);
    const txid = here.src.hex(32);
    here.chain.pay(txid, link.places);
    const giver = giverOf(++here.links);
    for (let i = 0; i < TRIES_MOST; i++) {
        await turn();
        const from = performance.now();
        const said = await say(here, 'new', { ...link.body, txids: [txid] }, giver);
        times?.push(performance.now() - from);
        if (said.ok === true) return link;
        if (!isBusy(said)) throw new Error(`a10: a new link was refused (${String(said.refused)})`);
    }
    throw new Error('a10: a new link was not taken');
}

/**
 * Everyone asks at once, each on a turn of the event loop right after the one before; whoever is told "try again"
 * asks again with the others who were, in the same way. Each ask's time is told, from its start to its answer; `ok`
 * says whether an answer is the one the asker waited for.
 */
async function crowd(here: Here, load: number, link: Made, people: number, extra: Record<string, unknown>, times: number[], ok: (a: Record<string, unknown>) => boolean): Promise<{ busy: number; done: boolean }> {
    let waiting = Array.from({ length: people }, (_, i) => i);
    let busy = 0;
    for (let tries = 0; waiting.length > 0 && tries < TRIES_MOST; tries++) {
        const asked: Promise<Record<string, unknown>>[] = [];
        for (const n of waiting) {
            asked.push(
                (async () => {
                    const from = performance.now();
                    const said = await say(here, 'ask', { lid: link.lid, kProof: link.kProof, seat: seatOf(load, n), ...extra }, addressOf(load, n));
                    times.push(performance.now() - from);
                    return said;
                })(),
            );
            // Each arrives on a turn of its own, before the others have their answers.
            await turn();
        }
        const answers = await Promise.all(asked);
        const again: number[] = [];
        answers.forEach((a, at) => {
            if (isBusy(a)) {
                busy++;
                again.push(waiting[at]!);
            } else if (!ok(a)) throw new Error('a10: an ask was answered otherwise than a guard answers it');
        });
        waiting = again;
    }
    return { busy, done: waiting.length === 0 };
}

/** What is left for after the answers, done before the next load starts. */
async function settle(here: Here): Promise<void> {
    while (here.later.length > 0) await Promise.allSettled(here.later.splice(0));
}

/* ---- Each load ---- */

/** 1. Small commits, one after another, each its own transaction on the disk. */
function commits(here: Here, n: number): Promise<Row> {
    return timed('commit', async times => {
        for (let i = 0; i < n; i++) {
            await turn();
            const from = performance.now();
            // A count that ends at once: the sweep removes it.
            await here.db.batch([here.db.prepare('INSERT INTO marks (key, n, ends) VALUES (?1, 1, ?2) ON CONFLICT (key) DO UPDATE SET n = n + 1').bind(`a10:${i}`, here.clock.now())]);
            times.push(performance.now() - from);
        }
        return { busy: 0, done: true };
    });
}

/** The first whole minute from `t`: a set time is one. */
const minuteAfter = (t: number): number => Math.ceil(t / 60) * 60;

/** The rule of a link with a draw at the set time `t`: one gift to a network. */
const drawRule = (t: number, early?: number): Record<string, unknown> => ({ v: 1, when: { kind: 'at', t }, windowSec: 30, perNet: 1, password: false, ...(early !== undefined ? { early } : {}) });

const waitsOrGift = (a: Record<string, unknown>): boolean => 'wait' in a || 'gift' in a || 'none' in a;

/** 2. A draw: every seat enters at once in the window, then every seat reads the draw at once. */
async function draw(here: Here, seats: number): Promise<Row[]> {
    const t = minuteAfter(here.clock.now() + 3600);
    const link = await take(here, DRAW_GIFTS, drawRule(t));
    here.clock.t = t + 1;
    const enter = await timed('draw: enter', times => crowd(here, 2, link, seats, {}, times, waitsOrGift));
    await settle(here);
    here.clock.t = t + 30;
    const read = await timed('draw: read', times => crowd(here, 2, link, seats, {}, times, waitsOrGift));
    await settle(here);
    return [enter, read];
}

/** 3. Names taken ahead, one after another, then all of them at once when the draw is read. */
async function checkins(here: Here, n: number): Promise<Row[]> {
    const t = minuteAfter(here.clock.now() + 7200);
    const link = await take(here, DRAW_GIFTS, drawRule(t, 3600));
    here.clock.t = t - 3600 + 60;
    const ahead = await timed('check-in: ahead', async times => {
        let busy = 0;
        for (let i = 0; i < n; i++) {
            for (let tries = 0; ; tries++) {
                await turn();
                const from = performance.now();
                const said = await say(here, 'ask', { lid: link.lid, kProof: link.kProof, seat: seatOf(3, i), checkin: true }, addressOf(3, i));
                times.push(performance.now() - from);
                if (!isBusy(said)) {
                    if (!('wait' in said)) throw new Error('a10: a name taken ahead was answered otherwise than a guard answers it');
                    break;
                }
                busy++;
                if (tries + 1 >= TRIES_MOST) return { busy, done: false };
            }
            // One a second, as names come in over the span.
            if (i % 10 === 9) here.clock.t++;
        }
        return { busy, done: true };
    });
    await settle(here);
    here.clock.t = t + 30;
    const read = await timed('check-in: draw read', times => crowd(here, 3, link, n, {}, times, waitsOrGift));
    await settle(here);
    return [ahead, read];
}

/** 4. A big link: taken, then all its gifts asked for at once, each by a network of its own. */
async function big(here: Here, gifts: number): Promise<Row[]> {
    let link: Made | null = null;
    const made = await timed('big link: new', async times => {
        link = await take(here, gifts, { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 1, password: false }, times);
        return { busy: times.length - 1, done: true };
    });
    await settle(here);
    const handed = await timed('big link: asks', times => crowd(here, 4, link!, gifts, {}, times, a => 'gift' in a));
    await settle(here);
    return [made, handed];
}

/** 5. The sweep over many payments and records, written straight into the tables. */
async function sweeps(here: Here, file: string, size: Sizes): Promise<Row[]> {
    const raw = new DatabaseSync(file);
    try {
        raw.exec('BEGIN IMMEDIATE');
        const made = Number((raw.prepare("SELECT v FROM meta WHERE k = 'made'").get() as { v: number }).v);
        // What is left of ended links, made now: each keeps its name and its payments until the record goes.
        const record = raw.prepare('INSERT INTO links (lid, version, data, made, tidy, num, live) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)');
        const fund = raw.prepare('INSERT INTO funds (txid, lid) VALUES (?1, ?2)');
        const data = JSON.stringify({ v: 1, left: here.src.hex(1000) });
        const lids: string[] = [];
        for (let i = 0; i < size.records; i++) {
            const lid = b64(here.src.bytes(16));
            lids.push(lid);
            record.run(lid, Date.now(), data, here.clock.now(), here.clock.now() + 30 * 86400, made + i + 1);
        }
        for (let i = 0; i < size.funds; i++) fund.run(here.src.hex(32), i % ORPHANS_IN === 0 ? b64(here.src.bytes(16)) : lids[i % lids.length]!);
        raw.prepare("UPDATE meta SET v = v + ?1 WHERE k IN ('made', 'ended')").run(size.records);
        raw.exec('COMMIT');
    } catch (err) {
        if (raw.isTransaction) raw.exec('ROLLBACK');
        throw err;
    } finally {
        raw.close();
    }
    const run = async (times: number[]): Promise<void> => {
        await turn();
        here.clock.t += SWEEP_EVERY;
        const from = performance.now();
        await sweepOnce(here.env, { chain: here.chain, clock: here.clock, kept: here.kept });
        times.push(performance.now() - from);
    };
    const slice = async (): Promise<number> => {
        const rows = (await here.db.prepare("SELECT v FROM meta WHERE k = 'funds'").all()).results as { v?: unknown }[];
        return Number(rows[0]?.v ?? 0);
    };
    const one = await timed('sweep: one run', async times => {
        await run(times);
        return { busy: 0, done: true };
    });
    const pass = await timed('sweep: every slice', async times => {
        // From where the one run left it, until the slice it reads next has come round to the same again.
        const first = await slice();
        let moved = false;
        while (times.length < PASS_RUNS_MOST) {
            await run(times);
            const now = await slice();
            if (now !== first) moved = true;
            else if (moved) return { busy: 0, done: true };
        }
        return { busy: 0, done: false };
    });
    return [one, pass];
}

/* ---- The table ---- */

const ms = (n: number): string => (n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : n.toFixed(0));

export function tableOf(rows: readonly Row[]): string {
    const head = ['load', 'count', 'total ms', 'median ms', 'p95 ms', 'max ms', 'try again', 'loop held ms', 'finished'];
    const lines = rows.map(r => [r.load, String(r.count), ms(r.totalMs), ms(r.medianMs), ms(r.p95Ms), ms(r.maxMs), String(r.busy), ms(r.loopMs), r.done ? 'yes' : 'NO']);
    const widths = head.map((h, i) => Math.max(h.length, ...lines.map(l => l[i]!.length)));
    const line = (cells: readonly string[]): string => cells.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join('  ');
    return [line(head), line(widths.map(w => '-'.repeat(w))), ...lines.map(line)].join('\n') + '\n';
}

/* ---- The command ---- */

const USAGE = 'usage: GUARD_DB=<new file> guard a10 [--quick]\n';

/**
 * Runs every load over a new database at `GUARD_DB`, prints the table, and leaves the database. Says the code to
 * exit with: 2 when it is not used as it is meant to be, 1 when it refuses or a load could not be run.
 */
export async function a10Main(source: Environment, args: readonly string[], write: (text: string) => void = text => void process.stdout.write(text)): Promise<number> {
    const quick = args.length === 1 && args[0] === '--quick';
    if (args.length > 1 || (args.length === 1 && !quick)) {
        process.stderr.write(USAGE);
        return 2;
    }
    if (source.GUARD_MODE !== undefined) {
        process.stderr.write('guard a10: GUARD_MODE is set; this runs only where no guard is set to run\n');
        return 1;
    }
    const file = source.GUARD_DB;
    if (typeof file !== 'string' || file.length === 0 || existsSync(file) || existsSync(`${file}-wal`) || existsSync(`${file}-shm`) || existsSync(`${file}-journal`)) {
        process.stderr.write('guard a10: GUARD_DB must name a file that is not there yet\n');
        return 1;
    }
    const size = quick ? QUICK : FULL;
    const db = openDb(file);
    const clock = {
        t: START,
        now(): number {
            return this.t;
        },
    };
    const src = inputs(SEED);
    const here: Here = {
        db,
        // The guard's settings for this run alone, never read from the environment: a salt of its own, big links on.
        env: { DB: db, GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: Buffer.from(src.bytes(32)).toString('base64'), GUARD_BIG_MOST: '10', GUARD_SWEEP_EVERY: String(SWEEP_EVERY) },
        chain: pretendChain(),
        clock,
        kept: kept(),
        later: [],
        src,
        links: 0,
    };
    const rows: Row[] = [];
    try {
        rows.push(await commits(here, size.commits));
        rows.push(...(await draw(here, size.drawSeats)));
        rows.push(...(await checkins(here, size.checkins)));
        rows.push(...(await big(here, size.bigGifts)));
        rows.push(...(await sweeps(here, file, size)));
        await settle(here);
    } catch (err) {
        process.stderr.write(`guard a10: a load could not be run: ${err instanceof Error && err.message.startsWith('a10:') ? err.message.slice(5) : 'it failed'}\n`);
        return 1;
    } finally {
        db.close();
    }
    write(tableOf(rows));
    const check = new DatabaseSync(file, { readOnly: true });
    try {
        const whole = check.prepare('PRAGMA integrity_check').all();
        const left = check.prepare('SELECT count(*) AS n, coalesce(max(json_array_length(data, \'$.sealed\')), 0) AS most FROM links WHERE live = 2').get() as { n: number; most: number };
        write(`database: ${whole.length === 1 && whole[0]!.integrity_check === 'ok' ? 'whole' : 'NOT WHOLE'}; left at GUARD_DB with ${left.n} big link(s), the biggest of ${left.most} gifts\n`);
    } finally {
        check.close();
    }
    return rows.every(r => r.done) ? 0 : 1;
}
