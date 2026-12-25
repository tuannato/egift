/*
 * Taking every gift of a big link home at once (`takeAll.ts`), against the demo chain at 101, 500 and 1000 gifts:
 * what is left is read in batches or place by place, every coin at a place; the transactions are cut by
 * bytes, pay one address, and each coin is signed by its own gift's key (held here against the signature rule written
 * out by hand, `testkit.ts`); token coins stay where they are; a gift taken by a receiver at the same moment is left
 * out of a transaction built again; a take that may still be on its way is settled before another is signed.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { createDemoChain, type DemoChain } from './chain/demo';
import { getEcc } from './keys';
import { DUST_SATS } from './limits';
import { encodeLink, giftsOf } from './link';
import { P2PKH_INPUT_BYTES } from './lock';
import { rescueLine } from './rescue';
import { REBUILDS_MAX, TAKE_TX_MAX_BYTES, buildTakeAll, guardedRootGifts, forgetTakes, readLeft, settleTakeAll, takeAll, takeAllEstimate, takeOnItsWay, takeRunning, type LeftReading, type RootGift, type ManyReader } from './takeAll';
import { T_2027, hexToBytes, plainGift, pushesOf, readRawTx, sighashAll } from './testkit';
import { ChainError, SweepError } from './types';
import type { Chain, Coin, PackageLink, TxDetail } from './types';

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
function holdsSignatures(raw: Uint8Array, gifts: readonly RootGift[], coins: Map<string, { index: number; sats: bigint }>, sample = 12): void {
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
    expect(tx.outputs.length).toBe(1);
    expect(tx.locktime).toBe(0);
    expect(raw.length).toBeLessThanOrEqual(TAKE_TX_MAX_BYTES);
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
