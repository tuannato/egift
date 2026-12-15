import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WRAPPER } from '../core/limits';
import type { WrapperDef } from '../stage/format';
import { LOCK_WRAPPER, WRAPPERS, wrapperById } from './index';
import { offerOf } from './meta';
import { LOCK_ID, RETRY_AFTER_MS, allHere, capped, forgetScenes, isScene, need, scene, sceneIfHere, sceneIds, scenesFor, setSceneLoader } from './scenes';

const defOf = (id: string): WrapperDef => (id === LOCK_ID ? LOCK_WRAPPER : wrapperById(id)!);

/** A loader that counts its fetches and answers when the test says. */
function slow() {
    const calls: string[] = [];
    const waiting = new Map<string, { ok: () => void; fail: () => void }>();
    setSceneLoader(id => {
        calls.push(id);
        return new Promise<WrapperDef>((resolve, reject) => waiting.set(id, { ok: () => resolve(defOf(id)), fail: () => reject(new Error('gone')) }));
    });
    return { calls, waiting };
}

afterEach(() => {
    vi.useRealTimers();
    setSceneLoader(null);
    forgetScenes();
});

describe('fetching a scene', () => {
    it('fetches each scene once, however often it is asked for, and keeps it', async () => {
        const { calls, waiting } = slow();
        const a = need(['wafer', 'wafer', 'bauhaus']);
        const b = need(['wafer']);
        expect(calls).toEqual(['wafer', 'bauhaus']);
        expect(sceneIfHere('wafer')).toBeUndefined();
        expect(allHere(['wafer'])).toBe(false);
        waiting.get('wafer')!.ok();
        waiting.get('bauhaus')!.ok();
        await Promise.all([a, b]);
        expect(sceneIfHere('wafer')).toBe(defOf('wafer'));
        expect(allHere(['wafer', 'bauhaus'])).toBe(true);
        await need(['wafer']);
        expect(await scene('wafer')).toBe(defOf('wafer'));
        expect(calls).toEqual(['wafer', 'bauhaus']);
    });

    it('a fetch that failed resolves all the same, leaves nothing, is not asked for again for a while, then is', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const { calls, waiting } = slow();
        const first = need(['mecha']);
        const asked = scene('mecha');
        waiting.get('mecha')!.fail();
        await expect(first).resolves.toBeUndefined();
        await expect(asked).resolves.toBeUndefined();
        expect(sceneIfHere('mecha')).toBeUndefined();
        // Asked again and again soon after: no new fetch, each ask answered at once.
        vi.advanceTimersByTime(RETRY_AFTER_MS - 1);
        await expect(need(['mecha', 'mecha'])).resolves.toBeUndefined();
        await expect(scene('mecha')).resolves.toBeUndefined();
        expect(calls).toEqual(['mecha']);
        // Another scene is not held back by it.
        void need(['wafer']);
        expect(calls).toEqual(['mecha', 'wafer']);
        vi.advanceTimersByTime(1);
        const again = need(['mecha']);
        expect(calls).toEqual(['mecha', 'wafer', 'mecha']);
        waiting.get('mecha')!.ok();
        await again;
        expect(sceneIfHere('mecha')).toBe(defOf('mecha'));
    });

    it('a failed scene is asked for at once when the network is back', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const { calls, waiting } = slow();
        const first = need(['mecha']);
        waiting.get('mecha')!.fail();
        await first;
        await need(['mecha']);
        expect(calls).toEqual(['mecha']);
        window.dispatchEvent(new Event('online'));
        void need(['mecha']);
        expect(calls).toEqual(['mecha', 'mecha']);
    });

    it('a loader that throws at once, or never answers with the right wrapper, leaves nothing and rejects nothing', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        let thrown = 0;
        setSceneLoader(() => {
            thrown++;
            throw new Error('no');
        });
        await expect(need(['wafer'])).resolves.toBeUndefined();
        await expect(need(['wafer'])).resolves.toBeUndefined();
        expect(thrown).toBe(1);
        expect(sceneIfHere('wafer')).toBeUndefined();
        vi.advanceTimersByTime(RETRY_AFTER_MS);
        setSceneLoader(() => Promise.resolve(defOf('bauhaus')));
        await need(['wafer']);
        expect(sceneIfHere('wafer')).toBeUndefined();
    });

    it('a loader that has the scene at once puts it here at once', () => {
        setSceneLoader(defOf);
        void need(['lixi']);
        expect(sceneIfHere('lixi')).toBe(defOf('lixi'));
    });

    it('fetches from its own file by default', async () => {
        expect(await scene('seeds')).toBe(defOf('seeds'));
        expect(await scene(LOCK_ID)).toBe(LOCK_WRAPPER);
    });

    it('knows the shelf and the lock, and no other id: an id from a link is a key, never a path or a property of the list', async () => {
        expect(sceneIds().length).toBe(WRAPPERS.length + 1);
        let asked = 0;
        setSceneLoader(id => {
            asked++;
            return defOf(id);
        });
        for (const id of ['__proto__', 'constructor', 'valueof', 'tostring', 'hasOwnProperty', 'toString', '../index', 'index', 'scenes', 'shelf', '', 'WAFER', 'wafer ']) {
            expect(isScene(id), id).toBe(false);
            await need([id]);
            expect(sceneIfHere(id), id).toBeUndefined();
            expect(await scene(id), id).toBeUndefined();
        }
        expect(asked).toBe(0);
        // Not a string at all (a record read from storage).
        expect(isScene(undefined as unknown as string)).toBe(false);
        expect(allHere(['constructor'])).toBe(true);
    });

    it('a cap gives up waiting after its time, and never rejects', async () => {
        await expect(capped(new Promise(() => {}), 5)).resolves.toBeUndefined();
        await expect(capped(Promise.reject(new Error('x')), 1000)).resolves.toBeUndefined();
        await expect(capped(Promise.resolve(1), 1000)).resolves.toBeUndefined();
    });
});

describe('the scenes of a gift link', () => {
    const link = (wrapper: string, more: { riddle?: string } = {}) => ({ wrapper, ...more });

    it('a free wrapper: its own scene only', () => {
        expect(scenesFor(link('wafer'))).toEqual(['wafer']);
    });

    it('the default wrapper: its own scene', () => {
        expect(scenesFor(link(DEFAULT_WRAPPER))).toEqual([DEFAULT_WRAPPER]);
    });

    it('a paid wrapper: its own and the default one, worn until the payment is seen', () => {
        expect(offerOf({ id: 'paperbag' }).kind).toBe('paid');
        expect(scenesFor(link('paperbag'))).toEqual(['paperbag', DEFAULT_WRAPPER]);
    });

    it('an id the shelf does not have, or the lock named by a link: the default wrapper', () => {
        for (const id of ['nosuch', 'constructor', '__proto__', LOCK_ID, '']) expect(scenesFor(link(id)), id).toEqual([DEFAULT_WRAPPER]);
    });

    it('a riddle: the lock, then the wrapper shown after the answer', () => {
        expect(scenesFor(link('wafer', { riddle: 'q' }))).toEqual([LOCK_ID, 'wafer']);
        expect(scenesFor(link('paperbag', { riddle: 'q' }))).toEqual([LOCK_ID, 'paperbag', DEFAULT_WRAPPER]);
    });

    it('a link that cannot be read: none', () => {
        expect(scenesFor(null)).toEqual([]);
        expect(scenesFor('newer')).toEqual([]);
        expect(scenesFor(undefined)).toEqual([]);
    });
});

describe('in the source', () => {
    /** Every file of the page under `src/`, tests left out. */
    const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : n.endsWith('.ts') && !n.endsWith('.test.ts') ? [join(dir, n)] : []));
    const FILES = walk('src').map(f => resolve(f));
    const WRAPPERS_DIR = resolve('src/wrappers');
    const INDEX = join(WRAPPERS_DIR, 'index.ts');
    // The definitions: each file the registry imports a wrapper from.
    const DEFS = new Set([...readFileSync(INDEX, 'utf8').matchAll(/^import \{ [A-Za-z0-9_$]+ \} from '\.\/([A-Za-z0-9_-]+)';$/gm)].map(m => join(WRAPPERS_DIR, m[1]! + '.ts')));
    /** What a file asks for, as files: `from '…'` (not for types alone) and `import('…')`, comments left out. */
    function asks(file: string): { to: string; lazy: boolean }[] {
        const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        const out: { to: string; lazy: boolean }[] = [];
        const at = (spec: string, lazy: boolean): void => {
            if (!spec.startsWith('.')) return;
            const base = resolve(dirname(file), spec);
            const to = [base + '.ts', join(base, 'index.ts')].find(p => existsSync(p)) ?? base;
            out.push({ to, lazy });
        };
        for (const m of text.matchAll(/^(?:import|export)\s+(type\s+)?[^;]*?\s+from\s+'([^']+)'/gm)) if (!m[1]) at(m[2]!, false);
        for (const m of text.matchAll(/import\(\s*'([^']+)'\s*\)/g)) at(m[1]!, true);
        return out;
    }
    // The tests' own kit, which gives a scene as soon as it is asked for, reads the registry; it is in no page.
    const MAY_READ_ALL = new Set([INDEX, resolve('src/ui/testkit.ts')]);

    it('no file of the page loads the registry of every wrapper, nor one wrapper\'s definition: only the list of scenes names them, and only through import()', () => {
        expect(DEFS.size).toBe(WRAPPERS.length + 1);
        const wrong: string[] = [];
        for (const f of FILES) {
            if (MAY_READ_ALL.has(f) || DEFS.has(f)) continue;
            for (const a of asks(f)) {
                if (a.to === INDEX) wrong.push(`${f} loads the registry`);
                if (DEFS.has(a.to) && !(f.endsWith('/src/wrappers/scenes.gen.ts') && a.lazy)) wrong.push(`${f} loads ${a.to}`);
            }
        }
        expect(wrong).toEqual([]);
        // And the list names each of them, once, through import() alone.
        const list = asks(resolve('src/wrappers/scenes.gen.ts'));
        expect(list.filter(a => !a.lazy)).toEqual([]);
        expect(new Set(list.filter(a => a.lazy).map(a => a.to))).toEqual(DEFS);
    });

    it('a definition loads no other wrapper and nothing of the page but what scenes may share', () => {
        for (const f of DEFS) for (const a of asks(f)) expect(DEFS.has(a.to) || a.to === INDEX, `${f} → ${a.to}`).toBe(false);
    });
});
