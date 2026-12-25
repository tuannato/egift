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
 * It takes the XEC, and leaves every token coin where it is, unless it is asked to bring the tokens too (`tokens`).
 * Then each token travels in a transaction of its own, whose one SEND names it and carries every atom of the coins it
 * spends, held to that after signing and cleared by a node before it goes (`tokenTx.ts`).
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
import { BIG_GIFTS_MAX, DUST_SATS, FEE_PER_KB, FLOOR_SATS, GIFTS_MAX, MAX_TOKEN_INPUTS, PAY_MAX, paymentSizes } from './limits';
import { P2PKH_INPUT_BYTES, plainPlace, spendOf, type Spend } from './lock';
import { giftsOf, readFragment } from './link';
import { fromRescue } from './rescue';
import { MAX_TOKEN_OUTPUTS, isCleanSend, isMovableToken, isSendOf, outputBytes, sendScript, splitAtoms, type SendMeant } from './tokenTx';
import { lockIsSet } from './tx';
import { ChainError, SweepError } from './types';
import type { Chain, ChainErrorCode, Coin, OutPointRef, PackageKey, PackageLink, PackageState, Place, SweepErrorCode, TokenKind, TxLookup } from './types';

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

/** What one gift's place holds. Made by `readLeft`. */
export interface GiftHolding {
    readonly index: number;
    /** Its XEC coins. Only the final ones are spent by a take. */
    readonly coins: readonly Coin[];
    /** Its token coins, final or not. A take leaves them where they are unless it is asked to bring them. */
    readonly tokens: readonly Coin[];
    /** How many they are. */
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
    /** Token coins seen at the places: the three counts below, together. */
    readonly tokenCoins: number;
    /** Token coins a take can bring home now: final, of a kind this page moves. */
    readonly tokensReady: number;
    /** Token coins it could bring once the network has made them final. */
    readonly tokensArriving: number;
    /** Token coins this page does not move (`sortTokens`). */
    readonly tokensStuck: number;
    /** Gifts whose place could not be read (no node answered for it): nothing is known of them, and nothing of theirs is taken. */
    readonly unread: readonly number[];
}

/** Readings this file made from the chain: the only ones a take is signed from. */
const fromChain = new WeakSet<LeftReading>();

const byOutpoint = (a: Coin, b: Coin): number => (a.txid < b.txid ? -1 : a.txid > b.txid ? 1 : a.outIdx - b.outIdx);

/** A coin a take spends, with the index of the gift whose place holds it. */
export interface Input {
    readonly index: number;
    readonly coin: Coin;
}

/** The final coins of one token over all the places, cut into the parts that travel together. */
interface TokenParts {
    readonly tokenId: string;
    readonly kind: TokenKind;
    readonly parts: readonly (readonly Input[])[];
}

/**
 * The token coins of a link's places, sorted: those to bring home by token, at most `most` coins in one part and the
 * coins shared evenly between the parts, and a count of the others. `stuck` are the coins this page does not move: a
 * mint baton, a kind it does not know, no atoms, a token whose coins disagree about its kind, or more of a token than
 * one transaction's outputs can carry. `arriving` could move but are not final yet.
 */
function sortTokens(holdings: readonly GiftHolding[], most: number = MAX_TOKEN_INPUTS): { readonly tokens: readonly TokenParts[]; readonly ready: number; readonly arriving: number; readonly stuck: number } {
    const all: Input[] = [...holdings].sort((a, b) => a.index - b.index).flatMap(h => [...h.tokens].sort(byOutpoint).map(coin => ({ index: h.index, coin })));
    const kinds = new Map<string, Set<string>>();
    for (const { coin } of all) {
        const info = coin.tokenInfo;
        if (info !== undefined) kinds.set(info.tokenId, (kinds.get(info.tokenId) ?? new Set()).add(info.kind));
    }
    const byId = new Map<string, Input[]>();
    let ready = 0;
    let arriving = 0;
    let stuck = 0;
    for (const x of all) {
        const id = x.coin.tokenInfo?.tokenId;
        if (typeof id !== 'string' || !TXID_RE.test(id) || !isMovableToken(x.coin, id) || kinds.get(id)!.size !== 1) stuck++;
        else if (x.coin.final !== true) arriving++;
        else byId.set(id, [...(byId.get(id) ?? []), x]);
    }
    const tokens: TokenParts[] = [];
    for (const [tokenId, coins] of byId) {
        const kind = coins[0]!.coin.tokenInfo!.kind as TokenKind;
        let at = 0;
        const parts = paymentSizes(coins.length, most).map(n => coins.slice(at, (at += n)));
        if (parts.some(part => splitAtoms(kind, atomsOf(part)).length > MAX_TOKEN_OUTPUTS)) {
            stuck += coins.length;
            continue;
        }
        ready += coins.length;
        tokens.push({ tokenId, kind, parts });
    }
    return { tokens, ready, arriving, stuck };
}
const atomsOf = (part: readonly Input[]): bigint => part.reduce((s, x) => s + (x.coin.tokenInfo?.atoms ?? 0n), 0n);
const satsOf = (part: readonly Input[]): bigint => part.reduce((s, x) => s + x.coin.sats, 0n);

function reading(holdings: readonly GiftHolding[], unread: readonly number[]): LeftReading {
    const tokens = sortTokens(holdings);
    const left: LeftReading = {
        holdings,
        giftsLeft: holdings.filter(h => h.coins.length > 0).length,
        xecSats: holdings.reduce((s, h) => s + h.coins.reduce((t, c) => t + c.sats, 0n), 0n),
        arriving: holdings.reduce((s, h) => s + h.coins.filter(c => c.final !== true).length, 0),
        tokenCoins: holdings.reduce((s, h) => s + h.tokenCoins, 0),
        tokensReady: tokens.ready,
        tokensArriving: tokens.arriving,
        tokensStuck: tokens.stuck,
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

/** What tells one coin of an answer from another: its outpoint, and for a token coin all that was said of its token. The same coin told in two ways stays two. */
function saidOf(c: Coin): string {
    if (!c.token) return op(c);
    const i = c.tokenInfo;
    return `${op(c)}|${i === undefined ? '' : `${i.tokenId}/${i.kind}/${i.atoms}/${i.baton}`}`;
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
        for (const c of coins) if (soundCoin(c)) at.set(saidOf(c), c);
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
        holdings.push(holding(g.index, all.filter(c => !c.token), all.filter(c => c.token)));
    }
    return reading(holdings, unread);
}

const holding = (index: number, coins: readonly Coin[], tokens: readonly Coin[]): GiftHolding => ({ index, coins, tokens, tokenCoins: tokens.length });

/** The same reading without some coins, XEC or token (those a take already spent, or may have). */
function without(left: LeftReading, used: ReadonlySet<string>): LeftReading {
    const free = (c: Coin): boolean => !used.has(op(c));
    return reading(
        left.holdings.map(h => holding(h.index, h.coins.filter(free), h.tokens.filter(free))),
        left.unread,
    );
}

/** The same reading with the places in `asked` as `fresh` read them, and every other place as it was. */
function renewed(left: LeftReading, fresh: LeftReading, asked: ReadonlySet<number>): LeftReading {
    return reading([...left.holdings.filter(h => !asked.has(h.index)), ...fresh.holdings], [...left.unread.filter(i => !asked.has(i)), ...fresh.unread]);
}

/** One signed transaction of a take. */
export interface TakeTx {
    readonly raw: Uint8Array;
    readonly txid: string;
    /** The gifts it takes coins from, by index, rising. */
    readonly gifts: readonly number[];
    /** The coins it spends, in input order. */
    readonly spent: readonly OutPointRef[];
    /** Everything that arrives at the destination, in sats: the sats on token coins included. */
    readonly sentSats: bigint;
    readonly feeSats: bigint;
    /** The one token it carries, when it carries one, and how many token coins it spends. */
    readonly token?: TakeToken;
}

export interface TakeToken extends SendMeant {
    readonly coins: number;
}

/** Token coins that would travel together, and cannot yet: their own sats and the link's free XEC coins do not pay for it. */
export interface TokenShort {
    readonly tokenId: string;
    /** The gifts whose places hold them, rising. */
    readonly gifts: readonly number[];
    /** How many token coins. */
    readonly coins: number;
    /** What their own sats lack. A coin added to pay costs its own bytes on top. */
    readonly lacksSats: bigint;
    /** XEC already on its way to the link will pay for them once it is final. */
    readonly waiting: boolean;
}

/** Every transaction of a take, signed and checked. */
export interface TakePlan {
    /** Those that carry a token first, then the XEC. */
    readonly txs: readonly TakeTx[];
    /** The destination, in its one spelling. */
    readonly to: string;
    /** Token coins left where they are. */
    readonly tokenCoinsSkipped: number;
    /** XEC coins left for a later take because the network has not made them final yet. */
    readonly arriving: number;
    /** Tokens that wait for XEC to pay their way. Empty for a take of the XEC alone. */
    readonly short: readonly TokenShort[];
    /** Final XEC coins left because less than the dust limit would arrive. Always 0 for a take of the XEC alone, which throws `dust`. */
    readonly xecDust: number;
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

/** One transaction of a take before it is signed: what it spends, what it pays, and its exact size. */
export interface TxMeant {
    readonly inputs: readonly Input[];
    readonly outputs: readonly { readonly sats: bigint; readonly script: Script }[];
    readonly size: number;
    readonly sentSats: bigint;
    readonly feeSats: bigint;
    readonly token?: { readonly meant: TakeToken; readonly kind: TokenKind; readonly amounts: readonly bigint[] };
}

/** Everything a press would send, before anything is signed. */
interface TakeMeant {
    readonly txs: readonly TxMeant[];
    readonly short: readonly TokenShort[];
    /** The final XEC coins, whichever transaction spends them. */
    readonly xecCoins: number;
    /** How the XEC no token transaction uses goes: `nothing` when there is none, `dust` when a transaction of it would deliver less than the dust limit. */
    readonly xec: 'goes' | 'nothing' | 'dust';
    /** Final XEC coins no transaction spends. */
    readonly xecLeft: number;
    readonly arriving: number;
    /** Every token coin of the reading, by outpoint. */
    readonly tokenOutpoints: ReadonlySet<string>;
}

/** Room kept in a transaction for a SEND, its token outputs and the coins that pay the fee, beside its token coins. */
const TOKEN_TX_ROOM = 5_000;

/**
 * One transaction that brings `coins` of one token home, `fees` paying beside them, or the sats it lacks (a bigint).
 * Output 0 is the SEND; then the token at the dust limit an output; then the rest of the sats, on an output of its own
 * when it is at least the dust limit, else on the last token output.
 */
function tokenTx(token: { readonly tokenId: string; readonly kind: TokenKind }, coins: readonly Input[], fees: readonly Input[], dest: Script): TxMeant | bigint {
    const { tokenId, kind } = token;
    const atoms = atomsOf(coins);
    const amounts = splitAtoms(kind, atoms);
    const inputs = [...coins, ...fees];
    const send = sendScript(kind, tokenId, amounts, null);
    const sizeFor = (paying: number): number => 4 + varSize(inputs.length) + inputs.length * P2PKH_INPUT_BYTES + varSize(1 + paying) + outputBytes(send) + paying * outputBytes(dest) + 4;
    const over = (size: number): bigint => satsOf(inputs) - DUST_SATS * BigInt(amounts.length) - calcTxFee(size, FEE_PER_KB);
    let size = sizeFor(amounts.length + 1);
    let rest = over(size);
    const fused = rest < DUST_SATS;
    if (fused) {
        size = sizeFor(amounts.length);
        rest = over(size);
        if (rest < 0n) return -rest;
    }
    const outputs = [
        { sats: 0n, script: send },
        ...amounts.map((_, i) => ({ sats: DUST_SATS + (fused && i === amounts.length - 1 ? rest : 0n), script: dest })),
        ...(fused ? [] : [{ sats: rest, script: dest }]),
    ];
    const meant: TakeToken = { tokenId, atoms, coins: coins.length, ...(fused ? { fused: true as const } : {}) };
    return { inputs, outputs, size, sentSats: DUST_SATS * BigInt(amounts.length) + rest, feeSats: calcTxFee(size, FEE_PER_KB), token: { meant, kind, amounts } };
}

/**
 * `coins` of one token in a transaction that pays for itself: by their own sats when these are enough, else with the
 * smallest coin of `pool` that pays alone, so that a coin paid in for another token is left to it; where none does, with
 * coins of `pool` from the smallest up, only as many as it takes. Those used leave the pool. The sats lacking when even
 * the whole pool does not pay: then the pool is as it was.
 */
function paidTokenTx(token: { readonly tokenId: string; readonly kind: TokenKind }, coins: readonly Input[], pool: Input[], dest: Script): TxMeant | bigint {
    let tx = tokenTx(token, coins, [], dest);
    // A coin worth no more than its own bytes pays for nothing.
    const paying = pool.filter(x => x.coin.sats > BigInt(P2PKH_INPUT_BYTES)).sort((a, b) => (a.coin.sats < b.coin.sats ? -1 : a.coin.sats > b.coin.sats ? 1 : byOutpoint(a.coin, b.coin)));
    const lacks = typeof tx === 'bigint' ? tx + BigInt(P2PKH_INPUT_BYTES) : 0n;
    const alone = paying.find(x => x.coin.sats >= lacks);
    const order = alone === undefined ? paying : [alone];
    const fees: Input[] = [];
    while (typeof tx === 'bigint' && fees.length < order.length) {
        fees.push(order[fees.length]!);
        tx = tokenTx(token, coins, fees, dest);
    }
    if (typeof tx !== 'bigint') for (const x of fees) pool.splice(pool.indexOf(x), 1);
    return tx;
}

/** What the tokens of a take do: the transactions that go, those that cannot yet, and the final XEC coins neither uses. */
interface TokensMeant {
    readonly txs: readonly TxMeant[];
    readonly short: readonly TokenShort[];
    readonly free: readonly Input[];
}

/**
 * Every token's transactions, paid by `final` coins; what these do not pay for waits for coins `coming`, or is short.
 * Those that pay for themselves or that one coin pays for come first, then those that take several: a coin paid in for
 * one token is not used up beside others by a larger one. Among these the one that lacks most chooses first: what pays
 * for it pays for a smaller one too, which can use coins the larger one cannot.
 *
 * Where that leaves nothing short of XEC, all that can go now goes. Else it is looked at once more, each token left to
 * the coin still coming where that pays with less than the final ones do: a coin paid in for a larger need is then not
 * used by a smaller one whose own is seconds away. That way is taken where it leaves less to ask for, and a token that
 * could go now may wait in it: only where no final coin is left over that would pay for it.
 */
function tokensMeant(tokens: readonly TokenParts[], final: readonly Input[], coming: readonly Input[], dest: Script): TokensMeant {
    const parts = tokens.flatMap(token =>
        token.parts.map(part => {
            const alone = tokenTx(token, part, [], dest);
            return { token, part, lacks: typeof alone === 'bigint' ? alone : 0n };
        }),
    );
    /** The one that lacks most first; those that lack the same, in the order of the places. What goes is still listed in that order. */
    const byNeed = [...parts.entries()].sort(([i, a], [j, b]) => (a.lacks > b.lacks ? -1 : a.lacks < b.lacks ? 1 : i - j));
    const fees = (tx: TxMeant): readonly Input[] => tx.inputs.filter(x => !x.coin.token);
    const costs = (tx: TxMeant): bigint => satsOf(fees(tx));
    type Pool = 'final' | 'coming';
    const plan = (patient: boolean): TokensMeant => {
        const pools: Record<Pool, readonly Input[]> = { final, coming };
        /** Each part's transaction, once something pays for it, and whether that is there now or still coming. */
        const ways = new Map<number, { readonly tx: TxMeant; readonly by: Pool }>();
        const pay = (from: readonly Pool[]): void => {
            for (const most of [1, Infinity]) {
                for (const [i, { token, part }] of byNeed) {
                    if (ways.has(i)) continue;
                    let best: { readonly tx: TxMeant; readonly by: Pool; readonly rest: readonly Input[] } | undefined;
                    for (const by of from) {
                        const rest = [...pools[by]];
                        const tx = paidTokenTx(token, part, rest, dest);
                        if (typeof tx === 'bigint' || fees(tx).length > most) continue;
                        if (best === undefined || costs(tx) < costs(best.tx)) best = { tx, by, rest };
                    }
                    if (best === undefined) continue;
                    pools[best.by] = best.rest;
                    ways.set(i, best);
                }
            }
        };
        if (patient) {
            pay(['final', 'coming']);
            // Final coins nobody uses are offered to those that wait, before they go home as XEC alone.
            const waits = [...ways].filter(([, w]) => w.by === 'coming');
            for (const [i] of waits) ways.delete(i);
            pay(['final']);
            // The coins still coming of those that go now are free again: for one that is still short.
            const freed: Input[] = [];
            for (const [i, w] of waits) {
                if (ways.has(i)) freed.push(...fees(w.tx));
                else ways.set(i, w);
            }
            pools.coming = [...pools.coming, ...freed];
            pay(['coming']);
        } else {
            pay(['final']);
            pay(['coming']);
        }
        return {
            txs: parts.flatMap((_, i) => (ways.get(i)?.by === 'final' ? [ways.get(i)!.tx] : [])),
            short: parts.flatMap(({ token, part, lacks }, i) => {
                const by = ways.get(i)?.by;
                if (by === 'final') return [];
                return [{ tokenId: token.tokenId, gifts: [...new Set(part.map(x => x.index))], coins: part.length, lacksSats: lacks, waiting: by === 'coming' }];
            }),
            free: pools.final,
        };
    };
    const asks = (p: TokensMeant): number => p.short.filter(x => !x.waiting).length;
    const now = plan(false);
    if (asks(now) === 0 || coming.length === 0) return now;
    const patient = plan(true);
    return asks(patient) < asks(now) ? patient : now;
}

/**
 * What a press sends, worked out from a reading: the one place it is decided, for the take, for the amount said before
 * it, and for every time it is built again. With `tokens`, the transactions that carry a token come first, one token
 * each; then the XEC no such transaction uses, in as few transactions as `maxBytes` allows, its coins shared evenly.
 * Nothing is signed here. Throws for a reading that does not hold together: a coin in it twice, under two places or
 * both as XEC and as a token.
 */
function meanTake(left: LeftReading, dest: Script, maxBytes: number, tokens: boolean): TakeMeant {
    // Every final XEC coin with the gift it belongs to, in the gifts' order and each gift's coins by outpoint. A coin
    // read twice (under two places) is a reading that does not hold together: nothing is signed from it.
    const seen = new Set<string>();
    const tokenOutpoints = new Set<string>();
    const xec: Input[] = [];
    const onTheWay: Input[] = [];
    const once = (c: Coin): void => {
        if (!soundCoin(c)) throw new Error('Malformed coin');
        if (seen.has(op(c))) throw new Error('Duplicate coin');
        seen.add(op(c));
    };
    for (const h of [...left.holdings].sort((a, b) => a.index - b.index)) {
        for (const coin of [...h.coins].sort(byOutpoint)) {
            once(coin);
            // A token coin among the XEC is left where it is.
            if (coin.token) tokenOutpoints.add(op(coin));
            else (coin.final === true ? xec : onTheWay).push({ index: h.index, coin });
        }
        for (const coin of h.tokens) {
            once(coin);
            tokenOutpoints.add(op(coin));
        }
    }

    const most = Math.max(1, Math.min(MAX_TOKEN_INPUTS, Math.floor((maxBytes - TOKEN_TX_ROOM) / P2PKH_INPUT_BYTES)));
    const { txs, short, free } = tokens ? tokensMeant(sortTokens(left.holdings, most).tokens, xec, onTheWay, dest) : { txs: [], short: [], free: xec };

    const about = { txs, short, xecCoins: xec.length, arriving: onTheWay.length, tokenOutpoints };
    if (free.length === 0) return { ...about, xec: 'nothing', xecLeft: 0 };
    let fit = 0;
    while (takeSize(fit + 1, dest) <= maxBytes) fit++;
    if (fit === 0) throw new Error('No input fits in a transaction of that size');
    // As few transactions as fit, the coins shared evenly between them.
    const count = Math.ceil(free.length / fit);
    const each = Math.ceil(free.length / count);
    const xecTxs: TxMeant[] = [];
    for (let at = 0; at < free.length; at += each) {
        const inputs = free.slice(at, at + each);
        const size = takeSize(inputs.length, dest);
        const feeSats = calcTxFee(size, FEE_PER_KB);
        const sentSats = satsOf(inputs) - feeSats;
        if (sentSats < DUST_SATS) return { ...about, xec: 'dust', xecLeft: free.length };
        xecTxs.push({ inputs, outputs: [{ sats: sentSats, script: dest }], size, sentSats, feeSats });
    }
    return { ...about, txs: [...txs, ...xecTxs], xec: 'goes', xecLeft: 0 };
}

/** One output, to the destination, and nothing else. */
const xecAlone = (tx: Tx, m: TxMeant, dest: Script): boolean =>
    tx.outputs.length === 1 && sameBytes(tx.outputs[0]!.script.bytecode, dest.bytecode) && tx.outputs[0]!.sats === m.sentSats && tx.outputs.every(o => o.script.bytecode[0] !== OP_RETURN) && m.sentSats >= DUST_SATS;

/** Output 0 one SEND of this token, for every atom of the inputs; every other output to the destination, at the dust limit or more. */
const carriesToken = (tx: Tx, m: TxMeant, token: NonNullable<TxMeant['token']>, dest: Script): boolean => {
    const atoms = atomsOf(m.inputs.filter(x => x.coin.token));
    const paying = tx.outputs.slice(1);
    return (
        tx.outputs.length === m.outputs.length &&
        tx.outputs[0]!.sats === 0n &&
        tx.outputs[0]!.script.bytecode[0] === OP_RETURN &&
        isSendOf(tx.outputs[0]!.script, token.kind, token.meant.tokenId, token.amounts) &&
        token.amounts.reduce((s, a) => s + a, 0n) === atoms &&
        token.meant.atoms === atoms &&
        paying.length === token.amounts.length + (token.meant.fused === true ? 0 : 1) &&
        paying.every((o, i) => sameBytes(o.script.bytecode, dest.bytecode) && o.sats === m.outputs[i + 1]!.sats && o.sats >= DUST_SATS)
    );
};

/**
 * Are these signed bytes the transaction that was meant? Read back from the bytes: their size, their inputs in order (a
 * token coin only where its own token is carried), their outputs, what they pay and their fee. `tokenOutpoints`: every
 * token coin of the reading.
 */
export function isAsMeant(raw: Uint8Array, m: TxMeant, o: { readonly dest: Script; readonly place: Place; readonly maxBytes: number; readonly tokenOutpoints: ReadonlySet<string> }): boolean {
    const tx = Tx.deser(raw);
    const paidOut = tx.outputs.reduce((s, x) => s + x.sats, 0n);
    const realFee = satsOf(m.inputs) - paidOut;
    return (
        raw.length === m.size &&
        raw.length <= o.maxBytes &&
        lockIsSet(tx, o.place) &&
        new Set(m.inputs.map(x => op(x.coin))).size === m.inputs.length &&
        tx.inputs.length === m.inputs.length &&
        tx.inputs.every((i, n) => {
            const id = typeof i.prevOut.txid === 'string' ? i.prevOut.txid : toHexRev(i.prevOut.txid);
            const { coin } = m.inputs[n]!;
            if (id !== coin.txid || i.prevOut.outIdx !== coin.outIdx) return false;
            // A token coin only where its own token is carried; else plain XEC alone.
            if (!coin.token) return !o.tokenOutpoints.has(op(coin));
            return m.token !== undefined && isMovableToken(coin, m.token.meant.tokenId) && coin.tokenInfo!.kind === m.token.kind;
        }) &&
        (m.token === undefined ? xecAlone(tx, m, o.dest) : carriesToken(tx, m, m.token, o.dest)) &&
        paidOut === m.sentSats &&
        realFee === m.feeSats &&
        realFee >= calcTxFee(raw.length, FEE_PER_KB) &&
        realFee <= 2n * BigInt(raw.length)
    );
}

/**
 * Sign the take of everything final that `left` holds to `to`: as few transactions as `maxBytes` allows (at most
 * `TAKE_TX_MAX_BYTES` by default, never over 100,000), the coins shared evenly between them, each transaction paying
 * one output to `to` and nothing else (no marker, as every take this page signs). Every coin is signed with the key of
 * the gift whose place holds it. Token coins are not spent; XEC coins not final yet are left for a later take
 * (`arriving`), so that one coin that may still go away cannot hold up hundreds of others.
 *
 * With `tokens`, the final token coins this page moves come home too, in transactions of their own that go first: one
 * token each, at most `MAX_TOKEN_INPUTS` of its coins, paid by the coins' own sats and, where these are not enough, by
 * plain coins of the link. What still cannot pay is not built, and said (`short`).
 *
 * `left` must be a reading `readLeft` made: nothing else is signed from.
 *
 * Throws `SweepError`: `bad-address` (not an address, or one of the link's own places), `nothing` (no final XEC left),
 * `dust` (a transaction would deliver less than the dust limit, or failed its own checks: nothing of it leaves here),
 * `token` (one that carries a token failed its own checks). With `tokens`, XEC that is not there or is too little is no
 * error: the plan holds the rest, or no transaction at all.
 * Throws a plain error for a reading not made here, or one that does not hold together.
 */
export function buildTakeAll(p: { readonly gifts: readonly RootGift[]; readonly left: LeftReading; readonly to: string; readonly maxBytes?: number; readonly tokens?: boolean }): TakePlan {
    const { gifts, left } = p;
    if (!fromChain.has(left)) throw new Error('A take is signed only from a reading of the chain');
    const dest = destinationOf(p.to, gifts);
    const maxBytes = Math.min(p.maxBytes ?? TAKE_TX_MAX_BYTES, TX_HARD_MAX_BYTES);
    const byIndex = new Map(gifts.map(g => [g.index, g]));
    if (left.holdings.some(h => !byIndex.has(h.index))) throw new Error('A holding names no gift of this link');

    const meant = meanTake(left, dest.script, maxBytes, p.tokens === true);
    if (p.tokens !== true) {
        if (meant.xec === 'nothing') throw new SweepError('nothing', 'No gift of the link holds final XEC');
        if (meant.xec === 'dust') throw new SweepError('dust', 'After the fee, less than the dust limit would arrive');
    }

    const ecc = getEcc();
    const spends = new Map<number, Spend>();
    const spendFor = (index: number): Spend => {
        let s = spends.get(index);
        if (s === undefined) {
            const g = byIndex.get(index)!;
            if (!sameBytes(ecc.derivePubkey(g.key.sk), g.key.pk)) throw new Error('Inconsistent package key');
            // Throws unless the place is this key's own, in every byte.
            s = spendOf(g.key, g.place);
            if (s.sequence !== undefined || s.locktime !== undefined) throw new Error('A guarded link\'s gifts have no lock time');
            spends.set(index, s);
        }
        return s;
    };
    const sign = (m: TxMeant): TakeTx => {
        const raw = new TxBuilder({
            inputs: m.inputs.map(({ index, coin }) => {
                const spend = spendFor(index);
                return { input: { prevOut: { txid: coin.txid, outIdx: coin.outIdx }, signData: spend.signData(coin.sats) }, signatory: spend.signatory };
            }),
            outputs: m.outputs.map(o => ({ ...o })),
        })
            .sign({ ecc })
            .ser();

        // Held against what was meant, read back from the signed bytes: on any difference nothing of it leaves here.
        const place = byIndex.get(m.inputs[0]!.index)!.place;
        if (!isAsMeant(raw, m, { dest: dest.script, place, maxBytes, tokenOutpoints: meant.tokenOutpoints })) throw new SweepError(m.token === undefined ? 'dust' : 'token', 'A signed transaction failed its own checks');
        return {
            raw,
            txid: Tx.deser(raw).txid(),
            gifts: [...new Set(m.inputs.map(x => x.index))].sort((a, b) => a - b),
            spent: m.inputs.map(x => ({ txid: x.coin.txid, outIdx: x.coin.outIdx })),
            sentSats: m.sentSats,
            feeSats: m.feeSats,
            ...(m.token === undefined ? {} : { token: m.token.meant }),
        };
    };
    const txs = meant.txs.map(sign);

    // Together they spend every final XEC coin once (but those said to stay) and pay out all they spend but the fees.
    const spent = meant.txs.flatMap(m => m.inputs);
    const paid = txs.reduce((s, t) => s + t.sentSats + t.feeSats, 0n);
    if (new Set(txs.flatMap(t => t.spent.map(op))).size !== spent.length || spent.filter(x => !x.coin.token).length + meant.xecLeft !== meant.xecCoins || paid !== satsOf(spent)) {
        throw new SweepError('dust', 'The transactions do not add up');
    }
    return { txs, to: dest.address, tokenCoinsSkipped: meant.tokenOutpoints.size - spent.filter(x => x.coin.token).length, arriving: meant.arriving, short: meant.short, xecDust: meant.xecLeft };
}

/** What a press would do, worked out without signing (`takeAllEstimate`). */
export interface TakeEstimate {
    /** Everything that would arrive at the destination, in sats. 0 when a press would send nothing. */
    readonly sentSats: bigint;
    readonly feeSats: bigint;
    readonly txs: number;
    /** Final XEC coins there are. */
    readonly coins: number;
    /** Token coins it would bring. */
    readonly tokenCoins: number;
    /** Tokens that need XEC paid in before they can go. */
    readonly short: {
        readonly txs: number;
        readonly coins: number;
        readonly lacksSats: bigint;
        /** For each of their transactions, the gifts whose places hold its token coins, and the one coin that pays for it (`coinFor`). */
        readonly needs: readonly { readonly gifts: readonly number[]; readonly sats: bigint }[];
    };
    /** Token coins that wait only for XEC already on its way to the link. */
    readonly waiting: number;
    /** The reading names a coin twice: a press signs nothing from it. */
    readonly mixed?: true;
}

/** The coin that pays for a transaction lacking `lacks` sats: these and its own bytes, in whole steps of the least a request pays. */
const coinFor = (lacks: bigint): bigint => ((lacks + BigInt(P2PKH_INPUT_BYTES) + FLOOR_SATS - 1n) / FLOOR_SATS) * FLOOR_SATS;

/**
 * What a take of `left` would bring home to `to`: the transactions `buildTakeAll` would sign, each paying that one
 * address. Without `to` (or with text that is no address), a standard
 * wallet address is assumed (`p2pkh`; a script address is two bytes shorter, so its fee can only be the same or
 * lower). Nothing is signed. `sentSats` is 0 when nothing would
 * arrive above the dust limit. With `tokens`, both kinds are counted, and what the tokens still need is said.
 */
export function takeAllEstimate(left: LeftReading, to?: string, maxBytes: number = TAKE_TX_MAX_BYTES, o: { readonly tokens?: boolean } = {}): TakeEstimate {
    const coins = left.holdings.reduce((s, h) => s + h.coins.filter(c => soundCoin(c) && !c.token && c.final === true).length, 0);
    const none: TakeEstimate = { sentSats: 0n, feeSats: 0n, txs: 0, coins, tokenCoins: 0, short: { txs: 0, coins: 0, lacksSats: 0n, needs: [] }, waiting: 0 };
    const parsed = to === undefined ? null : parseEcashAddress(to);
    const dest = parsed === null ? Script.p2pkh(new Uint8Array(20)) : parsed.type === 'p2pkh' ? Script.p2pkh(parsed.hash) : Script.p2sh(parsed.hash);
    let meant: TakeMeant;
    try {
        meant = meanTake(left, dest, Math.min(maxBytes, TX_HARD_MAX_BYTES), o.tokens === true);
    } catch {
        return { ...none, mixed: true };
    }
    const need = meant.short.filter(x => !x.waiting);
    return {
        sentSats: meant.txs.reduce((s, t) => s + t.sentSats, 0n),
        feeSats: meant.txs.reduce((s, t) => s + t.feeSats, 0n),
        txs: meant.txs.length,
        coins,
        tokenCoins: meant.txs.reduce((s, t) => s + (t.token?.meant.coins ?? 0), 0),
        short: {
            txs: need.length,
            coins: need.reduce((s, x) => s + x.coins, 0),
            lacksSats: need.reduce((s, x) => s + x.lacksSats, 0n),
            needs: need.map(x => ({ gifts: x.gifts, sats: coinFor(x.lacksSats) })),
        },
        waiting: meant.short.filter(x => x.waiting).reduce((s, x) => s + x.coins, 0),
    };
}

/** One payment to a gift's place. */
export interface TopUp {
    readonly gift: RootGift;
    readonly sats: bigint;
}

/**
 * What to pay into the link now so that tokens short of XEC can travel: for each of their transactions one coin, of all
 * it lacks, to a place that holds a coin of that very token; a place is paid once, at most `PAY_MAX` of them. One that
 * finds each of its places paid already waits for the next round: then there are fewer payments than `short.txs`. The
 * transactions with the fewest places choose first. In the gifts' order.
 */
export function topUps(gifts: readonly RootGift[], short: TakeEstimate['short']): readonly TopUp[] {
    const paid = new Map<number, bigint>();
    for (const need of [...short.needs].sort((a, b) => a.gifts.length - b.gifts.length)) {
        const at = need.gifts.find(i => !paid.has(i));
        if (at !== undefined && paid.size < PAY_MAX) paid.set(at, need.sats);
    }
    return gifts.flatMap(gift => (paid.has(gift.index) ? [{ gift, sats: paid.get(gift.index)! }] : []));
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
    /** The token it carries, when it carries one. */
    readonly token?: TakeToken;
    /**
     * Only for `refused`: the network's reason, or `token` when a node would not confirm that the transaction leaves
     * every token alone or, for one that carries a token, that it is one clean SEND of it.
     */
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
     *
     * With `tokens`: `tokenCoinsBrought`, the token coins in transactions a node took now; `short`, tokens that wait for
     * XEC to pay their way. `tokensArriving` and `tokensStuck`: of the token coins left, those not final yet and those
     * this page does not move. `xecDust`: final XEC coins left because less than the dust limit would arrive.
     */
    | {
          readonly kind: 'tried';
          readonly to: string;
          readonly txs: readonly TakeTxResult[];
          readonly tokenCoinsSkipped: number;
          readonly arriving: number;
          readonly unread: readonly number[];
          readonly rebuilt: number;
          readonly tokenCoinsBrought: number;
          readonly short: readonly TokenShort[];
          readonly tokensArriving: number;
          readonly tokensStuck: number;
          readonly xecDust: number;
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
    ...(t.token === undefined ? {} : { token: t.token }),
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

/**
 * Is this signed transaction one clean SEND of the very token and atoms it means to carry, by a node's own reading? Where
 * the chain cannot be asked, no such transaction goes.
 */
async function tokenCleared(chain: Chain, raw: Uint8Array, token: TakeToken): Promise<'ok' | 'token' | 'offline'> {
    if (chain.validate === undefined) return 'token';
    try {
        return isCleanSend(await chain.validate(raw), { token }) ? 'ok' : 'token';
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
    /** Bring the token coins home too. Left out: they stay where they are, and nothing of theirs is built. */
    readonly tokens?: boolean | undefined;
    /** Told after each transaction a node took, with what has been tried so far. */
    readonly onSent?: ((so: readonly TakeTxResult[]) => void) | undefined;
}

async function takeAllOnce(p: TakeAllParams): Promise<TakeAllResult> {
    const { chain, gifts } = p;
    const withTokens = p.tokens === true;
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
    if (read.giftsLeft === 0 && !(withTokens && read.tokenCoins > 0) && read.unread.length > 0 && out.length === 0) return { kind: 'error', code: 'offline', message: 'No node answered for some of the places' };
    const opts = { tokens: withTokens, ...(p.maxBytes === undefined ? {} : { maxBytes: p.maxBytes }) };
    /** All that is known of the places, each as it was last read. */
    let known = read;
    let plan: TakePlan;
    try {
        plan = buildTakeAll({ gifts, left: fromChain.has(read) ? without(read, used) : read, to, ...opts });
    } catch (e) {
        const arriving = read.arriving;
        // Nothing to sign now, but something to say: earlier transactions, or coins still arriving.
        if (e instanceof SweepError && e.code === 'nothing' && (out.length > 0 || arriving > 0)) {
            const rest = without(read, used);
            return { kind: 'tried', to, txs: out, tokenCoinsSkipped: rest.tokenCoins, arriving, unread: [...unread], rebuilt: 0, tokenCoinsBrought: 0, short: [], tokensArriving: rest.tokensArriving, tokensStuck: rest.tokensStuck, xecDust: 0 };
        }
        if (e instanceof SweepError) return { kind: 'error', code: e.code, message: e.message };
        return { kind: 'error', code: 'rejected', message: 'What was read could not be signed from' };
    }
    // The same for a take that brings the tokens: tokens that wait for XEC, or for the network, are something to say.
    if (plan.txs.length === 0 && out.length === 0 && plan.short.length === 0 && plan.arriving === 0 && known.tokensArriving === 0 && unread.size === 0) {
        return plan.xecDust > 0 ? { kind: 'error', code: 'dust', message: 'After the fee, less than the dust limit would arrive' } : { kind: 'error', code: 'nothing', message: 'Nothing final is left that a take could bring' };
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
    /** Coins of transactions refused in this take: with the tokens, not signed for again before the next press. */
    const held = new Set<string>();
    const refuse = (t: TakeTx, why: ChainErrorCode | 'token'): void => {
        for (const o of t.spent) held.add(op(o));
        out.push(resultOf(t, 'refused', { why }));
    };
    /** Read the places of `t` and of those not sent yet again, each read as `readLeft` reads. */
    const readAgain = async (t: TakeTx): Promise<LeftReading> => {
        const again = new Set([...t.gifts, ...queue.flatMap(q => q.gifts)]);
        const fresh = await readLeft(chain, p.many, gifts.filter(g => again.has(g.index)));
        for (const i of fresh.unread) unread.add(i);
        if (withTokens) known = renewed(known, fresh, again);
        return fresh;
    };
    /**
     * Build what was not sent anew from a fresh reading, without what this take already sent or may have. With the
     * tokens, from all that is known of the link: XEC one token no longer needs may pay for another that lies elsewhere.
     */
    const rebuildFrom = (fresh: LeftReading, t: TakeTx): void => {
        rebuilt++;
        try {
            const again = buildTakeAll({ gifts, left: withTokens ? without(known, new Set([...used, ...held])) : without(fresh, used), to, ...opts });
            queue = [...again.txs];
            if (withTokens) plan = again;
        } catch (e) {
            // Nothing left to take there: what was sent stands. Anything else: those not sent are said, not dropped.
            if (!(e instanceof SweepError && e.code === 'nothing')) for (const q of [t, ...queue]) refuse(q, 'rejected');
            queue = [];
        }
    };
    /**
     * A transaction that carries a token did not go. One of its coins may be gone since the reading: that is asked
     * first, and then what was not sent is built anew. Its coins all there, it is refused, for `why`.
     */
    const anewOr = async (t: TakeTx, why: ChainErrorCode | 'token'): Promise<void> => {
        const fresh = await readAgain(t);
        const live = new Set(fresh.holdings.flatMap(h => [...h.coins, ...h.tokens].map(op)));
        if (t.spent.every(o => live.has(op(o)))) refuse(t, why);
        else if (rebuilt < REBUILDS_MAX) rebuildFrom(fresh, t);
        else refuse(t, t.gifts.some(i => fresh.unread.includes(i)) ? 'offline' : 'conflict');
    };

    while (queue.length > 0) {
        const t = queue.shift()!;
        if (t.token !== undefined) {
            const said = await tokenCleared(chain, t.raw, t.token);
            if (said !== 'ok') {
                await anewOr(t, said);
                continue;
            }
        }
        const tokens = t.token !== undefined ? 'ok' : await tokensUntouched(chain, t.raw);
        if (tokens === 'token') {
            refuse(t, 'token');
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
            refuse(t, 'offline');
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
            // (A node may say no to a token's transaction in other words than "already spent" when one of its coins is gone.)
            if (code !== 'offline' && lk === 'absent') {
                if (t.token !== undefined && code !== 'conflict') await anewOr(t, code);
                else refuse(t, code);
            } else sent(t, 'unknown');
        }
    }
    // What stays: for a take that brings the tokens, by the latest reading of each place and what went since.
    const rest = without(known, used);
    return {
        kind: 'tried',
        to,
        txs: out,
        tokenCoinsSkipped: withTokens ? rest.tokenCoins : plan.tokenCoinsSkipped,
        arriving: withTokens ? rest.arriving : plan.arriving,
        unread: [...unread].sort((a, b) => a - b),
        rebuilt,
        tokenCoinsBrought: out.reduce((s, t) => s + (t.earlier !== true && t.state === 'sent' ? (t.token?.coins ?? 0) : 0), 0),
        short: plan.short,
        tokensArriving: rest.tokensArriving,
        tokensStuck: rest.tokensStuck,
        xecDust: plan.xecDust,
    };
}

/**
 * Take everything a guarded link holds home, to ONE address.
 *
 * First the transactions an earlier take of the same link left on their way are settled (`settleEarlier`); while one
 * may still be out there, a take to another address is refused. Then what is left is read (unless `left` is given),
 * every transaction is signed, and for each in turn a node is asked that it leaves every token alone (where the chain
 * can be asked), and it is sent. A transaction one of whose coins is found already spent (a receiver took that gift at
 * the same moment) makes the take read those places again and build what was not sent anew without it, at most
 * `REBUILDS_MAX` times. With `tokens`, those that carry a token go first, and a node must say of each that it is one
 * clean SEND of that token: one it does not clear stays unsent, and the others go on. Each result says `sent` (not yet final) at best: `settleTakeAll` follows them.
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
