/*
 * The switch for timed gifts, in one place.
 *
 * The core can make, find and take a timed gift, but the screens that explain one (when it opens, that nobody can
 * take it back before then, what the receiver sees while waiting) are not built yet. Until they are, the page must
 * not let anybody make or open one: money would sit behind a lock the page has no words for.
 *
 * This file imports nothing, so the shop can read the switch without fetching the signing library.
 */

/** False: no timed link is funded by this page, and a timed link is refused like a link that cannot be read. */
export const TIMED_GIFTS = false;

let on: boolean = TIMED_GIFTS;

/** Whether this page handles timed gifts. */
export function timedGifts(): boolean {
    return on;
}

/** For tests: switch timed gifts on or off; `null` puts the shipped value back. */
export function setTimedGiftsForTests(value: boolean | null): void {
    on = value ?? TIMED_GIFTS;
}
