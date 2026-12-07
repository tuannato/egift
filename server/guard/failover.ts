/**
 * One chain out of several nodes, so that the guard does not stop when the node it asks first is down.
 *
 * The page asks a list of chronik nodes and moves on when one does not answer (`CHRONIK_HOSTS`). The guard must
 * ask the same list the same way: were it tied to one node, that node going down would leave every guarded link
 * answering "busy" while the page itself still worked. An adapter makes one `Chain` per node and hands them here
 * in the page's order.
 *
 * A node that says 'unknown', throws, or does not answer within `eachMs` is left for the next one; the node that
 * answered is asked first from then on, so a dead first node costs one wait and not one per call. But not for good:
 * the list's order is the page's own (its preferred node first), and a node further down may be slower. So
 * `homeMs` after the guard moved away from the head of the list it starts there again; a head that is still down
 * then costs one wait in that span and no more. A whole call never takes longer than `totalMs`, which the adapter keeps under the guard's own patience for the chain: within
 * it, as many nodes are tried as fit. When none answered the call says 'unknown', as one node would: an error is
 * never "empty".
 *
 * A transaction a node does not have also reads 'unknown', so the next node is asked for it too; that is wanted,
 * since a node that is behind is no word on a payment.
 *
 * A second word (`doubt`). The adapter may name the answers about a place that one node alone is not believed
 * for: the hosted guard names those that read as "no gift here", since such a reading is told to a holder as
 * gone and to a giver as not paid. An answer so named is asked of one more node, the next of the list that
 * answers, inside the same `totalMs`. When that node's answer is named too, the first is given; when it is not,
 * or no other node answered in time, the call says 'unknown'. With one node alone such an answer is therefore
 * always 'unknown'. Two nodes that differ change nothing in which node is asked first: neither is known to be
 * the one that is right.
 */
import type { Chain, Place } from './ports';

/** How long one node is waited for, and one whole call, when the adapter says nothing: two nodes fit in a call. */
export const EACH_MS = 1200;
export const TOTAL_MS = 2600;
/** How long the guard stays away from the first node of the list before it tries it again: about a minute. */
export const HOME_MS = 60_000;

/** What a fail-over keeps between calls: the node asked first, and when that stopped being the head of the list. Plain data. */
export interface FailoverMemory {
    first: number;
    awaySince: number;
}

/** A memory that starts at the head of the list. */
export const failoverMemory = (): FailoverMemory => ({ first: 0, awaySince: 0 });

export interface FailoverOptions {
    readonly eachMs?: number;
    readonly totalMs?: number;
    readonly homeMs?: number;
    /** The time in milliseconds; a test brings its own. */
    readonly now?: () => number;
    /**
     * Where the node asked first is kept. An adapter that joins the nodes anew for every request gives every
     * join the same one, so that what one request learned of the nodes serves the next. Its own when left out.
     */
    readonly memory?: FailoverMemory;
    /** Whether a place's answer needs a second node's word before it is believed. No answer does when left out. */
    readonly doubt?: (place: Place) => boolean;
    /**
     * Whether a node may still be asked. Once it says no, the call ends with 'unknown' and no node is thought
     * the worse of: the adapter says so when the request has asked all it may. Always yes when left out.
     */
    readonly open?: () => boolean;
}

const UNKNOWN = 'unknown' as const;

/** `ask`, or 'unknown' once `ms` have gone by or it threw. The late answer of a node given up on is dropped. */
function within<T>(ms: number, ask: () => Promise<T | 'unknown'>): Promise<T | 'unknown'> {
    return new Promise(done => {
        const timer = setTimeout(() => done(UNKNOWN), ms);
        let asked: Promise<T | 'unknown'>;
        try {
            asked = ask();
        } catch {
            clearTimeout(timer);
            done(UNKNOWN);
            return;
        }
        asked.then(
            v => {
                clearTimeout(timer);
                done(v);
            },
            () => {
                clearTimeout(timer);
                done(UNKNOWN);
            },
        );
    });
}

/** The nodes as one chain. With no node at all it answers 'unknown' to everything. */
export function failover(nodes: readonly Chain[], options: FailoverOptions = {}): Chain {
    const eachMs = options.eachMs ?? EACH_MS;
    const totalMs = options.totalMs ?? TOTAL_MS;
    const now = options.now ?? (() => Date.now());
    const homeMs = options.homeMs ?? HOME_MS;
    /** The node asked first: the one that answered last. And when that stopped being the head of the list. */
    const memory = options.memory ?? failoverMemory();
    const open = options.open ?? (() => true);
    const doubt = options.doubt;
    const startAt = (at: number): void => {
        if (memory.first === 0 && at !== 0) memory.awaySince = now();
        memory.first = at;
    };

    async function ask<T>(one: (node: Chain) => Promise<T | 'unknown'>, doubted?: (said: T) => boolean): Promise<T | 'unknown'> {
        // Back to the head of the list once it has been left alone for long enough.
        if (memory.first !== 0 && now() - memory.awaySince >= homeMs) memory.first = 0;
        const end = now() + totalMs;
        const from = memory.first;
        /** An answer that waits for a second node's word. */
        let held: { said: T } | null = null;
        for (let step = 0; step < nodes.length; step++) {
            const left = end - now();
            if (left <= 0 || !open()) break;
            const at = (from + step) % nodes.length;
            const said = await within(Math.min(eachMs, left), () => one(nodes[at]!));
            if (said === UNKNOWN) {
                // Nobody answered here: the next call starts one further on, so a list whose first nodes are all
                // down is walked across calls and not only within one. A node that was only asked for a second
                // word changes nothing.
                if (held === null && memory.first === at) startAt((at + 1) % nodes.length);
                continue;
            }
            if (held !== null) return doubted!(said) ? held.said : UNKNOWN;
            startAt(at);
            if (doubted === undefined || !doubted(said)) return said;
            held = { said };
        }
        return UNKNOWN;
    }

    return {
        at: pkh => ask(node => node.at(pkh), doubt),
        spentOf: txid => ask(node => node.spentOf(txid)),
    };
}
