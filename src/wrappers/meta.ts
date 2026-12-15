import type { WrapperDef } from '../stage/format';
import type { Key } from '../i18n';
import { DEFAULT_WRAPPER } from '../core/limits';
import { isValidOffer } from '../core/offer';
import type { WrapperOffer } from '../core';
import { PROJECT_ADDRESS } from '../core/project';
import { EARLIER, PRICES } from './prices';

/** The price table and the earlier prices live in `prices.ts`, which the guard reads too. Every price is paid to the project's address. */
const OFFERS = new Map<string, WrapperOffer>(
    Object.entries(PRICES).map(([id, sats]) => {
        const earlier = EARLIER[id];
        return [id, { sats, payTo: PROJECT_ADDRESS, ...(earlier !== undefined && earlier.length > 0 ? { earlier } : {}) }];
    }),
);

export type Offer = { readonly kind: 'free' } | ({ readonly kind: 'paid' } & WrapperOffer);

/**
 * The wrappers made for a holiday (new year and Tet, mid-autumn, Eid, Diwali, Halloween, Christmas). The shelf can
 * be narrowed to them; nothing else reads this.
 */
const HOLIDAY: ReadonlySet<string> = new Set([
    'lixi', 'dopaper', 'fireworks', 'lantern', 'archmoon', 'rangoli', 'pumpkin', 'snowbox',
    'hanukkiah', 'harvest', 'bauble', 'shutters', 'fir',
    'midnight', 'balldrop', 'confetti',
    'candybox', 'papercut', 'firecrackers',
    'fanous', 'diya',
]);
export function isHoliday(def: Pick<WrapperDef, 'id'>): boolean {
    return HOLIDAY.has(def.id);
}

/** The default wrapper is always free: it is what a gift falls back to when a paid wrapper was not paid for. */
export function offerOf(def: Pick<WrapperDef, 'id'>): Offer {
    const o = OFFERS.get(def.id);
    return o !== undefined && def.id !== DEFAULT_WRAPPER && isValidOffer(o) ? { kind: 'paid', ...o } : { kind: 'free' };
}

/** For tests and the dev demo only: put a price on a wrapper, or take it off (`null`). Nothing in the app calls this. */
export function setOfferForDev(id: string, offer: WrapperOffer | null): void {
    if (offer === null) OFFERS.delete(id);
    else OFFERS.set(id, offer);
}

/**
 * A wrapper's own words (its name, its blurb) exist in Vietnamese and in
 * English. The page speaks more languages than that: every other one reads
 * the English.
 */
export function inLang(text: Readonly<Record<'vi' | 'en', string>>, lang: string): string {
    return lang === 'vi' ? text.vi : text.en;
}


/**
 * The wrappers that carry a story, by wrapper id. `story`: the story's id. `auto`: it plays by itself once a gift whose
 * link names this wrapper is home. `early`: it may be watched before the gift is home. `tokens`: it fits a gift that
 * holds a token.
 */
const STORY: Readonly<Record<string, { readonly story: string; readonly auto: boolean; readonly early: boolean; readonly tokens: boolean }>> = {
    ecash: { story: 'ecash', auto: true, early: true, tokens: false },
};

/** The story a wrapper carries, read by its own id only (never a name inherited from the object's prototype). */
export function storyOf(def: Pick<WrapperDef, 'id'>): (typeof STORY)[string] | undefined {
    return Object.prototype.hasOwnProperty.call(STORY, def.id) ? STORY[def.id] : undefined;
}

/** The story the page's own "What is eCash?" opens. */
export const OPEN_STORY = 'ecash';

/** The words of the control that opens each story, by story id. */
export const STORY_CTA: Readonly<Record<string, Key>> = { ecash: 'story.cta.ecash' };

/** After a gift is home: the story of the wrapper it is drawn in, if it has one, else the page's own. */
export function storyAfter(drawn: string | undefined): string {
    return (drawn !== undefined ? storyOf({ id: drawn })?.story : undefined) ?? OPEN_STORY;
}
