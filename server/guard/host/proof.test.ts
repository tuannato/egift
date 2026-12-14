// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import schema from './schema.sql?raw';
import { loadChecker, type Checker } from '../own';
import { FakeChain, T0, link, ownFor, txid, type TestLink } from '../testkit';
import { kept, laterOf, serve, settingsOf, type Db, type DbResult, type DbStatement, type HostEnv, type ServeOptions } from './serve';

/*
 * The setting of a first gift's signature at the door: read from the platform's settings, a page's word that it can
 * sign carried from the address of its quote, and the work after an answer handed to the platform to keep alive.
 */

const HOST = 'gift.example';
const ORIGIN = `https://${HOST}`;
const SALT = Buffer.alloc(32, 9).toString('base64');

/** The platform's database, imitated over the SQLite built into Node. */
function database(): Db & { readonly sqlite: DatabaseSync } {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(schema);
    const run = (sql: string, values: readonly unknown[]): DbResult => ({ results: sqlite.prepare(sql).all(...(values as (string | number)[])) });
    type Made = DbStatement & { readonly sql: string; readonly values: readonly unknown[] };
    const made = (sql: string, values: readonly unknown[]): Made => ({ sql, values, bind: (...next: unknown[]) => made(sql, next), all: async () => run(sql, values) });
    return {
        sqlite,
        prepare: sql => made(sql, []),
        async batch(statements) {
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

/** The read-only question of `private` notes for the day counts, as the owner pastes it. */
const DAY_COUNTS = "SELECT substr(key, 3, 8) AS day, substr(key, 12) AS word, n FROM marks WHERE key LIKE 'd:%' ORDER BY key DESC LIMIT 60";

function place(env: Partial<HostEnv>, more: Partial<ServeOptions> = {}) {
    const db = database();
    const chain = new FakeChain();
    const clock = { now: () => T0 };
    const waited: Promise<unknown>[] = [];
    const state = kept();
    const post = async (path: string, body: unknown, net = '203.0.113.7', keep = true): Promise<string> => {
        const req = new Request(`${ORIGIN}/api/guard/${path}`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': net }, body: JSON.stringify(body) });
        const res = await serve(req, { DB: db, GUARD_MODE: 'on', GUARD_HOSTS: HOST, GUARD_SALT: SALT, ...env }, { waitUntil: p => void (keep ? waited.push(p) : undefined) }, { chain, clock, kept: state, sweeps: () => false, ...more });
        return res.text();
    };
    const counts = (): Record<string, number> => Object.fromEntries((db.sqlite.prepare(DAY_COUNTS).all() as { word: string; n: number }[]).map(r => [r.word, Number(r.n)]));
    return { db, chain, post, waited, counts };
}

const pay = (chain: FakeChain, id: string, l: TestLink): void => chain.payWhole(id, [{ pkh: null, sats: 0 }, ...l.pkh.map(p => ({ pkh: p, sats: 100_000 }))]);

describe('the setting of a first gift\'s signature', () => {
    it('is try or must; anything else, or nothing, is off', () => {
        const base = { GUARD_MODE: 'on', GUARD_SALT: SALT, GUARD_HOSTS: HOST };
        expect(settingsOf(base)?.proof).toBeNull();
        for (const [text, proof] of [['try', 'try'], [' MUST ', 'must'], ['off', null], ['', null], ['yes', null], ['tryx', null]] as const) {
            expect(settingsOf({ ...base, GUARD_PROOF: text })?.proof, text).toBe(proof);
        }
    });

    it("off: a page's word that it can sign changes no answer, and a body with a signature is refused as before; nothing is counted by day", async () => {
        for (const env of [{}, { GUARD_PROOF: 'maybe' }]) {
            const p = place(env);
            const asked = await p.post('quote?own=1', { count: 2 });
            expect(asked).toBe(await p.post('quote', { count: 2 }));
            expect(JSON.parse(asked)).toEqual({ quote: { fee: 0, full: false } });
            const l = await link(2);
            pay(p.chain, txid(1), l);
            expect(await p.post('new', { ...l.body, txids: [txid(1)], own: ownFor(l) })).toBe('{"refused":"bad"}');
            expect(await p.post('new', { ...l.body, txids: [txid(1)] })).toBe('{"ok":true}');
            expect(p.waited).toHaveLength(0);
            expect(p.counts()).toEqual({});
        }
    });

    it('try: answers as off, and checks the signature only after the answer, through the platform', async () => {
        let loads = 0;
        const p = place({ GUARD_PROOF: 'try' }, { checker: () => ((loads += 1), loadChecker()) });
        const off = place({});
        expect(await p.post('quote', { count: 2 })).toBe(await off.post('quote', { count: 2 }));
        expect(JSON.parse(await p.post('quote?own=1', { count: 2 }))).toEqual({ quote: { fee: 0, full: false, own: true } });
        const l = await link(2);
        pay(p.chain, txid(1), l);
        pay(off.chain, txid(1), l);
        const said = await p.post('new', { ...l.body, txids: [txid(1)], own: ownFor(l) });
        expect(said).toBe(await off.post('new', { ...l.body, txids: [txid(1)] }));
        // Answered, and nothing of the checker loaded yet.
        expect(loads).toBe(0);
        expect(p.waited).toHaveLength(1);
        expect(p.counts()).toEqual({});
        await Promise.all(p.waited);
        expect(loads).toBe(1);
        expect(p.counts()).toEqual({ taken: 1, 'proof-ok': 1 });
        // Any other request never loads it.
        await p.post('look', { lid: l.lid });
        await Promise.all(p.waited);
        expect(loads).toBe(1);
    });

    it('try: a check that cannot start, throws, or is never let run leaves the answer as it is, and counts only what ran', async () => {
        const broken = async (): Promise<Checker> => {
            throw new Error('cannot start');
        };
        const throws = async (): Promise<Checker> => () => {
            throw new Error('x');
        };
        for (const [checker, keep, after] of [
            [broken, true, { taken: 1, 'proof-error': 1 }],
            [throws, true, { taken: 1, 'proof-error': 1 }],
            [undefined, false, {}],
        ] as const) {
            const p = place({ GUARD_PROOF: 'try' }, checker ? { checker } : {});
            const l = await link(2);
            pay(p.chain, txid(1), l);
            const req = { ...l.body, txids: [txid(1)], own: ownFor(l) };
            expect(keep ? await p.post('new', req) : await p.post('new', req, undefined, false)).toBe('{"ok":true}');
            await Promise.all(p.waited);
            expect(p.counts()).toEqual(after);
        }
    });

    it("must: a page that cannot sign is refused at its quote; a link without its first gift's signature is refused, with it taken", async () => {
        const p = place({ GUARD_PROOF: 'must' });
        expect(await p.post('quote', { count: 2 })).toBe('{"refused":"bad"}');
        expect(JSON.parse(await p.post('quote?own=1', { count: 2 }))).toEqual({ quote: { fee: 0, full: false, own: true } });
        // Only a quote's address is read for it.
        const l = await link(2);
        pay(p.chain, txid(1), l);
        expect(await p.post('new?own=1', { ...l.body, txids: [txid(1)] })).toBe('{"refused":"bad"}');
        expect(await p.post('new', { ...l.body, txids: [txid(1)], own: ownFor(l) })).toBe('{"ok":true}');
        expect(p.waited).toHaveLength(0);
        expect(p.counts()).toEqual({ taken: 1, 'proof-none': 1 });
    });

    it('must: passes over a payment bound to another link, as the database says it is', async () => {
        const p = place({ GUARD_PROOF: 'must' });
        const giver = await link(2);
        const other = await link(2);
        p.chain.payWhole(txid(9), [...giver.pkh, ...other.pkh].map(pkh => ({ pkh, sats: 100_000 })));
        expect(await p.post('new', { ...other.body, txids: [txid(9)], own: ownFor(other) }, '198.51.100.1')).toBe('{"ok":true}');
        pay(p.chain, txid(1), giver);
        expect(await p.post('new', { ...giver.body, txids: [txid(9), txid(1)], own: ownFor(giver) })).toBe('{"ok":true}');
        const rows = p.db.sqlite.prepare('SELECT txid, lid FROM funds ORDER BY txid').all() as { txid: string; lid: string }[];
        expect(rows.map(r => [r.txid, r.lid])).toEqual([
            [txid(1), giver.lid],
            [txid(9), other.lid],
        ]);
    });

    it('try and must take no database call ahead of the counts of the hour: with any budget of calls, the same rows as off', async () => {
        const rowsOf = (db: ReturnType<typeof database>): string =>
            JSON.stringify([
                db.sqlite.prepare("SELECT key, n, ends FROM marks WHERE key NOT LIKE 'd:%' ORDER BY key").all(),
                db.sqlite.prepare('SELECT txid, lid FROM funds ORDER BY txid').all(),
                db.sqlite.prepare('SELECT lid, live, made FROM links ORDER BY lid').all(),
                db.sqlite.prepare('SELECT k, v FROM meta ORDER BY k').all(),
            ]);
        const [small, big] = await Promise.all([link(2), link(150)]);
        let short = 0;
        for (const l of [small, big]) {
            for (let most = 1; most <= 14; most++) {
                const run = async (proof: string | undefined): Promise<[string, string]> => {
                    const p = place({ GUARD_CALLS_MOST: String(most), GUARD_BIG_MOST: '10', ...(proof ? { GUARD_PROOF: proof } : {}) });
                    pay(p.chain, txid(1), l);
                    const said = await p.post('new', { ...l.body, txids: [txid(1)], ...(proof ? { own: ownFor(l) } : {}) });
                    await Promise.all(p.waited);
                    return [said, rowsOf(p.db)];
                };
                const off = await run(undefined);
                if (off[0] !== '{"ok":true}') continue;
                expect(await run('try'), `try, ${l.pkh.length} gifts, ${most} calls`).toEqual(off);
                expect(await run('must'), `must, ${l.pkh.length} gifts, ${most} calls`).toEqual(off);
                short++;
            }
        }
        // Some budgets were too short for 'off' to make the link, and the least that made it is among those compared.
        expect(short).toBeGreaterThan(1);
    });

    it('hands the work after an answer to the platform one turn later, and keeps what it throws from the platform', async () => {
        const seen: Promise<unknown>[] = [];
        let ran = 0;
        const later = laterOf({ waitUntil: p => void seen.push(p) });
        later(async () => {
            ran++;
            throw new Error('x');
        });
        expect(ran).toBe(0);
        expect(seen).toHaveLength(1);
        await expect(seen[0]).resolves.toBeUndefined();
        expect(ran).toBe(1);
        // A platform that refuses to keep it: nothing is thrown at the caller.
        expect(() =>
            laterOf({
                waitUntil: () => {
                    throw new Error('no');
                },
            })(async () => undefined),
        ).not.toThrow();
    });
});
