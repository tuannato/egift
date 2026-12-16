/**
 * The story opening by itself after "done" (`storyEntry.ts`): 2 s after the gift is home, on a gift whose link names a
 * wrapper with a story and that is drawn in it, for every such gift, never under reduced motion or light
 * graphics or on a hidden page, never after a touch, a key or a scroll in the wait, and only if it is all here within
 * 6 s. It is tried once per gift address on a page, whatever paints the screen again. The sound is never woken for it.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/* The stage, stood in for. While `art.hold` is set, each stage carries a picture that has not arrived yet. */
const art = vi.hoisted(() => ({ hold: false, imgs: [] as HTMLImageElement[] }));
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return {
        ...real,
        mountStage: (host: HTMLElement, def: unknown, opts: { onReveal?: () => void }) => {
            if (art.hold) {
                const img = document.createElement('img');
                Object.defineProperty(img, 'complete', { value: false });
                host.append(img);
                art.imgs.push(img);
            }
            return fakeMountStage(host, def, opts);
        },
    };
});
const woken = vi.hoisted(() => ({ n: 0 }));
vi.mock('./sound', async orig => {
    const real = await orig<typeof import('./sound')>();
    return {
        ...real,
        wake: () => {
            woken.n += 1;
            return real.wake();
        },
    };
});

import '../i18n/all';
import { createDemoChain, encodeLink, newSecret } from '../core';
import type { DemoChain, PackageLink } from '../core';
import { plainGift } from '../core/testkit';
import { setLang, t } from '../i18n';
import { story as ecash } from '../stories/beats-ecash';
import { setLowGraphics } from './calm';
import { destroyCapsules } from './capsule';
import { h } from './dom';
import { track } from './busy';
import { closeStory, isStoryOpen, resetStoryEntry, setStoryLiveForTests, setStoryLoaders, storyAllow, storyLand, storyLeave, storyPill, storyScreen, storySeen, type StoryFacts, type StoryLoaders } from './storyEntry';
import { words as en } from './storyWords/storyWords-ecash-en';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
// The player's file, loaded once before any clock is stood in for.
beforeAll(async () => {
    await import('./story');
});
beforeEach(() => {
    resetPage('en');
    woken.n = 0;
    art.hold = false;
    art.imgs.length = 0;
});
afterEach(() => {
    vi.useRealTimers();
    closeStory();
    app?.stop();
    app = null;
    destroyCapsules();
    setStoryLiveForTests(null);
    setStoryLoaders(null);
    setLowGraphics(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    setLang('en');
});

/** Loaders that answer at once, or when a test says so; what the player was asked to open is kept. */
function loaders(held = false, fails?: 'player' | 'story' | 'words'): StoryLoaders & { calls: number; autos: boolean[]; answer(ok: boolean): void } {
    const waiting: { ok: () => void; bad: (e: unknown) => void }[] = [];
    const later = <T,>(v: () => T | Promise<T>, which?: string): Promise<T> => {
        l.calls += 1;
        if (which !== undefined && which === fails) return Promise.reject(new TypeError('Failed to fetch'));
        if (!held) return Promise.resolve(v());
        return new Promise<T>((ok, bad) => waiting.push({ ok: () => ok(v()), bad }));
    };
    const l = {
        calls: 0,
        autos: [] as boolean[],
        player: () =>
            later(() => import('./story'), 'player').then(m => ({
                openStory: (o: Parameters<typeof m.openStory>[0]) => {
                    l.autos.push(o.auto);
                    return m.openStory(o);
                },
            })),
        story: () => later(() => ecash, 'story'),
        words: () => later(() => en, 'words'),
        answer(ok: boolean) {
            for (const w of waiting.splice(0)) (ok ? w.ok() : w.bad(new TypeError('Failed to fetch')));
        },
    };
    return l;
}

const sheet = (): HTMLElement | null => document.querySelector('.story');
const pill = (): HTMLButtonElement | null => document.querySelector('.story-pill');
const FAKE: Parameters<typeof vi.useFakeTimers>[0] = { toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] };

/** "Done" on a gift in the `ecash` wrapper, named by its link. */
const DONE: StoryFacts = { kind: 'plain', addr: 'ecash:qa', state: 'funded', opened: true, revealed: true, finished: true, whole: true, tookHere: true, locked: true, autoTake: false, final: true, token: false, named: 'ecash', drawn: 'ecash' };
function frame(f: StoryFacts = DONE): HTMLButtonElement {
    const shell = h('div', { class: 'shell' }, h('main', null));
    shell.append(...storyPill(f.kind));
    document.body.append(shell);
    storyAllow(f);
    return pill()!;
}

describe('the wait and the fetch', () => {
    it('opens by itself 2000 ms after "done", the three files asked for at once, never waking the sound; counted as seen on this page', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders();
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(1999);
        expect(l.calls).toBe(0);
        await vi.advanceTimersByTimeAsync(1);
        expect(l.calls).toBe(3);
        await vi.advanceTimersByTimeAsync(10);
        expect(sheet()).not.toBeNull();
        expect(l.autos).toEqual([true]);
        expect(woken.n).toBe(0);
        expect(storySeen('ecash')).toBe(true);
        // Seen now: the control is small and still.
        expect(pill()!.classList.contains('is-small')).toBe(true);
    });

    for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
        it(`a ${ev} in the wait cancels it, and in the fetch too; for this gift, for good on this page`, async () => {
            vi.useFakeTimers(FAKE);
            const l = loaders(true);
            setStoryLoaders(l);
            frame();
            await vi.advanceTimersByTimeAsync(1000);
            document.body.dispatchEvent(new Event(ev, { bubbles: true }));
            await vi.advanceTimersByTimeAsync(10_000);
            expect(l.calls).toBe(0);
            // Drawn again: it is not tried again.
            storyAllow(DONE);
            await vi.advanceTimersByTimeAsync(10_000);
            expect(l.calls).toBe(0);
            // Another gift on the same page is its own case; a touch while its files come cancels it there.
            storyAllow({ ...DONE, addr: 'ecash:qb' });
            await vi.advanceTimersByTimeAsync(2000);
            expect(l.calls).toBe(3);
            document.body.dispatchEvent(new Event(ev, { bubbles: true }));
            l.answer(true);
            await vi.advanceTimersByTimeAsync(100);
            expect(sheet()).toBeNull();
            expect(isStoryOpen()).toBe(false);
            expect(storySeen('ecash')).toBe(false);
        });
    }

    it('only if all of it is here within 6 s of "done"', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders(true);
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(6001);
        expect(l.calls).toBe(3);
        l.answer(true);
        await vi.advanceTimersByTimeAsync(100);
        expect(sheet()).toBeNull();
        // Its files no longer count as coming: a press works.
        expect(isStoryOpen()).toBe(false);
        resetPage('en');
        const l2 = loaders(true);
        setStoryLoaders(l2);
        frame();
        await vi.advanceTimersByTimeAsync(5900);
        l2.answer(true);
        await vi.advanceTimersByTimeAsync(50);
        expect(sheet()).not.toBeNull();
    });

    it('a file that cannot be fetched: nothing is shown, said or kept, and it is not tried again', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders(true);
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(2000);
        l.answer(false);
        await vi.advanceTimersByTimeAsync(100);
        expect(sheet()).toBeNull();
        expect(document.querySelector('.story-pill-say')!.textContent).toBe('');
        expect(pill()!.classList.contains('is-note')).toBe(false);
        expect(storySeen('ecash')).toBe(false);
        storyAllow(DONE);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(l.calls).toBe(3);
    });

    for (const one of ['player', 'story', 'words'] as const) {
        it(`the ${one} alone cannot be fetched: nothing is shown, said or kept`, async () => {
            vi.useFakeTimers(FAKE);
            const l = loaders(false, one);
            setStoryLoaders(l);
            frame();
            await vi.advanceTimersByTimeAsync(2100);
            expect(l.calls).toBe(3);
            expect(sheet()).toBeNull();
            expect(isStoryOpen()).toBe(false);
            expect(document.querySelector('.story-pill-say')!.textContent).toBe('');
            expect(storySeen('ecash')).toBe(false);
        });
    }

    it('the first picture never arrives in time: nothing is shown, and it is not counted as seen', async () => {
        vi.useFakeTimers(FAKE);
        art.hold = true;
        const l = loaders();
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(2010);
        expect(l.calls).toBe(3);
        // Dropped by a touch while its pictures come.
        document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        for (const img of art.imgs) img.dispatchEvent(new Event('load'));
        await vi.advanceTimersByTimeAsync(2000);
        expect(sheet()).toBeNull();
        expect(storySeen('ecash')).toBe(false);
    });

    it('an operation in flight when the files are here: not opened', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders(true);
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(2000);
        let end!: () => void;
        void track(new Promise<void>(r => (end = r)));
        l.answer(true);
        await vi.advanceTimersByTimeAsync(100);
        expect(sheet()).toBeNull();
        end();
    });

    it('the gift\'s screen is left during the wait: nothing is fetched', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders();
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(1000);
        storyLeave();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(l.calls).toBe(0);
    });

    it('its fetch dropped, a press starts another: the late answer of the first does not end the second', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders(true);
        setStoryLoaders(l);
        const p = frame();
        await vi.advanceTimersByTimeAsync(2000);
        expect(l.calls).toBe(3);
        document.body.dispatchEvent(new Event('keydown', { bubbles: true }));
        expect(isStoryOpen()).toBe(false);
        const l2 = loaders(true);
        setStoryLoaders(l2);
        p.click();
        expect(l2.calls).toBe(3);
        // The first fetch's files come late; the press's are still coming.
        l.answer(false);
        await vi.advanceTimersByTimeAsync(0);
        expect(isStoryOpen()).toBe(true);
        p.click();
        expect(l2.calls).toBe(3);
        l2.answer(true);
        await vi.advanceTimersByTimeAsync(50);
        expect(sheet()).not.toBeNull();
    });

    it('the screen is left during the wait: nothing is fetched', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders();
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(1000);
        destroyCapsules();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(l.calls).toBe(0);
    });
});

describe('each condition, removed in turn', () => {
    const cases: [string, () => void, StoryFacts][] = [
        ['a wrapper with no story', () => {}, { ...DONE, named: 'wafer', drawn: 'wafer' }],
        ['a link that names the wrapper, drawn in another (a fallback)', () => {}, { ...DONE, drawn: 'bauhaus' }],
        ['not "done": open, not home', () => setStoryLiveForTests(['done:plain', 'done:shared', 'plain']), { ...DONE, finished: false, whole: false, tookHere: false, locked: false }],
        ['home, but something left', () => {}, { ...DONE, whole: false }],
        ['taken home, but not in this tab', () => {}, { ...DONE, tookHere: false }],
        ['a guarded link while it is not live', () => setStoryLiveForTests(['done:plain', 'done:shared']), { ...DONE, kind: 'guarded' }],
        ['reduced motion', () => vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })), DONE],
        ['light graphics', () => setLowGraphics(true), DONE],
        ['a hidden page', () => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }), DONE],
    ];
    for (const [name, set, f] of cases) {
        it(name, async () => {
            vi.useFakeTimers(FAKE);
            const l = loaders();
            setStoryLoaders(l);
            set();
            resetStoryEntry();
            setStoryLoaders(l);
            if (name.startsWith('not "done"') || name.startsWith('a guarded link')) set();
            frame(f);
            await vi.advanceTimersByTimeAsync(10_000);
            expect(l.calls).toBe(0);
            expect(sheet()).toBeNull();
        });
    }

    it('light graphics on at "done", switched off later (the screen drawn again): never opened', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders();
        setStoryLoaders(l);
        setLowGraphics(true);
        frame();
        await vi.advanceTimersByTimeAsync(60_000);
        setLowGraphics(false);
        storyAllow(DONE);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
    });

    it('the page hidden at "done", seen again and drawn again: never opened', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders();
        setStoryLoaders(l);
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        frame();
        await vi.advanceTimersByTimeAsync(30_000);
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
        storyAllow(DONE);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(l.calls).toBe(0);
    });

    it('"done" drawn again during the wait: the 2 s still count from the first "done"', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders();
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(1500);
        storyAllow(DONE);
        await vi.advanceTimersByTimeAsync(500);
        expect(l.calls).toBe(3);
    });

    it('the page hidden during the wait: not opened', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders();
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(1000);
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(sheet()).toBeNull();
    });
});

describe('the stories this page has shown: in memory only', () => {
    it('shown: nothing is written to storage; a new page load starts with the control expanded, and the story opens by itself again', async () => {
        const dump = (st: Storage): string[] => Array.from({ length: st.length }, (_, i) => `${st.key(i)}=${st.getItem(st.key(i)!)}`).sort();
        const snap = (): string => JSON.stringify([dump(localStorage), dump(sessionStorage)]);
        localStorage.setItem('gift.lang', 'en');
        const before = snap();
        vi.useFakeTimers(FAKE);
        setStoryLoaders(loaders());
        frame();
        await vi.advanceTimersByTimeAsync(2100);
        expect(sheet()).not.toBeNull();
        closeStory();
        expect(storySeen('ecash')).toBe(true);
        expect(pill()!.classList.contains('is-small')).toBe(true);
        expect(snap()).toBe(before);
        // A new page load.
        resetStoryEntry();
        document.body.replaceChildren();
        const l = loaders();
        setStoryLoaders(l);
        const p = frame({ ...DONE, addr: 'ecash:qc' });
        expect(storySeen('ecash')).toBe(false);
        expect(p.classList.contains('is-small')).toBe(false);
        expect(p.classList.contains('is-new')).toBe(true);
        await vi.advanceTimersByTimeAsync(2100);
        expect(l.calls).toBe(3);
        expect(sheet()).not.toBeNull();
        expect(l.autos).toEqual([true]);
        expect(snap()).toBe(before);
    });

    it('two gifts in the same wrapper on one page: each opens it by itself once; a gift\'s "done" drawn again does not', async () => {
        vi.useFakeTimers(FAKE);
        const l = loaders();
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(2100);
        expect(sheet()).not.toBeNull();
        closeStory();
        expect(storySeen('ecash')).toBe(true);
        // The same gift's "done" drawn again: not again.
        storyAllow(DONE);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(l.calls).toBe(3);
        expect(sheet()).toBeNull();
        // Another gift: it opens by itself, though the story was shown already.
        storyAllow({ ...DONE, addr: 'ecash:qb' });
        await vi.advanceTimersByTimeAsync(2100);
        expect(l.calls).toBe(6);
        expect(sheet()).not.toBeNull();
        closeStory();
        // Each drawn again: neither opens again.
        storyAllow(DONE);
        storyAllow({ ...DONE, addr: 'ecash:qb' });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(l.calls).toBe(6);
        expect(sheet()).toBeNull();
        expect(l.autos).toEqual([true, true]);
    });

    it('a story shown by a press counts too, anywhere on the page', async () => {
        setStoryLoaders(loaders());
        frame({ ...DONE, named: 'wafer', drawn: 'wafer' }).click();
        await vi.waitFor(() => expect(sheet()).not.toBeNull());
        expect(storySeen('ecash')).toBe(true);
    });

    it('storage refused: nothing breaks', async () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('refused');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('refused');
        });
        vi.useFakeTimers(FAKE);
        const l = loaders();
        setStoryLoaders(l);
        resetStoryEntry();
        setStoryLoaders(l);
        frame();
        await vi.advanceTimersByTimeAsync(2100);
        expect(sheet()).not.toBeNull();
        closeStory();
        expect(storySeen('ecash')).toBe(true);
        storyAllow({ ...DONE, addr: 'ecash:qe' });
        await vi.advanceTimersByTimeAsync(2100);
        expect(l.calls).toBe(6);
        expect(sheet()).not.toBeNull();
    });
});

/* ------------------------------------------------------------------ on the real gift screen */

const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out: ' + (document.body.textContent ?? '').slice(0, 300));
        await new Promise(r => setTimeout(r, 10));
    }
}
const wait = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
async function homeIn(wrapper: string): Promise<DemoChain> {
    const chain = createDemoChain({ delayMs: 1 });
    const secret = newSecret();
    chain.fund(plainGift(secret).address, 8_000n);
    const link: PackageLink = { version: 1, secret, wrapper };
    const url = encodeLink(link, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    app = boot(chain, { stay: true });
    await until(() => main().querySelector('.tap') !== null);
    await flush();
    (main().querySelector('.tap') as HTMLButtonElement).click();
    await flush();
    [...main().querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
    await until(() => [...main().querySelectorAll('button')].some(b => b.textContent === t('pkg.take')));
    buttonByText(main(), t('pkg.take')).click();
    await flush();
    type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
    buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
    await until(() => main().querySelector('.done') !== null);
    return chain;
}

describe('on a gift\'s "done" screen', () => {
    it('in the ecash wrapper: the sheet opens by itself about 2 s after "done", over "done"', async () => {
        const l = loaders();
        setStoryLoaders(l);
        await homeIn('ecash');
        await wait(1500);
        expect(l.calls).toBe(0);
        await until(() => sheet() !== null, 3000);
        expect(l.autos).toEqual([true]);
        expect(main().querySelector('.done')).not.toBeNull();
        expect(woken.n).toBeGreaterThan(0); // the press on the capsule woke it; the opening did not add one
    });

    it('in another wrapper: never by itself', async () => {
        const l = loaders();
        setStoryLoaders(l);
        await homeIn('wafer');
        await wait(3000);
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
    });

    it('the test kit\'s default loaders are inert: nothing ever opens, and nothing is left counted as coming', async () => {
        await homeIn('ecash');
        await wait(6500);
        expect(sheet()).toBeNull();
        expect(isStoryOpen()).toBe(false);
        expect([...document.body.children].some(e => e.hasAttribute('inert'))).toBe(false);
        expect(storySeen('ecash')).toBe(false);
    });

    it('light graphics on when the gift comes home, switched off a moment later: the sheet never opens', async () => {
        const l = loaders();
        setStoryLoaders(l);
        setLowGraphics(true);
        await homeIn('ecash');
        await wait(500);
        setLowGraphics(false);
        await flush(12);
        expect(main().querySelector('.done')).not.toBeNull();
        await wait(3000);
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
    });

    it('cancelled by a touch, then the language changed (or light graphics switched): never tried again for that gift', async () => {
        for (const change of ['language', 'graphics'] as const) {
            resetPage('en');
            const l = loaders();
            setStoryLoaders(l);
            await homeIn('ecash');
            document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
            if (change === 'language') setLang('de');
            else {
                setLowGraphics(true);
                await flush();
                setLowGraphics(false);
            }
            await flush(12);
            expect(main().querySelector('.done'), change).not.toBeNull();
            await wait(6000);
            expect(l.calls, change).toBe(0);
            expect(sheet(), change).toBeNull();
            app!.stop();
            app = null;
            destroyCapsules();
            setLang('en');
        }
    }, 30_000);
});

describe('the focus after the screen under the sheet is replaced', () => {
    const OPEN: StoryFacts = { ...DONE, finished: false, whole: false, tookHere: false, locked: false };
    /** The control on an open gift, its sheet opened by a press, and then the screen under it replaced. */
    async function replaced(): Promise<void> {
        setStoryLoaders(loaders());
        frame(OPEN).click();
        for (let i = 0; i < 50 && sheet() === null; i++) await flush();
        expect(sheet()).not.toBeNull();
        destroyCapsules();
        expect(isStoryOpen()).toBe(false);
        (document.activeElement as HTMLElement | null)?.blur();
    }
    const lines = (): HTMLElement => {
        const below = h('div', { class: 'below' }, h('p', { class: 'state-title' }, 'a line'));
        document.querySelector('main')!.append(below);
        return below;
    };

    it('the next gift screen gets the focus, on its main line', async () => {
        await replaced();
        const below = lines();
        storyAllow(OPEN);
        storyLand(below);
        expect(document.activeElement).toBe(below.querySelector('.state-title'));
    });

    it('the hold a screen named is forgotten with that screen: a sheet opened before the next one names its own shows no clock', async () => {
        setStoryLoaders(loaders());
        frame(OPEN);
        storyLand(lines(), () => ({ left: 100, runs: true, second: false }));
        destroyCapsules();
        storyAllow(OPEN);
        pill()!.click();
        for (let i = 0; i < 50 && sheet() === null; i++) await flush();
        expect(sheet()!.querySelector('.story-go')).not.toBeNull();
        expect(sheet()!.querySelector('.story-hold')).toBeNull();
    });

    it('a screen with no gift drawn in between (a question, a waiting room): a gift screen after it does not take the focus', async () => {
        await replaced();
        storyScreen();
        const below = lines();
        storyAllow(OPEN);
        storyLand(below);
        expect(document.activeElement).toBe(document.body);
    });
});
