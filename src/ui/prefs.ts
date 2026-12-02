/**
 * Three choices of the giver's, kept so the next gift starts the same way: whether the giver pays the recipient's
 * network fee, whether several gifts made together share one link or have a link each, and whether a gift's first
 * screen shows its amount before it is opened. Each is stored only when it differs from the default, as one word
 * ("off", "each", "on"), and nothing about any gift is ever stored.
 */

const COVER_KEY = 'gift.cover';

/** True unless the giver switched it off. A browser that refuses storage answers "on": that is the default. */
export function coversFee(): boolean {
    try {
        return localStorage.getItem(COVER_KEY) !== 'off';
    } catch {
        return true;
    }
}

export function setCoversFee(on: boolean): void {
    try {
        if (on) localStorage.removeItem(COVER_KEY);
        else localStorage.setItem(COVER_KEY, 'off');
    } catch {
        /* nothing to store it in: the choice lasts as long as the page */
    }
}

const LINKS_KEY = 'gift.links';

/** Several gifts made together: one link for all (the default), unless the giver last chose a link each. */
export function oneLinkPref(): boolean {
    try {
        return localStorage.getItem(LINKS_KEY) !== 'each';
    } catch {
        return true;
    }
}

export function setOneLinkPref(one: boolean): void {
    try {
        if (one) localStorage.removeItem(LINKS_KEY);
        else localStorage.setItem(LINKS_KEY, 'each');
    } catch {
        /* nothing to store it in: the choice lasts as long as the page */
    }
}

const SHOW_KEY = 'gift.show';

/** Show the amount before the gift is opened: off (the default), unless the giver last switched it on. */
export function showAmountPref(): boolean {
    try {
        return localStorage.getItem(SHOW_KEY) === 'on';
    } catch {
        return false;
    }
}

export function setShowAmountPref(on: boolean): void {
    try {
        if (on) localStorage.setItem(SHOW_KEY, 'on');
        else localStorage.removeItem(SHOW_KEY);
    } catch {
        /* nothing to store it in: the choice lasts as long as the page */
    }
}
