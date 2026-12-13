/**
 * A big link: one guarded link of more than `GIFTS_MAX` gifts, up to `BIG_GIFTS_MAX`. The create step lists no gift
 * above a hundred (a box says what they come to), greys what such a link cannot have and says why; the read-back
 * lists none either; the screen that funds asks for one payment, by Cashtab Web or a copied request, and keeps one
 * record for the whole link.
 */
import { madeBodies } from './guardMade';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { BIG_GIFTS_MAX, GIFTS_MAX, batchFundLinks, bigFundLinks, decodeFragment, deriveKey, formatXec, setGuardedLinksForTests, splitEven } from '../core';
import { getLang, t } from '../i18n';
import '../i18n/all';
import { bigFileLines, bigWords } from './bigGiver';
import { forgetBig, loadBig, rememberBig, type BigSent } from './bigSent';
import { chooseWrapper, draft } from './draft';
import { setOfferForDev } from '../wrappers';
import { plainGift } from '../core/testkit';
import { guardNew, NEW_BIG_WAIT_MS, prepareGuarded } from './guardGiver';
import { setAutoKeep, loadSent } from './kept';
import { clearBatch, getBatch } from './session';
import { boot, buttonByText, flush, resetPage, stubClipboard, type, type Booted } from './testkit';
import { ruleJson } from '../core/guard/rule';
import { bigGuarded, setBigGuardedForTests } from '../core/gate';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    // Big links ship switched off (`core/gate.ts`): these tests are about them.
    setBigGuardedForTests(true);
});
afterEach(() => {
    setGuardedLinksForTests(null);
    setBigGuardedForTests(null);
    app?.stop();
    app = null;
    clearBatch();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string): T[] => [...app!.root.querySelectorAll<T>(sel)];
async function until(fn: () => boolean, ms = 30_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const box = (id: string): HTMLInputElement => $<HTMLInputElement>(`#${id}`);
const mode = (which: 'each' | 'one' | 'guard'): HTMLButtonElement => $<HTMLButtonElement>(`.people-mode [data-mode="${which}"]`);
const opt = (id: string): HTMLButtonElement => $<HTMLButtonElement>(`.opt-btn[data-opt="${id}"]`);
const submit = (): void => void $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const text = (): string => app!.root.textContent ?? '';
/** Type a number into the count box and take it, as Enter does. */
function count(n: number): void {
    type(box('f-count'), String(n));
    box('f-count').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}
/** The page with "several people" open and the guarded link chosen, its choices in view; `total` typed as the total. */
async function guardedOpen(total = '3000'): Promise<void> {
    app = boot();
    await flush();
    type(box('f-amount'), '100');
    opt('people').click();
    mode('guard').click();
    await until(() => app!.root.querySelector('#f-guard-pernet') !== null && (app!.root.querySelector('.big-box') !== null || !bigGuarded()));
    await flush();
    type(box('f-total'), total);
}
/** The read-back and the held press; then waits for `done`. */
async function press(done: () => boolean): Promise<void> {
    submit();
    const hold = buttonByText(app!.root, t('create.confirm.hold'));
    hold.click();
    hold.click();
    await until(done);
    await flush();
}
/** Keep the rescue line (copied): what lets the payment be made. */
async function keep(): Promise<void> {
    buttonByText($('.screen-batch'), t('guard.rescue.copy')).click();
    await flush();
}
/** A batch of `n` gifts made behind one guarded link, on its funding screen. */
async function madeBig(n = 150, total = String(n * 10)): Promise<void> {
    await guardedOpen(total);
    count(n);
    type(box('f-total'), total);
    await press(() => getBatch() !== null && app!.root.querySelector('.screen-batch') !== null);
}

describe('while this page makes no big links (the switch off)', () => {
    it('a guarded link holds 100 at most, as before: no box, no ask, no greying, and nothing larger is sealed', async () => {
        setBigGuardedForTests(false);
        await guardedOpen('3000');
        expect($('.people-lead').textContent).toBe(t('people.lead', { max: GIFTS_MAX }));
        expect(box('f-count').maxLength).toBe(3);
        expect(app!.root.querySelector('.big-box')).toBeNull();
        type($<HTMLInputElement>('.people-row .people-name'), 'Ann');
        count(150);
        expect($('.people-ask').hidden).toBe(true);
        expect(draft.people).toHaveLength(GIFTS_MAX);
        expect($('#f-count-msg').textContent).toBe(t('people.count.clamp.max', { max: GIFTS_MAX }));
        expect(all('.people-row')).toHaveLength(GIFTS_MAX);
        expect(mode('each').disabled).toBe(false);
        expect(opt('token').disabled).toBe(false);
        const m = new Uint8Array(16).fill(5);
        const keys = Array.from({ length: 101 }, (_x, i) => deriveKey(m, i));
        expect(await prepareGuarded({ m, keys, password: undefined, choice: { when: { kind: 'now' }, windowSec: 0, perNet: 2 }, link: { wrapper: 'plain' }, origin: 'https://x.test' })).toEqual({ ok: false, why: 'count' });
        expect(app!.guard.calls.filter(c => c.op === 'new')).toHaveLength(0);
    }, 60_000);
});

describe('the create step of a big link', () => {
    it('a guarded link takes up to 1000 gifts; above 100 no row is drawn, and a box says what they come to', async () => {
        await guardedOpen('3000');
        expect($('.people-lead').textContent).toBe(t('people.lead.big', { max: BIG_GIFTS_MAX, list: GIFTS_MAX }));
        expect(box('f-count').maxLength).toBe(4);
        count(300);
        expect(draft.people).toHaveLength(300);
        expect(all('.people-row')).toHaveLength(0);
        expect($('.people-rows').hidden).toBe(true);
        type(box('f-total'), '3000');
        const big = $('.big-box');
        expect(big.hidden).toBe(false);
        expect(big.textContent).toContain(t('people.big.each', { amount: '10' }));
        // Today's line beside the count stays.
        expect($('#f-count-sum').textContent).toBe(t('people.count.sum.even', { n: 300, total: formatXec(300_000n, 'en') }));
        // The most there is: a thousand, said once reached; more is brought back to it.
        count(1001);
        expect(draft.people).toHaveLength(BIG_GIFTS_MAX);
        expect($('#f-count-msg').textContent).toBe(t('people.count.clamp.max', { max: BIG_GIFTS_MAX }));
        expect(all('.people-row')).toHaveLength(0);
    }, 60_000);

    it('above 100: the two other link kinds, the token, the draw and the board are greyed, each with its reason', async () => {
        await guardedOpen('3000');
        count(101);
        expect(mode('each').disabled).toBe(true);
        expect(mode('one').disabled).toBe(true);
        expect(mode('guard').disabled).toBe(false);
        expect($('.people-guard-not').hidden).toBe(false);
        expect($('.people-guard-not').textContent).toBe(t('people.big.only', { max: GIFTS_MAX }));
        expect(opt('token').disabled).toBe(true);
        expect($('#f-token-not').hidden).toBe(false);
        expect($('#f-token-not').textContent).toBe(t('people.big.token', { max: GIFTS_MAX }));
        expect(opt('token').getAttribute('aria-describedby')).toBe('f-token-not');
        expect(opt('riddle').disabled).toBe(true);
        expect($<HTMLSelectElement>('#f-guard-window').disabled).toBe(true);
        expect(text()).toContain(t('guard.big.window', { max: GIFTS_MAX }));
        expect($<HTMLSelectElement>('#f-guard-board').disabled).toBe(true);
        expect(text()).toContain(t('guard.big.board', { max: GIFTS_MAX }));
        // Back to 100: everything comes back, rows drawn again.
        count(100);
        expect(all('.people-row')).toHaveLength(100);
        expect(mode('each').disabled).toBe(false);
        expect(opt('token').disabled).toBe(false);
        expect($('#f-token-not').hidden).toBe(true);
        expect($<HTMLSelectElement>('#f-guard-board').disabled).toBe(false);
    }, 60_000);

    it('a token on keeps the count at 100; so do the two other link kinds', async () => {
        await guardedOpen('3000');
        opt('token').click();
        count(150);
        expect(draft.people).toHaveLength(GIFTS_MAX);
        expect($('#f-count-msg').textContent).toBe(t('people.count.clamp.max', { max: GIFTS_MAX }));
        $<HTMLButtonElement>('.opt-panel[data-opt="token"] .opt-cancel').click();
        mode('each').click();
        count(150);
        expect(draft.people).toHaveLength(GIFTS_MAX);
    }, 60_000);

    it('shared evenly with something over: how many get one XEC more, and the cents on one', () => {
        // 3001.50 XEC over 300 gifts: 10 XEC each, one of them 11, and the 0.50 on one.
        const parts = splitEven(300_150n, 300)!;
        const w = bigWords(parts, 'even');
        expect(w.head).toBe(t('people.big.each', { amount: '10' }));
        expect(w.lines).toEqual([t('people.big.more', { amount: '11', k: 1 }), t('people.big.cents', { cents: formatXec(50n, 'en') })]);
        // Not an even split of its total (typed by hand, say): the smallest and the largest, whatever it was called.
        expect(bigWords([1000n, 1200n], 'even').range).toEqual(['10 XEC', '12 XEC']);
        // By chance: the smallest and the largest, on two lines.
        const r = bigWords([1000n, 2500n, 1500n], 'random');
        expect(r.head).toBeNull();
        expect(r.range).toEqual(['10 XEC', '25 XEC']);
        // A total that only just covers the least gift: said, so that equal gifts by chance are not a puzzle.
        expect(bigWords([1000n, 1000n, 1000n], 'random').lines).toEqual([t('people.big.flat', { min: '10' })]);
    });

    it('by chance: smallest and largest in the box; "Shuffle again" draws again', async () => {
        await guardedOpen('5000');
        count(200);
        type(box('f-total'), '5000');
        buttonByText(app!.root, t('people.split.random')).click();
        const big = $('.big-box');
        expect(big.querySelectorAll('.big-box-range')).toHaveLength(2);
        expect(big.textContent).toContain(t('people.big.min'));
        expect(big.textContent).toContain(t('people.big.max'));
        const before = draft.people.map(p => p.amount).join();
        buttonByText(app!.root, t('people.split.again')).click();
        expect(draft.people.map(p => p.amount).join()).not.toBe(before);
        expect(draft.people.reduce((a, p) => a + Number(p.amount), 0)).toBeCloseTo(5000, 5);
    }, 60_000);

    it('going above 100 with names typed asks first; keeping stays; going on lets the names go and shares the total', async () => {
        await guardedOpen('2000');
        const name = $<HTMLInputElement>('.people-row .people-name');
        type(name, 'Ann');
        count(120);
        expect($('.people-ask').hidden).toBe(false);
        expect($('.people-ask').textContent).toContain(t('people.big.ask', { list: GIFTS_MAX, n: 120 }));
        expect($('.people-drop').textContent).toBe(t('people.big.go', { n: 120 }));
        $<HTMLButtonElement>('.people-keep').click();
        expect(draft.people).toHaveLength(2);
        expect(draft.people[0]!.name).toBe('Ann');
        count(120);
        $<HTMLButtonElement>('.people-drop').click();
        expect(draft.people).toHaveLength(120);
        expect(draft.people.every(p => p.name === '')).toBe(true);
        expect(draft.split).toBe('even');
        expect(draft.people.reduce((a, p) => a + Number(p.amount), 0)).toBeCloseTo(2000, 5);
        // No names typed: nothing is asked.
        count(50);
        count(150);
        expect($('.people-ask').hidden).toBe(true);
        expect(draft.people).toHaveLength(150);
    }, 60_000);

    it('back to 100 or fewer after a split by chance: the rows come back, drawn again', async () => {
        await guardedOpen('3000');
        count(200);
        type(box('f-total'), '3000');
        buttonByText(app!.root, t('people.split.random')).click();
        count(100);
        expect(all('.people-row')).toHaveLength(100);
        expect(draft.split).toBe('random');
        expect(draft.people.reduce((a, p) => a + Number(p.amount), 0)).toBeCloseTo(3000, 5);
    }, 60_000);

    it('too little for every gift: the reason is the total, and Create points at it', async () => {
        await guardedOpen('500');
        count(200);
        type(box('f-total'), '500');
        expect($<HTMLButtonElement>('button[type=submit]').disabled).toBe(true);
        expect(text()).toContain(t('people.total.low', { min: '10', n: 200, least: formatXec(200_000n, 'en') }));
    }, 60_000);
});

describe('the read-back and the press', () => {
    it('lists no gift; the box says what they come to; Create makes them with the count moving, and the guard is given a minute', async () => {
        await guardedOpen('1500');
        count(150);
        type(box('f-total'), '1500');
        submit();
        const step = $('.confirm-step');
        expect(step.querySelectorAll('.confirm-row:not(.confirm-total)')).toHaveLength(0);
        const body = step.querySelector('.confirm-body')!.textContent!;
        const [, total, wrapper] = body.match(/, (.+) XEC in all, in the (.+) wrapper/)!;
        expect(body).toBe(t('people.confirm.big', { n: 150, total: total!, wrapper: wrapper! }));
        expect(step.querySelector('.big-box')!.textContent).toContain(t('people.big.each', { amount: '10' }));
        expect(step.querySelector<HTMLElement>('.confirm-more')?.hidden ?? true).toBe(true);
        const said: string[] = [];
        const hold = buttonByText(app!.root, t('create.confirm.hold'));
        hold.click();
        hold.click();
        // The page lets itself breathe while it makes them: the count is seen to move.
        await until(() => {
            const s = app!.root.textContent ?? '';
            const m = s.match(/Making gift (\d+) of 150/);
            if (m) said.push(m[1]!);
            return getBatch() !== null;
        });
        expect(said.length).toBeGreaterThan(0);
        await until(() => app!.root.querySelector('.screen-batch') !== null);
        // Before payment the guard is only asked for its quote; the body is written for after the payment.
        expect(app!.guard.calls.map(c => c.op)).toEqual(['quote']);
        // With the end a new link starts with, the rule is shown to the guard with the quote.
        expect(JSON.parse(app!.guard.calls[0]!.body)).toEqual({ count: 150, rule: getBatch()!.guarded!.rule });
        expect((JSON.parse(madeBodies()[0]!) as { gifts: unknown[] }).gifts).toHaveLength(150);
        expect(NEW_BIG_WAIT_MS).toBe(60_000);
        // The root link names its count in its own field, and carries nothing else in its records.
        const b = getBatch()!;
        const root = decodeFragment(b.link!.slice(b.link!.indexOf('#')))!;
        expect(root.rootCount).toBe(150);
        expect(root.count).toBeUndefined();
        expect(root.showAmount).toBeUndefined();
    }, 120_000);

    it('a guard that is busy: try again, or go back; never a plain link above 100', async () => {
        await guardedOpen('1500');
        count(150);
        type(box('f-total'), '1500');
        app!.guard.force = { refused: 'busy' };
        await press(() => app!.root.querySelector('.guard-fail') !== null);
        const fail = $('.guard-fail');
        expect(fail.textContent).toContain(t('guard.fail.busy'));
        expect(fail.textContent).not.toContain(t('guard.fail.plain'));
        expect(fail.textContent).not.toContain(t('guard.fail.plain.why'));
        expect([...fail.querySelectorAll('button')].map(b => b.textContent)).toEqual([t('common.retry'), t('create.confirm.cancel')]);
        app!.guard.force = null;
        buttonByText(fail, t('create.confirm.cancel')).click();
        expect(getBatch()).toBeNull();
    }, 120_000);

    it('a guarded link of 1001 is refused before anything is sealed; 101 is sent', async () => {
        const m = new Uint8Array(16).fill(4);
        const keys = (n: number) => Array.from({ length: n }, (_x, i) => deriveKey(m, i));
        const ask = (n: number) => prepareGuarded({ m, keys: keys(n), password: undefined, choice: { when: { kind: 'now' }, windowSec: 0, perNet: 2 }, link: { wrapper: 'plain' }, origin: 'https://x.test' });
        expect(await ask(1001)).toEqual({ ok: false, why: 'count' });
        expect('send' in (await ask(101))).toBe(true);
        // The wait asked for goes with the request.
        let waited: number | undefined;
        await guardNew(async (_op, _body, w) => ((waited = w), { ok: true }), '{}', [], NEW_BIG_WAIT_MS);
        expect(waited).toBe(NEW_BIG_WAIT_MS);
    }, 60_000);
});

describe('the funding screen of a big link', () => {
    it('the batch funding screen: one payment, Cashtab Web first, the request to copy second, no list, no split, no QR, no token', async () => {
        const clip = stubClipboard();
        const opened: string[] = [];
        vi.spyOn(window, 'open').mockImplementation(u => (opened.push(String(u)), null));
        await madeBig(150);
        const b = getBatch()!;
        const scr = $('.screen-batch');
        expect(scr.textContent).toContain(t('batch.step2.title'));
        expect(scr.textContent).toContain(t('batch.total.label'));
        expect(scr.textContent).toContain(t('batch.fund.webonly'));
        expect(scr.textContent).toContain(t('batch.step2.body', { n: 150, total: formatXec(b.gifts.reduce((a, g) => a + g.sats, 0n), getLang()) }));
        expect(scr.textContent).toContain(t('guard.keepopen'));
        expect(scr.textContent).not.toContain(t('batch.split'));
        expect(scr.textContent).not.toContain(t('batch.tok.title'));
        expect(scr.querySelector('.qr, canvas, img.qr')).toBeNull();
        expect(scr.querySelectorAll('.batch-row, .sbl-row')).toHaveLength(0);
        expect(scr.textContent).not.toContain(t('created.fund.qr'));
        const want = bigFundLinks({ gifts: b.gifts.map(g => ({ place: g.place, sats: g.sats })) });
        // Paid only after the rescue line is kept.
        const web = buttonByText(scr, t('created.fund.web'));
        expect(web.disabled).toBe(true);
        await keep();
        expect(web.disabled).toBe(false);
        web.click();
        expect(opened).toEqual([want.web]);
        // A second way after the first: asked first, said why, as a second opening is on every funding screen.
        const copy = buttonByText(scr, t('batch.big.copy'));
        const before = clip.written.length;
        copy.click();
        expect(clip.written).toHaveLength(before);
        expect(scr.textContent).toContain(t('batch.fund.again'));
        expect(copy.textContent).toBe(t('batch.fund.sure'));
        copy.click();
        await flush();
        expect(clip.written.at(-1)).toBe(want.bip21);
        // No record before the server took the link; no record for each gift.
        expect(loadBig()).toHaveLength(0);
        expect(loadSent()).toHaveLength(0);
    }, 120_000);

    it('the one record of a big link is written once the server took it, never a key or a link', async () => {
        stubClipboard();
        await madeBig(150);
        const b = getBatch()!;
        await keep();
        const txid = 'ce'.repeat(32);
        const tx = { txid, inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: b.gifts.map(g => ({ sats: g.sats, script: g.place.script })) };
        b.gifts.forEach((g, i) => app!.chain.fund(g.place.address, g.sats, { txid, outIdx: i, tx }));
        await until(() => b.guarded!.registered === true);
        const told = app!.guard.calls.filter(c => c.op === 'new');
        expect(told.at(-1)!.wait).toBe(NEW_BIG_WAIT_MS);
        const rec = loadBig();
        expect(rec).toHaveLength(1);
        expect(rec[0]).toMatchObject({ n: 150, sats: String(150_000n + 150n * (b.feeCovered ?? 0n)), rule: ruleJson(b.guarded!.rule), until: b.guarded!.forgetAt });
        expect(JSON.stringify(rec)).not.toMatch(/ecash:|#|egift-rescue|http/);
        expect(loadSent()).toHaveLength(0);
    }, 120_000);

    it('funded in one transaction: every gift counted from a few reads, the link to post comes', async () => {
        stubClipboard();
        await madeBig(120);
        const b = getBatch()!;
        await keep();
        const txid = 'cd'.repeat(32);
        const tx = { txid, inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: b.gifts.map(g => ({ sats: g.sats, script: g.place.script })) };
        const read = vi.spyOn(app!.chain, 'read');
        // What the page read before it told the guard (the guard then reads for itself).
        let pageReads = -1;
        app!.guard.before = op => {
            if (op === 'new' && pageReads < 0) pageReads = read.mock.calls.length;
        };
        b.gifts.forEach((g, i) => app!.chain.fund(g.place.address, g.sats, { txid, outIdx: i, tx }));
        await until(() => text().includes(t('batch.status.all', { n: 120 })));
        await until(() => pageReads >= 0);
        // Not every gift read one by one.
        expect(pageReads).toBeLessThan(20);
        expect($('.screen-batch .step--send').hidden).toBe(false);
    }, 120_000);

    it('a wallet that leaves gifts out: one top-up for those alone, said how many', async () => {
        const opened: string[] = [];
        vi.spyOn(window, 'open').mockImplementation(u => (opened.push(String(u)), null));
        stubClipboard();
        await madeBig(130);
        const b = getBatch()!;
        await keep();
        const txid = 'ef'.repeat(32);
        const paid = b.gifts.slice(0, 125);
        const tx = { txid, inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: paid.map(g => ({ sats: g.sats, script: g.place.script })) };
        paid.forEach((g, i) => app!.chain.fund(g.place.address, g.sats, { txid, outIdx: i, tx }));
        await until(() => text().includes(t('batch.status.some', { k: 125, n: 130 })));
        // Not at once: a wallet that sends in parts sends the later ones a little later.
        await new Promise(r => setTimeout(r, 2500));
        expect($('.batch-topup').hidden).toBe(true);
        // The wallet's second part lands; half a minute on, what is still empty is left out.
        const later = 'fa'.repeat(32);
        const part = b.gifts.slice(125, 127);
        part.forEach((g, i) => app!.chain.fund(g.place.address, g.sats, { txid: later, outIdx: i, tx: { txid: later, inputs: tx.inputs, outputs: part.map(x => ({ sats: x.sats, script: x.place.script })) } }));
        const real = Date.now.bind(Date);
        vi.spyOn(Date, 'now').mockImplementation(() => real() + 31_000);
        // The tab put away and brought back: the page reads again at once.
        let hidden = true;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        document.dispatchEvent(new Event('visibilitychange'));
        hidden = false;
        document.dispatchEvent(new Event('visibilitychange'));
        await until(() => text().includes(t('batch.topup.body', { n: 3 })), 10_000);
        delete (document as { hidden?: boolean }).hidden;
        const top = $('.batch-topup');
        buttonByText(top, t('created.fund.web')).click();
        expect(opened.at(-1)).toContain(b.gifts[129]!.place.address.replace('ecash:', ''));
    }, 120_000);
    it('a paid wrapper: the top-up for gifts left out pays no price again, and says they open in the default wrapper', async () => {
        const opened: string[] = [];
        vi.spyOn(window, 'open').mockImplementation(u => (opened.push(String(u)), null));
        stubClipboard();
        const maker = plainGift(new Uint8Array(16).fill(9));
        const offer = { sats: 50_000n, payTo: maker.address };
        setOfferForDev('mecha', offer);
        try {
            chooseWrapper('mecha');
            await madeBig(130);
            const b = getBatch()!;
            expect(b.wrapper).toBe('mecha');
            await keep();
            // The one payment carries the price once.
            const want = bigFundLinks({ gifts: b.gifts.map(g => ({ place: g.place, sats: g.sats })), paid: { wrapper: 'mecha', offer } });
            buttonByText($('.screen-batch'), t('created.fund.web')).click();
            expect(opened).toEqual([want.web]);
            const txid = 'ab'.repeat(32);
            const paid = b.gifts.slice(0, 125);
            const tx = { txid, inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: paid.map(g => ({ sats: g.sats, script: g.place.script })) };
            paid.forEach((g, i) => app!.chain.fund(g.place.address, g.sats, { txid, outIdx: i, tx }));
            await until(() => text().includes(t('batch.status.some', { k: 125, n: 130 })));
            const real = Date.now.bind(Date);
            vi.spyOn(Date, 'now').mockImplementation(() => real() + 31_000);
            let hidden = true;
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
            document.dispatchEvent(new Event('visibilitychange'));
            hidden = false;
            document.dispatchEvent(new Event('visibilitychange'));
            await until(() => text().includes(t('batch.big.topup', { n: 5 })), 10_000);
            delete (document as { hidden?: boolean }).hidden;
            expect(text()).not.toContain(t('batch.topup.paid', { n: 5 }));
            buttonByText($('.batch-topup'), t('created.fund.web')).click();
            const left = b.gifts.slice(125).map(g => ({ place: g.place, sats: g.sats }));
            expect(opened.at(-1)).toBe(batchFundLinks({ gifts: left }).web);
            expect(opened.at(-1)).not.toContain(maker.address.replace('ecash:', ''));
        } finally {
            setOfferForDev('mecha', null);
        }
    }, 120_000);
});

describe('the record of a link never paid', () => {
    it('Start over before any payment, and before a wallet was opened: the record goes too', async () => {
        stubClipboard();
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        await madeBig(110);
        // Nothing was paid, so the server never took the link: there is no record to take away.
        expect(loadBig()).toHaveLength(0);
        buttonByText($('.screen-batch'), t('batch.startover')).click();
        expect(loadBig()).toHaveLength(0);
        expect(getBatch()).toBeNull();
    }, 120_000);
});

describe('the giver\'s file and record', () => {
    it('the rescue file of a big link lists no gift: how many, and what they come to', () => {
        const lines = bigFileLines(Array.from({ length: 300 }, () => 1000n), 'even');
        expect(lines).toEqual([t('people.count.sum.typed', { n: 300, total: formatXec(300_000n, 'en') }), t('people.big.each', { amount: '10' })]);
        const random = bigFileLines([1000n, 3000n, 2000n], 'random');
        expect(random).toContain(`${t('people.big.min')}: 10 XEC`);
        expect(random).toContain(`${t('people.big.max')}: 30 XEC`);
    });

    it('a record is read field by field; anything else is let go; none is written while records are off', () => {
        const ok: BigSent = { at: Date.now(), n: 300, sats: '300000', min: '1000', max: '1000', wrapper: 'plain', rule: '{"v":1}', until: Math.floor(Date.now() / 1000) + 86400 };
        // A rule that does not read is no record.
        expect(rememberBig(ok)).toBe(false);
        const rule = ruleJson({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 2, password: false } as never);
        expect(rememberBig({ ...ok, rule })).toBe(true);
        expect(loadBig()).toHaveLength(1);
        // A link this page did not see taken: neither rule nor day. One without the other is no record.
        const { rule: _r, until: _u, ...untaken } = ok;
        expect(rememberBig({ ...untaken, at: ok.at + 1 })).toBe(true);
        expect(loadBig()[0]).not.toHaveProperty('rule');
        expect(rememberBig({ ...untaken, at: ok.at + 2, rule })).toBe(false);
        expect(rememberBig({ ...untaken, at: ok.at + 3, until: ok.until })).toBe(false);
        forgetBig(ok.at + 1);
        expect(loadBig()).toHaveLength(1);
        for (const bad of [{ n: 100 }, { n: 1001 }, { min: '2000' }, { sats: '1' }, { at: -1 }, { until: 1 }, { sats: 'x' }]) {
            localStorage.setItem('gift.big', JSON.stringify([{ ...ok, rule, ...bad }]));
            expect(loadBig(), JSON.stringify(bad)).toEqual([]);
        }
        localStorage.setItem('gift.big', JSON.stringify([{ ...ok, rule, link: 'https://x/#1', key: 'aa' }]));
        expect(Object.keys(loadBig()[0]!)).not.toContain('link');
        forgetBig(ok.at);
        expect(localStorage.getItem('gift.big')).toBeNull();
        setAutoKeep(false);
        expect(rememberBig({ ...ok, rule })).toBe(false);
        expect(localStorage.getItem('gift.big')).toBeNull();
    });
});

describe('a big link the server did not take after payment', () => {
    it('offers trying again and taking every gift back, never a plain link', async () => {
        stubClipboard();
        await madeBig(120);
        const b = getBatch()!;
        await keep();
        app!.guard.force = { refused: 'unfunded' };
        const txid = 'cf'.repeat(32);
        const tx = { txid, inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: b.gifts.map(g => ({ sats: g.sats, script: g.place.script })) };
        b.gifts.forEach((g, i) => app!.chain.fund(g.place.address, g.sats, { txid, outIdx: i, tx }));
        await until(() => app!.root.querySelector('.guard-new-fail:not([hidden])') !== null);
        const box = $('.guard-new-fail');
        expect(box.querySelector('.guard-plain')).toBeNull();
        expect(box.querySelector('.guard-takeback')).not.toBeNull();
        expect(box.querySelector('.guard-retry')).not.toBeNull();
        // Its gifts were seen paid: "Gifts sent" keeps a card of it, with no rule, since the server did not take it.
        const rec = loadBig();
        expect(rec).toHaveLength(1);
        expect(rec[0]!.n).toBe(120);
        expect(rec[0]!.rule).toBeUndefined();
        expect(rec[0]!.until).toBeUndefined();
        buttonByText(box, t('guard.new.takeback')).click();
        await until(() => box.querySelector('.take-all-line') !== null);
    }, 120_000);
});
