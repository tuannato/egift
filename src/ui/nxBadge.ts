/*
 * The small count of a shared link's gifts ("9/12") on the gift's own screen: a pill on the panel's top edge, at its
 * right, with a small gift box. It stands where the status bar is not on the panel to say how many are left (the gift
 * opened, taken home, or a guarded link's gift on screen), and steps aside where the bar is.
 *
 * It reads nothing: the status bar hands it what the bar was told (`statusBar.ts`). It stands over the panel and
 * takes no room in it (absolute in the capsule, never in its scroll). Screen readers hear the bar's own words.
 */
import { t } from '../i18n';
import { h, svg } from './dom';
import '../styles/nx.css';

/** How many gifts are left (`k`) of how many (`n`); `about`: a guarded link's server may still count some that are gone. */
export interface NxFigure {
    readonly k: number;
    readonly n: number;
    readonly about?: boolean;
}

export interface NxBadge {
    readonly el: HTMLElement;
    /** What it says (null: no count it is sure of), and whether it may show (false: the bar is on the panel and says it). */
    say(f: NxFigure | null, show: boolean): void;
}

export function nxBadge(): NxBadge {
    const fig = h('span', { class: 'nx-fig' });
    // A small box with its ribbon, drawn in the wrapper's accent.
    const box = svg('svg', { class: 'nx-box', viewBox: '0 0 12 12', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M1.5 5h9v5.5h-9zM1 3h10v2H1zM6 3v7.5M6 3C5 1 3 1 3.4 2.4 3.7 3 6 3 6 3zM6 3c1-2 3-2 2.6-.6C8.3 3 6 3 6 3z' }));
    // One picture to a screen reader, named by the bar's own words; the box and the figure inside it are not read.
    const el = h('div', { class: 'nx', role: 'img', hidden: true }, box, fig);
    return {
        el,
        say(f, show) {
            el.hidden = f === null || !show;
            if (f === null) return;
            fig.textContent = `${f.about === true ? '≈' : ''}${f.k}/${f.n}`;
            el.setAttribute('aria-label', t(f.about === true ? 'pkg.bar.left.about' : 'pkg.many.left.short', { k: f.k, n: f.n }));
        },
    };
}
