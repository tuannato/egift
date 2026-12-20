/**
 * A link that takes names ahead of its draw, as the people it was posted to see it (`guardReceiver.ts`, `guardCheckin.ts`).
 * Every screen comes from what the guard's own rules answer (`server/guard`, behind the test world's road); the few
 * answers a test cannot bring about by living through them (a full list, a win that lapsed) are put on the road as the
 * guard words them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, deriveKey, encodeLink, newSecret, plainPlace, setGuardedLinksForTests } from '../core';
import type { DemoChain } from '../core';
import { guardKeys, makeGuarded } from '../core/guard/gifts';
import { comeBackOf } from '../core/guard/rule';
import type { EarlyStep, HoldStep, Rule } from '../core/guard/rule';
import { newToWire, seatOf } from '../core/guard/seal';
import { mac, unb64 } from '../../server/guard/wire';
import { b64urlDecode, b64urlEncode } from '../core/link';
import { ALL_LANGS, getLang, localeOf, setLang, t } from '../i18n';
import { vi as VI } from '../i18n/vi';
import { destroyCapsules } from './capsule';
import { appOf, icsOf } from './guardCheckin';
import { forgetGuarded, setGuardJitterForTests } from './guardReceiver';
import { forgetSeat } from './guardSeat';
import { forgetPackages } from './screens/package';
import { forgetTakes } from './screens/takeHome';
import { fmtDraw } from './guardWords';
import type { GuardOp, GuardSend } from './guardClient';
import { boot, buttonByText, fakeGuard, flush, resetPage, type, type Booted, type FakeGuard } from './testkit';
import { fmtClock } from './timedText';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    setGuardJitterForTests(0);
    show('visible');
});
afterEach(() => {
    vi.useRealTimers();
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
const certain = (): string => $('.timed-certain')?.textContent ?? '';
const around = (): string => $('.timed-around')?.textContent ?? '';
const label = (): string => $('.timed-label')?.textContent ?? '';
const press = (): HTMLButtonElement | null => $<HTMLButtonElement>('.ck-go');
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
const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

/** A whole minute well ahead of this machine's clock: the guard's clock is set around it by each test. */
const T = (Math.floor(Date.now() / 60_000) + 600) * 60;
/** The draw's length, the hold, and how long ahead names are taken, in the links these tests make. */
const LEN = 10;
const HOLD: HoldStep = 60;
const EARLY: EarlyStep = 1800;
const FROM = T - EARLY;

/** A moment as the page says it: the hour and minute, with the day when that is not today. */
function at(sec: number): string {
    const d = new Date(sec * 1000);
    const today = new Date();
    if (d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()) return fmtClock(sec);
    return `${fmtClock(sec)}, ${new Intl.DateTimeFormat(localeOf(getLang()), { day: 'numeric', month: 'long' }).format(d)}`;
}
/** The span to come back in, as the page fills it in: the start without its day where it is the end's. */
function back(rule: Pick<Rule, 'when' | 'windowSec' | 'holdSec'> = { when: { kind: 'at', t: T }, windowSec: LEN, holdSec: HOLD }): { from: string; to: string; fromSec: number; toSec: number } {
    const b = comeBackOf(rule)!;
    const day = (s: number): string => new Date(s * 1000).toDateString();
    return { from: day(b.from) === day(b.to) ? fmtClock(b.from) : at(b.from), to: at(b.to), fromSec: b.from, toSec: b.to };
}

interface World {
    readonly chain: DemoChain;
    readonly guard: FakeGuard;
    readonly frag: string;
    readonly lid: string;
    clock(sec: number): void;
    /** Seconds from the guard's clock now to `sec`. */
    left(sec: number): number;
    /** Another person: a seat of their own, on the network named; with `checkin`, they put their name in. */
    other(seat: number, net: string, checkin?: boolean, password?: string): Promise<Record<string, unknown>>;
    sent(op: 'look' | 'ask'): Record<string, unknown>[];
    tamper(change: (op: GuardOp, answer: Record<string, unknown>, body: Record<string, unknown>) => unknown): void;
}

/** A link at T (or `t`) with a draw of LEN seconds, names taken EARLY ahead, gifts kept HOLD for their winners, all paid for. */
async function world(o: { n?: number; password?: string; early?: EarlyStep | null; at: number; t?: number; holdSec?: HoldStep; windowSec?: number }): Promise<World> {
    const chain = createDemoChain();
    const guard = fakeGuard(chain);
    const clock = (sec: number): void => {
        guard.skew = sec - Math.floor(Date.now() / 1000);
    };
    clock(o.at);
    const k = newSecret();
    const m = newSecret();
    const keys = Array.from({ length: o.n ?? 2 }, (_, i) => deriveKey(m, i));
    const early = o.early === null ? undefined : (o.early ?? EARLY);
    const g = await makeGuarded(k, m, o.password, keys, { when: { kind: 'at', t: o.t ?? T }, windowSec: o.windowSec ?? LEN, perNet: 3, holdSec: o.holdSec ?? HOLD, early });
    const lid = b64urlEncode(g.body.lid);
    expect(await guard.send('new', JSON.stringify({ ...newToWire(g.body), rule: g.rule }))).toEqual({ ok: true });
    keys.forEach((key, i) => chain.fund(plainPlace(key).address, BigInt(100_000 + i * 1000), { txid: 'ab'.repeat(32), outIdx: i }));
    guard.calls.length = 0;
    const url = encodeLink({ version: 1, secret: k, wrapper: 'signal', many: true, guarded: g.guarded }, location.origin);
    return {
        chain,
        guard,
        frag: url.slice(url.indexOf('#')),
        lid,
        clock,
        left: sec => sec - (Math.floor(Date.now() / 1000) + guard.skew),
        tamper(change) {
            const send = guard.send;
            const changed: GuardSend = async (op, body) => {
                const a = await send(op, body);
                return a !== null && typeof a === 'object' ? change(op, a as Record<string, unknown>, JSON.parse(body) as Record<string, unknown>) : a;
            };
            (guard as { send: GuardSend }).send = changed;
        },
        async other(seat, net, checkin = false, password) {
            const ks = await guardKeys(k, password);
            const body = { lid, kProof: b64urlEncode(ks.kProof), seat: b64urlEncode(new Uint8Array(16).fill(seat)), ...(password !== undefined ? { pwProof: b64urlEncode(ks.pwProof) } : {}), ...(checkin ? { checkin: true } : {}) };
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
/** Another browser: what this one keeps is gone. */
function otherBrowser(w: World): void {
    localStorage.removeItem('gift.seat');
    reload(w);
}
/** The asks the page sent that put its name in. */
const checkins = (w: World): Record<string, unknown>[] => w.sent('ask').filter(b => b.checkin === true);
/** The page's seat made to stand where the draw of the set time puts it among the `seats` of others: after them all, or before them. */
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
/**
 * From here on the clocks and timers (the page's, and the guard's clock with them) run on as ever, and can be moved on
 * at once (`jump`): a test starts well ahead of a moment, however slowly the page comes up, and need not wait for it.
 */
function steered(): void {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
}
/** The time moved on by `sec` at once: every timer on the way goes off at its moment, and nothing looks like a sleep. */
async function jump(sec: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(sec * 1000);
}
/** The page in the span names are taken in, on the press. */
async function atPress(w: World): Promise<void> {
    open(w);
    await until(() => press() !== null);
}
/** Press, and wait for the line that says the name is in. */
async function checkIn(): Promise<void> {
    press()!.click();
    await until(() => $('.ck-in') !== null);
}

describe('names taken ahead: before, during and at the set time', () => {
    it('before names are taken: the set time, the time to when they are, and where to come back; then the press, on the page\'s own clock, with nothing asked', async () => {
        const w = await world({ at: FROM - 60 });
        steered();
        open(w);
        await until(() => label() === t('gd.ck.soon.label'));
        const b = back();
        expect(title()).toBe(t('gd.wait.title', { time: at(T) }));
        expect(certain()).toBe(t('gd.ck.soon', { time: at(FROM) }));
        expect(around()).toBe(t('gd.ck.soon.note', { from: b.from, to: b.to, len: fmtDraw(LEN) }));
        expect(text()).toContain(t('pkg.empty.scam'));
        expect(text()).toContain(t('gd.server'));
        expect(press()).toBeNull();
        const asks = w.sent('ask').length;
        const looks = w.sent('look').length;
        await jump(w.left(FROM) - 2);
        expect(press()).toBeNull();
        await until(() => press() !== null, 6000);
        expect(label()).toBe(t('gd.ck.label'));
        expect(press()!.textContent).toBe(t('gd.ck.go'));
        expect(around()).toBe(t('gd.ck.back', { from: b.from, to: b.to }));
        expect(w.sent('ask').length).toBe(asks);
        expect(w.sent('look').length).toBe(looks);
        expect(checkins(w)).toEqual([]);
    }, 30_000);

    it('names that open more than 24 days ahead: the time to then, and no press before it on this page\'s clock', async () => {
        const now = Math.floor(Date.now() / 1000);
        // Names open 29 days on: further than a browser's timer reaches in one go.
        const far = (Math.floor(now / 60) + 30 * 1440) * 60;
        const w = await world({ at: now, t: far, early: 86400 });
        open(w);
        await until(() => label() === t('gd.ck.soon.label'));
        expect(certain()).toBe(t('gd.ck.soon', { time: at(far - 86400) }));
        await new Promise(r => setTimeout(r, 1500));
        expect(label()).toBe(t('gd.ck.soon.label'));
        expect(press()).toBeNull();
        expect(checkins(w)).toEqual([]);
    }, 30_000);

    it('the press: asked once with checkin; the line with the check says when to come back and takes the focus; the note says this browser; a calendar file; no line about the server', async () => {
        const w = await world({ at: FROM + 60 });
        await atPress(w);
        const b = back();
        // The same-browser line comes before the press, under the warning, in the colour of the words.
        const note = $('.timed-around')!;
        expect(note.classList.contains('ck-same')).toBe(true);
        expect(note.querySelector('b')!.textContent).toBe(t('gd.ck.back', { from: b.from, to: b.to }));
        expect(text()).toContain(t('gd.server'));
        // Two plain asks at most so far, and not one to put the name in.
        expect(checkins(w)).toEqual([]);
        await checkIn();
        expect(checkins(w).length).toBe(1);
        expect(Object.keys(checkins(w)[0]!).sort()).toEqual(['checkin', 'kProof', 'lid', 'seat']);
        const line = $('.ck-in')!;
        expect(document.activeElement).toBe(line);
        expect(line.getAttribute('tabindex')).toBe('-1');
        expect(line.querySelector('.timed-mark')!.getAttribute('aria-hidden')).toBe('true');
        expect(line.querySelector('.ck-wide')!.textContent).toBe(t('gd.ck.in', { from: b.from, to: b.to }));
        expect(line.querySelector('.ck-narrow')!.textContent).toBe(t('gd.ck.in.here', { from: b.from, to: b.to }));
        expect(title()).toBe(t('gd.wait.title', { time: at(T) }));
        expect(label()).toBe(t('gd.draw.label'));
        const only = $('.timed-around')!;
        expect(only.textContent).toBe(t('gd.ck.only'));
        expect(only.classList.contains('ck-wide')).toBe(true);
        const ics = $<HTMLButtonElement>('.ck-ics')!;
        expect(ics.textContent).toBe(t('gd.ck.ics') + t('gd.ck.ics.sr'));
        expect(ics.querySelector('.sr-only')!.textContent).toBe(t('gd.ck.ics.sr'));
        expect(ics.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
        expect(text()).not.toContain(t('gd.server'));
        expect(text()).toContain(t('pkg.empty.scam'));
        // The warning stands between the line with the check and the note.
        const order = [...$('.below')!.children].map(x => (x.classList.contains('scam') ? 'scam' : x.classList.contains('ck-same') ? 'note' : x.classList.contains('timed') ? 'time' : ''));
        expect(order.indexOf('time')).toBeLessThan(order.indexOf('scam'));
        expect(order.indexOf('scam')).toBeLessThan(order.indexOf('note'));
        // Two times of one day stay together.
        if (b.to === fmtClock(b.toSec)) expect(line.querySelector('.ck-wide .ck-range')!.textContent).toBe(`${b.from}–${b.to}`);
    }, 30_000);

    it('at the set time the screen is the draw\'s own, with nothing asked: nobody need stay, a win is kept until the end of the span', async () => {
        const w = await world({ at: T - 60 });
        steered();
        await atPress(w);
        await checkIn();
        const asks = w.sent('ask').length;
        const looks = w.sent('look').length;
        await jump(w.left(T) - 2);
        expect($('.ck-in')).not.toBeNull();
        await until(() => title() === t('gd.draw.title'), 8000);
        expect(w.sent('ask').length).toBe(asks);
        expect(w.sent('look').length).toBe(looks);
        expect(certain()).toBe(t('gd.draw.in'));
        expect(around()).toBe(t('gd.ck.stay', { to: back().to }));
        expect($('.ck-in')).toBeNull();
        expect($('.ck-ics')).toBeNull();
    }, 30_000);

    it('loaded again while the name is in: the same screen from a plain ask, the focus left where it is', async () => {
        const w = await world({ at: FROM + 60 });
        await atPress(w);
        await checkIn();
        reload(w);
        await until(() => $('.ck-in') !== null);
        expect(checkins(w).length).toBe(1);
        expect(document.activeElement).not.toBe($('.ck-in'));
        // Another browser has no name in.
        otherBrowser(w);
        await until(() => press() !== null);
        expect(checkins(w).length).toBe(1);
    }, 30_000);

    it('one present at the set time who did not put a name in: the draw as ever, with the line that nobody need stay', async () => {
        const w = await world({ at: T - 60 });
        steered();
        await atPress(w);
        await jump(w.left(T) - 2);
        await until(() => title() === t('gd.draw.title'), 8000);
        expect(checkins(w)).toEqual([]);
        expect(around()).toBe(t('gd.ck.stay', { to: back().to }));
    }, 30_000);
});

describe('names taken ahead: after the draw', () => {
    /** Two gifts, two others who put their names in, and this page put in before or after them by the draw's chance. */
    async function drawn(where: 'before' | 'after'): Promise<World> {
        const w = await world({ at: FROM + 60 });
        expect(await w.other(1, 'net-1', true)).toEqual({ wait: T + LEN, draw: true });
        rankPage(w, [1, 2], where);
        expect(await w.other(2, 'net-2', true)).toEqual({ wait: T + LEN, draw: true });
        await atPress(w);
        await checkIn();
        w.clock(T + LEN + 1);
        return w;
    }

    it('a winner who comes back with the browser it put its name in from: the gift, won among so many names', async () => {
        const w = await drawn('before');
        reload(w);
        await until(() => $('.invite') !== null, 30_000);
        expect(text()).toContain(t('gd.drawn.won', { n: 3 }));
    }, 60_000);

    it('one not drawn who comes back: how many names for how many gifts, as the page in the draw would say', async () => {
        const w = await drawn('after');
        reload(w);
        await until(() => certain() === t('gd.drawn', { n: 3, k: 2 }));
        expect(title()).toBe(t('gd.turn.title'));
    }, 60_000);

    it('a browser without a name in that draw: told so, and that a name put in from another browser is opened there before the end of the span', async () => {
        const w = await drawn('after');
        otherBrowser(w);
        await until(() => certain() === t('gd.ck.not'));
        expect(title()).toBe(t('gd.turn.title'));
        expect(around()).toBe(t('gd.ck.other', { to: back().to }));
    }, 60_000);

    it('a win that lapsed: when it was kept until, and that nothing is left; or that the link hands out nothing more', async () => {
        const w = await world({ at: T + LEN + HOLD + 120 });
        let over = false;
        w.tamper((op, a) => (op === 'ask' ? { none: true, lapsed: true, ...(over ? { over: true } : {}) } : a));
        open(w);
        await until(() => title() === t('gd.ck.lapsed'));
        expect($('.state-next')!.textContent).toBe(t('gd.ck.lapsed.none', { to: back().to }));
        expect(buttonByText(main(), t('take.check'))).toBeTruthy();
        over = true;
        reload(w);
        await until(() => $('.state-next')?.textContent === t('gd.ck.lapsed.over', { to: back().to }));
        expect(title()).toBe(t('gd.ck.lapsed'));
    }, 30_000);

    it('a lapse on a link that takes no names ahead is said as ever', async () => {
        const w = await world({ at: T + LEN + HOLD + 120, early: null });
        w.tamper((op, a) => (op === 'ask' ? { none: true, lapsed: true } : a));
        open(w);
        await until(() => title() === t('pkg.many.none.short'));
    }, 30_000);
});

describe('names taken ahead: what stands in the way', () => {
    it('a full list: said so, with when what is left goes to whoever comes; the page asks at the set time as anybody there', async () => {
        const w = await world({ at: T - 60 });
        steered();
        w.tamper((op, a, body) => (op === 'ask' && body.checkin === true ? { refused: 'full', until: T + LEN } : a));
        await atPress(w);
        press()!.click();
        await until(() => title() === t('gd.ck.full'));
        expect($('.state-next')!.textContent).toBe(t('gd.ck.full.next', { to: back().to }));
        expect(press()).toBeNull();
        const asks = w.sent('ask').length;
        await jump(w.left(T) - 2);
        expect(w.sent('ask').length).toBe(asks);
        await until(() => w.sent('ask').length > asks, 8000);
        expect(w.sent('ask').at(-1)!.checkin).toBeUndefined();
        await until(() => title() === t('gd.draw.title'));
    }, 30_000);

    it('a browser that keeps nothing: no press, and why; nothing is ever sent to put a name in', async () => {
        vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
            throw new Error('no room');
        });
        const w = await world({ at: FROM + 60 });
        open(w);
        await until(() => certain() === t('gd.ck.nostore'));
        expect(press()).toBeNull();
        expect(around()).toBe(t('gd.ck.nostore.note', { time: at(T) }));
        expect(label()).toBe(t('gd.ck.label'));
        await flush(20);
        expect(checkins(w)).toEqual([]);
    }, 30_000);

    it('inside an app\'s own browser: the lines name the app, the press stays the same, and there is no calendar file', async () => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/471');
        const w = await world({ at: FROM + 60 });
        await atPress(w);
        const b = back();
        expect(press()!.textContent).toBe(t('gd.ck.go'));
        expect(around()).toBe(t('gd.ck.back.app', { app: 'Zalo', from: b.from, to: b.to }));
        await checkIn();
        expect($('.ck-in .ck-narrow')!.textContent).toBe(t('gd.ck.in.app', { app: 'Zalo', from: b.from, to: b.to }));
        expect(around()).toBe(t('gd.ck.only.app', { app: 'Zalo' }));
        expect($('.ck-ics')).toBeNull();
    }, 30_000);

    it('the apps are told by sure marks only, Messenger before Facebook; Telegram\'s browser cannot be told', () => {
        expect(appOf('Mozilla/5.0 (iPhone) Mobile/15E148 [FBAN/MessengerForiOS;FBAV/450.0]')).toBe('Messenger');
        expect(appOf('Mozilla/5.0 (Linux; Android 14; wv) Chrome/120 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/440.0]')).toBe('Messenger');
        expect(appOf('Mozilla/5.0 (iPhone) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]')).toBe('Facebook');
        expect(appOf('Mozilla/5.0 (Linux; Android 14; wv) Chrome/120 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/440.0]')).toBe('Facebook');
        expect(appOf('Mozilla/5.0 (Linux; Android 14; wv) Chrome/120 Mobile Safari/537.36 Zalo android/12')).toBe('Zalo');
        expect(appOf('Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 300.0.0')).toBe('Instagram');
        expect(appOf('Mozilla/5.0 (iPhone) Mobile/15E148 Safari Line/13.20.0')).toBe('LINE');
        expect(appOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1')).toBeNull();
        expect(appOf('Mozilla/5.0 (Linux; Android 14; wv) Chrome/120 Mobile Safari/537.36 Telegram-Android/10.0')).toBeNull();
        expect(appOf('Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36')).toBeNull();
        // "Line" inside another word is no mark.
        expect(appOf('Mozilla/5.0 Headline/2.0')).toBeNull();
    });

    it('a link whose guard says nothing of names ahead: the screens of today, and no press', async () => {
        const w = await world({ at: FROM + 60 });
        w.tamper((op, a) => {
            if (op !== 'look') return a;
            const { early: _, ...look } = a.look as Record<string, unknown>;
            return { look };
        });
        open(w);
        await until(() => title() !== '');
        expect(certain()).toBe(t('gd.wait.draw', { len: fmtDraw(LEN) }));
        expect(around()).toBe(t('gd.wait.auto'));
        expect(press()).toBeNull();
        expect(checkins(w)).toEqual([]);
    }, 30_000);
});

describe('names taken ahead, with a password', () => {
    it('the form first on every open; then the press, and the name stays in on return', async () => {
        const w = await world({ at: FROM + 60, password: 'tet2027' });
        const submit = async (): Promise<void> => {
            await until(() => title() === t('gd.pw.title'));
            type($('#gd-pw') as HTMLInputElement, 'tet2027');
            $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        };
        open(w);
        await submit();
        await until(() => press() !== null, 30_000);
        await checkIn();
        expect(Object.keys(checkins(w)[0]!).sort()).toEqual(['checkin', 'kProof', 'lid', 'pwProof', 'seat']);
        reload(w);
        await submit();
        await until(() => $('.ck-in') !== null, 30_000);
        expect(checkins(w).length).toBe(1);
        const all = JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
        expect(all.toLowerCase()).not.toContain('tet2027');
    }, 90_000);
});

describe('the calendar file', () => {
    it('is made on the page: the span in UTC, an alarm, the page\'s language, a UID by chance; no link, no address, and nothing sent', async () => {
        const made: Blob[] = [];
        vi.spyOn(URL, 'createObjectURL').mockImplementation(b => {
            made.push(b as Blob);
            return 'blob:x';
        });
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const fetched = vi.fn();
        vi.stubGlobal('fetch', fetched);
        const w = await world({ at: FROM + 60 });
        await atPress(w);
        await checkIn();
        const calls = w.guard.calls.length;
        $<HTMLButtonElement>('.ck-ics')!.click();
        $<HTMLButtonElement>('.ck-ics')!.click();
        await flush();
        expect(made.length).toBe(2);
        expect(made[0]!.type).toBe('text/calendar;charset=utf-8');
        const [one, two] = await Promise.all(made.map(b => b.text()));
        const b = back();
        const utc = (s: number): string => new Date(s * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        expect(one).toContain(`\r\nDTSTART:${utc(b.fromSec)}\r\n`);
        expect(one).toContain(`\r\nDTEND:${utc(b.toSec)}\r\n`);
        expect(one).toContain('\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:PT0S\r\n');
        // Lines unfolded, and the words as a calendar line writes them.
        const said = t('gd.ck.ics.what').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,');
        expect(one.replace(/\r\n /g, '')).toContain(`\r\nSUMMARY;LANGUAGE=${localeOf(getLang())}:${said}\r\n`);
        expect(one.endsWith('END:VCALENDAR\r\n')).toBe(true);
        const uid = (s: string): string => /\r\nUID:([0-9a-f]{32})\r\n/.exec(s)![1]!;
        expect(uid(one)).not.toBe(uid(two));
        expect(one.toLowerCase()).not.toMatch(/http|url|egift\.cash|#/);
        expect(one).not.toContain(w.lid);
        expect(one).not.toContain(localStorage.getItem('gift.seat')!);
        expect(w.guard.calls.length).toBe(calls);
        expect(fetched).not.toHaveBeenCalled();
    }, 30_000);

    it('folds long lines at 75 bytes without cutting a character, and writes out what a calendar line cannot hold', () => {
        // Words of a language written with marks above and below its letters, and what a calendar line writes out.
        const what = `${VI['gd.ck.ics.what']}; ${VI['gd.ck.soon.label']}, \\ `.repeat(2);
        const ics = icsOf({ from: T, to: T + 900, what, lang: 'vi-VN', uid: 'a'.repeat(32), now: T - 60 });
        const enc = new TextEncoder();
        for (const line of ics.split('\r\n')) expect(enc.encode(line).length).toBeLessThanOrEqual(75);
        const summary = ics.split('\r\n').reduce<string[]>((acc, l) => (l.startsWith(' ') ? [...acc.slice(0, -1), acc.at(-1)! + l.slice(1)] : [...acc, l]), []).find(l => l.startsWith('SUMMARY'))!;
        expect(summary).toBe('SUMMARY;LANGUAGE=vi-VN:' + what.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,'));
    });
});

describe('names taken ahead, in every language', () => {
    it('the press, the line with the check and the note say their times in every language, with no blank left', async () => {
        const w = await world({ at: FROM + 60 });
        await atPress(w);
        await checkIn();
        const b = back();
        for (const lang of ALL_LANGS) {
            setLang(lang);
            await until(() => $('.ck-in') !== null && ($('.ck-in .ck-wide')!.textContent ?? '') === t('gd.ck.in', { from: back().from, to: back().to }));
            const said = $('.ck-in')!.textContent ?? '';
            expect(said, lang).not.toMatch(/[{}]/);
            expect(said, lang).toContain(fmtClock(b.toSec));
            expect(around(), lang).toBe(t('gd.ck.only'));
            expect($('.ck-ics')!.textContent, lang).toBe(t('gd.ck.ics') + t('gd.ck.ics.sr'));
        }
        setLang('en');
    }, 60_000);

    it('at the narrowest, the line with the check says the browser, and the note under the warning goes', () => {
        const css = readFileSync(join(process.cwd(), 'src/styles/guardwait.css'), 'utf8');
        expect(css).toMatch(/\.ck-narrow \{ display: none; \}/);
        expect(css).toMatch(/@media \(max-width: 359px\) \{\s*\.ck-wide \{ display: none; \}\s*\.ck-narrow \{ display: inline; \}/);
        expect(css).toMatch(/\.ck-range \{ white-space: nowrap; \}/);
    });
});
