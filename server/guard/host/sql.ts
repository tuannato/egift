/*
 * The guard's store, counts, entries and line kept in SQL (the SQLite dialect), for the hosted guard: the adapters that
 * must keep points 1 to 4 and 17 of `../ports.ts`. The tables are in `schema.sql`. This file knows no platform: it is
 * given a `Sql` of two calls, which the platform's file makes from its database in a few lines and the tests
 * make from the SQLite built into Node.
 *
 * How the rules of the ports are kept here:
 *  - Whether a write happened is read from the rows the statement gives back (`RETURNING`), never from a count
 *    of changes.
 *  - What must be one step is one statement, or one `batch`, which the database runs as one transaction: all of
 *    it or none, with nothing of another call between.
 *  - A decision is made inside the statement that writes, on what the database holds at that moment: the version
 *    of a record, the end of a count, the seats of a window, the number of live links and of records kept.
 *  - The time is always given to a statement as a value, from the one clock the guard reads; the database's own
 *    clock is never asked.
 *  - Only text and whole numbers are kept and read.
 *  - No trigger: the numbers the caps are judged by (`meta`, `windows.n`, `nets.n`) are kept by the batch that
 *    makes or removes the row they count. Each new row takes the next number of its counter, and a row whose
 *    number is one above the counter is the row this batch has just made: that is how the statement that counts
 *    knows, inside the database, that the statement before it wrote.
 *
 * No text of an error made here carries a value, a name or a statement.
 */
import { FundsTaken, StoreFull, marginOf, type Clock, type Entries, type Entry, type Line, type Marks, type NewRecord, type RecordAndLine, type Store, type Stored, type Usage } from '../ports';

/** A value a statement is given: text or a whole number, nothing else. */
export type SqlValue = string | number;

/** One statement and its values; `?1`, `?2` … in the text are the values in their order. */
export interface SqlStatement {
    readonly sql: string;
    readonly params: readonly SqlValue[];
}

/** The rows a statement gives back, each a plain object by column name. */
export type SqlRows = Record<string, unknown>[];

/**
 * The database, as far as these adapters use it. `all` runs one statement and gives its rows. `batch` runs the
 * statements in their order as ONE transaction and gives the rows of each, in the same order.
 */
export interface Sql {
    all(sql: string, params: readonly SqlValue[]): Promise<SqlRows>;
    batch(list: readonly SqlStatement[]): Promise<SqlRows[]>;
}

/** The most calls to the database one request makes when the platform's file sets no other number. */
export const SQL_CALLS_MOST = 40;
/** The most links that are live at one time when no other number is set. */
export const LINKS_MOST = 10000;
/** The most records kept in all, live links and what is left of ended ones together, when no other number is set. */
export const ROWS_MOST = 200000;
/**
 * The most big links (more than a hundred gifts) that are live at one time when no other number is set: each record
 * is up to about 220 kB, so a thousand of them stay well within what the database holds.
 */
export const BIG_LINKS_MOST = 1000;
/** How long after its insert the timed run first names a link to the guard. */
export const TIDY_FIRST_SEC = 7 * 86400;
/** How long the entries of a window and the mark that it is closed are kept after the window's moment, at the least. */
export const WINDOW_KEEP_SEC = 86400;

/** The most calls outward, to the database and to the nodes together, one request makes when no other number is set. */
export const CALLS_MOST = 48;

/** What one request may still spend, whatever it spends it on: every call outward takes one from it. */
export interface Budget {
    /** Takes one, and says whether there was one to take. */
    take(): boolean;
    left(): number;
}

/** A budget of `most` calls. */
export function callBudget(most: number = CALLS_MOST): Budget {
    let spent = 0;
    return {
        take() {
            if (spent >= most) return false;
            spent++;
            return true;
        },
        left: () => Math.max(0, most - spent),
    };
}

/** A `Sql` that counts its calls. */
export interface CountedSql extends Sql {
    /** How many calls were made through it so far (a batch is one). */
    calls(): number;
    /** How many more it will make: by its own most, and by the request's budget when it draws from one. */
    left(): number;
}

/**
 * A `Sql` for one request: it counts the calls made through it and, once `most` were made, throws instead of
 * making another. The guard answers busy on a throw, so a request ends by its own rule and within what the
 * platform allows one request. The number is a setting of the platform's file. Given a `budget`, every call
 * takes one from it as well, and none is made once the budget is spent: the request's calls to the nodes draw
 * from the same one.
 */
export function countedSql(sql: Sql, most: number = SQL_CALLS_MOST, budget?: Budget): CountedSql {
    let calls = 0;
    const next = (): void => {
        if (calls >= most || (budget !== undefined && !budget.take())) throw new Error('This request has made its most calls to the database');
        calls++;
    };
    return {
        calls: () => calls,
        left: () => Math.max(0, Math.min(most - calls, budget === undefined ? most : budget.left())),
        async all(text, params) {
            next();
            return sql.all(text, params);
        },
        async batch(list) {
            next();
            return sql.batch(list);
        },
    };
}

/** A whole number to give to a statement: anything else is refused before the database sees it. */
function whole(n: number): number {
    if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new Error('A value for the database is not a whole number');
    return n;
}

/** Text to give to a statement. */
function text(s: string): string {
    if (typeof s !== 'string') throw new Error('A value for the database is not text');
    return s;
}

/** A whole number read from a row. */
function numberOf(row: Record<string, unknown>, column: string): number {
    const v = row[column];
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Error('The database gave back what is not a whole number');
    return v;
}

/** Text read from a row. */
function textOf(row: Record<string, unknown>, column: string): string {
    const v = row[column];
    if (typeof v !== 'string') throw new Error('The database gave back what is not text');
    return v;
}

/** A batch, with the check that every statement was answered. */
async function batchOf(sql: Sql, list: readonly SqlStatement[]): Promise<SqlRows[]> {
    const out = await sql.batch(list);
    if (!Array.isArray(out) || out.length !== list.length || !out.every(Array.isArray)) throw new Error('The database did not answer every statement');
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------------------------------------------

export interface SqlStoreOptions {
    /** The guard's clock: a record's `made` is read from it. */
    readonly clock: Clock;
    /** The time in milliseconds, for a new record's first version (`Date.now` when left out). */
    readonly millis?: () => number;
    /** The most links that are live at one time (LINKS_MOST when left out). */
    readonly mostLinks?: number;
    /** The most records kept in all (ROWS_MOST when left out). */
    readonly mostRows?: number;
    /** The most big links that are live at one time (BIG_LINKS_MOST when left out). */
    readonly mostBig?: number;
}

const LINK_GET = 'SELECT version, data FROM links WHERE lid = ?1';

// The three counts of `meta`: links ever made, links ever ended (by the guard's `end`, or removed while live),
// and records ever removed. Made less ended is the number of live links; made less removed is the number of
// records kept.
const MADE = "(SELECT v FROM meta WHERE k = 'made')";
const ENDED = "(SELECT v FROM meta WHERE k = 'ended')";
const GONE = "(SELECT v FROM meta WHERE k = 'gone')";
// The fourth count: big links live now. A record is live as 1, or as 2 for a big link; 0 once ended. The count is
// kept up and down by the batches that make, end and remove such a record; its row is made with the first big link,
// so a database without it needs nothing pasted.
const BIG = "coalesce((SELECT v FROM meta WHERE k = 'big'), 0)";

// A new record, written only while fewer links are live than their most (?6, and ?11 more for a link that paid the
// fee), fewer records are kept than their most (?7), for a big link (?8 is 2) fewer big links are live than their
// most (?9, and ?12 more), none of its payments (?10, a JSON list) is bound to another link, and no record has the
// name. It takes the next number of the count of links made.
const NEW_ROOM = `${MADE} - ${ENDED} < ?6 + ?11
   AND (?8 = 1 OR ${BIG} < ?9 + ?12)
   AND NOT EXISTS (SELECT 1 FROM funds WHERE txid IN (SELECT value FROM json_each(?10)) AND lid <> ?1)`;
const LINK_NEW = `INSERT INTO links (lid, version, data, made, tidy, num, live)
SELECT ?1, ?2, ?3, ?4, ?5, ${MADE} + 1, ?8
 WHERE ${NEW_ROOM}
   AND ${MADE} - ${GONE} < ?7
    ON CONFLICT (lid) DO NOTHING
RETURNING version`;
// Its payments are bound to it exactly when the statement before wrote it: the new record is the only one whose
// number is above the count of links made, which goes up after this. A payment still bound to this same name (left
// from an earlier record of it that the sweep has not cleared yet) is bound again, and counted as bound.
const LINK_NEW_FUNDS = `INSERT INTO funds (txid, lid)
SELECT value, ?1 FROM json_each(?2) WHERE EXISTS (SELECT 1 FROM links WHERE lid = ?1 AND num = ${MADE} + 1)
    ON CONFLICT (txid) DO UPDATE SET lid = excluded.lid WHERE funds.lid = ?1
RETURNING txid`;
// Why a new record was not written, when it was not: a payment bound to another link.
// Which of the payments named are bound to another link: read only, and asked only after a new link was refused for one.
const FUNDS_ELSEWHERE = 'SELECT txid FROM funds WHERE txid IN (SELECT value FROM json_each(?2)) AND lid <> ?1';
const LINK_BOUND = 'SELECT EXISTS (SELECT 1 FROM funds WHERE txid IN (SELECT value FROM json_each(?2)) AND lid <> ?1) AS bound';
// At the most records kept (?1), what is left of the oldest ended links makes room, before the new record is written:
// as many as it takes for one more record, twenty at the most. They are marked first (live -1, which nothing else
// is), then counted as removed, then removed with all that hangs on them.
// Room is made only for a record that would then be written: its name is free, and every other condition of
// `LINK_NEW` holds. It is given the values of `LINK_NEW` and reads those of them it needs.
const EVICT_MARK = `UPDATE links SET live = -1
 WHERE NOT EXISTS (SELECT 1 FROM links WHERE lid = ?1)
   AND ${NEW_ROOM}
   AND lid IN (SELECT lid FROM links WHERE live = 0 ORDER BY made, lid LIMIT max(0, min(20, ${MADE} - ${GONE} - ?7 + 1)))`;
const EVICTED = 'SELECT lid FROM links WHERE live = -1';
const EVICT_COUNT = `UPDATE meta SET v = v + (SELECT count(*) FROM links WHERE live = -1) WHERE k = 'gone'`;
const EVICT_ENTRIES = `DELETE FROM entries WHERE lid IN (${EVICTED})`;
const EVICT_NETS = `DELETE FROM nets WHERE lid IN (${EVICTED})`;
const EVICT_WINDOWS = `DELETE FROM windows WHERE lid IN (${EVICTED})`;
const EVICT_FUNDS = `DELETE FROM funds WHERE lid IN (${EVICTED})`;
const EVICT_LINKS = 'DELETE FROM links WHERE live = -1';
/** The statements that make room among the records kept, in their order, for the new record of `LINK_NEW`'s values. */
const evict = (values: readonly SqlValue[]): SqlStatement[] => [
    { sql: EVICT_MARK, params: values },
    { sql: EVICT_COUNT, params: [] },
    { sql: EVICT_ENTRIES, params: [] },
    { sql: EVICT_NETS, params: [] },
    { sql: EVICT_WINDOWS, params: [] },
    { sql: EVICT_FUNDS, params: [] },
    { sql: EVICT_LINKS, params: [] },
];
// How full the store is: live links, and live big links.
const USAGE = `SELECT ${MADE} - ${ENDED} AS live, ${BIG} AS big`;
// The count of big links goes up exactly when the statement before it wrote a big link: the new record is the only
// one whose number is above the count of links made, which goes up after this.
const LINK_NEW_BIG = `INSERT INTO meta (k, v)
SELECT 'big', 1 WHERE EXISTS (SELECT 1 FROM links WHERE lid = ?1 AND live = 2 AND num = ${MADE} + 1)
    ON CONFLICT (k) DO UPDATE SET v = v + 1
RETURNING v`;
// The count of links made goes up exactly when the statement before it wrote: the new record is the only one
// whose number is above the count.
const LINK_NEW_COUNT = `UPDATE meta SET v = v + 1
 WHERE k = 'made' AND EXISTS (SELECT 1 FROM links WHERE lid = ?1 AND num = meta.v + 1)
RETURNING v`;
const LINK_HERE = 'SELECT EXISTS (SELECT 1 FROM links WHERE lid = ?1) AS here';

const LINK_PUT = 'UPDATE links SET version = version + 1, data = ?2 WHERE lid = ?1 AND version = ?3 RETURNING version';

// An end, in the order: what the record is before it, the count of links ended, the write. The first two ask
// the question the write acts on (is the record there, at this version), and neither changes its answer. The
// count goes up only for a record that was live, so a link is counted as ended once, whatever comes after.
const LINK_WAS = 'SELECT live FROM links WHERE lid = ?1 AND version = ?2';
const LINK_LIVE = 'EXISTS (SELECT 1 FROM links WHERE lid = ?1 AND version = ?2 AND live > 0)';
const LINK_END_COUNT = `UPDATE meta SET v = v + 1 WHERE k = 'ended' AND ${LINK_LIVE} RETURNING v`;
// A big link that was live leaves the count of big links, in the same batch.
const LINK_END_BIG = "UPDATE meta SET v = v - 1 WHERE k = 'big' AND EXISTS (SELECT 1 FROM links WHERE lid = ?1 AND version = ?2 AND live = 2) RETURNING v";
const LINK_END = 'UPDATE links SET version = version + 1, data = ?3, live = 0 WHERE lid = ?1 AND version = ?2 RETURNING version';

// A delete, in the order: what the record is before it, the two counts, what hangs on the link, the record
// itself. Each statement before the last asks the same question the last one acts on (is the record there, at
// this version), and none of them changes its answer. A record that was still live is counted as ended as well.
const LINK_THERE = 'EXISTS (SELECT 1 FROM links WHERE lid = ?1 AND version = ?2)';
const LINK_GONE_COUNT = `UPDATE meta SET v = v + 1 WHERE k = 'gone' AND ${LINK_THERE} RETURNING v`;
const LINK_GONE_ENTRIES = `DELETE FROM entries WHERE lid = ?1 AND ${LINK_THERE}`;
const LINK_GONE_NETS = `DELETE FROM nets WHERE lid = ?1 AND ${LINK_THERE}`;
const LINK_GONE_WINDOWS = `DELETE FROM windows WHERE lid = ?1 AND ${LINK_THERE}`;
const LINK_GONE_FUNDS = `DELETE FROM funds WHERE lid = ?1 AND ${LINK_THERE}`;
const LINK_GONE = 'DELETE FROM links WHERE lid = ?1 AND version = ?2 RETURNING lid';

/** Whether the record a batch was about was live before it: read from the batch's first statement. */
function wasLive(rows: SqlRows): boolean {
    return rows.length === 1 && numberOf(rows[0]!, 'live') > 0;
}

/** Whether it was a live big link. */
function wasBig(rows: SqlRows): boolean {
    return rows.length === 1 && numberOf(rows[0]!, 'live') === 2;
}

/**
 * The store of `../ports.ts` over SQL.
 *
 * A new record's version is the time of its insert in milliseconds, and each write after adds one: a name that
 * is deleted and made again does not start at a version an earlier reader may still hold.
 *
 * The number of live links has a most: a `put` of a new record that finds the store there THROWS `StoreFull`. (`false`
 * means only "a record has that name".) A link that paid the server's fee (`NewRecord.margin`) may go past it by
 * `marginOf`. The number of records kept in all has a most too: at it, what is left of the oldest ended links is
 * removed to make room, in the same step, and only when no such row is left is the new record refused. A record whose
 * payments are bound to another link is refused with `FundsTaken`; its payments are bound to it in the same step as
 * it is written. Records already kept are written, ended and deleted as before.
 *
 * The number of live big links has a most of its own: a `put` of a new big link (`big`) past it throws as well.
 *
 * `end` writes as `put` does and, in the same step, takes the link out of the count of live links (and of live big
 * links): its place is free for a new link at once. What it wrote stays a record, counted among the records kept
 * until it is removed.
 *
 * `delete` removes, in the same step, the entries of the link's windows, the marks that they are closed and the
 * payments bound to the link: a payment is free for another link as soon as the record it funded is gone. The timed
 * sweep (`sqlSweep`) removes any payment still bound to a name that holds nothing.
 */
export function sqlStore(sql: Sql, options: SqlStoreOptions): Store {
    const millis = options.millis ?? Date.now;
    const most = whole(options.mostLinks ?? LINKS_MOST);
    const mostRows = whole(options.mostRows ?? ROWS_MOST);
    const mostBig = whole(options.mostBig ?? BIG_LINKS_MOST);
    return {
        async get(lid: string): Promise<Stored | null> {
            const rows = await sql.all(LINK_GET, [text(lid)]);
            const row = rows[0];
            return row === undefined ? null : { version: numberOf(row, 'version'), data: textOf(row, 'data') };
        },

        async put(lid: string, data: string, expectVersion: number | null, big?: boolean, more?: NewRecord): Promise<boolean> {
            if (expectVersion !== null) {
                const rows = await sql.all(LINK_PUT, [text(lid), text(data), whole(expectVersion)]);
                return rows.length === 1;
            }
            const now = whole(options.clock.now());
            const live = big === true ? 2 : 1;
            const funds = JSON.stringify((more?.funds ?? []).map(text));
            const margin = more?.margin === true;
            // The first look of the timed run: when the guard says, never before now, else a week from now.
            const tidy = more?.tidy !== undefined ? Math.max(now, whole(more.tidy)) : now + TIDY_FIRST_SEC;
            const write = { sql: LINK_NEW, params: [text(lid), whole(millis()), text(data), now, tidy, most, mostRows, live, mostBig, funds, margin ? marginOf(most) : 0, margin ? marginOf(mostBig) : 0] };
            // Room among the records first; a big link is counted among the big ones, and its payments bound to it,
            // before the count of links made moves on, which those two ask.
            const head = evict(write.params);
            const out = await batchOf(sql, [
                ...head,
                write,
                ...(live === 2 ? [{ sql: LINK_NEW_BIG, params: [lid] }] : []),
                { sql: LINK_NEW_FUNDS, params: [lid, funds] },
                { sql: LINK_NEW_COUNT, params: [lid] },
                { sql: LINK_HERE, params: [lid] },
                { sql: LINK_BOUND, params: [lid, funds] },
            ]);
            const rest = out.slice(head.length);
            const made = rest[0]!;
            const bigCounted = live === 2 ? rest[1]! : null;
            const [bound, counted, here, taken] = rest.slice(-4);
            if (made.length !== counted!.length || (bigCounted !== null && bigCounted.length !== made.length)) throw new Error('The count of links does not agree with the links');
            if (made.length === 1) {
                if (bound!.length !== (more?.funds ?? []).length) throw new Error('The payments of a link were not all bound to it');
                return true;
            }
            if (here!.length === 1 && numberOf(here![0]!, 'here') === 1) return false;
            if (taken!.length === 1 && numberOf(taken![0]!, 'bound') === 1) throw new FundsTaken();
            throw new StoreFull();
        },

        async bound(lid: string, txids: readonly string[]): Promise<readonly string[]> {
            const rows = await sql.all(FUNDS_ELSEWHERE, [text(lid), JSON.stringify(txids.map(text))]);
            return rows.map(r => textOf(r, 'txid'));
        },

        async usage(): Promise<Usage> {
            const row = (await sql.all(USAGE, []))[0];
            if (row === undefined) throw new Error('The database did not answer');
            return { live: numberOf(row, 'live'), liveMost: most, big: numberOf(row, 'big'), bigMost: mostBig };
        },

        async end(lid: string, data: string, expectVersion: number): Promise<boolean> {
            const at = [text(lid), whole(expectVersion)];
            const [was, counted, bigCounted, written] = await batchOf(sql, [
                { sql: LINK_WAS, params: at },
                { sql: LINK_END_COUNT, params: at },
                { sql: LINK_END_BIG, params: at },
                { sql: LINK_END, params: [...at, text(data)] },
            ]);
            if (written.length !== was.length || counted.length !== (wasLive(was) ? 1 : 0) || bigCounted.length !== (wasBig(was) ? 1 : 0)) throw new Error('The count of links does not agree with the links');
            return written.length === 1;
        },

        async delete(lid: string, expectVersion: number): Promise<boolean> {
            const params = [text(lid), whole(expectVersion)];
            const [was, ended, bigEnded, counted, , , , , gone] = await batchOf(sql, [
                { sql: LINK_WAS, params },
                { sql: LINK_END_COUNT, params },
                { sql: LINK_END_BIG, params },
                { sql: LINK_GONE_COUNT, params },
                { sql: LINK_GONE_ENTRIES, params },
                { sql: LINK_GONE_NETS, params },
                { sql: LINK_GONE_WINDOWS, params },
                { sql: LINK_GONE_FUNDS, params },
                { sql: LINK_GONE, params },
            ]);
            if (gone.length !== was.length || counted.length !== was.length || ended.length !== (wasLive(was) ? 1 : 0) || bigEnded.length !== (wasBig(was) ? 1 : 0)) throw new Error('The count of links does not agree with the links');
            return gone.length === 1;
        },
    };
}

// ---------------------------------------------------------------------------------------------------------------
// The counts
// ---------------------------------------------------------------------------------------------------------------

// One statement adds and gives the count back (?2 is now, ?3 the span). Every right-hand side reads the row as it
// was before the statement: a count whose end has come starts again at one with a new end, and a live count
// keeps the end its first bump gave it.
const MARK_BUMP = `INSERT INTO marks (key, n, ends) VALUES (?1, 1, ?2 + ?3)
    ON CONFLICT (key) DO UPDATE SET
       n    = CASE WHEN ends <= ?2 THEN 1 ELSE n + 1 END,
       ends = CASE WHEN ends <= ?2 THEN ?2 + ?3 ELSE ends END
RETURNING n`;
// The same under a most (?4): a live count at its most is left as it is, and the statement gives back no row. The
// condition reads the row as it was before the statement, as the right-hand sides do.
const MARK_BUMP_UNDER = `INSERT INTO marks (key, n, ends) VALUES (?1, 1, ?2 + ?3)
    ON CONFLICT (key) DO UPDATE SET
       n    = CASE WHEN ends <= ?2 THEN 1 ELSE n + 1 END,
       ends = CASE WHEN ends <= ?2 THEN ?2 + ?3 ELSE ends END
    WHERE ends <= ?2 OR n < ?4
RETURNING n`;
// A bump of nought only reads, and a count whose end has come is not there.
const MARK_READ = 'SELECT n FROM marks WHERE key = ?1 AND ends > ?2';

/** The counts of `../ports.ts` over SQL. Whether a count is still live is judged in the statement, by the guard's clock. */
export function sqlMarks(sql: Sql, clock: Clock): Marks {
    return {
        async bump(key: string, spanSec: number, by: 1 | 0 = 1): Promise<number> {
            const now = whole(clock.now());
            if (by === 0) {
                const rows = await sql.all(MARK_READ, [text(key), now]);
                return rows.length === 0 ? 0 : numberOf(rows[0], 'n');
            }
            const rows = await sql.all(MARK_BUMP, [text(key), now, whole(spanSec)]);
            if (rows.length !== 1) throw new Error('The count could not be written');
            return numberOf(rows[0], 'n');
        },
        async bumpUnder(key: string, spanSec: number, most: number): Promise<number | null> {
            if (whole(most) < 1) throw new Error('A count has a most of one at the least');
            const rows = await sql.all(MARK_BUMP_UNDER, [text(key), whole(clock.now()), whole(spanSec), most]);
            if (rows.length > 1) throw new Error('The count could not be written');
            return rows.length === 0 ? null : numberOf(rows[0], 'n');
        },
    };
}

// ---------------------------------------------------------------------------------------------------------------
// The entries
// ---------------------------------------------------------------------------------------------------------------

const WINDOW_N = 'coalesce((SELECT n FROM windows WHERE lid = ?1 AND release = ?2), 0)';
const NET_N = 'coalesce((SELECT n FROM nets WHERE lid = ?1 AND release = ?2 AND net = ?4), 0)';

// A seat enters only while its link has a record, its window is open, its network holds fewer than its most (?6)
// and the window fewer than its most (?7). A seat already in keeps its row, and so its first rank. The seat
// takes the next number of its window.
const ENTRY_ADD = `INSERT INTO entries (lid, release, seat, net, rank, num)
SELECT ?1, ?2, ?3, ?4, ?5, ${WINDOW_N} + 1
 WHERE EXISTS (SELECT 1 FROM links WHERE lid = ?1)
   AND NOT EXISTS (SELECT 1 FROM windows WHERE lid = ?1 AND release = ?2 AND closed = 1)
   AND ${NET_N} < ?6
   AND ${WINDOW_N} < ?7
    ON CONFLICT (lid, release, seat) DO NOTHING
RETURNING 1 AS ok`;
// The two counts go up exactly when the statement before them wrote: the new seat is the only one whose number
// is above its window's count. The network's count is written first, since the window's count is what both ask.
const ENTRY_NEW = `EXISTS (SELECT 1 FROM entries WHERE lid = ?1 AND release = ?2 AND seat = ?3 AND num = ${WINDOW_N} + 1)`;
const ENTRY_COUNT_NET = `INSERT INTO nets (lid, release, net, n)
SELECT ?1, ?2, ?4, 1 WHERE ${ENTRY_NEW}
    ON CONFLICT (lid, release, net) DO UPDATE SET n = n + 1
RETURNING n`;
const ENTRY_COUNT_WINDOW = `INSERT INTO windows (lid, release, n, closed)
SELECT ?1, ?2, 1, 0 WHERE ${ENTRY_NEW}
    ON CONFLICT (lid, release) DO UPDATE SET n = n + 1
RETURNING n`;
// What the window holds after it, to say why a seat was not written.
const ENTRY_WHY = `SELECT coalesce((SELECT closed FROM windows WHERE lid = ?1 AND release = ?2), 0) AS closed,
       EXISTS (SELECT 1 FROM entries WHERE lid = ?1 AND release = ?2 AND seat = ?3) AS here,
       ${NET_N} AS ofNet,
       ${WINDOW_N} AS inAll`;

// Closing comes first and reading after it, in one transaction: a seat written before the close is read, and no
// seat is written after it.
const WINDOW_CLOSE = `INSERT INTO windows (lid, release, n, closed) VALUES (?1, ?2, 0, 1)
    ON CONFLICT (lid, release) DO UPDATE SET closed = 1`;
// By rank and then by seat, as text in the database's plain order: the rule of the port, read from the index.
const ENTRY_ALL = 'SELECT seat, net FROM entries WHERE lid = ?1 AND release = ?2 ORDER BY rank, seat';
const WINDOW_CLEAR = `INSERT INTO windows (lid, release, n, closed) VALUES (?1, ?2, 0, 1)
    ON CONFLICT (lid, release) DO UPDATE SET closed = 1, n = 0`;
const ENTRY_CLEAR = 'DELETE FROM entries WHERE lid = ?1 AND release = ?2';
const NET_CLEAR = 'DELETE FROM nets WHERE lid = ?1 AND release = ?2';
// One row by its key: whether the seat is in the window.
const ENTRY_HAS = 'SELECT 1 AS here FROM entries WHERE lid = ?1 AND release = ?2 AND seat = ?3';

/**
 * The entries of `../ports.ts` over SQL. `add` is one batch: the seat, the two counts it is judged by, and the
 * read that says why a seat was not written. When no seat was written and that read explains nothing, `add`
 * throws: it never says 'in' of a seat it cannot show to be in. A seat is written only under a link that has a
 * record, since the entries of a window go when their link's record goes: for a name with no record `add` throws.
 */
export function sqlEntries(sql: Sql): Entries {
    return {
        async add(lid: string, release: number, seat: string, net: string, rank: string, mostOfNet: number, mostInAll: number): Promise<'in' | 'net' | 'full' | 'closed'> {
            const window = [text(lid), whole(release)];
            const seatOf = [...window, text(seat)];
            const netOf = [...seatOf, text(net)];
            const ofNet = whole(mostOfNet);
            const inAll = whole(mostInAll);
            const [added, netCount, windowCount, why] = await batchOf(sql, [
                { sql: ENTRY_ADD, params: [...netOf, text(rank), ofNet, inAll] },
                { sql: ENTRY_COUNT_NET, params: netOf },
                { sql: ENTRY_COUNT_WINDOW, params: seatOf },
                { sql: ENTRY_WHY, params: netOf },
            ]);
            if (added.length !== netCount.length || added.length !== windowCount.length) throw new Error('The counts of a window do not agree with its seats');
            if (added.length === 1) return 'in';
            if (why.length !== 1) throw new Error('The database did not answer');
            const row = why[0];
            // The order MemoryEntries decides in.
            if (numberOf(row, 'closed') === 1) return 'closed';
            if (numberOf(row, 'here') === 1) return 'in';
            if (numberOf(row, 'ofNet') >= ofNet) return 'net';
            if (numberOf(row, 'inAll') >= inAll) return 'full';
            throw new Error('A seat was not written and the window does not say why');
        },

        async all(lid: string, release: number): Promise<Entry[]> {
            const window = [text(lid), whole(release)];
            const out = await batchOf(sql, [
                { sql: WINDOW_CLOSE, params: window },
                { sql: ENTRY_ALL, params: window },
            ]);
            return out[1].map((row): Entry => [textOf(row, 'seat'), textOf(row, 'net')]);
        },

        async clear(lid: string, release: number): Promise<void> {
            const window = [text(lid), whole(release)];
            await batchOf(sql, [
                { sql: WINDOW_CLEAR, params: window },
                { sql: ENTRY_CLEAR, params: window },
                { sql: NET_CLEAR, params: window },
            ]);
        },

        async has(lid: string, release: number, seat: string): Promise<boolean> {
            const rows = await sql.all(ENTRY_HAS, [text(lid), whole(release), text(seat)]);
            if (rows.length > 1) throw new Error('A seat is in a window twice');
            return rows.length === 1;
        },
    };
}

// ---------------------------------------------------------------------------------------------------------------
// The line
// ---------------------------------------------------------------------------------------------------------------

// A line is kept in the table of those who wait in a window, as a window of the moment nought: no draw has that
// moment, since a rule's times are all this century's. A seat's rank is the second it joined, as text of one length,
// and then its network's name: the order of the ranks is the order of the seconds, and within a second one nobody
// chooses. A rank of a second is never before that second's own text, and always before the next one's. The window's own row is there, closed and holding none,
// so that what removes old windows, or all that hangs on a link, removes the line as well; no seat of it is counted.

/** A second as text whose order is the order of the seconds: where the ranks of that second begin. */
const secondOf = (n: number): string => String(Math.max(0, whole(n))).padStart(16, '0');

// The record and the line in one statement, the record's row first: its rank is empty, which no seat's is.
const LINE_GET = `SELECT version, data, '' AS rank, '' AS seat, '' AS net FROM links WHERE lid = ?1
UNION ALL
SELECT * FROM (SELECT 0, '', rank, seat, net FROM entries WHERE lid = ?1 AND release = 0 AND rank >= ?2 ORDER BY rank, seat LIMIT ?3)
 ORDER BY rank, seat`;
// A seat joins only under a link that has a record. One that is in already joins anew only once its second is past (?5).
const LINE_JOIN = `INSERT INTO entries (lid, release, seat, net, rank, num)
SELECT ?1, 0, ?2, ?3, ?4, 0 WHERE EXISTS (SELECT 1 FROM links WHERE lid = ?1)
    ON CONFLICT (lid, release, seat) DO UPDATE SET net = excluded.net, rank = excluded.rank WHERE entries.rank < ?5`;
const LINE_WINDOW = `INSERT INTO windows (lid, release, n, closed)
SELECT ?1, 0, 0, 1 WHERE EXISTS (SELECT 1 FROM links WHERE lid = ?1)
    ON CONFLICT (lid, release) DO NOTHING`;
// Seats leave (?3 and on) only when the write that follows will find the record at its version (?2).
const lineLeave = (n: number): string =>
    `DELETE FROM entries WHERE lid = ?1 AND release = 0 AND seat IN (${Array.from({ length: n }, (_, i) => `?${i + 3}`).join(', ')}) AND ${LINK_THERE}`;
/** The most seats `lineLeave` takes, one value each: a statement is given a hundred values at the most. */
export const LEAVE_EACH_MOST = 97;
// More seats than that (the line of a big link): the list is one JSON value (?3).
const LINE_LEAVE_LIST = `DELETE FROM entries WHERE lid = ?1 AND release = 0 AND seat IN (SELECT value FROM json_each(?3)) AND ${LINK_THERE}`;
// The lighter line's one row: the record's version, and whether the seat stands in the line since ?3.
const LINE_PEEK = `SELECT version, EXISTS (SELECT 1 FROM entries WHERE lid = ?1 AND release = 0 AND seat = ?2 AND rank >= ?3) AS here FROM links WHERE lid = ?1`;

/** The rows of `LINE_GET`: the record, then those in the line. */
function recordAndLine(rows: SqlRows): RecordAndLine {
    const [first, ...rest] = rows;
    if (first === undefined || textOf(first, 'rank') !== '') return { record: null, line: [] };
    return { record: { version: numberOf(first, 'version'), data: textOf(first, 'data') }, line: rest.map((row): Entry => [textOf(row, 'seat'), textOf(row, 'net')]) };
}

/** The line of `../ports.ts` over SQL: a read is one statement, a join and a write that takes seats out are one batch each. */
export function sqlLine(sql: Sql): Line {
    return {
        async get(lid: string, since: number, most: number): Promise<RecordAndLine> {
            return recordAndLine(await sql.all(LINE_GET, [text(lid), secondOf(since), whole(most)]));
        },

        async join(lid: string, seat: string, net: string, at: number, since: number, most: number): Promise<RecordAndLine> {
            const out = await batchOf(sql, [
                { sql: LINE_JOIN, params: [text(lid), text(seat), text(net), secondOf(at) + net, secondOf(since)] },
                { sql: LINE_WINDOW, params: [lid] },
                { sql: LINE_GET, params: [lid, secondOf(since), whole(most)] },
            ]);
            return recordAndLine(out[2]!);
        },

        async put(lid: string, data: string, expectVersion: number, leave: readonly string[]): Promise<boolean> {
            const write: SqlStatement = { sql: LINK_PUT, params: [text(lid), text(data), whole(expectVersion)] };
            if (leave.length === 0) return (await sql.all(write.sql, write.params)).length === 1;
            const out = await batchOf(sql, [
                leave.length <= LEAVE_EACH_MOST
                    ? { sql: lineLeave(leave.length), params: [lid, expectVersion, ...leave.map(text)] }
                    : { sql: LINE_LEAVE_LIST, params: [lid, expectVersion, JSON.stringify(leave.map(text))] },
                write,
            ]);
            return out[1]!.length === 1;
        },

        async peek(lid: string, seat: string, since: number): Promise<{ readonly version: number; readonly here: boolean } | null> {
            const row = (await sql.all(LINE_PEEK, [text(lid), text(seat), secondOf(since)]))[0];
            return row === undefined ? null : { version: numberOf(row, 'version'), here: numberOf(row, 'here') === 1 };
        },
    };
}

// ---------------------------------------------------------------------------------------------------------------
// The timed sweep
// ---------------------------------------------------------------------------------------------------------------

export interface SqlSweepOptions {
    /** How long a record is kept after its insert: the guard's own KEEP_SEC, given by the platform's file. */
    readonly keepSec: number;
    /** The least time between two runs, in seconds (600 when left out). */
    readonly everySec?: number;
    /**
     * The least time between two runs while a link's time to be looked at has come, in seconds: a run that left
     * such links behind is followed sooner than by the interval. The interval itself when left out.
     */
    readonly soonSec?: number;
    /** The most rows one run removes from each of entries, network counts, windows and counts (500 when left out). */
    readonly most?: number;
    /** The most links one run removes for their age (20 when left out). */
    readonly mostLinks?: number;
    /** The most links one run names for the guard's `tidy` (5 when left out). */
    readonly due?: number;
    /** How long until a link that was named is named again, unless `sqlTidied` writes another time (3600 when left out). */
    readonly tidyAgainSec?: number;
}

/** What a sweep did: whether this call was the run of its interval, and the links whose `tidy` time has come. */
export interface Swept {
    readonly ran: boolean;
    readonly due: string[];
}

// One run per interval: the run that moves the mark forward is the one that sweeps (?1 now, ?2 the interval).
// While a link waits to be looked at, the shorter time (?3) is the interval.
const SWEEP_CLAIM = `UPDATE meta SET v = ?1
 WHERE k = 'swept'
   AND (v <= ?1 - ?2 OR (v <= ?1 - ?3 AND EXISTS (SELECT 1 FROM links WHERE tidy <= ?1)))
RETURNING v`;

// Windows whose moment is at least a day ago (?1): their seats, then their network counts, then the window's own
// row once nothing is left under it. Each statement removes ?2 rows at the most.
const SWEEP_ENTRIES = `DELETE FROM entries WHERE (lid, release, seat) IN (
    SELECT e.lid, e.release, e.seat FROM windows w CROSS JOIN entries e
     WHERE w.release <= ?1 AND e.lid = w.lid AND e.release = w.release LIMIT ?2)`;
const SWEEP_NETS = `DELETE FROM nets WHERE (lid, release, net) IN (
    SELECT x.lid, x.release, x.net FROM windows w CROSS JOIN nets x
     WHERE w.release <= ?1 AND x.lid = w.lid AND x.release = w.release LIMIT ?2)`;
const SWEEP_WINDOWS = `DELETE FROM windows WHERE (lid, release) IN (
    SELECT w.lid, w.release FROM windows w
     WHERE w.release <= ?1
       AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.lid = w.lid AND e.release = w.release)
       AND NOT EXISTS (SELECT 1 FROM nets x WHERE x.lid = w.lid AND x.release = w.release) LIMIT ?2)`;
// Counts whose end has come (?1 now).
const SWEEP_MARKS = 'DELETE FROM marks WHERE key IN (SELECT key FROM marks WHERE ends <= ?1 LIMIT ?2)';
// Links made at least the keeping time ago (?1 = now less that time), the oldest ?2 of them, in one fixed order:
// every statement below names the same links. The counts first (those still live among them are counted as ended
// as well, and the big ones among those leave the count of big links), then what hangs on them, then the records.
const OLD_LINKS = 'SELECT lid FROM links WHERE made <= ?1 ORDER BY made, lid LIMIT ?2';
const SWEEP_LINKS_ENDED = `UPDATE meta SET v = v + (SELECT count(*) FROM links WHERE live > 0 AND lid IN (${OLD_LINKS})) WHERE k = 'ended'`;
const SWEEP_LINKS_BIG = `UPDATE meta SET v = v - (SELECT count(*) FROM links WHERE live = 2 AND lid IN (${OLD_LINKS})) WHERE k = 'big'`;
const SWEEP_LINKS_COUNT = `UPDATE meta SET v = v + (SELECT count(*) FROM (${OLD_LINKS})) WHERE k = 'gone'`;
const SWEEP_LINKS_ENTRIES = `DELETE FROM entries WHERE lid IN (${OLD_LINKS})`;
const SWEEP_LINKS_NETS = `DELETE FROM nets WHERE lid IN (${OLD_LINKS})`;
const SWEEP_LINKS_WINDOWS = `DELETE FROM windows WHERE lid IN (${OLD_LINKS})`;
const SWEEP_LINKS_FUNDS = `DELETE FROM funds WHERE lid IN (${OLD_LINKS})`;
// Payments bound to a name that holds no record any more, one slice of the payments per run: those whose txid begins
// with the two hex digits of the slice. The slice is the `meta` row 'funds', 0 to 255 (0 where the row is missing).
// The removal and the step to the next slice read the same rows, from the one text below: were they ever to read
// different ones, the step would wait for ever. A slice is read by its range of the key, never all of `funds`.
const FUNDS_AT = "coalesce((SELECT v FROM meta WHERE k = 'funds'), 0)";
const HEX = "'0123456789abcdef'";
const FUNDS_FROM = `substr(${HEX}, ${FUNDS_AT} / 16 + 1, 1) || substr(${HEX}, ${FUNDS_AT} % 16 + 1, 1)`;
const FUNDS_LEFT = `SELECT f.txid FROM funds f
     WHERE f.txid >= ${FUNDS_FROM} AND f.txid < ${FUNDS_FROM} || 'g'
       AND NOT EXISTS (SELECT 1 FROM links l WHERE l.lid = f.lid)`;
// ?1 at the most.
const SWEEP_FUNDS = `DELETE FROM funds WHERE txid IN (${FUNDS_LEFT} LIMIT ?1)`;
// The next slice, only once this one holds none of those payments: a slice with more than one run removes is
// finished first. After 255 comes 0. The row is made here where it is missing, as the step from 0 to 1.
const SWEEP_FUNDS_NEXT = `INSERT INTO meta (k, v)
SELECT 'funds', 1 WHERE NOT EXISTS (${FUNDS_LEFT})
    ON CONFLICT (k) DO UPDATE SET v = (v + 1) % 256`;
const SWEEP_LINKS = `DELETE FROM links WHERE lid IN (${OLD_LINKS})`;
// The links whose time to be looked at has come (?1 now), the longest waiting first, ?3 at the most. Each is
// given a later time (?2) as it is named, so that the next run names others even when no answer is written back.
const SWEEP_DUE = `UPDATE links SET tidy = ?2
 WHERE lid IN (SELECT lid FROM links WHERE tidy <= ?1 ORDER BY tidy, lid LIMIT ?3)
RETURNING lid`;

/**
 * The adapter's timed run, called now and then by the platform's file after an answer was sent; nothing the
 * guard decides waits for it, since every statement above judges by the dates itself. At most one call per
 * interval sweeps (two calls to the database); every other call ends after one small statement. The interval
 * is `everySec`, and `soonSec` while a link's time to be looked at has come: never less than that between two
 * runs, however many ask.
 *
 * A run removes, each bounded: the seats and the closed marks of windows a day past their moment, and with them
 * those who stand in a line; counts whose
 * end has come; payments bound to a name that holds no record, from one slice of the payments (all 256 slices are
 * read in turn, a slice until it holds none); records `keepSec` after their insert, with all that hangs on them.
 * Nothing is removed sooner
 * than `../ports.ts` allows. It then names the links whose `tidy` time has come: the platform's file calls the
 * guard's `tidy` for each and gives the answer to `sqlTidied`.
 */
export async function sqlSweep(sql: Sql, now: number, options: SqlSweepOptions): Promise<Swept> {
    const at = whole(now);
    const keep = whole(options.keepSec);
    const most = whole(options.most ?? 500);
    const mostLinks = whole(options.mostLinks ?? 20);
    const every = whole(options.everySec ?? 600);
    const claimed = await sql.all(SWEEP_CLAIM, [at, every, Math.min(every, whole(options.soonSec ?? every))]);
    if (claimed.length !== 1) return { ran: false, due: [] };
    const day = [at - WINDOW_KEEP_SEC, most];
    const old = [at - keep, mostLinks];
    const out = await batchOf(sql, [
        { sql: SWEEP_ENTRIES, params: day },
        { sql: SWEEP_NETS, params: day },
        { sql: SWEEP_WINDOWS, params: day },
        { sql: SWEEP_MARKS, params: [at, most] },
        { sql: SWEEP_FUNDS, params: [most] },
        { sql: SWEEP_FUNDS_NEXT, params: [] },
        { sql: SWEEP_LINKS_ENDED, params: old },
        { sql: SWEEP_LINKS_BIG, params: old },
        { sql: SWEEP_LINKS_COUNT, params: old },
        { sql: SWEEP_LINKS_ENTRIES, params: old },
        { sql: SWEEP_LINKS_NETS, params: old },
        { sql: SWEEP_LINKS_WINDOWS, params: old },
        { sql: SWEEP_LINKS_FUNDS, params: old },
        { sql: SWEEP_LINKS, params: old },
        { sql: SWEEP_DUE, params: [at, at + whole(options.tidyAgainSec ?? 3600), whole(options.due ?? 5)] },
    ]);
    return { ran: true, due: out[out.length - 1]!.map(row => textOf(row, 'lid')) };
}

/**
 * Writes back what the guard's `tidy` said of a link the sweep named: the time to name it again. For a link the
 * guard says is gone there is nothing to write, and for one deleted meanwhile the statement finds no row.
 */
export async function sqlTidied(sql: Sql, lid: string, next: number | 'gone'): Promise<void> {
    if (next === 'gone') return;
    await sql.all('UPDATE links SET tidy = ?2 WHERE lid = ?1 RETURNING lid', [text(lid), whole(next)]);
}
