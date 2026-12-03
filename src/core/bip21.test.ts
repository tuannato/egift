import { describe, expect, it } from 'vitest';
import { Address } from 'ecash-lib';
import { batchFundLinks, batchTokenFundLinks, bip21Amount, fundLinks } from './bip21';
import { CAP_SATS, FLOOR_SATS, PAY_MAX } from './limits';
import { batchOpReturnRaw, stampAllOpReturnRaw } from './stamp';
import { T_2027, placeAt, plainGift } from './testkit';
import { tokenFundLinks } from './bip21';
import { lockedPlace, placeOfHash } from './lock';

const gift = plainGift(new Uint8Array(16));
const address = gift.address;
const place = gift.place;

describe('bip21Amount', () => {
    it('bip21-amounts-are-xec-with-two-decimals-and-no-grouping', () => {
        expect(bip21Amount(1000n)).toBe('10.00');
        expect(bip21Amount(546n)).toBe('5.46');
        expect(bip21Amount(123456789n)).toBe('1234567.89');
        expect(bip21Amount(1n)).toBe('0.01');
        expect(bip21Amount(10n)).toBe('0.10');
        expect(bip21Amount(100n)).toBe('1.00');
        expect(bip21Amount(100_000_000n)).toBe('1000000.00');
        expect(bip21Amount(2_100_000_000_000_000n)).toBe('21000000000000.00');
        for (let s = 1n; s < 5000n; s += 7n) {
            const a = bip21Amount(s);
            expect(a).toMatch(/^(0|[1-9][0-9]*)\.[0-9]{2}$/);
            // Read back as XEC -> sats: the unit is XEC, not sats.
            const [w, f] = a.split('.');
            expect(BigInt(w!) * 100n + BigInt(f!)).toBe(s);
        }
    });

    it('refuses zero and negatives', () => {
        expect(() => bip21Amount(0n)).toThrow();
        expect(() => bip21Amount(-1n)).toThrow();
    });
});

describe('fundLinks', () => {
    it('every-fund-link-has-a-cashtab-web-road-without-b', () => {
        for (const sats of [FLOOR_SATS, 1234n * 100n + 56n, CAP_SATS]) {
            const l = fundLinks(place, sats);
            expect(l.bip21).toBe(`${address}?amount=${bip21Amount(sats)}`);
            expect(l.web).toBe(`https://cashtab.com/#/send?bip21=${l.bip21}`);
            expect(l.web).not.toMatch(/[?&]b=/);
            expect(l.web).not.toContain('%');
            // Without `b`: where the app is not installed, pay.e.cash hands every trailing parameter on to Cashtab Web,
            // and Cashtab Web refuses `b`.
            expect(l.app).toBe(`https://pay.e.cash/?bip21=${l.bip21}`);
            expect(l.app).not.toMatch(/[?&]b=/);
            // With it, for a device that has the app: it comes back to the browser afterwards.
            expect(l.appBack).toBe(`https://pay.e.cash/?bip21=${l.bip21}&b=1`);
            // What the Cashtab app does with it (cashtab/src/deeplinks/index.ts):
            // split on "bip21=", parse with new URL(), drop b.
            const inner = new URL(new URL(l.appBack).search.split('bip21=', 2)[1]!);
            expect(inner.protocol + inner.pathname).toBe(address);
            expect(inner.searchParams.get('amount')).toBe(bip21Amount(sats));
            expect(inner.searchParams.get('b')).toBe('1');
            // What pay.e.cash/script.js does: the `bip21` value, with every other parameter of the query put back
            // after it. Without `b` that is the payment itself.
            const q = new URL(l.app).searchParams;
            const rest = [...q.entries()].filter(([k]) => k !== 'bip21').map(([k, v]) => `${k}=${v}`);
            expect(q.get('bip21') + (rest.length ? '&' + rest.join('&') : '')).toBe(l.bip21);
            // What Cashtab Web does: everything after "bip21=" in the hash.
            const hash = new URL(l.web).hash;
            expect(hash.slice(hash.indexOf('?') + 1).slice('bip21='.length)).toBe(l.bip21);
        }
    });

    it('adds the ecash: prefix to a prefixless address', () => {
        // A request names a place, and a place spells its address one way: with the prefix.
        expect(() => fundLinks({ ...place, address: address.slice(6) }, 5000n)).toThrow();
    });

    it('a-link-over-the-cap-cannot-be-written', () => {
        expect(() => fundLinks(place, CAP_SATS)).not.toThrow();
        expect(() => fundLinks(place, CAP_SATS + 1n)).toThrow();
        expect(() => fundLinks(place, 10n ** 18n)).toThrow();
    });

    it('a-package-under-the-floor-cannot-be-created', () => {
        expect(() => fundLinks(place, FLOOR_SATS)).not.toThrow();
        expect(() => fundLinks(place, FLOOR_SATS - 1n)).toThrow();
        expect(() => fundLinks(place, 546n)).toThrow();
        expect(() => fundLinks(place, 0n)).toThrow();
        expect(() => fundLinks(place, -1000n)).toThrow();
    });

    it('refuses anything but a mainnet P2PKH ecash: address for a plain place', () => {
        const pkh = plainGift(new Uint8Array(16)).pkh;
        for (const bad of [
            '',
            Address.p2sh(pkh).toString(),
            Address.p2pkh(pkh, 'etoken').toString(),
            Address.p2pkh(pkh, 'ectest').toString(),
            Address.p2pkh(pkh).legacy().toString(),
            address + '?amount=1',
        ]) {
            expect(() => fundLinks(placeAt(bad), 5000n), bad).toThrow();
        }
    });
});

describe('batchFundLinks: one payment for the whole package', () => {
    const at = (n: number) => plainGift(new Uint8Array(16).fill(n));
    const maker = plainGift(new Uint8Array(16).fill(200));
    const offer = { sats: 50_000n, payTo: maker.address };
    const gifts = (n: number) => Array.from({ length: n }, (_, i) => ({ place: at(i + 1).place, sats: 2_000n + BigInt(i) }));
    /** The outputs a request asks for, in its order: the marker, then each address with its amount. */
    const outputs = (bip21: string): string[] => {
        const [head, query] = bip21.split('?') as [string, string];
        const out: string[] = [];
        let addr = head;
        for (const kv of query.split('&')) {
            const [k, v] = kv.split('=') as [string, string];
            if (k === 'op_return_raw') out.push(`data:${v}`);
            else if (k === 'addr') addr = v;
            else if (k === 'amount') out.push(`${addr}=${v}`);
        }
        return out;
    };

    it('10, 45 and 100 gifts: one request, every gift in order, the 0x12 marker first after the first gift, the price once and last', () => {
        for (const n of [10, 45, 100]) {
            const l = batchFundLinks({ gifts: gifts(n), paid: { wrapper: 'mecha', offer } });
            const want = gifts(n).map((g, i) => `${at(i + 1).address}=${bip21Amount(g.sats)}`);
            expect(outputs(l.bip21)).toEqual([want[0], `data:${stampAllOpReturnRaw('mecha')}`, ...want.slice(1), `${maker.address}=500.00`]);
            expect(l.bip21.match(/op_return_raw=/g)).toHaveLength(1);
            expect(l.bip21).toMatch(/^[a-z0-9:?=.&_]+$/);
            // Free: the same gifts in the same order, no marker and no price.
            expect(outputs(batchFundLinks({ gifts: gifts(n) }).bip21)).toEqual(want);
        }
    });

    it('nine paid gifts still carry the 0x11 marker that names them, byte for byte; 101 are refused, free or paid', () => {
        const l = batchFundLinks({ gifts: gifts(9), paid: { wrapper: 'mecha', offer } });
        expect(outputs(l.bip21)[1]).toBe(`data:${batchOpReturnRaw('mecha', gifts(9).map((_, i) => at(i + 1).pkh))}`);
        expect(PAY_MAX).toBe(100);
        expect(() => batchFundLinks({ gifts: gifts(100) })).not.toThrow();
        expect(() => batchFundLinks({ gifts: gifts(100), paid: { wrapper: 'mecha', offer } })).not.toThrow();
        expect(() => batchFundLinks({ gifts: gifts(101) })).toThrow();
        expect(() => batchFundLinks({ gifts: gifts(101), paid: { wrapper: 'mecha', offer } })).toThrow();
    });
});

describe('batchTokenFundLinks', () => {
    const ID = 'e56c4d69b81ebeceadfef40ca9617cb6772ee2e22e0ead00922d5c418e86053c';
    const a = (n: number) => plainGift(new Uint8Array(16).fill(n)).address;
    const at = (n: number) => plainGift(new Uint8Array(16).fill(n)).place;

    it('one token to several gifts: the first with its quantity, then each address followed at once by its own', () => {
        // The request a real Cashtab wallet sent on 24 November 2026: two addresses, 1 and 2 of the token.
        const real = ['ecash:qrsuvctwx7jp8n2sm52p0trc7x9779phlsx82ut6uy', 'ecash:qq4g4taxf8ghm36450m05ejk04fyjm9z9q4dnau4px'];
        expect(batchTokenFundLinks({ gifts: [{ place: placeAt(real[0]!), qty: '1' }, { place: placeAt(real[1]!), qty: '2' }], tokenId: ID }).bip21).toBe(
            `${real[0]}?token_id=${ID}&token_decimalized_qty=1&addr=${real[1]}&token_decimalized_qty=2`,
        );
        const l = batchTokenFundLinks({ gifts: [1, 2, 3].map(n => ({ place: at(n), qty: '12.5' })), tokenId: ID });
        expect(l.bip21).toBe(`${a(1)}?token_id=${ID}&token_decimalized_qty=12.5&addr=${a(2)}&token_decimalized_qty=12.5&addr=${a(3)}&token_decimalized_qty=12.5`);
        expect(l.web).toBe(`https://cashtab.com/#/send?bip21=${l.bip21}`);
        expect(l.app).toBe(`https://pay.e.cash/?bip21=${l.bip21}`);
        expect(l.appBack).toBe(`${l.app}&b=1`);
        // No XEC amount and no data of ours: a wallet sends tokens by a request of their own.
        expect(l.bip21).not.toMatch(/[?&]amount=|op_return_raw/);
        expect(l.bip21).toMatch(/^[a-z0-9:?=.&_]+$/);
    });

    it('nothing but a token id, addresses and plain numbers reaches the link', () => {
        const two = [1, 2].map(n => ({ place: at(n), qty: '1' }));
        const bad = (p: Parameters<typeof batchTokenFundLinks>[0]) => expect(() => batchTokenFundLinks(p)).toThrow();
        bad({ gifts: two.slice(0, 1), tokenId: ID });
        // Up to 18 gifts (an SLP send's 19 outputs hold the token's change too); 19 is refused.
        expect(() => batchTokenFundLinks({ gifts: Array.from({ length: 18 }, (_, i) => ({ place: at(i + 1), qty: '1' })), tokenId: ID })).not.toThrow();
        bad({ gifts: Array.from({ length: 19 }, (_, i) => ({ place: at(i + 1), qty: '1' })), tokenId: ID });
        bad({ gifts: [two[0]!, two[0]!], tokenId: ID });
        bad({ gifts: [two[0]!, { place: { ...at(1), address: a(1).slice(6) }, qty: '1' }], tokenId: ID });
        bad({ gifts: two, tokenId: ID.slice(1) });
        bad({ gifts: two, tokenId: ID.toUpperCase() });
        bad({ gifts: two, tokenId: ID + '&addr=' + a(3) });
        for (const qty of ['', '0', '0.00', '1e3', '-1', '1,5', '1.', '.5', ' 1', '1&addr=' + a(3), '9'.repeat(31)]) bad({ gifts: [two[0]!, { place: at(2), qty }], tokenId: ID });
        bad({ gifts: [two[0]!, { place: placeAt('ecash:nope'), qty: '1' }], tokenId: ID });
        bad({ gifts: [two[0]!, { place: placeAt('ecash:prfhcnyqnl5cgrnmlfmms675w93ld7mvvqd0y8lz07'), qty: '1' }], tokenId: ID });
    });
});

describe('a request for a timed gift', () => {
    const ID = 'e56c4d69b81ebeceadfef40ca9617cb6772ee2e22e0ead00922d5c418e86053c';
    // The fixed vector: the secret 00 01 … 0f, locked until 1 Jan 2027.
    const k = plainGift(Uint8Array.from({ length: 16 }, (_, i) => i));
    const timed = lockedPlace(k, T_2027);
    const P = 'ecash:pzzd86xy5rks5vfqz2p9ehum5fu7gam48cff9dea0s';

    it('names the `ecash:p…` address of the lock, in every kind of request, and never the plain address of the key', () => {
        expect(timed.address).toBe(P);
        expect(fundLinks(timed, 8_888n).bip21).toBe(`${P}?amount=88.88`);
        expect(fundLinks(timed, 8_888n).web).toBe(`https://cashtab.com/#/send?bip21=${P}?amount=88.88`);
        expect(tokenFundLinks({ place: timed, tokenId: ID, qty: '12.5' }).bip21).toBe(`${P}?token_id=${ID}&token_decimalized_qty=12.5`);
        const second = lockedPlace(plainGift(Uint8Array.from({ length: 16 }, (_, i) => i), 1), T_2027);
        expect(batchTokenFundLinks({ gifts: [timed, second].map(place => ({ place, qty: '3' })), tokenId: ID }).bip21).toBe(
            `${P}?token_id=${ID}&token_decimalized_qty=3&addr=${second.address}&token_decimalized_qty=3`,
        );
        for (const l of [fundLinks(timed, 8_888n), tokenFundLinks({ place: timed, tokenId: ID, qty: '1' })]) {
            expect(l.bip21).not.toContain(k.address);
            // Still nothing but what is safe raw in a hash and a query string.
            expect(l.bip21).toMatch(/^[a-z0-9:?=.&_]+$/);
        }
    });

    it('a plain request is, to the letter, what it was', () => {
        // The key of the fixed vector, as a plain gift: pinned from the code as it stood before timed gifts.
        expect(fundLinks(k.place, 8_888n)).toEqual({
            bip21: 'ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e?amount=88.88',
            web: 'https://cashtab.com/#/send?bip21=ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e?amount=88.88',
            app: 'https://pay.e.cash/?bip21=ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e?amount=88.88',
            appBack: 'https://pay.e.cash/?bip21=ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e?amount=88.88&b=1',
        });
        expect(tokenFundLinks({ place: k.place, tokenId: 'a1'.repeat(32), qty: '12.5' }).bip21).toBe(`ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e?token_id=${'a1'.repeat(32)}&token_decimalized_qty=12.5`);
    });

    it('nothing is asked for a place that does not hold together: a request is paid as it is written', () => {
        const later = lockedPlace(k, T_2027 + 60);
        for (const bad of [
            { ...timed, address: k.address }, // the plain address under a timed place
            { ...k.place, address: timed.address }, // the timed address under a plain place
            { ...timed, opensAt: T_2027 + 60 }, // a time that is not the script's
            { ...timed, redeem: later.redeem },
            { ...timed, hash: later.hash },
            { ...timed, script: k.place.script },
            { ...timed, opensAt: undefined },
            { ...timed, redeem: undefined },
            placeOfHash({ opensAt: T_2027 }, timed.hash), // a place known by its hash alone cannot be spent from: never funded
            placeAt(timed.address), // an address with nothing known of its script
            { ...timed, address: timed.address.slice(6) },
            { ...timed, address: timed.address.toUpperCase() },
        ]) {
            const why = JSON.stringify(Object.keys(bad));
            expect(() => fundLinks(bad as never, 8_888n), why).toThrow();
            expect(() => tokenFundLinks({ place: bad as never, tokenId: ID, qty: '1' }), why).toThrow();
            expect(() => batchTokenFundLinks({ gifts: [{ place: k.place, qty: '1' }, { place: bad as never, qty: '1' }], tokenId: ID }), why).toThrow();
        }
        // A plain and a timed place of the same key are two places: both may be named, each by its own address.
        expect(() => batchTokenFundLinks({ gifts: [{ place: k.place, qty: '1' }, { place: timed, qty: '1' }], tokenId: ID })).not.toThrow();
        expect(() => batchTokenFundLinks({ gifts: [{ place: timed, qty: '1' }, { place: timed, qty: '1' }], tokenId: ID })).toThrow();
    });
});
