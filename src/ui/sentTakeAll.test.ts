/*
 * The giver's way back on "Gifts sent" for a guarded link (`sentTakeAll.ts`), against the pretend chain: the rescue line
 * pasted into a card's box, what is left read and said, one press that takes it all home (or gift by gift for a link of
 * at most a hundred gifts), a line of another link refused, and nothing of the line kept anywhere.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Address } from 'ecash-lib';
import { createDemoChain, setGuardedLinksForTests, type DemoChain } from '../core';
import { encodeLink } from '../core/link';
import { formatXec } from '../core/money';
import { rescueLine } from '../core/rescue';
import { forgetTakes, guardedRootGifts, readLeft, takeAllEstimate, type RootGift } from '../core/takeAll';
import { plainGift } from '../core/testkit';
import type { CoinToken, PackageLink, TxDetail } from '../core/types';
import { t, tables_forTest } from '../i18n';
const t_ = t;
import { loadBig, rememberBig } from './bigSent';
import { forgetSent, loadSent, rememberSent, rememberSentMany } from './kept';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { shortDest, shortId } from './amount';
import { topUp } from './sentTakeAll';
import { linkMark } from '../core/linkMark';
import { capFirst, fmtDay } from './guardWords';
import { fmtEnd, fmtWhen } from './timedText';

const O = 'https://egift.cash';
const RULE = JSON.stringify({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false });
const secret = Uint8Array.from({ length: 16 }, (_, i) => 120 + i);
const other = Uint8Array.from({ length: 16 }, (_, i) => 30 + i);
const home = plainGift(new Uint8Array(16).fill(9));
const elsewhere = plainGift(new Uint8Array(16).fill(8));
const root = (s: Uint8Array, n: number): PackageLink => ({ version: 1, secret: s, wrapper: 'lixi', many: true, ...(n > 100 ? { rootCount: n } : n > 9 ? { count: n } : {}) });
const lineOf = (s: Uint8Array, n: number): string => rescueLine(encodeLink(root(s, n), O));
const giftsOf = (s: Uint8Array, n: number): readonly RootGift[] => guardedRootGifts(lineOf(s, n))!.gifts;
const xec = (sats: bigint): string => formatXec(sats, 'en');
const ALLOWED = new Set(['gift.lang', 'gift.kept', 'gift.sent', 'gift.auto', 'gift.links', 'gift.big', 'gift.dest']);

let app: Booted | null = null;
/** What the page asked in a confirm, answered yes unless a test says otherwise. */
let asked: string[] = [];
let answer = true;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    forgetTakes();
    asked = [];
    answer = true;
    vi.spyOn(window, 'confirm').mockImplementation(q => {
        asked.push(String(q));
        return answer;
    });
});
afterEach(() => {
    vi.restoreAllMocks();
    setGuardedLinksForTests(null);
    app?.stop();
    app = null;
    document.body.replaceChildren();
});

async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const $ = <T extends HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;
const texts = (root: ParentNode, sel: string): string[] => [...root.querySelectorAll(sel)].map(x => x.textContent ?? '');

/** The three records of a guarded batch of three gifts, as the giver's page keeps them. */
function rememberThree(until = Math.floor(Date.now() / 1000) + 30 * 86400, rule = RULE): void {
    const at = Date.now() - 60_000;
    const g = giftsOf(secret, 3);
    expect(rememberSentMany([0, 1, 2].map(i => ({ address: g[i]!.place.address, at: at + i, wrapper: 'lixi', sats: '100000', part: `${i + 1}/3`, rule, until })))).toBe(true);
}

/** Open "Gifts sent" and the way back of the card (or the box at the top), and wait for its box. */
async function openBox(d: DemoChain, sel = '.guard-sent-fold'): Promise<HTMLDetailsElement> {
    app = boot(d, { stay: true });
    await flush();
    buttonByText(app.root, t('sent.nav')).click();
    await flush();
    await until(() => app!.root.querySelector(sel) !== null);
    const fold = $<HTMLDetailsElement>(app.root, sel);
    fold.open = true;
    fold.dispatchEvent(new Event('toggle'));
    await until(() => fold.querySelector('textarea.take-all-line') !== null);
    return fold;
}
const paste = (fold: HTMLElement, text: string): void => type($<HTMLTextAreaElement>(fold, 'textarea.take-all-line'), text);
const head = (fold: HTMLElement): string => $(fold, '.take-all-head').textContent ?? '';
/** Paste the line and wait until what is left is said. */
async function pasteAndRead(fold: HTMLElement, text: string): Promise<void> {
    paste(fold, text);
    await until(() => !$(fold, '.take-all-work').hidden);
}
async function takeTo(fold: HTMLElement, to: string): Promise<void> {
    type($<HTMLInputElement>(fold, '.take-all-form input'), to);
    // Where it goes is said with the amount before the press.
    expect($(fold, '.take-all-net').textContent).toContain(t('take.confirm.to', { to: shortDest(to) }));
    $<HTMLButtonElement>(fold, '.take-all-go').click();
}
/** No record of the browser holds the line, the link or anything but the keys the page is allowed. */
function nothingKept(line: string): void {
    const tail = line.slice('egift-rescue:'.length);
    for (const k of Object.keys(localStorage)) {
        expect(ALLOWED.has(k), k).toBe(true);
        const v = localStorage.getItem(k) ?? '';
        expect(v.includes(tail), k).toBe(false);
        expect(v.includes('egift-rescue'), k).toBe(false);
    }
}

describe('the way back of a guarded batch of three gifts', () => {
    it('reads what is left from the pasted line, takes it all home in one press, and keeps nothing of the line', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        d.fund(g[1]!.place.address, 100_000n);
        // A top-up: a second payment to the first gift.
        d.fund(g[0]!.place.address, 5_000n);
        rememberThree();
        const fold = await openBox(d);
        const line = lineOf(secret, 3);
        await pasteAndRead(fold, line);
        expect(head(fold)).toBe(t('sent.all.left', { k: 2, n: 3, amount: xec(205_000n) }));
        expect($(fold, '.take-all-net').textContent).toMatch(/^Taken to this wallet, it comes to 2,0\d\d(\.\d\d)? XEC \(after \d(\.\d\d)? XEC of network fee\)\.$/);
        // Gift by gift: the two that hold XEC.
        expect(texts(fold, '.take-all-row span')).toEqual([`${t('people.nth', { n: 1 })} · ${xec(105_000n)} XEC`, `${t('people.nth', { n: 2 })} · ${xec(100_000n)} XEC`]);
        // Still handed out by the server: said beside the button.
        expect($(fold, '.take-all-live').textContent).toContain('anyone who opens the link after that gets nothing');
        await takeTo(fold, home.address);
        await until(() => texts(fold, '.take-all-tx').length === 1 && $(fold, '.take-all-tx').dataset.state === 'final');
        await until(() => head(fold) === t('sent.all.left', { k: 0, n: 3, amount: xec(0n) }));
        expect(texts(fold, '.take-all-notes p')).toEqual([t('sent.all.none')]);
        const got = (await d.read(home.address)).xecSats;
        expect(got).toBeGreaterThan(204_000n);
        expect(got).toBeLessThan(205_000n);
        // Out of the box once the take is tried, and in no storage at any time.
        expect($<HTMLTextAreaElement>(fold, 'textarea.take-all-line').value).toBe('');
        nothingKept(line);
    }, 40_000);

    it('a line of another link, or text that is no rescue line, is said so and nothing is read or taken', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        const mine = giftsOf(other, 3);
        d.fund(mine[0]!.place.address, 100_000n);
        rememberThree();
        const fold = await openBox(d);
        paste(fold, lineOf(other, 3));
        expect($(fold, '.take-all-said').textContent).toBe(t('sent.all.other'));
        expect($(fold, '.take-all-work').hidden).toBe(true);
        paste(fold, lineOf(other, 300));
        expect($(fold, '.take-all-said').textContent).toBe(t('sent.all.other'));
        // The root pasted as a plain link is not a rescue line.
        paste(fold, encodeLink(root(secret, 3), O));
        expect($(fold, '.take-all-said').textContent).toBe(t('sent.all.notline'));
        paste(fold, 'hello');
        expect($(fold, '.take-all-said').textContent).toBe(t('sent.all.notline'));
        await flush();
        expect((await d.read(mine[0]!.place.address)).xecSats).toBe(100_000n);
        expect((await d.read(g[0]!.place.address)).xecSats).toBe(100_000n);
    }, 40_000);

    it('gift by gift: one press takes that gift alone', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        d.fund(g[2]!.place.address, 70_000n);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        type($<HTMLInputElement>(fold, '.take-all-form input'), home.address);
        $<HTMLButtonElement>(fold, '.take-all-row[data-index="2"] button').click();
        await until(() => head(fold) === t('sent.all.left', { k: 1, n: 3, amount: xec(100_000n) }));
        expect((await d.read(g[0]!.place.address)).xecSats).toBe(100_000n);
        expect((await d.read(g[2]!.place.address)).kind).toBe('taken');
    }, 40_000);

    it('a coin still arriving and a token coin are left and said; no press is asked for where there is no button', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        d.fund(g[1]!.place.address, 50_000n, { final: false });
        d.fund(g[2]!.place.address, 546n, { token: true });
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        expect(texts(fold, '.take-all-notes p')).toEqual([t('sent.all.arriving', { n: 1 }), t('sent.all.token', { n: 1 })]);
        // Only the final coin is counted in what arrives, and offered gift by gift.
        expect(fold.querySelectorAll('.take-all-row').length).toBe(1);
        await takeTo(fold, home.address);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        await until(() => head(fold) === t('sent.all.left', { k: 1, n: 3, amount: xec(50_000n) }));
        expect(texts(fold, '.take-all-notes p')).toEqual([t('sent.all.arriving', { n: 1 }), t('sent.all.token', { n: 1 })]);
        expect(texts(fold, '.take-all-after p')).toEqual([t('take.confirm.to', { to: home.address })]);
        expect((await d.read(g[1]!.place.address)).xecSats).toBe(50_000n);
        expect((await d.read(g[2]!.place.address)).hasToken).toBe(true);
    }, 40_000);

    /** What of the form can be seen: its field, its button to take with, "Read again", and the button that pays XEC in. */
    const seen = (fold: HTMLElement): boolean[] => {
        const inForm = (sel: string): boolean => !$(fold, '.take-all-form').hidden && !$(fold, sel).hidden;
        return [inForm('.take-all-form .field'), inForm('.take-all-go'), inForm('.take-all-short') && inForm('.take-all-reread'), inForm('.take-all-short') && inForm('.take-all-pay')];
    };

    it('only XEC still arriving is left after a take: "Read again" alone is there, and brings the form back once it is final', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        d.fund(g[1]!.place.address, 50_000n, { final: false });
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        // Not before a take: the line is still in its box.
        expect(seen(fold)).toEqual([true, true, false, false]);
        await takeTo(fold, home.address);
        await until(() => head(fold) === t('sent.all.left', { k: 1, n: 3, amount: xec(50_000n) }));
        expect(seen(fold)).toEqual([false, false, true, false]);
        d.steal(g[1]!.place.address);
        d.fund(g[1]!.place.address, 50_000n);
        $<HTMLButtonElement>(fold, '.take-all-reread').click();
        await until(() => !$(fold, '.take-all-go').hidden);
        expect(seen(fold)).toEqual([true, true, false, false]);
        expect($<HTMLButtonElement>(fold, '.take-all-go').disabled).toBe(false);
        // A line pasted anew is read as at first: nothing of the form where only arriving XEC is there.
        d.steal(g[1]!.place.address);
        d.fund(g[1]!.place.address, 50_000n, { final: false });
        await pasteAndRead(fold, lineOf(secret, 3));
        expect($(fold, '.take-all-form').hidden).toBe(true);
    }, 40_000);

    it('a place no node answered for is left after a take: "Read again" alone is there, and reads it', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        d.fund(g[1]!.place.address, 70_000n);
        const [readMany, read] = [d.readMany.bind(d), d.read.bind(d)];
        let deaf = true;
        d.readMany = async a => {
            if (deaf) throw new Error('down');
            return readMany(a);
        };
        d.read = async a => {
            if (deaf && a === g[1]!.place.address) throw new Error('down');
            return read(a);
        };
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        expect(seen(fold)).toEqual([true, true, false, false]);
        await takeTo(fold, home.address);
        await until(() => head(fold) === t('sent.all.left', { k: 0, n: 3, amount: xec(0n) }));
        expect(seen(fold)).toEqual([false, false, true, false]);
        // That none is left is not said beside it: that place may hold one.
        expect(texts(fold, '.take-all-notes p')).toEqual([t('sent.all.unread', { n: 1 })]);
        deaf = false;
        $<HTMLButtonElement>(fold, '.take-all-reread').click();
        await until(() => head(fold) === t('sent.all.left', { k: 1, n: 3, amount: xec(70_000n) }));
        expect(seen(fold)).toEqual([true, true, false, false]);
        expect($<HTMLButtonElement>(fold, '.take-all-go').disabled).toBe(false);
    }, 40_000);

    it('a gift pressed on its own and gone already, a place still not read: what is left is read again, and that none is left is said only once every place is read', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        const [readMany, read] = [d.readMany.bind(d), d.read.bind(d)];
        let deaf = true;
        d.readMany = async a => {
            if (deaf) throw new Error('down');
            return readMany(a);
        };
        d.read = async a => {
            if (deaf && a === g[1]!.place.address) throw new Error('down');
            return read(a);
        };
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        type($<HTMLInputElement>(fold, '.take-all-form input'), home.address);
        d.steal(g[0]!.place.address);
        $<HTMLButtonElement>(fold, '.take-all-row button').click();
        await until(() => head(fold) === t('sent.all.left', { k: 0, n: 3, amount: xec(0n) }));
        expect(texts(fold, '.take-all-notes p')).toEqual([t('sent.all.unread', { n: 1 })]);
        expect(fold.textContent).not.toContain(t('sent.all.none'));
        expect(seen(fold)).toEqual([false, false, true, false]);
        deaf = false;
        $<HTMLButtonElement>(fold, '.take-all-reread').click();
        await until(() => texts(fold, '.take-all-notes p')[0] !== t('sent.all.unread', { n: 1 }));
        expect(texts(fold, '.take-all-notes p')).toEqual([t('sent.all.none')]);
    }, 40_000);

    it('a coin that was arriving is final once the take is over: pressing again is offered, by a button that is on, and it brings it', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        d.fund(g[1]!.place.address, 50_000n, { final: false });
        const settle = d.settle.bind(d);
        let done = false;
        d.settle = (...a) => {
            if (!done) {
                done = true;
                d.steal(g[1]!.place.address);
                d.fund(g[1]!.place.address, 50_000n);
            }
            return settle(...a);
        };
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        await takeTo(fold, home.address);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final' && head(fold) === t('sent.all.left', { k: 1, n: 3, amount: xec(50_000n) }));
        expect(texts(fold, '.take-all-after p')).toEqual([t('take.confirm.to', { to: home.address }), t('sent.all.again')]);
        const go = $<HTMLButtonElement>(fold, '.take-all-go');
        expect([go.disabled, $(fold, '.take-all-form').hidden]).toEqual([false, false]);
        go.click();
        await until(() => head(fold) === t('sent.all.left', { k: 0, n: 3, amount: xec(0n) }));
        expect(texts(fold, '.take-all-after p')).not.toContain(t('sent.all.again'));
    }, 40_000);

    it('a gift a receiver takes at the same moment: read again, built anew without it, and said', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        for (const i of [0, 1, 2]) d.fund(g[i]!.place.address, 100_000n);
        const send = d.broadcast.bind(d);
        let n = 0;
        d.broadcast = raw => {
            if (++n === 1) d.steal(g[1]!.place.address);
            return send(raw);
        };
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        await takeTo(fold, home.address);
        await until(() => texts(fold, '.take-all-after p').includes(t('sent.all.rebuilt')));
        await until(() => [...fold.querySelectorAll<HTMLElement>('.take-all-tx')].some(x => x.dataset.state === 'final'));
        const got = (await d.read(home.address)).xecSats;
        expect(got).toBeGreaterThan(199_000n);
        expect(got).toBeLessThan(200_000n);
    }, 40_000);

    it('while a take may still be on its way, a take to another address is refused and nothing is sent', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        d.fund(g[1]!.place.address, 100_000n);
        d.nextVerdict('unknown');
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        await takeTo(fold, home.address);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'sent');
        await until(() => !$<HTMLButtonElement>(fold, '.take-all-go').disabled);
        const send = d.broadcast.bind(d);
        let sent = 0;
        d.broadcast = raw => {
            sent++;
            return send(raw);
        };
        await takeTo(fold, elsewhere.address);
        await until(() => texts(fold, '.take-all-after p').length > 0);
        expect(texts(fold, '.take-all-after p')).toEqual([t('sent.all.elsewhere', { to: home.address })]);
        expect(sent).toBe(0);
        expect((await d.read(elsewhere.address)).kind).not.toBe('funded');
    }, 40_000);

    it('an address that is one of the link\'s own places is refused under the field', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        const go = $<HTMLButtonElement>(fold, '.take-all-go');
        const field = $<HTMLInputElement>(fold, '.take-all-form input');
        // Nothing typed: the button is off, and nothing is said against the empty field.
        expect(go.disabled).toBe(true);
        expect($(fold, '.take-all-form .field-msg').textContent).toBe('');
        type(field, g[5]!.place.address);
        expect($(fold, '.take-all-form .field-msg').textContent).toBe(t('take.addr.link'));
        expect(go.disabled).toBe(true);
        type(field, 'ecash:nope');
        expect($(fold, '.take-all-form .field-msg').textContent).toBe(t('take.addr.bad'));
        expect(go.disabled).toBe(true);
        go.click();
        type(field, home.address);
        expect(go.disabled).toBe(false);
        expect((await d.read(g[0]!.place.address)).xecSats).toBe(100_000n);
    }, 40_000);

    it('the box at the top of the page takes any guarded link\'s line, with no card', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const mine = giftsOf(other, 3);
        d.fund(mine[1]!.place.address, 80_000n);
        rememberThree();
        const fold = await openBox(d, '.sent-paste-fold');
        expect(fold.querySelector('summary')!.textContent).toBe(t('sent.paste.sum'));
        await pasteAndRead(fold, lineOf(other, 3));
        // Its count is not in a link of fewer than ten gifts: "k left" alone.
        expect(head(fold)).toBe(t('sent.all.left.some', { k: 1, amount: xec(80_000n) }));
        // It does not know the link's date: what may be so is said, and no question is asked.
        expect($(fold, '.take-all-live').textContent).toBe(t('sent.all.live.maybe'));
        await takeTo(fold, home.address);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        expect(asked).toEqual([]);
    }, 40_000);

    it('a link still handed out asks once before everything is taken; "no" sends nothing; gift by gift does not ask', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        d.fund(g[1]!.place.address, 100_000n);
        const forget = Math.floor(Date.now() / 1000) + 30 * 86400;
        rememberThree(forget);
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        answer = false;
        await takeTo(fold, home.address);
        expect(asked).toEqual([t('sent.all.live', { date: fmtDay(forget) })]);
        await flush();
        expect(fold.querySelectorAll('.take-all-tx').length).toBe(0);
        expect((await d.read(g[0]!.place.address)).xecSats).toBe(100_000n);
        $<HTMLButtonElement>(fold, '.take-all-row[data-index="1"] button').click();
        await until(() => head(fold) === t('sent.all.left', { k: 1, n: 3, amount: xec(100_000n) }));
        expect(asked.length).toBe(1);
    }, 40_000);

    it('a page out of sight for a while and drawn again keeps its box: the take under way finishes and says so', async () => {
        const d = createDemoChain({ delayMs: 400 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        const box = $(fold, '.take-all');
        await takeTo(fold, home.address);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'sent');
        // Away to the wallet for more than ten seconds, then back: the list is drawn again.
        const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        const now = Date.now();
        vi.spyOn(Date, 'now').mockReturnValue(now + 11_000);
        state.mockReturnValue('visible');
        document.dispatchEvent(new Event('visibilitychange'));
        vi.mocked(Date.now).mockRestore();
        const again = $<HTMLDetailsElement>(app!.root, '.guard-sent-fold');
        expect(again).not.toBe(fold);
        expect(again.open).toBe(true);
        expect($(again, '.take-all')).toBe(box);
        await until(() => $(again, '.take-all-tx')?.dataset.state === 'final');
        await until(() => head(again) === t('sent.all.left', { k: 0, n: 3, amount: xec(0n) }));
    }, 40_000);

    it('the shop has a quiet way to the box at the top of "Gifts sent", with no record kept at all', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const mine = giftsOf(other, 3);
        d.fund(mine[0]!.place.address, 80_000n);
        app = boot(d, { stay: true });
        await flush();
        expect(app.root.querySelector('.home-card-row button[class*="home-rescue"]')).not.toBeNull();
        buttonByText(app.root, t('sent.paste.nav')).click();
        await flush();
        const fold = $<HTMLDetailsElement>(app.root, '.sent-paste-fold');
        expect(fold.open).toBe(true);
        await until(() => fold.querySelector('textarea.take-all-line') !== null);
        await pasteAndRead(fold, lineOf(other, 3));
        await takeTo(fold, home.address);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
    }, 40_000);
});

describe('the card of a big link (more than a hundred gifts)', () => {
    /** One wallet payment that funds every gift, as one transaction of many outputs. */
    function fundAll(d: DemoChain, gifts: readonly RootGift[], sats: bigint): void {
        const txid = 'ab'.repeat(32);
        const tx: TxDetail = { txid, inputs: [`76a914${'11'.repeat(20)}88ac`], outputs: gifts.map(g => ({ sats, script: g.place.script })) };
        gifts.forEach((g, j) => d.fund(g.place.address, sats, { txid, outIdx: j, tx }));
    }

    it('is drawn only from its record; a line of 300 gifts is read and taken home in one transaction', async () => {
        const d = createDemoChain({ delayMs: 5 });
        // No record (big links switched off make none): no card.
        app = boot(d, { stay: true });
        await flush();
        expect(app.root.querySelector('.sent-big')).toBeNull();
        app.stop();
        app = null;
        document.body.replaceChildren();

        const gifts = giftsOf(secret, 300);
        fundAll(d, gifts, 1_000n);
        const until1 = Math.floor(Date.now() / 1000) + 30 * 86400;
        expect(rememberBig({ at: Date.now() - 60_000, n: 300, sats: '300000', min: '1000', max: '1000', wrapper: 'lixi', rule: RULE, until: until1, mark: linkMark(gifts[0]!.place.script) })).toBe(true);
        const fold = await openBox(d, '.sent-big .guard-sent-fold');
        const card = fold.closest('.sent-big')!;
        expect(texts(card, '.kept-line')).toEqual([t('sent.group.title', { n: 300 }), t('sent.big.even', { total: xec(300_000n), each: xec(1_000n) })]);
        // No list of gifts.
        expect(card.querySelector('.sent-rows, .sent-row')).toBeNull();
        // The line of a smaller link is another link's.
        paste(fold, lineOf(secret, 3));
        expect($(fold, '.take-all-said').textContent).toBe(t('sent.all.other'));
        // Another link of the same size: its mark is not the card's.
        paste(fold, lineOf(other, 300));
        expect($(fold, '.take-all-said').textContent).toBe(t('sent.all.other'));
        await pasteAndRead(fold, lineOf(secret, 300));
        expect(head(fold)).toBe(t('sent.all.left', { k: 300, n: 300, amount: xec(300_000n) }));
        // Above a hundred gifts: the one button, no gift by gift.
        expect($(fold, '.take-all-each-fold').hidden).toBe(true);
        await takeTo(fold, home.address);
        // Still handed out: asked once, in the words of the box beside the button.
        expect(asked).toEqual([t('sent.all.live', { date: fmtDay(until1) })]);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        expect(fold.querySelectorAll('.take-all-tx').length).toBe(1);
        await until(() => head(fold) === t('sent.all.left', { k: 0, n: 300, amount: xec(0n) }));
        const got = (await d.read(home.address)).xecSats;
        expect(got).toBeGreaterThan(250_000n);
        expect(got).toBeLessThan(300_000n);
        nothingKept(lineOf(secret, 300));
    }, 60_000);

    it('"forget" takes its record away', async () => {
        const d = createDemoChain({ delayMs: 5 });
        rememberThree();
        expect(rememberBig({ at: Date.now() - 60_000, n: 150, sats: '300000', min: '1000', max: '3000', wrapper: 'lixi', rule: RULE, until: Math.floor(Date.now() / 1000) + 86400 })).toBe(true);
        app = boot(d, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        await until(() => app!.root.querySelector('.sent-big') !== null);
        const card = $(app.root, '.sent-big');
        expect(texts(card, '.kept-line')[1]).toBe(t('sent.big.sum', { total: xec(300_000n), min: xec(1_000n), max: xec(3_000n) }));
        const confirm = window.confirm;
        window.confirm = () => true;
        try {
            buttonByText(card, t('sent.group.forget')).click();
        } finally {
            window.confirm = confirm;
        }
        await flush();
        expect(app.root.querySelector('.sent-big')).toBeNull();
        expect(localStorage.getItem('gift.big')).toBeNull();
    }, 40_000);
});

describe('what is shipped', () => {
    it('the take-all piece is reached only through an import that waits, from the funding screens\' piece; the shop names its type alone', async () => {
        const { readFileSync } = await import('node:fs');
        const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/import\s+type\s[^;]+;/g, '');
        const homeSrc = read('./screens/home.ts');
        expect(/from\s+['"][^'"]*\/(sentTakeAll|takeAll|chronikMany|bigSent)['"]/.test(homeSrc)).toBe(false);
        const heavySrc = read('../heavy.ts');
        expect(/from\s+['"][^'"]*\/sentTakeAll['"]/.test(heavySrc)).toBe(false);
        expect(heavySrc).toContain("import('./ui/sentTakeAll')");
    });

    it('the switch for the tokens is a row at least a finger high', async () => {
        const { readFileSync } = await import('node:fs');
        const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
        const css = read('../styles/takeall.css');
        expect(Number(/\.take-all-tokens \{[^}]*min-height: (\d+)px/.exec(css)?.[1])).toBeGreaterThanOrEqual(44);
    });
});

describe('the way back of a link that stops after its rounds', () => {
    /** Three gifts in one round of ten minutes from `t`: nothing new is handed out from ten minutes after it. */
    const stopRule = (t: number, windowSec = 0): string => JSON.stringify({ v: 1, when: { kind: 'drip', t, k: 3, everySec: 600 }, windowSec, perNet: 3, password: false, after: 'stop' });
    const now = (): number => Math.floor(Date.now() / 1000);

    async function box(t: number, windowSec = 0): Promise<HTMLDetailsElement> {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        rememberThree(now() + 30 * 86400, stopRule(t, windowSec));
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        return fold;
    }

    it('before the stop: when it is, and asked once before everything is taken', async () => {
        const t = Math.floor(now() / 60) * 60 + 3600;
        const fold = await box(t);
        expect($(fold, '.take-all-live').textContent).toBe(t_('sent.all.stops', { time: fmtWhen(t + 600) }));
        answer = false;
        await takeTo(fold, home.address);
        expect(asked).toEqual([t_('sent.all.stops', { time: fmtWhen(t + 600) })]);
    }, 40_000);

    it('just after it: a note to wait until the last gifts handed out are no longer kept, and asked once', async () => {
        const t = Math.floor(now() / 60) * 60 - 660;
        const fold = await box(t);
        // One hold after the stop the guard may still hand the one gift it owes, kept one hold more for its receiver.
        const wait = t_('sent.all.stopped.wait', { time: fmtWhen(t + 600), until: fmtWhen(t + 600 + 900 + 900) });
        expect($(fold, '.take-all-live').textContent).toBe(wait);
        await takeTo(fold, home.address);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        expect(asked).toEqual([wait]);
    }, 40_000);

    it('with a draw in the last round: until one hold after its promise ends, whichever is later', async () => {
        const t = Math.floor(now() / 60) * 60 - 660;
        const fold = await box(t, 300);
        // The draw's winner may come until five minutes and one hold after the round began, and is kept one hold more:
        // still before the gift owed one hold after the stop is no longer kept.
        expect($(fold, '.take-all-live').textContent).toBe(t_('sent.all.stopped.wait', { time: fmtWhen(t + 600), until: fmtWhen(t + 600 + 900 + 900) }));
    }, 40_000);

    it('long after it: that it stopped, and no question', async () => {
        const t = Math.floor(now() / 60) * 60 - 7200;
        const fold = await box(t);
        expect($(fold, '.take-all-live').textContent).toBe(t_('sent.all.stopped', { time: fmtWhen(t + 600) }));
        await takeTo(fold, home.address);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        expect(asked).toEqual([]);
    }, 40_000);
});

describe('the way back of a link with an end', () => {
    /** Three gifts handed out from now, a quarter of an hour kept for each, until `end`. */
    const endRule = (end: number, hold?: number): string => JSON.stringify({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, ...(hold !== undefined ? { holdSec: hold } : {}), end });
    const now = (): number => Math.floor(Date.now() / 1000);

    async function box(end: number, hold?: number): Promise<HTMLDetailsElement> {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        rememberThree(end + 900 + 7 * 86400, endRule(end, hold));
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        return fold;
    }

    it('a record with an end keeps its rule and day when the records are written again', () => {
        const end = Math.floor(now() / 60) * 60 + 3 * 86400;
        const until = end + 900 + 7 * 86400;
        rememberThree(until, endRule(end));
        // Another gift remembered, and one of the three forgotten: the two left are written again with the rest.
        expect(rememberSent({ address: home.address, at: Date.now(), wrapper: 'lixi', sats: '1000' })).toBe(true);
        forgetSent(giftsOf(secret, 3)[0]!.place.address);
        const left = loadSent().filter(k => k.rule !== undefined);
        expect(left).toHaveLength(2);
        expect(left.every(k => k.rule === endRule(end) && k.until === until)).toBe(true);
        // A big link's one record, written again, keeps them too.
        const big = { at: Date.now() - 60_000, n: 150, sats: '150000', min: '1000', max: '1000', wrapper: 'lixi', rule: endRule(end), until };
        expect(rememberBig(big)).toBe(true);
        expect(rememberBig({ ...big, at: big.at + 1 })).toBe(true);
        expect(loadBig().filter(r => r.rule === endRule(end) && r.until === until)).toHaveLength(2);
    });

    it('the card\'s rule line says when the link stops handing out, right after when it starts', async () => {
        const end = Math.floor(now() / 60) * 60 + 3 * 86400;
        await box(end);
        const line = $(app!.root, '.guard-sent-rule').textContent!;
        expect(line).toContain(`${capFirst(t('guard.short.now'))} · ${t('guard.short.end', { time: fmtEnd(end) })} · `);
        expect(line).toContain(fmtDay(end + 900 + 7 * 86400));
    }, 40_000);

    it('before the end: when it is, and asked once before everything is taken', async () => {
        const end = Math.floor(now() / 60) * 60 + 3600;
        const fold = await box(end);
        expect($(fold, '.take-all-live').textContent).toBe(t_('sent.all.stops', { time: fmtEnd(end) }));
        answer = false;
        await takeTo(fold, home.address);
        expect(asked).toEqual([t_('sent.all.stops', { time: fmtEnd(end) })]);
    }, 40_000);

    it('just after it: a note to wait two holds, and asked once before everything is taken', async () => {
        const end = Math.floor(now() / 60) * 60 - 60;
        const fold = await box(end, 1800);
        const wait = t_('sent.all.ended.wait', { time: fmtEnd(end), until: fmtEnd(end + 1800 + 1800) });
        expect($(fold, '.take-all-live').textContent).toBe(wait);
        expect($(fold, '.take-all-live').classList.contains('warning')).toBe(true);
        answer = false;
        await takeTo(fold, home.address);
        expect(asked).toEqual([wait]);
        answer = true;
        await takeTo(fold, home.address);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        expect(asked).toEqual([wait, wait]);
    }, 40_000);

    it('a big link with an end: its card\'s way back says the same', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const gifts = giftsOf(secret, 150);
        const txid = 'ab'.repeat(32);
        const tx: TxDetail = { txid, inputs: [`76a914${'11'.repeat(20)}88ac`], outputs: gifts.map(g => ({ sats: 1_000n, script: g.place.script })) };
        gifts.forEach((g, j) => d.fund(g.place.address, 1_000n, { txid, outIdx: j, tx }));
        const end = Math.floor(now() / 60) * 60 - 60;
        expect(rememberBig({ at: Date.now() - 60_000, n: 150, sats: '150000', min: '1000', max: '1000', wrapper: 'lixi', rule: endRule(end), until: end + 900 + 7 * 86400, mark: linkMark(gifts[0]!.place.script) })).toBe(true);
        const fold = await openBox(d, '.sent-big .guard-sent-fold');
        expect(fold.closest('.sent-big')!.querySelector('.guard-sent-rule')!.textContent).toContain(t('guard.short.end', { time: fmtEnd(end) }));
        await pasteAndRead(fold, lineOf(secret, 150));
        expect($(fold, '.take-all-live').textContent).toBe(t_('sent.all.ended.wait', { time: fmtEnd(end), until: fmtEnd(end + 900 + 900) }));
    }, 60_000);

    it('long after it: that it ended, and no question', async () => {
        const end = Math.floor(now() / 60) * 60 - 7200;
        const fold = await box(end);
        expect($(fold, '.take-all-live').textContent).toBe(t_('sent.all.ended', { time: fmtEnd(end) }));
        expect($(fold, '.take-all-live').classList.contains('note')).toBe(true);
    }, 40_000);
});

describe('the tokens, brought home with the rest', () => {
    const X = 'ab'.repeat(32);
    const Y = 'cd'.repeat(32);
    const Z = 'ef'.repeat(32);
    const info = (tokenId: string, more: Partial<CoinToken> = {}): CoinToken => ({ tokenId, kind: 'alp', atoms: 5n, baton: false, ...more });
    const token = (d: DemoChain, g: RootGift, tokenId: string, more: Partial<CoinToken> = {}, final = true): void => d.fund(g.place.address, 546n, { tokenInfo: info(tokenId, more), final });
    const box = (fold: HTMLElement): HTMLInputElement => $<HTMLInputElement>(fold, '.take-all-tokens input');
    const row = (fold: HTMLElement): HTMLElement => $(fold, '.take-all-tokens');
    const go = (fold: HTMLElement): HTMLButtonElement => $<HTMLButtonElement>(fold, '.take-all-go');
    const form = (fold: HTMLElement): HTMLElement => $(fold, '.take-all-form');
    const notes = (fold: HTMLElement): string[] => texts(fold, '.take-all-notes p');
    const address = (fold: HTMLElement, to: string): void => type($<HTMLInputElement>(fold, '.take-all-form input.mono'), to);
    const shortSays = (fold: HTMLElement): string[] => ($(fold, '.take-all-short').hidden ? [] : texts(fold, '.take-all-short-says p'));
    const payBtn = (fold: HTMLElement): HTMLButtonElement => $<HTMLButtonElement>(fold, '.take-all-pay');
    const tokensAt = async (d: DemoChain, a: string): Promise<string[]> => (await d.read(a)).coins.flatMap(c => (c.tokenInfo === undefined ? [] : [c.tokenInfo.tokenId]));
    /** Press the pay button, and what it opened in the wallet. */
    const paid = (fold: HTMLElement): string => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        payBtn(fold).click();
        expect(open).toHaveBeenCalledTimes(1);
        const url = String(open.mock.calls[0]![0]);
        open.mockRestore();
        return url;
    };

    it('no switch where no token can be moved now: the box is as it was', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        token(d, g[1]!, X, { baton: true });
        token(d, g[2]!, Y, {}, false);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        expect(row(fold).hidden).toBe(true);
        expect(notes(fold)).toEqual([t('sent.all.token', { n: 2 })]);
        expect(shortSays(fold)).toEqual([]);
        expect($(fold, '.take-all-each-fold').hidden).toBe(false);
    }, 40_000);

    it('a switch right above the button, off at first and after a new line, kept through a reading; on, it says what comes and hides gift by gift', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        token(d, g[2]!, Y, {}, false);
        token(d, g[2]!, Z, { kind: 'other' });
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        expect(row(fold).hidden).toBe(false);
        expect(box(fold).getAttribute('role')).toBe('switch');
        expect(row(fold).nextElementSibling).toBe(go(fold));
        expect($(fold, '.take-all-net').nextElementSibling).toBe(row(fold));
        expect(box(fold).checked).toBe(false);
        expect(row(fold).textContent).toBe(t('sent.all.tok.switch'));
        expect(notes(fold)).toEqual([t('sent.all.token', { n: 4 }), t('sent.all.tok.left')]);
        const alone = $(fold, '.take-all-net').textContent;
        box(fold).click();
        expect(notes(fold)).toEqual([t('sent.all.tok.come', { n: 2 }), t('sent.all.tok.arriving', { n: 1 }), t('sent.all.tok.stuck', { n: 1 })]);
        expect(row(fold).textContent).toBe(t('sent.all.tok.switch') + t('take.token.wallet'));
        expect($(fold, '.take-all-each-fold').hidden).toBe(true);
        expect($(fold, '.take-all-net').textContent).not.toBe(alone);
        // Off again: as before.
        box(fold).click();
        expect($(fold, '.take-all-net').textContent).toBe(alone);
        expect($(fold, '.take-all-each-fold').hidden).toBe(false);
        // A new line starts with it off.
        box(fold).click();
        await pasteAndRead(fold, `${lineOf(secret, 3)} `);
        expect(box(fold).checked).toBe(false);
        expect(notes(fold)).toEqual([t('sent.all.token', { n: 4 }), t('sent.all.tok.left')]);
        nothingKept(lineOf(secret, 3));
        expect(Object.values(localStorage).join('')).not.toContain('tokens');
    }, 40_000);

    it('off, a press leaves the tokens; on, it brings them, a row for each token, by its id alone', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.describe(X, { ticker: 'NAME', name: 'A name', decimals: 0 } as never);
        d.fund(g[0]!.place.address, 100_000n);
        d.fund(g[1]!.place.address, 5_000n);
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        token(d, g[2]!, Y);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        box(fold).click();
        address(fold, home.address);
        const est = $(fold, '.take-all-net').textContent!;
        go(fold).click();
        await until(() => fold.querySelectorAll('.take-all-tx').length === 3 && [...fold.querySelectorAll<HTMLElement>('.take-all-tx')].every(x => x.dataset.state === 'final'));
        const rows = texts(fold, '.take-all-tx');
        for (const [i, id] of [X, Y].entries()) expect(rows[i]).toContain(`${t('sent.all.tok.tx', { i: i + 1, id: shortId(id) })}↗ · ${t('take.done.title')}`);
        expect(rows[2]).toContain(t('sent.all.tx', { i: 3, amount: xec(100_000n - 185n) }));
        expect(fold.textContent).not.toContain('NAME');
        expect((await tokensAt(d, home.address)).sort()).toEqual([X, Y]);
        // What was said before the press is what came.
        const got = (await d.read(home.address)).coins.reduce((s, c) => s + c.sats, 0n);
        expect(est).toContain(xec(got));
        await until(() => notes(fold).includes(t('sent.all.none')));
        expect(row(fold).hidden).toBe(true);
    }, 40_000);

    /** One gift of 600 sats, one token at the two other places. */
    const small = async (): Promise<{ d: DemoChain; g: readonly RootGift[]; fold: HTMLElement }> => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 600n);
        token(d, g[1]!, X);
        token(d, g[2]!, X);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        return { d, g, fold };
    };
    const pressRow = (fold: HTMLElement): void => $<HTMLButtonElement>(fold, '.take-all-row button').click();
    const afterSays = (fold: HTMLElement): string[] => texts(fold, '.take-all-after p');

    it('the switch untouched, a gift too small to send: the button is off and the reason is said; on, the tokens go', async () => {
        const { fold } = await small();
        expect(go(fold).disabled).toBe(true);
        expect($(fold, '.take-all-net').hidden).toBe(false);
        expect($(fold, '.take-all-net').textContent).toBe(t('take.err.dust'));
        box(fold).click();
        expect(go(fold).disabled).toBe(false);
        expect($(fold, '.take-all-net').textContent).not.toContain(t('take.err.dust'));
    }, 40_000);

    it('the switch untouched, that gift pressed on its own: the same reason is said', async () => {
        const { fold } = await small();
        pressRow(fold);
        await until(() => afterSays(fold).length > 0);
        expect(afterSays(fold)).toEqual([t('take.err.dust')]);
    }, 40_000);

    it('the switch untouched, a gift its receiver has just taken, pressed on its own: said', async () => {
        const { d, g, fold } = await small();
        d.steal(g[0]!.place.address);
        pressRow(fold);
        await until(() => afterSays(fold).length > 0);
        expect(afterSays(fold)).toEqual([t('sent.all.none')]);
    }, 40_000);

    it('a gift on its own never brings a token, though the switch was on before', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        token(d, g[0]!, X);
        token(d, g[0]!, X);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        // The row is out of sight with the switch on; pressed all the same, it takes the XEC of its gift alone.
        box(fold).click();
        expect($(fold, '.take-all-each-fold').hidden).toBe(true);
        pressRow(fold);
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        expect(fold.querySelectorAll('.take-all-tx').length).toBe(1);
        expect(await tokensAt(d, home.address)).toEqual([]);
        expect(await tokensAt(d, g[0]!.place.address)).toEqual([X, X]);
    }, 40_000);

    it('during a take the switch and "Read again" cannot be used; after it "Read again" can, and no press is asked for while the button is off', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        token(d, g[1]!, Y);
        token(d, g[2]!, X, {}, false);
        let free = (): void => {};
        const held = new Promise<void>(done => (free = done));
        const send = d.broadcast.bind(d);
        d.broadcast = async raw => (await held, send(raw));
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        box(fold).click();
        const reread = $<HTMLButtonElement>(fold, '.take-all-reread');
        expect([box(fold).disabled, reread.disabled, $(fold, '.take-all-short').hidden]).toEqual([false, false, false]);
        go(fold).click();
        await until(() => go(fold).disabled);
        expect([box(fold).disabled, reread.disabled]).toEqual([true, true]);
        free();
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final' && !box(fold).disabled && notes(fold)[0] === t('sent.all.tok.there', { n: 2 }));
        expect(reread.disabled).toBe(false);
        expect(go(fold).disabled).toBe(true);
        expect(afterSays(fold)).toEqual([t('take.confirm.to', { to: home.address })]);
    }, 40_000);

    it('a lone token that is final once the take is over needs XEC first: what to pay and "Read again" are there, and no press is asked for until it is paid', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        token(d, g[2]!, Y, {}, false);
        const settle = d.settle.bind(d);
        let done = false;
        d.settle = (...a) => {
            if (!done) {
                done = true;
                d.steal(g[2]!.place.address, { token: true });
                token(d, g[2]!, Y);
            }
            return settle(...a);
        };
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        box(fold).click();
        go(fold).click();
        await until(() => notes(fold)[0] === t('sent.all.tok.there', { n: 1 }));
        expect([form(fold).hidden, go(fold).hidden, go(fold).disabled, payBtn(fold).hidden, $<HTMLButtonElement>(fold, '.take-all-reread').disabled]).toEqual([false, false, true, false, false]);
        expect(afterSays(fold)).toEqual([t('take.confirm.to', { to: home.address })]);
        // Paid for, the button is on: now it is asked for.
        d.fund(g[2]!.place.address, 1000n);
        $<HTMLButtonElement>(fold, '.take-all-reread').click();
        await until(() => !go(fold).disabled);
        expect(afterSays(fold)).toEqual([t('take.confirm.to', { to: home.address }), t('sent.all.again')]);
    }, 40_000);

    it('only a token still arriving is left after a take with the switch on: "Read again" alone is there, and brings the rest of the box back', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        token(d, g[2]!, Y, {}, false);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        box(fold).click();
        go(fold).click();
        await until(() => notes(fold)[0] === t('sent.all.tok.there', { n: 1 }) && !box(fold).disabled);
        const reread = $<HTMLButtonElement>(fold, '.take-all-reread');
        const seen = (): boolean[] => [form(fold), $(fold, '.take-all-short'), reread, payBtn(fold), go(fold), row(fold), $(fold, '.take-all-net'), $(fold, '.take-all-form .field')].map(x => !x.hidden);
        expect(seen()).toEqual([true, true, true, false, false, false, false, false]);
        expect(reread.disabled).toBe(false);
        expect(notes(fold)).toEqual([t('sent.all.tok.there', { n: 1 }), t('sent.all.tok.arriving', { n: 1 })]);
        expect(shortSays(fold)).toEqual([]);
        // No button to take with is there: nothing asks for it to be pressed.
        await until(() => !afterSays(fold).includes(t('sent.all.again')));
        expect(afterSays(fold)).toContain(t('take.confirm.to', { to: home.address }));
        // Final now, and paid for: the form is back, with the switch as it was.
        d.steal(g[2]!.place.address, { token: true });
        token(d, g[2]!, Y);
        d.fund(g[2]!.place.address, 1000n);
        reread.click();
        await until(() => !go(fold).hidden);
        expect(seen()).toEqual([true, false, true, false, true, true, true, true]);
        expect(box(fold).checked).toBe(true);
        expect(go(fold).disabled).toBe(false);
        // Without a take, and the switch never on, there is nothing of the form.
        d.steal(g[2]!.place.address);
        d.steal(g[2]!.place.address, { token: true });
        token(d, g[2]!, Y, {}, false);
        await pasteAndRead(fold, `${lineOf(secret, 3)} `);
        expect(form(fold).hidden).toBe(true);
        expect(notes(fold)).toEqual([t('sent.all.tok.there', { n: 1 })]);
    }, 40_000);

    it('a reading that names a coin twice: that is said, and the button is off', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        token(d, g[1]!, X);
        const readMany = d.readMany.bind(d);
        // The coin of place 1 is told for place 2 as well.
        d.readMany = async a => {
            const got = await readMany(a);
            return got.map((c, i) => (a[i] === g[2]!.place.address ? got[a.indexOf(g[1]!.place.address)]! : c));
        };
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        box(fold).click();
        expect($(fold, '.take-all-net').textContent).toBe(t('take.err.disagree'));
        expect(go(fold).disabled).toBe(true);
    }, 40_000);

    it('the amount with tokens in it says that it counts the XEC on them; without them it does not', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        token(d, g[0]!, X);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        expect($(fold, '.take-all-net').textContent).not.toContain(t('sent.all.tok.sits'));
        box(fold).click();
        expect($(fold, '.take-all-net').textContent).toContain(` XEC of network fee). ${t('sent.all.tok.sits')}`);
    }, 40_000);

    it('a little XEC that stays behind once the tokens are gone is said', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 700n);
        d.fund(g[1]!.place.address, 700n);
        token(d, g[2]!, X);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        box(fold).click();
        go(fold).click();
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        expect(afterSays(fold)).toContain(t('sent.all.tok.dust'));
        await until(() => head(fold) === t('sent.all.left', { k: 1, n: 3, amount: xec(700n) }));
    }, 40_000);

    it('off, the tokens stay where they are', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        await takeTo(fold, home.address);
        await until(() => head(fold) === t('sent.all.left', { k: 0, n: 3, amount: xec(0n) }));
        expect(await tokensAt(d, g[0]!.place.address)).toEqual([X]);
        // Only tokens are left: they can still go, so nothing says that all is gone.
        expect(form(fold).hidden).toBe(false);
        expect(notes(fold)).toEqual([t('sent.all.tok.there', { n: 2 }), t('sent.all.tok.left')]);
        expect(go(fold).disabled).toBe(true);
        expect($(fold, '.take-all-net').hidden).toBe(true);
        box(fold).click();
        expect(go(fold).disabled).toBe(false);
    }, 40_000);

    it('only a short token: said before the press, paid at its own place, read again, and brought home', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        token(d, g[1]!, Y);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        expect(form(fold).hidden).toBe(false);
        address(fold, home.address);
        expect(shortSays(fold)).toEqual([]);
        expect(go(fold).disabled).toBe(true);
        box(fold).click();
        expect(shortSays(fold)).toEqual([t('sent.all.tok.short', { n: 1 }), t('sent.all.tok.pay', { amount: xec(1000n) }), t('sent.all.tok.then', { again: t('board.again') })]);
        expect(notes(fold)).toEqual([t('sent.all.tok.there', { n: 3 }), t('sent.all.tok.come', { n: 2 })]);
        expect(paid(fold)).toBe(`https://cashtab.com/#/send?bip21=${g[1]!.place.address}?amount=10.00`);
        go(fold).click();
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        await until(() => !$<HTMLButtonElement>(fold, '.take-all-reread').disabled && notes(fold).length === 1);
        expect(notes(fold)).toEqual([t('sent.all.tok.there', { n: 1 })]);
        // The other is still short, and a press would send nothing: the button is off, and nothing says all is gone.
        expect(box(fold).checked).toBe(true);
        expect(go(fold).disabled).toBe(true);
        expect($(fold, '.take-all-net').hidden).toBe(true);
        // The payment is on its way: waited for, and not asked for again.
        d.fund(g[1]!.place.address, 1000n, { final: false });
        $<HTMLButtonElement>(fold, '.take-all-reread').click();
        await until(() => shortSays(fold)[0] === t('sent.all.tok.wait', { n: 1 }));
        expect(shortSays(fold).length).toBe(1);
        expect(payBtn(fold).hidden).toBe(true);
        expect($<HTMLButtonElement>(fold, '.take-all-reread').disabled).toBe(false);
        expect(go(fold).disabled).toBe(true);
        d.steal(g[1]!.place.address);
        d.fund(g[1]!.place.address, 1000n);
        $<HTMLButtonElement>(fold, '.take-all-reread').click();
        await until(() => !go(fold).disabled);
        expect(box(fold).checked).toBe(true);
        expect(shortSays(fold)).toEqual([]);
        go(fold).click();
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final' && notes(fold).includes(t('sent.all.none')));
        expect((await tokensAt(d, home.address)).sort()).toEqual([X, Y]);
    }, 40_000);

    it('more short than places: one payment to each place that holds a token, and the rest after another round', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        token(d, g[2]!, X);
        token(d, g[2]!, Y);
        token(d, g[0]!, Z);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        box(fold).click();
        expect(shortSays(fold)).toEqual([t('sent.all.tok.short', { n: 3 }), t('sent.all.tok.pay', { amount: xec(2000n) }), t('sent.all.tok.then', { again: t('board.again') }), t('sent.all.tok.rounds')]);
        expect(paid(fold)).toBe(`https://cashtab.com/#/send?bip21=${g[0]!.place.address}?amount=10.00&addr=${g[2]!.place.address}&amount=10.00`);
        // Without an address the button is off, with one too: nothing would go.
        address(fold, home.address);
        expect(go(fold).disabled).toBe(true);
    }, 40_000);

    it('a token that lacks more is asked for in one coin: each place has its own amount in the link, and the sentence says the sum', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        for (let i = 0; i < 10; i++) token(d, g[0]!, X, { atoms: (1n << 48n) - 1n });
        token(d, g[2]!, Y);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        box(fold).click();
        // Both are paid for: nothing is said of another round.
        expect(shortSays(fold)).toEqual([t('sent.all.tok.short', { n: 11 }), t('sent.all.tok.pay', { amount: xec(4000n) }), t('sent.all.tok.then', { again: t('board.again') })]);
        expect(paid(fold)).toBe(`https://cashtab.com/#/send?bip21=${g[0]!.place.address}?amount=30.00&addr=${g[2]!.place.address}&amount=10.00`);
    }, 40_000);

    it('the payment goes only to places that hold a short token, a hundred at most', async () => {
        const gifts = giftsOf(secret, 300);
        const read = async (at: readonly (readonly [number, string])[], xecAt: readonly number[] = []) => {
            const d = createDemoChain();
            for (const [i, id] of at) token(d, gifts[i]!, id);
            for (const i of xecAt) d.fund(gifts[i]!.place.address, 600n);
            return readLeft(d, { readMany: a => d.readMany(a) }, gifts);
        };
        const idOf = (n: number): string => n.toString(16).padStart(64, '0');
        const places = (links: { bip21: string } | undefined): string[] => links!.bip21.match(/ecash:q[a-z0-9]+/g)!;
        // X pays for itself at 0 and 1; two lone tokens lie at 5: that place is paid once, and those X leaves never.
        const a = await read([[0, X], [1, X], [5, Y], [5, Z]]);
        const est = takeAllEstimate(a, home.address, undefined, { tokens: true }).short;
        expect(est.txs).toBe(2);
        const one = topUp(gifts, est);
        expect(places(one?.links)).toEqual([gifts[5]!.place.address]);
        expect(one).toMatchObject({ sats: 1000n, all: false });
        const b = await read(Array.from({ length: 150 }, (_, i) => [i, idOf(i + 1)] as const));
        const most = topUp(gifts, takeAllEstimate(b, home.address, undefined, { tokens: true }).short);
        expect(new Set(places(most?.links)).size).toBe(100);
        expect(most).toMatchObject({ sats: 100_000n, all: false });
        expect(topUp(gifts, takeAllEstimate(await read([], [3]), home.address, undefined, { tokens: true }).short)).toBeNull();
    });

    it('with no XEC left, the line right under the heading counts every token coin still there, the switch off or on', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        rememberThree();
        const fold = await openBox(d);
        // The heading's own element, then the notes: nothing stands between them.
        expect($(fold, '.take-all-left').nextElementSibling).toBe($(fold, '.take-all-notes'));
        const first = async (n: number): Promise<void> => {
            await pasteAndRead(fold, `${lineOf(secret, 3)}${' '.repeat(n)}`);
            expect(head(fold)).toBe(t('sent.all.left', { k: 0, n: 3, amount: xec(0n) }));
            const says = t('sent.all.tok.there', { n });
            expect(notes(fold)[0]).toBe(says);
            expect(notes(fold)).not.toContain(t('sent.all.none'));
            if (row(fold).hidden) return;
            box(fold).click();
            expect(box(fold).checked).toBe(true);
            expect(notes(fold)[0]).toBe(says);
        };
        // One still arriving; with it one this page does not move: no switch. Then one that waits for XEC, and two that go.
        token(d, g[2]!, Y, {}, false);
        await first(1);
        token(d, g[2]!, Z, { baton: true });
        await first(2);
        expect(row(fold).hidden).toBe(true);
        token(d, g[0]!, 'aa'.repeat(32));
        await first(3);
        expect(row(fold).hidden).toBe(false);
        expect(shortSays(fold)[0]).toBe(t('sent.all.tok.short', { n: 1 }));
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        await first(5);
        expect(notes(fold)).toContain(t('sent.all.tok.come', { n: 2 }));
    }, 40_000);

    it('one a node does not clear says so in its own row, true when others went', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        const look = d.validate!.bind(d);
        d.validate = async raw => {
            const v = await look(raw);
            return v.entries.length > 0 ? { ...v, normal: false } : v;
        };
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        box(fold).click();
        address(fold, home.address);
        go(fold).click();
        await until(() => fold.querySelectorAll('.take-all-tx').length === 2 && fold.querySelectorAll<HTMLElement>('.take-all-tx')[1]!.dataset.state === 'final');
        expect(fold.querySelectorAll<HTMLElement>('.take-all-tx')[0]!.dataset.state).toBe('refused');
        expect(texts(fold, '.take-all-tx')[0]).toContain(t('sent.all.tok.refused'));
        expect(await tokensAt(d, g[0]!.place.address)).toEqual([X]);
    }, 40_000);

    it('the XEC gone since the reading, the tokens still there: what is left is read again and said', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        token(d, g[1]!, X);
        token(d, g[2]!, X);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        d.steal(g[0]!.place.address);
        await takeTo(fold, home.address);
        await until(() => head(fold) === t('sent.all.left', { k: 0, n: 3, amount: xec(0n) }));
        expect(fold.textContent).not.toContain(t('sent.all.none'));
        expect(row(fold).hidden).toBe(false);
        // The button is off, and why is said: with the switch off, only XEC would go.
        expect(go(fold).disabled).toBe(true);
        await until(() => afterSays(fold).length > 0);
        expect(afterSays(fold)).toEqual([t('sent.all.token', { n: 2 })]);
    }, 40_000);

    it('the tokens gone and the XEC too little since the reading: what is left is read again and said, the switch on', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        token(d, g[1]!, X);
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        box(fold).click();
        d.steal(g[0]!.place.address);
        d.steal(g[1]!.place.address, { token: true });
        d.fund(g[2]!.place.address, 600n);
        go(fold).click();
        await until(() => head(fold) === t('sent.all.left', { k: 1, n: 3, amount: xec(600n) }) && !box(fold).disabled);
        expect($(fold, '.take-all-net').textContent).toBe(t('take.err.dust'));
        expect(go(fold).disabled).toBe(true);
        expect(row(fold).hidden).toBe(true);
        expect(afterSays(fold)).toEqual([]);
    }, 40_000);

    it('a take that found nothing, and tokens that can go read right after it: the button is on, and pressing it again is asked for', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        token(d, g[0]!, X);
        token(d, g[1]!, X);
        const readMany = d.readMany.bind(d);
        let blank = false;
        d.readMany = async a => {
            if (!blank) return readMany(a);
            blank = false;
            return a.map(() => []);
        };
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        box(fold).click();
        blank = true;
        go(fold).click();
        await until(() => afterSays(fold).length > 0);
        expect(blank).toBe(false);
        expect(afterSays(fold)).toEqual([t('sent.all.again')]);
        expect(go(fold).disabled).toBe(false);
    }, 40_000);

    it('the amount is worked out for the very address typed: to a script address the fee is less, and what is said is what comes', async () => {
        const d = createDemoChain({ delayMs: 5 });
        const g = giftsOf(secret, 3);
        d.fund(g[0]!.place.address, 100_000n);
        const script = Address.p2sh('05'.repeat(20)).toString();
        rememberThree();
        const fold = await openBox(d);
        await pasteAndRead(fold, lineOf(secret, 3));
        address(fold, home.address);
        expect($(fold, '.take-all-net').textContent).toContain(t('take.confirm', { amount: xec(99_815n), fee: xec(185n) }));
        address(fold, script);
        expect($(fold, '.take-all-net').textContent).toContain(t('take.confirm', { amount: xec(99_817n), fee: xec(183n) }));
        go(fold).click();
        await until(() => $(fold, '.take-all-tx')?.dataset.state === 'final');
        expect((await d.read(script)).coins.map(c => c.sats)).toEqual([99_817n]);
    }, 40_000);

    it('every sentence of it is there in every language, and none is another language\'s', () => {
        const all = tables_forTest();
        const keys = Object.keys(all.en).filter(k => k.startsWith('sent.all.tok.')) as (keyof typeof all.en)[];
        expect(keys.length).toBe(16);
        expect(Object.keys(all).length).toBe(13);
        for (const k of keys) expect(new Set(Object.values(all).map(table => table[k])).size, k).toBeGreaterThanOrEqual(k.startsWith('sent.all.tok.tx') ? 9 : 13);
    });
});
