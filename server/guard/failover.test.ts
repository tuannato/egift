// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CHRONIK_HOSTS } from '../../src/core/chain/chronik';
import { HOME_MS, PAIR_MS, TOTAL_MS, failover, failoverMemory } from './failover';
import type { FailoverOptions } from './failover';
import { CHAIN_MS } from './guard';
import type { Chain, Place } from './ports';

/*
 * The guard's chain is the page's list of nodes, asked the way the page asks it: when the first node is down the
 * next one answers, and a guarded link keeps working as long as one node of the list does.
 */

const PKH = new Uint8Array(20);
const HELD: Place = { sats: 1000n, token: false };

type Kind = 'ok' | 'unknown' | 'throws' | 'hangs';
/** A node that behaves one way, and counts how often it was asked. */
function node(kind: Kind): Chain & { asked: number; kind: Kind } {
    const n = {
        asked: 0,
        kind,
        say<T>(v: T): Promise<T | 'unknown'> {
            n.asked++;
            if (n.kind === 'ok') return Promise.resolve(v);
            if (n.kind === 'unknown') return Promise.resolve('unknown' as const);
            if (n.kind === 'throws') return Promise.reject(new Error('down'));
            return new Promise<T>(() => undefined);
        },
        at: () => n.say(HELD),
        spentOf: () => n.say([{ pkh: PKH, spent: false }]),
    };
    return n;
}

describe('the guard asks the page\'s list of nodes and moves on from one that is down', () => {
    it('answers from the second node when the first says unknown, throws or never answers', async () => {
        for (const kind of ['unknown', 'throws', 'hangs'] as const) {
            const a = node(kind);
            const b = node('ok');
            const chain = failover([a, b], { eachMs: 20, totalMs: 200 });
            expect(await chain.at(PKH)).toEqual(HELD);
            expect(await chain.spentOf('00')).toEqual([{ pkh: PKH, spent: false }]);
            // The node that answered is asked first from then on: the dead one cost one wait, not one per call.
            expect(a.asked).toBe(1);
            expect(b.asked).toBe(2);
        }
    });

    it('comes back to a node only after the ones behind it stop answering', async () => {
        const a = node('ok');
        const b = node('ok');
        const chain = failover([a, b], { eachMs: 20, totalMs: 200 });
        await chain.at(PKH);
        expect([a.asked, b.asked]).toEqual([1, 0]);
        a.kind = 'throws';
        expect(await chain.at(PKH)).toEqual(HELD);
        a.kind = 'ok';
        b.kind = 'throws';
        expect(await chain.at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked]).toEqual([3, 2]);
    });

    it('says unknown, never empty, when no node answers, and walks a long dead list across calls', async () => {
        const nodes = [node('hangs'), node('hangs'), node('hangs'), node('ok')];
        // Two nodes fit in one call.
        const chain = failover(nodes, { eachMs: 20, totalMs: 40 });
        expect(await chain.at(PKH)).toBe('unknown');
        expect(nodes.map(n => n.asked)).toEqual([1, 1, 0, 0]);
        expect(await chain.at(PKH)).toEqual(HELD);
        expect(nodes[3]!.asked).toBe(1);
        expect(await failover([]).at(PKH)).toBe('unknown');
    });

    it('goes back to the first node of the list about a minute after it left it, and stays when it answers', async () => {
        const a = node('throws');
        const b = node('ok');
        const c = node('ok');
        let t = 1_000_000;
        const chain = failover([a, b, c], { eachMs: 20, totalMs: 200, now: () => t });
        expect(await chain.at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked, c.asked]).toEqual([1, 1, 0]);
        // The first node is back at once, and for the best part of a minute the guard does not look.
        a.kind = 'ok';
        t += HOME_MS - 1;
        expect(await chain.at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked, c.asked]).toEqual([1, 2, 0]);
        // Then it starts at the head of the list again, and stays there.
        t += 1;
        expect(await chain.spentOf('00')).toEqual([{ pkh: PKH, spent: false }]);
        expect([a.asked, b.asked, c.asked]).toEqual([2, 2, 0]);
        t += 10 * HOME_MS;
        expect(await chain.at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked, c.asked]).toEqual([3, 2, 0]);
    });

    it('a first node that stays down costs one wait in that span, not one per call', async () => {
        const a = node('throws');
        const b = node('ok');
        let t = 0;
        const chain = failover([a, b], { eachMs: 20, totalMs: 200, homeMs: 500, now: () => t });
        for (let call = 0; call < 5; call++) expect(await chain.at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked]).toEqual([1, 5]);
        t += 500;
        for (let call = 0; call < 5; call++) expect(await chain.at(PKH)).toEqual(HELD);
        // Tried once more, found down, and left alone for another span counted from that try.
        expect([a.asked, b.asked]).toEqual([2, 10]);
        t += 499;
        expect(await chain.at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked]).toEqual([2, 11]);
        t += 1;
        expect(await chain.at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked]).toEqual([3, 12]);
    });

    it('never waits longer than the whole call is given', async () => {
        const chain = failover([node('hangs'), node('hangs'), node('hangs')], { eachMs: 30, totalMs: 50 });
        const t = Date.now();
        expect(await chain.spentOf('00')).toBe('unknown');
        expect(Date.now() - t).toBeLessThan(200);
    });

    it('the dev guard makes its real chain from the page\'s own list, one node each, through the fail-over', () => {
        const src = readFileSync(new URL('../../dev/guard.ts', import.meta.url), 'utf8');
        expect(CHRONIK_HOSTS.length).toBeGreaterThan(1);
        expect(src).toContain('CHRONIK_HOSTS.map(');
        expect(src).toContain('failover(');
        // No host is named apart from the list.
        expect(src).not.toMatch(/https?:\/\/[a-z0-9.-]*chronik/i);
    });
});

describe('an answer the adapter names is asked of two nodes together and believed only on a second node\'s word', () => {
    const NONE: Place = { sats: 0n, token: false };
    const LITTLE: Place = { sats: 100n, token: false };
    const doubt = (p: Place): boolean => !p.token && BigInt(p.sats) < 546n;

    /** What a made-up node does: a place it says, or no answer of one kind, and after how long. */
    type Says = Place | 'unknown' | 'throws' | 'hangs';
    type Timed = Chain & { asked: number; askedAt: number[]; says: Says; ms: number };

    /**
     * Time that is made up: nothing waits for a real clock. `timed` makes a node that answers after its own
     * delay, `join` the fail-over over such nodes, and `run` lets time pass until a call has its answer and says
     * when that was.
     */
    function madeUp() {
        let t = 0;
        const due: { at: number; fn: () => void; on: boolean }[] = [];
        const now = (): number => t;
        const after = (ms: number, fn: () => void): (() => void) => {
            const entry = { at: t + ms, fn, on: true };
            due.push(entry);
            return () => {
                entry.on = false;
            };
        };
        const world = {
            now,
            /** How many nodes are being asked, and the most there ever were. */
            flying: 0,
            most: 0,
            timed(says: Says, ms = 0): Timed {
                const n: Timed = {
                    asked: 0,
                    askedAt: [],
                    says,
                    ms,
                    at: () => {
                        n.asked++;
                        n.askedAt.push(t);
                        world.flying++;
                        world.most = Math.max(world.most, world.flying);
                        const said = n.says;
                        return new Promise<Place | 'unknown'>((done, fail) => {
                            if (said === 'hangs') return;
                            after(n.ms, () => {
                                world.flying--;
                                if (said === 'throws') fail(new Error('down'));
                                else done(said);
                            });
                        });
                    },
                    spentOf: () => {
                        n.asked++;
                        n.askedAt.push(t);
                        return new Promise(done => after(n.ms, () => done(n.says === NONE ? 'unknown' : [{ pkh: PKH, spent: false }])));
                    },
                };
                return n;
            },
            join(nodes: readonly Chain[], options: FailoverOptions = {}): Chain {
                return failover(nodes, { doubt, now, after, ...options });
            },
            async run<T>(call: Promise<T>): Promise<{ said: T; at: number }> {
                let ended: { said: T } | null = null;
                void call.then(said => (ended = { said }));
                for (;;) {
                    for (let i = 0; i < 20; i++) await Promise.resolve();
                    if (ended !== null) return { said: (ended as { said: T }).said, at: t };
                    const next = due.filter(e => e.on).sort((a, b) => a.at - b.at)[0];
                    if (next === undefined) throw new Error('the call waits for nothing that will come');
                    t = next.at;
                    next.on = false;
                    next.fn();
                }
            },
        };
        return world;
    }

    it('gives a gift as soon as either node says so, without waiting for the slower one', async () => {
        const w = madeUp();
        const nodes = [w.timed(NONE, 1500), w.timed(HELD, 200), w.timed(HELD)];
        expect(await w.run(w.join(nodes).at(PKH))).toEqual({ said: HELD, at: 200 });
        // Both were asked from the start, and no third.
        expect(nodes.map(n => n.askedAt)).toEqual([[0], [0], []]);
        // The same when the other never answers, and when the node asked first is the faster one.
        const v = madeUp();
        expect(await v.run(v.join([v.timed(HELD, 200), v.timed('hangs')]).at(PKH))).toEqual({ said: HELD, at: 200 });
        const u = madeUp();
        expect(await u.run(u.join([u.timed('hangs'), u.timed(HELD, 300)]).at(PKH))).toEqual({ said: HELD, at: 300 });
    });

    it('gives a named answer when both say one, after the slower of the two and not after both in turn', async () => {
        const w = madeUp();
        const nodes = [w.timed(NONE, 1500), w.timed(LITTLE, 300), w.timed(HELD)];
        // The answer given is the one that came first.
        expect(await w.run(w.join(nodes).at(PKH))).toEqual({ said: LITTLE, at: 1500 });
        expect(nodes.map(n => n.asked)).toEqual([1, 1, 0]);
        // A node that takes longer than one asked alone is given still has its word heard: the two wait side by side.
        expect(PAIR_MS).toBeGreaterThan(1500);
        expect(PAIR_MS).toBeLessThan(TOTAL_MS);
        expect(TOTAL_MS).toBeLessThan(CHAIN_MS);
    });

    it('asks the next node when one of the two does not answer, and thinks no worse of the one that did', async () => {
        for (const [kind, askedAt, at] of [
            ['unknown', 100, 400],
            ['throws', 100, 400],
            ['hangs', 2000, 2300],
        ] as const) {
            const w = madeUp();
            const memory = failoverMemory();
            const nodes = [w.timed(NONE, 200), w.timed(kind, 100), w.timed(NONE, 300), w.timed(HELD)];
            const chain = w.join(nodes, { memory });
            expect(await w.run(chain.at(PKH))).toEqual({ said: NONE, at });
            // The third is asked when the second is given up, not before; a fourth never.
            expect(nodes.map(n => n.askedAt)).toEqual([[0], [0], [askedAt], []]);
            expect(memory).toEqual(failoverMemory());
        }
    });

    it('gives the gift when one node says none and another says a gift, whichever comes first', async () => {
        const w = madeUp();
        expect(await w.run(w.join([w.timed(NONE, 100), w.timed(HELD, 500)]).at(PKH))).toEqual({ said: HELD, at: 500 });
        const v = madeUp();
        expect(await v.run(v.join([v.timed(HELD, 500), v.timed(NONE, 100)]).at(PKH))).toEqual({ said: HELD, at: 500 });
        // Also from a node asked in the place of one that did not answer.
        const u = madeUp();
        const nodes = [u.timed(NONE, 100), u.timed('throws', 200), u.timed(HELD, 300)];
        expect(await u.run(u.join(nodes).at(PKH))).toEqual({ said: HELD, at: 500 });
    });

    it('says unknown, never the named answer, when no second node answers', async () => {
        const w = madeUp();
        const nodes = [w.timed(NONE, 100), w.timed('throws', 100), w.timed('unknown', 100)];
        expect((await w.run(w.join(nodes).at(PKH))).said).toBe('unknown');
        expect(nodes.map(n => n.asked)).toEqual([1, 1, 1]);
        // With one node alone there is never a second word; a gift is still taken from it.
        const v = madeUp();
        expect((await v.run(v.join([v.timed(NONE)]).at(PKH))).said).toBe('unknown');
        expect((await v.run(v.join([v.timed(HELD)]).at(PKH))).said).toEqual(HELD);
        // And with one node alone left answering.
        const u = madeUp();
        const lone = [u.timed('throws', 50), u.timed(NONE, 100), u.timed('hangs')];
        expect(await u.run(u.join(lone).at(PKH))).toEqual({ said: 'unknown', at: 50 + PAIR_MS });
        // No node at all.
        expect(await failover([], { doubt }).at(PKH)).toBe('unknown');
    });

    it('says unknown when no node answers, and starts the next call past the ones that did not', async () => {
        const w = madeUp();
        const memory = failoverMemory();
        const nodes = [w.timed('throws', 100), w.timed('unknown', 50), w.timed('throws', 100), w.timed(NONE, 100), w.timed(NONE, 100)];
        const chain = w.join(nodes.slice(0, 3), { memory });
        expect((await w.run(chain.at(PKH))).said).toBe('unknown');
        expect(nodes.map(n => n.asked)).toEqual([1, 1, 1, 0, 0]);
        // Over the whole list the same failures lead to the two that answer, and the next call starts there.
        const all = failoverMemory();
        expect((await w.run(w.join(nodes, { memory: all }).at(PKH))).said).toEqual(NONE);
        expect(all.first).toBe(3);
        expect((await w.run(w.join(nodes, { memory: all }).at(PKH))).said).toEqual(NONE);
        expect(nodes.map(n => n.asked)).toEqual([2, 2, 2, 2, 2]);
    });

    it('moves the node asked first only when that node did not answer', async () => {
        // Only slower than its neighbour: it stays.
        const w = madeUp();
        const stays = failoverMemory();
        expect((await w.run(w.join([w.timed(NONE, 1500), w.timed(NONE, 100)], { memory: stays }).at(PKH))).said).toEqual(NONE);
        expect(stays.first).toBe(0);
        // It did not answer and its neighbour did: the neighbour is asked first from then on.
        const v = madeUp();
        const moves = failoverMemory();
        const nodes = [v.timed('hangs'), v.timed(NONE, 100), v.timed(NONE, 100)];
        expect(await v.run(v.join(nodes, { memory: moves }).at(PKH))).toEqual({ said: NONE, at: PAIR_MS + 100 });
        expect(moves.first).toBe(1);
        expect((await v.run(v.join(nodes, { memory: moves }).at(PKH))).said).toEqual(NONE);
        expect(nodes.map(n => n.asked)).toEqual([1, 2, 2]);
        // It failed after its neighbour had: the next call starts past both.
        const u = madeUp();
        const past = failoverMemory();
        const down = [u.timed('throws', 200), u.timed('throws', 100), u.timed(HELD, 100)];
        expect((await u.run(u.join(down, { memory: past }).at(PKH))).said).toEqual(HELD);
        expect(past.first).toBe(2);
    });

    it('ends with unknown, not with the named answer, when no more nodes may be asked part of the way', async () => {
        // Room for two questions: the second node fails and no third may be asked.
        const w = madeUp();
        const memory = failoverMemory();
        let left = 2;
        const nodes = [w.timed(NONE, 100), w.timed('throws', 200), w.timed(NONE, 100)];
        const counted = nodes.map(n => ({ ...n, at: (pkh: Uint8Array) => (left--, n.at(pkh)) }));
        expect(await w.run(w.join(counted, { memory, open: () => left > 0 }).at(PKH))).toEqual({ said: 'unknown', at: 200 });
        expect(nodes.map(n => n.asked)).toEqual([1, 1, 0]);
        expect(memory).toEqual(failoverMemory());
        // Room for one: one node is asked, its named answer is not given, a gift is.
        for (const [says, said] of [
            [NONE, 'unknown'],
            [HELD, HELD],
        ] as const) {
            const v = madeUp();
            let one = 1;
            const pair = [v.timed(says, 100), v.timed(NONE, 100)];
            const only = pair.map(n => ({ ...n, at: (pkh: Uint8Array) => (one--, n.at(pkh)) }));
            expect((await v.run(v.join(only, { open: () => one > 0 }).at(PKH))).said).toEqual(said);
            expect(pair.map(n => n.asked)).toEqual([1, 0]);
        }
    });

    it('never has more than two nodes being asked', async () => {
        const w = madeUp();
        const nodes = [w.timed('throws', 300), w.timed('unknown', 100), w.timed('throws', 50), w.timed(NONE, 400), w.timed('unknown', 10), w.timed(NONE, 20)];
        expect((await w.run(w.join(nodes).at(PKH))).said).toEqual(NONE);
        expect(nodes.map(n => n.asked)).toEqual([1, 1, 1, 1, 1, 1]);
        expect(w.most).toBe(2);
        // And one only, once the first word is there.
        const v = madeUp();
        const calm = [v.timed(NONE, 10), v.timed('throws', 20), v.timed('throws', 30), v.timed(NONE, 40)];
        expect((await v.run(v.join(calm).at(PKH))).said).toEqual(NONE);
        expect(calm.map(n => n.askedAt)).toEqual([[0], [0], [20], [50]]);
        expect(v.most).toBe(2);
    });

    it('fits everything into the time of one call', async () => {
        // The second word would come from nodes that never answer: the call ends when its time does.
        const w = madeUp();
        const nodes = [w.timed(NONE, 100), w.timed('hangs'), w.timed('hangs'), w.timed(NONE)];
        expect(await w.run(w.join(nodes).at(PKH))).toEqual({ said: 'unknown', at: TOTAL_MS });
        expect(nodes.map(n => n.askedAt)).toEqual([[0], [0], [PAIR_MS], []]);
        // Two that never answer: both are given up together, and the two after them still fit.
        const v = madeUp();
        const slow = [v.timed('hangs'), v.timed('hangs'), v.timed(NONE, 100), v.timed(NONE, 300)];
        expect(await v.run(v.join(slow).at(PKH))).toEqual({ said: NONE, at: PAIR_MS + 300 });
    });

    it('asks about a transaction one node at a time, and no second word', async () => {
        const w = madeUp();
        const nodes = [w.timed(HELD, 100), w.timed(HELD, 100)];
        const chain = w.join(nodes);
        expect(await w.run(chain.spentOf('00'))).toEqual({ said: [{ pkh: PKH, spent: false }], at: 100 });
        expect(nodes.map(n => n.asked)).toEqual([1, 0]);
        // A node that does not have it is left for the next, after it answered and not beside it.
        const v = madeUp();
        const behind = [v.timed(NONE, 100), v.timed(HELD, 100)];
        expect(await v.run(v.join(behind).spentOf('00'))).toEqual({ said: [{ pkh: PKH, spent: false }], at: 200 });
        expect(behind.map(n => n.askedAt)).toEqual([[0], [100]]);
    });
});

describe('what the adapter gives the fail-over', () => {
    it('keeps the node asked first where the adapter says, so that a new join starts where the last one stood', async () => {
        const memory = failoverMemory();
        const a = node('throws');
        const b = node('ok');
        expect(await failover([a, b], { eachMs: 20, totalMs: 200, memory }).at(PKH)).toEqual(HELD);
        expect(memory.first).toBe(1);
        expect(await failover([a, b], { eachMs: 20, totalMs: 200, memory }).at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked]).toEqual([1, 2]);
    });

    it('asks no node once the adapter says no more may be asked, and thinks no worse of any', async () => {
        const memory = failoverMemory();
        const a = node('ok');
        const b = node('ok');
        let open = true;
        const chain = failover([a, b], { eachMs: 20, totalMs: 200, memory, open: () => open });
        expect(await chain.at(PKH)).toEqual(HELD);
        open = false;
        expect(await chain.at(PKH)).toBe('unknown');
        expect(await chain.spentOf('00')).toBe('unknown');
        expect([a.asked, b.asked]).toEqual([1, 0]);
        expect(memory.first).toBe(0);
        open = true;
        expect(await chain.at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked]).toEqual([2, 0]);
    });
});
