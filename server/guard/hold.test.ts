// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC, HOLD_STEPS, KEEP_SEC, type Rule } from '../../src/core/guard/rule';
import { CHAIN_TRIES, FRESH_SEC, GONE_AGAIN_SEC, makeGuard, type Answer, type Look } from './guard';
import { CALLS_MOST, SQL_CALLS_MOST } from './host/sql';
import { RULE, T0, ask, funded, giftOf, link, record, seat, turns, txid, world, type TestLink, type World } from './testkit';

/*
 * How long a handed gift is kept for its receiver: the length the giver chose, what happens when it is over, and
 * what somebody is told who comes while every gift is still kept for somebody else.
 */

const NONE = { none: true };
const BUSY = { refused: 'busy' };
const kept = (wait: number): Answer => ({ wait, kept: true });

const lookOf = async (w: World, l: TestLink): Promise<Look> => {
    const a = await w.guard.handle('look', { lid: l.lid }, 'x');
    if (!('look' in a)) throw new Error(`look was answered ${JSON.stringify(a)}`);
    return a.look;
};
/** Change the record as it stands in the store, as a newer or an older guard might have written it. */
function rewrite(w: World, l: TestLink, change: (rec: any) => void): void {
    const row = w.store.rows.get(l.lid)!;
    const rec = JSON.parse(row.data);
    change(rec);
    w.store.rows.set(l.lid, { version: row.version + 1, data: JSON.stringify(rec) });
}
/** A link of `n` gifts, the first handed to seat 1, the next to seat 2, and so on, all at this moment. */
async function handed(w: World, n: number, rule: Rule = RULE): Promise<{ l: TestLink; go: ReturnType<typeof turns> }> {
    const l = await funded(w, n, rule);
    const go = turns(w, l);
    for (let s = 1; s <= n; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBe(go(s - 1));
    return { l, go };
}

describe('the hold is as long as the giver chose', () => {
    it.each([...HOLD_STEPS])('%i seconds: nothing for a second seat a second before, the gift at its end', async holdSec => {
        const w = world();
        const l = await funded(w, 2, { ...RULE, holdSec });
        const go = turns(w, l);
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: go(0) }, held: T0 + holdSec });
        w.clock.t = T0 + 5;
        expect(await ask(w, l, 2, 'b')).toMatchObject({ gift: { i: go(1) }, held: T0 + 5 + holdSec });
        w.clock.t = T0 + holdSec - 1;
        expect(await ask(w, l, 3, 'c')).toEqual(kept(T0 + holdSec));
        w.clock.t = T0 + holdSec;
        const second = await ask(w, l, 3, 'c');
        expect(giftOf(second)).toBe(go(0));
        expect('held' in second).toBe(false);
        expect(await ask(w, l, 4, 'd')).toEqual(kept(T0 + 5 + holdSec));
        // The first holder is told the moment it always was.
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: go(0) }, held: T0 + holdSec });
    });

    it.each([...HOLD_STEPS])('%i seconds: a draw\'s winner has as long to come', async holdSec => {
        const T = T0 + 600;
        const w = world();
        const l = await funded(w, 2, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, holdSec });
        const go = turns(w, l);
        w.clock.t = T;
        for (const s of [1, 2]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 30, draw: true });
        w.clock.t = T + 30;
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(0));
        w.clock.t = T + 30 + holdSec - 1;
        expect(await ask(w, l, 3, 'n3')).toEqual({ wait: T + 30 + holdSec, drawn: { end: T + 30, entries: 2, gifts: 2, holding: 2 } });
        w.clock.t = T + 30 + holdSec;
        expect(giftOf(await ask(w, l, 3, 'n3'))).toBe(go(1));
        expect(record(w, l).wins).toBeUndefined();
    });

    it('a promise let lapse counts against its network until the next round\'s window has closed', async () => {
        const T = T0 + 600;
        // The promise ends 30 + 60 = 90 seconds after the round: in the round that began at 60. The next begins at 120.
        const w = world();
        const l = await funded(w, 6, { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: 60 }, windowSec: 30, perNet: 1, holdSec: 60 });
        w.clock.t = T;
        expect(await ask(w, l, 1, 'n1')).toEqual({ wait: T + 30, draw: true });
        w.clock.t = T + 30;
        await ask(w, l, 9, 'n9');
        expect(record(w, l).wins).toEqual([{ u: T + 90, d: T + 150, s: [[seat(1), expect.any(String)]] }]);
        w.clock.t = T + 149;
        expect(await ask(w, l, 5, 'n1')).toEqual({ refused: 'network' });
        w.clock.t = T + 150;
        expect(giftOf(await ask(w, l, 5, 'n1'))).toBeGreaterThanOrEqual(0);
    });

    it('a record with no length, or with one that is none of the listed, is held the usual time', async () => {
        for (const junk of [undefined, 900, 0, -60, 61, 86400, '60', null, {}, true]) {
            const w = world();
            const { l, go } = await handed(w, 2);
            rewrite(w, l, rec => {
                if (junk === undefined) delete rec.rule.holdSec;
                else rec.rule.holdSec = junk;
            });
            const named = JSON.stringify(junk);
            expect(await ask(w, l, 1, 'n1'), named).toMatchObject({ held: T0 + HOLD_SEC });
            expect((await lookOf(w, l)).holdSec, named).toBeUndefined();
            w.clock.t = T0 + HOLD_SEC - 1;
            expect(await ask(w, l, 3, 'n3'), named).toEqual(kept(T0 + HOLD_SEC));
            w.clock.t = T0 + HOLD_SEC;
            expect(giftOf(await ask(w, l, 3, 'n3')), named).toBe(go(0));
        }
    });

    it('a look says the length only when it is not the usual one, and no moment of any gift', async () => {
        const w = world();
        const plain = await handed(w, 3, { ...RULE, board: 'all' });
        const usual = await lookOf(w, plain.l);
        expect('holdSec' in usual).toBe(false);
        const short = await handed(w, 3, { ...RULE, board: 'all', holdSec: 180 });
        const look = await lookOf(w, short.l);
        expect(look.holdSec).toBe(180);
        // Beside the length, the same look; its board names places and whether each was handed out, and nothing else.
        expect(Object.keys(look).filter(k => k !== 'holdSec').sort()).toEqual(Object.keys(usual).sort());
        for (const g of look.board!) expect(Object.keys(g).sort()).toEqual(['given', 'i', 'pkh']);
        // The holds run on: the look is the same but for its clock.
        w.clock.t = T0 + 179;
        expect({ ...(await lookOf(w, short.l)), now: 0 }).toEqual({ ...look, now: 0 });
    });

    it('never names a moment after the link itself is forgotten', async () => {
        const w = world();
        const l = await funded(w, 2, { ...RULE, holdSec: 1800 });
        w.clock.t = T0 + KEEP_SEC - 100;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ held: T0 + KEEP_SEC });
    });

    it('a new link is taken with a listed length and with none, never with another; the same body again is the same link', async () => {
        const w = world();
        const l = await link(2, { ...RULE, holdSec: 60 });
        expect(await w.guard.handle('new', l.body, 'giver')).toEqual({ ok: true });
        expect(record(w, l).rule).toEqual({ ...RULE, holdSec: 60 });
        expect(await w.guard.handle('new', l.body, 'giver')).toEqual({ ok: true });
        expect(await w.guard.handle('new', { ...l.body, rule: { ...RULE, holdSec: 180 } }, 'giver')).toEqual({ refused: 'exists' });
        expect(await w.guard.handle('new', { ...l.body, rule: RULE }, 'giver')).toEqual({ refused: 'exists' });
        for (const holdSec of [900, 300, 0, '60', null]) {
            const other = await link(2);
            expect(await w.guard.handle('new', { ...other.body, rule: { ...RULE, holdSec } }, 'giver'), String(holdSec)).toEqual({ refused: 'bad' });
        }
        expect(record(w, await funded(w, 2)).rule).toEqual(RULE);
    });
});

describe('a gift that has a holder goes to a second seat only when the chain says now that it is there', () => {
    it('not on what was read of it a moment ago', async () => {
        const w = world();
        const { l, go } = await handed(w, 2, { ...RULE, holdSec: 60 });
        // Read as there ten seconds before its hold ends: that stands for everybody for FRESH_SEC.
        w.clock.t = T0 + 50;
        expect(await ask(w, l, 1, 'n1')).toMatchObject({ held: T0 + 60 });
        expect(record(w, l).st[go(0)].s).toBe(T0 + 50);
        // Its holder takes it home in those seconds.
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t = T0 + 60;
        expect(w.clock.t - record(w, l).st[go(0)].s).toBeLessThan(FRESH_SEC);
        // The other gift is there, and is the one that is handed on.
        expect(giftOf(await ask(w, l, 3, 'n3'))).toBe(go(1));
        expect(record(w, l).st[go(0)]).toMatchObject({ h: [0], x: 1 });
        expect(await ask(w, l, 4, 'n4')).toEqual(NONE);
    });

    it('nor on what the giver\'s transactions said a moment ago', async () => {
        const w = world();
        const l = await link(2, { ...RULE, holdSec: 60 });
        await w.guard.handle('new', l.body, 'giver');
        w.chain.pay(txid(1), l.pkh);
        expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver')).toEqual({ ok: true });
        const go = turns(w, l);
        for (const s of [1, 2]) expect(giftOf(await ask(w, l, s, `n${s}`))).toBe(go(s - 1));
        w.clock.t = T0 + 50;
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(0));
        expect(record(w, l).rt).toBe(T0 + 50);
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t = T0 + 60;
        expect(await ask(w, l, 3, 'n3')).toEqual(NONE);
        for (const i of l.pkh.keys()) expect(record(w, l).st[i].h).toHaveLength(1);
    });

    it('and when it is there, it is asked about once and handed on', async () => {
        const w = world();
        const { l, go } = await handed(w, 2);
        w.clock.t = T0 + HOLD_SEC - 5;
        await ask(w, l, 1, 'n1');
        w.clock.t = T0 + HOLD_SEC;
        const reads = w.chain.reads;
        expect(giftOf(await ask(w, l, 3, 'n3'))).toBe(go(0));
        expect(w.chain.reads).toBe(reads + 1);
    });

    it('of a crowd that comes the moment the holds end, each gift goes to one, and those the holders took to none', async () => {
        const w = world();
        const { l, go } = await handed(w, 10, { ...RULE, holdSec: 60 });
        w.clock.t = T0 + 59;
        for (let s = 1; s <= 10; s++) await ask(w, l, s, `n${s}`);
        for (const n of [0, 3, 7]) w.chain.spend(l.pkh[go(n)]!);
        w.clock.t = T0 + 60;
        w.chain.lag = true;
        w.store.lag = true;
        const answers = await Promise.all(Array.from({ length: 30 }, (_, s) => ask(w, l, 100 + s, `m${s}`)));
        const got = answers.filter(a => 'gift' in a).map(giftOf);
        expect(got.sort((x, y) => x - y)).toEqual([1, 2, 4, 5, 6, 8, 9].map(n => go(n)).sort((x, y) => x - y));
        expect(answers.filter(a => !('gift' in a))).toEqual(Array.from({ length: 23 }, () => NONE));
        for (const n of [0, 3, 7]) expect(record(w, l).st[go(n)].h).toHaveLength(1);
    });
});

describe('every gift is handed out and some are still kept: the moment the first is not', () => {
    it('is the first hold to end, and carries no gift and no other moment', async () => {
        const w = world();
        const l = await funded(w, 3);
        for (const s of [1, 2, 3]) {
            w.clock.t = T0 + 10 * s;
            await ask(w, l, s, `n${s}`);
        }
        w.clock.t = T0 + 100;
        expect(await ask(w, l, 9, 'n9')).toEqual({ wait: T0 + 10 + HOLD_SEC, kept: true });
        expect(await ask(w, l, 10, 'n9')).toEqual(kept(T0 + 10 + HOLD_SEC));
        // Somebody whose network has had its share is told that, as before.
        const one = world();
        const full = await handed(one, 2, { ...RULE, perNet: 1 });
        expect(await ask(one, full.l, 9, 'n1')).toEqual({ refused: 'network' });
    });

    it('is a moment still to come, and at that moment the gift is handed on', async () => {
        const w = world();
        const { l, go } = await handed(w, 2, { ...RULE, holdSec: 60 });
        for (const t of [0, 1, 30, 59]) {
            w.clock.t = T0 + t;
            expect(await ask(w, l, 3, 'n3')).toEqual(kept(T0 + 60));
        }
        w.clock.t = T0 + 60;
        expect(giftOf(await ask(w, l, 3, 'n3'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 4, 'n4'))).toBe(go(1));
        // Both have two holders now: no third is ever coming, and no moment is named, however long.
        for (const t of [60, 61, 120, 1000, 100_000]) {
            w.clock.t = T0 + t;
            expect(await ask(w, l, 5, 'n5')).toEqual(NONE);
        }
    });

    it('passes over a gift with two holders, one known gone, and one its holder took without anybody knowing', async () => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, holdSec: 60 });
        const go = turns(w, l);
        await ask(w, l, 1, 'n1');
        w.clock.t = T0 + 10;
        await ask(w, l, 2, 'n2');
        w.clock.t = T0 + 20;
        await ask(w, l, 3, 'n3');
        w.clock.t = T0 + 30;
        await ask(w, l, 4, 'n4');
        w.clock.t = T0 + 60;
        expect(giftOf(await ask(w, l, 5, 'n5'))).toBe(go(0));
        // The second's holder took it and came back; the third's took it and never came back.
        w.chain.spend(l.pkh[go(1)]!);
        w.chain.spend(l.pkh[go(2)]!);
        expect(await ask(w, l, 2, 'n2')).toMatchObject({ gone: true });
        expect(record(w, l).st[go(2)].x).toBeUndefined();
        expect(await ask(w, l, 6, 'n6')).toEqual(kept(T0 + 90));
        expect(record(w, l).st[go(2)].x).toBe(1);
        w.chain.spend(l.pkh[go(3)]!);
        w.clock.t = T0 + 85;
        expect(await ask(w, l, 6, 'n6')).toEqual(NONE);
    });

    it('asks the chain about one gift at the most once in a while, however many ask', async () => {
        const w = world();
        const { l } = await handed(w, 5);
        w.clock.t = T0 + 100;
        const reads = w.chain.reads;
        for (let s = 10; s < 40; s++) expect(await ask(w, l, s, `m${s}`)).toEqual(kept(T0 + HOLD_SEC));
        expect(w.chain.reads).toBe(reads + 1);
        w.clock.t = T0 + 100 + FRESH_SEC;
        expect(await ask(w, l, 50, 'm50')).toEqual(kept(T0 + HOLD_SEC));
        expect(w.chain.reads).toBe(reads + 2);
    });

    it('a gift whose hold is over comes first, and the reads it needs are not spent on a later one', async () => {
        const w = world();
        const n = CHAIN_TRIES + 2;
        const l = await funded(w, n, { ...RULE, holdSec: 180 });
        const go = turns(w, l);
        for (let s = 0; s < n - 1; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBe(go(s));
        w.clock.t = T0 + 170;
        expect(giftOf(await ask(w, l, 50, 'n50'))).toBe(go(n - 1));
        // All that lapsed were taken home but the one that is asked about last: it is the last read a call may make.
        for (let s = 0; s < CHAIN_TRIES - 1; s++) w.chain.spend(l.pkh[go(s)]!);
        w.clock.t = T0 + 180;
        expect(giftOf(await ask(w, l, 60, 'n60'))).toBe(go(CHAIN_TRIES - 1));
        // The next is handed the other one whose hold is over, and the one after is told when the last one's is.
        expect(giftOf(await ask(w, l, 61, 'n61'))).toBe(go(CHAIN_TRIES));
        expect(await ask(w, l, 62, 'n62')).toEqual(kept(T0 + 170 + 180));
    });

    it('reads no more gifts as not there than a call may', async () => {
        const w = world();
        const n = CHAIN_TRIES + 3;
        const { l } = await handed(w, n);
        // Handed out in the same second, they are looked through by their numbers: the last is the one that is there.
        for (let i = 0; i < n - 1; i++) w.chain.spend(l.pkh[i]!);
        w.clock.t = T0 + 100;
        let reads = w.chain.reads;
        const asked = async (s: number): Promise<[Answer, number]> => {
            const a = await ask(w, l, s, `m${s}`);
            const made = w.chain.reads - reads;
            reads = w.chain.reads;
            return [a, made];
        };
        expect(await asked(50)).toEqual([BUSY, CHAIN_TRIES]);
        // What was learned is kept: the next call starts after it.
        expect(await asked(51)).toEqual([kept(T0 + HOLD_SEC), 3]);
        expect(await asked(52)).toEqual([kept(T0 + HOLD_SEC), 0]);
    });

    it('a call that may read no more gifts names no moment that is past', async () => {
        const w = world();
        const n = CHAIN_TRIES + 2;
        const { l, go } = await handed(w, n, { ...RULE, holdSec: 60 });
        for (let i = 0; i < CHAIN_TRIES; i++) w.chain.spend(l.pkh[go(i)]!);
        // The holds are over, and one gift that is still there was read a moment ago.
        w.clock.t = T0 + 60;
        expect(await ask(w, l, n, `n${n}`)).toMatchObject({ gift: { i: go(n - 1) } });
        expect(record(w, l).st[go(n - 1)].s).toBe(T0 + 60);
        expect(await ask(w, l, 50, 'm50')).toEqual(BUSY);
        // The next call starts after what that one learned.
        expect(giftOf(await ask(w, l, 50, 'm50'))).toBe(go(CHAIN_TRIES));
    });

    it('somebody told to wait is not told there is none while gifts are there that the call could not ask about', async () => {
        const w = world();
        const l = await link(20, { ...RULE, holdSec: 60 });
        expect(await w.guard.handle('new', l.body, 'giver')).toEqual({ ok: true });
        w.chain.pay(txid(1), l.pkh);
        expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver')).toEqual({ ok: true });
        const go = turns(w, l);
        for (let s = 1; s <= 20; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBe(go(s - 1));
        w.clock.t = T0 + 45;
        expect(await ask(w, l, 50, 'm50')).toEqual(kept(T0 + 60));
        // Eight take theirs home in the quarter of a minute that is left: the list was read too short a while ago to say so.
        for (let i = 0; i < 8; i++) w.chain.spend(l.pkh[go(i)]!);
        w.clock.t = T0 + 60;
        expect(await ask(w, l, 50, 'm50')).toEqual(BUSY);
        // The page asks again two seconds later, and is handed one; so is everybody else, as long as there are gifts.
        w.clock.t = T0 + 62;
        const got = [giftOf(await ask(w, l, 50, 'm50'))];
        for (let s = 51; s < 62; s++) got.push(giftOf(await ask(w, l, s, `m${s}`)));
        expect(got).toEqual(Array.from({ length: 12 }, (_, i) => go(8 + i)));
        expect(await ask(w, l, 70, 'm70')).toEqual(NONE);
    });

    it.each([
        ['while they are still kept', 100, false],
        ['once the holds are over', HOLD_SEC, false],
        ['long after', HOLD_SEC + 3 * GONE_AGAIN_SEC, false],
        ['while they are still kept, the list known', 100, true],
        ['once the holds are over, the list known', HOLD_SEC, true],
    ] as const)('a hundred gifts all taken home and nobody told: "try again" comes to an end, %s', async (_, later, told) => {
        const w = world();
        const n = 100;
        const l = await link(n, RULE);
        expect(await w.guard.handle('new', l.body, 'giver')).toEqual({ ok: true });
        w.chain.pay(txid(1), l.pkh);
        if (told) expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver')).toEqual({ ok: true });
        for (let s = 1; s <= n; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBeGreaterThanOrEqual(0);
        l.pkh.forEach(p => w.chain.spend(p));
        w.clock.t = T0 + later;
        const gone = (): number => record(w, l).st.filter((s: { x?: 1 }) => s.x).length;
        // One page alone, asking as it does when told to try again: after 2, 4, 8, 16 and then every 30 seconds.
        let asks = 0;
        let answer: Answer = { refused: 'busy' };
        for (; asks < 100; asks++) {
            const before = gone();
            answer = await ask(w, l, 500, 'late');
            if (JSON.stringify(answer) !== JSON.stringify(BUSY)) break;
            // Each such answer knows more gifts to be gone than the one before.
            expect(gone()).toBe(before + CHAIN_TRIES);
            w.clock.t += Math.min(30, 2 ** (asks + 1));
        }
        expect(answer).toEqual(NONE);
        expect(asks).toBe(told ? 0 : n / CHAIN_TRIES - 1);
        expect(gone()).toBe(n);
        // And that is what is said from then on, also when what is known of them is old.
        for (const t of [0, 60, GONE_AGAIN_SEC, 2 * GONE_AGAIN_SEC, 86_400]) {
            w.clock.t += t;
            for (let s = 600; s < 625; s++) expect(await ask(w, l, s, `late${s}`)).toEqual(NONE);
        }
    });

    it('gifts known gone that are read again do not hide one that is kept for longer than it takes to read them', async () => {
        const w = world();
        const n = 31;
        const l = await funded(w, n);
        const go = turns(w, l);
        for (let s = 1; s < n; s++) await ask(w, l, s, `n${s}`);
        for (let i = 0; i < n - 1; i++) w.chain.spend(l.pkh[go(i)]!);
        w.clock.t = T0 + FRESH_SEC;
        for (let s = 1; s < n; s++) expect(await ask(w, l, s, `n${s}`)).toMatchObject({ gone: true });
        // The last is handed out late, and what is known of the others is old.
        w.clock.t = T0 + HOLD_SEC + GONE_AGAIN_SEC;
        expect(giftOf(await ask(w, l, n, `n${n}`))).toBe(go(n - 1));
        const until = w.clock.t + HOLD_SEC;
        w.clock.t += FRESH_SEC;
        const answers: Answer[] = [];
        for (let s = 100; s < 110; s++) answers.push(await ask(w, l, s, `m${s}`));
        // Thirty to read again, five a call; the call that read the last of them has no reading left for the one kept.
        expect(answers).toEqual([...Array.from({ length: 6 }, () => BUSY), ...Array.from({ length: 4 }, () => kept(until))]);
    });

    it('a chain that cannot be asked names no moment and ends nothing: try again', async () => {
        const w = world();
        const { l } = await handed(w, 2);
        w.clock.t = T0 + 100;
        w.chain.down = true;
        const before = JSON.stringify(record(w, l));
        expect(await ask(w, l, 3, 'n3')).toEqual(BUSY);
        expect(JSON.stringify(record(w, l))).toBe(before);
        w.chain.down = false;
        expect(await ask(w, l, 3, 'n3')).toEqual(kept(T0 + HOLD_SEC));
        // What was read a moment ago still stands.
        w.chain.down = true;
        w.clock.t += FRESH_SEC - 1;
        expect(await ask(w, l, 3, 'n3')).toEqual(kept(T0 + HOLD_SEC));
    });

    it('a gift called gone that cannot be asked about does not hide one that is kept', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        await ask(w, l, 1, 'n1');
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t = T0 + FRESH_SEC;
        expect(await ask(w, l, 1, 'n1')).toMatchObject({ gone: true });
        w.clock.t = T0 + HOLD_SEC + GONE_AGAIN_SEC;
        expect(giftOf(await ask(w, l, 2, 'n2'))).toBe(go(1));
        w.chain.down = true;
        expect(await ask(w, l, 3, 'n3')).toEqual(kept(w.clock.t + HOLD_SEC));
        // With nothing kept either, the answer is that there is none, and the chain is asked no further.
        w.chain.down = false;
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 2, 'n2')).toMatchObject({ gone: true });
        w.chain.down = true;
        expect(await ask(w, l, 3, 'n3')).toEqual(NONE);
    });

    it('is never told to a seat that says its gift is lost', async () => {
        const w = world();
        const l = await funded(w, 2, { ...RULE, holdSec: 60 });
        const go = turns(w, l);
        await ask(w, l, 1, 'n1');
        w.clock.t = T0 + 50;
        await ask(w, l, 2, 'n2');
        w.clock.t = T0 + 60;
        expect(giftOf(await ask(w, l, 3, 'n3'))).toBe(go(0));
        w.chain.spend(l.pkh[go(0)]!);
        // Another seat is told of the gift that is still kept; the seat that lost its own is told there is none.
        expect(await ask(w, l, 4, 'n4')).toEqual(kept(T0 + 110));
        expect(await ask(w, l, 1, 'n1', { lost: go(0) })).toEqual(NONE);
        // Nor is it handed that gift when its hold is over.
        w.clock.t = T0 + 110;
        expect(await ask(w, l, 1, 'n1', { lost: go(0) })).toEqual(NONE);
    });

    it('a drip in mid-run still names its next round, and an open window its draw', async () => {
        const T = T0 + 600;
        const w = world();
        const l = await funded(w, 4, { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: 3600 }, holdSec: 1800 });
        w.clock.t = T;
        for (const s of [1, 2]) await ask(w, l, s, `n${s}`);
        // The holds end long before the next round; nothing is handed on while gifts are still to come.
        expect(await ask(w, l, 3, 'n3')).toEqual({ wait: T + 3600 });
        w.clock.t = T + 1800;
        expect(await ask(w, l, 3, 'n3')).toEqual({ wait: T + 3600 });
        w.clock.t = T + 3600;
        for (const s of [3, 4]) expect(giftOf(await ask(w, l, s, `n${s}`))).toBeGreaterThanOrEqual(0);
        expect(giftOf(await ask(w, l, 5, 'n5'))).toBeGreaterThanOrEqual(0);

        const v = world();
        const m = await funded(v, 4, { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: 600 }, windowSec: 60, holdSec: 60 });
        v.clock.t = T + 60;
        for (const s of [1, 2]) await ask(v, m, s, `n${s}`);
        v.clock.t = T + 600;
        expect(await ask(v, m, 3, 'n3')).toEqual({ wait: T + 660, draw: true });
    });

    it('a draw\'s winner who finds every gift in other hands is told the same', async () => {
        const T = T0 + 600;
        const w = world();
        const l = await funded(w, 2, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30 });
        const go = turns(w, l);
        w.clock.t = T;
        for (const s of [1, 2]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 30, draw: true });
        w.clock.t = T + 30;
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(0));
        // The giver takes back the gift that was left for the other winner.
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t = T + 40;
        expect(await ask(w, l, 2, 'n2')).toEqual({ ...kept(T + 30 + HOLD_SEC), drawn: { end: T + 30, entries: 2, gifts: 2, holding: 2 } });
    });

    it('whatever happens to the gifts, the moment named is after now, at most one hold away, and asking then moves on', async () => {
        // A small generator of its own, so that a run that fails can be run again.
        let state = 12345;
        const chance = (n: number): number => {
            state = (state * 1103515245 + 12345) & 0x7fffffff;
            return Math.floor((state / 0x80000000) * n);
        };
        let named = 0;
        for (let round = 0; round < 60; round++) {
            const w = world();
            const n = 2 + chance(5);
            const holdSec = [60, 180, undefined, 1800][round % 4] as 60 | 180 | 1800 | undefined;
            const hold = holdSec ?? HOLD_SEC;
            const l = await funded(w, n, { ...RULE, perNet: 100, ...(holdSec !== undefined ? { holdSec } : {}) });
            // One who waits, and asks exactly when it is told to.
            for (let s = 1; s <= n; s++) {
                w.clock.t += chance(20);
                await ask(w, l, s, 'net');
            }
            let due: number | null = null;
            for (let step = 0; step < 60; step++) {
                w.clock.t += due !== null && chance(3) === 0 ? Math.max(0, due - w.clock.t) : chance(Math.ceil(hold / 3));
                if (chance(4) === 0) w.chain.spend(l.pkh[chance(n)]!);
                w.chain.down = chance(8) === 0;
                const who = chance(3) === 0 ? 1 + chance(n + 2) : 500;
                const a = await ask(w, l, who, 'net');
                if (who === 500 && 'gift' in a) break;
                if (!('kept' in a)) continue;
                named++;
                expect(a.wait).toBeGreaterThan(w.clock.t);
                expect(a.wait).toBeLessThanOrEqual(w.clock.t + hold);
                // Asked again in the same second it says the same.
                w.chain.down = false;
                const again = await ask(w, l, who, 'net');
                if ('wait' in again) expect(again.wait).toBeGreaterThan(w.clock.t);
                // At the moment itself it never names that moment again.
                due = a.wait;
                if (chance(2) === 0) {
                    w.clock.t = a.wait;
                    const then = await ask(w, l, who, 'net');
                    if ('wait' in then) expect(then.wait).toBeGreaterThan(w.clock.t);
                }
            }
        }
        expect(named).toBeGreaterThan(50);
    });
});

describe('what one ask may spend', () => {
    it('stays within the calls the host gives a request, at its dearest', async () => {
        const w = world();
        const n = 30;
        const l = await link(n, { ...RULE, perNet: 100, password: true, holdSec: 60 });
        await w.guard.handle('new', l.body, 'giver');
        // As many transactions as a giver may name, all of which pay two of the gifts; the others are read place by place.
        const txids = Array.from({ length: 12 }, (_, i) => txid(i + 1));
        const go = turns(w, l);
        for (const t of txids) w.chain.pay(t, [go.pkh[n - 1]!, go.pkh[n - 2]!]);
        w.chain.fund(l.pkh);
        expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids }, 'giver')).toEqual({ ok: true });
        for (let s = 0; s < n - 5; s++) await ask(w, l, s, 'net');
        w.clock.t = T0 + 55;
        for (let s = n - 5; s < n; s++) await ask(w, l, s, 'net');
        // All were taken home, and the guard knows of none.
        for (let i = 0; i < n; i++) w.chain.spend(l.pkh[go(i)]!);
        w.clock.t = T0 + 80;
        // A guard that remembers nothing, as each request of the host has.
        const fresh = makeGuard({ store: w.store, marks: w.marks, entries: w.entries, chain: w.chain, clock: w.clock, random: { bytes: k => new Uint8Array(k) }, salt: w.salt, unpaidNew: true });
        for (let s = 0; s < 8; s++) {
            const before = [w.store.gets + w.store.puts + w.marks.bumps, w.chain.reads + w.chain.txReads];
            await fresh.handle('ask', { lid: l.lid, kProof: l.kProof, pwProof: l.pwProof, seat: seat(200 + s) }, 'net');
            const sql = w.store.gets + w.store.puts + w.marks.bumps - before[0]!;
            const chain = w.chain.reads + w.chain.txReads - before[1]!;
            expect(sql).toBeLessThanOrEqual(SQL_CALLS_MOST);
            expect(sql + chain).toBeLessThanOrEqual(CALLS_MOST);
            w.clock.t += FRESH_SEC;
        }
    });
});
