// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC, type Rule } from '../../src/core/guard/rule';
import { FRESH_SEC, LINE_SEC, LINE_SERVE, LOST_FRESH_SEC, STORE_MS, makeGuard, type Answer, type Guard } from './guard';
import { MemoryLine, type GuardDeps, type Line } from './ports';
import { RULE, T0, ask, funded, giftOf, record, seat, txid, world, type TestLink, type World } from './testkit';
import { b64 } from './wire';

/*
 * The line of a link: one who lost the write by which it would have been handed a gift stands in it, and whoever next
 * writes the record for a gift of its own hands one to those there. And the reading of the giver's transactions, which
 * a crowd writes once.
 */

const BUSY = { refused: 'busy' };
const WIDE: Rule = { ...RULE, perNet: 100 };

interface LineWorld extends World {
    readonly line: MemoryLine;
    /** Another guard over the same world, as another request of the host has; with the line unless told otherwise. */
    other(more?: Partial<GuardDeps>): Guard;
}

function lineWorld(more: Partial<GuardDeps> = {}): LineWorld {
    const w = world();
    const line = new MemoryLine(w.store);
    const other = (than: Partial<GuardDeps> = {}): Guard => {
        let drawn = 0;
        const random = { bytes: (n: number) => new Uint8Array(n).map((_, i) => (++drawn * 37 + i) & 0xff) };
        return makeGuard({ store: w.store, marks: w.marks, entries: w.entries, line, chain: w.chain, clock: w.clock, random, salt: w.salt, unpaidNew: true, ...more, ...than });
    };
    return { ...w, line, other, guard: other() };
}

/** The same world seen through another of its guards. */
const through = (w: LineWorld, guard: Guard): World => ({ ...w, guard });

/** A link paid for by transactions the guard was told of: what is there is known without asking about each place. */
async function told(w: World, n: number, rule: Rule = WIDE): Promise<TestLink> {
    const l = await funded(w, n, rule);
    w.chain.pay(txid(1), l.pkh);
    expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver-net')).toEqual({ ok: true });
    return l;
}

/** The writes of this seat's hand-out lose, `times` times; whatever runs in between runs each time first. */
function loses(w: World, seatNo: number, times: number, between: (nth: number) => Promise<unknown> = async () => undefined): void {
    let n = 0;
    let inside = false;
    w.store.beforePut = async (_lid, data) => {
        if (inside || n >= times || !JSON.parse(data).seats.some((s: unknown[]) => s[0] === seat(seatNo))) return false;
        n++;
        inside = true;
        await between(n);
        inside = false;
        return true;
    };
}

/** Put a seat in the line by hand, as an ask that lost its write from that network would have. */
async function stands(w: LineWorld, l: TestLink, seatNo: number, net: string, at = w.clock.t): Promise<void> {
    await w.line.join(l.lid, seat(seatNo), net, at, at - LINE_SEC, LINE_SERVE);
}
const inLine = (w: LineWorld, l: TestLink): string[] => w.line.standing(l.lid).map(e => e[0]);
const seatsOf = (w: World, l: TestLink): string[] => record(w, l).seats.map((s: unknown[]) => s[0]);
/** The gift of a seat, by the record, or -1. */
const held = (w: World, l: TestLink, seatNo: number): number => record(w, l).seats.find((s: unknown[]) => s[0] === seat(seatNo))?.[2] ?? -1;

/** No gift has two holders, and every seat has one gift and no other's. */
function sound(w: World, l: TestLink): void {
    const r = record(w, l);
    const handed = r.st.filter((s: { h?: number[] }) => s.h);
    for (const s of handed) expect(s.h).toHaveLength(1);
    expect(new Set(r.seats.map((s: unknown[]) => s[2])).size).toBe(r.seats.length);
    expect(handed).toHaveLength(r.seats.length);
}

describe('one who lost the write for a gift', () => {
    it('is handed one by the next who is, in the same write, and finds it', async () => {
        const w = lineWorld();
        const l = await told(w, 5);
        let tag: string | undefined;
        let puts = 0;
        loses(w, 1, 2, async n => {
            // It stands in no line before its write has lost once.
            if (n === 1) return expect(inLine(w, l)).toEqual([]);
            expect(inLine(w, l)).toEqual([seat(1)]);
            tag = w.line.standing(l.lid)[0]![1];
            puts = w.store.puts;
            expect(giftOf(await ask(through(w, w.other()), l, 2, 'net-2'))).toBeGreaterThanOrEqual(0);
            expect(seatsOf(w, l)).toEqual([seat(2), seat(1)]);
            return expect(w.store.puts - puts).toBe(1);
        });
        const a = await ask(w, l, 1, 'net-1');
        expect(giftOf(a)).toBe(held(w, l, 1));
        expect(giftOf(a)).not.toBe(held(w, l, 2));
        expect('held' in a ? a.held : 0).toBe(T0 + HOLD_SEC);
        expect(w.store.puts - puts).toBe(1);
        expect(inLine(w, l)).toEqual([]);
        // It is counted against the network it asked from.
        expect(record(w, l).nets).toContain(tag);
        expect(w.line.joins).toBe(1);
        sound(w, l);
    });

    it('joins once, however often its write loses, and leaves when it is handed one by itself', async () => {
        const w = lineWorld();
        const l = await told(w, 3);
        loses(w, 1, 6);
        expect(giftOf(await ask(w, l, 1, 'net-1'))).toBeGreaterThanOrEqual(0);
        expect(w.line.joins).toBe(1);
        expect(inLine(w, l)).toEqual([]);
        sound(w, l);
    });

    it('leaves when it is handed one by itself, though it stands behind more than a write reads of the line', async () => {
        const w = lineWorld();
        const l = await told(w, 40);
        for (let s = 1; s <= LINE_SERVE + 5; s++) await stands(w, l, s, `n${s}`, T0 - 1);
        loses(w, 99, 1, async () => expect(inLine(w, l)).toHaveLength(LINE_SERVE + 5));
        expect(giftOf(await ask(w, l, 99, 'net-99'))).toBeGreaterThanOrEqual(0);
        expect(w.line.joins).toBe(LINE_SERVE + 6);
        expect(seatsOf(w, l)).toHaveLength(LINE_SERVE + 1);
        // Only those who were not handed one yet are left.
        expect(inLine(w, l)).toHaveLength(5);
        expect(inLine(w, l)).not.toContain(seat(99));
        sound(w, l);
    });

    it('is on its own where there is no line', async () => {
        const w = lineWorld({ line: undefined });
        const l = await told(w, 3);
        loses(w, 1, 2);
        expect(giftOf(await ask(w, l, 1, 'net-1'))).toBeGreaterThanOrEqual(0);
        await stands(w, l, 9, 'net-9');
        expect(giftOf(await ask(w, l, 2, 'net-2'))).toBeGreaterThanOrEqual(0);
        expect(seatsOf(w, l)).toEqual([seat(1), seat(2)]);
        expect(inLine(w, l)).toEqual([seat(9)]);
    });

    it('is the only one who joins: not before the time, not on a wrong password, not in a draw', async () => {
        const at: Rule = { ...WIDE, when: { kind: 'at', t: T0 + 600 } };
        const cases: [rule: Rule, more: Record<string, unknown>, t: number, answer: unknown][] = [
            [at, {}, T0 + 599, { wait: T0 + 600 }],
            [{ ...WIDE, password: true }, { pwProof: b64(new Uint8Array(32)) }, T0, { refused: 'password' }],
            [{ ...at, windowSec: 60 }, {}, T0 + 601, { wait: T0 + 660, draw: true }],
        ];
        for (const [rule, more, t, answer] of cases) {
            const w = lineWorld();
            const l = await told(w, 3, rule);
            let lost = 0;
            w.clock.t = t;
            w.store.beforePut = () => lost++ < 2;
            expect(await ask(w, l, 1, 'net-1', more)).toEqual(answer);
            expect(w.line.joins).toBe(0);
        }
    });

    it('joins nothing for what a draw promised it', async () => {
        const w = lineWorld();
        const l = await told(w, 3, { ...WIDE, when: { kind: 'at', t: T0 + 600 }, windowSec: 60 });
        w.clock.t = T0 + 601;
        expect(await ask(w, l, 1, 'net-1')).toMatchObject({ draw: true });
        w.clock.t = T0 + 661;
        loses(w, 1, 3);
        expect(giftOf(await ask(w, l, 1, 'net-1'))).toBeGreaterThanOrEqual(0);
        expect(w.line.joins).toBe(0);
        // And nobody is handed one from a line there: those who come after the draw are on their own.
        await stands(w, l, 9, 'net-9');
        expect(giftOf(await ask(w, l, 2, 'net-2'))).toBeGreaterThanOrEqual(0);
        expect(seatsOf(w, l)).toEqual([seat(1), seat(2)]);
    });

    it('joins for a gift nobody had, and not for one that has a holder', async () => {
        const w = lineWorld();
        const l = await funded(w, 2, WIDE);
        for (const s of [1, 2]) await ask(w, l, s, `net-${s}`);
        w.clock.t += HOLD_SEC;
        loses(w, 3, 2);
        expect(giftOf(await ask(w, l, 3, 'net-3'))).toBeGreaterThanOrEqual(0);
        expect(record(w, l).st.filter((s: { h: number[] }) => s.h.length === 2)).toHaveLength(1);
        expect(w.line.joins).toBe(0);
    });

    it('joins for its first gift, and not for one in the stead of another, nor for one more', async () => {
        const w = lineWorld();
        const l = await funded(w, 3, WIDE);
        for (const s of [1, 2]) await ask(w, l, s, `net-${s}`);
        // The one free gift left is not there, so seat 3 is the second holder of one; then it is taken home.
        const free = record(w, l).st.findIndex((s: { h?: number[] }) => !s.h);
        w.chain.spend(l.pkh[free]!);
        w.clock.t += HOLD_SEC;
        const i = giftOf(await ask(w, l, 3, 'net-3'));
        w.chain.spend(l.pkh[i]!);
        w.chain.fund([l.pkh[free]!]);
        w.clock.t += 100;
        loses(w, 3, 2);
        const first = [1, 2].find(s => held(w, l, s) === i)!;
        // Every write from here on holds seat 3, and loses twice.
        expect(giftOf(await ask(w, l, first, `net-${first}`, { lost: i }))).toBe(free);
        expect(w.line.joins).toBe(0);

        const each: Rule = { ...WIDE, when: { kind: 'drip', t: T0 + 600, k: 2, everySec: 600 }, each: 'round' };
        const v = lineWorld();
        const m = await funded(v, 6, each);
        v.clock.t = T0 + 600;
        const had = giftOf(await ask(v, m, 1, 'net-1'));
        v.chain.spend(m.pkh[had]!);
        v.clock.t = T0 + 1200;
        loses(v, 1, 2);
        expect(giftOf(await ask(v, m, 1, 'net-1', { more: had }))).toBeGreaterThanOrEqual(0);
        expect(v.line.joins).toBe(0);
    });

    it('does not join to be handed again the gift it holds', async () => {
        const w = lineWorld();
        const l = await funded(w, 3, WIDE);
        const i = giftOf(await ask(w, l, 1, 'net-1'));
        // The reading of its gift is old: the next one is written, and that write loses.
        w.clock.t += FRESH_SEC + 1;
        loses(w, 1, 2);
        const fresh = w.other();
        expect(giftOf(await ask(through(w, fresh), l, 1, 'net-1'))).toBe(i);
        expect(w.line.joins).toBe(0);
    });
});

describe('those who stand in the line', () => {
    it('are handed a gift each by one write, the oldest first, and no more than a write serves', async () => {
        const w = lineWorld();
        const l = await told(w, 60);
        for (let s = 1; s <= 40; s++) await stands(w, l, s, `n${s}`, s <= 30 ? T0 - 1 : T0);
        const puts = w.store.puts;
        expect(giftOf(await ask(w, l, 100, 'net-100'))).toBeGreaterThanOrEqual(0);
        expect(w.store.puts - puts).toBe(1);
        expect(LINE_SERVE).toBe(25);
        expect(record(w, l).seats).toHaveLength(26);
        expect(inLine(w, l)).toHaveLength(15);
        // Those of the older second were first; five of them are left, and stand before the others.
        for (let s = 31; s <= 40; s++) expect(held(w, l, s)).toBe(-1);
        expect(inLine(w, l).slice(5)).toEqual(Array.from({ length: 10 }, (_, i) => seat(31 + i)));
        expect(giftOf(await ask(w, l, 101, 'net-101'))).toBeGreaterThanOrEqual(0);
        expect(w.store.puts - puts).toBe(2);
        expect(record(w, l).seats).toHaveLength(42);
        expect(inLine(w, l)).toEqual([]);
        sound(w, l);
    });

    it('stand, within a second, by their networks\' names and not by those of their seats', async () => {
        const w = lineWorld();
        const l = await told(w, 3);
        // By the seats' own names the order would be another: seat 1 before seat 2 before seat 3.
        for (const [s, net] of [[1, 'n-c'], [2, 'n-a'], [3, 'n-b']] as const) await stands(w, l, s, net);
        expect(giftOf(await ask(w, l, 9, 'net-9'))).toBeGreaterThanOrEqual(0);
        expect(seatsOf(w, l)).toEqual([9, 2, 3].map(seat));
        expect(inLine(w, l)).toEqual([seat(1)]);
    });

    it('are served by one who is handed one more, as by one who is handed its first', async () => {
        const w = lineWorld();
        const l = await told(w, 9, { ...WIDE, when: { kind: 'drip', t: T0 + 600, k: 3, everySec: 600 }, each: 'round' });
        w.clock.t = T0 + 600;
        const had = giftOf(await ask(w, l, 1, 'net-1'));
        w.chain.spend(l.pkh[had]!);
        w.clock.t = T0 + 1200;
        await stands(w, l, 2, 'n2');
        expect(giftOf(await ask(w, l, 1, 'net-1', { more: had }))).not.toBe(had);
        expect(seatsOf(w, l)).toEqual([1, 2].map(seat));
        expect(held(w, l, 2)).not.toBe(held(w, l, 1));
        expect(inLine(w, l)).toEqual([]);
    });

    it('are served by a write for a gift, and by nothing else', async () => {
        const w = lineWorld();
        const l = await told(w, 5, { ...RULE, perNet: 1 });
        const i = giftOf(await ask(w, l, 1, 'net-1'));
        await stands(w, l, 9, 'n9');
        // The gift it holds, with nothing to write; a refusal; a look.
        expect(giftOf(await ask(w, l, 1, 'net-1'))).toBe(i);
        expect(await ask(w, l, 2, 'net-1')).toEqual({ refused: 'network' });
        await w.guard.handle('look', { lid: l.lid }, 'net-3');
        expect(seatsOf(w, l)).toEqual([seat(1)]);
        expect(inLine(w, l)).toEqual([seat(9)]);
    });

    it('are judged one after another by their networks\' share: one past it leaves with nothing, and those behind go on', async () => {
        const w = lineWorld();
        const l = await told(w, 9, RULE);
        for (const s of [1, 2, 3, 4]) await stands(w, l, s, 'one-net');
        await stands(w, l, 5, 'two-net');
        expect(giftOf(await ask(w, l, 9, 'net-9'))).toBeGreaterThanOrEqual(0);
        expect(seatsOf(w, l)).toEqual([9, 1, 2, 5].map(seat));
        const at = record(w, l).nets.indexOf('one-net');
        expect(record(w, l).seats.filter((s: number[]) => s[1] === at)).toHaveLength(RULE.perNet);
        expect(inLine(w, l)).toEqual([]);
        sound(w, l);
    });

    it('count against their network what the request before them was handed', async () => {
        const w = lineWorld();
        const l = await told(w, 9, { ...RULE, perNet: 1 });
        let tag = '';
        loses(w, 1, 1);
        await ask(w, l, 1, 'home');
        tag = record(w, l).nets[0];
        await stands(w, l, 2, tag);
        await stands(w, l, 3, 'elsewhere');
        expect(giftOf(await ask(w, l, 4, 'net-4'))).toBeGreaterThanOrEqual(0);
        expect(seatsOf(w, l)).toEqual([1, 4, 3].map(seat));
    });

    it('are only handed what the rounds have let out, and wait on when that is gone', async () => {
        const w = lineWorld();
        const l = await told(w, 9, { ...WIDE, when: { kind: 'drip', t: T0 + 600, k: 3, everySec: 600 } });
        w.clock.t = T0 + 600;
        for (const s of [1, 2, 3, 4]) await stands(w, l, s, `n${s}`);
        expect(giftOf(await ask(w, l, 9, 'net-9'))).toBeGreaterThanOrEqual(0);
        expect(seatsOf(w, l)).toEqual([9, 1, 2].map(seat));
        expect(inLine(w, l)).toEqual([seat(3), seat(4)]);
        sound(w, l);
    });

    it('are not handed one in a round that is over: a request that began in it serves nobody else', async () => {
        for (const [each, served] of [['round', 0], [undefined, 1]] as const) {
            const w = lineWorld();
            const l = await told(w, 9, { ...WIDE, when: { kind: 'drip', t: T0 + 600, k: 3, everySec: 600 }, ...(each ? { each } : {}) });
            w.clock.t = T0 + 1199;
            const spentOf = w.chain.spentOf.bind(w.chain);
            w.chain.spentOf = async id => {
                w.clock.t = T0 + 1201;
                await stands(w, l, 1, 'n1');
                return spentOf(id);
            };
            expect(giftOf(await ask(w, l, 9, 'net-9'))).toBeGreaterThanOrEqual(0);
            // The request itself is of the round it came in, as ever; the other gift is for the next to hand out.
            expect(seatsOf(w, l)).toEqual([9, 1].slice(0, 1 + served).map(seat));
            expect(inLine(w, l)).toHaveLength(1 - served);
            if (each) expect(record(w, l).seats[0][5]).toBe(0);
        }
    });

    it('have their gift in a round of its own counting as whoever asks then', async () => {
        const w = lineWorld();
        const l = await told(w, 9, { ...RULE, perNet: 1, when: { kind: 'drip', t: T0 + 600, k: 3, everySec: 600 }, each: 'round' });
        w.clock.t = T0 + 600;
        await stands(w, l, 1, 'one-net');
        await stands(w, l, 2, 'one-net');
        await ask(w, l, 9, 'net-9');
        expect(seatsOf(w, l)).toEqual([9, 1].map(seat));
        w.clock.t = T0 + 1200;
        await stands(w, l, 2, 'one-net');
        await ask(w, l, 10, 'net-10');
        expect(record(w, l).seats.map((s: unknown[]) => [s[0], s[5]])).toEqual([[seat(9), 0], [seat(1), 0], [seat(10), 1], [seat(2), 1]]);
        expect(record(w, l).seats[1][1]).toBe(record(w, l).seats[3][1]);
    });

    it('stand there for a short while only', async () => {
        const w = lineWorld();
        const l = await told(w, 9);
        await stands(w, l, 1, 'n1', T0 - LINE_SEC - 1);
        await stands(w, l, 2, 'n2', T0 - LINE_SEC);
        await ask(w, l, 9, 'net-9');
        expect(seatsOf(w, l)).toEqual([9, 2].map(seat));
    });

    it('are handed no second gift: one who has a gift by now leaves the line with it', async () => {
        const w = lineWorld();
        const l = await told(w, 9);
        const i = giftOf(await ask(w, l, 1, 'net-1'));
        w.clock.t += 5;
        await stands(w, l, 1, 'n1');
        await stands(w, l, 9, 'n9');
        // The request's own seat stands there too, from an ask before this one.
        expect(giftOf(await ask(w, l, 9, 'net-9'))).toBeGreaterThanOrEqual(0);
        expect(held(w, l, 1)).toBe(i);
        // Nor is the hold of the gift it has any longer for it.
        expect(record(w, l).st[i].a).toBe(T0);
        expect(seatsOf(w, l)).toEqual([1, 9].map(seat));
        expect(inLine(w, l)).toEqual([]);
        sound(w, l);
    });

    it('wait on when the chain must be asked about a gift first', async () => {
        const w = lineWorld();
        const l = await funded(w, 5, WIDE);
        await stands(w, l, 1, 'n1');
        expect(giftOf(await ask(w, l, 9, 'net-9'))).toBeGreaterThanOrEqual(0);
        expect(seatsOf(w, l)).toEqual([seat(9)]);
        expect(inLine(w, l)).toEqual([seat(1)]);
    });

    it('are never the second to hold a gift, whatever the request before them has read', async () => {
        const w = lineWorld();
        const l = await funded(w, 5, WIDE);
        for (const s of [1, 2, 3, 4, 5]) await ask(w, l, s, `net-${s}`);
        w.clock.t += HOLD_SEC;
        await stands(w, l, 9, 'n9');
        // While the first gift is read, another takes it: the next two are then read at once.
        const at = w.chain.at.bind(w.chain);
        let once = true;
        w.chain.at = async pkh => {
            if (once) {
                once = false;
                expect(giftOf(await ask(through(w, w.other({ line: undefined })), l, 6, 'net-6'))).toBeGreaterThanOrEqual(0);
            }
            return at(pkh);
        };
        const reads = w.chain.reads;
        expect(giftOf(await ask(w, l, 7, 'net-7'))).toBeGreaterThanOrEqual(0);
        expect(w.chain.reads - reads).toBeGreaterThanOrEqual(4);
        expect(record(w, l).st.filter((s: { h: number[] }) => s.h.length === 2)).toHaveLength(2);
        expect(seatsOf(w, l)).toEqual([1, 2, 3, 4, 5, 6, 7].map(seat));
        expect(inLine(w, l)).toEqual([seat(9)]);
    });

    it('have the whole hold, from the moment they were handed it, however long the request that did so took', async () => {
        const w = lineWorld();
        const l = await told(w, 5);
        w.clock.t = T0 + 600;
        const spentOf = w.chain.spentOf.bind(w.chain);
        w.chain.spentOf = async id => {
            w.clock.t += 31;
            await stands(w, l, 1, 'n1');
            return spentOf(id);
        };
        expect(await ask(w, l, 9, 'net-9')).toMatchObject({ held: T0 + 600 + HOLD_SEC });
        expect(seatsOf(w, l)).toEqual([9, 1].map(seat));
        expect(record(w, l).st[held(w, l, 1)].a).toBe(T0 + 631);
        expect(await ask(w, l, 1, 'net-1')).toMatchObject({ gift: { i: held(w, l, 1) }, held: T0 + 631 + HOLD_SEC });
    });

    it('are passed over when the line gives back what is no seat', async () => {
        const w = lineWorld();
        const l = await told(w, 5);
        await w.line.join(l.lid, 'not-a-seat', 'n1', T0 - 1, 0, LINE_SERVE);
        await stands(w, l, 1, 'n1');
        await ask(w, l, 9, 'net-9');
        expect(seatsOf(w, l)).toEqual([9, 1].map(seat));
        expect(inLine(w, l)).toEqual([]);
    });
});

describe('a write that lost', () => {
    it('hands nothing to anybody: the next try decides anew, on what is left', async () => {
        const w = lineWorld();
        const l = await told(w, 3);
        await stands(w, l, 1, 'n1');
        loses(w, 9, 1, async () => {
            // In the meantime two of the three gifts go to others.
            const alone = through(w, w.other({ line: undefined }));
            for (const s of [5, 6]) expect(giftOf(await ask(alone, l, s, `net-${s}`))).toBeGreaterThanOrEqual(0);
            expect(inLine(w, l)).toEqual([seat(1)]);
        });
        expect(giftOf(await ask(w, l, 9, 'net-9'))).toBeGreaterThanOrEqual(0);
        expect(seatsOf(w, l)).toEqual([5, 6, 9].map(seat));
        expect(inLine(w, l)).toEqual([seat(1)]);
        sound(w, l);
    });

    it('serves whoever stands there at the next try, and not whoever was served meanwhile a second time', async () => {
        const w = lineWorld();
        const l = await told(w, 9);
        await stands(w, l, 1, 'n1');
        loses(w, 9, 1, async () => {
            await ask(through(w, w.other()), l, 5, 'net-5');
            expect(held(w, l, 1)).toBeGreaterThanOrEqual(0);
            await stands(w, l, 2, 'n2');
        });
        await ask(w, l, 9, 'net-9');
        expect(seatsOf(w, l)).toEqual([5, 1, 9, 2].map(seat));
        expect(inLine(w, l)).toEqual([]);
        sound(w, l);
    });
});

describe('a line that fails', () => {
    const parts: (keyof Line)[] = ['get', 'join', 'put'];
    const port = (w: LineWorld, over: Partial<Line>): Line => ({ get: (...a) => w.line.get(...a), join: (...a) => w.line.join(...a), put: (...a) => w.line.put(...a), peek: (...a) => w.line.peek(...a), ...over });

    it.each(parts)('is a store that fails, when its %s throws or never answers: try again, and nothing is handed out', async part => {
        for (const bad of [() => Promise.reject(new Error('no')), () => new Promise<never>(() => undefined)]) {
            const w = lineWorld();
            const l = await told(w, 5);
            if (part !== 'join') await stands(w, l, 1, 'n1');
            loses(w, 9, part === 'join' ? 1 : 0);
            const guard = w.other({ line: port(w, { [part]: bad }), storeMs: 20 });
            expect(await ask(through(w, guard), l, 9, 'net-9')).toEqual(BUSY);
            expect(seatsOf(w, l)).toEqual([]);
            // With the line back, the same ask is served.
            w.store.beforePut = null;
            expect(giftOf(await ask(w, l, 9, 'net-9'))).toBeGreaterThanOrEqual(0);
            sound(w, l);
        }
        expect(STORE_MS).toBe(5000);
    });

    it('with a write that was made and whose answer never came, is tried again on no old reading: the next asks find the gifts', async () => {
        const w = lineWorld();
        const l = await told(w, 5);
        await stands(w, l, 1, 'n1');
        let puts = 0;
        const guard = w.other({
            storeMs: 20,
            line: port(w, {
                put: async (...a) => {
                    puts++;
                    await w.line.put(...a);
                    return new Promise<never>(() => undefined);
                },
            }),
        });
        expect(await ask(through(w, guard), l, 9, 'net-9')).toEqual(BUSY);
        expect(puts).toBe(1);
        expect(seatsOf(w, l)).toEqual([9, 1].map(seat));
        const before = w.store.puts;
        expect(giftOf(await ask(w, l, 9, 'net-9'))).toBe(held(w, l, 9));
        expect(giftOf(await ask(w, l, 1, 'net-1'))).toBe(held(w, l, 1));
        expect(w.store.puts).toBe(before);
        sound(w, l);
    });
});

describe('a reading of the giver\'s transactions', () => {
    /** While this world's guard reads the transactions, something else happens first, once. */
    function whileReading(w: World, fn: () => Promise<unknown>): void {
        const spentOf = w.chain.spentOf.bind(w.chain);
        let once = true;
        w.chain.spentOf = async id => {
            if (once) {
                once = false;
                await fn();
            }
            return spentOf(id);
        };
    }

    it('that another has written meanwhile is not written again', async () => {
        const w = lineWorld();
        const l = await told(w, 3);
        w.clock.t += 600;
        let puts = 0;
        whileReading(w, async () => {
            await through(w, w.other()).guard.handle('look', { lid: l.lid }, 'net-2');
            expect(record(w, l).rt).toBe(T0 + 600);
            puts = w.store.puts;
        });
        const look = await w.guard.handle('look', { lid: l.lid }, 'net-1');
        expect(look).toMatchObject({ look: { left: 3, exact: true } });
        expect(w.store.puts).toBe(puts);
    });

    it('of a crowd is written once', async () => {
        const w = lineWorld();
        const l = await told(w, 30);
        w.clock.t += 600;
        w.chain.lag = w.store.lag = true;
        const puts = w.store.puts;
        await Promise.all(Array.from({ length: 30 }, () => w.other().handle('look', { lid: l.lid }, 'net')));
        expect(w.store.puts - puts).toBe(1);
        expect(record(w, l).rt).toBe(w.clock.t);
    });

    it('dated a little ahead stands, and one dated further ahead is written over', async () => {
        for (const [ahead, after] of [[0, 0], [FRESH_SEC - 1, FRESH_SEC - 1], [FRESH_SEC, 0], [86400, 0]] as const) {
            const w = lineWorld();
            const l = await told(w, 3);
            w.clock.t += 600;
            const now = w.clock.t;
            whileReading(w, async () => {
                const row = w.store.rows.get(l.lid)!;
                w.store.rows.set(l.lid, { version: row.version + 1, data: JSON.stringify({ ...JSON.parse(row.data), rt: now + ahead }) });
            });
            await w.guard.handle('look', { lid: l.lid }, 'net-1');
            expect(record(w, l).rt).toBe(now + after);
        }
    });

    it('a little ahead of a request\'s own second, or behind it, spares it the questions; one further off does not', async () => {
        const cases: [off: number, asked: number][] = [[0, 0], [1, 0], [FRESH_SEC - 1, 0], [FRESH_SEC, 1], [86400, 1], [1 - FRESH_SEC, 0]];
        for (const [off, asked] of cases) {
            const w = lineWorld();
            const l = await told(w, 3);
            w.clock.t += 600;
            const now = w.clock.t;
            // The transactions cannot be read now: what is known of the gifts is what the record says of each.
            const row = w.store.rows.get(l.lid)!;
            const rec = JSON.parse(row.data);
            for (const s of rec.st) s.s = now + off;
            w.store.rows.set(l.lid, { version: row.version, data: JSON.stringify(rec) });
            w.chain.spentOf = async () => 'unknown';
            expect(giftOf(await ask(w, l, 1, 'net-1'))).toBeGreaterThanOrEqual(0);
            expect(w.chain.reads, String(off)).toBe(asked);
        }
    });

    it('a little ahead makes nobody a second holder: the place of a gift that has one is asked about, as ever', async () => {
        const w = lineWorld();
        const l = await told(w, 2);
        for (const s of [1, 2]) await ask(w, l, s, `net-${s}`);
        w.clock.t += HOLD_SEC + 60;
        for (const p of l.pkh) w.chain.spend(p);
        // The record says that both are there, as of the next second; the chain says by now that neither is.
        w.chain.spentOf = async () => 'unknown';
        const row = w.store.rows.get(l.lid)!;
        const rec = JSON.parse(row.data);
        for (const s of rec.st) s.s = w.clock.t + 1;
        w.store.rows.set(l.lid, { version: row.version, data: JSON.stringify(rec) });
        expect(await ask(w, l, 3, 'net-3')).toEqual({ none: true });
        expect(w.chain.reads).toBe(2);
        expect(await ask(w, l, 1, 'net-1', { lost: held(w, l, 1) })).toEqual({ lost: 'taken' });
    });

    it('of other transactions than those the giver has named by now changes nothing', async () => {
        const w = lineWorld();
        const l = await told(w, 3);
        w.chain.pay(txid(2), l.pkh);
        w.clock.t += 600;
        whileReading(w, () => w.other().handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(2)] }, 'giver-net'));
        w.chain.spend(l.pkh[0]!);
        const look = await w.guard.handle('look', { lid: l.lid }, 'net-1');
        expect(record(w, l).tx).toEqual([txid(2)]);
        expect(look).toMatchObject({ look: { exact: true } });
    });

    it.each(['a look\'s', 'the giver\'s, of other transactions'])('that another wrote in the same second (%s) does not say what is lost: the gift\'s own place does', async whose => {
        const w = lineWorld();
        const l = await told(w, 2);
        const i = giftOf(await ask(w, l, 1, 'net-1'));
        // The other gift is not there for now: so the second seat is offered the first one's, once its hold is over.
        w.chain.spend(l.pkh[1 - i]!);
        w.clock.t += HOLD_SEC;
        expect(giftOf(await ask(w, l, 2, 'net-2'))).toBe(i);
        w.chain.fund([l.pkh[1 - i]!]);
        w.clock.t += LOST_FRESH_SEC + 60;
        // Another request's reading, made just before the gift was taken home, is written first, in the same second.
        whileReading(w, async () => {
            w.chain.pay(txid(2), [l.pkh[i]!]);
            if (whose === 'a look\'s') await w.other().handle('look', { lid: l.lid }, 'net-3');
            else expect(await w.other().handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(2)] }, 'giver-net')).toEqual({ ok: true });
            expect(record(w, l).rt).toBe(w.clock.t);
            expect(record(w, l).st[i].x).toBeUndefined();
            w.chain.spend(l.pkh[i]!);
        });
        const a: Answer = await ask(w, l, 1, 'net-1', { lost: i });
        expect(giftOf(a)).toBe(1 - i);
    });
});
