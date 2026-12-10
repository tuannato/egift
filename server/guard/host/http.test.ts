// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSend, guardCall } from '../../../src/ui/guardClient';
import type { Answer, Guard } from '../guard';
import { BODY_MAX, BODY_NEW_MAX } from '../wire';
import { handle, type HostDeps } from './http';

const HOST = 'gift.example';
const ORIGIN = `https://${HOST}`;
const OPS = ['new', 'look', 'ask', 'funded', 'drop'] as const;

/** What every answer must carry, whatever its status. */
const ALWAYS: Readonly<Record<string, string>> = {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'",
    'cross-origin-resource-policy': 'same-origin',
    'referrer-policy': 'no-referrer',
};

interface Call {
    readonly op: string;
    readonly body: unknown;
    readonly net: string;
}

/** A guard that only writes down what it was asked, and a count of how often one was made. */
function fake(says: Answer | ((call: Call) => Answer | Promise<Answer>) = { ok: true }): { deps: HostDeps; calls: Call[]; made: () => number } {
    const calls: Call[] = [];
    let made = 0;
    const guard: Guard = {
        async handle(op, body, net) {
            const call = { op, body, net };
            calls.push(call);
            return typeof says === 'function' ? says(call) : says;
        },
        async handleText() {
            throw new Error('the door parses the body itself');
        },
        async tidy() {
            throw new Error('the door never tidies');
        },
    };
    const deps: HostDeps = {
        guard: () => {
            made++;
            return guard;
        },
        hosts: [HOST],
        mode: 'on',
        addressOf: request => request.headers.get('x-test-address'),
    };
    return { deps, calls, made: () => made };
}

interface Ask {
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    /** Headers to leave out of the usual ones. */
    without?: readonly string[];
    body?: BodyInit | null;
}

function ask(op: string, a: Ask = {}): Request {
    const method = a.method ?? 'POST';
    const headers: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json', 'x-test-address': '203.0.113.7', ...a.headers };
    for (const name of a.without ?? []) delete headers[name];
    const bodied = method !== 'GET' && method !== 'HEAD';
    const body = a.body === undefined ? '{"lid":"x"}' : a.body;
    const init = { method, headers, ...(bodied && body !== null ? { body, duplex: 'half' } : {}) };
    return new Request(a.url ?? `${ORIGIN}/api/guard/${op}`, init as RequestInit);
}

async function read(response: Response): Promise<{ status: number; json: unknown }> {
    for (const [name, value] of Object.entries(ALWAYS)) expect(response.headers.get(name), name).toBe(value);
    for (const [name] of response.headers) expect(name.startsWith('access-control-'), name).toBe(false);
    const text = await response.text();
    return { status: response.status, json: text === '' ? NOTHING : (JSON.parse(text) as unknown) };
}

/** A body with nothing in it, as `read` gives it. */
const NOTHING = undefined;
const BAD: Answer = { refused: 'bad' };
const BUSY: Answer = { refused: 'busy' };

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('the door: what reaches the guard', () => {
    it.each(OPS)('%s reaches the guard with its body and the network', async op => {
        const { deps, calls, made } = fake({ ok: true });
        const got = await read(await handle(ask(op, { body: '{"lid":"abc","n":[1,2]}' }), deps));
        expect(got).toEqual({ status: 200, json: { ok: true } });
        expect(calls).toEqual([{ op, body: { lid: 'abc', n: [1, 2] }, net: '203.0.113.7' }]);
        expect(made()).toBe(1);
    });

    it('gives the guard an IPv6 address as its first 64 bits, and a mapped one as IPv4', async () => {
        const { deps, calls } = fake();
        await handle(ask('ask', { headers: { 'x-test-address': '2001:DB8:0:1:2:3:4:5' } }), deps);
        await handle(ask('ask', { headers: { 'x-test-address': '::ffff:1.2.3.4' } }), deps);
        expect(calls.map(c => c.net)).toEqual(['2001:db8:0:1::/64', '1.2.3.4']);
    });

    it.each<[string, Answer]>([
        ['a refusal', { refused: 'network' }],
        ['a refusal with its time', { refused: 'password', until: 1_800_000_000 }],
        ['a wait', { wait: 1_800_000_000, draw: true }],
        ['none', { none: true }],
        ['a gift', { gift: { i: 3, sealed: 'c2VhbGVk', pkh: 'cGto' }, places: ['cGto', 'cGti'], held: 1_800_000_000 }],
        ['a loss', { lost: 'taken' }],
        ['busy', { refused: 'busy' }],
    ])('answers 200 with the guard\'s own words: %s', async (_name, says) => {
        const { deps } = fake(says);
        expect(await read(await handle(ask('ask'), deps))).toEqual({ status: 200, json: says });
    });

    it('ignores a query after the path', async () => {
        const { deps, calls } = fake();
        const got = await read(await handle(ask('look', { url: `${ORIGIN}/api/guard/look?x=1` }), deps));
        expect(got.status).toBe(200);
        expect(calls.length).toBe(1);
    });
});

describe('the door: the status of everything else', () => {
    /** Each row: a request that never reaches the guard, and what it is answered. */
    const ROWS: readonly (readonly [name: string, request: () => Request, mode: HostDeps['mode'], status: number, json: unknown])[] = [
        ['another host', () => ask('ask', { url: 'https://other.example/api/guard/ask', headers: { origin: 'https://other.example' } }), 'on', 404, NOTHING],
        ['the host with a port', () => ask('ask', { url: `https://${HOST}:8443/api/guard/ask`, headers: { origin: `https://${HOST}:8443` } }), 'on', 404, NOTHING],
        ['a host that only ends like it', () => ask('ask', { url: `https://x${HOST}/api/guard/ask` }), 'on', 404, NOTHING],
        ['the switch off', () => ask('ask'), 'off', 404, NOTHING],
        ['the switch off, a new link', () => ask('new'), 'off', 404, NOTHING],
        ['the switch off, another method', () => ask('ask', { method: 'GET' }), 'off', 404, NOTHING],
        ['a switch in no known word', () => ask('ask'), 'ON' as HostDeps['mode'], 404, NOTHING],
        ['no switch at all', () => ask('ask'), undefined as unknown as HostDeps['mode'], 404, NOTHING],
        ['an operation there is not', () => ask('lost'), 'on', 404, BAD],
        ['no operation', () => ask(''), 'on', 404, BAD],
        ['the path without its last part', () => ask('', { url: `${ORIGIN}/api/guard` }), 'on', 404, BAD],
        ['a longer path', () => ask('ask/more'), 'on', 404, BAD],
        ['a slash after the operation', () => ask('ask/'), 'on', 404, BAD],
        ['an operation in capitals', () => ask('ASK'), 'on', 404, BAD],
        ['another path', () => ask('', { url: `${ORIGIN}/api/other/ask` }), 'on', 404, BAD],
        ['the root', () => ask('', { url: `${ORIGIN}/` }), 'on', 404, BAD],
        ['GET', () => ask('ask', { method: 'GET' }), 'on', 405, BAD],
        ['HEAD', () => ask('ask', { method: 'HEAD' }), 'on', 405, BAD],
        ['PUT', () => ask('ask', { method: 'PUT' }), 'on', 405, BAD],
        ['DELETE', () => ask('ask', { method: 'DELETE' }), 'on', 405, BAD],
        ['OPTIONS', () => ask('ask', { method: 'OPTIONS', headers: { 'access-control-request-method': 'POST' } }), 'on', 405, BAD],
        ['no Origin', () => ask('ask', { without: ['origin'] }), 'on', 403, BAD],
        ['a foreign Origin', () => ask('ask', { headers: { origin: 'https://elsewhere.example' } }), 'on', 403, BAD],
        ['the Origin null', () => ask('ask', { headers: { origin: 'null' } }), 'on', 403, BAD],
        ['the Origin without https', () => ask('ask', { headers: { origin: `http://${HOST}` } }), 'on', 403, BAD],
        ['the Origin with a port', () => ask('ask', { headers: { origin: `${ORIGIN}:8443` } }), 'on', 403, BAD],
        ['the Origin with a path', () => ask('ask', { headers: { origin: `${ORIGIN}/` } }), 'on', 403, BAD],
        ['an Origin that only begins like it', () => ask('ask', { headers: { origin: `${ORIGIN}.elsewhere.example` } }), 'on', 403, BAD],
        ['Sec-Fetch-Site cross-site', () => ask('ask', { headers: { 'sec-fetch-site': 'cross-site' } }), 'on', 403, BAD],
        ['Sec-Fetch-Site same-site', () => ask('ask', { headers: { 'sec-fetch-site': 'same-site' } }), 'on', 403, BAD],
        ['Sec-Fetch-Site none', () => ask('ask', { headers: { 'sec-fetch-site': 'none' } }), 'on', 403, BAD],
        ['no content type', () => ask('ask', { without: ['content-type'], body: new TextEncoder().encode('{}') }), 'on', 415, BAD],
        ['text/plain', () => ask('ask', { headers: { 'content-type': 'text/plain' } }), 'on', 415, BAD],
        ['a form', () => ask('ask', { headers: { 'content-type': 'application/x-www-form-urlencoded' } }), 'on', 415, BAD],
        ['a longer media type', () => ask('ask', { headers: { 'content-type': 'application/json-seq' } }), 'on', 415, BAD],
        ['a suffix type', () => ask('ask', { headers: { 'content-type': 'application/ld+json' } }), 'on', 415, BAD],
        ['two types', () => ask('ask', { headers: { 'content-type': 'text/plain, application/json' } }), 'on', 415, BAD],
        ['no address', () => ask('ask', { without: ['x-test-address'] }), 'on', 503, BUSY],
        ['an address that is not one', () => ask('ask', { headers: { 'x-test-address': '1.2.3.4, 5.6.7.8' } }), 'on', 503, BUSY],
        ['the address of all zeros', () => ask('ask', { headers: { 'x-test-address': '0.0.0.0' } }), 'on', 503, BUSY],
        ['a new link while none is taken', () => ask('new'), 'no-new', 200, BUSY],
        ['a price while none is taken', () => ask('quote'), 'no-new', 200, BUSY],
        ['a price while no price is given', () => ask('quote'), 'no-quote', 200, BUSY],
        ['a body that is not JSON', () => ask('ask', { body: '{"lid":' }), 'on', 200, BAD],
        ['an empty body', () => ask('ask', { body: '' }), 'on', 200, BAD],
        ['no body', () => ask('ask', { body: null }), 'on', 200, BAD],
        ['a body that begins with a byte-order mark', () => ask('ask', { body: '﻿{}' }), 'on', 200, BAD],
    ];

    it.each(ROWS)('%s', async (_name, request, mode, status, json) => {
        const { deps, calls, made } = fake();
        expect(await read(await handle(request(), { ...deps, mode }))).toEqual({ status, json });
        expect(calls).toEqual([]);
        expect(made()).toBe(0);
    });

    it('names the method it takes when it refuses another', async () => {
        const { deps } = fake();
        expect((await handle(ask('ask', { method: 'GET' }), deps)).headers.get('allow')).toBe('POST');
    });

    it('checks in the order of the table', async () => {
        const { deps } = fake();
        const status = async (request: Request, more: Partial<HostDeps> = {}): Promise<number> => (await handle(request, { ...deps, ...more })).status;
        // Host and switch before the path; the path before the method; the method before the origin; the origin
        // before the content type; the content type before the address; the address before the pause on new links.
        expect(await status(ask('nothing', { url: 'https://other.example/api/guard/nothing', method: 'GET' }))).toBe(404);
        expect(await status(ask('nothing', { method: 'GET', without: ['origin'] }))).toBe(404);
        expect(await status(ask('ask', { method: 'GET', without: ['origin', 'content-type', 'x-test-address'] }))).toBe(405);
        expect(await status(ask('ask', { without: ['origin', 'content-type', 'x-test-address'], body: new TextEncoder().encode('{}') }))).toBe(403);
        expect(await status(ask('ask', { without: ['content-type', 'x-test-address'], body: new TextEncoder().encode('{}') }))).toBe(415);
        expect(await status(ask('new', { without: ['x-test-address'] }), { mode: 'no-new' })).toBe(503);
        expect(await status(ask('new', { headers: { origin: 'https://elsewhere.example' } }), { mode: 'no-new' })).toBe(403);
    });
});

describe('the door: the host and the switch', () => {
    it('answers on every host of its list and on no other', async () => {
        const { deps, calls } = fake();
        const hosts = ['gift.example', 'preview.gift.example'];
        for (const host of hosts) {
            const got = await handle(ask('look', { url: `https://${host}/api/guard/look`, headers: { origin: `https://${host}` } }), { ...deps, hosts });
            expect(got.status).toBe(200);
        }
        expect(calls.length).toBe(2);
        expect((await handle(ask('look'), { ...deps, hosts: [] })).status).toBe(404);
        expect((await handle(ask('look'), { ...deps, hosts: ['preview.gift.example'] })).status).toBe(404);
    });

    it('says nothing a page could read as a word about a link where the guard is not: the page then keeps the link and offers to try again', async () => {
        const { deps, calls } = fake();
        const cases: readonly (readonly [string, Partial<HostDeps>])[] = [
            ['the switch off', { mode: 'off' }],
            ['a host that is not listed', { hosts: ['other.example'] }],
        ];
        for (const [name, more] of cases) {
            for (const op of OPS) {
                const res = await handle(ask(op), { ...deps, ...more });
                expect(await read(res), name).toEqual({ status: 404, json: NOTHING });
                // The page's own way of asking, with this door behind it.
                vi.stubGlobal('fetch', async () => handle(ask(op), { ...deps, ...more }));
                const told = await guardCall(fetchSend, op, '{"lid":"x"}', a => a);
                expect(told, `${name}: ${op}`).toEqual({ ok: false, why: 'unreachable' });
            }
        }
        expect(calls).toEqual([]);
        // Where the guard is, an operation it does not have is still answered in its own words.
        expect(await read(await handle(ask('lost'), deps))).toEqual({ status: 404, json: BAD });
    });

    it('reads the host as a URL spells it', async () => {
        const { deps, calls } = fake();
        const got = await handle(ask('look', { url: `https://GIFT.Example:443/api/guard/look` }), deps);
        expect(got.status).toBe(200);
        expect(calls.length).toBe(1);
    });

    it('takes no new link but serves the others while new links are paused', async () => {
        const { deps, calls } = fake();
        const paused: HostDeps = { ...deps, mode: 'no-new' };
        expect(await read(await handle(ask('new'), paused))).toEqual({ status: 200, json: BUSY });
        for (const op of ['look', 'ask', 'funded', 'drop']) expect(await read(await handle(ask(op), paused))).toEqual({ status: 200, json: { ok: true } });
        expect(calls.map(c => c.op)).toEqual(['look', 'ask', 'funded', 'drop']);
    });

    it('gives no price but still takes a new link and serves the others while prices are paused', async () => {
        const { deps, calls } = fake();
        const paused: HostDeps = { ...deps, mode: 'no-quote' };
        expect(await read(await handle(ask('quote'), paused))).toEqual({ status: 200, json: BUSY });
        for (const op of ['new', 'look', 'ask', 'funded', 'drop']) expect(await read(await handle(ask(op), paused))).toEqual({ status: 200, json: { ok: true } });
        expect(calls.map(c => c.op)).toEqual(['new', 'look', 'ask', 'funded', 'drop']);
    });

    it('takes a new link when it is on', async () => {
        const { deps, calls } = fake();
        expect((await read(await handle(ask('new'), deps))).json).toEqual({ ok: true });
        expect(calls.map(c => c.op)).toEqual(['new']);
    });
});

describe('the door: the content type', () => {
    it.each(['application/json', 'application/json; charset=utf-8', 'application/json;charset=UTF-8', 'Application/JSON', 'APPLICATION/JSON ; charset=utf-8', ' application/json ', 'application/json;'])('takes %j', async type => {
        const { deps, calls } = fake();
        expect((await handle(ask('ask', { headers: { 'content-type': type } }), deps)).status).toBe(200);
        expect(calls.length).toBe(1);
    });

    it('takes Sec-Fetch-Site when it says the same origin', async () => {
        const { deps, calls } = fake();
        expect((await handle(ask('ask', { headers: { 'sec-fetch-site': 'same-origin' } }), deps)).status).toBe(200);
        expect(calls.length).toBe(1);
    });
});

describe('the door: the body', () => {
    /** JSON of exactly `bytes` bytes. */
    const jsonOf = (bytes: number): string => `{"p":"${'a'.repeat(bytes - 8)}"}`;

    it.each<[string, number]>([
        ['ask', BODY_MAX],
        ['look', BODY_MAX],
        ['funded', BODY_MAX],
        ['drop', BODY_MAX],
        ['new', BODY_NEW_MAX],
    ])('reads a body of %s of exactly its most and none of one byte more', async (op, max) => {
        const { deps, calls } = fake();
        const most = jsonOf(max);
        expect(new TextEncoder().encode(most).length).toBe(max);
        expect(await read(await handle(ask(op, { body: most }), deps))).toEqual({ status: 200, json: { ok: true } });
        expect(calls.length).toBe(1);
        expect(await read(await handle(ask(op, { body: jsonOf(max + 1) }), deps))).toEqual({ status: 200, json: BAD });
        expect(calls.length).toBe(1);
    });

    it('the most of `new` holds a thousand gifts, and every other operation reads no more than before', () => {
        expect(BODY_MAX).toBe(24_000);
        expect(BODY_NEW_MAX).toBe(160_000);
    });

    it.each<[string, number]>([
        ['ask', BODY_MAX],
        ['new', BODY_NEW_MAX],
    ])('counts bytes, not characters, for %s', async (op, max) => {
        const { deps, calls } = fake();
        // Each of these characters is three bytes.
        const text = `{"p":"${'€'.repeat(Math.floor((max - 8) / 3) + 1)}"}`;
        expect(text.length).toBeLessThan(max);
        expect(new TextEncoder().encode(text).length).toBeGreaterThan(max);
        expect(await read(await handle(ask(op, { body: text }), deps))).toEqual({ status: 200, json: BAD });
        expect(calls).toEqual([]);
    });

    it('takes a body that comes in pieces', async () => {
        const { deps, calls } = fake();
        const bytes = new TextEncoder().encode('{"word":"€€"}');
        let at = 0;
        // One byte at a time, so that a character is split between pieces.
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (at < bytes.length) controller.enqueue(bytes.slice(at, ++at));
                else controller.close();
            },
        });
        expect((await handle(ask('ask', { body }), deps)).status).toBe(200);
        expect(calls[0]?.body).toEqual({ word: '€€' });
    });

    it.each<[string, number]>([
        ['ask', BODY_MAX],
        ['new', BODY_NEW_MAX],
    ])('stops reading a body of %s that does not end', async (op, max) => {
        const { deps, calls } = fake();
        let pieces = 0;
        let stopped = false;
        const body = new ReadableStream<Uint8Array>(
            {
                pull(controller) {
                    pieces++;
                    controller.enqueue(new Uint8Array(1000).fill(0x20));
                },
                cancel() {
                    stopped = true;
                },
            },
            { highWaterMark: 0 },
        );
        expect(await read(await handle(ask(op, { body }), deps))).toEqual({ status: 200, json: BAD });
        expect(calls).toEqual([]);
        // The piece that passes the most is the last one asked for (a platform may have one more ready).
        expect(pieces).toBeGreaterThanOrEqual(max / 1000 + 1);
        expect(pieces).toBeLessThanOrEqual(max / 1000 + 3);
        await new Promise(done => setTimeout(done, 0));
        expect(stopped).toBe(true);
    });

    it.each<[string, number[]]>([
        ['a byte that begins nothing', [0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]],
        ['a character cut short', [0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xe2, 0x82, 0x22, 0x7d]],
        ['a character written too long', [0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xc0, 0xaf, 0x22, 0x7d]],
        ['half of a pair', [0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xed, 0xa0, 0x80, 0x22, 0x7d]],
        ['sixteen-bit text', [0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00]],
    ])('refuses a body that is not UTF-8: %s', async (_name, bytes) => {
        const { deps, calls } = fake();
        expect(await read(await handle(ask('ask', { body: new Uint8Array(bytes) }), deps))).toEqual({ status: 200, json: BAD });
        expect(calls).toEqual([]);
    });

    it('refuses a body whose reading fails', async () => {
        const { deps, calls } = fake();
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                controller.error(new Error('private words'));
            },
        });
        const response = await handle(ask('ask', { body }), deps);
        const text = await response.clone().text();
        expect(await read(response)).toEqual({ status: 200, json: BAD });
        expect(text).not.toContain('private');
        expect(calls).toEqual([]);
    });

    it.each(['null', '7', '"text"', '[1,2]', 'true'])('hands the guard JSON that is no object as it is: %s', async text => {
        const { deps, calls } = fake(BAD);
        expect(await read(await handle(ask('ask', { body: text }), deps))).toEqual({ status: 200, json: BAD });
        expect(calls[0]?.body).toEqual(JSON.parse(text));
    });
});

describe('the door: when something fails', () => {
    const SECRET = 'private words of an error';

    async function busy(response: Response, status: number): Promise<void> {
        const text = await response.clone().text();
        expect(text).not.toContain('private');
        expect(await read(response)).toEqual({ status, json: BUSY });
    }

    it('answers busy when the guard throws', async () => {
        const { deps } = fake(() => {
            throw new Error(SECRET);
        });
        await busy(await handle(ask('ask'), deps), 200);
    });

    it('answers busy when the guard cannot be made', async () => {
        const { deps } = fake();
        await busy(
            await handle(ask('ask'), {
                ...deps,
                guard: () => {
                    throw new Error(SECRET);
                },
            }),
            200,
        );
    });

    it('answers busy when the guard throws something that is no error', async () => {
        const { deps } = fake(() => {
            throw SECRET;
        });
        await busy(await handle(ask('ask'), deps), 200);
    });

    it.each([undefined, null, 'text', 7, [1]])('answers busy when the guard says something that is no answer: %j', async said => {
        const { deps } = fake(() => said as unknown as Answer);
        await busy(await handle(ask('ask'), deps), 200);
    });

    it('answers busy when the answer cannot be written as JSON', async () => {
        const round: Record<string, unknown> = {};
        round.self = round;
        const { deps } = fake(round as unknown as Answer);
        await busy(await handle(ask('ask'), deps), 200);
    });

    it('answers busy, and 503, when the address cannot be read', async () => {
        const { deps, calls } = fake();
        await busy(
            await handle(ask('ask'), {
                ...deps,
                addressOf: () => {
                    throw new Error(SECRET);
                },
            }),
            503,
        );
        expect(calls).toEqual([]);
    });

    it('answers busy when the list of hosts cannot be read', async () => {
        const { deps } = fake();
        await busy(await handle(ask('ask'), { ...deps, hosts: undefined as unknown as string[] }), 200);
    });

    it('writes nothing to the console, whatever happens', async () => {
        const names = ['log', 'info', 'warn', 'error', 'debug'] as const;
        const kept = names.map(name => console[name]);
        let written = 0;
        for (const name of names) console[name] = () => void written++;
        try {
            const { deps } = fake(() => {
                throw new Error(SECRET);
            });
            await handle(ask('ask'), deps);
            await handle(ask('ask', { body: '{' }), deps);
            await handle(ask('ask', { without: ['x-test-address'] }), deps);
            await handle(ask('ask', { method: 'GET' }), deps);
            await handle(ask('ask', { headers: { origin: 'null' } }), deps);
        } finally {
            names.forEach((name, i) => (console[name] = kept[i]!));
        }
        expect(written).toBe(0);
    });
});
