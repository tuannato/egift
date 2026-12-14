/**
 * A wrapper that gives each gift a picture of its own (a claw machine, and the toy it lifts): some of its layers name
 * several pictures (`LayerDef.picks`), and a gift wears one of them. Which one goes by the gift's address, so it is
 * the same each time the gift is opened, and by its place among the gifts of its link, so the first ones of a link
 * are all different. Never by a key, a secret or the link.
 *
 * No DOM, no storage.
 */
import type { WrapperDef } from '../stage/format';

const made = new WeakMap<WrapperDef, Map<number, WrapperDef>>();

/** How many pictures a wrapper has to give from; 0 for the many that have none. */
export function picksOf(def: WrapperDef): number {
    return def.layers.find(l => l.picks !== undefined)?.picks?.length ?? 0;
}

/**
 * The wrapper wearing picture `n` (counted round). Everything but those layers is the wrapper's own objects, and the
 * same wrapper and number always give the same one: the page tells "the sound changed" by identity.
 */
export function picked(def: WrapperDef, n: number): WrapperDef {
    const len = picksOf(def);
    if (len === 0 || !Number.isSafeInteger(n) || n < 0) return def;
    const at = n % len;
    if (pickOf(def) === at) return def;
    let all = made.get(def);
    if (!all) made.set(def, (all = new Map()));
    let out = all.get(at);
    if (!out) all.set(at, (out = { ...def, layers: def.layers.map(l => (l.picks ? { ...l, art: l.picks[at]! } : l)) }));
    return out;
}

/** Which of `count` pictures gift number `n` wears (`picked`), worked out without the wrapper's scene. */
export function pickAt(count: number, n: number): number | undefined {
    if (!Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(n) || n < 0) return undefined;
    return n % count;
}

/** Which picture a wrapper wears; undefined for one that has none to choose from. */
export function pickOf(def: WrapperDef | undefined): number | undefined {
    const ls = def?.layers.filter(x => x.picks !== undefined) ?? [];
    // Two places in a layer's list may hold the same picture: the layers together say which place it is.
    return ls.length === 0 ? undefined : ls[0]!.picks!.findIndex((_, i) => ls.every(l => l.picks![i] === l.art));
}

/** A gift's number: gift `i` of the link whose first address this is (a gift on its own: its address, and 0). */
export function giftNumber(address: string, i = 0): number {
    let h = 2166136261;
    for (let k = 0; k < address.length; k++) h = Math.imul(h ^ address.charCodeAt(k), 16777619);
    // The low bits of this hash follow the last letters too closely: they are mixed with the high ones.
    h ^= h >>> 15;
    return (h >>> 0) + i;
}

let shown = 0;
/** The wrapper for a look at it in the shop, wearing the next picture each time: that they differ is what it is about. */
export function nextPick(def: WrapperDef): WrapperDef {
    return picksOf(def) === 0 ? def : picked(def, shown++);
}
