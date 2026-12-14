/**
 * The receivers' board on a gift link's screens (phase 3): the Receivers tab of the Details card (R1), the
 * compact one on the explorer line after a take (R3), the panel, the nicknames, and the reads it makes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { encodeCashAddress } from 'ecashaddrjs';
import { createDemoChain, deriveKey, encodeLink, formatXec, lockedPlace, newSecret, plainPlace, riddleRoot } from '../core';
import type { DemoChain, PackageLink, PackageState } from '../core';
import { T_2027, plainGift } from '../core/testkit';
import { setLang, t } from '../i18n';
import type { Lang } from '../i18n';
import { boardEntry } from './boardEntry';
import type { BoardMemo, BoardSource } from './boardEntry';
import { ANIMALS, drawsOf, nameIn, namesOf, wordsFor } from './nicknames';
import type { Draw } from './nicknames';
import { openBoard } from './receiverBoard';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    app?.stop();
    app = null;
    document.querySelectorAll('.rb-sheet, .rb-scrim').forEach(x => x.remove());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function until(fn: () => boolean, ms = 10_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const wallet = (b: number): string => '76a914' + b.toString(16).padStart(2, '0').repeat(20) + '88ac';
const addressOf = (script: string): string => encodeCashAddress('ecash', 'p2pkh', script.slice(6, 46));
const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
/** The compact panel (R3). */
const sheet = (): HTMLElement | null => document.querySelector('.rb-sheet');
/** Where the board is shown: the compact panel, or the Details card's second tab. */
const shown = (): HTMLElement | null => sheet() ?? document.querySelector<HTMLElement>('.sbl-rb:not([hidden])');
const panelText = (): string => shown()?.textContent ?? '';
const rows = (): HTMLTableRowElement[] => [...document.querySelectorAll<HTMLTableRowElement>('.rb-scroll tbody tr[data-n]')];
const card = (): HTMLElement | null => document.querySelector('.sbl');
const tabs = (): HTMLButtonElement[] => [...(card()?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])];
/** The bar's Details button. */
const details = (a: Booted): HTMLButtonElement => main(a).querySelector('.sbar-more') as HTMLButtonElement;

/** A link of several gifts without a question, funded with `sats` (the keys its secret gives at 0, 1, 2 …). */
function shared(chain: DemoChain, sats: readonly bigint[], extra: Partial<PackageLink> = {}) {
    const secret = newSecret();
    const keys = Array.from({ length: 9 }, (_, i) => plainGift(secret, i));
    sats.forEach((s, i) => chain.fund(keys[i]!.address, s));
    const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, ...extra }, location.origin);
    return { secret, keys, frag: url.slice(url.indexOf('#')) };
}
async function openAt(frag: string, chain: DemoChain): Promise<Booted> {
    history.replaceState(null, '', '/' + frag);
    app = boot(chain);
    await until(() => main(app!).querySelector('.tap') !== null && details(app!) !== null);
    return app;
}
/** Open the Details card (on its list of gifts). */
async function openCard(a: Booted): Promise<void> {
    await until(() => details(a) !== null && details(a).isConnected);
    details(a).click();
    await until(() => card() !== null && tabs().length === 2);
}
/** Open the Details card and choose its Receivers tab. */
async function openPanel(a: Booted, wait = true): Promise<void> {
    if (card() === null) await openCard(a);
    tabs()[1]!.click();
    if (wait) await until(() => shown() !== null && rows().length > 0);
    await flush(10);
}
/** The compact panel over the page, opened from a button of its own. */
function openSheet(src: BoardSource, memo: BoardMemo = newMemo()): { opener: HTMLButtonElement; board: ReturnType<typeof openBoard> } {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    return { opener, board: openBoard({ src, memo, opener, mine: () => new Set(), changed: () => {}, closed: () => {} }) };
}
const newMemo = (): BoardMemo => ({ states: new Map(), takes: new Map(), found: new Map(), counted: new Map(), metas: new Map(), reading: new Map(), busy: 0, wakes: new Set(), funders: new Map(), funding: new Map() });
/** A board source of plain gifts of `secret`, as the page read them. */
async function sourceOf(chain: DemoChain, secret: Uint8Array, n: number, extra: Partial<PackageLink> = {}): Promise<BoardSource> {
    const keys = Array.from({ length: n }, (_, i) => plainGift(secret, i));
    const states = await Promise.all(keys.map(k => chain.read(k.address)));
    const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, ...extra };
    return { link, chain, gifts: keys.map(k => ({ place: plainPlace(k), key: k, named: true })), state: i => states[i] ?? null, partial: false };
}

describe('nicknames', () => {
    it('are fixed for a wallet on a link, and another on another link', async () => {
        const s1 = newSecret();
        const scripts = Array.from({ length: 24 }, (_, i) => wallet(0x10 + i));
        const a = (await drawsOf(s1, scripts))!;
        const b = (await drawsOf(s1, [...scripts].reverse()))!;
        for (const s of scripts) expect(b.get(s)).toEqual(a.get(s));
        const other = (await drawsOf(newSecret(), scripts))!;
        expect(scripts.filter(s => other.get(s)!.hash !== a.get(s)!.hash)).toHaveLength(scripts.length);
        // The names on another link are not the same list.
        expect(scripts.some(s => other.get(s)!.animal !== a.get(s)!.animal || other.get(s)!.adjective !== a.get(s)!.adjective)).toBe(true);
        const w = await wordsFor('en');
        const names = namesOf(scripts, a, w);
        for (const s of scripts) expect(names.get(s)!.emoji).toBe(ANIMALS[a.get(s)!.animal]);
    });

    it('two wallets that draw the same name are numbered by their hash, whichever order they come in', async () => {
        const w = await wordsFor('en');
        const draws = new Map<string, Draw>([
            [wallet(1), { animal: 0, adjective: 0, hash: 'bb' }],
            [wallet(2), { animal: 0, adjective: 0, hash: 'aa' }],
            [wallet(3), { animal: 0, adjective: 0, hash: 'cc' }],
            [wallet(4), { animal: 1, adjective: 2, hash: '00' }],
        ]);
        for (const order of [[1, 2, 3, 4], [4, 3, 2, 1], [3, 1, 4, 2]]) {
            const names = namesOf(order.map(wallet), draws, w);
            expect(names.get(wallet(2))).toEqual({ emoji: '🦊', name: 'Lazy Fox' });
            expect(names.get(wallet(1))).toEqual({ emoji: '🦊', name: 'Lazy Fox', n: 2 });
            expect(names.get(wallet(3))).toEqual({ emoji: '🦊', name: 'Lazy Fox', n: 3 });
            expect(names.get(wallet(4))).toEqual({ emoji: '🦉', name: 'Sunny Owl' });
        }
    });

    it('agree with the animal in gendered languages, and follow each language\'s word order', async () => {
        const fr = await wordsFor('fr');
        // Fox (m), owl (f): "paresseux", "paresseuse"; gentle rabbit: "Lapin tout doux".
        expect(nameIn(fr, 0, 0)).toBe('Renard paresseux');
        expect(nameIn(fr, 1, 0)).toBe('Chouette paresseuse');
        expect(nameIn(fr, 8, 5)).toBe('Lapin tout doux');
        expect(nameIn(fr, 34, 3)).toBe('Licorne courageuse');
        const ru = await wordsFor('ru');
        expect(nameIn(ru, 0, 0)).toBe('Ленивая лиса');
        expect(nameIn(ru, 10, 0)).toBe('Ленивый кот');
        expect(nameIn(ru, 2, 3)).toBe('Смелый пингвин');
        expect(nameIn(ru, 22, 6)).toBe('Сонная пчела');
        const de = await wordsFor('de');
        expect(nameIn(de, 0, 0)).toBe('Fauler Fuchs');
        expect(nameIn(de, 1, 0)).toBe('Faule Eule');
        expect(nameIn(de, 8, 5)).toBe('Sanftes Kaninchen');
        expect(nameIn(de, 2, 21)).toBe('Edler Pinguin');
        const es = await wordsFor('es');
        expect(nameIn(es, 5, 0)).toBe('Tortuga perezosa');
        const pt = await wordsFor('pt');
        expect(nameIn(pt, 0, 0)).toBe('Raposa preguiçosa');
        expect(nameIn(pt, 10, 0)).toBe('Gato preguiçoso');
        // Vietnamese puts the animal first; Japanese has no space.
        expect(nameIn(await wordsFor('vi'), 0, 0)).toBe('Cáo Lười');
        expect(nameIn(await wordsFor('vi'), 4, 6)).toBe('Koala Ngái Ngủ');
        expect(nameIn(await wordsFor('ja'), 0, 0)).toBe('のんびりキツネ');
        expect(nameIn(await wordsFor('en'), 0, 0)).toBe('Lazy Fox');
    });

    it('every language lists 50 animals and 40 adjectives, a gender for each animal where adjectives have forms', async () => {
        for (const lang of ['en', 'de', 'es', 'fr', 'id', 'ja', 'ko', 'pt', 'ru', 'th', 'vi', 'zh-Hans', 'zh-Hant'] as Lang[]) {
            const w = await wordsFor(lang);
            expect(w.animals, lang).toHaveLength(ANIMALS.length);
            expect(w.adjectives, lang).toHaveLength(40);
            const gendered = w.adjectives.some(a => a.includes('/'));
            for (const a of w.animals) expect(/:[mfn]$/.test(a), `${lang} ${a}`).toBe(gendered);
            for (const k of Object.values(w.ui)) expect(k.trim(), lang).not.toBe('');
            expect(new Set(w.animals.map(a => a.split(':')[0])).size, lang).toBe(ANIMALS.length);
            expect(new Set(w.adjectives).size, lang).toBe(40);
        }
    });

    it('without crypto.subtle: no keyed names, short neutral codes instead, and nothing throws', async () => {
        const secret = newSecret();
        vi.stubGlobal('crypto', {});
        expect(await drawsOf(secret, [wallet(1)])).toBeNull();
        const names = namesOf([wallet(1), wallet(2)], null, await wordsFor('en'));
        expect(names.get(wallet(1))).toEqual({ emoji: '', name: 'A' });
        expect(names.get(wallet(2))).toEqual({ emoji: '', name: 'B' });
    });
});

describe('R1: the Receivers tab of the Details card', () => {
    it('counts from what the bar read and reads nothing more, shown or not; the board ranks by amount with nicknames, never an address', async () => {
        const chain = createDemoChain();
        const l = shared(chain, [5_000n, 6_000n, 7_000n, 8_000n], { showAmount: true });
        chain.steal(l.keys[0]!.address, { to: [wallet(0xa1)] });
        chain.steal(l.keys[1]!.address, { to: [wallet(0xa1)] });
        chain.steal(l.keys[2]!.address, { to: [wallet(0xb2)] });
        const past = vi.spyOn(chain, 'past');
        const a = await openAt(l.frag, chain);
        // No row of its own under the bar: the board is in the Details card.
        expect(main(a).querySelector('.rb-open, .rb-ent')).toBeNull();
        await flush(10);
        const reads = vi.spyOn(chain, 'read');
        await openCard(a);
        // Real tabs, the list of gifts first and chosen; the second says the wallets known, from what the bar read.
        const [gifts, who] = tabs();
        expect(card()!.querySelector('[role="tablist"]')).not.toBeNull();
        expect(gifts!.getAttribute('aria-selected')).toBe('true');
        expect(who!.getAttribute('aria-selected')).toBe('false');
        expect(who!.textContent).toBe(`${t('rboard.entry')} 2`);
        expect(document.getElementById(who!.getAttribute('aria-controls')!)!.hidden).toBe(true);
        await openPanel(a);
        expect(who!.getAttribute('aria-selected')).toBe('true');
        const s = shown()!;
        expect(s.getAttribute('role')).toBe('tabpanel');
        expect(s.getAttribute('aria-labelledby')).toBe(who!.id);
        // Nor any state: the board draws from what the page read.
        expect(reads).not.toHaveBeenCalled();
        // Every taken gift said where it went: no history is read.
        expect(past).not.toHaveBeenCalled();
        expect(rows()).toHaveLength(2);
        // The wallet that took two is first, with both amounts; its count is a plain number.
        const first = rows()[0]!;
        expect(first.querySelector('.rb-n')!.textContent).toBe('2');
        expect(first.querySelector('.rb-x')!.textContent).toBe(formatXec(5_000n - 300n + 6_000n - 300n, 'en'));
        expect(first.querySelector('.rb-emo')!.textContent).toMatch(/\p{Extended_Pictographic}/u);
        expect(panelText()).toContain('3 of 4 taken');
        expect(panelText()).toContain('2 receivers');
        expect(panelText()).toContain('largest first');
        expect(panelText()).toContain(t('board.note'));
        expect(panelText()).toContain(t('board.waiting.one'));
        // Never an address, nor a link.
        expect(panelText()).not.toMatch(/ecash:|q[a-z0-9]{3}…|[qp][a-z0-9]{41}/);
        expect(s.querySelector('a')).toBeNull();
        expect(main(a).querySelector('a')).toBeNull();
        // Nobody's gift is known to be this browser's: no "You" row.
        expect(s.querySelector<HTMLElement>('.rb-pin')!.hidden).toBe(true);
        expect(s.querySelector('.rb-you')).toBeNull();
        expect(past).not.toHaveBeenCalled();
    });

    it('a link that hides its amounts: the order taken and the counts, and no amount anywhere', async () => {
        const chain = createDemoChain();
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const t0 = Math.floor(Date.now() / 1000) - 1000;
        // The bigger gift was taken later: the board keeps the order taken, not the amounts.
        chain.steal(l.keys[2]!.address, { to: [wallet(0xb2)], at: t0 + 100 });
        chain.steal(l.keys[0]!.address, { to: [wallet(0xa1)], at: t0 });
        const a = await openAt(l.frag, chain);
        await openPanel(a);
        const s = shown()!;
        expect(s.querySelector('.rb-x')).toBeNull();
        expect(s.querySelector('[data-amt="yes"]')).toBeNull();
        expect([...s.querySelectorAll('thead th')].map(x => x.textContent)).not.toContain('XEC');
        expect(panelText()).toContain('in the order taken');
        for (const sats of [5_000n - 300n, 7_000n - 300n, 5_000n, 6_000n, 7_000n]) expect(panelText()).not.toContain(formatXec(sats, 'en'));
        expect(panelText()).not.toContain('XEC');
        expect(tabs()[1]!.textContent).not.toMatch(/XEC|\d[.,]\d/);
        // First taken first: 0xa1's gift, then 0xb2's.
        const draws = (await drawsOf(l.secret, [wallet(0xa1), wallet(0xb2)]))!;
        const names = namesOf([wallet(0xa1), wallet(0xb2)], draws, await wordsFor('en'));
        const said = (w: string): string => `${names.get(w)!.name}${names.get(w)!.n === undefined ? '' : ` ${names.get(w)!.n}`}`;
        expect(rows().map(r => r.querySelector('.rb-nm')!.textContent)).toEqual([said(wallet(0xa1)), said(wallet(0xb2))]);
    });

    it('a "You" row is pinned when this browser knows where the reader\'s gift went (the kept take-home address), and only then', async () => {
        const chain = createDemoChain();
        const l = shared(chain, [5_000n, 6_000n, 7_000n], { showAmount: true });
        chain.steal(l.keys[0]!.address, { to: [wallet(0xa1)] });
        chain.steal(l.keys[1]!.address, { to: [wallet(0xb2)] });
        localStorage.setItem('gift.dest', addressOf(wallet(0xb2)));
        const a = await openAt(l.frag, chain);
        await openPanel(a);
        const pin = shown()!.querySelector('.rb-pin') as HTMLElement;
        expect(pin.hidden).toBe(false);
        expect(pin.querySelector('.rb-you')!.textContent).toBe('You');
        expect(pin.querySelector('.rb-x')!.textContent).toBe(formatXec(6_000n - 300n, 'en'));
        expect(rows().filter(r => r.dataset.you === 'yes')).toHaveLength(1);
    });

    it('the tabs: arrow keys move and choose; reads only while Receivers is shown; the card opens again on Gifts', async () => {
        const chain = createDemoChain();
        const l = shared(chain, Array.from({ length: 6 }, () => 5_000n), { showAmount: true });
        l.keys.slice(0, 4).forEach((k, i) => chain.steal(k.address, { to: [wallet(0x50 + i), wallet(0x70 + i)] }));
        const asked: string[] = [];
        const real = chain.past!.bind(chain);
        // Every read waits until it is let go by hand: no clock decides how many are under way when the tab is left.
        let letGo = (): void => {};
        const held = new Promise<void>(r => (letGo = r));
        let done = 0;
        vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (addr: string) => {
            asked.push(addr);
            await held;
            const out = await real(addr);
            done++;
            return out;
        });
        const a = await openAt(l.frag, chain);
        await openCard(a);
        const [gifts, who] = tabs();
        // Not known without their histories: no figure on the tab, and nothing read.
        expect(who!.textContent).toBe(t('rboard.entry'));
        gifts!.focus();
        gifts!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        expect(document.activeElement).toBe(who);
        expect(who!.getAttribute('aria-selected')).toBe('true');
        await until(() => asked.length >= 3);
        await flush(5);
        // Back to the list while the first three are read: they finish, and no other begins.
        who!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
        expect(document.activeElement).toBe(gifts);
        expect(gifts!.getAttribute('aria-selected')).toBe('true');
        expect(asked).toHaveLength(3);
        letGo();
        await until(() => done >= 3);
        await flush(10);
        expect(asked).toHaveLength(3);
        // Shown again: the fourth; then the card closed (Esc): it opens again on Gifts.
        who!.click();
        await until(() => asked.length === 4);
        await until(() => rows().length > 0 && !panelText().includes('Reading'));
        expect(who!.textContent).toBe(`${t('rboard.entry')} 4`);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await flush();
        expect(card()).toBeNull();
        await openCard(a);
        expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true');
        expect(shown()).toBeNull();
        expect(asked).toHaveLength(4);
    });

    it('the card keeps its sizes: below the bar it is no taller than before, and the board scrolls inside it', async () => {
        const chain = createDemoChain();
        const l = shared(chain, Array.from({ length: 9 }, () => 5_000n), { showAmount: true });
        l.keys.slice(0, 7).forEach((k, i) => chain.steal(k.address, { to: [wallet(0x50 + i)] }));
        const a = await openAt(l.frag, chain);
        await openPanel(a);
        const panel = shown()!;
        // The board's panel is the card's scroller (as the list is); the board's own list is no scroller here.
        expect(panel.classList.contains('sbl-body')).toBe(true);
        expect(panel.querySelector('.rb-scroll')!.hasAttribute('tabindex')).toBe(false);
        expect(panel.tabIndex).toBe(0);
        expect(sheet()).toBeNull();
        expect(document.documentElement.classList.contains('rb-lock')).toBe(false);
    });
});

describe('R3: the compact panel', () => {
    it('closes from the close button, Esc, the backdrop and a drag down; the focus is kept inside, then goes back to the button', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        [0, 1].forEach(i => chain.fund(plainGift(secret, i).address, 5_000n));
        chain.steal(plainGift(secret, 0).address, { to: [wallet(0xa1)] });
        const src = await sourceOf(chain, secret, 2, { showAmount: true });
        let opener: HTMLButtonElement | null = null;
        const openPanel = async (): Promise<void> => {
            opener?.remove();
            opener = openSheet(src).opener;
            await until(() => sheet() !== null && rows().length > 0);
            await flush(10);
        };
        const closedBy = async (how: () => void): Promise<void> => {
            await openPanel();
            expect(sheet()!.contains(document.activeElement)).toBe(true);
            how();
            await flush();
            expect(sheet()).toBeNull();
            expect(document.querySelector('.rb-scrim')).toBeNull();
            expect(document.activeElement).toBe(opener);
        };
        await closedBy(() => (sheet()!.querySelector('.rb-close') as HTMLButtonElement).click());
        expect(document.documentElement.classList.contains('rb-lock')).toBe(false);
        await closedBy(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        await closedBy(() => (document.querySelector('.rb-scrim') as HTMLElement).click());
        await closedBy(() => {
            const grab = sheet()!.querySelector('.rb-grab') as HTMLElement;
            const at = (type: string, y: number) => grab.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 7, clientY: y }));
            at('pointerdown', 400);
            at('pointermove', 450);
            at('pointermove', 520);
            at('pointerup', 520);
        });
        // A short drag springs back.
        await openPanel();
        const grab = sheet()!.querySelector('.rb-grab') as HTMLElement;
        const at = (type: string, y: number) => grab.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 8, clientY: y }));
        at('pointerdown', 400);
        await new Promise(r => setTimeout(r, 120));
        at('pointermove', 410);
        at('pointerup', 410);
        expect(sheet()).not.toBeNull();
        // The page behind is held still while the panel is open.
        expect(document.documentElement.classList.contains('rb-lock')).toBe(true);
        // The list scrolls by keyboard too: it takes the focus, inside the trap.
        const list = sheet()!.querySelector('.rb-scroll') as HTMLElement;
        expect(list.tabIndex).toBe(0);
        expect(list.getAttribute('aria-label')).toBe(t('board.label'));
        // Tab from the last control goes round to the first; shift-Tab from the first to the last.
        const buttons = [...sheet()!.querySelectorAll<HTMLElement>('button, [tabindex="0"]')].filter(b => !b.closest('[hidden]'));
        expect(buttons).toContain(list);
        buttons.at(-1)!.focus();
        const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        document.dispatchEvent(tab);
        expect(tab.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(buttons[0]);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
        expect(document.activeElement).toBe(buttons.at(-1));
        // Focus that wanders out is brought back.
        opener!.focus();
        expect(sheet()!.contains(document.activeElement)).toBe(true);
    });
});

describe('reads: only while the board is shown, three at a time, and none after', () => {
    it('hand sweeps (no `takenBy`): nothing before opening; then their histories, three at a time; closed, nothing more begins', async () => {
        const chain = createDemoChain();
        const l = shared(chain, Array.from({ length: 9 }, (_, i) => 5_000n + BigInt(i) * 100n), { showAmount: true });
        l.keys.slice(0, 8).forEach((k, i) => chain.steal(k.address, { to: [wallet(0x50 + i), wallet(0x70 + i)] }));
        const real = chain.past!.bind(chain);
        let now = 0;
        let most = 0;
        const asked: string[] = [];
        // Every read waits until it is let go by hand: no clock decides how many are under way when the card closes.
        let letGo = (): void => {};
        const held = new Promise<void>(r => (letGo = r));
        let done = 0;
        const past = vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (addr: string) => {
            asked.push(addr);
            now++;
            most = Math.max(most, now);
            await held;
            now--;
            const out = await real(addr);
            done++;
            return out;
        });
        const a = await openAt(l.frag, chain);
        await openCard(a);
        const who = tabs()[1]!;
        // Taken, but where to is not known without their histories: no figure, and nothing read.
        expect(who.textContent).toBe(t('rboard.entry'));
        await flush(10);
        expect(past).not.toHaveBeenCalled();
        await openPanel(a, false);
        await until(() => asked.length >= 3);
        await flush(5);
        // The card closed while the first three are read: they finish, and no other begins.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect(asked).toHaveLength(3);
        letGo();
        await until(() => done >= 3);
        await flush(10);
        expect(card()).toBeNull();
        expect(asked).toHaveLength(3);
        expect(most).toBeLessThanOrEqual(3);
        // What they found is kept, but five are still not known: still no figure, never "3+".
        await openCard(a);
        expect(tabs()[1]!.textContent).toBe(t('rboard.entry'));
        // Shown again: the rest, three at a time, and the first three are not read again.
        await openPanel(a, false);
        await until(() => done >= 8, 5_000);
        await flush(10);
        expect(asked).toHaveLength(8);
        expect(new Set(asked).size).toBe(8);
        expect(most).toBeLessThanOrEqual(3);
        await until(() => rows().length > 0 && !panelText().includes('Reading'));
        // Each hand sweep paid two wallets: unsure, set apart under its label, never ranked.
        expect(panelText()).toContain(t('board.aside.unsure'));
        expect(shown()!.querySelectorAll('tbody.rb-aside tr[data-n]')).toHaveLength(16);
        expect(tabs()[1]!.textContent).toBe(`${t('rboard.entry')} 8`);
    });

    it('a timed gift: the lock place and the plain address of its key, both read and merged', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = [0, 1].map(i => plainGift(secret, i));
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, opensAt: T_2027, showAmount: true };
        const lock = keys.map(k => lockedPlace(k, T_2027));
        const plain = keys.map(k => plainPlace(k));
        lock.forEach(p => chain.fund(p.address, 9_000n));
        // Gift 0 went to a wallet from its lock place; gift 1's money sat at its plain address too (the safety net).
        chain.steal(lock[0]!.address, { to: [wallet(0xa1)] });
        chain.steal(lock[1]!.address, { to: [plain[1]!.script] });
        chain.fund(plain[1]!.address, 3_000n);
        chain.steal(plain[1]!.address, { to: [wallet(0xb2)] });
        const asked: string[] = [];
        const real = chain.past!.bind(chain);
        vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (addr: string) => {
            asked.push(addr);
            return real(addr);
        });
        const states = await Promise.all(lock.map(p => chain.read(p.address)));
        const src: BoardSource = { link, chain, gifts: lock.map((place, i) => ({ place, key: keys[i]!, named: true })), state: i => states[i] ?? null, partial: false };
        const memo: BoardMemo = { states: new Map(), takes: new Map(), found: new Map(), counted: new Map(), metas: new Map(), reading: new Map(), busy: 0, wakes: new Set(), funders: new Map(), funding: new Map() };
        const opener = document.body.appendChild(document.createElement('button'));
        openBoard({ src, memo, opener, mine: () => new Set(), changed: () => {}, closed: () => {} });
        await until(() => rows().length >= 2);
        await flush(10);
        expect(new Set(asked)).toEqual(new Set([...lock, ...plain].map(p => p.address)));
        // The move from the lock place to its own plain address is no receiver: two wallets, 0xa1 and 0xb2.
        const scripts = [...memo.counted.values()];
        expect(new Set(scripts)).toEqual(new Set([wallet(0xa1), wallet(0xb2)]));
        expect(panelText()).not.toContain(t('board.aside.unsure'));
    });
});

describe('a riddle link that names no spots', () => {
    it('says in one line that the board covers the gifts behind the answer only', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = [0, 1].map(i => plainGift(secret, i));
        keys.forEach(k => chain.fund(k.address, 5_000n));
        chain.steal(keys[0]!.address, { to: [wallet(0xa1)] });
        const states = await Promise.all(keys.map(k => chain.read(k.address)));
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, riddle: 'What says meow?' };
        const make = (partial: boolean): BoardSource => ({ link, chain, gifts: keys.map(k => ({ place: plainPlace(k), key: k, named: false })), state: i => states[i] ?? null, partial });
        const memo = (): BoardMemo => ({ states: new Map(), takes: new Map(), found: new Map(), counted: new Map(), metas: new Map(), reading: new Map(), busy: 0, wakes: new Set(), funders: new Map(), funding: new Map() });
        const opener = document.body.appendChild(document.createElement('button'));
        const b = openBoard({ src: make(true), memo: memo(), opener, mine: () => new Set(), changed: () => {}, closed: () => {} });
        await until(() => rows().length > 0);
        const line = sheet()!.querySelector('.rb-riddle') as HTMLElement;
        expect(line.hidden).toBe(false);
        expect(line.textContent).toBe((await wordsFor('en')).ui.riddle);
        b.close();
        openBoard({ src: make(false), memo: memo(), opener, mine: () => new Set(), changed: () => {}, closed: () => {} });
        await until(() => rows().length > 0);
        expect((sheet()!.querySelector('.rb-riddle') as HTMLElement).hidden).toBe(true);
    });
});

describe('R3: after the take, on the explorer line', () => {
    it('one compact control beside the explorer button, no line of its own; the panel marks the gift just taken "You"', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n], { showAmount: true });
        chain.steal(l.keys[1]!.address, { to: [wallet(0xa1)] });
        const a = await openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await flush();
        (main(a).querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        const to = plainGift(newSecret()).address;
        type(main(a).querySelector('#th-addr') as HTMLInputElement, to);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main(a).querySelector('.done-out') !== null);
        const out = main(a).querySelector('.done-out') as HTMLElement;
        // The explorer button and the board's, on one line, in place of the explorer button alone.
        expect([...out.children].map(c => c.className)).toEqual([expect.stringContaining('btn-out'), 'done-out-div', 'rb-ent']);
        const done = main(a).querySelector('.done') as HTMLElement;
        expect(done.querySelectorAll('.btn-out')).toHaveLength(1);
        expect(out.querySelector('.rb-cnt')!.textContent).toBe('2');
        (out.querySelector('.rb-ent') as HTMLButtonElement).click();
        await until(() => sheet() !== null && rows().length === 2);
        await flush(10);
        const pin = sheet()!.querySelector('.rb-pin') as HTMLElement;
        expect(pin.hidden).toBe(false);
        expect(pin.querySelector('.rb-you')).not.toBeNull();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await flush();
        expect(document.activeElement).toBe(out.querySelector('.rb-ent'));
    });
});

describe('the entry alone', () => {
    it('the compact one is there once a gift is known taken; a figure only when every taken gift\'s wallet is known', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = [0, 1, 2].map(i => plainGift(secret, i));
        keys.forEach(k => chain.fund(k.address, 5_000n));
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true };
        let states: (PackageState | null)[] = await Promise.all(keys.map(k => chain.read(k.address)));
        const e = boardEntry({ link, chain, gifts: keys.map(k => ({ place: plainPlace(k), key: k, named: false })), state: i => states[i] ?? null, partial: false });
        expect(e.tab.label()).toBe(t('rboard.entry'));
        expect(e.compact()).toBeNull();
        chain.steal(keys[0]!.address, { to: [wallet(0xa1)] });
        chain.steal(keys[1]!.address, { to: [wallet(0xa1), wallet(0xb2)] });
        states = await Promise.all(keys.map(k => chain.read(k.address)));
        e.update();
        // One wallet known, one gift's not (a hand sweep): no figure, never "1+".
        expect(e.tab.label()).toBe(t('rboard.entry'));
        expect(e.compact()!.textContent).toBe(t('rboard.entry'));
        chain.steal(keys[2]!.address, { to: [wallet(0xc3)] });
        // As if the second had been read where its one take went (a single take says so).
        const known: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true, takenBy: { script: wallet(0xb2), sats: 4_000n } };
        states = [states[0]!, known, await chain.read(keys[2]!.address)];
        e.update();
        expect(e.tab.label()).toBe(`${t('rboard.entry')} 3`);
        expect(e.compact()!.textContent).toBe(`${t('rboard.entry')}3`);
        setLang('vi');
        expect(t('rboard.entry')).toBe('Người nhận');
    });
});

describe('the board goes with its screen', () => {
    const home = async (): Promise<void> => {
        history.replaceState(null, '', '/');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await flush(5);
    };

    it('a shared link: leaving the screen closes the card with its board, and nothing more is read', async () => {
        const chain = createDemoChain();
        const l = shared(chain, [5_000n, 6_000n, 7_000n, 8_000n, 9_000n], { showAmount: true });
        l.keys.slice(0, 4).forEach((k, i) => chain.steal(k.address, { to: [wallet(0x50 + i), wallet(0x70 + i)] }));
        const real = chain.past!.bind(chain);
        // Every read waits until it is let go by hand: no clock decides how many are under way when the screen is left.
        let letGo = (): void => {};
        const held = new Promise<void>(r => (letGo = r));
        const past = vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (addr: string) => {
            await held;
            return real(addr);
        });
        const a = await openAt(l.frag, chain);
        await openPanel(a, false);
        await until(() => past.mock.calls.length >= 3);
        await flush(5);
        await home();
        const n = past.mock.calls.length;
        letGo();
        await new Promise(r => setTimeout(r, 150));
        // The first three were under way; the fourth never began.
        expect(n).toBe(3);
        expect(past.mock.calls.length).toBe(n);
        expect(card()).toBeNull();
        expect(document.querySelector('.rb-scrim')).toBeNull();
        expect(document.documentElement.classList.contains('rb-lock')).toBe(false);
    });

    it('a riddle\'s answer (no shared page around it): leaving the screen after a take closes the board opened from it', { timeout: 60_000 }, async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const secret = newSecret();
        const root = await riddleRoot(secret, 'red kite');
        const keys = [0, 1].map(i => plainPlace(deriveKey(root, i)));
        keys.forEach(p => chain.fund(p.address, 5_000n));
        chain.steal(keys[0]!.address, { to: [wallet(0xa1)] });
        const url = encodeLink({ version: 1, secret, wrapper: 'signal', riddle: 'Your word?', many: true, spots: keys.map(p => p.hash) }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(chain);
        const a = app;
        await until(() => a.root.querySelector('#rd-answer') !== null);
        type(a.root.querySelector('#rd-answer') as HTMLInputElement, 'red kite');
        (a.root.querySelector('.riddle-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => main(a).querySelector('.tap') !== null, 30_000);
        await flush();
        (main(a).querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        type(main(a).querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main(a).querySelector('.done-out .rb-ent') !== null);
        (main(a).querySelector('.done-out .rb-ent') as HTMLButtonElement).click();
        await until(() => sheet() !== null);
        await home();
        expect(sheet()).toBeNull();
        expect(document.documentElement.classList.contains('rb-lock')).toBe(false);
    });
});

describe('reads across openings', () => {
    const memo = (): BoardMemo => ({ states: new Map(), takes: new Map(), found: new Map(), counted: new Map(), metas: new Map(), reading: new Map(), busy: 0, wakes: new Set(), funders: new Map(), funding: new Map() });

    it('a gift the board itself found not taken is read again on the next opening; one found taken is not', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = [0, 1, 2].map(i => plainGift(secret, i));
        keys.forEach(k => chain.fund(k.address, 5_000n));
        chain.steal(keys[0]!.address, { to: [wallet(0xa1)] });
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, showAmount: true };
        // The page read none of them: the board reads them itself.
        const src: BoardSource = { link, chain, gifts: keys.map(k => ({ place: plainPlace(k), key: k, named: true })), state: () => null, partial: false };
        const m = memo();
        const read = vi.spyOn(chain, 'read');
        const opener = document.body.appendChild(document.createElement('button'));
        const one = openBoard({ src, memo: m, opener, mine: () => new Set(), changed: () => {}, closed: () => {} });
        await until(() => m.states.size === 3);
        expect(read).toHaveBeenCalledTimes(3);
        one.close(false);
        chain.steal(keys[1]!.address, { to: [wallet(0xb2)] });
        read.mockClear();
        openBoard({ src, memo: m, opener, mine: () => new Set(), changed: () => {}, closed: () => {} });
        await until(() => m.states.get(keys[1]!.address)?.kind === 'taken');
        await flush(5);
        // Gifts 1 and 2 (found funded) read again; gift 0 (taken) not.
        expect(new Set(read.mock.calls.map(c => c[0]))).toEqual(new Set([keys[1]!.address, keys[2]!.address]));
        await until(() => rows().length === 2);
    });

    it('closed and opened again at once: the reads under way are shared, never asked twice, never more than three at once', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = Array.from({ length: 9 }, (_, i) => plainGift(secret, i));
        keys.forEach(k => chain.fund(k.address, 5_000n));
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, count: 9 };
        const src: BoardSource = { link, chain, gifts: keys.map(k => ({ place: plainPlace(k), key: k, named: true })), state: () => null, partial: false };
        const m = memo();
        const real = chain.read.bind(chain);
        let now = 0;
        let most = 0;
        const asked: string[] = [];
        // Every read waits until it is let go by hand: the first three are surely under way when the board is opened again.
        let letGo = (): void => {};
        const held = new Promise<void>(r => (letGo = r));
        vi.spyOn(chain, 'read').mockImplementation(async (addr: string) => {
            asked.push(addr);
            now++;
            most = Math.max(most, now);
            await held;
            now--;
            return real(addr);
        });
        const opener = document.body.appendChild(document.createElement('button'));
        const first = openBoard({ src, memo: m, opener, mine: () => new Set(), changed: () => {}, closed: () => {} });
        await until(() => now === 3);
        await flush();
        expect(now).toBe(3);
        first.close(false);
        openBoard({ src, memo: m, opener, mine: () => new Set(), changed: () => {}, closed: () => {} });
        await flush();
        expect(asked).toHaveLength(3);
        letGo();
        await until(() => m.states.size === 9);
        expect(most).toBeLessThanOrEqual(3);
        expect(asked).toHaveLength(9);
        expect(new Set(asked).size).toBe(9);
    });
});

describe('the board cannot be fetched', () => {
    it('the button and the tab say so quietly, and the next press tries again', async () => {
        vi.resetModules();
        vi.doMock('./receiverBoard', () => {
            throw new Error('offline');
        });
        const { boardEntry: fresh } = await import('./boardEntry');
        const i18n = await import('../i18n');
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = [0, 1].map(i => plainGift(secret, i));
        keys.forEach(k => chain.fund(k.address, 5_000n));
        chain.steal(keys[0]!.address, { to: [wallet(0xa1)] });
        const states = await Promise.all(keys.map(k => chain.read(k.address)));
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true };
        const e = fresh({ link, chain, gifts: keys.map(k => ({ place: plainPlace(k), key: k, named: false })), state: i => states[i] ?? null, partial: false });
        const btn = e.compact()!;
        document.body.append(btn);
        btn.click();
        await until(() => btn.hasAttribute('data-err'));
        // A mark where the count was, the words for a screen reader.
        expect(btn.querySelector('.rb-cnt')!.textContent).toBe('!');
        expect(btn.textContent).toContain(i18n.t('pkg.neterr'));
        expect(sheet()).toBeNull();
        // Pressed again: the words go, and it is tried again.
        btn.click();
        expect(btn.hasAttribute('data-err')).toBe(false);
        expect(btn.querySelector('.rb-cnt')!.textContent).toBe('1');
        await until(() => btn.hasAttribute('data-err'));
        // The card's tab: said in its panel, with a way to try again.
        const panel = document.body.appendChild(document.createElement('div'));
        e.tab.show(panel);
        await until(() => panel.textContent!.includes(i18n.t('pkg.neterr')));
        expect(panel.querySelector('button')!.textContent).toBe(i18n.t('board.again'));
        vi.doUnmock('./receiverBoard');
        btn.remove();
        panel.remove();
    });
});

describe('a take back to the wallet that paid', () => {
    it('is set apart once its funding is read: one read a funding, only once the board is shown', async () => {
        const chain = createDemoChain();
        // The test chain's fundings are paid from wallet 0x00 (its stand-in giver).
        const l = shared(chain, [5_000n, 6_000n, 7_000n], { showAmount: true });
        chain.steal(l.keys[0]!.address, { to: [wallet(0x00)] });
        chain.steal(l.keys[1]!.address, { to: [wallet(0xa1)] });
        const detail = vi.spyOn(chain as Required<DemoChain>, 'detail');
        const a = await openAt(l.frag, chain);
        await openCard(a);
        await flush(10);
        // Before: both counted from their states, nothing read.
        expect(tabs()[1]!.textContent).toBe(`${t('rboard.entry')} 2`);
        expect(detail).not.toHaveBeenCalled();
        await openPanel(a, false);
        await until(() => shown()!.querySelector('tbody.rb-aside') !== null);
        // One read for each funding (two gifts, two fundings here), and the payer's take aside under its label.
        const asked = detail.mock.calls.map(c => c[0]);
        expect(new Set(asked).size).toBe(asked.length);
        expect(asked).toHaveLength(2);
        expect(panelText()).toContain(t('board.aside.payer'));
        expect(rows().filter(r => r.closest('tbody.rb-aside') === null)).toHaveLength(1);
        expect(tabs()[1]!.textContent).toBe(`${t('rboard.entry')} 1`);
    });
});

describe('two boards on one memo', () => {
    it('a board stopped while another reads never stalls the other: every pump is woken', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = Array.from({ length: 9 }, (_, i) => plainGift(secret, i));
        keys.forEach(k => chain.fund(k.address, 5_000n));
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, count: 9 };
        const real = chain.read.bind(chain);
        vi.spyOn(chain, 'read').mockImplementation(async (addr: string) => {
            await new Promise(r => setTimeout(r, 20));
            return real(addr);
        });
        const memo = newMemo();
        const of = (from: number, to: number): BoardSource => ({ link, chain, gifts: keys.slice(from, to).map(k => ({ place: plainPlace(k), key: k, named: true })), state: () => null, partial: false });
        const { boardBody } = await import('./receiverBoard');
        const first = boardBody({ src: of(0, 6), memo, mine: () => new Set(), changed: () => {} });
        const second = boardBody({ src: of(6, 9), memo, mine: () => new Set(), changed: () => {} });
        second.stop();
        await until(() => [0, 1, 2, 3, 4, 5].every(i => memo.states.has(keys[i]!.address)), 3_000);
        expect(memo.wakes.size).toBe(1);
        first.stop();
        expect(memo.wakes.size).toBe(0);
    });
});

describe('the card\'s second tab', () => {
    it('stops listening for its label when the card goes or the tab is taken away; the tabs are named', async () => {
        const { barList } = await import('./barList');
        const off = vi.fn();
        const tab = { label: () => 'Receivers', listen: vi.fn(() => off), show: vi.fn(), hide: vi.fn() };
        const one = barList('sbl-t1', [{ address: plainGift(newSecret()).address, st: 'there', sats: null }], () => {});
        one.setTab(tab);
        expect(tab.listen).toHaveBeenCalledTimes(1);
        expect(one.el.querySelector('[role="tablist"]')!.getAttribute('aria-label')).toBe(t('pkg.bar.list.open'));
        one.setTab(null);
        expect(off).toHaveBeenCalledTimes(1);
        one.setTab(tab);
        one.destroy();
        expect(off).toHaveBeenCalledTimes(2);
    });
});

describe('the page\'s own reads: the board never reads a state twice', () => {
    it('the tab opened while the bar still reads 45 gifts: no state read of its own; it fills in as the bar answers', { timeout: 30_000 }, async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = Array.from({ length: 45 }, (_, i) => plainGift(secret, i));
        keys.forEach((k, i) => chain.fund(k.address, 2_000n + BigInt(i) * 100n));
        // Ten taken, each to a wallet its state names.
        keys.slice(20, 30).forEach((k, i) => chain.steal(k.address, { to: [wallet(0x30 + i)] }));
        const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, count: 45, showAmount: true }, location.origin);
        const real = chain.read.bind(chain);
        const asked = new Map<string, number>();
        let free = 6;
        let release: () => void = () => {};
        const gate = new Promise<void>(r => (release = r));
        chain.read = async (address: string) => {
            const n = asked.get(address) ?? 0;
            asked.set(address, n + 1);
            // The page's first reads answer; the rest wait. A place read again (the gift's own screen) answers at once.
            if (n === 0 && free-- <= 0) await gate;
            return real(address);
        };
        const past = vi.spyOn(chain as Required<DemoChain>, 'past');
        const a = await openAt(url.slice(url.indexOf('#')), chain);
        await openPanel(a, false);
        await until(() => shown()?.querySelector('.rb-body') !== null);
        await flush(20);
        // The bar is still reading: those gifts are "reading" on the board, never read by it.
        const foot = shown()!.querySelector('.rb-foot')!;
        expect((foot.children[0] as HTMLElement).hidden).toBe(false);
        expect(asked.size).toBeLessThan(45);
        // Read twice: at most the gift on screen (its own screen reads its place again), never one the board asked for.
        const twice = (): number => [...asked.values()].filter(n => n > 1).length;
        expect(twice()).toBeLessThanOrEqual(1);
        release();
        await until(() => main(a).querySelector('.sbar-words')?.textContent === t('pkg.many.left.short', { k: 35, n: 45 }));
        await until(() => rows().length === 10 && (foot.children[0] as HTMLElement).hidden);
        expect(asked.size).toBe(45);
        expect(twice()).toBeLessThanOrEqual(1);
        expect([...asked.values()].reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(46);
        expect(panelText()).toContain('10 of 45 taken');
        // Every take says where it went: no history read.
        expect(past).not.toHaveBeenCalled();
    });

    it('gifts the page reads wait for it (reading, then "not read yet" when its read fails, and "Read again" asks the page); named spots it never reads are read by the board', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = [0, 1, 2, 3].map(i => plainGift(secret, i));
        keys.forEach(k => chain.fund(k.address, 5_000n));
        chain.steal(keys[3]!.address, { to: [wallet(0xd4)] });
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true };
        const states: (PackageState | null)[] = [null, null, null, null];
        let busy = true;
        let rereads = 0;
        // Gifts 0 and 1 are the answer's (the page reads them); 2 and 3 are spots outside it.
        const src: BoardSource = {
            link,
            chain,
            gifts: keys.map(k => ({ place: plainPlace(k), key: k, named: true })),
            state: i => states[i] ?? null,
            partial: false,
            pageReads: i => i < 2,
            pageBusy: () => busy,
            reread: () => void rereads++,
        };
        const reads = vi.spyOn(chain, 'read');
        const { board } = openSheet(src);
        await until(() => reads.mock.calls.length === 2);
        await flush(10);
        expect(reads.mock.calls.map(c => c[0]).sort()).toEqual([keys[2]!.address, keys[3]!.address].sort());
        await until(() => rows().length === 1);
        const foot = sheet()!.querySelector('.rb-foot')!;
        const [reading, , unread] = [...foot.children] as HTMLElement[];
        expect(reading!.hidden).toBe(false);
        expect(unread!.hidden).toBe(true);
        // The page's read of gift 0 answers; that of gift 1 fails.
        states[0] = await chain.read(keys[0]!.address);
        busy = false;
        reads.mockClear();
        board.refresh();
        await until(() => !unread!.hidden);
        expect(reading!.hidden).toBe(true);
        expect(unread!.textContent).toContain(t('board.unread', { n: 1 }));
        // "Read again": the page is asked, and the board reads nothing of its own.
        unread!.querySelector<HTMLButtonElement>('.rb-again')!.click();
        await flush(10);
        expect(rereads).toBe(1);
        expect(reads).not.toHaveBeenCalled();
        board.close();
    });

    it('a link whose gifts are all gone: the Details button stays, opens on Receivers, the Gifts tab a press away; nothing read before the press', async () => {
        const chain = createDemoChain();
        const l = shared(chain, [5_000n, 6_000n, 7_000n], { showAmount: true });
        l.keys.slice(0, 3).forEach((k, i) => chain.steal(k.address, { to: [wallet(0xe0 + i)] }));
        const past = vi.spyOn(chain as Required<DemoChain>, 'past');
        const detail = vi.spyOn(chain as Required<DemoChain>, 'detail');
        const reads = vi.spyOn(chain, 'read');
        history.replaceState(null, '', '/' + l.frag);
        app = boot(chain);
        const a = app;
        await until(() => main(a).querySelector('.sbar-words')?.textContent === t('pkg.many.none.short') && details(a) !== null);
        expect(main(a).textContent).toContain(t('pkg.many.none'));
        await flush(20);
        const before = reads.mock.calls.length;
        expect(past).not.toHaveBeenCalled();
        expect(detail).not.toHaveBeenCalled();
        await flush(20);
        expect(reads.mock.calls.length).toBe(before);
        details(a).click();
        await until(() => card() !== null && tabs().length === 2);
        const [gifts, who] = tabs();
        expect(who!.getAttribute('aria-selected')).toBe('true');
        await until(() => rows().length === 3);
        expect(panelText()).toContain('3 of 3 taken');
        // On open: no state, no history; only the funding of the takes (once each).
        expect(reads.mock.calls.length).toBe(before);
        expect(past).not.toHaveBeenCalled();
        expect(new Set(detail.mock.calls.map(c => c[0])).size).toBe(detail.mock.calls.length);
        gifts!.click();
        expect(gifts!.getAttribute('aria-selected')).toBe('true');
        expect(document.querySelectorAll('.sbl-row')).toHaveLength(3);
    });
});
