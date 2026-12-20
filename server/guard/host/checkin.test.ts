// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import schema from './schema.sql?raw';
import { HOLD_SEC, type Rule } from '../../../src/core/guard/rule';
import { makeGuard, type Answer } from '../guard';
import { FakeChain, RULE, T0, link, seat, txid } from '../testkit';
import { sqlEntries, sqlMarks, sqlStore, type Sql, type SqlRows, type SqlValue } from './sql';

/*
 * Names taken ahead of a set time, on the SQL adapters: a name put in before the set time is in the set time's draw,
 * a seat is told after the draw whether it was in it, and the timed run clears the window's seats.
 */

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

const count = (db: DatabaseSync, sql: string, ...params: SqlValue[]): number => Number(Object.values((db.prepare(sql).get(...params) as Record<string, unknown>) ?? { n: 0 })[0]);

describe('names taken ahead, in SQL', () => {
    it('a name put in ahead is in the draw at the set time; after it the seat is told so; the timed run clears the seats', async () => {
        const db = new DatabaseSync(':memory:');
        db.exec(schema);
        const sql = shim(db);
        const time = { t: T0 };
        const clock = { now: () => time.t };
        const chain = new FakeChain();
        let ms = 1;
        let drawn = 0;
        const guard = makeGuard({
            store: sqlStore(sql, { clock, millis: () => (ms += 2) }),
            marks: sqlMarks(sql, clock),
            entries: sqlEntries(sql),
            chain,
            clock,
            random: { bytes: n => new Uint8Array(n).map((_, i) => (++drawn * 31 + i * 7) & 0xff) },
            salt: new Uint8Array(32).fill(7),
        });
        const T = T0 + 86400;
        const rule: Rule = { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, perNet: 3, early: 3600 };
        const l = await link(2, rule);
        chain.payWhole(txid(1), [{ pkh: null, sats: 0 }, ...l.pkh.map(p => ({ pkh: p, sats: 100_000 }))]);
        expect(await guard.handle('new', { ...l.body, txids: [txid(1)] }, 'giver')).toEqual({ ok: true });
        const ask = (s: number, net: string, more: object = {}): Promise<Answer> => guard.handle('ask', { lid: l.lid, kProof: l.kProof, seat: seat(s), ...more }, net);

        time.t = T - 3600 + 60;
        for (const s of [1, 2, 3]) expect(await ask(s, `n${s}`, { checkin: true })).toEqual({ wait: T + 30, draw: true });
        expect(await ask(1, 'n1')).toEqual({ wait: T + 30, draw: true });
        expect(await ask(9, 'n9')).toEqual({ wait: T });
        expect(count(db, 'SELECT count(*) FROM entries WHERE lid = ?1 AND release = ?2', l.lid, T)).toBe(3);

        time.t = T + 30;
        const answers = await Promise.all([1, 2, 3].map(s => ask(s, `n${s}`)));
        expect(answers.filter(a => 'gift' in a)).toHaveLength(2);
        for (const a of answers) expect(a).toMatchObject({ in: true, drawn: { end: T + 30, entries: 3, gifts: 2 } });
        expect(await ask(9, 'n9')).not.toHaveProperty('in');
        // Kept after the draw, for `in`.
        expect(count(db, 'SELECT count(*) FROM entries WHERE lid = ?1 AND release = ?2', l.lid, T)).toBe(3);

        time.t = T + 30 + 2 * HOLD_SEC;
        expect(await guard.tidy(l.lid)).toBeGreaterThan(time.t);
        expect(count(db, 'SELECT count(*) FROM entries WHERE lid = ?1', l.lid)).toBe(0);
        expect(count(db, 'SELECT count(*) FROM nets WHERE lid = ?1', l.lid)).toBe(0);
        expect(JSON.parse(String((db.prepare('SELECT data FROM links WHERE lid = ?1').get(l.lid) as { data: string }).data))).toMatchObject({ cl: 1 });
    });
});
