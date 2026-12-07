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
 * gone and to a giver as not paid. With `doubt` given, a place is asked of TWO nodes at the same time from the
 * start, the node asked first and the one after it, so that the second word costs no time of its own:
 *  - An answer that is not named (a gift is there) is given at once, from whichever node says it first, as it
 *    always was taken from one node; what the other node says or would have said is not waited for.
 *  - A named answer is given only when two nodes have each given one. While one has, the other is waited for;
 *    when the other does not answer, the next node of the list is asked in its place, one at a time, so that
 *    never more than two are being asked, until a second word comes or `totalMs` is over.
 *  - With one node alone, no second word in time, or no more nodes that may be asked, a named answer is
 *    'unknown': it is never given on one word.
 * Each of the two is waited for `pairMs`, longer than the `eachMs` of a node asked alone: the two wait side by
 * side, so a node that is slow to be reached can still give the second word, and what is left of `totalMs`
 * after it is for a node asked in its place.
 *
 * Which node is asked first changes there as it does elsewhere, only when that node did not answer: it is then
 * the first node that gave an answer in the call, or else the next one that has not failed. A node that was
 * only slower than its neighbour stays where it is.
 */
import type { Chain, Place } from './ports';

/** How long one node is waited for, and one whole call, when the adapter says nothing: two nodes fit in a call. */
export const EACH_MS = 1200;
export const TOTAL_MS = 2600;
/**
 * How long each of the two nodes asked together about a place is waited for. Two that wait side by side take
 * the time of the slower one, not of both, so each may have most of the call; what is left of it serves one
 * node asked in the place of one that did not answer.
 */
export const PAIR_MS = 2000;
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
    /** How long each of two nodes asked together is waited for (PAIR_MS when left out; never more than the call). */
    readonly pairMs?: number;
    /** The time in milliseconds; a test brings its own. */
    readonly now?: () => number;
    /** How a wait is ended: runs `fn` once in `ms` unless what it returns was called first. The platform's timer when left out. */
    readonly after?: (ms: number, fn: () => void) => () => void;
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

const platformAfter = (ms: number, fn: () => void): (() => void) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
};

/** The nodes as one chain. With no node at all it answers 'unknown' to everything. */
export function failover(nodes: readonly Chain[], options: FailoverOptions = {}): Chain {
    const eachMs = options.eachMs ?? EACH_MS;
    const totalMs = options.totalMs ?? TOTAL_MS;
    const pairMs = options.pairMs ?? PAIR_MS;
    const now = options.now ?? (() => Date.now());
    const after = options.after ?? platformAfter;
    const homeMs = options.homeMs ?? HOME_MS;

    /** `ask`, or 'unknown' once `ms` have gone by or it threw. The late answer of a node given up on is dropped. */
    function within<T>(ms: number, ask: () => Promise<T | 'unknown'>): Promise<T | 'unknown'> {
        return new Promise(done => {
            const stop = after(ms, () => done(UNKNOWN));
            let asked: Promise<T | 'unknown'>;
            try {
                asked = ask();
            } catch {
                stop();
                done(UNKNOWN);
                return;
            }
            asked.then(
                v => {
                    stop();
                    done(v);
                },
                () => {
                    stop();
                    done(UNKNOWN);
                },
            );
        });
    }

    /** The node asked first: the one that answered last. And when that stopped being the head of the list. */
    const memory = options.memory ?? failoverMemory();
    const open = options.open ?? (() => true);
    const doubt = options.doubt;
    const startAt = (at: number): void => {
        if (memory.first === 0 && at !== 0) memory.awaySince = now();
        memory.first = at;
    };

    /** Back to the head of the list once it has been left alone for long enough. */
    const home = (): void => {
        if (memory.first !== 0 && now() - memory.awaySince >= homeMs) memory.first = 0;
    };

    /** One node at a time: the answer of the first that gives one. */
    async function ask<T>(one: (node: Chain) => Promise<T | 'unknown'>): Promise<T | 'unknown'> {
        home();
        const end = now() + totalMs;
        const from = memory.first;
        for (let step = 0; step < nodes.length; step++) {
            const left = end - now();
            if (left <= 0 || !open()) break;
            const at = (from + step) % nodes.length;
            const said = await within(Math.min(eachMs, left), () => one(nodes[at]!));
            if (said !== UNKNOWN) {
                startAt(at);
                return said;
            }
            // Nobody answered here: the next call starts one further on, so a list whose first nodes are all down
            // is walked across calls and not only within one.
            if (memory.first === at) startAt((at + 1) % nodes.length);
        }
        return UNKNOWN;
    }

    /**
     * Two nodes at a time, for an answer of which some need a second word (`doubted`). An answer that needs none
     * is given as soon as any node says it. One that does is kept until a second node has said one as well, and
     * is 'unknown' when none does.
     */
    function askTwo<T>(one: (node: Chain) => Promise<T | 'unknown'>, doubted: (said: T) => boolean): Promise<T | 'unknown'> {
        home();
        const end = now() + totalMs;
        const from = memory.first;
        return new Promise(done => {
            let over = false;
            /** How many nodes were asked so far, how many of them have yet to answer, and which did not. */
            let step = 0;
            let flying = 0;
            const failed = new Set<number>();
            /** The node that gave the first answer of this call. */
            let answered: number | null = null;
            /** An answer that waits for a second node's word. */
            let held: { said: T } | null = null;
            const finish = (said: T | 'unknown'): void => {
                over = true;
                done(said);
            };
            const settle = (at: number, said: T | 'unknown'): void => {
                flying--;
                // What a node says after the call was answered changes nothing.
                if (over) return;
                if (said === UNKNOWN) {
                    failed.add(at);
                    if (memory.first === at) {
                        // The node asked first did not answer: the next call starts at one that did, or else at
                        // the next that has not failed, so that a list whose first nodes are down is walked.
                        let next = answered ?? (at + 1) % nodes.length;
                        for (let i = 0; answered === null && i < nodes.length && failed.has(next); i++) next = (next + 1) % nodes.length;
                        startAt(next);
                    }
                } else {
                    answered ??= at;
                    if (!doubted(said)) return finish(said);
                    if (held !== null) return finish(held.said);
                    held = { said };
                }
                launch();
                if (flying === 0) finish(UNKNOWN);
            };
            /** Two are asked until one has answered, and one from then on: the second word is all that is waited for. */
            const launch = (): void => {
                while (flying < (held === null ? 2 : 1) && step < nodes.length) {
                    const left = end - now();
                    if (left <= 0 || !open()) return;
                    const at = (from + step++) % nodes.length;
                    flying++;
                    void within(Math.min(pairMs, left), () => one(nodes[at]!)).then(said => settle(at, said));
                }
            };
            launch();
            if (flying === 0) finish(UNKNOWN);
        });
    }

    return {
        at: pkh => (doubt === undefined ? ask(node => node.at(pkh)) : askTwo(node => node.at(pkh), doubt)),
        spentOf: txid => ask(node => node.spentOf(txid)),
    };
}
