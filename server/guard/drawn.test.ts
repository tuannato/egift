// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC, type Rule } from '../../src/core/guard/rule';
import { FRESH_SEC, type Answer } from './guard';
import { RULE, T0, ask, funded, giftOf, record, seat, turns, world, type TestLink, type World } from './testkit';
import { hex, mac, unb64 } from './wire';

/*
 * A draw in numbers (`Answer.drawn`): how many names it drew among, for how many gifts, and how many gifts are held
 * when an answer is given. Told with the waits that follow a draw and with the gifts its promises hand out, while its
 * winners may still come for them; never with a draw's own wait, a look, a refusal, or any other gift.
 */

const T = T0 + 600;
const WIN = 30;
const AT_WINDOW: Rule = { ...RULE, when: { kind: 'at', t: T }, windowSec: WIN };
/** A round a minute, a window of ten seconds, half an hour for a winner to come, and one gift to a network. */
const ROUNDS: Rule = { ...RULE, when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: 10, holdSec: 1800, perNet: 1 };

/** The seats in the order the open window's chance puts them, worked out here from the record's own random value. */
function ranked(w: World, l: TestLink, seats: number[]): number[] {
    const key = unb64(record(w, l).rel.seed, 16)!;
    const rank = (s: number): string => hex(mac(key, unb64(seat(s), 16)!));
    return [...seats].sort((x, y) => (rank(x) < rank(y) ? -1 : 1));
}

/** Change the record as the store holds it, for a state a test cannot live through quickly. */
function rewrite(w: World, l: TestLink, change: (rec: any) => void): void {
    const row = w.store.rows.get(l.lid)!;
    const rec = JSON.parse(row.data);
    change(rec);
    w.store.rows.set(l.lid, { version: row.version, data: JSON.stringify(rec) });
}

const told = (a: Answer): boolean => 'drawn' in a;

describe('a draw in numbers', () => {
    it('six seats for three gifts: the waits of those not chosen, kept ones too, and the winners\' gifts say so; a draw\'s own waits and the looks never do', async () => {
        const w = world();
        const l = await funded(w, 3, AT_WINDOW);
        const six = [1, 2, 3, 4, 5, 6];
        w.clock.t = T + 1;
        for (const s of six) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + WIN, draw: true });
        expect(JSON.stringify(await w.guard.handle('look', { lid: l.lid }, 'n9'))).not.toContain('drawn');
        const order = ranked(w, l, six);
        const winners = order.slice(0, 3);
        const losers = order.slice(3);
        const counts = { end: T + WIN, entries: 6, gifts: 3 };
        w.clock.t = T + WIN;
        for (const s of losers) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + WIN + HOLD_SEC, drawn: { ...counts, holding: 3 } });
        for (const s of winners) {
            const a = await ask(w, l, s, `n${s}`);
            expect(giftOf(a)).toBeGreaterThanOrEqual(0);
            // A promise kept is a gift held: the count stays.
            expect(a).toMatchObject({ held: T + WIN + HOLD_SEC, drawn: { ...counts, holding: 3 } });
        }
        // Every gift is in somebody's hands: those not chosen are told when the first is no longer kept, and the counts.
        for (const s of losers) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + WIN + HOLD_SEC, kept: true, drawn: { ...counts, holding: 3 } });
        expect(JSON.stringify(await w.guard.handle('look', { lid: l.lid }, 'n9'))).not.toContain('drawn');
        // Kept in the record as three numbers, beside nothing of who.
        expect(record(w, l).dr).toEqual({ e: T + WIN, n: 6, k: 3 });
    });

    it('a seat entered twice, or handed over twice by the entries, is one name', async () => {
        const w = world();
        const l = await funded(w, 3, AT_WINDOW);
        w.clock.t = T + 1;
        for (const s of [1, 1, 2]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + WIN, draw: true });
        const tag = w.entries.peek(l.lid, T)[0]![1];
        const all = w.entries.all.bind(w.entries);
        w.entries.all = async (lid, t) => [...(await all(lid, t)), [seat(1), tag], ['not a seat', tag]];
        w.clock.t = T + WIN;
        // Two promised, the third gift first come, and the next is told when the promises lapse.
        expect(told(await ask(w, l, 9, 'n9'))).toBe(false);
        expect(await ask(w, l, 10, 'n10')).toEqual({ wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: 2, gifts: 3, holding: 3 } });
        expect(record(w, l).dr).toEqual({ e: T + WIN, n: 2, k: 3 });
    });

    it('where networks are held to their share the gifts are the room the draw had, not how many won', async () => {
        const w = world();
        const l = await funded(w, 3, { ...AT_WINDOW, perNet: 1 });
        w.clock.t = T + 1;
        expect(await ask(w, l, 1, 'a')).toEqual({ wait: T + WIN, draw: true });
        expect(await ask(w, l, 2, 'a')).toEqual({ refused: 'network' });
        expect(await ask(w, l, 3, 'b')).toEqual({ wait: T + WIN, draw: true });
        expect(await ask(w, l, 4, 'b')).toEqual({ refused: 'network' });
        w.clock.t = T + WIN;
        expect(told(await ask(w, l, 5, 'c'))).toBe(false);
        expect(await ask(w, l, 6, 'd')).toEqual({ wait: T + WIN + HOLD_SEC, drawn: { end: T + WIN, entries: 2, gifts: 3, holding: 3 } });
        expect(record(w, l).wins[0].s).toHaveLength(2);
    });

    it('in rounds the newer draw is told in place of the older, a gift held from the older counts as held, and a winner who comes late still reads its own', async () => {
        const w = world();
        const l = await funded(w, 3, ROUNDS);
        w.clock.t = T + 1;
        for (const s of [1, 2]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 10, draw: true });
        const [won0, lost0] = ranked(w, l, [1, 2]) as [number, number];
        w.clock.t = T + 10;
        expect(await ask(w, l, lost0, `n${lost0}`)).toEqual({ wait: T + 60, drawn: { end: T + 10, entries: 2, gifts: 1, holding: 1 } });
        // The next round's window is open, and nobody is in it yet: the winner of the first comes only now.
        w.clock.t = T + 61;
        const late = await ask(w, l, won0, `n${won0}`);
        expect(giftOf(late)).toBeGreaterThanOrEqual(0);
        expect(late).toMatchObject({ drawn: { end: T + 10, entries: 2, gifts: 1, holding: 1 } });
        w.clock.t = T + 62;
        for (const s of [lost0, 3]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 70, draw: true });
        const [won1, lost1] = ranked(w, l, [lost0, 3]) as [number, number];
        w.clock.t = T + 70;
        expect(await ask(w, l, lost1, `n${lost1}`)).toEqual({ wait: T + 120, drawn: { end: T + 70, entries: 2, gifts: 1, holding: 2 } });
        expect(record(w, l).dr).toEqual({ e: T + 70, n: 2, k: 1 });
        expect(await ask(w, l, won1, `n${won1}`)).toMatchObject({ drawn: { end: T + 70, entries: 2, gifts: 1, holding: 2 } });
    });

    it('a winner of the older draw who comes after the newer one is handed its gift with neither draw\'s numbers', async () => {
        const w = world();
        const l = await funded(w, 3, ROUNDS);
        w.clock.t = T + 1;
        for (const s of [1, 2]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 10, draw: true });
        const [won0, lost0] = ranked(w, l, [1, 2]) as [number, number];
        w.clock.t = T + 10;
        expect(await ask(w, l, lost0, `n${lost0}`)).toMatchObject({ drawn: { end: T + 10 } });
        w.clock.t = T + 62;
        for (const s of [lost0, 3]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 70, draw: true });
        const [, lost1] = ranked(w, l, [lost0, 3]) as [number, number];
        w.clock.t = T + 71;
        expect(await ask(w, l, lost1, `n${lost1}`)).toMatchObject({ drawn: { end: T + 70 } });
        expect(record(w, l).dr).toMatchObject({ e: T + 70 });
        // Its promise still stands: the gift is the older draw's, and the numbers kept now are the newer's.
        const late = await ask(w, l, won0, `n${won0}`);
        expect(giftOf(late)).toBeGreaterThanOrEqual(0);
        expect(told(late)).toBe(false);
    });

    it('a wait after a draw says its numbers only while the newest window the record marks is that draw\'s own', async () => {
        const w = world();
        const l = await funded(w, 3, ROUNDS);
        w.clock.t = T + 1;
        for (const s of [1, 2]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 10, draw: true });
        w.clock.t = T + 62;
        for (const s of [3, 4]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + 70, draw: true });
        const [, lost1] = ranked(w, l, [3, 4]) as [number, number];
        w.clock.t = T + 71;
        expect(await ask(w, l, lost1, `n${lost1}`)).toMatchObject({ drawn: { end: T + 70 } });
        expect(record(w, l).rw).toBe(T + 60);
        // Numbers of the first round's draw beside a record whose newest window is the second's (as a guard from before
        // the numbers could leave it between two versions): none is said.
        rewrite(w, l, rec => {
            rec.dr = { e: T + 10, n: 2, k: 1 };
        });
        expect(await ask(w, l, lost1, `n${lost1}`)).toEqual({ wait: T + 120 });
    });

    it('in a newer window a wait owed to a seat that lost a gift says nothing of the older draw: before anyone entered it, and after', async () => {
        const w = world();
        const l = await funded(w, 3, ROUNDS);
        const go = turns(w, l);
        w.clock.t = T + 1;
        expect(await ask(w, l, 1, 'n1')).toEqual({ wait: T + 10, draw: true });
        w.clock.t = T + 10;
        expect(giftOf(await ask(w, l, 1, 'n1'))).toBe(go(0));
        // A second seat was handed the same gift (as it is once a hold is over), and the first took it home.
        rewrite(w, l, rec => {
            rec.st[go(0)].h.push(rec.seats.length);
            rec.seats.push([seat(9), rec.seats[0][1], go(0), 1]);
        });
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t = T + 61;
        expect(await ask(w, l, 9, 'n1', { lost: go(0) })).toEqual({ wait: T + 70 });
        expect(await ask(w, l, 2, 'n2')).toEqual({ wait: T + 70, draw: true });
        expect(record(w, l).rw).toBe(T + 60);
        expect(await ask(w, l, 9, 'n1', { lost: go(0) })).toEqual({ wait: T + 70 });
    });

    it('a draw nobody won is kept with its numbers, and the gifts it had room for are none', async () => {
        const w = world();
        const l = await funded(w, 2, AT_WINDOW);
        w.clock.t = T + 1;
        for (const s of [1, 2]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + WIN, draw: true });
        // Every gift was read as gone before the draw (the giver took them back).
        rewrite(w, l, rec => {
            for (const st of rec.st) st.x = 1;
        });
        w.clock.t = T + WIN;
        expect(await ask(w, l, 1, 'n1')).toEqual({ none: true });
        expect(record(w, l).dr).toEqual({ e: T + WIN, n: 2, k: 0 });
        expect(record(w, l).wins).toBeUndefined();
    });

    it('a draw made after its winners could have come, or asked about after that, says nothing', async () => {
        const w = world();
        const l = await funded(w, 2, AT_WINDOW);
        w.clock.t = T + 1;
        expect(await ask(w, l, 1, 'n1')).toEqual({ wait: T + WIN, draw: true });
        w.clock.t = T + WIN + HOLD_SEC;
        expect(told(await ask(w, l, 5, 'n5'))).toBe(false);
        expect(record(w, l).dr).toBeUndefined();

        const v = world();
        const m = await funded(v, 2, AT_WINDOW);
        v.clock.t = T + 1;
        for (const s of [1, 2, 3]) expect(await ask(v, m, s, `n${s}`)).toEqual({ wait: T + WIN, draw: true });
        const [won, won2, lost] = ranked(v, m, [1, 2, 3]) as [number, number, number];
        v.clock.t = T + WIN + 5;
        for (const s of [won, won2]) expect(told(await ask(v, m, s, `n${s}`))).toBe(true);
        v.clock.t = T + WIN + HOLD_SEC - 1;
        expect(await ask(v, m, lost, `n${lost}`)).toEqual({ wait: T + WIN + 5 + HOLD_SEC, kept: true, drawn: { end: T + WIN, entries: 3, gifts: 2, holding: 2 } });
        v.clock.t = T + WIN + HOLD_SEC;
        expect(await ask(v, m, lost, `n${lost}`)).toEqual({ wait: T + WIN + 5 + HOLD_SEC, kept: true });
    });

    it('a record whose draw kept no numbers is answered as it always was', async () => {
        const w = world();
        const l = await funded(w, 3, AT_WINDOW);
        const six = [1, 2, 3, 4, 5, 6];
        w.clock.t = T + 1;
        for (const s of six) await ask(w, l, s, `n${s}`);
        const order = ranked(w, l, six);
        w.clock.t = T + WIN;
        await ask(w, l, 99, 'n99');
        rewrite(w, l, rec => {
            delete rec.dr;
        });
        for (const s of order.slice(3)) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + WIN + HOLD_SEC });
        for (const s of order.slice(0, 3)) {
            const a = await ask(w, l, s, `n${s}`);
            expect(giftOf(a)).toBeGreaterThanOrEqual(0);
            expect(told(a)).toBe(false);
        }
    });

    it('nothing is told with a gift handed first come, a gift handed before, or a wrong password', async () => {
        const w = world();
        const l = await funded(w, 3, { ...AT_WINDOW, password: true });
        w.clock.t = T + 1;
        for (const s of [1, 2]) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + WIN, draw: true });
        w.clock.t = T + WIN;
        const first = await ask(w, l, 7, 'n7');
        expect(giftOf(first)).toBeGreaterThanOrEqual(0);
        expect(told(first)).toBe(false);
        expect(told(await ask(w, l, 1, 'n1'))).toBe(true);
        const again = await ask(w, l, 1, 'n1');
        expect(giftOf(again)).toBeGreaterThanOrEqual(0);
        expect(told(again)).toBe(false);
        expect(await ask(w, l, 8, 'n8', { pwProof: l.kProof })).toEqual({ refused: 'password' });
    });

    it('what is held falls once a winner\'s gift is read as gone', async () => {
        const w = world();
        const l = await funded(w, 2, AT_WINDOW);
        const three = [1, 2, 3];
        w.clock.t = T + 1;
        for (const s of three) expect(await ask(w, l, s, `n${s}`)).toEqual({ wait: T + WIN, draw: true });
        const [a, b, lost] = ranked(w, l, three) as [number, number, number];
        w.clock.t = T + WIN;
        const gift = giftOf(await ask(w, l, a, `n${a}`));
        expect(giftOf(await ask(w, l, b, `n${b}`))).toBeGreaterThanOrEqual(0);
        const counts = { end: T + WIN, entries: 3, gifts: 2 };
        expect(await ask(w, l, lost, `n${lost}`)).toEqual({ wait: T + WIN + HOLD_SEC, kept: true, drawn: { ...counts, holding: 2 } });
        // Taken home, and read so when its seat opens the link again.
        w.chain.spend(l.pkh[gift]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, a, `n${a}`)).toMatchObject({ gift: { i: gift }, gone: true });
        expect(await ask(w, l, lost, `n${lost}`)).toEqual({ wait: T + WIN + HOLD_SEC, kept: true, drawn: { ...counts, holding: 1 } });
    });

    it('only numbers are told, and telling them writes nothing', async () => {
        const w = world();
        const l = await funded(w, 3, AT_WINDOW);
        const six = [1, 2, 3, 4, 5, 6];
        w.clock.t = T + 1;
        for (const s of six) await ask(w, l, s, `n${s}`);
        const order = ranked(w, l, six);
        w.clock.t = T + WIN;
        await ask(w, l, 99, 'n99');
        const puts = w.store.puts;
        for (const s of [...order.slice(3), 99, 100]) {
            const a = await ask(w, l, s, `n${s}`);
            const drawn = 'wait' in a ? a.drawn : undefined;
            expect(Object.keys(drawn ?? {}).sort()).toEqual(['end', 'entries', 'gifts', 'holding']);
            for (const x of Object.values(drawn!)) expect(Number.isSafeInteger(x)).toBe(true);
        }
        expect(w.store.puts).toBe(puts);
        const kept = record(w, l).dr;
        expect(Object.keys(kept).sort()).toEqual(['e', 'k', 'n']);
        for (const x of Object.values(kept)) expect(typeof x).toBe('number');
    });
});
