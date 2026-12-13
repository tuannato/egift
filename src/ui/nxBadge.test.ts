/**
 * The small count of a shared link's gifts on its gift screen ("9/12", `nxBadge.ts`): it says what the status bar was
 * told, shows only where the bar is not on the panel to say it, follows the count, and is never on a screen that has
 * no count to say (one gift, a batch's own link, a timed gift, a riddle).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { BATCH_MAX, createDemoChain, deriveKey, encodeLink, lockedPlace, newSecret, plainPlace, riddleRoot, setGuardedLinksForTests, setTimedGiftsForTests } from '../core';
import type { DemoChain, PackageLink } from '../core';
import { makeGuarded } from '../core/guard/gifts';
import { giverProofOf, newToWire } from '../core/guard/seal';
import { b64urlEncode } from '../core/link';
import { T_2027, plainGift } from '../core/testkit';
import { setLang, t } from '../i18n';
import { setClockSource } from './timed';
import { destroyCapsules } from './capsule';
import { forgetGuarded, setGuardJitterForTests } from './guardReceiver';
import { forgetSeat } from './guardSeat';
import { nxFigure, statusBar } from './statusBar';
import { boot, buttonByText, fakeGuard, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    setGuardJitterForTests(0);
});
afterEach(() => {
    setGuardedLinksForTests(null);
    setTimedGiftsForTests(null);
    setClockSource(null);
    app?.stop();
    app = null;
    destroyCapsules();
    forgetGuarded();
    forgetSeat();
    vi.restoreAllMocks();
});

async function until(fn: () => boolean, ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out: ' + (app?.root.textContent ?? '').slice(0, 300));
        await new Promise(r => setTimeout(r, 10));
    }
}
const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
/** The badge on the gift's panel, or null when there is none. */
const badge = (): HTMLElement | null => document.querySelector<HTMLElement>('.nx');
/** What the badge shows to the eye, or '' when it is not seen. */
const seen = (): string => {
    const b = badge();
    return b === null || b.hidden ? '' : (b.querySelector('.nx-fig')?.textContent ?? '');
};
/** The status bar says its count on the page. */
const barSays = (): boolean => {
    const b = main().querySelector<HTMLElement>('.sbar');
    return b !== null && !b.hidden && b.isConnected;
};
const go = (link: PackageLink): void => {
    const url = encodeLink(link, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
};

describe('what it says', () => {
    it('a count the bar is sure of, "about" a guarded one; nothing for one gift, "at least", or a bar still checking', () => {
        expect(nxFigure({ g: 'left', k: 9, n: 12 })).toEqual({ k: 9, n: 12 });
        expect(nxFigure({ g: 'left', k: 997, n: 1000, about: true })).toEqual({ k: 997, n: 1000, about: true });
        expect(nxFigure({ g: 'none', k: 0, n: 12 })).toEqual({ k: 0, n: 12 });
        expect(nxFigure({ g: 'left', k: 3, n: 3, least: true })).toBeNull();
        expect(nxFigure({ g: 'there' })).toBeNull();
        expect(nxFigure({ g: 'list', list: null })).toBeNull();
        // A guarded link's "none" names no total: nothing to say.
        expect(nxFigure({ g: 'none', list: null })).toBeNull();
        expect(nxFigure(null)).toBeNull();
    });

    it('its accessible name is the bar\'s own words, in the page\'s language; the figure and the box are not read twice', () => {
        const b = statusBar();
        b.count({ g: 'left', k: 9, n: 12 });
        expect(b.badge.getAttribute('role')).toBe('img');
        expect(b.badge.getAttribute('aria-label')).toBe(t('pkg.many.left.short', { k: 9, n: 12 }));
        expect(b.badge.querySelector('.nx-fig')!.textContent).toBe('9/12');
        expect(b.badge.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
        b.count({ g: 'left', k: 997, n: 1000, about: true });
        expect(b.badge.getAttribute('aria-label')).toBe(t('pkg.bar.left.about', { k: 997, n: 1000 }));
        expect(b.badge.querySelector('.nx-fig')!.textContent).toBe('≈997/1000');
        // None left: said as it is, in the badge's own quiet colours (no alarm on the screen of a gift just taken home).
        b.count({ g: 'none', k: 0, n: 12 });
        expect(b.badge.querySelector('.nx-fig')!.textContent).toBe('0/12');
        expect(b.badge.hasAttribute('data-tone')).toBe(false);
        expect(b.badge.getAttribute('aria-label')).toBe(t('pkg.many.left.short', { k: 0, n: 12 }));
        resetPage('vi');
        b.count({ g: 'left', k: 2, n: 3 });
        expect(b.badge.getAttribute('aria-label')).toBe(t('pkg.many.left.short', { k: 2, n: 3 }));
        expect(b.badge.getAttribute('aria-label')).not.toBe('2/3 gifts left');
        b.destroy();
    });

    it('follows the count; steps aside while the bar is on the page and shown; keeps its count through "checking" and the bar stepping aside', () => {
        const b = statusBar();
        const panel = document.createElement('div');
        document.body.append(panel);
        panel.append(b.badge);
        b.set({ g: 'left', k: 9, n: 12 });
        // Not on the page: the badge says it.
        expect(b.badge.hidden).toBe(false);
        expect(b.badge.textContent).toBe('9/12');
        b.set({ g: 'left', k: 8, n: 12 });
        expect(b.badge.textContent).toBe('8/12');
        b.set({ g: 'readingMany', k: 3, n: 12 });
        expect(b.badge.textContent).toBe('8/12');
        // On the page and shown: the bar says it, once.
        panel.append(b.el);
        b.set({ g: 'left', k: 7, n: 12 });
        expect(b.el.hidden).toBe(false);
        expect(b.badge.hidden).toBe(true);
        // The bar steps aside: the count stands, small.
        b.hide();
        expect(b.badge.hidden).toBe(false);
        expect(b.badge.textContent).toBe('7/12');
        // Off the page again, after the page moved it: shown once told.
        b.el.remove();
        b.count();
        expect(b.badge.hidden).toBe(false);
        // Nothing for certain: gone.
        b.count(null);
        expect(b.badge.hidden).toBe(true);
        b.destroy();
        panel.remove();
    });
});

describe('a shared link', () => {
    /** One link for all, no question: its first `n` gifts funded, those in `gone` already taken by somebody. */
    function shared(chain: DemoChain, n: number, gone: readonly number[] = [], count?: number): ReturnType<typeof plainGift>[] {
        const secret = newSecret();
        const keys = Array.from({ length: Math.max(BATCH_MAX, count ?? 0) }, (_, i) => plainGift(secret, i));
        for (let i = 0; i < n; i++) chain.fund(keys[i]!.address, BigInt(10_000 + i * 1000));
        for (const i of gone) chain.steal(keys[i]!.address);
        go({ version: 1, secret, wrapper: 'signal', many: true, ...(count !== undefined ? { count } : {}) });
        return keys;
    }
    const opened = async (): Promise<void> => {
        await until(() => main().querySelector('.tap') !== null);
        await flush();
        (main().querySelector('.tap') as HTMLButtonElement).click();
    };
    const takeTo = async (): Promise<void> => {
        buttonByText(main(), t('pkg.take')).click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take')!, t('take.go')).click();
    };
    /** Every address the page reads from now on (one by one, or several at once). */
    const watchReads = (chain: DemoChain): string[] => {
        const seen: string[] = [];
        const read = chain.read.bind(chain);
        const many = chain.readMany.bind(chain);
        vi.spyOn(chain, 'read').mockImplementation(a => (seen.push(a), read(a)));
        vi.spyOn(chain, 'readMany').mockImplementation(as => (seen.push(...as), many(as)));
        return seen;
    };

    it('closed, the bar says the count and the badge stands aside; opened, the badge says it on the panel\'s edge, outside its scroll', async () => {
        const chain = createDemoChain();
        shared(chain, 5, [3, 4]);
        app = boot(chain);
        await until(() => main().querySelector('.invite') !== null && main().querySelector('.sbar-words')?.textContent === t('pkg.many.left.short', { k: 3, n: 5 }));
        await flush();
        expect(barSays()).toBe(true);
        expect(badge()).not.toBeNull();
        expect(seen()).toBe('');
        (main().querySelector('.tap') as HTMLButtonElement).click();
        await until(() => seen() === '3/5');
        expect(barSays()).toBe(false);
        const b = badge()!;
        // On the capsule itself, never inside what scrolls.
        expect(b.parentElement!.classList.contains('capsule')).toBe(true);
        expect(b.closest('.cap-scroll')).toBeNull();
        expect(b.getAttribute('aria-label')).toBe(t('pkg.many.left.short', { k: 3, n: 5 }));
        // No style written on it.
        expect(b.hasAttribute('style')).toBe(false);
    }, 30_000);

    it('taken home, the count goes down by the gift taken, and stays on the finished screen', async () => {
        const chain = createDemoChain();
        const keys = shared(chain, 4);
        app = boot(chain);
        await until(() => main().querySelector('.invite') !== null);
        await flush();
        (main().querySelector('.tap') as HTMLButtonElement).click();
        await until(() => seen() === '4/4');
        buttonByText(main(), t('pkg.take')).click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take')!, t('take.go')).click();
        let kind = '';
        await until(() => (void chain.read(keys[0]!.address).then(st => (kind = st.kind)), kind === 'taken'));
        await until(() => seen() === '3/4');
        expect(badge()!.getAttribute('aria-label')).toBe(t('pkg.many.left.short', { k: 3, n: 4 }));
    }, 30_000);

    it('the gift on screen taken by somebody else: the next one takes its place, and the badge says one fewer', async () => {
        const chain = createDemoChain();
        const keys = shared(chain, 3);
        app = boot(chain);
        await until(() => main().querySelector('.invite') !== null);
        await flush();
        (main().querySelector('.tap') as HTMLButtonElement).click();
        await until(() => seen() === '3/3');
        chain.steal(keys[0]!.address);
        await until(() => main().querySelector('.swap-note') !== null);
        await until(() => seen() === '2/3');
        expect(badge()!.getAttribute('aria-label')).toBe(t('pkg.many.left.short', { k: 2, n: 3 }));
        expect(barSays()).toBe(false);
    }, 30_000);

    it('every gift gone at once: the bar says so on the panel, and the badge stands aside', async () => {
        const chain = createDemoChain();
        shared(chain, 2, [0, 1]);
        app = boot(chain);
        await until(() => main().querySelector('.sbar-words')?.textContent === t('pkg.many.none.short'));
        await flush();
        expect(barSays()).toBe(true);
        expect(seen()).toBe('');
    }, 30_000);

    for (const count of [undefined, 100]) {
        it(`taken home${count !== undefined ? ' (a link of ' + count + ')' : ''}: only the gift's own place is read again, never the link's other gifts`, async () => {
            const chain = createDemoChain();
            const keys = shared(chain, 4, [], count);
            app = boot(chain);
            await opened();
            await until(() => seen() === '4/4');
            const reads = watchReads(chain);
            await takeTo();
            await until(() => main().textContent!.includes(t('take.done.title')));
            await until(() => seen() === '3/4');
            await flush(40);
            const got = [...reads];
            const own = (await Promise.all(keys.slice(0, 4).map(async k => ((await chain.read(k.address)).kind === 'taken' ? k.address : null)))).find(a => a !== null)!;
            expect(new Set(got)).toEqual(new Set([own]));
            expect(got.length).toBeLessThanOrEqual(2);
        }, 30_000);
    }

    it('a lost race, then the next gift taken by itself: the badge counts both gifts gone', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        shared(chain, 4);
        app = boot(chain);
        await opened();
        await until(() => seen() === '4/4');
        chain.nextVerdict('conflict', 5);
        await takeTo();
        await until(() => main().textContent!.includes(t('take.done.title')));
        await until(() => seen() === '2/4');
    }, 30_000);

    it('the last gift taken home: "0/n", in the badge\'s own quiet colours', async () => {
        const chain = createDemoChain();
        shared(chain, 1, [], undefined);
        app = boot(chain);
        await opened();
        await until(() => seen() === '1/1');
        await takeTo();
        await until(() => seen() === '0/1');
        expect(badge()!.hasAttribute('data-tone')).toBe(false);
    }, 30_000);

    it('drawn again in another language: the same figure, said in that language, on the new panel', async () => {
        const chain = createDemoChain();
        shared(chain, 5, [3, 4]);
        app = boot(chain);
        await opened();
        await until(() => seen() === '3/5');
        const before = document.querySelector('.capsule');
        setLang('vi');
        await until(() => badge()?.getAttribute('aria-label') === t('pkg.many.left.short', { k: 3, n: 5 }) && document.querySelector('.capsule') !== before);
        expect(seen()).toBe('3/5');
        expect(badge()!.parentElement).toBe(document.querySelector('.capsule'));
        setLang('en');
    }, 30_000);

    it('a gift that could not be read makes the count "at least": no badge', async () => {
        const chain = createDemoChain();
        const keys = shared(chain, 3);
        const read = chain.read.bind(chain);
        vi.spyOn(chain, 'read').mockImplementation(a => (a === keys[1]!.address ? Promise.reject(new Error('down')) : read(a)));
        app = boot(chain);
        await opened();
        await until(() => main().querySelector('.amount-block') !== null);
        await flush(20);
        expect(badge()).not.toBeNull();
        expect(seen()).toBe('');
    }, 30_000);

    it('a big link (it says how many it holds): the exact count once every place is read', async () => {
        const chain = createDemoChain();
        shared(chain, 6, [5], 100);
        app = boot(chain);
        await opened();
        await until(() => seen() === '5/6');
        expect(badge()!.getAttribute('aria-label')).toBe(t('pkg.many.left.short', { k: 5, n: 6 }));
    }, 30_000);

    it('a timed shared link once its time has come: the badge as on any shared link', async () => {
        setTimedGiftsForTests(true);
        const T = T_2027;
        const chain = createDemoChain();
        chain.setClock(Array.from({ length: 11 }, (_, i) => T + 86_400 - (10 - i) * 600), 900_000);
        setClockSource(async () => (await chain.chainTime()).time);
        const secret = newSecret();
        [0, 1, 2].forEach(i => chain.fund(lockedPlace(deriveKey(secret, i), T).address, BigInt(5_000 + i * 1_000)));
        go({ version: 1, secret, wrapper: 'signal', many: true, opensAt: T });
        app = boot(chain);
        await opened();
        await until(() => seen() === '3/3');
    }, 30_000);
});

describe('screens with no count to say', () => {
    it('one gift, a batch\'s own link, a timed gift and a riddle have no badge, opened or not', async () => {
        const cases: ((chain: DemoChain) => Promise<void> | void)[] = [
            // One gift.
            chain => {
                const secret = newSecret();
                chain.fund(plainGift(secret).address, 10_000n);
                go({ version: 1, secret, wrapper: 'signal' });
            },
            // A batch's own link: each person's link is a link to one gift.
            chain => {
                const secret = newSecret();
                chain.fund(plainGift(secret).address, 7_000n);
                go({ version: 1, secret, wrapper: 'lixi' });
            },
            // A timed gift, waiting for its time.
            chain => {
                const secret = newSecret();
                go({ version: 1, secret, wrapper: 'signal', opensAt: (Math.floor(Date.now() / 60_000) + 1440) * 60 });
                void chain;
            },
            // A riddle.
            async chain => {
                const secret = newSecret();
                const key = plainGift(await riddleRoot(secret, 'cat'));
                chain.fund(key.address, 8_888n);
                go({ version: 1, secret, wrapper: 'lixi', riddle: 'What says meow?', spot: key.pkh });
            },
        ];
        for (const make of cases) {
            const chain = createDemoChain();
            await make(chain);
            app = boot(chain);
            await flush(20);
            const tap = main().querySelector<HTMLButtonElement>('.tap');
            if (tap) {
                tap.click();
                await flush(20);
            }
            expect(badge()).toBeNull();
            app.stop();
            app = null;
            destroyCapsules();
        }
    }, 60_000);
});

describe('a guarded link', () => {
    /** A guarded link of `n` gifts left with the guard and paid for; `look`: what its looks say besides. */
    async function guarded(n: number, look: Record<string, unknown> = {}): Promise<{ chain: DemoChain; frag: string; guard: ReturnType<typeof fakeGuard>; places: string[] }> {
        const chain = createDemoChain();
        const guard = fakeGuard(chain);
        const k = newSecret();
        const m = newSecret();
        const keys = Array.from({ length: n }, (_, i) => deriveKey(m, i));
        const places = keys.map(key => plainPlace(key).address);
        const g = await makeGuarded(k, m, undefined, keys, { when: { kind: 'now' }, windowSec: 0, perNet: 3 });
        expect(await guard.send('new', JSON.stringify({ ...newToWire(g.body), rule: g.rule }))).toEqual({ ok: true });
        places.forEach((p, i) => chain.fund(p, BigInt(100_000 + i * 1000), { txid: 'ab'.repeat(32), outIdx: i }));
        // The giver's page tells the guard which payment paid for them: its count is then exact.
        expect(await guard.ask('funded', { lid: b64urlEncode(g.body.lid), giverProof: b64urlEncode(giverProofOf(m)), txids: ['ab'.repeat(32)] }, 'giver-net')).toEqual({ ok: true });
        const send = guard.send;
        (guard as { send: typeof send }).send = async (op, body) => {
            const a = (await send(op, body)) as Record<string, unknown> | null;
            return op === 'look' && a !== null && typeof a === 'object' && a.look !== undefined ? { look: { ...(a.look as object), ...look } } : a;
        };
        const url = encodeLink({ version: 1, secret: k, wrapper: 'signal', many: true, guarded: g.guarded }, location.origin);
        return { chain, guard, frag: url.slice(url.indexOf('#')), places };
    }
    const openIt = (w: { chain: DemoChain; frag: string; guard: ReturnType<typeof fakeGuard>; places?: string[] }): void => {
        history.replaceState(null, '', '/' + w.frag);
        app = boot(w.chain, { stay: true, guard: w.guard });
    };

    it('the gift on screen, closed or open: the guard\'s own count, the gift handed here among those left', async () => {
        openIt(await guarded(3));
        await until(() => main().querySelector('.invite') !== null);
        await until(() => seen() === '3/3');
        expect(barSays()).toBe(false);
        expect(badge()!.getAttribute('aria-label')).toBe(t('pkg.many.left.short', { k: 3, n: 3 }));
        (main().querySelector('.tap') as HTMLButtonElement).click();
        await until(() => main().querySelector('.amount-block') !== null);
        expect(seen()).toBe('3/3');
    }, 30_000);

    it('a link of 1000 gifts says 997/1000; a count the guard is not sure of says "about"', async () => {
        openIt(await guarded(3, { count: 1000, left: 997, exact: true }));
        await until(() => seen() === '997/1000');
        expect(badge()!.getAttribute('aria-label')).toBe(t('pkg.many.left.short', { k: 997, n: 1000 }));
        app!.stop();
        app = null;
        destroyCapsules();
        forgetGuarded();
        forgetSeat();
        openIt(await guarded(3, { count: 1000, left: 997, exact: false }));
        await until(() => seen() === '≈997/1000');
        expect(badge()!.getAttribute('aria-label')).toBe(t('pkg.bar.left.about', { k: 997, n: 1000 }));
    }, 30_000);
    it('taken home: no badge on the finished screen (the guard may still count the gift), nor once drawn again', async () => {
        const w = await guarded(3);
        openIt(w);
        await until(() => seen() === '3/3');
        (main().querySelector('.tap') as HTMLButtonElement).click();
        await until(() => main().querySelector('.amount-block') !== null);
        buttonByText(main(), t('pkg.take')).click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take')!, t('take.go')).click();
        await until(() => main().textContent!.includes(t('take.done.title')));
        await flush(20);
        expect(badge()).toBeNull();
        setLang('vi');
        await flush(40);
        expect(badge()).toBeNull();
        setLang('en');
    }, 30_000);

    it('a new look while the gift is on screen moves the badge; a look with none left takes it away', async () => {
        const look: Record<string, unknown> = {};
        openIt(await guarded(3, look));
        await until(() => seen() === '3/3');
        // The device slept: the page looks at the guard again.
        const real = Date.now.bind(Date);
        let ahead = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => real() + ahead);
        look.left = 2;
        ahead = 60_000;
        await until(() => seen() === '2/3');
        look.left = 0;
        ahead = 120_000;
        await until(() => badge()?.hidden === true);
        expect(seen()).toBe('');
    }, 30_000);

    it('the gift on screen taken by somebody else: the bar comes back with the count, and the badge stands aside', async () => {
        const w = await guarded(3);
        openIt(w);
        await until(() => seen() === '3/3');
        // Somebody else takes the gift on screen (and the others with it: which one this page holds does not matter here).
        w.places.forEach(p => w.chain.steal(p));
        await until(() => barSays());
        expect(seen()).toBe('');
    }, 30_000);
});

describe('where it stands', () => {
    const css = (f: string): string => readFileSync(join(__dirname, '../styles', f), 'utf8');
    const rule = (src: string, sel: string): string => {
        const at = src.indexOf(sel + ' {');
        expect(at).toBeGreaterThanOrEqual(0);
        return src.slice(at, src.indexOf('}', at));
    };
    it('the zoom button stands on the card as the card stands on the screen (a phone\'s safe area too), so it never covers the badge', () => {
        const base = 'max(var(--edge), env(safe-area-inset-bottom))';
        expect(rule(css('capsule.css'), '.capsule.layout-body')).toContain(`bottom: calc(${base} + var(--kb))`);
        expect(rule(css('capsule.css'), '.look-btn')).toContain(`bottom: calc(var(--cap-h) + var(--kb, 0px) + ${base} + 14px)`);
    });
    it('it goes with the card stepped down to a strip, and a cut corner opens its clip above it', () => {
        const nx = css('nx.css');
        expect(nx).toContain('.capsule.is-low > .nx { display: none; }');
        expect(nx).toMatch(/:root\[data-corner="cut"\] \.capsule\.layout-body:has\(> \.nx:not\(\[hidden\]\)\)/);
    });
});
