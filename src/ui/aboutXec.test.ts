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
import { createDemoChain, encodeLink, newSecret } from '../core';
import type { CoinToken, DemoChain } from '../core';
import type { PlainGift as PackageKey } from '../core/testkit';
import { plainGift } from '../core/testkit';
import { ALL_LANGS, setLang, t, tables_forTest } from '../i18n';
import { startApp } from './app';
import { ECASH_URL } from './ecash';
import * as ALL from './screens/all';
import { boot, buttonByText, flush, linksIn, resetPage, XEC_LINK, type Booted } from './testkit';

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
        stop = startApp(root, createDemoChain(), undefined, () => new Promise(() => {}));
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
