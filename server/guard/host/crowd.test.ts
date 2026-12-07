// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import schema from './schema.sql?raw';
import { AGAIN_ALL_MS, AGAIN_MOST_MS, AGAIN_MS, STORE_MS, makeGuard, type Answer, type Guard } from '../guard';
import type { Chain, Timer } from '../ports';
import { FakeChain, T0, link, seat, type TestLink } from '../testkit';
import { CALLS_MOST, SQL_CALLS_MOST, callBudget, countedSql, sqlEntries, sqlMarks, sqlStore, type Sql, type SqlRows, type SqlValue } from './sql';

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
            // A place is asked of two nodes together, so it takes two; a gift is believed from the one that could be asked.
            at: pkh => (budget.take() ? (budget.take(), chain.at(pkh)) : Promise.resolve('unknown')),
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
        [40, 'even', 6, 3],
        [80, 'even', 11, 4],
        // Out of step by the database's own uneven time, more win each round even without the wait.
        [40, 'uneven', 2, 2],
        [80, 'uneven', 4, 2],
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
        // With the wait more are served by the first wave than without it, and never more waves are taken. How
        // many the first wave serves is bounded by the ask's budget, of which every place read takes two.
        expect(after.waves[0]).toBeGreaterThan(before.waves[0]!);
        expect(after.waves.length).toBeLessThanOrEqual(before.waves.length);
        expect(after.waves[0]).toBeGreaterThan(people * 0.3);
        // No ask took longer in all than the guard waits for a single call to the store.
        expect(after.longest).toBeLessThan(STORE_MS);
    });

    it('waits a short time that grows, and never long in all', () => {
        expect(AGAIN_MS).toBe(20);
        expect(AGAIN_MOST_MS).toBe(150);
        expect(AGAIN_ALL_MS).toBeLessThan(STORE_MS);
    });
});
