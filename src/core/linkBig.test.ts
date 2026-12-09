/*
 * The root link of a big guarded link (tag 0x06): the count of its gifts, 101 to a thousand, in two bytes. Held against
 * a FROZEN copy of the codec as it stood before the tag (`linkBeforeBig.fixture.ts`): every link without it is written
 * and read the same, byte for byte, by that page and by this one, and every link with it is one that page calls
 * "newer". The count is its own field (`rootCount`), never `count`, and nothing made for links of a hundred gifts or
 * fewer goes through its keys: `giftsOf` refuses it, and so does the check of a funding link.
 */
import { describe, expect, it } from 'vitest';
import { fundingPlaces } from './funding';
import { deriveKey } from './keys';
import { BIG_GIFTS_MAX, GIFTS_MAX } from './limits';
import { decodeFragment, encodeLink, giftsOf, readFragment } from './link';
import * as old from './linkBeforeBig.fixture';
import { plainPlace } from './lock';
import { T_2027 } from './testkit';
import type { PackageLink } from './types';

const O = 'https://egift.cash';
const secret = Uint8Array.from({ length: 16 }, (_, i) => 3 + i * 13);
const fragOf = (url: string): string => url.slice(url.indexOf('#'));
const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text = (s: string): string => b64(new TextEncoder().encode(s));
const spot = plainPlace(deriveKey(secret, 0)).hash;
const spots = [0, 1].map(i => plainPlace(deriveKey(secret, i)).hash);
const tokenId = 'cd'.repeat(32);
const big = (n: number, more: Partial<PackageLink> = {}): PackageLink => ({ version: 1, secret, wrapper: 'signal', many: true, rootCount: n, ...more });
const head = `#1.${32 + 64}.${b64(secret)}.signal.`;
const tagged = (...bytes: number[]): string => head + b64(Uint8Array.from(bytes));

/** Every shape of link that existed before the tag. */
const BEFORE: readonly Omit<PackageLink, 'version' | 'secret'>[] = [
    { wrapper: 'signal' },
    { wrapper: 'snowbox', wish: 'Happy birthday' },
    { wrapper: 'snowbox', recipe: '1cdft' },
    { wrapper: 'snowbox', item: { tokenId, maxSats: 123456n } },
    { wrapper: 'inkwash', riddle: 'What says meow?' },
    { wrapper: 'inkwash', wish: 'Hi', riddle: 'What says meow?', spot },
    { wrapper: 'signal', many: true },
    { wrapper: 'signal', many: true, riddle: 'r', spots },
    { wrapper: 'signal', opensAt: T_2027 },
    { wrapper: 'signal', riddle: 'r', spot, opensAt: T_2027, riddleWaits: true },
    { wrapper: 'signal', many: true, showAmount: true },
    { wrapper: 'signal', many: true, count: 10 },
    { wrapper: 'signal', many: true, count: 100, opensAt: T_2027, showAmount: true, wish: 'w' },
    { wrapper: 'signal', many: true, guarded: { password: false } },
    { wrapper: 'lixi', many: true, recipe: '1cd', wish: 'w', guarded: { password: true } },
];

describe('the root of a big link (tag 0x06)', () => {
    it('is written as two bytes, big-endian, after every other record: golden links', () => {
        expect(fragOf(encodeLink(big(101), O))).toBe(`${head}BgIAZQ`);
        expect(fragOf(encodeLink(big(256), O))).toBe(`${head}BgIBAA`);
        expect(fragOf(encodeLink(big(1000), O))).toBe(`${head}BgID6A`);
        expect(tagged(6, 2, 0, 101)).toBe(`${head}BgIAZQ`);
        expect(tagged(6, 2, 3, 232)).toBe(`${head}BgID6A`);
    });

    it('reads every count from 101 to a thousand into its own field, and back to the same link', () => {
        for (let n = GIFTS_MAX + 1; n <= BIG_GIFTS_MAX; n++) {
            const url = encodeLink(big(n), O);
            const r = readFragment(fragOf(url));
            expect(r).toEqual({ kind: 'link', link: big(n) });
            if (r.kind === 'link') {
                expect('count' in r.link).toBe(false);
                expect(encodeLink(r.link, O)).toBe(url);
            }
        }
        // With the fields that say how the gift looks.
        const dressed = big(500, { wrapper: 'lixi', recipe: '1cd', wish: 'For everyone' });
        expect(decodeFragment(fragOf(encodeLink(dressed, O)))).toEqual(dressed);
    });

    it('a count of a hundred or less is no link, and above a thousand is "newer"', () => {
        for (const n of [0, 1, 9, 10, 99, 100]) expect(readFragment(tagged(6, 2, n >> 8, n & 255)), String(n)).toEqual({ kind: 'none' });
        for (const n of [1001, 1024, 65535]) expect(readFragment(tagged(6, 2, n >> 8, n & 255)), String(n)).toEqual({ kind: 'newer' });
        expect(readFragment(tagged(6, 2, 3, 232))).toEqual({ kind: 'link', link: big(1000) });
    });

    it('another length, a value cut off, or the tag twice is no link', () => {
        for (const bytes of [[6], [6, 0], [6, 1, 101], [6, 2, 0], [6, 3, 0, 101, 0], [6, 2, 0, 101, 6, 2, 0, 102], [6, 2, 0, 101, 0]]) {
            expect(readFragment(tagged(...bytes)), String(bytes)).toEqual({ kind: 'none' });
        }
        // A tag this page does not know after it is "newer", as after any other record.
        expect(readFragment(tagged(6, 2, 0, 101, 7, 0))).toEqual({ kind: 'newer' });
    });

    it('stands only in a link shared by several, with no riddle, no spot, and no other record', () => {
        const t = [Math.floor(T_2027 / 0x1000000) % 256, Math.floor(T_2027 / 0x10000) % 256, Math.floor(T_2027 / 0x100) % 256, T_2027 % 256];
        const s = b64(secret);
        const count = [6, 2, 1, 44];
        // Without the shared bit: no link.
        expect(readFragment(`#1.64.${s}.signal.${b64(Uint8Array.from(count))}`)).toEqual({ kind: 'none' });
        // Beside a riddle (with or without spots): a later page's.
        expect(readFragment(`#1.${8 + 32 + 64}.${s}.signal.${text('r')}.${b64(Uint8Array.from(count))}`)).toEqual({ kind: 'newer' });
        expect(readFragment(`#1.${8 + 16 + 32 + 64}.${s}.signal.${text('r')}.${b64(Uint8Array.from([...spots[0]!, ...spots[1]!]))}.${b64(Uint8Array.from(count))}`)).toEqual({ kind: 'newer' });
        // Beside a count of a link of up to a hundred: two counts, no link.
        expect(readFragment(tagged(4, 1, 50, ...count))).toEqual({ kind: 'none' });
        // Beside a lock time, the amount shown first, or the guard mark: a later page's.
        expect(readFragment(tagged(1, 4, ...t, ...count))).toEqual({ kind: 'newer' });
        expect(readFragment(tagged(3, 0, ...count))).toEqual({ kind: 'newer' });
        expect(readFragment(tagged(5, 1, 0, ...count))).toEqual({ kind: 'newer' });
        expect(readFragment(tagged(5, 1, 1, ...count))).toEqual({ kind: 'newer' });
    });

    it('is written only where it is read: the encoder refuses every other neighbour and every other number', () => {
        for (const n of [GIFTS_MAX, 0, -1, 101.5, BIG_GIFTS_MAX + 1, Number.NaN]) expect(() => encodeLink(big(n), O), String(n)).toThrow('Invalid count');
        expect(() => encodeLink(big(200, { many: undefined }), O)).toThrow();
        expect(() => encodeLink(big(200, { riddle: 'r' }), O)).toThrow();
        expect(() => encodeLink(big(200, { riddle: 'r', spots }), O)).toThrow();
        expect(() => encodeLink(big(200, { opensAt: T_2027 }), O)).toThrow();
        expect(() => encodeLink(big(200, { showAmount: true }), O)).toThrow();
        expect(() => encodeLink(big(200, { count: 50 }), O)).toThrow();
        expect(() => encodeLink(big(200, { guarded: { password: false } }), O)).toThrow();
        expect(() => encodeLink(big(200, { item: { tokenId, maxSats: 5n } }), O)).toThrow('no token');
    });

    it('beside a token it is "newer": this page funds a big link in XEC only', () => {
        // The same link as a plain shared link with a token, and the tag after it.
        const withToken = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, item: { tokenId, maxSats: 5n }, count: 50 }, O);
        const frag = fragOf(withToken).replace(/\.[^.]+$/, '.' + b64(Uint8Array.from([6, 2, 1, 44])));
        expect(readFragment(frag)).toEqual({ kind: 'newer' });
        expect(readFragment(fragOf(withToken))).toMatchObject({ kind: 'link' });
    });

    it('the page before calls every such link "newer", and reads every link without it as this page does', () => {
        for (const n of [101, 500, 1000]) {
            const url = encodeLink(big(n), O);
            expect(old.readFragment(fragOf(url))).toEqual({ kind: 'newer' });
        }
        let n = 0;
        for (const s of [secret, new Uint8Array(16), new Uint8Array(16).fill(0xff)]) {
            for (const shape of BEFORE) {
                const link: PackageLink = { version: 1, secret: s, ...shape };
                const url = encodeLink(link, O);
                expect(url).toBe(old.encodeLink(link, O));
                expect(readFragment(fragOf(url))).toEqual(old.readFragment(fragOf(url)));
                n++;
            }
        }
        expect(n).toBe(45);
        for (let c = 10; c <= 100; c++) {
            const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, count: c };
            expect(encodeLink(link, O)).toBe(old.encodeLink(link, O));
        }
    });

    it('no reader made for links of a hundred gifts or fewer goes through its keys', () => {
        const link = big(1000);
        expect(() => giftsOf(link)).toThrow('own reader');
        // A funding check of the root with its thousand keys is refused, not worked through.
        const keys = Array.from({ length: 12 }, (_, i) => deriveKey(secret, i));
        expect(fundingPlaces(encodeLink(link, O), keys)).toBeNull();
        expect(fundingPlaces(encodeLink(big(101), O), keys.slice(0, 9))).toBeNull();
    });
});
