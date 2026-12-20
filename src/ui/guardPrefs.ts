/*
 * The giver's choices for a guarded link, kept so that the next one starts the same way: when the gifts go out, the
 * draw, the most per network, how long a handed gift is kept, how long ahead names are taken, a round's size and gap,
 * whether a password is wanted, and what receivers may see of the gifts. One key, a small JSON object of numbers, two words of three each, and a yes or
 * no. Never the password itself, never a time (a time kept would soon be past), never anything about a gift.
 *
 * Read field by field: a field that is missing, unknown or out of the rule's own bounds is left out, and the panel
 * keeps its default for it. A field added later (and read by a later page) does not stop an older one reading the
 * rest. Only the giver's piece of the page uses this file, and only while guarded links are offered.
 *
 * `v`, written with every save: the way the choices are kept. Choices kept without it come from a page whose new
 * links showed receivers only the counts, and which kept that as no `board` at all: it cannot be told from a giver who
 * never chose. Such a missing `board` is read as nothing kept, so the giver starts at today's default (every gift);
 * "the gifts handed out" and "every gift" kept then stand. With `v`, every value stands, the counts only included.
 */
import { DRIP_EVERY_MAX_SEC, DRIP_EVERY_MIN_SEC, DRIP_K_MAX as GUARD_K_MAX, PER_NET_MAX as GUARD_PER_NET_MAX, WINDOW_MAX_SEC, WINDOW_MIN_SEC, isEarlyStep, isHoldStep, type EarlyStep, type HoldStep } from '../core/guard/rule';
import { GIFTS_MAX } from '../core/limits';

/** What is kept for the panel: no more than it offers (`guardPanel.ts`). */
const DRIP_K_MAX = Math.min(GUARD_K_MAX, GIFTS_MAX);
const PER_NET_MAX = Math.min(GUARD_PER_NET_MAX, GIFTS_MAX);

const GUARD_KEY = 'gift.guard';
/** The way the choices are kept now (see above). A whole number from 2 on counts; anything else is no version. */
const PREFS_V = 2;

/** What is kept. Every field may be missing: then the panel's default stands. */
export interface GuardPrefs {
    readonly when?: 'now' | 'at' | 'drip';
    /** Seconds of the draw; 0 for none. */
    readonly window?: number;
    readonly perNet?: number;
    readonly k?: number;
    /** Minutes between rounds. */
    readonly every?: number;
    readonly pwOn?: boolean;
    /** What anyone with the posted link may see; missing: the panel's default, every gift. */
    readonly board?: 'count' | 'given' | 'all';
    /** Seconds a handed gift is kept for its receiver; missing: the usual length. */
    readonly hold?: HoldStep;
    /** Seconds ahead of a set time with a draw that names are taken; missing: none. */
    readonly early?: EarlyStep;
}

const within = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;

/**
 * Only the fields that are exactly what they should be. `versioned`: kept the way they are kept now; without it, "the
 * counts only" is no choice anybody can be known to have made, and is left out.
 */
function cleanPrefs(x: unknown, versioned: boolean): GuardPrefs {
    if (x === null || typeof x !== 'object' || Array.isArray(x)) return {};
    const r = x as Record<string, unknown>;
    return {
        ...(r.when === 'now' || r.when === 'at' || r.when === 'drip' ? { when: r.when } : {}),
        ...(r.window === 0 || within(r.window, WINDOW_MIN_SEC, WINDOW_MAX_SEC) ? { window: r.window } : {}),
        ...(within(r.perNet, 1, PER_NET_MAX) ? { perNet: r.perNet } : {}),
        ...(within(r.k, 1, DRIP_K_MAX) ? { k: r.k } : {}),
        ...(within(r.every, DRIP_EVERY_MIN_SEC / 60, DRIP_EVERY_MAX_SEC / 60) ? { every: r.every } : {}),
        ...(typeof r.pwOn === 'boolean' ? { pwOn: r.pwOn } : {}),
        ...(r.board === 'given' || r.board === 'all' || (versioned && r.board === 'count') ? { board: r.board } : {}),
        ...(isHoldStep(r.hold) ? { hold: r.hold } : {}),
        ...(isEarlyStep(r.early) ? { early: r.early } : {}),
    };
}

/** The choices last kept; nothing (every default) when none were, or the browser keeps nothing. */
export function loadGuardPrefs(): GuardPrefs {
    try {
        const raw = localStorage.getItem(GUARD_KEY);
        if (raw === null) return {};
        const x: unknown = JSON.parse(raw);
        const v = x !== null && typeof x === 'object' ? (x as { v?: unknown }).v : undefined;
        return cleanPrefs(x, Number.isSafeInteger(v) && (v as number) >= PREFS_V);
    } catch {
        return {};
    }
}

/** Keep the choices: what passes the same reading only, written as that reading made it, with the way they are kept. */
export function saveGuardPrefs(p: GuardPrefs): void {
    try {
        localStorage.setItem(GUARD_KEY, JSON.stringify({ v: PREFS_V, ...cleanPrefs(p, true) }));
    } catch {
        /* nothing to store it in: the choices last as long as the page */
    }
}
