/**
 * Two small things around a gift's screen:
 * - while the gift's screens are fetched, the waiting state stands in the middle of the screen with the bow, the
 *   words "Opening the gift…" and a thin bar; a failed fetch keeps its retry button there;
 * - an opened gift's XEC amount has one line under it saying what XEC is, its word eCash the screen's one link, to
 *   a fixed address. Not under a token gift's small XEC, which is only its fee.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoChain, deriveKey, encodeLink, lockedPlace, newSecret, plainPlace, riddleRoot, setTimedGiftsForTests } from '../core';
import type { CoinToken, DemoChain, PackageLink } from '../core';
import type { PlainGift as PackageKey } from '../core/testkit';
import { T_2027, plainGift } from '../core/testkit';
import { ALL_LANGS, setLang, t, tables_forTest } from '../i18n';
import { startApp } from './app';
import { ECASH_URL } from './ecash';
import * as ALL from './screens/all';
import { boot, buttonByText, flush, linksIn, resetPage, type, XEC_LINK, type Booted } from './testkit';
import { LAG_SECONDS, setClockSource } from './timed';

let app: Booted | null = null;
let stop: (() => void) | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    app?.stop();
    app = null;
    stop?.();
    stop = null;
    vi.restoreAllMocks();
});

const main = (root: ParentNode) => root.querySelector('main') as HTMLElement;
const GIVER = '76a914' + '11'.repeat(20) + '88ac';
const ID = 'a1'.repeat(32);
const info = (tokenId: string, atoms: bigint): CoinToken => ({ tokenId, kind: 'alp', atoms, baton: false });

function at(wish?: string): { key: PackageKey } {
    const secret = newSecret();
    const key = plainGift(secret);
    const url = encodeLink({ version: 1, secret, wrapper: 'lixi', wish }, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    return { key };
}
function open(fill: (chain: DemoChain, key: PackageKey) => void, wish?: string): void {
    const { key } = at(wish);
    const chain = createDemoChain({ delayMs: 5 });
    fill(chain, key);
    app = boot(chain);
}
const xec = (c: DemoChain, k: PackageKey, sats = 8_888n) => c.fund(k.address, sats, { tx: { inputs: [GIVER], outputs: [] }, height: 1 });
const token = (c: DemoChain, k: PackageKey) => {
    c.describe(ID, { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
    c.fund(k.address, 546n, { tokenInfo: info(ID, 12_550n), tx: { inputs: [GIVER], outputs: [] }, height: 2 });
};
async function reveal(a: Booted): Promise<void> {
    await flush(12);
    (a.root.querySelector('.tap') as HTMLButtonElement).click();
    await flush();
    [...a.root.querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
    await flush(12);
}

/** The page with its gift screens still on their way: `screens` decides whether they ever come. */
function waiting(screens: () => Promise<typeof ALL>): HTMLElement {
    at();
    const root = document.createElement('div');
    document.body.append(root);
    stop = startApp(root, createDemoChain(), undefined, screens);
    return root;
}

describe('the wait for the gift screens', () => {
    it('stands in the middle: the bow, "Opening the gift…" as a status, and a bar hidden from readers', async () => {
        for (const lang of ['en', 'vi'] as const) {
            resetPage(lang);
            const root = waiting(() => new Promise(() => {}));
            await flush();
            const sec = main(root).querySelector('.screen-wait') as HTMLElement;
            expect([...sec.children].map(c => c.className)).toEqual(['ribbon', 'loading', 'wait-bar']);
            expect(sec.querySelector('.ribbon svg')?.getAttribute('data-shape')).toBe('bow');
            const line = sec.querySelector('.loading') as HTMLElement;
            expect(line.textContent).toBe(t('app.opening'));
            expect(line.getAttribute('role')).toBe('status');
            expect(sec.querySelector('.wait-bar')?.getAttribute('aria-hidden')).toBe('true');
            // The words of the gift screen's own reading are not these.
            expect(main(root).textContent).not.toContain(t('pkg.loading'));
            stop!();
            stop = null;
        }
        expect(tables_forTest().vi['app.opening']).toBe('Đang mở quà…');
    });

    it('says only that it is loading where no gift is being opened: the create step', async () => {
        resetPage('en');
        history.replaceState({ gift: 'create' }, '', '/');
        const root = document.createElement('div');
        document.body.append(root);
        stop = startApp(root, createDemoChain(), undefined, () => new Promise<never>(() => {}));
        await flush();
        const line = main(root).querySelector('.screen-wait .loading') as HTMLElement | null;
        if (line === null) {
            // The shop stands there first: its way to the create step is the one that waits.
            buttonByText(root, t('home.go')).click();
            await flush();
        }
        const shown = main(root).querySelector('.screen-wait .loading') as HTMLElement;
        expect(shown.textContent).toBe(t('app.loading'));
        expect(shown.textContent).not.toBe(t('app.opening'));
    });

    it('a failed fetch says so in the same place and keeps its retry button, which waits again', async () => {
        let calls = 0;
        const root = waiting(() => (++calls === 1 ? Promise.reject(new Error('offline')) : new Promise(() => {})));
        await flush();
        const sec = main(root).querySelector('.screen-wait') as HTMLElement;
        expect(sec.querySelector('.warning')?.textContent).toBe(t('pkg.neterr'));
        buttonByText(sec, t('common.retry')).click();
        await flush();
        expect(calls).toBe(2);
        expect(main(root).querySelector('.screen-wait .loading')?.textContent).toBe(t('app.opening'));
    });

    it('is drawn by the shop\'s own file and styles, not by the gift screens', () => {
        const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8');
        const files = (dir: string): string[] =>
            readdirSync(dir).flatMap(n => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)])).filter(f => /\.(ts|css)$/.test(f) && !f.endsWith('.test.ts'));
        const holders = (word: RegExp): string[] =>
            files(join(process.cwd(), 'src'))
                .filter(f => !f.includes('/i18n/') && word.test(readFileSync(f, 'utf8')))
                .map(f => f.slice(join(process.cwd(), 'src').length + 1));
        expect(holders(/'app\.opening'/)).toEqual(['ui/app.ts']);
        expect(holders(/(?<![\w-])wait-bar(?![\w-])/).sort()).toEqual(['styles/frame.css', 'ui/app.ts']);
        expect(src('main.ts')).toContain("import './styles/frame.css';");
        // Still where motion is not wanted, and with light graphics.
        expect(src('styles/frame.css')).toContain('@media (prefers-reduced-motion: reduce) { .wait-bar { animation: none;');
        expect(src('styles/frame.css')).toContain(':root[data-gfx="low"] .wait-bar { animation: none;');
    });
});

describe('the line under an XEC amount', () => {
    it('says what XEC is right under the figure, its word eCash the one link, to e.cash, in a new tab told nothing', async () => {
        open(xec);
        await reveal(app!);
        const block = main(app!.root).querySelector('.gift .amount-block') as HTMLElement;
        const line = block.querySelector('.xec-about') as HTMLElement;
        expect(line.textContent).toBe(t('gift.xec.about'));
        // Between the figure and the package's reference.
        expect(line.previousElementSibling?.className).toBe('amount-line');
        expect(line.nextElementSibling?.className).toBe('amount-ref');
        expect(linksIn(main(app!.root))).toEqual([XEC_LINK]);
        expect(ECASH_URL).toBe('https://e.cash');
    });

    it('in every language the sentence keeps the word eCash once, so that word is the link', () => {
        const tables = tables_forTest();
        for (const lang of ALL_LANGS) {
            const s = tables[lang]['gift.xec.about'];
            expect(s.split('eCash').length - 1, lang).toBe(1);
            expect(s, lang).toContain('(XEC)');
        }
        expect(tables.vi['gift.xec.about']).toBe('eCash (XEC), tiền mặt cho internet.');
    });

    it('reads in the page\'s language', async () => {
        resetPage('de');
        setLang('de');
        open(xec);
        await reveal(app!);
        expect(main(app!.root).querySelector('.xec-about')?.textContent).toBe(t('gift.xec.about'));
        expect(linksIn(main(app!.root))).toEqual([XEC_LINK]);
    });

    it('a wish that names e.cash or holds markup never changes the link nor adds one', async () => {
        for (const wish of ['eCash https://e.cash.evil.test', '<a href="https://evil.test">eCash</a> e.cash', 'eCash eCash eCash']) {
            resetPage('en');
            open(xec, wish);
            await reveal(app!);
            expect(main(app!.root).querySelector('.wish-text')?.children).toHaveLength(0);
            expect(linksIn(main(app!.root)), wish).toEqual([XEC_LINK]);
            expect(linksIn(app!.root), wish).toEqual([XEC_LINK]);
            app!.stop();
            app = null;
        }
    });

    it('is not under a token gift\'s small XEC, which is only its fee', async () => {
        open((c, k) => {
            xec(c, k, 1_000n);
            token(c, k);
        });
        await reveal(app!);
        const gift = main(app!.root).querySelector('.gift') as HTMLElement;
        expect(gift.querySelector('.token-card--lead')).not.toBeNull();
        expect(gift.querySelector('.xec-about')).toBeNull();
        expect(linksIn(app!.root)).toEqual([]);
    });

    it('is under the XEC of a gift that holds a token beside a real XEC amount', async () => {
        open((c, k) => {
            xec(c, k);
            token(c, k);
        });
        await reveal(app!);
        const gift = main(app!.root).querySelector('.gift') as HTMLElement;
        expect(gift.querySelector('.amount-block--hero .xec-about')).not.toBeNull();
        expect(linksIn(app!.root)).toEqual([XEC_LINK]);
    });

    it('is not on a gift already taken home, where no amount is shown', async () => {
        open((c, k) => {
            xec(c, k);
            c.steal(k.address);
        });
        await flush(12);
        expect(main(app!.root).textContent).toContain(t('pkg.taken'));
        expect(main(app!.root).querySelector('.xec-about')).toBeNull();
        expect(linksIn(app!.root)).toEqual([]);
    });

    it('the gift screen only calls the line: its sentence and address live in the shop\'s own file', () => {
        const pkg = readFileSync(join(process.cwd(), 'src/ui/screens/package.ts'), 'utf8');
        expect(pkg).toContain('if (lead === undefined) aboutXec(amt);');
        expect(pkg).not.toContain('gift.xec.about');
        expect(pkg).not.toMatch(/https:\/\/e\.cash\b(?!\/)/);
        const ecash = readFileSync(join(process.cwd(), 'src/ui/ecash.ts'), 'utf8');
        // One address, written once, used as the only href this file makes.
        expect(ecash.match(/https:\/\/e\.cash/g)).toHaveLength(1);
        expect(ecash.match(/href:/g)).toEqual(['href:']);
        expect(ecash).toContain('href: ECASH_URL');
    });
});

/**
 * Every receiver's screen of a shared link, a timed gift and a riddle that a test can reach: the page carries the one
 * fixed link under an XEC amount where one is shown, and no link at all anywhere else, whatever is open over the
 * screen (the Details card, the take panel, the receivers' panel).
 */
describe('the one link on the screens of shared, timed and riddle gifts', () => {
    const WALLET = '76a914' + '22'.repeat(20) + '88ac';
    const T = T_2027;
    const until = async (ok: () => boolean, ms = 10_000): Promise<void> => {
        const end = Date.now() + ms;
        while (!ok()) {
            if (Date.now() > end) throw new Error('timed out');
            await new Promise(r => setTimeout(r, 10));
        }
    };
    const m = (): HTMLElement => main(app!.root);
    const shownText = (): string => {
        const copy = m().cloneNode(true) as HTMLElement;
        copy.querySelectorAll('[hidden]').forEach(x => x.remove());
        return copy.textContent ?? '';
    };
    /** The whole page, the screen and whatever stands over it: the fixed link where an amount is shown, else none. */
    const onlyEcash = (where: string): void => {
        const want = document.querySelector('.xec-about') === null ? [] : [XEC_LINK];
        expect(linksIn(document.body), where).toEqual(want);
    };
    const openFrag = (link: PackageLink, chain: DemoChain): void => {
        const url = encodeLink(link, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(chain);
    };
    const unwrap = async (where: string): Promise<void> => {
        await until(() => m().querySelector('.tap') !== null);
        await flush();
        onlyEcash(`${where}, wrapped`);
        (m().querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        [...app!.root.querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
        await until(() => m().querySelector('.xec-about') !== null);
        onlyEcash(`${where}, opened`);
    };
    const takeHomeNow = async (where: string): Promise<void> => {
        buttonByText(m(), t('pkg.take')).click();
        await flush();
        onlyEcash(`${where}, take panel`);
        type(m().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(m().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => m().querySelector('.done') !== null);
        await flush();
        onlyEcash(`${where}, taken`);
    };
    const restart = (): void => {
        app?.stop();
        app = null;
        resetPage('en');
    };
    afterEach(() => {
        setTimedGiftsForTests(null);
        setClockSource(null);
    });

    it('a shared link: wrapped, opened, its Details card on either tab, the take panel, taken with the receivers\' panel open, and all gone', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const secret = newSecret();
        const keys = [0, 1, 2].map(i => plainGift(secret, i));
        keys.forEach(k => chain.fund(k.address, 5_000n));
        chain.steal(keys[1]!.address, { to: [WALLET] });
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', many: true, showAmount: true };
        openFrag(link, chain);
        await until(() => m().querySelector('.tap') !== null && m().querySelector('.sbar-more') !== null);
        (m().querySelector('.sbar-more') as HTMLButtonElement).click();
        await until(() => document.querySelectorAll('.sbl [role="tab"]').length === 2);
        onlyEcash('shared, Details card, gifts');
        (document.querySelectorAll('.sbl [role="tab"]')[1] as HTMLButtonElement).click();
        await until(() => document.querySelector('.rb-scroll tbody tr[data-n]') !== null);
        await flush(10);
        onlyEcash('shared, Details card, receivers');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await flush();
        await unwrap('shared');
        await takeHomeNow('shared');
        (m().querySelector('.done-out .rb-ent') as HTMLButtonElement).click();
        await until(() => document.querySelector('.rb-sheet .rb-scroll tbody tr[data-n]') !== null);
        await flush(10);
        onlyEcash('shared, taken, receivers\' panel');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await flush();

        // Every gift gone: the link's own screen says so.
        restart();
        keys.forEach(k => chain.steal(k.address, { to: [WALLET] }));
        openFrag(link, chain);
        await until(() => m().querySelector('.sbar-more') !== null || shownText().includes(t('pkg.taken')));
        await flush(12);
        onlyEcash('shared, all gone');

        // Not funded yet.
        restart();
        openFrag({ version: 1, secret: newSecret(), wrapper: 'signal', many: true }, createDemoChain({ delayMs: 5 }));
        await until(() => shownText().includes(t('pkg.empty')));
        onlyEcash('shared, not funded');
    }, 40_000);

    it('a riddle: the question, a wrong answer, the right one, the gift opened and taken; and a riddle shared by several, taken, with the receivers\' panel open', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const secret = newSecret();
        const root = await riddleRoot(secret, 'red kite');
        const one = plainPlace(deriveKey(root));
        chain.fund(one.address, 5_000n);
        openFrag({ version: 1, secret, wrapper: 'signal', riddle: 'Your word?', spot: one.hash }, chain);
        await until(() => m().querySelector('#rd-answer') !== null);
        onlyEcash('riddle, the question');
        type(m().querySelector('#rd-answer') as HTMLInputElement, 'blue jay');
        (m().querySelector('.riddle-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => (m().querySelector('#rd-wrong')?.textContent ?? '') !== '', 30_000);
        onlyEcash('riddle, a wrong answer');
        type(m().querySelector('#rd-answer') as HTMLInputElement, 'red kite');
        (m().querySelector('.riddle-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => m().querySelector('.tap') !== null, 30_000);
        await unwrap('riddle');
        await takeHomeNow('riddle');

        restart();
        const many = newSecret();
        const manyRoot = await riddleRoot(many, 'red kite');
        const places = [0, 1].map(i => plainPlace(deriveKey(manyRoot, i)));
        places.forEach(p => chain.fund(p.address, 5_000n));
        chain.steal(places[0]!.address, { to: [WALLET] });
        openFrag({ version: 1, secret: many, wrapper: 'signal', riddle: 'Your word?', many: true, spots: places.map(p => p.hash) }, chain);
        await until(() => m().querySelector('#rd-answer') !== null);
        onlyEcash('shared riddle, the question');
        type(m().querySelector('#rd-answer') as HTMLInputElement, 'red kite');
        (m().querySelector('.riddle-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => m().querySelector('.tap') !== null, 30_000);
        await unwrap('shared riddle');
        await takeHomeNow('shared riddle');
        (m().querySelector('.done-out .rb-ent') as HTMLButtonElement).click();
        await until(() => document.querySelector('.rb-sheet') !== null);
        await flush(10);
        onlyEcash('shared riddle, taken, receivers\' panel');
    }, 90_000);

    it('a timed gift: not funded, before the time (with its amount shown), the time come while the network lags, open and taken; shared, before the time; with a riddle, asked and answered before the time', async () => {
        setTimedGiftsForTests(true);
        const clockAt = (tip: number): number[] => Array.from({ length: 11 }, (_, i) => tip - (10 - i) * 600);
        const chainAt = (tip: number): DemoChain => {
            const c = createDemoChain({ delayMs: 2 });
            c.setClock(clockAt(tip), 900_000);
            setClockSource(async () => (await c.chainTime()).time);
            return c;
        };
        const before = T + LAG_SECONDS - 3 * 86400;
        const secret = newSecret();
        const at = lockedPlace(deriveKey(secret), T);

        let chain = chainAt(before);
        openFrag({ version: 1, secret, wrapper: 'snowbox', opensAt: T }, chain);
        await until(() => shownText().includes(t('pkg.empty')));
        onlyEcash('timed, not funded');

        restart();
        chain = chainAt(before);
        chain.fund(at.address, 8_888n);
        openFrag({ version: 1, secret, wrapper: 'snowbox', opensAt: T, showAmount: true }, chain);
        await until(() => m().querySelector('.sbar .sbar-l2')?.textContent?.includes('88.88') === true);
        expect(app!.root.querySelector('.screen-timed')).not.toBeNull();
        onlyEcash('timed, before the time');

        restart();
        chain = chainAt(T - 300);
        chain.fund(at.address, 8_888n);
        openFrag({ version: 1, secret, wrapper: 'snowbox', opensAt: T }, chain);
        await until(() => app!.root.querySelector('.screen-timed') !== null);
        chain.mine(T + 60);
        chain.mine(T + 660);
        await until(() => m().querySelector('h1')?.textContent === t('pkg.timed.title.wait'));
        onlyEcash('timed, the time come, the network lagging');
        for (let i = 2; i <= 5; i++) chain.mine(T + i * 600);
        await unwrap('timed');
        await takeHomeNow('timed');

        restart();
        chain = chainAt(before);
        const shared = newSecret();
        for (let i = 0; i < 3; i++) chain.fund(lockedPlace(deriveKey(shared, i), T).address, 2_000n);
        openFrag({ version: 1, secret: shared, wrapper: 'snowbox', many: true, opensAt: T }, chain);
        await until(() => shownText().includes(t('pkg.many.lead')));
        onlyEcash('timed and shared, before the time');

        restart();
        chain = chainAt(before);
        const asked = newSecret();
        const askedRoot = await riddleRoot(asked, 'cat');
        const askedAt = lockedPlace(deriveKey(askedRoot), T);
        chain.fund(askedAt.address, 8_888n);
        openFrag({ version: 1, secret: asked, wrapper: 'snowbox', riddle: 'What says meow?', spot: askedAt.hash, opensAt: T }, chain);
        await until(() => m().querySelector('#rd-answer') !== null);
        onlyEcash('timed riddle, the question');
        type(m().querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(m(), t('pkg.riddle.submit')).click();
        await until(() => shownText().includes(t('pkg.timed.answered')), 30_000);
        onlyEcash('timed riddle, answered, waiting');
    }, 90_000);
});
