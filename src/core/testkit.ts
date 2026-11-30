/** Helpers for the tests. Not part of the app: nothing imports this but tests. */
import { parseEcashAddress } from './address';
import { deriveKey } from './keys';
import { plainPlace } from './lock';
import type { PackageKey, Place } from './types';

/**
 * A key with its plain place beside it, and that place's address and hash under the names the tests have always
 * used. A key says nothing of where its gift is (`PackageKey`); most tests are about a plain gift, and this spells
 * "the plain gift of this key" once.
 */
export interface PlainGift extends PackageKey {
    readonly place: Place;
    /** The plain place's address, `ecash:q…`. */
    readonly address: string;
    /** The plain place's hash: HASH160 of the public key. */
    readonly pkh: Uint8Array;
}

/** The plain gift of a key the test already has (from `unlockKey`, say). */
export function plainOf(key: PackageKey): PlainGift {
    const place = plainPlace(key);
    return { sk: key.sk, pk: key.pk, place, address: place.address, pkh: place.hash };
}

/** The plain gift of a secret: `deriveKey`, and where a link without a lock time puts that key's gift. */
export function plainGift(secret: Uint8Array, index = 0): PlainGift {
    return plainOf(deriveKey(secret, index));
}

/**
 * A plain place written from an address alone, for a test that holds a request against an address it has no key
 * for (one a real wallet used), or that hands a funding function something it must refuse. What is not a sound
 * `ecash:q…` address gives a place that does not hold together, which is what such a test wants refused.
 */
export function placeAt(address: string): Place {
    const parsed = parseEcashAddress(address);
    const hash = parsed?.hash ?? new Uint8Array(20);
    const hex = [...hash].map(b => b.toString(16).padStart(2, '0')).join('');
    return { address, hash, script: parsed?.type === 'p2sh' ? `a914${hex}87` : `76a914${hex}88ac` };
}

/** The lock time of the fixed vector: 1 Jan 2027, 00:00:00 UTC. */
export const T_2027 = 1_798_761_600;

const fromHexStr = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], b => parseInt(b, 16));
const hexOf = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const concat = (...parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
};
const le32 = (n: number): Uint8Array => Uint8Array.from([n % 256, Math.floor(n / 0x100) % 256, Math.floor(n / 0x10000) % 256, Math.floor(n / 0x1000000) % 256]);
const le64 = (n: bigint): Uint8Array => Uint8Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(8 * i)) & 0xffn));

/** A raw transaction read by hand, with none of the signing library's own reading: what the tests hold a sweep against. */
export interface ReadTx {
    readonly version: number;
    readonly inputs: readonly { readonly txidLE: Uint8Array; readonly outIdx: number; readonly script: Uint8Array; readonly sequence: number; readonly bytes: number }[];
    readonly outputs: readonly { readonly sats: Uint8Array; readonly script: Uint8Array }[];
    readonly locktime: number;
}

export function readRawTx(raw: Uint8Array): ReadTx {
    let o = 0;
    const take = (n: number): Uint8Array => {
        if (o + n > raw.length) throw new Error('short transaction');
        const s = raw.slice(o, o + n);
        o += n;
        return s;
    };
    const u32 = (): number => {
        const b = take(4);
        return b[0]! + b[1]! * 0x100 + b[2]! * 0x10000 + b[3]! * 0x1000000;
    };
    const count = (): number => {
        const f = take(1)[0]!;
        if (f < 0xfd) return f;
        if (f !== 0xfd) throw new Error('count too large for a test');
        const b = take(2);
        return b[0]! + b[1]! * 0x100;
    };
    const version = u32();
    const inputs = Array.from({ length: count() }, () => {
        const start = o;
        const txidLE = take(32);
        const outIdx = u32();
        const script = take(count());
        const sequence = u32();
        return { txidLE, outIdx, script, sequence, bytes: o - start };
    });
    const outputs = Array.from({ length: count() }, () => ({ sats: take(8), script: take(count()) }));
    const locktime = u32();
    if (o !== raw.length) throw new Error('bytes after the lock time');
    return { version, inputs, outputs, locktime };
}

/** The pushes of an unlocking script made of plain pushes (each 1 to 75 bytes). Throws on anything else. */
export function pushesOf(script: Uint8Array): Uint8Array[] {
    const out: Uint8Array[] = [];
    for (let i = 0; i < script.length; ) {
        const n = script[i]!;
        if (n < 1 || n > 75 || i + 1 + n > script.length) throw new Error('not a plain push');
        out.push(script.slice(i + 1, i + 1 + n));
        i += 1 + n;
    }
    return out;
}

/**
 * The digest an input's signature is made over (BIP143 with the fork id, hash type ALL), written out here from the
 * rule itself with a hash function the signing library does not use. `sha256`: any SHA-256.
 */
export function sighashAll(tx: ReadTx, idx: number, scriptCode: Uint8Array, sats: bigint, sha256: (b: Uint8Array) => Uint8Array, over: { locktime?: number; sequence?: number } = {}): Uint8Array {
    const dsha = (b: Uint8Array): Uint8Array => sha256(sha256(b));
    const seq = (i: number): number => over.sequence ?? tx.inputs[i]!.sequence;
    const prevouts = dsha(concat(...tx.inputs.map(i => concat(i.txidLE, le32(i.outIdx)))));
    const sequences = dsha(concat(...tx.inputs.map((_, i) => le32(seq(i)))));
    const outputs = dsha(concat(...tx.outputs.map(out => concat(out.sats, Uint8Array.from([out.script.length]), out.script))));
    const me = tx.inputs[idx]!;
    return dsha(concat(le32(tx.version), prevouts, sequences, me.txidLE, le32(me.outIdx), Uint8Array.from([scriptCode.length]), scriptCode, le64(sats), le32(seq(idx)), outputs, le32(over.locktime ?? tx.locktime), le32(0x41)));
}

export { fromHexStr as hexToBytes, hexOf as bytesToHex };
