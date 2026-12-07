/*
 * The room beside a countdown: where it is wide enough, a small drawn character keeps whoever waits company
 * (`waitCast.ts`, fetched only then, and from here alone). It is never in the way: it stands where nothing else does,
 * out of the flow, so it moves no word to another line; where there is no such place there is none, and nothing is
 * fetched.
 *
 * The place is worked out and its room kept before the drawing is asked for, so that nothing moves when it arrives.
 */
import { h } from './dom';
import type { Dispose } from './dom';

/** Beside the figure, large (a wide screen) or middling; or at the end of the label's row above the figure, small or smaller. */
export type Spot = 'l' | 'm' | 's' | 'xs';
const W: Record<Spot, number> = { l: 200, m: 150, s: 116, xs: 96 };
/** Every drawing is twice as wide as it is high. */
const highOf = (s: Spot): number => W[s] / 2;
/** At the end of the label's row, not beside the figure. */
const onRow = (s: Spot): boolean => s === 's' || s === 'xs';
/** The most height a character may add to the block, in pixels, so that it stays clear of what is above. */
const ADD: Record<Spot, number> = { l: 26, m: 0, s: 20, xs: 20 };
/** A character that is not there yet needs this much more room than one that is, so that it does not come and go. */
const SLACK = 12;
/** How much of a drawing's field is bare at its left, at every moment of its loop. */
const BARE = 0.1;
/** Kept between the character and what stands above the block, or ends before it. */
const CLEAR = 3;

export interface RoomIn {
    /** The block's width, and those of the figure's and the label's own text. */
    readonly width: number;
    readonly figure: number;
    readonly label: number;
    /** The lower edges of the figure and the label, from the top of the block. */
    readonly figureEnd: number;
    readonly labelEnd: number;
    /** The free height above the block. */
    readonly above: number;
    readonly wide: boolean;
    /** Nothing may be added to the block's height. */
    readonly flat: boolean;
    /** The place taken now. */
    readonly now: Spot | null;
}

/** Where a character has room, and the height to add to the block for it; null: nowhere. Pure. */
export function roomFor(o: RoomIn): { spot: Spot; add: number } | null {
    for (const spot of ['l', 'm', 's', 'xs'] as const) {
        if (spot === 'l' && !o.wide) continue;
        const [text, end] = onRow(spot) ? [o.label, o.labelEnd] : [o.figure, o.figureEnd];
        if (o.width - text < W[spot] + (o.now === spot ? 0 : SLACK)) continue;
        // Beside the figure it is as high as the label's row too: a long label may reach the bare edge of its field, no drawing.
        if (!onRow(spot) && o.width - o.label < W[spot] * (1 - BARE) + CLEAR) continue;
        const add = Math.max(0, Math.ceil(highOf(spot) - end - Math.max(0, o.above - CLEAR)));
        if (add <= (o.flat ? 0 : ADD[spot])) return { spot, add };
    }
    return null;
}

export interface WaitRoom {
    /** The figure says something else: measured again only where its length changed, so not at every second. */
    changed(): void;
    stop: Dispose;
}

export function waitRoom(block: HTMLElement, label: HTMLElement, figure: HTMLElement): WaitRoom {
    const slot = h('div', { class: 'wait-slot', 'aria-hidden': 'true' });
    let spot: Spot | null = null;
    let added = 0;
    let stopped = false;
    /** The drawings could not be fetched: none is shown, and nothing is said of it. */
    let failed = false;
    let off: Dispose = () => {};
    let shape = '';
    let width = 0;

    const textWidth = (p: HTMLElement): number => {
        const r = document.createRange();
        r.selectNodeContents(p);
        return r.getBoundingClientRect().width;
    };
    /** The free height between the block and what stands above it. */
    const above = (): number => {
        let at: Element = block;
        let x: Element | null = null;
        // The first thing in a box of its own is under what stands above that box.
        while (x === null && at.parentElement !== null && !at.matches('.cap-inner')) {
            x = at.previousElementSibling;
            while (x !== null && x.getBoundingClientRect().height === 0) x = x.previousElementSibling;
            at = at.parentElement;
        }
        return x === null ? 0 : block.getBoundingClientRect().top - x.getBoundingClientRect().bottom;
    };
    /** The panel shows all it holds now, and would not with so much more. */
    const overflows = (add: number): boolean => {
        const inner = block.closest<HTMLElement>('.cap-inner');
        if (add <= added || inner === null) return false;
        const most = window.innerHeight * (isWide() ? 0.86 : 0.6);
        return inner.offsetHeight <= most && inner.offsetHeight + add - added > most;
    };
    const isWide = (): boolean => typeof matchMedia === 'function' && matchMedia('(min-width: 960px)').matches;

    function leave(): void {
        off();
        off = () => {};
        slot.remove();
        block.style.removeProperty('padding-top');
        spot = null;
        added = 0;
    }
    function measure(): void {
        if (stopped) return;
        width = block.clientWidth;
        if (failed || width === 0 || label.hidden || figure.hidden) return leave();
        const ends = { figureEnd: figure.offsetTop + figure.offsetHeight - added, labelEnd: label.offsetTop + label.offsetHeight - added };
        const inside = { width, figure: textWidth(figure), label: textWidth(label), ...ends, above: above(), wide: isWide(), now: spot };
        // Above a question nothing is added: its answer box would be pushed down.
        let at = roomFor({ ...inside, flat: block.closest('.timed-wrap') !== null });
        if (at !== null && overflows(at.add)) at = roomFor({ ...inside, flat: true });
        if (at === null) return leave();
        if (at.add > 0) block.style.setProperty('padding-top', `${at.add}px`);
        else block.style.removeProperty('padding-top');
        slot.dataset.spot = at.spot;
        slot.style.setProperty('top', `${at.add + (onRow(at.spot) ? ends.labelEnd : ends.figureEnd) - highOf(at.spot)}px`);
        added = at.add;
        spot = at.spot;
        if (slot.parentNode === block) return;
        block.append(slot);
        void import('./waitCast').then(
            m => {
                if (stopped || slot.parentNode !== block) return;
                off();
                off = m.attach(slot);
            },
            () => {
                failed = true;
                if (!stopped) leave();
            },
        );
    }

    // Told of the block's size once at the start too, before anything is painted.
    const ro =
        typeof ResizeObserver === 'function'
            ? new ResizeObserver(() => {
                  if (block.clientWidth !== width) measure();
              })
            : null;
    ro?.observe(block);
    void document.fonts?.ready?.then(() => ro !== null && measure());
    return {
        changed() {
            const now = `${[...(figure.textContent ?? '')].length} ${label.hidden} ${figure.hidden}`;
            if (now === shape) return;
            shape = now;
            if (ro !== null && block.isConnected) measure();
        },
        stop() {
            if (stopped) return;
            stopped = true;
            ro?.disconnect();
            leave();
        },
    };
}
