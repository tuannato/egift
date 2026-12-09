/*
 * The seal of a guarded link. The golden vectors below were computed once (6 Dec 2026) and are pinned: a change of
 * any label, of the slow hash, of the seal's bound data or of its layout changes what every guarded link already
 * posted means, and must break here first. Never edit a vector to make this pass. Each is also made a second time
 * with Node's own crypto, straight from the written rule, so that the pinned bytes are known to be the rule's.
 */
import { createDecipheriv, createHash, createHmac, pbkdf2Sync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deriveKey } from '../keys';
import { plainPlace } from '../lock';
import { normaliseAnswer } from '../riddle';
import { guardKeys, guardedAgrees, makeGuarded, openGift, openGiftWith, rootOf, sealGifts } from './gifts';
import { ruleJson } from './rule';
import { PASSWORD_MIN, SEALED_BYTES, canSeal, giftFromWire, giverProofOf, kProofOf, lidOf, newToWire, openSk, proofHash, pwProofOf, rootFrom, sealKeyOf, sealSk, seatOf, type SealedGift } from './seal';

const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) ?? [], b => parseInt(b, 16));
const mac = (key: Uint8Array, msg: string | Uint8Array): Uint8Array => new Uint8Array(createHmac('sha256', key).update(msg).digest());
const sha = (b: Uint8Array): Uint8Array => new Uint8Array(createHash('sha256').update(b).digest());

/** The posted secret, the root secret and a browser's seat root of the vectors. */
const K = Uint8Array.from({ length: 16 }, (_, i) => i);
const M = new Uint8Array(16).fill(0x2a);
const SEAT_ROOT = new Uint8Array(16).fill(7);
const PASSWORD = 'Caf\u00e9 Noir';

const GOLDEN = {
    lid: '7c80e801d0df186f3b11b487a361a5b3',
    kProof: 'd5393aea7357f49006c51c434e2c380f4b35c762b344c09be98c0a4187ccbefe',
    kHash: '39823ba6abbf39d217ff153e945b3db9e9f5575c98b8bd0542e290f0f47c6ad9',
    plain: {
        root: '7eff44feba2bcfa698f7ddb6a038c93d08b4bcc4555502f9e1b86a594bfd592e',
        pwProof: 'a87062663218d3063a132453efcd7303c5f23df5a5d4f3cdb718617b67d0b95b',
        pwHash: '0b214fe05917f9b5dc99c99cc78e8e7bf937efb9da8ae18d96837b2ecb59e373',
        sealKey: '377a3430cf396fd7e8f0957e399c3890d725c9be1254545955de0ca08e70b267',
    },
    password: {
        root: '68e549e2da6162cdad6185f1aa5d2289883b39ae396e2aade9e8ac6ce74ab156',
        pwProof: '6ca05e1e38bccc1488b37dfdd03cd4ee7df95acfa9671fc617403d799346a240',
        pwHash: '1ae8aa9e542d17eeaced9cd4d65902096a0d36c0f08ad81e230ede550c17e666',
        sealKey: '385e0b6e4e952d07a24ce4d92b01aa0c3098d1e386d4ae963a4f9b27657e4ca9',
    },
    giverProof: 'c87976e5d5e2fe992b1af7102710b54c7b9ffaa62596ea162ab0f4b7a3d87168',
    giverHash: '4fd26eed3201291d1544ded6d80cd4f94514f0591fcb96730d61bf894dfe86b4',
    seat: 'f08e59db104fba71b60e6b719518ad95',
    // Gift 1 of M: its plain place's hash, and its key sealed under K and the password with a nonce of twelve 0x5a.
    pkh1: '6cf0081a8a4cbef0180cdd4c6d775e77f4268daf',
    sealed1: '5a5a5a5a5a5a5a5a5a5a5a5a0aac5fb55c5de36c31b1ba8ef2150d8ed0f71f6f7c84de84c6f52e4d7cb22410be84970156098f243160c2d7dec1f921',
} as const;

const keys = [0, 1, 2].map(i => deriveKey(M, i));

describe('golden vectors: every value made from the posted secret', () => {
    it('the link id, the proof of K and its hash', () => {
        expect(hex(lidOf(K))).toBe(GOLDEN.lid);
        expect(hex(kProofOf(K))).toBe(GOLDEN.kProof);
        expect(hex(proofHash(kProofOf(K)))).toBe(GOLDEN.kHash);
        // By the written rule, with another implementation.
        expect(hex(mac(K, 'guard/v1/id').slice(0, 16))).toBe(GOLDEN.lid);
        expect(hex(mac(K, 'guard/v1/k'))).toBe(GOLDEN.kProof);
        expect(hex(sha(unhex(GOLDEN.kProof)))).toBe(GOLDEN.kHash);
    });

    it('without a password: root, the password proof, its hash, the seal key', async () => {
        const root = await rootOf(K);
        expect(hex(root)).toBe(GOLDEN.plain.root);
        expect(hex(pwProofOf(root))).toBe(GOLDEN.plain.pwProof);
        expect(hex(proofHash(pwProofOf(root)))).toBe(GOLDEN.plain.pwHash);
        expect(hex(sealKeyOf(root))).toBe(GOLDEN.plain.sealKey);
        expect(hex(mac(K, 'guard/v1/root'))).toBe(GOLDEN.plain.root);
        expect(hex(mac(root, 'guard/v1/pw'))).toBe(GOLDEN.plain.pwProof);
        expect(hex(sha(unhex(GOLDEN.plain.pwProof)))).toBe(GOLDEN.plain.pwHash);
        expect(hex(mac(root, 'guard/v1/seal'))).toBe(GOLDEN.plain.sealKey);
    });

    it('with a password: the riddle\'s slow hash and spelling, 32 bytes, then the same labels', async () => {
        const root = await rootOf(K, PASSWORD);
        expect(hex(root)).toBe(GOLDEN.password.root);
        expect(hex(pwProofOf(root))).toBe(GOLDEN.password.pwProof);
        expect(hex(proofHash(pwProofOf(root)))).toBe(GOLDEN.password.pwHash);
        expect(hex(sealKeyOf(root))).toBe(GOLDEN.password.sealKey);
        expect(normaliseAnswer(PASSWORD)).toBe('cafe noir');
        const slow = new Uint8Array(pbkdf2Sync('cafe noir', K, 600_000, 32, 'sha256'));
        expect(hex(mac(slow, 'guard/v1/root'))).toBe(GOLDEN.password.root);
        expect(hex(mac(root, 'guard/v1/pw'))).toBe(GOLDEN.password.pwProof);
        expect(hex(mac(root, 'guard/v1/seal'))).toBe(GOLDEN.password.sealKey);
        // Every spelling `normaliseAnswer` brings together is one password.
        expect(hex(await rootOf(K, '  CAFE   noir '))).toBe(GOLDEN.password.root);
        // And `guardKeys` is these values gathered.
        const g = await guardKeys(K, PASSWORD);
        expect([hex(g.lid), hex(g.kProof), hex(g.pwProof), hex(g.sealKey)]).toEqual([GOLDEN.lid, GOLDEN.kProof, GOLDEN.password.pwProof, GOLDEN.password.sealKey]);
    });

    it('the giver\'s proof and the seat', () => {
        expect(hex(giverProofOf(M))).toBe(GOLDEN.giverProof);
        expect(hex(proofHash(giverProofOf(M)))).toBe(GOLDEN.giverHash);
        expect(hex(seatOf(SEAT_ROOT, lidOf(K)))).toBe(GOLDEN.seat);
        expect(hex(mac(M, 'guard/v1/giver'))).toBe(GOLDEN.giverProof);
        expect(hex(mac(SEAT_ROOT, new Uint8Array([...new TextEncoder().encode('guard/v1/seat'), ...lidOf(K)])).slice(0, 16))).toBe(GOLDEN.seat);
        // Another link, another seat: the guard cannot tie the two to one browser.
        expect(hex(seatOf(SEAT_ROOT, lidOf(M)))).not.toBe(GOLDEN.seat);
    });

    it('a sealed key: the pinned bytes open to gift 1, here and by the written rule in another implementation', async () => {
        const sealed = unhex(GOLDEN.sealed1);
        const pkh = plainPlace(keys[1]!).hash;
        expect(hex(pkh)).toBe(GOLDEN.pkh1);
        expect(sealed.length).toBe(SEALED_BYTES);
        expect(SEALED_BYTES).toBe(60);
        const key = await openGift(K, PASSWORD, { i: 1, sealed, pkh });
        expect(key).not.toBeNull();
        expect(hex(key!.sk)).toBe(hex(keys[1]!.sk));
        expect(hex(key!.pk)).toBe(hex(keys[1]!.pk));
        // nonce (12) | ciphertext (32) | tag (16); bound data "guard/v1" | lid | index in two bytes, big-endian | pkh.
        const d = createDecipheriv('aes-256-gcm', unhex(GOLDEN.password.sealKey), sealed.slice(0, 12));
        d.setAAD(new Uint8Array([...new TextEncoder().encode('guard/v1'), ...unhex(GOLDEN.lid), 0, 1, ...pkh]));
        d.setAuthTag(sealed.slice(44));
        const sk = new Uint8Array([...d.update(sealed.slice(12, 44)), ...d.final()]);
        expect(hex(sk)).toBe(hex(keys[1]!.sk));
    });

    it('the index is two bytes, big-endian', async () => {
        const g = await guardKeys(K);
        const pkh = plainPlace(keys[0]!).hash;
        const sealed = await sealSk(g.sealKey, g.lid, 258, pkh, keys[0]!.sk);
        const d = createDecipheriv('aes-256-gcm', g.sealKey, sealed.slice(0, 12));
        d.setAAD(new Uint8Array([...new TextEncoder().encode('guard/v1'), ...g.lid, 1, 2, ...pkh]));
        d.setAuthTag(sealed.slice(44));
        expect(hex(new Uint8Array([...d.update(sealed.slice(12, 44)), ...d.final()]))).toBe(hex(keys[0]!.sk));
    });
});

describe('seal, then open', () => {
    it('what the giver sends holds the link id, three proof hashes and every gift sealed to its own place', async () => {
        for (const pw of [undefined, PASSWORD]) {
            const n = await sealGifts(K, pw, M, keys);
            const want = pw === undefined ? GOLDEN.plain : GOLDEN.password;
            expect(hex(n.lid)).toBe(GOLDEN.lid);
            expect(hex(n.kHash)).toBe(GOLDEN.kHash);
            expect(hex(n.pwHash)).toBe(want.pwHash);
            expect(hex(n.giverHash)).toBe(GOLDEN.giverHash);
            expect(n.gifts.length).toBe(3);
            for (const [i, g] of n.gifts.entries()) {
                expect(g.i).toBe(i);
                expect(g.sealed.length).toBe(60);
                expect(hex(g.pkh)).toBe(hex(plainPlace(keys[i]!).hash));
                const key = await openGift(K, pw, g);
                expect(key, `${i}`).not.toBeNull();
                expect(hex(key!.sk)).toBe(hex(keys[i]!.sk));
                expect(hex(key!.pk)).toBe(hex(keys[i]!.pk));
            }
            // No secret, proof or key is in what is sent.
            const sent = JSON.stringify(newToWire(n));
            const all = hex(Uint8Array.from(Buffer.from(sent)));
            for (const secret of [K, M, kProofOf(K), giverProofOf(M), unhex(want.root), unhex(want.pwProof), unhex(want.sealKey), ...keys.map(k => k.sk)]) {
                expect(all.includes(hex(Uint8Array.from(Buffer.from(Buffer.from(secret).toString('base64url')))))).toBe(false);
            }
        }
    });

    it('two seals of the same key differ, and both open', async () => {
        const a = await sealGifts(K, undefined, M, keys);
        const b = await sealGifts(K, undefined, M, keys);
        for (let i = 0; i < 3; i++) {
            expect(hex(a.gifts[i]!.sealed)).not.toBe(hex(b.gifts[i]!.sealed));
            // The nonce is the part that is fresh.
            expect(hex(a.gifts[i]!.sealed.slice(0, 12))).not.toBe(hex(b.gifts[i]!.sealed.slice(0, 12)));
            expect(hex((await openGift(K, undefined, b.gifts[i]!))!.sk)).toBe(hex(keys[i]!.sk));
        }
        // Within one press too, no two gifts share a nonce.
        expect(new Set(a.gifts.map(g => hex(g.sealed.slice(0, 12)))).size).toBe(3);
    });

    it('the JSON form goes there and back, and only in its one spelling', async () => {
        const n = await sealGifts(K, undefined, M, keys);
        const w = JSON.parse(JSON.stringify(newToWire(n))) as ReturnType<typeof newToWire>;
        expect(Object.keys(w)).toEqual(['lid', 'kHash', 'pwHash', 'giverHash', 'gifts']);
        expect(JSON.stringify(newToWire(n))).toBe(JSON.stringify(w));
        for (const [i, g] of w.gifts.entries()) {
            expect(g.sealed).toMatch(/^[A-Za-z0-9_-]{80}$/);
            const back = giftFromWire({ i, ...g });
            expect(back).toEqual(n.gifts[i]);
            expect(hex((await openGift(K, undefined, back!))!.sk)).toBe(hex(keys[i]!.sk));
        }
        const g0 = w.gifts[0]!;
        for (const bad of [null, 'x', {}, { ...g0 }, { i: -1, ...g0 }, { i: 1.5, ...g0 }, { i: 65536, ...g0 }, { i: '0', ...g0 }, { i: 0, sealed: g0.sealed + 'A', pkh: g0.pkh }, { i: 0, sealed: g0.sealed.slice(4), pkh: g0.pkh }, { i: 0, sealed: g0.sealed, pkh: g0.pkh + '=' }, { i: 0, sealed: g0.sealed.replace(/.$/, '+'), pkh: g0.pkh }, { i: 0, sealed: g0.pkh, pkh: g0.sealed }]) {
            expect(giftFromWire(bad), JSON.stringify(bad)).toBeNull();
        }
    });
});

describe('what does not open', () => {
    const flip = (b: Uint8Array, at: number): Uint8Array => {
        const c = b.slice();
        c[at]! ^= 1;
        return c;
    };

    it('a wrong K, a wrong index, a wrong place, a changed byte, another gift\'s seal, a wrong length', async () => {
        const n = await sealGifts(K, undefined, M, keys);
        const g = n.gifts[1]!;
        expect(await openGift(K, undefined, g)).not.toBeNull();
        expect(await openGift(flip(K, 0), undefined, g)).toBeNull();
        expect(await openGift(M, undefined, g)).toBeNull();
        expect(await openGift(K, undefined, { ...g, i: 0 })).toBeNull();
        expect(await openGift(K, undefined, { ...g, i: 2 })).toBeNull();
        expect(await openGift(K, undefined, { ...g, i: 257 })).toBeNull();
        expect(await openGift(K, undefined, { ...g, pkh: n.gifts[0]!.pkh })).toBeNull();
        expect(await openGift(K, undefined, { ...g, pkh: flip(g.pkh, 19) })).toBeNull();
        // Every byte of the sealed key matters: the nonce, the enciphered key, the tag.
        for (let at = 0; at < 60; at++) expect(await openGift(K, undefined, { ...g, sealed: flip(g.sealed, at) }), `${at}`).toBeNull();
        expect(await openGift(K, undefined, { ...g, sealed: n.gifts[0]!.sealed })).toBeNull();
        expect(await openGift(K, undefined, { ...g, sealed: g.sealed.slice(0, 59) })).toBeNull();
        expect(await openGift(K, undefined, { ...g, sealed: new Uint8Array([...g.sealed, 0]) })).toBeNull();
        // Never a throw, whatever is handed in.
        for (const bad of [null, undefined, {}, { i: 1 }, { ...g, i: -1 }, { ...g, i: 1.5 }, { ...g, i: 65536 }, { ...g, pkh: new Uint8Array(21) }, { ...g, sealed: 'x' }]) {
            expect(await openGift(K, undefined, bad as unknown as SealedGift)).toBeNull();
        }
        expect(await openGift(new Uint8Array(15), undefined, g)).toBeNull();
    });

    it('a wrong password, a missing one, one where none was set', async () => {
        const n = await sealGifts(K, PASSWORD, M, keys);
        const g = n.gifts[0]!;
        expect(await openGift(K, PASSWORD, g)).not.toBeNull();
        expect(await openGift(K, 'cafe noir', g)).not.toBeNull();
        expect(await openGift(K, 'cafe noir 2', g)).toBeNull();
        expect(await openGift(K, undefined, g)).toBeNull();
        expect(await openGift(K, 'caf', g)).toBeNull();
        expect(await openGift(K, '', g)).toBeNull();
        const plain = await sealGifts(K, undefined, M, keys);
        expect(await openGift(K, PASSWORD, plain.gifts[0]!)).toBeNull();
    });

    it('a seal that opens to a key of another place is refused: the key itself is held against the place', async () => {
        const g = await guardKeys(K);
        // Sealed honestly as gift 0 at gift 1's place: the cipher opens it, and the key is not that place's key.
        const pkh1 = plainPlace(keys[1]!).hash;
        const sealed = await sealSk(g.sealKey, g.lid, 0, pkh1, keys[0]!.sk);
        expect(hex((await openSk(g.sealKey, g.lid, 0, pkh1, sealed))!)).toBe(hex(keys[0]!.sk));
        expect(await openGiftWith(g, { i: 0, sealed, pkh: pkh1 })).toBeNull();
        // And 32 bytes that are no private key at all.
        const zero = await sealSk(g.sealKey, g.lid, 0, pkh1, new Uint8Array(32));
        expect(await openGiftWith(g, { i: 0, sealed: zero, pkh: pkh1 })).toBeNull();
    });
});

describe('what is refused before anything is sealed', () => {
    it('a password under six characters after normaliseAnswer', async () => {
        expect(PASSWORD_MIN).toBe(6);
        for (const short of ['', '   ', 'abc', 'abcde', ' a b c ', '\u00e9t\u00e9s', 'a\u200bb\u200bc\u200bd\u200be', '\u0301\u0301\u0301\u0301\u0301\u0301']) {
            await expect(rootOf(K, short), JSON.stringify(short)).rejects.toThrow('at least 6');
            await expect(sealGifts(K, short, M, keys)).rejects.toThrow('at least 6');
        }
        // Six is enough, counted in characters: a letter outside the basic plane is one.
        await expect(rootOf(K, 'abcdef')).resolves.toBeInstanceOf(Uint8Array);
        await expect(rootOf(K, 'a b c d')).resolves.toBeInstanceOf(Uint8Array);
        await expect(rootOf(K, '\u{20000}\u{20001}\u{20002}\u{20003}\u{20004}')).rejects.toThrow('at least 6');
        await expect(rootOf(K, '\u{20000}\u{20001}\u{20002}\u{20003}\u{20004}\u{20005}')).resolves.toBeInstanceOf(Uint8Array);
    });

    it('secrets of the wrong size, the root secret posted, keys that are not keys, and no message holds a secret', async () => {
        expect(() => lidOf(new Uint8Array(15))).toThrow('16 bytes');
        expect(() => kProofOf(new Uint8Array(32))).toThrow('16 bytes');
        expect(() => giverProofOf('x' as unknown as Uint8Array)).toThrow('16 bytes');
        expect(() => seatOf(new Uint8Array(15), lidOf(K))).toThrow();
        expect(() => seatOf(SEAT_ROOT, new Uint8Array(20))).toThrow();
        expect(() => pwProofOf(K)).toThrow('32 bytes');
        expect(() => sealKeyOf(K)).toThrow('32 bytes');
        await expect(sealGifts(K, undefined, K, keys)).rejects.toThrow('must not be the root');
        // Two gifts at least, a thousand at most: what the guard takes.
        await expect(sealGifts(K, undefined, M, [])).rejects.toThrow('2 to 1000 gifts');
        await expect(sealGifts(K, undefined, M, keys.slice(0, 1))).rejects.toThrow('2 to 1000 gifts');
        await expect(sealGifts(K, undefined, M, keys.slice(0, 2))).resolves.toBeTruthy();
        const many = Array.from({ length: 1001 }, (_, i) => deriveKey(M, i));
        await expect(sealGifts(K, undefined, M, many)).rejects.toThrow('2 to 1000 gifts');
        expect((await sealGifts(K, undefined, M, many.slice(0, 100))).gifts.length).toBe(100);
        // Every key is the root secret's own, in its order: another root, a key out of place, halves that disagree.
        const not = 'not the root secret';
        await expect(sealGifts(K, undefined, SEAT_ROOT, keys)).rejects.toThrow(not);
        await expect(sealGifts(K, undefined, M, [keys[1]!, keys[0]!, keys[2]!])).rejects.toThrow(not);
        await expect(sealGifts(K, undefined, M, [keys[0]!, keys[2]!])).rejects.toThrow(not);
        await expect(sealGifts(K, undefined, M, [keys[0]!, { sk: keys[1]!.sk, pk: keys[2]!.pk }])).rejects.toThrow(not);
        await expect(sealGifts(K, undefined, M, [keys[0]!, { sk: new Uint8Array(31), pk: keys[1]!.pk }])).rejects.toThrow(not);
        await expect(sealGifts(K, undefined, M, [keys[0]!, null as unknown as (typeof keys)[0]])).rejects.toThrow(not);
        expect(() => rootFrom(new Uint8Array(20))).toThrow('16 or 32');
        const g = await guardKeys(K);
        await expect(sealSk(g.sealKey, g.lid, 65536, new Uint8Array(20), keys[0]!.sk)).rejects.toThrow('index');
        await expect(sealSk(g.sealKey, g.lid, 0, new Uint8Array(19), keys[0]!.sk)).rejects.toThrow('place');
        await expect(sealSk(g.sealKey.slice(1), g.lid, 0, new Uint8Array(20), keys[0]!.sk)).rejects.toThrow();
    });
});

describe('where the browser has no WebCrypto', () => {
    afterEach(() => vi.unstubAllGlobals());
    const real = globalThis.crypto;
    /** A page that is not on https: random bytes, and no `subtle`. */
    const bare = (): void => {
        vi.stubGlobal('crypto', { getRandomValues: <T extends ArrayBufferView>(a: T): T => real.getRandomValues(a) });
    };

    it('canSeal says so, in every shape the lack takes', () => {
        expect(canSeal()).toBe(true);
        bare();
        expect(canSeal()).toBe(false);
        vi.stubGlobal('crypto', { subtle: { importKey: () => 0, encrypt: () => 0 } });
        expect(canSeal()).toBe(false);
        vi.stubGlobal('crypto', undefined);
        expect(canSeal()).toBe(false);
        vi.unstubAllGlobals();
        expect(canSeal()).toBe(true);
    });

    it('the slow hash falls back to plain JavaScript and gives the same root', async () => {
        bare();
        expect(hex(await rootOf(K, PASSWORD))).toBe(GOLDEN.password.root);
        expect(hex(await rootOf(K))).toBe(GOLDEN.plain.root);
        // And where the browser's own hash is there and fails, the same.
        vi.stubGlobal('crypto', { subtle: { importKey: () => Promise.reject(new Error('no')), deriveBits: () => Promise.reject(new Error('no')) } });
        expect(hex(await rootOf(K, PASSWORD))).toBe(GOLDEN.password.root);
    }, 60000);

    it('sealing throws and says why; opening gives null, which is why a screen asks canSeal first', async () => {
        const n = await sealGifts(K, undefined, M, keys);
        const g = await guardKeys(K);
        const pkh = plainPlace(keys[0]!).hash;
        bare();
        await expect(sealSk(g.sealKey, g.lid, 0, pkh, keys[0]!.sk)).rejects.toThrow('cannot seal');
        await expect(sealGifts(K, undefined, M, keys)).rejects.toThrow('cannot seal');
        await expect(makeGuarded(K, M, undefined, keys, { when: { kind: 'now' }, windowSec: 0, perNet: 2 })).rejects.toThrow('cannot seal');
        expect(await openSk(g.sealKey, g.lid, 0, pkh, n.gifts[0]!.sealed)).toBeNull();
        expect(await openGift(K, undefined, n.gifts[0]!)).toBeNull();
        vi.unstubAllGlobals();
        expect(await openGift(K, undefined, n.gifts[0]!)).not.toBeNull();
    });
});

describe('one password, said three times: the seal, the rule, the posted link', () => {
    const choice = { when: { kind: 'now' }, windowSec: 0, perNet: 2 } as const;

    it('makeGuarded gives the three in agreement, with a password and without', async () => {
        for (const pw of [undefined, PASSWORD]) {
            const asked = pw !== undefined;
            const g = await makeGuarded(K, M, pw, keys, choice);
            expect(g.guarded).toEqual({ password: asked });
            expect(g.rule).toEqual({ v: 1, ...choice, password: asked });
            expect(ruleJson(g.rule)).toContain(`"password":${asked}`);
            expect(hex(g.body.pwHash)).toBe(asked ? GOLDEN.password.pwHash : GOLDEN.plain.pwHash);
            expect(hex(g.body.lid)).toBe(GOLDEN.lid);
            for (const gift of g.body.gifts) {
                expect(await openGift(K, pw, gift)).not.toBeNull();
                expect(await openGift(K, asked ? undefined : PASSWORD, gift)).toBeNull();
            }
            expect(await guardedAgrees(K, M, pw, g)).toBe(true);
        }
    });

    it('the rule carries what else the giver chose: what receivers see, and how long a gift is kept', async () => {
        for (const holdSec of [60, 180, 1800] as const) {
            const g = await makeGuarded(K, M, undefined, keys, { ...choice, board: 'given', holdSec });
            expect(g.rule).toEqual({ v: 1, ...choice, password: false, board: 'given', holdSec });
            expect(await guardedAgrees(K, M, undefined, g)).toBe(true);
        }
        expect((await makeGuarded(K, M, undefined, keys, { ...choice, holdSec: undefined })).rule).toEqual({ v: 1, ...choice, password: false });
        // The usual length is said by leaving it out.
        await expect(makeGuarded(K, M, undefined, keys, { ...choice, holdSec: 900 as 60 })).rejects.toThrow('Invalid rule');
    });

    it('a link of more than a hundred gifts is made with neither a board nor a window', async () => {
        const many = Array.from({ length: 101 }, (_, i) => deriveKey(M, i));
        const at = { ...choice, when: { kind: 'at', t: 1_900_000_020 } } as const;
        await expect(makeGuarded(K, M, undefined, many, { ...at, board: 'all' })).rejects.toThrow('no board');
        await expect(makeGuarded(K, M, undefined, many, { ...at, windowSec: 30 })).rejects.toThrow('no board');
        expect((await makeGuarded(K, M, undefined, many, at)).body.gifts).toHaveLength(101);
        expect((await makeGuarded(K, M, undefined, many.slice(0, 100), { ...at, board: 'all', windowSec: 30 })).body.gifts).toHaveLength(100);
    });

    it('refuses, before anything is sealed, a choice that is no rule and everything sealGifts refuses', async () => {
        await expect(makeGuarded(K, M, undefined, keys, { ...choice, perNet: 0 })).rejects.toThrow('Invalid rule');
        await expect(makeGuarded(K, M, undefined, keys, { ...choice, perNet: 1001 })).rejects.toThrow('Invalid rule');
        // A window needs a set time: a moment everybody knows beforehand.
        await expect(makeGuarded(K, M, undefined, keys, { ...choice, windowSec: 30 })).rejects.toThrow('Invalid rule');
        await expect(makeGuarded(K, M, undefined, keys, { ...choice, when: { kind: 'at', t: 5 } })).rejects.toThrow('Invalid rule');
        await expect(makeGuarded(K, M, undefined, keys, undefined as unknown as typeof choice)).rejects.toThrow('Invalid rule');
        // The caller cannot slip its own word about a password in beside the choice.
        const g = await makeGuarded(K, M, undefined, keys, { ...choice, password: true } as typeof choice);
        expect(g.rule.password).toBe(false);
        expect(Object.keys(g.rule)).toEqual(['v', 'when', 'windowSec', 'perNet', 'password']);
        await expect(makeGuarded(K, M, 'abcde', keys, choice)).rejects.toThrow('at least 6');
        await expect(makeGuarded(K, SEAT_ROOT, undefined, keys, choice)).rejects.toThrow('not the root secret');
        await expect(makeGuarded(K, M, undefined, keys.slice(0, 1), choice)).rejects.toThrow('2 to 1000 gifts');
    });

    it('guardedAgrees is false as soon as one of the three says another thing', async () => {
        const plain = await makeGuarded(K, M, undefined, keys, choice);
        const locked = await makeGuarded(K, M, PASSWORD, keys, choice);
        expect(await guardedAgrees(K, M, undefined, plain)).toBe(true);
        expect(await guardedAgrees(K, M, PASSWORD, locked)).toBe(true);
        // The password the page holds against what was made.
        expect(await guardedAgrees(K, M, PASSWORD, plain)).toBe(false);
        expect(await guardedAgrees(K, M, undefined, locked)).toBe(false);
        expect(await guardedAgrees(K, M, 'another one', locked)).toBe(false);
        // The link's mark, the rule, the seal: each one alone out of step.
        expect(await guardedAgrees(K, M, undefined, { ...plain, guarded: { password: true } })).toBe(false);
        expect(await guardedAgrees(K, M, undefined, { ...plain, rule: { ...plain.rule, password: true } })).toBe(false);
        expect(await guardedAgrees(K, M, PASSWORD, { ...locked, body: plain.body })).toBe(false);
        expect(await guardedAgrees(K, M, PASSWORD, { ...locked, body: { ...locked.body, pwHash: plain.body.pwHash } })).toBe(false);
        expect(await guardedAgrees(K, M, undefined, { ...plain, rule: { ...plain.rule, perNet: 0 } })).toBe(false);
        expect(await guardedAgrees(K, M, undefined, { ...plain, rule: { ...plain.rule, windowSec: 30 } })).toBe(false);
        // Another posted secret, another root, a gift out of place or missing.
        expect(await guardedAgrees(SEAT_ROOT, M, undefined, plain)).toBe(false);
        expect(await guardedAgrees(K, SEAT_ROOT, undefined, plain)).toBe(false);
        const [a, b, c] = plain.body.gifts as [SealedGift, SealedGift, SealedGift];
        expect(await guardedAgrees(K, M, undefined, { ...plain, body: { ...plain.body, gifts: [b, a, c] } })).toBe(false);
        expect(await guardedAgrees(K, M, undefined, { ...plain, body: { ...plain.body, gifts: [a] } })).toBe(false);
        expect(await guardedAgrees(K, M, undefined, { ...plain, body: { ...plain.body, gifts: [a, b] } })).toBe(true);
        expect(await guardedAgrees(K, M, undefined, null as unknown as typeof plain)).toBe(false);
    });
});

describe('what the guard on the server shares', () => {
    it('seal.ts and rule.ts reach neither the curve nor its wasm: only the hashes, the link codec and the limits', async () => {
        const { readFileSync } = await import('node:fs');
        const importsOf = (file: string): string[] => [...readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)].map(m => m[1]!);
        expect(importsOf('src/core/guard/seal.ts').sort()).toEqual(['../link', '@noble/hashes/hmac.js', '@noble/hashes/sha2.js']);
        expect(importsOf('src/core/guard/rule.ts')).toEqual(['../limits']);
        expect(importsOf('src/core/link.ts').sort()).toEqual(['./limits', './types']);
        expect(importsOf('src/core/limits.ts')).toEqual([]);
        expect(importsOf('src/core/types.ts')).toEqual([]);
    });
});
