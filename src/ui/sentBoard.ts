import { decodeCashAddress, encodeCashAddress } from 'ecashaddrjs';
import { PAST_MAX } from '../core/limits';
import { formatAtoms, formatXec } from '../core/money';
import { board, giftOfState, payersOf, takesOf } from '../core/receivers';
import type { Board, GiftTakes, Row } from '../core/receivers';
import { pooledTxids, splitPooled } from '../core/receiversAll';
import { plainOfTimed } from '../core/safetyNet';
import type { PackageState, TokenMeta, TxDetail } from '../core/types';
import { getLang, t } from '../i18n';
import type { Key } from '../i18n';
import { shortId } from './amount';
import { h } from './dom';
import { setUserText } from './text';
import { looksLikeXec } from './tokens';

/*
 * The receivers' board of one batch on "Gifts sent" (the giver's own device, so amounts are always shown): who
 * received the gifts, by wallet, unfolded inside the batch's card under its summary line. Its own file, fetched with
 * the card: the first screen never carries it, nor the rule behind it (`core/receivers.ts`).
 *
 * Reads, the cheap way. What the card already read (each gift's state) says where a gift went when one payment in and
 * one take out is its whole history (`takenBy`): no read of its own. Anything else (several rounds, a hand sweep, a
 * timed gift, whose two places only their histories join) needs the gift's history (`past`), read only once the board
 * is opened, through the card's own queue (a few at a time), the rows filling in as answers come. A take the state
 * names also names the transaction that funded the gift (`takenBy.from`): once every state of the batch is read, that
 * funding is read too (one read for the batch, most often), so that a take back to the wallet that paid is set apart
 * as the gift link's own board sets it. Nothing is kept beyond the page: no storage.
 */

/** A recorded gift of the batch: its place, and whether it is timed (its record carries a time). */
export interface BoardGift {
    readonly address: string;
    readonly timed: boolean;
}

export interface BoardDeps {
    /** Every gift of the batch this browser recorded, in their order. */
    readonly gifts: readonly BoardGift[];
    /** How many gifts the batch was made with ("12/45": 45). */
    readonly total: number;
    /**
     * The batch was made with a guard (`Sent.rule`): the most of its gifts one network can be handed (`netMost`). The
     * guard hands a receiver one gift's key at a time, and only the giver holds them all: more of its gifts than this
     * taken together, in one transaction to one script, are listed apart (`core/receiversAll.ts`), counted for no wallet.
     */
    readonly most?: number;
    /** What the card read of each gift: its state, or null when the read failed. Shared with the card. */
    readonly known: Map<string, PackageState | null>;
    /** The card's read of a gift's state (cached, in its queue). */
    read(address: string): Promise<PackageState>;
    /** A place's history, in the card's queue. */
    past(address: string): Promise<readonly TxDetail[]>;
    /**
     * The input scripts of a transaction that funded gifts of the batch (`Chain.detail`), in the card's queue; null when
     * it could not be read. Missing when the chain cannot say: a take the state names then ranks as it says.
     */
    funding?(txid: string): Promise<ReadonlySet<string> | null>;
    tokenMeta?(tokenId: string): Promise<TokenMeta | null>;
    /** What was found of each taken gift's takes, by address: kept by the page while it is up, so a card drawn again reads nothing again. */
    readonly takes: Map<string, Promise<GiftTakes>>;
    /** What was found of a gift's takes, once it is: for the page to keep beyond the card. */
    found?(address: string, takes: GiftTakes): void;
    /** The board needs what the page is reading of a gift for itself (its history): that read goes before the page's others. */
    hurry?(address: string): void;
    /** A state the board read itself is in `known`: the card says so too. */
    changed(): void;
    /**
     * The card is still on the page. Once it is not (the screen left, the batch forgotten, the list drawn anew after a
     * while away), the card's reads reject without being asked of the chain, and the board reads and draws nothing more.
     * A read that failed that way is not "not read yet": nothing is kept of it.
     */
    alive(): boolean;
    /** Where the summary is said to a screen reader, once it is complete: outside the button, so the button's name stays still. */
    readonly live?: HTMLElement;
}

export interface BoardControl {
    /** Something in `known` changed: draw again. */
    refresh(): void;
    /** Read again what could not be read (states and histories). */
    again(): void;
    /** Gifts that could not be read, as the summary counts them. */
    unread(): number;
}

/** The rows shown before "Show N more". */
export const BOARD_FIRST_ROWS = 8;

/** A place's output script (lowercase hex), from its address. */
function scriptOf(address: string): string | null {
    try {
        const d = decodeCashAddress(address);
        if (!/^[0-9a-f]{40}$/.test(d.hash)) return null;
        return d.type === 'p2pkh' ? `76a914${d.hash}88ac` : d.type === 'p2sh' ? `a914${d.hash}87` : null;
    } catch {
        return null;
    }
}

/** A receiving script as the app writes an address, shortened: "qqrx…n9zg". Never the whole address. */
function shortOf(script: string): string {
    const p2pkh = /^76a914([0-9a-f]{40})88ac$/.exec(script);
    const p2sh = /^a914([0-9a-f]{40})87$/.exec(script);
    try {
        if (p2pkh) return shortId(encodeCashAddress('ecash', 'p2pkh', p2pkh[1]!));
        if (p2sh) return shortId(encodeCashAddress('ecash', 'p2sh', p2sh[1]!));
    } catch {
        /* not an address after all */
    }
    return t('board.wallet.other');
}

/** The wallets that paid for each gift whose history was read (`payersOf`), by what was found of its takes. */
const paidBy = new WeakMap<GiftTakes, ReadonlySet<string>>();
/** The wallets that paid for a gift, when its history was read here: the same reading as its takes. */
export const payersOfFound = (found: GiftTakes): ReadonlySet<string> | undefined => paidBy.get(found);

/** Where a taken gift went, from its history (a timed gift: both of its places). */
export async function takesOfGift(g: BoardGift, deps: Pick<BoardDeps, 'past'>): Promise<GiftTakes> {
    const own = scriptOf(g.address);
    if (own === null) throw new Error('Not a gift address');
    const read = (history: readonly TxDetail[], scripts: ReadonlySet<string>, whole?: boolean): GiftTakes => {
        const found: GiftTakes = { kind: 'taken', takes: takesOf(history, scripts, whole) };
        paidBy.set(found, payersOf(history, scripts, whole));
        return found;
    };
    const first = await deps.past(g.address);
    if (!g.timed) return read(first, new Set([own]));
    const plain = await plainOfTimed(first, own);
    if (plain === null) return read(first, new Set([own]), first.length < PAST_MAX);
    const second = await deps.past(encodeCashAddress('ecash', 'p2pkh', plain.slice(6, 46)));
    return read([...first, ...second], new Set([own, plain]), first.length < PAST_MAX && second.length < PAST_MAX);
}

/** A line of a receivers' table: one wallet, ranked or set apart under a head. */
export interface TableLine {
    readonly script: string;
    /** Its place among the ranked rows; null: set apart. */
    readonly rank: number | null;
    /** The head of the rows it is set apart under. */
    readonly head?: string;
    /** Its gift count stands out. */
    readonly many: boolean;
    /** Its cells after the wallet, in their columns' order: made only for the rows shown. */
    cells(): readonly (HTMLTableCellElement | null)[];
}

/**
 * Draw the rows of a receivers' table (both boards of "Gifts sent"): the first `shown` of `lines`, the ranked first,
 * numbered, then each group set apart under its head, a group of rows. The keyboard stays on the same wallet once the
 * table is drawn again, wherever its row went (its row under the same head, else its first); `keys` remembers which
 * row is which wallet.
 */
export function fillTable(table: HTMLTableElement, head: HTMLTableSectionElement, lines: readonly TableLine[], shown: number, cols: number, keys: WeakMap<Element, string>): void {
    const bodies: HTMLTableSectionElement[] = [h('tbody', null)];
    let lastHead: string | undefined;
    const rowOf = new Map<string, HTMLElement>();
    lines.slice(0, shown).forEach((line, i) => {
        if (line.head !== undefined && line.head !== lastHead) {
            lastHead = line.head;
            // The head of the rows under it: a group of rows, not of columns.
            bodies.push(h('tbody', { class: 'board-aside' }, h('tr', null, h('th', { scope: 'rowgroup', colspan: String(cols), class: 'board-asidehead' }, line.head))));
        }
        const tr = h(
            'tr',
            { 'data-n': String(i), tabindex: '-1', ...(line.many ? { 'data-many': 'yes' } : {}), ...(line.rank !== null && line.rank <= 3 ? { 'data-top': 'yes' } : {}) },
            h('td', { class: 'board-r' }, line.rank === null ? '' : String(line.rank)),
            h('th', { scope: 'row', class: 'board-w' }, shortOf(line.script)),
            ...line.cells(),
        );
        bodies.at(-1)!.append(tr);
        const key = `${line.head ?? ''}:${line.script}`;
        rowOf.set(key, tr);
        if (!rowOf.has(line.script)) rowOf.set(line.script, tr);
        keys.set(tr, key);
    });
    const at = document.activeElement instanceof HTMLElement && table.contains(document.activeElement) ? document.activeElement.closest('tr') : null;
    const had = at === null ? undefined : keys.get(at);
    table.replaceChildren(head, ...bodies.filter(x => x.childElementCount > 0));
    if (had !== undefined) (rowOf.get(had) ?? rowOf.get(had.split(':')[1]!))?.focus({ preventScroll: true });
}

/** A read called off because the card that asked for it is gone (`CardGone` in `screens/home.ts`). */
const isGone = (e: unknown): boolean => e instanceof Error && e.name === 'CardGone';

/** What the board knows of one gift right now; `pending` while its state or its history is not read yet. */
type Now = GiftTakes | { readonly kind: 'pending' };

/** The rows set apart, in the order they are shown: the board's own flags, then the gifts of a guarded batch taken together. */
type Aside = NonNullable<Row['flag']> | 'pooled';
const ASIDE: Record<Aside, Key> = { unsure: 'board.aside.unsure', payer: 'board.aside.payer', unverified: 'board.aside.unverified', pooled: 'board.aside.sweep' };
const ASIDE_ORDER: readonly Aside[] = ['unsure', 'payer', 'unverified', 'pooled'];

/**
 * The summary's wallet facts: how many wallets, and the most gifts one of them received (from 2 up). Rows back to the
 * wallet that paid are left out: the giver taking gifts back is no receiver ("1 wallet received 9" would be the giver).
 */
export function walletFacts(b: Board): { wallets: number; most: number; mostBy: number } {
    const per = new Map<string, number>();
    for (const r of [...b.ranked, ...b.aside]) if (r.gifts > 0 && r.flag !== 'payer') per.set(r.script, (per.get(r.script) ?? 0) + r.gifts);
    const most = Math.max(0, ...per.values());
    return { wallets: per.size, most, mostBy: [...per.values()].filter(n => n === most).length };
}

/**
 * Put the board in a batch card: `button` is the summary control (a real button, `aria-expanded`), `words` the part
 * of it the board writes (the wallet facts), `panel` where the table unfolds.
 */
export function sentBoard(button: HTMLButtonElement, words: HTMLElement, panel: HTMLElement, deps: BoardDeps): BoardControl {
    const lang = getLang();
    /** Found takes of each taken gift (null: its history could not be read). */
    const found = new Map<string, GiftTakes | null>();
    let open = false;
    let expanded = false;
    /** The board's own reads were started (the first opening). */
    let started = false;
    /** The token column's words, once its token said them. */
    const metas = new Map<string, TokenMeta | null>();
    /** States the board itself is reading. */
    const asking = new Set<string>();
    /** Histories being read. */
    const seeking = new Set<string>();
    /** The input scripts of each funding read (`takenBy.from`), those that could not be read, and those being read. */
    const funders = new Map<string, ReadonlySet<string>>();
    const failedFund = new Set<string>();
    const funding = new Set<string>();
    /** The funding a gift's state names, when the board would read it. */
    const fromOf = (g: BoardGift, st: PackageState): string | undefined => (st.kind === 'taken' && !g.timed && deps.funding !== undefined ? st.takenBy?.from : undefined);

    const table = h('table', { class: 'board-table', 'aria-label': t('board.label') });
    const more = h('button', { type: 'button', class: 'board-more', hidden: true });
    const note = h('p', { class: 'board-note' }, t('board.note'));
    const tokNote = h('p', { class: 'board-note', hidden: true }, t('board.tok.others'));
    const waitLine = h('span', null, '');
    const unreadLine = h('span', { class: 'board-grp', hidden: true });
    const unreadWords = h('span', null, '');
    const again = h('button', { type: 'button', class: 'board-again' }, t('board.again'));
    unreadLine.append(unreadWords, h('span', { 'aria-hidden': 'true' }, '·'), again);
    const remembers = h('span', { hidden: true }, '');
    const foot = h('div', { class: 'board-foot' }, waitLine, unreadLine, remembers);
    panel.append(table, more, tokNote, note, foot);

    const now = (g: BoardGift): Now => {
        const st = deps.known.get(g.address);
        if (st === undefined) return { kind: 'pending' };
        if (st === null) return { kind: 'unread' };
        // A timed gift never paid at its lock place: nothing there ever named its key, so nothing more can be read.
        if (g.timed && st.kind === 'empty') return { kind: 'waiting' };
        // A take whose funding is being read waits for it; one that could not be read ranks as the state says.
        const from = fromOf(g, st);
        if (from !== undefined && !funders.has(from) && !failedFund.has(from)) return { kind: 'pending' };
        const plain = giftOfState(st, g.timed, from === undefined ? undefined : funders.get(from));
        if (plain !== null) return plain;
        const f = found.get(g.address);
        return f === undefined ? { kind: 'pending' } : f === null ? { kind: 'unread' } : f;
    };

    /** Read what the board needs and does not have: states not read yet, then the histories of taken gifts. */
    const fill = (): void => {
        if (!deps.alive()) return;
        for (const g of deps.gifts) {
            const st = deps.known.get(g.address);
            if (st === undefined) {
                if (asking.has(g.address)) continue;
                asking.add(g.address);
                void deps.read(g.address).then(
                    s => {
                        asking.delete(g.address);
                        if (!deps.alive()) return;
                        deps.known.set(g.address, s);
                        deps.changed();
                        need(g);
                        later();
                    },
                    (e: unknown) => {
                        asking.delete(g.address);
                        // Called off because the card is gone: nothing to say of it.
                        if (!deps.alive()) return;
                        // Called off for an earlier card while this one is here: read it once more.
                        if (isGone(e)) {
                            fill();
                            return;
                        }
                        if (!deps.known.has(g.address)) deps.known.set(g.address, null);
                        deps.changed();
                        later();
                    },
                );
            } else need(g);
        }
    };
    /** Read a taken gift's history, once, when its state alone does not say where it went. */
    const need = (g: BoardGift): void => {
        const st = deps.known.get(g.address);
        if (!deps.alive() || st === undefined || st === null || found.has(g.address) || seeking.has(g.address)) return;
        if (g.timed && st.kind === 'empty') return;
        if (giftOfState(st, g.timed) !== null) return;
        let p = deps.takes.get(g.address);
        if (p !== undefined) deps.hurry?.(g.address);
        if (p === undefined) {
            const mine = takesOfGift(g, deps);
            p = mine;
            deps.takes.set(g.address, mine);
            // A failure is not kept: "Read again" asks afresh (and a later ask that took its place stays).
            mine.catch(() => {
                if (deps.takes.get(g.address) === mine) deps.takes.delete(g.address);
            });
        }
        seeking.add(g.address);
        let again = false;
        p.then(
            r => {
                found.set(g.address, r);
                deps.found?.(g.address, r);
            },
            (e: unknown) => {
                if (!deps.alive()) return;
                // Called off for an earlier card while this one is here: read once more, not "not read yet".
                if (isGone(e)) again = true;
                else found.set(g.address, null);
            },
        ).then(() => {
            seeking.delete(g.address);
            if (again) need(g);
            later();
        });
    };

    /**
     * Read the fundings the batch's states name, once every state is read: then its wallet facts are about to show.
     * Before, a folded card of many gifts reads nothing more than the rows it shows.
     */
    const readFundings = (): void => {
        if (!deps.alive() || deps.funding === undefined) return;
        const froms = new Set<string>();
        for (const g of deps.gifts) {
            const st = deps.known.get(g.address);
            if (st === undefined) return;
            const from = st === null ? undefined : fromOf(g, st);
            if (from !== undefined && !funders.has(from) && !failedFund.has(from) && !funding.has(from)) froms.add(from);
        }
        for (const from of froms) {
            funding.add(from);
            deps.funding(from).then(
                r => {
                    funding.delete(from);
                    if (!deps.alive()) return;
                    if (r === null) failedFund.add(from);
                    else funders.set(from, r);
                    deps.changed();
                    later();
                },
                (e: unknown) => {
                    funding.delete(from);
                    if (!deps.alive()) return;
                    // Called off for an earlier card while this one is here: read it once more.
                    if (!isGone(e)) failedFund.add(from);
                    later();
                },
            );
        }
    };

    const readAgain = (): void => {
        failedFund.clear();
        for (const g of deps.gifts) {
            if (deps.known.get(g.address) === null) deps.known.delete(g.address);
            if (found.get(g.address) === null) found.delete(g.address);
        }
        if (started) fill();
        draw();
    };
    again.addEventListener('click', readAgain);
    more.addEventListener('click', () => {
        expanded = true;
        draw();
        // The keyboard goes on where the press was: the first row that was out of sight.
        (table.querySelectorAll<HTMLElement>('tbody tr[data-n]')[BOARD_FIRST_ROWS] ?? table).focus?.({ preventScroll: true });
    });
    button.addEventListener('click', () => {
        open = !open;
        button.setAttribute('aria-expanded', String(open));
        panel.hidden = !open;
        if (open && !started) {
            started = true;
            fill();
        }
        draw();
    });

    const cell = (cls: string, text: string): HTMLTableCellElement => h('td', { class: cls }, text);

    /** The token the column shows: the one most rows received; null when no row received any. */
    const mainToken = (rows: readonly Row[]): { id: string; others: boolean } | null => {
        const count = new Map<string, number>();
        for (const r of rows) for (const tk of r.tokens) count.set(tk.tokenId, (count.get(tk.tokenId) ?? 0) + 1);
        let best: string | null = null;
        for (const [id, n] of count) if (best === null || n > count.get(best)! || (n === count.get(best)! && id < best)) best = id;
        return best === null ? null : { id: best, others: count.size > 1 };
    };
    const tokenText = (r: Row, id: string): string => {
        const a = r.tokens.find(x => x.tokenId === id)?.atoms;
        if (a === undefined) return '';
        return formatAtoms(a, metas.get(id)?.decimals ?? 0, lang);
    };
    const askMeta = (id: string): void => {
        if (metas.has(id) || deps.tokenMeta === undefined) return;
        metas.set(id, null);
        deps.tokenMeta(id).then(
            m => {
                metas.set(id, m);
                draw();
            },
            () => {
                /* the column says "Token" and the atoms as they are */
            },
        );
    };

    /** Answers that come in one after another are drawn once, at the next frame. */
    let queued = false;
    const later = (): void => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            draw();
        });
    };
    /** The wallet each row of the table stands for (its group and script). */
    const walletOf = new WeakMap<Element, string>();
    /** What the summary's words and the screen reader were last told: written again only when it changes. */
    let saidWords = '';
    let saidLive = '';
    let unreadNow = 0;

    /** Draw the summary's words and, when open, the table. */
    function draw(): void {
        if (!deps.alive()) return;
        readFundings();
        const all = deps.gifts.map(now);
        const pending = all.filter(x => x.kind === 'pending').length;
        const read = all.filter((x): x is GiftTakes => x.kind !== 'pending');
        // A guarded batch's gifts taken together are taken out before the board counts its wallets.
        const { rest, rows: pooled } = splitPooled(read, pooledTxids(read.map(now => ({ batch: 0, most: deps.most, now }))));
        const b = board(rest);
        const facts = walletFacts(b);
        // The summary: what is known for sure, and nothing guessed. The facts that ask for a look stand out.
        const parts: { text: string; key: boolean }[] = [];
        if (pending > 0) {
            if (b.taken > 0 || deps.gifts.some(g => deps.known.get(g.address)?.kind === 'taken')) parts.push({ text: t(open ? 'board.reading' : 'board.later'), key: false });
        } else if (facts.wallets > 0) {
            const least = b.unread > 0;
            parts.push({ text: facts.wallets === 1 ? t(least ? 'board.wallets.least.one' : 'board.wallets.one') : t(least ? 'board.wallets.least' : 'board.wallets', { n: facts.wallets }), key: false });
            if (facts.most >= 2) parts.push({ text: facts.mostBy === 1 ? t('board.most.one', { m: facts.most }) : t('board.most', { c: facts.mostBy, m: facts.most }), key: true });
        }
        if (b.unread > 0) parts.push({ text: t('board.unread', { n: b.unread }), key: true });
        unreadNow = b.unread;
        const said = parts.map(p => `${p.key ? '!' : ''}${p.text}`).join('|');
        if (said !== saidWords) {
            saidWords = said;
            words.replaceChildren(...parts.flatMap(p => [' · ', p.key ? h('span', { class: 'sent-sum-key' }, p.text) : p.text]));
        }
        // Said out loud once it is whole, not at every answer while the wallets are read.
        const whole = (button.textContent ?? '').trim();
        if (deps.live && pending === 0 && whole !== saidLive) {
            saidLive = whole;
            deps.live.textContent = whole;
        }
        if (!open) return;

        // The table: ranked rows first, numbered; then each kind of row set apart, under its own label, never ranked.
        const rows: { row: Row; rank: number | null; aside?: Aside }[] = b.ranked.map((row, i) => ({ row, rank: i + 1 }));
        for (const aside of ASIDE_ORDER) for (const row of aside === 'pooled' ? pooled : b.aside.filter(r => r.flag === aside)) rows.push({ row, rank: null, aside });
        const tok = mainToken(rows.map(x => x.row));
        if (tok !== null) askMeta(tok.id);
        const shown = expanded ? rows.length : Math.min(BOARD_FIRST_ROWS, rows.length);
        const tokLabel = h('span', { class: 'board-hl' });
        const tokHead = h('th', { scope: 'col', class: 'board-t' }, tokLabel);
        if (tok !== null) {
            const tick = metas.get(tok.id)?.ticker;
            // A token's own words are a stranger's text: short, and never one that reads like money.
            if (tick !== undefined && tick.trim() !== '' && !looksLikeXec(tick, true)) setUserText(tokLabel, [...tick].slice(0, 8).join(''));
            else tokLabel.textContent = t('board.col.token');
        }
        table.dataset.tok = tok === null ? 'no' : 'yes';
        const head = h(
            'thead',
            null,
            h(
                'tr',
                null,
                h('th', { scope: 'col', class: 'board-r' }, h('span', { 'aria-hidden': 'true' }, '#'), h('span', { class: 'sr-only' }, t('board.col.rank'))),
                h('th', { scope: 'col', class: 'board-w' }, t('board.col.wallet')),
                // The figures' labels stand over their column without widening it: a long word ("Geschenke") must not squeeze the wallets.
                h('th', { scope: 'col', class: 'board-n' }, h('span', { class: 'board-hl' }, t('board.col.gifts'))),
                h('th', { scope: 'col', class: 'board-x' }, h('span', { class: 'board-hl' }, 'XEC')),
                tok === null ? null : tokHead,
            ),
        );
        const lines = rows.map(({ row, rank, aside }) => ({
            script: row.script,
            rank,
            ...(aside === undefined ? {} : { head: t(ASIDE[aside]) }),
            many: row.gifts > 1,
            cells: () => [cell('board-n', String(row.gifts)), cell('board-x', formatXec(row.sats, lang)), tok === null ? null : cell('board-t', tokenText(row, tok.id))],
        }));
        fillTable(table, head, lines, shown, tok === null ? 4 : 5, walletOf);
        more.hidden = shown >= rows.length;
        more.textContent = t('sent.group.more', { n: rows.length - shown });
        tokNote.hidden = tok === null || !tok.others;
        waitLine.textContent = b.waiting === 1 ? t('board.waiting.one') : t('board.waiting', { n: b.waiting });
        waitLine.hidden = b.waiting === 0;
        unreadLine.hidden = b.unread === 0;
        unreadWords.textContent = t('board.unread', { n: b.unread });
        remembers.hidden = deps.gifts.length >= deps.total;
        remembers.textContent = t('board.remembers', { n: deps.gifts.length, m: deps.total });
    }

    draw();
    return {
        refresh(): void {
            if (started) for (const g of deps.gifts) need(g);
            // Asked now, not at the next frame: a read asked meanwhile does not go first.
            readFundings();
            later();
        },
        again: readAgain,
        unread: () => unreadNow,
    };
}
