/*
 * Taking every gift of a big link home at once (`takeAll.ts`), against the demo chain at 101, 500 and 1000 gifts:
 * what is left is read in batches or place by place, every coin at a place; the transactions are cut by
 * bytes, pay one address, and each coin is signed by its own gift's key (held here against the signature rule written
 * out by hand, `testkit.ts`); token coins stay where they are; a gift taken by a receiver at the same moment is left
 * out of a transaction built again; a take that may still be on its way is settled before another is signed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { Address, Script, Tx, TxBuilder, parseAlp, parseEmppScript, parseSlp } from 'ecash-lib';
import { createDemoChain, type DemoChain } from './chain/demo';
import { getEcc } from './keys';
import { DUST_SATS } from './limits';
import { encodeLink, giftsOf } from './link';
import { P2PKH_INPUT_BYTES } from './lock';
import { rescueLine } from './rescue';
import { sendScript } from './tokenTx';
import { REBUILDS_MAX, TAKE_TX_MAX_BYTES, buildTakeAll, isAsMeant, guardedRootGifts, forgetTakes, readLeft, settleTakeAll, takeAll, takeAllEstimate, takeOnItsWay, takeRunning, topUps, type LeftReading, type RootGift, type ManyReader, type TxMeant } from './takeAll';
import { T_2027, hexToBytes, plainGift, pushesOf, readRawTx, sighashAll } from './testkit';
import { ChainError, SweepError } from './types';
import type { Chain, Coin, CoinToken, PackageLink, TxDetail } from './types';

const secret = Uint8Array.from({ length: 16 }, (_, i) => 40 + i * 7);
const O = 'https://egift.cash';
/** The root link of a guarded link of `n` gifts, as the giver's page writes it: a count of its own above a hundred, today's count tag from ten, none below. */
const root = (n: number): PackageLink => ({ version: 1, secret, wrapper: 'signal', many: true, ...(n > 100 ? { rootCount: n } : n > 9 ? { count: n } : {}) });
const rootGifts = (link: PackageLink): readonly RootGift[] => {
    const r = guardedRootGifts(rescueLine(encodeLink(link, O)));
    if (r === null) throw new Error('Not a guarded root');
    return r.gifts;
};
const home = plainGift(new Uint8Array(16).fill(9));
const WALLET = `76a914${'11'.repeat(20)}88ac`;
const txidOf = (s: string): string => [...sha256(new TextEncoder().encode(s))].map(b => b.toString(16).padStart(2, '0')).join('');

const giftCache = new Map<number, readonly RootGift[]>();
const giftsFor = (n: number): readonly RootGift[] => {
    let g = giftCache.get(n);
    if (g === undefined) giftCache.set(n, (g = rootGifts(root(n))));
    return g;
};

/** One wallet payment that funds gifts `from` to `to - 1`, each with `sats(i)`, as one transaction of many outputs. */
function fundRange(d: DemoChain, gifts: readonly RootGift[], from: number, to: number, name: string, sats: (i: number) => bigint = () => 1000n): string {
    const txid = txidOf(name);
    const part = gifts.slice(from, to);
    const tx: TxDetail = { txid, inputs: [WALLET], outputs: part.map(g => ({ sats: sats(g.index), script: g.place.script })) };
    part.forEach((g, j) => d.fund(g.place.address, sats(g.index), { txid, outIdx: j, tx }));
    return txid;
}

const many = (d: DemoChain): ManyReader => ({ readMany: a => d.readMany(a) });
/** A batch reader that is never there: every place is read on its own. */
const noBatch: ManyReader = { readMany: () => Promise.reject(new ChainError('rejected')) };
const coin = (name: string, sats: bigint, more: Partial<Coin> = {}): Coin => ({ txid: txidOf(name), outIdx: 0, sats, token: false, final: true, ...more });
/** A reading of the chain where gift `i` holds `coins[i]`, as `readLeft` makes it from a node that says so. */
function readingOf(gifts: readonly RootGift[], coins: Record<number, readonly Coin[]>): Promise<LeftReading> {
    const at = new Map(gifts.map(g => [g.place.address, coins[g.index] ?? []]));
    return readLeft(createDemoChain(), { readMany: async a => a.map(x => at.get(x) ?? []) }, gifts);
}

beforeEach(() => forgetTakes());

/** Every input of a signed take is spent by the key of the gift whose place held the coin, by the signature rule itself. */
function ownKeysSigned(raw: Uint8Array, gifts: readonly RootGift[], coins: Map<string, { index: number; sats: bigint }>, sample = 12): void {
    const tx = readRawTx(raw);
    const ecc = getEcc();
    const picks = new Set([0, tx.inputs.length - 1, ...Array.from({ length: sample }, (_, k) => Math.floor((k * tx.inputs.length) / sample))]);
    for (const i of picks) {
        const input = tx.inputs[i]!;
        const txid = [...input.txidLE].reverse().map(b => b.toString(16).padStart(2, '0')).join('');
        const coin = coins.get(`${txid}:${input.outIdx}`)!;
        expect(coin, `input ${i}`).toBeDefined();
        const gift = gifts[coin.index]!;
        const [sig, pk] = pushesOf(input.script);
        expect(pk).toEqual(gift.key.pk);
        expect(sig!.length).toBe(65);
        expect(input.sequence).toBe(0xffffffff);
        const digest = sighashAll(tx, i, hexToBytes(gift.place.script), coin.sats, sha256);
        expect(() => ecc.schnorrVerify(sig!.subarray(0, 64), digest, gift.key.pk)).not.toThrow();
        // Signed over its own amount and nobody else's key.
        expect(() => ecc.schnorrVerify(sig!.subarray(0, 64), sighashAll(tx, i, hexToBytes(gift.place.script), coin.sats + 1n, sha256), gift.key.pk)).toThrow();
    }
    expect(tx.locktime).toBe(0);
    expect(raw.length).toBeLessThanOrEqual(TAKE_TX_MAX_BYTES);
}
/** The same, for a transaction of the XEC alone: one output. */
function holdsSignatures(raw: Uint8Array, gifts: readonly RootGift[], coins: Map<string, { index: number; sats: bigint }>, sample = 12): void {
    ownKeysSigned(raw, gifts, coins, sample);
    expect(readRawTx(raw).outputs.length).toBe(1);
}

const coinMap = (left: LeftReading): Map<string, { index: number; sats: bigint }> => new Map(left.holdings.flatMap(h => h.coins.map(c => [`${c.txid}:${c.outIdx}`, { index: h.index, sats: c.sats }] as const)));

describe('the gifts of a guarded link', () => {
    it('are the root secret\'s keys at their plain places, read from the rescue line', () => {
        const link = root(1000);
        const r = guardedRootGifts(rescueLine(encodeLink(link, O)));
        expect(r?.link).toEqual(link);
        const gifts = r!.gifts;
        expect(gifts.length).toBe(1000);
        for (const i of [0, 1, 500, 999]) {
            const g = plainGift(secret, i);
            expect(gifts[i]!.index).toBe(i);
            expect(gifts[i]!.place).toEqual(g.place);
            expect(gifts[i]!.key.sk).toEqual(g.sk);
        }
        expect(new Set(gifts.map(g => g.place.address)).size).toBe(1000);
        // A big root is the root of a guarded link whichever way it is pasted.
        expect(guardedRootGifts(encodeLink(link, O))?.gifts.length).toBe(1000);
        expect(guardedRootGifts(` ${encodeLink(link, O).slice(encodeLink(link, O).indexOf('#'))} `)?.gifts.length).toBe(1000);
        // The reader made for links of at most a hundred gifts still refuses it.
        expect(() => giftsOf(link)).toThrow();
    });

    it('of 2, 40 and 100 gifts: the rescue line\'s root, as many places as a shared link of that count has', () => {
        // Two gifts: a shared link with no count, read at its nine places, as every reader of it does.
        expect(rootGifts(root(2)).length).toBe(9);
        expect(rootGifts(root(40)).length).toBe(40);
        expect(rootGifts(root(100)).length).toBe(100);
        expect(rootGifts(root(100))[99]!.place).toEqual(plainGift(secret, 99).place);
        // With the amount shown first, as a guarded link may be made: the same gifts.
        expect(rootGifts({ ...root(40), showAmount: true }).map(g => g.place)).toEqual(rootGifts(root(40)).map(g => g.place));
    });

    it('are never read from a plain link, a posted link, a riddle, a timed or a token link', () => {
        const line = (l: PackageLink): string => rescueLine(encodeLink(l, O));
        // The same root pasted as a link: a plain shared link, not a giver's rescue line.
        for (const n of [2, 40, 100]) expect(guardedRootGifts(encodeLink(root(n), O))).toBeNull();
        expect(guardedRootGifts(line({ version: 1, secret, wrapper: 'signal' }))).toBeNull();
        expect(guardedRootGifts(line({ version: 1, secret, wrapper: 'signal', many: true, guarded: { password: false } }))).toBeNull();
        expect(guardedRootGifts(encodeLink({ version: 1, secret, wrapper: 'signal', many: true, guarded: { password: true } }, O))).toBeNull();
        expect(guardedRootGifts(line({ ...root(2), riddle: 'r' }))).toBeNull();
        expect(guardedRootGifts(line({ ...root(2), opensAt: T_2027 }))).toBeNull();
        expect(guardedRootGifts(line({ ...root(2), item: { tokenId: 'ab'.repeat(32), maxSats: 1n } }))).toBeNull();
        expect(guardedRootGifts('egift-rescue:nothing')).toBeNull();
        expect(guardedRootGifts('')).toBeNull();
        expect(rootGifts(root(101)).length).toBe(101);
    });
});

describe('reading what is left', () => {
    it('reads 1000 places in two batched questions', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(1000);
        fundRange(d, gifts, 0, 1000, 'fund-1000');
        let asked = 0;
        const reader: ManyReader = {
            readMany: a => {
                asked++;
                expect(a.length).toBeLessThanOrEqual(500);
                return d.readMany(a);
            },
        };
        const reads: string[] = [];
        const chain: Chain = { ...d, read: a => (reads.push(a), d.read(a)) };
        const left = await readLeft(chain, reader, gifts);
        expect(asked).toBe(2);
        expect(reads.length).toBe(0);
        expect(left.giftsLeft).toBe(1000);
        expect(left.xecSats).toBe(1_000_000n);
        expect(left.unread).toEqual([]);
    });

    it('finds every coin at a place, a wallet\'s second payment and a top-up after funding among them, by either road', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(1000);
        // The wallet split the payment: gifts 0-599 in one transaction, 600-999 in a second.
        fundRange(d, gifts, 0, 600, 'split-a');
        fundRange(d, gifts, 600, 1000, 'split-b', () => 1500n);
        // Gift 20 was paid again later, in a payment of its own.
        d.fund(gifts[20]!.place.address, 50_000n);
        // Receivers took two gifts.
        d.steal(gifts[5]!.place.address);
        d.steal(gifts[800]!.place.address);
        for (const reader of [many(d), noBatch, undefined]) {
            const left = await readLeft(d, reader, gifts);
            expect(left.giftsLeft).toBe(998);
            expect(left.xecSats).toBe(599n * 1000n + 50_000n + 399n * 1500n);
            expect(left.holdings.find(h => h.index === 20)!.coins.length).toBe(2);
        }
    });

    it('reads every place on its own, three at a time, when no batch can be asked', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101');
        let now = 0;
        let most = 0;
        let reads = 0;
        const chain: Chain = {
            ...d,
            read: async a => {
                reads++;
                most = Math.max(most, ++now);
                await new Promise(r => setTimeout(r, 1));
                now--;
                return d.read(a);
            },
        };
        const left = await readLeft(chain, noBatch, gifts);
        expect(most).toBe(3);
        expect(reads).toBe(101);
        expect(left.giftsLeft).toBe(101);
    });

    it('lists the places no node answered for, and counts nothing of them', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-b');
        const dark = new Set([gifts[7]!.place.address, gifts[42]!.place.address]);
        const chain: Chain = { ...d, read: a => (dark.has(a) ? Promise.reject(new ChainError('offline')) : d.read(a)) };
        const left = await readLeft(chain, noBatch, gifts);
        expect(left.unread).toEqual([7, 42]);
        expect(left.giftsLeft).toBe(99);
        // A take goes on with what was read, and says what was not.
        const r = await takeAll({ chain, many: noBatch, gifts, to: home.address });
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.unread).toEqual([7, 42]);
        expect(r.txs.map(t => t.state)).toEqual(['sent']);
        expect(r.txs[0]!.gifts.length).toBe(99);
        // Nothing read at all is no answer, never "nothing there".
        const dark2: Chain = { ...d, read: () => Promise.reject(new ChainError('offline')) };
        await settleTakeAll(d, gifts, r.txs, { timeoutMs: 2000 });
        expect(await takeAll({ chain: dark2, many: noBatch, gifts, to: home.address })).toMatchObject({ kind: 'error', code: 'offline' });
    });
});

describe('the transactions of a take', () => {
    it('101 gifts: one transaction to one address, every coin signed by its own gift\'s key', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-c', i => 1000n + BigInt(i));
        const left = await readLeft(d, many(d), gifts);
        const plan = buildTakeAll({ gifts, left, to: home.address });
        expect(plan.txs.length).toBe(1);
        const t = plan.txs[0]!;
        expect(t.gifts.length).toBe(101);
        expect(t.raw.length).toBe(4 + 1 + 101 * P2PKH_INPUT_BYTES + 1 + 34 + 4);
        expect(t.feeSats).toBe(BigInt(t.raw.length));
        expect(t.sentSats + t.feeSats).toBe(left.xecSats);
        holdsSignatures(t.raw, gifts, coinMap(left));
        expect(readRawTx(t.raw).outputs[0]!.script).toEqual(hexToBytes(home.place.script));
    });

    it('1000 gifts: as few transactions as fit under the size limit, the coins shared evenly', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(1000);
        fundRange(d, gifts, 0, 1000, 'fund-1000-b');
        const left = await readLeft(d, many(d), gifts);
        const plan = buildTakeAll({ gifts, left, to: home.address });
        expect(plan.txs.map(t => t.spent.length)).toEqual([500, 500]);
        for (const t of plan.txs) {
            expect(t.raw.length).toBeLessThanOrEqual(TAKE_TX_MAX_BYTES);
            holdsSignatures(t.raw, gifts, coinMap(left), 8);
        }
        expect(plan.txs.reduce((s, t) => s + t.sentSats + t.feeSats, 0n)).toBe(1_000_000n);
        // Smaller limits make more transactions, never one over the limit.
        const small = buildTakeAll({ gifts, left, to: home.address, maxBytes: 30_000 });
        expect(small.txs.length).toBe(5);
        expect(small.txs.every(t => t.raw.length <= 30_000)).toBe(true);
        // Larger asks are held to the network's own limit.
        expect(buildTakeAll({ gifts, left, to: home.address, maxBytes: 1_000_000 }).txs.every(t => t.raw.length <= 100_000)).toBe(true);
        // A gift with many coins is taken whole, its coins across transactions where they do not fit in one.
        const one = await readingOf(gifts, { 3: Array.from({ length: 900 }, (_, i) => coin(`c${i}`, 2000n)) });
        const split = buildTakeAll({ gifts, left: one, to: home.address });
        expect(split.txs.length).toBe(2);
        expect(split.txs.every(t => t.gifts.length === 1 && t.gifts[0] === 3)).toBe(true);
    });

    it('leaves every token coin where it is, and counts it', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(500);
        fundRange(d, gifts, 0, 500, 'fund-500');
        const tokenInfo = { tokenId: 'ab'.repeat(32), kind: 'alp' as const, atoms: 5n, baton: false };
        d.fund(gifts[9]!.place.address, 546n, { tokenInfo });
        d.fund(gifts[499]!.place.address, 546n, { tokenInfo });
        const left = await readLeft(d, many(d), gifts);
        expect(left.tokenCoins).toBe(2);
        const plan = buildTakeAll({ gifts, left, to: home.address });
        expect(plan.tokenCoinsSkipped).toBe(2);
        const tokenCoins = (await d.read(gifts[9]!.place.address)).coins.filter(c => c.token).map(c => `${c.txid}:${c.outIdx}`);
        expect(plan.txs.flatMap(t => t.spent.map(o => `${o.txid}:${o.outIdx}`)).some(o => tokenCoins.includes(o))).toBe(false);
    });

    it('takes only final coins, and counts the others as still arriving', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, { 0: [coin('f0', 5000n)], 1: [coin('n1', 5000n, { final: false })], 2: [coin('f2', 5000n), coin('n2', 7000n, { final: false })] });
        expect(left.arriving).toBe(2);
        expect(left.xecSats).toBe(22_000n);
        const plan = buildTakeAll({ gifts, left, to: home.address });
        expect(plan.arriving).toBe(2);
        expect(plan.txs.flatMap(t => t.spent.map(o => o.txid))).toEqual([txidOf('f0'), txidOf('f2')]);
        const none = await readingOf(gifts, { 1: [coin('n1', 5000n, { final: false })] });
        expect(() => buildTakeAll({ gifts, left: none, to: home.address })).toThrow(SweepError);
        // Pressed now, the take says what is arriving and sends nothing.
        const d = createDemoChain({ delayMs: 5 });
        d.fund(gifts[4]!.place.address, 5000n, { final: false });
        expect(await takeAll({ chain: d, many: many(d), gifts, to: home.address })).toMatchObject({ kind: 'tried', txs: [], arriving: 1 });
    });

    it('signs only from a reading of the chain', async () => {
        const gifts = giftsFor(101);
        const real = await readingOf(gifts, { 0: [coin('r', 5000n)] });
        const copy: LeftReading = { ...real };
        expect(() => buildTakeAll({ gifts, left: copy, to: home.address })).toThrow('reading of the chain');
        expect(await takeAll({ chain: createDemoChain(), gifts, to: home.address, left: copy })).toMatchObject({ kind: 'error', code: 'rejected' });
        expect(buildTakeAll({ gifts, left: real, to: home.address }).txs.length).toBe(1);
    });

    it('pays only an address that is not one of the link\'s own places', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, { 0: [coin('x', 5000n)] });
        const code = (to: string): string => {
            try {
                buildTakeAll({ gifts, left, to });
            } catch (e) {
                return e instanceof SweepError ? e.code : 'other';
            }
            return 'built';
        };
        expect(code('ecash:qqq')).toBe('bad-address');
        expect(code(`etoken:${home.address.slice(6)}`)).toBe('bad-address');
        // A place holding nothing is the link's all the same.
        expect(code(gifts[100]!.place.address)).toBe('bad-address');
        expect(code(gifts[0]!.place.address.toUpperCase())).toBe('bad-address');
        expect(code(home.address)).toBe('built');
        expect(code(home.address.slice(6))).toBe('built');
    });

    it('refuses to sign what would not arrive, what is not there, or a reading that does not hold together', async () => {
        const gifts = giftsFor(101);
        const tiny = await readingOf(gifts, { 0: [coin('y', 600n)] });
        expect(() => buildTakeAll({ gifts, left: tiny, to: home.address })).toThrow(SweepError);
        expect(600n - 185n).toBeLessThan(DUST_SATS);
        const none = await readingOf(gifts, {});
        expect(() => buildTakeAll({ gifts, left: none, to: home.address })).toThrow(SweepError);
        // One coin said to be at two places.
        const twice = await readingOf(gifts, { 0: [coin('z', 5000n)], 1: [coin('z', 5000n)] });
        expect(() => buildTakeAll({ gifts, left: twice, to: home.address })).toThrow('Duplicate coin');
        // A reading of places that are not all the link's.
        const other = await readingOf(gifts, { 0: [coin('w', 5000n)] });
        expect(() => buildTakeAll({ gifts: gifts.slice(1), left: other, to: home.address })).toThrow();
        // A key whose two halves do not belong together.
        const odd = gifts.map(g => (g.index === 0 ? { ...g, key: { sk: gifts[1]!.key.sk, pk: g.key.pk } } : g));
        expect(() => buildTakeAll({ gifts: odd, left: other, to: home.address })).toThrow('Inconsistent package key');
    });
});

describe('sending a take', () => {
    it('a guarded link of 2, 40 or 100 gifts: every gift in one transaction', async () => {
        for (const n of [2, 40, 100]) {
            forgetTakes();
            const d = createDemoChain({ delayMs: 5 });
            const gifts = giftsFor(n);
            fundRange(d, gifts, 0, n, `small-${n}`);
            d.steal(gifts[1]!.place.address);
            const r = await takeAll({ chain: d, many: many(d), gifts, to: home.address });
            if (r.kind !== 'tried') throw new Error(r.kind);
            expect(r.txs.map(t => [t.state, t.gifts.length])).toEqual([['sent', n - 1]]);
            expect((await d.read(home.address)).xecSats).toBe(BigInt(n - 1) * 1000n - r.txs[0]!.feeSats);
        }
    });

    it('500 gifts, some taken already, a token coin: sends one transaction, leaves the token, then follows it to final', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(500);
        fundRange(d, gifts, 0, 500, 'fund-500-b');
        for (const i of [1, 2, 3, 250, 499]) d.steal(gifts[i]!.place.address);
        d.fund(gifts[100]!.place.address, 546n, { tokenInfo: { tokenId: 'cd'.repeat(32), kind: 'slp', atoms: 1n, baton: false } });
        const told: number[] = [];
        const r = await takeAll({ chain: d, many: many(d), gifts, to: home.address, onSent: so => told.push(so.length) });
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.txs.length).toBe(1);
        expect(r.txs[0]!.state).toBe('sent');
        expect(r.txs[0]!.gifts.length).toBe(495);
        expect(r.tokenCoinsSkipped).toBe(1);
        expect(told).toEqual([1]);
        expect((await d.read(home.address)).xecSats).toBe(r.txs[0]!.sentSats);
        expect((await d.read(gifts[100]!.place.address)).coins.filter(c => c.token).length).toBe(1);
        const settled = await settleTakeAll(d, gifts, r.txs, { timeoutMs: 2000 });
        expect(settled.map(t => t.state)).toEqual(['final']);
        // Pressed again: nothing left to take, and nothing of the first take is still on its way.
        const again = await takeAll({ chain: d, many: many(d), gifts, to: plainGift(new Uint8Array(16).fill(8)).address });
        expect(again).toMatchObject({ kind: 'error', code: 'nothing' });
    });

    it('a top-up after funding is taken too, with no batch to ask', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-top');
        d.fund(gifts[20]!.place.address, 50_000n);
        const r = await takeAll({ chain: d, many: noBatch, gifts, to: home.address });
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.txs[0]!.sentSats + r.txs[0]!.feeSats).toBe(101_000n + 50_000n);
        expect((await readLeft(d, undefined, gifts)).xecSats).toBe(0n);
    });

    it('1000 gifts: sends the transactions one after another', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(1000);
        fundRange(d, gifts, 0, 1000, 'fund-1000-c');
        const order: string[] = [];
        const chain: Chain = {
            ...d,
            broadcast: async raw => {
                const txid = await d.broadcast(raw);
                order.push(txid);
                return txid;
            },
        };
        const r = await takeAll({ chain, many: many(d), gifts, to: home.address });
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.txs.map(t => t.state)).toEqual(['sent', 'sent']);
        expect(order).toEqual(r.txs.map(t => t.txid));
        expect((await d.read(home.address)).xecSats).toBe(r.txs.reduce((s, t) => s + t.sentSats, 0n));
        expect((await readLeft(d, many(d), gifts)).giftsLeft).toBe(0);
    });

    it('a gift taken by a receiver at the same moment: reads again and sends the rest without it', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(1000);
        fundRange(d, gifts, 0, 1000, 'fund-1000-d');
        let n = 0;
        // Just before the second transaction goes, a receiver takes gift 700, one of its gifts.
        const chain: Chain = {
            ...d,
            broadcast: raw => {
                if (++n === 2) d.steal(gifts[700]!.place.address);
                return d.broadcast(raw);
            },
        };
        const r = await takeAll({ chain, many: many(d), gifts, to: home.address });
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.rebuilt).toBe(1);
        expect(r.txs.map(t => t.state)).toEqual(['sent', 'sent']);
        expect(r.txs[1]!.gifts.length).toBe(499);
        expect(r.txs[1]!.gifts.includes(700)).toBe(false);
        expect((await readLeft(d, many(d), gifts)).giftsLeft).toBe(0);
        expect((await d.read(home.address)).xecSats).toBe(r.txs.reduce((s, t) => s + t.sentSats, 0n));
    });

    it('a node that will not look at a transaction whose coin is gone: read again and built anew', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-v');
        let n = 0;
        const chain: Chain = {
            ...d,
            validate: async raw => {
                if (++n === 1) {
                    d.steal(gifts[33]!.place.address);
                    throw new ChainError('rejected');
                }
                return d.validate!(raw);
            },
        };
        const r = await takeAll({ chain, many: many(d), gifts, to: home.address });
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.rebuilt).toBe(1);
        expect(r.txs.map(t => [t.state, t.gifts.length])).toEqual([['sent', 100]]);
        // A node that will not look while every coin is still there: nothing is sent.
        const d2 = createDemoChain({ delayMs: 5 });
        fundRange(d2, gifts, 0, 101, 'fund-101-v2');
        const mute: Chain = { ...d2, validate: () => Promise.reject(new ChainError('offline')) };
        forgetTakes();
        expect(await takeAll({ chain: mute, many: many(d2), gifts, to: home.address })).toMatchObject({ kind: 'tried', rebuilt: 0, txs: [{ state: 'refused', why: 'offline' }] });
    });

    it('stops building again after a few refusals, and says so', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-d');
        let tried = 0;
        const chain: Chain = { ...d, broadcast: () => (tried++, Promise.reject(new ChainError('conflict'))) };
        const r = await takeAll({ chain, many: many(d), gifts, to: home.address });
        expect(r).toMatchObject({ kind: 'tried', rebuilt: REBUILDS_MAX });
        if (r.kind !== 'tried') return;
        expect(tried).toBe(REBUILDS_MAX + 1);
        expect(r.txs.map(t => [t.state, t.why])).toEqual([['refused', 'conflict']]);
    });

    it('after any error a node is asked about the transaction: known, it is sent', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-k');
        // A node takes it, and the answer that comes back is a refusal.
        const chain: Chain = { ...d, broadcast: async raw => (await d.broadcast(raw), Promise.reject(new ChainError('rejected', 'already known'))) };
        const r = await takeAll({ chain, many: many(d), gifts, to: home.address });
        expect(r).toMatchObject({ kind: 'tried', txs: [{ state: 'sent' }] });
        // A refusal no node contradicts: nothing went.
        const d2 = createDemoChain({ delayMs: 5 });
        fundRange(d2, gifts, 0, 101, 'fund-101-k2');
        forgetTakes();
        const no: Chain = { ...d2, broadcast: () => Promise.reject(new ChainError('rejected')) };
        expect(await takeAll({ chain: no, many: many(d2), gifts, to: home.address })).toMatchObject({ kind: 'tried', txs: [{ state: 'refused', why: 'rejected' }] });
    });

    it('a take that may be on its way is settled before another: sent again to the same address, another address refused', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(1000);
        fundRange(d, gifts, 0, 1000, 'fund-1000-e');
        let n = 0;
        const chain: Chain = { ...d, broadcast: raw => (++n === 1 ? Promise.reject(new ChainError('offline')) : d.broadcast(raw)) };
        const r = await takeAll({ chain, many: many(d), gifts, to: home.address });
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.txs.map(t => t.state)).toEqual(['unknown', 'sent']);
        expect((await readLeft(d, many(d), gifts)).giftsLeft).toBe(500);
        // Another address while it may be out there: refused, nothing signed.
        const other = plainGift(new Uint8Array(16).fill(8)).address;
        expect(await takeAll({ chain: d, many: many(d), gifts, to: other })).toMatchObject({ kind: 'error', code: 'rejected' });
        expect((await readLeft(d, many(d), gifts)).giftsLeft).toBe(500);
        // The same address: the very same transaction goes again, and nothing new is signed over its coins.
        const r2 = await takeAll({ chain: d, many: many(d), gifts, to: home.address.slice(6) });
        if (r2.kind !== 'tried') throw new Error(r2.kind);
        expect(r2.txs.map(t => [t.txid, t.state, t.earlier])).toEqual([
            [r.txs[0]!.txid, 'sent', true],
            [r.txs[1]!.txid, 'sent', true],
        ]);
        expect((await readLeft(d, many(d), gifts)).giftsLeft).toBe(0);
        // Once both are final, nothing of the take is kept: another address is free to ask.
        expect((await settleTakeAll(d, gifts, r2.txs, { timeoutMs: 2000 })).map(t => t.state)).toEqual(['final', 'final']);
        expect(await takeAll({ chain: d, many: many(d), gifts, to: other })).toMatchObject({ kind: 'error', code: 'nothing' });
    });

    it('sends nothing a node will not confirm leaves every token alone', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-e');
        const sent: string[] = [];
        const odd: Chain = {
            ...d,
            broadcast: raw => (sent.push('x'), d.broadcast(raw)),
            validate: async () => ({ normal: false, failedParsings: 0, entries: [{ tokenId: 'ab'.repeat(32), send: false, clean: false }], outputs: [null] }),
        };
        const r = await takeAll({ chain: odd, many: many(d), gifts, to: home.address });
        expect(r).toMatchObject({ kind: 'tried', txs: [{ state: 'refused', why: 'token' }] });
        expect(sent).toEqual([]);
    });

    it('a transaction a receiver\'s take beat to final is said lost; pressing again takes what is still there', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-f');
        d.nextVerdict('invalid', 5);
        const r = await takeAll({ chain: d, many: many(d), gifts, to: home.address });
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.txs[0]!.state).toBe('sent');
        expect((await settleTakeAll(d, gifts, r.txs, { timeoutMs: 2000 })).map(t => t.state)).toEqual(['lost']);
    });

    it('refuses a bad destination before reading or sending anything', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        let asked = 0;
        const chain: Chain = { ...d, read: a => (asked++, d.read(a)), broadcast: raw => (asked++, d.broadcast(raw)) };
        expect(await takeAll({ chain, gifts, to: gifts[50]!.place.address })).toMatchObject({ kind: 'error', code: 'bad-address' });
        expect(await takeAll({ chain, gifts, to: 'nope' })).toMatchObject({ kind: 'error', code: 'bad-address' });
        expect(asked).toBe(0);
    });

    it('a second take of the same link while one runs gets the same answer, another destination none', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-g');
        const a = takeAll({ chain: d, many: many(d), gifts, to: home.address });
        const b = takeAll({ chain: d, many: many(d), gifts, to: home.address.slice(6).toUpperCase() });
        const c = takeAll({ chain: d, many: many(d), gifts, to: plainGift(new Uint8Array(16).fill(8)).address });
        expect(b).toBe(a);
        expect(await c).toMatchObject({ kind: 'error', code: 'rejected' });
        expect(await a).toMatchObject({ kind: 'tried', txs: [{ state: 'sent' }] });
    });
});

describe('what the giver\'s page asks of a take before the press', () => {
    it('a take under way names its address until it ends; one still on its way names it until it is settled', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-run');
        expect(takeRunning(gifts)).toBeNull();
        const run = takeAll({ chain: d, many: many(d), gifts, to: home.address });
        expect(takeRunning(gifts)).toBe(home.address);
        const r = await run;
        expect(r.kind).toBe('tried');
        expect(takeRunning(gifts)).toBeNull();
        expect(takeOnItsWay(gifts)).toBe(home.address);
        if (r.kind === 'tried') await settleTakeAll(d, gifts, r.txs);
        expect(takeOnItsWay(gifts)).toBeNull();
    });

    it('the amount before the press is what the take then sends, to the address given', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(101);
        fundRange(d, gifts, 0, 101, 'fund-101-est');
        const left = await readLeft(d, many(d), gifts);
        const est = takeAllEstimate(left, home.address);
        const plan = buildTakeAll({ gifts, left, to: home.address });
        expect(est.sentSats).toBe(plan.txs.reduce((s, t) => s + t.sentSats, 0n));
        expect(est.feeSats).toBe(plan.txs.reduce((s, t) => s + t.feeSats, 0n));
        expect(est.txs).toBe(plan.txs.length);
    });
});

describe('a take of the XEC alone, byte for byte', () => {
    const hex = (raw: Uint8Array): string => [...sha256(raw)].map(b => b.toString(16).padStart(2, '0')).join('');
    const tok = { tokenId: 'ab'.repeat(32), kind: 'alp' as const, atoms: 5n, baton: false };
    /** XEC at three gifts, one coin of it not final, and token coins of two kinds beside it. */
    const coins: Record<number, readonly Coin[]> = {
        0: [coin('pin-a', 5000n), coin('pin-b', 1234n, { outIdx: 3 }), coin('pin-t', 546n, { token: true, tokenInfo: tok })],
        4: [coin('pin-c', 100_000n), coin('pin-n', 7000n, { final: false })],
        60: [coin('pin-u', 546n, { token: true })],
        100: [coin('pin-d', 777n, { outIdx: 7 }), coin('pin-e', 60_000n)],
    };

    it('the same reading gives the same transactions, in one and in several', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, coins);
        const one = buildTakeAll({ gifts, left, to: home.address });
        expect(one.txs.map(t => [t.gifts, t.sentSats, t.feeSats, t.raw.length, hex(t.raw)])).toEqual([[[0, 4, 100], 166_262n, 749n, 749, '3729aa773b7ebb690ecb05f3dce8e34bc22b22243454ec13e2c370c0941c2203']]);
        expect([one.tokenCoinsSkipped, one.arriving]).toEqual([2, 1]);
        const three = buildTakeAll({ gifts, left, to: home.address, maxBytes: 400 });
        expect(three.txs.map(t => hex(t.raw))).toEqual([
            '27fb0735dcb65280c7c79c211489469ca82360e658c6a42add89a90bd58ff221',
            '1b6958be198fd14da6e4a621334433b6f6388fe3a4d331378eb681e176aaa526',
            '67bf97da242f4353982aa64cc40b805917231c8fc79370d0724c1e567d592489',
        ]);
        const est = takeAllEstimate(left, home.address);
        expect(est).toMatchObject({ sentSats: one.txs[0]!.sentSats, feeSats: one.txs[0]!.feeSats, txs: 1, coins: 5 });
    });

    it('and a press sends those very bytes', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, coins);
        const d = createDemoChain({ delayMs: 5 });
        const sent: string[] = [];
        const chain: Chain = { ...d, validate: async () => ({ normal: false, failedParsings: 0, entries: [], outputs: [null] }), broadcast: async raw => (sent.push(hex(raw)), 'x') };
        const r = await takeAll({ chain, gifts, to: home.address, left });
        expect(r).toMatchObject({ kind: 'tried', txs: [{ state: 'sent' }], tokenCoinsSkipped: 2, arriving: 1, rebuilt: 0 });
        expect(sent).toEqual([hex(buildTakeAll({ gifts, left, to: home.address }).txs[0]!.raw)]);
    });
});

describe('a take that brings the tokens too', () => {
    const X = 'ab'.repeat(32);
    const Y = 'cd'.repeat(32);
    const Z = 'ef'.repeat(32);
    const info = (tokenId: string, atoms = 5n, more: Partial<CoinToken> = {}): CoinToken => ({ tokenId, kind: 'alp', atoms, baton: false, ...more });
    const tok = (name: string, tokenInfo: CoinToken, more: Partial<Coin> = {}): Coin => coin(name, DUST_SATS, { token: true, tokenInfo, ...more });
    const op = (o: { txid: string; outIdx: number }): string => `${o.txid}:${o.outIdx}`;
    const satsLE = (b: Uint8Array): bigint => [...b].reduceRight((s, x) => (s << 8n) | BigInt(x), 0n);
    /** The outputs of a raw transaction, their amounts as numbers. */
    const outsOf = (raw: Uint8Array): { sats: bigint; script: Uint8Array }[] => readRawTx(raw).outputs.map(o => ({ sats: satsLE(o.sats), script: o.script }));
    const homeScript = hexToBytes(home.place.script);
    /** Every coin of a reading, by outpoint. */
    const coinsOf = (left: LeftReading): Map<string, { index: number; sats: bigint; coin: Coin }> => new Map(left.holdings.flatMap(h => [...h.coins, ...h.tokens].map(c => [op(c), { index: h.index, sats: c.sats, coin: c }] as const)));
    /** The one SEND an output script reads back as, by the library's own readers. */
    const sendOf = (script: Uint8Array): { tokenId: string; type: number; amounts: bigint[] } => {
        const s = new Script(script);
        const pushes = parseEmppScript(s);
        const d = pushes !== undefined ? pushes.map(p => parseAlp(p)) : [parseSlp(s)];
        expect(d.length).toBe(1);
        if (d[0]?.txType !== 'SEND') throw new Error('Not a SEND');
        return { tokenId: d[0].tokenId, type: d[0].tokenType, amounts: d[0].sendAtomsArray };
    };
    /** Held against the rule of a token's own transaction: one SEND, every atom, every payment to the destination, no coin that is not its own. */
    function holdsToken(t: { raw: Uint8Array; token?: { tokenId: string; atoms: bigint; coins: number }; sentSats: bigint; feeSats: bigint }, gifts: readonly RootGift[], left: LeftReading): void {
        const coins = coinsOf(left);
        ownKeysSigned(t.raw, gifts, coins);
        const tx = readRawTx(t.raw);
        const outs = outsOf(t.raw);
        const spent = tx.inputs.map(i => coins.get(`${[...i.txidLE].reverse().map(b => b.toString(16).padStart(2, '0')).join('')}:${i.outIdx}`)!.coin);
        const send = sendOf(outs[0]!.script);
        expect(send.tokenId).toBe(t.token!.tokenId);
        expect(outs[0]!.sats).toBe(0n);
        const carried = spent.filter(c => c.token);
        expect(carried.length).toBe(t.token!.coins);
        expect(carried.every(c => c.tokenInfo!.tokenId === send.tokenId && !c.tokenInfo!.baton && c.final)).toBe(true);
        expect(send.amounts.reduce((a, b) => a + b, 0n)).toBe(carried.reduce((a, c) => a + c.tokenInfo!.atoms, 0n));
        expect(t.token!.atoms).toBe(send.amounts.reduce((a, b) => a + b, 0n));
        for (const o of outs.slice(1)) {
            expect(o.script).toEqual(homeScript);
            expect(o.sats).toBeGreaterThanOrEqual(DUST_SATS);
        }
        expect(outs.length).toBeGreaterThan(send.amounts.length);
        expect(t.sentSats).toBe(outs.reduce((a, o) => a + o.sats, 0n));
        expect(t.feeSats).toBe(BigInt(t.raw.length));
        expect(t.sentSats + t.feeSats).toBe(spent.reduce((a, c) => a + c.sats, 0n));
    }
    /** The token coins of an id at an address of the pretend chain, and their atoms. */
    const atomsAt = async (d: DemoChain, address: string, tokenId: string): Promise<bigint> => (await d.read(address)).coins.filter(c => c.tokenInfo?.tokenId === tokenId).reduce((s, c) => s + c.tokenInfo!.atoms, 0n);

    it('one token a transaction, over all the places, each before the XEC; every atom and the rest go to the address', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, {
            0: [tok('t-x0', info(X, 5n)), coin('t-a', 5000n)],
            3: [tok('t-x3', info(X, 7n)), tok('t-y', info(Y, 9n, { kind: 'slp' }))],
            50: [tok('t-z', info(Z, 1n, { kind: 'nft' })), coin('t-b', 2000n)],
            60: [coin('t-c', 90_000n)],
        });
        expect([left.tokenCoins, left.tokensReady, left.tokensArriving, left.tokensStuck, left.giftsLeft]).toEqual([4, 4, 0, 0, 3]);
        const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
        expect(plan.txs.map(t => [t.token?.tokenId, t.token?.atoms, t.token?.coins, t.gifts])).toEqual([
            [X, 12n, 2, [0, 3]],
            [Y, 9n, 1, [3, 50]],
            [Z, 1n, 1, [0, 50]],
            [undefined, undefined, undefined, [60]],
        ]);
        for (const t of plan.txs.slice(0, 3)) holdsToken(t, gifts, left);
        expect(plan.txs.slice(0, 3).map(t => sendOf(outsOf(t.raw)[0]!.script).type)).toEqual([0, 1, 65]);
        holdsSignatures(plan.txs[3]!.raw, gifts, coinMap(left));
        // Two coins of 546 sats pay for themselves and what is over rides on the token; a lone one takes the smallest plain coin there is.
        expect(plan.txs[0]!.token!.fused).toBe(true);
        expect(outsOf(plan.txs[0]!.raw).map(o => o.sats)).toEqual([0n, DUST_SATS + 159n]);
        expect(plan.txs[1]!.spent.map(o => o.txid)).toEqual([txidOf('t-y'), txidOf('t-b')]);
        expect(plan.txs[2]!.spent.map(o => o.txid)).toEqual([txidOf('t-z'), txidOf('t-a')]);
        expect(plan.txs[1]!.token!.fused).toBeUndefined();
        expect(outsOf(plan.txs[1]!.raw).map(o => o.sats)).toEqual([0n, DUST_SATS, 2000n - 424n]);
        // Everything is spent, once.
        const all = plan.txs.flatMap(t => t.spent.map(op));
        expect(new Set(all).size).toBe(all.length);
        expect(all.sort()).toEqual([...coinsOf(left).keys()].sort());
        expect(plan).toMatchObject({ tokenCoinsSkipped: 0, short: [], xecDust: 0 });
    });

    it('to a script address: every payment goes to that script, and the size and the fee are its own', async () => {
        const gifts = giftsFor(101);
        const script = Script.p2sh(new Uint8Array(20).fill(5));
        const to = Address.p2sh('05'.repeat(20)).toString();
        const left = await readingOf(gifts, { 0: [tok('s-x0', info(X)), tok('s-x1', info(X)), coin('s-a', 5000n)], 1: [tok('s-y', info(Y, 3n, { kind: 'slp' }))] });
        const plan = buildTakeAll({ gifts, left, to, tokens: true });
        expect(plan.txs.map(t => t.token?.tokenId)).toEqual([X, Y]);
        for (const t of plan.txs) {
            for (const o of outsOf(t.raw).slice(1)) expect(o.script).toEqual(script.bytecode);
            expect(t.feeSats).toBe(BigInt(t.raw.length));
        }
        const est = takeAllEstimate(left, to, undefined, { tokens: true });
        expect(est).toMatchObject({ sentSats: plan.txs.reduce((s, t) => s + t.sentSats, 0n), feeSats: plan.txs.reduce((s, t) => s + t.feeSats, 0n), txs: 2 });
        // Two bytes less an output than to a wallet's own address.
        expect(est.feeSats).toBeLessThan(takeAllEstimate(left, home.address, undefined, { tokens: true }).feeSats);
    });

    it('a plain coin worth no more than its own bytes pays for no token', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, { 0: [tok('w-x', info(X)), coin('w-a', BigInt(P2PKH_INPUT_BYTES)), coin('w-b', 1000n)] });
        const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
        expect(plan.txs.map(t => t.spent.map(o => o.txid))).toEqual([[txidOf('w-x'), txidOf('w-b')]]);
        expect(plan.xecDust).toBe(1);
    });

    it('signed bytes that are not what was meant do not pass the check made after signing', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, { 0: [tok('v-x0', info(X, 5n)), tok('v-x1', info(X, 7n)), coin('v-a', 5000n)], 1: [tok('v-y', info(Y, 9n))] });
        const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
        const dest = new Script(homeScript);
        const all = coinsOf(left);
        const o = { dest, place: gifts[0]!.place, maxBytes: TAKE_TX_MAX_BYTES, tokenOutpoints: new Set([...all].filter(([, x]) => x.coin.token).map(([k]) => k)) };
        /** What the transaction is meant to be, written out from its coins and from nothing it says itself. */
        const meantOf = (n: number, kind: 'alp' | 'slp' | 'nft' = 'alp'): TxMeant => {
            const t = plan.txs[n]!;
            const inputs = t.spent.map(x => ({ index: all.get(op(x))!.index, coin: all.get(op(x))!.coin }));
            const outputs = outsOf(t.raw).map(x => ({ sats: x.sats, script: new Script(x.script) }));
            return { inputs, outputs, size: t.raw.length, sentSats: t.sentSats, feeSats: t.feeSats, token: { meant: t.token!, kind, amounts: [t.token!.atoms] } };
        };
        /** The signed bytes with something changed in them. */
        const altered = (n: number, change: (tx: Tx) => void): Uint8Array => {
            const tx = Tx.deser(plan.txs[n]!.raw);
            change(tx);
            return tx.ser();
        };
        // X alone, its two coins fused; Y with a plain coin beside it and an output of XEC.
        expect(plan.txs.map(t => [t.token?.tokenId, t.token?.fused])).toEqual([[X, true], [Y, undefined]]);
        for (const n of [0, 1]) {
            const m = meantOf(n);
            const raw = plan.txs[n]!.raw;
            const { tokenId, atoms } = m.token!.meant;
            const send = (kind: 'alp' | 'slp', id: string, amounts: bigint[]): Uint8Array => altered(n, tx => (tx.outputs[0]!.script = sendScript(kind, id, amounts, null)));
            expect(isAsMeant(raw, m, o), 'as signed').toBe(true);
            expect(isAsMeant(altered(n, () => {}), m, o), 'read and written back').toBe(true);
            const bad: Record<string, Uint8Array> = {
                'an atom fewer': send('alp', tokenId, [atoms - 1n]),
                'an atom more': send('alp', tokenId, [atoms + 1n]),
                'another token': send('alp', Z, [atoms]),
                'no SEND': altered(n, tx => (tx.outputs[0]!.script = new Script(new Uint8Array(tx.outputs[0]!.script.bytecode.length).fill(0x51)))),
                'sats on the SEND': altered(n, tx => ((tx.outputs[0]!.sats = 1n), (tx.outputs[1]!.sats -= 1n))),
                'another address': altered(n, tx => (tx.outputs[1]!.script = Script.p2pkh(new Uint8Array(20).fill(3)))),
                'a sat fewer': altered(n, tx => (tx.outputs[1]!.sats -= 1n)),
                'an output fewer': altered(n, tx => void tx.outputs.pop()),
                'an input fewer': altered(n, tx => void tx.inputs.pop()),
                'the inputs in another order': altered(n, tx => void tx.inputs.reverse()),
                'another coin': altered(n, tx => (tx.inputs[0]!.prevOut = { ...tx.inputs[0]!.prevOut, outIdx: 7 })),
                'a lock time': altered(n, tx => (tx.locktime = 5)),
            };
            for (const [name, bytes] of Object.entries(bad)) expect(isAsMeant(bytes, m, o), name).toBe(false);
            // The size said to match, so that only the SEND itself is judged: SLP's is another length.
            const slp = send('slp', tokenId, [atoms]);
            const grown = BigInt(slp.length - raw.length);
            const slpOf = (x: Uint8Array): Uint8Array => {
                const tx = Tx.deser(x);
                tx.outputs[tx.outputs.length - 1]!.sats -= grown;
                return tx.ser();
            };
            const fits: TxMeant = { ...m, size: slp.length, sentSats: m.sentSats - grown, feeSats: m.feeSats + grown, outputs: m.outputs.map((x, i) => (i === m.outputs.length - 1 ? { ...x, sats: x.sats - grown } : x)) };
            expect(isAsMeant(slpOf(slp), fits, o), 'an SLP SEND of an ALP token').toBe(false);
            // The bytes as signed, the coins not what they were taken for.
            const coins = (change: Partial<CoinToken>): TxMeant => ({ ...m, inputs: m.inputs.map(x => (x.coin.token ? { ...x, coin: { ...x.coin, tokenInfo: { ...x.coin.tokenInfo!, ...change } } } : x)) });
            for (const [name, change] of Object.entries({ 'a mint baton': { baton: true }, 'coins of another token': { tokenId: Z }, 'coins of another kind': { kind: 'slp' as const }, 'coins with more atoms': { atoms: 50n } })) expect(isAsMeant(raw, coins(change), o), name).toBe(false);
            // Token coins that no token is said for, and a plain coin the reading also names as a token's.
            const { token: _token, ...plain } = m;
            expect(isAsMeant(raw, plain, o), 'token coins as plain XEC').toBe(false);
            expect(isAsMeant(raw, m, { ...o, maxBytes: raw.length - 1 }), 'over the size').toBe(false);
        }
        const y = meantOf(1);
        const paying = y.inputs.find(x => !x.coin.token)!;
        expect(isAsMeant(plan.txs[1]!.raw, y, { ...o, tokenOutpoints: new Set([...o.tokenOutpoints, op(paying.coin)]) })).toBe(false);
    });

    it('a take holds what it signed against what was meant: bytes that differ are not sent, of XEC or of a token', async () => {
        const gifts = giftsFor(101);
        const elsewhere = Script.p2pkh(new Uint8Array(20).fill(3));
        for (const [tokens, code] of [[false, 'dust'], [true, 'token']] as const) {
            const d = createDemoChain({ delayMs: 5 });
            d.fund(gifts[0]!.place.address, 5000n);
            if (tokens) for (const i of [1, 2]) d.fund(gifts[i]!.place.address, DUST_SATS, { tokenInfo: info(X) });
            const left = await readLeft(d, many(d), gifts);
            const sent: Uint8Array[] = [];
            const chain: Chain = { ...d, broadcast: raw => (sent.push(raw), d.broadcast(raw)) };
            const real = TxBuilder.prototype.sign;
            // The first transaction signed comes back with its last output paying another script.
            const spy = vi.spyOn(TxBuilder.prototype, 'sign').mockImplementationOnce(function (this: TxBuilder, ...a: Parameters<typeof real>) {
                const tx = real.apply(this, a);
                tx.outputs[tx.outputs.length - 1]!.script = elsewhere;
                return tx;
            });
            try {
                expect(await takeAll({ chain, many: many(d), gifts, to: home.address, left, tokens })).toMatchObject({ kind: 'error', code });
                expect(spy).toHaveBeenCalled();
            } finally {
                spy.mockRestore();
            }
            expect(sent).toEqual([]);
            // Signed as meant, the same take goes.
            expect(await takeAll({ chain, many: many(d), gifts, to: home.address, left, tokens })).toMatchObject({ kind: 'tried' });
            expect(sent.length).toBe(tokens ? 2 : 1);
            forgetTakes();
        }
    });

    it('left out, the tokens stay and the XEC goes as ever', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, { 0: [tok('o-x', info(X)), tok('o-x2', info(X)), coin('o-a', 5000n)] });
        const plan = buildTakeAll({ gifts, left, to: home.address });
        expect(plan.txs.map(t => [t.token, t.spent.map(o => o.txid)])).toEqual([[undefined, [txidOf('o-a')]]]);
        expect(plan).toMatchObject({ tokenCoinsSkipped: 2, short: [] });
        expect(takeAllEstimate(left, home.address)).toMatchObject({ txs: 1, tokenCoins: 0, short: { txs: 0 } });
        const only = await readingOf(gifts, { 0: [tok('o-y', info(X)), tok('o-y2', info(X))] });
        expect(() => buildTakeAll({ gifts, left: only, to: home.address })).toThrow('final XEC');
        expect(await takeAll({ chain: createDemoChain(), gifts, to: home.address, left: only })).toMatchObject({ kind: 'error', code: 'nothing' });
    });

    it('a baton, an unknown kind, no atoms, a token whose coins disagree: never spent, and counted', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, {
            0: [tok('b-baton', info(X, 0n, { baton: true })), tok('b-baton2', info(X, 3n, { baton: true })), tok('b-ok', info(X)), tok('b-ok2', info(X))],
            1: [tok('b-other', info(Y, 5n, { kind: 'other' })), tok('b-zero', info(Z, 0n))],
            2: [tok('b-kind', info('12'.repeat(32))), tok('b-kind2', info('12'.repeat(32), 5n, { kind: 'slp' }))],
            3: [coin('b-dumb', DUST_SATS, { token: true }), tok('b-id', info('nope'))],
            4: [coin('b-xec', 50_000n)],
        });
        expect([left.tokenCoins, left.tokensReady, left.tokensStuck]).toEqual([10, 2, 8]);
        const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
        expect(plan.txs.map(t => t.spent.map(o => o.txid))).toEqual([[txidOf('b-ok'), txidOf('b-ok2')].sort(), [txidOf('b-xec')]]);
        expect(plan.tokenCoinsSkipped).toBe(8);
        const r = await takeAll({ chain: { ...createDemoChain(), broadcast: async () => 'x', validate: async raw => cleanOf(raw) }, gifts, to: home.address, left, tokens: true });
        expect(r).toMatchObject({ kind: 'tried', tokenCoinsBrought: 2, tokenCoinsSkipped: 8, tokensStuck: 8 });
    });
    /** What a node says of a clean SEND, read from the transaction itself; of one with no token, nothing. */
    const cleanOf = (raw: Uint8Array): Awaited<ReturnType<NonNullable<Chain['validate']>>> => {
        const outputs = outsOf(raw);
        if (outputs[0]!.sats !== 0n) return { normal: false, failedParsings: 0, entries: [], outputs: outputs.map(() => null) };
        const send = sendOf(outputs[0]!.script);
        return { normal: true, failedParsings: 0, entries: [{ tokenId: send.tokenId, send: true, clean: true }], outputs: outputs.map((_, i) => (i >= 1 && i <= send.amounts.length ? { tokenId: send.tokenId, atoms: send.amounts[i - 1]!, baton: false } : null)) };
    };

    it('only final coins are spent, of the tokens too; those still arriving are counted on their own', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, { 0: [tok('n-x', info(X)), tok('n-x2', info(X), { final: false })], 1: [coin('n-a', 5000n, { final: false }), coin('n-b', 4000n)] });
        expect([left.tokensReady, left.tokensArriving, left.arriving]).toEqual([1, 1, 1]);
        const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
        expect(plan.txs.map(t => t.spent.map(o => o.txid))).toEqual([[txidOf('n-x'), txidOf('n-b')]]);
        expect(plan).toMatchObject({ tokenCoinsSkipped: 1, arriving: 1 });
        const d = createDemoChain({ delayMs: 5 });
        d.fund(gifts[0]!.place.address, DUST_SATS, { tokenInfo: info(X), final: false });
        expect(await takeAll({ chain: d, many: many(d), gifts, to: home.address, tokens: true })).toMatchObject({ kind: 'tried', txs: [], tokensArriving: 1, arriving: 0, tokenCoinsSkipped: 1 });
    });

    it('with no XEC: what a token\'s own coins hold decides, and the sats lacking are said', async () => {
        const gifts = giftsFor(101);
        const at = async (kind: CoinToken['kind'], ...sats: bigint[]) => {
            const left = await readingOf(gifts, { 2: sats.map((v, i) => tok(`s-${kind}-${v}-${i}`, info(X, 3n, { kind }), { sats: v })) });
            return { left, plan: buildTakeAll({ gifts, left, to: home.address, tokens: true }) };
        };
        for (const [kind, lacks, least, over] of [['alp', 246n, 792n, 159n], ['slp', 249n, 795n, 156n], ['nft', 249n, 795n, 156n]] as const) {
            const two = await at(kind, 546n, 546n);
            expect(two.plan.txs.map(t => t.sentSats)).toEqual([DUST_SATS + over]);
            holdsToken(two.plan.txs[0]!, gifts, two.left);
            const one = await at(kind, 546n);
            expect(one.plan.txs).toEqual([]);
            expect(one.plan.short).toEqual([{ tokenId: X, gifts: [2], coins: 1, lacksSats: lacks, waiting: false }]);
            expect((await at(kind, least - 1n)).plan.short[0]!.lacksSats).toBe(1n);
            const enough = await at(kind, least);
            expect(enough.plan.txs.map(t => t.sentSats)).toEqual([DUST_SATS]);
            holdsToken(enough.plan.txs[0]!, gifts, enough.left);
            expect((await at(kind, 800n)).plan.short).toEqual([]);
        }
    });

    it('each plain coin pays once, the smallest first; tokens beyond them are said to lack XEC', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, { 0: [tok('p-x', info(X)), coin('p-big', 1_000_000n)], 1: [tok('p-y', info(Y)), coin('p-small', 1000n)], 7: [tok('p-z', info(Z))] });
        const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
        expect(plan.txs.map(t => t.spent.map(o => o.txid))).toEqual([[txidOf('p-x'), txidOf('p-small')], [txidOf('p-y'), txidOf('p-big')]]);
        expect(plan.short).toEqual([{ tokenId: Z, gifts: [7], coins: 1, lacksSats: 246n, waiting: false }]);
        expect(plan.tokenCoinsSkipped).toBe(1);
        const est = takeAllEstimate(left, home.address, undefined, { tokens: true });
        expect(est).toMatchObject({ sentSats: plan.txs.reduce((s, t) => s + t.sentSats, 0n), feeSats: plan.txs.reduce((s, t) => s + t.feeSats, 0n), txs: 2, tokenCoins: 2, short: { txs: 1, coins: 1, lacksSats: 246n, needs: [{ gifts: [7], sats: 1000n }] }, waiting: 0 });
    });

    it('XEC still arriving is counted against what is short', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, { 0: [tok('w-x', info(X)), coin('w-a', 1000n, { final: false })], 1: [tok('w-y', info(Y))] });
        const est = takeAllEstimate(left, home.address, undefined, { tokens: true });
        expect(est).toMatchObject({ sentSats: 0n, txs: 0, tokenCoins: 0, short: { txs: 1, coins: 1, needs: [{ gifts: [1], sats: 1000n }] }, waiting: 1 });
        expect(buildTakeAll({ gifts, left, to: home.address, tokens: true }).short.map(x => x.waiting)).toEqual([true, false]);
    });

    it('more atoms than one output carries are split; more than a transaction\'s outputs carry stay, and are counted', async () => {
        const gifts = giftsFor(101);
        const max = (1n << 48n) - 1n;
        const left = await readingOf(gifts, { 0: [tok('m-1', info(X, max)), tok('m-2', info(X, 10n)), coin('m-a', 5000n)] });
        const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
        holdsToken(plan.txs[0]!, gifts, left);
        expect(sendOf(outsOf(plan.txs[0]!.raw)[0]!.script).amounts).toEqual([max, 10n]);
        const over = await readingOf(gifts, { 0: Array.from({ length: 20 }, (_, i) => tok(`m-o${i}`, info(X, max))), 1: [coin('m-b', 100_000n)] });
        expect([over.tokensReady, over.tokensStuck]).toEqual([0, 20]);
        expect(buildTakeAll({ gifts, left: over, to: home.address, tokens: true })).toMatchObject({ tokenCoinsSkipped: 20, txs: [{ gifts: [1] }] });
        // Several outputs and no XEC: one coin is asked for, of all they lack and its own bytes, and not a step more than that.
        const many19 = await readingOf(gifts, { 0: Array.from({ length: 10 }, (_, i) => tok(`m-n${i}`, info(X, max))) });
        const est = takeAllEstimate(many19, home.address, undefined, { tokens: true });
        expect(est.short).toMatchObject({ txs: 1, lacksSats: 1876n, needs: [{ gifts: [0], sats: 3000n }] });
        const paidWith = async (sats: bigint) => takeAllEstimate(await readingOf(gifts, { 0: [...many19.holdings[0]!.tokens, coin('m-p', sats)] }), home.address, undefined, { tokens: true });
        expect(await paidWith(3000n)).toMatchObject({ tokenCoins: 10, short: { txs: 0 } });
        expect(await paidWith(2000n)).toMatchObject({ tokenCoins: 0, short: { txs: 1 } });
    });

    it('101 coins of one token: 51 and 50, every atom', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, Object.fromEntries(gifts.map(g => [g.index, [tok(`h-${g.index}`, info(X, BigInt(g.index + 1)))]])));
        const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
        expect(plan.txs.map(t => t.token!.coins)).toEqual([51, 50]);
        for (const t of plan.txs) holdsToken(t, gifts, left);
        expect(plan.txs.reduce((s, t) => s + t.token!.atoms, 0n)).toBe(5151n);
        expect(new Set(plan.txs.flatMap(t => t.spent.map(op))).size).toBe(101);
    });

    it('signs only from a reading of the chain, and nothing from one that names a coin twice', async () => {
        const gifts = giftsFor(101);
        const real = await readingOf(gifts, { 0: [tok('d-x', info(X)), tok('d-x2', info(X)), coin('d-a', 5000n)] });
        expect(() => buildTakeAll({ gifts, left: { ...real }, to: home.address, tokens: true })).toThrow('reading of the chain');
        const twice: Record<string, Record<number, readonly Coin[]>> = {
            'a token coin at two places': { 0: [tok('d-t', info(X)), coin('d-b', 5000n)], 1: [tok('d-t', info(X))] },
            'one coin as XEC and as a token, at two places': { 0: [tok('d-u', info(X)), coin('d-c', 5000n)], 1: [coin('d-u', 546n)] },
            'and at one place': { 0: [tok('d-v', info(X)), coin('d-v', 546n), coin('d-d', 5000n)] },
            'a token coin told in two ways': { 0: [tok('d-w', info(X, 5n)), tok('d-w', info(X, 6n)), coin('d-e', 5000n)] },
        };
        for (const [name, coins] of Object.entries(twice)) {
            const left = await readingOf(gifts, coins);
            for (const tokens of [true, false]) expect(() => buildTakeAll({ gifts, left, to: home.address, tokens }), name).toThrow('Duplicate coin');
            expect(await takeAll({ chain: createDemoChain(), gifts, to: home.address, left, tokens: true }), name).toMatchObject({ kind: 'error', code: 'rejected' });
            expect(takeAllEstimate(left, home.address, undefined, { tokens: true }), name).toMatchObject({ sentSats: 0n, mixed: true });
        }
    });

    it('pays only an address that is none of the link\'s own places', async () => {
        const gifts = giftsFor(101);
        const left = await readingOf(gifts, { 0: [tok('q-x', info(X)), tok('q-x2', info(X))] });
        expect(() => buildTakeAll({ gifts, left, to: gifts[77]!.place.address, tokens: true })).toThrow('own places');
    });

    it('two places, a token at both, another at one, no XEC: the first comes home, the second once a coin has arrived', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsFor(2);
        d.fund(gifts[0]!.place.address, DUST_SATS, { tokenInfo: info(X, 4n) });
        d.fund(gifts[1]!.place.address, DUST_SATS, { tokenInfo: info(X, 6n) });
        d.fund(gifts[1]!.place.address, DUST_SATS, { tokenInfo: info(Y, 1n) });
        const press = () => takeAll({ chain: d, many: many(d), gifts, to: home.address, tokens: true });
        const r = await press();
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.txs.map(t => [t.state, t.token?.tokenId, t.token?.coins])).toEqual([['sent', X, 2]]);
        expect(r).toMatchObject({ tokenCoinsBrought: 2, tokenCoinsSkipped: 1, short: [{ tokenId: Y, gifts: [1], coins: 1, lacksSats: 246n, waiting: false }] });
        expect(await atomsAt(d, home.address, X)).toBe(10n);
        expect((await settleTakeAll(d, gifts, r.txs, { timeoutMs: 2000 })).map(t => [t.state, t.token?.tokenId])).toEqual([['final', X]]);
        // Pressed again with nothing to pay it: nothing goes, and it is said why.
        expect(await press()).toMatchObject({ kind: 'tried', txs: [], short: [{ tokenId: Y }] });
        d.fund(gifts[0]!.place.address, 1000n);
        const r2 = await press();
        if (r2.kind !== 'tried') throw new Error(r2.kind);
        expect(r2).toMatchObject({ txs: [{ state: 'sent', token: { tokenId: Y, atoms: 1n } }], tokenCoinsSkipped: 0, short: [] });
        expect(await atomsAt(d, home.address, Y)).toBe(1n);
        expect(r2.txs[0]!.sentSats).toBe(DUST_SATS + 579n);
        expect((await readLeft(d, many(d), gifts)).holdings).toEqual([]);
    });

    it('tokens go though the XEC is too little to come home, and though some place was not read', async () => {
        const gifts = giftsFor(101);
        const d = createDemoChain({ delayMs: 5 });
        for (const i of [0, 1]) d.fund(gifts[i]!.place.address, DUST_SATS, { tokenInfo: info(X) });
        d.fund(gifts[2]!.place.address, 600n);
        const r = await takeAll({ chain: d, many: many(d), gifts, to: home.address, tokens: true });
        expect(r).toMatchObject({ kind: 'tried', txs: [{ state: 'sent', token: { tokenId: X } }], xecDust: 1 });
        forgetTakes();
        const d2 = createDemoChain({ delayMs: 5 });
        for (const i of [0, 1]) d2.fund(gifts[i]!.place.address, DUST_SATS, { tokenInfo: info(X) });
        const dark: Chain = { ...d2, read: a => (a === gifts[9]!.place.address ? Promise.reject(new ChainError('offline')) : d2.read(a)) };
        expect(await takeAll({ chain: dark, many: noBatch, gifts, to: home.address, tokens: true })).toMatchObject({ kind: 'tried', txs: [{ state: 'sent' }], unread: [9] });
        // With nothing to take at all, the answers are those of a take of the XEC.
        forgetTakes();
        const empty = createDemoChain();
        expect(await takeAll({ chain: empty, many: many(empty), gifts, to: home.address, tokens: true })).toMatchObject({ kind: 'error', code: 'nothing' });
        empty.fund(gifts[2]!.place.address, 600n);
        expect(await takeAll({ chain: empty, many: many(empty), gifts, to: home.address, tokens: true })).toMatchObject({ kind: 'error', code: 'dust' });
    });

    describe('tokens short of XEC, paid for and taken home round by round', () => {
        const FULL = (1n << 48n) - 1n;
        const ids = (n: number): string => (n + 1).toString(16).padStart(64, '0');
        /** One coin of 546 sats lacks 246; ten full coins, which need as many outputs, lack 1,876, and sixteen 2,962. */
        const small = (d: DemoChain, g: RootGift, id: string): void => d.fund(g.place.address, DUST_SATS, { tokenInfo: info(id) });
        const large = (d: DemoChain, at: readonly RootGift[], id: string, coins = 10): void => {
            for (let i = 0; i < coins; i++) d.fund(at[i % at.length]!.place.address, DUST_SATS, { tokenInfo: info(id, FULL) });
        };
        /** Pay what is asked, press once, and again until no token is left: what was paid each round, and the tokens it freed. */
        const play = async (d: DemoChain, gifts: readonly RootGift[]): Promise<{ paid: (readonly [number, bigint])[]; freed: string[] }[]> => {
            forgetTakes();
            const rounds: { paid: (readonly [number, bigint])[]; freed: string[] }[] = [];
            for (;;) {
                const left = await readLeft(d, many(d), gifts);
                if (left.tokenCoins === 0) return rounds;
                const { short } = takeAllEstimate(left, home.address, undefined, { tokens: true });
                const pays = topUps(gifts, short);
                expect(new Set(pays.map(x => x.gift.index)).size).toBe(pays.length);
                for (const x of pays) {
                    // Only where a coin of a short token lies.
                    expect(short.needs.some(n => n.gifts.includes(x.gift.index))).toBe(true);
                    d.fund(x.gift.place.address, x.sats);
                }
                const r = await takeAll({ chain: d, many: many(d), gifts, to: home.address, tokens: true });
                if (r.kind !== 'tried') throw new Error(r.kind);
                const freed = r.txs.flatMap(t => (t.token !== undefined && t.earlier !== true && t.state === 'sent' ? [t.token.tokenId] : []));
                // No round ends where it began.
                expect(freed.length).toBeGreaterThan(0);
                rounds.push({ paid: pays.map(x => [x.gift.index, x.sats] as const), freed });
            }
        };

        it('ten full coins of one token at one place: one payment of 30 XEC, one press', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            large(d, [gifts[4]!], X);
            expect(await play(d, gifts)).toEqual([{ paid: [[4, 3000n]], freed: [X] }]);
            expect(await atomsAt(d, home.address, X)).toBe(10n * FULL);
        });

        it('sixteen full coins of one token: one payment of 40 XEC, one press', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            large(d, [gifts[4]!], X, 16);
            expect(await play(d, gifts)).toEqual([{ paid: [[4, 4000n]], freed: [X] }]);
            expect(await atomsAt(d, home.address, X)).toBe(16n * FULL);
        });

        it('two short tokens at one place: one payment a round, two rounds, a small and a large need too', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            small(d, gifts[4]!, X);
            small(d, gifts[4]!, Y);
            const two = await play(d, gifts);
            expect(two.map(r => r.paid)).toEqual([[[4, 1000n]], [[4, 1000n]]]);
            expect(two.flatMap(r => r.freed).sort()).toEqual([X, Y]);
            const e = createDemoChain({ delayMs: 5 });
            small(e, gifts[4]!, X);
            large(e, [gifts[4]!], Y);
            const mixed = await play(e, gifts);
            expect(mixed.length).toBe(2);
            expect(mixed.flatMap(r => r.freed).sort()).toEqual([X, Y]);
        });

        it('a small and a large need at two places, both paid: both go in one round, whichever comes first', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            small(d, gifts[2]!, X);
            large(d, [gifts[5]!], Y);
            expect(await play(d, gifts)).toEqual([{ paid: [[2, 1000n], [5, 3000n]], freed: [X, Y] }]);
            // The large one first: it takes the coin that pays for it alone, and leaves the small one its own.
            const e = createDemoChain({ delayMs: 5 });
            large(e, [gifts[2]!], X);
            small(e, gifts[5]!, Y);
            expect(await play(e, gifts)).toEqual([{ paid: [[2, 3000n], [5, 1000n]], freed: [X, Y] }]);
        });

        it('coins that pay for it only together are used from the smallest up, and only as many as it takes', async () => {
            const gifts = giftsFor(101);
            const full = Array.from({ length: 10 }, (_, i) => tok(`c-x${i}`, info(X, FULL)));
            const left = await readingOf(gifts, { 0: full, 1: [coin('c-c', 1900n), coin('c-a', 1100n), coin('c-b', 1300n)] });
            const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
            expect(plan.txs.map(t => t.spent.map(o => o.txid).filter(id => !full.some(c => c.txid === id)))).toEqual([[txidOf('c-a'), txidOf('c-b')], [txidOf('c-c')]]);
        });

        it('payments on their way are each waited for, whichever token comes first and whichever of them is final first', async () => {
            const gifts = giftsFor(101);
            /** How many coins of one token, and the payment that brings them home. */
            const needs = [[X, 1, 1000n], [Y, 10, 3000n], [Z, 16, 4000n]] as const;
            for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
                for (let bits = 0; bits < 8; bits++) {
                    const isFinal = (k: number): boolean => ((bits >> k) & 1) === 1;
                    const left = await readingOf(
                        gifts,
                        Object.fromEntries(
                            order.map((k, at) => {
                                const [id, n, sats] = needs[k]!;
                                return [at, [...Array.from({ length: n }, (_, i) => tok(`o-${k}-${i}`, info(id, n === 1 ? 5n : FULL))), coin(`o-${k}`, sats, { final: isFinal(k) })]];
                            }),
                        ),
                    );
                    const name = `order ${order.join()}, final ${bits}`;
                    const coins = (of: boolean): number => needs.reduce((s, [, n], k) => s + (isFinal(k) === of ? n : 0), 0);
                    const est = takeAllEstimate(left, home.address, undefined, { tokens: true });
                    expect(est, name).toMatchObject({ tokenCoins: coins(true), waiting: coins(false), short: { txs: 0, needs: [] } });
                    // A press sends just that: each token with the coin sent for it, and only with a final one.
                    const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
                    const paidBy = needs.flatMap(([id], k) => (isFinal(k) ? [[id, txidOf(`o-${k}`)]] : []));
                    expect(plan.txs.map(t => [t.token?.tokenId, t.spent.at(-1)!.txid]).sort(), name).toEqual(paidBy);
                    expect(plan.txs.every(t => t.spent.length === t.token!.coins + 1), name).toBe(true);
                }
            }
        });

        it('a final coin nobody else uses brings a token that would wait, before it goes home as XEC', async () => {
            const gifts = giftsFor(101);
            const left = await readingOf(gifts, {
                0: [tok('i-x', info(X)), coin('i-a', 1200n)],
                1: [tok('i-y', info(Y)), coin('i-b', 1000n, { final: false })],
                2: [...Array.from({ length: 10 }, (_, i) => tok(`i-z${i}`, info(Z, FULL))), coin('i-c', 3000n), coin('i-d', 1000n, { final: false })],
            });
            expect(takeAllEstimate(left, home.address, undefined, { tokens: true })).toMatchObject({ tokenCoins: 11, waiting: 1, short: { txs: 0 } });
            const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
            expect(plan.txs.map(t => [t.token?.tokenId, t.spent.at(-1)!.txid])).toEqual([[X, txidOf('i-a')], [Z, txidOf('i-c')]]);
            expect(plan.short).toMatchObject([{ tokenId: Y, waiting: true }]);
        });

        it('two at one place, others elsewhere: a payment is used by the token it was made for, each is asked for once', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            large(d, [gifts[0]!], ids(0), 5);
            large(d, [gifts[0]!], ids(1), 11);
            large(d, [gifts[1]!], ids(2), 5);
            large(d, [gifts[2]!], ids(3), 5);
            expect(await play(d, gifts)).toEqual([
                { paid: [[0, 2000n], [1, 2000n], [2, 2000n]], freed: [ids(0), ids(2), ids(3)] },
                { paid: [[0, 3000n]], freed: [ids(1)] },
            ]);
        });

        it('two plain coins beside a large and a small token: one pays for the small one, the large one is asked for once, and all of it comes home', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            large(d, [gifts[0]!], X);
            small(d, gifts[1]!, Y);
            d.fund(gifts[2]!.place.address, 1100n);
            d.fund(gifts[3]!.place.address, 1300n);
            expect(await play(d, gifts)).toEqual([{ paid: [[0, 3000n]], freed: [X, Y] }]);
            const got = (await d.read(home.address)).coins.reduce((s, c) => s + c.sats, 0n);
            const left = await readLeft(d, many(d), gifts);
            expect([left.xecSats, left.tokenCoins]).toEqual([0n, 0]);
            // What was paid in and what was there, less three fees.
            const all = 3000n + 1100n + 1300n + 11n * DUST_SATS;
            expect(got).toBeLessThan(all);
            expect(got).toBeGreaterThan(all - 3500n);
        });

        it('a coin that pays to the very sat pays, alone; one sat less does not', async () => {
            const gifts = giftsFor(101);
            const enough = 246n + BigInt(P2PKH_INPUT_BYTES);
            const at = await readingOf(gifts, { 0: [tok('s-x', info(X)), coin('s-a', 200n), coin('s-b', enough)] });
            expect(buildTakeAll({ gifts, left: at, to: home.address, tokens: true }).txs.map(t => t.spent.map(o => o.txid))).toEqual([[txidOf('s-x'), txidOf('s-b')]]);
            const under = await readingOf(gifts, { 0: [tok('s-x', info(X)), coin('s-b', enough - 1n)] });
            expect(takeAllEstimate(under, home.address, undefined, { tokens: true })).toMatchObject({ tokenCoins: 0, short: { txs: 1, lacksSats: 246n } });
        });

        it('of two equal coins the final one is used first: the first token goes, the next waits', async () => {
            const gifts = giftsFor(101);
            const left = await readingOf(gifts, {
                0: [tok('e-x', info(X)), coin('e-a', 1000n, { final: false })],
                1: [tok('e-y', info(Y)), coin('e-b', 1000n)],
                2: [...Array.from({ length: 10 }, (_, i) => tok(`e-z${i}`, info(Z, FULL))), coin('e-c', 3000n)],
            });
            const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
            expect(plan.txs.map(t => [t.token?.tokenId, t.spent.at(-1)!.txid])).toEqual([[X, txidOf('e-b')], [Z, txidOf('e-c')]]);
            expect(plan.short).toMatchObject([{ tokenId: Y, waiting: true }]);
        });

        it('a payment made for a large token is left to it by a smaller one that several plain coins bring home together', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            large(d, [gifts[0]!], X, 7);
            large(d, [gifts[1]!], Y, 17);
            d.fund(gifts[2]!.place.address, 1234n);
            d.fund(gifts[3]!.place.address, 1142n);
            // Asked for once, one press; what goes is still listed by the places.
            expect(await play(d, gifts)).toEqual([{ paid: [[1, 4000n]], freed: [X, Y] }]);
        });

        it('a coin on its way that a token no longer waits for is waited for by another, before XEC is asked for', async () => {
            const gifts = giftsFor(101);
            const full = (name: string, id: string, n: number): Coin[] => Array.from({ length: n }, (_, i) => tok(`${name}${i}`, info(id, FULL)));
            const left = await readingOf(gifts, {
                0: [...full('q-w', ids(0), 14), coin('q-a', 976n), coin('q-b', 2000n)],
                1: [...full('q-x', ids(1), 10), coin('q-c', 789n, { final: false }), coin('q-d', 968n, { final: false })],
                2: [...full('q-y', ids(2), 6), coin('q-e', 2000n, { final: false }), coin('q-f', 2000n, { final: false })],
                3: [tok('q-z', info(ids(3)))],
            });
            // The last goes with the coin of 976 sats: the 789 it would have waited for, with one of 2,000, are for the second.
            expect(takeAllEstimate(left, home.address, undefined, { tokens: true })).toMatchObject({ tokenCoins: 7, waiting: 24, short: { txs: 0, needs: [] } });
            const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
            expect(plan.txs.map(t => t.token?.tokenId)).toEqual([ids(2), ids(3)]);
        });

        it('a token that can go now goes, though a smaller coin is on its way, where nothing more has to be asked for', async () => {
            const gifts = giftsFor(101);
            const left = await readingOf(gifts, { 0: [tok('g-x', info(X)), coin('g-a', 3000n), coin('g-b', 1000n, { final: false })] });
            expect(takeAllEstimate(left, home.address, undefined, { tokens: true })).toMatchObject({ tokenCoins: 1, waiting: 0, short: { txs: 0 } });
            // Nor where another is short whichever way it goes.
            const more = await readingOf(gifts, { 0: [tok('g-x', info(X)), coin('g-a', 3000n), coin('g-b', 1000n, { final: false })], 1: Array.from({ length: 16 }, (_, i) => tok(`g-y${i}`, info(Y, FULL))) });
            expect(takeAllEstimate(more, home.address, undefined, { tokens: true })).toMatchObject({ tokenCoins: 1, waiting: 0, short: { txs: 1, needs: [{ gifts: [1], sats: 4000n }] } });
        });

        it('where one is short whichever way it goes, the first token goes with the final coin, and the next waits for the smaller one', async () => {
            const gifts = giftsFor(101);
            const left = await readingOf(gifts, { 0: [tok('f-x', info(X)), coin('f-a', 2000n)], 1: [tok('f-y', info(Y)), coin('f-b', 600n, { final: false })], 2: [tok('f-z', info(Z))] });
            const plan = buildTakeAll({ gifts, left, to: home.address, tokens: true });
            expect(plan.txs.map(t => t.token?.tokenId)).toEqual([X]);
            expect(plan.short.map(x => [x.tokenId, x.waiting])).toEqual([[Y, true], [Z, false]]);
        });

        it('only XEC on its way is waited for: a final coin beside it goes home with the press, and pays for none later', async () => {
            const gifts = giftsFor(101);
            const full = Array.from({ length: 10 }, (_, i) => tok(`n-x${i}`, info(X, FULL)));
            // Together the two would pay for it; neither does alone.
            const left = await readingOf(gifts, { 0: full, 1: [coin('n-a', 1200n), coin('n-b', 1200n, { final: false })] });
            expect(takeAllEstimate(left, home.address, undefined, { tokens: true })).toMatchObject({ waiting: 0, short: { txs: 1, coins: 10, needs: [{ gifts: [0], sats: 3000n }] } });
            expect(buildTakeAll({ gifts, left, to: home.address, tokens: true }).txs.map(t => t.spent.map(o => o.txid))).toEqual([[txidOf('n-a')]]);
        });

        it('one that lies at two places leaves the only place of another to it: both are paid in one round', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            large(d, [gifts[1]!, gifts[2]!], X);
            small(d, gifts[1]!, Y);
            const left = await readLeft(d, many(d), gifts);
            const { short } = takeAllEstimate(left, home.address, undefined, { tokens: true });
            expect(topUps(gifts, short).map(x => [x.gift.index, x.sats])).toEqual([[1, 1000n], [2, 3000n]]);
        });

        it('whatever the mix, every round frees one at least, until none is left', async () => {
            const gifts = giftsFor(101);
            let seed = 7;
            const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
            for (let k = 0; k < 12; k++) {
                const d = createDemoChain({ delayMs: 5 });
                const n = 2 + next(5);
                for (let i = 0; i < n; i++) {
                    const at = [gifts[next(4)]!, gifts[next(4)]!];
                    if (next(2) === 0) small(d, at[0]!, ids(i));
                    else large(d, at, ids(i));
                }
                if (next(2) === 0) d.fund(gifts[next(4)]!.place.address, BigInt(200 + next(2000)));
                const rounds = await play(d, gifts);
                expect(rounds.length, `mix ${k}`).toBeLessThanOrEqual(n);
                expect(new Set(rounds.flatMap(r => r.freed)).size, `mix ${k}`).toBe(n);
            }
        });
    });

    describe('a node is asked of each before it goes', () => {
        const three = (d: DemoChain, gifts: readonly RootGift[]): void => {
            for (const i of [0, 1]) d.fund(gifts[i]!.place.address, DUST_SATS, { tokenInfo: info(X) });
            for (const i of [2, 3]) d.fund(gifts[i]!.place.address, DUST_SATS, { tokenInfo: info(Y) });
            d.fund(gifts[4]!.place.address, 5000n);
        };
        const tokenIn = (raw: Uint8Array): string | null => {
            const o = outsOf(raw)[0]!;
            return o.sats === 0n ? sendOf(o.script).tokenId : null;
        };

        it('one it does not clear, its coins all there, is not sent; the others are', async () => {
            const gifts = giftsFor(101);
            const no = { normal: false, failedParsings: 0, entries: [{ tokenId: X, send: true, clean: false }], outputs: [null, null] };
            for (const [answer, why] of [
                [async () => no, 'token'],
                [async (raw: Uint8Array) => ({ ...cleanOf(raw), outputs: cleanOf(raw).outputs.map(o => (o === null ? null : { ...o, atoms: o.atoms - 1n })) }), 'token'],
                [() => Promise.reject(new ChainError('offline')), 'offline'],
            ] as const) {
                forgetTakes();
                const d = createDemoChain({ delayMs: 5 });
                three(d, gifts);
                const sent: (string | null)[] = [];
                const chain: Chain = { ...d, validate: raw => (tokenIn(raw) === X ? answer(raw) : d.validate!(raw)), broadcast: raw => (sent.push(tokenIn(raw)), d.broadcast(raw)) };
                const r = await takeAll({ chain, many: many(d), gifts, to: home.address, tokens: true });
                if (r.kind !== 'tried') throw new Error(r.kind);
                expect(r.txs.map(t => [t.token?.tokenId, t.state, t.why])).toEqual([[X, 'refused', why], [Y, 'sent', undefined], [undefined, 'sent', undefined]]);
                expect(sent).toEqual([Y, null]);
                expect(r).toMatchObject({ rebuilt: 0, tokenCoinsBrought: 2, tokenCoinsSkipped: 2 });
                expect(await atomsAt(d, gifts[0]!.place.address, X)).toBe(5n);
            }
        });

        it('where no node can be asked, no token goes, and the XEC does', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            three(d, gifts);
            const { validate: _none, ...deaf } = d;
            const r = await takeAll({ chain: deaf, many: many(d), gifts, to: home.address, tokens: true });
            expect(r).toMatchObject({ kind: 'tried', txs: [{ state: 'refused', why: 'token' }, { state: 'refused', why: 'token' }, { state: 'sent' }], tokenCoinsBrought: 0 });
        });

        it('a coin gone since the reading: read again and built anew, both kinds, nothing dropped unsaid', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            three(d, gifts);
            d.fund(gifts[7]!.place.address, DUST_SATS, { tokenInfo: info(Z) });
            let n = 0;
            // While the first is looked at, its receiver takes the token at place 0: one coin of X is left, and one of Z. One plain coin pays.
            const chain: Chain = { ...d, validate: raw => (++n === 1 && d.steal(gifts[0]!.place.address, { token: true }), d.validate!(raw)) };
            const r = await takeAll({ chain, many: many(d), gifts, to: home.address, tokens: true });
            if (r.kind !== 'tried') throw new Error(r.kind);
            expect(r.rebuilt).toBe(1);
            expect(r.txs.map(t => [t.token?.tokenId, t.token?.coins, t.state])).toEqual([[X, 1, 'sent'], [Y, 2, 'sent']]);
            expect(r.short).toMatchObject([{ tokenId: Z, gifts: [7], coins: 1 }]);
            expect(r.tokenCoinsSkipped).toBe(1);
            expect(new Set(r.txs.flatMap(t => t.spent.map(op))).size).toBe(r.txs.flatMap(t => t.spent).length);
        });

        it('built anew, what was short at a place not read again is still said', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            for (const i of [0, 1]) d.fund(gifts[i]!.place.address, DUST_SATS, { tokenInfo: info(X) });
            d.fund(gifts[8]!.place.address, DUST_SATS, { tokenInfo: info(Z) });
            const chain: Chain = { ...d, validate: raw => (d.steal(gifts[0]!.place.address, { token: true }), d.validate!(raw)) };
            const r = await takeAll({ chain, many: many(d), gifts, to: home.address, tokens: true });
            expect(r).toMatchObject({ kind: 'tried', txs: [], rebuilt: 1, tokenCoinsSkipped: 2 });
            expect(r.kind === 'tried' && r.short.map(x => [x.tokenId, x.gifts])).toEqual([[X, [1]], [Z, [8]]]);
        });

        it('a conflict on sending does the same, and what waited behind it still goes', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            three(d, gifts);
            let n = 0;
            const chain: Chain = { ...d, broadcast: raw => (++n === 1 && d.steal(gifts[1]!.place.address, { token: true }), d.broadcast(raw)) };
            const r = await takeAll({ chain, many: many(d), gifts, to: home.address, tokens: true });
            if (r.kind !== 'tried') throw new Error(r.kind);
            expect(r.rebuilt).toBe(1);
            // The 5,000 sats now pay for the coin of X that is left.
            expect(r.txs.map(t => [t.token?.tokenId, t.token?.coins, t.state])).toEqual([[X, 1, 'sent'], [Y, 2, 'sent']]);
            expect(await atomsAt(d, home.address, X)).toBe(5n);
            expect(await atomsAt(d, home.address, Y)).toBe(10n);
        });

        it('one already sent stays sent when a later one is built anew: none of its coins is signed for twice', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            three(d, gifts);
            const signed: string[][] = [];
            // The first goes. Just as the second is sent, its receiver takes one of its coins.
            const chain: Chain = { ...d, broadcast: raw => (signed.push(readRawTx(raw).inputs.map(i => `${[...i.txidLE].join()}:${i.outIdx}`)), signed.length === 2 && d.steal(gifts[2]!.place.address, { token: true }), d.broadcast(raw)) };
            const r = await takeAll({ chain, many: many(d), gifts, to: home.address, tokens: true });
            if (r.kind !== 'tried') throw new Error(r.kind);
            expect(r.rebuilt).toBe(1);
            expect(r.txs.map(t => [t.token?.tokenId, t.token?.coins, t.state])).toEqual([[X, 2, 'sent'], [Y, 1, 'sent']]);
            const spent = r.txs.flatMap(t => t.spent.map(op));
            expect(new Set(spent).size).toBe(spent.length);
            // Of everything sent, only the second was sent again; the coins of the first are in the first alone.
            expect(signed.length).toBe(3);
            expect(signed[0]!.some(c => signed.slice(1).flat().includes(c))).toBe(false);
            expect(r).toMatchObject({ tokenCoinsBrought: 3, tokenCoinsSkipped: 0 });
        });

        it('one refused is not signed for again when the rest is built anew', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            three(d, gifts);
            let n = 0;
            const chain: Chain = {
                ...d,
                validate: async raw => (tokenIn(raw) === X ? { ...cleanOf(raw), normal: false } : d.validate!(raw)),
                broadcast: raw => (++n === 1 && d.steal(gifts[2]!.place.address, { token: true }), d.broadcast(raw)),
            };
            const r = await takeAll({ chain, many: many(d), gifts, to: home.address, tokens: true });
            if (r.kind !== 'tried') throw new Error(r.kind);
            expect(r.rebuilt).toBe(1);
            expect(r.txs.map(t => [t.token?.tokenId, t.state, t.why])).toEqual([[X, 'refused', 'token'], [Y, 'sent', undefined]]);
            expect(r.tokenCoinsSkipped).toBe(2);
        });

        it('stops building again after a few refusals, and says so', async () => {
            const gifts = giftsFor(101);
            const d = createDemoChain({ delayMs: 5 });
            for (let i = 0; i < 9; i++) d.fund(gifts[i]!.place.address, DUST_SATS, { tokenInfo: info(X) });
            let n = 0;
            const chain: Chain = { ...d, validate: raw => (d.steal(gifts[n++]!.place.address, { token: true }), d.validate!(raw)) };
            const r = await takeAll({ chain, many: many(d), gifts, to: home.address, tokens: true });
            expect(r).toMatchObject({ kind: 'tried', rebuilt: REBUILDS_MAX, txs: [{ state: 'refused', why: 'conflict' }] });
            expect(n).toBe(REBUILDS_MAX + 1);
        });
    });

    it('a transaction still on its way keeps its coins: the next press sends it again and signs none of them', async () => {
        const gifts = giftsFor(101);
        const d = createDemoChain({ delayMs: 5 });
        for (const i of [0, 1]) d.fund(gifts[i]!.place.address, DUST_SATS, { tokenInfo: info(X) });
        const deaf: Chain = { ...d, broadcast: () => Promise.reject(new ChainError('offline')) };
        const r = await takeAll({ chain: deaf, many: many(d), gifts, to: home.address, tokens: true });
        if (r.kind !== 'tried') throw new Error(r.kind);
        expect(r.txs.map(t => t.state)).toEqual(['unknown']);
        expect(r).toMatchObject({ tokenCoinsBrought: 0, tokenCoinsSkipped: 0 });
        expect(takeOnItsWay(gifts)).toBe(home.address);
        // Another address waits.
        expect(await takeAll({ chain: d, many: many(d), gifts, to: plainGift(new Uint8Array(16).fill(8)).address, tokens: true })).toMatchObject({ kind: 'error', code: 'rejected' });
        // The nodes still do not take it: the same transaction, and nothing new over its coins.
        const r2 = await takeAll({ chain: deaf, many: many(d), gifts, to: home.address, tokens: true });
        if (r2.kind !== 'tried') throw new Error(r2.kind);
        expect(r2.txs.map(t => [t.txid, t.state, t.earlier, t.token?.tokenId])).toEqual([[r.txs[0]!.txid, 'unknown', true, X]]);
        const r3 = await takeAll({ chain: d, many: many(d), gifts, to: home.address, tokens: true });
        if (r3.kind !== 'tried') throw new Error(r3.kind);
        expect(r3.txs.map(t => [t.txid, t.state, t.earlier])).toEqual([[r.txs[0]!.txid, 'sent', true]]);
        // Counted by the take that signed it, not by this one.
        expect(r3.tokenCoinsBrought).toBe(0);
        expect(await atomsAt(d, home.address, X)).toBe(10n);
    });
});
