/*
 * One chronik node as the guard's `Chain`, asked over `fetch` and read by hand.
 *
 * The hosted guard makes one of these per host of the page's list (`CHRONIK_HOSTS`) and joins them with `failover`.
 * A node answers in protobuf; only two messages are read, and of each only the few fields the guard judges by, so
 * no library is needed: a varint reader, a way past every other field, and the two messages.
 *
 * The rule of the port holds here in full: whatever is not a clear answer about exactly what was asked is
 * 'unknown', never "empty". An answer therefore has to name what it is about: a place's answer carries the script
 * that was asked for, a transaction's answer carries the id that was asked for and at least one output. An answer
 * that names nothing, or something else, is not an answer.
 *
 * A place's answer is read as it arrives. Once the script has been read and is the one asked for, every coin
 * that has arrived whole is added, and as soon as what was added is a gift by the guard's own judgement
 * (`judge`) the answer is "there" and the rest is not read. What is given then is what was read so far: a sum
 * that may be less than the place holds, and no token unless one was read. That is enough, because the guard
 * asks of a place only whether a gift is there, and coins that were not read can only add to it. "No gift here",
 * and any amount the guard would judge so, is only ever said of an answer that was read whole, to its end.
 */
import { TOTAL_MS } from '../failover';
import { judge } from '../guard';
import type { Chain, Place, TxOutput, TxRead } from '../ports';

export interface NodeChainOptions {
    /** How the node is reached: the platform's own `fetch` when left out. */
    readonly fetch?: typeof fetch;
    /** How long one question may take in all, headers and body, in milliseconds. */
    readonly eachMs?: number;
    /** The longest answer about a transaction that is read, in bytes. */
    readonly maxBytes?: number;
    /** The longest answer about a place that is read, in bytes. */
    readonly placeMaxBytes?: number;
}

/**
 * A little under a whole call of `failover`, which waits for every node it asked until the call is over: a
 * question asked at the start of a call has been ended by then, and one asked later, or beside the one whose
 * answer was taken, ends by this time of its own.
 */
export const NODE_MS = TOTAL_MS - 100;
/** No answer about one transaction comes near this. */
export const NODE_MAX_BYTES = 1_000_000;
/**
 * The most that is read of an answer about a place before it is given up as 'unknown'. A gift's place holds one
 * coin, or two when the gift carries a token, and a coin takes about a hundred bytes of an answer: this is room
 * for more than a thousand coins, and this much is read in about a thousandth of a second. An answer that shows
 * a gift sooner is not read this far.
 */
export const PLACE_MAX_BYTES = 200_000;

const UNKNOWN = 'unknown' as const;
/** What a node calls its answers. */
const PROTOBUF = 'application/x-protobuf';

/* ---- The bytes ---- */

const HEX = /^[0-9a-f]*$/;

function hexOf(bytes: Uint8Array): string {
    let out = '';
    for (const b of bytes) out += b.toString(16).padStart(2, '0');
    return out;
}

function same(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

/** The script of a plain pay-to-public-key-hash place: `76a914 <20 bytes> 88ac`. */
function scriptOf(pkh: Uint8Array): Uint8Array {
    const out = new Uint8Array(25);
    out.set([0x76, 0xa9, 0x14]);
    out.set(pkh, 3);
    out.set([0x88, 0xac], 23);
    return out;
}

/** The hash a script pays when it is exactly that form, else null. */
function pkhOf(script: Uint8Array): Uint8Array | null {
    const plain = script.length === 25 && script[0] === 0x76 && script[1] === 0xa9 && script[2] === 0x14 && script[23] === 0x88 && script[24] === 0xac;
    return plain ? script.slice(3, 23) : null;
}

/** The longest data script that is kept whole: more than the 223 bytes a data output may have. */
const DATA_MOST = 256;

/**
 * The script of a data output (its first byte OP_RETURN, 0x6a), copied; undefined for any other script. One longer
 * than `DATA_MOST` is given as the one byte 0x6a: still a data output, and no stamp.
 */
function dataOf(script: Uint8Array): Uint8Array | undefined {
    if (script.length === 0 || script[0] !== 0x6a) return undefined;
    return script.length > DATA_MOST ? Uint8Array.of(0x6a) : script.slice();
}

/** A transaction's id as the node writes it: the bytes of its hex name, in the opposite order. */
function idBytes(txid: string): Uint8Array {
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) out[31 - i] = parseInt(txid.slice(i * 2, i * 2 + 2), 16);
    return out;
}

/* ---- The decoder ---- */

/** Thrown for bytes that are not a whole, well-formed message. It carries nothing of them. */
class Malformed extends Error {}

/** A varint at `at`: its value, and where the next byte is. At most ten bytes, as a 64-bit number takes. */
function varint(buf: Uint8Array, at: number, end: number): [value: bigint, next: number] {
    let value = 0n;
    for (let i = 0; i < 10; i++) {
        if (at >= end) throw new Malformed();
        const b = buf[at++]!;
        value |= BigInt(b & 0x7f) << BigInt(7 * i);
        if ((b & 0x80) === 0) return [BigInt.asUintN(64, value), at];
    }
    throw new Malformed();
}

/** One field of a message: a number (`wire` 0), or the part of the buffer its bytes take (`wire` 2). */
type Field = (no: number, wire: number, value: bigint, from: number, to: number) => void;

/**
 * Every field of the message in `buf[from, to)`, in order. Fields of fixed width are passed over; a group, or a
 * wire type that does not exist, ends the reading, since nothing after it could be placed. A field that would
 * reach past the message's end is a message that was cut short.
 */
function fields(buf: Uint8Array, from: number, to: number, each: Field): void {
    let at = from;
    while (at < to) {
        const [tag, afterTag] = varint(buf, at, to);
        at = afterTag;
        if (tag > 0xffff_ffffn || tag >> 3n === 0n) throw new Malformed();
        const no = Number(tag >> 3n);
        const wire = Number(tag & 7n);
        if (wire === 0) {
            const [value, next] = varint(buf, at, to);
            at = next;
            each(no, wire, value, 0, 0);
        } else if (wire === 2) {
            const [length, start] = varint(buf, at, to);
            if (length > BigInt(to - start)) throw new Malformed();
            at = start + Number(length);
            each(no, wire, 0n, start, at);
        } else if (wire === 1 || wire === 5) {
            at += wire === 1 ? 8 : 4;
            if (at > to) throw new Malformed();
        } else throw new Malformed();
    }
}

/** A field the guard reads must have the wire type its message gives it. */
function must(wire: number, wanted: number): void {
    if (wire !== wanted) throw new Malformed();
}

/**
 * Where the next whole field of a message that is still arriving ends, or -1 when it has not all arrived: `buf`
 * holds the bytes from `at` that came so far. A field that could never fit in `room` more bytes is malformed.
 */
function wholeField(buf: Uint8Array, at: number, room: number): number {
    /** A varint from `from`: where it ends, or -1 when it has not all arrived. */
    const past = (from: number): number => {
        for (let i = 0; i < 10; i++) {
            if (from + i >= buf.length) return -1;
            if ((buf[from + i]! & 0x80) === 0) return from + i + 1;
        }
        throw new Malformed();
    };
    const afterTag = past(at);
    if (afterTag < 0) return -1;
    const [tag] = varint(buf, at, afterTag);
    const wire = Number(tag & 7n);
    let end: number;
    if (wire === 0) end = past(afterTag);
    else if (wire === 1) end = afterTag + 8;
    else if (wire === 5) end = afterTag + 4;
    else if (wire === 2) {
        const start = past(afterTag);
        if (start < 0) return -1;
        const [length] = varint(buf, afterTag, start);
        if (length > BigInt(room)) throw new Malformed();
        end = start + Number(length);
    } else throw new Malformed();
    if (end < 0 || end > buf.length) return -1;
    return end;
}

/**
 * `ScriptUtxos`, read as it arrives: 1 = the script, 2 = one `ScriptUtxo` per coin; in a coin, 5 = its satoshis
 * and 11 = its token, there only when the coin carries one. The script must be there and be the one asked for.
 *
 * `push` takes the next bytes and gives the place as soon as it is certain that a gift is there: the script was
 * read and is the right one, and the coins read whole so far are a gift as the guard judges it. Otherwise null:
 * more is needed. `end` is called when the answer has ended, and gives the place as the whole answer says it, or
 * 'unknown' for an answer that names no script or stops inside a field. Both throw for bytes that are not a
 * well-formed message. Whatever the pieces the bytes arrive in, the outcome is the same: a field counts from the
 * moment it is whole, and the reading stops at the first field after which a gift is certain.
 */
function placeReader(script: Uint8Array, most: number): { push(bytes: Uint8Array): Place | null; end(): Place | 'unknown' } {
    let named = false;
    let sats = 0n;
    let token = false;
    /** What has arrived and is not yet a whole field. */
    let rest: Uint8Array = new Uint8Array(0);
    const there = (): boolean => named && judge({ sats, token }) === 'funded';
    return {
        push(bytes) {
            let buf = bytes;
            if (rest.length > 0) {
                buf = new Uint8Array(rest.length + bytes.length);
                buf.set(rest);
                buf.set(bytes, rest.length);
            }
            let at = 0;
            while (at < buf.length) {
                const end = wholeField(buf, at, most);
                if (end < 0) break;
                fields(buf, at, end, (no, wire, _value, from, to) => {
                    if (no === 1) {
                        must(wire, 2);
                        if (!same(buf.subarray(from, to), script)) throw new Malformed();
                        named = true;
                    } else if (no === 2) {
                        must(wire, 2);
                        let coin = 0n;
                        fields(buf, from, to, (inner, innerWire, value) => {
                            if (inner === 5) {
                                must(innerWire, 0);
                                // An amount is never below nought: one that reads so is not an amount.
                                if (value > 0x7fff_ffff_ffff_ffffn) throw new Malformed();
                                coin = value;
                            } else if (inner === 11) {
                                must(innerWire, 2);
                                token = true;
                            }
                        });
                        sats += coin;
                    }
                });
                at = end;
                if (there()) return { sats, token };
            }
            rest = buf.slice(at);
            return null;
        },
        end() {
            if (rest.length > 0) throw new Malformed();
            return named ? { sats, token } : UNKNOWN;
        },
    };
}

/**
 * `Tx`: 1 = its id, 4 = one `TxOutput` per output, in the transaction's order, 16 = whether it is final (left out when
 * it is not, as protobuf leaves out a false); in an output, 1 = its satoshis, 2 = its script (the hash of a plain
 * place, and the bytes of a data output), 4 = what spent it, there only when it is spent, and 5 = its token, there
 * only when it carries one. The id must be there and be the one asked for, and a transaction has at least one output.
 */
function txOf(buf: Uint8Array, id: Uint8Array): TxRead | 'unknown' {
    let named = false;
    let final = false;
    const outputs: TxOutput[] = [];
    fields(buf, 0, buf.length, (no, wire, value, from, to) => {
        if (no === 1) {
            must(wire, 2);
            if (!same(buf.subarray(from, to), id)) throw new Malformed();
            named = true;
        } else if (no === 4) {
            must(wire, 2);
            let pkh: Uint8Array | null = null;
            let spent = false;
            let sats = 0n;
            let token = false;
            let data: Uint8Array | undefined;
            fields(buf, from, to, (inner, innerWire, v, start, stop) => {
                if (inner === 1) {
                    must(innerWire, 0);
                    // An amount is never below nought: one that reads so is not an amount.
                    if (v > 0x7fff_ffff_ffff_ffffn) throw new Malformed();
                    sats = v;
                } else if (inner === 2) {
                    must(innerWire, 2);
                    pkh = pkhOf(buf.subarray(start, stop));
                    data = dataOf(buf.subarray(start, stop));
                } else if (inner === 4) {
                    must(innerWire, 2);
                    spent = true;
                } else if (inner === 5) {
                    must(innerWire, 2);
                    token = true;
                }
            });
            outputs.push({ pkh, spent, sats, token, ...(data !== undefined ? { data } : {}) });
        } else if (no === 16) {
            must(wire, 0);
            final = value !== 0n;
        }
    });
    return named && outputs.length > 0 ? { final, outputs } : UNKNOWN;
}

/* ---- The asking ---- */

/** Whether an answer that says how long it is came out that length. It says nothing once the body was sent packed. */
function asLongAsStated(res: Response, size: number): boolean {
    const stated = res.headers.get('content-length');
    return stated === null || res.headers.get('content-encoding') !== null || stated.trim() === String(size);
}

/**
 * The whole body, or null once it is longer than `max`: it is measured while it is read, so no more than that is
 * ever held. Null too when the answer says how long it is and came out another length.
 */
async function bodyOf(res: Response, max: number): Promise<Uint8Array | null> {
    if (res.body === null) return null;
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > max) {
            void reader.cancel().catch(() => undefined);
            return null;
        }
        parts.push(value);
    }
    if (!asLongAsStated(res, size)) return null;
    const out = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}

/**
 * A place, read from the answer as it arrives (`placeReader`). "There" is said as soon as it is certain, and the
 * rest of the answer is let go of. Anything else is said only of an answer read to its end, no longer than `max`
 * and as long as it said it was; an answer that passes `max` with no gift seen is 'unknown'.
 */
async function placeFrom(res: Response, script: Uint8Array, max: number): Promise<Place | 'unknown'> {
    if (res.body === null) return UNKNOWN;
    const reader = res.body.getReader();
    const place = placeReader(script, max);
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            // No more than `max` bytes are read, however they are cut into pieces: of a piece that passes it,
            // the part before it is still read.
            const room = max - size;
            size += value.length;
            const said = place.push(value.length > room ? value.subarray(0, room) : value);
            if (said !== null) {
                void reader.cancel().catch(() => undefined);
                return said;
            }
            if (size > max) break;
        }
    } catch (err) {
        void reader.cancel().catch(() => undefined);
        throw err;
    }
    if (size > max) {
        void reader.cancel().catch(() => undefined);
        return UNKNOWN;
    }
    return asLongAsStated(res, size) ? place.end() : UNKNOWN;
}

/** One chronik host as the guard's chain. `host` is the list's entry as it stands; it may carry a path. */
export function nodeChain(host: string, options: NodeChainOptions = {}): Chain {
    const eachMs = options.eachMs ?? NODE_MS;
    const maxBytes = options.maxBytes ?? NODE_MAX_BYTES;
    const placeMaxBytes = options.placeMaxBytes ?? Math.min(maxBytes, PLACE_MAX_BYTES);

    /**
     * One question: the answer `read` makes of a good body, or 'unknown'. The time covers the headers and the body
     * together, and when it is over the request itself is ended, not only left: a question nobody waits for any
     * more holds no connection.
     */
    function ask<T>(url: string, read: (res: Response) => Promise<T | 'unknown'>): Promise<T | 'unknown'> {
        const doFetch = options.fetch ?? fetch;
        const stop = new AbortController();
        return new Promise(done => {
            const timer = setTimeout(() => {
                done(UNKNOWN);
                stop.abort();
            }, eachMs);
            const answered = async (): Promise<T | 'unknown'> => {
                // A node answers where it is asked: being sent elsewhere is not an answer.
                const res = await doFetch(url, { signal: stop.signal, redirect: 'manual' });
                if (res.status !== 200) return UNKNOWN;
                const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
                if (type !== PROTOBUF) return UNKNOWN;
                return read(res);
            };
            answered()
                .catch(() => UNKNOWN)
                .then(said => {
                    clearTimeout(timer);
                    done(said);
                    // Whatever of the answer was not read is let go of.
                    if (said === UNKNOWN) stop.abort();
                });
        });
    }

    /** A transaction, read whole: one question, whichever of `spentOf` and `tx` asks. */
    function whole(txid: string): Promise<TxRead | 'unknown'> {
        if (txid.length !== 64 || !HEX.test(txid)) return Promise.resolve(UNKNOWN);
        return ask(host + '/tx/' + txid, async res => {
            const body = await bodyOf(res, maxBytes);
            return body === null ? UNKNOWN : txOf(body, idBytes(txid));
        });
    }

    return {
        async at(pkh) {
            if (pkh.length !== 20) return UNKNOWN;
            // Joined as text: a host of the list may end in a path, which must stay.
            return ask(host + '/script/p2pkh/' + hexOf(pkh) + '/utxos', res => placeFrom(res, scriptOf(pkh), placeMaxBytes));
        },
        async spentOf(txid) {
            const read = await whole(txid);
            return read === UNKNOWN ? UNKNOWN : [...read.outputs];
        },
        tx: whole,
    };
}
