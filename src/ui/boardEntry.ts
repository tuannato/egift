/*
 * The ways into the receivers' board on a gift link's screens (a link that holds several gifts): the second tab of the
 * status bar's Details card ("Gifts | Receivers", R1), and the compact button on the line of the explorer button once a
 * gift is taken (R3), which opens it in a panel of its own. Small on purpose: it counts from what the page has already
 * read and fetches the board itself (`receiverBoard.ts`, with the rule behind it and the nicknames) only when it is
 * chosen.
 *
 * The count is the wallets known: a taken gift whose state says where it went (`takenBy`) names its wallet with no
 * read; one that does not (several rounds, a hand sweep, a timed gift, whose two places only their histories join) is
 * not known until the board has read its history. A figure is shown only when every taken gift is known: never a guess,
 * never "at least". Nothing is kept beyond the page.
 */
import { FLOOR_SATS } from '../core';
import type { Chain, PackageKey, PackageLink, PackageState, Place } from '../core';
import type { TokenMeta } from '../core/types';
import { parseEcashAddress } from '../core/address';
import type { GiftTakes } from '../core/receivers';
import { t } from '../i18n';
import { savedDest } from './dest';
import { h, svg } from './dom';
import { homesHere, takenHere } from './screens/takeHome';
import type { CardTab } from './barList';
import type { BoardBody } from './receiverBoard';

/** One gift the board covers: its place (a timed gift's lock place) and, when known, its key (its plain place too). */
export interface BoardGift {
    readonly place: Place;
    readonly key?: PackageKey;
    /** A gift for sure, read or not (the link counts its gifts, or names their places). */
    readonly named: boolean;
}

/** What the board covers, and what the page knows of it. */
export interface BoardSource {
    readonly link: PackageLink;
    readonly chain: Chain;
    readonly gifts: readonly BoardGift[];
    /** What the page last read of gift `i` (null: not read, or not known). The page keeps it up to date. */
    state(i: number): PackageState | null;
    /** The board covers only the gifts behind the reader's answer (a riddle link that does not name every gift). */
    readonly partial: boolean;
    /**
     * The page reads gift `i` itself (the status bar of a shared link reads every gift): the board never reads its
     * state, it waits for the page's answer (the page calls `update` as it comes). Absent: the page reads none.
     */
    pageReads?(i: number): boolean;
    /** The page's read of gift `i` is under way: "reading" on the board; not under way and not known, "not read yet". */
    pageBusy?(i: number): boolean;
    /** Ask the page to read again the gifts it could not read: nothing while its reads are under way (no read twice). */
    reread?(): void;
}

/** What the board found, kept for the page's life so that a board opened again reads nothing again. */
export interface BoardMemo {
    /** States the board read itself (gifts the page had not read). */
    readonly states: Map<string, PackageState | null>;
    /** Histories asked, by the gift's address. */
    readonly takes: Map<string, Promise<GiftTakes>>;
    /** What was found of each taken gift (null: its history could not be read). */
    readonly found: Map<string, GiftTakes | null>;
    /** The wallet each taken gift counts for, once found (null: none: back to the wallet that paid, or credited nothing). */
    readonly counted: Map<string, string | null>;
    /** A token's own words, asked once (null: not known). */
    readonly metas: Map<string, TokenMeta | null>;
    /** States being read by the board now, by address: a board closed and opened again waits for these, never asks twice. */
    readonly reading: Map<string, Promise<PackageState | null>>;
    /** Reads under way, of every opening: never more than three at once. */
    busy: number;
    /** The pumps of the boards shown now, woken when any read ends (one of an earlier showing included). */
    readonly wakes: Set<() => void>;
    /** What each funding transaction was paid from (its input scripts), by txid, once read (`TakenBy.from`). */
    readonly funders: Map<string, ReadonlySet<string>>;
    /** Funding transactions being read now, by txid: a board shown again waits for these, never asks twice. */
    readonly funding: Map<string, Promise<ReadonlySet<string> | null>>;
}

/** A place's output script from an address the page holds, or null. */
export function scriptOfAddress(address: string): string | null {
    const a = parseEcashAddress(address);
    if (a === null) return null;
    const hash = [...a.hash].map(x => x.toString(16).padStart(2, '0')).join('');
    return a.type === 'p2pkh' ? `76a914${hash}88ac` : `a914${hash}87`;
}

/**
 * What is known of gift `i` now: the page's read, else the board's own; a gift taken home from this tab and not yet
 * seen taken by a read is taken, to the address it went to, with what arrived.
 */
export function stateNow(src: BoardSource, memo: BoardMemo, i: number): PackageState | null {
    const g = src.gifts[i]!;
    const st = src.state(i) ?? memo.states.get(g.place.address) ?? null;
    if (st?.kind === 'taken') return st;
    const here = takenHere(g.place.address);
    const script = here === null ? null : scriptOfAddress(here.to);
    if (here === null || script === null) return st;
    return { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true, takenBy: { script, sats: here.sats } };
}

/** Which gifts are gifts: a place still holding one, or that held one; one not read where a gift is known to stand. */
export function giftsNow(src: BoardSource, memo: BoardMemo): { i: number; st: PackageState | null }[] {
    const all = src.gifts.map((_, i) => stateNow(src, memo, i));
    let lastKnown = -1;
    all.forEach((s, i) => {
        if (s !== null && ((s.kind === 'funded' && s.xecSats >= FLOOR_SATS) || s.kind === 'taken')) lastKnown = i;
    });
    return all.flatMap((st, i): { i: number; st: PackageState | null }[] => {
        if (st === null) return src.gifts[i]!.named || i < lastKnown ? [{ i, st }] : [];
        return (st.kind === 'funded' && st.xecSats >= FLOOR_SATS) || st.kind === 'taken' ? [{ i, st }] : [];
    });
}

/** The count before the board is read: the wallets known, the gifts taken, and the taken (or unread) gifts not known yet. */
export function tally(src: BoardSource, memo: BoardMemo): { wallets: number; taken: number; unknown: number } {
    const wallets = new Set<string>();
    let taken = 0;
    let unknown = 0;
    const timed = src.link.opensAt !== undefined;
    for (const { i, st } of giftsNow(src, memo)) {
        if (st === null) {
            unknown++;
            continue;
        }
        if (st.kind !== 'taken') continue;
        taken++;
        const at = src.gifts[i]!.place.address;
        const by = st.takenBy;
        if (memo.counted.has(at)) {
            const s = memo.counted.get(at);
            if (s) wallets.add(s);
        } else if (!timed && by !== undefined) {
            // As the board counts it: a take credited nothing is no wallet's gift, nor one back to the wallet that paid
            // (known once the board has read its funding: before, it counts as a receiver's).
            const payer = by.from !== undefined && memo.funders.get(by.from)?.has(by.script) === true;
            if ((by.sats > 0n || by.token !== undefined) && !payer) wallets.add(by.script);
        } else unknown++;
    }
    return { wallets: wallets.size, taken, unknown };
}

/** The scripts this browser knows a gift of the reader's went to: taken home from this tab, or the kept take-home address. */
export function mineNow(): Set<string> {
    const out = new Set<string>();
    for (const a of [...homesHere(), savedDest() ?? '']) {
        const s = a === '' ? null : scriptOfAddress(a);
        if (s !== null) out.add(s);
    }
    return out;
}

/** The board's own icon: three bars. */
const barsIcon = (): SVGElement =>
    svg('svg', { class: 'rb-ic', width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M3 13V8M8 13V3M13 13V6' }));

/** The board, once fetched and open. */
export interface OpenBoard {
    refresh(): void;
    close(restore?: boolean): void;
}

export interface BoardEntry {
    /** The second tab of the Details card (beside the list of gifts): the board, fetched the first time it is chosen. */
    readonly tab: CardTab;
    /** A compact button for the line of the explorer button (R3); null while no gift is known taken. */
    compact(): HTMLButtonElement | null;
    /** What the page knows changed: count again (and draw the board again, where it is shown). */
    update(): void;
    /** One of the page's reads answered: the board shown now draws again; nothing at all while none is shown. */
    answered(): void;
    /** The screen goes: the board closes. */
    close(): void;
}

/** One entry per group of gifts, kept while the page keeps the group: its board's finds outlive a screen drawn again. */
const entries = new WeakMap<object, BoardEntry>();

/** The screen of a group goes: its board, if one was made and is open, closes (and nothing is made for it). */
export function closeBoardFor(key: object): void {
    entries.get(key)?.close();
}

/** The entry of a group (`key`: an object the page keeps for the group), made once. */
export function boardEntryFor(key: object, make: () => BoardSource): BoardEntry {
    let e = entries.get(key);
    if (e === undefined) {
        e = boardEntry(make());
        entries.set(key, e);
    }
    return e;
}

export function boardEntry(src: BoardSource): BoardEntry {
    const memo: BoardMemo = { states: new Map(), takes: new Map(), found: new Map(), counted: new Map(), metas: new Map(), reading: new Map(), busy: 0, wakes: new Set(), funders: new Map(), funding: new Map() };
    const smalls = new Set<{ btn: HTMLButtonElement; cnt: HTMLElement; err: HTMLElement }>();
    const labels = new Set<() => void>();
    let board: OpenBoard | null = null;
    /** The board shown in the Details card's tab, while it is. */
    let inCard: BoardBody | null = null;
    let fetching = false;
    /** The button whose press could not fetch the board: it says so until the next press. */
    let failedAt: HTMLButtonElement | null = null;
    /** Where the focus goes back when the board closes and the button that opened it is gone (the screen drawn again). */
    const fallback = (): HTMLElement | null => [...smalls].map(s => s.btn).find(b => b.isConnected && !b.hidden) ?? null;

    const words = (): { show: boolean; text: string } => {
        const c = tally(src, memo);
        // A figure only when every taken gift's wallet is known: never a guess, and never "at least" on a label.
        return { show: c.taken > 0, text: c.wallets > 0 && c.unknown === 0 ? String(c.wallets) : '' };
    };
    const open = (from: HTMLButtonElement): void => {
        if (board !== null || fetching) return;
        fetching = true;
        if (failedAt !== null) {
            failedAt = null;
            paint();
        }
        void import('./receiverBoard').then(
            m => {
                fetching = false;
                // Pressed while the screen was leaving: nothing opens over the next one.
                if (!from.isConnected) return;
                board = m.openBoard({
                    src,
                    memo,
                    opener: from,
                    fallback,
                    mine: mineNow,
                    changed: paint,
                    closed: () => {
                        board = null;
                    },
                });
            },
            () => {
                // Offline, most likely: said quietly on the button; the next press tries again.
                fetching = false;
                failedAt = from;
                paint();
            },
        );
    };
    function paint(): void {
        const w = words();
        const err = t('pkg.neterr');
        for (const s of [...smalls]) {
            if (!s.btn.isConnected && s.btn.dataset.placed === 'yes') {
                smalls.delete(s);
                continue;
            }
            s.btn.hidden = !w.show;
            // The compact one has no room for the words: a mark, and the words for a screen reader.
            const bad = failedAt === s.btn;
            s.btn.toggleAttribute('data-err', bad);
            s.cnt.textContent = bad ? '!' : w.text;
            s.err.textContent = bad ? err : '';
        }
        for (const fn of labels) fn();
    }

    // --- The Details card's second tab. Its reads run only while it is shown.
    /** Which showing is the current one: a fetch that ends after the tab was left shows nothing. */
    let showing = 0;
    const tab: CardTab = {
        label() {
            const w = words();
            return w.text === '' ? t('rboard.entry') : `${t('rboard.entry')} ${w.text}`;
        },
        listen(fn) {
            labels.add(fn);
            return () => void labels.delete(fn);
        },
        show(panel) {
            const mine = ++showing;
            panel.replaceChildren();
            const fail = (): void => {
                if (mine !== showing) return;
                // Offline, most likely: said quietly, with a way to try again.
                const again = h('button', { type: 'button', class: 'rb-again' }, t('board.again'));
                again.addEventListener('click', () => tab.show(panel));
                panel.replaceChildren(h('p', { class: 'sbl-rb-err' }, t('pkg.neterr'), ' · ', again));
            };
            void import('./receiverBoard').then(m => {
                if (mine !== showing) return;
                inCard = m.boardBody({ src, memo, mine: mineNow, changed: paint, inCard: true, failed: fail });
                panel.replaceChildren(inCard.el);
            }, fail);
        },
        hide() {
            showing++;
            inCard?.stop();
            inCard?.el.remove();
            inCard = null;
        },
    };
    paint();
    return {
        tab,
        compact() {
            const w = words();
            if (!w.show) return null;
            const cnt = h('span', { class: 'rb-cnt' }, w.text);
            // The word always shows: where it does not fit beside the explorer, the pill takes a line of its own (bar.css).
            const err = h('span', { class: 'sr-only' });
            const btn = h('button', { type: 'button', class: 'rb-ent' }, barsIcon(), h('span', { class: 'rb-ent-w' }, t('rboard.entry')), cnt, err);
            btn.addEventListener('click', () => open(btn));
            // Forgotten once it has been on the page and is gone.
            queueMicrotask(() => (btn.dataset.placed = 'yes'));
            smalls.add({ btn, cnt, err });
            return btn;
        },
        update() {
            paint();
            board?.refresh();
            inCard?.refresh();
        },
        answered() {
            if (board === null && inCard === null) return;
            paint();
            board?.refresh();
            inCard?.refresh();
        },
        close() {
            board?.close(false);
            board = null;
            tab.hide();
        },
    };
}
