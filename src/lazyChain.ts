import { ChainError } from './core/types';
import type { Chain } from './core/types';

/** The stand-in beat of a watch whose client never arrived: the client's own slow beat. */
const BEAT_MS = 25_000;

/**
 * The chain, before its client has arrived: every question waits for the
 * client and is then asked of it. A client that cannot be fetched reads as
 * "no node could be reached", which every screen already knows how to say.
 *
 * Every member of the real client is passed on: `lazyChain.test.ts` holds the two lists together.
 */
export function lazyChain(make: () => Promise<Chain>): Chain {
    let real: Promise<Chain> | undefined;
    const get = (): Promise<Chain> => {
        if (real === undefined) {
            real = make().then(
                c => c,
                () => {
                    real = undefined;
                    throw new ChainError('offline', 'The chain client could not be loaded');
                },
            );
        }
        return real;
    };
    return {
        read: a => get().then(c => c.read(a)),
        readChecked: a => get().then(c => (c.readChecked ? c.readChecked(a) : c.read(a))),
        broadcast: raw => get().then(c => c.broadcast(raw)),
        settle: (txid, address, opts) => get().then(c => c.settle(txid, address, opts)),
        lookup: txid => get().then(c => c.lookup!(txid)),
        detail: txid => get().then(c => c.detail!(txid)),
        past: a => get().then(c => (c.past ? c.past(a) : [])),
        holders: id => get().then(c => c.holders!(id)),
        everSpent: a => get().then(c => c.everSpent!(a)),
        tokenMeta: id => get().then(c => c.tokenMeta!(id)),
        validate: raw => get().then(c => c.validate!(raw)),
        spender: (outpoints, ours) => get().then(c => (c.spender ? c.spender(outpoints, ours) : null)),
        // The client's watch reads on its own slow beat; where there is no such watch, the stand-in below keeps one.
        watchBeats: true,
        watch(address, onChange) {
            let off: (() => void) | undefined;
            let closed = false;
            let timer: ReturnType<typeof setInterval> | undefined;
            const stop = (): void => {
                if (timer !== undefined) clearInterval(timer);
                timer = undefined;
            };
            // No watch (the client is not here, or it would not watch this): a slow beat stands in while the page
            // is in view, so that the screen asks again, and each beat tries once more for the client's own watch.
            const standIn = (): void => {
                if (closed || timer !== undefined) return;
                timer = setInterval(() => {
                    if (document.visibilityState !== 'visible') return;
                    onChange(true);
                    attach();
                }, BEAT_MS);
            };
            const attach = (): void => {
                get().then(
                    c => {
                        if (closed || off !== undefined) return;
                        // The client refuses what is not an address by throwing. Here the call is already deferred,
                        // so the screen's own try/catch cannot hear it: it is caught, and the stand-in beat goes on.
                        try {
                            off = c.watch(address, onChange);
                            stop();
                        } catch {
                            standIn();
                        }
                    },
                    () => standIn(),
                );
            };
            attach();
            return () => {
                closed = true;
                stop();
                off?.();
            };
        },
        // The chain's clock, for a gift that waits for a time: passed on like every other read.
        chainTime: () => get().then(c => c.chainTime!()),
        onBlock(onTick) {
            let off: (() => void) | undefined;
            let closed = false;
            get().then(
                c => {
                    if (closed) return;
                    try {
                        off = c.onBlock?.(onTick);
                    } catch {
                        off = undefined;
                    }
                },
                () => {
                    /* no client: no ticks; the screen's own reads say what is wrong */
                },
            );
            return () => {
                closed = true;
                off?.();
            };
        },
    };
}
