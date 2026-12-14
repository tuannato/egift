/*
 * More than nine gifts in one package (45 here; the most is 100 since 3 Dec 2026, 45 before; only without a riddle): the create step and its
 * riddle cap, the funding screen (one payment for all; split into payments of up to nine only by hand), the receiver
 * of one link for all, and the list of gifts sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { FLOOR_SATS, batchFundLinks, batchTokenFundLinks, createDemoChain, decodeFragment, deriveKey, encodeLink, formatXec, lockedPlace, newSecret, paymentSizes, setTimedGiftsForTests, stampAllOpReturnRaw, stampOpReturnRaw, batchOpReturnRaw } from '../core';
import type { DemoChain, PackageState } from '../core';
import { setLang, t } from '../i18n';
import { WRAPPERS, setOfferForDev } from '../wrappers';
import { getBatch, setBatch } from './session';
import type { Ctx } from './ctx';
import { mountCreated } from './screens/all';
import type { BatchGift } from './session';
import { APP_URI_MAX, FUND_QR_MAX_CHARS, roadsOf } from './screens/createdBatch';
import { chooseWrapper, draft } from './draft';
import { SENT_MAX, loadSent, partOf, rememberSent, rememberSentMany } from './kept';
import { barRows, giftBar } from './barFeed';
import { prepareDemo } from './demo';
import { board, byTaken, giftOfState, takesOf } from '../core/receivers';
import type { GiftTakes } from '../core/receivers';
import { boot, buttonByText, flush, resetPage, stubClipboard, type, type Booted } from './testkit';
import { T_2027, plainGift } from '../core/testkit';
import { setClockSource } from './timed';

/** A return to the tab: hidden, then in sight again (a "visible" that was never hidden is not a return). */
function comeBack(): void {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete (document as { hidden?: boolean }).hidden;
    document.dispatchEvent(new Event('visibilitychange'));
}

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

describe('the create step: 45 gifts (the most is 100), nine with a riddle', () => {
    it('with a riddle the rows stop at nine and say why; without one they go on to the most', async () => {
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
        expect($('.people-lead').textContent).toBe(t('people.lead', { max: 100 }));
    });

    it('a riddle asked for with more than nine rows is refused, with the rows to remove, and the caret goes to the rows', async () => {
        app = boot();
        await flush();
        people(12);
        // The giver's own press brings the last row into the box's view (the box does not move by itself otherwise).
        const list = $('.people-rows');
        let top = 0;
        Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => 999 });
        Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => (top = v) });
        // Through the option's own button, and through its box.
        $<HTMLButtonElement>('.opt-btn[data-opt="riddle"]').click();
        expect(top).toBe(999);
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

    it('more than 100 rows (however they came to be) are never made: the press says it failed and nothing is held', async () => {
        app = boot();
        await flush();
        people(100);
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

    it('a paid wrapper above nine gifts: its price once for the one payment, said before and in the read-back', async () => {
        const maker = plainGift(new Uint8Array(16).fill(9));
        setOfferForDev('mecha', { sats: 50_000n, payTo: maker.address });
        chooseWrapper('mecha');
        app = boot();
        await flush();
        people(45);
        feeOff();
        expect($('.price-note').textContent).toBe(t('people.price.once', { price: '500' }));
        // No word of several payments any more.
        expect(app.root.querySelector('.people-pays')).toBeNull();
        submit();
        const read = $('.confirm-step');
        expect(read.textContent).not.toContain(formatXec(5n * 50_000n, 'en'));
        // The read-back stays a list, one line for each gift: ten at first, then 25 more at each press.
        const shown = (): number => all('.confirm-list .confirm-row:not(.confirm-total)', read).length;
        expect(shown()).toBe(10);
        buttonByText(read, t('sent.group.more', { n: 25 })).click();
        expect(shown()).toBe(35);
        buttonByText(read, t('sent.group.more', { n: 10 })).click();
        expect(shown()).toBe(45);
        // The price, once, beside the total of the gifts.
        expect($('.confirm-price').textContent).toBe(t('people.confirm.price', { price: '500', all: formatXec(45n * 1000n + 50_000n, 'en') }));
    });
});

describe('the funding screen: one payment for the whole package (split into payments of up to nine only by hand)', () => {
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
    /** A block's own button: the first press button (its text changes when it asks first), or the others by text. */
    const btn = (block: HTMLElement, key: Parameters<typeof t>[0]): HTMLButtonElement => (key === 'created.fund.web' ? block.querySelector<HTMLButtonElement>('button.btn-primary')! : buttonByText(block, t(key)));
    const giver = '76a914' + '11'.repeat(20) + '88ac';
    /** One transaction paying `gifts` (after `head`, before the change), as a wallet sends one request: every gift's coin points at it. */
    let txSeq = 0;
    function payOnce(chain: DemoChain, gifts: readonly BatchGift[], head: { sats: bigint; script: string }[] = [], tail: { sats: bigint; script: string }[] = [], short?: number): void {
        const txid = (++txSeq).toString(16).padStart(64, 'f');
        const pays = (g: BatchGift, i: number): bigint => (i === short ? g.sats - 1n : g.sats);
        const tx = { inputs: [giver], outputs: [...head, ...gifts.map((g, i) => ({ sats: pays(g, i), script: g.place.script })), ...tail, { sats: 9_999n, script: giver }], height: 900_000 };
        // One transaction, one txid: each gift's coin is its own output of it.
        gifts.forEach((g, i) => chain.fund(g.place.address, pays(g, i), { tx, height: 900_000, txid, outIdx: head.length + i }));
    }
    const emptyState: PackageState = { kind: 'empty', coins: [], xecSats: 0n, hasToken: false, allFinal: true };

    it('45 gifts on one link: one block, one request for all 45 in order, one lock; no QR (said why); no funding without saving; a top-up of the one left out', async () => {
        stubClipboard();
        const opened = opens();
        const chain = createDemoChain();
        const watch = vi.spyOn(chain, 'watch');
        await made(45, 'one', chain);
        const b = getBatch()!;
        expect(decodeFragment(b.link!.slice(b.link!.indexOf('#')))!.count).toBe(45);
        expect(blocks()).toHaveLength(0);
        expect(all('.step-title').map(x => x.textContent)).toContain(t('batch.step2.title'));
        expect(text()).toContain(t('batch.step2.body', { n: 45, total: '450' }));
        expect(all<HTMLButtonElement>('button').filter(x => x.textContent === t('batch.skip') && visible(x))).toHaveLength(0);
        expect(all<HTMLButtonElement>('button').some(x => x.textContent === t('created.fund.qr'))).toBe(false);
        expect(visible($('.batch-noqr'))).toBe(true);
        expect($('.batch-webonly')).toBeNull();
        const web = buttonByText(app!.root, t('created.fund.web'));
        expect(web.disabled).toBe(true);
        await save();
        const want = batchFundLinks({ gifts: b.gifts.map(g => ({ place: g.place, sats: g.sats })) });
        expect(want.bip21.split('&addr=')).toHaveLength(45);
        web.click();
        expect(opened).toEqual([want.web]);
        // A second press asks first: one lock for the one request.
        web.click();
        expect(opened).toHaveLength(1);
        expect(text()).toContain(t('batch.fund.again'));
        expect(b.opened).toBe(true);
        expect(b.openedPays).toBeUndefined();
        // The payment arrives with gift 30 left out: the request is put away, and only that gift is asked for.
        payOnce(chain, b.gifts.filter((_, i) => i !== 29));
        await until(() => !$('.batch-topup').hidden, 8000);
        expect(web.disabled).toBe(true);
        expect(text()).toContain(t('batch.fund.partial'));
        expect($('.batch-topup').textContent).toContain(t('batch.topup.body', { n: 1 }));
        // One socket for what is missing.
        expect(watch.mock.calls.some(c => Array.isArray(c[0]) && (c[0] as string[]).join() === b.gifts[29]!.place.address)).toBe(true);
        buttonByText($('.batch-topup'), t('created.fund.web')).click();
        expect(opened[1]).toContain(b.gifts[29]!.place.address.slice(6));
        expect(b.gifts.filter((_, i) => i !== 29).some(g => opened[1]!.includes(g.place.address.slice(6)))).toBe(false);
        chain.fund(b.gifts[29]!.place.address, b.gifts[29]!.sats);
        await until(() => text().includes(t('batch.status.all', { n: 45 })));
        expect($('.batch-topup').hidden).toBe(true);
        expect(visible($('.batch-split'))).toBe(false);
        expect(loadSent()).toHaveLength(45);
    });

    it('45 gifts in the paid wrapper: one request with the 0x12 marker and the price once; paid so, the gifts dress on the receiver', async () => {
        stubClipboard();
        const opened = opens();
        const maker = plainGift(new Uint8Array(16).fill(9));
        const offer = { sats: 50_000n, payTo: maker.address };
        setOfferForDev('mecha', offer);
        chooseWrapper('mecha');
        const chain = createDemoChain();
        await made(45, 'one', chain);
        const b = getBatch()!;
        expect(blocks()).toHaveLength(0);
        expect($('.amount-block').textContent).toContain(formatXec(45n * 1000n + 50_000n, 'en'));
        expect(text()).toContain(t('batch.total.price', { gifts: '450', price: '500' }));
        await save();
        buttonByText(app!.root, t('created.fund.web')).click();
        const want = batchFundLinks({ gifts: b.gifts.map(g => ({ place: g.place, sats: g.sats })), paid: { wrapper: 'mecha', offer } });
        expect(opened).toEqual([want.web]);
        expect(want.bip21).toContain(`&op_return_raw=${stampAllOpReturnRaw('mecha')}&`);
        expect(want.bip21.match(new RegExp(maker.address.slice(6), 'g'))).toHaveLength(1);
        // The wallet sends it as written: the marker, the gifts, the price, its change.
        payOnce(chain, b.gifts, [{ sats: 0n, script: '6a' + stampAllOpReturnRaw('mecha') }], [{ sats: offer.sats, script: maker.place.script }]);
        await until(() => text().includes(t('batch.status.all', { n: 45 })));
        await until(() => !$('.state-block .batch-stamp').hidden, 8000);
        expect($('.state-block .batch-stamp').textContent).toBe(t('created.stamp.paid'));
        // The link, opened: a gift of it wears the wrapper paid for once.
        const frag = b.link!.slice(b.link!.indexOf('#'));
        app!.stop();
        app = null;
        resetPage('en');
        setOfferForDev('mecha', offer);
        history.replaceState(null, '', '/' + frag);
        app = boot(chain);
        await until(() => document.documentElement.dataset.wears === 'mecha', 8000);
    });

    it('a read that lags and says "empty" for a gift the one payment funded never offers a top-up: the payment itself is read (nine gifts as at ten)', async () => {
        for (const n of [9, 10]) {
            app?.stop();
            resetPage('en');
            stubClipboard();
            const chain = createDemoChain();
            await made(n, 'each', chain);
            const b = getBatch()!;
            const late = b.gifts[4]!.place.address;
            const real = chain.read.bind(chain);
            vi.spyOn(chain, 'read').mockImplementation(async (a: string) => (a === late ? emptyState : real(a)));
            const detail = vi.spyOn(chain, 'detail');
            payOnce(chain, b.gifts);
            await until(() => text().includes(t('batch.status.all', { n })));
            // The one payment is read once, whatever the number of gifts it funds.
            expect(detail).toHaveBeenCalledTimes(1);
            expect($('.batch-topup').hidden).toBe(true);
            expect(all('.batch-row')[4]!.dataset.state).toBe('funded');
            vi.restoreAllMocks();
        }
    });

    it('a gift the payment pays LESS than meant is not counted funded by it: a lagging read then leaves a top-up for that gift', async () => {
        stubClipboard();
        const chain = createDemoChain();
        await made(10, 'each', chain);
        const b = getBatch()!;
        const late = b.gifts[4]!.place.address;
        const real = chain.read.bind(chain);
        vi.spyOn(chain, 'read').mockImplementation(async (a: string) => (a === late ? emptyState : real(a)));
        payOnce(chain, b.gifts, [], [], 4);
        await until(() => !$('.batch-topup').hidden, 8000);
        expect($('.batch-topup').textContent).toContain(t('batch.topup.body', { n: 1 }));
        expect(all('.batch-row')[4]!.dataset.state).toBe('waiting');
        expect(text()).not.toContain(t('batch.status.all', { n: 10 }));
    });

    it('a funding transaction that cannot be read whole: no top-up at all while it cannot (a lagging read would ask for a funded gift), then one for the gift it really left out only', async () => {
        stubClipboard();
        const opened = opens();
        const chain = createDemoChain();
        await made(10, 'each', chain);
        const b = getBatch()!;
        let down = true;
        const real = chain.detail!.bind(chain);
        const detail = vi.fn(async (id: string) => {
            if (down) throw new Error('down');
            return real(id);
        });
        chain.detail = detail;
        // Gift 5 is in the payment but its read lags ("empty"); gift 10 really left out.
        const late = b.gifts[4]!.place.address;
        const realRead = chain.read.bind(chain);
        vi.spyOn(chain, 'read').mockImplementation(async (a: string) => (a === late ? emptyState : realRead(a)));
        payOnce(chain, b.gifts.slice(0, 9));
        await until(() => text().includes(t('batch.status.some', { k: 8, n: 10 })));
        // Two rounds go by (the one soon after funding is first seen among them), each failing to read the payment.
        await until(() => detail.mock.calls.length >= 2, 8000);
        await flush(10);
        expect($('.batch-topup').hidden).toBe(true);
        down = false;
        comeBack();
        await until(() => !$('.batch-topup').hidden, 8000);
        // Read whole, the payment pays gift 5: only gift 10 is asked for.
        expect(text()).toContain(t('batch.status.some', { k: 9, n: 10 }));
        expect($('.batch-topup').textContent).toContain(t('batch.topup.body', { n: 1 }));
        await save();
        buttonByText($('.batch-topup'), t('created.fund.web')).click();
        expect(opened[0]).toContain(b.gifts[9]!.place.address.slice(6));
        expect(opened[0]).not.toContain(late.slice(6));
    });

    it('the split: not before 90 s after the wallet was opened and a clean read begun after that; asked when opened; a late long payment locks every block', async () => {
        stubClipboard();
        const opened = opens();
        const realNow = Date.now.bind(Date);
        let skew = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew);
        const chain = createDemoChain();
        // No node answers at first: no clean read, so no split yet.
        const down = vi.spyOn(chain, 'read').mockRejectedValue(new Error('down'));
        await made(12, 'one', chain);
        const b = getBatch()!;
        const box = $('.batch-split');
        const split = buttonByText(box, t('batch.split'));
        // Not before the link is saved.
        expect(visible(split)).toBe(false);
        await save();
        expect(visible(split)).toBe(true);
        expect(split.disabled).toBe(true);
        // Nothing opened yet: no wait and no warning about a wallet tab, even while it cannot be pressed.
        expect(visible($('.batch-split .warning'))).toBe(false);
        expect(visible($('.batch-split .btn-reason'))).toBe(false);
        down.mockRestore();
        buttonByText(app!.root, t('created.fund.web')).click();
        expect(opened).toHaveLength(1);
        expect(split.disabled).toBe(true);
        expect(visible($('.batch-split .btn-reason'))).toBe(true);
        expect(visible($('.batch-split .warning'))).toBe(true);
        expect($('.batch-split .warning').textContent).toBe(t('batch.split.warn'));
        const reads = vi.spyOn(chain, 'read');
        const round = async (): Promise<void> => {
            const before = reads.mock.calls.length;
            comeBack();
            // A round reads at least two gifts (a thin one: the first of each block, 0 and 6); then it ends.
            await until(() => reads.mock.calls.length >= before + 2);
            await flush(8);
        };
        // 60 s: too soon, though nothing arrived.
        skew = 60_000;
        await round();
        expect(split.disabled).toBe(true);
        // 100 s, but a read failed: not yet.
        skew = 100_000;
        reads.mockImplementationOnce(async () => {
            throw new Error('down');
        });
        await round();
        expect(split.disabled).toBe(true);
        await round();
        expect(split.disabled).toBe(false);
        expect(visible($('.batch-split .btn-reason'))).toBe(false);
        // The long request was opened: no dialog (some apps' browsers answer every one "no"), but two presses, the
        // second at least a second after the first; a quick double tap is one press.
        const ask = vi.spyOn(window, 'confirm');
        split.click();
        expect(split.textContent).toBe(t('batch.split.sure'));
        // Armed, then the long request is opened again (its button asks first): the arming is forgotten.
        const web = buttonByText(app!.root, t('created.fund.web'));
        web.click();
        buttonByText(app!.root, t('batch.fund.sure')).click();
        expect(opened).toHaveLength(2);
        expect(split.textContent).toBe(t('batch.split'));
        expect(split.disabled).toBe(true);
        // The wait again, and a clean read begun after it: one press only arms once more.
        skew += 100_000;
        await round();
        expect(split.disabled).toBe(false);
        split.click();
        await flush();
        expect(blocks()).toHaveLength(0);
        expect(b.split).toBeUndefined();
        expect(split.textContent).toBe(t('batch.split.sure'));
        skew += 300;
        split.click();
        expect(blocks()).toHaveLength(0);
        expect(b.split).toBeUndefined();
        skew += 1_000;
        split.click();
        await flush();
        expect(ask).not.toHaveBeenCalled();
        expect(b.split).toBe(true);
        expect(blocks()).toHaveLength(2);
        expect(app!.root.querySelector('.batch-split')).toBeNull();
        expect(all('.step-title').map(x => x.textContent)).toContain(t('batch.step2.title.per', { k: 2 }));
        const want = paymentSizes(12, 9).map((_, p) => batchFundLinks({ gifts: b.gifts.slice(p * 6, p * 6 + 6).map(g => ({ place: g.place, sats: g.sats })) }));
        btn(blocks()[1]!, 'created.fund.web').click();
        expect(opened.at(-1)).toBe(want[1]!.web);
        // The long payment lands after all: every block is locked, the one never opened too.
        payOnce(chain, b.gifts);
        await until(() => text().includes(t('batch.status.all', { n: 12 })));
        for (const x of blocks()) expect(btn(x, 'created.fund.web').disabled).toBe(true);
    });

    it('split before any wallet was opened (after one clean read): each block its own request, price and word on whether its price was seen', async () => {
        stubClipboard();
        const opened = opens();
        const maker = plainGift(new Uint8Array(16).fill(9));
        const offer = { sats: 50_000n, payTo: maker.address };
        setOfferForDev('mecha', offer);
        chooseWrapper('mecha');
        await made(10, 'each');
        const b = getBatch()!;
        expect(text()).toContain(t('batch.total.price', { gifts: '100', price: '500' }));
        await save();
        const confirm = vi.spyOn(window, 'confirm');
        const realNow = Date.now.bind(Date);
        let skew = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew);
        await until(() => !buttonByText(app!.root, t('batch.split')).disabled);
        // No wallet was opened: no wait and no warning; the wrapper is paid, so the cost of a split is said above it.
        expect(visible($('.batch-split .warning'))).toBe(false);
        expect(visible($('.batch-split .btn-reason'))).toBe(false);
        expect($('.batch-split-cost').textContent).toBe(t('batch.split.cost', { k: 2, sum: '1,000', once: '500' }));
        // A paid wrapper: two presses, the second at least a second after the first.
        const split = buttonByText(app!.root, t('batch.split'));
        split.click();
        await flush();
        expect(blocks()).toHaveLength(0);
        expect(split.textContent).toBe(t('batch.split.sure.paid', { k: 2 }));
        skew += 1_100;
        split.click();
        await flush();
        expect(confirm).not.toHaveBeenCalled();
        expect(blocks()).toHaveLength(2);
        expect(text()).toContain(t('batch.total.price.per', { gifts: '100', price: '500', k: 2, all: '1,000' }));
        expect(text()).toContain(t('batch.pay.lost'));
        for (const [p, x] of blocks().entries()) {
            btn(x, 'created.fund.web').click();
            expect(opened[p]).toBe(batchFundLinks({ gifts: b.gifts.slice(p * 5, p * 5 + 5).map(g => ({ place: g.place, sats: g.sats })), paid: { wrapper: 'mecha', offer } }).web);
        }
        expect(b.openedPays).toEqual([true, true]);
        expect(b.opened).toBe(false);
        // Payment 1: its first gift funded by a transaction that carries the marker and the price. Payment 2: no price.
        const first = b.gifts[0]!;
        app!.chain.fund(first.place.address, first.sats, { tx: { inputs: [giver], outputs: [{ sats: 0n, script: '6a' + stampOpReturnRaw('mecha', first.place.hash) }, { sats: first.sats, script: first.place.script }, { sats: offer.sats, script: maker.place.script }] } });
        for (const g of b.gifts.slice(1)) app!.chain.fund(g.place.address, g.sats);
        const [one, two] = blocks() as [HTMLElement, HTMLElement];
        await until(() => !one.querySelector<HTMLElement>('.batch-stamp')!.hidden && !two.querySelector<HTMLElement>('.batch-stamp')!.hidden);
        expect(one.querySelector('.batch-stamp')!.textContent).toBe(t('created.stamp.paid'));
        expect(two.querySelector('.batch-stamp')!.textContent).toBe(t('batch.stamp.unpaid'));
        expect(app!.root.querySelector('.state-block .batch-stamp')).toBeNull();
    });

    it('after a split, a block with gifts left out gets its own top-up: an 0x11 request naming those gifts, with the price', async () => {
        stubClipboard();
        const opened = opens();
        const maker = plainGift(new Uint8Array(16).fill(9));
        const offer = { sats: 50_000n, payTo: maker.address };
        setOfferForDev('mecha', offer);
        chooseWrapper('mecha');
        const chain = createDemoChain();
        await made(10, 'each', chain);
        const b = getBatch()!;
        await save();
        const realNow = Date.now.bind(Date);
        let skew = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew);
        await until(() => !buttonByText(app!.root, t('batch.split')).disabled);
        // A paid wrapper: two presses.
        const split = buttonByText(app!.root, t('batch.split'));
        split.click();
        skew += 1_100;
        split.click();
        await flush();
        const [one, two] = blocks() as [HTMLElement, HTMLElement];
        // Block 1 arrives without gifts 3 and 4; block 2 whole.
        payOnce(chain, [b.gifts[0]!, b.gifts[1]!, b.gifts[4]!]);
        payOnce(chain, b.gifts.slice(5));
        await until(() => !one.querySelector<HTMLElement>('.batch-topup')!.hidden, 8000);
        expect(two.querySelector<HTMLElement>('.batch-topup')!.hidden).toBe(true);
        expect(one.querySelector('.batch-topup')!.textContent).toContain(t('batch.topup.paid', { n: 2 }));
        buttonByText(one.querySelector('.batch-topup') as HTMLElement, t('created.fund.web')).click();
        const left = [b.gifts[2]!, b.gifts[3]!];
        const want = batchFundLinks({ gifts: left.map(g => ({ place: g.place, sats: g.sats })), paid: { wrapper: 'mecha', offer } });
        expect(opened).toEqual([want.web]);
        expect(want.bip21).toContain(`op_return_raw=${batchOpReturnRaw('mecha', left.map(g => g.place.hash))}&`);
    });

    it('the split follows the timed gate as the fund buttons do: a clock that says it is too late disables it at once', async () => {
        setTimedGiftsForTests(true);
        let clock = T_2027 - 86_400;
        setClockSource(async () => clock);
        const root = document.createElement('div');
        document.body.append(root);
        let stop: () => void = () => {};
        try {
            const secret = newSecret();
            const gifts = Array.from({ length: 12 }, (_, i) => {
                const key = deriveKey(secret, i);
                return { name: '', key, place: lockedPlace(key, T_2027), sats: 2_000n };
            });
            const link = encodeLink({ version: 1, secret, wrapper: 'snowbox', many: true, count: 12, opensAt: T_2027 }, location.origin);
            setBatch({ kind: 'open', gifts, link, wrapper: 'snowbox', at: 1, saved: true, opened: false });
            stop = mountCreated(root, { chain: createDemoChain(), nav: { toHome() {}, toCreate() {}, toCreated() {} } } as unknown as Ctx);
            const split = buttonByText(root, t('batch.split'));
            await until(() => !split.disabled);
            clock = T_2027 - 60;
            root.querySelector<HTMLButtonElement>('.timed-warn button')!.click();
            await until(() => buttonByText(root, t('created.fund.web')).disabled);
            expect(split.disabled).toBe(true);
        } finally {
            stop();
            root.remove();
            setTimedGiftsForTests(null);
            setClockSource(null);
        }
    });

    it('a token to 45 gifts: three requests of 15, all locked until every gift holds its XEC, each asked about before it is sent twice', async () => {
        stubClipboard();
        const opened = opens();
        const ID = 'ab'.repeat(32);
        const chain = createDemoChain();
        await made(45, 'each', chain);
        const b = getBatch()!;
        chain.describe(ID, { name: 'Coupon', ticker: 'CPN', decimals: 2 });
        await save();
        const step = $('#f-btok-id').closest('details')!;
        expect(step.textContent).toContain(t('batch.tok.body.per'));
        type($<HTMLInputElement>('#f-btok-id'), ID);
        type($<HTMLInputElement>('#f-btok-qty'), '2');
        await until(() => step.textContent!.includes('CPN'));
        const rows = all('.batch-tok-pay', step);
        expect(rows.map(r => r.querySelector('.label')!.textContent)).toEqual([0, 1, 2].map(i => t('batch.pay.title', { i: i + 1, k: 3, from: i * 15 + 1, to: i * 15 + 15 })));
        const tok = (r: HTMLElement): HTMLButtonElement => buttonByText(r, t('batch.tok.open', { n: 15 }));
        payOnce(chain, b.gifts.slice(0, 44));
        await until(() => text().includes(t('batch.status.some', { k: 44, n: 45 })));
        for (const r of rows) expect(tok(r).disabled).toBe(true);
        chain.fund(b.gifts[44]!.place.address, b.gifts[44]!.sats);
        await until(() => rows.every(r => !tok(r).disabled));
        tok(rows[1]!).click();
        expect(opened).toEqual([batchTokenFundLinks({ gifts: b.gifts.slice(15, 30).map(g => ({ place: g.place, qty: '2' })), tokenId: ID }).web]);
        tok(rows[1]!).click();
        expect(opened).toHaveLength(1);
        expect(rows[1]!.textContent).toContain(t('batch.fund.again'));
        // Another part is another request: not asked about.
        tok(rows[0]!).click();
        expect(opened).toHaveLength(2);
        expect(b.tokenSentParts).toEqual([`${ID}|2`, `${ID}|2`]);
        expect(b.tokenSent).toBeUndefined();
    });

    it('two gifts left out of the one payment: one top-up for both; then only the unfunded are read, every fourth round all', async () => {
        stubClipboard();
        await made(12, 'each');
        const b = getBatch()!;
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
        await until(() => !$('.batch-topup').hidden, 8000);
        expect($('.batch-topup').textContent).toContain(t('batch.topup.body', { n: 2 }));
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
            comeBack();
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

    it('nine gifts are funded as they always were: one request, no blocks, no split, "fund without saving" still offered', async () => {
        await made(9, 'one');
        expect(blocks()).toHaveLength(0);
        expect(all('.step-title').map(x => x.textContent)).toContain(t('batch.step2.title'));
        expect(visible(buttonByText(app!.root, t('batch.skip')))).toBe(true);
        expect(app!.root.querySelector('.batch-split')).toBeNull();
        expect(decodeFragment(getBatch()!.link!.slice(getBatch()!.link!.indexOf('#')))!.count).toBeUndefined();
    });

    it('the roads a request is offered by: a QR up to 420 characters, the app up to 6,000', () => {
        const l = (bip21: number, app: number) => ({ bip21: 'x'.repeat(bip21), web: '', app: '', appBack: 'y'.repeat(app) });
        expect(roadsOf(l(FUND_QR_MAX_CHARS, APP_URI_MAX))).toEqual({ qr: true, app: true });
        expect(roadsOf(l(FUND_QR_MAX_CHARS + 1, APP_URI_MAX + 1))).toEqual({ qr: false, app: false });
        expect(APP_URI_MAX).toBe(6000);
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

    it('`&gone=8` takes the first eight gifts to a cast that shows every kind of row of the receivers\' board', async () => {
        const chain = createDemoChain();
        expect(prepareDemo(chain, new URLSearchParams('state=funded&many=9&gone=8'))).toBe('package');
        const secret = new Uint8Array(16).fill(0x2a);
        const wallet = (b: string): string => '76a914' + b.repeat(20) + '88ac';
        const places = Array.from({ length: 9 }, (_, i) => plainGift(secret, i).place);
        const gifts: GiftTakes[] = [];
        for (const [i, p] of places.entries()) {
            const st = await chain.read(p.address);
            // A read says where a gift went when it was paid once and taken by one payment to one wallet, as the
            // demo pays each gift (in one funding, as a real gift is): all but the hand sweep paying two (the fourth).
            if (i < 8) expect('takenBy' in st, String(i)).toBe(i !== 3);
            // Read as Gifts sent will: the history of every taken gift (`takenBy` alone cannot tell the paying wallet).
            gifts.push(st.kind === 'taken' ? { kind: 'taken', takes: takesOf(await chain.past!(p.address), new Set([p.script])) } : giftOfState(st, false)!);
        }
        const b = board(gifts);
        expect([b.taken, b.waiting, b.unread]).toEqual([8, 1, 0]);
        expect(b.ranked[0]).toMatchObject({ script: wallet('c1'), gifts: 3 });
        expect(b.ranked.every(r => r.flag === undefined)).toBe(true);
        // No token unless the link asked for one: old demo links look as they did.
        expect(b.ranked.every(r => r.tokens.length === 0)).toBe(true);
        expect(b.ranked.some(r => r.script === 'a914' + 'c5'.repeat(20) + '87')).toBe(true);
        expect(b.aside.map(r => [r.script, r.flag])).toEqual(expect.arrayContaining([[wallet('c3'), 'unsure'], [wallet('c4'), 'unsure'], [wallet('00'), 'payer']]));
        // The first taken first.
        expect([...b.ranked].sort(byTaken)[0]!.script).toBe(wallet('c1'));
        // With `&token=alp` the second gift's take carries the giver's token; the others leave theirs behind.
        const chain2 = createDemoChain();
        prepareDemo(chain2, new URLSearchParams('state=funded&many=9&gone=8&token=alp'));
        const second = places[1]!;
        const takes = takesOf(await chain2.past!(second.address), new Set([second.script]));
        expect(takes.map(t => t.to.map(r => [r.script, r.tokens]))).toEqual([[[wallet('c2'), [{ tokenId: 'a1'.repeat(32), atoms: 12_550n }]]]]);
        // The token came in a payment of its own: a read says nothing, the history says it all.
        expect('takenBy' in (await chain2.read(second.address))).toBe(false);
        expect('takenBy' in (await chain2.read(places[0]!.address))).toBe(false);
        history.replaceState(null, '', '/');
    });
});

describe('gifts sent: a group of 45', () => {
    it('two-digit places are kept; places that cannot be are dropped; 400 records are kept', () => {
        const addr = (i: number): string => plainGift(new Uint8Array(16).fill(i)).address;
        for (const [part, ok] of [['12/45', true], ['45/45', true], ['1/10', true], ['3/9', true], ['3/1', false], ['19/18', false], ['0/5', false], ['46/46', true], ['100/100', true], ['101/101', false], ['1/101', false], ['01/12', false], ['5/05', false]] as const) {
            resetPage('en');
            rememberSent({ address: addr(1), at: 1_000, wrapper: 'lixi', sats: '1000', part });
            expect(loadSent()[0]?.part, part).toBe(ok ? part : undefined);
        }
        expect(partOf('12/45')).toEqual({ k: 12, n: 45 });
        expect(SENT_MAX).toBe(400);
        resetPage('en');
        // 400 in one write, then five more in another: the oldest five go.
        const rec = (i: number) => ({ address: plainGift(new Uint8Array(16).fill(i % 256).map((b, j) => (j === 0 ? i >> 8 : b))).address, at: 1_000 + i, wrapper: 'lixi', sats: '1000' });
        expect(rememberSentMany(Array.from({ length: 400 }, (_, i) => rec(i)))).toBe(true);
        expect(rememberSentMany(Array.from({ length: 5 }, (_, i) => rec(400 + i)))).toBe(true);
        expect(loadSent().length).toBe(400);
        expect(loadSent().at(-1)!.at).toBe(1_005);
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
        await until(() => group.textContent!.includes(t('sent.sum.taken.least', { k: 1, n: 45 })));
        expect(new Set(read.mock.calls.map(c => String(c[0])))).toEqual(new Set(keys.slice(0, 9).map(k => k.address)));
        const more = buttonByText(group, t('sent.group.more', { n: 9 }));
        for (let shown = 18; shown <= 45; shown += 9) {
            more.click();
            expect(all('.sent-row').length).toBe(shown);
            await until(() => new Set(read.mock.calls.map(c => String(c[0]))).size === shown);
        }
        expect(more.hidden).toBe(true);
        await until(() => group.textContent!.includes(t('sent.sum.taken', { k: 1, n: 45 })));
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
        await until(() => g.textContent!.includes(t('board.unread', { n: 1 })));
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
        await until(() => g.textContent!.includes(t('sent.sum.taken', { k: 2, n: 2 })));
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
