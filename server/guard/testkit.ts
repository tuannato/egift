import type { Rule } from '../../src/core/guard/rule';
import { ownOf, type Own } from '../../src/core/guard/ownSign';
import { deriveKey } from '../../src/core/keys';
import { shaRmd160 } from '../../src/core/ecashLib';
import type { PackageKey } from '../../src/core/types';
import { makeGuard, type Answer, type Guard } from './guard';
import { MemoryEntries, MemoryMarks, MemoryStore, type Chain, type GuardDeps, type Place, type TxOutput, type TxRead } from './ports';
import { b64, hex, mac, proofHash, unb64, utf8 } from './wire';

/* What the guard's tests share: a world in memory, a pretend chain, and links made of random bytes. */

/** A whole minute, well inside the times a rule may name. */
export const T0 = 1_800_000_000;

/** A turn of the event loop: what the chain, far away, takes at the least. */
const turn = (): Promise<void> => new Promise(done => setTimeout(done, 0));

/** One output of a transaction a test writes out whole (`payWhole`). */
export interface WholeOut {
    readonly pkh: string | null;
    readonly sats: number;
    readonly token?: boolean;
    readonly data?: Uint8Array;
}

/**
 * The chain as a test sets it: what each place holds, which transactions paid which places, and whether it
 * answers at all. `lag` makes every answer take a turn, so that asks made at once are all waiting on it together.
 */
export class FakeChain implements Chain {
    private readonly coins = new Map<string, { sats: number; token: boolean }>();
    private readonly txs = new Map<string, string[]>();
    private readonly spentPlaces = new Set<string>();
    down = false;
    lag = false;
    /** How often a place was asked about, and how often a transaction. */
    reads = 0;
    txReads = 0;

    /** Pay each place a gift's worth. */
    fund(pkhs: readonly string[], sats = 100_000, token = false): void {
        for (const p of pkhs) {
            this.coins.set(p, { sats, token });
            this.spentPlaces.delete(p);
        }
    }

    /** Pay the places with one transaction, whose first output pays no place at all (the stamp). */
    pay(txid: string, pkhs: readonly string[]): void {
        this.txs.set(txid, [...pkhs]);
        this.fund(pkhs);
    }

    /** Take what a place holds. */
    spend(pkh: string): void {
        this.coins.delete(pkh);
        this.spentPlaces.add(pkh);
    }

    async at(pkh: Uint8Array): Promise<Place | 'unknown'> {
        this.reads++;
        if (this.lag) await turn();
        if (this.down) return 'unknown';
        return this.coins.get(b64(pkh)) ?? { sats: 0, token: false };
    }

    async spentOf(txid: string): Promise<TxOutput[] | 'unknown'> {
        this.txReads++;
        if (this.lag) await turn();
        const pkhs = this.txs.get(txid);
        if (this.down || !pkhs) return 'unknown';
        return [{ pkh: null, spent: false }, ...pkhs.map(p => ({ pkh: unb64(p, 20), spent: this.spentPlaces.has(p) }))];
    }

    /** Transactions written out whole (`payWhole`), and those not final yet. */
    private readonly wholes = new Map<string, WholeOut[]>();
    readonly notFinal = new Set<string>();
    /** How often a transaction was read whole. */
    wholeReads = 0;

    /**
     * A transaction with every output written out: its place (base64url; null for one that pays no plain place),
     * satoshis, token, and the bytes of a data output. Each place it pays at least a gift's least amount (or a token)
     * then holds that.
     */
    payWhole(txid: string, outs: readonly WholeOut[], final = true): void {
        this.wholes.set(txid, [...outs]);
        this.txs.set(txid, outs.filter(o => o.pkh !== null).map(o => o.pkh!));
        for (const o of outs) if (o.pkh !== null && (o.sats >= 1000 || o.token === true)) this.fund([o.pkh], o.sats, o.token === true);
        if (final) this.notFinal.delete(txid);
        else this.notFinal.add(txid);
    }

    async tx(txid: string): Promise<TxRead | 'unknown'> {
        this.wholeReads++;
        if (this.lag) await turn();
        if (this.down) return 'unknown';
        const outs: WholeOut[] | undefined = this.wholes.get(txid) ?? this.txs.get(txid)?.map(p => ({ pkh: p, sats: 100_000 }));
        if (!outs) return 'unknown';
        const outputs = [
            { pkh: null, spent: false, sats: 0n, token: false },
            ...outs.map(o => ({ pkh: o.pkh === null ? null : unb64(o.pkh, 20), spent: o.pkh !== null && this.spentPlaces.has(o.pkh), sats: BigInt(o.sats), token: o.token === true, ...(o.data !== undefined ? { data: o.data } : {}) })),
        ];
        return { final: !this.notFinal.has(txid), outputs };
    }
}

export interface World {
    readonly clock: { t: number; now(): number };
    readonly store: MemoryStore;
    readonly marks: MemoryMarks;
    readonly entries: MemoryEntries;
    readonly chain: FakeChain;
    readonly guard: Guard;
    readonly salt: Uint8Array;
}

/**
 * A guard with everything around it in memory. Its chance is the same in every world, so two worlds can be
 * compared. `more` sets what a test wants otherwise: how long the guard waits for the chain and the store, and a
 * chance of its own for a world that must differ from the others.
 */
export function world(more: Partial<Pick<GuardDeps, 'timer' | 'chainMs' | 'storeMs' | 'random' | 'fees' | 'surgeAt' | 'proof' | 'checker' | 'later'>> & { readonly paidFirst?: true } = {}): World {
    const clock = {
        t: T0,
        now(): number {
            return this.t;
        },
    };
    const store = new MemoryStore();
    const marks = new MemoryMarks(clock);
    const entries = new MemoryEntries();
    const chain = new FakeChain();
    const salt = new Uint8Array(32).fill(7);
    let drawn = 0;
    const random = {
        bytes(n: number): Uint8Array {
            drawn++;
            return new Uint8Array(n).map((_, i) => (drawn * 31 + i * 7) & 0xff);
        },
    };
    // The tests written before links were registered after their payment make their links the way they were made
    // then; a world `paidFirst` takes only paid links, as the hosted guard does.
    const { paidFirst, ...deps } = more;
    return { clock, store, marks, entries, chain, guard: makeGuard({ store, marks, entries, chain, clock, random, salt, ...deps, ...(paidFirst ? {} : { unpaidNew: true as const }) }), salt };
}

export const RULE: Rule = { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 2, password: false };

const rnd = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

export interface TestLink {
    /** The body of `new`. */
    readonly body: { lid: string; kHash: string; pwHash: string; giverHash: string; rule: Rule; gifts: { sealed: string; pkh: string }[] };
    readonly lid: string;
    readonly kProof: string;
    readonly pwProof: string;
    readonly giverProof: string;
    readonly pkh: string[];
    /** The key of the first gift, made as a giver's page makes it (`deriveKey`): the other gifts' places are random bytes. */
    readonly key0: PackageKey;
}

/** A link of `n` gifts as a giver's page would send it: random bytes of the right sizes, and the proofs kept aside. */
export async function link(n: number, rule: Rule = RULE): Promise<TestLink> {
    const kProof = rnd(32);
    const pwProof = rnd(32);
    const giverProof = rnd(32);
    const key0 = deriveKey(rnd(16), 0);
    const gifts = Array.from({ length: n }, (_, i) => ({ sealed: b64(rnd(60)), pkh: b64(i === 0 ? shaRmd160(key0.pk) : rnd(20)) }));
    const lid = b64(rnd(16));
    return {
        body: { lid, kHash: b64(proofHash(kProof)), pwHash: b64(proofHash(pwProof)), giverHash: b64(proofHash(giverProof)), rule, gifts },
        lid,
        kProof: b64(kProof),
        pwProof: b64(pwProof),
        giverProof: b64(giverProof),
        pkh: gifts.map(g => g.pkh),
        key0,
    };
}

/**
 * What a link's first gift says for it, made by the giver's page's own code (`ownSign.ts`): with `key` in its stead
 * (another key), or for another body (`body`), where a test wants a wrong one.
 */
export function ownFor(l: TestLink, key: PackageKey = l.key0, body: TestLink['body'] = l.body): Own {
    const bytes = (s: string, n: number): Uint8Array => unb64(s, n)!;
    return ownOf(key, { lid: bytes(body.lid, 16), kHash: bytes(body.kHash, 32), pwHash: bytes(body.pwHash, 32), giverHash: bytes(body.giverHash, 32), gifts: [] }, body.rule);
}

/**
 * Work left for after an answer (`GuardDeps.later`), held here until a test runs it: as the platform would, by
 * throwing, or never.
 */
export function laterQueue(): { readonly later: (work: () => Promise<void>) => void; readonly held: (() => Promise<void>)[]; run(): Promise<void> } {
    const held: (() => Promise<void>)[] = [];
    return {
        later: work => void held.push(work),
        held,
        async run() {
            while (held.length > 0) await held.shift()!();
        },
    };
}

/** A link the guard holds and the chain shows paid for. */
export async function funded(w: World, n: number, rule: Rule = RULE): Promise<TestLink> {
    const l = await link(n, rule);
    expectOk(await w.guard.handle('new', l.body, 'giver-net'));
    w.chain.fund(l.pkh);
    return l;
}

function expectOk(a: Answer): void {
    if (!('ok' in a)) throw new Error(`new was answered ${JSON.stringify(a)}`);
}

/** The name of seat number `n`: 16 bytes. */
export function seat(n: number): string {
    const bytes = new Uint8Array(16);
    bytes[0] = 0xa5;
    bytes[14] = n >> 8;
    bytes[15] = n & 0xff;
    return b64(bytes);
}

/** One ask of a seat from a network, with the link's right proof of K (and of the password, when the rule has one). */
export function ask(w: World, l: TestLink, seatNo: number, net: string, more: Record<string, unknown> = {}): Promise<Answer> {
    const body: Record<string, unknown> = { lid: l.lid, kProof: l.kProof, seat: seat(seatNo), ...more };
    if (l.body.rule.password && !('pwProof' in more)) body.pwProof = l.pwProof;
    return w.guard.handle('ask', body, net);
}

/** The number of the gift an answer hands out, or -1. */
export const giftOf = (a: Answer): number => ('gift' in a ? a.gift.i : -1);

/** The record of a link as the store holds it, for a test that looks at what is kept. */
export function record(w: World, l: TestLink): any {
    const row = w.store.rows.get(l.lid);
    return row ? JSON.parse(row.data) : null;
}

/**
 * The numbers of a link's gifts in the order the guard hands them out, worked out from the chance the world's
 * store holds for the link (`o` in its record) and written out here a second time, apart from the guard: the
 * gifts' numbers ranked by the keyed hash of each under that chance. A big link's record holds the order itself
 * (`ord`). A record without either (one from before links had an order) goes by the numbers.
 */
export function handOrder(w: World, l: TestLink): number[] {
    const r = record(w, l);
    if (!r) throw new Error('The world holds no such link');
    const numbers = l.pkh.map((_, i) => i);
    // A big link keeps the order itself.
    if (r.ord !== undefined) return [...(r.ord as number[])];
    if (r.o === undefined) return numbers;
    const key = unb64(r.o, 16);
    if (!key) throw new Error('The chance of the link\'s order is not 16 bytes');
    const rank = numbers.map(i => hex(mac(key, utf8(String(i)))));
    return numbers.sort((x, y) => (rank[x]! < rank[y]! ? -1 : rank[x]! > rank[y]! ? 1 : x - y));
}

/** The gifts of a link by their turn: `go(n)` is the number of the gift that goes n-th (from nought), `go.pkh` their places in that order. */
export interface Turns {
    (n: number): number;
    readonly all: readonly number[];
    readonly pkh: readonly string[];
}

/**
 * A link's hand-out order for a test to speak in: a test that means "the first gift to go" says `go(0)`, never 0,
 * since which number goes first is the link's own secret. It is read once, from the world, after the link is made.
 */
export function turns(w: World, l: TestLink): Turns {
    const all = handOrder(w, l);
    const go = (n: number): number => {
        const i = all[n];
        if (i === undefined) throw new Error(`The link has no gift number ${n} in its order`);
        return i;
    };
    return Object.assign(go, { all, pkh: all.map(i => l.pkh[i]!) });
}

/** The name of a transaction, for a test: 64 hexadecimal digits. */
export const txid = (n: number): string => n.toString(16).padStart(64, '0');
