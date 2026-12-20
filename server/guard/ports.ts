/*
 * What the guard's logic needs from the world around it. The logic (`guard.ts`) knows no platform: the Cloudflare
 * file gives it these things and stays thin, and the tests give it the ones in memory below.
 *
 * Nothing here depends on how many guards there are. The hosted adapter (`host/`) makes a guard for every request,
 * over one SQL database that all of them share, so many guards work on one link at once and none of them knows
 * of another: every write is a compare-and-swap or an atomic count, and a write that finds the record changed
 * reads it again after a short wait. A single guard that serves every request, as the tests in memory run it,
 * lets the requests on one link take turns instead, and is right by the same rules.
 *
 * What the hosted adapter must keep. The guard's judgement rests on what it is given here, and the tests give it
 * stores in memory that keep every one of these by being one process. Each is a requirement, not advice: the
 * promises the page makes hold only with all of them.
 *
 *  1. The store. `put`, `end` and `delete` are a true compare-and-swap, done by the store as one step; `put` with
 *     `null` writes only if no record is there; a `get` reads what the last write wrote, everywhere and at once.
 *     Never a key-value store that is consistent only after a while: every decision is made on the record as it is.
 *  2. The counts (`Marks`). A bump is one statement that adds and gives the count back, with nothing between; a
 *     bump under a most adds only while the count is under it, in the same one statement. A count ends exactly
 *     `spanSec` after its FIRST bump; a later bump never moves that end.
 *  3. The entries. `add` is one step together with all it judges by: the seats of that network already in the
 *     window, the seats in all, and whether the window is closed. `all` closes the window in the same step as it
 *     reads it. The mark that a window is closed is kept a day. Each seat is kept with the rank it was first
 *     added with, and `all` gives the seats by that rank, smallest first (two of one rank by their seats): the
 *     order of a draw is the order of this list, and the guard takes it as it comes.
 *  4. Forgetting. Records, counts and entries are swept by their dates (the list further down says when), by the
 *     adapter's own timed run: the hosted adapter runs it after an answer was sent, or, on a host that keeps
 *     running between requests, by a timer of its own and never after an answer; either way at most once in an
 *     interval.
 *     That includes links nobody paid for and nobody asks about: the guard forgets only what a request comes by,
 *     or what the adapter's timed run names to it (`Guard.tidy`, which applies the guard's own rules to one link
 *     and says when to come again). Before a record that might hold paid gifts is deleted early, the chain is
 *     read. The number of links that are live has a cap, and so has the number of records kept in all; a link
 *     the guard has ended (`Store.end`) leaves the first count at once and stays in the second until its record
 *     goes. Both numbers are kept in the store itself, where the operator reads them, so that the store's size
 *     is always known.
 *  5. Chance. `Random.bytes` is `crypto.getRandomValues`, nothing else: it orders the gifts and the draws.
 *  6. The salt. A secret of at least 16 bytes, set in the platform's secrets: not in the repository, and not in
 *     the store it protects. A network's name comes from it, so it stays the same for as long as any link made
 *     under it is live.
 *  7. The clock. Whole seconds, from one source for every guard of the service.
 *  8. Nothing of a body, a record or a proof is ever logged, and no error text that could carry one.
 *  9. Its own page only. A request is taken when its `Origin` is the guard's own origin and the browser says the
 *     same origin (or says nothing), or when its `Origin` is that of a page the operator named on another host of
 *     the same site and the browser says the same site (or says nothing); any other is refused. The content type
 *     must be `application/json`; the method must be POST, but for the preflight of such a page. CORS headers are
 *     sent only to a page the operator named, on every answer to it, and name that page's origin: never any
 *     origin, never credentials. With no page named, no CORS header is ever sent: the guard is asked by its own
 *     page and by nothing else.
 * 10. Every answer carries `cache-control: no-store` and `x-content-type-options: nosniff`.
 * 11. The body is cut off at the most bytes of its operation (`bodyMaxOf`: BODY_NEW_MAX for `new`, BODY_MAX for
 *     every other) while it is being read, not measured after it was read whole.
 * 12. The network (`net`). It is the address the platform itself says the request came from (its own
 *     client-address header), never a header a caller can write. An IPv4 address whole;
 *     an IPv6 address cut to its first 64 bits (one household is given that many); an IPv4 address written as
 *     IPv6 turned back into IPv4. One spelling for each, always the same. Never empty: a request without one is
 *     refused before the guard is asked.
 * 13. One rate rule of the platform per address on `/api/`, answered with 429, before any of this runs.
 * 14. The chain. One `Chain` per host of the page's list, joined by `failover`, in the list's order. Any error,
 *     and a transaction a node does not have, is 'unknown' and never empty. A place (`Chain.at`) and a
 *     transaction (`Chain.spentOf`) are each asked of one node, and the answer that node gives is the answer,
 *     as it is for the page; every node of the list checks the chain for itself. The next node of the list is
 *     asked when one says 'unknown' or fails, and beside one that has not answered after a step far longer
 *     than a node needs, so that a reading is one question unless a node hangs; the first answer is taken,
 *     and no node is given up before the call's time is over. Every question started
 *     counts against what one request may ask (15).
 * 15. What one request may cost. The most a single request does (its calls outward, and its time on the
 *     processor; the figures are the constants at the head of `guard.ts`) is checked against what the platform's
 *     plan allows one request before the adapter goes live. The hosted adapter counts the calls to the database
 *     and the questions to the nodes that one request makes, the timed run after its answer included, and ends
 *     with "try again" (for the chain: 'unknown') rather than make one more than its settings allow. A timed run
 *     started by the host's own timer counts its calls the same way, as one request of its own.
 * 16. Every call the adapter makes outward (the store, the counts, the entries, each node) has a timeout of its own.
 * 17. The line, where the adapter has one. It is kept where the store is. `get` and `join` read the record and the
 *     line in one step, the record as the store's own `get` reads it; `put` is the store's own compare-and-swap, and
 *     takes seats out of the line in the same step, and only when it writes. It decides nothing: who stands in it was
 *     judged before and is judged again.
 */

import type { Checker } from './own';

/** One record as the store holds it: the text, and a number that changes with every write. */
export interface Stored {
    readonly version: number;
    readonly data: string;
}

/**
 * One record per link, under the link's name. `put` writes only if the record still has the version the caller
 * read (`null`: only if there is no record), `delete` likewise, and each says whether it did. Two asks that read
 * the same record can therefore never both hand out the same gift, and nothing is deleted that changed meanwhile.
 *
 * `end` is a `put` over a record that is there, by which the guard also says that the link is over: what it
 * writes is all that stays of the link (its name, kept taken until the link would have ended). It is compared and
 * written exactly as a `put` is. A store that counts its live links stops counting this one in the same step;
 * the guard says so here, in words, so that no store has to read it out of a record's text.
 *
 * `big`, with `null` only: the new record is a big link's (more than a hundred gifts). A store keeps a cap on how
 * many of those are live, beside its cap on all live links, and refuses a new one past it as it refuses a link past
 * that one; the guard says so in words here too.
 */
export interface Store {
    get(lid: string): Promise<Stored | null>;
    put(lid: string, data: string, expectVersion: number | null, big?: boolean, more?: NewRecord): Promise<boolean>;
    end(lid: string, data: string, expectVersion: number): Promise<boolean>;
    delete(lid: string, expectVersion: number): Promise<boolean>;
    /** How many links are live, and of them big ones, beside their caps. Left out: the guard takes no new link that needs it. */
    usage?(): Promise<Usage>;
    /** Which of these payments are bound to a link other than `lid` (`NewRecord.funds`). Left out: the guard cannot choose among them. */
    bound?(lid: string, txids: readonly string[]): Promise<readonly string[]>;
}

/**
 * What a new record brings beside its text (`Store.put` with `null`). `funds`: the transactions that paid for its gifts;
 * each is kept bound to this link, in the same step as the record, so that one payment funds one link only. A record
 * whose transactions are bound to another link is not written: the store throws `FundsTaken`. `margin`: the link paid the
 * server's fee, and may be written past the caps on live links, by `marginOf` of each. `tidy`: when the timed run
 * first looks at the record, in whole seconds (the store's own default when left out).
 */
export interface NewRecord {
    readonly funds?: readonly string[];
    readonly margin?: boolean;
    readonly tidy?: number;
}

/** How full the store is: live links and their cap, live big links and theirs. A cap of 0 takes none. */
export interface Usage {
    readonly live: number;
    readonly liveMost: number;
    readonly big: number;
    readonly bigMost: number;
}

/** How far past a cap a link that paid the server's fee may still be written: a fiftieth of it, and at least 20, never more than the cap itself. */
export const marginOf = (most: number): number => (most <= 0 || !Number.isFinite(most) ? 0 : Math.min(most, Math.max(20, Math.ceil(most / 50))));

/** Thrown by `Store.put` of a new record when a cap on live links (or on big ones) is reached. */
export class StoreFull extends Error {}
/** Thrown by `Store.put` of a new record when one of its transactions is bound to another link already. */
export class FundsTaken extends Error {}

/**
 * Counts that are not worth a link's record: wrong proofs, wrong passwords and new links of one network.
 * `bump` adds `by` (one; or nought, which only reads) to the count under `key` and gives the count after it, as
 * ONE step that no other bump can come between (one SQL statement): a hundred requests at once are counted a
 * hundred, in whichever process each lands. A count starts with its first bump of one and is forgotten `spanSec`
 * later; a bump of nought never starts one. It throws when it could not count: the guard then refuses, since what
 * it cannot count it must not answer.
 */
export interface Marks {
    bump(key: string, spanSec: number, by?: 1 | 0): Promise<number>;
    /**
     * Adds one to the count under `key` only while it is under `most` (at least one), as the same ONE step as
     * `bump`, and gives the count after it. Null when the count was at `most` or above: nothing is then written,
     * and its end stays where it was. A count whose end has come starts again at one, as with `bump`.
     */
    bumpUnder(key: string, spanSec: number, most: number): Promise<number | null>;
}

/** One who waits in a window: the seat, and the network it is counted against. Its rank stays with the entries. */
export type Entry = readonly [seat: string, net: string];

/**
 * Those who wait in a window, kept apart from the record so that a thousand people arriving in one half minute
 * are a thousand small appends and not a thousand rewrites of one record. `release` is the window's moment.
 * `net` is the network's name at this link (the keyed hash the guard makes of both), never the network itself.
 * `add` is one step: 'in' when the seat is in the window (now, or already), 'net' when its network already has
 * `mostOfNet` other seats there, 'full' when the window holds `mostInAll`, and 'closed' once `all` or `clear` was
 * called for that window: its draw is being made or was made, and a seat added now would believe it had entered
 * and never be drawn.
 *
 * `rank` is the seat's place in the window's draw: 64 lower-case hexadecimal characters, made by the guard from
 * the window's own chance when the seat enters, so that the work of ordering a crowd is done a seat at a time by
 * the requests that bring them and not all at once by the one that closes the window. It is kept with the seat. A
 * seat that is already in keeps the rank it was first added with: a later `add` of the same seat changes nothing.
 * `all` gives the entries ordered by rank ascending, as text, and those of one rank by seat ascending, and closes
 * the window in the same step. The ranks themselves are not given back: the order of the list is all the guard
 * reads of them, so an adapter must order by exactly this rule and by nothing else (not by arrival, not by row).
 * `has` says whether a seat is in a window, before or after `all` and until `clear`: one read of one key, which
 * neither closes the window nor changes anything.
 */
export interface Entries {
    add(lid: string, release: number, seat: string, net: string, rank: string, mostOfNet: number, mostInAll: number): Promise<'in' | 'net' | 'full' | 'closed'>;
    all(lid: string, release: number): Promise<Entry[]>;
    clear(lid: string, release: number): Promise<void>;
    has(lid: string, release: number, seat: string): Promise<boolean>;
}

/** A link's record and those who stand in its line, read together. */
export interface RecordAndLine {
    readonly record: Stored | null;
    /** Those in the line, the longest there first; those of one second by their networks' names, then by their seats. */
    readonly line: readonly Entry[];
}

/**
 * The line of a link: those who asked in the same moment as others and whose write lost to another's, each as the seat
 * and the network it is counted against (the same two as in a window). Its order is by the second of joining and, within
 * a second, by the network's name, the keyed hash the guard makes: an order nobody chooses. It lives for seconds: `since`
 * is the oldest moment of joining that still counts. A request that writes the record hands gifts to those in it and takes them out.
 *
 * `get` gives the record and the `most` who have stood in the line longest. `join` puts a seat in at the moment `at`
 * and then reads as `get` does; a seat already in stays where it is, unless its moment is past (earlier than `since`):
 * then it joins anew. A seat joins only under a link that has a record. `put` writes the record as `Store.put` does over one that is
 * there, and in the same step takes the seats `leave` out of the line: both, or neither. A seat that stands in no line
 * may be named.
 *
 * `peek` is the one-row answer of the lighter line: the record's version, and whether the seat stands in the line
 * since `since` or later (`here`); null when there is no record. It reads neither the record's text nor the line.
 */
export interface Line {
    get(lid: string, since: number, most: number): Promise<RecordAndLine>;
    join(lid: string, seat: string, net: string, at: number, since: number, most: number): Promise<RecordAndLine>;
    put(lid: string, data: string, expectVersion: number, leave: readonly string[]): Promise<boolean>;
    peek(lid: string, seat: string, since: number): Promise<{ readonly version: number; readonly here: boolean } | null>;
}

/** What a place holds: its satoshis in all, and whether any coin there carries a token. */
export interface Place {
    readonly sats: bigint | number | string;
    readonly token: boolean;
}

/**
 * One output of a transaction: the hash it pays when it is a plain pay-to-public-key-hash, and whether it is spent;
 * where the chain says so, its satoshis and whether it carries a token. `data`: the whole script of a data output
 * (its first byte 0x6a, OP_RETURN), where the adapter reads it; left out for every other output. An adapter that
 * never gives it only leaves new links without a paid wrapper on their waiting screen (`Look.wrapper`).
 */
export interface TxOutput {
    readonly pkh: Uint8Array | null;
    readonly spent: boolean;
    readonly sats?: bigint;
    readonly token?: boolean;
    readonly data?: Uint8Array;
}

/** A whole transaction as the guard reads it to take a new link: whether the network holds it final, and every output. */
export interface TxRead {
    readonly final: boolean;
    readonly outputs: readonly TxOutput[];
}

/**
 * The chain, as far as the guard looks at it. `at`: what the plain pay-to-public-key-hash place of `pkh` holds in
 * unspent coins. `spentOf`: the outputs of a transaction, each with whether it was spent. Both answer 'unknown'
 * whenever the chain could not be asked or did not answer clearly (and for a transaction it does not have): an
 * error is never "empty", since a gift read as empty is told to its holder as gone.
 *
 * An adapter must not tie the guard to one node: it makes one `Chain` per host of the page's own list
 * (`CHRONIK_HOSTS`) and joins them with `failover` (`failover.ts`), so that a node going down leaves the guard
 * working as long as the page itself does.
 */
export interface Chain {
    at(pkh: Uint8Array): Promise<Place | 'unknown'>;
    spentOf(txid: string): Promise<TxOutput[] | 'unknown'>;
    /**
     * A transaction whole: its outputs with their satoshis and tokens, and whether it is final. 'unknown' as for
     * `spentOf`. A chain without it cannot judge a new link's payment, and the guard takes none.
     */
    tx?(txid: string): Promise<TxRead | 'unknown'>;
}

/**
 * What the adapter must forget, and when. The logic forgets lazily, on a request that happens by; a link nobody
 * asks about again is never looked at, so the adapter must end these itself (a sweep by date). For a
 * link's record its timed run may call `Guard.tidy`, which applies the guard's own, earlier ends as well (a link
 * never paid for, a link whose gifts are all gone) and says when to call again; the dates here hold either way:
 *  - a record: 400 days after its `made` (KEEP_SEC), whatever it holds; a tombstone (`dead`) the same, never
 *    sooner, since the name must stay taken as long as the link would have lived;
 *  - a count of `Marks`: `spanSec` after its first bump, exactly: a network waits as long as it was told, no
 *    longer and no shorter;
 *  - the entries of a window, and the mark that it is closed: they may go one day after the window's moment
 *    (`release`), and must be gone when the link's record goes. Until then a closed window stays closed;
 *  - those in a line: they may go at any time, and must be gone when the link's record goes.
 * Nothing else is kept. The adapter must also give every call here an end of its own where the platform has
 * one; the guard gives up on a call after `storeMs` or `chainMs` whether or not the adapter does.
 */

/** A timer the guard can stop: `after` runs `fn` once in `ms` milliseconds unless what it returns was called first. */
export interface Timer {
    after(ms: number, fn: () => void): () => void;
}

/** The time, in whole seconds. */
export interface Clock {
    now(): number;
}

/** Bytes nobody can guess. */
export interface Random {
    bytes(n: number): Uint8Array;
}

export interface GuardDeps {
    readonly store: Store;
    readonly marks: Marks;
    readonly entries: Entries;
    /** The line of a link, where many ask at once. Left out: there is none, and every request is on its own. */
    readonly line?: Line;
    /**
     * True: a big link's line is the lighter one (`Line.peek`, LINE_SERVE_BIG). Left out: every link's line is the one
     * every link has. Links of a hundred gifts or fewer have that one either way.
     */
    readonly light?: boolean;
    /**
     * With the lighter line: from how many standing in it a request that would join after a lost write joins at once
     * instead of trying the write. Left out, or 0: it always tries the write first.
     */
    readonly early?: number;
    readonly chain: Chain;
    readonly clock: Clock;
    readonly random: Random;
    /**
     * The server's secret salt: a network is only ever kept as a keyed hash under it, and in a link's record and
     * windows as a hash of the link's name and the network together. At least 16 bytes.
     */
    readonly salt: Uint8Array;
    /** How the guard waits: the platform's own timer when left out. */
    readonly timer?: Timer;
    /** How long a call to the chain, and one to the store, the counts or the entries, is waited for, in milliseconds (4500 and 5000 when left out). */
    readonly chainMs?: number;
    readonly storeMs?: number;
    /** The server's fee for a new link where one is due, in sats: of 100 gifts or fewer, and of more (FEE_SMALL_SATS and FEE_BIG_SATS when left out). */
    readonly fees?: { readonly small: number; readonly big: number };
    /** From how full a cap, in percent, every new link of its kind pays the fee (SURGE_AT when left out); null: never for that reason. */
    readonly surgeAt?: number | null;
    /**
     * True only in tests of records made before links were registered after their payment: a `new` without the
     * transactions that paid for it is then taken as it was before. Never set by the hosted guard.
     */
    readonly unpaidNew?: true;
    /**
     * Whether a new link's first gift signs for it (`own.ts`). Left out: 'off', and the guard does exactly what it did
     * before there was such a thing. 'try': a page that says it can is asked for it; every answer is the one 'off'
     * gives, and the signature is looked at only after the answer, through `later`, for the day counts alone. 'must':
     * a link is registered only with it, under the rules of binding that go with it.
     */
    readonly proof?: 'try' | 'must';
    /** The checker of a signature, loaded when first needed (`loadChecker` when left out). */
    readonly checker?: () => Promise<Checker>;
    /**
     * Work to do after the answer is given, which nothing in the answer waits for: the platform's own way of keeping a
     * request alive a while (`waitUntil`). Left out: such work is not done.
     */
    readonly later?: (work: () => Promise<void>) => void;
}

/** A turn of the event loop: what a real store, far away, takes at the least. */
const turn = (): Promise<void> => new Promise(done => setTimeout(done, 0));

/**
 * A store in memory, for the tests. `beforePut` runs just before a write is compared: a test writes to the store
 * from inside it to be the other request that got there first, or returns true to make this write lose outright.
 * `lag` makes every call take a turn, so that requests made at once truly read the same record. `ended` holds the
 * names of the links the guard has ended whose records are still kept.
 */
export class MemoryStore implements Store {
    readonly rows = new Map<string, Stored>();
    readonly ended = new Set<string>();
    /** The big links among the records, and how many of them may be live (`bigMost`; no cap when left at Infinity). */
    readonly big = new Set<string>();
    bigMost = Number.POSITIVE_INFINITY;
    /** The most live links (no cap when left at Infinity). */
    liveMost = Number.POSITIVE_INFINITY;
    /** Which link each payment is bound to (`NewRecord.funds`). */
    readonly funds = new Map<string, string>();
    beforePut: ((lid: string, data: string) => boolean | void | Promise<boolean | void>) | null = null;
    lag = false;
    gets = 0;
    puts = 0;

    async get(lid: string): Promise<Stored | null> {
        this.gets++;
        if (this.lag) await turn();
        return this.rows.get(lid) ?? null;
    }

    async put(lid: string, data: string, expectVersion: number | null, big?: boolean, more?: NewRecord): Promise<boolean> {
        if (this.beforePut && (await this.beforePut(lid, data)) === true) return false;
        if (this.lag) await turn();
        const cur = this.rows.get(lid);
        if ((cur?.version ?? null) !== expectVersion) return false;
        if (expectVersion === null) {
            const funds = more?.funds ?? [];
            if (funds.some(t => this.funds.has(t) && this.funds.get(t) !== lid)) throw new FundsTaken();
            const extra = (most: number): number => (more?.margin === true ? marginOf(most) : 0);
            if (this.live() >= this.liveMost + extra(this.liveMost)) throw new StoreFull();
            if (big === true) {
                if (this.liveBig() >= this.bigMost + extra(this.bigMost)) throw new StoreFull();
                this.big.add(lid);
            }
            for (const t of funds) this.funds.set(t, lid);
        }
        this.rows.set(lid, { version: (cur?.version ?? 0) + 1, data });
        this.puts++;
        return true;
    }

    async bound(lid: string, txids: readonly string[]): Promise<readonly string[]> {
        if (this.lag) await turn();
        return txids.filter(t => this.funds.has(t) && this.funds.get(t) !== lid);
    }

    async usage(): Promise<Usage> {
        return { live: this.live(), liveMost: this.liveMost, big: this.liveBig(), bigMost: this.bigMost };
    }

    /** How many big links are live: kept, and not ended. */
    liveBig(): number {
        return [...this.big].filter(lid => !this.ended.has(lid)).length;
    }

    /** A `put` in every way; when it wrote, the link is no longer among the live ones. */
    async end(lid: string, data: string, expectVersion: number): Promise<boolean> {
        if (!(await this.put(lid, data, expectVersion))) return false;
        this.ended.add(lid);
        return true;
    }

    async delete(lid: string, expectVersion: number): Promise<boolean> {
        if (this.lag) await turn();
        if (this.rows.get(lid)?.version !== expectVersion) return false;
        this.rows.delete(lid);
        this.ended.delete(lid);
        this.big.delete(lid);
        for (const [t, of] of this.funds) if (of === lid) this.funds.delete(t);
        return true;
    }

    /** How many links are live: kept, and not ended. For a test. */
    live(): number {
        return this.rows.size - this.ended.size;
    }
}

/**
 * Counts in memory, forgotten by the same clock the guard reads. The count itself is one step, as the port asks;
 * `lag` puts a turn before it, as a count kept far away would have, and `broken` makes every count fail.
 */
export class MemoryMarks implements Marks {
    private readonly rows = new Map<string, { n: number; until: number }>();
    lag = false;
    broken = false;
    /** How many calls were made, of `bump` and `bumpUnder` together. */
    bumps = 0;
    /** How many of them counted one more; the others only read, or found the count at its most. */
    wrote = 0;

    constructor(private readonly clock: Clock) {}

    async bump(key: string, spanSec: number, by: 1 | 0 = 1): Promise<number> {
        if (this.lag) await turn();
        if (this.broken) throw new Error('The count could not be written');
        this.bumps++;
        const now = this.clock.now();
        const row = this.rows.get(key);
        const live = row && now < row.until ? row : null;
        if (by === 0) return live?.n ?? 0;
        this.wrote++;
        const n = (live?.n ?? 0) + 1;
        this.rows.set(key, { n, until: live?.until ?? now + spanSec });
        return n;
    }

    async bumpUnder(key: string, spanSec: number, most: number): Promise<number | null> {
        if (this.lag) await turn();
        if (this.broken) throw new Error('The count could not be written');
        this.bumps++;
        const now = this.clock.now();
        const row = this.rows.get(key);
        const live = row && now < row.until ? row : null;
        // At its most the count is left as it is: nothing written, as the statement in SQL changes no row then.
        if (live && live.n >= most) return null;
        this.wrote++;
        const n = (live?.n ?? 0) + 1;
        this.rows.set(key, { n, until: live?.until ?? now + spanSec });
        return n;
    }

    /** The count under a key now, for a test. */
    count(key: string): number {
        const row = this.rows.get(key);
        return row && this.clock.now() < row.until ? row.n : 0;
    }

    /** Every key held, for a test that looks for what must never be one. */
    keys(): string[] {
        return [...this.rows.keys()];
    }
}

/** By rank, then by seat: the order `Entries.all` promises. Plain comparison of the text, as an SQL `ORDER BY` in binary collation does. */
const byRank = (x: readonly [string, string, string], y: readonly [string, string, string]): number =>
    x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0;

/** Entries in memory, each kept with its rank. `lag` puts a turn before each call. */
export class MemoryEntries implements Entries {
    private readonly rows = new Map<string, [seat: string, net: string, rank: string][]>();
    private readonly closed = new Set<string>();
    lag = false;
    adds = 0;
    /** How often `has` was asked, for a test. */
    reads = 0;

    async add(lid: string, release: number, seat: string, net: string, rank: string, mostOfNet: number, mostInAll: number): Promise<'in' | 'net' | 'full' | 'closed'> {
        if (this.lag) await turn();
        const key = `${lid}:${release}`;
        if (this.closed.has(key)) return 'closed';
        const list = this.rows.get(key) ?? [];
        if (list.some(e => e[0] === seat)) return 'in';
        if (list.filter(e => e[1] === net).length >= mostOfNet) return 'net';
        if (list.length >= mostInAll) return 'full';
        list.push([seat, net, rank]);
        this.rows.set(key, list);
        this.adds++;
        return 'in';
    }

    async all(lid: string, release: number): Promise<Entry[]> {
        if (this.lag) await turn();
        this.closed.add(`${lid}:${release}`);
        return [...(this.rows.get(`${lid}:${release}`) ?? [])].sort(byRank).map(e => [e[0], e[1]] as const);
    }

    async clear(lid: string, release: number): Promise<void> {
        this.closed.add(`${lid}:${release}`);
        this.rows.delete(`${lid}:${release}`);
    }

    async has(lid: string, release: number, seat: string): Promise<boolean> {
        if (this.lag) await turn();
        this.reads++;
        return (this.rows.get(`${lid}:${release}`) ?? []).some(e => e[0] === seat);
    }

    /** Those who wait in a window, in the order they came, for a test: unlike `all`, looking does not close it. */
    peek(lid: string, release: number): Entry[] {
        return (this.rows.get(`${lid}:${release}`) ?? []).map(e => [e[0], e[1]] as const);
    }

    /** The rank a seat was first added with, for a test; undefined when it is not in the window. */
    rankOf(lid: string, release: number, seat: string): string | undefined {
        return this.rows.get(`${lid}:${release}`)?.find(e => e[0] === seat)?.[2];
    }

    /** How many lists are held, and how long all of them are together, for a test. */
    size(): [lists: number, entries: number] {
        return [this.rows.size, [...this.rows.values()].reduce((n, l) => n + l.length, 0)];
    }
}

/** The line in memory, beside a store in memory, as many links as there are. */
export class MemoryLine implements Line {
    private readonly rows = new Map<string, Map<string, { net: string; at: number }>>();
    joins = 0;
    peeks = 0;

    constructor(private readonly store: MemoryStore) {}

    async get(lid: string, since: number, most: number): Promise<RecordAndLine> {
        const record = await this.store.get(lid);
        return { record, line: record ? this.standing(lid, since).slice(0, most) : [] };
    }

    async join(lid: string, seat: string, net: string, at: number, since: number, most: number): Promise<RecordAndLine> {
        if (this.store.rows.has(lid)) {
            const line = this.rows.get(lid) ?? new Map<string, { net: string; at: number }>();
            this.rows.set(lid, line);
            const here = line.get(seat);
            if (!here || here.at < since) line.set(seat, { net, at });
            this.joins++;
        }
        return this.get(lid, since, most);
    }

    async put(lid: string, data: string, expectVersion: number, leave: readonly string[]): Promise<boolean> {
        if (!(await this.store.put(lid, data, expectVersion))) return false;
        for (const seat of leave) this.rows.get(lid)?.delete(seat);
        return true;
    }

    async peek(lid: string, seat: string, since: number): Promise<{ readonly version: number; readonly here: boolean } | null> {
        this.peeks++;
        const record = await this.store.get(lid);
        if (!record) return null;
        const at = this.rows.get(lid)?.get(seat)?.at;
        return { version: record.version, here: at !== undefined && at >= since };
    }

    /** Everybody who stands in a line since a moment or later, in its order. For a test too. */
    standing(lid: string, since = 0): Entry[] {
        return [...(this.rows.get(lid) ?? [])]
            .filter(([, e]) => e.at >= since)
            .sort(([a, x], [b, y]) => x.at - y.at || byRank([a, '', x.net], [b, '', y.net]))
            .map(([seat, e]) => [seat, e.net] as const);
    }
}
