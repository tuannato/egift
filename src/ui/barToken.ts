/*
 * Stage 1 of the status bar's token line: whose token is at a gift, and what it calls itself.
 *
 * It runs after the first paint, never delays the XEC state, and is given four seconds in all. Nothing about a token
 * is shown until it is found to be the giver's (anyone can send a token to a gift's address); a name that looks like
 * money is never shown, only the token's id. What it finds is kept in memory by the gift's address and the coins it
 * held, so that the gift's own screen, when it is opened, reuses the answers instead of asking again. The cache is
 * cleared with the screen (`forgetBarTokens`).
 */
import { formatAtoms, giftTokens } from '../core';
import type { Chain, Coin, GiftToken, PackageState, Place, TokenMeta } from '../core';
import { getLang } from '../i18n';
import { compactAtoms } from './statusBar';
import type { BarToken } from './statusBar';
import { cutTokenText, looksLikeXec, shortTokenId } from './tokens';

/** The longest name or ticker the bar shows. */
const LABEL_MAX = 12;
/** All of stage 1, from its start. */
export const STAGE1_MS = 4000;

const found = new Map<string, Promise<GiftToken[]>>();
const metas = new Map<string, Promise<TokenMeta | null>>();
const details = new Map<string, Promise<unknown>>();

export function forgetBarTokens(): void {
    found.clear();
    metas.clear();
    details.clear();
}

/**
 * Every coin of a state, as the origin check sees it. All of them, not only the token coins: whose token it is
 * depends on the XEC coins too (the oldest funding, fundings of the same age, other hands), so a stranger's XEC
 * arriving, or a funding reaching a block, must ask again.
 */
export const coinSig = (coins: readonly Coin[]): string =>
    coins
        .map(c => `${c.txid}:${c.outIdx}:${c.final}:${c.height ?? ''}`)
        .sort()
        .join(',');

/**
 * The tokens at a package, with their origin (`giftTokens`), asked once for the same address and coins. A shared
 * link's gifts are funded by one transaction: the transactions looked at are remembered by id, so they are read once.
 */
export function cachedGiftTokens(chain: Chain, coins: readonly Coin[], place: Place): Promise<GiftToken[]> {
    const key = `${place.address}|${coinSig(coins)}`;
    const known = found.get(key);
    if (known) return known;
    const detail = chain.detail;
    const memo: Pick<Chain, 'detail' | 'everSpent'> = {
        everSpent: chain.everSpent,
        ...(detail === undefined
            ? {}
            : {
                  detail: (txid: string) => {
                      let p = details.get(txid) as ReturnType<NonNullable<Chain['detail']>> | undefined;
                      if (!p) {
                          p = detail.call(chain, txid);
                          details.set(txid, p);
                          // Neither a failure nor "not known yet" is remembered: the node may know it a moment later.
                          const drop = (): void => void details.delete(txid);
                          p.then(tx => (tx === null ? drop() : undefined), drop);
                      }
                      return p;
                  },
              }),
    };
    const p = giftTokens({ chain: memo, coins, place });
    found.set(key, p);
    p.catch(() => found.delete(key));
    return p;
}

/** A token's own name, asked once. Null when the chain does not know it or cannot say. */
export function cachedMeta(chain: Chain, tokenId: string): Promise<TokenMeta | null> {
    const known = metas.get(tokenId);
    if (known) return known;
    const p = Promise.resolve()
        .then(() => chain.tokenMeta?.(tokenId) ?? null)
        .catch(() => null);
    metas.set(tokenId, p);
    // Only a name is remembered: no answer (or a failure) is asked again next time.
    void p.then(m => (m === null ? metas.delete(tokenId) : undefined));
    return p;
}

/**
 * The giver's token over the gifts given (the gifts that are still there), summed: null when none of them holds one,
 * when it cannot be found out in time, or when the token is not the giver's.
 */
export async function barToken(chain: Chain, parts: readonly { readonly place: Place; readonly state: PackageState }[]): Promise<BarToken | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>(res => {
        timer = setTimeout(() => res(null), STAGE1_MS);
    });
    const work = (async (): Promise<BarToken | null> => {
        let id: string | undefined;
        let kind: GiftToken['kind'] = 'alp';
        let atoms = 0n;
        for (const { place, state } of parts) {
            if (state.kind !== 'funded' || !state.hasToken) continue;
            const mine = (await cachedGiftTokens(chain, state.coins, place)).filter(x => x.origin === 'giver');
            // One token for the whole bar: the first the giver's gifts hold, and only that one is counted.
            const pick = id === undefined ? mine[0] : mine.find(x => x.tokenId === id);
            if (!pick) continue;
            id = pick.tokenId;
            kind = pick.kind;
            atoms += pick.atoms;
        }
        if (id === undefined) return null;
        const meta = await cachedMeta(chain, id);
        const nft = kind === 'nft';
        const short = shortTokenId(id);
        const name = meta !== null && !looksLikeXec(meta.ticker, true) && !looksLikeXec(meta.name) ? cutTokenText(meta.ticker.trim() !== '' ? meta.ticker : meta.name, LABEL_MAX) : null;
        // The amount only where the token's decimals are known: atoms alone could read 100 times too much. It is the
        // chain's own count, so it is shown also beside a name that is not (only the name is the issuer's word).
        const amount = nft || meta === null ? '' : compactAtoms(formatAtoms(atoms, meta.decimals, getLang()), atoms, meta.decimals);
        return { tokenId: id, nft, amount, label: name === '' ? null : name, short };
    })();
    work.catch(() => {});
    try {
        return await Promise.race([work, late]);
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}
