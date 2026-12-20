import { board, byAmount, byTaken } from './receivers';
import type { GiftTakes, Row } from './receivers';
import { pooledTxids, splitPooled } from './receiversAll';

/*
 * The board of every batch a giver made, for the summary of "Gifts sent" (`ui/sentEvery.ts`): each batch's board, its
 * gifts taken together and its takes back to a wallet that paid set apart (`receiversAll.ts`), one row per wallet
 * across the batches. Its own file: the board of one batch never carries it.
 *
 * Wallets that paid. A destination among the input scripts of the transaction that funded any batch read here is set
 * apart: the giver may pay from one wallet and take back to it from another batch. A funding with more input scripts
 * than `FUNDING_INPUTS_MAX` is left out of that: a mix of many wallets (a CashFusion) lists strangers among its inputs.
 */

/** A funding that lists more input scripts than this tells nothing of who the giver is: it is left out of `fundersOf`. */
export const FUNDING_INPUTS_MAX = 3;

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

/** One batch for the board of every batch: its gifts, and, guarded (`Sent.rule`), the most of them one network can be handed (`netMost`). */
export interface AllBatch {
    readonly most?: number;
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
    // A take to a wallet that paid is set apart as that, before gifts taken together are looked for.
    const marked = batches.map(b => ({ ...b, gifts: b.gifts.map(g => withFunders(g, funders)) }));
    const pooled = pooledTxids(marked.flatMap((b, batch) => b.gifts.map(now => ({ batch, most: b.most, now }))));
    interface Acc { script: string; group?: AllGroup; gifts: number; sats: bigint; tokens: Map<string, bigint>; first?: number; batches: number; many: boolean }
    const acc = new Map<string, Acc>();
    const wallets = new Set<string>();
    let taken = 0;
    let waiting = 0;
    let unread = 0;
    let fair = 0;
    const add = (row: Row, group: AllGroup | undefined, many = row.gifts > 1): void => {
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
        if (many) a.many = true;
    };
    for (const batch of marked) {
        const { rest, rows } = splitPooled(batch.gifts, pooled);
        const b = board(rest);
        taken += b.taken;
        waiting += b.waiting;
        unread += b.unread;
        // This batch's wallets, as its own summary counts them: back to a wallet that paid left out (and the gifts taken
        // together, which `board()` never saw).
        const per = new Map<string, number>();
        for (const r of [...b.ranked, ...b.aside]) if (r.gifts > 0 && r.flag !== 'payer') per.set(r.script, (per.get(r.script) ?? 0) + r.gifts);
        for (const s of per.keys()) wallets.add(s);
        if (Math.max(0, ...per.values()) >= 2) fair++;
        // A wallet counted for more than one gift of this batch over several of its rows stands out on each of them, as
        // it counts in `fair`.
        const many = (r: Row): boolean => r.gifts > 1 || (r.gifts > 0 && r.flag !== 'payer' && per.get(r.script)! >= 2);
        for (const r of b.ranked) add(r, undefined, many(r));
        for (const r of b.aside) add(r, r.flag === 'payer' ? 'funder' : r.flag, many(r));
        // Its figures below, over every batch at once.
        for (const r of rows) add({ ...r, sats: 0n, tokens: [] }, 'pooled');
    }
    // A transaction that took gifts of several batches is counted once: what a credit that could not be followed paid
    // is its whole payment, not once for each batch.
    for (const r of splitPooled(marked.flatMap(b => b.gifts), pooled).rows) {
        const a = acc.get(`pooled:${r.script}`);
        if (a === undefined) continue;
        a.sats = r.sats;
        a.tokens = new Map(r.tokens.map(t => [t.tokenId, t.atoms]));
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
