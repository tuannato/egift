/*
 * 100 gifts in one package, the most since 3 Dec 2026 (step 4b of the one-payment plan): the create step's read-back,
 * the funding screen (one payment for all; the split into payments of up to nine by hand; the app road and the QR
 * hidden for a request this long, the split put first on a phone), tokens in requests of up to 18, and the receiver of
 * one link for 100 gifts. Mirrors `many45.test.ts` at the new most.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { FLOOR_SATS, GIFTS_MAX, STAMP_ALL_MAX_OUTPUTS, batchFundLinks, batchTokenFundLinks, createDemoChain, decodeFragment, deriveKey, encodeLink, formatXec, lockedPlace, newSecret, paymentSizes, setTimedGiftsForTests, stampAllOpReturnRaw } from '../core';
import type { DemoChain } from '../core';
import { setLang, t } from '../i18n';
import { WRAPPERS, setOfferForDev } from '../wrappers';
import { getBatch } from './session';
import type { BatchGift } from './session';
import { APP_URI_MAX, roadsOf } from './screens/createdBatch';
import { chooseWrapper } from './draft';
import { loadSent, rememberSentMany } from './kept';
import { boot, buttonByText, flush, resetPage, stubClipboard, type, type Booted } from './testkit';
import { T_2027, plainGift } from '../core/testkit';
import { setClockSource } from './timed';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    for (const w of WRAPPERS) setOfferForDev(w.id, null);
    app?.stop();
    app = null;
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string, root: ParentNode = app!.root): T[] => [...root.querySelectorAll<T>(sel)];
const text = (): string => app!.root.textContent ?? '';
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const submit = (): void => void $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
function people(n: number, amount = '10'): void {
    $<HTMLButtonElement>('.people-toggle').click();
    while (all('.people-row').length < n) $<HTMLButtonElement>('.people-inc').click();
    all<HTMLInputElement>('.people-amount').forEach(i => type(i, amount));
}
const mode = (which: 'each' | 'one'): HTMLButtonElement => $<HTMLButtonElement>(`.people-mode [data-mode="${which}"]`);
const feeOff = (): void => {
    const box = $<HTMLInputElement>('#f-fee');
    if (box.checked) {
        box.checked = false;
        box.dispatchEvent(new Event('change', { bubbles: true }));
    }
};
async function confirmBatch(): Promise<void> {
    submit();
    const hold = buttonByText(app!.root, t('create.confirm.hold'));
    hold.click();
    hold.click();
    await until(() => getBatch() !== null);
    await flush();
}
const visible = (b: HTMLElement): boolean => b.closest('[hidden]') === null;
const opens = (): string[] => {
    const opened: string[] = [];
    vi.spyOn(window, 'open').mockImplementation(((u: string) => void opened.push(u)) as unknown as typeof window.open);
    return opened;
};
const phone = (): void => void vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');

describe('the create step at the most (100)', () => {
    it('a paid wrapper at 100 gifts: the price once; the read-back shows ten rows, then 25 more at each press, the price line always', async () => {
        expect(GIFTS_MAX).toBe(100);
        const maker = plainGift(new Uint8Array(16).fill(9));
        setOfferForDev('mecha', { sats: 50_000n, payTo: maker.address });
        chooseWrapper('mecha');
        app = boot();
        await flush();
        people(100);
        expect($<HTMLButtonElement>('.people-inc').disabled).toBe(true);
        feeOff();
        expect($('.price-note').textContent).toBe(t('people.price.once', { price: '500' }));
        submit();
        const read = $('.confirm-step');
        const shown = (): number => all('.confirm-list .confirm-row:not(.confirm-total)', read).length;
        const price = t('people.confirm.price', { price: '500', all: formatXec(100n * 1000n + 50_000n, 'en') });
        expect(shown()).toBe(10);
        expect($('.confirm-price').textContent).toBe(price);
        for (const [n, after] of [[25, 35], [25, 60], [25, 85], [15, 100]] as const) {
            buttonByText(read, t('sent.group.more', { n })).click();
            expect(shown()).toBe(after);
            expect($('.confirm-price').textContent).toBe(price);
        }
        expect([...read.querySelectorAll('button')].some(b => b.textContent === t('sent.group.more', { n: 25 }))).toBe(false);
    });
});

describe('the funding screen of 100: one payment for the whole package', () => {
    async function made(n: number, how: 'one' | 'each', chain = createDemoChain()): Promise<void> {
        app = boot(chain);
        await flush();
        people(n);
        feeOff();
        mode(how).click();
        await confirmBatch();
    }
    const save = async (): Promise<void> => {
        buttonByText(app!.root, t(getBatch()!.kind === 'links' ? 'batch.save.copy' : 'link.copy')).click();
        await flush();
    };
    const blocks = (): HTMLElement[] => all('.batch-pay');
    const btn = (block: HTMLElement): HTMLButtonElement => block.querySelector<HTMLButtonElement>('button.btn-primary')!;
    const giver = '76a914' + '11'.repeat(20) + '88ac';
    let txSeq = 0;
    /** One transaction paying `gifts` (after `head`, before the change), as a wallet sends one request. Returns its outputs. */
    function payOnce(chain: DemoChain, gifts: readonly BatchGift[], head: { sats: bigint; script: string }[] = [], tail: { sats: bigint; script: string }[] = []): number {
        const txid = (++txSeq).toString(16).padStart(64, 'e');
        const tx = { inputs: [giver], outputs: [...head, ...gifts.map(g => ({ sats: g.sats, script: g.place.script })), ...tail, { sats: 9_999n, script: giver }], height: 900_000 };
        gifts.forEach((g, i) => chain.fund(g.place.address, g.sats, { tx, height: 900_000, txid, outIdx: head.length + i }));
        return tx.outputs.length;
    }

    it('100 gifts on one link: one block, one request for all 100 in order, one lock; no QR and no app (said why); a top-up of the one left out', async () => {
        stubClipboard();
        const opened = opens();
        const chain = createDemoChain();
        await made(100, 'one', chain);
        const b = getBatch()!;
        expect(decodeFragment(b.link!.slice(b.link!.indexOf('#')))!.count).toBe(100);
        expect(blocks()).toHaveLength(0);
        expect(text()).toContain(t('batch.step2.body', { n: 100, total: formatXec(100_000n, 'en') }));
        expect(all<HTMLButtonElement>('button').filter(x => x.textContent === t('batch.skip') && visible(x))).toHaveLength(0);
        expect(all<HTMLButtonElement>('button').some(x => x.textContent === t('created.fund.qr'))).toBe(false);
        // The token step has app buttons of its own (requests of up to 18): not the one long request.
        expect(all<HTMLButtonElement>('button').some(x => x.textContent === t('created.fund.app') && x.closest('.batch-tok-pay') === null)).toBe(false);
        expect(visible($('.batch-noqr'))).toBe(true);
        expect(visible($('.batch-webonly'))).toBe(true);
        const web = buttonByText(app!.root, t('created.fund.web'));
        expect(web.disabled).toBe(true);
        await save();
        const want = batchFundLinks({ gifts: b.gifts.map(g => ({ place: g.place, sats: g.sats })) });
        expect(want.bip21.split('&addr=')).toHaveLength(100);
        // In order: gift k is the k-th address of the request.
        expect(want.bip21.split('&addr=').map(x => x.split('?')[0]!.split('&')[0]!.replace(/^ecash:/, ''))).toEqual(b.gifts.map(g => g.place.address.replace(/^ecash:/, '')));
        expect(roadsOf(want)).toEqual({ qr: false, app: false });
        web.click();
        expect(opened).toEqual([want.web]);
        web.click();
        expect(opened).toHaveLength(1);
        expect(text()).toContain(t('batch.fund.again'));
        // The payment arrives with gift 77 left out: only that gift is asked for.
        payOnce(chain, b.gifts.filter((_, i) => i !== 76));
        await until(() => !$('.batch-topup').hidden, 15_000);
        expect($('.batch-topup').textContent).toContain(t('batch.topup.body', { n: 1 }));
        buttonByText($('.batch-topup'), t('created.fund.web')).click();
        expect(opened[1]).toContain(b.gifts[76]!.place.address.slice(6));
        expect(b.gifts.filter((_, i) => i !== 76).some(g => opened[1]!.includes(g.place.address.slice(6)))).toBe(false);
        chain.fund(b.gifts[76]!.place.address, b.gifts[76]!.sats);
        await until(() => text().includes(t('batch.status.all', { n: 100 })), 15_000);
        expect($('.batch-topup').hidden).toBe(true);
        expect(loadSent()).toHaveLength(100);
        expect(loadSent().filter(k => k.part !== undefined).map(k => k.part).sort()).toEqual(Array.from({ length: 100 }, (_, i) => `${i + 1}/100`).sort());
    }, 60_000);

    it('100 gifts in the paid wrapper: one request with the 0x12 marker and the price once; sent so (103 outputs) the screen sees it paid, and the gifts dress on the receiver', async () => {
        stubClipboard();
        const opened = opens();
        const maker = plainGift(new Uint8Array(16).fill(9));
        const offer = { sats: 50_000n, payTo: maker.address };
        setOfferForDev('mecha', offer);
        chooseWrapper('mecha');
        const chain = createDemoChain();
        await made(100, 'one', chain);
        const b = getBatch()!;
        expect(blocks()).toHaveLength(0);
        expect(text()).toContain(t('batch.total.price', { gifts: formatXec(100_000n, 'en'), price: '500' }));
        await save();
        buttonByText(app!.root, t('created.fund.web')).click();
        const want = batchFundLinks({ gifts: b.gifts.map(g => ({ place: g.place, sats: g.sats })), paid: { wrapper: 'mecha', offer } });
        expect(opened).toEqual([want.web]);
        expect(want.bip21).toContain(`&op_return_raw=${stampAllOpReturnRaw('mecha')}&`);
        expect(want.bip21.match(new RegExp(maker.address.slice(6), 'g'))).toHaveLength(1);
        const outs = payOnce(chain, b.gifts, [{ sats: 0n, script: '6a' + stampAllOpReturnRaw('mecha') }], [{ sats: offer.sats, script: maker.place.script }]);
        expect(outs).toBe(STAMP_ALL_MAX_OUTPUTS);
        await until(() => text().includes(t('batch.status.all', { n: 100 })), 15_000);
        await until(() => !$('.state-block .batch-stamp').hidden, 15_000);
        expect($('.state-block .batch-stamp').textContent).toBe(t('created.stamp.paid'));
        const frag = b.link!.slice(b.link!.indexOf('#'));
        app!.stop();
        app = null;
        resetPage('en');
        setOfferForDev('mecha', offer);
        history.replaceState(null, '', '/' + frag);
        app = boot(chain);
        await until(() => document.documentElement.dataset.wears === 'mecha', 15_000);
    }, 60_000);

    it('the split at 100: twelve payments of up to nine, each its own request; locked while the long request may still land', async () => {
        stubClipboard();
        const opened = opens();
        const chain = createDemoChain();
        await made(100, 'each', chain);
        const b = getBatch()!;
        await save();
        const split = buttonByText(app!.root, t('batch.split'));
        // After a clean read, with no wallet opened: one press splits.
        await until(() => !split.disabled, 15_000);
        // Once the long request is opened, the split waits again (the guard against paying twice).
        buttonByText(app!.root, t('created.fund.web')).click();
        expect(opened).toHaveLength(1);
        expect(split.disabled).toBe(true);
        expect(visible($('.batch-split .warning'))).toBe(true);
        expect(visible($('.batch-split .btn-reason'))).toBe(true);
        // The same at a fresh screen where no wallet was opened.
        app!.stop();
        app = null;
        resetPage('en');
        opened.length = 0;
        await made(100, 'each');
        const c = getBatch()!;
        await save();
        await until(() => !buttonByText(app!.root, t('batch.split')).disabled, 15_000);
        buttonByText(app!.root, t('batch.split')).click();
        await flush();
        const sizes = paymentSizes(100, 9);
        expect(sizes).toEqual([9, 9, 9, 9, 8, 8, 8, 8, 8, 8, 8, 8]);
        expect(blocks()).toHaveLength(12);
        let from = 0;
        for (const [p, x] of blocks().entries()) {
            btn(x).click();
            expect(opened[p]).toBe(batchFundLinks({ gifts: c.gifts.slice(from, from + sizes[p]!).map(g => ({ place: g.place, sats: g.sats })) }).web);
            from += sizes[p]!;
        }
        expect(b.split).toBeUndefined();
        expect(c.split).toBe(true);
    }, 60_000);

    it('on a phone, a free wrapper, where the app cannot take a request this long: the split is the first button, with no cost line; at 45 it is not', async () => {
        stubClipboard();
        phone();
        await made(100, 'one');
        expect($('.batch-split button').classList.contains('btn-primary')).toBe(true);
        expect(app!.root.querySelector('.batch-split-cost')).toBeNull();
        app!.stop();
        app = null;
        resetPage('en');
        phone();
        await made(45, 'one');
        expect(all<HTMLButtonElement>('button').some(x => x.textContent === t('created.fund.app') && x.closest('.batch-tok-pay') === null)).toBe(true);
        expect($('.batch-split button').classList.contains('btn-primary')).toBe(false);
    }, 60_000);

    it('on a phone, a paid wrapper at 100: the split stays second, its cost is said (12 payments, 12 prices), and one press does not split; two do', async () => {
        stubClipboard();
        phone();
        const realNow = Date.now.bind(Date);
        let skew = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew);
        const maker = plainGift(new Uint8Array(16).fill(9));
        setOfferForDev('mecha', { sats: 500_000n, payTo: maker.address });
        chooseWrapper('mecha');
        await made(100, 'one');
        await save();
        const split = buttonByText(app!.root, t('batch.split'));
        expect(split.classList.contains('btn-primary')).toBe(false);
        expect(buttonByText(app!.root, t('created.fund.web')).classList.contains('btn-primary')).toBe(true);
        // Said before any wallet was opened, right above the button; the warning about a wallet tab is not.
        const cost = $('.batch-split-cost');
        expect(visible(cost)).toBe(true);
        expect(cost.nextElementSibling).toBe(split);
        expect(cost.textContent).toBe(t('batch.split.cost', { k: 12, sum: formatXec(12n * 500_000n, 'en'), once: formatXec(500_000n, 'en') }));
        expect(cost.textContent).toContain('60,000');
        expect(visible($('.batch-split .warning'))).toBe(false);
        await until(() => !split.disabled, 15_000);
        split.click();
        await flush();
        expect(blocks()).toHaveLength(0);
        expect(getBatch()!.split).toBeUndefined();
        expect(split.textContent).toBe(t('batch.split.sure.paid', { k: 12 }));
        // Too soon: a quick double tap is one press.
        skew += 300;
        split.click();
        await flush();
        expect(blocks()).toHaveLength(0);
        skew += 1_000;
        split.click();
        await flush();
        expect(getBatch()!.split).toBe(true);
        expect(blocks()).toHaveLength(12);
    }, 60_000);

    it('a paid wrapper at 100 on a computer: the cost of a split is said too', async () => {
        stubClipboard();
        const maker = plainGift(new Uint8Array(16).fill(9));
        setOfferForDev('mecha', { sats: 50_000n, payTo: maker.address });
        chooseWrapper('mecha');
        await made(100, 'one');
        await save();
        expect(visible($('.batch-split-cost'))).toBe(true);
        expect($('.batch-split-cost').textContent).toBe(t('batch.split.cost', { k: 12, sum: '6,000', once: '500' }));
        expect(buttonByText(app!.root, t('batch.split')).classList.contains('btn-primary')).toBe(false);
    }, 60_000);

    it('a token to 100 gifts: six requests of 17 or 16, all locked until every gift holds its XEC', async () => {
        stubClipboard();
        const opened = opens();
        const ID = 'cd'.repeat(32);
        const chain = createDemoChain();
        await made(100, 'each', chain);
        const b = getBatch()!;
        chain.describe(ID, { name: 'Coupon', ticker: 'CPN', decimals: 2 });
        await save();
        const step = $('#f-btok-id').closest('details')!;
        type($<HTMLInputElement>('#f-btok-id'), ID);
        type($<HTMLInputElement>('#f-btok-qty'), '2');
        await until(() => step.textContent!.includes('CPN'));
        const sizes = paymentSizes(100, 18);
        expect(sizes).toEqual([17, 17, 17, 17, 16, 16]);
        const rows = all('.batch-tok-pay', step);
        const starts = sizes.map((_, i) => sizes.slice(0, i).reduce((a, s) => a + s, 0));
        expect(rows.map(r => r.querySelector('.label')!.textContent)).toEqual(sizes.map((s, i) => t('batch.pay.title', { i: i + 1, k: 6, from: starts[i]! + 1, to: starts[i]! + s })));
        const tok = (r: HTMLElement, i: number): HTMLButtonElement => buttonByText(r, t('batch.tok.open', { n: sizes[i]! }));
        payOnce(chain, b.gifts.slice(0, 99));
        await until(() => text().includes(t('batch.status.some', { k: 99, n: 100 })), 15_000);
        rows.forEach((r, i) => expect(tok(r, i).disabled).toBe(true));
        chain.fund(b.gifts[99]!.place.address, b.gifts[99]!.sats);
        await until(() => rows.every((r, i) => !tok(r, i).disabled), 15_000);
        tok(rows[5]!, 5).click();
        expect(opened).toEqual([batchTokenFundLinks({ gifts: b.gifts.slice(84, 100).map(g => ({ place: g.place, qty: '2' })), tokenId: ID }).web]);
    }, 60_000);

    it('where the app button goes: a request of 10 XEC gifts hides it from about 86–90 gifts (6,000 characters)', () => {
        const maker = plainGift(new Uint8Array(16).fill(9));
        const offer = { sats: 50_000n, payTo: maker.address };
        const secret = new Uint8Array(16).fill(61);
        const first = (paid: boolean): number => {
            for (let n = 2; n <= 100; n++) {
                const gifts = Array.from({ length: n }, (_, i) => ({ place: plainGift(secret, i).place, sats: 1_000n }));
                const l = batchFundLinks({ gifts, ...(paid ? { paid: { wrapper: 'mecha', offer } } : {}) });
                if (!roadsOf(l).app) return n;
            }
            return 101;
        };
        const free = first(false);
        const paid = first(true);
        expect(free).toBeGreaterThanOrEqual(84);
        expect(free).toBeLessThanOrEqual(90);
        expect(paid).toBeGreaterThanOrEqual(84);
        expect(paid).toBeLessThanOrEqual(free);
        expect(APP_URI_MAX).toBe(6000);
    });
});

describe('the receiver of one link for 100 gifts', () => {
    const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
    function openAt(frag: string, chain: DemoChain): Booted {
        history.replaceState(null, '', '/' + frag);
        app = boot(chain);
        return app;
    }
    function shared100(chain: DemoChain, n = 100) {
        const secret = newSecret();
        const keys = Array.from({ length: n + 1 }, (_, i) => plainGift(secret, i));
        keys.slice(0, n).forEach((k, i) => chain.fund(k.address, 2_000n + BigInt(i) * 100n));
        // A place past the count holds money too: the page must never look there.
        chain.fund(keys[n]!.address, 99_900n);
        const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, count: n, showAmount: true }, location.origin);
        return { keys, frag: url.slice(url.indexOf('#')) };
    }
    const pillSays = (a: Booted): string | null => {
        const p = main(a).querySelector('.sbar') as HTMLElement | null;
        return p && !p.hidden ? (p.querySelector('.sbar-words')!.textContent ?? '') : null;
    };

    it('reads exactly the 100 places, never more than four reads in flight; opens one as soon as it is found ("at least"), then says 100 of 100', async () => {
        const chain = createDemoChain();
        const l = shared100(chain);
        const real = chain.read.bind(chain);
        const asked: string[] = [];
        let open = 3;
        let inFlight = 0;
        let most = 0;
        let release: () => void = () => {};
        const gate = new Promise<void>(r => (release = r));
        chain.read = async (address: string) => {
            const again = asked.includes(address);
            asked.push(address);
            inFlight++;
            most = Math.max(most, inFlight);
            try {
                if (!again && open-- <= 0) await gate;
                await new Promise(r => setTimeout(r, 1));
                return await real(address);
            } finally {
                inFlight--;
            }
        };
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(asked.length).toBeLessThan(100);
        expect(pillSays(a)).toBe(t('pkg.bar.left.least', { k: 1 }));
        release();
        await until(() => pillSays(a) === t('pkg.many.left.short', { k: 100, n: 100 }), 30_000);
        expect(new Set(asked)).toEqual(new Set(l.keys.slice(0, 100).map(k => k.address)));
        expect(asked).not.toContain(l.keys[100]!.address);
        // A few at a time: observed 4 in flight at most (the link's reader runs 3; the 4th is assumed to be the opened gift's own read).
        expect(most).toBeLessThanOrEqual(4);
        main(a).querySelector<HTMLButtonElement>('.sbar-more')!.click();
        await flush();
        expect(document.querySelectorAll('.sbl-row')).toHaveLength(9);
        const more = document.querySelector<HTMLButtonElement>('.sbl-more')!;
        expect(more.textContent).toBe(t('pkg.bar.list.more', { n: 91 }));
        more.click();
        expect(document.querySelectorAll('.sbl-row')).toHaveLength(100);
        expect([...document.querySelectorAll('.sbl-n')].at(-1)!.textContent).toBe('100/100');
    }, 60_000);

    it('the gift opened is one by chance among the 100, not the first', async () => {
        const amounts = new Set<string>();
        for (let round = 0; round < 6; round++) {
            const chain = createDemoChain();
            const l = shared100(chain);
            const a = openAt(l.frag, chain);
            await until(() => main(a).querySelector('.tap') !== null);
            await flush();
            if (round === 0) {
                const before = main(a).querySelector('.sbar')?.textContent ?? '';
                setLang('de');
                await flush(12);
                setLang('en');
                await flush(12);
                expect(main(a).querySelector('.tap')).not.toBeNull();
                expect(main(a).querySelector('.sbar')?.textContent ?? '').toBe(before);
            }
            (main(a).querySelector('.tap') as HTMLButtonElement).click();
            await flush();
            amounts.add(main(a).querySelector('.amount-block')!.textContent ?? '');
            a.stop();
            app = null;
            resetPage('en');
        }
        expect(amounts.size).toBeGreaterThan(1);
    }, 60_000);

    it('the gift drawn, taken while it is looked at: another still there takes its place, found by reading a few, never the whole link', async () => {
        const chain = createDemoChain();
        const l = shared100(chain);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        (main(a).querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        const figure = (): string => main(a).querySelector('.amount-block .amount')?.textContent ?? '';
        const shownAmount = figure();
        const slot = Array.from({ length: 100 }, (_, i) => i).find(i => shownAmount === formatXec(2_000n + BigInt(i) * 100n, 'en'))!;
        expect(slot).toBeGreaterThanOrEqual(0);
        const reads = vi.spyOn(chain, 'read');
        chain.steal(l.keys[slot]!.address);
        await until(() => figure() !== '' && figure() !== shownAmount);
        expect(main(a).textContent).toContain(t('pkg.many.switched', { amount: figure() }));
        expect(new Set(reads.mock.calls.map(c => c[0])).size).toBeLessThanOrEqual(5);
    }, 60_000);

    it('before its time, a timed link of 100: the waiting screen reads exactly the 100 places of the count, never a 101st', async () => {
        setTimedGiftsForTests(true);
        try {
            const chain = createDemoChain({ delayMs: 2 });
            const now = T_2027 - 3 * 86400;
            chain.setClock(Array.from({ length: 11 }, (_, i) => now - (10 - i) * 600), 900_000);
            setClockSource(async () => (await chain.chainTime()).time);
            const secret = newSecret();
            const at = (i: number) => lockedPlace(deriveKey(secret, i), T_2027);
            for (let i = 0; i < 101; i++) chain.fund(at(i).address, FLOOR_SATS * 2n);
            const read = vi.spyOn(chain, 'read');
            const url = encodeLink({ version: 1, secret, wrapper: 'snowbox', many: true, count: 100, opensAt: T_2027 }, location.origin);
            const a = openAt(url.slice(url.indexOf('#')), chain);
            await until(() => main(a).querySelector('.screen-timed') !== null && pillSays(a) === t('pkg.many.left.short', { k: 100, n: 100 }), 30_000);
            const asked = new Set(read.mock.calls.map(c => String(c[0])));
            expect(asked.has(at(100).address)).toBe(false);
            for (let i = 0; i < 100; i++) expect(asked.has(at(i).address)).toBe(true);
        } finally {
            setTimedGiftsForTests(null);
            setClockSource(null);
        }
    }, 60_000);
});

describe('gifts sent: a group of 100', () => {
    it('one group titled 100, shown nine rows at a time (eleven presses to reach 100), reading only rows shown, then "k of 100"', async () => {
        const chain = createDemoChain();
        const at = Date.now() - 60_000;
        const keys = Array.from({ length: 100 }, (_, i) => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 8 : i))));
        expect(rememberSentMany(keys.map((k, i) => ({ address: k.address, at: at + i, wrapper: 'lixi', sats: '2000', part: `${i + 1}/100` })))).toBe(true);
        for (const k of keys) chain.fund(k.address, 2_000n);
        chain.steal(keys[0]!.address);
        const read = vi.spyOn(chain, 'read');
        const asked = (): Set<string> => new Set(read.mock.calls.map(c => String(c[0])));
        app = boot(chain, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        const group = $('.sent-group');
        expect(all('.sent-group')).toHaveLength(1);
        expect(group.textContent).toContain(t('sent.group.title', { n: 100 }));
        expect(all('.sent-row').length).toBe(9);
        expect(all('.label.sent-row-n').map(x => x.textContent)).toEqual(Array.from({ length: 9 }, (_, i) => `${i + 1}/100`));
        await until(() => group.textContent!.includes(t('sent.group.left.least', { k: 8, n: 100 })));
        expect(asked()).toEqual(new Set(keys.slice(0, 9).map(k => k.address)));
        const more = group.querySelector<HTMLButtonElement>('.sent-more') ?? buttonByText(group, t('sent.group.more', { n: 9 }));
        let presses = 0;
        while (!more.hidden) {
            more.click();
            presses++;
            const shown = Math.min(9 + 9 * presses, 100);
            expect(all('.sent-row').length).toBe(shown);
            // Only the rows shown are ever asked about (rows already read may be walked again from what is kept).
            await until(() => asked().size === shown);
            expect([...asked()].every(a => keys.slice(0, shown).some(k => k.address === a))).toBe(true);
        }
        expect(presses).toBe(11);
        expect(all('.label.sent-row-n').at(-1)!.textContent).toBe('100/100');
        await until(() => group.textContent!.includes(t('sent.group.left', { k: 99, n: 100 })));
        expect(asked()).toEqual(new Set(keys.map(k => k.address)));
        expect(asked().has(keys[0]!.address)).toBe(true);
    }, 60_000);
});
