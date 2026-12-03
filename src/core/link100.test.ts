/*
 * Up to 100 gifts on one link (step 4b of the one-payment plan). Held against a FROZEN copy of the codec as it stood
 * when the most was 45 (`linkBefore100.fixture.ts`, commit 4c777f7, its limits written in): every link of 10 to 45
 * gifts this page writes is read the same by that page, and every link of 46 to 100 is one it calls "newer", never one
 * it reads as far as 45. Past 100 this page says "newer" when it reads, and refuses to write.
 */
import { describe, expect, it } from 'vitest';
import { encodeLink, giftsOf, readFragment } from './link';
import * as old from './linkBefore100.fixture';
import { GIFTS_MAX, PAY_MAX } from './limits';
import { T_2027 } from './testkit';
import type { PackageLink } from './types';

const O = 'https://egift.cash';
const secret = Uint8Array.from({ length: 16 }, (_, i) => 7 + i * 11);
const fragOf = (url: string): string => url.slice(url.indexOf('#'));
const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const SHAPES: readonly Omit<PackageLink, 'version' | 'secret'>[] = [
    { wrapper: 'signal', many: true },
    { wrapper: 'snowbox', many: true, wish: 'For the whole team, with thanks' },
    { wrapper: 'lixi', many: true, recipe: '1cdft' },
    { wrapper: 'signal', many: true, opensAt: T_2027 },
    { wrapper: 'signal', many: true, showAmount: true },
    { wrapper: 'inkwash', many: true, recipe: '1cd', wish: 'Happy new year', opensAt: T_2027, showAmount: true },
];

describe('the most is 100 gifts', () => {
    it('GIFTS_MAX is 100 and one payment holds all of them', () => {
        expect(GIFTS_MAX).toBe(100);
        expect(PAY_MAX).toBe(GIFTS_MAX);
    });

    it('round-trips every count from 10 to 100 in every shape, one spelling, a short fragment', () => {
        for (let n = 10; n <= 100; n++) {
            for (const shape of SHAPES) {
                const link: PackageLink = { version: 1, secret, ...shape, count: n };
                const url = encodeLink(link, O);
                const r = readFragment(fragOf(url));
                expect(r.kind, `${n}`).toBe('link');
                if (r.kind !== 'link') continue;
                expect(r.link).toEqual(link);
                expect(giftsOf(r.link)).toBe(n);
                expect(encodeLink(r.link, O)).toBe(url);
                expect(fragOf(url).length).toBeLessThan(500);
            }
        }
    });

    it('the page whose most was 45 (frozen at 4c777f7) reads 10 to 45 exactly as this page writes them, and calls 46 to 100 "newer"', () => {
        for (let n = 10; n <= 100; n++) {
            for (const shape of SHAPES) {
                const link: PackageLink = { version: 1, secret, ...shape, count: n };
                const url = encodeLink(link, O);
                if (n <= 45) {
                    // Written byte for byte as the older page wrote it, and read the same.
                    expect(old.encodeLink(link, O), `${n}`).toBe(url);
                    expect(old.readFragment(fragOf(url)), `${n}`).toEqual(readFragment(fragOf(url)));
                } else {
                    expect(old.readFragment(fragOf(url)), `${n}`).toEqual({ kind: 'newer' });
                    expect(old.decodeFragment(fragOf(url)), `${n}`).toBeNull();
                    // The older page would not have written it either.
                    expect(() => old.encodeLink(link, O), `${n}`).toThrow();
                }
            }
        }
    });

    it('past 100: "newer" when read, refused when written', () => {
        const head = `#1.${32 + 64}.${b64(secret)}.signal.`;
        for (let n = 101; n <= 255; n++) {
            expect(readFragment(head + b64(Uint8Array.from([4, 1, n]))), `${n}`).toEqual({ kind: 'newer' });
            expect(() => encodeLink({ version: 1, secret, wrapper: 'signal', many: true, count: n }, O), `${n}`).toThrow();
        }
        expect(readFragment(head + b64(Uint8Array.from([4, 1, 100]))).kind).toBe('link');
    });
});
