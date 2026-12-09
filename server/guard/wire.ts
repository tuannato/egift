/*
 * The bytes and the bodies of the guard. Everything that comes in is a stranger's: a body is read field by field,
 * a field too many or too few is not the body, and a byte string is measured as text before it is decoded, so
 * that nothing oversized is ever decoded, hashed or stored. Byte strings travel as base64url without padding, in
 * the one spelling the link itself uses, so that the same bytes are always the same text.
 */

import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { LID_BYTES, PKH_BYTES, PROOF_BYTES, SEALED_BYTES, SEAT_BYTES, proofHash } from '../../src/core/guard/seal';

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function b64(bytes: Uint8Array): string {
    let out = '';
    let i = 0;
    for (; i + 3 <= bytes.length; i += 3) {
        const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
        out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]! + B64URL[(n >> 6) & 63]! + B64URL[n & 63]!;
    }
    const rest = bytes.length - i;
    if (rest === 1) {
        const n = bytes[i]! << 16;
        out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]!;
    } else if (rest === 2) {
        const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
        out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]! + B64URL[(n >> 6) & 63]!;
    }
    return out;
}

/** How many characters a byte string of this length is. */
export const b64Length = (bytes: number): number => Math.ceil((bytes * 4) / 3);

/**
 * A byte string of exactly `length` bytes from its text, or null: not a string, another length (measured before
 * anything is decoded), a character outside the alphabet, or a spelling that is not the one `b64` writes.
 */
export function unb64(s: unknown, length: number): Uint8Array<ArrayBuffer> | null {
    if (typeof s !== 'string' || s.length !== b64Length(length)) return null;
    const bytes = new Uint8Array(length);
    let acc = 0;
    let bits = 0;
    let j = 0;
    for (let i = 0; i < s.length; i++) {
        const v = B64URL.indexOf(s[i]!);
        if (v < 0) return null;
        acc = (acc << 6) | v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes[j++] = (acc >> bits) & 0xff;
            acc &= (1 << bits) - 1;
        }
    }
    return j === length && b64(bytes) === s ? bytes : null;
}

/** Is this the text of exactly `length` bytes? */
export const isB64 = (s: unknown, length: number): s is string => unb64(s, length) !== null;

/** The keyed hash the guard uses for a network's name and for the order of a draw. */
export function mac(key: Uint8Array, message: Uint8Array): Uint8Array {
    return hmac(sha256, key, message);
}

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export function hex(bytes: Uint8Array): string {
    let out = '';
    for (const b of bytes) out += b.toString(16).padStart(2, '0');
    return out;
}

/**
 * The own fields of a plain object that has every one of `required`, and nothing besides them and `optional`; null
 * for anything else. A body with a field the guard does not know is refused whole: the guard never guesses.
 */
export function fields(o: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return null;
    const proto: unknown = Object.getPrototypeOf(o);
    if (proto !== Object.prototype && proto !== null) return null;
    const own = Object.keys(o);
    if (own.length > required.length + optional.length) return null;
    for (const f of required) if (!Object.prototype.hasOwnProperty.call(o, f)) return null;
    for (const f of own) if (!required.includes(f) && !optional.includes(f)) return null;
    return o as Record<string, unknown>;
}

/** The sizes are the seal's own (`src/core/guard/seal.ts`): the page and the guard measure with one ruler. */
export { LID_BYTES, PKH_BYTES, PROOF_BYTES, SEALED_BYTES, SEAT_BYTES, proofHash };
/** The hash of a proof: 32 bytes, like the proof. */
export const HASH_BYTES = PROOF_BYTES;
/** The largest body the guard reads, in bytes, for every operation but `new`. A hundred gifts are about 14,000. */
export const BODY_MAX = 24_000;
/** The largest body of `new`, in bytes: a thousand gifts are about 130,000. */
export const BODY_NEW_MAX = 160_000;
/** The largest body the guard reads for an operation: `new` carries the gifts, every other one a few fields. */
export const bodyMaxOf = (op: string): number => (op === 'new' ? BODY_NEW_MAX : BODY_MAX);
/** A transaction's name: 64 hexadecimal digits, small letters. */
export const isTxid = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
