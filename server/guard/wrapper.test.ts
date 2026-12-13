// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FEE_SMALL_SATS, PROJECT_PKH_HEX } from './fee';
import { NEW_PER_HOUR } from './guard';
import { GIFTS_MAX } from '../../src/core/limits';
import { ALL, BATCH, BIG, markerBytes } from './stamp';
import { ask, link, record, txid, world, T0, type TestLink, type WholeOut, type World } from './testkit';
import { b64, unb64 } from './wire';

/*
 * The paid wrapper of a new link: read once from the stamp in its payment when the link is made, kept in its record,
 * and told in every look after.
 */

const HOUR = 3600;
const PROJECT = b64(Uint8Array.from(Buffer.from(PROJECT_PKH_HEX, 'hex')));
const GIFT = 100_000;
const ARCH = 'archmoon';
const ARCH_PRICE = 1_000_000;
const BASKET = 'basket';
const BASKET_PRICE = 500_000;

const stampFor = (l: TestLink, id = ARCH): WholeOut => ({ pkh: null, sats: 0, data: markerBytes(id, BATCH, l.pkh.map(p => unb64(p, 20)!)) });
/** One payment of every gift of the link, with its stamp when `stamp` is given, and `project` sats to the project. */
function pay(w: World, id: string, l: TestLink, stamp: WholeOut | null, project: number): void {
    w.chain.payWhole(id, [...(stamp !== null ? [stamp] : []), ...l.pkh.map(p => ({ pkh: p, sats: GIFT })), ...(project > 0 ? [{ pkh: PROJECT, sats: project }] : [])]);
}
const make = (w: World, l: TestLink, txids: readonly string[], net = 'giver-net') => w.guard.handle('new', { ...l.body, txids }, net);
const look = async (w: World, l: TestLink): Promise<Record<string, unknown>> => {
    const a = (await w.guard.handle('look', { lid: l.lid }, 'x')) as { look?: Record<string, unknown> };
    expect(a.look).toBeDefined();
    return a.look!;
};

describe('the paid wrapper of a new link', () => {
    it('is told by look when the payment was stamped for it, and not otherwise', async () => {
        const w = world({ paidFirst: true });
        const l = await link(3);
        pay(w, txid(1), l, stampFor(l), ARCH_PRICE);
        expect(await make(w, l, [txid(1)])).toEqual({ ok: true });
        expect(record(w, l).w).toBe(ARCH);
        expect((await look(w, l)).wrapper).toBe(ARCH);
        // Without a stamp, or with too little paid to the project: no wrapper, and the link is taken all the same.
        for (const [n, stamp, project] of [[2, null, ARCH_PRICE], [3, 'stamp', ARCH_PRICE - 1]] as const) {
            const k = await link(3);
            pay(w, txid(n), k, stamp === null ? null : stampFor(k), project);
            expect(await make(w, k, [txid(n)])).toEqual({ ok: true });
            expect(record(w, k).w).toBeUndefined();
            expect('wrapper' in (await look(w, k))).toBe(false);
        }
    });

    it('changes nothing else of the look', async () => {
        const w = world({ paidFirst: true });
        const a = await link(3);
        const b = await link(3);
        pay(w, txid(1), a, stampFor(a), ARCH_PRICE);
        pay(w, txid(2), b, null, ARCH_PRICE);
        expect(await make(w, a, [txid(1)])).toEqual({ ok: true });
        expect(await make(w, b, [txid(2)])).toEqual({ ok: true });
        const { wrapper, ...rest } = await look(w, a);
        expect(wrapper).toBe(ARCH);
        expect(rest).toEqual(await look(w, b));
    });

    it('is kept by the same body sent again', async () => {
        const w = world({ paidFirst: true });
        const l = await link(2);
        pay(w, txid(1), l, stampFor(l), ARCH_PRICE);
        expect(await make(w, l, [txid(1)])).toEqual({ ok: true });
        const before = w.store.rows.get(l.lid)!.data;
        expect(await make(w, l, [txid(1)])).toEqual({ ok: true });
        expect(w.store.rows.get(l.lid)!.data).toBe(before);
        expect((await look(w, l)).wrapper).toBe(ARCH);
    });

    it("is read with every transaction when a link refused for its fee is sent again with the fee", async () => {
        const w = world({ paidFirst: true });
        for (let i = 0; i < NEW_PER_HOUR; i++) {
            const k = await link(2);
            pay(w, txid(100 + i), k, null, 0);
            expect(await make(w, k, [txid(100 + i)])).toEqual({ ok: true });
        }
        const l = await link(2);
        pay(w, txid(1), l, stampFor(l, BASKET), BASKET_PRICE);
        expect(await make(w, l, [txid(1)])).toEqual({ refused: 'fee', fee: FEE_SMALL_SATS });
        expect(w.store.rows.has(l.lid)).toBe(false);
        w.chain.payWhole(txid(2), [{ pkh: PROJECT, sats: FEE_SMALL_SATS }, { pkh: l.pkh[0]!, sats: 546 }]);
        expect(await make(w, l, [txid(1), txid(2)])).toEqual({ ok: true });
        expect((await look(w, l)).wrapper).toBe(BASKET);
    });

    it('is kept through an ask, the timed reading and the giver naming its transactions again', async () => {
        const w = world({ paidFirst: true });
        const l = await link(2);
        pay(w, txid(1), l, stampFor(l), ARCH_PRICE);
        expect(await make(w, l, [txid(1)])).toEqual({ ok: true });
        const version = (): number => w.store.rows.get(l.lid)!.version;
        const v0 = version();
        expect(await ask(w, l, 1, 'a')).toHaveProperty('gift');
        w.clock.t = T0 + HOUR;
        await w.guard.tidy(l.lid);
        expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver-net')).toEqual({ ok: true });
        // The record was written again meanwhile, whole, and still carries it.
        expect(version()).toBeGreaterThan(v0);
        expect(record(w, l).w).toBe(ARCH);
        expect((await look(w, l)).wrapper).toBe(ARCH);
    });

    it('is told for a big link stamped in its one payment, and kept when its record is written again', async () => {
        const w = world({ paidFirst: true });
        const l = await link(GIFTS_MAX + 50);
        pay(w, txid(1), l, { pkh: null, sats: 0, data: markerBytes(ARCH, BIG) }, ARCH_PRICE);
        expect(await make(w, l, [txid(1)])).toEqual({ ok: true });
        expect(record(w, l).ord).toHaveLength(GIFTS_MAX + 50);
        expect((await look(w, l)).wrapper).toBe(ARCH);
        const version = w.store.rows.get(l.lid)!.version;
        expect(await ask(w, l, 1, 'a')).toHaveProperty('gift');
        expect(w.store.rows.get(l.lid)!.version).toBeGreaterThan(version);
        expect((await look(w, l)).wrapper).toBe(ARCH);
    });

    it('is told for a link of a token: the gifts paid with the stamp, the token sent to each in a payment of its own', async () => {
        const w = world({ paidFirst: true });
        const l = await link(12);
        pay(w, txid(1), l, { pkh: null, sats: 0, data: markerBytes(ARCH, ALL) }, ARCH_PRICE);
        w.chain.payWhole(txid(2), l.pkh.map(p => ({ pkh: p, sats: 546, token: true })));
        expect(await make(w, l, [txid(1), txid(2)])).toEqual({ ok: true });
        // Both payments are the link's.
        expect(record(w, l).tx).toEqual([txid(1), txid(2)]);
        expect((await look(w, l)).wrapper).toBe(ARCH);
    });

    it('is kept when the same new link arrives twice at once', async () => {
        const w = world({ paidFirst: true });
        const l = await link(3);
        pay(w, txid(1), l, stampFor(l), ARCH_PRICE);
        w.chain.lag = true;
        // Both read the chain before either is written: the second write loses, and finds the same link written.
        const put = w.store.put.bind(w.store);
        const tries: boolean[] = [];
        w.store.put = async (lid, data, expect, big, more) => {
            const ok = await put(lid, data, expect, big, more);
            if (expect === null) tries.push(ok);
            return ok;
        };
        expect(await Promise.all([make(w, l, [txid(1)]), make(w, l, [txid(1)])])).toEqual([{ ok: true }, { ok: true }]);
        expect(tries).toEqual([true, false]);
        w.chain.lag = false;
        expect(record(w, l).w).toBe(ARCH);
        expect((await look(w, l)).wrapper).toBe(ARCH);
    });

    it('is not told for a record made before the guard read it', async () => {
        const w = world({ paidFirst: true });
        const l = await link(2);
        pay(w, txid(1), l, stampFor(l), ARCH_PRICE);
        expect(await make(w, l, [txid(1)])).toEqual({ ok: true });
        const row = w.store.rows.get(l.lid)!;
        const rec = JSON.parse(row.data);
        delete rec.w;
        w.store.rows.set(l.lid, { ...row, data: JSON.stringify(rec) });
        expect('wrapper' in (await look(w, l))).toBe(false);
    });

    it('leaves a payment whose data the chain gives oddly to be taken as before, with no wrapper', async () => {
        const odd: unknown[] = [new Uint8Array(0), Uint8Array.of(0x00, 0x6a), 'stamp', 7, null, markerBytes(ARCH, ALL).subarray(1)];
        for (const [i, data] of odd.entries()) {
            const w = world({ paidFirst: true });
            const l = await link(2);
            pay(w, txid(i + 1), l, { pkh: null, sats: 0, data: data as Uint8Array }, ARCH_PRICE);
            expect(await make(w, l, [txid(i + 1)])).toEqual({ ok: true });
            expect(record(w, l).w).toBeUndefined();
            expect('wrapper' in (await look(w, l))).toBe(false);
        }
    });
});
