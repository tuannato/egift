/**
 * The giver's screens are a piece of their own, fetched through the heavy piece only when a gift is being made:
 * - a gift's recipient is never made to fetch them, not at start-up and not for a gift's screen;
 * - each role is given its own screens: the recipient's from the heavy piece, the giver's from their own file;
 * - from a gift's screen to the create step, the wait stands until they arrive, then the form;
 * - a fetch that failed says so with its retry button, and the retry fetches again;
 * - a fetch that arrives, or fails, after the page has moved on draws nothing over the screen it moved to;
 * - once a gift was made they are in the page for good: a language change, Back or a cleared address draws the
 *   screen after Create again with no new fetch, even where a fetch would now fail;
 * - in the source, the heavy piece reaches them only through an import that waits.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain } from '../core';
import { fetchOnce } from '../fetchOnce';
import { setLang, t } from '../i18n';
import { pieces, scenesOf } from '../pieces';
import { DEFAULT_WRAPPER, encodeLink } from '../core';
import { draft } from './draft';
import { startApp, type ScreenLoader } from './app';
import * as ALL from './screens/all';
import { getMade } from './session';
import { buttonByText, createGift, flush, resetPage } from './testkit';

let stop: (() => void) | null = null;
beforeEach(() => resetPage('en'));
afterEach(() => {
    stop?.();
    stop = null;
});

/**
 * The page's loaders, built as `src/main.ts` builds them (`src/pieces.ts`), over a stand-in for the heavy piece that
 * holds the recipient's screen only, and whose giver's screens hold the giver's only: a role given the other's screens
 * has nothing to draw with. `giverUp` says whether the giver's file can be fetched now; `hold`, when set, keeps the
 * next fetch of it waiting. The counts are of real fetches, not of asks.
 */
function page() {
    const net = { giverUp: true, heavy: 0, giver: 0, hold: null as Promise<void> | null };
    const built = pieces(async () => {
        net.heavy++;
        return {
            mountPackage: ALL.mountPackage,
            giver: async () => {
                net.giver++;
                if (net.hold) await net.hold;
                if (!net.giverUp) throw new Error('offline');
                return { mountCreate: ALL.mountCreate, mountCreated: ALL.mountCreated };
            },
        };
    });
    return { net, ...built };
}
/** A wait that the test ends. */
function held(): { wait: Promise<void>; end: () => void } {
    let end: () => void = () => {};
    const wait = new Promise<void>(r => (end = r));
    return { wait, end };
}

function start(load: ScreenLoader): HTMLElement {
    const root = document.createElement('div');
    root.id = 'app';
    document.body.append(root);
    stop = startApp(root, createDemoChain({ delayMs: 5 }), undefined, load);
    return root;
}
const main = (root: ParentNode): HTMLElement => root.querySelector('main') as HTMLElement;
const retry = (root: ParentNode): HTMLElement | null => main(root).querySelector('.screen-wait .warning');
/** The address changes to another gift link in the same tab. */
async function toLink(hash: string): Promise<void> {
    history.replaceState(null, '', '/' + hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flush();
}

describe('fetched once', () => {
    it('forgets a fetch that failed, keeps one that arrived', async () => {
        let n = 0;
        let up = false;
        const load = fetchOnce(async () => {
            n++;
            if (!up) throw new Error('offline');
            return n;
        });
        await expect(load()).rejects.toThrow('offline');
        up = true;
        await expect(load()).resolves.toBe(2);
        up = false;
        await expect(load()).resolves.toBe(2);
        expect(n).toBe(2);
    });

    it("the giver's screens: a failure is forgotten, an arrival kept, the heavy piece fetched once for both", async () => {
        const { net, loadGiver } = page();
        net.giverUp = false;
        await expect(loadGiver()).rejects.toThrow('offline');
        net.giverUp = true;
        await loadGiver();
        net.giverUp = false;
        await loadGiver();
        expect(net).toMatchObject({ heavy: 1, giver: 2 });
    });

    it('is how the page builds its loaders, with the import of the heavy piece written in the entry', () => {
        const src = readFileSync(join(process.cwd(), 'src/main.ts'), 'utf8');
        expect(src).toMatch(/=\s*pieces\(\s*\(\)\s*=>\s*import\('\.\/heavy'\)\s*\)/);
        expect(src).toMatch(/start\(\s*location\.hash\s*,\s*history\.state\s*\)/);
        // The giver's screens are asked for through the heavy piece only.
        expect(src).not.toMatch(/import\(\s*'\.\/ui\/screens\/(?:giver|all|create)/);
    });
});

describe('who is given what', () => {
    it("a gift's recipient is given the heavy piece's screen and never fetches the giver's; the giver is given theirs", async () => {
        const { net, loadScreens } = page();
        const r = await loadScreens('receiver');
        expect(typeof r.mountPackage).toBe('function');
        expect(net).toMatchObject({ heavy: 1, giver: 0 });
        const g = await loadScreens('giver');
        expect(typeof g.mountCreate).toBe('function');
        expect(typeof g.mountCreated).toBe('function');
        expect('mountPackage' in g).toBe(false);
        expect(net).toMatchObject({ heavy: 1, giver: 1 });
    });

    it("at start-up: a gift link fetches the heavy piece alone, the create step the giver's screens, the shop nothing", async () => {
        const cases: [string, unknown, boolean, { heavy: number; giver: number }][] = [
            ['#abc', null, true, { heavy: 1, giver: 0 }],
            // A gift link wins over a create step left in the history entry: the page opens the gift.
            ['#abc', { gift: 'create' }, true, { heavy: 1, giver: 0 }],
            ['', { gift: 'create' }, true, { heavy: 1, giver: 1 }],
            ['#', { gift: 'create' }, true, { heavy: 1, giver: 1 }],
            ['', null, false, { heavy: 0, giver: 0 }],
            ['', { gift: 'created' }, false, { heavy: 0, giver: 0 }],
        ];
        for (const [hash, state, started, fetched] of cases) {
            const { net, start: begin } = page();
            expect(begin(hash, state), hash + ' ' + JSON.stringify(state)).toBe(started);
            await flush();
            expect(net, hash + ' ' + JSON.stringify(state)).toMatchObject(fetched);
        }
    });
});

describe('the scenes each screen draws (`src/pieces.ts`)', () => {
    const link = (wrapper: string, more: { riddle?: string } = {}) => ({ version: 1 as const, secret: new Uint8Array(16), wrapper, ...more });
    it('a gift link: its wrapper, the default one behind a paid or unknown one, the lock of a riddle; the create step its chosen wrapper; the screen after Create and the shop none', () => {
        expect(scenesOf({ kind: 'package', link: link('snowbox') })).toEqual(['snowbox']);
        expect(scenesOf({ kind: 'package', link: link('paperbag') })).toEqual(['paperbag', DEFAULT_WRAPPER]);
        expect(scenesOf({ kind: 'package', link: link('nosuch') })).toEqual([DEFAULT_WRAPPER]);
        expect(scenesOf({ kind: 'package', link: link('snowbox', { riddle: 'q' }) })).toEqual(['lock', 'snowbox']);
        expect(scenesOf({ kind: 'package', link: null })).toEqual([]);
        expect(scenesOf({ kind: 'package', link: 'newer' })).toEqual([]);
        expect(scenesOf({ kind: 'create', wrapper: 'lixi' })).toEqual(['lixi']);
        expect(scenesOf({ kind: 'created' })).toEqual([]);
        expect(scenesOf({ kind: 'home' })).toEqual([]);
    });

    it("at start-up, beside the pieces: a gift link's scenes, the create step's chosen wrapper's, the shop none", async () => {
        const url = encodeLink(link('paperbag'), location.origin);
        const hash = url.slice(url.indexOf('#'));
        draft.wrapper = 'lixi';
        const cases: [string, unknown, string[][]][] = [
            [hash, null, [['paperbag', DEFAULT_WRAPPER]]],
            ['#not-a-gift', null, [[]]],
            ['', { gift: 'create' }, [['lixi']]],
            ['', null, []],
            ['', { gift: 'created' }, []],
        ];
        for (const [h, state, want] of cases) {
            const asked: string[][] = [];
            const built = pieces(async () => ({ mountPackage: ALL.mountPackage, giver: async () => ({ mountCreate: ALL.mountCreate, mountCreated: ALL.mountCreated }) }), async ids => void asked.push([...ids]));
            built.start(h, state);
            await flush();
            expect(asked, h + ' ' + JSON.stringify(state)).toEqual(want);
        }
    });
});

describe("the giver's piece on the page", () => {
    it("is never fetched for a gift's screen, and comes after the wait when its button leads to the create step", async () => {
        history.replaceState(null, '', '/#not-a-gift');
        const { net, loadScreens } = page();
        const h = held();
        net.hold = h.wait;
        const root = start(loadScreens);
        await flush();
        expect(main(root).querySelector('.screen-invalid')).not.toBeNull();
        expect(net).toMatchObject({ heavy: 1, giver: 0 });

        buttonByText(main(root), t('pkg.invalid.cta')).click();
        await flush();
        expect(main(root).querySelector('.screen-wait .loading')?.textContent).toBe(t('app.loading'));
        expect(main(root).querySelector('#f-amount')).toBeNull();
        h.end();
        await flush();
        expect(main(root).querySelector('#f-amount')).not.toBeNull();
        expect(net.giver).toBe(1);
    });

    for (const late of ['arrives', 'fails'] as const) {
        it(`a fetch that ${late} after the address moved on to a gift draws nothing, over the gift's screen or behind it`, async () => {
            history.replaceState(null, '', '/#not-a-gift');
            const { net, loadScreens } = page();
            const h = held();
            net.hold = h.wait;
            const root = start(loadScreens);
            await flush();
            buttonByText(main(root), t('pkg.invalid.cta')).click();
            await flush();
            expect(main(root).querySelector('.screen-wait .loading')).not.toBeNull();
            // The page draws each screen in a new place: the one it left is kept here, and nothing may be drawn in it.
            const left = main(root);
            await toLink('#another-not-a-gift');
            expect(main(root).querySelector('.screen-invalid')).not.toBeNull();
            if (late === 'fails') net.giverUp = false;
            h.end();
            await flush();
            expect(net.giver).toBe(1);
            expect(main(root).querySelector('.screen-invalid')).not.toBeNull();
            expect(main(root).querySelector('#f-amount')).toBeNull();
            expect(main(root).querySelector('.screen-wait')).toBeNull();
            expect(left.isConnected).toBe(false);
            expect(left.querySelector('#f-amount, .screen-create, .warning')).toBeNull();
        });
    }

    it('a failed fetch shows the network error and its retry, and the retry fetches again', async () => {
        history.replaceState({ gift: 'create' }, '', '/');
        const { net, loadScreens } = page();
        net.giverUp = false;
        const root = start(loadScreens);
        await flush();
        expect(retry(root)?.textContent).toBe(t('pkg.neterr'));
        expect(main(root).querySelector('#f-amount')).toBeNull();
        net.giverUp = true;
        buttonByText(main(root), t('common.retry')).click();
        await flush();
        expect(net.giver).toBe(2);
        expect(retry(root)).toBeNull();
        expect(main(root).querySelector('#f-amount')).not.toBeNull();
    });

    it('a gift that was made is never behind a fetch: language, a cleared address and Back draw its screen again', async () => {
        history.replaceState({ gift: 'create' }, '', '/');
        const { net, loadScreens } = page();
        const root = start(loadScreens);
        await flush();
        await createGift(root, '25');
        await flush();
        expect(getMade()).not.toBeNull();
        expect(main(root).querySelector('.screen-created')).not.toBeNull();
        // From here a fetch of the giver's file would fail.
        net.giverUp = false;

        setLang('vi');
        await flush();
        expect(retry(root)).toBeNull();
        expect(main(root).querySelector('.screen-created')).not.toBeNull();
        setLang('en');
        await flush();

        // A gift link opened in the same tab, then its address cleared.
        history.replaceState(null, '', '/#not-a-gift');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await flush();
        history.replaceState(null, '', '/');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await flush();
        expect(retry(root)).toBeNull();
        expect(main(root).querySelector('.screen-created')).not.toBeNull();

        // Back.
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
        await flush();
        expect(retry(root)).toBeNull();
        expect(main(root).querySelector('.screen-created')).not.toBeNull();

        expect(net.giver).toBe(1);
        expect(net.heavy).toBe(1);
    });
});

describe('in the source', () => {
    const src = (f: string): string => readFileSync(join(process.cwd(), 'src', f), 'utf8');
    /**
     * What a file loads at once: `import … from` and `export … from`, not those for types only. Comments are left out.
     */
    const staticOf = (s: string): string[] =>
        [...s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').matchAll(/^(?:import|export)\s+(?!type\b)([^;]*?)\s+from\s+'([^']+)'/gm)]
            .filter(m => !/^\{\s*(?:type\s+\w+\s*,?\s*)+\}$/.test(m[1]!))
            .map(m => m[2]!);
    /** Every source file the heavy piece reaches by static imports alone. Libraries are not followed. */
    function reach(from: string): Set<string> {
        const seen = new Set<string>();
        const todo = [from];
        while (todo.length) {
            const f = todo.pop()!;
            if (seen.has(f)) continue;
            seen.add(f);
            for (const m of staticOf(src(f))) {
                if (!m.startsWith('.')) continue;
                const base = normalize(join(dirname(f), m));
                const file = [base + '.ts', join(base, 'index.ts'), base].find(p => p.endsWith('.ts') && existsSync(join(process.cwd(), 'src', p)));
                if (file) todo.push(file);
            }
        }
        return seen;
    }

    // The giver's screens and the "several people" step they stand on. Not a list of everything in the giver's piece:
    // the bundler also moves there what only these files need, which a walk of the source cannot tell.
    const GIVER = /^ui\/(?:screens\/(?:create|created|createdBatch|giver|all)|people|hold|copyRef)\.ts$/;

    it("the heavy piece reaches the giver's screens only through an import that waits", () => {
        const reached = [...reach('heavy.ts')];
        expect(reached.length).toBeGreaterThan(50);
        expect(reached.filter(f => GIVER.test(f))).toEqual([]);
        expect(reached).toContain('ui/screens/package.ts');
        expect(src('heavy.ts')).toContain("import('./ui/screens/giver')");
    });

    it('the heavy piece names the roads of a payment request, which keeps the file the support page shares whole', () => {
        expect(src('heavy.ts')).toMatch(/^export \{ roads \} from '\.\/core\/roads';$/m);
    });
});
