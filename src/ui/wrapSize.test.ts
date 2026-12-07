/* The size of the wrapper on a wide screen (wrapSize.ts): the kept choice, the button, and the styles that show it. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { LANGS, setLang, t } from '../i18n';
import { createDemoChain, encodeLink, newSecret } from '../core';
import { plainGift } from '../core/testkit';
import { boot, createGift, flush, resetPage, type Booted } from './testkit';
import { setLowGraphics } from './calm';
import { sizesNear, startWrapSize } from './wrapSize';

const root = document.documentElement;
const CSS = readFileSync(join(process.cwd(), 'src/styles/capsule.css'), 'utf8');
/** The part of the styles for a wide screen with a mouse where motion is welcome. */
const WIDE = (() => {
    const at = CSS.indexOf('@media (min-width: 960px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {', CSS.indexOf('.wrap-btn { display: none; }'));
    return CSS.slice(at, CSS.indexOf('\n}', at));
})();

let app: Booted | null = null;
const btn = (): HTMLButtonElement => app!.root.querySelector('.wrap-btn') as HTMLButtonElement;
/** Whether the styles' rule shows the button on the screen as it stands: the rule word for word, read by hand (`:has` is not all there in the test's own DOM). */
const shown = (): boolean => {
    expect(WIDE).toContain(':root:not([data-wrap-same]) .shell:has(.layout-plate > .plate):not(:has(.layout--invalid)) > .wrap-btn { display: grid; }');
    const shell = btn().parentElement!;
    expect(shell.className).toBe('shell');
    return root.dataset.wrapSame === undefined && shell.querySelector('.layout-plate > .plate') !== null && shell.querySelector('.layout--invalid') === null;
};
function size(w: number, hgt: number): void {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: hgt });
    window.dispatchEvent(new Event('resize'));
}
async function gift(state: 'there' | 'taken' | 'none' = 'there'): Promise<void> {
    const secret = newSecret();
    const key = plainGift(secret);
    const chain = createDemoChain();
    if (state !== 'none') chain.fund(key.address, 8888n);
    if (state === 'taken') chain.steal(key.address);
    history.replaceState(null, '', new URL(encodeLink({ version: 1, secret, wrapper: 'mecha' }, 'https://x.test')).hash);
    app = boot(chain, { stay: true });
    await flush();
}

beforeEach(() => {
    resetPage('en');
    size(1440, 900);
});
afterEach(() => {
    app?.stop();
    app = null;
    size(1024, 768);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('the size of the wrapper on a wide screen', () => {
    it('is small on a first visit; "large" is kept as one word, and small again keeps nothing', async () => {
        await gift();
        expect(root.dataset.wrap).toBeUndefined();
        expect(localStorage.getItem('gift.wrap')).toBeNull();
        btn().click();
        expect(root.dataset.wrap).toBe('large');
        expect(localStorage.getItem('gift.wrap')).toBe('large');
        btn().click();
        expect(root.dataset.wrap).toBeUndefined();
        expect(localStorage.getItem('gift.wrap')).toBeNull();
    });

    it('a kept "large" is on the page before the first screen is drawn, and nothing of it is left when the page stops', async () => {
        localStorage.setItem('gift.wrap', 'large');
        const seen: (string | undefined)[] = [];
        const w = startWrapSize();
        w.apply();
        seen.push(root.dataset.wrap);
        w.stop();
        expect(seen).toEqual(['large']);
        expect(root.dataset.wrap).toBeUndefined();
        await gift();
        expect(root.dataset.wrap).toBe('large');
        expect(btn().getAttribute('aria-label')).toBe(t('wrap.smaller'));
        app!.stop();
        app = null;
        expect(root.dataset.wrap).toBeUndefined();
        expect(root.dataset.wrapSame).toBeUndefined();
    });

    it('any other word is small, and a browser that refuses storage keeps the choice as long as the page', async () => {
        localStorage.setItem('gift.wrap', 'huge');
        await gift();
        expect(root.dataset.wrap).toBeUndefined();
        app!.stop();
        const refuse = (): never => {
            throw new Error('no');
        };
        vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse, clear: refuse, key: refuse, length: 0 });
        const w = startWrapSize();
        const b = w.button();
        b.click();
        expect(root.dataset.wrap).toBe('large');
        b.click();
        expect(root.dataset.wrap).toBeUndefined();
        w.stop();
    });

    it('the button says what a press does, once, in every language, and after the page is drawn again', async () => {
        await gift();
        expect(btn().hasAttribute('aria-pressed')).toBe(false);
        expect(btn().getAttribute('aria-label')).toBe(t('wrap.larger'));
        btn().click();
        for (const l of LANGS) {
            setLang(l);
            await flush();
            expect(btn().getAttribute('aria-label'), l).toBe(t('wrap.smaller'));
            expect(t('wrap.smaller'), l).not.toBe(t('wrap.larger'));
            expect(root.dataset.wrap, l).toBe('large');
        }
    });

    it('stands once in the frame, right after the top bar, never in the screen itself: a press draws nothing again', async () => {
        await gift();
        expect(app!.root.querySelectorAll('.wrap-btn')).toHaveLength(1);
        expect(btn().previousElementSibling?.classList.contains('topbar')).toBe(true);
        expect(app!.root.querySelector('main .wrap-btn')).toBeNull();
        const was = btn();
        const screen = app!.root.querySelector('main')!.firstElementChild;
        btn().click();
        expect(btn()).toBe(was);
        expect(app!.root.querySelector('main')!.firstElementChild).toBe(screen);
    });

    it('is shown on a gift in every state and where it is paid for; not on the home page, the create step or a broken link', async () => {
        for (const state of ['there', 'taken', 'none'] as const) {
            resetPage('en');
            await gift(state);
            expect(shown(), state).toBe(true);
            app!.stop();
        }
        resetPage('en');
        app = boot(createDemoChain());
        await flush();
        expect(app.root.dataset.screen).toBe('create');
        expect(shown(), 'create').toBe(false);
        await createGift(app.root);
        await flush();
        expect(app.root.dataset.screen).toBe('created');
        expect(shown(), 'created').toBe(true);
        app.stop();
        resetPage('en');
        app = boot(createDemoChain(), { stay: true });
        await flush();
        expect(app.root.dataset.screen).toBe('home');
        expect(shown(), 'home').toBe(false);
        app.stop();
        history.replaceState(null, '', '#nonsense');
        app = boot(createDemoChain(), { stay: true });
        await flush();
        expect(app.root.querySelector('.layout--invalid')).toBeTruthy();
        expect(shown(), 'invalid').toBe(false);
    });

    it('where the two sizes are nearly the same there is no button, and the wrapper is never left large without one', async () => {
        for (const [w, hgt] of [[960, 700], [1024, 768], [1200, 1000]] as const) expect(sizesNear(w, hgt), `${w}x${hgt}`).toBe(true);
        for (const [w, hgt] of [[1280, 720], [1366, 768], [1440, 900], [1920, 1080], [2560, 1440]] as const) expect(sizesNear(w, hgt), `${w}x${hgt}`).toBe(false);
        await gift();
        btn().click();
        size(1024, 768);
        expect(shown()).toBe(false);
        expect(root.dataset.wrap).toBeUndefined();
        // The choice itself is kept: a window made wide again shows it.
        expect(localStorage.getItem('gift.wrap')).toBe('large');
        size(1440, 900);
        expect(shown()).toBe(true);
        expect(root.dataset.wrap).toBe('large');
    });

    it('the figures it compares are the styles\' own', () => {
        expect(CSS).toContain('--cap-w: 440px;');
        expect(CSS).toContain(':root { --cap-right: clamp(20px, 3vw, 48px); }');
        expect(WIDE).toContain('--art: min(calc(100svh * var(--ar)), calc(100vw - 440px - 104px));');
    });

    it('the picture is carried, by its transform alone; with light graphics nothing moves', async () => {
        await gift();
        const ran: { el: Element; frames: Record<string, string>[]; cancel: ReturnType<typeof vi.fn> }[] = [];
        const animate = vi.fn(function (this: Element, frames: Record<string, string>[]) {
            const a = { el: this, frames, cancel: vi.fn() };
            ran.push(a);
            return a;
        });
        Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
        try {
            vi.useFakeTimers();
            const heard = vi.fn();
            window.addEventListener('resize', heard);
            btn().click();
            expect(ran).toHaveLength(1);
            expect(ran[0]!.el.className).toBe('layout-plate');
            for (const f of ran[0]!.frames) expect(Object.keys(f).sort()).toEqual(['transform', 'transformOrigin']);
            expect(root.dataset.wrapMoving).toBe('');
            expect(heard).toHaveBeenCalledTimes(1);
            // A second press before it is over: the first is dropped.
            vi.advanceTimersByTime(300);
            btn().click();
            expect(ran[0]!.cancel).toHaveBeenCalled();
            vi.advanceTimersByTime(500);
            expect(root.dataset.wrapMoving).toBe('');
            vi.advanceTimersByTime(200);
            expect(root.dataset.wrapMoving).toBeUndefined();
            // What fits itself to the panel's width is told at once, and when the move is over.
            expect(heard).toHaveBeenCalledTimes(3);
            window.removeEventListener('resize', heard);
            vi.useRealTimers();
            setLowGraphics(true);
            await flush();
            btn().click();
            expect(root.dataset.wrap).toBe('large');
            expect(ran).toHaveLength(2);
            // The styles move nothing either.
            expect(WIDE).toContain(':root[data-wrap-moving]:not([data-gfx="low"]) :is(.capsule.layout-body, .topbar, .banner-wrap, .wrap-btn) { transition: right 600ms');
            expect(WIDE).toContain(':root[data-wrap-moving="start"] .layout-plate > .plate.plate { transition: none; }');
        } finally {
            delete (HTMLElement.prototype as { animate?: unknown }).animate;
        }
    });

    it('a hand that pressed the button cannot press the picture under it until it has moved; a key can', async () => {
        await gift();
        const at = (type: string, x: number, y: number, detail = 1): MouseEvent => new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, detail });
        expect(WIDE).toContain(':root[data-wrap-held] .tap { pointer-events: none; }');
        btn().dispatchEvent(at('click', 600, 800));
        expect(root.dataset.wrap).toBe('large');
        expect(root.dataset.wrapHeld).toBe('');
        window.dispatchEvent(at('pointermove', 605, 803));
        expect(root.dataset.wrapHeld).toBe('');
        window.dispatchEvent(at('pointermove', 600, 780));
        expect(root.dataset.wrapHeld).toBeUndefined();
        btn().dispatchEvent(at('click', 0, 0, 0));
        expect(root.dataset.wrap).toBeUndefined();
        expect(root.dataset.wrapHeld).toBeUndefined();
        // Nothing of it outlives the page.
        btn().dispatchEvent(at('click', 600, 800));
        app!.stop();
        app = null;
        expect(root.dataset.wrapHeld).toBeUndefined();
    });

    it('only a wide screen with a mouse, where motion is welcome, has any of it; the home page keeps its widths', () => {
        const head = CSS.slice(0, CSS.indexOf(WIDE));
        // Outside that part of the styles the button is only ever hidden, and the large size is asked for by name.
        expect(head.match(/\.wrap-btn/g)).toHaveLength(1);
        expect(CSS.slice(CSS.indexOf(WIDE) + WIDE.length)).not.toContain('.wrap-btn');
        const small = ':is(:root:not([data-wrap="large"]) [data-screen]:not([data-screen="home"]), [data-screen="create"])';
        const rules = [...CSS.matchAll(/^ *(.*\.layout-plate > \.plate (?:\.plate-frame )?)\{/gm)].map(x => x[1]!);
        expect(rules.length).toBeGreaterThan(3);
        for (const rule of rules) expect(rule.startsWith(':root[data-wrap="large"] ') || rule.startsWith(`${small} `), rule).toBe(true);
        // Whatever sets a width, or moves what stands beside the panel, is said of the small size and never of the home page.
        const said = WIDE.replace(/\/\*[\s\S]*?\*\//g, '');
        for (const part of ['--art: ', '--cap-w: ', '--cap-right: ', 'inset: 0 auto 0 var(--cap-right)']) {
            const at = said.indexOf(part);
            expect(at, part).toBeGreaterThan(0);
            expect(said.indexOf(part, at + 1), part).toBe(-1);
            expect(said.slice(0, said.lastIndexOf('{', at)).split(/[{}]/).pop()!.trim().startsWith(small), part).toBe(true);
        }
        for (const part of ['.topbar { right:', '.banner-wrap { right:']) {
            expect(said.split(part), part).toHaveLength(2);
            expect(said, part).toContain(`${small} ${part}`);
        }
        expect(WIDE.match(/--cap-w: clamp/g)).toHaveLength(1);
    });
});
