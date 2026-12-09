/*
 * What a big link's take asks of chronik beyond `Chain` (`chronikMany.ts`), against a fake client: places read in
 * one question, taken only when the answer matches the question row for row.
 */
import { describe, expect, it } from 'vitest';
import { plainGift } from '../testkit';
import { ChainError } from '../types';
import type { ChronikUtxoLike } from './chronik';
import { chronikMany, type ChronikManyLike } from './chronikMany';

const a = plainGift(new Uint8Array(16).fill(1));
const b = plainGift(new Uint8Array(16).fill(2));
const hex = (u: Uint8Array): string => [...u].map(x => x.toString(16).padStart(2, '0')).join('');
const T1 = '1'.repeat(64);
const utxo = (txid: string, outIdx: number, sats: bigint, over: Partial<ChronikUtxoLike> = {}): ChronikUtxoLike => ({ outpoint: { txid, outIdx }, sats, isFinal: true, blockHeight: 900_000, ...over });

function client(rows: (scripts: { scriptType: string; payload: string }[]) => unknown): ChronikManyLike {
    return { batchUtxos: async scripts => rows(scripts) as never };
}

describe('chronikMany', () => {
    it('reads several places in one question, coins as the page reads them', async () => {
        const token = { tokenId: 'ab'.repeat(32), tokenType: { protocol: 'ALP', type: 'ALP_TOKEN_TYPE_STANDARD' }, atoms: 7n, isMintBaton: false };
        let asked: { scriptType: string; payload: string }[] = [];
        const r = chronikMany(
            client(s => {
                asked = s;
                return [
                    { script: s[0], utxos: { utxos: [utxo(T1, 0, 1000n), utxo(T1, 1, 546n, { token, isFinal: false, blockHeight: -1 })] } },
                    { script: s[1], utxos: { utxos: [] } },
                ];
            }),
        );
        const coins = await r.readMany!([a.address, b.address]);
        expect(asked).toEqual([
            { scriptType: 'p2pkh', payload: hex(a.pkh) },
            { scriptType: 'p2pkh', payload: hex(b.pkh) },
        ]);
        expect(coins[0]).toEqual([
            { txid: T1, outIdx: 0, sats: 1000n, token: false, final: true, height: 900_000 },
            { txid: T1, outIdx: 1, sats: 546n, token: true, tokenInfo: { tokenId: 'ab'.repeat(32), kind: 'alp', atoms: 7n, baton: false }, final: false },
        ]);
        expect(coins[1]).toEqual([]);
    });

    it('takes no answer that does not match the question row for row', async () => {
        const short = chronikMany(client(s => [{ script: s[0], utxos: { utxos: [] } }]));
        await expect(short.readMany!([a.address, b.address])).rejects.toBeInstanceOf(ChainError);
        const swapped = chronikMany(client(s => [s[1], s[0]].map(script => ({ script, utxos: { utxos: [] } }))));
        await expect(swapped.readMany!([a.address, b.address])).rejects.toBeInstanceOf(ChainError);
        const failing = chronikMany(client(() => Promise.reject(new Error('404'))));
        await expect(failing.readMany!([a.address])).rejects.toBeInstanceOf(ChainError);
        const none = chronikMany({});
        await expect(none.readMany!([a.address])).rejects.toBeInstanceOf(ChainError);
        await expect(chronikMany(client(() => [])).readMany!(['ecash:nope'])).rejects.toBeInstanceOf(ChainError);
    });
});
