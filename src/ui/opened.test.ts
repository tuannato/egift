/**
 * The receiver's side of a link: how far the capsule rises for a locked gift, how a wrong answer is said, and a
 * link that holds several gifts without a question.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** How many times a wrapper's opening scene was played. */
const stage = vi.hoisted(() => ({ opens: 0 }));
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    const mountStage = (...args: Parameters<typeof fakeMountStage>) => {
        const hd = fakeMountStage(...args);
        const open = hd.open;
        hd.open = async () => {
            stage.opens++;
            await open();
        };
        return hd;
    };
    return { ...real, mountStage };
});
vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    return { ...real, takeHome: vi.fn(real.takeHome) };
});

import { BATCH_MAX, DEFAULT_WRAPPER, createDemoChain, encodeLink, formatXec, newSecret, stampOpReturnRaw, takeHome, unlockKey } from '../core';
import type { DemoChain, PackageState, TakeResult } from '../core';
import { setLang, t } from '../i18n';
import { WRAPPERS, setOfferForDev } from '../wrappers';
import { destroyCapsules, fitLimit, makeCapsule } from './capsule';
import { h } from './dom';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { plainGift, plainOf } from '../core/testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
    stage.opens = 0;
});
afterEach(() => {
    for (const w of WRAPPERS) setOfferForDev(w.id, null);
    app?.stop();
    app = null;
    destroyCapsules();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
const text = (a: Booted): string => main(a).textContent ?? '';
async function until(fn: () => boolean, ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
function openAt(frag: string, chain: DemoChain): Booted {
    history.replaceState(null, '', '/' + frag);
    app = boot(chain);
    return app;
}
const fragOf = (url: string): string => url.slice(url.indexOf('#'));
const b64url = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

describe('the capsule rises just far enough for one element', () => {
    it('the rule: not at all when the element already shows, as far as it needs when it does not, never past the full lift, never after a drag', () => {
        // A screen 664 high: the capsule rests at 398 and lifts to 597 at most.
        const rest = 664 * 0.6;
        const full = 664 * 0.9;
        // The element ends 300 under the top of the content: in view at rest, clear of the fade.
        expect(fitLimit(300, 24, rest, full)).toBe(rest);
        // It ends just inside the resting height but under the fade: that is not "in view".
        expect(fitLimit(360, 24, rest, full)).toBeGreaterThan(rest);
        // It ends at 480: the capsule rises to show it, with the grabber above and room under it, and no further.
        expect(fitLimit(480, 24, rest, full)).toBe(480 + 24 + 52);
        expect(fitLimit(480, 24, rest, full)).toBeLessThan(full);
        // It ends further down than the full lift can show: the full lift, and the rest is scrolled to.
        expect(fitLimit(900, 24, rest, full)).toBe(full);
        // No element to keep in view, or the person has moved the capsule themselves: the resting height.
        expect(fitLimit(null, 24, rest, full)).toBe(rest);
        // A tall screen, where today's capsule already shows the button: it stays where it is.
        expect(fitLimit(471 - 24, 24, 844 * 0.6, 844 * 0.9)).toBe(844 * 0.6);
    });

    /** A capsule on a narrow screen `vh` high, holding 700 of content whose button ends `need.at` under its top. */
    function capsuleOn(vh: number, need: { at: number }) {
        vi.stubGlobal('innerHeight', vh);
        vi.stubGlobal('visualViewport', undefined);
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        const button = h('button', { type: 'button' }, 'go');
        const cap = makeCapsule([h('p', null, 'words'), button]);
        document.body.append(cap.el);
        Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => 700 });
        const reads = { n: 0 };
        cap.inner.getBoundingClientRect = () => ({ top: 100, bottom: 800 }) as DOMRect;
        button.getBoundingClientRect = () => (reads.n++, { top: 100 + need.at - 50, bottom: 100 + need.at }) as DOMRect;
        const settle = async (): Promise<number> => {
            for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 20));
            return parseFloat(cap.el.style.height);
        };
        return { cap, button, reads, settle, grab: () => cap.el.querySelector('.cap-grab') as HTMLButtonElement };
    }
    const fit = (el: HTMLElement): void => void el.dispatchEvent(new CustomEvent('cap:fit', { bubbles: true }));

    it('a short screen: the capsule lifts for the button, follows it when the content grows, and stops at the full lift', async () => {
        const need = { at: 480 };
        const c = capsuleOn(664, need);
        // Without the asking, the capsule stands at its resting height and the button lies under its edge.
        expect(await c.settle()).toBe(398);
        fit(c.button);
        expect(await c.settle()).toBe(480 + 52);
        // The content above the button grew by a line (a wrong answer was said): the capsule follows, once.
        need.at = 510;
        const before = c.reads.n;
        window.dispatchEvent(new Event('resize'));
        expect(await c.settle()).toBe(510 + 52);
        expect(c.reads.n - before).toBe(1);
        // More than the full lift can show: never more than that.
        need.at = 640;
        window.dispatchEvent(new Event('resize'));
        expect(await c.settle()).toBe(597);
        expect(c.cap.el.classList.contains('is-tall')).toBe(false);
    });

    it('a tall screen, where the button already shows: no lift is asked for', async () => {
        const c = capsuleOn(900, { at: 480 });
        fit(c.button);
        expect(await c.settle()).toBe(540);
    });

    it('once the person has moved the capsule it is theirs: it comes down at their press and does not rise for the button again', async () => {
        const need = { at: 480 };
        const c = capsuleOn(664, need);
        fit(c.button);
        expect(await c.settle()).toBe(532);
        // The grabber brings a risen capsule down.
        c.grab().click();
        expect(await c.settle()).toBe(398);
        // The content changes height again: the capsule is not lifted against the person.
        need.at = 520;
        window.dispatchEvent(new Event('resize'));
        expect(await c.settle()).toBe(398);
        fit(c.button);
        expect(await c.settle()).toBe(398);
        // The grabber still lifts it all the way, and brings it back, as before.
        c.grab().click();
        expect(await c.settle()).toBe(597);
        expect(c.cap.el.classList.contains('is-tall')).toBe(true);
        c.grab().click();
        expect(await c.settle()).toBe(398);
    });

    it('the locked screen asks for it once, for the part that ends at its button', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const plain = { version: 1 as const, secret, wrapper: 'lixi', riddle: 'What says meow?' };
        const key = plainOf(await unlockKey(plain, 'cat'));
        chain.fund(key.address, 8888n);
        history.replaceState(null, '', '/' + fragOf(encodeLink({ ...plain, spot: key.pkh }, location.origin)));
        const asked: EventTarget[] = [];
        document.addEventListener('cap:fit', e => void asked.push(e.target!));
        app = boot(chain);
        await flush();
        expect(asked).toHaveLength(1);
        const slot = asked[0] as HTMLElement;
        // The part ends at the button, with the warning about paying just above it: nothing is put between or after them.
        const parts = [...(slot.querySelector('.riddle-form') as HTMLElement).children].filter(el => (el.textContent ?? '') !== '');
        expect(parts.at(-1)).toBe(slot.querySelector('button[type=submit]'));
        expect(parts.at(-2)?.textContent).toBe(t('pkg.empty.scam'));
        expect(slot.closest('.capsule')).not.toBeNull();
    });
});

describe('the capsule and an on-screen keyboard', () => {
    const root = document.documentElement;
    const settle = async (): Promise<void> => {
        for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 20));
    };
    function capsuleOn(vh: number, vw = 375) {
        vi.stubGlobal('innerHeight', vh);
        vi.stubGlobal('innerWidth', vw);
        vi.stubGlobal('visualViewport', undefined);
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        const field = h('input', { type: 'text' });
        const cap = makeCapsule([h('p', null, 'words'), field]);
        document.body.append(cap.el);
        Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => 700 });
        return { cap, field };
    }
    const resize = (vh: number, vw = 375): void => {
        vi.stubGlobal('innerHeight', vh);
        vi.stubGlobal('innerWidth', vw);
        window.dispatchEvent(new Event('resize'));
    };

    const art = (): string => root.style.getPropertyValue('--room-art');
    const real = (): string => root.style.getPropertyValue('--room');

    it('while a field has focus, a page made shorter keeps the size of the gift (`--room-art`) and places it in the real room (`--room`); a taller page, a new width or the field left takes the new size', async () => {
        const c = capsuleOn(812);
        await settle();
        expect([real(), art()]).toEqual(['812px', '812px']);
        c.field.focus();
        resize(480);
        await settle();
        expect([real(), art()]).toEqual(['480px', '812px']);
        // Android's Back: the keyboard closes and the focus stays. The page is taller again: taken.
        resize(900);
        await settle();
        expect(art()).toBe('900px');
        resize(480);
        await settle();
        expect([real(), art()]).toEqual(['480px', '900px']);
        // The field is left and no resize follows: let go a moment later all the same.
        c.field.blur();
        await settle();
        expect(art()).toBe('900px');
        await new Promise(r => setTimeout(r, 560));
        expect(art()).toBe('480px');
        // The screen turned with the focus in the field: a new width is always taken.
        c.field.focus();
        resize(375, 812);
        await settle();
        expect(art()).toBe('375px');
        c.cap.destroy();
        c.cap.el.remove();
    });

    it('a new screen takes the page as it is, even while a field has the focus', async () => {
        const other = h('input', { type: 'text' });
        document.body.append(other);
        other.focus();
        const c = capsuleOn(400);
        await settle();
        expect(art()).toBe('400px');
        c.cap.destroy();
        other.remove();
    });

    it('a field that is not typed in (a switch, a date picker) does not keep the size', async () => {
        const c = capsuleOn(812);
        const box = h('input', { type: 'checkbox' });
        c.cap.inner.append(box);
        await settle();
        box.focus();
        resize(480);
        await settle();
        expect(art()).toBe('480px');
        c.cap.destroy();
    });

    it('only what looks like a keyboard marks the page for a move with no bounce: the height changes, the width does not, and a field has or just had the focus', async () => {
        const c = capsuleOn(600);
        await settle();
        // The grabber and a panel opened: never.
        c.cap.el.querySelector<HTMLButtonElement>('.cap-grab')?.click();
        c.field.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
        await settle();
        expect(root.dataset.kbMove).toBeUndefined();
        // No field has the focus (a window dragged shorter): no mark.
        resize(500);
        expect(root.dataset.kbMove).toBeUndefined();
        // A keyboard opens.
        c.field.focus();
        resize(400);
        expect(root.dataset.kbMove).toBe('yes');
        await new Promise(r => setTimeout(r, 450));
        expect(root.dataset.kbMove).toBeUndefined();
        // The screen turns with the focus in the field: no mark.
        resize(375, 400);
        expect(root.dataset.kbMove).toBeUndefined();
        // The field is left and its keyboard closes just after: marked.
        c.field.blur();
        resize(812, 400);
        expect(root.dataset.kbMove).toBe('yes');
        c.cap.destroy();
        expect(root.dataset.kbMove).toBeUndefined();
    });

    it('the stylesheet: under that mark the capsule, the gift and the button above them move on one curve that never passes its mark, and not where less motion is asked for', () => {
        const css = readFileSync(join(__dirname, '../styles/capsule.css'), 'utf8');
        const at = css.indexOf(':root[data-kb-move]');
        expect(at).toBeGreaterThan(0);
        const block = css.slice(css.lastIndexOf('@media', at), css.indexOf('}', at) + 1);
        expect(block.startsWith('@media (prefers-reduced-motion: no-preference)')).toBe(true);
        for (const sel of ['.capsule.layout-body', '.plate', '.look-btn']) expect(block).toContain(sel);
        expect(block).not.toMatch(/--bounce|--spring|linear\(/);
        const curve = /transition-timing-function: cubic-bezier\(([^)]+)\)/.exec(block);
        expect(curve).not.toBeNull();
        const [, y1, , y2] = curve![1]!.split(',').map(Number);
        // Both handles inside 0..1: the curve never goes past where it ends, nor back before where it starts.
        for (const y of [y1!, y2!]) expect(y >= 0 && y <= 1).toBe(true);
    });
});

describe('a wrong answer is said right under the answer box', () => {
    const answer = async (a: Booted, value: string): Promise<void> => {
        type(a.root.querySelector('#rd-answer') as HTMLInputElement, value);
        const submit = a.root.querySelector('.riddle-form button[type=submit]') as HTMLButtonElement;
        (a.root.querySelector('.riddle-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => !a.root.contains(submit) || !submit.disabled);
        await flush();
    };
    async function oneGift(chain: DemoChain, spot = true) {
        const secret = newSecret();
        const plain = { version: 1 as const, secret, wrapper: 'lixi', riddle: 'What says meow?' };
        const key = plainOf(await unlockKey(plain, 'cat'));
        chain.fund(key.address, 8888n);
        return fragOf(encodeLink(spot ? { ...plain, spot: key.pkh } : plain, location.origin));
    }

    it('one gift: a red edge on the box, one line under it, nothing under the button; the answer stays, selected, and both go when it changes', async () => {
        for (const lang of ['en', 'vi'] as const) {
            resetPage(lang);
            const chain = createDemoChain();
            const a = openAt(await oneGift(chain), chain);
            await flush();
            let lifted = 0;
            a.root.addEventListener('cap:show', () => lifted++);
            const box = a.root.querySelector('#rd-answer') as HTMLInputElement;
            const line = a.root.querySelector('#rd-wrong') as HTMLElement;
            // The line is there from the start, empty, so that what is put in it is read out; the box is described by it.
            expect(line.getAttribute('role')).toBe('alert');
            expect(line.textContent).toBe('');
            expect(box.getAttribute('aria-describedby')!.split(' ')).toContain('rd-wrong');
            expect(box.nextElementSibling).toBe(line);
            await answer(a, 'dog');
            expect(a.root.querySelector('.screen-locked')).not.toBeNull();
            expect(line.textContent).toBe(lang === 'vi' ? 'Chưa đúng. Hãy thử lại.' : `${t('pkg.riddle.wrong')} ${t('pkg.riddle.again')}`);
            expect(line.classList.contains('field-msg--bad')).toBe(true);
            expect(box.classList.contains('input--bad')).toBe(true);
            expect(box.getAttribute('aria-invalid')).toBe('true');
            // Nothing is left under the button, and the capsule was not sent all the way up for it.
            expect((a.root.querySelector('#rd-msg') as HTMLElement).childElementCount).toBe(0);
            expect(lifted).toBe(0);
            // The order on the page: the box, its line, the warning about paying, the button.
            const order = ['#rd-answer', '#rd-wrong', '.riddle-form .scam', '.riddle-form button[type=submit]'].map(s => a.root.querySelector(s) as HTMLElement);
            for (let i = 1; i < order.length; i++) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(order[3]!.textContent).toBe(t('pkg.riddle.submit'));
            // The answer stays in the box, selected: typing replaces it.
            expect(box.value).toBe('dog');
            expect([box.selectionStart, box.selectionEnd]).toEqual([0, 3]);
            // The same wrong answer again is said again.
            await answer(a, 'dog');
            expect(line.textContent).not.toBe('');
            // As soon as the text changes, the edge and the line go.
            type(box, 'do');
            expect(line.textContent).toBe('');
            expect(box.classList.contains('input--bad')).toBe(false);
            expect(box.hasAttribute('aria-invalid')).toBe(false);
            // The other things an answer can meet keep their place under the button.
            type(box, '   ');
            (a.root.querySelector('.riddle-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            expect((a.root.querySelector('#rd-msg') as HTMLElement).textContent).toBe(t('pkg.riddle.need'));
            expect(line.textContent).toBe('');
            a.stop();
            app = null;
        }
    });

    it('a link that hides the status adds, in the same line, that the gift may not be funded yet', async () => {
        const chain = createDemoChain();
        const a = openAt(await oneGift(chain, false), chain);
        await flush();
        await answer(a, 'dog');
        expect((a.root.querySelector('#rd-wrong') as HTMLElement).textContent).toBe(`${t('pkg.riddle.wrong')} ${t('pkg.riddle.wrong.next')}`);
        expect((a.root.querySelector('#rd-msg') as HTMLElement).childElementCount).toBe(0);
    });

    it('a link shared by several: one that names its gifts knows the answer is wrong and says so; one that hides them says no gift matches', async () => {
        for (const lang of ['en', 'vi'] as const) {
            resetPage(lang);
            const chain = createDemoChain();
            const secret = newSecret();
            const plain = { version: 1 as const, secret, wrapper: 'signal', riddle: 'Your word?', many: true as const };
            const first = plainOf(await unlockKey(plain, 'red kite'));
            const second = plainOf(await unlockKey(plain, 'green hill'));
            const gone = plainOf(await unlockKey(plain, 'old oak'));
            chain.fund(first.address, 5_000n);
            chain.fund(second.address, 5_000n);
            chain.fund(gone.address, 5_000n);
            chain.steal(gone.address);
            // The link names its gifts: an answer whose key is none of them is wrong, for certain.
            let a = openAt(fragOf(encodeLink({ ...plain, spots: [first.pkh, second.pkh, gone.pkh] }, location.origin)), chain);
            await flush(12);
            await answer(a, 'blue sea');
            let box = a.root.querySelector('#rd-answer') as HTMLInputElement;
            let line = a.root.querySelector('#rd-wrong') as HTMLElement;
            expect(line.textContent).toBe(lang === 'vi' ? 'Chưa đúng. Hãy thử lại; không cần dấu, không phân biệt hoa thường.' : 'Not right. Try again; accents and capitals do not matter.');
            expect(line.textContent).toBe(t('pkg.riddle.wrong.named'));
            expect(box.classList.contains('input--bad')).toBe(true);
            expect((a.root.querySelector('#rd-msg') as HTMLElement).childElementCount).toBe(0);
            expect([box.value, box.selectionStart, box.selectionEnd]).toEqual(['blue sea', 0, 8]);
            type(box, 'blue');
            expect(line.textContent).toBe('');
            expect(box.classList.contains('input--bad')).toBe(false);
            // A right answer whose gift was already taken keeps its own sentence, under the button, and no red line.
            await answer(a, 'old oak');
            expect(line.textContent).toBe('');
            expect((a.root.querySelector('#rd-msg') as HTMLElement).textContent).toContain(t('pkg.riddle.taken.many'));
            a.stop();
            // The same gifts behind a link that hides them: the page cannot tell a wrong answer from one whose gifts are gone.
            a = openAt(fragOf(encodeLink(plain, location.origin)), chain);
            await flush(12);
            await answer(a, 'blue sea');
            box = a.root.querySelector('#rd-answer') as HTMLInputElement;
            line = a.root.querySelector('#rd-wrong') as HTMLElement;
            expect(line.textContent).toBe(t('pkg.riddle.wrong.many'));
            expect(line.textContent).not.toBe(t('pkg.riddle.wrong.named'));
            expect(box.classList.contains('input--bad')).toBe(true);
            expect((a.root.querySelector('#rd-msg') as HTMLElement).childElementCount).toBe(0);
            a.stop();
            app = null;
        }
    });
});

describe('a link with several gifts and no question', () => {
    /** A link whose gifts are the keys its secret gives at 0, 1, 2 …, funded with the amounts given (0: not funded). */
    function shared(chain: DemoChain, sats: readonly bigint[], opts: { wrapper?: string; wish?: string } = {}) {
        const secret = newSecret();
        const keys = Array.from({ length: BATCH_MAX }, (_, i) => plainGift(secret, i));
        sats.forEach((s, i) => s > 0n && chain.fund(keys[i]!.address, s));
        const url = encodeLink({ version: 1, secret, wrapper: opts.wrapper ?? 'signal', many: true, ...(opts.wish !== undefined ? { wish: opts.wish } : {}) }, location.origin);
        return { secret, keys, url, frag: fragOf(url) };
    }
    const pill = (a: Booted) => main(a).querySelector('.sbar') as HTMLElement | null;
    const pillSays = (a: Booted): string | null => {
        const p = pill(a);
        return p && !p.hidden ? (p.querySelector('.sbar-words')!.textContent ?? '') : null;
    };
    const left = (k: number, n: number): string => t('pkg.many.left.short', { k, n });
    /** The slide to the next gift, when it is offered: its knob, which is a button. */
    const more = (a: Booted): HTMLButtonElement | null => {
        const b = main(a).querySelector('.many-more .slide:not(.is-done) .slide-knob');
        return b && b.closest('[hidden]') === null ? (b as HTMLButtonElement) : null;
    };
    /** A closed gift's own slide or tap: not the slide that leads on from a gift that is gone. */
    const closed = (a: Booted): Element | null => main(a).querySelector('.invite .slide, .tap');
    const amount = (sats: bigint): string => formatXec(sats, 'en');
    async function reveal(a: Booted): Promise<void> {
        await flush();
        (a.root.querySelector('.tap') as HTMLButtonElement).click();
        await flush();
    }
    const dest = (): string => plainGift(newSecret()).address;
    /** Press "take home" on the open gift and send it to a fresh address. */
    async function take(a: Booted): Promise<void> {
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        type(main(a).querySelector('#th-addr') as HTMLInputElement, dest());
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
    }

    it('three funded gifts: the first is opened, with the line that says there are several and "3/3"; every place is asked about, a few at a time', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n], { wish: 'for the team' });
        const real = chain.read.bind(chain);
        const asked: string[] = [];
        let now = 0;
        let most = 0;
        chain.read = async (address: string) => {
            asked.push(address);
            most = Math.max(most, ++now);
            await new Promise(r => setTimeout(r, 1));
            now--;
            return real(address);
        };
        const a = openAt(l.frag, chain);
        // At once: the pill says the network is being asked, in grey, and nothing is offered yet.
        expect(pill(a)!.dataset.state).toBe('reading');
        expect(pillSays(a)).toBe(t('pkg.check.reading.many'));
        expect(main(a).querySelector('.slide, .tap')).toBeNull();
        await until(() => main(a).querySelector('.tap') !== null);
        // All nine places a gift may be were asked about, never more than three at once.
        expect(new Set(asked.slice(0, BATCH_MAX))).toEqual(new Set(l.keys.map(k => k.address)));
        expect(most).toBeLessThanOrEqual(3);
        expect(text(a)).toContain(t('pkg.many.lead'));
        expect(pillSays(a)).toBe(left(3, 3));
        expect(pill(a)!.dataset.state).toBe('known');
        // What the dots said (all three filled): every gift there, none gone, in the accent.
        expect(pill(a)!.querySelector('.sbar-say')!.textContent).toBe(t('pkg.many.left', { k: 3, n: 3 }));
        expect(pill(a)!.dataset.none).toBe('no');
        // Inside the gift's own screen, which is a live region itself: the bar is not one too (nothing said twice).
        expect(pill(a)!.closest('.below')).not.toBeNull();
        expect(main(a).querySelector('.below .sbar [aria-live], .below .sbar [role="status"]')).toBeNull();
        // Closed, it names no amount; opened, it is the first gift, laid out as any gift is.
        expect(text(a)).not.toContain(amount(5_000n));
        await reveal(a);
        expect(main(a).querySelector('.amount-block')!.textContent).toContain(amount(5_000n));
        expect(text(a)).toContain('for the team');
        expect([...main(a).querySelectorAll('.actions button')].map(b => b.textContent)).toEqual([t('pkg.take'), t('pkg.qr')]);
        // Open, the gift's screen is the one every gift has: the line and the pill have stepped aside.
        expect(pill(a)).toBeNull();
        expect(text(a)).not.toContain(t('pkg.many.lead'));
        expect(more(a)).toBeNull();
    });

    it('opened again after the first gift was taken, it is the second gift and "2/3"; a reload leads to the same gift', async () => {
        const chain = createDemoChain();
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        chain.steal(l.keys[0]!.address);
        for (let round = 0; round < 2; round++) {
            const a = openAt(l.frag, chain);
            await until(() => main(a).querySelector('.tap') !== null);
            expect(pillSays(a)).toBe(left(2, 3));
            // What the dots said (two of three filled), in the whole sentence a screen reader hears.
            expect(pill(a)!.querySelector('.sbar-say')!.textContent).toBe(t('pkg.many.left', { k: 2, n: 3 }));
            await reveal(a);
            expect(main(a).querySelector('.amount-block')!.textContent).toContain(amount(6_000n));
            a.stop();
            app = null;
            resetPage('en');
        }
    });

    it('every gift taken: the taken screen says so of all of them, with the red pill and nothing to press', async () => {
        const chain = createDemoChain();
        const l = shared(chain, [5_000n, 6_000n, 7_000n], { wish: 'for the team' });
        for (const k of l.keys.slice(0, 3)) chain.steal(k.address);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush();
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.many.none'));
        expect(text(a)).toContain(t('pkg.taken.next'));
        expect(pillSays(a)).toBe(t('pkg.many.none.short'));
        expect(pill(a)!.dataset.none).toBe('yes');
        expect(main(a).querySelector('.below .sbar [aria-live], .below .sbar [role="status"]')).toBeNull();
        expect(main(a).querySelector('.tap, .actions')).toBeNull();
        expect(closed(a)).toBeNull();
        expect(more(a)).toBeNull();
        // The words came in the link: they can still be read. And the warning an emptied gift always carries.
        expect(text(a)).toContain('for the team');
        expect(text(a)).toContain(t('pkg.empty.scam'));
    });

    it('never funded: the "not funded yet" screen of a link to one gift, which looks again quietly and shows the gifts when they arrive', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const chain = createDemoChain();
            const l = shared(chain, []);
            const reads = vi.spyOn(chain, 'read');
            const a = openAt(l.frag, chain);
            await vi.advanceTimersByTimeAsync(200);
            expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.empty'));
            expect(text(a)).toContain(t('pkg.empty.next'));
            expect(text(a)).toContain(t('pkg.empty.scam'));
            expect(text(a)).not.toContain(t('pkg.many.none'));
            expect(pillSays(a)).toBeNull();
            // Every fifteen seconds, quietly: nothing on the page changes while there is nothing to say.
            const first = reads.mock.calls.length;
            await vi.advanceTimersByTimeAsync(15_000);
            expect(reads.mock.calls.length).toBe(first + BATCH_MAX);
            expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.empty'));
            // The gifts arrive (the second and third only: a wallet left the first out). The next look shows the first of them.
            chain.fund(l.keys[1]!.address, 6_000n);
            chain.fund(l.keys[2]!.address, 7_000n);
            await vi.advanceTimersByTimeAsync(15_200);
            expect(main(a).querySelector('.tap')).not.toBeNull();
            expect(pillSays(a)).toBe(left(2, 2));
            a.stop();
            app = null;

            // Twenty times and no more; and again when the page is come back to, or the network returns.
            resetPage('en');
            const chain2 = createDemoChain();
            const l2 = shared(chain2, []);
            const reads2 = vi.spyOn(chain2, 'read');
            const b = openAt(l2.frag, chain2);
            await vi.advanceTimersByTimeAsync(200);
            const start = reads2.mock.calls.length;
            await vi.advanceTimersByTimeAsync(21 * 15_000);
            expect(reads2.mock.calls.length).toBe(start + 20 * BATCH_MAX);
            await vi.advanceTimersByTimeAsync(10 * 15_000);
            expect(reads2.mock.calls.length).toBe(start + 20 * BATCH_MAX);
            chain2.fund(l2.keys[0]!.address, 5_000n);
            chain2.fund(l2.keys[1]!.address, 6_000n);
            window.dispatchEvent(new Event('online'));
            await vi.advanceTimersByTimeAsync(200);
            expect(main(b).querySelector('.tap')).not.toBeNull();
            expect(pillSays(b)).toBe(left(2, 2));
        } finally {
            vi.useRealTimers();
        }
    });

    /** The chain cannot prove that a race was lost for good (no word on the other transaction's finality). */
    const noProof = (chain: DemoChain): void => {
        (chain as { spender?: unknown }).spender = undefined;
    };

    it('a take that lost the race, when the loss cannot be proved, says so in the heading and offers a slide to the next gift, which opens with its own scene and amount; nothing is taken without a press', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        noProof(chain);
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        // Someone else's transaction wins while this one is on its way.
        chain.nextVerdict('conflict', 5);
        await take(a);
        await until(() => main(a).querySelector('.state-title') !== null && more(a) !== null);
        // The heading is the plain one: the page cannot know who took the gift, and often it was the reader.
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.lost'));
        expect(text(a)).not.toContain(t('take.lost'));
        expect(text(a)).not.toContain(t('pkg.many.none'));
        expect(pillSays(a)).toBe(left(2, 3));
        // The words for a shared link with a question are not used here.
        expect(text(a)).not.toContain(t('pkg.many.again'));
        expect(vi.mocked(takeHome)).toHaveBeenCalledTimes(1);
        // The way on is the app's own slide, under the pill, with its own words; its knob is a button with a name,
        // as on a closed gift, so a keyboard or a screen reader opens the next gift by pressing it.
        const knob = more(a)!;
        const slide = knob.closest('.slide') as HTMLElement;
        expect(slide.querySelector('.slide-hint')!.textContent).toBe(t('pkg.many.slide'));
        expect(knob.tagName).toBe('BUTTON');
        expect(knob.getAttribute('aria-label')).toBe(t('pkg.many.next'));
        expect(pill(a)!.compareDocumentPosition(slide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect([...main(a).querySelectorAll('button')].map(b => b.textContent)).not.toContain('See what is left');
        // A drag let go early opens nothing.
        const reads = vi.spyOn(chain, 'read');
        const at = (kind: string, x: number): Event => Object.assign(new Event(kind, { bubbles: true }), { clientX: x, button: 0, pointerId: 1 });
        Object.defineProperty(slide, 'clientWidth', { configurable: true, value: 300 });
        knob.dispatchEvent(at('pointerdown', 10));
        knob.dispatchEvent(at('pointermove', 60));
        knob.dispatchEvent(at('pointerup', 60));
        knob.dispatchEvent(new Event('click', { bubbles: true }));
        await flush();
        expect(reads).not.toHaveBeenCalled();
        expect(main(a).querySelector('.state-title')).not.toBeNull();
        // Slid to the end: the page looks again, and the next gift still there takes the screen and opens with the
        // wrapper's own opening scene (it is not put there already open), showing its own amount.
        expect(stage.opens).toBe(1);
        knob.dispatchEvent(at('pointerdown', 10));
        knob.dispatchEvent(at('pointermove', 290));
        knob.dispatchEvent(at('pointerup', 290));
        await until(() => main(a).querySelector('.amount-block') !== null);
        await flush();
        expect(reads.mock.calls.length).toBeGreaterThanOrEqual(BATCH_MAX);
        expect(stage.opens).toBe(2);
        // The figure itself: the block also spells the address, which may hold any digits.
        expect(main(a).querySelector('.amount-block .amount-line')!.textContent).toContain(amount(6_000n));
        expect(main(a).querySelector('.amount-block .amount-line')!.textContent).not.toContain(amount(5_000n));
        expect(closed(a)).toBeNull();
        expect(more(a)).toBeNull();
        expect(main(a).querySelector('.state-title')).toBeNull();
        // Nothing was taken for the person: the gift is still there, no panel is open, and the way home is their press.
        expect(main(a).querySelector('.panel-take')).toBeNull();
        expect(vi.mocked(takeHome)).toHaveBeenCalledTimes(1);
        expect((await chain.read(l.keys[1]!.address)).kind).toBe('funded');
        expect(buttonByText(main(a), t('pkg.take')).disabled).toBe(false);
        // Their own press takes this one home.
        await take(a);
        await until(() => text(a).includes(t('take.done.title')));
        expect((await chain.read(l.keys[1]!.address)).kind).toBe('taken');
        expect((await chain.read(l.keys[2]!.address)).kind).toBe('funded');
    });

    it('a lost race with no gift left: the heading says who was first, the red pill, no slide', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n]);
        chain.steal(l.keys[1]!.address);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(pillSays(a)).toBe(left(1, 2));
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        await take(a);
        await until(() => main(a).querySelector('.state-title') !== null && pillSays(a) === t('pkg.many.none.short'));
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.lost'));
        expect(pill(a)!.dataset.none).toBe('yes');
        expect(more(a)).toBeNull();
    });

    it('a take whose verdict is not known is not a lost race: the screen stays on that gift and offers no other', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        // The transaction went out and no verdict came back. The address reads as emptied (by that very transaction,
        // for all the page knows).
        vi.mocked(takeHome).mockResolvedValueOnce({ kind: 'pending', txid: 'ab'.repeat(32), sentSats: 4_800n, leftCoins: 0 } as TakeResult);
        await take(a);
        chain.steal(l.keys[0]!.address);
        await until(() => text(a).includes(t('take.pending')));
        window.dispatchEvent(new Event('online'));
        await flush(12);
        expect(more(a)).toBeNull();
        expect(main(a).querySelector('.state-title')).toBeNull();
        expect(text(a)).not.toContain(t('pkg.taken'));
        expect(main(a).querySelector('.amount-block')!.textContent).toContain(amount(5_000n));
    });

    /** Make the chain's reads fail where `fails` says so (`nth`: how many times that address has been asked about). */
    const failing = (chain: DemoChain, fails: (address: string, nth: number) => boolean): void => {
        const real = chain.read.bind(chain);
        const seen = new Map<string, number>();
        chain.read = async (address: string): Promise<PackageState> => {
            const nth = (seen.get(address) ?? 0) + 1;
            seen.set(address, nth);
            if (fails(address, nth)) throw new Error('no node answered');
            return real(address);
        };
    };

    it('the slide to the next gift and a look that fails: it says the network could not be reached, opens nothing, and can be slid again', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        noProof(chain);
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        await take(a);
        await until(() => main(a).querySelector('.state-title') !== null && more(a) !== null);
        // The second gift is there, but its place cannot be read now; the third can. The third is not opened in its stead.
        let down = true;
        const second = l.keys[1]!.address;
        failing(chain, address => down && address === second);
        const first = more(a)!;
        first.click();
        await until(() => text(a).includes(t('pkg.neterr')));
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.lost'));
        expect(main(a).querySelector('.amount-block')).toBeNull();
        expect(text(a)).not.toContain(t('pkg.many.none.short'));
        expect(stage.opens).toBe(1);
        // A slide is spent once slid: a fresh one stands in its place.
        expect(more(a)).not.toBeNull();
        expect(more(a)).not.toBe(first);
        down = false;
        more(a)!.click();
        await until(() => main(a).querySelector('.amount-block') !== null);
        expect(main(a).querySelector('.amount-block')!.textContent).toContain(amount(6_000n));
        expect(stage.opens).toBe(2);
        expect(vi.mocked(takeHome)).toHaveBeenCalledTimes(1);
    });

    it('the slide to the next gift is not swallowed by a look the chain asked for meanwhile: the pressed look opens the next gift', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        noProof(chain);
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        await take(a);
        await until(() => main(a).querySelector('.state-title') !== null && more(a) !== null);
        // The reads are slow now, so the chain's news lands while the pressed look is still under way.
        const read = chain.read.bind(chain);
        chain.read = async (address: string) => (await new Promise(r => setTimeout(r, 30)), read(address));
        more(a)!.click();
        await new Promise(r => setTimeout(r, 5));
        // Crumbs at one of the link's addresses: the watch fires, and its look must not take the press's place.
        chain.fund(l.keys[5]!.address, 1n);
        await until(() => main(a).querySelector('.amount-block') !== null);
        expect(main(a).querySelector('.amount-block')!.textContent).toContain(amount(6_000n));
        expect(stage.opens).toBe(2);
    });

    it('while a gift is open the link\'s other addresses are not read on the chain\'s news; with a watch that beats, the page sets no beat of its own and does not read twice on return', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const chain = createDemoChain();
            (chain as { watchBeats?: boolean }).watchBeats = true;
            const l = shared(chain, []);
            const reads = vi.spyOn(chain, 'read');
            const a = openAt(l.frag, chain);
            await vi.advanceTimersByTimeAsync(200);
            expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.empty'));
            // No fifteen-second look of the page's own: the watch's beat stands in for it.
            const first = reads.mock.calls.length;
            await vi.advanceTimersByTimeAsync(5 * 15_000);
            expect(reads.mock.calls.length).toBe(first);
            // Come back to: the watch reads (this demo watch has no beat, so nothing here), the page does not as well.
            window.dispatchEvent(new Event('online'));
            await vi.advanceTimersByTimeAsync(200);
            expect(reads.mock.calls.length).toBe(first);
            // The chain's news is read at once: the gifts arrive and are shown.
            chain.fund(l.keys[0]!.address, 5_000n);
            chain.fund(l.keys[1]!.address, 6_000n);
            await vi.advanceTimersByTimeAsync(200);
            expect(main(a).querySelector('.tap')).not.toBeNull();
            expect(pillSays(a)).toBe(left(2, 2));
            // Opened: the bar is off the page, and news at another of the link's addresses costs no read of the nine.
            (a.root.querySelector('.tap') as HTMLButtonElement).click();
            await vi.advanceTimersByTimeAsync(5_000);
            expect(pill(a)).toBeNull();
            const open = reads.mock.calls.length;
            chain.fund(l.keys[6]!.address, 1n);
            await vi.advanceTimersByTimeAsync(200);
            expect(reads.mock.calls.slice(open).filter(c => c[0] !== l.keys[0]!.address)).toEqual([]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('a change of the gift on screen (onState) reads the link again only while the bar is on the page; a gift gone is read at once, never held back by the thirty-second gap', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        try {
            const chain = createDemoChain();
            // What this proves is the gift screen's own path (`SharedPart.onState`) alone. The link's own watch is a second,
            // separate path that still reads every gift on each event while the bar is on the page (live updates, by the
            // owner's rule; its cost is the next plan's): it is left out here, so that it does not hide what this path does.
            const watch = chain.watch.bind(chain);
            chain.watch = (address, fn) => (typeof address === 'string' ? watch(address, fn) : () => {});
            const l = shared(chain, [5_000n, 6_000n]);
            chain.steal(l.keys[1]!.address);
            const a = openAt(l.frag, chain);
            await vi.advanceTimersByTimeAsync(200);
            expect(main(a).querySelector('.tap')).not.toBeNull();
            const reads = vi.spyOn(chain, 'read');
            // A place never funded is read only by a look at the whole link.
            const looks = (): number => reads.mock.calls.filter(c => c[0] === l.keys[5]!.address).length;
            chain.steal(l.keys[0]!.address);
            await vi.advanceTimersByTimeAsync(200);
            expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.many.none'));
            expect(looks()).toBe(1);
            // Back: the gift is shown open (its scene was put at its end when it was gone), so the bar is off the page,
            // and the change reads nothing of the link, then or later.
            chain.fund(l.keys[0]!.address, 4_000n);
            await vi.advanceTimersByTimeAsync(200);
            expect(main(a).querySelector('.amount-block')).not.toBeNull();
            expect(main(a).querySelector('.sbar')).toBeNull();
            await vi.advanceTimersByTimeAsync(31_000);
            expect(looks()).toBe(1);
            // Gone: read at once, for the slide to the next gift.
            chain.steal(l.keys[0]!.address);
            await vi.advanceTimersByTimeAsync(200);
            expect(looks()).toBe(2);
            // Back and gone again a moment later: gone is read at once still, never held back by the thirty seconds.
            chain.fund(l.keys[0]!.address, 4_000n);
            await vi.advanceTimersByTimeAsync(200);
            chain.steal(l.keys[0]!.address);
            await vi.advanceTimersByTimeAsync(200);
            expect(looks()).toBe(3);
        } finally {
            vi.useRealTimers();
        }
    });

    it('a place before the first gift seen cannot be read: the later gift is not opened in its stead; the page asks to try again', async () => {
        const chain = createDemoChain();
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        let down = true;
        const first = l.keys[0]!.address;
        failing(chain, address => down && address === first);
        const a = openAt(l.frag, chain);
        await until(() => text(a).includes(t('pkg.neterr')));
        expect(closed(a)).toBeNull();
        expect(main(a).querySelector('.amount-block')).toBeNull();
        expect(text(a)).not.toContain(t('pkg.empty'));
        expect(text(a)).not.toContain(t('pkg.taken'));
        expect(pillSays(a)).toBeNull();
        // Asked again once the place can be read: the first gift, as every opening of the link gives while it is there.
        down = false;
        buttonByText(main(a), t('common.retry')).click();
        await until(() => main(a).querySelector('.tap') !== null);
        expect(pillSays(a)).toBe(left(3, 3));
        await reveal(a);
        expect(main(a).querySelector('.amount-block')!.textContent).toContain(amount(5_000n));
        a.stop();

        // The first gift is known to be gone and a later place cannot be read: the second gift, which is the first still there, opens.
        resetPage('en');
        const chain2 = createDemoChain();
        const l2 = shared(chain2, [5_000n, 6_000n, 7_000n]);
        chain2.steal(l2.keys[0]!.address);
        const third = l2.keys[2]!.address;
        failing(chain2, address => address === third);
        const b = openAt(l2.frag, chain2);
        await until(() => main(b).querySelector('.tap') !== null);
        await reveal(b);
        expect(main(b).querySelector('.amount-block')!.textContent).toContain(amount(6_000n));
    });

    it('a read that fails is asked once more, and then is "not known": never "nothing there", never "all taken"', async () => {
        // Every first question fails, every second is answered: the link opens as if nothing had happened.
        let chain = createDemoChain();
        let l = shared(chain, [5_000n, 6_000n]);
        failing(chain, (_, nth) => nth === 1);
        let a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(pillSays(a)).toBe(left(2, 2));
        a.stop();

        // Nothing can be read at all: the page says the network could not be reached, not that the gifts are not funded.
        resetPage('en');
        chain = createDemoChain();
        l = shared(chain, [5_000n, 6_000n]);
        let down = true;
        failing(chain, () => down);
        a = openAt(l.frag, chain);
        await until(() => text(a).includes(t('pkg.neterr')));
        expect(text(a)).not.toContain(t('pkg.empty'));
        expect(text(a)).not.toContain(t('pkg.many.none'));
        expect(text(a)).not.toContain(t('pkg.taken'));
        expect(pillSays(a)).toBeNull();
        // Asked again by the person once the network is back, it opens.
        down = false;
        buttonByText(main(a), t('common.retry')).click();
        await until(() => main(a).querySelector('.tap') !== null);
        expect(pillSays(a)).toBe(left(2, 2));
        a.stop();

        // Two gifts are gone and the place of the third cannot be read: "all taken" is not said.
        resetPage('en');
        chain = createDemoChain();
        l = shared(chain, [5_000n, 6_000n, 7_000n]);
        chain.steal(l.keys[0]!.address);
        chain.steal(l.keys[1]!.address);
        const third = l.keys[2]!.address;
        failing(chain, address => address === third);
        a = openAt(l.frag, chain);
        await until(() => text(a).includes(t('pkg.neterr')));
        expect(text(a)).not.toContain(t('pkg.many.none'));
        expect(text(a)).not.toContain(t('pkg.taken'));
        a.stop();

        // A gift is there and another place cannot be read: the gift opens, and the count is given as "at least".
        resetPage('en');
        chain = createDemoChain();
        l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const second = l.keys[1]!.address;
        failing(chain, address => address === second);
        a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        // Some places could not be read: what is known is said as "at least", never as a count that could be wrong.
        expect(pillSays(a)).toBe(t('pkg.bar.left.least', { k: 2 }));
        expect(text(a)).toContain(t('pkg.many.lead'));
        await reveal(a);
        expect(main(a).querySelector('.amount-block')!.textContent).toContain(amount(5_000n));
    });

    it('a gift of the link is a gift like any other: kept after it is home, still on screen after a change of language, and nothing of the link is stored', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n], { wish: 'for the team' });
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        // Drawn again while still closed: the same gift, the same count, and the network is not asked about all nine again.
        const reads = vi.spyOn(chain, 'read');
        setLang('vi');
        await flush(12);
        expect(pillSays(a)).toBe(t('pkg.many.left.short', { k: 3, n: 3 }));
        expect(reads.mock.calls.filter(c => c[0] !== l.keys[0]!.address)).toHaveLength(0);
        setLang('en');
        await reveal(a);
        // The QR of "this link" is the link the person holds: the shared one.
        buttonByText(main(a), t('pkg.qr')).click();
        await flush();
        expect(main(a).querySelector('.qr-svg, svg')).not.toBeNull();
        buttonByText(main(a), t('link.qr.hide')).click();
        await flush();
        await take(a);
        await until(() => text(a).includes(t('take.done.title')));
        await flush(12);
        // Home: the record of this gift can be kept, as for a link to one gift.
        expect(text(a)).toContain(t('pkg.guide.done'));
        expect(text(a)).toContain(t('kept.title'));
        expect(JSON.parse(localStorage.getItem('gift.kept') ?? '[]')).toHaveLength(1);
        // A change of language draws the screen again: it stays on the gift that came home, and does not move on to the next.
        setLang('vi');
        await flush(12);
        expect(text(a)).toContain(t('pkg.guide.done'));
        expect(main(a).querySelector('.slide, .tap')).toBeNull();
        expect((await chain.read(l.keys[1]!.address)).kind).toBe('funded');
        // Storage: only the keys the page owns, and nothing of the link in any of them.
        const allowed = ['gift.lang', 'gift.kept', 'gift.sent', 'gift.auto', 'gift.fav', 'gift.looks', 'gift.dest', 'gift.cover', 'gift.links', 'gift.show', 'gift.gfx', 'gift.wrap', 'gift.story'];
        const stored: string[] = [];
        for (const store of [localStorage, sessionStorage])
            for (let i = 0; i < store.length; i++) {
                const k = store.key(i)!;
                expect(allowed).toContain(k);
                stored.push(k + '=' + (store.getItem(k) ?? ''));
            }
        const all = stored.join('\n');
        expect(all).not.toContain(b64url(l.secret));
        expect(all).not.toContain(l.frag.slice(1));
        expect(all).not.toContain([...l.secret].map(x => x.toString(16).padStart(2, '0')).join(''));
        for (const k of l.keys.slice(1)) expect(all).not.toContain(k.address);
    });

    it('a paid wrapper is checked for the gift that is opened, exactly as for a link to one gift', async () => {
        const maker = plainGift(new Uint8Array(16).fill(0x33));
        const offer = { sats: 50_000n, payTo: maker.address };
        const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
        const p2pkh = (pkh: Uint8Array) => `76a914${hex(pkh)}88ac`;
        const stamped = (pkh: Uint8Array) => ({
            tx: { inputs: ['76a914' + '11'.repeat(20) + '88ac'], outputs: [{ sats: 0n, script: '6a' + stampOpReturnRaw('mecha', pkh) }, { sats: 8888n, script: p2pkh(pkh) }, { sats: offer.sats, script: p2pkh(maker.pkh) }] },
        });
        setOfferForDev('mecha', offer);
        const chain = createDemoChain();
        const l = shared(chain, [], { wrapper: 'mecha' });
        // The first gift was funded without paying for the wrapper; the second with it.
        chain.fund(l.keys[0]!.address, 8888n);
        chain.fund(l.keys[1]!.address, 8888n, stamped(l.keys[1]!.pkh));
        let a = openAt(l.frag, chain);
        // Before anything is known, and for a gift that did not pay: the default wrapper.
        expect(document.documentElement.dataset.wears).toBe(DEFAULT_WRAPPER);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(document.documentElement.dataset.wears).toBe(DEFAULT_WRAPPER);
        expect(pillSays(a)).toBe(left(2, 2));
        a.stop();
        resetPage('en');
        setOfferForDev('mecha', offer);
        chain.steal(l.keys[0]!.address);
        a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null && document.documentElement.dataset.wears === 'mecha');
        expect(pillSays(a)).toBe(left(1, 2));
    });
});
