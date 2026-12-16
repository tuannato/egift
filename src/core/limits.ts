/** The numbers the rules rest on. Amounts are satoshis; 1 XEC = 100 sats. */

/** The node's dust limit for a P2PKH output. Less than this never arrives. */
export const DUST_SATS = 546n;

/** Fee rate: 1 sat per byte, what Cashtab and the node's relay policy use. */
export const FEE_PER_KB = 1000n;

/**
 * The least a package may be created with: 10 XEC. Taking it home costs about
 * 2 XEC and at least 5.46 XEC must arrive.
 */
export const FLOOR_SATS = 1000n;

/** A package that holds a token and only the XEC for its fee: its XEC is not the gift. */
export const tokenOnly = (s: { readonly hasToken: boolean; readonly xecSats: bigint }): boolean => s.hasToken && s.xecSats <= FLOOR_SATS;

/**
 * There is no cap on a gift (owner's decision, 2026-11-12). The only bound
 * left is the total XEC supply, which an amount cannot exceed anyway.
 */
export const CAP_SATS = 2_100_000_000_000_000n;

/**
 * From this amount up — 1,000,000 XEC — the page asks the giver to confirm
 * before it creates the gift. Below it, the giver may still switch the same
 * confirmation on for any gift. A gift link is the money: whoever has it can
 * take it, and the page's code touches the key.
 */
export const CONFIRM_SATS = 100_000_000n;

/** The wish, in UTF-8 bytes. 180 bytes is 240 characters of base64url, which keeps the QR scannable. */
export const WISH_MAX_BYTES = 180;

/** The question of a riddle lock, in UTF-8 bytes. */
export const RIDDLE_MAX_BYTES = 120;

/**
 * Rounds of PBKDF2-SHA256 between a riddle's answer and the key: slow enough
 * that opening takes a moment, on purpose.
 */
export const RIDDLE_ROUNDS = 600_000;

/**
 * The wrapper a link falls back to when it names one this build does not have. It also stands in for a paid
 * wrapper until its payment is read, as on a shared link's screen before a gift is chosen. It is always free
 * (`offerOf` in `wrappers/meta.ts`). `signal`, then `bauhaus` from 2026-12-13, then `ecash` from 2026-12-16 (owner).
 */
export const DEFAULT_WRAPPER = 'ecash';

/**
 * The wrapper a new gift starts in, until the giver picks another. Unlike `DEFAULT_WRAPPER` it may change:
 * it touches only gifts not made yet, never a link already sent. Always free (`prices.test.ts`).
 * `wafer`, then `bauhaus`, both from 2026-12-05, then `ecash` from 2026-12-16 (owner).
 */
export const FIRST_WRAPPER = 'ecash';

/**
 * Most inputs one sweep spends. 600 P2PKH inputs is about 85 kB; the node
 * refuses to relay a transaction over 100 kB, so a bigger sweep could never
 * arrive. Coins beyond this wait for another round (`Sweep.leftCoins`).
 */
export const MAX_SWEEP_INPUTS = 600;

/** The most coins of one token that go into one sweep (the largest first). */
export const MAX_TOKEN_INPUTS = 100;

/**
 * The earliest lock time a link may carry (14 Nov 2023, before the first timed gift was ever made): a smaller
 * number is not a time anybody picked, and is far above 500,000,000, under which a lock time means a block height.
 */
export const LOCK_MIN_TIME = 1_700_000_000;

/**
 * The latest (19 Jan 2038, 03:14:07 UTC): up to here the time is four bytes in the script, so every timed gift's
 * script has one length. A later time needs a fifth byte, and will get a link field of its own when it is needed.
 */
export const LOCK_MAX_TIME = 2_147_483_647;

/** A lock time this page works with: a whole number of seconds within the limits, on a whole minute. */
export function isLockTime(t: unknown): t is number {
    return typeof t === 'number' && Number.isInteger(t) && t >= LOCK_MIN_TIME && t <= LOCK_MAX_TIME && t % 60 === 0;
}

/**
 * The most gifts one press makes (one package of several), when the package has no riddle. With a riddle the most is
 * `REQUEST_MAX`: an answer's gifts are found by trying its slots one after another, and a link that names its gifts
 * names at most nine.
 */
export const GIFTS_MAX = 100;

/**
 * The most gifts of a big link: a guarded link of more than `GIFTS_MAX` gifts, funded by one payment and handed out
 * by the guard. Only a guarded link is ever this large; every other package stays within `GIFTS_MAX`.
 */
export const BIG_GIFTS_MAX = 1000;

/** How many transactions of an address's history are read at once (`Chain.past`, one page). A full page may not hold the oldest. */
export const PAST_MAX = 100;

/**
 * A link-format number: the most gifts a link names (`spots`), a riddle looks behind, or a shared link without a count
 * holds. Not a limit on a payment any more (`PAY_MAX`).
 */
export const REQUEST_MAX = 9;

/**
 * The most gifts one payment funds: every gift of a package, in one request (`batchFundLinks`). Paid, that payment is
 * the marker, the gifts, the price and the change: `PAY_MAX + 3` must stay within `STAMP_ALL_MAX_OUTPUTS` (103, fixed
 * forever), or the stamp would be written where no page reads it. At 100 there is no spare output (`pay100.test.ts`).
 */
export const PAY_MAX = GIFTS_MAX;

/**
 * A package the giver splits by hand (a wallet that refused the one long request) is funded in payments of at most
 * this many gifts, each as a package of up to nine was always funded (a paid wrapper: an 0x11 marker and the price).
 */
export const SPLIT_MAX = 9;

/** The most gifts one token request sends to: an SLP send has 19 outputs, one of them the token's change. */
export const TOKEN_REQUEST_MAX = 18;

/**
 * How `n` gifts are shared out over payments of at most `max`: as few payments as it allows, as even as can be, the
 * larger ones first (with 9: 10 is 5 + 5, 19 is 7 + 6 + 6, 45 is five payments of 9). The sizes, in order; they add up to `n`.
 */
export function paymentSizes(n: number, max: number = PAY_MAX): number[] {
    if (!Number.isInteger(n) || n < 1) return [];
    const k = Math.ceil(n / max);
    const base = Math.floor(n / k);
    return Array.from({ length: k }, (_, i) => base + (i < n % k ? 1 : 0));
}

/**
 * The first gift of each payment a package of `n` would be split into (`paymentSizes(n, SPLIT_MAX)`): 0, 9, 18, ...
 * One payment for all pays every one of them (a wallet that leaves out a gift still pays the others); a split one pays
 * one each. So they are what is read while nothing is funded.
 */
export function splitHeads(n: number): number[] {
    let at = 0;
    return paymentSizes(n, SPLIT_MAX).map(s => ((at += s), at - s));
}
