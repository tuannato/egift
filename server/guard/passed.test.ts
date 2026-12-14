// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FEE_SMALL_SATS, PROJECT_PKH_HEX } from './fee';
import { NEW_PER_HOUR } from './guard';
import { link, record, txid, world, type TestLink, type World } from './testkit';
import { b64 } from './wire';

/*
 * A transaction the page named that the chain does not know, or that is not final yet, is passed over when the other
 * transactions named pay every gift and carry the fee; while anything is left unpaid without it, the page is told to
 * try again in a moment, and never refused for it.
 */

const PROJECT = b64(Uint8Array.from(Buffer.from(PROJECT_PKH_HEX, 'hex')));
const GIFT = 100_000;

function payAll(w: World, id: string, places: readonly string[], fee = 0, final = true): void {
    w.chain.payWhole(id, [{ pkh: null, sats: 0 }, ...places.map(p => ({ pkh: p, sats: GIFT })), ...(fee > 0 ? [{ pkh: PROJECT, sats: fee }] : [])], final);
}

const make = (w: World, l: TestLink, txids: readonly string[], net = 'giver-net') => w.guard.handle('new', { ...l.body, txids }, net);

describe('a named transaction that is unknown or not final', () => {
    it('is passed over when the others pay every gift; the link is taken with those, bound to those alone', async () => {
        for (const kind of ['unknown', 'not final'] as const) {
            const w = world({ paidFirst: true });
            const l = await link(2);
            payAll(w, txid(1), l.pkh);
            if (kind === 'not final') payAll(w, txid(2), l.pkh.slice(0, 1), 0, false);
            // Named first, as a page names the payment it saw first.
            expect(await make(w, l, [txid(2), txid(1)]), kind).toEqual({ ok: true });
            expect(record(w, l).tx).toEqual([txid(1)]);
            expect([...w.store.funds.keys()]).toEqual([txid(1)]);
        }
    });

    it('keeps the answer at busy while a gift is paid by it alone, and takes the same body once it is final', async () => {
        const w = world({ paidFirst: true });
        const l = await link(3);
        payAll(w, txid(1), l.pkh.slice(0, 2));
        payAll(w, txid(2), l.pkh.slice(2), 0, false);
        expect(await make(w, l, [txid(1), txid(2)])).toEqual({ refused: 'busy' });
        expect(w.store.rows.size).toBe(0);
        payAll(w, txid(2), l.pkh.slice(2));
        expect(await make(w, l, [txid(1), txid(2)])).toEqual({ ok: true });
        expect(record(w, l).tx).toEqual([txid(1), txid(2)]);
    });

    it('keeps the answer at busy, not at the fee, while the fee is carried by it alone', async () => {
        const w = world({ paidFirst: true });
        for (let i = 0; i < NEW_PER_HOUR; i++) {
            const k = await link(2);
            payAll(w, txid(100 + i), k.pkh);
            expect(await make(w, k, [txid(100 + i)])).toEqual({ ok: true });
        }
        const l = await link(2);
        payAll(w, txid(1), l.pkh);
        w.chain.payWhole(txid(2), [{ pkh: PROJECT, sats: FEE_SMALL_SATS }, { pkh: l.pkh[0]!, sats: 546 }], false);
        expect(await make(w, l, [txid(2), txid(1)])).toEqual({ refused: 'busy' });
        w.chain.payWhole(txid(2), [{ pkh: PROJECT, sats: FEE_SMALL_SATS }, { pkh: l.pkh[0]!, sats: 546 }]);
        expect(await make(w, l, [txid(2), txid(1)])).toEqual({ ok: true });
    });

    it('keeps the answer at busy where the others alone would be refused', async () => {
        const w = world({ paidFirst: true });
        const first = await link(2);
        payAll(w, txid(1), first.pkh);
        expect(await make(w, first, [txid(1)])).toEqual({ ok: true });
        // Another link naming that bound payment beside one the chain does not know: busy, not refused.
        const other = await link(2);
        const both = { ...other, body: { ...other.body, gifts: first.body.gifts } };
        expect(await make(w, both, [txid(9), txid(1)])).toEqual({ refused: 'busy' });
        // Without it, refused as before.
        expect(await make(w, both, [txid(1)])).toEqual({ refused: 'unfunded' });
    });

    it('is answered busy when it is all that was named, as before', async () => {
        const w = world({ paidFirst: true });
        const l = await link(2);
        payAll(w, txid(1), l.pkh, 0, false);
        expect(await make(w, l, [txid(1)])).toEqual({ refused: 'busy' });
        expect(await make(w, l, [txid(7)])).toEqual({ refused: 'busy' });
        expect(w.store.rows.size).toBe(0);
    });

    it('reads no place in its stead: gifts it would leave to be read at their places keep the answer at busy', async () => {
        const w = world({ paidFirst: true });
        const l = await link(13);
        const ids = Array.from({ length: 11 }, (_, i) => txid(i + 1));
        ids.forEach((id, i) => payAll(w, id, [l.pkh[i]!]));
        w.chain.fund(l.pkh.slice(11));
        expect(await make(w, l, [...ids, txid(99)])).toEqual({ refused: 'busy' });
        expect(w.chain.reads).toBe(0);
    });
});
