/**
 * The story format: what a story IS.
 *
 * A story is a short explainer the page can show over itself: a few beats, each one picture that moves once, with
 * one or two captions under it and, if the page's sound is on, one short figure of notes per caption. It runs by
 * itself, from the first beat to the last, and then stops on an end card.
 *
 * Like a wrapper, a story is data and pictures, never code. A beat is drawn by the same stage as a wrapper's opening,
 * with the same layers, moves and limits: the player wraps each beat as a wrapper and hands it to the stage. A beat
 * carries no text: its captions live in one words file per story and language (`StoryWords`), so a story's pictures
 * and sounds are the same in every language and only the words are fetched for the reader's own.
 *
 * A beat has no length of its own: its time comes from its captions, read at the language's own pace (`captionMs`),
 * and is never shorter than its moves and its notes (`beatMs`).
 */
import type { Lang } from '../i18n';
import type { IdleStep, Instrument, LayerDef, NoteDef, Step, WrapperDef } from '../stage/format';

export interface StoryDef {
    /** `[a-z0-9-]{1,24}`. Also the folder its pictures are in: `public/stories/<id>/`. */
    readonly id: string;
    /** The canvas every beat is drawn on, in story units ([360, 450] as a wrapper's). */
    readonly size: readonly [number, number];
    /** One instrument and one home note for the whole story. Without it the story has no notes. */
    readonly sound?: { readonly inst: Instrument; readonly tonic: number };
    /** In the order they are shown: 2 to 8. */
    readonly beats: readonly BeatDef[];
    /**
     * The end card's one button to a place outside the page, from a closed list: `ecash` opens the eCash site. A new
     * place is a change of the page, never of a story.
     */
    readonly link?: 'ecash';
    /** Names spelled the same in every language, as the captions must write them: ['eCash', 'XEC']. */
    readonly fixed?: readonly string[];
}

/** One beat: a picture that moves once, as a wrapper's opening does, and may keep a gentle loop once it has. */
export interface BeatDef {
    readonly backdrop: string;
    readonly layers: readonly LayerDef[];
    /** The beat's one movement. At most 6000 ms, as a wrapper's opening. */
    readonly open: readonly Step[];
    /** Loops once the movement is over. A beat has no loops before it. */
    readonly afterglow?: readonly IdleStep[];
    /**
     * One short figure of notes for each caption, played from the moment that caption shows: at most as many figures
     * as the beat has captions. Times are from the caption's start.
     */
    readonly figures?: readonly (readonly NoteDef[])[];
}

/** A story's words in one language: the captions, the end card and the names of the sheet's own buttons. */
export interface StoryWords {
    /** How long a reader of this language takes per character, in ms: 85 for alphabets and Thai, more for CJK. */
    readonly msPerChar: number;
    /** The button that plays the story again from its first beat. */
    readonly replay: string;
    /** The button that closes the story. */
    readonly close: string;
    /** The name of the story's dialog. */
    readonly title: string;
    /** One list per beat, in order: one or two captions each. Plain text. */
    readonly captions: readonly (readonly string[])[];
    /** The end card's standing line. */
    readonly end?: string;
    /** The end card's button to the story's `link`. */
    readonly open?: string;
}

export const STORY_LIMITS = {
    idPattern: /^[a-z0-9-]{1,24}$/,
    beats: [2, 8],
    /** Captions in one beat. */
    captions: [1, 2],
    /** Characters in one caption (`charsOf`), by language. */
    captionChars: 90,
    captionCharsDense: 40,
    captionCharsVi: 70,
    /** Languages written densely, where a caption is short in characters. */
    dense: ['ja', 'ko', 'zh-Hans', 'zh-Hant'] as readonly Lang[],
    msPerChar: [70, 300],
    /** A caption stands for 1500 ms and the reading of its characters, kept between these. */
    captionBaseMs: 1500,
    captionMs: [3500, 9200],
    /** A beat stands at least this long after its movement ends, and after its last figure ends. */
    afterMotionMs: 500,
    afterFigureMs: 300,
    /** The cross-fade from one beat to the next. */
    crossFadeMs: 400,
    /** The whole story, any language, end card not counted. */
    storyMs: 90_000,
    /** A figure: so many notes, over by this long after its caption starts (the last beat's may ring on longer). */
    figureNotes: 16,
    figureEndMs: 3200,
    lastFigureEndMs: 6000,
    /** Names in `fixed`, and the length of one. */
    fixedNames: 8,
    fixedChars: 24,
    /** The buttons' names and the dialog's. */
    labelChars: 40,
} as const;

/**
 * The characters a reader reads: letters as they are written whole (a Vietnamese letter with its marks, a Korean
 * syllable), and the marks Thai stacks on its letters not counted.
 */
export function charsOf(text: string): number {
    return [...text.normalize('NFC').replace(/\p{M}/gu, '')].length;
}

/** How long one caption stands, in ms. */
export function captionMs(text: string, msPerChar: number): number {
    const [lo, hi] = STORY_LIMITS.captionMs;
    return Math.min(hi, Math.max(lo, STORY_LIMITS.captionBaseMs + charsOf(text) * msPerChar));
}

/** When a list of moves is over: the latest end of any of them. */
export function motionEnd(open: readonly Step[]): number {
    return open.reduce((a, s) => Math.max(a, s.at + s.dur), 0);
}

/** When a figure's last note is let go, from its caption's start. */
export function figureEnd(notes: readonly NoteDef[]): number {
    return notes.reduce((a, n) => Math.max(a, n.at + n.dur), 0);
}

/**
 * How long a beat stands, in ms: its captions one after the other, and never less than its movement and its last
 * figure need. `times` are its captions' own times, in order.
 */
export function beatMs(beat: Pick<BeatDef, 'open' | 'figures'>, times: readonly number[]): number {
    const read = times.reduce((a, n) => a + n, 0);
    let sound = 0;
    let start = 0;
    (beat.figures ?? []).forEach((f, i) => {
        sound = Math.max(sound, start + figureEnd(f) + STORY_LIMITS.afterFigureMs);
        start += times[i] ?? 0;
    });
    return Math.max(read, motionEnd(beat.open) + STORY_LIMITS.afterMotionMs, sound);
}

/** How long the whole story runs in one language, from the first beat to the end card. */
export function storyMs(beats: readonly Pick<BeatDef, 'open' | 'figures'>[], words: Pick<StoryWords, 'msPerChar' | 'captions'>): number {
    const each = beats.map((b, i) => beatMs(b, (words.captions[i] ?? []).map(c => captionMs(c, words.msPerChar))));
    return each.reduce((a, n) => a + n, 0) + Math.max(0, beats.length - 1) * STORY_LIMITS.crossFadeMs;
}

/** The name a wrapped beat carries: plain, and none of the names reserved for the house. */
export const BEAT_NAME = 'Story beat';

/**
 * A beat as the stage is handed it: a wrapper with the story's id and size, revealed when its movement ends, and no
 * sound of its own (the player plays the beat's figures itself).
 */
export function beatWrapper(def: Pick<StoryDef, 'id' | 'size'>, beat: BeatDef): WrapperDef {
    return {
        id: def.id,
        // The stage asks for a name in the languages a wrapper must name itself in; a beat's is never shown.
        name: { vi: BEAT_NAME, en: BEAT_NAME } as WrapperDef['name'],
        size: def.size,
        backdrop: beat.backdrop,
        layers: beat.layers,
        open: beat.open,
        ...(beat.afterglow ? { afterglow: beat.afterglow } : {}),
        revealAt: motionEnd(beat.open),
    };
}
