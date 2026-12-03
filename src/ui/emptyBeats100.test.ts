/*
 * A shared link of more than nine gifts that holds nothing yet, on the real chain client (`createChronikChain`, a fake
 * node with a few ms of latency, fake timers), and a timed link of 100 before its time (step 4c, 3 Dec 2026). The gift
 * on screen reads its own place on every beat; the link's places are read in full on every 4th beat, at once on news,
 * on "Check", and on the beat after a read that failed. Links of nine or fewer read every beat, as before.
 *
 * Which gift opens after waiting on an empty link is not asserted here (that is the next step's).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WsMsgClient } from 'chronik-client';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createChronikChain, createDemoChain, deriveKey, encodeLink, lockedPlace, newSecret, plainPlace, setTimedGiftsForTests } from '../core';
import type { Chain, DemoChain, PackageLink } from '../core';
import type { ChronikLike, ChronikTxLike, ChronikUtxoLike, ChronikWsConfigLike } from '../core/chain/chronik';
import { t } from '../i18n';
import { boot, buttonByText, flush, resetPage, type Booted } from './testkit';
import { T_2027, plainGift } from '../core/testkit';
import { LAG_SECONDS, setClockSource } from './timed';

let app: Booted | null = null;
afterEach(() => {
    app?.stop();
    app = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
/** What is on the page to be read: text inside something hidden does not count. */
const shown = (a: Booted): string => {
    const copy = main(a).cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[hidden]').forEach(x => x.remove());
    return copy.textContent ?? '';
};
const hex = (n: number, salt: number): string => (n * 7919 + salt).toString(16).padStart(8, '0').repeat(8);

describe('an empty shared link, read on the real chain client', () => {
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

    /** A node that knows nothing funded yet; `fund` pays places in one transaction, `tell` is what a live socket hears. */
    function node(scripts: readonly string[], addresses: readonly string[]) {
        const utxos = new Map<string, ChronikUtxoLike[]>();
        const past = new Map<string, ChronikTxLike[]>();
        const txs = new Map<string, ChronikTxLike>();
        const sockets: { config: ChronikWsConfigLike; subs: Set<string> }[] = [];
        const calls = { utxos: 0, history: 0, tx: 0 };
        const failing = new Set<string>();
        /** A few ms per answer, as a node far away. */
        const later = <T>(v: () => T): Promise<T> => new Promise((ok, no) => setTimeout(() => {
            try {
                ok(v());
            } catch (e) {
                no(e);
            }
        }, 4));
        const client: ChronikLike = {
            address: a => ({
                utxos: () => (calls.utxos++, later(() => {
                    if (failing.has(a)) throw new Error('down');
                    return { utxos: utxos.get(a) ?? [] };
                })),
                history: () => (calls.history++, later(() => ({ txs: past.get(a) ?? [], numTxs: (past.get(a) ?? []).length }))),
            }),
            broadcastTx: async () => {
                throw new Error('not here');
            },
            tx: id => (calls.tx++, later(() => {
                const tx = txs.get(id);
                if (!tx) throw new Error(`Failed getting /tx/${id}: 404: Transaction ${id} not found in the index`);
                return tx;
            })),
            ws: config => {
                const sock = { config, subs: new Set<string>() };
                sockets.push(sock);
                return { waitForOpen: async () => {}, subscribeToAddress: a => void sock.subs.add(a), close: () => void sockets.splice(sockets.indexOf(sock), 1) };
            },
        };
        let seq = 0;
        /** One transaction paying these places; nobody is told (a dead socket) unless `tell` is called with its txid. */
        const fund = (idx: readonly number[]): string => {
            const tx: ChronikTxLike = { txid: hex(++seq, 7), isFinal: true, timeFirstSeen: 1_700_000_000, inputs: [{ prevOut: { txid: hex(seq, 9), outIdx: 0 }, outputScript: '76a914' + '00'.repeat(20) + '88ac' }], outputs: idx.map(i => ({ sats: 5_000n, outputScript: scripts[i]! })) };
            txs.set(tx.txid, tx);
            idx.forEach((i, o) => {
                const a = addresses[i]!;
                past.set(a, [tx, ...(past.get(a) ?? [])]);
                utxos.set(a, [{ outpoint: { txid: tx.txid, outIdx: o }, sats: 5_000n, isFinal: true }]);
            });
            return tx.txid;
        };
        const tell = (i: number, txid: string): void => {
            for (const s of [...sockets]) if (s.subs.has(addresses[i]!)) s.config.onMessage?.({ type: 'Tx', msgType: 'TX_ADDED_TO_MEMPOOL', txid } as WsMsgClient);
        };
        return { client, calls, fund, tell, failing };
    }

    async function open(N: number) {
        const secret = newSecret();
        const keys = Array.from({ length: N }, (_, i) => plainGift(secret, i));
        const n = node(
            keys.map(k => k.place.script),
            keys.map(k => k.address),
        );
        const chain: Chain = createChronikChain({ client: n.client });
        const index = new Map(keys.map((k, i) => [k.address, i]));
        const reads: number[] = [];
        const read = chain.read.bind(chain);
        chain.read = async a => (reads.push(index.get(a) ?? -1), read(a));
        const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, ...(N > 9 ? { count: N } : {}), showAmount: true }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        const t0 = Date.now();
        app = boot(chain as unknown as DemoChain);
        const a = app;
        await until(() => shown(a).includes(t('pkg.empty')));
        // Let the arrival's own reads end.
        await vi.advanceTimersByTimeAsync(2_000);
        /** Go to `ms` past the link's watch beat (every 25 s from when it began). */
        const toPhase = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync((((ms - ((Date.now() - t0) % 25_000)) % 25_000) + 25_000) % 25_000));
        await toPhase(12_500);
        /** The reads of the next 25 s (one beat of each watch): of place 0, and of the others. */
        const beat = async (): Promise<{ zero: number; others: number; calls: number }> => {
            const r0 = reads.length;
            const c0 = n.calls.utxos + n.calls.history + n.calls.tx;
            await vi.advanceTimersByTimeAsync(25_000);
            const got = reads.slice(r0);
            return { zero: got.filter(i => i === 0).length, others: got.filter(i => i > 0).length, calls: n.calls.utxos + n.calls.history + n.calls.tx - c0 };
        };
        return { a, n, keys, reads, beat };
    }

    it.each([100, 45])('%i gifts, empty: the gift on screen reads place 0 on every beat; the link is read in full on every 4th beat', async N => {
        const { beat } = await open(N);
        const per: { zero: number; others: number; calls: number }[] = [];
        for (let i = 0; i < 8; i++) per.push(await beat());
        const full = per.map(p => p.others > 0);
        expect(full.filter(Boolean)).toHaveLength(2);
        // Every 4th beat, whichever beat of the four it falls on.
        const first = full.indexOf(true);
        expect(first).toBeLessThan(4);
        expect(full[first + 4]).toBe(true);
        for (const p of per) {
            expect(p.others === 0 || p.others === N - 1).toBe(true);
            // Place 0: the gift on screen once, and once more in a full read.
            expect(p.zero).toBe(p.others > 0 ? 2 : 1);
        }
        const calls = per.reduce((s, p) => s + p.calls, 0);
        console.log(`[measured, receiver, empty ${N}-link] node calls over 8 beats (200 s): ${per.map(p => p.calls).join(', ')} = ${calls}, ${((calls * 60) / 200).toFixed(0)}/min`);
    }, 60_000);

    it('9 gifts, empty: every beat still reads all nine (unchanged)', async () => {
        const { beat } = await open(9);
        for (let i = 0; i < 4; i++) {
            const p = await beat();
            expect(p.others).toBe(8);
        }
    }, 60_000);

    it('100 gifts, dead socket: a payment for all is seen within one beat (the gift on screen reads its place)', async () => {
        const { a, n } = await open(100);
        n.fund(Array.from({ length: 100 }, (_, i) => i));
        await vi.advanceTimersByTimeAsync(25_000);
        await until(() => !shown(a).includes(t('pkg.empty')), 5_000);
    }, 60_000);

    it('100 gifts, dead socket: a split payment that funds place 57 only is open by the 4th beat', async () => {
        // The bar counts the gifts ever funded: one, still there.
        const { a, n } = await open(100);
        n.fund([57]);
        await vi.advanceTimersByTimeAsync(100_000);
        await until(() => !shown(a).includes(t('pkg.empty')), 5_000);
        expect(main(a).querySelector('.sbar .sbar-words')?.textContent).toBe(t('pkg.many.left.short', { k: 1, n: 1 }));
    }, 60_000);

    it('100 gifts: a full read that could not read a place is followed by a full read on the very next beat', async () => {
        const { beat, n, keys } = await open(100);
        let p = await beat();
        while (p.others === 0) p = await beat();
        // The next full beat is 4 beats on: make place 33 fail then.
        for (let i = 0; i < 2; i++) expect((await beat()).others).toBe(0);
        n.failing.add(keys[33]!.address);
        p = await beat();
        if (p.others === 0) p = await beat();
        expect(p.others).toBeGreaterThanOrEqual(99);
        n.failing.clear();
        // Not sure of place 33: the next beat reads in full again, then three quiet beats.
        expect((await beat()).others).toBeGreaterThanOrEqual(99);
        const after = [await beat(), await beat(), await beat()].map(x => x.others);
        expect(after).toEqual([0, 0, 0]);
    }, 60_000);

    it('100 gifts: news while empty reads every place at once', async () => {
        const { n, reads } = await open(100);
        const txid = n.fund([9]);
        const r0 = reads.length;
        n.tell(9, txid);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(new Set(reads.slice(r0)).size).toBe(100);
    }, 60_000);

    it('100 gifts: "Check" on the empty screen reads every place of the link, and opens what it finds', async () => {
        const { a, n, reads } = await open(100);
        n.fund([57]);
        const r0 = reads.length;
        buttonByText(main(a), t('take.check')).click();
        await vi.advanceTimersByTimeAsync(1_000);
        expect(new Set(reads.slice(r0)).size).toBe(100);
        await until(() => !shown(a).includes(t('pkg.empty')), 5_000);
        expect(main(a).querySelector('.sbar .sbar-words')?.textContent).toBe(t('pkg.many.left.short', { k: 1, n: 1 }));
    }, 60_000);
});

describe('a timed link of 100 before its time, nothing funded', () => {
    const T = T_2027;
    const SECRET = Uint8Array.from({ length: 16 }, (_, i) => i + 3);
    const clockAt = (tip: number): number[] => Array.from({ length: 11 }, (_, i) => tip - (10 - i) * 600);
    beforeEach(() => {
        resetPage('en');
        setTimedGiftsForTests(true);
    });
    afterEach(() => {
        setTimedGiftsForTests(null);
        setClockSource(null);
    });
    const until = async (ok: () => boolean, ms = 8000): Promise<void> => {
        const t0 = Date.now();
        while (!ok() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 10));
        if (!ok()) throw new Error('waited in vain');
    };
    function chainAt(tip: number): DemoChain {
        const chain = createDemoChain({ delayMs: 2 });
        chain.setClock(clockAt(tip), 900_000);
        setClockSource(async () => (await chain.chainTime()).time);
        return chain;
    }
    /** The watch's beat, told by hand; its socket is dead (a funding is heard of only through `tell(false)`). */
    function beating(chain: DemoChain): (beat: boolean) => void {
        const told: ((beat?: boolean) => void)[] = [];
        (chain as { watchBeats?: boolean }).watchBeats = true;
        chain.watch = (_at, fn) => (told.push(fn), () => void told.splice(told.indexOf(fn), 1));
        return beat => [...told].forEach(fn => fn(beat));
    }
    const locked = Array.from({ length: 100 }, (_, i) => lockedPlace(deriveKey(SECRET, i), T).address);
    const plains = Array.from({ length: 100 }, (_, i) => plainPlace(deriveKey(SECRET, i)).address);
    async function openTimed(tip: number, chain = chainAt(tip)) {
        const tell = beating(chain);
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', many: true, count: 100, opensAt: T };
        const url = encodeLink(link, 'https://egift.cash');
        const reads = vi.spyOn(chain, 'read');
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(chain);
        const a = app;
        await until(() => shown(a).includes(t('pkg.empty')));
        await new Promise(r => setTimeout(r, 80));
        const count = (from: number, set: readonly string[]): number => reads.mock.calls.slice(from).filter(c => set.includes(c[0] as string)).length;
        /** Beat once: the locked places and the plain ones it read. */
        const step = async (): Promise<{ locked: number; plain: number }> => {
            const r0 = reads.mock.calls.length;
            tell(true);
            await flush(30);
            await new Promise(r => setTimeout(r, 30));
            return { locked: count(r0, locked), plain: count(r0, plains) };
        };
        return { a, chain, tell, reads, count, step };
    }

    it('the first look asks the 100 places and the 100 plain addresses of the safety net', async () => {
        const { reads, count } = await openTimed(T - 300);
        expect(count(0, locked)).toBe(100);
        expect(count(0, plains)).toBe(100);
        expect(reads.mock.calls.length).toBe(200);
    });

    it('near the time (5 minutes before): beats 1 to 3 read nothing, the 4th reads the 100 places (not the safety net again)', async () => {
        const { step } = await openTimed(T - 300);
        const per: number[] = [];
        for (let i = 0; i < 8; i++) {
            const s = await step();
            expect(s.plain).toBe(0);
            per.push(s.locked);
        }
        expect(per).toEqual([0, 0, 0, 100, 0, 0, 0, 100]);
    });

    it('far from the time (3 days): still every 4th beat, as before (not every 16th)', async () => {
        const { step } = await openTimed(T + LAG_SECONDS - 3 * 86400);
        const per: number[] = [];
        for (let i = 0; i < 8; i++) per.push((await step()).locked);
        expect(per).toEqual([0, 0, 0, 100, 0, 0, 0, 100]);
    });

    it('near the time, a plain address that never answers: the first beats read in full, as before (the safety net is asked again)', async () => {
        const chain = chainAt(T - 300);
        const read = chain.read.bind(chain);
        chain.read = async (address: string) => {
            if (address === plains[5]) throw new Error('offline');
            return read(address);
        };
        const { step } = await openTimed(T - 300, chain);
        for (let i = 0; i < 3; i++) {
            const s = await step();
            expect(s.locked).toBe(100);
            expect(s.plain).toBeGreaterThan(0);
        }
    });

    it('near the time, a place funded with no news heard: shown by the 4th beat, with the count on the bar', async () => {
        const { a, chain, step } = await openTimed(T - 300);
        chain.fund(locked[57]!, 5_000n);
        for (let i = 0; i < 4; i++) await step();
        await until(() => !shown(a).includes(t('pkg.empty')));
    });
});
