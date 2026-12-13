/*
 * What feeds the status bar: the reads of a link's gifts, turned into what the bar says. Used by the first screens
 * of a riddle, a timed and a shared link. The bar draws; this decides what is true, and holds the token's stage 1.
 */
import { FLOOR_SATS, tokenOnly } from '../core';
import type { Chain, PackageState, Place, PackageLink } from '../core';
import { barToken, coinSig } from './barToken';
import type { ProvenTx } from './barToken';

/** How long after an unanswered stage 1 it is asked once more. */
export const RETRY_MS = 4500;
import { statusBar } from './statusBar';
import type { BarState, BarToken, StatusBar } from './statusBar';
import type { BarRow } from './barList';

/** What a look at a shared link's gifts found, by their place in the link. */
export interface SharedView {
    /** Gifts that are still there, in their order. */
    readonly there: readonly number[];
    /** Gifts that were there and were taken home. */
    readonly taken: readonly number[];
    /** The one of `taken` that went last, when the network says when (else the first of them). */
    readonly last: number;
    /** Places the network could not be asked about. */
    readonly unknown: number;
    /**
     * The gift to open: the first still there, when every place before it could be read. -1 when none is there, and
     * also when a place before it is not known: a gift may be there, and opening a later one would not be "the first
     * still there", nor the same gift when the link is opened again.
     */
    readonly open: number;
}
/** A place holds a gift when at least the least gift is there, or was there and is gone: crumbs sent to it are no gift. */
export function sharedView(states: readonly (PackageState | null)[]): SharedView {
    const there: number[] = [];
    const taken: number[] = [];
    let unknown = 0;
    let last = -1;
    let blind = -1;
    states.forEach((s, i) => {
        if (s === null) {
            unknown++;
            if (blind < 0) blind = i;
        } else if (s.kind === 'funded' && s.xecSats >= FLOOR_SATS) there.push(i);
        else if (s.kind === 'taken') {
            taken.push(i);
            if (last < 0 || (s.takenAt ?? 0) > (states[last]?.takenAt ?? 0)) last = i;
        }
    });
    const first = there[0] ?? -1;
    return { there, taken, last, unknown, open: blind >= 0 && blind < first ? -1 : first };
}


/**
 * What the bar says of the gifts a link holds, from what was read of them (one state for a link to one gift, all of
 * them in the link's order for a shared one). Null: nothing that can be said with certainty. The count is the page's
 * one: `n` is the gifts still there and the gifts taken home. A gift that could not be read makes the figures "at
 * least"; and a read that finds no gift and cannot be sure there is none says nothing.
 *
 * `one`: the page looks at one gift, even of a link that holds several (a shared riddle answered before its time
 * names the answerer's gift alone): it is "still here", never "1 of 1 left".
 */
export function giftBar(link: PackageLink, states: readonly (PackageState | null)[], one = link.many !== true && states.length === 1): BarState | null {
    const shows = link.showAmount === true;
    if (one && states.length === 1) {
        const s = states[0];
        // Not funded, taken, or below the least gift: the screen itself says so and the bar steps aside.
        if (!s || s.kind !== 'funded' || s.xecSats < FLOOR_SATS) return null;
        return { g: 'there', line2: shows && !tokenOnly(s), amount: shows && !tokenOnly(s) ? s.xecSats : null, tokenRoom: shows && tokenOnly(s) };
    }
    const v = sharedView(states);
    const k = v.there.length;
    if (v.unknown > 0 && k === 0) return null;
    const n = k + v.taken.length;
    if (v.unknown === 0 && n === 0) return null;
    if (k === 0) return { g: 'none', k: 0, n };
    const sum = v.there.reduce((a, i) => {
        const s = states[i]!;
        return s.kind === 'funded' && !tokenOnly(s) ? a + s.xecSats : a;
    }, 0n);
    const any = v.there.some(i => !tokenOnly(states[i]!));
    return { g: 'left', k, n: v.unknown > 0 ? k : n, least: v.unknown > 0, line2: shows && any, total: true, amount: shows && any ? sum : null, tokenRoom: shows && !any };
}

/**
 * The rows of the bar's list: one for each place that holds a gift (there, or taken home) and each that could not be
 * read where a gift is known to stand (every place a link names by `spots`; else one before a gift that was read: the
 * gifts of such a link are its first keys). Places with no gift (never funded, crumbs) have no row. `seen`: the last
 * figure read at each address, so that a gift taken shows what it held (struck), when the page saw it.
 * Null: not a link of several gifts, or fewer than two rows.
 */
export function barRows(link: PackageLink, places: readonly Place[], states: readonly (PackageState | null)[], seen: ReadonlyMap<string, bigint> = new Map()): BarRow[] | null {
    if (link.many !== true || places.length !== states.length) return null;
    const shows = link.showAmount === true;
    // A link that names its gifts, or says how many it holds: every place is a gift, read or not (a list of a fixed
    // length, even while a large link is still being read).
    const named = link.spots !== undefined || link.count !== undefined;
    let lastKnown = -1;
    states.forEach((s, i) => {
        if (s !== null && ((s.kind === 'funded' && s.xecSats >= FLOOR_SATS) || s.kind === 'taken')) lastKnown = i;
    });
    const rows: BarRow[] = [];
    states.forEach((s, i) => {
        const address = places[i]!.address;
        const fig = (): bigint | null => (shows ? (seen.get(address) ?? null) : null);
        if (s === null) {
            if (named || i < lastKnown) rows.push({ address, st: 'unknown', sats: null });
        } else if (s.kind === 'funded' && s.xecSats >= FLOOR_SATS) rows.push({ address, st: 'there', sats: shows && !tokenOnly(s) ? s.xecSats : null });
        else if (s.kind === 'taken') rows.push({ address, st: 'taken', sats: fig() });
    });
    return rows.length >= 2 ? rows : null;
}

export interface BarFeed {
    readonly bar: StatusBar;
    /** The link shows its amount. */
    readonly shows: boolean;
    /** Grey, "checking". */
    reading(many: boolean): void;
    /**
     * While a link of several gifts is still "checking": how many of its `n` places have been read, shown beside the
     * words (never in the spoken sentence, which would repeat at every read). Ignored once the bar says anything else.
     */
    progress(k: number, n: number): void;
    /** Nothing known: the bar steps aside (the gate stays, when there is one). */
    clear(): void;
    /**
     * What was read of the gifts (`places` and `states` in step; `one`: see `giftBar`). Nothing read at all: what was
     * said before stays. Something read that says nothing for certain: the bar steps aside. `early`: a count made
     * while the look is still under way; the token's stage 1 waits for the look's own count (one ask, not one per update).
     */
    give(places: readonly Place[], states: readonly (PackageState | null)[], one?: boolean, early?: boolean): void;
    /** The gate (the time's blocks) moved: paint again. */
    repaint(): void;
    /** What the bar said last (to draw it again after a remount). */
    current(): BarState | null;
    restore(s: BarState | null): void;
    destroy(): void;
}

/** `gate`: the blocks done while a timed gift waits for the chain (null: no gate zone). */
export function barFeed(chain: Chain, link: PackageLink, gate?: () => number | null): BarFeed {
    const bar = statusBar();
    const shows = link.showAmount === true;
    let cur: BarState | null = null;
    /** The giver's token over `asked`'s parts, once stage 1 has found it. */
    let found: BarToken | null = null;
    /** The parts (and their coins) stage 1 was last asked about, and whether it has answered for them. */
    let asked = '';
    let settled = false;
    let seq = 0;
    let gone = false;
    /** What stage 1 has proved of this link's transactions: kept across asks, so a count that grows costs no new proof. */
    const okTx: ProvenTx = new Map();
    /** The last ask was not answered (late, or the node could not say): the next read asks again, quietly. */
    let retry = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    /** The last figure read at each address (for the list's rows of gifts taken since). */
    const seen = new Map<string, bigint>();
    const forget = (): void => {
        clearTimeout(again);
        retry = false;
        found = null;
        asked = '';
        settled = false;
        seq++;
    };
    /**
     * Stage 1 over `parts`. Not answered: the line stays away without its room (no height that comes and goes), and
     * is asked once more a little later (`once`), for a page whose reads have gone quiet; after that, by the next read.
     */
    const ask = (parts: Parameters<typeof barToken>[1], once: boolean): void => {
        // One ask at a time: a read that asks again takes the place of the one waiting.
        clearTimeout(again);
        retry = false;
        const mine = seq;
        const live = (): boolean => !gone && mine === seq;
        void barToken(chain, parts, okTx, live).then(token => {
            if (!live()) return;
            if (token === undefined) {
                retry = true;
                if (once)
                    again = setTimeout(() => {
                        if (live() && retry) ask(parts, false);
                    }, RETRY_MS);
            }
            found = token ?? null;
            settled = true;
            paint();
        });
    };
    const paint = (): void => {
        const blocks = gate?.() ?? null;
        if (cur === null && blocks === null) {
            // Nothing can be said for certain: the small count on the gift's panel goes with the bar.
            bar.count(null);
            return bar.hide();
        }
        const token = cur !== null ? found : null;
        bar.set({ ...(cur ?? { g: null }), token, tokenRoom: cur?.tokenRoom === true && token === null && !settled, blocks });
    };
    return {
        bar,
        shows,
        reading(many) {
            cur = { g: many ? 'readingMany' : 'reading', line2: shows };
            paint();
        },
        progress(k, n) {
            // Never back within one "checking": a look that supersedes another starts its own count over.
            if (cur?.g !== 'readingMany' || n < 2 || (cur.n === n && cur.k !== undefined && k <= cur.k)) return;
            cur = { ...cur, k, n };
            paint();
        },
        clear() {
            cur = null;
            forget();
            paint();
        },
        give(places, states, one, early) {
            const next = giftBar(link, states, one);
            if (next === null) {
                // Something was read and nothing can be said for certain from it (the places read hold no gift while
                // others could not be read, a gift taken, not funded yet): rather nothing than words that may be
                // stale. Nothing read at all: what was known before stays.
                if (states.some(s => s !== null)) {
                    cur = null;
                    forget();
                }
                return paint();
            }
            const parts = shows
                ? places.flatMap((place, i) => {
                      const state = states[i];
                      return state && state.kind === 'funded' && state.hasToken && state.xecSats >= FLOOR_SATS ? [{ place, state }] : [];
                  })
                : [];
            // A token's sum belongs to the parts and coins it was counted over: when they change, the old line goes
            // at once (never an old token sum beside a new total), and stage 1 is asked again.
            const sig = parts.map(p => `${p.place.address}|${coinSig(p.state.coins)}`).join(';');
            const fresh = sig !== asked;
            if (fresh) {
                forget();
                // An early count leaves the parts unasked: the look's own count asks for them.
                asked = early === true ? '' : sig;
                settled = parts.length === 0;
            }
            states.forEach((s, i) => {
                const at = places[i];
                if (at && s && s.kind === 'funded' && s.xecSats >= FLOOR_SATS && !tokenOnly(s)) seen.set(at.address, s.xecSats);
            });
            const list = one === true ? null : barRows(link, places, states, seen);
            cur = list === null ? next : { ...next, list };
            paint();
            // Stage 1 of the token, after what is known of the XEC has been drawn, never before it. A stage 1 that was
            // not answered is asked again by a read of the same parts (what was proved meanwhile is kept).
            if (parts.length === 0 || early === true || !(fresh || retry)) return;
            ask(parts, fresh);
        },
        repaint: paint,
        current: () => cur,
        restore(s) {
            cur = s;
            paint();
        },
        destroy() {
            gone = true;
            clearTimeout(again);
            seq++;
            bar.destroy();
        },
    };
}
