// @vitest-environment node
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { GIFTS_MAX } from '../../src/core/limits';
import { GUARD_GIFTS_MAX, type Rule } from '../../src/core/guard/rule';
import { BIG_PER_HOUR, KEEP_UNFUNDED_SEC, LINE_SERVE, LINE_SERVE_BIG, NEW_PER_HOUR, UNPAID_BIG_READ, makeGuard, type Answer, type Guard } from './guard';
import schema from './host/schema.sql?raw';
import { LEAVE_EACH_MOST, sqlLine, sqlStore, sqlSweep, type Sql, type SqlRows, type SqlValue } from './host/sql';
import { MemoryLine, type GuardDeps, type Timer } from './ports';
import { RULE, T0, ask, giftOf, link, record, seat, turns, txid, world, type TestLink, type World } from './testkit';
import { BODY_MAX, BODY_NEW_MAX, b64 } from './wire';

/*
 * Big links: guarded links of more than a hundred gifts, up to a thousand. Their caps, their rule, the order they
 * keep, how they are counted when made and while live, how a link never paid is read, and their lighter line. Links
 * of a hundred gifts or fewer keep every path they had.
 */

const BAD = { refused: 'bad' };
const BUSY = { refused: 'busy' };
const WIDE: Rule = { ...RULE, perNet: 1000 };
const AT: Rule = { ...WIDE, when: { kind: 'at', t: T0 + 600 } };

/** A timer whose short waits (between tries, between looks) take no time; the ends of calls stay as they are. */
const soon: Timer = {
    after(ms, fn) {
        const id = setTimeout(fn, ms <= 2000 ? 0 : ms);
        return () => clearTimeout(id);
    },
};

async function made(w: World, n: number, rule: Rule = WIDE, net = 'giver-net'): Promise<TestLink> {
    const l = await link(n, rule);
    expect(await w.guard.handle('new', l.body, net)).toEqual({ ok: true });
    return l;
}

/** A link the guard holds and was told the paying transaction of. */
async function told(w: World, n: number, rule: Rule = WIDE): Promise<TestLink> {
    const l = await made(w, n, rule);
    w.chain.pay(txid(1), l.pkh);
    expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver-net')).toEqual({ ok: true });
    return l;
}

describe('a big link is made', () => {
    it('of 101 to a thousand gifts, as any guarded link, and not of a thousand and one', async () => {
        expect(GUARD_GIFTS_MAX).toBe(1000);
        expect(GIFTS_MAX).toBe(100);
        const w = world();
        for (const [n, ok] of [[100, true], [101, true], [1000, true], [1001, false]] as const) {
            const l = await link(n);
            expect(await w.guard.handle('new', l.body, `n${n}`), String(n)).toEqual(ok ? { ok: true } : BAD);
            expect(w.store.rows.has(l.lid)).toBe(ok);
        }
    });

    it('with neither a board nor a window; a link of a hundred may have both', async () => {
        const w = world();
        const rules: Rule[] = [
            { ...AT, board: 'all' },
            { ...AT, board: 'given' },
            { ...AT, windowSec: 30 },
            { ...WIDE, when: { kind: 'drip', t: T0 + 600, k: 100, everySec: 600 }, windowSec: 60 },
        ];
        for (const rule of rules) {
            const l = await link(101, rule);
            expect(await w.guard.handle('new', l.body, 'n1'), JSON.stringify(rule)).toEqual(BAD);
            expect(w.store.rows.has(l.lid)).toBe(false);
            const small = await link(100, rule);
            expect(await w.guard.handle('new', small.body, 'n2'), JSON.stringify(rule)).toEqual({ ok: true });
        }
        // Rounds, a password, a hold and the choices about rounds are a big link's as any link's.
        await made(w, 300, { ...WIDE, when: { kind: 'drip', t: T0 + 600, k: 100, everySec: 600 }, password: true, holdSec: 60, each: 'round', after: 'free' }, 'n3');
    });

    it('refuses a place twice, wherever the two stand', async () => {
        const w = world();
        const l = await link(1000);
        const gifts = [...l.body.gifts];
        gifts[999] = { ...gifts[999]!, pkh: gifts[3]!.pkh };
        expect(await w.guard.handle('new', { ...l.body, gifts }, 'n1')).toEqual(BAD);
        expect(w.store.rows.size).toBe(0);
    });

    it('from a body of up to 160,000 bytes; every other operation reads no more than before', async () => {
        const w = world();
        const l = await link(1000);
        const text = JSON.stringify(l.body);
        expect(text.length).toBeGreaterThan(BODY_MAX);
        expect(text.length).toBeLessThan(BODY_NEW_MAX);
        expect(await w.guard.handleText('new', text, 'n1')).toEqual({ ok: true });
        const other = await link(2);
        expect(await w.guard.handleText('new', `${JSON.stringify(other.body)}${' '.repeat(BODY_NEW_MAX)}`, 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('new', `${JSON.stringify(other.body)}${' '.repeat(BODY_NEW_MAX - JSON.stringify(other.body).length)}`, 'n1')).toEqual({ ok: true });
        expect(await w.guard.handleText('look', `{"lid":"${l.lid}"${' '.repeat(BODY_MAX)}}`, 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('look', `{"lid":"${l.lid}"}`, 'n1')).toMatchObject({ look: { count: 1000 } });
    });

    it('three an hour from one network, each counted among its new links too; other links and networks are not held up', async () => {
        const w = world();
        expect(BIG_PER_HOUR).toBe(3);
        for (let i = 0; i < BIG_PER_HOUR; i++) await made(w, 101, WIDE, 'n1');
        const fourth = await link(101);
        expect(await w.guard.handle('new', fourth.body, 'n1')).toEqual(BUSY);
        expect(w.store.rows.has(fourth.lid)).toBe(false);
        // A link of a hundred from the same network, and a big one from another.
        await made(w, 100, WIDE, 'n1');
        await made(w, 101, WIDE, 'n2');
        // An hour later, again.
        w.clock.t += 3600;
        expect(await w.guard.handle('new', fourth.body, 'n1')).toEqual({ ok: true });
        // The count of all new links holds for big ones as well.
        const w2 = world();
        for (let i = 0; i < NEW_PER_HOUR; i++) await made(w2, 2, WIDE, 'n1');
        expect(await w2.guard.handle('new', (await link(101)).body, 'n1')).toEqual(BUSY);
    });

    it('only while fewer big links are live than the store allows; an ended one frees its place', async () => {
        const w = world();
        w.store.bigMost = 2;
        const a = await made(w, 101, WIDE, 'n1');
        await made(w, 500, WIDE, 'n2');
        const third = await link(101);
        expect(await w.guard.handle('new', third.body, 'n3')).toEqual(BUSY);
        // Links of a hundred or fewer are not counted among them.
        await made(w, 100, WIDE, 'n3');
        expect(await w.guard.handle('drop', { lid: a.lid, giverProof: a.giverProof }, 'n1')).toEqual({ ok: true });
        expect(await w.guard.handle('new', third.body, 'n3')).toEqual({ ok: true });
        expect(w.store.liveBig()).toBe(2);
    });
});

describe('the order of a big link', () => {
    it('is kept in its record, every gift once, made by chance; a link of a hundred keeps its chance only', async () => {
        const w = world();
        const l = await made(w, 1000);
        const r = record(w, l);
        expect(r.o).toBeUndefined();
        expect([...r.ord].sort((x: number, y: number) => x - y)).toEqual(l.pkh.map((_, i) => i));
        expect(r.ord).not.toEqual(l.pkh.map((_, i) => i));
        const small = record(w, await made(w, 100));
        expect(small.ord).toBeUndefined();
        expect(typeof small.o).toBe('string');
        // Two links, two orders.
        expect(record(w, await made(w, 1000)).ord).not.toEqual(r.ord);
    });

    it('is the order its gifts are handed out in', async () => {
        const w = world();
        const l = await told(w, 150);
        const go = turns(w, l);
        for (let n = 0; n < 20; n++) expect(giftOf(await ask(w, l, n + 1, `net-${n}`))).toBe(go(n));
    });

    it('when damaged, nothing is handed out by the numbers instead: try again', async () => {
        for (const ord of [null, 'abc', [], (n: number[]) => n.slice(1), (n: number[]) => [...n.slice(1), n[1]], (n: number[]) => [...n.slice(0, -1), 1000], (n: number[]) => [...n.slice(0, -1), 0.5]]) {
            const w = world();
            const l = await told(w, 101);
            const row = w.store.rows.get(l.lid)!;
            const rec = JSON.parse(row.data);
            rec.ord = typeof ord === 'function' ? ord(rec.ord) : ord;
            w.store.rows.set(l.lid, { version: row.version, data: JSON.stringify(rec) });
            expect(await ask(w, l, 1, 'a'), JSON.stringify(rec.ord).slice(0, 40)).toEqual(BUSY);
            expect(record(w, l).seats).toEqual([]);
        }
    });
});

describe('the number of a gift a seat speaks of', () => {
    it('past a hundred is bad at once at a link of a hundred or fewer, before a password is tried; a big link reads it', async () => {
        const w = world();
        const small = await told(w, 10, { ...WIDE, password: true });
        const bumps = w.marks.bumps;
        for (const i of [100, 150, 999]) {
            expect(await ask(w, small, 1, 'a', { lost: i, pwProof: 'A'.repeat(43) }), String(i)).toEqual(BAD);
            expect(await ask(w, small, 1, 'a', { more: i }), String(i)).toEqual(BAD);
        }
        expect(w.marks.bumps).toBe(bumps);
        expect(await ask(w, small, 1, 'a', { lost: 1000 })).toEqual(BAD);
        expect(await ask(w, small, 1, 'a', { lost: 9 })).toEqual({ lost: 'unheld' });
        const w2 = world();
        const big = await told(w2, 200);
        expect(await ask(w2, big, 1, 'a', { lost: 150 })).toEqual({ lost: 'unheld' });
        expect(await ask(w2, big, 1, 'a', { lost: 1000 })).toEqual(BAD);
    });
});

describe('a big link nobody paid for', () => {
    it('is forgotten once its first ten gifts are read as not there, and no gift past the tenth is read', async () => {
        expect(UNPAID_BIG_READ).toBe(10);
        const w = world();
        const l = await made(w, 1000);
        const read = new Set<number>();
        const at = w.chain.at.bind(w.chain);
        w.chain.at = (pkh: Uint8Array) => {
            read.add(l.pkh.findIndex(p => p === b64(pkh)));
            return at(pkh);
        };
        w.clock.t = T0 + KEEP_UNFUNDED_SEC;
        expect(await ask(w, l, 1, 'a')).toEqual({ refused: 'unfunded' });
        expect(record(w, l).e).toBe(5);
        // What is left keeps the name taken until the link would have ended.
        expect(await w.guard.tidy(l.lid)).toBe(T0 + 400 * 86400);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
        expect([...read].sort((x, y) => x - y)).toEqual(Array.from({ length: UNPAID_BIG_READ }, (_, i) => i));
    });

    it('is kept when one of its first ten is there', async () => {
        const w = world();
        const l = await made(w, 200);
        w.chain.fund([l.pkh[9]!]);
        w.clock.t = T0 + KEEP_UNFUNDED_SEC;
        await w.guard.tidy(l.lid);
        await w.guard.tidy(l.lid);
        expect(record(w, l).f).toBe(T0 + KEEP_UNFUNDED_SEC);
        expect(record(w, l).dead).toBeUndefined();
    });
});

/** A world in memory with a line, and a guard for every request, as the host makes one. */
function lineWorld(more: Partial<GuardDeps> = {}): World & { line: MemoryLine; other: () => Guard } {
    const w = world();
    const line = new MemoryLine(w.store);
    let drawn = 0;
    const other = (): Guard => {
        const random = { bytes: (n: number) => new Uint8Array(n).map((_, i) => (++drawn * 37 + i) & 0xff) };
        return makeGuard({ store: w.store, marks: w.marks, entries: w.entries, line, chain: w.chain, clock: w.clock, random, salt: w.salt, timer: soon, unpaidNew: true, ...more });
    };
    return { ...w, line, other, guard: other() };
}

/** `people` ask at once, each through a guard of its own; those told to try again ask again together. */
async function crowd(w: ReturnType<typeof lineWorld>, l: TestLink, people: number): Promise<Map<number, number>> {
    w.store.lag = true;
    const got = new Map<number, number>();
    let waiting = Array.from({ length: people }, (_, i) => i + 1);
    for (let wave = 0; wave < 30 && waiting.length > 0; wave++) {
        const answers: Answer[] = await Promise.all(waiting.map(n => w.other().handle('ask', { lid: l.lid, kProof: l.kProof, seat: seat(n) }, `net-${n}`)));
        const again: number[] = [];
        answers.forEach((a, at) => {
            if ('gift' in a) got.set(waiting[at]!, a.gift.i);
            else {
                expect(a).toEqual(BUSY);
                again.push(waiting[at]!);
            }
        });
        waiting = again;
    }
    w.store.lag = false;
    expect(waiting).toEqual([]);
    return got;
}

describe('the lighter line', () => {
    it('serves a crowd at a big link: each a gift of their own, and who stands in the line looks before it reads', async () => {
        const w = lineWorld({ light: true });
        const l = await told(w, 300);
        const got = await crowd(w, l, 300);
        expect(new Set(got.values()).size).toBe(300);
        const r = record(w, l);
        for (const s of r.st) expect(s.h).toHaveLength(1);
        expect(w.line.peeks).toBeGreaterThan(0);
        expect(w.line.standing(l.lid)).toEqual([]);
    });

    it('is a big link\'s only: a link of a hundred keeps the line it had, and so does a big link with it off', async () => {
        for (const [n, light] of [[100, true], [101, false]] as const) {
            const w = lineWorld({ light });
            const l = await told(w, n);
            const got = await crowd(w, l, n);
            expect(new Set(got.values()).size).toBe(n);
            expect(w.line.peeks).toBe(0);
        }
    });

    it('one write hands out up to a hundred at a big link, and twenty-five at any other', async () => {
        expect([LINE_SERVE, LINE_SERVE_BIG]).toEqual([25, 100]);
        for (const [n, light, most] of [[1000, true, 100], [100, true, 25], [1000, false, 25]] as const) {
            const w = lineWorld({ light });
            const l = await told(w, n);
            for (let k = 0; k < 150; k++) await w.line.join(l.lid, seat(1000 + k), `stand-${k}`, w.clock.t, w.clock.t - 20, 1000);
            expect(giftOf(await ask({ ...w, guard: w.other() }, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
            expect(record(w, l).seats.length).toBe(1 + most);
            expect(w.line.standing(l.lid).length).toBe(150 - most);
        }
    });

    it('a request that would join after a lost write joins at once where enough stand there, only when told to', async () => {
        for (const early of [0, 5]) {
            const w = lineWorld({ light: true, ...(early > 0 ? { early } : {}) });
            const l = await told(w, 200);
            for (let k = 0; k < 10; k++) await w.line.join(l.lid, seat(1000 + k), `stand-${k}`, w.clock.t, w.clock.t - 20, 1000);
            const puts = w.store.puts;
            const a = await ask({ ...w, guard: w.other() }, l, 1, 'a');
            // Joined at once, it looked until somebody wrote or nobody did, then wrote itself: served either way.
            expect(giftOf(a)).toBeGreaterThanOrEqual(0);
            expect(w.store.puts - puts).toBe(1);
            expect(w.line.peeks > 0).toBe(early > 0);
        }
    });
});

/* ---- The same in SQL ---- */

function inSql(): { db: DatabaseSync; sql: Sql } {
    const db = new DatabaseSync(':memory:');
    db.exec(schema);
    const sql: Sql = {
        all: async (text, params) => db.prepare(text).all(...(params as SqlValue[])) as SqlRows,
        batch: async list => {
            db.exec('BEGIN');
            try {
                const out = list.map(x => db.prepare(x.sql).all(...(x.params as SqlValue[])) as SqlRows);
                db.exec('COMMIT');
                return out;
            } catch (e) {
                db.exec('ROLLBACK');
                throw e;
            }
        },
    };
    return { db, sql };
}
const one = (db: DatabaseSync, q: string): unknown => Object.values(db.prepare(q).get() as object)[0];

describe('the store in SQL keeps the count of live big links', () => {
    const clock = { now: () => T0 };

    it('up with each new big link, down with its end or removal, never for other links; past its most, none is made', async () => {
        const { db, sql } = inSql();
        const store = sqlStore(sql, { clock, mostBig: 2 });
        const big = (): number => Number(one(db, "SELECT v FROM meta WHERE k = 'big'"));
        expect(await store.put('a', 'x', null, true)).toBe(true);
        expect(await store.put('b', 'x', null)).toBe(true);
        expect(await store.put('c', 'x', null, true)).toBe(true);
        expect(big()).toBe(2);
        expect(one(db, "SELECT live FROM links WHERE lid = 'a'")).toBe(2);
        expect(one(db, "SELECT live FROM links WHERE lid = 'b'")).toBe(1);
        await expect(store.put('d', 'x', null, true)).rejects.toThrow();
        expect(await store.put('d', 'x', null)).toBe(true);
        // A name taken is false, as for any link, and counts nothing.
        expect(await store.put('a', 'y', null, true)).toBe(false);
        expect(big()).toBe(2);
        const v = async (lid: string): Promise<number> => (await store.get(lid))!.version;
        expect(await store.end('a', 'over', await v('a'))).toBe(true);
        expect(big()).toBe(1);
        // Ended once: a later end of what is left counts nothing.
        expect(await store.end('a', 'over again', await v('a'))).toBe(true);
        expect(big()).toBe(1);
        expect(await store.put('e', 'x', null, true)).toBe(true);
        expect(big()).toBe(2);
        expect(await store.delete('e', await v('e'))).toBe(true);
        expect(await store.delete('b', await v('b'))).toBe(true);
        expect(big()).toBe(1);
        expect(Number(one(db, "SELECT v FROM meta WHERE k = 'made'")) - Number(one(db, "SELECT v FROM meta WHERE k = 'ended'"))).toBe(2);
    });

    it('a database made before the count has it made with the first big link', async () => {
        const { db, sql } = inSql();
        db.exec("DELETE FROM meta WHERE k = 'big'");
        const store = sqlStore(sql, { clock });
        expect(await store.put('a', 'x', null)).toBe(true);
        expect(one(db, "SELECT count(*) FROM meta WHERE k = 'big'")).toBe(0);
        expect(await store.put('b', 'x', null, true)).toBe(true);
        expect(one(db, "SELECT v FROM meta WHERE k = 'big'")).toBe(1);
    });
});

describe('the sweep in SQL', () => {
    it('takes a big link out of the count when it removes it for its age, once, and leaves a younger one counted', async () => {
        const { db, sql } = inSql();
        const time = { t: T0 };
        const store = sqlStore(sql, { clock: { now: () => time.t } });
        const big = (): number => Number(one(db, "SELECT v FROM meta WHERE k = 'big'"));
        const meta = (k: string): number => Number(one(db, `SELECT v FROM meta WHERE k = '${k}'`));
        await store.put('a', 'x', null, true);
        await store.put('b', 'x', null, true);
        await store.put('d', 'x', null);
        expect(await store.end('b', 'over', (await store.get('b'))!.version)).toBe(true);
        time.t = T0 + 100;
        await store.put('c', 'x', null, true);
        expect(big()).toBe(2);
        const ended = meta('ended');
        expect((await sqlSweep(sql, T0 + 1000, { keepSec: 1000, due: 0 })).ran).toBe(true);
        expect(db.prepare('SELECT lid FROM links ORDER BY lid').all().map(r => (r as { lid: string }).lid)).toEqual(['c']);
        // 'a' and 'd' were live and are counted as ended now; 'b' was counted when it ended.
        expect([big(), meta('ended') - ended]).toEqual([1, 2]);
        expect(meta('made') - meta('ended')).toBe(1);
        // A sweep with nothing old enough changes nothing.
        expect((await sqlSweep(sql, T0 + 1000 + 600, { keepSec: 1600, due: 0 })).ran).toBe(true);
        expect(big()).toBe(1);
        // And the younger one in its turn.
        expect((await sqlSweep(sql, T0 + 2200, { keepSec: 1000, due: 0 })).ran).toBe(true);
        expect([big(), meta('made') - meta('ended')]).toEqual([0, 0]);
    });
});

describe('the line in SQL', () => {
    it('takes out of the line up to 97 seats with a value each, as ever, and more in one value', async () => {
        expect(LEAVE_EACH_MOST).toBe(97);
        for (const [n, list] of [[2, false], [25, false], [97, false], [98, true], [100, true], [120, true]] as const) {
            const { db, sql: inner } = inSql();
            const said: string[] = [];
            const sql: Sql = { all: (text, params) => (said.push(text), inner.all(text, params)), batch: list => (said.push(...list.map(x => x.sql)), inner.batch(list)) };
            const store = sqlStore(sql, { clock: { now: () => T0 } });
            const line = sqlLine(sql);
            await store.put('l', 'x', null, true);
            for (let k = 0; k < 150; k++) await line.join('l', seat(k), `n${k}`, T0, T0 - 20, 1000);
            expect(one(db, 'SELECT count(*) FROM entries')).toBe(150);
            said.length = 0;
            // Who is not in the line is passed over.
            const leave = [...Array.from({ length: n - 1 }, (_, k) => seat(k)), seat(999)];
            expect(await line.put('l', 'y', (await store.get('l'))!.version, leave)).toBe(true);
            expect(one(db, 'SELECT count(*) FROM entries'), String(n)).toBe(150 - (n - 1));
            const out = said.find(x => x.startsWith('DELETE FROM entries'))!;
            expect(out.includes('json_each'), String(n)).toBe(list);
            if (!list) expect(out, String(n)).toContain(`seat IN (?3, ?4`);
            // A write that loses takes nobody out.
            expect(await line.put('l', 'z', 1, [seat(140)])).toBe(false);
            expect(await line.put('l', 'z', 1, Array.from({ length: 110 }, (_, k) => seat(k + 30)))).toBe(false);
            expect(one(db, 'SELECT count(*) FROM entries')).toBe(150 - (n - 1));
        }
    });

    it('peeks at one row: the version, and whether the seat stands there since the moment', async () => {
        const { sql } = inSql();
        const store = sqlStore(sql, { clock: { now: () => T0 } });
        const line = sqlLine(sql);
        expect(await line.peek('l', seat(1), T0)).toBeNull();
        await store.put('l', 'x', null, true);
        const version = (await store.get('l'))!.version;
        expect(await line.peek('l', seat(1), T0)).toEqual({ version, here: false });
        await line.join('l', seat(1), 'n1', T0, T0 - 20, 100);
        expect(await line.peek('l', seat(1), T0)).toEqual({ version, here: true });
        expect(await line.peek('l', seat(1), T0 + 1)).toEqual({ version, here: false });
        await line.put('l', 'y', version, [seat(1)]);
        expect(await line.peek('l', seat(1), T0)).toEqual({ version: version + 1, here: false });
    });
});
