/**
 * The history entry of a page inside the create step (a guarded link's rules): one key of its own on the entry's state,
 * beside whatever else the state holds. Taken off with `replaceState`, the address left as it is.
 */
export const RULES_KEY = 'rulesPage';

/** The entry in front is the rules page's own. */
export const onRulesEntry = (): boolean => (history.state as Record<string, unknown> | null)?.[RULES_KEY] === true;

/** The entry in front is the rules page's no more: its key is taken off, every other key kept, the address untouched. */
export function dropRulesKey(): void {
    if (!onRulesEntry()) return;
    const rest: Record<string, unknown> = { ...(history.state as Record<string, unknown>) };
    delete rest[RULES_KEY];
    try {
        history.replaceState(rest, '');
    } catch {
        /* no history to write to: nothing stands in the way of Back */
    }
}

/**
 * A story's sheet over the page has a history entry of its own: the same address, the same state and one key more.
 * Back closes the sheet; Close, Escape or the sheet's own button take the entry out again with one step back. The
 * page's router asks here first, on every `popstate` and `hashchange`, and lets alone what belongs to the story.
 *
 * Three things make it hold on a gift's screen:
 * - Exactly one step back of our own is swallowed. When a browser never answers `history.back()`, the next Back
 *   takes the entry out instead, and nothing more is swallowed.
 * - Once a gift is home the page takes the link out of the address (`storyDone`). An entry left from before (the
 *   story's, or the one under it) may still hold the link: any step that lands on it takes the link out of that
 *   entry too, and the page stays where it is. The event of the other kind that the same step brings is swallowed
 *   (only for a moment, and never one that brings a link).
 * - The way home (`storyHome`) waits until the story's entry is out, so that the late step back cannot bring the
 *   gift back over the home page.
 */
export const STORY_KEY = 'storyPage';

/** The entry in front is a story's own. */
export const onStoryEntry = (): boolean => (history.state as Record<string, unknown> | null)?.[STORY_KEY] === true;

/** The open sheet's way to close itself when Back takes its entry out. Null: no sheet is open. */
let sheet: (() => void) | null = null;
/** The open sheet's entry is in front. */
let pushed = false;
/** A step back of our own was asked for and has not come yet. */
let owed = false;
/** The fragment the gift's screen took out of the address once the gift was home, while that screen is on the page. */
let done: string | undefined;
/** The event of the other kind that the step just handled may still bring. */
let echo: 'popstate' | 'hashchange' | null = null;
let echoTimer: ReturnType<typeof setTimeout> | undefined;

const hasLink = (): boolean => location.hash.length > 1;

function stepBack(): void {
    owed = true;
    try {
        history.back();
    } catch {
        owed = false;
    }
}

function push(): void {
    try {
        history.pushState({ ...((history.state as Record<string, unknown> | null) ?? {}), [STORY_KEY]: true }, '');
        pushed = true;
    } catch {
        /* no history to write to: Back leaves the page, as it would without the sheet */
    }
}

/** The sheet was closed from outside (Back took its entry out): told once, and forgotten. */
function closeSheet(): void {
    const close = sheet;
    sheet = null;
    pushed = false;
    close?.();
}

/** The same step may bring a `popstate` and a `hashchange`: the second is swallowed, for this moment only. */
function expectEcho(kind: 'popstate' | 'hashchange'): void {
    echo = kind;
    clearTimeout(echoTimer);
    echoTimer = setTimeout(() => (echo = null), 100);
}

/** An echo is the step's own: it lands where the step left the address, with no link in it. A link always gets in. */
function isEcho(kind: 'popstate' | 'hashchange'): boolean {
    if (echo !== kind) return false;
    echo = null;
    clearTimeout(echoTimer);
    return !hasLink();
}

/** A step landed on the address of a gift already home: its link is taken out of this entry too, and nothing moves. */
function landedOnDone(other: 'popstate' | 'hashchange'): boolean {
    if (done === undefined || location.hash !== done) return false;
    const story = onStoryEntry();
    // The state is kept as it is, the story's key with it: a later Forward onto this entry is then known for a story's
    // and stepped back out, rather than read as an address with no gift.
    try {
        history.replaceState(history.state, '', location.pathname + location.search);
    } catch {
        /* nothing to write to */
    }
    expectEcho(other);
    if (sheet !== null) closeSheet();
    // A story's entry with no sheet over it is a dead step: taken back out (its address is the same now, so the step
    // brings no `hashchange`).
    else if (story) stepBack();
    return true;
}

/** A sheet opened over the page: it gets an entry of its own. `close` is called when Back takes the entry out. */
export function storyOpened(close: () => void): void {
    if (sheet !== null) return;
    sheet = close;
    // A step back of ours is still on its way: the entry is pushed once it has come.
    if (!owed) push();
}

/** A sheet is open over the page. */
export const storyShown = (): boolean => sheet !== null;

/** The sheet was closed by Close, Escape or its own button, or by the page: its entry is taken back out. */
export function storyClosed(): void {
    if (sheet === null) return;
    sheet = null;
    if (pushed) {
        pushed = false;
        stepBack();
    }
}

/** The gift's screen took this fragment out of the address once the gift was home; `undefined` once it is gone. */
export function storyDone(hash: string | undefined): void {
    done = hash;
}

/** Asked first on every `popstate`: true when the step was the story's, and the page has nothing to do. */
export function storyPop(): boolean {
    if (isEcho('popstate')) return true;
    const ours = owed;
    owed = false;
    if (landedOnDone('hashchange')) return true;
    if (ours) {
        if (sheet !== null && !pushed) push();
        return true;
    }
    if (sheet !== null) {
        closeSheet();
        return true;
    }
    // Forward onto the entry of a sheet that is not open: stepped back out, so the next Back is not a press that
    // changes nothing.
    if (onStoryEntry()) {
        stepBack();
        return true;
    }
    return false;
}

/** Asked first on every `hashchange`: true when the change was the story's, and the page has nothing to do. */
export function storyHash(): boolean {
    if (isEcho('hashchange')) return true;
    if (landedOnDone('popstate')) return true;
    // Another link while the sheet is open (pasted into the address bar): the sheet goes, the link is let in.
    if (sheet !== null && hasLink()) closeSheet();
    return false;
}

/**
 * Before the page goes home: true when a step back of the story's comes first, and `go` is called once it has come.
 * So the late step cannot land after the page went home and bring the gift back.
 */
export function storyHome(go: () => void): boolean {
    if (!owed && onStoryEntry()) {
        if (sheet !== null) closeSheet();
        stepBack();
    }
    if (!owed) return false;
    window.addEventListener('popstate', go, { once: true });
    return true;
}

/**
 * A page that opens fresh (a reload, a tab brought back) has no sheet open: what is remembered is forgotten, and an
 * entry left from a sheet is stepped back out, so that one Back is one step.
 */
export function storyStart(): void {
    sheet = null;
    pushed = false;
    owed = false;
    done = undefined;
    echo = null;
    clearTimeout(echoTimer);
    if (onStoryEntry()) stepBack();
}
