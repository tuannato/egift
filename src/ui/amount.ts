import { h } from './dom';
import { explorerRef } from './explorer';
import { noteSvg } from './note';
import { odometer, odometerLength } from './odometer';
import { prefersReducedMotion } from './stageCard';

/** An address where money is sent, as a take shows it before the press: its start and its end, never the whole of it. */
export function shortDest(to: string): string {
    const body = to.replace(/^ecash:/i, '');
    return `${body.slice(0, 6)}…${body.slice(-4)}`;
}

/** `ecash:qz8t…05zx` → `qz8t…05zx`: the reference for a package. Public data. */
export function shortId(address: string): string {
    const bare = address.includes(':') ? address.slice(address.indexOf(':') + 1) : address;
    return bare.length <= 10 ? bare : bare.slice(0, 4) + '…' + bare.slice(-4);
}

/** How wide a figure is, in digit widths: a separator takes about half a digit. Pure. */
export function figureWidth(text: string): number {
    let w = 0;
    for (const ch of text) w += ch >= '0' && ch <= '9' ? 1 : 0.5;
    return Math.max(w, 2);
}

export interface AmountOpts {
    /** The formatted amount, e.g. `1.234.567,89`. */
    text: string;
    /** A mono label above the figure. */
    label?: string;
    /** The package address: its short id is printed as the reference, and its note is drawn behind. */
    address?: string;
    /** The label printed beside the reference. */
    refLabel?: string;
    /** The reference itself, when it is not the usual one (a press on which opens the explorer). */
    ref?: HTMLElement;
    size?: 'hero' | 'small';
    /** Play the reveal: the figure rolls up like an odometer, then the foil catches the light once. Never with reduced motion. */
    reveal?: boolean;
}

/**
 * The amount: monumental, in hologram foil that catches its light from the
 * hand (`--lx`, `--ly`, see `light.ts`). The figure fills the width it is
 * given, whatever its length (`--chars` and a container query), so a long
 * amount never clips on a 320px screen. The real text is always the `.amount`
 * element; the rolling digits are a show beside it.
 */
export function amountBlock(o: AmountOpts): HTMLElement {
    // Digits as text; each separator in its own span, so a monospaced comma can sit tight.
    const fig = h('span', { class: 'amount' });
    for (const ch of o.text) fig.append(ch >= '0' && ch <= '9' ? ch : h('span', { class: 'sep' }, ch));
    const block = h('div', { class: 'amount-block amount-block--' + (o.size ?? 'hero') });
    block.style.setProperty('--chars', String(figureWidth(o.text)));

    // Above the figure: what it is, and the unit. Under it: the package's reference.
    const head = h('div', { class: 'amount-head' });
    if (o.label) head.append(h('span', { class: 'label' }, o.label));
    if (head.childElementCount) block.append(head);
    const line = h('div', { class: 'amount-line' }, fig, h('span', { class: 'unit' }, 'XEC'));
    block.append(line);
    // The package's own seal — a small rosette drawn from its address, no two alike — beside its reference.
    if (o.address) block.append(h('p', { class: 'amount-ref' }, h('span', { class: 'amount-seal', 'aria-hidden': 'true' }, noteSvg(o.address)), o.refLabel ? h('span', { class: 'amount-ref-label' }, o.refLabel) : null, o.ref ?? explorerRef('address', o.address, shortId(o.address))));

    if (o.reveal === true && !prefersReducedMotion()) {
        const odo = odometer(o.text);
        line.insertBefore(odo, fig.nextSibling);
        block.classList.add('is-rolling');
        const go = (): void => odo.classList.add('odo--go');
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(go));
        else go();
        setTimeout(() => {
            odo.remove();
            block.classList.remove('is-rolling');
            block.classList.add('is-sheen');
            setTimeout(() => block.classList.remove('is-sheen'), 1200);
        }, odometerLength(o.text) + 60);
    }
    return block;
}

/** Before the opening: the reference is there, the figure is sealed. Shows nothing about the amount. */
export function sealedBlock(o: { label: string; address: string; refLabel: string; mark: string }): HTMLElement {
    return h(
        'div',
        { class: 'amount-block amount-block--sealed' },
        h('div', { class: 'amount-head' }, h('span', { class: 'label' }, o.label)),
        h('div', { class: 'amount-line' }, h('span', { class: 'sealed', 'aria-hidden': 'true' }, '•••' + o.mark + '••'), h('span', { class: 'unit' }, 'XEC')),
        h('p', { class: 'amount-ref' }, h('span', { class: 'amount-seal', 'aria-hidden': 'true' }, noteSvg(o.address)), h('span', { class: 'amount-ref-label' }, o.refLabel), explorerRef('address', o.address, shortId(o.address))),
    );
}

/** How long the figure counts from the amount that was on screen to the new one, and how long the whole moment lasts. */
export const SWAP_COUNT_MS = 600;
export const SWAP_MS = 1800;

/**
 * Another gift of the same link took the place of the one on screen (`switch.ts`): the figure counts from the amount
 * that was shown to this one, an accent line sweeps under it and the block's ring glows once. For show only: the
 * real `.amount` holds the new figure from the first frame (and is what a screen reader reads, with the notice above);
 * the counting digits are painted from attributes in an `aria-hidden` copy laid over it, and the real figure keeps
 * the layout, so nothing moves around it. `fmt` is the page's own spelling of an amount in its language. `elapsed`:
 * the moment is already that far along (the screen was drawn again during it). With reduced motion the figure is the
 * new one at once and the ring stands still for a moment. The count only ever ends on the real figure: the copy is
 * removed, never written into the page as text.
 */
export function swapAmount(block: HTMLElement, from: bigint, to: bigint, fmt: (sats: bigint) => string, elapsed = 0): void {
    const fig = block.querySelector<HTMLElement>('.amount');
    const line = block.querySelector<HTMLElement>('.amount-line');
    if (!fig || !line || elapsed >= SWAP_MS) return;
    block.classList.add('is-swapped');
    block.style.setProperty('--sw-dt', `${-Math.round(elapsed)}ms`);
    block.append(h('span', { class: 'sw-ring', 'aria-hidden': 'true' }));
    const still = prefersReducedMotion();
    if (still) block.classList.add('is-still');
    const left = SWAP_COUNT_MS - elapsed;
    if (still || from === to || left <= 0 || typeof requestAnimationFrame !== 'function') return;
    const ov = h('span', { class: 'amount sw-ov', 'aria-hidden': 'true' });
    line.append(ov);
    block.classList.add('is-counting');
    const least = figureWidth(fig.textContent ?? '');
    let shown = '';
    const paint = (text: string): void => {
        if (text === shown) return;
        shown = text;
        // As wide as the figure it lands on, or narrower: a longer figure on the way is drawn smaller, never wider.
        ov.style.setProperty('--chars', String(Math.max(least, figureWidth(text))));
        const cells = [...text].map(ch => h('span', { class: ch >= '0' && ch <= '9' ? 'sw-d' : 'sep sw-d', 'data-ch': ch }));
        ov.replaceChildren(...cells);
    };
    const span = Number(to - from);
    const start = performance.now() - elapsed;
    let done = false;
    const finish = (): void => {
        if (done) return;
        done = true;
        ov.remove();
        block.classList.remove('is-counting');
    };
    const frame = (now: number): void => {
        // The screen was drawn again or left: this copy is gone with its block, and nothing more is painted.
        if (done || !block.isConnected) return finish();
        const p = Math.min(1, Math.max(0, (now - start) / SWAP_COUNT_MS));
        if (p >= 1) return finish();
        const e = 1 - Math.pow(1 - p, 3);
        paint(fmt(from + BigInt(Math.round(span * e))));
        requestAnimationFrame(frame);
    };
    paint(fmt(from + BigInt(Math.round(span * (1 - Math.pow(1 - Math.min(1, elapsed / SWAP_COUNT_MS), 3))))));
    requestAnimationFrame(frame);
    // A tab in the background gets no frames: the real figure is shown in any case once the count's time is up.
    setTimeout(finish, left + 100);
}
