// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CHRONIK_HOSTS } from '../../src/core/chain/chronik';
import { HOME_MS, failover, failoverMemory } from './failover';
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

describe('an answer the adapter names is believed only on a second node\'s word', () => {
    const NONE: Place = { sats: 0n, token: false };
    const doubt = (p: Place): boolean => !p.token && BigInt(p.sats) < 546n;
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

    it('gives an answer that is not named on one node\'s word, as before', async () => {
        const nodes = [placed(HELD), placed(NONE)];
        const chain = failover(nodes, { eachMs: 20, totalMs: 200, doubt });
        expect(await chain.at(PKH)).toEqual(HELD);
        expect(nodes.map(n => n.asked)).toEqual([1, 0]);
    });

    it('gives a named answer when the next node says the same', async () => {
        const nodes = [placed(NONE), placed({ sats: 100n, token: false }), placed(HELD)];
        const chain = failover(nodes, { eachMs: 20, totalMs: 200, doubt });
        // The first node's own answer is the one given.
        expect(await chain.at(PKH)).toEqual(NONE);
        expect(nodes.map(n => n.asked)).toEqual([1, 1, 0]);
        // The node asked first stays the one that answered first.
        expect(await chain.at(PKH)).toEqual(NONE);
        expect(nodes.map(n => n.asked)).toEqual([2, 2, 0]);
    });

    it('says unknown when the two differ, for as long as they do, and goes on asking the same node first', async () => {
        const nodes = [placed(NONE), placed(HELD), placed(HELD)];
        const memory = failoverMemory();
        const chain = failover(nodes, { eachMs: 20, totalMs: 200, doubt, memory });
        expect(await chain.at(PKH)).toBe('unknown');
        expect(nodes.map(n => n.asked)).toEqual([1, 1, 0]);
        expect(memory).toEqual(failoverMemory());
        expect(await chain.at(PKH)).toBe('unknown');
        expect(nodes.map(n => n.asked)).toEqual([2, 2, 0]);
        // Once they agree, the answer is given.
        nodes[0]!.place = HELD;
        expect(await chain.at(PKH)).toEqual(HELD);
        expect(nodes.map(n => n.asked)).toEqual([3, 2, 0]);
    });

    it('asks on past a node that does not answer for the second word, and thinks no worse of the first', async () => {
        for (const kind of ['unknown', 'throws', 'hangs'] as const) {
            const nodes = [placed(NONE), placed(NONE, kind), placed(NONE)];
            const chain = failover(nodes, { eachMs: 20, totalMs: 200, doubt });
            expect(await chain.at(PKH)).toEqual(NONE);
            expect(nodes.map(n => n.asked)).toEqual([1, 1, 1]);
            // The first node answered and is still asked first.
            nodes[0]!.place = HELD;
            expect(await chain.at(PKH)).toEqual(HELD);
            expect(nodes.map(n => n.asked)).toEqual([2, 1, 1]);
        }
    });

    it('says unknown, never the named answer, when no second node answers', async () => {
        const nodes = [placed(NONE), placed(NONE, 'throws'), placed(NONE, 'unknown')];
        const chain = failover(nodes, { eachMs: 20, totalMs: 200, doubt });
        expect(await chain.at(PKH)).toBe('unknown');
        expect(nodes.map(n => n.asked)).toEqual([1, 1, 1]);
        // With one node alone there is never a second word.
        expect(await failover([placed(NONE)], { eachMs: 20, totalMs: 200, doubt }).at(PKH)).toBe('unknown');
        expect(await failover([placed(HELD)], { eachMs: 20, totalMs: 200, doubt }).at(PKH)).toEqual(HELD);
        // And with one node alone left answering.
        const lone = [placed(NONE, 'throws'), placed(NONE), placed(NONE, 'hangs')];
        expect(await failover(lone, { eachMs: 20, totalMs: 200, doubt }).at(PKH)).toBe('unknown');
    });

    it('fits both words into the time of one call', async () => {
        // The second word would come from a node that never answers: the call ends when its time does.
        const nodes = [placed(NONE), placed(NONE, 'hangs'), placed(NONE, 'hangs'), placed(NONE)];
        const chain = failover(nodes, { eachMs: 30, totalMs: 50, doubt });
        const t = Date.now();
        expect(await chain.at(PKH)).toBe('unknown');
        expect(Date.now() - t).toBeLessThan(200);
        expect(nodes[3]!.asked).toBe(0);
        // A first node that is down takes its wait, and the two that answer still fit.
        const slow = [placed(NONE, 'hangs'), placed(NONE), placed(NONE)];
        expect(await failover(slow, { eachMs: 30, totalMs: 100, doubt }).at(PKH)).toEqual(NONE);
    });

    it('asks no second word about a transaction', async () => {
        const nodes = [placed(NONE), placed(NONE)];
        const chain = failover(nodes, { eachMs: 20, totalMs: 200, doubt });
        expect(await chain.spentOf('00')).toEqual([{ pkh: PKH, spent: false }]);
        expect(nodes.map(n => n.asked)).toEqual([1, 0]);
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
