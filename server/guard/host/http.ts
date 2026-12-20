/*
 * The hosted guard's door: one request of the web to one answer, on the Web-standard `Request` and `Response`
 * alone, so that it runs on any platform that speaks them and is tested here as it is. It keeps points 8 to 12 of
 * the list at the head of `../ports.ts`; the platform's own glue gives it the guard, the names of the hosts it
 * serves, its switch, and the address the platform says a request came from.
 *
 * The guard is asked by its own page and by nothing else: a POST of JSON to `/api/guard/<operation>` from the
 * page's own origin, or from the origin of a page the operator named (`HostDeps.pages`) on another host of the same
 * site. Everything else is answered with a status and never reaches the guard. Whatever the guard says is answered
 * with 200, in the guard's words, as `src/ui/guardClient.ts` reads them. Nothing is logged, and no answer carries
 * the text of an error.
 */
import type { Answer, Guard } from '../guard';
import { bodyMaxOf } from '../wire';
import { netOf } from './net';

/** What the platform's glue gives the door. */
export interface HostDeps {
    /** The guard for this request. Asked for once, and only by a request that passed every check. */
    readonly guard: () => Guard;
    /** The hosts the guard answers on, as a URL spells a host (lower case, with a port only if it is not the usual one). */
    readonly hosts: readonly string[];
    /**
     * The switch: `off` answers with nothing to read; `no-new` takes no new link and serves the links there are;
     * `no-quote` gives no price for a new link but still takes a new link already paid for, and serves the links
     * there are; `on`.
     */
    readonly mode: 'off' | 'no-new' | 'no-quote' | 'on';
    /** The address the platform itself says the request came from, or null when it says none. */
    readonly addressOf: (request: Request) => string | null;
    /**
     * The origins of the pages that may ask the guard from another host of the same site, as a URL spells an origin
     * (`https://gift.example`). Left out, or empty: the page's own origin only, and no answer carries a CORS header.
     */
    readonly pages?: readonly string[];
    /** What the guard is, read without asking the guard (`version`). Left out: that operation is answered "busy". */
    readonly version?: () => Promise<Version>;
}

/**
 * What `version` tells: the number of the database's schema, and the commit the guard was built from; null where either
 * is not known.
 */
export interface Version {
    readonly schema: number | null;
    readonly commit: string | null;
}

const PREFIX = '/api/guard/';
/**
 * The guard's operations, as the page names them, and `version`, which the door answers itself: it tells what the
 * guard is and never reaches the guard.
 */
const OPS: readonly string[] = ['new', 'quote', 'look', 'ask', 'funded', 'drop', 'version'];

const BAD: Answer = { refused: 'bad' };
const BUSY: Answer = { refused: 'busy' };

/**
 * What every answer carries, whatever its status: it is never kept by a cache, it is read as JSON and as nothing
 * else, it loads nothing, and no other site may read it. No CORS header is among them: those are added only for a
 * page the operator named (`pagedOf`).
 */
const HEADERS: Readonly<Record<string, string>> = {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'",
    'cross-origin-resource-policy': 'same-origin',
    'referrer-policy': 'no-referrer',
};

/**
 * The headers every answer to one request carries: those of every answer, and for a request from a page the operator
 * named, what lets that one page read the answer, whatever its status. That page's origin is named, never "any"; no
 * cookie or other credential is ever allowed; and a cache is told the answer depends on the origin.
 */
function headersOf(page: string | null): Readonly<Record<string, string>> {
    if (page === null) return HEADERS;
    return { ...HEADERS, 'cross-origin-resource-policy': 'same-site', 'access-control-allow-origin': page, vary: 'Origin' };
}

/** The request's `Origin` when it is one of the pages the operator named, else null. */
function pagedOf(request: Request, deps: HostDeps): string | null {
    try {
        const origin = request.headers.get('origin');
        if (origin === null || !Array.isArray(deps.pages)) return null;
        return deps.pages.includes(origin) ? origin : null;
    } catch {
        return null;
    }
}

function answer(page: string | null, status: number, body: Answer | { readonly version: Version }, more?: Readonly<Record<string, string>>): Response {
    return new Response(JSON.stringify(body), { status, headers: { ...headersOf(page), ...more } });
}

/**
 * The answer where the guard is not: switched off, or asked on a host it was not set up for. It says nothing
 * about any link, in no words of the guard's: the page reads that as a server it could not ask, keeps the link
 * as it is and offers to try again, and never as a link that is wrong. The headers are those of every answer.
 */
function nothing(page: string | null): Response {
    return new Response('', { status: 404, headers: headersOf(page) });
}

/** How long a browser may keep the answer to a page's preflight, in seconds. */
const PREFLIGHT_SEC = 7200;

/**
 * The answer to a page's preflight, before its POST from another host of the site: the method and the one header the
 * page sends, and nothing else. It is answered here, with no body, and reaches neither the guard nor its database.
 */
function preflight(page: string): Response {
    return new Response(null, {
        status: 204,
        headers: {
            ...headersOf(page),
            'access-control-allow-methods': 'POST',
            'access-control-allow-headers': 'content-type',
            'access-control-max-age': String(PREFLIGHT_SEC),
        },
    });
}

/** What `version` tells, as numbers and text and nothing else. */
function versionOf(said: Version): Version {
    const schema = typeof said.schema === 'number' && Number.isSafeInteger(said.schema) ? said.schema : null;
    const commit = typeof said.commit === 'string' ? said.commit : null;
    return { schema, commit };
}

/**
 * The body as text, or null when it is longer than the guard reads for its operation (`most`, `bodyMaxOf`), is not
 * UTF-8, or could not be read. It is read piece by piece and given up at the piece that passes `most`: a long body is
 * never held whole.
 */
async function textOf(request: Request, most: number): Promise<string | null> {
    const stream = request.body;
    if (stream === null) return '';
    const reader = stream.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > most) {
                void reader.cancel().catch(() => undefined);
                return null;
            }
            parts.push(value);
        }
        const all = new Uint8Array(size);
        let at = 0;
        for (const part of parts) {
            all.set(part, at);
            at += part.byteLength;
        }
        // The bytes as they came: a body that is not UTF-8 is not read as something near it.
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(all);
    } catch {
        return null;
    }
}

/** The address the platform names, as a network; null when there is none or it cannot be read. */
function networkOf(request: Request, deps: HostDeps): string | null {
    try {
        return netOf(deps.addressOf(request));
    } catch {
        return null;
    }
}

/** One request to the guard. Never throws. */
export async function handle(request: Request, deps: HostDeps): Promise<Response> {
    // A page the operator named reads every answer to it, whatever its status: one it could not read would be, to
    // it, a server it could not reach.
    const page = pagedOf(request, deps);
    try {
        const url = new URL(request.url);
        // The guard is there only on the hosts it was set up for, and only while it is switched on.
        if (deps.mode !== 'on' && deps.mode !== 'no-new' && deps.mode !== 'no-quote') return nothing(page);
        if (!deps.hosts.includes(url.host)) return nothing(page);
        if (!url.pathname.startsWith(PREFIX)) return answer(page, 404, BAD);
        const op = url.pathname.slice(PREFIX.length);
        if (!OPS.includes(op)) return answer(page, 404, BAD);

        // A page on another host of the site asks before its POST. From anyone else, OPTIONS is a method the door
        // does not take, as it takes none but POST.
        if (request.method === 'OPTIONS' && page !== null) return preflight(page);
        if (request.method !== 'POST') return answer(page, 405, BAD, { allow: 'POST' });

        // The page's own origin, said by the browser to be the same origin; or a page the operator named, said by the
        // browser to be on the same site.
        const site = request.headers.get('sec-fetch-site');
        const own = request.headers.get('origin') === `https://${url.host}` && (site === null || site === 'same-origin');
        const named = page !== null && (site === null || site === 'same-site');
        if (!own && !named) return answer(page, 403, BAD);

        // The media type alone is compared; a parameter after it (`; charset=utf-8`) is allowed.
        const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
        if (type !== 'application/json') return answer(page, 415, BAD);

        // Without a network nothing can be counted, so the guard is not asked.
        const net = networkOf(request, deps);
        if (net === null) return answer(page, 503, BUSY);

        // No word of what a new link would cost: a page then says "busy" before anything is paid. In `no-quote` a
        // link already paid for is still taken, so that a giver who paid before the switch is not left without it;
        // `no-new` takes none at all.
        if (op === 'quote' && (deps.mode === 'no-new' || deps.mode === 'no-quote')) return answer(page, 200, BUSY);
        if (op === 'new' && deps.mode === 'no-new') return answer(page, 200, BUSY);

        // The operation is known from the path before a byte of the body is read, and sets how much of it is read.
        const text = await textOf(request, bodyMaxOf(op));
        if (text === null) return answer(page, 200, BAD);
        // `version` is read as every body is, and what it says is not looked at: the guard is not asked, and nothing
        // is counted or written.
        if (op === 'version') return deps.version === undefined ? answer(page, 200, BUSY) : answer(page, 200, { version: versionOf(await deps.version()) });
        let body: unknown;
        try {
            body = JSON.parse(text);
        } catch {
            return answer(page, 200, BAD);
        }
        // A page that can have a new link's first gift sign for it says so in the address of its quote (`?own=1`), so
        // that its body stays what an older guard reads; the guard alone decides what that changes.
        const said: unknown = await deps.guard().handle(op, body, net, op === 'quote' && url.searchParams.get('own') === '1' ? { own: true } : undefined);
        // Only an answer goes out: anything else is told as "try again".
        if (said === null || typeof said !== 'object' || Array.isArray(said)) return answer(page, 200, BUSY);
        return answer(page, 200, said as Answer);
    } catch {
        // Whatever went wrong stays here, the platform's own failures too: the page is told to try again, in the
        // guard's words, and nothing else.
        return answer(page, 200, BUSY);
    }
}
