import { describe, expect, it } from 'vitest';
import { createDemoChain } from './demo';
import { buildSweep } from '../tx';
import { ChainError } from '../types';
import { T_2027, plainGift } from '../testkit';
import { Tx } from 'ecash-lib';
import { isOpen, lockedPlace } from '../lock';
import { takesOf } from '../receivers';

const key = plainGift(new Uint8Array(16).fill(1));
const dest = plainGift(new Uint8Array(16).fill(2));

const tick = (ms = 0): Promise<void> => new Promise(r => setTimeout(r, ms));

describe('createDemoChain', () => {
    it('reads empty, then funded, then taken after a sweep', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        expect((await chain.read(key.address)).kind).toBe('empty');
        chain.fund(key.address, 5000n);
        chain.fund(key.address, 3000n, { final: false });
        const funded = await chain.read(key.address);
        expect(funded.kind).toBe('funded');
        expect(funded.coins.length).toBe(2);
        expect(funded.xecSats).toBe(8000n);
        expect(funded.allFinal).toBe(false);
        expect(funded.hasToken).toBe(false);

        const sweep = buildSweep({ key, place: key.place, coins: funded.coins, to: dest.address, marker: 'home' });
        const txid = await chain.broadcast(sweep.raw);
        expect(txid).toBe(sweep.txid);
        const taken = await chain.read(key.address);
        expect(taken.kind).toBe('taken');
        expect(taken.takenAt).toBeTypeOf('number');
        expect(Math.abs(taken.takenAt! - Date.now() / 1000)).toBeLessThan(5);
        // The destination got the coin, unconfirmed until the verdict.
        expect((await chain.read(dest.address)).xecSats).toBe(sweep.sentSats);
        expect(await chain.settle(txid, key.address)).toBe('final');
        expect((await chain.read(dest.address)).allFinal).toBe(true);
    });

    it('a second broadcast of spent coins is a conflict', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.fund(key.address, 5000n);
        const s = buildSweep({ key, place: key.place, coins: (await chain.read(key.address)).coins, to: dest.address, marker: null });
        await chain.broadcast(s.raw);
        await expect(chain.broadcast(s.raw)).rejects.toMatchObject({ code: 'conflict' });
        await expect(chain.broadcast(new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(ChainError);
    });

    it('steal() empties the package', async () => {
        const chain = createDemoChain();
        chain.fund(key.address, 5000n);
        chain.steal(key.address);
        const st = await chain.read(key.address);
        expect(st.kind).toBe('taken');
        expect(st.takenAt).toBeTypeOf('number');
    });

    it('nextVerdict: conflict, invalid, unknown', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.fund(key.address, 5000n);
        let coins = (await chain.read(key.address)).coins;
        chain.nextVerdict('conflict');
        await expect(chain.broadcast(buildSweep({ key, place: key.place, coins, to: dest.address, marker: null }).raw)).rejects.toMatchObject({ code: 'conflict' });
        expect((await chain.read(key.address)).kind).toBe('taken');

        chain.fund(key.address, 6000n);
        coins = (await chain.read(key.address)).coins;
        chain.nextVerdict('invalid', 5);
        const bad = await chain.broadcast(buildSweep({ key, place: key.place, coins, to: dest.address, marker: null }).raw);
        expect(await chain.settle(bad, key.address)).toBe('invalid');
        expect((await chain.read(key.address)).kind).toBe('taken');
        // Our output never happened.
        expect((await chain.read(dest.address)).xecSats).toBe(0n);

        chain.fund(key.address, 7000n);
        coins = (await chain.read(key.address)).coins;
        chain.nextVerdict('unknown');
        const u = await chain.broadcast(buildSweep({ key, place: key.place, coins, to: dest.address, marker: null }).raw);
        expect(await chain.settle(u, key.address, { timeoutMs: 20 })).toBe('unknown');
    });

    it('one watch over several addresses hears each of them, and one unsubscribe ends all', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        let n = 0;
        const stop = chain.watch([key.address, dest.address], () => n++);
        chain.fund(dest.address, 5000n);
        await tick();
        expect(n).toBeGreaterThan(0);
        stop();
        n = 0;
        chain.fund(key.address, 5000n);
        chain.fund(dest.address, 5000n);
        await tick();
        expect(n).toBe(0);
        expect(() => chain.watch([], () => {})).toThrow();
    });

    it('watch fires asynchronously on fund, steal, broadcast and settlement, and unsubscribes', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        let n = 0;
        const stop = chain.watch(key.address, () => n++);
        chain.fund(key.address, 5000n);
        expect(n).toBe(0); // not synchronous
        await tick();
        expect(n).toBeGreaterThan(0);

        let d = 0;
        chain.watch(dest.address, () => d++);
        const s = buildSweep({ key, place: key.place, coins: (await chain.read(key.address)).coins, to: dest.address, marker: null });
        const before = n;
        await chain.broadcast(s.raw);
        await tick();
        expect(n).toBeGreaterThan(before);
        const dBefore = d;
        await chain.settle(s.txid, key.address);
        await tick();
        expect(d).toBeGreaterThan(dBefore);

        stop();
        const after = n;
        chain.fund(key.address, 5000n);
        chain.steal(key.address);
        await tick();
        expect(n).toBe(after);
    });

    it('watch names the transaction when its detail says what it touched: a funding, a sweep and its settlement do; a steal (no detail of its own) asks for everything', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const got: (readonly string[] | null)[] = [];
        const stop = chain.watch([key.address, dest.address], (_beat, news) => void got.push(news === undefined ? null : news.txids));
        chain.fund(key.address, 5000n);
        await tick();
        const fundTxid = (await chain.read(key.address)).coins[0]!.txid;
        expect(got).toEqual([[fundTxid]]);
        got.length = 0;
        const sweep = buildSweep({ key, place: key.place, coins: (await chain.read(key.address)).coins, to: dest.address, marker: 'home' });
        await chain.broadcast(sweep.raw);
        await tick();
        // The coin it spent and the coin it made.
        expect(got).toEqual([[sweep.txid], [sweep.txid]]);
        expect((await chain.detail!(sweep.txid))!.inputs).toEqual([key.place.script]);
        got.length = 0;
        await tick(20);
        expect(got).toEqual([[sweep.txid]]); // settled final
        got.length = 0;
        chain.fund(key.address, 5000n);
        await tick();
        got.length = 0;
        chain.steal(key.address);
        await tick();
        expect(got.length).toBeGreaterThan(0);
        expect(got.every(g => g === null)).toBe(true);
        stop();
    });

    it('lookup, token coins, missing-parent and offline-after-send', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.fund(key.address, 5000n);
        chain.fund(key.address, 546n, { token: true });
        let st = await chain.read(key.address);
        expect(st).toMatchObject({ kind: 'funded', xecSats: 5000n, hasToken: true });
        const s = buildSweep({ key, place: key.place, coins: st.coins, to: dest.address, marker: null });
        expect(await chain.lookup!(s.txid)).toBe('absent');

        chain.nextVerdict('missing-parent');
        await expect(chain.broadcast(s.raw)).rejects.toMatchObject({ code: 'conflict' });
        expect((await chain.read(key.address)).kind).toBe('funded'); // coins still there
        expect(await chain.lookup!(s.txid)).toBe('absent');

        chain.nextVerdict('offline-after-send', 5);
        await expect(chain.broadcast(s.raw)).rejects.toMatchObject({ code: 'offline' });
        expect(await chain.lookup!(s.txid)).toBe('seen'); // it went through anyway
        st = await chain.read(key.address);
        expect(st.kind).toBe('taken'); // XEC gone; the token coin stays
        expect(st.hasToken).toBe(true);
        expect(st.coins.length).toBe(1);
        expect(await chain.settle(s.txid, key.address)).toBe('final');
        expect(await chain.lookup!(s.txid)).toBe('final');
    });

    it('settle with outpoints sees a steal as a lost race, even later', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.fund(key.address, 5000n);
        const s = buildSweep({ key, place: key.place, coins: (await chain.read(key.address)).coins, to: dest.address, marker: null });
        const p = chain.settle(s.txid, key.address, { timeoutMs: 2000, outpoints: s.spent });
        await tick(5);
        chain.steal(key.address);
        expect(await p).toBe('invalid');
        expect(await chain.settle(s.txid, key.address, { timeoutMs: 20, outpoints: s.spent })).toBe('invalid');
        expect(await chain.settle(s.txid, key.address, { timeoutMs: 20 })).toBe('unknown');
    });
});


describe('the pretend chain\'s clock, and a timed gift on it', () => {
    const T = T_2027;
    const place = lockedPlace(key, T);
    /** Eleven stamps, oldest first, as seconds after (negative: before) the lock time. */
    const at = (...offsets: number[]): number[] => offsets.map(o => T + o);
    const BEFORE = at(-6000, -5400, -4800, -4200, -3600, -3000, -2400, -1800, -1200, -600, -60);

    it('tells the time from its newest eleven blocks; the clock can be set and blocks added, and whoever listens is told', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        // Out of the box: eleven blocks ten minutes apart, the newest stamped now.
        const first = await chain.chainTime();
        expect(first.times).toHaveLength(11);
        expect(first.time).toBe(first.times[10]);
        expect(first.times[10]! - first.times[0]!).toBe(6000);
        expect(Math.abs(first.time - Date.now() / 1000)).toBeLessThan(5);
        let ticks = 0;
        const stop = chain.onBlock(() => ticks++);
        chain.setClock(BEFORE, 900_000);
        await tick(5);
        expect(ticks).toBe(1);
        expect(await chain.chainTime()).toEqual({ height: 900_000, time: T - 60, times: BEFORE });
        chain.mine(T + 30);
        await tick(5);
        expect(ticks).toBe(2);
        const next = await chain.chainTime();
        expect(next.height).toBe(900_001);
        expect(next.time).toBe(T + 30);
        expect(next.times).toEqual([...BEFORE.slice(1), T + 30]);
        // A block with no stamp given follows the newest by a second.
        chain.mine();
        expect((await chain.chainTime()).time).toBe(T + 31);
        stop();
        chain.mine();
        await tick(5);
        expect(ticks).toBe(2);
        // Stamps need not rise, but a clock is eleven sound stamps.
        chain.setClock(at(50, -600, 40, -500, 30, -400, 20, -300, 10, -200, -100));
        expect((await chain.chainTime()).time).toBe(T - 100);
        expect(() => chain.setClock(at(1, 2, 3))).toThrow();
        expect(() => chain.setClock([...BEFORE.slice(1), Number.NaN])).toThrow();
    });

    it('refuses a timed sweep before its time, and after its time while the median lags; then takes it', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.setClock(BEFORE, 900_000);
        chain.fund(place.address, 50_000n);
        const funded = await chain.read(place.address);
        expect(funded.kind).toBe('funded');
        // Nothing is at the key's plain address: the gift is at its own.
        expect((await chain.read(key.address)).kind).toBe('empty');
        const sweep = buildSweep({ key, place, coins: funded.coins, to: dest.address, marker: null });
        const early = async (): Promise<void> => {
            const err = await chain.broadcast(sweep.raw).catch(e => e);
            expect(err).toBeInstanceOf(ChainError);
            expect(err.code).toBe('early');
            // The node's own words for it.
            expect(err.message).toMatch(/bad-txns-nonfinal/);
            expect(err.message).toMatch(/non-final transaction/);
            // Nothing moved, and the transaction is not known.
            expect((await chain.read(place.address)).xecSats).toBe(50_000n);
            expect(await chain.lookup!(sweep.txid)).toBe('absent');
            expect(await chain.everSpent!(place.address)).toBe(false);
        };
        // Before the time: every stamp is before it.
        await early();
        // The time has come by the newest stamps, block after block, but the median of eleven is not past it
        // until six of them are: five are not enough.
        for (let k = 1; k <= 5; k++) {
            chain.mine(T + k * 30);
            expect(isOpen((await chain.chainTime()).times, T)).toBe(false);
            await early();
        }
        // The sixth: the median is past the time, and the very same bytes are taken.
        chain.mine(T + 200);
        expect(isOpen((await chain.chainTime()).times, T)).toBe(true);
        expect(await chain.broadcast(sweep.raw)).toBe(sweep.txid);
        expect(await chain.settle(sweep.txid, place.address)).toBe('final');
        expect((await chain.read(place.address)).kind).toBe('taken');
        expect((await chain.read(dest.address)).xecSats).toBe(sweep.sentSats);
        expect(await chain.everSpent!(place.address)).toBe(true);
        // What it spent from is the gift's own script, as a history would show it.
        expect((await chain.detail!(sweep.txid))!.inputs).toEqual([place.script]);
    });

    it('a median exactly at the time is not past it; one second more is', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.fund(place.address, 50_000n);
        const sweep = buildSweep({ key, place, coins: (await chain.read(place.address)).coins, to: dest.address, marker: null });
        chain.setClock(at(-500, -400, -300, -200, -100, 0, 10, 20, 30, 40, 50));
        await expect(chain.broadcast(sweep.raw)).rejects.toMatchObject({ code: 'early' });
        chain.setClock(at(-500, -400, -300, -200, -100, 1, 10, 20, 30, 40, 50));
        expect(await chain.broadcast(sweep.raw)).toBe(sweep.txid);
    });

    it('a refusal for being early leaves the next planned verdict for the take that is really sent', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.setClock(BEFORE);
        chain.fund(place.address, 50_000n);
        const sweep = buildSweep({ key, place, coins: (await chain.read(place.address)).coins, to: dest.address, marker: null });
        chain.nextVerdict('invalid', 5);
        await expect(chain.broadcast(sweep.raw)).rejects.toMatchObject({ code: 'early' });
        chain.setClock(at(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11));
        await chain.broadcast(sweep.raw);
        expect(await chain.settle(sweep.txid, place.address)).toBe('invalid');
    });

    it('like a node, it holds a spend of the lock script to the script: lock time, sequence, and the script the address is the hash of', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.setClock(at(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11));
        chain.fund(place.address, 50_000n);
        const coins = (await chain.read(place.address)).coins;
        const good = buildSweep({ key, place, coins, to: dest.address, marker: null });
        /** The same transaction with one thing changed. (The pretend chain checks no signature; the script's own demands it does.) */
        const changed = (f: (tx: Tx) => void): Uint8Array => {
            const tx = Tx.deser(good.raw);
            f(tx);
            return tx.ser();
        };
        for (const bad of [
            changed(tx => (tx.locktime = 0)), // no lock time
            changed(tx => (tx.locktime = T - 60)), // one earlier than the script's
            changed(tx => (tx.locktime = 900_000)), // a block height where the script holds a time
            changed(tx => (tx.inputs[0]!.sequence = 0xffffffff)), // a final input: the network would ignore the lock time
        ]) {
            const err = await chain.broadcast(bad).catch(e => e);
            expect(err).toBeInstanceOf(ChainError);
            expect(err.code).toBe('rejected');
        }
        // A later lock time than the script's is allowed by the script, and then it is that time the clock must pass.
        await expect(chain.broadcast(changed(tx => (tx.locktime = T + 600)))).rejects.toMatchObject({ code: 'early' });
        // Another key's lock script does not open this address.
        const other = lockedPlace(dest, T);
        const wrong = buildSweep({ key: dest, place: other, coins, to: key.address, marker: null });
        await expect(chain.broadcast(wrong.raw)).rejects.toMatchObject({ code: 'rejected' });
        expect((await chain.read(place.address)).xecSats).toBe(50_000n);
        expect(await chain.broadcast(good.raw)).toBe(good.txid);
    });

    it('a plain gift is taken whatever the clock says', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.setClock(at(-6000, -5400, -4800, -4200, -3600, -3000, -2400, -1800, -1200, -600, -60).map(t => t - 10 ** 8));
        chain.fund(key.address, 5000n);
        const s = buildSweep({ key, place: key.place, coins: (await chain.read(key.address)).coins, to: dest.address, marker: null });
        expect(Tx.deser(s.raw).locktime).toBe(0);
        expect(await chain.broadcast(s.raw)).toBe(s.txid);
    });
});

describe('the pretend chain says who took a gift, as chronik does', () => {
    const own = new Set([key.place.script]);

    it('a sweep is remembered in both histories with its txid and time; takenBy is set when it emptied the gift at once', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        // Two coins of one payment: one maker.
        chain.fund(key.address, 5000n, { txid: '0c'.repeat(32), outIdx: 0 });
        chain.fund(key.address, 3000n, { txid: '0c'.repeat(32), outIdx: 1 });
        const sweep = buildSweep({ key, place: key.place, coins: (await chain.read(key.address)).coins, to: dest.address, marker: null });
        await chain.broadcast(sweep.raw);
        const s = await chain.read(key.address);
        // The funding it spent from is named: the txid of the payment both coins came from.
        expect(s.takenBy).toEqual({ script: dest.place.script, sats: sweep.sentSats, from: '0c'.repeat(32) });
        const past = await chain.past!(key.address);
        expect(past.length).toBe(2);
        expect(past[0]).toMatchObject({ txid: sweep.txid, inputs: [key.place.script, key.place.script] });
        expect(typeof past[0]!.time).toBe('number');
        expect((await chain.past!(dest.address))[0]!.txid).toBe(sweep.txid);
        expect(takesOf(past, own).map(t => t.to.map(r => r.script))).toEqual([[dest.place.script]]);
        // Two payments, one sweep: nothing said (as chronik).
        const other = plainGift(new Uint8Array(16).fill(5));
        chain.fund(other.address, 5000n);
        chain.fund(other.address, 3000n);
        await chain.broadcast(buildSweep({ key: other, place: other.place, coins: (await chain.read(other.address)).coins, to: dest.address, marker: null }).raw);
        expect('takenBy' in (await chain.read(other.address))).toBe(false);
    });

    it('steal: to whom, with the token, when; a second spend or a token left behind says nothing', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const tokenInfo = { tokenId: 'a1'.repeat(32), kind: 'alp' as const, atoms: 9n, baton: false };
        // The XEC and the token in one payment.
        chain.fund(key.address, 5000n, { txid: '0d'.repeat(32), outIdx: 0 });
        chain.fund(key.address, 546n, { tokenInfo, txid: '0d'.repeat(32), outIdx: 1 });
        const alice = '76a914' + 'c1'.repeat(20) + '88ac';
        chain.steal(key.address, { to: [alice], token: true, at: 1_700_000_000 });
        let s = await chain.read(key.address);
        expect(s).toMatchObject({ kind: 'taken', takenAt: 1_700_000_000, takenBy: { script: alice, sats: 5246n, token: { tokenId: tokenInfo.tokenId, atoms: 9n } } });
        expect(s.coins).toEqual([]);
        // Funded again and taken by two: the history now holds two takes, and the newest is unsure.
        chain.fund(key.address, 4000n);
        chain.steal(key.address, { to: [alice, '76a914' + 'c2'.repeat(20) + '88ac'] });
        s = await chain.read(key.address);
        expect('takenBy' in s).toBe(false);
        const takes = takesOf(await chain.past!(key.address), own);
        expect(takes.map(t => t.unsure)).toEqual([false, true]);
        // A token left behind: no takenBy.
        const other = plainGift(new Uint8Array(16).fill(3));
        chain.fund(other.address, 5000n);
        chain.fund(other.address, 546n, { tokenInfo });
        chain.steal(other.address);
        s = await chain.read(other.address);
        expect(s.kind).toBe('taken');
        expect('takenBy' in s).toBe(false);
        // As before: a steal with nothing said goes to one stranger.
        const third = plainGift(new Uint8Array(16).fill(4));
        chain.fund(third.address, 5000n);
        chain.steal(third.address);
        expect((await chain.read(third.address)).takenBy?.script).toBe('76a914' + 'ee'.repeat(20) + '88ac');
    });
});
