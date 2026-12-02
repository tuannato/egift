/*
 * A link that holds several gifts: whoever has the link can take every one of them, so a gift is never sent to the
 * place of another gift of the same link (it would only wait there for anyone with the link). Refused in the take
 * form, with its own reason, and in the core with what the page hands it; a link to one gift is as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    return { ...real, takeHome: vi.fn(real.takeHome) };
});

import { createDemoChain, deriveKey, encodeLink, lockedPlace, newSecret, plainPlace, riddleRoot, setTimedGiftsForTests, takeHome } from '../core';
import type { DemoChain, PackageLink } from '../core';
import { T_2027 } from '../core/testkit';
import { t } from '../i18n';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { LAG_SECONDS, setClockSource } from './timed';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.mocked(takeHome).mockClear();
});
afterEach(() => {
    app?.stop();
    app = null;
    setTimedGiftsForTests(null);
    setClockSource(null);
    vi.restoreAllMocks();
});

const home = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
const main = (a: Booted): HTMLElement => a.root.querySelector('main') as HTMLElement;
const text = (a: Booted): string => main(a).textContent ?? '';
/** What is on the page to be read: text inside something hidden does not count. */
const shown = (a: Booted): string => {
    const copy = main(a).cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[hidden]').forEach(x => x.remove());
    return copy.textContent ?? '';
};
async function until(ok: () => boolean, ms = 12000): Promise<void> {
    const t0 = Date.now();
    while (!ok() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 10));
    if (!ok()) throw new Error('waited in vain');
}
function openAt(link: PackageLink, chain: DemoChain): Booted {
    const url = encodeLink(link, 'https://egift.cash');
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    app = boot(chain);
    return app;
}
/** The gift on screen opened, and its take form shown. */
async function toForm(a: Booted): Promise<HTMLInputElement> {
    await until(() => main(a).querySelector('.tap') !== null);
    (main(a).querySelector('.tap') as HTMLButtonElement).click();
    await flush();
    [...a.root.querySelectorAll('button')].find(x => x.textContent === t('common.skip'))?.click();
    await flush(12);
    buttonByText(main(a), t('pkg.take')).click();
    await flush();
    return main(a).querySelector('#th-addr') as HTMLInputElement;
}
const go = (a: Booted): HTMLButtonElement => buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go'));
/** What the form says of an address typed into it, and whether it may be sent to. */
async function says(a: Booted, box: HTMLInputElement, to: string): Promise<'own' | 'link' | 'ok' | 'other'> {
    type(box, to);
    await flush();
    const s = shown(a);
    if (s.includes(t('take.addr.own'))) return 'own';
    if (s.includes(t('take.addr.link'))) return 'link';
    return go(a).disabled ? 'other' : 'ok';
}
/** Take the gift on screen home, then hand the core what the page handed it, with another gift's place as the destination. */
async function coreRefuses(a: Booted, box: HTMLInputElement, other: string): Promise<void> {
    type(box, home);
    await flush();
    go(a).click();
    await until(() => text(a).includes(t('take.done.title')));
    const p = vi.mocked(takeHome).mock.calls[0]![0];
    const sends = vi.spyOn(a.chain, 'broadcast');
    const before = (await a.chain.read(other)).xecSats;
    const r = await takeHome({ ...p, to: other });
    expect(r).toMatchObject({ kind: 'error', code: 'bad-address' });
    expect(sends).not.toHaveBeenCalled();
    expect((await a.chain.read(other)).xecSats).toBe(before);
}

describe('a link shared by several: never to another gift of the same link', () => {
    it('without a time: another gift\'s place is refused in the form, with its reason, and in the core; the gift\'s own is "own"; a wallet is fine', async () => {
        const chain = createDemoChain({ delayMs: 2 });
        const secret = newSecret();
        const places = Array.from({ length: 9 }, (_, i) => plainPlace(deriveKey(secret, i)));
        for (let i = 0; i < 3; i++) chain.fund(places[i]!.address, 5_000n + BigInt(i));
        const a = openAt({ version: 1, secret, wrapper: 'snowbox', many: true }, chain);
        const box = await toForm(a);
        // The first gift still there is the one on screen.
        expect(await says(a, box, places[0]!.address)).toBe('own');
        for (const p of places.slice(1)) {
            expect(await says(a, box, p.address)).toBe('link');
            expect(go(a).disabled).toBe(true);
        }
        // However it is spelled.
        expect(await says(a, box, places[1]!.address.replace('ecash:', '').toUpperCase())).toBe('link');
        expect(await says(a, box, home)).toBe('ok');
        await coreRefuses(a, box, places[1]!.address);
    });

    it('a link of 45 (its count): every one of its places is refused, one as the gift\'s own and the other 44 as the link\'s, and in the core', async () => {
        const chain = createDemoChain({ delayMs: 2 });
        const secret = newSecret();
        const places = Array.from({ length: 45 }, (_, i) => plainPlace(deriveKey(secret, i)));
        for (const p of places) chain.fund(p.address, 3_000n);
        const a = openAt({ version: 1, secret, wrapper: 'signal', many: true, count: 45 }, chain);
        const box = await toForm(a);
        const said: string[] = [];
        for (const p of places) said.push(await says(a, box, p.address));
        expect(said.filter(s => s === 'own')).toHaveLength(1);
        expect(said.filter(s => s === 'link')).toHaveLength(44);
        const other = places[said.indexOf('link')]!.address;
        await coreRefuses(a, box, other);
    });

    it('with a time, once it is open: another gift\'s timed place and its plain address are the link\'s; the plain address of its own key is "own"', async () => {
        setTimedGiftsForTests(true);
        const T = T_2027;
        const chain = createDemoChain({ delayMs: 2 });
        const tip = T + LAG_SECONDS + 86400;
        chain.setClock(Array.from({ length: 11 }, (_, i) => tip - (10 - i) * 600), 900_000);
        setClockSource(async () => (await chain.chainTime()).time);
        const secret = newSecret();
        const keys = Array.from({ length: 9 }, (_, i) => deriveKey(secret, i));
        for (let i = 0; i < 3; i++) chain.fund(lockedPlace(keys[i]!, T).address, 5_000n + BigInt(i));
        const a = openAt({ version: 1, secret, wrapper: 'snowbox', many: true, opensAt: T }, chain);
        const box = await toForm(a);
        expect(await says(a, box, lockedPlace(keys[0]!, T).address)).toBe('own');
        expect(await says(a, box, plainPlace(keys[0]!).address)).toBe('own');
        expect(await says(a, box, lockedPlace(keys[1]!, T).address)).toBe('link');
        expect(await says(a, box, plainPlace(keys[8]!).address)).toBe('link');
        await coreRefuses(a, box, lockedPlace(keys[2]!, T).address);
    });

    it('with a riddle and no time: another gift of the answer (a place the link names) is refused, in the form and in the core', async () => {
        const chain = createDemoChain({ delayMs: 2 });
        const secret = newSecret();
        const root = await riddleRoot(secret, 'cat');
        const places = [0, 1].map(i => plainPlace(deriveKey(root, i)));
        for (const p of places) chain.fund(p.address, 4_000n);
        const a = openAt({ version: 1, secret, wrapper: 'snowbox', riddle: 'What says meow?', many: true, spots: places.map(p => p.hash) }, chain);
        await until(() => main(a).querySelector('#rd-answer') !== null);
        type(main(a).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
        const box = await toForm(a);
        expect(await says(a, box, places[0]!.address)).toBe('own');
        expect(await says(a, box, places[1]!.address)).toBe('link');
        await coreRefuses(a, box, places[1]!.address);
    }, 40000);
});

describe('a link to one gift: as it was', () => {
    it('its own place is "own", a wallet is fine, and the core is handed nothing to avoid', async () => {
        const chain = createDemoChain({ delayMs: 2 });
        const secret = newSecret();
        const place = plainPlace(deriveKey(secret));
        chain.fund(place.address, 6_000n);
        const a = openAt({ version: 1, secret, wrapper: 'snowbox' }, chain);
        const box = await toForm(a);
        expect(await says(a, box, place.address)).toBe('own');
        // A gift of another link, or the plain address of index 1 of the same secret, is not this link's: allowed.
        expect(await says(a, box, plainPlace(deriveKey(secret, 1)).address)).toBe('ok');
        expect(await says(a, box, home)).toBe('ok');
        go(a).click();
        await until(() => text(a).includes(t('take.done.title')));
        expect(vi.mocked(takeHome).mock.calls[0]![0].avoid).toBeUndefined();
        expect((await chain.read(home)).xecSats).toBeGreaterThan(0n);
    });
});
