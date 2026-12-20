// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC } from '../../src/core/guard/rule';
import { EMPTY_SEC, LOOK_FRESH_SEC, QUEUE_MAX, TX_FAIL_SEC, makeGuard, type Answer } from './guard';
import { RULE, T0, ask, funded, giftOf, link, record, seat, txid, turns, world, type TestLink, type World } from './testkit';
import { b64 } from './wire';

/*
 * What the guard holds to when it is pressed: a store or a chain that never answers, many guards on one store,
 * requests that come at once, and askers that do not behave as the page does. Each test says what is ensured.
 */

const T = T0 + 600;
const BUSY = { refused: 'busy' };
const NONE = { none: true };
const DAY = 86400;
const HOUR = 3600;

const wrongProof = (): string => b64(crypto.getRandomValues(new Uint8Array(32)));
/** An answer, or 'hung' when none came in time: no request may wait for ever. */
const soon = <A>(p: Promise<A>, ms = 1000): Promise<A | 'hung'> => Promise.race([p, new Promise<'hung'>(done => setTimeout(() => done('hung'), ms))]);
const look = async (w: World, l: TestLink): Promise<{ count: number; left: number; exact: boolean; free: number }> => {
    const a = await w.guard.handle('look', { lid: l.lid }, 'x');
    if (!('look' in a)) throw new Error(`look was answered ${JSON.stringify(a)}`);
    return a.look;
};
const giveList = (w: World, l: TestLink, txids: string[]): Promise<Answer> => w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids }, 'giver');
/** Another guard on the same store, counts, entries and chain: another process of the same service. */
const another = (w: World) =>
    makeGuard({ store: w.store, marks: w.marks, entries: w.entries, chain: w.chain, clock: w.clock, random: { bytes: n => crypto.getRandomValues(new Uint8Array(n)) }, salt: w.salt, unpaidNew: true });

describe('under pressure: shares, turns and timeouts', () => {
    it('one seat is given one gift in the stead of a lost one and no more: with a cap of one, one network takes one gift', async () => {
        const w = world();
        const l = await funded(w, 10, { ...RULE, perNet: 1 });
        const go = turns(w, l);
        for (let s = 0; s < 10; s++) expect(giftOf(await ask(w, l, s, `h${s}`))).toBe(go(s));
        w.clock.t += HOLD_SEC;
        const got = [giftOf(await ask(w, l, 99, 'evil'))];
        expect(got).toEqual([go(0)]);
        for (let n = 0; n < 12; n++) {
            const g = got[got.length - 1]!;
            w.chain.spend(l.pkh[g]!);
            w.clock.t += 21;
            const a = await ask(w, l, 99, 'evil', { lost: g });
            if (!('gift' in a)) {
                // Nothing is free, and what the other seats hold stays theirs.
                expect(a).toEqual(NONE);
                break;
            }
            got.push(giftOf(a));
        }
        expect(got).toEqual([go(0)]);
        // The other holders still hold what they were handed, each alone.
        expect(go.all.slice(1).map(i => record(w, l).st[i].h.length)).toEqual(Array.from({ length: 9 }, () => 1));
        expect(await ask(w, l, 5, 'h5')).toMatchObject({ gift: { i: go(5) } });
        expect(await ask(w, l, 5, 'h5', { lost: go(5) })).toEqual({ lost: 'there' });
    });

    it('with gifts free, the seat is given one in the stead of the first it lost and none for the next', async () => {
        const w = world();
        const l = await funded(w, 12, { ...RULE, perNet: 1 });
        const go = turns(w, l);
        // Ten are paid for at first, and two a while later.
        w.chain.spend(l.pkh[go(10)]!);
        w.chain.spend(l.pkh[go(11)]!);
        for (let s = 0; s < 10; s++) await ask(w, l, s, `h${s}`);
        w.clock.t += HOLD_SEC;
        expect(giftOf(await ask(w, l, 99, 'evil'))).toBe(go(0));
        w.chain.fund(go.pkh.slice(10));
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += EMPTY_SEC;
        expect(giftOf(await ask(w, l, 99, 'evil', { lost: go(0) }))).toBe(go(11));
        // That gift goes too, with a newcomer as its second holder: "lost" said again brings no second gift in its stead.
        w.clock.t += HOLD_SEC;
        expect(giftOf(await ask(w, l, 50, 'late'))).toBe(go(10));
        for (let s = 51; s <= 60; s++) await ask(w, l, s, `late${s}`);
        expect(record(w, l).st[go(11)].h).toHaveLength(2);
        w.chain.spend(l.pkh[go(11)]!);
        w.clock.t += 21;
        expect(await ask(w, l, 99, 'evil', { lost: go(11) })).toEqual({ lost: 'taken' });
        expect(record(w, l).seats.find((r: unknown[]) => r[0] === seat(99))).toEqual([seat(99), 10, go(11), 1, 1]);
    });

    it('a chain read that never answers is given up on, and the link goes on for everyone else', async () => {
        const w = world({ chainMs: 20 });
        const l = await funded(w, 5);
        const go = turns(w, l);
        const real = w.chain.at.bind(w.chain);
        let hang = true;
        w.chain.at = pkh => (hang ? new Promise(() => {}) : real(pkh));
        expect(await soon(ask(w, l, 1, 'a'))).toEqual(BUSY);
        // The same place again: the read that never answered is not waited for a second time.
        hang = false;
        expect(await soon(ask(w, l, 2, 'b'))).toMatchObject({ gift: { i: go(0) } });
        expect(await soon(look(w, l))).toMatchObject({ count: 5 });
        w.clock.t += 3600;
        expect(await soon(ask(w, l, 3, 'c'))).toMatchObject({ gift: { i: go(1) } });
        // The giver's transactions the same.
        const tx = w.chain.spentOf.bind(w.chain);
        w.chain.pay(txid(1), l.pkh);
        w.chain.spentOf = () => new Promise(() => {});
        expect(await soon(giveList(w, l, [txid(1)]))).toEqual(BUSY);
        w.chain.spentOf = tx;
        expect(await soon(giveList(w, l, [txid(1)]))).toEqual({ ok: true });
    });

    it('a store call that never answers ends its turn: the next request is served', async () => {
        const w = world({ storeMs: 20 });
        const l = await funded(w, 5);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        const put = w.store.put.bind(w.store);
        let n = 0;
        w.store.put = (lid, data, expect) => (n++ === 0 ? new Promise(() => {}) : put(lid, data, expect));
        expect(await soon(ask(w, l, 2, 'b'))).toEqual(BUSY);
        expect(await soon(ask(w, l, 3, 'c'))).toMatchObject({ gift: { i: go(1) } });
        expect(await soon(look(w, l))).toMatchObject({ count: 5 });
        // A read that never answers, a count and an entry likewise.
        const get = w.store.get.bind(w.store);
        w.store.get = () => new Promise(() => {});
        expect(await soon(ask(w, l, 4, 'd'))).toEqual(BUSY);
        w.store.get = get;
        const [bump, bumpUnder] = [w.marks.bump.bind(w.marks), w.marks.bumpUnder.bind(w.marks)];
        w.marks.bump = () => new Promise(() => {});
        w.marks.bumpUnder = () => new Promise(() => {});
        expect(await soon(w.guard.handle('ask', { lid: l.lid, kProof: wrongProof(), seat: seat(9) }, 'out'))).toEqual(BUSY);
        w.marks.bump = bump;
        w.marks.bumpUnder = bumpUnder;
        expect(await soon(w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'g'))).toEqual({ ok: true });
        const v = world({ storeMs: 20 });
        const timed = await funded(v, 3, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30 });
        v.clock.t = T + 1;
        v.entries.add = () => new Promise(() => {});
        expect(await soon(ask(v, timed, 1, 'a'))).toEqual(BUSY);
    });

    it('a store call that throws is one busy answer; and no more than five hundred requests wait at one link', async () => {
        const w = world();
        const l = await funded(w, 5);
        const go = turns(w, l);
        const put = w.store.put.bind(w.store);
        let n = 0;
        w.store.put = (lid, data, expect) => {
            if (n++ === 0) throw new Error('the store is away');
            return put(lid, data, expect);
        };
        expect(await ask(w, l, 1, 'a')).toEqual(BUSY);
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(0));
        // Many asks arrive while the first write of the record is under way: the line at a link has an end.
        const v = world();
        const crowd = await funded(v, 5);
        const write = v.store.put.bind(v.store);
        let open: () => void = () => {};
        const gate = new Promise<void>(done => (open = done));
        v.store.put = async (lid, data, expect) => {
            await gate;
            return write(lid, data, expect);
        };
        const asks = Array.from({ length: 5000 }, (_, s) => ask(v, crowd, s, `n${s}`));
        await new Promise(done => setTimeout(done, 30));
        open();
        const answers = await Promise.all(asks);
        expect(answers.filter(a => 'gift' in a)).toHaveLength(5);
        expect(answers.filter(a => JSON.stringify(a) === JSON.stringify(BUSY))).toHaveLength(5000 - QUEUE_MAX);
        expect(answers.filter(a => JSON.stringify(a) === JSON.stringify({ wait: T0 + HOLD_SEC, kept: true }))).toHaveLength(QUEUE_MAX - 5);
    });
});

describe('under pressure: the chain, the windows, the counts', () => {
    it('"lost" is answered from the chain as it is now, the very second the other holder took the gift', async () => {
        for (const named of [false, true]) {
            const w = world();
            const l = await link(2);
            await w.guard.handle('new', l.body, 'g');
            const go = turns(w, l);
            w.chain.pay(txid(1), l.pkh);
            if (named) expect(await giveList(w, l, [txid(1)])).toEqual({ ok: true });
            await ask(w, l, 0, 'a');
            await ask(w, l, 1, 'b');
            w.clock.t += HOLD_SEC;
            expect(giftOf(await ask(w, l, 5, 'c'))).toBe(go(0));
            // Read as there this second; the first holder takes it the next.
            w.clock.t += 1;
            w.chain.spend(l.pkh[go(0)]!);
            for (const dt of [0, 10, 19, 20, 39, 40]) {
                const t = w.clock.t;
                w.clock.t += dt;
                const reads = w.chain.reads + w.chain.txReads;
                // Never "it is there": the seat is told there is no other gift, and its own is shown as gone.
                expect(await ask(w, l, 5, 'c', { lost: go(0) }), `${named} +${dt}`).toEqual(NONE);
                expect(w.chain.reads + w.chain.txReads, `${named} +${dt}`).toBeGreaterThan(reads);
                expect(await ask(w, l, 5, 'c')).toMatchObject({ gift: { i: go(0) }, gone: true });
                w.clock.t = t;
            }
        }
    });

    it('transactions the chain does not show are not taken, and a list it cannot read is not read with every request', async () => {
        const w = world();
        const l = await funded(w, 5);
        const go = turns(w, l);
        const bogus = Array.from({ length: 12 }, (_, n) => txid(900 + n));
        expect(await giveList(w, l, bogus)).toEqual(BUSY);
        expect(record(w, l).tx).toBeUndefined();
        let reads = w.chain.txReads;
        for (let n = 0; n < 100; n++) await look(w, l);
        for (let s = 0; s < 5; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBe(go(s));
        expect(w.chain.txReads).toBe(reads);
        // The same list is never taken with the chain away and refused with it back.
        w.chain.down = true;
        expect(await giveList(w, l, [txid(5)])).toEqual(BUSY);
        w.chain.down = false;
        w.chain.pay(txid(5), ['AAAAAAAAAAAAAAAAAAAAAAAAAAA']);
        expect(await giveList(w, l, [txid(5)])).toEqual({ refused: 'bad' });
        // A list that was taken, and a chain that then stops answering: one try in half a minute.
        w.chain.pay(txid(1), l.pkh.slice(0, 3));
        w.chain.pay(txid(2), l.pkh.slice(3));
        expect(await giveList(w, l, [txid(1), txid(2)])).toEqual({ ok: true });
        w.chain.down = true;
        w.clock.t += LOOK_FRESH_SEC;
        reads = w.chain.txReads;
        for (let n = 0; n < 100; n++) expect(await look(w, l)).toMatchObject({ left: 5, exact: true });
        for (let s = 0; s < 5; s++) expect(await ask(w, l, s, `n${s}`)).toMatchObject({ gift: { i: go(s) } });
        expect(w.chain.txReads - reads).toBe(2);
        w.clock.t += TX_FAIL_SEC;
        for (let n = 0; n < 100; n++) await look(w, l);
        expect(w.chain.txReads - reads).toBe(4);
    });

    it('a gift whose named output is spent and that holds a coin all the same (paid again) is found and handed out', async () => {
        const w = world();
        const l = await link(4);
        await w.guard.handle('new', l.body, 'g');
        const go = turns(w, l);
        w.chain.pay(txid(1), l.pkh);
        expect(await giveList(w, l, [txid(1)])).toEqual({ ok: true });
        // The giver takes the gift that goes first back and pays it again with a transaction it does not name.
        w.chain.spend(l.pkh[go(0)]!);
        (w.chain as unknown as { coins: Map<string, unknown> }).coins.set(l.pkh[go(0)]!, { sats: 100_000, token: false });
        w.clock.t += 60;
        // Until its place is read it is taken for gone.
        expect(await look(w, l)).toMatchObject({ left: 3, free: 3 });
        const handed: number[] = [];
        for (let s = 0; s < 5; s++) handed.push(giftOf(await ask(w, l, s, `n${s}`)));
        expect(handed).toEqual([go(0), go(1), go(2), go(3), -1]);
        expect(record(w, l).st[go(0)]).toMatchObject({ u: 1 });
        expect(record(w, l).st[go(0)].c).toBeUndefined();
        expect(await look(w, l)).toMatchObject({ left: 4, exact: false });
        // Another list while the chain is away is not taken, and leaves no mark behind.
        const before = JSON.stringify(record(w, l));
        w.chain.down = true;
        expect(await giveList(w, l, [txid(2)])).toEqual(BUSY);
        expect(JSON.stringify(record(w, l))).toBe(before);
    });

    it('a new list clears "gone" from gifts nobody was handed, and one place read decides a spent output', async () => {
        const w = world();
        const l = await link(4);
        await w.guard.handle('new', l.body, 'g');
        const go = turns(w, l);
        w.chain.pay(txid(1), l.pkh);
        expect(await giveList(w, l, [txid(1)])).toEqual({ ok: true });
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += 60;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(1));
        // One read of the place, and that gift is gone; no ask reads it again.
        expect(w.chain.reads).toBe(1);
        expect(record(w, l).st[go(0)]).toEqual({ c: 1, x: 1 });
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(2));
        expect(w.chain.reads).toBe(1);
        // The giver pays it again and names the new transaction too.
        w.chain.pay(txid(2), [l.pkh[go(0)]!]);
        expect(await giveList(w, l, [txid(1), txid(2)])).toEqual({ ok: true });
        expect(record(w, l).st[go(0)].x).toBeUndefined();
        expect(await look(w, l)).toMatchObject({ left: 4, exact: true });
        expect(giftOf(await ask(w, l, 3, 'c'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 4, 'd'))).toBe(go(3));
        // A gift that was handed out keeps its "gone" when the list changes: its holder was told.
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t += 60;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: go(1) }, gone: true });
        w.chain.down = true;
        w.clock.t += 60;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: go(1) }, gone: true });
    });

    it('free gifts that are empty, with no list of transactions: nobody is told to ask again for them, and each is read once a minute', async () => {
        const w = world();
        const l = await funded(w, 40);
        const go = turns(w, l);
        for (let s = 0; s < 10; s++) await ask(w, l, s, `n${s}`);
        // The giver takes the other thirty back with the rescue line.
        for (let i = 10; i < 40; i++) w.chain.spend(go.pkh[i]!);
        w.clock.t += 30;
        const reads = w.chain.reads;
        const answers: Answer[] = [];
        for (let s = 100; s < 130; s++) answers.push(await ask(w, l, s, `m${s}`));
        // Each ask reads five gifts; while gifts are left unread it is told they are not there, and once
        // all are known, of the gifts that were handed out: when the first is no longer kept. The ask that read the
        // last five had no reading left for those, which are there: it is told to try again, once, and not that there is none.
        expect(answers.slice(0, 5)).toEqual(Array.from({ length: 5 }, () => ({ refused: 'unfunded' })));
        expect(answers[5]).toEqual(BUSY);
        expect(answers.slice(6)).toEqual(Array.from({ length: 24 }, () => ({ wait: T0 + HOLD_SEC, kept: true })));
        expect(await ask(w, l, 105, 'm105')).toEqual({ wait: T0 + HOLD_SEC, kept: true });
        // The thirty, and one of those handed out.
        expect(w.chain.reads - reads).toBe(31);
        expect(await look(w, l)).toMatchObject({ count: 40, free: 30 });
        // A minute later they are read again, five an ask, and found if the giver paid meanwhile.
        w.chain.fund([l.pkh[go(12)]!]);
        w.clock.t += EMPTY_SEC;
        expect(giftOf(await ask(w, l, 200, 'late'))).toBe(go(12));
    });

    it('dust is no gift; with the transactions named, a token that arrives at a taken gift changes nothing', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        await ask(w, l, 0, 'a');
        await ask(w, l, 1, 'b');
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        w.chain.fund([l.pkh[go(0)]!], 999, false);
        w.clock.t += HOLD_SEC;
        expect(await ask(w, l, 8, 'v')).toEqual(NONE);
        const v = world();
        const named = await link(2);
        await v.guard.handle('new', named.body, 'g');
        v.chain.pay(txid(1), named.pkh);
        expect(await giveList(v, named, [txid(1)])).toEqual({ ok: true });
        const first = turns(v, named)(0);
        expect(giftOf(await ask(v, named, 0, 'a'))).toBe(first);
        await ask(v, named, 1, 'b');
        v.chain.spend(named.pkh[0]!);
        v.chain.spend(named.pkh[1]!);
        v.clock.t += 30;
        (v.chain as unknown as { coins: Map<string, unknown> }).coins.set(named.pkh[first]!, { sats: 546, token: true });
        v.clock.t += HOLD_SEC;
        expect(await ask(v, named, 8, 'v')).toEqual(NONE);
        expect(await ask(v, named, 0, 'a')).toMatchObject({ gift: { i: first }, gone: true });
        expect(v.chain.reads).toBe(0);
    });

    it('an entry that lands after the draw is not left believing it entered, and nothing of the window is kept', async () => {
        const w = world();
        const l = await funded(w, 3, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30 });
        const add = w.entries.add.bind(w.entries);
        let open: () => void = () => {};
        const gate = new Promise<void>(done => (open = done));
        w.entries.add = async (lid, t, s, net, rank, a, b) => {
            if (s === seat(1)) await gate;
            return add(lid, t, s, net, rank, a, b);
        };
        w.clock.t = T + 5;
        for (const s of [2, 3]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 30, draw: true });
        w.clock.t = T + 29;
        const slow = ask(w, l, 1, 'slow');
        await new Promise(done => setTimeout(done, 20));
        w.clock.t = T + 30;
        expect(giftOf(await ask(w, l, 2, 'n2'))).toBeGreaterThanOrEqual(0);
        open();
        // Not "wait until the end": it is told to ask again, and is then served first come from what the draw left.
        expect(await slow).toEqual(BUSY);
        expect(w.entries.size()).toEqual([0, 0]);
        expect(giftOf(await ask(w, l, 1, 'slow'))).toBeGreaterThanOrEqual(0);
        expect(record(w, l).rel).toBeUndefined();
    });

    it('ten networks fill a window; who finds it full is told so, and not that it waits in it', async () => {
        const w = world();
        const l = await funded(w, 100, { ...RULE, when: { kind: 'at', t: T }, windowSec: 600, perNet: 100 });
        w.clock.t = T + 1;
        for (let n = 0; n < 10; n++) for (let s = 0; s < 100; s++) expect(await ask(w, l, n * 100 + s, `evil${n}`)).toEqual({ wait: T + 600, draw: true });
        for (let s = 2000; s < 2050; s++) expect(await ask(w, l, s, `h${s}`)).toEqual({ refused: 'full', until: T + 600 });
        expect(w.entries.size()).toEqual([1, 1000]);
        // After the window they are told when the gifts the draw promised come free if nobody calls for them.
        w.clock.t = T + 600;
        expect(await ask(w, l, 2000, 'h2000')).toEqual({ wait: T + 600 + HOLD_SEC, drawn: { end: T + 600, entries: 1000, gifts: 100, holding: 100 } });
        w.clock.t = T + 600 + HOLD_SEC;
        expect(giftOf(await ask(w, l, 2000, 'h2000'))).toBeGreaterThanOrEqual(0);
    });

    it('a link nobody asks about again is the adapter\'s to end: the logic forgets what a request comes by', async () => {
        const w = world();
        for (let n = 0; n < 20; n++) {
            const l = await link(2);
            expect(await w.guard.handle('new', l.body, 'spam')).toEqual({ ok: true });
            if (n < 3) await w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'spam');
        }
        expect(await w.guard.handle('new', (await link(2)).body, 'spam')).toEqual(BUSY);
        w.clock.t += 500 * DAY;
        const l = await funded(w, 2);
        await ask(w, l, 1, 'a');
        // The logic forgets only what a request happens by: see the contract in ports.ts.
        expect(w.store.rows.size).toBe(21);
    });

    it('several guards on one store hand out no gift twice, and right passwords at once are not refused after wrong ones', async () => {
        const w = world();
        const l = await funded(w, 100, { ...RULE, password: true });
        w.store.lag = true;
        w.marks.lag = true;
        w.chain.lag = true;
        const guards = [another(w), another(w), another(w), another(w)];
        const answers = await Promise.all(
            Array.from({ length: 120 }, (_, s) => guards[s % 4]!.handle('ask', { lid: l.lid, kProof: l.kProof, pwProof: l.pwProof, seat: seat(s) }, `n${s}`)),
        );
        const gifts = answers.filter(a => 'gift' in a).map(giftOf);
        expect(new Set(gifts).size).toBe(gifts.length);
        expect(answers.filter(a => 'refused' in a && a.refused === 'password')).toEqual([]);
        // Nine wrong passwords from a room, and then twenty people there send the right one at once.
        const v = world();
        const room = await funded(v, 100, { ...RULE, password: true, perNet: 100 });
        v.marks.lag = true;
        const four = [another(v), another(v), another(v), another(v)];
        for (let n = 0; n < 9; n++) await four[0]!.handle('ask', { lid: room.lid, kProof: room.kProof, pwProof: wrongProof(), seat: seat(900 + n) }, 'room');
        const right = await Promise.all(
            Array.from({ length: 20 }, (_, s) => four[s % 4]!.handle('ask', { lid: room.lid, kProof: room.kProof, pwProof: room.pwProof, seat: seat(s) }, 'room')),
        );
        expect(right.filter(a => 'gift' in a)).toHaveLength(20);
        expect(v.marks.keys().filter(k => k.startsWith('p:')).map(k => v.marks.count(k))).toEqual([9]);
    });

    it('right passwords never add to the counts nor take from them; wrong ones among them count each once, up to the limit', async () => {
        const w = world();
        const l = await funded(w, 100, { ...RULE, password: true, perNet: 100 });
        const counts = (): string =>
            w.marks
                .keys()
                .filter(k => /^[pP]:/.test(k))
                .map(k => `${k[0]}=${w.marks.count(k)}`)
                .sort()
                .join(' ');
        for (let n = 0; n < 7; n++) await ask(w, l, 900 + n, 'room', { pwProof: wrongProof() });
        expect(counts()).toBe('P=7 p=7');
        expect((await Promise.all(Array.from({ length: 50 }, (_, s) => ask(w, l, s, 'room')))).every(a => 'gift' in a)).toBe(true);
        w.marks.lag = true;
        expect((await Promise.all(Array.from({ length: 50 }, (_, s) => ask(w, l, s, 'room')))).every(a => 'gift' in a)).toBe(true);
        expect(counts()).toBe('P=7 p=7');
        // Twenty-five wrong and twenty-five right at once: two more wrong ones are told "wrong", the tenth "wait".
        const mixed = await Promise.all(Array.from({ length: 50 }, (_, s) => ask(w, l, 500 + s, 'room', { pwProof: s % 2 ? wrongProof() : l.pwProof })));
        expect(mixed.filter(a => JSON.stringify(a) === '{"refused":"password"}')).toHaveLength(2);
        expect(counts()).toBe('P=10 p=10');
        expect(await ask(w, l, 77, 'room')).toMatchObject({ refused: 'password', until: expect.any(Number) });
        expect(counts()).toBe('P=10 p=10');
        // While the network waits, a wrong one adds nothing either.
        expect(await ask(w, l, 78, 'room', { pwProof: wrongProof() })).toEqual(await ask(w, l, 77, 'room'));
        expect(counts()).toBe('P=10 p=10');
    });

    it('the record at its largest, with a draw\'s hundred promises and every gift held twice, stays under 32 kB', async () => {
        const w = world();
        const l = await link(100, { ...RULE, when: { kind: 'at', t: T }, windowSec: 600, perNet: 100, password: true });
        await w.guard.handle('new', l.body, 'g');
        const txids = Array.from({ length: 12 }, (_, n) => txid(n + 1));
        txids.forEach((t, n) => w.chain.pay(t, l.pkh.slice(n * 9, n === 11 ? 100 : n * 9 + 9)));
        expect(await giveList(w, l, txids)).toEqual({ ok: true });
        w.clock.t = T + 1;
        for (let s = 0; s < 100; s++) await ask(w, l, s, `net${s}`);
        w.clock.t = T + 600;
        await ask(w, l, 0, 'net0');
        const bytes = (): number => new TextEncoder().encode(w.store.rows.get(l.lid)!.data).length;
        expect(bytes()).toBeLessThan(32_000);
        for (let s = 0; s < 100; s++) await ask(w, l, s, `net${s}`);
        w.clock.t += HOLD_SEC;
        for (let s = 100; s < 200; s++) await ask(w, l, s, `net${s}`);
        expect(record(w, l).seats).toHaveLength(200);
        expect(bytes()).toBeLessThan(32_000);
    });

    it('a drip whose window is a second shorter than its round hands every gift, and a draw made while the chain is silent stands', async () => {
        const w = world();
        const l = await funded(w, 6, { ...RULE, when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: 59 });
        for (let r = 0; r < 6; r++) {
            w.clock.t = T + r * 60 + 5;
            expect(await ask(w, l, r, `n${r}`)).toEqual({ wait: T + r * 60 + 59, draw: true });
        }
        w.clock.t = T + 6 * 60 + 5;
        const handed: number[] = [];
        for (let r = 0; r < 6; r++) handed.push(giftOf(await ask(w, l, r, `n${r}`)));
        expect([...handed].sort()).toEqual([0, 1, 2, 3, 4, 5]);
        const v = world();
        const one = await funded(v, 2, { ...RULE, when: { kind: 'at', t: T }, windowSec: 10, perNet: 1 });
        v.clock.t = T + 1;
        for (const s of [1, 2, 3]) await ask(v, one, s, `n${s}`);
        v.chain.down = true;
        v.clock.t = T + 10;
        const first = await ask(v, one, 1, 'n1');
        expect(record(v, one).rel).toBeUndefined();
        v.chain.down = false;
        const answers = [first, await ask(v, one, 1, 'n1'), await ask(v, one, 2, 'n2'), await ask(v, one, 3, 'n3')];
        expect(answers.filter(a => 'gift' in a)).toHaveLength(2);
    });

    it('a reading of a place belongs to its own link: a gift taken is not handed to a newcomer', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        const m = await link(2);
        m.body.gifts[0]!.pkh = l.pkh[go(0)]!;
        expect(await w.guard.handle('new', m.body, 'evil')).toEqual({ ok: true });
        const other: TestLink = { ...m, pkh: m.body.gifts.map(g => g.pkh) };
        w.chain.fund(other.pkh);
        await ask(w, l, 0, 'a');
        await ask(w, l, 1, 'b');
        // The shared place is read through the other link (which of its two goes first is that link's own secret,
        // so both are asked for), and then its holder takes the gift.
        w.clock.t = T0 + HOLD_SEC + 19;
        expect([giftOf(await ask(w, other, 0, 'evil')), giftOf(await ask(w, other, 1, 'evil'))].sort()).toEqual([0, 1]);
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += 19;
        const reads = w.chain.reads;
        expect(giftOf(await ask(w, l, 7, 'v'))).toBe(go(1));
        expect(w.chain.reads - reads).toBe(2);
        expect(record(w, l).st[go(0)].x).toBe(1);
        // And a reading kept in memory never makes the record's own younger than it is.
        const u = world();
        const k = await funded(u, 2);
        await ask(u, k, 0, 'a');
        u.clock.t += 15;
        await ask(u, k, 1, 'b');
        u.clock.t += 4;
        await ask(u, k, 0, 'a');
        expect(record(u, k).st[turns(u, k)(0)].s).toBe(T0);
    });

    it('a link made the old way and not paid for is forgotten two hours after it was made, a timed one too; one paid meanwhile stays', async () => {
        const w = world();
        const at = T0 + 10 * DAY;
        const l = await link(4, { ...RULE, when: { kind: 'at', t: at } });
        await w.guard.handle('new', l.body, 'g');
        w.clock.t = T0 + HOUR;
        for (let n = 0; n < 3; n++) expect(await ask(w, l, 1, 'a')).toEqual({ wait: at });
        expect(w.chain.reads).toBe(0);
        // The giver pays within the two hours and names the transaction.
        w.chain.pay(txid(1), l.pkh);
        expect(await giveList(w, l, [txid(1)])).toEqual({ ok: true });
        w.clock.t = T0 + 3 * HOUR;
        expect(await look(w, l)).toMatchObject({ count: 4, left: 4, exact: true });
        // Never paid for, it is forgotten two hours after it was made, whatever its own time.
        const v = world();
        const unpaid = await link(4, { ...RULE, when: { kind: 'at', t: at } });
        await v.guard.handle('new', unpaid.body, 'g');
        v.clock.t = T0 + 2 * HOUR - 1;
        expect(await ask(v, unpaid, 1, 'a')).toEqual({ wait: at });
        expect(v.chain.reads).toBe(0);
        v.clock.t = T0 + 2 * HOUR;
        expect(await ask(v, unpaid, 1, 'a')).toEqual({ refused: 'unknown' });
        expect(v.chain.reads).toBe(4);
        expect(record(v, unpaid)).toEqual({ v: 1, dead: 1, made: T0 });
    });
});
