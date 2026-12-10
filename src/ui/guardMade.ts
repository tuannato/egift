/*
 * The bodies of `new` the giver's page wrote, one for each press of Create, kept only when the page runs under its
 * tests: the guard is told a body only after the gifts are paid, and the tests of the create step read what the
 * page would send. In the page that is shipped this keeps nothing (the check is a constant of the build).
 */
const made: string[] = [];

/** Note a body just written. Nothing is kept outside the tests. */
export function noteMade(body: string): void {
    if (import.meta.env.MODE === 'test') made.push(body);
}

/** The bodies written so far, oldest first (tests only); `clear` empties the list. */
export function madeBodies(clear = false): readonly string[] {
    const out = [...made];
    if (clear) made.length = 0;
    return out;
}
