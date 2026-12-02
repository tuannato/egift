/**
 * Golden signed transactions: every kind of transaction the page signs, from fixed keys and fixed coins, held to
 * the exact bytes recorded in `golden.fixture.json`. The fixture was written once from the code as it stood, so any
 * change in the signing code, or in which library files the tests load and how they start, that moves a single byte
 * fails here. It runs in Node through Node's own module cache, not through the bundle: what the build makes of the
 * library is checked by `scripts/budget.mjs` (one copy of ecc.js, started once).
 *
 * Signatures are deterministic (ecash-lib signs Schnorr with an RFC6979-style nonce and takes no randomness), so a
 * whole signed transaction is comparable byte for byte; each case is also built twice to prove that.
 */
import { describe, expect, it } from 'vitest';
import { buildSweep, markerScript } from './tx';
import { buildGiftSweep } from './tokenTx';
import { deriveKey } from './keys';
import { lockedPlace, plainPlace, redeemScript } from './lock';
import { batchStampScript, stampAllScript, stampScript } from './stamp';
import { DUST_SATS } from './limits';
import { T_2027, bytesToHex, plainGift } from './testkit';
import type { Coin, CoinToken, Sweep } from './types';
import fixture from './golden.fixture.json';

const SECRET = Uint8Array.from({ length: 16 }, (_, i) => i * 17 + 3);
const key = deriveKey(SECRET, 0);
const key2 = deriveKey(SECRET, 5);
const to = plainGift(new Uint8Array(16).fill(7)).address;
const toP2sh = lockedPlace(deriveKey(new Uint8Array(16).fill(9)), T_2027).address;
const ALP_ID = 'ab'.repeat(32);
const SLP_ID = 'cd'.repeat(32);
const NFT_ID = 'ef'.repeat(32);

const txidN = (n: number): string => (n * 0x1234567).toString(16).padStart(64, '0');
const xec = (sats: bigint, n: number, outIdx = 0): Coin => ({ txid: txidN(n), outIdx, sats, token: false, final: true });
const tok = (n: number, atoms: bigint, tokenId: string, kind: CoinToken['kind']): Coin => ({
    txid: txidN(n),
    outIdx: 1,
    sats: DUST_SATS,
    token: true,
    final: true,
    tokenInfo: { tokenId, kind, atoms, baton: false },
});

const show = (s: Sweep): string => `${s.txid} ${s.feeSats} ${s.sentSats} ${bytesToHex(s.raw)}`;

function cases(): Record<string, string> {
    const plain = plainPlace(key);
    const timed = lockedPlace(key, T_2027);
    const timed2 = lockedPlace(key2, T_2027 + 3600);
    return {
        'key.0': `${bytesToHex(key.sk)} ${bytesToHex(key.pk)} ${plain.address}`,
        'key.5': `${bytesToHex(key2.sk)} ${bytesToHex(key2.pk)} ${plainPlace(key2).address}`,
        'timed.place': `${timed.address} ${timed.script} ${bytesToHex(redeemScript(key.pk, T_2027))}`,
        'script.marker.home': bytesToHex(markerScript('home').bytecode),
        'script.marker.rekey': bytesToHex(markerScript('rekey').bytecode),
        'script.stamp': bytesToHex(stampScript('ribbon', plain.hash).bytecode),
        'script.batchStamp': bytesToHex(batchStampScript('ribbon', [plain.hash, plainPlace(key2).hash]).bytecode),
        'script.stampAll': bytesToHex(stampAllScript('ribbon').bytecode),
        'sweep.plain.one': show(buildSweep({ key, place: plain, coins: [xec(100_000n, 1)], to, marker: null })),
        'sweep.plain.many.home': show(buildSweep({ key, place: plain, coins: [xec(5_000n, 2), xec(70_000n, 3, 4), xec(1_234_567n, 4)], to, marker: 'home' })),
        'sweep.plain.rekey.p2sh': show(buildSweep({ key, place: plain, coins: [xec(9_999n, 5)], to: toP2sh, marker: 'rekey' })),
        'sweep.plain.leavesTokens': show(buildSweep({ key, place: plain, coins: [xec(50_000n, 6), tok(7, 10n, ALP_ID, 'alp')], to, marker: null })),
        'sweep.timed.one': show(buildSweep({ key, place: timed, coins: [xec(100_000n, 8)], to, marker: null })),
        'sweep.timed.many.home': show(buildSweep({ key, place: timed, coins: [xec(20_000n, 9), xec(30_000n, 10, 2)], to, marker: 'home' })),
        'sweep.timed.key5': show(buildSweep({ key: key2, place: timed2, coins: [xec(777_777n, 11)], to, marker: 'rekey' })),
        'token.alp.plain': show(buildGiftSweep({ key, place: plain, coins: [xec(8_888n, 12), tok(13, 500n, ALP_ID, 'alp')], to, marker: null, tokenId: ALP_ID })),
        'token.alp.plain.many.home': show(
            buildGiftSweep({ key, place: plain, coins: [xec(20_000n, 14), tok(15, 1n, ALP_ID, 'alp'), tok(16, 99n, ALP_ID, 'alp'), tok(17, 5n, SLP_ID, 'slp')], to, marker: 'home', tokenId: ALP_ID }),
        ),
        'token.slp.plain': show(buildGiftSweep({ key, place: plain, coins: [xec(9_000n, 18), tok(19, 42n, SLP_ID, 'slp')], to, marker: null, tokenId: SLP_ID })),
        'token.slp.plain.many.home.p2sh': show(
            buildGiftSweep({ key, place: plain, coins: [xec(9_000n, 20), tok(21, 40n, SLP_ID, 'slp'), tok(22, 2n, SLP_ID, 'slp')], to: toP2sh, marker: 'home', tokenId: SLP_ID }),
        ),
        'token.alp.plain.rekey.p2sh': show(buildGiftSweep({ key, place: plain, coins: [xec(9_000n, 27), tok(28, 3n, ALP_ID, 'alp')], to: toP2sh, marker: 'rekey', tokenId: ALP_ID })),
        'token.nft.plain': show(buildGiftSweep({ key, place: plain, coins: [xec(9_000n, 29), tok(30, 1n, NFT_ID, 'nft')], to, marker: null, tokenId: NFT_ID })),
        'token.alp.timed': show(buildGiftSweep({ key, place: timed, coins: [xec(15_000n, 23), tok(24, 7n, ALP_ID, 'alp')], to, marker: null, tokenId: ALP_ID })),
        'token.slp.timed.home': show(buildGiftSweep({ key, place: timed, coins: [xec(15_000n, 25), tok(26, 8n, SLP_ID, 'slp')], to, marker: 'home', tokenId: SLP_ID })),
    };
}

describe('golden signed transactions', () => {
    it('are deterministic: built twice, byte for byte the same', () => {
        expect(cases()).toEqual(cases());
    });

    it('match the recorded bytes exactly', () => {
        expect(cases()).toEqual(fixture);
    });
});
