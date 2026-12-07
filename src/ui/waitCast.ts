/*
 * The characters that keep whoever waits company beside a countdown: seven small drawings, each with a loop of six
 * seconds. Fetched only where one has room (`waitRoom.ts`). Nothing about them is stored, they say nothing, and
 * nothing of them can be pressed or read out.
 *
 * Which one comes first is by chance, and every 40 to 70 seconds another takes its place. One at a time on a page: a
 * screen that is put anew takes over the one that is there, in the middle of what it was doing.
 *
 * A page that waits is left open for hours, so the loops follow the rule the wrappers' scenes have (`stage.ts`): they
 * run while a hand is at the page, and 25 seconds after the last sign of one the character comes to rest. From then
 * on each new one plays twice and rests. It only ever rests in its resting pose, which is how it is drawn with no
 * motion at all (`waitcast.css`): that is what a person who asked for less motion sees, of one character that stays.
 */
import { lowGraphics } from './calm';
import { svg } from './dom';
import type { Dispose } from './dom';
import '../styles/waitcast.css';

type Kid = SVGElement;
type Attrs = Record<string, string | number>;
const g = (cls: string, ...kids: Kid[]): Kid => svg('g', cls === '' ? null : { class: cls }, ...kids);
const path = (d: string, a: Attrs): Kid => svg('path', { d, ...a });
const rect = (x: number, y: number, width: number, height: number, a: Attrs): Kid => svg('rect', { x, y, width, height, ...a });
const dot = (cx: number, cy: number, r: number, fill: string, a: Attrs = {}): Kid => svg('circle', { cx, cy, r, fill, ...a });
const oval = (cx: number, cy: number, rx: number, ry: number, fill: string, a: Attrs = {}): Kid => svg('ellipse', { cx, cy, rx, ry, fill, ...a });
const line = (stroke: string, width: number, more: Attrs = {}): Attrs => ({ fill: 'none', stroke, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more });

const INK = 'var(--ink)';
const ACCENT = 'var(--accent)';
const DIM = 'var(--dim)';
const SURFACE = 'var(--th-surface)';
const limb = (d: string): Kid => path(d, line(INK, 4.6));
const floor = (): Kid => svg('line', { x1: 20, x2: 180, y1: 95, y2: 95, stroke: 'var(--line-strong)', 'stroke-width': 2 });
const clip = (id: string, shape: Kid): Kid => svg('clipPath', { id }, shape);
const eye = (x: number, y: number, r: number, cls = ''): Kid[] => [dot(x, y, r, '#fff', { stroke: '#1b2560', 'stroke-width': 1.2 }), dot(x, y, r * 0.46, '#131a3d', { class: cls })];
/** A block of the chain, 28 to a side, with its face. */
const block = (x: number, y: number, ...face: Kid[]): Kid => svg('g', { transform: `translate(${x} ${y})` }, rect(0, 0, 28, 28, { rx: 5, fill: ACCENT }), path('M4 5.6 h20', { stroke: '#fff', opacity: 0.5, 'stroke-width': 2, 'stroke-linecap': 'round' }), ...face);
const asleep = (): Kid => path('M6.5 16 q2.8 2.4 5.6 0 M16 16 q2.8 2.4 5.6 0', line('#16161c', 2));
const awake = (): Kid[] => [dot(9, 15, 4.4, '#fff'), dot(19.5, 15, 4.4, '#fff'), dot(9, 16, 2, '#16161c'), dot(19.5, 16, 2, '#16161c')];
/** A gift's box: the body, and the lid with its shadow on it. */
const box = (x: number, y: number, w: number, high: number, a: Attrs = {}): Kid => rect(x, y, w, high, { rx: 3, fill: ACCENT, ...a });
const shade = (x: number, y: number, w: number, high: number): Kid => rect(x, y, w, high, { fill: '#000', opacity: 0.28 });
const band = (x: number, y: number, w: number, high: number): Kid => rect(x, y, w, high, { fill: '#fff', opacity: 0.55 });

/** The sign of eCash, in a field of 226 by 252. */
const SIGN =
    'M58.19,86.51c15.68-9.09,31.51-18.17,47.19-27.26a15,15,0,0,1,15.25,0l23.3,13.34a2.06,2.06,0,0,1,0,3.52l-57,32.83a4.68,4.68,0,0,0-2.34,4.1V140.6a4.45,4.45,0,0,0,2.34,4l23.9,13.78a4.23,4.23,0,0,0,4.54,0l98.49-56.72c16.71-9.68,16.71-37.52,0-47.2l-88.52-51a23.66,23.66,0,0,0-24.48,0l-88.53,51A24.2,24.2,0,0,0,0,75.67c0,34.15.15,68.15,0,102.15a24.22,24.22,0,0,0,12.31,21.26l88.53,51.15a24.4,24.4,0,0,0,24.48,0l88.52-51.15A23.92,23.92,0,0,0,226,177.82V133.41l-105.38,61a15,15,0,0,1-15.25,0l-47-27.27a14.91,14.91,0,0,1-7.62-13.19V99.56a15,15,0,0,1,7.48-13Z';
const HEX = 'M100.8 3.4a24 24 0 0 1 24.5 0l88.5 51a24 24 0 0 1 12.2 21.3v102.1a24 24 0 0 1-12.2 21.3l-88.5 51.1a24 24 0 0 1-24.5 0l-88.5-51.1A24 24 0 0 1 0 177.8V75.7a24 24 0 0 1 12.3-21.3z';
const GLASS = 'M80 29 H120 Q120 48 103 59 Q120 70 120 88 H80 Q80 70 97 59 Q80 48 80 29z';
const chainLink = (x: number): Kid => rect(x, 77, 18, 7, { rx: 3.5, fill: 'none', stroke: INK, 'stroke-width': 2.6 });

/** The drawings, each in a field of 200 by 100, all standing on one floor. Their motion is in `waitcast.css`. */
const CAST = {
    /** The sign of eCash, waiting: it taps its foot, looks at its watch, and jumps. */
    coin: () => [
        svg(
            'defs',
            null,
            svg('linearGradient', { id: 'wc-sign', x1: 0, y1: 0, x2: 1, y2: 1 }, ...([[0, '#273498'], [0.55, '#0074c2'], [1, '#00abe7']] as const).map(([offset, c]) => svg('stop', { offset, 'stop-color': c }))),
        ),
        floor(),
        limb('M91 76 V92 h-8'),
        g('wc-coin-tap', limb('M109 76 V92 h8')),
        g(
            'wc-coin-all',
            limb('M72 52 q-13 6 -10 18'),
            g('wc-coin-arm', limb('M128 52 q16 4 18 -10'), rect(140, 38, 11, 9, { rx: 2.5, fill: '#fff', stroke: '#131a3d', 'stroke-width': 1.6 }), path('M145.5 40.5 v2.4 h2', { fill: 'none', stroke: '#131a3d', 'stroke-width': 1.2 })),
            svg('g', { transform: 'translate(68 10) scale(.2832)' }, path(HEX, { fill: '#fff' }), path(SIGN, { fill: 'url(#wc-sign)' })),
            g('wc-coin-eyes', ...eye(87, 17, 8.4, 'wc-coin-look'), ...eye(113, 17, 8.4, 'wc-coin-look')),
        ),
    ],
    /** A chain of blocks, asleep: a new one drops in, and they all wake for a moment. */
    chain: () => [
        floor(),
        g(
            'wc-chain-slide',
            g('wc-chain-out', block(26, 67, asleep()), chainLink(51)),
            g('wc-chain-hop wc-late', block(66, 67, asleep())),
            chainLink(91),
            g('wc-chain-hop', block(106, 67, asleep())),
            g('wc-chain-link', chainLink(131)),
            g('wc-chain-new', block(146, 67, g('wc-chain-up', ...awake()), g('wc-chain-down', asleep()))),
        ),
    ],
    /** A miner: three strokes, and a block pops out of the rock. */
    miner: () => [
        floor(),
        path('M112 95 L118 62 L134 46 L160 52 L174 74 L178 95z', { fill: DIM, opacity: 0.55 }),
        path('M134 46 L140 70 L118 62 M140 70 L174 74 M140 70 L136 95', { stroke: SURFACE, 'stroke-width': 2, fill: 'none', opacity: 0.7 }),
        g('wc-miner-gem', block(128, 58, ...awake())),
        g('wc-miner-sparks', path('M112 56 l-7 -5 M111 64 l-9 0 M116 49 l-3 -8', line(ACCENT, 2.6))),
        g(
            'wc-miner-all',
            limb('M62 84 V92 h6 M78 84 V92 h6'),
            rect(52, 50, 36, 36, { rx: 7, fill: '#0074c2' }),
            path('M48 52 q22 -28 44 0z', { fill: '#f4b63f' }),
            rect(46, 49.5, 48, 4.6, { rx: 2.3, fill: '#d99a25' }),
            dot(76, 41, 4, '#fff8d8'),
            ...eye(68, 63, 5),
            ...eye(81, 63, 5),
            path('M68 76 q7 4 13 0', line('#fff', 2.2)),
        ),
        g('wc-miner-pick', path('M84 74 L104 48', line('#9a6a3a', 5)), path('M90 36 Q108 40 116 60', line(INK, 5.5))),
    ],
    /** An hourglass that turns itself over. */
    sand: () => [
        svg('defs', null, clip('wc-sand-top', path('M80 30 H120 Q120 48 102 59 H98 Q80 48 80 30z', {})), clip('wc-sand-low', path('M98 59 H102 Q120 70 120 87 H80 Q80 70 98 59z', {}))),
        floor(),
        g(
            'wc-sand-hop',
            limb('M84 46 q-18 -2 -18 14 M116 46 q18 -2 18 14'),
            g(
                'wc-sand-turn',
                path(GLASS, { fill: '#fff', opacity: 0.35 }),
                svg('g', { 'clip-path': 'url(#wc-sand-top)' }, rect(78, 36, 44, 23, { class: 'wc-sand-up', fill: ACCENT })),
                svg('g', { 'clip-path': 'url(#wc-sand-low)' }, rect(78, 66, 44, 22, { class: 'wc-sand-down', fill: ACCENT }), rect(99, 58, 2, 30, { class: 'wc-sand-run', fill: ACCENT })),
                path(GLASS, { fill: 'none', stroke: INK, 'stroke-width': 3 }),
                rect(73, 23, 54, 7, { rx: 3, fill: INK }),
                rect(73, 87, 54, 7, { rx: 3, fill: INK }),
            ),
            g('wc-sand-eyes', ...eye(91, 42, 7, 'wc-sand-look'), ...eye(109, 42, 7, 'wc-sand-look')),
        ),
    ],
    /** A cat, and the loose end of a gift's bow. */
    cat: () => [
        floor(),
        g('wc-cat-tail', path('M52 88 q-26 2 -22 -24 q1 -8 8 -8', line(INK, 7))),
        path('M46 95 q-2 -42 28 -42 q26 0 26 42z', { fill: INK }),
        path('M62 95 q0 -14 10 -14 q10 0 10 14z', { fill: SURFACE, opacity: 0.16 }),
        box(118, 62, 52, 33),
        box(114, 53, 60, 12),
        shade(114, 64, 60, 2.4),
        band(140, 53, 8, 42),
        path('M144 53 q-20 -20 -23 -7 q0 7 23 7 q20 -20 23 -7 q0 7 -23 7z', { fill: 'none', stroke: INK, 'stroke-width': 3.2 }),
        g('wc-cat-bow', path('M121 46 q-10 4 -6 14 q3 8 -3 14', line(INK, 3.2))),
        g('wc-cat-paw', path('M90 70 L109 66', line(INK, 9)), dot(111, 65.5, 5.8, INK, { stroke: SURFACE, 'stroke-width': 1.4 })),
        g(
            'wc-cat-head',
            path('M58 44 L56 16 L70 27 H88 L102 16 L100 44z', { fill: INK, stroke: INK, 'stroke-width': 4, 'stroke-linejoin': 'round' }),
            oval(79, 43, 24, 19, INK, { stroke: SURFACE, 'stroke-width': 1.4 }),
            g('wc-cat-eyes', oval(72, 41, 5, 6, '#ffe27a'), oval(90, 41, 5, 6, '#ffe27a'), oval(73.6, 41.6, 1.8, 4.4, '#111'), oval(91.6, 41.6, 1.8, 4.4, '#111')),
            path('M78.5 50 h5 l-2.5 3z', { fill: ACCENT }),
            path('M62 50 l-13 -2 M62 54 l-12 3 M100 50 l11 -2 M100 54 l10 3', { stroke: DIM, 'stroke-width': 1.3, 'stroke-linecap': 'round' }),
        ),
    ],
    /** A guard who dozes off on the gift it watches over. */
    guard: () => [
        floor(),
        box(70, 64, 54, 31),
        box(66, 57, 62, 10),
        shade(66, 66, 62, 2.4),
        band(93, 57, 8, 38),
        g('wc-guard-leg', path('M90 57 V74 h7', line(INK, 6.5))),
        g('wc-guard-leg wc-guard-leg2', path('M104 57 V74 h7', line(INK, 6.5))),
        rect(82, 31, 30, 29, { rx: 10, fill: INK }),
        dot(97, 43, 1.7, ACCENT),
        dot(97, 50, 1.7, ACCENT),
        path('M86 38 q-8 10 3 16 M108 38 q8 10 -3 16', line(DIM, 5.5)),
        g(
            'wc-guard-head',
            dot(97, 20, 13, '#f0c8a0'),
            path('M83.5 15 q13.5 -17 27 0 z', { fill: INK }),
            rect(82, 13.6, 34, 4, { rx: 2, fill: INK }),
            dot(97, 9.6, 2.4, ACCENT),
            g('wc-guard-shut', path('M90 22 q3 2.4 5.6 0 M100 22 q3 2.4 5.6 0', line('#3a2a1e', 1.7))),
            g('wc-guard-open', dot(93, 22, 2, '#3a2a1e'), dot(103, 22, 2, '#3a2a1e')),
            oval(98, 28, 2, 1.6, '#3a2a1e'),
        ),
        ...[[118, 34], [126, 28], [136, 22]].map(([x, y], i) => svg('text', { class: `wc-guard-z wc-guard-z${i + 1}`, x, y }, 'z')),
    ],
    /** A gift that lifts its lid to see whether it is time. */
    peek: () => [
        svg('defs', null, clip('wc-peek-in', rect(50, 0, 110, 56, {}))),
        floor(),
        g(
            'wc-peek-all',
            path('M60 50 h80 v6 h-80z', { class: 'wc-peek-lid', fill: '#111' }),
            svg(
                'g',
                { 'clip-path': 'url(#wc-peek-in)' },
                g(
                    'wc-peek-eyes',
                    path('M88 56 V46 q0 -15 20 -15 q22 0 22 15 V56z', { fill: '#16161c' }),
                    g('wc-peek-blink', dot(102, 44, 7.6, '#fff'), dot(119, 44, 7.6, '#fff'), g('wc-peek-look', dot(102, 44.5, 3.5, '#16161c'), dot(119, 44.5, 3.5, '#16161c'))),
                ),
            ),
            box(60, 54, 80, 41),
            shade(60, 54, 80, 3),
            band(95, 54, 10, 41),
            g('wc-peek-lid', box(55, 41, 90, 13, { rx: 3.5 }), band(95, 41, 10, 13), path('M100 41 q-20 -20 -23 -7 q0 7 23 7 q20 -20 23 -7 q0 7 -23 7z', { fill: 'none', stroke: INK, 'stroke-width': 3.4, 'stroke-linejoin': 'round' })),
        ),
    ],
} satisfies Record<string, () => Kid[]>;

export type Name = keyof typeof CAST;
export const NAMES = Object.keys(CAST) as Name[];

const LOOP = 6000;
/** Where in its loop a character rests, when that is not where the loop starts: the pose `waitcast.css` draws it in. */
export const REST: Partial<Record<Name, number>> = { miner: 1050, sand: 2160, peek: 3600 };
/** The same as the wrappers' scenes have (`stage.ts`). */
const IDLE_MS = 25_000;
/** How long one stays, and how long its fade is (`waitcast.css`). */
const STAY_FROM = 40_000;
const STAY_TO = 70_000;
const FADE = 320;
/** How many times a new one plays with nobody at the page. */
const TURNS = 2;

const now = (): number => performance.now();
/** No motion is wanted. */
function still(): boolean {
    try {
        return lowGraphics() || typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return true;
    }
}

/** A list in an order made by chance. */
function shuffled<T>(list: readonly T[]): T[] {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
}

// One character on a page, kept from screen to screen. What is kept is which one it is and where in its loop.
let order: Name[] = [];
let turn = 0;
let name: Name | null = null;
let el: SVGElement | null = null;
let playing = false;
/** When the loop it is in began, by the page's own timer; and how many more it plays with nobody there. */
let began = 0;
let turns = 0;
let leaves = 0;
let touched = 0;
let host: HTMLElement | null = null;
let loopTimer: ReturnType<typeof setTimeout> | undefined;
let stayTimer: ReturnType<typeof setTimeout> | undefined;

const restOf = (n: Name): number => REST[n] ?? 0;
const phase = (): number => (now() - began) % LOOP;

/** Plays on from a place in its loop. (Set only here: changed under a loop that runs, it would jump.) */
function play(from: number): void {
    if (el === null || still()) return;
    began = now() - from;
    el.style.setProperty('--wc-at', `${-Math.round(from)}ms`);
    el.classList.add('is-on');
    playing = true;
    nextRest();
}
function rest(): void {
    clearTimeout(loopTimer);
    playing = false;
    el?.classList.remove('is-on');
}
/** At the next moment it stands as it rests, it may come to rest. */
function nextRest(): void {
    clearTimeout(loopTimer);
    const to = (restOf(name!) - phase() + LOOP) % LOOP;
    loopTimer = setTimeout(
        () => {
            turns = Math.max(0, turns - 1);
            if (still() || (turns === 0 && now() - touched >= IDLE_MS)) rest();
            else nextRest();
        },
        to < 50 ? to + LOOP : to,
    );
}
function enter(): void {
    if (turn >= order.length) {
        // All have been: a new order, which does not start with the one just gone.
        const last = name;
        do order = shuffled(NAMES);
        while (order[0] === last);
        turn = 0;
    }
    name = order[turn++]!;
    el = svg('svg', { class: 'wc', viewBox: '0 0 200 100', 'data-who': name, 'aria-hidden': 'true', focusable: 'false' }, ...CAST[name]());
    turns = TURNS;
    leaves = now() + STAY_FROM + Math.random() * (STAY_TO - STAY_FROM);
}
function nextChange(ms: number): void {
    clearTimeout(stayTimer);
    stayTimer = setTimeout(() => {
        // Nobody sees it, or no motion is wanted: the one that is there stays.
        if (host === null || document.hidden || still()) return nextChange(STAY_FROM);
        el?.classList.add('is-out');
        stayTimer = setTimeout(() => {
            rest();
            el?.remove();
            enter();
            el!.classList.add('is-out');
            host?.append(el!);
            // Its fade begins at how it was put in: that has to be known before it is taken away.
            void el!.getBoundingClientRect();
            el!.classList.remove('is-out');
            play(restOf(name!));
            nextChange(leaves - now());
        }, FADE);
    }, Math.max(0, ms));
}
/** A hand is at the page: what rests plays on. */
function hand(): void {
    touched = now();
    if (host !== null && !playing && el !== null && !el.classList.contains('is-out')) play(restOf(name!));
}
const HANDS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/** Puts the character in this place. What it gives back takes it out again and leaves nothing behind that runs. */
export function attach(to: HTMLElement): Dispose {
    const first = el === null;
    if (first) {
        touched = now();
        enter();
    }
    host = to;
    el!.classList.remove('is-out');
    // Before it is put in: a loop starts anew with its place in the page, from where it is told to.
    if (first) play(Math.random() * LOOP);
    else if (still()) rest();
    else if (playing) play(phase());
    to.append(el!);
    for (const e of HANDS) window.addEventListener(e, hand, { passive: true, capture: true });
    nextChange(leaves - now());
    return () => {
        if (host !== to) return;
        host = null;
        clearTimeout(loopTimer);
        clearTimeout(stayTimer);
        for (const e of HANDS) window.removeEventListener(e, hand, { capture: true });
        el?.remove();
    };
}

/** For tests: as on a page just loaded; these characters, in this order. */
export function resetCastForTests(these: readonly Name[] = []): void {
    clearTimeout(loopTimer);
    clearTimeout(stayTimer);
    for (const e of HANDS) window.removeEventListener(e, hand, { capture: true });
    el?.remove();
    el = host = name = null;
    playing = false;
    order = [...these];
    turn = 0;
}
