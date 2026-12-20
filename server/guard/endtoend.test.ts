// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC, type Rule } from '../../src/core/guard/rule';
import { CHAIN_TRIES, FRESH_SEC, GONE_AGAIN_SEC, LOST_FRESH_SEC, PW_SHORT, PW_SHORT_SEC } from './guard';
import { RULE, T0, ask, funded, giftOf, link, record, seat, turns, txid, world, type TestLink, type World } from './testkit';

/*
 * The guard from end to end, each promise held by a test: a draw is made among those who waited whatever the store
 * does, "lost" is answered at a small cost, a network has another name at every link, and a gift called gone is
 * read again.
 */

const BUSY = { refused: 'busy' };
const NONE = { none: true };
const NETWORK = { refused: 'network' };
const T = T0 + 60;
const WIN = 30;
const DRAW: Rule = { ...RULE, when: { kind: 'at', t: T }, windowSec: WIN };

/** A link of two gifts whose window five seats of five networks entered, at the moment the window has closed. */
async function closedWindow(): Promise<{ w: World; l: TestLink }> {
    const w = world();
    const l = await funded(w, 2, DRAW);
    w.clock.t = T + 1;
    for (let s = 1; s <= 5; s++) expect(await ask(w, l, s, `net${s}`)).toEqual({ wait: T + WIN, draw: true });
    w.clock.t = T + WIN + 5;
    return { w, l };
}

/** The draw is made among the five who entered, newcomers win nothing, and the winners are handed the gifts. */
async function settlesAmongEntrants(w: World, l: TestLink): Promise<void> {
    expect(w.entries.peek(l.lid, T)).toHaveLength(5);
    expect(record(w, l).rel.t).toBe(T);
    // Two who were never in the draw come first: they are told when a promise would lapse, and handed nothing.
    const lapse = { wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: 5, gifts: 2, holding: 2 } };
    expect(await ask(w, l, 99, 'late-net')).toEqual(lapse);
    expect(await ask(w, l, 98, 'late-net-2')).toEqual(lapse);
    const won = (record(w, l).wins[0].s as [string, string][]).map(e => e[0]);
    expect(won).toHaveLength(2);
    const entrants = [1, 2, 3, 4, 5];
    for (const name of won) expect(entrants.map(seat)).toContain(name);
    // Only now, with the draw written, are those who waited forgotten.
    expect(w.entries.size()).toEqual([0, 0]);
    const answers = await Promise.all(entrants.map(s => ask(w, l, s, `net${s}`)));
    expect(answers.filter(a => 'gift' in a)).toHaveLength(2);
    entrants.forEach((s, at) => expect('gift' in answers[at]!).toBe(won.includes(seat(s))));
    expect(await ask(w, l, 99, 'late-net')).toEqual({ wait: T + WIN + 5 + HOLD_SEC, kept: true, drawn: { end: T + WIN, entries: 5, gifts: 2, holding: 2 } });
}

describe('a draw is made among those who waited, whatever the store does at the close of the window', () => {
    it('keeps those who waited when the write of the draw loses every time, and the next ask draws among them', async () => {
        const { w, l } = await closedWindow();
        // Every write loses, as with a store that is raced or late.
        w.store.beforePut = () => true;
        expect(await ask(w, l, 1, 'net1')).toEqual(BUSY);
        w.store.beforePut = null;
        await settlesAmongEntrants(w, l);
    });

    it('keeps them when a call to the store throws after they were fetched', async () => {
        const { w, l } = await closedWindow();
        w.store.beforePut = () => {
            throw new Error('the store is away');
        };
        expect(await ask(w, l, 1, 'net1')).toEqual(BUSY);
        w.store.beforePut = null;
        await settlesAmongEntrants(w, l);
    });

    it('keeps them when the record cannot be read again after they were fetched', async () => {
        const { w, l } = await closedWindow();
        const all = w.entries.all.bind(w.entries);
        const get = w.store.get.bind(w.store);
        // The store goes away the moment the entrants were handed over.
        w.entries.all = async (lid, t) => {
            const list = await all(lid, t);
            w.store.get = () => Promise.reject(new Error('the store is away'));
            return list;
        };
        expect(await ask(w, l, 1, 'net1')).toEqual(BUSY);
        w.entries.all = all;
        w.store.get = get;
        await settlesAmongEntrants(w, l);
    });

    it('still forgets them at once when the draw was written, by this call or by another guard before it', async () => {
        const { w, l } = await closedWindow();
        expect(await ask(w, l, 99, 'late-net')).toEqual({ wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: 5, gifts: 2, holding: 2 } });
        expect(record(w, l).rel).toBeUndefined();
        expect(w.entries.size()).toEqual([0, 0]);
    });
});

describe('"lost" is answered at a small cost', () => {
    /** A link of three gifts paid by twelve transactions the giver named. */
    async function named(): Promise<{ w: World; l: TestLink }> {
        const w = world();
        const l = await link(3);
        expect(await w.guard.handle('new', l.body, 'giver-net')).toEqual({ ok: true });
        const tx = Array.from({ length: 12 }, (_, i) => txid(i + 1));
        tx.forEach(t => w.chain.pay(t, l.pkh));
        expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: tx }, 'giver-net')).toEqual({ ok: true });
        return { w, l };
    }

    it('answers a seat that holds no such gift from the record alone: no chain read, no write', async () => {
        const { w, l } = await named();
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        w.clock.t += 100;
        const before = [w.chain.txReads, w.chain.reads, w.store.puts];
        // Seats the record does not hold, and a seat that holds another gift than the one it names.
        for (let n = 0; n < 10; n++) expect(await ask(w, l, 500 + n, 'one-net', { lost: go(0) })).toEqual({ lost: 'unheld' });
        expect(await ask(w, l, 1, 'a', { lost: go(1) })).toEqual({ lost: 'unheld' });
        expect([w.chain.txReads, w.chain.reads, w.store.puts]).toEqual(before);
    });

    it('reads the transactions once for a link however often "lost" is said within the floor, and the place every time', async () => {
        const { w, l } = await named();
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        w.clock.t += 100;
        const tx = w.chain.txReads;
        const places = w.chain.reads;
        for (let n = 0; n < 5; n++) expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual({ lost: 'there' });
        expect(w.chain.txReads).toBe(tx + 12);
        // The first is answered by the transactions it read itself; each of the others asks the gift's own place.
        expect(w.chain.reads).toBe(places + 4);
        // Within the floor the answer is still the chain's of this moment: the gift is taken, and "lost" says so.
        w.clock.t += LOST_FRESH_SEC - 1;
        w.chain.spend(l.pkh[go(0)]!);
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual({ lost: 'taken' });
        expect(w.chain.txReads).toBe(tx + 12);
        expect(w.chain.reads).toBe(places + 5);
        // Past the floor the transactions are read again.
        w.clock.t += 1;
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual({ lost: 'taken' });
        expect(w.chain.txReads).toBe(tx + 24);
    });
});

describe('a network has another name at every link', () => {
    it('keeps one network under two names in the records and the windows of two links', async () => {
        const w = world();
        const a = await funded(w, 3);
        const b = await funded(w, 3);
        const timedA = await funded(w, 3, { ...RULE, when: { kind: 'at', t: T0 }, windowSec: WIN });
        const timedB = await funded(w, 3, { ...RULE, when: { kind: 'at', t: T0 }, windowSec: WIN });
        const net = '203.0.113.77';
        for (const l of [a, b]) expect(giftOf(await ask(w, l, 1, net))).toBeGreaterThanOrEqual(0);
        for (const l of [timedA, timedB]) expect(await ask(w, l, 1, net)).toEqual({ wait: T0 + WIN, draw: true });
        const names = [record(w, a).nets[0], record(w, b).nets[0], w.entries.peek(timedA.lid, T0)[0]![1], w.entries.peek(timedB.lid, T0)[0]![1]] as string[];
        for (const name of names) expect(name).toHaveLength(22);
        expect(new Set(names).size).toBe(4);
        // The same network at the same link is one name: a second seat of it adds none.
        expect(giftOf(await ask(w, a, 2, net))).toBeGreaterThanOrEqual(0);
        expect(record(w, a).nets).toEqual([names[0]]);
    });

    it('counts a network\'s share at each link as before', async () => {
        const w = world();
        const a = await funded(w, 5);
        const b = await funded(w, 5);
        for (const l of [a, b]) {
            expect(giftOf(await ask(w, l, 1, 'n'))).toBeGreaterThanOrEqual(0);
            expect(giftOf(await ask(w, l, 2, 'n'))).toBeGreaterThanOrEqual(0);
            expect(await ask(w, l, 3, 'n')).toEqual(NETWORK);
            expect(giftOf(await ask(w, l, 3, 'm'))).toBeGreaterThanOrEqual(0);
        }
    });

    it('lets a network into a draw, and lets it win, only as often as its share', async () => {
        const w = world();
        const l = await funded(w, 3, { ...DRAW, perNet: 1 });
        w.clock.t = T + 1;
        expect(await ask(w, l, 1, 'n')).toEqual({ wait: T + WIN, draw: true });
        expect(await ask(w, l, 2, 'n')).toEqual(NETWORK);
        expect(await ask(w, l, 3, 'm')).toEqual({ wait: T + WIN, draw: true });
        w.clock.t = T + WIN;
        expect(giftOf(await ask(w, l, 1, 'n'))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 3, 'm'))).toBeGreaterThanOrEqual(0);
        // The winner's network has had its share: another seat of it is refused, a third network is not.
        expect(await ask(w, l, 4, 'n')).toEqual(NETWORK);
        expect(giftOf(await ask(w, l, 5, 'o'))).toBeGreaterThanOrEqual(0);
    });

    it('makes a network wait after too many wrong passwords at the link they were tried at, and not at another', async () => {
        const w = world();
        const rule: Rule = { ...RULE, password: true };
        const a = await funded(w, 3, rule);
        const b = await funded(w, 3, rule);
        const until = (Math.floor(T0 / PW_SHORT_SEC) + 1) * PW_SHORT_SEC;
        for (let n = 1; n < PW_SHORT; n++) expect(await ask(w, a, 1, 'n', { pwProof: a.kProof })).toEqual({ refused: 'password' });
        expect(await ask(w, a, 1, 'n', { pwProof: a.kProof })).toEqual({ refused: 'password', until });
        // The right password is refused there now, from this network; another network, and another link, are not.
        expect(await ask(w, a, 1, 'n')).toEqual({ refused: 'password', until });
        expect(giftOf(await ask(w, a, 2, 'm'))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, b, 1, 'n'))).toBeGreaterThanOrEqual(0);
    });
});

describe('a gift that was handed out and called gone is read again', () => {
    it('reads the place again once the reading is old, and the gift is offered to a second holder after all', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        // A node that lags says once that the first gift is not there, and its seat never comes back.
        const said = T0 + HOLD_SEC - 100;
        w.clock.t = said;
        w.chain.spend(l.pkh[go(0)]!);
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        expect(record(w, l).st[go(0)]).toMatchObject({ x: 1, y: said });
        w.chain.fund([l.pkh[go(0)]!]);
        // The holds are over. The other gift goes to a second holder; the one called gone is not asked about yet.
        w.clock.t = T0 + HOLD_SEC;
        expect(giftOf(await ask(w, l, 3, 'c'))).toBe(go(1));
        const reads = w.chain.reads;
        const puts = w.store.puts;
        expect(await ask(w, l, 4, 'd')).toEqual(NONE);
        w.clock.t = said + GONE_AGAIN_SEC - 1;
        expect(await ask(w, l, 4, 'd')).toEqual(NONE);
        expect([w.chain.reads, w.store.puts]).toEqual([reads, puts]);
        // Once the reading is old the place is asked again, and the gift is there.
        w.clock.t = said + GONE_AGAIN_SEC;
        expect(giftOf(await ask(w, l, 4, 'd'))).toBe(go(0));
        expect(w.chain.reads).toBe(reads + 1);
        const st = record(w, l).st[go(0)];
        expect(st.x).toBeUndefined();
        expect(st.y).toBeUndefined();
        expect(st.h).toHaveLength(2);
        const seen = await w.guard.handle('look', { lid: l.lid }, 'x');
        expect(seen).toMatchObject({ look: { left: 2 } });
    });

    it('asks about gifts that are truly gone once in that span each, and never more than a call may', async () => {
        const w = world();
        const l = await funded(w, 8);
        for (let s = 0; s < 8; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBeGreaterThanOrEqual(0);
        l.pkh.forEach(p => w.chain.spend(p));
        w.clock.t += FRESH_SEC;
        for (let s = 0; s < 8; s++) expect(await ask(w, l, s, `n${s}`)).toMatchObject({ gone: true });
        w.clock.t += HOLD_SEC + GONE_AGAIN_SEC;
        let reads = w.chain.reads;
        const asked = async (seatNo: number): Promise<number> => {
            expect(await ask(w, l, seatNo, `late${seatNo}`)).toEqual(NONE);
            const n = w.chain.reads - reads;
            reads = w.chain.reads;
            return n;
        };
        // Eight gone gifts: one call asks about as many as it may, the next about the rest, and then nobody asks.
        expect(await asked(100)).toBe(CHAIN_TRIES);
        expect(await asked(101)).toBe(8 - CHAIN_TRIES);
        expect(await asked(102)).toBe(0);
        w.clock.t += GONE_AGAIN_SEC - 1;
        expect(await asked(103)).toBe(0);
        // A span later they are asked about again; a chain that is away is asked once, and the answer is the same.
        w.clock.t += 1;
        w.chain.down = true;
        expect(await asked(104)).toBe(1);
        expect(await asked(105)).toBe(1);
        expect(record(w, l).z).toBeGreaterThan(0);
    });

    it('does not ask again about a gift the giver\'s transactions answer for', async () => {
        const w = world();
        const l = await link(2);
        expect(await w.guard.handle('new', l.body, 'giver-net')).toEqual({ ok: true });
        w.chain.pay(txid(1), l.pkh);
        expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver-net')).toEqual({ ok: true });
        for (let s = 0; s < 2; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBeGreaterThanOrEqual(0);
        l.pkh.forEach(p => w.chain.spend(p));
        w.clock.t += HOLD_SEC + GONE_AGAIN_SEC;
        const reads = w.chain.reads;
        expect(await ask(w, l, 9, 'late')).toEqual(NONE);
        expect(w.chain.reads).toBe(reads);
    });
});
