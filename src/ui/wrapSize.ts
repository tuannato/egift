/**
 * The size of the wrapper on a wide screen with a mouse: small (the default), whole at the window's height with a wide
 * panel beside it, or large, filling its column and looked over by moving the pointer. One button in the page's frame
 * changes it. The styles do the rest from `data-wrap` on the root (capsule.css); they also say on which screens, and on
 * which devices, there is a button at all.
 *
 * The button stands outside `main`: a screen that draws itself again never touches it, and a screen that must carry no
 * control of its own still carries none.
 *
 * The choice is kept as one fixed word, only while it is "large". Nothing about any gift is stored.
 */
import { h, svg } from './dom';
import { lowGraphics } from './calm';
import { t } from '../i18n';

const WRAP_KEY = 'gift.wrap';

/** How long the change takes; the styles' transitions under `data-wrap-moving` last as long. */
const MOVE_MS = 600;

/** How far the hand moves, in pixels, before the picture can be pressed again (`hold`). */
const HAND_PX = 12;

/** The shape nearly every wrapper has: its width to its height. */
const SHAPE = 0.8;

function kept(): boolean {
    try {
        return localStorage.getItem(WRAP_KEY) === 'large';
    } catch {
        return false;
    }
}

function keep(large: boolean): void {
    try {
        if (large) localStorage.setItem(WRAP_KEY, 'large');
        else localStorage.removeItem(WRAP_KEY);
    } catch {
        /* nothing to store it in: the choice lasts as long as the page */
    }
}

/**
 * Whether the two sizes are so near each other in this window that a button between them would seem dead (a narrow
 * window, or a tall one). The figures are the styles' own: the panel's 440 px, the gaps, `--cap-right`; and one shape for
 * every wrapper, as a screen's own is not known yet when its size is put on the page. Pure.
 */
export function sizesNear(width: number, height: number): boolean {
    const large = width - 440 - 2 * Math.min(48, Math.max(20, width * 0.03));
    const small = Math.min(height * SHAPE, width - 440 - 104);
    return large < small * 1.15;
}

export interface WrapSize {
    /** Put the size on the root. Called before a screen is drawn, so that none is ever seen in the other size first. */
    apply(): void;
    /** The button, for the frame being drawn. */
    button(): HTMLElement;
    stop(): void;
}

export function startWrapSize(): WrapSize {
    const root = document.documentElement;
    let large = kept();
    let btn: HTMLElement | null = null;
    let run: Animation | null = null;
    /** Until it fires, the page is on its way to the other size. */
    let timer: ReturnType<typeof setTimeout> | undefined;

    const apply = (): void => {
        const near = sizesNear(window.innerWidth, window.innerHeight);
        if (near) root.dataset.wrapSame = '';
        else delete root.dataset.wrapSame;
        // With no button to come back by, the wrapper is never left large.
        if (large && !near) root.dataset.wrap = 'large';
        else delete root.dataset.wrap;
    };
    const show = (): void => {
        // The words alone say the state: "pressed" beside them would say it twice, and the other way round.
        btn?.setAttribute('aria-label', t(large ? 'wrap.smaller' : 'wrap.larger'));
    };
    // The panel has another width: what fits itself to it (the status bar) listens for this.
    const tell = (): void => void window.dispatchEvent(new Event('resize'));
    /**
     * The button goes to the picture's new corner, and the hand is left over the picture, which on a gift not yet opened
     * is pressed to open it: a second press meant for the button must not. So the picture cannot be pressed until the
     * hand has moved. (Its own press is left as it is: the keyboard may stand on it.)
     */
    let heldAt: { x: number; y: number } | null = null;
    const moved = (e: PointerEvent): void => {
        if (heldAt !== null && Math.hypot(e.clientX - heldAt.x, e.clientY - heldAt.y) > HAND_PX) free();
    };
    const free = (): void => {
        heldAt = null;
        delete root.dataset.wrapHeld;
        window.removeEventListener('pointermove', moved);
    };
    const hold = (x: number, y: number): void => {
        heldAt = { x, y };
        root.dataset.wrapHeld = '';
        window.addEventListener('pointermove', moved);
    };
    const still = (): void => {
        clearTimeout(timer);
        delete root.dataset.wrapMoving;
    };

    function press(e: MouseEvent): void {
        // A press of the keyboard has no hand over the picture.
        if (e.detail > 0) hold(e.clientX, e.clientY);
        large = !large;
        keep(large);
        show();
        // The picture is laid out once, at its new size, and carried there from where it is seen now (which may be half
        // way through the last change). The panel and the bar move by the styles, in the same time. With light graphics
        // nothing moves: all of it is simply there.
        const art = document.querySelector('.layout-plate > .plate');
        const col = art?.parentElement;
        const from = art?.getBoundingClientRect();
        run?.cancel();
        still();
        root.dataset.wrapMoving = 'start';
        apply();
        // Read now: the picture takes its new place at once, with no slide of its own. Then it may slide again: a hand
        // that leaves the button crosses the picture, and must not make it jump.
        const to = art?.getBoundingClientRect();
        root.dataset.wrapMoving = '';
        if (col && from && to && !lowGraphics() && typeof col.animate === 'function') carry(col, from, to);
        tell();
        timer = setTimeout(() => {
            still();
            tell();
        }, MOVE_MS + 50);
    }
    function carry(col: Element, from: DOMRect, to: DOMRect): void {
        const at = col.getBoundingClientRect();
        const k = to.width > 0 ? from.width / to.width : 1;
        const x = from.left - at.left - k * (to.left - at.left);
        const y = from.top - at.top - k * (to.top - at.top);
        run = col.animate(
            [
                { transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) scale(${k})` },
                { transformOrigin: '0 0', transform: 'none' },
            ],
            { duration: MOVE_MS, easing: 'cubic-bezier(0.45, 0, 0.2, 1)' },
        );
    }

    window.addEventListener('resize', apply);
    return {
        apply,
        button() {
            btn = h(
                'button',
                { type: 'button', class: 'wrap-btn', onclick: press },
                svg(
                    'svg',
                    { viewBox: '0 0 24 24', width: '22', height: '22', 'aria-hidden': 'true', focusable: 'false' },
                    svg('path', { class: 'wrap-out', d: 'M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6' }),
                    svg('path', { class: 'wrap-in', d: 'M14 5v5h5M10 19v-5H5M14 10l6-6M10 14l-6 6' }),
                ),
            );
            show();
            return btn;
        },
        stop() {
            window.removeEventListener('resize', apply);
            run?.cancel();
            still();
            free();
            delete root.dataset.wrap;
            delete root.dataset.wrapSame;
        },
    };
}
