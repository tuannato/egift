/**
 * The story validator: a story and its words are held to exactly what `format.ts` states. Like the wrappers' own
 * validator, it reports every problem at once, as plain sentences, and never throws whatever it is given.
 *
 * Each beat is wrapped as a wrapper and handed to the wrappers' own validator, so a beat is held to every rule a
 * wrapper's opening is. Each figure of notes is wrapped as a wrapper's sound whose reveal is set so that the sound's
 * own rule ("over 2500 ms after the reveal") is the figure's limit: only the notes, their pitch, length, number held
 * at once and strength are borrowed, never anything that would depend on the beat's movement.
 *
 * Used by the tests and the development page. The player never carries it.
 */
import type { Lang } from '../i18n';
import { INSTRUMENT_NAMES, SOUND_LIMITS, type NoteDef, type Step } from '../stage/format';
import { wrapperProblems } from '../stage/validate';
import { STORY_LIMITS, captionMs, charsOf, motionEnd, storyMs, type BeatDef, type StoryDef } from './format';

type Rec = Record<string, unknown>;

/** The name a wrapped beat carries: plain, and none of the names reserved for the house. */
export const BEAT_NAME = 'Story beat';

/** Markup, a control character or a line break: a caption is one plain line. */
const UNSAFE = /[<>\u0000-\u001f\u007f\u2028\u2029]|(?:^|[^a-z])(?:javascript|vbscript|data|file|blob)\s*:/i;
/** Something that reads as a place to go or a person to write to. */
const ADDRESS_LIKE = /(?:https?:|www\.|\b[a-z0-9-]+\.[a-z]{2,}\b|@[a-z0-9_]{2,}|\becash:[qp]|\betoken:[qp])/i;

function isPlain(v: unknown): v is Rec {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v) as unknown;
    return proto === Object.prototype || proto === null;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Own data properties of `o` that are allowed; anything else is reported, never read. */
function props(o: Rec, allowed: readonly string[], where: string, p: string[]): Rec {
    const out: Rec = Object.create(null) as Rec;
    for (const key of Reflect.ownKeys(o)) {
        if (typeof key !== 'string') {
            p.push(`${where} has a symbol key.`);
            continue;
        }
        const d = Object.getOwnPropertyDescriptor(o, key);
        if (d === undefined || !('value' in d)) {
            p.push(`${where} has "${key.slice(0, 40)}" as a getter or setter, which is code, not data.`);
            continue;
        }
        if (!allowed.includes(key)) {
            p.push(`${where} has an unknown field "${key.slice(0, 40)}".`);
            continue;
        }
        out[key] = d.value as unknown;
    }
    return out;
}

/** The figure's notes, checked as a wrapper's tune that must be over by `limit` ms. */
function figureProblems(figure: unknown, sound: Rec | undefined, limit: number, where: string, p: string[]): void {
    if (!Array.isArray(figure) || figure.length < 1 || figure.length > STORY_LIMITS.figureNotes) {
        p.push(`${where} must be a list of 1 to ${STORY_LIMITS.figureNotes} notes.`);
        return;
    }
    if (sound === undefined) {
        p.push(`${where} has notes, but the story has no sound to play them on.`);
        return;
    }
    // A stand-in wrapper, valid in every other way, whose opening ends where its reveal is: its only problems are the
    // figure's.
    const reveal = limit - SOUND_LIMITS.afterReveal;
    const stand = {
        id: 'figure',
        name: { vi: BEAT_NAME, en: BEAT_NAME },
        size: [360, 450],
        backdrop: '#000000',
        layers: [{ id: 'a', art: 'a.svg', box: [0, 0, 1, 1] }],
        open: [{ kind: 'move', layer: 'a', at: 0, dur: reveal, to: {} }],
        revealAt: reveal,
        sound: { v: 1, inst: sound.inst, tonic: sound.tonic, score: figure as readonly NoteDef[] },
    };
    for (const q of wrapperProblems(stand)) p.push(`${where}: ${q.replace(/^sound\.score/, 'the figure').replace(/a tune must be over \d+ ms after the reveal \((\d+)\)/, 'a figure must be over by $1 ms')}`);
}

function problemsOf(def: unknown, p: string[]): void {
    if (!isPlain(def)) {
        p.push('A story must be a plain object.');
        return;
    }
    const s = props(def, ['id', 'size', 'sound', 'beats', 'link', 'fixed'], 'The story', p);
    const idOk = typeof s.id === 'string' && STORY_LIMITS.idPattern.test(s.id);
    if (!idOk) p.push('The story id must be lowercase letters, digits and dashes, 1 to 24 long.');
    if (!Array.isArray(s.size) || s.size.length !== 2 || !s.size.every(n => num(n) && n >= 100 && n <= 2000)) p.push('size must be two numbers from 100 to 2000.');

    let sound: Rec | undefined;
    if (s.sound !== undefined) {
        if (!isPlain(s.sound)) p.push('sound must be a plain object.');
        else {
            const before = p.length;
            const o = props(s.sound, ['inst', 'tonic'], 'The sound', p);
            const names: readonly string[] = INSTRUMENT_NAMES;
            if (typeof o.inst !== 'string' || !names.includes(o.inst)) p.push(`sound.inst must be one of ${names.join(', ')}.`);
            if (!num(o.tonic) || o.tonic < SOUND_LIMITS.tonic[0] || o.tonic > SOUND_LIMITS.tonic[1]) p.push(`sound.tonic must be a number from ${SOUND_LIMITS.tonic[0]} to ${SOUND_LIMITS.tonic[1]}.`);
            if (p.length === before) sound = o;
        }
    }

    if (s.link !== undefined && s.link !== 'ecash') p.push('link must be "ecash" or left out.');

    if (s.fixed !== undefined) {
        if (!Array.isArray(s.fixed) || s.fixed.length > STORY_LIMITS.fixedNames) p.push(`fixed must be a list of at most ${STORY_LIMITS.fixedNames} names.`);
        else
            for (const n of s.fixed as unknown[])
                if (typeof n !== 'string' || n.length > STORY_LIMITS.fixedChars || !/^[\p{L}\p{N}]+$/u.test(n)) p.push(`A fixed name must be letters and digits, 1 to ${STORY_LIMITS.fixedChars} long.`);
    }

    const [least, most] = STORY_LIMITS.beats;
    if (!Array.isArray(s.beats) || s.beats.length < least || s.beats.length > most) {
        p.push(`beats must be a list of ${least} to ${most} beats.`);
        return;
    }
    const last = s.beats.length - 1;
    s.beats.forEach((raw: unknown, i) => {
        const where = `beat ${i + 1}`;
        if (!isPlain(raw)) {
            p.push(`${where} must be a plain object.`);
            return;
        }
        const b = props(raw, ['backdrop', 'layers', 'open', 'afterglow', 'figures'], where, p);
        // The beat as a wrapper: the story's id and size, a plain name, revealed when its movement ends, no sound.
        const open = Array.isArray(b.open) && b.open.every(st => isPlain(st) && num(st.at) && num(st.dur)) ? motionEnd(b.open as readonly Step[]) : 0;
        const wrapped: Rec = {
            id: idOk ? s.id : 'story',
            name: { vi: BEAT_NAME, en: BEAT_NAME },
            size: s.size,
            backdrop: b.backdrop,
            layers: b.layers,
            open: b.open,
            revealAt: open,
        };
        if (b.afterglow !== undefined) wrapped.afterglow = b.afterglow;
        for (const q of wrapperProblems(wrapped)) p.push(`${where}: ${q}`);
        if (b.figures !== undefined) {
            if (!Array.isArray(b.figures) || b.figures.length > STORY_LIMITS.captions[1]) p.push(`${where} figures must be a list of at most ${STORY_LIMITS.captions[1]} figures, one per caption.`);
            else b.figures.forEach((f: unknown, k) => figureProblems(f, sound, i === last ? STORY_LIMITS.lastFigureEndMs : STORY_LIMITS.figureEndMs, `${where} figure ${k + 1}`, p));
        }
    });
}

/** Every problem with a story's data, as plain sentences. Empty = valid. Never throws, whatever it is given. */
export function storyProblems(def: unknown): string[] {
    const p: string[] = [];
    try {
        problemsOf(def, p);
    } catch {
        p.push('The story could not be read safely (a hostile or broken object).');
    }
    return p;
}

/** What the words of a story are checked against: how many beats it has, their moves and figures, its link and its names. */
export type StoryShape = Pick<StoryDef, 'link' | 'fixed'> & { readonly beats: readonly Pick<BeatDef, 'open' | 'figures'>[] };

/** The eCash site's own name, standing alone: not part of a longer address. */
const ECASH_SITE = /(?<![\p{L}\p{N}_.@/:-])e\.cash(?![\p{L}\p{N}_/:@-]|\.[\p{L}\p{N}])/u;

/** One line of words: present, plain, and short enough. `place` allows the story's own link's site, once. */
function line(v: unknown, most: number, where: string, p: string[], place?: RegExp): v is string {
    if (typeof v !== 'string' || v.trim() === '') {
        p.push(`${where} must be a line of words.`);
        return false;
    }
    if (v !== v.trim() || /\s{2}/.test(v)) p.push(`${where} has spaces at an end or two in a row.`);
    if (charsOf(v) > most) p.push(`${where} must be at most ${most} characters, not ${charsOf(v)}.`);
    if (UNSAFE.test(v)) p.push(`${where} holds markup, a control character or a line break.`);
    if (/\p{Cf}/u.test(v)) p.push(`${where} holds an invisible character.`);
    const rest = place !== undefined ? v.replace(place, '') : v;
    if (ADDRESS_LIKE.test(rest)) p.push(`${where} holds a web address, a handle or a wallet address.`);
    return true;
}

function wordsOf(words: unknown, lang: Lang, story: StoryShape, p: string[]): void {
    if (!isPlain(words)) {
        p.push('The words must be a plain object.');
        return;
    }
    const w = props(words, ['msPerChar', 'replay', 'close', 'title', 'captions', 'end', 'open'], 'The words', p);
    const [slow, fast] = [STORY_LIMITS.msPerChar[1], STORY_LIMITS.msPerChar[0]];
    const rateOk = num(w.msPerChar) && w.msPerChar >= fast && w.msPerChar <= slow;
    if (!rateOk) p.push(`msPerChar must be a number from ${fast} to ${slow}.`);
    for (const k of ['replay', 'close', 'title'] as const) line(w[k], STORY_LIMITS.labelChars, k, p);
    // The story's own site may be named on its end card and its button, and nowhere else.
    const site = story.link === 'ecash' ? ECASH_SITE : undefined;
    if (w.end !== undefined) line(w.end, STORY_LIMITS.captionChars, 'end', p, site);
    if (story.link !== undefined) line(w.open, STORY_LIMITS.labelChars, 'open', p, site);
    else if (w.open !== undefined) p.push('open is a button to the story\'s link, and this story has none.');

    const most = lang === 'vi' ? STORY_LIMITS.captionCharsVi : STORY_LIMITS.dense.includes(lang) ? STORY_LIMITS.captionCharsDense : STORY_LIMITS.captionChars;
    const fixed = story.fixed ?? [];
    if (!Array.isArray(w.captions) || w.captions.length !== story.beats.length) {
        p.push(`captions must be a list of ${story.beats.length} lists, one per beat.`);
        return;
    }
    let clean = true;
    w.captions.forEach((list: unknown, i) => {
        const where = `beat ${i + 1}`;
        const [least, most2] = STORY_LIMITS.captions;
        if (!Array.isArray(list) || list.length < least || list.length > most2) {
            p.push(`${where} must have ${least} or ${most2} captions.`);
            clean = false;
            return;
        }
        const figures = story.beats[i]!.figures?.length ?? 0;
        if (figures > list.length) p.push(`${where} has ${figures} figures of notes and ${list.length} captions; at most one figure per caption.`);
        list.forEach((c: unknown, k) => {
            const at = `${where} caption ${k + 1}`;
            if (!line(c, most, at, p)) {
                clean = false;
                return;
            }
            // A name kept in every language is written exactly so: never in other letters' case.
            for (const name of fixed) {
                const loose = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
                for (const m of c.match(loose) ?? []) if (m !== name) p.push(`${at} writes "${m}"; the name is spelled "${name}" in every language.`);
            }
        });
    });
    if (clean && rateOk) {
        const ms = storyMs(story.beats, { msPerChar: w.msPerChar as number, captions: w.captions as string[][] });
        if (ms > STORY_LIMITS.storyMs) p.push(`The story runs ${Math.round(ms / 100) / 10} s in this language; at most ${STORY_LIMITS.storyMs / 1000} s.`);
    }
}

/**
 * Every problem with one language's words for a story, as plain sentences. Empty = valid. Never throws.
 * `story` is the story they belong to (its beats' moves and figures set the time; its link and names, what the words
 * may say).
 */
export function wordsProblems(words: unknown, lang: Lang, story: StoryShape): string[] {
    const p: string[] = [];
    try {
        wordsOf(words, lang, story, p);
    } catch {
        p.push('The words could not be read safely (a hostile or broken object).');
    }
    return p;
}

/** For a test's message: how long each caption of these words stands. */
export function captionTimes(words: { readonly msPerChar: number; readonly captions: readonly (readonly string[])[] }): number[][] {
    return words.captions.map(list => list.map(c => captionMs(c, words.msPerChar)));
}
