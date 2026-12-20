/**
 * A guarded link as the people it was posted to see it (`guardReceiver.ts`). Every screen here comes from what the
 * guard's own rules answer (`server/guard`, behind the test world's road), on the test's pretend chain; the few
 * answers a test cannot bring about by living through them (a draw that is full, a network locked out for hours, a
 * busy server) are put on the road as the guard words them.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

/** What the receivers' board of a guarded link was made from, each time one was made: looked at by the test of its nicknames. */
const boards = vi.hoisted(() => ({ made: [] as (() => { readonly link: { readonly secret: Uint8Array } })[] }));
vi.mock('./boardEntry', async orig => {
    const real = await orig<typeof import('./boardEntry')>();
    const boardEntryFor: typeof real.boardEntryFor = (key, make) => {
        boards.made.push(make);
        return real.boardEntryFor(key, make);
    };
    return { ...real, boardEntryFor };
});

import { DEFAULT_WRAPPER, createDemoChain, deriveKey, encodeLink, formatXec, newSecret, plainPlace, setGuardedLinksForTests } from '../core';
import { inLang, wrapperById } from '../wrappers';
import type { DemoChain, PackageKey } from '../core';
import { makeGuarded, guardKeys } from '../core/guard/gifts';
import { HOLD_SEC } from '../core/guard/rule';
import type { Board, RuleWhen } from '../core/guard/rule';
import { giverProofOf, newToWire, sealSk, seatOf } from '../core/guard/seal';
import { mac, unb64 } from '../../server/guard/wire';
import { b64urlDecode, b64urlEncode } from '../core/link';
import { plainGift } from '../core/testkit';
import { getLang, localeOf, setLang, t, tables_forTest } from '../i18n';
import { scriptOfAddress } from './boardEntry';
import { destroyCapsules } from './capsule';
import { forgetGuarded, setGuardJitterForTests } from './guardReceiver';
import { forgetSeat, seatRoot } from './guardSeat';
import { forgetPackages } from './screens/package';
import { forgetTakes } from './screens/takeHome';
import { fmtDraw } from './guardWords';
import type { GuardOp, GuardSend } from './guardClient';
import { boot, buttonByText, fakeGuard, flush, resetPage, type, type Booted, type FakeGuard } from './testkit';
import { fmtClock } from './timedText';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    // Guarded links ship switched off (`core/gate.ts`): these tests are about them, so they switch them on.
    setGuardedLinksForTests(true);
    setGuardJitterForTests(0);
    boards.made.length = 0;
    show('visible');
});
afterEach(() => {
    setGuardedLinksForTests(null);
    app?.stop();
    app = null;
    destroyCapsules();
    show('visible');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
const text = (): string => main().textContent ?? '';
const $ = <T extends HTMLElement>(sel: string): T | null => main().querySelector<T>(sel);
const title = (): string => $('.state-title')?.textContent ?? '';
const dim = (): boolean => $('.plate')?.classList.contains('plate--dim') === true;
const bar = (): string => {
    const el = $('.sbar');
    return el === null || el.hidden || el.querySelector<HTMLElement>('.sbar-zone')!.hidden ? '' : (el.querySelector('.sbar-words')?.textContent ?? '');
};
/** The button that opens the list of the gifts, where there is one to press. */
const details = (): HTMLButtonElement | null => {
    const el = $<HTMLButtonElement>('.sbar-more');
    return el === null || el.closest('[hidden]') !== null ? null : el;
};
/** The card it opens: how many gifts it lists, or null when it is not open. */
const card = (): number | null => {
    const el = document.querySelectorAll('.sbl');
    expect(el.length).toBeLessThan(2);
    return el.length === 0 ? null : el[0]!.querySelectorAll('.sbl-row').length;
};
/** The gifts in two figures, where a screen shows them so. */
const strip = (): string => {
    const el = $('.guard-wait-strip');
    return el === null || el.closest('[hidden]') !== null ? '' : [...$('.guard-wait-said')!.children].map(x => x.textContent).join(', ');
};
/** A guard's answer to every ask, and what its look says besides what it would. */
const says = (w: World, ask: (now: number) => unknown, look: Record<string, unknown> | ((n: number) => Record<string, unknown>) = {}): void => {
    let n = 0;
    w.tamper((op, a) => (op === 'ask' ? ask(Math.floor(Date.now() / 1000)) : { look: { ...(a.look as object), ...(typeof look === 'function' ? look(++n) : look) } }));
};
async function until(fn: () => boolean, ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out: ' + text().slice(0, 300));
        await new Promise(r => setTimeout(r, 10));
    }
}
function show(state: 'visible' | 'hidden'): void {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
}
const stored = (): Record<string, string | null> => Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]));
const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

/** A whole minute well ahead of this machine's clock: the guard's clock is set around it by each test. */
const T = (Math.floor(Date.now() / 60_000) + 600) * 60;

interface World {
    readonly chain: DemoChain;
    readonly guard: FakeGuard;
    readonly k: Uint8Array;
    readonly m: Uint8Array;
    readonly keys: readonly PackageKey[];
    readonly places: readonly string[];
    readonly frag: string;
    readonly lid: string;
    /** Set the guard's clock to this moment. */
    clock(sec: number): void;
    /** Another person asks for a gift: a seat of their own, on the network named. The guard's answer. */
    other(seat: number, net: string, password?: string): Promise<Record<string, unknown>>;
    /** The requests the page sent, by operation. */
    sent(op: 'look' | 'ask'): Record<string, unknown>[];
    fund(i: number): void;
    /** The giver's page tells the guard which transaction paid for the gifts. */
    tell(): Promise<void>;
    /** Change what the guard answers the page, on its way to the page (the guard itself decides as ever). */
    tamper(change: (op: GuardOp, answer: Record<string, unknown>) => unknown): void;
}
const SATS = (i: number): bigint => BigInt(100_000 + i * 1000);

/** A guarded link left with the guard as its giver's page leaves it, its gifts paid for (unless `fund` says which, or none). */
async function world(o: { n?: number; when?: RuleWhen; windowSec?: number; perNet?: number; password?: string; board?: Board; holdSec?: 60 | 180 | 1800; seat?: 'any'; fund?: readonly number[]; told?: boolean; known?: boolean; at?: number; wrapper?: string } = {}): Promise<World> {
    const chain = createDemoChain();
    const guard = fakeGuard(chain);
    const clock = (sec: number): void => {
        guard.skew = sec - Math.floor(Date.now() / 1000);
    };
    if (o.at !== undefined) clock(o.at);
    const k = newSecret();
    const m = newSecret();
    const n = o.n ?? 3;
    const keys = Array.from({ length: n }, (_, i) => deriveKey(m, i));
    const places = keys.map(key => plainPlace(key).address);
    const g = await makeGuarded(k, m, o.password, keys, { when: o.when ?? { kind: 'now' }, windowSec: o.windowSec ?? 0, perNet: o.perNet ?? 3, board: o.board, holdSec: o.holdSec, seat: o.seat });
    const lid = b64urlEncode(g.body.lid);
    if (o.known !== false) expect(await guard.send('new', JSON.stringify({ ...newToWire(g.body), rule: g.rule }))).toEqual({ ok: true });
    const fund = (i: number): void => chain.fund(places[i]!, SATS(i), { txid: 'ab'.repeat(32), outIdx: i });
    for (const i of o.fund ?? keys.map((_, i) => i)) fund(i);
    const tell = async (): Promise<void> => {
        expect(await guard.ask('funded', { lid, giverProof: b64urlEncode(giverProofOf(m)), txids: ['ab'.repeat(32)] }, 'giver-net')).toEqual({ ok: true });
    };
    if (o.told === true) await tell();
    guard.calls.length = 0;
    const url = encodeLink({ version: 1, secret: k, wrapper: o.wrapper ?? 'signal', many: true, guarded: g.guarded }, location.origin);
    return {
        chain,
        guard,
        k,
        m,
        keys,
        places,
        frag: url.slice(url.indexOf('#')),
        lid,
        clock,
        fund,
        tell,
        tamper(change) {
            const send = guard.send;
            const changed: GuardSend = async (op, body) => {
                const a = await send(op, body);
                return a !== null && typeof a === 'object' ? change(op, a as Record<string, unknown>) : a;
            };
            (guard as { send: GuardSend }).send = changed;
        },
        async other(seat, net, password) {
            const ks = await guardKeys(k, password);
            const body = { lid, kProof: b64urlEncode(ks.kProof), seat: b64urlEncode(new Uint8Array(16).fill(seat)), ...(password !== undefined ? { pwProof: b64urlEncode(ks.pwProof) } : {}) };
            return (await guard.ask('ask', body, net)) as unknown as Record<string, unknown>;
        },
        sent: op => guard.calls.filter(c => c.op === op).map(c => JSON.parse(c.body) as Record<string, unknown>),
    };
}
function open(w: World): void {
    history.replaceState(null, '', '/' + w.frag);
    app = boot(w.chain, { stay: true, guard: w.guard });
}
/** The page loaded again: nothing of the tab is left, only what the browser keeps. */
function reload(w: World): void {
    app!.stop();
    document.body.replaceChildren();
    destroyCapsules();
    forgetGuarded();
    forgetPackages();
    forgetTakes();
    setGuardJitterForTests(0);
    forgetSeat();
    open(w);
}
const invited = (): boolean => $('.invite') !== null;
/** Which gift is on screen, told by the amount it shows once opened (each gift holds its own). */
async function reveal(w: World): Promise<number> {
    await until(invited);
    await flush();
    ($('.tap') as HTMLButtonElement).click();
    const at = (): number => w.keys.findIndex((_, j) => ($('.amount-block')?.textContent ?? '').includes(formatXec(SATS(j), 'en')));
    await until(() => at() >= 0);
    return at();
}
/** A moment as the page says it: the hour and minute, with the day when that is not today. */
function at(sec: number): string {
    const d = new Date(sec * 1000);
    const today = new Date();
    if (d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()) return fmtClock(sec);
    return `${fmtClock(sec)}, ${new Intl.DateTimeFormat(localeOf(getLang()), { day: 'numeric', month: 'long' }).format(d)}`;
}
/** A time as it runs, in seconds; null for anything else. */
const secs = (said: string | null | undefined): number | null => {
    const m = /^(\d\d):(\d\d)$/.exec(said ?? '');
    return m === null ? null : Number(m[1]) * 60 + Number(m[2]);
};
/** The seconds the small print of the open gift names as a time that runs, or null when it is not that sentence. */
function runningLine(said: string | null | undefined): number | null {
    const [before, after] = t('gd.held.note.run').split('{left}') as [string, string];
    if (said === null || said === undefined || !said.startsWith(before) || !said.endsWith(after)) return null;
    return secs(said.slice(before.length, said.length - after.length));
}
/** The seconds left that the closed gift's box shows beside "kept for you", or null when it shows none. */
function runningBox(): number | null {
    const figure = $('.invite [role="timer"]');
    const box = figure?.parentElement;
    if (!figure || !box || box.closest('[hidden]') !== null) return null;
    expect(box.textContent).toBe(t('gd.held.run.label') + figure.textContent);
    // The sentence under it says what to do before then.
    expect(lead()).toBe(t('gd.held.run'));
    return secs(figure.textContent);
}
/** The line above the slide of a gift still closed. */
const lead = (): string => $('.invite .lead')?.textContent ?? '';
const asksLost = (w: World): Record<string, unknown>[] => w.sent('ask').filter(b => 'lost' in b);
const newer = (): boolean => app!.root.querySelector('h1')?.textContent === t('pkg.newer.title');
/** Take the open gift home to an address, and wait until the chain says it left. Which address. */
async function takeHomeFrom(w: World, i: number): Promise<string> {
    buttonByText(main(), t('pkg.take')).click();
    await flush();
    const to = plainGift(newSecret()).address;
    type($('#th-addr') as HTMLInputElement, to);
    buttonByText($('.panel-take')!, t('take.go')).click();
    let kind = '';
    await until(() => (void w.chain.read(w.places[i]!).then(st => (kind = st.kind)), kind === 'taken'));
    await flush(30);
    return to;
}
/** What must never be said to someone who waits. */
function neverSaid(): void {
    expect(text()).not.toMatch(/people (are )?waiting|tries left|on the list|still whole/i);
}

describe('a guarded link that hands out at once', () => {
    it('asks the guard, opens the sealed key it is handed and shows the gift as every gift is shown; the gift goes home by the usual way, and the guard is not asked for another', async () => {
        const w = await world();
        open(w);
        await until(invited);
        // One look, then one ask: with the proof of the link, this browser's seat, and no word of a password.
        expect(w.guard.calls.map(c => c.op)).toEqual(['look', 'ask']);
        expect(Object.keys(w.sent('look')[0]!)).toEqual(['lid']);
        expect(Object.keys(w.sent('ask')[0]!).sort()).toEqual(['kProof', 'lid', 'seat']);
        // The gift is kept for this person for a quarter of an hour from now, and says so above its slide.
        const left = runningBox()!;
        expect(left).toBeGreaterThan(HOLD_SEC - 30);
        expect(left).toBeLessThanOrEqual(HOLD_SEC);
        // The first screen of the link this person sees: who hands the gift out, and what that server sees.
        expect([...main().querySelectorAll('.below .note')].map(x => x.textContent)).toContain(t('gd.server'));
        expect(text()).not.toContain(t('gd.again'));
        // The bar that counts the gifts is not on the invite.
        expect(bar()).toBe('');
        expect(dim()).toBe(false);
        const i = await reveal(w);
        // Home: the take panel says the deadline once more; the money leaves the gift's own place and no other.
        buttonByText(main(), t('pkg.take')).click();
        await flush();
        // The whole line, with what is left of the same time.
        const still = [...main().querySelectorAll('.fine .note')].map(x => runningLine(x.textContent)).find(x => x !== null)!;
        expect(still).toBeGreaterThan(HOLD_SEC - 60);
        expect(still).toBeLessThanOrEqual(left);
        // A guarded gift has no link of its own: nothing offers to show "this link" as a QR.
        expect([...main().querySelectorAll('button')].some(x => x.textContent?.trim() === t('pkg.qr'))).toBe(false);
        const to = plainGift(newSecret()).address;
        type($('#th-addr') as HTMLInputElement, to);
        buttonByText($('.panel-take')!, t('take.go')).click();
        let kind = '';
        await until(() => (void w.chain.read(w.places[i]!).then(st => (kind = st.kind)), kind === 'taken'));
        // The take is over only once it is final, and then the address is kept for the next gift: waited for here,
        // so that this write never lands in a later test.
        await until(() => localStorage.getItem('gift.dest') === to, 30_000);
        for (const [j, p] of w.places.entries()) if (j !== i) expect((await w.chain.read(p)).kind).toBe('funded');
        // A gift this person took home is not one that went to somebody else: the guard is not asked for another.
        await flush(30);
        expect(w.sent('ask').filter(b => 'lost' in b).length).toBe(0);
        // The screen stays the one of a gift taken home.
        expect($('.invite')).toBeNull();
        expect($('.state-title')).toBeNull();
    }, 60_000);

    it('a guarded link\'s screen carries no footer that says no server keeps data; once it is left, the page\'s usual footer is back', async () => {
        const w = await world();
        open(w);
        await until(invited);
        expect(app!.root.textContent).not.toContain(t('app.footer.1'));
        history.replaceState(null, '', '/');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await until(() => app!.root.querySelector('.screen-home') !== null);
        expect(app!.root.querySelector('.footer p')!.textContent).toBe(t('app.footer.1'));
    });

    it('keeps nothing but the seat: sixteen random bytes, and no part of the link, the key or the address', async () => {
        const w = await world();
        open(w);
        await until(invited);
        const s = stored();
        expect(Object.keys(s)).toEqual(['gift.seat']);
        expect(s['gift.seat']).toMatch(/^[0-9a-f]{32}$/);
        expect(sessionStorage.length).toBe(0);
        const all = JSON.stringify(s);
        for (const secret of [w.k, w.m, ...w.keys.map(key => key.sk)]) {
            expect(all).not.toContain(hex(secret));
            expect(all).not.toContain(b64urlEncode(secret));
        }
        // The seat the guard is sent is not the bytes kept: it is made from them for this one link.
        const seat = w.sent('ask')[0]!.seat as string;
        expect(seat).not.toBe(b64urlEncode(Uint8Array.from(s['gift.seat']!.match(/../g)!.map(x => parseInt(x, 16)))));
        // The address bar is as it was, and nothing was sent with the secret in it.
        expect(location.hash).toBe(w.frag);
        expect(location.search).toBe('');
        for (const c of w.guard.calls) {
            expect(c.body).not.toContain(b64urlEncode(w.k));
            expect(c.body).not.toContain(hex(w.k));
        }
    }, 30_000);

    it('the page loaded again within the hold comes back to the same gift; a browser that kept nothing is a newcomer', async () => {
        const w = await world();
        open(w);
        const first = await reveal(w);
        const seat = localStorage.getItem('gift.seat');
        reload(w);
        expect(await reveal(w)).toBe(first);
        expect(localStorage.getItem('gift.seat')).toBe(seat);
        expect(new Set(w.sent('ask').map(b => b.seat)).size).toBe(1);
        // The same deadline as before: the hold runs from when the gift was first handed out.
        localStorage.clear();
        reload(w);
        expect(await reveal(w)).not.toBe(first);
        expect(new Set(w.sent('ask').map(b => b.seat)).size).toBe(2);
    }, 60_000);

    it('a screen drawn again in another language stays on its gift and asks the guard for nothing new', async () => {
        const w = await world();
        open(w);
        await until(invited);
        const asks = w.sent('ask').length;
        setLang('vi');
        await until(() => $('.invite .lead')?.textContent === tables_forTest().vi['gd.held.run']);
        await flush(20);
        expect(w.sent('ask').length).toBe(asks);
        setLang('en');
    }, 30_000);

    it('switched off, a guarded link is a link a newer page made, and the guard is not asked', async () => {
        const w = await world();
        setGuardedLinksForTests(false);
        open(w);
        await flush(20);
        expect(app!.root.querySelector('h1')?.textContent).toBe(t('pkg.newer.title'));
        expect(app!.root.querySelector('.screen-invalid')).not.toBeNull();
        expect(w.guard.calls.length).toBe(0);
        expect(localStorage.getItem('gift.seat')).toBeNull();
    }, 30_000);

    it('the root of a big link (tag 0x06) is a link a newer page made: this page has no screen for it yet', async () => {
        const w = await world();
        history.replaceState(null, '', `/#1.96.${b64urlEncode(new Uint8Array(16).fill(5))}.signal.BgID6A`);
        app = boot(w.chain, { stay: true, guard: w.guard });
        await flush(20);
        expect(app!.root.querySelector('h1')?.textContent).toBe(t('pkg.newer.title'));
        expect(w.guard.calls.length).toBe(0);
    }, 30_000);
});

describe('a set time', () => {
    it('waits with the time, a countdown on the guard\'s clock and the bar; when the time comes the page asks by itself', async () => {
        // The device's clock is ten hours off the guard's: the countdown follows the guard.
        const w = await world({ when: { kind: 'at', t: T }, at: T - 3, told: true });
        open(w);
        await until(() => title() !== '');
        expect(title()).toBe(t('gd.wait.title', { time: at(T) }));
        expect($('.timed-label')!.textContent).toBe(t('gd.left.label'));
        expect($('.timed-count')!.getAttribute('role')).toBe('timer');
        expect($('.timed-count')!.textContent).toMatch(/^00:0[0-3]$/);
        expect($('.timed-certain')!.textContent).toBe(t('gd.wait.first'));
        expect($('.timed-around')!.textContent).toBe(t('gd.wait.auto'));
        expect(t('gd.wait.auto')).toContain('Keep this page open on your screen');
        // Every gift paid for and known to the guard: the count is said plainly.
        expect(bar()).toBe(t('pkg.many.left.short', { k: 3, n: 3 }));
        expect(text()).toContain(t('gd.server'));
        expect(text()).toContain(t('pkg.empty.scam'));
        expect(dim()).toBe(false);
        neverSaid();
        expect(w.sent('ask').length).toBe(1);
        // No press, no reload: at the time the page asks, and the gift is there.
        await until(invited, 10_000);
        expect(w.sent('ask').length).toBe(2);
        // The server was already spoken of on the waiting screen: not again under the slide.
        expect([...main().querySelectorAll('.below .note')].map(x => x.textContent)).not.toContain(t('gd.server'));
    }, 30_000);

    it('far from the time the figure is in words; no count is said of gifts the guard does not know to be paid for, and it is said once it does', async () => {
        // Nothing is paid for, and the guard was told of no payment: it counts keys, not gifts.
        const w = await world({ when: { kind: 'at', t: T }, at: T - 2 * 3600 - 300, fund: [] });
        open(w);
        await until(() => title() !== '');
        expect($('.timed-count')!.textContent).not.toMatch(/^\d\d:\d\d$/);
        expect($('.timed-count')!.textContent).toMatch(/2/);
        expect(bar()).toBe('');
        expect($('.sbar')).toBeNull();
        expect($('.below .many-head')).toBeNull();
        expect(text()).not.toMatch(/3\/3/);
        // The giver pays, and the giver's page tells the guard: back on the screen, the count is there.
        for (const i of [0, 1, 2]) w.fund(i);
        await w.tell();
        show('hidden');
        show('visible');
        await until(() => bar() === t('pkg.many.left.short', { k: 3, n: 3 }));
        expect(title()).toBe(t('gd.wait.title', { time: at(T) }));
    }, 30_000);

    it('back on the screen, the page asks at once: a phone that slept through the time is handed its gift', async () => {
        const w = await world({ when: { kind: 'at', t: T }, at: T - 600 });
        open(w);
        await until(() => title() !== '');
        show('hidden');
        await flush(10);
        const asks = w.sent('ask').length;
        w.clock(T + 5);
        // Still in the background: nothing is asked.
        await flush(20);
        expect(w.sent('ask').length).toBe(asks);
        show('visible');
        await until(invited);
        expect(w.sent('look').length).toBe(2);
        expect(w.sent('ask').length).toBe(asks + 1);
    }, 30_000);
});

describe('a draw', () => {
    it('says before the time that those there in the first stretch are drawn; in the draw, that the seat is in it; after it, hands the gift', async () => {
        const w = await world({ when: { kind: 'at', t: T }, windowSec: 30, at: T - 2 });
        open(w);
        await until(() => title() !== '');
        expect($('.timed-certain')!.textContent).toBe(t('gd.wait.draw', { len: fmtDraw(30) }));
        // The time comes: the page asks, and is in the draw.
        await until(() => title() === t('gd.draw.title'), 10_000);
        expect($('.timed-label')!.textContent).toBe(t('gd.draw.label'));
        // (The guard's clock is told in whole seconds: the figure may stand a second high, never low.)
        expect($('.timed-count')!.textContent).toMatch(/^00:(2\d|3[01])$/);
        expect($('.timed-certain')!.textContent).toBe(t('gd.draw.in'));
        expect($('.timed-around')!.textContent).toBe(t('gd.draw.same', { len: fmtDraw(30) }));
        // No count of gifts the guard does not know to be paid for, and nothing of who else is in the draw.
        expect(bar()).toBe('');
        expect(text()).toContain(t('pkg.empty.scam'));
        neverSaid();
        // The draw ends while the page was away: back on the screen it reads the result.
        w.clock(T + 31);
        show('hidden');
        show('visible');
        await until(invited);
    }, 40_000);

    it('a draw that holds all it can: the seat is told so and when the page asks again; no count of gifts not known to be paid for', async () => {
        const w = await world({ when: { kind: 'at', t: T }, windowSec: 30, at: T + 1 });
        w.guard.before = op => {
            w.guard.force = op === 'ask' ? { refused: 'full', until: T + 30 } : null;
        };
        open(w);
        await until(() => title() === t('gd.turn.title'));
        expect($('.timed-certain')!.textContent).toBe(t('gd.full.taken'));
        expect($('.timed-around')!.textContent).toBe(t('gd.full.next'));
        expect($('.timed-count')!.textContent).toMatch(/^00:(2\d|30)$/);
        expect(bar()).toBe('');
        expect(dim()).toBe(false);
        neverSaid();
    }, 30_000);
});

describe('rounds', () => {
    it('between rounds it is not this seat\'s turn: the next moment, the bar, and the page asks again by itself', async () => {
        const w = await world({ when: { kind: 'drip', t: T, k: 1, everySec: 60 }, at: T + 57 });
        // The first round's one gift went to someone else.
        expect((await w.other(1, 'net-a')).gift).toBeDefined();
        open(w);
        await until(() => title() === t('gd.turn.title'));
        expect($('.timed-label')!.textContent).toBe(t('gd.turn.label'));
        expect($('.timed-count')!.textContent).toMatch(/^00:0[0-3]$/);
        expect($('.timed-certain')!.textContent).toBe(t('gd.turn.taken'));
        // No draw here: what comes next is a round, and no winner's time is spoken of.
        expect($('.timed-around')!.textContent).toBe(t('gd.turn.next.round'));
        expect(bar()).toBe(t('pkg.bar.left.about', { k: 3, n: 3 }));
        expect(dim()).toBe(false);
        neverSaid();
        await until(invited, 10_000);
    }, 30_000);

    it('before the first round the title says so', async () => {
        // The clock held on a whole second: the count read below is then the one the page started with, however long
        // the steps before it took (a second passing between them used to make it 01:39).
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            vi.setSystemTime(Math.floor(Date.now() / 1000) * 1000);
            const w = await world({ when: { kind: 'drip', t: T, k: 1, everySec: 60 }, at: T - 100 });
            open(w);
            await until(() => title() !== '');
            expect(title()).toContain(fmtClock(T));
            expect(title().startsWith(t('gd.wait.title.drip', { time: '' }).trim())).toBe(true);
            expect($('.timed-count')!.textContent).toBe('01:40');
        } finally {
            vi.useRealTimers();
        }
    }, 30_000);

    const line = (): HTMLElement | null => {
        const el = $('.rounds');
        return el === null || el.closest('[hidden]') !== null ? null : el;
    };
    const says2 = (): [string, string] => [$('.rounds-say .strong')!.textContent!, $('.rounds-more')!.textContent!];
    /** The parts of the screen, from the top. */
    const order = (): string[] =>
        [...$('.below')!.children].map(x => (x.querySelector('.sbar') !== null ? 'bar' : (['state-title', 'timed', 'scam', 'timed-around'].find(c => x.classList.contains(c)) ?? (x.textContent === t('gd.server') ? 'server' : '?'))));
    const drip = (k: number) => ({ kind: 'drip', t: T, k, everySec: 600 }) as const;

    it('one round that hands out everything is no "first round", and has no line', async () => {
        const w = await world({ when: drip(3), at: T - 100, told: true });
        open(w);
        await until(() => title() !== '');
        expect(title()).toBe(t('gd.wait.title', { time: at(T) }));
        expect(line()).toBeNull();
        expect(bar()).not.toBe('');
    }, 30_000);

    it('before the first: the count, the time with the rounds under it, the warning, what can wait, and the line about the server', async () => {
        const w = await world({ when: drip(1), at: T - 100, told: true });
        open(w);
        await until(() => line() !== null);
        expect(says2()).toEqual([t('gd.rounds.next', { n: 1, total: 3, time: at(T) }), t('gd.rounds.each.one')]);
        expect(order()).toEqual(['state-title', 'bar', 'timed', 'scam', 'timed-around', 'server']);
        expect($('.below')!.classList.contains('below--wait')).toBe(true);
        // The drawing is not read out; the sentence is.
        expect($('.rounds-say')!.closest('[aria-hidden]')).toBeNull();
        expect($('.rounds-line')!.closest('[aria-hidden="true"]')).not.toBeNull();
    }, 30_000);

    it('before the first, of gifts not known to be paid for: no rounds, until they are', async () => {
        const w = await world({ when: drip(1), at: T - 100, fund: [] });
        open(w);
        await until(() => title() !== '');
        expect(line()).toBeNull();
        expect(order()).toEqual(['state-title', 'timed', 'scam', 'timed-around', 'server']);
        for (const i of [0, 1, 2]) w.fund(i);
        await w.tell();
        show('hidden');
        show('visible');
        await until(() => line() !== null);
        expect(order()).toEqual(['state-title', 'bar', 'timed', 'scam', 'timed-around', 'server']);
    }, 30_000);

    it('between rounds: the round to come by the rule, though the time counted down to is another; how many each round only where it is known', async () => {
        for (const exact of [true, false]) {
            const w = await world({ n: 4, when: drip(2), windowSec: 30, at: T + 100 });
            // A winner of the first round has twenty seconds more to come.
            says(w, () => ({ wait: T + 120 }), { exact });
            open(w);
            await until(() => line() !== null);
            expect(title()).toBe(t('gd.turn.title'));
            expect(secs($('.timed-count')!.textContent)).toBeLessThanOrEqual(20);
            expect(says2()).toEqual([t('gd.rounds.next', { n: 2, total: 2, time: at(T + 600) }), exact ? t('gd.rounds.each', { k: 2 }) : '']);
            expect(order()).toEqual(['state-title', 'bar', 'timed', 'scam', 'timed-around']);
            app!.stop();
            app = null;
            document.body.replaceChildren();
            forgetGuarded();
        }
    }, 30_000);

    it('in a draw, and at one that is full: the round it is of; none where the gifts are not known to be paid for', async () => {
        for (const [ask, full] of [[{ wait: T + 630, draw: true }, false], [{ refused: 'full', until: T + 630 }, true]] as const)
            for (const exact of [true, false]) {
                const w = await world({ n: 4, when: drip(2), windowSec: 30, at: T + 601 });
                says(w, () => ask, { exact });
                open(w);
                await until(() => title() === t(full ? 'gd.turn.title' : 'gd.draw.title'));
                expect(line() !== null, `${full} ${exact}`).toBe(exact);
                if (exact) expect(says2()).toEqual([t('gd.rounds.now', { n: 2, total: 2 }), t('gd.rounds.each', { k: 2 })]);
                app!.stop();
                app = null;
                document.body.replaceChildren();
                forgetGuarded();
            }
    }, 30_000);

    it('how many each round has is not said of a last round that has fewer', async () => {
        for (const [now, n, each] of [[T + 100, 2, true], [T + 700, 3, false]] as const) {
            const w = await world({ n: 5, when: drip(2), at: now });
            says(w, () => ({ wait: T + 600 * (n - 1) }), { exact: true });
            open(w);
            await until(() => line() !== null);
            expect(says2()).toEqual([t('gd.rounds.next', { n, total: 3, time: at(T + 600 * (n - 1)) }), each ? t('gd.rounds.each', { k: 2 }) : '']);
            app!.stop();
            app = null;
            document.body.replaceChildren();
            forgetGuarded();
        }
    }, 30_000);

    it('gifts that become known as paid for in a draw bring the rounds with their count, not a second later', async () => {
        const w = await world({ n: 4, when: drip(2), windowSec: 30, at: T + 601 });
        says(w, () => ({ wait: T + 630, draw: true }), n => ({ exact: n > 1 }));
        open(w);
        await until(() => title() === t('gd.draw.title'));
        expect(line()).toBeNull();
        show('hidden');
        show('visible');
        await until(() => bar() !== '');
        expect(line()).not.toBeNull();
    }, 30_000);

    it('a new look does not empty the line that has begun to fill before the first round', async () => {
        const w = await world({ when: drip(1), at: T - 20, told: true });
        open(w);
        const filled = (): number => parseFloat($('.rounds-fill')?.style.getPropertyValue('width') ?? '0');
        await until(() => filled() > 3);
        const looks = w.sent('look').length;
        show('hidden');
        show('visible');
        await until(() => w.sent('look').length > looks);
        await flush(40);
        expect(line()).not.toBeNull();
        await until(() => filled() > 6, 3000);
    }, 30_000);

    it('the closer gaps are a waiting screen\'s alone', async () => {
        const w = await world({ when: drip(1), at: T - 100, told: true });
        let gone = false;
        w.tamper((op, a) => (gone && op === 'ask' ? { none: true } : a));
        open(w);
        await until(() => line() !== null);
        expect($('.below--wait')).not.toBeNull();
        gone = true;
        show('hidden');
        show('visible');
        await until(() => title() === t('pkg.many.none.short'));
        expect($('.below--wait')).toBeNull();
        expect(line()).toBeNull();
    }, 30_000);

    it('what a screen that waits watches ends with the screen', async () => {
        const live = new Set<object>();
        const made: object[] = [];
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe(el: Element): void {
                    if (!el.matches('.timed, .rounds-line')) return;
                    live.add(this);
                    made.push(this);
                }
                unobserve(): void {}
                disconnect(): void {
                    live.delete(this);
                }
            },
        );
        const w = await world({ when: drip(1), at: T - 2, told: true });
        open(w);
        await until(() => line() !== null);
        expect(live.size).toBe(2);
        await until(invited, 10_000);
        expect(live.size).toBe(0);
        expect(made.length).toBeGreaterThan(1);
    }, 30_000);
});

describe('one network\'s share', () => {
    it('a network that has had its share is told how many, sees the bar, is told to try another network, and can ask again', async () => {
        const w = await world({ perNet: 1 });
        // Somebody on the same wifi was handed the one gift this network gets.
        expect((await w.other(1, w.guard.net)).gift).toBeDefined();
        open(w);
        await until(() => title() === t('gd.net.title'));
        expect($('.state-next')!.textContent).toBe(t('gd.net.body', { n: 1 }));
        expect(text()).toContain(t('gd.net.try'));
        expect(bar()).toBe(t('pkg.bar.left.about', { k: 3, n: 3 }));
        expect(dim()).toBe(true);
        expect(text()).toContain(t('pkg.empty.scam'));
        // On another network the same press is answered with a gift.
        w.guard.net = 'mobile';
        buttonByText(main(), t('common.retry')).click();
        await until(invited);
    }, 30_000);
});

describe('a password', () => {
    it('is asked for before anything else; too short is wrong without a question to the guard, wrong is said, right opens the gift; nothing of it is kept', async () => {
        const w = await world({ password: 'tet2027' });
        open(w);
        await until(() => title() === t('gd.pw.title'));
        expect($('.state-next')!.textContent).toBe(t('gd.pw.body'));
        const input = (): HTMLInputElement => $('#gd-pw') as HTMLInputElement;
        expect(input().type).toBe('text');
        expect(input().getAttribute('autocomplete')).toBe('off');
        expect(main().querySelector('label[for="gd-pw"]')!.textContent).toBe(t('guard.pw.label'));
        expect($('.riddle-wrong')!.textContent).toBe('');
        // The line about paying stands between the field and the button, and the server is named.
        const form = $('form.riddle-form')!;
        expect([...form.children].map(c => c.className.split(' ')[0])).toEqual(['field', 'warning', 'btn']);
        expect(text()).toContain(t('gd.server'));
        expect(dim()).toBe(false);
        expect(w.sent('ask').length).toBe(0);
        const submit = (value: string): void => {
            type(input(), value);
            form.isConnected ? form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) : $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        };
        // Shorter than any password of this page.
        submit('abc');
        await until(() => $('.riddle-wrong')?.textContent === t('gd.pw.wrong'));
        expect(w.sent('ask').length).toBe(0);
        expect(input().classList.contains('input--bad')).toBe(true);
        expect(input().value).toBe('abc');
        // Wrong: the guard says so, and what was typed is still in the field.
        type(input(), 'tet2028');
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => w.sent('ask').length === 1);
        await until(() => $('.riddle-wrong')?.textContent === t('gd.pw.wrong') && input().value === 'tet2028');
        expect(Object.keys(w.sent('ask')[0]!).sort()).toEqual(['kProof', 'lid', 'pwProof', 'seat']);
        // Right, in capitals: the same password.
        type(input(), 'TET2027');
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(invited, 30_000);
        expect(await reveal(w)).toBeGreaterThanOrEqual(0);
        const all = JSON.stringify(stored()) + location.href + w.guard.calls.map(c => c.body).join();
        expect(all.toLowerCase()).not.toContain('tet2027');
        expect(Object.keys(stored())).toEqual(['gift.seat']);
        // The server was named on the password's screen: not again under the slide.
        expect([...main().querySelectorAll('.below .note')].map(x => x.textContent)).not.toContain(t('gd.server'));
    }, 90_000);

    it('a wrong password is said in the same form: the field is the same element, keeps its text and its focus, and the button works again', async () => {
        const w = await world({ password: 'tet2027' });
        open(w);
        await until(() => title() === t('gd.pw.title'));
        const field = $('#gd-pw') as HTMLInputElement;
        const form = $('form.riddle-form')!;
        const go = form.querySelector('button[type="submit"]') as HTMLButtonElement;
        field.focus();
        const send = (value: string): void => {
            type(field, value);
            form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        };
        // Too short: wrong without a question to the guard.
        const firstLine = $('#gd-pw-wrong');
        send('abc');
        await until(() => $('.riddle-wrong')?.textContent === t('gd.pw.wrong'));
        expect($('#gd-pw')).toBe(field);
        expect($('form.riddle-form')).toBe(form);
        expect(document.activeElement).toBe(field);
        expect(field.classList.contains('input--bad')).toBe(true);
        // The red line is a new alert, so that it is read out again.
        expect($('#gd-pw-wrong')).not.toBe(firstLine);
        expect(go.disabled).toBe(false);
        expect(go.textContent).toBe(t('pkg.riddle.submit'));
        // Wrong, as the guard says, sent with the button (the focus left the field): still the same field, with what
        // was typed, and the focus back in it; the red line is a new alert again.
        const secondLine = $('#gd-pw-wrong');
        type(field, 'tet2028');
        go.focus();
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        (document.activeElement as HTMLElement).blur();
        await until(() => w.sent('ask').length === 1);
        await until(() => !go.disabled);
        expect($('#gd-pw')).toBe(field);
        expect(field.value).toBe('tet2028');
        expect(document.activeElement).toBe(field);
        expect($('#gd-pw-wrong')).not.toBe(secondLine);
        expect($('.riddle-wrong')!.textContent).toBe(t('gd.pw.wrong'));
    }, 60_000);

    it('before the time, the password screen says when the gifts are handed out', async () => {
        const w = await world({ password: 'tet2027', when: { kind: 'at', t: T }, at: T - 600 });
        open(w);
        await until(() => title() === t('gd.pw.title'));
        expect($('.state-next')!.textContent).toContain(fmtClock(T));
        expect($('.state-next')!.textContent!.endsWith(t('gd.pw.body'))).toBe(true);
    }, 30_000);

    it('a network that typed too many wrong ones is told until when, with the wrapper dimmed and no field', async () => {
        const w = await world({ password: 'tet2027' });
        open(w);
        await until(() => title() === t('gd.pw.title'));
        const until0 = Math.floor(Date.now() / 1000) + 600;
        w.guard.before = op => {
            w.guard.force = op === 'ask' ? { refused: 'password', until: until0 } : null;
        };
        type($('#gd-pw') as HTMLInputElement, 'tet2027');
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => title() === t('gd.lock.title'), 30_000);
        expect($('.state-next')!.textContent).toBe(t('gd.lock.body', { time: fmtClock(until0) }));
        expect($('#gd-pw')).toBeNull();
        expect(dim()).toBe(true);
        expect(text()).toContain(t('pkg.empty.scam'));
        // Back on the screen before the time: the guard is not asked for a gift again.
        const asks = w.sent('ask').length;
        show('hidden');
        show('visible');
        await flush(20);
        expect(w.sent('ask').length).toBe(asks);
    }, 60_000);
});

describe('what cannot be handed out', () => {
    it('a guard that cannot be reached: said with a way to try again, the wrapper not dimmed; reached again, the gift', async () => {
        const w = await world();
        w.guard.down = true;
        open(w);
        await until(() => title() === t('gd.down.title'));
        expect($('.state-next')!.textContent).toBe(t('gd.down.again'));
        expect(dim()).toBe(false);
        expect(text()).toContain(t('pkg.empty.scam'));
        w.guard.down = false;
        buttonByText(main(), t('common.retry')).click();
        await until(invited);
    }, 30_000);

    it('a busy guard: the page says so and tries again by itself', async () => {
        const w = await world();
        let n = 0;
        w.guard.before = () => {
            w.guard.force = n++ < 1 ? { refused: 'busy' } : null;
        };
        open(w);
        await until(() => text().includes(t('gd.busy')));
        expect($('.loading')).not.toBeNull();
        await until(invited, 10_000);
    }, 30_000);

    it('a link the guard does not hold: said plainly, dimmed, with nothing to press', async () => {
        const w = await world({ known: false });
        open(w);
        await until(() => title() === t('gd.unknown.title'));
        expect($('.state-next')!.textContent).toBe(t('gd.unknown.body'));
        expect(dim()).toBe(true);
        expect(main().querySelector('.below button')).toBeNull();
        expect(text()).toContain(t('pkg.empty.scam'));
        // Nothing was asked for: the guard was only looked at.
        expect(w.sent('ask').length).toBe(0);
    }, 30_000);

    it('gifts not paid for yet: the words every unpaid gift has, and "check again" finds them once they are', async () => {
        const w = await world({ fund: [] });
        open(w);
        await until(() => title() === t('pkg.empty'));
        expect($('.state-next')!.textContent).toBe(t('pkg.empty.next'));
        expect(dim()).toBe(true);
        expect(bar()).toBe('');
        expect(text()).toContain(t('pkg.empty.scam'));
        w.fund(0);
        w.fund(1);
        w.fund(2);
        // The guard remembers for a minute that the gifts were not there.
        w.clock(Math.floor(Date.now() / 1000) + 120);
        buttonByText(main(), t('take.check')).click();
        await until(invited);
    }, 30_000);

    it('every gift handed out and taken home: said once, without the bar where the giver lets nothing be seen', async () => {
        const w = await world({ n: 2 });
        expect((await w.other(1, 'net-a')).gift).toBeDefined();
        expect((await w.other(2, 'net-b')).gift).toBeDefined();
        for (const p of w.places) w.chain.steal(p);
        // What the guard read of them a moment ago no longer stands.
        w.clock(Math.floor(Date.now() / 1000) + 60);
        open(w);
        await until(() => title() === t('pkg.many.none.short'));
        expect($('.state-next')!.textContent).toBe(t('gd.none.body'));
        // The look the page made first counted two, so it made another after the guard's answer.
        await until(() => w.guard.calls.filter(c => c.op === 'look').length === 2);
        await new Promise(r => setTimeout(r, 50));
        // The title says it: a bar with no list to open would only say it again.
        expect(bar()).toBe('');
        expect($('.sbar')!.hidden).toBe(true);
        expect(details()).toBeNull();
        expect(strip()).toBe('');
        expect(dim()).toBe(true);
        expect(buttonByText(main(), t('take.check'))).not.toBeNull();
        expect(text()).toContain(t('pkg.empty.scam'));
    }, 30_000);

    it('an answer in words this page does not know is a link a newer page made, never guessed at', async () => {
        const w = await world();
        w.guard.force = { look: { when: { kind: 'later' } } };
        open(w);
        await until(() => app!.root.querySelector('h1')?.textContent === t('pkg.newer.title'));
    }, 30_000);
});

describe('what receivers see of the gifts', () => {
    /** The rows of the bar's list on the screen of a network that has had its share. */
    /** Whether each row of the last list drawn showed an amount. */
    let figs: string[] = [];
    async function rowsAt(board: Board | undefined): Promise<string[]> {
        figs = [];
        const w = await world({ perNet: 1, board });
        expect((await w.other(1, w.guard.net)).gift).toBeDefined();
        open(w);
        await until(() => title() === t('gd.net.title') && bar() !== '');
        const more = $<HTMLButtonElement>('.sbar-more');
        if (more === null || more.hidden) return [];
        // Every place on the list has been read.
        await flush(30);
        more.click();
        await until(() => document.querySelectorAll('.sbl-row').length > 0);
        await flush(10);
        const rows = [...document.querySelectorAll('.sbl-row .sbl-st')].map(x => x.textContent ?? '');
        figs = [...document.querySelectorAll('.sbl-row')].map(r => (r as HTMLElement).dataset.amt ?? '');
        // Addresses are shown shortened only.
        for (const a of document.querySelectorAll('.sbl-addr')) for (const p of w.places) expect(a.textContent).not.toBe(p);
        return rows;
    }

    it('no board: only the count, and nothing to open', async () => {
        expect(await rowsAt(undefined)).toEqual([]);
    }, 30_000);

    it('the gifts handed out: only those, marked as handed out while they are still there', async () => {
        expect(await rowsAt('given')).toEqual([t('pkg.bar.list.given')]);
    }, 30_000);

    it('every gift: all of them, the one handed out marked, wherever in the order it stands', async () => {
        const rows = await rowsAt('all');
        expect([...rows].sort()).toEqual([t('pkg.bar.list.given'), t('pkg.bar.list.there'), t('pkg.bar.list.there')].sort());
    }, 30_000);

    it('each gift on the board shows its amount, as the giver chose', async () => {
        await rowsAt('all');
        expect(figs).toEqual(['yes', 'yes', 'yes']);
        const shown = [...document.querySelectorAll('.sbl-row')].map(r => r.textContent ?? '');
        expect(shown.every(x => x.includes('XEC'))).toBe(true);
        await rowsAt('given');
        expect(figs).toEqual(['yes']);
    }, 30_000);
});

describe('a gift that went to somebody else', () => {
    it('a second holder whose gift is taken tells the guard, and is shown the other gift the guard then hands it', async () => {
        // Two gifts paid for, a third not yet: two people are handed the two, and let the hold pass.
        const w = await world({ n: 3, fund: [0, 1] });
        const a = (await w.other(1, 'net-a')).gift as { pkh: string };
        expect(a).toBeDefined();
        expect((await w.other(2, 'net-b')).gift).toBeDefined();
        w.clock(Math.floor(Date.now() / 1000) + HOLD_SEC + 120);
        open(w);
        await until(invited);
        // Nobody promised this gift to the newcomer: no time is named, and it is said that somebody else has it too.
        expect(lead()).toBe(t('gd.held.second'));
        const mine = await reveal(w);
        expect(mine).toBeLessThan(2);
        // The third gift is paid for, and the first holder takes the gift on screen.
        w.fund(2);
        w.clock(Math.floor(Date.now() / 1000) + HOLD_SEC + 300);
        w.chain.steal(w.places[mine]!);
        await until(() => w.sent('ask').some(b => b.lost === mine), 30_000);
        // The guard made this race, and has one gift nobody was handed: that one comes on screen, closed.
        await until(() => invited() && lead() !== t('gd.held.second'), 30_000);
        // It is the first to be handed that one: kept for it, from now.
        expect(runningBox()).not.toBeNull();
        // One line says why another gift is there; the server is not introduced a second time.
        const notes = [...main().querySelectorAll('.below .note')].map(x => x.textContent);
        expect(notes).toContain(t('gd.again'));
        expect(notes).not.toContain(t('gd.server'));
        expect(await reveal(w)).toBe(2);
        expect(asksLost(w).length).toBe(1);
        // Drawn again in another language, the guard is not told a second time.
        setLang('vi');
        await flush(30);
        setLang('en');
        await flush(30);
        expect(asksLost(w).length).toBe(1);
    }, 60_000);
});

describe('"lost" is said only of a gift that went to somebody else', () => {
    /**
     * The page is handed, and opens, a gift somebody else holds too (two gifts paid for and handed out, their holds
     * passed), and then a third gift is paid for: the guard made this race, and has one other gift for it.
     */
    async function second(): Promise<{ w: World; i: number }> {
        const w = await world({ n: 3, fund: [0, 1] });
        expect((await w.other(1, 'net-a')).gift).toBeDefined();
        expect((await w.other(2, 'net-b')).gift).toBeDefined();
        w.clock(Math.floor(Date.now() / 1000) + HOLD_SEC + 120);
        open(w);
        const i = await reveal(w);
        expect(i).toBeLessThan(2);
        w.fund(2);
        w.clock(Math.floor(Date.now() / 1000) + HOLD_SEC + 300);
        return { w, i };
    }

    it('taken home here, then the posted link opened again in the same browser: the gift is shown as taken and the guard is not told "lost"', async () => {
        const { w, i } = await second();
        await takeHomeFrom(w, i);
        expect(asksLost(w).length).toBe(0);
        // The page loaded again: the same seat, nothing remembered of the take.
        const asks = w.sent('ask').length;
        reload(w);
        await until(() => w.sent('ask').length > asks && $('.screen-package') !== null && !invited() && $('.loading') === null);
        await flush(40);
        expect(asksLost(w).length).toBe(0);
        // Nothing new came on screen for it: the third gift is still nobody's.
        expect(invited()).toBe(false);
        expect(new Set(w.sent('ask').map(b => b.seat)).size).toBe(1);
        // The third gift is still nobody's: the next newcomer is handed it.
        expect(((await w.other(7, 'net-c')).gift as { i: number }).i).toBe(2);
    }, 60_000);

    it('taken home here, then drawn again in another language: not told "lost"', async () => {
        const { w, i } = await second();
        await takeHomeFrom(w, i);
        setLang('vi');
        await flush(40);
        setLang('en');
        await flush(40);
        expect(asksLost(w).length).toBe(0);
        expect(invited()).toBe(false);
    }, 60_000);

    it('gone to the address this browser keeps as the reader\'s own (taken home in another tab): not told "lost"', async () => {
        const mine = plainGift(newSecret()).address;
        localStorage.setItem('gift.dest', mine);
        const { w, i } = await second();
        w.chain.steal(w.places[i]!, { to: [scriptOfAddress(mine)!] });
        await until(() => !invited() && $('.amount-block') === null);
        await flush(40);
        expect(asksLost(w).length).toBe(0);
    }, 60_000);

    it('a holder who was away when the gift went, and opens the link again: not told "lost" (this tab never saw the gift there)', async () => {
        const { w, i } = await second();
        app!.stop();
        w.chain.steal(w.places[i]!);
        reload(w);
        await until(() => w.sent('ask').length >= 2 && $('.screen-package') !== null && $('.loading') === null);
        await flush(40);
        expect(asksLost(w).length).toBe(0);
        expect(invited()).toBe(false);
    }, 60_000);

    it('taken by someone else while this tab watched it there: told once, and never again however often the screen is drawn', async () => {
        const w = await world();
        open(w);
        const i = await reveal(w);
        w.chain.steal(w.places[i]!);
        await until(() => asksLost(w).length === 1);
        expect(asksLost(w)[0]!.lost).toBe(i);
        setLang('vi');
        await flush(40);
        setLang('en');
        await flush(40);
        expect(asksLost(w).length).toBe(1);
        // Nobody else was offered this gift: the guard has no other for it, and the screen stays.
        expect(invited()).toBe(false);
    }, 60_000);
});

describe('the count of the gifts and the list of them, on the screens that wait and the one that has none', () => {
    const none = (): boolean => title() === t('pkg.many.none.short');
    const kept = (): boolean => title() === t('gd.kept.title');
    const count = (): number => secs($('.below [role="timer"]')?.textContent) ?? -1;
    /** Presses the button, and waits until the places of the list were read. */
    async function openCard(): Promise<void> {
        await flush(30);
        details()!.click();
        await until(() => card() !== null);
    }

    for (const [name, ask, at] of [
        ['a draw', { wait: T + 26, draw: true }, 'gd.draw.title'],
        ['a draw that is full', { refused: 'full', until: T + 26 }, 'gd.turn.title'],
    ] as const) {
        it(`${name}: the count under the title where the gifts are known to be paid for, the list where there is one; the list's button alone goes under the words`, async () => {
            for (const exact of [true, false]) {
                for (const board of ['all', undefined] as const) {
                    const w = await world({ board, when: { kind: 'at', t: T }, windowSec: 30, at: T + 1 });
                    says(w, () => ask, { exact });
                    open(w);
                    await until(() => title() === t(at));
                    const on = `${exact} ${board}`;
                    expect(bar(), on).toBe(exact ? t('pkg.many.left.short', { k: 3, n: 3 }) : '');
                    expect(details() !== null, on).toBe(board !== undefined);
                    expect($('.sbar')!.closest('[hidden]') === null, on).toBe(exact || board !== undefined);
                    const block = $('.sbar')!.closest('.guard-wait-foot')!.parentElement!;
                    const parts = [...block.parentElement!.children].map(x => (x === block ? 'count' : ['state-title', 'timed', 'scam', 'timed-around'].find(c => x.classList.contains(c))));
                    if (exact || board !== undefined) expect(parts, on).toEqual(['state-title', ...(exact ? ['count', 'timed'] : ['timed', 'count']), 'scam', 'timed-around']);
                    if (board !== undefined) {
                        await openCard();
                        expect(card(), on).toBe(3);
                        const was = count();
                        await until(() => count() < was);
                        expect(card(), on).toBe(3);
                    }
                    app!.stop();
                    app = null;
                    expect(card(), on).toBeNull();
                    document.body.replaceChildren();
                    forgetGuarded();
                }
            }
        }, 60_000);
    }

    it('a draw: gifts that become known as paid for are counted then, and the list that is open stays open', async () => {
        const w = await world({ board: 'all', when: { kind: 'at', t: T }, windowSec: 30, at: T + 1 });
        says(w, () => ({ wait: T + 26, draw: true }), n => ({ exact: n > 1 }));
        open(w);
        await until(() => title() === t('gd.draw.title'));
        await openCard();
        expect(bar()).toBe('');
        show('hidden');
        show('visible');
        await until(() => bar() === t('pkg.many.left.short', { k: 3, n: 3 }));
        expect(card()).toBe(3);
        expect($('.sbar')!.compareDocumentPosition($('.timed')!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    }, 30_000);

    it('every gift is held: the list\'s button at the end of the numbers, or by itself; nothing where the giver lets nothing be seen', async () => {
        for (const exact of [true, false]) {
            for (const board of ['all', undefined] as const) {
                const w = await world({ n: 5, board });
                says(w, now => ({ wait: now + 300, kept: true }), { exact, left: 2, free: 0 });
                open(w);
                await until(kept);
                const on = `${exact} ${board}`;
                expect(bar(), on).toBe('');
                expect(strip(), on).toBe(exact ? `${t('gd.kept.taken', { n: 3 })}, ${t('gd.kept.held', { n: 2 })}` : '');
                expect(details() !== null, on).toBe(board !== undefined);
                // What the bar says to one who listens is not said beside the numbers.
                expect($('.sbar-say')!.textContent).toBe('');
                if (board !== undefined) expect(details()!.closest('.guard-wait-foot')!.firstElementChild === $('.guard-wait-said'), on).toBe(exact);
                app!.stop();
                app = null;
                document.body.replaceChildren();
                forgetGuarded();
            }
        }
    }, 60_000);

    it('every gift is held: a keyboard on the list\'s button stays on it when the page is told to wait once more', async () => {
        const w = await world({ n: 5, board: 'all', told: true });
        let more = 0;
        w.tamper((op, a) => (op === 'ask' ? { wait: Math.floor(Date.now() / 1000) + 300 + 60 * more, kept: true } : { look: { ...(a.look as object), left: 4, free: 0 } }));
        open(w);
        await until(kept);
        const button = details()!;
        button.focus();
        expect(document.activeElement).toBe(button);
        const screen = $('.state-title');
        more = 1;
        show('hidden');
        show('visible');
        await until(() => count() > 300);
        expect($('.state-title')).not.toBe(screen);
        expect(details()).toBe(button);
        expect(document.activeElement).toBe(button);
    }, 30_000);

    it('every gift is held: the card is the one the bar opens, stays open while the time runs, a look comes and the page is told to wait once more, and leaves nothing behind when a gift comes', async () => {
        const w = await world({ n: 5, board: 'all', told: true });
        let gift = false;
        let more = 0;
        w.tamper((op, a) => {
            if (op === 'ask') return gift ? a : { wait: Math.floor(Date.now() / 1000) + 300 + 60 * more, kept: true };
            return { look: { ...(a.look as object), left: 4 - more, free: 0 } };
        });
        open(w);
        await until(kept);
        const button = details()!;
        expect(button.getAttribute('aria-expanded')).toBe('false');
        // Nothing of the receivers is fetched or read before they are chosen.
        expect(document.querySelector('.sbl')).toBeNull();
        await openCard();
        expect(button.getAttribute('aria-expanded')).toBe('true');
        expect(button.getAttribute('aria-controls')).toBe(document.querySelector('.sbl')!.id);
        expect([...document.querySelectorAll('.sbl [role="tab"]')].map(x => x.textContent)).toEqual([t('board.col.gifts'), t('rboard.entry')]);
        expect(card()).toBe(5);
        const was = count();
        await until(() => count() < was);
        expect(card()).toBe(5);
        // A look that counts one less, and a later moment to wait for.
        more = 1;
        show('hidden');
        show('visible');
        await until(() => strip() === `${t('gd.kept.taken', { n: 2 })}, ${t('gd.kept.held', { n: 3 })}` && count() > 300);
        expect(card()).toBe(5);
        expect(details()).toBe(button);
        expect(button.getAttribute('aria-expanded')).toBe('true');
        gift = true;
        show('hidden');
        show('visible');
        await until(invited);
        expect(card()).toBeNull();
        expect(button.isConnected).toBe(false);
        expect(button.getAttribute('aria-expanded')).toBe('false');
        await new Promise(r => setTimeout(r, 1500));
        expect(card()).toBeNull();
    }, 40_000);

    it('the card closes by Escape and by a press elsewhere, and the button has the focus back', async () => {
        const w = await world({ n: 5, board: 'all' });
        says(w, now => ({ wait: now + 300, kept: true }), { exact: true, left: 2, free: 0 });
        open(w);
        await until(kept);
        await openCard();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect(card()).toBeNull();
        expect(document.activeElement).toBe(details());
        await openCard();
        $('.state-title')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(card()).toBeNull();
    }, 30_000);

    it('none, and none left: the bar says so, its list opens on who took them, and the guard is looked at once', async () => {
        const w = await world({ n: 2, board: 'all' });
        says(w, () => ({ none: true }), { left: 0, free: 0 });
        open(w);
        await until(none);
        await until(() => bar() === t('pkg.many.none.short') && details() !== null);
        expect(strip()).toBe('');
        await openCard();
        expect(document.querySelector('.sbl [role="tab"][aria-selected="true"]')!.textContent).toContain(t('rboard.entry'));
        await flush(30);
        expect(w.sent('look').length).toBe(1);
        // Checked again, the screen goes and the card with it.
        buttonByText(main(), t('take.check')).click();
        expect(card()).toBeNull();
    }, 30_000);

    it('none, and some still with their holders: the two numbers, never a count of gifts left; only from a look made after the answer', async () => {
        const held = `${t('gd.kept.taken', { n: 3 })}, ${t('gd.kept.held', { n: 2 })}`;
        for (const [exact, board, free, want] of [
            [true, 'all', 0, held],
            [true, undefined, 0, held],
            [false, 'all', 0, ''],
            [false, undefined, 0, ''],
            // A count that goes against the guard's own answer is not shown.
            [true, 'all', 1, ''],
        ] as const) {
            const w = await world({ n: 5, board });
            let go = (): void => {};
            const gate = new Promise<void>(r => (go = r));
            let n = 0;
            w.tamper((op, a) => {
                if (op === 'ask') return { none: true };
                // The first look is from before the answer and counts one more.
                const look = { look: { ...(a.look as object), exact, left: ++n === 1 ? 3 : 2, free } };
                return n === 1 ? look : gate.then(() => look);
            });
            open(w);
            await until(none);
            await until(() => w.sent('look').length === 2);
            const on = `${exact} ${board} ${free}`;
            expect([bar(), strip()], on).toEqual(['', '']);
            go();
            await flush(30);
            expect([bar(), strip()], on).toEqual(['', want]);
            expect(details() !== null, on).toBe(board !== undefined);
            expect([w.sent('look').length, w.sent('ask').length], on).toEqual([2, 1]);
            app!.stop();
            app = null;
            document.body.replaceChildren();
            forgetGuarded();
        }
    }, 60_000);

    it('none, after gifts that were counted are gone: the look that follows says so, and no number of the old one is shown', async () => {
        const w = await world({ n: 5, board: 'all' });
        const seen: string[] = [];
        says(w, () => ({ none: true }), n => ({ exact: true, free: 0, left: n === 1 ? 2 : 0 }));
        open(w);
        await until(() => {
            if (none()) seen.push(strip());
            return bar() === t('pkg.many.none.short');
        });
        expect(seen.every(s => s === '')).toBe(true);
        expect(details()).not.toBeNull();
    }, 30_000);

    it('none, and the guard cannot be looked at: the list alone, and no number', async () => {
        const w = await world({ n: 5, board: 'all' });
        let n = 0;
        w.tamper((op, a) => (op === 'ask' ? { none: true } : ++n === 1 ? { look: { ...(a.look as object), exact: true, left: 2, free: 0 } } : { error: 'busy' }));
        open(w);
        await until(() => none() && n > 1);
        await flush(30);
        expect([bar(), strip()]).toEqual(['', '']);
        expect(details()).not.toBeNull();
    }, 30_000);
});

describe('every gift is handed out and some are still kept for others', () => {
    /** Two gifts, both in other hands: handed out `ago` seconds before this page is opened. */
    async function taken(o: Parameters<typeof world>[0], ago: number): Promise<{ w: World; t0: number }> {
        const w = await world({ n: 2, ...o });
        const t0 = Math.floor(Date.now() / 1000);
        w.clock(t0);
        for (const s of [1, 2]) expect((await w.other(s, `net-${s}`, o?.password)).gift).toBeDefined();
        w.clock(t0 + ago);
        return { w, t0 };
    }
    const count = (): number => {
        return secs($('.below [role="timer"]')?.textContent) ?? -1;
    };
    /** The gifts as the strip shows them, one letter for each part (t: taken home, h: held), and the words under it; null when it is not there. */
    const counts = (): { strip: string; said: string[] } | null => {
        const strip = $('.guard-wait-strip');
        if (strip === null || strip.closest('[hidden]') !== null) return null;
        expect(strip.getAttribute('aria-hidden')).toBe('true');
        return { strip: [...strip.children].map(x => (x.classList.contains('guard-wait-part--held') ? 'h' : 't')).join(''), said: [...$('.guard-wait-said')!.children].map(x => x.textContent!) };
    };
    /** How much of the hold the bar shows as left, in hundredths; null when the bar is not there. */
    const part = (): number | null => {
        const el = $('.guard-wait-bar');
        if (el === null || el.closest('[hidden]') !== null) return null;
        return parseFloat((el.firstElementChild as HTMLElement).style.width);
    };
    const waiting = (): boolean => title() === t('gd.kept.title');

    it('counts down to when the first is kept no longer, says it may be handed on and not that it will, and asks then by itself', async () => {
        setGuardJitterForTests(0, 0);
        const { w } = await taken({ holdSec: 60 }, 56);
        open(w);
        await until(waiting);
        expect(count()).toBeGreaterThan(0);
        expect(count()).toBeLessThanOrEqual(5);
        for (const key of ['gd.kept.label', 'gd.kept.may', 'gd.kept.note'] as const) expect(text()).toContain(t(key));
        // The gifts are still there: nothing is dimmed. How many is not known for certain, so no number is said.
        expect(bar()).toBe('');
        expect(counts()).toBeNull();
        expect(part()).toBeGreaterThan(0);
        expect(part()).toBeLessThan(10);
        expect(dim()).toBe(false);
        expect(text()).toContain(t('pkg.empty.scam'));
        expect(text()).not.toContain(t('gd.none.body'));
        neverSaid();
        expect(w.sent('ask').length).toBe(1);
        await until(invited, 15_000);
        expect(w.sent('ask').length).toBe(2);
        // Somebody else was handed it before, and that is what is said: no time is promised.
        expect(lead()).toBe(t('gd.held.second'));
        expect(runningBox()).toBeNull();
    }, 40_000);

    it('where the gifts left are counted for certain: how many were taken home and how many are held, and no bar of the time beside it', async () => {
        const { w } = await taken({ n: 4, told: true }, 10);
        // The other two of the four: one taken home, one held.
        for (const s of [3, 4]) expect((await w.other(s, `net-${s}`)).gift).toBeDefined();
        w.chain.steal(w.places[0]!);
        w.clock(Math.floor(Date.now() / 1000) + 120);
        open(w);
        await until(waiting);
        await until(() => counts()?.strip === 'thhh');
        expect(counts()!.said).toEqual([t('gd.kept.taken.one'), t('gd.kept.held', { n: 3 })]);
        expect(part()).toBeNull();
        // The time to the next ask stands as ever.
        expect(count()).toBeGreaterThan(0);
        // A look that comes later is followed.
        w.chain.steal(w.places[1]!);
        w.clock(Math.floor(Date.now() / 1000) + 180);
        show('hidden');
        show('visible');
        await until(() => counts()?.strip === 'tthh');
        expect(counts()!.said).toEqual([t('gd.kept.taken', { n: 2 }), t('gd.kept.held', { n: 2 })]);
    }, 60_000);

    it('the strip: a part for each gift up to twenty, two parts in proportion for more; what is none is left out; what does not fit is not shown', async () => {
        const cases: [Record<string, unknown>, string | null, string[]][] = [
            [{ count: 5, left: 5 }, 'hhhhh', [t('gd.kept.held', { n: 5 })]],
            [{ count: 20, left: 1 }, 't'.repeat(19) + 'h', [t('gd.kept.taken', { n: 19 }), t('gd.kept.held.one')]],
            [{ count: 21, left: 6 }, 'th', [t('gd.kept.taken', { n: 15 }), t('gd.kept.held', { n: 6 })]],
            [{ count: 100, left: 100 }, 'h', [t('gd.kept.held', { n: 100 })]],
            [{ count: 5, left: 2, exact: false }, null, []],
            [{ count: 5, left: 0 }, null, []],
            [{ count: 5, left: 6 }, null, []],
            [{ count: 5, left: 2, free: 1 }, null, []],
            [{ count: 5, left: 2, free: undefined }, 'ttthh', [t('gd.kept.taken', { n: 3 }), t('gd.kept.held', { n: 2 })]],
        ];
        for (const [said, strip, words] of cases) {
            const w = await world();
            w.tamper((op, a) => (op === 'ask' ? { wait: Math.floor(Date.now() / 1000) + 450, kept: true } : { look: { ...(a.look as object), exact: true, free: 0, ...said } }));
            open(w);
            await until(waiting);
            const name = JSON.stringify(said);
            expect(counts()?.strip ?? null, name).toBe(strip);
            expect(counts()?.said ?? [], name).toEqual(words);
            if (strip === null) expect(Math.round(part()! / 10), name).toBe(5);
            else expect(part(), name).toBeNull();
            if (said.count === 21) expect([...$('.guard-wait-strip')!.children].map(x => (x as HTMLElement).style.flexGrow)).toEqual(['15', '6']);
            app!.stop();
            app = null;
            document.body.replaceChildren();
            forgetGuarded();
        }
    }, 60_000);

    it('a page told to wait once more looks again, once, and the strip follows; the first visit makes one look', async () => {
        setGuardJitterForTests(0, 0);
        const w = await world({ n: 5, told: true, holdSec: 60 });
        const t0 = Math.floor(Date.now() / 1000);
        w.clock(t0);
        for (const s of [1, 2, 3, 4]) expect((await w.other(s, `net-${s}`)).gift).toBeDefined();
        w.clock(t0 + 40);
        const last = ((await w.other(5, 'net-5')).gift as { i: number }).i;
        w.clock(t0 + 56);
        open(w);
        await until(waiting);
        expect(counts()?.strip).toBe('hhhhh');
        expect([w.sent('look').length, w.sent('ask').length]).toEqual([1, 1]);
        // Four are taken home before their hold is over: the page asks then, and is told of the fifth.
        w.places.forEach((p, i) => i !== last && w.chain.steal(p));
        await until(() => w.sent('ask').length === 2, 15_000);
        await until(() => counts()?.strip === 'tttth');
        expect(counts()!.said).toEqual([t('gd.kept.taken', { n: 4 }), t('gd.kept.held.one')]);
        expect(waiting()).toBe(true);
        expect(count()).toBeGreaterThan(5);
        await new Promise(r => setTimeout(r, 1500));
        expect([w.sent('look').length, w.sent('ask').length]).toEqual([2, 2]);
    }, 60_000);

    it('the bar of the time is full at most, whatever the moment', async () => {
        const w = await world();
        w.tamper((op, a) => (op === 'ask' ? { wait: Math.floor(Date.now() / 1000) + 5000, kept: true } : a));
        open(w);
        await until(waiting);
        expect(part()).toBe(100);
    }, 30_000);

    it('in Vietnamese in the words chosen for it, and in all thirteen languages', () => {
        const vi = tables_forTest().vi!;
        expect([vi['gd.kept.title'], vi['gd.kept.label'], vi['gd.kept.may'], vi['gd.kept.note'], vi['gd.held.second']]).toEqual([
            'Các món còn lại đều đang có người giữ',
            'Trang sẽ hỏi lại sau',
            'Món nào tới lúc đó chưa được mang về có thể sẽ được trao cho bạn.',
            'Người đang giữ vẫn có thể lấy trước. Hãy để trang này mở trên màn hình.',
            'Món này đã được trao cho người khác trước bạn và họ chưa mang về. Ai mang về trước thì được.',
        ]);
        expect(Object.keys(tables_forTest()).length).toBe(13);
    });

    it('taken home before the moment: the page asks then, and says there is none', async () => {
        setGuardJitterForTests(0, 0);
        const { w } = await taken({ holdSec: 60 }, 56);
        open(w);
        await until(waiting);
        for (const p of w.places) w.chain.steal(p);
        await until(() => title() === t('pkg.many.none.short'), 15_000);
        // That is the end of it: nothing more is asked.
        const asks = w.sent('ask').length;
        await new Promise(r => setTimeout(r, 1500));
        expect(w.sent('ask').length).toBe(asks);
    }, 40_000);

    it('however near or past the moment, the page does not ask again sooner than the least time, and counts down to when it will', async () => {
        for (const off of [1, 0, -100]) {
            setGuardJitterForTests(0, 3000);
            const w = await world();
            w.tamper((op, a) => (op === 'ask' ? { wait: Math.floor(Date.now() / 1000) + off, kept: true } : a));
            open(w);
            await until(waiting);
            const first = performance.now();
            expect(count(), String(off)).toBeGreaterThanOrEqual(2);
            await until(() => w.sent('ask').length === 2, 10_000);
            expect(performance.now() - first, String(off)).toBeGreaterThan(2500);
            app!.stop();
            app = null;
            document.body.replaceChildren();
        }
    }, 60_000);

    it('that least time is ten seconds, and the wait by chance up to five where the others have two', async () => {
        for (const [kept, most] of [[true, 5000], [false, 2000]] as const) {
            forgetGuarded();
            vi.spyOn(Math, 'random').mockReturnValue(1);
            const w = await world();
            w.tamper((op, a) => (op === 'ask' ? { wait: Math.floor(Date.now() / 1000) + (kept ? 1 : 10), ...(kept ? { kept: true } : {}) } : a));
            const timers = vi.spyOn(globalThis, 'setTimeout');
            open(w);
            // The screen has a title before the guard has answered: wait for the timer the answer sets, not for the title.
            const near = (): number[] => timers.mock.calls.map(c => c[1] as number).filter(ms => ms > 8000 && ms <= 10_000 + most);
            await until(() => near().length > 0);
            const waits = near();
            expect(waits.some(ms => ms > 10_000 + most - 1600), `${kept}: ${waits.join()}`).toBe(true);
            app!.stop();
            app = null;
            document.body.replaceChildren();
            vi.restoreAllMocks();
        }
    }, 40_000);

    it('back on the screen the page asks at once: a phone that slept through the moment is handed the gift', async () => {
        const { w } = await taken({}, 10);
        open(w);
        await until(waiting);
        show('hidden');
        w.clock(Math.floor(Date.now() / 1000) + HOLD_SEC + 60);
        await flush(20);
        expect(w.sent('ask').length).toBe(1);
        show('visible');
        await until(invited);
        expect(w.sent('ask').length).toBe(2);
    }, 40_000);

    it('a device that slept with the page in view is noticed too', async () => {
        const { w } = await taken({}, 10);
        open(w);
        await until(waiting);
        const real = Date.now.bind(Date);
        vi.spyOn(Date, 'now').mockImplementation(() => real() + (HOLD_SEC + 60) * 1000);
        await until(invited, 15_000);
    }, 40_000);

    it('with a password, the page asks again with the one typed and does not ask for it twice', async () => {
        const { w } = await taken({ password: 'tet2027' }, 10);
        open(w);
        await until(() => title() === t('gd.pw.title'));
        type($('#gd-pw') as HTMLInputElement, 'tet2027');
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(waiting, 30_000);
        expect($('#gd-pw')).toBeNull();
        w.clock(Math.floor(Date.now() / 1000) + HOLD_SEC + 60);
        show('hidden');
        show('visible');
        await until(invited, 30_000);
        expect(w.sent('ask').every(b => typeof b.pwProof === 'string')).toBe(true);
        expect(JSON.stringify(stored())).not.toContain('tet2027');
    }, 90_000);

    it('is told by the guard\'s word alone: at the link\'s own time too, and without the word the screen is the one it was', async () => {
        const w = await world({ when: { kind: 'at', t: T }, at: T - 100 });
        let word = true;
        w.tamper((op, a) => (op === 'ask' && 'wait' in a ? { wait: a.wait, ...(word ? { kept: true } : {}) } : a));
        open(w);
        await until(waiting);
        // A guard from before there was such a word: the wait for the link's time.
        word = false;
        show('hidden');
        show('visible');
        await until(() => title() === t('gd.wait.title', { time: at(T) }));
    }, 40_000);

    it('a guard that is busy when the page asks again leaves the screen as it is', async () => {
        const { w } = await taken({}, 10);
        open(w);
        await until(waiting);
        w.guard.before = op => {
            w.guard.force = op === 'ask' ? { refused: 'busy' } : null;
        };
        show('hidden');
        show('visible');
        await until(() => w.sent('ask').length >= 2);
        await flush(20);
        expect(waiting()).toBe(true);
    }, 40_000);
});

describe('how long the giver keeps a gift, as the page reads it', () => {
    /** Rounds with a draw (or one set time with one), in which the gifts let out so far are a winner's who has not come; no round is left, unless `n` is more. */
    async function turn(o: { holdSec?: 60 | 180 | 1800; n?: number; when?: RuleWhen }, change?: (look: Record<string, unknown>) => unknown): Promise<string> {
        const w = await world({ n: 2, when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: 30, at: T + 1, ...o });
        await w.other(1, 'net-a');
        if (o.when?.kind === 'at') await w.other(2, 'net-b');
        else {
            w.clock(T + 61);
            await w.other(2, 'net-b');
        }
        w.clock(o.when?.kind === 'at' ? T + 32 : T + 92);
        if (change) w.tamper((op, a) => (op === 'look' ? { look: change(a.look as Record<string, unknown>) } : a));
        open(w);
        await until(() => title() === t('gd.turn.title'));
        const said = $('.timed-around')!.textContent!;
        app!.stop();
        app = null;
        document.body.replaceChildren();
        return said;
    }

    it('with a draw, the wait for a winner names the time a winner has', async () => {
        expect(await turn({ n: 3 })).toBe(t('gd.turn.next', { len: '15 min' }));
        expect(await turn({ n: 3, holdSec: 1800 })).toBe(t('gd.turn.next', { len: '30 min' }));
    }, 40_000);

    it('a round to come is named only where there is one', async () => {
        // The last round has come, or there never was a second.
        expect(await turn({})).toBe(t('gd.turn.next.win', { len: '15 min' }));
        expect(await turn({ holdSec: 1800 })).toBe(t('gd.turn.next.win', { len: '30 min' }));
        expect(await turn({ when: { kind: 'at', t: T }, holdSec: 180 })).toBe(t('gd.turn.next.win', { len: '3 min' }));
    }, 40_000);

    it('a length that cannot be right does not make the link unreadable', async () => {
        for (const bad of [0, -60, 59, 1e9, 60.5, '60', null, {}]) expect(await turn({}, look => ({ ...look, holdSec: bad })), JSON.stringify(bad)).toBe(t('gd.turn.next.win', { len: '15 min' }));
        // One this page does not offer yet is said as it is.
        expect(await turn({}, look => ({ ...look, holdSec: 3600 }))).toBe(t('gd.turn.next.win', { len: '1 h' }));
    }, 60_000);
});

describe('a wait that is no draw', () => {
    it('rounds with a draw, after the last round, waiting for a promise to lapse: "not your turn yet", never "you are in this draw"', async () => {
        // Two gifts, one a round, a draw of 30 seconds at each. A minute divides the quarter of an hour of a hold:
        // the lapse of a promise falls on the moment a draw of a later round would end, were there one.
        const w = await world({ n: 2, when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: 30, at: T + 1 });
        expect(await w.other(1, 'net-a')).toEqual({ wait: T + 30, draw: true });
        w.clock(T + 61);
        expect(await w.other(2, 'net-b')).toEqual({ wait: T + 90, draw: true });
        // Both draws are over, both winners have a promise and neither came for it.
        w.clock(T + 95);
        open(w);
        await until(() => title() !== '');
        expect(w.sent('ask').length).toBe(1);
        expect(title()).toBe(t('gd.turn.title'));
        expect($('.timed-certain')!.textContent).toBe(t('gd.turn.taken'));
        expect(text()).not.toContain(t('gd.draw.in'));
        expect(text()).not.toContain(t('gd.draw.title'));
        // The moment waited for is the lapse of the first promise: 900 seconds after the first draw ended.
        expect(((T + 30 + HOLD_SEC - 30 - T) % 60) === 0).toBe(true);
        expect($('.timed-count')!.textContent).toMatch(/^1[34]:\d\d$/);
    }, 30_000);

    it('a wait the guard marks as a draw is one, whatever its moment; without the mark it is none', async () => {
        const w = await world({ when: { kind: 'at', t: T }, windowSec: 30, at: T + 5 });
        // The same moment, once without the word and then with it.
        let mark = false;
        w.tamper((op, a) => (op === 'ask' && 'wait' in a ? (mark ? { wait: a.wait, draw: true } : { wait: a.wait }) : a));
        open(w);
        await until(() => title() !== '');
        expect(title()).toBe(t('gd.turn.title'));
        mark = true;
        show('hidden');
        show('visible');
        await until(() => title() === t('gd.draw.title'));
        expect($('.timed-certain')!.textContent).toBe(t('gd.draw.in'));
    }, 30_000);
});

describe('a draw in numbers', () => {
    /**
     * The page's seat made to stand where the open window's draw puts it among the `seats` of others: after them all,
     * or before them. The draw's order is the guard's own chance, read from what it keeps; the page's seat is set here
     * before the page first asks.
     */
    function rankPage(w: World, seats: readonly number[], where: 'after' | 'before'): void {
        const rec = JSON.parse(w.guard.store.rows.get(w.lid)!.data) as { rel: { seed: string } };
        const key = unb64(rec.rel.seed, 16)!;
        const rank = (seat: Uint8Array): string => hex(mac(key, seat));
        const theirs = seats.map(s => rank(new Uint8Array(16).fill(s))).sort();
        const lid = b64urlDecode(w.lid)!;
        for (;;) {
            const root = crypto.getRandomValues(new Uint8Array(16));
            const mine = rank(seatOf(root, lid));
            if (where === 'after' ? mine > theirs.at(-1)! : mine < theirs[0]!) {
                localStorage.setItem('gift.seat', hex(root));
                forgetSeat();
                return;
            }
        }
    }
    /** What the page is answered in place of the guard's answer to its ask, where a test says so. */
    let edit: ((a: Record<string, unknown>) => unknown) | null = null;
    /**
     * A draw at T, thirty seconds long, of `gifts` gifts among `others` other seats, each on a network of its own, and
     * this page, which the draw's chance puts after them all (`first`: before them). Ends with the page in the draw.
     * `one`: two gifts, handed out in rounds of one an hour apart, so that the draw has room for one.
     */
    async function inDraw(o: { gifts?: number; others: number; first?: boolean; board?: Board; one?: boolean; seat?: 'any' }): Promise<World> {
        const when: RuleWhen = o.one === true ? { kind: 'drip', t: T, k: 1, everySec: 3600 } : { kind: 'at', t: T };
        const w = await world({ n: o.one === true ? 2 : o.gifts, when, windowSec: 30, at: T + 1, board: o.board, seat: o.seat });
        edit = null;
        w.tamper((op, a) => (op === 'ask' && edit !== null ? edit(a) : a));
        const seats = Array.from({ length: o.others }, (_, i) => i + 1);
        expect(await w.other(1, 'net-1')).toEqual({ wait: T + 30, draw: true });
        rankPage(w, seats, o.first === true ? 'before' : 'after');
        for (const s of seats.slice(1)) expect(await w.other(s, `net-${s}`)).toEqual({ wait: T + 30, draw: true });
        open(w);
        await until(() => title() === t('gd.draw.title'));
        return w;
    }
    /** The guard's clock moves on (past the draw's end, unless said), and the page, back on the screen, asks. */
    function later(w: World, at = T + 31): void {
        w.clock(at);
        show('hidden');
        show('visible');
    }
    /** The page asks again, and its answer has come. */
    async function again(w: World): Promise<void> {
        const n = w.sent('ask').length;
        show('hidden');
        show('visible');
        await until(() => w.sent('ask').length > n);
        await flush(30);
    }
    const certain = (): string => $('.timed-certain')?.textContent ?? '';
    /** The page in a draw of two gifts among four seats, and not drawn: on the screen that follows. */
    async function lost(o: { board?: Board } = {}): Promise<World> {
        const w = await inDraw({ gifts: 2, others: 3, ...o });
        later(w);
        await until(() => certain() === t('gd.drawn', { n: 4, k: 2 }));
        return w;
    }

    it('in the draw: "you are in", with a check that stands still and is not read out', async () => {
        await inDraw({ gifts: 2, others: 1 });
        const sure = $('.timed-certain')!;
        expect(sure.textContent).toBe(t('gd.draw.in'));
        const mark = sure.querySelector('.timed-mark')!;
        expect(mark.getAttribute('aria-hidden')).toBe('true');
        expect(mark.querySelector('svg path')).not.toBeNull();
        expect(mark.textContent).toBe('');
        const css = readFileSync(join(process.cwd(), 'src/styles/guardwait.css'), 'utf8');
        expect(css).toMatch(/\.timed-mark \{/);
        expect(css).not.toMatch(/timed-mark[^{]*\{[^}]*(animation|transition)/);
    }, 30_000);

    it('not drawn: how many names for how many gifts, in place of "every gift has somebody"; for one gift, one; the same line stands through a look and an ask', async () => {
        const w = await lost();
        expect(title()).toBe(t('gd.turn.title'));
        expect($('.timed-around')!.textContent).toBe(t('gd.turn.next.win', { len: '15 min' }));
        const line = $('.timed-certain');
        const kids = [...$('.below')!.children];
        await again(w);
        expect(w.sent('look').length).toBeGreaterThan(1);
        expect($('.timed-certain')).toBe(line);
        expect([...$('.below')!.children]).toEqual(kids);
        expect(certain()).toBe(t('gd.drawn', { n: 4, k: 2 }));
        app!.stop();
        app = null;
        document.body.replaceChildren();
        forgetGuarded();

        const one = await inDraw({ one: true, others: 2 });
        later(one);
        await until(() => certain() === t('gd.drawn.one', { n: 3 }));
        expect(certain()).not.toMatch(/\b1 gifts\b/);
    }, 60_000);

    it('where every name could have had a gift, where the numbers say no draw, or where the page was not in that draw: the line of today, and the gifts held in the bar', async () => {
        // The numbers as a guard might tell them, for the page's own draw: none of them says a contest.
        for (const [entries, gifts] of [
            [2, 2],
            [1, 1],
            [1, 0],
            [5, 0],
        ] as const) {
            const w = await inDraw({ gifts: 2, others: 3 });
            edit = a => (a.drawn !== undefined ? { ...a, drawn: { ...(a.drawn as object), entries, gifts } } : a);
            later(w);
            await until(() => certain() === t('gd.turn.taken'));
            expect(bar(), `${entries} ${gifts}`).toBe(t('pkg.bar.held', { n: 2 }));
            app!.stop();
            app = null;
            document.body.replaceChildren();
            forgetGuarded();
        }

        // Opened after the draw.
        const w = await world({ n: 2, when: { kind: 'at', t: T }, windowSec: 30, at: T + 1 });
        for (const s of [1, 2, 3]) expect(await w.other(s, `net-${s}`)).toEqual({ wait: T + 30, draw: true });
        w.clock(T + 31);
        open(w);
        await until(() => certain() === t('gd.turn.taken'));
        expect(bar()).toBe(t('pkg.bar.held', { n: 2 }));
        app!.stop();
        app = null;
        document.body.replaceChildren();
        forgetGuarded();

        // Turned away from a draw that was full.
        const f = await world({ n: 2, when: { kind: 'at', t: T }, windowSec: 30, at: T + 1 });
        for (const s of [1, 2, 3]) expect(await f.other(s, `net-${s}`)).toEqual({ wait: T + 30, draw: true });
        f.guard.before = op => {
            f.guard.force = op === 'ask' ? { refused: 'full', until: T + 30 } : null;
        };
        open(f);
        await until(() => certain() === t('gd.full.taken'));
        f.guard.before = null;
        f.guard.force = null;
        later(f);
        await until(() => certain() === t('gd.turn.taken'));
        expect(bar()).toBe(t('pkg.bar.held', { n: 2 }));
        app!.stop();
        app = null;
        document.body.replaceChildren();
        forgetGuarded();

        // In the first round's draw, not in the second's: the numbers told are the second's.
        const r = await world({ n: 2, when: { kind: 'drip', t: T, k: 1, everySec: 60 }, windowSec: 10, at: T + 1 });
        expect(await r.other(1, 'net-1')).toEqual({ wait: T + 10, draw: true });
        rankPage(r, [1], 'after');
        open(r);
        await until(() => title() === t('gd.draw.title'));
        later(r, T + 11);
        await until(() => certain() === t('gd.drawn.one', { n: 2 }));
        r.clock(T + 61);
        for (const s of [2, 3]) expect(await r.other(s, `net-${s}`)).toEqual({ wait: T + 70, draw: true });
        r.guard.before = op => {
            r.guard.force = op === 'ask' ? { refused: 'full', until: T + 70 } : null;
        };
        show('hidden');
        show('visible');
        await until(() => certain() === t('gd.full.taken'));
        r.guard.before = null;
        r.guard.force = null;
        later(r, T + 71);
        await until(() => certain() === t('gd.turn.taken'));
        expect(bar()).toBe(t('pkg.bar.held', { n: 2 }));
    }, 120_000);

    it('every gift handed out after the page\'s own draw: the screen of a gift kept for another, as it is without the numbers', async () => {
        const w = await inDraw({ gifts: 2, others: 2 });
        w.clock(T + 31);
        // The winners come first for their gifts.
        for (const s of [1, 2]) expect((await w.other(s, `net-${s}`)).gift).toBeDefined();
        later(w);
        await until(() => title() === t('gd.kept.title'));
        expect(certain()).toBe(t('gd.kept.may'));
        expect(text()).not.toContain(t('gd.drawn', { n: 3, k: 2 }));
        expect(bar()).toBe('');
    }, 30_000);

    it('the gifts held: a ring in the bar, the list still opens, the bar\'s sentence says it, and a new count changes the bar and nothing else', async () => {
        const w = await lost({ board: 'all' });
        expect(bar()).toBe(t('pkg.bar.held', { n: 2 }));
        expect($('.sbar-glyph circle')!.getAttribute('fill')).toBe('none');
        expect($('.sbar-say')!.textContent).toBe(t('pkg.bar.held', { n: 2 }));
        await flush(30);
        details()!.click();
        await until(() => card() !== null);
        expect(card()).toBe(2);
        details()!.click();
        await until(() => card() === null);
        // The guard counts one fewer held: the bar follows; the words and the time under it are not put again.
        edit = a => (a.drawn !== undefined ? { ...a, drawn: { ...(a.drawn as object), holding: 1 } } : a);
        const kids = [...$('.below')!.children];
        const line = $('.timed-certain');
        await again(w);
        await until(() => bar() === t('pkg.bar.held.one'));
        expect([...$('.below')!.children]).toEqual(kids);
        expect($('.timed-certain')).toBe(line);
        expect($('.sbar-say')!.textContent).toBe(t('pkg.bar.held.one'));
        // None held: the count of gifts still there, as before a draw.
        edit = a => (a.drawn !== undefined ? { ...a, drawn: { ...(a.drawn as object), holding: 0 } } : a);
        await again(w);
        await until(() => bar() === t('pkg.bar.left.about', { k: 2, n: 2 }));
        expect($('.timed-certain')).toBe(line);
    }, 40_000);

    it('numbers of a shape the page does not know are passed over; from a guard that sends none, the screens of today; a language switch keeps them', async () => {
        const w = await lost();
        let bad: unknown = undefined;
        edit = a => (bad !== undefined ? { ...a, drawn: bad } : a);
        const good = { end: T + 30, entries: 4, gifts: 2, holding: 2 };
        for (const x of [null, 7, 'x', [], {}, { ...good, end: '1' }, { ...good, entries: -1 }, { ...good, gifts: 1.5 }, { ...good, holding: undefined }, { ...good, end: 2 ** 60 }]) {
            bad = x;
            await again(w);
            await until(() => certain() === t('gd.turn.taken'));
            expect(app!.root.querySelector('.screen-invalid'), JSON.stringify(x)).toBeNull();
            expect(bar()).toBe(t('pkg.bar.left.about', { k: 2, n: 2 }));
            bad = undefined;
            await again(w);
            await until(() => certain() === t('gd.drawn', { n: 4, k: 2 }));
        }
        setLang('vi');
        await until(() => title() === tables_forTest().vi['gd.turn.title']);
        expect(certain()).toBe(tables_forTest().vi['gd.drawn'].replace('{n}', '4').replace('{k}', '2'));
        expect(bar()).toBe(tables_forTest().vi['pkg.bar.held'].replace('{n}', '2'));
        setLang('en');
        await until(() => title() === t('gd.turn.title'));
        app!.stop();
        app = null;
        document.body.replaceChildren();
        forgetGuarded();

        // A guard from before the numbers: the draw's line keeps its check; after it, today's line and today's bar.
        const old = await world({ n: 2, when: { kind: 'at', t: T }, windowSec: 30, at: T + 1 });
        old.tamper((op, a) => {
            if (op !== 'ask') return a;
            const { drawn: _, ...rest } = a;
            return rest;
        });
        expect(await old.other(1, 'net-1')).toEqual({ wait: T + 30, draw: true });
        rankPage(old, [1, 2, 3], 'after');
        for (const s of [2, 3]) await old.other(s, `net-${s}`);
        open(old);
        await until(() => title() === t('gd.draw.title'));
        expect(certain()).toBe(t('gd.draw.in'));
        later(old);
        await until(() => certain() === t('gd.turn.taken'));
        expect(bar()).toBe(t('pkg.bar.left.about', { k: 2, n: 2 }));
    }, 90_000);

    it('each screen has as many parts as it has without the numbers', async () => {
        const shape = (): [number, number] => [$('.below')!.children.length, $('.timed')!.children.length];
        const seen: Record<string, [number, number]>[] = [];
        for (const strip of [false, true]) {
            const w = await world({ n: 2, when: { kind: 'at', t: T }, windowSec: 30, at: T + 1 });
            if (strip)
                w.tamper((op, a) => {
                    if (op !== 'ask') return a;
                    const { drawn: _, ...rest } = a;
                    return rest;
                });
            expect(await w.other(1, 'net-1')).toEqual({ wait: T + 30, draw: true });
            rankPage(w, [1, 2, 3], 'after');
            for (const s of [2, 3]) await w.other(s, `net-${s}`);
            open(w);
            await until(() => title() === t('gd.draw.title'));
            const draw = shape();
            later(w);
            await until(() => certain() === (strip ? t('gd.turn.taken') : t('gd.drawn', { n: 4, k: 2 })));
            seen.push({ draw, turn: shape() });
            app!.stop();
            app = null;
            document.body.replaceChildren();
            forgetGuarded();
        }
        expect(seen[0]).toEqual(seen[1]);
    }, 60_000);

    it('drawn: over the closed gift, how many names it was drawn from, beside a check that stands still; in another language too', async () => {
        const w = await inDraw({ gifts: 2, others: 3, first: true });
        later(w);
        await until(invited);
        const head = $('.invite .guide')!;
        expect(head.textContent).toBe(t('gd.drawn.won', { n: 4 }));
        expect(head.classList.contains('guide--still')).toBe(true);
        expect(head.querySelector('.ribbon svg')!.getAttribute('data-shape')).toBe('check');
        expect(text()).not.toContain(t('pkg.invite'));
        const css = readFileSync(join(process.cwd(), 'src/styles/frame.css'), 'utf8');
        expect(css).toContain('.guide--still .ribbon g { transition: none; }');
        expect(css).toContain('.guide--still .ribbon svg[data-shape] g[data-for] path { animation: none; }');
        setLang('vi');
        await until(() => $('.invite .guide')?.textContent === tables_forTest().vi['gd.drawn.won'].replace('{n}', '4'));
        setLang('en');
        await until(() => $('.invite .guide')?.textContent === t('gd.drawn.won', { n: 4 }));
        // The page loaded again: the gift is handed again, and the draw is not this page's to speak of.
        reload(w);
        await until(invited);
        expect($('.invite .guide')!.textContent).toBe(t('pkg.invite'));
        expect($('.invite .guide')!.classList.contains('guide--still')).toBe(false);
    }, 40_000);

    it('drawn, taken home, and told to wait for another while the other gift is kept for its winner: the line of today, not the draw\'s numbers', async () => {
        const w = await inDraw({ gifts: 2, others: 3, first: true, seat: 'any' });
        later(w);
        await until(invited);
        expect($('.invite .guide')!.textContent).toBe(t('gd.drawn.won', { n: 4 }));
        await takeHomeFrom(w, await reveal(w));
        await until(() => $<HTMLButtonElement>('.guard-more button') !== null && $('.guard-more')!.closest('[hidden]') === null);
        let told: unknown;
        edit = a => ((told = a.drawn), a);
        $<HTMLButtonElement>('.guard-more button')!.click();
        await until(() => title() === t('gd.turn.title'));
        // The guard told the numbers with that wait: this page won the draw they are of.
        expect(w.sent('ask').filter(b => 'more' in b)).toHaveLength(1);
        expect(told).toMatchObject({ end: T + 30, entries: 4, gifts: 2 });
        expect(certain()).toBe(t('gd.turn.taken'));
        expect(bar()).toBe(t('pkg.bar.held.one'));
    }, 60_000);

    it('drawn where every name had a gift: the invitation, as without a draw', async () => {
        const w = await inDraw({ gifts: 3, others: 1 });
        later(w);
        await until(invited);
        expect($('.invite .guide')!.textContent).toBe(t('pkg.invite'));
        expect($('.invite .guide .ribbon svg')!.getAttribute('data-shape')).toBe('bow');
        expect(text()).not.toContain(t('gd.drawn.won', { n: 2 }));
    }, 30_000);
});

describe('a browser or an answer the page can do nothing with', () => {
    it('a browser that cannot open sealed keys is told so in words of its own, with nothing to press, and the guard is never asked', async () => {
        const w = await world();
        const real = globalThis.crypto;
        // A page that is not on https: random bytes, and no `subtle`.
        vi.stubGlobal('crypto', { getRandomValues: <A extends ArrayBufferView>(a: A): A => real.getRandomValues(a) });
        open(w);
        await until(() => title() !== '');
        expect(title()).toBe(t('gd.cannot.title'));
        expect($('.state-next')!.textContent).toBe(t('gd.cannot.body'));
        expect(text()).not.toContain(t('gd.down.body'));
        expect(main().querySelector('.below button')).toBeNull();
        expect(dim()).toBe(true);
        expect(text()).toContain(t('pkg.empty.scam'));
        await flush(40);
        // No gift is asked for (it would be kept for this seat and never opened), and no seat is made.
        expect(w.guard.calls.length).toBe(0);
        expect(localStorage.getItem('gift.seat')).toBeNull();
        // Drawn again: the same, and still nothing asked.
        setLang('vi');
        await until(() => title() === tables_forTest().vi['gd.cannot.title']);
        setLang('en');
        await flush(20);
        expect(w.guard.calls.length).toBe(0);
    }, 30_000);

    /** The page is answered `change(the guard's own answer)` to its ask, and must say "a newer page" with nothing of a gift on screen. */
    async function strange(change: (w: World, a: Record<string, unknown>) => unknown | Promise<unknown>, o: Parameters<typeof world>[0] = {}): Promise<World> {
        const w = await world(o);
        w.tamper((op, a) => (op === 'ask' ? change(w, a) : a));
        open(w);
        await until(newer);
        expect(app!.root.querySelector('.screen-invalid')).not.toBeNull();
        expect(invited()).toBe(false);
        expect($('.tap')).toBeNull();
        expect(text()).not.toContain(t('gd.down.title'));
        // Not asked again by itself: the same answer would come.
        const calls = w.guard.calls.length;
        await flush(40);
        expect(w.guard.calls.length).toBe(calls);
        return w;
    }
    type Wire = { i: number; sealed: string; pkh: string };

    it('a sealed key that does not open: a link a newer page made, not a connection to check, and nothing is shown of it', async () => {
        await strange((_w, a) => {
            const g = a.gift as Wire;
            const sealed = b64urlDecode(g.sealed)!;
            sealed[sealed.length - 1]! ^= 1;
            return { ...a, gift: { ...g, sealed: b64urlEncode(sealed) } };
        });
    }, 30_000);

    it('a sealed key that opens to the key of another place: the same, and that key is used for nothing', async () => {
        const w = await strange(async (w0, a) => {
            const g = a.gift as Wire;
            const ks = await guardKeys(w0.k);
            // Sealed rightly for this gift's number and place, and holding the key of a place that is not the gift's.
            const sealed = await sealSk(ks.sealKey, ks.lid, g.i, b64urlDecode(g.pkh)!, w0.keys[(g.i + 1) % w0.keys.length]!.sk);
            return { ...a, gift: { ...g, sealed: b64urlEncode(sealed) } };
        });
        for (const p of w.places) expect((await w.chain.read(p)).kind).toBe('funded');
    }, 30_000);

    it('places that do not hold the gift\'s own place: the same (the list is what keeps a gift from being sent to a sibling)', async () => {
        await strange((_w, a) => ({ ...a, places: (a.places as string[]).filter(p => p !== (a.gift as Wire).pkh) }));
    }, 30_000);

    it('an answer of a shape this page does not know: the same', async () => {
        await strange(() => ({ granted: true }));
    }, 30_000);

    it('"lost" answered to one who said nothing was lost: the same', async () => {
        await strange(() => ({ lost: 'taken' }));
    }, 30_000);

    it('a look that says of the password what the link does not: the same, before anything is asked', async () => {
        const w = await world();
        w.tamper((op, a) => (op === 'look' ? { look: { ...(a.look as object), password: true } } : a));
        open(w);
        await until(newer);
        expect(w.sent('ask').length).toBe(0);
        expect($('#gd-pw')).toBeNull();
    }, 30_000);

    it('a board longer than the link has gifts: the same', async () => {
        const w = await world({ board: 'all' });
        w.tamper((op, a) => {
            if (op !== 'look') return a;
            const look = a.look as { board: unknown[] };
            return { look: { ...look, board: [...look.board, { pkh: b64urlEncode(new Uint8Array(20).fill(7)), given: false }] } };
        });
        open(w);
        await until(newer);
        expect(w.sent('ask').length).toBe(0);
    }, 30_000);

    it('a hold named further off than any hold lasts is not put on screen: the gift is shown as kept for nobody', async () => {
        const w = await world();
        w.tamper((op, a) => (op === 'ask' && 'gift' in a ? { ...a, held: Math.floor(Date.now() / 1000) + HOLD_SEC + 2 * 86_400 } : a));
        open(w);
        await until(invited);
        expect($('.invite .lead')!.textContent).toBe(t('gd.held.over'));
    }, 30_000);

    it('something that goes wrong on the way does not leave "asking the server" up: said as not asked, and "try again" works', async () => {
        const w = await world();
        // The seat cannot be made: the browser's random bytes fail.
        const spy = vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(() => {
            throw new Error('no random bytes');
        });
        open(w);
        await until(() => title() === t('gd.down.title'));
        expect($('.loading')).toBeNull();
        expect(w.sent('ask').length).toBe(0);
        spy.mockRestore();
        buttonByText(main(), t('common.retry')).click();
        await until(invited);
    }, 30_000);
});

describe('the gift on screen', () => {
    it('the places the guard named are never a destination: a sibling gift\'s address is refused as one of this link\'s', async () => {
        const w = await world();
        open(w);
        const i = await reveal(w);
        buttonByText(main(), t('pkg.take')).click();
        await flush();
        const sibling = w.places[(i + 1) % w.places.length]!;
        type($('#th-addr') as HTMLInputElement, sibling);
        await until(() => text().includes(t('take.addr.link')));
        const go = buttonByText($('.panel-take')!, t('take.go'));
        go.click();
        await flush(40);
        // Nothing left the gift, and nothing arrived at its sibling beyond what the giver paid.
        expect((await w.chain.read(w.places[i]!)).kind).toBe('funded');
        expect((await w.chain.read(sibling)).xecSats).toBe(SATS((i + 1) % w.places.length));
    }, 30_000);

    /** A gift handed out, and the page loaded again `left` seconds before its hold ends. */
    async function nearEnd(left: number, holdSec?: 60 | 180 | 1800): Promise<World> {
        const w = await world({ holdSec });
        const t0 = Math.floor(Date.now() / 1000);
        open(w);
        await until(invited);
        w.clock(t0 + (holdSec ?? HOLD_SEC) - left);
        reload(w);
        await until(invited);
        return w;
    }

    it('the line above the slide flips at the end of the hold, by itself', async () => {
        await nearEnd(3);
        expect(runningBox()).toBeLessThanOrEqual(4);
        await until(() => lead() === t('gd.held.over'), 10_000);
    }, 40_000);

    it.each([60, 180] as const)('a gift kept for %i seconds: the time left runs, and then the line says it is over', async holdSec => {
        await nearEnd(4, holdSec);
        const from = runningBox()!;
        expect(from).toBeGreaterThan(0);
        expect(from).toBeLessThanOrEqual(5);
        await until(() => (runningBox() ?? 99) < from, 5_000);
        await until(() => lead() === t('gd.held.over'), 10_000);
    }, 40_000);

    it('a hold of a quarter of an hour runs from the first moment, and from fifteen minutes at the most, however long the look took to come', async () => {
        const w = await world();
        // The guard's clock is read as the look is made: by the time it is here, the page's copy is behind by so much.
        w.tamper((op, a) => (op === 'look' ? new Promise(done => setTimeout(() => done(a), 2500)) : a));
        open(w);
        await until(invited);
        const end = Date.now() + 3500;
        const seen: (number | null)[] = [];
        while (Date.now() < end) {
            seen.push(runningBox());
            await new Promise(r => setTimeout(r, 20));
        }
        expect(seen).not.toContain(null);
        expect(Math.max(...(seen as number[]))).toBe(900);
        expect(seen.at(-1)).toBeLessThanOrEqual(900);
        await reveal(w);
        const said = [...main().querySelectorAll('.fine .note')].map(x => runningLine(x.textContent)).find(x => x !== null);
        expect(said).toBeGreaterThan(800);
    }, 40_000);

    it('a gift kept for half an hour: the hour and minute it ends at, and with a quarter of an hour left the time that runs', async () => {
        const w = await world({ holdSec: 1800 });
        const t0 = Math.floor(Date.now() / 1000);
        open(w);
        await until(invited);
        expect([t0 - 1, t0, t0 + 1, t0 + 2, t0 + 3, t0 + 4, t0 + 5].map(x => t('gd.held', { time: at(x + 1800) }))).toContain(lead());
        w.clock(t0 + 1800 - 903);
        reload(w);
        await until(() => runningBox() !== null, 20_000);
        expect(runningBox()).toBeLessThanOrEqual(900);
    }, 60_000);

    it('the time that runs is not read out as it changes', async () => {
        const w = await world();
        open(w);
        await until(invited);
        expect(runningBox()).not.toBeNull();
        expect($('.invite [role="timer"]')!.getAttribute('aria-live')).toBe('off');
    }, 30_000);

    it('a device that slept through the hold: the page looks at the guard afresh, and says the hold is over', async () => {
        const w = await world({ holdSec: 180 });
        open(w);
        await until(invited);
        expect(runningBox()).toBeGreaterThan(100);
        const asks = w.sent('ask').length;
        // Ten minutes pass on the device's clock while the page's own timer stands.
        const real = Date.now.bind(Date);
        vi.spyOn(Date, 'now').mockImplementation(() => real() + 600_000);
        await until(() => lead() === t('gd.held.over'), 10_000);
        // It was looked at, not asked for a gift.
        expect(w.sent('ask').length).toBe(asks);
    }, 30_000);

    it('one who comes back to a gift of their own that is gone is not told that somebody else had it first', async () => {
        const w = await world();
        open(w);
        await until(invited);
        // The guard read the gift as gone and says so; the page itself reads it as still there, and shows it.
        w.tamper((op, a) => (op === 'ask' && 'gift' in a ? { gift: a.gift, places: a.places, gone: true } : a));
        reload(w);
        await until(() => w.sent('ask').length >= 2);
        await until(invited);
        expect(lead()).toBe(t('gd.held.over'));
    }, 40_000);

    it('a device that slept on the password form: the time shown is the one the guard keeps the gift for', async () => {
        const w = await world({ password: 'tet2027', holdSec: 60 });
        open(w);
        await until(() => title() === t('gd.pw.title'));
        expect(w.sent('look').length).toBe(1);
        // Five minutes pass on the device's clock (and so on the guard's) while the page's own timer stands.
        const real = Date.now.bind(Date);
        vi.spyOn(Date, 'now').mockImplementation(() => real() + 300_000);
        type($('#gd-pw') as HTMLInputElement, 'tet2027');
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(invited, 30_000);
        expect(w.sent('look').length).toBe(2);
        expect(runningBox()).toBeGreaterThan(40);
        expect(runningBox()).toBeLessThanOrEqual(60);
    }, 60_000);

    it('on the open gift the line that named the end of the hold goes when the hold ends', async () => {
        const w = await nearEnd(6);
        await reveal(w);
        buttonByText(main(), t('pkg.take')).click();
        await flush();
        const fine = (): (string | null)[] => [...main().querySelectorAll('.fine .note')].map(x => x.textContent);
        const said = (): boolean => fine().some(x => runningLine(x) !== null);
        expect(said()).toBe(true);
        await until(() => !said(), 10_000);
        // The rest of the small print stands.
        // A guarded gift is this seat's own: others with the link are handed other gifts, so the shared link's sentence would be untrue.
        expect(fine()).toContain(t('gd.temp'));
        expect(fine()).not.toContain(t('pkg.temp'));
    }, 40_000);
});

describe('time', () => {
    it('a device that slept: its clock moved on and the page\'s timer did not, so the page looks at the guard afresh and asks, with no press', async () => {
        const w = await world({ when: { kind: 'at', t: T }, at: T - 300 });
        open(w);
        await until(() => title() !== '');
        expect($('.timed-count')!.textContent).toMatch(/^0[45]:\d\d$/);
        expect(w.sent('look').length).toBe(1);
        // Ten minutes pass on the device's clock (and so on the guard's) while the page's own timer stands.
        const real = Date.now.bind(Date);
        vi.spyOn(Date, 'now').mockImplementation(() => real() + 600_000);
        await until(invited, 10_000);
        expect(w.sent('look').length).toBe(2);
        expect(w.sent('ask').length).toBe(2);
    }, 30_000);

    it('a moment more than six hours off is waited for in steps of six hours, with a look and no ask at each', async () => {
        const timers = vi.spyOn(globalThis, 'setTimeout');
        const FAR = 6 * 3600_000;
        const far = (): (() => void)[] => timers.mock.calls.filter(c => c[1] === FAR).map(c => c[0] as () => void);
        const w = await world({ when: { kind: 'at', t: T }, at: T - 7 * 3600 });
        open(w);
        await until(() => title() !== '' && far().length === 1);
        expect($('.timed-count')!.textContent).not.toMatch(/^\d\d:\d\d$/);
        // No timer is set for longer than that.
        expect(timers.mock.calls.some(c => typeof c[1] === 'number' && c[1] > FAR)).toBe(false);
        expect([w.sent('look').length, w.sent('ask').length]).toEqual([1, 1]);
        // Six hours on: the guard is looked at, not asked, and the rest is waited for the same way.
        far()[0]!();
        await until(() => w.sent('look').length === 2 && far().length === 2);
        expect(w.sent('ask').length).toBe(1);
        expect(title()).toBe(t('gd.wait.title', { time: at(T) }));
    }, 30_000);

    it('a screen that is left asks nothing more and sets nothing more to happen', async () => {
        const w = await world({ when: { kind: 'at', t: T }, at: T - 2 });
        open(w);
        await until(() => title() !== '');
        app!.stop();
        app = null;
        const calls = w.guard.calls.length;
        const timers = vi.spyOn(globalThis, 'setTimeout');
        const ticks = vi.spyOn(globalThis, 'setInterval');
        // Past the time the page waited for, and back on the screen: nothing.
        await new Promise(r => setTimeout(r, 3500));
        show('hidden');
        show('visible');
        await new Promise(r => setTimeout(r, 300));
        expect(w.guard.calls.length).toBe(calls);
        // Only this test's own two waits were set.
        expect(timers.mock.calls.length).toBe(2);
        expect(ticks.mock.calls.length).toBe(0);
    }, 30_000);
});

describe('the password, after too many wrong tries', () => {
    it('when the wait is over the form comes back with what was typed, and the page does not ask by itself', async () => {
        const w = await world({ password: 'tet2027' });
        open(w);
        await until(() => title() === t('gd.pw.title'));
        const until0 = Math.floor(Date.now() / 1000) + 2;
        w.guard.before = op => {
            w.guard.force = op === 'ask' ? { refused: 'password', until: until0 } : null;
        };
        const first = $('#gd-pw') as HTMLInputElement;
        type(first, 'tet2027');
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => title() === t('gd.lock.title'), 30_000);
        expect(w.sent('ask').length).toBe(1);
        w.guard.before = null;
        w.guard.force = null;
        await until(() => title() === t('gd.pw.title'), 10_000);
        // The form had left the screen: it is drawn anew, not the old one put back.
        expect($('#gd-pw')).not.toBe(first);
        expect(($('#gd-pw') as HTMLInputElement).value).toBe('tet2027');
        expect($('.riddle-wrong')!.textContent).toBe('');
        expect(dim()).toBe(false);
        await flush(40);
        expect(w.sent('ask').length).toBe(1);
        // The person sends it: now it is asked with.
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(invited, 30_000);
        expect(w.sent('ask').length).toBe(2);
    }, 60_000);
});

describe('this browser\'s seat', () => {
    const bytes = (text: string): number[] => text.match(/../g)!.map(x => parseInt(x, 16));

    it('two links opened in one browser are two different seats, from the same sixteen bytes kept', async () => {
        const a = await world();
        const b = await world();
        open(a);
        await until(invited);
        const kept = localStorage.getItem('gift.seat');
        app!.stop();
        open(b);
        await until(invited);
        expect(localStorage.getItem('gift.seat')).toBe(kept);
        const seats = [a.sent('ask')[0]!.seat, b.sent('ask')[0]!.seat];
        expect(seats[0]).not.toBe(seats[1]);
        for (const seat of seats) expect(b64urlDecode(seat as string)!.length).toBe(16);
    }, 30_000);

    it('something else kept under its name is not used: new bytes take its place', () => {
        for (const junk of ['', 'hello', 'AB'.repeat(16), 'ab'.repeat(15), 'ab'.repeat(17), '{"seat":1}']) {
            forgetSeat();
            localStorage.setItem('gift.seat', junk);
            const root = seatRoot();
            expect(root.length).toBe(16);
            const now = localStorage.getItem('gift.seat')!;
            expect(now).toMatch(/^[0-9a-f]{32}$/);
            expect(now).not.toBe(junk);
            expect([...root]).toEqual(bytes(now));
        }
    });

    it('a browser that refuses to keep anything: the seat lasts as long as the page, and the link opens all the same', async () => {
        const refuse = (): never => {
            throw new Error('refused');
        };
        vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse, clear: refuse, key: refuse, length: 0 });
        forgetSeat();
        const one = seatRoot();
        expect(one.length).toBe(16);
        expect(seatRoot()).toBe(one);
        const w = await world();
        open(w);
        await until(invited);
        expect(w.sent('ask').length).toBe(1);
        // A page loaded again is a newcomer.
        forgetSeat();
        expect([...seatRoot()]).not.toEqual([...one]);
    }, 30_000);

    it('two tabs that both found nothing and both wrote: the page uses what is kept after its own write, as every later page will', () => {
        const other = 'c3'.repeat(16);
        const kept = new Map<string, string>();
        // The other tab's write lands right after this one's.
        vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, k === 'gift.seat' ? other : v) });
        forgetSeat();
        const mine = seatRoot();
        expect([...mine]).toEqual(bytes(other));
        // A page loaded later reads the same.
        forgetSeat();
        expect([...seatRoot()]).toEqual([...mine]);
    });
});

describe('the board of a guarded link', () => {
    it('is made from the link\'s public name: the posted secret is never handed to it', async () => {
        const w = await world({ perNet: 1, board: 'all' });
        expect((await w.other(1, w.guard.net)).gift).toBeDefined();
        open(w);
        await until(() => title() === t('gd.net.title') && boards.made.length > 0);
        for (const make of boards.made) {
            const secret = make().link.secret;
            expect(b64urlEncode(secret)).toBe(w.lid);
            expect(hex(secret)).not.toBe(hex(w.k));
        }
    }, 30_000);

    /** The rows of the list, on the screen of a network that has had its share, after `then` changed the world. */
    async function rows(o: Parameters<typeof world>[0], then: (w: World, handed: number) => void): Promise<string[]> {
        const w = await world({ perNet: 1, ...o });
        const g = (await w.other(1, w.guard.net)).gift as { i: number };
        expect(g).toBeDefined();
        then(w, g.i);
        open(w);
        await until(() => title() === t('gd.net.title') && bar() !== '');
        await flush(30);
        $<HTMLButtonElement>('.sbar-more')!.click();
        await until(() => document.querySelectorAll('.sbl-row').length > 0);
        await flush(10);
        return [...document.querySelectorAll('.sbl-row .sbl-st')].map(x => x.textContent ?? '');
    }

    it('a gift handed out and since taken home says "taken", not "handed out"', async () => {
        expect(await rows({ board: 'given' }, (w, i) => w.chain.steal(w.places[i]!))).toEqual([t('pkg.bar.list.taken')]);
    }, 30_000);

    it('a gift that was never paid for says "not funded", not "not known"', async () => {
        const list = await rows({ board: 'all', fund: [0, 1] }, () => {});
        expect([...list].sort()).toEqual([t('pkg.bar.list.given'), t('pkg.bar.list.there'), t('sent.row.empty')].sort());
        expect(list).not.toContain(t('pkg.bar.list.unknown'));
    }, 30_000);
});

describe('the wrapper while the link waits', () => {
    const ARCH = 'archmoon';
    const nameOf = (id: string): string => inLang(wrapperById(id)!.name, 'en');
    const worn = (): string => $('.plate-name')?.textContent ?? '';
    /** Every look the guard sends names `wrapper` (left out when undefined). */
    const naming = (w: World, wrapper: unknown): void =>
        w.tamper((op, a) => (op === 'look' && a.look !== undefined && wrapper !== undefined ? { look: { ...(a.look as object), wrapper } } : a));

    it('is the paid wrapper when the guard names the link\'s own, and the default one otherwise; a free wrapper as ever', async () => {
        const cases: [link: string, said: unknown, shown: string][] = [
            [ARCH, ARCH, ARCH],
            [ARCH, 'basket', DEFAULT_WRAPPER],
            [ARCH, undefined, DEFAULT_WRAPPER],
            [ARCH, 'Archmoon', DEFAULT_WRAPPER],
            [ARCH, 42, DEFAULT_WRAPPER],
            [ARCH, '<b>archmoon</b>', DEFAULT_WRAPPER],
            ['signal', ARCH, 'signal'],
            ['signal', undefined, 'signal'],
            ['signal', 'signal', 'signal'],
        ];
        for (const [linkWrapper, said, shown] of cases) {
            const w = await world({ when: { kind: 'at', t: T }, at: T - 600, wrapper: linkWrapper });
            naming(w, said);
            open(w);
            await until(() => title() !== '');
            expect(worn(), `${linkWrapper} told ${String(said)}`).toBe(nameOf(shown));
            // A look that names something odd is still a look: the screen is the waiting one.
            expect(title()).toBe(t('gd.wait.title', { time: at(T) }));
            app!.stop();
            app = null;
            document.body.replaceChildren();
            destroyCapsules();
            forgetGuarded();
            forgetPackages();
        }
    }, 60_000);

    it('changes in place when the first look names it after the screen was drawn, once, and the whole frame wears it', async () => {
        const w = await world({ when: { kind: 'at', t: T }, at: T - 600, wrapper: ARCH });
        naming(w, ARCH);
        let release = (): void => {};
        const held = new Promise<void>(done => (release = done));
        w.guard.before = op => (op === 'look' ? held : undefined);
        open(w);
        // The guarded piece's own screen, before any look came back.
        await until(() => $('.below') !== null);
        expect(worn()).toBe(nameOf(DEFAULT_WRAPPER));
        expect(w.sent('look')).toHaveLength(1);
        const below = $('.below');
        release();
        await until(() => title() !== '');
        expect(worn()).toBe(nameOf(ARCH));
        // What is under the wrapper is the same node: only the wrapper changed.
        expect($('.below')).toBe(below);
        expect(main().querySelectorAll('.plate')).toHaveLength(1);
        expect(document.documentElement.dataset.wears).toBe(ARCH);
        // Looks after it change nothing more.
        const plate = $('.plate');
        w.guard.before = null;
        show('hidden');
        await flush(5);
        show('visible');
        await until(() => w.sent('look').length >= 2);
        await flush(10);
        expect($('.plate')).toBe(plate);
        expect(worn()).toBe(nameOf(ARCH));
    }, 30_000);

    it('keeps the plate dimmed and the focus where it was when the wrapper changes in place', async () => {
        // Nothing is paid in yet: the screen says so, dimmed, with a button to look again.
        const w = await world({ fund: [], wrapper: ARCH });
        let named = false;
        w.tamper((op, a) => (op === 'look' && named && a.look !== undefined ? { look: { ...(a.look as object), wrapper: ARCH } } : a));
        open(w);
        await until(() => title() === t('pkg.empty'));
        expect(worn()).toBe(nameOf(DEFAULT_WRAPPER));
        expect(dim()).toBe(true);
        const check = buttonByText(main(), t('take.check'));
        check.focus();
        const below = $('.below');
        const looks = w.sent('look').length;
        // Back on the screen, the page looks again, and this look names the wrapper.
        named = true;
        show('hidden');
        show('visible');
        await until(() => worn() === nameOf(ARCH));
        await until(() => w.sent('ask').length > 1 && w.sent('look').length > looks);
        await flush(10);
        expect(dim()).toBe(true);
        expect($('.below')).toBe(below);
        expect(document.activeElement).toBe(check);
        expect(main().querySelectorAll('.plate')).toHaveLength(1);
    }, 30_000);

    it("is worn by the gift's own screen while the chain is asked, and the chain has the last word", async () => {
        for (const said of [ARCH, undefined]) {
            const w = await world({ wrapper: ARCH });
            naming(w, said);
            // The chain is slow to say how the gift was paid for: the screen waits on it.
            let release = (): void => {};
            const held = new Promise<void>(done => (release = done));
            const detail = w.chain.detail!.bind(w.chain);
            (w.chain as { detail: typeof detail }).detail = async (txid: string) => (await held, detail(txid));
            open(w);
            // The gift was handed: its own screen, still asking the chain.
            await until(() => w.sent('ask').length > 0 && $('.below') === null && $('.screen-package .loading') !== null);
            expect(worn(), String(said)).toBe(nameOf(said === ARCH ? ARCH : DEFAULT_WRAPPER));
            // The chain holds no stamp for this gift: it is the default wrapper.
            release();
            await until(invited);
            await flush(10);
            expect(worn(), String(said)).toBe(nameOf(DEFAULT_WRAPPER));
            app!.stop();
            app = null;
            document.body.replaceChildren();
            destroyCapsules();
            forgetGuarded();
            forgetPackages();
        }
    }, 60_000);
});

describe('what is shipped', () => {
    const cwd = process.cwd();
    const read = (f: string): string => readFileSync(f, 'utf8').replace(/import\s+type\s[^;]+;/g, '');
    const targets = (f: string, re: RegExp): string[] =>
        [...read(f).matchAll(re)].flatMap(m => {
            const base = resolve(dirname(f), m[1]!);
            return [base, base + '.ts', join(base, 'index.ts')].filter(p => existsSync(p) && p.endsWith('.ts')).slice(0, 1);
        });
    const STATIC = /(?:from\s+|import\s+)['"](\.[^'"]+)['"]/g;
    const ANY = /(?:from\s+|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]/g;
    function graph(entry: string, re: RegExp): Set<string> {
        const seen = new Set<string>();
        const todo = [entry];
        while (todo.length > 0) {
            const f = todo.pop()!;
            if (seen.has(f)) continue;
            seen.add(f);
            todo.push(...targets(f, re));
        }
        return seen;
    }
    const receiver = join(cwd, 'src/ui/guardReceiver.ts');
    const seat = join(cwd, 'src/ui/guardSeat.ts');

    it('the receiver\'s guard code is fetched only when a guarded link is opened: one import that waits, in the gift screen, and no other', () => {
        const all = [...graph(join(cwd, 'src/main.ts'), ANY)];
        expect(all).toContain(receiver);
        expect(all).toContain(seat);
        // Nothing the page loads at once reaches it.
        const atOnce = graph(join(cwd, 'src/main.ts'), STATIC);
        expect(atOnce.has(receiver)).toBe(false);
        expect(atOnce.has(seat)).toBe(false);
        for (const f of all) {
            const src = read(f);
            if (f !== receiver) expect(/['"][^'"]*\/guardSeat['"]/.test(src), f).toBe(false);
            if (/screens\/package\.ts$/.test(f)) {
                expect(src.match(/import\(\s*['"]\.\.\/guardReceiver['"]\s*\)/g)?.length).toBe(1);
                expect(/from\s+['"]\.\.\/guardReceiver['"]/.test(src)).toBe(false);
            } else expect(/['"][^'"]*\/guardReceiver['"]/.test(src), f).toBe(false);
        }
    });

    it('nothing a giver alone needs comes with it, and nothing only tests use', () => {
        const g = graph(receiver, ANY);
        for (const f of g) {
            expect(/guardGiver\.ts$|guardPanel\.ts$|guardPrefs\.ts$|bigGiver\.ts$|bigSent\.ts$|screens\/create\.ts$|screens\/created\.ts$/.test(f), f).toBe(false);
            expect(f.startsWith(join(cwd, 'server')), f).toBe(false);
            expect(/testkit|\.test\.ts$/.test(f), f).toBe(false);
        }
        const src = readFileSync(receiver, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
        expect(/giverProof|sealGifts|makeGuarded|deriveKey|'drop'|'new'/.test(src)).toBe(false);
        // The posted secret opens sealed keys and names the link: it is never a root of gifts, and never stored.
        expect(/localStorage|sessionStorage|indexedDB|document\.cookie|innerHTML|console\./.test(src)).toBe(false);
    });
});
