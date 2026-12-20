import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, formatXec } from '../core';
import type { DemoChain } from '../core';
import type { TxDetail } from '../core/types';
import { t } from '../i18n';
import { rememberSentMany } from './kept';
import { sentSnapForTests } from './screens/home';
import { boot, buttonByText, flush, resetPage, type Booted } from './testkit';
import { plainGift } from '../core/testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    app?.stop();
    app = null;
    vi.restoreAllMocks();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

const $ = <T extends HTMLElement>(sel: string): T | null => app!.root.querySelector(sel) as T | null;
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const wallet = (b: number): string => '76a914' + b.toString(16).padStart(2, '0').repeat(20) + '88ac';

let seeds = 0;
/** Batches made one after another (the first is the oldest), each of `n` gifts funded with 2,000 XEC. */
function batches(chain: DemoChain, ...sizes: (number | { n: number; paidBy?: string[]; rule?: boolean; perNet?: number; unfunded?: number[]; opensAt?: number })[]): string[][] {
    const out: string[][] = [];
    sizes.forEach((x, b) => {
        const o = typeof x === 'number' ? { n: x } : x;
        const at = Date.now() - 600_000 + b * 10_000;
        const seed = ++seeds;
        const keys = Array.from({ length: o.n }, (_, i) => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? seed : j === 1 ? i & 0xff : j === 2 ? i >> 8 : 0))));
        const rule = o.rule ? { rule: ruleOf(o.perNet ?? 1), until: Math.floor(Date.now() / 1000) + 30 * 86400 } : {};
        const opens = o.opensAt === undefined ? {} : { opensAt: o.opensAt };
        expect(rememberSentMany(keys.map((k, i) => ({ address: k.address, at: at + i, wrapper: 'lixi', sats: '200000', part: `${i + 1}/${o.n}`, ...rule, ...opens })))).toBe(true);
        keys.forEach((k, i) => {
            if (o.unfunded?.includes(i)) return;
            chain.fund(k.address, 200_000n, o.paidBy === undefined ? {} : { tx: { inputs: o.paidBy, outputs: [] } });
        });
        out.push(keys.map(k => k.address));
    });
    return out;
}
/** A guarded batch's rule: one network is handed `perNet` of its gifts. */
const ruleOf = (perNet: number): string => JSON.stringify({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet, password: false });
async function openSent(chain: DemoChain): Promise<void> {
    app = boot(chain, { stay: true });
    await flush();
    // The view is kept across a new start of the shop (a change of language): already on the list, nothing to press.
    if (app.root.querySelector('.sent-every, .kept-list') === null) buttonByText(app.root, t('sent.nav')).click();
}
const every = (): HTMLElement | null => $('.sent-every');
const takenText = (): string => every()?.querySelector('.sent-every-taken')?.textContent ?? '';
const footText = (): string =>
    [...(every()?.querySelectorAll<HTMLElement>('.sent-every-foot > *') ?? [])]
        .filter(x => !x.hidden)
        .map(x => x.textContent)
        .join(' ');
/** Wait until a reading is over: the summary says how many were taken, the foot when it read. */
const settled = (): boolean => every()?.querySelector<HTMLElement>('.sent-every-reading')?.hidden === true && footText().includes(t('sent.every.readAt', { time: '' }).trim());

describe('the summary of every batch: when it shows', () => {
    it('none for one batch, nor for single gifts; with two batches, on the first page only', async () => {
        const chain = createDemoChain();
        batches(chain, 3);
        await openSent(chain);
        await flush();
        expect(every()).toBeNull();
        app!.stop();
        batches(chain, 2);
        await openSent(chain);
        await until(() => every() !== null);
        expect(every()!.querySelector('h2')!.textContent).toBe(t('sent.every.label'));
        expect(every()!.getAttribute('aria-labelledby')).toBe(every()!.querySelector('h2')!.id);
        expect(every()!.querySelector('.sent-every-title')!.textContent).toBe(t('sent.every.title', { n: 5, b: 2 }));
    });

    it('not on the second page', async () => {
        const chain = createDemoChain();
        // Seven cards: one page of six, then one.
        batches(chain, 2, 2, 2, 2, 2, 2, 2);
        await openSent(chain);
        await until(() => every() !== null);
        buttonByText(app!.root, t('list.next')).click();
        await flush();
        expect(every()).toBeNull();
    });
});

describe('the summary of every batch: what it reads, folded', () => {
    it('the states of every gift, once each, after the cards; no history, no funding', async () => {
        const chain = createDemoChain();
        const [a, b, c] = batches(chain, 12, 12, 12);
        chain.steal(a![0]!, { to: [wallet(0xa1)] });
        chain.steal(c![1]!, { to: [wallet(0xa2)] });
        const read = vi.spyOn(chain, 'read');
        const past = vi.spyOn(chain as Required<DemoChain>, 'past');
        const detail = vi.spyOn(chain as Required<DemoChain>, 'detail');
        await openSent(chain);
        await until(settled);
        expect(takenText()).toBe(t('sent.sum.taken', { k: 2, n: 36 }));
        expect(every()!.querySelector('.sent-total')!.textContent).toBe(t('sent.group.holds', { amount: formatXec(34n * 200_000n, 'en') }));
        const asked = read.mock.calls.map(x => x[0]);
        expect(new Set(asked).size).toBe(asked.length);
        expect(asked).toHaveLength(36);
        // The three cards' nine rows each come first; the summary reads the rest after them.
        const shown = new Set([...c!.slice(0, 9), ...b!.slice(0, 9), ...a!.slice(0, 9)]);
        expect(new Set(asked.slice(0, 27))).toEqual(shown);
        expect(past).not.toHaveBeenCalled();
        expect(detail).not.toHaveBeenCalled();
        expect(footText()).toContain(t('sent.every.remembers', { n: 36 }));
    });

    it('a card that asks for a gift the summary is waiting to read moves it ahead', async () => {
        const chain = createDemoChain();
        const [a, b] = batches(chain, 12, 12);
        const real = chain.read.bind(chain);
        const read = vi.spyOn(chain, 'read').mockImplementation(async (x: string) => {
            await new Promise(r => setTimeout(r, 5));
            return real(x);
        });
        await openSent(chain);
        // The first card's nine rows are read; then its "Show more" asks for the next three, which the summary queued.
        await until(() => read.mock.calls.length >= 18);
        const more = [...app!.root.querySelectorAll<HTMLButtonElement>('.sent-more')].find(x => !x.hidden)!;
        more.click();
        await until(settled);
        const asked = read.mock.calls.map(x => x[0]);
        expect(new Set(asked).size).toBe(24);
        // The rows the press showed were read before the summary's last gifts.
        const rows = b!.slice(9, 12);
        const at = rows.map(x => asked.indexOf(x));
        const lastOfA = Math.max(...a!.slice(9).map(x => asked.indexOf(x)));
        expect(Math.max(...at)).toBeLessThan(lastOfA);
    });

    it('over a hundred gifts: the newest hundred, then a press reads the rest', async () => {
        const chain = createDemoChain();
        batches(chain, 63, 50, 50);
        const read = vi.spyOn(chain, 'read');
        await openSent(chain);
        await until(settled);
        expect(every()!.querySelector('.sent-every-title')!.textContent).toBe(t('sent.every.title', { n: 163, b: 3 }));
        expect(takenText()).toBe(t('sent.sum.taken', { k: 0, n: 100 }));
        // What is still there is "at least" while the older gifts are not read.
        const holds = (): string => every()!.querySelector('.sent-total')!.textContent ?? '';
        expect(holds()).toBe(t('sent.group.holds.least', { amount: formatXec(100n * 200_000n, 'en') }));
        // The newest hundred, and the nine rows the oldest batch's card shows.
        expect(read.mock.calls).toHaveLength(100 + 9);
        const older = buttonByText(every()!, t('sent.every.older', { n: 63 }));
        expect(every()!.querySelector('.sent-every-more')!.textContent).toContain(t('sent.every.newest', { n: 100 }));
        older.click();
        await until(() => settled() && takenText() === t('sent.sum.taken', { k: 0, n: 163 }));
        expect(holds()).toBe(t('sent.group.holds', { amount: formatXec(163n * 200_000n, 'en') }));
        expect(new Set(read.mock.calls.map(x => x[0])).size).toBe(163);
        expect(every()!.querySelector<HTMLElement>('.sent-every-more')!.hidden).toBe(true);
    });

    it('what is still there counts the XEC of a gift as its card does: none of one that holds a token and a few sats', async () => {
        const chain = createDemoChain();
        const [a] = batches(chain, { n: 2, unfunded: [1] }, 2);
        chain.fund(a![1]!, 546n, { token: true });
        chain.fund(a![1]!, 900n);
        await openSent(chain);
        await until(settled);
        expect(every()!.querySelector('.sent-total')!.textContent).toBe(t('sent.group.holds', { amount: formatXec(3n * 200_000n, 'en') }));
    });

    it('a big link is counted in neither, and said so', async () => {
        const chain = createDemoChain();
        batches(chain, 2, 2);
        localStorage.setItem('gift.big', JSON.stringify([{ at: Date.now() - 900_000, n: 150, sats: '150000', min: '1000', max: '1000', wrapper: 'lixi' }]));
        await openSent(chain);
        await until(() => every()?.querySelector<HTMLElement>('.sent-every-big')?.hidden === false);
        expect(every()!.querySelector('.sent-every-big')!.textContent).toBe(t('sent.every.big.one', { m: 150 }));
        expect(every()!.querySelector('.sent-every-title')!.textContent).toBe(t('sent.every.title', { n: 4, b: 2 }));
    });
});

describe('the summary of every batch: what it keeps while the page is loaded', () => {
    it('back from the shelf, after a change of language, or after a while away: it reads nothing again', async () => {
        const chain = createDemoChain();
        batches(chain, 12, 12);
        const read = vi.spyOn(chain, 'read');
        await openSent(chain);
        await until(settled);
        expect(read).toHaveBeenCalledTimes(24);
        // A change of language draws the shop anew: the cards read their rows again; the summary nothing.
        (app!.root.querySelector('.lang-item[data-lang="vi"]') as HTMLButtonElement | null)?.click();
        await flush();
        app!.stop();
        read.mockClear();
        await openSent(chain);
        await until(settled);
        await new Promise(r => setTimeout(r, 50));
        expect(read.mock.calls.length).toBeLessThanOrEqual(18);
        // Away for a while: the cards ask again what they show; the summary nothing.
        read.mockClear();
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        const now = Date.now();
        vi.spyOn(Date, 'now').mockReturnValue(now + 11_000);
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        document.dispatchEvent(new Event('visibilitychange'));
        vi.mocked(Date.now).mockRestore();
        await until(settled);
        await new Promise(r => setTimeout(r, 50));
        expect(read.mock.calls.length).toBeLessThanOrEqual(18);
    });

    it('a read that fails: "not read yet"; "Read again" asks it and every gift not taken, never a taken one', async () => {
        const chain = createDemoChain();
        const [a, b] = batches(chain, 12, 12);
        chain.steal(a![11]!, { to: [wallet(0xa1)] });
        const bad = a![10]!;
        const real = chain.read.bind(chain);
        let fail = true;
        const read = vi.spyOn(chain, 'read').mockImplementation(async (x: string) => {
            if (x === bad && fail) throw new Error('offline');
            return real(x);
        });
        await openSent(chain);
        await until(settled);
        expect(footText()).toContain(t('board.unread', { n: 1 }));
        expect(takenText()).toBe(t('sent.sum.taken.least', { k: 1, n: 24 }));
        fail = false;
        read.mockClear();
        buttonByText(every()!, t('board.again')).click();
        await until(() => settled() && takenText() === t('sent.sum.taken', { k: 1, n: 24 }));
        const asked = new Set(read.mock.calls.map(x => x[0]));
        expect(asked.has(bad)).toBe(true);
        expect(asked.has(a![11]!)).toBe(false);
        expect(asked.size).toBe(23);
        expect(footText()).not.toContain(t('board.unread', { n: 1 }));
        void b;
    });

    it('a forgotten batch leaves the figures', async () => {
        const chain = createDemoChain();
        batches(chain, 3, 3, 3);
        await openSent(chain);
        await until(settled);
        expect(takenText()).toBe(t('sent.sum.taken', { k: 0, n: 9 }));
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        buttonByText(app!.root, t('sent.group.forget')).click();
        await until(() => settled() && takenText() === t('sent.sum.taken', { k: 0, n: 6 }));
    });

    it('a batch forgotten while its gifts are being read: nothing of it is kept once the reads come back', async () => {
        const chain = createDemoChain();
        const [a, b] = batches(chain, 3, 3);
        const real = chain.read.bind(chain);
        let go: () => void = () => {};
        const gate = new Promise<void>(r => (go = r));
        const read = vi.spyOn(chain, 'read').mockImplementation(async (x: string) => {
            if (b!.includes(x)) await gate;
            return real(x);
        });
        await openSent(chain);
        await until(() => read.mock.calls.some(c => b!.includes(c[0])));
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        // The newest batch's card is the first.
        buttonByText(app!.root, t('sent.group.forget')).click();
        go();
        await until(() => every() === null);
        await flush(20);
        const snap = sentSnapForTests();
        expect(b!.filter(x => snap.states.has(x) || snap.failed.has(x))).toEqual([]);
        expect(a!.every(x => snap.states.has(x))).toBe(true);
    });

    it('a change of language while it reads: what was called off is no failure, and it ends with every figure', async () => {
        const chain = createDemoChain();
        batches(chain, 12, 12);
        const real = chain.read.bind(chain);
        let go: () => void = () => {};
        const gate = new Promise<void>(r => (go = r));
        vi.spyOn(chain, 'read').mockImplementation(async (x: string) => {
            await gate;
            return real(x);
        });
        await openSent(chain);
        await until(() => every() !== null);
        (app!.root.querySelector('.lang-item[data-lang="vi"]') as HTMLButtonElement | null)?.click();
        await flush();
        app!.stop();
        await openSent(chain);
        go();
        await until(() => settled() && takenText() === t('sent.sum.taken', { k: 0, n: 24 }));
        expect([...sentSnapForTests().failed]).toEqual([]);
        expect(every()!.querySelector<HTMLElement>('.sent-every-reading')!.hidden).toBe(true);
    });

    it('says when it begins reading and when it is done, outside the figures', async () => {
        const chain = createDemoChain();
        batches(chain, 12, 12);
        const real = chain.read.bind(chain);
        vi.spyOn(chain, 'read').mockImplementation(async (x: string) => {
            await new Promise(r => setTimeout(r, 10));
            return real(x);
        });
        const said: string[] = [];
        await openSent(chain);
        await until(() => (every()?.querySelector('[role="status"]') ?? null) !== null);
        const live = every()!.querySelector<HTMLElement>('[role="status"]')!;
        // Said once as it begins, not at every answer.
        const begin = t('sent.every.reading', { k: 0, n: 24 });
        expect(live.textContent).toBe(begin);
        new MutationObserver(() => said.push(live.textContent ?? '')).observe(live, { childList: true, characterData: true, subtree: true });
        await until(settled);
        await flush();
        expect(said).toEqual([`${t('sent.sum.taken', { k: 0, n: 24 })}. ${t('sent.group.holds', { amount: formatXec(24n * 200_000n, 'en') })}`]);
        expect(live.closest('button')).toBeNull();
    });
});

describe('the board of every batch, unfolded', () => {
    const sum = (): HTMLButtonElement => every()!.querySelector<HTMLButtonElement>('.sent-sum')!;
    const words = (): string => every()?.querySelector('.sent-sum-more')?.textContent ?? '';
    const rows = (): HTMLElement[] => [...every()!.querySelectorAll<HTMLElement>('.board-all tr[data-n]')];
    const cells = (r: HTMLElement): string[] => [...r.querySelectorAll('td')].map(c => c.firstChild?.textContent ?? '');
    const heads = (): string[] => [...every()!.querySelectorAll('.board-all .board-asidehead')].map(x => x.textContent ?? '');
    async function unfold(): Promise<void> {
        await until(settled);
        expect(words()).toBe(` · ${t('board.later')}`);
        sum().click();
        await until(() => !words().includes(t('board.reading')) && every()!.querySelector('.board-all tbody') !== null);
        await flush();
    }

    it('with no figure that stands out, the legend is hidden and describes nothing', async () => {
        const chain = createDemoChain();
        const [a] = batches(chain, 3, 3);
        chain.steal(a![0]!, { to: [wallet(0xa1)] });
        await openSent(chain);
        await unfold();
        expect(rows()).toHaveLength(1);
        expect(every()!.querySelector('.board-all')!.hasAttribute('aria-describedby')).toBe(false);
        expect([...every()!.querySelectorAll<HTMLElement>('.board-note')].find(x => x.textContent === t('board.legend.many'))!.hidden).toBe(true);
    });

    it('one row per wallet across the batches: in how many, how many gifts (bold for more than one of a batch), whole XEC', async () => {
        const chain = createDemoChain();
        const [a, b] = batches(chain, 3, 3);
        chain.steal(a![0]!, { to: [wallet(0xa1)] });
        chain.steal(a![1]!, { to: [wallet(0xa1)] });
        chain.steal(b![0]!, { to: [wallet(0xa1)] });
        chain.steal(b![1]!, { to: [wallet(0xb2)] });
        // Back to the wallet that paid: the demo's fundings are paid from the wallet of twenty zero bytes.
        chain.steal(b![2]!, { to: [wallet(0x00)] });
        const past = vi.spyOn(chain as Required<DemoChain>, 'past');
        const detail = vi.spyOn(chain as Required<DemoChain>, 'detail');
        await openSent(chain);
        await unfold();
        expect(sum().getAttribute('aria-expanded')).toBe('true');
        expect(words()).toBe(` · ${t('board.wallets', { n: 2 })} · ${t('board.fair.one')}`);
        // What arrived, the demo's fee taken off, in whole XEC.
        expect(rows().map(r => [r.querySelector('th')!.textContent!.length > 0, ...cells(r)])).toEqual([
            [true, '1', '2', '3', '5,991'],
            [true, '2', '1', '1', '1,997'],
            [true, '', '1', '1', '1,997'],
        ]);
        expect(heads()).toEqual([t('board.aside.funder')]);
        expect(rows()[0]!.dataset.many).toBe('yes');
        expect(rows()[0]!.querySelector('.board-n .sr-only')!.textContent).toContain(t('board.many.sr'));
        expect(every()!.querySelector<HTMLElement>(`#${every()!.querySelector('.board-all')!.getAttribute('aria-describedby')}`)!.textContent).toBe(t('board.legend.many'));
        expect(every()!.querySelector('.board-asidehead')!.getAttribute('scope')).toBe('rowgroup');
        expect([...every()!.querySelectorAll('.board-all th[scope="col"]')].map(x => x.textContent)).toEqual(['#' + t('board.col.rank'), t('board.col.wallet'), t('board.col.batches') + t('board.col.batches.sr'), t('board.col.gifts'), 'XEC']);
        // Every take said where it went: no history; each funding a take named, read once.
        expect(past).not.toHaveBeenCalled();
        expect(detail).toHaveBeenCalledTimes(5);
        expect(new Set(detail.mock.calls.map(c => c[0])).size).toBe(5);
        // One "Read again", in the card's foot.
        expect([...every()!.querySelectorAll('button')].filter(x => x.textContent === t('board.again'))).toHaveLength(1);
    });

    it('a wallet that paid for one batch and received from another is set apart; not one that was one of many inputs', async () => {
        const chain = createDemoChain();
        const FRIEND = wallet(0xf1);
        const MIXED = wallet(0xc4);
        const [a, b, c] = batches(chain, 3, { n: 2, paidBy: [FRIEND] }, { n: 2, paidBy: [MIXED, wallet(0xc5), wallet(0xc6), wallet(0xc7)] });
        chain.steal(a![0]!, { to: [FRIEND] });
        chain.steal(a![1]!, { to: [MIXED] });
        // A take of each other batch names its funding: that is how the board reads who paid for it.
        chain.steal(b![0]!, { to: [wallet(0xd1)] });
        chain.steal(c![0]!, { to: [wallet(0xd2)] });
        await openSent(chain);
        await unfold();
        expect(heads()).toEqual([t('board.aside.funder')]);
        const asideRows = [...every()!.querySelectorAll<HTMLElement>('.board-all .board-aside tr[data-n]')];
        expect(asideRows).toHaveLength(1);
        // Three wallets counted: the one of many inputs is one of them.
        expect(words()).toBe(` · ${t('board.wallets', { n: 3 })}`);
        expect(rows().filter(r => r.querySelector('.board-r')!.textContent !== '')).toHaveLength(3);
    });

    it('of a guarded batch, gifts taken together are set apart and counted for no wallet; of another, as its own board says', async () => {
        await togetherIn(1, [t('board.aside.unsure'), t('board.aside.sweep')], ` · ${t('board.wallets.one')} · ${t('board.fair.one')}`);
    });

    it('of a guarded batch whose rule hands one network as many as were taken together: as any other batch\'s', async () => {
        await togetherIn(2, [t('board.aside.unsure')], ` · ${t('board.wallets.one')} · ${t('board.fair', { n: 2 })}`);
    });

    /** A guarded batch (one network handed `perNet` of its gifts) and another, each of two gifts taken in one transaction to one wallet. */
    async function togetherIn(perNet: number, heads_: string[], said: string): Promise<void> {
        const chain = createDemoChain();
        const SWEEP = wallet(0xd9);
        const [guarded, plainBatch] = batches(chain, { n: 2, rule: true, perNet }, 2);
        // Each batch's two gifts taken in one transaction to one wallet: its state names no one, its history does.
        const real = { read: chain.read.bind(chain), past: chain.past!.bind(chain) };
        const histories = new Map<string, TxDetail[]>();
        for (const [k, addrs] of [guarded!, plainBatch!].entries()) {
            const funds = await Promise.all(addrs.map(async x => (await real.past(x)).at(-1)!));
            const scripts = funds.map((f, i) => f.outputs.find(o => o.sats === 200_000n)!.script ?? String(i));
            const sweep: TxDetail = { txid: (0xe0 + k).toString(16).padStart(64, '0'), time: Math.floor(Date.now() / 1000), inputs: scripts, prevOuts: funds.map(f => ({ txid: f.txid!, outIdx: f.outputs.findIndex(o => o.sats === 200_000n) })), outputs: [{ sats: 399_000n, script: SWEEP }] };
            addrs.forEach((x, i) => histories.set(x, [sweep, funds[i]!]));
        }
        vi.spyOn(chain, 'read').mockImplementation(async (x: string) => (histories.has(x) ? { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true, takenAt: 300 } : real.read(x)));
        vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (x: string) => histories.get(x) ?? real.past(x));
        await openSent(chain);
        await unfold();
        expect(heads()).toEqual(heads_);
        // The unguarded batch's sweep counts its wallet; the guarded one's only where one network could hold both.
        expect(words()).toBe(said);
        // The guarded batch's own card (the older of the two) files it the same way.
        const card = [...app!.root.querySelectorAll<HTMLElement>('.sent-group')][1]!;
        card.querySelector<HTMLButtonElement>('.sent-sum')!.click();
        const own = (): string[] => [...card.querySelectorAll('.board-asidehead')].map(x => x.textContent ?? '');
        await until(() => own().length > 0);
        expect(own()).toEqual([heads_.at(-1)]);
    }

    it('a guarded batch whose histories could not all be read: no wallet count is said; Read again reads them', async () => {
        const chain = createDemoChain();
        const SWEEP = wallet(0xd9);
        const [guarded, other] = batches(chain, { n: 3, rule: true }, 2);
        chain.steal(other![0]!, { to: [wallet(0xa1)] });
        const real = { read: chain.read.bind(chain), past: chain.past!.bind(chain) };
        const funds = await Promise.all(guarded!.map(async x => (await real.past(x)).at(-1)!));
        const sweep: TxDetail = { txid: 'e1'.repeat(32), time: Math.floor(Date.now() / 1000), inputs: funds.map(f => f.outputs.find(o => o.sats === 200_000n)!.script), prevOuts: funds.map(f => ({ txid: f.txid!, outIdx: f.outputs.findIndex(o => o.sats === 200_000n) })), outputs: [{ sats: 599_000n, script: SWEEP }] };
        const histories = new Map(guarded!.map((x, i) => [x, [sweep, funds[i]!]]));
        let fail = true;
        vi.spyOn(chain, 'read').mockImplementation(async (x: string) => (histories.has(x) ? { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true, takenAt: 300 } : real.read(x)));
        vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (x: string) => {
            // Two of the three histories cannot be read: the one read alone looks like a take of one gift.
            if (fail && x !== guarded![0]) throw new Error('offline');
            return histories.get(x) ?? real.past(x);
        });
        await openSent(chain);
        await unfold();
        expect(footText()).toContain(t('board.unread', { n: 2 }));
        expect(words()).toBe('');
        fail = false;
        buttonByText(every()!, t('board.again')).click();
        await until(() => !footText().includes(t('board.unread', { n: 2 })) && heads().includes(t('board.aside.sweep')));
        await flush();
        expect(words()).toBe(` · ${t('board.wallets.one')}`);
    });

    it('a funding that cannot be read: its gifts are not read yet, and no wallet count is said; Read again reads it', async () => {
        const chain = createDemoChain();
        const [a, b] = batches(chain, 2, 2);
        chain.steal(a![0]!, { to: [wallet(0xa1)] });
        chain.steal(b![0]!, { to: [wallet(0xa1)] });
        const real = chain.detail!.bind(chain);
        let fail = true;
        const first = (await chain.read(a![0]!)).takenBy!.from!;
        vi.spyOn(chain as Required<DemoChain>, 'detail').mockImplementation(async (x: string) => {
            if (x === first && fail) throw new Error('offline');
            return real(x);
        });
        await openSent(chain);
        await unfold();
        expect(words()).toBe('');
        expect(footText()).toContain(t('board.unread', { n: 1 }));
        fail = false;
        buttonByText(every()!, t('board.again')).click();
        await until(() => words() === ` · ${t('board.wallets.one')}`);
        expect(footText()).not.toContain(t('board.unread', { n: 1 }));
    });

    it('the first rows, then twenty more at each press, the keyboard on the first new one', async () => {
        const chain = createDemoChain();
        const [a, b] = batches(chain, 15, 15);
        [...a!, ...b!].forEach((x, i) => chain.steal(x, { to: [wallet(0x20 + i)] }));
        await openSent(chain);
        await unfold();
        expect(rows()).toHaveLength(8);
        buttonByText(every()!, t('sent.group.more', { n: 20 })).click();
        expect(rows()).toHaveLength(28);
        expect((document.activeElement as HTMLElement).dataset.n).toBe('8');
        buttonByText(every()!, t('sent.group.more', { n: 2 })).click();
        expect(rows()).toHaveLength(30);
    });

    it('read again with the board open: the status says the reading, then the figures once it is done', async () => {
        const chain = createDemoChain();
        const [a, b] = batches(chain, 2, 2);
        chain.steal(a![0]!, { to: [wallet(0xa1)] });
        chain.steal(b![0]!, { to: [wallet(0xa2)] });
        await openSent(chain);
        await unfold();
        const live = every()!.querySelector<HTMLElement>('[role="status"]')!;
        const whole = (sum().textContent ?? '').trim();
        await until(() => live.textContent === whole);
        // Each text put in it, in order, however the observer's calls are grouped.
        const said: string[] = [];
        new MutationObserver(recs => recs.forEach(r => r.addedNodes.forEach(n => said.push(n.textContent ?? '')))).observe(live, { childList: true });
        buttonByText(every()!, t('board.again')).click();
        expect(settled()).toBe(false);
        await until(settled);
        await flush();
        expect(said).toEqual([t('sent.every.reading', { k: 0, n: 2 }), whole]);
    });

    it('closing lines: gifts waiting, timed gifts not open yet, gifts not funded', async () => {
        const chain = createDemoChain();
        // A lock time is a whole minute.
        const later = Math.floor(Date.now() / 60_000) * 60 + 4 * 86400;
        const [a] = batches(chain, { n: 3, unfunded: [2] }, { n: 2, opensAt: later });
        chain.steal(a![0]!, { to: [wallet(0xa1)] });
        await openSent(chain);
        await unfold();
        const lines = [...every()!.querySelectorAll<HTMLElement>('.board-foot > span')].filter(x => !x.hidden).map(x => x.textContent);
        expect(lines).toEqual([t('board.waiting.one'), t('board.timed', { n: 2 }), t('board.unfunded.one')]);
    });
});
