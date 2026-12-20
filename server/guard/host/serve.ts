/*
 * The hosted guard, joined: one request of the web, the platform's settings and its database in, one answer out.
 * The platform's own file (`functions/api/guard/[op].ts`) is one line that calls `serve`; everything else is here,
 * on Web-standard APIs alone, so that it is tested in Node as it runs.
 *
 * What is made when:
 *  - Once, with the module: plain data only, which node of the page's list answered last and since when, and
 *    whether the last sweep left work for a next one. No request ever waits for something another request
 *    started.
 *  - With every request that passed the door's checks: a guard of its own, over a database that counts the calls
 *    this request makes and refuses the one past its most, and over a chain (one node per host of the page's
 *    list, joined by the fail-over) that counts the questions this request sends to the nodes and sends none past
 *    their most. Both draw from one budget of calls outward, so that the two together stay under what the
 *    platform allows one request. A request therefore ends by the guard's own rule: "try again" from the
 *    database, 'unknown' from the chain.
 *  - After the answer, now and then: the timed sweep, on what the answer left of that budget. It does not start
 *    when little is left, and names no more links than what is left can carry. Nothing the guard decides waits
 *    for it, and nothing it does or fails at reaches the answer.
 *  - Or, on a host that runs the sweep by a timer of its own (`ServeOptions.timed`), never after an answer: the host
 *    calls `sweepOnce`, which makes the means of one request for the sweep alone.
 *
 * While the switch is off, or the salt is not one the guard can use, the database is not touched at all.
 * Nothing is logged, and no text of an error leaves this file.
 */
import { CHRONIK_HOSTS } from '../../../src/core/chain/hosts';
import { failover, failoverMemory, type FailoverMemory } from '../failover';
import type { Checker } from '../own';
import { CHAIN_TRIES, KEEP_SEC, STORE_MS, makeGuard, type Guard } from '../guard';
import { FEE_BIG_XEC, FEE_SMALL_XEC, SURGE_AT } from '../fee';
import type { Chain, Clock, Random } from '../ports';
import { nodeChain } from './chain';
import { handle, type HostDeps, type Version } from './http';
import { CALLS_MOST, LINKS_MOST, ROWS_MOST, SQL_CALLS_MOST, callBudget, countedSql, sqlEntries, sqlLine, sqlMarks, sqlStore, sqlSweep, sqlTidied, type Budget, type CountedSql, type Sql, type SqlRows, type SqlValue } from './sql';

/* ---- The platform's shapes, as far as they are used ---- */

/** What a statement gives back: its rows under `results`. */
export interface DbResult {
    readonly results?: unknown;
}

/** A statement of the platform's database, before and after its values are bound. */
export interface DbStatement {
    bind(...values: unknown[]): DbStatement;
    all(): Promise<DbResult>;
}

/** The platform's database: a statement is prepared, bound and run; `batch` runs several as one transaction. */
export interface Db {
    prepare(sql: string): DbStatement;
    batch(statements: DbStatement[]): Promise<DbResult[]>;
}

/** What the platform hands the function: the database, and the settings as text. */
export interface HostEnv {
    readonly DB?: Db;
    /** `off`, `no-new`, `no-quote` or `on` (see `HostDeps.mode`). Left out, or anything else: off. */
    readonly GUARD_MODE?: string;
    /** The hosts the guard answers on, separated by commas. */
    readonly GUARD_HOSTS?: string;
    /**
     * The origins of the pages that may ask the guard from another host of the same site, separated by commas
     * (`https://gift.example`). Each is read as a URL and only its origin is kept; one that is not an https URL is
     * left out. Left out, or empty: the page's own origin only (`HostDeps.pages`).
     */
    readonly GUARD_PAGES?: string;
    /** The commit the guard was built from, as `version` tells it: 7 to 40 hexadecimal digits. Anything else: not known. */
    readonly GUARD_COMMIT?: string;
    /**
     * The commit the platform says it deployed, where it says one: read by the same rule, and only when
     * `GUARD_COMMIT` gives none, so that a host that is deployed from the repository tells its commit with nothing set.
     */
    readonly CF_PAGES_COMMIT_SHA?: string;
    /** The guard's salt in base64: at least 16 bytes. Missing or shorter: the guard is off. */
    readonly GUARD_SALT?: string;
    /**
     * Whole numbers above nought: the most links live at one time, the most records kept in all, the most calls
     * to the database and the most questions to the nodes one request makes, and the most links one timed sweep
     * names to the guard.
     */
    readonly GUARD_LINKS_MOST?: string;
    readonly GUARD_ROWS_MOST?: string;
    readonly GUARD_SQL_MOST?: string;
    readonly GUARD_FETCH_MOST?: string;
    readonly GUARD_TIDY_MOST?: string;
    /** The most calls outward one request makes, to the database and to the nodes together: a whole number above nought. */
    readonly GUARD_CALLS_MOST?: string;
    /** The least time between two timed sweeps, in seconds: a whole number, SWEEP_EVERY_LEAST at the least. */
    readonly GUARD_SWEEP_EVERY?: string;
    /** `off`: no line where many ask at once (`Line`), and every request is on its own. Left out, or anything else: there is one. */
    readonly GUARD_LINE?: string;
    /**
     * `off`: big links (more than a hundred gifts) have the line every link has. Left out, or anything else: theirs
     * is the lighter one (`GuardDeps.light`). Links of a hundred gifts or fewer are the same either way.
     */
    readonly GUARD_LINE_LIGHT?: string;
    /** A whole number above nought: in the lighter line, from how many standing there a newcomer joins at once. Left out: never. */
    readonly GUARD_LINE_EARLY?: string;
    /**
     * The most big links (more than a hundred gifts) live at one time: a whole number, 0 for none. Left out, or
     * anything else: BIG_MOST_DEFAULT. The guard answers "busy" to a new big link past it.
     */
    readonly GUARD_BIG_MOST?: string;
    /**
     * The server's fee for a new link where one is due, in whole XEC: for a link of 100 gifts or fewer, and for a bigger
     * one. Left out, or not a whole number above nought: FEE_SMALL_XEC and FEE_BIG_XEC.
     */
    readonly GUARD_FEE_SMALL?: string;
    readonly GUARD_FEE_BIG?: string;
    /**
     * From how full a cap, in percent (1 to 99), every new link of its kind pays the fee. `off`: never for that reason
     * (a network past its free share, and a cap that is reached, still ask for it). Left out, or anything else: SURGE_AT.
     */
    readonly GUARD_SURGE_AT?: string;
    /**
     * Whether a new link's first gift signs for it (`GuardDeps.proof`): `try` or `must`. Left out, or anything else:
     * off, and the guard is what it was before.
     */
    readonly GUARD_PROOF?: string;
}

/** What outlives the answer is handed to the platform here. */
export interface HostContext {
    waitUntil(promise: Promise<unknown>): void;
}

/**
 * What a test brings in place of the world; the platform's file brings none of it. A host that keeps running between
 * requests says here that it runs the sweep itself (`timed`).
 */
export interface ServeOptions {
    /** The chain, in place of the one made of the page's list. Its questions are its own and are not counted. */
    readonly chain?: Chain;
    /** How a node is reached, in place of the platform's `fetch`. */
    readonly fetch?: typeof fetch;
    /** What is kept between requests, in place of the module's own. */
    readonly kept?: Kept;
    /** The time in whole seconds, in place of the platform's. */
    readonly clock?: Clock;
    /** Whether this request tries the sweep, in place of chance. */
    readonly sweeps?: () => boolean;
    /** Take a `new` without its payments, as before links were registered after them: for tests of such records only. */
    readonly unpaidNew?: true;
    /** The checker of a first gift's signature, in place of the vendored one loaded on first use. */
    readonly checker?: () => Promise<Checker>;
    /**
     * The host runs the timed sweep by a timer of its own (`sweepOnce`): no request tries it after its answer, by
     * chance or because a sweep left links waiting. Left out: requests try it, as on the platform.
     */
    readonly timed?: true;
}

/** What the timed sweep is given in place of the world, when a test brings it; the host brings none of it. */
export type SweepOptions = Pick<ServeOptions, 'chain' | 'fetch' | 'clock' | 'kept'>;

/** What one run of `sweepOnce` tells its caller: whether links still wait, and in how many seconds to run again. */
export interface SweepTurn {
    readonly waiting: boolean;
    readonly againSec: number;
}

/* ---- The settings ---- */

export interface Settings {
    readonly mode: 'no-new' | 'no-quote' | 'on';
    readonly hosts: readonly string[];
    /** Origins, as a URL spells them. */
    readonly pages: readonly string[];
    /** Small letters; null: not known. */
    readonly commit: string | null;
    readonly salt: Uint8Array;
    readonly linksMost: number;
    readonly rowsMost: number;
    readonly sqlMost: number;
    readonly fetchMost: number;
    readonly tidyMost: number;
    readonly callsMost: number;
    readonly sweepEvery: number;
    readonly line: boolean;
    readonly light: boolean;
    /** 0: never. */
    readonly early: number;
    /** 0: no big link is made. */
    readonly bigMost: number;
    /** The fee where one is due, in whole XEC. */
    readonly feeSmall: number;
    readonly feeBig: number;
    /** From how full a cap, in percent, every new link pays the fee; null: never for that reason. */
    readonly surgeAt: number | null;
    /** Whether a new link's first gift signs for it; null: off. */
    readonly proof: 'try' | 'must' | null;
}

/** How many big links may be live when the setting says nothing: none, until they are turned on by the setting. */
export const BIG_MOST_DEFAULT = 0;

/** The fewest bytes a salt has. */
const SALT_MIN = 16;
/** One request in this many tries the sweep. */
export const SWEEP_ONE_IN = 20;
/**
 * The most questions one request sends to the nodes when no other number is set. It and the most calls to the
 * database are each an upper bound of their kind; what holds the two together under what the platform allows
 * one request is the budget both draw from (`CALLS_MOST`).
 */
export const FETCHES_MOST = 40;
/**
 * The fewest calls to the database a request may be set to: fewer would leave a sweep nothing to work with after
 * any answer, and nothing would ever be forgotten. A setting below it is not taken.
 */
export const SQL_MOST_LEAST = 20;
/** The least time between two sweeps when no other number is set, in seconds, and the shortest it may be set to. */
export const SWEEP_EVERY = 600;
export const SWEEP_EVERY_LEAST = 60;
/** The shortest time between two sweeps while links wait to be looked at: a tenth of the interval, and never less than this. */
export const SWEEP_SOON_LEAST = 30;
/** The most links one sweep names to the guard when no other number is set. */
export const TIDY_MOST = 5;
/** The fewest calls to the database that must be left for a sweep to start: its own two and one look at a link. */
export const SWEEP_NEEDS = 12;
/**
 * What one look at a link takes: of the database, and of the nodes. A place is one question to one node; only a
 * node that hangs or fails brings in another, and a look that then runs out of questions reads 'unknown' and is
 * taken up again later.
 */
export const TIDY_SQL_NEEDS = 8;
export const TIDY_FETCH_NEEDS = CHAIN_TRIES;
/** The most looks one sweep takes at one link that has more to be read at once. */
export const TIDY_ROUNDS_MOST = 20;

/**
 * A whole number above nought written in digits, or the default: a setting that cannot be read changes nothing,
 * and neither does one below `least`.
 */
function countOf(text: unknown, otherwise: number, least = 1): number {
    if (typeof text !== 'string' || !/^[1-9][0-9]{0,14}$/.test(text.trim())) return otherwise;
    const n = Number(text.trim());
    return n < least ? otherwise : n;
}

/** How soon a sweep may follow one that left links waiting, for an interval of `every` seconds. */
export const soonOf = (every: number): number => Math.min(every, Math.max(SWEEP_SOON_LEAST, Math.floor(every / 10)));

/** The bytes of standard base64, or null when the text is not that. */
function bytesOf(text: unknown): Uint8Array | null {
    if (typeof text !== 'string') return null;
    const s = text.trim();
    if (s.length === 0 || s.length > 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
    try {
        const raw = atob(s);
        const out = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
        return out;
    } catch {
        return null;
    }
}

/**
 * The settings as the guard uses them, or null when the guard is off: the switch says so or says nothing that is
 * known, or there is no salt of at least 16 bytes. The guard names every network by its salt, so without one it
 * does not run at all.
 */
export function settingsOf(env: HostEnv | null | undefined): Settings | null {
    try {
        if (env === null || typeof env !== 'object') return null;
        const mode = typeof env.GUARD_MODE === 'string' ? env.GUARD_MODE.trim() : '';
        if (mode !== 'on' && mode !== 'no-new' && mode !== 'no-quote') return null;
        const salt = bytesOf(env.GUARD_SALT);
        if (salt === null || salt.length < SALT_MIN) return null;
        const hosts = (typeof env.GUARD_HOSTS === 'string' ? env.GUARD_HOSTS : '')
            .split(',')
            .map(h => h.trim().toLowerCase())
            .filter(h => h.length > 0);
        return {
            mode,
            hosts,
            pages: pagesOf(env.GUARD_PAGES),
            commit: commitOf(env.GUARD_COMMIT) ?? commitOf(env.CF_PAGES_COMMIT_SHA),
            salt,
            linksMost: countOf(env.GUARD_LINKS_MOST, LINKS_MOST),
            rowsMost: countOf(env.GUARD_ROWS_MOST, ROWS_MOST),
            sqlMost: countOf(env.GUARD_SQL_MOST, SQL_CALLS_MOST, SQL_MOST_LEAST),
            fetchMost: countOf(env.GUARD_FETCH_MOST, FETCHES_MOST),
            tidyMost: countOf(env.GUARD_TIDY_MOST, TIDY_MOST),
            callsMost: countOf(env.GUARD_CALLS_MOST, CALLS_MOST),
            sweepEvery: countOf(env.GUARD_SWEEP_EVERY, SWEEP_EVERY, SWEEP_EVERY_LEAST),
            line: !(typeof env.GUARD_LINE === 'string' && env.GUARD_LINE.trim().toLowerCase() === 'off'),
            light: !(typeof env.GUARD_LINE_LIGHT === 'string' && env.GUARD_LINE_LIGHT.trim().toLowerCase() === 'off'),
            early: countOf(env.GUARD_LINE_EARLY, 0),
            bigMost: typeof env.GUARD_BIG_MOST === 'string' && env.GUARD_BIG_MOST.trim() === '0' ? 0 : countOf(env.GUARD_BIG_MOST, BIG_MOST_DEFAULT),
            feeSmall: Math.min(countOf(env.GUARD_FEE_SMALL, FEE_SMALL_XEC), FEE_MOST_XEC),
            feeBig: Math.min(countOf(env.GUARD_FEE_BIG, FEE_BIG_XEC), FEE_MOST_XEC),
            surgeAt: surgeOf(env.GUARD_SURGE_AT),
            proof: proofOf(env.GUARD_PROOF),
        };
    } catch {
        return null;
    }
}

/**
 * The pages' origins, each as a URL spells it, so that a slash at the end or capital letters still name the same
 * origin; an entry that is not an https URL is left out, and so is one already there.
 */
function pagesOf(text: unknown): string[] {
    const pages: string[] = [];
    if (typeof text !== 'string') return pages;
    for (const entry of text.split(',')) {
        const word = entry.trim();
        if (word.length === 0) continue;
        try {
            const url = new URL(word);
            if (url.protocol === 'https:' && !pages.includes(url.origin)) pages.push(url.origin);
        } catch {
            /* not a URL: left out */
        }
    }
    return pages;
}

/** The commit setting in small letters, or null when it is not 7 to 40 hexadecimal digits. */
function commitOf(text: unknown): string | null {
    const word = typeof text === 'string' ? text.trim().toLowerCase() : '';
    return /^[0-9a-f]{7,40}$/.test(word) ? word : null;
}

/** The most a fee setting is taken as, in XEC: a page draws no request for more (`FEE_MOST_XEC` there too). */
export const FEE_MOST_XEC = 1_000_000;

/** The signature setting: `try` or `must`, else null (off). */
function proofOf(text: unknown): 'try' | 'must' | null {
    const word = typeof text === 'string' ? text.trim().toLowerCase() : '';
    return word === 'try' || word === 'must' ? word : null;
}

/** The surge setting: `off`, a whole percent from 1 to 99, or SURGE_AT for anything else. */
function surgeOf(text: unknown): number | null {
    if (typeof text === 'string' && text.trim().toLowerCase() === 'off') return null;
    const n = countOf(text, SURGE_AT);
    return n >= 1 && n <= 99 ? n : SURGE_AT;
}

/* ---- The database ---- */

/** Said in place of whatever the database said: its own words stay with it. */
const failed = (): Error => new Error('The database could not be asked');

function rowsOf(result: DbResult | null | undefined): SqlRows {
    const rows = result?.results;
    if (!Array.isArray(rows)) throw failed();
    return rows as SqlRows;
}

/** The platform's database as the `Sql` the adapters ask. An error of the database is told on as a failure and nothing more. */
export function dbSql(db: Db | undefined): Sql {
    const statement = (sql: string, params: readonly SqlValue[]): DbStatement => {
        const prepared = db!.prepare(sql);
        return params.length === 0 ? prepared : prepared.bind(...params);
    };
    return {
        async all(sql, params) {
            let result: DbResult;
            try {
                result = await statement(sql, params).all();
            } catch {
                throw failed();
            }
            return rowsOf(result);
        },
        async batch(list) {
            let results: DbResult[];
            try {
                results = await db!.batch(list.map(s => statement(s.sql, s.params)));
            } catch {
                throw failed();
            }
            if (!Array.isArray(results)) throw failed();
            return results.map(rowsOf);
        },
    };
}

/** The one number `version` reads: the schema of the database. It writes nothing and reads no count. */
const SCHEMA_OF = "SELECT v FROM meta WHERE k = 'schema'";

/**
 * What `version` tells, from one read of the database; a failure is told on as one, and so is a read that takes
 * longer than the guard waits for its store (STORE_MS).
 */
async function versionOf(db: Db | undefined, set: Settings): Promise<Version> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(failed()), STORE_MS);
    });
    try {
        const rows = await Promise.race([dbSql(db).all(SCHEMA_OF, []), late]);
        const v = rows[0]?.v;
        return { schema: typeof v === 'number' && Number.isSafeInteger(v) ? v : null, commit: set.commit };
    } finally {
        clearTimeout(timer);
    }
}

/* ---- The chain ---- */

/** A `fetch` that counts its calls. */
export interface CountedFetch {
    readonly fetch: typeof fetch;
    /** How many more it will send. */
    left(): number;
}

/**
 * A `fetch` for one request: it counts the calls made through it and, once `most` were made, throws instead of
 * sending another. A node that could not be asked is 'unknown' to the guard, never "empty", so a request that
 * has asked all it may ends with "try again". The number is a setting of the platform's file. Given a `budget`,
 * every call takes one from it as well, and none is sent once the budget is spent: the request's calls to the
 * database draw from the same one.
 */
export function countedFetch(inner: typeof fetch | undefined, most: number = FETCHES_MOST, budget?: Budget): CountedFetch {
    let calls = 0;
    const left = (): number => Math.max(0, Math.min(most - calls, budget === undefined ? most : budget.left()));
    const counted = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        if (calls >= most || (budget !== undefined && !budget.take())) return Promise.reject(new Error('This request has asked the nodes as often as it may'));
        calls++;
        // The platform's own `fetch` is looked up when it is called, and called as it expects to be.
        return inner === undefined ? fetch(input, init) : inner(input, init);
    };
    return { fetch: counted as typeof fetch, left };
}

/**
 * The chain of one request: every host of the page's list, in its order, each asked through the request's own
 * counted `fetch`. A place and a transaction are asked of one node, and of the next only when that one fails or hangs. Once
 * the request has asked all it may, no node is asked and none is thought the worse of.
 */
export function chainOver(counted: CountedFetch, memory: FailoverMemory): Chain {
    return failover(
        CHRONIK_HOSTS.map(host => nodeChain(host, { fetch: counted.fetch })),
        { memory, open: () => counted.left() > 0 },
    );
}

/* ---- What every request shares, and what each has of its own ---- */

/**
 * What is kept between requests, plain data all of it. `nodes`: which node answered last and since when; every
 * question is asked anew by the request that needs it. `sweepAt`: when a sweep left links waiting, the moment
 * from which the next request tries the sweep without leaving it to chance; null otherwise.
 */
export interface Kept {
    readonly nodes: FailoverMemory;
    sweepAt: number | null;
}

/** A new one: the head of the list first, and no sweep waited for. */
export const kept = (): Kept => ({ nodes: failoverMemory(), sweepAt: null });

const KEPT: Kept = kept();
/**
 * What the timer's sweep keeps: the nodes' memory is the requests' own, so that both ask the node that answered last;
 * its `sweepAt` is its own, and no request reads it.
 */
const TIMED: Kept = { nodes: KEPT.nodes, sweepAt: null };

const CLOCK: Clock = { now: () => Math.floor(Date.now() / 1000) };
const RANDOM: Random = { bytes: n => crypto.getRandomValues(new Uint8Array(n)) };

/** One request in SWEEP_ONE_IN, by chance. */
function byChance(): boolean {
    return crypto.getRandomValues(new Uint32Array(1))[0]! % SWEEP_ONE_IN === 0;
}

/** The address the platform itself says the request came from: its own header, and no other. */
const addressOf = (request: Request): string | null => request.headers.get('cf-connecting-ip');

/** The door while the guard is off: it answers as if nothing were here. */
const OFF: HostDeps = {
    mode: 'off',
    hosts: [],
    addressOf,
    guard: () => {
        throw new Error('The guard is off');
    },
};

/**
 * What one request works with: the database and the chain, each with its count, the budget both draw from, and
 * how many questions the chain has left.
 */
interface Means {
    readonly sql: CountedSql;
    readonly chain: Chain;
    readonly budget: Budget;
    readonly fetchesLeft: () => number;
}

function meansOf(db: Db | undefined, set: Settings, more: ServeOptions, nodes: FailoverMemory): Means {
    const budget = callBudget(set.callsMost);
    const sql = countedSql(dbSql(db), set.sqlMost, budget);
    if (more.chain) return { sql, chain: more.chain, budget, fetchesLeft: () => Number.POSITIVE_INFINITY };
    const counted = countedFetch(more.fetch, set.fetchMost, budget);
    return { sql, chain: chainOver(counted, nodes), budget, fetchesLeft: counted.left };
}

/**
 * Work a request leaves for after its answer, handed to the platform to keep alive (`HostContext.waitUntil`). It is
 * started only once the answer is on its way: one turn of the timer later, never in the same go as the answer. Nothing
 * it does or fails at reaches the answer.
 */
export function laterOf(ctx: HostContext): (work: () => Promise<void>) => void {
    return work => {
        try {
            ctx.waitUntil(
                new Promise<void>(next => setTimeout(next, 0))
                    .then(work)
                    .catch(() => undefined),
            );
        } catch {
            /* not kept alive: not done */
        }
    };
}

/** A guard over the means of one request. */
function guardOver(means: Means, set: Settings, clock: Clock, unpaidNew = false, later?: (work: () => Promise<void>) => void, checker?: () => Promise<Checker>): Guard {
    return makeGuard({
        store: sqlStore(means.sql, { clock, mostLinks: set.linksMost, mostRows: set.rowsMost, mostBig: set.bigMost }),
        marks: sqlMarks(means.sql, clock),
        entries: sqlEntries(means.sql),
        ...(set.line ? { line: sqlLine(means.sql), light: set.light, ...(set.early > 0 ? { early: set.early } : {}) } : {}),
        chain: means.chain,
        clock,
        random: RANDOM,
        salt: set.salt,
        fees: { small: set.feeSmall * 100, big: set.feeBig * 100 },
        surgeAt: set.surgeAt,
        ...(unpaidNew ? { unpaidNew: true as const } : {}),
        ...(set.proof !== null ? { proof: set.proof } : {}),
        ...(later !== undefined ? { later } : {}),
        ...(checker !== undefined ? { checker } : {}),
    });
}

/**
 * The timed sweep, after an answer, on what the answer left of the request's budget: the request and its sweep
 * together never make more calls than one request may. It does not start with fewer than SWEEP_NEEDS calls to
 * the database left, so that a run is not claimed by one that cannot carry it out. At most one call per interval
 * does anything (`sqlSweep` sees to that).
 *
 * It names no more links than what is left can carry, worked out before the run: one whole look at each. The
 * links it names are each looked at by the guard, which applies its own rules of forgetting to them, and the
 * time the guard gives for the next look is written back. A link of which the guard says "more now" (it reads a
 * link never seen paid a few gifts at a time) is looked at again at once, while enough is left for a whole look
 * and for writing back every link still to come, and no more than TIDY_ROUNDS_MOST times.
 *
 * A link that still has more to be read, or was not looked at for want of calls, is written back as due now. The
 * next run then comes sooner than the interval: `sqlSweep` lets one start `soonOf` the interval after the last
 * while a link is due, and `kept.sweepAt` has the first request from that moment try it without leaving it to
 * chance. That is the bound: one run in that shorter time at the most, whoever asks and however many, and only
 * for as long as a link waits. The run ends at the first thing that fails. Never throws. Says whether it left a link
 * waiting.
 */
async function sweep(means: Means, set: Settings, clock: Clock, state: Kept): Promise<boolean> {
    try {
        const { sql } = means;
        if (sql.left() < SWEEP_NEEDS) return false;
        const soon = soonOf(set.sweepEvery);
        // Its own two calls, and a whole look at each link it names.
        const due = Math.min(set.tidyMost, Math.floor((sql.left() - 2) / TIDY_SQL_NEEDS));
        const guard = guardOver(means, set, clock);
        const swept = await sqlSweep(sql, clock.now(), { keepSec: KEEP_SEC, due, everySec: set.sweepEvery, soonSec: soon });
        let waiting = false;
        for (let i = 0; i < swept.due.length; i++) {
            const lid = swept.due[i]!;
            // One call is kept back for each link still to come, so that every link named is at least written back.
            const after = swept.due.length - 1 - i;
            const enough = (): boolean =>
                sql.left() >= TIDY_SQL_NEEDS + after && means.fetchesLeft() >= TIDY_FETCH_NEEDS && means.budget.left() >= TIDY_SQL_NEEDS + TIDY_FETCH_NEEDS + after;
            // Not looked at for want of calls: named again by the next run, before those whose time comes later.
            let next: 'gone' | number = clock.now();
            for (let round = 0; round < TIDY_ROUNDS_MOST && next !== 'gone' && next <= clock.now() && enough(); round++) next = await guard.tidy(lid);
            if (next !== 'gone' && next <= clock.now()) waiting = true;
            await sqlTidied(sql, lid, next);
        }
        if (waiting) state.sweepAt = clock.now() + soon;
        return waiting;
    } catch {
        /* The next run does what this one did not. */
        return false;
    }
}

/**
 * One run of the timed sweep, for a host that runs it by a timer of its own (`ServeOptions.timed`). It is given the
 * means of one request, fresh and for itself alone: its own budget of calls, the same settings, the nodes' memory
 * the requests share. It does what the sweep after an answer does, and tells its caller when to come again: after
 * the interval, or after the shorter time (`soonOf`) while a link waits. While the switch is off, or there is no
 * salt the guard can use, it touches nothing and says to come again after the interval. Never throws.
 */
export async function sweepOnce(env: HostEnv, more: SweepOptions = {}): Promise<SweepTurn> {
    let every = SWEEP_EVERY;
    try {
        every = countOf(env?.GUARD_SWEEP_EVERY, SWEEP_EVERY, SWEEP_EVERY_LEAST);
        const set = settingsOf(env);
        if (set === null) return { waiting: false, againSec: every };
        const clock = more.clock ?? CLOCK;
        const state = more.kept ?? TIMED;
        state.sweepAt = null;
        const waiting = await sweep(meansOf(env.DB, set, more, state.nodes), set, clock, state);
        return { waiting, againSec: waiting ? soonOf(set.sweepEvery) : set.sweepEvery };
    } catch {
        return { waiting: false, againSec: every };
    }
}

/**
 * One request to the hosted guard. Never throws, and always answers as the door (`http.ts`) answers.
 */
export async function serve(request: Request, env: HostEnv, ctx: HostContext, more: ServeOptions = {}): Promise<Response> {
    const set = settingsOf(env);
    if (set === null) return handle(request, OFF);
    const clock = more.clock ?? CLOCK;
    const state = more.kept ?? KEPT;
    // Only a request that passed every check of the door is given a guard, and only such a request may start the
    // sweep: whatever else arrives touches no database.
    let means: Means | null = null;
    const response = await handle(request, {
        mode: set.mode,
        hosts: set.hosts,
        pages: set.pages,
        addressOf,
        // Read without a guard: it is counted nowhere, and a request that asked only this starts no sweep.
        version: () => versionOf(env.DB, set),
        guard: () => {
            means = meansOf(env.DB, set, more, state.nodes);
            return guardOver(means, set, clock, more.unpaidNew === true, set.proof === 'try' ? laterOf(ctx) : undefined, more.checker);
        },
    });
    const asked = means as Means | null;
    if (asked !== null && more.timed !== true) {
        try {
            // A sweep that left links waiting is followed by one from the first request after its shorter time.
            const waited = state.sweepAt !== null && clock.now() >= state.sweepAt;
            if (waited) state.sweepAt = null;
            if (waited || (more.sweeps ?? byChance)()) ctx.waitUntil(sweep(asked, set, clock, state).then(() => undefined));
        } catch {
            /* The answer is made already and goes out as it is. */
        }
    }
    return response;
}
