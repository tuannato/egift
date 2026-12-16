/**
 * A story's sheet and the browser's history (`innerEntry.ts`): the sheet has an entry of its own, Back closes it, a
 * close by a press takes the entry back out, and no step (Back, Forward, a late answer, a reload) ever brings a gift's
 * link back into the address or takes "Done" off the screen once the gift is home.
 *
 * The sheet here is a stand-in: a flag, opened and closed through the same calls the story's entry makes. The browser
 * is a stand-in too (`travel`): it keeps the entries with their addresses, answers a step back of the page's in a task
 * of its own, later, or never, and sends `popstate`, then `hashchange` when the fragment changed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, deriveKey, encodeLink, newSecret, plainPlace, setGuardedLinksForTests } from '../core';
import type { DemoChain, PackageLink } from '../core';
import { makeGuarded } from '../core/guard/gifts';
import { newToWire } from '../core/guard/seal';
import { plainGift } from '../core/testkit';
import { t } from '../i18n';
import { destroyCapsules } from './capsule';
import { forgetGuarded, setGuardJitterForTests } from './guardReceiver';
import { RULES_KEY, STORY_KEY, onStoryEntry, storyClosed, storyDone, storyOpened } from './innerEntry';
import { RELOAD_KEY } from './staleBuild';
import { closeStory, setStoryLoaders } from './storyEntry';
import { boot, buttonByText, fakeGuard, flush, resetPage, type, type Booted, type FakeGuard } from './testkit';

interface Travel {
    /** How the browser answers a step back the page asks for: in a task of its own, held until `answer`, or never. */
    mode: 'now' | 'later' | 'never';
    /** A step sends `popstate` alone, never `hashchange` (a browser that does so). */
    popOnly: boolean;
    /** The held steps back of the page's, answered now. */
    answer(): Promise<void>;
    /** The person's Back and Forward. */
    back(): Promise<void>;
    forward(): Promise<void>;
    readonly at: number;
    readonly length: number;
    restore(): void;
}

/** The browser's history as it keeps it: entries with their addresses and states, one in front. */
function travel(): Travel {
    const proto = Object.getPrototypeOf(history) as History;
    const push = proto.pushState.bind(history);
    const replace = proto.replaceState.bind(history);
    const here = (): { state: unknown; url: string } => ({ state: history.state as unknown, url: location.pathname + location.search + location.hash });
    const stack = [here()];
    let at = 0;
    const held: (() => void)[] = [];
    const go = (to: number): void => {
        if (to < 0 || to >= stack.length) return;
        const from = location.hash;
        at = to;
        replace(stack[at]!.state, '', stack[at]!.url);
        const hashed = location.hash !== from;
        window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
        if (hashed && !tr.popOnly) setTimeout(() => window.dispatchEvent(new HashChangeEvent('hashchange')), 0);
    };
    const own: Partial<History> = {
        pushState(s: unknown, u: string, url?: string | URL | null) {
            push(s, u, url);
            stack.splice(at + 1);
            stack.push(here());
            at = stack.length - 1;
        },
        replaceState(s: unknown, u: string, url?: string | URL | null) {
            replace(s, u, url);
            stack[at] = here();
        },
        back() {
            if (tr.mode === 'never') return;
            const step = (): void => go(at - 1);
            if (tr.mode === 'later') held.push(step);
            else setTimeout(step, 0);
        },
        forward() {
            setTimeout(() => go(at + 1), 0);
        },
    };
    for (const [k, f] of Object.entries(own)) Object.defineProperty(history, k, { configurable: true, writable: true, value: f });
    const tr: Travel = {
        mode: 'now',
        popOnly: false,
        async answer() {
            for (const step of held.splice(0)) step();
            await settle();
        },
        async back() {
            go(at - 1);
            await settle();
        },
        async forward() {
            go(at + 1);
            await settle();
        },
        get at() {
            return at;
        },
        get length() {
            return stack.length;
        },
        restore() {
            for (const k of Object.keys(own)) delete (history as unknown as Record<string, unknown>)[k];
        },
    };
    return tr;
}

/** Every step the browser and the page have in hand is taken, and every moment the page waits for is over. */
async function settle(): Promise<void> {
    for (let i = 0; i < 4; i += 1) {
        await new Promise(r => setTimeout(r, 0));
        await flush();
    }
    await new Promise(r => setTimeout(r, 150));
    await flush();
}

let app: Booted | null = null;
let tr: Travel;
/** The stand-in sheet: open or not, and how often Back closed it. */
const sheet = { open: false, byBack: 0 };
function openSheet(): void {
    sheet.open = true;
    storyOpened(() => {
        sheet.open = false;
        sheet.byBack += 1;
    });
}
/** Closed by Close, Escape or its own button: all three are the same call. */
function closeSheet(): void {
    sheet.open = false;
    storyClosed();
}
type Way = 'Close' | 'Escape' | "the row's button" | 'Back';
const WAYS: readonly Way[] = ['Close', 'Escape', "the row's button", 'Back'];
async function closeBy(way: Way): Promise<void> {
    if (way === 'Back') await tr.back();
    else {
        closeSheet();
        await settle();
    }
    expect(sheet.open).toBe(false);
}

beforeEach(() => {
    resetPage('en');
    sheet.open = false;
    sheet.byBack = 0;
    tr = travel();
});
afterEach(() => {
    if (sheet.open) closeSheet();
    closeStory();
    storyDone(undefined);
    app?.stop();
    app = null;
    destroyCapsules();
    forgetGuarded();
    setGuardedLinksForTests(null);
    tr.restore();
    vi.restoreAllMocks();
});

const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
const screen = (): Element | null => main().firstElementChild;
const isDone = (): boolean => main().querySelector('.done') !== null;
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out: ' + (main().textContent ?? '').slice(0, 300));
        await new Promise(r => setTimeout(r, 10));
    }
}

/** A gift link opened in a tab of its own: its entry is the first. */
function openLink(link: PackageLink, chain: DemoChain, guard?: FakeGuard): string {
    const url = encodeLink(link, location.origin);
    const frag = url.slice(url.indexOf('#'));
    history.replaceState(null, '', '/' + frag);
    app = boot(chain, { stay: true, ...(guard !== undefined ? { guard } : {}) });
    return frag;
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

/** The three kinds of link, each with gifts on its pretend chain. */
async function link(kind: 'plain' | 'shared' | 'guarded'): Promise<{ link: PackageLink; chain: DemoChain; guard?: FakeGuard }> {
    const chain = createDemoChain({ delayMs: 1 });
    const secret = newSecret();
    if (kind === 'plain') {
        chain.fund(plainGift(secret).address, 8_000n);
        return { link: { version: 1, secret, wrapper: 'lixi' }, chain };
    }
    if (kind === 'shared') {
        for (const i of [0, 1, 2]) chain.fund(plainGift(secret, i).address, 5_000n);
        return { link: { version: 1, secret, wrapper: 'lixi', many: true }, chain };
    }
    // A guarded link whose giver chose nothing more: once the gift is home, nothing more is to come for this person.
    setGuardedLinksForTests(true);
    setGuardJitterForTests(0);
    const guard = fakeGuard(chain);
    const m = newSecret();
    const keys = [0, 1, 2].map(i => deriveKey(m, i));
    const T = (Math.floor(Date.now() / 60_000) + 600) * 60;
    guard.skew = T + 5 - Math.floor(Date.now() / 1000);
    const g = await makeGuarded(secret, m, undefined, keys, { when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: 0, perNet: 3 });
    expect(await guard.send('new', JSON.stringify({ ...newToWire(g.body), rule: g.rule }))).toEqual({ ok: true });
    keys.forEach((k, i) => chain.fund(plainPlace(k).address, 100_000n + BigInt(i), { txid: 'ab'.repeat(32), outIdx: i }));
    return { link: { version: 1, secret, wrapper: 'lixi', many: true, guarded: g.guarded }, chain, guard };
}

describe("a story's entry, where no gift is", () => {
    it('on the home page: one entry, the same address and state and the key; Back closes the sheet and nothing else; Forward onto it steps back out', async () => {
        history.replaceState({ a: 1 }, '', '/');
        app = boot(createDemoChain(), { stay: true });
        await flush();
        const home = screen();
        expect(home?.className).toContain('screen-home');
        openSheet();
        expect([tr.at, tr.length]).toEqual([1, 2]);
        expect(location.pathname + location.hash).toBe('/');
        expect(history.state).toEqual({ a: 1, [STORY_KEY]: true });
        await tr.back();
        expect(sheet).toEqual({ open: false, byBack: 1 });
        expect([tr.at, history.state]).toEqual([0, { a: 1 }]);
        expect(screen()).toBe(home);
        // Forward onto the entry of a sheet that is no longer open: stepped back out, so the next Back is not a press
        // that changes nothing.
        await tr.forward();
        expect([tr.at, onStoryEntry(), sheet.open]).toEqual([0, false, false]);
        expect(screen()).toBe(home);
    });

    it('on the create step, closed by Close, Escape or its own button: the entry is taken back out, the step swallowed; the next Back is the page\'s', async () => {
        for (const way of ['Close', 'Escape', "the row's button"] as const) {
            app?.stop();
            resetPage('en');
            tr.restore();
            tr = travel();
            app = boot();
            await flush();
            // The create step is one step into the shop, with its own key; a reload's key and any other stay beside it.
            history.replaceState({ ...(history.state as object), kept: 'yes' }, '');
            const create = screen();
            expect(create?.className, way).toContain('screen-create');
            const before = history.state as object;
            openSheet();
            await closeBy(way);
            expect([tr.at, history.state], way).toEqual([1, before]);
            expect(screen(), way).toBe(create);
            await tr.back();
            expect(screen()?.className, way).toContain('screen-home');
        }
    });

    it('the real sheet from the picker, with the rules key and the reload key on the entry: closed by Close, Escape or Back, the entry is as it was and the draft stays', async () => {
        for (const way of ['Close', 'Escape', 'Back'] as const) {
            app?.stop();
            resetPage('en');
            setStoryLoaders(null);
            tr.restore();
            tr = travel();
            app = boot();
            await flush();
            (main().querySelector('.pick.case[data-id="ecash"]') as HTMLButtonElement).click();
            await flush();
            type(main().querySelector('#f-amount') as HTMLInputElement, '4321');
            type(main().querySelector('#f-wish') as HTMLTextAreaElement, 'kept');
            history.replaceState({ ...(history.state as object), [RULES_KEY]: true, [RELOAD_KEY]: { wrapper: 'ecash', recipe: '' } }, '');
            const before = history.state as object;
            const at = tr.at;
            const create = screen();
            const btn = main().querySelector('.btn-story') as HTMLButtonElement;
            btn.click();
            await until(() => document.querySelector('.story') !== null);
            expect([tr.at, onStoryEntry()], way).toEqual([at + 1, true]);
            if (way === 'Back') await tr.back();
            else {
                if (way === 'Close') (document.querySelector('.story-close') as HTMLButtonElement).click();
                else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                await settle();
            }
            expect(document.querySelector('.story'), way).toBeNull();
            expect([tr.at, history.state], way).toEqual([at, before]);
            expect(screen(), way).toBe(create);
            expect((main().querySelector('#f-amount') as HTMLInputElement).value, way).toBe('4321');
            expect((main().querySelector('#f-wish') as HTMLTextAreaElement).value, way).toBe('kept');
        }
    });

    it('a step back the browser never answers: the next Back takes the entry out instead, and only that one is swallowed', async () => {
        app = boot();
        await flush();
        const create = screen();
        tr.mode = 'never';
        openSheet();
        closeSheet();
        await settle();
        expect([tr.at, onStoryEntry()]).toEqual([2, true]);
        tr.mode = 'now';
        await tr.back();
        expect([tr.at, onStoryEntry()]).toEqual([1, false]);
        expect(screen()).toBe(create);
        expect(sheet.byBack).toBe(0);
        await tr.back();
        expect(screen()?.className).toContain('screen-home');
    });

    it('a step back answered late: swallowed when it comes; then Back is the page\'s again', async () => {
        app = boot();
        await flush();
        const create = screen();
        tr.mode = 'later';
        openSheet();
        closeSheet();
        await settle();
        expect(tr.at).toBe(2);
        await tr.answer();
        expect([tr.at, onStoryEntry()]).toEqual([1, false]);
        expect(screen()).toBe(create);
        tr.mode = 'now';
        await tr.back();
        expect(screen()?.className).toContain('screen-home');
    });

    it('a sheet opened again before the late step came: its entry is pushed once the step has come', async () => {
        app = boot();
        await flush();
        tr.mode = 'later';
        openSheet();
        closeSheet();
        openSheet();
        expect(tr.at).toBe(2);
        await tr.answer();
        expect([tr.at, onStoryEntry(), sheet.open]).toEqual([2, true, true]);
        tr.mode = 'now';
        await tr.back();
        expect([tr.at, sheet.open, sheet.byBack]).toEqual([1, false, 1]);
    });

    it('opened and closed twice before the late step came: one step back in all, and the page stays where it was', async () => {
        app = boot();
        await flush();
        const create = screen();
        tr.mode = 'later';
        openSheet();
        closeSheet();
        openSheet();
        closeSheet();
        await tr.answer();
        tr.mode = 'now';
        await settle();
        expect([tr.at, onStoryEntry(), screen()]).toEqual([1, false, create]);
    });

    it('the way home while a step back of the story is owed: it waits for it; home stands after the late step, with no gift and no key', async () => {
        const { link: l, chain } = await link('plain');
        const frag = openLink(l, chain);
        await until(() => main().querySelector('.tap') !== null);
        tr.mode = 'later';
        openSheet();
        closeSheet();
        // The way home, by the mark and its "Home".
        (document.querySelector('.wordmark') as HTMLButtonElement).click();
        buttonByText(document.querySelector('.leave-row') as HTMLElement, t('app.home')).click();
        await settle();
        expect(location.hash).toBe(frag);
        await tr.answer();
        await settle();
        expect(screen()?.className).toContain('screen-home');
        expect(location.hash).toBe('');
        expect(onStoryEntry()).toBe(false);
        expect((history.state as Record<string, unknown> | null)?.[STORY_KEY]).toBeUndefined();
        expect(main().querySelector('.tap')).toBeNull();
    });

    it('the way home with the sheet open: the sheet closes, its entry is stepped out first, then the page goes home', async () => {
        const { link: l, chain } = await link('plain');
        openLink(l, chain);
        await until(() => main().querySelector('.tap') !== null);
        openSheet();
        (document.querySelector('.wordmark') as HTMLButtonElement).click();
        buttonByText(document.querySelector('.leave-row') as HTMLElement, t('app.home')).click();
        await settle();
        expect(sheet.open).toBe(false);
        expect(screen()?.className).toContain('screen-home');
        expect([tr.at, location.hash, onStoryEntry()]).toEqual([0, '', false]);
    });
});

describe("a story's entry over a gift", () => {
    it('a gift not yet home: Back closes the sheet; the screen and the link stay', async () => {
        const { link: l, chain } = await link('plain');
        const frag = openLink(l, chain);
        await unwrap();
        const node = screen();
        openSheet();
        expect(location.hash).toBe(frag);
        await tr.back();
        expect(sheet).toEqual({ open: false, byBack: 1 });
        expect([screen(), location.hash, tr.at]).toEqual([node, frag, 0]);
        expect(main().textContent).toContain(t('pkg.take'));
    });

    it('a reload on the story\'s entry: no sheet, and the entry is stepped back out', async () => {
        const { link: l, chain } = await link('plain');
        const frag = openLink(l, chain);
        await until(() => main().querySelector('.tap') !== null);
        openSheet();
        expect(tr.at).toBe(1);
        app!.stop();
        destroyCapsules();
        document.body.replaceChildren();
        sheet.open = false;
        app = boot(chain, { stay: true });
        await settle();
        expect([tr.at, onStoryEntry(), location.hash]).toEqual([0, false, frag]);
        await until(() => main().querySelector('.tap') !== null);
    });

    it('a gift home: the sheet opened after "Done"; Back closes it, Forward steps back out; "Done" stays, with no link in the address', async () => {
        const { link: l, chain } = await link('plain');
        const frag = openLink(l, chain);
        await unwrap();
        await takeHome();
        expect(location.hash).toBe('');
        storyDone(frag);
        const node = screen();
        openSheet();
        await tr.back();
        expect([sheet.open, screen(), isDone(), location.hash]).toEqual([false, node, true, '']);
        await tr.forward();
        expect([tr.at, onStoryEntry(), screen(), isDone(), location.hash]).toEqual([0, false, node, true, '']);
    });

    for (const way of ['Back', 'Close'] as const)
        it(`a gift taken home with the sheet open, its entry in front: closed by ${way}, then Forward steps back out; "Done" stays`, async () => {
            const { link: l, chain } = await link('plain');
            const frag = openLink(l, chain);
            await unwrap();
            openSheet();
            await takeHome();
            // The page took the link out of the entry in front, the story's: the entry keeps its key.
            expect([location.hash, onStoryEntry()]).toEqual(['', true]);
            storyDone(frag);
            const node = screen();
            await closeBy(way);
            expect([screen(), isDone(), location.hash]).toEqual([node, true, '']);
            await tr.forward();
            expect([screen(), isDone(), location.hash, onStoryEntry()]).toEqual([node, true, '', false]);
        }, 60_000);

    for (const kind of ['plain', 'shared', 'guarded'] as const)
        for (const way of WAYS)
            it(`${kind}: the entry pushed before the take, closed by ${way}, the gift then taken home; then Forward and Back: "Done" stays, the link never comes back`, async () => {
                const { link: l, chain, guard } = await link(kind);
                const frag = openLink(l, chain, guard);
                await unwrap();
                openSheet();
                await closeBy(way);
                expect([location.hash, onStoryEntry()]).toEqual([frag, false]);
                await takeHome();
                // The page took the link out of the address once the gift was home; the stand-in tells the story so.
                expect(location.hash).toBe('');
                storyDone(frag);
                const node = screen();
                // Forward onto the story's old entry, which still holds the link: the link is taken out, and the page
                // steps back. Held, so that the person's Back comes first.
                tr.mode = 'later';
                await tr.forward();
                expect([screen(), isDone(), location.hash]).toEqual([node, true, '']);
                await tr.back();
                expect([screen(), isDone(), location.hash]).toEqual([node, true, '']);
                await tr.answer();
                expect([screen(), isDone(), location.hash, onStoryEntry()]).toEqual([node, true, '', false]);
                // And Forward again, answered at once.
                tr.mode = 'now';
                await tr.forward();
                await tr.back();
                expect([screen(), isDone(), location.hash, onStoryEntry()]).toEqual([node, true, '', false]);
                expect(sheet.open).toBe(false);
            }, 60_000);

    it('closed by itself while its step back is not answered, then the gift taken home: the late step lands on the link, which is taken out too', async () => {
        const { link: l, chain } = await link('plain');
        const frag = openLink(l, chain);
        await unwrap();
        tr.mode = 'later';
        openSheet();
        closeSheet();
        await takeHome();
        // The page took the link out of the entry in front: the story's, not the one under it.
        expect(location.hash).toBe('');
        storyDone(frag);
        const node = screen();
        await tr.answer();
        expect([tr.at, screen(), isDone(), location.hash, onStoryEntry()]).toEqual([0, node, true, '', false]);
    });

    it('T-swallow: a step that sends only `popstate` swallows nothing after its moment: a new link pasted later is opened', async () => {
        const { link: l, chain } = await link('plain');
        const frag = openLink(l, chain);
        await unwrap();
        openSheet();
        await closeBy('Back');
        await takeHome();
        storyDone(frag);
        const node = screen();
        tr.popOnly = true;
        await tr.forward();
        expect([screen(), isDone(), location.hash]).toEqual([node, true, '']);
        // Later, another link pasted into the address bar.
        const other = await link('plain');
        const url = encodeLink(other.link, location.origin);
        history.pushState(null, '', '/' + url.slice(url.indexOf('#')));
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await settle();
        expect(screen()).not.toBe(node);
        expect(isDone()).toBe(false);
    });

    it('a new link pasted in the moment after a step that sends only `popstate`: the link is opened', async () => {
        const { link: l, chain } = await link('plain');
        const frag = openLink(l, chain);
        await unwrap();
        openSheet();
        await closeBy('Back');
        await takeHome();
        storyDone(frag);
        const node = screen();
        tr.popOnly = true;
        const other = await link('plain');
        const url = encodeLink(other.link, location.origin);
        // Forward onto the story's old entry: "Done" stays, and its moment begins.
        history.forward();
        await new Promise(r => setTimeout(r, 5));
        await flush();
        expect(screen()).toBe(node);
        // Inside that moment, another link pasted into the address bar.
        history.pushState(null, '', '/' + url.slice(url.indexOf('#')));
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await settle();
        expect(screen()).not.toBe(node);
        expect(isDone()).toBe(false);
    });

    it('a new link pasted while the sheet is open, with only `hashchange` sent: the sheet closes and the link is opened', async () => {
        const { link: l, chain } = await link('plain');
        openLink(l, chain);
        await unwrap();
        const node = screen();
        openSheet();
        const other = await link('plain');
        const url = encodeLink(other.link, location.origin);
        history.pushState(null, '', '/' + url.slice(url.indexOf('#')));
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await settle();
        expect(sheet.open).toBe(false);
        expect(screen()).not.toBe(node);
    });

    it('T-swallow: after its moment, the address changed by hand is the page\'s again', async () => {
        const { link: l, chain } = await link('plain');
        const frag = openLink(l, chain);
        await unwrap();
        openSheet();
        await closeBy('Back');
        await takeHome();
        storyDone(frag);
        const node = screen();
        tr.popOnly = true;
        await tr.forward();
        expect(screen()).toBe(node);
        // The person clears what is left of the address: the page goes where an address with no link goes.
        history.pushState(null, '', '/');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await settle();
        expect(screen()).not.toBe(node);
    });

    it('T-keeps: a guarded link that may hand this person another gift keeps its link; the stand-in passes no fragment, and Back after the story leaves it there', async () => {
        setGuardedLinksForTests(true);
        setGuardJitterForTests(0);
        const chain = createDemoChain();
        const guard = fakeGuard(chain);
        const secret = newSecret();
        const m = newSecret();
        const keys = [0, 1, 2].map(i => deriveKey(m, i));
        const T = (Math.floor(Date.now() / 60_000) + 600) * 60;
        guard.skew = T + 5 - Math.floor(Date.now() / 1000);
        const g = await makeGuarded(secret, m, undefined, keys, { when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: 0, perNet: 3, each: 'round' });
        expect(await guard.send('new', JSON.stringify({ ...newToWire(g.body), rule: g.rule }))).toEqual({ ok: true });
        keys.forEach((k, i) => chain.fund(plainPlace(k).address, 100_000n + BigInt(i), { txid: 'ab'.repeat(32), outIdx: i }));
        const frag = openLink({ version: 1, secret, wrapper: 'lixi', many: true, guarded: g.guarded }, chain, guard);
        await until(() => main().querySelector('.invite') !== null);
        await unwrap();
        await takeHome();
        // The page keeps the link: it may hand this person another gift. The screen says nothing was taken out.
        expect(location.hash).toBe(frag);
        const node = screen();
        openSheet();
        await tr.back();
        expect([sheet.open, screen(), isDone(), location.hash]).toEqual([false, node, true, frag]);
        await tr.forward();
        expect([screen(), isDone(), location.hash, onStoryEntry()]).toEqual([node, true, frag, false]);
    }, 60_000);
});

describe('a guarded gift home, with the real sheet from its control', () => {
    for (const each of [undefined, 'round'] as const)
        it(`${each === undefined ? 'nothing more for this person: no link in the address' : 'T-keeps-wired: a gift each round: the link stays'}; Back closes the sheet and keeps the same "done"`, async () => {
            setStoryLoaders(null);
            setGuardedLinksForTests(true);
            setGuardJitterForTests(0);
            const chain = createDemoChain();
            const guard = fakeGuard(chain);
            const secret = newSecret();
            const m = newSecret();
            const keys = [0, 1, 2].map(i => deriveKey(m, i));
            const T = (Math.floor(Date.now() / 60_000) + 600) * 60;
            guard.skew = T + 5 - Math.floor(Date.now() / 1000);
            const g = await makeGuarded(secret, m, undefined, keys, { when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: 0, perNet: 3, ...(each ? { each } : {}) });
            expect(await guard.send('new', JSON.stringify({ ...newToWire(g.body), rule: g.rule }))).toEqual({ ok: true });
            keys.forEach((k, i) => chain.fund(plainPlace(k).address, 100_000n + BigInt(i), { txid: 'ab'.repeat(32), outIdx: i }));
            const frag = openLink({ version: 1, secret, wrapper: 'lixi', many: true, guarded: g.guarded }, chain, guard);
            await until(() => main().querySelector('.invite') !== null);
            await unwrap();
            await takeHome();
            const hash = each === undefined ? '' : frag;
            expect(location.hash).toBe(hash);
            const node = screen();
            const pill = document.querySelector('.story-pill') as HTMLButtonElement;
            expect(pill.hidden).toBe(false);
            pill.click();
            await until(() => document.querySelector('.story') !== null);
            await settle();
            expect(onStoryEntry()).toBe(true);
            await tr.back();
            await until(() => document.querySelector('.story') === null);
            await settle();
            expect([screen(), isDone(), location.hash, onStoryEntry()]).toEqual([node, true, hash, false]);
        }, 60_000);
});
