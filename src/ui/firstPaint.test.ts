/*
 * The first paint of a large link on a slow node (3 Dec 2026): every node call takes 250 ms, as a phone far from the
 * node may see. The real chain client (`createChronikChain`) against a fake node, on fake timers.
 *
 * - A stray browser event at load (the first `pageshow`, a "visible" never hidden) is not a return: it reads nothing.
 * - A timed link of 100 is read once at load: the bar says "at least" at the first gift read, the paid wrapper is
 *   asked for right after place 0 is read and worn where it stands (the page is not drawn again), and the exact count
 *   comes when every place is read. News during the look re-reads only what was read before it; the count never
 *   goes back.
 * - Untimed shared links, the riddle page's count and a single gift: one read per place at load.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WsMsgClient } from 'chronik-client';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
// The wrapper's verdict: asked of the node (one `/tx`), always "paid". Its own rules are tested elsewhere.
vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    return {
        ...real,
        entitlement: async (p: { chain: { detail?: (id: string) => Promise<unknown> }; coins: readonly { txid: string }[] }) => {
            await p.chain.detail!(p.coins[0]!.txid);
            return 'paid';
        },
    };
});

import { createChronikChain, deriveKey, encodeLink, lockedPlace, placeOfHash, plainPlace, setTimedGiftsForTests } from '../core';
import type { Chain, DemoChain, PackageLink } from '../core';
import type { ChronikLike, ChronikTxLike, ChronikUtxoLike, ChronikWsConfigLike } from '../core/chain/chronik';
import { boot, resetPage, type Booted } from './testkit';
import { forgetClock, setClockSource, timedWatch } from './timed';

const LAT = 250;
let app: Booted | null = null;
const setVis = (v: 'hidden' | 'visible'): void => void Object.defineProperty(document, 'visibilityState', { configurable: true, value: v });
afterEach(() => {
    app?.stop();
    app = null;
    setVis('visible');
    vi.useRealTimers();
    setTimedGiftsForTests(null);
    setClockSource(null);
});
const hex = (n: number, salt: number): string => (n * 7919 + salt).toString(16).padStart(8, '0').repeat(8);
const firstNum = (s: string): number | null => {
    const m = /\d+/.exec(s);
    return m ? Number(m[0]) : null;
};

interface Run {
    /** Reads per address, in place order. */
    reads: number[];
    calls: { utxos: number; tx: number; info: number };
    /** When things happened, in ms from the start. */
    at: { least?: number; exact?: number; tx?: number; dressed?: number; info: number[] };
    /** Every text the bar showed, in order. */
    bar: string[];
    /** Changes of the bar's live sentence (what a screen reader hears). */
    said: number;
    /** The section of the screen was never replaced. */
    sameSection: boolean;
    /** The plate (the wrapper on stage) was replaced in place. */
    plateSwapped: boolean;
}

/**
 * Open `link` on a node where each of `places` holds a funded gift (all paid by one transaction), and watch for
 * `ms`. `events`: what the browser does meanwhile, by time. `fail`: addresses whose first reads fail.
 */
async function open(
    link: PackageLink,
    places: readonly { address: string; script: string }[],
    ms: number,
    events: [number, () => void][] = [],
    fail: Map<string, number> = new Map(),
): Promise<Run> {
    const nowS = Math.floor(Date.now() / 1000);
    const idx = new Map(places.map((p, i) => [p.address, i]));
    const t0 = Date.now();
    const at = (): number => Date.now() - t0;
    const per = new Map<string, number>();
    const calls = { utxos: 0, tx: 0, info: 0 };
    const run: Run = { reads: [], calls, at: { info: [] }, bar: [], said: 0, sameSection: true, plateSwapped: false };
    const later = <T>(v: () => T): Promise<T> =>
        new Promise((ok, no) =>
            setTimeout(() => {
                try {
                    ok(v());
                } catch (e) {
                    no(e);
                }
            }, LAT),
        );
    const tx: ChronikTxLike = {
        txid: hex(1, 7),
        isFinal: true,
        timeFirstSeen: nowS - 3600,
        inputs: [{ prevOut: { txid: hex(1, 9), outIdx: 0 }, outputScript: '76a914' + '00'.repeat(20) + '88ac' }],
        outputs: places.map(p => ({ sats: 10_000_00n, outputScript: p.script })),
    };
    const sockets: { config: ChronikWsConfigLike; subs: string[] }[] = [];
    const client: ChronikLike = {
        address: a => ({
            utxos: () => {
                calls.utxos++;
                per.set(a, (per.get(a) ?? 0) + 1);
                const left = fail.get(a) ?? 0;
                if (left > 0) fail.set(a, left - 1);
                return later(() => {
                    if (left > 0) throw new Error('Failed getting /address: 500');
                    return { utxos: [{ outpoint: { txid: tx.txid, outIdx: idx.get(a) ?? 0 }, sats: 10_000_00n, isFinal: true, blockHeight: 900_000 } as ChronikUtxoLike] };
                });
            },
            history: () => later(() => ({ txs: [tx], numTxs: 1 })),
        }),
        broadcastTx: async () => {
            throw new Error('no');
        },
        tx: () => {
            calls.tx++;
            run.at.tx ??= at();
            return later(() => tx);
        },
        blockchainInfo: () => {
            calls.info++;
            run.at.info.push(at());
            return later(() => ({ tipHeight: 900_000 }));
        },
        blocks: (s, e) => later(() => Array.from({ length: e - s + 1 }, (_, i) => ({ height: s + i, timestamp: nowS - (e - s - i) * 600 }))),
        ws: config => {
            const sock = { config, subs: [] as string[] };
            sockets.push(sock);
            return { waitForOpen: async () => {}, subscribeToAddress: (x: string) => void sock.subs.push(x), subscribeToBlocks: () => {}, close: () => {} };
        },
    };
    const chain: Chain = createChronikChain({ client });
    setClockSource(async () => nowS);
    const url = encodeLink(link, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    app = boot(chain as unknown as DemoChain);
    const a = app;
    const words = (): string => a.root.querySelector('main .sbar .sbar-words')?.textContent ?? '';
    const say = (): string => a.root.querySelector('main .sbar-say')?.textContent ?? '';
    const section = a.root.querySelector('main section');
    const plate0 = a.root.querySelector('main figure.plate');
    let lastWords = '';
    let lastSay = say();
    const todo = [...events];
    (globalThis as { __news?: (txid: string) => void }).__news = (txid: string) => {
        const s = sockets.find(x => x.subs.length > 0)!;
        s.config.onMessage?.({ type: 'Tx', msgType: 'TX_ADDED_TO_MEMPOOL', txid } as unknown as WsMsgClient);
    };
    for (let t = 0; t < ms; t += 10) {
        await vi.advanceTimersByTimeAsync(10);
        while (todo.length > 0 && at() >= todo[0]![0]) todo.shift()![1]();
        const w = words();
        if (w !== lastWords) {
            lastWords = w;
            if (w !== '') run.bar.push(w);
            if (/at least/.test(w)) run.at.least ??= at();
            else if (/\d/.test(w) && run.at.least !== undefined) run.at.exact ??= at();
        }
        const s = say();
        if (s !== lastSay) {
            lastSay = s;
            run.said++;
        }
        if (a.root.querySelector('main section') !== section) run.sameSection = false;
        const pl = a.root.querySelector('main figure.plate');
        if (pl !== plate0 && pl !== null && run.at.dressed === undefined) {
            run.at.dressed = at();
            run.plateSwapped = section?.contains(pl) === true;
        }
    }
    run.reads = places.map(p => per.get(p.address) ?? 0);
    return run;
}

/** The numbers the bar showed, in order: never smaller than the one before. */
const neverBack = (bar: readonly string[]): boolean => {
    const ns = bar.map(firstNum).filter((n): n is number => n !== null);
    return ns.every((n, i) => i === 0 || n >= ns[i - 1]!);
};
const noLeastAfterExact = (bar: readonly string[]): boolean => {
    const firstExact = bar.findIndex(w => /\d/.test(w) && !/at least/.test(w));
    return firstExact < 0 || !bar.slice(firstExact).some(w => /at least/.test(w));
};
const pageshow = (persisted = false) => (): void => {
    const e = new Event('pageshow');
    Object.defineProperty(e, 'persisted', { value: persisted });
    window.dispatchEvent(e);
};
const stray = (): void => void document.dispatchEvent(new Event('visibilitychange'));

describe('the first paint of a large link on a node 250 ms away', () => {
    beforeEach(() => {
        resetPage('en');
        forgetClock();
        setTimedGiftsForTests(true);
        vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    });
    const timed100 = (): { link: PackageLink; places: { address: string; script: string }[] } => {
        const secret = crypto.getRandomValues(new Uint8Array(16));
        const nowS = Math.floor(Date.now() / 1000);
        const T = Math.floor((nowS + 8 * 3600) / 60) * 60;
        return {
            link: { version: 1, secret, wrapper: 'terminal', many: true, count: 100, opensAt: T, showAmount: true },
            places: Array.from({ length: 100 }, (_, i) => lockedPlace(deriveKey(secret, i), T)),
        };
    };

    it('timed, 100 gifts, paid wrapper, a first-load pageshow and a stray "visible": each place read once, "at least" at the first read, the wrapper right after place 0, exact at the end', async () => {
        const { link, places } = timed100();
        const r = await open(link, places, 20_000, [
            [35, pageshow()],
            [40, stray],
        ]);
        console.log(`[firstPaint] timed 100 @${LAT} ms: at least ${r.at.least} ms, /tx ${r.at.tx} ms, wrapper ${r.at.dressed} ms, exact ${r.at.exact} ms; utxos ${r.calls.utxos}, info ${r.calls.info}, live-region changes ${r.said}`);
        expect(r.reads.every(n => n === 1)).toBe(true);
        expect(r.calls.utxos).toBe(100);
        expect(r.calls.info).toBe(1);
        // "At least" with the first read (one node call), the /tx asked right after place 0's read.
        expect(r.at.least).toBeLessThanOrEqual(LAT + 20);
        expect(r.at.tx).toBeLessThanOrEqual(LAT + 20);
        // The paid wrapper put on where the default one stood: the screen was not drawn again.
        expect(r.at.dressed).toBeLessThanOrEqual(2 * LAT + 50);
        expect(r.plateSwapped).toBe(true);
        expect(r.sameSection).toBe(true);
        expect(r.calls.tx).toBe(1);
        // Exact once all 100 are read (34 rounds of 3), and nothing read after.
        expect(r.at.exact).toBeGreaterThanOrEqual(34 * LAT);
        expect(r.at.exact).toBeLessThanOrEqual(34 * LAT + 100);
        expect(r.bar.at(-1)).not.toMatch(/at least/);
        expect(firstNum(r.bar.at(-1)!)).toBe(100);
        expect(neverBack(r.bar)).toBe(true);
        expect(noLeastAfterExact(r.bar)).toBe(true);
        // At most one update every 3 s while reading (the first, then 3 s apart), then the exact count: 1 + 2 + 1.
        expect(r.bar.filter(w => /at least/.test(w)).length).toBeLessThanOrEqual(4);
    }, 60_000);

    it('timed, 100 gifts: news during the look re-reads only the places read before it, after the look; the count never goes back', async () => {
        const { link, places } = timed100();
        const r = await open(link, places, 22_000, [[1_000, () => (globalThis as unknown as { __news: (t: string) => void }).__news(hex(5, 5))]]);
        console.log(`[firstPaint] timed 100, news at 1 s: utxos ${r.calls.utxos}, reads ${r.reads.join('')}, bar ${JSON.stringify(r.bar)}, live-region changes ${r.said}`);
        // The news at 1 s and its follow-ups (a link of more than nine: 2 s and 8 s after it, so at 3 s and 9 s). The
        // ones at 1 s and 3 s come during the full look: the places begun by then (about 3 per 250 ms, so the first
        // ~39) are read again in one narrow look after it (8.5 s on). The one at 9 s comes during that narrow look:
        // the full look read the other places before it, so every place is read once more, in one full pass.
        const begunBy3s = (3_000 / LAT + 1) * 3;
        expect(r.reads.slice(begunBy3s).every(n => n === 2)).toBe(true);
        expect(r.reads.slice(0, 30).every(n => n === 3)).toBe(true);
        expect(r.calls.utxos).toBeLessThanOrEqual(200 + begunBy3s);
        expect(neverBack(r.bar)).toBe(true);
        expect(noLeastAfterExact(r.bar)).toBe(true);
        // The later passes say nothing new: "at least" three times on the first look, then the exact count, once.
        expect(r.said).toBeLessThanOrEqual(4);
        expect(r.sameSection).toBe(true);
    }, 60_000);

    it('timed, 100 gifts: a return during the narrow pass re-reads every place, once', async () => {
        const { link, places } = timed100();
        const back = (): void => {
            setVis('hidden');
            stray();
            setVis('visible');
            stray();
        };
        // A return at 1 s (during the full look): the places begun by then are owed. Another at 9 s, while the
        // narrow pass of those runs: the places the full look read between 1 s and 8.5 s are stale too.
        const r = await open(link, places, 22_000, [
            [1_000, back],
            [9_000, back],
        ]);
        console.log(`[firstPaint] timed 100, returns at 1 s and 9 s: utxos ${r.calls.utxos}, reads ${r.reads.join('')}`);
        const begunBy1s = (1_000 / LAT + 1) * 3;
        expect(r.reads.slice(0, begunBy1s - 3).every(n => n === 3)).toBe(true);
        expect(r.reads.slice(begunBy1s).every(n => n === 2)).toBe(true);
        expect(r.calls.utxos).toBeLessThanOrEqual(200 + begunBy1s);
        expect(neverBack(r.bar)).toBe(true);
        expect(noLeastAfterExact(r.bar)).toBe(true);
    }, 60_000);

    it('timed, 100 gifts: the count never goes back when a place keeps failing (later looks keep the last count until their own)', async () => {
        const { link, places } = timed100();
        const r = await open(link, places, 45_000, [], new Map([[places[50]!.address, 1_000_000]]));
        console.log(`[firstPaint] timed 100, place 50 always failing, 45 s: utxos ${r.calls.utxos}, bar ${JSON.stringify(r.bar)}, live-region changes ${r.said}`);
        // A second full look ran (the beat at 25 s reads a link with a place unread).
        expect(r.reads[0]).toBeGreaterThanOrEqual(2);
        expect(neverBack(r.bar)).toBe(true);
        expect(r.bar.at(-1)).toMatch(/at least 99/);
        // "at least" 1, ~36, ~70 and 99 on the first look; nothing new after.
        expect(r.bar.length).toBeLessThanOrEqual(4);
        expect(r.said).toBeLessThanOrEqual(4);
    }, 60_000);

    it('timed, 100 gifts: place 0 cannot be read: the wrapper is asked for after the whole look, for place 1 (the fallback)', async () => {
        const { link, places } = timed100();
        const r = await open(link, places, 12_000, [], new Map([[places[0]!.address, 2]]));
        console.log(`[firstPaint] timed 100, place 0 failing: /tx ${r.at.tx} ms, wrapper ${r.at.dressed} ms`);
        expect(r.at.tx).toBeGreaterThanOrEqual(34 * LAT);
        expect(r.at.dressed).toBeDefined();
        expect(r.plateSwapped).toBe(true);
        expect(r.sameSection).toBe(true);
        // Place 0 unread: the bar stays "at least", by today's rule; the others were read once.
        expect(r.bar.at(-1)).toMatch(/at least 99/);
        expect(r.reads.slice(1).every(n => n === 1)).toBe(true);
    }, 60_000);

    it('a tab opened in the background: read at load, and once more on its first view (places, and the chain clock once)', async () => {
        const { link, places } = timed100();
        setVis('hidden');
        const r = await open(link, places, 20_000, [
            [9_000, () => (setVis('visible'), stray())],
            [9_005, pageshow()],
        ]);
        console.log(`[firstPaint] background tab shown at 9 s: utxos ${r.calls.utxos}, info at ${JSON.stringify(r.at.info)}`);
        expect(r.reads.every(n => n === 2)).toBe(true);
        // The clock: at load, and once on the first view (the block ticks; the countdown does not ask on its own).
        expect(r.calls.info).toBe(2);
        expect(r.at.info[1]).toBeGreaterThanOrEqual(9_000);
        expect(neverBack(r.bar)).toBe(true);
    }, 60_000);

    it('untimed shared link of 100 with a stray "visible" and a first-load pageshow: no place read twice before the gift opens', async () => {
        const secret = crypto.getRandomValues(new Uint8Array(16));
        const places = Array.from({ length: 100 }, (_, i) => plainPlace(deriveKey(secret, i)));
        const r = await open({ version: 1, secret, wrapper: 'signal', many: true, count: 100 }, places, 12_000, [
            [35, stray],
            [40, pageshow()],
        ]);
        const twice = r.reads.filter(n => n > 1).length;
        console.log(`[firstPaint] shared 100: utxos ${r.calls.utxos}, read more than once ${twice}`);
        // The gift opened reads its own place once more on its screen: at most that one.
        expect(twice).toBeLessThanOrEqual(1);
        expect(r.calls.utxos).toBeLessThanOrEqual(101);
    }, 60_000);

    it('riddle shared link of 9 (its count): a first-load pageshow and a stray "visible" read nothing more', async () => {
        const secret = crypto.getRandomValues(new Uint8Array(16));
        const spots = Array.from({ length: 9 }, (_, i) => new Uint8Array(20).fill(i + 1));
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', riddle: 'Your word?', many: true, spots };
        const places = spots.map(s => placeOfHash(link, s));
        const r = await open(link, places, 6_000, [
            [35, pageshow()],
            [40, stray],
        ]);
        console.log(`[firstPaint] riddle 9: reads ${JSON.stringify(r.reads)}, bar ${JSON.stringify(r.bar)}`);
        expect(r.reads.every(n => n === 1)).toBe(true);
        expect(noLeastAfterExact(r.bar)).toBe(true);
    }, 60_000);

    it('riddle shared link of 9, one spot always failing: later counts keep the last count until their own (never back to 1)', async () => {
        const secret = crypto.getRandomValues(new Uint8Array(16));
        const spots = Array.from({ length: 9 }, (_, i) => new Uint8Array(20).fill(i + 1));
        const link: PackageLink = { version: 1, secret, wrapper: 'signal', riddle: 'Your word?', many: true, spots };
        const places = spots.map(s => placeOfHash(link, s));
        const r = await open(link, places, 60_000, [], new Map([[places[4]!.address, 1_000_000]]));
        console.log(`[firstPaint] riddle 9, spot 4 always failing, 60 s: reads ${JSON.stringify(r.reads)}, bar ${JSON.stringify(r.bar)}, live-region changes ${r.said}`);
        expect(r.reads[0]).toBeGreaterThanOrEqual(2);
        expect(neverBack(r.bar)).toBe(true);
        expect(r.bar.at(-1)).toMatch(/at least 8/);
        expect(r.bar.filter(w => /at least 1$/.test(w)).length).toBeLessThanOrEqual(1);
    }, 60_000);

    it('a single timed gift with a first-load pageshow and a stray "visible": one read at load, one clock read', async () => {
        const secret = crypto.getRandomValues(new Uint8Array(16));
        const nowS = Math.floor(Date.now() / 1000);
        const T = Math.floor((nowS + 8 * 3600) / 60) * 60;
        const places = [lockedPlace(deriveKey(secret), T)];
        const r = await open({ version: 1, secret, wrapper: 'signal', opensAt: T }, places, 6_000, [
            [35, pageshow()],
            [40, stray],
        ]);
        expect(r.reads).toEqual([1]);
        expect(r.calls.info).toBe(1);
    }, 60_000);
});

describe("the countdown's own reads of the chain's clock (timed.ts)", () => {
    beforeEach(() => {
        resetPage('en');
        forgetClock();
        setClockSource(async () => Math.floor(Date.now() / 1000));
    });
    const T = Math.floor(Date.now() / 1000) + 8 * 3600;
    const clock = (): Promise<{ height: number; time: number; times: number[] }> => {
        const now = Math.floor(Date.now() / 1000);
        return Promise.resolve({ height: 900_000, time: now, times: Array.from({ length: 11 }, (_, i) => now - (10 - i) * 600) });
    };
    const hide = (): void => (setVis('hidden'), stray());
    const show = (): void => (setVis('visible'), stray());
    const settle = async (): Promise<void> => {
        for (let i = 0; i < 5; i++) await Promise.resolve();
    };

    it('without block ticks: a stray "visible" reads nothing; a real hide and show reads; "online" reads', async () => {
        let n = 0;
        const chain = { chainTime: () => (n++, clock()) } as unknown as Chain;
        const w = timedWatch(chain, T);
        await settle();
        expect(n).toBe(1);
        stray();
        await settle();
        expect(n).toBe(1);
        hide();
        show();
        await settle();
        expect(n).toBe(2);
        window.dispatchEvent(new Event('online'));
        await settle();
        expect(n).toBe(3);
        w.stop();
    });

    it('without block ticks, opened in the background: its first view reads', async () => {
        let n = 0;
        const chain = { chainTime: () => (n++, clock()) } as unknown as Chain;
        setVis('hidden');
        const w = timedWatch(chain, T);
        await settle();
        expect(n).toBe(1);
        show();
        await settle();
        expect(n).toBe(2);
        w.stop();
    });

    it('with block ticks started: the countdown leaves returns and "online" to them (no read of its own)', async () => {
        let n = 0;
        const chain = { chainTime: () => (n++, clock()), onBlock: () => () => {} } as unknown as Chain;
        const w = timedWatch(chain, T);
        await settle();
        expect(n).toBe(1);
        hide();
        show();
        window.dispatchEvent(new Event('online'));
        await settle();
        expect(n).toBe(1);
        w.stop();
    });

    it('block ticks that could not start (they throw): the countdown reads on a real return itself', async () => {
        let n = 0;
        const chain = {
            chainTime: () => (n++, clock()),
            onBlock: () => {
                throw new Error('no socket');
            },
        } as unknown as Chain;
        const w = timedWatch(chain, T);
        await settle();
        hide();
        show();
        await settle();
        expect(n).toBe(2);
        w.stop();
    });
});
