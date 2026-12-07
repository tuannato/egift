/**
 * The list behind the status bar of a link with several gifts: where its button stands, what a row says, the copy of
 * an address, "show more", how it closes, and that it reads nothing of its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { BATCH_MAX, createDemoChain, encodeLink, formatXec, newSecret, riddleRoot } from '../core';
import type { DemoChain, PackageLink, PackageState, Place } from '../core';
import { plainGift } from '../core/testkit';
import { LANGS, setLang, t, tables_forTest } from '../i18n';
import { shortId } from './amount';
import { COPIED_MS, LIST_BELOW_MAX, LIST_FIRST, LIST_SIDE_ROOM, barList, listRooms, pickSide } from './barList';
import type { BarRow } from './barList';
import { barRows } from './barFeed';
import { statusBar } from './statusBar';
import type { BarState } from './statusBar';
import { boot, flush, resetPage, stubClipboard } from './testkit';
import type { Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => resetPage('en'));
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

/** One link for all, no question: its gifts are the secret's first keys. */
function sharedLink(chain: DemoChain, sats: readonly bigint[], show: boolean) {
    const secret = newSecret();
    const keys = Array.from({ length: BATCH_MAX }, (_, i) => plainGift(secret, i));
    sats.forEach((s, i) => s > 0n && chain.fund(keys[i]!.address, s));
    const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, ...(show ? { showAmount: true as const } : {}) }, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    return keys;
}

const bar = (a: Booted): HTMLElement => a.root.querySelector<HTMLElement>('main .sbar')!;
const btn = (a: Booted): HTMLButtonElement => bar(a).querySelector<HTMLButtonElement>('.sbar-more')!;
const card = (_a?: Booted): HTMLElement | null => document.querySelector<HTMLElement>('.sbl');
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.sbl-row')];
const cell = (r: HTMLElement, c: string): HTMLElement => r.querySelector<HTMLElement>(c)!;
const known = (a: Booted, k: number, n: number) => until(() => bar(a)?.querySelector('.sbar-words')?.textContent === t('pkg.many.left.short', { k, n }));

describe('the bar\'s button', () => {
    it('a shared link: a real button at the bar\'s end, closed, that names the card it opens; the card is built on the first open only', async () => {
        const chain = createDemoChain();
        sharedLink(chain, [5_000n, 6_000n, 7_000n], true);
        app = boot(chain);
        await known(app, 3, 3);
        const b = btn(app);
        expect(b.tagName).toBe('BUTTON');
        expect(b.textContent).toBe(t('pkg.bar.list.open'));
        expect(b.getAttribute('aria-expanded')).toBe('false');
        // Names the card only while it is open; not built yet.
        expect(b.getAttribute('aria-controls')).toBeNull();
        expect(document.querySelector('.sbl')).toBeNull();
        b.click();
        expect(b.getAttribute('aria-expanded')).toBe('true');
        const id = b.getAttribute('aria-controls')!;
        expect(id).not.toBe('');
        const c = document.getElementById(id)!;
        expect(c).not.toBeNull();
        expect(c.classList.contains('sbl')).toBe(true);
        b.click();
        expect(b.getAttribute('aria-expanded')).toBe('false');
        expect(b.getAttribute('aria-controls')).toBeNull();
        expect(document.getElementById(id)).toBeNull();
        // Opened again: the same card, not a second one.
        b.click();
        expect(document.getElementById(id)).toBe(c);
        expect(document.querySelectorAll('.sbl')).toHaveLength(1);
    });
    it('all taken: the button stays (the card has the receivers\' board) and opens the card on Receivers, the list a tab away', async () => {
        const chain = createDemoChain();
        const keys = sharedLink(chain, [5_000n, 6_000n], true);
        app = boot(chain);
        await known(app, 2, 2);
        chain.steal(keys[0]!.address);
        chain.steal(keys[1]!.address);
        await until(() => bar(app!)?.querySelector('.sbar-words')?.textContent === t('pkg.many.none.short') && btn(app!) !== null);
        expect(bar(app).dataset.tone).toBe('bad');
        btn(app).click();
        await until(() => card() !== null);
        const [gifts, who] = [...card()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
        expect(who!.getAttribute('aria-selected')).toBe('true');
        expect(gifts!.getAttribute('aria-selected')).toBe('false');
        gifts!.click();
        expect(gifts!.getAttribute('aria-selected')).toBe('true');
        expect(rows()).toHaveLength(2);
        expect(rows().every(r => r.dataset.st === 'taken')).toBe(true);
    });
    it('a riddle link to one gift has none', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const key = plainGift(await riddleRoot(secret, 'cat'));
        chain.fund(key.address, 8_888n);
        const url = encodeLink({ version: 1, secret, wrapper: 'lixi', riddle: 'What says meow?', spot: key.pkh, showAmount: true }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(chain);
        await until(() => app!.root.querySelector('main .sbar[data-state="known"]') !== null);
        await flush(10);
        expect(app.root.querySelector('.sbar-more')).toBeNull();
    });
    it('none while the bar is hidden: nothing could be read', async () => {
        const chain = createDemoChain();
        sharedLink(chain, [5_000n, 6_000n], true);
        chain.read = async () => {
            throw new Error('offline');
        };
        app = boot(chain);
        await until(() => app!.root.querySelector('main .warning') !== null);
        expect(app.root.querySelector('.sbar-more')).toBeNull();
    });
    it('a shared riddle that names its gifts has one too', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const root = await riddleRoot(secret, 'kite');
        const keys = [0, 1, 2].map(i => plainGift(root, i));
        keys.forEach(k => chain.fund(k.address, 5_000n));
        const url = encodeLink({ version: 1, secret, wrapper: 'signal', riddle: 'Your word?', many: true, spots: keys.map(k => k.pkh) }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(chain);
        await known(app, 3, 3);
        expect(btn(app)).not.toBeNull();
        btn(app).click();
        expect(rows()).toHaveLength(3);
    });
});

describe('the rows', () => {
    it('number, state in words, the amount (struck once taken), and the short address only', async () => {
        const chain = createDemoChain();
        const keys = sharedLink(chain, [5_000n, 6_000n, 7_000n], true);
        app = boot(chain);
        await known(app, 3, 3);
        btn(app).click();
        const r = rows();
        expect(r).toHaveLength(3);
        expect(r.map(x => cell(x, '.sbl-n').textContent)).toEqual(['1/3', '2/3', '3/3']);
        expect(r.map(x => cell(x, '.sbl-st').textContent)).toEqual([t('pkg.bar.list.there'), t('pkg.bar.list.there'), t('pkg.bar.list.there')]);
        expect(cell(r[1]!, '.sbl-amt').textContent).toBe(`${formatXec(6_000n, 'en')} XEC`);
        expect(cell(r[1]!, '.sbl-addr').textContent).toBe(shortId(keys[1]!.address));
        // The whole address is never on the screen.
        for (const k of keys.slice(0, 3)) expect(card(app)!.textContent).not.toContain(k.address.slice(6));
        // Live: a gift taken while the card is open; its row says so, with what it held, struck (by its state).
        chain.steal(keys[0]!.address);
        await until(() => rows()[0]!.dataset.st === 'taken');
        expect(cell(rows()[0]!, '.sbl-st').textContent).toBe(t('pkg.bar.list.taken'));
        expect(cell(rows()[0]!, '.sbl-amt').hidden).toBe(false);
        expect(cell(rows()[0]!, '.sbl-amt').textContent).toContain(formatXec(5_000n, 'en'));
        expect(btn(app).getAttribute('aria-expanded')).toBe('true');
    });
    it('without the giver\'s opt-in no amount is shown', async () => {
        const chain = createDemoChain();
        sharedLink(chain, [5_000n, 6_000n], false);
        app = boot(chain);
        await known(app, 2, 2);
        btn(app).click();
        expect(rows()).toHaveLength(2);
        for (const r of rows()) expect(cell(r, '.sbl-amt').hidden).toBe(true);
        // As a figure of its own: the card also spells short addresses, which may hold any digits.
        expect(card(app)!.textContent).not.toMatch(new RegExp(`(^|[^0-9A-Za-z])${formatXec(5_000n, 'en').replace(/[.,]/g, '\\$&')}(?![0-9A-Za-z])`));
    });
    it('the rows come from the places read (pure): a place not read before a gift is "not known"; a place with no gift has no row', () => {
        const secret = newSecret();
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, showAmount: true };
        const places: Place[] = [0, 1, 2, 3, 4].map(i => ({ address: plainGift(secret, i).address }) as Place);
        const funded = (s: bigint): PackageState => ({ kind: 'funded', coins: [], xecSats: s, hasToken: false, allFinal: true });
        const taken: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
        const empty: PackageState = { kind: 'empty', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
        const out = barRows(link, places, [funded(5_000n), null, taken, null, empty])!;
        expect(out.map(r => r.st)).toEqual(['there', 'unknown', 'taken']);
        expect(out[0]!.sats).toBe(5_000n);
        expect(out[2]!.sats).toBeNull();
        // A link to one gift, or one gift only: no list.
        expect(barRows({ ...link, many: undefined } as unknown as PackageLink, places.slice(0, 2), [funded(1_000n), funded(1_000n)])).toBeNull();
        expect(barRows(link, places.slice(0, 2), [funded(5_000n), empty])).toBeNull();
        // Without the opt-in, no figure in any row.
        expect(barRows({ ...link, showAmount: undefined } as unknown as PackageLink, places.slice(0, 2), [funded(5_000n), funded(6_000n)])!.every(r => r.sats === null)).toBe(true);
    });
});

describe('copying an address', () => {
    it('copies the whole address, says so in place of the address and in a status line, then shows the address again', async () => {
        const clip = stubClipboard();
        const chain = createDemoChain();
        const keys = sharedLink(chain, [5_000n, 6_000n, 7_000n], true);
        app = boot(chain);
        await known(app, 3, 3);
        btn(app).click();
        const r = rows()[1]!;
        const cp = cell(r, '.sbl-cp') as HTMLButtonElement;
        expect(cp.getAttribute('aria-label')).toBe(t('pkg.bar.list.copy', { i: 2 }));
        cp.click();
        await until(() => clip.written.length === 1);
        expect(clip.written[0]).toBe(keys[1]!.address);
        await until(() => r.dataset.copied === 'yes');
        expect(cell(r, '.sbl-addr').textContent).toBe(t('pkg.bar.list.copied'));
        const say = card(app)!.querySelector('[role="status"]')!;
        expect(say.textContent).toBe(t('pkg.bar.list.copied.say', { i: 2 }));
        // The card holds no other live region.
        expect(card(app)!.querySelectorAll('[role="status"], [aria-live]')).toHaveLength(1);
        await until(() => r.dataset.copied === undefined, COPIED_MS + 2000);
        expect(cell(r, '.sbl-addr').textContent).toBe(shortId(keys[1]!.address));
        expect(say.textContent).toBe('');
    });
    it('a refused copy says so, and keeps nothing as copied', async () => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => Promise.reject(new Error('no')) } });
        const chain = createDemoChain();
        sharedLink(chain, [5_000n, 6_000n], true);
        app = boot(chain);
        await known(app, 2, 2);
        btn(app).click();
        const r = rows()[0]!;
        (cell(r, '.sbl-cp') as HTMLButtonElement).click();
        await until(() => r.dataset.copied === 'no');
        expect(card(app)!.querySelector('[role="status"]')!.textContent).toBe(t('ref.copyfail'));
    });
});

describe('closing, and the focus', () => {
    async function opened(): Promise<Booted> {
        const chain = createDemoChain();
        sharedLink(chain, [5_000n, 6_000n, 7_000n], true);
        const a = boot(chain);
        app = a;
        await known(a, 3, 3);
        btn(a).focus();
        btn(a).click();
        return a;
    }
    it('the focus goes into the card on open', async () => {
        const a = await opened();
        expect(card(a)!.contains(document.activeElement)).toBe(true);
        expect(document.activeElement).toBe(cell(rows()[0]!, '.sbl-cp'));
    });
    it('Esc closes it, and the focus is back on the button', async () => {
        const a = await opened();
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(btn(a).getAttribute('aria-expanded')).toBe('false');
        expect(card(a)).toBeNull();
        expect(document.activeElement).toBe(btn(a));
    });
    it('a press outside closes it, and the focus that was in it goes back to the button', async () => {
        const a = await opened();
        a.root.querySelector('main')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(btn(a).getAttribute('aria-expanded')).toBe('false');
        expect(card(a)).toBeNull();
        expect(document.activeElement).toBe(btn(a));
    });
    it('a press inside does not close it', async () => {
        const a = await opened();
        rows()[1]!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(btn(a).getAttribute('aria-expanded')).toBe('true');
    });
    it('the button again closes it, the focus on the button', async () => {
        const a = await opened();
        btn(a).click();
        expect(card(a)).toBeNull();
        expect(document.activeElement).toBe(btn(a));
    });
    it('the card is no live region, and opening it changes nothing the bar says aloud', async () => {
        const a = await opened();
        const say = bar(a).querySelector('.sbar-say')!.textContent;
        btn(a).click();
        btn(a).click();
        expect(bar(a).querySelector('.sbar-say')!.textContent).toBe(say);
        expect(card(a)!.getAttribute('aria-live')).toBeNull();
        expect(card(a)!.getAttribute('role')).toBe('group');
        expect(card(a)!.getAttribute('aria-label')).toBe(t('pkg.bar.list.label'));
    });
});

describe('reads', () => {
    it('opening the list asks the network nothing', async () => {
        const chain = createDemoChain();
        sharedLink(chain, [5_000n, 6_000n, 7_000n], true);
        app = boot(chain);
        await known(app, 3, 3);
        await flush(10);
        const reads = vi.spyOn(chain, 'read');
        btn(app).click();
        await flush(10);
        btn(app).click();
        btn(app).click();
        await flush(10);
        expect(reads).not.toHaveBeenCalled();
    });
});

describe('a long list', () => {
    const many = (n: number): BarRow[] => {
        const secret = newSecret();
        return Array.from({ length: n }, (_, i) => ({ address: plainGift(secret, i).address, st: i % 4 === 2 ? 'taken' : 'there', sats: null }) as BarRow);
    };
    it(`shows ${LIST_FIRST}, then "show more" brings the rest, and the focus goes on to the first of them`, () => {
        for (const n of [12, 45]) {
            const list = barList('sbl-t', many(n), () => {});
            document.body.append(list.el);
            expect(list.el.querySelectorAll('.sbl-row')).toHaveLength(LIST_FIRST);
            const more = list.el.querySelector<HTMLButtonElement>('.sbl-more')!;
            expect(more.hidden).toBe(false);
            expect(more.textContent).toBe(t('pkg.bar.list.more', { n: n - LIST_FIRST }));
            more.click();
            const all = [...list.el.querySelectorAll<HTMLElement>('.sbl-row')];
            expect(all).toHaveLength(n);
            expect(all.at(-1)!.querySelector('.sbl-n')!.textContent).toBe(`${n}/${n}`);
            expect(more.hidden).toBe(true);
            expect(document.activeElement).toBe(all[LIST_FIRST]!.querySelector('.sbl-cp'));
            list.destroy();
        }
    });
    it('the number column is wide enough for its widest number: "9/9", "45/45", "100/100"', async () => {
        const { readFileSync } = await import('node:fs');
        const css = readFileSync(process.cwd() + '/src/styles/bar.css', 'utf8');
        const width = (wide: string): number => Number(new RegExp(`\\.sbl-list\\[data-wide="${wide}"\\] \\{ --sbl-nw: (\\d+)px; \\}`).exec(css)?.[1]);
        // 12px monospace: about 0.6 of 12px a character, at most.
        const fits = (s: string): number => Math.ceil(s.length * 0.6 * 12);
        for (const [n, wide] of [[9, 'no'], [45, 'yes'], [99, 'yes'], [100, 'xl']] as const) {
            const list = barList('sbl-t', many(n), () => {});
            expect(list.el.querySelector<HTMLElement>('.sbl-list')!.dataset.wide, String(n)).toBe(wide);
            if (wide !== 'no') expect(width(wide), String(n)).toBeGreaterThanOrEqual(fits(`${n}/${n}`));
            list.destroy();
        }
        expect(width('yes')).toBeLessThan(fits('100/100'));
    });
    it('a row: the state on its own line; under it one line holds the short address, then the amount; with no amounts that line lays its two out in the row itself', async () => {
        const shown = many(100).map((r, i) => ({ ...r, sats: i === 1 ? null : 416_694n }));
        const list = barList('sbl-t', shown, () => {});
        const ul = list.el.querySelector<HTMLElement>('.sbl-list')!;
        expect(ul.dataset.amt).toBe('yes');
        const row = (i: number): HTMLElement => list.el.querySelectorAll<HTMLElement>('.sbl-row')[i]!;
        // Number, state, the line, the copy button: in that order, nothing else.
        expect([...row(0).children].map(c => c.className)).toEqual(['sbl-n', 'sbl-st', 'sbl-line', 'sbl-cp']);
        const line = cell(row(0), '.sbl-line');
        expect([...line.children].map(c => c.className)).toEqual(['sbl-addr', 'sbl-amt']);
        expect(cell(line, '.sbl-addr').textContent).toBe(shortId(shown[0]!.address));
        expect(cell(line, '.sbl-amt').hidden).toBe(false);
        expect(cell(line, '.sbl-amt').textContent).toBe(`${formatXec(416_694n, 'en')} XEC`);
        // A gift whose figure is not known: the address alone on its line.
        expect(cell(row(1), '.sbl-amt').hidden).toBe(true);
        expect(cell(row(1), '.sbl-addr').textContent).toBe(shortId(shown[1]!.address));
        expect(list.first()).toBe(cell(row(0), '.sbl-cp'));
        list.destroy();
        // No amounts: the same nodes; the stylesheet lets the line's address stand in the row's own grid, beside the state.
        const plain = barList('sbl-t', many(3), () => {});
        expect(plain.el.querySelector<HTMLElement>('.sbl-list')!.dataset.amt).toBe('no');
        for (const r of plain.el.querySelectorAll<HTMLElement>('.sbl-row')) {
            expect([...r.children].map(c => c.className)).toEqual(['sbl-n', 'sbl-st', 'sbl-line', 'sbl-cp']);
            expect(cell(r, '.sbl-amt').hidden).toBe(true);
        }
        plain.destroy();
        const { readFileSync } = await import('node:fs');
        const css = readFileSync(process.cwd() + '/src/styles/bar.css', 'utf8');
        expect(css).toContain('.sbl-list[data-amt="no"] .sbl-line { display: contents; }');
        expect(css).toContain('.sbl-list[data-amt="no"] .sbl-st { grid-column: 2; }');
        expect(css).toContain('.sbl-list[data-amt="no"] .sbl-addr { grid-row: 1; grid-column: 3; }');
        // With amounts the state spans to the copy button, and the line sits under it.
        expect(css).toMatch(/\.sbl-st \{ grid-row: 1; grid-column: 2 \/ 4;/);
        expect(css).toMatch(/\.sbl-line \{ grid-row: 2; grid-column: 2 \/ 4; display: flex; flex-wrap: wrap;/);
    });
    it('nine or fewer: no "show more"', () => {
        const list = barList('sbl-t', many(9), () => {});
        expect(list.el.querySelectorAll('.sbl-row')).toHaveLength(9);
        expect(list.el.querySelector<HTMLButtonElement>('.sbl-more')!.hidden).toBe(true);
        list.destroy();
    });
});

describe('words', () => {
    it('every language has every word of the list, with its blanks', () => {
        const keys = ['pkg.bar.list.open', 'pkg.bar.list.label', 'pkg.bar.list.there', 'pkg.bar.list.taken', 'pkg.bar.list.unknown', 'pkg.bar.list.copy', 'pkg.bar.list.copied', 'pkg.bar.list.copied.say', 'pkg.bar.list.more', 'pkg.bar.list.close'] as const;
        const all = tables_forTest();
        expect(Object.keys(all).sort()).toEqual([...LANGS].sort());
        expect(LANGS).toHaveLength(13);
        for (const lang of LANGS)
            for (const k of keys) {
                const s = all[lang][k];
                expect(s?.trim(), `${lang} ${k}`).toBeTruthy();
                if (k === 'pkg.bar.list.copy' || k === 'pkg.bar.list.copied.say') expect(s, `${lang} ${k}`).toContain('{i}');
                if (k === 'pkg.bar.list.more') expect(s, `${lang} ${k}`).toContain('{n}');
            }
    });
});

/** Boxes for a page laid out (happy-dom has none): `of` gives an element its box, or none. */
function boxes(of: (el: Element) => Partial<{ left: number; top: number; width: number; height: number }> | null) {
    return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const r = of(this) ?? {};
        const left = r.left ?? 0;
        const top = r.top ?? 0;
        const width = r.width ?? 0;
        const height = r.height ?? 0;
        return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
    });
}
const frames = (): Promise<void> => new Promise(r => setTimeout(r, 60));
function rowsOf(n: number, taken: number[] = []): BarRow[] {
    const secret = newSecret();
    return Array.from({ length: n }, (_, i) => ({ address: plainGift(secret, i).address, st: taken.includes(i) ? 'taken' : 'there', sats: null }) as BarRow);
}
const leftState = (list: BarRow[]): BarState => ({ g: 'left', k: list.filter(r => r.st === 'there').length, n: list.length, list });

describe('the bar on its own', () => {
    it('new rows while the card is open are drawn in the same card', () => {
        const bar = statusBar();
        document.body.append(bar.el);
        const list = rowsOf(3);
        bar.set(leftState(list));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        const c = card()!;
        expect(rows().map(r => r.dataset.st)).toEqual(['there', 'there', 'there']);
        bar.set(leftState(list.map((r, i) => (i === 1 ? { ...r, st: 'taken' as const } : r))));
        expect(card()).toBe(c);
        expect(rows().map(r => r.dataset.st)).toEqual(['there', 'taken', 'there']);
        expect(bar.open).toBe(true);
        bar.destroy();
        expect(card()).toBeNull();
    });
    it('a tap opens it with the focus on the card, not on a copy button; the keyboard, on the first row', () => {
        const bar = statusBar();
        document.body.append(bar.el);
        bar.set(leftState(rowsOf(3)));
        const b = bar.el.querySelector<HTMLButtonElement>('.sbar-more')!;
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        expect(document.activeElement).toBe(card());
        expect(document.activeElement!.classList.contains('sbl-cp')).toBe(false);
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        expect(card()).toBeNull();
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
        expect(document.activeElement).toBe(rows()[0]!.querySelector('.sbl-cp'));
        bar.destroy();
    });
    it('Tab: from the button into the card; Shift+Tab from its first control back to the button; Tab from its last on to what follows the button, closed', () => {
        const bar = statusBar();
        const nextUp = document.createElement('button');
        nextUp.textContent = 'next';
        document.body.append(bar.el, nextUp);
        bar.set(leftState(rowsOf(2)));
        const b = bar.el.querySelector<HTMLButtonElement>('.sbar-more')!;
        const key = (k: string, shift = false): void => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true }));
        b.focus();
        b.click();
        const first = rows()[0]!.querySelector<HTMLElement>('.sbl-cp')!;
        expect(document.activeElement).toBe(first);
        key('Tab', true);
        expect(document.activeElement).toBe(b);
        expect(bar.open).toBe(true);
        key('Tab');
        expect(document.activeElement).toBe(first);
        const stops = [...card()!.querySelectorAll<HTMLElement>('button')].filter(x => !x.hidden);
        stops.at(-1)!.focus();
        key('Tab');
        expect(bar.open).toBe(false);
        expect(card()).toBeNull();
        expect(document.activeElement).toBe(nextUp);
        bar.destroy();
    });
    it('none left: the button only where the card has a second tab, opening on it (from the keyboard, the focus on that tab)', () => {
        const bar = statusBar();
        document.body.append(bar.el);
        const list = rowsOf(2, [0, 1]);
        const none: BarState = { g: 'none', k: 0, n: 2, list };
        bar.set(none);
        expect(bar.el.querySelector('.sbar-more')).toBeNull();
        let shows = 0;
        bar.setTab({ label: () => 'Receivers', listen: () => () => {}, show: () => void shows++, hide: () => {} });
        const b = bar.el.querySelector<HTMLButtonElement>('.sbar-more')!;
        expect(b).not.toBeNull();
        // Nothing of the second tab is shown (or read) before the press.
        expect(shows).toBe(0);
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
        expect(shows).toBe(1);
        const [gifts, who] = [...card()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
        expect(who!.getAttribute('aria-selected')).toBe('true');
        expect(document.activeElement).toBe(who);
        // Closed, and opened again with a gift left: on the list, as ever.
        b.click();
        bar.set(leftState(rowsOf(2, [0])));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        expect(gifts!.getAttribute('aria-selected')).toBe('true');
        expect(shows).toBe(1);
        b.click();
        // The tab taken away: with none left, nothing to press.
        bar.set(none);
        bar.setTab(null);
        expect(bar.el.querySelector('.sbar-more')).toBeNull();
        bar.destroy();
    });
    it('the last gift gone while the focus is in the card: the focus stays on the bar', () => {
        const bar = statusBar();
        document.body.append(bar.el);
        bar.set(leftState(rowsOf(2)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        expect(card()!.contains(document.activeElement)).toBe(true);
        bar.set({ g: 'none', k: 0, n: 2 });
        expect(bar.el.querySelector('.sbar-more')).toBeNull();
        expect(card()).toBeNull();
        expect(document.activeElement).toBe(bar.el);
        bar.destroy();
    });
    it('inside a live region around the bar: opening, closing and new rows add or remove nothing in the bar', async () => {
        const bar = statusBar({ live: false });
        const region = document.createElement('div');
        region.setAttribute('aria-live', 'polite');
        region.append(bar.el);
        document.body.append(region);
        const list = rowsOf(3);
        bar.set(leftState(list));
        const b = bar.el.querySelector<HTMLButtonElement>('.sbar-more')!;
        const changes: MutationRecord[] = [];
        const watch = new MutationObserver(m => changes.push(...m));
        watch.observe(region, { childList: true, characterData: true, subtree: true });
        b.click();
        b.click();
        b.click();
        await flush();
        expect(changes).toHaveLength(0);
        // New rows: the bar paints its state as before; the button and its words are not touched.
        watch.disconnect();
        const btnWatch = new MutationObserver(m => changes.push(...m));
        btnWatch.observe(b, { childList: true, characterData: true, subtree: true });
        bar.set(leftState(list.map((r, i) => (i === 0 ? { ...r, st: 'taken' as const } : r))));
        await flush();
        btnWatch.disconnect();
        expect(changes).toHaveLength(0);
        expect(bar.el.querySelector('.sbar-more')).toBe(b);
        expect(bar.el.querySelector('[aria-live], [role="status"]')).toBeNull();
        bar.destroy();
    });
    it('laid out: the card follows the bar, and closes when the bar loses its size or leaves the page', async () => {
        let width = 330;
        const spy = boxes(el => (el.classList.contains('sbar') || el.classList.contains('sbar-more') ? { left: 30, top: 600, width, height: 50 } : null));
        const bar = statusBar();
        document.body.append(bar.el);
        bar.set(leftState(rowsOf(3)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        await frames();
        expect(card()!.style.getPropertyValue('--sbl-w')).toBe('330px');
        expect(bar.open).toBe(true);
        width = 0;
        await frames();
        expect(bar.open).toBe(false);
        expect(card()).toBeNull();
        // Open again, then the bar is taken off the page.
        width = 330;
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        await frames();
        expect(bar.open).toBe(true);
        bar.el.remove();
        await frames();
        expect(bar.open).toBe(false);
        expect(card()).toBeNull();
        bar.destroy();
        spy.mockRestore();
    });
    it('laid out: a bar near the top is scrolled into room first, and the card stays open', async () => {
        let top = 100;
        const spy = boxes(el => (el.classList.contains('sbar') || el.classList.contains('sbar-more') ? { left: 30, top, width: 330, height: 50 } : null));
        const bar = statusBar();
        document.body.append(bar.el);
        const asked: unknown[] = [];
        // The page scrolls a little at a time: the bar is still near the top for the first frames.
        bar.el.scrollIntoView = ((o: unknown) => {
            asked.push(o);
            setTimeout(() => (top = 300), 30);
            setTimeout(() => (top = 500), 90);
        }) as typeof bar.el.scrollIntoView;
        bar.set(leftState(rowsOf(3)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        expect(asked).toHaveLength(1);
        expect(asked[0]).toMatchObject({ block: 'center' });
        await frames();
        await frames();
        await frames();
        expect(bar.open).toBe(true);
        expect(card()!.style.getPropertyValue('--sbl-bottom')).not.toBe('');
        bar.destroy();
        spy.mockRestore();
    });
    it('laid out: the halftone ends before the "Details" pill', async () => {
        const spy = boxes(el => {
            const c = el.classList;
            if (c.contains('sbar')) return { left: 0, top: 600, width: 360, height: 60 };
            if (c.contains('sbar-zone')) return { left: 14, top: 610, width: 246, height: 40 };
            if (c.contains('sbar-words')) return { left: 34, top: 610, width: 116, height: 20 };
            if (c.contains('sbar-more')) return { left: 270, top: 615, width: 76, height: 30 };
            return null;
        });
        const bar = statusBar();
        document.body.append(bar.el);
        bar.set(leftState(rowsOf(3)));
        await until(() => bar.el.dataset.motif !== undefined);
        expect(bar.el.dataset.motif).toBe('on');
        expect(bar.el.dataset.motifEnd).toBe('pill');
        // 360 - 270 + 8: the halftone stops 8 px before the pill.
        expect(bar.el.style.getPropertyValue('--motif-right')).toBe('98px');
        // No list: the halftone runs to the bar's edge again.
        bar.set({ g: 'left', k: 3, n: 3 });
        await until(() => bar.el.dataset.motifEnd === 'edge');
        expect(bar.el.style.getPropertyValue('--motif-right')).toBe('');
        bar.destroy();
        spy.mockRestore();
    });
    it('"copied" stays with its address when the rows move', async () => {
        const clip = stubClipboard();
        const list = rowsOf(3);
        const l = barList('sbl-t', list, () => {});
        document.body.append(l.el);
        (l.el.querySelectorAll<HTMLElement>('.sbl-row')[2]!.querySelector('.sbl-cp') as HTMLButtonElement).click();
        await until(() => clip.written.length === 1);
        await flush();
        l.set(list.slice(1));
        const r = [...l.el.querySelectorAll<HTMLElement>('.sbl-row')];
        expect(r[1]!.dataset.copied).toBe('yes');
        expect(r[0]!.dataset.copied).toBeUndefined();
        expect(r[0]!.querySelector('.sbl-addr')!.textContent).toBe(shortId(list[1]!.address));
        l.destroy();
    });
});

describe('the card stays open while it is used, and closes when the bar is out of sight', () => {
    afterEach(() => {
        delete (window as { visualViewport?: unknown }).visualViewport;
        delete (document as { execCommand?: unknown }).execCommand;
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    });
    /** A visual viewport that can be changed and told to move, as a phone's toolbars do. */
    function viewport(height: number) {
        const vv = Object.assign(new EventTarget(), { height, offsetTop: 0, width: 400, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
        Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
        return vv;
    }
    it('a copy by the older way (no clipboard to ask): the card stays open and its row says "copied"', async () => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
        const copied: string[] = [];
        // As a browser does: selecting the hidden field puts the focus on it, and its "copy" takes the selection.
        const select = vi.spyOn(HTMLTextAreaElement.prototype, 'select').mockImplementation(function (this: HTMLTextAreaElement) {
            this.focus();
        });
        (document as { execCommand?: unknown }).execCommand = (cmd: string) => {
            const at = document.activeElement as HTMLTextAreaElement;
            if (cmd === 'copy' && at.classList.contains('copy-field')) copied.push(at.value);
            return true;
        };
        const bar = statusBar();
        document.body.append(bar.el);
        const list = rowsOf(3);
        bar.set(leftState(list));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        const r = rows()[1]!;
        const cp = r.querySelector<HTMLButtonElement>('.sbl-cp')!;
        cp.focus();
        cp.click();
        await until(() => r.dataset.copied === 'yes');
        await flush();
        expect(copied).toEqual([list[1]!.address]);
        expect(select).toHaveBeenCalled();
        expect(bar.open).toBe(true);
        expect(card()).not.toBeNull();
        expect(cell(r, '.sbl-addr').textContent).toBe(t('pkg.bar.list.copied'));
        expect(document.activeElement).toBe(cp);
        expect(document.querySelector('.copy-field')).toBeNull();
        bar.destroy();
    });
    it('the focus taken by something outside the card still closes it; a focus that lands on the page itself does not', async () => {
        const bar = statusBar();
        const field = document.createElement('input');
        document.body.append(bar.el, field);
        bar.set(leftState(rowsOf(2)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        (document.activeElement as HTMLElement).blur();
        document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        await flush();
        expect(bar.open).toBe(true);
        field.focus();
        await flush();
        expect(bar.open).toBe(false);
        expect(card()).toBeNull();
        bar.destroy();
    });
    it('laid out: a phone\'s toolbars moving the bar out of the visible part for a moment do not close it', async () => {
        const vv = viewport(800);
        const spy = boxes(el => (el.classList.contains('sbar') || el.classList.contains('sbar-more') ? { left: 30, top: 600, width: 330, height: 50 } : null));
        const bar = statusBar();
        document.body.append(bar.el);
        bar.set(leftState(rowsOf(3)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        await frames();
        expect(bar.open).toBe(true);
        // The toolbar comes: for a moment the bar stands below what is visible.
        vv.height = 560;
        vv.dispatchEvent(new Event('resize'));
        await frames();
        expect(bar.open).toBe(true);
        vv.height = 800;
        vv.dispatchEvent(new Event('resize'));
        await new Promise(r => setTimeout(r, 900));
        expect(bar.open).toBe(true);
        // The same with no move told: the bar out of the visible part closes it.
        vv.height = 560;
        await frames();
        expect(bar.open).toBe(false);
        bar.destroy();
        spy.mockRestore();
    });
    it('laid out: the bar scrolled out of the capsule\'s scroller closes it, though the screen still has room for it', async () => {
        viewport(900);
        let scrollBottom = 800;
        const spy = boxes(el => {
            if (el.classList.contains('cap-scroll')) return { left: 0, top: 80, width: 400, height: scrollBottom - 80 };
            return el.classList.contains('sbar') || el.classList.contains('sbar-more') ? { left: 30, top: 600, width: 330, height: 50 } : null;
        });
        const scroller = document.createElement('div');
        scroller.className = 'cap-scroll';
        const bar = statusBar();
        scroller.append(bar.el);
        document.body.append(scroller);
        bar.set(leftState(rowsOf(3)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        await frames();
        expect(bar.open).toBe(true);
        scrollBottom = 580;
        await frames();
        expect(bar.open).toBe(false);
        expect(card()).toBeNull();
        bar.destroy();
        spy.mockRestore();
    });
    /** A bar in a capsule's scroller as tall as the screen, at `top()`; its "Details" button opened. */
    function inCapsule(top: () => number, scrolled: unknown[] = []) {
        const spy = boxes(el => {
            if (el.classList.contains('cap-scroll')) return { left: 0, top: 0, width: 400, height: 2000 };
            return el.classList.contains('sbar') || el.classList.contains('sbar-more') ? { left: 30, top: top(), width: 330, height: 50 } : null;
        });
        const scroller = document.createElement('div');
        scroller.className = 'cap-scroll';
        const bar = statusBar();
        bar.el.scrollIntoView = ((o: unknown) => void scrolled.push(o)) as typeof bar.el.scrollIntoView;
        scroller.append(bar.el);
        document.body.append(scroller);
        bar.set(leftState(rowsOf(3)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        return { bar, done: () => (bar.destroy(), scroller.remove(), spy.mockRestore()) };
    }
    it('laid out: less than about three rows of room above the bar in a capsule: the card hangs below it at once, unscrolled', async () => {
        viewport(660);
        const scrolled: unknown[] = [];
        const { bar, done } = inCapsule(() => 100, scrolled);
        await frames();
        expect(bar.open).toBe(true);
        expect(scrolled).toHaveLength(0);
        const c = card()!;
        expect(c.dataset.side).toBe('below');
        // Under the bar (its bottom 150, 10 between), at most `LIST_BELOW_MAX` tall, so what is under it still shows.
        expect(c.style.getPropertyValue('--sbl-top')).toBe('160px');
        expect(c.style.getPropertyValue('--sbl-max')).toBe(`${LIST_BELOW_MAX}px`);
        expect(c.style.getPropertyValue('--sbl-bottom')).toBe('');
        expect(c.getAttribute('style') ?? '').not.toMatch(/(^|;)\s*(top|bottom|max-height)\s*:/);
        done();
    });
    it('laid out: room enough above: the card stands on the bar as before', async () => {
        viewport(660);
        const { bar, done } = inCapsule(() => 400);
        await frames();
        expect(bar.open).toBe(true);
        const c = card()!;
        expect(c.dataset.side).toBe('above');
        expect(c.style.getPropertyValue('--sbl-bottom')).toBe(`${660 - 400 + 10}px`);
        expect(c.style.getPropertyValue('--sbl-max')).toBe(`${400 - 10 - 8}px`);
        expect(c.style.getPropertyValue('--sbl-top')).toBe('');
        done();
    });
    it('laid out: the side is kept while it has room (no flapping); out of room, the card goes to the other side if that has three rows, else it closes', async () => {
        viewport(660);
        let top = 400;
        const a = inCapsule(() => top);
        await frames();
        expect(card()!.dataset.side).toBe('above');
        // Little room above now, much below: still above, as long as there is `LIST_ROOM` there.
        top = 120;
        await frames();
        expect(a.bar.open).toBe(true);
        expect(card()!.dataset.side).toBe('above');
        expect(card()!.style.getPropertyValue('--sbl-max')).toBe(`${120 - 10 - 8}px`);
        // None left above: below, where there is room.
        top = 40;
        await frames();
        expect(a.bar.open).toBe(true);
        expect(card()!.dataset.side).toBe('below');
        // Back down, with room above again: still below while there is room below.
        top = 300;
        await frames();
        expect(card()!.dataset.side).toBe('below');
        // None left below: above, where there is room.
        top = 560;
        await frames();
        expect(a.bar.open).toBe(true);
        expect(card()!.dataset.side).toBe('above');
        a.done();
        // Below, with no room left below and too little above: closed.
        viewport(280);
        top = 100;
        const b = inCapsule(() => top);
        await frames();
        expect(card()!.dataset.side).toBe('below');
        top = 170;
        await frames();
        expect(b.bar.open).toBe(false);
        expect(card()).toBeNull();
        b.done();
    });
    it('laid out: a page that cannot scroll its bar into room: the card stays above while the scroll may move it, then goes below once', async () => {
        viewport(660);
        const spy = boxes(el => (el.classList.contains('sbar') || el.classList.contains('sbar-more') ? { left: 30, top: 100, width: 330, height: 50 } : null));
        const bar = statusBar();
        const asked: unknown[] = [];
        bar.el.scrollIntoView = ((o: unknown) => void asked.push(o)) as typeof bar.el.scrollIntoView;
        document.body.append(bar.el);
        bar.set(leftState(rowsOf(3)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        expect(asked).toHaveLength(1);
        await frames();
        expect(bar.open).toBe(true);
        expect(card()!.dataset.side).toBe('above');
        await new Promise(r => setTimeout(r, 900));
        expect(bar.open).toBe(true);
        expect(card()!.dataset.side).toBe('below');
        expect(card()!.style.getPropertyValue('--sbl-top')).toBe('160px');
        bar.destroy();
        spy.mockRestore();
    });
    it('laid out: on a page outside a capsule, a bar scrolled up under the top bar closes the card, never brings it down over the page', async () => {
        viewport(660);
        let top = 400;
        const spy = boxes(el => (el.classList.contains('sbar') || el.classList.contains('sbar-more') ? { left: 30, top, width: 330, height: 50 } : null));
        const bar = statusBar();
        document.body.append(bar.el);
        bar.set(leftState(rowsOf(3)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        await frames();
        expect(card()!.dataset.side).toBe('above');
        top = 40;
        await frames();
        expect(bar.open).toBe(false);
        expect(card()).toBeNull();
        bar.destroy();
        spy.mockRestore();
    });
    it('the card placed below the bar ends over the bottom of what is really visible', () => {
        const vv = viewport(700);
        const l = barList('sbl-b', rowsOf(2), () => {});
        document.body.append(l.el);
        const box = (top: number): DOMRect => ({ left: 30, top, width: 330, height: 50, right: 360, bottom: top + 50, x: 30, y: top, toJSON: () => ({}) }) as DOMRect;
        l.place(box(100), box(100), 80, 'below');
        expect(l.el.dataset.side).toBe('below');
        expect(l.el.style.getPropertyValue('--sbl-top')).toBe('160px');
        // Never taller than `LIST_BELOW_MAX`, and never past 8 over the bottom of what is visible.
        expect(l.el.style.getPropertyValue('--sbl-max')).toBe(`${LIST_BELOW_MAX}px`);
        vv.height = 360;
        l.place(box(100), box(100), 80, 'below');
        expect(l.el.style.getPropertyValue('--sbl-max')).toBe(`${360 - 8 - 150 - 10}px`);
        l.place(box(400), box(400), 80);
        expect(l.el.dataset.side).toBe('above');
        expect(l.el.style.getPropertyValue('--sbl-top')).toBe('');
        l.destroy();
    });
    it('the side is picked from the room: above with about three rows there, or when there is no more below', () => {
        expect(LIST_SIDE_ROOM).toBeGreaterThanOrEqual(3 * 52 + 8 + 10);
        expect(pickSide({ above: LIST_SIDE_ROOM, below: 900 })).toBe('above');
        expect(pickSide({ above: LIST_SIDE_ROOM - 1, below: 900 })).toBe('below');
        expect(pickSide({ above: 100, below: 90 })).toBe('above');
        expect(listRooms({ top: 100, bottom: 150 }, 8, 660)).toEqual({ above: 92, below: 502 });
    });
    it('the card stands on the bar at the bottom of what is really visible (a phone\'s toolbars gone or shown)', () => {
        const vv = viewport(700);
        const l = barList('sbl-v', rowsOf(2), () => {});
        document.body.append(l.el);
        const box = (top: number): DOMRect => ({ left: 30, top, width: 330, height: 50, right: 360, bottom: top + 50, x: 30, y: top, toJSON: () => ({}) }) as DOMRect;
        l.place(box(600), box(600), 80);
        expect(l.el.style.getPropertyValue('--sbl-bottom')).toBe('110px');
        // The toolbars gone: more is visible below, and the card keeps standing on the bar.
        vv.height = 760;
        vv.offsetTop = 20;
        l.place(box(600), box(600), 80);
        expect(l.el.style.getPropertyValue('--sbl-bottom')).toBe('190px');
        l.destroy();
    });
    it('zoomed in, the card stands on the bar in the page\'s frame, not at the bottom of the smaller visible part', () => {
        const vv = viewport(350);
        vv.scale = 2;
        vv.offsetTop = 100;
        const l = barList('sbl-z', rowsOf(2), () => {});
        document.body.append(l.el);
        const box = (top: number): DOMRect => ({ left: 30, top, width: 330, height: 50, right: 360, bottom: top + 50, x: 30, y: top, toJSON: () => ({}) }) as DOMRect;
        l.place(box(400), box(400), 80);
        expect(l.el.style.getPropertyValue('--sbl-bottom')).toBe(`${window.innerHeight - 400 + 10}px`);
        l.destroy();
    });
    it('laid out: the visible part grown with the bar not moved (toolbars gone): the card is placed again', async () => {
        const vv = viewport(800);
        const spy = boxes(el => (el.classList.contains('sbar') || el.classList.contains('sbar-more') ? { left: 30, top: 600, width: 330, height: 50 } : null));
        const bar = statusBar();
        document.body.append(bar.el);
        bar.set(leftState(rowsOf(3)));
        bar.el.querySelector<HTMLButtonElement>('.sbar-more')!.click();
        await frames();
        expect(card()!.style.getPropertyValue('--sbl-bottom')).toBe('210px');
        vv.height = 760;
        vv.offsetTop = 20;
        await frames();
        expect(bar.open).toBe(true);
        expect(card()!.style.getPropertyValue('--sbl-bottom')).toBe('190px');
        bar.destroy();
        spy.mockRestore();
    });
    it('a gift handed out, or not paid for, has longer words: the address goes on a line of its own', () => {
        const list = rowsOf(3);
        const l = barList('sbl-g', list, () => {});
        const amt = (): string | undefined => l.el.querySelector<HTMLElement>('.sbl-list')!.dataset.amt;
        expect(amt()).toBe('no');
        l.set(list.map((r, i) => (i === 1 ? { ...r, given: true } : r)));
        expect(amt()).toBe('yes');
        l.set(list.map((r, i) => (i === 1 ? { ...r, st: 'unknown' as const, unpaid: true } : r)));
        expect(amt()).toBe('yes');
        l.set(list);
        expect(amt()).toBe('no');
        l.destroy();
    });
    it('rows given again unchanged after the language changed are drawn in the new language', () => {
        const list = rowsOf(2);
        const l = barList('sbl-l', list, () => {});
        document.body.append(l.el);
        const said = (): string => l.el.querySelector('.sbl-st')!.textContent ?? '';
        const label = (): string => l.el.querySelector('.sbl-cp')!.getAttribute('aria-label') ?? '';
        expect(said()).toBe(t('pkg.bar.list.there'));
        try {
            setLang('vi');
            const vi1 = t('pkg.bar.list.there');
            expect(vi1).not.toBe(tables_forTest().en['pkg.bar.list.there']);
            l.set(list.map(r => ({ ...r })));
            expect(said()).toBe(vi1);
            expect(label()).toBe(t('pkg.bar.list.copy', { i: 1 }));
        } finally {
            setLang('en');
        }
        l.destroy();
    });
    it('rows given again unchanged keep their nodes (a tap on them is not lost); a changed row is drawn again', () => {
        const list = rowsOf(3);
        const l = barList('sbl-k', list, () => {});
        document.body.append(l.el);
        const nodes = (): Node[] => [...l.el.querySelectorAll('.sbl-row')].flatMap(r => [r.querySelector('.sbl-glyph')!, r.querySelector('.sbl-cp svg')!, r.querySelector('.sbl-addr')!.firstChild!]);
        const before = nodes();
        l.set(list.map(r => ({ ...r })));
        expect(nodes()).toEqual(before);
        nodes().forEach((n, i) => expect(n).toBe(before[i]));
        l.set(list.map((r, i) => (i === 1 ? { ...r, st: 'taken' as const } : r)));
        const after = nodes();
        expect(after[0]).toBe(before[0]);
        expect(after[3]).not.toBe(before[3]);
        expect(after[6]).toBe(before[6]);
        l.destroy();
    });
});

describe('the page goes', () => {
    it('the card goes with the screen', async () => {
        const chain = createDemoChain();
        sharedLink(chain, [5_000n, 6_000n], true);
        app = boot(chain);
        await known(app, 2, 2);
        btn(app).click();
        expect(card()).not.toBeNull();
        app.stop();
        app = null;
        expect(card()).toBeNull();
    });
});
