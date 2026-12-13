import { BIG_GIFTS_MAX, GIFTS_MAX, isLockTime } from '../limits';

/*
 * The rule of a guarded link: how the giver chose the gifts to be handed out. It is kept at the guard and never in
 * the link, so that more kinds can come later without a new link grammar. The giver's page and the guard read it
 * with this one file, and it has one spelling as JSON (`ruleJson`): the same rule is the same string, so a "try
 * again" sends the same body, and the guard can tell a second, different rule for a link it already holds.
 *
 * WHEN the gifts go out:
 * - `now`: from the moment they are funded, first come.
 * - `at`: nothing before the time `t`, then first come. (Nothing on the chain holds the gifts: the giver can still
 *   take them back. It is the guard that waits.)
 * - `drip`: from `t`, `k` gifts every `everySec` seconds, so that those who come late still find one.
 * `windowSec`: at each release (the set time, each round of a drip) everyone who asks within the first `windowSec`
 * seconds is put in an order made by chance, instead of the fastest finger winning. The giver picks the length; 0 is
 * no window. A window needs a moment everybody knows beforehand, so it goes only with `at` or `drip`. With a drip
 * it must be over before the next round begins.
 * WHO: `perNet` is the most gifts one network may be handed, a number the giver sets. `password`: the guard also
 * asks for the password (`seal.ts`).
 * WHAT ANYONE WITH THE POSTED LINK MAY SEE (`board`): left out, only how many gifts there are and how many are left;
 * `given`, also the places of the gifts that were handed to somebody; `all`, the places of every gift. A place is the
 * hash of a gift's public key: with it a page reads the amount, and who took the gift, from the chain itself. The
 * field is left out, never written as "none": a rule made before there was a board is spelled as it always was.
 * HOW LONG A GIFT IS KEPT (`holdSec`): a gift handed to somebody is kept for that one alone for this long, and a
 * draw's winner has as long to come for the gift it won. The giver picks one of a few lengths (`HOLD_STEPS`); the
 * usual one (`HOLD_SEC`) is no field at all, and is refused when written out, so that a rule has one spelling and a
 * rule made before there was a choice is spelled as it always was.
 * WITH ROUNDS ONLY (`drip`), two choices more, each left out for what a link did before there was one:
 * - `each`, 'round': one gift for a browser and `perNet` for a network in EACH round, counted anew when the next one
 *   begins (the last round goes on being the last). Left out: one and `perNet` for the whole link.
 * - `after`, 'free': from one gap after the last round began (`freeFrom`), whoever took a gift home may be handed
 *   another that nobody had, one at a time, and `perNet` is not asked. 'stop': from that same moment nobody new is
 *   handed a gift, and what is left stays with the giver. Left out: the limits stay.
 * WITH ANY `when` (`seat`, 'any'): a browser is not held to one gift. It may be handed another once the last one it
 * was handed is read as gone, one at a time, and only the number per network (over the whole link, or each round with
 * `each`) limits it. Left out: one gift for a browser (in each round with `each`). Written only with a `perNet` of 2 or
 * more: with 1 it would say nothing more, and a rule keeps one spelling.
 *
 * The cap per network is what shares the gifts out among those who come: it is a number for each network, the
 * giver's own choice.
 */

/**
 * How long a gift handed out is held for the one it was handed to, before the guard may offer it to another, when
 * the giver chose no other length. A draw's winner has the same time to come for the gift.
 */
export const HOLD_SEC = 900;
/** The other lengths a giver may choose, in seconds. Never the usual one: that is said by leaving the field out. */
export const HOLD_STEPS = [60, 180, 1800] as const;
export type HoldStep = (typeof HOLD_STEPS)[number];
/** How long a window lasts when the giver did not say: what the create screen starts from. */
export const WINDOW_DEFAULT_SEC = 30;
/** The shortest and the longest window a giver may set. */
export const WINDOW_MIN_SEC = 10;
export const WINDOW_MAX_SEC = 600;
/** A guarded link is a link shared by several: at least two gifts. */
export const GUARD_GIFTS_MIN = 2;
/**
 * And at most this many, a number of its own: a guarded link may hold more gifts than any other package
 * (`GIFTS_MAX`). One of more than `GIFTS_MAX` is a big link, and its rule has neither a board nor a window
 * (`fitsCount`).
 */
export const GUARD_GIFTS_MAX = BIG_GIFTS_MAX;

/** Is a guarded link of this many gifts a big one? */
export const isBig = (count: number): boolean => count > GIFTS_MAX;

/**
 * Every link is forgotten by the guard this long after it was made; what is left then opens with the giver's rescue
 * line only. Here, not with the guard's own figures, because the giver's page says the day to the giver.
 */
export const KEEP_SEC = 400 * 86400;
/**
 * How far ahead a guarded link may start, in days and seconds: its set time (the first round, with rounds) at most this
 * long after it is made. A plain timed link has no such limit. The guard allows a day more, for a clock that is off.
 */
export const START_AHEAD_DAYS = 60;
export const START_AHEAD_SEC = START_AHEAD_DAYS * 86400;

/** The most transactions a giver names as the ones that paid for the gifts: the page sends no more, the guard reads no more. */
export const TXIDS_MAX = 12;

/** The limits of a drip. A round may hand out every gift of the largest link: it is the giver's own number that says how many. */
export const DRIP_K_MAX = GUARD_GIFTS_MAX;
export const DRIP_EVERY_MIN_SEC = 60;
export const DRIP_EVERY_MAX_SEC = 86400;
/** The most one network may be set to be handed: every gift of the largest link. */
export const PER_NET_MAX = GUARD_GIFTS_MAX;

export type RuleWhen =
    | { readonly kind: 'now' }
    | { readonly kind: 'at'; readonly t: number }
    | { readonly kind: 'drip'; readonly t: number; readonly k: number; readonly everySec: number };

export interface Rule {
    readonly v: 1;
    readonly when: RuleWhen;
    /** 0: no window. */
    readonly windowSec: number;
    readonly perNet: number;
    readonly password: boolean;
    /** Which gifts' places the guard shows to whoever looks; left out: none, only the counts. */
    readonly board?: Board;
    /** How long a handed gift is kept for its receiver, and a draw's winner has to come; left out: HOLD_SEC. */
    readonly holdSec?: HoldStep;
    /** With rounds: `perNet`, and one gift for a browser, are for each round; left out: for the whole link. */
    readonly each?: 'round';
    /**
     * With rounds: what is left once they are over is free for all, one at a time ('free'), or is handed to nobody new
     * ('stop'); left out: the limits stay.
     */
    readonly after?: 'free' | 'stop';
    /** A browser may have one gift after another, within the number per network; left out: one gift for a browser. */
    readonly seat?: 'any';
}

/** With rounds: how many there are, and when one gap after the last one began is. */
export const roundsOf = (w: { readonly k: number }, count: number): number => Math.ceil(count / w.k);
export const freeFrom = (w: { readonly t: number; readonly k: number; readonly everySec: number }, count: number): number => w.t + roundsOf(w, count) * w.everySec;

export type Board = 'given' | 'all';

/** One of the lengths a giver may choose beside the usual one. */
export const isHoldStep = (x: unknown): x is HoldStep => (HOLD_STEPS as readonly unknown[]).includes(x);

/**
 * How long a link keeps a handed gift for its receiver, in seconds: the rule's own length when it is one of the
 * listed ones, and the usual one for everything else. A rule that was stored is read as it was written and not
 * judged again, so whatever stands in the field, the answer is always a length a giver could have chosen.
 */
export function holdOf(rule: { readonly holdSec?: unknown } | null | undefined): number {
    const x = rule !== null && typeof rule === 'object' && Object.prototype.hasOwnProperty.call(rule, 'holdSec') ? rule.holdSec : undefined;
    return isHoldStep(x) ? x : HOLD_SEC;
}

/**
 * A plain object with exactly these own fields, and at most the ones of `optional` besides: one more, one fewer or
 * one from a prototype is not the rule.
 */
function hasExactly(o: unknown, fields: readonly string[], optional: readonly string[] = []): o is Record<string, unknown> {
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return false;
    // Every field it has, seen or not, is one of those named: counting them would let a hidden optional field make
    // room for an unknown one. Then every field it must have is its own.
    const own = Reflect.ownKeys(o);
    return own.every(k => typeof k === 'string' && (fields.includes(k) || optional.includes(k))) && fields.every(f => Object.prototype.hasOwnProperty.call(o, f));
}

const wholeWithin = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;

function readWhen(w: unknown): RuleWhen | null {
    if (w === null || typeof w !== 'object') return null;
    const kind = (w as { kind?: unknown }).kind;
    if (kind === 'now') return hasExactly(w, ['kind']) ? { kind } : null;
    // The time is held to the limits a lock time has (a whole minute, within the years this page works with), and,
    // like a lock time in a link, never against the present: the guard decides what a time already past means.
    if (kind === 'at') return hasExactly(w, ['kind', 't']) && isLockTime(w.t) ? { kind, t: w.t } : null;
    if (kind === 'drip') {
        if (!hasExactly(w, ['kind', 't', 'k', 'everySec']) || !isLockTime(w.t)) return null;
        if (!wholeWithin(w.k, 1, DRIP_K_MAX) || !wholeWithin(w.everySec, DRIP_EVERY_MIN_SEC, DRIP_EVERY_MAX_SEC)) return null;
        return { kind, t: w.t, k: w.k, everySec: w.everySec };
    }
    return null;
}

/**
 * The rule in a value that came from outside (a JSON body, a screen's state): a fresh object with its fields in the
 * one order, or null for anything that is not exactly a rule: an unknown field, another `v`, a value out of its
 * limits, a window without a set time or as long as a drip's round, a board of a kind this file does not know, a
 * hold that is not one of the listed lengths (the usual one written out is not: it is said by no field), a choice
 * about rounds without rounds or of a kind this file does not know.
 * Never throws.
 */
export function readRule(x: unknown): Rule | null {
    try {
        if (!hasExactly(x, ['v', 'when', 'windowSec', 'perNet', 'password'], ['board', 'holdSec', 'each', 'after', 'seat'])) return null;
        if (x.v !== 1 || typeof x.password !== 'boolean') return null;
        const when = readWhen(x.when);
        if (when === null) return null;
        const windowSec = x.windowSec;
        if (windowSec !== 0) {
            if (!wholeWithin(windowSec, WINDOW_MIN_SEC, WINDOW_MAX_SEC) || when.kind === 'now') return null;
            if (when.kind === 'drip' && windowSec >= when.everySec) return null;
        }
        const perNet = x.perNet;
        if (!wholeWithin(perNet, 1, PER_NET_MAX)) return null;
        const base: Rule = { v: 1, when, windowSec, perNet, password: x.password };
        // No board is no field at all, so that such a rule is the same text, byte for byte, as before boards were. A
        // screen's state may hold the field with no value for "not chosen" (JSON cannot): that is no board too.
        // Its own field only, like every other: one from a prototype is not the rule's.
        const board = Object.prototype.hasOwnProperty.call(x, 'board') ? x.board : undefined;
        // A kind from a newer page is refused, never read as "none": the giver would believe it shown and it is not.
        if (board !== undefined && board !== 'given' && board !== 'all') return null;
        const boarded: Rule = board === undefined ? base : { ...base, board };
        // The same for the hold: the usual length is no field (a screen's state may hold it with no value), and it
        // comes after the board, so that every rule written before there was a choice keeps its text. A length that
        // is not listed is refused, the usual one written out too: one rule would otherwise have two spellings.
        const holdSec = Object.prototype.hasOwnProperty.call(x, 'holdSec') ? x.holdSec : undefined;
        if (holdSec !== undefined && !isHoldStep(holdSec)) return null;
        const rule: Rule = holdSec === undefined ? boarded : { ...boarded, holdSec };
        // And the same for the two choices about rounds, which come after it.
        const each = Object.prototype.hasOwnProperty.call(x, 'each') ? x.each : undefined;
        const after = Object.prototype.hasOwnProperty.call(x, 'after') ? x.after : undefined;
        if ((each !== undefined || after !== undefined) && (when.kind !== 'drip' || (each !== undefined && each !== 'round') || (after !== undefined && after !== 'free' && after !== 'stop'))) return null;
        const rounds: Rule = { ...rule, ...(each !== undefined ? { each } : {}), ...(after !== undefined ? { after } : {}) };
        // Last of all, the choice for a browser: with any `when`, and only where a network may have more than one.
        const seat = Object.prototype.hasOwnProperty.call(x, 'seat') ? x.seat : undefined;
        if (seat === undefined) return rounds;
        if (seat !== 'any' || perNet < 2) return null;
        return { ...rounds, seat };
    } catch {
        return null;
    }
}

/**
 * Does a rule go with a link of this many gifts? A big link (`isBig`) shows no board and opens no window: both would
 * be a list or a draw over every gift, which a link of that size does not carry. Every rule goes with a link of
 * `GIFTS_MAX` gifts or fewer.
 */
export function fitsCount(rule: Rule, count: number): boolean {
    return !isBig(count) || (rule.board === undefined && rule.windowSec === 0);
}

/** Is this value exactly a rule? */
export function isRule(x: unknown): x is Rule {
    return readRule(x) !== null;
}

/**
 * The one spelling of a rule: its JSON with the fields in the order of the type and no blanks. Throws on what is not
 * a rule, so that nothing invalid is ever written.
 */
export function ruleJson(rule: Rule): string {
    const r = readRule(rule);
    if (r === null) throw new Error('Invalid rule');
    // `readRule` built the object field by field in the one order, and JSON.stringify keeps that order.
    return JSON.stringify(r);
}

/** The longest spelling of a rule that is read: the longest a rule can be today is well under it. */
export const RULE_TEXT_MAX = 300;

/**
 * Does a rule use a choice that a server from before it would not know (`seat`, or `after` 'stop')? A page then
 * shows the rule to the server before anything is paid (`quote`), so that an older server says no while nothing is
 * lost.
 */
export const newerRule = (rule: Rule): boolean => rule.seat !== undefined || rule.after === 'stop';

/** A rule from its one spelling: null for a string that is not a rule, or is one spelled another way. Never throws. */
export function parseRule(text: string): Rule | null {
    try {
        if (typeof text !== 'string' || text.length > RULE_TEXT_MAX) return null;
        const r = readRule(JSON.parse(text));
        return r !== null && ruleJson(r) === text ? r : null;
    } catch {
        return null;
    }
}
