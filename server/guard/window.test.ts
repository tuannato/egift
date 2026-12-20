// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC, type Rule } from '../../src/core/guard/rule';
import { ENTRANTS_MAX, FRESH_SEC } from './guard';
import { MemoryEntries } from './ports';
import { RULE, T0, ask, funded, giftOf, link, record, seat, turns, world, type TestLink, type World } from './testkit';
import { hex, mac, unb64 } from './wire';

const T = T0 + 600;
/** The window's length in these tests: the giver's choice, here half a minute. */
const WIN = 30;
const AT: Rule = { ...RULE, when: { kind: 'at', t: T } };
const AT_WINDOW: Rule = { ...AT, windowSec: WIN };
const NONE = { none: true };
const NETWORK = { refused: 'network' };
const END = { wait: T + WIN, draw: true };

/** The seats in the order the window's chance puts them, worked out here from the record's own random value. */
function drawn(w: World, l: TestLink, seats: number[]): number[] {
    const key = unb64(record(w, l).rel.seed, 16)!;
    return seats
        .map(s => ({ s, rank: hex(mac(key, unb64(seat(s), 16)!)) }))
        .sort((x, y) => (x.rank < y.rank ? -1 : 1))
        .map(r => r.s);
}

describe('when: at a set time', () => {
    it('answers with the time before it, without asking the chain or writing, and hands out first come from it', async () => {
        const w = world();
        const l = await funded(w, 3, AT);
        const go = turns(w, l);
        const puts = w.store.puts;
        w.clock.t = T - 1;
        expect(await ask(w, l, 1, 'a')).toEqual({ wait: T });
        expect(w.chain.reads).toBe(0);
        expect(w.store.puts).toBe(puts);
        w.clock.t = T;
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(1));
    });
});

describe('when: a few at a time', () => {
    const DRIP: Rule = { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: 60 } };

    it('lets k gifts out each round, and answers with the next round when a round is used up', async () => {
        const w = world();
        const l = await funded(w, 5, DRIP);
        const go = turns(w, l);
        w.clock.t = T - 60;
        expect(await ask(w, l, 1, 'n1')).toEqual({ wait: T });
        w.clock.t = T;
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'n2'))).toBe(go(1));
        expect(await ask(w, l, 3, 'n3')).toEqual({ wait: T + 60 });
        w.clock.t = T + 59;
        expect(await ask(w, l, 3, 'n3')).toEqual({ wait: T + 60 });
        // Those who have theirs keep being given it.
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(0));
        w.clock.t = T + 60;
        expect(giftOf(await ask(w, l, 3, 'n3'))).toBe(go(2));
        expect(giftOf(await ask(w, l, 4, 'n4'))).toBe(go(3));
        expect(await ask(w, l, 5, 'n5')).toEqual({ wait: T + 120 });
        w.clock.t = T + 120;
        expect(giftOf(await ask(w, l, 5, 'n5'))).toBe(go(4));
        // Every gift is out and held: there is no round to wait for, only the end of the first hold.
        expect(await ask(w, l, 6, 'n6')).toEqual({ wait: T + HOLD_SEC, kept: true });
    });

    it('keeps what a round nobody came to let out for those who come later', async () => {
        const w = world();
        const l = await funded(w, 5, DRIP);
        const go = turns(w, l);
        w.clock.t = T + 60 + 45;
        for (let s = 1; s <= 4; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBe(go(s - 1));
        expect(await ask(w, l, 5, 'n5')).toEqual({ wait: T + 120 });
    });

    it('holds the cap per network across rounds', async () => {
        const w = world();
        const l = await funded(w, 6, DRIP);
        const go = turns(w, l);
        w.clock.t = T;
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'n1'))).toBe(go(1));
        w.clock.t = T + 60;
        expect(await ask(w, l, 3, 'n1')).toEqual(NETWORK);
    });
});

describe('window', () => {
    it('gathers those who ask within the window, hands nothing before its end, then hands by chance', async () => {
        const w = world();
        const l = await funded(w, 3, AT_WINDOW);
        const seats = [1, 2, 3, 4, 5, 6];
        for (const s of seats) {
            w.clock.t = T + s * 4;
            expect(await ask(w, l, s, `n${s}`)).toEqual(END);
        }
        // The record was written once, for the window's own random value: who waits is kept beside it.
        const puts = w.store.puts;
        expect(record(w, l).rel).toEqual({ t: T, seed: record(w, l).rel.seed });
        expect(w.entries.peek(l.lid, T).map(e => e[0])).toEqual(seats.map(seat));
        w.clock.t = T + WIN - 1;
        // Asking again changes nothing, and writes nothing.
        for (const s of seats) expect(await ask(w, l, s, `n${s}`)).toEqual(END);
        expect(w.store.puts).toBe(puts);
        expect(w.entries.adds).toBe(6);
        expect(w.chain.reads).toBe(0);
        expect(record(w, l).st).toEqual([{}, {}, {}]);
        expect(record(w, l).seats).toEqual([]);

        const order = drawn(w, l, seats);
        w.clock.t = T + WIN;
        // They come back last first: who comes back first makes no difference either.
        const got = new Map<number, number>();
        for (const s of [...seats].reverse()) {
            const a = await ask(w, l, s, `n${s}`);
            if ('gift' in a) got.set(s, a.gift.i);
            // Three gifts are promised to the three chosen: the others are told when a promise would lapse.
            else expect(a, String(s)).toEqual(got.size < 3 ? { wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: 6, gifts: 3, holding: 3 } } : { wait: T + WIN + HOLD_SEC, kept: true, drawn: { end: T + WIN, entries: 6, gifts: 3, holding: 3 } });
        }
        expect([...got.keys()].sort()).toEqual(order.slice(0, 3).sort());
        expect([...got.values()].sort()).toEqual([0, 1, 2]);
        expect(record(w, l).rel).toBeUndefined();
        expect(record(w, l).wins).toBeUndefined();
        expect(w.entries.size()).toEqual([0, 0]);
    });

    it('the window lasts as long as the giver set it', async () => {
        for (const windowSec of [10, 600]) {
            const w = world();
            const l = await funded(w, 2, { ...AT, windowSec });
            const go = turns(w, l);
            w.clock.t = T + windowSec - 1;
            expect(await ask(w, l, 1, 'n1')).toEqual({ wait: T + windowSec, draw: true });
            w.clock.t = T + windowSec;
            expect(giftOf(await ask(w, l, 2, 'n2'))).toBe(go(0));
            expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(1));
        }
    });

    it('the order of the draw does not depend on the order of arrival within the window', async () => {
        const l = await link(4, AT_WINDOW);
        const seats = Array.from({ length: 12 }, (_, s) => s);
        const winners = async (arrival: number[]): Promise<number[]> => {
            const w = world();
            await w.guard.handle('new', l.body, 'giver');
            w.chain.fund(l.pkh);
            for (const [at, s] of arrival.entries()) {
                w.clock.t = T + at * 2;
                expect(await ask(w, l, s, `n${s}`)).toEqual(END);
            }
            w.clock.t = T + WIN;
            const won: number[] = [];
            for (const s of seats) if ('gift' in (await ask(w, l, s, `n${s}`))) won.push(s);
            return won;
        };
        const forward = await winners(seats);
        const backward = await winners([...seats].reverse());
        const mixed = await winners([5, 0, 11, 3, 8, 1, 10, 2, 7, 4, 9, 6]);
        expect(forward).toHaveLength(4);
        expect(backward).toEqual(forward);
        expect(mixed).toEqual(forward);
        // Were it first come, the first four to arrive would have won in each run: they are different sets.
        expect(forward.join() === '0,1,2,3' && backward.join() === '8,9,10,11').toBe(false);
    });

    it('lets a network into a window only as often as its cap allows, and counts its winners against it', async () => {
        const w = world();
        const l = await funded(w, 5, { ...AT_WINDOW, perNet: 1 });
        w.clock.t = T + 1;
        expect(await ask(w, l, 1, 'a')).toEqual(END);
        expect(await ask(w, l, 2, 'a')).toEqual(NETWORK);
        expect(await ask(w, l, 3, 'b')).toEqual(END);
        expect(w.entries.peek(l.lid, T)).toHaveLength(2);
        w.clock.t = T + WIN;
        // The window closed with seat 1 chosen and not yet back: its network's one gift is spoken for.
        expect(await ask(w, l, 2, 'a')).toEqual(NETWORK);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
        expect(await ask(w, l, 2, 'a')).toEqual(NETWORK);
    });

    it('a network set to thirty has thirty seats in the window and the thirty-first is refused', async () => {
        const w = world();
        const l = await funded(w, 40, { ...AT_WINDOW, perNet: 30 });
        w.clock.t = T + 5;
        for (let s = 0; s < 30; s++) expect(await ask(w, l, s, 'room')).toEqual(END);
        expect(await ask(w, l, 30, 'room')).toEqual(NETWORK);
        w.clock.t = T + WIN;
        const got = new Set<number>();
        for (let s = 0; s < 30; s++) got.add(giftOf(await ask(w, l, s, 'room')));
        expect(got.size).toBe(30);
        expect(got.has(-1)).toBe(false);
        expect(await ask(w, l, 31, 'room')).toEqual(NETWORK);
    });

    it('after the window arrivals are served first come, from what the draw did not promise', async () => {
        const w = world();
        const l = await funded(w, 3, AT_WINDOW);
        const go = turns(w, l);
        w.clock.t = T + 3;
        expect(await ask(w, l, 1, 'n1')).toEqual(END);
        expect(await ask(w, l, 2, 'n2')).toEqual(END);
        w.clock.t = T + WIN + 1;
        // Two gifts are promised to the two who waited; the third is the newcomer's at once.
        expect(giftOf(await ask(w, l, 7, 'n7'))).toBe(go(0));
        // The next one is not told "none" while promises stand: it is told when they lapse. It is in no draw,
        // and its answer does not say `draw`: only a seat entered in a window is told so.
        expect(await ask(w, l, 8, 'n8')).toEqual({ wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: 2, gifts: 3, holding: 3 } });
        expect(giftOf(await ask(w, l, 2, 'n2'))).toBe(go(1));
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(2));
        expect(await ask(w, l, 8, 'n8')).toEqual({ wait: T + WIN + 1 + HOLD_SEC, kept: true, drawn: { end: T + WIN, entries: 2, gifts: 3, holding: 3 } });
    });

    it('a promise not called for within the hold lapses, and the gift goes to who comes', async () => {
        const w = world();
        const l = await funded(w, 2, AT_WINDOW);
        const go = turns(w, l);
        w.clock.t = T;
        expect(await ask(w, l, 1, 'n1')).toEqual(END);
        expect(await ask(w, l, 2, 'n2')).toEqual(END);
        w.clock.t = T + WIN;
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(0));
        w.clock.t = T + WIN + HOLD_SEC - 1;
        expect(await ask(w, l, 3, 'n3')).toEqual({ wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: 2, gifts: 2, holding: 2 } });
        expect(record(w, l).wins.map((x: { u: number; d: number; s: string[][] }) => [x.u, x.d, x.s.map(e => e[0])])).toEqual([[T + WIN + HOLD_SEC, T + WIN + HOLD_SEC, [seat(2)]]]);
        w.clock.t = T + WIN + HOLD_SEC;
        expect(giftOf(await ask(w, l, 3, 'n3'))).toBe(go(1));
        expect(record(w, l).wins).toBeUndefined();
        // The one who was chosen and stayed away is a newcomer now, and finds no gift to have now: the other was taken, and
        // this one is kept for the one it went to.
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 2, 'n2')).toEqual({ wait: T + WIN + 2 * HOLD_SEC, kept: true });
    });

    it('a window nobody came back to in time promises nothing', async () => {
        const w = world();
        const l = await funded(w, 2, AT_WINDOW);
        const go = turns(w, l);
        w.clock.t = T;
        expect(await ask(w, l, 1, 'n1')).toEqual(END);
        w.clock.t = T + WIN + HOLD_SEC;
        // A look settles nothing: it only reads.
        await w.guard.handle('look', { lid: l.lid }, 'n9');
        expect(record(w, l).rel.t).toBe(T);
        expect(w.entries.size()).toEqual([1, 1]);
        expect(giftOf(await ask(w, l, 5, 'n5'))).toBe(go(0));
        expect(record(w, l).rel).toBeUndefined();
        expect(record(w, l).wins).toBeUndefined();
        expect(w.entries.size()).toEqual([0, 0]);
    });

    it('a winner is handed only a gift read as there at that moment, and keeps its promise while the chain is silent', async () => {
        const w = world();
        const l = await funded(w, 2, AT_WINDOW);
        const go = turns(w, l);
        w.clock.t = T;
        expect(await ask(w, l, 1, 'n1')).toEqual(END);
        w.clock.t = T + WIN;
        w.chain.down = true;
        expect(await ask(w, l, 1, 'n1')).toEqual({ refused: 'busy' });
        expect(record(w, l).wins[0].s).toHaveLength(1);
        w.chain.down = false;
        // The giver took the first gift back meanwhile.
        w.chain.spend(l.pkh[go(0)]!);
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(1));
    });

    it('with a drip each round has its window, and who is not chosen is told the next round', async () => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: WIN });
        const go = turns(w, l);
        w.clock.t = T + 2;
        expect(await ask(w, l, 1, 'n1')).toEqual(END);
        expect(await ask(w, l, 2, 'n2')).toEqual(END);
        const [first, second] = drawn(w, l, [1, 2]);
        w.clock.t = T + WIN;
        expect(await ask(w, l, second!, `n${second}`)).toEqual({ wait: T + 60, drawn: { end: T + WIN, entries: 2, gifts: 1, holding: 1 } });
        expect(giftOf(await ask(w, l, first!, `n${first}`))).toBe(go(0));
        // The second round: the one left over waits in its window, alone, and is chosen.
        w.clock.t = T + 60;
        expect(await ask(w, l, second!, `n${second}`)).toEqual({ wait: T + 60 + WIN, draw: true });
        // Who has a gift is given it, window or not.
        expect(giftOf(await ask(w, l, first!, `n${first}`))).toBe(go(0));
        w.clock.t = T + 60 + WIN;
        expect(giftOf(await ask(w, l, second!, `n${second}`))).toBe(go(1));
        // Between windows a newcomer finds the round used up.
        expect(await ask(w, l, 3, 'n3')).toEqual({ wait: T + 120, drawn: { end: T + 60 + WIN, entries: 1, gifts: 1, holding: 2 } });
    });

    it('a seat that lost a race the guard made is served within what the drip has let out, like anyone', async () => {
        const w = world();
        const l = await funded(w, 3, { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: 1200 }, windowSec: WIN });
        const go = turns(w, l);
        w.clock.t = T + WIN;
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'n2'))).toBe(go(1));
        // Only two are out, and the third is not let out yet: nobody is offered a held gift while a gift is free.
        w.clock.t = T + WIN + HOLD_SEC;
        expect(await ask(w, l, 3, 'n3')).toEqual({ wait: T + 1200 });
        w.clock.t = T + 1200 - 5;
        expect(giftOf(await ask(w, l, 4, 'n4'))).toBe(-1);
        w.clock.t = T + 1200 + WIN;
        expect(giftOf(await ask(w, l, 3, 'n3'))).toBe(go(2));
        w.clock.t = T + 1200 + WIN + HOLD_SEC;
        expect(giftOf(await ask(w, l, 4, 'n4'))).toBe(go(0));
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += FRESH_SEC;
        // Nothing is free, and one who lost is never made a second holder of what another seat holds.
        expect(await ask(w, l, 1, 'n1', { lost: go(0) })).toEqual({ none: true });
    });

    it('a network\'s share holds from round to round when its promises are not called for, and those who come after are never told none', async () => {
        const w = world();
        const l = await funded(w, 30, { ...RULE, when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: WIN });
        let fresh = 1000;
        const evil: string[] = [];
        const honest: string[] = [];
        for (let round = 0; round < 20; round++) {
            w.clock.t = T + round * 60;
            // Two new seats of one network at the start of every round; what they win is never called for.
            const e = [await ask(w, l, fresh++, 'evil'), await ask(w, l, fresh++, 'evil')];
            evil.push(e.map(a => ('wait' in a ? 'in' : 'refused' in a ? a.refused : '?')).join());
            // One more after the window, each on a network of its own.
            w.clock.t = T + round * 60 + 40;
            const a = await ask(w, l, round, `h${round}`);
            honest.push('gift' in a ? 'gift' : 'wait' in a ? 'wait' : JSON.stringify(a));
        }
        // Rounds 0 and 1: the network wins its two promises. From then on it is refused, while they stand (fifteen
        // minutes) and through the window of the round after each lapses: round 16 for the first, 17 for the second.
        expect(evil.slice(0, 2)).toEqual(['in,in', 'in,network']);
        expect(evil.slice(2, 17)).toEqual(Array.from({ length: 15 }, () => 'network,network'));
        expect(evil[17]).toBe('in,network');
        // Those who come after are told to wait in two rounds, and are handed a gift in every other round.
        expect(honest.slice(0, 2)).toEqual(['wait', 'wait']);
        expect(honest.slice(2, 17)).toEqual(Array.from({ length: 15 }, () => 'gift'));
        expect(honest).not.toContain(JSON.stringify(NONE));
    });

    it('three hundred seats arriving in one window at once all enter, with one write of the record', async () => {
        const w = world();
        const l = await funded(w, 5, AT_WINDOW);
        w.clock.t = T + 1;
        w.store.lag = true;
        w.entries.lag = true;
        const puts = w.store.puts;
        const answers = await Promise.all(Array.from({ length: 300 }, (_, s) => ask(w, l, s, `n${s}`)));
        expect(answers).toEqual(Array.from({ length: 300 }, () => END));
        expect(w.entries.peek(l.lid, T)).toHaveLength(300);
        expect(w.store.puts - puts).toBe(1);
        // And when they all come back at once at the end, five are handed a gift and nobody is told busy.
        w.clock.t = T + WIN;
        w.chain.lag = true;
        const back = await Promise.all(Array.from({ length: 300 }, (_, s) => ask(w, l, s, `n${s}`)));
        expect(new Set(back.filter(a => 'gift' in a).map(giftOf)).size).toBe(5);
        expect(back.filter(a => 'refused' in a)).toEqual([]);
        expect(w.entries.size()).toEqual([0, 0]);
    });

    it('gathers a thousand seats in one window and no more; one more is told that it is full, not that it waits in it', async () => {
        const w = world();
        const l = await funded(w, 2, AT_WINDOW);
        w.clock.t = T + 1;
        for (let s = 0; s < ENTRANTS_MAX; s++) expect(await ask(w, l, s, `net-${s}`)).toEqual(END);
        expect(await ask(w, l, ENTRANTS_MAX, 'net-late')).toEqual({ refused: 'full', until: END.wait });
        // One who is in already is still told to wait.
        expect(await ask(w, l, 5, 'net-5')).toEqual(END);
        expect(w.entries.size()).toEqual([1, ENTRANTS_MAX]);
        // The record does not grow with the window.
        expect(w.store.rows.get(l.lid)!.data.length).toBeLessThan(700);
        w.clock.t = T + WIN;
        expect(await ask(w, l, ENTRANTS_MAX, 'net-late')).toEqual({ wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: ENTRANTS_MAX, gifts: 2, holding: 2 } });
        expect(record(w, l).wins[0].s).toHaveLength(2);
        expect(w.entries.size()).toEqual([0, 0]);
    });

    it('one seat entered twice, or an entry that is no seat, is one ticket or none', async () => {
        const w = world();
        const l = await funded(w, 3, AT_WINDOW);
        const go = turns(w, l);
        w.clock.t = T + 1;
        expect(await ask(w, l, 1, 'n1')).toEqual(END);
        const tag = w.entries.peek(l.lid, T)[0]![1];
        // A store of entries that went wrong hands the guard the same seat again and a line of nonsense.
        const all = w.entries.all.bind(w.entries);
        w.entries.all = async (lid, t) => [...(await all(lid, t)), [seat(1), tag], ['not a seat', tag], [seat(2), 5 as unknown as string]];
        w.clock.t = T + WIN;
        expect(giftOf(await ask(w, l, 9, 'n9'))).toBe(go(0));
        expect(record(w, l).wins[0].s).toEqual([[seat(1), tag]]);
    });
});

describe('the order of a draw', () => {
    it('ranks each seat when it enters, under the chance of the window it enters, and draws in that order', async () => {
        const w = world();
        const l = await funded(w, 3, AT_WINDOW);
        const seats = [1, 2, 3, 4, 5, 6, 7, 8];
        w.clock.t = T + 1;
        for (const s of seats) expect(await ask(w, l, s, `n${s}`)).toEqual(END);
        const key = unb64(record(w, l).rel.seed, 16)!;
        for (const s of seats) expect(w.entries.rankOf(l.lid, T, seat(s)), String(s)).toBe(hex(mac(key, unb64(seat(s), 16)!)));
        // Asking again adds nothing and ranks nothing anew.
        for (const s of seats) expect(await ask(w, l, s, `n${s}`)).toEqual(END);
        expect(w.entries.adds).toBe(8);
        const order = drawn(w, l, seats);
        const all = w.entries.all.bind(w.entries);
        let given: string[] = [];
        w.entries.all = async (lid, t) => {
            const list = await all(lid, t);
            given = list.map(e => e[0]);
            return list;
        };
        w.clock.t = T + WIN;
        expect(await ask(w, l, 99, 'late')).toEqual({ wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: 8, gifts: 3, holding: 3 } });
        expect(given).toEqual(order.map(seat));
        expect(record(w, l).wins[0].s.map((e: string[]) => e[0])).toEqual(order.slice(0, 3).map(seat));
    });

    it('takes those who waited in the order the entries give them', async () => {
        const w = world();
        const l = await funded(w, 2, AT_WINDOW);
        const seats = [1, 2, 3, 4, 5];
        w.clock.t = T + 1;
        for (const s of seats) expect(await ask(w, l, s, `n${s}`)).toEqual(END);
        const order = drawn(w, l, seats);
        const all = w.entries.all.bind(w.entries);
        w.entries.all = async (lid, t) => (await all(lid, t)).reverse();
        w.clock.t = T + WIN;
        expect(await ask(w, l, 99, 'late')).toEqual({ wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: 5, gifts: 2, holding: 2 } });
        expect(record(w, l).wins[0].s.map((e: string[]) => e[0])).toEqual([...order].reverse().slice(0, 2).map(seat));
    });

    it('the entries in memory keep a seat\'s first rank, and give them by rank and then by seat', async () => {
        const e = new MemoryEntries();
        const rank = (c: string): string => c.repeat(64);
        expect(await e.add('l', 1, 'seat-c', 'n1', rank('b'), 9, 9)).toBe('in');
        expect(await e.add('l', 1, 'seat-b', 'n2', rank('b'), 9, 9)).toBe('in');
        expect(await e.add('l', 1, 'seat-a', 'n3', rank('f'), 9, 9)).toBe('in');
        expect(await e.add('l', 1, 'seat-d', 'n4', rank('0'), 9, 9)).toBe('in');
        // The same seat again, with another rank: it is in, and stays where it was.
        expect(await e.add('l', 1, 'seat-a', 'n3', rank('1'), 9, 9)).toBe('in');
        expect(e.rankOf('l', 1, 'seat-a')).toBe(rank('f'));
        expect(e.peek('l', 1).map(x => x[0])).toEqual(['seat-c', 'seat-b', 'seat-a', 'seat-d']);
        expect(await e.all('l', 1)).toEqual([
            ['seat-d', 'n4'],
            ['seat-b', 'n2'],
            ['seat-c', 'n1'],
            ['seat-a', 'n3'],
        ]);
        expect(await e.add('l', 1, 'seat-e', 'n5', rank('2'), 9, 9)).toBe('closed');
    });

    it('opens a window once: a request with an older reading of the clock is told to ask again, and the chance stays', async () => {
        const w = world();
        const l = await funded(w, 5, { ...RULE, when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: WIN });
        w.clock.t = T + 1;
        expect(await ask(w, l, 1, 'n1')).toEqual(END);
        const first = record(w, l).rel.seed;
        // The second round: the first window is drawn, and the second opens with a chance of its own.
        w.clock.t = T + 61;
        expect(await ask(w, l, 2, 'n2')).toEqual({ wait: T + 60 + WIN, draw: true });
        const rel = record(w, l).rel;
        expect(rel.t).toBe(T + 60);
        expect(rel.seed).not.toBe(first);
        const key = unb64(rel.seed, 16)!;
        // A request that read the clock in the first window comes to the record only now.
        const puts = w.store.puts;
        w.clock.t = T + 5;
        expect(await ask(w, l, 3, 'n3')).toEqual({ refused: 'busy' });
        expect(record(w, l).rel).toEqual(rel);
        expect(w.store.puts).toBe(puts);
        expect(w.entries.peek(l.lid, T + 60)).toHaveLength(1);
        w.clock.t = T + 62;
        expect(await ask(w, l, 3, 'n3')).toEqual({ wait: T + 60 + WIN, draw: true });
        for (const s of [2, 3]) expect(w.entries.rankOf(l.lid, T + 60, seat(s))).toBe(hex(mac(key, unb64(seat(s), 16)!)));
        // The second window is drawn; a request that read the clock inside it does not open it again.
        w.clock.t = T + 60 + WIN;
        expect(await ask(w, l, 9, 'n9')).toEqual({ wait: T + 120, drawn: { end: T + 60 + WIN, entries: 2, gifts: 1, holding: 2 } });
        expect(record(w, l).rel).toBeUndefined();
        const after = w.store.puts;
        w.clock.t = T + 70;
        expect(await ask(w, l, 4, 'n4')).toEqual({ refused: 'busy' });
        expect(record(w, l).rel).toBeUndefined();
        expect(w.store.puts).toBe(after);
    });
});
