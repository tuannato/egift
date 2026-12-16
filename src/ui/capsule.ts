/**
 * The capsule: the one object that carries the whole interface, floating over
 * the gift. It takes the height of what it holds and morphs when that changes
 * (a pill when there is one thing to do, a card when there is something to
 * read, a sheet when there is a job to finish). Past a limit it scrolls inside
 * itself; the grabber lifts that limit, and a screen may ask for just enough
 * of a lift to keep one element in view. The page behind it never scrolls.
 *
 * It also tells the page how tall it is (`--cap-h`), so the gift can stand in
 * the room that is left, and it stays above an on-screen keyboard. Beside a
 * gift that is open, on a phone held upright, it may rest lower than usual, so
 * as not to cover the gift's middle; the gift is placed as if it did not
 * (`--cap-art`), so it stays where it is and only the capsule gives way.
 */
import { h } from './dom';
import { isBusy, onBusyChange } from './busy';
import { cue, wake } from './sound';

/** What counts as a control under the finger: it answers with a small sound once sound is awake. */
const CONTROL = 'button, summary, [role="radio"], input[type="checkbox"], .slide';

export interface Capsule {
    readonly el: HTMLElement;
    readonly inner: HTMLElement;
    destroy(): void;
}

/** How tall the capsule is when stepped down to a strip. */
const PEEK_PX = 76;

/** The fade at the capsule's foot: an element counts as in view when it stands clear of it. */
const FIT_CLEAR = 28;
/** The room left under an element the capsule had to rise for: the fade and a little air, so that what follows shows its edge. */
const FIT_GAP = 52;

/** How high the capsule rests on a narrow screen, as a share of what is visible. */
const REST = 0.6;
/** Beside an open gift: the box kept clear, each side of the gift's focus, as a share of the gift's width. */
const CLEAR_SHARE = 0.245;
/** A page narrower than this, and taller than wide, is a phone held upright. */
const PHONE_MAX = 600;

/** Whether a page `w` wide and `h` high is a phone held upright: the only screen whose capsule rests lower beside an open gift. Pure. */
export function uprightPhone(w: number, h: number): boolean {
    return w > 0 && w < PHONE_MAX && h > w;
}

/**
 * The resting limit on a narrow screen: 60% of the visible height. Beside an open gift (`cap:clear`, with the gift's
 * width `art`), on a phone held upright (`uprightPhone`), it is lower wherever 60% would cover the gift's middle. The
 * gift stands where it stands beside a capsule at 60%, its focus at 20% of the height and 30 px; the capsule's rim,
 * with 16 px more for its clasp, stays under a box of 24.5% of the gift's width each side of that focus. So it rests
 * at most at 80% of the height less that share of the width and 46 px. A tall phone keeps 60%. Pure.
 */
export function restLimit(vh: number, art: number): number {
    const rest = vh * REST;
    if (!(art > 0)) return rest;
    return Math.min(rest, vh * 0.8 - (art * CLEAR_SHARE + 46));
}

/** The height the capsule takes: its content plus chrome, up to the limit. Pure. */
export function capsuleHeight(content: number, chrome: number, limit: number): number {
    const want = Math.max(0, Math.ceil(content)) + Math.max(0, chrome);
    return Math.max(0, Math.min(want, Math.floor(limit)));
}

/**
 * The limit of a capsule that was asked to keep one element in view (`cap:fit`): the resting limit when the
 * element already stands clear of the fade there (no lift at all), as much more as it needs when it does not,
 * and never more than the lifted limit. `need` is how far the element's lower edge lies under the top of the
 * content; null when there is no such element, or when the person has moved the capsule themselves. Pure.
 */
export function fitLimit(need: number | null, chrome: number, rest: number, full: number): number {
    if (need === null) return rest;
    const low = Math.ceil(need) + Math.max(0, chrome);
    if (low + FIT_CLEAR <= rest) return rest;
    return Math.max(rest, Math.min(low + FIT_GAP, full));
}

/** Whether the focus is in a field that brings up an on-screen keyboard: a text box, not a switch, a button or a date picker. */
export function typing(): boolean {
    const a = document.activeElement;
    return a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && /^(text|search|email|url|tel|number|password)$/.test(a.type));
}

const live = new Set<Capsule>();
const gone = new Set<() => void>();
/** Tear down every capsule on the page (the app calls this before it paints a new screen), then tell who asked. */
export function destroyCapsules(): void {
    for (const c of [...live]) c.destroy();
    live.clear();
    capAsked = false;
    for (const fn of [...gone]) fn();
}
/** `fn` is called each time the capsules are torn down: the screen they stood on is being replaced. */
export function onCapsulesGone(fn: () => void): () => void {
    gone.add(fn);
    return () => gone.delete(fn);
}

/** The room a control above the capsule needs, from the top of the screen to the capsule's top, at the least. */
const HIGH_PX = 200;
/** Under the wrapper's name or a banner: the gap above the control, the control and the gap under it. */
const HIGH_PAD = 72;
/** The capsule's foot stands this far above the bottom of what is visible. */
const FOOT_PX = 10;

/**
 * The lift cap: the tallest a capsule may be on a screen `vh` high and still leave the room a control above it needs,
 * under the lowest of the wrapper's name or a banner, whose lower edge is at `top` (0 when there is none). Pure.
 */
export function liftCap(vh: number, top: number): number {
    return vh - FOOT_PX - Math.max(HIGH_PX, top + HIGH_PAD);
}

/** The lower edge of the wrapper's name or a banner, whichever is lower; 0 when neither shows. */
function aboveTop(): number {
    let top = 0;
    for (const e of document.querySelectorAll('.plate-caption, .banner-wrap')) {
        const r = e.getBoundingClientRect();
        if (r.height > 0) top = Math.max(top, r.bottom);
    }
    return top;
}

/** Whether a screen has asked the capsules to keep under the lift cap (`setLiftCap`). */
let capAsked = false;
const capWatch = new Set<() => void>();
/**
 * A screen asks (or stops asking) the capsules to keep under the lift cap while they are lifted, so that a control
 * above them stays in view. A capsule is never held lower than where it rests. Kept only on a phone held upright, while no text field has the focus, and until the
 * person moves the capsule themselves.
 */
export function setLiftCap(on: boolean): void {
    if (capAsked === on) return;
    capAsked = on;
    for (const fn of capWatch) fn();
}

export function makeCapsule(children: (Node | null | undefined | false)[], kind?: string): Capsule {
    const inner = h('div', { class: 'cap-inner' });
    for (const c of children) if (c) inner.append(c);
    // The grabber exists only while there is more than fits: a screen with nothing to do has no control at all.
    const grab = h('button', { type: 'button', class: 'cap-grab', 'aria-label': '⇕' }, h('span', { 'aria-hidden': 'true' }));
    const scroller = h('div', { class: 'cap-scroll' }, inner);
    // The clasp: the theme's own lock on the capsule's rim (drawn by the stylesheet, per material). Decoration only.
    const clasp = h('span', { class: 'cap-clasp', 'aria-hidden': 'true' });
    const el = h('div', { class: 'capsule layout-body' + (kind ? ' capsule--' + kind : '') }, scroller, clasp);
    const root = document.documentElement;
    let tall = false;
    // Stepped down to a strip, by the person's own press, so that what is on stage can be seen large. Never by itself.
    let low = false;
    const peek = h('div', { class: 'cap-peek' });
    el.append(peek);
    const setLow = (on: boolean): void => {
        if (low === on) return;
        low = on;
        el.classList.toggle('is-low', low);
        if (low) root.dataset.capLow = 'yes';
        else delete root.dataset.capLow;
        el.dispatchEvent(new CustomEvent('cap:lowchange', { bubbles: true, detail: { on: low } }));
        schedule();
    };
    let first = true;
    let raf = 0;
    /** The element a screen asked to keep in view (`cap:fit`), if any. */
    let fitTo: HTMLElement | null = null;
    /** The person has pressed the grabber: the height is theirs from then on, and no element lifts the capsule again. */
    let held = false;
    /** The open gift whose middle the capsule keeps clear while it rests (`cap:clear`), if any. */
    let clearOf: HTMLElement | null = null;

    /** What is really visible (above an on-screen keyboard), and whether the screen is a wide one, with one limit only. */
    const room = (): { vh: number; wide: boolean } => {
        const vv = window.visualViewport;
        return { vh: vv ? vv.height : window.innerHeight || 800, wide: typeof matchMedia === 'function' && matchMedia('(min-width: 960px)').matches };
    };
    /** How far the lower edge of the element to keep in view lies under the top of the content. Read once for each measure. */
    const fitNeed = (): number | null => {
        if (held || !fitTo || !inner.contains(fitTo)) return null;
        return fitTo.getBoundingClientRect().bottom - inner.getBoundingClientRect().top;
    };
    /**
     * Where the capsule rests on a narrow screen `vh` high: 60% of it, or lower beside an open gift on a phone held
     * upright (`restLimit`). A tablet, a phone turned on its side and a wide screen rest as ever.
     */
    const rest = (vh: number): number =>
        restLimit(vh, clearOf?.isConnected && uprightPhone(window.innerWidth, window.innerHeight) ? clearOf.offsetWidth : 0);
    /** The limit of a capsule that rests at `at`, `need` being what `fitNeed` read for this measure. */
    const limit = (chrome: number, need: number | null, at: number): number => {
        const { vh, wide } = room();
        if (wide) return vh * 0.86;
        const lim = tall ? vh * 0.9 : fitLimit(need, chrome, at, vh * 0.9);
        // The cap only limits how high it lifts: never below where it rests, however low the wrapper's name or a banner.
        return capped() ? Math.min(lim, Math.max(at, liftCap(vh, aboveTop()))) : lim;
    };
    /**
     * Whether the lift cap holds this capsule: asked for, on a phone held upright, the person has not moved it, and no
     * text field has the focus (a keyboard up: the capsule lifts fully, as ever).
     */
    const capped = (): boolean => capAsked && !held && !typing() && !room().wide && uprightPhone(window.innerWidth, window.innerHeight);

    /** The page's height and width when `--room-art` was last set. */
    let roomH = 0;
    let roomW = 0;

    /** The capsule's height at the last measure. */
    let lastH = 0;
    /**
     * `data-cap-high` on the root: on a narrow screen, while a text field has the focus or the room above a capsule `hgt`
     * high is too short for a control between the wrapper's name (or a banner) and the capsule. A change is told to
     * the document as `cap:high`.
     */
    const high = (hgt: number): void => {
        lastH = hgt;
        const { vh, wide } = room();
        const on = !wide && (typing() || hgt > liftCap(vh + (window.visualViewport?.offsetTop ?? 0), aboveTop()));
        if (on === (root.dataset.capHigh !== undefined)) return;
        if (on) root.dataset.capHigh = 'yes';
        else delete root.dataset.capHigh;
        // Told to the page, for the control that stands there.
        document.dispatchEvent(new Event('cap:high'));
    };

    function measure(): void {
        raf = 0;
        high(low ? PEEK_PX : lastH);
        // The room the gift stands in is the page's real height, measured: an app's own browser (a sheet over
        // a post, say) can report a `100svh` taller than what it shows, which would put the gift behind the capsule.
        // `--room` is always the real height, so the gift is always placed in the room that is left.
        // `--room-art` sizes the gift: while a text field has focus, a page that only got shorter (a keyboard in a
        // browser that shrinks the page) keeps the old one, so the gift does not shrink and grow back with the
        // keyboard; it only moves. A new width (the screen turned), a taller page (Android's Back closed the keyboard)
        // or a field left (`focusout` below) takes the new height.
        const ih = window.innerHeight;
        const iw = window.innerWidth;
        if (ih > 0) {
            root.style.setProperty('--room', `${ih}px`);
            if (!(ih < roomH && iw === roomW && typing())) {
                root.style.setProperty('--room-art', `${ih}px`);
                roomH = ih;
                roomW = iw;
            }
        }
        if (low) {
            // A strip: one line of what the card holds, and the way back to all of it.
            if (grab.isConnected) grab.remove();
            el.classList.remove('is-scroll');
            el.style.setProperty('height', `${PEEK_PX}px`);
            root.style.setProperty('--cap-h', `${PEEK_PX}px`);
            root.style.setProperty('--cap-art', `${PEEK_PX}px`);
            return;
        }
        const content = inner.offsetHeight;
        if (content === 0 && !inner.isConnected) return;
        const chrome = grab.isConnected ? grab.offsetHeight : 0;
        const { vh, wide } = room();
        const need = wide || tall ? null : fitNeed();
        const at = rest(vh);
        const lim = limit(chrome, need, at);
        const hgt = capsuleHeight(content, chrome, lim);
        // Something to scroll, or lifted: the grabber shows so the limit can be changed.
        // On a wide screen the capsule has one limit only, so there is nothing for a grabber to change.
        const overflow = !wide && content + chrome > at + 1;
        if (grab.isConnected !== overflow) {
            if (overflow) el.insertBefore(grab, scroller);
            else grab.remove();
            return schedule();
        }
        el.classList.toggle('is-scroll', content + chrome > lim + 1);
        if (first) {
            // No morph on the first paint: the capsule appears at its size.
            el.classList.add('no-morph');
            el.style.setProperty('height', `${hgt}px`);
            void el.offsetHeight;
            el.classList.remove('no-morph');
            first = false;
        } else el.style.setProperty('height', `${hgt}px`);
        root.style.setProperty('--cap-h', `${hgt}px`);
        high(hgt);
        // The gift is placed against the height the capsule would have at its usual rest: beside an open gift the
        // capsule gives way, and the gift does not move.
        const usual = at < vh * REST ? capsuleHeight(content, chrome, limit(chrome, need, vh * REST)) : hgt;
        root.style.setProperty('--cap-art', `${usual}px`);
    }
    function schedule(): void {
        if (raf !== 0) return;
        raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : (setTimeout(measure, 0) as unknown as number);
    }

    grab.addEventListener('click', () => {
        // One rule for the grabber: a capsule standing above its resting height comes down, one at rest goes up.
        // So a capsule that rose for an element comes down at the first press; and it does not rise for it again.
        const at = rest(room().vh);
        const risen = !tall && limit(grab.offsetHeight, fitNeed(), at) > at + 1;
        held = true;
        if (!risen) tall = !tall;
        el.classList.toggle('is-tall', tall);
        schedule();
    });
    // Keep one element in view (the event's target): the capsule rises as far as that takes and no further (`fitLimit`).
    // Asked once; every later measure (the content changed height, the screen turned) reads the element again.
    el.addEventListener('cap:fit', e => {
        fitTo = e.target instanceof HTMLElement && e.target !== el ? e.target : null;
        schedule();
    });
    // Keep an open gift's middle clear while resting (`cap:clear`, with the gift's element; none lets it go). The gift's
    // width is watched too: it is what the resting height is worked out from, and it changes when the screen turns.
    el.addEventListener('cap:clear', e => {
        const art = (e as CustomEvent<{ art?: HTMLElement | null }>).detail?.art;
        if (clearOf) ro?.unobserve(clearOf);
        clearOf = art instanceof HTMLElement ? art : null;
        if (clearOf) ro?.observe(clearOf);
        schedule();
    });
    // Step down to a strip or back up. `text` is what the strip says; `label` and `run` give it one button, which
    // brings the card back first and then does its job.
    el.addEventListener('cap:low', e => {
        const d = (e as CustomEvent<{ on?: boolean; text?: string; label?: string; run?: () => void }>).detail ?? {};
        if (d.on) {
            const parts: Node[] = [h('span', { class: 'cap-peek-text' }, d.text ?? '')];
            if (d.label) {
                parts.push(
                    h(
                        'button',
                        {
                            type: 'button',
                            class: 'btn btn-primary cap-peek-go',
                            onclick: () => {
                                setLow(false);
                                d.run?.();
                            },
                        },
                        d.label,
                    ),
                );
            }
            peek.replaceChildren(...parts);
        }
        setLow(d.on === true);
    });
    // A job to finish (a panel opened inside): lift the limit and bring the job into view.
    el.addEventListener('cap:show', e => {
        setLow(false);
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (!tall) {
            tall = true;
            el.classList.add('is-tall');
            schedule();
        }
        if (!target || target === el) return;
        setTimeout(() => {
            // Put out of sight in the meantime (another page of the capsule opened): there is nothing to bring into view.
            if (target.getClientRects().length === 0) return;
            const top = target.offsetTop - 14;
            if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: Math.max(0, top), behavior: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            else scroller.scrollTop = Math.max(0, top);
        }, 380);
    });

    // Sound begins here and nowhere else: the first touch on the capsule wakes it, inside that press.
    const onTouch = (e: Event): void => {
        const wasOn = wake();
        const target = e.target instanceof Element ? e.target : null;
        // The touch that wakes sound is itself heard; after that, only presses on controls are.
        if (!wasOn || target?.closest(CONTROL)) cue.touch();
    };
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Enter' || e.key === ' ') onTouch(e);
    };
    el.addEventListener('pointerdown', onTouch, true);
    // A touch only counts as the person's gesture when the finger lifts: wake (or resume) again there.
    const onLift = (): void => void wake();
    el.addEventListener('pointerup', onLift, true);
    el.addEventListener('click', onLift, true);
    el.addEventListener('keydown', onKey, true);

    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    ro?.observe(inner);
    /** The timer that ends `data-kb-move` once the visible height has stopped changing. */
    let still: ReturnType<typeof setTimeout> | undefined;
    /** The timer that measures again a while after a field is left. */
    let left: ReturnType<typeof setTimeout> | undefined;
    /** When a field in the capsule was last left (a keyboard closes just after). */
    let leftAt = -1e9;
    /** The visible height and the page's width at the last viewport event. */
    let seenH = window.visualViewport?.height ?? window.innerHeight;
    let seenW = window.innerWidth;
    // A field left: measured again once its keyboard has had time to close, so a room kept while typing is let go
    // even when no resize follows.
    const onLeave = (): void => {
        leftAt = performance.now();
        clearTimeout(left);
        left = setTimeout(schedule, 500);
    };
    el.addEventListener('focusout', onLeave);
    // A field entered: measured again, so a keyboard that does not resize the page still counts.
    el.addEventListener('focusin', schedule);
    const onViewport = (): void => {
        const vv = window.visualViewport;
        // What a keyboard does: the visible height changes, the width does not, nothing is zoomed, and a text field has
        // the focus or has just lost it. While that goes on, the stylesheet moves the capsule and the gift on a short
        // curve that never passes its mark, not the bounce kept for changes of content. Turning the screen, dragging
        // a window or zooming keep their usual motion.
        const vh = vv ? vv.height : window.innerHeight;
        if (vh !== seenH && window.innerWidth === seenW && (vv?.scale ?? 1) === 1 && (typing() || performance.now() - leftAt < 1000)) {
            root.dataset.kbMove = 'yes';
            clearTimeout(still);
            still = setTimeout(() => delete root.dataset.kbMove, 400);
        }
        seenH = vh;
        seenW = window.innerWidth;
        // Stay above an on-screen keyboard: the visual viewport is what is really visible. Set after the mark, and
        // after the reads above (which can make the browser lay out the page), so the move starts under the mark.
        if (vv) root.style.setProperty('--kb', `${Math.max(0, (window.innerHeight || vv.height) - vv.height - vv.offsetTop)}px`);
        schedule();
    };
    window.addEventListener('resize', onViewport);
    // The gift's plate moves into its place after the capsule has measured: the room above the capsule is read again
    // once it is there.
    const onPlate = (e: Event): void => {
        if (e.target instanceof Element && e.target.classList.contains('plate')) high(low ? PEEK_PX : lastH);
    };
    document.addEventListener('transitionend', onPlate);
    window.visualViewport?.addEventListener('resize', onViewport);
    window.visualViewport?.addEventListener('scroll', onViewport);
    capWatch.add(schedule);
    const offBusy = onBusyChange(() => el.classList.toggle('is-busy', isBusy()));
    el.classList.toggle('is-busy', isBusy());
    schedule();

    const cap: Capsule = {
        el,
        inner,
        destroy() {
            live.delete(cap);
            delete root.dataset.capLow;
            if (root.dataset.capHigh !== undefined) {
                delete root.dataset.capHigh;
                document.dispatchEvent(new Event('cap:high'));
            }
            clearTimeout(still);
            clearTimeout(left);
            delete root.dataset.kbMove;
            ro?.disconnect();
            capWatch.delete(schedule);
            offBusy();
            window.removeEventListener('resize', onViewport);
            document.removeEventListener('transitionend', onPlate);
            window.visualViewport?.removeEventListener('resize', onViewport);
            window.visualViewport?.removeEventListener('scroll', onViewport);
            if (raf !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
        },
    };
    live.add(cap);
    return cap;
}
