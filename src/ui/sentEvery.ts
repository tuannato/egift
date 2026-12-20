import { formatXec } from '../core/money';
import type { PackageState } from '../core/types';
import { getLang, t } from '../i18n';
import { h } from './dom';
import { fmtClock } from './timedText';
import type { SentSnap } from './screens/home';

/*
 * The summary of every batch on "Gifts sent" (page 1, two batches or more): how many of the gifts were taken home and
 * what is still in the packages, over every batch this browser remembers. Its own file, fetched with the card.
 *
 * Reads, the cheap way. It reads the states of the newest gifts (`EVERY_STEP`), once in the page's life: what the
 * cards read already is not asked again (`snap`, kept by the page, and the cards' own cache), and what it reads waits
 * behind the cards' reads (the later lane, `readQueue.ts`). Coming back to the list, or a change of language, asks
 * nothing again; "Read again" asks again what may have changed (a gift not taken) and what could not be read. Older
 * gifts are read on a press, as many again each time. Nothing is stored.
 */

/** How many of the newest gifts the summary reads at first, and how many more at each press. */
export const EVERY_STEP = 100;

/** A gift of a batch, as the summary reads it. */
export interface EveryGift {
    readonly address: string;
    /** Made with a token only: what it still holds in XEC is not counted. */
    readonly tokenOnly: boolean;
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
    /** The card is still on the page: once it is not, nothing is read or drawn for it. */
    alive(): boolean;
}

/** Fill the summary's card (`card` holds its label and its title): its figures, what is read, and the way to read more. */
export function sentEvery(card: HTMLElement, deps: EveryDeps): void {
    const lang = getLang();
    const { snap } = deps;
    // Once in the page's life: the newest gifts, up to the step.
    if (snap.window === 0) snap.window = EVERY_STEP;

    const holds = h('p', { class: 'kept-line sent-total', hidden: true });
    const takenLine = h('p', { class: 'kept-line sent-every-taken', tabindex: '-1' }, t('sent.group.reading'));
    /** Said to a screen reader when a reading begins and when it ends. */
    const live = h('p', { class: 'sr-only', role: 'status' });
    const fill = h('span', { class: 'sent-every-fill' });
    const bar = h('div', { class: 'sent-every-bar', 'aria-hidden': 'true' }, fill);
    const progress = h('p', { class: 'note sent-every-progress' }, '');
    const reading = h('div', { class: 'sent-every-reading', hidden: true }, bar, progress);
    const newest = h('span', null, '');
    const older = h('button', { type: 'button', class: 'sent-every-link' }, '');
    const moreLine = h('p', { class: 'note sent-every-more', hidden: true }, newest, h('span', { 'aria-hidden': 'true' }, ' · '), older);
    const big = h('p', { class: 'note sent-every-big', hidden: deps.bigs.links === 0 }, deps.bigs.links === 1 ? t('sent.every.big.one', { m: deps.bigs.gifts }) : t('sent.every.big', { n: deps.bigs.links, m: deps.bigs.gifts }));
    const remembers = h('span', { class: 'sent-every-remembers' }, '');
    const readAt = h('span', null, '');
    const unread = h('span', null, '');
    const again = h('button', { type: 'button', class: 'sent-every-link' }, t('board.again'));
    const dot = (): HTMLElement => h('span', { class: 'sent-every-dot', 'aria-hidden': 'true' }, '·');
    const foot = h('p', { class: 'note sent-every-foot' }, remembers, dot(), readAt, dot(), unread, dot(), again);
    card.append(holds, takenLine, live, reading, moreLine, big, foot);

    /** The gifts the figures are over: the newest, up to what was read so far. */
    const inView = (): readonly EveryGift[] => deps.gifts.slice(0, snap.window);
    /** A reading under way: how many it asks, how many came back. */
    let busy: { asked: number; done: number } | null = null;
    /** Asked for while a reading was under way: done once it ends. */
    let next: 'more' | 'again' | null = null;

    function draw(): void {
        if (!deps.alive()) return;
        const gifts = inView();
        let taken = 0;
        let read = 0;
        let failed = 0;
        let sum = 0n;
        let anyThere = false;
        for (const g of gifts) {
            const st = snap.states.get(g.address);
            if (st === undefined) {
                if (snap.failed.has(g.address)) failed++;
                continue;
            }
            read++;
            if (st.kind === 'taken') taken++;
            if (st.kind === 'funded' && !g.tokenOnly) {
                sum += st.xecSats;
                anyThere = true;
            }
        }
        // "At least" until every gift in view is read.
        const all = read === gifts.length;
        takenLine.textContent = read === 0 && busy !== null ? t('sent.group.reading') : t(all ? 'sent.sum.taken' : 'sent.sum.taken.least', { k: taken, n: gifts.length });
        holds.hidden = !anyThere;
        if (anyThere) holds.textContent = t(all ? 'sent.group.holds' : 'sent.group.holds.least', { amount: formatXec(sum, lang) });
        reading.hidden = busy === null;
        if (busy !== null) {
            progress.textContent = t('sent.every.reading', { k: busy.done, n: busy.asked });
            fill.style.setProperty('--fill', String(busy.asked === 0 ? 0 : busy.done / busy.asked));
        }
        const left = deps.gifts.length - gifts.length;
        moreLine.hidden = left <= 0;
        newest.textContent = t('sent.every.newest', { n: gifts.length });
        older.textContent = t('sent.every.older', { n: Math.min(EVERY_STEP, left) });
        remembers.textContent = t('sent.every.remembers', { n: gifts.length });
        readAt.hidden = snap.readAt === null;
        if (snap.readAt !== null) readAt.textContent = t('sent.every.readAt', { time: fmtClock(Math.floor(snap.readAt / 1000)) });
        unread.hidden = failed === 0;
        unread.textContent = t('board.unread', { n: failed });
        // The dots stand between what is shown.
        let before = false;
        for (const x of [...foot.children] as HTMLElement[]) {
            if (x.classList.contains('sent-every-dot')) continue;
            const dotBefore = x.previousElementSibling as HTMLElement | null;
            if (dotBefore?.classList.contains('sent-every-dot')) dotBefore.hidden = !before || x.hidden;
            if (!x.hidden) before = true;
        }
    }

    /**
     * Read the states the summary needs: those of the gifts in view that nothing read yet and that did not fail; with
     * `again`, also those that could have changed (not taken) and those that failed. One reading at a time.
     */
    function readStates(againToo: boolean): void {
        if (!deps.alive()) return;
        if (busy !== null) {
            if (next !== 'again') next = againToo ? 'again' : 'more';
            return;
        }
        const asks = inView().filter(g => {
            const st = snap.states.get(g.address);
            if (againToo) return st === undefined || st.kind !== 'taken' || snap.failed.has(g.address);
            return st === undefined && !snap.failed.has(g.address);
        });
        if (asks.length === 0) {
            snap.readAt ??= Date.now();
            draw();
            return;
        }
        const mine = { asked: asks.length, done: 0 };
        busy = mine;
        live.textContent = t('sent.every.reading', { k: 0, n: asks.length });
        draw();
        let gone = false;
        void Promise.all(
            asks.map(g =>
                deps.state(g.address, againToo).then(
                    () => {
                        mine.done++;
                        draw();
                    },
                    (e: unknown) => {
                        // Called off: the card is not on the page any more. It reads again when it is.
                        if (e instanceof Error && e.name === 'CardGone') {
                            gone = true;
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
            if (gone || !deps.alive()) return;
            snap.readAt = Date.now();
            draw();
            live.textContent = [takenLine.textContent, holds.hidden ? '' : holds.textContent].filter(x => x !== '').join('. ');
            const then = next;
            next = null;
            if (then !== null) readStates(then === 'again');
        });
    }

    again.addEventListener('click', () => readStates(true));
    older.addEventListener('click', () => {
        snap.window = Math.min(deps.gifts.length, snap.window + EVERY_STEP);
        draw();
        // Nothing older left: the keyboard goes on to the figures it changed.
        if (moreLine.hidden) takenLine.focus({ preventScroll: true });
        readStates(false);
    });
    draw();
    readStates(false);
}
