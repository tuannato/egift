/*
 * The posted link of a guarded gift (tag 0x05). Held against a FROZEN copy of the codec as it stood before the tag
 * (`linkBeforeGuard.fixture.ts`, commit bc571e5, its limits written in): every link without the tag is written and
 * read the same, byte for byte, by that page and by this one, and every guarded link is one that page calls "newer",
 * so that it never takes the posted secret for the root of the gifts' keys. In this page, nothing that derives a
 * gift's key or counts gifts from a link accepts a guarded one.
 */
import { describe, expect, it } from 'vitest';
import { fundingPlaces } from './funding';
import { deriveKey } from './keys';
import { decodeFragment, encodeLink, giftsOf, readFragment } from './link';
import * as old from './linkBeforeGuard.fixture';
import { plainPlace } from './lock';
import { unlockKey } from './riddle';
import { T_2027 } from './testkit';
import type { PackageLink } from './types';

const O = 'https://egift.cash';
const secret = Uint8Array.from({ length: 16 }, (_, i) => 7 + i * 11);
const fragOf = (url: string): string => url.slice(url.indexOf('#'));
const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text = (s: string): string => b64(new TextEncoder().encode(s));
const spot = plainPlace(deriveKey(secret, 0)).hash;
const spots = [0, 1].map(i => plainPlace(deriveKey(secret, i)).hash);
const tokenId = 'ab'.repeat(32);

/** What a guarded link may carry beside its mark: the fields that say how the gift looks. */
const DRESS: readonly Omit<PackageLink, 'version' | 'secret'>[] = [
    { wrapper: 'signal', many: true },
    { wrapper: 'snowbox', many: true, wish: 'For the whole team, with thanks' },
    { wrapper: 'lixi', many: true, recipe: '1cdft' },
    { wrapper: 'inkwash', many: true, recipe: '1cd', wish: 'Happy new year' },
    { wrapper: 'signal', many: true, item: { tokenId, maxSats: 5n } },
];

/** Every shape of link that existed before the tag. */
const BEFORE: readonly Omit<PackageLink, 'version' | 'secret'>[] = [
    { wrapper: 'signal' },
    { wrapper: 'snowbox', wish: 'Happy birthday' },
    { wrapper: 'snowbox', recipe: '1cdft' },
    { wrapper: 'snowbox', item: { tokenId, maxSats: 123456n } },
    { wrapper: 'inkwash', riddle: 'What says meow?' },
    { wrapper: 'inkwash', wish: 'Hi', riddle: 'What says meow?', spot },
    { wrapper: 'signal', many: true },
    { wrapper: 'signal', many: true, wish: 'w', recipe: 'x' },
    { wrapper: 'signal', many: true, riddle: 'r' },
    { wrapper: 'signal', many: true, riddle: 'r', spots },
    { wrapper: 'signal', opensAt: T_2027 },
    { wrapper: 'signal', riddle: 'r', spot, opensAt: T_2027, riddleWaits: true },
    { wrapper: 'signal', riddle: 'r', showAmount: true },
    { wrapper: 'signal', opensAt: T_2027, showAmount: true },
    { wrapper: 'signal', many: true, showAmount: true },
    { wrapper: 'signal', many: true, opensAt: T_2027, showAmount: true },
    { wrapper: 'signal', many: true, riddle: 'r', spots, opensAt: T_2027, riddleWaits: true, showAmount: true },
    { wrapper: 'signal', many: true, count: 10 },
    { wrapper: 'signal', many: true, count: 100, opensAt: T_2027, showAmount: true, wish: 'w' },
    { wrapper: 'snowbox', item: { tokenId, maxSats: 1n }, recipe: 'x', wish: 'w', riddle: 'r', spot },
];

describe('a guarded link (tag 0x05)', () => {
    it('is written as one record of one byte, the last, and read back to the same link, with and without a password', () => {
        expect(encodeLink({ version: 1, secret: new Uint8Array(16), wrapper: 'lixi', many: true, guarded: { password: false } }, O)).toBe('https://egift.cash/lixi/#1.96.AAAAAAAAAAAAAAAAAAAAAA.lixi.BQEA');
        expect(encodeLink({ version: 1, secret: new Uint8Array(16), wrapper: 'lixi', many: true, guarded: { password: true } }, O)).toBe('https://egift.cash/lixi/#1.96.AAAAAAAAAAAAAAAAAAAAAA.lixi.BQEB');
        for (const dress of DRESS) {
            for (const password of [false, true]) {
                const link: PackageLink = { version: 1, secret, ...dress, guarded: { password } };
                const url = encodeLink(link, O);
                const r = readFragment(fragOf(url));
                expect(r.kind).toBe('link');
                if (r.kind !== 'link') continue;
                expect(r.link).toEqual(link);
                expect(r.link.guarded).toEqual({ password });
                expect(r.link.count).toBeUndefined();
                expect(encodeLink(r.link, O)).toBe(url);
                expect(decodeFragment(fragOf(url))).toEqual(link);
                // The same link without the mark is the same string without the last field.
                const { guarded: _g, ...bare } = link;
                expect(url.startsWith(encodeLink(bare, O) + '.')).toBe(false);
                expect(url.slice(url.lastIndexOf('.'))).toBe(password ? '.BQEB' : '.BQEA');
            }
        }
    });

    it('the page from before the tag (frozen at bc571e5) calls every guarded link "newer", and would never have written one', () => {
        for (const dress of DRESS) {
            for (const password of [false, true]) {
                const link: PackageLink = { version: 1, secret, ...dress, guarded: { password } };
                const frag = fragOf(encodeLink(link, O));
                expect(old.readFragment(frag)).toEqual({ kind: 'newer' });
                expect(old.decodeFragment(frag)).toBeNull();
                // Handed the same value, it writes the link without the mark: it has no way to spell it.
                expect(old.encodeLink(link, O)).not.toBe(encodeLink(link, O));
                expect(old.decodeFragment(fragOf(old.encodeLink(link, O)))?.guarded).toBeUndefined();
            }
        }
    });

    it('every link without the tag is written and read exactly as before it, byte for byte', () => {
        const secrets = [secret, new Uint8Array(16), new Uint8Array(16).fill(0xff)];
        let n = 0;
        for (const s of secrets) {
            for (const shape of BEFORE) {
                const link: PackageLink = { version: 1, secret: s, ...shape };
                const url = encodeLink(link, O);
                expect(url, JSON.stringify(shape, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).toBe(old.encodeLink(link, O));
                const r = readFragment(fragOf(url));
                expect(r).toEqual(old.readFragment(fragOf(url)));
                expect(r.kind).toBe('link');
                if (r.kind === 'link') expect('guarded' in r.link).toBe(false);
                n++;
            }
        }
        expect(n).toBe(60);
        // Every count, as `link100.test.ts` walks them.
        for (let c = 10; c <= 100; c++) {
            const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, count: c };
            expect(encodeLink(link, O)).toBe(old.encodeLink(link, O));
            expect(readFragment(fragOf(encodeLink(link, O)))).toEqual(old.readFragment(fragOf(encodeLink(link, O))));
        }
    });

    it('whatever the last field holds, this page and the page before read it the same unless it holds tag 0x05', () => {
        // Every string of up to three records over the tags 0 to 5 and two this page does not know, with values that are
        // right, wrong and odd. (Tag 0x06, the count of a big link's root, came after: `linkBig.test.ts` reads it.)
        const records: number[][] = [];
        const t = [Math.floor(T_2027 / 0x1000000) % 256, Math.floor(T_2027 / 0x10000) % 256, Math.floor(T_2027 / 0x100) % 256, T_2027 % 256];
        records.push([0, 0], [1, 4, ...t], [1, 4, 0, 0, 0, 1], [1, 3, 1, 2, 3], [2, 0], [2, 1, 0], [3, 0], [3, 1, 1], [4, 1, 9], [4, 1, 10], [4, 1, 100], [4, 1, 101], [4, 2, 0, 10], [8, 0], [8, 1, 0], [7, 2, 1, 2]);
        const heads = [`#1.${64}.${b64(secret)}.signal.`, `#1.${32 + 64}.${b64(secret)}.signal.`, `#1.${8 + 64}.${b64(secret)}.signal.${text('r')}.`, `#1.${8 + 32 + 64}.${b64(secret)}.signal.${text('r')}.`, `#1.${8 + 16 + 64}.${b64(secret)}.signal.${text('r')}.${b64(spot)}.`];
        let n = 0;
        const walk = (bytes: number[], depth: number): void => {
            for (const head of heads) {
                const frag = head + b64(Uint8Array.from(bytes));
                expect(readFragment(frag), frag).toEqual(old.readFragment(frag));
                n++;
            }
            if (depth === 3) return;
            for (const r of records) walk([...bytes, ...r], depth + 1);
        };
        walk([], 0);
        expect(n).toBeGreaterThan(20000);
    });

    it('the value is exactly one byte, and a bit this page does not know is "newer"', () => {
        const head = `#1.${32 + 64}.${b64(secret)}.signal.`;
        expect(readFragment(head + b64(Uint8Array.from([5, 1, 0])))).toEqual({ kind: 'link', link: { version: 1, secret, wrapper: 'signal', many: true, guarded: { password: false } } });
        expect(readFragment(head + b64(Uint8Array.from([5, 1, 1])))).toEqual({ kind: 'link', link: { version: 1, secret, wrapper: 'signal', many: true, guarded: { password: true } } });
        for (let bits = 2; bits <= 255; bits++) {
            expect(readFragment(head + b64(Uint8Array.from([5, 1, bits]))), `${bits}`).toEqual({ kind: 'newer' });
            expect(old.readFragment(head + b64(Uint8Array.from([5, 1, bits]))), `${bits}`).toEqual({ kind: 'newer' });
        }
        // Another length, a value cut off, the tag twice or out of order: not what any page writes.
        for (const bytes of [[5], [5, 0], [5, 1], [5, 2, 0, 0], [5, 2, 0, 1], [5, 0, 5, 1, 0], [5, 1, 0, 5, 1, 0], [5, 1, 0, 4, 1, 10], [5, 1, 0, 3, 0], [5, 1, 0, 0]]) {
            expect(readFragment(head + b64(Uint8Array.from(bytes))), `${bytes}`).toEqual({ kind: 'none' });
        }
        // After it, a tag this page does not know: "newer", as after any other record.
        expect(readFragment(head + b64(Uint8Array.from([5, 1, 0, 7, 0])))).toEqual({ kind: 'newer' });
    });

    it('read: only in a link shared by several, and "newer" beside a riddle, spots, a lock time, the amount shown first or a count', () => {
        const t = [Math.floor(T_2027 / 0x1000000) % 256, Math.floor(T_2027 / 0x10000) % 256, Math.floor(T_2027 / 0x100) % 256, T_2027 % 256];
        const s = b64(secret);
        const g = [5, 1, 0];
        const more = (...bytes: number[]): string => b64(Uint8Array.from(bytes));
        // Without the "shared by several" bit: not a link, with or without anything else.
        expect(readFragment(`#1.64.${s}.signal.${more(...g)}`)).toEqual({ kind: 'none' });
        expect(readFragment(`#1.${4 + 64}.${s}.signal.${text('w')}.${more(...g)}`)).toEqual({ kind: 'none' });
        expect(readFragment(`#1.${8 + 64}.${s}.signal.${text('r')}.${more(...g)}`)).toEqual({ kind: 'newer' });
        // Shared by several, with a riddle, with and without its spots.
        expect(readFragment(`#1.${8 + 32 + 64}.${s}.signal.${text('r')}.${more(...g)}`)).toEqual({ kind: 'newer' });
        expect(readFragment(`#1.${8 + 16 + 32 + 64}.${s}.signal.${text('r')}.${b64(new Uint8Array([...spots[0]!, ...spots[1]!]))}.${more(...g)}`)).toEqual({ kind: 'newer' });
        // A spot field without a riddle was never a link, and is none now.
        expect(readFragment(`#1.${16 + 32 + 64}.${s}.signal.${b64(spot)}.${more(...g)}`)).toEqual({ kind: 'none' });
        // Beside each of the other tags.
        const head = `#1.${32 + 64}.${s}.signal.`;
        expect(readFragment(head + more(1, 4, ...t, ...g))).toEqual({ kind: 'newer' });
        expect(readFragment(head + more(3, 0, ...g))).toEqual({ kind: 'newer' });
        expect(readFragment(head + more(4, 1, 10, ...g))).toEqual({ kind: 'newer' });
        expect(readFragment(head + more(1, 4, ...t, 3, 0, 4, 1, 50, ...g))).toEqual({ kind: 'newer' });
        expect(readFragment(`#1.${8 + 32 + 64}.${s}.signal.${text('r')}.${more(1, 4, ...t, 2, 0, ...g)}`)).toEqual({ kind: 'newer' });
        // What was not a link without the mark is not one with it: the other records keep their own rules.
        expect(readFragment(head + more(2, 0, ...g))).toEqual({ kind: 'none' });
        expect(readFragment(head + more(4, 1, 9, ...g))).toEqual({ kind: 'none' });
        expect(readFragment(head + more(1, 4, 0, 0, 0, 1, ...g))).toEqual({ kind: 'none' });
        // And none of them ever decodes to a link whose secret a page would derive keys from.
        for (const frag of [head + more(1, 4, ...t, ...g), head + more(3, 0, ...g), head + more(4, 1, 10, ...g)]) expect(decodeFragment(frag)).toBeNull();
    });

    it('written: refused beside each of them, and in any spelling but the one', () => {
        const base: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, guarded: { password: false } };
        expect(() => encodeLink(base, O)).not.toThrow();
        const { many: _m, ...single } = base;
        const bad: PackageLink[] = [
            single,
            { ...single, wish: 'w' },
            { ...single, riddle: 'r' },
            { ...single, riddle: 'r', spot },
            { ...single, opensAt: T_2027 },
            { ...base, riddle: 'r' },
            { ...base, riddle: 'r', spots },
            { ...base, opensAt: T_2027 },
            { ...base, showAmount: true },
            { ...base, count: 10 },
            { ...base, count: 100, showAmount: true, opensAt: T_2027 },
            { ...base, riddle: 'r', opensAt: T_2027, riddleWaits: true },
            { ...base, guarded: {} as { password: boolean } },
            { ...base, guarded: { password: 1 } as unknown as { password: boolean } },
            { ...base, guarded: { password: true, turnstile: true } as { password: boolean } },
            { ...base, guarded: true as unknown as { password: boolean } },
            { ...base, guarded: null as unknown as { password: boolean } },
        ];
        for (const link of bad) expect(() => encodeLink(link, O), JSON.stringify(link, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).toThrow();
    });

    it('no helper derives a key, counts gifts or names a place to fund from a guarded link', async () => {
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, guarded: { password: false } };
        expect(() => giftsOf(link)).toThrow('guarded');
        await expect(unlockKey(link)).rejects.toThrow('guarded');
        await expect(unlockKey(link, 'an answer')).rejects.toThrow('guarded');
        // Even handed the very keys the posted secret would give, nothing is funded where it points.
        const own = [0, 1, 2].map(i => deriveKey(secret, i));
        const url = encodeLink(link, O);
        expect(fundingPlaces(url, own, secret)).toBeNull();
        expect(fundingPlaces(url, own)).toBeNull();
        const { guarded: _g, ...bare } = link;
        expect(fundingPlaces(encodeLink(bare, O), own, secret)?.length).toBe(3);
        // The same helpers, for the same link without the mark, are what they were.
        expect(giftsOf(bare)).toBe(9);
        expect(giftsOf({ many: true, count: 40 })).toBe(40);
        expect(giftsOf({})).toBe(1);
        expect((await unlockKey(bare)).sk).toEqual(deriveKey(secret).sk);
    });
});
