import type { PackageLink } from './types';
import { BIG_GIFTS_MAX, GIFTS_MAX, REQUEST_MAX, RIDDLE_MAX_BYTES, WISH_MAX_BYTES, isLockTime } from './limits';

/*
 * Fragment grammar (everything after `#`):
 *
 *   1.<flags>.<secret>.<wrapper>[.<item>][.<recipe>][.<wish>][.<riddle>][.<spot>][.<more>]
 *
 * flags: a decimal number 0..127 with no leading zero; bit0 item, bit1 recipe,
 * bit2 wish, bit3 riddle, bit4 spot (only together with a riddle), bit5 "shared by several" (no field of its own;
 * with a riddle, the spot field then holds the hashes of all the gifts, two to nine of them, end to end, instead of
 * one; without a riddle there is no spot field, and the gifts are the keys the secret gives at index 0, 1, 2 …,
 * `deriveKey(secret, index)`, two to nine of them, or as many as tag 0x04 says). Optional
 * fields appear in that order, exactly when their bit is set. Every field has one canonical spelling, so a link decodes
 * to one value and back to the same string; anything else decodes to `null`.
 *
 * A riddle link carries the question. The answer is nowhere: the key comes
 * from the secret AND the answer (see `riddle.ts`). Unless its giver chose
 * otherwise it also carries the spot, the public key hash of the gift's
 * address, so that a page can tell whether the gift is still there before it
 * is answered. A link without a riddle never carries one: its secret already
 * names the address.
 *
 * bit6 "more": one more field, always the last: base64url of a list of records, each `tag (1 byte) | length
 * (1 byte) | value`, at least one, tags strictly rising. It is where everything added after the first six bits goes,
 * so that every link written before stays exactly as it was. A page refuses a link with a tag it does not know
 * (`readFragment` says "newer"): it never guesses, and never skips what it cannot read, so the shape of a tag yet to
 * come is not fixed by anything here.
 *
 * Tag 0x01, the lock time of a timed gift (`lock.ts`): exactly four bytes, big-endian unix seconds, from
 * `LOCK_MIN_TIME` to `LOCK_MAX_TIME`, a whole minute. The time is part of the gift's address, so a link with its
 * time changed or cut off names another, empty address. With it the spot field holds script hashes. A decoder never
 * holds the time against the present: a link that opened yesterday must still decode in ten years.
 *
 * Tag 0x02, "the riddle waits for the time": no value (length 0), and only in a link that has both a riddle and a
 * lock time (tag 0x01). The page then shows the question only once the time has come. It changes no key and no
 * address, and it keeps nobody who has the link from trying answers: it is the page's manner, not a lock.
 *
 * Tag 0x03, "show the amount before it is opened": no value (length 0), and only in a link whose gift has something to
 * hold back: a riddle, a lock time, or several gifts on one link. The page then says what the gift holds (the amount, the
 * token's name) on the first screen, before anyone has answered or the time has come. It changes no key and no address;
 * the giver chose to publish the amount to everyone who sees the link. Links written before this tag never carry it.
 *
 * Tag 0x04, "count": exactly one byte, how many gifts a link shared by several holds, from 10 to `GIFTS_MAX`. Only in a
 * link with the "shared by several" bit, no riddle and no spot: its gifts are the secret's keys at index 0 to count - 1.
 * Written only, and always, when there are more than nine: a link without it holds at most nine, as every link did
 * before (its readers derive nine keys), so links of nine or fewer are byte for byte what they were. A page written
 * before this tag says "newer" of every link that has it, rather than read only its first nine gifts. A count above
 * this page's most is "newer" too (a later page may allow more); a count of nine or less is not a link (that is the
 * spelling without the tag); a count beside a riddle is "newer" (a riddle with more than nine gifts is not known here).
 *
 * Tag 0x05, "guarded": exactly one byte; bit0 says a password is asked, every other bit is zero. The link is a posted
 * link: its gifts are handed out one at a time by the guard (`guard/seal.ts`), and its secret is NOT the root of any
 * gift's key: it only opens the sealed keys the guard hands out. So nothing may ever derive a gift's key from it, and
 * the tag stands only where that cannot happen by another road: in a link with the "shared by several" bit, with no
 * riddle, no spot field, and none of the tags 0x01 to 0x04. What it reads as, following tag 0x04:
 * - a value that is not one byte long is not a link (`null`), as a count of another length is;
 * - a value with any other bit set is "newer" (a later page may give the other bits a meaning), as a count above this
 *   page's most is;
 * - beside a riddle it is "newer", as a count there is (and so beside tag 0x02, which only a riddle has);
 * - else, without the "shared by several" bit it is not a link (`null`), as a count there is;
 * - beside a lock time, "show the amount first" or a count it is "newer" too: none is made by this page, each is
 *   something a later page may make (the amount, say, told by the guard), and "newer" is the reading that never
 *   opens anything.
 * A page written before this tag says "newer" of every link that has it, rather than take the posted secret for the
 * gifts' root and look at nine places that never held anything.
 *
 * Tag 0x06, "count of a big link": exactly two bytes, big-endian, how many gifts the root link of a big guarded link
 * holds, from `GIFTS_MAX` + 1 to `BIG_GIFTS_MAX`: its gifts are the secret's keys at index 0 to count - 1. It is read
 * into a field of its own (`rootCount`), never into `count`, and `giftsOf` refuses it: a reader made for links of at
 * most `GIFTS_MAX` gifts stops instead of going through a thousand keys. Only in a link with the "shared by several"
 * bit, with no riddle, no spot field, and none of the tags 0x01 to 0x05. What it reads as:
 * - a value that is not two bytes long is not a link (`null`);
 * - a count of `GIFTS_MAX` or less is not a link (such a link is spelled with tag 0x04, or with no count);
 * - a count above `BIG_GIFTS_MAX` is "newer";
 * - beside a riddle it is "newer", as a count there is;
 * - else, without the "shared by several" bit it is not a link (`null`);
 * - beside tag 0x04 it is not a link (`null`): two counts would be two spellings;
 * - beside a lock time, "show the amount first", the guard mark or a token (the item field) it is "newer": none is
 *   made by this page.
 * A page written before this tag says "newer" of every link that has it.
 */

// The longest link: every field at its limit, and the nine addresses a shared link may name. (A link with a count names
// no address: its longest is about 400 characters.)
const MAX_FRAGMENT_CHARS = 1024;
/** A shared link names at least two gifts and at most this many. */
const MAX_SPOTS = 9;
const SECRET_BYTES = 16;
const MAX_ITEM_SATS = 2_100_000_000_000_000n;

const WRAPPER_RE = /^[a-z0-9-]{1,24}$/;
const RECIPE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN_ID_RE = /^[0-9a-f]{64}$/;
const SATS_RE = /^[1-9][0-9]{0,15}$/;
const FLAGS_RE = /^(?:[0-9]|[1-9][0-9]|1[01][0-9]|12[0-7])$/;
const PKH_BYTES = 20;
const B64URL_RE = /^[A-Za-z0-9_-]*$/;

const FLAG_ITEM = 1;
const FLAG_RECIPE = 2;
const FLAG_WISH = 4;
const FLAG_RIDDLE = 8;
const FLAG_SPOT = 16;
/** No field of its own: the link holds several gifts, opened one at a time (with a riddle: one for each right answer). */
const FLAG_MANY = 32;
/** One more field, the last: tagged records (see the grammar above). */
const FLAG_MORE = 64;
/** The record that holds a timed gift's lock time. */
const TAG_OPENS_AT = 0x01;
/** The record that says a timed gift's riddle is asked only once the time has come. No value. */
const TAG_RIDDLE_WAITS = 0x02;
/**
 * The one rule for "show the amount first", held by the encoder and the decoder alike: the link must have something
 * to hold back (a riddle, a lock time, or several gifts on one link), or the first screen is the open screen anyway.
 */
function showAmountFits(riddle: boolean, timed: boolean, many: boolean): boolean {
    return riddle || timed || many;
}

/** The record that says the first screen shows the amount before the gift is opened. No value. */
const TAG_SHOW_AMOUNT = 0x03;
/** The record that says how many gifts a shared link without a riddle holds, when they are more than nine. One byte. */
const TAG_COUNT = 0x04;
/** The record that says the link is a posted link, whose gifts the guard hands out. One byte of bits. */
const TAG_GUARDED = 0x05;
/** The one bit of that byte this page knows: a password is asked. */
const GUARDED_PASSWORD = 1;
/** The record that says how many gifts the root link of a big guarded link holds. Two bytes, big-endian. */
const TAG_ROOT_COUNT = 0x06;

/**
 * How many gifts a link holds, by its own words: one for a link to one gift; for a link shared by several, its count
 * when it has one, else nine (the most a link without a count may hold: its readers look at nine places).
 */
export function giftsOf(link: Pick<PackageLink, 'many' | 'count' | 'guarded' | 'rootCount'>): number {
    // A posted link does not say how many gifts it has (the guard does), and its secret gives none of their keys.
    // Every caller of this goes on to derive that many keys from the secret: refused here, so that one that forgot
    // to ask what kind of link it has stops, instead of looking at places that never held anything.
    if (link.guarded !== undefined) throw new Error('A guarded link does not hold its gifts');
    // The root of a big link is read by the readers made for it alone (`rootCount`): every caller of this one was
    // made for links of at most `GIFTS_MAX` gifts.
    if (link.rootCount !== undefined) throw new Error('A big link is read by its own reader');
    return link.many !== true ? 1 : (link.count ?? REQUEST_MAX);
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url without padding. */
export function b64urlEncode(bytes: Uint8Array): string {
    let out = '';
    let i = 0;
    for (; i + 3 <= bytes.length; i += 3) {
        const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
        out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]! + B64URL[(n >> 6) & 63]! + B64URL[n & 63]!;
    }
    const rest = bytes.length - i;
    if (rest === 1) {
        const n = bytes[i]! << 16;
        out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]!;
    } else if (rest === 2) {
        const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
        out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]! + B64URL[(n >> 6) & 63]!;
    }
    return out;
}

/**
 * Strict base64url decode: no padding, and only the canonical spelling
 * (re-encoding must give back the input), so one value has one link.
 */
export function b64urlDecode(s: string): Uint8Array | null {
    if (!B64URL_RE.test(s) || s.length % 4 === 1) return null;
    const bytes = new Uint8Array(Math.floor((s.length * 3) / 4));
    let acc = 0;
    let bits = 0;
    let j = 0;
    for (let i = 0; i < s.length; i++) {
        acc = (acc << 6) | B64URL.indexOf(s[i]!);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes[j++] = (acc >> bits) & 0xff;
            acc &= (1 << bits) - 1;
        }
    }
    if (j !== bytes.length) return null;
    return b64urlEncode(bytes) === s ? bytes : null;
}

/** The wish as it is stored: trimmed, NFC. */
function normaliseWish(wish: string): string {
    return wish.trim().normalize('NFC');
}

/** 16 fresh random bytes from `crypto.getRandomValues`. Only ever called from an explicit user gesture. */
export function newSecret(): Uint8Array {
    return crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
}

/** UTF-8 byte length of a riddle's question, as the limit counts it. */
export function riddleBytes(question: string): number {
    return new TextEncoder().encode(normaliseWish(question)).length;
}

/** UTF-8 byte length of a wish, as the limit counts it. */
export function wishBytes(wish: string): number {
    return new TextEncoder().encode(normaliseWish(wish)).length;
}

/**
 * The full link: `<origin>/<wrapper>/#1.<flags>.<secret>.<wrapper>[.<item>][.<recipe>][.<wish>][.<riddle>][.<spot>][.<more>]`.
 *
 * The wrapper's id is also the page's path, so that the host can serve that
 * wrapper's own share card (a chat app never sees what follows `#`). The path
 * says nothing the fragment does not; the page reads the fragment only, and a
 * link without the path (`<origin>/#1.…`, how links were first written) opens
 * the same gift.
 * Throws on a wish over the limit or a malformed field. Error messages never
 * contain the secret.
 */
export function encodeLink(link: PackageLink, origin: string): string {
    if (link.version !== 1) throw new Error('Unsupported link version');
    if (!(link.secret instanceof Uint8Array) || link.secret.length !== SECRET_BYTES) {
        throw new Error('The secret must be 16 bytes');
    }
    if (typeof link.wrapper !== 'string' || !WRAPPER_RE.test(link.wrapper)) {
        throw new Error('Invalid wrapper id');
    }
    let flags = 0;
    const tail: string[] = [];
    if (link.item !== undefined) {
        const { tokenId, maxSats } = link.item;
        if (typeof tokenId !== 'string' || !TOKEN_ID_RE.test(tokenId)) throw new Error('Invalid item token id');
        if (typeof maxSats !== 'bigint' || maxSats < 1n || maxSats > MAX_ITEM_SATS) {
            throw new Error('Invalid item price limit');
        }
        flags |= FLAG_ITEM;
        tail.push(`${tokenId}-${maxSats.toString()}`);
    }
    if (link.recipe !== undefined) {
        if (typeof link.recipe !== 'string' || !RECIPE_RE.test(link.recipe)) throw new Error('Invalid recipe');
        flags |= FLAG_RECIPE;
        tail.push(link.recipe);
    }
    if (link.wish !== undefined) {
        if (typeof link.wish !== 'string') throw new Error('Invalid wish');
        const bytes = new TextEncoder().encode(normaliseWish(link.wish));
        if (bytes.length === 0) throw new Error('The wish is empty');
        if (bytes.length > WISH_MAX_BYTES) throw new Error(`The wish is over ${WISH_MAX_BYTES} bytes`);
        flags |= FLAG_WISH;
        tail.push(b64urlEncode(bytes));
    }
    if (link.riddle !== undefined) {
        if (typeof link.riddle !== 'string') throw new Error('Invalid riddle');
        const bytes = new TextEncoder().encode(normaliseWish(link.riddle));
        if (bytes.length === 0) throw new Error('The riddle is empty');
        if (bytes.length > RIDDLE_MAX_BYTES) throw new Error(`The riddle is over ${RIDDLE_MAX_BYTES} bytes`);
        flags |= FLAG_RIDDLE;
        tail.push(b64urlEncode(bytes));
    }
    if (link.spot !== undefined) {
        if (link.riddle === undefined) throw new Error('Only a riddle link carries a spot');
        if (!(link.spot instanceof Uint8Array) || link.spot.length !== PKH_BYTES) throw new Error('Invalid spot');
        flags |= FLAG_SPOT;
        tail.push(b64urlEncode(link.spot));
    }
    if (link.many !== undefined) {
        if (link.many !== true) throw new Error('Invalid mark');
        // Several gifts behind one link have several addresses: there is no one spot to name, only all of them.
        if (link.spot !== undefined) throw new Error('A link shared by several names no one spot');
        // Without a riddle the secret itself gives every gift's key: there is nothing for the link to name.
        if (link.riddle === undefined && link.spots !== undefined) throw new Error('Only a riddle link names its spots');
        flags |= FLAG_MANY;
    }
    if (link.spots !== undefined) {
        if (link.many !== true) throw new Error('Only a shared link names several spots');
        const list = link.spots;
        if (!Array.isArray(list) || list.length < 2 || list.length > MAX_SPOTS) throw new Error('Invalid spots');
        if (list.some(s => !(s instanceof Uint8Array) || s.length !== PKH_BYTES)) throw new Error('Invalid spots');
        if (new Set(list.map(s => b64urlEncode(s))).size !== list.length) throw new Error('A spot is named twice');
        const all = new Uint8Array(list.length * PKH_BYTES);
        list.forEach((s, i) => all.set(s, i * PKH_BYTES));
        flags |= FLAG_SPOT;
        tail.push(b64urlEncode(all));
    }
    // Tagged records, in rising tag order. Each is optional on its own; the rules that tie them to the rest of the link
    // are the same ones `decodeStrict` holds a link to (`moreRules`).
    const more: number[] = [];
    if (link.opensAt !== undefined) {
        // Refused here, not rounded: the time in the link must be the very number the address was made from.
        if (!isLockTime(link.opensAt)) throw new Error('Invalid lock time');
        const t = link.opensAt;
        // Division, not shifts: a shift works on 32 signed bits and would turn a large time negative.
        more.push(TAG_OPENS_AT, 4, Math.floor(t / 0x1000000) % 256, Math.floor(t / 0x10000) % 256, Math.floor(t / 0x100) % 256, t % 256);
    }
    if (link.riddleWaits !== undefined) {
        if (link.riddleWaits !== true || link.riddle === undefined) throw new Error('Only a riddle can wait for the time');
        if (link.opensAt === undefined) throw new Error('Only a timed gift\'s riddle waits for the time');
        more.push(TAG_RIDDLE_WAITS, 0);
    }
    if (link.showAmount !== undefined) {
        if (link.showAmount !== true) throw new Error('Invalid mark');
        if (!showAmountFits(link.riddle !== undefined, link.opensAt !== undefined, link.many === true)) {
            throw new Error('Only a riddle, a timed or a shared gift can show its amount first');
        }
        more.push(TAG_SHOW_AMOUNT, 0);
    }
    if (link.count !== undefined) {
        // Refused here what the decoder would refuse: the one spelling, and only where it means something.
        if (typeof link.count !== 'number' || !Number.isInteger(link.count) || link.count <= REQUEST_MAX || link.count > GIFTS_MAX) throw new Error('Invalid count');
        if (link.many !== true || link.riddle !== undefined || link.spots !== undefined || link.spot !== undefined) throw new Error('Only a shared link without a riddle has a count');
        more.push(TAG_COUNT, 1, link.count);
    }
    if (link.guarded !== undefined) {
        const g: unknown = link.guarded;
        if (g === null || typeof g !== 'object' || Object.keys(g).length !== 1 || typeof (g as { password?: unknown }).password !== 'boolean') throw new Error('Invalid guard mark');
        // The secret of a posted link opens sealed keys only. Refused beside everything that would have a page, old
        // or new, derive a gift's key from it or look for a gift where the link says: the decoder holds the same rule.
        if (link.many !== true || link.riddle !== undefined || link.spot !== undefined || link.spots !== undefined) throw new Error('Only a shared link without a riddle is guarded');
        if (link.opensAt !== undefined || link.riddleWaits !== undefined || link.showAmount !== undefined || link.count !== undefined) throw new Error('A guarded link carries nothing else in its records');
        more.push(TAG_GUARDED, 1, link.guarded.password ? GUARDED_PASSWORD : 0);
    }
    if (link.rootCount !== undefined) {
        const n = link.rootCount;
        if (typeof n !== 'number' || !Number.isInteger(n) || n <= GIFTS_MAX || n > BIG_GIFTS_MAX) throw new Error('Invalid count');
        // Refused beside everything the decoder refuses it beside: the one spelling of the root of a big link.
        if (link.many !== true || link.riddle !== undefined || link.spot !== undefined || link.spots !== undefined) throw new Error('Only a shared link without a riddle has a count');
        if (link.opensAt !== undefined || link.riddleWaits !== undefined || link.showAmount !== undefined || link.count !== undefined || link.guarded !== undefined) throw new Error('The root of a big link carries nothing else in its records');
        if (link.item !== undefined) throw new Error('The root of a big link carries no token');
        more.push(TAG_ROOT_COUNT, 2, Math.floor(n / 256), n % 256);
    }
    if (more.length > 0) {
        flags |= FLAG_MORE;
        tail.push(b64urlEncode(new Uint8Array(more)));
    }
    const fragment = ['1', String(flags), b64urlEncode(link.secret), link.wrapper, ...tail].join('.');
    return `${origin.replace(/\/+$/, '')}/${link.wrapper}/#${fragment}`;
}

/**
 * Parse `location.hash` (with or without the leading `#`). `null` for anything that is not a well-formed Gift link
 * this page can read (`readFragment` tells the two apart). Never throws.
 */
export function decodeFragment(hash: string): PackageLink | null {
    const r = readFragment(hash);
    return r.kind === 'link' ? r.link : null;
}

/**
 * What a fragment is: a gift link (`link`); a gift link that carries something this page does not know, made by a
 * newer page (`newer`: it must be refused, and the person told to open it with an up-to-date page, never read as far
 * as it goes); or not a gift link at all (`none`).
 */
export type LinkReading = { readonly kind: 'link'; readonly link: PackageLink } | { readonly kind: 'newer' } | { readonly kind: 'none' };

/** The same parse as `decodeFragment`, with the reason when there is no link. Never throws. */
export function readFragment(hash: string): LinkReading {
    try {
        const r = decodeStrict(hash);
        return r === null ? { kind: 'none' } : r === 'newer' ? { kind: 'newer' } : { kind: 'link', link: r };
    } catch {
        return { kind: 'none' };
    }
}

/**
 * The records of the last field. `null`: not what any page writes. `newer`: well-formed as far as this page can
 * read, then a tag it does not know.
 */
function readMore(bytes: Uint8Array): { opensAt?: number; riddleWaits?: true; showAmount?: true; count?: number; guarded?: { readonly password: boolean }; rootCount?: number } | null | 'newer' {
    const out: { opensAt?: number; riddleWaits?: true; showAmount?: true; count?: number; guarded?: { readonly password: boolean }; rootCount?: number } = {};
    // At least one record: an empty field would be a second spelling of the link without it.
    if (bytes.length === 0) return null;
    let last = -1;
    for (let i = 0; i < bytes.length; ) {
        const tag = bytes[i]!;
        // Strictly rising: each tag at most once, and one order only.
        if (tag <= last) return null;
        last = tag;
        // Not skipped, whatever its length byte says: what a later page means by it is not known here.
        if (tag === TAG_RIDDLE_WAITS) {
            // No value, and only after a lock time: there is no time for a plain gift's riddle to wait for.
            if (bytes[i + 1] !== 0 || out.opensAt === undefined) return null;
            out.riddleWaits = true;
            i += 2;
            continue;
        }
        if (tag === TAG_SHOW_AMOUNT) {
            // No value. Whether the link has anything to show it for is judged by the caller, which knows the flags.
            if (bytes[i + 1] !== 0) return null;
            out.showAmount = true;
            i += 2;
            continue;
        }
        if (tag === TAG_COUNT) {
            // One byte, always.
            if (bytes[i + 1] !== 1 || i + 3 > bytes.length) return null;
            const n = bytes[i + 2]!;
            // Nine or fewer has one spelling, without the tag. More than this page holds: a later page's link.
            if (n <= REQUEST_MAX) return null;
            if (n > GIFTS_MAX) return 'newer';
            out.count = n;
            i += 3;
            continue;
        }
        if (tag === TAG_GUARDED) {
            // One byte, always.
            if (bytes[i + 1] !== 1 || i + 3 > bytes.length) return null;
            const bits = bytes[i + 2]!;
            // A bit this page does not know: a later page's link, never read as far as the bit it does know.
            if (bits & ~GUARDED_PASSWORD) return 'newer';
            out.guarded = { password: (bits & GUARDED_PASSWORD) !== 0 };
            i += 3;
            continue;
        }
        if (tag === TAG_ROOT_COUNT) {
            // Two bytes, always.
            if (bytes[i + 1] !== 2 || i + 4 > bytes.length) return null;
            const n = bytes[i + 2]! * 256 + bytes[i + 3]!;
            // A hundred or fewer has its own spelling (tag 0x04, or none). More than this page holds: a later page's link.
            if (n <= GIFTS_MAX) return null;
            if (n > BIG_GIFTS_MAX) return 'newer';
            out.rootCount = n;
            i += 4;
            continue;
        }
        if (tag !== TAG_OPENS_AT) return 'newer';
        if (i + 2 > bytes.length || bytes[i + 1] !== 4 || i + 6 > bytes.length) return null;
        // Multiplication, not shifts: `b << 24` is negative for a first byte of 128 and more.
        const t = bytes[i + 2]! * 0x1000000 + bytes[i + 3]! * 0x10000 + bytes[i + 4]! * 0x100 + bytes[i + 5]!;
        // Held against the fixed limits only, never against today's date.
        if (!isLockTime(t)) return null;
        out.opensAt = t;
        i += 6;
    }
    return out;
}

function decodeStrict(hash: string): PackageLink | null | 'newer' {
    if (typeof hash !== 'string') return null;
    const frag = hash.startsWith('#') ? hash.slice(1) : hash;
    if (frag.length === 0 || frag.length > MAX_FRAGMENT_CHARS) return null;

    const parts = frag.split('.');
    if (parts.length < 4 || parts[0] !== '1' || !FLAGS_RE.test(parts[1]!)) return null;
    const flags = Number(parts[1]);
    // A spot belongs to a riddle: without one it would say nothing the secret does not.
    if (flags & FLAG_SPOT && !(flags & FLAG_RIDDLE)) return null;
    // Shared by several, with or without a riddle. (With a riddle and the spot bit, the spot field names all the
    // gifts, not one; without a riddle there is no spot field, by the rule above.)
    const optionalCount = (flags & 1) + ((flags >> 1) & 1) + ((flags >> 2) & 1) + ((flags >> 3) & 1) + ((flags >> 4) & 1) + ((flags >> 6) & 1);
    if (parts.length !== 4 + optionalCount) return null;

    const secret = b64urlDecode(parts[2]!);
    if (secret === null || secret.length !== SECRET_BYTES) return null;
    const wrapper = parts[3]!;
    if (!WRAPPER_RE.test(wrapper)) return null;

    let next = 4;
    let item: PackageLink['item'];
    let recipe: string | undefined;
    let wish: string | undefined;
    let riddle: string | undefined;
    let spot: Uint8Array | undefined;

    if (flags & FLAG_ITEM) {
        const field = parts[next++]!;
        const dash = field.indexOf('-');
        if (dash !== 64) return null;
        const tokenId = field.slice(0, 64);
        const satsStr = field.slice(65);
        if (!TOKEN_ID_RE.test(tokenId) || !SATS_RE.test(satsStr)) return null;
        const maxSats = BigInt(satsStr);
        if (maxSats > MAX_ITEM_SATS) return null;
        item = { tokenId, maxSats };
    }
    if (flags & FLAG_RECIPE) {
        const field = parts[next++]!;
        if (!RECIPE_RE.test(field)) return null;
        recipe = field;
    }
    if (flags & FLAG_WISH) {
        const bytes = b64urlDecode(parts[next++]!);
        if (bytes === null || bytes.length === 0 || bytes.length > WISH_MAX_BYTES) return null;
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        // Only the form encodeLink writes is accepted, so a hand-made link
        // cannot hide leading/trailing blanks or a non-NFC spelling.
        if (normaliseWish(text) !== text) return null;
        wish = text;
    }
    if (flags & FLAG_RIDDLE) {
        const bytes = b64urlDecode(parts[next++]!);
        if (bytes === null || bytes.length === 0 || bytes.length > RIDDLE_MAX_BYTES) return null;
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        if (normaliseWish(text) !== text) return null;
        riddle = text;
    }
    let spots: Uint8Array[] | undefined;
    if (flags & FLAG_SPOT) {
        const bytes = b64urlDecode(parts[next++]!);
        if (bytes === null) return null;
        if (flags & FLAG_MANY) {
            const n = bytes.length / PKH_BYTES;
            if (!Number.isInteger(n) || n < 2 || n > MAX_SPOTS) return null;
            spots = Array.from({ length: n }, (_, i) => bytes.slice(i * PKH_BYTES, (i + 1) * PKH_BYTES));
            if (new Set(spots.map(s => b64urlEncode(s))).size !== n) return null;
        } else {
            if (bytes.length !== PKH_BYTES) return null;
            spot = bytes;
        }
    }
    // Read last, after everything else has passed: "made by a newer page" is only said of what is otherwise a link.
    let opensAt: number | undefined;
    let riddleWaits: true | undefined;
    let showAmount: true | undefined;
    let count: number | undefined;
    let guarded: { readonly password: boolean } | undefined;
    let rootCount: number | undefined;
    if (flags & FLAG_MORE) {
        const bytes = b64urlDecode(parts[next++]!);
        if (bytes === null) return null;
        const more = readMore(bytes);
        if (more === null || more === 'newer') return more;
        opensAt = more.opensAt;
        // Only a riddle can wait.
        if (more.riddleWaits === true && riddle === undefined) return null;
        riddleWaits = more.riddleWaits;
        if (more.showAmount === true && !showAmountFits(riddle !== undefined, opensAt !== undefined, (flags & FLAG_MANY) !== 0)) return null;
        showAmount = more.showAmount;
        if (more.count !== undefined) {
            // More than nine gifts behind one riddle: not something this page makes or reads.
            if (riddle !== undefined) return 'newer';
            // Only a link shared by several holds a count (and, without a riddle, it has no spot field by the rules above).
            if (!(flags & FLAG_MANY)) return null;
            count = more.count;
        }
        if (more.guarded !== undefined) {
            // Beside a riddle: not something this page makes or reads (asked first, as for a count).
            if (riddle !== undefined) return 'newer';
            // Only a link shared by several is handed out by the guard.
            if (!(flags & FLAG_MANY)) return null;
            // Beside a lock time, the amount shown first or a count: not something this page makes or reads either,
            // and never to be read as the link it would be without the tag (its secret gives no gift's key).
            if (opensAt !== undefined || showAmount !== undefined || count !== undefined) return 'newer';
            guarded = more.guarded;
        }
        if (more.rootCount !== undefined) {
            // Asked in the order of a count: beside a riddle, a later page's; without the shared bit, no link.
            if (riddle !== undefined) return 'newer';
            if (!(flags & FLAG_MANY)) return null;
            // Two counts are two spellings of one link.
            if (count !== undefined) return null;
            // Beside a token: not made by this page, which funds big links in XEC only.
            if (opensAt !== undefined || showAmount !== undefined || guarded !== undefined || item !== undefined) return 'newer';
            rootCount = more.rootCount;
        }
    }

    const link: { -readonly [K in keyof PackageLink]: PackageLink[K] } = { version: 1, secret, wrapper };
    if (item !== undefined) link.item = item;
    if (recipe !== undefined) link.recipe = recipe;
    if (wish !== undefined) link.wish = wish;
    if (riddle !== undefined) link.riddle = riddle;
    if (spot !== undefined) link.spot = spot;
    if (flags & FLAG_MANY) link.many = true;
    if (spots !== undefined) link.spots = spots;
    if (opensAt !== undefined) link.opensAt = opensAt;
    if (riddleWaits !== undefined) link.riddleWaits = riddleWaits;
    if (showAmount !== undefined) link.showAmount = showAmount;
    if (count !== undefined) link.count = count;
    if (guarded !== undefined) link.guarded = guarded;
    if (rootCount !== undefined) link.rootCount = rootCount;
    return link;
}
