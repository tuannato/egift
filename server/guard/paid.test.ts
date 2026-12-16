// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeCashAddress } from 'ecashaddrjs';
import { PROJECT_ADDRESS } from '../../src/core/project';
import { GIFTS_MAX } from '../../src/core/limits';
import { START_AHEAD_SEC } from '../../src/core/guard/rule';
import { FEE_BIG_SATS, FEE_SMALL_SATS, PROJECT_PKH_HEX } from './fee';
import { IDLE_LOOK_SEC, IDLE_SEC, KEEP_GONE_SEC, KEEP_SEC, NEW_PER_HOUR, NEW_PLACE_READS, NEW_TRIES_PER_HOUR, TXIDS_MAX } from './guard';
import { marginOf } from './ports';
import { RULE, T0, ask, giftOf, link, record, txid, turns, world, type TestLink, type World } from './testkit';
import { b64 } from './wire';

/*
 * A link is taken only once its gifts are paid: the page names the transactions that paid them, and the guard reads
 * them whole. One payment funds one link, a fee is paid to the project when one is due, and a link nobody can be
 * handed a gift of any more is forgotten.
 */

const HOUR = 3600;
const DAY = 86400;
const PROJECT = b64(Uint8Array.from(Buffer.from(PROJECT_PKH_HEX, 'hex')));
const GIFT = 100_000;

/** A transaction that pays every place given a gift, and the project `fee` sats when more than nothing. */
function payAll(w: World, id: string, places: readonly string[], fee = 0, final = true): void {
    w.chain.payWhole(id, [{ pkh: null, sats: 0 }, ...places.map(p => ({ pkh: p, sats: GIFT })), ...(fee > 0 ? [{ pkh: PROJECT, sats: fee }] : [])], final);
}

const make = (w: World, l: TestLink, txids: readonly string[], net = 'giver-net') => w.guard.handle('new', { ...l.body, txids }, net);

/** A link made the new way: paid by one transaction, then named. */
async function paid(w: World, n: number, id: string, net = 'giver-net', rule = RULE): Promise<TestLink> {
    const l = await link(n, rule);
    payAll(w, id, l.pkh);
    expect(await make(w, l, [id], net)).toEqual({ ok: true });
    return l;
}

describe('a new link names the transactions that paid it', () => {
    it('is refused without them; one made the old way still serves, and is forgotten two hours on if never paid', async () => {
        const w = world({ paidFirst: true });
        const l = await link(2);
        expect(await w.guard.handle('new', l.body, 'n')).toEqual({ refused: 'bad' });
        expect(w.store.rows.size).toBe(0);
        // A record made before: served, and swept as it always was.
        const old = world();
        const k = await link(2);
        expect(await old.guard.handle('new', k.body, 'n')).toEqual({ ok: true });
        old.clock.t = T0 + 2 * HOUR;
        expect(await old.guard.tidy(k.lid)).toBe(T0 + KEEP_SEC);
        expect(record(old, k)).toEqual({ v: 1, dead: 1, made: T0 });
    });

    it('is taken when the transactions pay every gift, are final and unspent; the record is born paid', async () => {
        const w = world({ paidFirst: true });
        const put = w.store.put.bind(w.store);
        let more: unknown;
        w.store.put = (lid, data, expect, big, m) => ((more = m), put(lid, data, expect, big, m));
        const l = await paid(w, 3, txid(1));
        // The timed run first looks at it an hour on, to read its transactions again.
        expect(more).toMatchObject({ funds: [txid(1)], tidy: T0 + HOUR });
        const r = record(w, l);
        expect(r.f).toBe(T0);
        expect(r.tx).toEqual([txid(1)]);
        expect(w.chain.reads).toBe(0);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
    });

    it("is refused 'unfunded' for a gift short of the least, an output spent, or a gift left unpaid; nothing is kept or counted", async () => {
        const cases: ((w: World, l: TestLink) => void)[] = [
            (w, l) => w.chain.payWhole(txid(1), [{ pkh: l.pkh[0]!, sats: GIFT }, { pkh: l.pkh[1]!, sats: 999 }]),
            (w, l) => {
                payAll(w, txid(1), l.pkh);
                w.chain.spend(l.pkh[1]!);
            },
            (w, l) => payAll(w, txid(1), l.pkh.slice(0, 1)),
        ];
        for (const set of cases) {
            const w = world({ paidFirst: true });
            const l = await link(2);
            set(w, l);
            expect(await make(w, l, [txid(1)])).toEqual({ refused: 'unfunded' });
            expect(w.store.rows.size).toBe(0);
            expect(w.store.funds.size).toBe(0);
            // The free share of the network is untouched: twenty more are taken without a fee.
            for (let i = 0; i < NEW_PER_HOUR; i++) await paid(w, 2, txid(100 + i));
        }
    });

    it('reads a few gifts at their places only when as many transactions as may be named were named', async () => {
        const w = world({ paidFirst: true });
        const l = await link(TXIDS_MAX + NEW_PLACE_READS);
        const ids = Array.from({ length: TXIDS_MAX }, (_, i) => txid(i + 1));
        ids.forEach((id, i) => payAll(w, id, [l.pkh[i]!]));
        w.chain.fund(l.pkh.slice(TXIDS_MAX));
        expect(await make(w, l, ids)).toEqual({ ok: true });
        expect(w.chain.reads).toBe(NEW_PLACE_READS);
        // Fewer transactions named: every gift must be paid by them.
        const v = world({ paidFirst: true });
        const k = await link(3);
        payAll(v, txid(1), k.pkh.slice(0, 2));
        v.chain.fund(k.pkh.slice(2));
        expect(await make(v, k, [txid(1)])).toEqual({ refused: 'unfunded' });
        expect(v.chain.reads).toBe(0);
    });

    it('waits for a transaction that is not final, and takes the same body once it is', async () => {
        const w = world({ paidFirst: true });
        const l = await link(2);
        payAll(w, txid(1), l.pkh, 0, false);
        expect(await make(w, l, [txid(1)])).toEqual({ refused: 'busy' });
        expect(w.store.rows.size).toBe(0);
        payAll(w, txid(1), l.pkh);
        expect(await make(w, l, [txid(1)])).toEqual({ ok: true });
    });

    it('takes one payment for one link only; the same link again is told the same, and counted once', async () => {
        const w = world({ paidFirst: true });
        const l = await paid(w, 2, txid(1));
        const other = await link(2);
        const both = { ...other, body: { ...other.body, gifts: l.body.gifts } };
        expect(await make(w, both, [txid(1)])).toEqual({ refused: 'unfunded' });
        expect(w.store.rows.has(other.lid)).toBe(false);
        expect(await make(w, l, [txid(1)])).toEqual({ ok: true });
        // Counted once: nineteen more are free.
        for (let i = 1; i < NEW_PER_HOUR; i++) await paid(w, 2, txid(100 + i));
        const over = await link(2);
        payAll(w, txid(999), over.pkh);
        expect(await make(w, over, [txid(999)])).toEqual({ refused: 'fee', fee: FEE_SMALL_SATS });
    });

    it('refuses a transaction that pays none of its places; passes over one that only tops a gift up, and binds it to nothing', async () => {
        const w = world({ paidFirst: true });
        const l = await link(2);
        payAll(w, txid(1), l.pkh);
        w.chain.payWhole(txid(2), [{ pkh: b64(new Uint8Array(20).fill(9)), sats: GIFT }]);
        expect(await make(w, l, [txid(1), txid(2)])).toEqual({ refused: 'unfunded' });
        expect(w.store.rows.size).toBe(0);
        // A few satoshis to a gift, and less than a fee to the project: a top-up, neither counted nor bound.
        w.chain.payWhole(txid(3), [{ pkh: l.pkh[0]!, sats: 546 }, { pkh: PROJECT, sats: 546 }]);
        expect(await make(w, l, [txid(3)])).toEqual({ refused: 'unfunded' });
        expect(await make(w, l, [txid(3), txid(1)])).toEqual({ ok: true });
        expect(record(w, l).tx).toEqual([txid(1)]);
        expect([...w.store.funds.keys()]).toEqual([txid(1)]);
        // The top-up is free for another link to name: it was bound to none.
        const k = await link(2);
        payAll(w, txid(4), k.pkh);
        w.chain.payWhole(txid(5), [{ pkh: k.pkh[1]!, sats: 600 }]);
        expect(await make(w, k, [txid(5), txid(4)])).toEqual({ ok: true });
        expect(w.store.funds.has(txid(5))).toBe(false);
    });

    it('refuses a link that starts further ahead than a guarded link may, at the quote and at new; one already made is the same link', async () => {
        const w = world({ paidFirst: true });
        const far = T0 + START_AHEAD_SEC + 2 * DAY;
        expect(await w.guard.handle('quote', { count: 2, start: far }, 'giver-net')).toEqual({ refused: 'far' });
        expect(await w.guard.handle('quote', { count: 2, start: T0 + START_AHEAD_SEC }, 'giver-net')).toMatchObject({ quote: { full: false } });
        expect(await w.guard.handle('quote', { count: 2, start: 'soon' }, 'giver-net')).toEqual({ refused: 'bad' });
        const l = await link(2, { ...RULE, when: { kind: 'at', t: far } });
        payAll(w, txid(1), l.pkh);
        expect(await make(w, l, [txid(1)])).toEqual({ refused: 'far' });
        expect(w.store.rows.size).toBe(0);
        const k = await paid(w, 2, txid(2), 'giver-net', { ...RULE, when: { kind: 'at', t: T0 + START_AHEAD_SEC } });
        expect(record(w, k).rule.when.t).toBe(T0 + START_AHEAD_SEC);
    });

    it('counts every try before it reads the chain', async () => {
        const w = world({ paidFirst: true });
        for (let i = 0; i < NEW_TRIES_PER_HOUR; i++) expect(await make(w, await link(2), [txid(i + 1)])).toEqual({ refused: 'busy' });
        const [reads, wrote] = [w.chain.wholeReads, w.marks.wrote];
        const l = await link(2);
        payAll(w, txid(500), l.pkh);
        expect(await make(w, l, [txid(500)])).toEqual({ refused: 'busy' });
        // Past the hour's tries, nothing is written.
        expect([w.chain.wholeReads, w.marks.wrote]).toEqual([reads, wrote]);
        w.clock.t += HOUR;
        expect(await make(w, l, [txid(500)])).toEqual({ ok: true });
    });
});

describe('the fee', () => {
    it("is asked once the network made its free share: with it the link is taken, a fee bound to another link is not", async () => {
        const w = world({ paidFirst: true });
        for (let i = 0; i < NEW_PER_HOUR; i++) await paid(w, 2, txid(100 + i));
        const l = await link(2);
        payAll(w, txid(1), l.pkh);
        expect(await make(w, l, [txid(1)])).toEqual({ refused: 'fee', fee: FEE_SMALL_SATS });
        expect(await w.guard.handle('quote', { count: 2 }, 'giver-net')).toEqual({ quote: { fee: FEE_SMALL_SATS, full: false } });
        // The fee alone, paid afterwards: a few satoshis to the first gift tie it to this link.
        w.chain.payWhole(txid(2), [{ pkh: PROJECT, sats: FEE_SMALL_SATS }, { pkh: l.pkh[0]!, sats: 546 }]);
        expect(await make(w, l, [txid(1), txid(2)])).toEqual({ ok: true });
        // Named again by another link, it is bound already.
        const k = await link(2);
        payAll(w, txid(3), k.pkh);
        expect(await make(w, k, [txid(3), txid(2)])).toEqual({ refused: 'unfunded' });
        // Paid in the same transaction as the gifts.
        payAll(w, txid(4), k.pkh, FEE_SMALL_SATS);
        expect(await make(w, k, [txid(4)])).toEqual({ ok: true });
        // A wrapper's price of at least the fee, paid to the project, is the fee.
        const p = await link(2);
        payAll(w, txid(5), p.pkh, FEE_SMALL_SATS + 1);
        expect(await make(w, p, [txid(5)])).toEqual({ ok: true });
    });

    it('is the bigger fee for a big link, after its own smaller free share', async () => {
        const w = world({ paidFirst: true });
        const l = await link(GIFTS_MAX + 1);
        payAll(w, txid(1), l.pkh);
        for (let i = 0; i < 3; i++) {
            const k = await link(GIFTS_MAX + 1);
            payAll(w, txid(10 + i), k.pkh);
            expect(await make(w, k, [txid(10 + i)])).toEqual({ ok: true });
        }
        expect(await make(w, l, [txid(1)])).toEqual({ refused: 'fee', fee: FEE_BIG_SATS });
    });

    it('is asked of every link once a cap is more than the surge share full, and never when surge is off', async () => {
        for (const surgeAt of [80, null] as const) {
            const w = world({ paidFirst: true, surgeAt });
            w.store.liveMost = 10;
            for (let i = 0; i < 9; i++) await paid(w, 2, txid(100 + i), `net-${i}`);
            const q = await w.guard.handle('quote', { count: 2 }, 'fresh');
            expect(q).toEqual({ quote: { fee: surgeAt === null ? 0 : FEE_SMALL_SATS, full: false } });
        }
    });

    it('lets a link that paid it past the cap, up to a margin, and says full past that, never busy', async () => {
        const w = world({ paidFirst: true, surgeAt: null });
        w.store.liveMost = 3;
        for (let i = 0; i < 3; i++) await paid(w, 2, txid(100 + i), `net-${i}`);
        // At the cap the fee is due; with it the link is taken.
        expect(await w.guard.handle('quote', { count: 2 }, 'x')).toEqual({ quote: { fee: FEE_SMALL_SATS, full: false } });
        const without = await link(2);
        payAll(w, txid(1), without.pkh);
        expect(await make(w, without, [txid(1)], 'x')).toEqual({ refused: 'fee', fee: FEE_SMALL_SATS });
        const margin = marginOf(3);
        for (let i = 0; i < margin; i++) {
            const l = await link(2);
            payAll(w, txid(200 + i), l.pkh, FEE_SMALL_SATS);
            expect(await make(w, l, [txid(200 + i)], `p-${i}`)).toEqual({ ok: true });
        }
        expect(await w.guard.handle('quote', { count: 2 }, 'x')).toEqual({ quote: { fee: 0, full: true } });
        const late = await link(2);
        payAll(w, txid(2), late.pkh, FEE_SMALL_SATS);
        expect(await make(w, late, [txid(2)], 'y')).toEqual({ refused: 'full' });
    });

    it('is quoted without anything counted or written, and reads the fees it was given', async () => {
        const w = world({ paidFirst: true, fees: { small: 7, big: 9 } });
        const [wrote, puts] = [w.marks.wrote, w.store.puts];
        for (let i = 0; i < 30; i++) await w.guard.handle('quote', { count: 2 }, 'n');
        expect([w.marks.wrote, w.store.puts]).toEqual([wrote, puts]);
        for (let i = 0; i < NEW_PER_HOUR; i++) await paid(w, 2, txid(100 + i), 'n');
        expect(await w.guard.handle('quote', { count: 2 }, 'n')).toEqual({ quote: { fee: 7, full: false } });
        expect(await w.guard.handle('quote', { count: 1 }, 'n')).toEqual({ refused: 'bad' });
        expect(await w.guard.handle('quote', { count: 2, more: 1 }, 'n')).toEqual({ refused: 'bad' });
    });

    it('is paid to the address the page pays', () => {
        const { hash } = decodeCashAddress(PROJECT_ADDRESS);
        expect(hash).toBe(PROJECT_PKH_HEX);
    });
});

describe('forgetting a link nobody can be handed a gift of', () => {
    it('forgets one whose gifts were all taken back before anyone was handed one, at the next look', async () => {
        const w = world({ paidFirst: true });
        const l = await paid(w, 2, txid(1));
        for (const p of l.pkh) w.chain.spend(p);
        w.clock.t += 6 * 60;
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toEqual({ refused: 'unknown' });
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
    });

    it('reads a paid link again an hour, a day and a week after it was made, and forgets it when taken back', async () => {
        const w = world({ paidFirst: true });
        const l = await paid(w, 2, txid(1));
        expect(await w.guard.tidy(l.lid)).toBe(T0 + HOUR);
        w.clock.t = T0 + HOUR;
        const reads = w.chain.txReads;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + DAY);
        expect(w.chain.txReads).toBe(reads + 1);
        for (const p of l.pkh) w.chain.spend(p);
        w.clock.t = T0 + DAY;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
    });

    it('keeps one a gift was handed out of until three days after every gift is gone', async () => {
        const w = world({ paidFirst: true });
        const l = await paid(w, 2, txid(1));
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        for (const p of l.pkh) w.chain.spend(p);
        w.clock.t = T0 + 10 * 60;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        expect(record(w, l).dead).toBeUndefined();
        w.clock.t = T0 + 2 * DAY;
        await w.guard.handle('look', { lid: l.lid }, 'x');
        expect(record(w, l).dead).toBeUndefined();
        const z = record(w, l).z;
        expect(z).toBeGreaterThan(0);
        w.clock.t = z + KEEP_GONE_SEC;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
    });

    it('forgets one nobody opened a week after its start only when the store is nearly full', async () => {
        for (const most of [100, 10]) {
            const w = world({ paidFirst: true, surgeAt: null });
            w.store.liveMost = most;
            const at = T0 + 2 * DAY;
            const l = await paid(w, 2, txid(1), 'g', { ...RULE, when: { kind: 'at', t: at } });
            for (let i = 0; i < 8; i++) await paid(w, 2, txid(100 + i), `net-${i}`);
            w.clock.t = at + IDLE_SEC - 1;
            await w.guard.tidy(l.lid);
            expect(record(w, l).dead).toBeUndefined();
            w.clock.t = at + IDLE_SEC;
            await w.guard.tidy(l.lid);
            expect(record(w, l).dead).toBe(most === 10 ? 1 : undefined);
        }
    });

    it('when the store is nearly full, counts a link as opened only once a gift handed out was taken from its place', async () => {
        for (const taken of [false, true]) {
            const w = world({ paidFirst: true, surgeAt: null });
            w.store.liveMost = 10;
            const l = await paid(w, 2, txid(1));
            for (let i = 0; i < 8; i++) await paid(w, 2, txid(100 + i), `net-${i}`);
            const gift = giftOf(await ask(w, l, 1, 'a'));
            expect(gift).toBeGreaterThanOrEqual(0);
            // Taken home: its coin leaves its place, which the giver's transaction shows.
            if (taken) w.chain.spend(l.pkh[gift]!);
            w.clock.t = T0 + IDLE_SEC + DAY;
            await w.guard.tidy(l.lid);
            expect(record(w, l).dead, String(taken)).toBe(taken ? undefined : 1);
        }
    });

    it('looks again at a link nobody opened a week on while the store is far from full, and forgets it once it is nearly full', async () => {
        const w = world({ paidFirst: true, surgeAt: null });
        w.store.liveMost = 100;
        const l = await paid(w, 2, txid(1));
        w.clock.t = T0 + IDLE_SEC;
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t + IDLE_LOOK_SEC);
        w.store.liveMost = 1;
        w.clock.t += IDLE_LOOK_SEC;
        await w.guard.tidy(l.lid);
        expect(record(w, l).dead).toBe(1);
    });
});
