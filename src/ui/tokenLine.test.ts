/**
 * The status bar's token line on links of many gifts, against a node that takes 250 ms for each answer: the line is
 * the giver's token summed over every gift (never one gift's sum shown as the link's), it comes and stays, and the
 * gifts funded by one transaction are proved once, not read one by one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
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
import { createChronikChain, deriveKey, encodeLink, lockedPlace, plainPlace, setTimedGiftsForTests } from '../core';
import type { Chain, DemoChain, PackageLink } from '../core';
import type { ChronikLike, ChronikTxLike, ChronikUtxoLike } from '../core/chain/chronik';
import { boot, resetPage, type Booted } from './testkit';
import { forgetClock, setClockSource } from './timed';
import { TOKEN_ICON_HOST, setTokenIconSource } from './tokens';

const LAT = 250;
const TOK = 'ab'.repeat(32);
let app: Booted | null = null;
afterEach(() => {
    app?.stop();
    app = null;
    vi.useRealTimers();
    setTimedGiftsForTests(null);
    setClockSource(null);
    setTokenIconSource(id => `${TOKEN_ICON_HOST}/64/${id}.png`);
});
const hex = (n: number, salt: number): string => (n * 7919 + salt).toString(16).padStart(8, '0').repeat(8);

/**
 * Opens `link` on a fake node (each gift: its XEC and 5 tokens from one funding transaction; with `split`, the token
 * from transactions of their own, one for every 18 gifts) and watches the bar for `ms`: when the count is exact, when
 * the token line shows, every change of the line, and the reads made (`spent`: the history reads of `everSpent`).
 */
async function open(link: PackageLink, places: readonly { address: string; script: string }[], ms: number, split = false) {
    const nowS = Math.floor(Date.now() / 1000);
    const idx = new Map(places.map((p, i) => [p.address, i]));
    const t0 = Date.now();
    const at = (): number => Date.now() - t0;
    const calls = { spent: 0, icon: 0 };
    const times: Record<string, number | undefined> = {};
    const later = <T,>(v: () => T): Promise<T> => new Promise(ok => setTimeout(() => ok(v()), LAT));
    const tx: ChronikTxLike = {
        txid: hex(1, 7),
        isFinal: true,
        timeFirstSeen: nowS - 3600,
        inputs: [{ prevOut: { txid: hex(1, 9), outIdx: 0 }, outputScript: '76a914' + '00'.repeat(20) + '88ac' }],
        outputs: places.flatMap(p => [{ sats: 10_000_00n, outputScript: p.script }, { sats: 546n, outputScript: p.script }]),
    };
    const giverIn = [{ prevOut: { txid: hex(1, 9), outIdx: 0 }, outputScript: '76a914' + '00'.repeat(20) + '88ac' }];
    const tokTx = (k: number): ChronikTxLike => ({ ...tx, txid: hex(100 + k, 3), inputs: giverIn, outputs: places.map(p => ({ sats: 546n, outputScript: p.script })) });
    const txById = new Map<string, ChronikTxLike>([[tx.txid, tx]]);
    for (let k = 0; k * 18 < places.length; k++) txById.set(tokTx(k).txid, tokTx(k));
    const tokCoin = (i: number) => (split ? { txid: hex(100 + Math.floor(i / 18), 3), outIdx: i % 18 + 1, blockHeight: 900_001 } : { txid: tx.txid, outIdx: 2 * i + 1, blockHeight: 900_000 });
    const client: ChronikLike = {
        address: (a: string) => ({
            utxos: () => {
                const i = idx.get(a) ?? 0;
                return later(() => ({
                    utxos: [
                        { outpoint: { txid: tx.txid, outIdx: 2 * i }, sats: 10_000_00n, isFinal: true, blockHeight: 900_000 } as ChronikUtxoLike,
                        { outpoint: { txid: tokCoin(i).txid, outIdx: tokCoin(i).outIdx }, sats: 546n, isFinal: true, blockHeight: tokCoin(i).blockHeight, token: { tokenId: TOK, tokenType: { protocol: 'ALP', type: 'ALP_TOKEN_TYPE_STANDARD' }, atoms: 500n, isMintBaton: false } } as unknown as ChronikUtxoLike,
                    ],
                }));
            },
            history: (_p: number, size: number) => {
                if (size === 200) calls.spent++;
                return later(() => ({ txs: [tx], numTxs: 1 }));
            },
        }),
        broadcastTx: async () => {
            throw new Error('no');
        },
        tx: (id: string) => later(() => txById.get(id) ?? tx),
        token: () => {
            return later(() => ({ genesisInfo: { tokenName: 'Cafe coin', tokenTicker: 'CAFE', decimals: 2 } }));
        },
        blockchainInfo: () => later(() => ({ tipHeight: 900_000 })),
        blocks: (s: number, e: number) => later(() => Array.from({ length: e - s + 1 }, (_, i) => ({ height: s + i, timestamp: nowS - (e - s - i) * 600 }))),
        ws: () => ({ waitForOpen: async () => {}, subscribeToAddress: () => {}, subscribeToBlocks: () => {}, close: () => {} }),
    } as unknown as ChronikLike;
    const chain: Chain = createChronikChain({ client });
    setClockSource(async () => nowS);
    setTokenIconSource(id => {
        calls.icon++;
        return `data:image/png;base64,${id.slice(0, 4)}`;
    });
    const url = encodeLink(link, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    app = boot(chain as unknown as DemoChain);
    const a = app;
    const words = (): string => a.root.querySelector('main .sbar .sbar-words')?.textContent ?? '';
    const tray = (): string => a.root.querySelector('main .sbar .sbar-tray-text')?.textContent ?? '';
    let lw = '';
    let lt = '';
    const trayLog: string[] = [];
    for (let t = 0; t < ms; t += 10) {
        await vi.advanceTimersByTimeAsync(10);
        const w = words();
        if (w !== lw) {
            lw = w;
            if (/\d/.test(w) && !/at least/.test(w)) times.exact ??= at();
        }
        const tt = tray();
        if (tt !== lt) {
            lt = tt;
            trayLog.push(`${at()}:${JSON.stringify(tt)}`);
            if (tt !== '') times.token ??= at();
        }
    }
    return { calls, times, trayLog };
}

describe('the token line of a link of many gifts, at 250 ms for each answer', () => {
    beforeEach(() => {
        resetPage('en');
        forgetClock();
        setTimedGiftsForTests(true);
        vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    });
    it('a shared link of 45: no one gift\'s sum first; the whole sum once counted, and it stays', async () => {
        const secret = crypto.getRandomValues(new Uint8Array(16));
        const places = Array.from({ length: 45 }, (_, i) => plainPlace(deriveKey(secret, i)));
        const { calls, times, trayLog } = await open({ version: 1, secret, wrapper: 'signal', many: true, count: 45, showAmount: true }, places, 20_000);
        expect(trayLog).toEqual([expect.stringMatching(/^\d+:"225 CAFE · /)]);
        expect(times.token!).toBeLessThanOrEqual(times.exact! + 1000);
        // One proof for the bar and one for the gift opened, not one for each gift.
        expect(calls.spent).toBeLessThanOrEqual(2);
        expect(calls.icon).toBe(1);
    }, 60_000);
    it('a timed link of 100, its token sent apart to every 18 gifts: shown, at one proof for each of those transactions', async () => {
        const secret = crypto.getRandomValues(new Uint8Array(16));
        const nowS = Math.floor(Date.now() / 1000);
        const T = Math.floor((nowS + 8 * 3600) / 60) * 60;
        const places = Array.from({ length: 100 }, (_, i) => lockedPlace(deriveKey(secret, i), T));
        const { calls, times, trayLog } = await open({ version: 1, secret, wrapper: 'terminal', many: true, count: 100, opensAt: T, showAmount: true }, places, 20_000, true);
        expect(trayLog).toEqual([expect.stringMatching(/^\d+:"500 CAFE · /)]);
        expect(times.token!).toBeLessThanOrEqual(times.exact! + 4000);
        expect(calls.spent).toBeLessThanOrEqual(6);
    }, 60_000);
});
