/*
 * More than a hundred typed, the guarded answer chosen from the line under the count, and the giver's piece cannot be
 * fetched: the number typed is dropped, and a later fetch that works does not bring it back. (A file of its own: the
 * piece is fetched once per file.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
// The giver's piece arrives when the test lets it, or not at all.
const piece = vi.hoisted(() => ({ fail: false, wait: null as Promise<void> | null, asked: 0 }));
vi.mock('./guardGiver', async orig => {
    piece.asked++;
    if (piece.wait !== null) await piece.wait;
    if (piece.fail) throw new Error('offline');
    return orig();
});

import { GIFTS_MAX, setGuardedLinksForTests } from '../core';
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
const go = (): HTMLButtonElement => $<HTMLButtonElement>('.people-big-go');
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

describe('more than a hundred, and the giver’s piece cannot be fetched', () => {
    it('the number typed is dropped: a hundred stays, the piece is not asked for again until Retry, and a fetch that works then does not bring the number back', async () => {
        piece.fail = true;
        await several();
        count(300);
        go().click();
        await until(() => (app!.root.textContent ?? '').includes(t('pkg.neterr')));
        expect(draft.people).toHaveLength(GIFTS_MAX);
        // Not asked for again by itself: a repaint leaves the failure said, with its Retry.
        const asked = piece.asked;
        type($<HTMLInputElement>('#f-total'), '20000');
        await flush();
        expect(piece.asked).toBe(asked);
        piece.fail = false;
        [...$('.people-guard').querySelectorAll('button')].find(b => b.textContent === t('common.retry'))!.click();
        await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
        await flush();
        expect(draft.people).toHaveLength(GIFTS_MAX);
        // Beside the guarded lead, no line still says the hundred was the most.
        expect($('#f-count-msg').textContent).not.toBe(t('people.count.clamp.max', { max: GIFTS_MAX }));
    }, 20_000);
});

