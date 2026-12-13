// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC, type Rule } from '../../src/core/guard/rule';
import { FRESH_SEC } from './guard';
import { RULE, T0, ask, funded, giftOf, record, seat, turns, world, type TestLink, type World } from './testkit';

/*
 * A browser that may have one gift after another (`seat`, 'any'), and a link that stops after its rounds (`after`,
 * 'stop').
 */

const T = T0 + 600;
const EVERY = 1200;
const NOW_ANY: Rule = { ...RULE, perNet: 3, seat: 'any' };
const NETWORK = { refused: 'network' };
const OVER = { none: true, over: true };

/** Take a gift home, and let the guard's reading of it grow old. */
function takeHome(w: World, l: TestLink, i: number): void {
    w.chain.spend(l.pkh[i]!);
    w.clock.t += FRESH_SEC;
}

describe('no limit per browser', () => {
    it('one gift at a time: the same gift while it is there, the next once it is gone, up to the number per network', async () => {
        const w = world();
        const l = await funded(w, 6, NOW_ANY);
        const go = turns(w, l);
        const first = giftOf(await ask(w, l, 1, 'a'));
        expect(first).toBe(go(0));
        // Still there: the same gift, whatever is asked.
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(first);
        expect(giftOf(await ask(w, l, 1, 'a', { more: first }))).toBe(first);
        takeHome(w, l, first);
        // Gone: told that it may have another now, and handed one nobody had.
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: first }, gone: true, more: w.clock.t });
        const second = giftOf(await ask(w, l, 1, 'a', { more: first }));
        expect(second).toBe(go(1));
        takeHome(w, l, second);
        const third = giftOf(await ask(w, l, 1, 'a', { more: second }));
        expect(third).toBe(go(2));
        expect(record(w, l).seats).toEqual([[seat(1), 0, third, 3]]);
        takeHome(w, l, third);
        // The network has had its three: no moment to come, and the ask for more is told why.
        const a = await ask(w, l, 1, 'a');
        expect(a).toMatchObject({ gift: { i: third }, gone: true });
        expect('more' in a).toBe(false);
        expect(await ask(w, l, 1, 'a', { more: third })).toEqual(NETWORK);
        // Another network is not held back by it.
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(3));
    });

    it('other browsers on the same network share its number', async () => {
        const w = world();
        const l = await funded(w, 6, { ...RULE, perNet: 4, seat: 'any' });
        const one = giftOf(await ask(w, l, 1, 'a'));
        takeHome(w, l, one);
        const two = giftOf(await ask(w, l, 1, 'a', { more: one }));
        takeHome(w, l, two);
        expect(giftOf(await ask(w, l, 1, 'a', { more: two }))).toBeGreaterThanOrEqual(0);
        // Three for the first browser: the second has one, and then the network is full for both.
        const other = giftOf(await ask(w, l, 2, 'a'));
        expect(other).toBeGreaterThanOrEqual(0);
        takeHome(w, l, other);
        expect(await ask(w, l, 2, 'a', { more: other })).toEqual(NETWORK);
        expect(await ask(w, l, 3, 'a')).toEqual(NETWORK);
    });

    it('a browser that has had a gift is only handed one nobody had, never one whose hold is over', async () => {
        const w = world();
        const l = await funded(w, 2, NOW_ANY);
        const go = turns(w, l);
        const first = giftOf(await ask(w, l, 1, 'a'));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        takeHome(w, l, first);
        // Every gift was handed out; the other one's hold is long over and it is still there.
        w.clock.t += 3600;
        expect(await ask(w, l, 1, 'a', { more: first })).toEqual({ none: true });
        // A newcomer may be its second holder.
        expect(giftOf(await ask(w, l, 3, 'c'))).toBe(go(1));
    });

    it('is refused as a question on a link that holds a browser to one gift and makes no choice about rounds', async () => {
        const w = world();
        const l = await funded(w, 3, { ...RULE, perNet: 3 });
        const first = giftOf(await ask(w, l, 1, 'a'));
        takeHome(w, l, first);
        expect(await ask(w, l, 1, 'a', { more: first })).toEqual({ refused: 'bad' });
    });

    it('each round: a browser may have several in a round, and they count against its network in that round', async () => {
        const w = world();
        const l = await funded(w, 9, { ...RULE, perNet: 3, seat: 'any', each: 'round', when: { kind: 'drip', t: T, k: 4, everySec: EVERY } });
        w.clock.t = T;
        let i = giftOf(await ask(w, l, 1, 'a'));
        for (let n = 0; n < 2; n++) {
            takeHome(w, l, i);
            i = giftOf(await ask(w, l, 1, 'a', { more: i }));
            expect(i).toBeGreaterThanOrEqual(0);
        }
        // Three in this round for one browser: the round's count is kept with its row.
        expect(record(w, l).seats[0]).toEqual([seat(1), 0, i, 3, 0, 0, 3]);
        // So the network is full for this round: another browser on it is told so, with the next round.
        expect(await ask(w, l, 2, 'a')).toEqual({ refused: 'network', until: T + EVERY });
        takeHome(w, l, i);
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual({ wait: T + EVERY });
        // The next round counts anew.
        w.clock.t = T + EVERY;
        const next = giftOf(await ask(w, l, 1, 'a', { more: i }));
        expect(next).toBeGreaterThanOrEqual(0);
        expect(record(w, l).seats[0]).toEqual([seat(1), 0, next, 4, 0, 1, 1]);
        expect(giftOf(await ask(w, l, 2, 'a'))).toBeGreaterThanOrEqual(0);
    });

    it('each round: a row without the round\'s count counts as one, as rows always did', async () => {
        for (const rule of [{ ...RULE, perNet: 2 }, { ...RULE, perNet: 2, seat: 'any' as const }]) {
            const w = world();
            const l = await funded(w, 9, { ...rule, each: 'round', when: { kind: 'drip', t: T, k: 4, everySec: EVERY } });
            w.clock.t = T;
            expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
            // A link that holds a browser to one gift never writes the count; one written without it reads the same.
            const row = w.store.rows.get(l.lid)!;
            const rec = JSON.parse(row.data);
            expect(rec.seats[0]).toHaveLength(rule.seat === undefined ? 6 : 7);
            rec.seats[0] = rec.seats[0].slice(0, 6);
            w.store.rows.set(l.lid, { ...row, data: JSON.stringify(rec) });
            expect(giftOf(await ask(w, l, 2, 'a'))).toBeGreaterThanOrEqual(0);
            expect(await ask(w, l, 3, 'a')).toEqual({ refused: 'network', until: T + EVERY });
        }
    });

    it('with what is left free for all after the rounds: from then on the network\'s number does not hold either', async () => {
        const w = world();
        const l = await funded(w, 6, { ...RULE, perNet: 2, seat: 'any', after: 'free', when: { kind: 'drip', t: T, k: 3, everySec: EVERY } });
        w.clock.t = T;
        let i = giftOf(await ask(w, l, 1, 'a'));
        takeHome(w, l, i);
        i = giftOf(await ask(w, l, 1, 'a', { more: i }));
        expect(i).toBeGreaterThanOrEqual(0);
        takeHome(w, l, i);
        expect(await ask(w, l, 1, 'a', { more: i })).toEqual({ wait: T + 2 * EVERY });
        w.clock.t = T + 2 * EVERY;
        const third = giftOf(await ask(w, l, 1, 'a', { more: i }));
        expect(third).toBeGreaterThanOrEqual(0);
        takeHome(w, l, third);
        expect(giftOf(await ask(w, l, 1, 'a', { more: third }))).toBeGreaterThanOrEqual(0);
    });

    it('with a draw each round: a browser that comes again is in the draw once, and wins one gift at most', async () => {
        const w = world();
        const l = await funded(w, 8, { ...RULE, perNet: 3, seat: 'any', each: 'round', windowSec: 30, when: { kind: 'drip', t: T, k: 2, everySec: EVERY } });
        w.clock.t = T;
        expect(await ask(w, l, 1, 'a')).toEqual({ wait: T + 30, draw: true });
        expect(await ask(w, l, 9, 'z')).toEqual({ wait: T + 30, draw: true });
        w.clock.t = T + 31;
        const first = giftOf(await ask(w, l, 1, 'a'));
        expect(first).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 9, 'z'))).toBeGreaterThanOrEqual(0);
        takeHome(w, l, first);
        // The next round's draw: the same browser asks for more, twice, and two others come.
        w.clock.t = T + EVERY;
        expect(await ask(w, l, 1, 'a', { more: first })).toEqual({ wait: T + EVERY + 30, draw: true });
        expect(await ask(w, l, 1, 'a', { more: first })).toEqual({ wait: T + EVERY + 30, draw: true });
        expect(await ask(w, l, 2, 'b')).toEqual({ wait: T + EVERY + 30, draw: true });
        expect(await ask(w, l, 3, 'c')).toEqual({ wait: T + EVERY + 30, draw: true });
        w.clock.t = T + EVERY + 31;
        const got = [giftOf(await ask(w, l, 1, 'a', { more: first })), giftOf(await ask(w, l, 2, 'b')), giftOf(await ask(w, l, 3, 'c'))];
        // Two gifts in the round, each to one seat; the browser that came again holds one gift at most.
        expect(got.filter(x => x >= 0)).toHaveLength(2);
        expect(new Set(got.filter(x => x >= 0)).size).toBe(2);
        const rows = record(w, l).seats as unknown[][];
        expect(rows.filter(r => r[0] === seat(1))).toHaveLength(1);
    });

    it('a link of more than a hundred gifts: a browser may have one after another there too', async () => {
        const w = world();
        const l = await funded(w, 150, { ...RULE, perNet: 3, seat: 'any' });
        let i = giftOf(await ask(w, l, 1, 'a'));
        expect(i).toBeGreaterThanOrEqual(0);
        takeHome(w, l, i);
        i = giftOf(await ask(w, l, 1, 'a', { more: i }));
        expect(i).toBeGreaterThanOrEqual(0);
        expect(record(w, l).seats[0][3]).toBe(2);
    });

    it('a look says so; a look of a link without it says nothing', async () => {
        const w = world();
        const any = await funded(w, 3, NOW_ANY);
        expect(await w.guard.handle('look', { lid: any.lid }, 'x')).toMatchObject({ look: { seat: 'any' } });
        const one = await funded(w, 3, { ...RULE, perNet: 3 });
        const look = await w.guard.handle('look', { lid: one.lid }, 'x');
        expect('look' in look && 'seat' in look.look).toBe(false);
    });
});

describe('stop after the rounds', () => {
    /** Two rounds of two, two per network: nothing new from one gap after the second began. */
    const STOP: Rule = { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: EVERY }, after: 'stop' };
    const END = T + 2 * EVERY;

    it('hands out as usual before the stop, and nothing to anybody new from it', async () => {
        const w = world();
        const l = await funded(w, 4, STOP);
        w.clock.t = T;
        const mine = giftOf(await ask(w, l, 1, 'a'));
        expect(mine).toBeGreaterThanOrEqual(0);
        w.clock.t = END - 1;
        expect(giftOf(await ask(w, l, 2, 'b'))).toBeGreaterThanOrEqual(0);
        w.clock.t = END;
        expect(await ask(w, l, 3, 'c')).toEqual(OVER);
        // A seat's own gift is still its own, to take home.
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(mine);
        takeHome(w, l, mine);
        const a = await ask(w, l, 1, 'a');
        expect(a).toMatchObject({ gift: { i: mine }, gone: true });
        expect('more' in a).toBe(false);
        expect(await ask(w, l, 1, 'a', { more: mine })).toEqual(OVER);
    });

    it('makes no second holder after the stop, and nobody waits for a hold to end', async () => {
        const w = world();
        const l = await funded(w, 2, STOP);
        w.clock.t = T;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 2, 'b'))).toBeGreaterThanOrEqual(0);
        w.clock.t = T + 60;
        expect(await ask(w, l, 3, 'c')).toMatchObject({ kept: true });
        w.clock.t = END + 1;
        expect(await ask(w, l, 3, 'c')).toEqual(OVER);
    });

    it('a look says the link stopped and counts nothing free; what is left is still counted', async () => {
        const w = world();
        const l = await funded(w, 4, STOP);
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toMatchObject({ look: { after: 'stop', free: 4, left: 4 } });
        w.clock.t = END;
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toMatchObject({ look: { after: 'stop', free: 0, left: 4 } });
    });

    it('a draw\'s winner of the last round is still handed what it won after the stop', async () => {
        const w = world();
        const l = await funded(w, 4, { ...STOP, windowSec: 30, holdSec: 1800 });
        w.clock.t = T + EVERY;
        expect(await ask(w, l, 1, 'a')).toEqual({ wait: T + EVERY + 30, draw: true });
        // The window closed and was drawn; the winner comes for its gift only after the stop.
        w.clock.t = T + EVERY + 31;
        expect(await ask(w, l, 9, 'z')).toMatchObject({ gift: {} });
        w.clock.t = END + 60;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
        expect(await ask(w, l, 2, 'b')).toEqual(OVER);
    });

    it('the one gift owed in the stead of one the guard offered twice is still handed after the stop', async () => {
        const w = world();
        const l = await funded(w, 3, { ...STOP, when: { kind: 'drip', t: T, k: 3, everySec: EVERY } });
        const go = turns(w, l);
        // The third gift is paid for later.
        w.chain.spend(l.pkh[go(2)]!);
        w.clock.t = T;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.clock.t = T + HOLD_SEC;
        expect(giftOf(await ask(w, l, 4, 'd'))).toBe(go(0));
        // The second holder was faster, and the rounds are over by the time the first says so.
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.fund([l.pkh[go(2)]!]);
        w.clock.t = T + EVERY + 60;
        expect(await ask(w, l, 5, 'e')).toEqual(OVER);
        expect(giftOf(await ask(w, l, 1, 'a', { lost: go(0) }))).toBe(go(2));
    });

    it('the gift owed in the stead of one offered twice is handed for one hold after the stop, and not later', async () => {
        const w = world();
        const l = await funded(w, 3, { ...STOP, when: { kind: 'drip', t: T, k: 3, everySec: EVERY } });
        const go = turns(w, l);
        w.chain.spend(l.pkh[go(2)]!);
        w.clock.t = T;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.clock.t = T + HOLD_SEC;
        expect(giftOf(await ask(w, l, 4, 'd'))).toBe(go(0));
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.fund([l.pkh[go(2)]!]);
        // One hold after the stop (one gap after the only round began).
        w.clock.t = T + EVERY + HOLD_SEC;
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual(OVER);
    });

    it('a quote shows the rule: one the guard would not take is refused before anything is paid', async () => {
        const w = world();
        expect(await w.guard.handle('quote', { count: 4, rule: STOP }, 'giver-net')).toMatchObject({ quote: { full: false } });
        expect(await w.guard.handle('quote', { count: 4, rule: NOW_ANY }, 'giver-net')).toMatchObject({ quote: { full: false } });
        expect(await w.guard.handle('quote', { count: 4, rule: { ...STOP, after: 'later' } }, 'giver-net')).toEqual({ refused: 'bad' });
        expect(await w.guard.handle('quote', { count: 4, rule: { ...RULE, perNet: 1, seat: 'any' } }, 'giver-net')).toEqual({ refused: 'bad' });
        // A big link has no draw: a rule with one does not go with it.
        expect(await w.guard.handle('quote', { count: 500, rule: { ...STOP, windowSec: 30 } }, 'giver-net')).toEqual({ refused: 'bad' });
        expect(await w.guard.handle('quote', { count: 4 }, 'giver-net')).toMatchObject({ quote: { full: false } });
    });
});
