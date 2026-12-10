/*
 * Taking every gift of a guarded link home at once, from the giver's rescue line: the giver's way back, whatever the
 * number of gifts (a big link's root carries `rootCount`; a root of at most `GIFTS_MAX` gifts is today's shared link).
 * It reads what is left at the link's places, builds as few transactions as the size limit allows, each to ONE
 * address the giver gives, signs every gift's coins with that gift's own key, and sends them one after another. Written to be used by the recovery tool (`src/recover/`) and by a page of the
 * giver's that fetches it on its own, never by a receiver's page.
 *
 * Only a reader made for big links goes through a big link's keys (`giftsOf` refuses such a link on purpose). Nothing
 * here is stored: keys, coins and signed transactions live in memory, the transactions that may still be on their way
 * for the life of the page (`kept`), never a key and never the link. That memory is this page's alone: another tab,
 * a reload or the recovery tool does not know of a take still on its way, and a take from there to another address
 * may then go out beside it. Both pay the giver's own addresses; the network keeps one of them.
 *
 * There is no road here for signing from coins typed or pasted by hand: a take is signed only from a reading this
 * file made of the chain itself (`readLeft`), whose every coin says, as a node told it, whether it carries a token.
 *
 * The chain is handed in, as everywhere in the core. `ManyReader` is what a take may use beyond `Chain`: many
 * places read in one question. Without it, or when it fails, every place is read on its own, three at a time.
 */
import { OP_RETURN, Script, Tx, TxBuilder, calcTxFee, toHex, toHexRev } from 'ecash-lib';
import { parseEcashAddress } from './address';
import { getEcc, deriveKey } from './keys';
import { BIG_GIFTS_MAX, DUST_SATS, FEE_PER_KB, GIFTS_MAX } from './limits';
import { P2PKH_INPUT_BYTES, plainPlace, spendOf, type Spend } from './lock';
import { giftsOf, readFragment } from './link';
import { fromRescue } from './rescue';
import { lockIsSet } from './tx';
import { ChainError, SweepError } from './types';
import type { Chain, ChainErrorCode, Coin, OutPointRef, PackageKey, PackageLink, PackageState, Place, SweepErrorCode, TxLookup } from './types';

/** The most bytes one transaction of a take may have: under the network's 100,000-byte limit for a standard transaction, with room to spare. */
export const TAKE_TX_MAX_BYTES = 95_000;
/** Never more than this, whatever a caller asks: the network relays nothing larger. */
const TX_HARD_MAX_BYTES = 100_000;
/** How many places one batched question asks about. */
export const READ_BATCH = 500;
/** Places read one at a time are read this many at once. */
const READERS = 3;
/** How many times a take is read and built again after the network refused one of its transactions as already spent. */
export const REBUILDS_MAX = 3;

const TXID_RE = /^[0-9a-f]{64}$/;
const op = (o: OutPointRef): string => `${o.txid}:${o.outIdx}`;
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** One gift of a guarded link's root: its index, its key and where it is (always its key's plain place). */
export interface RootGift {
    readonly index: number;
    readonly key: PackageKey;
    readonly place: Place;
}

/**
 * The gifts of a guarded link's root link: the keys of the root secret at index 0, 1, 2 ..., each at its plain place,
 * as the giver's page made them. A big root (`rootCount`) holds that many; a root of at most `GIFTS_MAX` gifts is
 * today's shared link and holds what `giftsOf` says (its count, else nine places). Null for any link of another shape.
 * It cannot tell a root of at most `GIFTS_MAX` from a plain shared link: `guardedRootGifts` decides which text it is.
 */
function rootGiftsOf(link: PackageLink): readonly RootGift[] | null {
    // A guarded link's gifts are plain places of the root secret's keys: never a riddle, a lock time, a token, or a posted link.
    if (link.many !== true || link.guarded !== undefined || link.riddle !== undefined || link.riddleWaits !== undefined || link.opensAt !== undefined || link.item !== undefined || link.spot !== undefined || link.spots !== undefined) return null;
    let n: number;
    if (link.rootCount !== undefined) {
        const c = link.rootCount;
        if (!Number.isInteger(c) || c <= GIFTS_MAX || c > BIG_GIFTS_MAX || link.count !== undefined || link.showAmount !== undefined) return null;
        n = c;
    } else {
        try {
            n = giftsOf(link);
        } catch {
            return null;
        }
        if (!Number.isInteger(n) || n < 2 || n > GIFTS_MAX) return null;
    }
    const out: RootGift[] = [];
    for (let index = 0; index < n; index++) {
        const key = deriveKey(link.secret, index);
        out.push({ index, key, place: plainPlace(key) });
    }
    return out;
}

/**
 * The gifts of a guarded link, from what the giver pasted: its rescue line (`egift-rescue:` and the root link's
 * fragment, `rescue.ts`), whatever the number of gifts; or, for a big link (more than `GIFTS_MAX` gifts), its root link
 * itself, which only a guarded link has. Null for anything else: a plain link, a posted link (its secret is the root of
 * no gift), a riddle or a timed link, text that is no link.
 */
export function guardedRootGifts(pasted: string): { readonly link: PackageLink; readonly gifts: readonly RootGift[] } | null {
    if (typeof pasted !== 'string') return null;
    const text = fromRescue(pasted);
    // `fromRescue` gives back a new text only for a rescue line.
    const rescue = text !== pasted;
    const s = text.trim();
    const at = s.indexOf('#');
    const r = readFragment(at < 0 ? s : s.slice(at));
    if (r.kind !== 'link') return null;
    if (!rescue && r.link.rootCount === undefined) return null;
    const gifts = rootGiftsOf(r.link);
    return gifts === null ? null : { link: r.link, gifts };
}

/** What reading a guarded link's places may use beyond `Chain`. May reject, and is then not relied on. */
export interface ManyReader {
    /** The coins at each address, in the order asked. Rejects when no node answered or a node cannot answer this. */
    readMany?(addresses: readonly string[]): Promise<readonly (readonly Coin[])[]>;
}

/** What one gift's place holds. */
export interface GiftHolding {
    readonly index: number;
    /** Its XEC coins. Only the final ones are spent by a take. */
    readonly coins: readonly Coin[];
    /** Token coins at the place: never spent by a take, so never burned. */
    readonly tokenCoins: number;
}

/** What is left at a guarded link's places, as read now. */
export interface LeftReading {
    /** Every gift whose place holds anything (XEC or a token coin), by index. */
    readonly holdings: readonly GiftHolding[];
    /** Gifts that hold XEC. */
    readonly giftsLeft: number;
    /** The XEC left in them, in sats, final or not. */
    readonly xecSats: bigint;
    /** XEC coins the network has not made final yet: a take leaves them for a later press. */
    readonly arriving: number;
    /** Token coins seen at the places. */
    readonly tokenCoins: number;
    /** Gifts whose place could not be read (no node answered for it): nothing is known of them, and nothing of theirs is taken. */
    readonly unread: readonly number[];
}

/** Readings this file made from the chain: the only ones a take is signed from. */
const fromChain = new WeakSet<LeftReading>();

function reading(holdings: readonly GiftHolding[], unread: readonly number[]): LeftReading {
    const left: LeftReading = {
        holdings,
        giftsLeft: holdings.filter(h => h.coins.length > 0).length,
        xecSats: holdings.reduce((s, h) => s + h.coins.reduce((t, c) => t + c.sats, 0n), 0n),
        arriving: holdings.reduce((s, h) => s + h.coins.filter(c => c.final !== true).length, 0),
        tokenCoins: holdings.reduce((s, h) => s + h.tokenCoins, 0),
        unread: [...unread].sort((a, b) => a - b),
    };
    fromChain.add(left);
    return left;
}

/** Has this coin the shape the builders take? Checked before it is counted, so a malformed answer is never signed from. */
function soundCoin(c: Coin): boolean {
    return (
        c !== null &&
        typeof c === 'object' &&
        typeof c.txid === 'string' &&
        TXID_RE.test(c.txid) &&
        Number.isInteger(c.outIdx) &&
        c.outIdx >= 0 &&
        c.outIdx <= 0xffffffff &&
        typeof c.sats === 'bigint' &&
        c.sats > 0n &&
        typeof c.token === 'boolean'
    );
}

/**
 * Read what is left at the gifts' places: with `many.readMany`, in batches of `READ_BATCH`, one question each; every
 * place a batch did not answer for (it failed, or there is no batch) is read on its own, as a sweep is read,
 * `READERS` at a time, each asked twice before it counts as unread. Every coin at a place is found, whichever
 * transaction brought it.
 *
 * Never rejects: a place no node answered for is listed in `unread`. `onRead`, when given, is told how many places
 * have been read (or given up on) so far, out of how many.
 */
export async function readLeft(chain: Chain, many: ManyReader | undefined, gifts: readonly RootGift[], onRead?: (done: number, of: number) => void): Promise<LeftReading> {
    const found = new Map<number, Map<string, Coin>>();
    let done = 0;
    const tell = (n: number): void => {
        done += n;
        try {
            onRead?.(done, gifts.length);
        } catch {
            /* a listener is a nicety */
        }
    };
    const put = (index: number, coins: readonly Coin[]): void => {
        const at = found.get(index) ?? new Map<string, Coin>();
        for (const c of coins) if (soundCoin(c)) at.set(op(c), c);
        found.set(index, at);
    };
    let pending = [...gifts];

    if (many?.readMany !== undefined) {
        const answered = new Set<number>();
        for (let i = 0; i < pending.length; i += READ_BATCH) {
            const part = pending.slice(i, i + READ_BATCH);
            let rows: readonly (readonly Coin[])[];
            try {
                rows = await many.readMany(part.map(g => g.place.address));
            } catch {
                break;
            }
            if (!Array.isArray(rows) || rows.length !== part.length || rows.some(r => !Array.isArray(r))) break;
            part.forEach((g, j) => {
                put(g.index, rows[j]!);
                answered.add(g.index);
            });
            tell(part.length);
        }
        pending = pending.filter(g => !answered.has(g.index));
    }

    const unread: number[] = [];
    if (pending.length > 0) {
        const readOne = (address: string): Promise<PackageState> => (chain.readChecked ? chain.readChecked(address) : chain.read(address));
        let at = 0;
        const reader = async (): Promise<void> => {
            while (at < pending.length) {
                const g = pending[at++]!;
                let state: PackageState | null = null;
                for (let tryNo = 0; tryNo < 2 && state === null; tryNo++) {
                    try {
                        state = await readOne(g.place.address);
                    } catch {
                        state = null;
                    }
                }
                if (state === null || !Array.isArray(state.coins)) unread.push(g.index);
                else put(g.index, state.coins);
                tell(1);
            }
        };
        await Promise.all(Array.from({ length: READERS }, reader));
    }

    const holdings: GiftHolding[] = [];
    for (const g of gifts) {
        const at = found.get(g.index);
        if (at === undefined || at.size === 0) continue;
        const all = [...at.values()];
        holdings.push({ index: g.index, coins: all.filter(c => !c.token), tokenCoins: all.filter(c => c.token).length });
    }
    return reading(holdings, unread);
}

/** The same reading without some coins (those a take already spent, or may have). */
function without(left: LeftReading, used: ReadonlySet<string>): LeftReading {
    return reading(
        left.holdings.map(h => ({ ...h, coins: h.coins.filter(c => !used.has(op(c))) })),
        left.unread,
    );
}

/** One signed transaction of a take. */
export interface TakeTx {
    readonly raw: Uint8Array;
    readonly txid: string;
    /** The gifts it takes coins from, by index, rising. */
    readonly gifts: readonly number[];
    /** The coins it spends, in input order. */
    readonly spent: readonly OutPointRef[];
    /** What arrives at the destination. */
    readonly sentSats: bigint;
    readonly feeSats: bigint;
}

/** Every transaction of a take, signed and checked. */
export interface TakePlan {
    readonly txs: readonly TakeTx[];
    /** The destination, in its one spelling. */
    readonly to: string;
    /** Token coins left where they are. */
    readonly tokenCoinsSkipped: number;
    /** XEC coins left for a later take because the network has not made them final yet. */
    readonly arriving: number;
}

function varSize(n: number): number {
    return n < 0xfd ? 1 : n <= 0xffff ? 3 : 5;
}

/** The size of a transaction of `n` plain inputs and the one output, known before signing (a signature is always 65 bytes). */
function takeSize(n: number, dest: Script): number {
    return 4 + varSize(n) + n * P2PKH_INPUT_BYTES + varSize(1) + 8 + varSize(dest.bytecode.length) + dest.bytecode.length + 4;
}

/** The destination as a script, refused when it is not an address or is one of the link's own places. */
function destinationOf(to: string, gifts: readonly RootGift[]): { address: string; script: Script } {
    const dest = parseEcashAddress(to);
    if (dest === null) throw new SweepError('bad-address', 'The destination is not a valid ecash: address');
    const script = dest.type === 'p2pkh' ? Script.p2pkh(dest.hash) : Script.p2sh(dest.hash);
    // Every place of the link, holding anything or not: the money would only move to where the root link opens it again.
    const hex = toHex(script.bytecode);
    if (gifts.some(g => g.place.script === hex)) throw new SweepError('bad-address', 'The destination is one of the link\'s own places');
    return { address: dest.address, script };
}

/**
 * Sign the take of everything final that `left` holds to `to`: as few transactions as `maxBytes` allows (at most
 * `TAKE_TX_MAX_BYTES` by default, never over 100,000), the coins shared evenly between them, each transaction paying
 * one output to `to` and nothing else (no marker, as every take this page signs). Every coin is signed with the key of
 * the gift whose place holds it. Token coins are never spent; XEC coins not final yet are left for a later take
 * (`arriving`), so that one coin that may still go away cannot hold up hundreds of others.
 *
 * `left` must be a reading `readLeft` made: nothing else is signed from.
 *
 * Throws `SweepError`: `bad-address` (not an address, or one of the link's own places), `nothing` (no final XEC left),
 * `dust` (a transaction would deliver less than the dust limit, or failed its own checks: nothing of it leaves here).
 * Throws a plain error for a reading not made here, or one that does not hold together.
 */
export function buildTakeAll(p: { readonly gifts: readonly RootGift[]; readonly left: LeftReading; readonly to: string; readonly maxBytes?: number }): TakePlan {
    const { gifts, left } = p;
    if (!fromChain.has(left)) throw new Error('A take is signed only from a reading of the chain');
    const dest = destinationOf(p.to, gifts);
    const maxBytes = Math.min(p.maxBytes ?? TAKE_TX_MAX_BYTES, TX_HARD_MAX_BYTES);
    const byIndex = new Map(gifts.map(g => [g.index, g]));

    // Every final XEC coin with the gift it belongs to, in the gifts' order and each gift's coins by outpoint. A coin
    // read twice (under two places) is a reading that does not hold together: nothing is signed from it.
    const seen = new Set<string>();
    const tokenOutpoints = new Set<string>();
    const inputs: { gift: RootGift; coin: Coin }[] = [];
    let tokenCoinsSkipped = 0;
    let arriving = 0;
    for (const h of [...left.holdings].sort((a, b) => a.index - b.index)) {
        const gift = byIndex.get(h.index);
        if (gift === undefined) throw new Error('A holding names no gift of this link');
        tokenCoinsSkipped += h.tokenCoins;
        const coins = [...h.coins].sort((a, b) => (a.txid < b.txid ? -1 : a.txid > b.txid ? 1 : a.outIdx - b.outIdx));
        for (const c of coins) {
            if (!soundCoin(c)) throw new Error('Malformed coin');
            if (seen.has(op(c))) throw new Error('Duplicate coin');
            seen.add(op(c));
            // A token coin among the XEC is left where it is, and counted.
            if (c.token) {
                tokenOutpoints.add(op(c));
                tokenCoinsSkipped++;
                continue;
            }
            if (c.final !== true) {
                arriving++;
                continue;
            }
            inputs.push({ gift, coin: c });
        }
    }
    if (inputs.length === 0) throw new SweepError('nothing', 'No gift of the link holds final XEC');

    let fit = 0;
    while (takeSize(fit + 1, dest.script) <= maxBytes) fit++;
    if (fit === 0) throw new Error('No input fits in a transaction of that size');
    // As few transactions as fit, the coins shared evenly between them.
    const count = Math.ceil(inputs.length / fit);
    const each = Math.ceil(inputs.length / count);

    const ecc = getEcc();
    const spends = new Map<number, Spend>();
    const spendFor = (g: RootGift): Spend => {
        let s = spends.get(g.index);
        if (s === undefined) {
            if (!sameBytes(ecc.derivePubkey(g.key.sk), g.key.pk)) throw new Error('Inconsistent package key');
            // Throws unless the place is this key's own, in every byte.
            s = spendOf(g.key, g.place);
            if (s.sequence !== undefined || s.locktime !== undefined) throw new Error('A guarded link\'s gifts have no lock time');
            spends.set(g.index, s);
        }
        return s;
    };
    const txs: TakeTx[] = [];
    for (let at = 0; at < inputs.length; at += each) {
        const part = inputs.slice(at, at + each);
        const inputSats = part.reduce((s, x) => s + x.coin.sats, 0n);
        const size = takeSize(part.length, dest.script);
        const fee = calcTxFee(size, FEE_PER_KB);
        const sentSats = inputSats - fee;
        if (sentSats < DUST_SATS) throw new SweepError('dust', 'After the fee, less than the dust limit would arrive');
        const builder = new TxBuilder({
            inputs: part.map(({ gift, coin }) => {
                const spend = spendFor(gift);
                return { input: { prevOut: { txid: coin.txid, outIdx: coin.outIdx }, signData: spend.signData(coin.sats) }, signatory: spend.signatory };
            }),
            outputs: [{ sats: sentSats, script: dest.script }],
        });
        const raw = builder.sign({ ecc }).ser();

        // Held against what was meant, read back from the signed bytes: on any difference nothing of it leaves here.
        const tx = Tx.deser(raw);
        const realFee = inputSats - tx.outputs.reduce((s, o) => s + o.sats, 0n);
        const ok =
            raw.length === size &&
            raw.length <= maxBytes &&
            lockIsSet(tx, part[0]!.gift.place) &&
            tx.inputs.length === part.length &&
            tx.inputs.every((i, n) => {
                const id = typeof i.prevOut.txid === 'string' ? i.prevOut.txid : toHexRev(i.prevOut.txid);
                return id === part[n]!.coin.txid && i.prevOut.outIdx === part[n]!.coin.outIdx && !tokenOutpoints.has(`${id}:${i.prevOut.outIdx}`);
            }) &&
            tx.outputs.length === 1 &&
            sameBytes(tx.outputs[0]!.script.bytecode, dest.script.bytecode) &&
            tx.outputs[0]!.sats === sentSats &&
            tx.outputs.every(o => o.script.bytecode[0] !== OP_RETURN) &&
            sentSats >= DUST_SATS &&
            realFee === fee &&
            realFee >= calcTxFee(raw.length, FEE_PER_KB) &&
            realFee <= 2n * BigInt(raw.length);
        if (!ok) throw new SweepError('dust', 'A signed transaction failed its own checks');
        txs.push({
            raw,
            txid: tx.txid(),
            gifts: [...new Set(part.map(x => x.gift.index))],
            spent: part.map(x => ({ txid: x.coin.txid, outIdx: x.coin.outIdx })),
            sentSats,
            feeSats: realFee,
        });
    }
    // Together they spend every final XEC coin once and pay out all of it but the fees.
    const spentAll = txs.reduce((s, t) => s + t.spent.length, 0);
    const paid = txs.reduce((s, t) => s + t.sentSats + t.feeSats, 0n);
    if (spentAll !== inputs.length || new Set(txs.flatMap(t => t.spent.map(op))).size !== inputs.length || paid !== inputs.reduce((s, x) => s + x.coin.sats, 0n)) {
        throw new SweepError('dust', 'The transactions do not add up');
    }
    return { txs, to: dest.address, tokenCoinsSkipped, arriving };
}

/**
 * What a take of `left` would bring home to `to`: the final XEC coins it would spend, cut into transactions as
 * `buildTakeAll` cuts them, each paying that one address. Without `to` (or with text that is no address), a standard
 * wallet address is assumed (`p2pkh`; a script address is two bytes shorter, so its fee can only be the same or
 * lower). Nothing is signed. `sentSats` is 0 when nothing would
 * arrive above the dust limit.
 */
export function takeAllEstimate(left: LeftReading, to?: string, maxBytes: number = TAKE_TX_MAX_BYTES): { readonly sentSats: bigint; readonly feeSats: bigint; readonly txs: number; readonly coins: number } {
    const coins = left.holdings.flatMap(h => h.coins.filter(c => soundCoin(c) && !c.token && c.final === true));
    if (coins.length === 0) return { sentSats: 0n, feeSats: 0n, txs: 0, coins: 0 };
    const parsed = to === undefined ? null : parseEcashAddress(to);
    const dest = parsed === null ? Script.p2pkh(new Uint8Array(20)) : parsed.type === 'p2pkh' ? Script.p2pkh(parsed.hash) : Script.p2sh(parsed.hash);
    const max = Math.min(maxBytes, TX_HARD_MAX_BYTES);
    let fit = 0;
    while (takeSize(fit + 1, dest) <= max) fit++;
    if (fit === 0) return { sentSats: 0n, feeSats: 0n, txs: 0, coins: coins.length };
    const count = Math.ceil(coins.length / fit);
    const each = Math.ceil(coins.length / count);
    let sent = 0n;
    let fee = 0n;
    let txs = 0;
    for (let at = 0; at < coins.length; at += each) {
        const part = coins.slice(at, at + each);
        const f = calcTxFee(takeSize(part.length, dest), FEE_PER_KB);
        const s = part.reduce((t, c) => t + c.sats, 0n) - f;
        if (s < DUST_SATS) return { sentSats: 0n, feeSats: 0n, txs: 0, coins: coins.length };
        sent += s;
        fee += f;
        txs++;
    }
    return { sentSats: sent, feeSats: fee, txs, coins: coins.length };
}

/**
 * Where one transaction of a take stands:
 * - `sent`: a node has it; sent, not yet final (`settleTakeAll` follows it);
 * - `final`: the network has made it final;
 * - `lost`: the network made another spend of one of its coins final (a receiver took that gift at the same moment):
 *   it moved nothing, and what is still at the places is taken by another take;
 * - `refused`: a node refused it and none knows it (`why` says why), or it was never sent: its coins are where they were;
 * - `unknown`: no answer settled it: it may be out there. Its coins are not signed again until it is settled.
 */
export type TakeTxState = 'sent' | 'final' | 'lost' | 'refused' | 'unknown';

export interface TakeTxResult {
    readonly txid: string;
    readonly gifts: readonly number[];
    readonly spent: readonly OutPointRef[];
    readonly sentSats: bigint;
    readonly feeSats: bigint;
    readonly state: TakeTxState;
    /** Only for `refused`: the network's reason, or `token` when a node would not confirm the transaction leaves every token alone. */
    readonly why?: ChainErrorCode | 'token';
    /** A transaction of an earlier take of this link, looked up (or sent again) before anything new was signed. */
    readonly earlier?: true;
}

export type TakeAllResult =
    /** Nothing was sent. */
    | { readonly kind: 'error'; readonly code: SweepErrorCode | ChainErrorCode; readonly message: string }
    /**
     * Every transaction was tried, in order, after those of an earlier take still on their way (`earlier`).
     * `tokenCoinsSkipped`: token coins left at the places. `arriving`: XEC coins not final yet, left for a later press.
     * `unread`: gifts whose place no node answered for (nothing of theirs was taken). `rebuilt`: how many times the take
     * was read and built again after one of its coins was found already spent.
     */
    | {
          readonly kind: 'tried';
          readonly to: string;
          readonly txs: readonly TakeTxResult[];
          readonly tokenCoinsSkipped: number;
          readonly arriving: number;
          readonly unread: readonly number[];
          readonly rebuilt: number;
      };

/**
 * The transactions of a take that may still be on their way, by link (its first place), for the life of the page: what
 * a later take of the same link settles first. Txids, coins and signed bytes; never a key.
 */
interface Kept {
    readonly tx: TakeTx;
    readonly to: string;
}
const kept = new Map<string, Kept[]>();

/** Forget every take kept in memory. For tests; the app never needs it. */
export function forgetTakes(): void {
    kept.clear();
}

const linkId = (gifts: readonly RootGift[]): string => gifts[0]?.place.address ?? '';
const keep = (id: string, tx: TakeTx, to: string): void => void kept.set(id, [...(kept.get(id) ?? []).filter(k => k.tx.txid !== tx.txid), { tx, to }]);
const drop = (id: string, txid: string): void => {
    const rest = (kept.get(id) ?? []).filter(k => k.tx.txid !== txid);
    if (rest.length > 0) kept.set(id, rest);
    else kept.delete(id);
};

/**
 * The address an earlier take of this link went to, while one of its transactions may still be on its way (kept in
 * memory for the life of the page), else null. A take to another address is refused until it is settled.
 */
export function takeOnItsWay(gifts: readonly RootGift[]): string | null {
    return kept.get(linkId(gifts))?.[0]?.to ?? null;
}

/** The address a take of this link now under way was asked for, else null. Another address is refused until it ends. */
export function takeRunning(gifts: readonly RootGift[]): string | null {
    return running.get(linkId(gifts))?.asked ?? null;
}

async function lookupOf(chain: Chain, txid: string): Promise<TxLookup> {
    if (chain.lookup === undefined) return 'unknown';
    try {
        return await chain.lookup(txid);
    } catch {
        return 'unknown';
    }
}

const resultOf = (t: TakeTx, state: TakeTxState, more: { why?: ChainErrorCode | 'token'; earlier?: true } = {}): TakeTxResult => ({
    txid: t.txid,
    gifts: t.gifts,
    spent: t.spent,
    sentSats: t.sentSats,
    feeSats: t.feeSats,
    state,
    ...more,
});

/**
 * Settle what an earlier take of this link left on its way: a final one is forgotten; one a node knows stays, sent.
 * One no node knows is sent again, the same bytes (harmless if it is out there after all), only when the take now asked
 * for goes to the same address: taken, it stays, sent; refused as already spent, it is forgotten as lost; anything
 * else leaves it as it was, unknown.
 */
async function settleEarlier(chain: Chain, id: string, to: string): Promise<TakeTxResult[]> {
    const out: TakeTxResult[] = [];
    for (const k of [...(kept.get(id) ?? [])]) {
        const lk = await lookupOf(chain, k.tx.txid);
        if (lk === 'final') {
            drop(id, k.tx.txid);
            out.push(resultOf(k.tx, 'final', { earlier: true }));
        } else if (lk === 'seen') {
            out.push(resultOf(k.tx, 'sent', { earlier: true }));
        } else if (lk === 'absent' && k.to === to) {
            try {
                await chain.broadcast(k.tx.raw);
                out.push(resultOf(k.tx, 'sent', { earlier: true }));
            } catch (e) {
                if (e instanceof ChainError && e.code === 'conflict' && (await lookupOf(chain, k.tx.txid)) === 'absent') {
                    drop(id, k.tx.txid);
                    out.push(resultOf(k.tx, 'lost', { earlier: true }));
                } else out.push(resultOf(k.tx, 'unknown', { earlier: true }));
            }
        } else out.push(resultOf(k.tx, 'unknown', { earlier: true }));
    }
    return out;
}

/** Would this signed transaction leave every token alone, by a node's own reading? Asked only where the chain can be asked. */
async function tokensUntouched(chain: Chain, raw: Uint8Array): Promise<'ok' | 'token' | 'offline'> {
    if (chain.validate === undefined) return 'ok';
    try {
        const v = await chain.validate(raw);
        return v.entries.length === 0 && v.failedParsings === 0 && v.outputs.every(o => o === null) ? 'ok' : 'token';
    } catch {
        return 'offline';
    }
}

const running = new Map<string, { asked: string; run: Promise<TakeAllResult> }>();

export interface TakeAllParams {
    readonly chain: Chain;
    readonly many?: ManyReader | undefined;
    /** Every gift of the link (`guardedRootGifts`). */
    readonly gifts: readonly RootGift[];
    readonly to: string;
    /** A reading `readLeft` made just before; read here when absent. */
    readonly left?: LeftReading | undefined;
    readonly maxBytes?: number | undefined;
    /** Told after each transaction a node took, with what has been tried so far. */
    readonly onSent?: ((so: readonly TakeTxResult[]) => void) | undefined;
}

async function takeAllOnce(p: TakeAllParams): Promise<TakeAllResult> {
    const { chain, gifts } = p;
    const id = linkId(gifts);
    let to: string;
    try {
        to = destinationOf(p.to, gifts).address;
    } catch (e) {
        return { kind: 'error', code: 'bad-address', message: (e as Error).message };
    }
    const out: TakeTxResult[] = await settleEarlier(chain, id, to);
    // While a transaction of an earlier take may still be on its way, a take to another address could leave two of
    // them out there, either of which may win: it waits until they are settled (a take to the earlier address sends
    // them again).
    const still = kept.get(id) ?? [];
    if (still.some(k => k.to !== to)) return { kind: 'error', code: 'rejected', message: 'An earlier take of this link to another address may still be on its way' };
    // Coins of a transaction a node took, or may have taken: never signed again here.
    const used = new Set(still.flatMap(k => k.tx.spent.map(op)));

    const read = p.left ?? (await readLeft(chain, p.many, gifts));
    const unread = new Set(read.unread);
    // Nothing found while some places went unread: not "nothing there", which it may not be.
    if (read.giftsLeft === 0 && read.unread.length > 0 && out.length === 0) return { kind: 'error', code: 'offline', message: 'No node answered for some of the places' };
    const opts = p.maxBytes === undefined ? {} : { maxBytes: p.maxBytes };
    let plan: TakePlan;
    try {
        plan = buildTakeAll({ gifts, left: fromChain.has(read) ? without(read, used) : read, to, ...opts });
    } catch (e) {
        const arriving = read.arriving;
        // Nothing to sign now, but something to say: earlier transactions, or coins still arriving.
        if (e instanceof SweepError && e.code === 'nothing' && (out.length > 0 || arriving > 0)) return { kind: 'tried', to, txs: out, tokenCoinsSkipped: read.tokenCoins, arriving, unread: [...unread], rebuilt: 0 };
        if (e instanceof SweepError) return { kind: 'error', code: e.code, message: e.message };
        return { kind: 'error', code: 'rejected', message: 'What was read could not be signed from' };
    }

    let rebuilt = 0;
    let queue = [...plan.txs];
    const tell = (): void => {
        try {
            p.onSent?.([...out]);
        } catch {
            /* a listener is a nicety */
        }
    };
    const sent = (t: TakeTx, state: 'sent' | 'unknown'): void => {
        for (const o of t.spent) used.add(op(o));
        keep(id, t, to);
        out.push(resultOf(t, state));
        if (state === 'sent') tell();
    };
    /** Read the places of `t` and of those not sent yet again, each read as `readLeft` reads. */
    const readAgain = async (t: TakeTx): Promise<LeftReading> => {
        const again = new Set([...t.gifts, ...queue.flatMap(q => q.gifts)]);
        const fresh = await readLeft(chain, p.many, gifts.filter(g => again.has(g.index)));
        for (const i of fresh.unread) unread.add(i);
        return fresh;
    };
    /** Build what was not sent anew from a fresh reading, without what this take already sent or may have. */
    const rebuildFrom = (fresh: LeftReading, t: TakeTx): void => {
        rebuilt++;
        try {
            queue = [...buildTakeAll({ gifts, left: without(fresh, used), to, ...opts }).txs];
        } catch (e) {
            // Nothing left to take there: what was sent stands. Anything else: those not sent are said, not dropped.
            if (!(e instanceof SweepError && e.code === 'nothing')) for (const q of [t, ...queue]) out.push(resultOf(q, 'refused', { why: 'rejected' }));
            queue = [];
        }
    };

    while (queue.length > 0) {
        const t = queue.shift()!;
        const tokens = await tokensUntouched(chain, t.raw);
        if (tokens === 'token') {
            out.push(resultOf(t, 'refused', { why: 'token' }));
            continue;
        }
        if (tokens === 'offline') {
            // A node would not look at it. When one of its coins is gone since the reading, that is why: built anew.
            if (rebuilt < REBUILDS_MAX) {
                const fresh = await readAgain(t);
                const live = new Set(fresh.holdings.flatMap(h => h.coins.map(op)));
                if (!t.spent.every(o => live.has(op(o)))) {
                    rebuildFrom(fresh, t);
                    continue;
                }
            }
            out.push(resultOf(t, 'refused', { why: 'offline' }));
            continue;
        }
        try {
            await chain.broadcast(t.raw);
            sent(t, 'sent');
            continue;
        } catch (e) {
            const code: ChainErrorCode = e instanceof ChainError ? e.code : 'offline';
            // Whatever the error said, the transaction may be out there: a node is asked about it before anything else.
            const lk = await lookupOf(chain, t.txid);
            if (lk === 'seen' || lk === 'final') {
                sent(t, 'sent');
                continue;
            }
            if (code === 'conflict' && rebuilt < REBUILDS_MAX) {
                // One of its coins is already spent: a receiver took a gift at the same moment. Read the places again and
                // build what was not sent anew without it.
                rebuildFrom(await readAgain(t), t);
                continue;
            }
            // Refused in so many words, and no node knows it: nothing went. Any other case may have gone.
            if (code !== 'offline' && lk === 'absent') out.push(resultOf(t, 'refused', { why: code }));
            else sent(t, 'unknown');
        }
    }
    return { kind: 'tried', to, txs: out, tokenCoinsSkipped: plan.tokenCoinsSkipped, arriving: plan.arriving, unread: [...unread].sort((a, b) => a - b), rebuilt };
}

/**
 * Take everything a guarded link holds home, to ONE address.
 *
 * First the transactions an earlier take of the same link left on their way are settled (`settleEarlier`); while one
 * may still be out there, a take to another address is refused. Then what is left is read (unless `left` is given),
 * every transaction is signed, and for each in turn a node is asked that it leaves every token alone (where the chain
 * can be asked), and it is sent. A transaction one of whose coins is found already spent (a receiver took that gift at
 * the same moment) makes the take read those places again and build what was not sent anew without it, at most
 * `REBUILDS_MAX` times. Each result says `sent` (not yet final) at best: `settleTakeAll` follows them.
 *
 * The guard is not asked anything: a gift it hands out while the take runs is one a receiver takes at the same
 * moment, and is left out as above. A second call while one runs for the same link gets the same answer when it asks
 * for the same address; another is refused.
 */
export function takeAll(p: TakeAllParams): Promise<TakeAllResult> {
    const id = linkId(p.gifts);
    const asked = parseEcashAddress(p.to)?.address ?? p.to.trim().toLowerCase();
    const now = running.get(id);
    if (now !== undefined) {
        if (now.asked === asked) return now.run;
        return Promise.resolve({ kind: 'error', code: 'rejected', message: 'Another take of this link is under way' });
    }
    const run = takeAllOnce(p).finally(() => running.delete(id));
    running.set(id, { asked, run });
    return run;
}

/**
 * Follow the transactions of a take that a node has, or may have, until the network says: `final`, or `lost` when
 * another spend of one of its coins became final. Either way the take no longer keeps it in memory. What has no verdict
 * within `timeoutMs` stays as it was (`sent` is "sent, not yet final"). Results of any other state are given back unchanged.
 */
export async function settleTakeAll(chain: Chain, gifts: readonly RootGift[], txs: readonly TakeTxResult[], opts: { readonly timeoutMs?: number } = {}): Promise<readonly TakeTxResult[]> {
    const id = linkId(gifts);
    const byIndex = new Map(gifts.map(g => [g.index, g]));
    return Promise.all(
        txs.map(async t => {
            if (t.state !== 'sent' && t.state !== 'unknown') return t;
            const place = byIndex.get(t.gifts[0] ?? -1)?.place;
            if (place === undefined) return t;
            try {
                const v = await chain.settle(t.txid, place.address, { outpoints: t.spent, ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }) });
                if (v === 'final' || v === 'invalid') {
                    drop(id, t.txid);
                    return { ...t, state: v === 'final' ? ('final' as const) : ('lost' as const) };
                }
            } catch {
                /* no verdict: as it was */
            }
            return t;
        }),
    );
}
