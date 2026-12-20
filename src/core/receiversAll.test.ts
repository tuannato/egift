import { describe, expect, it } from 'vitest';
import { board, giftOfState, payersOf, takesOf } from './receivers';
import type { GiftTakes, Receipt, Take } from './receivers';
import { pooledTxids, splitPooled } from './receiversAll';
import { FUNDING_INPUTS_MAX, boardAll, fundersOf, withFunders } from './boardAll';
import type { AllBatch } from './boardAll';
import type { PackageState, TxDetail } from './types';

/*
 * Fixtures: made-up P2PKH scripts `76a914<20 bytes>88ac`; a take names the coins it spends, as chronik does.
 */
const pkh = (b: string): string => `76a914${b.repeat(20)}88ac`;
const id = (n: number): string => n.toString(16).padStart(64, '0');
const PAYER = pkh('11');
const PAYER2 = pkh('12');
const ALICE = pkh('c1');
const BOB = pkh('c2');
const CAROL = pkh('c3');
const GIVER = pkh('d1');

interface In {
    readonly script: string;
    readonly prevOut: { readonly txid: string; readonly outIdx: number } | null;
}
const coin = (t: TxDetail, n: number): In => ({ script: t.outputs[n]!.script, prevOut: { txid: t.txid!, outIdx: n } });
const elsewhere = (script: string, n = 0): In => ({ script, prevOut: { txid: id(90_000 + n), outIdx: 0 } });
const tx = (n: number, time: number, ins: readonly In[], outputs: TxDetail['outputs']): TxDetail => ({
    txid: id(n),
    time,
    inputs: ins.map(i => i.script),
    prevOuts: ins.map(i => i.prevOut),
    outputs,
});
const newestFirst = (...txs: TxDetail[]): TxDetail[] => [...txs].reverse();
const rc = (script: string, sats: bigint, payer = false): Receipt => ({ script, sats, tokens: [], raw: { sats, tokens: [] }, payer });
/** A plain take of one gift, as a state that says where it went gives it (no txid). */
const plain = (to: string, sats: bigint, time = 100): GiftTakes => ({ kind: 'taken', takes: [{ time, to: [rc(to, sats)], unsure: false, credit: 'checked' }] });
/** One gift's part of a transaction that took several gifts at once, to `to` (unsure: inputs of other gifts). */
const together = (txid: number, to: string, sats: bigint, time = 500, credit: Take['credit'] = 'checked', raw = sats): GiftTakes => ({
    kind: 'taken',
    takes: [{ txid: id(txid), time, to: [{ script: to, sats, tokens: [], raw: { sats: raw, tokens: [] }, payer: false }], unsure: true, credit }],
});
const waiting: GiftTakes = { kind: 'waiting' };
const unread: GiftTakes = { kind: 'unread' };

describe('payersOf: the wallets that paid, as takesOf reads them', () => {
    const giftScript = pkh('a0');
    const own = new Set([giftScript]);
    it('names the funding\'s inputs, and exactly the receipts takesOf calls back to the wallet that paid', () => {
        const cases: TxDetail[][] = [];
        const f = tx(1, 100, [elsewhere(PAYER, 1), elsewhere(PAYER2, 2)], [{ sats: 10_000n, script: giftScript }]);
        cases.push(newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 9_800n, script: PAYER2 }])));
        cases.push(newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 9_800n, script: ALICE }])));
        // A mix of many wallets: each of them is a payer of this gift.
        const fused = tx(3, 100, [1, 2, 3, 4, 5].map(i => elsewhere(pkh(`2${i}`), 30 + i)), [{ sats: 10_000n, script: giftScript }]);
        cases.push(newestFirst(fused, tx(4, 200, [coin(fused, 0)], [{ sats: 4_000n, script: pkh('23') }, { sats: 5_800n, script: BOB }])));
        for (const h of cases) {
            const payers = payersOf(h, own);
            const flagged = new Set(takesOf(h, own).flatMap(t => t.to.filter(r => r.payer).map(r => r.script)));
            const named = new Set(takesOf(h, own).flatMap(t => t.to.map(r => r.script)).filter(s => payers.has(s)));
            expect(flagged).toEqual(named);
            expect([...payers].every(s => h.some(x => x.inputs.includes(s)))).toBe(true);
        }
        expect(payersOf(cases[0]!, own)).toEqual(new Set([PAYER, PAYER2]));
        expect(payersOf(cases[2]!, own).size).toBe(5);
    });

    it('is empty when the history may not hold the funding, as takesOf then flags no payer', () => {
        const f = tx(1, 100, [elsewhere(PAYER)], [{ sats: 10_000n, script: giftScript }]);
        const h = newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 9_800n, script: PAYER }]));
        expect(payersOf(h, own, false).size).toBe(0);
        expect(takesOf(h, own, false)[0]!.to[0]!.payer).toBe(false);
        expect(() => payersOf(h, new Set())).toThrow(/payersOf/);
    });
});

describe('gifts taken together', () => {
    it('of a guarded batch: more of its gifts in one transaction to one script than one network can be handed', () => {
        const gifts = [together(7, GIVER, 1_000n), together(7, GIVER, 1_000n), together(7, GIVER, 1_000n), plain(ALICE, 1_000n)];
        expect(pooledTxids(gifts.map(now => ({ batch: 0, most: 1, now })))).toEqual(new Set([id(7)]));
        expect(pooledTxids(gifts.map(now => ({ batch: 0, most: 2, now })))).toEqual(new Set([id(7)]));
    });

    it('never as many as one network can be handed: a receiver may hold them all, and the take stays as the board files it', () => {
        const three = [together(7, GIVER, 1_000n), together(7, GIVER, 1_000n), together(7, GIVER, 1_000n)];
        expect(pooledTxids(three.map(now => ({ batch: 0, most: 3, now }))).size).toBe(0);
        // Over two batches, as many of each as a network can be handed of it: still a receiver's.
        expect(pooledTxids([...three, together(7, GIVER, 1_000n)].map((now, i) => ({ batch: i % 2, most: 2, now }))).size).toBe(0);
        // More of one of them: only the giver holds them, and the gifts of the other batch in it are the giver's too.
        expect(pooledTxids([...three, together(7, GIVER, 1_000n)].map((now, i) => ({ batch: i === 3 ? 1 : 0, most: 2, now })))).toEqual(new Set([id(7)]));
    });

    it('never of an unguarded batch, nor of one whose rule this browser lost, nor across guarded and unguarded gifts', () => {
        const two = [together(7, GIVER, 1_000n), together(7, GIVER, 1_000n)];
        expect(pooledTxids(two.map(now => ({ batch: 0, now }))).size).toBe(0);
        expect(pooledTxids([...two, together(7, GIVER, 1_000n)].map((now, i) => (i < 2 ? { batch: 0, most: 1, now } : { batch: 1, now }))).size).toBe(0);
    });

    it('never one gift alone: the other gift not read yet, a one-gift leftover, a take a state named (no txid)', () => {
        expect(pooledTxids([{ batch: 0, most: 1, now: together(7, GIVER, 1_000n) }, { batch: 0, most: 1, now: unread }]).size).toBe(0);
        expect(pooledTxids([{ batch: 0, most: 1, now: plain(GIVER, 1_000n) }, { batch: 0, most: 1, now: plain(GIVER, 1_000n) }]).size).toBe(0);
    });

    it('never a take back to a wallet that paid: it stays set apart as that, as the gift link\'s own board files it', () => {
        const back = (): GiftTakes => ({ kind: 'taken', takes: [{ txid: id(7), time: 500, to: [rc(PAYER, 1_000n, true)], unsure: true, credit: 'checked' }] });
        const gifts = [back(), back(), back()];
        expect(pooledTxids(gifts.map(now => ({ batch: 0, most: 1, now }))).size).toBe(0);
        expect(board(gifts).aside.map(r => [r.flag, r.gifts])).toEqual([['payer', 3]]);
        // On the board of every batch, a wallet that paid for another batch is one too.
        const b = boardAll([{ most: 1, gifts: [together(7, PAYER2, 1_000n), together(7, PAYER2, 1_000n)] }], fundersOf([new Set([PAYER2])]));
        expect(b.aside.map(r => [r.group, r.gifts])).toEqual([['funder', 2]]);
    });

    it('never a transaction that paid several scripts', () => {
        const two: GiftTakes = { kind: 'taken', takes: [{ txid: id(8), to: [rc(GIVER, 500n), rc(BOB, 500n)], unsure: true, credit: 'checked' }] };
        expect(pooledTxids([two, two].map(now => ({ batch: 0, most: 1, now }))).size).toBe(0);
    });

    it('set apart in rows of their own: credited once per transaction, each gift counted where nothing else counts it', () => {
        const gifts = [together(7, GIVER, 1_000n, 600), together(7, GIVER, 2_000n, 600), together(9, GIVER, 3_000n, 700), plain(ALICE, 4_000n)];
        const { rest, rows } = splitPooled(gifts, new Set([id(7), id(9)]));
        expect(rows).toEqual([{ script: GIVER, gifts: 3, sats: 6_000n, tokens: [], first: 600 }]);
        // What is left: the gifts still taken (for the count), with no take to rank.
        const b = board(rest);
        expect(b.taken).toBe(4);
        expect(b.ranked.map(r => [r.script, r.gifts])).toEqual([[ALICE, 1]]);
        expect(b.aside).toEqual([]);
    });

    it('a take credited with nothing of the gift makes no row, and counts the gift for none', () => {
        const { rest, rows } = splitPooled([together(7, GIVER, 0n, 600, 'checked', 5_000n), together(7, GIVER, 0n, 600, 'checked', 5_000n)], new Set([id(7)]));
        expect(rows).toEqual([]);
        expect(board(rest).ranked).toEqual([]);
        expect(board(rest).taken).toBe(2);
    });

    it('a transaction whose credit could not be followed counts what it paid, once', () => {
        const gifts = [together(7, GIVER, 5_000n, 600, 'unknown', 5_000n), together(7, GIVER, 5_000n, 600, 'unknown', 5_000n)];
        expect(splitPooled(gifts, new Set([id(7)])).rows.map(r => [r.gifts, r.sats])).toEqual([[2, 5_000n]]);
    });

    it('a gift taken in two rounds, the second with others: it counts for the round that credits it', () => {
        const second = together(7, GIVER, 500n) as Extract<GiftTakes, { kind: 'taken' }>;
        const twice: GiftTakes = { kind: 'taken', takes: [{ time: 100, to: [rc(ALICE, 8_000n)], unsure: false, credit: 'checked' }, ...second.takes] };
        const { rest, rows } = splitPooled([twice, together(7, GIVER, 1_000n)], new Set([id(7)]));
        expect(rows).toEqual([{ script: GIVER, gifts: 1, sats: 1_500n, tokens: [], first: 500 }]);
        expect(board(rest).ranked.map(r => [r.script, r.gifts])).toEqual([[ALICE, 1]]);
    });
});

describe('wallets that paid for a batch', () => {
    it('every input of each funding read, but none of a funding with more than three of them', () => {
        const mix = new Set([1, 2, 3, 4].map(i => pkh(`3${i}`)));
        expect(FUNDING_INPUTS_MAX).toBe(3);
        expect(fundersOf([new Set([PAYER]), new Set([PAYER2, CAROL, '']), mix])).toEqual(new Set([PAYER, PAYER2, CAROL]));
    });

    it('a destination among them is flagged as back to the wallet that paid', () => {
        const g = withFunders({ kind: 'taken', takes: [{ to: [rc(PAYER, 900n), rc(BOB, 100n)], unsure: true, credit: 'checked' }] }, new Set([PAYER]));
        expect(g.kind === 'taken' && g.takes[0]!.to.map(r => r.payer)).toEqual([true, false]);
        expect(withFunders(waiting, new Set([PAYER]))).toBe(waiting);
    });

    it('a take the state named is flagged when its funding was read', () => {
        const st: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true, takenAt: 100, takenBy: { script: PAYER, sats: 900n, from: id(1) } };
        const g = giftOfState(st, false, new Set([PAYER]))!;
        expect(board([g]).aside.map(r => r.flag)).toEqual(['payer']);
    });
});

describe('the board of every batch', () => {
    // Three batches: A (guarded), B and C. ALICE receives in all three, twice in A; BOB twice in B; CAROL once in C.
    const A: AllBatch = { most: 1, gifts: [plain(ALICE, 5_000n, 100), plain(ALICE, 5_000n, 110), plain(BOB, 5_000n, 120), together(7, GIVER, 5_000n, 900), together(7, GIVER, 5_000n, 900), waiting] };
    const B: AllBatch = { gifts: [plain(BOB, 2_000n, 200), plain(BOB, 2_000n, 210), plain(ALICE, 2_000n, 220), plain(PAYER, 2_000n, 230), unread] };
    const C: AllBatch = { gifts: [plain(CAROL, 9_999n, 300), plain(ALICE, 1_000n, 310), waiting, waiting] };

    it('a row per wallet across batches: how many batches, how many gifts, more than one of one batch, ranked by XEC', () => {
        const b = boardAll([A, B, C], new Set());
        expect(b.ranked.map(r => [r.script, r.batches, r.gifts, r.sats, r.many])).toEqual([
            [ALICE, 3, 4, 13_000n, true],
            [CAROL, 1, 1, 9_999n, false],
            [BOB, 2, 3, 9_000n, true],
            [PAYER, 1, 1, 2_000n, false],
        ]);
        expect(b.aside.map(r => [r.group, r.script, r.gifts, r.sats, r.batches])).toEqual([['pooled', GIVER, 2, 10_000n, 1]]);
        expect([b.taken, b.waiting, b.unread]).toEqual([11, 3, 1]);
        // Wallets: ALICE, BOB, CAROL, PAYER (its funding not read). Batches where one received more than one: A and B.
        expect([b.wallets, b.fair]).toEqual([4, 2]);
    });

    it('a funding read sets its wallet apart on every batch, and out of the wallets and the batches counted', () => {
        const b = boardAll([A, B, C], fundersOf([new Set([PAYER])]));
        expect(b.ranked.map(r => r.script)).toEqual([ALICE, CAROL, BOB]);
        expect(b.aside.map(r => [r.group, r.script])).toEqual([['funder', PAYER], ['pooled', GIVER]]);
        expect([b.wallets, b.fair]).toEqual([3, 2]);
        // Paid from ALICE's wallet (one of three inputs): ALICE is set apart wherever she received.
        const c = boardAll([A, B, C], fundersOf([new Set([ALICE, PAYER2, CAROL])]));
        expect(c.ranked.map(r => r.script)).toEqual([BOB, PAYER]);
        expect(c.aside.filter(r => r.group === 'funder').map(r => [r.script, r.batches, r.gifts, r.many])).toEqual([[ALICE, 3, 4, true], [CAROL, 1, 1, false]]);
        expect([c.wallets, c.fair]).toEqual([2, 1]);
        // A mix of four wallets is no funding to go by: nothing is set apart.
        expect(boardAll([A, B, C], fundersOf([new Set([ALICE, PAYER2, CAROL, BOB])])).ranked).toHaveLength(4);
    });

    it('an unguarded batch taken together stays as its own board files it: unsure, counted as one wallet', () => {
        const swept: AllBatch = { gifts: [together(7, GIVER, 5_000n), together(7, GIVER, 5_000n), together(7, GIVER, 5_000n)] };
        const b = boardAll([swept, C], new Set());
        expect(b.aside.map(r => [r.group, r.script, r.gifts, r.many])).toEqual([['unsure', GIVER, 3, true]]);
        // The fairness count is what the batches' own cards say ("1 wallet received 3"): the swept batch counts.
        expect([b.wallets, b.fair]).toEqual([3, 1]);
        // The same batch with its rule: set apart, counted for nobody.
        const g = boardAll([{ ...swept, most: 2 }, C], new Set());
        expect(g.aside.map(r => [r.group, r.gifts])).toEqual([['pooled', 3]]);
        expect([g.wallets, g.fair]).toEqual([2, 0]);
        // With a rule that hands one network three of them: one receiver may have taken them, as on the batch without one.
        const r = boardAll([{ ...swept, most: 3 }, C], new Set());
        expect(r.aside.map(x => [x.group, x.script, x.gifts, x.many])).toEqual([['unsure', GIVER, 3, true]]);
        expect([r.wallets, r.fair]).toEqual([3, 1]);
    });

    it('a wallet counted for two gifts of one batch over two of its rows stands out on both, as it counts in the batches where one received more than one', () => {
        const half: GiftTakes = { kind: 'taken', takes: [{ txid: id(30), time: 400, to: [rc(ALICE, 900n), rc(BOB, 100n)], unsure: true, credit: 'checked' }] };
        const b = boardAll([{ gifts: [plain(ALICE, 1_000n), half] }, C], new Set());
        expect(b.fair).toBe(1);
        expect([...b.ranked, ...b.aside].filter(r => r.script === ALICE).map(r => [r.group ?? 'ranked', r.gifts, r.many])).toEqual([
            ['ranked', 2, true],
            ['unsure', 1, true],
        ]);
        // BOB's part of the same take counts for no gift: not bold.
        expect(b.aside.find(r => r.script === BOB)!.many).toBe(false);
    });

    it('one transaction that took gifts of two batches is counted once, whether its credit was followed or not', () => {
        const x: AllBatch = { most: 1, gifts: [together(7, GIVER, 1_000n, 600, 'unknown', 4_000n), together(7, GIVER, 1_000n, 600, 'unknown', 4_000n)] };
        const y: AllBatch = { most: 1, gifts: [together(7, GIVER, 1_000n, 600, 'unknown', 4_000n), together(7, GIVER, 1_000n, 600, 'unknown', 4_000n)] };
        expect(boardAll([x, y], new Set()).aside.map(r => [r.group, r.gifts, r.batches, r.sats])).toEqual([['pooled', 4, 2, 4_000n]]);
        const followed = (b: AllBatch): AllBatch => ({ ...b, gifts: b.gifts.map(() => together(7, GIVER, 1_000n, 600)) });
        expect(boardAll([followed(x), followed(y)], new Set()).aside.map(r => [r.group, r.gifts, r.batches, r.sats])).toEqual([['pooled', 4, 2, 4_000n]]);
    });

    it('"take each" to a wallet that never paid, and a one-gift leftover of a take-all, still rank', () => {
        const each: AllBatch = { most: 1, gifts: [plain(GIVER, 1_000n), plain(GIVER, 1_000n), plain(GIVER, 1_000n)] };
        // A take-all that found one gift left: its transaction spent that gift's coins alone.
        const alone: GiftTakes = { kind: 'taken', takes: [{ txid: id(8), time: 900, to: [rc(GIVER, 1_000n)], unsure: false, credit: 'checked' }] };
        const leftover: AllBatch = { most: 1, gifts: [alone, plain(BOB, 1_000n)] };
        const b = boardAll([each, leftover], new Set());
        expect(b.ranked.map(r => [r.script, r.gifts, r.batches, r.many])).toEqual([[GIVER, 4, 2, true], [BOB, 1, 1, false]]);
        expect(b.aside).toEqual([]);
    });

    it('groups come in their order, each in the order taken; a credit that could not be followed is never ranked', () => {
        const odd: AllBatch = {
            gifts: [
                { kind: 'taken', takes: [{ txid: id(20), time: 50, to: [rc(BOB, 100n), rc(CAROL, 100n)], unsure: true, credit: 'checked' }] },
                { kind: 'taken', takes: [{ txid: id(21), time: 40, to: [rc(ALICE, 700n)], unsure: false, credit: 'unknown' }] },
                plain(PAYER, 300n, 30),
            ],
        };
        const b = boardAll([odd, A], fundersOf([new Set([PAYER])]));
        expect(b.aside.map(r => [r.group, r.script])).toEqual([
            ['unsure', BOB],
            ['unsure', CAROL],
            ['funder', PAYER],
            ['unverified', ALICE],
            ['pooled', GIVER],
        ]);
    });

    it('nothing read: no row, every gift counted as what it is', () => {
        const b = boardAll([{ gifts: [unread, unread] }, { most: 1, gifts: [waiting] }], new Set());
        expect([b.ranked, b.aside, b.taken, b.waiting, b.unread, b.wallets, b.fair]).toEqual([[], [], 0, 1, 2, 0, 0]);
    });
});
