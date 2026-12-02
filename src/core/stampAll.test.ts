import { describe, expect, it } from 'vitest';
import { toHex } from 'ecash-lib';
import { STAMP_ALL_ACTION, STAMP_ALL_MAX_OUTPUTS, batchStampScript, entitlement, isStamp, stampAllOpReturnRaw, stampAllScript, stampScript, stampedIn } from './stamp';
import type { WrapperOffer } from './stamp';
import { FLOOR_SATS, PAST_MAX } from './limits';
import { createDemoChain } from './chain/demo';
import type { TxDetail } from './types';
import { T_2027, plainGift } from './testkit';
import { lockedPlace } from './lock';

const pkg = plainGift(new Uint8Array(16).fill(1));
const other = plainGift(new Uint8Array(16).fill(2));
const maker = plainGift(new Uint8Array(16).fill(3));
const giver = plainGift(new Uint8Array(16).fill(4));
const stranger = plainGift(new Uint8Array(16).fill(8));
const p2pkh = (pkh: Uint8Array) => `76a914${toHex(pkh)}88ac`;
const offer: WrapperOffer = { sats: 50_000n, payTo: maker.address };
const all = (wrapper = 'mecha') => toHex(stampAllScript(wrapper).bytecode);
/** `n` other gifts, each a fresh key. */
const gifts = (n: number) => Array.from({ length: n }, (_, i) => plainGift(Uint8Array.from({ length: 16 }, (_, k) => (k === 0 ? 100 : k === 1 ? i : 7))));

/**
 * A 0x12 transaction as Cashtab sends a BIP21 request with `op_return_raw`: the marker at output 0, then the addresses
 * in the order of the request (the gifts, the maker last), then the wallet's change.
 */
const pay = (o: { gift?: bigint; more?: number; price?: bigint; payTo?: Uint8Array; from?: string[]; wrapper?: string; height?: number; extra?: TxDetail['outputs'] } = {}): TxDetail => ({
    inputs: o.from ?? [p2pkh(giver.pkh)],
    outputs: [
        { sats: 0n, script: all(o.wrapper) },
        { sats: o.gift ?? FLOOR_SATS, script: p2pkh(pkg.pkh) },
        ...gifts(o.more ?? 0).map(g => ({ sats: 2_000n, script: p2pkh(g.pkh) })),
        { sats: o.price ?? 50_000n, script: p2pkh(o.payTo ?? maker.pkh) },
        { sats: 1_234_567n, script: p2pkh(giver.pkh) },
        ...(o.extra ?? []),
    ],
    ...(o.height === undefined ? {} : { height: o.height }),
});
const plainPay = (sats: bigint, height?: number, from = giver.pkh): TxDetail => ({ inputs: [p2pkh(from)], outputs: [{ sats, script: p2pkh(pkg.pkh) }, { sats: 9_999n, script: p2pkh(from) }], ...(height === undefined ? {} : { height }) });

describe('a stamp for every gift a transaction funds first (0x12)', () => {
    it('the marker is exactly egif 0012 and the wrapper id, nothing else', () => {
        expect(STAMP_ALL_ACTION).toBe(0x12);
        expect(STAMP_ALL_MAX_OUTPUTS).toBe(103);
        expect(all()).toBe('6a' + '04' + '45474946' + '02' + '0012' + '05' + '6d65636861');
        expect(stampAllOpReturnRaw('mecha')).toBe('0445474946020012056d65636861');
        // Cashtab's rules for op_return_raw; the longest id is 33 bytes.
        expect(stampAllOpReturnRaw('x'.repeat(24)).length / 2).toBe(33);
        expect(stampAllOpReturnRaw('mecha').startsWith('6a')).toBe(false);
        for (const bad of ['Mecha', '', 'x'.repeat(25), 'me cha', 5 as unknown as string]) expect(() => stampAllScript(bad)).toThrow();
    });

    it('stamps a gift paid the floor by its original funding; one sat under the floor does not', () => {
        expect(isStamp(pay(), 'mecha', pkg.place, offer, true)).toBe(true);
        expect(isStamp(pay({ gift: FLOOR_SATS - 1n }), 'mecha', pkg.place, offer, true)).toBe(false);
        // A gift the transaction does not pay at all.
        expect(isStamp(pay(), 'mecha', other.place, offer, true)).toBe(false);
        // Not known to be the original funding: never, whatever it pays.
        expect(isStamp(pay(), 'mecha', pkg.place, offer)).toBe(false);
        expect(isStamp(pay(), 'mecha', pkg.place, offer, false)).toBe(false);
    });

    it('a transaction of 103 outputs stamps; 104 does not', () => {
        // marker + gift + price + change = 4; 99 more gifts make 103.
        const at = pay({ more: 99 });
        expect(at.outputs.length).toBe(103);
        expect(isStamp(at, 'mecha', pkg.place, offer, true)).toBe(true);
        const over = pay({ more: 100 });
        expect(over.outputs.length).toBe(104);
        expect(isStamp(over, 'mecha', pkg.place, offer, true)).toBe(false);
    });

    it('a tx in the shape Cashtab sends for 45 gifts stamps every one of them', () => {
        const forty = [pkg, ...gifts(44)];
        const tx: TxDetail = {
            inputs: [p2pkh(giver.pkh), p2pkh(giver.pkh)],
            outputs: [{ sats: 0n, script: all() }, ...forty.map((g, i) => ({ sats: 1_000n + BigInt(i), script: p2pkh(g.pkh) })), { sats: 50_000n, script: p2pkh(maker.pkh) }, { sats: 77_777n, script: p2pkh(giver.pkh) }],
            height: 900_000,
        };
        expect(tx.outputs.length).toBe(48);
        for (const g of forty) expect(isStamp(tx, 'mecha', g.place, offer, true), g.address).toBe(true);
        expect(isStamp(tx, 'mecha', other.place, offer, true)).toBe(false);
    });

    it('never stamps when the maker is the gift, pays itself, an input is unknown, the price or address is wrong, or there are two data outputs', () => {
        // The maker's address is the gift's: the "price" comes back to whoever opens it.
        expect(isStamp(pay({ payTo: pkg.pkh, price: 50_000n }), 'mecha', pkg.place, { sats: 50_000n, payTo: pkg.address }, true)).toBe(false);
        expect(isStamp(pay(), 'mecha', pkg.place, { sats: 1_000n, payTo: pkg.address }, true)).toBe(false);
        // The maker spending to itself, or an input of unknown origin.
        expect(isStamp(pay({ from: [p2pkh(maker.pkh)] }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ from: [p2pkh(giver.pkh), p2pkh(maker.pkh)] }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ from: [p2pkh(giver.pkh), ''] }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ from: [] }), 'mecha', pkg.place, offer, true)).toBe(false);
        // Short, or to someone else.
        expect(isStamp(pay({ price: 49_999n }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ payTo: other.pkh }), 'mecha', pkg.place, offer, true)).toBe(false);
        // A second data output, whatever it is.
        expect(isStamp(pay({ extra: [{ sats: 0n, script: all() }] }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ extra: [{ sats: 0n, script: toHex(stampScript('mecha', pkg.pkh).bytecode) }] }), 'mecha', pkg.place, offer, true)).toBe(false);
    });

    it('only the marker written exactly as this page writes it: another wrapper, a prefix, or a trailing byte is refused', () => {
        expect(isStamp(pay({ wrapper: 'me' }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ wrapper: 'mecha' }), 'me', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay(), 'signal', pkg.place, offer, true)).toBe(false);
        const tx = pay();
        const swap = (script: string): TxDetail => ({ ...tx, outputs: [{ sats: 0n, script }, ...tx.outputs.slice(1)] });
        expect(isStamp(swap(all() + '00'), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(swap(all().replace('0012', '0013')), 'mecha', pkg.place, offer, true)).toBe(false);
        // The same bytes in capitals are the same script.
        expect(isStamp(swap(all().toUpperCase()), 'mecha', pkg.place, offer, true)).toBe(true);
    });

    it('an earlier price counts by its height, and one in no block yet is "waiting", as for 0x10', async () => {
        const oldMaker = plainGift(new Uint8Array(16).fill(5));
        const changed: WrapperOffer = { sats: 80_000n, payTo: maker.address, earlier: [{ sats: 50_000n, payTo: oldMaker.address, until: 900_000 }] };
        expect(isStamp(pay({ payTo: oldMaker.pkh, height: 900_000 }), 'mecha', pkg.place, changed, true)).toBe(true);
        expect(isStamp(pay({ payTo: oldMaker.pkh, height: 900_001 }), 'mecha', pkg.place, changed, true)).toBe(false);
        expect(isStamp(pay({ payTo: oldMaker.pkh }), 'mecha', pkg.place, changed, true)).toBe(false);
        const chain = createDemoChain();
        chain.fund(pkg.address, FLOOR_SATS, { tx: pay({ payTo: oldMaker.pkh }) });
        expect(await entitlement({ chain, coins: (await chain.read(pkg.address)).coins, wrapper: 'mecha', place: pkg.place, offer: changed })).toBe('unknown');
    });

    it('a timed gift is looked for under its own `a914…87` script', () => {
        const timed = lockedPlace(pkg, T_2027);
        const tx: TxDetail = { inputs: [p2pkh(giver.pkh)], outputs: [{ sats: 0n, script: all() }, { sats: 2_000n, script: timed.script }, { sats: 50_000n, script: p2pkh(maker.pkh) }] };
        expect(isStamp(tx, 'mecha', timed, offer, true)).toBe(true);
        expect(isStamp(tx, 'mecha', pkg.place, offer, true)).toBe(false);
    });
});

describe('0x12 is read only as the original funding', () => {
    const ask = async (chain: ReturnType<typeof createDemoChain>) => entitlement({ chain, coins: (await chain.read(pkg.address)).coins, wrapper: 'mecha', place: pkg.place, offer });

    it('a funded gift: the oldest XEC coin carries it, and later dust does not hide it', async () => {
        const chain = createDemoChain();
        chain.fund(pkg.address, FLOOR_SATS, { tx: pay({ height: 900_000 }), height: 900_000 });
        chain.fund(pkg.address, 5_000n, { tx: plainPay(5_000n, 900_001, stranger.pkh), height: 900_001 });
        expect(await ask(chain)).toBe('paid');
    });

    it('a funded gift: a later 0x12 top-up, or a stranger\'s later 0x12 send, never stamps it', async () => {
        const topUp = createDemoChain();
        topUp.fund(pkg.address, 8_888n, { tx: plainPay(8_888n, 900_000), height: 900_000 });
        topUp.fund(pkg.address, FLOOR_SATS, { tx: pay({ height: 900_001 }), height: 900_001 });
        expect(await ask(topUp)).toBe('unpaid');
        const late = createDemoChain();
        late.fund(pkg.address, 8_888n, { tx: plainPay(8_888n, 900_000), height: 900_000 });
        late.fund(pkg.address, 2_000_000n, { tx: pay({ gift: 2_000_000n, from: [p2pkh(stranger.pkh)] }) });
        expect(await ask(late)).toBe('unpaid');
        // A later 0x10 "pay later" still stamps, as before.
        const later = createDemoChain();
        later.fund(pkg.address, 8_888n, { tx: plainPay(8_888n, 900_000), height: 900_000 });
        later.fund(pkg.address, 546n, { tx: { inputs: [p2pkh(giver.pkh)], outputs: [{ sats: 0n, script: toHex(stampScript('mecha', pkg.pkh).bytecode) }, { sats: 546n, script: p2pkh(pkg.pkh) }, { sats: 50_000n, script: p2pkh(maker.pkh) }] } });
        expect(await ask(later)).toBe('paid');
    });

    it('a 0x12 funding and a larger plain payment in the same block (or both in none): paid funded and taken; a 0x12 a block later is not', async () => {
        for (const h of [900_000, undefined]) {
            const chain = createDemoChain();
            chain.fund(pkg.address, FLOOR_SATS, { tx: pay({ height: h }), ...(h === undefined ? {} : { height: h }) });
            chain.fund(pkg.address, 5_000_000n, { tx: plainPay(5_000_000n, h, stranger.pkh), ...(h === undefined ? {} : { height: h }) });
            // The larger coin sorts first; the 0x12 is still of the funding's block.
            expect((await chain.read(pkg.address)).coins.find(c => c.sats === 5_000_000n)).toBeDefined();
            expect(await ask(chain), String(h)).toBe('paid');
            expect(stampedIn(await chain.past!(pkg.address), 'mecha', pkg.place, offer), String(h)).toBe(true);
        }
        const later = createDemoChain();
        later.fund(pkg.address, 5_000_000n, { tx: plainPay(5_000_000n, 900_000, stranger.pkh), height: 900_000 });
        later.fund(pkg.address, FLOOR_SATS, { tx: pay({ height: 900_001 }), height: 900_001 });
        expect(await ask(later)).toBe('unpaid');
        expect(stampedIn(await later.past!(pkg.address), 'mecha', pkg.place, offer)).toBe(false);
        // Confirmed funding, 0x12 in no block yet: later.
        const pending = createDemoChain();
        pending.fund(pkg.address, 8_888n, { tx: plainPay(8_888n, 900_000), height: 900_000 });
        pending.fund(pkg.address, FLOOR_SATS, { tx: pay() });
        expect(await ask(pending)).toBe('unpaid');
    });

    it('a token coin is never the original funding: with no XEC coin left, a 0x12 behind a token coin does not stamp', async () => {
        const chain = createDemoChain();
        chain.fund(pkg.address, 546n, { token: true, tx: pay({ height: 900_000 }), height: 900_000 });
        expect(await ask(chain)).toBe('unpaid');
    });

    it('a taken gift: the history\'s 0x12 counts when no payment of the floor is in an earlier block; a tie in one block counts', () => {
        // Newest first, as `past` answers.
        expect(stampedIn([pay({ height: 900_000 })], 'mecha', pkg.place, offer)).toBe(true);
        expect(stampedIn([plainPay(5_000n, 900_003), pay({ height: 900_000 })], 'mecha', pkg.place, offer)).toBe(true);
        expect(stampedIn([plainPay(5_000n), pay({ height: 900_000 })], 'mecha', pkg.place, offer)).toBe(true);
        expect(stampedIn([pay({ height: 900_000 }), plainPay(5_000n, 900_000)], 'mecha', pkg.place, offer)).toBe(true);
        // Unconfirmed alone: it is the first.
        expect(stampedIn([pay()], 'mecha', pkg.place, offer)).toBe(true);
        // Dust under the floor in an earlier block is no funding.
        expect(stampedIn([pay({ height: 900_001 }), plainPay(FLOOR_SATS - 1n, 900_000)], 'mecha', pkg.place, offer)).toBe(true);
    });

    it('a taken gift: a later 0x12 top-up or stranger\'s send never stamps it; nor does any 0x12 in a full page of history', () => {
        expect(stampedIn([pay({ height: 900_001 }), plainPay(8_888n, 900_000)], 'mecha', pkg.place, offer)).toBe(false);
        expect(stampedIn([pay({ from: [p2pkh(stranger.pkh)] }), plainPay(8_888n, 900_000)], 'mecha', pkg.place, offer)).toBe(false);
        // A full page may have lost the original funding.
        const page = [pay({ height: 900_000 }), ...Array.from({ length: PAST_MAX - 1 }, () => plainPay(FLOOR_SATS - 1n, 900_100))];
        expect(page.length).toBe(PAST_MAX);
        expect(stampedIn(page, 'mecha', pkg.place, offer)).toBe(false);
        expect(stampedIn(page.slice(0, -1), 'mecha', pkg.place, offer)).toBe(true);
        // Junk never throws.
        expect(stampedIn(null, 'mecha', pkg.place, offer)).toBe(false);
        expect(stampedIn([null, undefined, { inputs: [], outputs: [] }], 'mecha', pkg.place, offer)).toBe(false);
    });

    it('0x10 and 0x11 in a history are read as before: in any place, behind any earlier funding, and in a full page', () => {
        const single: TxDetail = { inputs: [p2pkh(giver.pkh)], outputs: [{ sats: 0n, script: toHex(stampScript('mecha', pkg.pkh).bytecode) }, { sats: 546n, script: p2pkh(pkg.pkh) }, { sats: 50_000n, script: p2pkh(maker.pkh) }], height: 900_005 };
        const batch: TxDetail = { inputs: [p2pkh(giver.pkh)], outputs: [{ sats: 0n, script: toHex(batchStampScript('mecha', [pkg.pkh, other.pkh]).bytecode) }, { sats: 2_000n, script: p2pkh(pkg.pkh) }, { sats: 2_000n, script: p2pkh(other.pkh) }, { sats: 50_000n, script: p2pkh(maker.pkh) }], height: 900_005 };
        const filler = Array.from({ length: PAST_MAX - 2 }, () => plainPay(FLOOR_SATS - 1n, 900_100));
        for (const tx of [single, batch]) {
            expect(stampedIn([tx, plainPay(8_888n, 900_000)], 'mecha', pkg.place, offer)).toBe(true);
            expect(stampedIn([...filler, tx, plainPay(8_888n, 900_000)], 'mecha', pkg.place, offer)).toBe(true);
            expect(isStamp(tx, 'mecha', pkg.place, offer)).toBe(true);
        }
    });
});
