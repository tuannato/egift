/*
 * A link of 9, 45 and 100 gifts on the real chain client (`createChronikChain`, a fake node, fake timers): what a take by
 * someone else costs a receiver whose bar is on the page, with the follow-ups the socket makes after each message.
 * The 100 is this test's own (the page allows 45 today): the reads per take are what matters before the limit is raised.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WsMsgClient } from 'chronik-client';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
vi.mock('../core/limits', async orig => ({ ...(await orig<typeof import('../core/limits')>()), GIFTS_MAX: 100 }));

import { createChronikChain, encodeLink, newSecret } from '../core';
import type { Chain, DemoChain } from '../core';
import type { ChronikLike, ChronikTxLike, ChronikUtxoLike, ChronikWsConfigLike } from '../core/chain/chronik';
import { t } from '../i18n';
import { boot, resetPage, type Booted } from './testkit';
import { plainGift } from '../core/testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
});
afterEach(() => {
    app?.stop();
    app = null;
    vi.useRealTimers();
});

const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
const pillSays = (a: Booted): string | null => {
    const p = main(a).querySelector('.sbar') as HTMLElement | null;
    return p && !p.hidden ? (p.querySelector('.sbar-words')!.textContent ?? '') : null;
};
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    for (let waited = 0; !fn(); waited += 10) {
        if (waited > ms) throw new Error('timed out');
        await vi.advanceTimersByTimeAsync(10);
    }
}
const hex = (n: number, salt: number): string => (n * 7919 + salt).toString(16).padStart(8, '0').repeat(8);

/** A node that knows N funded gift addresses, the takes made of them, and one socket per watch. */
function node(scripts: readonly string[], addresses: readonly string[]) {
    const utxos = new Map<string, ChronikUtxoLike[]>();
    const past = new Map<string, ChronikTxLike[]>();
    const txs = new Map<string, ChronikTxLike>();
    const sockets: { config: ChronikWsConfigLike; subs: Set<string> }[] = [];
    const calls = { utxos: 0, history: 0, tx: 0 };
    addresses.forEach((a, i) => {
        const fund: ChronikTxLike = { txid: hex(i, 1), isFinal: true, timeFirstSeen: 1_700_000_000, inputs: [{ prevOut: { txid: hex(i, 9), outIdx: 0 }, outputScript: '76a914' + '00'.repeat(20) + '88ac' }], outputs: [{ sats: 5_000n, outputScript: scripts[i]! }] };
        txs.set(fund.txid, fund);
        past.set(a, [fund]);
        utxos.set(a, [{ outpoint: { txid: fund.txid, outIdx: 0 }, sats: 5_000n, isFinal: true }]);
    });
    const client: ChronikLike = {
        address: a => ({
            utxos: async () => (calls.utxos++, { utxos: utxos.get(a) ?? [] }),
            history: async () => (calls.history++, { txs: past.get(a) ?? [], numTxs: (past.get(a) ?? []).length }),
        }),
        broadcastTx: async () => {
            throw new Error('not here');
        },
        tx: async id => {
            calls.tx++;
            const tx = txs.get(id);
            if (!tx) throw new Error(`Failed getting /tx/${id}: 404: Transaction ${id} not found in the index`);
            return tx;
        },
        ws: config => {
            const sock = { config, subs: new Set<string>() };
            sockets.push(sock);
            return { waitForOpen: async () => {}, subscribeToAddress: a => void sock.subs.add(a), close: () => void sockets.splice(sockets.indexOf(sock), 1) };
        },
    };
    /** Someone takes gift i: its coin is spent; the socket tells of it, and of its finality a moment later. */
    const take = (i: number): string => {
        const a = addresses[i]!;
        const sweep: ChronikTxLike = { txid: hex(i, 2), isFinal: false, timeFirstSeen: 1_700_000_100, inputs: [{ prevOut: { txid: hex(i, 1), outIdx: 0 }, outputScript: scripts[i]! }], outputs: [{ sats: 4_800n, outputScript: '76a914' + 'ee'.repeat(20) + '88ac' }] };
        txs.set(sweep.txid, sweep);
        utxos.set(a, []);
        past.set(a, [sweep, ...(past.get(a) ?? [])]);
        tell(a, sweep.txid, 'TX_ADDED_TO_MEMPOOL');
        return sweep.txid;
    };
    /** Only the sockets subscribed to the address hear of it, as from a node. */
    const tell = (a: string, txid: string, msgType: string): void => {
        for (const s of [...sockets]) if (s.subs.has(a)) s.config.onMessage?.({ type: 'Tx', msgType, txid } as WsMsgClient);
    };
    const final = (i: number, txid: string): void => tell(addresses[i]!, txid, 'TX_FINALIZED');
    return { client, calls, take, final };
}

describe('a link of 9, 45 and 100 gifts, read on the real chain client', () => {
    it.each([9, 45, 100])('%i gifts: a take by someone else, its finality and the follow-ups cost a few reads of one place and one detail per viewer, not the whole link each time', async N => {
        const secret = newSecret();
        const keys = Array.from({ length: N }, (_, i) => plainGift(secret, i));
        const n = node(
            keys.map(k => k.place.script),
            keys.map(k => k.address),
        );
        const chain: Chain = createChronikChain({ client: n.client });
        const reads: string[] = [];
        let details = 0;
        const read = chain.read.bind(chain);
        const detail = chain.detail!.bind(chain);
        chain.read = async a => (reads.push(a), read(a));
        chain.detail = async id => (details++, detail(id));
        const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, ...(N > 9 ? { count: N } : {}), showAmount: true }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        const t0 = Date.now();
        app = boot(chain as unknown as DemoChain);
        const a = app;
        await until(() => pillSays(a) === t('pkg.many.left.short', { k: N, n: N }));
        const arrival = reads.length;
        // The gift on screen read its own place once more: never taken here.
        const tally = new Map<string, number>();
        for (const r of reads) tally.set(r, (tally.get(r) ?? 0) + 1);
        const opened = keys.findIndex(k => (tally.get(k.address) ?? 0) > 1);
        /** Go to `ms` past the watch's last beat (every 25 s from when it began): the takes are measured between beats. */
        const toPhase = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync((((ms - ((Date.now() - t0) % 25_000)) % 25_000) + 25_000) % 25_000));
        const TAKES = 5;
        const per: { reads: number; details: number; requests: number }[] = [];
        let k = N;
        for (let i = 0, done = 0; done < TAKES; i++) {
            if (i === opened) continue;
            await toPhase(1_000);
            const r0 = reads.length;
            const d0 = details;
            const q0 = n.calls.utxos + n.calls.history + n.calls.tx;
            const txid = n.take(i);
            await vi.advanceTimersByTimeAsync(3_000);
            n.final(i, txid);
            // The last follow-up comes 8 s (12 s for nine gifts) after the last message.
            await vi.advanceTimersByTimeAsync(12_500);
            k--;
            expect(pillSays(a)).toBe(t('pkg.many.left.short', { k, n: N }));
            if (process.env.DBG) console.log(i, opened, reads.slice(r0).map(r => keys.findIndex(x => x.address === r)));
            per.push({ reads: reads.length - r0, details: details - d0, requests: n.calls.utxos + n.calls.history + n.calls.tx - q0 });
            done++;
        }
        const sum = per.reduce((s, p) => ({ reads: s.reads + p.reads, details: s.details + p.details, requests: s.requests + p.requests }), { reads: 0, details: 0, requests: 0 });
        console.log(`[measured reads, ${N} gifts, chronik] arrival ${arrival} reads; per take per viewer: ${per.map(p => `${p.reads} reads + ${p.details} detail (${p.requests} node requests)`).join('; ')}; total ${sum.reads} reads, ${sum.details} details for ${TAKES} takes`);
        // Each message and follow-up reads the one place the take touched (taken: two node requests, utxos and history); a
        // link of more than nine does not read a place again once it was read taken.
        for (const p of per) {
            expect(p.reads).toBeLessThanOrEqual(N > 9 ? 1 : 9);
            expect(p.details).toBe(1);
        }
        // The beat still reads every gift now and then: the backstop for news never heard.
        const b0 = reads.length;
        await vi.advanceTimersByTimeAsync(101_000);
        expect(reads.length - b0).toBeGreaterThanOrEqual(N - TAKES - 1);
    }, 60_000);
});
