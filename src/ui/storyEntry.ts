/**
 * The way into a story, in the shop's first files.
 *
 * `storyMay` says, from what a gift's screen knows, whether the control that opens a story is shown, shown but not
 * pressable, or hidden; whether the sheet carries the gift's standing row; and whether it may open by itself. It is a
 * plain function of its facts, so it is tested as a table. `LIVE` names the kinds of link on whose screens it applies:
 * a kind that is not in it never shows the control.
 *
 * `watchStory` opens a story from a press. It wakes the page's sound inside the press, then fetches the player, the
 * story and the story's words in the page's language side by side, and hands the two last to the player. Nothing of a
 * story is fetched before that press, but for one case: on the "done" screen of a gift whose link names a wrapper with
 * a story, it opens by itself 2 s after "done", once per browser (`gift.story`), without waking the sound. This file is
 * the one place of the page that names the player, the list of stories and the list of words.
 */
import type { PackageLink } from '../core';
import { getLang, t, type Lang } from '../i18n';
import { STORIES } from '../stories';
import type { StoryDef, StoryWords } from '../stories/format';
import { OPEN_STORY, STORY_CTA, storyAfter, storyOf } from '../wrappers/meta';
import { isBusy, onBusyChange } from './busy';
import { lowGraphics } from './calm';
import { onCapsulesGone, setLiftCap } from './capsule';
import { h, svg } from './dom';
import { storyDone, storyShown } from './innerEntry';
import { autoKeep } from './kept';
import { prefersReducedMotion } from './stageCard';
import { wake } from './sound';
import type { StoryHandle, StoryHeld, StoryHold, StoryOpening, StoryOptions } from './story';
import { WORDS } from './storyWords';

/* ------------------------------------------------------------------ what a gift's screen knows */

export type Kind = 'plain' | 'shared' | 'guarded';
export type Step = `done:${Kind}` | Kind;

/** What a gift's screen knows of its gift, gathered each time it draws. */
export interface StoryFacts {
    readonly kind: Kind;
    /** The gift's address: what "tried" and "cancelled" are kept by. */
    readonly addr: string;
    readonly state: 'loading' | 'unread' | 'empty' | 'taken' | 'funded';
    /** The gift was opened (the slide was committed); its opening has played out. */
    readonly opened: boolean;
    readonly revealed: boolean;
    /** The gift arrived home; nothing is left behind at its address. */
    readonly finished: boolean;
    readonly whole: boolean;
    /** It was taken home in this tab. */
    readonly tookHere: boolean;
    /** A take is running, waiting for its answer, or switching to another gift. */
    readonly locked: boolean;
    /** A take is about to start by itself. */
    readonly autoTake: boolean;
    /** Every deposit is final; the gift holds a token. */
    readonly final: boolean;
    readonly token: boolean;
    /** The wrapper the link names, and the wrapper the gift is drawn in. */
    readonly named: string;
    readonly drawn: string;
    /** The fragment the screen took out of the address once the gift was home. */
    readonly doneHash?: string;
}

/** What is not the gift's own. */
export interface StoryEnv {
    /** The kinds of link, and the kinds whose "done" screen alone, on which the control may show. */
    readonly live: ReadonlySet<Step>;
    /** Reduced motion is asked for, or light graphics are on. */
    readonly still: boolean;
    readonly hidden: boolean;
    /** This browser has shown the story before. */
    readonly seen: boolean;
    /** The gift addresses for which an opening by itself was tried or cancelled on this page load. */
    readonly tried: ReadonlySet<string>;
}

export interface StoryMay {
    readonly control: 'off' | 'disabled' | 'on';
    readonly mode: 'free' | 'held';
    readonly row: 'open' | 'take' | null;
    readonly auto: boolean;
}

/** The kinds of link on whose screens the control is shown: every screen of every kind of link. */
export const LIVE: ReadonlySet<Step> = new Set<Step>(['plain', 'shared', 'guarded', 'done:plain', 'done:shared', 'done:guarded']);
let live: ReadonlySet<Step> = LIVE;

/** For the tests: other live steps, or the page's own again (`null`). */
export function setStoryLiveForTests(steps: Iterable<Step> | null): void {
    live = steps === null ? LIVE : new Set(steps);
}

/** The kind of a link, from the link alone. */
export const kindOf = (link: PackageLink): Kind => (link.guarded !== undefined ? 'guarded' : link.many === true ? 'shared' : 'plain');

const OFF: StoryMay = { control: 'off', mode: 'free', row: null, auto: false };
const DISABLED: StoryMay = { control: 'disabled', mode: 'free', row: null, auto: false };
const FREE: StoryMay = { control: 'on', mode: 'free', row: null, auto: false };

/** The rule of the gift's screen that decides, the first that fits (0: none fits). */
function ruleOf(f: StoryFacts): number {
    if (f.state === 'loading' || f.state === 'unread') return 3;
    if (f.state === 'empty' || f.state === 'taken') return 4;
    if (f.state === 'funded' && !f.finished && !f.final) return 5;
    if (f.finished && f.whole && f.tookHere) return 6;
    if (f.finished && !f.whole) return 7;
    if (f.locked) return 8;
    if (f.autoTake) return 9;
    if (f.opened && !f.revealed) return 10;
    if (f.state === 'funded' && !f.opened) return 11;
    if (f.state === 'funded' && f.opened && f.revealed) return 12;
    return 0;
}

/**
 * It may open by itself: the link names a wrapper whose story plays by itself, the gift is drawn in that wrapper, and it
 * holds no token.
 */
function mayAuto(f: StoryFacts, env: StoryEnv): boolean {
    return !f.token && f.named === f.drawn && storyOf({ id: f.named })?.auto === true && !env.still && !env.hidden && !env.seen && !env.tried.has(f.addr);
}

function byRule(rule: number, f: StoryFacts, env: StoryEnv): StoryMay {
    switch (rule) {
        case 3:
        case 4:
            return FREE;
        case 6:
            return { ...FREE, auto: mayAuto(f, env) };
        case 7:
        case 8:
        case 9:
        case 10:
            return DISABLED;
        case 11:
            return { control: 'on', mode: 'held', row: 'open', auto: false };
        case 12:
            return { control: 'on', mode: 'held', row: 'take', auto: false };
        default:
            return OFF;
    }
}

/**
 * What the control and the sheet do on a gift's screen. `facts` null: a screen with no gift state of its own (a
 * riddle's question, a waiting room, a guard's scene), where only the kind of link is known. A kind in `live`: every
 * rule applies. Only its "done" in `live`: the "done" screen alone shows the control. Else it is hidden.
 */
export function storyMay(kind: Kind, facts: StoryFacts | null, env: StoryEnv): StoryMay {
    if (env.live.has(kind)) return facts === null ? FREE : byRule(ruleOf(facts), facts, env);
    if (facts === null || !env.live.has(`done:${kind}`)) return OFF;
    const rule = ruleOf(facts);
    return rule === 6 ? byRule(6, facts, env) : OFF;
}

/* ------------------------------------------------------------------ fetching and opening */

export interface StoryLoaders {
    player(): Promise<{ openStory(o: StoryOptions): StoryOpening }>;
    story(id: string): Promise<StoryDef>;
    words(id: string, lang: Lang): Promise<StoryWords>;
}

const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);

const REAL: StoryLoaders = {
    player: () => import('./story'),
    story: id => own(STORIES, id)?.() ?? Promise.reject(new Error(`No story ${id}.`)),
    words: (id, lang) => {
        const of = own(WORDS, id);
        return (of ? own(of, lang)?.() : undefined) ?? Promise.reject(new Error(`No words for the story ${id} in ${lang}.`));
    },
};
let loaders: StoryLoaders = REAL;

/** For the tests: other loaders, or the real ones again (`null`). */
export function setStoryLoaders(l: StoryLoaders | null): void {
    loaders = l ?? REAL;
}

/** The files of a sheet are coming. */
let fetching = false;
/** Which fetch is the latest: only it may say that the files are no longer coming. */
let asked = 0;
/** A sheet's pictures are coming: it is not shown yet. */
let showing = false;
/** The last sheet asked for; closing it again does nothing. */
let last: StoryHandle | null = null;
/** Drops the sheet whose files are still coming. */
let cancel: (() => void) | null = null;

/** A story's sheet is open, or on its way. */
export function isStoryOpen(): boolean {
    return fetching || showing || storyShown();
}

/** Closes the sheet, open or on its way, without giving the focus back. */
export function closeStory(): void {
    cancel?.();
    last?.close();
    // A sheet closed before its pictures came is never shown: it is no longer on its way.
    showing = false;
}

export interface WatchOptions {
    /** The story; the page's own when left out. */
    readonly story?: string;
    /** The control pressed: it gets the focus back when the person closes the sheet. */
    readonly from: HTMLElement | null;
    /** Asked once the files are here and again once the pictures are: false, and nothing is shown. */
    may?(): boolean;
    /** Opened by itself, not by a press: the sound is not woken, and the sheet plays at the level of one that was. */
    readonly auto?: boolean;
    /** The gift under the sheet is not home: the sheet's row hands the person back to it. */
    readonly held?: StoryHeld;
}

/* ------------------------------------------------------------------ what this browser has seen */

/** The stories this browser has shown, by id: a short list in storage, read once, and those shown on this page. */
const SEEN_KEY = 'gift.story';
let seen: Set<string> | null = null;

function seenSet(): Set<string> {
    if (seen) return seen;
    seen = new Set();
    try {
        for (const id of (localStorage.getItem(SEEN_KEY) ?? '').split(',')) if (Object.prototype.hasOwnProperty.call(STORIES, id)) seen.add(id);
    } catch {
        /* storage refused: remembered for this page only */
    }
    return seen;
}

/** This browser has shown this story. */
export const storySeen = (id: string): boolean => seenSet().has(id);

/** A story's sheet was shown: kept in storage too, unless records are switched off or storage is refused. */
function markSeen(id: string): void {
    const s = seenSet();
    if (s.has(id)) return;
    s.add(id);
    // The control on the page is quiet from now on.
    count();
    if (!autoKeep()) return;
    try {
        localStorage.setItem(SEEN_KEY, [...s].join(','));
    } catch {
        /* remembered for this page only */
    }
}

/**
 * Open a story from a press. Must be called inside the press: the sound is woken there, before anything is fetched.
 * Resolves with the sheet (shown, or not shown because `may` said no or it was closed on its way); rejects when a file
 * could not be fetched. Asked again while a sheet is open or on its way, it does nothing and resolves with null.
 */
export function watchStory(o: WatchOptions): Promise<StoryHandle | null> {
    if (isStoryOpen()) return Promise.resolve(null);
    if (!o.auto) wake();
    const lang = getLang();
    const id = o.story ?? OPEN_STORY;
    // Side by side, in the same moment: the player, the story, its words.
    const files = Promise.all([loaders.player(), loaders.story(id), loaders.words(id, lang)]);
    fetching = true;
    const n = ++asked;
    let dropped = false;
    // Dropped: nothing is shown when the files come, and they no longer count as coming.
    cancel = () => {
        dropped = true;
        settled();
    };
    const may = (): boolean => !dropped && getLang() === lang && (o.may?.() ?? true);
    function settled(): void {
        if (asked !== n) return;
        fetching = false;
        cancel = null;
    }
    return files.then(
        ([player, def, words]) => {
            settled();
            if (!may()) return null;
            const opening = player.openStory({ def, words, from: o.from, auto: o.auto === true, may, ...(o.held ? { held: o.held } : {}) });
            last = opening;
            showing = true;
            return opening.finally(() => {
                if (last === opening) showing = false;
                // Shown, not only asked for: the story counts as seen.
                if (storyShown()) markSeen(id);
            });
        },
        (err: unknown) => {
            settled();
            throw err;
        },
    );
}

/** For the tests: nothing on its way, the real loaders, a page just loaded. */
export function resetStoryEntry(): void {
    closeStory();
    setLiftCap(false);
    fetching = false;
    showing = false;
    last = null;
    cancel = null;
    loaders = REAL;
    live = LIVE;
    seen = null;
    autoEnd?.();
    tried.clear();
    quiet = false;
    spent = 0;
    from = 0;
    clearTimeout(tick);
    clearTimeout(noteTimer);
    pill = null;
    facts = null;
    started = false;
    mine = null;
    owed = false;
    landed = null;
    lines = null;
    hold = undefined;
}

/* ------------------------------------------------------------------ the control on a gift's screen */

/** Gift addresses whose story was tried by itself on this page (or the wait for it cancelled): never again. */
const tried = new Set<string>();
/** Ends the wait for the story to open by itself, or its fetch. */
let autoEnd: (() => void) | null = null;
/** After "done", the story opens by itself after this long; and only if it is all here this long after "done". */
const AUTO_WAIT_MS = 2000;
const AUTO_MOST_MS = 6000;
/** Any of these on the page during the wait or the fetch: the person is doing something, and it does not open. */
const BUSY_HANDS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/** The control's first time: expanded this long (counted while the page is seen), its soft pulse for the first part. */
const NEW_MS = 10_000;
const PULSE_MS = 5_000;
/** How long the control says that a fetch failed. */
const NOTE_MS = 4000;

/** The control in the page's frame, its line for a screen reader, the kind of its link. */
let pill: HTMLButtonElement | null = null;
let pillSay: HTMLElement | null = null;
let pillKind: Kind = 'plain';
/** What the gift's screen last said of its gift (null: a screen with no gift state of its own). */
let facts: StoryFacts | null = null;
/** A screen has spoken since the control was put in: until then it stays hidden. */
let started = false;
/** The answer the open sheet was asked for under, when the control asked for it. */
let mine: StoryMay | null = null;
/** The sheet was closed by a change of the screen: the screen's next drawing puts the focus on its main line. */
let owed = false;
/** The line the focus was put on then. */
let landed: HTMLElement | null = null;
/** Where the gift's screen draws its lines (`below`), as it last drew them. */
let lines: HTMLElement | null = null;
/** A guarded gift's hold, as its screen reads it (null while the screen is not sure). */
let hold: (() => StoryHold | null) | undefined;
/** The first time is over on this page: the control stays small (on a phone) and still. */
let quiet = false;
/** How much of the first time has been counted, and since when it is counting now (0: not counting). */
let spent = 0;
let from = 0;
let tick: ReturnType<typeof setTimeout> | undefined;
let noteTimer: ReturnType<typeof setTimeout> | undefined;
let noted = false;

const still = (): boolean => prefersReducedMotion() || lowGraphics();
/** The story the control opens: the wrapper's drawn, else the page's own. */
const storyNow = (): string => storyAfter(facts?.drawn);
const answer = (none = false): StoryMay =>
    storyMay(pillKind, facts, { live, still: still(), hidden: document.hidden, seen: storySeen(storyNow()), tried: none ? new Set() : tried });
const same = (a: StoryMay, b: StoryMay): boolean => a.control === b.control && a.mode === b.mode && a.row === b.row;

/** Counts the first time while the control is shown, pressable, given room and seen; sets its classes. */
function count(): void {
    if (from !== 0) spent += Date.now() - from;
    from = 0;
    clearTimeout(tick);
    if (spent >= NEW_MS || storySeen(storyNow())) quiet = true;
    const p = pill;
    if (!p) return;
    p.classList.toggle('is-new', !quiet && spent < PULSE_MS && !still());
    p.classList.toggle('is-small', quiet && !noted);
    p.classList.toggle('is-note', noted);
    if (quiet || p.hidden || p.disabled || document.hidden || !p.isConnected || document.documentElement.dataset.capHigh !== undefined) return;
    from = Date.now();
    tick = setTimeout(count, (spent < PULSE_MS ? PULSE_MS : NEW_MS) - spent);
}

/** The control shows what the screen allows now. */
function paint(): void {
    const p = pill;
    if (!p) return;
    const may = answer();
    p.hidden = !started || may.control === 'off';
    p.disabled = may.control !== 'on' || isBusy();
    // Wherever the control shows, a lifted capsule leaves it room.
    setLiftCap(!p.hidden);
    count();
}

/** A sheet asked for by the control closes when the screen it was asked for is no longer the same. */
function settle(): void {
    if (mine && isStoryOpen() && !same(answer(), mine)) {
        mine = null;
        closeStory();
        owed = true;
    }
}

function press(): void {
    const p = pill;
    if (!p || p.disabled || isStoryOpen()) return;
    const under = answer();
    if (under.control !== 'on') return;
    autoEnd?.();
    quiet = true;
    noted = false;
    clearTimeout(noteTimer);
    if (pillSay) pillSay.textContent = '';
    count();
    mine = under;
    const story = storyNow();
    // Asked again once the files are here: the screen under it may have changed meanwhile.
    const may = (): boolean => p === pill && p.isConnected && !isBusy() && same(answer(), under);
    const kept = hold;
    watchStory({ story, from: p, may, ...(under.mode === 'held' && under.row !== null ? { held: { label: under.row, go, ...(kept ? { hold: kept } : {}) } } : {}) }).catch(() => {
        if (mine === under) mine = null;
        if (p !== pill || !p.isConnected) return;
        noted = true;
        if (pillSay) pillSay.textContent = t('pkg.neterr');
        count();
        noteTimer = setTimeout(() => {
            noted = false;
            if (pillSay) pillSay.textContent = '';
            count();
        }, NOTE_MS);
    });
}

let hooked = false;
function hook(): void {
    if (hooked) return;
    hooked = true;
    document.addEventListener('visibilitychange', count);
    // No room for it (`data-cap-high`): not seen, so not counted.
    document.addEventListener('cap:high', count);
    // The focus moved on by the person: it is theirs again.
    document.addEventListener('focusin', e => {
        if (e.target !== landed) landed = null;
    });
    onBusyChange(paint);
    // The screen under it is being replaced: the control's sheet closes, the control rests until the next screen speaks.
    // A sheet closed so hands the focus to the next gift screen's main line.
    onCapsulesGone(() => {
        autoEnd?.();
        if (mine && isStoryOpen()) {
            closeStory();
            owed = true;
        }
        mine = null;
        landed = null;
        facts = null;
        hold = undefined;
        started = false;
        storyDone(undefined);
        paint();
    });
}

/**
 * The control that opens the story on a gift's screen ("What is eCash?"), for a link of this kind: the button and its
 * line for a screen reader. It starts hidden; the gift's screen shows it (`storyAllow`, `storyScreen`).
 */
export function storyPill(kind: Kind): HTMLElement[] {
    hook();
    clearTimeout(tick);
    if (from !== 0) spent += Date.now() - from;
    from = 0;
    pillKind = kind;
    facts = null;
    started = false;
    noted = false;
    clearTimeout(noteTimer);
    const p = h(
        'button',
        { type: 'button', class: 'story-pill', hidden: true, onclick: press },
        h('span', { class: 'story-pill-mark' }, ecashMark('story-pill-svg')),
        h('span', { class: 'story-pill-text' }, t(STORY_CTA[OPEN_STORY]!)),
    );
    pill = p;
    pillSay = h('span', { class: 'story-pill-say', role: 'status' });
    count();
    return [p, pillSay];
}

/**
 * A gift's screen draws: what it knows of its gift. Called first, before anything is drawn, so that a sheet that no
 * longer fits is gone before the screen speaks. True while the focus is owed to the screen (`storyLand`).
 */
export function storyAllow(f: StoryFacts): boolean {
    facts = f;
    started = true;
    storyDone(f.doneHash);
    settle();
    paint();
    // The first time this gift's "done" is drawn decides, once: whether it opens by itself, from then on 2 s. A later
    // drawing (light graphics switched off, the page seen again) never starts it.
    if (ruleOf(f) === 6 && !tried.has(f.addr)) {
        const auto = answer().auto;
        tried.add(f.addr);
        if (auto) autoPlay(f.addr);
    }
    return owed;
}

/**
 * The story opens by itself on this "done" screen (its address already marked tried), 2 s from now, unless the person
 * touches, presses a key or scrolls meanwhile, and only if all of it is here within 6 s and the screen still allows it.
 * The sound is not woken for it. A fetch that fails shows and keeps nothing.
 */
function autoPlay(addr: string): void {
    autoEnd?.();
    const p = pill;
    let dropped = false;
    let coming = false;
    const ok = (): boolean => !dropped && !isBusy() && p !== null && p === pill && p.isConnected && facts?.addr === addr && answer(true).auto;
    const stop = (): void => {
        if (dropped) return;
        dropped = true;
        clearTimeout(wait);
        clearTimeout(most);
        for (const e of BUSY_HANDS) document.removeEventListener(e, stop, true);
        if (autoEnd === stop) autoEnd = null;
        if (coming) cancel?.();
    };
    autoEnd = stop;
    for (const e of BUSY_HANDS) document.addEventListener(e, stop, { capture: true, passive: true });
    // Past 6 s from "done" it is too late: whatever is still coming is dropped.
    const most = setTimeout(stop, AUTO_MOST_MS);
    const wait = setTimeout(() => {
        if (!ok() || isStoryOpen()) return stop();
        const under = answer();
        coming = true;
        mine = under;
        const done = (): void => {
            coming = false;
            stop();
            // Not shown after all: nothing was opened under this answer.
            if (mine === under && !isStoryOpen()) mine = null;
        };
        watchStory({ story: storyNow(), from: p, auto: true, may: ok }).then(done, done);
    }, AUTO_WAIT_MS);
}

/**
 * The sheet's row was pressed (it has closed): the focus goes to what the gift asks for next, looked up now in the
 * screen's lines. The take panel open: its heading, never its address box. Else the button that takes it home, the
 * slide that opens it, or its amount. Nothing is pressed for the person.
 */
function go(): void {
    const b = lines;
    if (!b?.isConnected) return;
    const head = b.querySelector<HTMLElement>('.panel-take .panel-title');
    const to =
        (head && !head.hidden ? head : null) ??
        [...b.querySelectorAll<HTMLButtonElement>('button')].find(x => !x.disabled && (x.textContent ?? '').trim() === t('pkg.take')) ??
        b.querySelector<HTMLElement>('.slide-knob') ??
        b.querySelector<HTMLElement>('.amount-block');
    if (!to) return;
    if (to.tabIndex < 0 && !to.hasAttribute('tabindex')) to.setAttribute('tabindex', '-1');
    to.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
    to.focus({ preventScroll: true });
}

/**
 * After the screen has drawn: a sheet that closed by itself hands the focus to the screen's main line, once there is one.
 * `held`: a guarded gift's hold, which the sheet's row shows.
 */
export function storyLand(below: HTMLElement, held?: () => StoryHold | null): void {
    lines = below;
    hold = held;
    // Landed before, and that line was drawn again under the focus: the focus goes to the new one.
    const again = landed !== null && !landed.isConnected && (document.activeElement === null || document.activeElement === document.body);
    if (!owed && !again) return;
    const to = below.querySelector<HTMLElement>('.swap-note, .state-title, .result, .done') ?? [...below.querySelectorAll<HTMLButtonElement>('button')].find(b => !b.disabled) ?? null;
    // Nothing to land on yet (the gift is being read again): the next drawing gets it.
    if (!to) return;
    owed = false;
    landed = to;
    if (to.tabIndex < 0 && !to.hasAttribute('tabindex')) to.setAttribute('tabindex', '-1');
    to.focus({ preventScroll: true });
    to.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
}

/** A screen with no gift state of its own draws (a riddle's question, a waiting room): only the link's kind counts. */
export function storyScreen(): void {
    facts = null;
    hold = undefined;
    started = true;
    // Not a gift screen: no line here to hand the focus to.
    owed = false;
    settle();
    paint();
}

/** The gift's screen is left: a sheet the control asked for closes first, and the next gift screen gets the focus. */
export function storyLeave(): void {
    autoEnd?.();
    if (mine && isStoryOpen()) {
        closeStory();
        owed = true;
    }
    mine = null;
}

/* ------------------------------------------------------------------ the mark */

/** The eCash mark, flat, in the colour of the text around it. */
const MARK_D =
    'M58.19,86.51c15.68-9.09,31.51-18.17,47.19-27.26a15,15,0,0,1,15.25,0l23.3,13.34a2.06,2.06,0,0,1,0,3.52l-57,32.83a4.68,4.68,0,0,0-2.34,4.1V140.6a4.45,4.45,0,0,0,2.34,4l23.9,13.78a4.23,4.23,0,0,0,4.54,0l98.49-56.72c16.71-9.68,16.71-37.52,0-47.2l-88.52-51a23.66,23.66,0,0,0-24.48,0l-88.53,51A24.2,24.2,0,0,0,0,75.67c0,34.15.15,68.15,0,102.15a24.22,24.22,0,0,0,12.31,21.26l88.53,51.15a24.4,24.4,0,0,0,24.48,0l88.52-51.15A23.92,23.92,0,0,0,226,177.82V133.41l-105.38,61a15,15,0,0,1-15.25,0l-47-27.27a14.91,14.91,0,0,1-7.62-13.19V99.56a15,15,0,0,1,7.48-13Z';

export function ecashMark(cls: string): SVGElement {
    return svg('svg', { viewBox: '0 0 226 253.5', class: cls, 'aria-hidden': 'true', focusable: 'false' }, svg('path', { 'fill-rule': 'evenodd', fill: 'currentColor', d: MARK_D }));
}

/** A thin open book seen from above: two pages and the spine between them. The mark of a wrapper that carries a story. */
const BOOK_PAGES = 'M12 7.2C9.8 5.6 6.8 5 3.5 5.4v12.4c3.3-.4 6.3.2 8.5 1.8 2.2-1.6 5.2-2.2 8.5-1.8V5.4C17.2 5 14.2 5.6 12 7.2z';
const BOOK_SPINE = 'M12 7.2v12.4';

/** The open book, drawn in lines of the colour around it. With `label` it is a picture with those words; else hidden from screen readers. */
export function bookMark(cls: string, label?: string): SVGElement {
    const named = label !== undefined ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' };
    return svg(
        'svg',
        { viewBox: '0 0 24 24', class: cls, ...named, focusable: 'false', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' },
        svg('path', { d: BOOK_PAGES }),
        svg('path', { d: BOOK_SPINE }),
    );
}
