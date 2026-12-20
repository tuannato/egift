// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC, type Rule } from '../../src/core/guard/rule';
import { AGAIN_ALL_MS, AGAIN_MOST_MS, AGAIN_MS, FRESH_SEC, IDLE_LOOK_SEC, IDLE_SEC, KEEP_GONE_SEC, KEEP_LOOK_SEC, KEEP_SEC, KEEP_UNFUNDED_SEC, LOOK_FRESH_SEC, LOOP_MAX, NEW_PER_HOUR, TXIDS_MAX, linkTag } from './guard';
import { RULE, T0, ask, funded, giftOf, link, record, seat, txid, turns, world } from './testkit';
import { BODY_MAX, b64 } from './wire';

const DAY = 86400;
const UNKNOWN = { refused: 'unknown' };
const BAD = { refused: 'bad' };

describe('new', () => {
    it('keeps a link, answers the same body again with ok, and refuses another body for a link it holds', async () => {
        const w = world();
        const l = await link(3);
        expect(await w.guard.handle('new', l.body, 'n1')).toEqual({ ok: true });
        const kept = w.store.rows.get(l.lid)!.data;
        // "Try again" sends the identical body, as text too.
        expect(await w.guard.handleText('new', JSON.stringify(l.body), 'n1')).toEqual({ ok: true });
        const other = await link(3);
        for (const body of [
            { ...l.body, gifts: other.body.gifts },
            { ...l.body, gifts: [l.body.gifts[1], l.body.gifts[0], l.body.gifts[2]] },
            { ...l.body, kHash: other.body.kHash },
            { ...l.body, pwHash: other.body.pwHash },
            { ...l.body, giverHash: other.body.giverHash },
            { ...l.body, rule: { ...RULE, perNet: 1 } },
        ]) {
            expect(await w.guard.handle('new', body, 'n1')).toEqual({ refused: 'exists' });
        }
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
    });

    it('still answers ok to the same body after gifts were handed out, and changes nothing', async () => {
        const w = world();
        const l = await funded(w, 3);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        const kept = w.store.rows.get(l.lid)!.data;
        expect(await w.guard.handle('new', l.body, 'n1')).toEqual({ ok: true });
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
    });

    it('takes two gifts and a thousand, and neither one nor a thousand and one', async () => {
        const w = world();
        for (const [n, ok] of [
            [1, false],
            [2, true],
            [100, true],
            [101, true],
            [1000, true],
            [1001, false],
        ] as const) {
            const l = await link(n);
            expect(await w.guard.handle('new', l.body, 'n1'), String(n)).toEqual(ok ? { ok: true } : BAD);
            expect(w.store.rows.has(l.lid)).toBe(ok);
        }
    });

    it('a record of a hundred gifts stays small: empty, handed out, held twice, and with the giver\'s transactions', async () => {
        const w = world();
        const l = await funded(w, 100);
        const go = turns(w, l);
        const fresh = w.store.rows.get(l.lid)!.data.length;
        for (let s = 0; s < 100; s++) expect(giftOf(await ask(w, l, s, `net-${s}`))).toBe(go(s));
        const handed = w.store.rows.get(l.lid)!.data.length;
        w.clock.t += 900;
        for (let s = 100; s < 200; s++) expect(giftOf(await ask(w, l, s, `net-${s}`))).toBe(go(s - 100));
        const twice = w.store.rows.get(l.lid)!.data.length;
        expect(await ask(w, l, 200, 'net-200')).toEqual({ none: true });
        const txids = Array.from({ length: TXIDS_MAX }, (_, n) => txid(n + 1));
        txids.forEach((t, n) => w.chain.pay(t, l.pkh.slice(n * 9, n === 11 ? 100 : n * 9 + 9)));
        expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids }, 'giver')).toEqual({ ok: true });
        const most = w.store.rows.get(l.lid)!.data.length;
        expect([fresh, handed, twice, most]).toEqual([FRESH_100, HANDED_100, TWICE_100, MOST_100]);
    });

    it('refuses every malformed field, and stores nothing', async () => {
        const w = world();
        const l = await link(3);
        const g0 = l.body.gifts[0]!;
        const bytes = (n: number): string => b64(new Uint8Array(n).fill(9));
        const withGift = (g: unknown): unknown => ({ ...l.body, gifts: [g, l.body.gifts[1], l.body.gifts[2]] });
        const bodies: [string, unknown][] = [
            ['null', null],
            ['a string', 'new'],
            ['an array', [l.body]],
            ['no lid', { ...l.body, lid: undefined }],
            ['a field too many', { ...l.body, lang: 'en' }],
            ['a field missing', (({ giverHash: _g, ...rest }) => rest)(l.body)],
            ['lid of 15 bytes', { ...l.body, lid: bytes(15) }],
            ['lid of 17 bytes', { ...l.body, lid: bytes(17) }],
            ['lid as a number', { ...l.body, lid: 7 }],
            ['lid with padding', { ...l.body, lid: `${l.lid}==` }],
            ['lid outside the alphabet', { ...l.body, lid: `${l.lid.slice(0, 21)}+` }],
            // The last character of sixteen bytes carries two bits of them: 'B' sets a bit that belongs to no byte.
            ['lid spelled another way', { ...l.body, lid: `${l.lid.slice(0, 21)}B` }],
            ['kHash of 31 bytes', { ...l.body, kHash: bytes(31) }],
            ['pwHash of 33 bytes', { ...l.body, pwHash: bytes(33) }],
            ['giverHash of 20 bytes', { ...l.body, giverHash: bytes(20) }],
            ['two hashes alike', { ...l.body, pwHash: l.body.kHash }],
            ['the giver hash like the proof of K', { ...l.body, giverHash: l.body.kHash }],
            ['gifts not a list', { ...l.body, gifts: { 0: g0, length: 3 } }],
            ['no gifts', { ...l.body, gifts: [] }],
            // A sealed key is the 12-byte nonce, the key and the tag: 48 bytes are not one.
            ['sealed of 48 bytes', withGift({ ...g0, sealed: bytes(48) })],
            ['sealed of 59 bytes', withGift({ ...g0, sealed: bytes(59) })],
            ['sealed of 61 bytes', withGift({ ...g0, sealed: bytes(61) })],
            ['pkh of 19 bytes', withGift({ ...g0, pkh: bytes(19) })],
            ['pkh of 32 bytes', withGift({ ...g0, pkh: bytes(32) })],
            ['a gift with a field too many', withGift({ ...g0, i: 0 })],
            ['a gift without its place', withGift({ sealed: g0.sealed })],
            ['a gift that is null', withGift(null)],
            ['a gift that is a list', withGift([g0.sealed, g0.pkh])],
            ['one place twice', withGift({ sealed: g0.sealed, pkh: l.body.gifts[1]!.pkh })],
            ['no rule', { ...l.body, rule: null }],
            ['a rule with a field too many', { ...l.body, rule: { ...RULE, turnstile: true } }],
            ['a rule of another version', { ...l.body, rule: { ...RULE, v: 2 } }],
            ['a rule as its text', { ...l.body, rule: JSON.stringify(RULE) }],
            ['a time off the minute', { ...l.body, rule: { ...RULE, when: { kind: 'at', t: T0 + 1 } } }],
            ['a drip of more than a link can hold', { ...l.body, rule: { ...RULE, when: { kind: 'drip', t: T0, k: 1001, everySec: 60 } } }],
            ['a rule of the first shape', { ...l.body, rule: { v: 1, when: { kind: 'now' }, window: false, perNet: 2, password: false } }],
            ['a window on gifts handed out now', { ...l.body, rule: { ...RULE, windowSec: 30 } }],
            ['a window of five seconds', { ...l.body, rule: { ...RULE, when: { kind: 'at', t: T0 }, windowSec: 5 } }],
            ['a window as long as a drip\'s round', { ...l.body, rule: { ...RULE, when: { kind: 'drip', t: T0, k: 1, everySec: 60 }, windowSec: 60 } }],
            ['a password that is not yes or no', { ...l.body, rule: { ...RULE, password: 1 } }],
        ];
        for (const [name, body] of bodies) expect(await w.guard.handle('new', body, 'n1'), name).toEqual(BAD);
        expect(w.store.rows.size).toBe(0);
        expect(w.store.gets).toBe(0);
        expect(await w.guard.handle('new', l.body, 'n1')).toEqual({ ok: true });
    });

    it('there is no rule without a cap per network: a whole number from one to a thousand, the giver\'s choice', async () => {
        const w = world();
        const rules: [unknown, boolean][] = [
            [{ ...RULE, perNet: 0 }, false],
            [{ ...RULE, perNet: null }, false],
            [{ ...RULE, perNet: 1001 }, false],
            [{ ...RULE, perNet: 101 }, true],
            [{ ...RULE, perNet: 2.5 }, false],
            [(({ perNet: _p, ...rest }) => rest)(RULE), false],
            [{ ...RULE, perNet: 1 }, true],
            [{ ...RULE, perNet: 30 }, true],
            [{ ...RULE, perNet: 100, when: { kind: 'drip', t: T0, k: 1, everySec: 60 }, windowSec: 59 }, true],
        ];
        for (const [rule, ok] of rules) {
            const body = { ...(await link(3)).body, rule };
            expect(await w.guard.handle('new', body, 'n1'), JSON.stringify(rule)).toEqual(ok ? { ok: true } : BAD);
        }
    });

    it('one network makes twenty links an hour, then is told busy; another network is not', async () => {
        const w = world();
        for (let i = 0; i < NEW_PER_HOUR; i++) expect(await w.guard.handle('new', (await link(2)).body, 'n1')).toEqual({ ok: true });
        const l = await link(2);
        expect(await w.guard.handle('new', l.body, 'n1')).toEqual({ refused: 'busy' });
        expect(w.store.rows.has(l.lid)).toBe(false);
        expect(await w.guard.handle('new', l.body, 'n2')).toEqual({ ok: true });
        // The same body again is no new link and is not counted.
        expect(await w.guard.handle('new', l.body, 'n1')).toEqual({ ok: true });
        w.clock.t += 3600;
        expect(await w.guard.handle('new', (await link(2)).body, 'n1')).toEqual({ ok: true });
    });

    it('two pages making the same link at once both hear ok, and one record is kept', async () => {
        const w = world();
        const l = await link(4);
        const answers = await Promise.all([w.guard.handle('new', l.body, 'n1'), w.guard.handle('new', l.body, 'n1')]);
        expect(answers).toEqual([{ ok: true }, { ok: true }]);
        expect(w.store.rows.get(l.lid)!.version).toBe(1);
    });
});

// The sizes of a hundred gifts' record in characters, pinned so that a change of the record's shape is seen.
// Each is 29 characters more than before every link had an order of its own: `,"o":"` and its 22 characters, closed.
const FRESH_100 = 11_948;
const HANDED_100 = 21_725;
const TWICE_100 = 28_215;
const MOST_100 = 29_642;

describe('look', () => {
    it('says the rule, how many are left and whether a password is asked, and nothing that is kept secret', async () => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, password: true });
        const a = await w.guard.handle('look', { lid: l.lid }, 'n1');
        expect(a).toEqual({ look: { when: { kind: 'now' }, windowSec: 0, windowEnd: null, perNet: 2, password: true, count: 4, left: 4, exact: false, free: 4, next: null, now: T0 } });
        const text = JSON.stringify(a);
        for (const secret of [l.body.kHash, l.body.pwHash, l.body.giverHash, l.pkh[0]!, l.body.gifts[0]!.sealed, record(w, l).o]) expect(text).not.toContain(secret);
    });

    it('answers a link it never held, one it forgot and one that was dropped in one way', async () => {
        const w = world();
        const l = await funded(w, 2);
        const dropped = await funded(w, 2);
        await w.guard.handle('drop', { lid: dropped.lid, giverProof: dropped.giverProof }, 'giver');
        const never = await w.guard.handle('look', { lid: (await link(2)).lid }, 'n1');
        expect(never).toEqual(UNKNOWN);
        expect(await w.guard.handle('look', { lid: dropped.lid }, 'n1')).toEqual(never);
        w.clock.t += KEEP_SEC;
        expect(await w.guard.handle('look', { lid: l.lid }, 'n1')).toEqual(never);
    });

    it('never asks the chain about a place, and writes nothing, however old the link', async () => {
        const w = world();
        const l = await link(3);
        await w.guard.handle('new', l.body, 'n1');
        const puts = w.store.puts;
        for (const age of [0, DAY, KEEP_UNFUNDED_SEC + 1, 100 * DAY]) {
            w.clock.t = T0 + age;
            expect(await w.guard.handle('look', { lid: l.lid }, 'n1')).toMatchObject({ look: { left: 3 } });
        }
        expect([w.chain.reads, w.chain.txReads, w.store.puts - puts]).toEqual([0, 0, 0]);
    });

    it('without the giver\'s transactions, counts a gift as left until its holder is read to have lost it', async () => {
        const w = world();
        const l = await funded(w, 3);
        const go = turns(w, l);
        const look = async (): Promise<unknown> => {
            const a = await w.guard.handle('look', { lid: l.lid }, 'n9');
            return 'look' in a ? [a.look.left, a.look.free, a.look.exact] : a;
        };
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(await look()).toEqual([3, 2, false]);
        // The seat takes its gift; the guard learns of it when that seat asks again.
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += FRESH_SEC;
        expect(await look()).toEqual([3, 2, false]);
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: go(0) }, gone: true });
        expect(await look()).toEqual([2, 2, false]);
    });

    it('says its own clock in every look, so that a page counts down to the moments it names by that clock', async () => {
        const w = world();
        const l = await funded(w, 3, { ...RULE, when: { kind: 'at', t: T0 + 600 } });
        const look = async (): Promise<{ now: number; next: number | null }> => {
            const a = await w.guard.handle('look', { lid: l.lid }, 'n9');
            if (!('look' in a)) throw new Error('no look');
            return { now: a.look.now, next: a.look.next };
        };
        expect(await look()).toEqual({ now: T0, next: T0 + 600 });
        w.clock.t = T0 + 599;
        expect(await look()).toEqual({ now: T0 + 599, next: T0 + 600 });
        w.clock.t = T0 + 600;
        expect(await look()).toEqual({ now: T0 + 600, next: null });
    });

    it('names the next moment: the set time, then nothing', async () => {
        const w = world();
        const l = await funded(w, 3, { ...RULE, when: { kind: 'at', t: T0 + 600 } });
        const next = async (): Promise<unknown> => {
            const a = await w.guard.handle('look', { lid: l.lid }, 'n9');
            return 'look' in a ? a.look.next : a;
        };
        expect(await next()).toBe(T0 + 600);
        w.clock.t = T0 + 600;
        expect(await next()).toBeNull();
    });

    it('names the next moment of a drip: its start, each round that still brings a gift, then nothing', async () => {
        const w = world();
        const l = await funded(w, 5, { ...RULE, when: { kind: 'drip', t: T0 + 60, k: 2, everySec: 120 } });
        const next = async (at: number): Promise<unknown> => {
            w.clock.t = at;
            const a = await w.guard.handle('look', { lid: l.lid }, 'n9');
            return 'look' in a ? a.look.next : a;
        };
        expect(await next(T0)).toBe(T0 + 60);
        expect(await next(T0 + 60)).toBe(T0 + 180);
        expect(await next(T0 + 179)).toBe(T0 + 180);
        expect(await next(T0 + 180)).toBe(T0 + 300);
        // The third round lets the fifth gift out: there is none after it.
        expect(await next(T0 + 300)).toBeNull();
    });

    it('says how long a window lasts and, while one is open, when it ends', async () => {
        const w = world();
        const l = await funded(w, 3, { ...RULE, when: { kind: 'at', t: T0 + 600 }, windowSec: 45 });
        const at = async (t: number): Promise<unknown> => {
            w.clock.t = t;
            const a = await w.guard.handle('look', { lid: l.lid }, 'n9');
            return 'look' in a ? [a.look.windowSec, a.look.windowEnd, a.look.next] : a;
        };
        expect(await at(T0)).toEqual([45, null, T0 + 600]);
        expect(await at(T0 + 600)).toEqual([45, T0 + 645, T0 + 645]);
        expect(await at(T0 + 644)).toEqual([45, T0 + 645, T0 + 645]);
        expect(await at(T0 + 645)).toEqual([45, null, null]);
    });

    it('refuses a body that is not a look', async () => {
        const w = world();
        const l = await funded(w, 2);
        for (const body of [null, {}, { lid: 5 }, { lid: l.lid.slice(1) }, { lid: l.lid, kProof: l.kProof }, [l.lid], { lid: [l.lid] }]) {
            expect(await w.guard.handle('look', body, 'n1'), JSON.stringify(body)).toEqual(BAD);
        }
    });
});

describe('funded: what is left, by the chain', () => {
    const paid = async (n: number, halves = false): Promise<{ w: ReturnType<typeof world>; l: Awaited<ReturnType<typeof link>>; txids: string[] }> => {
        const w = world();
        const l = await link(n);
        await w.guard.handle('new', l.body, 'giver');
        const txids = halves ? [txid(1), txid(2)] : [txid(1)];
        if (halves) {
            w.chain.pay(txid(1), l.pkh.slice(0, n >> 1));
            w.chain.pay(txid(2), l.pkh.slice(n >> 1));
        } else w.chain.pay(txid(1), l.pkh);
        return { w, l, txids };
    };
    const left = async (w: ReturnType<typeof world>, lid: string): Promise<unknown> => {
        const a = await w.guard.handle('look', { lid }, 'n9');
        return 'look' in a ? [a.look.left, a.look.free, a.look.exact] : a;
    };

    it('takes the giver\'s list of transactions, the same list again, and another in its place', async () => {
        const { w, l, txids } = await paid(4, true);
        const body = { lid: l.lid, giverProof: l.giverProof, txids };
        expect(await w.guard.handle('funded', body, 'giver')).toEqual({ ok: true });
        expect(record(w, l).tx).toEqual(txids);
        expect(record(w, l).rt).toBe(T0);
        expect(record(w, l).f).toBe(T0);
        w.clock.t += 5;
        expect(await w.guard.handle('funded', body, 'giver')).toEqual({ ok: true });
        expect(record(w, l).tx).toEqual(txids);
        // Another list (the giver paid again): it replaces the first, and gifts it does not pay are no longer counted by it.
        expect(await w.guard.handle('funded', { ...body, txids: [txid(2)] }, 'giver')).toEqual({ ok: true });
        expect(record(w, l).tx).toEqual([txid(2)]);
        expect(record(w, l).st.map((s: { c?: 1 }) => s.c ?? 0)).toEqual([0, 0, 1, 1]);
        expect(await left(w, l.lid)).toEqual([4, 4, false]);
    });

    it('is the giver\'s alone, and refuses what is not a list of transactions or does not pay the gifts', async () => {
        const { w, l, txids } = await paid(3);
        const body = { lid: l.lid, giverProof: l.giverProof, txids };
        expect(await w.guard.handle('funded', { ...body, giverProof: l.kProof }, 'x')).toEqual(UNKNOWN);
        expect(await w.guard.handle('funded', { ...body, lid: (await link(2)).lid }, 'x')).toEqual(UNKNOWN);
        const other = await link(2);
        w.chain.pay(txid(9), other.pkh);
        const bodies: [string, unknown][] = [
            ['null', null],
            ['no list', { lid: l.lid, giverProof: l.giverProof }],
            ['a field too many', { ...body, rule: RULE }],
            ['an empty list', { ...body, txids: [] }],
            ['thirteen', { ...body, txids: Array.from({ length: 13 }, (_, n) => txid(n + 1)) }],
            ['one twice', { ...body, txids: [txid(1), txid(1)] }],
            ['a short name', { ...body, txids: [txid(1).slice(1)] }],
            ['a name in capitals', { ...body, txids: ['AB'.repeat(32)] }],
            ['a name that is a number', { ...body, txids: [1] }],
            ['a list that is a text', { ...body, txids: txid(1) }],
            ['a short proof', { ...body, giverProof: l.giverProof.slice(1) }],
            ['a short lid', { ...body, lid: l.lid.slice(1) }],
            ['transactions that pay other places', { ...body, txids: [txid(9)] }],
        ];
        for (const [name, b] of bodies) expect(await w.guard.handle('funded', b, 'giver'), name).toEqual(BAD);
        expect(record(w, l).tx).toBeUndefined();
        // A transaction the chain does not have yet is not taken: the page is told to try again.
        expect(await w.guard.handle('funded', { ...body, txids: [txid(5)] }, 'giver')).toEqual({ refused: 'busy' });
        expect(await w.guard.handle('funded', { ...body, txids: [...txids, txid(5)] }, 'giver')).toEqual({ refused: 'busy' });
        expect(record(w, l).tx).toBeUndefined();
        expect(await left(w, l.lid)).toEqual([3, 3, false]);
    });

    it('a look says what is left exactly, reading the transactions at most once in thirty seconds and never a place', async () => {
        const { w, l, txids } = await paid(6, true);
        const go = turns(w, l);
        await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids }, 'giver');
        const reads = w.chain.txReads;
        expect(await left(w, l.lid)).toEqual([6, 6, true]);
        // Two receivers take their gifts and the giver takes one back with the root link: nobody tells the guard.
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        for (const i of [go(0), go(1), go(5)]) w.chain.spend(l.pkh[i]!);
        w.clock.t = T0 + LOOK_FRESH_SEC - 1;
        expect(await left(w, l.lid)).toEqual([6, 4, true]);
        expect(w.chain.txReads).toBe(reads);
        w.clock.t = T0 + LOOK_FRESH_SEC;
        expect(await left(w, l.lid)).toEqual([3, 3, true]);
        expect(w.chain.txReads).toBe(reads + 2);
        for (let n = 0; n < 5; n++) expect(await left(w, l.lid)).toEqual([3, 3, true]);
        expect(w.chain.txReads).toBe(reads + 2);
        expect(w.chain.reads).toBe(0);
        // A chain that does not answer leaves the last reading standing.
        w.chain.down = true;
        w.clock.t += 600;
        expect(await left(w, l.lid)).toEqual([3, 3, true]);
    });

    it('a gift nobody was handed and whose funding output is spent is gone after one look at its place; one that was handed, with none', async () => {
        const { w, l, txids } = await paid(4);
        const go = turns(w, l);
        await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids }, 'giver');
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t = T0 + FRESH_SEC;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(2));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(3));
        expect(await ask(w, l, 3, 'c')).toEqual({ wait: T0 + FRESH_SEC + HOLD_SEC, kept: true });
        // Each of the two was read once at its place (the giver may have paid it again), and never again.
        expect(w.chain.reads).toBe(2);
        expect(go.all.map(i => record(w, l).st[i].x ?? 0)).toEqual([1, 1, 0, 0]);
        // The holder is told its gift is gone from the reading of the transactions alone.
        w.chain.spend(l.pkh[go(2)]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: go(2) }, gone: true });
        expect(await ask(w, l, 4, 'd')).toEqual({ wait: T0 + FRESH_SEC + HOLD_SEC, kept: true });
        expect(w.chain.reads).toBe(2);
    });

    it('gifts the transactions do not pay are still read place by place', async () => {
        const w = world();
        const l = await link(4);
        await w.guard.handle('new', l.body, 'giver');
        const go = turns(w, l);
        w.chain.pay(txid(1), go.pkh.slice(0, 2));
        w.chain.fund(go.pkh.slice(2));
        await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver');
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t = T0 + FRESH_SEC;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(2));
        // The two whose outputs are spent, once each, and the one that was handed out.
        expect(w.chain.reads).toBe(3);
        expect(await left(w, l.lid)).toEqual([2, 1, false]);
    });
});

describe('drop', () => {
    it('ends the link for the giver proof, and for nothing else', async () => {
        const w = world();
        const l = await funded(w, 3);
        const puts = w.store.puts;
        // The proof of K is not the giver's: whoever has the posted link cannot drop it.
        expect(await w.guard.handle('drop', { lid: l.lid, giverProof: l.kProof }, 'n1')).toEqual(UNKNOWN);
        expect(await w.guard.handle('drop', { lid: (await link(2)).lid, giverProof: l.giverProof }, 'n1')).toEqual(UNKNOWN);
        expect(record(w, l).sealed).toHaveLength(3);
        expect(w.store.puts).toBe(puts);
        expect(await w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'n1')).toEqual({ ok: true });
        // Nothing of the link is kept but that its name was taken, and since when.
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
        expect(await w.guard.handle('look', { lid: l.lid }, 'n1')).toEqual(UNKNOWN);
        expect(await ask(w, l, 1, 'a')).toEqual(UNKNOWN);
        expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'n1')).toEqual(UNKNOWN);
        // A second drop finds nothing, and says what is said of a link that never was.
        expect(await w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'n1')).toEqual(UNKNOWN);
    });

    it('the name of a dropped or forgotten link stays taken until the link would have ended', async () => {
        const w = world();
        const l = await funded(w, 2);
        await w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'giver');
        // Another body under the same name, with the right proof of K: refused, the name stays the first link's.
        const junk = await link(2);
        const squat = { ...junk.body, lid: l.lid, kHash: l.body.kHash };
        expect(await w.guard.handle('new', squat, 'evil')).toEqual({ refused: 'exists' });
        // The giver's own body is refused the same: a dropped link does not come back.
        expect(await w.guard.handle('new', l.body, 'giver')).toEqual({ refused: 'exists' });
        w.clock.t = T0 + KEEP_SEC - 1;
        expect(await w.guard.handle('new', squat, 'evil')).toEqual({ refused: 'exists' });
        expect(await ask(w, l, 1, 'victim')).toEqual(UNKNOWN);
        // After 400 days no page asks for it any more, and the name is free.
        w.clock.t = T0 + KEEP_SEC;
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toEqual(UNKNOWN);
        expect(w.store.rows.has(l.lid)).toBe(false);
    });

    it('refuses a body that is not a drop', async () => {
        const w = world();
        const l = await funded(w, 2);
        for (const body of [
            null,
            { lid: l.lid },
            { giverProof: l.giverProof },
            { lid: l.lid, giverProof: l.giverProof.slice(1) },
            { lid: l.lid, giverProof: `${l.giverProof}A` },
            { lid: l.lid, giverProof: 1 },
            { lid: `${l.lid}A`, giverProof: l.giverProof },
            { lid: l.lid, giverProof: l.giverProof, seat: seat(1) },
        ]) {
            expect(await w.guard.handle('drop', body, 'n1'), JSON.stringify(body)).toEqual(BAD);
        }
        expect(record(w, l).sealed).toHaveLength(2);
    });
});

describe('forgetting', () => {
    it('forgets every link 400 days after it was made, when it is next touched', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        w.clock.t = T0 + KEEP_SEC - 1;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        w.clock.t = T0 + KEEP_SEC;
        expect(w.store.rows.has(l.lid)).toBe(true);
        expect(await ask(w, l, 1, 'a')).toEqual(UNKNOWN);
        expect(w.store.rows.has(l.lid)).toBe(false);
        // The name is free again.
        expect(await w.guard.handle('new', l.body, 'n1')).toEqual({ ok: true });
    });

    it('forgets a link 30 days after its last gift became known gone', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t = T0 + DAY;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        // One gift is still not known gone: the thirty days have not begun.
        w.clock.t = T0 + 40 * DAY;
        expect(await ask(w, l, 2, 'b')).toMatchObject({ gone: true });
        expect(record(w, l).z).toBe(T0 + 40 * DAY);
        w.clock.t = T0 + 40 * DAY + KEEP_GONE_SEC - 1;
        expect(await w.guard.handle('look', { lid: l.lid }, 'n1')).toMatchObject({ look: { left: 0 } });
        w.clock.t = T0 + 40 * DAY + KEEP_GONE_SEC;
        expect(await w.guard.handle('look', { lid: l.lid }, 'n1')).toEqual(UNKNOWN);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
    });

    it('a gift that comes back stops the thirty days', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t = T0 + DAY;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        expect(await ask(w, l, 2, 'b')).toMatchObject({ gone: true });
        expect(record(w, l).z).toBe(T0 + DAY);
        w.chain.fund([l.pkh[go(1)]!]);
        // Handed out at the start, a day ago: the hold it is told of is long over.
        expect(await ask(w, l, 2, 'b')).toEqual({ gift: { i: go(1), ...l.body.gifts[go(1)] }, places: l.pkh, held: T0 + HOLD_SEC });
        expect(record(w, l).z).toBe(0);
    });

    it('forgets a link nobody paid for only after reading every gift as not there, a few with each ask', async () => {
        const w = world();
        const l = await link(12);
        await w.guard.handle('new', l.body, 'n1');
        w.clock.t = T0 + KEEP_UNFUNDED_SEC - 1;
        expect(await ask(w, l, 1, 'a')).toEqual({ refused: 'unfunded' });
        expect(record(w, l).e).toBeUndefined();
        w.clock.t = T0 + KEEP_UNFUNDED_SEC;
        // A chain that does not answer forgets nothing.
        w.chain.down = true;
        expect(await ask(w, l, 1, 'a')).toEqual({ refused: 'busy' });
        expect(record(w, l).e).toBeUndefined();
        w.chain.down = false;
        expect(await ask(w, l, 1, 'a')).toEqual({ refused: 'unfunded' });
        expect(record(w, l).e).toBe(5);
        expect(await ask(w, l, 1, 'a')).toEqual({ refused: 'unfunded' });
        expect(record(w, l).e).toBe(10);
        expect(await ask(w, l, 1, 'a')).toEqual(UNKNOWN);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
    });

    it('keeps a link whose paid gifts are not the first five, however old', async () => {
        const w = world();
        const l = await link(10, { ...RULE, when: { kind: 'at', t: T0 + 20 * DAY } });
        await w.guard.handle('new', l.body, 'g');
        const go = turns(w, l);
        w.chain.fund(l.pkh.slice(5));
        // Before two hours nothing is read and nothing is forgotten, a timed link too.
        w.clock.t = T0 + KEEP_UNFUNDED_SEC - 1;
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toMatchObject({ look: { count: 10 } });
        expect(await ask(w, l, 1, 'a')).toEqual({ wait: T0 + 20 * DAY });
        expect(record(w, l).e).toBeUndefined();
        expect(w.chain.reads).toBe(0);
        w.clock.t = T0 + KEEP_UNFUNDED_SEC;
        // Five gifts read as not there is as far as one ask goes. The old link's gifts are read by their numbers
        // (`e`), the first five; the next ask reads the next five, and the link is seen paid.
        expect(await ask(w, l, 1, 'a')).toEqual({ wait: T0 + 20 * DAY });
        expect(record(w, l).e).toBe(5);
        expect(await ask(w, l, 1, 'a')).toEqual({ wait: T0 + 20 * DAY });
        expect(record(w, l).f).toBe(T0 + KEEP_UNFUNDED_SEC);
        expect(record(w, l).e).toBeUndefined();
        // At its time it hands out a gift that is paid for.
        w.clock.t = T0 + 20 * DAY;
        let got = -1;
        for (let n = 0; n < 3 && got < 0; n++) got = giftOf(await ask(w, l, 1, 'a'));
        expect(got).toBe(go.all.find(i => i >= 5));
    });

    it('keeps a link the giver named the transactions of, with no look at a place', async () => {
        const w = world();
        const l = await link(10, { ...RULE, when: { kind: 'at', t: T0 + 20 * DAY } });
        await w.guard.handle('new', l.body, 'g');
        w.chain.pay(txid(1), l.pkh);
        await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'g');
        w.clock.t = T0 + 19 * DAY;
        expect(await ask(w, l, 1, 'a')).toEqual({ wait: T0 + 20 * DAY });
        expect(w.chain.reads).toBe(0);
    });

    it('deletes and buries only the record it read: one that changed meanwhile stays', async () => {
        const w = world();
        const l = await funded(w, 2);
        const row = w.store.rows.get(l.lid)!;
        expect(await w.store.delete(l.lid, row.version + 1)).toBe(false);
        expect(w.store.rows.has(l.lid)).toBe(true);
        // Another guard on the same store hands a gift out while this one is about to drop the link.
        const other = world();
        let raced = false;
        w.store.beforePut = async (_lid, data) => {
            if (raced || !data.includes('"dead"')) return;
            raced = true;
            w.store.rows.set(l.lid, { version: w.store.rows.get(l.lid)!.version + 1, data: w.store.rows.get(l.lid)!.data });
        };
        expect(await w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'g')).toEqual({ ok: true });
        // The first write of the tombstone lost to the change, and the second, on the changed record, won.
        expect(raced).toBe(true);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
        expect(other.store.rows.size).toBe(0);
    });
});

describe('the door', () => {
    it('refuses an operation it does not know, a body too long in bytes, and text that is not JSON', async () => {
        const w = world();
        const l = await funded(w, 2);
        expect(await w.guard.handle('take', { lid: l.lid }, 'n1')).toEqual(BAD);
        expect(await w.guard.handle('__proto__', { lid: l.lid }, 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('look', '{"lid":', 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('look', `{"lid":"${l.lid}"${' '.repeat(BODY_MAX)}}`, 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('look', `{"lid":"${l.lid}","__proto__":{"x":1}}`, 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('look', `{"lid":"${l.lid}"}`, 'n1')).toMatchObject({ look: { count: 2 } });
        // Twelve thousand letters of two bytes each are within the limit as characters, and over it as bytes.
        const wide = `{"lid":"${l.lid}"${' '.repeat(100)}}`;
        expect(await w.guard.handleText('look', wide, 'n1')).toMatchObject({ look: { count: 2 } });
        const gets = w.store.gets;
        expect(await w.guard.handleText('look', JSON.stringify({ lid: l.lid, x: 'é'.repeat(12_500) }), 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('ask', `${'['.repeat(11_000)}${']'.repeat(11_000)}`, 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('new', `${'{"a":'.repeat(4000)}1${'}'.repeat(4000)}`, 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('new', JSON.stringify(l.body).replace('{', '{"lid":"x",'), 'n1')).toEqual({ ok: true });
        expect(w.store.gets - gets).toBe(1);
    });

    it('does nothing for a caller whose network it was not given', async () => {
        const w = world();
        const l = await funded(w, 2);
        for (const net of ['', 'x'.repeat(65), undefined as unknown as string]) expect(await ask(w, l, 1, net)).toEqual({ refused: 'busy' });
        expect(record(w, l).seats).toEqual([]);
    });

    it('answers busy and nothing more when the store, the counts, the entries or the chain fail', async () => {
        const w = world();
        const l = await funded(w, 2);
        w.chain.at = () => Promise.reject(new Error('chain secret detail'));
        expect(await ask(w, l, 1, 'a')).toEqual({ refused: 'busy' });
        w.marks.broken = true;
        expect(await ask(w, l, 1, 'a', { kProof: l.pwProof })).toEqual({ refused: 'busy' });
        expect(await w.guard.handle('new', (await link(2)).body, 'n1')).toEqual({ refused: 'busy' });
        w.store.get = () => Promise.reject(new Error('store secret detail'));
        for (const [op, body] of [
            ['look', { lid: l.lid }],
            ['new', l.body],
            ['drop', { lid: l.lid, giverProof: l.giverProof }],
            ['funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }],
        ] as const) {
            expect(await w.guard.handle(op, body, 'n1')).toEqual({ refused: 'busy' });
        }
        expect(await ask(w, l, 1, 'a')).toEqual({ refused: 'busy' });
        const v = world();
        const timed = await funded(v, 2, { ...RULE, when: { kind: 'at', t: T0 }, windowSec: 30 });
        v.entries.add = () => Promise.reject(new Error('entries secret detail'));
        expect(await ask(v, timed, 1, 'a')).toEqual({ refused: 'busy' });
    });

    it('keeps no network as it came, in the record, a count or a window, and puts none in an answer', async () => {
        const w = world();
        const rule: Rule = { ...RULE, perNet: 1, password: true };
        const l = await funded(w, 3, rule);
        const timed = await funded(w, 3, { ...RULE, when: { kind: 'at', t: T0 }, windowSec: 30 });
        const net = '203.0.113.77';
        const answers = [
            await ask(w, l, 1, net),
            await ask(w, l, 2, net),
            await ask(w, l, 3, net, { pwProof: l.kProof }),
            await ask(w, l, 3, net, { kProof: l.pwProof }),
            await ask(w, timed, 1, net),
            await w.guard.handle('look', { lid: l.lid }, net),
            await w.guard.handle('new', (await link(2)).body, net),
        ];
        expect(answers.map(a => Object.keys(a)[0])).toEqual(['gift', 'refused', 'refused', 'refused', 'wait', 'look', 'ok']);
        const tag = record(w, l).nets[0] as string;
        expect(tag).toHaveLength(22);
        // A window keeps the network under the name it has at that link, which is not its name at the other.
        const waiting = w.entries.peek(timed.lid, T0);
        expect(waiting).toHaveLength(1);
        const [waits, timedTag] = waiting[0]!;
        expect(waits).toBe(seat(1));
        expect(timedTag).toHaveLength(22);
        expect(timedTag).not.toBe(tag);
        const kept = [...w.store.rows.values()].map(r => r.data).join() + w.marks.keys().join() + JSON.stringify(waiting);
        expect(kept).not.toContain(net);
        const said = JSON.stringify(answers);
        for (const hidden of [net, tag, timedTag, b64(w.salt), l.body.kHash, l.body.pwHash, l.body.giverHash]) expect(said).not.toContain(hidden);
        // Every count is under a keyed hash. The two spans of wrong passwords, under the network's name at the link:
        expect(w.marks.keys().filter(k => k.includes(tag)).map(k => k.split(':')[0]).sort()).toEqual(['P', 'p']);
        // a new link and a wrong proof of K, which are counted across links, under a name no record holds.
        const proofs = w.marks.keys().filter(k => k.startsWith('k:'));
        expect(proofs).toHaveLength(1);
        const across = proofs[0]!.slice(2);
        expect(across).toHaveLength(22);
        expect(w.marks.keys()).toContain(`n:${across}`);
        for (const r of w.store.rows.values()) expect(r.data).not.toContain(across);
        expect(JSON.stringify(waiting)).not.toContain(across);
    });
});

describe('tidy: a link nobody asks about', () => {
    const HOUR = 3600;

    it('says gone for a name it never held, and for what is no name, without a write', async () => {
        const w = world();
        expect(await w.guard.tidy((await link(2)).lid)).toBe('gone');
        const gets = w.store.gets;
        for (const name of ['', 'not a name', 5 as unknown as string]) expect(await w.guard.tidy(name)).toBe('gone');
        expect(w.store.gets).toBe(gets);
        expect([w.store.puts, w.store.rows.size, w.chain.reads, w.marks.bumps]).toEqual([0, 0, 0, 0]);
    });

    it('ends every link 400 days after it was made, and not a second before', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        const kept = w.store.rows.get(l.lid)!.data;
        // The last gift is not known gone: the link is looked at again in a while.
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_LOOK_SEC);
        w.clock.t = T0 + KEEP_SEC - KEEP_LOOK_SEC;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        w.clock.t = T0 + KEEP_SEC - 1;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
        w.clock.t = T0 + KEEP_SEC;
        expect(await w.guard.tidy(l.lid)).toBe('gone');
        expect(w.store.rows.has(l.lid)).toBe(false);
        expect(await w.guard.tidy(l.lid)).toBe('gone');
        // The name is free again.
        expect(await w.guard.handle('new', l.body, 'n1')).toEqual({ ok: true });
    });

    it('ends a link three days after its last gift became known gone, and keeps its name taken until day 400', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t = T0 + 40 * DAY;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        expect(await ask(w, l, 2, 'b')).toMatchObject({ gone: true });
        const gone = T0 + 40 * DAY;
        expect(record(w, l).z).toBe(gone);
        const kept = w.store.rows.get(l.lid)!.data;
        const reads = w.chain.reads;
        expect(await w.guard.tidy(l.lid)).toBe(gone + KEEP_GONE_SEC);
        w.clock.t = gone + KEEP_GONE_SEC - 1;
        expect(await w.guard.tidy(l.lid)).toBe(gone + KEEP_GONE_SEC);
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
        w.clock.t = gone + KEEP_GONE_SEC;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
        // What is left only holds the name: it is answered with the day the name comes free, and stays as it is.
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        w.clock.t = T0 + KEEP_SEC - 1;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
        expect(await w.guard.handle('new', l.body, 'n1')).toEqual({ refused: 'exists' });
        expect(w.chain.reads).toBe(reads);
        w.clock.t = T0 + KEEP_SEC;
        expect(await w.guard.tidy(l.lid)).toBe('gone');
        expect(w.store.rows.has(l.lid)).toBe(false);
    });

    it('ends a link nobody paid for after two hours, once every gift was read as not there, a few with each call', async () => {
        const w = world();
        const l = await link(12);
        await w.guard.handle('new', l.body, 'n1');
        const kept = w.store.rows.get(l.lid)!.data;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_UNFUNDED_SEC);
        w.clock.t = T0 + KEEP_UNFUNDED_SEC - 1;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_UNFUNDED_SEC);
        expect(w.chain.reads).toBe(0);
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
        w.clock.t = T0 + KEEP_UNFUNDED_SEC;
        // A chain that does not answer forgets nothing: an hour later.
        w.chain.down = true;
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t + HOUR);
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
        w.chain.down = false;
        // More gifts are left to read: the next call is worth making at once.
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t);
        expect(record(w, l).e).toBe(5);
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t);
        expect(record(w, l).e).toBe(10);
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
        expect(w.chain.reads).toBe(5 + 5 + 5 + 2);
    });

    it('gives a link whose rule names a time the same two hours from when it was made', async () => {
        const w = world();
        const at = T0 + 20 * DAY;
        const l = await link(3, { ...RULE, when: { kind: 'at', t: at } });
        await w.guard.handle('new', l.body, 'g');
        w.clock.t = T0 + KEEP_UNFUNDED_SEC - 1;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_UNFUNDED_SEC);
        expect(w.chain.reads).toBe(0);
        w.clock.t = T0 + KEEP_UNFUNDED_SEC;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
    });

    it('leaves a paid link as it is, hands nothing out, and asks the chain nothing once the link was seen paid', async () => {
        const w = world();
        const l = await funded(w, 3);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        const kept = w.store.rows.get(l.lid)!.data;
        const [reads, puts, bumps] = [w.chain.reads, w.store.puts, w.marks.bumps];
        for (const age of [0, DAY, KEEP_UNFUNDED_SEC, 100 * DAY, KEEP_SEC - 1]) {
            w.clock.t = T0 + age;
            expect(await w.guard.tidy(l.lid)).toBe(Math.min(T0 + KEEP_SEC, w.clock.t + KEEP_LOOK_SEC));
            expect(w.store.rows.get(l.lid)!.data).toBe(kept);
        }
        expect([w.chain.reads, w.chain.txReads, w.store.puts, w.marks.bumps]).toEqual([reads, 0, puts, bumps]);
        // The seat still has its gift.
        w.clock.t = T0 + DAY;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
    });

    it('keeps a paid link the guard had not yet seen paid: it notes that it is, and hands nothing out', async () => {
        const w = world();
        const l = await link(10);
        await w.guard.handle('new', l.body, 'g');
        w.chain.fund(l.pkh.slice(5));
        w.clock.t = T0 + KEEP_UNFUNDED_SEC;
        // The first five are not there: there is more to read.
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t);
        expect(record(w, l).e).toBe(5);
        // Seen paid, and no gift handed out yet: looked at again a week after its start.
        expect(await w.guard.tidy(l.lid)).toBe(T0 + IDLE_SEC);
        const r = record(w, l);
        expect(r.f).toBe(T0 + KEEP_UNFUNDED_SEC);
        expect(r.e).toBeUndefined();
        expect(r.seats).toEqual([]);
        expect(r.st.some((s: { a?: number; h?: number[] }) => s.a !== undefined || s.h !== undefined)).toBe(false);
        // From then on it is a paid link like any other; with the store far from full, one nobody opened stays.
        const reads = w.chain.reads;
        w.clock.t = T0 + 100 * DAY;
        // Looked at again a week on, not every day, while the store is far from full.
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t + IDLE_LOOK_SEC);
        expect(record(w, l).dead).toBeUndefined();
        expect(w.chain.reads).toBe(reads);
    });

    it('changes nothing and says an hour when the store fails or is late, and never throws', async () => {
        const w = world({ storeMs: 20 });
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t = T0 + DAY;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        expect(await ask(w, l, 2, 'b')).toMatchObject({ gone: true });
        const kept = w.store.rows.get(l.lid)!.data;
        w.clock.t = T0 + DAY + KEEP_GONE_SEC;
        const get = w.store.get.bind(w.store);
        w.store.get = () => Promise.reject(new Error('the store is away'));
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t + HOUR);
        w.store.get = () => new Promise(() => {});
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t + HOUR);
        w.store.get = get;
        // A write that another write came before leaves the record that is there.
        w.store.beforePut = () => true;
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t + HOUR);
        const put = w.store.put.bind(w.store);
        w.store.beforePut = null;
        w.store.put = () => new Promise(() => {});
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t + HOUR);
        w.store.put = put;
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
        // The store is back: the link ends as it should have.
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_SEC);
        expect(record(w, l)).toEqual({ v: 1, dead: 1, made: T0 });
    });

    it('changes nothing and says an hour when the chain is late', async () => {
        const w = world({ chainMs: 20 });
        const l = await link(3);
        await w.guard.handle('new', l.body, 'n1');
        const kept = w.store.rows.get(l.lid)!.data;
        w.clock.t = T0 + KEEP_UNFUNDED_SEC;
        w.chain.at = () => new Promise(() => {});
        expect(await w.guard.tidy(l.lid)).toBe(w.clock.t + HOUR);
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
    });

    it('leaves a window and those who wait in it alone', async () => {
        const w = world();
        const at = T0 + 600;
        const l = await funded(w, 2, { ...RULE, when: { kind: 'at', t: at }, windowSec: 30 });
        w.clock.t = at + 1;
        for (const s of [1, 2, 3]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: at + 30, draw: true });
        const kept = w.store.rows.get(l.lid)!.data;
        const rel = record(w, l).rel;
        // Past the window's end: no draw is made here, and nobody's entry is touched.
        w.clock.t = at + 30;
        expect(await w.guard.tidy(l.lid)).toBe(T0 + KEEP_UNFUNDED_SEC);
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
        // Two hours on the link is read on the chain and noted as paid, and that is all that is written.
        w.clock.t = T0 + KEEP_UNFUNDED_SEC;
        expect(await w.guard.tidy(l.lid)).toBe(at + IDLE_SEC);
        const r = record(w, l);
        expect([r.rel, r.wins, r.seats]).toEqual([rel, undefined, []]);
        expect(w.entries.size()).toEqual([1, 3]);
    });

    it('is not an operation of the wire', async () => {
        const w = world();
        const l = await funded(w, 2);
        expect(await w.guard.handle('tidy', { lid: l.lid }, 'n1')).toEqual(BAD);
        expect(await w.guard.handleText('tidy', JSON.stringify({ lid: l.lid }), 'n1')).toEqual(BAD);
    });
});

describe('a write that lost to another', () => {
    /** A world whose guard waits no real time after a lost write: the waits are written down instead. Chance is all `byte`. */
    function waiting(byte: number) {
        const waits: number[] = [];
        const timer = {
            after(ms: number, fn: () => void): () => void {
                if (ms <= AGAIN_MOST_MS) {
                    waits.push(ms);
                    fn();
                    return () => undefined;
                }
                const id = setTimeout(fn, ms);
                return () => clearTimeout(id);
            },
        };
        const w = world({ timer, random: { bytes: n => new Uint8Array(n).fill(byte) } });
        /** The next `n` writes lose, as to another guard that wrote first. */
        const lose = (n: number): void => {
            let left = n;
            w.store.beforePut = () => (left-- > 0 ? true : undefined);
        };
        return { w, waits, lose };
    }

    it('is not waited for when the write wins at once', async () => {
        const { w, waits } = waiting(0xff);
        const l = await funded(w, 2);
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBeGreaterThanOrEqual(0);
        expect(waits).toEqual([]);
    });

    it('is tried again after a wait by the guard\'s own timer and chance: short at first, longer with each loss, never past its most', async () => {
        const long = waiting(0xff);
        const l = await funded(long.w, 2);
        long.lose(5);
        expect(giftOf(await ask(long.w, l, 1, 'n1'))).toBeGreaterThanOrEqual(0);
        expect(long.waits).toEqual([2 * AGAIN_MS, 4 * AGAIN_MS, AGAIN_MOST_MS, AGAIN_MOST_MS, AGAIN_MOST_MS]);

        const short = waiting(0);
        const m = await funded(short.w, 2);
        short.lose(5);
        expect(giftOf(await ask(short.w, m, 1, 'n1'))).toBeGreaterThanOrEqual(0);
        expect(short.waits).toEqual([AGAIN_MS, AGAIN_MS, AGAIN_MS, AGAIN_MS, AGAIN_MS]);

        const between = waiting(0x80);
        const k = await funded(between.w, 2);
        between.lose(3);
        expect(giftOf(await ask(between.w, k, 1, 'n1'))).toBeGreaterThanOrEqual(0);
        expect(between.waits).toHaveLength(3);
        between.waits.forEach((ms, at) => {
            expect(ms).toBeGreaterThan(AGAIN_MS);
            expect(ms).toBeLessThan(Math.min(AGAIN_MOST_MS, AGAIN_MS * 2 ** (at + 1)));
        });
    });

    it('waits no longer in all than its limit, and then says busy as it always did when every write lost', async () => {
        const { w, waits, lose } = waiting(0xff);
        const l = await funded(w, 2);
        const kept = w.store.rows.get(l.lid)!.data;
        lose(10 * LOOP_MAX);
        expect(await ask(w, l, 1, 'n1')).toEqual({ refused: 'busy' });
        expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(AGAIN_ALL_MS);
        expect(waits.length).toBeLessThan(LOOP_MAX);
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
        // The end of a link waits the same way.
        waits.length = 0;
        lose(2);
        expect(await w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'g')).toEqual({ ok: true });
        expect(waits).toEqual([2 * AGAIN_MS, 4 * AGAIN_MS]);
        expect(w.store.ended.has(l.lid)).toBe(true);
        expect(w.store.live()).toBe(0);
    });
});

describe('a network\'s name at one link', () => {
    it('is spelled the same for ever: these names were written under these salts, and a record keeps them for 400 days', () => {
        const salt = new Uint8Array(32).fill(9);
        const lid = b64(new Uint8Array(16).fill(7));
        expect(linkTag(salt, lid, '203.0.113.7')).toBe('FhxpkoMeOU09UZ7w8G5MuA');
        expect(linkTag(salt, lid, '2001:db8:0:1::/64')).toBe('mu2kSw0kcCOPt7Nb4zIEQA');
        expect(linkTag(new Uint8Array(32).fill(8), lid, '203.0.113.7')).not.toBe('FhxpkoMeOU09UZ7w8G5MuA');
    });

    it('is the name the guard writes into the record', async () => {
        const w = world();
        const l = await funded(w, 2);
        const net = '203.0.113.77';
        expect(giftOf(await ask(w, l, 1, net))).toBeGreaterThanOrEqual(0);
        expect(record(w, l).nets).toEqual([linkTag(w.salt, l.lid, net)]);
    });

    it('is no name at all for what is not the name of a link', () => {
        expect(() => linkTag(new Uint8Array(32), 'not a link', '203.0.113.7')).toThrow();
    });
});
