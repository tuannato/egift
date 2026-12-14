/**
 * The page's two lazy pieces and who is given which: the heavy piece (`src/heavy.ts`: a gift's own screen, the
 * signing library, the chain client) and the giver's screens, fetched through it. No side effects: `src/main.ts`
 * builds the page's loaders with it (the import of the heavy piece stays written there, where the bundler sees it),
 * and the tests build theirs with it too.
 */
import { fetchOnce } from './fetchOnce';
import type { PackageLink } from './core/types';
import { readFragment } from './core/link';
import { fromRescue } from './core/rescue';
import { chosenWrapper } from './ui/draft';
import type { GiverScreens, ReceiverScreens, ScreenLoader } from './ui/app';
import { need, scenesFor } from './wrappers/scenes';

/** A screen of the page, as far as which wrappers' scenes it draws. */
export type SceneRoute = { readonly kind: 'home' } | { readonly kind: 'create'; readonly wrapper: string } | { readonly kind: 'created' } | { readonly kind: 'package'; readonly link: PackageLink | null | 'newer' };

/**
 * The scenes a screen draws, fetched beside its piece: a gift link's (`scenesFor`: its wrapper, the default one when
 * that is paid for or unknown, the lock of a riddle); the create step's chosen wrapper. The screen after Create none: it
 * never waits for one (the gift it holds is only in this page). The shop none: each door fetches its own.
 */
export function scenesOf(route: SceneRoute): readonly string[] {
    if (route.kind === 'package') return scenesFor(route.link);
    if (route.kind === 'create') return [route.wrapper];
    return [];
}

/** What the heavy piece offers here: a gift's own screen, and a way to fetch the giver's screens. */
export interface HeavyPiece extends ReceiverScreens {
    giver(): Promise<GiverScreens>;
}

export interface Pieces<H extends HeavyPiece> {
    /** The heavy piece, fetched once. A fetch that failed is forgotten, so the next ask tries again. */
    readonly loadHeavy: () => Promise<H>;
    /**
     * The giver's screens (the create step and the screen after it), fetched through the heavy piece. A fetch that
     * failed is forgotten; one that arrived is kept for the life of the page, so a gift that was made (only these
     * screens make one) never waits for them again. Never wait for it at the top level of the page's entry: the
     * giver's file imports the entry, which would then wait for itself.
     */
    readonly loadGiver: () => Promise<GiverScreens>;
    /** The screens a route asks for: a gift's recipient is given the heavy piece alone, never the giver's screens. */
    readonly loadScreens: ScreenLoader;
    /**
     * What the page starts fetching as it opens, before its language is waited for, so that the two travel together: a
     * gift link the heavy piece alone; a visit that was on the create step the giver's screens (the heavy piece
     * through them); anything else nothing. Says whether something was started. The scenes the first screen draws
     * (`scenesOf`) are started with them.
     */
    readonly start: (hash: string, state: unknown) => boolean;
}

/** The link in a gift's address, as far as which scenes it draws: read plainly, nothing done about what follows it. */
function sceneLinkOf(hash: string): PackageLink | null {
    try {
        const r = readFragment(fromRescue(hash));
        return r.kind === 'link' ? r.link : null;
    } catch {
        return null;
    }
}

/** `needScenes`: where scenes are fetched (`wrappers/scenes.ts`); the tests give their own. */
export function pieces<H extends HeavyPiece>(fetchHeavy: () => Promise<H>, needScenes: (ids: readonly string[]) => Promise<void> = need): Pieces<H> {
    const loadHeavy = fetchOnce(fetchHeavy);
    const loadGiver = fetchOnce((): Promise<GiverScreens> => loadHeavy().then(m => m.giver()));
    function loadScreens(role: 'giver'): Promise<GiverScreens>;
    function loadScreens(role: 'receiver'): Promise<ReceiverScreens>;
    function loadScreens(role: 'giver' | 'receiver'): Promise<GiverScreens | ReceiverScreens> {
        return role === 'giver' ? loadGiver() : loadHeavy();
    }
    const start = (hash: string, state: unknown): boolean => {
        if (hash.length > 1) {
            void loadHeavy().catch(() => {});
            void needScenes(scenesOf({ kind: 'package', link: sceneLinkOf(hash) }));
            return true;
        }
        if ((state as { gift?: string } | null)?.gift === 'create') {
            void loadGiver().catch(() => {});
            void needScenes(scenesOf({ kind: 'create', wrapper: chosenWrapper() }));
            return true;
        }
        return false;
    };
    return { loadHeavy, loadGiver, loadScreens, start };
}
