import { describe, expect, it, vi } from 'vitest';
import { createChronikChain } from './core/chain/chronik';
import { lazyChain } from './lazyChain';
import type { Chain } from './core/types';

describe('the chain before its client has arrived', () => {
    it('passes on every member the real client has', () => {
        const real = createChronikChain();
        const lazy = lazyChain(() => Promise.resolve(real));
        expect(Object.keys(lazy).sort()).toEqual(Object.keys(real).sort());
        expect(lazy.watchBeats).toBe(real.watchBeats);
    });

    it('asks the client for the spender of a gift, and says null where a client has none', async () => {
        const spender = vi.fn(async () => 'aa');
        const withIt = lazyChain(() => Promise.resolve({ spender } as unknown as Chain));
        expect(await withIt.spender!([], 'bb')).toBe('aa');
        expect(spender).toHaveBeenCalledWith([], 'bb');
        const without = lazyChain(() => Promise.resolve({} as Chain));
        expect(await without.spender!([], 'bb')).toBeNull();
    });

    it('keeps the slow beat where the client will not watch, and takes the client\'s own watch once it is there', async () => {
        vi.useFakeTimers();
        try {
            // A client that refuses the watch.
            const refusing = lazyChain(() => Promise.resolve({ watch: () => { throw new Error('not an address'); } } as unknown as Chain));
            const a = vi.fn();
            const offA = refusing.watch('x', a);
            await vi.advanceTimersByTimeAsync(25_000);
            expect(a).toHaveBeenCalledWith(true);
            offA();
            // A client that cannot be fetched at first, then can: its own watch takes over and the stand-in stops.
            let ready = false;
            const realOff = vi.fn();
            const watch = vi.fn(() => realOff);
            const late = lazyChain(() => (ready ? Promise.resolve({ watch } as unknown as Chain) : Promise.reject(new Error('no file'))));
            const b = vi.fn();
            const offB = late.watch('x', b);
            await vi.advanceTimersByTimeAsync(25_000);
            expect(watch).not.toHaveBeenCalled();
            ready = true;
            await vi.advanceTimersByTimeAsync(25_000);
            expect(watch).toHaveBeenCalledTimes(1);
            const n = b.mock.calls.length;
            await vi.advanceTimersByTimeAsync(100_000);
            expect(b.mock.calls.length).toBe(n);
            expect(watch).toHaveBeenCalledTimes(1);
            offB();
            expect(realOff).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps a slow beat of its own while the client cannot be fetched, and stops it when the watch ends', async () => {
        vi.useFakeTimers();
        try {
            const lazy = lazyChain(() => Promise.reject(new Error('no file')));
            const onChange = vi.fn();
            const off = lazy.watch('ecash:any', onChange);
            await vi.advanceTimersByTimeAsync(0);
            await vi.advanceTimersByTimeAsync(25_000);
            expect(onChange).toHaveBeenCalledWith(true);
            const n = onChange.mock.calls.length;
            off();
            await vi.advanceTimersByTimeAsync(60_000);
            expect(onChange.mock.calls.length).toBe(n);
        } finally {
            vi.useRealTimers();
        }
    });
});
