import { ALL_BIP143, Address, OP_CHECKLOCKTIMEVERIFY, OP_CHECKSIG, OP_DROP, P2PKHSignatory, Script, flagSignature, pushBytesOp, pushNumberOp, sha256d, shaRmd160, toHex } from 'ecash-lib';
import type { Signatory } from 'ecash-lib';
import { isLockTime } from './limits';
import type { PackageKey, PackageLink, Place } from './types';

/*
 * Where a gift is, and the lock of a timed gift.
 *
 * A plain gift sits at the P2PKH address of its key, as every gift did before timed gifts. A timed gift sits at
 * the P2SH address of this script:
 *
 *   <T> OP_CHECKLOCKTIMEVERIFY OP_DROP <public key> OP_CHECKSIG
 *
 * `T` is unix seconds. The network accepts a transaction that spends it only when the transaction's own lock time
 * is at least `T` and the chain's clock (the median of the last eleven block times) has passed that lock time. So
 * nobody moves the money before `T`: not the receiver, not the giver, not this page.
 *
 * The key is the same key for both. That is on purpose: money sent by mistake to the plain address of a timed
 * gift's key can still be found and taken with the link. But it also means a key alone does not say where a gift
 * is, which is why `PackageKey` carries no address and every address comes from a `Place` made here.
 */

/** The sequence number of every input that spends a timed place: anything but 0xffffffff, or the network ignores the lock time and the script fails. */
export const LOCK_SEQUENCE = 0xfffffffe;

/** The length of the lock script: 1 + 4 (the time) + 1 + 1 + 1 + 33 (the key) + 1. One length for every time a link may carry. */
export const LOCK_REDEEM_BYTES = 42;

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

/**
 * The lock script of a timed gift, as bytes. Written twice, by the library and by hand, and returned only when the
 * two agree: an address is made from the hash of these bytes, and one byte off is an address nobody can spend from.
 */
export function redeemScript(pk: Uint8Array, opensAt: number): Uint8Array {
    if (!(pk instanceof Uint8Array) || pk.length !== 33 || (pk[0] !== 2 && pk[0] !== 3)) throw new Error('Not a compressed public key');
    if (!isLockTime(opensAt)) throw new Error('Invalid lock time');
    const built = Script.fromOps([pushNumberOp(opensAt), OP_CHECKLOCKTIMEVERIFY, OP_DROP, pushBytesOp(pk), OP_CHECKSIG]).bytecode;
    // By hand: a script number is little-endian, and within the limits it is four bytes with the top bit clear.
    const t = opensAt;
    const want = new Uint8Array([4, t % 256, Math.floor(t / 0x100) % 256, Math.floor(t / 0x10000) % 256, Math.floor(t / 0x1000000) % 256, 0xb1, 0x75, 33, ...pk, 0xac]);
    if (want.length !== LOCK_REDEEM_BYTES || !sameBytes(built, want)) throw new Error('The lock script is not what was meant');
    return want;
}

/** The plain place of a key: its P2PKH address, where every gift without a lock time is. */
export function plainPlace(key: PackageKey): Place {
    const hash = shaRmd160(key.pk);
    return { address: Address.p2pkh(hash).toString(), hash, script: `76a914${toHex(hash)}88ac` };
}

/** The place of a timed gift: the P2SH address of the lock script for this key and this time. */
export function lockedPlace(key: PackageKey, opensAt: number): Place {
    const redeem = redeemScript(key.pk, opensAt);
    const hash = shaRmd160(redeem);
    return { address: Address.p2sh(hash).toString(), hash, script: `a914${toHex(hash)}87`, redeem, opensAt };
}

/** Where the gift of this link and this key is: the timed place when the link carries a time, else the plain one. */
export function placeOf(link: Pick<PackageLink, 'opensAt'>, key: PackageKey): Place {
    return link.opensAt === undefined ? plainPlace(key) : lockedPlace(key, link.opensAt);
}

/**
 * The place a link names by its hash alone (`spot`, `spots`): a public key hash in a plain link, a script hash in a
 * timed one. Good for looking at the gift and for holding an answer's own place against it; it cannot be spent
 * from, since the script behind a timed hash is not known until the key is.
 */
export function placeOfHash(link: Pick<PackageLink, 'opensAt'>, hash: Uint8Array): Place {
    if (!(hash instanceof Uint8Array) || hash.length !== 20) throw new Error('A place hash is 20 bytes');
    if (link.opensAt === undefined) return { address: Address.p2pkh(hash).toString(), hash, script: `76a914${toHex(hash)}88ac` };
    if (!isLockTime(link.opensAt)) throw new Error('Invalid lock time');
    return { address: Address.p2sh(hash).toString(), hash, script: `a914${toHex(hash)}87`, opensAt: link.opensAt };
}

/**
 * Is this a place a gift can be put at and taken from again: every part saying the same as the others? A plain
 * place: an address, its hash and its script, and nothing of a lock. A timed place: the lock script in the one
 * shape this page writes, holding the place's own time; its hash; and the address and script of that hash. A place
 * known by its hash alone is not one: its money could not be spent from what is known here. Never throws.
 */
export function isSoundPlace(place: Place): boolean {
    try {
        if (!(place.hash instanceof Uint8Array) || place.hash.length !== 20) return false;
        const h = toHex(place.hash);
        if (place.opensAt === undefined && place.redeem === undefined) return place.address === Address.p2pkh(place.hash).toString() && place.script === `76a914${h}88ac`;
        const r = place.redeem;
        if (r === undefined || !isLockTime(place.opensAt) || r.length !== LOCK_REDEEM_BYTES) return false;
        // The same script, written again from its own key and the place's time.
        return sameBytes(redeemScript(r.subarray(8, 41), place.opensAt), r) && sameBytes(shaRmd160(r), place.hash) && place.address === Address.p2sh(place.hash).toString() && place.script === `a914${h}87`;
    } catch {
        return false;
    }
}

/** Do two places name the same thing in every part: address, hash, script, lock script and time? */
export function samePlace(a: Place, b: Place): boolean {
    return (
        a.address === b.address &&
        sameBytes(a.hash, b.hash) &&
        a.script === b.script &&
        a.opensAt === b.opensAt &&
        (a.redeem === undefined ? b.redeem === undefined : b.redeem !== undefined && sameBytes(a.redeem, b.redeem))
    );
}

/** Signs an input that spends the lock script: Schnorr, ALL|FORKID, over the script itself; the unlocking script is `<signature> <lock script>`. */
function lockSignatory(sk: Uint8Array, redeem: Uint8Array): Signatory {
    return (ecc, input) => {
        const preimage = input.sigHashPreimage(ALL_BIP143);
        const sig = flagSignature(ecc.schnorrSign(sk, sha256d(preimage.bytes)), ALL_BIP143);
        return Script.fromOps([pushBytesOp(sig), pushBytesOp(redeem)]);
    };
}

/** A P2PKH input signed with Schnorr: outpoint 36 + script length 1 + (1 + 65 signature + 1 + 33 key) + sequence 4. */
export const P2PKH_INPUT_BYTES = 36 + 1 + 100 + 4;

/** An input that spends a lock script of `redeemBytes` bytes: the key gives way to the script (one length byte: the script is under 76 bytes). */
export function lockedInputBytes(redeemBytes: number): number {
    if (!Number.isInteger(redeemBytes) || redeemBytes < 1 || redeemBytes > 75) throw new Error('Unexpected lock script length');
    return 36 + 1 + (1 + 65 + 1 + redeemBytes) + 4;
}

/** How one input of a place is spent: what a sweep builder needs, and nothing a screen does. */
export interface Spend {
    /** The serialised size of one signed input. */
    readonly inputBytes: number;
    /** What the signature of an input is made over, for a coin of `sats`. */
    signData(sats: bigint): { sats: bigint; outputScript?: Script; redeemScript?: Script };
    readonly signatory: Signatory;
    /** The sequence number of every input. Absent for a plain place: the library's own (final) is used, as ever. */
    readonly sequence?: number;
    /** The transaction's lock time. Absent for a plain place: none. */
    readonly locktime?: number;
    /** The output scripts a sweep must never pay: this place itself, and the plain address of the same key. */
    readonly own: readonly Uint8Array[];
}

/**
 * How to spend from `place` with `key`, after holding the two against each other. Throws when they do not belong
 * together (another key's place, a time that is not the script's, a hash that is not the script's): then nothing is
 * signed. A place known by its hash alone (`placeOfHash`) is refused too.
 */
export function spendOf(key: PackageKey, place: Place): Spend {
    const pkh = shaRmd160(key.pk);
    const plainScript = Script.p2pkh(pkh);
    if (place.opensAt === undefined && place.redeem === undefined) {
        if (!samePlace(place, plainPlace(key))) throw new Error('The place is not this key\'s');
        return {
            inputBytes: P2PKH_INPUT_BYTES,
            signData: sats => ({ sats, outputScript: plainScript }),
            signatory: P2PKHSignatory(key.sk, key.pk, ALL_BIP143),
            own: [plainScript.bytecode],
        };
    }
    if (place.opensAt === undefined || place.redeem === undefined) throw new Error('A timed place needs its script and its time');
    // Made again from the key and the time, and held against what was handed in, byte for byte.
    const meant = lockedPlace(key, place.opensAt);
    if (!samePlace(place, meant) || !sameBytes(shaRmd160(place.redeem), place.hash)) throw new Error('The place is not this key\'s');
    const redeem = new Script(meant.redeem!);
    return {
        inputBytes: lockedInputBytes(meant.redeem!.length),
        signData: sats => ({ sats, redeemScript: redeem }),
        signatory: lockSignatory(key.sk, meant.redeem!),
        sequence: LOCK_SEQUENCE,
        locktime: place.opensAt,
        own: [Script.p2sh(meant.hash).bytecode, plainScript.bytecode],
    };
}

/**
 * Is a lock time past by the chain's clock? `times`: the time stamps of the newest eleven blocks. The network takes
 * a transaction locked until `opensAt` only when the median of those eleven is greater. False when the stamps are
 * not eleven sound numbers: "not known" is never "open".
 */
export function isOpen(times: readonly number[], opensAt: number): boolean {
    if (!soundTimes(times)) return false;
    return [...times].sort((a, b) => a - b)[5]! > opensAt;
}

/**
 * How many more blocks are needed, at the least, before a lock time is past: the smallest `k` such that `k` new
 * blocks, all stamped later than `opensAt`, together with the stamps later than `opensAt` among the newest
 * `11 - k` of today's, make six (a median of eleven is past a time when six of them are). 0 when it is open now.
 * It is a floor, not a forecast: a new block stamped at or before the time adds nothing.
 * `times` oldest first, as `ChainTime.times`. Null when the stamps are not eleven sound numbers.
 */
export function blocksNeeded(times: readonly number[], opensAt: number): number | null {
    if (!soundTimes(times)) return null;
    for (let k = 0; k < 6; k++) {
        // The oldest `k` of today's eleven will have left the window by then.
        if (k + times.slice(k).filter(s => s > opensAt).length >= 6) return k;
    }
    return 6;
}

function soundTimes(times: readonly number[]): boolean {
    return Array.isArray(times) && times.length === 11 && times.every(s => Number.isSafeInteger(s) && s > 0);
}

/** The usual gap between blocks, in seconds. */
const BLOCK_SECONDS = 600;

/**
 * About which block a timed gift opens at, said beside the time and never instead of it: the blocks still to come
 * before the lock time at one every ten minutes, and the six the median then needs. Recomputed from each new tip.
 */
export function opensAroundBlock(tipHeight: number, tipTime: number, opensAt: number): number {
    return tipHeight + Math.ceil(Math.max(0, opensAt - tipTime) / BLOCK_SECONDS) + 6;
}
