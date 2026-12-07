/*
 * The list behind the status bar of a link that holds several gifts: one row a gift (its number, its state, its amount
 * when the giver chose to show it, its short address with a button that copies the whole one), in a card that floats
 * above the bar. It opens upward, so that it never covers what stands below the bar (the slide, the answer's form),
 * and never under the page's top bar: beyond that its rows scroll inside it. Only when there is not room for about
 * three rows above the bar (a bar near the top of a capsule that cannot scroll it lower) does it open below it.
 *
 * It reads nothing: its rows are what the bar was given (`barFeed`). It is built the first time it is opened, and kept
 * in step with the bar while it is open. Not a live region: only the line that says a copy was made is one.
 */
import { formatXec } from '../core';
import { getLang, t } from '../i18n';
import { shortId } from './amount';
import { h, svg } from './dom';
import { copyText } from './linkBox';

/** One gift of the list, in the link's order. */
export interface BarRow {
    readonly address: string;
    /** Still there, taken home, or not read. */
    readonly st: 'there' | 'taken' | 'unknown';
    /** Sats, only when the link shows its amounts and the figure is known (a gift taken: what it held when last seen). */
    readonly sats: bigint | null;
    /** A guarded link's gift that its server has handed to somebody: while it is still there, the row says so. */
    readonly given?: boolean;
    /** A guarded link's gift whose place was read and never held anything: its row says "not funded", not "not known". */
    readonly unpaid?: boolean;
}

/** Rows shown before "show more". */
export const LIST_FIRST = 9;
/** How long "copied" stands in place of the address. */
export const COPIED_MS = 1500;
/** The least room on the card's side of the bar (above it under the top bar, or below it) for the card to stay open. */
export const LIST_ROOM = 60;
/**
 * The room above the bar under which the card opens below it instead: about three rows. A row is ~53px with amounts
 * (the 40px copy button beside two lines, 6px padding each side, a 1px rule), ~47px without; three of them, the card's
 * 8px of padding and the 10px gap to the bar make ~177px.
 */
export const LIST_SIDE_ROOM = 180;
/** Kept free between the card and the bottom of what is visible, when it opens below the bar. */
const LIST_MARGIN = 8;
/**
 * The tallest the card grows below the bar: four rows and part of a fifth (232px inside its padding, a row ~53px with
 * amounts), so what stands under it (the slide, the answer) still shows past its edge.
 */
export const LIST_BELOW_MAX = 240;

/** Which side of the bar the card stands on. */
export type ListSide = 'above' | 'below';

/**
 * The bottom of what is really visible (a phone's toolbars come and go). Zoomed in, the visible part is smaller than
 * the page's frame the card is placed in: the frame's own height.
 */
export function listViewBottom(): number {
    const vv = window.visualViewport;
    return vv && Math.abs(vv.scale - 1) < 0.01 ? vv.offsetTop + vv.height : window.innerHeight || document.documentElement.clientHeight;
}

/** The room on each side of the bar: above it under `floor`, below it over the bottom of what is visible. */
export function listRooms(bar: { top: number; bottom: number }, floor: number, view: number): Record<ListSide, number> {
    return { above: bar.top - floor, below: view - LIST_MARGIN - bar.bottom };
}

/** Above, as long as there are about three rows of room there (or no more below); else below. */
export function pickSide(rooms: Record<ListSide, number>): ListSide {
    return rooms.above >= LIST_SIDE_ROOM || rooms.above >= rooms.below ? 'above' : 'below';
}

/** Where the card's room ends at the top: under the page's top bar. */
export function listFloor(): number {
    const top = document.querySelector('.topbar')?.getBoundingClientRect();
    return (top && top.height > 0 ? top.bottom : 0) + 8;
}

const icon = (d: string, w = 18, sw = 1.5): SVGElement =>
    svg('svg', { width: w, height: w, viewBox: '0 0 18 18', fill: 'none', stroke: 'currentColor', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d }));
const COPY = 'M6.2 8.2a2 2 0 0 1 2-2h4.6a2 2 0 0 1 2 2v4.6a2 2 0 0 1-2 2H8.2a2 2 0 0 1-2-2zM11.8 3.8v-.2A1.6 1.6 0 0 0 10.2 2H4.6A1.6 1.6 0 0 0 3 3.6v5.6a1.6 1.6 0 0 0 1.6 1.6h.2';
const CHECK = 'M3.8 9.4l3.4 3.4 7-7.6';
const DOWN = 'M5 7l4 4 4-4';

/** The list's own icon (three lines with a dot each), for the bar's button. */
export const listIcon = (): SVGElement =>
    svg(
        'svg',
        { class: 'sbar-more-ic', width: 13, height: 12, viewBox: '0 0 13 12', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'aria-hidden': 'true', focusable: 'false' },
        svg('path', { d: 'M4.5 2.5h7M4.5 6h7M4.5 9.5h7' }),
        ...[2.5, 6, 9.5].map(y => svg('circle', { cx: 1.6, cy: y, r: 0.4 })),
    );

/** A gift's state as a round glyph: a dot still there, a ring taken, a dashed ring not known. */
function stateGlyph(st: BarRow['st']): SVGElement {
    const c =
        st === 'there'
            ? svg('circle', { cx: 6, cy: 6, r: 4.2, fill: 'var(--accent)' })
            : st === 'taken'
              ? svg('circle', { cx: 6, cy: 6, r: 3.7, fill: 'none', stroke: 'var(--danger)', 'stroke-width': 1.8 })
              : svg('circle', { cx: 6, cy: 6, r: 3.7, fill: 'none', stroke: 'var(--dim)', 'stroke-width': 1.5, 'stroke-dasharray': '2 1.8' });
    return svg('svg', { class: 'sbl-glyph', width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': 'true', focusable: 'false' }, c);
}

const STATE_KEY = { there: 'pkg.bar.list.there', taken: 'pkg.bar.list.taken', unknown: 'pkg.bar.list.unknown' } as const;

/**
 * A second tab of the card, beside its list of gifts: the receivers' board (`boardEntry.ts`), whose code is fetched the
 * first time it is chosen. The list stays the first tab, and the one the card opens on while a gift is left.
 */
export interface CardTab {
    /** Its label now ("Receivers 35"). */
    label(): string;
    /** `fn` is called whenever the label may have changed, until the returned function is called. */
    listen(fn: () => void): () => void;
    /** Shown, in `panel`: fills it and starts what it reads. */
    show(panel: HTMLElement): void;
    /** Shown no more (the other tab, or the card closed): nothing more is read. */
    hide(): void;
}

export interface BarList {
    readonly el: HTMLElement;
    /** Gives the card its second tab (null: none). */
    setTab(tab: CardTab | null): void;
    /** The card closed: back on its first tab, and the second reads nothing more. */
    shut(): void;
    /** On its second tab (`true`, where it has one) or its first. */
    pick(second: boolean): void;
    /** The rows, again (the bar was given new reads). */
    set(rows: readonly BarRow[]): void;
    /**
     * Put the card against the bar (`bar`'s box, the caret under `at`; `floor`: see `listFloor`), on `side` of it:
     * above (the default), or below when there is too little room above (see `pickSide`).
     */
    place(bar: DOMRect, at: DOMRect, floor?: number, side?: ListSide): void;
    /** The first thing in it to take the focus. */
    first(): HTMLElement | null;
    destroy(): void;
}

/** The card. `id` is what the bar's button names in `aria-controls`; `onShut` asks the bar to close it. */
export function barList(id: string, rows: readonly BarRow[], onShut: () => void): BarList {
    const ul = h('ul', { class: 'sbl-list' });
    const say = h('p', { class: 'sbl-say', role: 'status' });
    const more = h('button', { type: 'button', class: 'sbl-more' });
    const body = h('div', { class: 'sbl-body' }, ul, more);
    // For whoever cannot reach the bar's button from here: seen only while it has the focus.
    const shut = h('button', { type: 'button', class: 'sbl-shut', onclick: () => onShut() }, t('pkg.bar.list.close'));
    const caret = h('span', { class: 'sbl-caret', 'aria-hidden': 'true' });
    // Takes the focus when it is opened by a tap (no ring then): Esc and Tab work from it.
    // The tabs, when there is a second one: real tabs, the arrow keys move between them (and choose).
    const tabGifts = h('button', { type: 'button', role: 'tab', class: 'sbl-tab', id: `${id}-tg`, 'aria-controls': `${id}-pg`, 'aria-selected': 'true' }, t('board.col.gifts'));
    const tabWho = h('button', { type: 'button', role: 'tab', class: 'sbl-tab', id: `${id}-tw`, 'aria-controls': `${id}-pw`, 'aria-selected': 'false', tabindex: '-1' });
    const tabs = h('div', { class: 'sbl-tabs', role: 'tablist', 'aria-label': t('pkg.bar.list.open'), hidden: true }, tabGifts, tabWho);
    const who = h('div', { class: 'sbl-body sbl-rb', id: `${id}-pw`, role: 'tabpanel', 'aria-labelledby': `${id}-tw`, tabindex: '0', hidden: true });
    const el = h('div', { id, class: 'sbl', role: 'group', 'aria-label': t('pkg.bar.list.label'), tabindex: '-1' }, tabs, body, who, say, shut, caret);
    let second: CardTab | null = null;
    let unlisten: (() => void) | null = null;
    let onWho = false;
    const relabel = (): void => {
        if (second !== null) tabWho.textContent = second.label();
    };
    function choose(toWho: boolean, focus = false): void {
        if (second === null) toWho = false;
        if (toWho !== onWho) {
            onWho = toWho;
            if (toWho) second!.show(who);
            else second?.hide();
        }
        tabGifts.setAttribute('aria-selected', String(!toWho));
        tabWho.setAttribute('aria-selected', String(toWho));
        tabGifts.tabIndex = toWho ? -1 : 0;
        tabWho.tabIndex = toWho ? 0 : -1;
        body.hidden = toWho;
        who.hidden = !toWho;
        if (focus) (toWho ? tabWho : tabGifts).focus();
    }
    tabGifts.addEventListener('click', () => choose(false));
    tabWho.addEventListener('click', () => choose(true));
    tabs.addEventListener('keydown', e => {
        const k = e.key;
        if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'Home' && k !== 'End') return;
        e.preventDefault();
        choose(k === 'End' ? true : k === 'Home' ? false : !onWho, true);
    });
    let all = false;
    let cur: readonly BarRow[] = rows;
    /** The address shown as "copied" just now (by address: rows may move under it), and when that ends. */
    let copied: string | null = null;
    let copiedOk = false;
    let back: ReturnType<typeof setTimeout> | undefined;
    const lis: HTMLLIElement[] = [];
    let gone = false;

    const label = (i: number, n: number): string => `${i + 1}/${n}`;
    /** What each row shows now: a row given the same again keeps its nodes, so a tap on it is never lost under it. */
    const drawn = new WeakMap<HTMLLIElement, string>();
    const keyOf = (r: BarRow, i: number, n: number): string => `${getLang()}|${r.st}|${r.given === true ? 'g' : ''}${r.unpaid === true ? 'u' : ''}|${r.sats ?? ''}|${r.address}|${i}|${n}|${copied === r.address ? (copiedOk ? 'c' : 'f') : ''}`;

    function fill(li: HTMLLIElement, r: BarRow, i: number, n: number): void {
        const k = keyOf(r, i, n);
        if (drawn.get(li) === k) return;
        drawn.set(li, k);
        li.dataset.st = r.st;
        const amt = r.sats !== null;
        li.dataset.amt = amt ? 'yes' : 'no';
        const [num, st, line, cp] = li.children as unknown as [HTMLElement, HTMLElement, HTMLElement, HTMLButtonElement];
        const [addr, fig] = line.children as unknown as [HTMLElement, HTMLElement];
        num.textContent = label(i, n);
        // Handed out and still there: somebody has its key and has not taken it home yet. Once taken, the chain says so.
        st.replaceChildren(stateGlyph(r.st), t(r.st === 'there' && r.given === true ? 'pkg.bar.list.given' : r.st === 'unknown' && r.unpaid === true ? 'sent.row.empty' : STATE_KEY[r.st]));
        fig.hidden = !amt;
        fig.replaceChildren(...(amt ? [`${formatXec(r.sats!, getLang())} `, h('span', { class: 'sbl-unit' }, 'XEC')] : []));
        cp.setAttribute('aria-label', t('pkg.bar.list.copy', { i: i + 1 }));
        cp.dataset.address = r.address;
        // "Copied" goes with its address, wherever its row is now; a row that said it for another says its own again.
        if (copied === r.address) return mark(li, copiedOk);
        delete li.dataset.copied;
        addr.textContent = shortId(r.address);
        cp.replaceChildren(icon(COPY));
    }

    function rowAt(): HTMLLIElement {
        const cp = h('button', { type: 'button', class: 'sbl-cp' });
        cp.addEventListener('click', () => void copyRow(cp.dataset.address ?? ''));
        // The state on its own line; under it, the short address and the amount on one line (the amount goes under the
        // address when both cannot stand side by side: the address is never cut away).
        const line = h('span', { class: 'sbl-line' }, h('span', { class: 'sbl-addr' }), h('span', { class: 'sbl-amt' }));
        const li = h('li', { class: 'sbl-row' }, h('span', { class: 'sbl-n' }), h('span', { class: 'sbl-st' }), line, cp);
        return li;
    }

    const rowOf = (address: string): number => cur.findIndex(r => r.address === address);
    async function copyRow(address: string): Promise<void> {
        if (address === '') return;
        const ok = await copyText(address);
        if (gone) return;
        const i = rowOf(address);
        const li = lis[i];
        if (i < 0 || !li) return;
        // An earlier row that still says "copied" says its address again.
        const was = copied;
        clearTimeout(back);
        copied = address;
        if (was !== null && was !== address) unmark(was);
        copiedOk = ok;
        mark(li, ok);
        drawn.set(li, keyOf(cur[i]!, i, cur.length));
        say.textContent = ok ? t('pkg.bar.list.copied.say', { i: i + 1 }) : t('ref.copyfail');
        back = setTimeout(() => {
            unmark(address);
            say.textContent = '';
        }, ok ? COPIED_MS : COPIED_MS * 2);
    }
    function mark(li: HTMLLIElement, ok: boolean): void {
        const addr = li.querySelector('.sbl-addr') as HTMLElement;
        const cp = li.children[3] as HTMLElement;
        li.dataset.copied = ok ? 'yes' : 'no';
        if (ok) {
            addr.replaceChildren(icon(CHECK, 12, 2), t('pkg.bar.list.copied'));
            cp.replaceChildren(icon(CHECK, 18, 2));
        } else {
            addr.textContent = t('ref.copyfail');
            cp.replaceChildren(icon(COPY));
        }
    }
    function unmark(address: string): void {
        if (copied === address) copied = null;
        const i = rowOf(address);
        const li = lis[i];
        if (i < 0 || !li) return;
        fill(li, cur[i]!, i, cur.length);
    }

    function draw(): void {
        const n = cur.length;
        const shown = all ? n : Math.min(n, LIST_FIRST);
        while (lis.length > shown) lis.pop()!.remove();
        for (let i = 0; i < shown; i++) {
            if (!lis[i]) {
                lis[i] = rowAt();
                ul.append(lis[i]!);
            }
            fill(lis[i]!, cur[i]!, i, n);
        }
        // Wider numbers when there are ten or more, wider still at a hundred ("100/100").
        ul.dataset.wide = n >= 100 ? 'xl' : n >= 10 ? 'yes' : 'no';
        // One line a row only where that leaves the address its room: not with an amount, nor with the longer words of a
        // gift handed out or not paid for.
        ul.dataset.amt = cur.some(r => r.sats !== null || r.given === true || r.unpaid === true) ? 'yes' : 'no';
        more.hidden = shown >= n;
        if (!more.hidden) more.replaceChildren(t('pkg.bar.list.more', { n: n - shown }), icon(DOWN, 14, 1.8));
    }
    more.addEventListener('click', () => {
        const from = lis.length;
        all = true;
        draw();
        // The button is gone: the focus goes on to the first row it brought.
        (lis[from]?.children[3] as HTMLElement | undefined)?.focus();
    });
    draw();

    return {
        el,
        setTab(tab) {
            if (tab === second) return;
            if (onWho) choose(false);
            unlisten?.();
            unlisten = null;
            second = tab;
            tabs.hidden = tab === null;
            if (tab === null) {
                body.removeAttribute('role');
                body.removeAttribute('id');
                body.removeAttribute('aria-labelledby');
                return;
            }
            body.id = `${id}-pg`;
            body.setAttribute('role', 'tabpanel');
            body.setAttribute('aria-labelledby', `${id}-tg`);
            unlisten = tab.listen(relabel);
            relabel();
        },
        shut() {
            choose(false);
        },
        pick(toWho) {
            choose(toWho);
        },
        set(next) {
            cur = next;
            if (copied !== null && rowOf(copied) < 0) copied = null;
            draw();
        },
        place(bar, at, given, side = 'above') {
            // The bottom of what is really visible: above, the card stands on the bar there; below, it ends over it.
            const vh = listViewBottom();
            el.dataset.side = side;
            el.style.setProperty('--sbl-left', `${Math.round(bar.left)}px`);
            el.style.setProperty('--sbl-w', `${Math.round(bar.width)}px`);
            if (side === 'below') {
                // Hung from the bar, its caret on its top edge; never past the bottom of what is visible, nor over all below it.
                el.style.removeProperty('--sbl-bottom');
                el.style.setProperty('--sbl-top', `${Math.round(bar.bottom + 10)}px`);
                el.style.setProperty('--sbl-max', `${Math.max(0, Math.min(LIST_BELOW_MAX, Math.round(vh - LIST_MARGIN - bar.bottom - 10)))}px`);
            } else {
                // Never over the page's top bar (the bar closes the card when there is less room than `LIST_ROOM`).
                const floor = given ?? listFloor();
                el.style.removeProperty('--sbl-top');
                el.style.setProperty('--sbl-bottom', `${Math.round(vh - bar.top + 10)}px`);
                el.style.setProperty('--sbl-max', `${Math.max(0, Math.round(bar.top - 10 - floor))}px`);
            }
            el.style.setProperty('--sbl-caret', `${Math.round(at.left + at.width / 2 - bar.left - 6)}px`);
        },
        // On the second tab: its own tab (the rows are hidden then).
        first: () => (onWho ? tabWho : ((lis[0]?.children[3] as HTMLElement | undefined) ?? null)),
        destroy() {
            gone = true;
            if (onWho) second?.hide();
            unlisten?.();
            unlisten = null;
            clearTimeout(back);
            el.remove();
        },
    };
}
