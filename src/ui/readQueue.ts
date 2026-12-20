/*
 * The queue of the questions "Gifts sent" asks the chain (`screens/home.ts`): a few at once, however many cards the page
 * has. Two lanes. The first is the cards' own (the rows shown, a board opened): first come, first served. The later
 * lane is for what the page reads beyond its cards (the summary of every batch): one of its asks begins only when the
 * first lane is empty and no card is in the middle of its rows (`asking`), so that a card's next row, asked a moment
 * after the one before it came back, never waits behind it. A card that needs what a later ask is waiting for hurries it
 * into the first lane (`hurry`), and the asks that follow on from it (`then`); an ask under the same key made afresh
 * (a "Read again") is a later one again. Later asks that have not begun can be called off together (`callOff`): each is
 * taken out of wherever it was kept first, so that nobody is handed a refusal to ask again.
 */

export type Lane = 'first' | 'later';

export interface QueueOptions {
    /** What is asked (an address, a funding's txid): what `hurry` finds it by. */
    readonly key?: string;
    /** Take the ask out of wherever it was kept: run when it is called off, before it is refused. */
    readonly drop?: () => void;
    /** It follows on from an earlier ask under the same key (a timed gift's second place): hurried if that one was. */
    readonly then?: boolean;
}

export interface ReadQueue {
    /** Ask in turn, in the first lane unless told otherwise. */
    inTurn<T>(ask: () => Promise<T>, lane?: Lane, opts?: QueueOptions): Promise<T>;
    /** A card needs what the later asks under `key` are for: those not begun move to the first lane, and so do those that follow on from them. */
    hurry(key: string): void;
    /** A card begins a run of asks, one row after another: no later ask begins until the returned function is called. */
    asking(): () => void;
    /** Every later ask that has not begun is dropped (`drop`) and refused with `gone()`. */
    callOff(gone: () => Error): void;
    /** Later asks not begun, for tests. */
    readonly waitingLater: number;
}

interface Job {
    readonly run: () => void;
    readonly refuse: (e: Error) => void;
    readonly key?: string;
    readonly drop?: () => void;
}

export function readQueue(atOnce: number): ReadQueue {
    let busy = 0;
    let cards = 0;
    const first: Job[] = [];
    const later: Job[] = [];
    const hurried = new Set<string>();
    const pump = (): void => {
        while (busy < atOnce) {
            const job = first.shift() ?? (cards === 0 ? later.shift() : undefined);
            if (job === undefined) return;
            job.run();
        }
    };
    return {
        inTurn<T>(ask: () => Promise<T>, lane: Lane = 'first', opts: QueueOptions = {}): Promise<T> {
            return new Promise<T>((resolve, reject) => {
                const run = (): void => {
                    busy++;
                    ask()
                        .then(resolve, reject)
                        .finally(() => {
                            busy--;
                            pump();
                        });
                };
                const job: Job = { run, refuse: reject, ...(opts.key === undefined ? {} : { key: opts.key }), ...(opts.drop === undefined ? {} : { drop: opts.drop }) };
                // An ask made afresh ends the hurry of its key: what a card needed then was had.
                if (opts.key !== undefined && opts.then !== true) hurried.delete(opts.key);
                const late = lane === 'later' && !(opts.key !== undefined && hurried.has(opts.key));
                (late ? later : first).push(job);
                pump();
            });
        },
        hurry(key: string): void {
            hurried.add(key);
            for (let i = 0; i < later.length; ) {
                if (later[i]!.key === key) first.push(...later.splice(i, 1));
                else i++;
            }
            pump();
        },
        asking(): () => void {
            cards++;
            let done = false;
            return () => {
                if (done) return;
                done = true;
                cards--;
                pump();
            };
        },
        callOff(gone: () => Error): void {
            const off = later.splice(0);
            hurried.clear();
            for (const job of off) job.drop?.();
            for (const job of off) job.refuse(gone());
        },
        get waitingLater(): number {
            return later.length;
        },
    };
}
