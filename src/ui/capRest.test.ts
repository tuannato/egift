/**
 * Beside a gift that is open, on a short phone, the capsule rests a little lower, so that it does not cover the gift's
 * middle; the gift itself stays where it stood (owner, 2026-12-15). Taller phones, tablets, phones turned on their
 * side, wide screens and every other screen are as they were.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoChain, encodeLink, newSecret } from '../core';
import { plainGift } from '../core/testkit';
import { t } from '../i18n';
import { destroyCapsules, makeCapsule, restLimit, uprightPhone } from './capsule';
import { h } from './dom';
import { boot, flush, resetPage, type Booted } from './testkit';

const root = document.documentElement;
const prop = (name: string): string => root.style.getPropertyValue(name);
let app: Booted | null = null;
beforeEach(() => resetPage('en'));
afterEach(() => {
    app?.stop();
    app = null;
    destroyCapsules();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** A phone `w` by `vh`, held upright: a narrow screen, no keyboard. */
function phone(w: number, vh: number, wide = false): void {
    vi.stubGlobal('innerHeight', vh);
    vi.stubGlobal('innerWidth', w);
    vi.stubGlobal('visualViewport', undefined);
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width: 960px') ? wide : false, media: q, addEventListener() {}, removeEventListener() {} }));
}
/** The gift's width on the receiver's screen of a narrow page (`min(112vw, 84% of the height × 360/450)`). */
const artOf = (w: number, vh: number): number => Math.min(w * 1.12, vh * 0.84 * 0.8);
const settle = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 20));
};

/** The phones the rule was drawn for: the capsule's height before, and beside an open gift. */
const PHONES: [w: number, vh: number, was: number, open: number][] = [
    [320, 568, 340, 320],
    [360, 640, 384, 367],
    [375, 667, 400, 384],
    [375, 812, 487, 487],
    [390, 844, 506, 506],
    [414, 736, 441, 429],
];
/** Pages that are not a phone held upright: a tablet, and phones on their side. Their capsule rests as ever. */
const OTHERS: [w: number, vh: number, rest: number][] = [
    [768, 1024, 614],
    [740, 360, 216],
    [667, 375, 225],
    [568, 320, 192],
];

describe('the rule', () => {
    it('60% of the height; beside an open gift, at most 80% of the height less 24.5% of its width and 46 px', () => {
        expect(restLimit(640, 0)).toBe(384);
        expect(restLimit(640, 403.2)).toBeCloseTo(512 - 98.784 - 46, 6);
        expect(restLimit(568, 358.4)).toBeCloseTo(454.4 - 87.808 - 46, 6);
        expect(restLimit(667, 420)).toBeCloseTo(533.6 - 102.9 - 46, 6);
        // From 375 by 812 up, 60% already leaves the gift's middle in view: nothing changes.
        expect(restLimit(812, 420)).toBeCloseTo(812 * 0.6, 6);
        expect(restLimit(844, 436.8)).toBeCloseTo(844 * 0.6, 6);
        // Never higher than 60%, whatever the gift.
        for (const vh of [480, 568, 640, 812, 1024]) for (const art of [1, 200, 400, 900]) expect(restLimit(vh, art)).toBeLessThanOrEqual(vh * 0.6);
    });

    it('only on a phone held upright: narrower than 600 and taller than wide', () => {
        for (const [w, vh] of PHONES) expect(uprightPhone(w, vh), `${w}x${vh}`).toBe(true);
        for (const [w, vh] of OTHERS) expect(uprightPhone(w, vh), `${w}x${vh}`).toBe(false);
        expect(uprightPhone(599, 900)).toBe(true);
        expect(uprightPhone(600, 900)).toBe(false);
        expect(uprightPhone(400, 400)).toBe(false);
        expect(uprightPhone(0, 0)).toBe(false);
    });
});

describe('a capsule beside an open gift', () => {
    /** A capsule holding 700 of content, as the open gift's card does, and the gift beside it. */
    function capsuleOn(w: number, vh: number, content = 700, wide = false) {
        phone(w, vh, wide);
        const cap = makeCapsule([h('p', null, 'words')]);
        const art = h('figure', { class: 'plate' });
        document.body.append(art, cap.el);
        Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => content });
        Object.defineProperty(art, 'offsetWidth', { configurable: true, get: () => artOf(w, vh) });
        const clear = (on: boolean): void => void cap.el.dispatchEvent(new CustomEvent('cap:clear', { detail: { art: on ? art : null } }));
        const height = (): number => parseFloat(cap.el.style.height);
        return { cap, art, clear, height, grab: () => cap.el.querySelector('.cap-grab') as HTMLButtonElement | null };
    }

    for (const [w, vh, was, open] of PHONES) {
        it(`${w} by ${vh}: ${was} before, ${open} beside the open gift, and the gift is placed against ${was}`, async () => {
            const c = capsuleOn(w, vh);
            await settle();
            expect(c.height()).toBe(was);
            expect([prop('--cap-h'), prop('--cap-art')]).toEqual([`${was}px`, `${was}px`]);
            c.clear(true);
            await settle();
            expect(c.height()).toBe(open);
            // What stands on the capsule (the zoom button) follows the capsule; the gift does not move.
            expect([prop('--cap-h'), prop('--cap-art')]).toEqual([`${open}px`, `${was}px`]);
            // Let go: as before.
            c.clear(false);
            await settle();
            expect(c.height()).toBe(was);
            expect([prop('--cap-h'), prop('--cap-art')]).toEqual([`${was}px`, `${was}px`]);
            c.cap.destroy();
        });
    }

    for (const [w, vh, rest] of OTHERS) {
        it(`${w} by ${vh}, not a phone held upright: ${rest} beside the open gift as before it`, async () => {
            const c = capsuleOn(w, vh);
            await settle();
            expect(c.height()).toBe(rest);
            c.clear(true);
            await settle();
            expect(c.height()).toBe(rest);
            expect([prop('--cap-h'), prop('--cap-art')]).toEqual([`${rest}px`, `${rest}px`]);
            c.cap.destroy();
        });
    }

    it('a phone turned while the gift is open: on its side the capsule rests as ever, upright again it gives way again', async () => {
        const c = capsuleOn(360, 640);
        c.clear(true);
        await settle();
        expect(c.height()).toBe(367);
        phone(640, 360);
        window.dispatchEvent(new Event('resize'));
        await settle();
        expect(c.height()).toBe(216);
        expect(prop('--cap-art')).toBe('216px');
        phone(360, 640);
        window.dispatchEvent(new Event('resize'));
        await settle();
        expect(c.height()).toBe(367);
        c.cap.destroy();
    });

    it('the grabber still lifts it all the way and brings it back to the lower rest; lifted, the gift moves up with it as before', async () => {
        const c = capsuleOn(360, 640);
        c.clear(true);
        await settle();
        expect(c.height()).toBe(367);
        c.grab()!.click();
        await settle();
        expect(c.height()).toBe(576);
        expect([prop('--cap-h'), prop('--cap-art')]).toEqual(['576px', '576px']);
        c.grab()!.click();
        await settle();
        expect(c.height()).toBe(367);
        expect(prop('--cap-art')).toBe('384px');
        c.cap.destroy();
    });

    it('content that fits at 60% but not at the lower rest scrolls, with the grabber to lift it', async () => {
        const c = capsuleOn(360, 640, 375);
        await settle();
        expect([c.height(), c.grab()]).toEqual([375, null]);
        c.clear(true);
        await settle();
        expect(c.height()).toBe(367);
        expect(c.grab()).not.toBeNull();
        expect(c.cap.el.classList.contains('is-scroll')).toBe(true);
        // The gift stands against the 375 it stood against.
        expect(prop('--cap-art')).toBe('375px');
        c.cap.destroy();
    });

    it('a short card is not touched, and a wide screen keeps its one limit', async () => {
        const short = capsuleOn(360, 640, 200);
        short.clear(true);
        await settle();
        expect(short.height()).toBe(200);
        expect([prop('--cap-h'), prop('--cap-art')]).toEqual(['200px', '200px']);
        short.cap.destroy();
        const wide = capsuleOn(1440, 900, 900, true);
        wide.clear(true);
        await settle();
        expect(wide.height()).toBe(Math.floor(900 * 0.86));
        expect(prop('--cap-art')).toBe(`${Math.floor(900 * 0.86)}px`);
        wide.cap.destroy();
    });

    it('a gift that is not on the page any more is let go', async () => {
        const c = capsuleOn(360, 640);
        c.clear(true);
        await settle();
        expect(c.height()).toBe(367);
        c.art.remove();
        window.dispatchEvent(new Event('resize'));
        await settle();
        expect(c.height()).toBe(384);
        c.cap.destroy();
    });
});

describe('the receiver screen', () => {
    /** A funded gift opened on a phone `w` by `vh`, its card holding 700 of content. */
    async function receiver(w: number, vh: number): Promise<{ height: () => number; open: () => Promise<void> }> {
        phone(w, vh);
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
            return this.classList.contains('plate') ? artOf(w, vh) : 0;
        });
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
            return this.classList.contains('cap-inner') ? 700 : 0;
        });
        const secret = newSecret();
        const key = plainGift(secret);
        const url = encodeLink({ version: 1, secret, wrapper: 'lixi', wish: 'Happy birthday' }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        const chain = createDemoChain({ delayMs: 5 });
        chain.fund(key.address, 8_888n, { tx: { inputs: ['76a914' + '11'.repeat(20) + '88ac'], outputs: [] }, height: 1 });
        app = boot(chain);
        const a = app;
        await flush(12);
        const height = (): number => parseFloat((a.root.querySelector('.screen-package .capsule') as HTMLElement).style.height);
        const open = async (): Promise<void> => {
            (a.root.querySelector('.tap') as HTMLButtonElement).click();
            await flush();
            [...a.root.querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
            await flush(12);
            await settle();
        };
        await settle();
        return { height, open };
    }

    for (const [w, vh, was, open] of [...PHONES.slice(0, 4), ...OTHERS.slice(0, 2).map(([w, vh, rest]) => [w, vh, rest, rest] as const)]) {
        it(`${w} by ${vh}: the sealed gift's capsule as before; once open, ${open}, and the gift stays where it was`, async () => {
            const r = await receiver(w, vh);
            expect(r.height()).toBe(was);
            await r.open();
            expect(app!.root.querySelector('.amount')).not.toBeNull();
            expect(r.height()).toBe(open);
            expect([prop('--cap-h'), prop('--cap-art')]).toEqual([`${open}px`, `${was}px`]);
        });
    }
});

describe('the stylesheet', () => {
    const css = readFileSync(join(__dirname, '../styles/capsule.css'), 'utf8');
    it('the gift is placed against the capsule\'s usual height; the zoom button stands on the capsule itself', () => {
        const at = css.indexOf('--plate-y: calc(30px');
        expect(at).toBeGreaterThan(0);
        const line = css.slice(at, css.indexOf(';', at));
        expect(line).toContain('var(--cap-art, var(--cap-h))');
        expect(line).not.toContain('- var(--cap-h) -');
        expect(css).toContain('bottom: calc(var(--cap-h) + var(--kb, 0px)');
    });
});
