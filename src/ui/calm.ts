/**
 * Light graphics: the visitor's own choice to have the wrappers' scenes stand still.
 *
 * A scene is a stack of drawings that sway for as long as it is in view, and follow the mouse. On a browser that
 * draws them slowly that is a page that never rests. Switched on, every scene is mounted the way it is for a
 * person who asked their system for less motion: no endless sway, no following the mouse, and the opening is a
 * cross-fade. The page's own endless motion rests with them: the pools of light behind everything, the light that
 * follows the hand (light.ts), the hints that shimmer (the styles, under `:root[data-gfx="low"]`). Measured on
 * Firefox, those cost far more than the scenes. The choice is kept as one word, so the next visit starts the same
 * way; nothing else is stored.
 *
 * The page may offer it once, when it finds that it draws slowly (pace.ts). Whatever is answered is kept the same
 * way, as one of two fixed words, so the question is not put twice.
 */

const GFX_KEY = 'gift.gfx';

/**
 * What the visitor answered, as last read or set: `low`, `full` (asked, or switched back by hand: the page does
 * not offer light graphics again), or nothing yet. Not read: undefined. The page asks at every move of the
 * mouse, and storage is read once.
 */
type Answer = 'low' | 'full' | null;
let known: Answer | undefined;
const listeners = new Set<() => void>();

function answer(): Answer {
    if (known === undefined) {
        try {
            const v = localStorage.getItem(GFX_KEY);
            known = v === 'low' || v === 'full' ? v : null;
        } catch {
            known = null;
        }
    }
    return known;
}

/** A browser that refuses storage keeps the answer for this visit only. */
function keep(a: 'low' | 'full'): void {
    known = a;
    try {
        if (a === 'low') localStorage.setItem(GFX_KEY, 'low');
        else localStorage.setItem(GFX_KEY, 'full');
    } catch {
        /* nothing to store it in: the answer lasts as long as the page */
    }
}

/** True when the visitor chose light graphics. */
export function lowGraphics(): boolean {
    return answer() === 'low';
}

/** True once the visitor has said which they want, either way: the page has nothing left to offer. */
export function graphicsAnswered(): boolean {
    return answer() !== null;
}

/** The switch, or the page's offer taken. Switched back by hand is an answer too: full graphics, kept. */
export function setLowGraphics(on: boolean): void {
    if (on === lowGraphics()) return;
    keep(on ? 'low' : 'full');
    for (const fn of [...listeners]) fn();
}

/** The page's offer was turned down: full graphics, and the page does not ask again. Nothing on the page changes. */
export function keepFullGraphics(): void {
    if (answer() !== 'low') keep('full');
}

/** Read the answer from storage again: another tab may have given it. */
export function rereadGraphics(): void {
    known = undefined;
}

/** Called whenever the choice changes, so the page can mount its scenes again. */
export function onLowGraphicsChange(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}

/** For tests: read the choice from storage again. */
export function resetLowGraphics(): void {
    known = undefined;
}
