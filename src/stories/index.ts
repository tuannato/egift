/**
 * Every story, fetched when it is first needed: a visitor carries only the story they watch. Written out by hand, so
 * that the bundler sees every file by name (a source test holds this list to the files that exist).
 *
 * The page reaches this list from one place only: the story's entry, which fetches the player, the story and its
 * words side by side. The player is handed the story it plays and never reads this list.
 */
import type { StoryDef } from './format';

export const STORIES: Readonly<Record<string, () => Promise<StoryDef>>> = {
    ecash: () => import('./beats-ecash').then(m => m.story),
};
