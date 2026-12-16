/**
 * The lift cap (`capsule.ts`): on a phone held upright, a lifted capsule keeps its top 200 px under the top of the
 * screen (or the room a control needs under the wrapper's name) while a screen asks for it. The story control asks
 * on every screen where it shows (`storyEntry.ts`). A pressed grabber, a text field in focus, a tablet, a phone on its
 * side and a wide screen are as ever.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../i18n/all';
import { destroyCapsules, liftCap, makeCapsule, setLiftCap } from './capsule';
import { h } from './dom';
import { resetStoryEntry, setStoryLiveForTests, storyAllow, storyPill, type StoryFacts } from './storyEntry';

const root = document.documentElement;
const FAKE: Parameters<typeof vi.useFakeTimers>[0] = { toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] };

function screen(w: number, hgt: number, wide = false): void {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: hgt });
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: wide && q.includes('min-width: 960px'), media: q, addEventListener() {}, removeEventListener() {} }));
}

/** A capsule holding `content` px, lifted. */
async function lifted(content = 900): Promise<ReturnType<typeof makeCapsule>> {
    const cap = makeCapsule([h('div', null)]);
    Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => content });
    document.body.append(cap.el);
    cap.el.dispatchEvent(new CustomEvent('cap:show'));
    await vi.advanceTimersByTimeAsync(50);
    return cap;
}
const height = (cap: ReturnType<typeof makeCapsule>): number => parseFloat(cap.el.style.height);

afterEach(() => {
    destroyCapsules();
    resetStoryEntry();
    setStoryLiveForTests(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    for (const k of Object.keys(root.dataset)) delete root.dataset[k];
    delete (window as unknown as Record<string, unknown>).innerWidth;
    delete (window as unknown as Record<string, unknown>).innerHeight;
});

describe('liftCap', () => {
    it('the height less 210 px; less still under a low wrapper name', () => {
        expect(liftCap(568, 0)).toBe(358);
        expect(liftCap(812, 100)).toBe(602);
        expect(liftCap(812, 160)).toBe(812 - 10 - 232);
    });
});

describe('a capsule under the lift cap', () => {
    for (const [w, hgt] of [
        [320, 568],
        [375, 667],
        [375, 812],
        [430, 932],
    ] as const)
        it(`${w}x${hgt}: lifted, it stops at the cap, and the room above stays clear; let go, it lifts fully`, async () => {
            screen(w, hgt);
            vi.useFakeTimers(FAKE);
            setLiftCap(true);
            const cap = await lifted();
            expect(height(cap)).toBe(hgt - 210);
            expect(root.dataset.capHigh).toBeUndefined();
            setLiftCap(false);
            await vi.advanceTimersByTimeAsync(50);
            expect(height(cap)).toBe(Math.floor(hgt * 0.9));
            expect(root.dataset.capHigh).toBe('yes');
        });

    it('never raises a capsule that stands lower', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        setLiftCap(true);
        const cap = await lifted(300);
        expect(height(cap)).toBe(300);
    });

    /** The wrapper's name (or a banner) with its lower edge at `bottom`. */
    function above(cls: string, bottom: number): void {
        const e = h('p', { class: cls });
        Object.defineProperty(e, 'getBoundingClientRect', { configurable: true, value: () => ({ top: bottom - 20, bottom, height: 20, left: 0, right: 100, width: 100 }) });
        document.body.append(e);
    }

    it('a low wrapper name: the cap never holds a lifted capsule lower than where it rests', async () => {
        screen(320, 568);
        vi.useFakeTimers(FAKE);
        setLiftCap(true);
        above('plate-caption', 200);
        expect(liftCap(568, 200)).toBe(286);
        const cap = await lifted();
        expect(height(cap)).toBe(Math.floor(568 * 0.6));
    });

    it('a banner as tall as the screen: the capsule still keeps its resting height (the least it is held to)', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        setLiftCap(true);
        above('banner-wrap', 800);
        expect(liftCap(812, 800)).toBeLessThan(0);
        const cap = await lifted();
        expect(height(cap)).toBe(Math.floor(812 * 0.6));
    });

    it('never raises a capsule at rest to it', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        setLiftCap(true);
        const cap = makeCapsule([h('div', null)]);
        Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => 900 });
        document.body.append(cap.el);
        await vi.advanceTimersByTimeAsync(50);
        expect(height(cap)).toBe(Math.floor(812 * 0.6));
    });

    it('a phone on its side, a tablet and a wide screen: as ever', async () => {
        vi.useFakeTimers(FAKE);
        setLiftCap(true);
        for (const [w, hgt, wide, want] of [
            [812, 375, false, Math.floor(375 * 0.9)],
            [768, 1024, false, Math.floor(1024 * 0.9)],
            [1280, 800, true, Math.floor(800 * 0.86)],
        ] as const) {
            screen(w, hgt, wide);
            const cap = await lifted(2000);
            expect(height(cap)).toBe(want);
            cap.destroy();
            cap.el.remove();
        }
    });

    it('the person can still move it: the grabber takes it down to rest, then up to the full lift', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        setLiftCap(true);
        const cap = await lifted();
        expect(height(cap)).toBe(602);
        const grab = cap.el.querySelector<HTMLButtonElement>('.cap-grab')!;
        grab.click();
        await vi.advanceTimersByTimeAsync(50);
        expect(height(cap)).toBe(Math.floor(812 * 0.6));
        grab.click();
        await vi.advanceTimersByTimeAsync(50);
        expect(height(cap)).toBe(Math.floor(812 * 0.9));
    });

    it('a text field in focus (a keyboard up): it lifts fully, as ever; capped again once it is left', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        setLiftCap(true);
        const input = h('input', { type: 'text' });
        const cap = makeCapsule([input]);
        Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => 900 });
        document.body.append(cap.el);
        cap.el.dispatchEvent(new CustomEvent('cap:show'));
        await vi.advanceTimersByTimeAsync(50);
        expect(height(cap)).toBe(602);
        input.focus();
        await vi.advanceTimersByTimeAsync(50);
        expect(height(cap)).toBe(Math.floor(812 * 0.9));
        expect(root.dataset.capHigh).toBe('yes');
        input.blur();
        await vi.advanceTimersByTimeAsync(600);
        expect(height(cap)).toBe(602);
    });

    it('let go when the capsules are taken down', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        setLiftCap(true);
        destroyCapsules();
        const cap = await lifted();
        expect(height(cap)).toBe(Math.floor(812 * 0.9));
    });
});

const DONE: StoryFacts = { kind: 'plain', addr: 'ecash:qa', state: 'funded', opened: true, revealed: true, finished: true, whole: true, tookHere: true, locked: true, autoTake: false, final: true, token: false, named: 'wafer', drawn: 'wafer' };
const OPEN: StoryFacts = { ...DONE, finished: false, whole: false, tookHere: false, locked: false };

async function page(f: StoryFacts): Promise<{ cap: ReturnType<typeof makeCapsule>; pill: HTMLButtonElement }> {
    const cap = makeCapsule([h('div', null)]);
    Object.defineProperty(cap.inner, 'offsetHeight', { configurable: true, get: () => 900 });
    const shell = h('div', { class: 'shell' }, h('main', null, cap.el));
    shell.append(...storyPill(f.kind));
    document.body.append(shell);
    cap.el.dispatchEvent(new CustomEvent('cap:show'));
    storyAllow(f);
    await vi.advanceTimersByTimeAsync(50);
    return { cap, pill: document.querySelector<HTMLButtonElement>('.story-pill')! };
}

describe('asked for by the story control', () => {
    it('on "done", with the control showing: capped, and its 10 s are counted from "done"', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        const { cap, pill } = await page(DONE);
        expect(pill.hidden).toBe(false);
        expect(height(cap)).toBe(602);
        expect(root.dataset.capHigh).toBeUndefined();
        expect(pill.classList.contains('is-new')).toBe(true);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(pill.classList.contains('is-small')).toBe(true);
    });

    it('the control hidden on "done": not capped', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        setStoryLiveForTests([]);
        const { cap, pill } = await page(DONE);
        expect(pill.hidden).toBe(true);
        expect(height(cap)).toBe(Math.floor(812 * 0.9));
    });

    it('any other screen where the control shows: capped too', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        setStoryLiveForTests(['plain', 'done:plain']);
        const { cap, pill } = await page(OPEN);
        expect(pill.hidden).toBe(false);
        expect(height(cap)).toBe(602);
    });

    it('the same screen with the control not live: not capped', async () => {
        screen(375, 812);
        vi.useFakeTimers(FAKE);
        setStoryLiveForTests(['done:plain']);
        const { cap, pill } = await page(OPEN);
        expect(pill.hidden).toBe(true);
        expect(height(cap)).toBe(Math.floor(812 * 0.9));
    });
});
