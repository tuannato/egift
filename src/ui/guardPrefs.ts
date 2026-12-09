/*
 * The giver's choices for a guarded link, kept so that the next one starts the same way: when the gifts go out, the
 * draw, the most per network, how long a handed gift is kept, a round's size and gap, whether a password is wanted, and
 * what receivers may see of the gifts. One key, a small JSON object of numbers, one of three words, a yes or no, and one
 * of two words. Never the password itself, never a time (a time kept would soon be past), never anything about a gift.
 *
 * Read field by field: a field that is missing, unknown or out of the rule's own bounds is left out, and the panel
 * keeps its default for it. A field added later (and read by a later page) does not stop an older one reading the
 * rest. Only the giver's piece of the page uses this file, and only while guarded links are offered.
 */
import { DRIP_EVERY_MAX_SEC, DRIP_EVERY_MIN_SEC, DRIP_K_MAX as GUARD_K_MAX, PER_NET_MAX as GUARD_PER_NET_MAX, WINDOW_MAX_SEC, WINDOW_MIN_SEC, isHoldStep, type HoldStep } from '../core/guard/rule';
import { GIFTS_MAX } from '../core/limits';

/** What is kept for the panel: no more than it offers (`guardPanel.ts`). */
const DRIP_K_MAX = Math.min(GUARD_K_MAX, GIFTS_MAX);
const PER_NET_MAX = Math.min(GUARD_PER_NET_MAX, GIFTS_MAX);

const GUARD_KEY = 'gift.guard';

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
    /** What anyone with the posted link may see, past the counts; missing: the counts only. */
    readonly board?: 'given' | 'all';
    /** Seconds a handed gift is kept for its receiver; missing: the usual length. */
    readonly hold?: HoldStep;
}

const within = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;

/** Only the fields that are exactly what they should be. */
function cleanPrefs(x: unknown): GuardPrefs {
    if (x === null || typeof x !== 'object' || Array.isArray(x)) return {};
    const r = x as Record<string, unknown>;
    return {
        ...(r.when === 'now' || r.when === 'at' || r.when === 'drip' ? { when: r.when } : {}),
        ...(r.window === 0 || within(r.window, WINDOW_MIN_SEC, WINDOW_MAX_SEC) ? { window: r.window } : {}),
        ...(within(r.perNet, 1, PER_NET_MAX) ? { perNet: r.perNet } : {}),
        ...(within(r.k, 1, DRIP_K_MAX) ? { k: r.k } : {}),
        ...(within(r.every, DRIP_EVERY_MIN_SEC / 60, DRIP_EVERY_MAX_SEC / 60) ? { every: r.every } : {}),
        ...(typeof r.pwOn === 'boolean' ? { pwOn: r.pwOn } : {}),
        ...(r.board === 'given' || r.board === 'all' ? { board: r.board } : {}),
        ...(isHoldStep(r.hold) ? { hold: r.hold } : {}),
    };
}

/** The choices last kept; nothing (every default) when none were, or the browser keeps nothing. */
export function loadGuardPrefs(): GuardPrefs {
    try {
        const raw = localStorage.getItem(GUARD_KEY);
        return raw === null ? {} : cleanPrefs(JSON.parse(raw));
    } catch {
        return {};
    }
}

/** Keep the choices: what passes the same reading only, written as that reading made it. */
export function saveGuardPrefs(p: GuardPrefs): void {
    try {
        localStorage.setItem(GUARD_KEY, JSON.stringify(cleanPrefs(p)));
    } catch {
        /* nothing to store it in: the choices last as long as the page */
    }
}
