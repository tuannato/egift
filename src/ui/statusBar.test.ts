/**
 * The status bar of a link's first screens: what it says before anyone has answered, how it fits, and what the
 * giver's opt-in lets it show. Only the giver's switch is remembered, as one word; nothing about a token is said
 * until it is the giver's.
 */
import { showAmountPref } from './prefs';
import { draft } from './draft';
import { resetCreate } from './screens/create';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { FLOOR_SATS, createDemoChain, decodeFragment, encodeLink, newSecret, riddleRoot } from '../core';
import type { CoinToken, DemoChain } from '../core';
import { LANGS, t } from '../i18n';
import { plainGift } from '../core/testkit';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { getMade } from './session';
import { setOfferForDev } from '../wrappers';
import { compactAtoms, nxFigure, pickFit, sentenceOf, statusBar } from './statusBar';
import type { BarState, Fit } from './statusBar';
import type { BarRow } from './barList';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
});
afterEach(() => {
    app?.stop();
    app = null;
    vi.restoreAllMocks();
});

async function until(fn: () => boolean, ms = 8000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const GIVER = '76a914' + '11'.repeat(20) + '88ac';
const STRANGER = '76a914' + '99'.repeat(20) + '88ac';
const ID = 'a1'.repeat(32);
const SPAM = 'b2'.repeat(32);
const info = (tokenId: string, atoms: bigint, kind: CoinToken['kind'] = 'alp'): CoinToken => ({ tokenId, kind, atoms, baton: false });
const bar = (a: Booted): HTMLElement => a.root.querySelector<HTMLElement>('main .sbar')!;
const words = (a: Booted): string => bar(a).querySelector('.sbar-words')!.textContent ?? '';
const line2 = (a: Booted): HTMLElement => bar(a).querySelector<HTMLElement>('.sbar-l2')!;
const tray = (a: Booted): HTMLElement => bar(a).querySelector<HTMLElement>('.sbar-tray')!;

/** A riddle link that names where its gift is. */
async function riddleGift(chain: DemoChain, o: { show?: boolean; fund?: (key: ReturnType<typeof plainGift>) => void } = {}) {
    const secret = newSecret();
    const root = await riddleRoot(secret, 'cat');
    const key = plainGift(root);
    (o.fund ?? (k => chain.fund(k.address, 8888n, { tx: { inputs: [GIVER], outputs: [] }, height: 1 })))(key);
    const url = encodeLink({ version: 1, secret, wrapper: 'lixi', riddle: 'What says meow?', spot: key.pkh, ...(o.show ? { showAmount: true as const } : {}) }, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    return key;
}

describe('which form fits', () => {
    it('takes the first that is not too wide, skips the one without a word to drop, and falls back to the stacked form', () => {
        const seen: Fit[] = [];
        expect(pickFit(f => (seen.push(f), false), true)).toBe(0);
        expect(seen).toEqual([0]);
        expect(pickFit(f => f < 1, true)).toBe(1);
        expect(pickFit(f => f < 2, true)).toBe(2);
        const tried: Fit[] = [];
        expect(pickFit(f => (tried.push(f), f < 2), false)).toBe(2);
        expect(tried).toEqual([0, 2]);
        expect(pickFit(() => true, true)).toBe(3);
    });
    it('a long token amount is compact and marked as about; a short one stays', () => {
        expect(compactAtoms('125.5', 12550n, 2)).toBe('125.5');
        expect(compactAtoms('1,234,567,890.12', 123456789012n, 2)).toMatch(/^≈ /);
    });
    it('what the bar says in one sentence leaves the gate and the token out, names the figure, and is punctuated once', () => {
        expect(sentenceOf({ g: null, blocks: 2 })).toBe('');
        // "… still here." then a new sentence: one stop, and the word after it starts with a capital.
        expect(sentenceOf({ g: 'left', k: 2, n: 3, total: true, amount: 1776000n })).toBe('2 of 3 gifts are still here. Holding 17,760 XEC');
        expect(sentenceOf({ g: 'there', amount: 88_800n })).toBe(`${t('pkg.check.there')}. 888 XEC`);
        expect(sentenceOf({ g: 'left', k: 2, least: true })).toBe(t('pkg.bar.left.least', { k: 2 }));
        // One gift is not "1 gifts".
        expect(sentenceOf({ g: 'left', k: 1, least: true })).not.toMatch(/\b1 gifts\b/);
        const tk = { tokenId: ID, nft: false, amount: '12', label: 'CAFE', short: 'a1a1a1…a1a1a1' };
        expect(sentenceOf({ g: 'there', amount: 88_800n, token: tk })).toBe(sentenceOf({ g: 'there', amount: 88_800n }));
        expect(sentenceOf({ g: 'there', amount: 88_800n, blocks: 3 })).toBe(sentenceOf({ g: 'there', amount: 88_800n }));
        for (const s of [sentenceOf({ g: 'left', k: 2, n: 3, total: true, amount: 1776000n }), sentenceOf({ g: 'left', k: 2, least: true, total: true, amount: 1n })]) expect(s).not.toMatch(/\.\.|。\./);
    });
    it('in Japanese, a part that ends with its own full stop takes no second one', () => {
        resetPage('ja');
        const s = sentenceOf({ g: 'left', k: 2, n: 3, total: true, amount: 1776000n });
        expect(s.startsWith(t('pkg.many.left', { k: 2, n: 3 }))).toBe(true);
        expect(s).not.toMatch(/。\./);
        expect(s).toContain(`。${t('pkg.bar.holding')}`);
        resetPage('en');
    });
    it('"at least" has no number agreement to get wrong, in any of the languages that inflect it', () => {
        for (const lang of ['en', 'de', 'es', 'fr', 'pt', 'ru'] as const) {
            resetPage(lang);
            const one = t('pkg.bar.left.least', { k: 1 });
            const five = t('pkg.bar.left.least', { k: 5 });
            // The number stands last, after a colon: the noun before it does not depend on it.
            expect(one.endsWith(' 1'), lang).toBe(true);
            expect(five.replace(/5$/, '1')).toBe(one);
        }
        resetPage('en');
    });
});

describe('a riddle link that names its gift', () => {
    it('without the giver\'s opt-in the bar says the gift is there and shows no figure and no token', async () => {
        const chain = createDemoChain();
        await riddleGift(chain);
        app = boot(chain);
        await until(() => app!.root.querySelector('main .sbar[data-state="known"]') !== null);
        expect(words(app)).toBe(t('pkg.check.there'));
        expect(line2(app).hidden).toBe(true);
        expect(main(app).textContent).not.toContain('88.88');
        expect(localStorage.length).toBe(0);
    });
    it('with it, the figure shows before any answer, and the safety texts stay', async () => {
        const chain = createDemoChain();
        await riddleGift(chain, { show: true });
        app = boot(chain);
        await until(() => app!.root.querySelector('main .sbar[data-state="known"]') !== null);
        expect(line2(app).hidden).toBe(false);
        expect(line2(app).textContent).toContain('88.88');
        expect(line2(app).textContent).toContain('XEC');
        // The figure and its unit are one piece, figure first, so a wrap in fit b never leaves "XEC" alone.
        const amt = line2(app).querySelector('.sbar-amt')!;
        expect([...amt.children].map(c => c.className)).toEqual(['sbar-fig', 'sbar-unit']);
        expect(amt.children[0]!.textContent).toContain('88.88');
        expect(main(app).querySelector('.scam')).not.toBeNull();
        expect(main(app).querySelector('a')).toBeNull();
        expect(localStorage.length).toBe(0);
    });
    it('live: a gift taken after the page opened is seen at once, and the bar steps aside', async () => {
        const chain = createDemoChain();
        const key = await riddleGift(chain, { show: true });
        app = boot(chain);
        await until(() => app!.root.querySelector('main .sbar[data-state="known"]') !== null);
        chain.steal(key.address);
        await until(() => main(app!).querySelector('.riddle-gone') !== null);
        expect(bar(app).hidden).toBe(true);
    });
    it('news while an answer is being tried is not lost: the page looks once the try is over', async () => {
        const chain = createDemoChain();
        const key = await riddleGift(chain, { show: true });
        app = boot(chain);
        await until(() => app!.root.querySelector('main .sbar[data-state="known"]') !== null);
        type(main(app).querySelector('#rd-answer') as HTMLInputElement, 'dog');
        buttonByText(main(app), t('pkg.riddle.submit')).click();
        // Taken while the wrong answer is still being worked out.
        chain.steal(key.address);
        await until(() => main(app!).querySelector('.riddle-gone') !== null);
        expect(bar(app).hidden).toBe(true);
    });
    it('the giver\'s token shows after the check, by name; a stranger\'s never does; a name that looks like money shows only its id', async () => {
        // The giver's own token, with a name.
        let chain = createDemoChain();
        chain.describe(ID, { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
        await riddleGift(chain, {
            show: true,
            fund: k => {
                chain.fund(k.address, 8888n, { tx: { inputs: [GIVER], outputs: [] }, height: 1 });
                chain.fund(k.address, 546n, { tokenInfo: info(ID, 12_550n), tx: { inputs: [GIVER], outputs: [] }, height: 2 });
            },
        });
        app = boot(chain);
        await until(() => !tray(app!).hidden);
        expect(tray(app).textContent).toContain('125.5');
        expect(tray(app).textContent).toContain('CAFE');
        expect(tray(app).querySelector('.sbar-ph')!.textContent).toBe('◆');
        app.stop();

        // A stranger's token at the gift: nothing about a token at all.
        resetPage('en');
        chain = createDemoChain();
        chain.describe(SPAM, { name: 'FREE 1000000 XEC', ticker: 'XEC', decimals: 0 });
        await riddleGift(chain, {
            show: true,
            fund: k => {
                chain.fund(k.address, 8888n, { tx: { inputs: [GIVER], outputs: [] }, height: 1 });
                chain.fund(k.address, 546n, { tokenInfo: info(SPAM, 5n), tx: { inputs: [STRANGER], outputs: [] }, height: 3 });
            },
        });
        app = boot(chain);
        await until(() => app!.root.querySelector('main .sbar[data-state="known"]') !== null);
        await flush(20);
        expect(tray(app).hidden).toBe(true);
        expect(bar(app).textContent).not.toContain('FREE');
        app.stop();

        // The giver's token with a name that passes itself off as money: its id alone, and no picture is asked for.
        resetPage('en');
        chain = createDemoChain();
        chain.describe(SPAM, { name: 'FREE 1000000 XEC', ticker: 'XEC', decimals: 0 });
        await riddleGift(chain, {
            show: true,
            fund: k => {
                chain.fund(k.address, 8888n, { tx: { inputs: [GIVER], outputs: [] }, height: 1 });
                chain.fund(k.address, 546n, { tokenInfo: info(SPAM, 5n), tx: { inputs: [GIVER], outputs: [] }, height: 2 });
            },
        });
        app = boot(chain);
        await until(() => !tray(app!).hidden);
        expect(tray(app).textContent).toContain(t('pkg.bar.token.plain', { id: `${SPAM.slice(0, 6)}…${SPAM.slice(-6)}` }));
        expect(tray(app).textContent).not.toContain('FREE');
        expect(tray(app).querySelector('img')).toBeNull();
    });
});

describe('what is said aloud, and what is reused', () => {
    const withToken = (chain: DemoChain, sats = 8888n) => (k: ReturnType<typeof plainGift>) => {
        chain.fund(k.address, sats, { tx: { inputs: [GIVER], outputs: [] }, height: 1 });
        chain.fund(k.address, 546n, { tokenInfo: info(ID, 12_550n), tx: { inputs: [GIVER], outputs: [] }, height: 2 });
    };
    it('one live region in the bar; the token arriving changes no word of it, so nothing is read out twice', async () => {
        const chain = createDemoChain({ delayMs: 20 });
        chain.describe(ID, { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
        await riddleGift(chain, { show: true, fund: withToken(chain) });
        app = boot(chain);
        await until(() => app!.root.querySelector('main .sbar[data-state="known"]') !== null);
        expect(bar(app).querySelectorAll('[aria-live], [role="status"]')).toHaveLength(1);
        const say = bar(app).querySelector('.sbar-say')!;
        const before = say.textContent;
        let changes = 0;
        const watch = new MutationObserver(() => void changes++);
        watch.observe(say, { subtree: true, childList: true, characterData: true });
        await until(() => !tray(app!).hidden);
        await flush(10);
        watch.disconnect();
        expect(changes).toBe(0);
        expect(say.textContent).toBe(before);
        expect(say.textContent).not.toContain('CAFE');
        // The token's line is there to be read where it stands; its picture is not read.
        expect(tray(app).closest('[aria-hidden="true"]')).toBeNull();
        expect(tray(app).querySelector('.sbar-slot')!.getAttribute('aria-hidden')).toBe('true');
    });
    it('a token-only gift: the token is the second line, and no XEC figure is shown for it', async () => {
        const chain = createDemoChain();
        chain.describe(ID, { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
        await riddleGift(chain, { show: true, fund: withToken(chain, FLOOR_SATS) });
        app = boot(chain);
        await until(() => !tray(app!).hidden && tray(app!).dataset.wait === 'no');
        expect(line2(app).hidden).toBe(true);
        expect(tray(app).textContent).toContain('125.5');
        expect(bar(app).querySelector('.sbar-fig')!.textContent).toBe('');
        expect(bar(app).querySelector('.sbar-say')!.textContent).not.toContain('XEC');
    });
    it('the gift\'s own screen, once answered, reuses what stage 1 found: no transaction and no name is asked for again', async () => {
        const chain = createDemoChain();
        chain.describe(ID, { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
        await riddleGift(chain, { show: true, fund: withToken(chain) });
        const detail = vi.spyOn(chain as unknown as Record<'detail', (...a: unknown[]) => unknown>, 'detail');
        const meta = vi.spyOn(chain as unknown as Record<'tokenMeta', (...a: unknown[]) => unknown>, 'tokenMeta');
        app = boot(chain);
        await until(() => !tray(app!).hidden && tray(app!).dataset.wait === 'no');
        const asked = { detail: detail.mock.calls.length, meta: meta.mock.calls.length };
        expect(asked.detail).toBeGreaterThan(0);
        type(main(app).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(main(app), t('pkg.riddle.submit')).click();
        await until(() => main(app!).querySelector('#rd-answer') === null && main(app!).querySelector('.below') !== null);
        await flush(30);
        expect(detail.mock.calls.length).toBe(asked.detail);
        expect(meta.mock.calls.length).toBe(asked.meta);
    });
});

describe('reads before the answer', () => {
    it('whether a paid wrapper was paid for is asked once a page, not again on every look the chain\'s news makes', async () => {
        const maker = plainGift(new Uint8Array(16).fill(0x33));
        setOfferForDev('lixi', { sats: 50_000n, payTo: maker.address });
        try {
            const chain = createDemoChain();
            const key = await riddleGift(chain);
            const detail = vi.spyOn(chain as unknown as Record<'detail', (...a: unknown[]) => unknown>, 'detail');
            const holders = vi.spyOn(chain as unknown as Record<'holders', (...a: unknown[]) => unknown>, 'holders');
            const reads = vi.spyOn(chain, 'read');
            app = boot(chain);
            await until(() => app!.root.querySelector('main .sbar[data-state="known"]') !== null);
            await flush(20);
            const asked = detail.mock.calls.length + holders.mock.calls.length;
            expect(asked).toBeGreaterThan(0);
            // Crumbs arrive three times: each is read (the bar stays the latest), and the wrapper is not asked about again.
            const before = reads.mock.calls.length;
            for (let i = 0; i < 3; i++) {
                chain.fund(key.address, 1n);
                await flush(20);
            }
            expect(reads.mock.calls.length).toBeGreaterThan(before);
            expect(detail.mock.calls.length + holders.mock.calls.length).toBe(asked);
        } finally {
            setOfferForDev('lixi', null);
        }
    });
});

describe('a shared riddle link', () => {
    async function shared(chain: DemoChain, show: boolean, sats: bigint[]) {
        const secret = newSecret();
        const root = await riddleRoot(secret, 'kite');
        const keys = sats.map((_, i) => plainGift(root, i));
        sats.forEach((s, i) => s > 0n && chain.fund(keys[i]!.address, s));
        const url = encodeLink({ version: 1, secret, wrapper: 'signal', riddle: 'Your word?', many: true, spots: keys.map(k => k.pkh), ...(show ? { showAmount: true as const } : {}) }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        return keys;
    }
    it('says what the gifts still there hold together, and follows each change', async () => {
        const chain = createDemoChain();
        const keys = await shared(chain, true, [5_000n, 6_000n, 7_000n]);
        app = boot(chain);
        await until(() => words(app!) === t('pkg.many.left.short', { k: 3, n: 3 }));
        expect(line2(app).textContent).toContain(t('pkg.bar.holding'));
        expect(line2(app).textContent).toContain('180');
        chain.steal(keys[0]!.address);
        await until(() => words(app!) === t('pkg.many.left.short', { k: 2, n: 3 }));
        expect(line2(app).textContent).toContain('130');
        chain.steal(keys[1]!.address);
        chain.steal(keys[2]!.address);
        await until(() => words(app!) === t('pkg.many.none.short'));
        expect(line2(app).hidden).toBe(true);
        expect(bar(app).dataset.none).toBe('yes');
    });
    it('without the opt-in the count shows and the total does not', async () => {
        const chain = createDemoChain();
        await shared(chain, false, [5_000n, 6_000n]);
        app = boot(chain);
        await until(() => words(app!) === t('pkg.many.left.short', { k: 2, n: 2 }));
        expect(line2(app).hidden).toBe(true);
        expect(main(app).textContent).not.toContain('110');
    });
    it('under a watch that beats: settled, beats 1 to 3 read none of the places and the 4th reads them; news reads them all; a place unread keeps the beat reading', async () => {
        const chain = createDemoChain();
        const keys = await shared(chain, true, [5_000n, 6_000n, 7_000n]);
        const told: ((beat?: boolean) => void)[] = [];
        const real = chain.watch.bind(chain);
        (chain as { watchBeats?: boolean }).watchBeats = true;
        chain.watch = (at, fn) => (told.push(fn), real(at, fn));
        const tell = (beat: boolean): void => told.forEach(fn => fn(beat));
        app = boot(chain);
        await until(() => words(app!) === t('pkg.many.left.short', { k: 3, n: 3 }));
        await flush(10);
        const reads = vi.spyOn(chain, 'read');
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(10);
        }
        expect(reads).not.toHaveBeenCalled();
        // The 4th beat reads all the same: a socket may have died without a word.
        tell(true);
        await until(() => reads.mock.calls.length >= 3);
        const after = reads.mock.calls.length;
        tell(false);
        await until(() => reads.mock.calls.length >= after + 3);
        // One place stops answering: "at least", and the beat goes on asking until it answers again.
        const read = chain.read.bind(chain);
        let down = true;
        chain.read = async (a: string) => {
            if (down && a === keys[1]!.address) throw new Error('offline');
            return read(a);
        };
        tell(false);
        await until(() => words(app!) === t('pkg.bar.left.least', { k: 2 }));
        down = false;
        tell(true);
        await until(() => words(app!) === t('pkg.many.left.short', { k: 3, n: 3 }));
    });
    it('a place that cannot be read makes the figures "at least"', async () => {
        const chain = createDemoChain();
        const keys = await shared(chain, true, [5_000n, 6_000n, 7_000n]);
        const read = chain.read.bind(chain);
        chain.read = async (a: string) => {
            if (a === keys[1]!.address) throw new Error('offline');
            return read(a);
        };
        app = boot(chain);
        await until(() => words(app!) === t('pkg.bar.left.least', { k: 2 }));
        expect(line2(app).textContent).toContain(t('pkg.bar.holding.least'));
    });
});

const main = (a: Booted): HTMLElement => a.root.querySelector('main') as HTMLElement;
/** Everything the page has put in storage, as one text; and the keys it may use (the same list as the other suites). */
const stored = (): string => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
const ALLOWED = ['gift.lang', 'gift.kept', 'gift.sent', 'gift.auto', 'gift.fav', 'gift.looks', 'gift.dest', 'gift.cover', 'gift.links', 'gift.show', 'gift.gfx', 'gift.wrap'];

describe('the create step\'s switch', () => {
    const q = (sel: string): HTMLInputElement => app!.root.querySelector<HTMLInputElement>(sel)!;
    const change = (el: HTMLInputElement, on: boolean): void => {
        el.checked = on;
        el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const row = (): HTMLElement => app!.root.querySelector<HTMLElement>('.check--show')!;
    it('stands only where something is held back, off by default, greyed with a reason while the status is hidden, and remembered as one word', async () => {
        app = boot();
        type(q('#f-amount'), '88');
        const before = stored();
        expect(row().hidden).toBe(true);
        change(q('#f-riddle'), true);
        expect(row().hidden).toBe(false);
        expect(q('#f-show').checked).toBe(false);
        expect(row().textContent).toContain(t('create.show.label'));
        change(q('#f-show'), true);
        expect(q('#f-show').checked).toBe(true);
        change(q('#f-riddle-hide'), true);
        expect(q('#f-show').disabled).toBe(true);
        expect(q('#f-show').checked).toBe(false);
        expect(row().textContent).toContain(t('create.show.blocked'));
        change(q('#f-riddle-hide'), false);
        expect(q('#f-show').disabled).toBe(false);
        expect(q('#f-show').checked).toBe(true);
        // Remembered as one word, and nothing else the page keeps changed.
        expect(localStorage.getItem('gift.show')).toBe('on');
        localStorage.removeItem('gift.show');
        expect(stored()).toBe(before);
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
        change(q('#f-riddle'), false);
        expect(row().hidden).toBe(true);
    });
    it('the link made carries the opt-in only when the switch is on and the link has something to hold back', async () => {
        app = boot();
        type(q('#f-amount'), '88');
        change(q('#f-riddle'), true);
        change(q('#f-show'), true);
        type(q('#f-riddle-q'), 'Our café?');
        type(q('#f-riddle-a'), 'Giảng');
        type(q('#f-riddle-a2'), 'Giảng');
        (app.root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => getMade() !== null);
        const made = getMade()!;
        expect(decodeFragment(made.link.slice(made.link.indexOf('#')))!.showAmount).toBe(true);
    });
    it('remembered on from an earlier gift: a plain gift is made without the mark; a riddle gift starts with the switch on', async () => {
        localStorage.setItem('gift.show', 'on');
        draft.showAmount = showAmountPref();
        app = boot();
        type(q('#f-amount'), '88');
        expect(row().hidden).toBe(true);
        (app.root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => getMade() !== null);
        const made = getMade()!;
        expect(decodeFragment(made.link.slice(made.link.indexOf('#')))!.showAmount).toBeUndefined();
        expect(localStorage.getItem('gift.show')).toBe('on');
    });
    it('remembered on through a real reset: the riddle gift is read back with the line and made with the mark', async () => {
        localStorage.setItem('gift.show', 'on');
        resetCreate();
        app = boot();
        type(q('#f-amount'), '88');
        change(q('#f-riddle'), true);
        type(q('#f-riddle-q'), 'Our café?');
        type(q('#f-riddle-a'), 'Giảng');
        type(q('#f-riddle-a2'), 'Giảng');
        expect(q('#f-show').checked).toBe(true);
        change(q('#f-confirm'), true);
        (app.root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => app!.root.querySelector('.confirm-step') !== null);
        expect(app.root.querySelector('.confirm-step')!.textContent).toContain(t('create.show.read'));
        const hold = buttonByText(app.root, t('create.confirm.hold'));
        hold.click();
        hold.click();
        await until(() => getMade() !== null);
        const made = getMade()!;
        expect(decodeFragment(made.link.slice(made.link.indexOf('#')))!.showAmount).toBe(true);
    });
    it('remembered on: the switch stands on for the next riddle gift', () => {
        localStorage.setItem('gift.show', 'on');
        draft.showAmount = showAmountPref();
        app = boot();
        type(q('#f-amount'), '88');
        change(q('#f-riddle'), true);
        expect(q('#f-show').checked).toBe(true);
    });
});

describe('gifts being held', () => {
    const list = (n: number): BarRow[] => {
        const secret = newSecret();
        return Array.from({ length: n }, (_, i) => ({ address: plainGift(secret, i).address, st: 'there', sats: null }) as BarRow);
    };
    const held = (k: number): BarState => ({ g: 'held', k, n: 4, list: list(4) });

    it('says how many, one gift as one, the same in the box and aloud, in every language', () => {
        for (const lang of LANGS) {
            resetPage(lang);
            expect(sentenceOf(held(3)), lang).toBe(t('pkg.bar.held', { n: 3 }));
            expect(sentenceOf(held(1)), lang).toBe(t('pkg.bar.held.one'));
            expect(sentenceOf(held(3)), lang).not.toBe('');
        }
        resetPage('en');
        const bar = statusBar();
        document.body.append(bar.el);
        bar.set(held(1000));
        expect(bar.el.querySelector('.sbar-words')!.textContent).toBe(t('pkg.bar.held', { n: 1000 }));
        expect(bar.el.querySelector('.sbar-say')!.textContent).toBe(t('pkg.bar.held', { n: 1000 }));
        bar.destroy();
    });

    it('a ring, not the dot of gifts still there; the list\'s button stays; and no count for the badge', () => {
        const bar = statusBar();
        document.body.append(bar.el);
        bar.set({ g: 'left', k: 2, n: 4, list: list(4) });
        const dot = bar.el.querySelector('.sbar-glyph circle')!;
        expect(dot.getAttribute('fill')).toBe('var(--accent)');
        bar.set(held(2));
        const ring = bar.el.querySelector('.sbar-glyph circle')!;
        expect(ring.getAttribute('fill')).toBe('none');
        expect(ring.getAttribute('stroke')).toBe('var(--accent)');
        expect(bar.el.querySelector('.sbar-glyph')!.getAttribute('aria-hidden')).toBe('true');
        expect(bar.el.dataset.tone).toBe('ok');
        expect(bar.el.hidden).toBe(false);
        const more = bar.el.querySelector<HTMLButtonElement>('.sbar-more');
        expect(more).not.toBeNull();
        more!.click();
        expect(bar.open).toBe(true);
        expect(document.querySelectorAll('.sbl-row').length).toBe(4);
        expect(nxFigure(held(2))).toBeNull();
        bar.destroy();
    });
});

describe('fit b beside the list\'s button', () => {
    it('the gate\'s row is kept clear of the button like the zone, and the amount never breaks from its unit', () => {
        const css = readFileSync(join(process.cwd(), 'src/styles/bar.css'), 'utf8');
        expect(css).toContain('.sbar[data-fit="b"]:has(> .sbar-more:not([hidden])) .sbar-gate { padding-right: 34px; }');
        expect(css).toContain('.sbar[data-fit="b"]:has(> .sbar-more:not([hidden])) .sbar-zone { padding-right: 34px; }');
        expect(css).toMatch(/\.sbar-amt \{[^}]*white-space: nowrap;/);
    });
});
