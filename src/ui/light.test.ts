import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const frame = (): Promise<void> => new Promise(r => setTimeout(r, 40));
const move = (on: Element, x: number, y: number): void => {
    on.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
};

afterEach(() => {
    document.body.replaceChildren();
    document.documentElement.removeAttribute('style');
    document.documentElement.removeAttribute('data-wrap');
});

describe('where the hand is', () => {
    it('the picture\'s slide follows the pointer only while it is over the picture, and rests where it was left', async () => {
        vi.resetModules();
        const { startLight } = await import('./light');
        const picture = document.createElement('figure');
        picture.className = 'plate';
        const inside = document.createElement('div');
        picture.append(inside);
        const capsule = document.createElement('div');
        document.body.append(picture, capsule);
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
        const root = document.documentElement;
        root.dataset.wrap = 'large';
        startLight();

        // At work in the capsule: the light follows, the picture's slide has not been set at all.
        move(capsule, 900, 700);
        await frame();
        expect(root.style.getPropertyValue('--ly')).toBe('0.875');
        expect(root.style.getPropertyValue('--py')).toBe('');

        // Over the picture: it follows the pointer's height.
        move(inside, 200, 200);
        await frame();
        expect(root.style.getPropertyValue('--py')).toBe('0.250');

        // Back to the capsule, far down the page: the light moves on, the picture stays.
        move(capsule, 900, 780);
        await frame();
        expect(root.style.getPropertyValue('--ly')).toBe('0.975');
        expect(root.style.getPropertyValue('--py')).toBe('0.250');

        // Over the picture again, at its foot: the whole of it is still within reach.
        move(inside, 200, 800);
        await frame();
        expect(root.style.getPropertyValue('--py')).toBe('1.000');

        // A small picture is seen whole: nothing slides, and nothing is written.
        delete root.dataset.wrap;
        move(inside, 200, 400);
        await frame();
        expect(root.style.getPropertyValue('--ly')).toBe('0.500');
        expect(root.style.getPropertyValue('--py')).toBe('1.000');
    });

    it('the wide layout slides the picture by that number, not by the pointer anywhere on the page', () => {
        const css = readFileSync(join(process.cwd(), 'src/styles/capsule.css'), 'utf8');
        const at = css.indexOf('--pan:');
        expect(at).toBeGreaterThan(0);
        const rule = css.slice(at, css.indexOf(';', at));
        expect(rule).toContain('var(--py');
        expect(rule).not.toContain('--ly');
    });
});
