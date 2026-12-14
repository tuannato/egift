/**
 * The giver's screens are a piece of their own, fetched through the heavy piece only when a gift is being made:
 * - a gift's recipient is never made to fetch them;
 * - from a gift's screen to the create step, the wait stands until they arrive, then the form;
 * - a fetch that failed says so with its retry button, and the retry fetches again;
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
import { startApp, type GiverScreens, type ReceiverScreens } from './app';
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
 * The page's two loaders as `src/main.ts` builds them: the heavy piece once, the giver's screens through it. `giverUp`
 * says whether the giver's file can be fetched now; the counts are of real fetches, not of asks.
 */
function pieces() {
    const net = { giverUp: true, heavy: 0, giver: 0 };
    const loadHeavy = fetchOnce(async () => {
        net.heavy++;
        return ALL;
    });
    const loadGiver = fetchOnce(
        (): Promise<GiverScreens> =>
            loadHeavy().then(() => {
                net.giver++;
                return net.giverUp ? ALL : Promise.reject(new Error('offline'));
            }),
    );
    function load(role: 'giver'): Promise<GiverScreens>;
    function load(role: 'receiver'): Promise<ReceiverScreens>;
    function load(role: 'giver' | 'receiver'): Promise<GiverScreens | ReceiverScreens> {
        return role === 'giver' ? loadGiver() : loadHeavy();
    }
    return { net, load };
}

function start(load: ReturnType<typeof pieces>['load']): HTMLElement {
    const root = document.createElement('div');
    root.id = 'app';
    document.body.append(root);
    stop = startApp(root, createDemoChain({ delayMs: 5 }), undefined, load);
    return root;
}
const main = (root: ParentNode): HTMLElement => root.querySelector('main') as HTMLElement;
const retry = (root: ParentNode): HTMLElement | null => main(root).querySelector('.screen-wait .warning');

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

    it('is how the page builds both of its loaders', () => {
        const src = readFileSync(join(process.cwd(), 'src/main.ts'), 'utf8');
        expect(src).toContain("const loadHeavy = fetchOnce(() => import('./heavy'));");
        expect(src).toContain('const loadGiver = fetchOnce((): Promise<GiverScreens> => loadHeavy().then(m => m.giver()));');
        // The giver's screens are asked for through the heavy piece only.
        expect(src).not.toMatch(/import\(\s*'\.\/ui\/screens\/(?:giver|all|create)/);
    });
});

describe("the giver's piece on the page", () => {
    it("is never fetched for a gift's screen, and comes after the wait when its button leads to the create step", async () => {
        history.replaceState(null, '', '/#not-a-gift');
        const { net, load } = pieces();
        let arrive: () => void = () => {};
        const held = new Promise<void>(r => (arrive = r));
        const slow = ((role: 'giver' | 'receiver') => (role === 'giver' ? held.then(() => load('giver')) : load('receiver'))) as typeof load;
        const root = start(slow);
        await flush();
        expect(main(root).querySelector('.screen-invalid')).not.toBeNull();
        expect(net).toEqual({ giverUp: true, heavy: 1, giver: 0 });

        buttonByText(main(root), t('pkg.invalid.cta')).click();
        await flush();
        expect(main(root).querySelector('.screen-wait .loading')?.textContent).toBe(t('app.loading'));
        expect(main(root).querySelector('#f-amount')).toBeNull();
        arrive();
        await flush();
        expect(main(root).querySelector('#f-amount')).not.toBeNull();
        expect(net.giver).toBe(1);
    });

    it('a failed fetch shows the network error and its retry, and the retry fetches again', async () => {
        history.replaceState({ gift: 'create' }, '', '/');
        const { net, load } = pieces();
        net.giverUp = false;
        const root = start(load);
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
        const { net, load } = pieces();
        const root = start(load);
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
