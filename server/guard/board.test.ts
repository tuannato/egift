// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC, type Board, type Rule } from '../../src/core/guard/rule';
import { CHAIN_TRIES, EMPTY_SEC, KEEP_GONE_SEC, KEEP_SEC, LOOK_FRESH_SEC, NEW_PER_HOUR, type Answer, type BoardGift, type Look } from './guard';
import { RULE, T0, ask, giftOf, handOrder, link, record, seat, turns, txid, world, type TestLink, type World } from './testkit';

/*
 * The board: what a look shows of a link's gifts when the giver's rule allows it. Three levels: none (only the
 * counts, as before there was a board), the gifts handed out, every gift. Each test that can runs the same story
 * at the three levels and holds them against one another: the counts must not differ, a link without a board must
 * answer as it always did, and nothing but a gift's number, its place and "handed out" may ever be on a board.
 *
 * And the order gifts go in: every link, with a board or without, hands its gifts out in an order of its own, made
 * by chance with the link and kept from everyone (`o` in its record): which gift comes next is the link's own
 * secret, board or no board.
 */

const LEVELS: readonly (Board | undefined)[] = [undefined, 'given', 'all'];
const UNKNOWN = { refused: 'unknown' };
const BAD = { refused: 'bad' };
/** The fields of a look before there was a board, in their order. */
const LOOK_FIELDS = ['when', 'windowSec', 'windowEnd', 'perNet', 'password', 'count', 'left', 'exact', 'free', 'next', 'now'];

const ruleAt = (rule: Rule, board: Board | undefined): Rule => (board === undefined ? rule : { ...rule, board });
/** The same link (the same gifts, places and proofs) under the same rule with another board. */
const withBoard = (l: TestLink, board: Board | undefined): TestLink => {
    const { board: _, ...plain } = l.body.rule;
    return { ...l, body: { ...l.body, rule: ruleAt(plain, board) } };
};

const lookOf = async (w: World, l: TestLink): Promise<Look> => {
    const a = await w.guard.handle('look', { lid: l.lid }, 'watcher');
    if (!('look' in a)) throw new Error(`look was answered ${JSON.stringify(a)}`);
    return a.look;
};
const sansBoard = (look: Look): Omit<Look, 'board'> => {
    const { board: _, ...rest } = look;
    return rest;
};

interface St {
    h?: number[];
    x?: 1;
    t?: 1;
}

/**
 * Hold a look against the record it was read from: the board is exactly the gifts the record says were handed to
 * a seat, in the order of their numbers, with their own places; and it agrees with the counts beside it.
 */
function check(w: World, l: TestLink, look: Look): void {
    const board = l.body.rule.board;
    const st = record(w, l).st as St[];
    const given = st.flatMap((s, i) => (s.h ? [i] : []));
    const goneUnhanded = st.filter(s => !s.h && (s.x || s.t)).length;
    expect(Object.keys(look)).toEqual(board === undefined ? LOOK_FIELDS : [...LOOK_FIELDS, 'board']);
    // The gifts handed out are the link's gifts, less the free ones, less those nobody was handed and that are gone.
    expect(given.length).toBe(look.count - look.free - goneUnhanded);
    expect(look.left).toBe(st.filter(s => !s.x && !s.t).length);
    if (board === undefined) return;
    const list = look.board!;
    if (board === 'given') {
        expect(list).toEqual(given.map(i => ({ i, pkh: l.pkh[i]! })));
        for (const g of list) expect(Object.keys(g)).toEqual(['i', 'pkh']);
    } else {
        expect(list).toEqual(l.pkh.map((pkh, i) => ({ i, pkh, given: given.includes(i) })));
        for (const g of list) expect(Object.keys(g)).toEqual(['i', 'pkh', 'given']);
        expect(list.filter(g => !g.given).length).toBe(look.free + goneUnhanded);
    }
}

/** Put another chance of the order into the record the store holds, or take it out (`undefined`): what a damaged or an old record is. */
function setChance(w: World, l: TestLink, o: unknown): void {
    const row = w.store.rows.get(l.lid)!;
    const r = JSON.parse(row.data) as Record<string, unknown>;
    if (o === undefined) delete r.o;
    else r.o = o;
    w.store.rows.set(l.lid, { version: row.version, data: JSON.stringify(r) });
}

/** A chance that is the world's own, and not the one every test world shares. */
const otherChance = (salt: number) => ({ bytes: (n: number): Uint8Array => new Uint8Array(n).map((_, i) => (salt * 53 + i * 11) & 0xff) });

/** Nothing the guard keeps to itself is in a text: no sealed key, seat, network, proof's hash, nor the chance of the order. */
function expectNoSecret(w: World, l: TestLink, text: string, seats: readonly number[]): void {
    const r = record(w, l);
    const secrets: string[] = [...l.body.gifts.map(g => g.sealed), ...seats.map(seat), ...(r?.nets ?? []), l.body.kHash, l.body.pwHash, l.body.giverHash, l.kProof, l.pwProof, l.giverProof];
    if (r?.o !== undefined) secrets.push(r.o);
    for (const s of secrets) expect(text.includes(s), s).toBe(false);
}

/**
 * The gifts a look shows as handed out, by their numbers; null where the rule has no board. Every look of these
 * tests is also held against the record (`check`), which says the same of a link without a board.
 */
const handedGifts = (look: Look): number[] | null => (look.board === undefined ? null : look.board.filter((g: BoardGift) => g.given !== false).map(g => g.i));
/** What `handedGifts` must give for a link of this level when these gifts were handed out. */
const shown = (l: TestLink, gifts: readonly number[]): number[] | null => (l.body.rule.board === undefined ? null : [...gifts].sort((x, y) => x - y));

describe('the board in a rule the guard is given', () => {
    it('is kept as the giver chose it; another kind is no rule; the same link under another board is another body', async () => {
        const w = world();
        const l = await link(3);
        expect(await w.guard.handle('new', { ...l.body, rule: { ...RULE, board: 'some' } }, 'n1')).toEqual(BAD);
        expect(await w.guard.handle('new', { ...l.body, rule: { ...RULE, board: null } }, 'n1')).toEqual(BAD);
        expect(record(w, l)).toBeNull();
        const given = withBoard(l, 'given');
        expect(await w.guard.handle('new', given.body, 'n1')).toEqual({ ok: true });
        expect(record(w, l).rule).toEqual({ ...RULE, board: 'given' });
        for (const other of [undefined, 'all'] as const) expect(await w.guard.handle('new', withBoard(l, other).body, 'n1')).toEqual({ refused: 'exists' });
    });

    it('a link without a board has no field for one in its rule; its record has the chance of its order, as every link\'s has', async () => {
        const w = world();
        const fields = ['v', 'made', 'k', 'p', 'g', 'rule', 'sealed', 'pkh', 'st', 'seats', 'nets', 'f', 'z', 'q', 'o'];
        const plain = await link(3);
        await w.guard.handle('new', plain.body, 'n1');
        expect(Object.keys(record(w, plain))).toEqual(fields);
        expect(Object.keys(record(w, plain).rule)).toEqual(['v', 'when', 'windowSec', 'perNet', 'password']);
        expect(record(w, plain).o).toMatch(/^[A-Za-z0-9_-]{22}$/);
        const shown = withBoard(await link(3), 'all');
        await w.guard.handle('new', shown.body, 'n1');
        expect(Object.keys(record(w, shown))).toEqual(fields);
        expect(Object.keys(record(w, shown).rule)).toEqual(['v', 'when', 'windowSec', 'perNet', 'password', 'board']);
        // Two links, two chances.
        expect(record(w, shown).o).not.toBe(record(w, plain).o);
    });
});

describe('look, at each level of the board', () => {
    it('a link without a board answers as it always did, at every moment of its life', async () => {
        const w = world();
        const l = await link(3, { ...RULE, perNet: 1 });
        await w.guard.handle('new', l.body, 'giver');
        const go = turns(w, l);
        const plain = { when: { kind: 'now' }, windowSec: 0, windowEnd: null, perNet: 1, password: false, count: 3, exact: false, next: null };
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toEqual({ look: { ...plain, left: 3, free: 3, now: T0 } });
        w.chain.fund(l.pkh);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        expect(await w.guard.handle('look', { lid: l.lid }, 'x')).toEqual({ look: { ...plain, left: 3, free: 1, now: T0 } });
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += HOLD_SEC;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        const a = await w.guard.handle('look', { lid: l.lid }, 'x');
        // The guard's clock is in every look: the one thing in it that is not about the link.
        expect(a).toEqual({ look: { ...plain, left: 2, free: 1, now: T0 + HOLD_SEC } });
        expect(JSON.stringify(a)).not.toContain('board');
        for (const pkh of l.pkh) expect(JSON.stringify(a)).not.toContain(pkh);
        expect(JSON.stringify(a)).not.toContain(record(w, l).o);
    });

    it('the same story at the three levels: the same counts, and a board that is the gifts handed to a seat and nothing else', async () => {
        const base = await link(8, { ...RULE, perNet: 1 });
        const seats = [1, 2, 3, 4, 5, 6, 7];
        const story = async (board: Board | undefined): Promise<{ looks: Look[]; texts: string[] }> => {
            const w = world();
            const l = withBoard(base, board);
            const looks: Look[] = [];
            const texts: string[] = [];
            const answers: Answer[] = [];
            const see = async (): Promise<Look> => {
                const a = await w.guard.handle('look', { lid: l.lid }, 'watcher');
                texts.push(JSON.stringify(a));
                const look = await lookOf(w, l);
                check(w, l, look);
                looks.push(look);
                return look;
            };
            const asks = async (s: number, more: Record<string, unknown> = {}): Promise<Answer> => {
                const a = await ask(w, l, s, `net${s}`, more);
                answers.push(a);
                return a;
            };
            expect(await w.guard.handle('new', l.body, 'giver')).toEqual({ ok: true });
            // Not paid for: nothing was handed to anybody.
            expect(handedGifts(await see())).toEqual(shown(l, []));
            // Six of the eight are paid for at first.
            w.chain.fund(l.pkh.slice(0, 6));
            expect(handedGifts(await see())).toEqual(shown(l, []));
            const first = giftOf(await asks(1));
            w.clock.t += 1;
            const second = giftOf(await asks(2));
            expect(first).toBeGreaterThanOrEqual(0);
            expect(handedGifts(await see())).toEqual(shown(l, [first, second]));
            // A hold that lapsed changes nothing while gifts are free: the gift is still its seat's, and on the board.
            w.clock.t += HOLD_SEC;
            expect(handedGifts(await see())).toEqual(shown(l, [first, second]));
            for (const s of [3, 4, 5, 6]) expect(giftOf(await asks(s))).toBeGreaterThanOrEqual(0);
            expect(handedGifts(await see())).toEqual(shown(l, [0, 1, 2, 3, 4, 5]));
            // Nothing is free that is there, so a newcomer becomes the second holder of the gift held longest: the
            // board lists that gift once, as before.
            w.clock.t += HOLD_SEC;
            expect(giftOf(await asks(7))).toBe(first);
            expect((record(w, l).st as St[])[first]!.h).toHaveLength(2);
            expect(handedGifts(await see())).toEqual(shown(l, [0, 1, 2, 3, 4, 5]));
            // The last two are paid for; the first holder takes its gift, and the second is given another in its stead:
            // the gift that went and the one given for it are both handed out.
            w.chain.fund(l.pkh.slice(6));
            w.chain.spend(l.pkh[first]!);
            w.clock.t += EMPTY_SEC;
            const instead = giftOf(await asks(7, { lost: first }));
            expect([6, 7]).toContain(instead);
            const after = await see();
            expect(handedGifts(after)).toEqual(shown(l, [0, 1, 2, 3, 4, 5, instead]));
            expect([after.count, after.left, after.free]).toEqual([8, 7, 1]);
            // Every answer of the story, and everything the store holds of the link's askers, against the texts of the looks.
            for (const text of texts) expectNoSecret(w, l, text, seats);
            // An ask is answered as ever: a board changes no answer but a look's.
            // (The first holder of a gift is also told until when it is kept for it; a second holder is not.)
            for (const a of answers) if ('gift' in a) expect(Object.keys(a)).toEqual('held' in a ? ['gift', 'places', 'held'] : ['gift', 'places']);
            return { looks, texts };
        };
        const [none, given, all] = [await story(undefined), await story('given'), await story('all')];
        expect(none.looks).toHaveLength(7);
        for (let n = 0; n < none.looks.length; n++) {
            // The counts do not know of the board.
            expect(sansBoard(given.looks[n]!)).toEqual(none.looks[n]);
            expect(sansBoard(all.looks[n]!)).toEqual(none.looks[n]);
            expect(none.texts[n]).not.toContain('board');
        }
    });

    it('a promise of a draw is no gift: nothing is on the board for it until the winner is handed one', async () => {
        const T = T0 + 600;
        const base = await link(4, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, perNet: 1 });
        const seen: Omit<Look, 'board'>[][] = [];
        for (const board of LEVELS) {
            const w = world();
            const l = withBoard(base, board);
            await w.guard.handle('new', l.body, 'giver');
            w.chain.fund(l.pkh);
            const looks: Look[] = [];
            const see = async (): Promise<Look> => {
                const look = await lookOf(w, l);
                check(w, l, look);
                looks.push(look);
                return look;
            };
            w.clock.t = T + 1;
            for (const s of [1, 2, 3]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 30, draw: true });
            expect(handedGifts(await see())).toEqual(shown(l, []));
            // The window closes. The first winner to come back is handed a gift; the two others hold promises.
            w.clock.t = T + 30;
            const first = giftOf(await ask(w, l, 1, 'n1'));
            expect(first).toBeGreaterThanOrEqual(0);
            expect(record(w, l).wins[0].s).toHaveLength(2);
            const mid = await see();
            expect(handedGifts(mid)).toEqual(shown(l, [first]));
            // The promised gifts are still free ones: no gift is put aside by name.
            expect(mid.free).toBe(3);
            const second = giftOf(await ask(w, l, 2, 'n2'));
            expect(handedGifts(await see())).toEqual(shown(l, [first, second]));
            // A promise let lapse was never a gift: the board is as it was.
            w.clock.t = T + 30 + HOLD_SEC;
            expect(handedGifts(await see())).toEqual(shown(l, [first, second]));
            for (const look of looks) expectNoSecret(w, l, JSON.stringify(look), [1, 2, 3]);
            seen.push(looks.map(sansBoard));
        }
        expect(seen[1]).toEqual(seen[0]);
        expect(seen[2]).toEqual(seen[0]);
    });

    it('a gift nobody was handed and that is gone is not handed out; gifts all gone stay on the board until the link is forgotten', async () => {
        const base = await link(3, { ...RULE, perNet: 1 });
        const seen: Omit<Look, 'board'>[][] = [];
        for (const board of LEVELS) {
            const w = world();
            const l = withBoard(base, board);
            await w.guard.handle('new', l.body, 'giver');
            w.chain.pay(txid(1), l.pkh);
            expect(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver')).toEqual({ ok: true });
            const looks: Look[] = [];
            const see = async (): Promise<Look> => {
                const look = await lookOf(w, l);
                check(w, l, look);
                looks.push(look);
                return look;
            };
            const mine = giftOf(await ask(w, l, 1, 'a'));
            // The giver takes one back that nobody was handed.
            const back = mine === 2 ? 1 : 2;
            w.chain.spend(l.pkh[back]!);
            w.clock.t += LOOK_FRESH_SEC;
            const a = await see();
            expect([a.left, a.free, a.exact]).toEqual([2, 1, true]);
            expect(handedGifts(a)).toEqual(shown(l, [mine]));
            if (board === 'all') expect(a.board!.find(g => g.i === back)).toEqual({ i: back, pkh: l.pkh[back], given: false });
            // The other two go as well: one taken by its seat, one handed out and taken.
            const other = giftOf(await ask(w, l, 2, 'b'));
            expect(other).not.toBe(back);
            w.chain.spend(l.pkh[mine]!);
            w.chain.spend(l.pkh[other]!);
            w.clock.t += LOOK_FRESH_SEC;
            const b = await see();
            expect([b.left, b.free]).toEqual([0, 0]);
            expect(handedGifts(b)).toEqual(shown(l, [mine, other]));
            // The gift taken back is known gone for good once its place was read, which an ask does. Thirty days
            // after the last one went the link is forgotten, board and all, in the one answer for no link.
            expect(await ask(w, l, 3, 'c')).toEqual({ none: true });
            check(w, l, await lookOf(w, l));
            expect(record(w, l).z).toBeGreaterThan(0);
            w.clock.t += KEEP_GONE_SEC;
            expect(await w.guard.handle('look', { lid: l.lid }, 'watcher')).toEqual(UNKNOWN);
            seen.push(looks.map(sansBoard));
        }
        expect(seen[1]).toEqual(seen[0]);
        expect(seen[2]).toEqual(seen[0]);
    });

    it('a link never held, one dropped and one whose time is over are answered in the one way, with no board', async () => {
        for (const board of LEVELS) {
            const w = world();
            const never = withBoard(await link(3), board);
            const dropped = withBoard(await link(3), board);
            const old = withBoard(await link(3), board);
            for (const l of [dropped, old]) {
                await w.guard.handle('new', l.body, 'giver');
                w.chain.fund(l.pkh);
                expect(giftOf(await ask(w, l, 1, 'a'))).toBeGreaterThanOrEqual(0);
            }
            expect(await w.guard.handle('drop', { lid: dropped.lid, giverProof: dropped.giverProof }, 'giver')).toEqual({ ok: true });
            expect(await w.guard.handle('look', { lid: never.lid }, 'x')).toEqual(UNKNOWN);
            expect(await w.guard.handle('look', { lid: dropped.lid }, 'x')).toEqual(UNKNOWN);
            w.clock.t += KEEP_SEC;
            expect(await w.guard.handle('look', { lid: old.lid }, 'x')).toEqual(UNKNOWN);
        }
    });

    it('a look with a board costs what a look costs: one reading of the record, no place asked about, nothing written, nothing counted', async () => {
        const base = await link(100, { ...RULE, perNet: 100 });
        const cost: number[][] = [];
        for (const board of LEVELS) {
            const w = world();
            const l = withBoard(base, board);
            await w.guard.handle('new', l.body, 'giver');
            w.chain.fund(l.pkh);
            for (let s = 0; s < 100; s++) expect(giftOf(await ask(w, l, s, 'room'))).toBeGreaterThanOrEqual(0);
            const before = [w.store.gets, w.store.puts, w.chain.reads, w.chain.txReads, w.marks.bumps];
            let longest = 0;
            for (let n = 0; n < 20; n++) {
                const a = await w.guard.handle('look', { lid: l.lid }, `watcher${n}`);
                longest = Math.max(longest, new TextEncoder().encode(JSON.stringify(a)).length);
                expect('look' in a && (a.look.board?.length ?? 0) <= 100).toBe(true);
            }
            const after = [w.store.gets, w.store.puts, w.chain.reads, w.chain.txReads, w.marks.bumps];
            cost.push(after.map((n, at) => n - before[at]!));
            // A hundred gifts all handed out: the longest a board can be. Under 6 kB, where the counts alone are a fifth of one.
            expect(longest).toBeLessThan(board === undefined ? 200 : 6000);
        }
        expect(cost[0]).toEqual([20, 0, 0, 0, 0]);
        expect(cost[1]).toEqual(cost[0]);
        expect(cost[2]).toEqual(cost[0]);
    });

    it('a look is still only a link\'s name: a body with anything more is refused, at every level', async () => {
        for (const board of LEVELS) {
            const w = world();
            const l = withBoard(await link(2, { ...RULE, password: true }), board);
            await w.guard.handle('new', l.body, 'giver');
            for (const body of [{ lid: l.lid, kProof: l.kProof }, { lid: l.lid, pwProof: l.pwProof }, { lid: l.lid, board: 'all' }, { lid: l.lid, seat: seat(1) }]) {
                expect(await w.guard.handle('look', body, 'n1'), JSON.stringify(body)).toEqual(BAD);
            }
        }
    });
});

describe('the board and the password', () => {
    it('a link with a password shows its board to whoever looks, as it shows its counts, and a look tries no password', async () => {
        const base = await link(4, { ...RULE, password: true });
        const wrong = base.kProof;
        for (const board of LEVELS) {
            const w = world();
            const l = withBoard(base, board);
            await w.guard.handle('new', l.body, 'giver');
            w.chain.fund(l.pkh);
            const mine = giftOf(await ask(w, l, 1, 'a'));
            expect(mine).toBeGreaterThanOrEqual(0);
            // One who has the link and not the password: refused a gift, counted, and shown the board all the same.
            expect(await ask(w, l, 2, 'b', { pwProof: wrong })).toEqual({ refused: 'password' });
            expect(await ask(w, l, 2, 'b', { pwProof: undefined })).toEqual(BAD);
            const bumps = w.marks.bumps;
            const keys = w.marks.keys().length;
            const look = await lookOf(w, l);
            check(w, l, look);
            expect(look.password).toBe(true);
            expect(handedGifts(look)).toEqual(shown(l, [mine]));
            // A look counts nothing: it is no second place to try a password at, and locks nobody out of asking.
            expect([w.marks.bumps - bumps, w.marks.keys().length - keys]).toEqual([0, 0]);
            // The wrong try put nothing on the board, and the board has nothing a password could be tried against.
            expectNoSecret(w, l, JSON.stringify(look), [1, 2]);
        }
    });
});

describe('what the board and the order of hand-out keep', () => {
    /** The gifts of a link in the order they are handed to newcomers, each from a network of its own. */
    const orderOf = async (w: World, l: TestLink): Promise<number[]> => {
        const out: number[] = [];
        for (let s = 0; s < l.pkh.length; s++) out.push(giftOf(await ask(w, l, s, `net${s}`)));
        return out;
    };
    let givers = 0;
    const made = async (w: World, n: number, board: Board | undefined): Promise<TestLink> => {
        const l = withBoard(await link(n, { ...RULE, perNet: 1 }), board);
        // Each from a giver's network of its own: one network makes only so many links in an hour.
        expect(await w.guard.handle('new', l.body, `giver${givers++}`)).toEqual({ ok: true });
        w.chain.fund(l.pkh);
        return l;
    };

    it('every link, with a board or without, hands its gifts out in an order of its own that no two links share', async () => {
        const w = world();
        for (const board of LEVELS) {
            const orders: string[] = [];
            let firstIsLowest = 0;
            for (let n = 0; n < 12; n++) {
                const l = await made(w, 8, board);
                const told = handOrder(w, l);
                const order = await orderOf(w, l);
                // What the guard hands out is what the chance in its record says, worked out apart from it.
                expect(order).toEqual(told);
                // Every gift once: the order is one of the eight gifts, and none is handed twice or left out.
                expect([...order].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
                orders.push(order.join());
                if (order[0] === 0) firstIsLowest++;
            }
            expect(new Set(orders).size).toBe(12);
            expect(orders).not.toContain('0,1,2,3,4,5,6,7');
            expect(firstIsLowest).toBeLessThan(6);
        }
    });

    it('the order comes from the link\'s secret chance alone: another chance, another order of the same body; no chance (an old record), the numbers', async () => {
        const base = await link(8, { ...RULE, perNet: 1 });
        for (const board of LEVELS) {
            const l = withBoard(base, board);
            // The same body, to the byte, in three worlds: two that share a chance, and one with its own.
            const run = async (w: World): Promise<number[]> => {
                expect(await w.guard.handle('new', l.body, 'giver')).toEqual({ ok: true });
                w.chain.fund(l.pkh);
                return orderOf(w, l);
            };
            const [one, twin, other] = [world(), world(), world({ random: otherChance(1) })];
            const first = await run(one);
            expect(await run(twin)).toEqual(first);
            const second = await run(other);
            expect(record(other, l).o).not.toBe(record(one, l).o);
            expect(second).not.toEqual(first);
            expect([...second].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
            // Nothing of the link itself (its name, its places, its hashes) is in the order: put the other world's
            // chance into this record, and the same link is handed out in the other world's order.
            const swapped = world();
            await swapped.guard.handle('new', l.body, 'giver');
            swapped.chain.fund(l.pkh);
            setChance(swapped, l, record(other, l).o);
            expect(await orderOf(swapped, l)).toEqual(second);
            // A record written before links had an order has no chance at all, and goes by its gifts' numbers.
            const old = world();
            await old.guard.handle('new', l.body, 'giver');
            old.chain.fund(l.pkh);
            setChance(old, l, undefined);
            expect(await orderOf(old, l)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
            expect(Object.keys(record(old, l))).not.toContain('o');
        }
    });

    it('a fixed chance gives a fixed order: the gifts\' numbers ranked by HMAC-SHA256 of each, as text, under the chance', async () => {
        // Worked out apart from this code (node's own HMAC). A change of the ranking would re-order every link
        // the guard holds, in the middle of its being handed out.
        const vectors: [string, number[]][] = [
            ['AAECAwQFBgcICQoLDA0ODw', [3, 5, 2, 7, 0, 6, 4, 1]],
            ['_____________________w', [2, 0, 1, 7, 3, 4, 6, 5]],
        ];
        for (const [chance, order] of vectors) {
            for (const board of LEVELS) {
                const w = world();
                const l = withBoard(await link(8, { ...RULE, perNet: 1 }), board);
                await w.guard.handle('new', l.body, 'giver');
                w.chain.fund(l.pkh);
                setChance(w, l, chance);
                expect(handOrder(w, l)).toEqual(order);
                expect(await orderOf(w, l)).toEqual(order);
            }
        }
    });

    it('a chance that is there and is not sixteen bytes is a damaged record: asks are told busy, nothing is handed out by the numbers, nothing is written', async () => {
        for (const board of LEVELS) {
            const w = world();
            const l = withBoard(await link(4, { ...RULE, perNet: 1 }), board);
            await w.guard.handle('new', l.body, 'giver');
            w.chain.fund(l.pkh);
            const good = record(w, l).o as string;
            const first = giftOf(await ask(w, l, 1, 'a'));
            const damaged = ['', 'AAAA', good.slice(1), `${good}A`, `${good.slice(0, 21)}+`, `${good.slice(0, 21)}B`, 7, null, true, [good], { o: good }];
            for (const [n, bad] of damaged.entries()) {
                setChance(w, l, bad);
                const kept = w.store.rows.get(l.lid)!.data;
                const reads = w.chain.reads;
                // A newcomer, the seat that holds a gift, and one that says it lost its gift: nothing is decided.
                expect(await ask(w, l, 2, 'b'), JSON.stringify(bad)).toEqual({ refused: 'busy' });
                expect(await ask(w, l, 1, 'a'), JSON.stringify(bad)).toEqual({ refused: 'busy' });
                expect(await ask(w, l, 1, 'a', { lost: first }), JSON.stringify(bad)).toEqual({ refused: 'busy' });
                expect(w.store.rows.get(l.lid)!.data).toBe(kept);
                expect(w.chain.reads).toBe(reads);
                // A stranger learns nothing of it: a wrong proof is answered as ever.
                expect(await ask(w, l, 2, `stranger${n}`, { kProof: l.giverProof })).toEqual(UNKNOWN);
                // A look needs no order and is answered; the giver can still end the link.
                check(w, l, await lookOf(w, l));
            }
            // Mended, the link goes on where it was.
            setChance(w, l, good);
            expect(giftOf(await ask(w, l, 1, 'a'))).toBe(first);
            expect(giftOf(await ask(w, l, 2, 'b'))).toBe(turns(w, l)(1));
            setChance(w, l, 'AAAA');
            expect(await w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'giver')).toEqual({ ok: true });
        }
    });

    it('where the search stands is a turn in the secret order, not a gift\'s number: gifts not paid for ahead of a paid one are stepped past in that order', async () => {
        for (const board of LEVELS) {
            const w = world();
            const l = withBoard(await link(12, { ...RULE, perNet: 1 }), board);
            await w.guard.handle('new', l.body, 'giver');
            const go = turns(w, l);
            // The test means nothing on a link whose order happens to be its numbers.
            expect(go.all.slice(0, 8)).not.toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
            // Only the gift that goes eighth is paid for: seven that are not stand ahead of it, more than one ask reads.
            expect(7).toBeGreaterThan(CHAIN_TRIES);
            w.chain.fund([l.pkh[go(7)]!]);
            expect(await ask(w, l, 1, 'a')).toEqual({ refused: 'unfunded' });
            expect(w.chain.reads).toBe(CHAIN_TRIES);
            expect(record(w, l).q).toBe(CHAIN_TRIES);
            // The gifts read as not there are the first five to go, whatever their numbers.
            const readEmpty = (): number[] => (record(w, l).st as { m?: number }[]).flatMap((s, i) => (s.m !== undefined ? [i] : []));
            expect(readEmpty()).toEqual([...go.all.slice(0, CHAIN_TRIES)].sort((x, y) => x - y));
            // The next ask goes on from there: two more read as not there, then the paid one.
            expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(7));
            expect(w.chain.reads).toBe(CHAIN_TRIES + 3);
            expect(record(w, l).q).toBe(7);
            expect(readEmpty()).toEqual([...go.all.slice(0, 7)].sort((x, y) => x - y));
            // Those behind it were never asked about.
            for (const i of go.all.slice(8)) expect(record(w, l).st[i]).toEqual({});
            // Paid for later, the gifts stepped past are found again, in their order, once the minute is over.
            w.chain.fund(l.pkh);
            w.clock.t += EMPTY_SEC;
            expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(8));
            for (let s = 3; s <= 5; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBe(go(s + 6));
            expect(giftOf(await ask(w, l, 6, 'n6'))).toBe(go(0));
        }
    });

    it('the order of hand-out cannot be learned from the board: the next to go is not told by what was handed, and falls on each gift alike', async () => {
        // Two gifts. Over many links, the first to ask is handed each of the two about as often.
        const w = world();
        let large = 0;
        const N = 60;
        for (let n = 0; n < N; n++) {
            const l = await made(w, 2, 'all');
            const before = await lookOf(w, l);
            expect(before.board).toEqual([{ i: 0, pkh: l.pkh[0], given: false }, { i: 1, pkh: l.pkh[1], given: false }]);
            if (giftOf(await ask(w, l, 1, 'script')) === 0) large++;
        }
        expect(large).toBeGreaterThan(N / 4);
        expect(large).toBeLessThan((3 * N) / 4);
        // And on a longer link: the gift handed next is the lowest number still free no more often than chance has it.
        let lowest = 0;
        let steps = 0;
        for (let n = 0; n < 10; n++) {
            const l = await made(w, 10, 'given');
            const order = await orderOf(w, l);
            const free = new Set(order);
            for (const g of order.slice(0, -1)) {
                if (g === Math.min(...free)) lowest++;
                free.delete(g);
                steps++;
            }
        }
        expect(lowest).toBeLessThan(steps / 2);
    });

    it('without a board too: the places and the count of free gifts say nothing of which gift goes next', async () => {
        // Three gifts. One seat is handed a gift and told every place and how many are free; the gift that goes
        // after it is, over many links, each of those left about as often.
        const w = world();
        const N = 60;
        let largeFirst = 0;
        let largeNext = 0;
        let waited = 0;
        for (let n = 0; n < N; n++) {
            const l = await made(w, 3, undefined);
            const a = await ask(w, l, 1, 'script');
            if (!('gift' in a)) throw new Error('no gift');
            expect(a.places).toEqual(l.pkh);
            expect((await lookOf(w, l)).free).toBe(2);
            expect((await lookOf(w, l)).board).toBeUndefined();
            if (a.gift.i === 0) {
                largeFirst++;
                continue;
            }
            // It holds one that is not gift 0; gift 0 is among the two left. Another seat asks from another network.
            waited++;
            if (giftOf(await ask(w, l, 2, 'script-elsewhere')) === 0) largeNext++;
        }
        // Gift 0 goes first about one time in three, and second about half of the times that are left.
        expect(largeFirst).toBeGreaterThan(N / 6);
        expect(largeFirst).toBeLessThan(N / 2);
        expect(largeNext).toBeGreaterThan(waited / 4);
        expect(largeNext).toBeLessThan((3 * waited) / 4);
    });

    it('the order is made once: the same body sent again does not make another, and no answer carries its chance', async () => {
        const w = world();
        const l = withBoard(await link(6, { ...RULE, perNet: 1 }), 'all');
        const texts: string[] = [];
        const say = (a: Answer): Answer => {
            texts.push(JSON.stringify(a));
            return a;
        };
        expect(say(await w.guard.handle('new', l.body, 'giver'))).toEqual({ ok: true });
        const chance = record(w, l).o as string;
        expect(chance).toMatch(/^[A-Za-z0-9_-]{22}$/);
        w.chain.fund(l.pkh);
        const first = giftOf(say(await ask(w, l, 1, 'a')));
        // The chance is no part of what makes two bodies the same link: sent again, the body is told ok, by a
        // guard that would draw another chance if it drew one now.
        const kept = w.store.rows.get(l.lid)!.data;
        for (let n = 0; n < 5; n++) expect(say(await w.guard.handle('new', l.body, `again${n}`))).toEqual({ ok: true });
        expect(say(await w.guard.handleText('new', JSON.stringify(l.body), 'again'))).toEqual({ ok: true });
        expect(record(w, l).o).toBe(chance);
        expect(w.store.rows.get(l.lid)!.data).toBe(kept);
        // A body with a chance in it is no body: the order is the guard's to make.
        expect(say(await w.guard.handle('new', { ...l.body, o: chance }, 'again'))).toEqual(BAD);
        // A twin made of the same body in a world with the same chance is handed out in the same order: the
        // sending again changed nothing of it.
        const v = world();
        await v.guard.handle('new', l.body, 'giver');
        v.chain.fund(l.pkh);
        expect(record(v, l).o).toBe(chance);
        const rest = [first];
        for (let s = 2; s <= 6; s++) rest.push(giftOf(say(await ask(w, l, s, `n${s}`))));
        expect(await orderOf(v, l)).toEqual(rest);
        say(await w.guard.handle('look', { lid: l.lid }, 'x'));
        say(await ask(w, l, 1, 'a', { lost: first }));
        say(await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: [txid(1)] }, 'giver'));
        for (const text of texts) expect(text).not.toContain(chance);
    });

    it('a chance is drawn only for a link that is about to be kept: none for a body that is not one, a name that is taken, or a network that made too many', async () => {
        let draws = 0;
        const w = world({ random: { bytes: (n: number): Uint8Array => new Uint8Array(n).fill(++draws) } });
        const l = await link(3);
        expect(await w.guard.handle('new', { ...l.body, rule: { ...RULE, board: 'some' } }, 'n1')).toEqual(BAD);
        expect(draws).toBe(0);
        expect(await w.guard.handle('new', l.body, 'n1')).toEqual({ ok: true });
        expect(draws).toBe(1);
        // The same body again, another body under the same name, and the name of a link that was dropped.
        expect(await w.guard.handle('new', l.body, 'n2')).toEqual({ ok: true });
        expect(await w.guard.handle('new', withBoard(l, 'all').body, 'n2')).toEqual({ refused: 'exists' });
        expect(await w.guard.handle('drop', { lid: l.lid, giverProof: l.giverProof }, 'n2')).toEqual({ ok: true });
        expect(await w.guard.handle('new', l.body, 'n2')).toEqual({ refused: 'exists' });
        expect(draws).toBe(1);
        // One network's links of an hour, and one more: told busy, kept nowhere, and nothing drawn for it.
        for (let n = 1; n < NEW_PER_HOUR; n++) expect(await w.guard.handle('new', (await link(2)).body, 'n1')).toEqual({ ok: true });
        expect(draws).toBe(NEW_PER_HOUR);
        const over = await link(2);
        expect(await w.guard.handle('new', over.body, 'n1')).toEqual({ refused: 'busy' });
        expect(record(w, over)).toBeNull();
        expect(draws).toBe(NEW_PER_HOUR);
    });

    it('the board says which gifts were handed out, never to whom: other seats on other networks at other moments, the same board', async () => {
        const base = await link(6, { ...RULE, perNet: 2 });
        for (const board of ['given', 'all'] as const) {
            const l = withBoard(base, board);
            const run = async (who: readonly (readonly [number, string])[], pause: number): Promise<{ look: Look; w: World }> => {
                const w = world();
                await w.guard.handle('new', l.body, 'giver');
                w.chain.fund(l.pkh);
                for (const [s, net] of who) {
                    expect(giftOf(await ask(w, l, s, net))).toBeGreaterThanOrEqual(0);
                    w.clock.t += pause;
                }
                w.clock.t = T0 + 500;
                return { look: await lookOf(w, l), w };
            };
            const one = await run([[1, 'a'], [2, 'a'], [3, 'b']], 0);
            const two = await run([[40, 'z'], [41, 'y'], [42, 'x']], 100);
            expect(two.look).toEqual(one.look);
            expect(one.look.board!.filter(g => g.given !== false)).toHaveLength(3);
            // The records differ in everything the board leaves out.
            expect(record(two.w, l).seats).not.toEqual(record(one.w, l).seats);
            expect(record(two.w, l).nets).not.toEqual(record(one.w, l).nets);
            expect(record(two.w, l).st).not.toEqual(record(one.w, l).st);
            // The list goes by the gifts' numbers, not by who came first.
            const listed = one.look.board!.map(g => g.i);
            expect(listed).toEqual([...listed].sort((x, y) => x - y));
        }
    });

    it('the order of a link with a board steps past gifts that are not there and comes back for them, as the plain order does', async () => {
        const base = await link(6, { ...RULE, perNet: 1 });
        const kinds: string[][] = [];
        for (const board of LEVELS) {
            const w = world();
            const l = withBoard(base, board);
            await w.guard.handle('new', l.body, 'giver');
            // Three of the six are paid for.
            w.chain.fund([l.pkh[1]!, l.pkh[3]!, l.pkh[4]!]);
            const got: number[] = [];
            const said: string[] = [];
            for (let s = 0; s < 5; s++) {
                const a = await ask(w, l, s, `net${s}`);
                said.push(Object.keys(a)[0]!);
                if ('gift' in a) got.push(a.gift.i);
                w.clock.t += EMPTY_SEC;
            }
            expect([...got].sort((x, y) => x - y)).toEqual([1, 3, 4]);
            // The rest are paid for: those who were told there was none are handed them when they ask again.
            w.chain.fund(l.pkh);
            w.clock.t += EMPTY_SEC;
            for (let s = 0; s < 6; s++) {
                const a = await ask(w, l, s, `net${s}`);
                said.push(Object.keys(a)[0]!);
                if ('gift' in a && !got.includes(a.gift.i)) got.push(a.gift.i);
            }
            expect([...got].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5]);
            check(w, l, await lookOf(w, l));
            kinds.push(said);
        }
        // What each asker was told (a gift, none) is the same whatever the board: only which gift differs.
        expect(kinds[1]).toEqual(kinds[0]);
        expect(kinds[2]).toEqual(kinds[0]);
    });

    it('a hundred asks at once on a link with a board get a hundred different gifts, each place read once, nobody busy', async () => {
        const w = world();
        const l = withBoard(await link(100), 'all');
        await w.guard.handle('new', l.body, 'giver');
        w.chain.fund(l.pkh);
        w.store.lag = true;
        w.chain.lag = true;
        w.marks.lag = true;
        const answers = await Promise.all(Array.from({ length: 100 }, (_, s) => ask(w, l, s, `net-${s}`)));
        expect(answers.filter(a => !('gift' in a))).toEqual([]);
        expect(new Set(answers.map(giftOf)).size).toBe(100);
        expect(w.chain.reads).toBe(100);
        const look = await lookOf(w, l);
        check(w, l, look);
        expect(look.board!.every(g => g.given === true)).toBe(true);
    });

    it('a drip with a board lets its gifts out a few a round, in the link\'s secret order, and the board shows each round once it is handed', async () => {
        const T = T0 + 600;
        const base = await link(6, { ...RULE, when: { kind: 'drip', t: T, k: 2, everySec: 60 }, perNet: 1 });
        const seen: Omit<Look, 'board'>[][] = [];
        for (const board of LEVELS) {
            const w = world();
            const l = withBoard(base, board);
            await w.guard.handle('new', l.body, 'giver');
            w.chain.fund(l.pkh);
            const go = turns(w, l);
            const looks: Look[] = [];
            const see = async (): Promise<Look> => {
                const look = await lookOf(w, l);
                check(w, l, look);
                looks.push(look);
                return look;
            };
            // Before the first round nothing is handed, and the board says so.
            expect(await ask(w, l, 1, 'n1')).toEqual({ wait: T });
            expect(handedGifts(await see())).toEqual(shown(l, []));
            for (let round = 0; round < 3; round++) {
                w.clock.t = T + round * 60;
                const a = 2 * round;
                // The two of this round are the next two of the secret order, not the two lowest numbers left.
                expect(giftOf(await ask(w, l, a + 1, `n${a + 1}`))).toBe(go(a));
                expect(giftOf(await ask(w, l, a + 2, `n${a + 2}`))).toBe(go(a + 1));
                // The round is used up: the next one is named, and after the last the end of the first hold.
                expect(await ask(w, l, a + 3, `n${a + 3}`)).toEqual(round < 2 ? { wait: T + (round + 1) * 60 } : { wait: T + HOLD_SEC, kept: true });
                const look = await see();
                expect(handedGifts(look)).toEqual(shown(l, go.all.slice(0, a + 2)));
                expect(look.free).toBe(4 - a);
                // A board of every gift names those still to come too, by number: which of them is next it does not say.
                if (board === 'all') expect(look.board!.filter(g => !g.given).map(g => g.i)).toEqual([...go.all.slice(a + 2)].sort((x, y) => x - y));
                expectNoSecret(w, l, JSON.stringify(look), [1, 2, 3, 4, 5, 6, 7]);
            }
            seen.push(looks.map(sansBoard));
        }
        // The same gifts to the same seats at the same moments, whatever the board.
        expect(seen[1]).toEqual(seen[0]);
        expect(seen[2]).toEqual(seen[0]);
    });

    it('the board opens nothing: a sealed key is handed only to a seat that asks', async () => {
        const w = world();
        const l = withBoard(await link(4, { ...RULE, perNet: 1, password: true }), 'all');
        await w.guard.handle('new', l.body, 'giver');
        w.chain.fund(l.pkh);
        const look = await lookOf(w, l);
        const text = JSON.stringify(look);
        for (const g of l.body.gifts) expect(text).not.toContain(g.sealed);
        // A place is no proof: put where a proof goes, it is a body that is not one, or a wrong proof like any other.
        expect(await w.guard.handle('ask', { lid: l.lid, kProof: l.pkh[0], seat: seat(1) }, 'x')).toEqual(BAD);
        expect(await w.guard.handle('ask', { lid: l.lid, kProof: l.kProof, seat: seat(1), lost: 0 }, 'x')).toEqual({ refused: 'password' });
        // "Lost" is only ever about the seat's own gift: a gift named from the board is not one.
        const mine = giftOf(await ask(w, l, 1, 'x'));
        const other = (mine + 1) % 4;
        expect(await ask(w, l, 1, 'x', { lost: other })).toEqual({ lost: 'unheld' });
        expect(await ask(w, l, 2, 'y', { lost: other })).toEqual({ lost: 'unheld' });
        expect(handedGifts(await lookOf(w, l))).toEqual(shown(l, [mine]));
    });
});
