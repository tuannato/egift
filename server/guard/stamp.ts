/*
 * The stamp of a paid wrapper, as the guard reads it in the transactions that paid for a new link.
 *
 * The page writes the stamp into the payment, and reads it again from the chain when a gift is opened
 * (`src/core/stamp.ts`). The guard reads it once, when the link is made, and only to say which wrapper the
 * link's waiting screen may show before any gift is handed out (`Look.wrapper`). It refuses nothing and holds
 * no money back: a link whose payment it cannot read as stamped is taken as before, and shows the default wrapper
 * while it waits.
 *
 * Read by hand, with no library: the marker's bytes are written out here and compared whole, as the page compares
 * them. The guard sees only the outputs of a transaction (the place each pays, its satoshis, whether it carries a
 * token, and the bytes of a data output): what the page also reads of the inputs and the block is not read here, and
 * an earlier price does not count. What it asks:
 *  - one data output, and it is a whole marker for a priced wrapper;
 *  - ONE output pays the project at least the wrapper's price as it stands now;
 *  - a plain stamp (0x10) counts for the gift it names only when the same transaction also pays that gift at least
 *    the floor of a gift (the page asks this of a batch stamp only; the guard asks it of both);
 *  - a batch stamp (0x11) counts for each gift it names that the same transaction pays at least the floor;
 *  - a stamp of every gift (0x12, 0x13) counts for each gift its transaction pays at least the floor in XEC, in a
 *    transaction of at most 103 (1003) outputs, and only where no other transaction of the link pays that gift
 *    the floor in XEC: then it is the gift's first funding;
 *  - the project's own place is none of the link's gifts, and none of the places a stamp names.
 * A test holds these bytes against the page's own, and every decision here against the page's `isStamp`.
 */
import { DEFAULT_WRAPPER, DUST_SATS, FLOOR_SATS } from '../../src/core/limits';
import { PRICES } from '../../src/wrappers/prices';
import { PROJECT_PKH_HEX } from './fee';
import { b64 } from './wire';

/** The action bytes of a stamp: one package named, two to nine named, every gift funded, every gift of a big link. */
export const ONE = 0x10;
export const BATCH = 0x11;
export const ALL = 0x12;
export const BIG = 0x13;
const BATCH_MAX = 9;
const ALL_MAX_OUTPUTS = 103;
const BIG_MAX_OUTPUTS = 1003;
const WRAPPER_RE = /^[a-z0-9-]{1,24}$/;
/** OP_RETURN, a push of the four bytes "EGIF", and a push of two bytes: the version 0x00 and the action. */
const HEAD = [0x6a, 0x04, 0x45, 0x47, 0x49, 0x46, 0x02, 0x00];

/** The project's place, as the guard spells a place. */
const PROJECT = b64(Uint8Array.from(PROJECT_PKH_HEX.match(/../g)!.map(x => parseInt(x, 16))));

/** One output of a paying transaction: the place it pays (or null), its satoshis, its token, and the bytes of a data output. */
export interface StampOut {
    readonly pkh: string | null;
    readonly sats?: bigint;
    readonly token?: boolean;
    readonly data?: Uint8Array;
}

/** A marker read whole: the wrapper, the action byte, and the places it names, as the guard spells a place. */
export interface Marker {
    readonly wrapper: string;
    readonly action: number;
    readonly named: readonly string[];
}

/** The bytes of a marker as the page writes it: the head, the action, the wrapper's id, then each package's 20-byte hash. */
export function markerBytes(wrapper: string, action: number, named: readonly Uint8Array[] = []): Uint8Array {
    const id = [...wrapper].map(c => c.charCodeAt(0));
    const out = [...HEAD, action, id.length, ...id];
    for (const hash of named) out.push(0x14, ...hash);
    return Uint8Array.from(out);
}

function same(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

/**
 * The marker a data output carries, or null. Read at fixed places, then written out again and compared as a whole:
 * nothing that is not byte for byte what the page would write counts. Never throws.
 */
export function markerOf(data: Uint8Array): Marker | null {
    try {
        if (!(data instanceof Uint8Array) || data.length < 11) return null;
        const action = data[8]!;
        const length = data[9]!;
        if (length < 1 || length > 24 || data.length < 10 + length) return null;
        const wrapper = String.fromCharCode(...data.subarray(10, 10 + length));
        if (!WRAPPER_RE.test(wrapper)) return null;
        const rest = data.length - 10 - length;
        let count = 0;
        if (action === ONE || action === BATCH) {
            // Each package is one push of twenty bytes: 0x14, then the hash.
            if (rest % 21 !== 0) return null;
            count = rest / 21;
            if (action === ONE ? count !== 1 : count < 2 || count > BATCH_MAX) return null;
        } else if (action !== ALL && action !== BIG) return null;
        const named: Uint8Array[] = [];
        for (let i = 0; i < count; i++) named.push(data.slice(10 + length + i * 21 + 1, 10 + length + (i + 1) * 21));
        const names = named.map(b64);
        if (new Set(names).size !== names.length) return null;
        return same(markerBytes(wrapper, action, named), data) ? { wrapper, action, named: names } : null;
    } catch {
        return null;
    }
}

/**
 * What a wrapper costs now, in sats, from the page's own table; null for one that is free. The default wrapper is
 * always free, and a price below dust is none, as the page has it (`offerOf`, `isValidOffer`).
 */
export function priceOf(id: string): bigint | null {
    if (id === DEFAULT_WRAPPER || !Object.prototype.hasOwnProperty.call(PRICES, id)) return null;
    const sats = PRICES[id];
    return typeof sats === 'bigint' && sats >= DUST_SATS ? sats : null;
}

/**
 * The wrapper the transactions of a new link paid for, or null. `txs`: the outputs of each transaction the link is
 * taken with; `gifts`: the link's places; `fee`: the guard's fee for the link, in sats (0 for none); `project`: what
 * those transactions pay the project in all.
 *
 * A wrapper is named only when every gift of the link is stamped for it by one of the transactions, no other
 * wrapper is, and the project is paid the price and the fee, each in full: the fee, and the price of every stamp the
 * transactions carry. Never throws.
 */
export function paidWrapper(p: { readonly txs: readonly (readonly StampOut[])[]; readonly gifts: readonly string[]; readonly fee: number; readonly project: bigint }): string | null {
    try {
        const gifts = new Set(p.gifts);
        if (gifts.size === 0 || gifts.has(PROJECT)) return null;
        const floor = (o: StampOut): boolean => o.pkh !== null && typeof o.sats === 'bigint' && o.sats >= FLOOR_SATS;
        // Which gifts each transaction pays the floor, token or not; and how many transactions pay each gift the floor in XEC.
        const paysOf = (outs: readonly StampOut[], xecOnly: boolean): Set<string> => new Set(outs.filter(o => floor(o) && (!xecOnly || o.token !== true) && gifts.has(o.pkh!)).map(o => o.pkh!));
        const funds = p.txs.map(outs => paysOf(outs, false));
        const fundsXec = p.txs.map(outs => paysOf(outs, true));
        const xec = new Map<string, number>();
        for (const set of fundsXec) for (const g of set) xec.set(g, (xec.get(g) ?? 0) + 1);
        const stamped = new Map<string, Set<string>>();
        let owed = 0n;
        p.txs.forEach((outs, at) => {
            const data = outs.filter(o => o.data !== undefined);
            if (data.length !== 1) return;
            const marker = markerOf(data[0]!.data!);
            if (marker === null || marker.named.includes(PROJECT)) return;
            const price = priceOf(marker.wrapper);
            if (price === null) return;
            if (!outs.some(o => o.pkh === PROJECT && typeof o.sats === 'bigint' && o.sats >= price)) return;
            let these: string[];
            if (marker.action === ALL || marker.action === BIG) {
                if (outs.length > (marker.action === ALL ? ALL_MAX_OUTPUTS : BIG_MAX_OUTPUTS)) return;
                // Its first funding: this is the only transaction of the link that pays the gift the floor in XEC (a
                // token sent beside it is not its funding). A gift paid by two is left unstamped: which came first is
                // not known here.
                these = [...fundsXec[at]!].filter(g => xec.get(g) === 1);
            } else these = marker.named.filter(g => funds[at]!.has(g));
            owed += price;
            const set = stamped.get(marker.wrapper) ?? new Set<string>();
            for (const g of these) set.add(g);
            stamped.set(marker.wrapper, set);
        });
        const whole = [...stamped].filter(([, set]) => set.size === gifts.size).map(([w]) => w);
        if (whole.length !== 1) return null;
        return p.project >= BigInt(p.fee) + owed ? whole[0]! : null;
    } catch {
        return null;
    }
}
