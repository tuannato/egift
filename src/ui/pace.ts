/**
 * Does this machine draw the scenes slowly?
 *
 * A page cannot read how hard the processor works. What it can see is the time between two frames of a scene
 * that is swaying (the stage tells it: `onFrame`). No loop is run here to measure with: a frame drawn only to
 * be timed is itself a cost.
 *
 * The rule. Frames are gathered into a window of four seconds of swaying. A window is bad when a quarter or more
 * of its frames took over 50 ms, two missed turns of a 60 Hz screen: a browser that holds a steady 30 a second
 * (a phone saving its battery) is not slow. One bad window proves little (pictures still arriving, the heavy
 * code being read, a scroll), so the page is called slow only on a second bad window that starts ten seconds
 * or more after the first, within a minute of it. Then the listeners are told, once for the page's life.
 *
 * A scene left alone rests after 25 s (the stage), so an untouched slow page is told at about 18 s or not until
 * a hand returns; and every scroll starts the gathering again.
 */

/** A frame slower than this is a slow frame. */
export const SLOW_FRAME_MS = 50;
/** A gap this long is not a frame: the tab was away, or the machine slept. The window starts again. */
export const NOT_A_FRAME_MS = 500;
export const WINDOW_MS = 4000;
/** Fewer frames than this in a window say nothing. */
export const MIN_FRAMES = 16;
export const BAD_SHARE = 0.25;
export const APART_MS = 10_000;
export const FORGET_MS = 60_000;

let sum = 0;
let frames = 0;
let slow = 0;
let from = 0;
/** When the first bad window began; null when there is none to remember. */
let badAt: number | null = null;
let quietUntil = 0;
let lastAt = -Infinity;
let told = false;
/** The clock is too coarse to time a frame with (a browser that blurs it on purpose): nothing is judged. */
let blind = false;
const listeners = new Set<() => void>();

const clear = (): void => {
    sum = 0;
    frames = 0;
    slow = 0;
};

/** One frame of a swaying scene took `gapMs`. Several scenes in view tell of the same frame: it counts once. */
export function paceFrame(gapMs: number, now: number = performance.now()): void {
    if (told || blind) return;
    // Two frames in a row cannot be under a millisecond apart. A clock that says so is rounded to a tenth of a
    // second or so, and would make every frame it does tell of look slow: a fast machine must never be called slow.
    if (gapMs < 1) {
        blind = true;
        return;
    }
    if (now < quietUntil) return;
    // The same frame, told by another scene: it comes well within half a frame of the first telling.
    if (now - lastAt < gapMs / 2) return;
    lastAt = now;
    if (!(gapMs >= 0) || gapMs > NOT_A_FRAME_MS) return clear();
    if (frames === 0) from = now - gapMs;
    sum += gapMs;
    frames += 1;
    if (gapMs > SLOW_FRAME_MS) slow += 1;
    if (sum < WINDOW_MS) return;
    const bad = frames >= MIN_FRAMES && slow / frames >= BAD_SHARE;
    const began = from;
    clear();
    if (!bad) return;
    if (badAt !== null && began - badAt > FORGET_MS) badAt = null;
    if (badAt === null) {
        badAt = began;
        return;
    }
    if (began - badAt < APART_MS) return;
    told = true;
    for (const fn of [...listeners]) fn();
}

/**
 * Something else is at work (the page was painted again, a gift is being taken home, the tab came back, the page
 * was scrolled): what was gathered is dropped, and nothing is gathered for `ms`.
 */
export function paceSettle(ms: number, now: number = performance.now()): void {
    clear();
    quietUntil = Math.max(quietUntil, now + ms);
}

/** Called once, when the page is found to draw slowly. */
export function onSlowPace(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}

/** For tests. */
export function resetPace(): void {
    clear();
    badAt = null;
    quietUntil = 0;
    lastAt = -Infinity;
    told = false;
    blind = false;
}
