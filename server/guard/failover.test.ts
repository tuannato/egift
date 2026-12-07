// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CHRONIK_HOSTS } from '../../src/core/chain/chronik';
import { EACH_MS, HOME_MS, TOTAL_MS, failover, failoverMemory } from './failover';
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
            const chain = failover(nodes, { eachMs: 20, totalMs: 200, memory });
            expect(await chain.at(PKH)).toEqual(first);
            expect(await chain.at(PKH)).toEqual(first);
            expect(nodes.map(n => n.asked)).toEqual([2, 0]);
            expect(memory).toEqual(failoverMemory());
        }
    });

    it('asks the next node only when one does not answer, and takes that node\'s answer', async () => {
        for (const kind of ['unknown', 'throws', 'hangs'] as const) {
            const nodes = [placed(HELD, kind), placed(NONE), placed(HELD)];
            const chain = failover(nodes, { eachMs: 20, totalMs: 200 });
            expect(await chain.at(PKH)).toEqual(NONE);
            expect(nodes.map(n => n.asked)).toEqual([1, 1, 0]);
            // The node that answered is asked first from then on.
            expect(await chain.at(PKH)).toEqual(NONE);
            expect(nodes.map(n => n.asked)).toEqual([1, 2, 0]);
        }
        // No node answers: unknown, never "nothing here".
        const dead = [placed(NONE, 'throws'), placed(NONE, 'unknown')];
        expect(await failover(dead, { eachMs: 20, totalMs: 200 }).at(PKH)).toBe('unknown');
        // One node alone is enough.
        expect(await failover([placed(NONE)], { eachMs: 20, totalMs: 200 }).at(PKH)).toEqual(NONE);
    });

    it('asks about a transaction the same way', async () => {
        const nodes = [placed(NONE), placed(NONE)];
        const chain = failover(nodes, { eachMs: 20, totalMs: 200 });
        expect(await chain.spentOf('00')).toEqual([{ pkh: PKH, spent: false }]);
        expect(nodes.map(n => n.asked)).toEqual([1, 0]);
    });

    it('a whole call ends before the guard stops waiting for the chain', () => {
        expect(EACH_MS).toBeLessThan(TOTAL_MS);
        expect(TOTAL_MS).toBeLessThan(CHAIN_MS);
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
