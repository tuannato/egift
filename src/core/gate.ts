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
 * of the page (`ui/guardGiver.ts`) is never fetched. On since the guard runs where the page is served.
 */

/** True: the create step offers a guarded link. False: it does not, and nothing of the giver's guarded code loads. */
export const GUARDED_LINKS = true;

let guardOn: boolean = GUARDED_LINKS;

/** Whether this page offers guarded links. */
export function guardedLinks(): boolean {
    return guardOn;
}

/** For tests: switch guarded links on or off; `null` puts the shipped value back. */
export function setGuardedLinksForTests(value: boolean | null): void {
    guardOn = value ?? GUARDED_LINKS;
}

/*
 * The switch for guarded links of more than 100 gifts (`BIG_GIFTS_MAX` at most), beside the one above. Off, a guarded
 * link holds at most 100 gifts, as before there were big links: the create step offers no more, and the giver's page
 * sends none larger. Read only by the giver's own piece of the page (`ui/bigGiver.ts`, `ui/guardGiver.ts`). On, the
 * server still decides how many big links it keeps; when it keeps no more, the giver is told so before paying.
 */

/** True: a guarded link may hold up to `BIG_GIFTS_MAX` gifts. False: up to 100, as every other link. */
export const BIG_GUARDED = true;

let bigOn: boolean = BIG_GUARDED;

/** Whether this page makes guarded links of more than 100 gifts. */
export function bigGuarded(): boolean {
    return bigOn;
}

/** For tests: switch big guarded links on or off; `null` puts the shipped value back. */
export function setBigGuardedForTests(value: boolean | null): void {
    bigOn = value ?? BIG_GUARDED;
}

/*
 * The switch for two choices of a guarded link's create step: "no limit per browser" (the rule's `seat`), and "stop"
 * after the rounds (`after` 'stop'). Every page reads and shows both already, whatever the switch: the receiver's
 * screens, the rule in words, "Gifts sent", and the guard itself. Off, the create step does not offer them, so no
 * page writes them yet. On once a deploy with the readers has been live for a day, so that a tab opened before it
 * (which would not read such a rule, and would drop it from its kept records) is unlikely to still be open.
 */

/** True: the create step offers "no limit per browser" and "stop" after the rounds. False: only the older choices. */
export const SEAT_STOP_CHOICES = false;

let seatStopOn: boolean = SEAT_STOP_CHOICES;

/** Whether the create step offers "no limit per browser" and "stop" after the rounds. */
export function seatStopChoices(): boolean {
    return seatStopOn;
}

/** For tests: switch the two choices on or off; `null` puts the shipped value back. */
export function setSeatStopChoicesForTests(value: boolean | null): void {
    seatStopOn = value ?? SEAT_STOP_CHOICES;
}
