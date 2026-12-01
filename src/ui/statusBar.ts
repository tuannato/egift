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
 */
import { formatXec } from '../core';
import { LANG_INFO, getLang, t } from '../i18n';
import { h, svg } from './dom';
import { tokenIcon } from './tokens';
import { setUserText } from './text';
import '../styles/bar.css';

/** What the bar draws. `g` null: no gift zone (only the gate). */
export interface BarState {
    readonly g: 'reading' | 'readingMany' | 'there' | 'left' | 'none' | null;
    /** Gifts still there, and (with `n`) how many the link holds. */
    readonly k?: number;
    readonly n?: number;
    /** Some gift could not be read: `k` is "at least". */
    readonly least?: boolean;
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
    destroy(): void;
}

const FITS = ['a', 'a-short', 'a-small', 'b'] as const;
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
    return mk([svg('circle', { cx: 6, cy: 6, r: 4.2, fill: 'var(--accent)' })]);
}

/** The state in words: `short` for the box, the whole sentence for the one who listens. */
function wordsOf(s: BarState, short: boolean): string {
    const k = s.k ?? 0;
    switch (s.g) {
        case 'reading':
            return t('pkg.check.reading');
        case 'readingMany':
            return t('pkg.check.reading.many');
        case 'there':
            return t('pkg.check.there');
        case 'none':
            return t(short ? 'pkg.many.none.short' : 'pkg.many.none');
        case 'left':
            if (s.least === true) return t('pkg.bar.left.least', { k });
            return t(short ? 'pkg.many.left.short' : 'pkg.many.left', { k, n: s.n ?? k });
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
    const l2 = h('div', { class: 'sbar-l2', 'aria-hidden': 'true', hidden: true }, lab, fig, unit);
    const slot = h('span', { class: 'sbar-slot', 'aria-hidden': 'true' }, h('span', { class: 'sbar-ph' }, '◆'));
    // Not in the live sentence (see `sentenceOf`): plain text, read where it stands. The picture is aria-hidden.
    const tray = h('div', { class: 'sbar-tray', hidden: true }, slot);
    const zone = h('div', { class: 'sbar-zone' }, l1, l2, tray);
    // Mounted empty and filled after, so that a screen reader hears it arrive.
    const say = h('p', { class: 'sbar-say', ...(live ? { role: 'status', 'aria-live': 'polite' } : {}) });
    const el = h('div', { class: 'sbar', 'data-tone': 'ok', 'data-fit': 'a', hidden: true }, motif, gate, arrow, zone, say);

    let said = '';
    const hideTray = (): void => (own ? tray.removeAttribute('aria-hidden') : tray.setAttribute('aria-hidden', 'true'));
    let fitting = 0;
    let gone = false;
    let iconFor = '';

    const setTray = (tk: BarToken | null | undefined, room: boolean): void => {
        tray.hidden = !tk && !room;
        tray.dataset.wait = !tk && room ? 'yes' : 'no';
        if (!tk) {
            iconFor = '';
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
        if (iconFor !== tk.tokenId) {
            iconFor = tk.tokenId;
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
        zone.hidden = s.g === null;
        if (s.g !== null) {
            l1.replaceChildren(glyph(s.g), words);
            words.textContent = wordsOf(s, true);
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
        el.hidden = s.g === null && !g;
    };

    function measure(): void {
        if (gone || el.hidden || typeof el.getBoundingClientRect !== 'function') return;
        // Never while hidden (itself, or inside something hidden, or not on the page): a box with no size would be
        // fitted to nothing. It is fitted again when it is shown (`fit`).
        const own = el.getBoundingClientRect();
        if (own.width === 0 || own.height === 0) return;
        const hasLabel = !lab.hidden;
        const bad = (f: Fit): boolean => {
            el.dataset.fit = FITS[f];
            if (f === 3) return false;
            const zr = zone.getBoundingClientRect();
            if (zr.width === 0) return false;
            const over = !l2.hidden && fig.textContent !== '' && unit.getBoundingClientRect().right > zr.right + 0.5;
            // More than one line of words (a line is 15 px at 1.3), beside the gate.
            const wrapped = !gate.hidden && words.getBoundingClientRect().height > 26;
            const tight = !tray.hidden && tray.scrollWidth > tray.clientWidth + 1;
            return over || wrapped || tight;
        };
        const f = pickFit(bad, hasLabel);
        el.dataset.fit = FITS[f];
        // The halftone lives in the free end, right of the last word or figure, when there are 44 px of it.
        let free = 0;
        let at = 0;
        if (f !== 3) {
            const box = el.getBoundingClientRect();
            let right = zone.getBoundingClientRect().left;
            for (const n of [words, l2.hidden ? null : unit, tray.hidden ? null : tray.querySelector('.sbar-tray-text'), gate.hidden ? null : gate]) {
                const r = n?.getBoundingClientRect();
                if (r && r.width > 0) right = Math.max(right, r.right);
            }
            free = box.right - 1.5 - (right + 18);
            at = Math.round(right + 18 - box.left);
        }
        // A custom property, never a style attribute of its own; dropped with the motif so no old width lingers.
        if (free >= 44) el.style.setProperty('--motif-left', `${at}px`);
        else el.style.removeProperty('--motif-left');
        el.dataset.motif = free >= 44 ? 'on' : 'off';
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
        },
        destroy() {
            gone = true;
            if (typeof window !== 'undefined') window.removeEventListener('resize', onResize);
        },
    };
}
