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
 * story is fetched before that press. This file is the one place of the page that names the player, the list of
 * stories and the list of words.
 */
import { getLang, type Lang } from '../i18n';
import { STORIES } from '../stories';
import type { StoryDef, StoryWords } from '../stories/format';
import { OPEN_STORY, storyOf } from '../wrappers/meta';
import { svg } from './dom';
import { storyShown } from './innerEntry';
import { wake } from './sound';
import type { StoryHandle, StoryOpening, StoryOptions } from './story';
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

/** The kinds of link on whose screens the control is shown. None yet. */
export const LIVE: ReadonlySet<Step> = new Set<Step>();

const OFF: StoryMay = { control: 'off', mode: 'free', row: null, auto: false };
const DISABLED: StoryMay = { control: 'disabled', mode: 'free', row: null, auto: false };
const FREE: StoryMay = { control: 'on', mode: 'free', row: null, auto: false };

/** The rule of the gift's screen that decides, the first that fits (0: none fits). */
function ruleOf(f: StoryFacts): number {
    if (f.token) return 2;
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

/** It may open by itself: the link names a wrapper whose story plays by itself, and the gift is drawn in that wrapper. */
function mayAuto(f: StoryFacts, env: StoryEnv): boolean {
    return f.named === f.drawn && storyOf({ id: f.named })?.auto === true && !env.still && !env.hidden && !env.seen && !env.tried.has(f.addr);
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
}

/**
 * Open a story from a press. Must be called inside the press: the sound is woken there, before anything is fetched.
 * Resolves with the sheet (shown, or not shown because `may` said no or it was closed on its way); rejects when a file
 * could not be fetched. Asked again while a sheet is open or on its way, it does nothing and resolves with null.
 */
export function watchStory(o: WatchOptions): Promise<StoryHandle | null> {
    if (isStoryOpen()) return Promise.resolve(null);
    wake();
    const lang = getLang();
    const id = o.story ?? OPEN_STORY;
    // Side by side, in the same moment: the player, the story, its words.
    const files = Promise.all([loaders.player(), loaders.story(id), loaders.words(id, lang)]);
    fetching = true;
    let dropped = false;
    cancel = () => (dropped = true);
    const may = (): boolean => !dropped && getLang() === lang && (o.may?.() ?? true);
    const settled = (): void => {
        fetching = false;
        cancel = null;
    };
    return files.then(
        ([player, def, words]) => {
            settled();
            if (!may()) return null;
            const opening = player.openStory({ def, words, from: o.from, auto: false, may });
            last = opening;
            showing = true;
            return opening.finally(() => {
                if (last === opening) showing = false;
            });
        },
        (err: unknown) => {
            settled();
            throw err;
        },
    );
}

/** For the tests: nothing on its way, the real loaders. */
export function resetStoryEntry(): void {
    closeStory();
    fetching = false;
    showing = false;
    last = null;
    cancel = null;
    loaders = REAL;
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
