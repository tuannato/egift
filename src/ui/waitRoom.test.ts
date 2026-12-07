/** The room beside a countdown, on a page (`waitRoom.ts`; how it is worked out is held in `waitCast.test.ts`). Nothing is laid out in a test: every size is said by the test. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WaitRoom } from './waitRoom';

const cast = vi.hoisted(() => ({ attach: vi.fn(), off: vi.fn() }));

/** What watches sizes, and who it was told to watch. */
const watchers = new Set<{ fire: () => void; seen: Element[] }>();
class Watcher {
    readonly seen: Element[] = [];
    constructor(readonly fire: () => void) {}
    observe(el: Element): void {
        this.seen.push(el);
        watchers.add(this);
    }
    disconnect(): void {
        watchers.delete(this);
    }
}

/** A panel with something at its top that ends at 100, the countdown `above` under it, and the sizes of a phone. */
interface Page {
    readonly block: HTMLElement;
    readonly figure: HTMLElement;
    readonly label: HTMLElement;
    width: number;
    figureWidth: number;
    labelWidth: number;
    above: number;
    panel: number;
}
let page: Page;
let room: WaitRoom | null = null;
let measured = 0;
const size = (el: HTMLElement, name: string, get: () => number): void => void Object.defineProperty(el, name, { get, configurable: true });
const rect = (el: Element, top: () => number, height: () => number): void => {
    el.getBoundingClientRect = () => new DOMRect(0, top(), 100, height());
};
const slot = (): HTMLElement | null => page.block.querySelector('.wait-slot');
const added = (): string => page.block.style.getPropertyValue('padding-top');
const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0));
};
/** Laid out: whoever watches is told. */
const laidOut = async (): Promise<void> => {
    for (const w of [...watchers]) w.fire();
    await settle();
};
const start = async (): Promise<void> => {
    const { waitRoom } = await import('./waitRoom');
    room = waitRoom(page.block, page.label, page.figure);
    page.figure.textContent = '04:59';
    room.changed();
};

beforeEach(() => {
    vi.resetModules();
    vi.doMock('./waitCast', () => ({ attach: cast.attach }));
    cast.attach.mockReset().mockReturnValue(cast.off);
    cast.off.mockReset();
    vi.stubGlobal('ResizeObserver', Watcher);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('innerHeight', 844);
    measured = 0;
    const [label, figure] = [document.createElement('p'), document.createElement('p')];
    const block = document.createElement('div');
    block.append(label, figure);
    const [top, none, inner] = [document.createElement('div'), document.createElement('div'), document.createElement('div')];
    inner.className = 'cap-inner';
    inner.append(top, none, block);
    document.body.append(inner);
    page = { block, figure, label, width: 346, figureWidth: 130, labelWidth: 100, above: 16, panel: 400 };
    size(block, 'clientWidth', () => page.width);
    size(inner, 'offsetHeight', () => page.panel);
    // The label's row, 15 high, and the figure under it, both lower by what was added above them.
    const pad = (): number => parseFloat(added() || '0');
    size(label, 'offsetTop', pad);
    size(label, 'offsetHeight', () => 15);
    size(figure, 'offsetTop', () => pad() + 17);
    size(figure, 'offsetHeight', () => 48);
    rect(top, () => 50, () => 50);
    // What is not shown has no height, and is above nothing.
    rect(none, () => 0, () => 0);
    rect(block, () => 100 + page.above, () => 200);
    let of: Node | null = null;
    vi.spyOn(document, 'createRange').mockImplementation(
        () =>
            ({
                selectNodeContents: (n: Node) => (of = n),
                getBoundingClientRect: () => {
                    measured++;
                    return new DOMRect(0, 0, of === figure ? page.figureWidth : page.labelWidth, 10);
                },
            }) as unknown as Range,
    );
});
afterEach(() => {
    room?.stop();
    room = null;
    watchers.clear();
    document.body.replaceChildren();
    vi.doUnmock('./waitCast');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('the room beside a countdown', () => {
    it('once laid out, a character stands beside the figure, its feet on the figure\'s line; ended, nothing is left', async () => {
        await start();
        await laidOut();
        expect(slot()!.dataset.spot).toBe('m');
        expect(slot()!.getAttribute('aria-hidden')).toBe('true');
        expect(slot()!.style.getPropertyValue('top')).toBe('-10px');
        expect(added()).toBe('');
        expect(cast.attach.mock.calls).toEqual([[slot()]]);
        expect([...watchers].flatMap(w => w.seen)).toEqual([page.block]);
        room!.stop();
        expect(watchers.size).toBe(0);
        expect(slot()).toBeNull();
        expect(cast.off).toHaveBeenCalledTimes(1);
        await laidOut();
        room!.changed();
        expect(slot()).toBeNull();
    });

    it('as the seconds pass nothing is measured; a longer figure is, and the character gives way', async () => {
        await start();
        await laidOut();
        measured = 0;
        for (let s = 58; s > 40; s--) {
            page.figure.textContent = `04:${s}`;
            room!.changed();
        }
        await laidOut();
        expect(measured).toBe(0);
        page.figureWidth = 300;
        page.figure.textContent = '1 hour 4 minutes';
        room!.changed();
        expect(measured).toBeGreaterThan(0);
        expect(slot()!.dataset.spot).toBe('xs');
        expect(added()).toBe('20px');
        // Beside neither: it goes, and takes what it added with it.
        page.labelWidth = 300;
        page.figure.textContent = '1 hour 4 minutes and more';
        room!.changed();
        expect(slot()).toBeNull();
        expect(added()).toBe('');
    });

    it('a narrower block is measured again', async () => {
        await start();
        await laidOut();
        page.width = 200;
        await laidOut();
        expect(slot()).toBeNull();
    });

    it('no figure, or no label over it: nobody stands there', async () => {
        for (const x of ['figure', 'label'] as const) {
            await start();
            await laidOut();
            expect(slot(), x).not.toBeNull();
            page[x].hidden = true;
            room!.changed();
            expect(slot(), x).toBeNull();
            page[x].hidden = false;
            room!.stop();
        }
    });

    it('a drawing that cannot be fetched is silence: nothing stays, and it is not asked for again', async () => {
        const asked = vi.fn();
        vi.doMock('./waitCast', () => {
            asked();
            throw new Error('not found');
        });
        await start();
        page.figureWidth = 300;
        await laidOut();
        expect(asked).toHaveBeenCalledTimes(1);
        expect(slot()).toBeNull();
        expect(added()).toBe('');
        page.figureWidth = 130;
        page.figure.textContent = '1 hour';
        room!.changed();
        await settle();
        expect(asked).toHaveBeenCalledTimes(1);
        expect(slot()).toBeNull();
    });

    it('a screen that has gone by the time the drawing is here gets none', async () => {
        await start();
        for (const w of [...watchers]) w.fire();
        room!.stop();
        await settle();
        expect(cast.attach).not.toHaveBeenCalled();
    });

    it('above a question nothing is added to the height', async () => {
        page.figureWidth = 300;
        const wrap = Object.assign(document.createElement('div'), { className: 'timed-wrap' });
        page.block.replaceWith(wrap);
        wrap.append(page.block);
        await start();
        await laidOut();
        expect(slot()).toBeNull();
        expect(added()).toBe('');
        // Where it adds nothing it may stand: what is above the question's box is what is above the block.
        page.figureWidth = 130;
        page.figure.textContent = '04:59:59';
        room!.changed();
        expect(slot()!.dataset.spot).toBe('m');
    });

    it('nothing is added to a panel that would no longer show all it holds', async () => {
        page.figureWidth = 300;
        page.panel = 500;
        await start();
        await laidOut();
        expect(slot()).toBeNull();
        page.panel = 480;
        page.figure.textContent = '1 hour 4 minutes';
        room!.changed();
        expect(added()).toBe('20px');
    });

    it('less free height above, more is added; with too little, none', async () => {
        page.figureWidth = 300;
        page.above = 30;
        await start();
        await laidOut();
        expect(added()).not.toBe('');
        const was = parseFloat(added());
        expect(was).toBeLessThan(20);
        page.above = 8;
        page.figure.textContent = '1 hour 4 minutes';
        room!.changed();
        expect(slot()).toBeNull();
    });
});
