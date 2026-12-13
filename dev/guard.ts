/*
 * The guard, for the dev server only: `vite` answers `/api/guard/*` with the guard's own logic (`server/guard`)
 * and stores in memory, so that a guarded link can be made and funded on a developer's machine. Everything is
 * forgotten when the server stops. It is a plugin that applies to `serve` alone and is imported by `vite.config.ts`
 * only: no file of the page imports it, and no build carries it (`src/ui/guardGiver.test.ts` holds that).
 *
 * Its chain is a pretend one that says every gift holds a plain 1000 sats, which is what the `?demo` page needs, and
 * it reaches no network. Only with `GUARD_DEV_CHRONIK=1` in the environment does it ask the real chain instead.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { Plugin } from 'vite';
import { makeGuard } from '../server/guard/guard';
import { failover } from '../server/guard/failover';
import { MemoryEntries, MemoryMarks, MemoryStore, type Chain, type Place, type TxOutput, type TxRead } from '../server/guard/ports';
import { BODY_MAX, BODY_NEW_MAX } from '../server/guard/wire';
import { FEE_BIG_SATS, PROJECT_PKH_HEX } from '../server/guard/fee';

/**
 * Every place holds a gift, and any transaction asked about is one that paid every place this guard was given and
 * was spent nowhere: what the `?demo` page, whose payments exist in no chain, needs for "funded" to be taken. No
 * request leaves the machine.
 */
const pretendPlaces = new Set<string>();
/**
 * With `GUARD_DEV_GONE_SEC=N` in the environment, a gift reads as taken home N seconds after the guard first handed
 * it out: so that the screens for a gift after another can be seen on `?demo`, whose takes happen in no chain.
 * Without it, every place holds its gift for ever.
 */
const goneSec = Number(process.env.GUARD_DEV_GONE_SEC ?? '');
/** When each gift was first handed out, by its place (base64url), as the guard's answers said. */
const handedAt = new Map<string, number>();
const pretendGone = (pkh: string): boolean => {
    const first = handedAt.get(pkh);
    return goneSec > 0 && first !== undefined && Date.now() - first >= goneSec * 1000;
};
function noteHanded(answer: unknown): void {
    if (!(goneSec > 0) || answer === null || typeof answer !== 'object' || !('gift' in answer)) return;
    const pkh = (answer as { gift?: { pkh?: unknown } }).gift?.pkh;
    if (typeof pkh === 'string' && !handedAt.has(pkh)) handedAt.set(pkh, Date.now());
}
const pretendChain: Chain = {
    at: async pkh => ({ sats: pretendGone(Buffer.from(pkh).toString('base64url')) ? 0 : 1000, token: false }),
    spentOf: async () => [...pretendPlaces].map(pkh => ({ pkh: new Uint8Array(Buffer.from(pkh, 'base64url')), spent: pretendGone(pkh) })),
    // Any transaction a page names is final and funds every place it has told of, and pays the project a whole fee,
    // unless `GUARD_DEV_FEE_UNPAID=1` leaves the fee out (to see the page ask for it).
    tx: async (): Promise<TxRead> => ({
        final: true,
        outputs: [
            ...[...pretendPlaces].map(pkh => ({ pkh: new Uint8Array(Buffer.from(pkh, 'base64url')), spent: false, sats: 1_000_000n, token: false })),
            ...(process.env.GUARD_DEV_FEE_UNPAID === '1' ? [] : [{ pkh: new Uint8Array(Buffer.from(PROJECT_PKH_HEX, 'hex')), spent: false, sats: BigInt(FEE_BIG_SATS), token: false }]),
        ],
    }),
};
/** The places of a new link, from its body, for the pretend chain to name. */
function notePlaces(text: string): void {
    try {
        const gifts = (JSON.parse(text) as { gifts?: unknown }).gifts;
        if (!Array.isArray(gifts)) return;
        for (const g of gifts as { pkh?: unknown }[]) if (typeof g?.pkh === 'string' && /^[A-Za-z0-9_-]{27}$/.test(g.pkh)) pretendPlaces.add(g.pkh);
    } catch {
        /* not a body: the guard says so */
    }
}

const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/**
 * The real chain, through the page's own list of hosts. Made only when asked for by the environment. One client per
 * host, joined by the guard's fail-over, and not one client over the whole list: the guard gives up on a call
 * before a client that waits on a silent host would move on, so it would stay on that host for good.
 */
async function chronikChain(): Promise<Chain> {
    const [{ ChronikClient }, { CHRONIK_HOSTS }] = await Promise.all([import('chronik-client'), import('../src/core/chain/chronik')]);
    return failover(CHRONIK_HOSTS.map(host => chronikNode(new ChronikClient([host]))));
}

/** One chronik host as the guard's chain. */
function chronikNode(client: InstanceType<typeof import('chronik-client').ChronikClient>): Chain {
    return {
        async at(pkh): Promise<Place | 'unknown'> {
            try {
                const { utxos } = await client.script('p2pkh', hexOf(pkh)).utxos();
                return { sats: utxos.reduce((sum, u) => sum + BigInt(u.sats), 0n), token: utxos.some(u => u.token !== undefined) };
            } catch {
                return 'unknown';
            }
        },
        async spentOf(txid): Promise<TxOutput[] | 'unknown'> {
            try {
                const tx = await client.tx(txid);
                return tx.outputs.map(o => {
                    const m = /^76a914([0-9a-f]{40})88ac$/.exec(o.outputScript);
                    return { pkh: m ? new Uint8Array(Buffer.from(m[1]!, 'hex')) : null, spent: o.spentBy !== undefined };
                });
            } catch {
                return 'unknown';
            }
        },
        async tx(txid): Promise<TxRead | 'unknown'> {
            try {
                const tx = await client.tx(txid);
                return {
                    final: tx.isFinal,
                    outputs: tx.outputs.map(o => {
                        const m = /^76a914([0-9a-f]{40})88ac$/.exec(o.outputScript);
                        return { pkh: m ? new Uint8Array(Buffer.from(m[1]!, 'hex')) : null, spent: o.spentBy !== undefined, sats: BigInt(o.sats), token: o.token !== undefined };
                    }),
                };
            } catch {
                return 'unknown';
            }
        },
    };
}

function answer(res: ServerResponse, status: number, body: unknown): void {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'no-store');
    res.end(JSON.stringify(body));
}

/** The body as text, or null once it is longer than the guard reads (`most`: a new link's body may be longer). */
function bodyOf(req: IncomingMessage, most: number): Promise<string | null> {
    return new Promise(done => {
        const parts: Buffer[] = [];
        let size = 0;
        req.on('data', (part: Buffer) => {
            size += part.length;
            if (size <= most) parts.push(part);
        });
        req.on('end', () => done(size > most ? null : Buffer.concat(parts).toString('utf8')));
        req.on('error', () => done(null));
    });
}

export function devGuard(): Plugin {
    return {
        name: 'egift-dev-guard',
        apply: 'serve',
        configureServer(server) {
            const clock = { now: (): number => Math.floor(Date.now() / 1000) };
            const real = process.env.GUARD_DEV_CHRONIK === '1' ? chronikChain() : null;
            const chain: Chain = real === null ? pretendChain : { at: async pkh => (await real).at(pkh), spentOf: async txid => (await real).spentOf(txid), tx: async txid => (await real).tx?.(txid) ?? 'unknown' };
            const guard = makeGuard({ store: new MemoryStore(), marks: new MemoryMarks(clock), entries: new MemoryEntries(), chain, clock, random: { bytes: n => new Uint8Array(randomBytes(n)) }, salt: new Uint8Array(randomBytes(32)) });
            server.middlewares.use('/api/guard', (req, res) => {
                void (async () => {
                    try {
                        const op = (req.url ?? '').split('?')[0]!.replace(/^\/+|\/+$/g, '');
                        if (req.method !== 'POST') return answer(res, 405, { refused: 'bad' });
                        // The guard is asked by its own page only. This check, and the network taken further down,
                        // are a developer's machine's: the hosted adapter follows the numbered list at the head of
                        // `server/guard/ports.ts` instead, and takes nothing from here.
                        const origin = req.headers.origin;
                        if (origin !== undefined && new URL(origin).host !== req.headers.host) return answer(res, 403, { refused: 'bad' });
                        const text = await bodyOf(req, op === 'new' ? BODY_NEW_MAX : BODY_MAX);
                        if (text === null) return answer(res, 200, { refused: 'bad' });
                        if (op === 'new' && real === null) notePlaces(text);
                        const said = await guard.handleText(op, text, req.socket.remoteAddress ?? 'dev');
                        if (real === null) noteHanded(said);
                        answer(res, 200, said);
                    } catch {
                        answer(res, 200, { refused: 'busy' });
                    }
                })();
            });
        },
    };
}
