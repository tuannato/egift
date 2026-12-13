// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { END_AHEAD_SEC, END_MIN_SEC, HOLD_SEC, KEEP_ENDED_SEC, KEEP_SEC, type Rule } from '../../src/core/guard/rule';
import { FRESH_SEC, KEEP_GONE_SEC, makeGuard } from './guard';
import { MemoryLine } from './ports';
import { RULE, T0, ask, funded, giftOf, turns, world, type TestLink, type World } from './testkit';

/*
 * A link with an end (`end`): from then on nobody new is handed a gift, what is left stays with the giver, and the
 * guard forgets the link a week and one hold later.
 */

const DAY = 86400;
const T = T0 + 600;
const OVER = { none: true, over: true };
/** A link handed out from now until an hour after it was made, two gifts per network. */
const END = T0 + 3600;
const NOW_END: Rule = { ...RULE, end: END };

function takeHome(w: World, l: TestLink, i: number): void {
    w.chain.spend(l.pkh[i]!);
    w.clock.t += FRESH_SEC;
}

const look = async (w: World, l: TestLink): Promise<Record<string, unknown>> => {
    const a = await w.guard.handle('look', { lid: l.lid }, 'x');
    return 'look' in a ? (a.look as unknown as Record<string, unknown>) : {};
};

describe('a link with an end', () => {
    it('hands out as usual before the end, and nothing to anybody new from it', async () => {
        const w = world();
        const l = await funded(w, 4, NOW_END);
        const mine = giftOf(await ask(w, l, 1, 'a'));
        expect(mine).toBeGreaterThanOrEqual(0);
        w.clock.t = END - 1;
        expect(giftOf(await ask(w, l, 2, 'b'))).toBeGreaterThanOrEqual(0);
        w.clock.t = END;
        expect(await ask(w, l, 3, 'c')).toEqual(OVER);
        // A seat's own gift is still its own, to take home, with its hold.
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: mine }, held: T0 + HOLD_SEC });
    });

    it('a look says the end, counts nothing free once it has passed, and leaves `next` as it was', async () => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, when: { kind: 'at', t: T }, end: T + END_MIN_SEC });
        expect(await look(w, l)).toMatchObject({ end: T + END_MIN_SEC, free: 4, left: 4, next: T });
        w.clock.t = T + END_MIN_SEC;
        const after = await look(w, l);
        expect(after).toMatchObject({ end: T + END_MIN_SEC, free: 0, left: 4, next: null });
        expect('after' in after).toBe(false);
        // A link without one says nothing of it.
        const plain = await funded(w, 3);
        expect('end' in (await look(w, plain))).toBe(false);
    });

    it('makes no second holder after the end, and a wait for a hold to end becomes "over"', async () => {
        const w = world();
        const l = await funded(w, 2, NOW_END);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 2, 'b'))).toBeGreaterThanOrEqual(0);
        expect(await ask(w, l, 3, 'c')).toMatchObject({ kept: true });
        // Both holds lapse after the end: still nobody new.
        w.clock.t = END + HOLD_SEC;
        expect(await ask(w, l, 3, 'c')).toEqual(OVER);
    });

    it('the gift owed in the stead of one offered twice is handed for one hold after the end, and not later', async () => {
        for (const late of [false, true]) {
            const w = world();
            const l = await funded(w, 3, NOW_END);
            const go = turns(w, l);
            // The third gift is paid for later.
            w.chain.spend(l.pkh[go(2)]!);
            expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
            expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
            w.clock.t = T0 + HOLD_SEC;
            expect(giftOf(await ask(w, l, 4, 'd'))).toBe(go(0));
            w.chain.spend(l.pkh[go(0)]!);
            w.chain.fund([l.pkh[go(2)]!]);
            w.clock.t = late ? END + HOLD_SEC : END + 60;
            const a = await ask(w, l, 1, 'a', { lost: go(0) });
            if (late) expect(a).toEqual(OVER);
            else expect(giftOf(a)).toBe(go(2));
        }
    });

    it('with no limit per browser: the next gift before the end, "over" after it', async () => {
        const w = world();
        const l = await funded(w, 6, { ...RULE, perNet: 3, seat: 'any', end: END });
        const first = giftOf(await ask(w, l, 1, 'a'));
        takeHome(w, l, first);
        const second = giftOf(await ask(w, l, 1, 'a', { more: first }));
        expect(second).toBeGreaterThanOrEqual(0);
        takeHome(w, l, second);
        w.clock.t = END;
        const gone = await ask(w, l, 1, 'a');
        expect(gone).toMatchObject({ gift: { i: second }, gone: true });
        expect('more' in gone).toBe(false);
        expect(await ask(w, l, 1, 'a', { more: second })).toEqual(OVER);
    });

    it('at a set time with a draw and the least end: the draw\'s promise is honoured before the end', async () => {
        const w = world();
        const l = await funded(w, 2, { ...RULE, when: { kind: 'at', t: T }, windowSec: 600, holdSec: 1800, end: T + END_MIN_SEC });
        w.clock.t = T;
        expect(await ask(w, l, 1, 'a')).toEqual({ wait: T + 600, draw: true });
        // The winner comes at the last moment of its promise: still before the end.
        w.clock.t = T + 600 + 1800 - 1;
        expect(T + 600 + 1800).toBeLessThan(T + END_MIN_SEC);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
        w.clock.t = T + END_MIN_SEC;
        expect(await ask(w, l, 2, 'b')).toEqual(OVER);
    });

    it('a big link\'s line serves nobody after the end', async () => {
        const w = world();
        const line = new MemoryLine(w.store);
        let drawn = 0;
        const random = { bytes: (n: number) => new Uint8Array(n).map((_, i) => (++drawn * 37 + i) & 0xff) };
        const guard = makeGuard({ store: w.store, marks: w.marks, entries: w.entries, line, chain: w.chain, clock: w.clock, random, salt: w.salt, unpaidNew: true });
        const lw: World = { ...w, guard };
        const l = await funded(lw, 150, { ...RULE, end: END });
        expect(giftOf(await ask(lw, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
        w.clock.t = END;
        expect(await ask(lw, l, 2, 'b')).toEqual(OVER);
        expect(await ask(lw, l, 3, 'c')).toEqual(OVER);
    });

    it('a new link whose end has already passed is taken, and hands out nothing', async () => {
        const w = world();
        const l = await funded(w, 2, { ...RULE, end: T0 - 60 });
        expect(await ask(w, l, 1, 'a')).toEqual(OVER);
    });
});

describe('a link with an end, more', () => {
    it('a wait for a hold that ends after the end, asked between the end and the hold\'s end, is "over"', async () => {
        const w = world();
        const l = await funded(w, 2, NOW_END);
        w.clock.t = END - 300;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 2, 'b'))).toBeGreaterThanOrEqual(0);
        expect(await ask(w, l, 3, 'c')).toMatchObject({ kept: true, wait: END - 300 + HOLD_SEC });
        w.clock.t = END + 60;
        expect(await ask(w, l, 3, 'c')).toEqual(OVER);
    });

    it('a look at a "now" link with an end has no next moment, before the end and after it', async () => {
        const w = world();
        const l = await funded(w, 3, NOW_END);
        expect(await look(w, l)).toMatchObject({ end: END, next: null, free: 3 });
        w.clock.t = END;
        expect(await look(w, l)).toMatchObject({ end: END, next: null, free: 0 });
    });

    it('a link that stops after its rounds is not forgotten sooner by the timed run', async () => {
        const w = world();
        const stop = await funded(w, 4, { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: 600 }, after: 'stop' });
        w.clock.t = T + 600 + 600 + HOLD_SEC + KEEP_ENDED_SEC + 1;
        await w.guard.tidy(stop.lid);
        expect(await look(w, stop)).toMatchObject({ after: 'stop' });
    });

    it('every gift taken home before the end: forgotten as any such link, sooner than a week after the end', async () => {
        const w = world();
        const end = T0 + 10 * DAY;
        const l = await funded(w, 2, { ...RULE, end });
        takeHome(w, l, giftOf(await ask(w, l, 1, 'a')));
        takeHome(w, l, giftOf(await ask(w, l, 2, 'b')));
        await ask(w, l, 3, 'c');
        const gone = w.clock.t;
        expect(await w.guard.tidy(l.lid)).toBeLessThanOrEqual(gone + KEEP_GONE_SEC);
        w.clock.t = gone + KEEP_GONE_SEC;
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toEqual({ refused: 'unknown' });
        expect(w.clock.t).toBeLessThan(end);
    });
});

describe('a quote with an end', () => {
    const quote = (w: World, rule: Rule, start?: number): Promise<unknown> => w.guard.handle('quote', { count: 4, rule, ...(start !== undefined ? { start } : {}) }, 'giver-net');
    const OK = { quote: { full: false } };

    it('"now": half the least length after the guard\'s own now, and at most END_AHEAD_SEC and a day after it', async () => {
        const w = world();
        expect(await quote(w, { ...RULE, end: T0 + END_MIN_SEC / 2 })).toMatchObject(OK);
        expect(await quote(w, { ...RULE, end: T0 + END_MIN_SEC / 2 - 60 })).toEqual({ refused: 'bad' });
        expect(await quote(w, { ...RULE, end: T0 + 3 * DAY })).toMatchObject(OK);
        expect(await quote(w, { ...RULE, end: T0 + END_AHEAD_SEC + DAY })).toMatchObject(OK);
        expect(await quote(w, { ...RULE, end: T0 })).toEqual({ refused: 'bad' });
        expect(await quote(w, { ...RULE, end: T0 - 600 })).toEqual({ refused: 'bad' });
        expect(await quote(w, { ...RULE, end: T0 + END_AHEAD_SEC + DAY + 60 })).toEqual({ refused: 'bad' });
    });

    it('"at": at least END_MIN_SEC after the set time and at most END_AHEAD_SEC and a day after it, whatever the guard\'s clock', async () => {
        const w = world();
        const at = (end: number): Rule => ({ ...RULE, when: { kind: 'at', t: T }, end });
        expect(await quote(w, at(T + END_MIN_SEC), T)).toMatchObject(OK);
        expect(await quote(w, at(T + END_AHEAD_SEC + DAY), T)).toMatchObject(OK);
        expect(await quote(w, at(T + END_MIN_SEC - 60), T)).toEqual({ refused: 'bad' });
        expect(await quote(w, at(T + END_AHEAD_SEC + DAY + 60), T)).toEqual({ refused: 'bad' });
        // Read from the rule alone: a guard whose clock is far from the page's says the same.
        w.clock.t = T + 5 * DAY;
        expect(await quote(w, at(T + END_MIN_SEC))).toMatchObject(OK);
    });

    it('an end with rounds is no rule', async () => {
        const w = world();
        expect(await quote(w, { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: 600 }, end: T + DAY }, T)).toEqual({ refused: 'bad' });
    });
});

describe('forgetting a link with an end', () => {
    it('is forgotten a week and one hold after the end, and is then unknown; a second before, it is not', async () => {
        const w = world();
        const l = await funded(w, 3, { ...RULE, holdSec: 1800, end: END });
        const at = END + 1800 + KEEP_ENDED_SEC;
        expect(await w.guard.tidy(l.lid)).toBeLessThanOrEqual(at);
        w.clock.t = at - 1;
        expect(await look(w, l)).toMatchObject({ end: END });
        expect(await w.guard.tidy(l.lid)).toBe(at);
        w.clock.t = at;
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toEqual({ refused: 'unknown' });
        expect(await ask(w, l, 1, 'a')).toEqual({ refused: 'unknown' });
        // Its name stays taken.
        expect(await w.guard.handle('new', l.body, 'giver-net')).toEqual({ refused: 'exists' });
    });

    it('the timed run forgets it at that moment, even if nobody asks', async () => {
        const w = world();
        const l = await funded(w, 3, NOW_END);
        w.clock.t = END + HOLD_SEC + KEEP_ENDED_SEC;
        await w.guard.tidy(l.lid);
        w.clock.t += 1;
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toEqual({ refused: 'unknown' });
    });

    it('a link that stops after its rounds, and one with neither, are kept as before', async () => {
        const w = world();
        const stop = await funded(w, 4, { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: 600 }, after: 'stop' });
        const plain = await funded(w, 3);
        w.clock.t = T + 30 * DAY;
        expect(await look(w, stop)).toMatchObject({ after: 'stop', free: 0 });
        expect(await look(w, plain)).toMatchObject({ left: 3 });
        expect(await w.guard.tidy(plain.lid)).toBeLessThanOrEqual(T0 + KEEP_SEC);
    });
});
