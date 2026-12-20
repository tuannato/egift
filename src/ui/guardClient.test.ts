/**
 * The page's road to the guard (`guardClient.ts`): where it goes, set by the build alone, and how it goes, whatever
 * the setting says.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSend, guardBaseOf, guardCall } from './guardClient';

/** Every request the page sent, as `fetch` was given it; each is answered `{ ok: true }`. */
function sent(): { url: string; init: RequestInit }[] {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    return calls;
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('the guard\'s base', () => {
    it('is the origin of a host of its own when the build names one', () => {
        expect(guardBaseOf('https://api.gift.example')).toBe('https://api.gift.example');
        expect(guardBaseOf('https://api.gift.example/')).toBe('https://api.gift.example');
        expect(guardBaseOf(' https://API.Gift.Example ')).toBe('https://api.gift.example');
        expect(guardBaseOf('https://api.gift.example:8443')).toBe('https://api.gift.example:8443');
    });

    it.each([undefined, null, 7, '', ' ', 'api.gift.example', 'http://api.gift.example', 'https://api.gift.example/api', 'https://api.gift.example/api/guard/', 'https://api.gift.example?x=1', 'https://api.gift.example#x', 'https://user@api.gift.example', 'https://user:pw@api.gift.example', '//api.gift.example', 'javascript:alert(1)', 'data:,x', 'https://'])(
        'is this same origin for %j',
        text => {
            expect(guardBaseOf(text)).toBe('');
        },
    );
});

describe('the page\'s road', () => {
    const SAME = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"lid":"x"}',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        redirect: 'error',
    };

    it('asks this same origin, as it always has, when the build names no host', async () => {
        vi.stubEnv('VITE_GUARD_BASE', '');
        const calls = sent();
        expect(await fetchSend('look', '{"lid":"x"}')).toEqual({ ok: true });
        await fetchSend('quote?own=1', '{"count":2}');
        expect(calls.map(c => c.url)).toEqual(['/api/guard/look', '/api/guard/quote?own=1']);
        const { signal, ...init } = calls[0]!.init;
        expect(signal).toBeInstanceOf(AbortSignal);
        expect(init).toEqual(SAME);
    });

    it('asks the guard\'s own host, across the site, when the build names one, and sends no more than before', async () => {
        vi.stubEnv('VITE_GUARD_BASE', 'https://api.gift.example');
        const calls = sent();
        await fetchSend('look', '{"lid":"x"}');
        await fetchSend('quote?own=1', '{"count":2}');
        expect(calls.map(c => c.url)).toEqual(['https://api.gift.example/api/guard/look', 'https://api.gift.example/api/guard/quote?own=1']);
        const { signal, ...init } = calls[0]!.init;
        expect(signal).toBeInstanceOf(AbortSignal);
        expect(init).toEqual({ ...SAME, mode: 'cors' });
    });

    it.each(['http://api.gift.example', 'https://api.gift.example/elsewhere', 'api.gift.example', 'https://user:pw@api.gift.example'])('asks this same origin when the setting is not a bare https origin: %s', async base => {
        vi.stubEnv('VITE_GUARD_BASE', base);
        const calls = sent();
        await fetchSend('ask', '{}');
        expect(calls[0]!.url).toBe('/api/guard/ask');
        expect(calls[0]!.init.mode).toBeUndefined();
    });

    it('reads a crowd turned away in front of the guard as busy, on this same origin', async () => {
        vi.stubEnv('VITE_GUARD_BASE', '');
        for (const status of [429, 503]) {
            vi.stubGlobal('fetch', async () => new Response('Too many', { status }));
            expect(await fetchSend('ask', '{}')).toEqual({ refused: 'busy' });
        }
    });

    it('tells an answer from the guard\'s own host that the page may not read as unreachable', async () => {
        // A browser hands the page no answer across the site that does not say the page may read it: fetch rejects.
        vi.stubEnv('VITE_GUARD_BASE', 'https://api.gift.example');
        vi.stubGlobal('fetch', async () => {
            throw new TypeError('Failed to fetch');
        });
        await expect(fetchSend('ask', '{}')).rejects.toBeInstanceOf(TypeError);
        expect(await guardCall(fetchSend, 'ask', '{}', () => true)).toEqual({ ok: false, why: 'unreachable' });
    });
});
