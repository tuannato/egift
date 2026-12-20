/*
 * `ops <command>`: what the operator reads of the guard's database, on the database itself and never through the
 * guard. The database is opened for reading only; no command writes to it, and no command prints a record.
 *
 *  - `soon <from> <to>`: how many links have something set for the time from `from` to `to` (whole seconds since
 *    1970): links with a set time whose window, or the hold after it, reaches into that time; and links given out in
 *    rounds whose first round still running at `from`, or a later one, starts by `to`. Two numbers; both 0 when
 *    nothing is set for that time.
 *  - `clears`: how many links that take names ahead of their set time are past the time their names should have
 *    been cleared by, and a quarter of an hour more, and are not cleared yet. One number; 0 when none is late.
 *  - `salt-check`: reads one address (never from the command line) and says `yes` when a live link keeps that
 *    address's network under the guard's salt, `no` otherwise. The salt is read as the guard reads it.
 *  - `dump <dir>`: SQL text that puts every row of every table into another database that has the same tables
 *    already, as files of at most FILE_MOST bytes, every statement under STATEMENT_MOST bytes, in `dir`, which must
 *    be empty. The files are read in the order of their names.
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { linkTag } from '../guard';
import { netOf } from '../host/net';
import { settingsOf } from '../host/serve';
import { saltOf, type Environment } from './env';

/** Opens the database for reading only. */
export function readOnly(file: string): DatabaseSync {
    const db = new DatabaseSync(file, { readOnly: true });
    db.exec('PRAGMA query_only = 1');
    return db;
}

/* ---- soon ---- */

/**
 * The two counts of `soon`, for the time from ?1 to ?2. `j` is the first round still running at ?1: a round runs
 * from its start for its window and the hold after it. A link with a set time, or one given out in rounds, that
 * names no such time is counted by neither. A number given to a statement here reaches SQLite as a real number: the
 * two times are made whole first, so that `j` is a whole round, as it is when the times are written in the text.
 */
const SOON = `WITH r AS (SELECT CAST(?1 AS INTEGER) AS f0, CAST(?2 AS INTEGER) AS f1,
        json_extract(data, '$.rule.when.kind') AS kind,
        json_extract(data, '$.rule.when.t') AS t,
        json_extract(data, '$.rule.windowSec') + coalesce(json_extract(data, '$.rule.holdSec'), 900) AS wh,
        json_extract(data, '$.rule.when.everySec') AS ev,
        (json_array_length(data, '$.sealed') + json_extract(data, '$.rule.when.k') - 1)
          / json_extract(data, '$.rule.when.k') AS n
      FROM links WHERE live > 0),
d AS (SELECT *, max(0, (f0 - wh - t + ev - 1) / ev) AS j FROM r)
SELECT coalesce(sum(kind = 'at' AND t <= f1 AND t + wh >= f0), 0) AS at_in_the_way,
       coalesce(sum(kind = 'drip' AND j < n AND t + j * ev <= f1), 0) AS rounds_in_the_way
FROM d`;

/** The two counts of `soon`. */
export function soonOf(db: DatabaseSync, from: number, to: number): { readonly at: number; readonly rounds: number } {
    const row = db.prepare(SOON).get(from, to) as { at_in_the_way: number; rounds_in_the_way: number };
    return { at: Number(row.at_in_the_way), rounds: Number(row.rounds_in_the_way) };
}

/* ---- clears ---- */

/** The count of `clears`, at ?1 now. The time is only compared here, so it counts the same bound as a real number. */
const CLEARS = `SELECT count(*) AS clears_late FROM links
WHERE live > 0 AND json_extract(data, '$.rule.early') IS NOT NULL AND json_extract(data, '$.cl') IS NULL
  AND json_extract(data, '$.rule.when.t') + json_extract(data, '$.rule.windowSec')
      + 2 * coalesce(json_extract(data, '$.rule.holdSec'), 900) <= ?1 - 900`;

/** The count of `clears` at `now`. */
export function clearsOf(db: DatabaseSync, now: number): number {
    return Number((db.prepare(CLEARS).get(now) as { clears_late: number }).clears_late);
}

/* ---- salt-check ---- */

/** The names a record keeps networks by: those it has handed gifts to, and those a draw promised gifts to. */
function tagsIn(data: string): Set<string> {
    const tags = new Set<string>();
    let rec: unknown;
    try {
        rec = JSON.parse(data);
    } catch {
        return tags;
    }
    if (rec === null || typeof rec !== 'object') return tags;
    const { nets, wins } = rec as { nets?: unknown; wins?: unknown };
    if (Array.isArray(nets)) for (const n of nets) if (typeof n === 'string') tags.add(n);
    if (Array.isArray(wins))
        for (const w of wins) {
            const slots = (w as { s?: unknown } | null)?.s;
            if (Array.isArray(slots)) for (const s of slots) if (Array.isArray(s) && typeof s[1] === 'string') tags.add(s[1]);
        }
    return tags;
}

/**
 * Whether a live link keeps the network `net` under `salt`: in its record, among its windows' seats, or among their
 * counts by network. Each link names a network by its own name for it (`linkTag`), so each is asked by that name.
 */
export function keepsNet(db: DatabaseSync, salt: Uint8Array, net: string): boolean {
    const inEntries = db.prepare('SELECT 1 FROM entries WHERE lid = ?1 AND net = ?2 LIMIT 1');
    const inNets = db.prepare('SELECT 1 FROM nets WHERE lid = ?1 AND net = ?2 LIMIT 1');
    for (const row of db.prepare('SELECT lid, data FROM links WHERE live > 0').iterate() as Iterable<{ lid: string; data: string }>) {
        let tag: string;
        try {
            tag = linkTag(salt, String(row.lid), net);
        } catch {
            continue;
        }
        if (tagsIn(String(row.data)).has(tag)) return true;
        if (inEntries.get(row.lid, tag) !== undefined || inNets.get(row.lid, tag) !== undefined) return true;
    }
    return false;
}

/** The most bytes of the one line read. */
const LINE_MOST = 200;

/** One line from the input, of LINE_MOST bytes at the most; null when the input ends before a line, or is longer. */
async function lineOf(input: AsyncIterable<Buffer | string>): Promise<string | null> {
    let text = '';
    for await (const chunk of input) {
        text += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        const at = text.indexOf('\n');
        if (at >= 0) return text.slice(0, at);
        if (text.length > LINE_MOST) return null;
    }
    return text.length > 0 && text.length <= LINE_MOST ? text : null;
}

/* ---- dump ---- */

/** The most bytes of one file of a dump. */
export const FILE_MOST = 1_000_000;
/** The most bytes of one statement of a dump. */
export const STATEMENT_MOST = 90_000;
/** The most bytes of one piece of a long text, as it is written in a statement: room is left for the rest of it. */
const PIECE_MOST = 80_000;

/** A whole number or text as SQL writes it. Nothing else is kept by the guard, and nothing else is written. */
function literal(value: unknown): string {
    if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
    if (typeof value === 'string') {
        if (value.includes('\0') || /\p{Surrogate}/u.test(value)) throw new Error('A text the dump cannot write');
        return `'${value.replaceAll("'", "''")}'`;
    }
    throw new Error('A value the dump cannot write');
}

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

/** A text in pieces, each at most `most` bytes once written in a statement, cut between two characters only. */
function piecesOf(text: string, most: number): string[] {
    const pieces: string[] = [];
    let piece = '';
    let size = 0;
    for (const char of text) {
        const n = char === "'" ? 2 : bytes(char);
        if (size + n > most && piece.length > 0) {
            pieces.push(piece);
            piece = '';
            size = 0;
        }
        piece += char;
        size += n;
    }
    pieces.push(piece);
    return pieces;
}

/** The tables of the database, in the order of their names. */
function tablesOf(db: DatabaseSync): string[] {
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[];
    return rows.map(r => String(r.name));
}

const quoteName = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/**
 * The statements that put every row of the database into another that has the same tables, one table after another.
 * A row of `meta` takes the place of the one the other database has by the same key. A text too long for one
 * statement is written by the row's insert with its first piece, and then added to piece by piece.
 */
export function* statementsOf(db: DatabaseSync): Generator<string> {
    for (const table of tablesOf(db)) {
        const columns = (db.prepare(`PRAGMA table_info(${quoteName(table)})`).all() as { name: string; pk: number }[]).map(c => ({ name: String(c.name), pk: Number(c.pk) }));
        const keys = columns.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk);
        const order = (keys.length > 0 ? keys : columns).map(c => quoteName(c.name)).join(', ');
        const names = columns.map(c => quoteName(c.name)).join(', ');
        const upsert = table === 'meta' && keys.length > 0 ? ` ON CONFLICT (${keys.map(c => quoteName(c.name)).join(', ')}) DO UPDATE SET ${columns.filter(c => c.pk === 0).map(c => `${quoteName(c.name)} = excluded.${quoteName(c.name)}`).join(', ')}` : '';
        for (const row of db.prepare(`SELECT ${names} FROM ${quoteName(table)} ORDER BY ${order}`).iterate() as Iterable<Record<string, unknown>>) {
            const values = columns.map(c => literal(row[c.name]));
            const whole = `INSERT INTO ${quoteName(table)} (${names}) VALUES (${values.join(', ')})${upsert};`;
            if (bytes(whole) < STATEMENT_MOST) {
                yield whole;
                continue;
            }
            // Only one text of a row is long (a link's record): it is written in pieces, and the row found by its keys.
            const long = columns.findIndex(c => typeof row[c.name] === 'string' && bytes(values[columns.indexOf(c)]!) >= PIECE_MOST);
            if (long < 0 || keys.length === 0 || keys.some(k => k.name === columns[long]!.name)) throw new Error('A row the dump cannot write');
            const pieces = piecesOf(String(row[columns[long]!.name]), PIECE_MOST);
            const first = values.slice();
            first[long] = literal(pieces[0]!);
            const head = `INSERT INTO ${quoteName(table)} (${names}) VALUES (${first.join(', ')})${upsert};`;
            if (bytes(head) >= STATEMENT_MOST) throw new Error('A row the dump cannot write');
            yield head;
            const where = keys.map(k => `${quoteName(k.name)} = ${literal(row[k.name])}`).join(' AND ');
            const column = quoteName(columns[long]!.name);
            for (const piece of pieces.slice(1)) yield `UPDATE ${quoteName(table)} SET ${column} = ${column} || ${literal(piece)} WHERE ${where};`;
        }
    }
}

/** Writes the dump into `dir`, which is made if it is not there and must be empty if it is. Says how many files. */
export function dumpInto(db: DatabaseSync, dir: string): { readonly files: number; readonly statements: number } {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (readdirSync(dir).length > 0) throw new Error('The directory is not empty');
    let files = 0;
    let statements = 0;
    let parts: string[] = [];
    let size = 0;
    const flush = (): void => {
        if (parts.length === 0) return;
        files++;
        writeFileSync(join(dir, `${String(files).padStart(4, '0')}.sql`), parts.join(''), { mode: 0o600, flag: 'wx' });
        parts = [];
        size = 0;
    };
    // One moment of the database for every table.
    db.exec('BEGIN');
    try {
        for (const statement of statementsOf(db)) {
            const line = `${statement}\n`;
            const n = bytes(line);
            if (size + n > FILE_MOST) flush();
            parts.push(line);
            size += n;
            statements++;
        }
    } finally {
        db.exec('COMMIT');
    }
    flush();
    return { files, statements };
}

/* ---- The commands ---- */

const USAGE = 'usage: GUARD_DB=<database> guard ops soon <from> <to> | clears | salt-check | dump <dir>\n';

/** A whole number of seconds as written in a command, or null. */
const secondsOf = (text: string | undefined): number | null => (typeof text === 'string' && /^[0-9]{1,12}$/.test(text) ? Number(text) : null);

/** One `ops` command. Says the code to exit with. */
export async function opsMain(source: Environment, args: readonly string[], input: AsyncIterable<Buffer | string> = process.stdin): Promise<number> {
    const file = source.GUARD_DB;
    const [command, ...rest] = args;
    if (typeof file !== 'string' || file.length === 0) {
        process.stderr.write(USAGE);
        return 2;
    }
    const known = (command === 'soon' && rest.length === 2) || (command === 'clears' && rest.length === 0) || (command === 'salt-check' && rest.length === 0) || (command === 'dump' && rest.length === 1);
    if (!known) {
        process.stderr.write(USAGE);
        return 2;
    }
    let salt: Uint8Array | null = null;
    let net: string | null = null;
    if (command === 'salt-check') {
        salt = settingsOf({ GUARD_MODE: 'on', GUARD_SALT: saltOf(source) })?.salt ?? null;
        if (salt === null) {
            process.stderr.write('guard ops: there is no salt the guard can use\n');
            return 1;
        }
        process.stderr.write('Address: ');
        const line = await lineOf(input);
        net = netOf(line?.trim() ?? null);
        if (net === null) {
            process.stderr.write('guard ops: not an address\n');
            return 2;
        }
    }
    let from = 0;
    let to = 0;
    if (command === 'soon') {
        const a = secondsOf(rest[0]);
        const b = secondsOf(rest[1]);
        if (a === null || b === null || b < a) {
            process.stderr.write(USAGE);
            return 2;
        }
        from = a;
        to = b;
    }
    let db: DatabaseSync;
    try {
        db = readOnly(file);
    } catch {
        process.stderr.write('guard ops: the database could not be opened\n');
        return 1;
    }
    try {
        if (command === 'soon') {
            const { at, rounds } = soonOf(db, from, to);
            process.stdout.write(`${at} ${rounds}\n`);
        } else if (command === 'clears') {
            process.stdout.write(`${clearsOf(db, Math.floor(Date.now() / 1000))}\n`);
        } else if (command === 'salt-check') {
            process.stdout.write(keepsNet(db, salt!, net!) ? 'yes\n' : 'no\n');
        } else {
            const { files, statements } = dumpInto(db, rest[0]!);
            process.stderr.write(`guard ops: ${statements} statements in ${files} files\n`);
        }
        return 0;
    } catch {
        process.stderr.write(`guard ops: ${command} failed\n`);
        return 1;
    } finally {
        db.close();
    }
}
