// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import schema from './schema.sql?raw';
import { freeFrom, type Rule } from '../../../src/core/guard/rule';
import { AGAIN_ALL_MS, AGAIN_MOST_MS, AGAIN_MS, STORE_MS, makeGuard, type Answer, type Guard } from '../guard';
import type { Chain, Line, Store, Timer } from '../ports';
import { FakeChain, RULE, T0, link, seat, txid, type TestLink } from '../testkit';
import { CALLS_MOST, SQL_CALLS_MOST, callBudget, countedSql, sqlEntries, sqlLine, sqlMarks, sqlStore, sqlSweep, type CountedSql, type Sql, type SqlRows, type SqlValue } from './sql';

/*
 * A crowd at one link, as the hosted guard meets it: every ask has a guard of its own, its own count of calls to
 * the one database and its own budget of calls outward, from which its questions to the chain are taken as
 * well, and all of them arrive in the same instant. Time here is made up, so that every run is the
 * same run: a call to the database takes a few made-up milliseconds, and the guard waits by the same clock.
 * Those who are told "try again" come back together as the next wave, as the page does.
 */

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

/** A clock that moves only when something waits for it: the earliest wait ends, and time is then that moment. */
class MadeUpTime {
    now = 0;
    private seq = 0;
    private readonly waits: { at: number; seq: number; fn: () => void; live: boolean }[] = [];

    after(ms: number, fn: () => void): () => void {
        const wait = { at: this.now + ms, seq: this.seq++, fn, live: true };
        this.waits.push(wait);
        return () => {
            wait.live = false;
        };
    }

    /** Runs until `all` is settled: whatever can go on without waiting goes on, then the earliest wait ends. */
    async run<T>(all: Promise<T>): Promise<T> {
        let settled = false;
        const done = all.finally(() => {
            settled = true;
        });
        for (;;) {
            await new Promise(next => setImmediate(next));
            if (settled) return done;
            let first = -1;
            for (let i = 0; i < this.waits.length; i++) {
                const w = this.waits[i]!;
                if (w.live && (first < 0 || w.at < this.waits[first]!.at || (w.at === this.waits[first]!.at && w.seq < this.waits[first]!.seq))) first = i;
            }
            if (first < 0) throw new Error('Nothing is waited for, and the crowd is not done');
            const [wait] = this.waits.splice(first, 1);
            this.now = wait!.at;
            wait!.fn();
        }
    }
}

/**
 * How long a call to the database takes, in made-up milliseconds. `even`: every call the same, so that asks made
 * together stay in step for as long as nothing parts them. `uneven`: between 5 and 25, by chance.
 */
type Latency = 'even' | 'uneven';

/** The database behind a wait: every call takes its time, then runs as one step. */
function farAway(db: DatabaseSync, time: MadeUpTime, chance: () => number, latency: Latency): Sql {
    const run = (sql: string, params: readonly SqlValue[]): SqlRows => db.prepare(sql).all(...params) as SqlRows;
    const arrive = (): Promise<void> => new Promise(done => time.after(latency === 'even' ? 15 : 5 + Math.floor(chance() * 21), done));
    return {
        async all(sql, params) {
            await arrive();
            return run(sql, params);
        },
        async batch(list) {
            await arrive();
            db.exec('BEGIN');
            try {
                const out = list.map(s => run(s.sql, s.params));
                db.exec('COMMIT');
                return out;
            } catch (err) {
                db.exec('ROLLBACK');
                throw err;
            }
        },
    };
}

interface Crowd {
    /** How many were handed a gift in each wave, first wave first. */
    readonly waves: number[];
    /** The longest any one ask took, in made-up milliseconds. */
    readonly longest: number;
    /** The gifts handed out, by seat. */
    readonly gifts: Map<number, number>;
}

/**
 * `people` ask at once for a gift of a link that has one for each; whoever is told to try again asks again with
 * the others who were. With `waits` false the guard's wait after a lost write is no time at all, which is how it
 * read again before it waited.
 */
async function crowd(people: number, waits: boolean, latency: Latency, seed = 20261207): Promise<Crowd> {
    const db = new DatabaseSync(':memory:');
    db.exec(schema);
    const time = new MadeUpTime();
    const chance = seeded(seed);
    const chain = new FakeChain();
    const clock = { now: () => T0 };
    const salt = new Uint8Array(32).fill(7);
    const timer: Timer = { after: (ms, fn) => time.after(waits || ms > AGAIN_MOST_MS ? ms : 0, fn) };
    let ms = 1_700_000_000_000;
    const guard = (): Guard => {
        // One budget for the ask's calls to the database and its questions to the chain, as the host gives it.
        const budget = callBudget(CALLS_MOST);
        const sql = countedSql(farAway(db, time, chance, latency), SQL_CALLS_MOST, budget);
        const counted: Chain = {
            at: pkh => (budget.take() ? chain.at(pkh) : Promise.resolve('unknown')),
            spentOf: txid => (budget.take() ? chain.spentOf(txid) : Promise.resolve('unknown')),
        };
        return makeGuard({
            store: sqlStore(sql, { clock, millis: () => (ms += 2) }),
            marks: sqlMarks(sql, clock),
            entries: sqlEntries(sql),
            chain: counted,
            clock,
            random: { bytes: n => new Uint8Array(n).map(() => Math.floor(chance() * 256)) },
            salt,
            timer,
            unpaidNew: true,
        });
    };
    const l: TestLink = await link(people);
    expect(await time.run(guard().handle('new', l.body, '203.0.113.7'))).toEqual({ ok: true });
    chain.fund(l.pkh);

    const gifts = new Map<number, number>();
    const waves: number[] = [];
    let longest = 0;
    let waiting = Array.from({ length: people }, (_, i) => i + 1);
    while (waiting.length > 0 && waves.length < 20) {
        const from = time.now;
        const answers = await time.run(
            Promise.all(
                waiting.map(async (n): Promise<Answer> => {
                    const a = await guard().handle('ask', { lid: l.lid, kProof: l.kProof, seat: seat(n) }, `198.51.${Math.floor(n / 250)}.${(n % 250) + 1}`);
                    longest = Math.max(longest, time.now - from);
                    return a;
                }),
            ),
        );
        const again: number[] = [];
        answers.forEach((a, at) => {
            if ('gift' in a) gifts.set(waiting[at]!, a.gift.i);
            else {
                // Nobody is told anything but "try again".
                expect(a).toEqual({ refused: 'busy' });
                again.push(waiting[at]!);
            }
        });
        waves.push(waiting.length - again.length);
        waiting = again;
    }
    expect(waiting).toEqual([]);
    return { waves, longest, gifts };
}

describe('a crowd at one link, every ask with a guard and a budget of calls of its own', () => {
    /** The waves each crowd takes: without the wait after a lost write, and with it. */
    const CROWDS: readonly (readonly [people: number, latency: Latency, before: number, after: number])[] = [
        // In step, one write wins each round and the others have spent two calls on it.
        [40, 'even', 3, 2],
        [80, 'even', 6, 2],
        // Out of step by the database's own uneven time, more win each round even without the wait.
        [40, 'uneven', 2, 2],
        [80, 'uneven', 3, 2],
    ];

    it.each(CROWDS)('%i asking at once, the database\'s time %s: each is handed a gift of their own, in %i waves without the wait after a lost write and %i with it', async (people, latency, wavesBefore, wavesAfter) => {
        const before = await crowd(people, false, latency);
        const after = await crowd(people, true, latency);
        for (const run of [before, after]) {
            expect(run.gifts.size).toBe(people);
            expect(new Set(run.gifts.values()).size).toBe(people);
            expect(run.waves.reduce((sum, n) => sum + n, 0)).toBe(people);
        }
        expect(before.waves.length).toBe(wavesBefore);
        expect(after.waves.length).toBe(wavesAfter);
        // With the wait most are served by the first wave, and more of them than without it.
        expect(after.waves[0]).toBeGreaterThan(before.waves[0]!);
        expect(after.waves[0]).toBeGreaterThan(people * 0.6);
        // No ask took longer in all than the guard waits for a single call to the store.
        expect(after.longest).toBeLessThan(STORE_MS);
    });

    it('waits a short time that grows, and never long in all', () => {
        expect(AGAIN_MS).toBe(20);
        expect(AGAIN_MOST_MS).toBe(150);
        expect(AGAIN_ALL_MS).toBeLessThan(STORE_MS);
    });
});

/*
 * The same with a line (`Line`), at a database that does one thing at a time: a call travels to it, waits until those
 * before it are done, is done, and travels back. Two hundred calls at once are then two hundred calls one after
 * another, as they are at the host's. People come within two seconds of the set time; whoever is told to try again
 * does after a while, and whoever is told a moment comes at it.
 */

/** There and back, and how long a reading and a writing keep the database, in made-up milliseconds. */
const TRIP = 20;
const READS = 1;
const WRITES = 3;
/** How long the chain takes to answer. */
const CHAIN = 1300;
/** A page waits this long for an answer. */
const PAGE = 15000;

/**
 * The same database with no time at all: a call is done before any made-up moment passes, so a read and the write
 * after it see nothing of anybody else between them.
 */
function atOnce(db: DatabaseSync): Sql {
    const run = (sql: string, params: readonly SqlValue[]): SqlRows => db.prepare(sql).all(...params) as SqlRows;
    return {
        all: async (sql, params) => run(sql, params),
        batch: async list => {
            db.exec('BEGIN');
            try {
                const out = list.map(x => run(x.sql, x.params));
                db.exec('COMMIT');
                return out;
            } catch (err) {
                db.exec('ROLLBACK');
                throw err;
            }
        },
    };
}

/** A database that does one call at a time. */
function queueing(db: DatabaseSync, time: MadeUpTime): Sql {
    let free = 0;
    const prepared = new Map<string, ReturnType<DatabaseSync['prepare']>>();
    const run = (sql: string, params: readonly SqlValue[]): SqlRows => {
        let statement = prepared.get(sql);
        if (!statement) prepared.set(sql, (statement = db.prepare(sql)));
        return statement.all(...params) as SqlRows;
    };
    const wait = (ms: number): Promise<void> => new Promise(done => time.after(ms, done));
    const call = async <T>(takes: number, fn: () => T): Promise<T> => {
        const at = Math.max(time.now + TRIP / 2, free);
        free = at + takes;
        await wait(at - time.now);
        const out = fn();
        await wait(takes + TRIP / 2);
        return out;
    };
    return {
        all: (sql, params) => call(sql.startsWith('SELECT') ? READS : WRITES, () => run(sql, params)),
        batch: list =>
            call(WRITES + list.length * 0.3, () => {
                db.exec('BEGIN');
                try {
                    const out = list.map(x => run(x.sql, x.params));
                    db.exec('COMMIT');
                    return out;
                } catch (err) {
                    db.exec('ROLLBACK');
                    throw err;
                }
            }),
    };
}

interface RushOptions {
    readonly people: number;
    readonly gifts: number;
    readonly rule?: Partial<Rule>;
    /** The network of person number `n`; each their own when left out. */
    readonly net?: (n: number) => number;
    /** The line in place of the one in SQL, for a test that breaks it; the database's, likewise. */
    readonly line?: (line: Line) => Line;
    readonly sql?: (sql: Sql, chance: () => number) => Sql;
    /** What happens besides, from the moment people come on. */
    readonly besides?: (world: { sql: Sql; store: Store; db: DatabaseSync; l: TestLink; now: () => number; wait: (ms: number) => Promise<void> }) => Promise<void>;
    readonly seed?: number;
    /** The lighter line of big links (`GuardDeps.light`). */
    readonly light?: boolean;
    /** Told to come back later than this many made-up milliseconds from now, a person goes away instead. */
    readonly patience?: number;
}

interface Rush {
    /** When each person first asked, in made-up milliseconds from the set time. */
    readonly firstAt: Map<number, number>;
    /** The last answer of each person, by number, and when it came, in made-up milliseconds from the set time. */
    readonly end: Map<number, Answer>;
    readonly last: number;
    /** The longest one ask took, the most calls one made, how often somebody was told to try again, and how often the record was written. */
    readonly longest: number;
    readonly calls: number;
    readonly busy: number;
    readonly writes: number;
    readonly record: any;
    readonly db: DatabaseSync;
    readonly l: TestLink;
}

const OPENS = T0 + 600;
const keyOf = (a: Answer): string => ('refused' in a ? a.refused : Object.keys(a)[0]!);

async function rush(o: RushOptions): Promise<Rush> {
    const db = new DatabaseSync(':memory:');
    db.exec(schema);
    const time = new MadeUpTime();
    const chance = seeded(o.seed ?? 20261209);
    const wait = (ms: number): Promise<void> => new Promise(done => time.after(ms, done));
    /** Time begins when the gifts go out; the link was made before. */
    let open = false;
    const clock = { now: () => (open ? OPENS + Math.floor(time.now / 1000) : T0) };
    const chain = new FakeChain();
    const plain = queueing(db, time);
    const far = o.sql ? o.sql(plain, chance) : plain;
    let ms = 1_700_000_000_000;
    let writes = 0;
    const counted: Sql = {
        async all(sql, params) {
            const rows = await far.all(sql, params);
            if (sql.startsWith('UPDATE links SET version') && rows.length === 1) writes++;
            return rows;
        },
        async batch(list) {
            const out = await far.batch(list);
            list.forEach((x, i) => {
                if (x.sql.startsWith('UPDATE links SET version') && out[i]!.length === 1) writes++;
            });
            return out;
        },
    };
    const guard = (): { guard: Guard; sql: CountedSql } => {
        const budget = callBudget(CALLS_MOST);
        const sql = countedSql(counted, SQL_CALLS_MOST, budget);
        const asked = async <T>(fn: () => Promise<T>): Promise<T | 'unknown'> => {
            if (!budget.take()) return 'unknown';
            await wait(CHAIN * (0.8 + 0.4 * chance()));
            return fn();
        };
        const line = sqlLine(sql);
        return {
            sql,
            guard: makeGuard({
                store: sqlStore(sql, { clock, millis: () => (ms += 2) }),
                marks: sqlMarks(sql, clock),
                entries: sqlEntries(sql),
                line: o.line ? o.line(line) : line,
                ...(o.light ? { light: true } : {}),
                chain: { at: pkh => asked(() => chain.at(pkh)), spentOf: id => asked(() => chain.spentOf(id)) },
                clock,
                random: { bytes: n => new Uint8Array(n).map(() => Math.floor(chance() * 256)) },
                salt: new Uint8Array(32).fill(7),
                timer: { after: (t, fn) => time.after(t, fn) },
                unpaidNew: true,
            }),
        };
    };

    const l = await link(o.gifts, { ...RULE, when: { kind: 'at', t: OPENS }, perNet: 1, ...o.rule });
    expect(await time.run(guard().guard.handle('new', l.body, 'giver'))).toEqual({ ok: true });
    chain.pay(txid(1), l.pkh);
    expect(await time.run(guard().guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver'))).toEqual({ ok: true });
    // The waits of the making are over, and time begins.
    const base = time.now;
    const now = (): number => time.now - base;
    const from = clock.now;
    clock.now = () => (open ? OPENS + Math.floor(now() / 1000) : from());
    open = true;
    writes = 0;

    const end = new Map<number, Answer>();
    let last = 0;
    let longest = 0;
    let calls = 0;
    let busy = 0;
    const firstAt = new Map<number, number>();
    const person = async (n: number): Promise<void> => {
        await wait(chance() * 2000);
        firstAt.set(n, now());
        let tries = 0;
        for (let k = 0; k < 60; k++) {
            const g = guard();
            const started = now();
            const a = await g.guard.handle('ask', { lid: l.lid, kProof: l.kProof, seat: seat(n) }, `net-${o.net ? o.net(n) : n}`);
            longest = Math.max(longest, now() - started);
            calls = Math.max(calls, g.sql.calls());
            end.set(n, a);
            last = Math.max(last, now());
            const until = 'wait' in a && !a.kept ? a.wait : 'refused' in a ? a.until : undefined;
            if ('refused' in a && a.refused === 'busy') {
                busy++;
                await wait(Math.min(30000, 2000 * 2 ** tries++) + chance() * 2000);
            } else if (until !== undefined) {
                tries = 0;
                if (o.patience !== undefined && (until - OPENS) * 1000 - now() > o.patience) return;
                await wait(Math.max(0, (until - OPENS) * 1000 - now()) + chance() * 2000);
            } else return;
        }
    };
    const besides = o.besides?.({ sql: far, store: sqlStore(far, { clock }), db, l, now: clock.now, wait });
    await time.run(Promise.all([besides, ...Array.from({ length: o.people }, (_, i) => person(i + 1))]));
    const row = db.prepare('SELECT data FROM links WHERE lid = ?').get(l.lid) as { data: string } | undefined;
    return { firstAt, end, last, longest, calls, busy, writes, record: row ? JSON.parse(row.data) : null, db, l };
}

/**
 * What must hold after every crowd, however it went: no gift has two holders, there are as many seats as gifts
 * handed out, no network has more than its share (in a round, where each is counted for itself), no more were handed
 * out by any moment than the rounds had let out by then, and everybody was answered what the record says.
 */
function sound(r: Rush): void {
    const rec = r.record;
    const rule: Rule = rec.rule;
    const handed: { a: number; h: number[] }[] = rec.st.filter((x: { h?: number[] }) => x.h);
    for (const x of handed) expect(x.h).toHaveLength(1);
    expect(handed).toHaveLength(rec.seats.length);
    expect(new Set(handed.map(x => x.h[0])).size).toBe(rec.seats.length);
    rec.seats.forEach((x: unknown[], at: number) => expect(rec.st[x[2] as number].h).toEqual([at]));

    const free = rule.when.kind === 'drip' && rule.after ? freeFrom(rule.when, rec.st.length) : Infinity;
    const shares = new Map<string, number>();
    for (const [, net, gift, , , round] of rec.seats) {
        if (rec.st[gift].a >= free) continue;
        const key = `${net}:${rule.each ? round : ''}`;
        shares.set(key, (shares.get(key) ?? 0) + 1);
    }
    for (const n of shares.values()) expect(n).toBeLessThanOrEqual(rule.perNet);
    if (rule.when.kind === 'drip') {
        const { t, k, everySec } = rule.when;
        for (let j = 0; j * k < rec.st.length; j++) {
            expect(handed.filter(x => x.a < t + (j + 1) * everySec).length).toBeLessThanOrEqual(k * (j + 1));
            if (rule.each) expect(rec.seats.filter((x: unknown[]) => x[5] === j && rec.st[x[2] as number].a < t + (j + 1) * everySec).length).toBeLessThanOrEqual(k * (j + 1));
        }
        for (const x of handed) expect(x.a).toBeGreaterThanOrEqual(t);
    }
    for (const [n, a] of r.end) {
        const row = rec.seats.find((x: unknown[]) => x[0] === seat(n));
        if ('gift' in a) expect(a.gift.i).toBe(row?.[2]);
        else if (keyOf(a) !== 'busy') expect(row).toBeUndefined();
    }
}
const ended = (r: Rush): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const a of r.end.values()) out[keyOf(a)] = (out[keyOf(a)] ?? 0) + 1;
    return out;
};

describe('a crowd at one link with a line, at a database that does one thing at a time', () => {
    it('three hundred at once for a hundred gifts: everybody is answered within seconds, and a few writes hand out all of them', async () => {
        const r = await rush({ people: 300, gifts: 100 });
        sound(r);
        expect(ended(r)).toEqual({ gift: 100, wait: 200 });
        expect(r.record.seats).toHaveLength(100);
        // People come over two seconds and the chain takes one: without a line it is the best part of a minute.
        expect(r.last).toBeLessThan(8000);
        expect(r.longest).toBeLessThan(PAGE / 2);
        expect(r.writes).toBeLessThan(30);
        // Nobody is told to try again, and no ask comes near what one request may do.
        expect(r.busy).toBe(0);
        expect(r.calls).toBeLessThan(SQL_CALLS_MOST / 2);
    });

    it('three hundred at once for a big link of a thousand gifts, with the lighter line: each has one of their own, within the calls one request may make', async () => {
        const r = await rush({ people: 300, gifts: 1000, light: true });
        sound(r);
        expect(ended(r)).toEqual({ gift: 300 });
        expect(r.record.seats).toHaveLength(300);
        expect(r.last).toBeLessThan(PAGE);
        expect(r.busy).toBe(0);
        expect(r.calls).toBeLessThan(SQL_CALLS_MOST);
        expect(r.db.prepare('SELECT seat FROM entries').all()).toEqual([]);
    });

    for (const people of [600, 1000]) {
        it(`${people} at once for a big link of a thousand gifts, with the lighter line: each has one of their own, and no ask outlasts the page's wait`, async () => {
            const r = await rush({ people, gifts: 1000, light: true });
            sound(r);
            expect(ended(r)).toEqual({ gift: people });
            expect(r.longest).toBeLessThan(PAGE);
            expect(r.calls).toBeLessThan(SQL_CALLS_MOST);
            expect(r.db.prepare('SELECT seat FROM entries').all()).toEqual([]);
        }, 120_000);
    }

    it('a gift for everybody: each has one of their own', async () => {
        const r = await rush({ people: 100, gifts: 100, seed: 7 });
        sound(r);
        expect(ended(r)).toEqual({ gift: 100 });
        expect(r.last).toBeLessThan(8000);
        expect(r.calls).toBeLessThan(SQL_CALLS_MOST / 2);
        // Nobody who was handed a gift stands in the line afterwards.
        expect(r.db.prepare('SELECT seat FROM entries').all()).toEqual([]);
    });

    it.each([1, 3])('four people to a network, and %i gifts for one: never more, and as many as that', async perNet => {
        const r = await rush({ people: 240, gifts: 100, rule: { perNet }, net: n => Math.floor(n / 4) });
        sound(r);
        const most = Math.min(100, [...Array(61).keys()].reduce((sum, net) => sum + Math.min(perNet, [...Array(240).keys()].filter(i => Math.floor((i + 1) / 4) === net).length), 0));
        expect(r.record.seats).toHaveLength(most);
        expect(r.busy).toBe(0);
        expect(r.last).toBeLessThan(8000);
    });

    it.each([1, 2, 3])('in rounds, each counted for itself, and what is left free for all (run %i)', async seed => {
        const when = { kind: 'drip', t: OPENS, k: 25, everySec: 60 } as const;
        // Fewer networks than gifts: the share of each is what holds in the rounds, and the rest goes after them.
        const r = await rush({ people: 150, gifts: 100, rule: { when, perNet: 1, each: 'round', after: 'free' }, net: n => n % 20, seed });
        sound(r);
        expect(r.record.seats).toHaveLength(100);
        // Every round handed out one for each network and no more, though more was let out; then the rest went at once.
        for (const round of [0, 1, 2]) expect(r.record.seats.filter((x: unknown[]) => x[5] === round)).toHaveLength(20);
        const free = freeFrom(when, 100);
        expect(r.record.seats.filter((x: number[]) => r.record.st[x[2]!].a < free)).toHaveLength(80);
        expect(r.busy).toBe(0);
        expect(r.longest).toBeLessThan(PAGE / 2);
    });

    it('in rounds with a share for the whole link: each round hands out what it lets out, within seconds', async () => {
        const when = { kind: 'drip', t: OPENS, k: 25, everySec: 60 } as const;
        const r = await rush({ people: 200, gifts: 75, rule: { when, perNet: 1 } });
        sound(r);
        expect(r.record.seats).toHaveLength(75);
        for (const j of [0, 1, 2]) {
            const of = r.record.st.map((x: { a: number }) => x.a - OPENS - j * 60).filter((a: number) => a >= 0 && a < 60);
            expect(of).toHaveLength(25);
            expect(Math.max(...of)).toBeLessThan(10);
        }
    });

    it('a write that was made and whose answer never came: whoever made it asks again, and no gift is lost or doubled', async () => {
        let made = 0;
        let late = 0;
        const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
        const wrote = (sql: string): boolean => sql.startsWith('UPDATE links SET version');
        const r = await rush({
            people: 150,
            gifts: 100,
            sql: sql => {
                /** Every second write that was made is not answered. */
                const lost = (rows: SqlRows | undefined): boolean => rows?.length === 1 && made++ % 2 === 1 && ++late > 0;
                return {
                    all: async (text, params) => {
                        const rows = await sql.all(text, params);
                        return wrote(text) && lost(rows) ? never() : rows;
                    },
                    batch: async list => {
                        const out = await sql.batch(list);
                        const at = list.findIndex(x => wrote(x.sql));
                        return at >= 0 && lost(out[at]) ? never() : out;
                    },
                };
            },
        });
        sound(r);
        expect(late).toBeGreaterThan(3);
        expect(ended(r)).toEqual({ gift: 100, wait: 50 });
    });

    it('the sweep in the middle of it: whoever it takes out of the line goes on without', async () => {
        let ran = 0;
        let most = 0;
        const r = await rush({
            people: 200,
            gifts: 100,
            besides: async ({ sql, db, now, wait }) => {
                for (let i = 0; i < 60; i++) {
                    await wait(100);
                    most = Math.max(most, Number((db.prepare('SELECT count(*) AS n FROM entries').get() as { n: number }).n));
                    if ((await sqlSweep(sql, now() + i * 600, { keepSec: 400 * 86400, due: 0 })).ran) ran++;
                }
            },
        });
        sound(r);
        expect(ran).toBe(60);
        expect(most).toBeGreaterThan(5);
        expect(ended(r)).toEqual({ gift: 100, wait: 100 });
        expect(r.last).toBeLessThan(PAGE);
    });

    it('the link deleted in the middle of it: there is no such link from then on, and nothing of its line stays', async () => {
        let standing = 0;
        const r = await rush({
            people: 200,
            gifts: 100,
            besides: async ({ db, l, now, wait }) => {
                while (standing === 0) {
                    await wait(50);
                    standing = Number((db.prepare('SELECT count(*) AS n FROM entries').get() as { n: number }).n);
                }
                // Read and deleted in one go, the moment people are first seen standing: when the delete falls does
                // not hang on how long anybody's calls take.
                const store = sqlStore(atOnce(db), { clock: { now } });
                const held = await store.get(l.lid);
                expect(held).not.toBeNull();
                expect(await store.delete(l.lid, held!.version)).toBe(true);
            },
        });
        expect(r.record).toBeNull();
        const out = ended(r);
        expect((out.gift ?? 0) + out.unknown!).toBe(200);
        expect(out.unknown).toBeGreaterThan(100);
        for (const table of ['entries', 'windows', 'nets', 'links']) expect(r.db.prepare(`SELECT * FROM ${table}`).all()).toEqual([]);
    });

    it.each(['throws', 'hangs'])('a line that now and then %s: those it happens to ask again, and all is as it would have been', async how => {
        const chance = seeded(5);
        let bad = 0;
        const r = await rush({
            people: 120,
            gifts: 60,
            line: line => {
                const maybe = <T>(fn: () => Promise<T>): Promise<T> => {
                    if (chance() >= 0.1) return fn();
                    bad++;
                    return how === 'throws' ? Promise.reject(new Error('no')) : new Promise<T>(() => undefined);
                };
                return { get: (...a) => maybe(() => line.get(...a)), join: (...a) => maybe(() => line.join(...a)), put: (...a) => maybe(() => line.put(...a)), peek: (...a) => maybe(() => line.peek(...a)) };
            },
        });
        sound(r);
        expect(bad).toBeGreaterThan(5);
        expect(r.busy).toBeGreaterThanOrEqual(bad);
        expect(ended(r)).toEqual({ gift: 60, wait: 60 });
    });
});

describe('a crowd at one link with a draw at the start, at a database that does one thing at a time', () => {
    it('three hundred within two seconds, on a hundred and twenty networks of one gift each, for a hundred gifts and a draw of 30 seconds: no gift twice, no network past its share, every winner handed theirs, and those who came later win too', async () => {
        // Those not handed a gift are told to come back when a winner's time to come for it is over; they go away instead,
        // so that every gift has one holder and nobody comes for a gift a winner left.
        const r = await rush({ people: 300, gifts: 100, rule: { windowSec: 30 }, net: n => n % 120, patience: 5 * 60_000 });
        sound(r);
        expect(r.record.seats).toHaveLength(100);
        // Every winner was handed the gift the record holds for them; nobody is left with "try again" as the last word.
        const said = ended(r);
        expect(said.gift).toBe(100);
        expect(said.busy).toBeUndefined();
        for (const x of r.record.seats as unknown[][]) expect(r.end.get(Number([...r.end.keys()].find(n => seat(n) === x[0])))).toMatchObject({ gift: { i: x[2] } });
        // The order is made by chance, not by who came first: of those who came in the later second, some win.
        const late = [...r.end.entries()].filter(([n, a]) => 'gift' in a && r.firstAt.get(n)! >= 1000).length;
        expect(late).toBeGreaterThanOrEqual(25);
    }, 120_000);

    it('sixty within two seconds on forty networks of one gift each, for twenty gifts: the draw is kept in numbers, and every winner and every seat not chosen reads the same', async () => {
        const r = await rush({ people: 60, gifts: 20, rule: { windowSec: 30 }, net: n => n % 40, patience: 5 * 60_000 });
        sound(r);
        const said = ended(r);
        expect(said.gift).toBe(20);
        expect(said.busy).toBeUndefined();
        // One seat a network was let in: forty names at the most, and more than there were gifts.
        const dr = r.record.dr;
        expect(dr.e).toBe(OPENS + 30);
        expect(dr.k).toBe(20);
        expect(dr.n).toBeGreaterThan(20);
        expect(dr.n).toBeLessThanOrEqual(40);
        expect(said.wait).toBe(dr.n - 20);
        const drawn = { end: OPENS + 30, entries: dr.n, gifts: 20, holding: 20 };
        for (const a of r.end.values()) {
            if ('gift' in a || 'wait' in a) expect(a).toMatchObject({ drawn });
            else expect('drawn' in a).toBe(false);
        }
    }, 120_000);
});
