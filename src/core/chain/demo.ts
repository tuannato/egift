import { Address, Tx, parseAlp, parseEmppScript, parseSlp, sha256d, shaRmd160, strToBytes, toHex, toHexRev } from 'ecash-lib';
import { ChainError } from '../types';
import type { Chain, ChainTime, Coin, CoinToken, PackageState, Settlement, TakenBy, TokenMeta, TokenVerdict, TxDetail, TxLookup } from '../types';
import { takenByOf } from '../takes';

/**
 * - `final` / `invalid`: accepted, then settles so after the delay.
 * - `unknown`: accepted, never settles.
 * - `conflict`: someone else spent the coins first; broadcast throws `conflict`.
 * - `missing-parent`: the node has not seen the funding tx yet; broadcast
 *   throws `conflict` but the coins are still there.
 * - `offline-after-send`: the node accepted the tx, then the answer was lost;
 *   broadcast throws `offline`. Settles `final` after the delay.
 */
type Verdict = 'final' | 'invalid' | 'unknown' | 'conflict' | 'missing-parent' | 'offline-after-send';

/** An in-memory chain for development and tests. Never part of a production build path. */
export interface DemoChain extends Chain {
    /**
     * Put `sats` at `address` as one coin. `txid`/`outIdx`: the coin is that output of that transaction (several
     * gifts funded by ONE transaction, as a wallet sends one request); otherwise a transaction of its own. `final`
     * defaults to true; `token: true` makes it a token coin.
     */
    fund(address: string, sats: bigint, opts?: { final?: boolean; token?: boolean; tokenInfo?: CoinToken; tx?: TxDetail; height?: number; txid?: string; outIdx?: number }): void;
    /** Say what a token calls itself. */
    describe(tokenId: string, meta: TokenMeta): void;
    /** Make `script` (lowercase hex) a holder of the token, or take it away again (`false`). */
    grant(tokenId: string, script: string, holds?: boolean): void;
    /**
     * Empty the address as if someone else took the package. `to`: the scripts (lowercase hex) it went to, the XEC
     * shared out evenly (default: one stranger's wallet); two or more make a take the board cannot be sure of.
     * `token`: the token coins go too, to the first of them. `at`: when, unix seconds (default: now).
     */
    steal(address: string, opts?: { to?: readonly string[]; token?: boolean; at?: number }): void;
    /** Make the next broadcast end as given. Default: `final` after `delayMs` (default 1200). */
    nextVerdict(v: Verdict, delayMs?: number): void;
    /**
     * Set the chain's clock: the time stamps of the newest blocks, oldest first (eleven or more; the newest eleven
     * count), and the height of the newest. They need not rise: a real chain's do not always.
     */
    setClock(times: readonly number[], height?: number): void;
    /** Add one block stamped `time` (unix seconds; default: one second after the newest). Tells whoever listens for blocks. */
    mine(time?: number): void;
    chainTime(): Promise<ChainTime>;
    onBlock(onBlock: () => void): () => void;
    /** The coins at each address, in the order asked (`ManyReader`, what a big link's take reads with). */
    readMany(addresses: readonly string[]): Promise<readonly (readonly Coin[])[]>;
}

interface Box {
    coins: Coin[];
    /** Ever received anything: tells `taken` from `empty`. */
    touched: boolean;
    takenAt?: number;
    /** Where it went, when one take emptied it at once (the chronik adapter's rule). */
    takenBy?: TakenBy;
}

interface TxRecord {
    status: 'pending' | 'final' | 'invalid';
    /** Coins this tx created, so an invalidation can remove them again. */
    created: { address: string; outpoint: string }[];
    /** Outpoints this tx spent. */
    spent: string[];
    waiters: (() => void)[];
}

/** The pretend txid of "someone else". */
const THIEF = 'f'.repeat(64);

const now = (): number => Math.floor(Date.now() / 1000);

/** Under this a lock time is a block height; from it up, unix seconds (the network's own rule). */
const LOCKTIME_THRESHOLD = 500_000_000;
const SEQUENCE_FINAL = 0xffffffff;
/** The chain's clock is the median of this many block times. */
const CLOCK_BLOCKS = 11;

/** The time a lock script holds its coin until, when `redeem` is exactly `<4-byte time> CHECKLOCKTIMEVERIFY DROP <33-byte key> CHECKSIG`; null otherwise. */
function lockTimeOf(redeem: Uint8Array): number | null {
    if (redeem.length !== 42 || redeem[0] !== 4 || redeem[5] !== 0xb1 || redeem[6] !== 0x75 || redeem[7] !== 33 || redeem[41] !== 0xac) return null;
    return redeem[1]! + redeem[2]! * 0x100 + redeem[3]! * 0x10000 + redeem[4]! * 0x1000000;
}

/** The last push of an unlocking script made of plain pushes (each under 76 bytes); null for anything else. */
function lastPush(script: Uint8Array): Uint8Array | null {
    let last: Uint8Array | null = null;
    for (let i = 0; i < script.length; ) {
        const n = script[i]!;
        if (n < 1 || n > 75 || i + 1 + n > script.length) return null;
        last = script.subarray(i + 1, i + 1 + n);
        i += 1 + n;
    }
    return last;
}

/**
 * `createDemoChain({ delayMs })`: `delayMs` is the default time from a
 * broadcast to its verdict (1200 ms), short in tests.
 */
export function createDemoChain(opts: { delayMs?: number } = {}): DemoChain {
    const defaultDelay = opts.delayMs ?? 1200;
    const boxes = new Map<string, Box>();
    /** outpoint `txid:outIdx` -> address holding it, for every unspent coin. */
    const utxoOwner = new Map<string, string>();
    const txs = new Map<string, TxRecord>();
    const watchers = new Map<string, Set<(txid?: string) => void>>();
    const queued: { v: Verdict; delayMs: number }[] = [];
    let fundCounter = 0;
    const details = new Map<string, TxDetail>();
    // Someone else's spend pays someone else.
    details.set(THIEF, { inputs: [], outputs: [{ sats: 0n, script: `76a914${'ee'.repeat(20)}88ac` }] });
    /** What was ever paid into an address, newest first: it outlives the coins. */
    const pasts = new Map<string, TxDetail[]>();
    const held = new Map<string, Set<string>>();
    /** Addresses something was ever spent from. */
    const spentFrom = new Set<string>();
    const scriptOf = (address: string): string => {
        try {
            return [...Address.fromCashAddress(address).toScript().bytecode].map(b => b.toString(16).padStart(2, '0')).join('');
        } catch {
            return '';
        }
    };
    // The clock: eleven blocks ten minutes apart, the newest stamped now. Tests and stills set their own.
    let tipHeight = 900_000;
    let blockTimes: number[] = Array.from({ length: CLOCK_BLOCKS }, (_, i) => now() - (CLOCK_BLOCKS - 1 - i) * 600);
    const blockListeners = new Set<() => void>();
    const tellBlock = (): void => {
        for (const fn of [...blockListeners]) {
            setTimeout(() => {
                if (blockListeners.has(fn)) fn();
            }, 0);
        }
    };
    /** The median of the newest eleven block times: what a lock time is held against. */
    const medianTime = (): number => [...blockTimes.slice(-CLOCK_BLOCKS)].sort((a, b) => a - b)[Math.floor(CLOCK_BLOCKS / 2)]!;
    /**
     * Why the network would not take this transaction yet or at all, as far as lock times go; null when it would.
     * The node's own two rules: a transaction with a lock time and an input that is not final is taken only once
     * the lock time is under the median time (or the next height); and a coin behind a lock script is spent only by
     * a transaction whose lock time is at least the script's, of the same kind, through an input that is not final.
     */
    const lockRefusal = (tx: Tx): ChainError | null => {
        const final = (i: (typeof tx.inputs)[number]): boolean => (i.sequence ?? SEQUENCE_FINAL) === SEQUENCE_FINAL;
        for (const [n, i] of tx.inputs.entries()) {
            const owner = utxoOwner.get(outpointsOf(tx)[n]!);
            if (owner === undefined || !owner.startsWith('ecash:p')) continue;
            const redeem = i.script === undefined ? null : lastPush(i.script.bytecode);
            let hash: string;
            try {
                hash = Address.fromCashAddress(owner).hash;
            } catch {
                continue;
            }
            if (redeem === null || toHex(shaRmd160(redeem)) !== hash) return new ChainError('rejected', 'mandatory-script-verify-flag-failed (Script evaluated without error but finished with a false/empty top stack element)');
            const until = lockTimeOf(redeem);
            // A script this pretend chain cannot read is not judged.
            if (until === null) continue;
            if (until < LOCKTIME_THRESHOLD !== tx.locktime < LOCKTIME_THRESHOLD || until > tx.locktime || final(i)) return new ChainError('rejected', 'mandatory-script-verify-flag-failed (Locktime requirement not satisfied)');
        }
        if (tx.locktime === 0 || tx.inputs.every(final)) return null;
        const limit = tx.locktime < LOCKTIME_THRESHOLD ? tipHeight + 1 : medianTime();
        return tx.locktime < limit ? null : new ChainError('early', 'bad-txns-nonfinal, non-final transaction');
    };
    const metas = new Map<string, TokenMeta>();
    const TYPE: Record<string, number> = { alp: 0, slp: 1, nft: 65 };
    const coinAt = (outpoint: string): Coin | undefined => {
        const owner = utxoOwner.get(outpoint);
        return owner === undefined ? undefined : box(owner).coins.find(c => `${c.txid}:${c.outIdx}` === outpoint);
    };
    const outpointsOf = (tx: Tx): string[] => tx.inputs.map(i => `${typeof i.prevOut.txid === 'string' ? i.prevOut.txid : toHexRev(i.prevOut.txid)}:${i.prevOut.outIdx}`);
    /**
     * What the transaction does to tokens, by the rule that matters here: a
     * token coin spent without a SEND naming its token and carrying every
     * atom on is burned. Null when it spends no token coin at all.
     */
    const colour = (tx: Tx): (TokenVerdict & { kind?: CoinToken['kind'] }) | null => {
        const ins = outpointsOf(tx)
            .map(coinAt)
            .filter((c): c is Coin => c !== undefined && c.token);
        if (ins.length === 0) return null;
        let send: { type: number; tokenId: string; amounts: bigint[] } | null = null;
        try {
            const script = tx.outputs[0]!.script;
            const pushes = parseEmppScript(script);
            if (pushes !== undefined) {
                const d = pushes.map(x => parseAlp(x)).filter(x => x !== undefined);
                if (d.length === 1 && d[0]!.txType === 'SEND') send = { type: d[0]!.tokenType, tokenId: d[0]!.tokenId, amounts: d[0]!.sendAtomsArray };
            } else {
                const d = parseSlp(script);
                if (d !== undefined && d.txType === 'SEND') send = { type: d.tokenType, tokenId: d.tokenId, amounts: d.sendAtomsArray };
            }
        } catch {
            send = null;
        }
        const total = ins.reduce((s, c) => s + (c.tokenInfo?.atoms ?? 0n), 0n);
        const kind = ins[0]!.tokenInfo?.kind;
        const clean =
            send !== null &&
            ins.every(c => c.tokenInfo !== undefined && c.tokenInfo.tokenId === send!.tokenId && !c.tokenInfo.baton && c.tokenInfo.kind === kind && TYPE[c.tokenInfo.kind] === send!.type) &&
            send.amounts.reduce((s, a) => s + a, 0n) === total &&
            send.amounts.length < tx.outputs.length;
        return {
            normal: clean,
            failedParsings: send === null ? 1 : 0,
            entries: [{ tokenId: send?.tokenId ?? '', send: send !== null, clean }],
            outputs: tx.outputs.map((_, i) => (clean && i >= 1 && i <= send!.amounts.length ? { tokenId: send!.tokenId, atoms: send!.amounts[i - 1]!, baton: false } : null)),
            ...(kind === undefined ? {} : { kind }),
        };
    };

    const key = (a: string): string => {
        const s = a.trim().toLowerCase();
        return s.includes(':') ? s : `ecash:${s}`;
    };
    const box = (a: string): Box => {
        const k = key(a);
        let b = boxes.get(k);
        if (!b) {
            b = { coins: [], touched: false };
            boxes.set(k, b);
        }
        return b;
    };
    /** `txid`: the transaction that did it, when the demo knows one whose detail says so (else: read everything). */
    const notify = (a: string, txid?: string): void => {
        const set = watchers.get(key(a));
        if (!set) return;
        for (const fn of [...set]) {
            setTimeout(() => {
                if (set.has(fn)) fn(txid);
            }, 0);
        }
    };
    const addCoin = (address: string, coin: Coin): void => {
        const b = box(address);
        b.coins.push(coin);
        b.touched = true;
        delete b.takenAt;
        delete b.takenBy;
        utxoOwner.set(`${coin.txid}:${coin.outIdx}`, key(address));
    };
    /** outpoint -> txid that spent it (THIEF for someone else's spend). */
    const spentBy = new Map<string, string>();
    /** Pending settles that watch their outpoints. */
    const spendChecks = new Set<() => void>();
    const removeCoin = (outpoint: string, by: string): void => {
        const owner = utxoOwner.get(outpoint);
        if (owner === undefined) return;
        utxoOwner.delete(outpoint);
        spentBy.set(outpoint, by);
        for (const c of [...spendChecks]) c();
        const b = box(owner);
        b.coins = b.coins.filter(c => `${c.txid}:${c.outIdx}` !== outpoint);
        if (!b.coins.some(c => !c.token)) b.takenAt = now();
        // Someone else's spend has no detail that names the coins it spent: news of anything.
        notify(owner, by === THIEF ? undefined : by);
    };
    /** Put a transaction in the history of every address it touched, newest first (`past`). */
    const remember = (tx: TxDetail, addresses: readonly string[]): void => {
        for (const a of new Set(addresses.map(key))) {
            const had = pasts.get(a) ?? [];
            // One payment of several coins to the same address is one transaction of its history.
            if (tx.txid !== undefined && had.some(t => t.txid === tx.txid)) continue;
            pasts.set(a, [tx, ...had]);
        }
    };
    /**
     * Where a take that emptied `address` went, as chronik reads it: the address's first spend, nothing left there, and
     * every coin it spent made by ONE transaction (`makers`), so the history is that payment and this take.
     */
    const noteTaken = (address: string, tx: TxDetail, first: boolean, makers: number): void => {
        const b = box(address);
        const by = first && makers === 1 && b.coins.length === 0 ? takenByOf(tx, new Set([scriptOf(address)])) : undefined;
        if (by === undefined) delete b.takenBy;
        else b.takenBy = by;
    };
    let stealCounter = 0;
    const emptyBox = (address: string, o: { to?: readonly string[]; token?: boolean; at?: number } = {}): void => {
        const b = box(address);
        const first = !spentFrom.has(key(address));
        spentFrom.add(key(address));
        const own = scriptOf(address);
        const going = b.coins.filter(c => !c.token || o.token === true);
        const xec = going.filter(c => !c.token).reduce((s, c) => s + c.sats, 0n);
        const tokens = going.filter(c => c.token);
        const to = o.to !== undefined && o.to.length > 0 ? o.to : [`76a914${'ee'.repeat(20)}88ac`];
        // A pretend fee, and the rest shared out: the first script gets what does not divide evenly.
        const spare = xec > 300n ? xec - 300n : 0n;
        const each = spare / BigInt(to.length);
        const outputs: { sats: bigint; script: string; token?: CoinToken }[] = [];
        const tk = tokens[0]?.tokenInfo;
        if (tk !== undefined) {
            outputs.push({ sats: 0n, script: '6a50' });
            outputs.push({ sats: tokens.reduce((s, c) => s + c.sats, 0n), script: to[0]!, token: { ...tk, atoms: tokens.reduce((s, c) => s + (c.tokenInfo?.atoms ?? 0n), 0n) } });
        }
        to.forEach((script, i) => outputs.push({ sats: each + (i === 0 ? spare - each * BigInt(to.length) : 0n), script }));
        for (const c of going) removeCoin(`${c.txid}:${c.outIdx}`, THIEF);
        b.takenAt = o.at ?? now();
        // Nothing moved, nothing to remember: an empty box stolen again.
        if (going.length > 0) {
            const tx: TxDetail = { txid: toHexRev(sha256d(strToBytes(`demo-steal-${stealCounter++}`))), inputs: going.map(() => own), prevOuts: going.map(c => ({ txid: c.txid, outIdx: c.outIdx })), outputs, time: o.at ?? now() };
            remember(tx, [address]);
            noteTaken(address, tx, first, new Set(going.map(c => c.txid)).size);
        }
        notify(address);
    };
    const settleTx = (txid: string, status: 'final' | 'invalid'): void => {
        const rec = txs.get(txid);
        if (!rec || rec.status !== 'pending') return;
        rec.status = status;
        // An invalidated sweep lost to someone else's spend of the same coins.
        if (status === 'invalid') for (const op of rec.spent) spentBy.set(op, THIEF);
        for (const { address, outpoint } of rec.created) {
            if (status === 'invalid') {
                removeCoin(outpoint, THIEF);
            } else {
                const b = box(address);
                b.coins = b.coins.map(c => (`${c.txid}:${c.outIdx}` === outpoint ? { ...c, final: true } : c));
                notify(address, txid);
            }
        }
        for (const w of rec.waiters.splice(0)) w();
    };

    const chain: DemoChain = {
        fund(address, sats, o = {}) {
            if (sats <= 0n) throw new Error('Funding must be positive');
            const txid = o.txid ?? toHexRev(sha256d(strToBytes(`demo-fund-${fundCounter++}`)));
            const own = scriptOf(address);
            // The coin is the output of the given transaction that pays it, when one does (a stamped funding): so a
            // take's inputs name outputs its history holds (`receivers.ts` follows them).
            const paying = o.tx?.outputs.findIndex(x => x.script === own && x.sats === sats) ?? -1;
            const outIdx = o.outIdx ?? (paying >= 0 ? paying : 0);
            addCoin(address, { txid, outIdx, sats, token: o.token ?? o.tokenInfo !== undefined, final: o.final ?? true, ...(o.tokenInfo === undefined ? {} : { tokenInfo: o.tokenInfo }), ...(o.height === undefined ? {} : { height: o.height }) });
            // What the funding transaction looked like, when the caller says (a stamped funding, for instance).
            // Its txid and time ride along unless the caller gave a whole transaction of its own. The output's script
            // stays unsaid, as ever: a page then reads every place on news of it (what the tests of narrow reads expect).
            // Paid a day ago unless the caller says: a demo's takes (`steal` with `at`) come after their funding.
            const paid = now() - 86_400;
            details.set(txid, o.tx === undefined ? { txid, inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: [{ sats, script: '' }], time: paid } : { ...o.tx, txid: o.tx.txid ?? txid, time: o.tx.time ?? paid });
            // The history names the coin's output where the detail above does not (a real node always does): what
            // the receivers' board reads to know what the giver put in. The detail keeps its silence, which makes a
            // page read every place on news of it.
            const k = key(address);
            const coinOut = { sats, script: own, ...(o.tokenInfo === undefined ? {} : { token: o.tokenInfo }) };
            /** The outputs with the coin's own at its index (an output the demo never said stays unnamed and empty). */
            const put = (outs: TxDetail['outputs']): TxDetail['outputs'] => {
                const all = [...outs];
                while (all.length <= outIdx) all.push({ sats: 0n, script: '' });
                all[outIdx] = coinOut;
                return all;
            };
            const had = pasts.get(k) ?? [];
            const same = had.findIndex(t => t.txid === txid);
            if (same >= 0) had[same] = { ...had[same]!, outputs: put(had[same]!.outputs) };
            else pasts.set(k, [{ ...details.get(txid)!, outputs: put(details.get(txid)!.outputs) }, ...had]);
            notify(address, txid);
        },

        grant(tokenId, script, holds = true) {
            const set = held.get(tokenId) ?? new Set<string>();
            if (holds) set.add(script.toLowerCase());
            else set.delete(script.toLowerCase());
            held.set(tokenId, set);
        },

        async holders(tokenId): Promise<readonly string[]> {
            return [...(held.get(tokenId) ?? [])];
        },

        describe(tokenId, meta) {
            metas.set(tokenId, meta);
        },

        async everSpent(address): Promise<boolean> {
            return spentFrom.has(key(address));
        },

        async tokenMeta(tokenId): Promise<TokenMeta | null> {
            return metas.get(tokenId) ?? null;
        },

        async validate(rawTx): Promise<TokenVerdict> {
            let tx: Tx;
            try {
                tx = Tx.deser(rawTx);
            } catch {
                throw new ChainError('rejected', 'Not a transaction');
            }
            return colour(tx) ?? { normal: false, failedParsings: 0, entries: [], outputs: tx.outputs.map(() => null) };
        },

        steal(address, o) {
            emptyBox(address, o);
        },

        nextVerdict(v, delayMs) {
            queued.push({ v, delayMs: delayMs ?? defaultDelay });
        },

        setClock(times, height) {
            if (!Array.isArray(times) || times.length < CLOCK_BLOCKS || times.some(t => !Number.isSafeInteger(t) || t <= 0)) throw new Error('A clock is eleven block times or more');
            blockTimes = [...times];
            if (height !== undefined) tipHeight = height;
            tellBlock();
        },

        mine(time) {
            blockTimes.push(time ?? blockTimes[blockTimes.length - 1]! + 1);
            tipHeight++;
            tellBlock();
        },

        async chainTime(): Promise<ChainTime> {
            const times = blockTimes.slice(-CLOCK_BLOCKS);
            return { height: tipHeight, time: times[CLOCK_BLOCKS - 1]!, times };
        },

        onBlock(fn) {
            // Wrapped, so that the same callback given twice is two subscriptions.
            const sub = (): void => fn();
            blockListeners.add(sub);
            return () => {
                blockListeners.delete(sub);
            };
        },

        async read(address): Promise<PackageState> {
            const b = boxes.get(key(address));
            if (!b || !b.touched) {
                return { kind: 'empty', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
            }
            const coins = b.coins.map(c => ({ ...c }));
            // Same rule as chronik: no XEC coin left means taken, token dust or not.
            if (!coins.some(c => !c.token)) {
                const state: PackageState = { kind: 'taken', coins, xecSats: 0n, hasToken: coins.length > 0, allFinal: true, ...(b.takenBy === undefined ? {} : { takenBy: b.takenBy }) };
                return b.takenAt === undefined ? state : { ...state, takenAt: b.takenAt };
            }
            return {
                kind: 'funded',
                coins,
                xecSats: coins.filter(c => !c.token).reduce((s, c) => s + c.sats, 0n),
                hasToken: coins.some(c => c.token),
                allFinal: coins.filter(c => !c.token).every(c => c.final),
            };
        },

        async broadcast(rawTx): Promise<string> {
            let tx: Tx;
            try {
                tx = Tx.deser(rawTx);
            } catch {
                throw new ChainError('rejected', 'Not a transaction');
            }
            const txid = tx.txid();
            const spent = outpointsOf(tx);
            // Like the real node: a transaction that would burn a token is refused, not sent.
            const tokens = colour(tx);
            if (tokens !== null && !tokens.normal) throw new ChainError('rejected', 'The transaction would burn a token');
            // Like the real node: a timed gift cannot be moved before the chain's clock has passed its time. Asked
            // before the planned verdict is used up: a refusal for being early leaves the plan for the next try.
            const refusal = lockRefusal(tx);
            if (refusal !== null) throw refusal;
            const plan = queued.shift() ?? { v: 'final' as Verdict, delayMs: defaultDelay };
            if (plan.v === 'conflict') {
                // Someone else got there first: their spend empties the package.
                for (const op of spent) removeCoin(op, THIEF);
                throw new ChainError('conflict', 'Coins already spent');
            }
            if (plan.v === 'missing-parent') throw new ChainError('conflict', 'Missing inputs');
            if (spent.length === 0 || spent.some(op => !utxoOwner.has(op))) {
                throw new ChainError('conflict', 'Coins already spent');
            }
            const owners = spent.map(op => utxoOwner.get(op) ?? '');
            const firsts = new Set(owners.filter(a => a !== '' && !spentFrom.has(a)));
            for (const a of owners) if (a !== '') spentFrom.add(a);
            const detail: TxDetail = {
                txid,
                inputs: owners.map(scriptOf),
                prevOuts: spent.map(op => ({ txid: op.slice(0, op.indexOf(':')), outIdx: Number(op.slice(op.indexOf(':') + 1)) })),
                unlocks: tx.inputs.map(i => (i.script === undefined ? '' : toHex(i.script.bytecode))),
                outputs: tx.outputs.map((o, i) => {
                    const carried = tokens?.outputs[i] ?? null;
                    const token: CoinToken | undefined = carried === null || tokens?.kind === undefined ? undefined : { tokenId: carried.tokenId, kind: tokens.kind, atoms: carried.atoms, baton: false };
                    return { sats: o.sats, script: [...o.script.bytecode].map(b => b.toString(16).padStart(2, '0')).join(''), ...(token === undefined ? {} : { token }) };
                }),
                time: now(),
            };
            details.set(txid, detail);
            for (const op of spent) removeCoin(op, txid);
            const touched = owners.filter(a => a !== '');
            for (const a of new Set(touched)) noteTaken(a, detail, firsts.has(a), new Set(spent.filter((_, n) => owners[n] === a).map(op => op.slice(0, op.indexOf(':')))).size);
            const rec: TxRecord = { status: 'pending', created: [], spent, waiters: [] };
            txs.set(txid, rec);
            tx.outputs.forEach((o, outIdx) => {
                let address: string;
                try {
                    address = Address.fromScript(o.script).toString();
                } catch {
                    return; // OP_RETURN or a script with no address
                }
                const carried = tokens?.outputs[outIdx] ?? null;
                const tokenInfo: CoinToken | undefined = carried === null || tokens?.kind === undefined ? undefined : { tokenId: carried.tokenId, kind: tokens.kind, atoms: carried.atoms, baton: false };
                addCoin(address, { txid, outIdx, sats: o.sats, token: tokenInfo !== undefined, final: false, ...(tokenInfo === undefined ? {} : { tokenInfo }) });
                touched.push(address);
                rec.created.push({ address: key(address), outpoint: `${txid}:${outIdx}` });
                notify(address, txid);
            });
            remember(detail, touched);
            if (plan.v === 'final' || plan.v === 'invalid' || plan.v === 'offline-after-send') {
                const status = plan.v === 'invalid' ? 'invalid' : 'final';
                setTimeout(() => settleTx(txid, status), plan.delayMs);
            }
            if (plan.v === 'offline-after-send') throw new ChainError('offline', 'No node could be reached');
            return txid;
        },

        settle(txid, _address, o = {}): Promise<Settlement> {
            const timeoutMs = o.timeoutMs ?? 60000;
            return new Promise(resolve => {
                const rec = txs.get(txid);
                if (rec && rec.status !== 'pending') return resolve(rec.status);
                // One of our coins spent by a different tx: the race is lost.
                const lostRace = (): boolean =>
                    (o.outpoints ?? []).some(op => {
                        const by = spentBy.get(`${op.txid}:${op.outIdx}`);
                        return by !== undefined && by !== txid;
                    });
                if (lostRace()) return resolve('invalid');
                let done = false;
                const check = (): void => {
                    if (done || !lostRace()) return;
                    done = true;
                    clearTimeout(timer);
                    spendChecks.delete(check);
                    resolve('invalid');
                };
                spendChecks.add(check);
                const timer = setTimeout(() => {
                    done = true;
                    spendChecks.delete(check);
                    resolve('unknown');
                }, timeoutMs);
                rec?.waiters.push(() => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    spendChecks.delete(check);
                    resolve(rec.status === 'pending' ? 'unknown' : rec.status);
                });
            });
        },

        async readMany(addresses): Promise<readonly (readonly Coin[])[]> {
            return addresses.map(a => (boxes.get(key(a))?.coins ?? []).map(c => ({ ...c })));
        },

        async past(address): Promise<readonly TxDetail[]> {
            return pasts.get(key(address)) ?? [];
        },

        async detail(txid): Promise<TxDetail | null> {
            return details.get(txid) ?? null;
        },

        async spender(outpoints, ours): Promise<string | null> {
            // Someone else's spend (THIEF) is final at once; a sweep of this chain is final once it settled so.
            if (txs.get(ours)?.status === 'final') return null;
            for (const op of outpoints) {
                const by = spentBy.get(`${op.txid}:${op.outIdx}`);
                if (by === undefined || by === ours) continue;
                if (by === THIEF || txs.get(by)?.status === 'final') return by;
            }
            return null;
        },

        async lookup(txid): Promise<TxLookup> {
            const rec = txs.get(txid);
            if (!rec || rec.status === 'invalid') return 'absent';
            return rec.status === 'final' ? 'final' : 'seen';
        },

        watch(address, onChange) {
            // One call for all the addresses given; the callback says only that something happened at one of them.
            const list = typeof address === 'string' ? [address] : [...address];
            if (list.length === 0) throw new ChainError('rejected', 'Nothing to watch');
            const mine: Set<(txid?: string) => void>[] = [];
            // Wrap so the same callback watched twice gets two subscriptions.
            const fn = (txid?: string): void => (txid === undefined ? onChange() : onChange(false, { txids: [txid] }));
            for (const a of list) {
                const k = key(a);
                let set = watchers.get(k);
                if (!set) {
                    set = new Set();
                    watchers.set(k, set);
                }
                set.add(fn);
                mine.push(set);
            }
            return () => {
                for (const set of mine) set.delete(fn);
            };
        },
    };
    return chain;
}
