/*
 * The prices of the paid wrappers, and the prices they had before. In a file of their own that imports nothing, so
 * that the page (`meta.ts`) and the guard (`server/guard/stamp.ts`) read the one table, and the guard carries no
 * library with it. A test holds that this file imports nothing.
 */

/** A price that is no longer asked: what was paid, to whom, and the last block height at which paying it counted. */
export interface PastTerms {
    readonly sats: bigint;
    readonly payTo: string;
    readonly until: number;
}

/**
 * The price table: what it costs to send a gift in a wrapper, and who is
 * paid. It ships with the page and nothing else is ever consulted — not the
 * link, not the chain. A wrapper that is not named here is free. How a price
 * is paid and checked: `src/core/stamp.ts`.
 *
 * Set on 14 November 2026:
 * four wrappers at 10,000 XEC, five at 5,000 XEC, paid to the project's own
 * address. 1 XEC is 100 sats. On 16 November 2026 a fifth at 10,000 XEC (orbit).
 * On 17 November 2026 a sixth at 5,000 XEC (cylinder), then
 * one more at 10,000 XEC (beacon) and two more at 5,000 XEC (airmail, keys).
 * On 22 November 2026 one more at 10,000 XEC (pop) and one at 5,000 XEC (terminal).
 * On 8 December 2026 one more at 10,000 XEC (plushies).
 * The address is the project's own (`core/project.ts`): `PROJECT_ADDRESS`.
 */
const XEC = 100n;
export const PRICES: Readonly<Record<string, bigint>> = {
    archmoon: 10_000n * XEC,
    rangoli: 10_000n * XEC,
    lace: 10_000n * XEC,
    dopaper: 10_000n * XEC,
    orbit: 10_000n * XEC,
    beacon: 10_000n * XEC,
    pop: 10_000n * XEC,
    plushies: 10_000n * XEC,
    basket: 5_000n * XEC,
    paperbag: 5_000n * XEC,
    diploma: 5_000n * XEC,
    skyline: 5_000n * XEC,
    lantern: 5_000n * XEC,
    cylinder: 5_000n * XEC,
    airmail: 5_000n * XEC,
    keys: 5_000n * XEC,
    terminal: 5_000n * XEC,
};
/**
 * What a wrapper cost before its price (or the address that is paid) changed, so that gifts paid for then keep
 * their wrapper. To change a price: move the old line here with the last block height at which it counts (about a
 * week after the change, so that pages still open in someone's browser sell correctly meanwhile; the height of
 * the change itself when an address is given up because its key may be known to someone else), then set the
 * new price above. A line here is never edited or removed (`prices.test.ts`). A wrapper that went out free stays
 * free: gifts made while it was free carry no payment to look for.
 */
export const EARLIER: Readonly<Record<string, readonly PastTerms[]>> = {};
