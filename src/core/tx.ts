import { parseEcashAddress } from './address';
export { parseEcashAddress };
import {
    OP_RETURN,
    Script,
    Tx,
    TxBuilder,
    calcTxFee,
    pushBytesOp,
    shaRmd160,
    strToBytes,
} from 'ecash-lib';
import { DUST_SATS, FEE_PER_KB, MAX_SWEEP_INPUTS } from './limits';
import { getEcc } from './keys';
import { LOCK_REDEEM_BYTES, LOCK_SEQUENCE, P2PKH_INPUT_BYTES, lockedInputBytes, spendOf } from './lock';
import { SweepError } from './types';
import type { Coin, PackageKey, Place, Sweep, SweepMarker } from './types';

const TXID_RE = /^[0-9a-f]{64}$/;


/** True for a valid `ecash:` P2PKH or P2SH address (prefix optional). False for `etoken:` and anything else. */
export function isValidDestination(address: string): boolean {
    return parseEcashAddress(address) !== null;
}

/**
 * `OP_RETURN <"EGIF"> <0x00 action>`; 0x01 = taken home, 0x02 = re-keyed.
 *
 * The page itself takes a gift home with no marker: the transaction into a recipient's wallet says nothing of where
 * the money came from, and the only "EGIF" the page writes on the chain is the payment for a wrapper (`stamp.ts`).
 */
export function markerScript(marker: 'home' | 'rekey'): Script {
    return Script.fromOps([OP_RETURN, pushBytesOp(strToBytes('EGIF')), pushBytesOp(new Uint8Array([0x00, marker === 'home' ? 0x01 : 0x02]))]);
}

function varSize(n: number): number {
    return n < 0xfd ? 1 : n <= 0xffff ? 3 : 5;
}

/** What each input of a timed gift adds to that: its lock script goes where the key was. */
const TIMED_INPUT_EXTRA = lockedInputBytes(LOCK_REDEEM_BYTES) - P2PKH_INPUT_BYTES;

function outputBytes(script: Script): number {
    return 8 + varSize(script.bytecode.length) + script.bytecode.length;
}

/**
 * Exact size of the sweep. Schnorr signatures are always 64 bytes (+1 sighash
 * byte), so the signed size is known before signing; the result is checked
 * against the real serialization afterwards.
 */
function sweepSize(nInputs: number, outputs: readonly Script[], inputBytes: number = P2PKH_INPUT_BYTES): number {
    let size = 4 + varSize(nInputs) + nInputs * inputBytes + varSize(outputs.length) + 4;
    for (const s of outputs) size += outputBytes(s);
    return size;
}

/**
 * What taking a gift home costs when the gift sits in ONE coin (one funding
 * transaction, the usual case): one input, one output, no marker. Said to the
 * giver before the gift exists; a gift funded in several coins, or carrying a
 * token, costs more, and the real fee is always read from the signed transaction.
 *
 * `withToken`: the gift will also carry one token coin. Then the sweep has
 * two inputs and a token SEND: at most 428 bytes for ALP (measured with the marker it used to carry; a little less
 * without), 424 for SLP and NFTs (both
 * measured: ALP by `tokenTx.test.ts`, SLP on the real network, 12 Nov 2026).
 * The larger is said, so the recipient is never short.
 *
 * `timed`: the gift has a lock time. Each of its inputs carries the lock script instead of the key, nine bytes
 * more: 194 sats for the one coin, and 446 with a token (two inputs; measured by `tokenTx.test.ts`).
 */
export function takeFeeEstimate(withToken = false, timed = false): bigint {
    if (withToken) return TOKEN_TAKE_FEE_SATS + (timed ? BigInt(2 * TIMED_INPUT_EXTRA) : 0n);
    return calcTxFee(sweepSize(1, [Script.p2pkh(new Uint8Array(20))], P2PKH_INPUT_BYTES + (timed ? TIMED_INPUT_EXTRA : 0)), FEE_PER_KB);
}
const TOKEN_TAKE_FEE_SATS = 428n;

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

/**
 * Does a signed sweep carry what its place needs? A timed place: the transaction's lock time is the place's time,
 * every input has the sequence number that keeps the lock time in force, every unlocking script ends with the lock
 * script, and that script hashes to the place. A plain place: no lock time, and every input final, as ever.
 * One of these wrong and the network would refuse the transaction for good, so it is refused here first.
 * Asked of the transaction as read back from its signed bytes, not of what the builder was told.
 */
export function lockIsSet(tx: { readonly locktime: number; readonly inputs: readonly { readonly sequence?: number; readonly script?: Script }[] }, place: Place): boolean {
    const FINAL = 0xffffffff;
    if (place.opensAt === undefined || place.redeem === undefined) {
        return place.opensAt === undefined && place.redeem === undefined && tx.locktime === 0 && tx.inputs.every(i => (i.sequence ?? FINAL) === FINAL);
    }
    const redeem = place.redeem;
    return (
        tx.locktime === place.opensAt &&
        redeem.length === LOCK_REDEEM_BYTES &&
        sameBytes(shaRmd160(redeem), place.hash) &&
        tx.inputs.every(i => {
            const sig = i.script?.bytecode;
            // `<65-byte signature> <lock script>`, each behind its one length byte.
            return i.sequence === LOCK_SEQUENCE && sig !== undefined && sig.length === 1 + 65 + 1 + redeem.length && sig[0] === 65 && sig[66] === redeem.length && sameBytes(sig.subarray(67), redeem);
        })
    );
}

/**
 * Sign one transaction moving the non-token coins to `to`. Throws
 * `SweepError`; never signs a tx whose destination output would be under dust.
 *
 * Token coins are left where they are and never spent: spending one as fuel
 * would burn the token. Anyone can send token dust to a public package
 * address, so their presence must not freeze the XEC.
 *
 * At most `MAX_SWEEP_INPUTS` coins go into one sweep (the largest, ties by
 * txid then outIdx, so the choice is deterministic); `leftCoins` says how many
 * spendable coins remain for another round.
 *
 * The destination gets a FIXED amount (balance - fee) computed here, never a
 * TxBuilder "leftover" output: the builder silently drops a leftover under
 * dust and burns the whole balance as fee.
 *
 * `place` is where the coins are (`lock.ts`). From a timed place the transaction carries the lock time and every
 * input the sequence number the lock needs; the network refuses it until the chain's clock has passed that time,
 * and the same bytes are good from then on.
 */
export function buildSweep(p: { key: PackageKey; place: Place; coins: readonly Coin[]; to: string; marker: SweepMarker }): Sweep {
    const { key, place, coins, to, marker } = p;
    const dest = parseEcashAddress(to);
    if (dest === null) throw new SweepError('bad-address', 'The destination is not a valid ecash: address');
    const ecc = getEcc();
    if (!sameBytes(ecc.derivePubkey(key.sk), key.pk)) throw new Error('Inconsistent package key');
    // Throws unless the place is this key's own, in every byte.
    const spend = spendOf(key, place);
    const destScript = dest.type === 'p2pkh' ? Script.p2pkh(dest.hash) : Script.p2sh(dest.hash);
    // To the package itself is not "home": the money would still sit under the link's key. For a timed gift that is
    // its locked address and also the plain address of the same key.
    if (spend.own.some(own => sameBytes(own, destScript.bytecode))) throw new SweepError('bad-address', 'The destination is the package itself');
    const xecCoins = coins.filter(c => c.token !== true);
    if (xecCoins.length === 0) throw new SweepError('nothing', 'The package holds no XEC to take');

    const seen = new Set<string>();
    for (const c of coins) {
        if (typeof c.txid !== 'string' || !TXID_RE.test(c.txid)) throw new Error('Malformed coin');
        if (!Number.isInteger(c.outIdx) || c.outIdx < 0 || c.outIdx > 0xffffffff) throw new Error('Malformed coin');
        if (typeof c.sats !== 'bigint' || c.sats <= 0n) throw new Error('Malformed coin');
        const op = `${c.txid}:${c.outIdx}`;
        if (seen.has(op)) throw new Error('Duplicate coin');
        seen.add(op);
    }

    const byOutpoint = (a: Coin, b: Coin): number => (a.txid < b.txid ? -1 : a.txid > b.txid ? 1 : a.outIdx - b.outIdx);
    const chosen =
        xecCoins.length <= MAX_SWEEP_INPUTS
            ? xecCoins
            : [...xecCoins].sort((a, b) => (a.sats > b.sats ? -1 : a.sats < b.sats ? 1 : byOutpoint(a, b))).slice(0, MAX_SWEEP_INPUTS);
    const leftCoins = xecCoins.length - chosen.length;
    const sorted = [...chosen].sort(byOutpoint);
    const inputSats = sorted.reduce((s, c) => s + c.sats, 0n);
    const outScripts = marker === null ? [destScript] : [markerScript(marker), destScript];

    const size = sweepSize(sorted.length, outScripts, spend.inputBytes);
    const fee = calcTxFee(size, FEE_PER_KB);
    const sentSats = inputSats - fee;
    if (sentSats < DUST_SATS) {
        throw new SweepError('dust', 'After the fee, less than the dust limit would arrive');
    }

    const builder = new TxBuilder({
        inputs: sorted.map(c => ({
            input: { prevOut: { txid: c.txid, outIdx: c.outIdx }, signData: spend.signData(c.sats), ...(spend.sequence === undefined ? {} : { sequence: spend.sequence }) },
            signatory: spend.signatory,
        })),
        outputs: [
            ...(marker === null ? [] : [{ sats: 0n, script: outScripts[0]! }]),
            { sats: sentSats, script: destScript },
        ],
        ...(spend.locktime === undefined ? {} : { locktime: spend.locktime }),
    });
    const tx = builder.sign({ ecc });

    // Check the signed tx against what we meant to sign; on any mismatch the
    // tx is dropped here and never leaves this function.
    const raw = tx.ser();
    const destOutputs = tx.outputs.filter(o => sameBytes(o.script.bytecode, destScript.bytecode));
    const outSum = tx.outputs.reduce((s, o) => s + o.sats, 0n);
    const realFee = inputSats - outSum;
    const tokenOutpoints = new Set(coins.filter(c => c.token === true).map(c => `${c.txid}:${c.outIdx}`));
    const ok =
        sorted.every(c => !tokenOutpoints.has(`${c.txid}:${c.outIdx}`)) &&
        raw.length === size &&
        lockIsSet(Tx.deser(raw), place) &&
        tx.inputs.length === sorted.length &&
        tx.outputs.length === outScripts.length &&
        destOutputs.length === 1 &&
        destOutputs[0]!.sats === sentSats &&
        sentSats >= DUST_SATS &&
        realFee === fee &&
        realFee >= calcTxFee(raw.length, FEE_PER_KB) &&
        realFee <= 2n * BigInt(raw.length) &&
        tx.outputs.every(o => sameBytes(o.script.bytecode, destScript.bytecode) || (o.sats === 0n && o.script.bytecode[0] === OP_RETURN));
    if (!ok) throw new SweepError('dust', 'The signed transaction failed its own checks');

    return {
        raw,
        txid: tx.txid(),
        feeSats: realFee,
        sentSats,
        spent: sorted.map(c => ({ txid: c.txid, outIdx: c.outIdx })),
        leftCoins,
    };
}
