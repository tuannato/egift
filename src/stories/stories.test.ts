import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_LANGS } from '../i18n';
import { wrapperProblems } from '../stage/validate';
import { WORDS } from '../ui/storyWords';
import { STORIES } from './index';
import { STORY_LIMITS, motionEnd, storyMs, type StoryDef } from './format';
import { BEAT_NAME, storyProblems, wordsProblems } from './validate';
import { STORY_ART_VERSION } from './artVersion.gen';
import { STORY_TUNE_LEVEL } from './tuneLevel.gen';
import { STORY_LEVEL_DB, storyGain, storyTune } from './tuneLevel';
import { TUNE_TRIM_MAX_DB, tuneSig } from '../wrappers/tuneLevel';
// @ts-expect-error a plain script, without types
import { storySource, storyVersions } from '../../scripts/art-version.mjs';
// @ts-expect-error a plain script, without types
import { STORY_FILE_MAX, STORY_ROOT, svgFiles } from '../../scripts/wrap-art.mjs';

/* Every story: its beats, its pictures, its figures and its words in all thirteen languages, held together. */

const DIR = join(process.cwd(), 'src/stories');
const ART = join(process.cwd(), 'public/stories');
const IDS = Object.keys(STORIES);
const all = async (): Promise<StoryDef[]> => Promise.all(IDS.map(id => STORIES[id]!()));
const AGAIN = 'Measure it again: start the dev server (pnpm dev) and run `node scripts/tune-levels.mjs`.';

describe('every story', () => {
    it('is fetched on its own, from a beats file of its own, named in the list through import() only', () => {
        const files = readdirSync(DIR).filter(f => /^beats-.*\.ts$/.test(f) && !f.endsWith('.test.ts'));
        expect(files.sort()).toEqual(IDS.map(id => `beats-${id}.ts`).sort());
        const src = readFileSync(join(DIR, 'index.ts'), 'utf8');
        for (const id of IDS) expect(src, id).toContain(`import('./beats-${id}')`);
        expect(src).not.toMatch(/^import\s+(?!type\b)/m);
    });

    it('a beats file imports nothing of the page but the tune helper, and types', () => {
        for (const id of IDS) {
            const src = readFileSync(join(DIR, `beats-${id}.ts`), 'utf8');
            for (const m of src.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'([^']+)';/gm)) {
                if (m[1]) continue;
                expect(m[2], `beats-${id}.ts imports ${m[2]}`).toBe('../wrappers/tune');
            }
        }
    });

    it("in the source: among the page's modules, only the story's entry imports the list of stories or a beats file", () => {
        const src = join(process.cwd(), 'src');
        const walk = (d: string): string[] =>
            readdirSync(join(src, d)).flatMap(n => {
                const p = join(d, n);
                return statSync(join(src, p)).isDirectory() ? walk(p) : n.endsWith('.ts') && !n.endsWith('.test.ts') ? [p] : [];
            });
        const users = walk('').filter(f => f !== 'stories/index.ts' && /from '[./]*(?:stories)(?:\/index)?'|import\('[./]*(?:stories)(?:\/index)?'\)|beats-[a-z0-9-]+'/.test(readFileSync(join(src, f), 'utf8')));
        for (const f of users) expect(f).toBe('ui/storyEntry.ts');
    });

    it('passes every rule of a story, under its own name', async () => {
        const defs = await all();
        defs.forEach((def, i) => {
            expect(def.id).toBe(IDS[i]);
            expect(storyProblems(def), def.id).toEqual([]);
        });
    });

    it('each beat, wrapped as the player wraps it, is a wrapper with no problem', async () => {
        for (const def of await all())
            def.beats.forEach((b, i) => {
                const wrapped = { id: def.id, name: { vi: BEAT_NAME, en: BEAT_NAME }, size: def.size, backdrop: b.backdrop, layers: b.layers, open: b.open, ...(b.afterglow ? { afterglow: b.afterglow } : {}), revealAt: motionEnd(b.open) };
                expect(wrapperProblems(wrapped), `${def.id} beat ${i + 1}`).toEqual([]);
            });
    });

    it('has words in all thirteen languages that pass with its real beats, and lasts at most 90 s in each', async () => {
        for (const def of await all()) {
            expect(Object.keys(WORDS[def.id] ?? {}).sort(), def.id).toEqual([...ALL_LANGS].sort());
            for (const lang of ALL_LANGS) {
                const words = await WORDS[def.id]![lang]();
                expect(wordsProblems(words, lang, def), `${def.id} ${lang}`).toEqual([]);
                expect(storyMs(def.beats, words), `${def.id} ${lang}`).toBeLessThanOrEqual(STORY_LIMITS.storyMs);
            }
        }
    });
});

describe("a story's pictures", () => {
    it('every picture a beat names is in its folder, and every file in the folder is named by a beat', async () => {
        for (const def of await all()) {
            const named = new Set(def.beats.flatMap(b => b.layers.flatMap(l => [l.art, ...(l.picks ?? [])])).filter((a): a is string => typeof a === 'string'));
            const dir = join(ART, def.id);
            for (const a of named) expect(existsSync(join(dir, a)), `${def.id}/${a}`).toBe(true);
            expect(readdirSync(dir).sort(), def.id).toEqual([...named].sort());
        }
        expect(readdirSync(ART).sort()).toEqual([...IDS].sort());
    });

    it('every file is a plain picture with a plain name, under 60 kB', () => {
        const files = svgFiles(STORY_ROOT) as string[];
        expect(files.length).toBeGreaterThan(0);
        for (const f of files) {
            expect(f.slice(STORY_ROOT.length + 1), f).toMatch(/^[a-z0-9-]{1,24}\/[a-z0-9-]+\.svg$/);
            expect(statSync(f).size, f).toBeLessThan(STORY_FILE_MAX);
        }
        for (const id of readdirSync(ART)) for (const f of readdirSync(join(ART, id))) expect(f, `${id}/${f}`).toMatch(/\.svg$/);
    });

    it('the written version is the one the pictures on disk give (run: node scripts/art-version.mjs)', () => {
        expect(readFileSync('src/stories/artVersion.gen.ts', 'utf8')).toBe(storySource());
        expect(STORY_ART_VERSION).toEqual(storyVersions());
        for (const id of IDS) expect(STORY_ART_VERSION[id], id).toMatch(/^[a-f0-9]{8}$/);
    });
});

describe("a story's figures are brought to one loudness", () => {
    it('each story with sound has a trim, measured on its figures as they are written now, within the limit', async () => {
        for (const def of await all()) {
            const s = storyTune(def);
            if (!s) continue;
            const e = STORY_TUNE_LEVEL[def.id];
            expect(e, `${def.id} has no measured trim. ${AGAIN}`).toBeDefined();
            expect(e!.sig, `${def.id}'s figures changed since they were measured. ${AGAIN}`).toBe(tuneSig(s));
            expect(Math.abs(e!.trim), def.id).toBeLessThanOrEqual(TUNE_TRIM_MAX_DB);
        }
        for (const id of Object.keys(STORY_TUNE_LEVEL)) expect(IDS, `${id} is not a story any more. ${AGAIN}`).toContain(id);
    });

    it('the figures are laid out as densely as any language may play them, each after the one before', async () => {
        const [def] = await all();
        const score = storyTune(def!)!.score ?? [];
        const figures = def!.beats.flatMap(b => b.figures ?? []);
        expect(score.length).toBe(figures.reduce((n, f) => n + f.length, 0));
        expect(score[figures[0]!.length]!.at).toBe(figures[1]![0]!.at + STORY_LIMITS.captionMs[0]);
        expect(storyTune({ beats: def!.beats })).toBeNull();
    });

    it('a story plays under the standard: further under when it opened by itself', () => {
        expect(STORY_LEVEL_DB.pressed).toBe(-6);
        expect(STORY_LEVEL_DB.auto).toBe(-10);
        const trim = STORY_TUNE_LEVEL.ecash?.trim ?? 0;
        expect(storyGain('ecash', false)).toBeCloseTo(10 ** ((trim - 6) / 20), 6);
        expect(storyGain('ecash', true)).toBeCloseTo(10 ** ((trim - 10) / 20), 6);
        expect(storyGain('no-such-story', false)).toBeCloseTo(10 ** (-6 / 20), 6);
        expect(storyGain('constructor', true)).toBeCloseTo(10 ** (-10 / 20), 6);
    });
});
