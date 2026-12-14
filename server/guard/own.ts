/*
 * The guard's half of `src/core/guard/own.ts`: whether a link's first gift signed for the link. The digest is the
 * shared one; the check is the vendored `@noble/curves` (secp256k1 ECDSA verify, compact, low-S only), and nothing of
 * the page's signing library: the server never loads it.
 *
 * The checker is loaded lazily, by the registration of a link only (`loadChecker`), so that nothing of it is read or
 * run for any other request.
 */
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { PUB_BYTES, SIG_BYTES } from '../../src/core/guard/own';
import { fields, unb64 } from './wire';

export { PUB_BYTES, SIG_BYTES };
export { ownDigest } from '../../src/core/guard/own';

/** Does `sig` (r then s) sign `digest` with `pub`? False for anything that is not that, a high s among it. */
export type Checker = (pub: Uint8Array, sig: Uint8Array, digest: Uint8Array) => boolean;

/** The checker, loaded on first use. A load that fails, or a check that throws, is the caller's to count. */
export async function loadChecker(): Promise<Checker> {
    const { secp256k1 } = await import('@noble/curves/secp256k1.js');
    return (pub, sig, digest) => secp256k1.verify(sig, digest, pub, { prehash: false, lowS: true, format: 'compact' });
}

/** The place a public key pays to: RIPEMD-160 of its SHA-256, as a plain gift's place is. */
export const placeOfPub = (pub: Uint8Array): Uint8Array => ripemd160(sha256(pub));

/** What a body says for its first gift, as bytes: a compressed public key and a signature of their sizes; else null. */
export function ownShape(x: unknown): { readonly pub: Uint8Array; readonly sig: Uint8Array } | null {
    const f = fields(x, ['pub', 'sig']);
    if (!f) return null;
    const pub = unb64(f.pub, PUB_BYTES);
    const sig = unb64(f.sig, SIG_BYTES);
    if (pub === null || sig === null || (pub[0] !== 2 && pub[0] !== 3)) return null;
    return { pub, sig };
}
