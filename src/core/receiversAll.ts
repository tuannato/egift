import { board, byTaken } from './receivers';
import type { GiftTakes, Row, Take } from './receivers';

/*
 * A rule on top of the receivers' board (`receivers.ts`), for "Gifts sent": the board of each batch and the board of
 * every batch (`boardAll.ts`). Pure, like the board itself: it reads only what it is given. The rows and their flags
 * are the board's own; what is added here is grouping.
 *
 * Gifts taken together. Of a guarded batch, the guard hands each receiver one gift's key at a time, and one network no
 * more than its rule allows (`netMost`); only the giver holds every key (the rescue line). One transaction that moved
 * more of its gifts than that, paying one script, is the giver's "take back all", or the like: it is set apart, never
 * ranked, and counts for no wallet. One that moved fewer may be a receiver's, who held several of them: it stays as the
 * board files it. Of any other batch, whoever has the link holds every key, so the same transaction is a receiver's, and
 * stays as the board files it.
 *
 * Wallets that paid, across batches, are the board of every batch's own rule (`boardAll.ts`), kept out of this file
 * so that the board of one batch never carries it: its takes back to its own funding are already flagged
 * (`Receipt.payer`).
 */

/** One gift as these rules see it: its batch, and what is known of where it went. */
export interface PooledGift {
    /** Which of the batches given it is of. */
    readonly batch: number;
    /** Its batch is guarded (`Sent.rule`): the most of its gifts one network can be handed (`netMost`). Missing: not guarded. */
    readonly most?: number;
    readonly now: GiftTakes;
}

/** A take paying one script, named. */
const toOne = (take: Take): boolean => take.to.length === 1 && take.to[0]!.script !== '';

/**
 * The transactions that took more of one batch's gifts at once than one network can be handed (`most`), each paying one
 * script, every gift they took being of a guarded batch. A take known from a state alone (`takenBy`) carries no txid: it
 * took one gift, and is never one of them. A take back to a wallet that paid (`Receipt.payer`) is set apart as that, as
 * the gift link's own board sets it.
 */
export function pooledTxids(gifts: readonly PooledGift[]): Set<string> {
    const seen = new Map<string, { n: Map<number, number>; over: boolean; guarded: boolean; one: boolean }>();
    for (const g of gifts) {
        if (g.now.kind !== 'taken') continue;
        for (const take of g.now.takes) {
            if (take.txid === undefined || take.to.some(r => r.payer)) continue;
            const s = seen.get(take.txid) ?? { n: new Map<number, number>(), over: false, guarded: true, one: true };
            const n = (s.n.get(g.batch) ?? 0) + 1;
            s.n.set(g.batch, n);
            s.over ||= n > (g.most ?? n);
            s.guarded &&= g.most !== undefined;
            s.one &&= toOne(take);
            seen.set(take.txid, s);
        }
    }
    return new Set([...seen].filter(([, s]) => s.over && s.guarded && s.one).map(([txid]) => txid));
}

/**
 * Each gift with the takes of `pooled` taken out (`rest`, what `board()` is given), and those takes as rows of their
 * own, one per script (`rows`, never flagged). A transaction's figures are counted once: what it credited each gift
 * when that could be followed, else what it paid the script. A gift counts for its pooled row only when what is left of
 * it counts for none (or a gift could count twice). A take credited with nothing of the gift makes no row, as on the
 * board (`board()`).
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
            if (take.credit === 'checked' && r.sats === 0n && r.tokens.length === 0) continue;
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
