/*
 * The rounds of a guarded link, on the screens that wait for one: a line with a station for each round, its time under
 * it, that fills as the time passes; and one sentence that says the same in words. The drawing is for the eye alone:
 * the sentence is what a screen reader is given, and on a screen whose countdown is to another moment it is the only
 * thing that says when the round is.
 *
 * Every station stands at a time of the giver's rule, never at the moment the screen counts down to: with a draw that
 * moment may be the end of a winner's time to come, which is no round.
 *
 * Part of the guarded link's own piece (`guardReceiver.ts`), and fetched with it.
 */
import type { RuleWhen } from '../core/guard/rule';
import { getLang, localeOf, t } from '../i18n';
import { h, svg } from './dom';
import type { Dispose } from './dom';
import { fmtClock } from './timedText';
import '../styles/guardwait.css';

export type Drip = Extract<RuleWhen, { kind: 'drip' }>;

/** How many rounds hand out all `count` gifts of a link. */
export const roundsOf = (w: Pick<Drip, 'k'>, count: number): number => Math.ceil(count / w.k);

export interface RoundsIn {
    readonly rule: Drip;
    readonly count: number;
    /** The guard's clock. */
    readonly now: number;
    /** The moment the screen counts down to. */
    readonly until: number;
    /** The round to come, or the one under way (its draw is on). */
    readonly show: 'next' | 'now';
    /** When this tab first saw the link, on the guard's clock: where the line starts to fill before the first round. */
    readonly seen: number;
    /** Whether `n` stations in a row have room for their times. */
    readonly fits: (n: number) => boolean;
}

export interface Station {
    /** Which round, from 0; -1 is where the line starts, before the first round, and is no round. */
    readonly j: number;
    /** When it begins. */
    readonly t: number;
    /** Where on the line, in hundredths of its length. */
    readonly x: number;
    readonly s: 'start' | 'done' | 'mark' | 'ahead';
}

export interface RoundsView {
    /** The round the line points at, from 0, and when it begins. */
    readonly n: number;
    readonly t: number;
    /** Of how many. */
    readonly total: number;
    readonly stations: readonly Station[];
    /** Rounds that are there and not drawn: how many, and where the line says so. */
    readonly gap: { readonly n: number; readonly x: number } | null;
    /** How far the line is filled, in hundredths of its length. */
    readonly fill: number;
}

/** Up to so many rounds each has a station; beyond that, only those around the one to come and the last. */
const EVERY_ONE = 6;

/**
 * What to draw; null for no line: a single round, or no round left to come.
 *
 * The round is never counted past the moment the screen waits for. At that moment the page asks the guard, and the old
 * screen stands until the answer is here: by the bare clock it would point at the round after, and say to somebody who
 * is just being handed a gift of this one that they missed it. What the line fills may reach the station, no further.
 */
export function roundsView(o: RoundsIn): RoundsView | null {
    const { t: first, everySec } = o.rule;
    const total = roundsOf(o.rule, o.count);
    if (!(total >= 2)) return null;
    const when = (j: number): number => first + j * everySec;
    const now = Math.min(o.now, o.until - 1);
    const past = Math.floor((now - first) / everySec);
    const n = o.show === 'now' ? Math.min(total - 1, Math.max(0, past)) : now < first ? 0 : past + 1;
    if (n >= total) return null;
    // How much of the way from the station before to this one has passed. Of a round under way, all of it.
    const from = n === 0 ? Math.min(o.seen, first - 1) : when(n - 1);
    const part = o.show === 'now' ? 1 : Math.min(1, Math.max(0, (o.now - from) / (when(n) - from)));
    const station = (j: number, x: number): Station => ({ j, x, t: j < 0 ? from : when(j), s: j < 0 ? 'start' : j < n ? 'done' : j === n ? 'mark' : 'ahead' });
    const view = (stations: Station[], gap: RoundsView['gap']): RoundsView => {
        const to = stations.findIndex(s => s.j === n);
        const a = stations[to - 1]!.x;
        return { n, t: when(n), total, stations, gap, fill: a + (stations[to]!.x - a) * part };
    };

    if (total <= EVERY_ONE && o.fits(total)) return view(Array.from({ length: total + 1 }, (_, i) => station(i - 1, (i / total) * 100)), null);

    // The round before (or the start of the line), this one, the next, and the last.
    const js = [n - 1, n, ...(n + 1 < total ? [n + 1] : [])];
    let hidden = 0;
    if (n + 2 < total) {
        hidden = total - 1 - (n + 2);
        // One round left out would be said in as much room as it takes itself.
        if (hidden === 1) js.push(n + 2);
        js.push(total - 1);
    }
    // The line starts a little before the first station, unless that is the start itself.
    const x0 = n === 0 ? 0 : 8;
    if (hidden > 1) return view(js.map((j, i) => station(j, [x0, 36, 58, 100][i]!)), { n: hidden, x: 78 });
    return view(js.map((j, i) => station(j, x0 + ((100 - x0) * i) / (js.length - 1))), null);
}

/** The narrowest a station's time may stand in, in pixels: an hour and minute, and room to tell it from the next. The last one's time ends with the line instead of standing in its middle, and so comes closer to the one before. */
const STEP_PX = 50;
/** The least room left and right of "+61 rounds". */
const GAP_PX = 6;

const dayOf = (sec: number): string => new Date(sec * 1000).toDateString();
/** Day and month in figures, as short as the language has them: with no room between and no dot after them (Korean has both), so that the days of rounds that stand close do not run into one another. */
function fmtDayShort(sec: number): string {
    try {
        return new Intl.DateTimeFormat(localeOf(getLang()), { day: 'numeric', month: 'numeric' }).format(new Date(sec * 1000)).replace(/\s+|\.$/g, '');
    } catch {
        return '';
    }
}

/** What the line asks for at each repaint; null: no line now. `say`: the sentence; `more`: what stands after it, quieter ('': nothing). */
export interface RoundsNow extends Omit<RoundsIn, 'fits'> {
    readonly say: (v: RoundsView) => string;
    readonly more: (v: RoundsView) => string;
}

export interface RoundsLine {
    readonly el: HTMLElement;
    /** As the seconds pass: nothing is measured. */
    tick(): void;
    stop: Dispose;
}

export function roundsLine(read: () => RoundsNow | null): RoundsLine {
    const fill = h('span', { class: 'rounds-fill' });
    const line = h('div', { class: 'rounds-line' }, fill);
    const strong = h('span', { class: 'strong' });
    const quiet = h('span', { class: 'rounds-more' });
    const el = h('div', { class: 'rounds', hidden: true }, h('div', { class: 'rounds-box', 'aria-hidden': 'true' }, line), h('p', { class: 'rounds-say' }, h('span', { class: 'rounds-parts' }, strong, ' ', quiet)));
    /** The line's width as last measured; 0: not known (then it is taken to be wide). */
    let width = 0;
    let drawn = '';
    let filled = '';
    const set = (x: HTMLElement, text: string): void => {
        // Set only when it changes: the screen is a live region, and the same words put in again may be read out again.
        if (x.textContent !== text) x.textContent = text;
    };

    function draw(v: RoundsView): void {
        const nodes: HTMLElement[] = [];
        const at = (x: HTMLElement, left: number): HTMLElement => {
            x.style.setProperty('left', `${Math.round(left * 100) / 100}%`);
            nodes.push(x);
            return x;
        };
        // A time on another day than the one before it says its day too; the first is held against today.
        let day = dayOf(Date.now() / 1000);
        let days = 0;
        for (const s of v.stations) {
            const last = s.j === v.total - 1;
            at(h('span', { class: `rounds-st rounds-st--${s.s}` }, s.s === 'done' ? svg('svg', { viewBox: '0 0 10 10', width: 10, height: 10 }, svg('path', { d: 'M2 5.2 4.2 7.6 8 2.8', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' })) : null), s.x);
            if (s.s === 'start') continue;
            const other = dayOf(s.t) !== day;
            day = dayOf(s.t);
            if (other) days += 1;
            at(h('span', { class: `rounds-lb${s.s === 'mark' ? ' rounds-lb--mark' : ''}${last ? ' rounds-lb--last' : ''}` }, fmtClock(s.t), other ? h('span', { class: 'rounds-day' }, fmtDayShort(s.t)) : null), s.x);
        }
        let more: HTMLElement | null = null;
        if (v.gap !== null) {
            at(h('span', { class: 'rounds-gap' }, '· · ·'), v.gap.x);
            more = at(h('span', { class: 'rounds-lb' }, t('gd.rounds.more', { n: v.gap.n })), v.gap.x);
        }
        line.replaceChildren(fill, ...nodes);
        // The one day is that of the round the sentence names, which says it: it is not said twice.
        if (days === 1) line.querySelector('.rounds-lb--mark .rounds-day')?.remove();
        el.classList.toggle('rounds--days', line.querySelector('.rounds-day') !== null);
        line.classList.toggle('rounds-line--gap', v.gap !== null);
        if (more === null || width === 0) return;
        const r = more.getBoundingClientRect();
        for (const x of line.querySelectorAll('.rounds-lb')) {
            if (x === more) continue;
            const o = x.getBoundingClientRect();
            if (o.left < r.right + GAP_PX && r.left < o.right + GAP_PX) {
                more.textContent = `+${v.gap!.n}`;
                return;
            }
        }
    }

    function tick(): void {
        const o = read();
        const v = o === null ? null : roundsView({ ...o, fits: n => width === 0 || width / n >= STEP_PX });
        el.hidden = v === null;
        if (o === null || v === null) return;
        const { fill: to, ...rest } = v;
        // The day is part of what is drawn: a line that stands past midnight says other days.
        const key = JSON.stringify([rest, width, dayOf(Date.now() / 1000)]);
        if (key !== drawn) {
            drawn = key;
            draw(v);
        }
        const next = `${Math.round(to * 10) / 10}%`;
        if (next !== filled) fill.style.setProperty('width', (filled = next));
        set(strong, o.say(v));
        set(quiet, o.more(v));
    }

    // Told of every change of the line's width, and once at the start, before anything is painted.
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
        const w = line.clientWidth;
        if (w === width) return;
        width = w;
        tick();
    }) : null;
    ro?.observe(line);
    return { el, tick, stop: () => ro?.disconnect() };
}
