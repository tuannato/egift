/**
 * The contract between the core (keys, links, transactions, chain) and the
 * frame UI. Everything here is plain data; nothing in this file touches a
 * key or the network.
 *
 * Units: amounts are satoshis as `bigint`. 1 XEC = 100 sats.
 */

/** What a Gift link carries. Everything lives after `#` and never reaches a server. */
export interface PackageLink {
    readonly version: 1;
    /** 16 random bytes. This IS the gift: whoever has it can take the package. */
    readonly secret: Uint8Array;
    /** Id of a built-in wrapper (`src/wrappers`). Unknown ids fall back to the default wrapper. */
    readonly wrapper: string;
    /** Path B (not built yet): the item the package may buy, and the most it may pay. */
    readonly item?: { readonly tokenId: string; readonly maxSats: bigint };
    /** Workshop tier 1 (not built yet): a small recipe string, `[A-Za-z0-9_-]*`. */
    readonly recipe?: string;
    /** The giver's wish, free text. At most `WISH_MAX_BYTES` UTF-8 bytes. Untrusted. */
    readonly wish?: string;
    /**
     * The question of a riddle lock, free text. At most `RIDDLE_MAX_BYTES`
     * UTF-8 bytes. Untrusted. When present, the secret alone opens nothing:
     * the key is derived from the secret and the answer (`unlockKey`).
     */
    readonly riddle?: string;
    /**
     * Never with a single spot: this one link holds several gifts, opened one at a time.
     * With a riddle, each right answer opens one of them, and the mark changes no key: it only lets the page say so
     * to whoever opens the link. Without a riddle the gifts are the keys the secret gives at index 0, 1, 2 …
     * (`deriveKey(secret, index)`), two to nine of them (more only with `count`): whoever has the link can open every one.
     */
    readonly many?: true;
    /**
     * Only with `many` and a riddle: the public key hashes of every gift behind the link (two to nine, no one twice), so that a
     * page can say how many are still there before anyone answers. They name where the gifts are; they open
     * nothing. Untrusted, like `spot`: an answer's own key is held against them.
     */
    readonly spots?: readonly Uint8Array[];
    /**
     * Only with a riddle: the 20-byte public key hash of the gift's address, so that a page can ask the chain whether
     * the gift is still there before anyone has answered. It names where the gift is; it opens nothing. Untrusted:
     * nobody signs a link, so what it says is checked against the key the answer gives.
     */
    readonly spot?: Uint8Array;
    /**
     * A timed gift: unix seconds, a whole minute. The network itself lets nobody move the gift before this time,
     * the giver included (`lock.ts`). It is part of where the gift is: the same key with another time, or with none,
     * is another address. With it, `spot` and `spots` hold script hashes instead of public key hashes.
     */
    readonly opensAt?: number;
    /**
     * Only with a riddle and `opensAt`: the question is shown only once the time has come (absent: it may be answered
     * at any time, and the gift then waits, answered). The page's manner only: it changes no key and no address, and
     * whoever has the link can still try answers without the page.
     */
    readonly riddleWaits?: true;
    /**
     * Only with a riddle, `opensAt` or `many`: the giver chose to let the first screen say what the gift holds (the
     * amount, a token's name) before it is opened. It changes no key and no address: it is only the page's manner.
     */
    readonly showAmount?: true;
    /**
     * Only with `many`, no riddle and more than nine gifts: how many gifts the link holds, 10 to `GIFTS_MAX` (the keys at
     * index 0 to count - 1). Absent from every link of nine gifts or fewer, which holds at most nine (`giftsOf`).
     */
    readonly count?: number;
    /**
     * A posted link: its gifts are handed out one at a time by the guard, and `secret` is NOT the root of any gift's
     * key. It only opens the sealed keys the guard hands out (`guard/seal.ts`), so no key may ever be derived from it
     * (`giftsOf`, `unlockKey` and `fundingPlaces` refuse such a link). Only with `many`, and with no riddle, spot,
     * spots, lock time, `showAmount` or count. `password`: the guard also asks for a password the giver told.
     */
    readonly guarded?: { readonly password: boolean };
    /**
     * The root link of a big guarded link: how many gifts it holds, 101 to `BIG_GIFTS_MAX` (the keys at index 0 to
     * rootCount - 1). Kept apart from `count` on purpose: `giftsOf` refuses such a link, so that no reader made for
     * links of at most `GIFTS_MAX` gifts goes through a thousand keys by accident; only a reader made for big links
     * reads this field. Only with `many`, and with no riddle, spot, spots, lock time, `showAmount`, count or guard mark.
     */
    readonly rootCount?: number;
}

/**
 * The one-time key of a package, derived from the link's secret. It says nothing of where the gift is: the same
 * key has a plain address and one address for every lock time, so an address is only ever taken from a `Place`.
 */
export interface PackageKey {
    readonly sk: Uint8Array;
    readonly pk: Uint8Array;
}

/**
 * Where a gift is on the chain. The only thing a read, a watch, a funding request, a stamp, a kept record or a
 * sweep takes for "the gift's address": made by `plainPlace`, `lockedPlace`, `placeOf` or `placeOfHash` and nowhere else.
 */
export interface Place {
    /** `ecash:q…` (plain) or `ecash:p…` (timed). */
    readonly address: string;
    /** The 20 bytes the address spells: HASH160 of the public key (plain) or of the redeem script (timed). */
    readonly hash: Uint8Array;
    /** The output script of the address, lowercase hex: `76a914…88ac` (plain) or `a914…87` (timed). */
    readonly script: string;
    /** Timed only: the script the address is the hash of. Absent when only the hash is known (a link's `spot`): then the place can be looked at, never spent. */
    readonly redeem?: Uint8Array;
    /** Timed only: the lock time, unix seconds. */
    readonly opensAt?: number;
}

/** The chain's clock, as the newest blocks tell it. */
export interface ChainTime {
    /** The height of the newest block. */
    readonly height: number;
    /** The time stamp of the newest block, unix seconds. A miner writes it: it may run a little ahead of or behind real time. */
    readonly time: number;
    /** The time stamps of the newest eleven blocks, oldest first. Not always rising. */
    readonly times: readonly number[];
}

/**
 * The token kinds this page moves: ALP standard, SLP fungible, an SLP NFT
 * (NFT1 child). Anything else is `other` and is never touched.
 */
export type TokenKind = 'alp' | 'slp' | 'nft';

/** What a token coin carries, as the node coloured it. */
export interface CoinToken {
    readonly tokenId: string;
    readonly kind: TokenKind | 'other';
    /** The amount in atoms (base units). */
    readonly atoms: bigint;
    /** A mint baton: the right to make more. Never moved. */
    readonly baton: boolean;
}

/** One unspent output sitting at the package address. */
export interface Coin {
    readonly txid: string;
    readonly outIdx: number;
    readonly sats: bigint;
    /** True when the output carries a token. A token coin is never spent as fee. */
    readonly token: boolean;
    /**
     * What the token is, when the chain says. Beside `token`, never instead
     * of it: `buildSweep` goes by `token` alone and must keep leaving every
     * token coin where it is.
     */
    readonly tokenInfo?: CoinToken;
    /** True once the transaction that created it is final (avalanche or a final block). */
    readonly final: boolean;
    /** Block height of the transaction that created it; absent while it is unconfirmed or when the chain does not say. */
    readonly height?: number;
}

/** A transaction's scripts and amounts, as the chain reports them. Scripts are lowercase hex. */
export interface TxDetail {
    /** Its txid, when the chain says: what tells the same transaction apart when two histories are read together. */
    readonly txid?: string;
    /** The scripts the inputs spend FROM (the previous outputs' scripts); '' when unknown. */
    readonly inputs: readonly string[];
    /**
     * Beside `inputs`, one per input: the coin it spends, when the chain says (null for one it does not). What lets
     * the receivers' board follow a gift's money coin by coin (`receivers.ts`).
     */
    readonly prevOuts?: readonly ({ readonly txid: string; readonly outIdx: number } | null)[];
    /**
     * Beside `inputs`, one per input: its own input script (what unlocks the coin), lowercase hex; '' when the chain did
     * not say. What lets the giver's board find a timed gift's plain safety-net address: the lock script the take
     * reveals holds the gift's public key (`ui/sentBoard.ts`).
     */
    readonly unlocks?: readonly string[];
    /** `token`: what the output carries, when the node coloured it (`readCoinToken`): who received which token. */
    readonly outputs: readonly { readonly sats: bigint; readonly script: string; readonly token?: CoinToken }[];
    /** The height of the block that holds it; absent while it is not in a block (or when the node did not say). */
    readonly height?: number;
    /** Unix seconds: when a node first saw it, else its block's time stamp (as `takenAt`); absent when neither is known. */
    readonly time?: number;
}

/**
 * Where a taken gift went, when the one transaction that emptied it says so plainly: it spent from the gift, every
 * coin the gift ever held went into it, and everything it paid out (OP_RETURN and change back to the gift aside)
 * went to ONE script. Read from the transaction the read already fetches for `takenAt`: no read of its own.
 */
export interface TakenBy {
    /** The receiving output script, lowercase hex: P2PKH or P2SH. */
    readonly script: string;
    /** Every sat paid to that script, the 5.46 XEC riding on a token coin included. */
    readonly sats: bigint;
    /** The token that went along, when one did. */
    readonly token?: { readonly tokenId: string; readonly atoms: bigint };
    /**
     * The txid of the transaction that funded the gift (every coin the take spent was its output), when the take says.
     * Free from the take's own inputs: what lets a board read that one transaction to tell a take back to the wallet
     * that paid from a receiver's.
     */
    readonly from?: string;
}

/**
 * What the chain says about a package address, read fresh.
 *
 * - `empty`: the address has never received anything.
 * - `funded`: it holds at least one non-token (XEC) coin: there is something to take.
 * - `taken`: it has history and holds no XEC coin: someone took the package home.
 *   It may still hold token coins (anyone can send token dust to a public
 *   address); `hasToken` says so, and those coins are listed in `coins`.
 *
 * The UI decides "is there anything to take" from `kind === 'funded'` (or
 * `xecSats > 0n`, which is the same thing); `hasToken` is information only and
 * never blocks taking the XEC home.
 */
export interface PackageState {
    readonly kind: 'empty' | 'funded' | 'taken';
    readonly coins: readonly Coin[];
    /** Sum of the sats of the non-token coins. */
    readonly xecSats: bigint;
    readonly hasToken: boolean;
    /** True when every XEC (non-token) coin is final. Meaningful only for `funded`. */
    readonly allFinal: boolean;
    /** Unix seconds the package was emptied, when known. Only for `taken`. */
    readonly takenAt?: number;
    /** Where it went, when the newest transaction says so plainly (`TakenBy`). Only for `taken`; absent: read `past`. */
    readonly takenBy?: TakenBy;
}

/** What a token says about itself. Every word of it is the issuer's own claim: untrusted text. */
export interface TokenMeta {
    readonly name: string;
    readonly ticker: string;
    /** How many of the atoms' last digits are decimals. 0..9. */
    readonly decimals: number;
}

/**
 * What a node says a transaction does to tokens, asked BEFORE it is sent.
 * It is a second opinion on the token part only: no signature is checked.
 */
export interface TokenVerdict {
    /** The node found the token part entirely in order. */
    readonly normal: boolean;
    /** Pushes the node could not read as a token instruction it knows. */
    readonly failedParsings: number;
    readonly entries: readonly {
        readonly tokenId: string;
        readonly send: boolean;
        /** Valid, burns nothing, burns no baton, and every colouring worked. */
        readonly clean: boolean;
    }[];
    /** Per output: the token it would carry, or null. */
    readonly outputs: readonly ({ readonly tokenId: string; readonly atoms: bigint; readonly baton: boolean } | null)[];
}

/** A coin by its outpoint. */
export interface OutPointRef {
    readonly txid: string;
    readonly outIdx: number;
}

/** Options for `Chain.settle`. */
export interface SettleOptions {
    readonly timeoutMs?: number;
    readonly recheckMs?: number;
    /**
     * The coins the transaction spends. With them a lost race is detected even
     * when our tx was dropped before anyone looked: one of them spent by a
     * different txid means `invalid`.
     */
    readonly outpoints?: readonly OutPointRef[];
}

/**
 * `final`: known and final. `seen`: known, not final yet. `absent`: a node
 * answered that it does not know the txid. `unknown`: no answer (offline,
 * error). `absent` alone is weak evidence (another node may have it); the
 * flow only acts on it together with a fresh read showing the coins unspent.
 */
export type TxLookup = 'final' | 'seen' | 'absent' | 'unknown';

/** How a broadcast transaction ended. `unknown` = no verdict before the timeout. */
export type Settlement = 'final' | 'invalid' | 'unknown';

/** What a watch call is about: these transactions, and nothing else the chain knows of (`Chain.watch`). */
export interface WatchNews {
    readonly txids: readonly string[];
}

/** The chain, as the app sees it. Implementations: chronik (real) and demo (in-memory, dev only). */
export interface Chain {
    /** Read the package address fresh. Rejects when no node answered. */
    read(address: string): Promise<PackageState>;
    /**
     * The same, but only as several independently run nodes agree it is: what a sweep is signed from. Rejects
     * when they disagree or fewer than two answered. Optional: a chain with one source of truth has no use for it.
     */
    readChecked?(address: string): Promise<PackageState>;
    /** Broadcast a signed transaction. Resolves with its txid; rejects with `ChainError`. */
    broadcast(rawTx: Uint8Array): Promise<string>;
    /**
     * Wait for the verdict on a transaction this page broadcast: listen for the
     * finalized AND the invalidated message, and re-read after `recheckMs` of
     * silence. Never reports `final` from a timeout.
     */
    settle(txid: string, address: string, opts?: SettleOptions): Promise<Settlement>;
    /**
     * What this chain knows about one txid, right now, without waiting.
     * Optional so older fakes still type-check; without it the flow treats
     * every earlier sweep as `unknown` (and so never re-signs over it).
     */
    lookup?(txid: string): Promise<TxLookup>;
    /**
     * The transaction that spent one of `outpoints`, when it is not `ours` and the network has made it FINAL; null
     * otherwise (not spent, spent by ours, not final yet, ours final, or no answer). Only such an answer proves a lost
     * race: a node that holds a competing transaction may still say so while ours is the one that ends final. Optional:
     * without it no lost race is ever proved.
     */
    spender?(outpoints: readonly OutPointRef[], ours: string): Promise<string | null>;
    /**
     * The scripts and amounts of one transaction, or null when the chain does
     * not know it. Rejects when no node answered. Optional: without it no
     * wrapper stamp can be read, and a paid wrapper is simply not shown.
     */
    detail?(txid: string): Promise<TxDetail | null>;
    /**
     * The output scripts (lowercase hex) that hold at least one unit of a
     * token right now, mint batons not counted. Rejects when no node answered.
     * Optional: without it no wrapper licence can be read (`core/stamp.ts`).
     */
    holders?(tokenId: string): Promise<readonly string[]>;
    /**
     * Has anything ever been spent FROM this address? True also when the
     * history is too long to read through: the safe answer. Rejects when no
     * node answered. A gift that was opened once can be refilled by anyone,
     * so nothing at it is "from the giver" any more (`core/token.ts`).
     */
    everSpent?(address: string): Promise<boolean>;
    /** A token's own name, ticker and decimals; null when the chain does not know it. Rejects when no node answered. */
    tokenMeta?(tokenId: string): Promise<TokenMeta | null>;
    /** Ask a node what a signed transaction would do to tokens, without sending it. Rejects when no node answered. */
    validate?(rawTx: Uint8Array): Promise<TokenVerdict>;
    /** Call `onChange` whenever something happens at the address. Returns the unsubscribe function. */
    /**
     * The transactions in an address's history, newest first (a bounded number of them). Optional: it is what lets a
     * gift that was already taken home still be shown in the wrapper it was paid for (`ui/screens/package.ts`).
     */
    past?(address: string): Promise<readonly TxDetail[]>;
    /**
     * Throws `ChainError` for anything that is not a package address: a watch that could never fire is not handed out.
     * Several addresses share one socket and one `onChange`: it says only that something happened at one of them.
     * `beat` true: no news, only the slow beat (`watchBeats`); a page may skip it when nothing it shows can be stale.
     * `news`: the transactions the call is about, when the chain knows them all; absent, read everything.
     */
    watch(address: string | readonly string[], onChange: (beat?: boolean, news?: WatchNews) => void): () => void;
    /**
     * True when `watch` also calls `onChange` on its own slow beat while the page is in view, and when the page or the
     * network comes back. A page that watches then sets no beat of its own and does not read again on return: one
     * beat a page, one read on return. Absent: the page keeps its own (the demo chain).
     */
    readonly watchBeats?: boolean;
    /**
     * The chain's clock right now: what decides whether a timed gift can be taken (`lock.ts`, `isOpen`). Rejects
     * when no node answered or the answer does not hold together. Optional: without it nothing is known of the time.
     */
    chainTime?(): Promise<ChainTime>;
    /**
     * Call `onBlock` when the chain's clock may have moved: at each new block where the node tells of them, and on
     * a slow beat in any case. Returns the unsubscribe function. The caller reads `chainTime` again each time.
     */
    onBlock?(onBlock: () => void): () => void;
}

export type ChainErrorCode =
    /** No node could be reached. */
    | 'offline'
    /** The node refused the transaction because the coins are already spent: someone else took it. */
    | 'conflict'
    /** Any other refusal. */
    | 'rejected'
    /**
     * The node refused the transaction because its lock time has not come by the chain's clock: a timed gift that
     * is not open yet. Nothing was sent and nothing is lost; the very same transaction is good later.
     */
    | 'early'
    /** Independently run nodes gave different answers about the package: nothing may be signed from it. */
    | 'disagree';

export class ChainError extends Error {
    readonly code: ChainErrorCode;
    constructor(code: ChainErrorCode, message?: string) {
        super(message ?? code);
        this.name = 'ChainError';
        this.code = code;
    }
}

/** Why a sweep cannot be built. */
export type SweepErrorCode =
    /** No spendable (non-token) coin. */
    | 'nothing'
    /** After the fee, less than the dust limit would arrive: signing would burn the money. */
    | 'dust'
    /** The destination is not a valid `ecash:` address. */
    | 'bad-address'
    /**
     * The token asked for cannot be carried by one transaction (not at the
     * package, a kind this page does not move, or too much for the outputs).
     * `buildSweep` never throws it: it leaves every token coin in place.
     */
    | 'token';

export class SweepError extends Error {
    readonly code: SweepErrorCode;
    constructor(code: SweepErrorCode, message?: string) {
        super(message ?? code);
        this.name = 'SweepError';
        this.code = code;
    }
}

/** A signed sweep of every non-token coin of a package to one destination. */
export interface Sweep {
    readonly raw: Uint8Array;
    readonly txid: string;
    readonly feeSats: bigint;
    /**
     * The XEC that arrives at the destination, beyond the 5.46 XEC each token coin carries. At least the dust
     * limit, except in a `fused` token sweep, where it may be anything from 0 up.
     */
    readonly sentSats: bigint;
    /** The coins this sweep spends, in input order. */
    readonly spent: readonly OutPointRef[];
    /** The token this sweep carries along with the XEC, when it carries one (`buildGiftSweep`). */
    readonly token?: {
        readonly tokenId: string;
        readonly atoms: bigint;
        readonly leftCoins: number;
        /** No XEC output: the little XEC left rides on the last token coin. */
        readonly fused?: true;
    };
    /**
     * Spendable (non-token) coins NOT in this sweep because one sweep is capped
     * at `MAX_SWEEP_INPUTS` inputs. Above 0, offer another round afterwards.
     */
    readonly leftCoins: number;
}

/** What the `EGIF` marker says about a sweep. `null` = no marker. */
export type SweepMarker = 'home' | 'rekey' | null;

/** The two roads into Cashtab for funding a package. */
export interface FundLinks {
    /** `https://cashtab.com/#/send?bip21=…` — works everywhere, carries no `b`. */
    readonly web: string;
    /**
     * `https://pay.e.cash/?bip21=…` — opens the Cashtab app where it is installed. Where it is not, pay.e.cash shows
     * a page that hands the same payment to Cashtab Web, and Cashtab Web refuses a payment that carries `b`: so
     * this road carries none.
     */
    readonly app: string;
    /**
     * The same with `&b=1`: the app goes back to the browser once the payment is sent or refused. Only for a
     * device where the app can be (Android): anywhere else the `b` ends up in Cashtab Web, which refuses it.
     */
    readonly appBack: string;
    /** The bare BIP21 URI, for a QR a wallet can scan. */
    readonly bip21: string;
}

/** The token a sweep carried along. */
export interface TakenToken {
    readonly tokenId: string;
    readonly atoms: bigint;
    /** Coins of this token still at the package: one sweep carries the largest `MAX_TOKEN_INPUTS` only. */
    readonly leftCoins: number;
}

/**
 * The result of the whole "take it home" (or "re-key") operation.
 * `token`: the token that went with the XEC, in the same transaction.
 * `tokenLeft`: a token was asked for but stayed at the package, because
 * the package could not pay to move it.
 */
export type TakeResult =
    /** `leftCoins` (always set by `takeHome`): XEC coins still at the package after this sweep; > 0 means offer another round. */
    | { readonly kind: 'done'; readonly txid: string; readonly sentSats: bigint; readonly leftCoins?: number; readonly token?: TakenToken; readonly tokenLeft?: boolean; /** Where the sweep that is done went (the address in its one spelling): not always the address of the latest request. */ readonly to?: string }
    /**
     * Someone else took the package first. `txid` and `spent`: the sweep this page signed and broadcast, and the coins
     * it spent, when there was one (absent: nothing was signed, the package read as taken before).
     */
    | { readonly kind: 'lost'; readonly txid?: string; readonly spent?: readonly OutPointRef[] }
    /** Broadcast, but no verdict yet. The UI must say "not sure yet", never "done". */
    | { readonly kind: 'pending'; readonly txid: string; readonly sentSats: bigint; readonly leftCoins?: number; readonly token?: TakenToken; readonly tokenLeft?: boolean }
    | { readonly kind: 'error'; readonly code: SweepErrorCode | ChainErrorCode; readonly message: string };
