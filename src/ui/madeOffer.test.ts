import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
vi.mock('../wrappers', async orig => {
    const real = await orig<typeof import('../wrappers')>();
    return { ...real, wrapperById: vi.fn(real.wrapperById) };
});

import { DEFAULT_WRAPPER, createDemoChain, deriveKey, encodeLink, entitlement, lockedPlace, plainPlace, setTimedGiftsForTests, stampOpReturnRaw, unlockKey, type DemoChain, type PackageLink } from '../core';
import { PROJECT_ADDRESS } from '../core/project';
import { WRAPPERS, offerOf, setOfferForDev, wrapperById } from '../wrappers';
import { setLang, t } from '../i18n';
import { mountCreated } from './screens/all';
import { chooseWrapper } from './draft';
import { setBatch, setMade, type BatchGift, type MadeBatch } from './session';
import type { Ctx } from './ctx';
import { boot, flush, resetPage, type, type Booted } from './testkit';
import { T_2027, plainGift, plainOf } from '../core/testkit';
import { LAG_SECONDS, setClockSource } from './timed';
import { RECORDED } from './madeOffer.fixture';

/*
 * What the screens after a gift is made ask a wallet for, and the price lines beside it, for free, paid and licensed
 * wrappers, one gift and several: recorded before these screens read a wrapper's price from its id, and held here.
 * A change to a price line's words is recorded again on purpose (RECORD_MADE_OFFER=1); the links and questions are not
 * expected to change.
 */

const ORIGIN = 'https://egift.cash';
/** The wrappers' module as it is, for putting the scene lookup back after a test made it find nothing. */
const REAL = await vi.importActual<typeof import('../wrappers')>('../wrappers');
const MAKER = plainGift(new Uint8Array(16).fill(0x5c)).address;
const LICENCE = { tokenId: 'cd'.repeat(32), buyAt: 'https://example.org/buy' };

/** The prices the table sets, put back after each case (a case may set a dev price on any wrapper). */
const TABLE = WRAPPERS.map(w => [w.id, offerOf(w)] as const);
function tablePrices(): void {
    for (const [id, o] of TABLE) {
        if (o.kind === 'paid') {
            const { kind: _paid, ...offer } = o;
            setOfferForDev(id, offer);
        } else setOfferForDev(id, null);
    }
}

let stop: (() => void) | null = null;
let root: HTMLElement | null = null;
let opened: string[] = [];

beforeEach(() => {
    resetPage('en');
    opened = [];
    vi.spyOn(window, 'open').mockImplementation(((u: string) => void opened.push(u)) as unknown as typeof window.open);
    vi.mocked(entitlement).mockClear();
});
afterEach(() => {
    stop?.();
    stop = null;
    root = null;
    tablePrices();
    vi.mocked(wrapperById).mockImplementation(REAL.wrapperById);
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

type Price = 'table' | 'dev' | 'licence';
/** A wrapper and how it is priced: as the price table says, a dev price, or a dev price with a licence token. */
function price(wrapper: string, p: Price): void {
    if (p === 'dev') setOfferForDev(wrapper, { sats: 70_000n, payTo: MAKER });
    if (p === 'licence') setOfferForDev(wrapper, { sats: 90_000n, payTo: MAKER, licence: LICENCE });
}

function mount(chain = createDemoChain()): { chain: ReturnType<typeof createDemoChain> } {
    root = document.createElement('div');
    root.id = 'app';
    document.body.append(root);
    stop = mountCreated(root, { chain, guard: async () => ({ refused: 'busy' }), nav: { toHome() {}, toCreate() {}, toCreated() {} } } as unknown as Ctx);
    return { chain };
}
const textOf = (sel: string): string[] => [...root!.querySelectorAll(sel)].map(e => (e.textContent ?? '').replace(/\s+/g, ' ').trim());
const press = (label: string): void => {
    for (const b of [...root!.querySelectorAll('button')].filter(x => (x.textContent ?? '').trim() === label)) if (!(b as HTMLButtonElement).disabled) (b as HTMLButtonElement).click();
};
async function settle(n = 6): Promise<void> {
    for (let i = 0; i < n; i++) await flush(8);
}
/** The questions asked of the chain about a wrapper's payment: which wrapper, and at what price. */
const asked = (): string[] => vi.mocked(entitlement).mock.calls.map(([a]) => `${a.wrapper}@${a.offer.sats}`);

interface Rec {
    readonly fund: string[];
    readonly lines: string[];
    readonly asked: string[];
    readonly after: string[];
    readonly later: string[];
}

/** One gift, made in `wrapper`: what it funds with, what it says, what it asks once funded. */
async function one(wrapper: string): Promise<Rec> {
    const secret = new Uint8Array(16).fill(0x41);
    const link = encodeLink({ version: 1, secret, wrapper }, ORIGIN);
    const key = plainGift(secret);
    setMade({ secret, key, place: key.place, link, sats: 8888n, wrapper, saved: true });
    const { chain } = mount();
    await settle();
    press(t('created.fund.web'));
    press(t('created.fund.app'));
    const fund = [...opened];
    const lines = [...textOf('.stamp-box'), ...textOf('.fund-total'), ...textOf('.ways button')];
    opened = [];
    chain.fund(key.place.address, 8888n);
    await settle(10);
    const after = textOf('.stamp-status');
    press(t('created.stamp.later'));
    return { fund, lines, asked: asked(), after, later: [...opened] };
}

/** Several gifts, made in `wrapper`: `n` of them, on a link each or on one link, in one payment or split. */
async function several(wrapper: string, n: number, kind: 'links' | 'open', split = false): Promise<Rec> {
    const secret = new Uint8Array(16).fill(0x42);
    const gifts: BatchGift[] = Array.from({ length: n }, (_, i) => {
        if (kind === 'open') {
            const key = deriveKey(secret, i);
            return { name: '', key, place: plainPlace(key), sats: 2_000n + BigInt(i) * 100n };
        }
        const s = new Uint8Array(16).fill(0x50 + i);
        const key = plainGift(s);
        return { name: i === 0 ? 'Minh' : '', key, place: key.place, sats: 2_000n + BigInt(i) * 100n, link: encodeLink({ version: 1, secret: s, wrapper }, ORIGIN) };
    });
    const batch: MadeBatch = {
        kind,
        gifts,
        wrapper,
        at: 1,
        saved: true,
        opened: false,
        ...(kind === 'open' ? { link: encodeLink({ version: 1, secret, wrapper, many: true, ...(n > 9 ? { count: n } : {}) }, ORIGIN) } : {}),
        ...(split ? { split: true } : {}),
    };
    setBatch(batch);
    const { chain } = mount();
    await settle();
    press(t('created.fund.web'));
    press(t('created.fund.app'));
    const fund = [...opened];
    const lines = [...textOf('.note'), ...textOf('.warning'), ...textOf('.fund-total')];
    opened = [];
    for (const g of gifts) chain.fund(g.place.address, g.sats);
    await settle(12);
    const after = textOf('.batch-stamp');
    return { fund, lines, asked: asked(), after, later: [...opened] };
}

/** Every case, by name: free (wafer, and the default wrapper even with a price), paid (the table's, a dev price), licensed, unknown. */
const CASES: Record<string, () => Promise<Rec>> = {
    'one free': () => one('wafer'),
    'one default priced': () => (price('bauhaus', 'dev'), one('bauhaus')),
    'one paid table': () => one('paperbag'),
    'one paid dev': () => (price('mecha', 'dev'), one('mecha')),
    'one licensed': () => (price('mecha', 'licence'), one('mecha')),
    'one unknown': () => one('nosuch'),
    'links free': () => several('wafer', 2, 'links'),
    'links paid table': () => several('paperbag', 2, 'links'),
    'links paid dev': () => (price('mecha', 'dev'), several('mecha', 3, 'links')),
    'links licensed': () => (price('mecha', 'licence'), several('mecha', 2, 'links')),
    'links unknown': () => several('nosuch', 2, 'links'),
    'open paid table': () => several('paperbag', 4, 'open'),
    'open paid split': () => several('paperbag', 12, 'open', true),
    'open free split': () => several('wafer', 12, 'open', true),
    'open unknown': () => several('nosuch', 4, 'open'),
};

describe('a made gift funds and speaks as recorded', () => {
    if (process.env.RECORD_MADE_OFFER === '1') {
        it('records every case', async () => {
            const out: Record<string, Rec> = {};
            for (const [name, run] of Object.entries(CASES)) {
                resetPage('en');
                opened = [];
                vi.mocked(entitlement).mockClear();
                out[name] = await run();
                stop?.();
                stop = null;
                tablePrices();
                document.body.replaceChildren();
            }
            const body = `/** What the screens after a gift is made asked for and said, per case: recorded by \`madeOffer.test.ts\` (RECORD_MADE_OFFER=1). */\nexport const RECORDED: Readonly<Record<string, { fund: string[]; lines: string[]; asked: string[]; after: string[]; later: string[] }>> = ${JSON.stringify(out, null, 4)};\n`;
            writeFileSync(join(__dirname, 'madeOffer.fixture.ts'), body);
        }, 120_000);
        return;
    }
    for (const name of Object.keys(CASES)) {
        it(name, async () => {
            expect(await CASES[name]!()).toEqual(RECORDED[name]);
        }, 30_000);
    }
});

/** The scene lookup finds nothing for `ids` (every id when none is given); everything else is as it is. */
function noScene(...ids: string[]): void {
    vi.mocked(wrapperById).mockImplementation(id => (ids.length === 0 || ids.includes(id) ? undefined : REAL.wrapperById(id)));
}
/** A recorded case, field by field. */
const money = (r: Rec): Rec => ({ fund: r.fund, lines: r.lines, asked: r.asked, after: r.after, later: r.later });

describe("a made gift's price and stamp are read from its wrapper id", () => {
    for (const absent of [['paperbag'], []] as const) {
        const which = absent.length === 0 ? 'no scene at all' : 'no scene for the made wrapper';
        it(`one gift in a paid wrapper, ${which}: the same requests, price line and question`, async () => {
            noScene(...absent);
            const r = await one('paperbag');
            expect(money(r)).toEqual(money(RECORDED['one paid table']!));
            // Spelled out: the request names the made wrapper and pays its price to the project.
            const pkh = plainGift(new Uint8Array(16).fill(0x41)).pkh;
            expect(r.fund[0]).toContain(`&op_return_raw=${stampOpReturnRaw('paperbag', pkh)}&addr=${PROJECT_ADDRESS}&amount=5000.00`);
            expect(r.lines[0]).toContain('Paper bag');
            expect(r.asked).toEqual(['paperbag@500000']);
        }, 30_000);
        it(`one gift in a licensed wrapper, ${which}: the two ways to fund are offered as before`, async () => {
            noScene(...(absent.length === 0 ? [] : ['mecha']));
            price('mecha', 'licence');
            expect(money(await one('mecha'))).toEqual(money(RECORDED['one licensed']!));
        }, 30_000);
        it(`several gifts in a paid wrapper, ${which}: the same requests, with the price once in each`, async () => {
            noScene(...absent);
            expect(money(await several('paperbag', 2, 'links'))).toEqual(money(RECORDED['links paid table']!));
        }, 30_000);
        it(`twelve gifts on one link, split, ${which}: each payment carries the price and names the made wrapper`, async () => {
            noScene(...absent);
            const r = await several('paperbag', 12, 'open', true);
            expect(money(r)).toEqual(money(RECORDED['open paid split']!));
            expect(r.asked).toEqual(['paperbag@500000', 'paperbag@500000']);
        }, 30_000);
    }
    it('an id not on the shelf stays free, whatever the scene lookup says', async () => {
        noScene();
        expect(money(await one('nosuch'))).toEqual(money(RECORDED['one unknown']!));
        stop?.();
        stop = null;
        expect(money(await several('nosuch', 2, 'links'))).toEqual(money(RECORDED['links unknown']!));
    }, 30_000);
});

describe("the create step reads a wrapper's price and name from its id", () => {
    let app: Booted | null = null;
    afterEach(() => {
        app?.stop();
        app = null;
    });
    async function said(): Promise<string[]> {
        chooseWrapper('paperbag');
        app = boot();
        await settle();
        const el = (sel: string): string => (app!.root.querySelector(sel)?.textContent ?? '').trim();
        const hid = (sel: string): boolean => app!.root.querySelector<HTMLElement>(sel)?.hidden === true;
        return [el('.price-note'), String(hid('.price-note')), el('.pick-price'), el('.pick-name')];
    }
    it('the price line, the price beside the picker and the chosen name are the same with no scene for the wrapper', async () => {
        const here = await said();
        expect(here).toEqual([t('create.price', { price: '5,000' }), 'false', '5,000 XEC', 'Paper bag']);
        app!.stop();
        app = null;
        resetPage('en');
        noScene('paperbag');
        expect(await said()).toEqual(here);
    }, 30_000);
    /** The read-back of one gift asked to be confirmed: what it says before the press. */
    async function readBackOne(): Promise<string[]> {
        chooseWrapper('paperbag');
        app = boot();
        await settle();
        const box = app.root.querySelector<HTMLInputElement>('#f-confirm')!;
        box.checked = true;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        type(app.root.querySelector<HTMLInputElement>('#f-amount')!, '25');
        app.root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await settle();
        return [...app.root.querySelectorAll('.confirm-step p')].map(p => (p.textContent ?? '').trim());
    }
    /** The read-back of three gifts in one payment: its rows' total, the wrapper's price once, and the wrapper's name. */
    async function readBackSeveral(): Promise<string[]> {
        chooseWrapper('paperbag');
        app = boot();
        await settle();
        const all = <T extends HTMLElement>(sel: string): T[] => [...app!.root.querySelectorAll<T>(sel)];
        app.root.querySelector<HTMLButtonElement>('.people-toggle')!.click();
        while (all('.people-row').length < 3) app.root.querySelector<HTMLButtonElement>('.people-inc')!.click();
        all<HTMLInputElement>('.people-amount').forEach((el, i) => type(el, String(20 + i * 10)));
        app.root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await settle();
        return [...app.root.querySelectorAll('.confirm-body, .confirm-price')].map(p => (p.textContent ?? '').trim());
    }
    it('the read-back of one gift names the wrapper the same with no scene for it', async () => {
        const here = await readBackOne();
        expect(here.join(' ')).toContain('Paper bag');
        app!.stop();
        app = null;
        resetPage('en');
        noScene('paperbag');
        expect(await readBackOne()).toEqual(here);
    }, 30_000);
    it("the read-back of several gifts says the wrapper's price and name the same with no scene for it", async () => {
        const here = await readBackSeveral();
        expect(here).toHaveLength(2);
        expect(here[0]).toContain('Paper bag');
        expect(here[1]).toContain('5,000');
        app!.stop();
        app = null;
        resetPage('en');
        noScene('paperbag');
        expect(await readBackSeveral()).toEqual(here);
    }, 30_000);
});

describe('the receiver asks about the wrapper its link names', () => {
    let app: Booted | null = null;
    afterEach(() => {
        app?.stop();
        app = null;
    });
    async function open(wrapper: string): Promise<void> {
        const secret = new Uint8Array(16).fill(0x61);
        const link = encodeLink({ version: 1, secret, wrapper }, location.origin);
        const chain = createDemoChain();
        chain.fund(plainGift(secret).place.address, 8888n);
        history.replaceState(null, '', '/' + link.slice(link.indexOf('#')));
        app = boot(chain);
        for (let i = 0; i < 200 && vi.mocked(entitlement).mock.calls.length === 0; i++) await flush(4);
        await settle();
    }
    it('a paid wrapper, scene here: asked about by its id and price', async () => {
        await open('paperbag');
        expect(asked()[0]).toBe('paperbag@500000');
        expect(new Set(asked())).toEqual(new Set(['paperbag@500000']));
    }, 30_000);
    it('a paid wrapper, no scene for it: the same question, by the id the link names', async () => {
        noScene('paperbag');
        await open('paperbag');
        expect(asked()[0]).toBe('paperbag@500000');
        expect(new Set(asked())).toEqual(new Set(['paperbag@500000']));
        // Not paid for: the default wrapper stands in, as it does with the scene here.
        expect(document.documentElement.dataset.wears).toBe(DEFAULT_WRAPPER);
    }, 30_000);
    it('an id not on the shelf: nothing is asked, and the default wrapper is worn', async () => {
        await open('nosuch');
        expect(asked()).toEqual([]);
        expect(document.documentElement.dataset.wears).toBe(DEFAULT_WRAPPER);
    }, 30_000);

    const MECHA = { sats: 70_000n, payTo: plainGift(new Uint8Array(16).fill(0x5c)).address };
    const p2pkh = (pkh: Uint8Array): string => '76a914' + [...pkh].map(b => b.toString(16).padStart(2, '0')).join('') + '88ac';
    /** A funding of `sats` into `script` that pays mecha's price in the same transaction, with its stamp. */
    const paidIn = (pkh: Uint8Array, script: string, sats = 8888n) => ({
        tx: { inputs: ['76a914' + '11'.repeat(20) + '88ac'], outputs: [{ sats: 0n, script: '6a' + stampOpReturnRaw('mecha', pkh) }, { sats, script }, { sats: MECHA.sats, script: p2pkh(plainGift(new Uint8Array(16).fill(0x5c)).pkh) }] },
    });
    async function openLink(link: PackageLink, chain: DemoChain): Promise<void> {
        const url = encodeLink(link, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(chain);
        await settle();
    }
    afterEach(() => {
        setTimedGiftsForTests(null);
        setClockSource(null);
    });

    it('a riddle answered for a gift already taken home, no scene for its wrapper: its paid funding still shows the gift', async () => {
        noScene('mecha');
        setOfferForDev('mecha', MECHA);
        const link = { version: 1 as const, secret: new Uint8Array(16).fill(0x62), wrapper: 'mecha', riddle: 'What says meow?' };
        const g = plainOf(await unlockKey(link, 'cat'));
        const chain = createDemoChain();
        chain.fund(g.address, 8888n, paidIn(g.pkh, p2pkh(g.pkh)));
        chain.steal(g.address);
        await openLink(link, chain);
        type(app!.root.querySelector<HTMLInputElement>('#rd-answer')!, 'cat');
        app!.root.querySelector<HTMLFormElement>('.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        for (let i = 0; i < 60 && app!.root.querySelector('#rd-answer') !== null; i++) await flush(8);
        await settle();
        // The gift is shown as taken home in its own wrapper, not as an answer whose gift has gone.
        expect(app!.root.querySelector('#rd-answer')).toBeNull();
        expect(app!.root.textContent).not.toContain(t('pkg.riddle.taken.next'));
    }, 30_000);

    it('a riddle link that names its gift, no scene for its wrapper: the payment is asked about ahead, by the id the link names', async () => {
        noScene('mecha');
        setOfferForDev('mecha', MECHA);
        const secret = new Uint8Array(16).fill(0x63);
        const g = plainOf(await unlockKey({ version: 1, secret, wrapper: 'mecha', riddle: 'What says meow?' }, 'cat'));
        const chain = createDemoChain();
        chain.fund(g.address, 8888n, paidIn(g.pkh, p2pkh(g.pkh)));
        await openLink({ version: 1, secret, wrapper: 'mecha', riddle: 'What says meow?', spot: g.pkh }, chain);
        for (let i = 0; i < 200 && asked().length === 0; i++) await flush(4);
        expect(app!.root.querySelector('#rd-answer')).not.toBeNull();
        expect(asked()).toEqual(['mecha@70000']);
    }, 30_000);

    it('a timed gift, no scene for its wrapper: the payment is asked about by the id the link names, and the answer is kept', async () => {
        noScene('mecha');
        setOfferForDev('mecha', MECHA);
        setTimedGiftsForTests(true);
        const now = T_2027 + LAG_SECONDS - 3 * 86400;
        const chain = createDemoChain({ delayMs: 2 });
        chain.setClock(Array.from({ length: 11 }, (_, i) => now - (10 - i) * 600), 900_000);
        setClockSource(async () => (await chain.chainTime()).time);
        const secret = new Uint8Array(16).fill(0x64);
        const at = lockedPlace(deriveKey(secret), T_2027);
        chain.fund(at.address, 8888n, paidIn(at.hash, at.script));
        await openLink({ version: 1, secret, wrapper: 'mecha', opensAt: T_2027 }, chain);
        for (let i = 0; i < 200 && asked().length === 0; i++) await flush(4);
        await settle();
        expect(asked()).toEqual(['mecha@70000']);
        // Drawn again (another language): the answer is remembered, and not asked for a second time.
        setLang('fr');
        await settle();
        setLang('en');
        await settle();
        expect(asked()).toEqual(['mecha@70000']);
    }, 30_000);
});
