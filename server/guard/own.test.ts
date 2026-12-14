// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { Ecc, shaRmd160 } from '../../src/core/ecashLib';
import { deriveKey } from '../../src/core/keys';
import { compactOf, ownOf } from '../../src/core/guard/ownSign';
import { RULE } from './testkit';
import { loadChecker, ownDigest, ownShape, placeOfPub, PUB_BYTES, SIG_BYTES } from './own';
import { b64, unb64 } from './wire';

/*
 * Registration carries proof of a gift's key: the page signs with the signing library it signs payments with, and the
 * server checks with a library of its own. The two must agree on every key, and the server must take one spelling of a
 * signature only.
 */

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const rnd = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));
const big = (b: Uint8Array): bigint => BigInt('0x' + Buffer.from(b).toString('hex'));
const bytes32 = (n: bigint): Uint8Array => Uint8Array.from(Buffer.from(n.toString(16).padStart(64, '0'), 'hex'));
const body = () => ({ lid: rnd(16), kHash: rnd(32), pwHash: rnd(32), giverHash: rnd(32), gifts: [] });

describe("the server's check of a first gift's signature", () => {
    it("takes the page's own signatures, for thousands of keys (r or s shorter than 32 bytes among them)", async () => {
        const check = await loadChecker();
        let short = 0;
        for (let i = 0; i < 3000; i++) {
            const key = deriveKey(rnd(16), i % 7);
            const b = body();
            const own = ownOf(key, b, RULE);
            const sig = unb64(own.sig, SIG_BYTES)!;
            const pub = unb64(own.pub, PUB_BYTES)!;
            if (sig[0] === 0 || sig[32] === 0) short++;
            expect(check(pub, sig, ownDigest(b.lid, b.kHash, b.pwHash, b.giverHash, RULE))).toBe(true);
            // The place the key pays is the place the page makes of it.
            expect(b64(placeOfPub(pub))).toBe(b64(shaRmd160(key.pk)));
        }
        // About one in 128 has a short r or s: the conversion was met by them.
        expect(short).toBeGreaterThan(0);
    });

    it('refuses another digest, another key, a changed bit, the high-s twin, r or s of nought, and a key off the curve', async () => {
        const check = await loadChecker();
        const key = deriveKey(rnd(16), 0);
        const b = body();
        const digest = ownDigest(b.lid, b.kHash, b.pwHash, b.giverHash, RULE);
        const own = ownOf(key, b, RULE);
        const sig = unb64(own.sig, SIG_BYTES)!;
        const pub = unb64(own.pub, PUB_BYTES)!;
        expect(check(pub, sig, digest)).toBe(true);
        expect(check(pub, sig, ownDigest(rnd(16), b.kHash, b.pwHash, b.giverHash, RULE))).toBe(false);
        expect(check(pub, sig, ownDigest(b.lid, b.kHash, b.pwHash, b.giverHash, { ...RULE, perNet: 3 }))).toBe(false);
        expect(check(deriveKey(rnd(16), 0).pk, sig, digest)).toBe(false);
        for (const at of [0, 31, 32, 63]) {
            const bent = sig.slice();
            bent[at]! ^= 1;
            expect(check(pub, bent, digest)).toBe(false);
        }
        const high = sig.slice();
        high.set(bytes32(N - big(sig.slice(32))), 32);
        // The same signature spelt with the other s: right for the curve, refused here.
        expect(secp256k1.verify(high, digest, pub, { prehash: false, lowS: false })).toBe(true);
        expect(check(pub, high, digest)).toBe(false);
        expect(check(pub, new Uint8Array(64), digest)).toBe(false);
        expect(check(pub, Uint8Array.of(...new Uint8Array(32), ...sig.slice(32)), digest)).toBe(false);
        expect(check(pub, Uint8Array.of(...sig.slice(0, 32), ...new Uint8Array(32)), digest)).toBe(false);
        // An x that is on no point of the curve.
        let off = Uint8Array.of(2, ...new Uint8Array(32).fill(0xff));
        expect(check(off, sig, digest)).toBe(false);
        off = Uint8Array.of(2, ...bytes32(5n));
        expect(check(off, sig, digest)).toBe(false);
    });

    it("signs as the library's own ecdsaSign does, and the conversion keeps r and s", () => {
        const ecc = new Ecc();
        for (let i = 0; i < 200; i++) {
            const key = deriveKey(rnd(16), 0);
            const digest = rnd(32);
            const der = ecc.ecdsaSign(key.sk, digest);
            const c = compactOf(der);
            expect(secp256k1.Signature.fromBytes(der, 'der').toBytes('compact')).toEqual(c);
        }
        expect(() => compactOf(Uint8Array.of(0x30, 0))).toThrow();
        expect(() => compactOf(new Uint8Array(70))).toThrow();
    });

    it('reads what a body says only as a compressed key and a signature of their sizes, and nothing beside them', () => {
        const pub = b64(Uint8Array.of(2, ...rnd(32)));
        const sig = b64(rnd(64));
        expect(ownShape({ pub, sig })).not.toBeNull();
        expect(ownShape({ pub: b64(Uint8Array.of(3, ...rnd(32))), sig })).not.toBeNull();
        for (const bad of [
            { pub: b64(Uint8Array.of(4, ...rnd(32))), sig },
            { pub: b64(rnd(32)), sig },
            { pub: b64(Uint8Array.of(4, ...rnd(64))), sig },
            { pub, sig: b64(rnd(63)) },
            { pub, sig: b64(rnd(72)) },
            { pub, sig, i: 0 },
            { pub },
            { pub: pub + '=', sig },
            [pub, sig],
            null,
            'x',
        ]) {
            expect(ownShape(bad)).toBeNull();
        }
    });

    it('is a single SHA-256 of tagged bytes, the link and its rule in it', () => {
        const b = body();
        const d = ownDigest(b.lid, b.kHash, b.pwHash, b.giverHash, RULE);
        expect(d.length).toBe(32);
        expect(ownDigest(b.lid, b.kHash, b.pwHash, b.giverHash, RULE)).toEqual(d);
        expect(ownDigest(b.lid, b.kHash, b.giverHash, b.pwHash, RULE)).not.toEqual(d);
    });
});
