import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onSlowPace, paceFrame, paceSettle, resetPace } from './pace';

let now = 0;
const heard = vi.fn();
/** `ms` of swaying, every frame `gap` long, except every `nth` one which takes `slowGap`. */
function sway(ms: number, gap: number, nth = 0, slowGap = 0): void {
    for (let t = 0, i = 1; t < ms; i += 1) {
        const g = nth > 0 && i % nth === 0 ? slowGap : gap;
        now += g;
        t += g;
        paceFrame(g, now);
    }
}
beforeEach(() => {
    resetPace();
    now = 100_000;
    heard.mockClear();
    onSlowPace(heard);
});

describe('the pace of the frames', () => {
    it('sixty a second, however long, is not slow', () => {
        sway(60_000, 16.7);
        expect(heard).not.toHaveBeenCalled();
    });

    it('a steady thirty a second is not slow: a phone saving its battery draws that way', () => {
        sway(60_000, 33.4);
        expect(heard).not.toHaveBeenCalled();
    });

    it('a quarter of the frames over 50 ms, in two windows ten seconds apart, is slow, and is said once', () => {
        sway(4100, 16, 3, 70);
        expect(heard).not.toHaveBeenCalled();
        sway(8000, 16);
        sway(9000, 16, 3, 70);
        expect(heard).toHaveBeenCalledTimes(1);
        sway(30_000, 80);
        expect(heard).toHaveBeenCalledTimes(1);
    });

    it('a machine that draws ten a second is slow after the second window', () => {
        sway(11_900, 100);
        expect(heard).not.toHaveBeenCalled();
        sway(4200, 100);
        expect(heard).toHaveBeenCalledTimes(1);
    });

    it('one bad stretch alone is not: the next bad window must begin ten seconds on, within a minute', () => {
        sway(8200, 16, 3, 70);
        expect(heard).not.toHaveBeenCalled();
        sway(70_000, 16);
        sway(9000, 16, 3, 70);
        expect(heard).not.toHaveBeenCalled();
        sway(8000, 16);
        sway(9000, 16, 3, 70);
        expect(heard).toHaveBeenCalledTimes(1);
    });

    it('fewer slow frames than a quarter are let pass', () => {
        sway(60_000, 16, 6, 70);
        expect(heard).not.toHaveBeenCalled();
    });

    it('a gap that is no frame (the tab was away) starts the window again', () => {
        for (let i = 0; i < 10; i += 1) {
            sway(3000, 100);
            now += 5000;
            paceFrame(5000, now);
        }
        expect(heard).not.toHaveBeenCalled();
    });

    it('a clock too coarse to time a frame with is never read as a slow machine', () => {
        // Sixty frames a second on a clock rounded to a tenth of a second: five frames at "no time", then one at 100 ms.
        for (let i = 0; i < 6000; i += 1) {
            const g = i % 6 === 5 ? 100 : 0;
            now += g;
            paceFrame(g, now);
        }
        sway(30_000, 100);
        expect(heard).not.toHaveBeenCalled();
    });

    it('several scenes telling of one frame count it once', () => {
        for (let t = 0; t < 15_000; t += 16) {
            now += 16;
            paceFrame(16, now);
            paceFrame(90, now + 0.5);
            paceFrame(90, now + 6);
        }
        expect(heard).not.toHaveBeenCalled();
    });

    it('what is gathered while something else is at work is dropped, and nothing is gathered until it has settled', () => {
        sway(3900, 100);
        paceSettle(2000, now);
        sway(1900, 100);
        sway(3900, 100);
        paceSettle(1000, now);
        sway(900, 100);
        sway(3900, 100);
        expect(heard).not.toHaveBeenCalled();
    });
});
