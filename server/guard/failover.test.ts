// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CHRONIK_HOSTS } from '../../src/core/chain/chronik';
import { FLYING_MOST, HOME_MS, STEP_MS, TOTAL_MS, failover, failoverMemory } from './failover';
import type { FailoverOptions } from './failover';
import { CHAIN_MS } from './guard';
import type { Chain, Place } from './ports';

/*
 * The guard's chain is the page's list of nodes: when the first node is down or slow the next one answers, and
 * a guarded link keeps working as long as one node of the list does.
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
            const chain = failover([a, b], { stepMs: 20, totalMs: 200 });
            expect(await chain.at(PKH)).toEqual(HELD);
            expect(await chain.spentOf('00')).toEqual([{ pkh: PKH, spent: false }]);
            // The node that answered is asked first from then on: the dead one cost one step, not one per call.
            expect(a.asked).toBe(1);
            expect(b.asked).toBe(2);
        }
    });

    it('comes back to a node only after the ones behind it stop answering', async () => {
        const a = node('ok');
        const b = node('ok');
        const chain = failover([a, b], { stepMs: 20, totalMs: 200 });
        await chain.at(PKH);
        expect([a.asked, b.asked]).toEqual([1, 0]);
        a.kind = 'throws';
        expect(await chain.at(PKH)).toEqual(HELD);
        a.kind = 'ok';
        b.kind = 'throws';
        expect(await chain.at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked]).toEqual([3, 2]);
    });

    it('says unknown, never empty, when no node answers', async () => {
        const nodes = [node('throws'), node('unknown'), node('throws')];
        expect(await failover(nodes).at(PKH)).toBe('unknown');
        expect(await failover(nodes).spentOf('00')).toBe('unknown');
        expect(nodes.map(n => n.asked)).toEqual([2, 2, 2]);
        expect(await failover([]).at(PKH)).toBe('unknown');
    });

    it('goes back to the first node of the list about a minute after it left it, and stays when it answers', async () => {
        const a = node('throws');
        const b = node('ok');
        const c = node('ok');
        let t = 1_000_000;
        const chain = failover([a, b, c], { stepMs: 20, totalMs: 200, now: () => t });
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

    it('a first node that stays down costs one try in that span, not one per call', async () => {
        const a = node('throws');
        const b = node('ok');
        let t = 0;
        const chain = failover([a, b], { stepMs: 20, totalMs: 200, homeMs: 500, now: () => t });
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
        const chain = failover([node('hangs'), node('hangs'), node('hangs')], { stepMs: 30, totalMs: 50 });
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

describe('a place is one node\'s answer, as a transaction is', () => {
    const NONE: Place = { sats: 0n, token: false };
    /** A node that says what it is given of a place, or behaves as `kind` says. */
    function placed(place: Place, kind: Kind = 'ok'): Chain & { asked: number; kind: Kind; place: Place } {
        const n = Object.assign(node(kind), { place });
        n.at = () => {
            n.asked++;
            if (n.kind === 'ok') return Promise.resolve(n.place);
            if (n.kind === 'unknown') return Promise.resolve('unknown' as const);
            if (n.kind === 'throws') return Promise.reject(new Error('down'));
            return new Promise<Place>(() => undefined);
        };
        return n;
    }

    it('gives what the node asked first says, a gift or none, and asks no other', async () => {
        for (const [first, other] of [
            [HELD, NONE],
            [NONE, HELD],
            [NONE, NONE],
        ] as const) {
            const nodes = [placed(first), placed(other)];
            const memory = failoverMemory();
            const chain = failover(nodes, { stepMs: 20, totalMs: 200, memory });
            expect(await chain.at(PKH)).toEqual(first);
            expect(await chain.at(PKH)).toEqual(first);
            expect(nodes.map(n => n.asked)).toEqual([2, 0]);
            expect(memory).toEqual(failoverMemory());
        }
    });

    it('asks the next node only when one does not answer, and takes that node\'s answer', async () => {
        for (const kind of ['unknown', 'throws', 'hangs'] as const) {
            const nodes = [placed(HELD, kind), placed(NONE), placed(HELD)];
            const chain = failover(nodes, { stepMs: 20, totalMs: 200 });
            expect(await chain.at(PKH)).toEqual(NONE);
            expect(nodes.map(n => n.asked)).toEqual([1, 1, 0]);
            // The node that answered is asked first from then on.
            expect(await chain.at(PKH)).toEqual(NONE);
            expect(nodes.map(n => n.asked)).toEqual([1, 2, 0]);
        }
        // No node answers: unknown, never "nothing here".
        const dead = [placed(NONE, 'throws'), placed(NONE, 'unknown')];
        expect(await failover(dead, { stepMs: 20, totalMs: 200 }).at(PKH)).toBe('unknown');
        // One node alone is enough.
        expect(await failover([placed(NONE)], { stepMs: 20, totalMs: 200 }).at(PKH)).toEqual(NONE);
    });

    it('asks about a transaction the same way', async () => {
        const nodes = [placed(NONE), placed(NONE)];
        const chain = failover(nodes, { stepMs: 20, totalMs: 200 });
        expect(await chain.spentOf('00')).toEqual([{ pkh: PKH, spent: false }]);
        expect(nodes.map(n => n.asked)).toEqual([1, 0]);
    });

    it('a whole call ends before the guard stops waiting for the chain', () => {
        expect([STEP_MS, TOTAL_MS, CHAIN_MS]).toEqual([2000, 4000, 4500]);
        expect(TOTAL_MS).toBeLessThan(CHAIN_MS);
        // A node asked beside one that hangs has time for an answer of its own.
        expect(TOTAL_MS - STEP_MS).toBeGreaterThanOrEqual(2000);
    });
});

describe('a node that is slow is not given up: the next is asked beside it, and the first answer is taken', () => {
    const OTHER: Place = { sats: 2000n, token: false };
    const TX = [{ pkh: PKH, spent: false }];
    /** A step and a whole call for these tests, which are about how nodes are asked and not about the numbers shipped. */
    const STEP = 500;
    const TOTAL = 2600;

    /** What a made-up node does: a place it says, or no answer of one kind; and after how long. */
    type Says = Place | 'unknown' | 'throws' | 'hangs';
    type Timed = Chain & { askedAt: number[]; says: Says; ms: number };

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
        const flush = async (): Promise<void> => {
            for (let i = 0; i < 20; i++) await Promise.resolve();
        };
        const world = {
            now,
            /** How many nodes are being asked, and the most there ever were. */
            flying: 0,
            most: 0,
            timed(says: Says, ms = 0): Timed {
                const answer = <T>(good: (said: Place) => T | 'unknown'): Promise<T | 'unknown'> => {
                    n.askedAt.push(t);
                    world.flying++;
                    world.most = Math.max(world.most, world.flying);
                    const said = n.says;
                    return new Promise((done, fail) => {
                        if (said === 'hangs') return;
                        after(n.ms, () => {
                            world.flying--;
                            if (said === 'throws') fail(new Error('down'));
                            else done(said === 'unknown' ? 'unknown' : good(said));
                        });
                    });
                };
                const n: Timed = { askedAt: [], says, ms, at: () => answer(said => said), spentOf: () => answer(() => TX) };
                return n;
            },
            join(nodes: readonly Chain[], options: FailoverOptions = {}): Chain {
                return failover(nodes, { now, after, stepMs: STEP, totalMs: TOTAL, ...options });
            },
            async run<T>(call: Promise<T>): Promise<{ said: T; at: number }> {
                let ended: { said: T } | null = null;
                void call.then(said => (ended = { said }));
                for (;;) {
                    await flush();
                    if (ended !== null) return { said: (ended as { said: T }).said, at: t };
                    const next = due.filter(e => e.on).sort((a, b) => a.at - b.at)[0];
                    if (next === undefined) throw new Error('the call waits for nothing that will come');
                    t = next.at;
                    next.on = false;
                    next.fn();
                }
            },
            /** Lets everything still waited for happen. */
            async rest(): Promise<void> {
                for (;;) {
                    await flush();
                    const next = due.filter(e => e.on).sort((a, b) => a.at - b.at)[0];
                    if (next === undefined) return;
                    t = next.at;
                    next.on = false;
                    next.fn();
                }
            },
        };
        return world;
    }

    it('asks one node only when the node asked first answers within a step', async () => {
        const w = madeUp();
        const memory = failoverMemory();
        const nodes = [w.timed(HELD, STEP - 1), w.timed(OTHER, 10), w.timed(OTHER, 10)];
        const chain = w.join(nodes, { memory });
        expect(await w.run(chain.at(PKH))).toEqual({ said: HELD, at: STEP - 1 });
        expect(await w.run(chain.spentOf('00'))).toEqual({ said: TX, at: 2 * (STEP - 1) });
        expect(nodes.map(n => n.askedAt.length)).toEqual([2, 0, 0]);
        expect(memory).toEqual(failoverMemory());
        // Nothing is left waiting once the answer is given.
        await w.rest();
        expect(nodes.map(n => n.askedAt.length)).toEqual([2, 0, 0]);
    });

    it('asks the next node beside one that is slow, takes the answer that comes first and drops the late one', async () => {
        const w = madeUp();
        const memory = failoverMemory();
        const nodes = [w.timed(HELD, 900), w.timed(OTHER, 100), w.timed(HELD, 10)];
        const chain = w.join(nodes, { memory });
        // The second is asked a step after the first, and answers before it.
        expect(await w.run(chain.at(PKH))).toEqual({ said: OTHER, at: STEP + 100 });
        expect(nodes.map(n => n.askedAt)).toEqual([[0], [STEP], []]);
        // The node whose answer was taken is asked first from then on.
        expect(memory.first).toBe(1);
        // The first node's own answer comes later and changes nothing.
        await w.rest();
        expect(memory.first).toBe(1);
        expect(await w.run(chain.at(PKH))).toEqual({ said: OTHER, at: 900 + 100 });
        expect(nodes.map(n => n.askedAt.length)).toEqual([1, 2, 0]);
    });

    it('takes the first node\'s own answer when it comes before the others\', however long it took', async () => {
        const w = madeUp();
        const memory = failoverMemory();
        const nodes = [w.timed(HELD, 1500), w.timed(OTHER, 1500), w.timed(OTHER, 1500), w.timed(OTHER, 10)];
        // One more node every step, and nobody is given up: the earliest answer is the first node's.
        expect(await w.run(w.join(nodes, { memory }).at(PKH))).toEqual({ said: HELD, at: 1500 });
        expect(nodes.map(n => n.askedAt)).toEqual([[0], [STEP], [2 * STEP], []]);
        expect(memory).toEqual(failoverMemory());
    });

    it('moves on from a node that never answers, and asks the one that did first from then on', async () => {
        const w = madeUp();
        const memory = failoverMemory();
        const nodes = [w.timed('hangs'), w.timed(HELD, 400)];
        const chain = w.join(nodes, { memory });
        expect(await w.run(chain.at(PKH))).toEqual({ said: HELD, at: STEP + 400 });
        expect(memory.first).toBe(1);
        expect((await w.run(chain.at(PKH))).said).toEqual(HELD);
        expect(nodes.map(n => n.askedAt.length)).toEqual([1, 2]);
    });

    it('asks the next node at once, not a step later, when one says unknown or fails', async () => {
        for (const kind of ['unknown', 'throws'] as const) {
            const w = madeUp();
            const memory = failoverMemory();
            const nodes = [w.timed(kind, 50), w.timed(kind, 30), w.timed(HELD, 100), w.timed(OTHER, 10)];
            expect(await w.run(w.join(nodes, { memory }).at(PKH))).toEqual({ said: HELD, at: 180 });
            expect(nodes.map(n => n.askedAt)).toEqual([[0], [50], [80], []]);
            expect(memory.first).toBe(2);
        }
        // All of them: unknown as soon as the last has said so, without a step's wait anywhere.
        const v = madeUp();
        const dead = [v.timed('throws', 10), v.timed('unknown', 10), v.timed('throws', 10), v.timed('unknown', 10), v.timed('throws', 10), v.timed('unknown', 10)];
        expect(await v.run(v.join(dead).at(PKH))).toEqual({ said: 'unknown', at: 60 });
        expect(dead.map(n => n.askedAt)).toEqual([[0], [10], [20], [30], [40], [50]]);
    });

    it('says unknown when the whole call\'s time is over, and starts the next call at the first node it did not get to', async () => {
        const w = madeUp();
        const memory = failoverMemory();
        const nodes = [w.timed('hangs'), w.timed('hangs'), w.timed('hangs'), w.timed('hangs'), w.timed(HELD, 100), w.timed(OTHER, 100)];
        const chain = w.join(nodes, { memory });
        expect(await w.run(chain.at(PKH))).toEqual({ said: 'unknown', at: TOTAL });
        expect(nodes.map(n => n.askedAt.length)).toEqual([1, 1, 1, 0, 0, 0]);
        expect(memory.first).toBe(3);
        // A long dead stretch of the list is walked across calls.
        expect(await w.run(chain.at(PKH))).toEqual({ said: HELD, at: TOTAL + STEP + 100 });
        expect(memory.first).toBe(4);
        // A node that answers too late for the call is not heard, and no node of a list asked whole is moved past.
        const v = madeUp();
        const late = failoverMemory();
        expect(await v.run(v.join([v.timed(HELD, TOTAL + 1), v.timed('hangs')], { memory: late }).spentOf('00'))).toEqual({ said: 'unknown', at: TOTAL });
        await v.rest();
        expect(late).toEqual(failoverMemory());
    });

    it('never has more than three nodes being asked', async () => {
        expect(FLYING_MOST).toBe(3);
        const w = madeUp();
        const nodes = [w.timed('hangs'), w.timed('hangs'), w.timed('throws', 1200), w.timed(HELD, 100), w.timed(OTHER, 10)];
        // The fourth is asked when the third has failed, not at its step: three were being asked until then.
        expect(await w.run(w.join(nodes).at(PKH))).toEqual({ said: HELD, at: 2 * STEP + 1200 + 100 });
        expect(nodes.map(n => n.askedAt)).toEqual([[0], [STEP], [2 * STEP], [2 * STEP + 1200], []]);
        expect(w.most).toBe(3);
    });

    it('asks no further node once the adapter says no more may be asked, and never makes an answer of that', async () => {
        // Room for one question. The node asked is slow: it is waited for, alone, and its answer is taken.
        const w = madeUp();
        let left = 1;
        const nodes = [w.timed(HELD, 900), w.timed(OTHER, 10)];
        const counted = nodes.map(n => ({ ...n, at: (pkh: Uint8Array) => (left--, n.at(pkh)) }));
        expect(await w.run(w.join(counted, { open: () => left > 0 }).at(PKH))).toEqual({ said: HELD, at: 900 });
        expect(nodes.map(n => n.askedAt.length)).toEqual([1, 0]);
        // The node asked fails: unknown at once, since no other may be asked.
        const v = madeUp();
        let one = 1;
        const failing = [v.timed('throws', 40), v.timed(HELD, 10)];
        const only = failing.map(n => ({ ...n, at: (pkh: Uint8Array) => (one--, n.at(pkh)) }));
        expect(await v.run(v.join(only, { open: () => one > 0 }).at(PKH))).toEqual({ said: 'unknown', at: 40 });
        expect(failing.map(n => n.askedAt.length)).toEqual([1, 0]);
        // The node asked never answers: unknown when the call's time is over.
        const u = madeUp();
        let once = 1;
        const silent = [u.timed('hangs'), u.timed(HELD, 10)];
        const single = silent.map(n => ({ ...n, at: (pkh: Uint8Array) => (once--, n.at(pkh)) }));
        expect(await u.run(u.join(single, { open: () => once > 0 }).at(PKH))).toEqual({ said: 'unknown', at: TOTAL });
        expect(silent.map(n => n.askedAt.length)).toEqual([1, 0]);
    });

    it('asks about a transaction the same way: a node that does not have it is left for the next at once', async () => {
        const w = madeUp();
        const memory = failoverMemory();
        // A node without the transaction says 'unknown' of it.
        const nodes = [w.timed('unknown', 80), w.timed(HELD, 900), w.timed(HELD, 100)];
        const chain = w.join(nodes, { memory });
        expect(await w.run(chain.spentOf('00'))).toEqual({ said: TX, at: 80 + STEP + 100 });
        expect(nodes.map(n => n.askedAt)).toEqual([[0], [80], [80 + STEP]]);
        expect(memory.first).toBe(2);
    });

    it('with the numbers as shipped, asks one node only unless it hangs, and then exactly one more, which has two seconds', async () => {
        expect([STEP_MS, TOTAL_MS]).toEqual([2000, 4000]);
        const shipped = { stepMs: undefined, totalMs: undefined };
        // A node that answers within two seconds is the only one asked.
        const w = madeUp();
        const memory = failoverMemory();
        const nodes = [w.timed(HELD, 1999), w.timed(OTHER, 10), w.timed(OTHER, 10)];
        expect(await w.run(w.join(nodes, { ...shipped, memory }).at(PKH))).toEqual({ said: HELD, at: 1999 });
        expect(nodes.map(n => n.askedAt)).toEqual([[0], [], []]);
        expect(memory).toEqual(failoverMemory());
        // A node that hangs brings in one more at two seconds; its answer is taken up to the call's end.
        const v = madeUp();
        const hung = [v.timed('hangs'), v.timed(OTHER, 1999), v.timed(HELD, 10)];
        expect(await v.run(v.join(hung, shipped).at(PKH))).toEqual({ said: OTHER, at: 3999 });
        expect(hung.map(n => n.askedAt)).toEqual([[0], [2000], []]);
        // One that needs the two seconds and more is not heard: unknown at four seconds. The third node's step
        // falls on the call's end, and it is not asked: time alone never brings in a third within one call.
        const u = madeUp();
        const late = [u.timed('hangs'), u.timed(OTHER, 2001), u.timed(HELD, 10)];
        expect(await u.run(u.join(late, shipped).at(PKH))).toEqual({ said: 'unknown', at: 4000 });
        expect(late.map(n => n.askedAt)).toEqual([[0], [2000], []]);
        expect(u.most).toBe(2);
    });
});

describe('what the adapter gives the fail-over', () => {
    it('keeps the node asked first where the adapter says, so that a new join starts where the last one stood', async () => {
        const memory = failoverMemory();
        const a = node('throws');
        const b = node('ok');
        expect(await failover([a, b], { stepMs: 20, totalMs: 200, memory }).at(PKH)).toEqual(HELD);
        expect(memory.first).toBe(1);
        expect(await failover([a, b], { stepMs: 20, totalMs: 200, memory }).at(PKH)).toEqual(HELD);
        expect([a.asked, b.asked]).toEqual([1, 2]);
    });

    it('asks no node once the adapter says no more may be asked, and thinks no worse of any', async () => {
        const memory = failoverMemory();
        const a = node('ok');
        const b = node('ok');
        let open = true;
        const chain = failover([a, b], { stepMs: 20, totalMs: 200, memory, open: () => open });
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
