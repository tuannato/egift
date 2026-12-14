// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { START_AHEAD_SEC } from '../../src/core/guard/rule';
import { deriveKey } from '../../src/core/keys';
import { FEE_SMALL_SATS, PROJECT_PKH_HEX } from './fee';
import { BIND_TRIES, DAY_COUNT_SEC, NEW_PER_HOUR, NEW_TRIES_PER_HOUR, TXIDS_MAX, type Answer, type DayWord } from './guard';
import type { Checker } from './own';
import { loadChecker } from './own';
import type { GuardDeps } from './ports';
import { RULE, T0, laterQueue, link, ownFor, record, txid, world, type TestLink, type World } from './testkit';
import { b64, BODY_NEW_MAX } from './wire';

/*
 * Registration carries proof of a gift's key, in three states of one setting. 'off': what the guard always did. 'try':
 * every answer is the one 'off' gives; what the first gift said, and what 'must' would have answered, is looked at after
 * the answer and only counted by day. 'must': a link is registered only with its first gift's signature, and is bound
 * to the payment of that gift and to the one payment that carries its fee.
 */

const PROJECT = b64(Uint8Array.from(Buffer.from(PROJECT_PKH_HEX, 'hex')));
const GIFT = 100_000;
const DAY = new Date(T0 * 1000).toISOString().slice(0, 10).replace(/-/g, '');
const counts = (w: World): Partial<Record<DayWord, number>> => {
    const out: Partial<Record<DayWord, number>> = {};
    for (const word of ['taken', 'proof-ok', 'proof-none', 'proof-wrong', 'proof-error', 'bind-unfunded', 'bind-fee'] as const) {
        const n = w.marks.count(`d:${DAY}:${word}`);
        if (n > 0) out[word] = n;
    }
    return out;
};

function payAll(w: World, id: string, places: readonly string[], fee = 0, final = true): void {
    w.chain.payWhole(id, [{ pkh: null, sats: 0 }, ...places.map(p => ({ pkh: p, sats: GIFT })), ...(fee > 0 ? [{ pkh: PROJECT, sats: fee }] : [])], final);
}

/** A `new` as a page sends it: with what the first gift says for the link when `signed`. */
const send = (w: World, l: TestLink, txids: readonly string[], signed: boolean, net = 'giver-net', more: Record<string, unknown> = {}): Promise<Answer> =>
    w.guard.handle('new', { ...l.body, txids, ...(signed ? { own: ownFor(l) } : {}), ...more }, net);

type Mode = Pick<GuardDeps, 'proof' | 'checker' | 'later'>;

/**
 * The registrations of the guard's own tests, in one list: each is run on links made once, against worlds that differ
 * only by the setting, and gives back every answer, every record and every payment bound, as text.
 */
const SCENES: Record<string, (w: World, ls: TestLink[], signed: boolean) => Promise<unknown[]>> = {
    'taken, and the same body again': async (w, [l], s) => {
        payAll(w, txid(1), l!.pkh);
        return [await send(w, l!, [txid(1)], s), await send(w, l!, [txid(1)], s), await send(w, l!, [txid(1)], false)];
    },
    'a gift short, spent or unpaid': async (w, [a, b, c], s) => {
        w.chain.payWhole(txid(1), [{ pkh: a!.pkh[0]!, sats: GIFT }, { pkh: a!.pkh[1]!, sats: 999 }]);
        payAll(w, txid(2), b!.pkh);
        w.chain.spend(b!.pkh[1]!);
        payAll(w, txid(3), c!.pkh.slice(0, 1));
        return [await send(w, a!, [txid(1)], s), await send(w, b!, [txid(2)], s), await send(w, c!, [txid(3)], s)];
    },
    'not final, then final': async (w, [l], s) => {
        payAll(w, txid(1), l!.pkh, 0, false);
        const first = await send(w, l!, [txid(1)], s);
        payAll(w, txid(1), l!.pkh);
        return [first, await send(w, l!, [txid(1)], s)];
    },
    'a second link over a payment bound to the first; a top-up passed over': async (w, [l, o], s) => {
        payAll(w, txid(1), l!.pkh);
        const a = await send(w, l!, [txid(1)], s);
        const both = { ...o!, body: { ...o!.body, gifts: l!.body.gifts } };
        w.chain.payWhole(txid(3), [{ pkh: l!.pkh[0]!, sats: 546 }, { pkh: PROJECT, sats: 546 }]);
        return [a, await w.guard.handle('new', { ...both.body, txids: [txid(1)] }, 'n2'), await send(w, l!, [txid(3), txid(1)], s)];
    },
    'twelve payments and places read': async (w, [l], s) => {
        const ids = Array.from({ length: TXIDS_MAX }, (_, i) => txid(i + 1));
        ids.forEach((id, i) => payAll(w, id, [l!.pkh[i]!]));
        w.chain.fund(l!.pkh.slice(TXIDS_MAX));
        return [await send(w, l!, ids, s)];
    },
    'the fee: asked, paid alone afterwards, bound': async (w, ls, s) => {
        const out: unknown[] = [];
        for (let i = 0; i < NEW_PER_HOUR; i++) {
            payAll(w, txid(100 + i), ls[i]!.pkh);
            out.push(await send(w, ls[i]!, [txid(100 + i)], s));
        }
        const l = ls[NEW_PER_HOUR]!;
        payAll(w, txid(1), l.pkh);
        out.push(await send(w, l, [txid(1)], s));
        w.chain.payWhole(txid(2), [{ pkh: PROJECT, sats: FEE_SMALL_SATS }, { pkh: l.pkh[0]!, sats: 546 }]);
        out.push(await send(w, l, [txid(1), txid(2)], s));
        const k = ls[NEW_PER_HOUR + 1]!;
        payAll(w, txid(3), k.pkh);
        out.push(await send(w, k, [txid(3), txid(2)], s));
        payAll(w, txid(4), k.pkh, FEE_SMALL_SATS);
        out.push(await send(w, k, [txid(4)], s));
        return out;
    },
    'too far ahead': async (w, [l], s) => {
        const far = { ...l!, body: { ...l!.body, rule: { ...RULE, when: { kind: 'at' as const, t: T0 + START_AHEAD_SEC + 2 * 86400 } } } };
        payAll(w, txid(1), l!.pkh);
        return [await send(w, far, [txid(1)], s)];
    },
    'every try counted before the chain is read': async (w, ls, s) => {
        const out: unknown[] = [];
        for (let i = 0; i < NEW_TRIES_PER_HOUR + 1; i++) out.push(await send(w, ls[i % ls.length]!, [txid(1000 + i)], s));
        return out;
    },
    'a named payment unknown to the chain, passed over': async (w, [l], s) => {
        payAll(w, txid(1), l!.pkh);
        return [await send(w, l!, [txid(9), txid(1)], s)];
    },
    'a big link of three payments': async (w, [l], s) => {
        payAll(w, txid(1), l!.pkh.slice(0, 600));
        payAll(w, txid(2), l!.pkh.slice(600, 900));
        payAll(w, txid(3), l!.pkh.slice(900));
        return [await w.guard.handleText('new', JSON.stringify({ ...l!.body, txids: [txid(1), txid(2), txid(3)], ...(s ? { own: ownFor(l!) } : {}) }), 'giver-net')];
    },
};
const SIZES: Record<string, number[]> = {
    'a big link of three payments': [1000],
    'the fee: asked, paid alone afterwards, bound': Array.from({ length: NEW_PER_HOUR + 2 }, () => 2),
    'twelve payments and places read': [TXIDS_MAX + 5],
    'every try counted before the chain is read': [2, 2, 2],
    'a gift short, spent or unpaid': [2, 2, 2],
};

async function run(scene: string, ls: TestLink[], mode: Mode, signed: boolean): Promise<string> {
    const w = world({ paidFirst: true, ...mode });
    const answers = await SCENES[scene]!(w, ls, signed);
    const rows = [...w.store.rows.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
    return JSON.stringify({ answers, rows, funds: [...w.store.funds.entries()] });
}

const never = (): Promise<Checker> => new Promise(() => undefined);
const broken = async (): Promise<Checker> => {
    throw new Error('cannot start');
};

describe("under 'try', registration is answered as under 'off'", () => {
    for (const scene of Object.keys(SCENES)) {
        it(`${scene}: the same answers, records and bindings, whatever becomes of the check after the answer`, async () => {
            const ls = await Promise.all((SIZES[scene] ?? [2, 2]).map(n => link(n)));
            const off = await run(scene, ls, {}, false);
            const ways: [string, Mode, boolean][] = [
                ['finishes', { proof: 'try', later: work => void work() }, true],
                ['without a signature', { proof: 'try', later: work => void work() }, false],
                ['the checker throws', { proof: 'try', later: work => void work(), checker: broken }, true],
                ['the checker never answers', { proof: 'try', later: work => void work(), checker: never }, true],
                ['the work is never run', { proof: 'try', later: () => undefined }, true],
                ['the work throws', { proof: 'try', later: () => undefined, checker: broken }, true],
            ];
            for (const [what, mode, signed] of ways) expect(await run(scene, ls, mode, signed), what).toBe(off);
        });
    }

    it("counts a link made, and after the answer what its first gift said and what 'must' would have answered", async () => {
        const q = laterQueue();
        let loads = 0;
        const w = world({ paidFirst: true, proof: 'try', later: q.later, checker: () => ((loads += 1), loadChecker()) });
        const [right, none, wrong] = await Promise.all([link(2), link(2), link(2)]);
        payAll(w, txid(1), right.pkh);
        payAll(w, txid(2), none.pkh);
        payAll(w, txid(3), wrong.pkh);
        expect(await send(w, right, [txid(1)], true)).toEqual({ ok: true });
        expect(await send(w, none, [txid(2)], false)).toEqual({ ok: true });
        expect(await send(w, wrong, [txid(3)], false, 'giver-net', { own: ownFor(wrong, deriveKey(new Uint8Array(16).fill(3), 0)) })).toEqual({ ok: true });
        // A link whose first gift is paid, but by none of the payments it names: counted as 'must' would answer it.
        const ids = Array.from({ length: TXIDS_MAX }, (_, i) => txid(50 + i));
        const twelve = await link(TXIDS_MAX + 1);
        ids.forEach((id, i) => payAll(w, id, [twelve.pkh[i + 1]!]));
        w.chain.fund([twelve.pkh[0]!]);
        expect(await send(w, twelve, ids, true)).toEqual({ ok: true });
        // Nothing of the checker is loaded before the answers, nor by any other request.
        await w.guard.handle('look', { lid: right.lid }, 'x');
        await w.guard.handle('quote', { count: 2 }, 'x', { own: true });
        expect(loads).toBe(0);
        expect(counts(w)).toEqual({});
        expect(q.held.length).toBe(4);
        await q.run();
        expect(loads).toBe(1);
        expect(counts(w)).toEqual({ taken: 4, 'proof-ok': 2, 'proof-none': 1, 'proof-wrong': 1, 'bind-unfunded': 1 });
    });

    it('counts a check that could not be made as such, and nothing where the work after the answer never runs', async () => {
        for (const [checker, done] of [[broken, true], [never, false]] as const) {
            const q = laterQueue();
            const w = world({ paidFirst: true, proof: 'try', later: q.later, checker, chainMs: 20 });
            const l = await link(2);
            payAll(w, txid(1), l.pkh);
            expect(await send(w, l, [txid(1)], true)).toEqual({ ok: true });
            await q.run();
            // A checker that never answers is given up after the time a chain is waited for: counted as one that could not judge.
            expect(counts(w)).toEqual({ taken: 1, 'proof-error': 1 });
            expect(done || true).toBe(true);
        }
        // Work never run: the link is made and answered; nothing is counted by day.
        const w = world({ paidFirst: true, proof: 'try', later: () => undefined });
        const l = await link(2);
        payAll(w, txid(1), l.pkh);
        expect(await send(w, l, [txid(1)], true)).toEqual({ ok: true });
        expect(w.store.rows.has(l.lid)).toBe(true);
        expect(counts(w)).toEqual({});
    });

    it("counts what 'must' would have answered for a fee carried only together", async () => {
        const q = laterQueue();
        const w = world({ paidFirst: true, proof: 'try', later: q.later });
        for (let i = 0; i < NEW_PER_HOUR; i++) {
            const k = await link(2);
            payAll(w, txid(100 + i), k.pkh);
            expect(await send(w, k, [txid(100 + i)], true)).toEqual({ ok: true });
        }
        const l = await link(2);
        payAll(w, txid(1), l.pkh, FEE_SMALL_SATS / 2);
        w.chain.payWhole(txid(2), [{ pkh: PROJECT, sats: FEE_SMALL_SATS / 2 }, { pkh: l.pkh[1]!, sats: GIFT }]);
        expect(await send(w, l, [txid(1), txid(2)], true)).toEqual({ ok: true });
        await q.run();
        expect(counts(w)).toMatchObject({ taken: NEW_PER_HOUR + 1, 'proof-ok': NEW_PER_HOUR + 1, 'bind-fee': 1 });
    });

    it('asks a page that says it can for the signature at the quote, and answers any other page as before', async () => {
        const w = world({ paidFirst: true, proof: 'try' });
        const off = world({ paidFirst: true });
        expect(await w.guard.handle('quote', { count: 2 }, 'n', { own: true })).toEqual({ quote: { fee: 0, full: false, own: true } });
        expect(await w.guard.handle('quote', { count: 2 }, 'n')).toEqual(await off.guard.handle('quote', { count: 2 }, 'n'));
        expect(await off.guard.handle('quote', { count: 2 }, 'n', { own: true })).toEqual({ quote: { fee: 0, full: false } });
    });
});

describe("under 'off', registration is what it was", () => {
    it('refuses a body with a signature in it as a field it does not know, and quotes no page for one', async () => {
        const w = world({ paidFirst: true });
        const l = await link(2);
        payAll(w, txid(1), l.pkh);
        expect(await send(w, l, [txid(1)], true)).toEqual({ refused: 'bad' });
        expect(await send(w, l, [txid(1)], false)).toEqual({ ok: true });
        expect([...w.marks.keys()].some(k => k.startsWith('d:'))).toBe(false);
    });
});

describe("under 'must', registration carries proof of a gift's key", () => {
    const must = (more: Partial<Mode> & { chainMs?: number; surgeAt?: number | null } = {}) => world({ paidFirst: true, proof: 'must', ...more });

    it('refuses a page that cannot sign at the quote, before anything is paid, and asks one that can', async () => {
        const w = must();
        expect(await w.guard.handle('quote', { count: 2 }, 'n')).toEqual({ refused: 'bad' });
        expect(await w.guard.handle('quote', { count: 2 }, 'n', { own: true })).toEqual({ quote: { fee: 0, full: false, own: true } });
    });

    it("takes the giver's link with the giver's signature, bound to its payment", async () => {
        const w = must();
        const l = await link(3);
        payAll(w, txid(1), l.pkh);
        expect(await send(w, l, [txid(1)], true)).toEqual({ ok: true });
        expect([...w.store.funds.entries()]).toEqual([[txid(1), l.lid]]);
        expect(counts(w)).toEqual({ taken: 1 });
    });

    it("a link is taken only with its first gift's signature; the giver's own is then taken", async () => {
        const w = must();
        const giver = await link(5);
        w.chain.payWhole(txid(1), [{ pkh: null, sats: 0 }, ...giver.pkh.map(p => ({ pkh: p, sats: GIFT }))]);
        const other = await link(2);
        const listed = { ...other.body, gifts: [{ sealed: other.body.gifts[0]!.sealed, pkh: giver.pkh[0]! }, { sealed: other.body.gifts[1]!.sealed, pkh: giver.pkh[1]! }] };
        expect(await w.guard.handle('new', { ...listed, txids: [txid(1)] }, 'other-net')).toEqual({ refused: 'bad' });
        expect(await w.guard.handle('new', { ...listed, txids: [txid(1)], own: ownFor(other) }, 'other-net')).toEqual({ refused: 'bad' });
        expect(await send(w, giver, [txid(1)], true)).toEqual({ ok: true });
        expect(w.store.funds.get(txid(1))).toBe(giver.lid);
        expect(counts(w)).toEqual({ taken: 1, 'proof-none': 1, 'proof-wrong': 1 });
    });

    it('takes a link over a payment of two outputs only with the key of its first gift', async () => {
        const w = must();
        const l = await link(2);
        w.chain.payWhole(txid(7), [{ pkh: l.pkh[0]!, sats: 5_000_000 }, { pkh: l.pkh[1]!, sats: 123_456 }]);
        expect(await send(w, l, [txid(7)], false)).toEqual({ refused: 'bad' });
        expect(await send(w, l, [txid(7)], false, 'giver-net', { own: ownFor(l, deriveKey(new Uint8Array(16).fill(5), 0)) })).toEqual({ refused: 'bad' });
        expect(await send(w, l, [txid(7)], true)).toEqual({ ok: true });
    });

    it('refuses the same signature with another link, another proof hash or another rule', async () => {
        const w = must();
        const l = await link(2);
        const other = await link(2);
        payAll(w, txid(1), l.pkh);
        const own = ownFor(l);
        for (const body of [
            { ...l.body, lid: other.lid },
            { ...l.body, kHash: other.body.kHash },
            { ...l.body, giverHash: other.body.giverHash },
            { ...l.body, rule: { ...RULE, perNet: 1 } },
        ]) {
            expect(await w.guard.handle('new', { ...body, txids: [txid(1)], own }, 'n')).toEqual({ refused: 'bad' });
        }
        expect(w.store.rows.size).toBe(0);
        expect(await send(w, l, [txid(1)], true)).toEqual({ ok: true });
    });

    it('refuses a key that is not the first gift\'s, a signature by another key, a high s and shapes it does not read; before the chain is read', async () => {
        const w = must();
        const l = await link(2);
        payAll(w, txid(1), l.pkh);
        const own = ownFor(l);
        const other = deriveKey(new Uint8Array(16).fill(8), 0);
        const sig = Buffer.from(own.sig, 'base64url');
        const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
        const s = BigInt('0x' + sig.subarray(32).toString('hex'));
        const high = Buffer.concat([sig.subarray(0, 32), Buffer.from((N - s).toString(16).padStart(64, '0'), 'hex')]).toString('base64url');
        const shapes: unknown[] = [
            { pub: b64(other.pk), sig: own.sig },
            ownFor(l, other),
            { pub: own.pub, sig: high },
            { pub: own.pub, sig: own.sig, i: 0 },
            { pub: own.pub },
            { pub: own.pub, sig: own.sig.slice(1) },
            'x',
        ];
        for (const bad of shapes) expect(await w.guard.handle('new', { ...l.body, txids: [txid(1)], own: bad }, 'n'), JSON.stringify(bad)).toEqual({ refused: 'bad' });
        expect(w.chain.wholeReads).toBe(0);
        // A signature without the payments is not read either.
        const u = world({ proof: 'must' });
        expect(await u.guard.handle('new', { ...l.body, own }, 'n')).toEqual({ refused: 'bad' });
    });

    it('answers busy, never bad, where the checker cannot start, throws or does not answer, and counts it', async () => {
        const throws = async (): Promise<Checker> => () => {
            throw new Error('x');
        };
        for (const checker of [broken, throws, never]) {
            const w = must({ checker, chainMs: 20 });
            const l = await link(2);
            payAll(w, txid(1), l.pkh);
            expect(await send(w, l, [txid(1)], true)).toEqual({ refused: 'busy' });
            expect(w.store.rows.size).toBe(0);
            expect(counts(w)).toEqual({ 'proof-error': 1 });
        }
    });

    it('answers a link already made as before, with or without a signature', async () => {
        const w = must();
        const l = await link(2);
        payAll(w, txid(1), l.pkh, 0, false);
        expect(await send(w, l, [txid(1)], true)).toEqual({ refused: 'busy' });
        payAll(w, txid(1), l.pkh);
        expect(await send(w, l, [txid(1)], true)).toEqual({ ok: true });
        expect(await send(w, l, [txid(1)], true)).toEqual({ ok: true });
        expect(await send(w, l, [txid(1)], false)).toEqual({ ok: true });
        expect(w.store.funds.size).toBe(1);
        expect(counts(w)).toEqual({ taken: 1 });
    });

    it('binds one payment of the first gift, the one that funds the most of its gifts; the others still count, and are free', async () => {
        const w = must();
        const l = await link(9);
        payAll(w, txid(1), l.pkh.slice(0, 3));
        payAll(w, txid(2), [l.pkh[0]!, ...l.pkh.slice(3, 8)]);
        payAll(w, txid(3), l.pkh.slice(8));
        expect(await send(w, l, [txid(1), txid(2), txid(3)], true)).toEqual({ ok: true });
        expect([...w.store.funds.keys()]).toEqual([txid(2)]);
        expect(record(w, l).tx).toEqual([txid(1), txid(2), txid(3)]);
        // A tie goes to the first named.
        const v = must();
        const k = await link(4);
        payAll(v, txid(1), k.pkh.slice(0, 2));
        payAll(v, txid(2), [k.pkh[0]!, ...k.pkh.slice(2)]);
        expect(await send(v, k, [txid(2), txid(1)], true)).toEqual({ ok: true });
        expect([...v.store.funds.keys()]).toEqual([txid(2)]);
    });

    it('passes over a payment of the first gift bound to another link for the next; refuses when none is left', async () => {
        const w = must();
        const giver = await link(3);
        // One payment pays the gifts of two links; it is bound to the one registered first.
        const other = await link(2);
        payAll(w, txid(9), [...giver.pkh, other.pkh[0]!, other.pkh[1]!]);
        expect(await send(w, other, [txid(9)], true, 'other-net')).toEqual({ ok: true });
        payAll(w, txid(1), giver.pkh);
        expect(await send(w, giver, [txid(9), txid(1)], true)).toEqual({ ok: true });
        expect(w.store.funds.get(txid(1))).toBe(giver.lid);
        // Only the bound one named: refused, and counted.
        const v = must();
        const g2 = await link(2);
        const o2 = await link(2);
        payAll(v, txid(9), [...g2.pkh, ...o2.pkh]);
        expect(await send(v, o2, [txid(9)], true, 'other-net')).toEqual({ ok: true });
        expect(await send(v, g2, [txid(9)], true)).toEqual({ refused: 'unfunded' });
        expect(counts(v)).toMatchObject({ 'bind-unfunded': 1 });
        expect(BIND_TRIES).toBeGreaterThan(0);
    });

    it('a payment counts for one link: a link of the same first gift cannot be bound over it a second time', async () => {
        const w = must();
        const a = await link(2);
        payAll(w, txid(1), a.pkh);
        expect(await send(w, a, [txid(1)], true)).toEqual({ ok: true });
        // Another link of the same first gift, naming the same payment.
        const b = await link(2);
        const same = { ...b, key0: a.key0, pkh: [a.pkh[0]!, b.pkh[1]!], body: { ...b.body, gifts: [a.body.gifts[0]!, b.body.gifts[1]!] } };
        payAll(w, txid(2), [b.pkh[1]!]);
        expect(await send(w, same, [txid(1), txid(2)], true)).toEqual({ refused: 'unfunded' });
    });

    it('takes a link only where one of its named payments pays its first gift, even where its places are read', async () => {
        const w = must();
        const l = await link(TXIDS_MAX + 1);
        const ids = Array.from({ length: TXIDS_MAX }, (_, i) => txid(i + 1));
        ids.forEach((id, i) => payAll(w, id, [l.pkh[i + 1]!]));
        w.chain.fund([l.pkh[0]!]);
        expect(await send(w, l, ids, true)).toEqual({ refused: 'unfunded' });
        expect(w.store.funds.size).toBe(0);
        expect(counts(w)).toEqual({ 'bind-unfunded': 1 });
        // Named with the payment of its first gift and eleven of the others: the last gift is read at its place.
        payAll(w, txid(99), [l.pkh[0]!]);
        expect(await send(w, l, [txid(99), ...ids.slice(0, TXIDS_MAX - 1)], true)).toEqual({ ok: true });
        expect(w.store.funds.get(txid(99))).toBe(l.lid);
    });

    describe('the fee', () => {
        /** A world in which every new link pays the fee, after two made free. */
        async function feeWorld(): Promise<World> {
            const w = must({ surgeAt: 1 });
            w.store.liveMost = 100;
            for (let i = 0; i < 2; i++) {
                const k = await link(2);
                payAll(w, txid(500 + i), k.pkh);
                expect(await send(w, k, [txid(500 + i)], true, `f-${i}`)).toEqual({ ok: true });
            }
            return w;
        }

        it('counts from one payment that carries it whole and pays the first gift; that payment is bound too', async () => {
            const w = await feeWorld();
            const l = await link(2);
            payAll(w, txid(1), l.pkh);
            expect(await send(w, l, [txid(1)], true)).toEqual({ refused: 'fee', fee: FEE_SMALL_SATS });
            // The fee alone, with a few satoshis to the first gift: counted, and bound beside the payment of the gifts.
            w.chain.payWhole(txid(2), [{ pkh: PROJECT, sats: FEE_SMALL_SATS }, { pkh: l.pkh[0]!, sats: 546 }]);
            expect(await send(w, l, [txid(2), txid(1)], true)).toEqual({ ok: true });
            expect(new Set(w.store.funds.keys())).toEqual(new Set([txid(1), txid(2), txid(500), txid(501)]));
            expect(w.store.funds.get(txid(2))).toBe(l.lid);
            // In the payment of the gifts: one bound.
            const k = await link(2);
            payAll(w, txid(3), k.pkh, FEE_SMALL_SATS);
            expect(await send(w, k, [txid(3)], true)).toEqual({ ok: true });
        });

        it('does not count a fee paid in a payment that does not pay the first gift, nor a fee in two halves', async () => {
            const w = await feeWorld();
            const l = await link(2);
            payAll(w, txid(1), l.pkh);
            w.chain.payWhole(txid(2), [{ pkh: PROJECT, sats: FEE_SMALL_SATS }, { pkh: l.pkh[1]!, sats: 546 }]);
            expect(await send(w, l, [txid(1), txid(2)], true)).toEqual({ refused: 'fee', fee: FEE_SMALL_SATS });
            const k = await link(2);
            payAll(w, txid(3), k.pkh, FEE_SMALL_SATS / 2);
            w.chain.payWhole(txid(4), [{ pkh: PROJECT, sats: FEE_SMALL_SATS / 2 }, { pkh: k.pkh[0]!, sats: 546 }]);
            expect(await send(w, k, [txid(3), txid(4)], true)).toEqual({ refused: 'fee', fee: FEE_SMALL_SATS });
            expect(counts(w)).toMatchObject({ 'bind-fee': 2 });
        });

        it('a fee counted for one link does not count for a second', async () => {
            const w = await feeWorld();
            const a = await link(2);
            payAll(w, txid(1), a.pkh, FEE_SMALL_SATS);
            expect(await send(w, a, [txid(1)], true)).toEqual({ ok: true });
            // The same first gift, a new payment for the rest, and the first link's payment named for its fee.
            const b = await link(2);
            const same = { ...b, key0: a.key0, pkh: [a.pkh[0]!, b.pkh[1]!], body: { ...b.body, gifts: [a.body.gifts[0]!, b.body.gifts[1]!] } };
            payAll(w, txid(2), [a.pkh[0]!, b.pkh[1]!]);
            expect(await send(w, same, [txid(2), txid(1)], true)).toEqual({ refused: 'fee', fee: FEE_SMALL_SATS });
            expect(w.store.rows.has(b.lid)).toBe(false);
        });
    });

    it('takes a big link of a thousand gifts in three payments with one signature, bound to its main payment', async () => {
        const w = must();
        const l = await link(1000);
        payAll(w, txid(1), l.pkh.slice(0, 600));
        payAll(w, txid(2), l.pkh.slice(600, 900));
        payAll(w, txid(3), l.pkh.slice(900));
        const text = JSON.stringify({ ...l.body, txids: [txid(3), txid(2), txid(1)], own: ownFor(l) });
        expect(text.length).toBeLessThan(BODY_NEW_MAX);
        expect(await w.guard.handleText('new', text, 'n')).toEqual({ ok: true });
        expect([...w.store.funds.keys()]).toEqual([txid(1)]);
    });

    it('takes an old body shape only where a link is already made', async () => {
        const w = must();
        const l = await link(2);
        payAll(w, txid(1), l.pkh);
        expect(await send(w, l, [txid(1)], false)).toEqual({ refused: 'bad' });
        expect(counts(w)).toEqual({ 'proof-none': 1 });
        expect(w.chain.wholeReads).toBe(0);
    });

    it('keeps the day counts a little over a week, named by day and by nothing else', async () => {
        const w = must();
        const l = await link(2);
        payAll(w, txid(1), l.pkh);
        expect(await send(w, l, [txid(1)], true)).toEqual({ ok: true });
        const keys = [...w.marks.keys()].filter(k => k.startsWith('d:'));
        expect(keys).toEqual([`d:${DAY}:taken`]);
        w.clock.t = T0 + DAY_COUNT_SEC - 1;
        expect(counts(w)).toEqual({ taken: 1 });
        w.clock.t = T0 + DAY_COUNT_SEC;
        expect(counts(w)).toEqual({});
    });
});
