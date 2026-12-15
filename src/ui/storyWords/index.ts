/**
 * Each story's words, one file per story and language, fetched when they are first needed: a visitor carries only
 * the words of the story and the language they watch. Written out by hand, so that the bundler sees every file by name
 * (a source test holds this list to the files that exist).
 *
 * The page reaches this list from one place only: the story's entry, which fetches the player, the story and its
 * words side by side. The player is handed the words it needs and never reads this list.
 */
import type { Lang } from '../../i18n';
import type { StoryWords } from '../../stories/format';

export const WORDS: Readonly<Record<string, Readonly<Record<Lang, () => Promise<StoryWords>>>>> = {
    ecash: {
        en: () => import('./storyWords-ecash-en').then(m => m.words),
        de: () => import('./storyWords-ecash-de').then(m => m.words),
        es: () => import('./storyWords-ecash-es').then(m => m.words),
        fr: () => import('./storyWords-ecash-fr').then(m => m.words),
        id: () => import('./storyWords-ecash-id').then(m => m.words),
        ja: () => import('./storyWords-ecash-ja').then(m => m.words),
        ko: () => import('./storyWords-ecash-ko').then(m => m.words),
        pt: () => import('./storyWords-ecash-pt').then(m => m.words),
        ru: () => import('./storyWords-ecash-ru').then(m => m.words),
        th: () => import('./storyWords-ecash-th').then(m => m.words),
        vi: () => import('./storyWords-ecash-vi').then(m => m.words),
        'zh-Hans': () => import('./storyWords-ecash-zhHans').then(m => m.words),
        'zh-Hant': () => import('./storyWords-ecash-zhHant').then(m => m.words),
    },
};
