/**
 * One chain out of several nodes, so that the guard does not stop when the node it asks first is down or slow.
 *
 * The page asks a list of chronik nodes and moves on when one does not answer (`CHRONIK_HOSTS`). The guard must
 * ask the same list: were it tied to one node, that node going down would leave every guarded link answering
 * "busy" while the page itself still worked. An adapter makes one `Chain` per node and hands them here in the
 * page's order.
 *
 * How a call goes. The node asked first is asked alone. When it has not answered after `stepMs`, the next node
 * of the list is asked as well, and so on, one more every `stepMs`; a node that says 'unknown' or throws makes
 * the next one start at once. The first answer that is not 'unknown' is the call's answer, whichever node gave
 * it, and what the others say afterwards is dropped. A node that is slow is not given up for it: every node
 * asked keeps until the whole call is over (`totalMs`, which the adapter keeps under the guard's own patience
 * for the chain). Never more than `FLYING_MOST` nodes are being asked at once. The call says 'unknown' when its
 * time is over, when every node said 'unknown' or failed, or when the adapter lets no more be asked: an error
 * is never "empty".
 *
 * Which node is asked first. The node whose answer was taken is asked first from then on, so a dead or slow
 * first node costs one step and not one per call. A node that did not answer while it was the one asked first
 * hands that place to the next; and a call that ran out of time starts the next one at the first node it did
 * not get to, so that a list whose first nodes are all down is walked across calls and not only within one.
 * But not for good: the list's order is the page's own (its preferred node first). So `homeMs` after the guard
 * moved away from the head of the list it starts there again; a head that is still down then costs one step in
 * that span and no more.
 *
 * A transaction a node does not have also reads 'unknown', so the next node is asked for it too; that is wanted,
 * since a node that is behind is no word on a payment.
 *
 * A place is asked the same way, and the answer of the node that gave one is the answer. Every node of the list
 * checks the chain for itself, and the page believes one node about a place as well.
 */
import type { Chain } from './ports';

/**
 * How long one node is given before the next is asked beside it, and one whole call, when the adapter says nothing.
 * The step is well above what a node needs over a fresh connection, so that a reading is one question to one node
 * unless that node hangs; the call then leaves a second node two seconds for an answer of its own, and ends
 * before a third would be asked by time alone.
 */
export const STEP_MS = 2000;
export const TOTAL_MS = 4000;
/**
 * The most nodes that are being asked at one time in one call: half of the connections the platform lets one
 * request hold open, so that a request that reads two things at once still has one for each of their nodes.
 */
export const FLYING_MOST = 3;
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
    readonly stepMs?: number;
    readonly totalMs?: number;
    readonly homeMs?: number;
    /** The time in milliseconds; a test brings its own. */
    readonly now?: () => number;
    /** A wait: runs `fn` once in `ms` unless what it returns was called first. The platform's timer when left out; a test brings its own. */
    readonly after?: (ms: number, fn: () => void) => () => void;
    /**
     * Where the node asked first is kept. An adapter that joins the nodes anew for every request gives every
     * join the same one, so that what one request learned of the nodes serves the next. Its own when left out.
     */
    readonly memory?: FailoverMemory;
    /**
     * Whether a node may still be asked. Once it says no, no further node is asked, and a call that has no node
     * left to wait for ends with 'unknown': the adapter says so when the request has asked all it may. Always
     * yes when left out.
     */
    readonly open?: () => boolean;
}

const UNKNOWN = 'unknown' as const;

const platformAfter = (ms: number, fn: () => void): (() => void) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
};

/** The nodes as one chain. With no node at all it answers 'unknown' to everything. */
export function failover(nodes: readonly Chain[], options: FailoverOptions = {}): Chain {
    const stepMs = options.stepMs ?? STEP_MS;
    const totalMs = options.totalMs ?? TOTAL_MS;
    const now = options.now ?? (() => Date.now());
    const after = options.after ?? platformAfter;
    const homeMs = options.homeMs ?? HOME_MS;
    /** The node asked first: the one whose answer was taken last. And when that stopped being the head of the list. */
    const memory = options.memory ?? failoverMemory();
    const open = options.open ?? (() => true);
    const startAt = (at: number): void => {
        if (memory.first === 0 && at !== 0) memory.awaySince = now();
        memory.first = at;
    };

    function ask<T>(one: (node: Chain) => Promise<T | 'unknown'>): Promise<T | 'unknown'> {
        // Back to the head of the list once it has been left alone for long enough.
        if (memory.first !== 0 && now() - memory.awaySince >= homeMs) memory.first = 0;
        const from = memory.first;
        const end = now() + totalMs;
        return new Promise(done => {
            let over = false;
            /** How many nodes were asked so far, and how many of them have yet to answer. */
            let asked = 0;
            let flying = 0;
            let stopStep: (() => void) | null = null;
            const finish = (said: T | 'unknown'): void => {
                if (over) return;
                over = true;
                stopStep?.();
                stopAll();
                done(said);
            };
            /** One more node, when one is left, may be asked, and fewer than the most are being asked. */
            const next = (): void => {
                // None is asked at the moment the call's time is over: it could not be waited for.
                if (over || asked >= nodes.length || flying >= FLYING_MOST || now() >= end || !open()) return;
                const at = (from + asked++) % nodes.length;
                flying++;
                // The one after it follows in a step's time, counted from this one.
                stopStep?.();
                stopStep = after(stepMs, next);
                let answer: Promise<T | 'unknown'>;
                try {
                    answer = one(nodes[at]!);
                } catch {
                    answer = Promise.resolve(UNKNOWN);
                }
                answer.then(
                    said => settle(at, said),
                    () => settle(at, UNKNOWN),
                );
            };
            const settle = (at: number, said: T | 'unknown'): void => {
                flying--;
                // What a node says after the call was answered, or given up, changes nothing.
                if (over) return;
                if (said !== UNKNOWN) {
                    startAt(at);
                    return finish(said);
                }
                // Nobody answered here: the next call starts one further on, and the next node is asked now.
                if (memory.first === at) startAt((at + 1) % nodes.length);
                next();
                if (flying === 0) finish(UNKNOWN);
            };
            const stopAll = after(totalMs, () => {
                // Out of time with nodes still silent: the next call starts at the first one this call did not get to.
                if (asked < nodes.length) startAt((from + asked) % nodes.length);
                finish(UNKNOWN);
            });
            next();
            if (flying === 0) finish(UNKNOWN);
        });
    }

    return {
        at: pkh => ask(node => node.at(pkh)),
        spentOf: txid => ask(node => node.spentOf(txid)),
        // Passed through as each node reads it: a node that cannot read a transaction whole is not asked for one.
        tx: txid => ask(node => (node.tx !== undefined ? node.tx(txid) : Promise.resolve(UNKNOWN))),
    };
}
