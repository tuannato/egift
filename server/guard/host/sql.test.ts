// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import schema from './schema.sql?raw';
import { FundsTaken, MemoryEntries, MemoryLine, MemoryMarks, MemoryStore, StoreFull, marginOf, type Chain, type Entries, type Line, type Marks, type Store } from '../ports';
import { NEW_PLACE_READS, TXIDS_MAX, makeGuard } from '../guard';
import { FakeChain, T0, link, txid } from '../testkit';
import { TIDY_SQL_NEEDS } from './serve';
import { CALLS_MOST, LINKS_MOST, ROWS_MOST, SQL_CALLS_MOST, TIDY_FIRST_SEC, callBudget, countedSql, sqlEntries, sqlLine, sqlMarks, sqlStore, sqlSweep, sqlTidied, type Sql, type SqlRows, type SqlValue } from './sql';

/*
 * The SQL adapters, run on the SQLite built into Node. One suite of the ports' rules is run against the adapters
 * in memory and against these alike, and one long made-up sequence of calls must be answered the same by both:
 * the guard's stories are told on the ones in memory, so what holds there must hold here.
 */

const turn = (): Promise<void> => new Promise(done => setTimeout(done, 0));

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

/**
 * The `Sql` port over one database in memory. Every call waits at least one turn before it runs, so calls made
 * at once run one after another in an order none of them chose; `turns` makes the wait differ from call to call.
 * A batch is one transaction.
 */
function shim(db: DatabaseSync, turns: () => number = () => 1): Sql & { statements: number } {
    const prepared = new Map<string, ReturnType<DatabaseSync['prepare']>>();
    const run = (sql: string, params: readonly SqlValue[]): SqlRows => {
        let statement = prepared.get(sql);
        if (!statement) prepared.set(sql, (statement = db.prepare(sql)));
        self.statements++;
        return statement.all(...params) as SqlRows;
    };
    const wait = async (): Promise<void> => {
        for (let i = Math.max(1, turns()); i > 0; i--) await turn();
    };
    const self = {
        statements: 0,
        async all(sql: string, params: readonly SqlValue[]): Promise<SqlRows> {
            await wait();
            return run(sql, params);
        },
        async batch(list: readonly { sql: string; params: readonly SqlValue[] }[]): Promise<SqlRows[]> {
            await wait();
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
    return self;
}

function database(): DatabaseSync {
    const db = new DatabaseSync(':memory:');
    db.exec(schema);
    return db;
}

/** One number read straight from the database, for a test. */
function count(db: DatabaseSync, sql: string, ...params: SqlValue[]): number {
    const row = db.prepare(sql).get(...params) as Record<string, unknown> | undefined;
    return Number(row ? Object.values(row)[0] : 0);
}

/** How many links the store counts as live, and how many records it counts as kept: what its two caps are judged by. */
async function liveLinks(sql: Sql): Promise<number> {
    const rows = await sql.all("SELECT (SELECT v FROM meta WHERE k = 'made') - (SELECT v FROM meta WHERE k = 'ended') AS n", []);
    return Number(rows[0]!.n);
}
async function rowsKept(sql: Sql): Promise<number> {
    const rows = await sql.all("SELECT (SELECT v FROM meta WHERE k = 'made') - (SELECT v FROM meta WHERE k = 'gone') AS n", []);
    return Number(rows[0]!.n);
}

/**
 * A record under each name, written as the store writes a new one, for a test of the entries alone: a seat waits
 * only under a link that has a record.
 */
function withLinks(db: DatabaseSync, ...names: string[]): DatabaseSync {
    for (const name of names) {
        db.prepare("INSERT INTO links (lid, version, data, made, tidy, num, live) VALUES (?, 1, '-', 0, 9999999999, (SELECT v FROM meta WHERE k = 'made') + 1, 1)").run(name);
        db.exec("UPDATE meta SET v = v + 1 WHERE k = 'made'");
    }
    return db;
}

interface World {
    readonly store: Store;
    readonly marks: Marks;
    readonly entries: Entries;
    readonly line: Line;
    /** The clock both the test and the adapters read. */
    readonly time: { now: number };
}

interface SqlWorld extends World {
    readonly db: DatabaseSync;
    readonly sql: Sql & { statements: number };
}

function memoryWorld(): World {
    const time = { now: 1_000_000 };
    const store = new MemoryStore();
    return { store, marks: new MemoryMarks({ now: () => time.now }), entries: new MemoryEntries(), line: new MemoryLine(store), time };
}

function sqlWorld(options: { mostLinks?: number; mostRows?: number; turns?: () => number; links?: readonly string[] } = {}): SqlWorld {
    const time = { now: 1_000_000 };
    const clock = { now: () => time.now };
    const db = withLinks(database(), ...(options.links ?? []));
    const sql = shim(db, options.turns);
    let ms = 1_700_000_000_000;
    return {
        db,
        sql,
        time,
        // Two milliseconds on at every insert: no two new records share a first version.
        store: sqlStore(sql, { clock, millis: () => (ms += 2), mostLinks: options.mostLinks, mostRows: options.mostRows }),
        marks: sqlMarks(sql, clock),
        entries: sqlEntries(sql),
        line: sqlLine(sql),
    };
}

/** A rank: 64 lower-case hexadecimal characters, in the order of the numbers given. */
const rank = (n: number): string => n.toString(16).padStart(64, '0');

const WORLDS: readonly (readonly [name: string, make: () => World])[] = [
    ['in memory', memoryWorld],
    // The names under which the suite lets seats wait have a record here, as the SQL entries ask.
    ['in SQL', () => sqlWorld({ links: ['l', 'm'] })],
];

describe.each(WORLDS)('the ports %s', (_name, make) => {
    describe('the store', () => {
        it('reads nothing where nothing was written', async () => {
            const { store } = make();
            expect(await store.get('a')).toBeNull();
        });

        it('writes a new record only where there is none', async () => {
            const { store } = make();
            expect(await store.put('a', 'one', null)).toBe(true);
            expect(await store.put('a', 'two', null)).toBe(false);
            expect((await store.get('a'))?.data).toBe('one');
            expect(await store.put('b', 'other', null)).toBe(true);
            expect((await store.get('b'))?.data).toBe('other');
        });

        it('writes over a record only at the version that was read, and the version changes with every write', async () => {
            const { store } = make();
            await store.put('a', 'one', null);
            const first = (await store.get('a'))!;
            expect(await store.put('a', 'two', first.version)).toBe(true);
            const second = (await store.get('a'))!;
            expect(second.data).toBe('two');
            expect(second.version).toBeGreaterThan(first.version);
            // The version read first is no longer the record's.
            expect(await store.put('a', 'late', first.version)).toBe(false);
            expect(await store.put('a', 'wrong', second.version + 1)).toBe(false);
            expect(await store.get('a')).toEqual(second);
            expect(await store.put('a', 'three', second.version)).toBe(true);
            expect((await store.get('a'))!.version).toBeGreaterThan(second.version);
        });

        it('does not write at a version where there is no record', async () => {
            const { store } = make();
            expect(await store.put('a', 'one', 1)).toBe(false);
            expect(await store.get('a')).toBeNull();
        });

        it('deletes only at the version that was read', async () => {
            const { store } = make();
            expect(await store.delete('a', 1)).toBe(false);
            await store.put('a', 'one', null);
            const first = (await store.get('a'))!;
            await store.put('a', 'two', first.version);
            expect(await store.delete('a', first.version)).toBe(false);
            expect((await store.get('a'))?.data).toBe('two');
            const second = (await store.get('a'))!;
            expect(await store.delete('a', second.version)).toBe(true);
            expect(await store.get('a')).toBeNull();
            expect(await store.delete('a', second.version)).toBe(false);
            // The name is free again.
            expect(await store.put('a', 'again', null)).toBe(true);
            expect((await store.get('a'))?.data).toBe('again');
        });

        it('ends a record as it writes one: only at the version that was read, and what is written stays under the name', async () => {
            const { store } = make();
            expect(await store.end('a', 'over', 1)).toBe(false);
            expect(await store.get('a')).toBeNull();
            await store.put('a', 'one', null);
            const first = (await store.get('a'))!;
            await store.put('a', 'two', first.version);
            expect(await store.end('a', 'over', first.version)).toBe(false);
            expect((await store.get('a'))?.data).toBe('two');
            const second = (await store.get('a'))!;
            expect(await store.end('a', 'over', second.version)).toBe(true);
            const third = (await store.get('a'))!;
            expect(third.data).toBe('over');
            expect(third.version).toBeGreaterThan(second.version);
            expect(await store.end('a', 'late', second.version)).toBe(false);
            // The name stays taken, and what is left is read, written and deleted as any record is.
            expect(await store.put('a', 'new', null)).toBe(false);
            expect(await store.put('a', 'still over', third.version)).toBe(true);
            const fourth = (await store.get('a'))!;
            expect(await store.delete('a', third.version)).toBe(false);
            expect(await store.delete('a', fourth.version)).toBe(true);
            expect(await store.get('a')).toBeNull();
            expect(await store.put('a', 'again', null)).toBe(true);
        });

        it('keeps a text as it was given', async () => {
            const { store } = make();
            const data = JSON.stringify({ text: 'quote \' " back \\ line \n nul-free, ünï, 字', list: [1, 2, 3] }) + 'x'.repeat(40_000);
            await store.put('a', data, null);
            expect((await store.get('a'))?.data).toBe(data);
        });
    });

    describe('the counts', () => {
        it('counts up, and reads without counting', async () => {
            const { marks } = make();
            expect(await marks.bump('k', 10, 0)).toBe(0);
            expect(await marks.bump('k', 10)).toBe(1);
            expect(await marks.bump('k', 10)).toBe(2);
            expect(await marks.bump('k', 10, 0)).toBe(2);
            expect(await marks.bump('k', 10, 1)).toBe(3);
            expect(await marks.bump('other', 10, 0)).toBe(0);
            expect(await marks.bump('other', 10)).toBe(1);
        });

        it('ends a count exactly its span after the first bump, whatever comes later', async () => {
            const { marks, time } = make();
            time.now = 100;
            expect(await marks.bump('k', 10)).toBe(1);
            time.now = 105;
            // A later bump with a longer span does not move the end.
            expect(await marks.bump('k', 1000)).toBe(2);
            time.now = 109;
            expect(await marks.bump('k', 10, 0)).toBe(2);
            expect(await marks.bump('k', 10)).toBe(3);
            time.now = 110;
            expect(await marks.bump('k', 10, 0)).toBe(0);
        });

        it('starts a count again at one once its end has come, with a new end', async () => {
            const { marks, time } = make();
            time.now = 100;
            await marks.bump('k', 10);
            await marks.bump('k', 10);
            time.now = 110;
            expect(await marks.bump('k', 20)).toBe(1);
            time.now = 129;
            expect(await marks.bump('k', 20)).toBe(2);
            time.now = 130;
            expect(await marks.bump('k', 20, 0)).toBe(0);
        });

        it('never starts a count by reading', async () => {
            const { marks, time } = make();
            time.now = 100;
            expect(await marks.bump('k', 10, 0)).toBe(0);
            time.now = 109;
            expect(await marks.bump('k', 10)).toBe(1);
            // The count began at 109, not at the read before it.
            time.now = 118;
            expect(await marks.bump('k', 10, 0)).toBe(1);
            time.now = 119;
            expect(await marks.bump('k', 10, 0)).toBe(0);
        });

        it('counts up to a most and no further, and leaves a count at its most as it is', async () => {
            const { marks, time } = make();
            time.now = 100;
            expect(await marks.bumpUnder('k', 10, 2)).toBe(1);
            expect(await marks.bumpUnder('k', 10, 2)).toBe(2);
            expect(await marks.bumpUnder('k', 10, 2)).toBeNull();
            expect(await marks.bump('k', 10, 0)).toBe(2);
            // A plain bump goes past a most; one under that most then adds nothing, one under a higher most adds one.
            expect(await marks.bump('k', 10)).toBe(3);
            expect(await marks.bumpUnder('k', 10, 3)).toBeNull();
            expect(await marks.bumpUnder('k', 10, 2)).toBeNull();
            expect(await marks.bumpUnder('k', 10, 4)).toBe(4);
            // Its end is still the first bump's, whatever the span of a later one.
            time.now = 109;
            expect(await marks.bumpUnder('k', 1000, 9)).toBe(5);
            // Once the end has come the count starts again at one, with a new end.
            time.now = 110;
            expect(await marks.bumpUnder('k', 20, 1)).toBe(1);
            expect(await marks.bumpUnder('k', 20, 1)).toBeNull();
            time.now = 129;
            expect(await marks.bump('k', 20, 0)).toBe(1);
            time.now = 130;
            expect(await marks.bump('k', 20, 0)).toBe(0);
            expect(await marks.bumpUnder('other', 20, 1)).toBe(1);
        });
    });

    describe('the entries', () => {
        it('takes a seat once, and says in again for a seat that is in', async () => {
            const { entries } = make();
            expect(await entries.add('l', 50, 'a', 'n1', rank(5), 3, 10)).toBe('in');
            expect(await entries.add('l', 50, 'a', 'n1', rank(5), 3, 10)).toBe('in');
            expect(await entries.add('l', 50, 'a', 'n2', rank(1), 3, 10)).toBe('in');
            expect(await entries.all('l', 50)).toEqual([['a', 'n1']]);
        });

        it('holds a network to its most and a window to its most', async () => {
            const { entries } = make();
            expect(await entries.add('l', 50, 'a', 'n1', rank(1), 2, 4)).toBe('in');
            expect(await entries.add('l', 50, 'b', 'n1', rank(2), 2, 4)).toBe('in');
            expect(await entries.add('l', 50, 'c', 'n1', rank(3), 2, 4)).toBe('net');
            expect(await entries.add('l', 50, 'd', 'n2', rank(4), 2, 4)).toBe('in');
            expect(await entries.add('l', 50, 'e', 'n3', rank(5), 2, 4)).toBe('in');
            expect(await entries.add('l', 50, 'f', 'n4', rank(6), 2, 4)).toBe('full');
            // A seat that is in is told so, whatever its network or the window holds by now.
            expect(await entries.add('l', 50, 'a', 'n1', rank(1), 2, 4)).toBe('in');
            expect(await entries.add('l', 50, 'e', 'n1', rank(5), 2, 4)).toBe('in');
            // A full network is said before a full window.
            expect(await entries.add('l', 50, 'g', 'n1', rank(7), 2, 4)).toBe('net');
            expect((await entries.all('l', 50)).map(e => e[0])).toEqual(['a', 'b', 'd', 'e']);
        });

        it('gives the seats by rank, two of one rank by seat, and a seat keeps its first rank', async () => {
            const { entries } = make();
            await entries.add('l', 50, 'm', 'n1', rank(900), 9, 9);
            await entries.add('l', 50, 'z', 'n2', rank(20), 9, 9);
            await entries.add('l', 50, 'b', 'n3', rank(20), 9, 9);
            await entries.add('l', 50, 'q', 'n4', rank(3), 9, 9);
            await entries.add('l', 50, 'a', 'n5', 'f'.repeat(64), 9, 9);
            // A second add of a seat changes nothing of it.
            await entries.add('l', 50, 'm', 'n9', rank(0), 9, 9);
            expect(await entries.all('l', 50)).toEqual([
                ['q', 'n4'],
                ['b', 'n3'],
                ['z', 'n2'],
                ['m', 'n1'],
                ['a', 'n5'],
            ]);
        });

        it('closes a window when it is read, and reads the same again', async () => {
            const { entries } = make();
            await entries.add('l', 50, 'a', 'n1', rank(2), 9, 9);
            await entries.add('l', 50, 'b', 'n2', rank(1), 9, 9);
            const list = await entries.all('l', 50);
            expect(list).toEqual([
                ['b', 'n2'],
                ['a', 'n1'],
            ]);
            expect(await entries.add('l', 50, 'c', 'n3', rank(0), 9, 9)).toBe('closed');
            // Closed is said to a seat that is in as well.
            expect(await entries.add('l', 50, 'a', 'n1', rank(2), 9, 9)).toBe('closed');
            expect(await entries.all('l', 50)).toEqual(list);
        });

        it('closes a window nobody entered', async () => {
            const { entries } = make();
            expect(await entries.all('l', 50)).toEqual([]);
            expect(await entries.add('l', 50, 'a', 'n1', rank(1), 9, 9)).toBe('closed');
            expect(await entries.all('l', 50)).toEqual([]);
        });

        it('clears a window and leaves it closed', async () => {
            const { entries } = make();
            await entries.add('l', 50, 'a', 'n1', rank(1), 9, 9);
            await entries.clear('l', 50);
            expect(await entries.add('l', 50, 'b', 'n1', rank(2), 9, 9)).toBe('closed');
            expect(await entries.all('l', 50)).toEqual([]);
            await entries.clear('l', 60);
            expect(await entries.add('l', 60, 'b', 'n1', rank(2), 9, 9)).toBe('closed');
        });

        it('keeps the windows of one link, and the links, apart', async () => {
            const { entries } = make();
            expect(await entries.add('l', 50, 'a', 'n1', rank(1), 1, 1)).toBe('in');
            expect(await entries.add('l', 60, 'a', 'n1', rank(1), 1, 1)).toBe('in');
            expect(await entries.add('m', 50, 'a', 'n1', rank(1), 1, 1)).toBe('in');
            expect(await entries.add('l', 50, 'b', 'n2', rank(2), 1, 1)).toBe('full');
            expect(await entries.add('l', 60, 'b', 'n1', rank(2), 1, 2)).toBe('net');
            await entries.all('l', 50);
            expect(await entries.add('l', 60, 'c', 'n2', rank(3), 1, 2)).toBe('in');
            expect(await entries.add('m', 50, 'c', 'n2', rank(3), 1, 2)).toBe('in');
            expect(await entries.all('l', 60)).toEqual([
                ['a', 'n1'],
                ['c', 'n2'],
            ]);
        });
    });
});

describe.each(WORLDS)('the line %s', (_name, make) => {
    /** A world with a record under the name `x`, and its version. */
    async function made(): Promise<World & { version: number }> {
        const w = make();
        await w.store.put('x', 'one', null);
        return { ...w, version: (await w.store.get('x'))!.version };
    }

    it('reads the record as the store does, with nobody in the line at first', async () => {
        const { line, store } = await made();
        expect(await line.get('x', 0, 25)).toEqual({ record: await store.get('x'), line: [] });
        expect(await line.get('none', 0, 25)).toEqual({ record: null, line: [] });
    });

    it('gives those in it by the second they joined, those of one second by their networks and then by their seats, and never more than asked for', async () => {
        const { line, store } = await made();
        await line.join('x', 'late', 'n1', 1002, 990, 25);
        // The seat that comes first by its name is not the first of its second: its network's name comes after.
        await line.join('x', 'cc', 'n3', 1001, 990, 25);
        await line.join('x', 'aa', 'n3', 1001, 990, 25);
        await line.join('x', 'bb', 'n2', 1001, 990, 25);
        const out = await line.join('x', 'first', 'n4', 999, 990, 25);
        const all = [['first', 'n4'], ['bb', 'n2'], ['aa', 'n3'], ['cc', 'n3'], ['late', 'n1']];
        expect(out).toEqual({ record: await store.get('x'), line: all });
        expect((await line.get('x', 990, 25)).line).toEqual(all);
        expect((await line.get('x', 990, 2)).line).toEqual(all.slice(0, 2));
        // Other links' lines are their own.
        await store.put('y', 'one', null);
        expect((await line.join('y', 'first', 'n9', 1000, 990, 25)).line).toEqual([['first', 'n9']]);
        expect((await line.get('x', 990, 25)).line).toEqual(all);
    });

    it('counts only those who joined at its moment or after it', async () => {
        const { line } = await made();
        await line.join('x', 'a', 'n1', 1000, 980, 25);
        await line.join('x', 'b', 'n2', 1001, 981, 25);
        expect((await line.get('x', 1000, 25)).line).toEqual([['a', 'n1'], ['b', 'n2']]);
        expect((await line.get('x', 1001, 25)).line).toEqual([['b', 'n2']]);
        expect((await line.get('x', 1002, 25)).line).toEqual([]);
        // The same whatever the network's name is: the greatest of a second is before the next one.
        const { line: other } = await made();
        for (const [i, net] of ['+', '0', '9', 'z', '~', '0000000000001005'].entries()) await other.join('x', `s${i}`, net, 1000, 980, 25);
        expect((await other.get('x', 1000, 25)).line).toHaveLength(6);
        expect((await other.get('x', 1001, 25)).line).toEqual([]);
        for (let i = 0; i < 6; i++) await other.join('x', `s${i}`, 'n', 1020, 1000, 25);
        expect((await other.get('x', 1001, 25)).line).toEqual([]);
        for (let i = 0; i < 6; i++) await other.join('x', `s${i}`, 'n', 1021, 1001, 25);
        expect((await other.get('x', 1021, 25)).line).toHaveLength(6);
    });

    it('a seat that joins again keeps its place while it still counts, and is given a new one once it does not', async () => {
        const { line } = await made();
        await line.join('x', 'a', 'n1', 1000, 980, 25);
        await line.join('x', 'b', 'n2', 1001, 981, 25);
        // At the very second it still counts by, as if its network's name were the least or the greatest there is.
        for (const [seat, net] of [['a', 'n3'], ['a', '+'], ['a', 'zz']] as const) expect((await line.join('x', seat, net, 1020, 1000, 25)).line).toEqual([['a', 'n1'], ['b', 'n2']]);
        expect((await line.join('x', 'a', 'n3', 1021, 1001, 25)).line).toEqual([['b', 'n2'], ['a', 'n3']]);
        expect((await line.get('x', 1021, 25)).line).toEqual([['a', 'n3']]);
    });

    it('joins nobody under a name that has no record', async () => {
        const { line, store } = make();
        expect(await line.join('x', 'a', 'n1', 1000, 980, 25)).toEqual({ record: null, line: [] });
        await store.put('x', 'one', null);
        expect((await line.get('x', 980, 25)).line).toEqual([]);
    });

    it('takes seats out with a write that is written, and nobody with one that lost', async () => {
        const { line, store, version } = await made();
        for (const [i, name] of ['a', 'b', 'c'].entries()) await line.join('x', name, `n${i}`, 1000 + i, 980, 25);
        expect(await line.put('x', 'two', version + 7, ['a', 'b'])).toBe(false);
        expect((await store.get('x'))?.data).toBe('one');
        expect((await line.get('x', 980, 25)).line).toHaveLength(3);

        // One of the two stands in no line: that is nothing.
        expect(await line.put('x', 'two', version, ['b', 'nobody'])).toBe(true);
        expect((await store.get('x'))?.data).toBe('two');
        expect((await line.get('x', 980, 25)).line).toEqual([['a', 'n0'], ['c', 'n2']]);

        // The same version again has lost, and takes nobody out.
        expect(await line.put('x', 'three', version, ['a'])).toBe(false);
        const now = (await store.get('x'))!;
        expect(now.data).toBe('two');
        expect(now.version).toBeGreaterThan(version);
        expect((await line.get('x', 980, 25)).line).toEqual([['a', 'n0'], ['c', 'n2']]);
        // With nobody to take out it is a write like any other.
        expect(await line.put('x', 'three', version, [])).toBe(false);
        expect(await line.put('x', 'three', now.version, [])).toBe(true);
        expect(await line.put('none', 'one', 1, ['a'])).toBe(false);
        expect(await store.get('none')).toBeNull();
        // Whoever left may join again.
        expect((await line.join('x', 'b', 'n7', 1003, 983, 25)).line.at(-1)).toEqual(['b', 'n7']);
    });

    it('one of many writers of one version wins, and only those it names are taken out', async () => {
        const { line, version } = await made();
        for (let i = 0; i < 20; i++) await line.join('x', `s${String(i).padStart(2, '0')}`, 'n', 1000, 980, 25);
        const won = await Promise.all(Array.from({ length: 20 }, (_, i) => line.put('x', `by ${i}`, version, [`s${String(i).padStart(2, '0')}`])));
        const winner = won.indexOf(true);
        expect(won.filter(Boolean)).toHaveLength(1);
        const left = await line.get('x', 980, 25);
        expect(left.record?.data).toBe(`by ${winner}`);
        expect(left.line).toHaveLength(19);
        expect(left.line.some(e => e[0] === `s${String(winner).padStart(2, '0')}`)).toBe(false);
    });
});

describe('the line in SQL', () => {
    const DAY = 86400;
    const lineRows = (db: DatabaseSync, lid = 'x'): [seats: number, marks: number] => [
        count(db, 'SELECT count(*) FROM entries WHERE lid = ? AND release = 0', lid),
        count(db, 'SELECT count(*) FROM windows WHERE lid = ? AND release = 0', lid),
    ];

    it('stands beside a draw and changes nothing of it, nor the draw anything of the line', async () => {
        const { line, entries, db } = sqlWorld({ links: ['x'] });
        await entries.add('x', 5000, 'a', 'n1', rank(2), 1, 2);
        await line.join('x', 'a', 'n1', 1000, 980, 25);
        await line.join('x', 'b', 'n1', 1001, 981, 25);
        // The draw's two limits count its own seats only, and it still takes one.
        expect(await entries.add('x', 5000, 'b', 'n1', rank(1), 1, 2)).toBe('net');
        expect(await entries.add('x', 5000, 'b', 'n2', rank(1), 1, 2)).toBe('in');
        expect(await entries.add('x', 5000, 'c', 'n3', rank(3), 1, 2)).toBe('full');
        expect(await entries.all('x', 5000)).toEqual([['b', 'n2'], ['a', 'n1']]);
        expect((await line.get('x', 980, 25)).line).toEqual([['a', 'n1'], ['b', 'n1']]);
        await entries.clear('x', 5000);
        expect((await line.get('x', 980, 25)).line).toEqual([['a', 'n1'], ['b', 'n1']]);
        // No seat is counted for a line, and nothing can be added to it as to a draw.
        expect(db.prepare('SELECT n, closed FROM windows WHERE release = 0').all()).toEqual([{ n: 0, closed: 1 }]);
        expect(count(db, 'SELECT count(*) FROM nets WHERE release = 0')).toBe(0);
        expect(await entries.add('x', 0, 'z', 'n1', rank(1), 9, 9)).toBe('closed');
    });

    it('goes with the next sweep, which leaves a live draw of the same link, and is made anew by the next to join', async () => {
        const { sql, line, entries, db } = sqlWorld({ links: ['x'] });
        const now = 1_000_000;
        await entries.add('x', now, 'a', 'n1', rank(1), 9, 9);
        for (const name of ['a', 'b', 'c']) await line.join('x', name, 'n1', now, now - 20, 25);
        await sqlSweep(sql, now, { keepSec: 400 * DAY, due: 0, most: 2 });
        // A run removes a bounded number: what is left keeps its mark, and still counts.
        expect(lineRows(db)).toEqual([1, 1]);
        expect((await line.get('x', now - 20, 25)).line).toHaveLength(1);
        await sqlSweep(sql, now + 600, { keepSec: 400 * DAY, due: 0 });
        expect(lineRows(db)).toEqual([0, 0]);
        expect(count(db, 'SELECT count(*) FROM entries')).toBe(1);
        expect(count(db, 'SELECT n FROM windows')).toBe(1);

        expect((await line.join('x', 'a', 'n1', now + 601, now + 581, 25)).line).toEqual([['a', 'n1']]);
        expect(lineRows(db)).toEqual([1, 1]);
        await sqlSweep(sql, now + 1200, { keepSec: 400 * DAY, due: 0 });
        expect(lineRows(db)).toEqual([0, 0]);
        expect(await entries.all('x', now)).toEqual([['a', 'n1']]);
    });

    it('goes with the link\'s record, deleted or swept for its age, and with no other\'s', async () => {
        const { sql, line, store, db, time } = sqlWorld();
        for (const lid of ['x', 'old', 'y']) {
            time.now += 10;
            await store.put(lid, 'one', null);
            await line.join(lid, 'a', 'n1', 1000, 980, 25);
        }
        expect(await store.delete('x', (await store.get('x'))!.version)).toBe(true);
        expect([lineRows(db, 'x'), lineRows(db, 'old'), lineRows(db, 'y')]).toEqual([[0, 0], [1, 1], [1, 1]]);
        // A seat that joins too late finds no record and leaves nothing behind; a name made again starts with nobody.
        expect(await line.join('x', 'b', 'n2', 1001, 981, 25)).toEqual({ record: null, line: [] });
        expect(lineRows(db, 'x')).toEqual([0, 0]);
        await store.put('x', 'again', null);
        expect((await line.get('x', 0, 25)).line).toEqual([]);
        // The run that removes a record for its age removes its line by the same rule.
        await sqlSweep(sql, time.now - 10 + 1000, { keepSec: 1000, due: 0, most: 0 });
        expect([lineRows(db, 'old'), lineRows(db, 'y')]).toEqual([[0, 0], [1, 1]]);
    });

    it('makes one call for each operation, and reads the line from its index alone', async () => {
        const { sql: inner, db } = sqlWorld({ links: ['x'] });
        const sql = countedSql(inner, 100);
        const asked: string[][] = [];
        const line = sqlLine({
            all: (text, params) => (asked.push([text]), sql.all(text, params)),
            batch: list => (asked.push(list.map(x => x.sql)), sql.batch(list)),
        });
        await line.get('x', 980, 25);
        expect(sql.calls()).toBe(1);
        await line.join('x', 'a', 'n1', 1000, 980, 25);
        expect(sql.calls()).toBe(2);
        expect(await line.put('x', 'two', 1, [])).toBe(true);
        expect(sql.calls()).toBe(3);
        // Nobody to take out: the store's own one statement. Otherwise both in one transaction.
        expect(asked.map(x => x.length)).toEqual([1, 3, 1]);
        expect(await line.put('x', 'three', 2, ['a'])).toBe(true);
        expect(sql.calls()).toBe(4);
        expect(asked.at(-1)).toHaveLength(2);
        expect(lineRows(db)).toEqual([0, 1]);

        const plan = (db.prepare(`EXPLAIN QUERY PLAN ${asked[0]![0]}`).all('x', '0', 25) as { detail: string }[]).map(r => r.detail);
        expect(plan.filter(d => d.includes('entries'))).toEqual([expect.stringContaining('COVERING INDEX entries_rank')]);
        expect(plan.some(d => d.startsWith('SCAN links') || d.startsWith('SCAN entries'))).toBe(false);
    });

    it('takes no value that is not a whole number or not text', async () => {
        const { line } = sqlWorld({ links: ['x'] });
        await expect(line.get('x', 1.5, 25)).rejects.toThrow();
        await expect(line.get('x', 1, Number.NaN)).rejects.toThrow();
        await expect(line.join('x', 7 as unknown as string, 'n', 1000, 980, 25)).rejects.toThrow();
        await expect(line.put('x', 'two', 1, [7 as unknown as string])).rejects.toThrow();
        // A moment before the beginning of time counts everybody.
        await line.join('x', 'a', 'n1', 0, -20, 25);
        expect((await line.get('x', -20, 25)).line).toEqual([['a', 'n1']]);
    });
});

describe('the same calls, the same answers', () => {
    it('answers a long made-up sequence of calls in SQL as in memory', async () => {
        const random = seeded(20261207);
        const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
        const memory = memoryWorld();
        const inSql = sqlWorld({ links: ['W', 'X'] });
        const worlds = [memory, inSql];
        // The versions each world gave for each name, newest last: a call names one by its place, since the
        // numbers themselves differ between the two.
        const seen = worlds.map(() => new Map<string, number[]>());
        const versionAt = (w: number, lid: string, back: number): number => {
            const list = seen[w].get(lid) ?? [];
            return list[list.length - 1 - back] ?? -1;
        };
        const names = ['A', 'B', 'C'];
        const windows = ['W', 'X'];
        const releases = [500, 600, 700];
        const seats = Array.from({ length: 14 }, (_, i) => `seat${i}`);
        const nets = ['n1', 'n2', 'n3', 'n4'];
        const keys = ['k1', 'k2', 'k3'];
        const answers: string[][] = [[], []];
        let calls = 0;

        for (let step = 0; step < 4000; step++) {
            const op = Math.floor(random() * 13);
            const lid = pick(names);
            const back = pick([0, 0, 0, 1, 2]);
            const data = `data${step}`;
            const window = pick(windows);
            const release = pick(releases);
            const seat = pick(seats);
            const net = pick(nets);
            const seatRank = rank(Math.floor(random() * 6));
            const ofNet = pick([1, 2, 3]);
            const inAll = pick([3, 5, 8]);
            const key = pick(keys);
            const span = pick([2, 5, 9]);
            const by = pick([1, 1, 0] as const);
            const most = pick([1, 2, 3]);
            const forward = pick([0, 1, 1, 3]);
            for (let w = 0; w < worlds.length; w++) {
                const world = worlds[w];
                let answer: unknown;
                if (op === 0 || op === 1) {
                    const got = await world.store.get(lid);
                    const list = seen[w].get(lid) ?? [];
                    answer = got === null ? null : [got.data, list.indexOf(got.version)];
                    if (got !== null && !list.includes(got.version)) seen[w].set(lid, [...list, got.version]);
                } else if (op === 2) answer = await world.store.put(lid, data, null);
                else if (op === 3) answer = await world.store.put(lid, data, versionAt(w, lid, back));
                // Every other write of this kind is an end: compared and answered as a write, in both.
                else if (op === 4) answer = step % 2 === 0 ? await world.store.end(lid, data, versionAt(w, lid, back)) : await world.store.put(lid, data, versionAt(w, lid, back));
                else if (op === 5) {
                    answer = step % 3 === 0 ? await world.store.delete(lid, versionAt(w, lid, back)) : 'skipped';
                    // The versions of a record that is gone are forgotten: the store in memory starts a name
                    // made again at the same number, which the one in SQL does not.
                    if (answer === true) seen[w].delete(lid);
                }
                else if (op === 6 || op === 7) answer = await world.entries.add(window, release, seat, net, seatRank, ofNet, inAll);
                else if (op === 8) answer = step % 7 === 0 ? await world.entries.all(window, release) : await world.entries.add(window, release, seat, net, seatRank, ofNet, inAll);
                else if (op === 9) answer = step % 40 === 0 ? ((await world.entries.clear(window, release)), 'cleared') : await world.marks.bump(key, span, 0);
                else if (op === 10) answer = await world.marks.bump(key, span, by);
                else if (op === 11) answer = await world.marks.bumpUnder(key, span, most);
                else {
                    world.time.now += forward;
                    answer = world.time.now;
                }
                answers[w].push(`${step}:${op}:${JSON.stringify(answer)}`);
                calls++;
            }
        }
        // At the end every window is read and every record and count compared.
        for (const window of windows) {
            for (const release of releases) {
                for (let w = 0; w < worlds.length; w++) answers[w].push(JSON.stringify(await worlds[w].entries.all(window, release)));
            }
        }
        for (const lid of names) for (let w = 0; w < worlds.length; w++) answers[w].push(JSON.stringify((await worlds[w].store.get(lid))?.data ?? null));
        for (const key of keys) for (let w = 0; w < worlds.length; w++) answers[w].push(String(await worlds[w].marks.bump(key, 1, 0)));

        expect(calls).toBe(8000);
        expect(answers[1]).toEqual(answers[0]);
        // The sequence did reach every kind of answer.
        const all = answers[0].join('\n');
        for (const word of ['"in"', '"net"', '"full"', '"closed"', 'true', 'false', 'null', '"cleared"']) expect(all).toContain(word);
        // And the numbers the caps are judged by agree with the rows they count.
        expect(await liveLinks(inSql.sql)).toBe(count(inSql.db, 'SELECT count(*) FROM links WHERE live = 1'));
        expect(await rowsKept(inSql.sql)).toBe(count(inSql.db, 'SELECT count(*) FROM links'));
        // The store in memory counts the same links as live (the two names the windows wait under are SQL's alone).
        expect(await liveLinks(inSql.sql)).toBe((memory.store as MemoryStore).live() + 2);
        expect((memory.store as MemoryStore).ended.size).toBe(count(inSql.db, 'SELECT count(*) FROM links WHERE live = 0'));
        expect(count(inSql.db, 'SELECT count(*) FROM windows w WHERE closed = 0 AND n <> (SELECT count(*) FROM entries e WHERE e.lid = w.lid AND e.release = w.release)')).toBe(0);
        expect(count(inSql.db, 'SELECT count(*) FROM nets x WHERE n <> (SELECT count(*) FROM entries e WHERE e.lid = x.lid AND e.release = x.release AND e.net = x.net)')).toBe(0);
    }, 60_000);
});

describe('calls made at once, in SQL', () => {
    const jitter = (seed: number): (() => number) => {
        const random = seeded(seed);
        return () => 1 + Math.floor(random() * 4);
    };

    it('lets one of many writers of one version win', async () => {
        const { store } = sqlWorld({ turns: jitter(1) });
        await store.put('a', 'first', null);
        const read = (await store.get('a'))!;
        const done = await Promise.all(Array.from({ length: 40 }, (_, i) => store.put('a', `writer${i}`, read.version)));
        expect(done.filter(Boolean)).toHaveLength(1);
        const now = (await store.get('a'))!;
        expect(now.data).toBe(`writer${done.indexOf(true)}`);
        expect(now.version).toBe(read.version + 1);
    });

    it('lets one of many makers of one name win, and counts one link', async () => {
        const { store, sql } = sqlWorld({ turns: jitter(2) });
        const done = await Promise.all(Array.from({ length: 40 }, (_, i) => store.put('a', `maker${i}`, null)));
        expect(done.filter(Boolean)).toHaveLength(1);
        expect((await store.get('a'))?.data).toBe(`maker${done.indexOf(true)}`);
        expect(await liveLinks(sql)).toBe(1);
    });

    it('lets one of many deleters win, and a writer of the same version lose or win alone', async () => {
        const { store, sql } = sqlWorld({ turns: jitter(3) });
        await store.put('a', 'first', null);
        const read = (await store.get('a'))!;
        const done = await Promise.all([
            ...Array.from({ length: 10 }, () => store.delete('a', read.version)),
            store.put('a', 'second', read.version),
            ...Array.from({ length: 10 }, () => store.delete('a', read.version)),
        ]);
        expect(done.filter(Boolean)).toHaveLength(1);
        expect(await liveLinks(sql)).toBe((await store.get('a')) === null ? 0 : 1);
    });

    it('counts every bump made at once', async () => {
        const { marks } = sqlWorld({ turns: jitter(4) });
        const counts = await Promise.all(Array.from({ length: 100 }, () => marks.bump('k', 60)));
        expect([...counts].sort((a, b) => a - b)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
        expect(await marks.bump('k', 60, 0)).toBe(100);
    });

    it('counts bumps under a most made at once up to the most, and writes nothing for the others', async () => {
        const { marks, db } = sqlWorld({ turns: jitter(6) });
        const changes = (): number => count(db, 'SELECT total_changes()');
        const before = changes();
        const counts = await Promise.all(Array.from({ length: 100 }, () => marks.bumpUnder('k', 60, 10)));
        expect(counts.filter(n => n !== null).sort((a, b) => a! - b!)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1));
        expect(counts.filter(n => n === null)).toHaveLength(90);
        expect(changes() - before).toBe(10);
        expect(await marks.bump('k', 60, 0)).toBe(10);
        const ends = count(db, "SELECT ends FROM marks WHERE key = 'k'");
        expect(await marks.bumpUnder('k', 60, 10)).toBeNull();
        expect([changes() - before, count(db, "SELECT ends FROM marks WHERE key = 'k'")]).toEqual([10, ends]);
    });

    it('fills a network to exactly its most', async () => {
        const { entries, db } = sqlWorld({ turns: jitter(5), links: ['l'] });
        const said = await Promise.all(Array.from({ length: 60 }, (_, i) => entries.add('l', 50, `seat${i}`, 'n1', rank(i), 5, 1000)));
        expect(said.filter(s => s === 'in')).toHaveLength(5);
        expect(said.filter(s => s === 'net')).toHaveLength(55);
        expect(count(db, 'SELECT count(*) FROM entries')).toBe(5);
        expect(count(db, "SELECT n FROM nets WHERE lid = 'l' AND release = 50 AND net = 'n1'")).toBe(5);
    });

    it('fills a window to exactly its most', async () => {
        const { entries, db } = sqlWorld({ turns: jitter(6), links: ['l'] });
        const said = await Promise.all(Array.from({ length: 120 }, (_, i) => entries.add('l', 50, `seat${i % 100}`, `net${i % 100}`, rank(i), 2, 30)));
        const inSeats = new Set(said.flatMap((s, i) => (s === 'in' ? [`seat${i % 100}`] : [])));
        expect(inSeats.size).toBe(30);
        expect(said.every(s => s === 'in' || s === 'full')).toBe(true);
        expect(count(db, 'SELECT count(*) FROM entries')).toBe(30);
        expect(count(db, "SELECT n FROM windows WHERE lid = 'l' AND release = 50")).toBe(30);
        expect((await entries.all('l', 50)).map(e => e[0]).sort()).toEqual([...inSeats].sort());
    });

    it('gives the reader of a window every seat that was told it is in', async () => {
        for (const seed of [7, 8, 9, 10, 11]) {
            const { entries } = sqlWorld({ turns: jitter(seed), links: ['l'] });
            const adds = Array.from({ length: 40 }, (_, i) => entries.add('l', 50, `seat${i}`, `net${i}`, rank(40 - i), 2, 1000));
            const [list, ...said] = await Promise.all([entries.all('l', 50), ...adds]);
            const inSeats = said.flatMap((s, i) => (s === 'in' ? [`seat${i}`] : []));
            expect(said.every(s => s === 'in' || s === 'closed')).toBe(true);
            expect(list.map(e => e[0]).sort()).toEqual([...inSeats].sort());
            // The race went both ways across the seeds: some were in before the close, some came after it.
            if (seed === 7) expect(new Set(said).size).toBe(2);
            // By rank, which here is the seats' numbers backwards.
            const numbers = list.map(e => Number(e[0].slice(4)));
            expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
            expect(await entries.all('l', 50)).toEqual(list);
        }
    });
});

describe('the store in SQL', () => {
    it('starts a record at the time of its insert in milliseconds, and a name made again does not start where it did', async () => {
        const { store } = sqlWorld();
        await store.put('a', 'one', null);
        const first = (await store.get('a'))!;
        expect(first.version).toBeGreaterThan(1_700_000_000_000);
        await store.put('a', 'two', first.version);
        await store.delete('a', first.version + 1);
        await store.put('a', 'again', null);
        const again = (await store.get('a'))!;
        expect(again.version).not.toBe(first.version);
        expect(await store.put('a', 'late', first.version)).toBe(false);
        expect(await store.put('a', 'late', first.version + 1)).toBe(false);
    });

    it('reads the time of an insert from the platform when none is given', async () => {
        const db = database();
        const store = sqlStore(shim(db), { clock: { now: () => 5 } });
        const before = Date.now();
        await store.put('a', 'one', null);
        const version = (await store.get('a'))!.version;
        expect(version).toBeGreaterThanOrEqual(before);
        expect(version).toBeLessThanOrEqual(Date.now());
    });

    it('writes when a record was made and when it is first to be looked at, and never changes the first', async () => {
        const { store, db, time } = sqlWorld();
        time.now = 2_000;
        await store.put('a', 'one', null);
        time.now = 9_000;
        await store.put('a', 'two', (await store.get('a'))!.version);
        expect(count(db, "SELECT made FROM links WHERE lid = 'a'")).toBe(2_000);
        expect(count(db, "SELECT tidy FROM links WHERE lid = 'a'")).toBe(2_000 + TIDY_FIRST_SEC);
        expect(TIDY_FIRST_SEC).toBe(7 * 86400);
    });

    it('removes the windows of a link with its record, and of no other link', async () => {
        const { store, entries, db } = sqlWorld();
        await store.put('a', 'one', null);
        await store.put('b', 'one', null);
        for (const lid of ['a', 'b']) {
            await entries.add(lid, 50, 's1', 'n1', rank(1), 9, 9);
            await entries.add(lid, 50, 's2', 'n2', rank(2), 9, 9);
            await entries.add(lid, 60, 's1', 'n1', rank(1), 9, 9);
            await entries.all(lid, 60);
            await entries.clear(lid, 70);
        }
        const version = (await store.get('a'))!.version;
        // A delete that does not happen removes nothing.
        expect(await store.delete('a', version + 1)).toBe(false);
        expect(count(db, "SELECT count(*) FROM entries WHERE lid = 'a'")).toBe(3);
        expect(count(db, "SELECT count(*) FROM windows WHERE lid = 'a'")).toBe(3);
        expect(await store.delete('a', version)).toBe(true);
        for (const table of ['entries', 'windows', 'nets']) {
            expect(count(db, `SELECT count(*) FROM ${table} WHERE lid = 'a'`)).toBe(0);
            expect(count(db, `SELECT count(*) FROM ${table} WHERE lid = 'b'`)).toBeGreaterThan(0);
        }
        // A window of the name made again is a new window.
        await store.put('a', 'again', null);
        expect(await entries.add('a', 60, 's9', 'n1', rank(1), 9, 9)).toBe('in');
        expect(await entries.add('b', 60, 's9', 'n1', rank(1), 9, 9)).toBe('closed');
    });

    it('keeps no more links than its most: a new one then throws, and those kept are written and deleted as before', async () => {
        const { store, sql, db } = sqlWorld({ mostLinks: 3 });
        for (const lid of ['a', 'b', 'c']) expect(await store.put(lid, 'one', null)).toBe(true);
        expect(await liveLinks(sql)).toBe(3);
        await expect(store.put('d', 'one', null)).rejects.toThrow();
        await expect(store.put('d', 'one', null)).rejects.toThrow();
        expect(await store.get('d')).toBeNull();
        expect(count(db, 'SELECT count(*) FROM links')).toBe(3);
        expect(await liveLinks(sql)).toBe(3);
        // A name that is taken is still only "taken".
        expect(await store.put('a', 'two', null)).toBe(false);
        // What is kept still works.
        const a = (await store.get('a'))!;
        expect(await store.put('a', 'two', a.version)).toBe(true);
        expect((await store.get('a'))?.data).toBe('two');
        expect(await store.delete('b', (await store.get('b'))!.version)).toBe(true);
        expect(await liveLinks(sql)).toBe(2);
        // One place is free again, and only one.
        expect(await store.put('d', 'one', null)).toBe(true);
        await expect(store.put('e', 'one', null)).rejects.toThrow();
        expect(await liveLinks(sql)).toBe(3);
    });

    it('holds the most when many are made at once', async () => {
        const random = seeded(12);
        const { store, sql, db } = sqlWorld({ mostLinks: 7, turns: () => 1 + Math.floor(random() * 4) });
        const done = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => store.put(`link${i}`, 'one', null)));
        expect(done.filter(d => d.status === 'fulfilled' && d.value === true)).toHaveLength(7);
        expect(done.filter(d => d.status === 'rejected')).toHaveLength(23);
        expect(count(db, 'SELECT count(*) FROM links')).toBe(7);
        expect(await liveLinks(sql)).toBe(7);
    });

    it('keeps ten thousand links when no other number is set', () => {
        expect(LINKS_MOST).toBe(10000);
    });

    it('counts live links only: a link that is ended leaves its place to a new one at once, and is counted as ended once', async () => {
        const { store, sql, db } = sqlWorld({ mostLinks: 3 });
        for (const lid of ['a', 'b', 'c']) await store.put(lid, 'one', null);
        await expect(store.put('d', 'one', null)).rejects.toThrow();
        const a = (await store.get('a'))!;
        // An end that does not happen frees nothing.
        expect(await store.end('a', 'over', a.version + 1)).toBe(false);
        expect(await liveLinks(sql)).toBe(3);
        await expect(store.put('d', 'one', null)).rejects.toThrow();

        expect(await store.end('a', 'over', a.version)).toBe(true);
        expect(await liveLinks(sql)).toBe(2);
        expect(await rowsKept(sql)).toBe(3);
        expect(count(db, "SELECT live FROM links WHERE lid = 'a'")).toBe(0);
        expect(await store.put('d', 'one', null)).toBe(true);
        await expect(store.put('e', 'one', null)).rejects.toThrow();
        expect(await liveLinks(sql)).toBe(3);
        expect(await rowsKept(sql)).toBe(4);

        // What is left of the ended link is written and ended again without being counted again, and its
        // removal frees no place among the live.
        const over = (await store.get('a'))!;
        expect(await store.put('a', 'over still', over.version)).toBe(true);
        expect(await store.end('a', 'over twice', over.version + 1)).toBe(true);
        expect(await liveLinks(sql)).toBe(3);
        expect(await store.delete('a', over.version + 2)).toBe(true);
        expect(await liveLinks(sql)).toBe(3);
        expect(await rowsKept(sql)).toBe(3);
        await expect(store.put('e', 'one', null)).rejects.toThrow();
        // The removal of a live link frees one.
        expect(await store.delete('b', (await store.get('b'))!.version)).toBe(true);
        expect(await liveLinks(sql)).toBe(2);
        expect(await rowsKept(sql)).toBe(2);
        expect(await store.put('e', 'one', null)).toBe(true);
        expect(count(db, 'SELECT count(*) FROM links WHERE live = 1')).toBe(3);
        expect(count(db, 'SELECT count(*) FROM links')).toBe(3);
    });

    it('keeps no more records in all than their most: what is left of the oldest ended link makes room for a new one', async () => {
        const { store, sql, db, time } = sqlWorld({ mostLinks: 2, mostRows: 3 });
        for (const lid of ['a', 'b', 'c']) {
            time.now++;
            expect(await store.put(lid, 'one', null)).toBe(true);
            expect(await store.end(lid, 'over', (await store.get(lid))!.version)).toBe(true);
        }
        db.prepare("INSERT INTO entries (lid, release, seat, net, rank, num) VALUES ('a', 50, 's', 'n', 'r', 1)").run();
        db.prepare("INSERT INTO funds (txid, lid) VALUES ('t-a', 'a')").run();
        expect(await liveLinks(sql)).toBe(0);
        expect(await rowsKept(sql)).toBe(3);
        // At the most, the oldest ended record goes, with all that hangs on it, and the new one is written.
        expect(await store.put('d', 'one', null)).toBe(true);
        expect(await store.get('a')).toBeNull();
        expect(count(db, "SELECT count(*) FROM entries WHERE lid = 'a'")).toBe(0);
        expect(count(db, "SELECT count(*) FROM funds WHERE lid = 'a'")).toBe(0);
        expect(await rowsKept(sql)).toBe(3);
        expect(count(db, 'SELECT count(*) FROM links')).toBe(3);
        expect(await liveLinks(sql)).toBe(1);
        expect(count(db, 'SELECT count(*) FROM links WHERE live = 1')).toBe(1);
        // A name that is held stays held.
        expect(await store.put('b', 'one', null)).toBe(false);
        // Only live records left at the most: nothing is removed, and the new one is refused.
        expect(await store.put('e', 'one', null)).toBe(true);
        expect(await store.get('b')).toBeNull();
        expect(await store.end('d', 'over', (await store.get('d'))!.version)).toBe(true);
        expect(await store.put('f', 'one', null)).toBe(true);
        await expect(store.put('g', 'one', null)).rejects.toBeInstanceOf(StoreFull);
        expect(await rowsKept(sql)).toBe(3);
        expect(count(db, 'SELECT count(*) FROM links')).toBe(3);
        expect(ROWS_MOST).toBe(200000);
    });

    it('counts a link as ended once when many end it at once', async () => {
        const random = seeded(31);
        const { store, sql, db } = sqlWorld({ turns: () => 1 + Math.floor(random() * 4) });
        await store.put('a', 'first', null);
        await store.put('b', 'first', null);
        const read = (await store.get('a'))!;
        const done = await Promise.all([
            ...Array.from({ length: 12 }, (_, i) => store.end('a', `over${i}`, read.version)),
            store.put('a', 'second', read.version),
            ...Array.from({ length: 12 }, (_, i) => store.end('a', `late${i}`, read.version)),
        ]);
        expect(done.filter(Boolean)).toHaveLength(1);
        const live = count(db, "SELECT live FROM links WHERE lid = 'a'");
        expect(live).toBe(done[12] === true ? 1 : 0);
        expect(await liveLinks(sql)).toBe(1 + live);
        expect(await rowsKept(sql)).toBe(2);
    });

    it('lets a seat wait only under a link that has a record', async () => {
        const { store, entries, db } = sqlWorld();
        await expect(entries.add('a', 50, 's1', 'n1', rank(1), 9, 9)).rejects.toThrow();
        expect(count(db, 'SELECT count(*) FROM entries')).toBe(0);
        expect(count(db, 'SELECT count(*) FROM windows')).toBe(0);
        expect(count(db, 'SELECT count(*) FROM nets')).toBe(0);
        await store.put('a', 'one', null);
        expect(await entries.add('a', 50, 's1', 'n1', rank(1), 9, 9)).toBe('in');
        // What is left of an ended link is a record still.
        expect(await store.end('a', 'over', (await store.get('a'))!.version)).toBe(true);
        expect(await entries.add('a', 50, 's2', 'n2', rank(2), 9, 9)).toBe('in');
        // Once the record is gone, so are its seats, and none comes after them.
        expect(await store.delete('a', (await store.get('a'))!.version)).toBe(true);
        await expect(entries.add('a', 50, 's3', 'n3', rank(3), 9, 9)).rejects.toThrow();
        for (const table of ['entries', 'windows', 'nets']) expect(count(db, `SELECT count(*) FROM ${table}`)).toBe(0);
    });

    it('writes no record on a database without its tables\' numbers', async () => {
        const db = database();
        db.exec('DELETE FROM meta');
        const store = sqlStore(shim(db), { clock: { now: () => 5 } });
        await expect(store.put('a', 'one', null)).rejects.toThrow();
        expect(count(db, 'SELECT count(*) FROM links')).toBe(0);
    });
});

describe('answers the adapters do not take', () => {
    /** A database that answers a batch with what the test gives it. */
    const answering = (out: SqlRows[]): Sql => ({ all: async () => [], batch: async () => out });

    it('never says in of a seat that was not written when the window does not say why', async () => {
        const entries = sqlEntries(answering([[], [], [], [{ closed: 0, here: 0, ofNet: 0, inAll: 0 }]]));
        await expect(entries.add('l', 50, 'a', 'n1', rank(1), 3, 10)).rejects.toThrow();
    });

    it('throws when a seat and its counts do not agree, or when a statement was not answered', async () => {
        const why = { closed: 0, here: 1, ofNet: 1, inAll: 1 };
        await expect(sqlEntries(answering([[{ ok: 1 }], [], [{ n: 1 }], [why]])).add('l', 50, 'a', 'n1', rank(1), 3, 10)).rejects.toThrow();
        await expect(sqlEntries(answering([[{ ok: 1 }], [{ n: 1 }], [], [why]])).add('l', 50, 'a', 'n1', rank(1), 3, 10)).rejects.toThrow();
        await expect(sqlEntries(answering([[], [{ n: 1 }], [{ n: 1 }], [why]])).add('l', 50, 'a', 'n1', rank(1), 3, 10)).rejects.toThrow();
        await expect(sqlEntries(answering([[{ ok: 1 }], [{ n: 1 }], [{ n: 1 }]])).add('l', 50, 'a', 'n1', rank(1), 3, 10)).rejects.toThrow();
        await expect(sqlEntries(answering([[], [], [], []])).add('l', 50, 'a', 'n1', rank(1), 3, 10)).rejects.toThrow();
        await expect(sqlEntries(answering([[], [], [], [{ closed: '0', here: 1, ofNet: 0, inAll: 0 }]])).add('l', 50, 'a', 'n1', rank(1), 3, 10)).rejects.toThrow();
        expect(await sqlEntries(answering([[{ ok: 1 }], [{ n: 1 }], [{ n: 1 }], [why]])).add('l', 50, 'a', 'n1', rank(1), 3, 10)).toBe('in');
    });

    it('throws when a record and the count of links do not agree', async () => {
        const clock = { now: () => 5 };
        // A new record: the seven statements that make room, the record, its payments, the count, whether it is there, whether a payment is bound.
        const room: Record<string, unknown>[][] = [[], [], [], [], [], [], []];
        await expect(sqlStore(answering([...room, [{ version: 9 }], [], [], [{ here: 1 }], [{ bound: 0 }]]), { clock }).put('a', 'one', null)).rejects.toThrow();
        await expect(sqlStore(answering([...room, [], [], [{ v: 1 }], [{ here: 1 }], [{ bound: 0 }]]), { clock }).put('a', 'one', null)).rejects.toThrow();
        // A delete: what the record was, the two counts, the count of big links, four removals, the record.
        const live = [{ live: 1 }];
        const big = [{ live: 2 }];
        const over = [{ live: 0 }];
        const one = [{ v: 1 }];
        const gone = [{ lid: 'a' }];
        expect(await sqlStore(answering([live, one, [], one, [], [], [], [], gone]), { clock }).delete('a', 1)).toBe(true);
        expect(await sqlStore(answering([big, one, one, one, [], [], [], [], gone]), { clock }).delete('a', 1)).toBe(true);
        expect(await sqlStore(answering([over, [], [], one, [], [], [], [], gone]), { clock }).delete('a', 1)).toBe(true);
        expect(await sqlStore(answering([[], [], [], [], [], [], [], [], []]), { clock }).delete('a', 1)).toBe(false);
        await expect(sqlStore(answering([live, [], [], one, [], [], [], [], gone]), { clock }).delete('a', 1)).rejects.toThrow();
        await expect(sqlStore(answering([over, one, [], one, [], [], [], [], gone]), { clock }).delete('a', 1)).rejects.toThrow();
        await expect(sqlStore(answering([live, one, [], [], [], [], [], [], gone]), { clock }).delete('a', 1)).rejects.toThrow();
        await expect(sqlStore(answering([live, one, [], one, [], [], [], [], []]), { clock }).delete('a', 1)).rejects.toThrow();
        await expect(sqlStore(answering([[], [], [], [], [], [], [], [], gone]), { clock }).delete('a', 1)).rejects.toThrow();
        await expect(sqlStore(answering([[{ live: '1' }], one, [], one, [], [], [], [], gone]), { clock }).delete('a', 1)).rejects.toThrow();
        // The count of big links moves for a big link, and for no other.
        await expect(sqlStore(answering([big, one, [], one, [], [], [], [], gone]), { clock }).delete('a', 1)).rejects.toThrow();
        await expect(sqlStore(answering([live, one, one, one, [], [], [], [], gone]), { clock }).delete('a', 1)).rejects.toThrow();
        // An end: what the record was, the count, the count of big links, the write.
        const wrote = [{ version: 2 }];
        expect(await sqlStore(answering([live, one, [], wrote]), { clock }).end('a', 'over', 1)).toBe(true);
        expect(await sqlStore(answering([big, one, one, wrote]), { clock }).end('a', 'over', 1)).toBe(true);
        expect(await sqlStore(answering([over, [], [], wrote]), { clock }).end('a', 'over', 1)).toBe(true);
        expect(await sqlStore(answering([[], [], [], []]), { clock }).end('a', 'over', 1)).toBe(false);
        await expect(sqlStore(answering([live, [], [], wrote]), { clock }).end('a', 'over', 1)).rejects.toThrow();
        await expect(sqlStore(answering([over, one, [], wrote]), { clock }).end('a', 'over', 1)).rejects.toThrow();
        await expect(sqlStore(answering([live, one, [], []]), { clock }).end('a', 'over', 1)).rejects.toThrow();
        await expect(sqlStore(answering([[], [], [], wrote]), { clock }).end('a', 'over', 1)).rejects.toThrow();
        await expect(sqlStore(answering([live, one, []]), { clock }).end('a', 'over', 1)).rejects.toThrow();
        await expect(sqlStore(answering([big, one, [], wrote]), { clock }).end('a', 'over', 1)).rejects.toThrow();
        await expect(sqlStore(answering([live, one, one, wrote]), { clock }).end('a', 'over', 1)).rejects.toThrow();
        // A new big link: room, the write, the count of big links, its payments, the count of links, whether the name is there, whether a payment is bound.
        expect(await sqlStore(answering([...room, [{ version: 9 }], one, [], one, [], [{ bound: 0 }]]), { clock }).put('a', 'one', null, true)).toBe(true);
        await expect(sqlStore(answering([...room, [{ version: 9 }], [], [], one, [], [{ bound: 0 }]]), { clock }).put('a', 'one', null, true)).rejects.toThrow();
        await expect(sqlStore(answering([...room, [], one, [], [], [{ here: 0 }], [{ bound: 0 }]]), { clock }).put('a', 'one', null, true)).rejects.toThrow();
    });

    it('throws when a count could not be written, and on a value that is not a whole number or not text', async () => {
        const clock = { now: () => 5 };
        const empty: Sql = { all: async () => [], batch: async () => [] };
        await expect(sqlMarks(empty, clock).bump('k', 10)).rejects.toThrow();
        expect(await sqlMarks(empty, clock).bump('k', 10, 0)).toBe(0);
        await expect(sqlMarks({ ...empty, all: async () => [{ n: '3' }] }, clock).bump('k', 10)).rejects.toThrow();
        await expect(sqlStore({ ...empty, all: async () => [{ version: 1.5, data: 'x' }] }, { clock }).get('a')).rejects.toThrow();
        await expect(sqlStore({ ...empty, all: async () => [{ version: 1, data: 7 }] }, { clock }).get('a')).rejects.toThrow();
        const { marks, entries, store } = sqlWorld();
        await expect(marks.bump('k', Number.NaN)).rejects.toThrow();
        await expect(marks.bump('k', 1.5)).rejects.toThrow();
        await expect(marks.bumpUnder('k', 10, 0)).rejects.toThrow();
        await expect(marks.bumpUnder('k', 10, 1.5)).rejects.toThrow();
        await expect(marks.bumpUnder('k', 1.5, 3)).rejects.toThrow();
        // No row back is a count at its most; two rows, or a count that is no whole number, is no answer.
        expect(await sqlMarks(empty, clock).bumpUnder('k', 10, 3)).toBeNull();
        await expect(sqlMarks({ ...empty, all: async () => [{ n: 1 }, { n: 2 }] }, clock).bumpUnder('k', 10, 3)).rejects.toThrow();
        await expect(sqlMarks({ ...empty, all: async () => [{ n: '3' }] }, clock).bumpUnder('k', 10, 3)).rejects.toThrow();
        await expect(entries.add('l', 1.5, 'a', 'n', rank(1), 1, 1)).rejects.toThrow();
        await expect(entries.add('l', 50, 'a', 'n', rank(1), Number.POSITIVE_INFINITY, 1)).rejects.toThrow();
        await expect(entries.add('l', 50, undefined as unknown as string, 'n', rank(1), 1, 1)).rejects.toThrow();
        await expect(store.put('a', 'one', 0.5)).rejects.toThrow();
        await expect(sqlStore(empty, { clock: { now: () => 1.5 } }).put('a', 'one', null)).rejects.toThrow();
    });
});

describe('the calls of one request', () => {
    it('counts the calls and throws once the most were made, without asking the database again', async () => {
        const db = database();
        const inner = shim(db);
        const sql = countedSql(inner, 3);
        const store = sqlStore(sql, { clock: { now: () => 5 } });
        expect(sql.calls()).toBe(0);
        await store.put('a', 'one', null);
        expect(sql.calls()).toBe(1);
        await store.get('a');
        await store.get('a');
        expect(sql.calls()).toBe(3);
        const statements = inner.statements;
        await expect(store.get('a')).rejects.toThrow();
        await expect(store.put('b', 'one', null)).rejects.toThrow();
        await expect(sqlEntries(sql).add('l', 50, 'a', 'n', rank(1), 1, 1)).rejects.toThrow();
        await expect(sqlMarks(sql, { now: () => 5 }).bump('k', 10)).rejects.toThrow();
        expect(sql.calls()).toBe(3);
        expect(inner.statements).toBe(statements);
        expect(count(db, 'SELECT count(*) FROM links')).toBe(1);
        // Another request has its own count.
        expect((await sqlStore(countedSql(inner, 3), { clock: { now: () => 5 } }).get('a'))?.data).toBe('one');
    });

    it('draws on the request\'s budget as well as on its own most, and makes no call once either is spent', async () => {
        expect(CALLS_MOST).toBe(48);
        const inner = shim(database());
        const budget = callBudget(5);
        const sql = countedSql(inner, 4, budget);
        const other = countedSql(inner, 40, budget);
        const clock = { now: () => 5 };
        expect([sql.left(), other.left(), budget.left()]).toEqual([4, 5, 5]);
        await sqlStore(sql, { clock }).put('a', 'one', null);
        await sqlStore(other, { clock }).get('a');
        await sqlStore(other, { clock }).get('a');
        // What is left to each is the lesser of its own and the budget's.
        expect([sql.left(), other.left(), budget.left()]).toEqual([2, 2, 2]);
        await sqlStore(sql, { clock }).get('a');
        await sqlStore(sql, { clock }).get('a');
        // The budget is spent, though each has calls of its own left.
        expect([sql.left(), other.left(), budget.left()]).toEqual([0, 0, 0]);
        const statements = inner.statements;
        await expect(sqlStore(sql, { clock }).get('a')).rejects.toThrow();
        await expect(sqlStore(other, { clock }).get('a')).rejects.toThrow();
        expect(inner.statements).toBe(statements);
        expect([sql.calls(), other.calls()]).toEqual([3, 2]);
        // Its own most still ends one that has budget left.
        const own = countedSql(inner, 1, callBudget(10));
        await sqlStore(own, { clock }).get('a');
        await expect(sqlStore(own, { clock }).get('a')).rejects.toThrow();
        expect(callBudget().left()).toBe(48);
    });

    it('counts a batch as one call, and allows forty when no other number is set', async () => {
        const sql = countedSql(shim(withLinks(database(), 'l')));
        const entries = sqlEntries(sql);
        for (let i = 0; i < SQL_CALLS_MOST; i++) await entries.add('l', 50, `seat${i}`, `net${i}`, rank(i), 1, 100);
        expect(SQL_CALLS_MOST).toBe(40);
        expect(sql.calls()).toBe(40);
        await expect(entries.all('l', 50)).rejects.toThrow();
    });

    it('makes one call for each operation of the ports', async () => {
        const { sql: inner } = sqlWorld({ links: ['l'] });
        const sql = countedSql(inner, 100);
        const clock = { now: () => 5 };
        const store = sqlStore(sql, { clock });
        const marks = sqlMarks(sql, clock);
        const entries = sqlEntries(sql);
        const steps: (() => Promise<unknown>)[] = [
            () => store.put('a', 'one', null),
            () => store.put('a', 'one', null),
            () => store.get('a'),
            () => store.put('a', 'two', 1),
            () => store.end('a', 'over', 1),
            () => store.delete('a', 1),
            () => marks.bump('k', 10),
            () => marks.bump('k', 10, 0),
            () => marks.bumpUnder('k', 10, 5),
            () => marks.bumpUnder('k', 10, 1),
            () => entries.add('l', 50, 'a', 'n', rank(1), 1, 1),
            () => entries.add('l', 50, 'b', 'n', rank(1), 1, 1),
            () => entries.all('l', 50),
            () => entries.clear('l', 50),
        ];
        for (let i = 0; i < steps.length; i++) {
            await steps[i]();
            expect(sql.calls()).toBe(i + 1);
        }
    });
});

describe('the timed sweep', () => {
    const KEEP = 400 * 86400;
    const DAY = 86400;

    it('runs once in an interval, whoever asks and however many at once', async () => {
        const random = seeded(13);
        const { sql, time } = sqlWorld({ turns: () => 1 + Math.floor(random() * 3) });
        const runs = await Promise.all(Array.from({ length: 12 }, () => sqlSweep(sql, time.now, { keepSec: KEEP })));
        expect(runs.filter(r => r.ran)).toHaveLength(1);
        expect((await sqlSweep(sql, time.now + 599, { keepSec: KEEP })).ran).toBe(false);
        expect((await sqlSweep(sql, time.now + 600, { keepSec: KEEP })).ran).toBe(true);
        expect((await sqlSweep(sql, time.now + 600, { keepSec: KEEP })).ran).toBe(false);
        expect((await sqlSweep(sql, time.now + 660, { keepSec: KEEP, everySec: 60 })).ran).toBe(true);
    });

    it('runs sooner than its interval only while a link\'s time to be looked at has come, and then no sooner than the shorter time', async () => {
        const { sql, store, time } = sqlWorld();
        time.now = 1000;
        await store.put('a', 'one', null);
        const options = { keepSec: KEEP, everySec: 600, soonSec: 60, due: 0 };
        let now = 1000 + TIDY_FIRST_SEC - 700;
        expect((await sqlSweep(sql, now, options)).ran).toBe(true);
        // No link is due: the whole interval.
        expect((await sqlSweep(sql, now + 60, options)).ran).toBe(false);
        expect((await sqlSweep(sql, now + 599, options)).ran).toBe(false);
        expect((await sqlSweep(sql, (now += 600), options)).ran).toBe(true);
        // The link's time has come: the shorter time, and not less, whoever asks and however many at once.
        now = 1000 + TIDY_FIRST_SEC;
        expect((await sqlSweep(sql, now, options)).ran).toBe(true);
        expect((await sqlSweep(sql, now + 59, options)).ran).toBe(false);
        const runs = await Promise.all(Array.from({ length: 8 }, () => sqlSweep(sql, now + 60, options)));
        expect(runs.filter(r => r.ran)).toHaveLength(1);
        expect((await sqlSweep(sql, now + 119, options)).ran).toBe(false);
        // Without the shorter time said, the interval holds whatever is due; and it is never longer than the interval.
        expect((await sqlSweep(sql, now + 120, { keepSec: KEEP, everySec: 600, due: 0 })).ran).toBe(false);
        expect((await sqlSweep(sql, now + 61, { keepSec: KEEP, everySec: 1, soonSec: 500, due: 0 })).ran).toBe(true);
        // Once the link is named and given a later time, nothing is due and the interval is whole again.
        const named = await sqlSweep(sql, (now += 200), { ...options, due: 5 });
        expect(named).toEqual({ ran: true, due: ['a'] });
        expect((await sqlSweep(sql, now + 60, options)).ran).toBe(false);
        expect((await sqlSweep(sql, now + 600, options)).ran).toBe(true);
    });

    it('makes one small call when it is not its turn and two when it is', async () => {
        const { sql: inner, time } = sqlWorld();
        const sql = countedSql(inner, 100);
        await sqlSweep(sql, time.now, { keepSec: KEEP });
        expect(sql.calls()).toBe(2);
        const statements = inner.statements;
        await sqlSweep(sql, time.now + 1, { keepSec: KEEP });
        expect(sql.calls()).toBe(3);
        expect(inner.statements).toBe(statements + 1);
    });

    it('removes a count when its end has come and not before', async () => {
        const { sql, marks, db, time } = sqlWorld();
        time.now = 1000;
        await marks.bump('short', 10);
        await marks.bump('long', 5000);
        await sqlSweep(sql, 1009, { keepSec: KEEP });
        expect(count(db, 'SELECT count(*) FROM marks')).toBe(2);
        await sqlSweep(sql, 1009 + 600, { keepSec: KEEP });
        expect(count(db, "SELECT count(*) FROM marks WHERE key = 'short'")).toBe(0);
        expect(count(db, "SELECT count(*) FROM marks WHERE key = 'long'")).toBe(1);
        time.now = 1009 + 600;
        expect(await marks.bump('long', 5000)).toBe(2);
        await sqlSweep(sql, 5999, { keepSec: KEEP });
        expect(count(db, 'SELECT count(*) FROM marks')).toBe(1);
        await sqlSweep(sql, 6000, { keepSec: KEEP, everySec: 1 });
        expect(count(db, 'SELECT count(*) FROM marks')).toBe(0);
    });

    it('removes the seats of a window and the mark that it is closed one day after its moment and not before', async () => {
        const { sql, entries, db } = sqlWorld({ links: ['l', 'm'] });
        const release = 500_000;
        await entries.add('l', release, 'a', 'n1', rank(1), 9, 9);
        await entries.add('l', release, 'b', 'n2', rank(2), 9, 9);
        await entries.all('l', release);
        await entries.clear('m', release);
        await entries.add('l', release + 1, 'a', 'n1', rank(1), 9, 9);
        await entries.all('l', release + 1);

        expect((await sqlSweep(sql, release + DAY - 1, { keepSec: KEEP })).ran).toBe(true);
        expect(count(db, 'SELECT count(*) FROM entries')).toBe(3);
        expect(count(db, 'SELECT count(*) FROM windows')).toBe(3);
        expect(await entries.add('l', release, 'c', 'n3', rank(3), 9, 9)).toBe('closed');
        expect(await entries.add('m', release, 'c', 'n3', rank(3), 9, 9)).toBe('closed');

        expect((await sqlSweep(sql, release + DAY, { keepSec: KEEP, everySec: 1 })).ran).toBe(true);
        expect(count(db, `SELECT count(*) FROM entries WHERE release = ${release}`)).toBe(0);
        expect(count(db, `SELECT count(*) FROM nets WHERE release = ${release}`)).toBe(0);
        expect(count(db, `SELECT count(*) FROM windows WHERE release = ${release}`)).toBe(0);
        // The window a second later is whole, and still closed.
        expect(count(db, 'SELECT count(*) FROM entries')).toBe(1);
        expect(count(db, 'SELECT count(*) FROM windows')).toBe(1);
        expect(await entries.add('l', release + 1, 'c', 'n3', rank(3), 9, 9)).toBe('closed');
    });

    it('removes a bounded number of rows in one run, and a window keeps its mark until its seats are gone', async () => {
        const { sql, entries, marks, db, time } = sqlWorld({ links: ['l'] });
        time.now = 1000;
        for (let i = 0; i < 25; i++) await entries.add('l', 2000, `seat${i}`, `net${i % 4}`, rank(i), 99, 99);
        await entries.all('l', 2000);
        for (let i = 0; i < 30; i++) await marks.bump(`key${i}`, 10);
        let now = 2000 + DAY;
        await sqlSweep(sql, now, { keepSec: KEEP, most: 10 });
        expect(count(db, 'SELECT count(*) FROM entries')).toBe(15);
        expect(count(db, 'SELECT count(*) FROM marks')).toBe(20);
        expect(count(db, 'SELECT count(*) FROM windows')).toBe(1);
        expect(await entries.add('l', 2000, 'late', 'n9', rank(1), 99, 99)).toBe('closed');
        await sqlSweep(sql, (now += 600), { keepSec: KEEP, most: 10 });
        expect(count(db, 'SELECT count(*) FROM entries')).toBe(5);
        expect(count(db, 'SELECT count(*) FROM windows')).toBe(1);
        await sqlSweep(sql, (now += 600), { keepSec: KEEP, most: 10 });
        expect(count(db, 'SELECT count(*) FROM entries')).toBe(0);
        expect(count(db, 'SELECT count(*) FROM marks')).toBe(0);
        expect(count(db, 'SELECT count(*) FROM nets')).toBe(0);
        expect(count(db, 'SELECT count(*) FROM windows')).toBe(0);
    });

    it('removes a record its keeping time after its insert and not before, with what hangs on it, and counts it', async () => {
        const { sql, store, entries, db, time } = sqlWorld();
        time.now = 10_000;
        await store.put('old', 'one', null);
        await entries.add('old', 10_000 + KEEP, 'a', 'n1', rank(1), 9, 9);
        await entries.clear('old', 10_000 + KEEP + 5);
        time.now = 10_001;
        await store.put('young', 'one', null);
        await entries.add('young', 10_000 + KEEP, 'a', 'n1', rank(1), 9, 9);
        // A write does not make a record younger.
        time.now = 10_000 + KEEP - 1;
        await store.put('old', 'two', (await store.get('old'))!.version);

        // No link is named for a look in this test: that is the next one's matter.
        const quiet = { keepSec: KEEP, everySec: 1, due: 0 };
        await sqlSweep(sql, 10_000 + KEEP - 1, quiet);
        expect((await store.get('old'))?.data).toBe('two');
        expect(await liveLinks(sql)).toBe(2);

        await sqlSweep(sql, 10_000 + KEEP, quiet);
        expect(await store.get('old')).toBeNull();
        expect((await store.get('young'))?.data).toBe('one');
        for (const table of ['entries', 'nets', 'windows']) {
            expect(count(db, `SELECT count(*) FROM ${table} WHERE lid = 'old'`)).toBe(0);
            expect(count(db, `SELECT count(*) FROM ${table} WHERE lid = 'young'`)).toBe(1);
        }
        expect(await liveLinks(sql)).toBe(1);
        expect(count(db, 'SELECT count(*) FROM links')).toBe(1);

        await sqlSweep(sql, 10_001 + KEEP, quiet);
        expect(await store.get('young')).toBeNull();
        expect(await liveLinks(sql)).toBe(0);
    });

    it('removes a bounded number of old records in one run, the oldest first, and the count stays true', async () => {
        const { sql, store, db, time } = sqlWorld();
        for (let i = 0; i < 9; i++) {
            time.now = 100 + i;
            await store.put(`link${i}`, 'one', null);
        }
        let now = 200 + KEEP;
        await sqlSweep(sql, now, { keepSec: KEEP, mostLinks: 4, due: 0 });
        expect(count(db, 'SELECT count(*) FROM links')).toBe(5);
        expect(await liveLinks(sql)).toBe(5);
        expect(await store.get('link3')).toBeNull();
        expect(await store.get('link4')).not.toBeNull();
        await sqlSweep(sql, (now += 600), { keepSec: KEEP, mostLinks: 4, due: 0 });
        await sqlSweep(sql, (now += 600), { keepSec: KEEP, mostLinks: 4, due: 0 });
        expect(count(db, 'SELECT count(*) FROM links')).toBe(0);
        expect(await liveLinks(sql)).toBe(0);
        // The places are free again.
        expect(await store.put('new', 'one', null)).toBe(true);
        expect(await liveLinks(sql)).toBe(1);
    });

    it('counts an old record it removes as ended only when it was still live', async () => {
        const { sql, store, db, time } = sqlWorld({ mostLinks: 3 });
        time.now = 100;
        for (const lid of ['a', 'b', 'c']) await store.put(lid, 'one', null);
        expect(await store.end('a', 'over', (await store.get('a'))!.version)).toBe(true);
        expect(await liveLinks(sql)).toBe(2);
        await sqlSweep(sql, 100 + KEEP, { keepSec: KEEP, due: 0 });
        expect(count(db, 'SELECT count(*) FROM links')).toBe(0);
        expect(await liveLinks(sql)).toBe(0);
        expect(await rowsKept(sql)).toBe(0);
        expect(count(db, "SELECT v FROM meta WHERE k = 'ended'")).toBe(3);
        expect(count(db, "SELECT v FROM meta WHERE k = 'gone'")).toBe(3);
        for (const lid of ['d', 'e', 'f']) expect(await store.put(lid, 'one', null)).toBe(true);
        await expect(store.put('g', 'one', null)).rejects.toThrow();
    });

    it('names the links whose time to be looked at has come, a few at a time, and takes the next time back', async () => {
        const { sql, store, db, time } = sqlWorld();
        for (let i = 0; i < 8; i++) {
            time.now = 1000 + i;
            await store.put(`link${i}`, 'one', null);
        }
        const before = (await store.get('link0'))!;
        let now = 1000 + TIDY_FIRST_SEC - 1;
        expect(await sqlSweep(sql, now, { keepSec: KEEP, everySec: 1 })).toEqual({ ran: true, due: [] });
        // Those of the first five seconds are due now; one run names five at the most, the longest waiting first.
        now = 1000 + TIDY_FIRST_SEC + 5;
        const first = await sqlSweep(sql, now, { keepSec: KEEP, everySec: 1 });
        expect([...first.due].sort()).toEqual(['link0', 'link1', 'link2', 'link3', 'link4']);
        // Naming a link changes nothing the guard reads of it.
        expect(await store.get('link0')).toEqual(before);

        // The guard says of one that it is gone, of one when to come again; three are left unanswered.
        expect(await store.delete('link0', before.version)).toBe(true);
        await sqlTidied(sql, 'link0', 'gone');
        await sqlTidied(sql, 'link0', now + 50);
        await sqlTidied(sql, 'link1', now + 86400);
        expect(count(db, "SELECT tidy FROM links WHERE lid = 'link1'")).toBe(now + 86400);
        expect(count(db, 'SELECT count(*) FROM links')).toBe(7);

        // The next run names the others, not the same again.
        const second = await sqlSweep(sql, (now += 600), { keepSec: KEEP });
        expect([...second.due].sort()).toEqual(['link5', 'link6', 'link7']);
        // Those left unanswered are named again an hour after they were named.
        const third = await sqlSweep(sql, (now = 1000 + TIDY_FIRST_SEC + 5 + 3600), { keepSec: KEEP, due: 2 });
        expect(third.due).toHaveLength(2);
        expect(third.due.every(lid => ['link2', 'link3', 'link4'].includes(lid))).toBe(true);
        const fourth = await sqlSweep(sql, (now += 1), { keepSec: KEEP, everySec: 1, tidyAgainSec: 60 });
        expect(fourth.due).toHaveLength(1);
        expect(['link2', 'link3', 'link4']).toContain(fourth.due[0]);
        expect(third.due).not.toContain(fourth.due[0]);
        // Nothing more is due then; the one named last is due again after the time it was given.
        expect((await sqlSweep(sql, (now += 59), { keepSec: KEEP, everySec: 1 })).due).toEqual([]);
        expect((await sqlSweep(sql, (now += 1), { keepSec: KEEP, everySec: 1 })).due).toEqual(fourth.due);
    });

    it('leaves alone all that is live', async () => {
        const { sql, store, marks, entries, db, time } = sqlWorld();
        time.now = 50_000;
        await store.put('a', 'one', null);
        const record = await store.get('a');
        await marks.bump('k', 100_000);
        await entries.add('a', 60_000, 's', 'n', rank(1), 9, 9);
        await entries.all('a', 70_000);
        const rows = (): number[] => ['links', 'marks', 'entries', 'windows', 'nets'].map(t => count(db, `SELECT count(*) FROM ${t}`));
        const before = rows();
        for (let now = 50_000; now < 60_000 + 86400; now += 20_000) expect((await sqlSweep(sql, now, { keepSec: KEEP, due: 0 })).ran).toBe(true);
        expect(rows()).toEqual(before);
        expect(await store.get('a')).toEqual(record);
        expect(await marks.bump('k', 1, 0)).toBe(1);
        expect(await entries.add('a', 60_000, 's', 'n', rank(1), 9, 9)).toBe('in');
        expect(await entries.add('a', 70_000, 's', 'n', rank(1), 9, 9)).toBe('closed');
    });
});

describe('the tables', () => {
    it('are made a second time without a change to what they hold', async () => {
        const { db, sql, store, marks, entries } = sqlWorld();
        await store.put('a', 'one', null);
        await store.put('b', 'one', null);
        await store.delete('b', (await store.get('b'))!.version);
        await marks.bump('k', 10);
        await entries.add('a', 50, 's', 'n', rank(1), 9, 9);
        await sqlSweep(sql, 777, { keepSec: 1000, due: 0 });
        const dump = (): string => JSON.stringify(['links', 'marks', 'entries', 'windows', 'nets', 'meta', 'funds'].map(t => db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()));
        const before = dump();
        db.exec(schema);
        db.exec(schema);
        expect(dump()).toBe(before);
        expect(count(db, "SELECT v FROM meta WHERE k = 'schema'")).toBe(2);
        expect(count(db, "SELECT v FROM meta WHERE k = 'made'")).toBe(2);
        expect(count(db, "SELECT v FROM meta WHERE k = 'ended'")).toBe(1);
        expect(count(db, "SELECT v FROM meta WHERE k = 'gone'")).toBe(1);
        expect(count(db, "SELECT v FROM meta WHERE k = 'swept'")).toBe(777);
        expect(count(db, "SELECT v FROM meta WHERE k = 'big'")).toBe(0);
        expect(count(db, "SELECT v FROM meta WHERE k = 'funds'")).toBe(1);
        expect(count(db, 'SELECT count(*) FROM meta')).toBe(7);
        expect(await liveLinks(sql)).toBe(1);
    });

    it('use no trigger, and keep text and whole numbers only', () => {
        const db = database();
        expect(count(db, "SELECT count(*) FROM sqlite_master WHERE type = 'trigger'")).toBe(0);
        const columns = db.prepare("SELECT m.name AS t, p.type AS type FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table'").all() as { t: string; type: string }[];
        expect(columns.length).toBeGreaterThan(15);
        expect(columns.every(c => c.type === 'TEXT' || c.type === 'INTEGER')).toBe(true);
    });

    it('read a window in its order, and the links by their dates, from an index', () => {
        const db = database();
        const plan = (sql: string, ...params: SqlValue[]): string =>
            (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]).map(r => r.detail).join(' | ');
        const window = plan('SELECT seat, net FROM entries WHERE lid = ?1 AND release = ?2 ORDER BY rank, seat', 'l', 50);
        expect(window).toContain('COVERING INDEX entries_rank');
        expect(window).not.toContain('TEMP B-TREE');
        const old = plan('SELECT lid FROM links WHERE made <= ?1 ORDER BY made, lid LIMIT ?2', 5, 5);
        expect(old).toContain('links_made');
        expect(old).not.toContain('TEMP B-TREE');
        const due = plan('SELECT lid FROM links WHERE tidy <= ?1 ORDER BY tidy, lid LIMIT ?3', 5, 0, 5);
        expect(due).toContain('links_tidy');
        expect(due).not.toContain('TEMP B-TREE');
    });
});

describe('the payments that funded a link, in SQL', () => {
    it('binds each payment to one link: another link naming it is refused, the same link again is the same', async () => {
        const { store, db } = sqlWorld();
        expect(await store.put('a', 'one', null, false, { funds: ['t1', 't2'] })).toBe(true);
        expect(count(db, "SELECT count(*) FROM funds WHERE lid = 'a'")).toBe(2);
        await expect(store.put('b', 'one', null, false, { funds: ['t3', 't2'] })).rejects.toBeInstanceOf(FundsTaken);
        expect(await store.get('b')).toBeNull();
        expect(count(db, 'SELECT count(*) FROM funds')).toBe(2);
        expect(count(db, "SELECT v FROM meta WHERE k = 'made'")).toBe(1);
        // The same name again: held, and nothing is bound twice.
        expect(await store.put('a', 'one', null, false, { funds: ['t1'] })).toBe(false);
        expect(count(db, 'SELECT count(*) FROM funds')).toBe(2);
    });

    it('lets a link that paid the fee past the cap on live links by its margin, and no further', async () => {
        const { store, sql } = sqlWorld({ mostLinks: 2 });
        for (const lid of ['a', 'b']) expect(await store.put(lid, 'one', null)).toBe(true);
        await expect(store.put('c', 'one', null)).rejects.toBeInstanceOf(StoreFull);
        const margin = marginOf(2);
        for (let i = 0; i < margin; i++) expect(await store.put(`m${i}`, 'one', null, false, { funds: [`f${i}`], margin: true })).toBe(true);
        await expect(store.put('late', 'one', null, false, { funds: ['late'], margin: true })).rejects.toBeInstanceOf(StoreFull);
        expect(await liveLinks(sql)).toBe(2 + margin);
        expect(await store.usage!()).toEqual({ live: 2 + margin, liveMost: 2, big: 0, bigMost: expect.any(Number) });
    });

    it('binds again a payment left bound to the same name by an earlier record of it', async () => {
        const { store, db } = sqlWorld();
        expect(await store.put('a', 'one', null, false, { funds: ['t1'] })).toBe(true);
        expect(await store.delete('a', (await store.get('a'))!.version)).toBe(true);
        // A row left bound to 'a', as a database written before a delete removed them holds until the sweep reads it.
        db.prepare("INSERT INTO funds (txid, lid) VALUES ('t1', 'a')").run();
        // The name made again with the same payment is written, without a throw.
        expect(await store.put('a', 'two', null, false, { funds: ['t1', 't2'] })).toBe(true);
        expect(count(db, "SELECT count(*) FROM funds WHERE lid = 'a'")).toBe(2);
    });

    it('writes the first look of the timed run when the guard gives one, never before now', async () => {
        const { store, db, time } = sqlWorld();
        time.now = 5_000;
        expect(await store.put('a', 'one', null, false, { funds: ['t1'], tidy: 5_000 + 3600 })).toBe(true);
        expect(count(db, "SELECT tidy FROM links WHERE lid = 'a'")).toBe(5_000 + 3600);
        expect(await store.put('b', 'one', null, false, { funds: ['t2'], tidy: 10 })).toBe(true);
        expect(count(db, "SELECT tidy FROM links WHERE lid = 'b'")).toBe(5_000);
    });

    it('lets the payments of a deleted record go with it, in the same step', async () => {
        const { store, db } = sqlWorld();
        expect(await store.put('a', 'one', null, false, { funds: ['t1', 't2'] })).toBe(true);
        expect(await store.put('b', 'one', null, false, { funds: ['t3'] })).toBe(true);
        const version = (await store.get('a'))!.version;
        // At another version nothing is removed, the payments neither.
        expect(await store.delete('a', version + 1)).toBe(false);
        expect(count(db, 'SELECT count(*) FROM funds')).toBe(3);
        expect(await store.delete('a', version)).toBe(true);
        expect(count(db, "SELECT count(*) FROM funds WHERE lid = 'a'")).toBe(0);
        expect(count(db, "SELECT count(*) FROM funds WHERE lid = 'b'")).toBe(1);
        // Free again at once, with no sweep between: a new link may name it.
        expect(await store.put('c', 'one', null, false, { funds: ['t1'] })).toBe(true);
        expect((db.prepare("SELECT lid FROM funds WHERE txid = 't1'").get() as { lid: string } | undefined)?.lid).toBe('c');
    });

    it('keeps the four counts in step with the rows when room is made', async () => {
        const { store, db, time } = sqlWorld({ mostRows: 4 });
        for (const lid of ['a', 'b', 'c', 'd']) {
            time.now++;
            expect(await store.put(lid, 'one', null)).toBe(true);
            expect(await store.end(lid, 'over', (await store.get(lid))!.version)).toBe(true);
        }
        for (const lid of ['e', 'f']) expect(await store.put(lid, 'one', null)).toBe(true);
        const meta = (k: string): number => count(db, 'SELECT v FROM meta WHERE k = ?', k);
        expect(meta('made') - meta('gone')).toBe(count(db, 'SELECT count(*) FROM links'));
        expect(meta('made') - meta('ended')).toBe(count(db, 'SELECT count(*) FROM links WHERE live > 0'));
        expect(meta('big')).toBe(count(db, 'SELECT count(*) FROM links WHERE live = 2'));
        expect(count(db, 'SELECT count(*) FROM links WHERE live < 0')).toBe(0);
        expect((await Promise.all(['a', 'b'].map(l => store.get(l)))).every(r => r === null)).toBe(true);
    });
});

describe('the payments left bound to a name that holds nothing, in SQL', () => {
    const KEEP = 400 * 86400;
    /** A txid in the slice `slice` (its first two hex digits), the `n`th of that slice. */
    const inSlice = (slice: number, n: number): string => slice.toString(16).padStart(2, '0') + n.toString(16).padStart(62, '0');
    const left = (db: DatabaseSync): number => count(db, 'SELECT count(*) FROM funds f WHERE NOT EXISTS (SELECT 1 FROM links l WHERE l.lid = f.lid)');
    const at = (db: DatabaseSync): number => count(db, "SELECT coalesce((SELECT v FROM meta WHERE k = 'funds'), -1)");
    /** One run of the sweep a second after the last, which removes nothing for its age. */
    const runner = (sql: Sql, most?: number): (() => Promise<void>) => {
        let now = 2_000_000;
        return async () => {
            expect((await sqlSweep(sql, (now += 1), { keepSec: KEEP, everySec: 1, due: 0, most })).ran).toBe(true);
        };
    };
    const orphan = (db: DatabaseSync, txid: string): void => void db.prepare("INSERT INTO funds (txid, lid) VALUES (?, 'gone')").run(txid);

    it('reads every slice in turn: one left in each is gone after one full pass, and a bound payment never goes', async () => {
        const { store, sql, db } = sqlWorld();
        const bound = Array.from({ length: 256 }, (_, i) => inSlice(i, 2));
        for (let i = 0; i < 256; i += 32) expect(await store.put(`a${i}`, 'one', null, false, { funds: bound.slice(i, i + 32) })).toBe(true);
        for (let i = 0; i < 256; i++) orphan(db, inSlice(i, 1));
        const sweep = runner(sql);
        for (let run = 1; run <= 256; run++) {
            await sweep();
            // One slice per run, in order: the slices not yet read keep theirs.
            expect(left(db)).toBe(256 - run);
            expect(at(db)).toBe(run % 256);
        }
        for (let run = 0; run < 300; run++) await sweep();
        expect(count(db, 'SELECT count(*) FROM funds')).toBe(256);
        expect((db.prepare('SELECT txid FROM funds ORDER BY txid').all() as { txid: string }[]).map(r => r.txid)).toEqual(bound);
    });

    it('finishes a slice that holds more than one run removes before it reads the next', async () => {
        const { sql, db } = sqlWorld();
        for (let n = 1; n <= 25; n++) orphan(db, inSlice(0, n));
        for (let n = 1; n <= 10; n++) orphan(db, inSlice(1, n));
        orphan(db, inSlice(2, 1));
        const sweep = runner(sql, 10);
        await sweep();
        expect([left(db), at(db)]).toEqual([26, 0]);
        await sweep();
        expect([left(db), at(db)]).toEqual([16, 0]);
        // The last five of the slice: then it holds none, and the next run reads the next slice.
        await sweep();
        expect([left(db), at(db)]).toEqual([11, 1]);
        // Exactly as many as one run removes: emptied, and on in the same run.
        await sweep();
        expect([left(db), at(db)]).toEqual([1, 2]);
        await sweep();
        expect([left(db), at(db)]).toEqual([0, 3]);
    });

    it('works on a database that has no row for the slice, and makes it', async () => {
        const { sql, db } = sqlWorld();
        db.exec("DELETE FROM meta WHERE k = 'funds'");
        orphan(db, inSlice(0, 1));
        orphan(db, inSlice(0, 2));
        orphan(db, inSlice(1, 1));
        const sweep = runner(sql, 1);
        // Slice 0 still holds one: the row is not made yet.
        await sweep();
        expect([left(db), at(db)]).toEqual([2, -1]);
        await sweep();
        expect([left(db), at(db)]).toEqual([1, 1]);
        await sweep();
        expect([left(db), at(db)]).toEqual([0, 2]);
        // Made again by the schema, it keeps what the sweep wrote.
        db.exec(schema);
        expect(at(db)).toBe(2);
    });

    it('comes back to the first slice after the last', async () => {
        const { sql, db } = sqlWorld();
        db.exec("UPDATE meta SET v = 255 WHERE k = 'funds'");
        orphan(db, inSlice(255, 1));
        orphan(db, inSlice(0, 1));
        const sweep = runner(sql);
        await sweep();
        expect([left(db), at(db)]).toEqual([1, 0]);
        await sweep();
        expect([left(db), at(db)]).toEqual([0, 1]);
    });

    it('reads a slice by its range of the key, and a link\'s payments by their index', async () => {
        const db = database();
        const seen: string[] = [];
        const inner = shim(db);
        const sql: Sql = {
            all: (text, params) => (seen.push(text), inner.all(text, params)),
            batch: list => (list.forEach(s => seen.push(s.sql)), inner.batch(list)),
        };
        await sqlSweep(sql, 2_000_000, { keepSec: KEEP, due: 0 });
        await sqlStore(sql, { clock: { now: () => 1 } }).delete('a', 1);
        const plan = (text: string, ...params: SqlValue[]): string =>
            (db.prepare(`EXPLAIN QUERY PLAN ${text}`).all(...params) as { detail: string }[]).map(r => r.detail).join(' | ');
        const slice = seen.filter(t => /^DELETE FROM funds WHERE txid IN|^INSERT INTO meta \(k, v\)\nSELECT 'funds'/.test(t));
        expect(slice).toHaveLength(2);
        for (const text of slice) {
            const p = text.startsWith('DELETE') ? plan(text, 500) : plan(text);
            expect(p).toContain('SEARCH f USING PRIMARY KEY (txid>? AND txid<?)');
            expect(p).not.toMatch(/SCAN (f|funds)\b/);
        }
        const gone = seen.filter(t => t.startsWith('DELETE FROM funds WHERE lid = ?1'));
        expect(gone).toHaveLength(1);
        expect(plan(gone[0]!, 'a', 1)).toContain('COVERING INDEX funds_lid');
    });

    it('takes no more calls than before: two for a run, however many slices hold payments', async () => {
        const { sql: inner, db } = sqlWorld();
        for (let i = 0; i < 256; i++) for (let n = 1; n <= 3; n++) orphan(db, inSlice(i, n));
        const sql = countedSql(inner, 100);
        await sqlSweep(sql, 2_000_000, { keepSec: KEEP, due: 0, most: 2 });
        expect(sql.calls()).toBe(2);
        await sqlSweep(sql, 2_000_001, { keepSec: KEEP, everySec: 1, due: 0, most: 2 });
        expect(sql.calls()).toBe(4);
        expect([left(db), at(db)]).toEqual([3 * 256 - 3, 1]);
    });
});

describe('a new link within the calls of one request', () => {
    it('reads twelve transactions and eight places, writes the link, and stays within the budget', async () => {
        const db = database();
        const budget = callBudget(CALLS_MOST);
        const sql = countedSql(shim(db), SQL_CALLS_MOST, budget);
        const clock = { now: () => T0 };
        const chain = new FakeChain();
        const counted: Chain = {
            at: p => (budget.take() ? chain.at(p) : Promise.resolve('unknown')),
            spentOf: t => (budget.take() ? chain.spentOf(t) : Promise.resolve('unknown')),
            tx: t => (budget.take() ? chain.tx(t) : Promise.resolve('unknown')),
        };
        let ms = 1;
        const guard = makeGuard({
            store: sqlStore(sql, { clock, millis: () => (ms += 2) }),
            marks: sqlMarks(sql, clock),
            entries: sqlEntries(sql),
            chain: counted,
            clock,
            random: { bytes: n => new Uint8Array(n) },
            salt: new Uint8Array(32).fill(7),
        });
        const l = await link(TXIDS_MAX + NEW_PLACE_READS);
        const ids = Array.from({ length: TXIDS_MAX }, (_, i) => txid(i + 1));
        ids.forEach((id, i) => chain.payWhole(id, [{ pkh: l.pkh[i]!, sats: 100_000 }]));
        chain.fund(l.pkh.slice(TXIDS_MAX));
        expect(await guard.handle('new', { ...l.body, txids: ids }, 'n')).toEqual({ ok: true });
        expect(CALLS_MOST - budget.left()).toBeLessThanOrEqual(CALLS_MOST - TIDY_SQL_NEEDS);
        expect(count(db, 'SELECT count(*) FROM funds')).toBe(TXIDS_MAX);
    });
});
