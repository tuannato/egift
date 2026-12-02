import { beforeEach, describe, expect, it } from 'vitest';
import { toHex } from 'ecash-lib';
import { forgetSweeps, lostFor, setAbsentWaitForTests, setLostWaitForTests, signedHere, takeHome } from './flow';
import { createDemoChain } from './chain/demo';
import { decodeFragment, encodeLink, newSecret } from './link';
import { CAP_SATS } from './limits';
import { ChainError } from './types';
import type { Chain, PackageState, Settlement } from './types';
import { T_2027, plainGift } from './testkit';
import { Tx } from 'ecash-lib';
import { lockedPlace } from './lock';
import type { CoinToken, TokenKind } from './types';

let seed = 0;
/** A fresh package key per scenario, so remembered sweeps never leak between them. */
const freshKey = () => plainGift(new Uint8Array(16).fill(++seed));
const to = plainGift(new Uint8Array(16).fill(250)).address;
const to2 = plainGift(new Uint8Array(16).fill(251)).address;

/** Wrap a chain, count what the flow does to it, and keep every raw tx sent. */
function spy(chain: Chain, over: Partial<Chain> = {}) {
    const calls = { read: 0, broadcast: 0, settle: 0, lookup: 0 };
    const raws: string[] = [];
    const wrapped: Chain = {
        read: a => (calls.read++, (over.read ?? chain.read)(a)),
        broadcast: r => (calls.broadcast++, raws.push(toHex(r)), (over.broadcast ?? chain.broadcast)(r)),
        settle: (t, a, o) => (calls.settle++, (over.settle ?? chain.settle)(t, a, o)),
        watch: chain.watch,
    };
    const lookup = 'lookup' in over ? over.lookup : chain.lookup;
    if (lookup !== undefined) wrapped.lookup = t => (calls.lookup++, lookup(t));
    return { chain: wrapped, calls, raws };
}

/** settle with a short timeout, so "unknown" comes fast. */
const quick = (demo: Chain) => ({ settle: (t: string, a: string, o?: Parameters<Chain['settle']>[2]) => demo.settle(t, a, { ...o, timeoutMs: 30 }) });

beforeEach(() => {
    forgetSweeps();
    setAbsentWaitForTests(0);
});

describe('takeHome', () => {
    it('taken-home-is-shown-only-after-finalization', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        const { chain, calls } = spy(demo);
        const r = await takeHome({ chain, key, place: key.place, to, marker: 'home' });
        expect(r).toMatchObject({ kind: 'done', sentSats: 10000n - 203n, leftCoins: 0 });
        expect(calls.broadcast).toBe(1);

        // Without a "final" verdict there is no "done": a timeout is pending.
        const k2 = freshKey();
        demo.fund(k2.address, 10000n);
        demo.nextVerdict('unknown');
        const p = spy(demo, quick(demo));
        const r2 = await takeHome({ chain: p.chain, key: k2, place: k2.place, to, marker: 'home' });
        expect(r2).toMatchObject({ kind: 'pending', sentSats: 10000n - 203n, leftCoins: 0 });
        expect(p.calls.broadcast).toBe(1);

        // A settle that throws is also not "done".
        const k3 = freshKey();
        demo.fund(k3.address, 10000n);
        demo.nextVerdict('unknown');
        const q = spy(demo, { settle: () => Promise.reject(new Error('boom')) });
        expect((await takeHome({ chain: q.chain, key: k3, place: k3.place, to, marker: null })).kind).toBe('pending');
    });

    it('a-lost-race-is-reported-from-invalidation-not-from-a-timeout', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.nextVerdict('invalid', 10);
        const start = Date.now();
        const { chain, calls } = spy(demo);
        // The lost result names our own sweep and the coins it spent: what `lostFor` asks about.
        const lost = await takeHome({ chain, key, place: key.place, to, marker: 'home' });
        expect(lost).toMatchObject({ kind: 'lost', txid: expect.stringMatching(/^[0-9a-f]{64}$/), spent: [expect.objectContaining({ outIdx: 0 })] });
        expect(calls.broadcast).toBe(1);
        expect(Date.now() - start).toBeLessThan(2000); // from the invalidation, not the 60 s timeout

        // An "unknown" settlement is never turned into "lost".
        const k2 = freshKey();
        demo.fund(k2.address, 10000n);
        const p = spy(demo, { settle: async (): Promise<Settlement> => 'unknown' });
        expect((await takeHome({ chain: p.chain, key: k2, place: k2.place, to, marker: 'home' })).kind).toBe('pending');
    });

    it('a conflict is lost only when someone else really emptied the package', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.nextVerdict('conflict'); // the thief's tx spent our coin
        const a = spy(demo);
        expect(await takeHome({ chain: a.chain, key, place: key.place, to, marker: 'home' })).toMatchObject({ kind: 'lost', txid: expect.any(String) });
        expect(a.calls.broadcast).toBe(1);

        // "Missing inputs" because the node has not seen the funding tx yet:
        // the coins are still there, so it is a retryable error, not lost.
        const k2 = freshKey();
        demo.fund(k2.address, 10000n, { final: false });
        demo.nextVerdict('missing-parent');
        const b = spy(demo);
        expect(await takeHome({ chain: b.chain, key: k2, place: k2.place, to, marker: 'rekey' })).toMatchObject({ kind: 'error', code: 'rejected' });
        expect((await demo.read(k2.address)).kind).toBe('funded');
        // The retry goes through.
        expect(await takeHome({ chain: b.chain, key: k2, place: k2.place, to, marker: 'rekey' })).toMatchObject({ kind: 'done' });
        expect(b.calls.broadcast).toBe(2);
        expect(b.raws[0]).toBe(b.raws[1]);
    });

    it('a broadcast that went through but answered "offline" ends done, and a retry is not "lost"', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.nextVerdict('offline-after-send', 10);
        const a = spy(demo);
        expect(await takeHome({ chain: a.chain, key, place: key.place, to, marker: 'home' })).toMatchObject({ kind: 'done', sentSats: 10000n - 203n });
        expect(a.calls.broadcast).toBe(1);

        // The bare case: a chain with no lookup at all. The first call may
        // not say "done" yet, but neither call says "error then lost".
        const coin = { txid: 'ab'.repeat(32), outIdx: 0, sats: 100_000n, token: false, final: true };
        let spent = false;
        let broadcasts = 0;
        const bare: Chain = {
            async read(): Promise<PackageState> {
                return spent
                    ? { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true }
                    : { kind: 'funded', coins: [coin], xecSats: coin.sats, hasToken: false, allFinal: true };
            },
            async broadcast() {
                broadcasts++;
                spent = true;
                throw new ChainError('offline');
            },
            async settle(_t, _a, o) {
                // The settlement can tell: our outpoint is spent by our txid.
                expect(o?.outpoints).toEqual([{ txid: coin.txid, outIdx: 0 }]);
                return 'final';
            },
            watch: () => () => {},
        };
        const k2 = freshKey();
        const r1 = await takeHome({ chain: bare, key: k2, place: k2.place, to, marker: 'home' });
        expect(r1.kind).toBe('done');
        const r2 = await takeHome({ chain: bare, key: k2, place: k2.place, to, marker: 'home' });
        expect(r2.kind).not.toBe('lost');
        expect(r2.kind).not.toBe('error');
        expect(broadcasts).toBe(1);
    });

    it('a node that has not heard of our transaction yet is not believed at once: nothing new is signed', async () => {
        // The transaction went out and the answer was lost. The node asked next has not heard of it: "absent", with
        // the coins still unspent as far as it knows. A moment later it has.
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        setAbsentWaitForTests(40);
        let lookups = 0;
        let reads = 0;
        const before = await demo.read(key.address);
        const c = spy(demo, {
            broadcast: async r => {
                await demo.broadcast(r);
                throw new ChainError('offline');
            },
            lookup: txid => (++lookups === 1 ? Promise.resolve('absent' as const) : demo.lookup!(txid)),
            // The lagging node still shows the coins on its first answer after the broadcast.
            read: a => (++reads === 2 ? Promise.resolve(before) : demo.read(a)),
        });
        const first = await takeHome({ chain: c.chain, key, place: key.place, to, marker: null });
        expect(first.kind).not.toBe('error');
        expect(first.kind).not.toBe('lost');
        expect(lookups).toBeGreaterThanOrEqual(2);
        // Another destination now: still nothing new is signed, and the money is where the first press sent it.
        const second = await takeHome({ chain: c.chain, key, place: key.place, to: to2, marker: null });
        expect(second.kind).not.toBe('error');
        expect(c.raws.length).toBe(1);
    });

    it('two "absent" in a row, the coins unspent both times, is believed: the package can be tried again', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        setAbsentWaitForTests(30);
        const c = spy(demo, { broadcast: () => Promise.reject(new ChainError('offline')) });
        const t0 = Date.now();
        expect(await takeHome({ chain: c.chain, key, place: key.place, to, marker: null })).toMatchObject({ kind: 'error', code: 'offline' });
        expect(Date.now() - t0).toBeGreaterThanOrEqual(28);
        expect(c.calls.lookup).toBe(2);
    });

    it('the second look decides: a node that can no longer say "absent", or coins that are gone by then, sign nothing new', async () => {
        // (a) "absent", then the node cannot say: the sweep stays remembered and pending.
        const demo = createDemoChain({ delayMs: 5 });
        const k1 = freshKey();
        demo.fund(k1.address, 10000n);
        setAbsentWaitForTests(10);
        let n1 = 0;
        const a = spy(demo, { broadcast: () => Promise.reject(new ChainError('offline')), lookup: () => Promise.resolve(++n1 === 1 ? ('absent' as const) : ('unknown' as const)) });
        expect((await takeHome({ chain: a.chain, key: k1, place: k1.place, to, marker: null })).kind).toBe('pending');
        expect((await takeHome({ chain: a.chain, key: k1, place: k1.place, to: to2, marker: null })).kind).toBe('pending');
        expect(new Set(a.raws).size).toBe(1);

        // (b) "absent" both times, but by the second look the coins are gone: settled, never "try again".
        const k2 = freshKey();
        demo.fund(k2.address, 10000n);
        let reads = 0;
        const b = spy(demo, {
            broadcast: () => Promise.reject(new ChainError('offline')),
            lookup: () => Promise.resolve('absent' as const),
            // The first read is for signing, the second is the first look; before the third, someone takes the coins.
            read: async addr => {
                if (++reads === 3) demo.steal(k2.address);
                return demo.read(addr);
            },
        });
        const r = await takeHome({ chain: b.chain, key: k2, place: k2.place, to, marker: null });
        expect(r.kind).not.toBe('error');
        expect(b.calls.settle).toBeGreaterThan(0);
    });

    it('nothing-is-re-signed-until-the-earlier-tx-is-known-absent', async () => {
        const demo = createDemoChain({ delayMs: 10 });

        // (1) Broadcast, no verdict yet: a new request (other destination)
        // signs nothing and reports the earlier tx as pending.
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.nextVerdict('unknown');
        const a = spy(demo, quick(demo));
        const first = await takeHome({ chain: a.chain, key, place: key.place, to, marker: 'home' });
        expect(first.kind).toBe('pending');
        const again = await takeHome({ chain: a.chain, key, place: key.place, to: to2, marker: 'home' });
        expect(again).toMatchObject({ kind: 'pending', txid: (first as { txid: string }).txid });
        expect(a.calls.broadcast).toBe(1);

        // (2) No node knows the tx (the answer was lost and nothing went out),
        // the coins are unspent, but the chain cannot say "absent": only the
        // same bytes may go out again; another destination signs nothing.
        const k2 = freshKey();
        demo.fund(k2.address, 10000n);
        const noLookup = spy(demo, { lookup: undefined, broadcast: () => Promise.reject(new ChainError('offline')) });
        expect((await takeHome({ chain: noLookup.chain, key: k2, place: k2.place, to, marker: 'home' })).kind).toBe('pending');
        expect((await takeHome({ chain: noLookup.chain, key: k2, place: k2.place, to: to2, marker: 'home' })).kind).toBe('pending');
        expect(noLookup.calls.broadcast).toBe(1);
        expect((await takeHome({ chain: noLookup.chain, key: k2, place: k2.place, to, marker: 'home' })).kind).toBe('pending');
        expect(noLookup.calls.broadcast).toBe(2);
        expect(new Set(noLookup.raws).size).toBe(1); // the very same tx, never a new one

        // (3) The node says "absent" AND the coins are unspent: a new sweep is allowed.
        const k3 = freshKey();
        demo.fund(k3.address, 10000n);
        let refuse = true;
        const c = spy(demo, { broadcast: r => (refuse ? Promise.reject(new ChainError('rejected')) : demo.broadcast(r)) });
        expect(await takeHome({ chain: c.chain, key: k3, place: k3.place, to, marker: 'home' })).toMatchObject({ kind: 'error', code: 'rejected' });
        expect(c.calls.lookup).toBeGreaterThan(0);
        refuse = false;
        const r = await takeHome({ chain: c.chain, key: k3, place: k3.place, to: to2, marker: 'home' });
        expect(r.kind).toBe('done');
        expect(c.raws.length).toBe(2);
        expect(c.raws[0]).not.toBe(c.raws[1]);

        // (4) The earlier tx is ours and final although a fresh read says
        // "taken": done, not lost.
        const k4 = freshKey();
        demo.fund(k4.address, 10000n);
        demo.nextVerdict('unknown');
        const d = spy(demo, quick(demo));
        const p4 = await takeHome({ chain: d.chain, key: k4, place: k4.place, to, marker: 'home' });
        expect(p4.kind).toBe('pending');
        expect((await demo.read(k4.address)).kind).toBe('taken');
        const d2 = spy(demo, { lookup: async () => 'final' });
        expect(await takeHome({ chain: d2.chain, key: k4, place: k4.place, to, marker: 'home' })).toMatchObject({ kind: 'done', txid: (p4 as { txid: string }).txid });
        expect(d2.calls.broadcast).toBe(0);
    });

    it('two calls at once share one run; a different request is refused, never answered with the first one\'s result', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        const { chain, calls } = spy(demo);
        const [a, same, other] = await Promise.all([takeHome({ chain, key, place: key.place, to, marker: 'home' }), takeHome({ chain, key, place: key.place, to, marker: 'home' }), takeHome({ chain, key, place: key.place, to: to2, marker: 'home' })]);
        expect(a.kind).toBe('done');
        expect(same).toEqual(a);
        expect(other).toMatchObject({ kind: 'error', code: 'rejected' });
        expect(calls.broadcast).toBe(1);
    });

    it('a sweep is signed from what the nodes agree on, not from one node\'s word', async () => {
        const demo = createDemoChain();
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.fund(key.address, 546n, { token: true });
        const honest = await demo.read(key.address);
        let checked = 0;
        const chain: Chain = {
            ...spy(demo).chain,
            // One node's word: the token coin passed off as plain XEC.
            read: async () => ({ ...honest, coins: honest.coins.map(c => ({ ...c, token: false })) }),
            readChecked: async a => (checked++, demo.read(a)),
        };
        const r = await takeHome({ chain, key, place: key.place, to, marker: 'home' });
        // And the result says a token stays, though the screen (fed by the lying node) never saw one:
        // the caller must not treat the gift as gone and drop its link.
        expect(r).toMatchObject({ kind: 'done', sentSats: 10000n - 203n, tokenLeft: true });
        expect(checked).toBe(1);
        // The token coin was not spent.
        expect((await demo.read(key.address)).coins.map(c => c.token)).toEqual([true]);
    });

    it('a package is never swept to itself', async () => {
        const demo = createDemoChain();
        const key = freshKey();
        demo.fund(key.address, 10000n);
        const { chain, calls } = spy(demo);
        expect(await takeHome({ chain, key, place: key.place, to: key.address, marker: 'home' })).toMatchObject({ kind: 'error', code: 'bad-address' });
        expect(calls.broadcast).toBe(0);
    });

    it('a package already taken is lost without signing', async () => {
        const demo = createDemoChain();
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.steal(key.address);
        const { chain, calls } = spy(demo);
        expect(await takeHome({ chain, key, place: key.place, to, marker: 'home' })).toEqual({ kind: 'lost' });
        expect(calls.broadcast).toBe(0);
    });

    it('an empty package is an error "nothing"', async () => {
        const { chain, calls } = spy(createDemoChain());
        const key = freshKey();
        expect(await takeHome({ chain, key, place: key.place, to, marker: 'home' })).toMatchObject({ kind: 'error', code: 'nothing' });
        expect(calls.broadcast).toBe(0);
    });

    it('sweep errors come back with their code and nothing is broadcast', async () => {
        const demo = createDemoChain();
        const key = freshKey();
        demo.fund(key.address, 700n);
        const a = spy(demo);
        expect(await takeHome({ chain: a.chain, key, place: key.place, to, marker: 'home' })).toMatchObject({ kind: 'error', code: 'dust' });
        expect(await takeHome({ chain: a.chain, key, place: key.place, to: 'etoken:qqq', marker: 'home' })).toMatchObject({ kind: 'error', code: 'bad-address' });
        expect(a.calls.broadcast).toBe(0);
    });

    it('onSent-is-called-once-a-node-has-accepted-the-tx, and-not-when-nothing-is-sent', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        const order: string[] = [];
        const s = spy(demo, {
            broadcast: async raw => {
                const id = await demo.broadcast(raw);
                order.push('accepted');
                return id;
            },
        });
        expect(await takeHome({ chain: s.chain, key, place: key.place, to, marker: 'home', onSent: () => order.push('onSent') })).toMatchObject({ kind: 'done' });
        expect(order).toEqual(['accepted', 'onSent']);
        // Asked again, nothing is sent.
        expect(await takeHome({ chain: s.chain, key, place: key.place, to, marker: 'home', onSent: () => order.push('again') })).toMatchObject({ kind: 'done' });
        expect(order).toEqual(['accepted', 'onSent']);
    });

    it('token dust does not freeze a package: the XEC goes, the token stays', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.fund(key.address, 546n, { token: true });
        const { chain, raws } = spy(demo);
        expect(await takeHome({ chain, key, place: key.place, to, marker: 'home' })).toMatchObject({ kind: 'done', sentSats: 10000n - 203n });
        expect(raws.length).toBe(1);
        const after = await demo.read(key.address);
        expect(after).toMatchObject({ kind: 'taken', hasToken: true, xecSats: 0n });
        expect(after.coins.every(c => c.token)).toBe(true);
    });

    it('chain errors on read and broadcast come back as errors when nothing went out', async () => {
        const demo = createDemoChain();
        const key = freshKey();
        demo.fund(key.address, 10000n);
        const off = spy(demo, { read: () => Promise.reject(new ChainError('offline')) });
        expect(await takeHome({ chain: off.chain, key, place: key.place, to, marker: 'home' })).toMatchObject({ kind: 'error', code: 'offline' });

        const rej = spy(demo, { broadcast: () => Promise.reject(new ChainError('rejected')) });
        expect(await takeHome({ chain: rej.chain, key, place: key.place, to, marker: 'home' })).toMatchObject({ kind: 'error', code: 'rejected' });
        expect(rej.calls.settle).toBe(0);

        const k2 = freshKey();
        demo.fund(k2.address, 10000n);
        const weird = spy(demo, { broadcast: () => Promise.reject(new Error('socket hang up')) });
        expect(await takeHome({ chain: weird.chain, key: k2, place: k2.place, to, marker: 'home' })).toMatchObject({ kind: 'error', code: 'offline' });
    });

    it('re-key carries the rekey marker', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        const fresh = freshKey();
        const { chain, raws } = spy(demo);
        expect((await takeHome({ chain, key, place: key.place, to: fresh.address, marker: 'rekey' })).kind).toBe('done');
        expect(raws[0]).toContain('6a0445474946020002');
        expect((await demo.read(fresh.address)).xecSats).toBe(10000n - 203n);
    });

    it('a-package-over-the-cap-can-still-be-taken-home', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        demo.fund(key.address, CAP_SATS);
        demo.fund(key.address, CAP_SATS * 50n); // anyone can send more than the cap
        const r = await takeHome({ chain: demo, key, place: key.place, to, marker: 'home' });
        expect(r).toMatchObject({ kind: 'done', sentSats: CAP_SATS * 51n - (10n + 2n * 141n + 18n + 34n) });
    });

    it('any-holder-of-the-link-can-take-the-package-home-until-someone-does', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        // The giver makes a link and funds it.
        const secret = newSecret();
        const link = encodeLink({ version: 1, secret, wrapper: 'lixi', wish: 'Chúc mừng' }, 'https://egift.cash');
        demo.fund(plainGift(secret).address, 20000n);
        // Two people hold the same link; each derives the same key from it alone.
        const holder = () => plainGift(decodeFragment(link.slice(link.indexOf('#')))!.secret);
        const alice = holder();
        const bob = holder();
        expect(alice.address).toBe(bob.address);
        expect((await demo.read(bob.address)).kind).toBe('funded'); // Bob could take it too, until...
        const aliceWallet = plainGift(new Uint8Array(16).fill(240)).address;
        const bobWallet = plainGift(new Uint8Array(16).fill(241)).address;
        expect(await takeHome({ chain: demo, key: alice, place: alice.place, to: aliceWallet, marker: 'home' })).toMatchObject({ kind: 'done' });
        // ...someone does. From another browser (no shared memory), Bob is told he lost.
        forgetSweeps();
        expect(await takeHome({ chain: demo, key: bob, place: bob.place, to: bobWallet, marker: 'home' })).toEqual({ kind: 'lost' });
        expect((await demo.read(aliceWallet)).xecSats).toBe(20000n - 203n);
        expect((await demo.read(bobWallet)).xecSats).toBe(0n);
    });

    it('a package with more coins than one sweep takes reports what is left, and a second round takes it', async () => {
        const demo = createDemoChain({ delayMs: 1 });
        const key = freshKey();
        for (let i = 0; i < 605; i++) demo.fund(key.address, 1000n + BigInt(i));
        const r1 = await takeHome({ chain: demo, key, place: key.place, to, marker: 'home' });
        expect(r1).toMatchObject({ kind: 'done', leftCoins: 5 });
        const st = await demo.read(key.address);
        expect(st.coins.length).toBe(5);
        expect(st.coins.every(c => c.sats < 1005n)).toBe(true); // the smallest wait
        const r2 = await takeHome({ chain: demo, key, place: key.place, to, marker: 'home' });
        expect(r2).toMatchObject({ kind: 'done', leftCoins: 0 });
        expect((await demo.read(key.address)).kind).toBe('taken');
    });
});

describe('taking a timed gift home', () => {
    const T = T_2027;
    /** Eleven stamps, oldest first, as seconds after (negative: before) the lock time. */
    const at = (...offsets: number[]): number[] => offsets.map(o => T + o);
    const BEFORE = at(-6000, -5400, -4800, -4200, -3600, -3000, -2400, -1800, -1200, -600, -60);
    const AFTER = at(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11);

    it('before its time it is "not open yet": never lost, never rejected, nothing moved; once the clock has passed, the same take is done', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        const key = freshKey();
        const place = lockedPlace(key, T);
        demo.setClock(BEFORE);
        demo.fund(place.address, 20_000n);
        const { chain, calls, raws } = spy(demo);
        const early = await takeHome({ chain, key, place, to, marker: null });
        expect(early).toMatchObject({ kind: 'error', code: 'early' });
        expect(early.kind).not.toBe('lost');
        expect((early as { code: string }).code).not.toBe('rejected');
        expect(calls.broadcast).toBe(1);
        expect(calls.settle).toBe(0);
        expect((await demo.read(place.address)).xecSats).toBe(20_000n);
        // Asked again while it is still shut: the same answer, the same bytes offered, nothing else signed.
        expect(await takeHome({ chain, key, place, to, marker: null })).toMatchObject({ kind: 'error', code: 'early' });
        // The time has come by the newest blocks, but not yet by the median of eleven.
        for (let k = 1; k <= 5; k++) demo.mine(T + k * 30);
        expect(await takeHome({ chain, key, place, to, marker: null })).toMatchObject({ kind: 'error', code: 'early' });
        expect((await demo.read(place.address)).kind).toBe('funded');
        demo.mine(T + 300);
        const done = await takeHome({ chain, key, place, to, marker: null });
        expect(done).toMatchObject({ kind: 'done', sentSats: 20_000n - 194n, to });
        expect((await demo.read(to)).xecSats).toBe(20_000n - 194n);
        expect((await demo.read(place.address)).kind).toBe('taken');
        // Every try was the very same transaction: its bytes do not depend on when it is sent.
        expect(new Set(raws).size).toBe(1);
        expect(raws.length).toBe(4);
        const tx = Tx.deser(Uint8Array.from(raws[0]!.match(/../g)!, b => parseInt(b, 16)));
        expect(tx.locktime).toBe(T);
        expect(tx.inputs.every(i => i.sequence === 0xfffffffe)).toBe(true);
        expect(tx.txid()).toBe((done as { txid: string }).txid);
    });

    it('a timed gift is read at its own address: money at the key\'s plain address is not this gift', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        demo.setClock(AFTER);
        const key = freshKey();
        const place = lockedPlace(key, T);
        demo.fund(key.address, 20_000n);
        const { chain, calls } = spy(demo);
        expect(await takeHome({ chain, key, place, to, marker: null })).toMatchObject({ kind: 'error', code: 'nothing' });
        expect(calls.broadcast).toBe(0);
        // The same key's plain place is another gift, taken as a plain gift is.
        expect(await takeHome({ chain, key, place: key.place, to, marker: null })).toMatchObject({ kind: 'done', sentSats: 20_000n - 185n });
        // And a timed gift is never sent to the plain address of its own key.
        demo.fund(place.address, 5_000n);
        expect(await takeHome({ chain, key, place, to: key.address, marker: null })).toMatchObject({ kind: 'error', code: 'bad-address' });
    });

    it('a place that is not the key\'s is refused before anything is signed or sent', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        demo.setClock(AFTER);
        const key = freshKey();
        const other = lockedPlace(freshKey(), T);
        demo.fund(other.address, 20_000n);
        const { chain, calls } = spy(demo);
        expect(await takeHome({ chain, key, place: other, to, marker: null })).toMatchObject({ kind: 'error', code: 'rejected' });
        expect(calls.broadcast).toBe(0);
        expect((await demo.read(other.address)).xecSats).toBe(20_000n);
    });

    it('no node says the early transaction is gone: it stays remembered, a different request signs nothing, and the same one sends the same bytes', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        demo.setClock(BEFORE);
        const key = freshKey();
        const place = lockedPlace(key, T);
        demo.fund(place.address, 20_000n);
        // A chain that cannot be asked about a txid.
        const { chain, raws } = spy(demo, { lookup: undefined });
        expect(await takeHome({ chain, key, place, to, marker: null })).toMatchObject({ kind: 'error', code: 'early' });
        // Another destination while the first transaction may, for all the page knows, be out there: nothing new.
        expect((await takeHome({ chain, key, place, to: to2, marker: null })).kind).toBe('pending');
        expect(raws.length).toBe(1);
        demo.setClock(AFTER);
        expect(await takeHome({ chain, key, place, to, marker: null })).toMatchObject({ kind: 'done', to });
        expect(new Set(raws).size).toBe(1);
        expect((await demo.read(to2)).kind).toBe('empty');
    });

    it('a refusal in the node\'s own words is "not open yet" too, in either spelling', async () => {
        for (const said of ['bad-txns-nonfinal', 'Non-Final Transaction']) {
            const demo = createDemoChain({ delayMs: 10 });
            demo.setClock(AFTER);
            const key = freshKey();
            const place = lockedPlace(key, T);
            demo.fund(place.address, 20_000n);
            const { mapBroadcastError } = await import('./chain/chronik');
            const { chain } = spy(demo, {
                broadcast: async () => {
                    throw mapBroadcastError(new Error(`Failed getting /broadcast-tx: 400: Broadcast failed: Transaction rejected by mempool: ${said}`));
                },
            });
            expect(await takeHome({ chain, key, place, to, marker: null })).toMatchObject({ kind: 'error', code: 'early' });
            expect((await demo.read(place.address)).xecSats).toBe(20_000n);
        }
    });

    it('with a token, each kind: one transaction carries the token and the XEC from the timed place, only once it is open', async () => {
        const ID = 'a1'.repeat(32);
        for (const kind of ['alp', 'slp', 'nft'] as TokenKind[]) {
            const demo = createDemoChain({ delayMs: 10 });
            demo.setClock(BEFORE);
            const key = freshKey();
            const place = lockedPlace(key, T);
            const tokenInfo: CoinToken = { tokenId: ID, kind, atoms: kind === 'nft' ? 1n : 12_550n, baton: false };
            demo.fund(place.address, 20_000n);
            demo.fund(place.address, 546n, { tokenInfo });
            const { chain, calls } = spy(demo);
            // `validate` is asked before a token leaves, as for a plain gift.
            const withValidate: Chain = { ...chain, validate: demo.validate!.bind(demo) };
            expect(await takeHome({ chain: withValidate, key, place, to, marker: null, tokenId: ID }), kind).toMatchObject({ kind: 'error', code: 'early' });
            expect((await demo.read(place.address)).coins.length).toBe(2);
            demo.setClock(AFTER);
            const r = await takeHome({ chain: withValidate, key, place, to, marker: null, tokenId: ID });
            expect(r, kind).toMatchObject({ kind: 'done', token: { tokenId: ID, atoms: tokenInfo.atoms, leftCoins: 0 } });
            expect(calls.broadcast).toBe(2);
            const home = await demo.read(to);
            expect(home.coins.find(c => c.token)?.tokenInfo).toEqual(tokenInfo);
            // The fee is the real size: 439 bytes for ALP without a marker, 442 for SLP and an NFT.
            expect((r as { sentSats: bigint }).sentSats).toBe(20_000n + 546n - 546n - (kind === 'alp' ? 439n : 442n));
            expect((await demo.read(place.address)).coins).toEqual([]);
            forgetSweeps();
        }
    });

    it('a node that will not even look at a transaction before its time says the same thing', async () => {
        const demo = createDemoChain({ delayMs: 10 });
        demo.setClock(AFTER);
        const key = freshKey();
        const place = lockedPlace(key, T);
        const ID = 'a1'.repeat(32);
        demo.fund(place.address, 20_000n);
        demo.fund(place.address, 546n, { tokenInfo: { tokenId: ID, kind: 'alp', atoms: 5n, baton: false } });
        const { chain, calls } = spy(demo);
        const refusing: Chain = {
            ...chain,
            validate: async () => {
                throw new ChainError('early', 'The lock time of the transaction has not come');
            },
        };
        expect(await takeHome({ chain: refusing, key, place, to, marker: null, tokenId: ID })).toMatchObject({ kind: 'error', code: 'early' });
        expect(calls.broadcast).toBe(0);
        // Any other failure to check is still "could not check; nothing was sent".
        const deaf: Chain = {
            ...chain,
            validate: async () => {
                throw new ChainError('offline');
            },
        };
        expect(await takeHome({ chain: deaf, key, place, to, marker: null, tokenId: ID })).toMatchObject({ kind: 'error', code: 'offline' });
    });
});

describe('a lost race, before another gift is taken for the same person (lostFor)', () => {
    beforeEach(() => setLostWaitForTests(0));
    const lose = async (demo: ReturnType<typeof createDemoChain>, key: ReturnType<typeof freshKey>, dest = to) => {
        demo.fund(key.address, 10000n);
        demo.nextVerdict('conflict');
        const r = await takeHome({ chain: demo, key, place: key.place, to: dest, marker: null });
        expect(r.kind).toBe('lost');
        return r as { kind: 'lost'; txid?: string; spent?: readonly { txid: string; outIdx: number }[] };
    };

    it('gone: someone else\'s transaction spent our coin and is final, and pays elsewhere', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        const r = await lose(demo, key);
        expect(await lostFor(demo, key.address, r, to)).toBe('gone');
    });

    it('unsure: the other transaction is not final (asked five times), or the chain cannot say, or cannot show it', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        const r = await lose(demo, key);
        let asked = 0;
        expect(await lostFor({ ...demo, spender: async () => (asked++, null) }, key.address, r, to)).toBe('unsure');
        expect(asked).toBe(5);
        expect(await lostFor({ ...demo, spender: async () => Promise.reject(new Error('offline')) }, key.address, r, to)).toBe('unsure');
        expect(await lostFor({ ...demo, spender: undefined }, key.address, r, to)).toBe('unsure');
        expect(await lostFor({ ...demo, detail: async () => null }, key.address, r, to)).toBe('unsure');
        expect(await lostFor({ ...demo, detail: async () => Promise.reject(new Error('offline')) }, key.address, r, to)).toBe('unsure');
    });

    it('mine: the final spender is a sweep this tab signed, or pays the very address asked for', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        const r = await lose(demo, key);
        const home = plainGift(new Uint8Array(16).fill(252));
        expect(await lostFor({ ...demo, detail: async () => ({ inputs: [], outputs: [{ sats: 1n, script: home.place.script }] }) }, key.address, r, home.address)).toBe('mine');
        // Our own earlier sweep of the same gift, final after all.
        expect(await lostFor({ ...demo, spender: async () => r.txid! }, key.address, { txid: 'ab'.repeat(32), spent: r.spent! }, to)).toBe('mine');
    });

    it('nothing signed here (the gift read as taken): gone, unless its newest transaction pays the address asked for; anything ever signed here is unsure', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.steal(key.address);
        expect(await takeHome({ chain: demo, key, place: key.place, to, marker: null })).toEqual({ kind: 'lost' });
        expect(signedHere(key.address)).toBe(false);
        expect(await lostFor(demo, key.address, {}, to)).toBe('gone');
        // The history cannot be read: nothing of ours can be out there.
        expect(await lostFor({ ...demo, past: async () => Promise.reject(new Error('offline')) }, key.address, {}, to)).toBe('gone');
        // The newest transaction spends the gift to the person's own address: theirs.
        const home = plainGift(new Uint8Array(16).fill(253));
        expect(await lostFor({ ...demo, past: async () => [{ inputs: [key.place.script], outputs: [{ sats: 9000n, script: home.place.script }] }] }, key.address, {}, home.address)).toBe('mine');
        // A gift this tab once signed for: a lost race without our txid is never believed.
        const k2 = freshKey();
        await lose(demo, k2);
        expect(signedHere(k2.address)).toBe(true);
        expect(await lostFor(demo, k2.address, {}, to)).toBe('unsure');
    });
});

describe('a take that may carry only what was agreed to (strictToken)', () => {
    const ID = 'a1'.repeat(32);
    const SPAM = 'b2'.repeat(32);
    const tok = (tokenId: string, atoms = 5n): CoinToken => ({ tokenId, kind: 'alp', atoms, baton: false });

    it('a token that would stay behind, or one nobody asked for, stops it: nothing is signed or sent', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.fund(key.address, 546n, { tokenInfo: tok(ID) });
        demo.fund(key.address, 546n, { tokenInfo: tok(SPAM) });
        const s = spy(demo);
        expect(await takeHome({ chain: s.chain, key, place: key.place, to, marker: null, tokenId: ID, strictToken: true })).toMatchObject({ kind: 'error', code: 'token' });
        expect(await takeHome({ chain: s.chain, key, place: key.place, to, marker: null, tokenId: null, strictToken: true })).toMatchObject({ kind: 'error', code: 'token' });
        expect(s.calls.broadcast).toBe(0);
        expect(signedHere(key.address)).toBe(false);
        // Without it, the same take goes, and says the other token stayed.
        expect(await takeHome({ chain: s.chain, key, place: key.place, to, marker: null, tokenId: ID })).toMatchObject({ kind: 'done', tokenLeft: true });
    });

    it('the token asked for, all of it, with the XEC: it goes', async () => {
        const demo = createDemoChain({ delayMs: 5 });
        const key = freshKey();
        demo.fund(key.address, 10000n);
        demo.fund(key.address, 546n, { tokenInfo: tok(ID) });
        const r = await takeHome({ chain: demo, key, place: key.place, to, marker: null, tokenId: ID, strictToken: true });
        expect(r).toMatchObject({ kind: 'done', token: { tokenId: ID, atoms: 5n } });
        expect((r as { tokenLeft?: boolean }).tokenLeft).toBeUndefined();
    });
});
