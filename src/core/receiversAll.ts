import { board, byAmount, byTaken } from './receivers';
import type { GiftTakes, Row, Take } from './receivers';

/*
 * Two rules on top of the receivers' board (`receivers.ts`), and the board of every batch a giver made, for "Gifts
 * sent". Pure, like the board itself: they read only what they are given. The rows and their flags are the board's own;
 * what is added here is grouping.
 *
 * Gifts taken together. Of a guarded batch, the guard hands each receiver one gift's key at a time; only the giver holds
 * every key (the rescue line). One transaction that moved two or more of its gifts, paying one script, is the giver's
 * "take back all", or the like: it is set apart, never ranked, and counts for no wallet. Of any other batch, whoever has
 * the link holds every key, so the same transaction is a receiver's, and stays as the board files it.
 *
 * Wallets that paid. On the board of every batch, a destination among the input scripts of the transaction that funded
 * any batch read there is set apart too: the giver may pay from one wallet and take back to it from another batch. A
 * funding with more input scripts than `FUNDING_INPUTS_MAX` is left out of that: a mix of many wallets (a CashFusion)
 * lists strangers among its inputs. A batch's own board needs none of this: its takes back to its own funding are
 * already flagged (`Receipt.payer`).
 */

/** A funding that lists more input scripts than this tells nothing of who the giver is: it is left out of `fundersOf`. */
export const FUNDING_INPUTS_MAX = 3;

/** One gift as these rules see it: whether its batch is guarded (`Sent.rule`), and what is known of where it went. */
export interface PooledGift {
    readonly guarded: boolean;
    readonly now: GiftTakes;
}

/** A take paying one script, named. */
const toOne = (take: Take): boolean => take.to.length === 1 && take.to[0]!.script !== '';

/**
 * The transactions that took two or more of `gifts` at once, each paying one script, every gift they took being of a
 * guarded batch. A take known from a state alone (`takenBy`) carries no txid: it took one gift, and is never one of them.
 */
export function pooledTxids(gifts: readonly PooledGift[]): Set<string> {
    const seen = new Map<string, { gifts: Set<number>; guarded: boolean; one: boolean }>();
    gifts.forEach((g, i) => {
        if (g.now.kind !== 'taken') return;
        for (const take of g.now.takes) {
            if (take.txid === undefined) continue;
            const s = seen.get(take.txid) ?? { gifts: new Set<number>(), guarded: true, one: true };
            s.gifts.add(i);
            s.guarded &&= g.guarded;
            s.one &&= toOne(take);
            seen.set(take.txid, s);
        }
    });
    return new Set([...seen].filter(([, s]) => s.gifts.size >= 2 && s.guarded && s.one).map(([txid]) => txid));
}

/**
 * Each gift with the takes of `pooled` taken out (`rest`, what `board()` is given), and those takes as rows of their
 * own, one per script (`rows`, never flagged). A transaction's figures are counted once: what it credited each gift
 * when that could be followed, else what it paid the script. A gift counts for its pooled row only when what is left of
 * it counts for none (or a gift could count twice).
 */
export function splitPooled(gifts: readonly GiftTakes[], pooled: ReadonlySet<string>): { rest: GiftTakes[]; rows: Row[] } {
    if (pooled.size === 0) return { rest: [...gifts], rows: [] };
    interface Tx { script: string; checked: bigint; raw: bigint; unknown: boolean; tokens: Map<string, bigint>; rawTokens: Map<string, bigint>; time?: number }
    const txs = new Map<string, Tx>();
    const counts = new Map<string, number>();
    const rest = gifts.map(g => {
        if (g.kind !== 'taken') return g;
        const mine = g.takes.filter(t => t.txid !== undefined && pooled.has(t.txid));
        if (mine.length === 0) return g;
        const left: GiftTakes = { kind: 'taken', takes: g.takes.filter(t => !mine.includes(t)) };
        let best: { script: string; sats: bigint } | undefined;
        for (const take of mine) {
            const r = take.to[0]!;
            let x = txs.get(take.txid!);
            if (x === undefined) {
                x = { script: r.script, checked: 0n, raw: r.raw.sats, unknown: false, tokens: new Map(), rawTokens: new Map(r.raw.tokens.map(t => [t.tokenId, t.atoms])) };
                txs.set(take.txid!, x);
            }
            if (take.credit === 'unknown') x.unknown = true;
            x.checked += r.sats;
            for (const t of r.tokens) x.tokens.set(t.tokenId, (x.tokens.get(t.tokenId) ?? 0n) + t.atoms);
            if (take.time !== undefined && (x.time === undefined || take.time < x.time)) x.time = take.time;
            if (best === undefined || r.sats > best.sats) best = { script: r.script, sats: r.sats };
        }
        const alone = board([left]);
        const restCounts = [...alone.ranked, ...alone.aside].some(r => r.gifts > 0);
        if (!restCounts && best !== undefined) counts.set(best.script, (counts.get(best.script) ?? 0) + 1);
        return left;
    });
    const rows = new Map<string, { sats: bigint; tokens: Map<string, bigint>; first?: number }>();
    for (const x of txs.values()) {
        const row = rows.get(x.script) ?? { sats: 0n, tokens: new Map<string, bigint>() };
        row.sats += x.unknown ? x.raw : x.checked;
        for (const [id, a] of x.unknown ? x.rawTokens : x.tokens) row.tokens.set(id, (row.tokens.get(id) ?? 0n) + a);
        if (x.time !== undefined && (row.first === undefined || x.time < row.first)) row.first = x.time;
        rows.set(x.script, row);
    }
    return {
        rest,
        rows: [...rows]
            .map(([script, r]) => ({ script, gifts: counts.get(script) ?? 0, sats: r.sats, tokens: [...r.tokens].map(([tokenId, atoms]) => ({ tokenId, atoms })), ...(r.first === undefined ? {} : { first: r.first }) }))
            .sort(byTaken),
    };
}

/** The input scripts of every funding read, but of none that lists more than `FUNDING_INPUTS_MAX` of them. */
export function fundersOf(fundings: Iterable<ReadonlySet<string>>): Set<string> {
    const out = new Set<string>();
    for (const f of fundings) if (f.size <= FUNDING_INPUTS_MAX) for (const s of f) if (s !== '') out.add(s);
    return out;
}

/** A gift whose destinations among `funders` are flagged as back to the wallet that paid (`Receipt.payer`). */
export function withFunders(g: GiftTakes, funders: ReadonlySet<string>): GiftTakes {
    if (g.kind !== 'taken' || funders.size === 0) return g;
    return { kind: 'taken', takes: g.takes.map(take => (take.to.some(r => !r.payer && funders.has(r.script)) ? { ...take, to: take.to.map(r => (funders.has(r.script) ? { ...r, payer: true } : r)) } : take)) };
}

/** How a row of the board of every batch is shown: ranked, or set apart under one of these. */
export type AllGroup = 'unsure' | 'funder' | 'unverified' | 'pooled';
/** The order the groups are shown in, after the ranked rows. */
export const ALL_GROUPS: readonly AllGroup[] = ['unsure', 'funder', 'unverified', 'pooled'];

/** A row of the board of every batch: a script, by what it received, from how many batches. */
export interface AllRow extends Row {
    /** The batches it received from. */
    readonly batches: number;
    /** It received more than one gift of one batch. */
    readonly many: boolean;
    /** Set: never ranked. */
    readonly group?: AllGroup;
}

export interface AllBoard {
    /** The rows that rank, largest XEC total first (`byAmount`). */
    readonly ranked: readonly AllRow[];
    /** The rows set apart, group by group (`ALL_GROUPS`), each in the order taken. */
    readonly aside: readonly AllRow[];
    readonly taken: number;
    readonly waiting: number;
    readonly unread: number;
    /** The wallets that received a gift: every script a gift counts for, but those that paid and the gifts taken together. */
    readonly wallets: number;
    /** The batches where one of those wallets received more than one gift. */
    readonly fair: number;
}

/** One batch for the board of every batch: its gifts, and whether it is guarded (`Sent.rule`). */
export interface AllBatch {
    readonly guarded: boolean;
    readonly gifts: readonly GiftTakes[];
}

/**
 * The board of every batch: each batch's board (`board()`), its gifts taken together set apart first (`pooledTxids`
 * over all of them, `splitPooled`), and destinations among `funders` (`fundersOf`) set apart as back to a wallet that
 * paid; then one row per script and group across the batches. A row counts how many batches it received from, and
 * whether one of them gave it more than one gift. The wallets and the batches where one received more than one gift are
 * counted as each batch's own summary counts them (`walletFacts`), less those set apart here.
 */
export function boardAll(batches: readonly AllBatch[], funders: ReadonlySet<string>): AllBoard {
    const pooled = pooledTxids(batches.flatMap(b => b.gifts.map(now => ({ guarded: b.guarded, now }))));
    interface Acc { script: string; group?: AllGroup; gifts: number; sats: bigint; tokens: Map<string, bigint>; first?: number; batches: number; many: boolean }
    const acc = new Map<string, Acc>();
    const wallets = new Set<string>();
    let taken = 0;
    let waiting = 0;
    let unread = 0;
    let fair = 0;
    const add = (row: Row, group: AllGroup | undefined): void => {
        const k = `${group ?? ''}:${row.script}`;
        let a = acc.get(k);
        if (a === undefined) {
            a = { script: row.script, ...(group === undefined ? {} : { group }), gifts: 0, sats: 0n, tokens: new Map(), batches: 0, many: false };
            acc.set(k, a);
        }
        a.gifts += row.gifts;
        a.sats += row.sats;
        for (const t of row.tokens) a.tokens.set(t.tokenId, (a.tokens.get(t.tokenId) ?? 0n) + t.atoms);
        if (row.first !== undefined && (a.first === undefined || row.first < a.first)) a.first = row.first;
        a.batches++;
        if (row.gifts > 1) a.many = true;
    };
    for (const batch of batches) {
        const { rest, rows } = splitPooled(
            batch.gifts.map(g => withFunders(g, funders)),
            pooled,
        );
        const b = board(rest);
        taken += b.taken;
        waiting += b.waiting;
        unread += b.unread;
        for (const r of b.ranked) add(r, undefined);
        for (const r of b.aside) add(r, r.flag === 'payer' ? 'funder' : r.flag);
        for (const r of rows) add(r, 'pooled');
        // This batch's wallets, as its own summary counts them: back to a wallet that paid left out (and the gifts taken
        // together, which `board()` never saw).
        const per = new Map<string, number>();
        for (const r of [...b.ranked, ...b.aside]) if (r.gifts > 0 && r.flag !== 'payer') per.set(r.script, (per.get(r.script) ?? 0) + r.gifts);
        for (const s of per.keys()) wallets.add(s);
        if (Math.max(0, ...per.values()) >= 2) fair++;
    }
    const all: AllRow[] = [...acc.values()].map(a => ({
        script: a.script,
        gifts: a.gifts,
        sats: a.sats,
        tokens: [...a.tokens].map(([tokenId, atoms]) => ({ tokenId, atoms })),
        ...(a.first === undefined ? {} : { first: a.first }),
        batches: a.batches,
        many: a.many,
        ...(a.group === undefined ? {} : { group: a.group }),
    }));
    return {
        ranked: all.filter(r => r.group === undefined).sort(byAmount),
        aside: ALL_GROUPS.flatMap(gr => all.filter(r => r.group === gr).sort(byTaken)),
        taken,
        waiting,
        unread,
        wallets: wallets.size,
        fair,
    };
}
