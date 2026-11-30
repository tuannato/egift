/*
 * The switch for timed gifts, in one place.
 *
 * The core can make, find and take a timed gift, and the screens that explain one are built (when it opens, that
 * nobody can take it back before then, what the receiver sees while waiting). The switch stays, so that the page
 * can be shipped without them again by changing one word: off, no timed link is funded or opened, and the create
 * step does not offer the option.
 *
 * This file imports nothing, so the shop can read the switch without fetching the signing library.
 */

/** True: the page makes and opens timed gifts. False: a timed link is refused like a link that cannot be read, and none can be made. */
export const TIMED_GIFTS = true;

let on: boolean = TIMED_GIFTS;

/** Whether this page handles timed gifts. */
export function timedGifts(): boolean {
    return on;
}

/** For tests: switch timed gifts on or off; `null` puts the shipped value back. */
export function setTimedGiftsForTests(value: boolean | null): void {
    on = value ?? TIMED_GIFTS;
}
