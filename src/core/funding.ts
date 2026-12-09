import { timedGifts } from './gate';
import { deriveKey, getEcc } from './keys';
import { decodeFragment, giftsOf } from './link';
import { isSoundPlace, placeOf, samePlace } from './lock';
import { BATCH_MAX } from './stamp';
import type { PackageKey, Place } from './types';

/*
 * The one rule of the funding side: money is only ever asked to go where the LINK says the gift is.
 *
 * A sweep that is wrong is refused, by its own checks or by the network. A funding request that names a wrong
 * address is simply paid. And a gift's address has two sources that could drift apart: the values the create step
 * held when it made the key, and the link the giver saves and sends. The receiver's page will only ever have the
 * link. So before anything is funded, the link is read back from its written form, exactly as a receiver's page
 * will read it, and the places it gives are held against the places the screen is about to fund. If they differ in
 * any part, no funding control is offered.
 */

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

/** A key as this page makes them, whose public half really is the secret half's. */
function soundKey(k: PackageKey): boolean {
    return k !== null && typeof k === 'object' && k.sk instanceof Uint8Array && k.pk instanceof Uint8Array && sameBytes(getEcc().derivePubkey(k.sk), k.pk);
}

/**
 * Where the gifts of a written link are: the link string decoded again, and each gift's place made from what the
 * decoded link says (its lock time above all) and that gift's key.
 *
 * `keys`: the keys of the gifts behind the link, in their order (one, or two to nine for a link shared by several; a
 * shared link without a riddle that says its count, exactly that many: never more keys than the receiver will look at).
 * - A link with no riddle gives its keys itself. They are derived again from the decoded secret, and `keys` must be
 *   those very keys.
 * - A riddle link's keys come from the answer, which is nowhere, so the given keys are used; where the link names
 *   its gifts (`spot`, `spots`) each key's place must be the one named, in order.
 *
 * Null when the string is not a link this page reads, when it is a timed link while timed gifts are switched off,
 * or when anything does not agree. Null means: fund nothing. Never throws.
 */
export function fundingPlaces(link: string, keys: readonly PackageKey[], secret?: Uint8Array): readonly Place[] | null {
    try {
        if (typeof link !== 'string' || !Array.isArray(keys) || keys.length === 0 || !keys.every(soundKey)) return null;
        const at = link.indexOf('#');
        const decoded = at < 0 ? null : decodeFragment(link.slice(at));
        if (decoded === null) return null;
        // A posted link names no place: its secret is not the root of the gifts' keys. Gifts are funded where the
        // root link says, and the posted link is checked by opening every sealed key (`guard/seal.ts`).
        if (decoded.guarded !== undefined) return null;
        // The root of a big link is funded by its own request (`bigFundLinks`), never checked here as a link of nine.
        if (decoded.rootCount !== undefined) return null;
        // The secret the keys were made from, when the caller still holds it: the link must carry that very one, or
        // (for a riddle link, whose keys cannot be derived again here) the receiver would look somewhere else.
        if (secret !== undefined && !sameBytes(secret, decoded.secret)) return null;
        if (decoded.opensAt !== undefined && !timedGifts()) return null;
        // A link with a count holds exactly that many gifts; one without holds two to nine, and its readers look at nine.
        if (decoded.many === true ? keys.length < 2 || (decoded.count !== undefined ? keys.length !== giftsOf(decoded) : keys.length > BATCH_MAX) : keys.length !== 1) return null;
        let places: Place[];
        if (decoded.riddle === undefined) {
            const own = keys.map((_, i) => deriveKey(decoded.secret, i));
            if (!own.every((k, i) => sameBytes(k.sk, keys[i]!.sk) && sameBytes(k.pk, keys[i]!.pk))) return null;
            places = own.map(k => placeOf(decoded, k));
        } else {
            places = keys.map(k => placeOf(decoded, k));
            const named = decoded.many === true ? decoded.spots : decoded.spot === undefined ? undefined : [decoded.spot];
            if (named !== undefined && (named.length !== places.length || !named.every((h, i) => sameBytes(h, places[i]!.hash)))) return null;
        }
        if (!places.every(isSoundPlace) || new Set(places.map(p => p.address)).size !== places.length) return null;
        return places;
    } catch {
        return null;
    }
}

/**
 * Are the places about to be funded (`meant`) exactly the ones the written link gives (`named`, from
 * `fundingPlaces`), one for one and in every part? False for a missing answer or a different count.
 */
export function sameFunding(named: readonly Place[] | null, meant: readonly Place[]): boolean {
    return named !== null && named.length > 0 && named.length === meant.length && named.every((p, i) => samePlace(p, meant[i]!));
}
