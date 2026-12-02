/*
 * More than nine gifts in one package (up to 45, only without a riddle; owner, 2 Dec 2026): the create step and its
 * riddle cap, the funding screen in payments of up to nine, the receiver of one link for all, and the list of gifts sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { FLOOR_SATS, batchFundLinks, batchTokenFundLinks, createDemoChain, decodeFragment, deriveKey, encodeLink, formatXec, lockedPlace, newSecret, paymentSizes, setTimedGiftsForTests, stampOpReturnRaw } from '../core';
import type { DemoChain, PackageState } from '../core';
import { setLang, t } from '../i18n';
import { WRAPPERS, setOfferForDev } from '../wrappers';
import { getBatch } from './session';
import { chooseWrapper, draft } from './draft';
import { SENT_MAX, loadSent, partOf, rememberSent } from './kept';
import { barRows, giftBar } from './barFeed';
import { prepareDemo } from './demo';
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
function riddleOn(): void {
    const box = $<HTMLInputElement>('#f-riddle');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
}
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

describe('the create step: up to 45 gifts, nine with a riddle', () => {
    it('with a riddle the rows stop at nine and say why; without one they go on to 45', async () => {
        app = boot();
        await flush();
        people(2);
        riddleOn();
        for (let i = 0; i < 12; i++) $<HTMLButtonElement>('.people-inc').click();
        expect(all('.people-row').length).toBe(9);
        expect($<HTMLButtonElement>('.people-inc').disabled).toBe(true);
        expect($('.people-lead').textContent).toBe(t('people.lead', { max: 9 }));
        expect(visible($('.people-cap-note'))).toBe(true);
        expect($('.people-cap-note').textContent).toBe(t('people.riddle.max', { max: 9 }));
        // The riddle off: the rows may grow again, and the reason goes.
        const box = $<HTMLInputElement>('#f-riddle');
        box.checked = false;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        expect($<HTMLButtonElement>('.people-inc').disabled).toBe(false);
        expect($('.people-cap-note').hidden).toBe(true);
        expect($('.people-lead').textContent).toBe(t('people.lead', { max: 45 }));
    });

    it('a riddle asked for with more than nine rows is refused, with the rows to remove, and the caret goes to the rows', async () => {
        app = boot();
        await flush();
        people(12);
        // Through the option's own button, and through its box.
        $<HTMLButtonElement>('.opt-btn[data-opt="riddle"]').click();
        expect($<HTMLInputElement>('#f-riddle').checked).toBe(false);
        expect(draft.riddleOn).toBe(false);
        expect($('.riddle-cap').hidden).toBe(false);
        expect($('.riddle-cap').textContent).toBe(t('people.riddle.remove', { max: 9, k: 3 }));
        expect($('.riddle-cap').closest('details')).toBeNull();
        expect(document.activeElement).toBe(all('.people-name').pop());
        expect($('.opt-panel[data-opt="riddle"]').hidden).toBe(true);
        riddleOn();
        expect(draft.riddleOn).toBe(false);
        // Down to nine: the riddle may be had.
        while (all('.people-row').length > 9) all<HTMLButtonElement>('.people-remove').pop()!.click();
        riddleOn();
        expect(draft.riddleOn).toBe(true);
        expect($('.riddle-cap').hidden).toBe(true);
    });

    it('a riddle that stands beside more than nine rows (however it came to be) cannot be made, and says why', async () => {
        app = boot();
        await flush();
        people(3);
        riddleOn();
        type($<HTMLInputElement>('#f-riddle-q'), 'Who?');
        type($<HTMLInputElement>('#f-riddle-a'), 'cat');
        type($<HTMLInputElement>('#f-riddle-a2'), 'cat');
        expect($<HTMLButtonElement>('button[type=submit]').disabled).toBe(false);
        // Rows put there behind the form's back (an old draft, a bug): the form refuses them.
        for (let i = 0; i < 9; i++) draft.people.push({ name: '', amount: '10', answer: '' });
        $<HTMLButtonElement>('.people-inc').disabled = false;
        type(all<HTMLInputElement>('.people-amount')[0]!, '10');
        expect($<HTMLButtonElement>('button[type=submit]').disabled).toBe(true);
        expect($('#f-why').textContent).toContain(t('people.riddle.remove', { max: 9, k: 3 }));
        submit();
        await flush();
        expect(app.root.querySelector('.confirm-step')).toBeNull();
        expect(getBatch()).toBeNull();
    });

    it('more than 45 rows (however they came to be) are never made: the press says it failed and nothing is held', async () => {
        app = boot();
        await flush();
        people(45);
        feeOff();
        draft.people.push({ name: '', amount: '10', answer: '' });
        type(all<HTMLInputElement>('.people-amount')[0]!, '10');
        submit();
        const hold = buttonByText(app.root, t('create.confirm.hold'));
        hold.click();
        hold.click();
        await until(() => text().includes(t('create.error')));
        expect(getBatch()).toBeNull();
    });

    it('a paid wrapper above nine gifts: its price once in each payment, said in figures before and in the read-back', async () => {
        const maker = plainGift(new Uint8Array(16).fill(9));
        setOfferForDev('mecha', { sats: 50_000n, payTo: maker.address });
        chooseWrapper('mecha');
        app = boot();
        await flush();
        people(45);
        feeOff();
        expect($('.price-note').textContent).toBe(t('people.price.per', { price: '500', k: 5, all: '2,500' }));
        expect($('.people-pays').textContent).toBe(t('people.pays', { n: 45, k: 5 }));
        submit();
        const read = $('.confirm-step');
        expect(read.textContent).toContain(t('people.pays', { n: 45, k: 5 }));
        expect(read.textContent).toContain(t('people.price.per', { price: '500', k: 5, all: '2,500' }));
        // The read-back stays a list, one line for each gift.
        expect(all('.confirm-list .confirm-row:not(.confirm-total)', read).length).toBe(45);
        // Nine gifts: one payment, said as it always was.
        resetPage('en');
        app.stop();
        setOfferForDev('mecha', { sats: 50_000n, payTo: maker.address });
        chooseWrapper('mecha');
        app = boot();
        await flush();
        people(9);
        expect($('.price-note').textContent).toBe(t('people.price.once', { price: '500' }));
        expect($('.people-pays').hidden).toBe(true);
    });
});

describe('the funding screen: one block for each payment of up to nine', () => {
    async function made(n: number, how: 'one' | 'each', chain = createDemoChain()): Promise<void> {
        app = boot(chain);
        await flush();
        people(n);
        feeOff();
        mode(how).click();
        await confirmBatch();
    }
    const blocks = (): HTMLElement[] => all('.batch-pay');
    /** A block's own button: the first press button (its text changes when it asks first), or the others by text. */
    const btn = (block: HTMLElement, key: Parameters<typeof t>[0]): HTMLButtonElement => (key === 'created.fund.web' ? block.querySelector<HTMLButtonElement>('button.btn-primary')! : buttonByText(block, t(key)));

    it('one link for 12: the link says its count, two blocks of six, no funding without saving, each block its own request, lock and warning', async () => {
        const clip = stubClipboard();
        const opened = opens();
        const chain = createDemoChain();
        const watch = vi.spyOn(chain, 'watch');
        await made(12, 'one', chain);
        const b = getBatch()!;
        expect(b.kind).toBe('open');
        const link = decodeFragment(b.link!.slice(b.link!.indexOf('#')))!;
        expect(link.count).toBe(12);
        b.gifts.forEach((g, i) => expect(g.place.address).toBe(plainGift(link.secret, i).address));
        expect(all('.step-title').map(x => x.textContent)).toContain(t('batch.step2.title.per', { k: 2 }));
        expect(text()).toContain(t('batch.step2.body.per', { n: 12, k: 2, total: '120' }));
        expect(blocks().length).toBe(2);
        expect(blocks().map(x => x.querySelector('.batch-pay-title')!.textContent)).toEqual([t('batch.pay.title', { i: 1, k: 2, from: 1, to: 6 }), t('batch.pay.title', { i: 2, k: 2, from: 7, to: 12 })]);
        // "Fund without saving" is not offered: the link must be saved first.
        expect(all<HTMLButtonElement>('button').filter(x => x.textContent === t('batch.skip') && visible(x))).toHaveLength(0);
        for (const x of blocks()) expect(btn(x, 'created.fund.web').disabled).toBe(true);
        // One socket for the first gift of each payment.
        expect(watch.mock.calls.some(c => Array.isArray(c[0]) && (c[0] as string[]).join() === [b.gifts[0]!, b.gifts[6]!].map(g => g.place.address).join())).toBe(true);
        buttonByText(app!.root, t('link.copy')).click();
        await flush();
        expect(clip.written[0]).toBe(b.link);
        const [one, two] = blocks() as [HTMLElement, HTMLElement];
        expect(btn(one, 'created.fund.web').disabled).toBe(false);
        // Each block's request names its own six gifts and nothing else.
        const want = paymentSizes(12).map((_, p) => batchFundLinks({ gifts: b.gifts.slice(p * 6, p * 6 + 6).map(g => ({ place: g.place, sats: g.sats })) }));
        btn(one, 'created.fund.web').click();
        expect(opened).toEqual([want[0]!.web]);
        expect(want[0]!.bip21).toContain(b.gifts[0]!.place.address.slice(6));
        expect(want[0]!.bip21).not.toContain(b.gifts[6]!.place.address.slice(6));
        // A second press of the same block asks first; the other block does not.
        btn(one, 'created.fund.web').click();
        expect(opened.length).toBe(1);
        expect(visible(one.querySelector('.warning')!)).toBe(true);
        expect(two.querySelector('.warning')!.closest('[hidden]')).not.toBeNull();
        btn(two, 'created.fund.web').click();
        expect(opened).toEqual([want[0]!.web, want[1]!.web]);
        // The first payment arrives: only its block is locked, with its own "do not send again".
        for (const g of b.gifts.slice(0, 6)) app!.chain.fund(g.place.address, g.sats);
        await until(() => text().includes(t('batch.status.some', { k: 6, n: 12 })));
        expect(btn(one, 'created.fund.web').disabled).toBe(true);
        expect(text()).toContain(t('batch.pay.done'));
        expect(btn(two, 'created.fund.web').disabled).toBe(false);
        // The second arrives with one gift left out: the top-up is in its block, for that gift alone.
        for (const g of b.gifts.slice(6, 11)) app!.chain.fund(g.place.address, g.sats);
        await until(() => !two.querySelector<HTMLElement>('.batch-topup')!.hidden, 8000);
        expect(one.querySelector<HTMLElement>('.batch-topup')!.hidden).toBe(true);
        expect(two.textContent).toContain(t('batch.fund.partial'));
        expect(two.querySelector('.batch-topup')!.textContent).toContain(t('batch.topup.body', { n: 1 }));
        buttonByText(two.querySelector('.batch-topup') as HTMLElement, t('created.fund.web')).click();
        expect(opened[2]).toContain(b.gifts[11]!.place.address.slice(6));
        expect(opened[2]).not.toContain(b.gifts[10]!.place.address.slice(6));
        app!.chain.fund(b.gifts[11]!.place.address, b.gifts[11]!.sats);
        await until(() => text().includes(t('batch.status.all', { n: 12 })));
        expect(two.querySelector<HTMLElement>('.batch-topup')!.hidden).toBe(true);
        // Every gift recorded with its two-digit place.
        expect(loadSent().map(s => s.part).sort((a, c) => partOf(a)!.k - partOf(c)!.k)).toEqual(Array.from({ length: 12 }, (_, i) => `${i + 1}/12`));
    });

    it('45 gifts in the paid wrapper: five payments of nine, each with the price and its own marker; the total says five prices', async () => {
        stubClipboard();
        const opened = opens();
        const maker = plainGift(new Uint8Array(16).fill(9));
        const offer = { sats: 50_000n, payTo: maker.address };
        setOfferForDev('mecha', offer);
        chooseWrapper('mecha');
        await made(45, 'each');
        const b = getBatch()!;
        expect(b.gifts.length).toBe(45);
        expect(b.gifts.every(g => g.link !== undefined && decodeFragment(g.link.slice(g.link.indexOf('#')))!.count === undefined)).toBe(true);
        expect(blocks().length).toBe(5);
        expect($('.amount-block').textContent).toContain(formatXec(45n * 1000n + 5n * 50_000n, 'en'));
        expect(text()).toContain(t('batch.total.price.per', { gifts: '450', price: '500', k: 5, all: '2,500' }));
        // Each block says its own sum: nine gifts and the price.
        for (const x of blocks()) expect(x.querySelector('.batch-pay-sum')!.textContent).toBe(`${formatXec(9n * 1000n + 50_000n, 'en')} XEC`);
        buttonByText(app!.root, t('batch.save.copy')).click();
        await flush();
        for (const [p, x] of blocks().entries()) {
            btn(x, 'created.fund.web').click();
            const want = batchFundLinks({ gifts: b.gifts.slice(p * 9, p * 9 + 9).map(g => ({ place: g.place, sats: g.sats })), paid: { wrapper: 'mecha', offer } });
            expect(opened[p]).toBe(want.web);
            expect(want.bip21.match(/op_return_raw=/g)!.length).toBe(1);
            expect(want.bip21.match(new RegExp(maker.address.slice(6), 'g'))!.length).toBe(1);
            // Each block its own (hidden) word on whether its price was seen.
            expect(x.querySelector('.batch-stamp')).not.toBeNull();
        }
        expect(b.openedPays).toEqual([true, true, true, true, true]);
        expect(b.opened).toBe(false);
    });

    it('a token for each payment: offered for a block once its own gifts are funded, asked about before it is sent twice', async () => {
        stubClipboard();
        const opened = opens();
        const ID = 'ab'.repeat(32);
        await made(10, 'each');
        const b = getBatch()!;
        app!.chain.describe(ID, { name: 'Coupon', ticker: 'CPN', decimals: 2 });
        buttonByText(app!.root, t('batch.save.copy')).click();
        await flush();
        const step = $('#f-btok-id').closest('details')!;
        expect(step.textContent).toContain(t('batch.tok.body.per'));
        type($<HTMLInputElement>('#f-btok-id'), ID);
        type($<HTMLInputElement>('#f-btok-qty'), '2');
        await until(() => step.textContent!.includes('CPN'));
        const rows = all('.batch-tok-pay', step);
        expect(rows.length).toBe(2);
        const tok = (r: HTMLElement): HTMLButtonElement => buttonByText(r, t('batch.tok.open', { n: 5 }));
        expect(tok(rows[0]!).disabled).toBe(true);
        for (const g of b.gifts.slice(0, 5)) app!.chain.fund(g.place.address, g.sats);
        await until(() => !tok(rows[0]!).disabled);
        expect(tok(rows[1]!).disabled).toBe(true);
        tok(rows[0]!).click();
        expect(opened).toEqual([batchTokenFundLinks({ gifts: b.gifts.slice(0, 5).map(g => ({ place: g.place, qty: '2' })), tokenId: ID }).web]);
        tok(rows[0]!).click();
        expect(opened.length).toBe(1);
        expect(rows[0]!.textContent).toContain(t('batch.fund.again'));
        expect(b.tokenSentPays?.[0]).toBe(`${ID}|2`);
        expect(b.tokenSent).toBeUndefined();
    });

    it('a paid wrapper: each payment says for itself whether its price was seen (paid in one, left out of the other)', async () => {
        stubClipboard();
        const maker = plainGift(new Uint8Array(16).fill(9));
        const offer = { sats: 50_000n, payTo: maker.address };
        setOfferForDev('mecha', offer);
        chooseWrapper('mecha');
        await made(10, 'each');
        const b = getBatch()!;
        const p2pkh = (pkh: Uint8Array): string => '76a914' + [...pkh].map(x => x.toString(16).padStart(2, '0')).join('') + '88ac';
        // Payment 1: its first gift funded by a transaction that carries the marker and the price. Payment 2: no price.
        const first = b.gifts[0]!;
        app!.chain.fund(first.place.address, first.sats, { tx: { inputs: ['76a914' + '11'.repeat(20) + '88ac'], outputs: [{ sats: 0n, script: '6a' + stampOpReturnRaw('mecha', first.place.hash) }, { sats: first.sats, script: p2pkh(first.place.hash) }, { sats: offer.sats, script: p2pkh(maker.pkh) }] } });
        for (const g of b.gifts.slice(1)) app!.chain.fund(g.place.address, g.sats);
        const [one, two] = blocks() as [HTMLElement, HTMLElement];
        await until(() => !one.querySelector<HTMLElement>('.batch-stamp')!.hidden && !two.querySelector<HTMLElement>('.batch-stamp')!.hidden);
        expect(one.querySelector('.batch-stamp')!.textContent).toBe(t('created.stamp.paid'));
        expect(two.querySelector('.batch-stamp')!.textContent).toBe(t('batch.stamp.unpaid'));
        // Not also in the status block, where one payment's note stands.
        expect(app!.root.querySelector('.state-block .batch-stamp')).toBeNull();
    });

    it('two payments each with a gift left out: each block its own top-up; then only the unfunded are read, every fourth round all', async () => {
        stubClipboard();
        await made(12, 'each');
        const b = getBatch()!;
        expect(text()).toContain(t('batch.pay.lost'));
        // The screen's one more round soon after funding is first seen (a real 1500 ms timer) must have run, and its
        // reads come back, before the clock is faked: landing inside a counted round it would add reads to it.
        const realSet = globalThis.setTimeout;
        let followUps = 0;
        let followed = 0;
        const timers = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
            if (ms !== 1500) return realSet(fn, ms, ...rest);
            followUps++;
            return realSet(() => {
                fn();
                followed++;
            }, ms);
        }) as typeof setTimeout);
        const realRead = app!.chain.read.bind(app!.chain);
        let inFlight = 0;
        const reads = vi.spyOn(app!.chain, 'read').mockImplementation(async (address: string) => {
            inFlight++;
            try {
                return await realRead(address);
            } finally {
                inFlight--;
            }
        });
        for (const g of [...b.gifts.slice(0, 5), ...b.gifts.slice(6, 11)]) app!.chain.fund(g.place.address, g.sats);
        const [one, two] = blocks() as [HTMLElement, HTMLElement];
        await until(() => !one.querySelector<HTMLElement>('.batch-topup')!.hidden && !two.querySelector<HTMLElement>('.batch-topup')!.hidden, 8000);
        expect(one.querySelector('.batch-topup')!.textContent).toContain(t('batch.topup.body', { n: 1 }));
        expect(two.querySelector('.batch-topup')!.textContent).toContain(t('batch.topup.body', { n: 1 }));
        expect(followUps).toBeGreaterThan(0);
        await until(() => followed === followUps && inFlight === 0, 8000);
        await flush(6);
        expect(followed === followUps && inFlight === 0).toBe(true);
        timers.mockRestore();
        reads.mockRestore();
        const read = vi.spyOn(app!.chain, 'read');
        vi.useFakeTimers();
        try {
            // The screen's timer set again under the fake clock (as a return to the tab does), and its read let finish.
            document.dispatchEvent(new Event('visibilitychange'));
            await vi.advanceTimersByTimeAsync(100);
            const counts: number[] = [];
            for (let r = 0; r < 4; r++) {
                read.mockClear();
                await vi.advanceTimersByTimeAsync(20_100);
                counts.push(read.mock.calls.length);
                if (counts.at(-1) === 2) expect(new Set(read.mock.calls.map(c => String(c[0])))).toEqual(new Set([b.gifts[5]!, b.gifts[11]!].map(g => g.place.address)));
            }
            expect([...counts].sort((x, y) => x - y)).toEqual([2, 2, 2, 12]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('nine gifts are funded as they always were: one request, no blocks, "fund without saving" still offered', async () => {
        await made(9, 'one');
        expect(blocks()).toHaveLength(0);
        expect(all('.step-title').map(x => x.textContent)).toContain(t('batch.step2.title'));
        expect(visible(buttonByText(app!.root, t('batch.skip')))).toBe(true);
        expect(decodeFragment(getBatch()!.link!.slice(getBatch()!.link!.indexOf('#')))!.count).toBeUndefined();
    });
});

describe('the receiver of one link for 45 gifts', () => {
    const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
    function openAt(frag: string, chain: DemoChain): Booted {
        history.replaceState(null, '', '/' + frag);
        app = boot(chain);
        return app;
    }
    function shared45(chain: DemoChain, n = 45) {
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

    it('reads exactly the 45 places the count names, opens one as soon as it is found ("at least" until all are read), then says 45 of 45', async () => {
        const chain = createDemoChain();
        const l = shared45(chain);
        const real = chain.read.bind(chain);
        const asked: string[] = [];
        let open = 3;
        let release: () => void = () => {};
        const gate = new Promise<void>(r => (release = r));
        chain.read = async (address: string) => {
            // A place read once is answered at once (the gift's own screen reads its own place again).
            const again = asked.includes(address);
            asked.push(address);
            if (!again && open-- <= 0) await gate;
            return real(address);
        };
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        // Opened from the first reads: the rest are still being asked about, and the bar says "at least".
        expect(asked.length).toBeLessThan(45);
        expect(pillSays(a)).toBe(t('pkg.bar.left.least', { k: 1 }));
        release();
        await until(() => pillSays(a) === t('pkg.many.left.short', { k: 45, n: 45 }));
        expect(new Set(asked)).toEqual(new Set(l.keys.slice(0, 45).map(k => k.address)));
        expect(asked).not.toContain(l.keys[45]!.address);
        // The Details list of the bar holds every gift: nine first, then the other 36.
        main(a).querySelector<HTMLButtonElement>('.sbar-more')!.click();
        await flush();
        expect(document.querySelectorAll('.sbl-row')).toHaveLength(9);
        const more = document.querySelector<HTMLButtonElement>('.sbl-more')!;
        expect(more.textContent).toBe(t('pkg.bar.list.more', { n: 36 }));
        more.click();
        expect(document.querySelectorAll('.sbl-row')).toHaveLength(45);
        expect([...document.querySelectorAll('.sbl-n')].at(-1)!.textContent).toBe('45/45');
    });

    it('the gift opened is one by chance, not the first; drawn again (a change of language) it is the same gift', async () => {
        const amounts = new Set<string>();
        for (let round = 0; round < 6; round++) {
            const chain = createDemoChain();
            const l = shared45(chain);
            const a = openAt(l.frag, chain);
            await until(() => main(a).querySelector('.tap') !== null);
            await flush();
            const before = main(a).querySelector('.sbar')?.textContent ?? '';
            if (round === 0) {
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
    });

    it('the gift drawn by chance, taken by someone else while it is looked at: another gift still there takes its place, said with its amount; drawn again it is that gift', async () => {
        const chain = createDemoChain();
        const l = shared45(chain);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        (main(a).querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        // The figure alone: the block also shows the gift's address, whose digits could look like another amount.
        const figure = (): string => main(a).querySelector('.amount-block .amount')?.textContent ?? '';
        const shownAmount = figure();
        const slot = Array.from({ length: 45 }, (_, i) => i).find(i => shownAmount === formatXec(2_000n + BigInt(i) * 100n, 'en'))!;
        expect(slot).toBeGreaterThanOrEqual(0);
        const reads = vi.spyOn(chain, 'read');
        chain.steal(l.keys[slot]!.address);
        await until(() => figure() !== '' && figure() !== shownAmount);
        const next = figure();
        expect(main(a).textContent).toContain(t('pkg.many.switched', { amount: next }));
        // Found by reading a few gifts, never the whole link.
        expect(new Set(reads.mock.calls.map(c => c[0])).size).toBeLessThanOrEqual(5);
        setLang('de');
        await flush(12);
        setLang('en');
        await flush(12);
        // The same gift's screen, open: nothing was taken, and no slide is offered beside a gift that is there.
        await until(() => figure() !== '');
        expect(figure()).toBe(next);
        expect(main(a).querySelector('.tap')).toBeNull();
        expect(main(a).querySelector('.state-title')).toBeNull();
    });

    it('before its time, a timed link of 45: the waiting screen reads exactly the 45 places of the count, never a 46th', async () => {
        setTimedGiftsForTests(true);
        try {
            const chain = createDemoChain({ delayMs: 2 });
            const now = T_2027 - 3 * 86400;
            chain.setClock(Array.from({ length: 11 }, (_, i) => now - (10 - i) * 600), 900_000);
            setClockSource(async () => (await chain.chainTime()).time);
            const secret = newSecret();
            const at = (i: number) => lockedPlace(deriveKey(secret, i), T_2027);
            for (let i = 0; i < 46; i++) chain.fund(at(i).address, 2_000n);
            const read = vi.spyOn(chain, 'read');
            const url = encodeLink({ version: 1, secret, wrapper: 'snowbox', many: true, count: 45, opensAt: T_2027 }, location.origin);
            const a = openAt(url.slice(url.indexOf('#')), chain);
            await until(() => main(a).querySelector('.screen-timed') !== null && pillSays(a) === t('pkg.many.left.short', { k: 45, n: 45 }));
            const asked = new Set(read.mock.calls.map(c => String(c[0])));
            expect(asked.has(at(45).address)).toBe(false);
            for (let i = 0; i < 45; i++) expect(asked.has(at(i).address)).toBe(true);
        } finally {
            setTimedGiftsForTests(null);
        }
    });

    it('places seen taken are not asked about again when the page looks once more', async () => {
        const chain = createDemoChain();
        const l = shared45(chain);
        for (const k of l.keys.slice(0, 40)) chain.steal(k.address);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await until(() => pillSays(a) === t('pkg.many.left.short', { k: 5, n: 45 }));
        const reads = vi.spyOn(chain, 'read');
        // A gift arrives somewhere: the watch tells, and the page reads again, but not the 40 places seen taken.
        chain.fund(l.keys[0]!.address, 1n);
        await until(() => reads.mock.calls.length >= 5);
        await flush(6);
        const asked = new Set(reads.mock.calls.map(c => String(c[0])));
        for (const k of l.keys.slice(0, 40)) if (k.address !== l.keys[0]!.address) expect(asked.has(k.address)).toBe(false);
    });
});

describe('the demo routes', () => {
    it('`&many=45` is one link that says its count, its 45 gifts funded; nine or fewer has none; `&people=45` opens 45 rows', () => {
        const chain = createDemoChain();
        expect(prepareDemo(chain, new URLSearchParams('state=funded&many=45'))).toBe('package');
        const link = decodeFragment(location.hash)!;
        expect(link.count).toBe(45);
        expect(link.many).toBe(true);
        expect(prepareDemo(createDemoChain(), new URLSearchParams('state=funded&many=9'))).toBe('package');
        expect(decodeFragment(location.hash)!.count).toBeUndefined();
        expect(prepareDemo(createDemoChain(), new URLSearchParams('screen=create&people=45'))).toBe('create');
        expect(draft.people.length).toBe(45);
        expect(draft.peopleOpen).toBe(true);
        draft.people = [];
        draft.peopleOpen = false;
        history.replaceState(null, '', '/');
    });
});

describe('gifts sent: a group of 45', () => {
    it('two-digit places are kept; places that cannot be are dropped; 200 records are kept', () => {
        const addr = (i: number): string => plainGift(new Uint8Array(16).fill(i)).address;
        for (const [part, ok] of [['12/45', true], ['45/45', true], ['1/10', true], ['3/9', true], ['3/1', false], ['19/18', false], ['0/5', false], ['46/46', false], ['1/46', false], ['01/12', false], ['5/05', false]] as const) {
            resetPage('en');
            rememberSent({ address: addr(1), at: 1_000, wrapper: 'lixi', sats: '1000', part });
            expect(loadSent()[0]?.part, part).toBe(ok ? part : undefined);
        }
        expect(partOf('12/45')).toEqual({ k: 12, n: 45 });
        expect(SENT_MAX).toBe(200);
        resetPage('en');
        for (let i = 0; i < 205; i++) rememberSent({ address: plainGift(new Uint8Array(16).fill(i % 256).map((b, j) => (j === 0 ? i >> 8 : b))).address, at: 1_000 + i, wrapper: 'lixi', sats: '1000' });
        expect(loadSent().length).toBe(200);
    });

    it('shows nine rows, then nine more at each press, reading only the rows shown; "at least" until all are shown', async () => {
        const chain = createDemoChain();
        const at = Date.now() - 60_000;
        const keys = Array.from({ length: 45 }, (_, i) => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 7 : i))));
        keys.forEach((k, i) => expect(rememberSent({ address: k.address, at: at + i, wrapper: 'lixi', sats: '2000', part: `${i + 1}/45` })).toBe(true));
        for (const k of keys) chain.fund(k.address, 2_000n);
        chain.steal(keys[0]!.address);
        const read = vi.spyOn(chain, 'read');
        app = boot(chain, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        const group = $('.sent-group');
        expect(group.textContent).toContain(t('sent.group.title', { n: 45 }));
        expect(all('.sent-row').length).toBe(9);
        expect(all('.label.sent-row-n').map(x => x.textContent)).toEqual(Array.from({ length: 9 }, (_, i) => `${i + 1}/45`));
        await until(() => group.textContent!.includes(t('sent.group.left.least', { k: 8, n: 45 })));
        expect(new Set(read.mock.calls.map(c => String(c[0])))).toEqual(new Set(keys.slice(0, 9).map(k => k.address)));
        const more = buttonByText(group, t('sent.group.more', { n: 9 }));
        for (let shown = 18; shown <= 45; shown += 9) {
            more.click();
            expect(all('.sent-row').length).toBe(shown);
            await until(() => new Set(read.mock.calls.map(c => String(c[0]))).size === shown);
        }
        expect(more.hidden).toBe(true);
        await until(() => group.textContent!.includes(t('sent.group.left', { k: 44, n: 45 })));
        // Each place asked about once.
        expect(read.mock.calls.length).toBe(45);
    });
});

describe('gifts sent: what a group holds now', () => {
    /** `n` gifts made together, each remembered with 2,000 XEC planned. */
    function group(n: number) {
        const at = Date.now() - 60_000;
        const keys = Array.from({ length: n }, (_, i) => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 9 : i))));
        keys.forEach((k, i) => expect(rememberSent({ address: k.address, at: at + i, wrapper: 'lixi', sats: '200000', part: `${i + 1}/${n}` })).toBe(true));
        return keys;
    }
    const amts = (): string[] => all('.sent-row-amt').map(x => x.textContent ?? '');
    const xec = (sats: bigint): string => `${formatXec(sats, 'en')} XEC`;
    const totalLine = (): HTMLElement => $('.sent-total');

    it('a gift still there shows what the network holds; taken, or not read, the amount it was made with; the total says "at least" until all are read', async () => {
        const chain = createDemoChain();
        const keys = group(3);
        // Someone added 3,000 XEC to the first gift's package.
        chain.fund(keys[0]!.address, 200_000n);
        chain.fund(keys[0]!.address, 300_000n);
        chain.fund(keys[1]!.address, 200_000n);
        chain.steal(keys[1]!.address);
        chain.fund(keys[2]!.address, 200_000n);
        const real = chain.read.bind(chain);
        let down = true;
        const read = vi.spyOn(chain, 'read').mockImplementation(async (a: string) => {
            if (down && a === keys[2]!.address) throw new Error('down');
            return real(a);
        });
        app = boot(chain, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        const g = $('.sent-group');
        await until(() => g.textContent!.includes(t('sent.status.error')));
        expect(amts()).toEqual([xec(500_000n), xec(200_000n), xec(200_000n)]);
        expect(all('.sent-row')[1]!.dataset.state).toBe('taken');
        // The third could not be read: what is said of the whole is "at least".
        expect(totalLine().hidden).toBe(false);
        expect(totalLine().textContent).toBe(t('sent.group.holds.least', { amount: formatXec(500_000n, 'en') }));
        down = false;
        buttonByText(g, t('sent.status.read')).click();
        await until(() => totalLine().textContent === t('sent.group.holds', { amount: formatXec(700_000n, 'en') }));
        expect(amts()).toEqual([xec(500_000n), xec(200_000n), xec(200_000n)]);
        // "Read its state" asks again about every row shown, once each.
        expect(read.mock.calls.length).toBe(6);
    });

    it('the total is live and "at least" while rows are not shown; only the rows shown are read', async () => {
        const chain = createDemoChain();
        const keys = group(12);
        for (const k of keys) chain.fund(k.address, 250_000n);
        const read = vi.spyOn(chain, 'read');
        app = boot(chain, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        const g = $('.sent-group');
        await until(() => totalLine().textContent === t('sent.group.holds.least', { amount: formatXec(9n * 250_000n, 'en') }));
        expect(new Set(read.mock.calls.map(c => String(c[0])))).toEqual(new Set(keys.slice(0, 9).map(k => k.address)));
        expect(amts().every(a => a === xec(250_000n))).toBe(true);
        buttonByText(g, t('sent.group.more', { n: 3 })).click();
        await until(() => totalLine().textContent === t('sent.group.holds', { amount: formatXec(12n * 250_000n, 'en') }));
        expect(read.mock.calls.length).toBe(12);
    });

    it('an older read that fails after a newer one began changes nothing the newer one shows', async () => {
        const chain = createDemoChain();
        const keys = group(2);
        chain.fund(keys[0]!.address, 500_000n);
        chain.fund(keys[1]!.address, 200_000n);
        const real = chain.read.bind(chain);
        let fail!: (e: Error) => void;
        let first = true;
        vi.spyOn(chain, 'read').mockImplementation((a: string) => {
            if (!first) return real(a);
            first = false;
            return new Promise((_, no) => (fail = no));
        });
        app = boot(chain, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        const g = $('.sent-group');
        // A newer ask (as "Read its state" makes) while the first is still waiting.
        buttonByText(g, t('sent.status.read')).click();
        await until(() => totalLine().textContent === t('sent.group.holds', { amount: formatXec(700_000n, 'en') }));
        fail(new Error('late'));
        await flush();
        await new Promise(r => setTimeout(r, 30));
        expect(amts()).toEqual([xec(500_000n), xec(200_000n)]);
        expect(totalLine().textContent).toBe(t('sent.group.holds', { amount: formatXec(700_000n, 'en') }));
        expect(g.textContent).not.toContain(t('sent.status.error'));
    });

    it('a package that holds a token and only its fee shows the amount it was made with, and adds nothing to the total', async () => {
        const chain = createDemoChain();
        const keys = group(2);
        // The token's own coin, and the XEC that pays its way home (no more than the floor): read as there, token-only.
        chain.fund(keys[0]!.address, 546n, { token: true });
        chain.fund(keys[0]!.address, 1_000n);
        chain.fund(keys[1]!.address, 300_000n);
        app = boot(chain, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        await until(() => totalLine().textContent === t('sent.group.holds', { amount: formatXec(300_000n, 'en') }));
        expect(all('.sent-row')[0]!.dataset.state).toBe('there');
        expect(amts()).toEqual([xec(200_000n), xec(300_000n)]);
    });

    it('nothing left in any package: no total', async () => {
        const chain = createDemoChain();
        const keys = group(2);
        for (const k of keys) {
            chain.fund(k.address, 200_000n);
            chain.steal(k.address);
        }
        app = boot(chain, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        const g = $('.sent-group');
        await until(() => g.textContent!.includes(t('sent.group.left', { k: 0, n: 2 })));
        expect(totalLine().hidden).toBe(true);
        expect(amts()).toEqual([xec(200_000n), xec(200_000n)]);
    });
});

describe('the bar of a link of 45: its count and its Details list', () => {
    it('45 rows, two-digit counts, "at least" while some cannot be read', () => {
        const secret = new Uint8Array(16).fill(4);
        const link = { version: 1 as const, secret, wrapper: 'signal', many: true as const, count: 45, showAmount: true as const };
        const places = Array.from({ length: 45 }, (_, i) => plainGift(secret, i));
        const st = (sats: bigint): PackageState => ({ kind: 'funded', xecSats: sats, coins: [], hasToken: false, allFinal: true }) as unknown as PackageState;
        const taken = { kind: 'taken', xecSats: 0n, coins: [], hasToken: false, allFinal: true } as unknown as PackageState;
        const states = places.map((_, i) => (i < 30 ? st(FLOOR_SATS + BigInt(i)) : taken));
        const bar = giftBar(link, states)!;
        expect([bar.g, bar.k, bar.n, bar.least]).toEqual(['left', 30, 45, false]);
        const rows = barRows(link, places as never, states)!;
        expect(rows.length).toBe(45);
        expect(rows.filter(r => r.st === 'there').length).toBe(30);
        const some = states.map((s, i) => (i % 2 ? null : s));
        const least = giftBar(link, some)!;
        expect(least.least).toBe(true);
        expect(least.k).toBe(15);
    });
});
