/**
 * Each wrapper's scene is a file of its own (`wrappers/scenes.ts`), and a file can fail to arrive (a network that
 * dropped, a tab left open across a new version). What the page does then:
 * - a gift's screen is drawn all the same, in the shelf's look of its wrapper; its amount and "Take home" are there,
 *   and the payment of a paid wrapper is asked about by the id the link names;
 * - a riddle gift without the lock's scene still asks its question and opens to the right answer;
 * - the screen after Create never waits for a scene, and is never replaced by an error;
 * - the create step keeps the look the giver chose, stands the wrapper's still picture on the stage, and puts up only
 *   the scene of the wrapper still chosen;
 * - a gift's screen waits for its scenes, or for the most it may, and is drawn once;
 * - a gift's record keeps the look and picture only when they were worn.
 * The tests' own loader (`testkit.ts`) gives a scene only when it is asked for: here it fails, or waits for the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    return { ...real, entitlement: vi.fn(real.entitlement) };
});

import { DEFAULT_WRAPPER, createDemoChain, decodeFragment, deriveKey, encodeLink, entitlement, lockedPlace, newSecret, setTimedGiftsForTests, stampOpReturnRaw, unlockKey, type DemoChain, type PackageLink } from '../core';
import { T_2027, plainGift, plainOf } from '../core/testkit';
import { setLang, t } from '../i18n';
import { pieces } from '../pieces';
import { LOCK_WRAPPER, WRAPPERS, giftNumber, offerOf, pickOf, picked, setOfferForDev, wrapperById } from '../wrappers';
import { forgetScenes, sceneIfHere, setSceneLoader } from '../wrappers/scenes';
import type { WrapperDef } from '../stage';
import { setSceneWaitForTests, startApp } from './app';
import { destroyCapsules } from './capsule';
import { draft } from './draft';
import { loadKept } from './kept';
import * as ALL from './screens/all';
import { getMade } from './session';
import { LAG_SECONDS, setClockSource } from './timed';
import { boot, buttonByText, createGift, flush, resetPage, type, type Booted } from './testkit';

const TABLE = WRAPPERS.map(w => [w.id, offerOf(w)] as const);
let app: Booted | null = null;
let stop: (() => void) | null = null;
beforeEach(() => {
    resetPage('en');
    vi.mocked(entitlement).mockClear();
});
afterEach(() => {
    app?.stop();
    app = null;
    stop?.();
    stop = null;
    destroyCapsules();
    // The prices the table sets, put back (a test may set a dev price).
    for (const [id, o] of TABLE) {
        if (o.kind === 'paid') {
            const { kind: _paid, ...offer } = o;
            setOfferForDev(id, offer);
        } else setOfferForDev(id, null);
    }
    vi.restoreAllMocks();
});

const defOf = (id: string): WrapperDef => (id === LOCK_WRAPPER.id ? LOCK_WRAPPER : wrapperById(id)!);
/** No scene can be fetched, and none is here. */
function noScenes(): string[] {
    const asked: string[] = [];
    forgetScenes();
    setSceneLoader(id => {
        asked.push(id);
        return Promise.reject(new Error('gone'));
    });
    return asked;
}
/** Scenes that arrive only when the test says (`give`), or fail (`fail`). */
function heldScenes() {
    const asked: string[] = [];
    const waiting = new Map<string, { give: () => void; fail: () => void }>();
    forgetScenes();
    setSceneLoader(id => {
        asked.push(id);
        return new Promise<WrapperDef>((resolve, reject) => waiting.set(id, { give: () => resolve(defOf(id)), fail: () => reject(new Error('gone')) }));
    });
    return { asked, give: (id: string) => waiting.get(id)?.give(), fail: (id: string) => waiting.get(id)?.fail() };
}
async function until(fn: () => boolean, ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 5));
    }
}
const page = () => document.documentElement;
const main = (root: ParentNode): HTMLElement => root.querySelector('main') as HTMLElement;
const plateName = (root: ParentNode): string => (main(root).querySelector('.plate-name')?.textContent ?? '').trim();
const p2pkh = (pkh: Uint8Array): string => '76a914' + [...pkh].map(b => b.toString(16).padStart(2, '0')).join('') + '88ac';
/** Open a gift link on its chain, through the page's own route. */
function openLink(link: PackageLink, chain: DemoChain): Booted {
    const url = encodeLink(link, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    return boot(chain);
}

describe("a gift's screen with no scene", () => {
    it('a free wrapper: drawn in the shelf\'s look of it, with its name and colours; the amount and "Take home" are there', async () => {
        const asked = noScenes();
        const chain = createDemoChain({ delayMs: 1 });
        const secret = newSecret();
        chain.fund(plainGift(secret).address, 8888n);
        app = openLink({ version: 1, secret, wrapper: 'snowbox' }, chain);
        await until(() => main(app!.root).querySelector('.tap') !== null);
        expect(asked).toContain('snowbox');
        expect(sceneIfHere('snowbox')).toBeUndefined();
        expect(main(app.root).querySelector('.stage--bare')).not.toBeNull();
        // The wrapper's own still picture stands in for its scene.
        expect(main(app.root).querySelector('.stage--bare .stage-still')?.getAttribute('src')).toMatch(/^\/thumbs\/snowbox\.webp/);
        expect(plateName(app.root)).toBe('Snow box');
        expect(page().dataset.wears).toBe('snowbox');
        expect(page().style.getPropertyValue('--th-accent')).toBe(wrapperById('snowbox')!.theme!.accent);
        (main(app.root).querySelector('.tap') as HTMLButtonElement).click();
        await until(() => main(app!.root).textContent!.includes('88.88'));
        expect(buttonByText(main(app.root), t('pkg.take'))).toBeTruthy();
    });

    it('a paid wrapper: its payment is asked about by the id the link names; paid, the gift is drawn in its shelf look, with the amount and "Take home"', async () => {
        noScenes();
        const maker = plainGift(new Uint8Array(16).fill(0x33));
        const offer = { sats: 50_000n, payTo: maker.address };
        setOfferForDev('mecha', offer);
        const secret = newSecret();
        const pkh = plainGift(secret).pkh;
        const chain = createDemoChain({ delayMs: 1 });
        chain.fund(plainGift(secret).address, 8888n, {
            tx: { inputs: ['76a914' + '11'.repeat(20) + '88ac'], outputs: [{ sats: 0n, script: '6a' + stampOpReturnRaw('mecha', pkh) }, { sats: 8888n, script: p2pkh(pkh) }, { sats: offer.sats, script: p2pkh(maker.pkh) }] },
        });
        app = openLink({ version: 1, secret, wrapper: 'mecha', recipe: '1cdfmsq' }, chain);
        await until(() => page().dataset.wears === 'mecha' && main(app!.root).querySelector('.tap') !== null);
        expect(vi.mocked(entitlement).mock.calls.map(([a]) => `${a.wrapper}@${a.offer.sats}`)).toEqual(['mecha@50000']);
        expect(plateName(app.root)).toBe('Mecha capsule');
        // Dressed as the link says, from the shelf.
        expect(page().style.getPropertyValue('--th-accent')).toBe('#0074C2');
        expect(page().dataset.face).toBe('mono');
        (main(app.root).querySelector('.tap') as HTMLButtonElement).click();
        await until(() => main(app!.root).textContent!.includes('88.88'));
        expect(buttonByText(main(app.root), t('pkg.take'))).toBeTruthy();
    });

    it('a paid wrapper not paid for: the default wrapper stands in, by its shelf look, never the paid one', async () => {
        noScenes();
        setOfferForDev('mecha', { sats: 50_000n, payTo: plainGift(new Uint8Array(16).fill(0x33)).address });
        const secret = newSecret();
        const chain = createDemoChain({ delayMs: 1 });
        chain.fund(plainGift(secret).address, 8888n);
        app = openLink({ version: 1, secret, wrapper: 'mecha', recipe: '1cdfmsq' }, chain);
        await until(() => main(app!.root).querySelector('.tap') !== null);
        await flush(12);
        expect(vi.mocked(entitlement).mock.calls.map(([a]) => a.wrapper)).toContain('mecha');
        expect(page().dataset.wears).toBe(DEFAULT_WRAPPER);
        expect(plateName(app.root)).toBe(wrapperById(DEFAULT_WRAPPER)!.name.en);
        expect(page().style.getPropertyValue('--th-accent')).toBe(wrapperById(DEFAULT_WRAPPER)!.theme!.accent);
    });

    it("a paid gift whose payment is seen while the default wrapper's scene is drawn keeps it, when the paid wrapper's scene is not here", async () => {
        // The default wrapper's scene comes; the paid one's never does.
        forgetScenes();
        setSceneLoader(id => (id === DEFAULT_WRAPPER ? defOf(id) : Promise.reject(new Error('gone'))));
        const maker = plainGift(new Uint8Array(16).fill(0x34));
        const offer = { sats: 50_000n, payTo: maker.address };
        setOfferForDev('mecha', offer);
        const secret = newSecret();
        const pkh = plainGift(secret).pkh;
        const chain = createDemoChain({ delayMs: 1 });
        // Empty at first: the default wrapper is drawn; then funded, paid.
        app = openLink({ version: 1, secret, wrapper: 'mecha' }, chain);
        await until(() => main(app!.root).querySelector('.plate') !== null && page().dataset.wears === DEFAULT_WRAPPER);
        await flush(12);
        chain.fund(plainGift(secret).address, 8888n, {
            tx: { inputs: ['76a914' + '11'.repeat(20) + '88ac'], outputs: [{ sats: 0n, script: '6a' + stampOpReturnRaw('mecha', pkh) }, { sats: 8888n, script: p2pkh(pkh) }, { sats: offer.sats, script: p2pkh(maker.pkh) }] },
        });
        await until(() => main(app!.root).querySelector('.tap') !== null);
        await until(() => vi.mocked(entitlement).mock.calls.length >= 1);
        await flush(20);
        expect(page().dataset.wears).toBe(DEFAULT_WRAPPER);
        expect(main(app.root).querySelector('.stage--bare')).toBeNull();
    });

    it("a timed gift whose payment is seen before its time keeps the default wrapper drawn, when the paid wrapper's scene is not here", async () => {
        setTimedGiftsForTests(true);
        try {
            forgetScenes();
            setSceneLoader(id => (id === DEFAULT_WRAPPER ? defOf(id) : Promise.reject(new Error('gone'))));
            const maker = plainGift(new Uint8Array(16).fill(0x35));
            const offer = { sats: 50_000n, payTo: maker.address };
            setOfferForDev('mecha', offer);
            // Three days before the time: the gift waits, its wrapper on the stage.
            const T = T_2027;
            const tip = T + LAG_SECONDS - 3 * 86400;
            const chain = createDemoChain({ delayMs: 1 });
            chain.setClock(Array.from({ length: 11 }, (_, i) => tip - (10 - i) * 600), 900_000);
            setClockSource(async () => (await chain.chainTime()).time);
            const secret = newSecret();
            const at = lockedPlace(deriveKey(secret), T);
            const p2sh = 'a914' + [...at.hash].map(b => b.toString(16).padStart(2, '0')).join('') + '87';
            chain.fund(at.address, 8888n, {
                tx: { inputs: ['76a914' + '11'.repeat(20) + '88ac'], outputs: [{ sats: 0n, script: '6a' + stampOpReturnRaw('mecha', at.hash) }, { sats: 8888n, script: p2sh }, { sats: offer.sats, script: p2pkh(maker.pkh) }] },
            });
            app = openLink({ version: 1, secret, wrapper: 'mecha', opensAt: T }, chain);
            await until(() => main(app!.root).querySelector('.plate') !== null);
            await until(() => vi.mocked(entitlement).mock.calls.length >= 1);
            expect(vi.mocked(entitlement).mock.calls.map(([a]) => a.wrapper)).toEqual(['mecha']);
            await expect(vi.mocked(entitlement).mock.results[0]!.value).resolves.toBe('paid');
            await flush(20);
            expect(plateName(app.root)).toBe(wrapperById(DEFAULT_WRAPPER)!.name.en);
            expect(main(app.root).querySelector('.stage--bare')).toBeNull();
        } finally {
            setTimedGiftsForTests(false);
            setClockSource(null);
        }
    });

    it("a riddle with no lock's scene: the lock's shelf look, the question, and the right answer opens the gift", async () => {
        noScenes();
        const chain = createDemoChain({ delayMs: 1 });
        const link = { version: 1 as const, secret: newSecret(), wrapper: 'snowbox', riddle: 'What says meow?' };
        chain.fund(plainOf(await unlockKey(link, 'cat')).address, 8888n);
        app = openLink(link, chain);
        await until(() => main(app!.root).querySelector('.screen-locked') !== null);
        expect(page().dataset.wears).toBe(LOCK_WRAPPER.id);
        expect(plateName(app.root)).toBe(LOCK_WRAPPER.name.en);
        // The lock has no still picture of its own: its ribbon alone, and no picture is asked for.
        expect(main(app.root).querySelector('.stage--bare .ribbon')).not.toBeNull();
        expect(main(app.root).querySelector('.stage-still')).toBeNull();
        expect(main(app.root).textContent).toContain('What says meow?');
        type(main(app.root).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        (main(app.root).querySelector('.riddle-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => main(app!.root).querySelector('.screen-locked') === null && main(app!.root).querySelector('.tap') !== null);
        expect(page().dataset.wears).toBe('snowbox');
        expect(plateName(app.root)).toBe('Snow box');
    }, 30_000);
});

describe("a gift's record with no scene", () => {
    /** Take the gift on screen home, and wait for its record. */
    async function takeHome(root: HTMLElement): Promise<void> {
        (main(root).querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        buttonByText(main(root), t('pkg.take')).click();
        await flush();
        type(main(root).querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main(root).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => loadKept().length > 0);
    }

    it('keeps the look and the picture the gift wore, as the scene would have given them', async () => {
        noScenes();
        const chain = createDemoChain({ delayMs: 1 });
        const secret = newSecret();
        const address = plainGift(secret).address;
        chain.fund(address, 50_000n);
        app = openLink({ version: 1, secret, wrapper: 'claw', recipe: '1cd' }, chain);
        await until(() => main(app!.root).querySelector('.tap') !== null);
        await takeHome(app.root);
        expect(loadKept()[0]!.dress).toBe('1cd');
        expect(loadKept()[0]!.pick).toBe(pickOf(picked(wrapperById('claw')!, giftNumber(address))));
    });

    it('a paid wrapper not paid for keeps no look: it was not worn', async () => {
        noScenes();
        setOfferForDev('mecha', { sats: 50_000n, payTo: plainGift(new Uint8Array(16).fill(0x35)).address });
        const chain = createDemoChain({ delayMs: 1 });
        const secret = newSecret();
        chain.fund(plainGift(secret).address, 50_000n);
        app = openLink({ version: 1, secret, wrapper: 'mecha', recipe: '1cd' }, chain);
        await until(() => main(app!.root).querySelector('.tap') !== null);
        await flush(12);
        await takeHome(app.root);
        expect(loadKept()[0]!.wrapper).toBe('mecha');
        expect(loadKept()[0]!.dress).toBeUndefined();
        expect(loadKept()[0]!.pick).toBeUndefined();
    });
});

describe('the create step with no scene', () => {
    it('keeps the look the giver chose, stands the still picture on the stage, and writes the look into the link', async () => {
        const asked = noScenes();
        draft.wrapper = 'snowbox';
        draft.recipe = '1cdftsq';
        app = boot();
        await until(() => app!.root.querySelector('.screen-create') !== null);
        expect(asked).toContain('snowbox');
        expect(draft.recipe).toBe('1cdftsq');
        const show = app.root.querySelector('.showroom') as HTMLElement;
        expect(show.querySelector('.stage-still')?.getAttribute('src')).toContain('snowbox');
        // A frame of the scene's size from the start, the ribbon under the picture.
        expect(show.querySelector('.stage--bare .ribbon')).not.toBeNull();
        expect((show.querySelector('.stage--bare') as HTMLElement).style.getPropertyValue('aspect-ratio')).toBe(`${wrapperById('snowbox')!.size[0]} / ${wrapperById('snowbox')!.size[1]}`);
        expect((app.root.querySelector('.btn-preview') as HTMLElement).hidden).toBe(true);
        expect((show.querySelector('.plate-name')?.textContent ?? '').trim()).toBe('Snow box');
        const dress = app.root.querySelector('details.dress') as HTMLElement;
        expect(dress.querySelectorAll('.swatch').length).toBeGreaterThan(1);
        expect((dress.querySelector('.check--quiet') as HTMLElement).hidden).toBe(false);
        expect((dress.querySelector('#f-quiet') as HTMLInputElement).checked).toBe(true);
        expect(page().style.getPropertyValue('--th-accent')).toBe('#0074C2');
        await createGift(app.root, '20', 'hi');
        const made = getMade()!;
        expect(made.wrapper).toBe('snowbox');
        expect(decodeFragment(made.link.slice(made.link.indexOf('#')))!.recipe).toBe('1cdftsq');
    });

    it('a scene that arrives for a wrapper no longer chosen puts up nothing; the one still chosen is put up when it comes', async () => {
        draft.wrapper = 'snowbox';
        app = boot();
        await until(() => app!.root.querySelector('.screen-create .showroom .stage:not(.stage--bare)') !== null);
        const net = heldScenes();
        const pick = (id: string): void => (app!.root.querySelector(`.pick[data-id="${id}"]`) as HTMLButtonElement).click();
        const show = () => app!.root.querySelector('.showroom') as HTMLElement;
        pick('lixi');
        expect(net.asked).toContain('lixi');
        expect(show().querySelector('.stage-still')?.getAttribute('src')).toContain('lixi');
        pick('mecha');
        expect(show().querySelector('.stage-still')?.getAttribute('src')).toContain('mecha');
        const plateEl = show().querySelector('.plate');
        net.give('lixi');
        await flush(8);
        expect(sceneIfHere('lixi')).toBeDefined();
        // Nothing was put up again: the same plate stands.
        expect(show().querySelector('.plate')).toBe(plateEl);
        expect(show().querySelector('.stage--bare')).not.toBeNull();
        expect(show().querySelector('.stage-still')?.getAttribute('src')).toContain('mecha');
        expect(draft.wrapper).toBe('mecha');
        net.give('mecha');
        await until(() => show().querySelector('.stage:not(.stage--bare)') !== null);
        expect(show().querySelector('.stage-still')).toBeNull();
        expect((show().querySelector('.plate-name')?.textContent ?? '').trim()).toBe('Mecha capsule');
        expect((app.root.querySelector('.btn-preview') as HTMLElement).hidden).toBe(false);
        // A scene asked for earlier that comes after the chosen one was put up changes nothing.
        pick('fold');
        pick('cake');
        net.give('cake');
        await until(() => (show().querySelector('.plate-name')?.textContent ?? '').trim() === 'Cake box' && show().querySelector('.stage:not(.stage--bare)') !== null);
        const shown = show().querySelector('.plate');
        net.give('fold');
        await flush(8);
        expect(show().querySelector('.plate')).toBe(shown);
    });

    it('a scene that never comes leaves the still, and the gift is made all the same', async () => {
        draft.wrapper = 'snowbox';
        app = boot();
        await until(() => app!.root.querySelector('.screen-create .showroom .stage:not(.stage--bare)') !== null);
        const net = heldScenes();
        (app.root.querySelector('.pick[data-id="lixi"]') as HTMLButtonElement).click();
        net.fail('lixi');
        await flush(8);
        expect(app.root.querySelector('.showroom .stage-still')?.getAttribute('src')).toContain('lixi');
        await createGift(app.root, '20');
        expect(getMade()!.wrapper).toBe('lixi');
        expect(app.root.querySelector('.screen-created')).not.toBeNull();
    });
});

/** The page's loaders as `src/main.ts` builds them, over a stand-in heavy piece that counts the gift screens it mounts. */
function loaders() {
    const count = { packages: 0 };
    const built = pieces(async () => ({
        mountPackage: (...a: Parameters<typeof ALL.mountPackage>) => {
            count.packages++;
            return ALL.mountPackage(...a);
        },
        giver: async () => ({ mountCreate: ALL.mountCreate, mountCreated: ALL.mountCreated }),
    }));
    return { count, ...built };
}
function startWith(load: ReturnType<typeof loaders>['loadScreens'], chain: DemoChain = createDemoChain({ delayMs: 1 })): HTMLElement {
    const root = document.createElement('div');
    root.id = 'app';
    document.body.append(root);
    stop = startApp(root, chain, undefined, load);
    return root;
}
const retry = (root: ParentNode): HTMLElement | null => main(root).querySelector('.screen-wait .warning');

describe('the screen after Create never waits for a scene', () => {
    it('drawn again by a language change, a cleared address and Back while no scene can be fetched: its screen, never an error', async () => {
        history.replaceState({ gift: 'create' }, '', '/');
        const { loadScreens } = loaders();
        const root = startWith(loadScreens);
        await until(() => main(root).querySelector('.screen-create') !== null);
        await createGift(root, '25');
        await until(() => main(root).querySelector('.screen-created') !== null);
        const link = getMade()!.link;
        // From here no scene arrives: each ask waits for ever.
        heldScenes();
        setLang('vi');
        await flush();
        expect(retry(root)).toBeNull();
        expect(main(root).querySelector('.screen-created')).not.toBeNull();
        setLang('en');
        await flush();
        history.replaceState(null, '', '/#not-a-gift');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await flush();
        history.replaceState(null, '', '/');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await flush();
        expect(retry(root)).toBeNull();
        expect(main(root).querySelector('.screen-created')).not.toBeNull();
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
        await flush();
        expect(retry(root)).toBeNull();
        expect(main(root).querySelector('.screen-created')).not.toBeNull();
        expect(getMade()!.link).toBe(link);
    });

    it('drawn with the scenes failing: the made gift and its link are on the screen', async () => {
        history.replaceState({ gift: 'create' }, '', '/');
        noScenes();
        const { loadScreens } = loaders();
        const root = startWith(loadScreens);
        await until(() => main(root).querySelector('.screen-create') !== null);
        await createGift(root, '25');
        await until(() => main(root).querySelector('.screen-created') !== null);
        expect(retry(root)).toBeNull();
        expect(main(root).querySelector('.stage--bare')).not.toBeNull();
        expect(main(root).querySelector('.stage--bare .stage-still')?.getAttribute('src')).toMatch(new RegExp(`^/thumbs/${getMade()!.wrapper}\\.webp`));
        expect(getMade()).not.toBeNull();
    });
});

describe("a gift's screen waits for its scenes", () => {
    function giftLink(): { chain: DemoChain; link: PackageLink } {
        const chain = createDemoChain({ delayMs: 1 });
        const secret = newSecret();
        chain.fund(plainGift(secret).address, 8888n);
        const link = { version: 1 as const, secret, wrapper: 'snowbox' };
        const url = encodeLink(link, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        return { chain, link };
    }

    it('drawn once its scene is here, then once only', async () => {
        const net = heldScenes();
        const { chain } = giftLink();
        const { loadScreens, count } = loaders();
        const root = startWith(loadScreens, chain);
        await flush(12);
        expect(net.asked).toEqual(['snowbox']);
        expect(count.packages).toBe(0);
        expect(main(root).querySelector('.screen-wait')).not.toBeNull();
        net.give('snowbox');
        await until(() => count.packages === 1);
        await until(() => main(root).querySelector('.tap') !== null);
        expect(main(root).querySelector('.stage--bare')).toBeNull();
        await flush(12);
        expect(count.packages).toBe(1);
    });

    it('drawn after the most it may wait, in the shelf look, and not drawn again when the scene comes later', async () => {
        setSceneWaitForTests(30);
        const net = heldScenes();
        const { chain } = giftLink();
        const { loadScreens, count } = loaders();
        const root = startWith(loadScreens, chain);
        await until(() => count.packages === 1);
        await until(() => main(root).querySelector('.tap') !== null);
        expect(main(root).querySelector('.stage--bare')).not.toBeNull();
        const plateEl = main(root).querySelector('.plate');
        net.give('snowbox');
        await flush(20);
        expect(count.packages).toBe(1);
        expect(main(root).querySelector('.plate')).toBe(plateEl);
    });

    it('drawn at once, with no wait, when its scene is already here', async () => {
        const { chain } = giftLink();
        // The tests' own loader: here as soon as asked.
        const root = (() => {
            app = boot(chain);
            return app.root;
        })();
        expect(main(root).querySelector('.screen-wait')).toBeNull();
        expect(main(root).querySelector('.plate')).not.toBeNull();
    });
});
