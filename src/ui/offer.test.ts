import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
vi.mock('./inapp', async orig => {
    const real = await orig<typeof import('./inapp')>();
    return { ...real, isInAppBrowser: vi.fn(() => false) };
});

import { createDemoChain, encodeLink, newSecret } from '../core';
import { plainGift } from '../core/testkit';
import { setLang, t } from '../i18n';
import { resetBusy, track } from './busy';
import { lowGraphics } from './calm';
import { isInAppBrowser } from './inapp';
import { paceFrame } from './pace';
import { boot, buttonByText, flush, resetPage, type Booted } from './testkit';

let app: Booted | null = null;
let now = 500_000;
/** The scenes sway at ten frames a second for long enough that the page calls itself slow. */
function drawSlowly(): void {
    now += 10_000;
    for (let i = 0; i < 180; i += 1) {
        now += 100;
        paceFrame(100, now);
    }
}
const note = (a: Booted) => a.root.querySelector('.gfx-offer') as HTMLElement | null;
const yes = (a: Booted) => buttonByText(note(a)!, t('gfx.offer.yes'));
const no = (a: Booted) => buttonByText(note(a)!, t('gfx.offer.no'));

beforeEach(() => {
    resetPage('en');
    vi.mocked(isInAppBrowser).mockReturnValue(false);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
    app?.stop();
    app = null;
    resetBusy();
    vi.restoreAllMocks();
});

describe('the page offers light graphics when it draws slowly', () => {
    it('says so under the bar, without painting the page again, with both answers as plain buttons', async () => {
        app = boot(undefined, { stay: true });
        const main = app.root.querySelector('main');
        expect(note(app)).toBeNull();
        drawSlowly();
        await flush();
        expect(app.root.querySelector('main')).toBe(main);
        expect(note(app)!.parentElement!.className).toBe('banner-wrap');
        expect(note(app)!.parentElement!.previousElementSibling!.className).toBe('topbar');
        expect(note(app)!.getAttribute('role')).toBe('region');
        expect(note(app)!.querySelector('[role="status"]')!.textContent).toBe(t('gfx.offer'));
        expect([...note(app)!.querySelectorAll('button')].map(b => b.textContent)).toEqual([t('gfx.offer.yes'), t('gfx.offer.no')]);
        expect(note(app)!.classList.contains('warning')).toBe(false);
        expect(localStorage.getItem('gift.gfx')).toBeNull();
    });

    it('taken: light graphics is on, the note is gone, the hand is on the gear, and it is not said again', async () => {
        app = boot(undefined, { stay: true });
        drawSlowly();
        await flush();
        yes(app).click();
        await flush();
        expect(lowGraphics()).toBe(true);
        expect(localStorage.getItem('gift.gfx')).toBe('low');
        expect(note(app)).toBeNull();
        expect(document.activeElement).toBe(app.root.querySelector('.lang-pick'));
        drawSlowly();
        await flush();
        expect(note(app)).toBeNull();
    });

    it('turned down: nothing on the page changes, the answer is kept, and neither this visit nor the next asks again', async () => {
        app = boot(undefined, { stay: true });
        const main = app.root.querySelector('main');
        drawSlowly();
        await flush();
        no(app).click();
        expect(note(app)).toBeNull();
        expect(app.root.querySelector('.banner-wrap')).toBeNull();
        expect(app.root.querySelector('main')).toBe(main);
        expect(lowGraphics()).toBe(false);
        expect(localStorage.getItem('gift.gfx')).toBe('full');
        app.stop();
        resetPage('en');
        localStorage.setItem('gift.gfx', 'full');
        app = boot(undefined, { stay: true });
        drawSlowly();
        await flush();
        expect(note(app)).toBeNull();
    });

    it('answered in the gear while the note is up: the note goes, and its button is never left dead', async () => {
        app = boot(undefined, { stay: true });
        drawSlowly();
        await flush();
        expect(note(app)).not.toBeNull();
        (app.root.querySelector('.gfx') as HTMLButtonElement).click();
        await flush();
        expect(lowGraphics()).toBe(true);
        expect(note(app)).toBeNull();
        (app.root.querySelector('.gfx') as HTMLButtonElement).click();
        await flush();
        expect(localStorage.getItem('gift.gfx')).toBe('full');
        expect(note(app)).toBeNull();
    });

    it('turned down, the hand goes to the gear; a gift being taken home while the note is up greys its yes', async () => {
        app = boot(undefined, { stay: true });
        drawSlowly();
        await flush();
        let done = (): void => {};
        const work = track(new Promise<void>(res => (done = res)));
        expect(yes(app).disabled).toBe(true);
        yes(app).click();
        expect(lowGraphics()).toBe(false);
        done();
        await work;
        expect(yes(app).disabled).toBe(false);
        no(app).click();
        expect(document.activeElement).toBe(app.root.querySelector('.lang-pick'));
    });

    it('stays through a change of language, in the new language', async () => {
        app = boot(undefined, { stay: true });
        drawSlowly();
        await flush();
        setLang('vi');
        await flush();
        expect(note(app)!.querySelector('[role="status"]')!.textContent).toBe(t('gfx.offer'));
        expect(t('gfx.offer.no')).toBe('Giữ nguyên');
        no(app).click();
        expect(localStorage.getItem('gift.gfx')).toBe('full');
    });

    it('is shown where a gift is made too, and never on a gift\'s own screens: it waits for the shop', async () => {
        app = boot();
        drawSlowly();
        await flush();
        expect(app.root.querySelector('.screen-home')).toBeNull();
        expect(note(app)).not.toBeNull();
        app.stop();

        resetPage('en');
        const secret = newSecret();
        const link = encodeLink({ version: 1, secret, wrapper: 'lixi' }, location.origin);
        const chain = createDemoChain();
        chain.fund(plainGift(secret).address, 50_000n);
        history.replaceState(null, '', '/' + link.slice(link.indexOf('#')));
        app = boot(chain);
        await flush();
        drawSlowly();
        await flush();
        expect(note(app)).toBeNull();
        history.replaceState(null, '', '/');
        window.dispatchEvent(new Event('hashchange'));
        await flush();
        expect(app.root.querySelector('.screen-home')).not.toBeNull();
        expect(note(app)).not.toBeNull();
    });

    it('a notice about another app\'s browser keeps its place: the offer waits', async () => {
        vi.mocked(isInAppBrowser).mockReturnValue(true);
        app = boot(undefined, { stay: true });
        expect(app.root.querySelector('.banner.warning')).not.toBeNull();
        drawSlowly();
        await flush();
        expect(note(app)).toBeNull();
        expect(app.root.querySelectorAll('.banner-wrap').length).toBe(1);
    });

    it('is not made to a visitor who already answered, in this tab or another, nor where the system asks for less motion', async () => {
        app = boot(undefined, { stay: true });
        localStorage.setItem('gift.gfx', 'full');
        drawSlowly();
        await flush();
        expect(note(app)).toBeNull();
        app.stop();

        resetPage('en');
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('prefers-reduced-motion'), addEventListener() {}, removeEventListener() {} }));
        app = boot(undefined, { stay: true });
        drawSlowly();
        await flush();
        expect(note(app)).toBeNull();
        vi.unstubAllGlobals();
    });

    it('while a gift is being taken home it is neither shown nor taken', async () => {
        app = boot(undefined, { stay: true });
        let done = (): void => {};
        const work = track(new Promise<void>(res => (done = res)));
        drawSlowly();
        await flush();
        expect(note(app)).toBeNull();
        done();
        await work;
    });
});
