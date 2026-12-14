import { describe, expect, it } from 'vitest';
import { deriveKey } from '../core/keys';
import { shaRmd160 } from '../core/ecashLib';
import { b64urlEncode } from '../core/link';
import { makeGuard, type Guard } from '../../server/guard/guard';
import type { GuardDeps } from '../../server/guard/ports';
import { laterQueue, txid, world, type World } from '../../server/guard/testkit';
import { guardCall, type GuardOp, type GuardSend } from './guardClient';
import { guardNew, guardQuote, prepareGuarded } from './guardGiver';

/*
 * Registration carries proof of a gift's key, seen from the giver's page: the page says at its quote that it can sign,
 * and sends the signature with `new` only where the server's quote asked for it. Every pair of a page (this one, or one
 * from before) and a server (each state of the setting, or one from before, which reads as 'off') is walked from the
 * quote to the link taken.
 */

type Proof = 'off' | 'try' | 'must';

interface Road {
    readonly send: GuardSend;
    readonly calls: { op: string; body: string }[];
    /** The server behind the road from now on: the setting changed, or the site was put back a release. */
    to(proof: Proof): void;
}

/** A road to a guard of the world, as the host carries it: the address's word (`?own=1`) beside the body. */
function road(w: World, proof: Proof): Road {
    const guardOf = (p: Proof): Guard => {
        const q = laterQueue();
        const deps: GuardDeps = { store: w.store, marks: w.marks, entries: w.entries, chain: w.chain, clock: w.clock, random: { bytes: n => crypto.getRandomValues(new Uint8Array(n)) }, salt: w.salt, ...(p === 'off' ? {} : { proof: p, later: q.later }) };
        return makeGuard(deps);
    };
    let guard = guardOf(proof);
    const calls: { op: string; body: string }[] = [];
    return {
        calls,
        to(p) {
            guard = guardOf(p);
        },
        async send(asked, body) {
            calls.push({ op: asked, body });
            const [op, query] = asked.split('?');
            return JSON.parse(JSON.stringify(await guard.handleText(op!, body, 'giver-net', query === 'own=1' ? { own: true } : undefined))) as unknown;
        },
    };
}

/** A giver's two gifts, sealed, written and checked, as the create step makes them. */
async function prepared() {
    const m = crypto.getRandomValues(new Uint8Array(16));
    const keys = [deriveKey(m, 0), deriveKey(m, 1)];
    const a = await prepareGuarded({ m, keys, password: undefined, choice: { when: { kind: 'now' }, windowSec: 0, perNet: 2 }, link: { wrapper: 'plain' }, origin: 'https://x.test' });
    if (!('send' in a)) throw new Error('not prepared');
    return { a, places: keys.map(k => b64urlEncode(shaRmd160(k.pk))) };
}

const pay = (w: World, places: readonly string[]): void => w.chain.payWhole(txid(1), [{ pkh: null, sats: 0 }, ...places.map(pkh => ({ pkh, sats: 100_000 }))]);

/** The page from before: its quote and its `new`, as they were sent. */
const oldQuote = (send: GuardSend) => guardCall(send, 'quote' as GuardOp, JSON.stringify({ count: 2 }), a => (a.quote !== undefined ? true : undefined));

describe('this page and a server in each state', () => {
    for (const proof of ['off', 'try', 'must'] as const) {
        it(`${proof}: the link is taken; the signature is sent only where it was asked for`, async () => {
            const w = world({ paidFirst: true });
            const r = road(w, proof);
            const { a, places } = await prepared();
            const quoted = await a.send(r.send);
            if (!quoted.ok) throw new Error(JSON.stringify(quoted));
            // The quote's body is what it always was: only its address says more.
            expect(r.calls[0]!.op).toBe('quote?own=1');
            expect(JSON.parse(r.calls[0]!.body)).toEqual({ count: 2 });
            expect(quoted.made.signed?.asked).toBe(proof !== 'off');
            pay(w, places);
            expect(await guardNew(r.send, quoted.made.body, [txid(1)], undefined, quoted.made.signed)).toEqual({ ok: true, value: true });
            const sent = JSON.parse(r.calls.at(-1)!.body) as Record<string, unknown>;
            // Against 'off' the body is today's exactly: the text made once, with the payments.
            if (proof === 'off') expect(r.calls.at(-1)!.body).toBe(JSON.stringify({ ...JSON.parse(quoted.made.body), txids: [txid(1)] }));
            else expect(Object.keys(sent.own as object)).toEqual(['pub', 'sig']);
            expect(r.calls.map(c => c.op)).toEqual(['quote?own=1', 'new']);
        });
    }

    it("a server from before this page reads its quote as it always did, and is never sent a signature", async () => {
        // A server from before reads no word in the address and has no setting: it is 'off'.
        const w = world({ paidFirst: true });
        const r = road(w, 'off');
        const { a, places } = await prepared();
        const quoted = await a.send(r.send);
        if (!quoted.ok) throw new Error('refused');
        expect(quoted.made.signed?.asked).toBe(false);
        pay(w, places);
        expect(await guardNew(r.send, quoted.made.body, [txid(1)], undefined, quoted.made.signed)).toEqual({ ok: true, value: true });
        // No request more than before: one quote, one `new` with today's body.
        expect(r.calls.map(c => c.op)).toEqual(['quote?own=1', 'new']);
        expect(r.calls[1]!.body).toBe(JSON.stringify({ ...JSON.parse(quoted.made.body), txids: [txid(1)] }));
    });

    it("a page that quoted while the signature was asked for, whose server is then set back or put back a release, is taken all the same", async () => {
        for (const [from, to] of [['try', 'off'], ['must', 'off'], ['must', 'try']] as const) {
            const w = world({ paidFirst: true });
            const r = road(w, from);
            const { a, places } = await prepared();
            const quoted = await a.send(r.send);
            if (!quoted.ok || quoted.made.signed?.asked !== true) throw new Error('not asked');
            pay(w, places);
            r.to(to);
            expect(await guardNew(r.send, quoted.made.body, [txid(1)], undefined, quoted.made.signed), `${from} to ${to}`).toEqual({ ok: true, value: true });
            // Refused whole by a server that does not read it, the body goes again without it.
            const news = r.calls.filter(c => c.op === 'new').map(c => 'own' in (JSON.parse(c.body) as object));
            expect(news, `${from} to ${to}`).toEqual(to === 'off' ? [true, false] : [true]);
        }
    });
});

describe('a page that quoted while it was not asked to sign, and registers where it is', () => {
    it('asks the quote once more, and sends the body once more with the signature: taken', async () => {
        for (const [from, to] of [['off', 'must'], ['try', 'must']] as const) {
            const w = world({ paidFirst: true });
            const r = road(w, from);
            const { a, places } = await prepared();
            const quoted = await a.send(r.send);
            if (!quoted.ok) throw new Error('refused');
            pay(w, places);
            r.to(to);
            // Under 'try' the quote asked already: nothing more is needed.
            expect(await guardNew(r.send, quoted.made.body, [txid(1)], undefined, quoted.made.signed), `${from} to ${to}`).toEqual({ ok: true, value: true });
            const sent = r.calls.map(c => `${c.op}${'own' in (JSON.parse(c.body) as object) ? '+own' : ''}`);
            expect(sent, `${from} to ${to}`).toEqual(from === 'off' ? ['quote?own=1', 'new', 'quote?own=1', 'new+own'] : ['quote?own=1', 'new+own']);
            // The quote asked again is the first one's body.
            if (from === 'off') expect(r.calls[2]!.body).toBe(r.calls[0]!.body);
        }
    });

    it('a body refused for what it is stays refused, after one quote more at the most, with the same answer', async () => {
        for (const [from, to] of [['off', 'off'], ['off', 'must'], ['must', 'must']] as const) {
            const w = world({ paidFirst: true });
            const r = road(w, from);
            const { a, places } = await prepared();
            const quoted = await a.send(r.send);
            if (!quoted.ok) throw new Error('refused');
            pay(w, places);
            r.to(to);
            const wrong = JSON.stringify({ ...JSON.parse(quoted.made.body), rule: 'x' });
            expect(await guardNew(r.send, wrong, [txid(1)], undefined, quoted.made.signed), `${from} to ${to}`).toEqual({ ok: false, why: 'refused', reason: 'bad' });
            const after = r.calls.slice(1).map(c => `${c.op}${'own' in (JSON.parse(c.body) as object) ? '+own' : ''}`);
            expect(after, `${from} to ${to}`).toEqual(
                from === 'must' ? ['new+own', 'new'] : to === 'must' ? ['new', 'quote?own=1', 'new+own'] : ['new', 'quote?own=1'],
            );
        }
    });
});

describe('a page from before and a server in each state', () => {
    for (const proof of ['off', 'try', 'must'] as const) {
        it(`${proof}: ${proof === 'must' ? 'refused at its quote, before anything is paid' : 'the link is taken as it always was'}`, async () => {
            const w = world({ paidFirst: true });
            const r = road(w, proof);
            const { a, places } = await prepared();
            const q = await oldQuote(r.send);
            if (proof === 'must') {
                expect(q).toEqual({ ok: false, why: 'refused', reason: 'bad' });
                return;
            }
            expect(q.ok).toBe(true);
            // The old page's `new`: the body made once, with the payments, and nothing else.
            const made = await a.send(road(world({ paidFirst: true }), 'off').send);
            if (!made.ok) throw new Error('refused');
            pay(w, places);
            expect(await guardNew(r.send, made.made.body, [txid(1)])).toEqual({ ok: true, value: true });
        });
    }

    it("one that quoted before 'must' was set and pays after is refused after paying: 'must' comes only once no such page is left", async () => {
        const w = world({ paidFirst: true });
        const r = road(w, 'try');
        const { a, places } = await prepared();
        expect((await oldQuote(r.send)).ok).toBe(true);
        const made = await a.send(road(world({ paidFirst: true }), 'off').send);
        if (!made.ok) throw new Error('refused');
        pay(w, places);
        r.to('must');
        expect(await guardNew(r.send, made.made.body, [txid(1)])).toEqual({ ok: false, why: 'refused', reason: 'bad' });
    });
});

describe('the quote this page reads', () => {
    it('reads the ask for a signature, and nothing else from it', async () => {
        const answer = (a: unknown): GuardSend => async () => a;
        expect(await guardQuote(answer({ quote: { fee: 0, full: false, own: true } }), 2)).toEqual({ ok: true, value: { fee: 0n, full: false, own: true } });
        expect(await guardQuote(answer({ quote: { fee: 0, full: false, own: 1 } }), 2)).toEqual({ ok: true, value: { fee: 0n, full: false } });
        expect(await guardQuote(answer({ quote: { fee: 0, full: false } }), 2)).toEqual({ ok: true, value: { fee: 0n, full: false } });
    });
});
