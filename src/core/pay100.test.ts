/*
 * One payment for 100 gifts (step 4b, P1 of the one-payment plan's revision). A paid 0x12 payment of 100 gifts has
 * no spare output: the marker, 100 gifts, the price and the wallet's change are 103, exactly `STAMP_ALL_MAX_OUTPUTS`.
 * Here the real fund-all request (`batchFundLinks`) for a package of 100, dressed in the cheapest paid wrapper of the
 * price table, is turned into a signed transaction by ecash-lib's own TxBuilder the way a wallet does it (the marker
 * first, every address and amount in the order of the request, one change output the builder fills or drops), and
 * the transaction is then read by the receiver's own stamp reader.
 *
 * What this cannot prove: what a real Cashtab build does with the request. Cashtab is not here; this follows the
 * order a real Cashtab wallet was seen to keep (`bip21.ts`). The owner's real-money check covers the wallet itself.
 */
import { describe, expect, it } from 'vitest';
import { ALL_BIP143, P2PKHSignatory, Script, TxBuilder, fromHex, toHex } from 'ecash-lib';
import type { Tx } from 'ecash-lib';
import { batchFundLinks, feeFundLinks } from './bip21';
import { PROJECT_ADDRESS } from './project';
import { STAMP_ALL_MAX_OUTPUTS, entitlement, isStamp, stampAllOpReturnRaw } from './stamp';
import type { WrapperOffer } from './stamp';
import { DUST_SATS, FEE_PER_KB, FLOOR_SATS, GIFTS_MAX, PAY_MAX } from './limits';
import { parseEcashAddress } from './address';
import { createDemoChain } from './chain/demo';
import { plainGift } from './testkit';
import type { TxDetail } from './types';
import { WRAPPERS } from '../wrappers';
import { offerOf } from '../wrappers/meta';

const secret = Uint8Array.from({ length: 16 }, (_, i) => 31 + i * 5);
const giver = plainGift(new Uint8Array(16).fill(250));
const keys = (n: number) => Array.from({ length: n }, (_, i) => plainGift(secret, i));

/** The cheapest paid wrapper of the price table that ships with the page (the shortest id among those at its price). */
function cheapest(): { wrapper: string; offer: WrapperOffer } {
    const paid = WRAPPERS.map(w => ({ wrapper: w.id, o: offerOf(w) })).flatMap(x => (x.o.kind === 'paid' ? [{ wrapper: x.wrapper, offer: { sats: x.o.sats, payTo: x.o.payTo } }] : []));
    paid.sort((a, b) => (a.offer.sats === b.offer.sats ? a.wrapper.length - b.wrapper.length || (a.wrapper < b.wrapper ? -1 : 1) : a.offer.sats < b.offer.sats ? -1 : 1));
    return paid[0]!;
}

/** "20.00" (XEC, as a BIP21 amount is written) to sats. */
function sats(amount: string): bigint {
    expect(amount).toMatch(/^\d+\.\d\d$/);
    return BigInt(amount.replace('.', ''));
}

/**
 * What a wallet asks its builder for, from a request: an OP_RETURN of `op_return_raw` first, then each address with
 * its amount in the order of the request.
 */
function outputsOf(bip21: string): { sats: bigint; script: Script }[] {
    const [head, query] = bip21.split('?') as [string, string];
    const out: { sats: bigint; script: Script }[] = [];
    let to = head;
    for (const kv of query.split('&')) {
        const [k, v] = kv.split('=') as [string, string];
        if (k === 'op_return_raw') out.unshift({ sats: 0n, script: new Script(fromHex('6a' + v)) });
        else if (k === 'addr') to = v;
        else if (k === 'amount') {
            const a = parseEcashAddress(to);
            expect(a?.type).toBe('p2pkh');
            out.push({ sats: sats(v), script: Script.p2pkh(a!.hash) });
        } else throw new Error(`unexpected ${k}`);
    }
    return out;
}

/** Signs the request with one coin of the giver's: the builder adds the change, or drops it under dust. */
function send(bip21: string, coin: bigint, extra: { sats: bigint; script: Script }[] = []): Tx {
    return new TxBuilder({
        inputs: [{ input: { prevOut: { txid: '77'.repeat(32), outIdx: 1 }, signData: { sats: coin, outputScript: Script.p2pkh(giver.pkh) } }, signatory: P2PKHSignatory(giver.sk, giver.pk, ALL_BIP143) }],
        outputs: [...outputsOf(bip21), ...extra, Script.p2pkh(giver.pkh)],
    }).sign({ feePerKb: FEE_PER_KB, dustSats: DUST_SATS });
}

/** The transaction as the chain reader hands it to the stamp reader. */
const detailOf = (tx: Tx, height?: number): TxDetail => ({
    inputs: [toHex(Script.p2pkh(giver.pkh).bytecode)],
    outputs: tx.outputs.map(o => ({ sats: o.sats, script: toHex(o.script.bytecode) })),
    ...(height === undefined ? {} : { height }),
});

const total = (bip21: string): bigint => outputsOf(bip21).reduce((a, o) => a + o.sats, 0n);

describe('one paid payment of 100 gifts, built by ecash-lib as a wallet builds it', () => {
    it('the limits leave room: 100 gifts, the marker, the price and the change fit the 0x12 cap', () => {
        expect(GIFTS_MAX).toBe(100);
        expect(PAY_MAX).toBe(GIFTS_MAX);
        expect(STAMP_ALL_MAX_OUTPUTS).toBe(103);
        // The invariant this whole step rests on: never raise PAY_MAX past it.
        expect(PAY_MAX + 3).toBeLessThanOrEqual(STAMP_ALL_MAX_OUTPUTS);
    });

    it('103 outputs with change, 102 when the change is under dust; every gift is stamped, by isStamp and by the receiver\'s lookup', async () => {
        const { wrapper, offer } = cheapest();
        expect(offer.sats).toBe(500_000n);
        const k = keys(100);
        const l = batchFundLinks({ gifts: k.map((g, i) => ({ place: g.place, sats: FLOOR_SATS + BigInt(i) })), paid: { wrapper, offer } });
        expect(l.bip21).toContain(`op_return_raw=${stampAllOpReturnRaw(wrapper)}&`);

        // With change: 1 + 100 + 1 + 1.
        const withChange = send(l.bip21, total(l.bip21) + 100_000n);
        expect(withChange.outputs.length).toBe(103);
        // Without: a coin that leaves less than dust after the fee.
        const fee = total(l.bip21) + 100_000n - withChange.outputs.reduce((a, o) => a + o.sats, 0n);
        const noChange = send(l.bip21, total(l.bip21) + fee + 100n);
        expect(noChange.outputs.length).toBe(102);
        // The order the request asked for: the marker, the gifts, the price (and the change).
        for (const tx of [withChange, noChange]) {
            expect(toHex(tx.outputs[0]!.script.bytecode)).toBe('6a' + stampAllOpReturnRaw(wrapper));
            k.forEach((g, i) => expect(toHex(tx.outputs[1 + i]!.script.bytecode)).toBe(toHex(Script.p2pkh(g.pkh).bytecode)));
            expect(tx.outputs[101]!.sats).toBe(offer.sats);
        }

        for (const tx of [withChange, noChange]) {
            const d = detailOf(tx, 900_000);
            for (const g of k) expect(isStamp(d, wrapper, g.place, offer, true), g.address).toBe(true);
        }

        // The receiver's lookup, against a chain that holds the transaction: each gift is paid.
        const chain = createDemoChain();
        const txid = 'ab'.repeat(32);
        const d = detailOf(withChange, 900_000);
        k.forEach((g, i) => chain.fund(g.address, FLOOR_SATS + BigInt(i), { tx: d, txid, outIdx: 1 + i, height: 900_000 }));
        for (const g of [k[0]!, k[1]!, k[49]!, k[98]!, k[99]!]) {
            expect(await entitlement({ chain, coins: (await chain.read(g.address)).coins, wrapper, place: g.place, offer }), g.address).toBe('paid');
        }
    });

    it('104 outputs: the stamp reader refuses every gift of it', () => {
        const { wrapper, offer } = cheapest();
        const k = keys(100);
        const l = batchFundLinks({ gifts: k.map(g => ({ place: g.place, sats: FLOOR_SATS })), paid: { wrapper, offer } });
        const over = send(l.bip21, total(l.bip21) + 100_000n, [{ sats: FLOOR_SATS, script: Script.p2pkh(plainGift(secret, 100).pkh) }]);
        expect(over.outputs.length).toBe(104);
        const d = detailOf(over, 900_000);
        for (const g of k) expect(isStamp(d, wrapper, g.place, offer, true), g.address).toBe(false);
    });

    it('101 gifts: the request builder refuses, paid or free', () => {
        const { wrapper, offer } = cheapest();
        const gifts = keys(101).map(g => ({ place: g.place, sats: FLOOR_SATS }));
        expect(() => batchFundLinks({ gifts, paid: { wrapper, offer } })).toThrow();
        expect(() => batchFundLinks({ gifts })).toThrow();
    });

    it('free, 100 gifts: no marker and no price, 101 outputs with change and 100 without; nothing is stamped', () => {
        const { wrapper, offer } = cheapest();
        const k = keys(100);
        const l = batchFundLinks({ gifts: k.map(g => ({ place: g.place, sats: 2_000n })) });
        expect(l.bip21).not.toContain('op_return_raw');
        const withChange = send(l.bip21, total(l.bip21) + 100_000n);
        expect(withChange.outputs.length).toBe(101);
        const fee = total(l.bip21) + 100_000n - withChange.outputs.reduce((a, o) => a + o.sats, 0n);
        expect(send(l.bip21, total(l.bip21) + fee + 100n).outputs.length).toBe(100);
        k.forEach((g, i) => expect(toHex(withChange.outputs[i]!.script.bytecode)).toBe(toHex(Script.p2pkh(g.pkh).bytecode)));
        expect(isStamp(detailOf(withChange), wrapper, k[0]!.place, offer, true)).toBe(false);
    });
});

describe("one paid payment of 100 gifts with the guard's fee", () => {
    const FEE = 1_000_000n;

    it('pays the price and the fee in one output: still 103 outputs at the most, and every gift is stamped', () => {
        const { wrapper, offer } = cheapest();
        expect(offer.payTo).toBe(PROJECT_ADDRESS);
        const k = keys(100);
        const l = batchFundLinks({ gifts: k.map(g => ({ place: g.place, sats: FLOOR_SATS })), paid: { wrapper, offer }, fee: FEE });
        expect(outputsOf(l.bip21)).toHaveLength(102);
        const tx = send(l.bip21, total(l.bip21) + 100_000n);
        expect(tx.outputs.length).toBe(103);
        expect(tx.outputs[101]!.sats).toBe(offer.sats + FEE);
        const d = detailOf(tx, 900_000);
        for (const g of k) expect(isStamp(d, wrapper, g.place, offer, true), g.address).toBe(true);
        // The same address is never asked twice.
        expect(l.bip21.split(PROJECT_ADDRESS).length - 1).toBe(1);
    });

    it('with a free wrapper, the fee is one output right after the first gift', () => {
        const k = keys(3);
        const l = batchFundLinks({ gifts: k.map(g => ({ place: g.place, sats: FLOOR_SATS })), fee: FEE });
        const outs = outputsOf(l.bip21);
        expect(outs).toHaveLength(4);
        expect(toHex(outs[1]!.script.bytecode)).toBe(toHex(Script.p2pkh(parseEcashAddress(PROJECT_ADDRESS)!.hash).bytecode));
        expect(outs[1]!.sats).toBe(FEE);
        // No fee: the request is what it always was.
        expect(batchFundLinks({ gifts: k.map(g => ({ place: g.place, sats: FLOOR_SATS })), fee: 0n }).bip21).toBe(batchFundLinks({ gifts: k.map(g => ({ place: g.place, sats: FLOOR_SATS })) }).bip21);
        expect(() => batchFundLinks({ gifts: k.map(g => ({ place: g.place, sats: FLOOR_SATS })), fee: DUST_SATS - 1n })).toThrow();
        expect(() => batchFundLinks({ gifts: k.map(g => ({ place: g.place, sats: FLOOR_SATS })), fee: -1n })).toThrow();
    });

    it('the fee alone: the project its amount, in XEC with two decimals, and a few satoshis to the first gift', () => {
        const g = keys(1)[0]!;
        const l = feeFundLinks({ fee: FEE, place: g.place });
        expect(l.bip21).toBe(`${PROJECT_ADDRESS}?amount=10000.00&addr=${g.address}&amount=5.46`);
        expect(() => feeFundLinks({ fee: DUST_SATS - 1n, place: g.place })).toThrow();
    });
});
