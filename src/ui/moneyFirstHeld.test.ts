/*
 * The number typed above a hundred, held while the guarded link's piece is on its way (G step 3, L1): it is asked for
 * when the piece comes only if nothing else changed meanwhile, never while the giver types elsewhere, and when rows
 * with something typed in them would go, the question stands in view with the focus on it, and gives it back to the
 * guarded answer, never to a text field.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
// The giver's piece arrives when the test lets it. Asked for anew in every test (`doMock`), the same module each time.
const piece = vi.hoisted(() => {
    const p = {
        wait: null as Promise<void> | null,
        real: null as unknown,
        load: async (orig: () => Promise<unknown>): Promise<unknown> => {
            if (p.wait !== null) await p.wait;
            return (p.real ??= await orig());
        },
    };
    return p;
});
vi.mock('./guardGiver', orig => piece.load(orig) as Promise<typeof import('./guardGiver')>);

import { GIFTS_MAX, setGuardedLinksForTests } from '../core';
import { setBigGuardedForTests } from '../core/gate';
import { t } from '../i18n';
import { draft } from './draft';
import { boot, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
/** Lets the piece arrive. */
let release = (): void => {};
/** What each `cap:show` was sent from, in order. */
let shown: Element[] = [];
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    setBigGuardedForTests(true);
    vi.doMock('./guardGiver', orig => piece.load(orig) as Promise<typeof import('./guardGiver')>);
    piece.wait = new Promise<void>(r => (release = r));
    shown = [];
});
afterEach(() => {
    release();
    setGuardedLinksForTests(null);
    setBigGuardedForTests(null);
    app?.stop();
    app = null;
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const opt = (id: string): HTMLButtonElement => $<HTMLButtonElement>(`.opt-btn[data-opt="${id}"]`);
const cancel = (id: string): void => $<HTMLButtonElement>(`.opt-panel[data-opt="${id}"] .opt-cancel`).click();
const mode = (which: 'each' | 'one' | 'guard'): HTMLButtonElement => $<HTMLButtonElement>(`.people-mode [data-mode="${which}"]`);
const go = (): HTMLButtonElement => $<HTMLButtonElement>('.people-big-go');
const clampLine = (): string => t('people.count.clamp.max', { max: GIFTS_MAX });
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
function count(n: number): void {
    type($<HTMLInputElement>('#f-count'), String(n));
    $('#f-count').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}
async function several(): Promise<void> {
    app = boot();
    await flush();
    app.root.addEventListener('cap:show', e => shown.push(e.target as Element));
    type($<HTMLInputElement>('#f-amount'), '30000');
    opt('people').click();
    await flush();
}
/** 300 typed, the line under the count pressed, the piece still on its way. */
async function pressed(): Promise<void> {
    await several();
    count(300);
    expect(go().hidden).toBe(false);
    press();
    expect(draft.guarded).toBe(true);
}
/** A press on the line under the count, which has the focus then (as a click gives it). */
function press(): void {
    go().focus();
    go().click();
}
/** Let the piece come, and wait until the guarded panel stands. */
async function arrive(): Promise<void> {
    release();
    await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
    await flush();
}

describe('the number held for a guarded link is let go when something else changed', () => {
    it('another count typed while the piece is on its way', async () => {
        await pressed();
        count(20);
        expect(draft.people).toHaveLength(20);
        await arrive();
        expect(draft.people).toHaveLength(20);
    }, 30_000);

    it('another answer chosen, then the guarded one again by hand', async () => {
        await pressed();
        mode('one').click();
        mode('guard').click();
        await arrive();
        expect(draft.people).toHaveLength(GIFTS_MAX);
    }, 30_000);

    it('a row taken off with its ×', async () => {
        await pressed();
        $<HTMLButtonElement>('.people-row .people-remove').click();
        expect(draft.people).toHaveLength(GIFTS_MAX - 1);
        await arrive();
        expect(draft.people).toHaveLength(GIFTS_MAX - 1);
    }, 30_000);

    it('the table cancelled and opened again: two gifts, no stale offer, and none after the piece comes', async () => {
        await pressed();
        cancel('people');
        opt('people').click();
        expect(draft.people).toHaveLength(2);
        expect($('#f-count-msg').textContent).toBe('');
        expect(go().hidden).toBe(true);
        mode('guard').click();
        await arrive();
        expect(draft.people).toHaveLength(2);
    }, 30_000);

    it('a token added: a guarded link with a token still holds a hundred, and nothing is said again', async () => {
        await pressed();
        opt('token').click();
        await arrive();
        expect(draft.people).toHaveLength(GIFTS_MAX);
        expect($('#f-count-msg').textContent).not.toBe(clampLine());
    }, 30_000);

    it('the giver is typing elsewhere when it comes: the focus stays there and the number is let go', async () => {
        await pressed();
        const note = $<HTMLTextAreaElement>('#f-wish');
        note.focus();
        await arrive();
        expect(document.activeElement).toBe(note);
        expect(draft.people).toHaveLength(GIFTS_MAX);
        expect($('.people-ask').hidden).toBe(true);
    }, 30_000);
});

describe('rows with something typed in them, and the number held', () => {
    it('the piece comes late: the question opens in view with the focus on keeping the rows; going on gives the focus to the guarded answer', async () => {
        await several();
        type($<HTMLInputElement>('.people-row .people-name'), 'Ann');
        count(300);
        press();
        expect(document.activeElement).toBe(mode('guard'));
        await arrive();
        await until(() => !$('.people-ask').hidden);
        expect(document.activeElement).toBe($('.people-keep'));
        expect(shown.at(-1)).toBe($('.people-countbar'));
        $<HTMLButtonElement>('.people-drop').click();
        expect(draft.people).toHaveLength(300);
        expect(document.activeElement).toBe(mode('guard'));
    }, 30_000);

    it('the piece is already here: the question stands where the press was, nothing scrolls to the answers; keeping the rows gives the focus to the guarded answer', async () => {
        release();
        await several();
        // Fetched once (the guarded answer chosen and left), so the press finds it here.
        mode('guard').click();
        await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
        mode('one').click();
        type($<HTMLInputElement>('.people-row .people-name'), 'Ann');
        count(300);
        expect(go().hidden).toBe(false);
        shown = [];
        press();
        expect(draft.guarded).toBe(true);
        expect($('.people-ask').hidden).toBe(false);
        expect(document.activeElement).toBe($('.people-keep'));
        expect(shown).not.toContain($('.people-mode-label'));
        expect(shown.at(-1)).toBe($('.people-countbar'));
        $<HTMLButtonElement>('.people-keep').click();
        expect(draft.people).toHaveLength(GIFTS_MAX);
        expect(document.activeElement).toBe(mode('guard'));
        expect(document.activeElement).not.toBe($('#f-count'));
    }, 30_000);
});
