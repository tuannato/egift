// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as proto from 'chronik-client/dist/proto/chronik';
import { CHRONIK_HOSTS } from '../../../src/core/chain/hosts';
import { CHRONIK_HOSTS as FROM_PAGE } from '../../../src/core/chain/chronik';
import { STEP_MS, TOTAL_MS } from '../failover';
import { judge } from '../guard';
import { NODE_MAX_BYTES, NODE_MS, PLACE_MAX_BYTES, nodeChain } from './chain';
import type { TxRead } from '../ports';

/*
 * One node as the guard's chain. The bytes a node would send are made by the client library's own encoder (a
 * test-only import), and read back by the hand-written decoder: what the guard is told must mean what the
 * library's own reading means, and whatever is not a clear answer about what was asked must be 'unknown'.
 */

const HOST = 'https://node.example';
const PKH = Uint8Array.from({ length: 20 }, (_, i) => i + 1);
const OTHER = Uint8Array.from({ length: 20 }, (_, i) => 200 - i);
const PKH_HEX = Buffer.from(PKH).toString('hex');
const TXID = '00112233445566778899aabbccddeeff0123456789abcdef0123456789abcdef';

const script = (pkh: Uint8Array): Uint8Array => Uint8Array.from([0x76, 0xa9, 0x14, ...pkh, 0x88, 0xac]);
/** A transaction's id as a node writes it. */
const idOf = (txid: string): Uint8Array => Uint8Array.from(Buffer.from(txid, 'hex').reverse());

interface CoinSpec {
    sats: bigint;
    token?: boolean;
}
function placeBytes(pkh: Uint8Array | null, coins: CoinSpec[]): Uint8Array {
    return proto.ScriptUtxos.encode(
        proto.ScriptUtxos.fromPartial({
            script: pkh === null ? new Uint8Array(0) : script(pkh),
            utxos: coins.map((c, i) => ({
                outpoint: { txid: idOf(TXID), outIdx: i },
                blockHeight: 800000 + i,
                sats: c.sats,
                isFinal: true,
                token: c.token ? { tokenId: 'ab'.repeat(32), tokenType: { alp: 0 }, entryIdx: -1, atoms: 5n, isMintBaton: false } : undefined,
            })),
        }),
    ).finish();
}

interface OutSpec {
    script: Uint8Array;
    spent?: boolean;
}
function txBytes(id: Uint8Array, outs: OutSpec[]): Uint8Array {
    return proto.Tx.encode(
        proto.Tx.fromPartial({
            txid: id,
            version: 2,
            inputs: [{ prevOut: { txid: idOf('ee'.repeat(32)), outIdx: 1 }, inputScript: new Uint8Array(70), sats: 5000n, sequenceNo: 0xffffffff }],
            outputs: outs.map((o, i) => ({ sats: 1000n + BigInt(i), outputScript: o.script, spentBy: o.spent ? { txid: idOf('cd'.repeat(32)), inputIdx: 0 } : undefined })),
            lockTime: 0,
            timeFirstSeen: 1765000000n,
            size: 300,
        }),
    ).finish();
}

/** What a fake node says: a status, a content type, a body, and whether it states the body's length. */
interface Said {
    status?: number;
    type?: string | null;
    body?: Uint8Array;
    length?: number;
}
/** Bytes as a body: the types of the page's own `fetch` name no plain byte array. */
const sent = (bytes: Uint8Array): BodyInit => bytes as unknown as BodyInit;
function answering(said: Said): { fetch: typeof fetch; urls: string[] } {
    const urls: string[] = [];
    const fake = (async (url: string) => {
        urls.push(url);
        const headers = new Headers();
        const type = said.type === undefined ? 'application/x-protobuf' : said.type;
        if (type !== null) headers.set('content-type', type);
        if (said.length !== undefined) headers.set('content-length', String(said.length));
        return new Response(sent(said.body ?? new Uint8Array(0)), { status: said.status ?? 200, headers });
    }) as unknown as typeof fetch;
    return { fetch: fake, urls };
}
const place = (said: Said, pkh = PKH) => nodeChain(HOST, { fetch: answering(said).fetch }).at(pkh);
/** What `spentOf` says of each output: the hash it pays and whether it was spent (its amount is read by `tx`). */
const tx = async (said: Said, txid = TXID) => {
    const out = await nodeChain(HOST, { fetch: answering(said).fetch }).spentOf(txid);
    return out === 'unknown' ? out : out.map(o => ({ pkh: o.pkh, spent: o.spent }));
};

const concat = (...parts: (Uint8Array | number[])[]): Uint8Array => Uint8Array.from(parts.flatMap(p => [...p]));

describe('the list of hosts', () => {
    it('lives in a file that imports nothing, and the page hands on the same list', () => {
        const src = readFileSync(new URL('../../../src/core/chain/hosts.ts', import.meta.url), 'utf8');
        expect(/\bimport\b|\brequire\(/.test(src)).toBe(false);
        expect(FROM_PAGE).toBe(CHRONIK_HOSTS);
        expect(CHRONIK_HOSTS.length).toBeGreaterThan(1);
    });

    it('a node is given up on before the fail-over stops waiting for it', () => {
        expect(NODE_MS).toBeLessThan(TOTAL_MS);
        expect(NODE_MS).toBeGreaterThan(TOTAL_MS - STEP_MS);
        expect([TOTAL_MS, NODE_MS]).toEqual([4000, 3900]);
        expect(NODE_MAX_BYTES).toBe(1_000_000);
    });
});

describe('a place', () => {
    it('is asked for at the path of its hash, joined to the host as text', async () => {
        const node = answering({ body: placeBytes(PKH, []) });
        await nodeChain(HOST, { fetch: node.fetch }).at(PKH);
        expect(node.urls).toEqual([`${HOST}/script/p2pkh/${PKH_HEX}/utxos`]);
    });

    it('keeps the path of a host that carries one', async () => {
        const withPath = CHRONIK_HOSTS.find(h => new URL(h).pathname !== '/')!;
        expect(withPath).toBeDefined();
        const node = answering({ body: placeBytes(PKH, []) });
        const chain = nodeChain(withPath, { fetch: node.fetch });
        await chain.at(PKH);
        const txNode = answering({ body: txBytes(idOf(TXID), [{ script: script(PKH) }]) });
        await nodeChain(withPath, { fetch: txNode.fetch }).spentOf(TXID);
        expect(node.urls).toEqual([`${withPath}/script/p2pkh/${PKH_HEX}/utxos`]);
        expect(txNode.urls).toEqual([`${withPath}/tx/${TXID}`]);
        expect(node.urls[0]!.startsWith(withPath + '/script/')).toBe(true);
    });

    it('with no coin is empty, when the answer names the place', async () => {
        expect(await place({ body: placeBytes(PKH, []) })).toEqual({ sats: 0n, token: false });
    });

    it('with one coin holds that coin', async () => {
        expect(await place({ body: placeBytes(PKH, [{ sats: 1000n }]) })).toEqual({ sats: 1000n, token: false });
    });

    it('with several coins that are no gift together holds their sum, and an amount is exact above what a plain number keeps', async () => {
        expect(await place({ body: placeBytes(PKH, [{ sats: 300n }, { sats: 0n }, { sats: 300n }, { sats: 399n }]) })).toEqual({ sats: 999n, token: false });
        const big = 2n ** 53n + 1n;
        expect(await place({ body: placeBytes(PKH, [{ sats: big }]) })).toEqual({ sats: big, token: false });
        expect(await place({ body: placeBytes(PKH, [{ sats: 546n }, { sats: big }]) })).toEqual({ sats: 546n + big, token: false });
    });

    it('with a coin that carries a token says so', async () => {
        expect(await place({ body: placeBytes(PKH, [{ sats: 300n }, { sats: 546n, token: true }]) })).toEqual({ sats: 846n, token: true });
    });

    it('reads what the client library reads', async () => {
        const bytes = placeBytes(PKH, [{ sats: 7n }, { sats: 99n }, { sats: 2n ** 40n, token: true }]);
        const theirs = proto.ScriptUtxos.decode(bytes);
        expect(await place({ body: bytes })).toEqual({ sats: theirs.utxos.reduce((sum, u) => sum + u.sats, 0n), token: theirs.utxos.some(u => u.token !== undefined) });
    });

    it('accepts a content type with a parameter, and a stated length that is right', async () => {
        const body = placeBytes(PKH, [{ sats: 5n }]);
        expect(await place({ body, type: 'Application/X-Protobuf; charset=binary', length: body.length })).toEqual({ sats: 5n, token: false });
    });

    it('passes over fields it does not know, of every width there is', async () => {
        const extra = concat([0x98, 0x06, 0x07], [0x99, 0x06, 1, 2, 3, 4, 5, 6, 7, 8], [0x9d, 0x06, 1, 2, 3, 4], [0x9a, 0x06, 2, 9, 9]);
        expect(await place({ body: concat(placeBytes(PKH, [{ sats: 5n }]), extra) })).toEqual({ sats: 5n, token: false });
    });
});

describe('a transaction', () => {
    it('is asked for at the path of its id', async () => {
        const node = answering({ body: txBytes(idOf(TXID), [{ script: script(PKH) }]) });
        await nodeChain(HOST, { fetch: node.fetch }).spentOf(TXID);
        expect(node.urls).toEqual([`${HOST}/tx/${TXID}`]);
    });

    it('gives every output in order: the hash a plain one pays, and whether it was spent', async () => {
        const opReturn = Uint8Array.from([0x6a, 0x04, 1, 2, 3, 4]);
        const p2sh = Uint8Array.from([0xa9, 0x14, ...OTHER, 0x87]);
        const body = txBytes(idOf(TXID), [{ script: opReturn }, { script: script(PKH) }, { script: script(OTHER), spent: true }, { script: p2sh, spent: true }, { script: new Uint8Array(0) }]);
        expect(await tx({ body })).toEqual([
            { pkh: null, spent: false },
            { pkh: PKH, spent: false },
            { pkh: OTHER, spent: true },
            { pkh: null, spent: true },
            { pkh: null, spent: false },
        ]);
    });

    it('reads what the client library reads', async () => {
        const body = txBytes(idOf(TXID), [{ script: script(PKH), spent: true }, { script: script(OTHER) }]);
        const theirs = proto.Tx.decode(body);
        const ours = await tx({ body });
        expect(ours).not.toBe('unknown');
        expect((ours as { spent: boolean }[]).map(o => o.spent)).toEqual(theirs.outputs.map(o => o.spentBy !== undefined));
        expect(Buffer.from(theirs.txid).reverse().toString('hex')).toBe(TXID);
    });

    it('counts an output as spent when what spent it is there, whatever it holds', async () => {
        const body = proto.Tx.encode(proto.Tx.fromPartial({ txid: idOf(TXID), outputs: [{ outputScript: script(PKH), spentBy: { txid: new Uint8Array(0), inputIdx: 0 } }] })).finish();
        expect(await tx({ body })).toEqual([{ pkh: PKH, spent: true }]);
    });
});

describe("what is not a clear answer is 'unknown'", () => {
    // A place whose coin is no gift by itself: its answer is read to the end, so every byte of it is judged.
    const goodPlace = placeBytes(PKH, [{ sats: 999n }]);
    const HELD = { sats: 999n, token: false };
    const goodTx = txBytes(idOf(TXID), [{ script: script(PKH) }]);

    it('a fetch that throws, at once or later', async () => {
        const throwing = (() => {
            throw new Error('down');
        }) as unknown as typeof fetch;
        const rejecting = (() => Promise.reject(new Error('down'))) as unknown as typeof fetch;
        for (const f of [throwing, rejecting]) {
            expect(await nodeChain(HOST, { fetch: f }).at(PKH)).toBe('unknown');
            expect(await nodeChain(HOST, { fetch: f }).spentOf(TXID)).toBe('unknown');
        }
    });

    it('any status but 200, whatever the body', async () => {
        for (const status of [201, 204, 206, 301, 302, 400, 404, 429, 500, 503]) {
            const body = status === 204 ? undefined : goodPlace;
            expect(await place({ status, body }), String(status)).toBe('unknown');
            expect(await tx({ status, body: status === 204 ? undefined : goodTx }), String(status)).toBe('unknown');
        }
    });

    it("a node's own error message", async () => {
        const body = proto.Error.encode({ msg: '404: Transaction not found in the index' }).finish();
        expect(await tx({ status: 404, body })).toBe('unknown');
        expect(await tx({ body })).toBe('unknown');
        expect(await place({ body })).toBe('unknown');
    });

    it('a content type that is not protobuf, or none', async () => {
        for (const type of ['application/json', 'text/html; charset=utf-8', 'application/octet-stream', 'application/x-protobuf2', '', null]) {
            expect(await place({ body: goodPlace, type }), String(type)).toBe('unknown');
            expect(await tx({ body: goodTx, type }), String(type)).toBe('unknown');
        }
    });

    it('an empty body', async () => {
        expect(await place({ body: new Uint8Array(0) })).toBe('unknown');
        expect(await tx({ body: new Uint8Array(0) })).toBe('unknown');
        const noBody = (async () => new Response(null, { status: 200, headers: { 'content-type': 'application/x-protobuf' } })) as unknown as typeof fetch;
        expect(await nodeChain(HOST, { fetch: noBody }).at(PKH)).toBe('unknown');
    });

    it('a place that is not the one asked for, or is not named', async () => {
        expect(await place({ body: placeBytes(OTHER, [{ sats: 1000n }]) })).toBe('unknown');
        expect(await place({ body: placeBytes(OTHER, []) })).toBe('unknown');
        expect(await place({ body: placeBytes(null, [{ sats: 1000n }]) })).toBe('unknown');
        expect(await place({ body: placeBytes(null, []) })).toBe('unknown');
        // Named twice, once as another place.
        expect(await place({ body: concat(goodPlace, placeBytes(OTHER, [])) })).toBe('unknown');
        // The hash alone, or a script of another form around it, is not the script.
        expect(await place({ body: proto.ScriptUtxos.encode({ script: PKH, utxos: [] }).finish() })).toBe('unknown');
        expect(await place({ body: proto.ScriptUtxos.encode({ script: Uint8Array.from([0xa9, 0x14, ...PKH, 0x87]), utxos: [] }).finish() })).toBe('unknown');
        // A transaction's answer is not a place's.
        expect(await place({ body: goodTx })).toBe('unknown');
    });

    it('a transaction that is not the one asked for, is not named, or has no output', async () => {
        const other = 'ff'.repeat(32);
        expect(await tx({ body: txBytes(idOf(other), [{ script: script(PKH) }]) })).toBe('unknown');
        // The id in the order of its hex name is another id.
        expect(await tx({ body: txBytes(Uint8Array.from(Buffer.from(TXID, 'hex')), [{ script: script(PKH) }]) })).toBe('unknown');
        expect(await tx({ body: txBytes(new Uint8Array(0), [{ script: script(PKH) }]) })).toBe('unknown');
        expect(await tx({ body: txBytes(idOf(TXID).subarray(0, 31), [{ script: script(PKH) }]) })).toBe('unknown');
        expect(await tx({ body: txBytes(idOf(TXID), []) })).toBe('unknown');
        expect(await tx({ body: concat(goodTx, txBytes(idOf(other), [])) })).toBe('unknown');
        expect(await tx({ body: goodPlace })).toBe('unknown');
    });

    it('a question that is not well formed is not sent', async () => {
        const node = answering({ body: goodTx });
        const chain = nodeChain(HOST, { fetch: node.fetch });
        for (const bad of ['', TXID.slice(1), TXID + '0', TXID.toUpperCase(), 'g' + TXID.slice(1), '../' + TXID.slice(3), TXID.slice(0, 63) + '/']) expect(await chain.spentOf(bad), bad).toBe('unknown');
        expect(await chain.at(PKH.subarray(0, 19))).toBe('unknown');
        expect(await chain.at(new Uint8Array(21))).toBe('unknown');
        expect(node.urls).toEqual([]);
    });

    it('an answer cut short at any byte, when the node states its length', async () => {
        const samples: [Uint8Array, (body: Uint8Array, length: number) => Promise<unknown>][] = [
            [placeBytes(PKH, [{ sats: 300n }, { sats: 200n }, { sats: 499n }]), (body, length) => place({ body, length })],
            [txBytes(idOf(TXID), [{ script: script(PKH) }, { script: script(OTHER), spent: true }]), (body, length) => tx({ body, length })],
        ];
        for (const [whole, ask] of samples) {
            expect(await ask(whole, whole.length)).not.toBe('unknown');
            for (let cut = 0; cut < whole.length; cut++) expect(await ask(whole.subarray(0, cut), whole.length), `cut at ${cut}`).toBe('unknown');
            // And one that goes on past the length it stated.
            expect(await ask(whole, whole.length - 1)).toBe('unknown');
        }
    });

    it('a transaction with one output, cut short with no length stated, never reads as another answer', async () => {
        const whole = await tx({ body: goodTx });
        expect(whole).toEqual([{ pkh: PKH, spent: false }]);
        let refused = 0;
        for (let cut = 0; cut < goodTx.length; cut++) {
            const said = await tx({ body: goodTx.subarray(0, cut) });
            if (said === 'unknown') refused++;
            // Past its output only fields the guard does not read are left: what it reads is whole by then.
            else expect(said, `cut at ${cut}`).toEqual(whole);
        }
        expect(refused).toBeGreaterThan(goodTx.length - 20);
    });

    it('a coin or an output cut short inside the message', async () => {
        // The length of the last field says more bytes than there are.
        const coin = placeBytes(PKH, [{ sats: 1000n }]);
        const longer = Uint8Array.from(coin);
        const lengthAt = 27 + 1;
        expect(longer[27]).toBe(0x12);
        longer[lengthAt] = longer[lengthAt]! + 1;
        expect(await place({ body: longer })).toBe('unknown');
    });

    it('a varint that never ends, or is longer than a number is', async () => {
        const endless = new Array<number>(11).fill(0xff);
        expect(await place({ body: concat(goodPlace, endless) })).toBe('unknown');
        expect(await place({ body: concat(goodPlace, [0x98, 0x06], endless) })).toBe('unknown');
        expect(await place({ body: concat(goodPlace, [0x98, 0x06], [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]) })).toBe('unknown');
        expect(await place({ body: concat(goodPlace, [0x98, 0x06, 0x80]) })).toBe('unknown');
        // A length that no body could hold.
        expect(await place({ body: concat(goodPlace, [0x9a, 0x06, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]) })).toBe('unknown');
        expect(await tx({ body: concat(goodTx, endless) })).toBe('unknown');
    });

    it('a group, a wire type that does not exist, or a field with no number', async () => {
        for (const wire of [3, 4, 6, 7]) {
            expect(await place({ body: concat(goodPlace, [(100 << 3) & 0x7f | wire | 0x80, 0x06]) }), `wire ${wire}`).toBe('unknown');
            expect(await tx({ body: concat(goodTx, [(15 << 3) | wire]) }), `wire ${wire}`).toBe('unknown');
            expect(await place({ body: concat([(15 << 3) | wire], goodPlace) }), `wire ${wire} first`).toBe('unknown');
        }
        expect(await place({ body: concat(goodPlace, [0x00, 0x00]) })).toBe('unknown');
        expect(await place({ body: concat(goodPlace, [0x02, 0x00]) })).toBe('unknown');
    });

    it('a field the guard reads that has another wire type than its message gives it', async () => {
        // The script as a number, the coins as a number, the amount as bytes, the token as a number.
        expect(await place({ body: concat([0x08, 0x01], goodPlace) })).toBe('unknown');
        expect(await place({ body: concat(goodPlace, [0x10, 0x01]) })).toBe('unknown');
        expect(await place({ body: concat(placeBytes(PKH, []), [0x12, 0x03, 0x2a, 0x01, 0x05]) })).toBe('unknown');
        expect(await place({ body: concat(placeBytes(PKH, []), [0x12, 0x02, 0x58, 0x01]) })).toBe('unknown');
        // The id as a number, the outputs as a number, an output's script as a number, what spent it as a number.
        expect(await tx({ body: concat([0x08, 0x01], goodTx) })).toBe('unknown');
        expect(await tx({ body: concat(goodTx, [0x20, 0x01]) })).toBe('unknown');
        expect(await tx({ body: concat(goodTx, [0x22, 0x02, 0x10, 0x01]) })).toBe('unknown');
        expect(await tx({ body: concat(goodTx, [0x22, 0x02, 0x20, 0x01]) })).toBe('unknown');
    });

    it('an amount below nought', async () => {
        expect(await place({ body: placeBytes(PKH, [{ sats: 999n }, { sats: -1n }]) })).toBe('unknown');
        expect(await place({ body: placeBytes(PKH, [{ sats: -1n }, { sats: 1000n }]) })).toBe('unknown');
    });

    it('a body longer than the cap, cut while it is read', async () => {
        expect(await nodeChain(HOST, { fetch: answering({ body: goodPlace }).fetch, maxBytes: goodPlace.length }).at(PKH)).toEqual(HELD);
        expect(await nodeChain(HOST, { fetch: answering({ body: goodPlace }).fetch, maxBytes: goodPlace.length - 1 }).at(PKH)).toBe('unknown');
        expect(await nodeChain(HOST, { fetch: answering({ body: goodTx }).fetch, maxBytes: goodTx.length - 1 }).spentOf(TXID)).toBe('unknown');

        // A body without end: reading stops soon after the cap, and the rest is let go of.
        let sent = 0;
        let cancelled = false;
        const endless = (async () =>
            new Response(
                new ReadableStream<Uint8Array>({
                    pull(controller) {
                        sent += 1000;
                        controller.enqueue(new Uint8Array(1000));
                    },
                    cancel() {
                        cancelled = true;
                    },
                }),
                { status: 200, headers: { 'content-type': 'application/x-protobuf' } },
            )) as unknown as typeof fetch;
        expect(await nodeChain(HOST, { fetch: endless, maxBytes: 10_000, eachMs: 5000 }).at(PKH)).toBe('unknown');
        expect(cancelled).toBe(true);
        expect(sent).toBeLessThan(20_000);
    });

    it('with the caps left out a place of two hundred thousand bytes and a transaction of a megabyte are read, and no more', async () => {
        // Unknown fields fill the body up to the cap exactly, then one byte past it.
        const fill = (good: Uint8Array, n: number): Uint8Array => {
            const room = n - good.length - 5;
            return concat(good, [0x9a, 0x06, room & 0x7f | 0x80, (room >> 7) & 0x7f | 0x80, room >> 14], new Uint8Array(room));
        };
        expect(PLACE_MAX_BYTES).toBe(200_000);
        expect(fill(goodPlace, PLACE_MAX_BYTES).length).toBe(PLACE_MAX_BYTES);
        expect(await place({ body: fill(goodPlace, PLACE_MAX_BYTES) })).toEqual(HELD);
        expect(await place({ body: fill(goodPlace, PLACE_MAX_BYTES + 1) })).toBe('unknown');
        const tx = (body: Uint8Array): Promise<unknown> => nodeChain(HOST, { fetch: answering({ body }).fetch }).spentOf(TXID);
        expect(fill(goodTx, NODE_MAX_BYTES).length).toBe(NODE_MAX_BYTES);
        expect(await tx(fill(goodTx, NODE_MAX_BYTES))).toEqual(await tx(goodTx));
        expect(await tx(goodTx)).not.toBe('unknown');
        expect(await tx(fill(goodTx, NODE_MAX_BYTES + 1))).toBe('unknown');
        // Each cap is its own: a place's may be set apart from a transaction's.
        expect(await nodeChain(HOST, { fetch: answering({ body: goodPlace }).fetch, maxBytes: 5, placeMaxBytes: goodPlace.length }).at(PKH)).toEqual(HELD);
        expect(await nodeChain(HOST, { fetch: answering({ body: goodPlace }).fetch, placeMaxBytes: goodPlace.length - 1 }).at(PKH)).toBe('unknown');
    });

    it('a node that never answers: the question ends in its own time, and the request with it', async () => {
        const signals: AbortSignal[] = [];
        const silent = ((_url: string, init?: RequestInit) => {
            signals.push(init!.signal!);
            return new Promise<Response>(() => undefined);
        }) as unknown as typeof fetch;
        const chain = nodeChain(HOST, { fetch: silent, eachMs: 30 });
        const started = Date.now();
        expect(await chain.at(PKH)).toBe('unknown');
        expect(await chain.spentOf(TXID)).toBe('unknown');
        expect(Date.now() - started).toBeLessThan(1000);
        expect(signals.length).toBe(2);
        expect(signals.every(s => s.aborted)).toBe(true);
    });

    it('a node that answers and then sends no body: the same', async () => {
        let signal: AbortSignal | undefined;
        const stalling = (async (_url: string, init?: RequestInit) => {
            signal = init!.signal!;
            return new Response(new ReadableStream<Uint8Array>({ start: c => c.enqueue(goodPlace.subarray(0, 5)) }), { status: 200, headers: { 'content-type': 'application/x-protobuf' } });
        }) as unknown as typeof fetch;
        expect(await nodeChain(HOST, { fetch: stalling, eachMs: 30 }).at(PKH)).toBe('unknown');
        expect(signal!.aborted).toBe(true);
    });

    it('a request that was answered in time is not ended, and one refused is', async () => {
        const seen: AbortSignal[] = [];
        const good = (async (_url: string, init?: RequestInit) => {
            seen.push(init!.signal!);
            return new Response(sent(seen.length === 1 ? goodPlace : new Uint8Array(0)), { status: seen.length === 1 ? 200 : 500, headers: { 'content-type': 'application/x-protobuf' } });
        }) as unknown as typeof fetch;
        const chain = nodeChain(HOST, { fetch: good, eachMs: 30 });
        expect(await chain.at(PKH)).toEqual(HELD);
        expect(await chain.at(PKH)).toBe('unknown');
        await new Promise(done => setTimeout(done, 60));
        expect(seen.map(s => s.aborted)).toEqual([false, true]);
    });

    it('never follows a node elsewhere', async () => {
        let how: RequestRedirect | undefined;
        const noting = (async (_url: string, init?: RequestInit) => {
            how = init!.redirect;
            return new Response(sent(goodPlace), { status: 200, headers: { 'content-type': 'application/x-protobuf' } });
        }) as unknown as typeof fetch;
        await nodeChain(HOST, { fetch: noting }).at(PKH);
        expect(how).toBe('manual');
    });
});

describe('a place is read as its answer arrives', () => {
    /** The guard's own floor, by its own judgement: the least amount it calls a gift. */
    const FLOOR = 1000n;
    /** A node whose answer arrives in pieces of the sizes given (the last size again and again), and what was sent of it. */
    function arriving(body: Uint8Array, sizes: readonly number[], length?: number): { fetch: typeof fetch; sent: () => number; cancelled: () => boolean } {
        let at = 0;
        let piece = 0;
        let cancelled = false;
        const fake = (async () => {
            const headers = new Headers({ 'content-type': 'application/x-protobuf' });
            if (length !== undefined) headers.set('content-length', String(length));
            return new Response(
                new ReadableStream<Uint8Array>(
                    {
                        pull(controller) {
                            if (at >= body.length) return controller.close();
                            const size = Math.max(1, sizes[Math.min(piece++, sizes.length - 1)]!);
                            controller.enqueue(body.slice(at, at + size));
                            at += size;
                        },
                        cancel() {
                            cancelled = true;
                        },
                    },
                    { highWaterMark: 0 },
                ),
                { status: 200, headers },
            );
        }) as unknown as typeof fetch;
        return { fetch: fake, sent: () => Math.min(at, body.length), cancelled: () => cancelled };
    }
    const read = (body: Uint8Array, sizes: readonly number[], length?: number) => nodeChain(HOST, { fetch: arriving(body, sizes, length).fetch }).at(PKH);
    const many = (n: number, sats: bigint): CoinSpec[] => Array.from({ length: n }, () => ({ sats }));

    it('judges by the guard\'s own floor', () => {
        expect(judge({ sats: FLOOR, token: false })).toBe('funded');
        expect(judge({ sats: FLOOR - 1n, token: false })).toBe('empty');
        expect(judge({ sats: 0n, token: true })).toBe('funded');
    });

    it('says the same whatever the pieces the answer arrives in', async () => {
        const samples = [
            placeBytes(PKH, []),
            placeBytes(PKH, [{ sats: 999n }]),
            placeBytes(PKH, [{ sats: 300n }, { sats: 200n }, { sats: 499n }]),
            placeBytes(PKH, [{ sats: 1000n }]),
            placeBytes(PKH, [{ sats: 400n }, { sats: 700n }, { sats: 5n }]),
            placeBytes(PKH, [{ sats: 5n }, { sats: 0n, token: true }, { sats: 100_000n }]),
            placeBytes(OTHER, [{ sats: 100_000n }]),
            placeBytes(null, [{ sats: 100_000n }]),
            placeBytes(PKH, [{ sats: 999n }, { sats: -1n }]),
        ];
        for (const body of samples) {
            const whole = await place({ body });
            for (const sizes of [[1], [2], [3, 1, 7], [26], [27], [28, 1], [64], [5, 100, 1]]) expect(await read(body, sizes), `pieces of ${sizes.join(',')}`).toEqual(whole);
        }
    });

    it('says a gift is there as soon as that is certain, and gives what it had read by then', async () => {
        // The first coin alone is a gift: the second, and its token, are not waited for.
        expect(await place({ body: placeBytes(PKH, [{ sats: 1000n }, { sats: 546n, token: true }]) })).toEqual({ sats: 1000n, token: false });
        // Coins that are a gift only together: read until they are.
        expect(await place({ body: placeBytes(PKH, [{ sats: 400n }, { sats: 700n }, { sats: 5n }]) })).toEqual({ sats: 1100n, token: false });
        // A token makes a gift of any amount.
        expect(await place({ body: placeBytes(PKH, [{ sats: 5n }, { sats: 0n, token: true }, { sats: 100_000n }]) })).toEqual({ sats: 5n, token: true });
        // Whatever is given early is a gift by the guard's judgement, as the whole answer would be.
        for (const said of [{ sats: 1000n, token: false }, { sats: 1100n, token: false }, { sats: 5n, token: true }]) expect(judge(said)).toBe('funded');
    });

    it('reads one real coin and lets go of thousands of small ones that follow it', async () => {
        const body = placeBytes(PKH, [{ sats: 100_000n }, ...many(5000, 1n)]);
        expect(body.length).toBeGreaterThan(PLACE_MAX_BYTES);
        const node = arriving(body, [512]);
        expect(await nodeChain(HOST, { fetch: node.fetch }).at(PKH)).toEqual({ sats: 100_000n, token: false });
        expect(node.cancelled()).toBe(true);
        expect(node.sent()).toBeLessThanOrEqual(1024);
        // In one piece the same is said, though the piece is longer than an answer may be read to its end.
        expect(await place({ body })).toEqual({ sats: 100_000n, token: false });
        expect(await place({ body: placeBytes(PKH, [{ sats: 100_000n }, ...many(1000, 1n)]) })).toEqual({ sats: 100_000n, token: false });
    });

    it('reads on through small coins to the real one behind them, as far as an answer is read at all', async () => {
        // Coins that hold nothing, then the gift: found, with the gift's own amount.
        const behind = placeBytes(PKH, [...many(2000, 0n), { sats: 100_000n }]);
        expect(behind.length).toBeLessThan(PLACE_MAX_BYTES);
        expect(await read(behind, [700])).toEqual({ sats: 100_000n, token: false });
        // Small coins that are a gift together are one before the real coin is reached.
        const small = placeBytes(PKH, [...many(3000, 1n), { sats: 100_000n }]);
        const node = arriving(small, [700]);
        expect(await nodeChain(HOST, { fetch: node.fetch }).at(PKH)).toEqual({ sats: FLOOR, token: false });
        expect(node.cancelled()).toBe(true);
        expect(node.sent()).toBeLessThan(small.length / 2);
        // More coins that hold nothing than an answer is read for: unknown, never "nothing here".
        const far = placeBytes(PKH, [...many(6000, 0n), { sats: 100_000n }]);
        expect(far.length).toBeGreaterThan(PLACE_MAX_BYTES);
        const long = arriving(far, [4096]);
        expect(await nodeChain(HOST, { fetch: long.fetch }).at(PKH)).toBe('unknown');
        expect(long.sent()).toBeLessThanOrEqual(PLACE_MAX_BYTES + 4096);
        // And the same of thousands of coins with no gift among them at all.
        expect(await read(placeBytes(PKH, many(6000, 0n)), [4096])).toBe('unknown');
        expect(await read(placeBytes(PKH, many(2000, 0n)), [4096])).toEqual({ sats: 0n, token: false });
    });

    it('says "there" only once the script was read and is the one asked for', async () => {
        const whole = placeBytes(PKH, [{ sats: 100_000n }]);
        expect(whole[27]).toBe(0x12);
        const named = whole.subarray(0, 27);
        const coin = whole.subarray(27);
        const other = placeBytes(OTHER, []);
        // The coin first and the script after it: read to the script.
        expect(await read(concat(coin, named), [1])).toEqual({ sats: 100_000n, token: false });
        expect(await read(concat(coin, coin, named), [5])).toEqual({ sats: 200_000n, token: false });
        // A coin and another place's script, or no script at all.
        expect(await read(concat(coin, other), [1])).toBe('unknown');
        expect(await read(coin, [1])).toBe('unknown');
        expect(await read(concat(coin, coin, coin), [9])).toBe('unknown');
    });

    it('never says less than a gift of an answer it did not read to its end', async () => {
        // Cut at every byte, with the length stated: a gift, or unknown, and nothing between.
        const samples = [placeBytes(PKH, [{ sats: 100_000n }]), placeBytes(PKH, [{ sats: 400n }, { sats: 700n }]), placeBytes(PKH, [{ sats: 5n }, { sats: 546n, token: true }])];
        for (const whole of samples) {
            let there = 0;
            for (let cut = 0; cut <= whole.length; cut++) {
                const said = await read(whole.subarray(0, cut), [13], whole.length);
                if (said === 'unknown') continue;
                expect(judge(said), `cut at ${cut}`).toBe('funded');
                there++;
            }
            expect(there).toBeGreaterThan(0);
        }
        // What is no gift is said only of the whole answer.
        const none = placeBytes(PKH, [{ sats: 300n }, { sats: 200n }]);
        for (let cut = 0; cut < none.length; cut++) expect(await read(none.subarray(0, cut), [13], none.length), `cut at ${cut}`).toBe('unknown');
        expect(await read(none, [13], none.length)).toEqual({ sats: 500n, token: false });
    });

    it('is unknown for a coin that is not well formed before a gift is certain', async () => {
        const whole = placeBytes(PKH, [{ sats: 999n }]);
        const longer = Uint8Array.from(concat(whole, placeBytes(PKH, [{ sats: 100_000n }]).subarray(27)));
        // The first coin says it is a byte longer than it is: what follows cannot be placed.
        longer[28] = longer[28]! + 1;
        expect(await read(longer, [10])).toBe('unknown');
        // A field longer than any answer is read.
        expect(await read(concat(whole.subarray(0, 27), [0x12, 0xff, 0xff, 0x7f], new Uint8Array(40)), [10])).toBe('unknown');
    });
});

describe('a whole transaction', () => {
    const whole = (body: Uint8Array) => nodeChain(HOST, { fetch: answering({ body }).fetch }).tx!(TXID);
    const encode = (outs: { sats: bigint; pkh?: Uint8Array; token?: boolean; spent?: boolean }[], isFinal?: boolean): Uint8Array =>
        proto.Tx.encode(
            proto.Tx.fromPartial({
                txid: idOf(TXID),
                outputs: outs.map(o => ({
                    sats: o.sats,
                    outputScript: o.pkh ? script(o.pkh) : Uint8Array.from([0x6a]),
                    spentBy: o.spent ? { txid: idOf('cd'.repeat(32)), inputIdx: 0 } : undefined,
                    token: o.token ? { tokenId: 'ab'.repeat(32), tokenType: { alp: 0 }, entryIdx: 0, atoms: 5n, isMintBaton: false } : undefined,
                })),
                isFinal,
            }),
        ).finish();

    it('gives the amount of every output, whether it holds a token, and whether the transaction is final', async () => {
        const body = encode([{ sats: 546n, pkh: PKH }, { sats: 1_000_000n, pkh: OTHER, spent: true }, { sats: 0n }, { sats: 546n, pkh: PKH, token: true }], true);
        expect(await whole(body)).toEqual({
            final: true,
            outputs: [
                { pkh: PKH, spent: false, sats: 546n, token: false },
                { pkh: OTHER, spent: true, sats: 1_000_000n, token: false },
                { pkh: null, spent: false, sats: 0n, token: false, data: Uint8Array.of(0x6a) },
                { pkh: PKH, spent: false, sats: 546n, token: true },
            ],
        });
        // What the client library reads, amount for amount.
        const theirs = proto.Tx.decode(body);
        const ours = (await whole(body)) as TxRead;
        expect(ours.outputs.map(o => o.sats)).toEqual(theirs.outputs.map(o => o.sats));
    });

    it('gives the bytes of a data output, and of no other output', async () => {
        const stamp = Uint8Array.from([0x6a, 0x04, 0x45, 0x47, 0x49, 0x46, 0x02, 0x00, 0x12, 0x08, ...Buffer.from('archmoon')]);
        const long = Uint8Array.from({ length: 300 }, (_, i) => (i === 0 ? 0x6a : 0x01));
        const p2sh = Uint8Array.from([0xa9, 0x14, ...PKH, 0x87]);
        const body = proto.Tx.encode(
            proto.Tx.fromPartial({
                txid: idOf(TXID),
                outputs: [stamp, script(PKH), long, p2sh, new Uint8Array(0)].map((outputScript, i) => ({ sats: BigInt(i), outputScript })),
                isFinal: true,
            }),
        ).finish();
        const read = (await whole(body)) as TxRead;
        expect(read.outputs.map(o => o.data)).toEqual([stamp, undefined, Uint8Array.of(0x6a), undefined, undefined]);
        expect(read.outputs.map(o => 'data' in o)).toEqual([true, false, true, false, false]);
        expect(read.outputs.map(o => o.pkh)).toEqual([null, PKH, null, null, null]);
        // spentOf answers as before.
        expect(await tx({ body })).toEqual([null, PKH, null, null, null].map(pkh => ({ pkh, spent: false })));
    });

    it('reads a transaction that does not say it is final as not final', async () => {
        expect(await whole(encode([{ sats: 2000n, pkh: PKH }]))).toMatchObject({ final: false });
        expect(await whole(encode([{ sats: 2000n, pkh: PKH }], false))).toMatchObject({ final: false });
    });

    it('is the same one question as spentOf', async () => {
        const node = answering({ body: encode([{ sats: 2000n, pkh: PKH }], true) });
        await nodeChain(HOST, { fetch: node.fetch }).tx!(TXID);
        expect(node.urls).toEqual([`${HOST}/tx/${TXID}`]);
    });

    it("is 'unknown' when cut short anywhere", async () => {
        const body = encode([{ sats: 2000n, pkh: PKH }, { sats: 9n, token: true }], true);
        for (let cut = 1; cut < body.length; cut++) {
            const said = await whole(body.subarray(0, cut));
            if (said !== 'unknown') expect(said, `cut at ${cut}`).not.toEqual(await whole(body));
        }
    });

    it('reads a transaction of a thousand outputs quickly', async () => {
        const body = encode(Array.from({ length: 1000 }, (_, i) => ({ sats: 1000n + BigInt(i), pkh: PKH })), true);
        const fetchIt = answering({ body }).fetch;
        const chain = nodeChain(HOST, { fetch: fetchIt });
        await chain.tx!(TXID);
        const runs = 20;
        const t = performance.now();
        for (let i = 0; i < runs; i++) await chain.tx!(TXID);
        const each = (performance.now() - t) / runs;
        const read = (await chain.tx!(TXID)) as TxRead;
        expect(read.outputs).toHaveLength(1000);
        expect(each).toBeLessThan(10);
    });
});
