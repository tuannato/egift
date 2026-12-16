// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOLD_SEC } from '../../src/core/guard/rule';
import { AGAIN_MOST_MS, CHAIN_TRIES, EMPTY_SEC, FRESH_SEC, LOOP_MAX, PW_LONG, PW_LONG_SEC, PW_SHORT, PW_SHORT_SEC, WRONG_PER_MIN, makeGuard } from './guard';
import { RULE, T0, ask, funded, giftOf, link, record, seat, turns, world } from './testkit';

const UNKNOWN = { refused: 'unknown' };
const BAD = { refused: 'bad' };
const BUSY = { refused: 'busy' };
const NETWORK = { refused: 'network' };
const UNFUNDED = { refused: 'unfunded' };
const NONE = { none: true };

/** The live password counts of a world: those of the ten minutes, and those of the six hours. */
function pwCounts(w: ReturnType<typeof world>): { p: number[]; P: number[] } {
    const of = (c: string): number[] => w.marks.keys().filter(k => k.startsWith(`${c}:`)).map(k => w.marks.count(k)).filter(n => n > 0);
    return { p: of('p'), P: of('P') };
}

describe('ask: the seat and the network', () => {
    it('hands a gift with its sealed key, its place and every place of the link', async () => {
        const w = world();
        const l = await funded(w, 3);
        const go = turns(w, l);
        // And until when the gift is kept for this seat alone: a quarter of an hour from the moment it was handed.
        expect(await ask(w, l, 1, 'a')).toEqual({ gift: { i: go(0), ...l.body.gifts[go(0)] }, places: l.pkh, held: T0 + HOLD_SEC });
    });

    it('gives the same seat the same gift again, without writing or asking the chain, and another seat another gift', async () => {
        const w = world();
        const l = await funded(w, 3);
        const go = turns(w, l);
        const first = await ask(w, l, 1, 'a');
        const puts = w.store.puts;
        expect(await ask(w, l, 1, 'a')).toEqual(first);
        expect(await ask(w, l, 1, 'a')).toEqual(first);
        expect(w.store.puts).toBe(puts);
        expect(w.chain.reads).toBe(1);
        expect(giftOf(await ask(w, l, 2, 'a'))).toBe(go(1));
    });

    it('does not count a seat again when it is seen on a new network', async () => {
        const w = world();
        const l = await funded(w, 5, { ...RULE, perNet: 1 });
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'home'))).toBe(go(0));
        // The same browser on the phone network: the same gift, and that network's share is untouched.
        expect(giftOf(await ask(w, l, 1, 'phone'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'phone'))).toBe(go(1));
        expect(await ask(w, l, 3, 'phone')).toEqual(NETWORK);
        expect(await ask(w, l, 3, 'home')).toEqual(NETWORK);
        expect(record(w, l).nets).toHaveLength(2);
    });

    it('one network is handed no more than the cap the giver set, however many seats ask from it', async () => {
        for (const perNet of [1, 2, 7]) {
            const w = world();
            const l = await funded(w, 50, { ...RULE, perNet });
            const got: number[] = [];
            for (let s = 0; s < 200; s++) {
                const a = await ask(w, l, s, 'script');
                if ('gift' in a) got.push(a.gift.i);
                else expect(a).toEqual(NETWORK);
            }
            expect(got).toHaveLength(perNet);
            // Nothing is kept of a seat that was refused.
            expect(record(w, l).seats).toHaveLength(perNet);
            expect(JSON.stringify(record(w, l))).not.toContain(seat(150));
        }
    });

    it('seats on one network asking at once are still held to the cap', async () => {
        const w = world();
        const l = await funded(w, 20);
        const go = turns(w, l);
        w.store.lag = true;
        w.chain.lag = true;
        const answers = await Promise.all(Array.from({ length: 30 }, (_, s) => ask(w, l, s, 'one-network')));
        expect(answers.filter(a => 'gift' in a).map(giftOf).sort()).toEqual([go(0), go(1)].sort());
        expect(answers.filter(a => !('gift' in a))).toEqual(Array.from({ length: 28 }, () => NETWORK));
        expect(record(w, l).seats).toHaveLength(2);
    });

    it('answers a link whose gifts are not paid for yet with "unfunded", and hands nothing', async () => {
        const w = world();
        const l = await link(3);
        await w.guard.handle('new', l.body, 'n1');
        expect(await ask(w, l, 1, 'a')).toEqual(UNFUNDED);
        expect(record(w, l).seats).toEqual([]);
        // Each gift read as not there is remembered so for a minute, and not asked about by every ask.
        expect(record(w, l).st).toEqual([{ m: T0 }, { m: T0 }, { m: T0 }]);
        const reads = w.chain.reads;
        expect(await ask(w, l, 2, 'b')).toEqual(UNFUNDED);
        expect(w.chain.reads).toBe(reads);
    });

    it('gifts not paid for at the head do not hold up the paid ones behind them', async () => {
        const w = world();
        const l = await link(12);
        await w.guard.handle('new', l.body, 'g');
        const go = turns(w, l);
        // Paid in two payments, and the second has arrived first: the six that go first are not there yet.
        w.chain.fund(go.pkh.slice(6));
        expect(await ask(w, l, 1, 'a')).toEqual(UNFUNDED);
        // The search stands behind the five it read as not there, and goes on from there. Where it stands is a
        // turn in the link's order, not a gift's number.
        expect(record(w, l).q).toBe(5);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(6));
        expect(record(w, l).q).toBe(6);
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(7));
        expect(w.chain.reads).toBe(5 + 2 + 1);
        // When the first payment arrives its gifts are found too, once the others are out and the minute is over.
        w.chain.fund(go.pkh.slice(0, 6));
        w.clock.t += EMPTY_SEC;
        for (let s = 3; s <= 6; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBe(go(s + 5));
        expect(giftOf(await ask(w, l, 7, 'n7'))).toBe(go(0));
    });

    it('dust at a place is no gift, a token is, and a chain that fails is never "empty"', async () => {
        const w = world();
        const l = await link(4);
        await w.guard.handle('new', l.body, 'g');
        const go = turns(w, l);
        w.chain.fund([l.pkh[go(0)]!], 546);
        w.chain.fund([l.pkh[go(1)]!], 999);
        w.chain.fund([l.pkh[go(2)]!], 546, true);
        w.chain.fund([l.pkh[go(3)]!], 1000);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(2));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(3));
        for (const answer of [null, undefined, 'empty', {}, { sats: -1, token: false }, { sats: 1.5, token: false }, { sats: '12x', token: false }, { sats: 5000 }, { sats: 5000, token: 'no' }]) {
            const v = world();
            const m = await funded(v, 2);
            v.chain.at = () => Promise.resolve(answer as never);
            expect(await ask(v, m, 1, 'a'), JSON.stringify(answer)).toEqual(BUSY);
            expect(record(v, m).st).toEqual([{}, {}]);
        }
        // The three spellings of an amount.
        for (const sats of [5000, '5000', 5000n]) {
            const v = world();
            const m = await funded(v, 2);
            v.chain.at = () => Promise.resolve({ sats, token: false });
            expect(giftOf(await ask(v, m, 1, 'a'))).toBe(turns(v, m)(0));
        }
    });
});

describe('ask: proofs', () => {
    it('answers a wrong proof of K as it answers a link that is not there, and never writes the record', async () => {
        const w = world();
        const l = await funded(w, 3);
        const data = w.store.rows.get(l.lid)!.data;
        const puts = w.store.puts;
        expect(await ask(w, l, 1, 'a', { kProof: l.pwProof })).toEqual(UNKNOWN);
        expect(await ask(w, l, 1, 'a', { kProof: l.giverProof })).toEqual(UNKNOWN);
        expect(await ask(w, l, 1, 'a', { lid: (await link(2)).lid })).toEqual(UNKNOWN);
        expect(w.store.puts).toBe(puts);
        expect(w.store.rows.get(l.lid)!.data).toBe(data);
        expect(w.chain.reads).toBe(0);
    });

    it('counts wrong proofs per network apart from the record: busy after ten in a minute', async () => {
        const w = world();
        const l = await funded(w, 3);
        const puts = w.store.puts;
        for (let n = 0; n < WRONG_PER_MIN; n++) expect(await ask(w, l, 1, 'a', { kProof: l.pwProof })).toEqual(UNKNOWN);
        // Past the ten, nothing is written.
        const wrote = w.marks.wrote;
        expect(await ask(w, l, 1, 'a', { kProof: l.pwProof })).toEqual(BUSY);
        expect(await w.guard.handle('drop', { lid: l.lid, giverProof: l.kProof }, 'a')).toEqual(BUSY);
        expect(w.marks.wrote).toBe(wrote);
        expect(w.store.puts).toBe(puts);
        // Another network is not held up by it, and the minute passes.
        expect(await ask(w, l, 1, 'b', { kProof: l.pwProof })).toEqual(UNKNOWN);
        w.clock.t += 60;
        expect(await ask(w, l, 1, 'a', { kProof: l.pwProof })).toEqual(UNKNOWN);
    });

    it('the proof of K and the proof of the password are two: each is asked, neither stands for the other', async () => {
        const w = world();
        const l = await funded(w, 3, { ...RULE, password: true });
        expect(await ask(w, l, 1, 'a', { pwProof: undefined })).toEqual(BAD);
        const noPw = { lid: l.lid, kProof: l.kProof, seat: seat(1) };
        expect(await w.guard.handle('ask', noPw, 'a')).toEqual({ refused: 'password' });
        expect(await w.guard.handle('ask', { ...noPw, pwProof: l.kProof }, 'a')).toEqual({ refused: 'password' });
        // The right password with a wrong proof of K is a stranger, and is not told that the password was right.
        expect(await w.guard.handle('ask', { ...noPw, kProof: l.pwProof, pwProof: l.pwProof }, 'a')).toEqual(UNKNOWN);
        expect(record(w, l).seats).toEqual([]);
        expect(giftOf(await w.guard.handle('ask', { ...noPw, pwProof: l.pwProof }, 'a'))).toBe(turns(w, l)(0));
        // A link without a password is not sent one.
        const plain = await funded(w, 2);
        expect(await ask(w, plain, 1, 'a', { pwProof: plain.pwProof })).toEqual(BAD);
    });

    it('ten wrong passwords in ten minutes make their own network wait, and never close the link', async () => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, password: true });
        const go = turns(w, l);
        w.clock.t = T0 + 1200;
        const puts = w.store.puts;
        const wrong = (): Promise<unknown> => ask(w, l, 1, 'guesser', { pwProof: l.giverProof });
        const until = T0 + 1200 + PW_SHORT_SEC;
        for (let n = 1; n < PW_SHORT; n++) expect(await wrong()).toEqual({ refused: 'password' });
        // A right password among the wrong ones costs nothing and is let in.
        expect(giftOf(await ask(w, l, 5, 'guesser'))).toBe(go(0));
        // The tenth is told how long the network now waits.
        expect(await wrong()).toEqual({ refused: 'password', until });
        // While it waits the network is told to wait whatever it sends, the right password too: nothing is compared.
        w.clock.t = until - 1;
        expect(await wrong()).toEqual({ refused: 'password', until });
        expect(await ask(w, l, 1, 'guesser')).toEqual({ refused: 'password', until });
        expect(w.store.puts).toBe(puts + 1);
        // All the while everybody else opens the link.
        expect(giftOf(await ask(w, l, 2, 'someone-else'))).toBe(go(1));
        // And that network too, once its wait is over.
        w.clock.t = until;
        expect(giftOf(await ask(w, l, 1, 'guesser'))).toBe(go(2));
    });

    it('one network\'s wrong passwords at one link stay within the allowance over a whole day, whenever the day starts', async () => {
        const w = world();
        const l = await funded(w, 2, { ...RULE, password: true });
        const day = T0 - (T0 % 86400) + 86400;
        const counted = (): number => w.marks.keys().filter(k => k.startsWith('P:')).reduce((n, k) => n + w.marks.count(k), 0);
        // Tries made as fast as they are let, for 24 hours: whenever it is told to wait, it waits exactly that long.
        const guesses = async (from: number): Promise<number> => {
            let told = 0;
            w.clock.t = from;
            while (w.clock.t < from + 86400) {
                const before = counted();
                const a = await ask(w, l, 1, 'guesser', { pwProof: l.giverProof });
                expect(a).toMatchObject({ refused: 'password' });
                // Only a try that was told something of the password is counted against the six hours.
                told += counted() - before;
                w.clock.t = ('refused' in a ? a.until : undefined) ?? w.clock.t + 1;
            }
            return told;
        };
        expect(await guesses(day)).toBe((86400 / PW_LONG_SEC) * PW_LONG);
        // And from another starting moment the day's bound holds as well.
        expect(await guesses(day + 10 * 86400 - 1800)).toBe(150);
        // Another link is another count: the same network is not held up there.
        const other = await funded(w, 2, { ...RULE, password: true });
        expect(await ask(w, other, 1, 'guesser', { pwProof: other.giverProof })).toEqual({ refused: 'password' });
    });

    it('while a network waits, right and wrong passwords are told the same, the later end where both counts are used up, and no count is written past its limit', async () => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, password: true });
        const go = turns(w, l);
        const shortEnd = (t: number): number => (Math.floor(t / PW_SHORT_SEC) + 1) * PW_SHORT_SEC;
        const longEnd = (Math.floor(T0 / PW_LONG_SEC) + 1) * PW_LONG_SEC;
        const wrong = (): Promise<unknown> => ask(w, l, 1, 'net', { pwProof: l.giverProof });
        /** Right and wrong, a few times each: every one told `until`, and no count written or started. */
        const waits = async (until: number): Promise<void> => {
            const [wrote, keys] = [w.marks.wrote, w.marks.keys().length];
            for (let n = 0; n < 3; n++) {
                expect(await wrong()).toEqual({ refused: 'password', until });
                expect(await ask(w, l, 2, 'net')).toEqual({ refused: 'password', until });
            }
            expect([w.marks.wrote, w.marks.keys().length]).toEqual([wrote, keys]);
        };
        // The ten minutes used up.
        for (let n = 0; n < PW_SHORT; n++) await wrong();
        await waits(shortEnd(T0));
        // The six hours used up, and the ten minutes with them: the later end is told.
        for (let k = 1; k * PW_SHORT < PW_LONG; k++) {
            w.clock.t = T0 + k * PW_SHORT_SEC;
            for (let n = 0; n < PW_SHORT; n++) await wrong();
        }
        expect(longEnd).toBeGreaterThan(shortEnd(w.clock.t));
        await waits(longEnd);
        // The six hours alone, in ten minutes nobody was counted in: wrong tries fill the ten minutes' count to its
        // limit and no further, and nothing more is counted against the six hours.
        w.clock.t = shortEnd(w.clock.t);
        for (let n = 0; n < PW_SHORT + 3; n++) {
            expect(await wrong()).toEqual({ refused: 'password', until: longEnd });
            expect(await ask(w, l, 2, 'net')).toEqual({ refused: 'password', until: longEnd });
        }
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT], P: [PW_LONG] });
        await waits(longEnd);
        // Once the six hours are over, the network is told again.
        w.clock.t = longEnd;
        expect(await wrong()).toEqual({ refused: 'password' });
        expect(giftOf(await ask(w, l, 2, 'net'))).toBe(go(0));
    });

    it('refuses every malformed field of an ask, and counts none of them', async () => {
        const w = world();
        const l = await funded(w, 3);
        const good = { lid: l.lid, kProof: l.kProof, seat: seat(1) };
        const short = (s: string): string => s.slice(1);
        const bodies: [string, unknown][] = [
            ['null', null],
            ['a list', [good]],
            ['a field too many', { ...good, auth: l.kProof }],
            ['no lid', { kProof: good.kProof, seat: good.seat }],
            ['no proof', { lid: good.lid, seat: good.seat }],
            ['no seat', { lid: good.lid, kProof: good.kProof }],
            ['a short lid', { ...good, lid: short(good.lid) }],
            ['a long lid', { ...good, lid: `${good.lid}A` }],
            ['a short proof', { ...good, kProof: short(good.kProof) }],
            ['a long proof', { ...good, kProof: `${good.kProof}A` }],
            ['a proof that is a number', { ...good, kProof: 12 }],
            ['a proof outside the alphabet', { ...good, kProof: `${good.kProof.slice(0, 42)}/` }],
            ['a short seat', { ...good, seat: short(good.seat) }],
            ['a seat of 32 bytes', { ...good, seat: l.kProof }],
            ['a seat that is null', { ...good, seat: null }],
            ['a short password proof', { ...good, pwProof: short(l.pwProof) }],
            ['a password proof that is null', { ...good, pwProof: null }],
            ['lost as text', { ...good, lost: '0' }],
            ['lost below nought', { ...good, lost: -1 }],
            ['lost and a half', { ...good, lost: 0.5 }],
            ['lost beyond any link', { ...good, lost: 1000 }],
            ['lost that is null', { ...good, lost: null }],
            ['lost that is not a number', { ...good, lost: Number.NaN }],
        ];
        const gets = w.store.gets;
        for (const [name, body] of bodies) expect(await w.guard.handle('ask', body, 'a'), name).toEqual(BAD);
        expect(w.store.gets).toBe(gets);
        expect(w.marks.keys().filter(k => k.startsWith('k:'))).toEqual([]);
        expect(giftOf(await w.guard.handle('ask', good, 'a'))).toBe(turns(w, l)(0));
    });
});

describe('ask: the password and a seat that holds a gift', () => {
    const shortEnd = (t: number): number => (Math.floor(t / PW_SHORT_SEC) + 1) * PW_SHORT_SEC;
    const longEnd = (Math.floor(T0 / PW_LONG_SEC) + 1) * PW_LONG_SEC;

    it('a seat that holds a gift is let in with the right password while its network waits ten minutes, reading only the six hours\' count', async () => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, password: true });
        const go = turns(w, l);
        const first = await ask(w, l, 1, 'room');
        expect(giftOf(first)).toBe(go(0));
        const wrong = (s: number): Promise<unknown> => ask(w, l, s, 'room', { pwProof: l.giverProof });
        for (let n = 0; n < PW_SHORT; n++) await wrong(900 + n);
        const until = shortEnd(T0);
        // Another seat on that network waits, and is told the same whether its password is right or wrong.
        expect(await ask(w, l, 2, 'room')).toEqual({ refused: 'password', until });
        expect(await wrong(2)).toEqual({ refused: 'password', until });
        const [bumps, wrote] = [w.marks.bumps, w.marks.wrote];
        expect(await ask(w, l, 1, 'room')).toEqual(first);
        expect(await ask(w, l, 1, 'room', { lost: go(0) })).toEqual({ lost: 'there' });
        expect([w.marks.bumps - bumps, w.marks.wrote - wrote]).toEqual([2, 0]);
    });

    it('a wrong password from a seat that holds a gift is counted in the six hours, and in the ten minutes up to their limit, which do not hold it up', async () => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, password: true });
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'room'))).toBe(go(0));
        const wrong = (): Promise<unknown> => ask(w, l, 1, 'room', { pwProof: l.giverProof });
        for (let n = 1; n < PW_SHORT; n++) expect(await wrong()).toEqual({ refused: 'password' });
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT - 1], P: [PW_SHORT - 1] });
        // The ten minutes fill to their limit and no further; the six hours go on counting, and the seat is told "wrong".
        for (let n = 0; n < 3; n++) expect(await wrong()).toEqual({ refused: 'password' });
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT], P: [PW_SHORT + 2] });
        // Every other seat of the network waits the ten minutes; this one has its gift again with the right password.
        expect(await ask(w, l, 2, 'room')).toEqual({ refused: 'password', until: shortEnd(T0) });
        expect(giftOf(await ask(w, l, 1, 'room'))).toBe(go(0));
        // The same seat on another link holds nothing there, and waits like everyone on its network.
        const other = await funded(w, 2, { ...RULE, password: true });
        for (let n = 0; n < PW_SHORT; n++) await ask(w, other, 900 + n, 'room', { pwProof: other.giverProof });
        expect(await ask(w, other, 1, 'room')).toEqual({ refused: 'password', until: shortEnd(T0) });
    });

    it('a seat that holds a gift waits as everyone does once its network has used the six hours up, its wrong tries counted there while the ten minutes are full', async () => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, password: true });
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'room'))).toBe(go(0));
        for (let n = 0; n < PW_SHORT; n++) await ask(w, l, 900 + n, 'room', { pwProof: l.giverProof });
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT], P: [PW_SHORT] });
        // With the ten minutes full, the seat's wrong tries are counted in the six hours alone.
        for (let n = PW_SHORT; n < PW_LONG - 1; n++) expect(await ask(w, l, 1, 'room', { pwProof: l.giverProof })).toEqual({ refused: 'password' });
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT], P: [PW_LONG - 1] });
        // The try that uses the six hours up is told their end; from then on that seat and any other are told the
        // same, right or wrong, and nothing is written.
        const until = longEnd;
        expect(await ask(w, l, 1, 'room', { pwProof: l.giverProof })).toEqual({ refused: 'password', until });
        const wrote = w.marks.wrote;
        for (const s of [1, 2]) {
            expect(await ask(w, l, s, 'room')).toEqual({ refused: 'password', until });
            expect(await ask(w, l, s, 'room', { pwProof: l.giverProof })).toEqual({ refused: 'password', until });
        }
        expect(w.marks.wrote).toBe(wrote);
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT], P: [PW_LONG] });
        // In the next ten minutes as well; once the six hours are over, the seat has its gift again.
        w.clock.t = shortEnd(T0);
        expect(await ask(w, l, 1, 'room')).toEqual({ refused: 'password', until });
        w.clock.t = longEnd;
        expect(giftOf(await ask(w, l, 1, 'room'))).toBe(go(0));
    });

    it.each([5, 29, 30, 59])('a right password sent at once with wrong ones from a seat that holds a gift, %i of them before it, is let in only while the six hours\' count it reads is under the allowance', async at => {
        const w = world();
        const l = await funded(w, 4, { ...RULE, password: true });
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'room'))).toBe(go(0));
        w.marks.lag = true;
        w.store.lag = true;
        const answers = await Promise.all(Array.from({ length: 60 }, (_, s) => ask(w, l, 1, 'room', s === at ? {} : { pwProof: l.giverProof })));
        if (at < PW_LONG) expect(giftOf(answers[at]!)).toBe(go(0));
        else expect(answers[at]).toEqual({ refused: 'password', until: longEnd });
        expect(answers.filter(a => JSON.stringify(a) === '{"refused":"password"}')).toHaveLength(PW_LONG - 1);
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT], P: [PW_LONG] });
    });

    it('a seat a draw keeps a gift for is let in with the right password while its network waits ten minutes', async () => {
        const w = world();
        const T = T0 + 600;
        const l = await funded(w, 3, { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, password: true });
        w.clock.t = T;
        expect(await ask(w, l, 1, 'room')).toEqual({ wait: T + 30, draw: true });
        expect(await ask(w, l, 2, 'other')).toEqual({ wait: T + 30, draw: true });
        w.clock.t = T + 30;
        // The draw is made at the next ask: both are kept a gift, and the one who asked is handed its own.
        expect('gift' in (await ask(w, l, 2, 'other'))).toBe(true);
        expect(record(w, l).wins[0].s.map((e: string[]) => e[0])).toEqual([seat(1)]);
        for (let n = 0; n < PW_SHORT; n++) await ask(w, l, 900 + n, 'room', { pwProof: l.giverProof });
        const until = shortEnd(w.clock.t);
        expect(await ask(w, l, 3, 'room')).toEqual({ refused: 'password', until });
        expect(await ask(w, l, 3, 'room', { pwProof: l.giverProof })).toEqual({ refused: 'password', until });
        const [bumps, wrote] = [w.marks.bumps, w.marks.wrote];
        expect('gift' in (await ask(w, l, 1, 'room'))).toBe(true);
        expect([w.marks.bumps - bumps, w.marks.wrote - wrote]).toEqual([1, 0]);
        expect(record(w, l).wins).toBeUndefined();
    });
});

describe('ask: the chain', () => {
    it('hands out only a gift it reads as there at that moment', async () => {
        const w = world();
        const l = await funded(w, 4);
        const go = turns(w, l);
        // The giver took the first two back with the root link before anybody asked.
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(2));
        expect(w.chain.reads).toBe(3);
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(3));
        expect(await ask(w, l, 3, 'c')).toEqual({ wait: T0 + HOLD_SEC, kept: true });
    });

    it('reads five gifts at most as not there in one call, then stops, and goes on from there the next time', async () => {
        const w = world();
        const l = await funded(w, 8);
        const go = turns(w, l);
        for (let i = 0; i < 7; i++) w.chain.spend(go.pkh[i]!);
        expect(await ask(w, l, 1, 'a')).toEqual(UNFUNDED);
        expect(w.chain.reads).toBe(CHAIN_TRIES);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(7));
        expect(w.chain.reads).toBe(CHAIN_TRIES + 3);
    });

    it('says busy and hands nothing when the chain cannot be asked', async () => {
        const w = world();
        const l = await funded(w, 3);
        const go = turns(w, l);
        w.chain.down = true;
        expect(await ask(w, l, 1, 'a')).toEqual(BUSY);
        expect(w.chain.reads).toBe(1);
        expect(record(w, l).seats).toEqual([]);
        w.chain.down = false;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        // A seat that was handed its gift is given it again though the chain is silent: it has it already.
        w.chain.down = true;
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 1, 'a')).toEqual({ gift: { i: go(0), ...l.body.gifts[go(0)] }, places: l.pkh, held: record(w, l).st[go(0)].a + HOLD_SEC });
    });

    it('a reading of "there" stands for twenty seconds for everybody, and no longer', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(record(w, l).st[go(0)].s).toBe(T0);
        w.clock.t = T0 + FRESH_SEC - 1;
        for (let n = 0; n < 5; n++) expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(w.chain.reads).toBe(1);
        w.clock.t = T0 + FRESH_SEC;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(w.chain.reads).toBe(2);
        expect(record(w, l).st[go(0)].s).toBe(T0 + FRESH_SEC);
    });

    it('tells a seat whose gift is gone that it is gone, and still names the gift', async () => {
        const w = world();
        const l = await funded(w, 3);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 1, 'a')).toEqual({ gift: { i: go(0), ...l.body.gifts[go(0)] }, places: l.pkh, gone: true });
        // The seat's network has had that gift: taking it does not give the share back.
        expect(giftOf(await ask(w, l, 2, 'a'))).toBe(go(1));
        expect(await ask(w, l, 3, 'a')).toEqual(NETWORK);
    });

    it('gone is not for ever: the gift is read again when its holder asks, and comes back', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        // A node that lags says empty once.
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        expect(record(w, l).st[go(0)].x).toBe(1);
        const reads = w.chain.reads;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        expect(w.chain.reads).toBe(reads + 1);
        // The node catches up.
        w.chain.fund([l.pkh[go(0)]!]);
        expect(await ask(w, l, 1, 'a')).toEqual({ gift: { i: go(0), ...l.body.gifts[go(0)] }, places: l.pkh, held: T0 + HOLD_SEC });
        expect(record(w, l).st[go(0)].x).toBeUndefined();
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual({ lost: 'there' });
        // And while the chain is silent the seat is told what was last read.
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gone: true });
        w.chain.down = true;
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: go(0) }, gone: true });
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual(BUSY);
    });

    it('says none when every gift was handed out and is gone', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t += HOLD_SEC;
        expect(await ask(w, l, 3, 'c')).toEqual(NONE);
        expect(record(w, l).z).toBe(T0 + HOLD_SEC);
    });
});

describe('ask: holding and losing', () => {
    it('a gift is held for fifteen minutes, then offered to a second seat when none is free, and never to a third', async () => {
        expect(HOLD_SEC).toBe(900);
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        w.clock.t = T0 + 100;
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.clock.t = T0 + HOLD_SEC - 1;
        expect(await ask(w, l, 3, 'c')).toEqual({ wait: T0 + HOLD_SEC, kept: true });
        w.clock.t = T0 + HOLD_SEC;
        expect(giftOf(await ask(w, l, 3, 'c'))).toBe(go(0));
        // The second gift's fifteen minutes are not over.
        expect(await ask(w, l, 4, 'd')).toEqual({ wait: T0 + 100 + HOLD_SEC, kept: true });
        w.clock.t = T0 + 100 + HOLD_SEC;
        expect(giftOf(await ask(w, l, 4, 'd'))).toBe(go(1));
        w.clock.t = T0 + 10 * HOLD_SEC;
        expect(await ask(w, l, 5, 'e')).toEqual(NONE);
        // The record remembers both holders of each, and each of the four keeps being given its own.
        const r = record(w, l);
        expect(go.all.map(i => r.st[i].h.map((at: number) => r.seats[at][0]))).toEqual([
            [seat(1), seat(3)],
            [seat(2), seat(4)],
        ]);
        expect([giftOf(await ask(w, l, 1, 'a')), giftOf(await ask(w, l, 2, 'b')), giftOf(await ask(w, l, 3, 'c')), giftOf(await ask(w, l, 4, 'd'))]).toEqual([go(0), go(1), go(0), go(1)]);
    });

    it('tells the first holder of a gift until when it is kept for it, the same moment at every ask, and tells a second holder nothing of a hold', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        w.clock.t = T0 + 7;
        const first = await ask(w, l, 1, 'a');
        expect(first).toMatchObject({ gift: { i: go(0) }, held: T0 + 7 + HOLD_SEC });
        // Asked again later (a reload): the moment is the one it was, not a quarter of an hour from the asking.
        w.clock.t = T0 + 400;
        expect(await ask(w, l, 1, 'a')).toEqual(first);
        expect(await ask(w, l, 2, 'b')).toMatchObject({ gift: { i: go(1) }, held: T0 + 400 + HOLD_SEC });
        // Past the hold the moment is still said, and is then in the past: the hold is over.
        w.clock.t = T0 + 7 + HOLD_SEC;
        expect(await ask(w, l, 1, 'a')).toEqual(first);
        // A second holder was promised nothing: no hold is told, at the hand-out or after.
        const second = await ask(w, l, 3, 'c');
        expect(giftOf(second)).toBe(go(0));
        expect('held' in second).toBe(false);
        expect('held' in (await ask(w, l, 3, 'c'))).toBe(false);
        // Nor is one told of a gift read as gone.
        w.chain.spend(l.pkh[go(1)]!);
        w.clock.t += FRESH_SEC;
        const gone = await ask(w, l, 2, 'b');
        expect(gone).toMatchObject({ gift: { i: go(1) }, gone: true });
        expect('held' in gone).toBe(false);
    });

    it('offers no held gift while a free one is there, and none that its holder took', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        w.clock.t = T0 + HOLD_SEC;
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.chain.spend(l.pkh[go(0)]!);
        // The other is still kept for the one it was handed to: that is the moment named.
        expect(await ask(w, l, 3, 'c')).toEqual({ wait: T0 + 2 * HOLD_SEC, kept: true });
        // Gone, and when its place said so: that reading is made again only once it is old.
        expect(record(w, l).st[go(0)]).toEqual({ a: T0, h: [0], x: 1, y: T0 + HOLD_SEC });
    });

    it('a second holder is counted against its own network', async () => {
        const w = world();
        const l = await funded(w, 2, { ...RULE, perNet: 1 });
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.clock.t = T0 + HOLD_SEC;
        expect(await ask(w, l, 3, 'a')).toEqual(NETWORK);
        expect(giftOf(await ask(w, l, 3, 'c'))).toBe(go(0));
        expect(await ask(w, l, 4, 'c')).toEqual(NETWORK);
    });

    it('lost gives another gift only when the guard itself offered the gift to a second seat', async () => {
        const w = world();
        const l = await funded(w, 3);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        // Not lost at all: the gift is there.
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual({ lost: 'there' });
        // Somebody's gift, not this seat's; and a seat the guard never handed anything.
        expect(await ask(w, l, 1, 'a', { lost: go(1) })).toEqual({ lost: 'unheld' });
        expect(await ask(w, l, 9, 'z', { lost: go(0) })).toEqual({ lost: 'unheld' });
        expect(await ask(w, l, 1, 'a', { lost: 99 })).toEqual({ lost: 'unheld' });
        // Taken through the root link (the giver's rescue), or by the seat itself: one holder, so no other gift,
        // though a free one is there.
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual({ lost: 'taken' });
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual({ lost: 'taken' });
        expect(record(w, l).st[go(2)]).toEqual({});
        expect(await ask(w, l, 1, 'a')).toMatchObject({ gift: { i: go(0) }, gone: true });
    });

    it('a seat that lost the race the guard made is given one other gift, not counted against its network', async () => {
        for (const perNet of [1, 2]) {
            const w = world();
            const l = await funded(w, 3, { ...RULE, perNet });
            const go = turns(w, l);
            // The third gift is paid for later.
            w.chain.spend(l.pkh[go(2)]!);
            expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
            expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
            w.clock.t = T0 + HOLD_SEC;
            expect(giftOf(await ask(w, l, 4, 'd'))).toBe(go(0));
            // The second holder was faster.
            w.chain.spend(l.pkh[go(0)]!);
            w.chain.fund([l.pkh[go(2)]!]);
            w.clock.t += EMPTY_SEC;
            w.chain.down = true;
            expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual(BUSY);
            w.chain.down = false;
            // The seat is given a gift that is free, never one that another seat holds.
            // It is that gift's first holder: kept for it from this moment.
            expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual({ gift: { i: go(2), ...l.body.gifts[go(2)] }, places: l.pkh, held: w.clock.t + HOLD_SEC });
            expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(2));
            // The seat still counts once against its network, whatever the cap, and is marked as given a gift instead.
            expect(record(w, l).seats[0]).toEqual([seat(1), 0, go(2), 1, 1]);
            expect(record(w, l).st[go(0)].r).toBe(1);
            // The old gift is not this seat's any more.
            expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual({ lost: 'unheld' });
        }
    });

    it('one other gift, and only one, for a gift offered to two: the second to ask is told it was taken', async () => {
        const w = world();
        const l = await funded(w, 6);
        const go = turns(w, l);
        // Four gifts are paid for at first, and two later.
        w.chain.spend(l.pkh[go(4)]!);
        w.chain.spend(l.pkh[go(5)]!);
        for (let s = 0; s < 4; s++) expect(giftOf(await ask(w, l, s, `n${s}`))).toBe(go(s));
        w.clock.t = T0 + HOLD_SEC;
        expect(giftOf(await ask(w, l, 10, 'nb'))).toBe(go(0));
        // Seat 0 is the first to say the gift is lost: it is given the one other gift there is for it.
        w.chain.spend(l.pkh[go(0)]!);
        w.chain.fund(go.pkh.slice(4));
        w.clock.t += EMPTY_SEC;
        expect(giftOf(await ask(w, l, 0, 'n0', { lost: go(0) }))).toBe(go(5));
        // The other holder comes second, and there is no third gift for the one gift.
        expect(await ask(w, l, 10, 'nb', { lost: go(0) })).toEqual({ lost: 'taken' });
        expect(await ask(w, l, 10, 'nb')).toMatchObject({ gift: { i: go(0) }, gone: true });
        // The same seat is never given a second gift so, even when the guard offered its new one to two as well.
        w.clock.t += HOLD_SEC;
        expect(giftOf(await ask(w, l, 11, 'nc'))).toBe(go(4));
        expect(giftOf(await ask(w, l, 12, 'nd'))).toBe(go(1));
        expect(giftOf(await ask(w, l, 13, 'ne'))).toBe(go(2));
        expect(giftOf(await ask(w, l, 14, 'nf'))).toBe(go(3));
        expect(giftOf(await ask(w, l, 15, 'ng'))).toBe(go(5));
        w.chain.spend(l.pkh[go(5)]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 0, 'n0', { lost: go(5) })).toEqual({ lost: 'taken' });
        expect(go.all.map(i => record(w, l).st[i].r ?? 0)).toEqual([1, 0, 0, 0, 0, 0]);
    });

    it('a seat that lost and finds nothing left is told none, and may ask again', async () => {
        const w = world();
        const l = await funded(w, 2);
        const go = turns(w, l);
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 2, 'b'))).toBe(go(1));
        w.clock.t = T0 + HOLD_SEC;
        expect(giftOf(await ask(w, l, 3, 'c'))).toBe(go(0));
        expect(giftOf(await ask(w, l, 4, 'd'))).toBe(go(1));
        w.chain.spend(l.pkh[go(0)]!);
        w.clock.t += FRESH_SEC;
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual(NONE);
        expect(await ask(w, l, 1, 'a', { lost: go(0) })).toEqual(NONE);
        expect(record(w, l).st[go(0)].r).toBeUndefined();
    });
});

describe('ask: many at once', () => {
    it('a hundred asks at once on a hundred gifts get a hundred different gifts, and nobody is told busy', async () => {
        const w = world();
        const l = await funded(w, 100);
        w.store.lag = true;
        w.chain.lag = true;
        w.marks.lag = true;
        const answers = await Promise.all(Array.from({ length: 100 }, (_, s) => ask(w, l, s, `net-${s}`)));
        expect(answers.filter(a => !('gift' in a))).toEqual([]);
        expect(new Set(answers.map(giftOf)).size).toBe(100);
        // No gift has two holders, and each place was asked about once though a hundred asked.
        const r = record(w, l);
        expect(r.st.every((s: { h?: number[] }) => s.h?.length === 1)).toBe(true);
        expect(r.seats).toHaveLength(100);
        expect(w.chain.reads).toBe(100);
        // Every seat is given what it was told when it asks again, and nobody else gets one before the hold is over.
        w.store.lag = false;
        for (const s of [0, 37, 99]) expect(giftOf(await ask(w, l, s, `net-${s}`))).toBe(giftOf(answers[s]!));
        w.clock.t = T0 + HOLD_SEC - 1;
        expect(await ask(w, l, 100, 'net-100')).toEqual({ wait: T0 + HOLD_SEC, kept: true });
    });

    it('the same with the giver\'s transactions known: no place is read at all', async () => {
        const w = world();
        const l = await link(100);
        await w.guard.handle('new', l.body, 'g');
        w.chain.pay('ab'.repeat(32), l.pkh);
        await w.guard.handle('funded', { lid: l.lid, giverProof: l.giverProof, txids: ['ab'.repeat(32)] }, 'g');
        w.store.lag = true;
        w.chain.lag = true;
        const answers = await Promise.all(Array.from({ length: 100 }, (_, s) => ask(w, l, s, `net-${s}`)));
        expect(new Set(answers.map(giftOf)).size).toBe(100);
        expect(answers.every(a => 'gift' in a)).toBe(true);
        expect(w.chain.reads).toBe(0);
    });

    it('a hundred and fifty asks on a hundred gifts: a hundred gifts, fifty told when the first hold ends, nobody busy', async () => {
        const w = world();
        const l = await funded(w, 100);
        w.store.lag = true;
        w.chain.lag = true;
        const answers = await Promise.all(Array.from({ length: 150 }, (_, s) => ask(w, l, s, `net-${s}`)));
        expect(new Set(answers.filter(a => 'gift' in a).map(giftOf)).size).toBe(100);
        expect(answers.filter(a => !('gift' in a))).toEqual(Array.from({ length: 50 }, () => ({ wait: T0 + HOLD_SEC, kept: true })));
    });

    it('a write that loses to another guard on the same record is made again on the record as it then is', async () => {
        const w = world();
        const l = await funded(w, 3);
        const go = turns(w, l);
        // A second guard on the same store, as another process would be: it shares no turn with the first.
        const other = makeGuard({ store: w.store, marks: w.marks, entries: w.entries, chain: w.chain, clock: w.clock, random: { bytes: n => new Uint8Array(n) }, salt: w.salt, unpaidNew: true });
        let raced = false;
        w.store.beforePut = async () => {
            if (raced) return;
            raced = true;
            w.store.beforePut = null;
            expect(giftOf(await other.handle('ask', { lid: l.lid, kProof: l.kProof, seat: seat(2) }, 'b'))).toBe(go(0));
        };
        // Seat 1 read the first gift as there, lost it to seat 2 between its reading and its writing, and is handed the next.
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(1));
        expect(go.all.map(i => record(w, l).st[i].h)).toEqual([[0], [1], undefined]);
    });

    it('writes lost over and over cost the caller nothing until the limit, and then it is told busy', async () => {
        // The guard's short wait after a lost write is over at once here: a wait of that length runs its end at
        // once, and every longer one (the ends the guard gives its calls) keeps real time.
        const w = world({
            timer: {
                after(ms, fn) {
                    if (ms <= AGAIN_MOST_MS) {
                        fn();
                        return () => undefined;
                    }
                    const id = setTimeout(fn, ms);
                    return () => clearTimeout(id);
                },
            },
        });
        const l = await funded(w, 3);
        const go = turns(w, l);
        let lose = LOOP_MAX - 1;
        w.store.beforePut = () => lose-- > 0;
        expect(giftOf(await ask(w, l, 1, 'a'))).toBe(go(0));
        // The chain was asked once for all the readings of the record.
        expect(w.chain.reads).toBe(1);
        w.store.beforePut = () => true;
        expect(await ask(w, l, 2, 'b')).toEqual(BUSY);
        expect(record(w, l).seats).toHaveLength(1);
    });
});

describe('ask: counts that hold under a crowd', () => {
    const bad = (): string => {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        let s = '';
        for (const b of bytes) s += 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[b & 63];
        return `${s}AAAAAAAAAAA`.slice(0, 42) + 'A';
    };

    it('wrong passwords sent at once from one network are counted one by one: ten are compared, and the network then waits', async () => {
        const w = world();
        const l = await funded(w, 5, { ...RULE, password: true });
        w.marks.lag = true;
        w.store.lag = true;
        const answers = await Promise.all(Array.from({ length: 500 }, (_, s) => ask(w, l, s, 'room', { pwProof: bad() })));
        const until = (Math.floor(T0 / PW_SHORT_SEC) + 1) * PW_SHORT_SEC;
        // Nine are told "wrong", the tenth "wrong, and now wait", and the rest only "wait", as a right one would be.
        expect(answers.filter(a => JSON.stringify(a) === '{"refused":"password"}')).toHaveLength(PW_SHORT - 1);
        expect(answers.filter(a => JSON.stringify(a) === JSON.stringify({ refused: 'password', until }))).toHaveLength(500 - PW_SHORT + 1);
        // Only the ten that were told something count against the six hours.
        expect(w.marks.keys().filter(k => k.startsWith('P:')).map(k => w.marks.count(k))).toEqual([PW_SHORT]);
        // The right password straight after waits too.
        expect(await ask(w, l, 1, 'room')).toEqual({ refused: 'password', until });
        expect(record(w, l).seats).toEqual([]);
    });

    it('wrong passwords at once are counted up to each limit and no further, the ten minutes first, and one past the ten minutes adds nothing to the six hours', async () => {
        const w = world();
        const l = await funded(w, 5, { ...RULE, password: true });
        const shortEnd = (t: number): number => (Math.floor(t / PW_SHORT_SEC) + 1) * PW_SHORT_SEC;
        const longEnd = (Math.floor(T0 / PW_LONG_SEC) + 1) * PW_LONG_SEC;
        const wrongAtOnce = async (n: number): Promise<string[]> => {
            w.marks.lag = true;
            const answers = await Promise.all(Array.from({ length: n }, (_, s) => ask(w, l, 100 + s, 'room', { pwProof: bad() })));
            w.marks.lag = false;
            return answers.map(a => JSON.stringify(a)).sort();
        };
        for (let n = 0; n < PW_SHORT - 2; n++) await ask(w, l, 900 + n, 'room', { pwProof: bad() });
        // Five at once: the ninth and the tenth are counted in the ten minutes and in the six hours, the ninth told
        // "wrong" and the tenth "wait"; the three that find the ten minutes at their limit are told "wait", and
        // nothing is written for them.
        let wrote = w.marks.wrote;
        const plain = JSON.stringify({ refused: 'password' });
        const short = JSON.stringify({ refused: 'password', until: shortEnd(T0) });
        expect(await wrongAtOnce(5)).toEqual([plain, short, short, short, short].sort());
        expect(w.marks.wrote - wrote).toBe(2 + 2);
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT], P: [PW_SHORT] });
        // Up to one short of the six hours; then three at once: the one counted within the ten minutes' allowance
        // uses the six hours up, the two past it stop there, and all three are told the six hours' end, the later one.
        w.clock.t = T0 + PW_SHORT_SEC;
        for (let n = 0; n < PW_SHORT; n++) await ask(w, l, 900 + n, 'room', { pwProof: bad() });
        w.clock.t = T0 + 2 * PW_SHORT_SEC;
        for (let n = 0; n < PW_LONG - 2 * PW_SHORT - 1; n++) await ask(w, l, 900 + n, 'room', { pwProof: bad() });
        wrote = w.marks.wrote;
        const long = JSON.stringify({ refused: 'password', until: longEnd });
        expect(await wrongAtOnce(3)).toEqual([long, long, long]);
        expect(w.marks.wrote - wrote).toBe(1 + 1);
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT], P: [PW_LONG] });
    });

    it.each([
        [5, true],
        [30, false],
        [59, false],
    ])('a right password sent at once with wrong ones, %i of them before it, is let in only while the counts it reads are under the allowance', async (at, letIn) => {
        const w = world();
        const l = await funded(w, 5, { ...RULE, password: true });
        w.marks.lag = true;
        w.store.lag = true;
        const answers = await Promise.all(Array.from({ length: 60 }, (_, s) => ask(w, l, s, 'room', s === at ? {} : { pwProof: bad() })));
        const until = (Math.floor(T0 / PW_SHORT_SEC) + 1) * PW_SHORT_SEC;
        if (letIn) expect('gift' in answers[at]!).toBe(true);
        else expect(answers[at]).toEqual({ refused: 'password', until });
        expect(answers.filter(a => JSON.stringify(a) === '{"refused":"password"}')).toHaveLength(PW_SHORT - 1);
        expect(pwCounts(w)).toEqual({ p: [PW_SHORT], P: [PW_SHORT] });
    });

    it('thirty people in one room sending the right password at once are all let in', async () => {
        const w = world();
        const l = await funded(w, 40, { ...RULE, perNet: 30, password: true });
        w.marks.lag = true;
        w.store.lag = true;
        w.chain.lag = true;
        const answers = await Promise.all(Array.from({ length: 30 }, (_, s) => ask(w, l, s, 'room')));
        expect(new Set(answers.map(giftOf)).size).toBe(30);
        expect(answers.every(a => 'gift' in a)).toBe(true);
        // A right password counts nothing.
        expect(w.marks.keys().filter(k => /^[pP]:/.test(k))).toEqual([]);
    });

    it('new links sent at once from one network are counted one by one: twenty are made', async () => {
        const w = world();
        w.marks.lag = true;
        w.store.lag = true;
        const links = await Promise.all(Array.from({ length: 300 }, () => link(2)));
        const answers = await Promise.all(links.map(l => w.guard.handle('new', l.body, 'spam')));
        expect(answers.filter(a => 'ok' in a)).toHaveLength(20);
        expect(answers.filter(a => !('ok' in a))).toEqual(Array.from({ length: 280 }, () => BUSY));
        expect(w.store.rows.size).toBe(20);
    });

    it('wrong proofs sent at once from one network are counted one by one: ten are told unknown, the rest busy', async () => {
        const w = world();
        const l = await funded(w, 3);
        w.marks.lag = true;
        const answers = await Promise.all(Array.from({ length: 300 }, (_, s) => w.guard.handle('ask', { lid: l.lid, kProof: bad(), seat: seat(s) }, 'out')));
        expect(answers.filter(a => JSON.stringify(a) === JSON.stringify(UNKNOWN))).toHaveLength(WRONG_PER_MIN);
        expect(answers.filter(a => JSON.stringify(a) === JSON.stringify(BUSY))).toHaveLength(300 - WRONG_PER_MIN);
    });

    it('when a count cannot be written no password is compared: wrong and right are told the same', async () => {
        const w = world();
        const l = await funded(w, 5, { ...RULE, password: true });
        const go = turns(w, l);
        w.marks.broken = true;
        for (let n = 0; n < 50; n++) expect(await ask(w, l, n, 'room', { pwProof: bad() })).toEqual(BUSY);
        expect(await ask(w, l, 1, 'room')).toEqual(BUSY);
        expect(record(w, l).seats).toEqual([]);
        w.marks.broken = false;
        const first = await ask(w, l, 1, 'room');
        expect(giftOf(first)).toBe(go(0));
        // A seat that holds a gift is told the same: its count of the six hours is asked, right or wrong.
        w.marks.broken = true;
        expect(await ask(w, l, 1, 'room')).toEqual(BUSY);
        expect(await ask(w, l, 1, 'room', { pwProof: bad() })).toEqual(BUSY);
        expect(await ask(w, l, 2, 'room')).toEqual(BUSY);
    });

    it('past the allowance a right password is refused on the counts alone, and counts that fail refuse it too', async () => {
        const w = world();
        const l = await funded(w, 5, { ...RULE, password: true });
        for (let n = 0; n < PW_SHORT; n++) await ask(w, l, 1, 'room', { pwProof: bad() });
        const calls = (): number[] => [w.marks.bumps, w.marks.wrote];
        let before = calls();
        expect(await ask(w, l, 1, 'room')).toMatchObject({ refused: 'password' });
        // The two counts are read, and nothing is added to them.
        expect(calls().map((n, i) => n - before[i]!)).toEqual([2, 0]);
        // A wrong password now finds the ten minutes at their limit, and the six hours are read: nothing is added.
        before = calls();
        expect(await ask(w, l, 1, 'room', { pwProof: bad() })).toMatchObject({ refused: 'password' });
        expect(calls().map((n, i) => n - before[i]!)).toEqual([2, 0]);
        expect(w.marks.keys().filter(k => /^[pP]:/.test(k)).map(k => w.marks.count(k))).toEqual([PW_SHORT, PW_SHORT]);
        w.marks.broken = true;
        expect(await ask(w, l, 1, 'room')).toEqual(BUSY);
        // A link without a password asks nothing of the counts.
        const v = world();
        const plain = await funded(v, 2);
        const none = v.marks.bumps;
        expect(giftOf(await ask(v, plain, 1, 'room'))).toBe(turns(v, plain)(0));
        expect(v.marks.bumps).toBe(none);
    });
});
