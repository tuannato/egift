/*
 * The guard's database on a host that keeps running between requests: one SQLite file, opened once by the process,
 * behind the same shapes as the platform's database (`Db` of `../host/serve.ts`), so that `serve` and the adapters of
 * `../host/sql.ts` run on it unchanged.
 *
 * How it keeps what those adapters ask of a database:
 *  - Every write is on the disk before it is told done: the file is kept in write-ahead mode, and every commit waits
 *    for the disk (`synchronous = FULL`).
 *  - A `batch` is one transaction, and nothing else runs while it is open: it is begun, run statement by statement
 *    and committed in one go of the event loop, with no wait anywhere between. The process has one connection, and
 *    every call of every request goes through it, so a call made while another request's batch is under way cannot
 *    begin: it runs before that batch, or after it.
 *  - A batch that fails is rolled back whole, and what is told is the first thing that failed.
 *  - Only text and whole numbers go in, and they come out as the platform's database gives them: text as text, and
 *    a whole number as a number.
 *  - The tables are made at the start from `../host/schema.sql`, whose every statement may be run again. The file's
 *    text is part of this module, so the guard needs no other file beside it.
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import schema from '../host/schema.sql?raw';
import type { Db, DbResult, DbStatement } from '../host/serve';

/** How long a call waits for the file when another connection holds it, in milliseconds. */
export const BUSY_MS = 5000;
/** How many prepared statements are kept for use again; past that, all are let go and prepared anew as they come. */
const PREPARED_MOST = 500;

/** The database of one process: the platform's shapes, and the means to close it. */
export interface FileDb extends Db {
    /** Closes the file. No call is made after it. */
    close(): void;
}

/** A statement of this database, with its values: they are checked when they are bound, not when it runs. */
interface Bound extends DbStatement {
    readonly sql: string;
    readonly values: readonly (string | number)[];
}

/** Said when a value is neither text nor a whole number: the value itself is not told. */
const notAValue = (): Error => new TypeError('A value for the database is neither text nor a whole number');

function valuesOf(values: readonly unknown[]): (string | number)[] {
    return values.map(v => {
        if (typeof v === 'string' || (typeof v === 'number' && Number.isSafeInteger(v))) return v;
        throw notAValue();
    });
}

/** Opens the file at `path` for the guard, made if it is not there, with the tables made where they are missing. */
export function openDb(path: string): FileDb {
    const sqlite = new DatabaseSync(path);
    try {
        prepareFile(sqlite);
    } catch (err) {
        sqlite.close();
        throw err;
    }
    return dbOver(sqlite);
}

/** What a setting of the connection reads as now. */
const settingOf = (sqlite: DatabaseSync, name: string): unknown => {
    const row = sqlite.prepare(`PRAGMA ${name}`).get() as Record<string, unknown> | undefined;
    return row === undefined ? undefined : Object.values(row)[0];
};

/**
 * Sets the connection up for the guard, and makes the tables where they are missing. The file's mode and the wait for
 * the disk are read back once set: a file that does not take them (one on a file system where the write-ahead log
 * cannot be kept) is refused, and the guard does not start, rather than run with writes that might not be on the disk.
 */
export function prepareFile(sqlite: DatabaseSync): void {
    sqlite.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
    sqlite.exec('PRAGMA journal_mode = WAL');
    sqlite.exec('PRAGMA synchronous = FULL');
    if (String(settingOf(sqlite, 'journal_mode')).toLowerCase() !== 'wal') throw new Error('The database file is not in write-ahead mode');
    if (Number(settingOf(sqlite, 'synchronous')) !== 2) throw new Error('The database does not wait for the disk on every commit');
    sqlite.exec('BEGIN IMMEDIATE');
    try {
        sqlite.exec(schema);
        sqlite.exec('COMMIT');
    } catch (first) {
        rollback(sqlite);
        throw first;
    }
}

/** Rolls back the open transaction; if that fails too, it is the first failure that is told, by the caller. */
function rollback(sqlite: DatabaseSync): void {
    try {
        sqlite.exec('ROLLBACK');
    } catch {
        /* the caller tells the first failure */
    }
}

/** The platform's shapes over a connection that is open already. */
export function dbOver(sqlite: DatabaseSync): FileDb {
    const prepared = new Map<string, StatementSync>();
    const statementOf = (sql: string): StatementSync => {
        let statement = prepared.get(sql);
        if (statement === undefined) {
            if (prepared.size >= PREPARED_MOST) prepared.clear();
            statement = sqlite.prepare(sql);
            prepared.set(sql, statement);
        }
        return statement;
    };
    /** The rows of one statement, each a plain object by column name, as the platform's database gives them. */
    const run = (s: Bound): DbResult => ({ results: statementOf(s.sql).all(...s.values).map(row => ({ ...row })) });
    /**
     * Ends a transaction that neither its commit nor its rollback could end, so that every call, single or a batch,
     * begins outside any other and its writes stand on their own. Asked only where a call begins, never by `run`,
     * which a batch uses inside its own transaction. If it cannot be ended now either, the call is refused.
     */
    const endLeftOpen = (): void => {
        if (!sqlite.isTransaction) return;
        rollback(sqlite);
        if (sqlite.isTransaction) throw new Error('A transaction of the database could not be ended');
    };
    const mine = new WeakSet<Bound>();
    const made = (sql: string, values: readonly (string | number)[]): Bound => {
        const self: Bound = {
            sql,
            values,
            bind: (...next: unknown[]) => made(sql, valuesOf(next)),
            all() {
                try {
                    endLeftOpen();
                    return Promise.resolve(run(self));
                } catch (err) {
                    return Promise.reject(err);
                }
            },
        };
        mine.add(self);
        return self;
    };
    return {
        prepare: (sql: string) => made(String(sql), []),
        batch(statements: DbStatement[]): Promise<DbResult[]> {
            try {
                const list = Array.from(statements, s => {
                    if (!mine.has(s as Bound)) throw new TypeError('A statement of another database');
                    return s as Bound;
                });
                endLeftOpen();
                // From here to the commit nothing waits: no other call can run inside this transaction.
                sqlite.exec('BEGIN IMMEDIATE');
                let out: DbResult[];
                try {
                    out = list.map(run);
                    sqlite.exec('COMMIT');
                } catch (first) {
                    rollback(sqlite);
                    throw first;
                }
                return Promise.resolve(out);
            } catch (err) {
                return Promise.reject(err);
            }
        },
        close: () => {
            prepared.clear();
            sqlite.close();
        },
    };
}
