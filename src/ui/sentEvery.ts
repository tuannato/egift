import { boardAll, fundersOf } from '../core/boardAll';
import type { AllBatch, AllBoard, AllGroup } from '../core/boardAll';
import { tokenOnly } from '../core/limits';
import { formatXec } from '../core/money';
import { giftOfState } from '../core/receivers';
import type { GiftTakes } from '../core/receivers';
import type { PackageState, TxDetail } from '../core/types';
import { getLang, t } from '../i18n';
import type { Key } from '../i18n';
import { h, svg } from './dom';
import { BOARD_FIRST_ROWS, fillTable, payersOfFound, takesOfGift } from './sentBoard';
import type { TableLine } from './sentBoard';
import { fmtClock } from './timedText';
import type { SentSnap } from './screens/home';

/*
 * The summary of every batch on "Gifts sent" (page 1, two batches or more): how many of the gifts were taken home and
 * what is still in the packages, over every batch this browser remembers, and, unfolded, one board of the wallets that
 * received them across the batches. Its own file, fetched with the card; the board of one batch's rows and reads are
 * shared with it (`sentBoard.ts`), the rules behind it are `core/boardAll.ts`.
 *
 * Reads, the cheap way. Folded, it reads the states of the newest gifts (`EVERY_STEP`), once in the page's life: what
 * the cards read already is not asked again (`snap`, kept by the page, and the cards' own caches), and what it reads
 * waits behind the cards' reads (the later lane, `readQueue.ts`). Unfolded, it reads what the states do not say: the
 * fundings a take names (`takenBy.from`), then the histories of the gifts whose state does not say where they went.
 * Coming back to the list, or a change of language, asks nothing again; "Read again" asks again what may have changed
 * (a gift not taken) and what could not be read. Older gifts are read on a press, as many again each time. Nothing is
 * stored.
 */

/** How many of the newest gifts the summary reads at first, and how many more at each press. */
export const EVERY_STEP = 100;
/** The rows the board shows more at each press of "Show more". */
const MORE_ROWS = 20;

/** A gift of a batch, as the summary reads it. */
export interface EveryGift {
    readonly address: string;
    /** A timed gift: the time before which nobody can take it, unix seconds. */
    readonly opensAt?: number;
    /** Its batch (`batchOf` in `screens/home.ts`). */
    readonly batch: string;
    /** That batch was made with a guard (`Sent.rule`): the most of its gifts one network can be handed (`netMost`). */
    readonly most?: number;
}

export interface EveryDeps {
    /** Every gift of a batch this browser remembers, the newest first. */
    readonly gifts: readonly EveryGift[];
    /** How many batches they were made in. */
    readonly batches: number;
    /** The big links this browser remembers, and their gifts: none of their places is kept, so none is counted. */
    readonly bigs: { readonly links: number; readonly gifts: number };
    /** What the page read, kept while it is loaded (`screens/home.ts`). */
    readonly snap: SentSnap;
    /** A gift's state, behind the cards' reads; `fresh` asks again what the page read before. */
    state(address: string, fresh: boolean): Promise<PackageState>;
    /** The history of one of a gift's places, behind the cards' reads. */
    past(gift: string, place: string): Promise<readonly TxDetail[]>;
    /** The input scripts of a funding, behind the cards' reads; null when it could not be read. Missing when the chain cannot say. */
    funding?(txid: string): Promise<ReadonlySet<string> | null>;
    /** What was found of each taken gift's takes, by address, shared with the batches' boards. */
    readonly takes: Map<string, Promise<GiftTakes>>;
    /** The card is still on the page: once it is not, nothing is read or drawn for it. */
    alive(): boolean;
}

const HEAD: Record<AllGroup, Key> = { unsure: 'board.aside.unsure', funder: 'board.aside.funder', unverified: 'board.aside.unverified', pooled: 'board.aside.sweep' };
const gone = (e: unknown): boolean => e instanceof Error && e.name === 'CardGone';

/** Fill the summary's card (`card` holds its label and its title): its figures, the board it unfolds, what is read. */
export function sentEvery(card: HTMLElement, deps: EveryDeps): void {
    const lang = getLang();
    const { snap } = deps;
    // Once in the page's life: the newest gifts, up to the step.
    if (snap.window === 0) snap.window = EVERY_STEP;
    const id = card.getAttribute('aria-labelledby') ?? 'sent-every';

    const holds = h('p', { class: 'kept-line sent-total', hidden: true });
    const takenWords = h('span', { class: 'sent-every-taken' }, t('sent.group.reading'));
    const walletWords = h('span', { class: 'sent-sum-more' }, '');
    const sumBtn = h(
        'button',
        { type: 'button', class: 'sent-sum', 'aria-expanded': 'false', 'aria-controls': `${id}-board` },
        h('span', { class: 'sent-sum-text' }, takenWords, walletWords),
        svg('svg', { viewBox: '0 0 12 12', width: 12, height: 12, class: 'sent-sum-chev', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M2.5 4.5 6 8l3.5-3.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })),
    );
    /** Said to a screen reader when a reading begins and when it ends: outside the button, so its name stays still. */
    const live = h('p', { class: 'sr-only', role: 'status' });
    const fill = h('span', { class: 'sent-every-fill' });
    const reading = h('div', { class: 'sent-every-reading', hidden: true }, h('div', { class: 'sent-every-bar', 'aria-hidden': 'true' }, fill), h('p', { class: 'note' }, ''));
    const newest = h('span', null, '');
    const older = h('button', { type: 'button', class: 'sent-every-link' }, '');
    const moreLine = h('p', { class: 'note sent-every-more', hidden: true }, newest, h('span', { 'aria-hidden': 'true' }, '·'), older);
    const big = h('p', { class: 'note sent-every-big', hidden: deps.bigs.links === 0 }, deps.bigs.links === 1 ? t('sent.every.big.one', { m: deps.bigs.gifts }) : t('sent.every.big', { n: deps.bigs.links, m: deps.bigs.gifts }));

    // The board, folded under the button.
    const legendId = `${id}-legend`;
    const table = h('table', { class: 'board-table board-all', 'aria-label': t('board.label.all') });
    const more = h('button', { type: 'button', class: 'board-more', hidden: true });
    const legend = h('p', { class: 'board-note', id: legendId, hidden: true }, t('board.legend.many'));
    const tokNote = h('p', { class: 'board-note', hidden: true }, t('board.tok.xec'));
    const waitLine = h('span', null, '');
    const timedLine = h('span', null, '');
    const unfundedLine = h('span', null, '');
    const panel = h('div', { class: 'sent-board', id: `${id}-board`, hidden: true }, h('p', { class: 'board-note board-note-top' }, t('board.note')), table, more, legend, tokNote, h('div', { class: 'board-foot' }, waitLine, timedLine, unfundedLine));

    const remembers = h('span', { class: 'sent-every-remembers' }, '');
    const readAt = h('span', null, '');
    const unread = h('span', null, '');
    const again = h('button', { type: 'button', class: 'sent-every-link' }, t('board.again'));
    const dot = (): HTMLElement => h('span', { class: 'sent-every-dot', 'aria-hidden': 'true' }, '·');
    const foot = h('p', { class: 'note sent-every-foot' }, remembers, dot(), readAt, dot(), unread, dot(), again);
    card.append(holds, sumBtn, live, reading, moreLine, big, panel, foot);

    /** The gifts the figures are over: the newest, up to what was read so far. */
    const inView = (): readonly EveryGift[] => deps.gifts.slice(0, snap.window);
    /** A reading of states under way: how many it asks, how many came back. */
    let busy: { asked: number; done: number } | null = null;
    /** Asked for while a reading was under way: done once it ends. */
    let next: 'more' | 'again' | null = null;
    let open = false;
    /** The board was opened: what it needs is read, and the wallets are counted. */
    let started = false;
    /** Rows of the board shown. */
    let shown = BOARD_FIRST_ROWS;
    /** Fundings and histories being read for the board. */
    const asking = new Set<string>();
    const keys = new WeakMap<Element, string>();
    let saidLive = '';

    /** The funding a gift's state names, when the board would read it. */
    const fromOf = (g: EveryGift, st: PackageState): string | undefined => (st.kind === 'taken' && g.opensAt === undefined && deps.funding !== undefined ? st.takenBy?.from : undefined);

    /** What the board knows of one gift right now; `pending` while what it needs is not read yet. */
    const now = (g: EveryGift): GiftTakes | 'pending' => {
        const st = snap.states.get(g.address);
        if (st === undefined) return snap.failed.has(g.address) ? { kind: 'unread' } : 'pending';
        const timed = g.opensAt !== undefined;
        // A timed gift never paid at its lock place: nothing there ever named its key.
        if (timed && st.kind === 'empty') return { kind: 'waiting' };
        const from = fromOf(g, st);
        if (from !== undefined) {
            const payers = snap.fundings.get(from);
            // A take whose own funding could not be read cannot be told from one back to the wallet that paid.
            if (payers === undefined) return snap.failed.has(`f:${from}`) ? { kind: 'unread' } : 'pending';
            return giftOfState(st, timed, payers)!;
        }
        const plain = giftOfState(st, timed);
        if (plain !== null) return plain;
        return snap.takes.get(g.address) ?? (snap.failed.has(`p:${g.address}`) ? { kind: 'unread' } : 'pending');
    };

    /**
     * The board of every batch over the gifts in view, as far as it is read; with what is pending, and whether a read
     * that failed could change who counts: a funding (its wallet may be one that paid), or a history of a guarded batch
     * (its take may be one of gifts taken together, and its payers are fundings too).
     */
    function boardNow(): { b: AllBoard; pending: number; blind: boolean } {
        const batches = new Map<string, { most?: number; gifts: GiftTakes[] }>();
        const fundings: ReadonlySet<string>[] = [];
        let pending = 0;
        let blind = false;
        for (const g of inView()) {
            const st = snap.states.get(g.address);
            const from = st === undefined ? undefined : fromOf(g, st);
            if (from !== undefined) {
                const f = snap.fundings.get(from);
                if (f !== undefined) fundings.push(f);
                else if (snap.failed.has(`f:${from}`)) blind = true;
            }
            if (g.most !== undefined && snap.failed.has(`p:${g.address}`)) blind = true;
            const found = snap.takes.get(g.address);
            const paid = found === undefined ? undefined : payersOfFound(found);
            if (paid !== undefined) fundings.push(paid);
            const x = now(g);
            if (x === 'pending') {
                pending++;
                continue;
            }
            const batch = batches.get(g.batch) ?? { most: g.most, gifts: [] };
            batch.gifts.push(x);
            batches.set(g.batch, batch);
        }
        return { b: boardAll([...batches.values()] as AllBatch[], fundersOf(fundings)), pending, blind };
    }

    function draw(): void {
        if (!deps.alive()) return;
        const gifts = inView();
        let taken = 0;
        let read = 0;
        let failed = 0;
        let sum = 0n;
        let anyThere = false;
        let timed = 0;
        let unfunded = 0;
        const nowSec = Date.now() / 1000;
        for (const g of gifts) {
            const st = snap.states.get(g.address);
            if (st === undefined) {
                if (snap.failed.has(g.address)) failed++;
                continue;
            }
            read++;
            if (st.kind === 'taken') taken++;
            // What a gift of a token holds in XEC is no gift of XEC: counted as the cards count it.
            if (st.kind === 'funded' && !tokenOnly(st)) {
                sum += st.xecSats;
                anyThere = true;
            }
            if (g.opensAt !== undefined && st.kind === 'funded' && g.opensAt > nowSec) timed++;
            if (g.opensAt === undefined && st.kind === 'empty') unfunded++;
        }
        // "At least" until every gift in view is read.
        const all = read === gifts.length;
        takenWords.textContent = read === 0 && busy !== null ? t('sent.group.reading') : t(all ? 'sent.sum.taken' : 'sent.sum.taken.least', { k: taken, n: gifts.length });
        const left = deps.gifts.length - gifts.length;
        holds.hidden = !anyThere;
        // What is still there is "at least" while older gifts are not read either.
        if (anyThere) holds.textContent = t(all && left <= 0 ? 'sent.group.holds' : 'sent.group.holds.least', { amount: formatXec(sum, lang) });
        reading.hidden = busy === null;
        if (busy !== null) {
            reading.lastElementChild!.textContent = t('sent.every.reading', { k: busy.done, n: busy.asked });
            fill.style.setProperty('--done', String(busy.asked === 0 ? 0 : busy.done / busy.asked));
        }
        moreLine.hidden = left <= 0;
        newest.textContent = t('sent.every.newest', { n: gifts.length });
        older.textContent = t('sent.every.older', { n: Math.min(EVERY_STEP, left) });

        // The wallets: folded, a promise; opened, what is being read, then what is known for sure.
        const { b, pending, blind } = boardNow();
        const parts: { text: string; key: boolean }[] = [];
        if (!started) {
            if (taken > 0) parts.push({ text: t('board.later'), key: false });
        } else if (pending > 0) {
            if (taken > 0) parts.push({ text: t('board.reading'), key: false });
        } else if (!blind && b.wallets > 0) {
            // A wallet counted may be one that paid, or the taker of gifts taken together: while what would tell could
            // not be read, no count is said.
            const least = b.unread > 0;
            parts.push({ text: b.wallets === 1 ? t(least ? 'board.wallets.least.one' : 'board.wallets.one') : t(least ? 'board.wallets.least' : 'board.wallets', { n: b.wallets }), key: false });
            if (b.fair > 0) parts.push({ text: b.fair === 1 ? t(least ? 'board.fair.least.one' : 'board.fair.one') : t(least ? 'board.fair.least' : 'board.fair', { n: b.fair }), key: true });
        }
        walletWords.replaceChildren(...parts.flatMap(p => [' · ', p.key ? h('span', { class: 'sent-sum-key' }, p.text) : p.text]));
        // The board's whole summary is said once it is read, not at every answer.
        const whole = (sumBtn.textContent ?? '').trim();
        if (started && pending === 0 && busy === null && whole !== saidLive) {
            saidLive = whole;
            live.textContent = whole;
        }

        const unreadNow = started ? b.unread : failed;
        remembers.textContent = t('sent.every.remembers', { n: gifts.length });
        readAt.hidden = snap.readAt === null;
        if (snap.readAt !== null) readAt.textContent = t('sent.every.readAt', { time: fmtClock(Math.floor(snap.readAt / 1000)) });
        unread.hidden = unreadNow === 0;
        unread.textContent = t('board.unread', { n: unreadNow });
        // The dots stand between what is shown.
        let before = false;
        for (const x of [...foot.children] as HTMLElement[]) {
            if (x.classList.contains('sent-every-dot')) continue;
            const d = x.previousElementSibling as HTMLElement | null;
            if (d?.classList.contains('sent-every-dot')) d.hidden = !before || x.hidden;
            if (!x.hidden) before = true;
        }
        if (open) drawBoard(b, b.waiting - timed - unfunded, timed, unfunded);
    }

    /** The table: ranked rows first, numbered; then each kind of row set apart under its own head; in one cut. */
    function drawBoard(b: AllBoard, waiting: number, timed: number, unfunded: number): void {
        const rows = [...b.ranked.map((row, i) => ({ row, rank: i + 1 as number | null })), ...b.aside.map(row => ({ row, rank: null }))];
        const head = h(
            'thead',
            null,
            h(
                'tr',
                null,
                h('th', { scope: 'col', class: 'board-r' }, h('span', { 'aria-hidden': 'true' }, '#'), h('span', { class: 'sr-only' }, t('board.col.rank'))),
                h('th', { scope: 'col', class: 'board-w' }, t('board.col.wallet')),
                h('th', { scope: 'col', class: 'board-b' }, h('span', { class: 'board-hl' }, h('span', { 'aria-hidden': 'true' }, t('board.col.batches')), h('span', { class: 'sr-only' }, t('board.col.batches.sr')))),
                h('th', { scope: 'col', class: 'board-n' }, h('span', { class: 'board-hl' }, t('board.col.gifts'))),
                h('th', { scope: 'col', class: 'board-x' }, h('span', { class: 'board-hl' }, 'XEC')),
            ),
        );
        const lines: TableLine[] = rows.map(({ row, rank }) => ({
            script: row.script,
            rank,
            ...(row.group === undefined ? {} : { head: t(HEAD[row.group]) }),
            many: row.many,
            cells: () => [
                h('td', { class: 'board-b' }, String(row.batches)),
                h('td', { class: 'board-n' }, String(row.gifts), row.many ? h('span', { class: 'sr-only' }, ` (${t('board.many.sr')})`) : null),
                // Whole XEC, rounded down: the short wallet ids keep their room on a narrow screen.
                h('td', { class: 'board-x' }, formatXec((row.sats / 100n) * 100n, lang)),
            ],
        }));
        fillTable(table, head, lines, shown, 5, keys);
        more.hidden = shown >= rows.length;
        more.textContent = t('sent.group.more', { n: Math.min(MORE_ROWS, rows.length - shown) });
        legend.hidden = !rows.some(x => x.row.many);
        // The legend describes the table only while a figure stands out.
        if (legend.hidden) table.removeAttribute('aria-describedby');
        else table.setAttribute('aria-describedby', legendId);
        tokNote.hidden = !rows.some(x => x.row.tokens.length > 0);
        for (const [el, n, one, many] of [
            [waitLine, waiting, 'board.waiting.one', 'board.waiting'],
            [timedLine, timed, 'board.timed.one', 'board.timed'],
            [unfundedLine, unfunded, 'board.unfunded.one', 'board.unfunded'],
        ] as const) {
            el.hidden = n <= 0;
            el.textContent = n === 1 ? t(one) : t(many, { n });
        }
    }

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

    /**
     * Read what the board needs and nobody read: the fundings the states name, then the histories of the gifts whose
     * state does not say where they went. Not again what failed: that waits for "Read again".
     */
    function readBoard(): void {
        if (!started || !deps.alive()) return;
        const gifts = inView();
        for (const g of gifts) {
            const st = snap.states.get(g.address);
            const from = st === undefined ? undefined : fromOf(g, st);
            if (from === undefined || snap.fundings.has(from) || snap.failed.has(`f:${from}`) || asking.has(`f:${from}`)) continue;
            asking.add(`f:${from}`);
            deps.funding!(from).then(
                r => {
                    asking.delete(`f:${from}`);
                    if (r === null) snap.failed.add(`f:${from}`);
                    later();
                },
                (e: unknown) => {
                    asking.delete(`f:${from}`);
                    if (!gone(e)) snap.failed.add(`f:${from}`);
                    later();
                },
            );
        }
        for (const g of gifts) {
            const x = now(g);
            const st = snap.states.get(g.address);
            if (x !== 'pending' || st === undefined || fromOf(g, st) !== undefined || asking.has(g.address)) continue;
            asking.add(g.address);
            let p = deps.takes.get(g.address);
            if (p === undefined) {
                const mine = takesOfGift({ address: g.address, timed: g.opensAt !== undefined }, { past: place => deps.past(g.address, place) });
                deps.takes.set(g.address, mine);
                // A failure is not kept: "Read again" asks afresh.
                mine.catch(() => {
                    if (deps.takes.get(g.address) === mine) deps.takes.delete(g.address);
                });
                p = mine;
            }
            // Kept only while this card is on the page: a gift forgotten meanwhile is not kept again (the next card finds
            // the reading in `deps.takes`).
            p.then(
                r => {
                    asking.delete(g.address);
                    if (!deps.alive()) return;
                    snap.takes.set(g.address, r);
                    snap.failed.delete(`p:${g.address}`);
                    later();
                },
                (e: unknown) => {
                    asking.delete(g.address);
                    if (deps.alive() && !gone(e)) snap.failed.add(`p:${g.address}`);
                    later();
                },
            );
        }
    }

    /**
     * Read the states the summary needs: those of the gifts in view that nothing read yet and that did not fail; with
     * `againToo`, also those that could have changed (not taken) and those that failed. One reading at a time.
     */
    function readStates(againToo: boolean): void {
        if (!deps.alive()) return;
        if (busy !== null) {
            if (next !== 'again') next = againToo ? 'again' : 'more';
            return;
        }
        if (againToo) for (const g of inView()) for (const k of [`p:${g.address}`, ...[snap.states.get(g.address)?.takenBy?.from].filter(x => x !== undefined).map(x => `f:${x}`)]) snap.failed.delete(k);
        const asks = inView().filter(g => {
            const st = snap.states.get(g.address);
            if (againToo) return st === undefined || st.kind !== 'taken' || snap.failed.has(g.address);
            return st === undefined && !snap.failed.has(g.address);
        });
        if (asks.length === 0) {
            snap.readAt ??= Date.now();
            draw();
            readBoard();
            return;
        }
        const mine = { asked: asks.length, done: 0 };
        busy = mine;
        // Said as it begins: what was said before is said again once it is done, changed or not.
        saidLive = '';
        live.textContent = t('sent.every.reading', { k: 0, n: asks.length });
        draw();
        let off = false;
        void Promise.all(
            asks.map(g =>
                deps.state(g.address, againToo).then(
                    () => {
                        mine.done++;
                        draw();
                        readBoard();
                    },
                    (e: unknown) => {
                        // Called off: the card is not on the page any more. It reads again when it is.
                        if (gone(e)) {
                            off = true;
                            return;
                        }
                        snap.failed.add(g.address);
                        mine.done++;
                        draw();
                    },
                ),
            ),
        ).then(() => {
            if (busy === mine) busy = null;
            if (off || !deps.alive()) return;
            snap.readAt = Date.now();
            draw();
            readBoard();
            if (!started) live.textContent = [takenWords.textContent, holds.hidden ? '' : holds.textContent].filter(x => x !== '').join('. ');
            const then = next;
            next = null;
            if (then !== null) readStates(then === 'again');
        });
    }

    sumBtn.addEventListener('click', () => {
        open = !open;
        sumBtn.setAttribute('aria-expanded', String(open));
        panel.hidden = !open;
        if (open && !started) {
            started = true;
            readBoard();
        }
        draw();
    });
    more.addEventListener('click', () => {
        const from = shown;
        shown += MORE_ROWS;
        draw();
        // The keyboard goes on where the press was: the first row that was out of sight.
        (table.querySelectorAll<HTMLElement>('tbody tr[data-n]')[from] ?? table).focus?.({ preventScroll: true });
    });
    again.addEventListener('click', () => readStates(true));
    older.addEventListener('click', () => {
        snap.window = Math.min(deps.gifts.length, snap.window + EVERY_STEP);
        draw();
        // Nothing older left: the keyboard goes on to the figures it changed.
        if (moreLine.hidden) sumBtn.focus({ preventScroll: true });
        readStates(false);
    });
    draw();
    readStates(false);
}
