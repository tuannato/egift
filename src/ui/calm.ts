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
 */

const GFX_KEY = 'gift.gfx';

/** The choice as last read or set: the page asks at every move of the mouse, and storage is read once. */
let known: boolean | null = null;
const listeners = new Set<() => void>();

/** True when the visitor chose light graphics. A browser that refuses storage answers for this visit only. */
export function lowGraphics(): boolean {
    if (known === null) {
        try {
            known = localStorage.getItem(GFX_KEY) === 'low';
        } catch {
            known = false;
        }
    }
    return known;
}

export function setLowGraphics(on: boolean): void {
    if (on === lowGraphics()) return;
    known = on;
    try {
        if (on) localStorage.setItem(GFX_KEY, 'low');
        else localStorage.removeItem(GFX_KEY);
    } catch {
        /* nothing to store it in: the choice lasts as long as the page */
    }
    for (const fn of [...listeners]) fn();
}

/** Called whenever the choice changes, so the page can mount its scenes again. */
export function onLowGraphicsChange(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}

/** For tests: read the choice from storage again. */
export function resetLowGraphics(): void {
    known = null;
}
