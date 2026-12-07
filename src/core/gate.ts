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

/*
 * The switch for guarded links (`core/guard`), beside the one above and made the same way. Off, the create step does
 * not offer the third answer ("one guarded link"), its read-back does not offer the way to it, and the giver's piece
 * of the page (`ui/guardGiver.ts`) is never fetched. Off until the guard runs where the page is served.
 */

/** True: the create step offers a guarded link. False: it does not, and nothing of the giver's guarded code loads. */
export const GUARDED_LINKS = false;

let guardOn: boolean = GUARDED_LINKS;

/** Whether this page offers guarded links. */
export function guardedLinks(): boolean {
    return guardOn;
}

/** For tests: switch guarded links on or off; `null` puts the shipped value back. */
export function setGuardedLinksForTests(value: boolean | null): void {
    guardOn = value ?? GUARDED_LINKS;
}
