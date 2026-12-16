/**
 * "What is eCash?" on every screen of a shared link (several gifts behind one link, a riddle's group): the same as a
 * plain link's, and one thing more. Another gift may take this one's place while the person looks: a sheet over it is
 * gone before the new gift is drawn, and the focus lands on the line that says so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
const told = vi.hoisted(() => [] as unknown[]);
vi.mock('./storyEntry', async orig => {
    const real = await orig<typeof import('./storyEntry')>();
    return {
        ...real,
        storyAllow: (f: Parameters<typeof real.storyAllow>[0]) => {
            told.push(f);
            return real.storyAllow(f);
        },
    };
});

import '../i18n/all';
import { createDemoChain, encodeLink, newSecret } from '../core';
import type { DemoChain, PackageLink } from '../core';
import { plainGift } from '../core/testkit';
import { setLang, t } from '../i18n';
import { story as ecash } from '../stories/beats-ecash';
import { destroyCapsules } from './capsule';
import { setSwitchJitterForTests } from './screens/switch';
import { closeStory, setStoryLiveForTests, setStoryLoaders, type StoryFacts, type StoryLoaders } from './storyEntry';
import { words as en } from './storyWords/storyWords-ecash-en';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    told.length = 0;
});
afterEach(() => {
    closeStory();
    app?.stop();
    app = null;
    destroyCapsules();
    setStoryLoaders(null);
    setStoryLiveForTests(null);
    setSwitchJitterForTests(300, 1200);
    vi.restoreAllMocks();
    setLang('en');
});

function loaders(): StoryLoaders & { calls: number } {
    const l = {
        calls: 0,
        player: () => (l.calls++, import('./story')),
        story: () => (l.calls++, Promise.resolve(ecash)),
        words: () => (l.calls++, Promise.resolve(en)),
    };
    return l;
}
const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
const pill = (): HTMLButtonElement => document.querySelector('.story-pill') as HTMLButtonElement;
const sheet = (): HTMLElement | null => document.querySelector('.story');
const last = (): StoryFacts => told.at(-1) as StoryFacts;
const takeBtn = (): HTMLButtonElement | undefined => [...main().querySelectorAll<HTMLButtonElement>('.below button')].find(b => b.textContent === t('pkg.take'));
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out: ' + (document.body.textContent ?? '').slice(0, 300));
        await new Promise(r => setTimeout(r, 10));
    }
}
function sharedLink(extra: Partial<PackageLink> = {}): { link: PackageLink; chain: DemoChain; addresses: string[] } {
    const chain = createDemoChain({ delayMs: 5 });
    const secret = newSecret();
    const addresses = [0, 1, 2].map(i => plainGift(secret, i).address);
    [5_000n, 6_000n, 7_000n].forEach((s, i) => chain.fund(addresses[i]!, s));
    return { link: { version: 1, secret, wrapper: 'lixi', many: true, ...extra }, chain, addresses };
}
function openLink(link: PackageLink, chain: DemoChain): void {
    const url = encodeLink(link, location.origin);
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    app = boot(chain, { stay: true });
}
async function unwrap(): Promise<void> {
    await until(() => main().querySelector('.tap') !== null);
    await flush(6);
    (main().querySelector('.tap') as HTMLButtonElement).click();
    await flush();
    [...main().querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
    await until(() => takeBtn() !== undefined);
    await flush();
}
async function openSheet(): Promise<void> {
    pill().click();
    await until(() => sheet() !== null);
    await flush();
}

describe('every state of a shared link', () => {
    it('wrapped, open, "done": the facts are the table\'s, of the kind "shared", and the control is shown', async () => {
        const g = sharedLink();
        openLink(g.link, g.chain);
        await until(() => main().querySelector('.tap') !== null);
        await flush(6);
        expect(last()).toMatchObject({ kind: 'shared', state: 'funded', opened: false });
        expect(pill().hidden).toBe(false);
        await unwrap();
        expect(last()).toMatchObject({ kind: 'shared', opened: true, revealed: true, finished: false });
        expect(pill().hidden).toBe(false);
        expect(pill().disabled).toBe(false);
        takeBtn()!.click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main().querySelector('.done') !== null);
        await flush();
        expect(last()).toMatchObject({ kind: 'shared', finished: true, whole: true, tookHere: true });
        expect(pill().hidden).toBe(false);
        expect(told.every(f => (f as StoryFacts).kind === 'shared')).toBe(true);
    });

    it('a riddle\'s question for a group of gifts reads as a shared link: hidden while only plain links are live, shown once shared ones are', async () => {
        const chain = createDemoChain({ delayMs: 1 });
        const link: PackageLink = { version: 1, secret: newSecret(), wrapper: 'lixi', riddle: 'meow?', many: true };
        setStoryLiveForTests(['plain', 'done:plain', 'done:shared']);
        openLink(link, chain);
        await flush(12);
        expect(main().querySelector('input')).not.toBeNull();
        expect(pill().hidden).toBe(true);
        app!.stop();
        app = null;
        destroyCapsules();
        resetPage('en');
        openLink(link, chain);
        await flush(12);
        expect(main().querySelector('input')).not.toBeNull();
        expect(pill().hidden).toBe(false);
    });

    it('a chain of automatic takes running for the person, the screen drawn again: not pressable, and a press opens nothing', async () => {
        setSwitchJitterForTests(400, 400);
        const g = sharedLink();
        openLink(g.link, g.chain);
        await unwrap();
        g.chain.nextVerdict('conflict', 5);
        takeBtn()!.click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => (main().textContent ?? '').includes(t('take.switching')));
        setLang('de');
        await flush();
        expect(last().locked).toBe(true);
        expect(pill().disabled).toBe(true);
        const l = loaders();
        setStoryLoaders(l);
        pill().disabled = false;
        pill().click();
        await flush();
        expect(l.calls).toBe(0);
    });
});

describe('another gift takes this one\'s place under the sheet', () => {
    it('the sheet is gone before the new gift is drawn; the focus is on the line that says so, never on the button that waits', async () => {
        setStoryLoaders(loaders());
        const g = sharedLink();
        openLink(g.link, g.chain);
        await unwrap();
        const first = last().addr;
        await openSheet();
        const inertAtSwap: boolean[] = [];
        const obs = new MutationObserver(() => {
            if (main().querySelector('.swap-note') !== null) inertAtSwap.push([...document.body.children].some(e => e.hasAttribute('inert')));
        });
        obs.observe(main(), { childList: true, subtree: true });
        g.chain.steal(first);
        await until(() => main().querySelector('.swap-note') !== null);
        await flush(6);
        obs.disconnect();
        expect(last().addr).not.toBe(first);
        expect(sheet()).toBeNull();
        expect(inertAtSwap.every(x => !x)).toBe(true);
        expect(document.activeElement).toBe(main().querySelector('.swap-note'));
        // "Take it home" waits a moment after the switch: the sheet's row never puts the focus on it meanwhile.
        const take = takeBtn()!;
        expect(take.disabled).toBe(true);
        await openSheet();
        (document.querySelector('.story .story-go') as HTMLButtonElement).click();
        await flush();
        expect(sheet()).toBeNull();
        expect(document.activeElement).not.toBe(take);
        expect(document.activeElement).toBe(main().querySelector('.amount-block'));
    });
});

describe('an automatic take that is not made', () => {
    it('the gift the chain moved to holds a token by the time its form reads it: nothing is taken, and over the form waiting for a press the control is pressable', async () => {
        const g = sharedLink();
        g.chain.describe('a1'.repeat(32), { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
        openLink(g.link, g.chain);
        await unwrap();
        const a = last().addr;
        // Each other gift gets a token just after the chain's own look at it: the form's read sees it, the look did not.
        const read = g.chain.read.bind(g.chain);
        const seen = new Set<string>();
        let looked = false;
        g.chain.read = async (address: string) => {
            const r = await read(address);
            if (looked && address !== a && !seen.has(address)) {
                seen.add(address);
                g.chain.fund(address, 546n, { tokenInfo: { tokenId: 'a1'.repeat(32), kind: 'alp', atoms: 5n, baton: false } });
            }
            return r;
        };
        g.chain.nextVerdict('conflict', 5);
        takeBtn()!.click();
        await flush();
        type(main().querySelector('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
        looked = true;
        buttonByText(main().querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => last().autoTake === false && main().querySelector('#th-addr') !== null && told.some(f => (f as StoryFacts).autoTake));
        await flush(20);
        expect(main().querySelector('.done')).toBeNull();
        expect(last()).toMatchObject({ autoTake: false, locked: false });
        expect(pill().hidden).toBe(false);
        expect(pill().disabled).toBe(false);
    }, 40_000);
});

describe('a press on the open wrapper', () => {
    it('on a gift of a shared link drawn in a wrapper with a story: opens it as the control does', async () => {
        const l = loaders();
        setStoryLoaders(l);
        const g = sharedLink({ wrapper: 'ecash' });
        openLink(g.link, g.chain);
        await unwrap();
        await new Promise(r => setTimeout(r, 850));
        const art = main().querySelector('.stage-card') as HTMLElement;
        art.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 40, clientY: 40 }));
        art.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 40, clientY: 40 }));
        await until(() => sheet() !== null);
        expect(last()).toMatchObject({ kind: 'shared', drawn: 'ecash' });
        expect(l.calls).toBe(3);
    });
});
