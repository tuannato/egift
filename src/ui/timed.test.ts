/**
 * What the screens do with a timed gift, as far as money goes: nothing may go wrong. (The screens themselves, the
 * countdown and the create panel are held in `timedScreens.test.ts`.)
 *
 * - While timed gifts are switched off, a timed link is refused like a link that cannot be read, and a
 *   timed gift cannot be funded from the created screens.
 * - Switched on (through the test seam), every screen works with the gift's own place, the `ecash:p…` address of
 *   its lock, and never with the plain address of its key.
 * - Whatever the switch says, a created screen funds only where the written link says the gift is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoChain, deriveKey, encodeLink, lockedPlace, plainPlace, setTimedGiftsForTests, stampedFundLinks, fundLinks, batchFundLinks } from '../core';
import type { DemoChain, Place } from '../core';
import { T_2027 } from '../core/testkit';
import { t } from '../i18n';
import type { Ctx } from './ctx';
import { loadSent, rememberSent } from './kept';
import { mountCreated } from './screens/all';
import { qrPanel } from './screens/qr';
import { getBatch, getMade, setBatch, setMade } from './session';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { setClockSource } from './timed';

const T = T_2027;
const SECRET = Uint8Array.from({ length: 16 }, (_, i) => i);
const ORIGIN = 'https://egift.cash';
const key = deriveKey(SECRET);
const timed = lockedPlace(key, T);
const plain = plainPlace(key);
const TIMED_FRAG = '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA';
const PLAIN_FRAG = '#1.0.AAECAwQFBgcICQoLDA0ODw.snowbox';
/** A clock on which the lock time is long past, and one on which it has not come. */
const AFTER = Array.from({ length: 11 }, (_, i) => T + 1 + i);
const BEFORE = Array.from({ length: 11 }, (_, i) => T - 7000 + i * 600);

let app: Booted | null = null;
let stop: (() => void) | null = null;
const opened: string[] = [];
const main = (a: Booted): HTMLElement => a.root.querySelector('main') as HTMLElement;
const until = async (ok: () => boolean, ms = 4000): Promise<void> => {
    const t0 = Date.now();
    while (!ok() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 10));
};

beforeEach(() => {
    resetPage('en');
    opened.length = 0;
    vi.spyOn(window, 'open').mockImplementation(((url: string) => {
        opened.push(url);
        return null;
    }) as typeof window.open);
});
afterEach(() => {
    app?.stop();
    app = null;
    stop?.();
    stop = null;
    setTimedGiftsForTests(null);
    setClockSource(null);
    vi.restoreAllMocks();
});

/** Open the gift on screen, and pass over the wrapper's opening. */
async function reveal(a: Booted): Promise<void> {
    (a.root.querySelector('.tap') as HTMLButtonElement).click();
    await flush();
    [...a.root.querySelectorAll('button')].find(x => x.textContent === t('common.skip'))?.click();
    await flush(12);
}

function openAt(frag: string, chain: DemoChain): Booted {
    history.replaceState(null, '', '/' + frag);
    app = boot(chain);
    return app;
}

describe('opening a timed link', () => {
    it('switched off: refused with the screen of a link that cannot be read, and the network is asked nothing', async () => {
        setTimedGiftsForTests(false);
        const chain = createDemoChain({ delayMs: 5 });
        chain.setClock(AFTER);
        chain.fund(timed.address, 8_888n);
        const reads = vi.spyOn(chain, 'read');
        const a = openAt(TIMED_FRAG, chain);
        await flush(12);
        expect(a.root.querySelector('.screen-invalid')).not.toBeNull();
        expect(main(a).textContent).toContain(t('pkg.invalid.title'));
        expect(a.root.querySelector('.screen-package')).toBeNull();
        expect(reads).not.toHaveBeenCalled();
        // The very screen a link that cannot be read gets.
        const seen = main(a).textContent;
        a.stop();
        resetPage('en');
        const b = openAt('#1.0.not-a-link', createDemoChain());
        await flush(12);
        expect(main(b).textContent).toBe(seen);
    });

    it('switched off: the same link without its time is a plain link, and opens as one', async () => {
        setTimedGiftsForTests(false);
        const chain = createDemoChain({ delayMs: 5 });
        chain.fund(plain.address, 8_888n);
        const a = openAt(PLAIN_FRAG, chain);
        await flush(12);
        expect(a.root.querySelector('.screen-package')).not.toBeNull();
        expect(a.root.querySelector('.screen-invalid')).toBeNull();
    });

    it('switched on: the gift is read at the address of its lock, shown under that reference, and taken home from there once the clock has passed', async () => {
        setTimedGiftsForTests(true);
        const chain = createDemoChain({ delayMs: 5 });
        chain.setClock(AFTER);
        chain.fund(timed.address, 8_888n);
        const reads = vi.spyOn(chain, 'read');
        const a = openAt(TIMED_FRAG, chain);
        await flush(12);
        expect(a.root.querySelector('.screen-package')).not.toBeNull();
        expect(a.root.querySelector('.screen-invalid')).toBeNull();
        // Asked about the timed place only: the plain address of the same key is never read.
        expect(reads.mock.calls.length).toBeGreaterThan(0);
        expect(reads.mock.calls.every(c => c[0] === timed.address)).toBe(true);
        await reveal(a);
        // The reference on the screen is the `p` address, shortened.
        expect(main(a).textContent).toContain('pzzd…ea0s');
        expect(main(a).textContent).not.toContain('qqw8…ym4e');
        // The QR of "this link" is the link as it was opened: its time is still in it.
        buttonByText(main(a), t('pkg.qr')).click();
        await flush();
        const want = qrPanel({ text: location.origin + '/snowbox/' + TIMED_FRAG }).querySelector('svg')!.outerHTML;
        expect(main(a).querySelector('.qr-panel svg')!.outerHTML).toBe(want);
        expect(want).not.toBe(qrPanel({ text: location.origin + '/snowbox/' + PLAIN_FRAG }).querySelector('svg')!.outerHTML);
        buttonByText(main(a), t('link.qr.hide')).click();
        await flush();
        // Home: one transaction from the timed place, 194 sats of fee.
        const home = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        type(main(a).querySelector('#th-addr') as HTMLInputElement, home);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main(a).textContent!.includes(t('take.done.title')));
        expect(main(a).textContent).toContain(t('take.done.title'));
        expect((await chain.read(home)).xecSats).toBe(8_888n - 194n);
        expect((await chain.read(timed.address)).kind).toBe('taken');
    });

    it('switched on: money at the plain address of the same key is not behind the lock; the safety net finds it, says so plainly, and it can be taken', async () => {
        setTimedGiftsForTests(true);
        const chain = createDemoChain({ delayMs: 5 });
        chain.setClock(BEFORE);
        chain.fund(plain.address, 8_888n);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => main(a).textContent!.includes(t('pkg.timed.plain')));
        expect(a.root.querySelector('.screen-timed')).not.toBeNull();
        // Nothing to open at the timed place: it has never held anything. The money is at the key's plain address.
        expect(main(a).querySelector('.tap')).toBeNull();
        expect(main(a).textContent).toContain(t('pkg.timed.plain'));
        expect(main(a).textContent).not.toContain('88.88');
        buttonByText(main(a), t('pkg.open')).click();
        await flush(12);
        // An ordinary gift from here on, at the plain address, though the chain's clock has not passed the time.
        expect(a.root.querySelector('.screen-timed')).toBeNull();
        await reveal(a);
        expect(main(a).textContent).toContain('qqw8…ym4e');
        const home = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        type(main(a).querySelector('#th-addr') as HTMLInputElement, home);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main(a).textContent!.includes(t('take.done.title')));
        expect((await chain.read(home)).xecSats).toBe(8_888n - 185n);
    });

    it('switched on: a take the network refuses as too early reads "not open yet", keeps the screen, loses nothing, and goes through when tried again later', async () => {
        setTimedGiftsForTests(true);
        const chain = createDemoChain({ delayMs: 5 });
        // Open by the clock this page read.
        chain.setClock(AFTER);
        chain.fund(timed.address, 8_888n);
        const a = openAt(TIMED_FRAG, chain);
        await flush(12);
        await reveal(a);
        const home = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        // The node that is asked to send it sees an older clock (a node behind, or a block undone): it refuses.
        chain.setClock(BEFORE);
        type(main(a).querySelector('#th-addr') as HTMLInputElement, home);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main(a).textContent!.includes(t('take.err.early')));
        expect(main(a).textContent).toContain(t('take.err.early'));
        // Never the general error, never "taken home", never "someone else took it".
        expect(main(a).textContent).not.toContain(t('take.err.generic'));
        expect(main(a).textContent).not.toContain(t('take.done.title'));
        expect(main(a).textContent).not.toContain(t('take.lost'));
        expect((await chain.read(timed.address)).xecSats).toBe(8_888n);
        expect((await chain.read(home)).kind).toBe('empty');
        // The screen is kept: the gift, the panel and its address are where they were, and the same press works later.
        expect(a.root.querySelector('.screen-timed')).toBeNull();
        expect((main(a).querySelector('#th-addr') as HTMLInputElement).value).toBe(home);
        chain.setClock(AFTER);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main(a).textContent!.includes(t('take.done.title')));
        expect((await chain.read(home)).xecSats).toBe(8_888n - 194n);
    });
});

describe('the created screens fund only where the written link says the gift is', () => {
    const ctx = (chain: DemoChain = createDemoChain()): Ctx => ({ chain, guard: async () => ({ refused: 'busy' }), nav: { toHome() {}, toCreate() {}, toCreated() {} } });
    function mount(c: Ctx = ctx()): HTMLElement {
        const root = document.createElement('div');
        document.body.append(root);
        stop = mountCreated(root, c);
        return root;
    }
    const plainLink = encodeLink({ version: 1, secret: SECRET, wrapper: 'snowbox' }, ORIGIN);
    const timedLink = encodeLink({ version: 1, secret: SECRET, wrapper: 'snowbox', opensAt: T }, ORIGIN);
    const one = (link: string, place: Place): void => setMade({ secret: SECRET, key, place, link, sats: 8_888n, wrapper: 'snowbox', saved: true });
    const fundButton = (root: HTMLElement): HTMLButtonElement | undefined => [...root.querySelectorAll('button')].find(b => b.textContent === t('created.fund.web')) as HTMLButtonElement | undefined;

    it('a gift whose link and place agree is funded at that place, as ever', () => {
        one(plainLink, plain);
        const root = mount();
        expect(root.querySelector('.screen-created')).not.toBeNull();
        fundButton(root)!.click();
        expect(opened).toEqual([fundLinks(plain, 8_888n).web]);
        expect(opened[0]).toContain('ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e?amount=88.88');
    });

    it('a place that is not the one the link gives: no funding control, no address, and the gift is let go', () => {
        const other = plainPlace(deriveKey(new Uint8Array(16).fill(9)));
        for (const [link, place] of [
            [plainLink, other], // another key's address
            [plainLink, timed], // a timed address under a plain link
            ['https://egift.cash/snowbox/#1.0.not-a-link', plain], // a link that does not read
        ] as const) {
            one(link, place);
            const root = mount();
            expect(root.querySelector('.screen-created')).toBeNull();
            expect(fundButton(root)).toBeUndefined();
            expect(root.querySelectorAll('button').length).toBe(0);
            expect(root.textContent).not.toContain('qqw8');
            expect(getMade()).toBeNull();
            stop?.();
            stop = null;
        }
        expect(opened).toEqual([]);
    });

    it('a timed gift: let go while timed gifts are switched off; switched on, every request names the address of the lock', async () => {
        // Off: even a timed gift whose link and place agree is not offered for funding.
        setTimedGiftsForTests(false);
        one(timedLink, timed);
        let root = mount();
        expect(root.querySelector('.screen-created')).toBeNull();
        expect(getMade()).toBeNull();
        stop?.();

        setTimedGiftsForTests(true);
        // On, but about to fund the plain address of the key (the mistake that would leave the money unlocked): caught.
        one(timedLink, plain);
        root = mount();
        expect(root.querySelector('.screen-created')).toBeNull();
        expect(getMade()).toBeNull();
        stop?.();
        // Or an address made from another minute than the one written in the link: caught.
        one(timedLink, lockedPlace(key, T + 60));
        root = mount();
        expect(root.querySelector('.screen-created')).toBeNull();
        stop?.();

        // Link and place agree: funded at the `p` address, read and watched there, and remembered with its time.
        // (A timed gift is funded only by a clock the giver did not set: here it says five hours before the time.)
        setClockSource(async () => T - 5 * 3600);
        one(timedLink, timed);
        const chain = createDemoChain({ delayMs: 5 });
        const reads = vi.spyOn(chain, 'read');
        root = mount(ctx(chain));
        expect(root.querySelector('.screen-created')).not.toBeNull();
        await flush();
        fundButton(root)!.click();
        expect(opened).toEqual([fundLinks(timed, 8_888n).web]);
        expect(opened[0]).toContain('ecash:pzzd86xy5rks5vfqz2p9ehum5fu7gam48cff9dea0s?amount=88.88');
        expect(opened[0]).not.toContain('qqw8');
        await flush(12);
        expect(reads.mock.calls.every(c => c[0] === timed.address)).toBe(true);
        expect(root.textContent).toContain('pzzd…ea0s');
        // Money at the plain address is not this gift's funding.
        chain.fund(plain.address, 8_888n);
        await flush(12);
        expect(loadSent()).toEqual([]);
        chain.fund(timed.address, 8_888n);
        await until(() => loadSent().length > 0);
        expect(loadSent()[0]).toMatchObject({ address: timed.address, sats: '8888', opensAt: T });
    });

    it('a paid wrapper of a timed gift: the stamp names the hash of the lock script', () => {
        setTimedGiftsForTests(true);
        const offer = { sats: 50_000n, payTo: plainPlace(deriveKey(new Uint8Array(16).fill(3))).address };
        const want = stampedFundLinks({ place: timed, sats: 8_888n, wrapper: 'snowbox', offer });
        expect(want.bip21).toContain(`op_return_raw=0445474946020010` + '07' + '736e6f77626f78' + '14' + '84d3e8c4a0ed0a312012825cdf9ba279e477753e');
        expect(want.bip21.startsWith('ecash:pzzd86xy5rks5vfqz2p9ehum5fu7gam48cff9dea0s?amount=88.88&op_return_raw=')).toBe(true);
    });

    it('several gifts: one place that is not its link\'s lets the whole batch go; all in agreement are funded by one request', () => {
        const secrets = [1, 2, 3].map(i => new Uint8Array(16).fill(i));
        const gifts = (wrong?: number) =>
            secrets.map((secret, i) => {
                const k = deriveKey(secret);
                // The wrong one means another gift's address.
                const place = plainPlace(i === wrong ? deriveKey(secrets[(i + 1) % 3]!) : k);
                return { name: '', key: k, place, sats: 2_000n, link: encodeLink({ version: 1, secret, wrapper: 'snowbox' }, ORIGIN) };
            });
        setBatch({ kind: 'links', gifts: gifts(1), wrapper: 'snowbox', at: 1, saved: true, opened: false });
        let root = mount();
        expect(root.querySelector('.screen-created')).toBeNull();
        expect(root.querySelectorAll('button').length).toBe(0);
        expect(getBatch()).toBeNull();
        stop?.();

        const good = gifts();
        setBatch({ kind: 'links', gifts: good, wrapper: 'snowbox', at: 1, saved: true, opened: false });
        root = mount();
        expect(root.querySelector('.screen-batch')).not.toBeNull();
        fundButton(root)!.click();
        expect(opened).toEqual([batchFundLinks({ gifts: good.map(g => ({ place: g.place, sats: g.sats })) }).web]);
        stop?.();

        // One link for all, no riddle: the keys must be the secret's own, in the order the link gives them.
        const shared = new Uint8Array(16).fill(5);
        const open = [0, 1, 2].map(i => ({ name: '', key: deriveKey(shared, i), place: plainPlace(deriveKey(shared, i)), sats: 2_000n }));
        const link = encodeLink({ version: 1, secret: shared, wrapper: 'snowbox', many: true }, ORIGIN);
        setBatch({ kind: 'open', gifts: [open[1]!, open[0]!, open[2]!], link, wrapper: 'snowbox', at: 1, saved: true, opened: false });
        root = mount();
        expect(root.querySelector('.screen-created')).toBeNull();
        expect(getBatch()).toBeNull();
        stop?.();
        setBatch({ kind: 'open', gifts: open, link, wrapper: 'snowbox', at: 1, saved: true, opened: false });
        root = mount();
        expect(root.querySelector('.screen-batch')).not.toBeNull();
    });
});

describe('the giver\'s record of a timed gift', () => {
    it('keeps the time, and only a time a link could carry', () => {
        expect(rememberSent({ address: timed.address, at: 5, wrapper: 'snowbox', sats: '8888', opensAt: T })).toBe(true);
        expect(loadSent()[0]).toEqual({ address: timed.address, at: 5, wrapper: 'snowbox', sats: '8888', opensAt: T });
        // A plain gift's record is what it was: no such field at all.
        rememberSent({ address: plain.address, at: 6, wrapper: 'snowbox', sats: '8888' });
        expect('opensAt' in loadSent()[0]!).toBe(false);
        // Storage is not trusted: a time that is none is dropped, the record stays.
        for (const bad of [T + 1, 0, -T, 2 ** 31, '1798761600', null, {}, 1.5]) {
            localStorage.setItem('gift.sent', JSON.stringify([{ address: timed.address, at: 7, wrapper: 'snowbox', sats: '8888', opensAt: bad }]));
            expect(loadSent()).toEqual([{ address: timed.address, at: 7, wrapper: 'snowbox', sats: '8888' }]);
        }
    });
});
