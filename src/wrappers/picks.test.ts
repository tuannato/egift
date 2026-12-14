import { describe, expect, it } from 'vitest';
import { FIXTURE as fixture } from '../stage/fixture';
import { placeOfHash } from '../core';
import { wrapperProblems, type WrapperDef } from '../stage';
import { poseAt } from '../stage/timeline';
import { WRAPPERS } from './index';
import { colourwaysOf } from './looks';
import { giftNumber, nextPick, pickAt, pickOf, picked, picksOf } from './picks';

const ANIMALS = Array.from({ length: 12 }, (_, i) => `toy-${i}.svg`);
const layer = fixture.layers[0]!;
const plain: WrapperDef = fixture;
const def: WrapperDef = { ...fixture, layers: [...fixture.layers, { ...layer, id: 'held', art: ANIMALS[0]!, picks: ANIMALS }, { ...layer, id: 'won', art: ANIMALS[0]!, picks: ANIMALS }] };
/** Real addresses, of hashes that are nobody's. */
let seed = 7;
const byte = (): number => ((seed = (seed * 16807) % 2147483647) >> 8) & 255;
const address = (): string => placeOfHash({}, Uint8Array.from({ length: 20 }, byte)).address;

describe('a picture of its own for each gift', () => {
    it('a wrapper with none to choose from is left as it is', () => {
        expect(picksOf(plain)).toBe(0);
        expect(pickOf(plain)).toBeUndefined();
        expect(pickOf(undefined)).toBeUndefined();
        expect(picked(plain, 7)).toBe(plain);
        expect(nextPick(plain)).toBe(plain);
    });

    it('every layer that has them wears the same one, counted round; nothing else changes', () => {
        expect(wrapperProblems(def)).toEqual([]);
        for (const n of [0, 5, 11, 12, 29]) {
            const d = picked(def, n);
            expect(wrapperProblems(d)).toEqual([]);
            expect(pickOf(d)).toBe(n % 12);
            expect(d.layers.filter(l => l.picks).map(l => l.art)).toEqual([ANIMALS[n % 12], ANIMALS[n % 12]]);
            expect(d.layers.filter(l => !l.picks)).toEqual(def.layers.filter(l => !l.picks));
            expect(d.sound).toBe(def.sound);
            expect(d.open).toBe(def.open);
            expect(picked(def, n)).toBe(d);
        }
        expect(picked(def, 12)).toBe(def);
        for (const odd of [-1, 0.5, NaN, Infinity]) expect(picked(def, odd)).toBe(def);
    });

    it('two places that share a picture in one list are told apart by the other', () => {
        const words = ANIMALS.map((_, i) => `word-${i % 3}.svg`);
        for (const pair of [[ANIMALS, words], [words, ANIMALS]]) {
            const d: WrapperDef = { ...fixture, layers: [...fixture.layers, ...pair.map((picks, k) => ({ ...layer, id: `p${k}`, art: picks[0]!, picks }))] };
            expect(wrapperProblems(d)).toEqual([]);
            for (let n = 0; n < 12; n++) {
                expect(pickOf(picked(d, n))).toBe(n);
                expect(picked(d, n).layers.at(-2)!.art).toBe(pair[0]![n]);
                expect(picked(d, n).layers.at(-1)!.art).toBe(pair[1]![n]);
            }
        }
    });

    it('a gift wears the same one each time; the first twelve of a link are all different', () => {
        for (let k = 0; k < 40; k++) {
            const at = address();
            expect(giftNumber(at, 3)).toBe(giftNumber(at, 3));
            expect(new Set(Array.from({ length: 12 }, (_, i) => pickOf(picked(def, giftNumber(at, i))))).size).toBe(12);
        }
    });

    it('over many gifts each one comes about as often as any other', () => {
        const seen = new Array<number>(12).fill(0);
        for (let k = 1; k <= 6000; k++) seen[giftNumber(address()) % 12]!++;
        // 500 each on average.
        for (const n of seen) {
            expect(n).toBeGreaterThan(400);
            expect(n).toBeLessThan(600);
        }
    });

    it('a look at it in the shop shows the next one each time', () => {
        const first = pickOf(nextPick(def))!;
        expect(pickOf(nextPick(def))).toBe((first + 1) % 12);
    });

    it('a list that cannot be one is refused', () => {
        const held = (x: Record<string, unknown>): string[] => wrapperProblems({ ...fixture, layers: [...fixture.layers, { ...layer, id: 'held', art: 'a.svg', ...x }] });
        expect(held({ picks: ['a.svg', 'b.svg'] })).toEqual([]);
        for (const picks of [[], ['a.svg'], 'a.svg', ['a.svg', '../b.svg'], ['a.svg', 3], ['b.svg', 'c.svg'], Array.from({ length: 25 }, (_, i) => (i ? `b${i}.svg` : 'a.svg'))]) expect(held({ picks }).length, JSON.stringify(picks)).toBeGreaterThan(0);
        const two = wrapperProblems({ ...fixture, layers: [...fixture.layers, { ...layer, id: 'x', art: 'a.svg', picks: ['a.svg', 'b.svg'] }, { ...layer, id: 'y', art: 'a.svg', picks: ['a.svg', 'b.svg', 'c.svg'] }] });
        expect(two.length).toBeGreaterThan(0);
    });

    it('on the shelf, the picture a gift wears is not seen before it opens, and is seen once it has', () => {
        const some = WRAPPERS.filter(w => picksOf(w) > 0);
        expect(some.map(w => w.id)).toEqual(['claw', 'plushies', 'echan']);
        for (const w of some) {
            const own = w.layers.filter(l => l.picks);
            // A closed wrapper is shown on many screens before it is known which gift it is.
            for (const l of own) expect(l.start?.opacity, `${w.id} ${l.id}`).toBe(0);
            for (const s of w.idle ?? []) expect(own.map(l => l.id), w.id).not.toContain(s.layer);
            const end = poseAt(w, Infinity);
            expect(own.some(l => end[l.id]!.opacity === 1), w.id).toBe(true);
            // A colourway paints the pictures a wrapper names, not the ones it may wear.
            expect(colourwaysOf(w.id), w.id).toEqual([]);
        }
    });
});

describe('the picture a gift wears, worked out without the scene', () => {
    it('is the one the wrapper itself gives, for every wrapper that has pictures and any gift number', () => {
        let seen = 0;
        for (const def of WRAPPERS) {
            const count = picksOf(def);
            if (count === 0) continue;
            for (const n of [0, 1, 2, 3, count - 1, count, count + 1, 2 * count + 3, 12345, 2 ** 31 + 7, giftNumber('ecash:qqq', 5)]) {
                expect(pickAt(count, n), `${def.id} ${n}`).toBe(pickOf(picked(def, n)));
                seen++;
            }
        }
        expect(seen).toBeGreaterThan(0);
        expect(pickAt(0, 3)).toBeUndefined();
        expect(pickAt(4, -1)).toBeUndefined();
        expect(pickAt(4, 1.5)).toBeUndefined();
    });
});
