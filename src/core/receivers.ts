import { PAST_MAX } from './limits';
import { onlyOwnInputs, sharesOf } from './takes';
import type { Share } from './takes';
import type { PackageState, TxDetail } from './types';

/*
 * Who received the gifts of a package: the rule behind the receivers' board. Pure: it reads only what it is given
 * (a gift's history, or the `takenBy` a read already brought), so it costs no read of its own. Loaded with the board
 * only; the first screen never pulls it in.
 *
 * A gift is "taken" by every transaction that spends from one of its own scripts (a timed gift has two: its lock
 * place and the plain address of the same key, the safety net). What such a take paid, OP_RETURN outputs and change
 * back to the gift left out, is its destinations, per full script: a take paying ONE script is a normal take (this
 * page, or any wallet sweeping alike); one paying several (a hand sweep paying a shop and its own change) is unsure,
 * shown and never ranked. A gift taken in several rounds counts each round to its own destination. A destination
 * that is one of the wallets that paid for the gift is "back to the wallet that paid": shown, never ranked (the giver
 * may pay from another wallet, or give to themselves, so it is never called "taken back by the giver").
 *
 * What a take is credited with is the gift's own money it moved, followed coin by coin: anyone with the link could
 * pay their own money into a gift and take it back out, and only what the wallet that paid put in counts. A coin
 * made at the gift by the paying wallet carries credit equal to its value; a take passes on at most the credit of
 * the coins it spends, to its destinations first, and what is left of it to its change back at the gift, in order.
 * Coins made by anyone else carry none. A stranger's coin never makes an honest take unsure either (or anyone could
 * spoil someone else's take by sending it a crumb). XEC and each token are followed apart.
 *
 * Where a coin's making cannot be followed (its transaction is not in the page, or the paying wallet is not known),
 * the take's credit is unknown: shown apart, never ranked, or a pile of dust pushing the funding off the page would
 * let raw figures rank. A gift paid through a CashFusion has every fused wallet among its payers.
 */

/**
 * One destination of a take. `sats` and `tokens`: what it is credited with (`Take.credit`); `raw`: what the
 * transaction paid it. `payer`: an input script of the transaction that funded the gift.
 */
export interface Receipt extends Share {
    readonly raw: { readonly sats: bigint; readonly tokens: Share['tokens'] };
    readonly payer: boolean;
}

/** One transaction that took (some of) a gift. */
export interface Take {
    readonly txid?: string;
    /** Unix seconds, when known. */
    readonly time?: number;
    /** Its destinations, in output order; at least one. */
    readonly to: readonly Receipt[];
    /**
     * No single receiver can be told: it paid several scripts, or one the node did not name, or it spent coins that
     * were not the gift's along with it (`onlyOwnInputs`: what it paid may not have come from the gift).
     */
    readonly unsure: boolean;
    /**
     * `checked`: credited with the paying wallet's money it moved, followed coin by coin. `unknown`: that could not be
     * followed (a coin made off the page, or the paying wallet not known): `sats` and `tokens` are what it paid, and
     * its rows are never ranked (`flag: 'unverified'`).
     */
    readonly credit: 'checked' | 'unknown';
}

/**
 * Reorder `txs` in place so that each comes after every transaction in the list that made a coin it spends
 * (`prevOuts`), keeping the given order wherever that already holds: each step takes the first transaction whose
 * makers are all placed. A loop (impossible on a real chain) keeps the given order for what remains.
 */
function afterMakers(txs: TxDetail[]): void {
    const ids = new Set(txs.map(t => t.txid).filter((t): t is string => t !== undefined));
    const makersOf = (t: TxDetail): string[] => (t.prevOuts ?? []).flatMap(p => (p !== null && p.txid !== t.txid && ids.has(p.txid) ? [p.txid] : []));
    const left = [...txs];
    const placed = new Set<string>();
    txs.length = 0;
    while (left.length > 0) {
        let k = left.findIndex(t => makersOf(t).every(m => placed.has(m)));
        if (k < 0) k = 0;
        const [t] = left.splice(k, 1);
        txs.push(t!);
        if (t!.txid !== undefined) placed.add(t!.txid);
    }
}

/** `part` of `whole` shared out over `raws` in proportion, the remainder to the first. */
function shareOut(raws: readonly bigint[], part: bigint): bigint[] {
    const total = raws.reduce((s, x) => s + x, 0n);
    if (total === 0n) return raws.map(() => 0n);
    const out = raws.map(x => (x * part) / total);
    out[0] = out[0]! + part - out.reduce((s, x) => s + x, 0n);
    return out;
}

/**
 * A gift's history as `takesOf` reads it: oldest first (see there), what each transaction paid out of the gift
 * (`sharesOf`), and the input scripts of the transaction that funded it, when `whole` lets that be known.
 */
function funded(history: readonly TxDetail[], own: ReadonlySet<string>, whole: boolean, who: string): { txs: TxDetail[]; spends: (ReturnType<typeof sharesOf>)[]; payers: Set<string> } {
    // Cheap guards on `own`: lowercase hex output scripts, at least one (the rule reads nothing else of the gift).
    if (own.size === 0 || [...own].some(s => !/^(?:[0-9a-f]{2})+$/.test(s))) throw new Error(`${who}: own must be the gift's lowercase hex scripts`);
    const seen = new Set<string>();
    const txs: TxDetail[] = [];
    // Oldest first: the given order reversed, then by time where both are known (two histories merged).
    for (const tx of [...history].reverse()) {
        if (tx.txid !== undefined) {
            if (seen.has(tx.txid)) continue;
            seen.add(tx.txid);
        }
        txs.push(tx);
    }
    const rank = (n: number | undefined): number => n ?? Number.POSITIVE_INFINITY;
    const cmp = (x: number, y: number): number => (x < y ? -1 : x > y ? 1 : 0);
    // Stable: equal heights and times keep the given (reversed) order.
    txs.sort((a, b) => cmp(rank(a.height), rank(b.height)) || cmp(rank(a.time), rank(b.time)));
    afterMakers(txs);
    const spends = txs.map(tx => sharesOf(tx, own));
    // The funding: the oldest transaction that put an XEC coin at the gift; else the oldest that put anything there.
    const paysOwn = (tx: TxDetail): boolean => tx.outputs.some(o => own.has(o.script) && o.token === undefined && o.sats > 0n);
    const fundingAt = whole ? (() => {
        const xec = txs.findIndex((tx, i) => spends[i] === null && paysOwn(tx));
        return xec >= 0 ? xec : spends.findIndex(s => s === null);
    })() : -1;
    const payers = new Set(fundingAt < 0 ? [] : txs[fundingAt]!.inputs.filter(s => s !== ''));
    return { txs, spends, payers };
}

/**
 * The wallets that paid for a gift: the input scripts of the transaction that funded it, read from its history as
 * `takesOf` reads it (the same arguments), so that the two never disagree. Empty when the history may not hold the
 * funding (`whole` false) or names none of its inputs.
 */
export function payersOf(history: readonly TxDetail[], own: ReadonlySet<string>, whole: boolean = history.length < PAST_MAX): ReadonlySet<string> {
    return funded(history, own, whole, 'payersOf').payers;
}

/**
 * The takes in a gift's history (`Chain.past`, newest first; a timed gift's two histories may be given together, a
 * transaction in both is counted once), oldest first. `own`: the gift's own scripts, lowercase hex. `whole`: the
 * history holds the gift's first transaction (a page shorter than `PAST_MAX` does); when it may not, the wallet that
 * paid is not known and no destination is called "back to it". Its default only fits ONE page: a caller that merges
 * two histories (a timed gift) must pass it, true only when each page was shorter than `PAST_MAX`.
 *
 * `own` must hold EVERY script of the gift (a timed gift: its lock place and its plain address), with the histories of
 * all of them merged: a move from one of its places to another would otherwise look like a receiver.
 *
 * Oldest first by block height (not yet in a block: last), then by time, then as given, and then every transaction
 * after the ones in the page that made the coins it spends (`afterMakers`): a funding and its take in one block, with
 * one stamp, may come in either order. Block time stamps are a
 * miner's word and need not rise from one block to the next. Within one block with one stamp the funding is taken to
 * be the first given among them (chronik's order): a stranger paying the gift in the very block it was funded could
 * be taken for the payer. Rare and accepted: it changes only the "back to the wallet that paid" flag and the cap.
 *
 * The credit (`credit: 'checked'`): a coin at the gift made by a payer transaction (every input one of the funding's
 * input scripts: the funding, and the giver's own top-ups from that wallet) carries its value. The credit of the
 * gift's coins a take spends goes first to its change back at the gift, output by output, at most each output's
 * value; what is left, its destinations share in proportion to what they were paid. Unknown when a spent coin was made by a
 * transaction not in the page, by one whose credit was unknown, or when the input does not say which coin it spends.
 */
export function takesOf(history: readonly TxDetail[], own: ReadonlySet<string>, whole: boolean = history.length < PAST_MAX): Take[] {
    const { txs, spends, payers } = funded(history, own, whole, 'takesOf');
    const known = payers.size > 0;
    const onPage = new Set(txs.map(tx => tx.txid).filter((t): t is string => t !== undefined));
    /** The credit each coin at the gift carries, by `txid:outIdx`: XEC, and atoms per token id. A coin of a transaction in the page and not here carries none. */
    const credits = new Map<string, { sats: bigint; tokens: Map<string, bigint> }>();
    /** Coins whose credit is unknown (made by a take whose credit was). */
    const unknownCoins = new Set<string>();
    const atomsOf = (o: TxDetail['outputs'][number]): { id: string; atoms: bigint } | null => (o.token !== undefined && !o.token.baton && o.token.atoms > 0n ? { id: o.token.tokenId, atoms: o.token.atoms } : null);
    const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);
    const takes: Take[] = [];
    txs.forEach((tx, i) => {
        const shares = spends[i];
        const at = (n: number): string => `${tx.txid}:${n}`;
        if (shares === null || shares === undefined) {
            // A payment in. The paying wallet's coins carry their value; anyone else's carry nothing.
            if (tx.txid === undefined || tx.inputs.length === 0 || !tx.inputs.every(s => payers.has(s))) return;
            tx.outputs.forEach((o, n) => {
                if (!own.has(o.script)) return;
                const tk = atomsOf(o);
                credits.set(at(n), { sats: o.sats, tokens: new Map(tk === null ? [] : [[tk.id, tk.atoms]]) });
            });
            return;
        }
        // The credit of the gift's coins it spends.
        let unknown = !known;
        let xecIn = 0n;
        const atomsIn = new Map<string, bigint>();
        tx.inputs.forEach((script, j) => {
            if (!own.has(script)) return;
            const p = tx.prevOuts?.[j];
            const k = p ? `${p.txid}:${p.outIdx}` : '';
            if (!p || !onPage.has(p.txid) || unknownCoins.has(k)) {
                unknown = true;
                return;
            }
            const c = credits.get(k);
            if (c === undefined) return;
            xecIn += c.sats;
            for (const [id, a] of c.tokens) atomsIn.set(id, (atomsIn.get(id) ?? 0n) + a);
        });
        let sats = shares.map(s => s.sats);
        let tokens = shares.map(s => s.tokens);
        if (unknown) {
            if (tx.txid !== undefined) tx.outputs.forEach((o, n) => own.has(o.script) && unknownCoins.add(at(n)));
        } else {
            // The change back at the gift first, output by output: what stays at the gift stays the gift's. Else
            // someone could refill a gift with their own coin, spend both, and take the gift's credit while leaving
            // their own money behind as "the gift" for the next taker. An honest take spends only gift coins, so
            // its change and its destinations together never ask for more than it spent.
            let xecLeft = xecIn;
            const atomsLeft = new Map(atomsIn);
            tx.outputs.forEach((o, n) => {
                if (!own.has(o.script)) return;
                const give = min(o.sats, xecLeft);
                xecLeft -= give;
                const tk = atomsOf(o);
                const tokenGive = tk === null ? 0n : min(tk.atoms, atomsLeft.get(tk.id) ?? 0n);
                if (tk !== null) atomsLeft.set(tk.id, (atomsLeft.get(tk.id) ?? 0n) - tokenGive);
                if (tx.txid !== undefined) credits.set(at(n), { sats: give, tokens: new Map(tk === null || tokenGive === 0n ? [] : [[tk.id, tokenGive]]) });
            });
            // What is left to the destinations, in proportion to what they were paid.
            sats = shareOut(sats, min(sats.reduce((a, x) => a + x, 0n), xecLeft));
            const byId = new Map<string, bigint[]>();
            for (const [id, have] of atomsLeft) {
                const raws = shares.map(s => s.tokens.find(t => t.tokenId === id)?.atoms ?? 0n);
                byId.set(id, shareOut(raws, min(raws.reduce((a, x) => a + x, 0n), have)));
            }
            tokens = shares.map((s, j) => s.tokens.map(t => ({ tokenId: t.tokenId, atoms: byId.get(t.tokenId)?.[j] ?? 0n })).filter(t => t.atoms > 0n));
        }
        // A spend paying only the gift itself (its coins gathered) moves credit and is no take.
        if (shares.length === 0) return;
        takes.push({
            ...(tx.txid === undefined ? {} : { txid: tx.txid }),
            ...(tx.time === undefined ? {} : { time: tx.time }),
            to: shares.map((s, j) => ({ script: s.script, sats: sats[j]!, tokens: tokens[j]!, raw: { sats: s.sats, tokens: s.tokens }, payer: payers.has(s.script) })),
            unsure: shares.length > 1 || shares.some(s => s.script === '') || !onlyOwnInputs(tx, own),
            credit: unknown ? 'unknown' : 'checked',
        });
    });
    return takes;
}

/** What the board is told of one gift. A taken gift whose takes are not known (its history not read) is `unread`. */
export type GiftTakes = { readonly kind: 'taken'; readonly takes: readonly Take[] } | { readonly kind: 'waiting' } | { readonly kind: 'unread' };

/**
 * A gift as a read alone tells it: still there or never funded (`waiting`), not read (`unread`), or taken with its one
 * take when the read says where it went (`takenBy`). Null: taken, and only its history can say where: read `past`
 * and use `takesOf`. A take known from `takenBy` alone is never called "back to the wallet that paid": the funding
 * transaction was not read. Its credit is `checked` all the same: `takenBy` is set only when the gift's whole history
 * is one payment and this take of it, so everything it paid came from that one payment.
 *
 * One state is one place. A timed gift (`timed`) has two, its lock place and the plain safety-net address of the
 * same key, and one of them alone never says it: unless the gift is still there at this place (`waiting`), the
 * answer is null, and its takes come from `takesOf` over both places' histories (with `whole` given).
 *
 * `payers`: the input scripts of the transaction that funded the gift (`takenBy.from`), when read: a take to one of
 * them goes back to the wallet that paid, set apart as the history would say.
 */
export function giftOfState(state: PackageState | null, timed: boolean, payers?: ReadonlySet<string>): GiftTakes | null {
    if (state === null) return { kind: 'unread' };
    if (state.kind === 'funded') return { kind: 'waiting' };
    if (timed) return null;
    if (state.kind !== 'taken') return { kind: 'waiting' };
    const by = state.takenBy;
    if (by === undefined) return null;
    const take: Take = {
        ...(state.takenAt === undefined ? {} : { time: state.takenAt }),
        to: [{ script: by.script, sats: by.sats, tokens: by.token === undefined ? [] : [by.token], raw: { sats: by.sats, tokens: by.token === undefined ? [] : [by.token] }, payer: payers?.has(by.script) === true }],
        unsure: false,
        credit: 'checked',
    };
    return { kind: 'taken', takes: [take] };
}

/** One row of the board: one script, by what it received. */
export interface Row {
    /** The full output script, lowercase hex: rows are grouped by it and nothing else. */
    readonly script: string;
    /**
     * How many gifts it is counted for: each taken gift counts once, for the row it credited most (sats, then token
     * atoms, then the first taken). A row may have credit and 0 gifts (a shop paid a small part of a hand sweep, or
     * someone who refilled gifts a little short): or a few sats a gift would read "received 45 gifts".
     */
    readonly gifts: number;
    readonly sats: bigint;
    /** Token atoms per token id. */
    readonly tokens: readonly { readonly tokenId: string; readonly atoms: bigint }[];
    /** The time of its first take, when known. */
    readonly first?: number;
    /**
     * Set: never ranked. `unsure`: it was one of several destinations of a take; `payer`: back to the wallet that paid;
     * `unverified`: what it was paid could not be followed back to the paying wallet (`credit: 'unknown'`).
     */
    readonly flag?: 'unsure' | 'payer' | 'unverified';
}

export interface Board {
    /** The rows that rank, largest XEC total first (`byAmount`). */
    readonly ranked: readonly Row[];
    /** The rows shown apart, never ranked (`flag` set), in the order taken. */
    readonly aside: readonly Row[];
    /**
     * Gifts taken, still there (or never funded), and not read yet. The rows' `gifts` add up to `taken` or less: a
     * taken gift whose takes were all credited 0 (or show no take) counts for no row.
     */
    readonly taken: number;
    readonly waiting: number;
    readonly unread: number;
}

const timeOrder = (a?: number, b?: number): number => (a ?? Infinity) - (b ?? Infinity) || 0;
const scriptOrder = (a: Row, b: Row): number => (a.script < b.script ? -1 : a.script > b.script ? 1 : 0);

/** Largest XEC total first, then the earliest taker, then by script (only so the order never wobbles). */
export function byAmount(a: Row, b: Row): number {
    return a.sats > b.sats ? -1 : a.sats < b.sats ? 1 : timeOrder(a.first, b.first) || scriptOrder(a, b);
}

/** In the order taken: the first taker first; rows with no known time last. */
export function byTaken(a: Row, b: Row): number {
    return timeOrder(a.first, b.first) || scriptOrder(a, b);
}

/** The board of a package's gifts: one row per receiving script (and per flag), with the counts of gifts by kind. */
export function board(gifts: readonly GiftTakes[]): Board {
    interface Acc { script: string; gifts: number; sats: bigint; tokens: Map<string, bigint>; first?: number; flag?: Row['flag'] }
    const rows = new Map<string, Acc>();
    let taken = 0;
    let waiting = 0;
    let unread = 0;
    for (const g of gifts) {
        if (g.kind === 'waiting') waiting++;
        else if (g.kind === 'unread') unread++;
        else {
            taken++;
            /** What this gift credited each row: the gift is counted for the largest. */
            const share = new Map<string, { sats: bigint; atoms: bigint; first: number }>();
            for (const take of g.takes) {
                for (const r of take.to) {
                    // Credited nothing: no row, and no gift counted (or one coin cycled through every gift of a link
                    // would make a wallet "receive" all of them).
                    if (take.credit === 'checked' && r.sats === 0n && r.tokens.length === 0) continue;
                    const flag = r.payer ? 'payer' : take.unsure ? 'unsure' : take.credit === 'unknown' ? 'unverified' : undefined;
                    const k = `${flag ?? ''}:${r.script}`;
                    let acc = rows.get(k);
                    if (acc === undefined) {
                        acc = { script: r.script, gifts: 0, sats: 0n, tokens: new Map(), ...(flag === undefined ? {} : { flag }) };
                        rows.set(k, acc);
                    }
                    const sh = share.get(k) ?? { sats: 0n, atoms: 0n, first: Number.POSITIVE_INFINITY };
                    sh.sats += r.sats;
                    for (const t of r.tokens) sh.atoms += t.atoms;
                    if (take.time !== undefined && take.time < sh.first) sh.first = take.time;
                    share.set(k, sh);
                    acc.sats += r.sats;
                    for (const t of r.tokens) acc.tokens.set(t.tokenId, (acc.tokens.get(t.tokenId) ?? 0n) + t.atoms);
                    if (take.time !== undefined && (acc.first === undefined || take.time < acc.first)) acc.first = take.time;
                }
            }
            let best: [string, { sats: bigint; atoms: bigint; first: number }] | undefined;
            for (const e of share) {
                const [k, x] = e;
                const b = best?.[1];
                if (b === undefined || x.sats > b.sats || (x.sats === b.sats && (x.atoms > b.atoms || (x.atoms === b.atoms && (x.first < b.first || (x.first === b.first && k < best![0])))))) best = e;
            }
            if (best !== undefined) rows.get(best[0])!.gifts++;
        }
    }
    const all: Row[] = [...rows.values()].map(a => ({
        script: a.script,
        gifts: a.gifts,
        sats: a.sats,
        tokens: [...a.tokens].map(([tokenId, atoms]) => ({ tokenId, atoms })),
        ...(a.first === undefined ? {} : { first: a.first }),
        ...(a.flag === undefined ? {} : { flag: a.flag }),
    }));
    return {
        ranked: all.filter(r => r.flag === undefined).sort(byAmount),
        aside: all.filter(r => r.flag !== undefined).sort(byTaken),
        taken,
        waiting,
        unread,
    };
}
