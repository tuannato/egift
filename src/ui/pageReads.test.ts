/**
 * The receivers' board and the reads of a shared link's page (`sharedPage`): the board draws again only when a read
 * brings something new, a board that fails never stalls the page's look, and its "Read again" reads only the gifts
 * not read, never every gift.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const spy = vi.hoisted(() => ({ src: null as import('./boardEntry').BoardSource | null, answered: 0, boom: false }));

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
vi.mock('./boardEntry', async orig => {
    const real = await orig<typeof import('./boardEntry')>();
    return {
        ...real,
        boardEntryFor: (key: object, make: () => import('./boardEntry').BoardSource) => {
            const e = real.boardEntryFor(key, () => (spy.src = make()));
            return {
                ...e,
                answered() {
                    spy.answered++;
                    if (spy.boom) throw new Error('boom');
                    e.answered();
                },
            };
        },
    };
});

import { createDemoChain, encodeLink, newSecret } from '../core';
import type { DemoChain } from '../core';
import { plainGift } from '../core/testkit';
import { t } from '../i18n';
import { boot, flush, resetPage } from './testkit';
import type { Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    spy.src = null;
    spy.answered = 0;
    spy.boom = false;
});
afterEach(() => {
    app?.stop();
    app = null;
    vi.restoreAllMocks();
});

async function until(fn: () => boolean, ms = 10_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const words = (a: Booted): string | null => a.root.querySelector('main .sbar .sbar-words')?.textContent ?? null;

function shared(chain: DemoChain, n: number) {
    const secret = newSecret();
    const keys = Array.from({ length: n }, (_, i) => plainGift(secret, i));
    keys.forEach((k, i) => chain.fund(k.address, 5_000n + BigInt(i) * 100n));
    const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, count: n }, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    return keys;
}

describe('the board beside the page\'s reads', () => {
    it('a board that throws never stalls the look: the bar still says its count, and nothing stays "reading"', async () => {
        const chain = createDemoChain();
        shared(chain, 12);
        spy.boom = true;
        app = boot(chain);
        const a = app;
        await until(() => words(a) === t('pkg.many.left.short', { k: 12, n: 12 }));
        expect(spy.answered).toBeGreaterThan(0);
        // The look is over: no gift is still being read by it.
        expect(spy.src!.gifts.every((_, i) => spy.src!.pageBusy!(i) === false)).toBe(true);
    });

    it('a look again that finds the same draws nothing', async () => {
        const chain = createDemoChain();
        shared(chain, 12);
        const reads = vi.spyOn(chain, 'read');
        app = boot(chain);
        const a = app;
        await until(() => words(a) === t('pkg.many.left.short', { k: 12, n: 12 }));
        await flush(20);
        const first = spy.answered;
        expect(first).toBe(12);
        const before = reads.mock.calls.length;
        // Come back online: every gift is read again, and nothing changed.
        window.dispatchEvent(new Event('online'));
        await until(() => reads.mock.calls.length >= before + 12);
        await flush(20);
        expect(spy.answered).toBe(first);
    });

    it('"Read again" with every gift owed reads only those not read, never every gift', async () => {
        const chain = createDemoChain();
        const keys = shared(chain, 12);
        let news: ((beat?: boolean, n?: unknown) => void) | null = null;
        const realWatch = chain.watch.bind(chain);
        vi.spyOn(chain, 'watch').mockImplementation(((addrs: readonly string[], fn: (beat?: boolean, n?: unknown) => void) => {
            if (addrs.length === 12) news ??= fn;
            return realWatch(addrs as never, fn as never);
        }) as never);
        const real = chain.read.bind(chain);
        const down = new Set([keys[3]!.address, keys[7]!.address]);
        const asked: string[] = [];
        chain.read = async (address: string) => {
            asked.push(address);
            if (down.has(address)) throw new Error('offline');
            return real(address);
        };
        app = boot(chain);
        const a = app;
        await until(() => words(a) === t('pkg.bar.left.least', { k: 10 }));
        await flush(20);
        // News of anything while the tab is hidden: every gift is owed to the next look.
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        news!(false, undefined);
        delete (document as { visibilityState?: string }).visibilityState;
        down.clear();
        asked.length = 0;
        spy.src!.reread!();
        await until(() => words(a) === t('pkg.many.left.short', { k: 12, n: 12 }));
        await flush(20);
        expect(asked.sort()).toEqual([keys[3]!.address, keys[7]!.address].sort());
    });
});
