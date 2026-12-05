/**
 * The capsule: the one object that carries the whole interface, floating over
 * the gift. It takes the height of what it holds and morphs when that changes
 * (a pill when there is one thing to do, a card when there is something to
 * read, a sheet when there is a job to finish). Past a limit it scrolls inside
 * itself; the grabber lifts that limit, and a screen may ask for just enough
 * of a lift to keep one element in view. The page behind it never scrolls.
 *
 * It also tells the page how tall it is (`--cap-h`), so the gift can stand in
 * the room that is left, and it stays above an on-screen keyboard.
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

/** The least room the capsule leaves under the top bar's buttons: it never rises under them. */
const BAR_GAP = 8;
/**
 * On a gift's own screens (the gift, its riddle), the least room the capsule leaves above itself under the top
 * bar, so that the middle of the wrapper always shows (owner, 2026-12-05). What does not fit scrolls inside.
 */
const SHOWN_MIN = 120;
/** ... and on a short screen no more than this share of it, so the capsule keeps room to be used. */
const SHOWN_SHARE = 0.2;
/** Less hidden than this under the visible page is a rounding or a zoom, not a keyboard (keyboards take 200 px or more). */
const KEYBOARD_MIN = 80;
/** The screens where the wrapper's middle must always show above the capsule. */
const GIFT_KINDS: ReadonlySet<string> = new Set(['package', 'locked']);

/** The fade at the capsule's foot: an element counts as in view when it stands clear of it. */
const FIT_CLEAR = 28;
/** The room left under an element the capsule had to rise for: the fade and a little air, so that what follows shows its edge. */
const FIT_GAP = 52;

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

const live = new Set<Capsule>();
/** Tear down every capsule on the page (the app calls this before it paints a new screen). */
export function destroyCapsules(): void {
    for (const c of [...live]) c.destroy();
    live.clear();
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
    /** Where the top bar's buttons end, measured: an app's own browser can put them well below the screen's top. */
    const barBottom = (): number => {
        const bar = document.querySelector('.topbar');
        return bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
    };
    /** A height kept clear of the top bar's buttons, and on a gift's screens clear of the wrapper's middle. */
    const capped = (want: number): number => {
        const foot = el.isConnected ? el.getBoundingClientRect().bottom : 0;
        if (foot <= 0) return want;
        // With the keyboard up the wrapper is mostly hidden anyway: the answer being typed comes first.
        const vv = window.visualViewport;
        const typing = vv !== undefined && vv !== null && (window.innerHeight || vv.height) - vv.height - vv.offsetTop > KEYBOARD_MIN;
        const shown = !typing && kind !== undefined && GIFT_KINDS.has(kind) ? Math.min(SHOWN_MIN, Math.round(room().vh * SHOWN_SHARE)) : BAR_GAP;
        const ceiling = foot - barBottom() - shown;
        return Math.max(Math.min(want, ceiling), Math.min(want, PEEK_PX * 2));
    };
    const limit = (chrome: number): number => {
        const { vh, wide } = room();
        if (wide) return vh * 0.86;
        return capped(tall ? vh * 0.9 : fitLimit(fitNeed(), chrome, vh * 0.6, vh * 0.9));
    };

    function measure(): void {
        raf = 0;
        // The room the gift stands in is the page's real height, measured: an app's own browser (a sheet over
        // a post, say) can report a `100svh` taller than what it shows, which would put the gift behind the capsule.
        if (window.innerHeight > 0) root.style.setProperty('--room', `${window.innerHeight}px`);
        root.style.setProperty('--bar-b', `${Math.round(barBottom())}px`);
        if (low) {
            // A strip: one line of what the card holds, and the way back to all of it.
            if (grab.isConnected) grab.remove();
            el.classList.remove('is-scroll');
            el.style.setProperty('height', `${PEEK_PX}px`);
            root.style.setProperty('--cap-h', `${PEEK_PX}px`);
            return;
        }
        const content = inner.offsetHeight;
        if (content === 0 && !inner.isConnected) return;
        const chrome = grab.isConnected ? grab.offsetHeight : 0;
        const lim = limit(chrome);
        const hgt = capsuleHeight(content, chrome, lim);
        // Something to scroll, or lifted: the grabber shows so the limit can be changed.
        // On a wide screen the capsule has one limit only, so there is nothing for a grabber to change.
        const { vh, wide } = room();
        // ... and only when lifting would show more: under a low top bar the capsule may have no room to rise.
        const rest = capped(vh * 0.6);
        const overflow = !wide && content + chrome > rest + 1 && capped(vh * 0.9) > rest + 1;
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
    }
    function schedule(): void {
        if (raf !== 0) return;
        raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : (setTimeout(measure, 0) as unknown as number);
    }

    grab.addEventListener('click', () => {
        // One rule for the grabber: a capsule standing above its resting height comes down, one at rest goes up.
        // So a capsule that rose for an element comes down at the first press; and it does not rise for it again.
        const risen = !tall && limit(grab.offsetHeight) > capped(room().vh * 0.6) + 1;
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

    // The foot slides (above a keyboard that opens or closes): measure again once it has arrived, as the limit hangs on it.
    el.addEventListener('transitionend', e => {
        if (e.target === el && e.propertyName === 'bottom') schedule();
    });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    ro?.observe(inner);
    const onViewport = (): void => {
        // Stay above an on-screen keyboard: the visual viewport is what is really visible.
        const vv = window.visualViewport;
        if (vv) root.style.setProperty('--kb', `${Math.max(0, (window.innerHeight || vv.height) - vv.height - vv.offsetTop)}px`);
        schedule();
    };
    window.addEventListener('resize', onViewport);
    window.visualViewport?.addEventListener('resize', onViewport);
    window.visualViewport?.addEventListener('scroll', onViewport);
    const offBusy = onBusyChange(() => el.classList.toggle('is-busy', isBusy()));
    el.classList.toggle('is-busy', isBusy());
    schedule();

    const cap: Capsule = {
        el,
        inner,
        destroy() {
            live.delete(cap);
            delete root.dataset.capLow;
            ro?.disconnect();
            offBusy();
            window.removeEventListener('resize', onViewport);
            window.visualViewport?.removeEventListener('resize', onViewport);
            window.visualViewport?.removeEventListener('scroll', onViewport);
            if (raf !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
        },
    };
    live.add(cap);
    return cap;
}
