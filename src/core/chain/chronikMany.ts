import { ChronikClient } from 'chronik-client';
import { parseEcashAddress } from '../address';
import type { ManyReader } from '../takeAll';
import { ChainError } from '../types';
import type { Coin } from '../types';
import { readCoinToken, type ChronikUtxoLike } from './chronik';
import { CHRONIK_HOSTS } from './hosts';

/*
 * What a big link's take asks of chronik beyond `Chain` (`core/takeAll.ts`): many places in one question. In a file of
 * its own, fetched only with the giver's take: a receiver's page never carries it. Its own client over the same hosts, which moves to the next host when one fails.
 */

/** The slice of chronik-client used here, so tests can hand in a fake. */
export interface ChronikManyLike {
    batchUtxos?(scripts: { scriptType: 'p2pkh' | 'p2sh'; payload: string }[]): Promise<readonly { readonly script: { readonly scriptType: string; readonly payload: string }; readonly utxos: { readonly utxos: readonly ChronikUtxoLike[] } }[]>;
}

/** How long one question may take: a batch of 500 places is a larger answer than one place's. */
const WAIT_MS = 20_000;

function timed<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new ChainError('offline', 'No node answered in time')), WAIT_MS);
        p.then(
            v => {
                clearTimeout(timer);
                resolve(v);
            },
            e => {
                clearTimeout(timer);
                reject(e);
            },
        );
    });
}

const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

/** A coin as `chronik.ts` reads one. */
function coinOf(u: ChronikUtxoLike): Coin {
    const tokenInfo = readCoinToken(u.token);
    return {
        txid: u.outpoint.txid,
        outIdx: u.outpoint.outIdx,
        sats: u.sats,
        token: u.token !== undefined && u.token !== null,
        ...(tokenInfo === undefined ? {} : { tokenInfo }),
        final: u.isFinal === true,
        ...(typeof u.blockHeight === 'number' && u.blockHeight >= 0 ? { height: u.blockHeight } : {}),
    };
}

/** The reader over chronik. `client`: for tests; the page's own is made on first use. */
export function chronikMany(client?: ChronikManyLike): ManyReader {
    let c = client;
    const get = (): ChronikManyLike => (c ??= new ChronikClient([...CHRONIK_HOSTS]) as unknown as ChronikManyLike);
    return {
        async readMany(addresses) {
            const refs = addresses.map(a => {
                const p = parseEcashAddress(a);
                if (p === null) throw new ChainError('rejected', 'Not a package address');
                return { scriptType: p.type, payload: hex(p.hash) };
            });
            const node = get();
            if (typeof node.batchUtxos !== 'function') throw new ChainError('rejected', 'This client cannot read several places at once');
            let rows: Awaited<ReturnType<NonNullable<ChronikManyLike['batchUtxos']>>>;
            try {
                rows = await timed(node.batchUtxos(refs));
            } catch (e) {
                throw e instanceof ChainError ? e : new ChainError('offline', 'No node read the places');
            }
            // Row for row the places asked, each naming its own: anything else is not taken for an answer.
            if (!Array.isArray(rows) || rows.length !== refs.length) throw new ChainError('rejected', 'The answer does not match the question');
            return rows.map((row, i) => {
                const ref = refs[i]!;
                if (row?.script?.scriptType !== ref.scriptType || String(row.script.payload).toLowerCase() !== ref.payload || !Array.isArray(row.utxos?.utxos)) {
                    throw new ChainError('rejected', 'The answer does not match the question');
                }
                return row.utxos.utxos.map(coinOf);
            });
        },
    };
}
