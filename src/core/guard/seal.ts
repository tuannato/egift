import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { b64urlDecode, b64urlEncode } from '../link';

/*
 * The seal of a guarded link.
 *
 * The gifts of a guarded link are a shared link's gifts: keys `deriveKey(M, i)` at plain places, where M is the
 * giver's root secret, which is never posted. What is posted carries another secret, K. Each gift's private key is
 * sealed under a key that comes from K (and from the password, when the giver set one) and left with the guard, a
 * server that hands the sealed keys out one at a time. The guard alone holds sealed keys it cannot open; the posted
 * link alone holds K and no sealed key. Nothing here talks to the guard: these are only the bytes both sides agree on.
 *
 * Every label below is ASCII, and every one starts with "guard/v1/", so that no value made here can ever be a value
 * made for a gift's key (`gift/v1/…`, `keys.ts`). A change of any label changes what every guarded link already
 * posted means: the golden vectors of `seal.test.ts` are there to break first.
 *
 *   lid        = HMAC(K, "guard/v1/id")[0..16]     the link's public name at the guard: from K alone, so that a
 *                                                   page can ask about the link before a password is typed
 *   kProof     = HMAC(K, "guard/v1/k")             shows the guard that the asker has the posted link
 *   root       = HMAC(K, "guard/v1/root")                                        without a password
 *              = HMAC(PBKDF2-SHA256(password, salt K, 600,000 rounds, 32 bytes), "guard/v1/root")   with one
 *   pwProof    = HMAC(root, "guard/v1/pw")         shows the guard that the asker has the password too
 *   sealKey    = HMAC(root, "guard/v1/seal")       the AES-256-GCM key of every gift of the link
 *   giverProof = HMAC(M, "guard/v1/giver")         shows the guard, later, that the asker is the giver
 *   seat       = HMAC(seatRoot, "guard/v1/seat" | lid)[0..16]   this browser's name at one link, so that the guard
 *                                                   cannot tie two links to one browser
 *
 * The guard is sent, and stores, only the SHA-256 of each proof: what it holds shows a proof right and cannot make
 * one. A sealed key is `nonce (12 random bytes) | AES-GCM(sealKey, nonce, aad, the 32-byte private key)`, 60 bytes,
 * with `aad = "guard/v1" | lid (16) | i (2 bytes, big-endian) | pkh (20)`: a sealed key opens only as gift i of this
 * link at this place, so a guard that hands out another gift's sealed key, or names another place, gets nothing opened.
 *
 * This file is the part both sides share, and it reaches neither the curve nor its wasm: the guard on the server
 * imports it and nothing heavier. What needs a gift's public key or the password's spelling (`rootOf`, `sealGifts`,
 * `openGift`) is in `gifts.ts`.
 *
 * A password is checked by the guard alone: the posted link by itself holds nothing a password can be tried against.
 */

export const SECRET_BYTES = 16;
export const LID_BYTES = 16;
export const SEAT_BYTES = 16;
export const PKH_BYTES = 20;
export const SK_BYTES = 32;
const NONCE_BYTES = 12;
/** A sealed key: the nonce, the private key enciphered, and the cipher's 16-byte tag. */
export const SEALED_BYTES = NONCE_BYTES + SK_BYTES + 16;
/** The fewest characters a password has, counted after `normaliseAnswer`. A longer one is stronger. */
export const PASSWORD_MIN = 6;
/** The largest index a gift has: it is written as two bytes, and it is `deriveKey`'s own limit. */
export const INDEX_MAX = 65535;

const ascii = (s: string): Uint8Array => new TextEncoder().encode(s);
const L_ID = ascii('guard/v1/id');
const L_K = ascii('guard/v1/k');
const L_ROOT = ascii('guard/v1/root');
const L_PW = ascii('guard/v1/pw');
const L_SEAL = ascii('guard/v1/seal');
const L_GIVER = ascii('guard/v1/giver');
const L_SEAT = ascii('guard/v1/seat');
const L_AAD = ascii('guard/v1');
/** A proof, a root, a seal key, and the hash of a proof: 32 bytes each. */
export const PROOF_BYTES = 32;

function concat(...parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

export function isBytes(b: unknown, length: number): b is Uint8Array {
    return b instanceof Uint8Array && b.length === length;
}

export function needSecret(b: unknown): asserts b is Uint8Array {
    // The message never holds the bytes.
    if (!isBytes(b, SECRET_BYTES)) throw new Error('The secret must be 16 bytes');
}

// The part of WebCrypto used here, written out so that the file needs no DOM types (the guard runs it too).
type Subtle = {
    importKey(format: 'raw', data: Uint8Array, alg: string | { name: string }, extractable: boolean, usages: string[]): Promise<unknown>;
    deriveBits(alg: { name: string; hash: string; salt: Uint8Array; iterations: number }, key: unknown, bits: number): Promise<ArrayBuffer>;
    encrypt(alg: { name: string; iv: Uint8Array; additionalData: Uint8Array; tagLength: number }, key: unknown, data: Uint8Array): Promise<ArrayBuffer>;
    decrypt(alg: { name: string; iv: Uint8Array; additionalData: Uint8Array; tagLength: number }, key: unknown, data: Uint8Array): Promise<ArrayBuffer>;
};

function subtle(): Subtle | null {
    try {
        const c = (globalThis as unknown as { crypto?: { subtle?: Subtle } }).crypto;
        return c?.subtle && typeof c.subtle.importKey === 'function' && typeof c.subtle.encrypt === 'function' && typeof c.subtle.decrypt === 'function' ? c.subtle : null;
    } catch {
        return null;
    }
}

/**
 * Can this browser seal and open a key at all? Sealing is the browser's own AES-GCM (`crypto.subtle`), which a page
 * has only on https or localhost, and there is no second implementation. Where it is missing `sealSk` throws and
 * `openSk` gives null, as it does for a wrong password: so a screen asks this FIRST, and says "this browser cannot"
 * instead of "wrong password".
 */
export function canSeal(): boolean {
    return subtle() !== null;
}

/** The link's public name at the guard. From K alone: the page asks about a link before any password is typed. */
export function lidOf(k: Uint8Array): Uint8Array {
    needSecret(k);
    return hmac(sha256, k, L_ID).slice(0, LID_BYTES);
}

/** The proof of having the posted link. Sent to the guard when a gift is asked for; the guard holds its SHA-256. */
export function kProofOf(k: Uint8Array): Uint8Array {
    needSecret(k);
    return hmac(sha256, k, L_K);
}

/**
 * What the seal key and the password's proof come from: the root of 16 bytes (K itself, a link without a password)
 * or of 32 (K and the password through the slow hash, made in `gifts.ts`, where the password's spelling is).
 */
export function rootFrom(key: Uint8Array): Uint8Array {
    if (!isBytes(key, SECRET_BYTES) && !isBytes(key, PROOF_BYTES)) throw new Error('The root comes from 16 or 32 bytes');
    return hmac(sha256, key, L_ROOT);
}

/** The proof of having the password (or, for a link without one, of nothing more than K). The guard holds its SHA-256. */
export function pwProofOf(root: Uint8Array): Uint8Array {
    if (!isBytes(root, 32)) throw new Error('The root must be 32 bytes');
    return hmac(sha256, root, L_PW);
}

/** The AES-256-GCM key the gifts' keys are sealed under, as bytes. */
export function sealKeyOf(root: Uint8Array): Uint8Array {
    if (!isBytes(root, 32)) throw new Error('The root must be 32 bytes');
    return hmac(sha256, root, L_SEAL);
}

/** The giver's proof, from the root secret M that is never posted. Its SHA-256 goes to the guard when the link is made. */
export function giverProofOf(m: Uint8Array): Uint8Array {
    needSecret(m);
    return hmac(sha256, m, L_GIVER);
}

/** This browser's name at one link: from a root the browser keeps, and the link's name, so no two links share it. */
export function seatOf(seatRoot: Uint8Array, lid: Uint8Array): Uint8Array {
    if (!isBytes(seatRoot, SEAT_BYTES)) throw new Error('The seat root must be 16 bytes');
    if (!isBytes(lid, LID_BYTES)) throw new Error('The link id must be 16 bytes');
    return hmac(sha256, seatRoot, concat(L_SEAT, lid)).slice(0, SEAT_BYTES);
}

/** What a proof is stored as at the guard. */
export function proofHash(proof: Uint8Array): Uint8Array {
    return sha256(proof);
}

/** What a seal is bound to: this link, this gift, this place. */
function aadOf(lid: Uint8Array, i: number, pkh: Uint8Array): Uint8Array {
    if (!isBytes(lid, LID_BYTES)) throw new Error('The link id must be 16 bytes');
    if (!Number.isInteger(i) || i < 0 || i > INDEX_MAX) throw new Error('Invalid gift index');
    if (!isBytes(pkh, PKH_BYTES)) throw new Error('The place hash must be 20 bytes');
    return concat(L_AAD, lid, Uint8Array.of(i >> 8, i & 0xff), pkh);
}

async function aesKey(s: Subtle, sealKey: Uint8Array, use: 'encrypt' | 'decrypt'): Promise<unknown> {
    if (!isBytes(sealKey, 32)) throw new Error('The seal key must be 32 bytes');
    return s.importKey('raw', sealKey, { name: 'AES-GCM' }, false, [use]);
}

/**
 * Seal one private key: a fresh random nonce, then the cipher's output. The nonce is random and not the index, so
 * that sealing the same gift twice (a second press, a retry with another body) never uses one nonce for two messages
 * under one key. Throws where there is no WebCrypto: a guarded link cannot be made there.
 */
export async function sealSk(sealKey: Uint8Array, lid: Uint8Array, i: number, pkh: Uint8Array, sk: Uint8Array): Promise<Uint8Array> {
    if (!isBytes(sk, SK_BYTES)) throw new Error('The key must be 32 bytes');
    const aad = aadOf(lid, i, pkh);
    const s = subtle();
    if (!s) throw new Error('This browser cannot seal a key');
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
    const key = await aesKey(s, sealKey, 'encrypt');
    const boxed = new Uint8Array(await s.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: 128 }, key, sk));
    const sealed = concat(nonce, boxed);
    if (sealed.length !== SEALED_BYTES) throw new Error('The sealed key is not what was meant');
    return sealed;
}

/** Open one sealed key: the 32 bytes that were sealed, or null for anything else at all. Never throws. */
export async function openSk(sealKey: Uint8Array, lid: Uint8Array, i: number, pkh: Uint8Array, sealed: Uint8Array): Promise<Uint8Array | null> {
    try {
        if (!isBytes(sealed, SEALED_BYTES)) return null;
        const aad = aadOf(lid, i, pkh);
        const s = subtle();
        if (!s) return null;
        const key = await aesKey(s, sealKey, 'decrypt');
        const sk = new Uint8Array(await s.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, NONCE_BYTES), additionalData: aad, tagLength: 128 }, key, sealed.slice(NONCE_BYTES)));
        return sk.length === SK_BYTES ? sk : null;
    } catch {
        return null;
    }
}

/** One gift as the guard keeps it and hands it out: which gift, its sealed key, and its plain place's hash. */
export interface SealedGift {
    readonly i: number;
    readonly sealed: Uint8Array;
    readonly pkh: Uint8Array;
}

/** What the giver's page sends when it makes a guarded link. No secret, no proof, no key is in it. */
export interface GuardNew {
    readonly lid: Uint8Array;
    /** SHA-256 of the proof of K. */
    readonly kHash: Uint8Array;
    /** SHA-256 of the proof of the password (of K alone, for a link without one). */
    readonly pwHash: Uint8Array;
    /** SHA-256 of the giver's proof. */
    readonly giverHash: Uint8Array;
    /** The gifts in their order: gift i is `gifts[i]`. */
    readonly gifts: readonly SealedGift[];
}

/** A sealed gift as it travels in JSON: base64url, the link's own spelling. */
export interface SealedGiftWire {
    readonly i: number;
    readonly sealed: string;
    readonly pkh: string;
}

/** The body of `new` as it travels in JSON: every byte string in base64url. The rule is added by the caller. */
export interface GuardNewWire {
    readonly lid: string;
    readonly kHash: string;
    readonly pwHash: string;
    readonly giverHash: string;
    readonly gifts: readonly { readonly sealed: string; readonly pkh: string }[];
}

/** `sealGifts`' result in its JSON form. The same result gives the same object, so "try again" resends the same body. */
export function newToWire(n: GuardNew): GuardNewWire {
    return {
        lid: b64urlEncode(n.lid),
        kHash: b64urlEncode(n.kHash),
        pwHash: b64urlEncode(n.pwHash),
        giverHash: b64urlEncode(n.giverHash),
        gifts: n.gifts.map(g => ({ sealed: b64urlEncode(g.sealed), pkh: b64urlEncode(g.pkh) })),
    };
}

/** A gift read from the guard's JSON answer, or null when it is not one (wrong types, lengths or spelling). */
export function giftFromWire(w: unknown): SealedGift | null {
    if (w === null || typeof w !== 'object') return null;
    const { i, sealed, pkh } = w as { i?: unknown; sealed?: unknown; pkh?: unknown };
    if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i > INDEX_MAX || typeof sealed !== 'string' || typeof pkh !== 'string') return null;
    const s = b64urlDecode(sealed);
    const p = b64urlDecode(pkh);
    return s !== null && s.length === SEALED_BYTES && p !== null && p.length === PKH_BYTES ? { i, sealed: s, pkh: p } : null;
}
