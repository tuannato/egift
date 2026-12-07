/** A timed gift's countdown and the room beside it (`waitRoom.ts`): told of every figure, and ended with the screen. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const room = vi.hoisted(() => ({ made: [] as Element[][], figures: [] as string[], stopped: 0 }));
vi.mock('./waitRoom', () => ({
    waitRoom: (...a: Element[]) => {
        room.made.push(a);
        return { changed: () => void room.figures.push(a[2]!.textContent ?? ''), stop: () => void (room.stopped += 1) };
    },
}));

import { createDemoChain } from '../core';
import { T_2027 } from '../core/testkit';
import { resetPage } from './testkit';
import { setClockSource, timedWatch } from './timed';

const T = T_2027;
const clockAt = (tip: number): number[] => Array.from({ length: 11 }, (_, i) => tip - (10 - i) * 600);
const until = async (ok: () => boolean): Promise<void> => {
    for (let i = 0; i < 400 && !ok(); i++) await new Promise(r => setTimeout(r, 10));
    expect(ok()).toBe(true);
};
beforeEach(() => {
    resetPage('en');
    room.made.length = room.figures.length = room.stopped = 0;
});
afterEach(() => setClockSource(null));

describe('the room beside a timed gift\'s countdown', () => {
    const watch = (): [ReturnType<typeof createDemoChain>, ReturnType<typeof timedWatch>] => {
        const chain = createDemoChain({ delayMs: 2 });
        chain.setClock(clockAt(T - 86400 * 3), 900_000);
        setClockSource(async () => (await chain.chainTime()).time);
        return [chain, timedWatch(chain, T)];
    };

    it('is the block of the figure and its label, told of the figure each time it is painted, and ended when the screen is', async () => {
        const [, w] = watch();
        expect(room.made.map(([el, label, figure]) => [el === w.el, label!.className, figure!.className])).toEqual([[true, 'label timed-label', 'timed-count']]);
        await until(() => room.figures.some(x => x !== ''));
        expect(room.figures.at(-1)).toBe(w.el.querySelector('.timed-count')!.textContent);
        expect(room.stopped).toBe(0);
        w.stop();
        expect(room.stopped).toBe(1);
    });

    it('ends when the gift opens', async () => {
        const [chain, w] = watch();
        await until(() => room.figures.some(x => x !== ''));
        for (let i = 1; i <= 6; i++) chain.mine(T + i * 600);
        await until(() => w.open);
        expect(room.stopped).toBeGreaterThan(0);
    });
});
