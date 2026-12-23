// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import schema from '../host/schema.sql?raw';
import type { Rule } from '../../../src/core/guard/rule';
import type { Answer } from '../guard';
import { FakeChain, RULE, T0, link, seat, type TestLink } from '../testkit';
import { dbSql, kept, serve, sweepOnce, type Db, type DbResult, type DbStatement, type HostEnv } from '../host/serve';
import { BUSY_MS, dbOver, openDb, prepareFile, type FileDb } from './db';

/*
 * The guard's database in one file: the platform's shapes over it, a batch that is one transaction with nothing of
 * another call inside it, and rows read as the platform's database reads them.
 */

const dirs: string[] = [];
const fileIn = (name = 'guard.db'): string => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-db-'));
    dirs.push(dir);
    return join(dir, name);
};
const opened: FileDb[] = [];
const open = (file = fileIn()): FileDb => {
    const db = openDb(file);
    opened.push(db);
    return db;
};

afterEach(() => {
    vi.restoreAllMocks();
    for (const db of opened.splice(0))
        try {
            db.close();
        } catch {
            /* closed by the test */
        }
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const rowsOf = async (db: Db, sql: string, ...values: (string | number)[]): Promise<unknown[]> => ((await db.prepare(sql).bind(...values).all()).results as unknown[]) ?? [];

describe('the file', () => {
    it('is made with the tables, in write-ahead mode, every commit waiting for the disk; opened again it is the same', async () => {
        const file = fileIn();
        const db = open(file);
        expect(await rowsOf(db, "SELECT k, v FROM meta WHERE k IN ('schema', 'made') ORDER BY k")).toEqual([
            { k: 'made', v: 0 },
            { k: 'schema', v: 2 },
        ]);
        await db.batch([db.prepare("UPDATE meta SET v = 5 WHERE k = 'made'")]);
        db.close();
        const again = open(file);
        expect(await rowsOf(again, "SELECT v FROM meta WHERE k = 'made'")).toEqual([{ v: 5 }]);
        expect(await rowsOf(again, 'PRAGMA journal_mode')).toEqual([{ journal_mode: 'wal' }]);
        expect(await rowsOf(again, 'PRAGMA synchronous')).toEqual([{ synchronous: 2 }]);
        expect(await rowsOf(again, 'PRAGMA busy_timeout')).toEqual([{ timeout: BUSY_MS }]);
    });

    it('is set to write-ahead mode and to wait for the disk on every commit by the guard itself, whatever the connection was', () => {
        const sqlite = new DatabaseSync(fileIn());
        sqlite.exec('PRAGMA journal_mode = DELETE');
        sqlite.exec('PRAGMA synchronous = NORMAL');
        prepareFile(sqlite);
        expect({ ...sqlite.prepare('PRAGMA journal_mode').get() }).toEqual({ journal_mode: 'wal' });
        expect({ ...sqlite.prepare('PRAGMA synchronous').get() }).toEqual({ synchronous: 2 });
        sqlite.close();
    });

    it('is refused when it does not take write-ahead mode or the wait for the disk', () => {
        for (const ignored of ['PRAGMA journal_mode = WAL', 'PRAGMA synchronous = FULL']) {
            const real = new DatabaseSync(fileIn());
            real.exec('PRAGMA synchronous = NORMAL');
            // A connection that does not take one of the two settings.
            const sqlite = {
                exec: (sql: string) => (sql === ignored ? undefined : real.exec(sql)),
                prepare: (sql: string) => real.prepare(sql),
            } as unknown as DatabaseSync;
            expect(() => prepareFile(sqlite), ignored).toThrow(/write-ahead|disk/);
            expect(real.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'links'").get(), ignored).toEqual({ n: 0 });
            real.close();
        }
    });

    it('gives rows as plain objects, a whole number as a number and text as text, and takes nothing else', async () => {
        const db = open();
        const [row] = (await rowsOf(db, "SELECT 1700000000123 AS n, 'x' AS s")) as Record<string, unknown>[];
        expect(row).toEqual({ n: 1700000000123, s: 'x' });
        expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
        for (const bad of [1.5, null, undefined, 10n, true, Number.MAX_SAFE_INTEGER + 1, {}]) expect(() => db.prepare('SELECT ?1 AS v').bind(bad), String(bad)).toThrow(TypeError);
        expect(await rowsOf(db, 'SELECT ?1 AS a, ?2 AS b', 'text', -3)).toEqual([{ a: 'text', b: -3 }]);
    });
});

/** A database whose first `times` rollbacks fail and leave their transaction open, and the connection under it. */
function failingRollbacks(times: number): { real: DatabaseSync; db: FileDb } {
    const real = new DatabaseSync(':memory:');
    real.exec(schema);
    let left = times;
    const sqlite = {
        exec(sql: string) {
            if (sql === 'ROLLBACK' && left > 0) {
                left--;
                throw new Error('the rollback failed');
            }
            return real.exec(sql);
        },
        prepare: (sql: string) => real.prepare(sql),
        get isTransaction() {
            return real.isTransaction;
        },
        close: () => real.close(),
    } as unknown as DatabaseSync;
    return { real, db: dbOver(sqlite) };
}

describe('a batch', () => {
    const made = (db: Db): Promise<unknown[]> => rowsOf(db, "SELECT v FROM meta WHERE k = 'made'");

    it('is all of it or none of it, tells the statement that failed, and leaves no transaction open', async () => {
        const db = open();
        await expect(db.batch([db.prepare("UPDATE meta SET v = v + 1 WHERE k = 'made'"), db.prepare('INSERT INTO nowhere VALUES (1)')])).rejects.toThrow(/nowhere/);
        expect(await made(db)).toEqual([{ v: 0 }]);
        const out = await db.batch([db.prepare("UPDATE meta SET v = v + 1 WHERE k = 'made' RETURNING v"), db.prepare("SELECT v FROM meta WHERE k = 'made'")]);
        expect(out.map(r => r.results)).toEqual([[{ v: 1 }], [{ v: 1 }]]);
        expect(await db.batch([])).toEqual([]);
        await expect(db.batch([{ bind: () => undefined as never, all: async () => ({ results: [] }) }])).rejects.toThrow(TypeError);
        expect(await made(db)).toEqual([{ v: 1 }]);
    });

    it('started together with another, or with single calls, runs whole before or after them, never inside them', async () => {
        const db = open();
        const up = (n: number): DbStatement[] => Array.from({ length: n }, () => db.prepare("UPDATE meta SET v = v + 1 WHERE k = 'made' RETURNING v"));
        const said = await Promise.allSettled([db.batch(up(50)), rowsOf(db, "SELECT v FROM meta WHERE k = 'made'"), db.batch(up(50)), db.batch([...up(3), db.prepare('INSERT INTO nowhere VALUES (1)')]), db.batch(up(1))]);
        const value = <T>(r: PromiseSettledResult<T>): T => (r.status === 'fulfilled' ? r.value : (undefined as T));
        const first = (value(said[0]!) as DbResult[]).map(r => (r.results as { v: number }[])[0]!.v);
        const second = (value(said[2]!) as DbResult[]).map(r => (r.results as { v: number }[])[0]!.v);
        expect(first).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
        expect(value(said[1]!)).toEqual([{ v: 50 }]);
        expect(second).toEqual(Array.from({ length: 50 }, (_, i) => i + 51));
        expect(said[3]!.status).toBe('rejected');
        expect((value(said[4]!) as DbResult[])[0]!.results).toEqual([{ v: 101 }]);
        expect(await made(db)).toEqual([{ v: 101 }]);
    }, 10000);

    it('started together through the adapters, many at once, keeps every count', async () => {
        const sql = dbSql(open());
        const bump = { sql: "UPDATE meta SET v = v + 1 WHERE k = 'gone' RETURNING v", params: [] };
        const said = await Promise.all(Array.from({ length: 40 }, () => sql.batch([bump, bump])));
        expect(said.map(r => [r[0]![0]!.v, r[1]![0]!.v]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual(Array.from({ length: 40 }, (_, i) => [2 * i + 1, 2 * i + 2]));
    });

    it('that fails, and whose rollback fails as well, tells the first failure, and the next batch runs', async () => {
        const { real, db } = failingRollbacks(1);
        await expect(db.batch([db.prepare("UPDATE meta SET v = 7 WHERE k = 'made'"), db.prepare('INSERT INTO nowhere VALUES (1)')])).rejects.toThrow(/nowhere/);
        // The transaction it could not end is ended before the next one begins.
        expect(real.isTransaction).toBe(true);
        await db.batch([db.prepare("UPDATE meta SET v = v + 1 WHERE k = 'ended'")]);
        expect(real.isTransaction).toBe(false);
        expect(real.prepare("SELECT k, v FROM meta WHERE k IN ('made', 'ended') ORDER BY k").all().map(r => ({ ...r }))).toEqual([
            { k: 'ended', v: 1 },
            { k: 'made', v: 0 },
        ]);
    });

    it('that fails, and whose rollback fails as well, is ended before a single call too, whose write stays', async () => {
        const { real, db } = failingRollbacks(1);
        await expect(db.batch([db.prepare("UPDATE meta SET v = 7 WHERE k = 'made'"), db.prepare('INSERT INTO nowhere VALUES (1)')])).rejects.toThrow(/nowhere/);
        expect(real.isTransaction).toBe(true);
        expect(await rowsOf(db, "UPDATE meta SET v = v + 5 WHERE k = 'made' RETURNING v")).toEqual([{ v: 5 }]);
        expect(real.isTransaction).toBe(false);
        await db.batch([db.prepare("UPDATE meta SET v = v + 1 WHERE k = 'ended'")]);
        expect(real.prepare("SELECT k, v FROM meta WHERE k IN ('made', 'ended') ORDER BY k").all().map(r => ({ ...r }))).toEqual([
            { k: 'ended', v: 1 },
            { k: 'made', v: 5 },
        ]);
    });

    it('whose transaction cannot be ended yet refuses a single call, and the next one runs once it can', async () => {
        const { real, db } = failingRollbacks(2);
        const up = "UPDATE meta SET v = v + 5 WHERE k = 'made' RETURNING v";
        await expect(db.batch([db.prepare('INSERT INTO nowhere VALUES (1)')])).rejects.toThrow(/nowhere/);
        await expect(rowsOf(db, up)).rejects.toThrow(/could not be ended/);
        expect(await rowsOf(db, up)).toEqual([{ v: 5 }]);
        expect(real.isTransaction).toBe(false);
    });
});

/* ---- The same run of the guard over the platform's database, imitated, and over the file ---- */

/** The platform's database as the tests of `serve` imitate it: every call takes a turn of the event loop. */
function fakeD1(): Db & { readonly sqlite: DatabaseSync } {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(schema);
    const run = (sql: string, values: readonly unknown[]): DbResult => ({ results: sqlite.prepare(sql).all(...(values as (string | number)[])) });
    interface Made extends DbStatement {
        readonly sql: string;
        readonly values: readonly unknown[];
    }
    const made = (sql: string, values: readonly unknown[]): Made => ({
        sql,
        values,
        bind: (...next: unknown[]) => made(sql, next),
        async all() {
            await new Promise(done => setTimeout(done, 0));
            return run(sql, values);
        },
    });
    return {
        sqlite,
        prepare: sql => made(sql, []),
        async batch(statements) {
            await new Promise(done => setTimeout(done, 0));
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
}

const HOST = 'gift.example';
const SALT = Buffer.alloc(32, 5).toString('base64');

function request(op: string, body: unknown, address: string): Request {
    return new Request(`https://${HOST}/api/guard/${op}`, {
        method: 'POST',
        headers: { origin: `https://${HOST}`, 'content-type': 'application/json', 'cf-connecting-ip': address },
        body: JSON.stringify(body),
    });
}

/** Every row of every table, in one order. */
function tables(sqlite: DatabaseSync): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const { name } of sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
        out[name] = sqlite
            .prepare(`SELECT * FROM ${name}`)
            .all()
            .map(r => JSON.stringify({ ...r }))
            .sort();
    return out;
}

describe('the guard over the file', () => {
    it('answers a run of requests and of timed sweeps as over the platform\'s database, and leaves the same rows', async () => {
        const at: Rule = { ...RULE, when: { kind: 'at', t: T0 + 3600 }, windowSec: 30, perNet: 1 };
        const links: TestLink[] = [await link(3), await link(4, { ...RULE, password: true }), await link(5, at), await link(2)];
        const run = async (db: Db): Promise<unknown[]> => {
            // The same chance and the same milliseconds in both runs.
            let drawn = 0;
            vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
                const bytes = new Uint8Array((array as unknown as ArrayBufferView).buffer, (array as unknown as ArrayBufferView).byteOffset, (array as unknown as ArrayBufferView).byteLength);
                for (let i = 0; i < bytes.length; i++) bytes[i] = (++drawn * 37 + i * 11) & 0xff;
                return array;
            });
            let ms = 1_000_000;
            vi.spyOn(Date, 'now').mockImplementation(() => (ms += 3));
            const chain = new FakeChain();
            for (const l of links.slice(0, 3)) chain.fund(l.pkh);
            const clock = { t: T0, now: () => clock.t };
            const state = kept();
            const env: HostEnv = { DB: db, GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: SALT };
            const said: unknown[] = [];
            const post = async (op: string, body: unknown, address = '198.51.100.7'): Promise<void> => {
                const res = await serve(request(op, body, address), env, { waitUntil: () => undefined }, { chain, clock, kept: state, unpaidNew: true, timed: true });
                said.push([res.status, (await res.json()) as Answer]);
            };
            for (const l of links) await post('new', l.body);
            for (const l of links) await post('look', { lid: l.lid });
            for (let s = 1; s <= 4; s++) await post('ask', { lid: links[0]!.lid, kProof: links[0]!.kProof, seat: seat(s) }, `198.51.100.${s}`);
            await post('ask', { lid: links[1]!.lid, kProof: links[1]!.kProof, seat: seat(9), pwProof: links[0]!.pwProof });
            await post('ask', { lid: links[1]!.lid, kProof: links[1]!.kProof, seat: seat(9), pwProof: links[1]!.pwProof });
            clock.t = T0 + 3600;
            for (let s = 1; s <= 3; s++) await post('ask', { lid: links[2]!.lid, kProof: links[2]!.kProof, seat: seat(s) }, `203.0.113.${s}`);
            clock.t = T0 + 3600 + 30;
            for (let s = 1; s <= 3; s++) await post('ask', { lid: links[2]!.lid, kProof: links[2]!.kProof, seat: seat(s) }, `203.0.113.${s}`);
            await post('drop', { lid: links[3]!.lid, giverProof: links[3]!.giverProof });
            const timer = { nodes: state.nodes, sweepAt: null };
            said.push(await sweepOnce(env, { chain, clock, kept: timer }));
            clock.t = T0 + 8 * 86400;
            said.push(await sweepOnce(env, { chain, clock, kept: timer }));
            vi.restoreAllMocks();
            return said;
        };
        const d1 = fakeD1();
        const fromD1 = await run(d1);
        const file = open();
        const fromFile = await run(file);
        expect(fromFile).toEqual(fromD1);
        // Something of everything was done: gifts handed, a draw, a drop, a sweep that ended a link.
        expect(JSON.stringify(fromD1)).toContain('"gift"');
        const rows = tables(d1.sqlite);
        expect(rows.links!.length).toBe(4);
        expect(JSON.stringify(fromD1)).toContain('"drawn"');
        expect(rows.links!.filter(r => r.includes('"live":0'))).toHaveLength(1);
        expect(rows.meta).toContain(JSON.stringify({ k: 'swept', v: T0 + 8 * 86400 }));
        // The file read through the adapters, as the guard reads it: the same rows, in the same shapes.
        const viaAdapters: Record<string, string[]> = {};
        for (const name of Object.keys(rows)) viaAdapters[name] = ((await dbSql(file).all(`SELECT * FROM ${name}`, [])) as object[]).map(r => JSON.stringify(r)).sort();
        expect(viaAdapters).toEqual(rows);
    });
});
