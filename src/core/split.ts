import { FLOOR_SATS } from './limits';

/**
 * Splitting one total over several gifts. Pure arithmetic in satoshis (`bigint`): what goes in comes out, to the
 * last satoshi. Nothing here makes a key or touches the page.
 */

/** A source of chance: each call gives a whole number from 0 to 2^32 - 1, every one as likely as another. */
export type Random = () => number;

/** One XEC, in satoshis: parts are whole XEC wherever the total allows it. */
const XEC = 100n;

/** The source the page uses: the browser's own cryptographic one. */
export const cryptoRandom: Random = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

const ok = (total: bigint, n: number): boolean => Number.isInteger(n) && n >= 1 && total >= FLOOR_SATS * BigInt(n);

/**
 * Equal parts in whole XEC. What does not divide goes to the first parts one XEC at a time, and the cents of a
 * total that is not a whole number of XEC go to the first part, so the parts sum to the total exactly.
 * Null when the total gives less than the least gift (10 XEC) to each.
 */
export function splitEven(total: bigint, n: number): bigint[] | null {
    if (!ok(total, n)) return null;
    const count = BigInt(n);
    const whole = total / XEC;
    const base = whole / count;
    const extra = Number(whole % count);
    const parts = Array.from({ length: n }, (_, i) => (base + (i < extra ? 1n : 0n)) * XEC);
    parts[0]! += total % XEC;
    return parts;
}

/** A whole number from 0 to `max`, by chance. (Two draws make 64 bits: far more than any amount, so no figure is favoured.) */
function upTo(max: bigint, rand: Random): bigint {
    if (max <= 0n) return 0n;
    const wide = (BigInt(rand() >>> 0) << 32n) | BigInt(rand() >>> 0);
    return wide % (max + 1n);
}

/**
 * Hand `sum` out by chance over `rooms.length` places, none getting more than its room. Every way of cutting the sum
 * is as likely as another (cut points drawn along its length); what a full place cannot take is drawn again over the
 * places that still have room, and the little that is left after a few rounds is laid down in order. Always ends.
 * Returns what could not be placed at all (nothing, unless the rooms together are smaller than the sum).
 */
function scatter(sum: bigint, rooms: bigint[], out: bigint[], rand: Random): bigint {
    let left = sum;
    for (let round = 0; round < rooms.length && left > 0n; round++) {
        const open = rooms.map((_, i) => i).filter(i => out[i]! < rooms[i]!);
        if (open.length === 0) break;
        const cuts = Array.from({ length: open.length - 1 }, () => upTo(left, rand)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        let before = 0n;
        let placed = 0n;
        open.forEach((i, k) => {
            const cut = k < cuts.length ? cuts[k]! : left;
            const share = cut - before;
            before = cut;
            const take = share < rooms[i]! - out[i]! ? share : rooms[i]! - out[i]!;
            out[i]! += take;
            placed += take;
        });
        left -= placed;
    }
    for (let i = 0; i < rooms.length && left > 0n; i++) {
        const take = left < rooms[i]! - out[i]! ? left : rooms[i]! - out[i]!;
        out[i]! += take;
        left -= take;
    }
    return left;
}

/**
 * Unequal parts, by chance, of the same total.
 * - Every part is at least 10 XEC and at least 30% of the average part.
 * - No part is more than 2.5 times the average. Where both cannot hold, the least wins and the most gives way.
 * - The parts are whole XEC when the total is; otherwise exactly one part carries the cents.
 * - The parts sum to the total exactly.
 * Null when the total gives less than the least gift (10 XEC) to each.
 */
export function splitRandom(total: bigint, n: number, rand: Random): bigint[] | null {
    if (!ok(total, n)) return null;
    const count = BigInt(n);
    const whole = total / XEC;
    const cents = total % XEC;
    const up = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;
    // The least and the most, in whole XEC: 30% and 250% of the average, rounded inwards.
    const third = up(up(total * 3n, count * 10n), XEC);
    const least = third > FLOOR_SATS / XEC ? third : FLOOR_SATS / XEC;
    if (least * count > whole) return null;
    const most = (total * 5n) / (count * 2n) / XEC;
    const room = most > least ? most - least : 0n;
    const over = Array.from({ length: n }, () => 0n);
    let left = scatter(whole - least * count, over.map(() => room), over, rand);
    // The most gave way: what no part had room for is shared out in order, one XEC at a time.
    for (let i = 0; left > 0n; i = (i + 1) % n) {
        const take = up(left, BigInt(n - i));
        over[i]! += take;
        left -= take;
    }
    const parts = over.map(x => (least + x) * XEC);
    if (cents > 0n) {
        // The cents ride on a part that is under the most, so they do not push it over: any such part, by chance.
        const under = parts.map((_, i) => i).filter(i => over[i]! < room);
        const pool = under.length > 0 ? under : parts.map((_, i) => i);
        parts[pool[Number(upTo(BigInt(pool.length - 1), rand))]!]! += cents;
    }
    return parts;
}

/** The same things in an order drawn by chance (each order as likely as another). The list handed in is left as it is. */
export function shuffled<T>(items: readonly T[], rand: Random): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Number(upTo(BigInt(i), rand));
        [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
}
