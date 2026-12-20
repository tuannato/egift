/*
 * The status bar of a gift link's first screens: one box that says what the page knows of the gift before it is
 * opened. It replaces the pill of dots ("3 of 9 gifts are still here"), the dots of the six blocks a timed gift
 * waits for, and the single gift's "still here" pill.
 *
 *   gate zone (only once the time has come and the chain is not open yet): the six blocks, "2/6 blocks"
 *   gift zone, line 1: a glyph and the state in words
 *   line 2: the amount, only when the link carries the giver's opt-in (`showAmount`)
 *   line 3: a token the giver put in, only once the page has checked that it is the giver's (`barToken.ts`)
 *
 * The bar draws what it is told and reads nothing: its callers hold the reads. It is fitted after layout by a class
 * (`data-fit`), never by an inline style: the wide form (A), then without the "holding" word, then a smaller amount,
 * then the stacked form (B).
 *
 * A link with several gifts whose places the page reads has a button at the bar's end ("Details", or its icon alone
 * where the room is short) that opens the list of those gifts above the bar (`barList.ts`). With every gift gone it
 * stays where the card has the receivers' board, and opens on it.
 */
import { formatXec } from '../core';
import { LANG_INFO, getLang, t } from '../i18n';
import { h, svg } from './dom';
import { tokenIcon } from './tokens';
import { LIST_ROOM, LIST_SIDE_ROOM, type ListSide, barList, listFloor, listIcon, listRooms, listViewBottom, pickSide } from './barList';
import type { BarList, BarRow, CardTab } from './barList';
import { setUserText } from './text';
import { nxBadge } from './nxBadge';
import type { NxFigure } from './nxBadge';
import '../styles/bar.css';

/**
 * What the bar draws. `g` null: no gift zone (only the gate). `g` 'list': no box and no words, only the button of the
 * list, at the end of a line the page itself wrote (the bar's parent: the card is as wide as that line). `g` 'held':
 * how many gifts are in somebody's hands (`k`), as a guarded link's server counts them for a page that waits for one;
 * the list's button stays.
 */
export interface BarState {
    readonly g: 'reading' | 'readingMany' | 'there' | 'left' | 'none' | 'list' | 'held' | null;
    /** Gifts still there, and (with `n`) how many the link holds; with 'held', the gifts held. */
    readonly k?: number;
    readonly n?: number;
    /** Some gift could not be read: `k` is "at least". */
    readonly least?: boolean;
    /**
     * `k` is as far as a guarded link's server has learned: gifts it does not know gone, of which some may be
     * (`look.exact` false). Said as "about", never as "at least": the true figure can only be lower.
     */
    readonly about?: boolean;
    /** The link shows its amount: line 2 keeps its room even before the figure is known. */
    readonly line2?: boolean;
    /** Sats for line 2: one gift's, or (with `total`) what the gifts still there hold together. Null: not known (yet). */
    readonly amount?: bigint | null;
    readonly total?: boolean;
    /** Blocks the network has stamped past the lock time, 0 to 5; null: no gate zone. */
    readonly blocks?: number | null;
    /** The giver's token, once it is known to be the giver's. */
    readonly token?: BarToken | null;
    /**
     * A gift that is (almost) only a token, whose token line is still being checked: the row is kept, empty and
     * unseen, so that the line arriving moves nothing below the bar.
     */
    readonly tokenRoom?: boolean;
    /** The gifts of a link that holds several, one row each, from the same reads: the bar's button opens them. */
    readonly list?: readonly BarRow[] | null;
}

/** A token as the bar shows it. Names are a stranger's text: cut, and put on the page by `setUserText`. */
export interface BarToken {
    readonly tokenId: string;
    readonly nft: boolean;
    /** The amount as words ("12", "≈ 1.2M"). */
    readonly amount: string;
    /** Name or ticker, cut short. Null: shown by its id only (a name that looks like money is never shown). */
    readonly label: string | null;
    /** Its short id. */
    readonly short: string;
}

export interface StatusBar {
    readonly el: HTMLElement;
    set(s: BarState): void;
    /** Measure and fit again (after fonts, on resize). Does nothing while the bar is hidden. */
    fit(): void;
    /** Whether its sentence is a live region: off while the bar stands inside another one. */
    live(on: boolean): void;
    /** The bar steps aside (hidden, and its sentence is emptied). */
    hide(): void;
    /** Whether the list of the gifts is open. */
    readonly open: boolean;
    /** A second tab for the list's card (the receivers' board of a link of several gifts); null: none. */
    setTab(tab: CardTab | null): void;
    /**
     * The bar's count in small, for the gift's panel (`nxBadge.ts`): shown while the bar itself is not on the page, or
     * is hidden there, to say how many are left.
     */
    readonly badge: HTMLElement;
    /**
     * What the badge says while the bar is not drawn (`set` tells it too); a state still "checking" leaves it as it was.
     * Called with nothing: the figure stays, and only whether it shows is decided again (after the page moved the bar
     * on or off the panel).
     */
    count(s?: BarState | null): void;
    destroy(): void;
}

/** The count a state says for the badge: one it is sure of (a guarded link's "about" too), or none. */
export function nxFigure(s: BarState | null): NxFigure | null {
    if (s?.n === undefined) return null;
    if (s.g === 'none') return { k: 0, n: s.n };
    return s.g === 'left' && s.least !== true && s.k !== undefined ? { k: s.k, n: s.n, ...(s.about === true ? { about: true } : {}) } : null;
}

const FITS = ['a', 'a-short', 'a-small', 'b'] as const;
/** How long the bar is followed without closing the card after something moved it (a scroll, a phone's toolbars). */
const SETTLE_MS = 800;
/** The hidden field a copy selects for a moment (`copyText`). */
const isCopyField = (n: EventTarget | null): boolean => n instanceof Element && n.classList.contains('copy-field');
export type Fit = 0 | 1 | 2 | 3;

/**
 * Which form fits: the first of the wide forms for which `bad` says no, else the stacked one. The form without
 * the "holding" word is skipped when there is no such word to drop.
 */
export function pickFit(bad: (f: Fit) => boolean, hasLabel: boolean): Fit {
    for (const f of [0, 1, 2] as const) {
        if (f === 1 && !hasLabel) continue;
        if (!bad(f)) return f;
    }
    return 3;
}

/** The six blocks beside the sentence of the gift: "2/6 blocks". */
export const blocksText = (k: number): string => t('pkg.timed.dots', { k });

/** An amount of a token, in words that fit one line: whole figures as they are, long ones compact with "about". */
export function compactAtoms(text: string, atoms: bigint, decimals: number): string {
    if (text.length <= 9) return text;
    try {
        const v = Number(atoms) / 10 ** decimals;
        return '≈ ' + new Intl.NumberFormat(getLang(), { notation: 'compact', maximumFractionDigits: 1 }).format(v);
    } catch {
        return text;
    }
}

function glyph(g: NonNullable<BarState['g']>): SVGElement {
    const mk = (kids: SVGElement[]): SVGElement => svg('svg', { class: 'sbar-glyph', width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': 'true', focusable: 'false' }, ...kids);
    if (g === 'none') return mk([svg('path', { d: 'M3 3l6 6M9 3l-6 6', stroke: 'var(--danger)', 'stroke-width': 2, 'stroke-linecap': 'round', fill: 'none' })]);
    if (g === 'reading' || g === 'readingMany') return mk([svg('circle', { cx: 6, cy: 6, r: 3.6, stroke: 'var(--dim)', 'stroke-width': 1.5, fill: 'none', 'stroke-dasharray': '2 1.8' })]);
    if (g === 'there') return mk([svg('path', { d: 'M2.2 6.4l2.6 2.6 5-5.6', stroke: 'var(--accent)', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none' })]);
    // A ring where 'left' has a dot: the gifts are spoken for, not there for the taking.
    if (g === 'held') return mk([svg('circle', { cx: 6, cy: 6, r: 4.2, stroke: 'var(--accent)', 'stroke-width': 1.6, fill: 'none' })]);
    return mk([svg('circle', { cx: 6, cy: 6, r: 4.2, fill: 'var(--accent)' })]);
}

/** The state in words: `short` for the box, the whole sentence for the one who listens. */
function wordsOf(s: BarState, short: boolean): string {
    const k = s.k ?? 0;
    switch (s.g) {
        case 'reading':
            return t('pkg.check.reading');
        case 'readingMany':
            // The count of places read so far is for the eye only: the spoken sentence stays the same while it grows.
            return short && s.n !== undefined && s.k !== undefined && s.k > 0 ? t('pkg.check.reading.many.n', { k, n: s.n }) : t('pkg.check.reading.many');
        case 'there':
            return t('pkg.check.there');
        case 'none':
            return t(short ? 'pkg.many.none.short' : 'pkg.many.none');
        case 'left':
            if (s.least === true) return t('pkg.bar.left.least', { k });
            if (s.about === true) return t('pkg.bar.left.about', { k, n: s.n ?? k });
            return t(short ? 'pkg.many.left.short' : 'pkg.many.left', { k, n: s.n ?? k });
        case 'held':
            // Short enough for the box as it is: the same words are spoken.
            return k === 1 ? t('pkg.bar.held.one') : t('pkg.bar.held', { n: k });
        default:
            return '';
    }
}

/** Line 2 as words: "888 XEC", "holding 17,760 XEC", "holding at least 17,760 XEC". Empty when there is no figure. */
function amountWords(s: BarState): string {
    if (s.amount === null || s.amount === undefined) return '';
    const fig = `${formatXec(s.amount, getLang())} XEC`;
    return s.total === true ? `${t(s.least === true ? 'pkg.bar.holding.least' : 'pkg.bar.holding')} ${fig}` : fig;
}

/**
 * Everything the bar says of the gift, as one sentence for a screen reader. The gate is not in it: the time's own line
 * says that. Nor is the token: it is found a moment later, and a live region that changed then would read the whole
 * state out again; the token's line is plain text in the bar, there to be read.
 */
export function sentenceOf(s: BarState): string {
    if (s.g === null) return '';
    let locale = 'en';
    try {
        locale = LANG_INFO[getLang()].locale;
    } catch {
        /* the default */
    }
    return joinSentence([wordsOf(s, false), amountWords(s)], locale);
}

/** Parts of a spoken sentence, each a sentence of its own: one stop between them, and a capital after it. */
function joinSentence(parts: string[], locale = 'en'): string {
    return parts.filter(x => x !== '').reduce((out, p, i) => {
        if (i === 0) return p;
        // The words of a part may already end a sentence: no second stop. What follows starts a sentence of its own.
        let head = p;
        try {
            head = p.charAt(0).toLocaleUpperCase(locale) + p.slice(1);
        } catch {
            /* as it is */
        }
        if (/[。！？]$/.test(out)) return out + head;
        return /[.!?]$/.test(out) ? `${out} ${head}` : `${out}. ${head}`;
    }, '');
}

/** The tone of a state: danger when none is left, grey while the network is asked, else the accent. */
const toneOf = (g: BarState['g']): 'ok' | 'bad' | 'wait' => (g === 'none' ? 'bad' : g === 'reading' || g === 'readingMany' ? 'wait' : 'ok');

let lists = 0;

/** What a Tab from `from` reaches next in the page: the first control after it that can take the focus. */
function after(from: HTMLElement): HTMLElement | null {
    const all = document.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
    for (const n of all) {
        if (!(from.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) || from.contains(n)) continue;
        if (n.closest('.sbl') !== null || n.closest('[hidden]') !== null || (n as HTMLButtonElement).disabled === true) continue;
        return n;
    }
    return null;
}

/**
 * `live`: the bar's own sentence is a live region. Off where the bar stands inside another one (the gift's own
 * screen is one), so that nothing is said twice.
 */
export function statusBar(o: { live?: boolean } = {}): StatusBar {
    const live = o.live !== false;
    /** Whether the bar's sentence is its own live region now (see `live`). */
    let own = live;
    const motif = h('span', { class: 'sbar-motif', 'aria-hidden': 'true' });
    const chain = h('span', { class: 'sbar-chain' });
    const blocks = h('span', { class: 'sbar-blocks' });
    const gate = h('div', { class: 'sbar-gate', 'aria-hidden': 'true', hidden: true }, chain, blocks);
    const arrow = h('span', { class: 'sbar-arrow', 'aria-hidden': 'true', hidden: true }, '›');
    const words = h('span', { class: 'sbar-words', 'aria-hidden': 'true' });
    const l1 = h('div', { class: 'sbar-l1' }, words);
    const lab = h('span', { class: 'sbar-lab' });
    const fig = h('span', { class: 'sbar-fig' });
    const unit = h('span', { class: 'sbar-unit' }, 'XEC');
    // The figure and its unit in one piece, so that where line 2 wraps (fit b) the unit never stands alone.
    const amt = h('span', { class: 'sbar-amt' }, fig, unit);
    const l2 = h('div', { class: 'sbar-l2', 'aria-hidden': 'true', hidden: true }, lab, amt);
    const slot = h('span', { class: 'sbar-slot', 'aria-hidden': 'true' }, h('span', { class: 'sbar-ph' }, '◆'));
    // Not in the live sentence (see `sentenceOf`): plain text, read where it stands. The picture is aria-hidden.
    const tray = h('div', { class: 'sbar-tray', hidden: true }, slot);
    const zone = h('div', { class: 'sbar-zone' }, l1, l2, tray);
    // Mounted empty and filled after, so that a screen reader hears it arrive.
    const say = h('p', { class: 'sbar-say', ...(live ? { role: 'status', 'aria-live': 'polite' } : {}) });
    // The list's button, made when there is a list and on the page only while there is one. Its words stay in the
    // page in both of its forms (only hidden from the eye in the narrow one), so a fit never changes what a screen
    // reader finds in the bar.
    const listId = `sbl-${++lists}`;
    let moreEl: HTMLButtonElement | null = null;
    const moreBtn = (): HTMLButtonElement => {
        if (moreEl) return moreEl;
        // Inside the gift's own screen (a live region) it is added only with a change of state that region reads out
        // anyway, and never again while the list opens, closes or changes: the same element stays (no `aria-live` of
        // its own: the bar holds no live attribute there).
        moreEl = h('button', { type: 'button', class: 'sbar-more', 'aria-expanded': 'false' }, h('span', { class: 'sbar-more-t' }, t('pkg.bar.list.open')), listIcon());
        // A press from the keyboard (no pointer: `detail` 0) puts the focus on the first row; a tap, on the card.
        moreEl.addEventListener('click', e => (isOpen ? close(true) : open(e.detail === 0)));
        return moreEl;
    };
    const el = h('div', { class: 'sbar', 'data-tone': 'ok', 'data-fit': 'a', hidden: true }, motif, gate, arrow, zone, say);
    /** The rows the button opens; null: no button. The card is built the first time it is opened. */
    let rows: readonly BarRow[] | null = null;
    let card: BarList | null = null;
    let isOpen = false;
    let frame = 0;
    let tab: CardTab | null = null;
    /** What the bar shows now (null: hidden). */
    let shown: BarState | null = null;
    const badge = nxBadge();
    /** What the badge says. */
    let figure: NxFigure | null = null;
    /** The badge shows only while the bar is not on the page, or is hidden there: never the same count twice. */
    const count = (s?: BarState | null): void => {
        if (s !== undefined && s?.g !== 'reading' && s?.g !== 'readingMany') figure = nxFigure(s);
        badge.say(figure, !el.isConnected || el.hidden);
    };

    let said = '';
    const hideTray = (): void => (own ? tray.removeAttribute('aria-hidden') : tray.setAttribute('aria-hidden', 'true'));
    let fitting = 0;
    let gone = false;
    let iconFor = '';
    /** The kind of state the glyph on line 1 was made for. */
    let glyphFor: BarState['g'] | undefined;

    const setTray = (tk: BarToken | null | undefined, room: boolean): void => {
        tray.hidden = !tk && !room;
        tray.dataset.wait = !tk && room ? 'yes' : 'no';
        // The picture stays in its slot while the line is away (hidden, or kept unseen): the same token coming back
        // is not fetched again.
        if (!tk) {
            tray.replaceChildren(slot);
            return;
        }
        const text = h('span', { class: 'sbar-tray-text' });
        if (tk.label === null) text.textContent = (tk.amount === '' ? '' : `${tk.amount} `) + t('pkg.bar.token.plain', { id: tk.short });
        else {
            const name = h('span', null);
            setUserText(name, tk.label);
            text.append(tk.amount === '' ? '' : `${tk.amount} `, name, ` · ${tk.short}`);
        }
        slot.dataset.kind = tk.nft ? 'nft' : 'token';
        // The picture is asked for only where the token is shown by name: a stranger's name never fetches one.
        // Keyed on the id and whether it is named: a token first shown by its id alone gets its picture once named.
        const key = `${tk.tokenId}|${tk.label !== null}`;
        if (iconFor !== key) {
            iconFor = key;
            slot.dataset.ready = 'no';
            for (const old of slot.querySelectorAll('img')) old.remove();
            const img = tk.label === null ? null : tokenIcon(tk.tokenId, 16);
            if (img) {
                img.addEventListener('load', () => (slot.dataset.ready = 'yes'));
                slot.append(img);
            }
        }
        tray.replaceChildren(slot, text);
    };

    const paint = (s: BarState): void => {
        el.dataset.tone = toneOf(s.g);
        el.dataset.state = toneOf(s.g) === 'wait' ? 'reading' : 'known';
        el.dataset.none = s.g === 'none' ? 'yes' : 'no';
        const g = s.blocks !== null && s.blocks !== undefined;
        gate.hidden = !g;
        arrow.hidden = !(g && s.g !== null);
        if (g) {
            chain.replaceChildren();
            for (let i = 0; i < 6; i++) {
                if (i > 0) chain.append(h('span', { class: 'sbar-link', 'data-on': i <= s.blocks! - 1 ? 'yes' : 'no' }));
                chain.append(h('span', { class: 'sbar-sq', 'data-on': i < s.blocks! ? 'yes' : 'no' }));
            }
            blocks.textContent = blocksText(s.blocks!);
        }
        const alone = s.g === 'list';
        el.dataset.alone = alone ? 'yes' : 'no';
        // The button alone starts from the plain fit: in the stacked one, left from a fuller bar, the bar has no width
        // and would not be measured again.
        if (alone) el.dataset.fit = 'a';
        zone.hidden = s.g === null || alone;
        if (s.g !== null && !alone) {
            // The glyph is made again only when the state's kind changes: a new one would restart the waiting pulse at
            // every repaint (a count of places read grows several times a second).
            if (glyphFor !== s.g) {
                glyphFor = s.g;
                l1.replaceChildren(glyph(s.g), words);
            }
            const said1 = wordsOf(s, true);
            if (words.textContent !== said1) words.textContent = said1;
        }
        // Line 2 is kept (empty) whenever the link shows an amount, so a figure arriving shifts nothing; a gift with
        // none left has nothing to show.
        const room = s.line2 === true && s.g !== 'none' && s.g !== null;
        l2.hidden = !room;
        const figure = amountWords(s) === '' ? '' : formatXec(s.amount!, getLang());
        fig.textContent = figure;
        unit.hidden = figure === '';
        lab.textContent = s.total === true && figure !== '' ? t(s.least === true ? 'pkg.bar.holding.least' : 'pkg.bar.holding') : '';
        lab.hidden = lab.textContent === '';
        const gift = s.g === 'there' || s.g === 'left';
        setTray(gift ? s.token : null, gift && s.tokenRoom === true);
        // The sentence changes only when its meaning does: a live region is not read again for the same words.
        const next = sentenceOf(s);
        if (next !== said) {
            said = next;
            // Inside another live region (the gift's own screen) the tray is hidden from screen readers, since that
            // region would read it out the moment it arrives; the token is said here instead, with the next change of
            // state only.
            let tk = '';
            if (!own && s.token && gift) {
                // The name is a stranger's text: cleaned as every such text on the page is.
                const name = h('span', null);
                setUserText(name, s.token.label ?? t('pkg.bar.token.plain', { id: s.token.short }));
                tk = (s.token.amount === '' ? '' : `${s.token.amount} `) + name.textContent;
            }
            say.textContent = joinSentence([next, tk], LANG_INFO[getLang()]?.locale);
        }
        hideTray();
        el.hidden = zone.hidden && !g && (rowsOf(s)?.length ?? 0) === 0;
        shown = s;
        setRows(rowsOf(s));
        count(s);
    };
    /**
     * The rows the button opens, or null (no button). While some gift is still there; and, with every gift gone, where
     * the card has the receivers' board to show (a link of several gifts): who took them is still worth a look, and the
     * card opens on it. Nothing is read until it is pressed. Without the board, a link whose gifts are all gone has
     * nothing to press. Gifts held are counted where some are still there to be held: the rows stay.
     */
    const rowsOf = (s: BarState): readonly BarRow[] | null =>
        s.g === 'left' || s.g === 'list' || s.g === 'held' || (s.g === 'none' && tab !== null) ? (s.list ?? null) : null;

    // ---- The list ----
    const setRows = (next: readonly BarRow[] | null): void => {
        rows = next !== null && next.length > 0 ? next : null;
        if (rows === null) {
            const had = moreEl !== null && (moreEl === document.activeElement || card?.el.contains(document.activeElement) === true);
            close(false);
            moreEl?.remove();
            // The focus was on the button or in the card: it stays on the bar, not lost with them.
            if (had && el.isConnected) {
                el.tabIndex = -1;
                el.focus({ preventScroll: true });
            }
            return;
        }
        const more = moreBtn();
        if (more.parentNode !== el) el.insertBefore(more, say);
        if (card) card.set(rows);
    };
    /** What the card stands against, as wide as it: the bar, or the line of the page its button alone stands at the end of. */
    const boxOf = (): DOMRect => ((shown?.g === 'list' ? el.parentElement : null) ?? el).getBoundingClientRect();
    /** Follows the bar while the card is open (the capsule moves and grows): one box read a frame, and only then. */
    let last = '';
    /** Where the card's room ends at the top (under the top bar), looked up once an opening. */
    let floor = 0;
    /** Until when a scroll asked for by `open` may still be moving the bar. */
    let settleUntil = 0;
    /** The capsule's scroller the bar sits in, if any (looked up once an opening): the bar is in view only inside it. */
    let scroller: Element | null = null;
    /**
     * The side of the bar the card stands on: picked once an opening (see `pickSide`), and again only when the side in
     * use has less than `LIST_ROOM` while the other has `LIST_SIDE_ROOM` (else it closes), so it never flaps. Outside a
     * capsule it goes below only when picked, never while followed.
     */
    let side: ListSide = 'above';
    /** A scroll asked for by `open` is moving the bar: the side is picked again once, when it has settled. */
    let repick = false;
    const follow = (): void => {
        frame = 0;
        const more = moreEl;
        if (!isOpen || !card || !more) return;
        if (!more.isConnected || more.closest('[hidden]') !== null) return close(false);
        const r = boxOf();
        if (r.width === 0) return close(false);
        // Gone from view (hidden, scrolled away inside the capsule or off the screen), or no room left above it under
        // the top bar: closed, never left floating where the bar is not. What is in view is what is really visible
        // (the visual viewport, without a phone's toolbars), and inside the capsule what its scroller shows.
        const vv = window.visualViewport;
        let top = vv ? vv.offsetTop : 0;
        let bottom = vv ? vv.offsetTop + vv.height : document.documentElement.clientHeight || window.innerHeight;
        const s = scroller?.isConnected === true ? scroller.getBoundingClientRect() : null;
        if (s && s.height > 0) {
            top = Math.max(top, s.top);
            bottom = Math.min(bottom, s.bottom);
        }
        // While the page is still moving the bar (a scroll asked for by `open`, a phone's toolbars coming or going),
        // it is followed, not closed.
        const settling = Date.now() < settleUntil;
        if (!settling) {
            if (r.bottom <= top || r.top >= bottom) return close(false);
            const rooms = listRooms(r, floor, listViewBottom());
            if (repick) {
                repick = false;
                side = pickSide(rooms);
            }
            // No room left on the card's side (above: under the top bar; below: over the bottom of what is visible):
            // the other side if it has room for about three rows, else closed. On a page outside a capsule a card
            // above a bar scrolled up under the top bar closes, as before: it never comes down over the slide or the
            // answer the page was scrolled to.
            if (rooms[side] < LIST_ROOM) {
                const other: ListSide = side === 'above' ? 'below' : 'above';
                if (rooms[other] < LIST_SIDE_ROOM || (other === 'below' && !scroller)) return close(false);
                side = other;
            }
        }
        const a = more.getBoundingClientRect();
        const key = `${side}|${r.left}|${r.top}|${r.width}|${a.left}|${a.width}|${window.innerHeight}|${vv?.offsetTop}|${vv?.height}|${vv?.scale}`;
        if (key !== last) {
            last = key;
            card.place(r, a, floor, side);
        }
        frame = requestAnimationFrame(follow);
    };
    /** The visible part of the page changed size or moved (a toolbar shown or hidden): followed a while, not closed. */
    const onView = (): void => {
        settleUntil = Math.max(settleUntil, Date.now() + SETTLE_MS);
    };
    /** `keys`: opened from the keyboard, so the focus goes to the first row's button; else to the card itself. */
    function open(keys = false): void {
        if (rows === null || isOpen) return;
        if (!card) {
            card = barList(listId, rows, () => close(true));
            card.setTab(tab);
        }
        else card.set(rows);
        // Every gift gone: the card opens on who took them (the list of gifts stays its first tab, a press away).
        if (shown?.g === 'none') card.pick(true);
        isOpen = true;
        const more = moreBtn();
        more.setAttribute('aria-expanded', 'true');
        more.setAttribute('aria-controls', listId);
        el.dataset.open = 'yes';
        document.body.append(card.el);
        last = '';
        // Followed only where there is a layout (a bar of no size at the start has none: nothing to follow).
        const r = boxOf();
        floor = listFloor();
        scroller = el.closest('.cap-scroll');
        settleUntil = 0;
        // Too little room above the bar for about three rows: below it, if there is more room there.
        const rooms = listRooms(r, floor, listViewBottom());
        side = pickSide(rooms);
        repick = false;
        // The bar too near the top (the page scrolled down to the slide or the answer): it is brought to the middle
        // first, so the card has room above it, then followed; the side is picked again once that scroll has settled
        // (the page may not have been able to move it). Not in a capsule whose bar has room below: the capsule cannot
        // scroll its bar lower, and the card opens below it at once.
        if (r.width > 0 && rooms.above < LIST_SIDE_ROOM && !(scroller && side === 'below') && typeof el.scrollIntoView === 'function') {
            const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
            el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
            settleUntil = Date.now() + SETTLE_MS;
            side = 'above';
            repick = true;
        }
        if (typeof requestAnimationFrame === 'function' && r.width > 0) follow();
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('focusin', onFocus, true);
        window.visualViewport?.addEventListener('resize', onView);
        window.visualViewport?.addEventListener('scroll', onView);
        (keys ? (card.first() ?? card.el) : card.el).focus({ preventScroll: true });
    }
    /** `focus`: the focus goes back to the button (it was in the card, or the close was asked for from it). */
    function close(focus: boolean): void {
        if (!isOpen) return;
        isOpen = false;
        const inside = card !== null && card.el.contains(document.activeElement);
        const more = moreBtn();
        more.setAttribute('aria-expanded', 'false');
        more.removeAttribute('aria-controls');
        delete el.dataset.open;
        if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
        frame = 0;
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('focusin', onFocus, true);
        window.visualViewport?.removeEventListener('resize', onView);
        window.visualViewport?.removeEventListener('scroll', onView);
        scroller = null;
        // Back on its first tab: the second (the receivers' board) reads nothing more.
        card?.shut();
        card?.el.remove();
        if ((focus || inside) && more.isConnected) more.focus({ preventScroll: true });
    }
    const within = (n: EventTarget | null): boolean => n instanceof Node && (card?.el.contains(n) === true || moreEl?.contains(n) === true);
    /** A press outside the card and the button closes it; the focus is not taken from where that press puts it. */
    const onDown = (e: Event): void => {
        if (!within(e.target)) close(false);
    };
    /**
     * The focus gone elsewhere (a tab past the card, a field taken): the card is not left floating. Looked at once the
     * move is over: a copy puts the focus on a hidden field for a moment and gives it back at once, and a focus that
     * lands nowhere (the page itself) takes nothing away from the card.
     */
    const onFocus = (e: Event): void => {
        if (within(e.target) || isCopyField(e.target)) return;
        queueMicrotask(() => {
            const at = document.activeElement;
            if (!isOpen || at === null || at === document.body || at === document.documentElement || within(at) || isCopyField(at)) return;
            close(false);
        });
    };
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            e.preventDefault();
            close(true);
            return;
        }
        const more = moreEl;
        if (e.key !== 'Tab' || !card || !more) return;
        // The card stands after the button for the keyboard, wherever it is in the page: back from its first control
        // is the button; on from its last is what follows the button.
        const stops = [...card.el.querySelectorAll<HTMLElement>('button, [tabindex="0"]')].filter(b => !b.hidden && b.closest('[hidden]') === null && b.tabIndex >= 0);
        const at = document.activeElement;
        if (e.shiftKey && (at === stops[0] || at === card.el)) {
            e.preventDefault();
            more.focus();
        } else if (!e.shiftKey && at === stops[stops.length - 1]) {
            e.preventDefault();
            const next = after(more);
            close(false);
            (next ?? more).focus();
        } else if (!e.shiftKey && at === more) {
            e.preventDefault();
            stops[0]?.focus();
        }
    };

    function measure(): void {
        if (gone || el.hidden || typeof el.getBoundingClientRect !== 'function') return;
        // Never while hidden (itself, or inside something hidden, or not on the page): a box with no size would be
        // fitted to nothing. It is fitted again when it is shown (`fit`).
        const own = el.getBoundingClientRect();
        if (own.width === 0 || own.height === 0) return;
        const hasLabel = !lab.hidden;
        const withMore = moreEl !== null && moreEl.parentNode === el;
        const bad = (f: Fit): boolean => {
            el.dataset.fit = FITS[f];
            if (f === 3) return false;
            const zr = zone.getBoundingClientRect();
            if (zr.width === 0) return false;
            const over = !l2.hidden && fig.textContent !== '' && unit.getBoundingClientRect().right > zr.right + 0.5;
            // More than one line of words (a line is 15 px at 1.3), beside the gate.
            const wrapped = !gate.hidden && words.getBoundingClientRect().height > 26;
            // The token's text is what is cut short (with an ellipsis), never its row: the row is as wide as it is given.
            // Counted only where a smaller fit gives it room (the list's button as an icon, the gate stacked); else
            // the XEC line would lose its words while the token stays as cut.
            const text = tray.hidden || (!withMore && gate.hidden) ? null : tray.querySelector('.sbar-tray-text');
            const tight = text !== null && text.scrollWidth > text.clientWidth + 1;
            // Beside the list's button the state stays on one line.
            const squeezed = withMore && words.getBoundingClientRect().height > 26;
            return over || wrapped || tight || squeezed;
        };
        // The list's button takes its room first: with its word where it fits (never beside the gate), else its icon.
        let f: Fit;
        if (!withMore) {
            delete el.dataset.more;
            f = pickFit(bad, hasLabel);
        } else {
            el.dataset.more = gate.hidden ? 'label' : 'icon';
            f = pickFit(bad, hasLabel);
            if (el.dataset.more === 'label' && f !== 0) {
                el.dataset.more = 'icon';
                const g = pickFit(bad, hasLabel);
                if (g < f) f = g;
                else el.dataset.more = 'label';
            }
        }
        el.dataset.fit = FITS[f];
        // The halftone lives in the free end, right of the last word or figure, when there are 44 px of it.
        let free = 0;
        let at = 0;
        let end = 0;
        if (f !== 3) {
            const box = el.getBoundingClientRect();
            let right = zone.getBoundingClientRect().left;
            for (const n of [words, l2.hidden ? null : unit, tray.hidden ? null : tray.querySelector('.sbar-tray-text'), gate.hidden ? null : gate]) {
                const r = n?.getBoundingClientRect();
                if (r && r.width > 0) right = Math.max(right, r.right);
            }
            // Beside the list's button the halftone ends before it, never under it.
            const pill = withMore ? moreEl!.getBoundingClientRect() : null;
            end = pill && pill.width > 0 ? Math.round(box.right - pill.left + 8) : 0;
            free = (end > 0 ? box.right - end : box.right - 1.5) - (right + 18);
            at = Math.round(right + 18 - box.left);
        }
        // Custom properties, never a style attribute of its own; dropped with the motif so no old width lingers.
        if (free >= 44) el.style.setProperty('--motif-left', `${at}px`);
        else el.style.removeProperty('--motif-left');
        if (free >= 44 && end > 0) el.style.setProperty('--motif-right', `${end}px`);
        else el.style.removeProperty('--motif-right');
        el.dataset.motif = free >= 44 ? 'on' : 'off';
        el.dataset.motifEnd = free >= 44 && end > 0 ? 'pill' : 'edge';
    }
    function fit(): void {
        if (gone) return;
        const mine = ++fitting;
        const run = (): void => {
            if (mine === fitting) measure();
        };
        // After the fonts are in (their widths decide), and once layout has settled.
        const ready = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts?.ready;
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => (ready ? void ready.then(run, run) : run()));
        else run();
    }
    const onResize = (): void => fit();
    if (typeof window !== 'undefined') window.addEventListener('resize', onResize);

    return {
        el,
        set(s) {
            paint(s);
            fit();
        },
        fit,
        live(on) {
            own = on;
            hideTray();
            if (on) {
                say.setAttribute('role', 'status');
                say.setAttribute('aria-live', 'polite');
            } else {
                say.removeAttribute('role');
                say.removeAttribute('aria-live');
            }
        },
        hide() {
            said = '';
            say.textContent = '';
            el.hidden = true;
            shown = null;
            setRows(null);
            // Stepping aside says nothing of how many are left: the badge keeps its count, and may show it now.
            count();
        },
        get open() {
            return isOpen;
        },
        setTab(next) {
            tab = next;
            card?.setTab(next);
            // Whether a bar with no gift left has its button depends on the tab.
            if (shown !== null) setRows(rowsOf(shown));
        },
        badge: badge.el,
        count,
        destroy() {
            gone = true;
            close(false);
            card?.destroy();
            card = null;
            if (typeof window !== 'undefined') window.removeEventListener('resize', onResize);
        },
    };
}
