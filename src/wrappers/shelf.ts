import { SHELF, type ShelfDef } from './shelf.gen';
import type { WrapperDef } from '../stage/format';

export { SHELF, type ShelfDef };

/** A wrapper on the shelf by its id: what the shop shows before the wrapper's scene is fetched. */
export function shelfById(id: string): ShelfDef | undefined {
    return SHELF.find(w => w.id === id);
}

/**
 * Every wrapper's full definition (layers, opening, tune), fetched once, when a scene is first needed. A fetch
 * that failed is forgotten, so the next ask tries again.
 */
let full: Promise<typeof import('./index')> | undefined;
/** The definitions, once they are here. */
let here: typeof import('./index') | undefined;
export function loadWrappers(): Promise<typeof import('./index')> {
    if (full === undefined) {
        full = import('./index');
        full.then(
            m => {
                here = m;
            },
            () => {
                full = undefined;
            },
        );
    }
    return full;
}

/** One wrapper's full definition, at once: only when the definitions have already arrived. Nothing is fetched for it. */
export function wrapperIfHere(id: string): WrapperDef | undefined {
    return here?.wrapperById(id);
}

/** One wrapper's full definition, for a look at it (`nextPick`), or undefined when there is no such wrapper or it could not be fetched. */
export function fullWrapper(id: string): Promise<WrapperDef | undefined> {
    return loadWrappers().then(
        m => {
            const def = m.wrapperById(id);
            return def && m.nextPick(def);
        },
        () => undefined,
    );
}
