import { describe, expect, it, vi } from 'vitest';
import type { WsMsgClient } from 'chronik-client';
import { CHRONIK_HOSTS, CHRONIK_OPERATORS, createChronikChain, mapBroadcastError, nextHostFirst, takenByFrom, toDetail } from './chronik';
import type { ChronikLike, ChronikTxLike, ChronikUtxoLike, ChronikWsConfigLike } from './chronik';
import { toHex } from 'ecash-lib';
import { encodeLink } from '../link';
import { buildSweep } from '../tx';
import { lostFor, setLostWaitForTests } from '../flow';
import { ChainError } from '../types';
import { T_2027, plainGift } from '../testkit';
import { lockedPlace } from '../lock';

const key = plainGift(new Uint8Array(16).fill(5));
const dest = plainGift(new Uint8Array(16).fill(6));
const parentTxid = 'aa'.repeat(32);
const sweep = buildSweep({
    key,
    place: key.place,
    coins: [{ txid: parentTxid, outIdx: 1, sats: 10000n, token: false, final: true }],
    to: dest.address,
    marker: 'home',
});
const txid = sweep.txid;
const otherTxid = 'bb'.repeat(32);

interface FakeSocket {
    config: ChronikWsConfigLike;
    subs: string[];
    opened: boolean;
    closed: boolean;
    emit(msg: WsMsgClient): void;
}

function fake(init: { failOpen?: boolean; hangOpen?: boolean } = {}) {
    const st = {
        utxos: [] as ChronikUtxoLike[],
        history: { txs: [] as ChronikTxLike[], numTxs: 0 },
        txs: new Map<string, ChronikTxLike>(),
        broadcastError: undefined as unknown,
        readError: undefined as unknown,
    };
    const calls = { address: [] as string[], tx: [] as string[], broadcast: 0 };
    const sockets: FakeSocket[] = [];
    const client: ChronikLike = {
        address(a) {
            calls.address.push(a);
            return {
                utxos: async () => {
                    if (st.readError) throw st.readError;
                    return { utxos: st.utxos };
                },
                history: async () => st.history,
            };
        },
        async broadcastTx() {
            calls.broadcast++;
            if (st.broadcastError) throw st.broadcastError;
            return { txid };
        },
        async tx(id) {
            calls.tx.push(id);
            const t = st.txs.get(id);
            if (!t) throw new Error(`Failed getting /tx/${id}: 404: Transaction ${id} not found in the index`);
            return t;
        },
        ws(config) {
            const sock: FakeSocket & { waitForOpen(): Promise<void>; subscribeToAddress(a: string): void; close(): void } = {
                config,
                subs: [],
                opened: false,
                closed: false,
                emit: msg => config.onMessage?.(msg),
                async waitForOpen() {
                    if (init.hangOpen) return new Promise<void>(() => {});
                    if (init.failOpen) throw new Error('Error connecting to known Chronik websockets');
                    sock.opened = true;
                },
                subscribeToAddress(a) {
                    sock.subs.push(a);
                },
                close() {
                    sock.closed = true;
                },
            };
            sockets.push(sock);
            return sock;
        },
    };
    return { client, st, calls, sockets, chain: createChronikChain({ client }) };
}

const chronikTx = (id: string, isFinal: boolean, over: Partial<ChronikTxLike> = {}): ChronikTxLike => ({
    txid: id,
    isFinal,
    timeFirstSeen: 1_700_000_000,
    inputs: [{ prevOut: { txid: parentTxid, outIdx: 1 } }],
    outputs: [],
    ...over,
});
const txMsg = (id: string, msgType: 'TX_FINALIZED' | 'TX_INVALIDATED' | 'TX_ADDED_TO_MEMPOOL'): WsMsgClient => ({ type: 'Tx', msgType, txid: id });
const tick = (ms = 0): Promise<void> => new Promise(r => setTimeout(r, ms));

describe('CHRONIK_HOSTS / createChronikChain()', () => {
    it('lists the six hosts and builds without touching the network', () => {
        expect(CHRONIK_HOSTS).toEqual([
            'https://chronik1.ecashlive.net',
            'https://chronik.e.cash',
            'https://chronik-native1.fabien.cash',
            'https://chronik-native2.fabien.cash',
            'https://chronik-native3.fabien.cash',
            'https://chronik.pay2stay.com/xec',
        ]);
        const chain = createChronikChain();
        expect(typeof chain.read).toBe('function');
    });
});

describe('read', () => {
    it('maps utxos to coins', async () => {
        const f = fake();
        f.st.utxos = [
            { outpoint: { txid: '01'.repeat(32), outIdx: 0 }, sats: 5000n, isFinal: true },
            { outpoint: { txid: '02'.repeat(32), outIdx: 3 }, sats: 546n, isFinal: false, token: { tokenId: 'x' } },
        ];
        const s = await f.chain.read(key.address);
        expect(s).toEqual({
            kind: 'funded',
            coins: [
                { txid: '01'.repeat(32), outIdx: 0, sats: 5000n, token: false, final: true },
                { txid: '02'.repeat(32), outIdx: 3, sats: 546n, token: true, final: false },
            ],
            xecSats: 5000n,
            hasToken: true,
            allFinal: true, // only XEC coins count: the unconfirmed token coin is not swept
        });
    });

    it('token coins alone are taken, not funded, and stay listed', async () => {
        const f = fake();
        f.st.utxos = [{ outpoint: { txid: '02'.repeat(32), outIdx: 3 }, sats: 546n, isFinal: true, token: { tokenId: 'x' } }];
        f.st.history = { txs: [chronikTx(otherTxid, true, { timeFirstSeen: 1_750_000_000 })], numTxs: 3 };
        const s = await f.chain.read(key.address);
        expect(s.kind).toBe('taken');
        expect(s.xecSats).toBe(0n);
        expect(s.hasToken).toBe(true);
        expect(s.coins.length).toBe(1);
        expect(s.takenAt).toBe(1_750_000_000);
    });

    it('tells empty from taken by history, with takenAt from the newest tx', async () => {
        const f = fake();
        expect((await f.chain.read(key.address)).kind).toBe('empty');
        f.st.history = { txs: [chronikTx(otherTxid, true, { timeFirstSeen: 1_750_000_000 })], numTxs: 2 };
        expect(await f.chain.read(key.address)).toMatchObject({ kind: 'taken', takenAt: 1_750_000_000 });
        f.st.history = { txs: [chronikTx(otherTxid, true, { timeFirstSeen: 0, block: { timestamp: 1_760_000_000 } })], numTxs: 2 };
        expect(await f.chain.read(key.address)).toMatchObject({ kind: 'taken', takenAt: 1_760_000_000 });
        f.st.history = { txs: [chronikTx(otherTxid, false, { timeFirstSeen: 0 })], numTxs: 2 };
        const s = await f.chain.read(key.address);
        expect(s.kind).toBe('taken');
        expect('takenAt' in s).toBe(false);
    });

    it('validates the address before chronik sees it', async () => {
        const f = fake();
        const pkh = '00'.repeat(20);
        for (const bad of ['', 'etoken:' + key.address.slice(6), `ecash:${pkh}`, '../../tx/x', key.address + '/utxos']) {
            await expect(f.chain.read(bad)).rejects.toBeInstanceOf(ChainError);
        }
        expect(f.calls.address).toEqual([]);
        await f.chain.read(key.address.slice(6).toUpperCase());
        expect(f.calls.address[0]).toBe(key.address);
    });

    it('rejects with offline when no node answers', async () => {
        const f = fake();
        f.st.readError = new Error('Error connecting to known Chronik instances');
        await expect(f.chain.read(key.address)).rejects.toMatchObject({ code: 'offline' });
    });
});

describe('broadcast', () => {
    it('returns our txid', async () => {
        const f = fake();
        expect(await f.chain.broadcast(sweep.raw)).toBe(txid);
        expect(f.calls.broadcast).toBe(1);
    });

    it('maps failures to conflict / offline / rejected', async () => {
        const cases: [unknown, string][] = [
            [new Error('Failed getting /broadcast-tx: 400: Broadcast failed: Transaction rejected by mempool: txn-mempool-conflict'), 'conflict'],
            [new Error('Failed getting /broadcast-tx: 400: Broadcast failed: finalized-tx-conflict'), 'conflict'],
            [new Error('Failed getting /broadcast-tx: 400: Broadcast failed: bad-txns-inputs-missingorspent'), 'conflict'],
            [new Error('Failed getting /broadcast-tx: 400: Broadcast failed: Missing inputs'), 'conflict'],
            [new Error('Error connecting to known Chronik instances'), 'offline'],
            [Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }), 'offline'],
            [new Error('Failed getting /broadcast-tx: 400: Broadcast failed: min relay fee not met'), 'rejected'],
            [new Error('Failed getting /broadcast-tx: 400: Tx ... failed token checks'), 'rejected'],
            ['weird', 'rejected'],
        ];
        for (const [err, code] of cases) {
            expect(mapBroadcastError(err).code).toBe(code);
            const f = fake();
            f.st.broadcastError = err;
            await expect(f.chain.broadcast(sweep.raw)).rejects.toMatchObject({ code });
        }
    });

    it('refuses bytes that are not a transaction without calling the node', async () => {
        const f = fake();
        await expect(f.chain.broadcast(new Uint8Array([1, 2]))).rejects.toMatchObject({ code: 'rejected' });
        expect(f.calls.broadcast).toBe(0);
    });
});

describe('a transaction read for a wrapper payment', () => {
    it('carries the height of its block, and none while it is in no block or the node gave no usable one', async () => {
        const f = fake();
        const out = [{ sats: 1_000n, outputScript: '76A914' + '11'.repeat(20) + '88AC' }];
        f.st.txs.set(txid, chronikTx(txid, true, { outputs: out, block: { timestamp: 1_760_000_000, height: 900_123 } }));
        expect(await f.chain.detail!(txid)).toEqual({ txid, inputs: [''], prevOuts: [{ txid: parentTxid, outIdx: 1 }], outputs: [{ sats: 1_000n, script: '76a914' + '11'.repeat(20) + '88ac' }], height: 900_123, time: 1_700_000_000 });
        f.st.txs.set(otherTxid, chronikTx(otherTxid, false, { outputs: out }));
        expect('height' in (await f.chain.detail!(otherTxid))!).toBe(false);
        // The history of an address is read the same way.
        f.st.history = { txs: [chronikTx(txid, true, { outputs: out, block: { timestamp: 1_760_000_000, height: 900_123 } }), chronikTx(otherTxid, false, { outputs: out })], numTxs: 2 };
        expect((await f.chain.past!(key.address)).map(t => t.height)).toEqual([900_123, undefined]);
        for (const height of [-1, 1.5, Number.NaN]) {
            f.st.txs.set(otherTxid, chronikTx(otherTxid, true, { outputs: out, block: { timestamp: 1, height } }));
            expect('height' in (await f.chain.detail!(otherTxid))!, String(height)).toBe(false);
        }
    });
});

describe('settle', () => {
    it('resolves final on TX_FINALIZED for our txid, after opening and subscribing once', async () => {
        const f = fake();
        f.st.txs.set(txid, chronikTx(txid, false));
        const p = f.chain.settle(txid, key.address, { timeoutMs: 2000, recheckMs: 1000 });
        await tick(5);
        const s = f.sockets[0]!;
        expect(s.opened).toBe(true);
        expect(s.subs).toEqual([key.address]);
        expect(s.config.autoReconnect).toBe(true);
        expect('onError' in s.config).toBe(false);
        s.emit(txMsg(otherTxid, 'TX_FINALIZED')); // someone else's: not ours
        s.emit(txMsg(txid, 'TX_ADDED_TO_MEMPOOL'));
        await tick(5);
        s.emit(txMsg(txid, 'TX_FINALIZED'));
        expect(await p).toBe('final');
        expect(s.closed).toBe(true);
        expect(f.sockets.length).toBe(1);
    });

    it('a finality the socket missed is seen within about a second, not at the slow recheck', async () => {
        vi.useFakeTimers();
        try {
            const f = fake({ hangOpen: true });
            f.st.txs.set(txid, chronikTx(txid, false));
            let got: string | null = null;
            void f.chain.settle(txid, key.address, { timeoutMs: 60000, recheckMs: 15000 }).then(v => (got = v));
            await vi.advanceTimersByTimeAsync(500);
            f.st.txs.set(txid, chronikTx(txid, true)); // settled; no message ever arrives
            await vi.advanceTimersByTimeAsync(600);
            expect(got).toBe('final');
        } finally {
            vi.useRealTimers();
        }
    });

    it('what one socket hears is believed everywhere: a watch that hears "finalized" settles the tx and makes its coins final', async () => {
        const f = fake({ hangOpen: true });
        f.st.txs.set(txid, chronikTx(txid, false));
        f.st.utxos = [{ outpoint: { txid, outIdx: 0 }, sats: 5000n, isFinal: false }];
        const stop = f.chain.watch(key.address, () => {});
        await tick(5);
        expect((await f.chain.read(key.address)).allFinal).toBe(false);
        const p = f.chain.settle(txid, key.address, { timeoutMs: 60000, recheckMs: 15000 });
        // The node's own answers still say "not final"; only the message says otherwise.
        f.sockets[0]!.emit(txMsg(txid, 'TX_FINALIZED'));
        expect(await p).toBe('final');
        expect((await f.chain.read(key.address)).allFinal).toBe(true);
        // And a later settle of the same tx needs no node at all.
        expect(await f.chain.settle(txid, key.address, { timeoutMs: 60000, recheckMs: 15000 })).toBe('final');
        stop();
    });

    it('resolves invalid on TX_INVALIDATED for our txid', async () => {
        const f = fake();
        f.st.txs.set(txid, chronikTx(txid, false));
        const p = f.chain.settle(txid, key.address, { timeoutMs: 2000, recheckMs: 1000 });
        await tick(5);
        f.sockets[0]!.emit(txMsg(otherTxid, 'TX_INVALIDATED'));
        f.sockets[0]!.emit(txMsg(txid, 'TX_INVALIDATED'));
        expect(await p).toBe('invalid');
        expect(f.sockets[0]!.closed).toBe(true);
    });

    it('the check right after subscribing closes the race (already final)', async () => {
        const f = fake();
        f.st.txs.set(txid, chronikTx(txid, true));
        expect(await f.chain.settle(txid, key.address, { timeoutMs: 2000, recheckMs: 1000 })).toBe('final');
    });

    it('a 404 after the tx was seen is still not invalid (failover may hop to a node that never saw it)', async () => {
        const f = fake();
        f.st.txs.set(txid, chronikTx(txid, false));
        f.st.txs.set(parentTxid, chronikTx(parentTxid, true, { outputs: [{}, { spentBy: { txid } }] }));
        const p = f.chain.settle(txid, key.address, { timeoutMs: 150, recheckMs: 20 });
        await tick(40);
        f.st.txs.delete(txid);
        expect(await p).toBe('unknown');
    });

    it('a-lost-race-is-reported-from-invalidation-not-from-a-timeout', async () => {
        // (1) TX_INVALIDATED for our txid, well before the timeout.
        const a = fake();
        const start = Date.now();
        const pa = a.chain.settle(txid, key.address, { timeoutMs: 60000, recheckMs: 15000, outpoints: sweep.spent });
        await tick(5);
        a.sockets[0]!.emit(txMsg(txid, 'TX_INVALIDATED'));
        expect(await pa).toBe('invalid');
        // (2) Our tx dropped before anyone looked (404 from the start), and
        // our input is spent by another txid: the given outpoints catch it.
        const b = fake();
        b.st.txs.set(parentTxid, chronikTx(parentTxid, true, { outputs: [{}, { spentBy: { txid: otherTxid } }] }));
        expect(await b.chain.settle(txid, key.address, { timeoutMs: 60000, recheckMs: 15000, outpoints: sweep.spent })).toBe('invalid');
        expect(Date.now() - start).toBeLessThan(2000);
        // (3) The timeout alone is never "invalid" (nor "final").
        const c = fake();
        expect(await c.chain.settle(txid, key.address, { timeoutMs: 60, recheckMs: 10, outpoints: sweep.spent })).toBe('unknown');
        // (4) Without outpoints and without ever seeing our tx, a spent parent cannot be tied to us: unknown.
        const d = fake();
        d.st.txs.set(parentTxid, chronikTx(parentTxid, true, { outputs: [{}, { spentBy: { txid: otherTxid } }] }));
        expect(await d.chain.settle(txid, key.address, { timeoutMs: 60, recheckMs: 10 })).toBe('unknown');
    });

    it('polls at once and is never blocked by a socket that hangs on open', async () => {
        const f = fake({ hangOpen: true });
        f.st.txs.set(txid, chronikTx(txid, true));
        const start = Date.now();
        expect(await f.chain.settle(txid, key.address, { timeoutMs: 2000, recheckMs: 1000 })).toBe('final');
        expect(Date.now() - start).toBeLessThan(500);
        expect(f.sockets[0]!.closed).toBe(true);
        // And with the tx only final later: the interval keeps polling.
        const g = fake({ hangOpen: true });
        g.st.txs.set(txid, chronikTx(txid, false));
        const p = g.chain.settle(txid, key.address, { timeoutMs: 2000, recheckMs: 15 });
        await tick(40);
        g.st.txs.set(txid, chronikTx(txid, true));
        expect(await p).toBe('final');
    });

    it('a 404 for a tx never seen is not a verdict: unknown at the timeout', async () => {
        const f = fake();
        const start = Date.now();
        expect(await f.chain.settle(txid, key.address, { timeoutMs: 80, recheckMs: 10 })).toBe('unknown');
        expect(Date.now() - start).toBeGreaterThanOrEqual(70);
        expect(f.calls.tx.length).toBeGreaterThan(1);
        expect(f.sockets[0]!.closed).toBe(true);
    });

    it('our input spent by a different txid is invalid', async () => {
        const f = fake();
        f.st.txs.set(txid, chronikTx(txid, false));
        f.st.txs.set(parentTxid, chronikTx(parentTxid, true, { outputs: [{}, { spentBy: { txid: otherTxid } }] }));
        expect(await f.chain.settle(txid, key.address, { timeoutMs: 2000, recheckMs: 1000 })).toBe('invalid');
    });

    it('a different tx at the address triggers an immediate check', async () => {
        const f = fake();
        f.st.txs.set(txid, chronikTx(txid, false));
        f.st.txs.set(parentTxid, chronikTx(parentTxid, true, { outputs: [{}, { spentBy: { txid } }] }));
        const p = f.chain.settle(txid, key.address, { timeoutMs: 3000, recheckMs: 2500 });
        await tick(10);
        f.st.txs.set(parentTxid, chronikTx(parentTxid, true, { outputs: [{}, { spentBy: { txid: otherTxid } }] }));
        f.sockets[0]!.emit(txMsg(otherTxid, 'TX_FINALIZED'));
        expect(await p).toBe('invalid');
    });

    it('times out as unknown, never final', async () => {
        const f = fake();
        f.st.txs.set(txid, chronikTx(txid, false));
        f.st.txs.set(parentTxid, chronikTx(parentTxid, true, { outputs: [{}, { spentBy: { txid } }] }));
        expect(await f.chain.settle(txid, key.address, { timeoutMs: 50, recheckMs: 10 })).toBe('unknown');
        expect(f.sockets[0]!.closed).toBe(true);
    });

    it('still polls when the socket cannot open', async () => {
        const f = fake({ failOpen: true });
        f.st.txs.set(txid, chronikTx(txid, true));
        expect(await f.chain.settle(txid, key.address, { timeoutMs: 2000, recheckMs: 10 })).toBe('final');
    });

    it('gates the txid before it reaches chronik.tx()', async () => {
        const f = fake();
        for (const bad of [txid.toUpperCase(), txid.slice(1), `${txid.slice(0, 60)}/../`, '', `${txid}x`]) {
            await expect(f.chain.settle(bad, key.address)).rejects.toBeInstanceOf(ChainError);
        }
        await expect(f.chain.settle(txid, 'etoken:' + key.address.slice(6))).rejects.toBeInstanceOf(ChainError);
        expect(f.calls.tx).toEqual([]);
        expect(f.sockets).toEqual([]);
    });
});

describe('watch', () => {
    it('calls onChange on tx messages and reconnects; stops after unsubscribe', async () => {
        const f = fake();
        let n = 0;
        const stop = f.chain.watch(key.address, () => n++);
        await tick(5);
        const s = f.sockets[0]!;
        expect(s.subs).toEqual([key.address]);
        expect(s.opened).toBe(true);
        s.emit(txMsg(otherTxid, 'TX_ADDED_TO_MEMPOOL'));
        s.emit({ type: 'Block', msgType: 'BLK_CONNECTED', blockHash: '00', blockHeight: 1, blockTimestamp: 1 });
        expect(n).toBe(1);
        // A second event right behind the first is not a second read at once: one more, a moment later.
        s.config.onReconnect?.(undefined as never);
        expect(n).toBe(1);
        await new Promise(r => setTimeout(r, 450));
        expect(n).toBe(2);
        stop();
        expect(s.closed).toBe(true);
        s.emit(txMsg(otherTxid, 'TX_FINALIZED'));
        expect(n).toBe(2);
        stop(); // idempotent
    });

    it('a message is followed by a few more reads, in case the first one came a moment early', async () => {
        vi.useFakeTimers();
        try {
            const f = fake();
            let n = 0;
            const stop = f.chain.watch(key.address, () => n++);
            await vi.advanceTimersByTimeAsync(5);
            f.sockets[0]!.emit(txMsg(otherTxid, 'TX_FINALIZED'));
            expect(n).toBe(1);
            await vi.advanceTimersByTimeAsync(900);
            expect(n).toBe(2);
            await vi.advanceTimersByTimeAsync(12000);
            expect(n).toBe(5);
            // A new message starts the follow-ups over; stopping ends them.
            f.sockets[0]!.emit(txMsg(otherTxid, 'TX_ADDED_TO_MEMPOOL'));
            expect(n).toBe(6);
            stop();
            await vi.advanceTimersByTimeAsync(20000);
            expect(n).toBe(6);
        } finally {
            vi.useRealTimers();
        }
    });

    it('a watch over more than nine addresses (a link of up to 45 gifts) is one socket with every address, and two follow-ups, not four', async () => {
        vi.useFakeTimers();
        try {
            const f = fake();
            const many = Array.from({ length: 45 }, (_, i) => plainGift(new Uint8Array(16).fill(3), i).address);
            let n = 0;
            const stop = f.chain.watch(many, () => n++);
            await vi.advanceTimersByTimeAsync(5);
            expect(f.sockets.length).toBe(1);
            expect(f.sockets[0]!.subs).toEqual(many);
            f.sockets[0]!.emit(txMsg(otherTxid, 'TX_FINALIZED'));
            expect(n).toBe(1);
            await vi.advanceTimersByTimeAsync(12000);
            expect(n).toBe(3);
            stop();
            // Nine addresses keep the four follow-ups they always had.
            const nine = many.slice(0, 9);
            let m = 0;
            const stop9 = f.chain.watch(nine, () => m++);
            await vi.advanceTimersByTimeAsync(5);
            f.sockets[1]!.emit(txMsg(otherTxid, 'TX_FINALIZED'));
            await vi.advanceTimersByTimeAsync(12000);
            expect(m).toBe(5);
            stop9();
        } finally {
            vi.useRealTimers();
        }
    });

    it('a flood of messages is not a flood of reads, and a dead socket still gets a slow beat', async () => {
        vi.useFakeTimers();
        try {
            const f = fake();
            let n = 0;
            const why: boolean[] = [];
            const stop = f.chain.watch(key.address, beat => (n++, why.push(beat === true)));
            await vi.advanceTimersByTimeAsync(5);
            for (let i = 0; i < 200; i++) f.sockets[0]!.emit(txMsg(otherTxid, 'TX_ADDED_TO_MEMPOOL'));
            expect(n).toBe(1);
            await vi.advanceTimersByTimeAsync(450);
            expect(n).toBe(2);
            // No message ever again: the address is still read on a slow beat.
            await vi.advanceTimersByTimeAsync(60_000);
            const quiet = n;
            await vi.advanceTimersByTimeAsync(51_000);
            expect(n).toBe(quiet + 2);
            // News is said as news; the beat as a beat, so a page with nothing stale may let it pass.
            expect(why.slice(0, 2)).toEqual([false, false]);
            expect(why.slice(-2)).toEqual([true, true]);
            stop();
            await vi.advanceTimersByTimeAsync(120_000);
            expect(n).toBe(quiet + 2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('coming back after a while out of sight opens a fresh socket and reads; a short absence only reads', async () => {
        vi.useFakeTimers();
        const sight = (state: 'hidden' | 'visible'): void => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
            document.dispatchEvent(new Event('visibilitychange'));
        };
        try {
            const f = fake();
            let n = 0;
            const stop = f.chain.watch(key.address, () => n++);
            await vi.advanceTimersByTimeAsync(5);
            expect(f.sockets.length).toBe(1);
            // A glance away: the same socket, and one read on the way back.
            sight('hidden');
            await vi.advanceTimersByTimeAsync(5_000);
            sight('visible');
            expect(f.sockets.length).toBe(1);
            expect(n).toBe(1);
            // A phone that slept: nothing is read meanwhile; back, the old socket is closed, a new one hears the address.
            sight('hidden');
            await vi.advanceTimersByTimeAsync(120_000);
            expect(n).toBe(1);
            sight('visible');
            await vi.advanceTimersByTimeAsync(5);
            expect(f.sockets.length).toBe(2);
            expect(f.sockets[0]!.closed).toBe(true);
            expect(f.sockets[1]!.subs).toEqual([key.address]);
            expect(n).toBe(2);
            // The old socket is no longer listened to; the new one is.
            f.sockets[0]!.emit(txMsg(otherTxid, 'TX_ADDED_TO_MEMPOOL'));
            expect(n).toBe(2);
            await vi.advanceTimersByTimeAsync(500);
            f.sockets[1]!.emit(txMsg(otherTxid, 'TX_ADDED_TO_MEMPOOL'));
            expect(n).toBe(3);
            // The network came back: a fresh socket too.
            window.dispatchEvent(new Event('online'));
            await vi.advanceTimersByTimeAsync(5);
            expect(f.sockets.length).toBe(3);
            stop();
            expect(f.sockets[2]!.closed).toBe(true);
        } finally {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
            vi.useRealTimers();
        }
    });

    it('only a real return reads: a first-load pageshow or a "visible" never hidden does not; a background tab reads on first view', async () => {
        vi.useFakeTimers();
        const set = (state: 'hidden' | 'visible'): void => void Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
        const show = (persisted: boolean): void => {
            const e = new Event('pageshow');
            Object.defineProperty(e, 'persisted', { value: persisted });
            window.dispatchEvent(e);
        };
        try {
            // A page opened in view: neither its first pageshow nor a stray "visible" is a return.
            const f = fake();
            let n = 0;
            const stop = f.chain.watch(key.address, () => n++);
            let ticks = 0;
            const offB = f.chain.onBlock!(() => ticks++);
            await vi.advanceTimersByTimeAsync(5);
            show(false);
            document.dispatchEvent(new Event('visibilitychange'));
            await vi.advanceTimersByTimeAsync(5);
            expect(n).toBe(0);
            expect(ticks).toBe(0);
            expect(f.sockets.length).toBe(2);
            // A real hide and show: one read each.
            set('hidden');
            document.dispatchEvent(new Event('visibilitychange'));
            set('visible');
            document.dispatchEvent(new Event('visibilitychange'));
            expect(n).toBe(1);
            expect(ticks).toBe(1);
            // A page restored from the back-forward cache: a fresh socket and a read.
            show(true);
            await vi.advanceTimersByTimeAsync(1_000); // past the gap between two reads
            expect(n).toBe(2);
            // (the second socket was the block ticks', closed at once: this fake cannot subscribe to blocks)
            expect(f.sockets.length).toBe(3);
            expect(f.sockets[0]!.closed).toBe(true);
            expect(f.sockets[2]!.subs).toEqual([key.address]);
            stop();
            offB();
            // A tab opened in the background: its first view reads.
            set('hidden');
            const g = fake();
            let m = 0;
            const stop2 = g.chain.watch(key.address, () => m++);
            let ticks2 = 0;
            const offB2 = g.chain.onBlock!(() => ticks2++);
            await vi.advanceTimersByTimeAsync(5);
            set('visible');
            document.dispatchEvent(new Event('visibilitychange'));
            expect(m).toBe(1);
            expect(ticks2).toBe(1);
            // ... once: a second "visible" with no hide between is not a return.
            document.dispatchEvent(new Event('visibilitychange'));
            expect(m).toBe(1);
            expect(ticks2).toBe(1);
            stop2();
            offB2();
        } finally {
            set('visible');
            vi.useRealTimers();
        }
    });

    it('several addresses share one socket and one callback, and an empty list is refused', async () => {
        const f = fake();
        const other = plainGift(new Uint8Array(16).fill(6));
        let n = 0;
        const stop = f.chain.watch([key.address, other.address], () => n++);
        await tick(5);
        expect(f.sockets).toHaveLength(1);
        expect(f.sockets[0]!.subs).toEqual([key.address, other.address]);
        f.sockets[0]!.emit(txMsg(otherTxid, 'TX_ADDED_TO_MEMPOOL'));
        expect(n).toBe(1);
        stop();
        expect(f.sockets[0]!.closed).toBe(true);
        expect(() => f.chain.watch([], () => {})).toThrow(ChainError);
        expect(() => f.chain.watch([key.address, 'nope'], () => {})).toThrow(ChainError);
    });

    it('a bad address watches nothing, and says so: a watch that could never fire is not handed out', () => {
        const f = fake();
        expect(() => f.chain.watch('nope', () => {})).toThrow(ChainError);
        expect(f.sockets).toEqual([]);
    });
});

describe('watch: what each call is about (news)', () => {
    const anyMsg = (id: string, msgType: string): WsMsgClient => ({ type: 'Tx', msgType, txid: id }) as WsMsgClient;
    const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => (i + 1).toString(16).padStart(2, '0').repeat(32));
    type Got = { beat: boolean; txids: readonly string[] | null };
    /** The watch's beat comes every 25 s from when it began: go to `ms` past the last one. */
    let t0 = 0;
    const toPhase = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync((((ms - ((Date.now() - t0) % 25_000)) % 25_000) + 25_000) % 25_000));
    function watching(f: ReturnType<typeof fake>, many = false) {
        t0 = Date.now();
        const got: Got[] = [];
        const at = many ? Array.from({ length: 45 }, (_, i) => plainGift(new Uint8Array(16).fill(3), i).address) : key.address;
        const stop = f.chain.watch(at, (beat, news) => void got.push({ beat: beat === true, txids: news === undefined ? null : [...news.txids].sort() }));
        return { got, stop };
    }

    it('a tx message names its txid; removed, invalidated or a bad txid, a reconnect, a return and the beat ask for everything; "finalized" is still believed', async () => {
        vi.useFakeTimers();
        try {
            const f = fake();
            const { got, stop } = watching(f);
            await vi.advanceTimersByTimeAsync(5);
            const s = f.sockets[0]!;
            const [a, b, c, d, e] = ids(5) as [string, string, string, string, string];
            const each: [WsMsgClient, readonly string[] | null][] = [
                [anyMsg(a, 'TX_ADDED_TO_MEMPOOL'), [a]],
                [anyMsg(b, 'TX_CONFIRMED'), [b]],
                [anyMsg(c, 'TX_FINALIZED'), [c]],
                [anyMsg(d, 'TX_REMOVED_FROM_MEMPOOL'), null],
                [anyMsg(e, 'TX_INVALIDATED'), null],
                [anyMsg('zz', 'TX_ADDED_TO_MEMPOOL'), null],
                [anyMsg('AB'.repeat(32), 'TX_ADDED_TO_MEMPOOL'), null],
            ];
            for (const [msg, want] of each) {
                await toPhase(1000); // away from the beat; the follow-ups are over by the next one
                got.length = 0;
                s.emit(msg);
                expect(got).toEqual([{ beat: false, txids: want }]);
                await vi.advanceTimersByTimeAsync(12_100);
                expect(got.map(g => g.txids)).toEqual(Array(5).fill(want));
            }
            await toPhase(1000);
            got.length = 0;
            s.config.onReconnect?.(undefined as never);
            expect(got[0]).toEqual({ beat: false, txids: null });
            await toPhase(24_000);
            got.length = 0;
            await toPhase(1000);
            expect(got).toEqual([{ beat: true, txids: null }]);
            got.length = 0;
            // Only a real return reads: the page was hidden first.
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
            document.dispatchEvent(new Event('visibilitychange'));
            expect(got).toEqual([{ beat: false, txids: null }]);
            // A "finalized" heard here is still the network's verdict for a settle elsewhere on the page.
            f.st.txs.set(txid, chronikTx(txid, false));
            s.emit(txMsg(txid, 'TX_FINALIZED'));
            expect(await f.chain.settle(txid, key.address, { timeoutMs: 60000, recheckMs: 15000 })).toBe('final');
            stop();
        } finally {
            vi.useRealTimers();
        }
    });

    it('follow-ups read the union of every txid since they began, until the last one; more than 16 is everything', async () => {
        vi.useFakeTimers();
        try {
            const f = fake();
            const { got, stop } = watching(f, true);
            await vi.advanceTimersByTimeAsync(5);
            const s = f.sockets[0]!;
            const [a, b, c] = ids(3) as [string, string, string];
            await toPhase(1000);
            s.emit(anyMsg(a, 'TX_ADDED_TO_MEMPOOL'));
            await vi.advanceTimersByTimeAsync(1000);
            s.emit(anyMsg(b, 'TX_ADDED_TO_MEMPOOL'));
            expect(got).toEqual([
                { beat: false, txids: [a] },
                { beat: false, txids: [b] },
            ]);
            // b's message started the follow-ups over: both carry a as well as b (a later tx does not cancel a's).
            await vi.advanceTimersByTimeAsync(8_100);
            expect(got.slice(2)).toEqual([
                { beat: false, txids: [a, b].sort() },
                { beat: false, txids: [a, b].sort() },
            ]);
            // The last follow-up fired: a new message starts a new union.
            await toPhase(1000);
            got.length = 0;
            s.emit(anyMsg(c, 'TX_FINALIZED'));
            await vi.advanceTimersByTimeAsync(8_100);
            expect(got).toEqual([
                { beat: false, txids: [c] },
                { beat: false, txids: [c] },
                { beat: false, txids: [c] },
            ]);
            // Seventeen txids in one run of follow-ups: they read everything.
            await toPhase(1000);
            got.length = 0;
            for (const id of ids(17)) {
                s.emit(anyMsg(id, 'TX_ADDED_TO_MEMPOOL'));
                await vi.advanceTimersByTimeAsync(450);
            }
            got.length = 0;
            await vi.advanceTimersByTimeAsync(8_100);
            expect(got).toEqual([
                { beat: false, txids: null },
                { beat: false, txids: null },
            ]);
            // A message that asks for everything makes its follow-ups ask for everything too.
            await toPhase(1000);
            got.length = 0;
            s.emit(anyMsg(a, 'TX_ADDED_TO_MEMPOOL'));
            await vi.advanceTimersByTimeAsync(500);
            s.emit(anyMsg(b, 'TX_REMOVED_FROM_MEMPOOL'));
            await vi.advanceTimersByTimeAsync(8_100);
            expect(got.map(g => g.txids)).toEqual([[a], null, null, null]);
            stop();
        } finally {
            vi.useRealTimers();
        }
    });

    it('calls merged while waiting: txids add up; a beat or any call for everything in the merge reads everything, on the timer and when the call comes late', async () => {
        vi.useFakeTimers();
        try {
            const f = fake();
            const { got, stop } = watching(f);
            await vi.advanceTimersByTimeAsync(5);
            const s = f.sockets[0]!;
            const [a, b, c, d] = ids(4) as [string, string, string, string];
            // Txids only: their union, once.
            await toPhase(1000);
            s.emit(anyMsg(a, 'TX_ADDED_TO_MEMPOOL'));
            s.emit(anyMsg(b, 'TX_ADDED_TO_MEMPOOL'));
            s.emit(anyMsg(c, 'TX_ADDED_TO_MEMPOOL'));
            await vi.advanceTimersByTimeAsync(450);
            expect(got).toEqual([
                { beat: false, txids: [a] },
                { beat: false, txids: [b, c].sort() },
            ]);
            // A reconnect in the merge: everything.
            await toPhase(1000);
            got.length = 0;
            s.emit(anyMsg(a, 'TX_ADDED_TO_MEMPOOL'));
            s.emit(anyMsg(b, 'TX_ADDED_TO_MEMPOOL'));
            s.config.onReconnect?.(undefined as never);
            await vi.advanceTimersByTimeAsync(450);
            expect(got.slice(0, 2)).toEqual([
                { beat: false, txids: [a] },
                { beat: false, txids: null },
            ]);
            // The beat (at 25 s) merged with news, on the timer: everything, and not a beat that may be let pass.
            await toPhase(24_900);
            got.length = 0;
            s.emit(anyMsg(c, 'TX_ADDED_TO_MEMPOOL'));
            await vi.advanceTimersByTimeAsync(150); // the beat comes, and waits
            s.emit(anyMsg(d, 'TX_ADDED_TO_MEMPOOL'));
            await vi.advanceTimersByTimeAsync(400);
            expect(got.slice(0, 2)).toEqual([
                { beat: false, txids: [c] },
                { beat: false, txids: null },
            ]);
            // The same when the waiting call's timer is late and the next call goes at once: merged into it.
            await toPhase(24_900);
            got.length = 0;
            s.emit(anyMsg(c, 'TX_ADDED_TO_MEMPOOL'));
            await vi.advanceTimersByTimeAsync(150); // the beat waits
            vi.setSystemTime(Date.now() + 1000); // its timer has not run yet
            s.emit(anyMsg(d, 'TX_ADDED_TO_MEMPOOL'));
            expect(got).toEqual([
                { beat: false, txids: [c] },
                { beat: false, txids: null },
            ]);
            await vi.advanceTimersByTimeAsync(400);
            expect(got).toHaveLength(2); // the waiting call went with it, not on its own
            // A beat with news at once, alone, on the late path: still everything.
            await toPhase(24_900);
            got.length = 0;
            s.emit(anyMsg(c, 'TX_ADDED_TO_MEMPOOL'));
            await vi.advanceTimersByTimeAsync(150);
            vi.setSystemTime(Date.now() + 1000);
            s.config.onReconnect?.(undefined as never);
            expect(got[1]).toEqual({ beat: false, txids: null });
            stop();
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('lookup', () => {
    it('final / seen / absent (404) / unknown (other errors, bad txid)', async () => {
        const f = fake();
        expect(await f.chain.lookup!(txid)).toBe('absent');
        f.st.txs.set(txid, chronikTx(txid, false));
        expect(await f.chain.lookup!(txid)).toBe('seen');
        f.st.txs.set(txid, chronikTx(txid, true));
        expect(await f.chain.lookup!(txid)).toBe('final');
        const g = fake();
        g.client.tx = async () => {
            throw new Error('Error connecting to known Chronik instances');
        };
        expect(await g.chain.lookup!(txid)).toBe('unknown');
        const before = f.calls.tx.length;
        expect(await f.chain.lookup!(txid.toUpperCase())).toBe('unknown');
        expect(await f.chain.lookup!('../x')).toBe('unknown');
        expect(f.calls.tx.length).toBe(before);
    });
});

describe('privacy', () => {
    it('holders: only scripts the node coloured with this token, with atoms, and no mint baton', async () => {
        const id = 'ab'.repeat(32);
        const f = fake();
        const asked: string[] = [];
        const A = '76a914' + '11'.repeat(20) + '88ac';
        const B = 'a914' + '22'.repeat(20) + '87';
        (f.client as { tokenId?: unknown }).tokenId = (t: string) => {
            asked.push(t);
            return {
                utxos: async () => ({
                    utxos: [
                        { script: A.toUpperCase(), token: { tokenId: id, atoms: 1n, isMintBaton: false } },
                        { script: A, token: { tokenId: id, atoms: 5n, isMintBaton: false } },
                        { script: B, token: { tokenId: id, atoms: 0n, isMintBaton: true } },
                        { script: '76a914' + '33'.repeat(20) + '88ac', token: { tokenId: 'cd'.repeat(32), atoms: 9n, isMintBaton: false } },
                        { script: '76a914' + '44'.repeat(20) + '88ac', token: { tokenId: id, atoms: 0n, isMintBaton: false } },
                        { script: '76a914' + '55'.repeat(20) + '88ac' },
                    ],
                }),
            };
        };
        const chain = createChronikChain({ client: f.client });
        expect(await chain.holders!(id)).toEqual([A]);
        expect(asked).toEqual([id]);
        // Not a token id: nothing is asked.
        expect(await chain.holders!('nope')).toEqual([]);
        expect(asked.length).toBe(1);
        // A node that cannot answer is an error, never "nobody holds it".
        const none = createChronikChain({ client: fake().client });
        await expect(none.holders!(id)).rejects.toBeInstanceOf(ChainError);
    });

    it('everSpent: true when a transaction spends from the package, and when the history is too long to read', async () => {
        const f = fake();
        const chain = createChronikChain({ client: f.client });
        const own = '76a914' + toHex(key.pkh) + '88ac';
        const tx = (script: string): ChronikTxLike => ({ txid, isFinal: true, timeFirstSeen: 1, inputs: [{ prevOut: { txid, outIdx: 0 }, outputScript: script }], outputs: [] });
        f.st.history = { txs: [tx('76a914' + '11'.repeat(20) + '88ac')], numTxs: 1 };
        expect(await chain.everSpent!(key.address)).toBe(false);
        f.st.history = { txs: [tx('76a914' + '11'.repeat(20) + '88ac'), tx(own.toUpperCase())], numTxs: 2 };
        expect(await chain.everSpent!(key.address)).toBe(true);
        // More history than is read through: the safe answer.
        f.st.history = { txs: [tx('76a914' + '11'.repeat(20) + '88ac')], numTxs: 5000 };
        expect(await chain.everSpent!(key.address)).toBe(true);
        await expect(chain.everSpent!('nope')).rejects.toBeInstanceOf(ChainError);
    });

    it('validate: a verdict is clean only when every field says so in so many words', async () => {
        const f = fake();
        const id = 'ab'.repeat(32);
        const entry = { tokenId: id, txType: 'SEND', isInvalid: false, burnSummary: '', failedColorings: [], actualBurnAtoms: 0n, burnsMintBatons: false };
        const token = { tokenId: id, tokenType: { protocol: 'ALP', type: 'ALP_TOKEN_TYPE_STANDARD', number: 0 }, atoms: 5n, isMintBaton: false };
        let answer: unknown = { tokenStatus: 'TOKEN_STATUS_NORMAL', tokenEntries: [entry], tokenFailedParsings: [], outputs: [{}, { token }, {}] };
        (f.client as { validateRawTx?: unknown }).validateRawTx = async () => answer;
        const chain = createChronikChain({ client: f.client });
        expect(await chain.validate!(new Uint8Array(1))).toEqual({
            normal: true,
            failedParsings: 0,
            entries: [{ tokenId: id, send: true, clean: true }],
            outputs: [null, { tokenId: id, atoms: 5n, baton: false }, null],
        });
        for (const bad of [{ isInvalid: true }, { burnSummary: 'burn' }, { failedColorings: [{}] }, { actualBurnAtoms: 1n }, { burnsMintBatons: true }, { actualBurnAtoms: undefined }]) {
            answer = { tokenStatus: 'TOKEN_STATUS_NORMAL', tokenEntries: [{ ...entry, ...bad }], tokenFailedParsings: [], outputs: [] };
            expect((await chain.validate!(new Uint8Array(1))).entries[0]!.clean).toBe(false);
        }
        answer = { tokenStatus: 'TOKEN_STATUS_NON_TOKEN', tokenEntries: [], outputs: [{ token: { junk: 1 } }] };
        const v = await chain.validate!(new Uint8Array(1));
        expect(v.normal).toBe(false);
        expect(v.failedParsings).toBe(1); // a missing list is not "none"
        expect(v.outputs[0]).toMatchObject({ baton: true });
        // A node that cannot be asked is an error, never a pass.
        await expect(createChronikChain({ client: fake().client }).validate!(new Uint8Array(1))).rejects.toBeInstanceOf(ChainError);
    });

    it('no-request-carries-the-link-or-a-key', async () => {
        const secret = new Uint8Array(16).fill(5); // the secret behind `key`
        const link = encodeLink({ version: 1, secret, wrapper: 'lixi', wish: 'hi' }, 'https://egift.cash');
        const fragment = link.slice(link.indexOf('#') + 1);
        const secretB64 = fragment.split('.')[2]!;
        const forbidden = [toHex(secret), secretB64, toHex(key.sk), fragment, link];

        const f = fake();
        f.st.utxos = [{ outpoint: { txid: parentTxid, outIdx: 1 }, sats: 10000n, isFinal: true }];
        f.st.txs.set(parentTxid, chronikTx(parentTxid, true, { outputs: [{}, { spentBy: { txid } }] }));
        const seen: string[] = [];
        const record = (v: unknown): void => {
            if (typeof v === 'string') seen.push(v);
            else if (v instanceof Uint8Array) {
                seen.push(toHex(v));
                seen.push(String.fromCharCode(...v));
            } else if (typeof v === 'bigint' || typeof v === 'number') seen.push(String(v));
            else if (Array.isArray(v)) v.forEach(record);
            else if (v !== null && typeof v === 'object') Object.values(v).forEach(record);
        };
        const spyFn = <T extends object>(obj: T): T =>
            new Proxy(obj, {
                get(target, prop, recv) {
                    const val = Reflect.get(target, prop, recv);
                    if (typeof val !== 'function') return val;
                    return (...args: unknown[]) => {
                        args.forEach(record);
                        const out = val.apply(target, args);
                        return out !== null && typeof out === 'object' && !(out instanceof Promise) ? spyFn(out) : out;
                    };
                },
            });
        const chain = createChronikChain({ client: spyFn(f.client) });

        await chain.read(key.address);
        await chain.broadcast(sweep.raw);
        f.st.txs.set(txid, chronikTx(txid, false));
        const p = chain.settle(txid, key.address, { timeoutMs: 100, recheckMs: 20, outpoints: sweep.spent });
        await tick(5);
        f.sockets[0]!.emit(txMsg(txid, 'TX_FINALIZED'));
        await p;
        await chain.lookup!(txid);
        const stop = chain.watch(key.address, () => {});
        await tick(5);
        stop();

        expect(seen.length).toBeGreaterThan(5);
        expect(seen.some(s => s.includes(key.address))).toBe(true); // the recorder works
        for (const s of seen) for (const bad of forbidden) expect(s.includes(bad), `request carried ${bad}`).toBe(false);
    });
});

describe('a second opinion before anything is signed', () => {
    const coin = (over: Partial<ChronikUtxoLike> = {}): ChronikUtxoLike => ({ outpoint: { txid: '01'.repeat(32), outIdx: 0 }, sats: 5000n, isFinal: true, ...over });
    const tokenCoin = (): ChronikUtxoLike => ({
        outpoint: { txid: '02'.repeat(32), outIdx: 1 },
        sats: 546n,
        isFinal: true,
        token: { tokenId: 'a1'.repeat(32), tokenType: { protocol: 'ALP', type: 'ALP_TOKEN_TYPE_STANDARD' }, atoms: 500n, isMintBaton: false },
    });
    const operators = (n: number) => Array.from({ length: n }, () => fake());

    it('every host belongs to exactly one operator, and there are enough operators to outvote one', () => {
        expect(CHRONIK_OPERATORS.flat().sort()).toEqual([...CHRONIK_HOSTS].sort());
        expect(CHRONIK_OPERATORS.length).toBeGreaterThanOrEqual(3);
    });

    it('readChecked: the answer most operators give, and a liar is outvoted', async () => {
        const ops = operators(4);
        for (const o of ops) o.st.utxos = [coin(), tokenCoin()];
        // The first operator (the one asked first for everything else) hides that the second coin carries a token.
        ops[0]!.st.utxos = [coin(), { ...tokenCoin(), token: undefined }];
        const chain = createChronikChain({ client: ops[0]!.client, peers: ops.map(o => o.client), agree: 2 });
        // The plain read believes the first node...
        expect((await chain.read(key.address)).coins.every(c => !c.token)).toBe(true);
        // ...what a sweep is signed from does not.
        const s = await chain.readChecked!(key.address);
        expect(s.coins.map(c => c.token)).toEqual([false, true]);
        expect(s.coins[1]!.tokenInfo).toMatchObject({ tokenId: 'a1'.repeat(32), atoms: 500n });
    });

    it('readChecked: two answers that differ, or one answer alone, is no answer', async () => {
        const two = operators(2);
        two[0]!.st.utxos = [coin()];
        two[1]!.st.utxos = [coin({ sats: 6000n })];
        await expect(createChronikChain({ client: two[0]!.client, peers: two.map(o => o.client), agree: 2 }).readChecked!(key.address)).rejects.toMatchObject({ code: 'disagree' });
        const lonely = operators(3);
        lonely[0]!.st.utxos = [coin()];
        lonely[1]!.st.readError = Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
        lonely[2]!.st.readError = Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
        await expect(createChronikChain({ client: lonely[0]!.client, peers: lonely.map(o => o.client), agree: 2 }).readChecked!(key.address)).rejects.toMatchObject({ code: 'offline' });
    }, 10_000);

    it('a host that stalls is put last: the next call starts with the next host', () => {
        expect(nextHostFirst(['a', 'b', 'c'])).toEqual(['b', 'c', 'a']);
        expect(nextHostFirst(['a'])).toEqual(['a']);
        expect(nextHostFirst([])).toEqual([]);
    });

    it('by default one trusted node is enough: what is signed from is what the connected node says', async () => {
        const one = operators(1);
        one[0]!.st.utxos = [coin()];
        const s = await createChronikChain({ client: one[0]!.client, peers: one.map(o => o.client) }).readChecked!(key.address);
        expect(s.kind).toBe('funded');
        expect(s.coins).toHaveLength(1);
    });

    it('readChecked: finality and height may lag on one node without breaking the agreement', async () => {
        const ops = operators(3);
        ops[0]!.st.utxos = [coin({ isFinal: false, blockHeight: -1 })];
        ops[1]!.st.utxos = [coin({ isFinal: true, blockHeight: 900 })];
        ops[2]!.st.utxos = [coin({ isFinal: true, blockHeight: 900 })];
        const s = await createChronikChain({ client: ops[0]!.client, peers: ops.map(o => o.client), agree: 2 }).readChecked!(key.address);
        expect(s.kind).toBe('funded');
        expect(s.xecSats).toBe(5000n);
    });

    it('validate: the node that would relay a burn is not the only one asked', async () => {
        const clean = { tokenStatus: 'TOKEN_STATUS_NORMAL', tokenEntries: [{ tokenId: 'a1'.repeat(32), txType: 'SEND', isInvalid: false, burnSummary: '', failedColorings: [], actualBurnAtoms: 0n, burnsMintBatons: false }], tokenFailedParsings: [], outputs: [{}, {}] };
        const burning = { ...clean, tokenEntries: [{ ...clean.tokenEntries[0]!, burnSummary: 'Unexpected burn', actualBurnAtoms: 500n }] };
        const ops = operators(3);
        // The first says "clean"; the two others see the burn.
        (ops[0]!.client as { validateRawTx?: unknown }).validateRawTx = async () => clean;
        (ops[1]!.client as { validateRawTx?: unknown }).validateRawTx = async () => burning;
        (ops[2]!.client as { validateRawTx?: unknown }).validateRawTx = async () => burning;
        const v = await createChronikChain({ client: ops[0]!.client, peers: ops.map(o => o.client), agree: 2 }).validate!(new Uint8Array(1));
        expect(v.entries[0]!.clean).toBe(false);
        // One voice alone is no verdict.
        const solo = operators(2);
        (solo[0]!.client as { validateRawTx?: unknown }).validateRawTx = async () => clean;
        await expect(createChronikChain({ client: solo[0]!.client, peers: solo.map(o => o.client), agree: 2 }).validate!(new Uint8Array(1))).rejects.toBeInstanceOf(ChainError);
    });

    it('a node that accepts a call and never answers does not hang the page', async () => {
        vi.useFakeTimers();
        try {
            const f = fake();
            f.client.address = () => ({ utxos: () => new Promise(() => {}), history: async () => f.st.history });
            const chain = createChronikChain({ client: f.client });
            let err: unknown;
            void chain.read(key.address).catch(e => (err = e));
            await vi.advanceTimersByTimeAsync(10_500);
            expect(err).toBeInstanceOf(ChainError);
            expect((err as ChainError).code).toBe('offline');
        } finally {
            vi.useRealTimers();
        }
    });
});


describe('a timed gift\'s address (P2SH)', () => {
    const place = lockedPlace(key, T_2027);

    it('is read, checked, looked back on, settled and watched like any package address', async () => {
        const f = fake();
        expect(place.address.startsWith('ecash:p')).toBe(true);
        f.st.utxos = [{ outpoint: { txid: '01'.repeat(32), outIdx: 0 }, sats: 5000n, isFinal: true }];
        expect((await f.chain.read(place.address)).xecSats).toBe(5000n);
        expect((await f.chain.readChecked!(place.address)).xecSats).toBe(5000n);
        f.st.history = { txs: [chronikTx(otherTxid, true, { inputs: [{ prevOut: { txid: parentTxid, outIdx: 0 }, outputScript: '76a914' + '11'.repeat(20) + '88ac' }], outputs: [{ sats: 5000n, outputScript: place.script }] })], numTxs: 1 };
        expect(await f.chain.past!(place.address)).toEqual([{ txid: otherTxid, inputs: ['76a914' + '11'.repeat(20) + '88ac'], prevOuts: [{ txid: parentTxid, outIdx: 0 }], outputs: [{ sats: 5000n, script: place.script }], time: 1_700_000_000 }]);
        // Only ever under its one spelling, and never the plain address of the same key.
        expect(new Set(f.calls.address)).toEqual(new Set([place.address]));
        expect(f.calls.address).not.toContain(key.address);
        // Settled by its own address.
        f.st.txs.set(txid, chronikTx(txid, true));
        expect(await f.chain.settle(txid, place.address, { timeoutMs: 200 })).toBe('final');
        // Watched: a socket is opened and subscribed to that address, and a message there is heard.
        let heard = 0;
        const stop = f.chain.watch(place.address, () => heard++);
        await tick();
        const sock = f.sockets[f.sockets.length - 1]!;
        expect(sock.subs).toEqual([place.address]);
        sock.emit(txMsg(otherTxid, 'TX_ADDED_TO_MEMPOOL'));
        expect(heard).toBe(1);
        stop();
        expect(sock.closed).toBe(true);
    });

    it('everSpent: the script an input spent from is spelled as a timed gift\'s is', async () => {
        const f = fake();
        const tx = (script: string): ChronikTxLike => ({ txid, isFinal: true, timeFirstSeen: 1, inputs: [{ prevOut: { txid, outIdx: 0 }, outputScript: script }], outputs: [] });
        expect(place.script).toBe('a914' + toHex(place.hash) + '87');
        // The plain script of the same hash, or of the same key, is not this gift's.
        f.st.history = { txs: [tx('76a914' + toHex(place.hash) + '88ac'), tx('76a914' + toHex(key.pkh) + '88ac')], numTxs: 2 };
        expect(await f.chain.everSpent!(place.address)).toBe(false);
        f.st.history = { txs: [tx('76a914' + '11'.repeat(20) + '88ac'), tx(place.script.toUpperCase())], numTxs: 2 };
        expect(await f.chain.everSpent!(place.address)).toBe(true);
        // And a plain gift's history is not spent by a P2SH script of its hash.
        f.st.history = { txs: [tx('a914' + toHex(key.pkh) + '87')], numTxs: 1 };
        expect(await f.chain.everSpent!(key.address)).toBe(false);
    });
});

describe('a transaction whose lock time has not come', () => {
    it('is its own refusal: "early", by the node\'s reject reason or its message, in any case, and never "rejected" or "conflict"', () => {
        for (const said of [
            'bad-txns-nonfinal',
            'non-final transaction',
            'Non-Final Transaction',
            'BAD-TXNS-NONFINAL',
            'Failed getting /broadcast-tx (): 400: Broadcast failed: Transaction rejected by mempool: bad-txns-nonfinal, non-final transaction',
            '400: Broadcast failed: Transaction rejected by mempool: non-final transaction (code 64)',
        ]) {
            expect(mapBroadcastError(new Error(said)).code, said).toBe('early');
            expect(mapBroadcastError(said).code, said).toBe('early');
        }
        // An error that also carries a code (as a network error does) is still the node's refusal when the node put it into words.
        expect(mapBroadcastError(Object.assign(new Error('bad-txns-nonfinal'), { code: 'ERR_BAD_REQUEST' })).code).toBe('early');
        // The other refusals are what they were.
        expect(mapBroadcastError(new Error('txn-mempool-conflict')).code).toBe('conflict');
        expect(mapBroadcastError(new Error('bad-txns-inputs-missingorspent')).code).toBe('conflict');
        expect(mapBroadcastError(new Error('min relay fee not met')).code).toBe('rejected');
        expect(mapBroadcastError(new Error('mandatory-script-verify-flag-failed (Locktime requirement not satisfied)')).code).toBe('rejected');
        expect(mapBroadcastError(new Error('Error connecting to known Chronik instances')).code).toBe('offline');
    });

    it('broadcast and validate both say so', async () => {
        const f = fake();
        f.st.broadcastError = new Error('Failed getting /broadcast-tx (): 400: Broadcast failed: Transaction rejected by mempool: bad-txns-nonfinal, non-final transaction');
        await expect(f.chain.broadcast(sweep.raw)).rejects.toMatchObject({ code: 'early' });
        f.client.validateRawTx = async () => {
            throw new Error('400: non-final transaction');
        };
        await expect(createChronikChain({ client: f.client }).validate!(sweep.raw)).rejects.toMatchObject({ code: 'early' });
    });
});

describe('the chain\'s clock', () => {
    const TIP = 900_000;
    const block = (i: number, over: Partial<{ hash: string; prevHash: string; height: number; timestamp: number }> = {}) => ({
        hash: 'b' + String(TIP - 10 + i).padStart(63, '0'),
        prevHash: 'b' + String(TIP - 11 + i).padStart(63, '0'),
        height: TIP - 10 + i,
        timestamp: T_2027 + i * 600,
        ...over,
    });
    function clocked(blocks: ReturnType<typeof block>[], tipHeight = TIP) {
        const f = fake();
        const asked: [number, number][] = [];
        f.client.blockchainInfo = async () => ({ tipHash: 'x', tipHeight });
        f.client.blocks = async (a, b) => {
            asked.push([a, b]);
            return blocks;
        };
        return { ...f, asked, chain: createChronikChain({ client: f.client }) };
    }
    const eleven = (): ReturnType<typeof block>[] => Array.from({ length: 11 }, (_, i) => block(i));

    it('chainTime: the tip\'s height and time, and the newest eleven stamps, oldest first', async () => {
        const c = clocked(eleven());
        const t = await c.chain.chainTime!();
        expect(c.asked).toEqual([[TIP - 10, TIP]]);
        expect(t.height).toBe(TIP);
        expect(t.time).toBe(T_2027 + 6000);
        expect(t.times).toEqual(Array.from({ length: 11 }, (_, i) => T_2027 + i * 600));
        // In whatever order the node lists them; and stamps that do not rise are given as they are.
        const odd = eleven().map((b, i) => (i === 4 ? { ...b, timestamp: T_2027 - 999 } : b));
        expect((await clocked([...odd].reverse()).chain.chainTime!()).times[4]).toBe(T_2027 - 999);
        // A node that does not name hashes is believed on heights alone.
        const bare = eleven().map(b => ({ height: b.height, timestamp: b.timestamp })) as ReturnType<typeof block>[];
        expect((await clocked(bare).chain.chainTime!()).time).toBe(T_2027 + 6000);
    });

    it('an answer that does not hold together is no answer', async () => {
        const all = eleven();
        for (const [why, blocks, tip] of [
            ['ten blocks', all.slice(1), TIP],
            ['twelve', [block(-1), ...all], TIP],
            ['a height twice', all.map((b, i) => (i === 3 ? { ...b, height: b.height + 1 } : b)), TIP],
            ['not up to the tip', all, TIP + 1],
            ['a block that is not its parent\'s child', all.map((b, i) => (i === 6 ? { ...b, prevHash: 'f'.repeat(64) } : b)), TIP],
            ['a stamp of zero', all.map((b, i) => (i === 10 ? { ...b, timestamp: 0 } : b)), TIP],
            ['a stamp that is no number', all.map((b, i) => (i === 2 ? { ...b, timestamp: Number.NaN } : b)), TIP],
            ['a tip too low to have eleven blocks', all, 5],
        ] as const) {
            await expect(clocked([...blocks], tip).chain.chainTime!(), why).rejects.toBeInstanceOf(ChainError);
        }
        // A node that cannot be asked, or does not answer.
        await expect(fake().chain.chainTime!()).rejects.toMatchObject({ code: 'offline' });
        const down = clocked(all);
        down.client.blocks = async () => {
            throw new Error('Error connecting to known Chronik instances');
        };
        await expect(createChronikChain({ client: down.client }).chainTime!()).rejects.toMatchObject({ code: 'offline' });
    });

    it('onBlock: told at each block message where the client can ask for them, and on the slow beat in any case', async () => {
        vi.useFakeTimers();
        try {
            // A client whose socket can subscribe to blocks.
            const f = fake();
            const subscribed: number[] = [];
            const plainWs = f.client.ws.bind(f.client);
            f.client.ws = config => Object.assign(plainWs(config), { subscribeToBlocks: () => void subscribed.push(1) });
            let n = 0;
            const stop = createChronikChain({ client: f.client }).onBlock!(() => n++);
            expect(subscribed).toEqual([1]);
            const sock = f.sockets[0]!;
            // It asks for blocks, not for any address.
            expect(sock.subs).toEqual([]);
            sock.emit({ type: 'Block', msgType: 'BLK_CONNECTED', blockHash: 'x', blockHeight: 1, blockTimestamp: 1 } as WsMsgClient);
            expect(n).toBe(1);
            sock.emit({ type: 'Block', msgType: 'BLK_FINALIZED', blockHash: 'x', blockHeight: 1, blockTimestamp: 1 } as WsMsgClient);
            expect(n).toBe(2);
            // A transaction somewhere is not a block.
            sock.emit(txMsg(otherTxid, 'TX_ADDED_TO_MEMPOOL'));
            expect(n).toBe(2);
            // The beat: every 25 seconds, socket or no socket.
            vi.advanceTimersByTime(25_000);
            expect(n).toBe(3);
            sock.config.onReconnect?.(undefined as never);
            expect(n).toBe(4);
            stop();
            expect(sock.closed).toBe(true);
            sock.emit({ type: 'Block', msgType: 'BLK_CONNECTED', blockHash: 'x', blockHeight: 2, blockTimestamp: 2 } as WsMsgClient);
            vi.advanceTimersByTime(60_000);
            expect(n).toBe(4);

            // A client that cannot: no socket is kept, and the beat does the work.
            const g = fake();
            let m = 0;
            const stop2 = g.chain.onBlock!(() => m++);
            expect(g.sockets[0]!.closed).toBe(true);
            vi.advanceTimersByTime(25_000);
            expect(m).toBe(1);
            vi.advanceTimersByTime(50_000);
            expect(m).toBe(3);
            stop2();
            vi.advanceTimersByTime(50_000);
            expect(m).toBe(3);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('a lost race is proved only by a final transaction that is not ours (spender, lostFor)', () => {
    const spent = [{ txid: parentTxid, outIdx: 1 }];
    const parentSpentBy = (by: string): ChronikTxLike => chronikTx(parentTxid, true, { inputs: [], outputs: [{}, { spentBy: { txid: by } }] });

    it('one node says another transaction spent our coin while ours later turns final: never "gone", nothing more is sent', async () => {
        setLostWaitForTests(0);
        const ops = [fake(), fake()];
        // The node the page talks to holds the competitor, not final; it does not know ours.
        ops[0]!.st.txs.set(parentTxid, parentSpentBy(otherTxid));
        ops[0]!.st.txs.set(otherTxid, chronikTx(otherTxid, false));
        // The other operator holds ours.
        ops[1]!.st.txs.set(parentTxid, parentSpentBy(txid));
        ops[1]!.st.txs.set(txid, chronikTx(txid, false));
        const chain = createChronikChain({ client: ops[0]!.client, peers: ops.map(o => o.client) });
        let asks = 0;
        const real = chain.spender!;
        chain.spender = async (o, ours) => {
            // Avalanche finalises ours while the page is still asking.
            if (++asks === 3) ops[0]!.st.txs.set(txid, chronikTx(txid, true));
            return real(o, ours);
        };
        expect(await lostFor(chain, key.address, { txid, spent }, dest.address)).toBe('unsure');
        expect(asks).toBe(5);
        expect(ops[0]!.calls.broadcast + ops[1]!.calls.broadcast).toBe(0);
        // Once ours is final, the spender is never named, whatever a node says of the parent.
        expect(await chain.spender!(spent, txid)).toBeNull();
    });

    it('ours final: no spender is ever named, even when a node says a final competitor spent the coin', async () => {
        const f = fake();
        f.st.txs.set(parentTxid, parentSpentBy(otherTxid));
        f.st.txs.set(otherTxid, chronikTx(otherTxid, true));
        f.st.txs.set(txid, chronikTx(txid, true));
        expect(await f.chain.spender!(spent, txid)).toBeNull();
    });

    it('the competitor final: named, and "gone" when it pays someone else; operators that must agree must name the same one', async () => {
        setLostWaitForTests(0);
        const f = fake();
        f.st.txs.set(parentTxid, parentSpentBy(otherTxid));
        f.st.txs.set(otherTxid, chronikTx(otherTxid, true));
        expect(await f.chain.spender!(spent, txid)).toBe(otherTxid);
        expect(await lostFor(f.chain, key.address, { txid, spent }, dest.address)).toBe('gone');
        // Two operators must agree, and one of them holds ours: no proof.
        const ops = [fake(), fake()];
        ops[0]!.st.txs.set(parentTxid, parentSpentBy(otherTxid));
        ops[0]!.st.txs.set(otherTxid, chronikTx(otherTxid, true));
        ops[1]!.st.txs.set(parentTxid, parentSpentBy(txid));
        ops[1]!.st.txs.set(txid, chronikTx(txid, false));
        expect(await createChronikChain({ client: ops[0]!.client, peers: ops.map(o => o.client), agree: 2 }).spender!(spent, txid)).toBeNull();
        ops[1]!.st.txs.set(parentTxid, parentSpentBy(otherTxid));
        ops[1]!.st.txs.set(otherTxid, chronikTx(otherTxid, true));
        expect(await createChronikChain({ client: ops[0]!.client, peers: ops.map(o => o.client), agree: 2 }).spender!(spent, txid)).toBe(otherTxid);
    });
});

describe('toDetail: txid, time and the token of each output', () => {
    const tokenOut = { sats: 546n, outputScript: '76A914' + '11'.repeat(20) + '88AC', token: { tokenId: 'ab'.repeat(32), tokenType: { protocol: 'ALP', type: 'ALP_TOKEN_TYPE_STANDARD' }, atoms: 12n, isMintBaton: false } };
    it('reads when first seen first (as takenAt), else the block time, else none; names the coin each input spends; colours outputs as the node does', () => {
        const d = toDetail(chronikTx(otherTxid, true, { timeFirstSeen: 1_700_000_500, block: { timestamp: 1_700_000_000, height: 5 }, outputs: [tokenOut, { sats: 1000n, outputScript: '6a50' }] }));
        expect(d).toEqual({
            txid: otherTxid,
            inputs: [''],
            prevOuts: [{ txid: parentTxid, outIdx: 1 }],
            outputs: [
                { sats: 546n, script: '76a914' + '11'.repeat(20) + '88ac', token: { tokenId: 'ab'.repeat(32), kind: 'alp', atoms: 12n, baton: false } },
                { sats: 1000n, script: '6a50' },
            ],
            height: 5,
            time: 1_700_000_500,
        });
        expect(toDetail(chronikTx(otherTxid, true, { timeFirstSeen: 0, block: { timestamp: 1_700_000_000, height: 5 } })).time).toBe(1_700_000_000);
        expect(toDetail(chronikTx(otherTxid, false, { timeFirstSeen: 1_700_000_500 })).time).toBe(1_700_000_500);
        // A coin the node names badly is not named.
        expect(toDetail(chronikTx(otherTxid, false, { inputs: [{ prevOut: { txid: 'nope', outIdx: 0 } }, { prevOut: { txid: parentTxid, outIdx: -1 } }] })).prevOuts).toEqual([null, null]);
        expect('time' in toDetail(chronikTx(otherTxid, false, { timeFirstSeen: 0 }))).toBe(false);
        // Each input's own script, when the node gives them (a timed gift's take reveals its key): lowercase hex, '' for one not hex.
        expect(toDetail(chronikTx(otherTxid, false, { inputs: [{ prevOut: { txid: parentTxid, outIdx: 0 }, inputScript: '41AB' }, { prevOut: { txid: parentTxid, outIdx: 1 }, inputScript: 'zz' }] })).unlocks).toEqual(['41ab', '']);
        expect('unlocks' in toDetail(chronikTx(otherTxid, false))).toBe(false);
        expect('txid' in toDetail(chronikTx('nope', false))).toBe(false);
    });
});

describe('takenBy: where a taken gift went, from the transaction already read for takenAt', () => {
    const own = key.place.script;
    const fundTxid = '01'.repeat(32);
    const take = (over: Partial<ChronikTxLike> = {}): ChronikTxLike =>
        chronikTx(otherTxid, true, {
            timeFirstSeen: 1_750_000_000,
            inputs: [{ prevOut: { txid: fundTxid, outIdx: 0 }, outputScript: own }],
            outputs: [{ sats: 9_800n, outputScript: dest.place.script }],
            ...over,
        });

    it('set when the one take emptied the gift to one script, with no read of its own', async () => {
        const f = fake();
        f.st.history = { txs: [take()], numTxs: 2 };
        expect(await f.chain.read(key.address)).toMatchObject({ kind: 'taken', takenAt: 1_750_000_000, takenBy: { script: dest.place.script, sats: 9_800n } });
        // One utxos read and one page of one transaction: nothing more.
        expect(f.calls.address.length).toBe(2);
        expect(f.calls.tx.length).toBe(0);
        // Several coins of ONE funding in one take; a token with its SEND.
        f.st.history = {
            txs: [
                take({
                    inputs: [
                        { prevOut: { txid: fundTxid, outIdx: 0 }, outputScript: own },
                        { prevOut: { txid: fundTxid, outIdx: 1 }, outputScript: own },
                        { prevOut: { txid: fundTxid, outIdx: 3 }, outputScript: own.toUpperCase() },
                    ],
                    outputs: [{ sats: 0n, outputScript: '6a50' }, { sats: 546n, outputScript: dest.place.script, token: { tokenId: 'ab'.repeat(32), tokenType: { protocol: 'ALP', type: 'ALP_TOKEN_TYPE_STANDARD' }, atoms: 7n, isMintBaton: false } }, { sats: 9_000n, outputScript: dest.place.script }],
                }),
            ],
            numTxs: 2,
        };
        expect((await f.chain.read(key.address)).takenBy).toEqual({ script: dest.place.script, sats: 9_546n, token: { tokenId: 'ab'.repeat(32), atoms: 7n }, from: fundTxid });
        // The same take of coins made by two transactions (a token sent in a payment of its own, a top-up, someone
        // paying in first): nothing said, the board reads `past`.
        const two = take({ inputs: [{ prevOut: { txid: fundTxid, outIdx: 0 }, outputScript: own }, { prevOut: { txid: '02'.repeat(32), outIdx: 3 }, outputScript: own }] });
        f.st.history = { txs: [two], numTxs: 3 };
        expect('takenBy' in (await f.chain.read(key.address))).toBe(false);
        expect(takenByFrom(two, 3, key.address)).toBeUndefined();
    });

    it('absent when the newest transaction is not plainly the one take', async () => {
        const f = fake();
        const absent = async (txs: ChronikTxLike[], numTxs: number): Promise<boolean> => {
            f.st.history = { txs, numTxs };
            const s = await f.chain.read(key.address);
            return s.kind === 'taken' && !('takenBy' in s);
        };
        // Dust after the take: the newest spends nothing.
        expect(await absent([chronikTx(otherTxid, true, { inputs: [{ prevOut: { txid: fundTxid, outIdx: 0 }, outputScript: '76a914' + '99'.repeat(20) + '88ac' }], outputs: [{ sats: 546n, outputScript: own }] })], 3)).toBe(true);
        // A second round: the history holds a transaction more than the take and its fundings.
        expect(await absent([take()], 3)).toBe(true);
        // A hand sweep paying two scripts.
        expect(await absent([take({ outputs: [{ sats: 5_000n, outputScript: dest.place.script }, { sats: 4_000n, outputScript: '76a914' + '77'.repeat(20) + '88ac' }] })], 2)).toBe(true);
        // A take that also spends a coin that is not the gift's, all to one script.
        expect(await absent([take({ inputs: [{ prevOut: { txid: fundTxid, outIdx: 0 }, outputScript: own }, { prevOut: { txid: '05'.repeat(32), outIdx: 0 }, outputScript: dest.place.script }], outputs: [{ sats: 1_000_000n, outputScript: dest.place.script }] })], 2)).toBe(true);
        // A token left behind at the gift: its coin's funding is one more transaction.
        f.st.utxos = [{ outpoint: { txid: '03'.repeat(32), outIdx: 1 }, sats: 546n, isFinal: true, token: { tokenId: 'x' } }];
        expect(await absent([take()], 3)).toBe(true);
        // ... or it came in the same transaction as the XEC, which the take spent: two transactions, and still nothing
        // said while a coin is at the gift (it may be taken later, by someone else).
        f.st.utxos = [{ outpoint: { txid: fundTxid, outIdx: 1 }, sats: 546n, isFinal: true, token: { tokenId: 'x' } }];
        expect(await absent([take()], 2)).toBe(true);
        f.st.utxos = [];
    });

    it('an earlier partial take with change back to the gift is no longer missed: two makers say nothing', async () => {
        // F pays the gift twice. T1 spends F:0, pays Alice and sends change back. T2 spends F:1 and T1's change, pays
        // Bob. The history is F, T1, T2: two makers, so nothing is said and `past` shows both Alice and Bob.
        const f = fake();
        const t1 = '0a'.repeat(32);
        f.st.history = {
            txs: [take({ inputs: [{ prevOut: { txid: fundTxid, outIdx: 1 }, outputScript: own }, { prevOut: { txid: t1, outIdx: 1 }, outputScript: own }], outputs: [{ sats: 7_000n, outputScript: dest.place.script }] })],
            numTxs: 3,
        };
        expect('takenBy' in (await f.chain.read(key.address))).toBe(false);
        // T2 spending T1's change alone: one maker, but three transactions.
        expect(takenByFrom(take({ inputs: [{ prevOut: { txid: t1, outIdx: 1 }, outputScript: own }] }), 3, key.address)).toBeUndefined();
    });

    it('change back to the gift is no one\'s share; a timed gift is read at its own script', async () => {
        const f = fake();
        f.st.history = { txs: [take({ outputs: [{ sats: 4_000n, outputScript: dest.place.script }, { sats: 100n, outputScript: own }] })], numTxs: 2 };
        expect((await f.chain.read(key.address)).takenBy).toEqual({ script: dest.place.script, sats: 4_000n, from: fundTxid });
        const place = lockedPlace(key, T_2027);
        expect(takenByFrom(take({ inputs: [{ prevOut: { txid: fundTxid, outIdx: 0 }, outputScript: place.script }] }), 2, place.address)).toEqual({ script: dest.place.script, sats: 9_800n, from: fundTxid });
        // The plain address of the same key does not spend from the lock place.
        expect(takenByFrom(take({ inputs: [{ prevOut: { txid: fundTxid, outIdx: 0 }, outputScript: place.script }] }), 2, key.address)).toBeUndefined();
    });
});
