import type { Lang } from '../i18n';
import type { NickWords } from './nick/words';

/*
 * The nickname of a wallet on the receivers' board: an adjective and an animal ("🦊 Lazy Fox"), never its address.
 *
 * Fixed for one wallet on one link: drawn from HMAC-SHA256, keyed by the link's secret, over the wallet's full output
 * script. The same wallet is another animal on another link (nobody follows a wallet from link to link by its name),
 * and nobody without the link can check a guess of which wallet a name is. The emoji is the same in every language,
 * so friends reading in different languages can point at the same row. Two wallets of one board that draw the same
 * name are told apart by a number ("Lazy Fox 2"), given in the order of their HMAC: a name never depends on the order
 * the rows were read in.
 *
 * Loaded with the board only. The words are fetched one language at a time (`nick/nick-<lang>.ts`).
 *
 * Without `crypto.subtle` (a page not served over https) there is no keyed hash to draw from: the board shows a short
 * neutral code instead ("C"), numbered in the order the wallets first took a gift. Nothing derived from the script
 * alone is ever shown: that would name the same wallet the same way on every link.
 */

/** The animals' emoji, in the order every language's list follows. */
export const ANIMALS = [
    '🦊', '🦉', '🐧', '🐼', '🐨', '🐢', '🦔', '🐳', '🐰', '🦦',
    '🐱', '🐉', '🐻', '🦁', '🐯', '🐘', '🦒', '🦓', '🐬', '🐛',
    '🐙', '🦀', '🐝', '🦋', '🦑', '🐌', '🦆', '🦢', '🦩', '🦜',
    '🐿️', '🦝', '🦙', '🐦', '🦄', '🦬', '🐹', '🐭', '🦥', '🦘',
    '🦌', '🐺', '🐠', '🐊', '🦚', '🦎', '🐆', '🦅', '🦡', '🦕',
] as const;
/** How many adjectives each language's list holds. */
export const ADJECTIVES = 40;

/** Put in front of the script, so this hash of the secret is used for nothing else. */
const TAG = 'eGift receivers board nickname\u0000';

const LOADERS: Record<Lang, () => Promise<{ words: NickWords }>> = {
    en: () => import('./nick/nick-en'),
    de: () => import('./nick/nick-de'),
    es: () => import('./nick/nick-es'),
    fr: () => import('./nick/nick-fr'),
    id: () => import('./nick/nick-id'),
    ja: () => import('./nick/nick-ja'),
    ko: () => import('./nick/nick-ko'),
    pt: () => import('./nick/nick-pt'),
    ru: () => import('./nick/nick-ru'),
    th: () => import('./nick/nick-th'),
    vi: () => import('./nick/nick-vi'),
    'zh-Hans': () => import('./nick/nick-zhHans'),
    'zh-Hant': () => import('./nick/nick-zhHant'),
};
const loaded = new Map<Lang, Promise<NickWords>>();

/** A language's words, fetched once. English stands in for a language that cannot be fetched. */
export function wordsFor(lang: Lang): Promise<NickWords> {
    let p = loaded.get(lang);
    if (p === undefined) {
        p = LOADERS[lang]().then(
            m => m.words,
            () => {
                loaded.delete(lang);
                return lang === 'en' ? Promise.reject(new Error('No nickname words')) : wordsFor('en');
            },
        );
        loaded.set(lang, p);
    }
    return p;
}

const bytesOf = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], b => parseInt(b, 16));
const hexOf = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

/** What a wallet draws: its animal and adjective, and the whole hash (the order of a repeat). Null: no keyed hash here. */
export interface Draw {
    readonly animal: number;
    readonly adjective: number;
    readonly hash: string;
}

/**
 * The draws of these scripts (lowercase hex) on the link of `secret`. Null when the browser has no `crypto.subtle`
 * (or it refuses): the board then shows neutral codes. Never throws.
 */
export async function drawsOf(secret: Uint8Array, scripts: readonly string[]): Promise<Map<string, Draw> | null> {
    try {
        const subtle = globalThis.crypto?.subtle;
        if (subtle === undefined) return null;
        const key = await subtle.importKey('raw', secret as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const tag = new TextEncoder().encode(TAG);
        const out = new Map<string, Draw>();
        await Promise.all(
            scripts.map(async s => {
                const body = bytesOf(s);
                const msg = new Uint8Array(tag.length + body.length);
                msg.set(tag);
                msg.set(body, tag.length);
                const mac = new Uint8Array(await subtle.sign('HMAC', key, msg));
                const view = new DataView(mac.buffer);
                out.set(s, { animal: view.getUint32(0) % ANIMALS.length, adjective: view.getUint32(4) % ADJECTIVES, hash: hexOf(mac) });
            }),
        );
        return out;
    } catch {
        return null;
    }
}

const GENDERS = { m: 0, f: 1, n: 2 } as const;

/** The words of one nickname in a language, without its number: the adjective agrees with the animal. */
export function nameIn(w: NickWords, animal: number, adjective: number): string {
    const [noun = '', g] = (w.animals[animal] ?? '').split(':');
    const forms = (w.adjectives[adjective] ?? '').split('/');
    const adj = forms[GENDERS[g as keyof typeof GENDERS] ?? 0] ?? forms[0] ?? '';
    return w.order === 'an' ? `${adj}${w.join}${noun}` : `${noun}${w.join}${adj}`;
}

/** 0 → "A", 25 → "Z", 26 → "AA": a neutral code that cannot be taken for a place on the board. */
function letters(i: number): string {
    let out = '';
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    return out;
}

/** A wallet's name on the board: the emoji (none for a neutral code), the words, and its number when it repeats. */
export interface Nick {
    readonly emoji: string;
    readonly name: string;
    /** 2, 3 …: the second, third wallet of the board to draw the same name. */
    readonly n?: number;
}

/**
 * The names of the scripts of one board. `draws` null: neutral codes, numbered in the order given (`scripts` in the
 * order the wallets first took a gift). Repeats are numbered by their hash, so a name is the same whichever order the
 * rows came in, for as long as the same wallets are on the board.
 */
export function namesOf(scripts: readonly string[], draws: ReadonlyMap<string, Draw> | null, w: NickWords): Map<string, Nick> {
    const out = new Map<string, Nick>();
    if (draws === null) {
        scripts.forEach((s, i) => out.set(s, { emoji: '', name: letters(i) }));
        return out;
    }
    const groups = new Map<string, { script: string; hash: string }[]>();
    for (const s of scripts) {
        const d = draws.get(s);
        if (d === undefined) continue;
        const k = `${d.animal}:${d.adjective}`;
        const g = groups.get(k) ?? [];
        g.push({ script: s, hash: d.hash });
        groups.set(k, g);
    }
    for (const g of groups.values()) {
        g.sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0));
        g.forEach(({ script }, i) => {
            const d = draws.get(script)!;
            out.set(script, { emoji: ANIMALS[d.animal]!, name: nameIn(w, d.animal, d.adjective), ...(i > 0 ? { n: i + 1 } : {}) });
        });
    }
    return out;
}
