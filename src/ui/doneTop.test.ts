/**
 * "Done" is read from its top: the place the capsule was scrolled to on the take panel (down at its button) is not
 * carried over to the screen that replaces it.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import '../i18n/all';
import { createDemoChain, encodeLink, newSecret } from '../core';
import type { PackageLink } from '../core';
import { plainGift } from '../core/testkit';
import { t } from '../i18n';
import { destroyCapsules } from './capsule';
import { resetStoryEntry } from './storyEntry';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => resetPage('en'));
afterEach(() => {
    app?.stop();
    app = null;
    destroyCapsules();
    resetStoryEntry();
});

const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}

it('the gift taken home with the capsule scrolled down to the button: "done" shows from its top', async () => {
    const chain = createDemoChain({ delayMs: 1 });
    const secret = newSecret();
    chain.fund(plainGift(secret).address, 8_000n);
    const link: PackageLink = { version: 1, secret, wrapper: 'wafer' };
    const url = encodeLink(link, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    app = boot(chain, { stay: true });
    await until(() => main().querySelector('.tap') !== null);
    await flush();
    (main().querySelector('.tap') as HTMLButtonElement).click();
    await flush();
    [...main().querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
    await until(() => [...main().querySelectorAll('button')].some(b => b.textContent === t('pkg.take')));
    buttonByText(main(), t('pkg.take')).click();
    await flush();
    type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
    const scroller = main().querySelector<HTMLElement>('.cap-scroll')!;
    scroller.scrollTop = 320;
    expect(scroller.scrollTop).toBe(320);
    buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
    await until(() => main().querySelector('.done') !== null);
    expect(main().querySelector('.cap-scroll')).toBe(scroller);
    expect(scroller.scrollTop).toBe(0);
});
