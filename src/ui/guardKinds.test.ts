import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { contrast, mix } from '../stage';
import { formatRecipe } from '../core/recipe';
import { t, tables_forTest } from '../i18n';
import '../i18n/all';
import { draft, freshGuard } from './draft';
import { guardPanel } from './guardPanel';
import { resetCreate } from './screens/create';
import { clearBatch } from './session';
import { themeTokens } from './theme';
import { WRAPPERS } from '../wrappers/index';
import { ACCENTS, dressed } from '../wrappers/looks';
import { boot, flush, resetPage, type, type Booted } from './testkit';

/* The kind of hand-out of a guarded link, chosen on cards: right away, at a set time, in rounds. */

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
});
afterEach(() => {
    setGuardedLinksForTests(null);
    app?.stop();
    app = null;
    clearBatch();
    resetCreate();
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string): T[] => [...document.querySelectorAll<T>(sel)];
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const KINDS = ['now', 'at', 'drip'] as const;
const card = (v: string): HTMLButtonElement => $<HTMLButtonElement>(`#f-guard-when [data-v="${v}"]`);
const cards = (): HTMLButtonElement[] => all<HTMLButtonElement>('#f-guard-when [role="radio"]');
const checked = (): string[] => cards().filter(c => c.getAttribute('aria-checked') === 'true').map(c => c.dataset.v!);
const key = (el: HTMLElement, k: string): void => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const shown = (el: HTMLElement): boolean => el.closest('[hidden]') === null;

async function guarded(n = 4): Promise<void> {
    app = boot();
    await flush();
    type($('#f-amount'), '1000');
    $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
    while (all('.people-row').length < n) $<HTMLButtonElement>('.people-inc').click();
    $<HTMLButtonElement>('.people-mode [data-mode="guard"]').click();
    await until(() => document.querySelector('#f-guard-pernet') !== null);
}

describe('the cards of the kinds of hand-out', () => {
    it('are a group of three answers named in words above them, each named by its title and described by its line', async () => {
        await guarded();
        const group = $('#f-guard-when');
        expect(group.getAttribute('role')).toBe('radiogroup');
        expect(group.getAttribute('aria-labelledby')).toBe('f-guard-when-name');
        expect($('#f-guard-when-name').textContent).toBe(t('guard.when.label'));
        expect(group.previousElementSibling).toBe($('#f-guard-when-name'));
        expect(cards().map(c => c.dataset.v)).toEqual([...KINDS]);
        for (const v of KINDS) {
            const c = card(v);
            expect(c.tagName, v).toBe('BUTTON');
            // A button of the form that does not send it.
            expect(c.type, v).toBe('button');
            expect(c.className, v).toBe('guard-kind');
            // The name is the title alone; the line is its description, read once, not on every arrow key.
            expect(c.getAttribute('aria-labelledby'), v).toBe(`f-guard-when-${v}-name`);
            expect($(`#f-guard-when-${v}-name`).textContent, v).toBe(t(`guard.when.${v}`));
            expect($(`#f-guard-when-${v}-name`).parentElement, v).toBe(c);
            expect(c.getAttribute('aria-describedby'), v).toBe(`f-guard-when-${v}-says`);
            expect($(`#f-guard-when-${v}-says`).textContent, v).toBe(t(`guard.when.${v}.says`));
            expect($(`#f-guard-when-${v}-says`).parentElement, v).toBe(c);
            // The mark is drawn, never read.
            expect(c.querySelector('.guard-kind-dot')!.getAttribute('aria-hidden'), v).toBe('true');
            expect(c.querySelector('.guard-kind-dot')!.textContent, v).toBe('');
        }
        // One chosen, the only one the Tab key stops on.
        expect(checked()).toEqual(['now']);
        expect(cards().map(c => c.tabIndex)).toEqual([0, -1, -1]);
    }, 40_000);

    it('each chooses its kind and nothing else, shows that kind\'s own fields under the cards, and names the time for it', async () => {
        await guarded(5);
        // Something set in other rows first: a card leaves it as it is.
        type($('#f-guard-pernet'), '2');
        const more = $('.guard-kind-more');
        expect(more.parentElement).toBe($('#f-guard-when').parentElement);
        expect(more.previousElementSibling).toBe($('#f-guard-when'));
        const others = (): unknown => {
            const { when: _w, at: _a, ...rest } = draft.guard;
            return rest;
        };
        const before = others();
        for (const v of ['at', 'drip', 'now', 'drip', 'at', 'now'] as const) {
            card(v).click();
            expect(draft.guard.when, v).toBe(v);
            expect(checked(), v).toEqual([v]);
            expect(cards().map(c => c.tabIndex), v).toEqual(KINDS.map(k => (k === v ? 0 : -1)));
            expect(others(), v).toEqual(before);
            expect(more.hidden, v).toBe(v === 'now');
            expect($('.guard-drip').hidden, v).toBe(v !== 'drip');
            if (v !== 'now') {
                expect(shown($('#f-guard-at')), v).toBe(true);
                expect($('#f-guard-at-name').textContent, v).toBe(t(v === 'drip' ? 'guard.at.drip' : 'guard.at.label'));
                expect($('#f-guard-at-name').getAttribute('for'), v).toBe('f-guard-at');
                expect(shown($('#f-guard-at-name')), v).toBe(true);
            }
        }
        // The time once set stays the same through the cards; it is started a little ahead of now only once.
        expect(draft.guard.at).not.toBe('');
    }, 40_000);

    describe('a press that opens fields brings the first of them into view, and moves nothing else', () => {
        /** Where the capsule shows its content and where the first field ends, as a layout would say (none here). */
        const box = { top: 100, bottom: 600 };
        let fieldBottom = 0;
        let scrollTo: ReturnType<typeof vi.fn>;
        let asked: string[];
        let tops: number[];
        let still = false;
        const rect = (top: number, bottom: number): DOMRect => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
        async function ready(): Promise<{ into: ReturnType<typeof vi.spyOn>; focus: ReturnType<typeof vi.spyOn> }> {
            await guarded(8);
            asked = [];
            tops = [];
            document.addEventListener('cap:show', e => asked.push((e.target as HTMLElement).id || (e.target as HTMLElement).className), true);
            const scroller = $('.cap-scroll');
            expect(scroller).not.toBeNull();
            scroller.getBoundingClientRect = () => rect(box.top, box.bottom);
            scrollTo = vi.fn((o: ScrollToOptions) => void tops.push(o.top!));
            scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;
            // The first field of each kind: the time for "at a set time", the gifts in each round for "in rounds".
            for (const el of [$('#f-guard-at'), $('.guard-drip > .guard-sub:first-child')]) el.getBoundingClientRect = () => rect(fieldBottom - 48, fieldBottom);
            // The list of gifts is never moved, nor the capsule by any other way than one scroll.
            for (const el of [$('.people-rows'), scroller]) {
                let top = 40;
                Object.defineProperty(el, 'scrollTop', {
                    configurable: true,
                    get: () => top,
                    set: (x: number) => {
                        tops.push(-x);
                        top = x;
                    },
                });
            }
            vi.stubGlobal('matchMedia', (q: string) => ({ matches: still && q.includes('reduce'), media: q, addEventListener: () => {}, removeEventListener: () => {} }));
            return { into: vi.spyOn(HTMLElement.prototype, 'scrollIntoView'), focus: vi.spyOn(HTMLElement.prototype, 'focus') };
        }
        afterEach(() => {
            vi.unstubAllGlobals();
            still = false;
        });

        it('a field already in view: nothing scrolls, whichever card opens it', async () => {
            const { into, focus } = await ready();
            fieldBottom = box.bottom - 14;
            for (const v of ['drip', 'at', 'now', 'at'] as const) card(v).click();
            expect(scrollTo).not.toHaveBeenCalled();
            expect(tops).toEqual([]);
            expect(asked).toEqual([]);
            expect(into).not.toHaveBeenCalled();
            expect(focus).not.toHaveBeenCalled();
        }, 40_000);

        it('a field below what the capsule shows: one scroll, by just as much as brings it in with a little room under it', async () => {
            const { into, focus } = await ready();
            fieldBottom = box.bottom + 60;
            card('at').click();
            expect(scrollTo).toHaveBeenCalledTimes(1);
            expect(scrollTo).toHaveBeenLastCalledWith({ top: 40 + 60 + 14, behavior: 'smooth' });
            card('drip').click();
            expect(scrollTo).toHaveBeenCalledTimes(2);
            expect(scrollTo).toHaveBeenLastCalledWith({ top: 40 + 60 + 14, behavior: 'smooth' });
            // "Right away" opens nothing: nothing scrolls.
            card('now').click();
            expect(scrollTo).toHaveBeenCalledTimes(2);
            expect(asked).toEqual([]);
            expect(into).not.toHaveBeenCalled();
            expect(focus).not.toHaveBeenCalled();
            // The list of gifts and the capsule are never set by hand.
            expect(tops).toEqual([114, 114]);
        }, 40_000);

        it('the card already chosen, pressed again: no scroll, even with its field out of view', async () => {
            await ready();
            fieldBottom = box.bottom - 100;
            card('drip').click();
            fieldBottom = box.bottom + 200;
            card('drip').click();
            expect(scrollTo).not.toHaveBeenCalled();
        }, 40_000);

        it('an arrow key chooses as a press does, and scrolls as a press does', async () => {
            await ready();
            fieldBottom = box.bottom + 30;
            card('now').focus();
            key(card('now'), 'ArrowDown');
            expect(draft.guard.when).toBe('at');
            expect(scrollTo).toHaveBeenCalledTimes(1);
            expect(scrollTo).toHaveBeenLastCalledWith({ top: 40 + 30 + 14, behavior: 'smooth' });
        }, 40_000);

        it('with less motion asked for, the scroll is made at once', async () => {
            await ready();
            still = true;
            fieldBottom = box.bottom + 10;
            card('drip').click();
            expect(scrollTo).toHaveBeenLastCalledWith({ top: 40 + 10 + 14, behavior: 'auto' });
        }, 40_000);
    });

    it('by the keyboard: arrows go round the cards and choose as they go, past the ends; the focus follows', async () => {
        await guarded();
        card('now').focus();
        const walk: [string, string][] = [
            ['ArrowDown', 'at'],
            ['ArrowDown', 'drip'],
            ['ArrowDown', 'now'],
            ['ArrowUp', 'drip'],
            ['ArrowRight', 'now'],
            ['ArrowLeft', 'drip'],
            ['ArrowUp', 'at'],
        ];
        for (const [k, want] of walk) {
            key(document.activeElement as HTMLElement, k);
            expect(checked(), k).toEqual([want]);
            expect(draft.guard.when, k).toBe(want);
            expect(document.activeElement, k).toBe(card(want));
            expect(card(want).tabIndex, k).toBe(0);
        }
        // Another key is left to the page.
        key(card('at'), 'Tab');
        expect(checked()).toEqual(['at']);
    }, 40_000);

    it('the card already chosen, pressed again, changes and writes nothing', async () => {
        await guarded();
        card('drip').click();
        const set = vi.spyOn(localStorage, 'setItem');
        const writes = (): number => set.mock.calls.filter(c => c[0] === 'gift.guard').length;
        card('drip').click();
        expect(writes()).toBe(0);
        expect(checked()).toEqual(['drip']);
        card('at').click();
        expect(writes()).toBe(1);
        expect(JSON.parse(localStorage.getItem('gift.guard')!).when).toBe('at');
    }, 40_000);

    for (const v of ['at', 'drip'] as const) {
        it(`a giver who last chose "${v}" finds that card chosen, with its fields under it`, async () => {
            localStorage.setItem('gift.guard', JSON.stringify({ when: v }));
            await guarded();
            expect(checked()).toEqual([v]);
            expect(cards().map(c => c.tabIndex)).toEqual(KINDS.map(k => (k === v ? 0 : -1)));
            expect($('.guard-kind-more').hidden).toBe(false);
            expect($('.guard-drip').hidden).toBe(v !== 'drip');
            expect($('#f-guard-at-name').textContent).toBe(t(v === 'drip' ? 'guard.at.drip' : 'guard.at.label'));
            expect((document.querySelector('#f-guard-at') as HTMLInputElement).value).not.toBe('');
        }, 40_000);
    }

    it('greyed while the page works, as every other answer is; back when it is done', () => {
        draft.guard = freshGuard();
        const panel = guardPanel({ onChange: () => {} });
        document.body.append(panel.el);
        const parts = [...panel.el.querySelectorAll<HTMLButtonElement>('#f-guard-when [role="radio"]')];
        expect(parts.length).toBe(3);
        expect(parts.every(p => !p.disabled)).toBe(true);
        panel.sync({ working: true, gifts: 4 });
        expect(parts.every(p => p.disabled)).toBe(true);
        panel.sync({ working: false, gifts: 4 });
        expect(parts.every(p => !p.disabled)).toBe(true);
        panel.stop();
    });

    it('the well under the cards takes no place of a row\'s unfolded part, at any width: one gap under the cards', () => {
        // Read from the style files (no layout here): every rule that places `.guard-row-more` itself in a grid, in any
        // media block, is outdone by the well's own rule, which puts it back in the block's flow.
        const css = ['src/styles/frame.css', 'src/styles/guardpanel.css'].map(f => readFileSync(join(process.cwd(), f), 'utf8')).join('\n');
        const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1]!.trim().split('\n').pop()!.trim(), body: m[2]! }));
        const placing = rules.filter(r => r.sel.split(',').some(x => x.trim() === '.guard-row-more') && /grid-(row|column)\s*:/.test(r.body));
        // The row's own rule and the phone one (row 3, row 4 under 380 px): the two the well must not follow.
        expect(placing.length).toBeGreaterThanOrEqual(2);
        const own = rules.filter(r => r.sel === '.guard-row-more.guard-kind-more');
        expect(own.length).toBe(1);
        expect(own[0]!.body).toMatch(/grid-row:\s*auto/);
        expect(own[0]!.body).toMatch(/grid-column:\s*auto/);
        // Two classes against one: it wins over both, whatever their order or the width.
    });

    it('the well is a fill with no line round it, and names its fields in the type of a row\'s name', () => {
        // Read from the style files (no layout here).
        const css = ['src/styles/frame.css', 'src/styles/guardpanel.css'].map(f => readFileSync(join(process.cwd(), f), 'utf8')).join('\n');
        const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1]!.trim().split('\n').pop()!.trim(), body: m[2]! }));
        const decl = (sel: string, prop: string): string | undefined =>
            rules
                .filter(r => r.sel === sel)
                .flatMap(r => [...r.body.matchAll(/([a-z-]+)\s*:\s*([^;]+)/g)])
                .filter(m => m[1] === prop)
                .map(m => m[2]!.trim())
                .pop();
        expect(decl('.guard-row-more.guard-kind-more', 'background')).toBe('var(--fill)');
        expect(decl('.guard-row-more.guard-kind-more', 'box-shadow')).toBe('none');
        expect(decl('.guard-row-more.guard-kind-more', 'border')).toBeUndefined();
        expect(decl('.guard-row-name', 'font')).toBeDefined();
        expect(decl('.guard-kind-more .guard-sub-name', 'font')).toBe(decl('.guard-row-name', 'font'));
        expect(decl('.guard-kind-more .guard-sub-name', 'color')).toBe(decl('.guard-row-name', 'color'));
    });

    it('every language has the cards\' words, and names the kinds as the lines that point to them do', () => {
        const tables = tables_forTest();
        expect(Object.keys(tables).length).toBe(13);
        for (const [lang, table] of Object.entries(tables)) {
            for (const v of KINDS) {
                for (const k of [`guard.when.${v}`, `guard.when.${v}.says`] as const) expect(table[k]?.trim(), `${lang} ${k}`).toBeTruthy();
                // A line, not a sentence of its own: no full stop at its end.
                expect(table[`guard.when.${v}.says`], `${lang} ${v}`).not.toMatch(/[.。]$/);
            }
            expect(new Set(KINDS.map(v => table[`guard.when.${v}.says`])).size, lang).toBe(3);
        }
        expect(tables.vi!['guard.when.label']).toBe('Kiểu phát');
        expect(tables.vi!['guard.when.now']).toBe('Phát ngay');
    });

    it('on every wrapper, in every accent: the words of a card and its empty mark stand out from the card\'s fill', () => {
        // The fill of a card is the well's: a little of the ink over the surface; on lacquer, a darker well.
        for (const w of WRAPPERS) {
            for (let a = -1; a < ACCENTS.length; a++) {
                const th = themeTokens(a < 0 ? w : dressed(w, formatRecipe({ accent: a, face: 'grotesk' })));
                const fill = th.material === 'lacquer' ? mix('#000000', th.surface, 0.2) : mix(th.ink, th.surface, 0.065);
                const at = `${w.id} ${a}`;
                expect(contrast(th.ink, fill), at).toBeGreaterThanOrEqual(4.5);
                expect(contrast(th.dim, fill), at).toBeGreaterThanOrEqual(4.5);
                expect(contrast(th.mute, fill), at).toBeGreaterThanOrEqual(3);
                // The chosen card has no fill: its ring and mark stand on the surface itself.
                expect(contrast(th.accent, th.surface), at).toBeGreaterThanOrEqual(3);
            }
        }
    });
});
