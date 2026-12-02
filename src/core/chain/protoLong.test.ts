import { describe, expect, it } from 'vitest';
import * as proto from 'chronik-client/dist/proto/chronik';

/*
 * chronik-client decodes int64/uint64 through protobufjs, which needs a Long
 * implementation. The build pins one copy of `long` (pnpm override); this test
 * proves values above 2^53 still come out exact on the same decode path the
 * app uses (Tx for history/tx lookups, ScriptUtxos for utxos). The bytes are
 * hand-built, so the check does not depend on the encoder's own Long use.
 */

function varint(v: bigint): number[] {
    const out: number[] = [];
    do {
        let b = Number(v & 0x7fn);
        v >>= 7n;
        if (v > 0n) b |= 0x80;
        out.push(b);
    } while (v > 0n);
    return out;
}
const field = (n: number, wire: number) => varint(BigInt((n << 3) | wire));
const num = (n: number, v: bigint) => [...field(n, 0), ...varint(v)];
const sub = (n: number, body: number[]) => [...field(n, 2), ...varint(BigInt(body.length)), ...body];

const BIG_SATS = 9_007_199_254_740_993n; // 2^53 + 1: not representable as a double
const MAX_I64 = 9_223_372_036_854_775_807n;
const BIG_ATOMS = 18_446_744_073_709_551_615n; // max uint64
const ATOMS_2 = 2n ** 60n + 7n;

// Token { tokenId = 1 (string), atoms = 4 (uint64) }
const token = (atoms: bigint) => [...sub(1, [...new TextEncoder().encode('ab'.repeat(32))]), ...num(4, atoms)];

describe('chronik proto decodes 64-bit values exactly', () => {
    it('Tx outputs: sats and token atoms above 2^53, and a small value', () => {
        // TxOutput { sats = 1 (int64), token = 5 }
        const out1 = [...num(1, BIG_SATS), ...sub(5, token(BIG_ATOMS))];
        const out2 = [...num(1, 546n)];
        const out3 = [...num(1, MAX_I64), ...sub(5, token(ATOMS_2))];
        const bytes = new Uint8Array([...sub(4, out1), ...sub(4, out2), ...sub(4, out3)]);
        const tx = proto.Tx.decode(bytes);
        expect(tx.outputs.map((o) => o.sats)).toEqual([BIG_SATS, 546n, MAX_I64]);
        expect(tx.outputs[0]!.token!.atoms).toBe(BIG_ATOMS);
        expect(tx.outputs[2]!.token!.atoms).toBe(ATOMS_2);
        expect(tx.outputs[1]!.token).toBeUndefined();
    });

    it('ScriptUtxos: sats and token atoms above 2^53, and a small value', () => {
        // ScriptUtxo { sats = 5 (int64), token = 11 }
        const u1 = [...num(5, BIG_SATS), ...sub(11, token(BIG_ATOMS))];
        const u2 = [...num(5, 10_000n)];
        const bytes = new Uint8Array([...sub(2, u1), ...sub(2, u2)]);
        const res = proto.ScriptUtxos.decode(bytes);
        expect(res.utxos.map((u) => u.sats)).toEqual([BIG_SATS, 10_000n]);
        expect(res.utxos[0]!.token!.atoms).toBe(BIG_ATOMS);
        expect(res.utxos[1]!.token).toBeUndefined();
    });
});
