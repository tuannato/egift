/*
 * The page's way to the guard of a guarded link: a small server on the page's own domain that keeps the sealed keys
 * of a link's gifts and hands them out one at a time (`core/guard/seal.ts`). This file is only the asking: one
 * request, one answer, and every way it can fail folded into a few that a screen can put into words. A receiver's
 * page loads it too, so nothing a giver alone needs is here.
 *
 * A request is a POST of JSON to `/api/guard/<operation>`, with no cookie and no referrer (the address of a gift
 * page carries its secret after `#`, which a browser never sends, and nothing else of the address is the guard's
 * business). It goes to this same origin, or to the guard's own host when the build names one (`guardBaseOf`).
 * Nothing is ever stored, and nothing is ever logged.
 */

/** `quote?own=1`: a quote from a page that can have a new link's first gift sign for it, said in the address only. */
export type GuardOp = 'quote' | 'quote?own=1' | 'new' | 'look' | 'ask' | 'funded' | 'drop';

/**
 * How a request travels: the operation and its body as text, to the guard's answer as it was parsed from JSON.
 * It rejects when the guard could not be reached. `waitMs`: how long to wait for the answer, when not `GUARD_WAIT_MS`.
 * The page's own is `fetchSend`; a test gives one that runs the guard's rules in memory.
 */
export type GuardSend = (op: GuardOp, body: string, waitMs?: number) => Promise<unknown>;

/** Why the guard refused, in its own words (`server/guard/guard.ts`). */
export type GuardRefusal = 'bad' | 'unknown' | 'exists' | 'password' | 'network' | 'unfunded' | 'full' | 'fee' | 'far';

/**
 * What did not work. `unreachable`: no answer at all. `strange`: something answered, and not in words this page
 * knows (a newer guard, or something that is not the guard): said apart, because trying again will not help.
 * `busy`: the guard asks to be tried again in a moment. `refused`: it answered no, with its reason, and `until`
 * (unix seconds) when it says how long, and `fee` (sats) when the reason is a fee that was not paid.
 */
export type GuardFail =
    | { readonly ok: false; readonly why: 'unreachable' | 'busy' | 'strange' }
    | { readonly ok: false; readonly why: 'refused'; readonly reason: GuardRefusal; readonly until?: number; readonly fee?: number };
export type GuardResult<T> = { readonly ok: true; readonly value: T } | GuardFail;

/** How long an answer is waited for. */
export const GUARD_WAIT_MS = 15_000;

const REFUSALS: readonly string[] = ['bad', 'unknown', 'exists', 'password', 'network', 'unfunded', 'full', 'fee', 'far'];

/**
 * Where the guard is, from the build's setting (`VITE_GUARD_BASE`): the origin of a host of its own, written as
 * `https://` and a host, with nothing after it but a slash; or '' for this same origin, which is also what anything
 * else gives. It is the build's alone: nothing the page is shown or opened with chooses it.
 */
export function guardBaseOf(text: unknown): string {
    if (typeof text !== 'string' || text.trim() === '') return '';
    try {
        const url = new URL(text.trim());
        const bare = url.protocol === 'https:' && url.username === '' && url.password === '' && url.pathname === '/' && url.search === '' && url.hash === '';
        return bare ? url.origin : '';
    } catch {
        return '';
    }
}

/** The page's own road to the guard. */
export const fetchSend: GuardSend = async (op, body, waitMs = GUARD_WAIT_MS) => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), waitMs);
    const base = guardBaseOf(import.meta.env.VITE_GUARD_BASE);
    try {
        // The one place the guard's address is written.
        const res = await fetch(`${base}/api/guard/${op}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
            ...(base === '' ? {} : { mode: 'cors' as const }),
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            cache: 'no-store',
            redirect: 'error',
            signal: stop.signal,
        });
        // The host in front of the guard turns a crowd away with these, and with no JSON.
        if (res.status === 429 || res.status === 503) return { refused: 'busy' };
        return (await res.json()) as unknown;
    } finally {
        clearTimeout(timer);
    }
};

/**
 * One question to the guard. `read` takes what this operation is answered with out of the answer, or gives
 * undefined for an answer that is not one of its own: that, like a refusal in a word this page does not know, is
 * told as "strange". Never throws.
 */
export async function guardCall<T>(send: GuardSend, op: GuardOp, body: string, read: (answer: Record<string, unknown>) => T | undefined, waitMs?: number): Promise<GuardResult<T>> {
    try {
        const a = await (waitMs === undefined ? send(op, body) : send(op, body, waitMs));
        if (a === null || typeof a !== 'object' || Array.isArray(a)) return { ok: false, why: 'strange' };
        const answer = a as Record<string, unknown>;
        const refused = answer.refused;
        if (refused === 'busy') return { ok: false, why: 'busy' };
        if (typeof refused === 'string') {
            if (!REFUSALS.includes(refused)) return { ok: false, why: 'strange' };
            const until = answer.until;
            const fee = answer.fee;
            // A fee refusal names its amount, a whole number of sats; one that names none is not one this page reads.
            if (refused === 'fee' && !(typeof fee === 'number' && Number.isSafeInteger(fee) && fee > 0)) return { ok: false, why: 'strange' };
            return {
                ok: false,
                why: 'refused',
                reason: refused as GuardRefusal,
                ...(typeof until === 'number' && Number.isFinite(until) ? { until } : {}),
                ...(refused === 'fee' ? { fee: fee as number } : {}),
            };
        }
        const value = read(answer);
        return value === undefined ? { ok: false, why: 'strange' } : { ok: true, value };
    } catch {
        return { ok: false, why: 'unreachable' };
    }
}
