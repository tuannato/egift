import { getEcc } from '../keys';
import { b64urlEncode } from '../link';
import type { PackageKey } from '../types';
import { SIG_BYTES, ownDigest } from './own';
import type { Rule } from './rule';
import type { GuardNew } from './seal';

/*
 * The page's half of `own.ts`: the link's first gift signs the link, with the signing library's own `ecdsaSign`, as
 * it is. Only a giver's page loads this; the server never does (it checks with a library of its own).
 */

/** What a link's first gift says for it, as it travels: its public key and its signature, in base64url. */
export interface Own {
    readonly pub: string;
    readonly sig: string;
}

/**
 * A DER signature (`30 L 02 rl r 02 sl s`) as r then s, 32 bytes each. Throws for anything else, and for an r or an
 * s longer than 32 bytes once its leading zeros are dropped.
 */
export function compactOf(der: Uint8Array): Uint8Array {
    if (der[0] !== 0x30 || der[1] !== der.length - 2 || der[2] !== 2) throw new Error('Not a signature');
    const rl = der[3]!;
    if (der[4 + rl] !== 2) throw new Error('Not a signature');
    const sl = der[5 + rl]!;
    if (6 + rl + sl !== der.length) throw new Error('Not a signature');
    const out = new Uint8Array(SIG_BYTES);
    const put = (x: Uint8Array, end: number): void => {
        let from = 0;
        while (from < x.length && x[from] === 0) from++;
        const v = x.subarray(from);
        if (v.length > 32) throw new Error('Not a signature');
        out.set(v, end - v.length);
    };
    put(der.subarray(4, 4 + rl), 32);
    put(der.subarray(6 + rl, 6 + rl + sl), 64);
    return out;
}

/**
 * The first gift's word for a link: `key` is that gift's (`deriveKey(m, 0)`), `body` and `rule` the link as the guard
 * will read them. Checked here with the library before it is given, so that a browser that cannot sign never pays
 * for a link it cannot register. Throws when anything fails.
 */
export function ownOf(key: PackageKey, body: GuardNew, rule: Rule): Own {
    const digest = ownDigest(body.lid, body.kHash, body.pwHash, body.giverHash, rule);
    const ecc = getEcc();
    const der = ecc.ecdsaSign(key.sk, digest);
    ecc.ecdsaVerify(der, digest, key.pk);
    return { pub: b64urlEncode(key.pk), sig: b64urlEncode(compactOf(der)) };
}
