import { LOCK_SHELF, SHELF, type ShelfDef } from './shelf.gen';
import type { WrapperDef } from '../stage/format';

export { LOCK_SHELF, SHELF, type ShelfDef };

/** A wrapper on the shelf by its id: what the shop shows before the wrapper's scene is fetched. */
export function shelfById(id: string): ShelfDef | undefined {
    return SHELF.find(w => w.id === id);
}

const bare = new Map<string, WrapperDef>();
function bareOf(s: ShelfDef): WrapperDef {
    let out = bare.get(s.id);
    if (!out) {
        const { tune: _tune, picks: _picks, ...light } = s;
        out = { ...light, layers: [], open: [], revealAt: 0 };
        bare.set(s.id, out);
    }
    return out;
}
/**
 * A wrapper on the shelf as the shelf knows it, without its scene: its words, colours, focus and picture size, and
 * nothing to draw (no layers, no opening, no tune). Dressed (`looks.ts`) like the full wrapper, a stage draws it as the
 * bare ribbon in the frame of the wrapper's own colours. The same object each time for an id; undefined for an id the
 * shelf does not have (the lock included: a link cannot name it).
 */
export function shelfLook(id: string): WrapperDef | undefined {
    const s = shelfById(id);
    return s && bareOf(s);
}
/** The same of the lock a riddle gift wears before it is answered. */
export function lockLook(): WrapperDef {
    return bareOf(LOCK_SHELF);
}

/** Whether a wrapper has nothing to draw: the shelf's look of it (`shelfLook`), however dressed. */
export function isBare(def: WrapperDef | undefined): boolean {
    return def !== undefined && def.layers.length === 0;
}
