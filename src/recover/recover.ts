/*
 * The recovery tool's own logic: from a gift link (and the riddle's answer, when it has one) to where the gift is
 * and a signed transaction that takes it to an address. It is the page's own core and nothing else: the same link
 * grammar, the same keys, the same places, the same sweep builders, so that what it signs is byte for byte what
 * the page would sign (`recover.test.ts` holds it to the core's fixed vectors).
 *
 * It refuses nothing on account of time: a timed gift's transaction is built whenever asked, and the network
 * decides whether its time has come. It never returns a secret key.
 */
import { SweepError, buildGiftSweep, buildSweep, deriveKey, giftsOf, holdings, placeOf, placeOfHash, plainPlace, readFragment, riddleRoot } from '../core';
import type { Coin, PackageKey, PackageLink, Place, Sweep, TokenKind } from '../core';
import { fromRescue } from '../core/rescue';
import { guardedRootGifts, type RootGift } from '../core/takeAll';

/** One place a gift of the link may be at. The key stays inside this module's values and is never shown. */
export interface Found {
    /** Which gift of the link (0 for a link to one gift). */
    readonly index: number;
    /** `timed`: behind the link's lock. `plain`: the ordinary address of the key (for a timed link: where money sent by mistake would be). */
    readonly kind: 'timed' | 'plain';
    readonly place: Place;
    readonly key: PackageKey;
}

export type Reading =
    | { readonly kind: 'none' }
    | { readonly kind: 'newer' }
    /** The link a guarded link's giver shared: it opens no gift here; its rescue line does. */
    | { readonly kind: 'posted' }
    /** A riddle link: its places are known only with the answer. */
    | { readonly kind: 'answer'; readonly link: PackageLink }
    | { readonly kind: 'gifts'; readonly link: PackageLink; readonly found: readonly Found[] };

/** Everything after the first `#` of what was pasted, or the text itself when it has none. */
const fragmentOf = (text: string): string => {
    // A giver's rescue line is the root link of a guarded link: it is read as the plain shared link it holds.
    const s = fromRescue(text).trim();
    const at = s.indexOf('#');
    return at < 0 ? s : s.slice(at);
};

/**
 * Where the gifts of a link are. One try of an answer at a time, through the same slow hash as the page. For a link
 * with several gifts every place it may use is listed (nine, or the count the link says); for a timed link each key's plain address is listed
 * beside its timed one.
 */
export async function findGifts(pasted: string, answer?: string): Promise<Reading> {
    const r = readFragment(fragmentOf(pasted));
    if (r.kind !== 'link') return r;
    const link = r.link;
    // A guarded link is the posted one: its secret opens sealed keys the guard keeps, and is the root of no gift, so
    // there is nothing for this tool to find under it (it never talks to the guard). Never searched: the screen asks
    // for the giver's rescue line, which is what opens those gifts here.
    if (link.guarded !== undefined) return { kind: 'posted' };
    // The root of a big link is read by a reader of its own (`findGuardedRoot`), which the screen asks first: here it is
    // said as a link this reader cannot read, never searched as one of nine gifts.
    if (link.rootCount !== undefined) return { kind: 'newer' };
    let root = link.secret;
    if (link.riddle !== undefined) {
        if (answer === undefined || answer.trim() === '') return { kind: 'answer', link };
        root = await riddleRoot(link.secret, answer);
    }
    const n = giftsOf(link);
    const found: Found[] = [];
    for (let index = 0; index < n; index++) {
        const key = deriveKey(root, index);
        if (link.opensAt !== undefined) found.push({ index, kind: 'timed', place: placeOf(link, key), key });
        found.push({ index, kind: 'plain', place: plainPlace(key), key });
    }
    return { kind: 'gifts', link, found };
}

/**
 * The gifts of a guarded link, from the giver's rescue line (or a big link's root link), for the take of everything at
 * once (`core/takeAll.ts`: `guardedRootGifts`, `readLeft`, `takeAll`, `settleTakeAll`); null for anything else. The
 * tool's screen asks this first; `findGifts` still says "newer" of a big link, and lists the gifts of a smaller one one
 * by one (the screen's folded "gift by gift").
 */
export function findGuardedRoot(pasted: string): { readonly link: PackageLink; readonly gifts: readonly RootGift[] } | null {
    return guardedRootGifts(pasted);
}

/** Does the link itself say this is one of its gifts? True when it names no places (then only the chain can say). */
export function namedByLink(link: PackageLink, f: Found): boolean {
    const named = link.many === true ? link.spots : link.spot === undefined ? undefined : [link.spot];
    if (named === undefined) return true;
    const mine = (link.opensAt !== undefined ? placeOf(link, f.key) : f.place).hash;
    return named.some(h => h.length === mine.length && h.every((b, i) => b === mine[i]));
}

/**
 * The places a link names by hash (`spot`, `spots`): for a riddle link shared by several, these are its gifts under
 * every answer, not only the one given here. Never a destination. A hash that names no place is left out.
 */
export function namedPlaces(link: PackageLink): string[] {
    const out: string[] = [];
    for (const h of [...(link.spots ?? []), ...(link.spot ? [link.spot] : [])]) {
        try {
            out.push(placeOfHash(link, h).address);
        } catch {
            /* names nothing */
        }
    }
    return out;
}

/**
 * The signed transaction that takes everything at one place to `to`: the XEC, and with it the first token the
 * place holds that this page moves (when the XEC there can pay for it; else the XEC alone, as the page does).
 * Throws what the builders throw (`SweepError`: nothing there, too little to arrive, not an address).
 */
export function sweepOf(f: Found, coins: readonly Coin[], to: string, all: readonly Found[] = [f], named: readonly string[] = []): Sweep {
    // Never to a place of the same link: not the place itself (the builders refuse that), and not another of the
    // link's own (a timed gift's plain address, or the reverse; another gift of a link shared by several; a place the
    // link names, `named`): the gift would only move from one of its places to another, where anyone with the link
    // can take it, and for a timed place back behind the lock.
    const norm = (a: string): string => {
        const s = a.trim().toLowerCase();
        return s.includes(':') ? s : 'ecash:' + s;
    };
    if ([...all.map(x => x.place.address), ...named].some(a => norm(a) === norm(to))) throw new SweepError('bad-address', 'The destination is one of the gift\'s own places');
    const token = holdings(coins)[0]?.tokenId;
    if (token !== undefined) {
        try {
            return buildGiftSweep({ key: f.key, place: f.place, coins, to, marker: null, tokenId: token });
        } catch (e) {
            if ((e as { code?: unknown }).code !== 'dust') throw e;
        }
    }
    return buildSweep({ key: f.key, place: f.place, coins, to, marker: null });
}

/** What a signed transaction does, in plain figures: said before its bytes, so that a slip in coins typed by hand is seen. */
export interface SweepSummary {
    /** XEC that arrives, in sats, and the fee. */
    readonly sentSats: bigint;
    readonly feeSats: bigint;
    readonly to: string;
    /** The token it carries to the same address, when it carries one. */
    readonly token?: { readonly tokenId: string; readonly atoms: bigint };
    /** Coins it spends, and how many of them were given as token coins. */
    readonly coins: number;
    readonly tokenCoins: number;
}
export function summaryOf(sweep: Sweep, coins: readonly Coin[], to: string): SweepSummary {
    const spent = new Set(sweep.spent.map(o => `${o.txid}:${o.outIdx}`));
    const used = coins.filter(c => spent.has(`${c.txid}:${c.outIdx}`));
    return { sentSats: sweep.sentSats, feeSats: sweep.feeSats, to, ...(sweep.token ? { token: { tokenId: sweep.token.tokenId, atoms: sweep.token.atoms } } : {}), coins: used.length, tokenCoins: used.filter(c => c.token).length };
}

const HEX64 = /^[0-9a-f]{64}$/;
const KINDS: readonly TokenKind[] = ['alp', 'slp', 'nft'];

/**
 * Coins typed by hand, one to a line: `txid:index:sats`, and for a token coin `txid:index:sats:tokenid:kind:atoms`
 * (kind `alp`, `slp` or `nft`). Null when any line is not that. Amounts are whole satoshis and whole atoms.
 */
export function parseCoins(text: string): Coin[] | null {
    const out: Coin[] = [];
    for (const raw of text.split('\n')) {
        const line = raw.trim().toLowerCase();
        if (line === '') continue;
        const p = line.split(/[:\s,]+/);
        if ((p.length !== 3 && p.length !== 6) || !HEX64.test(p[0]!) || !/^\d{1,9}$/.test(p[1]!) || !/^[1-9]\d{0,17}$/.test(p[2]!)) return null;
        const coin = { txid: p[0]!, outIdx: Number(p[1]), sats: BigInt(p[2]!), final: true };
        if (p.length === 3) out.push({ ...coin, token: false });
        else {
            if (!HEX64.test(p[3]!) || !KINDS.includes(p[4] as TokenKind) || !/^[1-9]\d{0,24}$/.test(p[5]!)) return null;
            out.push({ ...coin, token: true, tokenInfo: { tokenId: p[3]!, kind: p[4] as TokenKind, atoms: BigInt(p[5]!), baton: false } });
        }
    }
    return out.length > 0 ? out : null;
}

export const toHex = (bytes: Uint8Array): string => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
