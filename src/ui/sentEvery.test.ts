import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, formatXec } from '../core';
import type { DemoChain } from '../core';
import { t } from '../i18n';
import { rememberSentMany } from './kept';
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
function batches(chain: DemoChain, ...sizes: number[]): string[][] {
    const out: string[][] = [];
    sizes.forEach((n, b) => {
        const at = Date.now() - 600_000 + b * 10_000;
        const seed = ++seeds;
        const keys = Array.from({ length: n }, (_, i) => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? seed : j === 1 ? i & 0xff : j === 2 ? i >> 8 : 0))));
        expect(rememberSentMany(keys.map((k, i) => ({ address: k.address, at: at + i, wrapper: 'lixi', sats: '200000', part: `${i + 1}/${n}` })))).toBe(true);
        for (const k of keys) chain.fund(k.address, 200_000n);
        out.push(keys.map(k => k.address));
    });
    return out;
}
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
        // The newest hundred, and the nine rows the oldest batch's card shows.
        expect(read.mock.calls).toHaveLength(100 + 9);
        const older = buttonByText(every()!, t('sent.every.older', { n: 63 }));
        expect(every()!.querySelector('.sent-every-more')!.textContent).toContain(t('sent.every.newest', { n: 100 }));
        older.click();
        await until(() => settled() && takenText() === t('sent.sum.taken', { k: 0, n: 163 }));
        expect(new Set(read.mock.calls.map(x => x[0])).size).toBe(163);
        expect(every()!.querySelector<HTMLElement>('.sent-every-more')!.hidden).toBe(true);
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
