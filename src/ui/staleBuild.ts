/**
 * A page left open across a new version of the site asks for a piece of itself (a hashed file under `/assets/`) that
 * the new version no longer has. The failed fetch alone cannot tell that from a lost connection, so the page asks the
 * site twice more, and offers a reload only when the site itself answers that a newer page is out. When nothing
 * answers, or the answer is unclear, the place keeps its "Retry": a person offline is never sent to a reload.
 *
 * How it is found out:
 * - Chromium and Firefox name the file in the error of a failed `import()`. That file is asked for again, its headers
 *   only (`HEAD`): if it is there (or nothing answers, or the answer is anything else) the page keeps "Retry". If it
 *   is gone (404 or 410, or an HTML page where a script was expected, as a host that answers every address with its
 *   main page would send), the step below decides.
 * - Safari's error names no file. There, and as the confirmation above, a fresh copy of the site's main page is read
 *   and the name of its entry script compared with this page's own: a newer page is out only when the two differ.
 *   The site's document is never cached (`public/_headers`) and every hashed file's name changes with what it
 *   reaches, so the entry's name changes with any piece the page can ask for. A wrong guess lands on "Retry".
 *
 * The reload keeps the address as it is (path, query and the gift link in the fragment) and marks its history entry
 * with one key of its own. A page opened by that reload never offers it again, so a reload that still finds a file
 * missing falls back to "Retry". The mark may carry the wrapper and look chosen in the shop for the create step.
 */
import { t } from '../i18n';
import { isBusy } from './busy';
import { h } from './dom';
import { ribbon } from './ribbon';
import { hasMade } from './session';

/** The reload's own key on the history entry's state, beside whatever else the state holds. */
export const RELOAD_KEY = 'reloadOffer';

/** What the create step had chosen before the reload: the wrapper and how it was dressed (`draft.recipe`). */
export interface Carry {
    readonly wrapper: string;
    readonly recipe: string;
}

/** A way to ask the site for an address: the browser's `fetch`, or a stand-in in the tests. */
export type Ask = (url: string, init: RequestInit) => Promise<Response>;

/** How long the two questions may take together before the page gives up on them and keeps "Retry". */
const PATIENCE_MS = 4000;
/** The longest look a reload carries (`draft.recipe`); anything longer is not the page's own. */
const RECIPE_MOST = 600;

/** This page was opened by the reload offered here. */
let reloaded = false;
let reloadNow = (): void => location.reload();

/**
 * At the start of the page: the reload's key is taken off the entry in front (every other key kept, the address
 * untouched), and what it carried is handed back. Remembers for the life of the page that it was opened by that reload.
 */
export function takeReloadMark(): Carry | null {
    const st = history.state as Record<string, unknown> | null;
    const mark = st !== null && typeof st === 'object' ? st[RELOAD_KEY] : undefined;
    reloaded = mark !== undefined;
    if (mark === undefined) return null;
    const rest: Record<string, unknown> = { ...st };
    delete rest[RELOAD_KEY];
    try {
        history.replaceState(Object.keys(rest).length > 0 ? rest : null, '');
    } catch {
        /* no history to write to: the mark stays, and only says the page was reloaded */
    }
    const c = mark as Partial<Record<keyof Carry, unknown>> | null;
    if (c === null || typeof c !== 'object' || typeof c.wrapper !== 'string' || c.wrapper === '') return null;
    return { wrapper: c.wrapper, recipe: typeof c.recipe === 'string' && c.recipe.length <= RECIPE_MOST ? c.recipe : '' };
}

/** Reload the page as it is addressed, with the reload's key (and what it carries) on the entry in front. */
export function reloadPage(carry?: Carry): void {
    const st = history.state as Record<string, unknown> | null;
    try {
        history.replaceState({ ...(st !== null && typeof st === 'object' ? st : {}), [RELOAD_KEY]: carry ?? true }, '');
    } catch {
        /* reloaded all the same, without the mark */
    }
    reloadNow();
}

/** Never twice for one page, never with a made gift in memory (its link and keys are only there), never mid-take. */
export function mayOfferReload(): boolean {
    return !reloaded && !hasMade() && !isBusy();
}

/** The page's own file named in the error of a failed fetch, or nothing. */
export function namedFile(err: unknown): URL | null {
    const said = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
    const m = /https?:\/\/[^\s"'<>()]+|\/assets\/[^\s"'<>()]+/.exec(said);
    if (m === null) return null;
    try {
        const u = new URL(m[0], location.href);
        return u.origin === location.origin && u.pathname.startsWith('/assets/') ? u : null;
    } catch {
        return null;
    }
}

const isHtml = (r: Response): boolean => /text\/html/i.test(r.headers.get('content-type') ?? '');
/** An answer from somewhere else than the address asked: a sign-in page of a network, a proxy. Says nothing of the site. */
const elsewhere = (r: Response): boolean => r.redirected || (r.url !== '' && new URL(r.url, location.href).origin !== location.origin);

/**
 * The named file asked for again, its headers only: gone, still there, or nothing that can be told. A lost connection
 * throws. Nothing of the file itself is fetched: on a weak connection it may be the largest piece of the page.
 */
async function fileIs(ask: Ask, file: URL, signal: AbortSignal): Promise<'gone' | 'here' | 'unclear'> {
    const r = await ask(file.href, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin', signal });
    if (elsewhere(r)) return 'unclear';
    if (r.status === 404 || r.status === 410) return 'gone';
    if (r.ok) return isHtml(r) ? 'gone' : 'here';
    return 'unclear';
}

/** The path of the first module script a page names. */
const SCRIPT = /<script\b[^>]*\btype=["']?module["']?[^>]*>/i;
const SRC = /\bsrc=["']?([^"'\s>]+)/i;
function entryOf(html: string): string | null {
    const tag = SCRIPT.exec(html)?.[0];
    const src = tag === undefined ? undefined : SRC.exec(tag)?.[1];
    if (src === undefined) return null;
    try {
        return new URL(src, location.href).pathname;
    } catch {
        return null;
    }
}
function ownEntry(): string | null {
    const el = document.querySelector('script[type="module"][src]');
    const src = el?.getAttribute('src');
    if (!src) return null;
    try {
        return new URL(src, location.href).pathname;
    } catch {
        return null;
    }
}

/** A fresh copy of the site's main page, its entry script's name against this page's own. A lost connection throws. */
async function entryIs(ask: Ask, signal: AbortSignal): Promise<'moved' | 'same' | 'unclear'> {
    const own = ownEntry();
    if (own === null || !own.startsWith('/assets/')) return 'unclear';
    const r = await ask('/', { cache: 'no-store', credentials: 'same-origin', signal });
    if (!r.ok || elsewhere(r) || !isHtml(r)) return 'unclear';
    const live = entryOf(await r.text());
    if (live === null || !live.startsWith('/assets/')) return 'unclear';
    return live === own ? 'same' : 'moved';
}

/**
 * Whether a failed fetch of a piece of the page failed because a newer page is out: only when the site's main page was
 * read and names another entry script than this page's. False whenever that cannot be told: no answer, an answer from
 * elsewhere, the file still there, a main page that cannot be read or names the same entry.
 */
export async function newerIsOut(err: unknown, ask: Ask = (u, i) => fetch(u, i)): Promise<boolean> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), PATIENCE_MS);
    try {
        const file = namedFile(err);
        const gone = file === null ? null : await fileIs(ask, file, stop.signal);
        if (gone === 'here' || gone === 'unclear') return false;
        return (await entryIs(ask, stop.signal)) === 'moved';
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

let askSite: Ask | undefined;
/**
 * For a fetch of a piece that failed: whether this place may offer the reload now. The questions are put only where
 * the offer is allowed (`mayOfferReload`), and that is checked again when they are answered.
 */
export function offerReload(err: unknown): Promise<boolean> {
    if (!mayOfferReload()) return Promise.resolve(false);
    return newerIsOut(err, askSite).then(out => out && mayOfferReload());
}

/**
 * What stands in place of "Retry" once a newer page is out: its title, why, and one button that reloads. `gift`: on a
 * gift's screens, where one more sentence says that the gift is untouched. `carry`: what the create step had chosen.
 */
export function newerParts(o: { readonly gift?: boolean; readonly carry?: Carry; readonly heading?: 'h1' | 'p' } = {}): HTMLElement[] {
    return [
        h(o.heading ?? 'p', { class: 'newer-title' }, t('reload.title')),
        h('p', { class: 'newer-body' }, o.gift ? `${t('reload.body')} ${t('reload.gift')}` : t('reload.body')),
        h('button', { type: 'button', class: 'btn btn-primary newer-go', onclick: () => reloadPage(o.carry) }, t('pkg.newer.cta')),
    ];
}

/** The same on a screen of its own, where the page waited for its screens: the bow above, in the middle of the screen. */
export function newerScreen(o: { readonly gift?: boolean; readonly carry?: Carry } = {}): HTMLElement {
    return h('section', { class: 'screen screen-wait screen-newer', role: 'alert' }, ribbon('bow'), ...newerParts({ ...o, heading: 'h1' }));
}

/** For the tests: what a reload does, how the site is asked, and a page that was not opened by the reload. */
export function setReloadForTests(reload: (() => void) | null, ask?: Ask): void {
    reloadNow = reload ?? ((): void => location.reload());
    askSite = ask;
    reloaded = false;
}
