/*
 * "Several people", money first: opened, the table stands at the top of the create step in place of the one amount,
 * and reads total → count → rows → what it costs → how it is sent → the guarded link's own choices. One gift is drawn
 * as before. More than a hundred typed while the link is not a guarded one: the count is held at a hundred and a line
 * under it goes to the guarded answer, which takes the number typed once its piece has come.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
// The giver's piece arrives when the test lets it, or not at all.
const piece = vi.hoisted(() => ({ fail: false, wait: null as Promise<void> | null }));
vi.mock('./guardGiver', async orig => {
    if (piece.wait !== null) await piece.wait;
    if (piece.fail) throw new Error('offline');
    return orig();
});

import { GIFTS_MAX, REQUEST_MAX, setGuardedLinksForTests } from '../core';
import { setBigGuardedForTests } from '../core/gate';
import { t } from '../i18n';
import { draft } from './draft';
import { boot, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    setBigGuardedForTests(true);
    piece.fail = false;
    piece.wait = null;
});
afterEach(() => {
    setGuardedLinksForTests(null);
    setBigGuardedForTests(null);
    app?.stop();
    app = null;
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const opt = (id: string): HTMLButtonElement => $<HTMLButtonElement>(`.opt-btn[data-opt="${id}"]`);
const mode = (which: 'each' | 'one' | 'guard'): HTMLButtonElement => $<HTMLButtonElement>(`.people-mode [data-mode="${which}"]`);
const go = (): HTMLButtonElement => $<HTMLButtonElement>('.people-big-go');
const before = (a: Element, b: Element): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
async function until(fn: () => boolean, ms = 30_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
/** Type a number into the count box and take it, as Enter does. */
function count(n: number): void {
    type($<HTMLInputElement>('#f-count'), String(n));
    $('#f-count').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}
async function start(): Promise<void> {
    app = boot();
    await flush();
    type($<HTMLInputElement>('#f-amount'), '30000');
}
async function several(): Promise<void> {
    await start();
    opt('people').click();
    await flush();
}

describe('several people, money first', () => {
    it('reads total, count, rows, what it costs, how it is sent, then the guarded link’s choices, at the top of the step', async () => {
        await several();
        const panel = $('.opt-panel[data-opt="people"]');
        expect(before(panel, $('.picks-wrap'))).toBe(true);
        expect(before(panel, $('#f-wish'))).toBe(true);
        expect($('#f-amount').closest<HTMLElement>('.field')!.hidden).toBe(true);
        mode('guard').click();
        await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
        await flush();
        const body = [...$('.people-body').children];
        const at = (sel: string): number => body.indexOf($(sel));
        const order = ['.people-total-block', '.people-countbar', '.people-rows', '.people-fee', '.people-mode-label', '.people-mode', '.people-guard'].map(at);
        expect(order.every(i => i >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        // The money lines sit in their slot, under the rows; the guarded panel right under the question's lines.
        expect($('.people-fee').contains($('.fee-note'))).toBe(true);
        expect($('.people-fee').contains($('#f-fee'))).toBe(true);
        expect($('.people-guard').hidden).toBe(false);
        expect($('.people-guard').contains($('#f-guard-pernet'))).toBe(true);
        expect($('.people-mode-label').textContent).toBe(t('people.mode'));
    }, 60_000);

    it('one gift is drawn as before: wrapper, amount with what it costs, note, options; the table is out of sight', async () => {
        await start();
        const panel = $('.opt-panel[data-opt="people"]');
        expect(panel.hidden).toBe(true);
        const amountBeat = $('#f-amount').closest('.field')!.parentElement!;
        expect(before($('.picks-wrap'), $('#f-amount'))).toBe(true);
        expect(before($('#f-amount'), $('#f-wish'))).toBe(true);
        expect(before($('#f-wish'), $('.opts'))).toBe(true);
        expect($('.fee-note').parentElement).toBe(amountBeat);
        expect($('#f-fee').closest('label')!.parentElement).toBe(amountBeat);
        expect($('.fee-note').hidden).toBe(false);
        // Opened and cancelled: the money lines go back under the one amount.
        opt('people').click();
        expect($('.people-fee').contains($('.fee-note'))).toBe(true);
        $<HTMLButtonElement>('.opt-panel[data-opt="people"] .opt-cancel').click();
        expect($('.fee-note').parentElement).toBe(amountBeat);
        expect($('#f-amount').closest<HTMLElement>('.field')!.hidden).toBe(false);
    });
});

describe('more than a hundred typed, the link not a guarded one', () => {
    it('keeps a hundred, says so, and offers the guarded answer under it; the line goes when the count moves again', async () => {
        await several();
        expect(go().hidden).toBe(true);
        count(300);
        expect(draft.people).toHaveLength(GIFTS_MAX);
        expect($('#f-count-msg').textContent).toBe(t('people.count.clamp.max', { max: GIFTS_MAX }));
        expect(go().hidden).toBe(false);
        expect(go().textContent).toContain(t('people.big.pick', { max: GIFTS_MAX }));
        // Under the count's own message, inside the count's block.
        expect(go().parentElement).toBe($('.people-countbar'));
        expect(before($('#f-count-msg'), go())).toBe(true);
        // The lead that says the same most is not said twice.
        expect($('.people-lead').hidden).toBe(true);
        $<HTMLButtonElement>('.people-dec').click();
        expect(go().hidden).toBe(true);
        expect($('.people-lead').hidden).toBe(false);
        // The same with one link for all.
        mode('one').click();
        count(300);
        expect(go().hidden).toBe(false);
        // Within the limit: nothing to offer.
        count(50);
        expect(go().hidden).toBe(true);
    });

    it('cancelled and opened again: two gifts, no line about the hundred and no offer', async () => {
        await several();
        count(300);
        expect(go().hidden).toBe(false);
        $<HTMLButtonElement>('.opt-panel[data-opt="people"] .opt-cancel').click();
        opt('people').click();
        expect(draft.people).toHaveLength(2);
        expect($('#f-count-msg').textContent).toBe('');
        expect(go().hidden).toBe(true);
    });

    it('is not offered without big links, without guarded links, with a riddle, a token or a set time', async () => {
        setBigGuardedForTests(false);
        await several();
        count(300);
        expect(go().hidden).toBe(true);
        app!.stop();

        setBigGuardedForTests(true);
        setGuardedLinksForTests(false);
        resetPage('en');
        await several();
        count(300);
        expect(go().hidden).toBe(true);
        app!.stop();

        setGuardedLinksForTests(true);
        resetPage('en');
        await start();
        opt('riddle').click();
        opt('people').click();
        count(300);
        expect(draft.people).toHaveLength(REQUEST_MAX);
        expect(go().hidden).toBe(true);
        app!.stop();

        resetPage('en');
        await several();
        opt('token').click();
        count(300);
        expect($('#f-count-msg').textContent).toBe(t('people.count.clamp.max', { max: GIFTS_MAX }));
        expect(go().hidden).toBe(true);
        app!.stop();

        resetPage('en');
        await several();
        opt('timed').click();
        count(300);
        expect($('#f-count-msg').textContent).toBe(t('people.count.clamp.max', { max: GIFTS_MAX }));
        expect(go().hidden).toBe(true);
    }, 60_000);

    it('pressed: the guarded answer is chosen, the focus is on it (not on a text field), and the number typed is taken once its piece has come', async () => {
        let let_ = (): void => {};
        piece.wait = new Promise<void>(r => (let_ = r));
        await several();
        count(300);
        go().click();
        expect(draft.guarded).toBe(true);
        expect(mode('guard').getAttribute('aria-checked')).toBe('true');
        expect(document.activeElement).toBe(mode('guard'));
        expect(go().hidden).toBe(true);
        // Not yet: still a hundred while the piece is on its way.
        expect(draft.people).toHaveLength(GIFTS_MAX);
        let_();
        await until(() => draft.people.length === 300);
        expect($<HTMLInputElement>('#f-count').value).toBe('300');
        expect($('.big-box').hidden).toBe(false);
    }, 60_000);
});

describe('the way back to the guarded answer, and the limit said once', () => {
    it('from the line under the count: the question’s name is brought into view, the focus on the guarded answer', async () => {
        await several();
        const shown: Element[] = [];
        app!.root.addEventListener('cap:show', e => shown.push(e.target as Element));
        count(300);
        go().click();
        expect(shown.at(-1)).toBe($('.people-mode-label'));
        expect(document.activeElement).toBe(mode('guard'));
        // The line about the hundred is no longer the word while the guarded link's piece comes.
        expect($('#f-count-msg').textContent).not.toBe(t('people.count.clamp.max', { max: GIFTS_MAX }));
    });

    it('from the read-back’s “use a guarded link”: the same, back on the form', async () => {
        await several();
        mode('one').click();
        $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        const shown: Element[] = [];
        app!.root.addEventListener('cap:show', e => shown.push(e.target as Element));
        $<HTMLButtonElement>('.confirm-guard').click();
        expect(draft.guarded).toBe(true);
        expect(shown.at(-1)).toBe($('.people-mode-label'));
        expect(document.activeElement).toBe(mode('guard'));
    });

    it('the lead under the count is not said beside a line that already says the most', async () => {
        await several();
        const lead = (): HTMLElement => $('.people-lead');
        expect(lead().hidden).toBe(false);
        // At the most.
        count(GIFTS_MAX);
        expect($('#f-count-msg').textContent).toBe(t('people.count.max', { max: GIFTS_MAX }));
        expect(lead().hidden).toBe(true);
        $<HTMLButtonElement>('.people-dec').click();
        expect(lead().hidden).toBe(false);
        // A token, then 300: held at the most, said once.
        opt('token').click();
        count(300);
        expect($('#f-count-msg').textContent).toBe(t('people.count.clamp.max', { max: GIFTS_MAX }));
        expect(lead().hidden).toBe(true);
        app!.stop();
        // A riddle at nine.
        resetPage('en');
        await start();
        opt('riddle').click();
        opt('people').click();
        count(REQUEST_MAX);
        expect($('.people-cap-note').hidden).toBe(false);
        expect(lead().hidden).toBe(true);
    });
});

