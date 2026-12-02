/**
 * One link, several gifts: when the gift on screen goes to someone else, another of the same link takes its place
 * (`screens/switch.ts`). (a) Taken while the person looks: another is shown. (b) Lost at the press: another goes to
 * the SAME address, on proof only, a few at most.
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

import { BATCH_MAX, createDemoChain, deriveKey, encodeLink, formatXec, lockedPlace, newSecret, plainPlace, riddleRoot, setTimedGiftsForTests, stampOpReturnRaw, takeHome } from '../core';
import type { CoinToken, DemoChain, PackageLink, PackageState, TakeResult } from '../core';
import { T_2027 } from '../core/testkit';
import { setClockSource } from './timed';
import { WRAPPERS, setOfferForDev } from '../wrappers';
import { setLang, t } from '../i18n';
import { destroyCapsules } from './capsule';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { plainGift } from '../core/testkit';
import { autoLive, goneAtMount, lostAt, makeGroup, seenTaken, setSwitchJitterForTests } from './screens/switch';
import { takeHomePanel } from './screens/takeHome';
import type { GroupView } from './screens/switch';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    for (const w of WRAPPERS) setOfferForDev(w.id, null);
    app?.stop();
    app = null;
    destroyCapsules();
    setTimedGiftsForTests(null);
    setClockSource(null);
    vi.restoreAllMocks();
});

const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
const text = (a: Booted): string => main(a).textContent ?? '';
async function until(fn: () => boolean, ms = 10_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const fragOf = (url: string): string => url.slice(url.indexOf('#'));
function openAt(frag: string, chain: DemoChain): Booted {
    history.replaceState(null, '', '/' + frag);
    app = boot(chain);
    return app;
}
/** A link whose gifts are the keys its secret gives at 0, 1, 2 …, funded with the amounts given (0: not funded). */
function shared(chain: DemoChain, sats: readonly bigint[], extra: Partial<PackageLink> = {}) {
    const secret = newSecret();
    const n = Math.max(BATCH_MAX, extra.count ?? 0);
    const keys = Array.from({ length: n }, (_, i) => plainGift(secret, i));
    sats.forEach((s, i) => s > 0n && chain.fund(keys[i]!.address, s));
    const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, ...extra }, location.origin);
    return { secret, keys, frag: fragOf(url) };
}
const amount = (sats: bigint): string => formatXec(sats, 'en');
const dest = (): string => plainGift(newSecret()).address;
async function reveal(a: Booted): Promise<void> {
    await flush();
    (a.root.querySelector('.tap') as HTMLButtonElement).click();
    await flush();
}
/** Press "take it home" on the open gift, to `to`. */
async function take(a: Booted, to: string): Promise<void> {
    buttonByText(main(a), t('pkg.take')).click();
    await flush();
    type(main(a).querySelector('#th-addr') as HTMLInputElement, to);
    buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
}
const calls = () => vi.mocked(takeHome).mock.calls.map(c => c[0]);
const results = async (): Promise<TakeResult[]> => Promise.all(vi.mocked(takeHome).mock.results.map(r => r.value as Promise<TakeResult>));
const shownAmount = (a: Booted): string => main(a).querySelector('.amount-block')?.textContent ?? '';
const kindAt = async (chain: DemoChain, address: string): Promise<PackageState['kind']> => (await chain.read(address)).kind;

describe('(b) a lost race at the press: another gift goes to the same address', () => {
    it('proved lost: one more take, to the very address confirmed, carrying exactly what was asked; the new amount is said', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        const to = dest();
        await take(a, to);
        await until(() => text(a).includes(t('take.done.title')));
        // Two takes in all: the press, and one more, made without a press, to the same address and strict about tokens.
        expect(calls()).toHaveLength(2);
        const [first, second] = calls();
        expect(second!.to).toBe(to);
        expect(second!.tokenId ?? null).toBe(null);
        expect(second!.strictToken).toBe(true);
        expect(first!.strictToken).toBeUndefined();
        expect(second!.place.address).not.toBe(first!.place.address);
        // The new gift and what it brought are said, plainly.
        const done = (await results())[1]!;
        expect(done.kind).toBe('done');
        const sent = (done as { sentSats: bigint }).sentSats;
        expect(text(a)).toContain(t('take.switched', { amount: amount(sent) }));
        expect((await chain.read(to)).xecSats).toBe(sent);
        // Exactly one other gift went; the third is still there.
        const kinds = await Promise.all(l.keys.slice(0, 3).map(k => kindAt(chain, k.address)));
        expect(kinds.filter(k => k === 'taken')).toHaveLength(2);
        expect(kinds.filter(k => k === 'funded')).toHaveLength(1);
    });

    it('lost three times: three takes and no more, then the lost screen says how many were tried, with the slide while gifts remain', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n, 8_000n, 9_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        for (let i = 0; i < 5; i++) chain.nextVerdict('conflict', 5);
        await take(a, dest());
        await until(() => text(a).includes(t('take.lost.tried', { n: 3 })));
        await flush(20);
        expect(calls()).toHaveLength(3);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.lost'));
        const slide = main(a).querySelector('.many-more .slide-knob');
        expect(slide).not.toBeNull();
        expect(slide!.closest('[hidden]')).toBeNull();
        // Two gifts never tried are still there.
        const kinds = await Promise.all(l.keys.slice(0, 5).map(k => kindAt(chain, k.address)));
        expect(kinds.filter(k => k === 'funded')).toHaveLength(2);
    });

    it('not proved (the other transaction is not known final): no other take, the plain lost screen', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        // A node says another transaction spent the coins, and nothing says it is final.
        chain.spender = async () => null;
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        await take(a, dest());
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush(20);
        expect(calls()).toHaveLength(1);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.lost'));
        expect(text(a)).not.toContain(t('take.lost.tried', { n: 1 }));
    });

    it('the gift went to the very address confirmed (another device of the person): no other take', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const home = plainGift(newSecret());
        const to = home.address;
        // The other transaction pays the person's own address.
        const real = chain.detail!.bind(chain);
        chain.detail = async id => (id === 'f'.repeat(64) ? { inputs: [], outputs: [{ sats: 4_000n, script: home.place.script }] } : real(id));
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        await take(a, to);
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush(20);
        expect(calls()).toHaveLength(1);
        // Said plainly, neither as a race lost nor as "you have it" (without our txid it is only a likelihood).
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('take.mine'));
        expect(text(a)).not.toContain(t('pkg.taken.lost'));
    });

    it('after one more take, the next loss went to the address entered: said so, and never as "tried N, someone else first"', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const home = plainGift(newSecret());
        const real = chain.detail!.bind(chain);
        let asked = 0;
        // The first race went to someone else; the second to the person's own address.
        chain.detail = async id => (id === 'f'.repeat(64) ? { inputs: [], outputs: [{ sats: 4_000n, script: ++asked === 1 ? `76a914${'ee'.repeat(20)}88ac` : home.place.script }] } : real(id));
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        chain.nextVerdict('conflict', 5);
        await take(a, home.address);
        await until(() => main(a).querySelector('.state-title') !== null && calls().length === 2);
        await flush(20);
        expect(calls()).toHaveLength(2);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('take.mine'));
        expect(text(a)).not.toContain(t('take.lost.tried', { n: 2 }));
    });

    it('an automatic take left pending, then found lost by "check again": no new chain of takes starts from it', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        const real = (await vi.importActual<typeof import('../core')>('../core')).takeHome;
        vi.mocked(takeHome)
            .mockImplementationOnce(real)
            .mockImplementationOnce(async () => ({ kind: 'pending', txid: 'ab'.repeat(32), sentSats: 5_800n, leftCoins: 0 }))
            // Someone else's spend of it is seen at "check again".
            .mockImplementationOnce(async p => (chain.steal(p.place.address), { kind: 'lost' }));
        await take(a, dest());
        await until(() => text(a).includes(t('take.pending')));
        buttonByText(main(a), t('take.check')).click();
        await until(() => main(a).querySelector('.state-title') !== null);
        await new Promise(r => setTimeout(r, 200));
        expect(calls()).toHaveLength(3);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.lost'));
    });

    it('a gift found gone at its own first read stays off the screen while the chain decides, even if it changes again meanwhile', async () => {
        setSwitchJitterForTests(300, 300);
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        const others = new Set([l.keys[1]!.address, l.keys[2]!.address]);
        const counts = new Map<string, number>();
        let stolen: string | null = null;
        let armed = false;
        const read = chain.read.bind(chain);
        chain.read = async (address: string) => {
            const s = await read(address);
            counts.set(address, (counts.get(address) ?? 0) + 1);
            if (armed && stolen === null && others.has(address)) {
                stolen = address;
                chain.steal(address);
            } else if (address === stolen && counts.get(address) === 2) {
                // Its screen's own first read has just found it gone; then it is funded again, and the watch says so.
                setTimeout(() => chain.fund(address, 2_000n), 0);
            }
            return s;
        };
        let flashed = false;
        const seen = new MutationObserver(() => {
            if ([...a.root.querySelectorAll('.amount-block .amount')].some(x => x.textContent === amount(2_000n))) flashed = true;
        });
        seen.observe(a.root, { childList: true, subtree: true, characterData: true });
        chain.nextVerdict('conflict', 5);
        armed = true;
        await take(a, dest());
        await until(() => text(a).includes(t('take.done.title')));
        seen.disconnect();
        expect(stolen).not.toBeNull();
        expect(flashed).toBe(false);
        expect(calls()).toHaveLength(2);
    });

    it('a take whose verdict is pending ends the chain: nothing more is taken', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        const real = (await vi.importActual<typeof import('../core')>('../core')).takeHome;
        vi.mocked(takeHome).mockImplementationOnce(real).mockImplementationOnce(async () => ({ kind: 'pending', txid: 'ab'.repeat(32), sentSats: 5_800n, leftCoins: 0 }));
        await take(a, dest());
        await until(() => text(a).includes(t('take.pending')));
        await flush(30);
        expect(calls()).toHaveLength(2);
        expect(text(a)).not.toContain(t('take.done.title'));
    });

    it('the next gift is taken between the look and its own screen: counted as lost, and the one after it is taken instead', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        // The first gift the chain looks at (whichever it is) goes to someone else right after that look.
        const others = new Set([l.keys[1]!.address, l.keys[2]!.address]);
        const counts = new Map<string, number>();
        let stolen: string | null = null;
        const read = chain.read.bind(chain);
        chain.read = async (address: string) => {
            const s = await read(address);
            const n = (counts.get(address) ?? 0) + 1;
            counts.set(address, n);
            if (armed && stolen === null && others.has(address)) {
                stolen = address;
                chain.steal(address);
            }
            return s;
        };
        let armed = false;
        chain.nextVerdict('conflict', 5);
        armed = true;
        await take(a, dest());
        await until(() => text(a).includes(t('take.done.title')));
        expect(stolen).not.toBeNull();
        // Never a take of the gift found gone; the press and one more.
        expect(calls()).toHaveLength(2);
        expect(calls()[1]!.place.address).not.toBe(stolen);
        expect(calls()[1]!.place.address).not.toBe(l.keys[0]!.address);
    });

    it('a change of language while another gift is being looked for: the screen drawn again shows it, and it ends once', async () => {
        setSwitchJitterForTests(400, 400);
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        const to = dest();
        await take(a, to);
        await until(() => text(a).includes(t('take.switching')));
        setLang('vi');
        await flush();
        expect(text(a)).toContain(t('take.switching'));
        await until(() => text(a).includes(t('take.done.title')));
        expect(calls()).toHaveLength(2);
        expect(calls()[1]!.to).toBe(to);
        const sent = ((await results())[1] as { sentSats: bigint }).sentSats;
        expect(text(a)).toContain(t('take.switched', { amount: formatXec(sent, 'vi') }));
    });
});

describe('(a) the gift on screen is taken while the person looks', () => {
    it('open, its amount shown: another gift takes its place, with a word and its amount; nothing is taken', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        expect(shownAmount(a)).toContain(amount(5_000n));
        // The take panel is open, an address typed: it comes along, and the button waits a moment.
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        const to = dest();
        type(main(a).querySelector('#th-addr') as HTMLInputElement, to);
        chain.steal(l.keys[0]!.address);
        await until(() => !shownAmount(a).includes(amount(5_000n)) && shownAmount(a) !== '');
        const now = shownAmount(a);
        const other = now.includes(amount(6_000n)) ? 6_000n : 7_000n;
        expect(text(a)).toContain(t('pkg.many.switched', { amount: amount(other) }));
        expect(main(a).querySelector('.state-title')).toBeNull();
        expect((main(a).querySelector('#th-addr') as HTMLInputElement).value).toBe(to);
        expect(buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).disabled).toBe(true);
        await new Promise(r => setTimeout(r, 1_100));
        expect(buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).disabled).toBe(false);
        expect(calls()).toHaveLength(0);
    });

    it('still closed: another gift takes its place without a word', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        const reads = vi.spyOn(chain, 'read');
        chain.steal(l.keys[0]!.address);
        await until(() => reads.mock.calls.some(c => c[0] === l.keys[1]!.address || c[0] === l.keys[2]!.address));
        await flush(20);
        expect(main(a).querySelector('.tap')).not.toBeNull();
        expect(main(a).querySelector('.state-title')).toBeNull();
        expect(text(a)).not.toContain(t('pkg.many.switched', { amount: amount(6_000n) }));
        expect(text(a)).not.toContain(t('pkg.many.switched', { amount: amount(7_000n) }));
    });

    it('none left: the heading says every gift is gone', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.steal(l.keys[1]!.address);
        chain.steal(l.keys[0]!.address);
        await until(() => main(a).querySelector('.state-title') !== null);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.many.none'));
    });

    it('never for a gift this tab pressed for: a take that failed, then the gift taken, is said taken and nothing moves', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        vi.mocked(takeHome).mockResolvedValueOnce({ kind: 'error', code: 'rejected', message: '' });
        await take(a, dest());
        await until(() => text(a).includes(t('take.err.rejected')));
        chain.steal(l.keys[0]!.address);
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush(20);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.elsewhere'));
        expect(text(a)).not.toContain(t('pkg.many.switched', { amount: amount(6_000n) }));
        expect(text(a)).not.toContain(t('pkg.many.switched', { amount: amount(7_000n) }));
        expect(calls()).toHaveLength(1);
    });
});

const ID = 'a1'.repeat(32);
const SPAM = 'b2'.repeat(32);
const GIVER = '76a914' + '11'.repeat(20) + '88ac';
const tok = (tokenId: string, atoms = 5n): CoinToken => ({ tokenId, kind: 'alp', atoms, baton: false });

describe('(b) and tokens: the next gift carries exactly what the person agreed to', () => {
    it('the token asked for: only a gift holding that token is taken, with it; one with no token, or another token, never', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.describe(ID, { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
        const l = shared(chain, []);
        const giver = { tx: { inputs: [GIVER], outputs: [] }, height: 2 };
        [5_000n, 6_000n, 7_000n, 8_000n].forEach((x, i) => chain.fund(l.keys[i]!.address, x, { tx: { inputs: [GIVER], outputs: [] }, height: 1 }));
        chain.fund(l.keys[0]!.address, 546n, { tokenInfo: tok(ID), ...giver });
        chain.fund(l.keys[2]!.address, 546n, { tokenInfo: tok(ID), ...giver });
        chain.fund(l.keys[3]!.address, 546n, { tokenInfo: tok(SPAM), ...giver });
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        await until(() => main(a).querySelector('.token-card') !== null);
        chain.nextVerdict('conflict', 5);
        await take(a, dest());
        await until(() => text(a).includes(t('take.done.title')));
        expect(calls()).toHaveLength(2);
        expect(calls()[0]!.tokenId).toBe(ID);
        expect(calls()[1]!.tokenId).toBe(ID);
        expect(calls()[1]!.place.address).toBe(l.keys[2]!.address);
        expect(text(a)).toContain(t('take.switched.tokensame'));
        // The gift with no token and the one with another token are untouched.
        expect(await kindAt(chain, l.keys[1]!.address)).toBe('funded');
        expect(await kindAt(chain, l.keys[3]!.address)).toBe('funded');
    });

    it('XEC only: a gift that holds any token is never taken in its place', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 6_000n, 7_000n]);
        chain.fund(l.keys[1]!.address, 546n, { tokenInfo: tok(SPAM) });
        chain.fund(l.keys[2]!.address, 546n, { tokenInfo: tok(SPAM) });
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        await take(a, dest());
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush(20);
        expect(calls()).toHaveLength(1);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.lost'));
    });

    it('the only other gift with the token cannot pay to move it: the chain stops, and its XEC never goes alone', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [5_000n, 300n]);
        chain.fund(l.keys[0]!.address, 546n, { tokenInfo: tok(ID) });
        chain.fund(l.keys[1]!.address, 546n, { tokenInfo: tok(ID) });
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        await until(() => main(a).querySelector('.token-card') !== null || text(a).includes(t('pkg.tok.unread')));
        chain.nextVerdict('conflict', 5);
        await take(a, dest());
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush(20);
        expect(calls()).toHaveLength(1);
        expect((await chain.read(l.keys[1]!.address)).coins).toHaveLength(2);
    });
});

describe('(b) a link shared by several with a question', () => {
    const answer = async (a: Booted, value: string): Promise<void> => {
        type(a.root.querySelector('#rd-answer') as HTMLInputElement, value);
        (a.root.querySelector('.riddle-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        // The answer's slow hash: slower still while every test file runs at once.
        await until(() => main(a).querySelector('.tap, .slide, .amount-block') !== null, 30_000);
        await flush();
    };

    it('one answer shared by several: another gift of the same answer goes to the same address', { timeout: 60_000 }, async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const secret = newSecret();
        const root = await riddleRoot(secret, 'red kite');
        const keys = [0, 1, 2].map(i => plainPlace(deriveKey(root, i)));
        keys.forEach((p, i) => chain.fund(p.address, BigInt(5_000 + i * 1_000)));
        // Another answer's gift is never one of this answer's.
        const other = plainPlace(deriveKey(await riddleRoot(secret, 'green hill'), 0));
        chain.fund(other.address, 9_000n);
        // The link names its gifts: the answer's group is exactly its three (a link that hides them leaves nine slots,
        // of which a switch reads three at most, by chance).
        const a = openAt(fragOf(encodeLink({ version: 1, secret, wrapper: 'signal', riddle: 'Your word?', many: true, spots: [...keys.map(p => p.hash), other.hash] }, location.origin)), chain);
        await flush(12);
        await answer(a, 'red kite');
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        const to = dest();
        await take(a, to);
        await until(() => text(a).includes(t('take.done.title')));
        expect(calls()).toHaveLength(2);
        expect(calls()[1]!.to).toBe(to);
        expect([keys[1]!.address, keys[2]!.address]).toContain(calls()[1]!.place.address);
        expect(await kindAt(chain, other.address)).toBe('funded');
    });

    it('a person\'s own answer: no other gift behind it, so nothing else is taken, and nobody else\'s gift is read', { timeout: 60_000 }, async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const secret = newSecret();
        const mine = plainPlace(deriveKey(await riddleRoot(secret, 'red kite'), 0));
        const theirs = plainPlace(deriveKey(await riddleRoot(secret, 'green hill'), 0));
        chain.fund(mine.address, 5_000n);
        chain.fund(theirs.address, 6_000n);
        const a = openAt(fragOf(encodeLink({ version: 1, secret, wrapper: 'signal', riddle: 'Your word?', many: true, spots: [mine.hash, theirs.hash] }, location.origin)), chain);
        await flush(12);
        await answer(a, 'red kite');
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        const reads = vi.spyOn(chain, 'read');
        await take(a, dest());
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush(20);
        expect(calls()).toHaveLength(1);
        expect(reads.mock.calls.some(c => c[0] === theirs.address)).toBe(false);
        expect(await kindAt(chain, theirs.address)).toBe('funded');
    });
});

describe('(a) a link shared by several with a question', () => {
    it('a person\'s own answer, its gift taken while looked at: said taken, never "every gift is gone" (other answers may still have theirs)', { timeout: 60_000 }, async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const secret = newSecret();
        const mine = plainPlace(deriveKey(await riddleRoot(secret, 'red kite'), 0));
        const theirs = plainPlace(deriveKey(await riddleRoot(secret, 'green hill'), 0));
        chain.fund(mine.address, 5_000n);
        chain.fund(theirs.address, 6_000n);
        const a = openAt(fragOf(encodeLink({ version: 1, secret, wrapper: 'signal', riddle: 'Your word?', many: true, spots: [mine.hash, theirs.hash] }, location.origin)), chain);
        await flush(12);
        type(a.root.querySelector('#rd-answer') as HTMLInputElement, 'red kite');
        (a.root.querySelector('.riddle-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => main(a).querySelector('.tap') !== null, 30_000);
        await reveal(a);
        chain.steal(mine.address);
        await until(() => main(a).querySelector('.state-title') !== null);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.elsewhere'));
        expect(text(a)).not.toContain(t('pkg.many.none'));
    });
});

describe('(b) a timed link shared by several, once open', () => {
    it('another gift is taken from its lock place; the plain places of the keys are never read', async () => {
        setTimedGiftsForTests(true);
        const T = T_2027;
        const chain = createDemoChain({ delayMs: 5 });
        chain.setClock(Array.from({ length: 11 }, (_, i) => T + 86_400 - (10 - i) * 600), 900_000);
        setClockSource(async () => (await chain.chainTime()).time);
        const secret = newSecret();
        const locks = [0, 1, 2].map(i => lockedPlace(deriveKey(secret, i), T));
        const plains = [0, 1, 2].map(i => plainPlace(deriveKey(secret, i)).address);
        locks.forEach((p, i) => chain.fund(p.address, BigInt(5_000 + i * 1_000)));
        const a = openAt(fragOf(encodeLink({ version: 1, secret, wrapper: 'signal', many: true, opensAt: T }, location.origin)), chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        chain.nextVerdict('conflict', 5);
        const reads = vi.spyOn(chain, 'read');
        const to = dest();
        await take(a, to);
        await until(() => text(a).includes(t('take.done.title')));
        expect(calls()).toHaveLength(2);
        expect(locks.map(p => p.address)).toContain(calls()[1]!.place.address);
        expect(reads.mock.calls.some(c => plains.includes(c[0]))).toBe(false);
    });
});

describe('a gift this tab already pressed for is never another\'s replacement', () => {
    it('B pressed earlier (refused, still there), then A lost: B is never read nor taken; the chain ends', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const secret = newSecret();
        const keys = [0, 1].map(i => plainGift(secret, i));
        keys.forEach(k => chain.fund(k.address, 9_000n));
        // A take of B was signed here and refused (the node lacked its parent): B is still there.
        chain.nextVerdict('missing-parent');
        const real = (await vi.importActual<typeof import('../core')>('../core')).takeHome;
        expect((await real({ chain, key: keys[1]!, place: keys[1]!.place, to: dest(), marker: null })).kind).toBe('error');
        expect(await kindAt(chain, keys[1]!.address)).toBe('funded');
        const funded = (await chain.read(keys[1]!.address)) as PackageState;
        const g = makeGroup(chain, keys, keys.map(k => k.place), false, [funded, funded]);
        const moves: number[] = [];
        const ended: number[] = [];
        g.view = { moveTo: i => void moves.push(i), ended: i => void ended.push(i), none: vi.fn() };
        const reads = vi.spyOn(chain, 'read');
        chain.steal(keys[0]!.address);
        lostAt(g, 0, {}, { to: dest(), asked: null }, undefined, false);
        await until(() => ended.length === 1);
        expect(moves).toEqual([]);
        expect(reads.mock.calls.some(c => c[0] === keys[1]!.address)).toBe(false);
        // (a) the same: never B.
        expect(await seenTaken(g, 0, () => ({}))).not.toBe('moved');
    });

    it('an automatic take handed to a panel whose gift is already under way here fails the chain at once (no minute-long hold)', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const key = plainGift(newSecret());
        chain.fund(key.address, 9_000n);
        const state = await chain.read(key.address);
        const base = { chain, key, place: key.place, state, onBusy: () => {}, onDone: () => {} };
        const host = document.createElement('div');
        document.body.append(host);
        // A press here that ended in an error.
        host.append(takeHomePanel(base));
        vi.mocked(takeHome).mockResolvedValueOnce({ kind: 'error', code: 'rejected', message: '' });
        type(host.querySelector('#th-addr') as HTMLInputElement, dest());
        buttonByText(host, t('take.go')).click();
        await flush();
        expect(host.textContent).toContain(t('take.err.rejected'));
        // Drawn again with an automatic take for the same gift.
        const failed = vi.fn();
        const started = vi.fn();
        host.replaceChildren(takeHomePanel({ ...base, auto: { to: dest(), asked: null, live: () => true, failed, started } }));
        await flush();
        expect(failed).toHaveBeenCalledTimes(1);
        expect(started).not.toHaveBeenCalled();
        expect(calls()).toHaveLength(1);
        host.remove();
    });
});

describe('what a chain may take, read and wait for', () => {
    it('the gift pressed for held a token and next to no XEC: a gift with that token and much XEC is not taken in its place', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.describe(ID, { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
        const l = shared(chain, []);
        const giver = { tx: { inputs: [GIVER], outputs: [] }, height: 2 };
        chain.fund(l.keys[0]!.address, 1_000n, { tx: { inputs: [GIVER], outputs: [] }, height: 1 });
        chain.fund(l.keys[0]!.address, 546n, { tokenInfo: tok(ID), ...giver });
        chain.fund(l.keys[1]!.address, 9_000n, { tx: { inputs: [GIVER], outputs: [] }, height: 1 });
        chain.fund(l.keys[1]!.address, 546n, { tokenInfo: tok(ID), ...giver });
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        await until(() => main(a).querySelector('.token-card') !== null);
        chain.nextVerdict('conflict', 5);
        await take(a, dest());
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush(20);
        expect(calls()).toHaveLength(1);
        expect(calls()[0]!.tokenId).toBe(ID);
        expect(await kindAt(chain, l.keys[1]!.address)).toBe('funded');
    });

    it('the token asked for, and the only other gift holds another token: it is not taken', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        chain.describe(ID, { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
        const l = shared(chain, []);
        const giver = { tx: { inputs: [GIVER], outputs: [] }, height: 2 };
        [0, 1].forEach(i => chain.fund(l.keys[i]!.address, 9_000n, { tx: { inputs: [GIVER], outputs: [] }, height: 1 }));
        chain.fund(l.keys[0]!.address, 546n, { tokenInfo: tok(ID), ...giver });
        chain.fund(l.keys[1]!.address, 546n, { tokenInfo: tok(SPAM), ...giver });
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        await until(() => main(a).querySelector('.token-card') !== null);
        chain.nextVerdict('conflict', 5);
        await take(a, dest());
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush(20);
        expect(calls()).toHaveLength(1);
        expect(await kindAt(chain, l.keys[1]!.address)).toBe('funded');
    });

    it('an automatic take not made within a minute of the move is not made at all, and the chain is over', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const chain = createDemoChain();
            const secret = newSecret();
            const keys = [0, 1].map(i => plainGift(secret, i));
            keys.forEach(k => chain.fund(k.address, 9_000n));
            const funded = (await chain.read(keys[1]!.address)) as PackageState;
            const g = makeGroup(chain, keys, keys.map(k => k.place), false, [funded, funded]);
            const moves: number[] = [];
            g.view = { moveTo: i => void moves.push(i), ended: vi.fn(), none: vi.fn() };
            chain.steal(keys[0]!.address);
            lostAt(g, 0, {}, { to: dest(), asked: null }, undefined, false);
            await until(() => moves.length === 1);
            expect(autoLive(g, 1)).toBe(true);
            vi.setSystemTime(Date.now() + 61_000);
            expect(autoLive(g, 1)).toBe(false);
            expect(g.run).toBeUndefined();
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('an automatic take that comes too late', () => {
    it('the next gift\'s screen cannot read it for over a minute: once it can, nothing is taken, and its form is left for a press', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const chain = createDemoChain({ delayMs: 5 });
            const l = shared(chain, [5_000n, 6_000n]);
            const a = openAt(l.frag, chain);
            await until(() => main(a).querySelector('.tap') !== null);
            await reveal(a);
            const b = l.keys[1]!.address;
            let reads = 0;
            const read = chain.read.bind(chain);
            // B's own screen fails its first read (the chain's look at B, just before, went through).
            chain.read = async (address: string) => {
                if (address === b && ++reads === 2) throw new Error('no node answered');
                return read(address);
            };
            chain.nextVerdict('conflict', 5);
            await take(a, dest());
            await until(() => text(a).includes(t('pkg.neterr')));
            expect(calls()).toHaveLength(1);
            // More than a minute later, the person asks again, and the read goes through.
            vi.setSystemTime(Date.now() + 61_000);
            buttonByText(main(a), t('common.retry')).click();
            await until(() => main(a).querySelector('#th-addr') !== null);
            await new Promise(r => setTimeout(r, 100));
            await flush(20);
            expect(calls()).toHaveLength(1);
            expect(await kindAt(chain, b)).toBe('funded');
            expect(main(a).querySelector('.panel-take form, .panel-take .stack')!.closest('[hidden]')).toBeNull();
            expect(text(a)).not.toContain(t('take.working'));
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('what a switch reads', () => {
    it('45 gifts: a lost race reads only the gifts it tries, never the whole link', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, Array.from({ length: 45 }, (_, i) => BigInt(5_000 + i)), { count: 45 });
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await flush(20);
        await reveal(a);
        const reads = vi.spyOn(chain, 'read');
        chain.nextVerdict('conflict', 5);
        await take(a, dest());
        await until(() => text(a).includes(t('take.done.title')));
        await flush(20);
        const first = calls()[0]!.place.address;
        const second = calls()[1]!.place.address;
        const others = new Set(reads.mock.calls.map(c => c[0]).filter(x => x !== first && x !== second));
        // At most three probes per switch (here the first probe is there): never a look at the link's 45.
        expect(others.size).toBeLessThanOrEqual(2);
        expect(reads.mock.calls.length).toBeLessThan(12);
    });

    it('255 gifts (a group made by hand): a switch reads three at most, a chain six, and nothing else', async () => {
        const chain = createDemoChain();
        const secret = newSecret();
        const keys = Array.from({ length: 255 }, (_, i) => plainGift(secret, i));
        const funded: PackageState = { kind: 'funded', coins: [], xecSats: 9_000n, hasToken: false, allFinal: true };
        const g = makeGroup(chain, keys, keys.map(k => k.place), false, keys.map(() => funded));
        const moves: number[] = [];
        const view: GroupView = { moveTo: i => void moves.push(i), ended: vi.fn(), none: vi.fn() };
        g.view = view;
        let nth = 0;
        const reads: string[] = [];
        // Every gift read is taken by now, except the third one read.
        chain.read = async address => {
            reads.push(address);
            return ++nth === 3 ? { ...funded, coins: [{ txid: 'aa'.repeat(32), outIdx: 0, sats: 9_000n, token: false, final: true }] } : { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
        };
        // (a): three reads, then no more.
        nth = 10;
        expect(await seenTaken(g, 0, () => ({}))).toBe('unread');
        expect(reads).toHaveLength(3);
        // (b): a chain finds one at its third read; that one is gone at its own screen; three more, then it ends.
        reads.length = 0;
        nth = 0;
        lostAt(g, 7, {}, { to: dest(), asked: null }, undefined, false);
        await until(() => moves.length === 1);
        expect(reads).toHaveLength(3);
        goneAtMount(g, moves[0]!);
        await until(() => (view.ended as ReturnType<typeof vi.fn>).mock.calls.length === 1);
        expect(reads).toHaveLength(6);
        expect(new Set(reads).size).toBe(6);
        expect(g.run).toBeUndefined();
    });
});

describe('(a) keeps the look', () => {
    it('a paid wrapper seen paid for stays on the gift that takes its place, without another look at what was paid', async () => {
        const maker = plainGift(new Uint8Array(16).fill(0x33));
        const offer = { sats: 50_000n, payTo: maker.address };
        const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
        const p2pkh = (pkh: Uint8Array) => `76a914${hex(pkh)}88ac`;
        setOfferForDev('mecha', offer);
        const chain = createDemoChain({ delayMs: 5 });
        const l = shared(chain, [], { wrapper: 'mecha' });
        chain.fund(l.keys[0]!.address, 8888n, { tx: { inputs: [GIVER], outputs: [{ sats: 0n, script: '6a' + stampOpReturnRaw('mecha', l.keys[0]!.pkh) }, { sats: 8888n, script: p2pkh(l.keys[0]!.pkh) }, { sats: offer.sats, script: p2pkh(maker.pkh) }] } });
        chain.fund(l.keys[1]!.address, 7777n);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null && document.documentElement.dataset.wears === 'mecha');
        await reveal(a);
        const details = vi.spyOn(chain, 'detail');
        chain.steal(l.keys[0]!.address);
        await until(() => shownAmount(a).includes(amount(7_777n)));
        expect(document.documentElement.dataset.wears).toBe('mecha');
        expect(details).not.toHaveBeenCalled();
    });
});

describe('(a) the switched gift: its figure counts from the one that was on screen (S3)', () => {
    const block = (a: Booted): HTMLElement => main(a).querySelector('.amount-block') as HTMLElement;
    const real = (a: Booted): string => block(a).querySelector('.amount:not(.sw-ov)')?.textContent ?? '';
    const copy = (a: Booted): HTMLElement | null => block(a).querySelector('.sw-ov');
    const cells = (ov: Element): string => [...ov.querySelectorAll('[data-ch]')].map(c => c.getAttribute('data-ch')).join('');
    /**
     * The page's time, held: `performance.now` stands still (or steps by `tick` at each look), animation frames wait,
     * and timers of 600 ms or more (the count's fallback, the button's second) wait for `advance`. Shorter timers (the
     * demo chain's delays, `until`'s polling) run as usual, so the switch itself happens in real time.
     */
    function holdTime(tick = 0) {
        let now = performance.now();
        const realTimeout = globalThis.setTimeout;
        const frames: FrameRequestCallback[] = [];
        let timers: { at: number; fn: () => void }[] = [];
        vi.spyOn(performance, 'now').mockImplementation(() => (now += tick));
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
        vi.stubGlobal('setTimeout', ((fn: (...a: unknown[]) => void, ms = 0, ...args: unknown[]) => {
            if (ms < 600) return realTimeout(fn, ms, ...args);
            timers.push({ at: now + ms, fn: () => fn(...args) });
            return 0;
        }) as unknown as typeof setTimeout);
        return {
            /** Move the held time on by `ms`: the frames that wait are drawn at it, the timers due then run. */
            advance(ms: number): void {
                now += ms;
                for (const f of frames.splice(0)) f(now);
                const due = timers.filter(x => x.at <= now);
                timers = timers.filter(x => x.at > now);
                for (const x of due) x.fn();
            },
        };
    }
    /** Open gift 0 of a link of three, then take it from under the person; resolves once another is on screen. */
    async function switched(chain: DemoChain, lang: 'en' | 'de' | 'vi', sats: readonly bigint[], before?: () => void) {
        if (lang !== 'en') await setLang(lang);
        const l = shared(chain, sats);
        const a = openAt(l.frag, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        expect(real(a)).toBe(formatXec(sats[0]!, lang));
        before?.();
        chain.steal(l.keys[0]!.address);
        await until(() => main(a).querySelector('.swap-note') !== null);
        return { a, l };
    }
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('counts to the exact new figure, in the page\'s own spelling; the notice is what is read, the counting digits are not', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        const sats = [88_888n, 1_234_567n, 1_234_567n];
        let time!: ReturnType<typeof holdTime>;
        const { a } = await switched(chain, 'de', sats, () => void (time = holdTime()));
        const want = formatXec(1_234_567n, 'de');
        expect(want).toBe('12.345,67');
        // From the first frame the real figure is the new one, and the notice says it.
        expect(real(a)).toBe(want);
        const note = main(a).querySelector('.swap-note') as HTMLElement;
        expect(note.getAttribute('role')).toBe('status');
        expect(note.textContent).toContain(t('pkg.many.switched', { amount: want }));
        expect(note.querySelector('.swap-chip')!.getAttribute('aria-hidden')).toBe('true');
        expect(block(a).classList.contains('is-swapped')).toBe(true);
        expect(block(a).querySelector('.sw-ring')!.getAttribute('aria-hidden')).toBe('true');
        // The copy that counts is hidden from screen readers and adds no text to the page.
        const ov = copy(a)!;
        expect(ov).not.toBeNull();
        expect(ov.getAttribute('aria-hidden')).toBe('true');
        expect(ov.textContent).toBe('');
        expect(block(a).textContent).not.toContain(formatXec(88_888n, 'de'));
        expect(cells(ov)).toBe(formatXec(88_888n, 'de'));
        // On the way: a figure spelt as the page spells it (point for thousands, comma for cents in German).
        time.advance(300);
        const mid = cells(copy(a)!);
        expect(mid).not.toBe(formatXec(88_888n, 'de'));
        expect(mid).toMatch(/^\d{1,3}(\.\d{3})*(,\d{2})?$/);
        time.advance(400);
        expect(copy(a)).toBeNull();
        expect(block(a).classList.contains('is-counting')).toBe(false);
        expect(real(a)).toBe(want);
    });

    it('reduced motion: the new figure at once, nothing counts, the ring stands still', async () => {
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
        const chain = createDemoChain({ delayMs: 5 });
        const { a } = await switched(chain, 'vi', [5_000n, 6_000n, 6_000n]);
        expect(copy(a)).toBeNull();
        expect(block(a).classList.contains('is-still')).toBe(true);
        expect(block(a).querySelector('.sw-ring')).not.toBeNull();
        expect(real(a)).toBe(formatXec(6_000n, 'vi'));
    });

    it('a second switch during the count lands on the last gift\'s figure, with one block and no copy left', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        let time!: ReturnType<typeof holdTime>;
        const { a, l } = await switched(chain, 'en', [5_000n, 6_000n, 7_000n], () => void (time = holdTime()));
        const first = real(a) === amount(6_000n) ? 1 : 2;
        const last = amount(BigInt(5_000 + (first === 1 ? 2 : 1) * 1_000));
        // Taken too, while its figure still counts.
        time.advance(200);
        expect(copy(a)).not.toBeNull();
        chain.steal(l.keys[first]!.address);
        await until(() => real(a) === last);
        expect(cells(copy(a)!)).toBe(amount(BigInt(5_000 + first * 1_000)));
        time.advance(800);
        expect(main(a).querySelectorAll('.amount-block')).toHaveLength(1);
        expect(main(a).querySelector('.sw-ov')).toBeNull();
        expect(real(a)).toBe(last);
        expect(text(a)).toContain(t('pkg.many.switched', { amount: last }));
    });

    it('the first figure painted is the one that was on screen, even with time moving at each look; with no frames at all the copy still goes', async () => {
        // Every figure painted into a counting copy, in order: the first is the first drawing's first paint.
        const painted: string[] = [];
        const replace = Element.prototype.replaceChildren;
        vi.spyOn(Element.prototype, 'replaceChildren').mockImplementation(function (this: Element, ...nodes: (Node | string)[]) {
            replace.apply(this, nodes);
            if (this.classList.contains('sw-ov')) painted.push(cells(this));
        });
        const chain = createDemoChain({ delayMs: 5 });
        let time!: ReturnType<typeof holdTime>;
        // The clock steps 1 ms each time it is read: a first drawing that read it twice would not start at the start.
        const { a } = await switched(chain, 'de', [88_888n, 1_234_567n, 1_234_567n], () => void (time = holdTime(1)));
        expect(painted[0]).toBe(formatXec(88_888n, 'de'));
        // No frame is ever drawn: the fallback timer takes the copy away when the count's time is up.
        time.advance(800);
        expect(copy(a)).toBeNull();
        expect(real(a)).toBe(formatXec(1_234_567n, 'de'));
    });

    it('plays once per screen: drawn again during the count (the QR shown) it carries on from where it was; drawn again after, it does not play', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        let time!: ReturnType<typeof holdTime>;
        const from = 10_000n;
        const to = 90_000n;
        const { a } = await switched(chain, 'en', [from, to, to], () => void (time = holdTime()));
        // Any drawing the screen made on its own came at the same held moment: the copy is at its start.
        expect(cells(copy(a)!)).toBe(amount(from));
        time.advance(300);
        buttonByText(main(a), t('pkg.qr')).click();
        const b = block(a);
        expect(b.style.getPropertyValue('--sw-dt')).toBe('-300ms');
        expect(cells(copy(a)!)).toBe(amount(from + BigInt(Math.round(Number(to - from) * (1 - Math.pow(0.5, 3))))));
        expect(real(a)).toBe(amount(to));
        // The count is over: drawn again, the ring may still fade, but nothing counts.
        time.advance(400);
        buttonByText(main(a), t('link.qr.hide')).click();
        expect(block(a).classList.contains('is-swapped')).toBe(true);
        expect(copy(a)).toBeNull();
        // The whole moment is over: drawn again, it is a plain figure.
        time.advance(1_200);
        buttonByText(main(a), t('pkg.qr')).click();
        expect(block(a).classList.contains('is-swapped')).toBe(false);
        expect(real(a)).toBe(amount(to));
    });

    it('the gift screen\'s own "take it home" waits a second from the switch, then may be pressed', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        let time!: ReturnType<typeof holdTime>;
        const { a } = await switched(chain, 'en', [5_000n, 6_000n, 7_000n], () => void (time = holdTime()));
        const outer = (): HTMLButtonElement => main(a).querySelector('.actions .btn-primary') as HTMLButtonElement;
        expect(outer().textContent).toBe(t('pkg.take'));
        expect(outer().disabled).toBe(true);
        time.advance(900);
        expect(outer().disabled).toBe(true);
        time.advance(200);
        expect(outer().disabled).toBe(false);
    });

    it('reads nothing of its own: no gift is read while the figure counts', async () => {
        const chain = createDemoChain({ delayMs: 5 });
        let time!: ReturnType<typeof holdTime>;
        const { a } = await switched(chain, 'en', [5_000n, 6_000n, 7_000n], () => void (time = holdTime()));
        const reads = vi.spyOn(chain, 'read');
        expect(copy(a)).not.toBeNull();
        for (let i = 0; i < 8; i++) {
            time.advance(100);
            await flush();
        }
        expect(copy(a)).toBeNull();
        expect(reads).not.toHaveBeenCalled();
    });
});
