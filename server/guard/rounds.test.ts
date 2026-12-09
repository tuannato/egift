// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Rule } from '../../src/core/guard/rule';
import { FRESH_SEC } from './guard';
import { RULE, T0, ask, funded, giftOf, record, seat, turns, txid, world, type TestLink, type World } from './testkit';
import { b64, hex, mac, unb64 } from './wire';

/* The two choices about rounds: a share counted for each round (`each`), and what is left after them (`after`). */

const T = T0 + 600;
const EVERY = 1200;
/** Two gifts each round, two per network. */
const DRIP: Rule = { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: EVERY } };
const EACH: Rule = { ...DRIP, each: 'round' };
const FREE: Rule = { ...DRIP, after: 'free' };
const BOTH: Rule = { ...DRIP, each: 'round', after: 'free' };
const NONE = { none: true };
/** The beginning of round j, from nought. */
const R = (j: number): number => T + j * EVERY;

/** Take a seat's gift home, and let the guard's reading of it grow old. */
function takeHome(w: World, l: TestLink, i: number): void {
    w.chain.spend(l.pkh[i]!);
    w.clock.t += FRESH_SEC;
}
/** Ask for a gift, and take it home. Its number. */
async function had(w: World, l: TestLink, s: number, net: string): Promise<number> {
    const i = giftOf(await ask(w, l, s, net));
    expect(i).toBeGreaterThanOrEqual(0);
    takeHome(w, l, i);
    return i;
}
/** The seats in the order a draw's chance puts them. */
function drawn(w: World, l: TestLink, seats: number[]): number[] {
    const key = unb64(record(w, l).rel.seed, 16)!;
    const rank = (s: number): string => hex(mac(key, unb64(seat(s), 16)!));
    return [...seats].sort((x, y) => (rank(x) < rank(y) ? -1 : 1));
}

describe('a share for each round', () => {
    it('one gift for a seat in a round, and another in the next, once the one it had is gone', async () => {
        const w = world();
        const l = await funded(w, 6, EACH);
        const go = turns(w, l);
        w.clock.t = R(0);
        const first = await had(w, l, 1, 'a');
        expect(first).toBe(go(0));
        // In the same round: the gift it had, gone, and the moment of the next round.
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: first }, gone: true, more: R(1) });
        expect(await ask(w, l, 1, 'a', { more: first })).toEqual({ wait: R(1) });
        w.clock.t = R(1) - 1;
        expect(await ask(w, l, 1, 'a', { more: first })).toEqual({ wait: R(1) });
        w.clock.t = R(1);
        // Opened again in the next round: told that it may ask now; and asking, it is handed one nobody had.
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: first }, gone: true, more: R(1) });
        const second = giftOf(await ask(w, l, 1, 'a', { more: first }));
        expect(second).toBe(go(1));
        expect(record(w, l).seats).toEqual([[seat(1), 0, second, 2, 0, 1]]);
        // From then on that is its gift, and the old one is none of its own.
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(second);
        expect(await ask(w, l, 1, 'a', { more: first })).toEqual({ lost: 'unheld' });
        expect(await ask(w, l, 1, 'a', { more: second })).toMatchObject({ gift: { i: second } });
    });

    it('a network has its number in each round, and is told when it may have more', async () => {
        const w = world();
        const l = await funded(w, 9, { ...EACH, when: { kind: 'drip', t: T, k: 3, everySec: EVERY } });
        w.clock.t = R(0);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 2, 'a'))).toBeGreaterThanOrEqual(0);
        expect(await ask(w, l, 3, 'a')).toEqual({ refused: 'network', until: R(1) });
        w.clock.t = R(1);
        expect(giftOf(await ask(w, l, 3, 'a'))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 4, 'a'))).toBeGreaterThanOrEqual(0);
        expect(await ask(w, l, 5, 'a')).toEqual({ refused: 'network', until: R(2) });
        // Those who had one in an earlier round and come again are of the same number.
        w.clock.t = R(2);
        expect(giftOf(await ask(w, l, 5, 'a'))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 6, 'a'))).toBeGreaterThanOrEqual(0);
        const one = record(w, l).seats[0]![2] as number;
        takeHome(w, l, one);
        expect(await ask(w, l, 1, 'a', { more: one })).toEqual({ refused: 'network' });
    });

    it('the last round goes on: its share is not counted anew, and no later moment is named', async () => {
        const w = world();
        const l = await funded(w, 4, EACH);
        w.clock.t = R(1);
        const i = await had(w, l, 1, 'a');
        for (const t of [R(1) + 60, R(2), R(5), R(50)]) {
            w.clock.t = t;
            const a = await ask(w, l, 1, 'a');
            expect(a).toMatchObject({ gift: { i }, gone: true });
            expect('more' in a).toBe(false);
            expect(await ask(w, l, 1, 'a', { more: i })).toEqual(NONE);
        }
        expect(giftOf(await ask(w, l, 2, 'a'))).toBeGreaterThanOrEqual(0);
        expect(await ask(w, l, 3, 'a')).toEqual({ refused: 'network' });
    });

    it('gifts a round did not give go over to the next, for those who had one too', async () => {
        const w = world();
        const l = await funded(w, 6, EACH);
        w.clock.t = R(0);
        const i = await had(w, l, 1, 'a');
        // One of round 0 was left, and two of round 1 come: three, at one for each seat.
        w.clock.t = R(1);
        expect(giftOf(await ask(w, l, 1, 'a', { more: i }))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 2, 'b'))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 3, 'c'))).toBeGreaterThanOrEqual(0);
        expect(await ask(w, l, 4, 'd')).toEqual({ wait: R(2) });
    });

    it('a seat that is handed another gift keeps its row', async () => {
        const w = world();
        const l = await funded(w, 6, EACH);
        w.clock.t = R(0);
        const i = await had(w, l, 1, 'a');
        w.clock.t = R(1);
        expect(giftOf(await ask(w, l, 1, 'b', { more: i }))).toBeGreaterThanOrEqual(0);
        expect(record(w, l).seats[0]!.slice(1, 2)).toEqual([0]);
        expect(record(w, l).nets).toHaveLength(1);
    });
});

describe('free once the rounds are over', () => {
    it('begins exactly one gap after the last round began, and then the number of a network is not asked', async () => {
        const w = world();
        const l = await funded(w, 8, { ...FREE, perNet: 1, when: { kind: 'drip', t: T, k: 4, everySec: EVERY } });
        w.clock.t = R(1);
        let i = await had(w, l, 1, 'a');
        w.clock.t = R(2) - 1;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true, more: R(2) });
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual({ wait: R(2) });
        expect(await ask(w, l, 2, 'a')).toEqual({ refused: 'network', until: R(2) });
        w.clock.t = R(2);
        expect(giftOf(await ask(w, l, 2, 'a'))).toBeGreaterThanOrEqual(0);
        // Gift after gift, each once the one before it is gone.
        const seen = new Set([i]);
        for (let n = 0; n < 6; n++) {
            const next = giftOf(await ask(w, l, 1, 'a', { more: i }));
            expect(seen.has(next) || next < 0).toBe(false);
            expect(giftOf(await ask(w, l, 1, 'a', { more: next }))).toBe(next);
            seen.add((i = next));
            takeHome(w, l, i);
        }
        // Nothing is left that nobody was handed.
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual(NONE);
        expect('more' in (await ask(w, l, 1, 'a'))).toBe(false);
    });

    it('is not on a link that only counts each round', async () => {
        const w = world();
        const l = await funded(w, 4, EACH);
        w.clock.t = R(10);
        const i = await had(w, l, 1, 'a');
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual(NONE);
    });

    it('both choices: the next round while there is one, then the free time', async () => {
        const w = world();
        const l = await funded(w, 4, BOTH);
        w.clock.t = R(0);
        let i = await had(w, l, 1, 'a');
        expect(await ask(w, l, 1, 'a')).toMatchObject({ more: R(1) });
        w.clock.t = R(1);
        i = giftOf(await ask(w, l, 1, 'a', { more: i }));
        takeHome(w, l, i);
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i }, more: R(2) });
        w.clock.t = R(2);
        expect(giftOf(await ask(w, l, 1, 'a', { more: i }))).toBeGreaterThanOrEqual(0);
    });

    it('a window opens with every round and with none after the last', async () => {
        const w = world();
        const l = await funded(w, 4, { ...BOTH, windowSec: 30 });
        w.clock.t = R(2);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
    });

    it('gifts paid for only then are handed out, to whoever had one too', async () => {
        const w = world();
        const l = await funded(w, 4, BOTH);
        for (const p of l.pkh) w.chain.spend(p);
        w.clock.t = R(0);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(-1);
        w.clock.t = R(3);
        w.chain.fund(l.pkh);
        const i = await had(w, l, 1, 'a');
        expect(giftOf(await ask(w, l, 1, 'a', { more: i }))).toBeGreaterThanOrEqual(0);
    });
});

describe('asking for more', () => {
    it('while the gift is still there: the same gift, nothing written', async () => {
        const w = world();
        const l = await funded(w, 6, BOTH);
        w.clock.t = R(0);
        const i = giftOf(await ask(w, l, 1, 'a'));
        w.clock.t = R(1);
        const before = JSON.stringify(record(w, l).seats);
        const a = await ask(w, l, 1, 'a', { more: i });
        expect(giftOf(a)).toBe(i);
        expect('gone' in a || 'more' in a).toBe(false);
        expect(JSON.stringify(record(w, l).seats)).toBe(before);
    });

    it('when the chain cannot be read: busy, and the seat keeps its gift', async () => {
        const w = world();
        const l = await funded(w, 6, BOTH);
        w.clock.t = R(0);
        const i = giftOf(await ask(w, l, 1, 'a'));
        w.chain.spend(l.pkh[i]!);
        w.clock.t = R(1);
        w.chain.down = true;
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual({ refused: 'busy' });
        expect(record(w, l).seats[0]![2]).toBe(i);
        w.chain.down = false;
        expect(giftOf(await ask(w, l, 1, 'a', { more: i }))).toBeGreaterThanOrEqual(0);
    });

    it('when only its own gift cannot be read: busy all the same', async () => {
        const w = world();
        const l = await funded(w, 6, BOTH);
        w.clock.t = R(0);
        const i = giftOf(await ask(w, l, 1, 'a'));
        w.clock.t = R(1);
        const at = w.chain.at.bind(w.chain);
        w.chain.at = async pkh => (b64(pkh) === l.pkh[i] ? 'unknown' : at(pkh));
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual({ refused: 'busy' });
        expect(record(w, l).seats[0]![2]).toBe(i);
    });

    it('the place is read in that very call, whatever was read of it a moment before', async () => {
        const w = world();
        const l = await funded(w, 6, BOTH);
        w.chain.pay(txid(1), l.pkh);
        expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver-net')).toEqual({ ok: true });
        w.clock.t = R(0);
        const i = giftOf(await ask(w, l, 1, 'a'));
        // The place is paid again, between a reading and the ask for more: what is there stays this seat's.
        w.clock.t = R(1);
        w.chain.spend(l.pkh[i]!);
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        w.chain.fund([l.pkh[i]!]);
        expect(giftOf(await ask(w, l, 1, 'a', { more: i }))).toBe(i);
        expect(record(w, l).seats[0]![2]).toBe(i);
    });

    it('with a number that is not its gift, or of a seat that holds none: unheld; with no number, or with "lost": bad', async () => {
        const w = world();
        const l = await funded(w, 6, BOTH);
        w.clock.t = R(0);
        const i = await had(w, l, 1, 'a');
        w.clock.t = R(1);
        const reads = w.chain.reads;
        expect(await ask(w, l, 1, 'a', { more: (i + 1) % 6 })).toEqual({ lost: 'unheld' });
        expect(await ask(w, l, 2, 'b', { more: i })).toEqual({ lost: 'unheld' });
        expect(w.chain.reads).toBe(reads);
        for (const more of [true, -1, 0.5, 1000, '0', null]) expect(await ask(w, l, 1, 'a', { more })).toEqual({ refused: 'bad' });
        expect(await ask(w, l, 1, 'a', { more: i, lost: i })).toEqual({ refused: 'bad' });
    });

    it('on a link with neither choice: bad, and no answer or look of it has a word of them', async () => {
        for (const rule of [DRIP, RULE]) {
            const w = world();
            const l = await funded(w, 6, rule);
            w.clock.t = R(0);
            const i = await had(w, l, 1, 'a');
            w.clock.t = R(1);
            expect(await ask(w, l, 1, 'a', { more: i })).toEqual({ refused: 'bad' });
            const again = await ask(w, l, 1, 'a');
            expect(again).toMatchObject({ gone: true });
            expect('more' in again).toBe(false);
            expect(record(w, l).seats[0]).toHaveLength(4);
            const look = await w.guard.handle('look', { lid: l.lid }, 'a');
            expect('look' in look && ('each' in look.look || 'after' in look.look)).toBe(false);
        }
    });

    it('a look of a link with a choice names it, and counts what is free less what a draw promised', async () => {
        const w = world();
        const l = await funded(w, 6, { ...BOTH, windowSec: 30 });
        w.clock.t = R(0);
        for (const s of [1, 2, 3]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: R(0) + 30, draw: true });
        w.clock.t = R(0) + 30;
        const loser = drawn(w, l, [1, 2, 3])[2]!;
        expect(await ask(w, l, loser, `n${loser}`)).toMatchObject({ wait: expect.any(Number) });
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toMatchObject({ look: { each: 'round', after: 'free', free: 4 } });
        const one = await funded(w, 6, FREE);
        const look = await w.guard.handle('look', { lid: one.lid }, 'x');
        expect(look).toMatchObject({ look: { after: 'free', free: 6 } });
        expect('look' in look && 'each' in look.look).toBe(false);
    });
});

describe('one who has had a gift is never a second holder', () => {
    it('what others hold past its time is for a newcomer, not for them', async () => {
        // The last gift: handed to somebody, or held by nobody and found gone only in the ask itself.
        for (const [free, others] of [[false, [2, 3, 4]], [true, [2, 3, 4]], [false, [2, 3]], [true, [2, 3]]] as const) {
            const w = world();
            const l = await funded(w, 4, BOTH);
            w.clock.t = R(0);
            const i = await had(w, l, 1, 'a');
            w.clock.t = R(1);
            for (const s of others) expect(giftOf(await ask(w, l, s, `n${s}`))).toBeGreaterThanOrEqual(0);
            // Every other gift is held, and the time they were kept for is over.
            w.clock.t = free ? R(3) : R(2) - 1;
            if (others.length === 2) w.chain.spend(turns(w, l).pkh[3]!);
            const before = JSON.stringify(record(w, l).st);
            expect(await ask(w, l, 1, 'a', { more: i })).toEqual(NONE);
            // A gift nobody was handed may still be paid for: only with none of those is there no word of another.
            expect('more' in (await ask(w, l, 1, 'a'))).toBe(others.length === 2);
            expect(JSON.stringify(record(w, l).st.map((x: { h?: number[] }) => x.h))).toBe(JSON.stringify(JSON.parse(before).map((x: { h?: number[] }) => x.h)));
            expect(giftOf(await ask(w, l, 9, 'new'))).toBeGreaterThanOrEqual(0);
        }
    });

    it('nor by a draw\'s promise: one that cannot be kept otherwise is over', async () => {
        const w = world();
        const l = await funded(w, 3, { ...EACH, when: { kind: 'drip', t: T, k: 1, everySec: EVERY }, windowSec: 30 });
        // Round 0: seat 1 alone in the draw, wins, takes it home.
        w.clock.t = R(0);
        await ask(w, l, 1, 'a');
        w.clock.t = R(0) + 30;
        const i = await had(w, l, 1, 'a');
        // Round 1: handed to somebody else, who leaves it where it is.
        w.clock.t = R(1) + 30;
        const held = giftOf(await ask(w, l, 3, 'c'));
        // Round 2: again alone in the draw, by asking for more, and the winner.
        w.clock.t = R(2);
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual({ wait: R(2) + 30, draw: true });
        w.clock.t = R(2) + 30;
        // The draw is made by somebody else's ask.
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(-1);
        expect(record(w, l).wins).toHaveLength(1);
        // The gift it won is gone before it comes (its place was emptied with the rescue line).
        const other = 3 - i - held;
        w.chain.spend(l.pkh[other]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual(NONE);
        expect(record(w, l).wins).toBeUndefined();
        expect(record(w, l).seats[0]![2]).toBe(i);
    });
});

describe('a draw in each round', () => {
    const DRAW: Rule = { ...EACH, perNet: 1, windowSec: 30, when: { kind: 'drip', t: T, k: 1, everySec: EVERY } };

    it('a seat whose gift is gone is in the draw of the next round as anybody, and is handed what it won', async () => {
        const w = world();
        const l = await funded(w, 3, DRAW);
        w.clock.t = R(0);
        await ask(w, l, 1, 'a');
        w.clock.t = R(0) + 30;
        const i = await had(w, l, 1, 'a');
        w.clock.t = R(1) + 5;
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual({ wait: R(1) + 30, draw: true });
        w.clock.t = R(1) + 30;
        // It won: an ordinary ask hands it over, as the page loaded again makes one.
        const second = giftOf(await ask(w, l, 1, 'a'));
        expect(second).toBeGreaterThanOrEqual(0);
        expect(second).not.toBe(i);
        expect(record(w, l).seats[0]).toEqual([seat(1), 0, second, 2, 0, 1]);
    });

    it('a seat with its gift still there is in no draw', async () => {
        const w = world();
        const l = await funded(w, 3, DRAW);
        w.clock.t = R(0);
        await ask(w, l, 1, 'a');
        w.clock.t = R(0) + 30;
        const i = giftOf(await ask(w, l, 1, 'a'));
        w.clock.t = R(1) + 5;
        expect(giftOf(await ask(w, l, 1, 'a', { more: i }))).toBe(i);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(i);
        expect(w.entries.peek(l.lid, R(1)) ?? []).toHaveLength(0);
    });

    it('won and not called for: it counts for its network in its own round and the next, and no longer', async () => {
        const w = world();
        const l = await funded(w, 6, DRAW);
        w.clock.t = R(0);
        await ask(w, l, 1, 'a');
        w.clock.t = R(0) + 30;
        // The draw is made, its winner does not come.
        await ask(w, l, 9, 'z');
        w.clock.t = R(0) + 60;
        expect(await ask(w, l, 2, 'a')).toEqual({ refused: 'network', until: R(1) });
        w.clock.t = R(1) + 60;
        expect(await ask(w, l, 2, 'a')).toEqual({ refused: 'network', until: R(2) });
        w.clock.t = R(2) + 60;
        expect(giftOf(await ask(w, l, 2, 'a'))).toBeGreaterThanOrEqual(0);
    });

    it('and so also where a winner has longer to come than two rounds', async () => {
        const w = world();
        const l = await funded(w, 6, { ...DRAW, when: { kind: 'drip', t: T, k: 1, everySec: 120 } });
        w.clock.t = T;
        await ask(w, l, 1, 'a');
        w.clock.t = T + 30;
        await ask(w, l, 9, 'z');
        w.clock.t = T + 120 + 60;
        expect(await ask(w, l, 2, 'a')).toEqual({ refused: 'network', until: T + 240 });
        w.clock.t = T + 240 + 60;
        expect(giftOf(await ask(w, l, 2, 'a'))).toBeGreaterThanOrEqual(0);
        // What was promised is still kept for the winner.
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
    });

    it('won and called for late, in the next round: the gift is of the round of its draw', async () => {
        const w = world();
        // A round shorter than the time a winner has to come.
        const l = await funded(w, 6, { ...DRAW, perNet: 2, when: { kind: 'drip', t: T, k: 1, everySec: 120 } });
        w.clock.t = T;
        await ask(w, l, 1, 'a');
        w.clock.t = T + 30;
        await ask(w, l, 9, 'z');
        w.clock.t = T + 120 + 60;
        const i = giftOf(await ask(w, l, 1, 'a'));
        expect(i).toBeGreaterThanOrEqual(0);
        expect(record(w, l).seats[0]).toEqual([seat(1), 0, i, 1, 0, 0]);
        // So this round may still bring it one.
        takeHome(w, l, i);
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true, more: w.clock.t });
    });

    it('a promise called for after the rounds are over is kept', async () => {
        const w = world();
        const l = await funded(w, 2, { ...DRAW, after: 'free', when: { kind: 'drip', t: T, k: 1, everySec: 120 } });
        w.clock.t = T + 120;
        await ask(w, l, 1, 'a');
        w.clock.t = T + 150;
        await ask(w, l, 9, 'z');
        w.clock.t = T + 240 + 5;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
    });
});
