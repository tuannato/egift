/**
 * A page left open across a new version of the site (`staleBuild.ts`):
 * - how a failed fetch is told apart from a lost connection, for the error each engine gives (a file named in it, as
 *   Chromium and Firefox do, or none, as Safari does), against every answer the site may give;
 * - where the reload is offered (a gift's screen, a guarded gift's screen, the create step from the shop before
 *   anything was typed, the support page, "Gifts sent") and where it never is (the screens after Create);
 * - the reload keeps the address, carries the wrapper and look to the create step, and is never offered twice;
 * - with no answer from the site, every place keeps its "Retry".
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, deriveKey, encodeLink, newSecret, setGuardedLinksForTests } from '../core';
import { makeGuarded } from '../core/guard/gifts';
import { formatRecipe } from '../core/recipe';
import { rememberSentMany } from './kept';
import { guardedRootGifts } from '../core/takeAll';
import { rescueLine } from '../core/rescue';
import { setLang, t } from '../i18n';
import { vi as VI } from '../i18n/vi';
import { pieces } from '../pieces';
import { SHELF } from '../wrappers/shelf';
import { startApp, type ScreenLoader } from './app';
import { draft } from './draft';
import * as ALL from './screens/all';
import { hasMade } from './session';
import { track } from './busy';
import { RELOAD_KEY, newerIsOut, setReloadForTests, takeReloadMark, type Ask } from './staleBuild';
import { boot, buttonByText, createGift, flush, resetPage, type Booted } from './testkit';

const OLD = '/assets/index-OLD1.js';
const NEW = '/assets/index-NEW2.js';
const file = (name: string): string => `${location.origin}/assets/${name}`;
/** The error of a failed `import()`, as each engine words it. */
const ERR = {
    chromium: (f: string) => new TypeError(`Failed to fetch dynamically imported module: ${f}`),
    firefox: (f: string) => new TypeError(`error loading dynamically imported module: ${f}`),
    safari: () => new TypeError('Importing a module script failed.'),
};
const page = (entry: string): string => `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head><body><div id="app"></div></body></html>`;
const html = (body: string, status = 200): Response => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const js = (): Response => new Response('export {}', { status: 200, headers: { 'content-type': 'text/javascript' } });
const offline = (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'));
/** An answer that came by way of another address (a network's sign-in page, say). */
const redirected = (r: Response): Response => (Object.defineProperty(r, 'redirected', { value: true }), r);

/** The site as a test sets it: what the named file and the main page answer. Each question is counted. */
interface Site {
    file: () => Response | Promise<Response>;
    main: () => Response | Promise<Response>;
    asked: string[];
}
function site(o: Partial<Pick<Site, 'file' | 'main'>> = {}): Site & { ask: Ask } {
    const s: Site & { ask: Ask } = {
        file: o.file ?? (() => html('<h1>Not found</h1>', 404)),
        main: o.main ?? (() => html(page(NEW))),
        asked: [],
        ask: async (url, init) => {
            s.asked.push(url);
            expect(init.cache).toBe('no-store');
            const isMain = new URL(url, location.href).pathname === '/';
            // The named file is asked for its headers only; the main page is read.
            expect(init.method).toBe(isMain ? undefined : 'HEAD');
            return isMain ? s.main() : s.file();
        },
    };
    return s;
}

let entryTag: HTMLScriptElement | null = null;
let reloads = 0;
let stop: (() => void) | null = null;
let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    reloads = 0;
    // The page's own entry script, as the built page names it in its head. The test's browser is told not to fetch it.
    const dom = (window as unknown as { happyDOM?: { settings: { disableJavaScriptFileLoading: boolean; handleDisabledFileLoadingAsSuccess: boolean } } }).happyDOM;
    if (dom) Object.assign(dom.settings, { disableJavaScriptFileLoading: true, handleDisabledFileLoadingAsSuccess: true });
    entryTag = document.createElement('script');
    entryTag.type = 'module';
    entryTag.setAttribute('src', OLD);
    document.head.append(entryTag);
});
afterEach(() => {
    // A test that fails while the clock is faked leaves the real one to the tests after it.
    vi.useRealTimers();
    stop?.();
    stop = null;
    app?.stop();
    app = null;
    entryTag?.remove();
    setGuardedLinksForTests(null);
    vi.doUnmock('./guardReceiver');
    vi.doUnmock('./support');
    vi.doUnmock('../heavy');
    vi.restoreAllMocks();
});
/** The site answers as `s` does from now on; a reload is counted, not done. */
function use(s: { ask: Ask }): void {
    setReloadForTests(() => reloads++, s.ask);
}

describe('telling a newer page from a lost connection', () => {
    for (const engine of ['chromium', 'firefox'] as const) {
        describe(`${engine}: the error names the file`, () => {
            const err = ERR[engine](file('giver-OLD9.js'));

            it('the file answers 404 and the main page names another entry: a newer page is out', async () => {
                const s = site();
                expect(await newerIsOut(err, s.ask)).toBe(true);
                expect(s.asked).toEqual([file('giver-OLD9.js'), '/']);
            });

            it('the file answers with an HTML page (a host that answers every address with its main page): a newer page is out', async () => {
                const s = site({ file: () => html(page(NEW)) });
                expect(await newerIsOut(err, s.ask)).toBe(true);
            });

            it('410 counts as gone', async () => {
                expect(await newerIsOut(err, site({ file: () => html('gone', 410) }).ask)).toBe(true);
            });

            it('the file is there: not a newer page, and the main page is not asked', async () => {
                const s = site({ file: js });
                expect(await newerIsOut(err, s.ask)).toBe(false);
                expect(s.asked).toHaveLength(1);
            });

            it('no answer for the file (offline): not a newer page', async () => {
                const s = site({ file: offline });
                expect(await newerIsOut(err, s.ask)).toBe(false);
                expect(s.asked).toHaveLength(1);
            });

            it('a server error, or an answer from another address: nothing can be told', async () => {
                expect(await newerIsOut(err, site({ file: () => html('busy', 503) }).ask)).toBe(false);
                expect(await newerIsOut(err, site({ file: () => redirected(html('sign in')) }).ask)).toBe(false);
            });

            it('the file is gone but the main page names the same entry: nothing newer, so Retry', async () => {
                expect(await newerIsOut(err, site({ main: () => html(page(OLD)) }).ask)).toBe(false);
            });

            it('the file is gone and the main page cannot be fetched (the connection dropped): Retry', async () => {
                expect(await newerIsOut(err, site({ main: offline }).ask)).toBe(false);
            });

            it('the file is gone but the main page cannot be read (names no entry, a server error, an answer from elsewhere): Retry', async () => {
                for (const main of [() => html('<p>maintenance</p>'), () => html('busy', 503), () => redirected(html(page(NEW))), () => js()]) {
                    expect(await newerIsOut(err, site({ main }).ask)).toBe(false);
                }
            });
        });
    }

    describe('safari: the error names no file', () => {
        const err = ERR.safari();
        it('the main page names another entry: a newer page is out, and only the main page is asked', async () => {
            const s = site();
            expect(await newerIsOut(err, s.ask)).toBe(true);
            expect(s.asked).toEqual(['/']);
        });
        it('the same entry, no answer, a server error, an answer from elsewhere, no entry named: Retry', async () => {
            for (const main of [() => html(page(OLD)), offline, () => html('busy', 503), () => redirected(html(page(NEW))), () => html('<p>maintenance</p>'), () => js()]) {
                expect(await newerIsOut(err, site({ main }).ask)).toBe(false);
            }
        });
    });

    it('a file of another site named in the error is not asked for: the main page decides', async () => {
        const s = site();
        expect(await newerIsOut(ERR.chromium('https://elsewhere.example/assets/x-1.js'), s.ask)).toBe(true);
        expect(s.asked).toEqual(['/']);
    });

    it('a page without an entry under /assets/ (the dev server) never says a newer page is out', async () => {
        entryTag!.setAttribute('src', '/src/main.ts');
        expect(await newerIsOut(ERR.safari(), site().ask)).toBe(false);
    });

    it('questions that are not answered in time leave Retry', { timeout: 2000 }, async () => {
        vi.useFakeTimers();
        try {
            const never: Ask = (_u, init) => new Promise((_ok, no) => init.signal?.addEventListener('abort', () => no(new Error('aborted'))));
            const out = newerIsOut(ERR.safari(), never);
            await vi.advanceTimersByTimeAsync(3900);
            let settled = false;
            void out.then(() => (settled = true));
            await vi.advanceTimersByTimeAsync(0);
            expect(settled).toBe(false);
            await vi.advanceTimersByTimeAsync(200);
            expect(await out).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });
});

/** The page's loaders over a heavy piece and a giver's file that fail as a deploy left them, or arrive. */
function loaders(up: { heavy: boolean; giver: boolean }) {
    return pieces(async () => {
        if (!up.heavy) throw ERR.chromium(file('heavy-OLD3.js'));
        return {
            mountPackage: ALL.mountPackage,
            giver: async () => {
                if (!up.giver) throw ERR.chromium(file('giver-OLD9.js'));
                return { mountCreate: ALL.mountCreate, mountCreated: ALL.mountCreated };
            },
        };
    });
}
function start(load: ScreenLoader): HTMLElement {
    const root = document.createElement('div');
    root.id = 'app';
    document.body.append(root);
    stop = startApp(root, createDemoChain({ delayMs: 5 }), undefined, load);
    return root;
}
const main = (root: ParentNode): HTMLElement => root.querySelector('main') as HTMLElement;
const reloadBtn = (root: ParentNode): HTMLButtonElement | null => root.querySelector('.newer-go');
const retryShown = (root: ParentNode): boolean => [...root.querySelectorAll('button')].some(b => b.textContent === t('common.retry'));
async function until(fn: () => boolean, ms = 8000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const giftHash = (): string => {
    const url = encodeLink({ version: 1, secret: newSecret(), wrapper: 'bauhaus' }, location.origin);
    return url.slice(url.indexOf('#'));
};

describe("a gift's screen", () => {
    it('offers the reload with the gift line, and the reload keeps the path, the query and the gift link', async () => {
        use(site());
        const hash = giftHash();
        history.replaceState({ other: 1 }, '', '/bauhaus/?ref=x' + hash);
        const root = start(loaders({ heavy: false, giver: false }).loadScreens);
        await until(() => reloadBtn(root) !== null);
        const screen = main(root).querySelector('.screen-newer')!;
        expect(screen.querySelector('h1')?.textContent).toBe(t('reload.title'));
        expect(screen.querySelector('.newer-body')?.textContent).toBe(`${t('reload.body')} ${t('reload.gift')}`);
        expect(reloadBtn(root)!.textContent).toBe(t('pkg.newer.cta'));
        expect(retryShown(root)).toBe(false);

        reloadBtn(root)!.click();
        expect(reloads).toBe(1);
        expect(location.pathname + location.search + location.hash).toBe('/bauhaus/?ref=x' + hash);
        expect(history.state).toEqual({ other: 1, [RELOAD_KEY]: true });
    });

    it('a link that cannot be read is no gift: the reload is offered without the gift line', async () => {
        use(site());
        history.replaceState(null, '', '/#not-a-gift');
        const root = start(loaders({ heavy: false, giver: false }).loadScreens);
        await until(() => reloadBtn(root) !== null);
        expect(main(root).querySelector('.newer-body')?.textContent).toBe(t('reload.body'));
    });

    it('offline: the network error and Retry, exactly as before, and Retry fetches again', async () => {
        use(site({ file: offline, main: offline }));
        history.replaceState(null, '', '/' + giftHash());
        const up = { heavy: false, giver: false };
        const root = start(loaders(up).loadScreens);
        await until(() => retryShown(root));
        expect(main(root).querySelector('.screen-wait .warning')?.textContent).toBe(t('pkg.neterr'));
        expect(reloadBtn(root)).toBeNull();
        up.heavy = true;
        buttonByText(main(root), t('common.retry')).click();
        await until(() => main(root).querySelector('.screen-wait') === null);
        expect(reloadBtn(root)).toBeNull();
    });

    it("in the page's own language, Vietnamese, the words come from its table", async () => {
        setLang('vi');
        use(site());
        history.replaceState(null, '', '/' + giftHash());
        const root = start(loaders({ heavy: false, giver: false }).loadScreens);
        await until(() => reloadBtn(root) !== null);
        expect(main(root).querySelector('h1')?.textContent).toBe(VI['reload.title']);
        expect(main(root).querySelector('.newer-body')?.textContent).toBe(`${VI['reload.body']} ${VI['reload.gift']}`);
        expect(reloadBtn(root)!.textContent).toBe(VI['pkg.newer.cta']);
    });
});

describe('never twice', () => {
    it('a page opened by the reload that still finds a file missing keeps Retry', async () => {
        use(site());
        const hash = giftHash();
        history.replaceState(null, '', '/' + hash);
        let root = start(loaders({ heavy: false, giver: false }).loadScreens);
        await until(() => reloadBtn(root) !== null);
        reloadBtn(root)!.click();
        // The reload: the same address and history entry, a new start of the page.
        stop!();
        document.body.replaceChildren();
        root = start(loaders({ heavy: false, giver: false }).loadScreens);
        expect(history.state).toBeNull();
        await until(() => retryShown(root));
        expect(reloadBtn(root)).toBeNull();
        expect(location.hash).toBe(hash);
    });

    it('the mark is taken off at the start, every other key kept; a reload by hand later offers it again', async () => {
        history.replaceState({ gift: 'create', from: 'shop', rulesPage: true, [RELOAD_KEY]: true }, '');
        expect(takeReloadMark()).toBeNull();
        expect(history.state).toEqual({ gift: 'create', from: 'shop', rulesPage: true });
        use(site());
        history.replaceState(null, '', '/' + giftHash());
        const root = start(loaders({ heavy: false, giver: false }).loadScreens);
        await until(() => reloadBtn(root) !== null);
    });

    it("the reload's key and the rules page's key never take each other's place", async () => {
        history.replaceState({ gift: 'create', rulesPage: true }, '');
        const { reloadPage } = await import('./staleBuild');
        setReloadForTests(() => reloads++);
        reloadPage({ wrapper: 'bauhaus', recipe: '' });
        expect(history.state).toEqual({ gift: 'create', rulesPage: true, [RELOAD_KEY]: { wrapper: 'bauhaus', recipe: '' } });
    });
});

describe('the shop, then the create step', () => {
    const other = (): string => SHELF.find(w => w.id !== 'bauhaus')!.id;

    it('with nothing typed: offered, and the wrapper and look chosen in the shop come back after the reload', async () => {
        use(site());
        const id = other();
        const look = formatRecipe({ quiet: true })!;
        const root = start(loaders({ heavy: true, giver: false }).loadScreens);
        await flush();
        draft.wrapper = id;
        draft.recipe = look;
        (root.querySelector('.screen-home .home-go') as HTMLButtonElement).click();
        await until(() => reloadBtn(root) !== null);
        expect(main(root).querySelector('.newer-body')?.textContent).toBe(t('reload.body'));
        reloadBtn(root)!.click();
        expect(reloads).toBe(1);
        expect(history.state).toMatchObject({ gift: 'create', from: 'shop', [RELOAD_KEY]: { wrapper: id, recipe: look } });

        // The reload: the page's memory is gone, the history entry stays.
        stop!();
        document.body.replaceChildren();
        draft.wrapper = '';
        draft.recipe = '';
        const again = start(loaders({ heavy: true, giver: true }).loadScreens);
        await until(() => main(again).querySelector('#f-amount') !== null);
        expect(draft.wrapper).toBe(id);
        expect(draft.recipe).toBe(look);
        expect(history.state).toEqual({ gift: 'create', from: 'shop' });
    });

    it('offline: Retry, as before', async () => {
        use(site({ file: offline, main: offline }));
        const root = start(loaders({ heavy: true, giver: false }).loadScreens);
        await flush();
        (root.querySelector('.screen-home .home-go') as HTMLButtonElement).click();
        await until(() => retryShown(root));
        expect(reloadBtn(root)).toBeNull();
    });

    it('a wrapper that is not on the shelf is not carried in', () => {
        history.replaceState({ gift: 'create', [RELOAD_KEY]: { wrapper: 'no-such-wrapper', recipe: 'x' } }, '');
        draft.wrapper = '';
        const root = start(loaders({ heavy: true, giver: true }).loadScreens);
        expect(root).toBeTruthy();
        expect(draft.wrapper).not.toBe('no-such-wrapper');
    });
});

describe('the screens after Create never offer it', () => {
    it('a made gift whose screens can no longer be fetched keeps Retry, even with a newer page out', async () => {
        use(site());
        history.replaceState({ gift: 'create' }, '', '/');
        // The giver's screens arrive until the gift is made with them, then every fetch fails as after a deploy.
        let gone = false;
        const load = ((role: 'giver' | 'receiver') => {
            if (role === 'receiver') return Promise.resolve({ mountPackage: ALL.mountPackage });
            return !gone ? Promise.resolve({ mountCreate: ALL.mountCreate, mountCreated: ALL.mountCreated }) : Promise.reject(ERR.chromium(file('giver-OLD9.js')));
        }) as ScreenLoader;
        const root = start(load);
        await until(() => main(root).querySelector('#f-amount') !== null);
        await createGift(root, '25');
        await until(() => main(root).querySelector('.screen-created') !== null);
        expect(hasMade()).toBe(true);
        gone = true;
        // A change of language paints the screen after Create again: its screens are asked for again, and fail.
        setLang('de');
        await until(() => retryShown(root));
        expect(reloadBtn(root)).toBeNull();
        expect(root.querySelector('.screen-newer')).toBeNull();
        expect(reloads).toBe(0);
    });

    it('with a gift in memory, no place offers it', async () => {
        const { mayOfferReload } = await import('./staleBuild');
        expect(mayOfferReload()).toBe(true);
        app = boot(createDemoChain({ delayMs: 5 }));
        await flush();
        await createGift(app.root, '25');
        await until(() => hasMade());
        expect(mayOfferReload()).toBe(false);
    });

    it('in the source: the giver\'s screens, the form, its panels and the rules page never reach the reload', () => {
        const dir = join(process.cwd(), 'src');
        const all = (d: string): string[] => readdirSync(join(dir, d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? all(join(d, e.name)) : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [join(d, e.name)] : []));
        const users = all('').filter(f => /staleBuild/.test(readFileSync(join(dir, f), 'utf8')) && !f.endsWith('staleBuild.ts'));
        expect(users.sort()).toEqual(['ui/app.ts', 'ui/screens/home.ts', 'ui/screens/package.ts', 'ui/testkit.ts']);
        // In the page's router, the screen after Create is never asked about.
        expect(readFileSync(join(dir, 'ui/app.ts'), 'utf8')).toMatch(/r\.kind === 'created' \? Promise\.resolve\(false\) : offerReload\(err\)/);
    });
});

describe('the other places', () => {
    it("a guarded gift's screen: offered with the gift line; offline, Retry", async () => {
        setGuardedLinksForTests(true);
        vi.doMock('./guardReceiver', () => Promise.reject(ERR.chromium(file('guardReceiver-OLD4.js'))));
        const k = newSecret();
        const m = newSecret();
        const keys = [0, 1].map(i => deriveKey(m, i));
        const g = await makeGuarded(k, m, undefined, keys, { when: { kind: 'now' }, windowSec: 0, perNet: 3 });
        const url = encodeLink({ version: 1, secret: k, wrapper: 'signal', many: true, guarded: g.guarded }, location.origin);
        for (const up of [false, true]) {
            use(up ? site() : site({ file: offline, main: offline }));
            history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
            app = boot(createDemoChain(), { stay: true });
            if (up) {
                await until(() => reloadBtn(app!.root) !== null);
                expect(main(app.root).querySelector('.newer-body')?.textContent).toBe(`${t('reload.body')} ${t('reload.gift')}`);
                expect(retryShown(app.root)).toBe(false);
            } else {
                await until(() => retryShown(app!.root));
                expect(reloadBtn(app.root)).toBeNull();
            }
            app.stop();
            app = null;
            document.body.replaceChildren();
        }
    });

    it('the support page: offered; offline, Retry', async () => {
        vi.doMock('./support', () => Promise.reject(ERR.firefox(file('support-OLD5.js'))));
        for (const up of [true, false]) {
            resetPage('en');
            document.head.append(entryTag!);
            use(up ? site() : site({ file: offline, main: offline }));
            app = boot(undefined, { stay: true });
            buttonByText(main(app.root), t('support.open')).click();
            if (up) {
                await until(() => reloadBtn(app!.root) !== null);
                expect(main(app.root).querySelector('.newer-box .newer-title')?.textContent).toBe(t('reload.title'));
            } else {
                await until(() => retryShown(app!.root));
                expect(reloadBtn(app.root)).toBeNull();
            }
            app.stop();
            app = null;
            document.body.replaceChildren();
        }
    });

    it('"Gifts sent", the way back of a guarded batch: offered; offline, Retry', async () => {
        setGuardedLinksForTests(true);
        vi.doMock('../heavy', () => Promise.reject(ERR.safari()));
        const secret = Uint8Array.from({ length: 16 }, (_, i) => 120 + i);
        const line = rescueLine(encodeLink({ version: 1, secret, wrapper: 'lixi', many: true }, 'https://egift.cash'));
        const gifts = guardedRootGifts(line)!.gifts;
        const rule = JSON.stringify({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false });
        const until_ = Math.floor(Date.now() / 1000) + 30 * 86400;
        for (const up of [true, false]) {
            resetPage('en');
            document.head.append(entryTag!);
            expect(rememberSentMany([0, 1, 2].map(i => ({ address: gifts[i]!.place.address, at: Date.now() - 60_000 + i, wrapper: 'lixi', sats: '100000', part: `${i + 1}/3`, rule, until: until_ })))).toBe(true);
            use(up ? site() : site({ main: offline }));
            app = boot(createDemoChain(), { stay: true });
            await flush();
            buttonByText(app.root, t('sent.nav')).click();
            await until(() => app!.root.querySelector('.guard-sent-fold') !== null);
            const fold = app.root.querySelector('.guard-sent-fold') as HTMLDetailsElement;
            fold.open = true;
            fold.dispatchEvent(new Event('toggle'));
            if (up) {
                await until(() => reloadBtn(fold) !== null);
                expect(retryShown(fold)).toBe(false);
            } else {
                await until(() => retryShown(fold));
                expect(reloadBtn(fold)).toBeNull();
            }
            app.stop();
            app = null;
            document.body.replaceChildren();
        }
    });
});

describe('a take in flight', () => {
    it('held open: the support page keeps Retry with a newer page out, and the site is not asked', async () => {
        vi.doMock('./support', () => Promise.reject(ERR.firefox(file('support-OLD5.js'))));
        const s = site();
        use(s);
        app = boot(undefined, { stay: true });
        void track(new Promise(() => {}));
        buttonByText(main(app.root), t('support.open')).click();
        await until(() => retryShown(app!.root));
        expect(reloadBtn(app.root)).toBeNull();
        expect(s.asked).toEqual([]);
    });

    it('started while the site is asked: the answer comes, and Retry stands', async () => {
        vi.doMock('./support', () => Promise.reject(ERR.firefox(file('support-OLD5.js'))));
        let answer: (r: Response) => void = () => {};
        const s = site({ main: () => new Promise<Response>(r => (answer = r)) });
        use(s);
        app = boot(undefined, { stay: true });
        buttonByText(main(app.root), t('support.open')).click();
        await until(() => s.asked.includes('/'));
        void track(new Promise(() => {}));
        answer(html(page(NEW)));
        await until(() => retryShown(app!.root));
        expect(reloadBtn(app.root)).toBeNull();
    });
});
