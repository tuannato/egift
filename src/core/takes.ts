import type { TakenBy, TxDetail } from './types';

/*
 * Where a transaction that spent from a gift sent it. Small and pure on purpose: the chain adapters use it on
 * every read of a taken gift (`takenBy`), and the receivers' board (`receivers.ts`) builds on the same rule, so the
 * two never disagree on who received a gift.
 */

/** What one take paid to one script: the sats, and the token atoms per token id (mint batons not counted). */
export interface Share {
    /** Lowercase hex output script; '' when the node did not say. */
    readonly script: string;
    readonly sats: bigint;
    readonly tokens: readonly { readonly tokenId: string; readonly atoms: bigint }[];
}

/** An OP_RETURN output: the token SEND, an old `EGIF 0x01` marker, a stamp. Carries no money to anyone. */
const isData = (script: string): boolean => script.startsWith('6a');

/**
 * Every input of `tx` spends from one of `own`. A take made by this page always does (`buildSweep` and
 * `buildGiftSweep` spend only the gift's own coins), and so does a wallet sweeping the gift alone. One that also
 * spends coins of its own (or an input the node did not name) could add any amount to what "the gift" paid: anyone
 * with the link could spend the gift with their own large coins and rank first. Such a take is never taken at its word.
 */
export function onlyOwnInputs(tx: TxDetail, own: ReadonlySet<string>): boolean {
    return tx.inputs.length > 0 && tx.inputs.every(s => s !== '' && own.has(s));
}

/**
 * The destinations of `tx`, summed per full script, when it spends from one of `own` (lowercase hex scripts); null
 * when it spends from none of them (a payment INTO the gift, dust sent after the take). OP_RETURN outputs and
 * outputs back to `own` are left out: they are no one's share. In the order the outputs first name them.
 */
export function sharesOf(tx: TxDetail, own: ReadonlySet<string>): Share[] | null {
    if (!tx.inputs.some(s => s !== '' && own.has(s))) return null;
    const by = new Map<string, { sats: bigint; tokens: Map<string, bigint> }>();
    for (const o of tx.outputs) {
        if (isData(o.script) || own.has(o.script)) continue;
        let d = by.get(o.script);
        if (d === undefined) {
            d = { sats: 0n, tokens: new Map() };
            by.set(o.script, d);
        }
        d.sats += o.sats;
        const tk = o.token;
        if (tk !== undefined && !tk.baton && tk.atoms > 0n) d.tokens.set(tk.tokenId, (d.tokens.get(tk.tokenId) ?? 0n) + tk.atoms);
    }
    return [...by].map(([script, d]) => ({ script, sats: d.sats, tokens: [...d.tokens].map(([tokenId, atoms]) => ({ tokenId, atoms })) }));
}

/**
 * The one script a take paid, as `TakenBy`; undefined when it is not plainly one: no spend from `own`, an input not
 * from `own` (`onlyOwnInputs`), several scripts, a script the node did not name, more than one token, or a mint baton
 * moved (never by this page).
 * Whether this take is the gift's ONLY one is the caller's to know: one transaction cannot say.
 */
export function takenByOf(tx: TxDetail, own: ReadonlySet<string>): TakenBy | undefined {
    const shares = sharesOf(tx, own);
    if (shares === null || shares.length !== 1 || !onlyOwnInputs(tx, own)) return undefined;
    const s = shares[0]!;
    if (s.script === '' || s.tokens.length > 1) return undefined;
    if (tx.outputs.some(o => o.token?.baton === true && !own.has(o.script))) return undefined;
    const tk = s.tokens[0];
    // The funding: the one transaction every coin it spent came from, when the chain named them all.
    const made = new Set((tx.prevOuts ?? []).map(p => p?.txid ?? ''));
    const from = made.size === 1 && tx.prevOuts?.length === tx.inputs.length ? [...made][0]! : '';
    return { script: s.script, sats: s.sats, ...(tk === undefined ? {} : { token: { tokenId: tk.tokenId, atoms: tk.atoms } }), ...(from === '' ? {} : { from }) };
}
