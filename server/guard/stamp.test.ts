import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { toHex } from 'ecash-lib';
import { DEFAULT_WRAPPER, FLOOR_SATS } from '../../src/core/limits';
import { placeOfHash } from '../../src/core/lock';
import { STAMP_BIG_ACTION, batchStampScript, isStamp, stampAllScript, stampScript } from '../../src/core/stamp';
import type { TxDetail } from '../../src/core/types';
import { WRAPPERS, offerOf, wrapperById } from '../../src/wrappers';
import { FEE_BIG_SATS, FEE_SMALL_SATS, PROJECT_PKH_HEX } from './fee';
import { ALL, BATCH, BIG, ONE, markerBytes, markerOf, paidWrapper, priceOf, type StampOut } from './stamp';
import { b64 } from './wire';

/*
 * The stamp as the guard reads it in the payment of a new link: the same bytes as the page writes, the same table of
 * prices, and never a wrapper named that the page would not show on a gift of the link.
 */

const fromHex = (h: string): Uint8Array => Uint8Array.from(h.match(/../g) ?? [], x => parseInt(x, 16));
const rnd = (): Uint8Array => crypto.getRandomValues(new Uint8Array(20));
const P2PKH = (hash: Uint8Array): string => `76a914${toHex(hash)}88ac`;
const PROJECT = P2PKH(fromHex(PROJECT_PKH_HEX));
const GIFT = 100_000n;
const ARCH = 'archmoon';
const ARCH_PRICE = 1_000_000n;
const BASKET = 'basket';
/** A wrapper the table names no price for. */
const FREE = WRAPPERS.find(w => offerOf(w).kind === 'free' && w.id !== DEFAULT_WRAPPER)!.id;

describe('the marker', () => {
    const ids = ['a', ARCH, 'abcdefghijklmnopqrstu-9z', 'x-1'];
    it('is byte for byte what the page writes, for every action', () => {
        for (const id of ids) {
            const named = Array.from({ length: 9 }, rnd);
            expect(toHex(markerBytes(id, ONE, [named[0]!]))).toBe(toHex(stampScript(id, named[0]!).bytecode));
            for (const k of [2, 5, 9]) expect(toHex(markerBytes(id, BATCH, named.slice(0, k)))).toBe(toHex(batchStampScript(id, named.slice(0, k)).bytecode));
            expect(toHex(markerBytes(id, ALL))).toBe(toHex(stampAllScript(id).bytecode));
            expect(toHex(markerBytes(id, BIG))).toBe(toHex(stampAllScript(id, STAMP_BIG_ACTION).bytecode));
        }
    });

    it('is read back whole: the wrapper, the action and the places it names', () => {
        const named = [rnd(), rnd(), rnd()];
        expect(markerOf(fromHex(toHex(batchStampScript(ARCH, named).bytecode)))).toEqual({ wrapper: ARCH, action: BATCH, named: named.map(b64) });
        expect(markerOf(fromHex(toHex(stampScript(ARCH, named[0]!).bytecode)))).toEqual({ wrapper: ARCH, action: ONE, named: [b64(named[0]!)] });
        expect(markerOf(fromHex(toHex(stampAllScript(ARCH).bytecode)))).toEqual({ wrapper: ARCH, action: ALL, named: [] });
        expect(markerOf(fromHex(toHex(stampAllScript(ARCH, STAMP_BIG_ACTION).bytecode)))).toEqual({ wrapper: ARCH, action: BIG, named: [] });
    });

    it('refuses anything else', () => {
        const ten = Array.from({ length: 10 }, rnd);
        const one = rnd();
        const bad: Uint8Array[] = [
            new Uint8Array(0),
            Uint8Array.of(0x6a),
            Uint8Array.from([...markerBytes(ARCH, ALL), 0x00]),
            Uint8Array.from([...markerBytes(ARCH, ONE, [one]), 0x00]),
            markerBytes(ARCH, 0x14),
            markerBytes(ARCH, 0x01),
            markerBytes(ARCH, BATCH, [one]),
            markerBytes(ARCH, BATCH, ten),
            markerBytes(ARCH, BATCH, [one, rnd(), one]),
            markerBytes(ARCH, ONE, [one, rnd()]),
            markerBytes(ARCH, ONE),
            markerBytes('Archmoon', ALL),
            markerBytes('arch moon', ALL),
            markerBytes('a'.repeat(25), ALL),
            Uint8Array.from([...markerBytes(ARCH, ONE, [one]).slice(0, -1)]),
        ];
        for (const b of bad) expect(markerOf(b)).toBeNull();
        // A wrong byte in the head.
        const m = markerBytes(ARCH, ALL);
        for (const at of [0, 1, 2, 5, 6, 7, 9]) {
            const c = m.slice();
            c[at] = c[at]! ^ 1;
            expect(markerOf(c)).toBeNull();
        }
    });
});

describe('the price', () => {
    it('is the page\'s own for every wrapper: the same sats, and none where the page asks none', () => {
        for (const w of WRAPPERS) {
            const o = offerOf(w);
            expect(priceOf(w.id)).toBe(o.kind === 'paid' ? o.sats : null);
        }
        expect(priceOf(DEFAULT_WRAPPER)).toBeNull();
        expect(priceOf('nosuchwrapper')).toBeNull();
        expect(priceOf('constructor')).toBeNull();
        expect(priceOf(ARCH)).toBe(ARCH_PRICE);
    });
});

describe('what the guard imports to read a stamp', () => {
    const ROOT = process.cwd();
    /** Every file reached from `start` by its imports (type-only ones aside), and every package named on the way. */
    function reach(start: string): { files: string[]; packages: string[] } {
        const files = new Set<string>();
        const packages = new Set<string>();
        const visit = (file: string): void => {
            if (files.has(file)) return;
            files.add(file);
            const src = readFileSync(file, 'utf8');
            for (const m of src.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^'";]*?\s+from\s+)?'([^']+)'/gm)) {
                if (m[1] !== undefined) continue;
                const spec = m[2]!;
                if (spec.startsWith('.')) visit(resolve(dirname(file), spec.endsWith('.ts') ? spec : spec + '.ts'));
                else packages.add(spec);
            }
        };
        visit(start);
        return { files: [...files], packages: [...packages].sort() };
    }

    it('the price table imports nothing', () => {
        const src = readFileSync(resolve(ROOT, 'src/wrappers/prices.ts'), 'utf8');
        expect(/\bimport\b|\brequire\(/.test(src)).toBe(false);
    });

    it('the stamp reader names only these files, and carries no library of the page with it', () => {
        const src = readFileSync(resolve(ROOT, 'server/guard/stamp.ts'), 'utf8');
        const direct = [...src.matchAll(/^import\s[^;]*?from\s+'([^']+)'/gm)].map(m => m[1]).sort();
        expect(direct).toEqual(['../../src/core/limits', '../../src/wrappers/prices', './fee', './wire']);
        const { packages, files } = reach(resolve(ROOT, 'server/guard/stamp.ts'));
        expect(packages).toEqual(['@noble/hashes/hmac.js', '@noble/hashes/sha2.js']);
        expect(files.some(f => f.endsWith('/src/core/index.ts') || f.endsWith('/src/core/stamp.ts'))).toBe(false);
    });
});

/* ---- The decision ---- */

interface SpecOut {
    readonly script: string;
    readonly sats: bigint;
    readonly token?: boolean;
}
type Spec = readonly SpecOut[];

/** The outputs as the guard's adapter gives them. */
const serverOf = (tx: Spec): StampOut[] =>
    tx.map(o => {
        const m = /^76a914([0-9a-f]{40})88ac$/.exec(o.script);
        return { pkh: m ? b64(fromHex(m[1]!)) : null, sats: o.sats, token: o.token === true, ...(o.script.startsWith('6a') ? { data: fromHex(o.script) } : {}) };
    });
/** The same transaction as the page reads it: from a giver's own coin, in no block yet. */
const pageOf = (tx: Spec): TxDetail => ({
    inputs: [P2PKH(Uint8Array.from({ length: 20 }, () => 0x11))],
    outputs: tx.map(o => ({ sats: o.sats, script: o.script, ...(o.token === true ? { token: { tokenId: 'a1'.repeat(32), kind: 'alp' as const, atoms: 1n, baton: false } } : {}) })),
});

const gift = (hash: Uint8Array, sats = GIFT, token = false): SpecOut => ({ script: P2PKH(hash), sats, ...(token ? { token } : {}) });
const pay = (sats: bigint): SpecOut => ({ script: PROJECT, sats });
const change = (): SpecOut => ({ script: P2PKH(rnd()), sats: 123_456n });
const one = (id: string, hash: Uint8Array): SpecOut => ({ script: toHex(stampScript(id, hash).bytecode), sats: 0n });
const batch = (id: string, hashes: readonly Uint8Array[]): SpecOut => ({ script: toHex(batchStampScript(id, hashes).bytecode), sats: 0n });
const all = (id: string, big = false): SpecOut => ({ script: toHex(stampAllScript(id, big ? STAMP_BIG_ACTION : undefined).bytecode), sats: 0n });
const gifts = (n: number): Uint8Array[] => Array.from({ length: n }, rnd);
const projectOf = (txs: readonly Spec[]): bigint => txs.flat().reduce((s, o) => (o.script === PROJECT ? s + o.sats : s), 0n);

/** What the guard names for these transactions, as `new` asks it. */
const decide = (txs: readonly Spec[], hashes: readonly Uint8Array[], fee = 0): string | null =>
    paidWrapper({ txs: txs.map(serverOf), gifts: hashes.map(b64), fee, project: projectOf(txs) });

/**
 * Does the page show `id` on every gift? A gift's stamp may be in any of the transactions; a stamp of every gift
 * (0x12, 0x13) is its first funding when no other transaction pays it the floor in XEC.
 */
function pageShowsEvery(txs: readonly Spec[], hashes: readonly Uint8Array[], id: string): boolean {
    const offer = offerOf(wrapperById(id)!);
    if (offer.kind !== 'paid') return false;
    return hashes.every(hash => {
        const place = placeOfHash({}, hash);
        const xec = (tx: Spec): boolean => tx.some(o => o.script === place.script && o.token !== true && o.sats >= FLOOR_SATS);
        return txs.some((tx, at) => isStamp(pageOf(tx), id, place, offer, xec(tx) && !txs.some((other, k) => k !== at && xec(other))));
    });
}

describe('the wrapper a new link paid for', () => {
    const named: { name: string; txs: Spec[]; hashes: Uint8Array[]; fee: number; id: string }[] = [];
    {
        const h = gifts(5);
        named.push({ name: 'a stamp of up to nine, the price and the fee in one output', txs: [[batch(ARCH, h), ...h.map(x => gift(x)), pay(ARCH_PRICE + BigInt(FEE_SMALL_SATS)), change()]], hashes: h, fee: FEE_SMALL_SATS, id: ARCH });
    }
    {
        const h = gifts(40);
        named.push({ name: 'a stamp of every gift, ten to a hundred', txs: [[all(ARCH), ...h.map(x => gift(x)), pay(ARCH_PRICE + BigInt(FEE_SMALL_SATS)), change()]], hashes: h, fee: FEE_SMALL_SATS, id: ARCH });
    }
    {
        const h = gifts(3);
        named.push({
            name: 'the price in the stamped payment and the fee paid on its own afterwards',
            txs: [
                [batch(ARCH, h), ...h.map(x => gift(x)), pay(ARCH_PRICE), change()],
                [pay(BigInt(FEE_SMALL_SATS)), gift(h[0]!, 546n), change()],
            ],
            hashes: h,
            fee: FEE_SMALL_SATS,
            id: ARCH,
        });
    }
    {
        const h = gifts(18);
        named.push({
            name: 'a split into payments of nine, each stamped and each paying the price',
            txs: [
                [batch(BASKET, h.slice(0, 9)), ...h.slice(0, 9).map(x => gift(x)), pay(500_000n), change()],
                [batch(BASKET, h.slice(9)), ...h.slice(9).map(x => gift(x)), pay(500_000n), change()],
            ],
            hashes: h,
            fee: 0,
            id: BASKET,
        });
    }
    {
        const h = gifts(10);
        named.push({
            name: 'a split that ends in a payment of one gift, stamped as one',
            txs: [
                [batch(ARCH, h.slice(0, 9)), ...h.slice(0, 9).map(x => gift(x)), pay(ARCH_PRICE + BigInt(FEE_SMALL_SATS)), change()],
                [one(ARCH, h[9]!), gift(h[9]!), pay(ARCH_PRICE), change()],
            ],
            hashes: h,
            fee: FEE_SMALL_SATS,
            id: ARCH,
        });
    }
    {
        const h = gifts(150);
        named.push({ name: 'a big link stamped in one payment', txs: [[all(ARCH, true), ...h.map(x => gift(x)), pay(ARCH_PRICE + BigInt(FEE_BIG_SATS)), change()]], hashes: h, fee: FEE_BIG_SATS, id: ARCH });
    }
    {
        const h = gifts(9);
        named.push({
            name: 'a top-up of the gifts a payment left out, with its own stamp and price',
            txs: [
                [batch(ARCH, h), ...h.slice(0, 7).map(x => gift(x)), pay(ARCH_PRICE), change()],
                [batch(ARCH, h.slice(7)), ...h.slice(7).map(x => gift(x)), pay(ARCH_PRICE), change()],
            ],
            hashes: h,
            fee: 0,
            id: ARCH,
        });
    }
    {
        const h = gifts(12);
        named.push({
            name: 'a link of a token, its token sent to every gift in a payment of its own',
            txs: [
                [all(ARCH), ...h.map(x => gift(x)), pay(ARCH_PRICE), change()],
                h.map(x => gift(x, 546n, true)),
            ],
            hashes: h,
            fee: 0,
            id: ARCH,
        });
    }
    for (const c of named) {
        it(`is named for ${c.name}, and the page shows it on every gift`, () => {
            expect(decide(c.txs, c.hashes, c.fee)).toBe(c.id);
            expect(pageShowsEvery(c.txs, c.hashes, c.id)).toBe(true);
        });
    }

    it('is named for none of these', () => {
        const h = gifts(4);
        const g = h.map(x => gift(x));
        const big = gifts(150);
        const cases: [string, Spec[], Uint8Array[], number][] = [
            ['no stamp', [[...g, pay(ARCH_PRICE)]], h, 0],
            ['the project paid less than the price', [[batch(ARCH, h), ...g, pay(ARCH_PRICE - 1n)]], h, 0],
            ['the price split over two outputs', [[batch(ARCH, h), ...g, pay(ARCH_PRICE / 2n), pay(ARCH_PRICE / 2n)]], h, 0],
            ['the project paid less than the price and the fee together', [[batch(ARCH, h), ...g, pay(ARCH_PRICE)]], h, FEE_SMALL_SATS],
            ['a stamp of the default wrapper', [[batch(DEFAULT_WRAPPER, h), ...g, pay(ARCH_PRICE)]], h, 0],
            ['a stamp of a free wrapper', [[batch(FREE, h), ...g, pay(ARCH_PRICE)]], h, 0],
            ['a stamp of no wrapper there is', [[batch('nosuchwrapper', h), ...g, pay(ARCH_PRICE)]], h, 0],
            ['two data outputs', [[batch(ARCH, h), all(ARCH), ...g, pay(ARCH_PRICE * 2n)]], h, 0],
            ['a gift the stamp does not name', [[batch(ARCH, h.slice(0, 3)), ...g, pay(ARCH_PRICE)]], h, 0],
            ['a named gift the stamped payment does not fund', [[batch(ARCH, h), ...g.slice(0, 3), pay(ARCH_PRICE)], [h[3]!].map(x => gift(x))], h, 0],
            ['a plain stamp of a gift its payment does not fund', [[batch(ARCH, h.slice(0, 3)), ...g.slice(0, 3), pay(ARCH_PRICE)], [one(ARCH, h[3]!), pay(ARCH_PRICE)], [gift(h[3]!)]], h, 0],
            ['one payment of a split unstamped', [[batch(ARCH, h.slice(0, 2)), ...g.slice(0, 2), pay(ARCH_PRICE)], [...g.slice(2), pay(ARCH_PRICE)]], h, 0],
            ['payments stamped for two wrappers', [[batch(ARCH, h.slice(0, 2)), ...g.slice(0, 2), pay(ARCH_PRICE)], [batch(BASKET, h.slice(2)), ...g.slice(2), pay(500_000n)]], h, 0],
            ['a gift read at its place only', [[batch(ARCH, h.slice(0, 3)), ...g.slice(0, 3), pay(ARCH_PRICE)]], h, 0],
            ['a stamp of every gift in more than 103 outputs', [[all(ARCH), ...gifts(100).map(x => gift(x)), ...g, pay(ARCH_PRICE)]], h, 0],
            ['a stamp of every gift whose gift another payment also funds', [[all(ARCH), ...g, pay(ARCH_PRICE)], [gift(h[0]!)]], h, 0],
            ['a stamp of every gift that pays a gift in a token output only', [[all(ARCH), ...g.slice(0, 3), gift(h[3]!, GIFT, true), pay(ARCH_PRICE)]], h, 0],
            ['a big link a wallet paid in two, the second unstamped', [[all(ARCH, true), ...big.slice(0, 100).map(x => gift(x)), pay(ARCH_PRICE)], big.slice(100).map(x => gift(x))], big, 0],
            ['a big link whose top-up is unstamped', [[all(ARCH, true), ...big.slice(0, 147).map(x => gift(x)), pay(ARCH_PRICE)], big.slice(147).map(x => gift(x))], big, 0],
            ['the project as a gift', [[batch(ARCH, [...h, fromHex(PROJECT_PKH_HEX)]), ...g, pay(ARCH_PRICE)]], [...h, fromHex(PROJECT_PKH_HEX)], 0],
            ['a stamp that names the project', [[batch(ARCH, [...h, fromHex(PROJECT_PKH_HEX)]), ...g, pay(ARCH_PRICE)]], h, 0],
        ];
        for (const [name, txs, hashes, fee] of cases) expect(decide(txs, hashes, fee), name).toBeNull();
        // The same payment with the price and the fee each paid in full is named.
        expect(decide([[batch(ARCH, h), ...g, pay(ARCH_PRICE + BigInt(FEE_SMALL_SATS))]], h, FEE_SMALL_SATS)).toBe(ARCH);
    });

    it('never throws, whatever it is given', () => {
        const odd = [[{ pkh: null, data: 5 as unknown as Uint8Array }], [null as unknown as StampOut], [{ pkh: 'x', sats: -1n }]] as StampOut[][];
        expect(paidWrapper({ txs: odd, gifts: ['x'], fee: 0, project: 0n })).toBeNull();
        expect(paidWrapper({ txs: null as unknown as StampOut[][], gifts: ['x'], fee: 0, project: 0n })).toBeNull();
        expect(paidWrapper({ txs: [], gifts: [], fee: 0, project: 0n })).toBeNull();
    });
});
