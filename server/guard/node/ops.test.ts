// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import schema from '../host/schema.sql?raw';
import { HOLD_SEC, type Rule } from '../../../src/core/guard/rule';
import { makeGuard, type Answer, type Guard } from '../guard';
import { FakeChain, RULE, T0, link, seat, type TestLink } from '../testkit';
import { netOf } from '../host/net';
import { dbSql } from '../host/serve';
import { sqlEntries, sqlMarks, sqlStore } from '../host/sql';
import { openDb, type FileDb } from './db';
import { FILE_MOST, STATEMENT_MOST, clearsOf, dumpInto, keepsNet, opsMain, readOnly, soonOf } from './ops';

/*
 * The operator's commands, on records the guard itself made in a database file: what is set for a time to come, the
 * clears that are late, whether a network is kept under the salt, and a dump that makes the same rows elsewhere.
 */

const dirs: string[] = [];
const dirOf = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-ops-'));
    dirs.push(dir);
    return dir;
};
const closing: { close(): void }[] = [];

afterEach(() => {
    vi.restoreAllMocks();
    for (const c of closing.splice(0))
        try {
            c.close();
        } catch {
            /* closed already */
        }
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const SALT = new Uint8Array(32).fill(3);
const SALT_TEXT = Buffer.from(SALT).toString('base64');

interface Box {
    readonly file: string;
    readonly db: FileDb;
    readonly guard: Guard;
    readonly chain: FakeChain;
    readonly clock: { t: number; now(): number };
    /** A new link of `n` gifts under `rule`, taken by the guard and shown paid. */
    make(n: number, rule?: Rule): Promise<TestLink>;
    /** One ask of a seat from an address. */
    ask(l: TestLink, seatNo: number, address: string, more?: Record<string, unknown>): Promise<Answer>;
}

/** The guard over a database file of its own. */
function box(): Box {
    const file = join(dirOf(), 'guard.db');
    const db = openDb(file);
    closing.push(db);
    const sql = dbSql(db);
    const clock = { t: T0, now: () => clock.t };
    const chain = new FakeChain();
    const guard = makeGuard({
        store: sqlStore(sql, { clock }),
        marks: sqlMarks(sql, clock),
        entries: sqlEntries(sql),
        chain,
        clock,
        random: { bytes: n => crypto.getRandomValues(new Uint8Array(n)) },
        salt: SALT,
        unpaidNew: true,
    });
    return {
        file,
        db,
        guard,
        chain,
        clock,
        async make(n, rule = RULE) {
            const l = await link(n, rule);
            const said = await guard.handle('new', l.body, netOf('192.0.2.1')!);
            if (!('ok' in said)) throw new Error(`new was answered ${JSON.stringify(said)}`);
            chain.fund(l.pkh);
            return l;
        },
        ask: (l, seatNo, address, more = {}) => guard.handle('ask', { lid: l.lid, kProof: l.kProof, seat: seat(seatNo), ...more }, netOf(address)!),
    };
}

/** What a command writes to the output and to the error stream, and the code it ends with. */
async function command(env: Record<string, string | undefined>, args: string[], input = ''): Promise<{ code: number; out: string; err: string }> {
    let out = '';
    let err = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => ((out += String(chunk)), true));
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => ((err += String(chunk)), true));
    const code = await opsMain(env, args, Readable.from(input.length > 0 ? [Buffer.from(input)] : []));
    vi.restoreAllMocks();
    return { code, out, err };
}

describe('soon', () => {
    // A night's time to keep free, two hours from F0, two days after the links were made.
    const F0 = T0 + 2 * 86400;
    const F1 = F0 + 7200;

    it('counts the set times and the rounds that reach into the time, and nothing else', async () => {
        const b = box();
        const at = (t: number, more: Partial<Rule> = {}): Rule => ({ ...RULE, when: { kind: 'at', t }, windowSec: 30, ...more });
        const drip = (t: number, k: number, everySec: number, more: Partial<Rule> = {}): Rule => ({ ...RULE, when: { kind: 'drip', t, k, everySec }, ...more });
        // In the way: a set time inside; one before it whose hour-long hold reaches into it; a round with a minute's hold
        // that starts at F0; the first round of a big link inside.
        await b.make(3, at(F0 + 3600));
        await b.make(3, at(F0 - 3000, { holdSec: 3600 }));
        await b.make(20, drip(F0 - 600, 1, 600, { holdSec: 60 }));
        await b.make(150, drip(F0 + 1200, 10, 600));
        // Not in the way: a set time whose hold ends before F0, one after F1, a daily round at 20:00 the evening before
        // (the next is the evening after), rounds all over, a link for now, and an ended link with a set time inside.
        await b.make(3, at(F0 - 3600));
        await b.make(3, at(F1 + 60));
        await b.make(5, drip(F0 - 7 * 3600 - 86400, 1, 86400));
        await b.make(3, drip(T0 + 3600, 1, 60));
        await b.make(3);
        const ended = await b.make(3, at(F0 + 600));
        expect(await b.guard.handle('drop', { lid: ended.lid, giverProof: ended.giverProof }, netOf('192.0.2.1')!)).toEqual({ ok: true });

        const db = readOnly(b.file);
        closing.push(db);
        expect(soonOf(db, F0, F1)).toEqual({ at: 2, rounds: 2 });
        // A time no link names.
        expect(soonOf(db, T0 + 50 * 86400, T0 + 50 * 86400 + 7200)).toEqual({ at: 0, rounds: 0 });
        expect(await command({ GUARD_DB: b.file }, ['soon', String(F0), String(F1)])).toEqual({ code: 0, out: '2 2\n', err: '' });
        for (const args of [['soon', String(F1), String(F0)], ['soon', 'x', '1'], ['soon', '1'], ['soon', '-1', '2']]) expect((await command({ GUARD_DB: b.file }, args)).code, args.join(' ')).toBe(2);
    });
});

describe('clears', () => {
    it('counts the links that take names ahead whose names are not cleared a quarter of an hour after their time', async () => {
        const b = box();
        const T = T0 + 86400;
        const l = await b.make(2, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, perNet: 3, early: 3600 });
        await b.make(2, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, perNet: 3 });
        b.clock.t = T - 3600 + 60;
        expect(await b.ask(l, 1, '198.51.100.1', { checkin: true })).toEqual({ wait: T + 30, draw: true });
        const due = T + 30 + 2 * HOLD_SEC;
        const db = readOnly(b.file);
        closing.push(db);
        expect(clearsOf(db, due + 900 - 1)).toBe(0);
        expect(clearsOf(db, due + 900)).toBe(1);
        b.clock.t = due;
        await b.guard.tidy(l.lid);
        expect(clearsOf(db, due + 900)).toBe(0);
        const said = await command({ GUARD_DB: b.file }, ['clears']);
        expect(said).toEqual({ code: 0, out: '0\n', err: '' });
    });
});

describe('salt-check', () => {
    it('says yes for a network a live link handed a gift to or holds a seat of, and no for another network, another salt or an ended link', async () => {
        const b = box();
        const now = await b.make(3);
        expect('gift' in (await b.ask(now, 1, '198.51.100.7'))).toBe(true);
        const T = T0 + 86400;
        const ahead = await b.make(2, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, perNet: 3, early: 3600 });
        b.clock.t = T - 3600 + 60;
        expect(await b.ask(ahead, 1, '2001:db8:1:2::5', { checkin: true })).toEqual({ wait: T + 30, draw: true });

        const db = readOnly(b.file);
        closing.push(db);
        expect(keepsNet(db, SALT, netOf('198.51.100.7')!)).toBe(true);
        // A seat taken ahead is kept among the window's seats, not yet in the record.
        expect(keepsNet(db, SALT, netOf('2001:db8:1:2:aaaa::1')!)).toBe(true);
        expect(keepsNet(db, SALT, netOf('198.51.100.8')!)).toBe(false);
        expect(keepsNet(db, new Uint8Array(32).fill(4), netOf('198.51.100.7')!)).toBe(false);

        const env = { GUARD_DB: b.file, GUARD_SALT: SALT_TEXT };
        expect(await command(env, ['salt-check'], '198.51.100.7\n')).toEqual({ code: 0, out: 'yes\n', err: 'Address: ' });
        expect(await command(env, ['salt-check'], '198.51.100.8')).toEqual({ code: 0, out: 'no\n', err: 'Address: ' });
        // The salt among the service's credentials is the one read, when it is there.
        const credentials = dirOf();
        writeFileSync(join(credentials, 'guard-salt'), `${Buffer.alloc(32, 4).toString('base64')}\n`);
        expect((await command({ ...env, CREDENTIALS_DIRECTORY: credentials }, ['salt-check'], '198.51.100.7\n')).out).toBe('no\n');
        writeFileSync(join(credentials, 'guard-salt'), `${SALT_TEXT}\n`);
        expect((await command({ ...env, GUARD_SALT: undefined, CREDENTIALS_DIRECTORY: credentials }, ['salt-check'], '198.51.100.7\n')).out).toBe('yes\n');
        // Nothing that is not an address, and no salt the guard could use, is taken.
        expect(await command(env, ['salt-check'], 'not an address\n')).toMatchObject({ code: 2, out: '' });
        expect(await command(env, ['salt-check'], '')).toMatchObject({ code: 2, out: '' });
        expect(await command({ GUARD_DB: b.file, GUARD_SALT: 'c2hvcnQ=' }, ['salt-check'], '198.51.100.7\n')).toMatchObject({ code: 1, out: '' });

        b.clock.t = T0 + 600;
        expect(await b.guard.handle('drop', { lid: now.lid, giverProof: now.giverProof }, netOf('192.0.2.1')!)).toEqual({ ok: true });
        expect(keepsNet(db, SALT, netOf('198.51.100.7')!)).toBe(false);
    });
});

describe('dump', () => {
    /** Every row of every table, in one order. */
    const tables = (sqlite: DatabaseSync): Record<string, string[]> => {
        const out: Record<string, string[]> = {};
        for (const { name } of sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
            out[name] = sqlite
                .prepare(`SELECT * FROM ${name}`)
                .all()
                .map(r => JSON.stringify({ ...r }))
                .sort();
        return out;
    };

    it('makes every row of every table again in a database that has the tables, a long record in pieces, in small files', async () => {
        const b = box();
        const paid = await b.make(3);
        expect('gift' in (await b.ask(paid, 1, '198.51.100.7'))).toBe(true);
        const T = T0 + 86400;
        const ahead = await b.make(2, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, perNet: 3, early: 3600 });
        const big = await b.make(1000);
        b.clock.t = T - 3600 + 60;
        expect(await b.ask(ahead, 1, '198.51.100.9', { checkin: true })).toEqual({ wait: T + 30, draw: true });
        // A record of about 220 kB whose text has characters outside the first plane, quotes, and a long run of each,
        // so that a piece ends where a character of two halves would be cut by any count but of characters.
        const odd = `{"x":"a${'\u{1F381}'.repeat(40_000)}''${"'".repeat(20_000)}${'é'.repeat(15_000)}\u{10FFFF}"}`;
        const writer = new DatabaseSync(b.file);
        closing.push(writer);
        // Five of them, so that the dump takes more than one file.
        for (const c of 'opqrs') writer.prepare('INSERT INTO links (lid, version, data, made, tidy, num, live) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)').run(c.repeat(22), 1700000000000, odd, T0, T0, 999);
        expect(Buffer.byteLength(odd)).toBeGreaterThan(200_000);
        const bigData = String((writer.prepare('SELECT data FROM links WHERE lid = ?1').get(big.lid) as { data: string }).data);
        expect(bigData.length).toBeGreaterThan(STATEMENT_MOST);

        const db = readOnly(b.file);
        closing.push(db);
        const dir = join(dirOf(), 'out');
        const made = dumpInto(db, dir);
        const files = readdirSync(dir).sort();
        expect(files.length).toBe(made.files);
        expect(files.length).toBeGreaterThan(1);
        for (const name of files) {
            expect(name).toMatch(/^\d{4}\.sql$/);
            expect(statSync(join(dir, name)).size).toBeLessThanOrEqual(FILE_MOST);
            const text = readFileSync(join(dir, name), 'utf8');
            expect(text).not.toMatch(/^(BEGIN|COMMIT|PRAGMA|ROLLBACK|END)\b/im);
            for (const line of text.split('\n').filter(l => l.length > 0)) expect(Buffer.byteLength(line)).toBeLessThan(STATEMENT_MOST);
        }

        // Into a new database with the tables made, as another host makes them, file after file.
        const target = new DatabaseSync(':memory:');
        closing.push(target);
        target.exec(schema);
        for (const name of files) target.exec(readFileSync(join(dir, name), 'utf8'));
        expect(tables(target)).toEqual(tables(db));
        expect(String((target.prepare('SELECT data FROM links WHERE lid = ?1').get('o'.repeat(22)) as { data: string }).data)).toBe(odd);
        expect(tables(db).entries!.length).toBeGreaterThan(0);
        expect(tables(db).funds).toBeDefined();
    });

    it('writes into an empty directory only, and nothing of a record to the output', async () => {
        const b = box();
        await b.make(3);
        const dir = dirOf();
        writeFileSync(join(dir, 'there'), '');
        expect(await command({ GUARD_DB: b.file }, ['dump', dir])).toMatchObject({ code: 1, out: '' });
        const empty = join(dirOf(), 'new');
        const said = await command({ GUARD_DB: b.file }, ['dump', empty]);
        expect(said.code).toBe(0);
        expect(said.out).toBe('');
        expect(readdirSync(empty)).toEqual(['0001.sql']);
    });
});

describe('the commands', () => {
    it('open the database for reading only', () => {
        const b = box();
        const db = readOnly(b.file);
        closing.push(db);
        expect(() => db.exec("UPDATE meta SET v = 9 WHERE k = 'made'")).toThrow();
        expect(() => db.exec('CREATE TABLE x (a INTEGER)')).toThrow();
    });

    it('are told how they are used when they are not known, and say so without a database', async () => {
        for (const [env, args] of [
            [{}, ['clears']],
            [{ GUARD_DB: '/nowhere' }, ['nothing']],
            [{ GUARD_DB: '/nowhere' }, []],
            [{ GUARD_DB: '/nowhere' }, ['clears', 'more']],
            [{ GUARD_DB: '/nowhere' }, ['dump']],
        ] as const)
            expect((await command(env, [...args])).code, args.join(' ')).toBe(2);
        expect(await command({ GUARD_DB: join(dirOf(), 'none.db') }, ['clears'])).toMatchObject({ code: 1, out: '' });
    });
});
