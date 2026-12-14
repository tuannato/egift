import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_WRAPPER } from '../core/limits';
import type { WrapperDef } from '../stage/format';
import { LOCK_WRAPPER, wrapperById } from './index';
import { offerOf } from './meta';
import { LOCK_ID, allHere, capped, forgetScenes, isScene, need, scene, sceneIfHere, sceneIds, scenesFor, setSceneLoader } from './scenes';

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

    it('a fetch that failed resolves all the same, leaves nothing, and is tried again on the next ask', async () => {
        const { calls, waiting } = slow();
        const first = need(['mecha']);
        const asked = scene('mecha');
        waiting.get('mecha')!.fail();
        await expect(first).resolves.toBeUndefined();
        await expect(asked).resolves.toBeUndefined();
        expect(sceneIfHere('mecha')).toBeUndefined();
        const again = need(['mecha']);
        expect(calls).toEqual(['mecha', 'mecha']);
        waiting.get('mecha')!.ok();
        await again;
        expect(sceneIfHere('mecha')).toBe(defOf('mecha'));
    });

    it('a loader that throws at once, or never answers with the right wrapper, leaves nothing and rejects nothing', async () => {
        setSceneLoader(() => {
            throw new Error('no');
        });
        await expect(need(['wafer'])).resolves.toBeUndefined();
        expect(sceneIfHere('wafer')).toBeUndefined();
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
        expect(sceneIds().length).toBe(73);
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
