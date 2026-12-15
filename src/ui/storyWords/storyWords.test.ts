import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_LANGS, type Lang } from '../../i18n';
import { charsOf, storyMs, type StoryWords } from '../../stories/format';
import { wordsProblems, type StoryShape } from '../../stories/validate';
import { WORDS } from './index';

/* The words of every story, in all thirteen languages: each file is there, is fetched on its own, and says the same
   thing in the same shape as every other language. */

/**
 * What the words of each story are checked against. Until a story's beats are written (with their moves and their
 * figures of notes), its words are checked against its shape alone: how many beats, its link, its names. The time then
 * counts the captions only; the beats' own moves may only make a beat longer, and the story's own test holds the whole.
 */
const SHAPES: Record<string, StoryShape> = {
    ecash: { link: 'ecash', fixed: ['eCash', 'XEC'], beats: Array.from({ length: 5 }, () => ({ open: [] })) },
};

const DIR = join(process.cwd(), 'src/ui/storyWords');
const STORY_IDS = Object.keys(WORDS);
const load = async (story: string): Promise<Record<Lang, StoryWords>> =>
    Object.fromEntries(await Promise.all(ALL_LANGS.map(async l => [l, await WORDS[story]![l]()] as const))) as Record<Lang, StoryWords>;
const fileOf = (story: string, lang: Lang): string => `storyWords-${story}-${lang.replace('-', '')}.ts`;

describe("the stories' words", () => {
    it('every story has words in all thirteen languages, and every words file belongs to one of them', () => {
        expect(STORY_IDS).toEqual(Object.keys(SHAPES));
        for (const story of STORY_IDS) expect(Object.keys(WORDS[story]!).sort(), story).toEqual([...ALL_LANGS].sort());
        const files = readdirSync(DIR).filter(f => f.startsWith('storyWords-') && f.endsWith('.ts'));
        expect(files.sort()).toEqual(STORY_IDS.flatMap(s => ALL_LANGS.map(l => fileOf(s, l))).sort());
    });

    it('each language passes every rule of a story\'s words', async () => {
        for (const story of STORY_IDS) {
            const all = await load(story);
            for (const lang of ALL_LANGS) expect(wordsProblems(all[lang], lang, SHAPES[story]!), `${story} ${lang}`).toEqual([]);
        }
    });

    it('every language has as many captions in each beat as the Vietnamese, the same names in each, and the same numbers, and no others', async () => {
        const names = (c: string, fixed: readonly string[]): string[] => fixed.flatMap(n => c.split(n).slice(1).map(() => n)).sort();
        const numbers = (c: string): string[] => (c.match(/\p{Nd}+/gu) ?? []).sort();
        for (const story of STORY_IDS) {
            const all = await load(story);
            const ref = all.vi;
            for (const lang of ALL_LANGS) {
                const w = all[lang];
                expect(w.captions.map(b => b.length), `${story} ${lang}`).toEqual(ref.captions.map(b => b.length));
                w.captions.forEach((b, i) =>
                    b.forEach((c, k) => {
                        expect(names(c, SHAPES[story]!.fixed ?? []), `${story} ${lang} beat ${i + 1} caption ${k + 1}`).toEqual(names(ref.captions[i]![k]!, SHAPES[story]!.fixed ?? []));
                        expect(numbers(c), `${story} ${lang} beat ${i + 1} caption ${k + 1}`).toEqual(numbers(ref.captions[i]![k]!));
                    }),
                );
                // No figure of money, and no word for one, beyond what the Vietnamese says.
                expect(w.captions.flat().join(' '), `${story} ${lang}`).not.toMatch(/[$€£¥₫₩฿%]/u);
                expect(w.end === undefined, `${story} ${lang}`).toBe(ref.end === undefined);
            }
        }
    });

    it('each language reads at its own pace, the same in every story: 85 ms a character for alphabets and Thai, 100 Korean, 140 Chinese, 250 Japanese', async () => {
        const pace: Record<Lang, number> = { en: 85, de: 85, es: 85, fr: 85, id: 85, pt: 85, ru: 85, th: 85, vi: 85, ko: 100, 'zh-Hans': 140, 'zh-Hant': 140, ja: 250 };
        const seen = new Map<Lang, Pick<StoryWords, 'msPerChar' | 'replay' | 'close'>>();
        for (const story of STORY_IDS) {
            const all = await load(story);
            for (const lang of ALL_LANGS) {
                const w = all[lang];
                expect(w.msPerChar, `${story} ${lang}`).toBe(pace[lang]);
                // The sheet's own buttons and the pace are the language's, not the story's: the same in every story.
                const own = { msPerChar: w.msPerChar, replay: w.replay, close: w.close };
                expect(own, `${story} ${lang}`).toEqual(seen.get(lang) ?? own);
                seen.set(lang, own);
            }
        }
    });

    it("the eCash story's Vietnamese is the approved script's, by the length of each caption the script gives; it reads in about 54 seconds", async () => {
        const vi = await WORDS.ecash!.vi();
        expect(vi.captions.map(b => b.map(charsOf))).toEqual([[30, 21], [69, 59], [53, 66], [48, 62], [51]]);
        const ms = storyMs(SHAPES.ecash!.beats, vi);
        expect(ms).toBeGreaterThan(53_000);
        expect(ms).toBeLessThan(56_000);
    });

    it('in the source: the list names every words file through a fetch of its own; a words file imports nothing but types', () => {
        const index = readFileSync(join(DIR, 'index.ts'), 'utf8');
        const lazy = [...index.matchAll(/import\('\.\/(storyWords-[a-z0-9-]+-[A-Za-z]+)'\)/g)].map(m => `${m[1]}.ts`);
        expect(lazy.sort()).toEqual(STORY_IDS.flatMap(s => ALL_LANGS.map(l => fileOf(s, l))).sort());
        expect(index).not.toMatch(/^import(?! type)/m);
        for (const f of readdirSync(DIR).filter(f => f.startsWith('storyWords-'))) {
            const src = readFileSync(join(DIR, f), 'utf8');
            for (const line of src.split('\n').filter(l => /^\s*import\b/.test(l))) expect(line, f).toMatch(/^import type /);
            expect(src, f).not.toMatch(/\bimport\(/);
        }
    });

    it("in the source: among the page's modules, only the story's entry imports the list of words", () => {
        const src = join(process.cwd(), 'src');
        const all = (d: string): string[] =>
            readdirSync(join(src, d)).flatMap(n => {
                const p = join(d, n);
                return statSync(join(src, p)).isDirectory() ? all(p) : n.endsWith('.ts') && !n.endsWith('.test.ts') ? [p] : [];
            });
        const users = all('').filter(f => !f.startsWith('ui/storyWords/') && /from '[./]*(?:ui\/)?storyWords(?:\/index)?'|import\('[./]*(?:ui\/)?storyWords(?:\/index)?'\)/.test(readFileSync(join(src, f), 'utf8')));
        for (const f of users) expect(f).toBe('ui/storyEntry.ts');
    });
});
