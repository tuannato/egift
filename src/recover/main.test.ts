/**
 * The recovery tool's page (`main.ts`), as a person uses it: a link pasted, an address typed, "Find the gift"
 * pressed. The eCash network is a fake here (`createChronikChain` replaced). A link of 100 gifts (the most since
 * 3 Dec 2026) is made and read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The fake network: what each address holds, and how a read goes; or, for a guarded link's take, a whole demo chain. */
const net = vi.hoisted(() => ({
    /** A node that will not say a transaction leaves every token alone. */
    tokenDoubt: false,
    read: (async () => {
        throw new Error('no fake read set');
    }) as (address: string) => Promise<unknown>,
    demo: null as null | import('../core/chain/demo').DemoChain,
}));
vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    const demo = (): import('../core/chain/demo').DemoChain => {
        if (net.demo === null) throw new Error('down');
        return net.demo;
    };
    return {
        ...real,
        createChronikChain: () => ({
            read: (a: string) => (net.demo ? net.demo.read(a) : net.read(a)),
            broadcast: async (raw: Uint8Array) => (net.demo ? net.demo.broadcast(raw) : ''),
            settle: (...a: Parameters<import('../core').Chain['settle']>) => demo().settle(...a),
            lookup: async (txid: string) => demo().lookup!(txid),
            validate: async (raw: Uint8Array) => (net.tokenDoubt ? { normal: false, failedParsings: 1, entries: [], outputs: [] } : demo().validate!(raw)),
        }),
    };
});
// Many places in one question: the demo chain's own, or no answer at all.
vi.mock('../core/chain/chronikMany', () => ({
    chronikMany: () => ({ readMany: async (a: readonly string[]) => (net.demo ? net.demo.readMany(a) : Promise.reject(new Error('down'))) }),
}));

import { createDemoChain, deriveKey, encodeLink, plainPlace } from '../core';
import { rescueLine } from '../core/rescue';
import type { Coin, PackageState } from '../core';
import { formatXec } from '../core/money';
const formatXecEn = (sats: bigint): string => formatXec(sats, 'en');
import { mountRecover, setSettleWaitForTests } from './main';
import { forgetTakes } from '../core/takeAll';
import { TEXT } from './text';
import { readFileSync } from 'node:fs';

const secret = Uint8Array.from({ length: 16 }, (_, i) => 40 + i);
const home = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
const placeAt = (i: number): string => plainPlace(deriveKey(secret, i)).address;
const coin = (i: number): Coin => ({ txid: (i + 1).toString(16).padStart(64, 'a'), outIdx: 0, sats: 20_000n, token: false, final: true });
const funded = (i: number): PackageState => ({ kind: 'funded', coins: [coin(i)], xecSats: 20_000n, hasToken: false, allFinal: true });
const empty: PackageState = { kind: 'empty', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
const taken: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true };

let root: HTMLElement;
beforeEach(() => {
    net.demo = null;
    net.tokenDoubt = false;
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

/** Paste `text`, type the address, press "Find the gift", and wait until the press is done. */
async function paste(text: string): Promise<void> {
    const link = root.querySelector('textarea')!;
    link.value = text;
    link.dispatchEvent(new Event('input'));
    // The form's own address field (not one a result may show further down).
    const inputs = [...root.children].filter(c => c.classList.contains('field')).flatMap(f => [...f.querySelectorAll('input')]);
    const to = inputs[inputs.length - 1]!;
    to.value = home;
    to.dispatchEvent(new Event('input'));
    const go = root.querySelector<HTMLButtonElement>('button.go')!;
    go.click();
    await until(() => !go.disabled);
}
const outText = (): string => root.querySelector('.out')!.textContent!;
const takeButton = (): HTMLButtonElement | undefined => [...root.querySelectorAll<HTMLButtonElement>('.out button.go')].find(b => b.textContent === 'Take it all home');

describe('a guarded link\'s rescue line in the recovery tool: everything taken home in one press', () => {
    const m = Uint8Array.from({ length: 16 }, (_, i) => 120 + i);
    const placeOf = (i: number): string => plainPlace(deriveKey(m, i)).address;

    it('a root of 150 gifts (tag 0x06): what is left, what arrives after the fee, one press, final; no list of gifts', async () => {
        const d = createDemoChain({ delayMs: 5 });
        net.demo = d;
        for (let i = 0; i < 150; i++) d.fund(placeOf(i), 1000n, { txid: (i + 1).toString(16).padStart(64, '0'), outIdx: 0 });
        d.steal(placeOf(3));
        d.steal(placeOf(77));
        await paste(rescueLine(encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, rootCount: 150 }, 'https://egift.cash')));
        expect(outText()).toContain('A guarded link · 150 gifts');
        expect(outText()).toContain('Read 150 of 150 places.');
        expect(root.querySelector('.out .left')!.textContent).toBe('148 of 150 gifts left · 1,480 XEC');
        expect(outText()).toContain(`Taken to ${home}, it comes to `);
        expect(outText()).toMatch(/it comes to [\d,.]+ XEC \(after [\d,.]+ XEC of network fee\)\./);
        // No gift-by-gift list for a link of more than 100 gifts, and no coins typed by hand.
        expect(places()).toHaveLength(0);
        expect(root.querySelector('.out details')).toBeNull();
        expect(root.querySelectorAll('.out textarea')).toHaveLength(0);
        const net0 = /comes to ([\d,.]+) XEC/.exec(outText())![1]!;
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        const lines = [...root.querySelectorAll('.out .tx')].map(li => li.textContent!);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(`Transaction 1 (148 gift(s)): ${net0} XEC · final`);
        // What the page said would arrive is what arrived.
        const there = (await d.read(home)) as PackageState;
        expect(formatXecEn(there.xecSats)).toBe(net0);
        expect(outText()).toContain(`Done. What was taken is in the wallet ${home} and final`);
        expect(outText()).not.toContain('Press “Take it all home” again');
    }, 60_000);

    it('a guarded link of 40: the one press first, and gift by gift folded under it', async () => {
        const d = createDemoChain({ delayMs: 5 });
        net.demo = d;
        for (let i = 0; i < 40; i++) d.fund(placeOf(i), 2000n);
        await paste(rescueLine(encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, count: 40 }, 'https://egift.cash')));
        expect(root.querySelector('.out .left')!.textContent).toBe('40 of 40 gifts left · 800 XEC');
        expect(takeButton()).toBeDefined();
        const fold = root.querySelector<HTMLDetailsElement>('.out details.byone')!;
        expect(fold.querySelector('summary')!.textContent).toBe('Take gift by gift');
        expect(fold.open).toBe(false);
        expect(places()).toHaveLength(0);
        fold.open = true;
        fold.dispatchEvent(new Event('toggle'));
        await until(() => fold.querySelectorAll('.place textarea.raw').length === 40);
        expect([...fold.querySelectorAll('.place .addr')].map(a => a.textContent)).toEqual(Array.from({ length: 40 }, (_, i) => placeOf(i)));
    }, 60_000);

    it('the same link of 40 pasted as a link (not its rescue line) is read gift by gift, exactly as before', async () => {
        const d = createDemoChain({ delayMs: 5 });
        net.demo = d;
        for (let i = 0; i < 40; i++) d.fund(placeOf(i), 2000n);
        await paste(encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, count: 40 }, 'https://egift.cash'));
        expect(takeButton()).toBeUndefined();
        expect(outText()).not.toContain('A guarded link');
        expect(places()).toHaveLength(40);
    }, 60_000);

    it('coins still arriving and token coins are said, left where they are, and the press says there is more to take later', async () => {
        const d = createDemoChain({ delayMs: 5 });
        net.demo = d;
        for (let i = 0; i < 120; i++) d.fund(placeOf(i), 1000n);
        d.fund(placeOf(5), 3000n, { final: false });
        d.fund(placeOf(9), 546n, { token: true });
        await paste(rescueLine(encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, rootCount: 120 }, 'https://egift.cash')));
        expect(root.querySelector('.out .left')!.textContent).toBe('120 of 120 gifts left · 1,230 XEC');
        expect(outText()).toContain('1 coin(s) still arriving: the network has not made them final. They are left for a later press.');
        expect(outText()).toContain('1 token coin(s) left where they are: this take moves XEC only.');
        takeButton()!.click();
        await until(() => outText().includes('again for the rest'));
        expect([...root.querySelectorAll('.out .tx')].map(li => li.textContent)).toEqual([expect.stringContaining('Transaction 1 (120 gift(s)):') as unknown as string]);
        expect(root.querySelector('.out .tx')!.textContent).toContain('· final');
        expect(outText()).not.toContain('Done.');
        // The arriving coin and the token coin are still where they were.
        const five = (await d.read(placeOf(5))) as PackageState;
        expect(five.coins.map(c => c.sats)).toEqual([3000n]);
        expect(((await d.read(placeOf(9))) as PackageState).coins.filter(c => c.token)).toHaveLength(1);
    }, 60_000);

    it('more than 100 gifts and no host answers: one sentence, and no box to type coins in', async () => {
        net.read = async () => {
            throw new Error('down');
        };
        await paste(rescueLine(encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, rootCount: 120 }, 'https://egift.cash')));
        expect(outText()).toContain('No eCash host answered. Try again later; for this link, coins cannot be typed by hand.');
        expect(root.querySelector('.out details')).toBeNull();
        expect(takeButton()).toBeUndefined();
        expect(root.querySelectorAll('.out textarea, .out .place')).toHaveLength(0);
    }, 60_000);
});

describe('a guarded link\'s take when things go unusually', () => {
    const m = Uint8Array.from({ length: 16 }, (_, i) => 60 + i);
    const placeOf = (i: number): string => plainPlace(deriveKey(m, i)).address;
    const small = (n: number): string => rescueLine(encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, count: n }, 'https://egift.cash'));
    const big = (n: number): string => rescueLine(encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, rootCount: n }, 'https://egift.cash'));
    const formTo = (): HTMLElement => [...root.children].filter(c => c.classList.contains('field')).at(-1)! as HTMLElement;
    const takeAddr = (): HTMLInputElement => root.querySelector<HTMLInputElement>('.out > .field input')!;
    const lostTwo = Uint8Array.from({ length: 16 }, (_, i) => 200 - i);
    const other = plainPlace(deriveKey(lostTwo)).address;

    it('a link of 40 with no host: the fold is still there, and in it the coins can be typed by hand', async () => {
        net.read = async () => {
            throw new Error('down');
        };
        await paste(small(40));
        expect(outText()).toContain('No eCash host answered. Open “Take gift by gift” below to type the coins by hand.');
        const fold = root.querySelector<HTMLDetailsElement>('.out details.byone')!;
        fold.open = true;
        fold.dispatchEvent(new Event('toggle'));
        await until(() => fold.querySelectorAll('.place').length === 40);
        expect([...fold.querySelectorAll('button')].filter(b => b.textContent === 'Type its coins by hand')).toHaveLength(40);
    }, 60_000);

    it('only token coins left: no "nothing left", and the fold is offered', async () => {
        const d = createDemoChain({ delayMs: 5 });
        net.demo = d;
        d.fund(placeOf(2), 546n, { token: true });
        await paste(small(12));
        expect(outText()).toContain('No XEC is left; 1 token coin(s) are still there.');
        expect(outText()).not.toContain('Nothing is left');
        expect(root.querySelector('.out details.byone')).not.toBeNull();
    }, 60_000);

    it('one address on screen: the form\'s field is hidden; the one shown is what the fee line names and where the money goes', async () => {
        const d = createDemoChain({ delayMs: 5 });
        net.demo = d;
        for (let i = 0; i < 12; i++) d.fund(placeOf(i), 2000n);
        await paste(small(12));
        expect(formTo().classList.contains('hidden')).toBe(true);
        expect(takeAddr().value).toBe(home);
        takeAddr().value = other;
        takeAddr().dispatchEvent(new Event('input'));
        await until(() => outText().includes(`Taken to ${other}`));
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        expect(outText()).toContain(`in the wallet ${other} and final`);
        expect(((await d.read(other)) as PackageState).kind).toBe('funded');
        expect(((await d.read(home)) as PackageState).kind).toBe('empty');
        // Another link: the form's own field again, holding the address last used.
        await paste('hello');
        expect(formTo().classList.contains('hidden')).toBe(false);
    }, 60_000);

    it('a gift taken by someone between the reading and the press: read again, built anew, said', async () => {
        const d = createDemoChain({ delayMs: 5 });
        net.demo = d;
        for (let i = 0; i < 120; i++) d.fund(placeOf(i), 1000n);
        await paste(big(120));
        d.steal(placeOf(10));
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        expect(outText()).toContain('Someone took gifts at the same moment: the places were read again and the take was built anew (1 time(s)).');
        expect(root.querySelector('.out .tx')!.textContent).toContain('Transaction 1 (119 gift(s)):');
    }, 60_000);

    it('a node that will not clear the tokens: refused in words, said once, and not "press again"', async () => {
        const d = createDemoChain({ delayMs: 5 });
        net.demo = d;
        for (let i = 0; i < 120; i++) d.fund(placeOf(i), 1000n);
        await paste(big(120));
        net.tokenDoubt = true;
        takeButton()!.click();
        await until(() => !takeButton()!.disabled && outText().includes('refused'));
        expect(root.querySelector('.out .tx')!.textContent).toContain('refused by the network (no node confirmed that it leaves every token alone)');
        expect(outText()).toContain('Nothing in this tool moves them.');
        expect(outText()).not.toContain('again for the rest');
    }, 60_000);

    it('not final in time: "Check again"; then a take to another address is refused, naming the address still on its way', async () => {
        setSettleWaitForTests(50);
        const d = createDemoChain({ delayMs: 5 });
        net.demo = d;
        for (let i = 0; i < 120; i++) d.fund(placeOf(i), 1000n);
        d.fund(placeOf(119), 500n);
        await paste(big(120));
        d.nextVerdict('unknown');
        const pick = root.querySelector<HTMLSelectElement>('select.lang')!;
        takeButton()!.click();
        // While the take runs, the language and "Find the gift" wait.
        expect(pick.disabled).toBe(true);
        expect(([...root.children].find(c => c.matches('button.go')) as HTMLButtonElement).disabled).toBe(true);
        await until(() => [...root.querySelectorAll('.out button')].some(b => b.textContent === 'Check again'));
        expect(root.querySelector('.out .tx')!.textContent).toContain('sent, not yet final');
        expect(pick.disabled).toBe(false);
        takeAddr().value = other;
        takeAddr().dispatchEvent(new Event('input'));
        takeButton()!.click();
        await until(() => outText().includes('An earlier take to'));
        expect(outText()).toContain(`An earlier take to ${home} may still be on its way.`);
        setSettleWaitForTests(60_000);
    }, 60_000);
});

describe('the tokens of a guarded link, brought home with the rest', () => {
    const m = Uint8Array.from({ length: 16 }, (_, i) => 90 + i);
    const placeOf = (i: number): string => plainPlace(deriveKey(m, i)).address;
    const line = (n: number): string => rescueLine(encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, ...(n > 100 ? { rootCount: n } : { count: n }) }, 'https://egift.cash'));
    const X = 'ab'.repeat(32);
    const Y = 'cd'.repeat(32);
    const Z = 'ef'.repeat(32);
    type Demo = import('../core/chain/demo').DemoChain;
    const token = (d: Demo, i: number, tokenId: string, more: Partial<import('../core').CoinToken> = {}, final = true): void => d.fund(placeOf(i), 546n, { tokenInfo: { tokenId, kind: 'alp', atoms: 5n, baton: false, ...more }, final });
    const demo = (): Demo => (net.demo = createDemoChain({ delayMs: 5 }));
    /** A sentence of the page's English, its blanks filled. */
    const en = (k: keyof (typeof TEXT)['en'], vars: Record<string, string> = {}): string => TEXT.en[k].replace(/\{(\w+)\}/g, (_, x: string) => vars[x] ?? '');
    const find = <T extends HTMLElement>(sel: string): T => root.querySelector<T>(`.out ${sel}`)!;
    const texts = (sel: string): string[] => [...root.querySelectorAll(`.out ${sel}`)].map(x => x.textContent!);
    const row = (): HTMLElement => find('.tokens');
    const box = (): HTMLInputElement => find<HTMLInputElement>('.tokens input');
    const shown = (x: HTMLElement): boolean => !x.classList.contains('hidden');
    const netLine = (): HTMLElement => row().previousElementSibling as HTMLElement;
    const reread = (): HTMLButtonElement => find<HTMLButtonElement>('.short .again');
    const tokensAt = async (d: Demo, a: string): Promise<string[]> => (await d.read(a)).coins.flatMap(c => (c.tokenInfo === undefined ? [] : [c.tokenInfo.tokenId])).sort();
    const idle = (): Promise<void> => until(() => !root.querySelector<HTMLSelectElement>('select.lang')!.disabled);
    beforeEach(() => forgetTakes());

    it('no switch where no token can be moved now: the page is as it was', async () => {
        const d = demo();
        d.fund(placeOf(0), 5000n);
        token(d, 1, X, { baton: true });
        token(d, 2, Y, {}, false);
        await paste(line(12));
        expect(shown(row())).toBe(false);
        expect(shown(find('.short'))).toBe(false);
        expect(texts('.notes p')).toEqual([en('gTokens', { k: '2' })]);
        expect(netLine().textContent).toBe(en('gNet', { to: home, amount: formatXecEn(4815n), fee: formatXecEn(185n) }));
        // The button is there to be pressed whatever the address says, as it was.
        const addr = find<HTMLInputElement>('.field input');
        addr.value = '';
        addr.dispatchEvent(new Event('input'));
        await until(() => netLine().textContent === en('gAddrFirst'));
        expect(takeButton()!.disabled).toBe(false);
        takeButton()!.click();
        expect(texts('.status p')).toEqual([en('badTo')]);
    }, 60_000);

    it('only tokens that cannot be moved: a note and no form, as it was', async () => {
        const d = demo();
        token(d, 1, X, { baton: true });
        await paste(line(12));
        expect(outText()).toContain(en('gOnlyTokens', { k: '1' }));
        expect(root.querySelector('.out .tokens')).toBeNull();
        expect(takeButton()).toBeUndefined();
    }, 60_000);

    it('the switch: off at first, right above the button, a finger high; off, the take is of XEC alone and says what stays', async () => {
        const d = demo();
        d.fund(placeOf(0), 5000n);
        token(d, 0, X);
        token(d, 1, X);
        await paste(line(12));
        expect(shown(row())).toBe(true);
        expect(box().type).toBe('checkbox');
        expect(box().checked).toBe(false);
        expect(row().nextElementSibling).toBe(takeButton());
        expect(row().textContent).toBe(en('gTokSwitch'));
        const css = readFileSync('scripts/recover-page.mjs', 'utf8');
        expect(css).toMatch(/\.tokens\{[^}]*min-height:44px/);
        expect(texts('.notes p')).toEqual([en('gTokens', { k: '2' }), en('gTokLeft')]);
        expect(netLine().textContent).toBe(en('gNet', { to: home, amount: formatXecEn(4815n), fee: formatXecEn(185n) }));
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        await idle();
        expect(texts('.tx .state')).toEqual([expect.stringContaining('Transaction 1 (1 gift(s)): 48.15 XEC · final') as unknown as string]);
        expect(texts('.status .note')).toEqual([en('gTokens', { k: '2' })]);
        expect(await tokensAt(d, home)).toEqual([]);
        // The places are read again: only tokens are there now, and they can still go.
        expect(find('.left').textContent).toBe(en('gLeft', { k: '0', n: '12', x: '0' }));
        expect(texts('.notes p')).toEqual([en('gOnlyTokens', { k: '2' }), en('gTokLeft')]);
        expect(shown(netLine())).toBe(false);
        expect(takeButton()!.disabled).toBe(true);
        box().click();
        expect(takeButton()!.disabled).toBe(false);
    }, 60_000);

    it('on: the tokens go with the take, a row for each by its id in short, and the wallet sentence shows', async () => {
        const d = demo();
        d.fund(placeOf(0), 100_000n);
        token(d, 0, X);
        token(d, 1, X);
        token(d, 2, Y, { kind: 'slp' });
        token(d, 3, Z, {}, false);
        token(d, 4, Z, { kind: 'other' });
        await paste(line(120));
        const alone = netLine().textContent;
        box().click();
        expect(row().textContent).toBe(en('gTokSwitch') + en('gTokWallet'));
        expect(row().nextElementSibling).toBe(takeButton());
        // Two coins of Z whose kinds disagree: neither is moved.
        expect(texts('.notes p')).toEqual([en('gTokCome', { k: '3' }), en('gTokStuck', { k: '2' })]);
        expect(netLine().textContent).not.toBe(alone);
        // What counts the XEC on the tokens follows the amount it speaks of.
        expect(netLine().textContent).toContain(` XEC of network fee). ${en('gTokSits')} ${en('gTxs', { t: '2' })}`);
        const said = /comes to ([\d,.]+) XEC/.exec(netLine().textContent!)![1]!;
        takeButton()!.click();
        // Nothing can be changed while it runs.
        expect([box().disabled, reread().disabled, takeButton()!.disabled]).toEqual([true, true, true]);
        await until(() => outText().includes('Done.'));
        await idle();
        const rows = texts('.tx .state');
        expect(rows).toHaveLength(2);
        expect(rows[0]).toBe('Transaction 1 (2 gift(s)): token abababab…ababab, 7.05 XEC · final');
        expect(rows[1]).toMatch(/^Transaction 2 \(2 gift\(s\)\): token cdcdcdcd…cdcdcd, [\d,.]+ XEC · final$/);
        expect(await tokensAt(d, home)).toEqual([X, Y]);
        // What was said before the press is what came.
        expect(formatXecEn((await d.read(home)).coins.reduce((s, c) => s + c.sats, 0n))).toBe(said);
        expect(texts('.status .note')).toEqual([en('gTokWent', { k: '3' }), en('gTokStuck', { k: '2' })]);
        expect(shown(row())).toBe(false);
    }, 60_000);

    it('tokens only, their own sats enough: the form shows, and the button works once the switch is on and the address is one', async () => {
        const d = demo();
        token(d, 0, X);
        token(d, 1, X);
        await paste(line(12));
        expect(texts('.notes p')).toEqual([en('gOnlyTokens', { k: '2' }), en('gTokLeft')]);
        expect(root.querySelector('.out details.byone')).not.toBeNull();
        expect(takeButton()!.disabled).toBe(true);
        box().click();
        expect(texts('.notes p')).toEqual([en('gOnlyTokens', { k: '2' }), en('gTokCome', { k: '2' })]);
        const addr = find<HTMLInputElement>('.field input');
        for (const [to, off] of [['', true], [placeOf(3), true], [home, false]] as const) {
            addr.value = to;
            addr.dispatchEvent(new Event('input'));
            await until(() => takeButton()!.disabled === off);
        }
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        await idle();
        expect(await tokensAt(d, home)).toEqual([X]);
        expect(texts('.notes p')).toEqual([en('gNothing')]);
        expect(takeButton()!.disabled).toBe(true);
    }, 60_000);

    it('a lone token of 546 sats: what it needs and its address are said, the button is off; once a coin has arrived and "Read again" is pressed, it goes', async () => {
        const d = demo();
        token(d, 7, X);
        await paste(line(12));
        expect(shown(find('.short'))).toBe(false);
        box().click();
        expect(texts('.notes p')).toEqual([en('gOnlyTokens', { k: '1' })]);
        expect(texts('.short p')).toEqual([en('gTokShort', { k: '1' }), en('gTokPay', { again: 'Read again' }), '10 XEC']);
        expect(texts('.short code')).toEqual([placeOf(7)]);
        expect(takeButton()!.disabled).toBe(true);
        expect(root.querySelectorAll('.out a')).toHaveLength(0);
        // On its way: waited for, not asked for twice.
        d.fund(placeOf(7), 1000n, { final: false });
        reread().click();
        await idle();
        expect(box().checked).toBe(true);
        expect(texts('.short p')).toEqual([en('gTokWait', { k: '1' })]);
        expect(texts('.short code')).toEqual([]);
        expect(takeButton()!.disabled).toBe(true);
        d.steal(placeOf(7));
        d.fund(placeOf(7), 1000n);
        reread().click();
        await until(() => !takeButton()!.disabled);
        expect(shown(find('.short'))).toBe(false);
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        expect(await tokensAt(d, home)).toEqual([X]);
    }, 60_000);

    it('more short than places: each place that holds a short one, once, and the rest after it', async () => {
        const d = demo();
        for (const i of [0, 1]) token(d, i, X);
        token(d, 5, Y);
        token(d, 5, Z);
        await paste(line(12));
        box().click();
        // X pays for itself: its places are not named.
        expect(texts('.short code')).toEqual([placeOf(5)]);
        expect(texts('.short p')).toEqual([en('gTokShort', { k: '2' }), en('gTokPay', { again: 'Read again' }), '10 XEC', en('gTokRounds')]);
        expect(takeButton()!.disabled).toBe(false);
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        await idle();
        expect(texts('.status .note')).toEqual([en('gTokWent', { k: '2' }), en('gTokShort', { k: '2' })]);
        expect(takeButton()!.disabled).toBe(true);
    }, 60_000);

    it('each address has its own amount: a token that lacks more is paid for in one coin, and goes after one press', async () => {
        const d = demo();
        for (let i = 0; i < 10; i++) token(d, 3, X, { atoms: (1n << 48n) - 1n });
        token(d, 8, Y);
        await paste(line(12));
        box().click();
        expect(texts('.short .pay').sort()).toEqual([`10 XEC${placeOf(8)}`, `30 XEC${placeOf(3)}`]);
        expect(outText()).not.toContain(en('gTokRounds'));
        d.fund(placeOf(3), 3000n);
        reread().click();
        await until(() => !takeButton()!.disabled);
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        await idle();
        expect(await tokensAt(d, placeOf(3))).toEqual([]);
        expect(new Set(await tokensAt(d, home))).toEqual(new Set([X]));
        expect(texts('.short .pay')).toEqual([`10 XEC${placeOf(8)}`]);
    }, 60_000);

    it('tokens still arriving: said, with "Read again" beside; a little XEC left behind is said too', async () => {
        const d = demo();
        d.fund(placeOf(0), 700n);
        d.fund(placeOf(1), 700n);
        token(d, 2, X);
        token(d, 3, Y, {}, false);
        await paste(line(12));
        box().click();
        expect(texts('.notes p')).toEqual([en('gTokCome', { k: '1' }), en('gTokArriving', { k: '1' })]);
        expect(shown(find('.short'))).toBe(true);
        expect(texts('.short p')).toEqual([]);
        takeButton()!.click();
        await until(() => texts('.status .note').includes(en('gTokDust')));
        await idle();
        expect(texts('.status .note')).toEqual([en('gTokWent', { k: '1' }), en('gTokArriving', { k: '1' }), en('gTokDust')]);
        expect(outText()).not.toContain('Done.');
    }, 60_000);

    it('only a token still arriving is left after a take with the switch on: "Read again" is there for it, the switch is not', async () => {
        const d = demo();
        token(d, 0, X);
        token(d, 1, X);
        token(d, 2, Y, {}, false);
        await paste(line(12));
        box().click();
        takeButton()!.click();
        await until(() => find('.notes').textContent!.startsWith(en('gOnlyTokens', { k: '1' })));
        await idle();
        expect(texts('.notes p')).toEqual([en('gOnlyTokens', { k: '1' }), en('gTokArriving', { k: '1' })]);
        expect([shown(row()), shown(find('.short')), reread().disabled, takeButton()!.disabled]).toEqual([false, true, false, true]);
        expect(texts('.short p')).toEqual([]);
        expect(outText()).not.toContain(en('gAgain', { go: en('gGo') }));
        d.steal(placeOf(2), { token: true });
        token(d, 2, Y);
        d.fund(placeOf(2), 1000n);
        reread().click();
        await until(() => !takeButton()!.disabled);
        expect([shown(row()), shown(find('.short')), box().checked]).toEqual([true, false, true]);
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        expect(await tokensAt(d, home)).toEqual([X, Y]);
    }, 60_000);

    it('the switch off, a place no host answers for: the button stays on and is asked for again; a press reads the places, and says so when it finds nothing', async () => {
        const d = demo();
        d.fund(placeOf(0), 5000n);
        token(d, 1, X);
        token(d, 2, X);
        const [readMany, read] = [d.readMany.bind(d), d.read.bind(d)];
        let deaf = true;
        d.readMany = async a => {
            if (deaf) throw new Error('down');
            return readMany(a);
        };
        d.read = async a => {
            if (deaf && a === placeOf(5)) throw new Error('down');
            return read(a);
        };
        const again = en('gAgain', { go: en('gGo') });
        await paste(line(12));
        takeButton()!.click();
        await until(() => outText().includes(again));
        await idle();
        expect(texts('.status .note')).toEqual([en('gTokens', { k: '2' })]);
        expect(texts('.status .bad')).toEqual([en('gUnread', { k: '1' })]);
        expect(takeButton()!.disabled).toBe(false);
        // Pressed while that place is still not read: no host answered for it.
        takeButton()!.click();
        await until(() => texts('.status p').length > 0 && !outText().includes(again));
        await idle();
        expect(texts('.status .bad')).toEqual([en('gOfflineFold', { each: en('gByOne') })]);
        expect(takeButton()!.disabled).toBe(false);
        // It answers, and holds nothing: only the tokens are left, and only XEC would go.
        deaf = false;
        takeButton()!.click();
        await until(() => takeButton()!.disabled && texts('.status p').length === 1 && texts('.status p')[0] !== en('gOfflineFold', { each: en('gByOne') }));
        await idle();
        expect(texts('.status p')).toEqual([en('gTokens', { k: '2' })]);
        expect(takeButton()!.disabled).toBe(true);
        expect(await tokensAt(d, home)).toEqual([]);
    }, 60_000);

    it('the switch on, a place no host answers for: once the tokens are gone the button is off, and "Find the gift" is named for that place', async () => {
        const d = demo();
        token(d, 1, X);
        token(d, 2, X);
        const read = d.read.bind(d);
        d.readMany = async () => {
            throw new Error('down');
        };
        d.read = async a => {
            if (a === placeOf(5)) throw new Error('down');
            return read(a);
        };
        await paste(line(12));
        box().click();
        takeButton()!.click();
        await until(() => texts('.tx .state').some(x => x.endsWith('final')));
        await idle();
        expect(await tokensAt(d, home)).toEqual([X]);
        expect(texts('.notes p')).toEqual([en('gUnread', { k: '1' })]);
        expect(takeButton()!.disabled).toBe(true);
        expect(outText()).not.toContain(en('gAgain', { go: en('gGo') }));
    }, 60_000);

    it('the switch off, that place answers at the next press and holds XEC: it is taken', async () => {
        const d = demo();
        d.fund(placeOf(0), 5000n);
        d.fund(placeOf(5), 7000n);
        token(d, 1, X);
        token(d, 2, X);
        const [readMany, read] = [d.readMany.bind(d), d.read.bind(d)];
        let deaf = true;
        d.readMany = async a => {
            if (deaf) throw new Error('down');
            return readMany(a);
        };
        d.read = async a => {
            if (deaf && a === placeOf(5)) throw new Error('down');
            return read(a);
        };
        await paste(line(12));
        takeButton()!.click();
        await until(() => outText().includes(en('gAgain', { go: en('gGo') })));
        await idle();
        deaf = false;
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        await idle();
        expect((await d.read(home)).coins.map(c => c.sats).sort()).toEqual([4815n, 6815n]);
        expect(takeButton()!.disabled).toBe(true);
    }, 60_000);

    it('the switch off, tokens beside: XEC that was arriving and is final by the next press is taken by that press', async () => {
        const d = demo();
        d.fund(placeOf(0), 5000n);
        d.fund(placeOf(3), 7000n, { final: false });
        token(d, 1, X);
        token(d, 2, X);
        await paste(line(12));
        takeButton()!.click();
        await until(() => outText().includes(en('gAgain', { go: en('gGo') })));
        await idle();
        expect(find('.left').textContent).toBe(en('gLeft', { k: '1', n: '12', x: '70' }));
        d.steal(placeOf(3));
        d.fund(placeOf(3), 7000n);
        takeButton()!.click();
        await until(() => texts('.status .state').some(x => x.includes('final') || x.includes(en('gAgain', { go: en('gGo') }))));
        await idle();
        expect(texts('.tx .state')).toEqual([expect.stringContaining('68.15 XEC · final') as unknown as string]);
        expect((await d.read(home)).coins.map(c => c.sats).sort()).toEqual([4815n, 6815n]);
        expect(await tokensAt(d, home)).toEqual([]);
    }, 60_000);

    it('one a node does not clear says so in its own row, and nothing is said of XEC coins', async () => {
        const d = demo();
        d.fund(placeOf(0), 100_000n);
        token(d, 1, X);
        token(d, 2, X);
        const look = d.validate!.bind(d);
        d.validate = async raw => {
            const v = await look(raw);
            return v.entries.length > 0 ? { ...v, normal: false } : v;
        };
        await paste(line(120));
        box().click();
        takeButton()!.click();
        await until(() => root.querySelectorAll('.out .tx').length === 2 && texts('.tx .state')[1]!.endsWith('final'));
        await idle();
        expect(texts('.tx .state')[0]).toContain(en('gTokRefused'));
        expect(texts('.tx .state')[1]).toContain('Transaction 2 (1 gift(s)): ');
        expect(outText()).not.toContain(en('gTokenStuck'));
        expect(await tokensAt(d, home)).toEqual([]);
    }, 60_000);

    it('the XEC gone since the reading, the tokens still there: read again, and why nothing went is said', async () => {
        const d = demo();
        d.fund(placeOf(0), 5000n);
        token(d, 1, X);
        token(d, 2, X);
        await paste(line(12));
        d.steal(placeOf(0));
        // The reading is a minute old: the take reads the places itself.
        const now = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => now + 61_000);
        takeButton()!.click();
        await until(() => find('.left').textContent === en('gLeft', { k: '0', n: '12', x: '0' }));
        await idle();
        expect(outText()).not.toContain(en('nothing'));
        expect(outText()).not.toContain(en('gNothing'));
        expect(texts('.status p')).toEqual([en('gTokens', { k: '2' })]);
        expect(takeButton()!.disabled).toBe(true);
    }, 60_000);

    it('the tokens gone and the XEC too little since the reading: read again, and what is left is said, the switch on', async () => {
        const d = demo();
        d.fund(placeOf(0), 5000n);
        token(d, 1, X);
        await paste(line(12));
        box().click();
        d.steal(placeOf(0));
        d.steal(placeOf(1), { token: true });
        d.fund(placeOf(2), 600n);
        token(d, 3, Y, { baton: true });
        const now = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => now + 61_000);
        takeButton()!.click();
        await until(() => find('.left').textContent === en('gLeft', { k: '1', n: '12', x: '6' }));
        await idle();
        expect(netLine().textContent).toBe(en('cannot', { why: en('dust') }));
        expect(texts('.notes p')).toEqual([en('gTokens', { k: '1' })]);
        expect(shown(row())).toBe(false);
    }, 60_000);

    it('a take that found nothing, and tokens that can go read right after it: the button is on, and pressing it again is asked for', async () => {
        const d = demo();
        token(d, 0, X);
        token(d, 1, X);
        await paste(line(12));
        box().click();
        const readMany = d.readMany.bind(d);
        let blank = true;
        d.readMany = async a => {
            if (!blank) return readMany(a);
            blank = false;
            return a.map(() => []);
        };
        const now = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => now + 61_000);
        takeButton()!.click();
        await until(() => texts('.status p').includes(en('gAgain', { go: en('gGo') })));
        await idle();
        expect(blank).toBe(false);
        expect(texts('.status p')).toEqual([en('gAgain', { go: en('gGo') })]);
        expect(takeButton()!.disabled).toBe(false);
    }, 60_000);

    it('a reading that names a coin twice: that is said, and the button is off with the switch on', async () => {
        const d = demo();
        d.fund(placeOf(0), 5000n);
        token(d, 1, X);
        const readMany = d.readMany.bind(d);
        // The coin of place 1 is told for place 2 as well.
        d.readMany = async a => {
            const got = await readMany(a);
            return got.map((c, i) => (a[i] === placeOf(2) ? got[a.indexOf(placeOf(1))]! : c));
        };
        await paste(line(12));
        box().click();
        expect(netLine().textContent).toBe(en('cannot', { why: en('whyDisagree') }));
        expect(takeButton()!.disabled).toBe(true);
    }, 60_000);

    it('each reading is signed from once: a second press takes what has come since the first', async () => {
        const d = demo();
        d.fund(placeOf(0), 5000n);
        await paste(line(12));
        takeButton()!.click();
        await until(() => outText().includes('Done.'));
        await idle();
        d.fund(placeOf(3), 7000n);
        takeButton()!.click();
        await until(() => texts('.tx .state').some(x => x.includes('68.15 XEC · final')));
        await idle();
        expect((await d.read(home)).coins.map(c => c.sats).sort()).toEqual([4815n, 6815n]);
    }, 60_000);

    it('no host answers "Read again": said, and what was read before stands', async () => {
        const d = demo();
        token(d, 7, X);
        await paste(line(120));
        box().click();
        net.demo = null;
        net.read = async () => {
            throw new Error('down');
        };
        reread().click();
        await until(() => texts('.status p').length > 0);
        await idle();
        expect(texts('.status p')).toEqual([en('gOffline')]);
        expect(texts('.notes p')).toEqual([en('gOnlyTokens', { k: '1' })]);
        expect(reread().disabled).toBe(false);
    }, 60_000);
});

describe('the language', () => {
    it('is picked from the browser (English here), and a menu of thirteen changes it, keeping what was typed; what was found goes, to be found again in the new language', async () => {
        const pick = root.querySelector<HTMLSelectElement>('select.lang')!;
        expect(pick.value).toBe('en');
        expect([...pick.options].map(o => o.value)).toEqual(['en', 'de', 'es', 'fr', 'id', 'ja', 'ko', 'pt', 'ru', 'th', 'vi', 'zh-Hans', 'zh-Hant']);
        expect(root.querySelector('h1')!.textContent).toBe('eGift recovery tool');
        await paste('hello');
        expect(outText()).toContain('This is not a gift link.');
        pick.value = 'vi';
        pick.dispatchEvent(new Event('change'));
        expect(document.documentElement.lang).toBe('vi');
        expect(root.querySelector('h1')!.textContent).toBe('Công cụ khôi phục eGift');
        expect(root.querySelector('button.go')!.textContent).toBe('Tìm món quà');
        expect(root.querySelector('textarea')!.value).toBe('hello');
        expect(outText()).toBe('');
        const again = root.querySelector<HTMLSelectElement>('select.lang')!;
        expect(again.value).toBe('vi');
        again.value = 'ja';
        again.dispatchEvent(new Event('change'));
        expect(root.querySelector('h1')!.textContent).toBe('eGift 復旧ツール');
        await paste('hello');
        expect(outText()).toContain('これはギフトのリンクではありません。');
        again.value = 'en';
        root.querySelector<HTMLSelectElement>('select.lang')!.value = 'en';
        root.querySelector<HTMLSelectElement>('select.lang')!.dispatchEvent(new Event('change'));
        expect(document.documentElement.lang).toBe('en');
    });
});
