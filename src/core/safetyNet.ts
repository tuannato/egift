import type { TxDetail } from './types';

/*
 * The plain safety-net address of a timed gift, found from its history alone. The giver's device keeps only the gift's
 * lock place (`ui/kept.ts`, `Sent`): its plain address is the P2PKH address of the gift's public key, which no record
 * holds. A take from the lock place reveals that key: its input script ends with the lock script itself
 * (`<T> CHECKLOCKTIMEVERIFY DROP <public key> CHECKSIG`, `core/lock.ts`). Loaded with the giver's board only.
 *
 * Hashing is done here, small and on its own (SHA-256 by the browser, RIPEMD-160 by hand), so that the board does not
 * pull the signing library or a hashing library the heavy piece already holds into a file of its own.
 */

const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
function bytes(h: string): Uint8Array | null {
    if (!/^(?:[0-9a-f]{2})*$/.test(h)) return null;
    const out = new Uint8Array(h.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
    return out;
}

// RIPEMD-160 (Dobbertin, Bosselaers, Preneel), as specified: message word order, rotations and constants per round.
const RL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8, 3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12, 1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2, 4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13];
const RR = [5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12, 6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2, 15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13, 8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14, 12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11];
const SL = [11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8, 7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12, 11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5, 11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12, 9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6];
const SR = [8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6, 9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11, 9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5, 15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8, 8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11];
const KL = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e];
const KR = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0x00000000];
const rol = (x: number, n: number): number => (x << n) | (x >>> (32 - n));
function f(j: number, x: number, y: number, z: number): number {
    if (j < 16) return x ^ y ^ z;
    if (j < 32) return (x & y) | (~x & z);
    if (j < 48) return (x | ~y) ^ z;
    if (j < 64) return (x & z) | (y & ~z);
    return x ^ (y | ~z);
}

/** RIPEMD-160 of `msg`. Exported for tests. */
export function ripemd160(msg: Uint8Array): Uint8Array {
    const len = msg.length;
    const padded = new Uint8Array(Math.ceil((len + 9) / 64) * 64);
    padded.set(msg);
    padded[len] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 8, (len * 8) >>> 0, true);
    dv.setUint32(padded.length - 4, Math.floor(len / 0x20000000), true);
    let h0 = 0x67452301;
    let h1 = 0xefcdab89;
    let h2 = 0x98badcfe;
    let h3 = 0x10325476;
    let h4 = 0xc3d2e1f0;
    const x = new Array<number>(16);
    for (let off = 0; off < padded.length; off += 64) {
        for (let i = 0; i < 16; i++) x[i] = dv.getUint32(off + i * 4, true);
        let al = h0, bl = h1, cl = h2, dl = h3, el = h4;
        let ar = h0, br = h1, cr = h2, dr = h3, er = h4;
        for (let j = 0; j < 80; j++) {
            const r = j >> 4;
            let t = (rol((al + f(j, bl, cl, dl) + x[RL[j]!]! + KL[r]!) | 0, SL[j]!) + el) | 0;
            al = el;
            el = dl;
            dl = rol(cl, 10);
            cl = bl;
            bl = t;
            t = (rol((ar + f(79 - j, br, cr, dr) + x[RR[j]!]! + KR[r]!) | 0, SR[j]!) + er) | 0;
            ar = er;
            er = dr;
            dr = rol(cr, 10);
            cr = br;
            br = t;
        }
        const t = (h1 + cl + dr) | 0;
        h1 = (h2 + dl + er) | 0;
        h2 = (h3 + el + ar) | 0;
        h3 = (h4 + al + br) | 0;
        h4 = (h0 + bl + cr) | 0;
        h0 = t;
    }
    const out = new Uint8Array(20);
    const ov = new DataView(out.buffer);
    [h0, h1, h2, h3, h4].forEach((w, i) => ov.setUint32(i * 4, w >>> 0, true));
    return out;
}

/** RIPEMD-160 of SHA-256: the hash an address spells. */
export async function hash160(data: Uint8Array): Promise<Uint8Array> {
    const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
    return ripemd160(sha);
}

/** The data of the last push of a script, or null when it is not pushes only (or cannot be read). */
function lastPush(script: Uint8Array): Uint8Array | null {
    let i = 0;
    let last: Uint8Array | null = null;
    while (i < script.length) {
        const op = script[i++]!;
        let n: number;
        if (op === 0) n = 0;
        else if (op <= 0x4b) n = op;
        else if (op === 0x4c) n = script[i++] ?? -1;
        else if (op === 0x4d) {
            n = i + 2 <= script.length ? script[i]! | (script[i + 1]! << 8) : -1;
            i += 2;
        } else if (op === 0x4e) {
            n = i + 4 <= script.length ? (script[i]! | (script[i + 1]! << 8) | (script[i + 2]! << 16)) + script[i + 3]! * 0x1000000 : -1;
            i += 4;
        } else return null;
        if (n < 0 || i + n > script.length) return null;
        last = script.slice(i, i + n);
        i += n;
    }
    return last;
}

/**
 * The output script of a timed gift's plain safety-net address (`76a914…88ac`), from its lock place's history; null
 * when no transaction there names the lock script (nothing was ever taken from it, or the node did not give the input
 * scripts). `lock`: the lock place's output script, `a914…87`. The lock script found is held against the lock place's
 * hash and its shape: a node's word alone never names the gift's key.
 */
export async function plainOfTimed(history: readonly TxDetail[], lock: string): Promise<string | null> {
    // A browser without `crypto.subtle` (a page not served over https): no plain address, and the board reads the lock
    // place alone.
    try {
        return await findPlain(history, lock);
    } catch {
        return null;
    }
}

async function findPlain(history: readonly TxDetail[], lock: string): Promise<string | null> {
    const m = /^a914([0-9a-f]{40})87$/.exec(lock);
    if (m === null) return null;
    for (const tx of history) {
        for (const [j, script] of tx.inputs.entries()) {
            if (script !== lock) continue;
            const sig = bytes(tx.unlocks?.[j] ?? '');
            const redeem = sig === null ? null : lastPush(sig);
            // `<4-byte time> CHECKLOCKTIMEVERIFY DROP <33-byte key> CHECKSIG`, the only lock this page writes.
            if (redeem === null || redeem.length !== 42 || redeem[0] !== 4 || redeem[5] !== 0xb1 || redeem[6] !== 0x75 || redeem[7] !== 33 || redeem[41] !== 0xac) continue;
            if (hex(await hash160(redeem)) !== m[1]) continue;
            return `76a914${hex(await hash160(redeem.slice(8, 41)))}88ac`;
        }
    }
    return null;
}
