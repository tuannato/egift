/**
 * `data-cap-high` (`capsule.ts`): set on the root, on a narrow screen, while a text field has the focus or while the room
 * above the capsule is too short for a control between the wrapper's name and the capsule. Also when the capsule is
 * stepped down to a strip, and on a field entered with no resize of the page. Taken down with the capsule.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeCapsule } from './capsule';
import { h } from './dom';

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    for (const k of Object.keys(document.documentElement.dataset)) delete document.documentElement.dataset[k];
});

describe('no room for it: data-cap-high', () => {
    const root = document.documentElement;
    function phone(): void {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 812 });
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
    }
    afterEach(() => {
        delete (window as unknown as Record<string, unknown>).innerWidth;
        delete (window as unknown as Record<string, unknown>).innerHeight;
    });

    it('set while a text field in the capsule has the focus, on the next frame, with no resize; let go 500 ms after it is left', async () => {
        phone();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
        const input = h('input', { type: 'text' });
        const cap = makeCapsule([input]);
        document.body.append(cap.el);
        await vi.advanceTimersByTimeAsync(50);
        expect(root.dataset.capHigh).toBeUndefined();
        const told = vi.fn();
        document.addEventListener('cap:high', told);
        input.focus();
        await vi.advanceTimersByTimeAsync(20);
        expect(root.dataset.capHigh).toBe('yes');
        expect(told).toHaveBeenCalledTimes(1);
        document.removeEventListener('cap:high', told);
        input.blur();
        await vi.advanceTimersByTimeAsync(400);
        expect(root.dataset.capHigh).toBe('yes');
        await vi.advanceTimersByTimeAsync(150);
        expect(root.dataset.capHigh).toBeUndefined();
        cap.destroy();
    });

    it('also in look mode (the capsule stepped down to a strip)', async () => {
        phone();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
        const input = h('input', { type: 'text' });
        const cap = makeCapsule([input]);
        document.body.append(cap.el);
        cap.el.dispatchEvent(new CustomEvent('cap:low', { detail: { on: true, text: 'x' } }));
        await vi.advanceTimersByTimeAsync(50);
        expect(root.dataset.capLow).toBe('yes');
        expect(root.dataset.capHigh).toBeUndefined();
        input.focus();
        await vi.advanceTimersByTimeAsync(20);
        expect(root.dataset.capHigh).toBe('yes');
        cap.destroy();
        expect(root.dataset.capHigh).toBeUndefined();
    });

    it('set when the room above the capsule is short (a capsule lifted high), not on a wide screen', async () => {
        phone();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
        const cap = makeCapsule([h('div', null)]);
        Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => 700 });
        document.body.append(cap.el);
        cap.el.dispatchEvent(new CustomEvent('cap:show'));
        await vi.advanceTimersByTimeAsync(50);
        expect(root.dataset.capHigh).toBe('yes');
        Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => 160 });
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(50);
        expect(root.dataset.capHigh).toBeUndefined();
        // A wide screen: the control stands beside the capsule, never above it.
        Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => 700 });
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width: 960px'), media: q, addEventListener() {}, removeEventListener() {} }));
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(50);
        expect(root.dataset.capHigh).toBeUndefined();
        cap.destroy();
    });
});
