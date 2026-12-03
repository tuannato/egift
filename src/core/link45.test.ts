/*
 * Links of more than nine gifts (one link for all, no riddle): tag 0x04 "count". Held against a FROZEN copy of the
 * codec as it stood before the tag (`linkBefore45.fixture.ts`, commit 24e2499): links of nine gifts or fewer are byte
 * for byte what they were, and every link of more than nine is one the old page calls "newer", never one it reads as
 * far as nine.
 */
import { describe, expect, it } from 'vitest';
import { encodeLink, giftsOf, readFragment } from './link';
import * as old from './linkBefore45.fixture';
import { GIFTS_MAX, PAY_MAX, REQUEST_MAX, SPLIT_MAX, TOKEN_REQUEST_MAX, paymentSizes } from './limits';
import { deriveKey } from './keys';
import { plainPlace } from './lock';
import { T_2027 } from './testkit';
import type { PackageLink } from './types';

const O = 'https://egift.cash';
const secret = Uint8Array.from({ length: 16 }, (_, i) => 200 - i * 3);
const fragOf = (url: string): string => url.slice(url.indexOf('#'));
const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Every shape of a shared link without a riddle: plain, wished, dressed, timed, showing its amount, and all at once. */
const SHAPES: readonly Omit<PackageLink, 'version' | 'secret'>[] = [
    { wrapper: 'signal', many: true },
    { wrapper: 'snowbox', many: true, wish: 'For the whole team, with thanks' },
    { wrapper: 'lixi', many: true, recipe: '1cdft' },
    { wrapper: 'signal', many: true, opensAt: T_2027 },
    { wrapper: 'signal', many: true, showAmount: true },
    { wrapper: 'inkwash', many: true, recipe: '1cd', wish: 'Chúc mừng năm mới', opensAt: T_2027, showAmount: true },
];

describe('tag 0x04: how many gifts a shared link without a riddle holds', () => {
    it('round-trips every count from 10 to the most (100), with and without a time and the mark that shows the amount', () => {
        for (let n = 10; n <= GIFTS_MAX; n++) {
            for (const shape of SHAPES) {
                const link: PackageLink = { version: 1, secret, ...shape, count: n };
                const url = encodeLink(link, O);
                const r = readFragment(fragOf(url));
                expect(r.kind, `${n}`).toBe('link');
                if (r.kind !== 'link') continue;
                expect(r.link).toEqual(link);
                expect(giftsOf(r.link)).toBe(n);
                // One spelling: written again, the same string.
                expect(encodeLink(r.link, O)).toBe(url);
                // The longest such link is far from the limit a fragment may have.
                expect(fragOf(url).length).toBeLessThan(500);
            }
        }
    });

    it('the old page (frozen at 24e2499) calls every link of more than nine gifts "newer", never a link of nine', () => {
        for (let n = 10; n <= GIFTS_MAX; n++) {
            for (const shape of SHAPES) {
                const url = encodeLink({ version: 1, secret, ...shape, count: n }, O);
                expect(old.readFragment(fragOf(url)), `${n}`).toEqual({ kind: 'newer' });
                expect(old.decodeFragment(fragOf(url))).toBeNull();
            }
        }
    });

    it('links of nine gifts or fewer, and every other link, are written byte for byte as the old page wrote them, and read the same by both', () => {
        const riddle = { riddle: 'What says meow?' };
        const spots = Array.from({ length: 9 }, (_, i) => plainPlace(deriveKey(secret, i)).hash);
        const cases: PackageLink[] = [
            { version: 1, secret, wrapper: 'signal' },
            { version: 1, secret, wrapper: 'signal', wish: 'hi', opensAt: T_2027 },
            { version: 1, secret, wrapper: 'inkwash', ...riddle, spot: spots[0]! },
            { version: 1, secret, wrapper: 'inkwash', ...riddle, opensAt: T_2027, riddleWaits: true, showAmount: true },
            ...SHAPES.map(s => ({ version: 1 as const, secret, ...s })),
            { version: 1, secret, wrapper: 'signal', ...riddle, many: true },
            { version: 1, secret, wrapper: 'signal', ...riddle, many: true, spots: spots.slice(0, 2) },
            { version: 1, secret, wrapper: 'signal', ...riddle, many: true, spots, showAmount: true },
        ];
        for (const link of cases) {
            const now = encodeLink(link, O);
            expect(now).toBe(old.encodeLink(link, O));
            const a = readFragment(fragOf(now));
            const b = old.readFragment(fragOf(now));
            expect(a).toEqual(b);
            expect(a.kind).toBe('link');
            if (a.kind === 'link') expect(a.link.count).toBeUndefined();
        }
    });

    it('nine or fewer: no count, and the nine places the readers have always looked at', () => {
        expect(giftsOf({ many: true })).toBe(REQUEST_MAX);
        expect(giftsOf({})).toBe(1);
        expect(giftsOf({ many: true, count: 45 })).toBe(45);
        // Written by the encoder from 2 to 9 gifts: there is no count to write (the batch's size is not in the link).
        for (const count of [0, 1, 2, 8, 9]) expect(() => encodeLink({ version: 1, secret, wrapper: 'signal', many: true, count }, O)).toThrow();
    });

    it('one spelling: the decoder refuses what the encoder never writes, and says "newer" of what a later page may', () => {
        const flags = 32 + 64;
        const head = `#1.${flags}.${b64(secret)}.signal.`;
        const more = (...bytes: number[]): string => head + b64(Uint8Array.from(bytes));
        expect(readFragment(more(4, 1, 10)).kind).toBe('link');
        expect(readFragment(more(4, 1, 45)).kind).toBe('link');
        expect(readFragment(more(4, 1, 100)).kind).toBe('link');
        // Nine or fewer is the link without the tag.
        for (const n of [0, 1, 2, 9]) expect(readFragment(more(4, 1, n)), `${n}`).toEqual({ kind: 'none' });
        // More than this page holds: a later page's link.
        for (const n of [101, 102, 255]) expect(readFragment(more(4, 1, n)), `${n}`).toEqual({ kind: 'newer' });
        // One byte, always.
        expect(readFragment(more(4, 0)).kind).toBe('none');
        expect(readFragment(more(4, 2, 0, 12)).kind).toBe('none');
        expect(readFragment(more(4, 1)).kind).toBe('none');
        // Rising tags, each once.
        expect(readFragment(more(4, 1, 12, 3, 0)).kind).toBe('none');
        expect(readFragment(more(4, 1, 12, 4, 1, 12)).kind).toBe('none');
        expect(readFragment(more(3, 0, 4, 1, 12)).kind).toBe('link');
        // Only a link shared by several has a count.
        expect(readFragment(`#1.64.${b64(secret)}.signal.${b64(Uint8Array.from([4, 1, 12]))}`)).toEqual({ kind: 'none' });
        // Beside a riddle (with or without its spots): more than nine behind one riddle is not known here.
        const q = b64(new TextEncoder().encode('Who?'));
        expect(readFragment(`#1.${8 + 32 + 64}.${b64(secret)}.signal.${q}.${b64(Uint8Array.from([4, 1, 12]))}`)).toEqual({ kind: 'newer' });
        const spots = new Uint8Array(40).fill(9);
        spots[20] = 1;
        expect(readFragment(`#1.${8 + 16 + 32 + 64}.${b64(secret)}.signal.${q}.${b64(spots)}.${b64(Uint8Array.from([4, 1, 12]))}`)).toEqual({ kind: 'newer' });
    });

    it('the encoder refuses what the decoder would refuse', () => {
        const base = { version: 1 as const, secret, wrapper: 'signal' };
        const bad: PackageLink[] = [
            { ...base, many: true, count: 101 },
            { ...base, many: true, count: 255 },
            { ...base, many: true, count: 10.5 },
            { ...base, many: true, count: Number.NaN },
            { ...base, count: 12 },
            { ...base, many: true, riddle: 'Who?', count: 12 },
            { ...base, many: true, riddle: 'Who?', spots: [new Uint8Array(20), new Uint8Array(20).fill(1)], count: 12 },
            { ...base, many: true, count: '12' as unknown as number },
        ];
        for (const link of bad) expect(() => encodeLink(link, O), JSON.stringify({ ...link, secret: undefined })).toThrow();
    });
});

describe('payments: one for the whole package, or split into payments of up to nine', () => {
    it('as few as can be, as even as can be, the larger first', () => {
        // One payment for every package (PAY_MAX is GIFTS_MAX); tokens in requests of up to 18.
        expect(PAY_MAX).toBe(GIFTS_MAX);
        for (let n = 1; n <= GIFTS_MAX; n++) expect(paymentSizes(n)).toEqual([n]);
        expect(paymentSizes(45, TOKEN_REQUEST_MAX)).toEqual([15, 15, 15]);
        expect(paymentSizes(18, TOKEN_REQUEST_MAX)).toEqual([18]);
        expect(paymentSizes(19, TOKEN_REQUEST_MAX)).toEqual([10, 9]);
        // Split by hand: as the payments of up to nine always were.
        expect(SPLIT_MAX).toBe(REQUEST_MAX);
        expect(paymentSizes(2, SPLIT_MAX)).toEqual([2]);
        expect(paymentSizes(9, SPLIT_MAX)).toEqual([9]);
        expect(paymentSizes(10, SPLIT_MAX)).toEqual([5, 5]);
        expect(paymentSizes(18, SPLIT_MAX)).toEqual([9, 9]);
        expect(paymentSizes(19, SPLIT_MAX)).toEqual([7, 6, 6]);
        expect(paymentSizes(37, SPLIT_MAX)).toEqual([8, 8, 7, 7, 7]);
        expect(paymentSizes(45, SPLIT_MAX)).toEqual([9, 9, 9, 9, 9]);
        for (let n = 1; n <= GIFTS_MAX; n++) {
            const p = paymentSizes(n, SPLIT_MAX);
            expect(p.reduce((a, b) => a + b, 0)).toBe(n);
            expect(p.length).toBe(Math.ceil(n / SPLIT_MAX));
            expect(Math.max(...p)).toBeLessThanOrEqual(SPLIT_MAX);
            expect(Math.max(...p) - Math.min(...p)).toBeLessThanOrEqual(1);
            expect([...p].sort((a, b) => b - a)).toEqual(p);
        }
        expect(paymentSizes(0)).toEqual([]);
    });
});
