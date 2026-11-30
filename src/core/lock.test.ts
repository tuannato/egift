import { describe, expect, it } from 'vitest';
import { hmac } from '@noble/hashes/hmac.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { encodeCashAddress } from 'ecashaddrjs';
import { Ecc } from 'ecash-lib';
import { deriveKey } from './keys';
import { decodeFragment, encodeLink } from './link';
import { LOCK_MAX_TIME, LOCK_MIN_TIME, isLockTime } from './limits';
import { LOCK_REDEEM_BYTES, LOCK_SEQUENCE, blocksNeeded, isOpen, isSoundPlace, lockedInputBytes, lockedPlace, opensAroundBlock, placeOf, placeOfHash, plainPlace, redeemScript, samePlace, spendOf } from './lock';
import { buildSweep, takeFeeEstimate } from './tx';
import { T_2027, bytesToHex, hexToBytes, plainGift, pushesOf, readRawTx, sighashAll } from './testkit';
import { SweepError } from './types';
import type { Coin } from './types';

const SECRET = Uint8Array.from({ length: 16 }, (_, i) => i);
const key = deriveKey(SECRET);
const home = plainGift(new Uint8Array(16).fill(7)).address;
const hash160 = (b: Uint8Array): Uint8Array => ripemd160(sha256(b));
const coin = (sats: bigint, n: number, outIdx = 0, extra: Partial<Coin> = {}): Coin => ({ txid: n.toString(16).padStart(2, '0').repeat(32), outIdx, sats, token: false, final: true, ...extra });

/** The smallest and the largest lock time a link may carry: whole minutes inside the limits. */
const T_FIRST = Math.ceil(LOCK_MIN_TIME / 60) * 60;
const T_LAST = Math.floor(LOCK_MAX_TIME / 60) * 60;

function sweepError(f: () => unknown): string {
    try {
        f();
    } catch (e) {
        return e instanceof SweepError ? e.code : 'other:' + (e as Error).message;
    }
    return 'no error';
}

describe('the fixed vector of a timed gift', () => {
    // Every value below is worked out here from the rule, with tools the page's own code does not use for it
    // (another HMAC, another HASH160, the address library alone), and then held against what the page makes.
    // Secret 00 01 … 0f, the first key, locked until 1 Jan 2027, 00:00 UTC. Never "fix" these: a change means a
    // timed gift already sent can no longer be found.
    const PK = '02dbee19bce4d087a38c108cb8565cfc392795cf3c8b06ecfa08e85dde2995b5a5';
    const REDEEM = '0480ec366bb1752102dbee19bce4d087a38c108cb8565cfc392795cf3c8b06ecfa08e85dde2995b5a5ac';
    const HASH = '84d3e8c4a0ed0a312012825cdf9ba279e477753e';
    const ADDRESS = 'ecash:pzzd86xy5rks5vfqz2p9ehum5fu7gam48cff9dea0s';
    const PLAIN = 'ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e';
    const LINK = '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA';

    it('key, lock script, hash, address and link, each derived independently', () => {
        expect(new Date(T_2027 * 1000).toISOString()).toBe('2027-01-01T00:00:00.000Z');
        // The key: HMAC-SHA256(secret, "gift/v1/0/0"), and its public half.
        const sk = hmac(sha256, SECRET, new TextEncoder().encode('gift/v1/0/0'));
        const pk = new Ecc().derivePubkey(sk);
        expect(bytesToHex(pk)).toBe(PK);
        // The script, spelled by hand: push 4 bytes of time (little-endian), CHECKLOCKTIMEVERIFY, DROP, push 33 bytes of key, CHECKSIG.
        const timeLE = [T_2027 & 0xff, (T_2027 >> 8) & 0xff, (T_2027 >> 16) & 0xff, (T_2027 >> 24) & 0xff].map(b => b.toString(16).padStart(2, '0')).join('');
        expect(timeLE).toBe('80ec366b');
        const redeem = '04' + timeLE + 'b1' + '75' + '21' + PK + 'ac';
        expect(redeem).toBe(REDEEM);
        expect(redeem.length / 2).toBe(42);
        // Its hash, and the address of that hash.
        const hash = hash160(hexToBytes(redeem));
        expect(bytesToHex(hash)).toBe(HASH);
        expect(encodeCashAddress('ecash', 'p2sh', hash)).toBe(ADDRESS);
        expect(encodeCashAddress('ecash', 'p2pkh', hash160(pk))).toBe(PLAIN);
        // The link: flags 64, and one record: tag 01, length 04, the time big-endian.
        const more = Buffer.from([0x01, 0x04, 0x6b, 0x36, 0xec, 0x80]).toString('base64url');
        expect(more).toBe('AQRrNuyA');
        expect(`#1.64.${Buffer.from(SECRET).toString('base64url')}.snowbox.${more}`).toBe(LINK);
    });

    it('the page makes the same, from the key and from the link', () => {
        expect(bytesToHex(key.pk)).toBe(PK);
        expect(bytesToHex(redeemScript(key.pk, T_2027))).toBe(REDEEM);
        const place = lockedPlace(key, T_2027);
        expect(bytesToHex(place.hash)).toBe(HASH);
        expect(place.address).toBe(ADDRESS);
        expect(place.script).toBe(`a914${HASH}87`);
        expect(bytesToHex(place.redeem!)).toBe(REDEEM);
        expect(place.opensAt).toBe(T_2027);
        // The link, written and read.
        expect(encodeLink({ version: 1, secret: SECRET, wrapper: 'snowbox', opensAt: T_2027 }, 'https://egift.cash')).toBe('https://egift.cash/snowbox/' + LINK);
        const link = decodeFragment(LINK)!;
        expect(link).toEqual({ version: 1, secret: SECRET, wrapper: 'snowbox', opensAt: T_2027 });
        expect(placeOf(link, deriveKey(link.secret))).toEqual(place);
        // The plain address of the same key is another place: it must never be funded for this gift.
        expect(plainPlace(key).address).toBe(PLAIN);
        expect(place.address).not.toBe(PLAIN);
        // The same link with its time cut off names that plain address, not this gift.
        const cut = decodeFragment('#1.0.AAECAwQFBgcICQoLDA0ODw.snowbox')!;
        expect(placeOf(cut, deriveKey(cut.secret)).address).toBe(PLAIN);
    });
});

describe('the lock script', () => {
    it('is 42 bytes for every time a link may carry, and each time is another script', () => {
        for (const t of [T_FIRST, T_2027, T_2027 + 60, T_LAST]) {
            const r = redeemScript(key.pk, t);
            expect(r.length).toBe(LOCK_REDEEM_BYTES);
            expect(r[0]).toBe(4);
            // The time read back, little-endian.
            expect(r[1]! + r[2]! * 0x100 + r[3]! * 0x10000 + r[4]! * 0x1000000).toBe(t);
            expect([r[5], r[6], r[7], r[41]]).toEqual([0xb1, 0x75, 33, 0xac]);
            expect(bytesToHex(r.subarray(8, 41))).toBe(bytesToHex(key.pk));
        }
        expect(bytesToHex(redeemScript(key.pk, T_2027))).not.toBe(bytesToHex(redeemScript(key.pk, T_2027 + 60)));
        expect(lockedPlace(key, T_2027).address).not.toBe(lockedPlace(key, T_2027 + 60).address);
        expect(lockedPlace(key, T_2027).address).not.toBe(lockedPlace(deriveKey(SECRET, 1), T_2027).address);
    });

    it('refuses a time that is not a whole minute within the limits, and a key that is not one', () => {
        for (const t of [0, 1, 499_999_999, 500_000_000, T_FIRST - 60, LOCK_MIN_TIME - 1, T_2027 + 1, T_2027 + 59, T_2027 + 0.5, T_LAST + 60, LOCK_MAX_TIME + 1, 2 ** 32, -T_2027, Number.NaN, Infinity]) {
            expect(isLockTime(t), String(t)).toBe(false);
            expect(() => redeemScript(key.pk, t), String(t)).toThrow();
            expect(() => lockedPlace(key, t), String(t)).toThrow();
        }
        expect(isLockTime('1798761600')).toBe(false);
        expect(isLockTime(T_FIRST) && isLockTime(T_LAST) && isLockTime(T_2027)).toBe(true);
        expect(() => redeemScript(key.pk.subarray(1), T_2027)).toThrow();
        expect(() => redeemScript(new Uint8Array(33).fill(4), T_2027)).toThrow();
        expect(() => redeemScript(new Uint8Array(65).fill(4), T_2027)).toThrow();
    });
});

describe('places', () => {
    it('placeOf: the timed place when the link has a time, else the plain one, which is the address a gift always had', () => {
        expect(placeOf({ opensAt: undefined }, key)).toEqual(plainPlace(key));
        expect(placeOf({ opensAt: T_2027 }, key)).toEqual(lockedPlace(key, T_2027));
        const plain = plainPlace(key);
        expect(plain.address).toBe('ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e');
        expect(plain.script).toBe(`76a914${bytesToHex(plain.hash)}88ac`);
        expect(bytesToHex(plain.hash)).toBe(bytesToHex(hash160(key.pk)));
        expect(plain.redeem).toBeUndefined();
        expect(plain.opensAt).toBeUndefined();
    });

    it('placeOfHash: a hash a link names is a `q` address in a plain link and a `p` address in a timed one', () => {
        const hash = lockedPlace(key, T_2027).hash;
        const q = placeOfHash({ opensAt: undefined }, hash);
        const p = placeOfHash({ opensAt: T_2027 }, hash);
        expect(q.address.startsWith('ecash:q')).toBe(true);
        expect(q.script).toBe(`76a914${bytesToHex(hash)}88ac`);
        expect(p.address).toBe(lockedPlace(key, T_2027).address);
        expect(p.script).toBe(`a914${bytesToHex(hash)}87`);
        expect(p.opensAt).toBe(T_2027);
        // The script behind the hash is not known from a hash: such a place can be looked at, not spent or funded.
        expect(p.redeem).toBeUndefined();
        expect(isSoundPlace(p)).toBe(false);
        expect(() => spendOf(key, p)).toThrow();
        expect(placeOfHash({ opensAt: undefined }, plainPlace(key).hash)).toEqual(plainPlace(key));
        expect(() => placeOfHash({ opensAt: undefined }, new Uint8Array(19))).toThrow();
        expect(() => placeOfHash({ opensAt: T_2027 + 1 }, hash)).toThrow();
    });

    it('samePlace and isSoundPlace: every part must agree', () => {
        const timed = lockedPlace(key, T_2027);
        const plain = plainPlace(key);
        expect(samePlace(timed, lockedPlace(key, T_2027))).toBe(true);
        expect(samePlace(plain, plainPlace(key))).toBe(true);
        expect(samePlace(timed, plain)).toBe(false);
        expect(samePlace(timed, lockedPlace(key, T_2027 + 60))).toBe(false);
        expect(samePlace(timed, { ...timed, opensAt: T_2027 + 60 })).toBe(false);
        expect(samePlace(timed, { ...timed, address: plain.address })).toBe(false);
        expect(samePlace(timed, { ...timed, redeem: undefined })).toBe(false);
        expect(samePlace(plain, { ...plain, redeem: timed.redeem })).toBe(false);
        expect(isSoundPlace(timed)).toBe(true);
        expect(isSoundPlace(plain)).toBe(true);
        const other = lockedPlace(key, T_2027 + 60);
        for (const bad of [
            { ...timed, opensAt: T_2027 + 60 }, // the time is not the script's
            { ...timed, redeem: other.redeem }, // the script is not the hash's
            { ...timed, address: other.address },
            { ...timed, address: plain.address },
            { ...timed, script: plain.script },
            { ...timed, hash: plain.hash },
            { ...timed, redeem: undefined },
            { ...timed, opensAt: undefined },
            { ...plain, opensAt: T_2027 },
            { ...plain, redeem: timed.redeem },
            { ...plain, address: timed.address },
            { ...plain, script: timed.script },
            { ...plain, hash: new Uint8Array(19) },
        ]) {
            expect(isSoundPlace(bad as never), JSON.stringify(Object.keys(bad))).toBe(false);
        }
    });
});

describe('a sweep from a timed place', () => {
    const place = lockedPlace(key, T_2027);
    const ecc = new Ecc();

    it('one coin: 194 bytes, the lock time, the sequence, the scripts, and a signature that holds against a digest worked out by hand', () => {
        const sats = 100_000n;
        const s = buildSweep({ key, place, coins: [coin(sats, 0x11, 1)], to: home, marker: null });
        // Size: 10 (version, counts, lock time) + 150 (the input) + 34 (a P2PKH output) = 194 bytes, 9 more than a plain gift.
        expect(lockedInputBytes(place.redeem!.length)).toBe(150);
        expect(s.raw.length).toBe(4 + 1 + lockedInputBytes(place.redeem!.length) + 1 + 34 + 4);
        expect(s.raw.length).toBe(194);
        expect(s.feeSats).toBe(194n);
        expect(takeFeeEstimate(false, true)).toBe(194n);
        expect(takeFeeEstimate()).toBe(185n);
        expect(s.sentSats).toBe(sats - 194n);

        const tx = readRawTx(s.raw);
        expect(tx.version).toBe(2);
        expect(tx.locktime).toBe(T_2027);
        expect(tx.inputs).toHaveLength(1);
        const inp = tx.inputs[0]!;
        expect(inp.sequence).toBe(LOCK_SEQUENCE);
        expect(inp.sequence).toBe(0xfffffffe);
        expect(inp.bytes).toBe(150);
        expect(inp.outIdx).toBe(1);
        // The unlocking script: push 65 (signature and hash type), push 42 (the lock script). Plain pushes only.
        expect(inp.script.length).toBe(109);
        expect(bytesToHex(inp.script.subarray(0, 1))).toBe('41');
        expect(bytesToHex(inp.script.subarray(66))).toBe('2a' + '0480ec366bb1752102dbee19bce4d087a38c108cb8565cfc392795cf3c8b06ecfa08e85dde2995b5a5ac');
        const [sig, redeem] = pushesOf(inp.script);
        expect(sig!.length).toBe(65);
        expect(sig![64]).toBe(0x41); // ALL | FORKID
        expect(bytesToHex(redeem!)).toBe(bytesToHex(place.redeem!));
        expect(bytesToHex(hash160(redeem!))).toBe(bytesToHex(place.hash));
        // One output: everything but the fee, to the destination.
        expect(tx.outputs).toHaveLength(1);
        expect(bytesToHex(tx.outputs[0]!.script)).toBe(plainGift(new Uint8Array(16).fill(7)).place.script);

        // The signature, against a digest made here from the bytes read back: the lock script is the script code.
        const digest = sighashAll(tx, 0, redeem!, sats, sha256);
        expect(() => ecc.schnorrVerify(sig!.subarray(0, 64), digest, key.pk)).not.toThrow();
        // And it is a signature over exactly that: not over a transaction with no lock time, nor one with a final
        // input, nor over the address's own script.
        expect(() => ecc.schnorrVerify(sig!.subarray(0, 64), sighashAll(tx, 0, redeem!, sats, sha256, { locktime: 0 }), key.pk)).toThrow();
        expect(() => ecc.schnorrVerify(sig!.subarray(0, 64), sighashAll(tx, 0, redeem!, sats, sha256, { sequence: 0xffffffff }), key.pk)).toThrow();
        expect(() => ecc.schnorrVerify(sig!.subarray(0, 64), sighashAll(tx, 0, hexToBytes(place.script), sats, sha256), key.pk)).toThrow();
        expect(() => ecc.schnorrVerify(sig!.subarray(0, 64), sighashAll(tx, 0, redeem!, sats + 1n, sha256), key.pk)).toThrow();
        // The same bytes every time: a take that was refused for being early can be sent again as it is.
        expect(bytesToHex(buildSweep({ key, place, coins: [coin(sats, 0x11, 1)], to: home, marker: null }).raw)).toBe(bytesToHex(s.raw));
    });

    it('several coins: each input 150 bytes with the lock, each signature its own, token coins left alone', () => {
        const coins = [coin(546n, 1, 0), coin(50_000n, 2, 1), coin(7_000n, 3, 2), coin(546n, 4, 0, { token: true })];
        const s = buildSweep({ key, place, coins, to: home, marker: 'home' });
        const tx = readRawTx(s.raw);
        expect(tx.inputs).toHaveLength(3);
        expect(s.raw.length).toBe(4 + 1 + 3 * 150 + 1 + (8 + 1 + 9) + 34 + 4);
        expect(s.feeSats).toBe(BigInt(s.raw.length));
        expect(tx.locktime).toBe(T_2027);
        const amounts = [546n, 50_000n, 7_000n];
        tx.inputs.forEach((inp, i) => {
            expect(inp.sequence).toBe(LOCK_SEQUENCE);
            expect(inp.bytes).toBe(150);
            const [sig, redeem] = pushesOf(inp.script);
            expect(bytesToHex(redeem!)).toBe(bytesToHex(place.redeem!));
            expect(() => ecc.schnorrVerify(sig!.subarray(0, 64), sighashAll(tx, i, redeem!, amounts[i]!, sha256), key.pk)).not.toThrow();
            // Not good for another input's amount.
            expect(() => ecc.schnorrVerify(sig!.subarray(0, 64), sighashAll(tx, i, redeem!, amounts[(i + 1) % 3]!, sha256), key.pk)).toThrow();
        });
        expect(s.spent.map(o => o.txid)).not.toContain(coins[3]!.txid);
    });

    it('the destination is never the gift itself: not its locked address, and not the plain address of the same key', () => {
        const coins = [coin(100_000n, 0x11)];
        expect(sweepError(() => buildSweep({ key, place, coins, to: place.address, marker: null }))).toBe('bad-address');
        expect(sweepError(() => buildSweep({ key, place, coins, to: plainPlace(key).address, marker: null }))).toBe('bad-address');
        // A plain gift's own address is refused as ever; the locked address of its key is simply another address.
        expect(sweepError(() => buildSweep({ key, place: plainPlace(key), coins, to: plainPlace(key).address, marker: null }))).toBe('bad-address');
        expect(sweepError(() => buildSweep({ key, place: plainPlace(key), coins, to: place.address, marker: null }))).toBe('no error');
        // Another time's address of the same key is not this gift.
        expect(sweepError(() => buildSweep({ key, place, coins, to: lockedPlace(key, T_2027 + 60).address, marker: null }))).toBe('no error');
    });

    it('nothing is signed for a place that is not this key\'s, in any part', () => {
        const coins = [coin(100_000n, 0x11)];
        const otherKey = deriveKey(SECRET, 1);
        const later = lockedPlace(key, T_2027 + 60);
        for (const bad of [
            lockedPlace(otherKey, T_2027), // another key's lock
            { ...place, opensAt: T_2027 + 60 }, // a time that is not the script's
            { ...place, redeem: later.redeem }, // a script that is not the address's
            { ...later, hash: place.hash },
            { ...place, address: later.address },
            { ...place, script: plainPlace(key).script },
            { ...place, redeem: undefined },
            { ...place, opensAt: undefined },
            { ...plainPlace(key), opensAt: T_2027 },
            placeOfHash({ opensAt: T_2027 }, place.hash),
            plainPlace(otherKey),
        ]) {
            expect(sweepError(() => buildSweep({ key, place: bad as never, coins, to: home, marker: null })), JSON.stringify(Object.keys(bad))).toMatch(/^other:/);
        }
        expect(sweepError(() => buildSweep({ key, place, coins, to: home, marker: null }))).toBe('no error');
        // The ordinary refusals are the ordinary ones.
        expect(sweepError(() => buildSweep({ key, place, coins: [], to: home, marker: null }))).toBe('nothing');
        expect(sweepError(() => buildSweep({ key, place, coins: [coin(194n + 545n, 1)], to: home, marker: null }))).toBe('dust');
        expect(sweepError(() => buildSweep({ key, place, coins: [coin(194n + 546n, 1)], to: home, marker: null }))).toBe('no error');
    });

    it('six hundred timed inputs still fit under the size a node relays', () => {
        const coins = Array.from({ length: 600 }, (_, i) => coin(1_000n, 1, i));
        const s = buildSweep({ key, place, coins, to: home, marker: null });
        expect(s.raw.length).toBe(4 + 3 + 600 * 150 + 1 + 34 + 4);
        expect(s.raw.length).toBeLessThan(100_000);
    });
});

describe('the chain\'s clock', () => {
    const T = T_2027;
    /** Eleven stamps, oldest first, given as seconds after (or, negative, before) the lock time. */
    const at = (...offsets: number[]): number[] => offsets.map(o => T + o);

    it('isOpen: only when the median of the newest eleven stamps is greater than the time', () => {
        // Five after: the median (the sixth) is still before.
        expect(isOpen(at(-600, -500, -400, -300, -200, -100, 10, 20, 30, 40, 50), T)).toBe(false);
        // Six after: open.
        expect(isOpen(at(-500, -400, -300, -200, -100, 10, 20, 30, 40, 50, 60), T)).toBe(true);
        // Strictly greater: a median equal to the time is not past it.
        expect(isOpen(at(-500, -400, -300, -200, -100, 0, 20, 30, 40, 50, 60), T)).toBe(false);
        expect(isOpen(at(-500, -400, -300, -200, -100, 1, 20, 30, 40, 50, 60), T)).toBe(true);
        // The order of the stamps does not matter to a median, and a real chain's stamps do not always rise.
        expect(isOpen(at(60, -500, 50, -400, 40, -300, 30, -200, 20, -100, 10), T)).toBe(true);
        expect(isOpen(at(50, -600, 40, -500, 30, -400, 20, -300, 10, -200, -100), T)).toBe(false);
        // Not known is never open.
        expect(isOpen([], T)).toBe(false);
        expect(isOpen(at(1, 2, 3, 4, 5, 6, 7, 8, 9, 10), T)).toBe(false);
        expect(isOpen(at(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12), T)).toBe(false);
        expect(isOpen([...at(1, 2, 3, 4, 5, 6, 7, 8, 9, 10), Number.NaN], T)).toBe(false);
        expect(isOpen([...at(1, 2, 3, 4, 5, 6, 7, 8, 9, 10), 0], T)).toBe(false);
    });

    it('blocksNeeded: the least number of new blocks, counting only today\'s stamps that will still be in the window', () => {
        // All before: six new blocks.
        expect(blocksNeeded(at(-1100, -1000, -900, -800, -700, -600, -500, -400, -300, -200, -100), T)).toBe(6);
        // The newest three after: three more.
        expect(blocksNeeded(at(-800, -700, -600, -500, -400, -300, -200, -100, 10, 20, 30), T)).toBe(3);
        // Open already: none.
        expect(blocksNeeded(at(-500, -400, -300, -200, -100, 10, 20, 30, 40, 50, 60), T)).toBe(0);
        expect(blocksNeeded(at(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11), T)).toBe(0);
        // One early block stamped ahead, the oldest of the eleven: "six minus one" would say five, but that block
        // has left the window by the time five more have come. Six are needed.
        expect(blocksNeeded(at(30, -500, -450, -400, -350, -300, -250, -200, -150, -100, -10), T)).toBe(6);
        // Three such: six, not three.
        expect(blocksNeeded(at(30, 40, 50, -400, -350, -300, -250, -200, -150, -100, -10), T)).toBe(6);
        // A stamp ahead in the middle still counts while it stays in the window: it is among the newest 11 - 5.
        expect(blocksNeeded(at(-500, -450, -400, -350, -300, -250, 30, -200, -150, -100, -10), T)).toBe(5);
        // A stamp equal to the time is not after it.
        expect(blocksNeeded(at(-500, -450, -400, -350, -300, 0, 0, 0, 0, 0, 0), T)).toBe(6);
        // It agrees with isOpen: zero exactly when open, whatever the order.
        const r = (() => {
            let s = 20261130;
            return () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
        })();
        for (let n = 0; n < 2000; n++) {
            const times = Array.from({ length: 11 }, () => T + Math.floor((r() - 0.5) * 4000));
            const k = blocksNeeded(times, T)!;
            expect(k === 0).toBe(isOpen(times, T));
            expect(k).toBeGreaterThanOrEqual(0);
            expect(k).toBeLessThanOrEqual(6);
            // After k new blocks stamped later than the time, it is open; after k - 1, it is not.
            const after = (j: number): number[] => [...times, ...Array.from({ length: j }, () => T + 1)].slice(-11);
            expect(isOpen(after(k), T)).toBe(true);
            if (k > 0) expect(isOpen(after(k - 1), T)).toBe(false);
        }
        expect(blocksNeeded([], T)).toBeNull();
        expect(blocksNeeded(at(1, 2, 3), T)).toBeNull();
    });

    it('opensAroundBlock: the blocks until the time at one every ten minutes, and the six the median needs', () => {
        // The time has come by the tip's stamp: six more.
        expect(opensAroundBlock(900_000, T, T)).toBe(900_006);
        expect(opensAroundBlock(900_000, T + 5000, T)).toBe(900_006);
        // One second to go is one block to go, rounded up, then six.
        expect(opensAroundBlock(900_000, T - 1, T)).toBe(900_007);
        expect(opensAroundBlock(900_000, T - 600, T)).toBe(900_007);
        expect(opensAroundBlock(900_000, T - 601, T)).toBe(900_008);
        // A day ahead: 144 blocks and six.
        expect(opensAroundBlock(900_000, T - 86_400, T)).toBe(900_150);
        // Ninety-two days ahead.
        expect(opensAroundBlock(900_000, T - 92 * 86_400, T)).toBe(900_000 + 92 * 144 + 6);
    });
});
