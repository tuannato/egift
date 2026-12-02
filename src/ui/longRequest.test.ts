/*
 * A request too long for the Cashtab app's road (pay.e.cash is a web server when the app is not installed): the main
 * request and a top-up follow the same rule (`roadsOf`), and on a phone the split is the main road. Real requests of
 * 45 gifts stay far under the limit, so here every request is made longer than it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flags = vi.hoisted(() => ({ long: false }));
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    const pad = (l: import('../core').FundLinks): import('../core').FundLinks => (flags.long ? { ...l, app: l.app + '&pad=' + '0'.repeat(6000), appBack: l.appBack + '&pad=' + '0'.repeat(6000) } : l);
    return { ...real, batchFundLinks: (p: Parameters<typeof real.batchFundLinks>[0]) => pad(real.batchFundLinks(p)), fundLinks: (...a: Parameters<typeof real.fundLinks>) => pad(real.fundLinks(...a)) };
});

import { createDemoChain } from '../core';
import { t } from '../i18n';
import { getBatch } from './session';
import { boot, buttonByText, flush, resetPage, stubClipboard, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    flags.long = true;
});
afterEach(() => {
    app?.stop();
    app = null;
    flags.long = false;
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const visible = (b: HTMLElement): boolean => b.closest('[hidden]') === null;
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
async function made(n: number): Promise<void> {
    stubClipboard();
    app = boot(createDemoChain());
    await flush();
    $<HTMLButtonElement>('.people-toggle').click();
    while (app.root.querySelectorAll('.people-row').length < n) $<HTMLButtonElement>('.people-inc').click();
    for (const i of app.root.querySelectorAll<HTMLInputElement>('.people-amount')) {
        i.value = '10';
        i.dispatchEvent(new Event('input', { bubbles: true }));
    }
    $<HTMLButtonElement>('.people-mode [data-mode="each"]').click();
    $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const hold = buttonByText(app.root, t('create.confirm.hold'));
    hold.click();
    hold.click();
    await until(() => getBatch() !== null);
    await flush();
    buttonByText(app.root, t('batch.save.copy')).click();
    await flush();
}
/** The funding step's own buttons: the token step has an app button of its own. */
const fundStep = (): HTMLElement => $('.batch-webonly').closest('.step') as HTMLElement;
const hasApp = (root: ParentNode): boolean => [...root.querySelectorAll('button')].some(b => b.textContent === t('created.fund.app'));

describe('a request too long for the Cashtab app', () => {
    it('on a phone: no app button, said why, and the split is the main road; a top-up follows the same rule', async () => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148');
        await made(12);
        expect(visible($('.batch-webonly'))).toBe(true);
        expect(hasApp(fundStep())).toBe(false);
        expect(buttonByText(app!.root, t('created.fund.web')).disabled).toBe(false);
        const split = buttonByText(app!.root, t('batch.split'));
        expect(split.classList.contains('btn-primary')).toBe(true);
        // A gift left out: its top-up has no app button either, and says why.
        const b = getBatch()!;
        for (const g of b.gifts.filter((_, i) => i !== 3)) app!.chain.fund(g.place.address, g.sats);
        await until(() => !$('.batch-topup').hidden, 8000);
        expect(hasApp($('.batch-topup'))).toBe(false);
        expect($('.batch-topup').textContent).toContain(t('batch.fund.webonly'));
    });

    it('not on a phone: the app button is gone just the same, and the split stays a quiet way out', async () => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)');
        await made(12);
        expect(hasApp(fundStep())).toBe(false);
        expect(buttonByText(app!.root, t('batch.split')).classList.contains('btn-secondary')).toBe(true);
    });

    it('short enough: the app button is there and nothing is said', async () => {
        flags.long = false;
        await made(12);
        expect($('.batch-webonly')).toBeNull();
        expect(hasApp(app!.root.querySelector('.batch-noqr')!.closest('.step')!)).toBe(true);
    });
});
