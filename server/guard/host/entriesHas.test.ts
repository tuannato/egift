// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import schema from './schema.sql?raw';
import { MemoryEntries, type Entries } from '../ports';
import { countedSql, sqlEntries, type Sql, type SqlRows, type SqlValue } from './sql';

/*
 * Whether a seat is in a window (`Entries.has`), in memory and in SQL alike: before the window's draw and after it,
 * until it is cleared, and never changing what the window holds or whether it is closed.
 */

/** The `Sql` port over one database in memory; a batch is one transaction. */
function shim(db: DatabaseSync): Sql {
    const run = (sql: string, params: readonly SqlValue[]): SqlRows => db.prepare(sql).all(...params) as SqlRows;
    return {
        async all(sql, params) {
            return run(sql, params);
        },
        async batch(list) {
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

/** A database with a record under each name given, as the SQL entries ask of a seat that waits. */
function database(...names: string[]): DatabaseSync {
    const db = new DatabaseSync(':memory:');
    db.exec(schema);
    for (const name of names) {
        db.prepare("INSERT INTO links (lid, version, data, made, tidy, num, live) VALUES (?, 1, '-', 0, 9999999999, (SELECT v FROM meta WHERE k = 'made') + 1, 1)").run(name);
        db.exec("UPDATE meta SET v = v + 1 WHERE k = 'made'");
    }
    return db;
}

const rank = (n: number): string => n.toString(16).padStart(64, '0');

const WORLDS: readonly (readonly [string, () => Entries])[] = [
    ['in memory', () => new MemoryEntries()],
    ['in SQL', () => sqlEntries(shim(database('l', 'm')))],
];

describe.each(WORLDS)('whether a seat is in a window, %s', (_name, make) => {
    it('a seat added is in its own window only, under its own link', async () => {
        const entries = make();
        expect(await entries.has('l', 50, 'a')).toBe(false);
        expect(await entries.add('l', 50, 'a', 'n1', rank(1), 3, 10)).toBe('in');
        expect(await entries.has('l', 50, 'a')).toBe(true);
        expect(await entries.has('l', 50, 'b')).toBe(false);
        expect(await entries.has('l', 60, 'a')).toBe(false);
        expect(await entries.has('m', 50, 'a')).toBe(false);
    });

    it('a seat turned away by its network or a full window is not in it', async () => {
        const entries = make();
        await entries.add('l', 50, 'a', 'n1', rank(1), 1, 2);
        expect(await entries.add('l', 50, 'b', 'n1', rank(2), 1, 2)).toBe('net');
        await entries.add('l', 50, 'c', 'n2', rank(3), 1, 2);
        expect(await entries.add('l', 50, 'd', 'n3', rank(4), 1, 2)).toBe('full');
        expect(await Promise.all(['a', 'b', 'c', 'd'].map(s => entries.has('l', 50, s)))).toEqual([true, false, true, false]);
    });

    it('still in once the window is read for its draw, and no longer once it is cleared', async () => {
        const entries = make();
        await entries.add('l', 50, 'a', 'n1', rank(1), 3, 10);
        await entries.add('l', 50, 'b', 'n2', rank(2), 3, 10);
        expect(await entries.all('l', 50)).toEqual([
            ['a', 'n1'],
            ['b', 'n2'],
        ]);
        expect(await entries.has('l', 50, 'a')).toBe(true);
        // Asking changes nothing: the window reads the same, and stays closed.
        expect(await entries.all('l', 50)).toEqual([
            ['a', 'n1'],
            ['b', 'n2'],
        ]);
        expect(await entries.add('l', 50, 'c', 'n3', rank(3), 3, 10)).toBe('closed');
        await entries.clear('l', 50);
        expect(await entries.has('l', 50, 'a')).toBe(false);
        expect(await entries.has('l', 50, 'b')).toBe(false);
    });

    it('asking does not close a window that is open', async () => {
        const entries = make();
        await entries.add('l', 50, 'a', 'n1', rank(1), 3, 10);
        expect(await entries.has('l', 50, 'b')).toBe(false);
        expect(await entries.add('l', 50, 'b', 'n1', rank(2), 3, 10)).toBe('in');
        expect(await entries.has('l', 50, 'b')).toBe(true);
    });
});

describe('whether a seat is in a window, in SQL', () => {
    it('is one call of the request\'s calls', async () => {
        const sql = countedSql(shim(database('l')), 5);
        const entries = sqlEntries(sql);
        await entries.add('l', 50, 'a', 'n1', rank(1), 3, 10);
        expect(sql.calls()).toBe(1);
        expect(await entries.has('l', 50, 'a')).toBe(true);
        expect(sql.calls()).toBe(2);
    });
});
