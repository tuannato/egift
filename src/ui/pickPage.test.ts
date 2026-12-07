/**
 * A wrapper that gives each gift a picture of its own (`wrappers/picks.ts`), on the receiver's page: which picture
 * the page wears, for a gift alone and for the gifts of one link, and the record of a gift that keeps it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Every wrapper the page put on its stage, in order. */
const stage = vi.hoisted(() => ({ worn: [] as unknown[] }));
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    const mountStage = (...args: Parameters<typeof fakeMountStage>) => {
        stage.worn.push(args[1]);
        return fakeMountStage(...args);
    };
    return { ...real, mountStage };
});

import { createDemoChain, encodeLink, newSecret, type DemoChain } from '../core';
import { plainGift } from '../core/testkit';
import { t } from '../i18n';
import { pickOf, picksOf, wrapperById } from '../wrappers';
import type { WrapperDef } from '../stage';
import { destroyCapsules } from './capsule';
import { keep, keptId, loadKept, type Kept } from './kept';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

const ID = 'claw';
let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    stage.worn = [];
});
afterEach(() => {
    app?.stop();
    app = null;
    destroyCapsules();
    vi.restoreAllMocks();
});

const main = () => app!.root.querySelector('main') as HTMLElement;
async function until(fn: () => boolean, ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
/** Open a link fresh, as someone else's phone would, and say which picture it wears. */
async function wornAt(url: string, chain: DemoChain): Promise<number | undefined> {
    app?.stop();
    destroyCapsules();
    resetPage('en');
    stage.worn = [];
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    app = boot(chain);
    await until(() => main().querySelector('.tap') !== null);
    await flush();
    const last = stage.worn.at(-1) as WrapperDef;
    expect(last.id).toBe(ID);
    return pickOf(last);
}

describe('which picture a gift wears', () => {
    it('a gift on its own: the same each time, and not all gifts the same', { timeout: 60_000 }, async () => {
        expect(picksOf(wrapperById(ID)!)).toBe(12);
        const seen = new Set<number | undefined>();
        for (let k = 0; k < 6; k++) {
            const chain = createDemoChain({ delayMs: 1 });
            const secret = Uint8Array.from({ length: 16 }, (_, j) => j + k * 17);
            chain.fund(plainGift(secret).address, 5_000n);
            const url = encodeLink({ version: 1, secret, wrapper: ID }, location.origin);
            const first = await wornAt(url, chain);
            expect(await wornAt(url, chain)).toBe(first);
            seen.add(first);
        }
        expect(seen.has(undefined)).toBe(false);
        expect(seen.size).toBeGreaterThan(2);
    });

    it('a shared link of twelve: each of its gifts another picture, whoever opens it', { timeout: 120_000 }, async () => {
        const secret = newSecret();
        const keys = Array.from({ length: 12 }, (_, i) => plainGift(secret, i));
        const url = encodeLink({ version: 1, secret, wrapper: ID, many: true, count: 12 }, location.origin);
        const seen: (number | undefined)[] = [];
        // One gift left at a time, so the page can only show that one.
        for (const key of keys) {
            const chain = createDemoChain({ delayMs: 1 });
            chain.fund(key.address, 5_000n);
            seen.push(await wornAt(url, chain));
        }
        expect(new Set(seen).size).toBe(12);
        expect(seen).not.toContain(undefined);
    });
});

describe('the record of a gift', () => {
    it('keeps the picture the gift wore', async () => {
        const chain = createDemoChain({ delayMs: 1 });
        const secret = newSecret();
        chain.fund(plainGift(secret).address, 50_000n);
        const worn = await wornAt(encodeLink({ version: 1, secret, wrapper: ID }, location.origin), chain);
        (app!.root.querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        buttonByText(main(), t('pkg.take')).click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => loadKept().length > 0);
        expect(loadKept()[0]!.pick).toBe(worn);
    });

    it('anything but a place in a list is left out on reading', () => {
        const rec = (pick: unknown): Kept => ({ ref: keptId(plainGift(newSecret()).address), at: 1_000, wrapper: ID, sats: '5000', pick }) as unknown as Kept;
        for (const good of [0, 11, 23]) {
            localStorage.clear();
            keep(rec(good));
            expect(loadKept()[0]?.pick, String(good)).toBe(good);
        }
        for (const odd of [-1, 24, 1.5, '3', null]) {
            localStorage.clear();
            keep(rec(odd));
            expect(loadKept(), String(odd)).toHaveLength(1);
            expect(loadKept()[0]!.pick, String(odd)).toBeUndefined();
        }
    });
});
