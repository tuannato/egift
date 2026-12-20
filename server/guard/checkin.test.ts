// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { END_MIN_SEC, HOLD_SEC, type Rule } from '../../src/core/guard/rule';
import type { Answer } from './guard';
import { RULE, T0, ask, funded, giftOf, link, record, seat, txid, world, type TestLink, type World } from './testkit';
import { hex, mac, unb64 } from './wire';

/*
 * Names taken ahead of a draw at a set time (`rule.early`), and what comes with them: a hold of an hour, and an end
 * that comes no sooner than the draw and its hold.
 */

const T = T0 + 7 * 86400;
const DAY = 86400;

describe('a quote with an end, after a draw and its hold', () => {
    const quote = (w: World, rule: Rule, start?: number): Promise<unknown> => w.guard.handle('quote', { count: 4, rule, ...(start !== undefined ? { start } : {}) }, 'giver-net');
    const OK = { quote: { full: false } };
    const at = (rule: Partial<Rule>, end: number): Rule => ({ ...RULE, when: { kind: 'at', t: T }, ...rule, end });

    it('a draw of ten minutes and an hour\'s hold: the end comes after both, not an hour after the set time', async () => {
        const w = world();
        const long = { windowSec: 600, holdSec: 3600 } as const;
        expect(await quote(w, at(long, T + 4200), T)).toMatchObject(OK);
        expect(await quote(w, at(long, T + 4200 - 60), T)).toEqual({ refused: 'bad' });
        expect(await quote(w, at(long, T + END_MIN_SEC), T)).toEqual({ refused: 'bad' });
        expect(await quote(w, at(long, T + END_MIN_SEC + 60 * DAY), T)).toMatchObject(OK);
    });

    it('a shorter draw and hold: an hour after the set time, as ever', async () => {
        const w = world();
        for (const rule of [{ windowSec: 600, holdSec: 1800 }, { windowSec: 30 }, {}] as const) {
            expect(await quote(w, at(rule, T + END_MIN_SEC), T)).toMatchObject(OK);
            expect(await quote(w, at(rule, T + END_MIN_SEC - 60), T)).toEqual({ refused: 'bad' });
        }
    });

    it('"now" with an hour\'s hold: half an hour after the guard\'s own now, as with every hold', async () => {
        const w = world();
        expect(await quote(w, { ...RULE, holdSec: 3600, end: T0 + END_MIN_SEC / 2 })).toMatchObject(OK);
        expect(await quote(w, { ...RULE, holdSec: 3600, end: T0 + END_MIN_SEC / 2 - 60 })).toEqual({ refused: 'bad' });
    });

    it('names taken ahead are a rule the guard takes, with a set time and a draw only', async () => {
        const w = world();
        expect(await quote(w, at({ windowSec: 30, early: 7200 }, T + END_MIN_SEC), T)).toMatchObject(OK);
        expect(await w.guard.handle('quote', { count: 4, rule: { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, early: 7200 }, start: T }, 'giver-net')).toMatchObject(OK);
        expect(await w.guard.handle('quote', { count: 4, rule: { ...RULE, when: { kind: 'at', t: T }, early: 7200 }, start: T }, 'giver-net')).toEqual({ refused: 'bad' });
        expect(await w.guard.handle('quote', { count: 4, rule: { ...RULE, early: 7200 } }, 'giver-net')).toEqual({ refused: 'bad' });
    });
});

const HOLD = HOLD_SEC;
const WIN = 30;
const EARLY = 7200;
/** A set time a week after the link is made, a draw of half a minute, names taken two hours ahead, three to a network. */
const AHEAD: Rule = { ...RULE, when: { kind: 'at', t: T }, windowSec: WIN, perNet: 3, early: EARLY };
const FROM = T - EARLY;

const checkin = (w: World, l: TestLink, s: number, net: string, more: Record<string, unknown> = {}): Promise<Answer> => ask(w, l, s, net, { checkin: true, ...more });
const DRAW = { wait: T + WIN, draw: true };

/** The seats in the order the window's chance puts them, worked out here from the record's own random value. */
function ranked(w: World, l: TestLink, seats: number[]): number[] {
    const key = unb64(record(w, l).rel.seed, 16)!;
    const rank = (s: number): string => hex(mac(key, unb64(seat(s), 16)!));
    return [...seats].sort((x, y) => (rank(x) < rank(y) ? -1 : 1));
}

/** What a test watches of the world: the record's writes, the window's seats and reads. */
const watched = (w: World, l: TestLink) => ({ puts: w.store.puts, adds: w.entries.adds, seats: w.entries.peek(l.lid, T).length, rec: JSON.stringify(record(w, l)) });

describe('a name put in ahead of the set time', () => {
    it('is taken from the moment names open, not a second before; at the set time it is an ask like any other', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        w.clock.t = FROM - 1;
        const before = watched(w, l);
        expect(await checkin(w, l, 1, 'a')).toEqual({ wait: FROM });
        expect(watched(w, l)).toEqual(before);
        w.clock.t = FROM;
        expect(await checkin(w, l, 1, 'a')).toEqual(DRAW);
        expect(w.entries.peek(l.lid, T).map(e => e[0])).toEqual([seat(1)]);
        expect(record(w, l)).toMatchObject({ rel: { t: T }, rw: T });
        w.clock.t = T - 1;
        expect(await checkin(w, l, 2, 'b')).toEqual(DRAW);
        w.clock.t = T;
        expect(await checkin(w, l, 3, 'c')).toEqual(DRAW);
        w.clock.t = T + WIN - 1;
        expect(await checkin(w, l, 4, 'd')).toEqual(DRAW);
        expect(w.entries.peek(l.lid, T).map(e => e[0])).toEqual([1, 2, 3, 4].map(seat));
        // After the window a name put in is an ask after the draw: the draw is made, and this seat was not in it.
        w.clock.t = T + WIN;
        const late = await checkin(w, l, 5, 'e');
        expect(late).not.toHaveProperty('draw');
        expect(record(w, l).dr).toEqual({ e: T + WIN, n: 4, k: 2 });
    });

    it('a second press changes nothing: the same draw, the same place in it', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        w.clock.t = FROM + 60;
        expect(await checkin(w, l, 1, 'a')).toEqual(DRAW);
        const rank = w.entries.rankOf(l.lid, T, seat(1));
        const after = watched(w, l);
        w.clock.t = FROM + 120;
        expect(await checkin(w, l, 1, 'a')).toEqual(DRAW);
        expect(w.entries.rankOf(l.lid, T, seat(1))).toBe(rank);
        expect(watched(w, l)).toEqual(after);
    });

    it('a plain ask while names are taken: the set time, or the draw\'s wait for a seat whose name is in; nothing added or written', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        w.clock.t = T - 3600;
        // An ask that reads the gifts' places first, as any first ask of a link may.
        await ask(w, l, 9, 'n9');
        let was = watched(w, l);
        expect(await ask(w, l, 5, 'e')).toEqual({ wait: T });
        expect(watched(w, l)).toEqual(was);
        expect(await checkin(w, l, 6, 'f')).toEqual(DRAW);
        was = watched(w, l);
        const reads = w.entries.reads;
        expect(await ask(w, l, 6, 'f')).toEqual(DRAW);
        expect(await ask(w, l, 6, 'g')).toEqual(DRAW);
        expect(await ask(w, l, 5, 'e')).toEqual({ wait: T });
        expect(watched(w, l)).toEqual(was);
        // One read of one seat for each.
        expect(w.entries.reads - reads).toBe(3);
        // Before names are taken a plain ask reads nothing of them.
        w.clock.t = FROM - 60;
        expect(await ask(w, l, 6, 'f')).toEqual({ wait: T });
        expect(w.entries.reads - reads).toBe(3);
    });

    it('is a bad request when it is not `true`, when it speaks of a gift, or on a link that takes no names ahead', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        const plain = await funded(w, 2, { ...AHEAD, early: undefined } as unknown as Rule);
        const now = await funded(w, 2, RULE);
        w.clock.t = FROM + 60;
        for (const v of [false, 1, 'true', null, {}]) expect(await ask(w, l, 1, 'a', { checkin: v }), String(v)).toEqual({ refused: 'bad' });
        expect(await checkin(w, l, 1, 'a', { lost: 0 })).toEqual({ refused: 'bad' });
        expect(await checkin(w, l, 1, 'a', { more: 0 })).toEqual({ refused: 'bad' });
        expect(await checkin(w, plain, 1, 'a')).toEqual({ refused: 'bad' });
        expect(await checkin(w, now, 1, 'a')).toEqual({ refused: 'bad' });
        expect(w.entries.size()).toEqual([0, 0]);
        // With a wrong proof of the link it is unknown, as every ask is.
        expect(await w.guard.handle('ask', { lid: l.lid, kProof: l.giverProof, seat: seat(1), checkin: true }, 'a')).toEqual({ refused: 'unknown' });
    });

    it('a network that has its share in the draw is told so; a full draw says until when', async () => {
        const w = world();
        const l = await funded(w, 2, { ...AHEAD, perNet: 1 });
        w.clock.t = FROM + 60;
        expect(await checkin(w, l, 1, 'a')).toEqual(DRAW);
        expect(await checkin(w, l, 2, 'a')).toEqual({ refused: 'network' });
        const add = w.entries.add.bind(w.entries);
        w.entries.add = (lid, t, s, net, rank, ofNet) => add(lid, t, s, net, rank, ofNet, 2);
        expect(await checkin(w, l, 3, 'b')).toEqual(DRAW);
        expect(await checkin(w, l, 4, 'c')).toEqual({ refused: 'full', until: T + WIN });
        expect(w.entries.peek(l.lid, T).map(e => e[0])).toEqual([1, 3].map(seat));
    });

    it('those whose names were taken ahead and those who come at the set time are drawn under one chance', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        w.clock.t = FROM + 60;
        for (const s of [1, 2]) expect(await checkin(w, l, s, `n${s}`)).toEqual(DRAW);
        const seed = record(w, l).rel.seed;
        w.clock.t = T + 1;
        for (const s of [3, 4]) expect(await ask(w, l, s, `n${s}`)).toEqual(DRAW);
        expect(record(w, l).rel.seed).toBe(seed);
        const order = ranked(w, l, [1, 2, 3, 4]);
        for (const s of [1, 2, 3, 4]) expect(w.entries.rankOf(l.lid, T, seat(s))).toBe(hex(mac(unb64(seed, 16)!, unb64(seat(s), 16)!)));
        w.clock.t = T + WIN;
        const counts = { end: T + WIN, entries: 4, gifts: 2 };
        for (const s of order.slice(2)) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + WIN + HOLD, drawn: { ...counts, holding: 2 }, in: true });
        for (const s of order.slice(0, 2)) {
            const a = await ask(w, l, s, `n${s}`);
            expect(giftOf(a)).toBeGreaterThanOrEqual(0);
            expect(a).toMatchObject({ held: T + WIN + HOLD, drawn: { ...counts, holding: 2 }, in: true });
        }
    });

    it('a seat that comes back from another network is still in the draw, counted against the network it came from first', async () => {
        const w = world();
        const l = await funded(w, 2, { ...AHEAD, perNet: 1 });
        w.clock.t = FROM + 60;
        expect(await checkin(w, l, 1, 'a')).toEqual(DRAW);
        expect(await checkin(w, l, 2, 'b')).toEqual(DRAW);
        const first = w.entries.peek(l.lid, T).find(e => e[0] === seat(1))![1];
        w.clock.t = T - 60;
        expect(await ask(w, l, 1, 'b')).toEqual(DRAW);
        w.clock.t = T + 1;
        expect(await ask(w, l, 1, 'b')).toEqual(DRAW);
        expect(await ask(w, l, 1, 'c')).toEqual(DRAW);
        expect(w.entries.peek(l.lid, T)).toHaveLength(2);
        w.clock.t = T + WIN;
        expect(giftOf(await ask(w, l, 1, 'c'))).toBeGreaterThanOrEqual(0);
        expect(record(w, l).seats.find((s: [string, number]) => s[0] === seat(1))![1]).toBe(record(w, l).nets.indexOf(first));
    });

    it('after the draw only the seats that were in it are told so; a seat that was not is told the numbers alone', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        w.clock.t = FROM + 60;
        for (const s of [1, 2, 3]) expect(await checkin(w, l, s, `n${s}`)).toEqual(DRAW);
        w.clock.t = T + WIN;
        const [won, , lost] = ranked(w, l, [1, 2, 3]) as [number, number, number];
        const counts = { end: T + WIN, entries: 3, gifts: 2, holding: 2 };
        expect(await ask(w, l, 9, 'n9')).toEqual({ wait: T + WIN + HOLD, drawn: counts });
        expect(await ask(w, l, lost, `n${lost}`)).toEqual({ wait: T + WIN + HOLD, drawn: counts, in: true });
        // A seat that was handed its gift, asking again, has it again, as on every link.
        const gift = await ask(w, l, won, `n${won}`);
        expect(gift).toMatchObject({ in: true, drawn: counts });
        expect(await ask(w, l, won, `n${won}`)).not.toHaveProperty('in');
        // Once the winners' hold is over, nothing of the draw is told.
        w.clock.t = T + WIN + HOLD;
        const after = await ask(w, l, lost, `n${lost}`);
        expect(after).not.toHaveProperty('in');
        expect(after).not.toHaveProperty('drawn');
    });

    it('a read that fails: busy while names are taken, nothing written; after the draw, the numbers are left out', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        w.clock.t = FROM + 60;
        for (const s of [1, 2, 3]) expect(await checkin(w, l, s, `n${s}`)).toEqual(DRAW);
        const has = w.entries.has.bind(w.entries);
        w.entries.has = async () => {
            throw new Error('down');
        };
        const was = watched(w, l);
        expect(await ask(w, l, 1, 'n1')).toEqual({ refused: 'busy' });
        expect(await ask(w, l, 9, 'n9')).toEqual({ refused: 'busy' });
        expect(watched(w, l)).toEqual(was);
        // A name put in reads nothing, and is taken as ever.
        w.entries.has = has;
        w.clock.t = T + WIN;
        const lost = ranked(w, l, [1, 2, 3])[2]!;
        expect(await ask(w, l, lost, `n${lost}`)).toMatchObject({ in: true });
        w.entries.has = async () => {
            throw new Error('down');
        };
        expect(await ask(w, l, lost, `n${lost}`)).toEqual({ wait: T + WIN + HOLD });
        expect(await ask(w, l, 9, 'n9')).toEqual({ wait: T + WIN + HOLD });
    });

    it('a promise let lapse: its seat is told so with "none" for one hold, and its network is free', async () => {
        const w = world();
        const l = await funded(w, 2, { ...AHEAD, perNet: 1 });
        w.clock.t = FROM + 60;
        for (const s of [1, 2, 3]) expect(await checkin(w, l, s, `n${s}`)).toEqual(DRAW);
        w.clock.t = T + WIN;
        const [a, b, c] = ranked(w, l, [1, 2, 3]) as [number, number, number];
        expect(await ask(w, l, c, `n${c}`)).toMatchObject({ in: true });
        // Neither winner comes. Once their promises lapse, the gifts are first come.
        w.clock.t = T + WIN + HOLD;
        const first = giftOf(await ask(w, l, c, `n${c}`));
        expect(first).toBeGreaterThanOrEqual(0);
        expect([...record(w, l).lw].sort()).toEqual([seat(a), seat(b)].sort());
        // Its network is free: another seat of it is handed the last gift.
        const last = giftOf(await ask(w, l, 7, `n${a}`));
        expect(last).toBeGreaterThanOrEqual(0);
        // Both are taken home; a minute on, nothing is left.
        w.chain.spend(l.pkh[first]!);
        w.chain.spend(l.pkh[last]!);
        w.clock.t += 60;
        expect(await ask(w, l, a, 'x')).toEqual({ none: true, lapsed: true });
        expect(await ask(w, l, 9, 'n9')).toEqual({ none: true });
        // From the network another of whose seats took a gift since, the network's share is said first.
        expect(await ask(w, l, a, `n${a}`)).toEqual({ refused: 'network' });
        w.clock.t = T + WIN + 2 * HOLD - 1;
        expect(await ask(w, l, b, 'y')).toEqual({ none: true, lapsed: true });
        w.clock.t = T + WIN + 2 * HOLD;
        expect(await ask(w, l, b, 'y')).toEqual({ none: true });
    });

    it('a promise let lapse on a link that has ended: "over", and told so', async () => {
        const w = world();
        const hold = 1800;
        const l = await funded(w, 2, { ...AHEAD, holdSec: hold, end: T + END_MIN_SEC });
        w.clock.t = FROM + 60;
        for (const s of [1, 2]) expect(await checkin(w, l, s, `n${s}`)).toEqual(DRAW);
        // The draw is made by the first ask after its window: both are promised a gift, and neither comes.
        w.clock.t = T + WIN;
        expect(await ask(w, l, 9, 'n9')).toMatchObject({ wait: T + WIN + hold });
        w.clock.t = T + END_MIN_SEC;
        expect(await ask(w, l, 1, 'n1')).toEqual({ none: true, over: true, lapsed: true });
        expect(await ask(w, l, 9, 'n9')).toEqual({ none: true, over: true });
        w.clock.t = T + WIN + 2 * hold;
        expect(await ask(w, l, 2, 'n2')).toEqual({ none: true, over: true });
    });

    it('a password is asked for as with every ask', async () => {
        const w = world();
        const l = await funded(w, 2, { ...AHEAD, password: true });
        w.clock.t = FROM + 60;
        expect(await checkin(w, l, 1, 'a', { pwProof: undefined })).toEqual({ refused: 'bad' });
        expect(await w.guard.handle('ask', { lid: l.lid, kProof: l.kProof, seat: seat(1), checkin: true }, 'a')).toEqual({ refused: 'password' });
        expect(await checkin(w, l, 1, 'a', { pwProof: l.kProof })).toEqual({ refused: 'password' });
        expect(w.entries.size()).toEqual([0, 0]);
        expect(await checkin(w, l, 1, 'a')).toEqual(DRAW);
    });
});

describe('the window of a link that takes names ahead, after its draw', () => {
    it('is kept for the draw\'s seats, then cleared by the timed run two holds after the draw, with one write', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        w.clock.t = FROM + 60;
        for (const s of [1, 2, 3]) expect(await checkin(w, l, s, `n${s}`)).toEqual(DRAW);
        w.clock.t = T + WIN;
        const [a, , c] = ranked(w, l, [1, 2, 3]) as [number, number, number];
        expect(giftOf(await ask(w, l, a, `n${a}`))).toBeGreaterThanOrEqual(0);
        // The draw was made, and its seats are kept.
        expect(w.entries.peek(l.lid, T)).toHaveLength(3);
        const clearAt = T + WIN + 2 * HOLD;
        w.clock.t = T + WIN + HOLD;
        await ask(w, l, c, `n${c}`);
        expect(record(w, l).lw).toHaveLength(1);
        w.clock.t = clearAt - 1;
        let puts = w.store.puts;
        expect(await w.guard.tidy(l.lid)).toBe(clearAt);
        expect(w.store.puts).toBe(puts);
        expect(w.entries.peek(l.lid, T)).toHaveLength(3);
        w.clock.t = clearAt;
        const next = await w.guard.tidy(l.lid);
        expect(next).toBeGreaterThan(clearAt);
        expect(w.store.puts).toBe(puts + 1);
        expect(w.entries.peek(l.lid, T)).toHaveLength(0);
        expect(record(w, l)).toMatchObject({ cl: 1 });
        expect(record(w, l)).not.toHaveProperty('lw');
        puts = w.store.puts;
        expect(await w.guard.tidy(l.lid)).toBe(next);
        expect(w.store.puts).toBe(puts);
    });

    it('a draw nobody asked after is cleared as well, and still made, with nobody to win', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        w.clock.t = FROM + 60;
        for (const s of [1, 2]) expect(await checkin(w, l, s, `n${s}`)).toEqual(DRAW);
        w.clock.t = T + WIN + 2 * HOLD;
        expect(await w.guard.tidy(l.lid)).toBeGreaterThan(w.clock.t);
        expect(w.entries.peek(l.lid, T)).toHaveLength(0);
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBeGreaterThanOrEqual(0);
        expect(record(w, l)).not.toHaveProperty('rel');
    });

    it('the seats of promises let lapse are not kept again once the timed run has cleared them', async () => {
        const w = world();
        const l = await funded(w, 2, { ...AHEAD, perNet: 1 });
        w.clock.t = FROM + 60;
        for (const s of [1, 2, 3]) expect(await checkin(w, l, s, `n${s}`)).toEqual(DRAW);
        w.clock.t = T + WIN;
        const [a, b, c] = ranked(w, l, [1, 2, 3]) as [number, number, number];
        // The seat not drawn asks: the draw is made. Neither winner comes, and nobody asks again before the clear.
        expect(await ask(w, l, c, `n${c}`)).toMatchObject({ in: true });
        expect(record(w, l).wins[0].s).toHaveLength(2);
        const clearAt = T + WIN + 2 * HOLD;
        w.clock.t = clearAt;
        await w.guard.tidy(l.lid);
        expect(record(w, l)).toMatchObject({ cl: 1 });
        expect(w.entries.peek(l.lid, T)).toHaveLength(0);
        // A day on, an ask lets the two promises go: their seats are not kept for it.
        w.clock.t = clearAt + DAY;
        expect(giftOf(await ask(w, l, 9, 'n9'))).toBeGreaterThanOrEqual(0);
        expect(record(w, l)).not.toHaveProperty('wins');
        expect(record(w, l)).not.toHaveProperty('lw');
        expect(JSON.stringify(record(w, l))).not.toContain(seat(a));
        expect(JSON.stringify(record(w, l))).not.toContain(seat(b));
        expect(await ask(w, l, a, 'x')).not.toHaveProperty('lapsed');
    });

    it('any other link\'s window is cleared once its draw is made, as ever', async () => {
        const w = world();
        const l = await funded(w, 2, { ...AHEAD, early: undefined } as unknown as Rule);
        w.clock.t = T + 1;
        for (const s of [1, 2, 3]) expect(await ask(w, l, s, `n${s}`)).toEqual(DRAW);
        w.clock.t = T + WIN;
        await ask(w, l, 1, 'n1');
        expect(w.entries.peek(l.lid, T)).toHaveLength(0);
        expect(record(w, l)).not.toHaveProperty('cl');
    });

    it('any other link keeps no lapsed seats, is never marked cleared, and asks nothing of a seat\'s place in the window', async () => {
        const w = world();
        const l = await funded(w, 2, { ...AHEAD, perNet: 1, early: undefined } as unknown as Rule);
        w.clock.t = T + 1;
        for (const s of [1, 2, 3]) expect(await ask(w, l, s, `n${s}`)).toEqual(DRAW);
        // The seat not drawn asks: the draw is made. Neither winner comes until both promises have lapsed; the seat
        // not drawn and another come back at each moment after it, and the timed run looks at the link each time.
        w.clock.t = T + WIN;
        const [a, b, c] = ranked(w, l, [1, 2, 3]) as [number, number, number];
        await ask(w, l, c, `n${c}`);
        expect(record(w, l).wins[0].s).toHaveLength(2);
        for (const at of [T + WIN + HOLD, T + WIN + 2 * HOLD, T + WIN + 2 * HOLD + DAY]) {
            w.clock.t = at;
            await ask(w, l, c, `n${c}`);
            await ask(w, l, 9, 'n9');
            await w.guard.tidy(l.lid);
            expect(record(w, l), String(at)).not.toHaveProperty('lw');
            expect(record(w, l), String(at)).not.toHaveProperty('cl');
        }
        for (const s of [a, b]) expect(await ask(w, l, s, `n${s}`)).not.toHaveProperty('lapsed');
        expect(w.entries.reads).toBe(0);
    });

    it('a link that is dropped takes its window\'s seats with it', async () => {
        const w = world();
        const l = await funded(w, 2, AHEAD);
        w.clock.t = FROM + 60;
        for (const s of [1, 2]) expect(await checkin(w, l, s, `n${s}`)).toEqual(DRAW);
        w.clock.t = T + WIN;
        await ask(w, l, 1, 'n1');
        expect(w.entries.peek(l.lid, T)).toHaveLength(2);
        expect(await w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'giver-net')).toEqual({ ok: true });
        expect(w.entries.peek(l.lid, T)).toHaveLength(0);
    });
});

describe('a paid link that takes names ahead', () => {
    const GIFT = 100_000;
    async function paid(w: World, rule: Rule): Promise<TestLink> {
        const l = await link(2, rule);
        w.chain.payWhole(txid(1), [{ pkh: null, sats: 0 }, ...l.pkh.map(p => ({ pkh: p, sats: GIFT }))]);
        expect(await w.guard.handle('new', { ...l.body, txids: [txid(1)] }, 'giver-net')).toEqual({ ok: true });
        return l;
    }

    it('is first looked at by the timed run an hour on, or when its draw\'s seats are cleared if that is sooner', async () => {
        for (const [rule, first] of [
            [AHEAD, T0 + 3600],
            [{ ...AHEAD, when: { kind: 'at', t: T0 + 600 }, windowSec: 10, holdSec: 60, early: 1800 }, T0 + 600 + 10 + 120],
            [{ ...RULE, when: { kind: 'at', t: T0 + 600 }, windowSec: 10, holdSec: 60 }, T0 + 3600],
        ] as const) {
            const w = world({ paidFirst: true });
            const put = w.store.put.bind(w.store);
            let more: { tidy?: number } | undefined;
            w.store.put = (lid, data, expect, big, m) => ((more ??= m), put(lid, data, expect, big, m));
            await paid(w, rule as Rule);
            expect(more?.tidy, JSON.stringify(rule)).toBe(first);
        }
    });

    it('a name put in reads nothing of the chain; a plain ask does, and so does a name put in at the set time', async () => {
        const w = world({ paidFirst: true });
        const l = await paid(w, AHEAD);
        w.clock.t = FROM + 60;
        let reads = w.chain.txReads;
        expect(await checkin(w, l, 1, 'a')).toEqual(DRAW);
        expect(w.chain.txReads).toBe(reads);
        expect(await ask(w, l, 1, 'a')).toEqual(DRAW);
        expect(w.chain.txReads).toBeGreaterThan(reads);
        w.clock.t = T;
        reads = w.chain.txReads;
        expect(await checkin(w, l, 2, 'b')).toEqual(DRAW);
        expect(w.chain.txReads).toBeGreaterThan(reads);
    });

    it('the look says how long ahead names are taken; a link without them says nothing of it', async () => {
        const w = world({ paidFirst: true });
        const l = await paid(w, AHEAD);
        const look = (await w.guard.handle('look', { lid: l.lid }, 'n')) as unknown as { look: Record<string, unknown> };
        expect(look.look).toMatchObject({ early: EARLY, next: T });
        const v = world({ paidFirst: true });
        const k = await paid(v, { ...AHEAD, early: undefined } as unknown as Rule);
        expect((await v.guard.handle('look', { lid: k.lid }, 'n')) as object).not.toHaveProperty('look.early');
    });
});
