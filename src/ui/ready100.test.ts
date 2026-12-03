/*
 * Ready for 100 (step 4a of the one-payment plan; the most became 100 in step 4b): the giver's records written in one go, the
 * funding screen's reads after the payment lands, its rows built only when opened and shown 20 at a time, and the
 * read-back of a long list shown 10 at a time with its total and price always in view.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, formatXec } from '../core';
import type { DemoChain, PackageState } from '../core';
import { setLang, t } from '../i18n';
import { WRAPPERS, setOfferForDev } from '../wrappers';
import { getBatch } from './session';
import type { BatchGift } from './session';
import { ROWS_STEP } from './screens/createdBatch';
import { READBACK_FIRST } from './screens/create';
import { forgetSentMany, loadSent, partOf, rememberSent, rememberSentMany } from './kept';
import type { Sent } from './kept';
import { chooseWrapper } from './draft';
import { boot, buttonByText, flush, resetPage, stubClipboard, type, type Booted } from './testkit';
import { plainGift } from '../core/testkit';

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
const feeOff = (): void => {
    const box = $<HTMLInputElement>('#f-fee');
    if (box.checked) {
        box.checked = false;
        box.dispatchEvent(new Event('change', { bubbles: true }));
    }
};
async function made(n: number, how: 'one' | 'each', chain = createDemoChain()): Promise<void> {
    app = boot(chain);
    await flush();
    people(n);
    feeOff();
    $<HTMLButtonElement>(`.people-mode [data-mode="${how}"]`).click();
    submit();
    const hold = buttonByText(app.root, t('create.confirm.hold'));
    hold.click();
    hold.click();
    await until(() => getBatch() !== null);
    await flush();
}
const save = async (): Promise<void> => {
    buttonByText(app!.root, t(getBatch()!.kind === 'links' ? 'batch.save.copy' : 'link.copy')).click();
    await flush();
};
const giver = '76a914' + '11'.repeat(20) + '88ac';
let txSeq = 0;
/** One transaction paying `gifts`, as a wallet sends one request: every gift's coin is its own output of it. */
function payOnce(chain: DemoChain, gifts: readonly BatchGift[]): void {
    const txid = (++txSeq).toString(16).padStart(64, 'e');
    const tx = { inputs: [giver], outputs: [...gifts.map(g => ({ sats: g.sats, script: g.place.script })), { sats: 9_999n, script: giver }], height: 900_000 };
    gifts.forEach((g, i) => chain.fund(g.place.address, g.sats, { tx, height: 900_000, txid, outIdx: i }));
}
const emptyState: PackageState = { kind: 'empty', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
/** Writes of the giver's records (`gift.sent`), counted. */
const sentWrites = () => {
    const set = vi.spyOn(localStorage, 'setItem');
    return () => set.mock.calls.filter(c => c[0] === 'gift.sent').length;
};

describe('the giver\'s records: written in one go', () => {
    const rec = (i: number, over: Partial<Sent> = {}): Sent => ({ address: plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 3 : j === 1 ? i : 0))).address, at: 5_000 + i, wrapper: 'lixi', sats: '1000', ...over });

    it('a place "k/n" up to 100 (the most) is written as such; what this page could not have made is dropped', () => {
        for (const p of ['1/45', '45/45', '9/10', '46/46', '100/100', '1/100', '99/100']) expect(partOf(p), p).not.toBeNull();
        expect(partOf('100/100')).toEqual({ k: 100, n: 100 });
        for (const p of ['101/101', '1/101', '0/100', '100/99', '010/100', '1/1', '1/0100']) expect(partOf(p), p).toBeNull();
    });

    it('a hundred records are one write, and the oldest go past 400', () => {
        const writes = sentWrites();
        expect(rememberSentMany(Array.from({ length: 100 }, (_, i) => rec(i)))).toBe(true);
        expect(writes()).toBe(1);
        expect(loadSent()).toHaveLength(100);
        expect(loadSent()[0]!.at).toBe(5_099);
    });

    it('the last record of an address wins; what another tab wrote meanwhile is kept; a record that is none is left out', () => {
        rememberSent(rec(1, { sats: '1' }));
        // Another tab wrote this one straight to storage.
        const other = rec(2, { at: 9_999 });
        localStorage.setItem('gift.sent', JSON.stringify([...JSON.parse(localStorage.getItem('gift.sent')!), other]));
        expect(rememberSentMany([rec(1, { sats: '2' }), rec(3), { ...rec(4), address: 'nope' }, rec(1, { sats: '3' })])).toBe(true);
        const list = loadSent();
        expect(list.map(k => k.address).sort()).toEqual([rec(1), rec(2), rec(3)].map(k => k.address).sort());
        expect(list.find(k => k.address === rec(1).address)!.sats).toBe('3');
        expect(rememberSentMany([{ ...rec(5), address: 'nope' }])).toBe(false);
    });

    it('a group forgotten is one write', () => {
        rememberSentMany(Array.from({ length: 45 }, (_, i) => rec(i)));
        const writes = sentWrites();
        forgetSentMany(Array.from({ length: 44 }, (_, i) => rec(i).address));
        expect(writes()).toBe(1);
        expect(loadSent().map(k => k.address)).toEqual([rec(44).address]);
    });

    it('an older page still open in another tab, when it next writes, keeps only its 200 newest and drops places past 45: this page reads what is left', () => {
        // What that tab does, as its code read (4c777f7): its own place rule and its own 200.
        const OLD_PART = /^([1-9]\d?)\/([2-9]|[1-4]\d)$/;
        const oldTabWrites = (): void => {
            const kept = (JSON.parse(localStorage.getItem('gift.sent')!) as Sent[])
                .map(k => ({ ...k, ...(k.part !== undefined && !OLD_PART.test(k.part) ? { part: undefined } : {}) }))
                .sort((a, b) => b.at - a.at)
                .slice(0, 200);
            localStorage.setItem('gift.sent', JSON.stringify(kept));
        };
        rememberSentMany(Array.from({ length: 300 }, (_, i) => rec(i % 250, { at: 1_000 + i, address: plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 4 : j === 1 ? i % 256 : j === 2 ? i >> 8 : 0))).address })));
        expect(loadSent()).toHaveLength(300);
        oldTabWrites();
        // The 100 oldest are gone for good; the rest still read here.
        expect(loadSent()).toHaveLength(200);
        expect(Math.min(...loadSent().map(k => k.at))).toBe(1_100);
    });
});

describe('the funding screen of 45: the reads after the payment lands', () => {
    it('the round that first sees the payment reads the first gift and the payment itself, not every gift; the 45 records are one write', async () => {
        stubClipboard();
        const chain = createDemoChain();
        await made(45, 'one', chain);
        const b = getBatch()!;
        await save();
        await flush(10);
        const read = vi.spyOn(chain, 'read');
        const detail = vi.spyOn(chain, 'detail');
        const writes = sentWrites();
        payOnce(chain, b.gifts);
        await until(() => text().includes(t('batch.status.all', { n: 45 })));
        await flush(10);
        expect(read.mock.calls.map(c => String(c[0]))).toEqual([b.gifts[0]!.place.address]);
        expect(detail).toHaveBeenCalledTimes(1);
        expect(loadSent()).toHaveLength(45);
        // One write for the first gift's pass, one for the 44 the payment pays.
        expect(writes()).toBe(2);
        expect($('.batch-topup').hidden).toBe(true);
    });

    it('a node that lags and answers "empty" for gifts the payment paid never brings a top-up, not even when every gift is read again', async () => {
        stubClipboard();
        const chain = createDemoChain();
        await made(45, 'one', chain);
        const b = getBatch()!;
        await save();
        const real = chain.read.bind(chain);
        const lag = new Set(b.gifts.slice(1).map(g => g.place.address));
        const read = vi.spyOn(chain, 'read').mockImplementation(async (a: string) => (lag.has(a) ? emptyState : real(a)));
        payOnce(chain, b.gifts);
        await until(() => text().includes(t('batch.status.all', { n: 45 })));
        read.mockClear();
        // Every gift ready: the next round reads them all, and the lagging node says "empty" for 44 of them.
        comeBack();
        await until(() => read.mock.calls.length >= 45);
        await flush(10);
        expect($('.batch-topup').hidden).toBe(true);
        expect(text()).toContain(t('batch.status.all', { n: 45 }));
        expect(all('.batch-row').every(r => r.dataset.state === 'funded')).toBe(true);
    });

    it('a gift the payment left out is offered as a top-up, named, though the funded ones were never read one by one', async () => {
        stubClipboard();
        const chain = createDemoChain();
        await made(45, 'each', chain);
        const b = getBatch()!;
        await save();
        await flush(10);
        const read = vi.spyOn(chain, 'read');
        payOnce(chain, b.gifts.filter((_, i) => i !== 29));
        await until(() => !$('.batch-topup').hidden, 8000);
        expect($('.batch-topup').textContent).toContain(t('batch.topup.body', { n: 1 }));
        // Gift 30 is past the rows in view, and named here.
        expect($('.batch-topup-who').textContent).toBe(`30/45 ${t('people.nth', { n: 30 })}`);
        const asked = new Set(read.mock.calls.map(c => String(c[0])));
        expect(asked).toEqual(new Set([b.gifts[0]!.place.address, b.gifts[29]!.place.address]));
        // Drawn again (a change of language), the screen knows nothing yet: the payment read whole is enough to
        // offer the top-up again, with the 43 funded gifts still never read one by one.
        read.mockClear();
        setLang('de');
        setLang('en');
        expect($('.batch-topup').hidden).toBe(true);
        await until(() => !$('.batch-topup').hidden, 8000);
        expect($('.batch-topup-who').textContent).toBe(`30/45 ${t('people.nth', { n: 30 })}`);
        expect(new Set(read.mock.calls.map(c => String(c[0])))).toEqual(new Set([b.gifts[0]!.place.address, b.gifts[29]!.place.address]));
    });
});

describe('the funding screen: records written when the page is put away', () => {
    /** Three gifts, the first two funded and read; the read of the third never comes back, so the round never ends. */
    async function stuck(): Promise<BatchGift[]> {
        stubClipboard();
        const chain = createDemoChain();
        await made(3, 'each', chain);
        const b = getBatch()!;
        await flush(10);
        const real = chain.read.bind(chain);
        let hung = false;
        vi.spyOn(chain, 'read').mockImplementation((a: string) => {
            if (a !== b.gifts[2]!.place.address) return real(a);
            hung = true;
            return new Promise<PackageState>(() => {});
        });
        chain.fund(b.gifts[0]!.place.address, b.gifts[0]!.sats);
        chain.fund(b.gifts[1]!.place.address, b.gifts[1]!.sats);
        await until(() => hung);
        await flush(10);
        return [...b.gifts];
    }
    it('pagehide writes what is queued', async () => {
        await stuck();
        expect(loadSent()).toHaveLength(0);
        window.dispatchEvent(new Event('pagehide'));
        expect(loadSent()).toHaveLength(2);
    });
    it('the tab put out of sight writes what is queued', async () => {
        await stuck();
        expect(loadSent()).toHaveLength(0);
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        try {
            document.dispatchEvent(new Event('visibilitychange'));
        } finally {
            delete (document as { hidden?: boolean }).hidden;
        }
        expect(loadSent()).toHaveLength(2);
    });
});

describe('the funding screen of 45: records written after each pass of reads', () => {
    it('gifts found funded one by one are written once the pass ends, before the funding transactions are read', async () => {
        stubClipboard();
        const chain = createDemoChain();
        await made(45, 'each', chain);
        const b = getBatch()!;
        await save();
        await flush(10);
        // The first gift's transaction is read; every later one never comes back, so the round never ends.
        const real = chain.detail!.bind(chain);
        let calls = 0;
        chain.detail = vi.fn((id: string) => (++calls === 1 ? real(id) : new Promise<never>(() => {})));
        // Each gift paid by its own transaction: the first gift's pass finds one, the next pass the other four.
        for (const g of b.gifts.slice(0, 5)) chain.fund(g.place.address, g.sats);
        await until(() => calls >= 2);
        await flush(10);
        expect(new Set(loadSent().map(k => k.address))).toEqual(new Set(b.gifts.slice(0, 5).map(g => g.place.address)));
    });
});

describe('the funding screen of 45: its rows', () => {
    it(`${ROWS_STEP} rows, then "show more"; a row's body is built before it opens, by press, Enter or Space; the file still holds every gift`, async () => {
        stubClipboard();
        const chain = createDemoChain();
        await made(45, 'each', chain);
        const b = getBatch()!;
        expect(all('.batch-row')).toHaveLength(ROWS_STEP);
        expect(all('.batch-row .batch-body').every(x => x.childElementCount === 0)).toBe(true);
        // The list of every link, for the file and the copy, is made from the batch, not from the rows.
        const allText = $<HTMLTextAreaElement>('.batch-all').value;
        for (const g of b.gifts) expect(allText).toContain(g.link!);
        const sum = (i: number): HTMLElement => all('.batch-row')[i]!.querySelector('summary')!;
        sum(0).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(all('.batch-row')[0]!.querySelector('.batch-body')!.textContent).toContain(b.gifts[0]!.link!);
        sum(1).dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        expect(all('.batch-row')[1]!.querySelector('.batch-link')).not.toBeNull();
        sum(2).click();
        expect(all('.batch-row')[2]!.querySelector('.batch-link')).not.toBeNull();
        // Opened some other way: built when it says it opened.
        const row3 = all<HTMLDetailsElement>('.batch-row')[3]!;
        row3.open = true;
        row3.dispatchEvent(new Event('toggle'));
        expect(row3.querySelector('.batch-link')).not.toBeNull();
        // Built once only.
        sum(2).click();
        expect(all('.batch-row')[2]!.querySelectorAll('.batch-link')).toHaveLength(1);
        expect(all('.batch-row')[4]!.querySelector('.batch-body')!.childElementCount).toBe(0);
        // Paid: the rows shown later say so at once.
        await save();
        payOnce(chain, b.gifts);
        await until(() => text().includes(t('batch.status.all', { n: 45 })));
        const more = buttonByText(app!.root, t('sent.group.more', { n: 20 }));
        more.click();
        expect(all('.batch-row')).toHaveLength(40);
        expect(document.activeElement).toBe(sum(20));
        expect(all('.batch-row').every(r => r.dataset.state === 'funded')).toBe(true);
        expect(more.textContent).toBe(t('sent.group.more', { n: 5 }));
        more.click();
        expect(all('.batch-row')).toHaveLength(45);
        expect(more.hidden).toBe(true);
        expect(all('.batch-row .batch-n').map(x => x.textContent)).toEqual(Array.from({ length: 45 }, (_, i) => `${i + 1}/45`));
    });

    it('nine gifts: every row whole from the start, as ever', async () => {
        await made(9, 'each');
        expect(all('.batch-row')).toHaveLength(9);
        expect(all('.batch-row').every(r => r.querySelector('.batch-link') !== null)).toBe(true);
        expect($('.batch-more').hidden).toBe(true);
    });
});

describe('the read-back of a long list', () => {
    it(`${READBACK_FIRST} rows, the total, the count and the price always in view; the press still holds every row, shown or not`, async () => {
        const maker = plainGift(new Uint8Array(16).fill(9));
        setOfferForDev('mecha', { sats: 50_000n, payTo: maker.address });
        chooseWrapper('mecha');
        app = boot();
        await flush();
        people(45);
        feeOff();
        submit();
        const read = $('.confirm-step');
        expect(all('.confirm-list .confirm-row:not(.confirm-total)', read)).toHaveLength(READBACK_FIRST);
        expect(read.querySelector('.confirm-list')!.lastElementChild!.classList.contains('confirm-total')).toBe(true);
        expect(read.querySelector('.confirm-total')!.textContent).toContain(`${formatXec(45_000n, 'en')} XEC`);
        expect(read.textContent).toContain(t('people.confirm.body', { n: 45, total: formatXec(45_000n, 'en'), wrapper: 'Mecha' }).slice(0, 30));
        expect($('.confirm-price').textContent).toBe(t('people.confirm.price', { price: '500', all: formatXec(95_000n, 'en') }));
        // The rows folded away are said, under the first line, until every row is shown.
        const folded = read.querySelector<HTMLElement>('.confirm-folded')!;
        expect(folded.hidden).toBe(false);
        expect(folded.textContent).toBe(t('people.confirm.folded', { k: 35 }));
        expect(read.querySelector('.confirm-body')!.nextElementSibling).toBe(folded);
        buttonByText(read, t('sent.group.more', { n: 25 })).click();
        expect(folded.textContent).toBe(t('people.confirm.folded', { k: 10 }));
        // The new rows come before the total, which stays last.
        expect(all('.confirm-list .confirm-row:not(.confirm-total)', read)).toHaveLength(35);
        expect(read.querySelector('.confirm-list')!.lastElementChild!.classList.contains('confirm-total')).toBe(true);
        expect(document.activeElement).toBe(all('.confirm-list .confirm-row', read)[READBACK_FIRST]);
        buttonByText(read, t('sent.group.more', { n: 10 })).click();
        expect(folded.hidden).toBe(true);
        // A row not shown changes after the read-back: the press makes nothing, and the form comes back.
        type(all<HTMLInputElement>('.people-amount')[44]!, '11');
        const hold = buttonByText(app.root, t('create.confirm.hold'));
        hold.click();
        hold.click();
        await flush(10);
        expect(getBatch()).toBeNull();
        expect($('.confirm-step')).toBeNull();
    });

    it('one row folded away is said as one line (its own words), not "1 more lines"', async () => {
        app = boot();
        await flush();
        people(11);
        feeOff();
        submit();
        const folded = $('.confirm-folded');
        expect(folded.hidden).toBe(false);
        expect(folded.textContent).toBe(t('people.confirm.folded1', { k: 1 }));
        expect(folded.textContent).toBe('1 more line is folded: press the button under the list to read it before you hold.');
        buttonByText($('.confirm-step'), t('sent.group.more', { n: 1 })).click();
        expect(folded.hidden).toBe(true);
    });

    it('ten or fewer rows: all of them, no "show more"; a free wrapper has no price line', async () => {
        app = boot();
        await flush();
        people(10);
        feeOff();
        submit();
        expect(all('.confirm-list .confirm-row:not(.confirm-total)')).toHaveLength(10);
        expect($('.confirm-more').hidden).toBe(true);
        expect($('.confirm-folded').hidden).toBe(true);
        expect($('.confirm-price')).toBeNull();
    });
});
