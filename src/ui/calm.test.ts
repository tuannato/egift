import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mounted: { reducedMotion?: boolean }[] = [];
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return {
        ...real,
        mountStage: (host: HTMLElement, def: unknown, opts: { reducedMotion?: boolean; onReveal?: () => void }) => {
            mounted.push(opts);
            return fakeMountStage(host, def, opts);
        },
    };
});

import { t } from '../i18n';
import { graphicsAnswered, keepFullGraphics, lowGraphics, onLowGraphicsChange, rereadGraphics, setLowGraphics } from './calm';
import { resetBusy, track } from './busy';
import { startLight } from './light';
import { createDemoChain, encodeLink, newSecret } from '../core';
import { plainGift } from '../core/testkit';
import { boot, flush, resetPage, type Booted } from './testkit';

let app: Booted | null = null;
const gear = (a: Booted) => a.root.querySelector('.lang-pick') as HTMLButtonElement;
const gfx = (a: Booted) => a.root.querySelector('.gfx') as HTMLButtonElement | null;
/** What the system says about motion, for this test. */
function systemAsksForLess(yes: boolean): void {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: yes && q.includes('prefers-reduced-motion'), addEventListener() {}, removeEventListener() {} }));
}

beforeEach(() => {
    resetPage('en');
    mounted.length = 0;
    systemAsksForLess(false);
});
afterEach(() => {
    app?.stop();
    app = null;
    resetBusy();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('light graphics', () => {
    it('is off on a first visit, kept as one word once chosen, and switched back is an answer kept too', () => {
        expect(lowGraphics()).toBe(false);
        expect(graphicsAnswered()).toBe(false);
        const heard = vi.fn();
        const off = onLowGraphicsChange(heard);
        setLowGraphics(true);
        expect(lowGraphics()).toBe(true);
        expect(localStorage.getItem('gift.gfx')).toBe('low');
        setLowGraphics(true);
        expect(heard).toHaveBeenCalledTimes(1);
        expect(graphicsAnswered()).toBe(true);
        setLowGraphics(false);
        expect(lowGraphics()).toBe(false);
        expect(localStorage.getItem('gift.gfx')).toBe('full');
        expect(graphicsAnswered()).toBe(true);
        expect(heard).toHaveBeenCalledTimes(2);
        off();
    });

    it('an offer turned down is kept as the other word, changes nothing on the page, and never undoes a choice of light graphics', () => {
        const heard = vi.fn();
        const off = onLowGraphicsChange(heard);
        keepFullGraphics();
        expect(localStorage.getItem('gift.gfx')).toBe('full');
        expect(graphicsAnswered()).toBe(true);
        expect(lowGraphics()).toBe(false);
        expect(heard).not.toHaveBeenCalled();
        setLowGraphics(true);
        keepFullGraphics();
        expect(localStorage.getItem('gift.gfx')).toBe('low');
        off();
    });

    it('an answer given in another tab is seen once storage is read again', () => {
        expect(graphicsAnswered()).toBe(false);
        localStorage.setItem('gift.gfx', 'full');
        expect(graphicsAnswered()).toBe(false);
        rereadGraphics();
        expect(graphicsAnswered()).toBe(true);
        localStorage.setItem('gift.gfx', 'something else');
        rereadGraphics();
        expect(graphicsAnswered()).toBe(false);
    });

    it('lasts for the visit in a browser that refuses storage', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('refused');
        });
        setLowGraphics(true);
        expect(lowGraphics()).toBe(true);
        setLowGraphics(false);
        expect(lowGraphics()).toBe(false);
    });

    it('the gear stands after the speaker and holds the switch above the languages; a press stills every scene and paints the page again', () => {
        // The create screen: it carries a scene from the start (a door on the shelf has one only once it is worn).
        app = boot();
        const tools = app.root.querySelector('.topbar-tools')!;
        expect([...tools.children].map(c => c.className)).toEqual(['sound', 'langs']);
        expect(gear(app).getAttribute('aria-label')).toBe(t('app.settings.label'));
        expect([...app.root.querySelector('.lang-menu')!.children].map(c => c.className)).toEqual(['lang-item gfx', 'lang-head', 'lang-list']);
        expect(app.root.querySelectorAll('.lang-list .lang-item').length).toBe(13);
        expect(gfx(app)!.getAttribute('role')).toBe('switch');
        expect(gfx(app)!.getAttribute('aria-checked')).toBe('false');
        expect(gfx(app)!.textContent).toBe(t('gfx.name') + t('gfx.hint'));
        expect(document.documentElement.hasAttribute('data-gfx')).toBe(false);
        expect(mounted.length).toBeGreaterThan(0);
        expect(mounted.every(o => o.reducedMotion === false)).toBe(true);

        mounted.length = 0;
        gear(app).click();
        expect(app.root.querySelector<HTMLElement>('.lang-menu')!.hidden).toBe(false);
        gfx(app)!.click();
        expect(lowGraphics()).toBe(true);
        expect(gfx(app)!.getAttribute('aria-checked')).toBe('true');
        expect(document.documentElement.getAttribute('data-gfx')).toBe('low');
        expect(mounted.length).toBeGreaterThan(0);
        expect(mounted.every(o => o.reducedMotion === true)).toBe(true);
        // The page was painted again: the menu is shut and the hand is back on the gear.
        expect(app.root.querySelector<HTMLElement>('.lang-menu')!.hidden).toBe(true);
        expect(document.activeElement).toBe(gear(app));

        mounted.length = 0;
        gfx(app)!.click();
        expect(lowGraphics()).toBe(false);
        expect(document.documentElement.hasAttribute('data-gfx')).toBe(false);
        expect(mounted.every(o => o.reducedMotion === false)).toBe(true);
    });

    it('the next visit starts the way the last one was left', () => {
        localStorage.setItem('gift.gfx', 'low');
        app = boot();
        expect(mounted.length).toBeGreaterThan(0);
        expect(gfx(app)!.getAttribute('aria-checked')).toBe('true');
        expect(document.documentElement.getAttribute('data-gfx')).toBe('low');
        expect(mounted.every(o => o.reducedMotion === true)).toBe(true);
    });

    it('does nothing while the page is busy', async () => {
        app = boot(undefined, { stay: true });
        let done = (): void => {};
        const work = track(new Promise<void>(res => (done = res)));
        expect(gear(app).disabled).toBe(true);
        gfx(app)!.click();
        expect(lowGraphics()).toBe(false);
        done();
        await work;
        expect(gear(app).disabled).toBe(false);
    });

    it('is not offered to a person whose system already asks for less motion: the gear holds the languages alone', () => {
        systemAsksForLess(true);
        app = boot();
        expect(gfx(app)).toBeNull();
        expect(app.root.querySelectorAll('.lang-list .lang-item').length).toBe(13);
        expect(mounted.length).toBeGreaterThan(0);
        expect(mounted.every(o => o.reducedMotion === true)).toBe(true);
    });

    it('a gift that was opened stays opened when the switch paints the page again', async () => {
        const secret = newSecret();
        const link = encodeLink({ version: 1, secret, wrapper: 'lixi' }, location.origin);
        const chain = createDemoChain();
        chain.fund(plainGift(secret).address, 50_000n);
        history.replaceState(null, '', '/' + link.slice(link.indexOf('#')));
        app = boot(chain);
        await flush();
        (app.root.querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        // Opened: nothing is left to tap, and the way home is offered.
        expect(app.root.querySelector('.tap')).toBeNull();
        const before = app.root.querySelector('main')!.textContent;
        gfx(app)!.click();
        await flush();
        expect(lowGraphics()).toBe(true);
        expect(app.root.querySelector('.tap')).toBeNull();
        expect(app.root.querySelector('main')!.textContent).toBe(before);
    });

    it('the light that follows the hand rests with light graphics, and comes back with motion', async () => {
        const root = document.documentElement;
        startLight();
        const move = async (x: number): Promise<void> => {
            window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: 10 }));
            await new Promise(res => requestAnimationFrame(() => res(null)));
        };
        await move(window.innerWidth);
        expect(root.style.getPropertyValue('--lx')).toBe('1.000');
        setLowGraphics(true);
        await move(0);
        expect(root.style.getPropertyValue('--lx')).toBe('1.000');
        setLowGraphics(false);
        await move(0);
        expect(root.style.getPropertyValue('--lx')).toBe('0.000');
    });

    it('opening the gear puts the hand on the switch; Escape shuts it and gives the hand back to the gear', () => {
        app = boot(undefined, { stay: true });
        expect(gear(app).hasAttribute('aria-haspopup')).toBe(false);
        expect(gear(app).getAttribute('aria-controls')).toBe(app.root.querySelector('.lang-menu')!.id);
        gear(app).click();
        expect(gear(app).getAttribute('aria-expanded')).toBe('true');
        expect(document.activeElement).toBe(gfx(app));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(app.root.querySelector<HTMLElement>('.lang-menu')!.hidden).toBe(true);
        expect(gear(app).getAttribute('aria-expanded')).toBe('false');
        expect(document.activeElement).toBe(gear(app));
    });

    it('a stored choice still rests the page for a person whose system asks for less motion, and stopping the page lets go of it', () => {
        localStorage.setItem('gift.gfx', 'low');
        systemAsksForLess(true);
        app = boot(undefined, { stay: true });
        expect(gfx(app)).toBeNull();
        expect(document.documentElement.getAttribute('data-gfx')).toBe('low');
        app.stop();
        app = null;
        expect(document.documentElement.hasAttribute('data-gfx')).toBe(false);
    });

    it('the styles rest the page\'s own endless motion under light graphics: lose a rule and Firefox pays for it again', () => {
        const css = (f: string): string => readFileSync(join(__dirname, '../styles', f), 'utf8');
        for (const sel of ['.amb', '.slide-hint', '.capsule.is-busy::after', '.is-sheen .amount']) expect(css('capsule.css'), sel).toContain(`:root[data-gfx="low"] ${sel}`);
        expect(css('capsule.css')).toMatch(/:root\[data-gfx="low"\] \.is-sheen \.amount \{ animation: none; \}/);
        expect(css('home.css')).toContain(':root[data-gfx="low"] .shelf-arrow--next { animation: none; }');
        // By default the pools drift in steps, never frame by frame.
        expect(css('theatre.css').match(/animation: drift-[abc] \d+s steps\(\d+\) infinite alternate;/g)?.length).toBe(3);
    });

    it('the file that keeps the choice writes one named key with one of two fixed words, and knows nothing of any gift', () => {
        const s = readFileSync(join(__dirname, 'calm.ts'), 'utf8');
        expect(s).toContain("const GFX_KEY = 'gift.gfx';");
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(GFX_KEY'))).toBe(true);
        expect(s.match(/localStorage\.setItem\(/g)?.length).toBe(2);
        expect(s).toContain("localStorage.setItem(GFX_KEY, 'low');");
        expect(s).toContain("localStorage.setItem(GFX_KEY, 'full');");
        expect(s).not.toContain('removeItem');
        expect(/location|\.hash\b|secret\b|\.sk\b|decodeFragment|encodeLink|\.link\b|address|sats|wrapper|wish/i.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
    });
});
