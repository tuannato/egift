/**
 * "What is eCash?" on a gift's screen (`storyPill` in `storyEntry.ts`): a button in the page's frame, right after
 * `main`, hidden until the gift's screen shows it. It shows on the "done" screen of a plain or a shared link; it opens
 * the story there, and the sheet it opened never outlives the screen it was opened over.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* The stage, stood in for. Each gift stage (not the sheet's) notes, as it is taken down, whether a sheet still stands. */
const torn = vi.hoisted(() => ({ underSheet: 0 }));
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return {
        ...real,
        mountStage: (host: HTMLElement, def: unknown, opts: { onReveal?: () => void }) => {
            const st = fakeMountStage(host, def, opts);
            if (host.closest('.story') !== null) return st;
            return {
                ...st,
                get state() {
                    return st.state;
                },
                destroy: () => {
                    if (document.querySelector('.story') !== null) torn.underSheet += 1;
                    st.destroy();
                },
            };
        },
    };
});
/* What the gift's screen tells the control each time it draws. */
const told = vi.hoisted(() => [] as unknown[]);
vi.mock('./storyEntry', async orig => {
    const real = await orig<typeof import('./storyEntry')>();
    return {
        ...real,
        storyAllow: (f: Parameters<typeof real.storyAllow>[0]) => {
            told.push(f);
            return real.storyAllow(f);
        },
    };
});

import '../i18n/all';
import { createDemoChain, encodeLink, newSecret, setTimedGiftsForTests } from '../core';
import type { DemoChain, PackageLink } from '../core';
import { T_2027, plainGift } from '../core/testkit';
import { ALL_LANGS, setLang, t } from '../i18n';
import { story as ecash } from '../stories/beats-ecash';
import { startApp } from './app';
import { track } from './busy';
import { setLowGraphics } from './calm';
import { destroyCapsules } from './capsule';
import { h } from './dom';
import * as ALL from './screens/all';
import { LIVE, closeStory, isStoryOpen, resetStoryEntry, setStoryLiveForTests, setStoryLoaders, storyAllow, storyPill, watchStory, type StoryFacts, type StoryLoaders } from './storyEntry';
import { words as en } from './storyWords/storyWords-ecash-en';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { setReloadForTests } from './staleBuild';

let app: Booted | null = null;
let stop: (() => void) | null = null;
beforeEach(() => {
    resetPage('en');
    told.length = 0;
    torn.underSheet = 0;
});
afterEach(() => {
    vi.useRealTimers();
    closeStory();
    app?.stop();
    app = null;
    stop?.();
    stop = null;
    destroyCapsules();
    setStoryLiveForTests(null);
    setStoryLoaders(null);
    setReloadForTests(null);
    setTimedGiftsForTests(null);
    setLowGraphics(false);
    vi.unstubAllGlobals();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    setLang('en');
});

/** Loaders that answer at once, or when a test says so. */
function loaders(held = false): StoryLoaders & { calls: number; answer(ok: boolean): void } {
    const waiting: { ok: () => void; bad: (e: unknown) => void }[] = [];
    const later = <T,>(v: () => T): Promise<T> => {
        l.calls += 1;
        if (!held) return Promise.resolve(v());
        return new Promise<T>((ok, bad) => waiting.push({ ok: () => ok(v()), bad }));
    };
    const l = {
        calls: 0,
        player: () => later(() => import('./story')).then(m => m),
        story: () => later(() => ecash),
        words: () => later(() => en),
        answer(ok: boolean) {
            for (const w of waiting.splice(0)) (ok ? w.ok() : w.bad(new TypeError('Failed to fetch')));
        },
    };
    return l;
}

const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
const pill = (root: ParentNode = document): HTMLButtonElement | null => root.querySelector('.story-pill');
const sheet = (): HTMLElement | null => document.querySelector('.story');
const isDone = (): boolean => main().querySelector('.done') !== null;
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out: ' + (document.body.textContent ?? '').slice(0, 300));
        await new Promise(r => setTimeout(r, 10));
    }
}

function openLink(link: PackageLink, chain: DemoChain): void {
    const url = encodeLink(link, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    app = boot(chain, { stay: true });
}
function plainLink(sats = 8_000n): { link: PackageLink; chain: DemoChain; address: string } {
    const chain = createDemoChain({ delayMs: 1 });
    const secret = newSecret();
    const address = plainGift(secret).address;
    chain.fund(address, sats);
    return { link: { version: 1, secret, wrapper: 'lixi' }, chain, address };
}
function sharedLink(): { link: PackageLink; chain: DemoChain } {
    const chain = createDemoChain({ delayMs: 1 });
    const secret = newSecret();
    for (const i of [0, 1, 2]) chain.fund(plainGift(secret, i).address, 5_000n);
    return { link: { version: 1, secret, wrapper: 'lixi', many: true }, chain };
}
async function unwrap(): Promise<void> {
    await until(() => main().querySelector('.tap') !== null);
    await flush();
    (main().querySelector('.tap') as HTMLButtonElement).click();
    await flush();
    [...main().querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
    await until(() => [...main().querySelectorAll('button')].some(b => b.textContent === t('pkg.take')));
}
async function takeHome(): Promise<void> {
    buttonByText(main(), t('pkg.take')).click();
    await flush();
    type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
    buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
    await until(isDone);
    await flush(12);
}
async function done(kind: 'plain' | 'shared' = 'plain'): Promise<void> {
    const g = kind === 'plain' ? plainLink() : sharedLink();
    openLink(g.link, g.chain);
    await unwrap();
    await takeHome();
}

describe('the control in the frame', () => {
    it('is the next sibling of main, a button named "What is eCash?" with the mark hidden from readers, and a status line after it', async () => {
        await done();
        const p = pill()!;
        expect(main().nextElementSibling).toBe(p);
        expect(p.parentElement!.classList.contains('shell')).toBe(true);
        expect(p.tagName).toBe('BUTTON');
        expect(p.type).toBe('button');
        expect(p.textContent).toBe(t('story.cta.ecash'));
        expect(p.querySelector('.story-pill-mark svg')!.getAttribute('aria-hidden')).toBe('true');
        expect(p.querySelector('.story-pill-mark')!.textContent).toBe('');
        const say = p.nextElementSibling as HTMLElement;
        expect(say.className).toBe('story-pill-say');
        expect(say.getAttribute('role')).toBe('status');
        expect(say.textContent).toBe('');
        // Nothing in it is styled from script: every state is a class or an attribute.
        expect(p.hasAttribute('style')).toBe(false);
        expect([...p.querySelectorAll('*')].some(e => e.hasAttribute('style'))).toBe(false);
        expect(document.querySelectorAll('.story-pill').length).toBe(1);
    });

    it('is named in every language, the same name small or expanded', () => {
        for (const l of ALL_LANGS) {
            setLang(l);
            const [p] = storyPill('plain');
            expect(p!.textContent, l).toBe(t('story.cta.ecash'));
            p!.classList.add('is-small');
            expect(p!.querySelector('.story-pill-text')!.textContent, l).toBe(t('story.cta.ecash'));
        }
    });

    it('is shown on every screen of a plain link; on a shared link only on "done" (at this stage)', async () => {
        const g = plainLink();
        openLink(g.link, g.chain);
        await until(() => main().querySelector('.tap') !== null);
        await flush();
        expect(pill()!.hidden).toBe(false);
        await unwrap();
        expect(pill()!.hidden).toBe(false);
        await takeHome();
        expect(pill()!.hidden).toBe(false);
        expect(pill()!.disabled).toBe(false);
        app!.stop();
        app = null;
        destroyCapsules();
        resetPage('en');
        const s = sharedLink();
        openLink(s.link, s.chain);
        await unwrap();
        expect(pill()!.hidden).toBe(true);
        await takeHome();
        expect(pill()!.hidden).toBe(false);
    });

    it('the facts the "done" screen gives are the table\'s "done" row, with the link\'s kind and the fragment it took out', async () => {
        const g = plainLink();
        openLink(g.link, g.chain);
        const frag = location.hash;
        await unwrap();
        await takeHome();
        const last = told.at(-1) as StoryFacts;
        expect(last).toMatchObject({ kind: 'plain', addr: g.address, state: 'funded', opened: true, revealed: true, finished: true, whole: true, tookHere: true, token: false, named: 'lixi', drawn: 'lixi', doneHash: frag });
        expect(location.hash).toBe('');
        // Before the take, the screen told the same of the gift but never a fragment.
        expect((told as StoryFacts[]).filter(f => !f.finished).every(f => f.doneHash === undefined && f.kind === 'plain')).toBe(true);
        expect((told as StoryFacts[]).some(f => f.state === 'loading')).toBe(true);
        app!.stop();
        app = null;
        destroyCapsules();
        resetPage('en');
        told.length = 0;
        await done('shared');
        expect(told.at(-1)).toMatchObject({ kind: 'shared', finished: true, whole: true, tookHere: true });
    });

    it('"done" painted again (the language changes): the fragment the screen took out is still told, and the control still shown', async () => {
        const g = plainLink();
        openLink(g.link, g.chain);
        const frag = location.hash;
        await unwrap();
        await takeHome();
        expect((told.at(-1) as StoryFacts).doneHash).toBe(frag);
        told.length = 0;
        setLang('de');
        await flush(12);
        expect(isDone()).toBe(true);
        expect(told.length).toBeGreaterThan(0);
        expect((told as StoryFacts[]).every(f => f.doneHash === frag)).toBe(true);
        expect(pill()!.hidden).toBe(false);
    });

    it('a take in flight makes it not pressable, without hiding it', async () => {
        await done();
        let end!: () => void;
        void track(new Promise<void>(r => (end = r)));
        expect(pill()!.disabled).toBe(true);
        expect(pill()!.hidden).toBe(false);
        end();
        await flush();
        expect(pill()!.disabled).toBe(false);
    });
});

describe('where it is never shown', () => {
    /** The page with its gift screens still on their way. */
    function waiting(screens: () => Promise<typeof ALL>): HTMLElement {
        const g = plainLink();
        const url = encodeLink(g.link, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        const root = document.createElement('div');
        document.body.append(root);
        stop = startApp(root, g.chain, undefined, screens);
        return root;
    }

    it('"opening the gift" while the gift screens come, and their failed fetch: put in, never shown (whatever is live)', async () => {
        setStoryLiveForTests([...LIVE, 'plain', 'shared', 'guarded', 'done:guarded']);
        const root = waiting(() => new Promise(() => {}));
        await flush();
        expect(root.querySelector('.loading')!.textContent).toBe(t('app.opening'));
        expect(pill(root)!.hidden).toBe(true);
        stop!();
        stop = null;
        resetPage('en');
        setStoryLiveForTests([...LIVE, 'plain', 'shared', 'guarded', 'done:guarded']);
        const r2 = waiting(() => Promise.reject(new Error('offline')));
        await flush(12);
        expect(r2.querySelector('.warning')!.textContent).toBe(t('pkg.neterr'));
        expect(pill(r2)!.hidden).toBe(true);
    });

    it('the newer page, its own screen and the link a later page made; the link that cannot be read', async () => {
        setStoryLiveForTests([...LIVE, 'plain', 'shared', 'guarded', 'done:guarded']);
        setReloadForTests(async () => true);
        const root = waiting(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
        await flush(20);
        const p = pill(root);
        expect(p === null || p.hidden).toBe(true);
        stop!();
        stop = null;
        resetPage('en');
        history.replaceState(null, '', '/#not-a-gift-link');
        app = boot(createDemoChain(), { stay: true });
        await flush(12);
        expect(pill()).toBeNull();
    });

    it('a riddle\'s question and a timed gift\'s wait: the screen speaks, but its kind of link is not live yet', async () => {
        setStoryLiveForTests(['done:plain', 'done:shared']);
        const chain = createDemoChain({ delayMs: 1 });
        const secret = newSecret();
        openLink({ version: 1, secret, wrapper: 'lixi', riddle: 'meow?' }, chain);
        await flush(12);
        expect(main().querySelector('input')).not.toBeNull();
        expect(pill()!.hidden).toBe(true);
        // The same screen, with its kind live: the question shows it, so the screen did speak.
        app!.stop();
        app = null;
        destroyCapsules();
        resetPage('en');
        setStoryLiveForTests([...LIVE, 'plain']);
        openLink({ version: 1, secret, wrapper: 'lixi', riddle: 'meow?' }, chain);
        await flush(12);
        expect(pill()!.hidden).toBe(false);
        app!.stop();
        app = null;
        destroyCapsules();
        resetPage('en');
        setStoryLiveForTests(['done:plain', 'done:shared']);
        setTimedGiftsForTests(true);
        openLink({ version: 1, secret: newSecret(), wrapper: 'lixi', opensAt: T_2027 }, chain);
        await flush(12);
        expect(main().querySelector('.timed-state')).not.toBeNull();
        expect(pill()!.hidden).toBe(true);
    });
});

describe('the sheet it opens', () => {
    it('a press opens the story of the wrapper drawn (or the page\'s own) and gives the focus back to it on Close', async () => {
        const l = loaders();
        setStoryLoaders(l);
        await done();
        pill()!.click();
        await until(() => sheet() !== null);
        expect(l.calls).toBe(3);
        (sheet()!.querySelector('.story-close') as HTMLButtonElement).click();
        await flush();
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(pill());
        // Once pressed, the first time is over: small (on a phone), still.
        expect(pill()!.classList.contains('is-small')).toBe(true);
        expect(pill()!.classList.contains('is-new')).toBe(false);
    });

    it('a failed fetch: said for 4 s, the control expanded meanwhile; the next press tries again', async () => {
        const l = loaders(true);
        setStoryLoaders(l);
        await done();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        pill()!.click();
        l.answer(false);
        await vi.advanceTimersByTimeAsync(0);
        const say = document.querySelector('.story-pill-say')!;
        expect(say.textContent).toBe(t('pkg.neterr'));
        expect(pill()!.classList.contains('is-note')).toBe(true);
        expect(pill()!.classList.contains('is-small')).toBe(false);
        await vi.advanceTimersByTimeAsync(4000);
        expect(say.textContent).toBe('');
        expect(pill()!.classList.contains('is-note')).toBe(false);
        expect(pill()!.classList.contains('is-small')).toBe(true);
        pill()!.click();
        expect(l.calls).toBe(6);
    });

    it('the screen is left (the language changes): the sheet is closed before the gift\'s own stage is taken down', async () => {
        setStoryLoaders(loaders());
        await done();
        pill()!.click();
        await until(() => sheet() !== null);
        setLang('de');
        await flush(12);
        expect(sheet()).toBeNull();
        expect(isStoryOpen()).toBe(false);
        expect(torn.underSheet).toBe(0);
    });

    it('the capsules are taken down (a screen with no drawing of its own replaces it): the sheet closes, the control rests hidden', async () => {
        setStoryLoaders(loaders());
        await done();
        pill()!.click();
        await until(() => sheet() !== null);
        destroyCapsules();
        await flush();
        expect(sheet()).toBeNull();
        expect(pill()!.hidden).toBe(true);
        expect([...document.body.children].some(e => e.hasAttribute('inert'))).toBe(false);
    });

    it('a take begins while the files come: asked again once they are here, nothing is shown', async () => {
        const l = loaders(true);
        setStoryLoaders(l);
        await done();
        pill()!.click();
        let end!: () => void;
        void track(new Promise<void>(r => (end = r)));
        l.answer(true);
        await flush(12);
        expect(sheet()).toBeNull();
        end();
    });

    it('the gift changes under the sheet: the sheet is gone before the screen draws again, and the focus lands on its main line', async () => {
        // Every kind live, so that a sheet can stand over a gift that is not home yet.
        setStoryLiveForTests([...LIVE, 'plain']);
        setStoryLoaders(loaders());
        const g = plainLink();
        openLink(g.link, g.chain);
        await until(() => main().querySelector('.tap') !== null);
        await flush(6);
        pill()!.click();
        await until(() => sheet() !== null);
        const below = main().querySelector('.below') as HTMLElement;
        // Whenever the screen's lines are taken away, nothing on the page is inert any more.
        const inertAtClear: boolean[] = [];
        const own = below.removeChild.bind(below);
        below.removeChild = <T extends Node>(c: T): T => {
            inertAtClear.push([...document.body.children].some(e => e.hasAttribute('inert')));
            return own(c);
        };
        g.chain.steal(g.address);
        await until(() => main().querySelector('.state-title') !== null);
        await flush();
        expect(sheet()).toBeNull();
        expect(inertAtClear.length).toBeGreaterThan(0);
        expect(inertAtClear.every(x => !x)).toBe(true);
        expect(document.activeElement).toBe(main().querySelector('.state-title'));
    });
});

describe('its first seconds', () => {
    const DONE: StoryFacts = { kind: 'plain', addr: 'ecash:qa', state: 'funded', opened: true, revealed: true, finished: true, whole: true, tookHere: true, locked: true, autoTake: false, final: true, token: false, named: 'lixi', drawn: 'lixi' };
    /** A frame with only the control in it, shown as on a "done" screen. */
    function bare(): HTMLButtonElement {
        const shell = h('div', { class: 'shell' }, h('main', null));
        shell.append(...storyPill('plain'));
        document.body.append(shell);
        storyAllow(DONE);
        return pill()!;
    }
    const cls = (p: HTMLElement): string => ['is-new', 'is-small'].filter(c => p.classList.contains(c)).join(' ');
    const hide = (on: boolean): void => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => on });
        document.dispatchEvent(new Event('visibilitychange'));
    };

    it('expanded for 10 s, the pulse in the first 5 s only, then small', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const p = bare();
        expect(p.hidden).toBe(false);
        expect(cls(p)).toBe('is-new');
        await vi.advanceTimersByTimeAsync(4999);
        expect(cls(p)).toBe('is-new');
        await vi.advanceTimersByTimeAsync(1);
        expect(cls(p)).toBe('');
        await vi.advanceTimersByTimeAsync(4999);
        expect(cls(p)).toBe('');
        await vi.advanceTimersByTimeAsync(1);
        expect(cls(p)).toBe('is-small');
    });

    it('counted only while the page is seen', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const p = bare();
        await vi.advanceTimersByTimeAsync(3000);
        hide(true);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(cls(p)).toBe('is-new');
        hide(false);
        await vi.advanceTimersByTimeAsync(2000);
        expect(cls(p)).toBe('');
        hide(true);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(cls(p)).toBe('');
        hide(false);
        await vi.advanceTimersByTimeAsync(5000);
        expect(cls(p)).toBe('is-small');
    });

    it('not counted while there is no room for it (data-cap-high)', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const p = bare();
        await vi.advanceTimersByTimeAsync(4000);
        document.documentElement.dataset.capHigh = 'yes';
        document.dispatchEvent(new Event('cap:high'));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(cls(p)).toBe('is-new');
        delete document.documentElement.dataset.capHigh;
        document.dispatchEvent(new Event('cap:high'));
        await vi.advanceTimersByTimeAsync(1000);
        expect(cls(p)).toBe('');
        await vi.advanceTimersByTimeAsync(5000);
        expect(cls(p)).toBe('is-small');
    });

    it('no pulse under reduced motion or with light graphics; the 10 s are the same', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }));
        const p = bare();
        expect(cls(p)).toBe('');
        await vi.advanceTimersByTimeAsync(10_000);
        expect(cls(p)).toBe('is-small');
        vi.unstubAllGlobals();
        resetStoryEntry();
        setLowGraphics(true);
        document.body.replaceChildren();
        const q = bare();
        expect(cls(q)).toBe('');
        await vi.advanceTimersByTimeAsync(10_000);
        expect(cls(q)).toBe('is-small');
    });

    it('small stays small on this page, drawn again or not; a page loaded anew expands again, until the story has been shown', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        bare();
        await vi.advanceTimersByTimeAsync(10_000);
        document.body.replaceChildren();
        expect(cls(bare())).toBe('is-small');
        // A new page load.
        resetStoryEntry();
        document.body.replaceChildren();
        expect(cls(bare())).toBe('is-new');
        vi.useRealTimers();
        // The story shown once from the control: every control after it on this page starts small and still.
        setStoryLoaders(loaders());
        pill()!.click();
        await until(() => sheet() !== null);
        closeStory();
        document.body.replaceChildren();
        expect(cls(bare())).toBe('is-small');
    });

    it('a story shown from anywhere else on the page (not this control): a control drawn after it starts small and still', async () => {
        setStoryLoaders(loaders());
        void watchStory({ from: null });
        await until(() => sheet() !== null);
        closeStory();
        expect(cls(bare())).toBe('is-small');
    });

    it('not counted while it is hidden: shown only later, it is new then', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const shell = h('div', { class: 'shell' }, h('main', null));
        shell.append(...storyPill('plain'));
        document.body.append(shell);
        // The screen speaks, but its state does not show the control (a deposit not final yet).
        storyAllow({ ...DONE, finished: false, whole: false, tookHere: false, locked: false, final: false });
        const p = pill()!;
        expect(p.hidden).toBe(true);
        await vi.advanceTimersByTimeAsync(30_000);
        storyAllow(DONE);
        expect(p.hidden).toBe(false);
        expect(cls(p)).toBe('is-new');
        await vi.advanceTimersByTimeAsync(5000);
        expect(cls(p)).toBe('');
    });
});

describe('what it never does', () => {
    const DONE: StoryFacts = { kind: 'plain', addr: 'ecash:qa', state: 'funded', opened: true, revealed: true, finished: true, whole: true, tookHere: true, locked: true, autoTake: false, final: true, token: false, named: 'lixi', drawn: 'lixi' };
    const ALL_STEPS = [...LIVE, 'plain', 'shared', 'guarded', 'done:guarded'] as const;
    function frame(): HTMLButtonElement {
        const shell = h('div', { class: 'shell' }, h('main', null));
        shell.append(...storyPill('plain'));
        document.body.append(shell);
        return pill()!;
    }

    it('shows itself before a screen has spoken, even when something else makes it look again (an operation starts)', async () => {
        setStoryLiveForTests(ALL_STEPS);
        const p = frame();
        let end!: () => void;
        void track(new Promise<void>(r => (end = r)));
        expect(p.hidden).toBe(true);
        end();
        await flush();
        expect(p.hidden).toBe(true);
    });

    it('counts its first seconds while hidden before a screen has spoken: shown later, it is new then', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        setStoryLiveForTests(ALL_STEPS);
        const p = frame();
        // Something makes it look again while no screen has spoken: hidden, and not disabled.
        let end!: () => void;
        void track(new Promise<void>(r => (end = r)));
        end();
        await vi.advanceTimersByTimeAsync(0);
        expect([p.hidden, p.disabled]).toEqual([true, false]);
        await vi.advanceTimersByTimeAsync(30_000);
        storyAllow(DONE);
        expect(p.classList.contains('is-new')).toBe(true);
        expect(p.classList.contains('is-small')).toBe(false);
    });

    it('stays shown once its screen is replaced: it rests hidden until the next screen speaks', async () => {
        setStoryLiveForTests(ALL_STEPS);
        const p = frame();
        storyAllow(DONE);
        expect(p.hidden).toBe(false);
        destroyCapsules();
        expect(p.hidden).toBe(true);
        let end!: () => void;
        void track(new Promise<void>(r => (end = r)));
        expect(p.hidden).toBe(true);
        end();
        await flush();
        expect(p.hidden).toBe(true);
    });

    it('opens a sheet when what it was pressed under has changed by the time the files are here', async () => {
        const l = loaders(true);
        setStoryLoaders(l);
        const p = frame();
        storyAllow(DONE);
        p.click();
        expect(l.calls).toBe(3);
        // The rules change while the files come; nothing draws the screen again meanwhile.
        setStoryLiveForTests([]);
        l.answer(true);
        await flush(12);
        expect(sheet()).toBeNull();
        expect(isStoryOpen()).toBe(false);
    });

    it('opens a sheet for a control that is no longer the page\'s (another was put in while the files came)', async () => {
        const l = loaders(true);
        setStoryLoaders(l);
        const p = frame();
        storyAllow(DONE);
        p.click();
        frame();
        storyAllow(DONE);
        l.answer(true);
        await flush(12);
        expect(sheet()).toBeNull();
    });

    it('fetches anything when pressed while its screen does not allow it, whatever its own state says', () => {
        const l = loaders(true);
        setStoryLoaders(l);
        const p = frame();
        storyAllow({ ...DONE, finished: false, whole: false, final: false });
        expect(p.disabled).toBe(true);
        p.disabled = false;
        p.click();
        expect(l.calls).toBe(0);
    });
});
