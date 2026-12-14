import { sha256 } from '@noble/hashes/sha2.js';
import { ruleJson, type Rule } from './rule';

/*
 * What one of a guarded link's own gifts signs when the link is registered, as both sides spell it: the page signs
 * it with the key of the link's first gift (`ownSign.ts`), and the guard checks it against that gift's place. Like
 * `seal.ts`, this file reaches neither the curve nor its wasm: the server imports it and nothing heavier.
 *
 *   digest = SHA-256( "eGift guard new 2\n" | lid (16) | kHash (32) | pwHash (32) | giverHash (32) | SHA-256(ruleJson(rule)) )
 *
 * One SHA-256 of tagged bytes: never the double SHA-256 of a transaction, so a gift's key signs nothing here that
 * could be read as a spend. The link's name, its three hashes and its rule (in the one spelling both sides already
 * share, `ruleJson`) are in it: the signature is worth nothing for any other link.
 */

/** A gift's public key, compressed: 33 bytes, starting 02 or 03. */
export const PUB_BYTES = 33;
/** A signature as r then s, 32 bytes each, s in the lower half. */
export const SIG_BYTES = 64;

const TAG = new TextEncoder().encode('eGift guard new 2\n');

/** The bytes a link's first gift signs for the link. */
export function ownDigest(lid: Uint8Array, kHash: Uint8Array, pwHash: Uint8Array, giverHash: Uint8Array, rule: Rule): Uint8Array {
    const ruleHash = sha256(new TextEncoder().encode(ruleJson(rule)));
    const parts = [TAG, lid, kHash, pwHash, giverHash, ruleHash];
    const message = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        message.set(p, at);
        at += p.length;
    }
    return sha256(message);
}
