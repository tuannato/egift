// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import * as proto from 'chronik-client/dist/proto/chronik';
import schema from './schema.sql?raw';
import { CHRONIK_HOSTS } from '../../../src/core/chain/hosts';
import type { Rule } from '../../../src/core/guard/rule';
import { failoverMemory } from '../failover';
import { CHAIN_TRIES, EMPTY_SEC, KEEP_SEC, KEEP_UNFUNDED_SEC, STORE_MS, type Answer } from '../guard';
import { RULE, T0, link, seat, txid, type TestLink } from '../testkit';
import { unb64 } from '../wire';
import { BIG_MOST_DEFAULT, FETCHES_MOST, SQL_MOST_LEAST, SWEEP_EVERY, SWEEP_EVERY_LEAST, SWEEP_NEEDS, SWEEP_ONE_IN, TIDY_MOST, TIDY_SQL_NEEDS, FEE_MOST_XEC, chainOver, countedFetch, kept, serve, settingsOf, soonOf, sweepOnce, type Kept, type SweepTurn, type Db, type DbResult, type DbStatement, type HostEnv, type ServeOptions } from './serve';
import { CALLS_MOST, LINKS_MOST, ROWS_MOST, SQL_CALLS_MOST, TIDY_FIRST_SEC } from './sql';

/*
 * The hosted guard as the platform calls it: real requests in, real answers out, the real guard between, over a
 * database that is the SQLite built into Node behind the shapes of the platform's own, and a chain whose nodes are
 * a `fetch` made up here.
 */

const HOST = 'gift.example';
const ORIGIN = `https://${HOST}`;
const SALT = Buffer.alloc(32, 9).toString('base64');
const BUSY = { refused: 'busy' };

const turn = (): Promise<void> => new Promise(done => setTimeout(done, 0));

/* ---- The database ---- */

interface FakeDb extends Db {
    readonly sqlite: DatabaseSync;
    /** How many calls were made (a batch is one). */
    calls: number;
    /** Every call fails while this is set, with the text a database might say. */
    broken: boolean;
    /** Every call waits for this before it runs, while it is set. */
    gate: Promise<void> | null;
}

/** The text a failing database says here: no answer may carry any of it. */
const DB_SAYS = 'D1_ERROR: near "links": no such table (lid = secret-name)';

/**
 * The platform's database, imitated: `prepare(sql).bind(...values)`, a statement's `all()` giving `{ results }`,
 * and `batch` running its statements as one transaction. Every call takes a turn, so that requests made at once
 * are truly under way together.
 */
function database(): FakeDb {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(schema);
    const run = (sql: string, values: readonly unknown[]): DbResult => ({ results: sqlite.prepare(sql).all(...(values as (string | number)[])) });
    const before = async (): Promise<void> => {
        self.calls++;
        await turn();
        if (self.gate) await self.gate;
        if (self.broken) throw new Error(DB_SAYS);
    };
    interface Made extends DbStatement {
        readonly sql: string;
        readonly values: readonly unknown[];
    }
    const made = (sql: string, values: readonly unknown[]): Made => ({
        sql,
        values,
        bind: (...next: unknown[]) => made(sql, next),
        async all() {
            await before();
            return run(sql, values);
        },
    });
    const self: FakeDb = {
        sqlite,
        calls: 0,
        broken: false,
        gate: null,
        prepare: sql => made(sql, []),
        async batch(statements) {
            await before();
            sqlite.exec('BEGIN');
            try {
                const out = (statements as Made[]).map(s => run(s.sql, s.values));
                sqlite.exec('COMMIT');
                return out;
            } catch (err) {
                sqlite.exec('ROLLBACK');
                throw err;
            }
        },
    };
    return self;
}

/** One number read straight from the database, for a test. */
function numberIn(db: FakeDb, sql: string, ...values: (string | number)[]): number | null {
    const row = db.sqlite.prepare(sql).get(...values) as Record<string, unknown> | undefined;
    return row ? Number(Object.values(row)[0]) : null;
}

/* ---- The chain ---- */

const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const scriptOf = (pkhHex: string): Uint8Array => Uint8Array.from(Buffer.from(`76a914${pkhHex}88ac`, 'hex'));
const idOf = (id: string): Uint8Array => Uint8Array.from(Buffer.from(id, 'hex').reverse());
/** A place as the chain names it, from the name the guard's bodies give it. */
const placeHex = (pkh: string): string => hexOf(unb64(pkh, 20)!);

/**
 * The nodes, made up: what each place holds, and which transaction paid which places. Every node says the same,
 * but for those a test names: a node that is `down` answers with an error, and one that is `behind` has seen no
 * coin and no transaction yet.
 */
class Nodes {
    private readonly coins = new Map<string, bigint>();
    private readonly txs = new Map<string, string[]>();
    readonly urls: string[] = [];
    readonly down = new Set<string>();
    readonly behind = new Set<string>();

    fund(pkhs: readonly string[], sats = 100_000n): void {
        for (const p of pkhs) this.coins.set(placeHex(p), sats);
    }

    /** One transaction pays the places; its first output pays no place at all. */
    pay(id: string, pkhs: readonly string[]): void {
        this.txs.set(id, pkhs.map(placeHex));
        this.fund(pkhs);
    }

    readonly fetch = (async (url: string): Promise<Response> => {
        this.urls.push(url);
        await turn();
        const host = CHRONIK_HOSTS.find(h => url.startsWith(`${h}/`));
        if (host !== undefined && this.down.has(host)) return new Response('', { status: 500 });
        const late = host !== undefined && this.behind.has(host);
        const said = (bytes: Uint8Array): Response => new Response(bytes as unknown as BodyInit, { status: 200, headers: { 'content-type': 'application/x-protobuf' } });
        const place = /\/script\/p2pkh\/([0-9a-f]{40})\/utxos$/.exec(url);
        if (place) {
            const sats = late ? undefined : this.coins.get(place[1]!);
            const utxos = sats === undefined ? [] : [{ outpoint: { txid: idOf('ab'.repeat(32)), outIdx: 1 }, blockHeight: 800000, sats, isFinal: true }];
            return said(proto.ScriptUtxos.encode(proto.ScriptUtxos.fromPartial({ script: scriptOf(place[1]!), utxos })).finish());
        }
        const tx = /\/tx\/([0-9a-f]{64})$/.exec(url);
        const paid = tx && !late ? this.txs.get(tx[1]!) : undefined;
        if (!tx || !paid) return new Response('', { status: 404 });
        const outputs = [{ sats: 0n, outputScript: Uint8Array.from([0x6a]) }, ...paid.map(p => ({ sats: 100_000n, outputScript: scriptOf(p) }))];
        return said(proto.Tx.encode(proto.Tx.fromPartial({ txid: idOf(tx[1]!), version: 2, outputs, lockTime: 0, size: 300 })).finish());
    }) as unknown as typeof fetch;
}

/* ---- The world of one test ---- */

interface World {
    readonly db: FakeDb;
    readonly nodes: Nodes;
    readonly clock: { t: number; now(): number };
    readonly env: { -readonly [K in keyof HostEnv]: HostEnv[K] };
    /** What was handed to the platform to outlive an answer. */
    readonly waited: Promise<unknown>[];
    /** What is kept between this world's requests. */
    readonly kept: Kept;
    /** Whether a request tries the sweep; never, unless a test says so. */
    sweeps: () => boolean;
    post(op: string, body: unknown, address?: string | null, more?: Partial<ServeOptions>): Promise<Response>;
    /** The answer's body of a POST that must be answered 200. */
    say(op: string, body: unknown, address?: string | null): Promise<Answer>;
}

function request(op: string, body: unknown, address: string | null = '203.0.113.7', headers: Record<string, string> = {}): Request {
    const all: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json', ...headers };
    if (address !== null) all['cf-connecting-ip'] = address;
    return new Request(`${ORIGIN}/api/guard/${op}`, { method: 'POST', headers: all, body: JSON.stringify(body) });
}

function world(env: Partial<HostEnv> = {}): World {
    const db = database();
    const nodes = new Nodes();
    const clock = {
        t: T0,
        now(): number {
            return this.t;
        },
    };
    const waited: Promise<unknown>[] = [];
    // What a real isolate keeps between requests is this world's own.
    const state = kept();
    const w: World = {
        kept: state,
        db,
        nodes,
        clock,
        env: { DB: db, GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: SALT, ...env },
        waited,
        sweeps: () => false,
        post: (op, body, address, more = {}) => serve(request(op, body, address), w.env, { waitUntil: p => void waited.push(p) }, { fetch: nodes.fetch, clock, sweeps: () => w.sweeps(), kept: state, unpaidNew: true, ...more }),
        async say(op, body, address) {
            const res = await w.post(op, body, address);
            expect(res.status).toBe(200);
            return (await res.json()) as Answer;
        },
    };
    return w;
}

/** The address of caller number `n`: each its own network. */
const address = (n: number): string => `198.51.${Math.floor(n / 250)}.${(n % 250) + 1}`;

const askBody = (l: TestLink, seatNo: number): Record<string, unknown> => ({ lid: l.lid, kProof: l.kProof, seat: seat(seatNo) });
const giftOf = (a: Answer): number => ('gift' in a ? a.gift.i : -1);

/** A link the guard holds, with coins at the places named (all of them when none are). */
async function held(w: World, n: number, rule: Rule = RULE, paid?: (l: TestLink) => string[], from?: string): Promise<TestLink> {
    const l = await link(n, rule);
    expect(await w.say('new', l.body, from)).toEqual({ ok: true });
    w.nodes.fund(paid ? paid(l) : l.pkh);
    return l;
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('a link from its making to its end, through the door', () => {
    it('is made, looked at, shown paid, hands each seat its own gift and the same seat the same gift, and is dropped', async () => {
        const w = world();
        const l = await link(3);
        const never = await w.say('look', { lid: l.lid });
        expect(never).toEqual({ refused: 'unknown' });

        expect(await w.say('new', l.body)).toEqual({ ok: true });
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(1);
        expect(await w.say('look', { lid: l.lid })).toMatchObject({ look: {} });

        w.nodes.pay(txid(7), l.pkh);
        expect(await w.say('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(7)] })).toEqual({ ok: true });
        expect(w.nodes.urls.some(u => u.endsWith(`/tx/${txid(7)}`))).toBe(true);

        const first = await w.say('ask', askBody(l, 1), address(1));
        expect(giftOf(first)).toBeGreaterThanOrEqual(0);
        if (!('gift' in first)) throw new Error('no gift');
        expect(first.gift.sealed).toBe(l.body.gifts[first.gift.i]!.sealed);
        // The same seat, a request later: a guard made anew reads the same record, and says the same.
        expect(giftOf(await w.say('ask', askBody(l, 1), address(1)))).toBe(first.gift.i);
        const second = await w.say('ask', askBody(l, 2), address(2));
        expect(giftOf(second)).toBeGreaterThanOrEqual(0);
        expect(giftOf(second)).not.toBe(first.gift.i);
        // A wrong proof is handed nothing.
        expect(giftOf(await w.say('ask', { ...askBody(l, 3), kProof: l.pwProof }, address(3)))).toBe(-1);

        expect(await w.say('drop', { lid: l.lid, giverProof: l.giverProof })).toEqual({ ok: true });
        expect(await w.say('look', { lid: l.lid })).toEqual(never);
        expect(giftOf(await w.say('ask', askBody(l, 1), address(1)))).toBe(-1);
        expect(w.waited).toHaveLength(0);
    });

    it('asks the nodes of the page\'s own list, through the platform\'s fetch, when it is given no other chain', async () => {
        const w = world();
        const l = await held(w, 2);
        vi.stubGlobal('fetch', w.nodes.fetch);
        w.nodes.urls.length = 0;
        const res = await serve(request('ask', askBody(l, 1)), w.env, { waitUntil: () => undefined }, { clock: w.clock, sweeps: () => false });
        expect(giftOf((await res.json()) as Answer)).toBeGreaterThanOrEqual(0);
        expect(w.nodes.urls.length).toBeGreaterThan(0);
        for (const url of w.nodes.urls) expect(CHRONIK_HOSTS.some(h => url.startsWith(`${h}/script/p2pkh/`))).toBe(true);
    });
});

describe('a crowd', () => {
    const T = T0 + 60;
    const WIN = 30;
    const DRAW: Rule = { ...RULE, when: { kind: 'at', t: T }, windowSec: WIN };

    it('enters a window at once, the window is closed by a later ask, and exactly as many win as there are gifts', async () => {
        const w = world();
        const l = await held(w, 3, DRAW);
        const crowd = Array.from({ length: 40 }, (_, i) => i + 1);
        w.clock.t = T + 1;
        const entered = await Promise.all(crowd.map(s => w.say('ask', askBody(l, s), address(s))));
        for (const a of entered) expect(a).toEqual({ wait: T + WIN, draw: true });
        expect(numberIn(w.db, 'SELECT count(*) FROM entries WHERE lid = ?1', l.lid)).toBe(40);

        w.clock.t = T + WIN + 5;
        // One who was never in the window comes first: the draw is made, and is not theirs.
        expect(giftOf(await w.say('ask', askBody(l, 99), address(99)))).toBe(-1);
        const after = await Promise.all(crowd.map(s => w.say('ask', askBody(l, s), address(s))));
        // Asked once more, one after another, every seat has its answer: three hold a gift, each its own.
        const settled: number[] = [];
        for (const s of crowd) settled.push(giftOf(await w.say('ask', askBody(l, s), address(s))));
        const won = settled.filter(i => i >= 0);
        expect(won).toHaveLength(3);
        expect(new Set(won).size).toBe(3);
        // What the crowd was told at once agrees with it: a gift only to its holder, and "try again" at the worst.
        after.forEach((a, at) => {
            if ('gift' in a) expect(a.gift.i).toBe(settled[at]);
            else if (settled[at]! >= 0) expect(a).toEqual(BUSY);
        });
        expect(after.filter(a => 'gift' in a).length).toBeGreaterThan(0);
    });

    it('of thirty asking at once for the one gift that is there, exactly one holds it', async () => {
        const w = world();
        const l = await held(w, 2, RULE, x => [x.pkh[0]!]);
        const crowd = Array.from({ length: 30 }, (_, i) => i + 1);
        const answers = await Promise.all(crowd.map(s => w.say('ask', askBody(l, s), address(s))));
        expect(answers.filter(a => 'gift' in a).length).toBeLessThanOrEqual(1);
        // Whoever was told to try again does, one after another, until every seat has its answer.
        const last: number[] = [];
        for (const s of crowd) last.push(giftOf(await w.say('ask', askBody(l, s), address(s))));
        const holders = last.filter(i => i >= 0);
        expect(holders).toEqual([0]);
        const first = answers.findIndex(a => 'gift' in a);
        if (first >= 0) expect(last[first]).toBe(0);
    });
});

describe('the line where many ask at once', () => {
    /** Thirty at once, until everybody has a gift; how often a seat stood in a line. */
    async function thirty(env: Partial<HostEnv>): Promise<number> {
        const w = world(env);
        const l = await held(w, 30);
        // Every seat that joins a line is written down, whether or not it leaves it again.
        w.db.sqlite.exec('CREATE TEMP TABLE joined (seat TEXT)');
        w.db.sqlite.exec('CREATE TEMP TRIGGER joining AFTER INSERT ON main.entries WHEN new.release = 0 BEGIN INSERT INTO joined VALUES (new.seat); END');
        let left = Array.from({ length: 30 }, (_, i) => i + 1);
        const got = new Map<number, number>();
        for (let wave = 0; wave < 30 && left.length > 0; wave++) {
            const answers = await Promise.all(left.map(s => w.say('ask', askBody(l, s), address(s))));
            answers.forEach((a, at) => {
                if ('gift' in a) got.set(left[at]!, a.gift.i);
                else expect(a).toEqual(BUSY);
            });
            left = left.filter(s => !got.has(s));
        }
        expect(new Set(got.values()).size).toBe(30);
        const record = JSON.parse((w.db.sqlite.prepare('SELECT data FROM links').get() as { data: string }).data);
        for (const [s, i] of got) expect(record.seats.find((x: unknown[]) => x[0] === seat(s))?.[2]).toBe(i);
        expect(record.st.every((x: { h: number[] }) => x.h.length === 1)).toBe(true);
        return numberIn(w.db, 'SELECT count(*) FROM joined')!;
    }

    it('is there unless the setting says off, and everybody is handed a gift of their own either way', async () => {
        expect(await thirty({})).toBeGreaterThan(0);
        expect(await thirty({ GUARD_LINE: 'on' })).toBeGreaterThan(0);
        expect(await thirty({ GUARD_LINE: 'off' })).toBe(0);
    });

    it('costs one who asks alone no call to the database', async () => {
        const calls: number[] = [];
        for (const GUARD_LINE of ['on', 'off']) {
            const w = world({ GUARD_LINE });
            const l = await held(w, 3);
            const before = w.db.calls;
            expect(giftOf(await w.say('ask', askBody(l, 1)))).toBeGreaterThanOrEqual(0);
            expect(numberIn(w.db, 'SELECT count(*) FROM entries')).toBe(0);
            expect(numberIn(w.db, 'SELECT count(*) FROM windows')).toBe(0);
            calls.push(w.db.calls - before);
        }
        expect(calls[0]).toBe(calls[1]);
    });

    it('goes with the timed sweep after an answer', async () => {
        const w = world();
        const l = await held(w, 3);
        w.db.sqlite.prepare("INSERT INTO entries (lid, release, seat, net, rank, num) VALUES (?, 0, 'a', 'n', '1', 0)").run(l.lid);
        w.db.sqlite.prepare('INSERT INTO windows (lid, release, n, closed) VALUES (?, 0, 0, 1)').run(l.lid);
        w.sweeps = () => true;
        await w.say('look', { lid: l.lid });
        await Promise.all(w.waited);
        expect(numberIn(w.db, 'SELECT count(*) FROM entries')).toBe(0);
        expect(numberIn(w.db, 'SELECT count(*) FROM windows')).toBe(0);
    });
});

describe('the switch, the salt and the hosts', () => {
    const lid = { lid: seat(1) };

    it('answers nothing and leaves the database alone while it is off, whatever else is set', async () => {
        for (const mode of [undefined, 'off', '', 'ON', 'yes', 'on,no-new']) {
            const w = world({ GUARD_MODE: mode });
            const res = await w.post('look', lid);
            expect(res.status, String(mode)).toBe(404);
            // Nothing to read: no word of the guard's about any link.
            expect(await res.text()).toBe('');
            expect(res.headers.get('cache-control')).toBe('no-store');
            const made = await w.post('new', (await link(2)).body);
            expect(made.status).toBe(404);
            expect(w.db.calls, String(mode)).toBe(0);
            expect(w.waited).toHaveLength(0);
        }
    });

    it('is off, and leaves the database alone, without a salt of sixteen bytes in base64', async () => {
        const salts = [undefined, '', Buffer.alloc(15, 1).toString('base64'), 'not base64 at all!', Buffer.alloc(32, 1).toString('hex') + '%'];
        for (const salt of salts) {
            const w = world({ GUARD_SALT: salt });
            w.sweeps = () => true;
            expect((await w.post('look', lid)).status, String(salt)).toBe(404);
            expect(w.db.calls).toBe(0);
            expect(w.waited).toHaveLength(0);
        }
        const w = world({ GUARD_SALT: Buffer.alloc(16, 1).toString('base64') });
        expect((await w.post('look', lid)).status).toBe(200);
    });

    it('takes no new link in the mode for that, and serves the links there are', async () => {
        const w = world();
        const l = await held(w, 2);
        w.env.GUARD_MODE = 'no-new';
        const calls = w.db.calls;
        expect(await w.say('new', (await link(2)).body)).toEqual(BUSY);
        expect(await w.say('quote', { count: 2 })).toEqual(BUSY);
        expect(w.db.calls).toBe(calls);
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(1);
        expect(await w.say('look', { lid: l.lid })).toMatchObject({ look: {} });
        expect(giftOf(await w.say('ask', askBody(l, 1)))).toBeGreaterThanOrEqual(0);
    });

    it('gives no price in the mode for that, but still takes a new link and serves the links there are', async () => {
        const w = world();
        const l = await held(w, 2);
        w.env.GUARD_MODE = 'no-quote';
        expect(await w.say('quote', { count: 2 })).toEqual(BUSY);
        expect(await w.say('new', (await link(2)).body)).toEqual({ ok: true });
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(2);
        expect(await w.say('look', { lid: l.lid })).toMatchObject({ look: {} });
    });

    it('answers only on the hosts it was set up for, and touches no database on any other', async () => {
        const w = world({ GUARD_HOSTS: ' other.example , Second.Example ' });
        w.sweeps = () => true;
        expect((await w.post('look', lid)).status).toBe(404);
        expect(w.db.calls).toBe(0);
        expect(w.waited).toHaveLength(0);
        const second = new Request('https://second.example/api/guard/look', {
            method: 'POST',
            headers: { origin: 'https://second.example', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7' },
            body: JSON.stringify(lid),
        });
        const res = await serve(second, w.env, { waitUntil: () => undefined }, { clock: w.clock, sweeps: () => false });
        expect(res.status).toBe(200);
        expect((await world({ GUARD_HOSTS: '' }).post('look', lid)).status).toBe(404);
    });

    it('lets the door refuse what is not a POST, with no database asked', async () => {
        const w = world();
        w.sweeps = () => true;
        for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
            const res = await serve(new Request(`${ORIGIN}/api/guard/look`, { method, headers: { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.7' } }), w.env, { waitUntil: p => void w.waited.push(p) }, { sweeps: () => true });
            expect(res.status, method).toBe(405);
            expect(res.headers.get('access-control-allow-origin')).toBeNull();
        }
        expect(w.db.calls).toBe(0);
        expect(w.waited).toHaveLength(0);
    });

    it('takes the caller\'s address from the platform\'s own header and from nothing else', async () => {
        const w = world();
        const res = await serve(request('look', lid, null, { 'x-forwarded-for': '203.0.113.7', 'x-real-ip': '203.0.113.7' }), w.env, { waitUntil: p => void w.waited.push(p) }, { sweeps: () => true });
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual(BUSY);
        expect((await w.post('look', lid, 'not an address')).status).toBe(503);
        expect(w.db.calls).toBe(0);
        expect(w.waited).toHaveLength(0);
    });
});

describe('the database\'s limits and failures', () => {
    it('answers busy, with 200, once a request has made its most calls, and makes no call past it', async () => {
        const w = world({ GUARD_CALLS_MOST: '2' });
        const l = await link(2);
        const res = await w.post('new', l.body);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual(BUSY);
        expect(w.db.calls).toBeLessThanOrEqual(2);
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(0);
        // Each request has a count of its own: the next one starts at nought.
        w.env.GUARD_CALLS_MOST = undefined;
        expect(await w.say('new', l.body)).toEqual({ ok: true });
    });

    it('refuses a new link past the most links kept, as that setting says', async () => {
        const w = world({ GUARD_LINKS_MOST: '1' });
        expect(await w.say('new', (await link(2)).body)).toEqual({ ok: true });
        expect(await w.say('new', (await link(2)).body, address(2))).toEqual(BUSY);
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(1);
    });

    it('answers busy when the database fails, and nothing the database said goes anywhere', async () => {
        const w = world();
        const l = await held(w, 2);
        const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(name => vi.spyOn(console, name).mockImplementation(() => undefined));
        w.db.broken = true;
        w.sweeps = () => true;
        for (const [op, body] of [['look', { lid: l.lid }], ['ask', askBody(l, 1)], ['new', (await link(2)).body], ['drop', { lid: l.lid, giverProof: l.giverProof }]] as const) {
            const res = await w.post(op, body);
            expect(res.status, op).toBe(200);
            const text = await res.text();
            expect(text, op).toBe(JSON.stringify(BUSY));
            expect([...res.headers].join(' ')).not.toMatch(/D1_ERROR|secret-name|no such table/);
        }
        // The sweeps that followed failed too, and said as little.
        expect(w.waited).toHaveLength(4);
        for (const p of w.waited) await expect(p).resolves.toBeUndefined();
        for (const spy of spies) expect(spy).not.toHaveBeenCalled();
        w.db.broken = false;
        expect(giftOf(await w.say('ask', askBody(l, 1)))).toBeGreaterThanOrEqual(0);
    });

    it('answers busy where no database is bound', async () => {
        const w = world({ DB: undefined });
        w.sweeps = () => true;
        expect(await w.say('look', { lid: seat(1) })).toEqual(BUSY);
        for (const p of w.waited) await expect(p).resolves.toBeUndefined();
    });
});

describe('the sweep after an answer', () => {
    const swept = (w: World): number | null => numberIn(w.db, "SELECT v FROM meta WHERE k = 'swept'");

    it('is tried by about one request in twenty when nothing else is said', async () => {
        expect(SWEEP_ONE_IN).toBe(20);
        const w = world();
        const n = 400;
        for (let i = 0; i < n; i++) await serve(request('look', { lid: seat(1) }), w.env, { waitUntil: p => void w.waited.push(p) }, { clock: w.clock });
        await Promise.all(w.waited);
        // Twenty are expected; fewer than three or more than sixty would be chance of less than one in a million.
        expect(w.waited.length).toBeGreaterThanOrEqual(3);
        expect(w.waited.length).toBeLessThanOrEqual(60);
    });

    it('runs only as what the platform is handed to wait for: the answer is made first and is the same with or without it', async () => {
        const w = world();
        const l = await held(w, 2);
        const plain = await w.post('look', { lid: l.lid });
        const plainText = await plain.text();
        expect(w.waited).toHaveLength(0);
        expect(swept(w)).toBe(0);

        // From the moment the sweep is decided on, the database answers nothing until the test lets it.
        let open: () => void = () => undefined;
        w.sweeps = () => {
            w.db.gate = new Promise<void>(done => (open = done));
            return true;
        };
        const res = await w.post('look', { lid: l.lid });
        expect(res.status).toBe(plain.status);
        expect(await res.text()).toBe(plainText);
        expect([...res.headers]).toEqual([...plain.headers]);
        expect(w.waited).toHaveLength(1);
        expect(swept(w)).toBe(0);

        w.db.gate = null;
        open();
        await w.waited[0];
        expect(swept(w)).toBe(T0);
        // Within the interval a second request's sweep finds the run already made.
        w.sweeps = () => true;
        const calls = w.db.calls;
        await w.post('look', { lid: l.lid });
        await Promise.all(w.waited);
        expect(w.db.calls).toBe(calls + 2);
    });

    it('works on what the answer left of the request\'s calls, and does not start when little is left', async () => {
        // A look is one call. With one fewer left than a sweep needs, the run is not even claimed.
        const few = world({ GUARD_CALLS_MOST: String(SWEEP_NEEDS) });
        few.sweeps = () => true;
        expect(await few.say('look', { lid: seat(1) })).toEqual({ refused: 'unknown' });
        await Promise.all(few.waited);
        expect(few.waited).toHaveLength(1);
        expect(swept(few)).toBe(0);
        expect(few.db.calls).toBe(1);
        // With exactly as many left as it needs, it runs: its claim and its one batch.
        const enough = world({ GUARD_CALLS_MOST: String(SWEEP_NEEDS + 1) });
        enough.sweeps = () => true;
        expect(await enough.say('look', { lid: seat(1) })).toEqual({ refused: 'unknown' });
        await Promise.all(enough.waited);
        expect(swept(enough)).toBe(T0);
        expect(enough.db.calls).toBe(3);
    });

    it('makes, with the answer before it, no more calls outward than one request may, and names no more links than that can carry', async () => {
        const MOST = 30;
        const w = world({ GUARD_CALLS_MOST: String(MOST), GUARD_TIDY_MOST: '50' });
        for (let i = 0; i < 8; i++) await held(w, 3, RULE, () => []);
        const first = T0 + TIDY_FIRST_SEC;
        w.clock.t = T0 + Math.max(TIDY_FIRST_SEC, KEEP_UNFUNDED_SEC) + 1;
        w.sweeps = () => true;
        /** The calls of one request and its sweep: to the database and to the nodes together. */
        const spent = async (): Promise<number> => {
            const before = w.db.calls + w.nodes.urls.length;
            w.waited.length = 0;
            expect(await w.say('look', { lid: seat(1) })).toEqual({ refused: 'unknown' });
            await Promise.all(w.waited);
            return w.db.calls + w.nodes.urls.length - before;
        };
        const calls = await spent();
        expect(swept(w)).toBe(w.clock.t);
        expect(calls).toBeLessThanOrEqual(MOST);
        expect(calls).toBeGreaterThan(SWEEP_NEEDS);
        // Eight were due and fifty might be named: only as many were as the calls left could each be looked at,
        // and none of those is left to wait an hour for want of calls: each has ended or is due at once.
        const named = numberIn(w.db, 'SELECT count(*) FROM links WHERE tidy <> ?1', first)!;
        expect(named).toBeGreaterThan(0);
        expect(named).toBeLessThanOrEqual(Math.floor((MOST - 3) / TIDY_SQL_NEEDS));
        expect(numberIn(w.db, 'SELECT count(*) FROM links WHERE tidy <> ?1 AND live = 1 AND tidy > ?2', first, w.clock.t)).toBe(0);
        // What it did not get to is first in line at the next run, and in some runs all of it is done.
        for (let i = 0; i < 20; i++) {
            w.clock.t += 600;
            expect(await spent()).toBeLessThanOrEqual(MOST);
        }
        expect(numberIn(w.db, 'SELECT count(*) FROM links WHERE live = 1')).toBe(0);
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(8);
    });

    it('draws its calls to the database and its questions to the nodes from one budget', async () => {
        expect(CALLS_MOST).toBe(48);
        // Each kind has room of its own to spare; the budget they share is what ends the request.
        const w = world({ GUARD_CALLS_MOST: '9', GUARD_SQL_MOST: '40', GUARD_FETCH_MOST: '40' });
        const paid = await held(w, 2);
        for (const host of CHRONIK_HOSTS) w.nodes.down.add(host);
        const before = w.db.calls;
        w.nodes.urls.length = 0;
        expect(await w.say('ask', askBody(paid, 1))).toEqual(BUSY);
        expect(w.db.calls - before + w.nodes.urls.length).toBeLessThanOrEqual(9);
        expect(w.nodes.urls.length).toBeGreaterThan(0);
        expect(w.db.calls - before).toBeGreaterThan(0);
    });

    it('runs no sooner than its interval, which is a setting', async () => {
        expect([SWEEP_EVERY, SWEEP_EVERY_LEAST]).toEqual([600, 60]);
        for (const [setting, every] of [[undefined, 600], ['120', 120], ['59', 600]] as const) {
            const w = world({ GUARD_SWEEP_EVERY: setting });
            w.sweeps = () => true;
            const at = async (t: number): Promise<number | null> => {
                w.clock.t = t;
                await w.say('look', { lid: seat(1) });
                await Promise.all(w.waited);
                return swept(w);
            };
            expect(await at(T0)).toBe(T0);
            expect(await at(T0 + every - 1), String(setting)).toBe(T0);
            expect(await at(T0 + every), String(setting)).toBe(T0 + every);
        }
    });

    it('is silent when the platform will not take it, or when it fails', async () => {
        const w = world();
        const res = await serve(
            request('look', { lid: seat(1) }),
            w.env,
            {
                waitUntil: () => {
                    throw new Error('not now');
                },
            },
            { clock: w.clock, sweeps: () => true },
        );
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ refused: 'unknown' });
        const chance = await serve(
            request('look', { lid: seat(1) }),
            w.env,
            { waitUntil: p => void w.waited.push(p) },
            {
                clock: w.clock,
                sweeps: () => {
                    throw new Error('no chance');
                },
            },
        );
        expect(chance.status).toBe(200);
        expect(w.waited).toHaveLength(0);
    });

    /** One request whose sweep runs, waited for to its end. */
    const run = async (w: World): Promise<void> => {
        w.sweeps = () => true;
        w.waited.length = 0;
        await w.say('look', { lid: seat(1) });
        expect(w.waited).toHaveLength(1);
        await w.waited[0];
    };
    const tidyOf = (w: World, l: TestLink): number | null => numberIn(w.db, 'SELECT tidy FROM links WHERE lid = ?1', l.lid);
    const liveOf = (w: World, l: TestLink): number | null => numberIn(w.db, 'SELECT live FROM links WHERE lid = ?1', l.lid);
    const OLD = T0 + Math.max(TIDY_FIRST_SEC, KEEP_UNFUNDED_SEC) + 1;

    it('names the links whose time has come to the guard, looks again at once at one that has more to be read, and writes back when to come again', async () => {
        const w = world();
        // One link that was paid for and seen so, and one that never was.
        const paid = await held(w, 2);
        expect(giftOf(await w.say('ask', askBody(paid, 1)))).toBeGreaterThanOrEqual(0);
        const unpaid = await held(w, 7, RULE, () => []);
        expect(tidyOf(w, paid)).toBe(T0 + TIDY_FIRST_SEC);
        expect(tidyOf(w, unpaid)).toBe(T0 + TIDY_FIRST_SEC);

        // Before their time nothing is named.
        await run(w);
        expect(tidyOf(w, paid)).toBe(T0 + TIDY_FIRST_SEC);

        w.clock.t = OLD;
        const now = w.clock.t;
        w.nodes.urls.length = 0;
        await run(w);
        // The paid link is kept, and is next looked at when the guard said: later than the sweep's own "again".
        const next = tidyOf(w, paid)!;
        expect(next).toBeGreaterThan(now + 3600);
        expect(next).toBeLessThanOrEqual(T0 + KEEP_SEC);
        // The unpaid link was read on the chain a few places at a time, each place asked of one node, in the
        // one run: it has ended, its gifts are forgotten and only its name stays taken, until the link would
        // have ended. The paid link stays as it is.
        const read = w.nodes.urls.filter(u => unpaid.pkh.some(p => u.includes(placeHex(p))));
        expect(read).toHaveLength(unpaid.pkh.length);
        for (const p of unpaid.pkh) expect(read.filter(u => u.includes(placeHex(p)))).toHaveLength(1);
        for (const u of read) expect(u.startsWith(CHRONIK_HOSTS[0]! + '/')).toBe(true);
        expect(tidyOf(w, unpaid)).toBe(T0 + KEEP_SEC);
        expect(liveOf(w, unpaid)).toBe(0);
        expect(liveOf(w, paid)).toBe(1);
        const left = String(w.db.sqlite.prepare('SELECT data FROM links WHERE lid = ?1').get(unpaid.lid)?.data);
        for (const g of unpaid.body.gifts) expect(left).not.toContain(g.sealed);
        expect(await w.say('look', { lid: unpaid.lid })).toEqual({ refused: 'unknown' });
        expect(tidyOf(w, paid)).toBe(next);
        expect(giftOf(await w.say('ask', askBody(paid, 1)))).toBeGreaterThanOrEqual(0);
    });

    it('looks again only while enough of the request\'s questions to the nodes is left, and takes the link up first at the next run', async () => {
        // Room for one look of a few places, and not for a second.
        const w = world({ GUARD_FETCH_MOST: String(CHAIN_TRIES + 1) });
        const unpaid = await held(w, 7, RULE, () => []);
        w.clock.t = OLD;
        w.nodes.urls.length = 0;
        await run(w);
        expect(w.nodes.urls).toHaveLength(CHAIN_TRIES);
        expect(liveOf(w, unpaid)).toBe(1);
        // Not an hour from now, as for a link that could not be read: at the next run.
        expect(tidyOf(w, unpaid)).toBe(OLD);
        w.clock.t += 600;
        w.nodes.urls.length = 0;
        await run(w);
        expect(w.nodes.urls).toHaveLength(unpaid.pkh.length - CHAIN_TRIES);
        expect(liveOf(w, unpaid)).toBe(0);
        expect(tidyOf(w, unpaid)).toBe(T0 + KEEP_SEC);
    });

    it('is followed sooner than by its interval when it left a link waiting, by the first request after that shorter time, and by no request before it', async () => {
        expect([soonOf(600), soonOf(120), soonOf(60), soonOf(6000)]).toEqual([60, 30, 30, 600]);
        // Room for one look at a few places and not for a second: the link has more to be read.
        const w = world({ GUARD_FETCH_MOST: String(CHAIN_TRIES + 1) });
        const unpaid = await held(w, 7, RULE, () => []);
        w.clock.t = OLD;
        await run(w);
        expect(liveOf(w, unpaid)).toBe(1);
        expect(w.kept.sweepAt).toBe(OLD + 60);
        const swept = (): number | null => numberIn(w.db, "SELECT v FROM meta WHERE k = 'swept'");
        /** One request that leaves the sweep to chance, and chance says no. */
        const quiet = async (): Promise<number> => {
            w.sweeps = () => false;
            w.waited.length = 0;
            await w.say('look', { lid: seat(1) });
            await Promise.all(w.waited);
            return w.waited.length;
        };
        // Before the shorter time no request sweeps by itself, and one that tries is not let.
        w.clock.t = OLD + 59;
        expect(await quiet()).toBe(0);
        await run(w);
        expect(swept()).toBe(OLD);
        expect(liveOf(w, unpaid)).toBe(1);
        // From then on the first request does, whatever chance says, and the link is read to its end.
        w.clock.t = OLD + 60;
        expect(await quiet()).toBe(1);
        expect(swept()).toBe(OLD + 60);
        expect(liveOf(w, unpaid)).toBe(0);
        // Nothing waits any more: the next requests leave it to chance, and a run keeps to the whole interval.
        expect(w.kept.sweepAt).toBeNull();
        w.clock.t = OLD + 120;
        expect(await quiet()).toBe(0);
        w.clock.t = OLD + 60 + 599;
        await run(w);
        expect(swept()).toBe(OLD + 60);
        w.clock.t = OLD + 60 + 600;
        await run(w);
        expect(swept()).toBe(OLD + 660);
    });

    it('names as many links in one run as its setting says', async () => {
        expect(TIDY_MOST).toBe(5);
        for (const [setting, most] of [[undefined, 5], ['2', 2], ['7', 7]] as const) {
            const w = world({ GUARD_TIDY_MOST: setting, GUARD_SQL_MOST: '200', GUARD_FETCH_MOST: '200', GUARD_CALLS_MOST: '400' });
            for (let i = 0; i < 8; i++) await held(w, 2, RULE, () => [], address(i));
            w.clock.t = OLD;
            await run(w);
            expect(numberIn(w.db, 'SELECT count(*) FROM links WHERE live = 0'), String(setting)).toBe(most);
            w.clock.t += 600;
            await run(w);
            expect(numberIn(w.db, 'SELECT count(*) FROM links WHERE live = 0'), String(setting)).toBe(Math.min(8, 2 * most));
        }
    });

    it('ends a link never paid for on the word of the one node that answers, and leaves it as it is when none does', async () => {
        const w = world();
        const unpaid = await held(w, 2, RULE, () => []);
        // No node answers: nothing is known of its places, and the link stays, to be looked at an hour on.
        for (const host of CHRONIK_HOSTS) w.nodes.down.add(host);
        w.clock.t = OLD;
        await run(w);
        expect(liveOf(w, unpaid)).toBe(1);
        expect(tidyOf(w, unpaid)).toBe(OLD + 3600);
        // One node of the list answers, and says that the places hold nothing: the link ends.
        w.nodes.down.delete(CHRONIK_HOSTS[CHRONIK_HOSTS.length - 1]!);
        w.clock.t += 3600;
        await run(w);
        expect(liveOf(w, unpaid)).toBe(0);
    });
});

describe('the sweep by a timer of the host', () => {
    const swept = (w: World): number | null => numberIn(w.db, "SELECT v FROM meta WHERE k = 'swept'");
    const tidyOf = (w: World, l: TestLink): number | null => numberIn(w.db, 'SELECT tidy FROM links WHERE lid = ?1', l.lid);
    const liveOf = (w: World, l: TestLink): number | null => numberIn(w.db, 'SELECT live FROM links WHERE lid = ?1', l.lid);
    const OLD = T0 + Math.max(TIDY_FIRST_SEC, KEEP_UNFUNDED_SEC) + 1;
    /** What the timer keeps: the nodes' memory of the world's requests, and a time of its own. */
    const timerOf = (w: World): Kept => ({ nodes: w.kept.nodes, sweepAt: null });
    const once = (w: World, timer: Kept): Promise<SweepTurn> => sweepOnce(w.env, { fetch: w.nodes.fetch, clock: w.clock, kept: timer });

    it('leaves no sweep to a request, by chance or because a sweep left links waiting', async () => {
        const w = world({ GUARD_FETCH_MOST: String(CHAIN_TRIES + 1) });
        const unpaid = await held(w, 7, RULE, () => []);
        w.clock.t = OLD;
        const timer = timerOf(w);
        expect(await once(w, timer)).toEqual({ waiting: true, againSec: soonOf(SWEEP_EVERY) });
        expect(timer.sweepAt).toBe(OLD + soonOf(SWEEP_EVERY));
        // The timer's own time is read by no request.
        expect(w.kept.sweepAt).toBeNull();
        expect(liveOf(w, unpaid)).toBe(1);
        // A request after the shorter time, with chance saying yes and a time of the requests' own come, sweeps nothing.
        w.clock.t = OLD + 60;
        w.kept.sweepAt = OLD;
        w.sweeps = () => true;
        const calls = w.db.calls;
        expect(await (await w.post('look', { lid: seat(1) }, undefined, { timed: true })).json()).toEqual({ refused: 'unknown' });
        expect(w.waited).toHaveLength(0);
        expect(w.db.calls).toBe(calls + 1);
        expect(swept(w)).toBe(OLD);
        // The timer's next run reads the rest.
        expect(await once(w, timer)).toEqual({ waiting: false, againSec: SWEEP_EVERY });
        expect(swept(w)).toBe(OLD + 60);
        expect(liveOf(w, unpaid)).toBe(0);
        expect(timer.sweepAt).toBeNull();
    });

    it('does what the sweep after an answer does, with a budget of its own', async () => {
        const w = world();
        const paid = await held(w, 2);
        expect(giftOf(await w.say('ask', askBody(paid, 1)))).toBeGreaterThanOrEqual(0);
        const unpaid = await held(w, 7, RULE, () => []);
        const timer = timerOf(w);
        // Before their time nothing is named.
        expect(await once(w, timer)).toEqual({ waiting: false, againSec: SWEEP_EVERY });
        expect(swept(w)).toBe(T0);
        expect(tidyOf(w, paid)).toBe(T0 + TIDY_FIRST_SEC);
        w.clock.t = OLD;
        w.nodes.urls.length = 0;
        const before = w.db.calls;
        expect(await once(w, timer)).toEqual({ waiting: false, againSec: SWEEP_EVERY });
        expect(w.db.calls - before + w.nodes.urls.length).toBeLessThanOrEqual(CALLS_MOST);
        expect(swept(w)).toBe(OLD);
        expect(tidyOf(w, paid)).toBeGreaterThan(OLD + 3600);
        expect(liveOf(w, paid)).toBe(1);
        expect(liveOf(w, unpaid)).toBe(0);
        expect(tidyOf(w, unpaid)).toBe(T0 + KEEP_SEC);
        // Within the interval a second run finds the run already made: its one small statement, and nothing else.
        const calls = w.db.calls;
        expect(await once(w, timer)).toEqual({ waiting: false, againSec: SWEEP_EVERY });
        expect(w.db.calls).toBe(calls + 1);
    });

    it('keeps to the interval the setting says, and to its least', async () => {
        for (const [setting, every] of [['60', 60], ['120', 120], ['59', 600]] as const) {
            const w = world({ GUARD_SWEEP_EVERY: setting });
            const timer = timerOf(w);
            expect(await once(w, timer), setting).toEqual({ waiting: false, againSec: every });
            w.clock.t = T0 + every - 1;
            await once(w, timer);
            expect(swept(w), setting).toBe(T0);
            w.clock.t = T0 + every;
            await once(w, timer);
            expect(swept(w), setting).toBe(T0 + every);
        }
    });

    it('touches no database while the guard is off or has no salt, and never throws', async () => {
        for (const env of [{ GUARD_MODE: 'off' }, { GUARD_MODE: undefined }, { GUARD_SALT: 'c2hvcnQ=' }, { GUARD_MODE: 'off', GUARD_SWEEP_EVERY: '60' }]) {
            const w = world(env);
            expect(await once(w, timerOf(w))).toEqual({ waiting: false, againSec: env.GUARD_SWEEP_EVERY === '60' ? 60 : SWEEP_EVERY });
            expect(w.db.calls).toBe(0);
        }
        const w = world();
        w.db.broken = true;
        expect(await once(w, timerOf(w))).toEqual({ waiting: false, againSec: SWEEP_EVERY });
        expect(await sweepOnce(null as unknown as HostEnv)).toEqual({ waiting: false, againSec: SWEEP_EVERY });
    });

    it('leaves the requests of a host that does not say `timed` as they were', async () => {
        const w = world();
        w.sweeps = () => true;
        await w.say('look', { lid: seat(1) });
        expect(w.waited).toHaveLength(1);
        await Promise.all(w.waited);
        expect(swept(w)).toBe(T0);
    });
});

describe('room for new links', () => {
    const live = (w: World): number => numberIn(w.db, "SELECT (SELECT v FROM meta WHERE k = 'made') - (SELECT v FROM meta WHERE k = 'ended')")!;
    const rows = (w: World): number => numberIn(w.db, "SELECT (SELECT v FROM meta WHERE k = 'made') - (SELECT v FROM meta WHERE k = 'gone')")!;

    it('is made by the links the timed sweep ends: links never paid for leave their places to new ones', async () => {
        const w = world({ GUARD_LINKS_MOST: '3' });
        const unpaid: TestLink[] = [];
        for (let i = 0; i < 3; i++) unpaid.push(await held(w, 2, RULE, () => [], address(i)));
        const fourth = await link(2);
        expect(await w.say('new', fourth.body, address(9))).toEqual(BUSY);
        expect(live(w)).toBe(3);

        // Eight days on nobody has paid and nobody asks: the sweep after some other request ends them.
        w.clock.t = T0 + 8 * 86400;
        w.sweeps = () => true;
        expect(await w.say('look', { lid: seat(1) })).toEqual({ refused: 'unknown' });
        await Promise.all(w.waited);
        w.sweeps = () => false;
        expect(live(w)).toBe(0);
        expect(rows(w)).toBe(3);
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(3);

        // Their places are free, and their names stay taken.
        expect(await w.say('new', fourth.body, address(9))).toEqual({ ok: true });
        expect(await w.say('look', { lid: unpaid[0]!.lid })).toEqual({ refused: 'unknown' });
        expect(await w.say('new', unpaid[0]!.body, address(0))).not.toEqual({ ok: true });
        for (let i = 0; i < 2; i++) expect(await w.say('new', (await link(2)).body, address(10 + i))).toEqual({ ok: true });
        expect(await w.say('new', (await link(2)).body, address(20))).toEqual(BUSY);
        expect(live(w)).toBe(3);
        expect(rows(w)).toBe(6);
    });

    it('is made at once by a link its giver drops', async () => {
        const w = world({ GUARD_LINKS_MOST: '1' });
        const first = await held(w, 2);
        const second = await link(2);
        expect(await w.say('new', second.body, address(2))).toEqual(BUSY);
        expect(await w.say('drop', { lid: first.lid, giverProof: first.giverProof })).toEqual({ ok: true });
        expect(live(w)).toBe(0);
        expect(await w.say('new', second.body, address(2))).toEqual({ ok: true });
        expect(await w.say('new', (await link(2)).body, address(3))).toEqual(BUSY);
    });

    it('has a second, larger limit on the records kept in all, as that setting says: the oldest ended one makes room', async () => {
        const w = world({ GUARD_ROWS_MOST: '2' });
        for (let i = 0; i < 2; i++) {
            const l = await held(w, 2, RULE, undefined, address(i));
            expect(await w.say('drop', { lid: l.lid, giverProof: l.giverProof })).toEqual({ ok: true });
        }
        expect(live(w)).toBe(0);
        expect(rows(w)).toBe(2);
        expect(await w.say('new', (await link(2)).body, address(5))).toEqual({ ok: true });
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(2);
        expect(await w.say('new', (await link(2)).body, address(6))).toEqual({ ok: true });
        // Only live records left: a new one is refused.
        expect(await w.say('new', (await link(2)).body, address(7))).toEqual(BUSY);
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(2);
    });
});

describe('what the nodes say of a place', () => {
    /** A chain as a request has it, with a memory of its own so that each test starts at the head of the list. */
    const chainOf = (w: World, most = FETCHES_MOST): ServeOptions => ({ chain: chainOver(countedFetch(w.nodes.fetch, most), failoverMemory()) });
    const say = async (w: World, op: string, body: unknown, more: ServeOptions): Promise<Answer> => (await (await w.post(op, body, address(1), more)).json()) as Answer;

    it('is one node\'s answer, a gift or none: the node asked first, and the next only when that one does not answer', async () => {
        const w = world();
        const paid = await held(w, 2);
        w.nodes.urls.length = 0;
        expect(giftOf(await say(w, 'ask', askBody(paid, 1), chainOf(w)))).toBeGreaterThanOrEqual(0);
        // One place was read, and it was asked of the first node of the list alone.
        expect(w.nodes.urls).toHaveLength(1);
        expect(w.nodes.urls[0]!.startsWith(CHRONIK_HOSTS[0]! + '/')).toBe(true);

        const unpaid = await held(w, 2, RULE, () => []);
        w.nodes.urls.length = 0;
        expect(await say(w, 'ask', askBody(unpaid, 1), chainOf(w))).toEqual({ refused: 'unfunded' });
        // Each place that was read was asked once, of that node.
        expect(w.nodes.urls.length).toBeGreaterThan(0);
        expect(new Set(w.nodes.urls).size).toBe(w.nodes.urls.length);
        for (const u of w.nodes.urls) expect(u.startsWith(CHRONIK_HOSTS[0]! + '/')).toBe(true);

        // With the first node down the next one is asked, and its answer is taken the same way.
        const lone = await held(w, 2, RULE, () => []);
        const other = await held(w, 2);
        w.nodes.down.add(CHRONIK_HOSTS[0]!);
        expect(await say(w, 'ask', askBody(lone, 1), chainOf(w))).toEqual({ refused: 'unfunded' });
        expect(giftOf(await say(w, 'ask', askBody(other, 1), chainOf(w)))).toBeGreaterThanOrEqual(0);
        // With no node answering nobody is told that a link holds nothing.
        for (const host of CHRONIK_HOSTS) w.nodes.down.add(host);
        expect(await say(w, 'ask', askBody(await held(w, 2, RULE, () => []), 1), chainOf(w))).toEqual(BUSY);
    });

    it('is read anew after a short while: a link whose coin the node had not seen yet is not ended by that reading', async () => {
        const w = world();
        const paid = await held(w, 2);
        w.nodes.behind.add(CHRONIK_HOSTS[0]!);
        const more = chainOf(w);
        expect(await say(w, 'ask', askBody(paid, 1), more)).toEqual({ refused: 'unfunded' });
        expect(numberIn(w.db, 'SELECT live FROM links WHERE lid = ?1', paid.lid)).toBe(1);
        // The node has caught up. The reading stands for as long as the guard keeps one, and then the place is
        // asked again and the gift is handed out.
        w.nodes.behind.clear();
        w.clock.t += EMPTY_SEC + 1;
        expect(giftOf(await say(w, 'ask', askBody(paid, 1), more))).toBeGreaterThanOrEqual(0);
    });
});

describe('the questions one request sends to the nodes', () => {
    it('are counted, and none is sent past their most: the chain is then unknown, never empty', async () => {
        const w = world({ GUARD_FETCH_MOST: '3' });
        const paid = await held(w, 2);
        for (const host of CHRONIK_HOSTS) w.nodes.down.add(host);
        w.nodes.urls.length = 0;
        expect(await w.say('ask', askBody(paid, 1))).toEqual(BUSY);
        expect(w.nodes.urls).toHaveLength(3);
        // Each request has a count of its own.
        w.nodes.down.clear();
        expect(giftOf(await w.say('ask', askBody(paid, 1)))).toBeGreaterThanOrEqual(0);
        expect(FETCHES_MOST).toBe(40);
    });

    it('end with unknown without a node being thought the worse of', async () => {
        const w = world();
        const paid = await held(w, 3);
        const memory = failoverMemory();
        const counted = countedFetch(w.nodes.fetch, 2);
        const chain = chainOver(counted, memory);
        const at = (i: number): Promise<unknown> => chain.at(unb64(paid.pkh[i]!, 20)!);
        expect(await at(0)).toMatchObject({ token: false });
        expect(await at(1)).toMatchObject({ token: false });
        expect(counted.left()).toBe(0);
        w.nodes.urls.length = 0;
        expect(await at(2)).toBe('unknown');
        expect(await chain.spentOf(txid(1))).toBe('unknown');
        expect(w.nodes.urls).toHaveLength(0);
        expect(memory).toEqual(failoverMemory());
        // A count of none sends nothing, and a `fetch` that is asked directly past its most refuses.
        await expect(counted.fetch('https://node.example/')).rejects.toThrow();
        expect(w.nodes.urls).toHaveLength(0);
    });

    it('go through the platform\'s own fetch, looked up when it is called', async () => {
        const w = world();
        const paid = await held(w, 2);
        const counted = countedFetch(undefined, 5);
        vi.stubGlobal('fetch', w.nodes.fetch);
        w.nodes.urls.length = 0;
        expect(await chainOver(counted, failoverMemory()).at(unb64(paid.pkh[0]!, 20)!)).toMatchObject({ token: false });
        expect(w.nodes.urls).toHaveLength(1);
        expect(counted.left()).toBe(4);
    });
});

describe('the settings', () => {
    const base: HostEnv = { GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: SALT };

    it('reads the switch, the hosts and the salt', () => {
        const set = settingsOf({ ...base, GUARD_MODE: ' no-new ', GUARD_HOSTS: 'Gift.Example, preview.gift.example:8443 ,,' })!;
        expect(set.mode).toBe('no-new');
        expect(settingsOf({ ...base, GUARD_MODE: 'no-quote' })!.mode).toBe('no-quote');
        expect(set.hosts).toEqual(['gift.example', 'preview.gift.example:8443']);
        expect([...set.salt]).toEqual(new Array(32).fill(9));
        expect(settingsOf(base)!.mode).toBe('on');
        expect(settingsOf({ ...base, GUARD_HOSTS: undefined })!.hosts).toEqual([]);
        // Sixteen bytes written without their padding are still sixteen bytes.
        expect(settingsOf({ ...base, GUARD_SALT: Buffer.alloc(16, 3).toString('base64').replace(/=+$/, '') })!.salt).toHaveLength(16);
    });

    it("reads the guard's fees in XEC, never above their most, and the surge share, which may be turned off", () => {
        const set = settingsOf(base)!;
        expect([set.feeSmall, set.feeBig, set.surgeAt]).toEqual([10_000, 100_000, 80]);
        const other = settingsOf({ ...base, GUARD_FEE_SMALL: '25000', GUARD_FEE_BIG: '9000000', GUARD_SURGE_AT: ' OFF ' })!;
        expect([other.feeSmall, other.feeBig, other.surgeAt]).toEqual([25_000, FEE_MOST_XEC, null]);
        // The page refuses to ask more than the same 1,000,000 XEC (`FEE_MOST_SATS` in `src/ui/guardGiver.ts`).
        expect(FEE_MOST_XEC).toBe(1_000_000);
        expect(settingsOf({ ...base, GUARD_SURGE_AT: '60' })!.surgeAt).toBe(60);
        for (const odd of ['0', '100', 'x', '-5', '7.5']) expect(settingsOf({ ...base, GUARD_SURGE_AT: odd })!.surgeAt).toBe(80);
    });

    it("quotes a new link's fee by its settings", async () => {
        const w = world({ GUARD_LINKS_MOST: '1', GUARD_FEE_SMALL: '123' });
        expect(await w.say('quote', { count: 2 })).toEqual({ quote: { fee: 0, full: false } });
        await held(w, 2);
        expect(await w.say('quote', { count: 2 })).toEqual({ quote: { fee: 12_300, full: false } });
    });

    it('is off for anything it cannot read as on', () => {
        expect(settingsOf(undefined)).toBeNull();
        expect(settingsOf(null)).toBeNull();
        expect(settingsOf({})).toBeNull();
        for (const mode of ['off', 'On', 'true', '1', 'no_new']) expect(settingsOf({ ...base, GUARD_MODE: mode }), mode).toBeNull();
        for (const salt of ['', 'AAAA', Buffer.alloc(15).toString('base64'), Buffer.alloc(32).toString('base64url').replace(/A/, '-'), 'a'.repeat(2000)]) expect(settingsOf({ ...base, GUARD_SALT: salt }), salt).toBeNull();
        expect(settingsOf({ ...base, GUARD_MODE: 7 as unknown as string })).toBeNull();
    });

    it('reads off, and nothing else, as no line where many ask at once', () => {
        for (const off of ['off', ' off ', 'OFF']) expect(settingsOf({ ...base, GUARD_LINE: off })!.line, off).toBe(false);
        for (const on of [undefined, '', 'on', 'no', '0', 'offf', 7 as unknown as string]) expect(settingsOf({ ...base, GUARD_LINE: on })!.line, String(on)).toBe(true);
    });

    it('the lighter line of big links: off by off alone; a newcomer joins at once only when a number says from how many', () => {
        for (const off of ['off', ' off ', 'OFF']) expect(settingsOf({ ...base, GUARD_LINE_LIGHT: off })!.light, off).toBe(false);
        for (const on of [undefined, '', 'on', '0', 'offf', 7 as unknown as string]) expect(settingsOf({ ...base, GUARD_LINE_LIGHT: on })!.light, String(on)).toBe(true);
        expect(settingsOf({ ...base, GUARD_LINE_EARLY: '5' })!.early).toBe(5);
        expect(settingsOf({ ...base, GUARD_LINE_EARLY: ' 12 ' })!.early).toBe(12);
        for (const never of [undefined, '', '0', '-5', '1.5', 'many', '007', 7 as unknown as string]) expect(settingsOf({ ...base, GUARD_LINE_EARLY: never })!.early, String(never)).toBe(0);
    });

    it('no big link unless a number says how many may be live; 0 says none', () => {
        expect(BIG_MOST_DEFAULT).toBe(0);
        expect(settingsOf(base)!.bigMost).toBe(0);
        expect(settingsOf({ ...base, GUARD_BIG_MOST: '1000' })!.bigMost).toBe(1000);
        expect(settingsOf({ ...base, GUARD_BIG_MOST: ' 3 ' })!.bigMost).toBe(3);
        for (const none of [undefined, '', '0', ' 0 ', '-5', '1.5', 'many', '007', 7 as unknown as string]) expect(settingsOf({ ...base, GUARD_BIG_MOST: none })!.bigMost, String(none)).toBe(0);
    });

    it('a new big link is "busy" with no number for them, and made with one; links of a hundred are made either way', async () => {
        const w = world();
        expect(await w.say('new', (await link(101)).body)).toEqual(BUSY);
        expect(numberIn(w.db, 'SELECT count(*) FROM links')).toBe(0);
        expect(await w.say('new', (await link(100)).body)).toEqual({ ok: true });
        w.env.GUARD_BIG_MOST = '1';
        expect(await w.say('new', (await link(101)).body, address(3))).toEqual({ ok: true });
        expect(await w.say('new', (await link(1000)).body, address(4))).toEqual(BUSY);
        expect(numberIn(w.db, "SELECT count(*) FROM links WHERE live = 2")).toBe(1);
    });

    it('takes the two numbers when they are whole and above nought, and its own otherwise', () => {
        const numbers = (links?: string, sql?: string): [number, number] => {
            const set = settingsOf({ ...base, GUARD_LINKS_MOST: links, GUARD_SQL_MOST: sql })!;
            return [set.linksMost, set.sqlMost];
        };
        expect(numbers()).toEqual([LINKS_MOST, SQL_CALLS_MOST]);
        expect(numbers('250000', '900')).toEqual([250000, 900]);
        expect(numbers(' 12 ', String(SQL_MOST_LEAST))).toEqual([12, SQL_MOST_LEAST]);
        // Fewer calls to the database than a sweep can work with are not taken: the setting's own number stays.
        expect(SQL_MOST_LEAST).toBe(20);
        expect(numbers('1', '1')).toEqual([1, SQL_CALLS_MOST]);
        expect(numbers('1', String(SQL_MOST_LEAST - 1))).toEqual([1, SQL_CALLS_MOST]);
        for (const bad of ['', '0', '-5', '1.5', '1e3', '0x10', 'many', '007', '9'.repeat(16)]) expect(numbers(bad, bad), bad).toEqual([LINKS_MOST, SQL_CALLS_MOST]);
    });

    it('takes the most records, the most questions to the nodes and the most links of a sweep the same way', () => {
        const numbers = (rows?: string, fetches?: string, tidy?: string): [number, number, number] => {
            const set = settingsOf({ ...base, GUARD_ROWS_MOST: rows, GUARD_FETCH_MOST: fetches, GUARD_TIDY_MOST: tidy })!;
            return [set.rowsMost, set.fetchMost, set.tidyMost];
        };
        expect(numbers()).toEqual([ROWS_MOST, FETCHES_MOST, TIDY_MOST]);
        expect([ROWS_MOST, FETCHES_MOST, TIDY_MOST]).toEqual([200000, 40, 5]);
        expect(numbers('5000000', '900', ' 25 ')).toEqual([5000000, 900, 25]);
        for (const bad of ['', '0', '-5', '1.5', 'many']) expect(numbers(bad, bad, bad), bad).toEqual([ROWS_MOST, FETCHES_MOST, TIDY_MOST]);
    });

    it('takes the most calls outward of one request and the sweep\'s interval, the interval only from its least up', () => {
        const numbers = (calls?: string, every?: string): [number, number] => {
            const set = settingsOf({ ...base, GUARD_CALLS_MOST: calls, GUARD_SWEEP_EVERY: every })!;
            return [set.callsMost, set.sweepEvery];
        };
        expect(numbers()).toEqual([CALLS_MOST, SWEEP_EVERY]);
        expect(numbers('1000', '3600')).toEqual([1000, 3600]);
        expect(numbers('7', String(SWEEP_EVERY_LEAST))).toEqual([7, SWEEP_EVERY_LEAST]);
        expect(numbers('0', String(SWEEP_EVERY_LEAST - 1))).toEqual([CALLS_MOST, SWEEP_EVERY]);
        for (const bad of ['', '-5', '1.5', 'often']) expect(numbers(bad, bad), bad).toEqual([CALLS_MOST, SWEEP_EVERY]);
    });
});

describe('a page on another host of the site', () => {
    const API = `api.${HOST}`;
    const lid = { lid: seat(1) };

    /** A world whose guard is on a host of its own, with the page at ORIGIN named as the setting writes it. */
    function apart(pages: string | undefined): World {
        return world({ GUARD_HOSTS: API, GUARD_PAGES: pages });
    }

    function fromPage(w: World, op: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<Response> {
        const method = init.method ?? 'POST';
        const headers = { origin: ORIGIN, 'sec-fetch-site': 'same-site', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7', ...init.headers };
        const request = new Request(`https://${API}/api/guard/${op}`, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(init.body ?? {}) } : {}) });
        return serve(request, w.env, { waitUntil: p => void w.waited.push(p) }, { fetch: w.nodes.fetch, clock: w.clock, sweeps: () => w.sweeps(), kept: w.kept, unpaidNew: true });
    }

    it('reads the pages as URLs and keeps their https origins alone', () => {
        const base: HostEnv = { GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: SALT };
        const pages = (text?: string): readonly string[] => settingsOf({ ...base, GUARD_PAGES: text })!.pages;
        expect(pages()).toEqual([]);
        expect(pages('')).toEqual([]);
        expect(pages(' , ')).toEqual([]);
        expect(pages('https://Gift.Example/')).toEqual([ORIGIN]);
        expect(pages(' https://gift.example , https://GIFT.example:443/x?y#z, https://b.example:8443/ ')).toEqual([ORIGIN, 'https://b.example:8443']);
        expect(pages('http://gift.example, gift.example, *, null, https://, ftp://gift.example')).toEqual([]);
        expect(pages(7 as unknown as string)).toEqual([]);
    });

    it('is taken, and may read the answer, while the door is shut to every other site', async () => {
        const w = apart('https://Gift.Example/');
        const res = await fromPage(w, 'look', { body: lid });
        expect(res.status).toBe(200);
        expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
        expect(res.headers.get('vary')).toBe('Origin');
        expect(res.headers.get('cross-origin-resource-policy')).toBe('same-site');
        expect(res.headers.get('access-control-allow-credentials')).toBeNull();
        // The guard's own word for a link it does not hold: the request reached it.
        expect(await res.json()).toEqual({ refused: 'unknown' });
        expect(w.db.calls).toBeGreaterThan(0);
        const other = await fromPage(w, 'look', { body: lid, headers: { origin: 'https://elsewhere.example', 'sec-fetch-site': 'cross-site' } });
        expect(other.status).toBe(403);
        expect(other.headers.get('access-control-allow-origin')).toBeNull();
    });

    it('has its preflight answered with no database, no node and no sweep', async () => {
        const w = apart('https://Gift.Example/');
        w.sweeps = () => true;
        w.kept.sweepAt = w.clock.t - 1;
        for (const path of ['look', 'quote?own=1', 'version']) {
            const res = await fromPage(w, path, { method: 'OPTIONS', headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
            expect(res.status, path).toBe(204);
            expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
            expect(res.headers.get('access-control-allow-methods')).toBe('POST');
            expect(res.headers.get('access-control-max-age')).toBe('7200');
        }
        expect(w.db.calls).toBe(0);
        expect(w.nodes.urls).toEqual([]);
        expect(w.waited).toHaveLength(0);
    });

    it('is not taken where no page is named: its preflight is a method like any other, and no answer carries a CORS header', async () => {
        for (const pages of [undefined, '', 'http://gift.example']) {
            const w = apart(pages);
            const pre = await fromPage(w, 'look', { method: 'OPTIONS' });
            expect(pre.status, String(pages)).toBe(405);
            expect(pre.headers.get('access-control-allow-origin')).toBeNull();
            const post = await fromPage(w, 'look', { body: lid });
            expect(post.status).toBe(403);
            expect([...post.headers.keys()].filter(k => k.startsWith('access-control-'))).toEqual([]);
            expect(post.headers.get('cross-origin-resource-policy')).toBe('same-origin');
            expect(w.db.calls).toBe(0);
        }
    });

    it('lets the page read "busy" when the database fails', async () => {
        const w = apart('https://Gift.Example/');
        w.db.broken = true;
        const res = await fromPage(w, 'look', { body: lid });
        expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
        const text = await res.text();
        expect(JSON.parse(text)).toEqual(BUSY);
        expect(text).not.toContain('links');
    });
});

describe('version', () => {
    /** Every change the database ever took, on its one connection. */
    const changes = (w: World): number | null => numberIn(w.db, 'SELECT total_changes()');

    it('tells the schema of the database and the commit, in one read, with no write, no guard and no sweep', async () => {
        const w = world({ GUARD_COMMIT: ' 3C9E716 ' });
        w.sweeps = () => true;
        w.kept.sweepAt = w.clock.t - 1;
        const before = changes(w);
        const schema = numberIn(w.db, "SELECT v FROM meta WHERE k = 'schema'");
        expect(schema).toBeGreaterThanOrEqual(2);
        expect(await w.say('version', {})).toEqual({ version: { schema, commit: '3c9e716' } });
        expect(w.db.calls).toBe(1);
        expect(changes(w)).toBe(before);
        expect(w.waited).toHaveLength(0);
        // The sweep that was due is still due: the next request that reaches the guard runs it.
        expect(w.kept.sweepAt).toBe(w.clock.t - 1);
        expect(w.nodes.urls).toEqual([]);
    });

    it('reads a commit of 7 to 40 hexadecimal digits, and nothing else', () => {
        const base: HostEnv = { GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: SALT };
        const commit = (text?: string): string | null => settingsOf({ ...base, GUARD_COMMIT: text })!.commit;
        expect(commit('3c9e716')).toBe('3c9e716');
        expect(commit('a'.repeat(40))).toBe('a'.repeat(40));
        for (const bad of [undefined, '', '3c9e71', 'a'.repeat(41), 'main', '3c9e716 x', 'g'.repeat(7), 7 as unknown as string]) expect(commit(bad), String(bad)).toBeNull();
    });

    it('reads the commit the platform deployed when the commit setting gives none, and the setting first', () => {
        const base: HostEnv = { GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: SALT };
        const commit = (env: Partial<HostEnv>): string | null => settingsOf({ ...base, ...env })!.commit;
        expect(commit({ GUARD_COMMIT: '3c9e716', CF_PAGES_COMMIT_SHA: 'b'.repeat(40) })).toBe('3c9e716');
        expect(commit({ CF_PAGES_COMMIT_SHA: 'B'.repeat(40) })).toBe('b'.repeat(40));
        expect(commit({ GUARD_COMMIT: 'main', CF_PAGES_COMMIT_SHA: 'b'.repeat(40) })).toBe('b'.repeat(40));
        for (const bad of [undefined, '', 'main', 'a'.repeat(41)]) expect(commit({ CF_PAGES_COMMIT_SHA: bad }), String(bad)).toBeNull();
        expect(commit({ GUARD_COMMIT: 'main', CF_PAGES_COMMIT_SHA: 'main' })).toBeNull();
    });

    it('tells null for what it does not know', async () => {
        const w = world();
        w.db.sqlite.exec("DELETE FROM meta WHERE k = 'schema'");
        expect(await w.say('version', {})).toEqual({ version: { schema: null, commit: null } });
    });

    it('says nothing, and reads nothing, while the switch is off', async () => {
        for (const mode of [undefined, 'off']) {
            const w = world({ GUARD_MODE: mode, GUARD_COMMIT: '3c9e716' });
            const res = await w.post('version', {});
            expect(res.status).toBe(404);
            expect(await res.text()).toBe('');
            expect(w.db.calls).toBe(0);
        }
    });

    it('answers busy when the database fails, and nothing the database said goes anywhere', async () => {
        const w = world();
        w.db.broken = true;
        const res = await w.post('version', {});
        const text = await res.text();
        expect(res.status).toBe(200);
        expect(JSON.parse(text)).toEqual(BUSY);
        expect(text).not.toContain('links');
        expect(w.waited).toHaveLength(0);
    });

    it('answers busy where no database is bound', async () => {
        const w = world({ DB: undefined });
        expect(await w.say('version', {})).toEqual(BUSY);
    });

    it('answers busy when the database does not answer in the time the guard waits for its store', async () => {
        const w = world();
        w.db.gate = new Promise(() => undefined);
        vi.useFakeTimers();
        try {
            const asked = w.post('version', {});
            await vi.advanceTimersByTimeAsync(STORE_MS + 1);
            const res = await asked;
            expect(res.status).toBe(200);
            expect(await res.json()).toEqual(BUSY);
        } finally {
            vi.useRealTimers();
        }
    });
});
