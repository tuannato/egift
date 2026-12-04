/**
 * What feeds the status bar, piece by piece: what the reads say (`giftBar`), the token's stage 1 (`barToken`, its
 * cache and its time limit), and how the bar is fitted after layout. The screens that use them are tested in
 * `statusBar.test.ts`; here each rule is held on its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOOR_SATS, newSecret } from '../core';
import type { Chain, Coin, PackageLink, PackageState, TokenMeta, TxDetail } from '../core';
import { plainGift } from '../core/testkit';
import { t } from '../i18n';
import { RETRY_MS, barFeed, giftBar } from './barFeed';
import { STAGE1_MS, barToken, cachedGiftTokens, forgetBarTokens } from './barToken';
import { statusBar } from './statusBar';
import { flush, resetPage } from './testkit';
import { TOKEN_ICON_HOST, setTokenIconSource } from './tokens';

beforeEach(() => {
    resetPage('en');
    forgetBarTokens();
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const GIVER = '76a914' + '11'.repeat(20) + '88ac';
const STRANGER = '76a914' + '99'.repeat(20) + '88ac';
const ID = 'a1'.repeat(32);
const G = 'a0'.repeat(32);
const G2 = 'a2'.repeat(32);
const S = 'b0'.repeat(32);
const S2 = 'b2'.repeat(32);
const xec = (txid: string, sats: bigint, height?: number): Coin => ({ txid, outIdx: 0, sats, token: false, final: true, ...(height !== undefined ? { height } : {}) });
const tok = (txid: string, atoms: bigint, kind: 'alp' | 'nft' = 'alp'): Coin => ({ txid, outIdx: 1, sats: 546n, token: true, tokenInfo: { tokenId: ID, kind, atoms, baton: false }, final: true });
const funded = (coins: Coin[]): PackageState => ({ kind: 'funded', coins, xecSats: coins.filter(c => !c.token).reduce((a, c) => a + c.sats, 0n), hasToken: coins.some(c => c.token), allFinal: true });
const taken: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
const from = (input: string): TxDetail => ({ inputs: [input], outputs: [] });

/** A chain that answers from a table; a transaction can be held back (`hold`) until the test lets it go. */
function fakeChain(txs: Record<string, TxDetail>, metas: Record<string, TokenMeta> = {}) {
    const calls = { detail: 0, meta: 0, spent: 0 };
    const held = new Map<string, () => void>();
    const hold = new Set<string>();
    const chain = {
        detail: async (id: string) => {
            calls.detail++;
            if (hold.has(id)) await new Promise<void>(res => held.set(id, res));
            return txs[id] ?? null;
        },
        everSpent: async () => {
            calls.spent++;
            return false;
        },
        tokenMeta: async (id: string) => {
            calls.meta++;
            return metas[id] ?? null;
        },
    } as unknown as Chain;
    const release = (id: string): void => {
        hold.delete(id);
        held.get(id)?.();
    };
    return { chain, calls, hold, release };
}

const shownLink = (o: Partial<PackageLink> = {}): PackageLink => ({ version: 1, secret: newSecret(), wrapper: 'lixi', riddle: 'Who?', showAmount: true, ...o });
const tray = (el: HTMLElement): HTMLElement => el.querySelector<HTMLElement>('.sbar-tray')!;
async function until(fn: () => boolean, ms = 3000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 5));
    }
}

describe('what the reads say', () => {
    it('one gift looked at alone is "still here", also of a link with several; the link\'s own count stays as it was', () => {
        const s = funded([xec(G, 5_000n)]);
        const many = shownLink({ many: true });
        expect(giftBar(many, [s], true)).toMatchObject({ g: 'there', amount: 5_000n });
        expect(giftBar(many, [s])).toMatchObject({ g: 'left', k: 1, n: 1 });
    });
    it('a read with places unknown and none of the read ones there says nothing; the feed then steps aside instead of keeping old words', () => {
        const link = shownLink({ many: true });
        expect(giftBar(link, [null, taken])).toBeNull();
        const feed = barFeed(fakeChain({}).chain, link);
        feed.reading(true);
        feed.give([plainGift(newSecret()).place, plainGift(newSecret()).place], [funded([xec(G, 5_000n)]), funded([xec(G2, 6_000n)])]);
        expect(feed.bar.el.querySelector('.sbar-words')!.textContent).toBe(t('pkg.many.left.short', { k: 2, n: 2 }));
        // Nothing read at all: what was known stays.
        feed.give([plainGift(newSecret()).place, plainGift(newSecret()).place], [null, null]);
        expect(feed.bar.el.hidden).toBe(false);
        // Something read, nothing certain: no stale "2/2 left · holding …".
        feed.give([plainGift(newSecret()).place, plainGift(newSecret()).place], [null, taken]);
        expect(feed.bar.el.hidden).toBe(true);
        expect(feed.current()).toBeNull();
        // And while it was still saying "checking": not left on "checking" for good.
        const again = barFeed(fakeChain({}).chain, link);
        again.reading(true);
        again.give([plainGift(newSecret()).place, plainGift(newSecret()).place], [null, taken]);
        expect(again.bar.el.hidden).toBe(true);
        feed.destroy();
        again.destroy();
    });
    it('"checking" a link of several gifts shows how many places were read, for the eye only; anything else ignores it', () => {
        const link = shownLink({ many: true });
        const feed = barFeed(fakeChain({}).chain, link);
        const words = (): string => feed.bar.el.querySelector('.sbar-words')!.textContent ?? '';
        const said = (): string => feed.bar.el.querySelector('.sbar-say')?.textContent ?? '';
        feed.reading(true);
        const spoken = said();
        expect(words()).toBe(t('pkg.check.reading.many'));
        feed.progress(40, 100);
        expect(words()).toBe(t('pkg.check.reading.many.n', { k: 40, n: 100 }));
        expect(said()).toBe(spoken);
        const glyph = feed.bar.el.querySelector('.sbar-l1')!.firstElementChild;
        feed.progress(41, 100);
        expect(words()).toBe(t('pkg.check.reading.many.n', { k: 41, n: 100 }));
        // The waiting glyph is the same node (its pulse is not restarted), and the count never goes back.
        expect(feed.bar.el.querySelector('.sbar-l1')!.firstElementChild).toBe(glyph);
        feed.progress(3, 100);
        expect(words()).toBe(t('pkg.check.reading.many.n', { k: 41, n: 100 }));
        // Once a gift is found, the count of reads is no more the bar's business.
        feed.give([plainGift(newSecret()).place, plainGift(newSecret()).place], [funded([xec(G, 5_000n)]), funded([xec(G2, 6_000n)])]);
        feed.progress(42, 100);
        expect(words()).toBe(t('pkg.many.left.short', { k: 2, n: 2 }));
        // A single gift's "checking" never counts.
        const one = barFeed(fakeChain({}).chain, shownLink());
        one.reading(false);
        one.progress(1, 1);
        expect(one.bar.el.querySelector('.sbar-words')!.textContent).toBe(t('pkg.check.reading'));
        feed.destroy();
        one.destroy();
    });
    it('a gift that is a token and the least XEC keeps a token row and no XEC figure', () => {
        const s = funded([xec(G, FLOOR_SATS), tok(G, 5n)]);
        expect(giftBar(shownLink(), [s])).toMatchObject({ g: 'there', line2: false, amount: null, tokenRoom: true });
        expect(giftBar(shownLink(), [funded([xec(G, 9_000n), tok(G, 5n)])])).toMatchObject({ line2: true, amount: 9_000n, tokenRoom: false });
        expect(giftBar(shownLink({ showAmount: undefined }), [s])).toMatchObject({ tokenRoom: false });
    });
});

describe('the token\'s stage 1', () => {
    it('the verdict follows every coin, not the token coins alone: a stranger\'s older XEC turns the giver\'s token into a stranger\'s', async () => {
        const place = plainGift(newSecret()).place;
        const { chain } = fakeChain({ [G]: from(GIVER), [G2]: from(GIVER), [S]: from(STRANGER) });
        const mine = [xec(G, 5_000n), tok(G, 10n)];
        expect((await cachedGiftTokens(chain, mine, place))[0]!.origin).toBe('giver');
        // The token coins are the same; a stranger's funding that reached a block first is now the oldest.
        const after = [...mine, xec(S, 3_000n, 1)];
        expect((await cachedGiftTokens(chain, after, place))[0]!.origin).toBe('other');
        // And the giver funding again after the stranger, unconfirmed: still not the giver's.
        expect((await cachedGiftTokens(chain, [...after, xec(G2, 1_000n)], place))[0]!.origin).toBe('other');
    });
    it('the same address and coins are asked once; a transaction is read once for all the places it funded', async () => {
        const a = plainGift(newSecret()).place;
        const b = plainGift(newSecret()).place;
        const { chain, calls } = fakeChain({ [G]: from(GIVER) });
        const coins = [xec(G, 5_000n), tok(G, 10n)];
        await cachedGiftTokens(chain, coins, a);
        await cachedGiftTokens(chain, coins, a);
        expect(calls.detail).toBe(1);
        await cachedGiftTokens(chain, [{ ...coins[0]!, outIdx: 2 }, { ...coins[1]!, outIdx: 3 }], b);
        expect(calls.detail).toBe(1);
    });
    it('the giver\'s token is summed over the giver\'s parts only; a stranger\'s of the same id is left out', async () => {
        const a = plainGift(newSecret()).place;
        const b = plainGift(newSecret()).place;
        const { chain } = fakeChain({ [G]: from(GIVER), [G2]: from(GIVER), [S2]: from(STRANGER) }, { [ID]: { name: 'Cafe', ticker: 'CAFE', decimals: 0 } });
        const parts = [
            { place: a, state: funded([xec(G, 5_000n), tok(G, 10n)]) },
            { place: b, state: funded([xec(G2, 5_000n), tok(S2, 5n)]) },
        ];
        const got = await barToken(chain, parts);
        expect(got).toMatchObject({ tokenId: ID, amount: '10', label: 'CAFE', nft: false });
    });
    it('an NFT is shown as one, in its own shape', async () => {
        const place = plainGift(newSecret()).place;
        const { chain } = fakeChain({ [G]: from(GIVER) }, { [ID]: { name: 'Kitty', ticker: 'KIT', decimals: 0 } });
        const got = await barToken(chain, [{ place, state: funded([xec(G, 5_000n), tok(G, 1n, 'nft')]) }]);
        expect(got).toMatchObject({ nft: true, amount: '' });
        const bar = statusBar();
        bar.set({ g: 'there', token: got });
        expect(bar.el.querySelector<HTMLElement>('.sbar-slot')!.dataset.kind).toBe('nft');
        bar.set({ g: 'there', token: { ...got!, nft: false } });
        expect(bar.el.querySelector<HTMLElement>('.sbar-slot')!.dataset.kind).toBe('token');
        bar.destroy();
    });
    it('four seconds at most: a chain that never answers gives no token, and the XEC is not held up', async () => {
        vi.useFakeTimers();
        const place = plainGift(newSecret()).place;
        const never = { detail: () => new Promise(() => {}), everSpent: async () => false, tokenMeta: async () => null } as unknown as Chain;
        let got: unknown = 'pending';
        void barToken(never, [{ place, state: funded([xec(G, 5_000n), tok(G, 10n)]) }]).then(x => (got = x));
        await vi.advanceTimersByTimeAsync(STAGE1_MS - 1);
        expect(got).toBe('pending');
        await vi.advanceTimersByTimeAsync(2);
        // Not "no token": not found out in time, which the feed asks again.
        expect(got).toBeUndefined();
    });
    it('a link funded in one transaction is proved once: the other gifts are summed from their coins, with no read', async () => {
        const { chain, calls } = fakeChain({ [G]: from(GIVER) }, { [ID]: { name: 'Cafe', ticker: 'CAFE', decimals: 0 } });
        const parts = Array.from({ length: 9 }, (_, i) => ({ place: plainGift(newSecret()).place, state: funded([{ ...xec(G, 5_000n), outIdx: 2 * i }, { ...tok(G, 10n), outIdx: 2 * i + 1 }]) }));
        const ok = new Map<string, Set<string>>();
        expect(await barToken(chain, parts, ok)).toMatchObject({ tokenId: ID, amount: '90' });
        expect(calls.spent).toBe(1);
        expect(calls.detail).toBe(1);
        expect([...ok.get(`${G}|${ID}`)!]).toEqual([G]);
        // Asked again (the count grew): what was proved stays, and nothing is read.
        expect(await barToken(chain, [...parts, { place: plainGift(newSecret()).place, state: funded([{ ...xec(G, 5_000n), outIdx: 40 }, { ...tok(G, 5n), outIdx: 41 }]) }], ok)).toMatchObject({ amount: '95' });
        expect(calls.spent).toBe(1);
    });
    it('a gift with a coin of the token from a transaction not proved goes through the whole check; a stranger\'s is still left out', async () => {
        const { chain, calls } = fakeChain({ [G]: from(GIVER), [G2]: from(GIVER), [S2]: from(STRANGER) }, { [ID]: { name: 'Cafe', ticker: 'CAFE', decimals: 0 } });
        const a = { place: plainGift(newSecret()).place, state: funded([xec(G, 5_000n, 1), tok(G, 10n)]) };
        // The giver's top-up of the token, in a transaction of its own: checked, and counted.
        const b = { place: plainGift(newSecret()).place, state: funded([{ ...xec(G, 5_000n, 1), outIdx: 2 }, { ...tok(G, 10n), outIdx: 3 }, { ...tok(G2, 7n), outIdx: 0 }]) };
        // A stranger's coin of the same id beside the giver's: the gift is checked, and the stranger's is not the giver's.
        const c = { place: plainGift(newSecret()).place, state: funded([{ ...xec(G, 5_000n, 1), outIdx: 4 }, { ...tok(S2, 3n), outIdx: 0 }]) };
        expect(await barToken(chain, [a, b, c])).toMatchObject({ amount: '27' });
        expect(calls.spent).toBe(3);
    });
    it('a stranger who funds one gift first, with their own token, does not make it the giver\'s at the giver\'s gifts', async () => {
        // Anyone with the link holds every key: X funds gift A first (its own XEC and token), and sends the same token
        // from X to gift B, which the giver funded.
        const X = 'c0'.repeat(32);
        const { chain } = fakeChain({ [X]: from(STRANGER), [G]: from(GIVER) }, { [ID]: { name: 'Cafe', ticker: 'CAFE', decimals: 0 } });
        const a = { place: plainGift(newSecret()).place, state: funded([xec(X, 5_000n, 1), tok(X, 10n)]) };
        const b = { place: plainGift(newSecret()).place, state: funded([xec(G, 5_000n, 1), { ...tok(X, 5n), outIdx: 2 }]) };
        // At A it passes (the origin rule's known limit); at B it is checked against B's own funding, and is not the giver's.
        expect(await barToken(chain, [a, b])).toMatchObject({ amount: '10' });
    });
    it('a gift whose XEC is not all from the funding proved is not summed by the shortcut: its own check decides', async () => {
        // X (a stranger's: their XEC and token T) funds gift A alone, and gift C first; the giver's F reaches C after.
        const X = 'c0'.repeat(32);
        const F = 'c2'.repeat(32);
        const { chain, calls } = fakeChain({ [X]: from(STRANGER), [F]: from(GIVER) }, { [ID]: { name: 'Cafe', ticker: 'CAFE', decimals: 0 } });
        const a = { place: plainGift(newSecret()).place, state: funded([xec(X, 5_000n, 1), tok(X, 10n)]) };
        const c = { place: plainGift(newSecret()).place, state: funded([{ ...xec(X, 5_000n, 1), outIdx: 2 }, { ...tok(X, 5n), outIdx: 3 }, xec(F, 9_000n, 2)]) };
        expect(await barToken(chain, [a, c])).toMatchObject({ amount: '10' });
        expect(calls.spent).toBe(2);
        // The giver's own gift, then a stranger's later XEC: proved at B, the same coins with the stranger's XEC beside
        // them are checked again, and are no longer the giver's.
        forgetBarTokens();
        const g = fakeChain({ [G]: from(GIVER), [S]: from(STRANGER) }, { [ID]: { name: 'Cafe', ticker: 'CAFE', decimals: 0 } });
        const b = { place: plainGift(newSecret()).place, state: funded([xec(G, 5_000n, 1), tok(G, 10n)]) };
        const d = { place: plainGift(newSecret()).place, state: funded([{ ...xec(G, 5_000n, 1), outIdx: 2 }, { ...tok(G, 5n), outIdx: 3 }, xec(S, 1_000n, 2)]) };
        expect(await barToken(g.chain, [b, d])).toMatchObject({ amount: '10' });
        expect(g.calls.spent).toBe(2);
    });
    it('a transaction with two tokens, one of them proved: the other still goes through the whole check', async () => {
        const ID2 = '0c'.repeat(32);
        const { chain, calls } = fakeChain({ [G]: from(GIVER) }, { [ID2]: { name: 'Tea', ticker: 'TEA', decimals: 0 } });
        const ok = new Map([[`${G}|${ID}`, new Set([G])]]);
        const other: Coin = { txid: G, outIdx: 2, sats: 546n, token: true, tokenInfo: { tokenId: ID2, kind: 'alp', atoms: 4n, baton: false }, final: true };
        const part = { place: plainGift(newSecret()).place, state: funded([xec(G, 5_000n), tok(G, 10n), other]) };
        // The unproved one is the first held (by id, at the same age): `giftTokens` decides, and names it.
        expect(await barToken(chain, [part], ok)).toMatchObject({ tokenId: ID2, amount: '4' });
        expect(calls.spent).toBe(1);
    });
    it('no read is begun once the answer is not wanted: past the time, or when `live` says so', async () => {
        vi.useFakeTimers();
        let spent = 0;
        const slow = {
            detail: async () => from(GIVER),
            everSpent: () => {
                spent++;
                return new Promise(res => setTimeout(() => res(false), 1000));
            },
            tokenMeta: async () => null,
        } as unknown as Chain;
        // Every gift funded apart: nothing proved at one is a fact at another.
        const parts = Array.from({ length: 30 }, (_, i) => {
            const id = (i + 16).toString(16).padStart(2, '0').repeat(32);
            return { place: plainGift(newSecret()).place, state: funded([xec(id, 5_000n), tok(id, 1n)]) };
        });
        let got: unknown = 'pending';
        void barToken(slow, parts).then(x => (got = x));
        await vi.advanceTimersByTimeAsync(STAGE1_MS + 1);
        expect(got).toBeUndefined();
        const at = spent;
        expect(at).toBeLessThanOrEqual(5);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(spent).toBe(at);
        forgetBarTokens();
        let wanted = true;
        spent = 0;
        void barToken(slow, parts, new Map(), () => wanted);
        await vi.advanceTimersByTimeAsync(1500);
        wanted = false;
        const now = spent;
        await vi.advanceTimersByTimeAsync(20_000);
        expect(spent).toBe(now);
    });
});

describe('the feed and its token line', () => {
    const place = plainGift(newSecret()).place;
    const meta = { [ID]: { name: 'Cafe', ticker: 'CAFE', decimals: 0 } };

    it('a change of the parts or their coins takes the old token line away at once; the new sum comes with the new stage 1', async () => {
        const f = fakeChain({ [G]: from(GIVER), [G2]: from(GIVER) }, meta);
        const feed = barFeed(f.chain, shownLink());
        feed.give([place], [funded([xec(G, 5_000n), tok(G, 10n)])]);
        await until(() => !tray(feed.bar.el).hidden);
        expect(tray(feed.bar.el).textContent).toContain('10 CAFE');
        // More arrives (XEC and token from the giver). The next transaction is slow to read.
        f.hold.add(G2);
        // (The first funding has reached a block: two unconfirmed fundings would be of the same age, and then whose
        // token it is cannot be told.)
        feed.give([place], [funded([xec(G, 5_000n, 1), tok(G, 10n), xec(G2, 1_000n), tok(G2, 5n)])]);
        // The new total is drawn, and the old token sum is not beside it.
        expect(feed.bar.el.querySelector('.sbar-fig')!.textContent).toContain('60');
        expect(tray(feed.bar.el).hidden).toBe(true);
        f.release(G2);
        await until(() => !tray(feed.bar.el).hidden);
        expect(tray(feed.bar.el).textContent).toContain('15 CAFE');
        // The token leaves (no part holds one now): the line goes at once, painted, not left until the next paint.
        feed.give([place], [funded([xec(G, 5_000n)])]);
        expect(tray(feed.bar.el).hidden).toBe(true);
        feed.destroy();
    });
    it('a token-only gift keeps its token row from the first read, unseen, so the line arriving moves nothing; no token found, the row goes', async () => {
        const f = fakeChain({ [G]: from(GIVER), [S]: from(STRANGER) }, meta);
        f.hold.add(G);
        const feed = barFeed(f.chain, shownLink());
        feed.give([place], [funded([xec(G, FLOOR_SATS), tok(G, 10n)])]);
        expect(tray(feed.bar.el).hidden).toBe(false);
        expect(tray(feed.bar.el).dataset.wait).toBe('yes');
        expect(tray(feed.bar.el).textContent).not.toContain('CAFE');
        expect((feed.bar.el.querySelector('.sbar-l2') as HTMLElement).hidden).toBe(true);
        f.release(G);
        await until(() => tray(feed.bar.el).dataset.wait === 'no');
        expect(tray(feed.bar.el).hidden).toBe(false);
        expect(tray(feed.bar.el).textContent).toContain('10 CAFE');
        feed.destroy();
        // A stranger's token at a token-only gift (sent apart from the giver's funding): the row it kept goes.
        const g = fakeChain({ [G]: from(GIVER), [S]: from(STRANGER) }, meta);
        const other = barFeed(g.chain, shownLink());
        other.give([place], [funded([xec(G, FLOOR_SATS), tok(S, 10n)])]);
        expect(tray(other.bar.el).dataset.wait).toBe('yes');
        await flush(20);
        await until(() => tray(other.bar.el).hidden);
        other.destroy();
    });
    it('a count made while the look is under way asks nothing; the look\'s own count does, and its line stays', async () => {
        const f = fakeChain({ [G]: from(GIVER) }, meta);
        const feed = barFeed(f.chain, shownLink({ many: true }));
        const places = Array.from({ length: 3 }, () => plainGift(newSecret()).place);
        const st = (i: number): PackageState => funded([{ ...xec(G, 5_000n), outIdx: 2 * i }, { ...tok(G, 10n), outIdx: 2 * i + 1 }]);
        feed.give(places, [st(0), null, null], undefined, true);
        await flush(20);
        // Never one gift's sum as the link's.
        expect(f.calls.spent).toBe(0);
        expect(tray(feed.bar.el).textContent).not.toContain('CAFE');
        feed.give(places, [st(0), st(1), st(2)]);
        await until(() => tray(feed.bar.el).textContent!.includes('30 CAFE'));
        feed.give(places, [st(0), st(1), st(2)]);
        await flush(20);
        expect(tray(feed.bar.el).textContent).toContain('30 CAFE');
        expect(f.calls.spent).toBe(1);
        feed.destroy();
    });
    it('a stage 1 not done in time is asked again by the next read, and its line then shows', async () => {
        vi.useFakeTimers();
        const f = fakeChain({ [G]: from(GIVER) }, meta);
        f.hold.add(G);
        const feed = barFeed(f.chain, shownLink());
        const s = funded([xec(G, 5_000n), tok(G, 10n)]);
        feed.give([place], [s]);
        await vi.advanceTimersByTimeAsync(STAGE1_MS + 1);
        expect(tray(feed.bar.el).hidden).toBe(true);
        f.release(G);
        await vi.advanceTimersByTimeAsync(10);
        // The same read again: the answer that came late is used, not read anew.
        feed.give([place], [s]);
        await vi.advanceTimersByTimeAsync(10);
        expect(tray(feed.bar.el).textContent).toContain('10 CAFE');
        expect(f.calls.detail).toBe(1);
        feed.destroy();
    });
    it('not answered (late, or the node could not say): asked once more a little later on a quiet page, without its room meanwhile', async () => {
        vi.useFakeTimers();
        let known = false;
        let spent = 0;
        const chain = {
            detail: async (id: string) => (known && id === G ? from(GIVER) : null),
            everSpent: async () => (spent++, false),
            tokenMeta: async () => ({ name: 'Cafe', ticker: 'CAFE', decimals: 0 }),
        } as unknown as Chain;
        const feed = barFeed(chain, shownLink());
        feed.give([place], [funded([xec(G, 5_000n), tok(G, 10n)])]);
        await vi.advanceTimersByTimeAsync(10);
        expect(tray(feed.bar.el).hidden).toBe(true);
        expect(spent).toBe(1);
        known = true;
        await vi.advanceTimersByTimeAsync(RETRY_MS);
        expect(tray(feed.bar.el).textContent).toContain('10 CAFE');
        expect(spent).toBe(2);
        feed.destroy();
        // Once only: a node that never knows it is not asked again and again.
        forgetBarTokens();
        known = false;
        spent = 0;
        const quiet = barFeed(chain, shownLink());
        quiet.give([place], [funded([{ ...xec(G, 5_000n), outIdx: 7 }, tok(G, 10n)])]);
        await vi.advanceTimersByTimeAsync(10 * RETRY_MS);
        expect(spent).toBe(2);
        expect(tray(quiet.bar.el).hidden).toBe(true);
        quiet.destroy();
    });
    it('a feed destroyed, or asked anew, begins no further read for the old ask', async () => {
        const ids = [0, 1, 2, 3, 4].map(i => (i + 16).toString(16).padStart(2, '0').repeat(32));
        const f = fakeChain(Object.fromEntries(ids.map(id => [id, from(GIVER)])), meta);
        let spent = 0;
        let go: (() => void) | null = null;
        const chain = { ...(f.chain as object), everSpent: () => ((spent++), new Promise<boolean>(res => (go = () => res(false)))) } as unknown as Chain;
        const places = Array.from({ length: 5 }, () => plainGift(newSecret()).place);
        const states = ids.map(id => funded([xec(id, 5_000n), tok(id, 1n)]));
        const feed = barFeed(chain, shownLink({ many: true }));
        feed.give(places, states);
        await flush(10);
        expect(spent).toBe(1);
        feed.destroy();
        go!();
        await flush(20);
        expect(spent).toBe(1);
    });
    it('a screen that is gone paints nothing when stage 1 comes back', async () => {
        const f = fakeChain({ [G]: from(GIVER) }, meta);
        f.hold.add(G);
        const feed = barFeed(f.chain, shownLink());
        feed.give([place], [funded([xec(G, 5_000n), tok(G, 10n)])]);
        const set = vi.spyOn(feed.bar, 'set');
        feed.destroy();
        f.release(G);
        await flush(20);
        expect(set).not.toHaveBeenCalled();
        expect(tray(feed.bar.el).hidden).toBe(true);
    });
});

describe('the fit, after layout', () => {
    type R = { left: number; right: number; width: number; height: number };
    const rect = (left: number, right: number, height = 20): R => ({ left, right, width: right - left, height });
    /** Lays out the bar: the box, its words, and where they end. Zero everywhere else, as for a box not on the page. */
    function layout(bar: ReturnType<typeof statusBar>, o: { box: R | null; wordsRight: number }) {
        const map = new Map<Element, R>();
        if (o.box) {
            map.set(bar.el, { ...o.box, height: 44 });
            map.set(bar.el.querySelector('.sbar-zone')!, rect(o.box.left + 20, o.box.right - 14));
            map.set(bar.el.querySelector('.sbar-words')!, rect(o.box.left + 40, o.wordsRight, 20));
        }
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            const r = map.get(this) ?? rect(0, 0, 0);
            return { ...r, top: 0, bottom: r.height, x: r.left, y: 0, toJSON: () => r } as DOMRect;
        });
    }
    const settle = async (): Promise<void> => {
        await new Promise(r => setTimeout(r, 40));
        await flush(4);
    };

    it('the halftone is on where 44 px are free right of the words, with its left edge as a custom property; below that it is off and the property is gone', async () => {
        const bar = statusBar();
        document.body.append(bar.el);
        layout(bar, { box: rect(0, 400), wordsRight: 150 });
        bar.set({ g: 'there' });
        await settle();
        expect(bar.el.dataset.motif).toBe('on');
        expect(bar.el.style.getPropertyValue('--motif-left')).toBe('168px');
        expect(bar.el.getAttribute('style') ?? '').not.toMatch(/(^|;)\s*left\s*:/);
        vi.restoreAllMocks();
        layout(bar, { box: rect(0, 400), wordsRight: 360 });
        bar.fit();
        await settle();
        expect(bar.el.dataset.motif).toBe('off');
        expect(bar.el.style.getPropertyValue('--motif-left')).toBe('');
        bar.destroy();
        bar.el.remove();
    });
    it('the token\'s text cut short makes the list\'s button an icon: its text is measured, not its row (which never overflows)', async () => {
        const bar = statusBar();
        document.body.append(bar.el);
        layout(bar, { box: rect(0, 390), wordsRight: 200 });
        const tk = { tokenId: ID, nft: false, amount: '500', label: 'CAFE', short: 'a1a1a1…a1a1a1' };
        const rows = [0, 1, 2].map(i => ({ address: `ecash:q${i}`, st: 'there' as const, sats: null }));
        bar.set({ g: 'left', k: 3, n: 3, list: rows, token: tk });
        const text = bar.el.querySelector<HTMLElement>('.sbar-tray-text')!;
        // As measured at 390 px: 203 px of text in 177 beside the word, room enough beside the icon.
        Object.defineProperty(text, 'scrollWidth', { get: () => 203 });
        Object.defineProperty(text, 'clientWidth', { get: () => (bar.el.dataset.more === 'icon' ? 220 : 177) });
        await settle();
        expect(bar.el.dataset.more).toBe('icon');
        expect(bar.el.dataset.fit).toBe('a');
        bar.destroy();
        bar.el.remove();
    });
    it('with no list button and no gate, a cut token text leaves the fit as it is: no smaller fit gives it room', async () => {
        const bar = statusBar();
        document.body.append(bar.el);
        layout(bar, { box: rect(0, 390), wordsRight: 200 });
        bar.set({ g: 'there', line2: true, amount: 5_000n, token: { tokenId: ID, nft: false, amount: '500', label: 'CAFE', short: 'a1a1a1…a1a1a1' } });
        const text = bar.el.querySelector<HTMLElement>('.sbar-tray-text')!;
        Object.defineProperty(text, 'scrollWidth', { get: () => 203 });
        Object.defineProperty(text, 'clientWidth', { get: () => 177 });
        await settle();
        expect(bar.el.dataset.fit).toBe('a');
        bar.destroy();
        bar.el.remove();
    });
    it('the token\'s picture is fetched once for its id: not again after the line was away, and once more only when it gets its name', () => {
        let asked = 0;
        setTokenIconSource(id => (asked++, `data:image/png;base64,${id.slice(0, 4)}`));
        try {
            const bar = statusBar();
            const tk = { tokenId: ID, nft: false, amount: '10', label: null, short: 'a1a1a1…a1a1a1' };
            // By its id alone: no picture.
            bar.set({ g: 'there', token: tk });
            expect(asked).toBe(0);
            bar.set({ g: 'there', token: { ...tk, label: 'CAFE' } });
            expect(asked).toBe(1);
            bar.set({ g: 'there', token: null, tokenRoom: true });
            bar.set({ g: 'there', token: null });
            bar.set({ g: 'there', token: { ...tk, label: 'CAFE' } });
            expect(asked).toBe(1);
            expect(bar.el.querySelectorAll('.sbar-slot img')).toHaveLength(1);
            bar.destroy();
        } finally {
            setTokenIconSource(id => `${TOKEN_ICON_HOST}/64/${id}.png`);
        }
    });
    it('a bar with no size (hidden, or off the page) is not fitted; fitted again once it is in its new place', async () => {
        const bar = statusBar();
        layout(bar, { box: null, wordsRight: 0 });
        bar.set({ g: 'there' });
        await settle();
        expect(bar.el.dataset.motif).toBeUndefined();
        // Put on the page (as the gift's own screen moves it into its box), and fitted there.
        document.body.append(bar.el);
        vi.restoreAllMocks();
        layout(bar, { box: rect(0, 400), wordsRight: 150 });
        bar.fit();
        await settle();
        expect(bar.el.dataset.motif).toBe('on');
        bar.destroy();
        bar.el.remove();
    });
});

describe('what is not remembered, and what is said where', () => {
    const place = plainGift(newSecret()).place;
    it('"not known yet" from the node, and a name that could not be asked, are asked again next time', async () => {
        let first = true;
        let metaFails = true;
        const chain = {
            detail: async () => (first ? ((first = false), null) : from(GIVER)),
            everSpent: async () => false,
            tokenMeta: async () => {
                if (metaFails) throw new Error('offline');
                return { name: 'Cafe', ticker: 'CAFE', decimals: 0 };
            },
        } as unknown as Chain;
        const coins = [xec(G, 5_000n), tok(G, 10n)];
        await expect(cachedGiftTokens(chain, coins, place)).rejects.toThrow();
        expect((await cachedGiftTokens(chain, coins, place))[0]!.origin).toBe('giver');
        expect(await barToken(chain, [{ place, state: funded(coins) }])).toMatchObject({ label: null, amount: '' });
        metaFails = false;
        await flush();
        expect(await barToken(chain, [{ place, state: funded(coins) }])).toMatchObject({ label: 'CAFE', amount: '10' });
    });
    it('a token shown by its id alone still shows its amount when its decimals are known; with no decimals known, none', async () => {
        const { chain } = fakeChain({ [G]: from(GIVER) }, { [ID]: { name: 'FREE 1000 XEC', ticker: 'XEC', decimals: 1 } });
        const got = await barToken(chain, [{ place, state: funded([xec(G, 5_000n), tok(G, 125n)]) }]);
        expect(got).toMatchObject({ label: null, amount: '12.5' });
        const bar = statusBar();
        bar.set({ g: 'there', token: got });
        expect(bar.el.querySelector('.sbar-tray-text')!.textContent).toBe(`12.5 ${t('pkg.bar.token.plain', { id: got!.short })}`);
        bar.destroy();
        forgetBarTokens();
        const unknown = fakeChain({ [G]: from(GIVER) });
        expect(await barToken(unknown.chain, [{ place, state: funded([xec(G, 5_000n), tok(G, 125n)]) }])).toMatchObject({ label: null, amount: '' });
    });
    it('inside another live region the token arriving is not read out: its line is hidden from screen readers, and said with the next change of state', () => {
        const bar = statusBar();
        bar.live(false);
        const tk = { tokenId: ID, nft: false, amount: '10', label: 'CAFE', short: 'a1a1a1…a1a1a1' };
        bar.set({ g: 'left', k: 2, n: 3 });
        const say = bar.el.querySelector('.sbar-say')!;
        const before = say.textContent;
        bar.set({ g: 'left', k: 2, n: 3, token: tk });
        expect(say.textContent).toBe(before);
        expect(bar.el.querySelector('.sbar-tray')!.getAttribute('aria-hidden')).toBe('true');
        bar.set({ g: 'left', k: 1, n: 3, token: tk });
        expect(say.textContent).toContain('10 CAFE');
        // One stop after words that end with their own, never two.
        expect(say.textContent).not.toMatch(/\.\./);
        // The name is a stranger's text, cleaned as everywhere: a hidden direction mark does not reach the sentence.
        bar.set({ g: 'left', k: 3, n: 3, token: { ...tk, label: 'CA\u202eFE' } });
        expect(say.textContent).toContain('10 CAFE');
        expect(say.textContent).not.toContain('\u202e');
        // Its own live region again: the line is plain text to be read, and not in the sentence.
        bar.live(true);
        bar.set({ g: 'left', k: 2, n: 3, token: tk });
        expect(bar.el.querySelector('.sbar-tray')!.hasAttribute('aria-hidden')).toBe(false);
        expect(say.textContent).not.toContain('CAFE');
        bar.destroy();
    });
});
