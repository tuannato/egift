import { afterEach, describe, expect, it } from 'vitest';
import { FIXTURE } from './fixture';
import { REST_AFTER_MS, mountStage } from './stage';
import { fakeClock } from './testkit';

const hosts: HTMLElement[] = [];
function setup(onFrame?: (gap: number) => void) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    hosts.push(host);
    const clock = fakeClock();
    const stage = mountStage(host, FIXTURE, { assetBase: '/w/', reducedMotion: false, clock, onFrame });
    const seal = host.querySelectorAll('img.stage-layer')[4] as HTMLImageElement;
    const arrive = (): void => host.querySelectorAll('img.stage-layer').forEach(i => i.dispatchEvent(new Event('load')));
    return { host, clock, stage, seal, arrive };
}
/** Run frames, 16 ms apart, for `ms` of the clock's time. */
const run = (clock: ReturnType<typeof fakeClock>, ms: number): void => {
    for (let t = 0; t < ms; t += 16) clock.step(16);
};
afterEach(() => {
    for (const h of hosts.splice(0)) h.remove();
});

describe('a scene nobody is at', () => {
    it('sways while a hand is near, rests after a while without one, and lets its layers go', () => {
        const { clock, seal } = setup();
        run(clock, REST_AFTER_MS - 1000);
        expect(clock.pending()).toBe(true);
        expect(seal.style.getPropertyValue('will-change')).toBe('transform, opacity');
        run(clock, 2000);
        expect(clock.pending()).toBe(false);
        expect(seal.style.getPropertyValue('will-change')).toBe('');
    });

    it('a hand at the page keeps it swaying, and starts it again from where it stopped', () => {
        const { clock, seal } = setup();
        run(clock, REST_AFTER_MS - 1000);
        window.dispatchEvent(new Event('pointermove'));
        run(clock, 2000);
        expect(clock.pending()).toBe(true);

        run(clock, REST_AFTER_MS);
        expect(clock.pending()).toBe(false);
        const stopped = seal.style.getPropertyValue('transform');
        // A long while later the hand comes back: the first frame is a frame's worth on from where it rested, no leap.
        clock.step(137_000);
        expect(seal.style.getPropertyValue('transform')).toBe(stopped);
        window.dispatchEvent(new Event('keydown'));
        expect(clock.pending()).toBe(true);
        clock.step(0);
        expect(seal.style.getPropertyValue('transform')).toBe(stopped);
        clock.step(400);
        expect(seal.style.getPropertyValue('transform')).not.toBe(stopped);
        expect(seal.style.getPropertyValue('will-change')).toBe('transform, opacity');
    });

    it('the sway stands still for the whole rest, whatever else is painted meanwhile', () => {
        const { clock, stage, seal } = setup();
        run(clock, REST_AFTER_MS + 1000);
        const stopped = seal.style.getPropertyValue('transform');
        clock.step(40_000);
        // The page paints the closed scene again (as a hand letting go of the slide does): the same pose.
        stage.seek(0);
        expect(seal.style.getPropertyValue('transform')).toBe(stopped);
    });

    it('a scroll anywhere on the page is a hand too', () => {
        const { clock } = setup();
        run(clock, REST_AFTER_MS + 1000);
        expect(clock.pending()).toBe(false);
        document.body.dispatchEvent(new Event('scroll'));
        expect(clock.pending()).toBe(true);
    });

    it('the opening is never rested, and the stage lets go of the page when it is destroyed', () => {
        const { clock, stage } = setup();
        run(clock, REST_AFTER_MS + 1000);
        void stage.open();
        expect(clock.pending()).toBe(true);
        run(clock, 5000);
        expect(stage.state).toBe('open');
        stage.destroy();
        window.dispatchEvent(new Event('pointermove'));
        expect(clock.pending()).toBe(false);
    });
});

describe('the time between frames, told to the page', () => {
    it('is told for the sway only once every picture has arrived, and never for a frame that follows a pause', () => {
        const gaps: number[] = [];
        const { clock, arrive } = setup(g => gaps.push(g));
        run(clock, 320);
        expect(gaps).toEqual([]);
        arrive();
        clock.step(16);
        clock.step(70);
        expect(gaps).toEqual([16, 70]);
        // A rest, then a hand: the frame that starts the loop again carries no gap of its own.
        run(clock, REST_AFTER_MS + 1000);
        gaps.length = 0;
        clock.step(9000);
        window.dispatchEvent(new Event('pointerdown'));
        clock.step(16);
        expect(gaps).toEqual([]);
        clock.step(20);
        expect(gaps).toEqual([20]);
    });

    it('is not told during the opening', () => {
        const gaps: number[] = [];
        const { clock, stage, arrive } = setup(g => gaps.push(g));
        arrive();
        void stage.open();
        run(clock, 1000);
        expect(gaps).toEqual([]);
    });
});
