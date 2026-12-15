/**
 * Each wrapper's scene (its layers, its opening, its tune), fetched on its own when a screen is about to draw it.
 * The page knows every wrapper without them: its id, words, colours, price and licence are on the shelf
 * (`./shelf`, `./meta`). A scene is only ever drawn: nothing about a gift's money, its price or what was paid for it
 * waits on one or reads one.
 *
 * - `need(ids)` fetches the scenes a screen will draw, each once. It always resolves: a scene that could not be fetched
 *   is simply not here; it is asked for again once `RETRY_AFTER_MS` have passed, the network is back, or on a new page.
 * - `sceneIfHere(id)` is the scene now, or undefined while it is not here.
 * - `scene(id)` waits for it (undefined when it cannot be fetched).
 * - `scenesFor(link)` is what a gift link's screens may draw.
 *
 * An id comes from a link or from storage: it is only ever looked up as a key of the list, never made into a path.
 */
import { DEFAULT_WRAPPER } from '../core/limits';
import type { PackageLink } from '../core/types';
import type { WrapperDef } from '../stage/format';
import { offerOf } from './meta';
import { nextPick } from './picks';
import { SCENES } from './scenes.gen';
import { lockLook, shelfById, shelfLook } from './shelf';

/** The id of the lock a riddle gift wears before it is answered. */
export const LOCK_ID = 'lock';

/** Whether a scene of this id exists. Its own key only: `constructor`, `__proto__` and the like are not scenes. */
export function isScene(id: string): boolean {
    return typeof id === 'string' && Object.prototype.hasOwnProperty.call(SCENES, id);
}

/** Every scene the page can fetch, by id. */
export function sceneIds(): readonly string[] {
    return Object.keys(SCENES);
}

type Loader = (id: string) => Promise<WrapperDef> | WrapperDef | undefined;
const fromFiles: Loader = id => SCENES[id]!();
let loader: Loader = fromFiles;

/** How long a scene that could not be fetched is not asked for again, in ms: repeated presses do not re-ask a missing file. */
export const RETRY_AFTER_MS = 30_000;

const here = new Map<string, WrapperDef>();
const asked = new Map<string, Promise<void>>();
/** When each scene last could not be fetched. */
const failedAt = new Map<string, number>();
// The network is back: what failed may be asked for at once (the shop asks again for its worn door then).
if (typeof window !== 'undefined') window.addEventListener('online', () => failedAt.clear());

function fetchOne(id: string): Promise<void> {
    if (!isScene(id) || here.has(id)) return Promise.resolve();
    const was = asked.get(id);
    if (was) return was;
    const failed = failedAt.get(id);
    if (failed !== undefined && Date.now() - failed < RETRY_AFTER_MS) return Promise.resolve();
    failedAt.delete(id);
    let got: Promise<WrapperDef> | WrapperDef | undefined;
    try {
        got = loader(id);
    } catch {
        failedAt.set(id, Date.now());
        return Promise.resolve();
    }
    // A loader that has it at once (the tests' own) puts it here at once.
    if (got === undefined) return Promise.resolve();
    if (typeof (got as Promise<WrapperDef>).then !== 'function') {
        if ((got as WrapperDef).id === id) here.set(id, got as WrapperDef);
        return Promise.resolve();
    }
    const p = (got as Promise<WrapperDef>).then(
        def => {
            if (asked.get(id) === p) asked.delete(id);
            if (def && def.id === id) here.set(id, def);
        },
        () => {
            // Not asked for again until `RETRY_AFTER_MS` have passed.
            if (asked.get(id) === p) asked.delete(id);
            failedAt.set(id, Date.now());
        },
    );
    asked.set(id, p);
    return p;
}

/** Fetch the scenes of these ids, each once. Resolves when each has arrived or failed; never rejects. */
export function need(ids: readonly string[]): Promise<void> {
    return Promise.all([...new Set(ids)].map(fetchOne)).then(() => undefined);
}

/** Whether every one of these scenes is here now. */
export function allHere(ids: readonly string[]): boolean {
    return ids.every(id => !isScene(id) || here.has(id));
}

/** A wrapper's scene, if it is here now. Nothing is fetched for it. */
export function sceneIfHere(id: string): WrapperDef | undefined {
    return isScene(id) ? here.get(id) : undefined;
}

/** A wrapper's scene, fetched if need be: undefined when there is no such scene or it could not be fetched. */
export function scene(id: string): Promise<WrapperDef | undefined> {
    return need([id]).then(() => sceneIfHere(id));
}

/**
 * What to draw for a wrapper on the shelf: its scene when here, else the shelf's look of it (`shelfLook`: the bare
 * ribbon in the frame of the wrapper's own colours, with its name). Undefined for an id the shelf does not have.
 */
export function lookOf(id: string): WrapperDef | undefined {
    const light = shelfLook(id);
    return light && (sceneIfHere(id) ?? light);
}

/** The same for the lock a riddle gift wears before it is answered. */
export function lockOf(): WrapperDef {
    return sceneIfHere(LOCK_ID) ?? lockLook();
}

/** A wrapper's scene for a look at it in the shop (`nextPick`), or undefined when there is no such scene or it could not be fetched. */
export function fullWrapper(id: string): Promise<WrapperDef | undefined> {
    return scene(id).then(def => def && nextPick(def));
}

/** `p`, or nothing after `ms`: whichever comes first. Never rejects. */
export function capped(p: Promise<unknown>, ms: number): Promise<void> {
    return new Promise<void>(done => {
        const timer = setTimeout(done, ms);
        p.then(
            () => {
                clearTimeout(timer);
                done();
            },
            () => {
                clearTimeout(timer);
                done();
            },
        );
    });
}

/**
 * The scenes a gift link's screens may draw: the lock while a riddle is not answered; the link's wrapper when it is on
 * the shelf; the default wrapper when the link's is paid for (it is worn until the payment is seen) or is not one this
 * page knows. A link that cannot be read draws none.
 */
export function scenesFor(link: Pick<PackageLink, 'wrapper' | 'riddle'> | null | undefined | 'newer'): string[] {
    if (link === null || link === undefined || typeof link !== 'object') return [];
    const out: string[] = [];
    if (link.riddle !== undefined) out.push(LOCK_ID);
    const named = typeof link.wrapper === 'string' && shelfById(link.wrapper) !== undefined ? link.wrapper : undefined;
    if (named !== undefined) out.push(named);
    if (named === undefined || offerOf({ id: named }).kind === 'paid') out.push(DEFAULT_WRAPPER);
    return [...new Set(out)];
}

/**
 * For tests only: where scenes come from. A loader that answers at once (not with a promise) puts a scene here as it
 * is asked for, so a screen drawn after its ask finds it. `null` puts the files back.
 */
export function setSceneLoader(next: Loader | null): void {
    loader = next ?? fromFiles;
}

/** For tests only: forget every scene that arrived, every fetch under way and every failure. */
export function forgetScenes(): void {
    here.clear();
    asked.clear();
    failedAt.clear();
}
