/**
 * Another gift for one who has had one: a guarded link in rounds whose giver chose a share for each round, or that
 * what is left once they are over is free for all (`guardReceiver.ts`). As in `guardReceiver.test.ts`, the answers are
 * the guard's own (`server/guard`), on the test's pretend chain.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, deriveKey, encodeLink, formatXec, newSecret, plainPlace, setGuardedLinksForTests } from '../core';
import type { DemoChain } from '../core';
import { guardKeys, makeGuarded } from '../core/guard/gifts';
import { newToWire } from '../core/guard/seal';
import { b64urlEncode } from '../core/link';
import { plainGift } from '../core/testkit';
import { setLang, t } from '../i18n';
import '../i18n/all';
import { destroyCapsules } from './capsule';
import type { GuardOp, GuardSend } from './guardClient';
import { forgetGuarded, setGuardJitterForTests } from './guardReceiver';
import { forgetSeat } from './guardSeat';
import { forgetPackages } from './screens/package';
import { forgetTakes } from './screens/takeHome';
import { boot, buttonByText, fakeGuard, flush, resetPage, type, type Booted, type FakeGuard } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    setGuardJitterForTests(0);
});
afterEach(() => {
    setGuardedLinksForTests(null);
    app?.stop();
    app = null;
    destroyCapsules();
    forgetGuarded();
    vi.restoreAllMocks();
});

const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
const $ = <T extends HTMLElement>(sel: string): T | null => main().querySelector<T>(sel);
const text = (): string => main().textContent ?? '';
const title = (): string => $('.state-title')?.textContent ?? '';
const invited = (): boolean => $('.invite') !== null;
async function until(fn: () => boolean, ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out: ' + text().slice(0, 300));
        await new Promise(r => setTimeout(r, 10));
    }
}
/** The box under a gift that is gone: what it says, what its clock shows, and its press. Null when it is not there. */
const more = (): { says: string; clock: string; go: HTMLButtonElement } | null => {
    const el = $('.guard-more');
    if (el === null || el.closest('[hidden]') !== null) return null;
    return { says: el.querySelector('.guard-more-line > span')!.textContent!, clock: el.querySelector('.guard-held-count')!.textContent!, go: el.querySelector('button')! };
};
/** The way back to the gift this person had. */
const back = (): HTMLButtonElement | null => [...main().querySelectorAll('button')].find(b => b.textContent === t('gd.had.back')) ?? null;

/** A whole minute well ahead of this machine's clock: the guard's clock is set around it by each test. */
const T = (Math.floor(Date.now() / 60_000) + 600) * 60;
/** One gift each minute, unless a test says otherwise. */
const EVERY = 60;
const SATS = (i: number): bigint => BigInt(100_000 + i * 1000);

interface World {
    readonly chain: DemoChain;
    readonly guard: FakeGuard;
    readonly places: readonly string[];
    readonly frag: string;
    clock(sec: number): void;
    other(seat: number, net: string): Promise<Record<string, unknown>>;
    /** The asks the page sent. */
    asks(): Record<string, unknown>[];
    tamper(change: (op: GuardOp, answer: Record<string, unknown>) => unknown): void;
}
async function world(o: { n?: number; k?: number; perNet?: number; windowSec?: number; each?: 'round'; after?: 'free' | 'stop'; seat?: 'any'; at: number }): Promise<World> {
    const chain = createDemoChain();
    const guard = fakeGuard(chain);
    const clock = (sec: number): void => {
        guard.skew = sec - Math.floor(Date.now() / 1000);
    };
    clock(o.at);
    const k = newSecret();
    const m = newSecret();
    const keys = Array.from({ length: o.n ?? 3 }, (_, i) => deriveKey(m, i));
    const places = keys.map(key => plainPlace(key).address);
    const g = await makeGuarded(k, m, undefined, keys, { when: { kind: 'drip', t: T, k: o.k ?? 1, everySec: EVERY }, windowSec: o.windowSec ?? 0, perNet: o.perNet ?? 3, each: o.each, after: o.after, seat: o.seat });
    expect(await guard.send('new', JSON.stringify({ ...newToWire(g.body), rule: g.rule }))).toEqual({ ok: true });
    places.forEach((p, i) => chain.fund(p, SATS(i), { txid: 'ab'.repeat(32), outIdx: i }));
    guard.calls.length = 0;
    const url = encodeLink({ version: 1, secret: k, wrapper: 'signal', many: true, guarded: g.guarded }, location.origin);
    return {
        chain,
        guard,
        places,
        frag: url.slice(url.indexOf('#')),
        clock,
        async other(seat, net) {
            const ks = await guardKeys(k, undefined);
            return (await guard.ask('ask', { lid: b64urlEncode(g.body.lid), kProof: b64urlEncode(ks.kProof), seat: b64urlEncode(new Uint8Array(16).fill(seat)) }, net)) as unknown as Record<string, unknown>;
        },
        asks: () => guard.calls.filter(c => c.op === 'ask').map(c => JSON.parse(c.body) as Record<string, unknown>),
        tamper(change) {
            const send = guard.send;
            const changed: GuardSend = async (op, body) => {
                const a = await send(op, body);
                return a !== null && typeof a === 'object' ? change(op, a as Record<string, unknown>) : a;
            };
            (guard as { send: GuardSend }).send = changed;
        },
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
/** Which gift is on screen, opened: told by its amount. */
async function reveal(w: World): Promise<number> {
    await until(invited);
    await flush();
    $<HTMLButtonElement>('.tap')!.click();
    const at = (): number => w.places.findIndex((_, j) => ($('.amount-block')?.textContent ?? '').includes(formatXec(SATS(j), 'en')));
    await until(() => at() >= 0);
    return at();
}
/** Open the gift on screen and take it home, at the moment `at` of the guard's clock if it is named. Which one it was. */
async function takeHome(w: World, at?: number): Promise<number> {
    const i = await reveal(w);
    if (at !== undefined) w.clock(at);
    buttonByText(main(), t('pkg.take')).click();
    await flush();
    type($('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
    buttonByText($('.panel-take')!, t('take.go')).click();
    let kind = '';
    await until(() => (void w.chain.read(w.places[i]!).then(st => (kind = st.kind)), kind === 'taken'));
    await flush(30);
    return i;
}
/** Whether the page asked for another gift in the stead of gift i, how often. */
const askedMore = (w: World): unknown[] => w.asks().filter(b => 'more' in b).map(b => b.more);

describe('a share for each round', () => {
    it('taken home: a clock to the next round under it; the press goes to wait, and at the round the page is handed another by itself', async () => {
        const w = await world({ each: 'round', at: T + 5 });
        open(w);
        const i = await takeHome(w, T + EVERY - 8);
        // The guard's clock was moved on: the box runs by it once it has looked.
        await until(() => /^00:0\d$/.test(more()?.clock ?? ''));
        expect(more()!.says).toBe(t('gd.more.round', { n: 2, total: 3 }));
        expect(text()).toContain(t('gd.more.round.note'));
        expect(more()!.go.textContent).toBe(t('gd.more.round.go'));
        // It only waits: it is not the thing to do on this screen.
        expect(more()!.go.classList.contains('btn-primary')).toBe(false);
        // Nothing was asked for it: the box is worked out from the rule.
        expect(askedMore(w)).toEqual([]);
        // The link stays in the address bar: it may hand this person another gift.
        expect(location.hash).toBe(w.frag);
        more()!.go.click();
        expect(title()).toBe(t('gd.had.title'));
        expect(location.hash).toBe(w.frag);
        expect($('.timed-label')!.textContent).toBe(t('gd.had.label'));
        expect($('.timed-count')!.textContent).toMatch(/^00:\d\d$/);
        expect($('.timed-certain')!.textContent).toBe(t('gd.had.auto'));
        expect($('.timed-around')!.textContent).toBe(t('gd.had.note'));
        expect(text()).toContain(t('pkg.empty.scam'));
        expect($('.rounds')).not.toBeNull();
        expect(back()).not.toBeNull();
        // At the round, the page asks; told that it may have another, it asks for that, naming the one it had.
        await until(invited, 30_000);
        expect(askedMore(w)).toEqual([i]);
        expect(await reveal(w)).not.toBe(i);
    }, 60_000);

    it('back from the wait to the gift they had, and it stays; the box is there to go on', async () => {
        const w = await world({ each: 'round', at: T + 5 });
        open(w);
        await takeHome(w);
        await until(() => more() !== null);
        more()!.go.click();
        expect(title()).toBe(t('gd.had.title'));
        back()!.click();
        await until(() => more() !== null);
        expect(title()).toBe('');
        expect(invited()).toBe(false);
        await flush(40);
        expect(more()).not.toBeNull();
        more()!.go.click();
        expect(title()).toBe(t('gd.had.title'));
    }, 60_000);

    it('back to the gift they had while the guard is looked at: it stays, whatever the guard says', async () => {
        for (const answer of ['as it is', 'no answer'] as const) {
            const w = await world({ each: 'round', at: T + 5 });
            let slow = false;
            let let_go = (): void => {};
            const send = w.guard.send;
            (w.guard as { send: GuardSend }).send = async (op, body) => {
                if (op === 'look' && slow) {
                    await new Promise<void>(r => (let_go = r));
                    if (answer === 'no answer') throw new Error('offline');
                }
                return send(op, body);
            };
            open(w);
            await takeHome(w);
            await until(() => more() !== null);
            more()!.go.click();
            slow = true;
            const asks = w.asks().length;
            document.dispatchEvent(new Event('visibilitychange'));
            await flush(10);
            back()!.click();
            slow = false;
            let_go();
            await flush(60);
            await until(() => more() !== null);
            expect(title()).toBe('');
            expect(w.asks().length).toBe(asks);
            app!.stop();
            app = null;
            destroyCapsules();
            forgetGuarded();
            forgetPackages();
            forgetTakes();
            resetPage('en');
            setGuardedLinksForTests(true);
            setGuardJitterForTests(0);
        }
    }, 60_000);

    it('loaded again in the same round: the screen that waits, with the way back', async () => {
        const w = await world({ each: 'round', at: T + 5 });
        open(w);
        await takeHome(w);
        // The guard reads a place afresh once its last reading is old.
        w.clock(T + 30);
        reload(w);
        await until(() => title() === t('gd.had.title'));
        expect($('.timed-count')!.textContent).toMatch(/^00:\d\d$/);
        expect(askedMore(w)).toEqual([]);
        back()!.click();
        await until(() => more() !== null);
        await flush(40);
        // They went back to look: the page leaves it on screen.
        expect(title()).not.toBe(t('gd.had.title'));
        expect(more()!.says).toBe(t('gd.more.round', { n: 2, total: 3 }));
    }, 60_000);

    it('loaded again in a later round: the page asks by itself, and another gift comes', async () => {
        const w = await world({ each: 'round', at: T + 5 });
        open(w);
        const i = await takeHome(w);
        w.clock(T + EVERY + 5);
        reload(w);
        await until(invited);
        expect(askedMore(w)).toEqual([i]);
        expect(await reveal(w)).not.toBe(i);
    }, 60_000);

    it('in the last round nothing more is to come, and nothing is offered', async () => {
        const w = await world({ each: 'round', at: T + 2 * EVERY + 5 });
        open(w);
        await takeHome(w);
        await flush(60);
        expect(more()).toBeNull();
        w.clock(T + 2 * EVERY + 40);
        reload(w);
        await until(() => w.asks().length >= 2 && $('.loading') === null);
        await flush(40);
        expect(title()).not.toBe(t('gd.had.title'));
        expect(back()).toBeNull();
        expect(askedMore(w)).toEqual([]);
    }, 60_000);

    it('taken by somebody else while they looked: that is said, with the box under it', async () => {
        const w = await world({ each: 'round', at: T + 5 });
        open(w);
        const i = await reveal(w);
        w.chain.steal(w.places[i]!);
        await until(() => more() !== null);
        expect(more()!.says).toBe(t('gd.more.round', { n: 2, total: 3 }));
        expect(title()).not.toBe(t('gd.had.title'));
    }, 60_000);

    it('drawn again in another language while it waits, the page stays on the wait', async () => {
        const w = await world({ each: 'round', at: T + 25 });
        open(w);
        await takeHome(w);
        await until(() => more() !== null);
        w.clock(T + 46);
        more()!.go.click();
        setLang('vi');
        await until(() => title() === t('gd.had.title'));
        expect(location.hash).toBe(w.frag);
        setLang('en');
    }, 60_000);
});

describe('what is left is free for all', () => {
    it('before that time, a clock to it; a link that counts over the whole link says so on the screen that waits', async () => {
        const w = await world({ n: 4, k: 2, after: 'free', at: T + EVERY + 5 });
        open(w);
        await takeHome(w);
        await until(() => more() !== null);
        expect(more()!.says).toBe(t('gd.more.free.label'));
        expect(text()).toContain(t('gd.more.free.note'));
        expect(more()!.go.textContent).toBe(t('gd.more.free.go'));
        more()!.go.click();
        expect(title()).toBe(t('gd.had.title.link'));
        expect($('.timed-label')!.textContent).toBe(t('gd.more.free.label'));
        // No round brings what is waited for: none is named.
        expect(text()).not.toContain(t('gd.rounds.each', { k: 2 }));
    }, 60_000);

    it('in that time, a press right after the gift went home: another at once, with one ask', async () => {
        const w = await world({ n: 3, perNet: 1, after: 'free', at: T + 3 * EVERY + 5 });
        open(w);
        const i = await takeHome(w);
        await until(() => more() !== null);
        const before = w.asks().length;
        more()!.go.click();
        await until(invited);
        expect(w.asks().slice(before).map(b => b.more)).toEqual([i]);
        expect(await reveal(w)).not.toBe(i);
    }, 60_000);

    it('in that time: how many are left and the press, gift after gift, until none is', async () => {
        const w = await world({ n: 3, perNet: 1, after: 'free', at: T + 3 * EVERY + 5 });
        open(w);
        let now = T + 3 * EVERY + 5;
        // Each is taken home half a minute after it was handed over.
        const seen = [await takeHome(w, (now += 30))];
        for (const n of [2, 1]) {
            await until(() => more()?.says === (n === 1 ? t('gd.more.left.one') : t('gd.more.left', { n })));
            expect(more()!.clock).toBe('');
            expect(text()).toContain(t('gd.more.now'));
            expect(more()!.go.textContent).toBe(t('gd.more.next'));
            expect(more()!.go.classList.contains('btn-primary')).toBe(true);
            more()!.go.click();
            const i = await takeHome(w, (now += 30));
            expect(seen).not.toContain(i);
            seen.push(i);
        }
        // All three are home: nothing is offered any more.
        await until(() => more() === null);
        await flush(60);
        expect(more()).toBeNull();
        // Each was asked for by the one before it.
        expect(askedMore(w)).toEqual(seen.slice(0, 2));
    }, 90_000);
});

describe('what the guard says about it', () => {
    it('still reading the gift as there: asked again quietly, a few times, then back to the gift', async () => {
        const w = await world({ each: 'round', at: T + 5 });
        open(w);
        const i = await takeHome(w);
        w.clock(T + EVERY + 5);
        // The guard itself is asked for a gift that is gone; the road says that gift is still there.
        const send = w.guard.send;
        (w.guard as { send: GuardSend }).send = async (op, body) => {
            const b = JSON.parse(body) as Record<string, unknown>;
            if (op !== 'ask' || !('more' in b)) return send(op, body);
            w.guard.calls.push({ op, body });
            const plain = { ...b };
            delete plain.more;
            const { gone, more: at, held, ...there } = (await w.guard.ask('ask', plain, 'page')) as unknown as Record<string, unknown>;
            void [gone, at, held];
            return { ...there, held: Math.floor(Date.now() / 1000) + w.guard.skew + 60 };
        };
        reload(w);
        await until(() => askedMore(w).length >= 5, 20_000);
        expect(new Set(askedMore(w))).toEqual(new Set([i]));
        // Back at the gift they had, which the page itself reads as taken.
        await until(() => more() !== null);
        expect(invited()).toBe(false);
        await flush(60);
        expect(askedMore(w).length).toBe(5);
    }, 60_000);

    it('one that offers nothing (an older one): the gift they had, no box, no wait, and the new question is never sent', async () => {
        const w = await world({ each: 'round', after: 'free', at: T + 5 });
        w.tamper((op, a) => {
            if (op === 'look') {
                const look = { ...(a.look as Record<string, unknown>) };
                delete look.each;
                delete look.after;
                return { look };
            }
            const b = { ...a };
            delete b.more;
            return b;
        });
        open(w);
        await takeHome(w);
        await flush(60);
        expect(more()).toBeNull();
        w.clock(T + EVERY + 5);
        const asks = w.asks().length;
        reload(w);
        await until(() => w.asks().length > asks && $('.loading') === null);
        await flush(60);
        expect(invited()).toBe(false);
        expect(more()).toBeNull();
        expect(back()).toBeNull();
        expect(askedMore(w)).toEqual([]);
    }, 60_000);

    it('a link whose giver made neither choice is as it ever was', async () => {
        const w = await world({ at: T + 5 });
        open(w);
        await takeHome(w);
        await flush(60);
        expect(more()).toBeNull();
        w.clock(T + 3 * EVERY);
        const asks = w.asks().length;
        reload(w);
        await until(() => w.asks().length > asks && $('.loading') === null);
        await flush(60);
        expect([invited(), more(), back()]).toEqual([false, null, null]);
        expect(askedMore(w)).toEqual([]);
    }, 60_000);

    it('this network has had its share of the round: said so, with when it may have more, and the page asks then', async () => {
        const w = await world({ n: 4, k: 2, perNet: 1, each: 'round', at: T + EVERY - 8 });
        // The page's network: somebody else there was handed its one.
        const net = 'here';
        const ask = w.guard.ask.bind(w.guard);
        expect((await w.other(1, net)).gift).toBeDefined();
        (w.guard as { send: GuardSend }).send = async (op, body) => {
            w.guard.calls.push({ op, body });
            return ask(op, JSON.parse(body), net);
        };
        open(w);
        await until(() => title() === t('gd.net.title'));
        expect(text()).toContain(t('gd.net.body.round', { n: 1 }));
        expect(text()).toContain(t('gd.net.then'));
        expect(text()).toContain(t('gd.net.try'));
        expect($('.timed-count')!.textContent).toMatch(/^00:\d\d$/);
        expect(back()).toBeNull();
        await until(invited, 30_000);
    }, 60_000);
});

describe('no limit per browser', () => {
    it('taken home: the next gift with a press, and loaded again, the page asks for it by itself', async () => {
        const w = await world({ n: 4, k: 4, perNet: 3, seat: 'any', at: T + 5 });
        open(w);
        const first = await takeHome(w);
        await until(() => more() !== null);
        expect(more()!.says).toBe(t('gd.seat.more'));
        expect(more()!.go.textContent).toBe(t('gd.more.next'));
        more()!.go.click();
        await until(invited);
        expect(askedMore(w)).toEqual([first]);
        const second = await takeHome(w);
        expect(second).not.toBe(first);
        // A while later, when the guard reads the chain afresh.
        w.clock(T + 600);
        reload(w);
        await until(invited);
        expect(askedMore(w)).toEqual([first, second]);
        expect([first, second]).not.toContain(await reveal(w));
    }, 90_000);
});

describe('the last round, with nothing after it', () => {
    /** The box under a gift that is gone, hidden or not. */
    const boxShown = (): boolean => $('.guard-more') !== null && $('.guard-more')!.closest('[hidden]') === null;

    it('each round, a gift taken home in the last round: no box, though gifts are left', async () => {
        const w = await world({ n: 4, k: 2, each: 'round', at: T + EVERY + 5 });
        open(w);
        await takeHome(w);
        // Opened again a little later in the same round: the gift taken, and under it what may come.
        w.clock(T + EVERY + 40);
        reload(w);
        await until(() => text().includes(t('pkg.taken')) && $('.guard-more') !== null);
        await flush(80);
        expect(boxShown()).toBe(false);
        expect(askedMore(w)).toEqual([]);
    }, 60_000);

    it('each round with a stop: the box says nothing more comes after the last round, with no press', async () => {
        const w = await world({ n: 4, k: 2, each: 'round', after: 'stop', at: T + EVERY + 5 });
        open(w);
        await takeHome(w);
        await until(() => boxShown() && ($('.guard-more')!.textContent ?? '').includes(t('gd.rounds.stop')));
        expect($('.guard-more button')!.hidden).toBe(true);
    }, 60_000);
});

describe('no limit per browser, once the network has had its number', () => {
    it('loaded again after the last gift its network may have: no press', async () => {
        const w = await world({ n: 4, k: 4, perNet: 2, seat: 'any', at: T + 5 });
        open(w);
        const first = await takeHome(w);
        await until(() => more() !== null);
        more()!.go.click();
        await until(invited);
        await takeHome(w);
        w.clock(T + 600);
        reload(w);
        await until(() => $('.guard-more') !== null);
        await flush(80);
        expect(more()).toBeNull();
        expect(askedMore(w)).toEqual([first]);
    }, 90_000);

    it('in rounds, loaded again after this round\'s share: a wait for the next round, not a press', async () => {
        const w = await world({ n: 8, k: 4, perNet: 2, each: 'round', seat: 'any', at: T + 5 });
        open(w);
        await takeHome(w);
        await until(() => more() !== null);
        expect(more()!.says).toBe(t('gd.more.on', { n: 1, total: 2 }));
        more()!.go.click();
        await until(invited);
        await takeHome(w);
        w.clock(T + 30);
        reload(w);
        await until(() => title() === t('gd.net.title'));
        back()!.click();
        await until(() => more() !== null);
        expect(more()!.says).toBe(t('gd.more.round', { n: 2, total: 2 }));
    }, 90_000);
});

describe('stopped after the rounds', () => {
    it('one who comes after the stop is told the link stopped, and that the rest stays with the sender', async () => {
        const w = await world({ n: 3, after: 'stop', at: T + 3 * EVERY + 5 });
        open(w);
        await until(() => title() === t('gd.stop.title'));
        expect(text()).toContain(t('gd.stop.body'));
        expect(invited()).toBe(false);
    }, 60_000);

    it('one who may have more is told, once it stopped, that nothing more comes, with no press', async () => {
        const w = await world({ n: 3, perNet: 1, each: 'round', after: 'stop', at: T + 3 * EVERY - 30 });
        open(w);
        await takeHome(w, T + 3 * EVERY + 5);
        await until(() => $('.guard-more') !== null && $('.guard-more')!.closest('[hidden]') === null && ($('.guard-more')!.textContent ?? '').includes(t('gd.stop.had')));
        expect($('.guard-more button')!.hidden).toBe(true);
        expect(askedMore(w)).toEqual([]);
    }, 60_000);
});
