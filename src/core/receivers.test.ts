import { describe, expect, it } from 'vitest';
import { board, byAmount, byTaken, giftOfState, takesOf } from './receivers';
import type { GiftTakes, Receipt, Take } from './receivers';
import { sharesOf, takenByOf } from './takes';
import { PAST_MAX } from './limits';
import type { CoinToken, PackageState, TxDetail } from './types';

/*
 * Fixtures for "who received each gift". Scripts are made up: P2PKH `76a914<20 bytes>88ac`, P2SH `a914<20 bytes>87`.
 * A take names the coins it spends (`coin(tx, n)`), as chronik does: the board follows the gift's money coin by coin.
 */
const pkh = (b: string): string => `76a914${b.repeat(20)}88ac`;
const p2sh = (b: string): string => `a914${b.repeat(20)}87`;
const id = (n: number): string => n.toString(16).padStart(64, '0');

const GIFT = pkh('a0');
/** A timed gift: its lock place, and the plain address of the same key (the safety net). */
const LOCK = p2sh('a1');
const NET = pkh('a1');
const PAYER = pkh('11');
const PAYER2 = pkh('12');
const ALICE = pkh('c1');
const BOB = pkh('c2');
const SHOP = p2sh('c3');
const TOKEN = 'ab'.repeat(32);
const tok = (atoms: bigint, baton = false): CoinToken => ({ tokenId: TOKEN, kind: 'alp', atoms, baton });
const own = new Set([GIFT]);

interface In {
    readonly script: string;
    readonly prevOut: { readonly txid: string; readonly outIdx: number } | null;
}
/** Output `n` of `t`, as an input spends it. */
const coin = (t: TxDetail, n: number): In => ({ script: t.outputs[n]!.script, prevOut: { txid: t.txid!, outIdx: n } });
/** A coin of `script` made by a transaction that is not in the page. */
const elsewhere = (script: string, n = 0): In => ({ script, prevOut: { txid: id(90_000 + n), outIdx: 0 } });
const tx = (n: number, time: number | undefined, ins: readonly In[], outputs: TxDetail['outputs']): TxDetail => ({
    txid: id(n),
    ...(time === undefined ? {} : { time }),
    inputs: ins.map(i => i.script),
    prevOuts: ins.map(i => i.prevOut),
    outputs,
});
/** The funding: the giver's wallet pays the gift (output 0) and its change back (output 1). */
const funding = (n: number, time: number, to = GIFT, sats = 10_000n, from: readonly string[] = [PAYER]): TxDetail =>
    tx(n, time, from.map((s, i) => elsewhere(s, n * 10 + i)), [{ sats, script: to }, { sats: 55_555n, script: from[0]! }]);
/** The giver's token payment, its own transaction from the paying wallet: the token coin is output 1. */
const fundTok = (n: number, time: number, atoms: bigint): TxDetail => tx(n, time, [elsewhere(PAYER, n)], [{ sats: 0n, script: '6a50' }, { sats: 546n, script: GIFT, token: tok(atoms) }]);
/** A destination credited with all it was paid. */
const rc = (script: string, sats: bigint, tokens: { tokenId: string; atoms: bigint }[] = [], payer = false): Receipt => ({ script, sats, tokens, raw: { sats, tokens }, payer });
/** `past` gives the newest first. */
const newestFirst = (...txs: TxDetail[]): TxDetail[] => [...txs].reverse();

describe('takesOf: who took a gift', () => {
    it('a page take: one coin in, one output out', () => {
        const f = funding(1, 100);
        const takes = takesOf(newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 9_800n, script: ALICE }])), own);
        expect(takes).toEqual([{ txid: id(2), time: 200, to: [rc(ALICE, 9_800n)], unsure: false, credit: 'checked' }]);
    });

    it('a take of several coins sums them to the one script', () => {
        const f1 = funding(1, 100);
        const f2 = funding(2, 150, GIFT, 20_000n);
        const takes = takesOf(newestFirst(f1, f2, tx(3, 300, [coin(f1, 0), coin(f2, 0)], [{ sats: 29_000n, script: ALICE }])), own);
        expect(takes.length).toBe(1);
        expect(takes[0]!.to).toEqual([rc(ALICE, 29_000n)]);
        expect(takes[0]!.unsure).toBe(false);
    });

    it('two rounds to two scripts: each round counted to its own destination', () => {
        const f1 = funding(1, 100, GIFT, 5_200n);
        const f2 = funding(2, 110, GIFT, 4_200n);
        const takes = takesOf(newestFirst(f1, f2, tx(3, 200, [coin(f1, 0)], [{ sats: 5_000n, script: ALICE }]), tx(4, 300, [coin(f2, 0)], [{ sats: 4_000n, script: BOB }])), own);
        expect(takes.map(t => [t.to[0]!.script, t.to[0]!.sats, t.unsure])).toEqual([
            [ALICE, 5_000n, false],
            [BOB, 4_000n, false],
        ]);
    });

    it('XEC first, the token in a later round', () => {
        const f1 = funding(1, 100);
        const f2 = funding(2, 105, GIFT, 1_200n);
        const ft = fundTok(3, 110, 500n);
        const xecRound = tx(4, 200, [coin(f1, 0)], [{ sats: 9_800n, script: ALICE }]);
        const tokenRound = tx(5, 300, [coin(ft, 1), coin(f2, 0)], [{ sats: 0n, script: '6a50' }, { sats: 546n, script: ALICE, token: tok(500n) }, { sats: 1_000n, script: ALICE }]);
        const takes = takesOf(newestFirst(f1, f2, ft, xecRound, tokenRound), own);
        expect(takes.map(t => t.to)).toEqual([[rc(ALICE, 9_800n)], [rc(ALICE, 1_546n, [{ tokenId: TOKEN, atoms: 500n }])]]);
    });

    it('a fused token take (no XEC output: the little XEC rides on the token coin) is a normal take', () => {
        const f = funding(1, 100, GIFT, 600n);
        const ft = fundTok(2, 110, 12_550n);
        const [t] = takesOf(newestFirst(f, ft, tx(3, 200, [coin(ft, 1), coin(f, 0)], [{ sats: 0n, script: '6a50' }, { sats: 700n, script: BOB, token: tok(12_550n) }])), own);
        expect(t).toEqual({ txid: id(3), time: 200, to: [rc(BOB, 700n, [{ tokenId: TOKEN, atoms: 12_550n }])], unsure: false, credit: 'checked' });
    });

    it('a token take: the SEND, two token outputs and the XEC output, all to one script', () => {
        const f = funding(1, 100);
        const ft = fundTok(2, 110, 10n);
        const take = tx(3, 200, [coin(ft, 1), coin(f, 0)], [
            { sats: 0n, script: '6a50' },
            { sats: 546n, script: BOB, token: tok(7n) },
            { sats: 546n, script: BOB, token: tok(3n) },
            { sats: 8_000n, script: BOB },
        ]);
        const [t] = takesOf(newestFirst(f, ft, take), own);
        expect(t!.to).toEqual([rc(BOB, 9_092n, [{ tokenId: TOKEN, atoms: 10n }])]);
        expect(t!.unsure).toBe(false);
    });

    it('an old take with the `EGIF 0x01` marker is a normal take (the marker is an OP_RETURN)', () => {
        const marker = '6a04' + '45474946' + '020001';
        const f = funding(1, 100);
        const [t] = takesOf(newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 0n, script: marker }, { sats: 9_700n, script: ALICE }])), own);
        expect(t!.to).toEqual([rc(ALICE, 9_700n)]);
        expect(t!.unsure).toBe(false);
    });

    it('a timed gift taken from its lock place, or from its plain safety-net address, is the same gift', () => {
        const both = new Set([LOCK, NET]);
        const fl = funding(1, 100, LOCK);
        const viaLock = takesOf(newestFirst(fl, tx(2, 200, [coin(fl, 0)], [{ sats: 9_600n, script: ALICE }])), both);
        expect(viaLock.map(t => [t.to[0]!.script, t.credit])).toEqual([[ALICE, 'checked']]);
        // Funded at the plain address by mistake, taken from there: the two histories read together, the same
        // funding in both counted once.
        const fund = funding(3, 100, NET);
        const take = tx(4, 300, [coin(fund, 0)], [{ sats: 9_800n, script: BOB }]);
        const takes = takesOf([...newestFirst(fund, take), fund], both, true);
        expect(takes.map(t => [t.txid, t.to[0]!.script, t.to[0]!.sats])).toEqual([[id(4), BOB, 9_800n]]);
        // Change back to either own script is no one's share.
        const f5 = funding(5, 100, LOCK);
        const change = takesOf(newestFirst(f5, tx(6, 200, [coin(f5, 0)], [{ sats: 4_000n, script: ALICE }, { sats: 5_000n, script: NET }])), both);
        expect(change[0]!.to).toEqual([rc(ALICE, 4_000n)]);
        expect(change[0]!.unsure).toBe(false);
    });

    it('dust sent to the gift after the take spends nothing: no take', () => {
        const f = funding(1, 100);
        const dust = tx(3, 300, [elsewhere(pkh('99'))], [{ sats: 546n, script: GIFT, token: tok(1_000_000n) }]);
        const takes = takesOf(newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 9_800n, script: ALICE }]), dust), own);
        expect(takes.length).toBe(1);
        expect(takes[0]!.to[0]!.script).toBe(ALICE);
    });

    it('a P2SH receiver is a receiver like any other', () => {
        const f = funding(1, 100);
        const [t] = takesOf(newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 9_800n, script: SHOP }])), own);
        expect(t!.to).toEqual([rc(SHOP, 9_800n)]);
        expect(t!.unsure).toBe(false);
    });

    it('back to the wallet that paid: flagged, whichever of its input scripts it is', () => {
        const f = funding(1, 100, GIFT, 10_000n, [PAYER, PAYER2]);
        const [t] = takesOf(newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 9_800n, script: PAYER2 }])), own);
        expect(t!.to[0]!.payer).toBe(true);
        expect(t!.unsure).toBe(false);
        // The funding is the oldest XEC payment: a later top-up from another wallet does not make that wallet the payer.
        const f1 = funding(1, 100);
        const topUp = funding(3, 150, GIFT, 1_000n, [BOB]);
        const [u] = takesOf(newestFirst(f1, topUp, tx(4, 200, [coin(f1, 0), coin(topUp, 0)], [{ sats: 10_800n, script: BOB }])), own);
        expect(u!.to[0]!.payer).toBe(false);
        // ... and the top-up from that other wallet is not credited.
        expect(u!.to[0]!.sats).toBe(10_000n);
    });

    it('the funding past the page: the payer is not known, nothing is flagged, and the take never ranks', () => {
        // A full page whose oldest is a dust payment from the payer's wallet: the real funding is further back.
        const filler = Array.from({ length: PAST_MAX - 1 }, (_, i) => tx(10 + i, 50 + i, [elsewhere(PAYER, i)], [{ sats: 546n, script: GIFT }]));
        const take = tx(2, 1_000, [coin(filler[0]!, 0)], [{ sats: 500n, script: PAYER }]);
        const history = newestFirst(...filler, take);
        expect(history.length).toBe(PAST_MAX);
        const [t] = takesOf(history, own);
        expect(t!.to[0]!.payer).toBe(false);
        expect(t!.credit).toBe('unknown');
        expect(board([{ kind: 'taken', takes: [t!] }]).ranked).toEqual([]);
        // The same with the whole history said to be there: flagged, and followed.
        const [w] = takesOf(history, own, true);
        expect([w!.to[0]!.payer, w!.credit]).toEqual([true, 'checked']);
        // No funding in the history at all: nothing to flag, nothing followed.
        expect(takesOf([take], own)[0]).toMatchObject({ credit: 'unknown', to: [{ payer: false }] });
    });

    it('spam that pushes the funding off the page cannot rank a pay-in: unknown credit goes apart', () => {
        // Someone paid in 1,000,000 of their own, took it, then sent more than a page of dust.
        const payIn = tx(2, 150, [elsewhere(BOB)], [{ sats: 1_000_000n, script: GIFT }]);
        const take = tx(3, 200, [coin(payIn, 0)], [{ sats: 999_000n, script: BOB }]);
        const dust = Array.from({ length: PAST_MAX - 2 }, (_, i) => tx(100 + i, 300 + i, [elsewhere(pkh('99'), i)], [{ sats: 546n, script: GIFT }]));
        const history = newestFirst(payIn, take, ...dust);
        const b = board([{ kind: 'taken', takes: takesOf(history, own) }]);
        expect(b.ranked).toEqual([]);
        expect(b.aside.map(r => [r.script, r.flag, r.sats])).toEqual([[BOB, 'unverified', 999_000n]]);
    });

    it('a hand sweep paying two scripts is unsure', () => {
        const f = funding(1, 100);
        const [t] = takesOf(newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 6_000n, script: SHOP }, { sats: 3_800n, script: ALICE }])), own);
        expect(t!.unsure).toBe(true);
        expect(t!.to.map(r => r.script)).toEqual([SHOP, ALICE]);
        // So is a take to a script the node did not name.
        expect(takesOf(newestFirst(f, tx(3, 200, [coin(f, 0)], [{ sats: 9_000n, script: '' }])), own)[0]!.unsure).toBe(true);
    });

    it('a take that also spends coins that are not the gift\'s is unsure: what it paid may not have come from the gift', () => {
        // Someone with the link spends the gift's coin with a large coin of their own, all to one script.
        const f = funding(1, 100);
        const [t] = takesOf(newestFirst(f, tx(2, 200, [coin(f, 0), elsewhere(BOB)], [{ sats: 1_000_000n, script: BOB }])), own);
        // Credited with the gift's 10,000 at most; the raw figure stays beside it.
        expect(t!.to).toEqual([{ ...rc(BOB, 10_000n), raw: { sats: 1_000_000n, tokens: [] } }]);
        expect(t!.unsure).toBe(true);
        expect(board([{ kind: 'taken', takes: [t!] }]).ranked).toEqual([]);
        // An input the node did not name counts as not the gift's.
        expect(takesOf(newestFirst(f, tx(3, 200, [coin(f, 0), { script: '', prevOut: null }], [{ sats: 9_000n, script: ALICE }])), own)[0]!.unsure).toBe(true);
    });

    it('a pay-in, then a take of it all: only what the paying wallet put in is credited, XEC and token alike', () => {
        const f = funding(1, 100);
        const ft = fundTok(2, 110, 100n);
        const payIn = tx(3, 150, [elsewhere(BOB)], [{ sats: 100_000n, script: GIFT }, { sats: 546n, script: GIFT, token: tok(900n) }]);
        const take = tx(4, 200, [coin(f, 0), coin(ft, 1), coin(payIn, 0), coin(payIn, 1)], [{ sats: 0n, script: '6a50' }, { sats: 546n, script: BOB, token: tok(1_000n) }, { sats: 110_000n, script: BOB }]);
        const [t] = takesOf(newestFirst(f, ft, payIn, take), own);
        expect(t!.unsure).toBe(false);
        expect(t!.credit).toBe('checked');
        expect(t!.to).toEqual([{ ...rc(BOB, 10_546n, [{ tokenId: TOKEN, atoms: 100n }]), raw: { sats: 110_546n, tokens: [{ tokenId: TOKEN, atoms: 1_000n }] } }]);
        expect(board([{ kind: 'taken', takes: [t!] }]).ranked[0]).toMatchObject({ sats: 10_546n, tokens: [{ tokenId: TOKEN, atoms: 100n }] });
    });

    it('the cycling attack: paying in and spending back only one\'s own coin is credited nothing, and the gift stays whole', () => {
        // The gift holds 1,000 not yet taken. Someone pays in 1,000 of their own and spends only that coin back.
        const f = funding(1, 100, GIFT, 1_000n);
        const payIn = tx(2, 150, [elsewhere(BOB)], [{ sats: 1_000n, script: GIFT }]);
        const cycle = tx(3, 160, [coin(payIn, 0)], [{ sats: 800n, script: BOB }]);
        const honest = tx(4, 200, [coin(f, 0)], [{ sats: 800n, script: ALICE }]);
        const takes = takesOf(newestFirst(f, payIn, cycle, honest), own);
        expect(takes.map(t => [t.to[0]!.script, t.to[0]!.sats, t.credit])).toEqual([
            [BOB, 0n, 'checked'],
            [ALICE, 800n, 'checked'],
        ]);
        // On the board the cycle makes no row and counts no gift, however many gifts it was run on.
        const b = board(Array.from({ length: 45 }, () => ({ kind: 'taken' as const, takes })));
        expect(b.ranked.map(r => [r.script, r.gifts, r.sats])).toEqual([[ALICE, 45, 36_000n]]);
        expect(b.aside).toEqual([]);
    });

    it('an honest partial take with change back: the change carries the rest of the credit to the next take', () => {
        const f = funding(1, 100);
        const t1 = tx(2, 200, [coin(f, 0)], [{ sats: 3_000n, script: ALICE }, { sats: 6_800n, script: GIFT }]);
        const t2 = tx(3, 300, [coin(t1, 1)], [{ sats: 6_600n, script: BOB }]);
        const takes = takesOf(newestFirst(f, t1, t2), own);
        expect(takes.map(t => [t.to[0]!.script, t.to[0]!.sats, t.credit])).toEqual([
            [ALICE, 3_000n, 'checked'],
            [BOB, 6_600n, 'checked'],
        ]);
        // A change coin whose making is past the page: unknown, apart.
        const [u] = takesOf([tx(3, 300, [elsewhere(GIFT)], [{ sats: 6_600n, script: BOB }]), f], own);
        expect(u!.credit).toBe('unknown');
    });

    it('a top-up from the paying wallet is credited; a stranger\'s coin is not, and leaves no row', () => {
        const f = funding(1, 100);
        const topUp = funding(2, 150, GIFT, 5_000n);
        const stranger = tx(3, 160, [elsewhere(pkh('99'))], [{ sats: 50_000n, script: GIFT }]);
        const r1 = tx(4, 200, [coin(f, 0), coin(topUp, 0)], [{ sats: 14_000n, script: ALICE }]);
        const r2 = tx(5, 300, [coin(stranger, 0)], [{ sats: 49_800n, script: BOB }]);
        const takes = takesOf(newestFirst(f, topUp, stranger, r1, r2), own);
        expect(takes.map(t => [t.to[0]!.sats, t.to[0]!.raw.sats, t.unsure])).toEqual([
            [14_000n, 14_000n, false],
            [0n, 49_800n, false],
        ]);
        expect(board([{ kind: 'taken', takes }]).ranked.map(r => r.script)).toEqual([ALICE]);
    });

    it('a funding and its take in one block with one stamp, the take\'s txid sorting first: the take comes after its funding', () => {
        const f = { ...tx(9, 100, [elsewhere(PAYER)], [{ sats: 10_000n, script: GIFT }, { sats: 55_555n, script: PAYER }]), height: 10 };
        const t = { ...tx(2, 100, [coin(f, 0)], [{ sats: 9_800n, script: ALICE }]), height: 10 };
        expect(t.txid! < f.txid!).toBe(true);
        // Given either way round, and with no time at all.
        for (const history of [[t, f], [f, t]]) expect(takesOf(history, own).map(x => [x.to[0]!.sats, x.credit, x.to[0]!.payer])).toEqual([[9_800n, 'checked', false]]);
        const bare = (d: TxDetail): TxDetail => ({ txid: d.txid!, inputs: d.inputs, prevOuts: d.prevOuts!, outputs: d.outputs });
        expect(takesOf([bare(f), bare(t)], own).map(x => x.to[0]!.sats)).toEqual([9_800n]);
        expect(board([{ kind: 'taken', takes: takesOf([t, f], own) }]).ranked.map(r => [r.script, r.sats])).toEqual([[ALICE, 9_800n]]);
    });

    it('a refill: paying one\'s own coin in, spending both and leaving change at the gift credits the change, not the refiller', () => {
        const f = funding(1, 100, GIFT, 1_000n);
        const refill = tx(2, 150, [elsewhere(BOB)], [{ sats: 1_000n, script: GIFT }]);
        const swap = tx(3, 160, [coin(f, 0), coin(refill, 0)], [{ sats: 1_000n, script: BOB }, { sats: 990n, script: GIFT }]);
        const honest = tx(4, 200, [coin(swap, 1)], [{ sats: 900n, script: ALICE }]);
        const takes = takesOf(newestFirst(f, refill, swap, honest), own);
        expect(takes.map(t => [t.to[0]!.script, t.to[0]!.sats])).toEqual([
            [BOB, 10n],
            [ALICE, 900n],
        ]);
    });

    it('own must be the gift\'s lowercase hex scripts', () => {
        expect(() => takesOf([], new Set())).toThrow();
        expect(() => takesOf([], new Set([GIFT.toUpperCase()]))).toThrow();
    });

    it('a stranger\'s dust before the take neither makes it unsure nor adds to it', () => {
        const f = funding(1, 100);
        const dust = tx(2, 150, [elsewhere(pkh('99'))], [{ sats: 546n, script: GIFT }]);
        const [t] = takesOf(newestFirst(f, dust, tx(3, 200, [coin(f, 0), coin(dust, 0)], [{ sats: 10_200n, script: ALICE }])), own);
        expect(t!.unsure).toBe(false);
        expect(t!.to[0]!.sats).toBe(10_000n);
    });

    it('an unsure take\'s credit is shared in proportion', () => {
        const f = funding(1, 100);
        const payIn = tx(2, 150, [elsewhere(BOB)], [{ sats: 90_000n, script: GIFT }]);
        const [t] = takesOf(newestFirst(f, payIn, tx(3, 200, [coin(f, 0), coin(payIn, 0)], [{ sats: 75_000n, script: SHOP }, { sats: 25_000n, script: ALICE }])), own);
        expect(t!.to.map(r => r.sats)).toEqual([7_500n, 2_500n]);
    });

    it('oldest first by block height, unconfirmed last, then time, then as given: block stamps need not rise', () => {
        const f = { ...funding(1, 80), height: 9 };
        const at = (n: number, height: number | undefined, time: number | undefined, to: string): TxDetail => ({ ...tx(n, time, [coin(f, 0)], [{ sats: 1_000n, script: to }]), ...(height === undefined ? {} : { height }) });
        // Block 11 is stamped earlier than block 10; the unconfirmed one was first seen before both.
        const history = [at(4, undefined, 50, pkh('d4')), at(3, 11, 90, pkh('d3')), at(2, 10, 100, pkh('d2')), f];
        expect(takesOf(history, own).map(t => t.to[0]!.script)).toEqual([pkh('d2'), pkh('d3'), pkh('d4')]);
        // Same block, same stamp: the given order (newest first) reversed.
        const same = [at(6, 10, 100, pkh('e2')), at(5, 10, 100, pkh('e1'))];
        expect(takesOf(same, own).map(t => t.to[0]!.script)).toEqual([pkh('e1'), pkh('e2')]);
    });

    it('a transaction that only pays the gift itself, or spends nothing of it, is no take', () => {
        const f = funding(1, 100);
        expect(takesOf(newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 9_000n, script: GIFT }])), own)).toEqual([]);
        expect(takesOf([f], own)).toEqual([]);
        // An input whose script the node did not say is not the gift's.
        expect(takesOf([tx(3, 200, [{ script: '', prevOut: null }], [{ sats: 9_000n, script: ALICE }])], own)).toEqual([]);
    });

    it('mint batons are never counted as atoms', () => {
        const s = sharesOf(tx(2, 200, [elsewhere(GIFT)], [{ sats: 546n, script: ALICE, token: tok(0n, true) }, { sats: 546n, script: ALICE, token: tok(5n) }]), own);
        expect(s).toEqual([{ script: ALICE, sats: 1_092n, tokens: [{ tokenId: TOKEN, atoms: 5n }] }]);
    });
});

describe('takenByOf: one transaction, plainly one script', () => {
    it('says the script, the sats and the token; nothing for several scripts, no spend, two tokens or a baton', () => {
        const g = [elsewhere(GIFT)];
        expect(takenByOf(tx(2, 200, g, [{ sats: 0n, script: '6a50' }, { sats: 700n, script: BOB, token: tok(9n) }]), own)).toEqual({ script: BOB, sats: 700n, token: { tokenId: TOKEN, atoms: 9n }, from: id(90_000) });
        expect(takenByOf(tx(2, 200, g, [{ sats: 9_000n, script: ALICE }]), own)).toEqual({ script: ALICE, sats: 9_000n, from: id(90_000) });
        expect(takenByOf(tx(2, 200, g, [{ sats: 6_000n, script: SHOP }, { sats: 3_000n, script: ALICE }]), own)).toBeUndefined();
        expect(takenByOf(funding(1, 100), own)).toBeUndefined();
        const other: CoinToken = { tokenId: 'cd'.repeat(32), kind: 'slp', atoms: 1n, baton: false };
        expect(takenByOf(tx(2, 200, g, [{ sats: 546n, script: ALICE, token: tok(1n) }, { sats: 546n, script: ALICE, token: other }]), own)).toBeUndefined();
        expect(takenByOf(tx(2, 200, g, [{ sats: 546n, script: ALICE, token: tok(0n, true) }]), own)).toBeUndefined();
        expect(takenByOf(tx(2, 200, g, [{ sats: 9_000n, script: '' }]), own)).toBeUndefined();
        // An input that is not the gift's.
        expect(takenByOf(tx(2, 200, [elsewhere(GIFT), elsewhere(BOB)], [{ sats: 1_000_000n, script: BOB }]), own)).toBeUndefined();
    });
});

describe('giftOfState', () => {
    const taken: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true, takenAt: 500 };
    const by = { ...taken, takenBy: { script: ALICE, sats: 9_000n, token: { tokenId: TOKEN, atoms: 3n } } };
    it('waiting, unread, taken with its one take from `takenBy`, or null (read `past`)', () => {
        expect(giftOfState(null, false)).toEqual({ kind: 'unread' });
        expect(giftOfState({ kind: 'funded', coins: [], xecSats: 1n, hasToken: false, allFinal: true }, false)).toEqual({ kind: 'waiting' });
        expect(giftOfState({ kind: 'empty', coins: [], xecSats: 0n, hasToken: false, allFinal: true }, false)).toEqual({ kind: 'waiting' });
        expect(giftOfState(taken, false)).toBeNull();
        expect(giftOfState(by, false)).toEqual({
            kind: 'taken',
            takes: [{ time: 500, to: [rc(ALICE, 9_000n, [{ tokenId: TOKEN, atoms: 3n }])], unsure: false, credit: 'checked' }],
        });
    });
    it('a timed gift is never said from one place: taken or empty there, null (both histories); still there, waiting', () => {
        expect(giftOfState(by, true)).toBeNull();
        expect(giftOfState({ kind: 'empty', coins: [], xecSats: 0n, hasToken: false, allFinal: true }, true)).toBeNull();
        expect(giftOfState({ kind: 'funded', coins: [], xecSats: 1n, hasToken: false, allFinal: true }, true)).toEqual({ kind: 'waiting' });
        expect(giftOfState(null, true)).toEqual({ kind: 'unread' });
    });
});

describe('board', () => {
    const take = (script: string, sats: bigint, time?: number, more: Partial<Take> = {}): Take => ({ ...(time === undefined ? {} : { time }), to: [rc(script, sats)], unsure: false, credit: 'checked', ...more });
    const gift = (...takes: Take[]): GiftTakes => ({ kind: 'taken', takes });

    it('groups by full script, counts gifts, sums XEC and tokens per token id, and counts the kinds', () => {
        const b = board([
            gift(take(ALICE, 1_000n, 10)),
            gift(take(ALICE, 2_000n, 30)),
            // One gift in two rounds to Alice: one gift, both amounts.
            gift(take(ALICE, 500n, 40), { time: 50, to: [rc(ALICE, 546n, [{ tokenId: TOKEN, atoms: 7n }])], unsure: false, credit: 'checked' }),
            gift(take(BOB, 9_000n, 20)),
            // The same 20 bytes as a P2SH script is another receiver.
            gift(take(p2sh('c1'), 100n, 5)),
            { kind: 'waiting' },
            { kind: 'waiting' },
            { kind: 'unread' },
        ]);
        expect(b.taken).toBe(5);
        expect(b.waiting).toBe(2);
        expect(b.unread).toBe(1);
        expect(b.ranked.map(r => [r.script, r.gifts, r.sats, r.first])).toEqual([
            [BOB, 1, 9_000n, 20],
            [ALICE, 3, 4_046n, 10],
            [p2sh('c1'), 1, 100n, 5],
        ]);
        expect(b.ranked[1]!.tokens).toEqual([{ tokenId: TOKEN, atoms: 7n }]);
        expect(b.aside).toEqual([]);
    });

    it('rows of unsure takes, of the paying wallet and of unknown credit are returned apart, never ranked', () => {
        const unsure: Take = { time: 30, to: [rc(SHOP, 6_000n), rc(ALICE, 3_000n)], unsure: true, credit: 'checked' };
        const back: Take = { time: 20, to: [rc(PAYER, 9_000n, [], true)], unsure: false, credit: 'checked' };
        const blind: Take = { time: 40, to: [rc(BOB, 7_000n)], unsure: false, credit: 'unknown' };
        const b = board([gift(take(ALICE, 1_000n, 10)), gift(unsure), gift(back), gift(blind)]);
        // Alice ranks for her normal take; her share of the unsure one stays apart.
        expect(b.ranked.map(r => [r.script, r.sats])).toEqual([[ALICE, 1_000n]]);
        expect(b.aside.map(r => [r.script, r.flag, r.sats])).toEqual([
            [PAYER, 'payer', 9_000n],
            [ALICE, 'unsure', 3_000n],
            [SHOP, 'unsure', 6_000n],
            [BOB, 'unverified', 7_000n],
        ]);
    });

    it('a destination credited nothing makes no row and counts no gift', () => {
        const nothing: Take = { time: 30, to: [{ ...rc(BOB, 0n), raw: { sats: 5_000n, tokens: [] } }], unsure: false, credit: 'checked' };
        const b = board([gift(nothing), gift(nothing), gift(take(ALICE, 1_000n, 10))]);
        expect(b.ranked.map(r => r.script)).toEqual([ALICE]);
        expect(b.aside).toEqual([]);
        expect(b.taken).toBe(3);
    });

    it('each taken gift counts once, for the row it credited most: refilling gifts a little short earns no count', () => {
        // On every gift: someone refills it with their own coin, spends both, keeps 1,000 and leaves 999 behind; the
        // receiver takes the 999 later.
        const gifts = Array.from({ length: 5 }, (_, i) => {
            const f = funding(10 * i + 1, 100, GIFT, 1_000n);
            const refill = tx(10 * i + 2, 150, [elsewhere(BOB, i)], [{ sats: 1_000n, script: GIFT }]);
            const swap = tx(10 * i + 3, 160, [coin(f, 0), coin(refill, 0)], [{ sats: 1_000n, script: BOB }, { sats: 999n, script: GIFT }]);
            const honest = tx(10 * i + 4, 200, [coin(swap, 1)], [{ sats: 900n, script: ALICE }]);
            return { kind: 'taken' as const, takes: takesOf(newestFirst(f, refill, swap, honest), own) };
        });
        const b = board(gifts);
        expect(b.ranked.map(r => [r.script, r.gifts, r.sats])).toEqual([
            [ALICE, 5, 4_500n],
            [BOB, 0, 5n],
        ]);
        // A row with no gift sorts like any other, in both orders, with its own first time.
        expect([...b.ranked].sort(byTaken).map(r => [r.script, r.first])).toEqual([
            [BOB, 160],
            [ALICE, 200],
        ]);
    });

    it('a gift taken in two rounds by two people counts once, for the larger share; ties go to the first taken', () => {
        const b = board([gift(take(ALICE, 3_000n, 10), take(BOB, 6_000n, 20)), gift(take(SHOP, 500n, 30), take(pkh('c5'), 500n, 25))]);
        expect(b.ranked.map(r => [r.script, r.gifts])).toEqual([
            [BOB, 1],
            [ALICE, 0],
            [pkh('c5'), 1],
            [SHOP, 0],
        ]);
        expect(b.ranked.reduce((n, r) => n + r.gifts, 0) + b.aside.reduce((n, r) => n + r.gifts, 0)).toBe(b.taken);
        // Equal sats: more token atoms wins.
        const t = board([gift(take(ALICE, 1_000n, 10), { time: 20, to: [rc(BOB, 1_000n, [{ tokenId: TOKEN, atoms: 1n }])], unsure: false, credit: 'checked' })]);
        expect(t.ranked.map(r => [r.script, r.gifts])).toEqual([
            [ALICE, 0],
            [BOB, 1],
        ]);
    });

    it('orders: by amount then the earliest taker; in the order taken, unknown times last', () => {
        const b = board([gift(take(ALICE, 1_000n, 30)), gift(take(BOB, 1_000n, 20)), gift(take(SHOP, 5_000n)), gift(take(pkh('c4'), 1n, 5))]);
        expect(b.ranked.map(r => r.script)).toEqual([SHOP, BOB, ALICE, pkh('c4')]);
        expect([...b.ranked].sort(byTaken).map(r => r.script)).toEqual([pkh('c4'), BOB, ALICE, SHOP]);
        expect([...b.ranked].sort(byAmount)).toEqual(b.ranked);
    });

    it('from the takes of histories end to end: three to one wallet, a token take, an unsure take', () => {
        const f = funding(1, 100);
        const ft = fundTok(7, 110, 5n);
        const histories = [
            newestFirst(f, tx(2, 200, [coin(f, 0)], [{ sats: 9_800n, script: ALICE }])),
            newestFirst(f, tx(3, 210, [coin(f, 0)], [{ sats: 9_800n, script: ALICE }])),
            newestFirst(f, tx(4, 220, [coin(f, 0)], [{ sats: 9_800n, script: ALICE }])),
            newestFirst(f, ft, tx(5, 230, [coin(ft, 1), coin(f, 0)], [{ sats: 0n, script: '6a50' }, { sats: 546n, script: BOB, token: tok(5n) }, { sats: 9_000n, script: BOB }])),
            newestFirst(f, tx(6, 240, [coin(f, 0)], [{ sats: 5_000n, script: SHOP }, { sats: 4_800n, script: pkh('c5') }])),
        ];
        const b = board(histories.map(h => ({ kind: 'taken' as const, takes: takesOf(h, own) })));
        expect(b.ranked.map(r => [r.script, r.gifts, r.sats])).toEqual([
            [ALICE, 3, 29_400n],
            [BOB, 1, 9_546n],
        ]);
        expect(b.ranked[1]!.tokens).toEqual([{ tokenId: TOKEN, atoms: 5n }]);
        expect(b.aside.map(r => r.flag)).toEqual(['unsure', 'unsure']);
    });
});
