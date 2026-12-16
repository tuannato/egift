/**
 * "What is eCash?" on every screen of a plain link (`storyEntry.ts`, `package.ts`): wrapped, open, with the take panel
 * open, on a riddle's question, in a timed gift's wait and on "done". Over a gift that is not home the sheet carries a
 * row whose button hands the person back to the gift; the sheet never outlives a change of the gift under it, and
 * nothing of the money screen moves while it stands.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
/* While `stageHold.on` is set, a wrapper's opening plays until the test lets it finish (`stageHold.release`). */
const stageHold = vi.hoisted(() => ({ on: false, release: null as (() => void) | null }));
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    const mountStage = (host: HTMLElement, def: unknown, opts: { onReveal?: () => void }) => {
        const s = fakeMountStage(host, def, opts);
        if (!stageHold.on) return s;
        return {
            get state() {
                return s.state;
            },
            open: () =>
                new Promise<void>(done => {
                    stageHold.release = () => {
                        s.skip();
                        done();
                    };
                }),
            skip: s.skip,
            seek: s.seek,
            destroy: s.destroy,
        };
    };
    return { ...real, mountStage };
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
/* The paid wrapper's verdict, answered when a test says so (`verdict`). */
const verdict = vi.hoisted(() => ({ first: 'unknown' as string, held: null as ((v: string) => void) | null, asked: 0 }));
vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    return {
        ...real,
        entitlement: async () => {
            verdict.asked += 1;
            if (verdict.asked === 1) return verdict.first;
            return new Promise<string>(r => (verdict.held = r));
        },
    };
});

import '../i18n/all';
import { DEFAULT_WRAPPER, createDemoChain, encodeLink, newSecret, setTimedGiftsForTests } from '../core';
import type { DemoChain, PackageLink } from '../core';
import { T_2027, plainGift } from '../core/testkit';
import { setLang, t } from '../i18n';
import { story as ecash } from '../stories/beats-ecash';
import { setOfferForDev } from '../wrappers/meta';
import { destroyCapsules } from './capsule';
import { setReloadForTests } from './staleBuild';
import { closeStory, isStoryOpen, setStoryLoaders, type StoryFacts, type StoryLoaders } from './storyEntry';
import { words as en } from './storyWords/storyWords-ecash-en';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    told.length = 0;
    stageHold.on = false;
    stageHold.release = null;
    verdict.first = 'unknown';
    verdict.held = null;
    verdict.asked = 0;
});
afterEach(() => {
    closeStory();
    app?.stop();
    app = null;
    destroyCapsules();
    setStoryLoaders(null);
    setReloadForTests(null);
    setTimedGiftsForTests(null);
    setOfferForDev('mecha', null);
    vi.restoreAllMocks();
    setLang('en');
});

function loaders(fail?: Error): StoryLoaders & { calls: number } {
    const later = <T,>(v: () => T | Promise<T>): Promise<T> => {
        l.calls += 1;
        return fail ? Promise.reject(fail) : Promise.resolve(v());
    };
    const l = { calls: 0, player: () => later(() => import('./story')), story: () => later(() => ecash), words: () => later(() => en) };
    return l;
}

const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
const pill = (): HTMLButtonElement => document.querySelector('.story-pill') as HTMLButtonElement;
const sheet = (): HTMLElement | null => document.querySelector('.story');
const rowBtn = (): HTMLButtonElement | null => document.querySelector('.story .story-go');
const last = (): StoryFacts => told.at(-1) as StoryFacts;
const inert = (): boolean => [...document.body.children].some(e => e.hasAttribute('inert'));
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
function plainLink(opts: { token?: boolean; final?: boolean; wrapper?: string } = {}): { link: PackageLink; chain: DemoChain; address: string } {
    const chain = createDemoChain({ delayMs: 1 });
    const secret = newSecret();
    const address = plainGift(secret).address;
    chain.fund(address, 8_000n, opts.final === false ? { final: false } : {});
    if (opts.token) chain.fund(address, 546n, { tokenInfo: { tokenId: 'a1'.repeat(32), kind: 'alp', atoms: 5n, baton: false } });
    return { link: { version: 1, secret, wrapper: opts.wrapper ?? 'lixi' }, chain, address };
}
const wrapped = async (): Promise<void> => {
    await until(() => main().querySelector('.tap') !== null);
    await flush(6);
};
async function unwrap(): Promise<void> {
    await wrapped();
    (main().querySelector('.tap') as HTMLButtonElement).click();
    await flush();
    [...main().querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
    await until(() => [...main().querySelectorAll('button')].some(b => b.textContent === t('pkg.take')));
    await flush();
}
const takeBtn = (): HTMLButtonElement | undefined => [...main().querySelectorAll<HTMLButtonElement>('.below button')].find(b => b.textContent === t('pkg.take'));
async function openSheet(): Promise<void> {
    pill().click();
    await until(() => sheet() !== null);
    await flush();
}

describe('every state of a plain link', () => {
    it('wrapped, open, the take panel, "done": the facts are the table\'s, and the control follows', async () => {
        const g = plainLink();
        openLink(g.link, g.chain);
        await wrapped();
        expect(last()).toMatchObject({ kind: 'plain', addr: g.address, state: 'funded', opened: false, finished: false, token: false, final: true });
        expect(pill().hidden).toBe(false);
        expect(pill().disabled).toBe(false);
        await unwrap();
        expect(last()).toMatchObject({ opened: true, revealed: true, finished: false, locked: false });
        expect(pill().hidden).toBe(false);
        takeBtn()!.click();
        await flush();
        expect(main().querySelector('.panel-take')).not.toBeNull();
        expect(pill().hidden).toBe(false);
        expect(pill().disabled).toBe(false);
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main().querySelector('.done') !== null);
        await flush();
        expect(last()).toMatchObject({ finished: true, whole: true, tookHere: true });
        expect(pill().hidden).toBe(false);
        expect(told.every(f => (f as StoryFacts).kind === 'plain')).toBe(true);
    });

    it('a gift that holds a token: shown wrapped, open and "done", like any other; its story opens by itself on "done" too', async () => {
        const g = plainLink({ token: true, wrapper: 'ecash' });
        openLink(g.link, g.chain);
        await wrapped();
        expect(last().token).toBe(true);
        expect(pill().hidden).toBe(false);
        await unwrap();
        expect(pill().hidden).toBe(false);
        const l = loaders();
        setStoryLoaders(l);
        takeBtn()!.click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main().querySelector('.done') !== null);
        await flush();
        expect(last()).toMatchObject({ token: true, finished: true, whole: true });
        expect(pill().hidden).toBe(false);
        await until(() => sheet() !== null);
        expect(l.calls).toBe(3);
    });

    it('a deposit not final yet: hidden', async () => {
        const g = plainLink({ final: false });
        openLink(g.link, g.chain);
        await until(() => told.some(f => (f as StoryFacts).state === 'funded'));
        await flush();
        expect(last().final).toBe(false);
        expect(pill().hidden).toBe(true);
    });

    it('a riddle\'s question and a timed gift\'s wait: shown once the screen has drawn', async () => {
        const chain = createDemoChain({ delayMs: 1 });
        openLink({ version: 1, secret: newSecret(), wrapper: 'lixi', riddle: 'meow?' }, chain);
        await flush(12);
        expect(main().querySelector('input')).not.toBeNull();
        expect(pill().hidden).toBe(false);
        app!.stop();
        app = null;
        destroyCapsules();
        resetPage('en');
        setTimedGiftsForTests(true);
        openLink({ version: 1, secret: newSecret(), wrapper: 'lixi', opensAt: T_2027 }, chain);
        await flush(12);
        expect(main().querySelector('.timed-state')).not.toBeNull();
        expect(pill().hidden).toBe(false);
    });

    it('a take left waiting for its answer, the screen drawn again: not pressable, and a press opens nothing', async () => {
        const g = plainLink();
        openLink(g.link, g.chain);
        await unwrap();
        takeBtn()!.click();
        await flush();
        g.chain.nextVerdict('unknown', 1);
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await flush(20);
        setLang('de');
        await flush(20);
        expect(last().finished).toBe(false);
        expect(last().locked).toBe(true);
        expect(pill().disabled).toBe(true);
        const l = loaders();
        setStoryLoaders(l);
        pill().disabled = false;
        pill().click();
        await flush();
        expect(l.calls).toBe(0);
    });
});

describe('the sheet over a gift that is not home', () => {
    it('wrapped: the row says "open"; its button closes the sheet and puts the focus on the slide, which it does not move', async () => {
        setStoryLoaders(loaders());
        const g = plainLink();
        openLink(g.link, g.chain);
        await wrapped();
        await openSheet();
        expect(rowBtn()!.textContent).toBe(t('pkg.open'));
        rowBtn()!.click();
        await flush();
        expect(sheet()).toBeNull();
        expect(isStoryOpen()).toBe(false);
        expect(document.activeElement).toBe(main().querySelector('.slide-knob'));
        expect(main().querySelector('.tap')).not.toBeNull();
        expect(main().querySelector('.slide.is-done')).toBeNull();
    });

    it('open: the row says "take it home"; its button puts the focus on that button and opens no panel', async () => {
        setStoryLoaders(loaders());
        const g = plainLink();
        openLink(g.link, g.chain);
        await unwrap();
        await openSheet();
        expect(rowBtn()!.textContent).toBe(t('pkg.take'));
        const shown: EventTarget[] = [];
        document.addEventListener('cap:show', e => shown.push(e.target!));
        rowBtn()!.click();
        await flush();
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(takeBtn());
        // The capsule is asked to bring it into view (the focus itself scrolls nothing).
        expect(shown).toContain(takeBtn());
        expect(main().querySelector('.panel-take')).toBeNull();
    });

    it('the take panel open: the row\'s button puts the focus on the panel\'s heading, never on a text field; the panel stays', async () => {
        setStoryLoaders(loaders());
        const g = plainLink();
        openLink(g.link, g.chain);
        await unwrap();
        takeBtn()!.click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        (document.activeElement as HTMLElement | null)?.blur();
        await openSheet();
        expect(rowBtn()!.textContent).toBe(t('pkg.take'));
        rowBtn()!.click();
        await flush();
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(main().querySelector('.panel-take .panel-title'));
        expect(document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement).toBe(false);
        expect(main().querySelector('.panel-take')).not.toBeNull();
        expect((main().querySelector('#th-addr') as HTMLInputElement).value).not.toBe('');
    });

    it('its buttons are on the page\'s body, never among the gift\'s lines, where the look button finds "take it home"', async () => {
        setStoryLoaders(loaders());
        const g = plainLink();
        openLink(g.link, g.chain);
        await unwrap();
        await openSheet();
        expect(sheet()!.parentElement).toBe(document.body);
        expect(main().querySelector('.story-go')).toBeNull();
        expect([...main().querySelectorAll('.below button')].filter(b => b.textContent === t('pkg.take'))).toEqual([takeBtn()]);
    });

    it('taken by someone else meanwhile: the sheet is gone, nothing is inert, the focus is on the state\'s line, its entry taken back once', async () => {
        setStoryLoaders(loaders());
        const g = plainLink();
        openLink(g.link, g.chain);
        await unwrap();
        await openSheet();
        expect(inert()).toBe(true);
        const back = vi.spyOn(history, 'back');
        g.chain.steal(g.address);
        await until(() => main().querySelector('.state-title') !== null);
        await flush(6);
        expect(sheet()).toBeNull();
        expect(isStoryOpen()).toBe(false);
        expect(inert()).toBe(false);
        expect(document.activeElement).toBe(main().querySelector('.state-title'));
        expect(back).toHaveBeenCalledTimes(1);
        // The state "taken" shows the control again, free.
        expect(pill().hidden).toBe(false);
        expect(pill().disabled).toBe(false);
    });

    it('a take that starts closes it first: the control is not pressable while the take runs', async () => {
        setStoryLoaders(loaders());
        const g = plainLink();
        openLink(g.link, g.chain);
        await unwrap();
        takeBtn()!.click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        await openSheet();
        g.chain.nextVerdict('unknown', 1);
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await flush(20);
        expect(sheet()).toBeNull();
        expect(pill().disabled).toBe(true);
    });

    it('a story that cannot be fetched: said beside the control; the page never offers to reload', async () => {
        setReloadForTests(async () => true);
        const net = vi.fn(async () => new Response('', { status: 404 }));
        (globalThis as { fetch?: unknown }).fetch = net;
        setStoryLoaders(loaders(new TypeError('Failed to fetch dynamically imported module: /assets/story-x.js')));
        const g = plainLink();
        openLink(g.link, g.chain);
        await unwrap();
        pill().click();
        await flush(20);
        expect(sheet()).toBeNull();
        expect(document.querySelector('.story-pill-say')!.textContent).toBe(t('pkg.neterr'));
        expect(net).not.toHaveBeenCalled();
        expect(document.body.textContent).not.toContain(t('pkg.newer.cta'));
        expect(main().querySelector('.tap, .slide')).toBeNull();
        expect(takeBtn()).toBeDefined();
    });
});

describe('a gift in a paid wrapper, drawn in the default one while the payment is asked', () => {
    it('the payment is read while the sheet stands over the wrapped gift: no swap; the sheet and the screen stay', async () => {
        setOfferForDev('mecha', { sats: 1000n, payTo: plainGift(newSecret()).address });
        setStoryLoaders(loaders());
        const g = plainLink({ wrapper: 'mecha' });
        openLink(g.link, g.chain);
        await wrapped();
        expect(document.documentElement.dataset.wears).toBe(DEFAULT_WRAPPER);
        await openSheet();
        const screen = main().querySelector('.screen-package');
        await until(() => verdict.held !== null, 5000);
        verdict.held!('paid');
        await flush(20);
        expect(sheet()).not.toBeNull();
        expect(main().querySelector('.screen-package')).toBe(screen);
        expect(document.documentElement.dataset.wears).toBe(DEFAULT_WRAPPER);
    });
});

describe('a press on the open wrapper', () => {
    const art = (): HTMLElement => main().querySelector('.stage-card') as HTMLElement;
    /** A press on the wrapper: down at one point, the click at another (a drag when they differ). */
    function pressArt(to: { x?: number; y?: number } = {}, on: Element = art()): void {
        on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        on.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: to.x ?? 50, clientY: to.y ?? 50 }));
        on.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: to.x ?? 50, clientY: to.y ?? 50 }));
    }
    const settle = (): Promise<void> => new Promise(r => setTimeout(r, 850));

    it('open, the take panel and "done": opens the story as the control does, its focus back on the control', async () => {
        const l = loaders();
        setStoryLoaders(l);
        const g = plainLink({ wrapper: 'ecash' });
        openLink(g.link, g.chain);
        await unwrap();
        await settle();
        pressArt();
        await until(() => sheet() !== null);
        expect(l.calls).toBe(3);
        expect(rowBtn()!.textContent).toBe(t('pkg.take'));
        (sheet()!.querySelector('.story-close') as HTMLButtonElement).click();
        await flush();
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(pill());
        takeBtn()!.click();
        await flush();
        pressArt();
        await until(() => sheet() !== null);
        expect(l.calls).toBe(6);
        closeStory();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main().querySelector('.done') !== null);
        await flush();
        pressArt();
        await until(() => sheet() !== null);
        expect(l.calls).toBe(9);
        expect(rowBtn()).toBeNull();
        // The press stopped the wait for it to open by itself: it is not asked for again.
        closeStory();
        await new Promise(r => setTimeout(r, 2600));
        expect(l.calls).toBe(9);
        expect(sheet()).toBeNull();
    });

    it('not before the opening has finished, nor just after it; then it does', async () => {
        const l = loaders();
        setStoryLoaders(l);
        const g = plainLink({ wrapper: 'ecash' });
        openLink(g.link, g.chain);
        await wrapped();
        // Wrapped: the press is the wrapper's own, and it opens the gift, not the story.
        pressArt({}, main().querySelector('.tap')!);
        await flush();
        [...main().querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
        await until(() => takeBtn() !== undefined);
        await flush();
        expect(l.calls).toBe(0);
        pressArt();
        await flush();
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
        await settle();
        pressArt();
        await until(() => sheet() !== null);
        expect(l.calls).toBe(3);
    });

    it('a press begun while the opening plays, or during it, opens nothing, even once it has finished', async () => {
        const l = loaders();
        setStoryLoaders(l);
        stageHold.on = true;
        const g = plainLink({ wrapper: 'ecash' });
        openLink(g.link, g.chain);
        await wrapped();
        (main().querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        expect(main().querySelector('.tap')).toBeNull();
        expect(last()).toMatchObject({ opened: true, revealed: false });
        // Pressed while the opening plays.
        pressArt();
        await flush();
        expect(l.calls).toBe(0);
        // Down while it plays, up once it has finished and a while after.
        art().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        stageHold.release!();
        await until(() => takeBtn() !== undefined);
        await settle();
        art().dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        await flush();
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
        pressArt();
        await until(() => sheet() !== null);
        expect(l.calls).toBe(3);
    });

    it('a gift found empty, never opened on this screen: a press on the wrapper opens nothing, the control does', async () => {
        const l = loaders();
        setStoryLoaders(l);
        const chain = createDemoChain({ delayMs: 1 });
        openLink({ version: 1, secret: newSecret(), wrapper: 'ecash' }, chain);
        await until(() => told.some(f => (f as StoryFacts).state === 'empty'));
        await flush();
        await settle();
        expect(last()).toMatchObject({ state: 'empty', revealed: false });
        expect(main().querySelector('.tap')).toBeNull();
        pressArt();
        await flush();
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
        pill().click();
        await until(() => sheet() !== null);
        expect(l.calls).toBe(3);
    });

    it('not a press of another button, one the browser took back, or a button on something over it', async () => {
        const l = loaders();
        setStoryLoaders(l);
        const g = plainLink({ wrapper: 'ecash' });
        openLink(g.link, g.chain);
        await unwrap();
        await settle();
        art().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2, clientX: 50, clientY: 50 }));
        art().dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        await flush();
        art().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        art().dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
        art().dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        await flush();
        const over = document.createElement('button');
        main().querySelector('.stage-overlay')!.append(over);
        pressArt({}, over);
        await flush();
        over.remove();
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
        pressArt();
        await until(() => sheet() !== null);
        expect(l.calls).toBe(3);
    });

    it('a drag across it, or a scroll of the page meanwhile, opens nothing; nor a press on a wrapper with no story', async () => {
        const l = loaders();
        setStoryLoaders(l);
        const g = plainLink({ wrapper: 'ecash' });
        openLink(g.link, g.chain);
        await unwrap();
        await settle();
        pressArt({ x: 50, y: 90 });
        await flush();
        expect(l.calls).toBe(0);
        art().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        window.scrollTo(0, 200);
        Object.defineProperty(window, 'scrollY', { configurable: true, value: 200 });
        art().dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        await flush();
        expect(l.calls).toBe(0);
        Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
        // A click with no press before it (not a hand) opens nothing either.
        art().click();
        await flush();
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
        app!.stop();
        app = null;
        destroyCapsules();
        resetPage('en');
        setStoryLoaders(l);
        const other = plainLink();
        openLink(other.link, other.chain);
        await unwrap();
        await settle();
        pressArt();
        await flush();
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
        expect(pill().hidden).toBe(false);
    });

    it('a take left waiting for its answer: the control is not pressable, and a press on the wrapper opens nothing', async () => {
        const g = plainLink({ wrapper: 'ecash' });
        openLink(g.link, g.chain);
        await unwrap();
        await settle();
        takeBtn()!.click();
        await flush();
        g.chain.nextVerdict('unknown', 1);
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await flush(20);
        expect(last().locked).toBe(true);
        expect(pill().disabled).toBe(true);
        const l = loaders();
        setStoryLoaders(l);
        pressArt();
        await flush();
        expect(l.calls).toBe(0);
        expect(sheet()).toBeNull();
    });
});
