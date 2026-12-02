import { buildSweep, parseEcashAddress } from './tx';
import { buildGiftSweep, isCleanSend } from './tokenTx';
import { ChainError, SweepError } from './types';
import type { Chain, ChainErrorCode, OutPointRef, PackageKey, PackageState, Place, Settlement, Sweep, SweepMarker, TakeResult, TakenToken, TokenVerdict, TxLookup } from './types';

/**
 * The last sweep this page signed for a package, kept in memory (never in
 * storage) from just before its broadcast until its fate is known. While it
 * may be alive, nothing new is signed for that package: an answer lost on
 * the way back ("offline") must not turn into a second, conflicting tx.
 */
interface Remembered {
    readonly txid: string;
    readonly raw: Uint8Array;
    readonly to: string;
    readonly marker: SweepMarker;
    readonly sentSats: bigint;
    readonly spent: readonly OutPointRef[];
    readonly leftCoins: number;
    /** The token the request asked to carry along (null: XEC only). Part of what makes two requests "the same". */
    readonly wanted: string | null;
    /** The token this sweep does carry. */
    readonly token?: TakenToken;
    /** The token asked for stayed behind: carrying it would have cost the gift its XEC. */
    readonly tokenLeft?: boolean;
    /** Known final: kept so that a later call says "done", not "lost", for our own sweep. */
    readonly final?: boolean;
}

const memory = new Map<string, Remembered>();
const inFlight = new Map<string, { asked: string; run: Promise<TakeResult> }>();
/**
 * Every sweep this tab ever signed, by the address it spends from: never forgotten while the tab lives. A later "lost"
 * is believed without proof only for an address with nothing in it (`lostFor`).
 */
const signed = new Map<string, Set<string>>();

/** Forget every remembered sweep. For tests; the app never needs it. */
export function forgetSweeps(): void {
    memory.clear();
    signed.clear();
}

/** This tab signed a sweep of this address at some time. */
export function signedHere(address: string): boolean {
    return signed.has(address);
}

const op = (o: OutPointRef): string => `${o.txid}:${o.outIdx}`;

const extras = (r: Remembered) => ({ ...(r.token === undefined ? {} : { token: r.token }), ...(r.tokenLeft === true ? { tokenLeft: true } : {}) });
const pending = (r: Remembered): TakeResult => ({ kind: 'pending', txid: r.txid, sentSats: r.sentSats, leftCoins: r.leftCoins, ...extras(r) });
const done = (r: Remembered): TakeResult => ({ kind: 'done', txid: r.txid, sentSats: r.sentSats, leftCoins: r.leftCoins, to: r.to, ...extras(r) });

/** What a sweep is built from: the package as independently run nodes agree it is, where the chain can say. */
const readForSigning = (chain: Chain, address: string): Promise<PackageState> => (chain.readChecked ? chain.readChecked(address) : chain.read(address));

async function safeLookup(chain: Chain, txid: string): Promise<TxLookup> {
    if (chain.lookup === undefined) return 'unknown';
    try {
        return await chain.lookup(txid);
    } catch {
        return 'unknown';
    }
}

/** Wait for the verdict on a remembered sweep; forget it once its fate is known. */
async function settleRemembered(chain: Chain, address: string, r: Remembered): Promise<TakeResult> {
    let v: Settlement;
    try {
        v = await chain.settle(r.txid, address, { outpoints: r.spent });
    } catch {
        v = 'unknown';
    }
    if (v === 'final') {
        memory.set(address, { ...r, final: true });
        return done(r);
    }
    if (v === 'invalid') {
        memory.delete(address);
        return { kind: 'lost', txid: r.txid, spent: r.spent };
    }
    return pending(r);
}

type Resolution =
    | { readonly kind: 'result'; readonly result: TakeResult }
    /** A node does not know our tx AND a fresh read shows all its coins unspent: signing anew is safe. */
    | { readonly kind: 'absent' }
    /** Its coins are unspent, but no node said the tx is gone. Only the same bytes may go out again. */
    | { readonly kind: 'unspent' };

/**
 * How long "no node knows this transaction" is left to stand before it is believed. A transaction that a node took
 * a moment ago may not have reached the node that is asked next: its "absent" then says nothing about the first.
 */
let absentWaitMs = 3000;
/** For tests: the wait before "absent" is asked about a second time. */
export function setAbsentWaitForTests(ms: number): void {
    absentWaitMs = ms;
}

/**
 * Find out what became of a remembered sweep, before anything new is signed.
 *
 * "Absent" (no node knows it, its coins are unspent) is what allows a new signature, so it is the one answer that
 * is never taken at once: it is asked for again after a wait, and only two "absent" in a row, with the coins still
 * unspent both times, count.
 */
async function resolve(chain: Chain, address: string, r: Remembered): Promise<Resolution> {
    for (let pass = 0; ; pass++) {
        const lk = await safeLookup(chain, r.txid);
        if (lk === 'final') {
            memory.set(address, { ...r, final: true });
            return { kind: 'result', result: done(r) };
        }
        if (lk === 'seen') return { kind: 'result', result: await settleRemembered(chain, address, r) };
        let live: Set<string>;
        try {
            live = new Set((await chain.read(address)).coins.map(op));
        } catch {
            return { kind: 'result', result: pending(r) };
        }
        // Some of our coins are spent, by us or by someone else: the settlement,
        // told our outpoints, can tell which.
        if (!r.spent.every(o => live.has(op(o)))) return { kind: 'result', result: await settleRemembered(chain, address, r) };
        if (lk !== 'absent') return { kind: 'unspent' };
        if (pass > 0) return { kind: 'absent' };
        await new Promise(res => setTimeout(res, absentWaitMs));
    }
}

/** Broadcast a remembered sweep (again: the same bytes are harmless) and wait for its verdict. */
/**
 * `onSent`: called once a node has accepted the transaction, so a screen can
 * tell "sending" from "waiting for the network".
 */
async function send(chain: Chain, address: string, r: Remembered, onSent?: () => void): Promise<TakeResult> {
    try {
        await chain.broadcast(r.raw);
    } catch (e) {
        const code: ChainErrorCode = e instanceof ChainError ? e.code : 'offline';
        // The error may be a lie: the tx can be out there ("offline" after a
        // node accepted it), or the node only lacked the parent ("conflict"
        // for missing inputs). Ask before saying anything.
        const res = await resolve(chain, address, r);
        if (res.kind === 'result') return res.result;
        if (code === 'early') {
            // A timed gift whose time has not come by the chain's clock. Nothing was sent and nothing is lost: the
            // coins are where they were. It stays remembered unless a node said the transaction is nowhere, and
            // either way a later try sends these same bytes, which are good once the clock has passed the time.
            if (res.kind === 'absent') memory.delete(address);
            return NOT_OPEN;
        }
        if (res.kind === 'unspent') {
            // A node refused it outright ("conflict" with our coins still
            // unspent: it lacked the parent). Retrying is safe, but stay
            // remembered: a retry resends these same bytes.
            if (code === 'conflict') {
                return { kind: 'error', code: 'rejected', message: 'The network has not seen the funding yet; try again in a moment' };
            }
            return pending(r);
        }
        memory.delete(address);
        return {
            kind: 'error',
            code: code === 'conflict' ? 'rejected' : code,
            message: 'The transaction was not accepted; the package is unchanged and can be tried again',
        };
    }
    try {
        onSent?.();
    } catch {
        // a listener is a nicety
    }
    return settleRemembered(chain, address, r);
}

interface TakeParams {
    chain: Chain;
    key: PackageKey;
    place: Place;
    to: string;
    marker: SweepMarker;
    tokenId?: string | null;
    onSent?: () => void;
    avoid?: readonly string[];
    strictToken?: boolean;
}

/** What a take says when the network refused it because the gift's time has not come. Never "lost", never "rejected". */
const NOT_OPEN: TakeResult = { kind: 'error', code: 'early', message: 'The gift is not open yet; nothing was sent and nothing is lost' };

async function takeHomeOnce(p: TakeParams): Promise<TakeResult> {
    const { chain, key, place, to, marker } = p;
    const wanted = p.tokenId ?? null;
    // Everything about a gift is asked and remembered under the address of its place: a timed gift's own, not its key's plain one.
    const address = place.address;
    const dest = parseEcashAddress(to);
    if (dest === null) return { kind: 'error', code: 'bad-address', message: 'The destination is not a valid ecash: address' };
    // Never to another place of the same gift or link (`avoid`): a timed gift's plain address, or the reverse. The
    // sweep builders refuse the place itself; these are the others, which only whoever read the link knows.
    if (p.avoid?.some(a => parseEcashAddress(a)?.address === dest.address)) return { kind: 'error', code: 'bad-address', message: 'The destination is one of the gift\'s own places' };

    let state: PackageState | undefined;
    const earlier = memory.get(address);
    if (earlier?.final === true) {
        // Our last sweep here is final. Only new money makes a new sweep;
        // otherwise the package is empty because WE took it.
        try {
            state = await readForSigning(chain, address);
        } catch {
            return done(earlier);
        }
        if (state.kind !== 'funded') return done(earlier);
        memory.delete(address);
    } else if (earlier !== undefined) {
        const res = await resolve(chain, address, earlier);
        if (res.kind === 'result') return res.result;
        if (res.kind === 'unspent') {
            // Same request: resend the very same signed bytes (same txid, no conflict).
            if (earlier.to === dest.address && earlier.marker === marker && earlier.wanted === wanted) return send(chain, address, earlier, p.onSent);
            // A different request while the earlier tx may be alive: sign nothing.
            return pending(earlier);
        }
        memory.delete(address); // known absent, coins unspent: safe to sign anew
    }

    if (state === undefined) {
        try {
            state = await readForSigning(chain, address);
        } catch (e) {
            if (e instanceof ChainError) return { kind: 'error', code: e.code, message: e.message };
            return { kind: 'error', code: 'offline', message: 'No node answered' };
        }
    }
    if (state.kind === 'taken') return { kind: 'lost' };
    if (state.kind === 'empty') return { kind: 'error', code: 'nothing', message: 'The package holds nothing' };

    let sweep: Sweep | undefined;
    let tokenLeft = false;
    if (wanted !== null) {
        // The token and the XEC in ONE transaction. Only when the package cannot pay to move the token does the XEC go alone.
        try {
            sweep = buildGiftSweep({ key, place, coins: state.coins, to: dest.address, marker, tokenId: wanted });
        } catch (e) {
            if (!(e instanceof SweepError)) return { kind: 'error', code: 'rejected', message: 'The package could not be read correctly' };
            if (e.code !== 'dust') return { kind: 'error', code: e.code, message: e.message };
            // A re-key that cannot carry the token moves nothing: the token must not be left under the old key alone.
            // Nor does a take that may only carry what the person agreed to (`strictToken`): the XEC never goes alone.
            if (marker === 'rekey' || p.strictToken === true) return { kind: 'error', code: 'dust', message: e.message };
            tokenLeft = true;
        }
        if (sweep !== undefined && chain.validate !== undefined) {
            // A second opinion before a token leaves: the node must agree it is one clean SEND. Nothing is
            // remembered yet, because nothing has been sent.
            let verdict: TokenVerdict;
            try {
                verdict = await chain.validate(sweep.raw);
            } catch (e) {
                // A node that will not even look at a transaction whose time has not come says the same as one that refuses to send it.
                if (e instanceof ChainError && e.code === 'early') return NOT_OPEN;
                return { kind: 'error', code: 'offline', message: 'No node could check the transaction; nothing was sent' };
            }
            if (!isCleanSend(verdict, sweep)) return { kind: 'error', code: 'token', message: 'A node would not carry the token safely; nothing was sent' };
        }
    }
    try {
        sweep ??= buildSweep({ key, place, coins: state.coins, to: dest.address, marker });
    } catch (e) {
        if (e instanceof SweepError) return { kind: 'error', code: e.code, message: e.message };
        // Malformed data from the chain: nothing was signed.
        return { kind: 'error', code: 'rejected', message: 'The package could not be read correctly' };
    }

    // Said from the coins the sweep was signed from, not from what a screen was shown: a token coin this sweep
    // does not spend stays at the package, and the caller must not treat the gift as gone.
    const spent = new Set(sweep.spent.map(op));
    if (state.coins.some(c => c.token === true && !spent.has(op(c)))) tokenLeft = true;
    // Asked to carry exactly what was agreed to: a token that would stay behind (or one nobody asked about) stops it.
    if (tokenLeft && p.strictToken === true) return { kind: 'error', code: 'token', message: 'A node would not carry the token safely; nothing was sent' };

    // Remember BEFORE broadcasting: from here on the tx may exist.
    const r: Remembered = {
        txid: sweep.txid,
        raw: sweep.raw,
        to: dest.address,
        marker,
        sentSats: sweep.sentSats,
        spent: sweep.spent,
        leftCoins: sweep.leftCoins,
        wanted,
        ...(sweep.token === undefined ? {} : { token: { tokenId: sweep.token.tokenId, atoms: sweep.token.atoms, leftCoins: sweep.token.leftCoins } }),
        ...(tokenLeft ? { tokenLeft: true } : {}),
    };
    memory.set(address, r);
    signed.set(address, (signed.get(address) ?? new Set()).add(r.txid));
    return send(chain, address, r, p.onSent);
}

/**
 * Take the package home (or re-key it): read fresh, sign once, broadcast,
 * wait for the verdict.
 *
 * - `done` only after a `final` settlement; a timeout is `pending`.
 * - `lost` only when one of our coins is spent by another tx (invalidation,
 *   or a fresh read showing the coins gone and not to us).
 * - After a broadcast error the chain is asked about our own txid first: an
 *   "offline" answer for a tx that went through ends `done`/`pending`.
 * - Nothing is re-signed for a package while an earlier sweep from this page
 *   may still be alive; calling again resolves that sweep first (and resends
 *   the same bytes if the request is the same). So for a `pending` result the
 *   UI may simply call `takeHome` again later.
 * - A second call for the same package while one runs returns the same promise.
 * - `tokenId`: also carry that token, in the SAME transaction as the XEC (one
 *   remembered transaction per package, as ever). XEC too small for a coin of
 *   its own rides on the token coin. Only when the package cannot pay to move
 *   the token does the XEC go alone, and the result says `tokenLeft`. Before a token leaves, a node is asked what the
 *   transaction would do to it; without a clean answer nothing is sent.
 * - `onSent`: see `send`. Not called when nothing is broadcast in this call.
 * - `avoid`: addresses the gift must never be sent to, beside its own place: the other places of the same link.
 * - `place`: where the gift is (`placeOf(link, key)`). Reads, the settlement and the one remembered sweep all go by
 *   its address. From a timed place, a take the network refuses because the time has not come ends as an `error`
 *   with code `early`: the gift is untouched, and calling again later is all there is to do.
 * - `strictToken`: the take carries exactly what was asked: the token in full with the XEC, or (no token asked) the XEC
 *   from a package that holds no token. Anything else ends as an `error` and nothing is sent. Every take made without a
 *   press of its own (another gift of a shared link after a lost race) passes it.
 */
export function takeHome(p: TakeParams): Promise<TakeResult> {
    const address = p.place.address;
    const asked = `${p.to}|${p.marker}|${p.tokenId ?? ''}`;
    const running = inFlight.get(address);
    if (running !== undefined) {
        // The same request gets the same answer. A different one must not be told "done" for a destination it never asked for.
        if (running.asked === asked) return running.run;
        return Promise.resolve({ kind: 'error', code: 'rejected', message: 'Another take of this package is under way' });
    }
    const run = takeHomeOnce(p).finally(() => inFlight.delete(address));
    inFlight.set(address, { asked, run });
    return run;
}

/** How long between the questions `lostFor` asks while it waits for the other transaction to be final. */
let lostWaitMs = 2500;
/** For tests: the wait between the questions of `lostFor`. */
export function setLostWaitForTests(ms: number): void {
    lostWaitMs = ms;
}

const scriptOf = (address: string): string | null => {
    const a = parseEcashAddress(address);
    if (a === null) return null;
    const hash = [...a.hash].map(b => b.toString(16).padStart(2, '0')).join('');
    return a.type === 'p2pkh' ? `76a914${hash}88ac` : `a914${hash}87`;
};

/**
 * What a lost race at `address` means for another automatic take to `to`, before any is made:
 *
 * - `gone`: someone else has the gift for good. With our own sweep (`lost.txid`): one of its coins was spent by a
 *   transaction that is not ours and that the network has made final (asked a few times over about ten seconds), and
 *   that transaction pays nothing to `to`. Without one: this tab never signed anything here (the package simply read
 *   as taken), and the newest transaction of the address does not pay `to` (or the history cannot be read).
 * - `mine`: the gift went to `to` after all (this tab's own earlier sweep, or the person's other device).
 * - `unsure`: anything less than that. Nothing more may be taken automatically: ours may still be the one that ends
 *   final, and the person would have two gifts.
 */
export async function lostFor(chain: Chain, address: string, lost: { readonly txid?: string; readonly spent?: readonly OutPointRef[] }, to: string): Promise<'gone' | 'mine' | 'unsure'> {
    const dest = scriptOf(to);
    if (dest === null) return 'unsure';
    if (lost.txid !== undefined) {
        if (chain.spender === undefined || chain.detail === undefined || (lost.spent ?? []).length === 0) return 'unsure';
        let by: string | null = null;
        for (let i = 0; i < 5 && by === null; i++) {
            if (i > 0) await new Promise(res => setTimeout(res, lostWaitMs));
            try {
                by = await chain.spender(lost.spent!, lost.txid);
            } catch {
                by = null;
            }
        }
        if (by === null) return 'unsure';
        if (signed.get(address)?.has(by) === true) return 'mine';
        try {
            const tx = await chain.detail(by);
            if (tx === null) return 'unsure';
            return tx.outputs.some(o => o.script === dest) ? 'mine' : 'gone';
        } catch {
            return 'unsure';
        }
    }
    if (signed.has(address)) return 'unsure';
    const own = scriptOf(address);
    try {
        const newest = chain.past ? (await chain.past(address))[0] : undefined;
        if (newest !== undefined && own !== null && newest.inputs.includes(own) && newest.outputs.some(o => o.script === dest)) return 'mine';
    } catch {
        /* the history cannot be read: nothing was signed here, so nothing of ours can be out there */
    }
    return 'gone';
}
