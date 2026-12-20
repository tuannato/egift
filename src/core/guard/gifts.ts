import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { deriveKey, getEcc } from '../keys';
import { RIDDLE_ROUNDS } from '../limits';
import { plainPlace } from '../lock';
import { normaliseAnswer } from '../riddle';
import type { PackageKey } from '../types';
import { GUARD_GIFTS_MAX, GUARD_GIFTS_MIN, fitsCount, readRule, type Board, type EarlyStep, type HoldStep, type Rule, type RuleWhen } from './rule';
import { PASSWORD_MIN, SK_BYTES, giverProofOf, isBytes, kProofOf, lidOf, needSecret, openSk, proofHash, pwProofOf, rootFrom, sameBytes, sealKeyOf, sealSk, type GuardNew, type SealedGift } from './seal';

/*
 * The seal of a guarded link, the part that needs the curve and the password's spelling: making the root from a
 * password, sealing the giver's keys, opening one for a receiver. The bytes themselves are laid down in `seal.ts`,
 * which the guard on the server shares; this file is for pages only.
 */

// The part of WebCrypto the slow hash uses, as `riddle.ts` writes it.
type Pbkdf = {
    importKey(format: 'raw', data: Uint8Array, alg: string, extractable: boolean, usages: string[]): Promise<unknown>;
    deriveBits(alg: { name: string; hash: string; salt: Uint8Array; iterations: number }, key: unknown, bits: number): Promise<ArrayBuffer>;
};

function pbkdf(): Pbkdf | null {
    try {
        const c = (globalThis as unknown as { crypto?: { subtle?: Pbkdf } }).crypto;
        return c?.subtle && typeof c.subtle.deriveBits === 'function' ? c.subtle : null;
    } catch {
        return null;
    }
}

/** The password as it is hashed, or a throw when it is too short to be one. */
function passwordBytes(password: string): Uint8Array {
    const norm = normaliseAnswer(password);
    // Counted in characters, not in UTF-16 units: six letters outside the basic plane are six.
    if ([...norm].length < PASSWORD_MIN) throw new Error(`The password must be at least ${PASSWORD_MIN} characters`);
    return new TextEncoder().encode(norm);
}

/**
 * What the seal key and the password's proof come from. Without a password it comes from K alone. With one, K and the
 * password go through the riddle's own slow hash first (the same PBKDF2-SHA256 and rounds as `riddleRoot`, the same
 * `normaliseAnswer`, 32 bytes instead of 16), so that a password is hashed as slowly as a riddle's answer.
 * `undefined` is "no password"; an empty string is a password, and too short.
 */
export async function rootOf(k: Uint8Array, password?: string): Promise<Uint8Array> {
    needSecret(k);
    if (password === undefined) return rootFrom(k);
    const pw = passwordBytes(password);
    let slow: Uint8Array | undefined;
    const s = pbkdf();
    if (s) {
        try {
            const key = await s.importKey('raw', pw, 'PBKDF2', false, ['deriveBits']);
            slow = new Uint8Array(await s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: k, iterations: RIDDLE_ROUNDS }, key, 256));
        } catch {
            /* fall through to the plain implementation, which gives the same bytes */
        }
    }
    if (slow === undefined) slow = await pbkdf2Async(sha256, pw, k, { c: RIDDLE_ROUNDS, dkLen: 32, asyncTick: 12 });
    return rootFrom(slow);
}

/** Everything that comes from the posted secret and the password, made once (the slow hash is slow on purpose). */
export interface GuardKeys {
    readonly lid: Uint8Array;
    /** Sent with every ask; the guard holds its SHA-256. */
    readonly kProof: Uint8Array;
    /** Sent with every ask; the guard holds its SHA-256. A wrong password gives a wrong one. */
    readonly pwProof: Uint8Array;
    /** Never sent anywhere. */
    readonly sealKey: Uint8Array;
}

/** The names, proofs and seal key of a posted link. Throws on a password that is too short. */
export async function guardKeys(k: Uint8Array, password?: string): Promise<GuardKeys> {
    const root = await rootOf(k, password);
    return { lid: lidOf(k), kProof: kProofOf(k), pwProof: pwProofOf(root), sealKey: sealKeyOf(root) };
}

/**
 * The giver's side: seal every gift's key under the posted secret K (and the password), and gather what the guard is
 * sent. `m` is the root secret the keys were derived from (`keys[i]` is `deriveKey(m, i)`, which is checked): it is
 * used for that check and the giver's proof only, and is in nothing returned. Each key's place is its plain place, the only kind a guarded link's
 * gifts have. Throws on anything that is not as meant; the caller then makes no link.
 */
export async function sealGifts(k: Uint8Array, password: string | undefined, m: Uint8Array, keys: readonly PackageKey[]): Promise<GuardNew> {
    needSecret(k);
    needSecret(m);
    // One secret posted and one kept: were they the same, the posted link would be the root link.
    if (sameBytes(k, m)) throw new Error('The posted secret must not be the root secret');
    // A guarded link is a link shared by several, of as many gifts as the guard takes (`rule.ts`).
    if (!Array.isArray(keys) || keys.length < GUARD_GIFTS_MIN || keys.length > GUARD_GIFTS_MAX) throw new Error(`A guarded link has ${GUARD_GIFTS_MIN} to ${GUARD_GIFTS_MAX} gifts`);
    // Before the slow hash and before anything is sealed: every key must be the root secret's own, in order. With
    // another root the giver's proof sent now could never be given later, and the rescue link would open other
    // places than the ones sealed. (This also holds each key's public half against its secret half.)
    keys.forEach((key, i) => {
        const own = deriveKey(m, i);
        if (!isBytes(key?.sk, SK_BYTES) || !(key.pk instanceof Uint8Array) || !sameBytes(own.sk, key.sk) || !sameBytes(own.pk, key.pk)) throw new Error('A gift key is not the root secret\'s key');
    });
    const g = await guardKeys(k, password);
    const gifts: SealedGift[] = [];
    for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!;
        const pkh = plainPlace(key).hash;
        gifts.push({ i, sealed: await sealSk(g.sealKey, g.lid, i, pkh, key.sk), pkh });
    }
    return { lid: g.lid, kHash: proofHash(g.kProof), pwHash: proofHash(g.pwProof), giverHash: proofHash(giverProofOf(m)), gifts };
}

/**
 * Open a gift with keys already made (`guardKeys`): the gift's key, or null. Null as well when the key that comes
 * out is not the key of the place it was opened as: the seal already binds the place, and this holds the key itself
 * against it, so that what is returned always spends from `pkh` and from nowhere else. Never throws.
 */
export async function openGiftWith(g: GuardKeys, gift: SealedGift): Promise<PackageKey | null> {
    try {
        if (gift === null || typeof gift !== 'object') return null;
        const sk = await openSk(g.sealKey, g.lid, gift.i, gift.pkh, gift.sealed);
        if (sk === null) return null;
        const key: PackageKey = { sk, pk: getEcc().derivePubkey(sk) };
        return sameBytes(plainPlace(key).hash, gift.pkh) ? key : null;
    } catch {
        return null;
    }
}

/**
 * The receiver's side: the key of one gift the guard handed out, from the posted secret K and the password, or null
 * (a wrong secret, a wrong or too short password, a sealed key of another gift, link or place, a byte changed).
 * Never throws.
 */
export async function openGift(k: Uint8Array, password: string | undefined, gift: SealedGift): Promise<PackageKey | null> {
    try {
        return await openGiftWith(await guardKeys(k, password), gift);
    } catch {
        return null;
    }
}

/** What the giver chose, beside the password: the rule's other fields. */
export interface GuardChoice {
    readonly when: RuleWhen;
    readonly windowSec: number;
    readonly perNet: number;
    /** What anyone with the posted link may see of the gifts; left out for the counts only. */
    readonly board?: Board | undefined;
    /** How long a handed gift is kept for its receiver; left out for the usual length (`HOLD_SEC`). */
    readonly holdSec?: HoldStep | undefined;
    /** With rounds: the numbers are for each round; left out for the whole link. */
    readonly each?: 'round' | undefined;
    /** With rounds: what is left after them is free for all, or handed to nobody new; left out for the limits to stay. */
    readonly after?: 'free' | 'stop' | undefined;
    /** A browser may have one gift after another, within the number per network; left out for one gift a browser. */
    readonly seat?: 'any' | undefined;
    /** Without rounds: from this moment (unix seconds) nobody new is handed a gift; left out for no end. */
    readonly end?: number | undefined;
    /** A set time with a draw: names are taken this many seconds ahead of it; left out for none. */
    readonly early?: EarlyStep | undefined;
}

/** The fields of a rule that a choice may leave out: each there only when it was chosen. */
export const chosen = (c: GuardChoice): object => ({ ...(c?.board !== undefined ? { board: c.board } : {}), ...(c?.holdSec !== undefined ? { holdSec: c.holdSec } : {}), ...(c?.each !== undefined ? { each: c.each } : {}), ...(c?.after !== undefined ? { after: c.after } : {}), ...(c?.seat !== undefined ? { seat: c.seat } : {}), ...(c?.end !== undefined ? { end: c.end } : {}), ...(c?.early !== undefined ? { early: c.early } : {}) });

/** Everything a guarded link is made of, from one password: no part can say another thing than the others. */
export interface Guarded {
    /** What the guard is sent (`newToWire`), with `rule` beside it. */
    readonly body: GuardNew;
    readonly rule: Rule;
    /** The mark of the posted link (`PackageLink.guarded`), whose `secret` is K. */
    readonly guarded: { readonly password: boolean };
}

/**
 * The one way a page makes a guarded link. A password is said in three places: the keys are sealed with it or
 * without, the rule tells the guard to ask for it, and the posted link tells the receiver's page to. Were they made
 * apart, a link could ask for a password its keys were not sealed with (nobody opens anything), or not ask for one
 * they were (the same). Here all three come from the one `password`: `undefined` is none. Throws, before anything is
 * sealed, on a choice that is not a rule, and on everything `sealGifts` refuses.
 */
export async function makeGuarded(k: Uint8Array, m: Uint8Array, password: string | undefined, keys: readonly PackageKey[], choice: GuardChoice): Promise<Guarded> {
    const asked = password !== undefined;
    const rule = readRule({ v: 1, when: choice?.when, windowSec: choice?.windowSec, perNet: choice?.perNet, password: asked, ...chosen(choice) });
    if (rule === null) throw new Error('Invalid rule');
    // A big link has neither a board nor a window: the guard would refuse it (`fitsCount`).
    if (Array.isArray(keys) && !fitsCount(rule, keys.length)) throw new Error('A big link has no board and no window');
    const body = await sealGifts(k, password, m, keys);
    return { body, rule, guarded: { password: asked } };
}

/**
 * The same agreement, for a page that holds the parts already (read back from what it wrote, before it funds): the
 * rule and the posted link's mark say the same of a password, and every sealed key opens, with that password or
 * without, to the root secret's own key at its own place. False for anything else. Never throws.
 */
export async function guardedAgrees(k: Uint8Array, m: Uint8Array, password: string | undefined, g: Guarded): Promise<boolean> {
    try {
        const asked = password !== undefined;
        const rule = readRule(g.rule);
        if (rule === null || rule.password !== asked || g.guarded?.password !== asked) return false;
        const gifts = g.body.gifts;
        if (gifts.length < GUARD_GIFTS_MIN || gifts.length > GUARD_GIFTS_MAX || !sameBytes(g.body.lid, lidOf(k))) return false;
        if (!sameBytes(g.body.kHash, proofHash(kProofOf(k))) || !sameBytes(g.body.giverHash, proofHash(giverProofOf(m)))) return false;
        const keys = await guardKeys(k, password);
        if (!sameBytes(g.body.pwHash, proofHash(keys.pwProof))) return false;
        for (let i = 0; i < gifts.length; i++) {
            const gift = gifts[i]!;
            const own = deriveKey(m, i);
            const opened = gift.i === i ? await openGiftWith(keys, gift) : null;
            if (opened === null || !sameBytes(opened.sk, own.sk)) return false;
        }
        return true;
    } catch {
        return false;
    }
}
