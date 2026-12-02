import { afterEach, describe, expect, it } from 'vitest';
import { fundingPlaces, sameFunding } from './funding';
import { TIMED_GIFTS, setTimedGiftsForTests, timedGifts } from './gate';
import { deriveKey } from './keys';
import { decodeFragment, encodeLink } from './link';
import { lockedPlace, placeOf, plainPlace } from './lock';
import { riddleRoot } from './riddle';
import { fundLinks } from './bip21';
import { T_2027 } from './testkit';
import type { PackageKey, PackageLink, Place } from './types';

const ORIGIN = 'https://egift.cash';
const SECRET = Uint8Array.from({ length: 16 }, (_, i) => i);
const base = { version: 1 as const, secret: SECRET, wrapper: 'snowbox' };
const T = T_2027;

afterEach(() => setTimedGiftsForTests(null));

/**
 * What the create step does for each kind of gift: keys, the places it means to fund, and the link it writes.
 * `opensAt`: the lock time, for the timed kinds.
 */
async function make(kind: 'plain' | 'riddle' | 'riddle-hidden' | 'open' | 'answers' | 'answers-hidden', n: number, opensAt?: number): Promise<{ link: string; keys: PackageKey[]; meant: Place[] }> {
    const time = { opensAt };
    let keys: PackageKey[];
    if (kind === 'plain') keys = [deriveKey(SECRET)];
    else if (kind === 'open') keys = Array.from({ length: n }, (_, i) => deriveKey(SECRET, i));
    else {
        const root = await riddleRoot(SECRET, 'cat');
        keys = Array.from({ length: kind.startsWith('answers') ? n : 1 }, (_, i) => deriveKey(root, i));
    }
    const meant = keys.map(k => placeOf(time, k));
    const body: PackageLink =
        kind === 'plain'
            ? { ...base, ...time }
            : kind === 'open'
              ? { ...base, many: true, ...time }
              : kind === 'riddle'
                ? { ...base, riddle: 'What says meow?', spot: meant[0]!.hash, ...time }
                : kind === 'riddle-hidden'
                  ? { ...base, riddle: 'What says meow?', ...time }
                  : kind === 'answers'
                    ? { ...base, riddle: 'What says meow?', many: true, spots: meant.map(p => p.hash), ...time }
                    : { ...base, riddle: 'What says meow?', many: true, ...time };
    return { link: encodeLink(body, ORIGIN), keys, meant };
}

const KINDS = [
    ['plain', 1],
    ['riddle', 1],
    ['riddle-hidden', 1],
    ['open', 2],
    ['open', 9],
    ['answers', 2],
    ['answers', 9],
    ['answers-hidden', 3],
] as const;

describe('fundingPlaces: where the written link says the gifts are', () => {
    it('agrees with what the create step means to fund, for a single gift and a batch of every kind', async () => {
        for (const [kind, n] of KINDS) {
            const { link, keys, meant } = await make(kind, n);
            const named = fundingPlaces(link, keys);
            expect(named, kind).not.toBeNull();
            expect(named!.length).toBe(keys.length);
            expect(sameFunding(named, meant), kind).toBe(true);
            // Every one a plain address: what a gift has always been funded at.
            for (const [i, p] of named!.entries()) {
                expect(p).toEqual(plainPlace(keys[i]!));
                expect(p.address.startsWith('ecash:q')).toBe(true);
            }
        }
    });

    it("one link for more than nine gifts: funded only when the link's count is the number of keys, never more keys than a link says", async () => {
        for (const n of [10, 12, 19, 45]) {
            const keys = Array.from({ length: n }, (_, i) => deriveKey(SECRET, i));
            for (const time of [{}, { opensAt: T }]) {
                const link = encodeLink({ ...base, many: true, count: n, ...time }, ORIGIN);
                const named = fundingPlaces(link, keys);
                expect(named?.length, `${n}`).toBe(n);
                expect(sameFunding(named, keys.map(k => placeOf({ ...time }, k)))).toBe(true);
                // One key fewer or one more than the count: the receiver would look at other places than the ones funded.
                expect(fundingPlaces(link, keys.slice(0, n - 1))).toBeNull();
                expect(fundingPlaces(link, [...keys, deriveKey(SECRET, n)])).toBeNull();
            }
            // The same keys behind a link with no count: its readers look at nine places, so more than nine are refused.
            expect(fundingPlaces(encodeLink({ ...base, many: true }, ORIGIN), keys)).toBeNull();
        }
        // A link with no count still funds two to nine, as before; a count of twelve does not fund nine.
        const nine = Array.from({ length: 9 }, (_, i) => deriveKey(SECRET, i));
        expect(fundingPlaces(encodeLink({ ...base, many: true }, ORIGIN), nine)?.length).toBe(9);
        expect(fundingPlaces(encodeLink({ ...base, many: true, count: 12 }, ORIGIN), nine)).toBeNull();
    });

    it('several gifts with a link each: each link names its own gift', async () => {
        const secrets = [1, 2, 3].map(i => new Uint8Array(16).fill(i));
        const gifts = secrets.map(secret => {
            const key = deriveKey(secret);
            return { key, place: plainPlace(key), link: encodeLink({ version: 1, secret, wrapper: 'snowbox' }, ORIGIN) };
        });
        for (const g of gifts) expect(sameFunding(fundingPlaces(g.link, [g.key]), [g.place])).toBe(true);
        // A gift's key against another gift's link: caught.
        expect(fundingPlaces(gifts[0]!.link, [gifts[1]!.key])).toBeNull();
        expect(sameFunding(fundingPlaces(gifts[0]!.link, [gifts[0]!.key]), [gifts[1]!.place])).toBe(false);
    });

    it('timed: the same for every kind, at `ecash:p…` addresses made from the time the link carries', async () => {
        setTimedGiftsForTests(true);
        for (const [kind, n] of KINDS) {
            const { link, keys, meant } = await make(kind, n, T);
            const named = fundingPlaces(link, keys);
            expect(named, kind).not.toBeNull();
            expect(sameFunding(named, meant), kind).toBe(true);
            for (const [i, p] of named!.entries()) {
                expect(p).toEqual(lockedPlace(keys[i]!, T));
                expect(p.address.startsWith('ecash:p')).toBe(true);
                expect(p.opensAt).toBe(T);
                // A request can be drawn for it, and it names that address.
                expect(fundLinks(p, 8_888n).bip21.startsWith(p.address + '?')).toBe(true);
            }
            // Where a link names its gifts, it names these places' hashes.
            const decoded = decodeFragment(link.slice(link.indexOf('#')))!;
            if (decoded.spot) expect(decoded.spot).toEqual(named![0]!.hash);
            if (decoded.spots) expect(decoded.spots).toEqual(named!.map(p => p.hash));
        }
        // The fixed vector.
        const one = fundingPlaces('https://egift.cash/snowbox/#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA', [deriveKey(SECRET)]);
        expect(one![0]!.address).toBe('ecash:pzzd86xy5rks5vfqz2p9ehum5fu7gam48cff9dea0s');
    });

    it('the two ways money could go where the link does not point are both caught', async () => {
        setTimedGiftsForTests(true);
        const { link, keys } = await make('plain', 1, T);
        const named = fundingPlaces(link, keys);
        // (a) The address about to be funded was made from another time than the one written in the link: one
        // minute off is another address, and nobody could find the money from the link.
        expect(sameFunding(named, [lockedPlace(keys[0]!, T + 60)])).toBe(false);
        expect(sameFunding(named, [lockedPlace(keys[0]!, T - 60)])).toBe(false);
        // (b) A call site still means the key's plain address: not locked at all, and the link reads "empty".
        expect(sameFunding(named, [plainPlace(keys[0]!)])).toBe(false);
        // And the other way round: a plain link, a timed address about to be funded.
        const plain = await make('plain', 1);
        expect(sameFunding(fundingPlaces(plain.link, plain.keys), [lockedPlace(plain.keys[0]!, T)])).toBe(false);
        // A place changed in any one part.
        const right = lockedPlace(keys[0]!, T);
        expect(sameFunding(named, [right])).toBe(true);
        expect(sameFunding(named, [{ ...right, address: plainPlace(keys[0]!).address }])).toBe(false);
        expect(sameFunding(named, [{ ...right, redeem: undefined }])).toBe(false);
        expect(sameFunding(named, [{ ...right, opensAt: undefined }])).toBe(false);
        expect(sameFunding(named, [{ ...right, hash: plainPlace(keys[0]!).hash }])).toBe(false);
        // Another count, or no answer at all, is not "the same".
        expect(sameFunding(named, [])).toBe(false);
        expect(sameFunding(named, [right, right])).toBe(false);
        expect(sameFunding(null, [right])).toBe(false);
        expect(sameFunding([], [])).toBe(false);
    });

    it('keys that are not the link\'s, spots that are not the keys\', and anything that is not a link: no places', async () => {
        const other = deriveKey(new Uint8Array(16).fill(9));
        const plain = await make('plain', 1);
        expect(fundingPlaces(plain.link, [other])).toBeNull();
        expect(fundingPlaces(plain.link, [deriveKey(SECRET, 1)])).toBeNull();
        expect(fundingPlaces(plain.link, [])).toBeNull();
        expect(fundingPlaces(plain.link, [plain.keys[0]!, deriveKey(SECRET, 1)])).toBeNull();
        // A key whose public half is not its secret half's.
        expect(fundingPlaces(plain.link, [{ sk: plain.keys[0]!.sk, pk: other.pk }])).toBeNull();
        expect(fundingPlaces(plain.link, [{ sk: other.sk, pk: plain.keys[0]!.pk }])).toBeNull();

        // One link for all, no riddle: the keys are the secret's own, in order, two to nine.
        const open = await make('open', 3);
        expect(fundingPlaces(open.link, open.keys)).not.toBeNull();
        expect(fundingPlaces(open.link, [open.keys[1]!, open.keys[0]!, open.keys[2]!])).toBeNull();
        expect(fundingPlaces(open.link, [open.keys[0]!, open.keys[1]!, other])).toBeNull();
        expect(fundingPlaces(open.link, open.keys.slice(0, 1))).toBeNull();
        expect(fundingPlaces(open.link, Array.from({ length: 10 }, (_, i) => deriveKey(SECRET, i)))).toBeNull();

        // A riddle link that names its gift: the key must be the one named.
        const riddle = await make('riddle', 1);
        expect(fundingPlaces(riddle.link, riddle.keys)).not.toBeNull();
        expect(fundingPlaces(riddle.link, [other])).toBeNull();
        // One that hides it has nothing to hold the key against: the place is the key's, by the link's kind.
        const hidden = await make('riddle-hidden', 1);
        expect(fundingPlaces(hidden.link, [other])).toEqual([plainPlace(other)]);

        // One link for all with a riddle: the gifts named are the keys' places, one for one, in order.
        const answers = await make('answers', 3);
        expect(fundingPlaces(answers.link, answers.keys)).not.toBeNull();
        expect(fundingPlaces(answers.link, [answers.keys[1]!, answers.keys[0]!, answers.keys[2]!])).toBeNull();
        expect(fundingPlaces(answers.link, answers.keys.slice(0, 2))).toBeNull();
        expect(fundingPlaces(answers.link, [...answers.keys, other])).toBeNull();
        expect(fundingPlaces(answers.link, [answers.keys[0]!, answers.keys[1]!, other])).toBeNull();
        // The same key twice is one address twice: never two gifts.
        const hiddenMany = await make('answers-hidden', 3);
        expect(fundingPlaces(hiddenMany.link, [other, other])).toBeNull();

        // Not a link.
        for (const bad of ['', 'https://egift.cash/snowbox/', 'https://egift.cash/snowbox/#', plain.link.slice(0, -'.snowbox'.length), plain.link + '.x', plain.link.replace('#', ''), '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AgEA']) {
            expect(fundingPlaces(bad, plain.keys), bad).toBeNull();
        }
        expect(fundingPlaces(undefined as unknown as string, plain.keys)).toBeNull();
        expect(fundingPlaces(plain.link, undefined as unknown as PackageKey[])).toBeNull();
        expect(fundingPlaces(plain.link, [null as unknown as PackageKey])).toBeNull();
    });
});

describe('the switch for timed gifts', () => {
    it('ships on, now that the screens of a timed gift are built; the switch still turns everything off', () => {
        expect(TIMED_GIFTS).toBe(true);
        expect(timedGifts()).toBe(true);
        setTimedGiftsForTests(false);
        expect(timedGifts()).toBe(false);
        setTimedGiftsForTests(null);
        expect(timedGifts()).toBe(true);
    });

    it('off: a timed link funds nothing, whatever kind it is; a plain link is not touched by the switch', async () => {
        for (const [kind, n] of KINDS) {
            const timed = await make(kind, n, T);
            const plain = await make(kind, n);
            setTimedGiftsForTests(false);
            expect(fundingPlaces(timed.link, timed.keys), kind).toBeNull();
            expect(sameFunding(fundingPlaces(timed.link, timed.keys), timed.meant), kind).toBe(false);
            const off = fundingPlaces(plain.link, plain.keys);
            setTimedGiftsForTests(true);
            expect(sameFunding(fundingPlaces(timed.link, timed.keys), timed.meant), kind).toBe(true);
            expect(fundingPlaces(plain.link, plain.keys)).toEqual(off);
            expect(sameFunding(off, plain.meant), kind).toBe(true);
        }
    });

    it('the seam puts the shipped value back', () => {
        setTimedGiftsForTests(true);
        expect(timedGifts()).toBe(true);
        setTimedGiftsForTests(null);
        expect(timedGifts()).toBe(TIMED_GIFTS);
    });
});
