import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { setLang, t } from '../i18n';
import '../i18n/all';
import { draft, guardRepeat } from './draft';
import { saveGuardPrefs } from './guardPrefs';
import { PASSWORD_MIN } from '../core/guard/seal';
import { PER_NET_MAX } from '../core/guard/rule';
import { GIFTS_MAX } from '../core/limits';
import { RULES_MARK } from './guardPanel';
import { resetCreate } from './screens/create';
import { clearBatch } from './session';
import { boot, fakeHistory, flush, resetPage, type, type Booted, type FakeHistory } from './testkit';

/* The rules page of a guarded link: a second page inside the capsule, opened from the create step and closed by Done,
   Escape or Back; nothing the giver set is lost on the way. */

let app: Booted | null = null;
/** The history as the browser keeps it (`fakeHistory`): `states` up to the entry in front, `hist.ahead` for Forward. */
let hist: FakeHistory;
let states: unknown[] = [];
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    hist = fakeHistory();
    states = hist.states;
    // Counted: each still does what the browser does.
    vi.spyOn(history, 'pushState');
    vi.spyOn(history, 'replaceState');
    vi.spyOn(history, 'back');
    vi.spyOn(history, 'forward');
});
afterEach(() => {
    setGuardedLinksForTests(null);
    app?.stop();
    app = null;
    clearBatch();
    resetCreate();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    hist.restore();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string): T[] => [...app!.root.querySelectorAll<T>(sel)];
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const pick = (id: string, value: string): void => {
    const m = $<HTMLElement>(`#${id}`);
    if (m instanceof HTMLSelectElement) {
        m.value = value;
        m.dispatchEvent(new Event('change', { bubbles: true }));
    } else m.querySelector<HTMLButtonElement>(`[role="radio"][data-v="${value}"], [data-sec="${value}"]`)!.click();
};
async function guarded(n: number): Promise<void> {
    app = boot();
    await flush();
    await toGuard(n);
}
/** On the create step of a running app: n gifts, guarded. */
async function toGuard(n: number): Promise<void> {
    type($('#f-amount'), String(n * 1000));
    $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
    while (all('.people-row').length < n) $<HTMLButtonElement>('.people-inc').click();
    $<HTMLButtonElement>('.people-mode [data-mode="guard"]').click();
    await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
}

/** A reload, or a tab the system put away and brings back: the app starts again on the same history entries. */
async function reload(): Promise<void> {
    app!.stop();
    app = null;
    document.body.replaceChildren();
    resetCreate();
    app = boot();
    await flush();
    await toGuard(5);
    await flush();
}

const page = (): HTMLElement => $('#f-guard-rules');
const isOpen = (): boolean => !page().hidden;
const marked = (): boolean => (history.state as Record<string, unknown> | null)?.[RULES_MARK] === true;
const capsule = (): HTMLElement => $('.capsule');
const scroller = (): HTMLElement => $('.cap-scroll');
/** Open the page by its button, as a hand or a key would: the button has the focus first. */
function openByButton(): HTMLButtonElement {
    const edit = $<HTMLButtonElement>('#f-guard-rules-open');
    edit.focus();
    edit.click();
    return edit;
}
/** What the giver set on the page, as the form and the page's own fields hold it. */
const setOnPage = (): unknown => ({
    hold: draft.guard.hold,
    perNet: [draft.guard.perNet, $<HTMLInputElement>('#f-guard-pernet').value],
    end: [draft.guard.end, $<HTMLSelectElement>('#f-guard-end').value],
    board: [draft.guard.board, $<HTMLSelectElement>('#f-guard-board').value],
    pw: [draft.guard.pwOn, draft.guard.password, $<HTMLInputElement>('#f-guard-pw').value, $<HTMLInputElement>('#f-guard-pw2').value],
    seat: draft.guard.seat,
});
function fillPage(): void {
    pick('f-guard-hold', '180');
    type($('#f-guard-pernet'), '7');
    pick('f-guard-end', '1d');
    pick('f-guard-board', 'given');
    pick('f-guard-pw-on', 'yes');
    type($('#f-guard-pw'), 'open sesame');
    type($('#f-guard-pw2'), 'open sesame');
}
const SET = { hold: 180, perNet: ['7', '7'], end: ['1d', '1d'], board: ['given', 'given'], pw: [true, 'open sesame', 'open sesame', 'open sesame'], seat: 'one' };

describe('the rules page', () => {
    it('opens alone in the capsule, at its top, with its name in focus; the create step, its way back and the button to the page are out of sight', async () => {
        await guarded(5);
        expect(isOpen()).toBe(false);
        // Closed, the rows are in the panel, out of sight; the create step has the summary and the way to the page.
        expect(page().closest('.guard-panel')).not.toBeNull();
        expect($('#f-guard-rules-open').textContent).toContain(t('guard.rules.open'));
        expect($('#f-guard-rules-open').getAttribute('aria-controls')).toBe('f-guard-rules');
        scroller().scrollTop = 400;
        openByButton();
        expect(isOpen()).toBe(true);
        expect(page().parentElement).toBe($('.cap-inner'));
        expect(capsule().classList.contains('guard-rules-on')).toBe(true);
        expect(document.activeElement).toBe($('#f-guard-rules-name'));
        expect($('#f-guard-rules-name').textContent).toBe(t('guard.sum.title'));
        expect(page().getAttribute('aria-labelledby')).toBe('f-guard-rules-name');
        expect(scroller().scrollTop).toBe(0);
        // The kind is said, not chosen, here.
        expect($('.guard-rules-kind-name').textContent).toBe(`${t('guard.when.label')} · ${t('guard.when.now')}`);
        expect($('.guard-rules-kind-line').textContent).toBe(t('guard.rules.kind', { line: t('guard.when.now.says') }));
        expect(page().querySelectorAll('#f-guard-when [role="radio"]').length).toBe(0);
        // Every other child of the capsule is put out of sight by the class (the stylesheet), the head with "change the
        // wrapper" among them, and the page is the last child, so it is read first and alone.
        const css = readFileSync(join(process.cwd(), 'src/styles/guardpanel.css'), 'utf8');
        expect(css).toContain('.capsule.guard-rules-on .cap-inner > :not(.guard-rules) { display: none; }');
        expect([...$('.cap-inner').children].filter(x => x !== page()).some(x => x.contains($('.create-back')))).toBe(true);
        // Its head stays at the top while it scrolls, and what the browser brings into view stops under it.
        expect(css).toMatch(/\.guard-rules-hd \{ position: sticky; top: 0;/);
        expect(css).toContain('.capsule.guard-rules-on .cap-scroll { scroll-padding-top: 72px; }');
    }, 60_000);

    it('closes by Done at its top, Done at its foot, and Escape: the create step as it was, scrolled where it was, the focus back on the button', async () => {
        await guarded(5);
        for (const how of ['top', 'foot', 'escape'] as const) {
            scroller().scrollTop = 300;
            const edit = openByButton();
            expect(marked()).toBe(true);
            if (how === 'top') page().querySelector<HTMLButtonElement>('.guard-rules-back')!.click();
            else if (how === 'foot') page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
            else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            expect(isOpen(), how).toBe(false);
            expect(page().closest('.guard-panel'), how).not.toBeNull();
            expect(capsule().classList.contains('guard-rules-on'), how).toBe(false);
            expect(scroller().scrollTop, how).toBe(300);
            expect(document.activeElement, how).toBe(edit);
            await flush();
            // Its history entry went with it, and the create step is still the screen.
            expect(marked(), how).toBe(false);
            expect(app!.root.querySelector('.screen-create'), how).not.toBeNull();
        }
        expect(history.back).toHaveBeenCalledTimes(3);
        expect(page().querySelector('.guard-rules-back')!.textContent).toContain(t('create.pick.done'));
        // Nothing is left listening: Escape on the create step closes nothing and takes nothing out of the history.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await flush();
        expect(history.back).toHaveBeenCalledTimes(3);
    }, 60_000);

    it('Back closes the page and stays on the create step; a second Back leaves the create step as it always did', async () => {
        await guarded(5);
        const before = states.length;
        const edit = openByButton();
        expect(states.length).toBe(before + 1);
        expect(history.state).toMatchObject({ gift: 'create', [RULES_MARK]: true });
        history.back();
        await flush();
        expect(isOpen()).toBe(false);
        expect(app!.root.querySelector('.screen-create')).not.toBeNull();
        expect(document.activeElement).toBe(edit);
        // Taken out by Back: not taken out a second time.
        expect(history.back).toHaveBeenCalledTimes(1);
        expect(states.length).toBe(before);
        history.back();
        await flush();
        expect(app!.root.querySelector('.screen-create')).toBeNull();
        expect(app!.root.querySelector('.screen-home')).not.toBeNull();
    }, 60_000);

    it('closed and opened again before the browser has taken the first entry out: open, with one entry of its own, and Back closes it', async () => {
        await guarded(5);
        const before = states.length;
        openByButton();
        page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
        openByButton();
        await flush();
        expect(isOpen()).toBe(true);
        expect(marked()).toBe(true);
        expect(states.length).toBe(before + 1);
        history.back();
        await flush();
        expect(isOpen()).toBe(false);
        expect(states.length).toBe(before);
        expect(app!.root.querySelector('.screen-create')).not.toBeNull();
    }, 60_000);

    it('the way home from the mark at the top takes the page\'s entry out first, then leaves as it always did', async () => {
        await guarded(5);
        const before = states.length;
        openByButton();
        $<HTMLButtonElement>('.wordmark').click();
        $<HTMLButtonElement>('.leave .btn-primary').click();
        await flush();
        expect(app!.root.querySelector('.screen-home')).not.toBeNull();
        // Both the page's entry and the create step's are gone: Back from the shop goes nowhere it should not.
        expect(states.length).toBe(before - 1);
        expect(marked()).toBe(false);
    }, 60_000);

    it('Enter in a field of the page does not make the gift', async () => {
        await guarded(5);
        openByButton();
        const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        $('#f-guard-pernet').dispatchEvent(enter);
        expect(enter.defaultPrevented).toBe(true);
        // A button of the page is pressed by Enter as any button is.
        const onButton = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        page().querySelector('.guard-rules-done')!.dispatchEvent(onButton);
        expect(onButton.defaultPrevented).toBe(false);
    }, 60_000);
});

describe('nothing the giver set is lost', () => {
    it('when the page opens and closes', async () => {
        await guarded(5);
        pick('f-guard-when', 'at');
        const at = draft.guard.at;
        openByButton();
        fillPage();
        expect(setOnPage()).toEqual(SET);
        page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
        expect(setOnPage()).toEqual(SET);
        expect([draft.guard.when, draft.guard.at]).toEqual(['at', at]);
        openByButton();
        expect(setOnPage()).toEqual(SET);
        // The summary tells the rule as it now stands.
        const v = (k: string): string => $(`#f-guard-sum [data-fact="${k}"] .guard-sum-val`).textContent!;
        expect([v('hold'), v('pernet'), v('pw'), v('board')]).toEqual([t('guard.dur.m', { n: 3 }), '7', t('guard.pw.yes'), t('guard.board.given')]);
    }, 60_000);

    it('when the language changes while the page is open: it is open again, as it was, and Back still closes it', async () => {
        // What listens for Back: the screen drawn before the change listens no more.
        const backs = new Set<EventListenerOrEventListenerObject>();
        const add = window.addEventListener.bind(window);
        const remove = window.removeEventListener.bind(window);
        vi.spyOn(window, 'addEventListener').mockImplementation((k: string, f: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) => {
            if (k === 'popstate') backs.add(f);
            add(k, f, o);
        });
        vi.spyOn(window, 'removeEventListener').mockImplementation((k: string, f: EventListenerOrEventListenerObject, o?: boolean | EventListenerOptions) => {
            if (k === 'popstate') backs.delete(f);
            remove(k, f, o);
        });
        await guarded(5);
        openByButton();
        const listening = backs.size;
        fillPage();
        scroller().scrollTop = 250;
        setLang('de');
        await until(() => app!.root.querySelector('#f-guard-rules') !== null && isOpen());
        expect(document.documentElement.lang).toBe('de');
        expect(page().parentElement).toBe($('.cap-inner'));
        expect(capsule().classList.contains('guard-rules-on')).toBe(true);
        expect($('#f-guard-rules-name').textContent).toBe(t('guard.sum.title'));
        expect(setOnPage()).toEqual(SET);
        expect(scroller().scrollTop).toBe(250);
        expect(backs.size).toBe(listening);
        // No second entry: one Back closes it.
        expect(states.filter(s => (s as Record<string, unknown> | null)?.[RULES_MARK] === true).length).toBe(1);
        // The focus is left where the new drawing of the screen put it: the page does not take it.
        expect(document.activeElement).not.toBe($('#f-guard-rules-name'));
        history.back();
        await flush();
        expect(isOpen()).toBe(false);
        expect(app!.root.querySelector('.screen-create')).not.toBeNull();
        expect(setOnPage()).toEqual(SET);
    }, 60_000);

    it('when the language changes while the page is closed: it stays closed', async () => {
        await guarded(5);
        openByButton();
        fillPage();
        page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
        await flush();
        setLang('de');
        await until(() => app!.root.querySelector('#f-guard-rules') !== null);
        await flush();
        expect(isOpen()).toBe(false);
        expect(setOnPage()).toEqual(SET);
    }, 60_000);

    it('when Back closes it, and when the app is put away and comes back', async () => {
        await guarded(5);
        openByButton();
        fillPage();
        const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pagehide'));
        hidden.mockReturnValue('visible');
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pageshow'));
        await flush();
        expect(isOpen()).toBe(true);
        expect(setOnPage()).toEqual(SET);
        history.back();
        await flush();
        expect(isOpen()).toBe(false);
        expect(setOnPage()).toEqual(SET);
    }, 60_000);

});

describe('what will not do, on the rules page', () => {
    it('at the field: why, in red under it, and the field marked as wrong for a screen reader; only once it was left, or the page opened for it', async () => {
        saveGuardPrefs({ pwOn: true });
        await guarded(5);
        $<HTMLButtonElement>('#f-guard-sum-fix').click();
        const pw = $<HTMLInputElement>('#f-guard-pw');
        expect(document.activeElement).toBe(pw);
        expect(pw.getAttribute('aria-invalid')).toBe('true');
        expect(pw.getAttribute('aria-describedby')!.split(' ')).toContain('f-guard-pw-hint');
        const hint = $('#f-guard-pw-hint');
        expect(hint.textContent).toBe(t('guard.need.pw', { min: PASSWORD_MIN }));
        expect(hint.classList.contains('field-msg--bad')).toBe(true);
        type(pw, 'long enough');
        expect(pw.hasAttribute('aria-invalid')).toBe(false);
        const pw2 = $<HTMLInputElement>('#f-guard-pw2');
        expect(pw2.getAttribute('aria-invalid')).toBe('true');
        expect(hint.textContent).toBe(t('guard.need.pw2'));
        type(pw2, 'long enough');
        expect(pw2.hasAttribute('aria-invalid')).toBe(false);
        expect(hint.classList.contains('field-msg--bad')).toBe(false);
        // The network's number: nothing said while it is being typed in, then why, once it is left.
        const net = $<HTMLInputElement>('#f-guard-pernet');
        const msg = $('#f-guard-pernet-msg');
        expect(net.getAttribute('aria-describedby')!.split(' ')).toContain('f-guard-pernet-msg');
        net.focus();
        type(net, '');
        expect(msg.hidden).toBe(true);
        expect(net.hasAttribute('aria-invalid')).toBe(false);
        net.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        expect(msg.hidden).toBe(false);
        expect(msg.classList.contains('field-msg--bad')).toBe(true);
        // Up to the most a link of up to a hundred gifts takes, whatever the number of gifts.
        expect(msg.textContent).toBe(t('guard.need.pernet', { max: Math.min(PER_NET_MAX, GIFTS_MAX) }));
        expect(net.getAttribute('aria-invalid')).toBe('true');
        type(net, '3');
        expect(msg.hidden).toBe(true);
        expect(net.hasAttribute('aria-invalid')).toBe(false);
        // A date and time for the end that will not do: said under it already, and marked.
        pick('f-guard-end', 'pick');
        const endAt = $<HTMLInputElement>('#f-guard-end-at');
        type(endAt, '');
        expect(endAt.getAttribute('aria-invalid')).toBe('true');
        expect($('#f-guard-end-at-msg').classList.contains('field-msg--bad')).toBe(true);
    }, 60_000);

    it('the reason under Create points on to the page for a field there, and up for a field above', async () => {
        saveGuardPrefs({ pwOn: true });
        await guarded(5);
        const why = $('#f-why');
        const arrow = why.querySelector<HTMLElement>('.reason-arrow')!;
        expect(why.hidden).toBe(false);
        expect(arrow.textContent).toBe('›');
        expect(arrow.classList.contains('reason-arrow--on')).toBe(true);
        pick('f-guard-pw-on', 'no');
        pick('f-guard-when', 'at');
        type($('#f-guard-at'), '');
        expect(why.hidden).toBe(false);
        expect(arrow.textContent).toBe('↑');
        expect(arrow.classList.contains('reason-arrow--on')).toBe(false);
    }, 60_000);

    it('the summary marks each field of the page that will not do and counts them; the line opens the page at the first, and closing gives the focus back to the line', async () => {
        saveGuardPrefs({ pwOn: true });
        await guarded(5);
        // A returning giver with "password: yes": the first thing seen is the row and the line, not only a reason far below.
        const row = (k: string): HTMLElement => $(`#f-guard-sum [data-fact="${k}"]`);
        expect(row('pw').dataset.bad).toBe('yes');
        expect(row('pw').querySelector('.guard-sum-val')!.textContent).toBe(`${t('guard.pw.yes')} — ${t('guard.sum.bad.empty')}`);
        const fix = $<HTMLButtonElement>('#f-guard-sum-fix');
        expect(fix.hidden).toBe(false);
        expect(fix.textContent).toContain(t('guard.sum.fix.one'));
        expect(fix.getAttribute('aria-controls')).toBe('f-guard-rules');
        // Two: the network's number too. The first on the page is the number.
        openByButton();
        type($('#f-guard-pernet'), '');
        page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
        await flush();
        expect(fix.textContent).toContain(t('guard.sum.fix', { n: 2 }));
        expect(row('pernet').querySelector('.guard-sum-val')!.textContent).toBe(t('guard.sum.bad.empty'));
        expect(all('#f-guard-sum [data-bad="yes"]').map(r => r.dataset.fact)).toEqual(['pernet', 'pw']);
        fix.focus();
        fix.click();
        expect(isOpen()).toBe(true);
        expect(document.activeElement).toBe($('#f-guard-pernet'));
        type($('#f-guard-pernet'), '0');
        expect(row('pernet').querySelector('.guard-sum-val')!.textContent).toBe(t('guard.sum.bad'));
        type($('#f-guard-pernet'), '4');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect(isOpen()).toBe(false);
        expect(document.activeElement).toBe(fix);
        expect(fix.textContent).toContain(t('guard.sum.fix.one'));
        // Mended: no row, no line; the button to the page takes the focus that the line had.
        fix.click();
        expect(document.activeElement).toBe($('#f-guard-pw'));
        type($('#f-guard-pw'), 'open sesame');
        expect(row('pw').querySelector('.guard-sum-val')!.textContent).toBe(`${t('guard.pw.yes')} — ${t('guard.sum.bad')}`);
        type($('#f-guard-pw2'), 'open sesame');
        page().querySelector<HTMLButtonElement>('.guard-rules-back')!.click();
        expect(fix.hidden).toBe(true);
        expect(all('#f-guard-sum [data-bad="yes"]')).toEqual([]);
        expect(document.activeElement).toBe($('#f-guard-rules-open'));
        expect($<HTMLButtonElement>('button[type=submit]').disabled).toBe(false);
    }, 60_000);

    it('the reason under Create opens the page at the field it names, and the page gives the focus back to it', async () => {
        await guarded(5);
        type($('#f-guard-pernet'), '');
        const why = $<HTMLButtonElement>('#f-why');
        expect(why.textContent).toContain(t('guard.need.pernet', { max: 100 }));
        why.focus();
        why.click();
        expect(isOpen()).toBe(true);
        expect(document.activeElement).toBe($('#f-guard-pernet'));
        // A reason on the create step's own field is not a field of the page: no line, and the reason stays under the title.
        type($('#f-guard-pernet'), '3');
        page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
        // The reason is gone now: the button to the page has the focus.
        expect(why.hidden).toBe(true);
        expect(document.activeElement).toBe($('#f-guard-rules-open'));
        pick('f-guard-when', 'at');
        type($('#f-guard-at'), '');
        expect($('#f-guard-sum .guard-sum-why').textContent).not.toBe('');
        expect($<HTMLButtonElement>('#f-guard-sum-fix').hidden).toBe(true);
        why.click();
        expect(isOpen()).toBe(false);
        expect(document.activeElement).toBe($('#f-guard-at'));
    }, 60_000);

    it('a row brought into view on the page stops under its head, and moves without a glide where motion is not wanted', async () => {
        await guarded(5);
        const to = vi.spyOn(HTMLElement.prototype, 'scrollTo');
        const media = (reduce: boolean) =>
            vi.spyOn(window, 'matchMedia').mockImplementation(q => ({ matches: reduce && q.includes('reduce'), media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList);
        for (const reduce of [true, false]) {
            const m = media(reduce);
            to.mockClear();
            type($('#f-guard-pernet'), '');
            $<HTMLButtonElement>('#f-guard-sum-fix').click();
            expect(to).toHaveBeenCalledTimes(1);
            expect((to.mock.calls[0]![0] as ScrollToOptions).behavior).toBe(reduce ? 'auto' : 'smooth');
            type($('#f-guard-pernet'), '3');
            page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
            m.mockRestore();
        }
        // The page's own motion is only for those who want motion, and none with light graphics.
        const css = readFileSync(join(process.cwd(), 'src/styles/guardpanel.css'), 'utf8');
        expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.capsule\.guard-rules-on \.guard-rules \{ animation/);
        expect(css).toContain(':root[data-gfx="low"] .capsule.guard-rules-on .guard-rules { animation: none; }');
        expect(css.match(/guard-rules-in/g)!.length).toBe(2);
    }, 60_000);

    it('opened at a field, the row comes under the head with what is said under the field in the upper part of the view, above where a keyboard comes up', async () => {
        saveGuardPrefs({ pwOn: true });
        await guarded(5);
        const to = vi.spyOn(HTMLElement.prototype, 'scrollTo');
        Object.defineProperty(scroller(), 'clientHeight', { configurable: true, get: () => 600 });
        const at = (el: Element, top: number, bottom: number): void => void vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) } as DOMRect);
        // A tall row: its top under the head would leave the line under the boxes below the middle.
        at($('#f-guard-pw').closest('.guard-row')!, 900, 1500);
        at($('#f-guard-pw-hint'), 1380, 1400);
        $<HTMLButtonElement>('#f-guard-sum-fix').click();
        expect((to.mock.calls.at(-1)![0] as ScrollToOptions).top).toBe(1400 - 600 * 0.55);
        page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
        // A short one: its top just under the head.
        at($('#f-guard-pw-hint'), 1000, 1020);
        $<HTMLButtonElement>('#f-guard-sum-fix').click();
        expect((to.mock.calls.at(-1)![0] as ScrollToOptions).top).toBe(900 - 8);
    }, 60_000);

    it('a row of the create step asked into view just before the page opens: the page stays at its top', async () => {
        await guarded(5);
        // Choosing the guarded link asked the capsule to bring it into view, on a real timer (380 ms). Let that one run
        // first: the fake timers below step through real time, and it would scroll in the middle of this test whenever
        // the setup above ran faster than its delay. A real timer set later and for longer always runs after it.
        await new Promise(r => setTimeout(r, 400));
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const sum = $('#f-guard-sum');
            sum.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
            openByButton();
            // Out of sight now, as the browser lays it out under the open page (this test page lays out nothing).
            vi.spyOn(sum, 'getClientRects').mockReturnValue([] as unknown as DOMRectList);
            const to = vi.spyOn(HTMLElement.prototype, 'scrollTo');
            await vi.advanceTimersByTimeAsync(1000);
            expect(to).not.toHaveBeenCalled();
            expect(scroller().scrollTop).toBe(0);
            expect(isOpen()).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    }, 60_000);
});

describe('order for a keyboard and a screen reader', () => {
    it('the create step: kinds, summary, warning, the way to the page, the note; the page: Done and its name, the kind, the rows, the less used, the fold, Done', async () => {
        await guarded(3);
        const choices = $('.guard-choices');
        expect([...choices.children].map(x => x.id || x.className)).toEqual(['guard-kind-block', 'f-guard-sum', 'f-guard-sum-warn', 'f-guard-rules-open', 'note guard-note']);
        expect([...page().children].map(x => x.className)).toEqual(['guard-rules-hd', 'guard-rules-kind', 'guard-card', 'guard-rules-group', expect.stringContaining('guard-how'), 'btn btn-secondary guard-rules-done']);
        expect([...$('.guard-rules-group').children].map(x => x.className)).toEqual(['label guard-rules-more', 'guard-card']);
        // A group with a name of its own, for a screen reader as for the eye: a heading under the page's own.
        expect($('.guard-rules-group').getAttribute('role')).toBe('group');
        expect($('.guard-rules-group').getAttribute('aria-labelledby')).toBe('f-guard-rules-more');
        expect($('#f-guard-rules-more').tagName).toBe('H3');
        expect($('#f-guard-rules-more').textContent).toBe(t('guard.rules.more'));
        expect([...$('.guard-rules-hd').children].map(x => x.className)).toEqual(['guard-rules-back', 'guard-rules-name']);
        // The marks are drawn, not read.
        for (const x of all('#f-guard-rules .guard-chev, #f-guard-rules-open .guard-chev, #f-guard-sum-fix .guard-chev, .guard-sum-fix-mark')) expect(x.getAttribute('aria-hidden')).toBe('true');
        // In each language: the new words are there, and the count has its place.
        for (const lang of ['vi', 'en', 'de', 'fr', 'es', 'pt', 'id', 'ru', 'ja', 'ko', 'th', 'zh-Hans', 'zh-Hant'] as const) {
            setLang(lang);
            for (const k of ['guard.rules.open', 'guard.rules.more', 'guard.sum.fix.one', 'guard.sum.bad.empty', 'guard.sum.bad'] as const) expect(t(k), `${lang} ${k}`).not.toBe('');
            expect(t('guard.sum.fix', { n: 2 }), lang).toContain('2');
            expect(t('guard.rules.kind', { line: 'X' }), lang).toContain('X');
        }
        setLang('en');
    }, 60_000);
});

describe('one Back is one step, whatever came before', () => {
    it('after a reload with the page open, or a tab put away and brought back: the entry is the create step\'s again, its other keys and the address kept; one Back closes the page opened next', async () => {
        await guarded(5);
        history.replaceState({ ...(history.state as object), kept: 'yes' }, '');
        const before = states.length;
        openByButton();
        const address = location.href;
        await reload();
        expect(isOpen()).toBe(false);
        expect(marked()).toBe(false);
        expect(history.state).not.toHaveProperty(RULES_MARK);
        expect(history.state).toMatchObject({ gift: 'create', kept: 'yes' });
        expect(location.href).toBe(address);
        // The page's entry is still there, as the create step's own: no entry was added or taken out.
        expect(states.length).toBe(before + 1);
        openByButton();
        expect(states.length).toBe(before + 2);
        history.back();
        await flush();
        expect(isOpen()).toBe(false);
        expect(app!.root.querySelector('.screen-create')).not.toBeNull();
    }, 60_000);

    it('Back, then Forward: the page is open again on its own entry, nothing added; one Back closes it', async () => {
        await guarded(5);
        const before = states.length;
        openByButton();
        history.back();
        await flush();
        expect(isOpen()).toBe(false);
        const pushes = vi.mocked(history.pushState).mock.calls.length;
        history.forward();
        await flush();
        expect(isOpen()).toBe(true);
        expect(marked()).toBe(true);
        expect(states.length).toBe(before + 1);
        expect(vi.mocked(history.pushState).mock.calls.length).toBe(pushes);
        expect(document.activeElement).toBe($('#f-guard-rules-name'));
        history.back();
        await flush();
        expect(isOpen()).toBe(false);
        expect(app!.root.querySelector('.screen-create')).not.toBeNull();
        expect(states.length).toBe(before);
    }, 60_000);

    it('Forward onto the page\'s entry after the link was made plain: the step is taken back at once', async () => {
        await guarded(5);
        const before = states.length;
        openByButton();
        history.back();
        await flush();
        $<HTMLButtonElement>('.people-mode [data-mode="each"]').click();
        await flush();
        history.forward();
        await flush();
        expect(capsule().classList.contains('guard-rules-on')).toBe(false);
        expect(marked()).toBe(false);
        expect(states.length).toBe(before);
        expect(app!.root.querySelector('.screen-create')).not.toBeNull();
    }, 60_000);

    it('a Back the browser never reports holds nothing up: the page opens on the entry still there, and one Back closes it', async () => {
        await guarded(5);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const before = states.length;
            openByButton();
            vi.mocked(history.back).mockImplementationOnce(() => {});
            page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
            expect(isOpen()).toBe(false);
            expect(marked()).toBe(true);
            await vi.advanceTimersByTimeAsync(1000);
            openByButton();
            expect(states.length).toBe(before + 1);
            history.back();
            await vi.advanceTimersByTimeAsync(0);
            expect(isOpen()).toBe(false);
            expect(states.length).toBe(before);
            // Closed and opened again at once, the browser slow to say so: the new page still gets its own entry.
            openByButton();
            vi.mocked(history.back).mockImplementationOnce(() => {});
            page().querySelector<HTMLButtonElement>('.guard-rules-done')!.click();
            await vi.advanceTimersByTimeAsync(1000);
            history.back();
            await vi.advanceTimersByTimeAsync(0);
            openByButton();
            expect(marked()).toBe(true);
            expect(states.length).toBe(before + 1);
        } finally {
            vi.useRealTimers();
        }
    }, 60_000);
});

describe('Escape', () => {
    it('closes only what is in front: the question before leaving, then the page', async () => {
        await guarded(5);
        openByButton();
        $<HTMLButtonElement>('.wordmark').click();
        const ask = $('.leave');
        expect(ask.hidden).toBe(false);
        const esc = (): void => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        esc();
        expect(ask.hidden).toBe(true);
        expect(isOpen()).toBe(true);
        page().querySelector<HTMLInputElement>('#f-guard-pernet')!.focus();
        esc();
        expect(isOpen()).toBe(false);
    }, 60_000);
});

describe('the password\'s repeat', () => {
    it('comes back after a change of language, and not once "no" was chosen in between', async () => {
        await guarded(5);
        openByButton();
        pick('f-guard-pw-on', 'yes');
        type($('#f-guard-pw'), 'first secret');
        type($('#f-guard-pw2'), 'first secret');
        pick('f-guard-pw-on', 'no');
        pick('f-guard-pw-on', 'yes');
        type($('#f-guard-pw'), 'second secret');
        setLang('de');
        await until(() => app!.root.querySelector('#f-guard-rules') !== null && isOpen());
        expect($<HTMLInputElement>('#f-guard-pw').value).toBe('second secret');
        expect($<HTMLInputElement>('#f-guard-pw2').value).toBe('');
        // Typed again, and the password changed after it: the box keeps what was typed in it.
        type($('#f-guard-pw2'), 'second secret');
        setLang('en');
        await until(() => app!.root.querySelector('#f-guard-rules') !== null && isOpen() && document.documentElement.lang === 'en');
        expect($<HTMLInputElement>('#f-guard-pw2').value).toBe('second secret');
        // The password emptied: the repeat does not come back with the next drawing.
        type($('#f-guard-pw'), '');
        setLang('de');
        await until(() => app!.root.querySelector('#f-guard-rules') !== null && isOpen() && document.documentElement.lang === 'de');
        expect($<HTMLInputElement>('#f-guard-pw2').value).toBe('');
    }, 60_000);

    it('is in no storage, no address and no history entry, and is forgotten once a new gift starts', async () => {
        await guarded(5);
        openByButton();
        pick('f-guard-pw-on', 'yes');
        type($('#f-guard-pw'), 'repeat-me-123');
        type($('#f-guard-pw2'), 'repeat-me-123');
        setLang('de');
        await until(() => app!.root.querySelector('#f-guard-rules') !== null && isOpen());
        const stored = [localStorage, sessionStorage].flatMap(st => Array.from({ length: st.length }, (_, i) => `${st.key(i)}=${st.getItem(st.key(i)!)}`)).join('\n');
        expect(stored).not.toContain('repeat-me-123');
        expect(location.href).not.toContain('repeat-me');
        expect(JSON.stringify(states)).not.toContain('repeat-me');
        expect(guardRepeat.text).toBe('repeat-me-123');
        resetCreate();
        expect(guardRepeat).toEqual({ text: '' });
    }, 60_000);
});

