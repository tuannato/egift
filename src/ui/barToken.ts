/*
 * Stage 1 of the status bar's token line: whose token is at a gift, and what it calls itself.
 *
 * It runs after the first paint, never delays the XEC state, and is given four seconds in all. Nothing about a token
 * is shown until it is found to be the giver's (anyone can send a token to a gift's address); a name that looks like
 * money is never shown, only the token's id. What it finds is kept in memory by the gift's address and the coins it
 * held, so that the gift's own screen, when it is opened, reuses the answers instead of asking again. The cache is
 * cleared with the screen (`forgetBarTokens`).
 */
import { formatAtoms, giftTokens, holdings } from '../core';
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
 * Transactions shown to bring the giver's token, by the funding they were proved against and the token's id
 * (`funding|tokenId`). What `giftTokens` proved at one gift holds at another gift of the same funding, so those are
 * summed with no read. Never across fundings: anyone with the link holds every gift's key, and a stranger who funds
 * one gift first passes there with their own token; that must not make it the giver's at the giver's own gifts.
 * Kept by the page, for one link.
 */
export type ProvenTx = Map<string, Set<string>>;

const age = (c: Coin): number => c.height ?? Infinity;
/** A gift's oldest XEC funding, as `giftTokens` takes it; null when there is none, or two tie for oldest. */
function fundingOf(coins: readonly Coin[]): string | null {
    const xec = coins.filter(c => c.token !== true).sort((a, b) => age(a) - age(b));
    const f = xec[0];
    return f === undefined || xec.some(c => c.txid !== f.txid && age(c) === age(f)) ? null : f.txid;
}

/**
 * The giver's token over the gifts given (the gifts that are still there), summed: null when none of them holds one,
 * or when the token is not the giver's; undefined when it could not be found out (in time, `STAGE1_MS`, or at all:
 * the node may not know a funding yet), so it may be asked again. `live`: whether the answer is still wanted; once it is not (or the time is up) no further read is begun.
 *
 * `ok`: see `ProvenTx`. A gift whose coins of the chosen token all came in transactions proved against its own
 * funding is summed from its coins alone; any other goes through `giftTokens`, as the gift's own screen does. A shared link's gifts are funded
 * by one transaction, so a hundred of them cost one proof, not a hundred history reads.
 */
export async function barToken(
    chain: Chain,
    parts: readonly { readonly place: Place; readonly state: PackageState }[],
    ok: ProvenTx = new Map(),
    live: () => boolean = () => true,
): Promise<BarToken | null | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let late = false;
    const out = new Promise<undefined>(res => {
        timer = setTimeout(() => {
            late = true;
            res(undefined);
        }, STAGE1_MS);
    });
    const work = (async (): Promise<BarToken | null | undefined> => {
        let id: string | undefined;
        let kind: GiftToken['kind'] = 'alp';
        let atoms = 0n;
        // Only a gift as the giver left it: all its XEC from the one funding. Any other XEC (a stranger's, or the
        // giver's later) takes the whole check, which asks whose it is, and whether the gift was ever opened.
        const proven = (h: { readonly tokenId: string }, coins: readonly Coin[]): boolean => {
            const f = fundingOf(coins);
            const set = ok.get(`${f}|${h.tokenId}`);
            return (
                set !== undefined &&
                coins.every(c => (c.token === true || c.txid === f) && (c.tokenInfo?.tokenId !== h.tokenId || set.has(c.txid)))
            );
        };
        for (const { place, state } of parts) {
            if (state.kind !== 'funded' || !state.hasToken) continue;
            if (late || !live()) return undefined;
            const held = holdings(state.coins);
            // One token for the whole bar: the first the giver's gifts hold, and only that one is counted. Chosen as
            // `giftTokens` would choose it (the oldest held first): a proven first holding is the giver's first.
            const want = id === undefined ? held[0] : held.find(h => h.tokenId === id);
            if (want === undefined) continue;
            if (proven(want, state.coins)) {
                id = want.tokenId;
                kind = want.kind;
                atoms += want.atoms;
                continue;
            }
            const mine = (await cachedGiftTokens(chain, state.coins, place)).filter(x => x.origin === 'giver');
            // What this gift proved is a fact at every gift its transactions reached: the oldest coin of each of the
            // giver's tokens is the one `giftTokens` checked.
            for (const x of mine) {
                const h = held.find(y => y.tokenId === x.tokenId);
                const f = fundingOf(state.coins);
                if (h && f !== null) ok.set(`${f}|${x.tokenId}`, (ok.get(`${f}|${x.tokenId}`) ?? new Set()).add(h.oldest.txid));
            }
            const pick = id === undefined ? mine[0] : mine.find(x => x.tokenId === id);
            if (!pick) continue;
            id = pick.tokenId;
            kind = pick.kind;
            atoms += pick.atoms;
        }
        if (id === undefined) return null;
        if (late || !live()) return undefined;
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
        return await Promise.race([work, out]);
    } catch {
        return undefined;
    } finally {
        late = true;
        clearTimeout(timer);
    }
}
