import { encodeCashAddress } from 'ecashaddrjs';
import { plainPlace } from '../core/lock';
import { PAST_MAX } from '../core/limits';
import { formatAtoms, formatXec } from '../core/money';
import { board, byTaken, giftOfState, takesOf } from '../core/receivers';
import type { Board, GiftTakes, Row } from '../core/receivers';
import type { PackageState } from '../core';
import { plainOfTimed } from '../core/safetyNet';
import { getLang, t } from '../i18n';
import type { Key } from '../i18n';
import type { BoardGift, BoardMemo, BoardSource, OpenBoard } from './boardEntry';
import { giftsNow } from './boardEntry';
import { h, svg } from './dom';
import { drawsOf, namesOf, wordsFor } from './nicknames';
import type { Draw, Nick } from './nicknames';
import type { NickWords, PanelWords } from './nick/words';
import { setUserText } from './text';
import { looksLikeXec } from './tokens';
import '../styles/rboard.css';

/*
 * The receivers' board on a gift link's screens (a link that holds several gifts). Its body (`boardBody`) is the
 * second tab of the Details card; after a take it opens in a compact panel from the bottom (`openBoard`),
 * over a backdrop, never the whole height. Tap outside, the close button, Esc or a drag down closes it at once. The
 * focus stays inside while it is open and goes back to the button that opened it.
 *
 * Who received the gifts, by wallet, each under a nickname (`nicknames.ts`), never an address: ranked rows, the rows
 * set apart under short labels, the gifts still waiting and those not read. Amounts only when the link shows them (the
 * giver's choice): otherwise the order taken and the counts, and no amount anywhere. The reader's own row is pinned at
 * the bottom when this browser knows where their gift went; otherwise there is none.
 *
 * Reads. What the page read (each gift's state, and where it went when that says so, `takenBy`) costs nothing more,
 * and a state the page reads itself (`BoardSource.pageReads`) is never read here too, even before it answers. A
 * taken gift whose state does not say, and every taken timed gift (its lock place and its plain address, merged), has
 * its history read once the board is shown, three at a time, and only while it is: hidden, nothing more begins.
 * What was found is kept for the page's life (`BoardMemo`).
 */

export interface PanelDeps {
    readonly src: BoardSource;
    readonly memo: BoardMemo;
    /** The button that opened it: the focus goes back there. */
    readonly opener: HTMLElement;
    /** Where the focus goes back when the opener is gone (the screen drawn again while the board was open). */
    fallback?(): HTMLElement | null;
    /** The scripts this browser knows a gift of the reader's went to. */
    mine(): ReadonlySet<string>;
    /** What the board found changed the count: the entry counts again. */
    changed(): void;
    /** The panel closed. */
    closed(): void;
}

/** Reads at once. */
const AT_ONCE = 3;
/** A drag down this far (px) closes the panel; or a quick flick of a third of it. */
const DRAG_CLOSE = 72;

const ASIDE: Record<NonNullable<Row['flag']>, Key> = { unsure: 'board.aside.unsure', payer: 'board.aside.payer', unverified: 'board.aside.unverified' };

/** What one gift alone counts for on the board: the wallet it counts for, or null (back to the payer, or nothing credited). */
export function countedOf(g: GiftTakes): string | null {
    const b = board([g]);
    const r = [...b.ranked, ...b.aside].find(x => x.gifts > 0);
    return r === undefined || r.flag === 'payer' ? null : r.script;
}

/** The wallets of a board, as the giver's board counts them: every script that a gift counts for, the payer's left out. */
export function walletsOf(b: Board): number {
    return new Set([...b.ranked, ...b.aside].filter(r => r.gifts > 0 && r.flag !== 'payer').map(r => r.script)).size;
}

/** Where a taken gift went, from its history: a timed gift's lock place and plain address, merged. */
async function takesOfGift(src: BoardSource, g: BoardGift): Promise<GiftTakes> {
    const past = src.chain.past;
    if (past === undefined) throw new Error('No history');
    const own = g.place.script;
    const first = await past.call(src.chain, g.place.address);
    if (src.link.opensAt === undefined) return { kind: 'taken', takes: takesOf(first, new Set([own])) };
    // The reader holds the link's secret: the key, and with it the plain address, is known. A place the link only names
    // (a riddle's spot) gives its key away in the take's input script instead (`safetyNet.ts`).
    const plain = g.key !== undefined ? plainPlace(g.key) : null;
    const plainScript = plain?.script ?? (await plainOfTimed(first, own));
    if (plainScript === null) return { kind: 'taken', takes: takesOf(first, new Set([own]), first.length < PAST_MAX) };
    const second = await past.call(src.chain, plain?.address ?? encodeCashAddress('ecash', 'p2pkh', plainScript.slice(6, 46)));
    return { kind: 'taken', takes: takesOf([...first, ...second], new Set([own, plainScript]), first.length < PAST_MAX && second.length < PAST_MAX) };
}

const fill = (s: string, vars: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
/** What the board's body needs: what it covers and what was found, and where its finds go. */
export interface BodyDeps {
    readonly src: BoardSource;
    readonly memo: BoardMemo;
    /** The scripts this browser knows a gift of the reader's went to. */
    mine(): ReadonlySet<string>;
    /** What the board found changed the count: the entry counts again. */
    changed(): void;
    /** Inside the Details card (whose panel scrolls as one): the list is no scroller of its own. */
    readonly inCard?: boolean;
    /** Its words could not be fetched: nothing to show. */
    failed?(): void;
}

export interface BoardBody {
    readonly el: HTMLElement;
    /** What the page knows changed: read what is new, draw again. */
    refresh(): void;
    /** Shown no more: nothing more begins (what is under way finishes and is kept). */
    stop(): void;
}

/**
 * The board itself, without what holds it: the line that sums it up, the rows, the note, the gifts still waiting and
 * those not read. The compact panel (`openBoard`) and the Details card's second tab (`statusBar.ts`) both show it.
 * Its reads run from the moment it is made until `stop`.
 */
export function boardBody(d: BodyDeps): BoardBody {
    const { src, memo } = d;
    const lang = getLang();
    // A state the board read itself and found not taken may have changed since: read again (one read each, on open).
    // A taken gift stays taken.
    for (const [at, st] of memo.states) if (st?.kind !== 'taken') memo.states.delete(at);
    const shows = src.link.showAmount === true;
    const timed = src.link.opensAt !== undefined;
    let alive = true;
    let words: NickWords | null = null;
    /** Draws of the scripts on the board (null: no keyed hash in this browser: neutral codes). */
    const draws = new Map<string, Draw>();
    let neutral = false;
    const drawing = new Set<string>();
    /** States and histories this opening asked for, and those that failed (said "not read yet" until read again). */
    const asked = new Set<string>();
    const failed = new Set<string>();
    /** Funding transactions that could not be read this showing: their takes rank as the state says. */
    const failedFund = new Set<string>();
    const queue: { at: string; run: () => Promise<void> }[] = [];

    const sub = h('p', { class: 'rb-sub' });
    const riddle = h('p', { class: 'rb-riddle', hidden: !src.partial });
    const table = h('table', { class: 'rb-table', 'aria-label': t('board.label') });
    const note = h('p', { class: 'rb-note' }, t('board.note'));
    // Reachable by keyboard, so the rows scroll without a mouse.
    const scroll = h('div', { class: 'rb-scroll', ...(d.inCard ? {} : { tabindex: '0', role: 'region', 'aria-label': t('board.label') }) }, table, note);
    const pinTable = h('table', { class: 'rb-table' });
    const pin = h('div', { class: 'rb-pin', hidden: true }, pinTable);
    const reading = h('span', { hidden: true });
    const waitLine = h('span', { hidden: true });
    const unreadWords = h('span');
    const again = h('button', { type: 'button', class: 'rb-again' }, t('board.again'));
    const unreadLine = h('span', { class: 'rb-grp', hidden: true }, unreadWords, h('span', { 'aria-hidden': 'true' }, '·'), again);
    const foot = h('div', { class: 'rb-foot' }, reading, waitLine, unreadLine);
    const el = h('div', { class: 'rb-body' }, sub, riddle, scroll, pin, foot);


    // --- Reads, three at a time across openings (a read of a board closed a moment ago still counts), only while open.
    function pump(): void {
        while (alive && memo.busy < AT_ONCE && queue.length > 0) {
            const job = queue.shift()!;
            memo.busy++;
            void job.run().finally(() => {
                memo.busy--;
                for (const wake of [...memo.wakes]) wake();
            });
        }
    }
    memo.wakes.add(pump);
    const enqueue = (at: string, run: () => Promise<void>): void => {
        asked.add(at);
        queue.push({ at, run });
        pump();
    };
    /** Ask what the board needs and has not: states not read, then the histories of taken gifts their state does not settle. */
    const need = (): void => {
        if (!alive) return;
        for (const { i, st } of giftsNow(src, memo)) {
            const g = src.gifts[i]!;
            const at = g.place.address;
            if (asked.has(at)) continue;
            if (st === null) {
                // A gift the page reads is never read here too: its answer comes with the page's next `update`.
                if (src.pageReads?.(i) === true) continue;
                const done = (p: Promise<PackageState | null>): Promise<void> =>
                    p.then(
                        r => {
                            memo.states.set(at, r);
                            failed.delete(at);
                            asked.delete(at);
                        },
                        () => {
                            failed.add(at);
                        },
                    ).then(() => {
                        d.changed();
                        later();
                        need();
                    });
                // Already being read (by this board closed a moment ago): wait for it, without a read of its own.
                const under = memo.reading.get(at);
                if (under !== undefined) {
                    asked.add(at);
                    void done(under);
                    continue;
                }
                enqueue(at, () => {
                    const p = src.chain.read(at);
                    memo.reading.set(at, p);
                    const off = (): void => void (memo.reading.get(at) === p && memo.reading.delete(at));
                    p.then(off, off);
                    return done(p);
                });
                continue;
            }
            // A take that says where it went, and from which funding: that funding's payers, read once, tell a take back
            // to the wallet that paid from a receiver's.
            const from = st.kind === 'taken' && !timed ? st.takenBy?.from : undefined;
            if (from !== undefined && src.chain.detail !== undefined && !memo.funders.has(from) && !asked.has(`f:${from}`)) {
                const settleFund = (p: Promise<ReadonlySet<string> | null>): Promise<void> =>
                    p.then(r => {
                        if (r === null) failedFund.add(from);
                        else memo.funders.set(from, r);
                        d.changed();
                        later();
                    });
                const under = memo.funding.get(from);
                if (under !== undefined) {
                    asked.add(`f:${from}`);
                    void settleFund(under);
                } else
                    enqueue(`f:${from}`, () => {
                        const p = src.chain.detail!(from).then(
                            tx => (tx === null ? null : new Set(tx.inputs.filter(x => x !== ''))),
                            () => null,
                        );
                        memo.funding.set(from, p);
                        void p.then(() => memo.funding.get(from) === p && memo.funding.delete(from));
                        return settleFund(p);
                    });
            }
            if (st.kind !== 'taken' || giftOfState(st, timed) !== null) continue;
            const had = memo.found.get(at);
            if (had !== undefined && had !== null) continue;
            const settle = async (p: Promise<GiftTakes>): Promise<void> => {
                try {
                    const r = await p;
                    memo.found.set(at, r);
                    memo.counted.set(at, countedOf(r));
                    failed.delete(at);
                } catch {
                    if (memo.takes.get(at) === p) memo.takes.delete(at);
                    memo.found.set(at, null);
                    failed.add(at);
                }
                d.changed();
                later();
            };
            // Being read already (by this board closed a moment ago): wait for it, without a read of its own.
            const under = memo.takes.get(at);
            if (under !== undefined) {
                asked.add(at);
                void settle(under);
                continue;
            }
            enqueue(at, () => {
                const p = takesOfGift(src, g);
                memo.takes.set(at, p);
                return settle(p);
            });
        }
    };
    again.addEventListener('click', () => {
        for (const at of failed) {
            asked.delete(at);
            if (memo.found.get(at) === null) memo.found.delete(at);
        }
        failed.clear();
        // The gifts the page reads, it reads again itself (and not while its reads are under way): asked only when
        // one of them is still not read.
        if (giftsNow(src, memo).some(({ i, st }) => st === null && src.pageReads?.(i) === true && src.pageBusy?.(i) !== true)) src.reread?.();
        need();
        draw();
    });

    // --- Drawing.
    let queued = false;
    const later = (): void => {
        if (queued || !alive) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            draw();
        });
    };
    const askMeta = (id: string): void => {
        if (memo.metas.has(id) || src.chain.tokenMeta === undefined) return;
        memo.metas.set(id, null);
        src.chain.tokenMeta(id).then(
            m => {
                memo.metas.set(id, m);
                later();
            },
            () => {
                /* the column says "Token", the atoms as they are */
            },
        );
    };
    /** The token the column shows: the one most rows received; null when none did, or the link hides its amounts. */
    const mainToken = (rows: readonly Row[]): string | null => {
        if (!shows) return null;
        const count = new Map<string, number>();
        for (const r of rows) for (const tk of r.tokens) count.set(tk.tokenId, (count.get(tk.tokenId) ?? 0) + 1);
        let best: string | null = null;
        for (const [k, n] of count) if (best === null || n > count.get(best)! || (n === count.get(best)! && k < best)) best = k;
        return best;
    };

    function draw(): void {
        if (!alive || words === null) return;
        const ui: PanelWords = words.ui;
        const list = giftsNow(src, memo);
        let pending = 0;
        const gifts: GiftTakes[] = [];
        for (const { i, st } of list) {
            const at = src.gifts[i]!.place.address;
            if (st === null) {
                // The page's own read: "reading" while it is under way; failed (the page retries on its own beat), "not read yet".
                const mine = src.pageReads?.(i) !== true;
                if (mine ? failed.has(at) : src.pageBusy?.(i) !== true) gifts.push({ kind: 'unread' });
                else pending++;
                continue;
            }
            // A take whose funding is being read waits for it (one read for the whole batch, most often).
            const from = st.kind === 'taken' && !timed ? st.takenBy?.from : undefined;
            if (from !== undefined && src.chain.detail !== undefined && !memo.funders.has(from) && !failedFund.has(from)) {
                pending++;
                continue;
            }
            const plain = giftOfState(st, timed, from === undefined ? undefined : memo.funders.get(from));
            if (plain !== null) {
                gifts.push(plain);
                continue;
            }
            const f = memo.found.get(at);
            if (f !== undefined && f !== null) gifts.push(f);
            else if (failed.has(at)) gifts.push({ kind: 'unread' });
            else pending++;
        }
        const b = board(gifts);
        const wallets = walletsOf(b);
        const least = pending > 0 || b.unread > 0;
        // The rows: ranked by amount when the link shows amounts, else in the order taken; then each kind set apart.
        const ranked = shows ? b.ranked : [...b.ranked].sort(byTaken);
        const rows: { row: Row; rank: number | null }[] = ranked.map((row, i) => ({ row, rank: i + 1 }));
        for (const flag of ['unsure', 'payer', 'unverified'] as const) for (const row of b.aside.filter(r => r.flag === flag)) rows.push({ row, rank: null });

        // Names: every wallet on the board, in the order it first took a gift (the neutral codes' order).
        const scripts = [...new Set([...b.ranked, ...b.aside].sort(byTaken).map(r => r.script))];
        const missing = neutral ? [] : scripts.filter(s => !draws.has(s) && !drawing.has(s));
        if (missing.length > 0) {
            missing.forEach(s => drawing.add(s));
            void drawsOf(src.link.secret, missing).then(got => {
                missing.forEach(s => drawing.delete(s));
                if (got === null) neutral = true;
                else for (const [s, dr] of got) draws.set(s, dr);
                later();
            });
        }
        const names: Map<string, Nick> = namesOf(scripts, neutral ? null : draws, words);

        const tok = mainToken(rows.map(r => r.row));
        if (tok !== null) askMeta(tok);
        const tokLabel = (): HTMLElement => {
            const el = h('span');
            const tick = tok === null ? undefined : memo.metas.get(tok)?.ticker;
            // A token's own words are a stranger's text: short, and never one that reads like money.
            if (tick !== undefined && tick.trim() !== '' && !looksLikeXec(tick, true)) setUserText(el, [...tick].slice(0, 8).join(''));
            else el.textContent = t('board.col.token');
            return el;
        };
        const tokenText = (r: Row): string => {
            const a = tok === null ? undefined : r.tokens.find(z => z.tokenId === tok)?.atoms;
            return a === undefined ? '' : formatAtoms(a, memo.metas.get(tok!)?.decimals ?? 0, lang);
        };
        const cols = 3 + (shows ? 1 : 0) + (tok !== null ? 1 : 0);
        table.dataset.amt = shows ? 'yes' : 'no';
        table.dataset.tok = tok === null ? 'no' : 'yes';
        pinTable.dataset.amt = table.dataset.amt;
        pinTable.dataset.tok = table.dataset.tok;

        const mine = d.mine();
        const rowEl = ({ row, rank }: { row: Row; rank: number | null }, n: number): HTMLTableRowElement => {
            const nick = names.get(row.script);
            const who = h('span', { class: 'rb-who' });
            if (nick === undefined) who.append(h('span', { class: 'rb-nm rb-wait' }, '…'));
            else {
                if (nick.emoji !== '') who.append(h('span', { class: 'rb-emo', 'aria-hidden': 'true' }, nick.emoji));
                who.append(h('span', { class: 'rb-nm' }, nick.name, nick.n === undefined ? null : h('span', { class: 'rb-dup' }, ` ${nick.n}`)));
            }
            const you = mine.has(row.script);
            if (you) who.append(h('span', { class: 'rb-you' }, ui.you));
            return h(
                'tr',
                { 'data-n': String(n), ...(row.gifts > 1 ? { 'data-many': 'yes' } : {}), ...(rank !== null && rank <= 3 ? { 'data-top': 'yes' } : {}), ...(you ? { 'data-you': 'yes' } : {}) },
                h('td', { class: 'rb-r' }, rank === null ? '' : String(rank)),
                h('th', { scope: 'row', class: 'rb-w' }, who),
                h('td', { class: 'rb-n' }, String(row.gifts)),
                shows ? h('td', { class: 'rb-x' }, formatXec(row.sats, lang)) : null,
                tok !== null ? h('td', { class: 'rb-t' }, tokenText(row)) : null,
            );
        };
        const head = (): HTMLTableSectionElement =>
            h(
                'thead',
                null,
                h(
                    'tr',
                    null,
                    h('th', { scope: 'col', class: 'rb-r' }, h('span', { 'aria-hidden': 'true' }, '#'), h('span', { class: 'sr-only' }, t('board.col.rank'))),
                    h('th', { scope: 'col', class: 'rb-w' }, ui.col),
                    // The figures' labels stand over their column without widening it: a long word ("Geschenke") must not squeeze the names.
                    h('th', { scope: 'col', class: 'rb-n' }, h('span', { class: 'rb-hl' }, t('board.col.gifts'))),
                    shows ? h('th', { scope: 'col', class: 'rb-x' }, h('span', { class: 'rb-hl' }, 'XEC')) : null,
                    tok !== null ? h('th', { scope: 'col', class: 'rb-t' }, h('span', { class: 'rb-hl' }, tokLabel())) : null,
                ),
            );
        const bodies: HTMLTableSectionElement[] = [h('tbody', null)];
        let lastFlag: Row['flag'] | undefined;
        rows.forEach((r, n) => {
            if (r.row.flag !== undefined && r.row.flag !== lastFlag) {
                lastFlag = r.row.flag;
                bodies.push(h('tbody', { class: 'rb-aside' }, h('tr', null, h('th', { scope: 'colgroup', colspan: String(cols), class: 'rb-asidehead' }, t(ASIDE[r.row.flag])))));
            }
            bodies.at(-1)!.append(rowEl(r, n));
        });
        table.replaceChildren(head(), ...bodies.filter(x => x.childElementCount > 0));
        table.hidden = rows.length === 0;

        // The reader's own row, pinned: the first of theirs on the board.
        const own = rows.find(r => mine.has(r.row.script));
        pin.hidden = own === undefined;
        pinTable.setAttribute('aria-label', ui.you);
        pinTable.replaceChildren(...(own === undefined ? [] : [h('tbody', null, rowEl(own, rows.indexOf(own)))]));

        const total = list.length;
        const facts = [
            fill(ui.taken, { k: b.taken, n: total }),
            ...(wallets === 0 && !least ? [] : [wallets === 1 && !least ? ui.one : fill(least ? ui.least : ui.many, { n: wallets })]),
            ...(rows.length > 1 ? [shows ? ui.big : ui.order] : []),
        ];
        sub.replaceChildren(h('b', null, facts[0]!), ...facts.slice(1).flatMap(f => [' · ', f]));
        riddle.textContent = src.partial ? ui.riddle : '';
        reading.hidden = pending === 0;
        reading.textContent = pending === 0 ? '' : ui.reading;
        waitLine.hidden = b.waiting === 0;
        waitLine.textContent = b.waiting === 1 ? t('board.waiting.one') : t('board.waiting', { n: b.waiting });
        unreadLine.hidden = b.unread === 0;
        unreadWords.textContent = t('board.unread', { n: b.unread });
    }

    void wordsFor(lang).then(
        w => {
            words = w;
            draw();
        },
        () => {
            stop();
            d.failed?.();
        },
    );
    need();
    /** Nothing more is read: what is under way finishes and is kept; what waited is dropped. */
    function stop(): void {
        if (!alive) return;
        alive = false;
        queue.length = 0;
        memo.wakes.delete(pump);
    }
    return {
        el,
        refresh: () => {
            need();
            later();
        },
        stop,
    };
}

let panels = 0;

/** Open the board over the page, in its compact panel. */
export function openBoard(d: PanelDeps): OpenBoard {
    const body = boardBody({ src: d.src, memo: d.memo, mine: d.mine, changed: d.changed, failed: () => close(false) });
    const id = `rb-${++panels}`;
    const title = h('h2', { class: 'rb-title', id: `${id}-t` }, t('rboard.entry'));
    const x = h(
        'button',
        { type: 'button', class: 'rb-close', 'aria-label': t('app.inapp.close') },
        svg('svg', { width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M3 3l8 8M11 3l-8 8' })),
    );
    const grab = h('div', { class: 'rb-grab', 'aria-hidden': 'true' });
    const top = h('div', { class: 'rb-top' }, title, x);
    const sheet = h('div', { class: 'rb-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${id}-t` }, grab, top, body.el);
    const scrim = h('div', { class: 'rb-scrim' });
    document.body.append(scrim, sheet);
    // The page behind stays still while the panel is open.
    document.documentElement.classList.add('rb-lock');
    // --- Closing, and the focus kept inside.
    const focusables = (): HTMLElement[] => [...sheet.querySelectorAll<HTMLElement>('button, [tabindex="0"]')].filter(b => !b.hidden && !b.closest('[hidden]') && !(b as HTMLButtonElement).disabled);
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close(true);
            return;
        }
        if (e.key !== 'Tab') return;
        const f = focusables();
        if (f.length === 0) return;
        const at = f.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && at <= 0) {
            e.preventDefault();
            f.at(-1)!.focus();
        } else if (!e.shiftKey && (at === f.length - 1 || at < 0)) {
            e.preventDefault();
            f[0]!.focus();
        }
    };
    // Focus that leaves the panel some other way (a screen reader's own move) is brought back.
    const onFocus = (e: FocusEvent): void => {
        if (e.target instanceof Node && !sheet.contains(e.target)) x.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus);
    scrim.addEventListener('click', () => close(true));
    x.addEventListener('click', () => close(true));

    // A drag down, from the handle or the title row: followed by the panel; far enough, or quick enough, it closes.
    let drag: { y: number; t: number; id: number } | null = null;
    let dy = 0;
    const onDown = (e: PointerEvent): void => {
        if (e.button !== 0 || (e.target instanceof Element && e.target.closest('button'))) return;
        drag = { y: e.clientY, t: performance.now(), id: e.pointerId };
        dy = 0;
        sheet.dataset.drag = 'yes';
        try {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
            /* no capture: the moves still come while over it */
        }
    };
    const onMove = (e: PointerEvent): void => {
        if (drag === null || e.pointerId !== drag.id) return;
        dy = Math.max(0, e.clientY - drag.y);
        sheet.style.setProperty('--rb-drag', `${dy}px`);
    };
    const onUp = (e: PointerEvent): void => {
        if (drag === null || e.pointerId !== drag.id) return;
        const fast = dy / Math.max(1, performance.now() - drag.t) > 0.6 && dy > DRAG_CLOSE / 3;
        drag = null;
        delete sheet.dataset.drag;
        if (dy >= DRAG_CLOSE || fast) return close(true);
        dy = 0;
        sheet.style.setProperty('--rb-drag', '0px');
    };
    for (const el of [grab, top]) {
        el.addEventListener('pointerdown', onDown);
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', onUp);
        el.addEventListener('pointercancel', onUp);
    }

    let open = true;
    function close(restore: boolean): void {
        if (!open) return;
        open = false;
        body.stop();
        document.documentElement.classList.remove('rb-lock');
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('focusin', onFocus);
        scrim.remove();
        sheet.remove();
        d.closed();
        if (!restore) return;
        const back = d.opener.isConnected ? d.opener : (d.fallback?.() ?? null);
        back?.focus({ preventScroll: true });
    }


    x.focus({ preventScroll: true });
    return {
        refresh: body.refresh,
        close,
    };
}
