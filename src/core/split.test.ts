import { describe, expect, it } from 'vitest';
import { FLOOR_SATS } from './limits';
import { cryptoRandom, shuffled, splitEven, splitRandom, type Random } from './split';

/** A source of chance that gives the same run for the same seed (mulberry32). */
function seeded(seed: number): Random {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return (t ^ (t >>> 14)) >>> 0;
    };
}
const sum = (parts: readonly bigint[]): bigint => parts.reduce((a, b) => a + b, 0n);
const xec = (n: number): bigint => BigInt(Math.round(n * 100));

describe('an even split', () => {
    it('gives equal parts in whole XEC that sum to the total', () => {
        expect(splitEven(xec(888), 3)).toEqual([xec(296), xec(296), xec(296)]);
        expect(splitEven(xec(50), 2)).toEqual([xec(25), xec(25)]);
        expect(splitEven(xec(1000), 1)).toEqual([xec(1000)]);
    });

    it('what does not divide goes to the first parts one XEC at a time', () => {
        expect(splitEven(xec(1000), 3)).toEqual([xec(334), xec(333), xec(333)]);
        expect(splitEven(xec(101), 9)).toEqual([xec(12), xec(12), xec(11), xec(11), xec(11), xec(11), xec(11), xec(11), xec(11)]);
    });

    it('the cents of a total that is not whole go to the first part', () => {
        expect(splitEven(xec(1000.5), 3)).toEqual([xec(334.5), xec(333), xec(333)]);
        expect(splitEven(xec(20.01), 2)).toEqual([xec(10.01), xec(10)]);
    });

    it('refuses a total that gives less than the least gift to each, or a count that is none', () => {
        expect(splitEven(xec(10), 2)).toBeNull();
        expect(splitEven(xec(19.99), 2)).toBeNull();
        expect(splitEven(xec(20), 2)).toEqual([xec(10), xec(10)]);
        expect(splitEven(xec(100), 0)).toBeNull();
        expect(splitEven(xec(100), 2.5)).toBeNull();
        expect(splitEven(0n, 1)).toBeNull();
    });

    it('sums exactly for every total and count tried', () => {
        const rand = seeded(7);
        for (let run = 0; run < 3000; run++) {
            const n = 1 + (rand() % 9);
            const total = FLOOR_SATS * BigInt(n) + BigInt(rand() % 5_000_000);
            const parts = splitEven(total, n)!;
            expect(parts.length).toBe(n);
            expect(sum(parts)).toBe(total);
            for (const p of parts) expect(p >= FLOOR_SATS).toBe(true);
            // Whole XEC everywhere but the first part, and no two parts more than one XEC (and the cents) apart.
            for (const p of parts.slice(1)) expect(p % 100n).toBe(0n);
            expect(parts[0]! - parts[n - 1]! < 200n).toBe(true);
        }
    });
});

describe('a random split', () => {
    /** The rules every random split keeps, checked for one result. */
    function holds(total: bigint, n: number, parts: readonly bigint[]): void {
        expect(parts.length).toBe(n);
        expect(sum(parts)).toBe(total);
        const count = BigInt(n);
        // At least 10 XEC and at least 30% of the average part: `p >= 0.3 * total / n`, in whole numbers.
        for (const p of parts) {
            expect(p >= FLOOR_SATS, `${p} of ${total}/${n}`).toBe(true);
            expect(p * count * 10n >= total * 3n, `${p} of ${total}/${n}`).toBe(true);
        }
        // At most 2.5 times the average, unless the least leaves no room for that.
        const least = parts.reduce((a, b) => (a < b ? a : b));
        for (const p of parts) if (p * count * 2n > total * 5n) expect(least, `${p} of ${total}/${n}`).toBe(p);
        // Whole XEC when the total is; otherwise exactly one part carries the cents.
        const withCents = parts.filter(p => p % 100n !== 0n);
        expect(withCents.length).toBe(total % 100n === 0n ? 0 : 1);
        if (withCents.length === 1) expect(withCents[0]! % 100n).toBe(total % 100n);
    }

    it('keeps every rule over many runs, counts and totals', () => {
        const rand = seeded(20261129);
        for (let run = 0; run < 20_000; run++) {
            const n = 1 + (rand() % 9);
            // From the very least a split can be, up to large totals; whole and with cents.
            const span = [50, 2_000, 100_000, 50_000_000][rand() % 4]!;
            const total = FLOOR_SATS * BigInt(n) + BigInt(rand() % span) * (rand() % 3 === 0 ? 1n : 100n);
            const parts = splitRandom(total, n, rand);
            expect(parts, `${total}/${n}`).not.toBeNull();
            holds(total, n, parts!);
        }
    });

    it('the bounds are met with nothing to spare where the total allows only one answer', () => {
        // Ten XEC each and not one more: every part is the least.
        expect(splitRandom(xec(30), 3, seeded(1))).toEqual([xec(10), xec(10), xec(10)]);
        // One person takes it all, cents and all.
        expect(splitRandom(xec(123.45), 1, seeded(1))).toEqual([xec(123.45)]);
    });

    it('refuses when the average is under the least gift', () => {
        expect(splitRandom(xec(29.99), 3, seeded(1))).toBeNull();
        expect(splitRandom(xec(10), 2, seeded(1))).toBeNull();
        expect(splitRandom(xec(100), 0, seeded(1))).toBeNull();
    });

    it('is a draw: another run gives other parts, the same seed the same ones, and the parts really differ', () => {
        const a = splitRandom(xec(1000), 5, seeded(1))!;
        const b = splitRandom(xec(1000), 5, seeded(2))!;
        expect(splitRandom(xec(1000), 5, seeded(1))).toEqual(a);
        expect(b).not.toEqual(a);
        // Over many draws the parts spread: some near the least, some well over the average.
        const rand = seeded(99);
        let low = false;
        let high = false;
        for (let run = 0; run < 500; run++) {
            const parts = splitRandom(xec(1000), 5, rand)!;
            if (parts.some(p => p < xec(90))) low = true;
            if (parts.some(p => p > xec(380))) high = true;
            expect(new Set(parts.map(String)).size).toBeGreaterThan(1);
        }
        expect(low && high).toBe(true);
    });

    it('never loops for ever, whatever the source says', () => {
        // A source stuck on one figure, at either end and in the middle.
        for (const stuck of [0, 0xffffffff, 0x80000000, 12345]) {
            for (let n = 1; n <= 9; n++) {
                for (const total of [xec(10 * n), xec(10 * n) + 1n, xec(1000), xec(1000.07), xec(21_000_000_000)]) {
                    const parts = splitRandom(total, n, () => stuck)!;
                    holds(total, n, parts);
                }
            }
        }
    });

    it('works with the browser\'s own source of chance', () => {
        for (let run = 0; run < 200; run++) holds(xec(888), 5, splitRandom(xec(888), 5, cryptoRandom)!);
    });
});

describe('a shuffle', () => {
    it('keeps every item, leaves the list it was given alone, and gives every order its turn', () => {
        const items = ['a', 'b', 'c'] as const;
        const rand = seeded(5);
        const seen = new Map<string, number>();
        for (let run = 0; run < 6000; run++) {
            const out = shuffled(items, rand);
            expect([...out].sort()).toEqual(['a', 'b', 'c']);
            seen.set(out.join(''), (seen.get(out.join('')) ?? 0) + 1);
        }
        expect(items).toEqual(['a', 'b', 'c']);
        // Six orders, each about a sixth of the time.
        expect(seen.size).toBe(6);
        for (const count of seen.values()) expect(count).toBeGreaterThan(800);
        expect(shuffled([], rand)).toEqual([]);
        expect(shuffled([1], rand)).toEqual([1]);
    });
});
