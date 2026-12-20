/*
 * This browser's seat at guarded links (`core/guard/seal.ts`, `seatOf`).
 *
 * The server of a guarded link hands one gift to one seat, and the same gift again when the same seat asks again:
 * so a page that is loaded again comes back to the gift it was handed, for as long as that gift is kept for it.
 * A seat is this browser's name at one link, made from the sixteen random bytes kept here and that link's public
 * name, so that the server cannot tell that two links were opened by one browser.
 *
 * What is kept: those sixteen random bytes, as 32 hexadecimal digits, and nothing else. They are made by chance the
 * first time a guarded link asks for a gift. They are no key and open nothing; nothing of any gift is in them, nor
 * which gifts were opened here, nor when.
 */

const SEAT_KEY = 'gift.seat';
const SHAPE = /^[0-9a-f]{32}$/;

/** The bytes in use on this page: read or made once, so that every ask of one page is the same seat. */
let own: Uint8Array | null = null;

const toHex = (bytes: Uint8Array): string => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
const fromHex = (text: string): Uint8Array => new Uint8Array((text.match(/../g) ?? []).map(x => parseInt(x, 16)));

/**
 * The sixteen bytes this browser's seats are made from. Kept from the first call on; where the browser keeps nothing
 * (storage switched off), they last as long as the page, and a page loaded again is a newcomer.
 */
export function seatRoot(): Uint8Array {
    if (own !== null) return own;
    let text: string | null = null;
    try {
        text = localStorage.getItem(SEAT_KEY);
    } catch {
        /* nothing can be read: bytes for this page only */
    }
    if (text !== null && SHAPE.test(text)) {
        own = fromHex(text);
        return own;
    }
    own = crypto.getRandomValues(new Uint8Array(16));
    try {
        localStorage.setItem(SEAT_KEY, toHex(own));
        // Two tabs opened at the same moment both find nothing kept and both write. What is kept after the write is
        // what every later page of this browser reads, so that is the one this page uses too: one browser, one seat.
        const kept = localStorage.getItem(SEAT_KEY);
        if (kept !== null && SHAPE.test(kept)) own = fromHex(kept);
    } catch {
        /* nothing can be kept: the bytes stay with this page */
    }
    return own;
}

/**
 * Whether this browser keeps the bytes this page uses: they are read back as they were written. Where they are not, a
 * seat lasts as long as the page, and a page loaded again is another seat.
 */
export function seatKept(): boolean {
    const bytes = toHex(seatRoot());
    try {
        return localStorage.getItem(SEAT_KEY) === bytes;
    } catch {
        return false;
    }
}

/** For tests: forget the bytes this page holds, as a page loaded again has. What the browser keeps is not touched. */
export function forgetSeat(): void {
    own = null;
}
