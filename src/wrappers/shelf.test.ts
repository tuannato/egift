import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOCK_SHELF, SHELF } from './shelf.gen';
import { isBare, lockLook, shelfLook } from './shelf';
import { dressed } from './looks';
import { LOCK_WRAPPER, WRAPPERS } from './index';
import { picksOf } from './picks';
import { SCENES } from './scenes.gen';
import type { WrapperDef } from '../stage/format';

const FIELDS = ['id', 'name', 'blurb', 'credit', 'ambient', 'theme', 'focus', 'size', 'backdrop'] as const;
const entry = (def: WrapperDef) => ({ ...Object.fromEntries(FIELDS.filter(k => def[k] !== undefined).map(k => [k, def[k]])), tune: def.sound?.score !== undefined, picks: picksOf(def) });
const plain = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

describe('the shelf', () => {
    it('is what the definitions say: run `node scripts/shelf.mjs` after a wrapper is added or its words, colours or size change', () => {
        expect(plain(SHELF)).toEqual(plain(WRAPPERS.map(entry)));
        expect(plain(LOCK_SHELF)).toEqual(plain(entry(LOCK_WRAPPER)));
    });

    it('says which wrappers have a tune of their own and give each gift a picture of its own', () => {
        // Every wrapper today has one; the field is there for the one that will not (the quiet choice is then not offered).
        expect(SHELF.every(s => s.tune === true)).toBe(true);
        expect(SHELF.filter(s => s.picks > 0).map(s => s.id).sort()).toEqual(['claw', 'echan', 'plushies']);
    });
});

describe('the scenes list', () => {
    it('has one loader for each wrapper on the shelf and for the lock, in the shelf order, and nothing else', () => {
        expect(Object.keys(SCENES)).toEqual([...WRAPPERS.map(w => w.id), LOCK_WRAPPER.id]);
    });

    it('each loader brings the definition of its own id (all of them, fetched one by one)', async () => {
        for (const [id, load] of Object.entries(SCENES)) {
            const def = await load();
            expect(def.id, id).toBe(id);
            expect(def, id).toBe(id === LOCK_WRAPPER.id ? LOCK_WRAPPER : WRAPPERS.find(w => w.id === id));
        }
    });

    it('is written out as literal imports, one per wrapper, so that each scene is a file of its own', () => {
        const text = readFileSync('src/wrappers/scenes.gen.ts', 'utf8');
        const imports = [...text.matchAll(/import\('\.\/([a-z0-9-]+)'\)/g)].map(m => m[1]);
        expect(imports.length).toBe(WRAPPERS.length + 1);
        expect(text).not.toMatch(/import\(`/);
        expect(text).not.toMatch(/import\([^'"]/);
    });
});

describe("the shelf's look of a wrapper, without its scene", () => {
    it('is dressed by any look exactly as the full wrapper is, in everything a frame reads, and draws nothing', () => {
        const frame = (d: WrapperDef) => plain({ id: d.id, name: d.name, credit: d.credit, theme: d.theme, ambient: d.ambient, backdrop: d.backdrop, size: d.size, focus: d.focus });
        const looks = ['', '1ca', '1cb', '1c9', '1fs', '1fm', '1cafs', '1sq', '1aa', '1ab', '1ac', '1cbfmsqaa', '1cz', 'zz'];
        for (const full of [...WRAPPERS, LOCK_WRAPPER]) {
            const light = full === LOCK_WRAPPER ? lockLook() : shelfLook(full.id)!;
            expect(light, full.id).toBeDefined();
            expect(isBare(light), full.id).toBe(true);
            expect(isBare(full), full.id).toBe(false);
            expect(full === LOCK_WRAPPER ? lockLook() : shelfLook(full.id), full.id).toBe(light);
            for (const r of looks) {
                const a = dressed(light, r);
                expect(frame(a), `${full.id} ${r}`).toEqual(frame(dressed(full, r)));
                expect(isBare(a), `${full.id} ${r}`).toBe(true);
                expect(a.sound, `${full.id} ${r}`).toBeUndefined();
            }
        }
    });

    it('is none for an id the shelf does not have', () => {
        for (const id of ['nosuch', 'constructor', '__proto__', 'toString', '', 'lock']) expect(shelfLook(id), id).toBeUndefined();
    });
});
