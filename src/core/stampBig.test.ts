/*
 * The stamp of a big link (0x13) and its one payment request (`bigFundLinks`). 0x13 is 0x12 word for word with the
 * output cap of a big link; 0x10 to 0x12 are read exactly as before.
 */
import { describe, expect, it } from 'vitest';
import { toHex } from 'ecash-lib';
import { batchFundLinks } from './bip21';
import { bigFundLinks, stampBigOpReturnRaw } from './bigFund';
import { BIG_GIFTS_MAX, FLOOR_SATS, PAY_MAX } from './limits';
import { STAMP_ALL_MAX_OUTPUTS, STAMP_BIG_ACTION, STAMP_BIG_MAX_OUTPUTS, isStamp, stampAllOpReturnRaw, stampAllScript, stampedIn } from './stamp';
import type { WrapperOffer } from './stamp';
import { plainGift } from './testkit';
import { PROJECT_ADDRESS } from './project';
import type { TxDetail } from './types';

const pkg = plainGift(new Uint8Array(16).fill(1));
const maker = plainGift(new Uint8Array(16).fill(3));
const giver = plainGift(new Uint8Array(16).fill(4));
const p2pkh = (pkh: Uint8Array) => `76a914${toHex(pkh)}88ac`;
const offer: WrapperOffer = { sats: 50_000n, payTo: maker.address };
const big = (wrapper = 'mecha') => toHex(stampAllScript(wrapper, STAMP_BIG_ACTION).bytecode);
const all = (wrapper = 'mecha') => toHex(stampAllScript(wrapper).bytecode);
/** `n` gifts, each a fresh key. */
const gifts = (n: number) => Array.from({ length: n }, (_, i) => plainGift(Uint8Array.from({ length: 16 }, (_, k) => (k === 0 ? 100 : k === 1 ? i >> 8 : k === 2 ? i & 255 : 7))));
const others = gifts(1000);

/** A transaction as the request of a big link asks: the marker, the first gift, the price, the other gifts, the change. */
const pay = (o: { more?: number; marker?: string; price?: bigint } = {}): TxDetail => ({
    inputs: [p2pkh(giver.pkh)],
    outputs: [
        { sats: 0n, script: o.marker ?? big() },
        { sats: FLOOR_SATS, script: p2pkh(pkg.pkh) },
        { sats: o.price ?? 50_000n, script: p2pkh(maker.pkh) },
        ...others.slice(0, o.more ?? 0).map(g => ({ sats: 1_000n, script: p2pkh(g.pkh) })),
        { sats: 1_234_567n, script: p2pkh(giver.pkh) },
    ],
});

describe('the stamp of a big link (0x13)', () => {
    it('the marker is exactly egif 0013 and the wrapper id: golden bytes', () => {
        expect(STAMP_BIG_ACTION).toBe(0x13);
        expect(STAMP_BIG_MAX_OUTPUTS).toBe(1003);
        expect(big()).toBe('6a' + '04' + '45474946' + '02' + '0013' + '05' + '6d65636861');
        expect(stampBigOpReturnRaw('mecha')).toBe('0445474946020013056d65636861');
        expect(stampBigOpReturnRaw('mecha').startsWith('6a')).toBe(false);
        // The 0x12 marker is what it always was.
        expect(stampAllOpReturnRaw('mecha')).toBe('0445474946020012056d65636861');
        for (const bad of ['Mecha', '', 'x'.repeat(25)]) expect(() => stampBigOpReturnRaw(bad)).toThrow();
    });

    it('a transaction of 1003 outputs stamps; 1004 does not', () => {
        // marker + gift + price + change = 4; 999 more gifts make 1003.
        const at = pay({ more: 999 });
        expect(at.outputs.length).toBe(1003);
        expect(isStamp(at, 'mecha', pkg.place, offer, true)).toBe(true);
        expect(isStamp(at, 'mecha', others[998]!.place, offer, true)).toBe(true);
        const over = pay({ more: 1000 });
        expect(over.outputs.length).toBe(1004);
        expect(isStamp(over, 'mecha', pkg.place, offer, true)).toBe(false);
    });

    it('0x12 keeps its cap of 103 outputs: the same transaction with its marker stamps up to 103 and no further', () => {
        expect(STAMP_ALL_MAX_OUTPUTS).toBe(103);
        expect(isStamp(pay({ more: 99, marker: all() }), 'mecha', pkg.place, offer, true)).toBe(true);
        expect(isStamp(pay({ more: 100, marker: all() }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ more: 999, marker: all() }), 'mecha', pkg.place, offer, true)).toBe(false);
    });

    it('by the rules of 0x12: the original funding only, a real gift, the price paid, the marker written exactly', () => {
        expect(isStamp(pay(), 'mecha', pkg.place, offer)).toBe(false);
        expect(isStamp(pay({ price: 49_999n }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ marker: big('me') }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ marker: big() + '00' }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay({ marker: big().replace('0013', '0014') }), 'mecha', pkg.place, offer, true)).toBe(false);
        expect(isStamp(pay(), 'mecha', plainGift(new Uint8Array(16).fill(9)).place, offer, true)).toBe(false);
        // A gift taken home: read from its history, as for 0x12.
        expect(stampedIn([pay({ more: 500 })], 'mecha', pkg.place, offer)).toBe(true);
        expect(stampedIn([pay({ more: 1000 })], 'mecha', pkg.place, offer)).toBe(false);
    });
});

describe('the payment request of a big link', () => {
    const list = (n: number, sats = 1_000n) => [pkg, ...others.slice(0, n - 1)].map(g => ({ place: g.place, sats }));
    const outputs = (bip21: string): string[] => bip21.split(/[?&]/).slice(1);

    it('paid: the marker, the first gift, the price right after it, then the other gifts in order', () => {
        const r = bigFundLinks({ gifts: list(101), paid: { wrapper: 'mecha', offer } });
        expect(r.bip21.startsWith(`${pkg.address}?amount=10.00&op_return_raw=${stampBigOpReturnRaw('mecha')}&addr=${maker.address}&amount=500.00&addr=${others[0]!.address}&amount=10.00`)).toBe(true);
        const parts = outputs(r.bip21);
        // The first gift's amount, the marker, the price, and two parts for each of the other hundred.
        expect(parts.length).toBe(1 + 1 + 2 + 2 * 100);
        expect(parts.at(-2)).toBe(`addr=${others[99]!.address}`);
        expect(r.web).toBe(`https://cashtab.com/#/send?bip21=${r.bip21}`);
        // The price is paid once.
        expect(r.bip21.split(maker.address).length - 1).toBe(1);
    });

    it('free: no marker and no price, the gifts in order', () => {
        const r = bigFundLinks({ gifts: list(150) });
        expect(r.bip21).not.toContain('op_return_raw');
        expect(r.bip21).not.toContain(maker.address);
        expect(r.bip21.startsWith(`${pkg.address}?amount=10.00&addr=${others[0]!.address}&amount=10.00`)).toBe(true);
        expect(outputs(r.bip21).length).toBe(1 + 2 * 149);
    });

    it("with the guard's fee: one output with the price when the project is paid, else one right after the first gift", () => {
        const fee = 10_000_000n;
        const project: WrapperOffer = { sats: 50_000n, payTo: PROJECT_ADDRESS };
        const paid = bigFundLinks({ gifts: list(BIG_GIFTS_MAX), paid: { wrapper: 'mecha', offer: project }, fee });
        expect(paid.bip21.startsWith(`${pkg.address}?amount=10.00&op_return_raw=${stampBigOpReturnRaw('mecha')}&addr=${PROJECT_ADDRESS}&amount=100500.00&addr=${others[0]!.address}`)).toBe(true);
        expect(paid.bip21.split(PROJECT_ADDRESS).length - 1).toBe(1);
        const free = bigFundLinks({ gifts: list(150), fee });
        expect(free.bip21.startsWith(`${pkg.address}?amount=10.00&addr=${PROJECT_ADDRESS}&amount=100000.00&addr=${others[0]!.address}`)).toBe(true);
        expect(outputs(free.bip21).length).toBe(1 + 2 + 2 * 149);
        // A price paid elsewhere and a fee: one output more, which the largest link has no room for.
        expect(() => bigFundLinks({ gifts: list(BIG_GIFTS_MAX), paid: { wrapper: 'mecha', offer }, fee })).toThrow();
    });

    it('takes 101 to a thousand gifts, and the largest fits the stamp with the price and change', () => {
        expect(() => bigFundLinks({ gifts: list(PAY_MAX) })).toThrow();
        expect(() => bigFundLinks({ gifts: list(BIG_GIFTS_MAX + 1) })).toThrow();
        expect(() => bigFundLinks({ gifts: list(PAY_MAX + 1) })).not.toThrow();
        const r = bigFundLinks({ gifts: list(BIG_GIFTS_MAX), paid: { wrapper: 'x'.repeat(24), offer } });
        // marker + gifts + price + change
        expect(1 + BIG_GIFTS_MAX + 1 + 1).toBe(STAMP_BIG_MAX_OUTPUTS);
        expect(r.bip21.length).toBeLessThan(80_000);
        // A batch of up to a hundred is not made this way, and a big one not the other way.
        expect(() => batchFundLinks({ gifts: list(PAY_MAX + 1) })).toThrow();
    });

    it('refuses a gift under the floor, a place twice, the maker as a gift, and a bad offer', () => {
        const l = list(120);
        expect(() => bigFundLinks({ gifts: l.map((g, i) => (i === 7 ? { ...g, sats: FLOOR_SATS - 1n } : g)) })).toThrow('floor');
        expect(() => bigFundLinks({ gifts: l.map((g, i) => (i === 7 ? l[3]! : g)) })).toThrow('twice');
        expect(() => bigFundLinks({ gifts: l, paid: { wrapper: 'mecha', offer: { sats: 50_000n, payTo: pkg.address } } })).toThrow('package');
        expect(() => bigFundLinks({ gifts: l, paid: { wrapper: 'mecha', offer: { sats: 50_000n, payTo: 'ecash:nothing' } } })).toThrow('offer');
        expect(() => bigFundLinks({ gifts: l, paid: { wrapper: 'Mecha', offer } })).toThrow();
    });
});
