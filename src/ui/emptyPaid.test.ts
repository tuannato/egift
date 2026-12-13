/*
 * A link whose wrapper is paid for, opened while its gift is still empty, then funded while the receiver waits on the
 * page (3 Dec 2026). The default wrapper stood in while nothing was there ("an empty package has nothing to learn
 * from"); once the funding lands with a valid stamp, the screen wears the wrapper the link names. Without a stamp, or
 * with the price not paid, the stand-in stays. Never swapped under a person who began on the gift.
 *
 * On the real chain client with a fake node a few ms away (as `emptyPick100.test.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WsMsgClient } from 'chronik-client';

const force = vi.hoisted(() => ({ switching: false }));

vi.mock('./screens/switch', async orig => {
    const real = await orig<typeof import('./screens/switch')>();
    return { ...real, switching: (g: Parameters<typeof real.switching>[0]) => force.switching || real.switching(g) };
});
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { DEFAULT_WRAPPER, batchOpReturnRaw, createChronikChain, encodeLink, newSecret, stampAllOpReturnRaw, stampOpReturnRaw } from '../core';
import type { Chain, DemoChain } from '../core';
import type { ChronikLike, ChronikTxLike, ChronikUtxoLike, ChronikWsConfigLike } from '../core/chain/chronik';
import { t } from '../i18n';
import { setOfferForDev } from '../wrappers';
import { boot, resetPage, type Booted } from './testkit';
import { plainGift } from '../core/testkit';

let app: Booted | null = null;
afterEach(() => {
    app?.stop();
    app = null;
    force.switching = false;
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
const shown = (a: Booted): string => {
    const copy = main(a).cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[hidden]').forEach(x => x.remove());
    return copy.textContent ?? '';
};
const wears = (): string => document.documentElement.dataset.wears ?? '';
const hex = (n: number, salt: number): string => (n * 7919 + salt).toString(16).padStart(8, '0').repeat(8);
const sats = (i: number): bigint => 5_000n + BigInt(i) * 100n;
const PRICE = 50_000n;
const maker = plainGift(new Uint8Array(16).fill(9));

describe('a paid wrapper on a link opened while its gift is empty, funded while it is looked at', () => {
    beforeEach(() => {
        resetPage('en');
        vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    });
    async function until(fn: () => boolean, ms = 20_000): Promise<void> {
        for (let waited = 0; !fn(); waited += 10) {
            if (waited > ms) throw new Error('timed out');
            await vi.advanceTimersByTimeAsync(10);
        }
    }

    /** A node 4 ms away. `fund` pays the places named in one transaction, with `head` outputs before and `tail` after. */
    function node(scripts: readonly string[], addresses: readonly string[]) {
        const utxos = new Map<string, ChronikUtxoLike[]>();
        const past = new Map<string, ChronikTxLike[]>();
        const txs = new Map<string, ChronikTxLike>();
        const sockets: { config: ChronikWsConfigLike; subs: Set<string> }[] = [];
        const ctl = { txDelay: 4, txFails: 0 };
        const count = { utxos: 0, tx: 0 };
        const later = <T>(ms: number, v: () => T): Promise<T> => new Promise((ok, no) => setTimeout(() => {
            try {
                ok(v());
            } catch (e) {
                no(e);
            }
        }, ms));
        const client: ChronikLike = {
            address: a => ({
                utxos: () => (count.utxos++, later(4, () => ({ utxos: utxos.get(a) ?? [] }))),
                history: () => later(4, () => ({ txs: past.get(a) ?? [], numTxs: (past.get(a) ?? []).length })),
            }),
            broadcastTx: async () => {
                throw new Error('not here');
            },
            tx: id => {
                count.tx++;
                return later(ctl.txDelay, () => {
                    if (ctl.txFails > 0) {
                        ctl.txFails--;
                        throw new Error('network down');
                    }
                    const tx = txs.get(id);
                    if (!tx) throw new Error(`Failed getting /tx/${id}: 404: Transaction ${id} not found in the index`);
                    return tx;
                });
            },
            ws: config => {
                const sock = { config, subs: new Set<string>() };
                sockets.push(sock);
                return { waitForOpen: async () => {}, subscribeToAddress: a => void sock.subs.add(a), close: () => void sockets.splice(sockets.indexOf(sock), 1) };
            },
        };
        let seq = 0;
        const fund = (idx: readonly number[], head: { sats: bigint; outputScript: string }[] = [], tail: { sats: bigint; outputScript: string }[] = []): string => {
            const tx: ChronikTxLike = {
                txid: hex(++seq, 7),
                isFinal: true,
                timeFirstSeen: 1_700_000_000,
                inputs: [{ prevOut: { txid: hex(seq, 9), outIdx: 0 }, outputScript: '76a914' + '00'.repeat(20) + '88ac' }],
                outputs: [...head, ...idx.map(i => ({ sats: sats(i), outputScript: scripts[i]! })), ...tail],
            };
            txs.set(tx.txid, tx);
            idx.forEach((i, o) => {
                const a = addresses[i]!;
                past.set(a, [tx, ...(past.get(a) ?? [])]);
                utxos.set(a, [{ outpoint: { txid: tx.txid, outIdx: head.length + o }, sats: sats(i), isFinal: true }]);
            });
            return tx.txid;
        };
        const tell = (txid: string): void => {
            for (const s of [...sockets]) if ([...s.subs].some(a => addresses.includes(a))) s.config.onMessage?.({ type: 'Tx', msgType: 'TX_ADDED_TO_MEMPOOL', txid } as WsMsgClient);
        };
        /** The gift at place `i` is taken: its coins are gone (its history keeps the funding). */
        const drain = (i: number): void => void utxos.set(addresses[i]!, []);
        return { client, fund, tell, ctl, count, drain };
    }

    /** A link of `N` gifts (one: a plain link) in the paid wrapper `mecha`, opened while nothing is there. */
    async function open(N: number) {
        resetPage('en');
        setOfferForDev('mecha', { sats: PRICE, payTo: maker.address });
        const secret = newSecret();
        const keys = Array.from({ length: N }, (_, i) => plainGift(secret, i));
        const n = node(
            keys.map(k => k.place.script),
            keys.map(k => k.address),
        );
        const chain: Chain = createChronikChain({ client: n.client });
        const url = encodeLink({ version: 1, secret, wrapper: 'mecha', ...(N > 1 ? { many: true } : {}), ...(N > 9 ? { count: N } : {}), ...(N > 1 ? { showAmount: true } : {}) }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(chain as unknown as DemoChain);
        const a = app;
        await until(() => shown(a).includes(t('pkg.empty')));
        await vi.advanceTimersByTimeAsync(2_000);
        // While nothing is there the default wrapper stands in: the paid one is never shown unpaid for.
        expect(wears()).toBe(DEFAULT_WRAPPER);
        return { a, n, keys };
    }
    const tap = (a: Booted): HTMLButtonElement | null => main(a).querySelector('.tap');
    const price = { sats: PRICE, outputScript: maker.place.script };
    const single = (k: ReturnType<typeof plainGift>) => ({ sats: 0n, outputScript: '6a' + stampOpReturnRaw('mecha', k.pkh) });

    it('one gift, funded with its stamp and the price: the screen wears the paid wrapper, without "reading" and with one look at the funding', async () => {
        const { a, n, keys } = await open(1);
        const u0 = n.count.utxos;
        n.tell(n.fund([0], [single(keys[0]!)], [price]));
        await until(() => tap(a) !== null);
        await until(() => wears() === 'mecha', 5_000);
        // The swap drew the gift again from what was shown: it is closed and ready, with no "reading" in between.
        // So far one read of the gift (the news) and one of the funding transaction (the question again).
        expect(tap(a)).not.toBeNull();
        expect(shown(a)).not.toContain(t('pkg.loading'));
        expect(n.count.utxos - u0).toBe(1);
        expect(n.count.tx).toBe(1);
        // The swapped screen reads the gift once more, quietly, 0.8 s later.
        await vi.advanceTimersByTimeAsync(1_000);
        expect(n.count.utxos - u0).toBe(2);
        expect(shown(a)).not.toContain(t('pkg.loading'));
        expect(tap(a)).not.toBeNull();
        await vi.advanceTimersByTimeAsync(20_000);
        expect(wears()).toBe('mecha');
        expect(n.count.tx).toBe(1);
    }, 60_000);

    it('one gift, funded with no stamp: the default wrapper stays; the funding is looked at once, and not again', async () => {
        const { a, n } = await open(1);
        n.tell(n.fund([0], [], [price]));
        await until(() => tap(a) !== null);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(wears()).toBe(DEFAULT_WRAPPER);
        // "Unpaid" of a funded gift is a verdict: one question, no retries.
        expect(n.count.tx).toBe(1);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(n.count.tx).toBe(1);
    }, 60_000);

    it('one gift, stamped but the price not paid in full: the default wrapper stays', async () => {
        const { a, n, keys } = await open(1);
        n.tell(n.fund([0], [single(keys[0]!)], [{ ...price, sats: PRICE - 1n }]));
        await until(() => tap(a) !== null);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(wears()).toBe(DEFAULT_WRAPPER);
    }, 60_000);

    it('one gift: the slide was moved (and let go) before the answer came: no swap under the person', async () => {
        const { a, n, keys } = await open(1);
        n.ctl.txDelay = 3_000;
        n.tell(n.fund([0], [single(keys[0]!)], [price]));
        await until(() => tap(a) !== null);
        const screen = tap(a)!.closest('section');
        const knob = main(a).querySelector('.invite .slide-knob') as HTMLButtonElement;
        const at = (kind: string, x: number): Event => Object.assign(new Event(kind, { bubbles: true }), { clientX: x, button: 0, pointerId: 1 });
        knob.dispatchEvent(at('pointerdown', 10));
        knob.dispatchEvent(at('pointermove', 12));
        knob.dispatchEvent(at('pointercancel', 10));
        await vi.advanceTimersByTimeAsync(30_000);
        expect(n.count.tx).toBe(1);
        expect(wears()).toBe(DEFAULT_WRAPPER);
        expect(tap(a)!.closest('section')).toBe(screen);
    }, 60_000);

    it('one gift: the first look at the funding fails ("unknown"), the retry finds the stamp; no "reading" over the gift', async () => {
        const { a, n, keys } = await open(1);
        n.ctl.txFails = 1;
        const u0 = n.count.utxos;
        n.tell(n.fund([0], [single(keys[0]!)], [price]));
        await until(() => tap(a) !== null);
        await vi.advanceTimersByTimeAsync(500);
        expect(wears()).toBe(DEFAULT_WRAPPER);
        // The first retry is 2 s after the answer: it reads the gift and its funding.
        await until(() => wears() === 'mecha', 5_000);
        expect(n.count.tx).toBe(2);
        expect(tap(a)).not.toBeNull();
        expect(shown(a)).not.toContain(t('pkg.loading'));
        // The swapped screen reads the gift once, quietly, 0.8 s later.
        const u1 = n.count.utxos;
        await vi.advanceTimersByTimeAsync(1_000);
        expect(n.count.utxos - u1).toBe(1);
        expect(shown(a)).not.toContain(t('pkg.loading'));
        expect(tap(a)).not.toBeNull();
        expect(n.count.utxos - u0).toBeGreaterThan(0);
    }, 60_000);

    it('one gift taken while its funding is asked about: the swapped screen shows it taken within a second, not funded', async () => {
        const { a, n, keys } = await open(1);
        n.ctl.txDelay = 300;
        const id = n.fund([0], [single(keys[0]!)], [price]);
        n.tell(id);
        await until(() => tap(a) !== null);
        // Taken 0.1 s after the screen showed it funded; the news of it waits in the watch's throttle when the swap comes.
        await vi.advanceTimersByTimeAsync(100);
        n.drain(0);
        n.tell(id);
        await until(() => wears() === 'mecha', 5_000);
        await vi.advanceTimersByTimeAsync(1_500);
        expect(tap(a)).toBeNull();
        expect(shown(a)).toContain(t('pkg.taken.elsewhere'));
        // The paid wrapper stays on a gift that was paid for, gone or not.
        expect(wears()).toBe('mecha');
    }, 60_000);

    it('one gift: the slide held down (not moved) when the answer comes: no swap under the thumb', async () => {
        const { a, n, keys } = await open(1);
        n.ctl.txDelay = 1_000;
        n.tell(n.fund([0], [single(keys[0]!)], [price]));
        await until(() => tap(a) !== null);
        const screen = tap(a)!.closest('section');
        const knob = main(a).querySelector('.invite .slide-knob') as HTMLButtonElement;
        const at = (kind: string, x: number): Event => Object.assign(new Event(kind, { bubbles: true }), { clientX: x, button: 0, pointerId: 1 });
        knob.dispatchEvent(at('pointerdown', 10));
        await vi.advanceTimersByTimeAsync(3_000);
        expect(n.count.tx).toBe(1);
        expect(wears()).toBe(DEFAULT_WRAPPER);
        expect(tap(a)!.closest('section')).toBe(screen);
        knob.dispatchEvent(at('pointercancel', 10));
    }, 60_000);

    it('9 gifts shared: another gift being taken home for the person when the answer comes: no swap', async () => {
        const { a, n, keys } = await open(9);
        n.ctl.txDelay = 1_000;
        n.tell(n.fund(keys.map((_, i) => i), [{ sats: 0n, outputScript: '6a' + batchOpReturnRaw('mecha', keys.map(k => k.pkh)) }], [price]));
        await until(() => tap(a) !== null);
        const screen = tap(a)!.closest('section');
        force.switching = true;
        await vi.advanceTimersByTimeAsync(3_000);
        expect(wears()).toBe(DEFAULT_WRAPPER);
        expect(tap(a)!.closest('section')).toBe(screen);
    }, 60_000);

    it('9 gifts shared, a batch stamp naming them all: the gift on screen wears the paid wrapper once funded', async () => {
        const { a, n, keys } = await open(9);
        const u0 = n.count.utxos;
        n.tell(n.fund(keys.map((_, i) => i), [{ sats: 0n, outputScript: '6a' + batchOpReturnRaw('mecha', keys.map(k => k.pkh)) }], [price]));
        await until(() => tap(a) !== null);
        await until(() => wears() === 'mecha', 5_000);
        expect(n.count.tx).toBe(1);
        const after = n.count.utxos - u0;
        await vi.advanceTimersByTimeAsync(30_000);
        expect(wears()).toBe('mecha');
        console.log(`[paid-empty] 9 gifts: gift reads from the news to the swap ${after}`);
    }, 60_000);

    it('9 gifts shared, funded with no stamp: the default wrapper stays', async () => {
        const { a, n, keys } = await open(9);
        n.tell(n.fund(keys.map((_, i) => i), [], [price]));
        await until(() => tap(a) !== null);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(wears()).toBe(DEFAULT_WRAPPER);
    }, 60_000);

    it('100 gifts shared, only the gift on screen funded with a stamp for all (the choice settles on it): the paid wrapper', async () => {
        const { a, n } = await open(100);
        n.tell(n.fund([0], [{ sats: 0n, outputScript: '6a' + stampAllOpReturnRaw('mecha') }], [price]));
        await until(() => tap(a) !== null);
        await until(() => wears() === 'mecha', 10_000);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(wears()).toBe('mecha');
        expect(tap(a)).not.toBeNull();
    }, 60_000);

    it('100 gifts shared, all funded with a stamp for all: whichever gift opens wears the paid wrapper; one look more at most', async () => {
        const { a, n } = await open(100);
        const outs = Array.from({ length: 100 }, (_, i) => i);
        n.tell(n.fund(outs, [{ sats: 0n, outputScript: '6a' + stampAllOpReturnRaw('mecha') }], [price]));
        await until(() => tap(a) !== null);
        await until(() => wears() === 'mecha', 10_000);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(wears()).toBe('mecha');
        // Before this change the same run asked twice (the gift chosen asks its own); the gift that stood in may ask
        // once more, no further.
        expect(n.count.tx).toBeLessThanOrEqual(3);
    }, 60_000);

    it('100 gifts shared, funded with no stamp: the default wrapper stays', async () => {
        const { a, n } = await open(100);
        n.tell(n.fund(Array.from({ length: 100 }, (_, i) => i), [], [price]));
        await until(() => tap(a) !== null);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(wears()).toBe(DEFAULT_WRAPPER);
    }, 60_000);
});
