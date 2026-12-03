/**
 * The recovery tool's page (`main.ts`), as a person uses it: a link pasted, an address typed, "Find the gift"
 * pressed. The eCash network is a fake here (`createChronikChain` replaced); the count a link may hold is raised to
 * 100 for these tests only, so that a link of 100 gifts can be made and read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../core/limits', async orig => ({ ...(await orig<typeof import('../core/limits')>()), GIFTS_MAX: 100 }));

/** The fake network: what each address holds, and how a read goes. */
const net = vi.hoisted(() => ({
    read: (async () => {
        throw new Error('no fake read set');
    }) as (address: string) => Promise<unknown>,
}));
vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    return { ...real, createChronikChain: () => ({ read: (a: string) => net.read(a), broadcast: async () => '' }) };
});

import { deriveKey, encodeLink, plainPlace } from '../core';
import type { Coin, PackageState } from '../core';
import { mountRecover } from './main';

const secret = Uint8Array.from({ length: 16 }, (_, i) => 40 + i);
const home = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
const placeAt = (i: number): string => plainPlace(deriveKey(secret, i)).address;
const coin = (i: number): Coin => ({ txid: (i + 1).toString(16).padStart(64, 'a'), outIdx: 0, sats: 20_000n, token: false, final: true });
const funded = (i: number): PackageState => ({ kind: 'funded', coins: [coin(i)], xecSats: 20_000n, hasToken: false, allFinal: true });
const empty: PackageState = { kind: 'empty', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
const taken: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true };

let root: HTMLElement;
beforeEach(() => {
    root = document.createElement('main');
    document.body.replaceChildren(root);
    mountRecover(root);
});
afterEach(() => vi.restoreAllMocks());

async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 5));
    }
}
/** Paste the link of `n` gifts, type the address, press "Find the gift", and wait until the press is done. */
async function find(n: number): Promise<void> {
    const link = root.querySelector('textarea')!;
    link.value = encodeLink({ version: 1, secret, wrapper: 'snowbox', many: true, count: n }, 'https://egift.cash');
    link.dispatchEvent(new Event('input'));
    const inputs = root.querySelectorAll('input');
    const to = inputs[inputs.length - 1]!;
    to.value = home;
    to.dispatchEvent(new Event('input'));
    const go = root.querySelector<HTMLButtonElement>('button.go')!;
    go.click();
    await until(() => !go.disabled);
}
const places = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.out .place')];
const addrs = (): string[] => places().map(p => p.querySelector('.addr')!.textContent!);
const titleOf = (p: HTMLElement): string => p.querySelector('.label')!.textContent!;
const signed = (p: HTMLElement): boolean => p.querySelector('textarea.raw') !== null;
const coinBox = (p: HTMLElement): HTMLTextAreaElement | null => p.querySelector<HTMLTextAreaElement>('.field textarea:not(.raw)');

describe('the recovery page reads a link of 100 gifts', () => {
    it('online: every place in link order, each read once; an empty one is left out, a funded one is signed, a taken one says so', async () => {
        const reads: string[] = [];
        net.read = async a => {
            reads.push(a);
            const i = Array.from({ length: 100 }, (_, j) => placeAt(j)).indexOf(a);
            return i % 10 === 3 ? taken : i % 2 === 0 ? funded(i) : empty;
        };
        await find(100);
        expect(new Set(reads).size).toBe(100);
        expect(reads).toHaveLength(100);
        const want = Array.from({ length: 100 }, (_, i) => i).filter(i => i % 10 === 3 || i % 2 === 0);
        expect(addrs()).toEqual(want.map(placeAt));
        expect(places().map(titleOf)).toEqual(want.map(i => expect.stringContaining(`Gift ${i + 1} ·`) as unknown as string));
        for (const [k, p] of places().entries()) {
            const i = want[k]!;
            expect(signed(p), String(i)).toBe(i % 2 === 0 && i % 10 !== 3);
            if (i % 10 === 3) expect(p.textContent).toContain('already taken');
        }
        expect(root.querySelector('.out')!.textContent).not.toContain('No eCash host answered');
    }, 60_000);

    it('offline from the start: said once at the top, and every place is still there to be typed by hand, in order', async () => {
        net.read = async () => {
            throw new Error('down');
        };
        await find(100);
        const out = root.querySelector('.out')!;
        expect(out.textContent).toContain('No eCash host answered');
        expect(addrs()).toEqual(Array.from({ length: 100 }, (_, i) => placeAt(i)));
    }, 60_000);

    it('a host that fails part-way: what was read stands; every place not read is offered by hand, none twice, none left out', async () => {
        let reads = 0;
        net.read = async a => {
            if (++reads > 30) throw new Error('down');
            const i = Array.from({ length: 100 }, (_, j) => placeAt(j)).indexOf(a);
            return funded(i);
        };
        await find(100);
        // Said as it is: some places read, the rest to try again (not "no host answered").
        const said = root.querySelector('.out')!.textContent!;
        expect(said).not.toContain('No eCash host answered');
        expect(said).toMatch(/Read (2[7-9]|30) of 100 places; then no eCash host answered\. Press “Find the gift” to try the rest again\./);
        expect(said).toContain('type its coins by hand');
        // Every place once, in order: the ones read signed, the rest waiting for coins typed by hand.
        expect(addrs()).toEqual(Array.from({ length: 100 }, (_, i) => placeAt(i)));
        const read = places().filter(signed);
        expect(read.length).toBeGreaterThanOrEqual(27);
        expect(read.length).toBeLessThanOrEqual(30);
        expect(places().filter(p => !signed(p)).every(p => coinBox(p) !== null || p.querySelector('button') !== null)).toBe(true);
    }, 60_000);

    it('three reads at a time, never more; the line says how many places are read', async () => {
        let inFlight = 0;
        let most = 0;
        const progress: string[] = [];
        net.read = async a => {
            inFlight++;
            most = Math.max(most, inFlight);
            progress.push(root.querySelector('.out .progress')?.textContent ?? '');
            await new Promise(r => setTimeout(r, 2));
            inFlight--;
            return funded(Array.from({ length: 100 }, (_, j) => placeAt(j)).indexOf(a));
        };
        await find(100);
        expect(most).toBe(3);
        expect(progress[0]).toBe('Read 0 of 100 places.');
        expect(root.querySelector('.out .progress')!.textContent).toBe('Read 100 of 100 places.');
        expect(places().filter(signed)).toHaveLength(100);
    }, 60_000);

    it('a read that fails is asked once more before the tool goes offline: one stumble loses nothing', async () => {
        const failed = new Set<string>();
        net.read = async a => {
            const i = Array.from({ length: 100 }, (_, j) => placeAt(j)).indexOf(a);
            // Every fifth place fails on its first ask only.
            if (i % 5 === 0 && !failed.has(a)) {
                failed.add(a);
                throw new Error('stumble');
            }
            return funded(i);
        };
        await find(100);
        expect(failed.size).toBe(20);
        expect(root.querySelector('.out')!.textContent).not.toContain('No eCash host answered');
        expect(places().filter(signed)).toHaveLength(100);
    }, 60_000);

    it('offline: no box of coins for every place, but a button on each; pressed, it opens that place\'s box (focused) and signs from it', async () => {
        net.read = async () => {
            throw new Error('down');
        };
        await find(100);
        expect(places()).toHaveLength(100);
        expect(places().filter(p => coinBox(p) !== null)).toHaveLength(0);
        const asks = places().map(p => [...p.querySelectorAll('button')].filter(b => b.textContent === 'Type its coins by hand'));
        expect(asks.every(a => a.length === 1)).toBe(true);
        expect(root.querySelector('.out .progress')!.textContent).toBe('Read 0 of 100 places.');
        const p = places()[41]!;
        asks[41]![0]!.click();
        expect(p.querySelector('button.quiet')).toBeNull();
        const box = coinBox(p)!;
        expect(document.activeElement).toBe(box);
        box.value = `${coin(41).txid}:0:20000`;
        [...p.querySelectorAll('button')].find(b => b.textContent === 'Sign')!.click();
        expect(signed(p)).toBe(true);
        // The others are as they were.
        expect(places().filter(q => coinBox(q) !== null)).toHaveLength(1);
    }, 60_000);

    it('a link of one gift, offline: its box of coins opens at once, as it always did', async () => {
        net.read = async () => {
            throw new Error('down');
        };
        const link = root.querySelector('textarea')!;
        link.value = encodeLink({ version: 1, secret, wrapper: 'snowbox' }, 'https://egift.cash');
        link.dispatchEvent(new Event('input'));
        const inputs = root.querySelectorAll('input');
        inputs[inputs.length - 1]!.value = home;
        inputs[inputs.length - 1]!.dispatchEvent(new Event('input'));
        const go = root.querySelector<HTMLButtonElement>('button.go')!;
        go.click();
        await until(() => !go.disabled);
        expect(places()).toHaveLength(1);
        expect(coinBox(places()[0]!)).not.toBeNull();
    });
});
