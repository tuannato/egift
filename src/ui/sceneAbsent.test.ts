/**
 * What a gift and its giver are shown when a wrapper's scene is not here: the look the giver chose is kept, and the
 * link is written with it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
// The scenes the test names are not here: the full definition is not found for them.
const absent = new Set<string>();
vi.mock('../wrappers', async orig => {
    const real = await orig<typeof import('../wrappers')>();
    return { ...real, wrapperById: (id: string) => (absent.has(id) ? undefined : real.wrapperById(id)) };
});

import { decodeFragment } from '../core';
import { draft } from './draft';
import { getMade } from './session';
import { boot, createGift, resetPage, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => resetPage('en'));
afterEach(() => {
    absent.clear();
    app?.stop();
    app = null;
});

describe('the create step, with the chosen scene not here', () => {
    it('keeps the look the giver chose, offers the same choices, and writes it into the link', async () => {
        absent.add('snowbox');
        draft.wrapper = 'snowbox';
        draft.recipe = '1cdftsq';
        app = boot();
        expect(app.root.querySelector('.screen-create')).not.toBeNull();
        expect(draft.wrapper).toBe('snowbox');
        expect(draft.recipe).toBe('1cdftsq');
        const dress = app.root.querySelector('details.dress') as HTMLElement;
        expect(dress.querySelectorAll('.swatch').length).toBeGreaterThan(1);
        expect((dress.querySelector('.check--quiet') as HTMLElement).hidden).toBe(false);
        expect((dress.querySelector('#f-quiet') as HTMLInputElement).checked).toBe(true);
        await createGift(app.root, '20', 'hi');
        const made = getMade()!;
        expect(decodeFragment(made.link.slice(made.link.indexOf('#')))!.recipe).toBe('1cdftsq');
        expect(made.wrapper).toBe('snowbox');
    });
});
