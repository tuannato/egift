/**
 * The page of a guarded link asks again by itself when the guard is busy or cannot be reached (`guardReceiver.ts`,
 * `tryAgain`). As in `guardReceiver.test.ts`, the answers are the guard's own (`server/guard`), on the test's pretend
 * chain; the road to it is the test's, and so is the time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, deriveKey, encodeLink, newSecret, plainPlace, setGuardedLinksForTests } from '../core';
import { makeGuarded } from '../core/guard/gifts';
import type { RuleWhen } from '../core/guard/rule';
import { newToWire } from '../core/guard/seal';
import { setLang, t, tables_forTest } from '../i18n';
import '../i18n/all';
import { destroyCapsules } from './capsule';
import type { GuardOp, GuardSend } from './guardClient';
import { forgetGuarded, setGuardJitterForTests } from './guardReceiver';
import { forgetPackages } from './screens/package';
import { boot, buttonByText, fakeGuard, resetPage, type, type Booted } from './testkit';

const realTimeout = globalThis.setTimeout;
/** Lets what waits for nothing but the machine (a cipher, a promise) come to its end; the test's clock stands still. */
async function breathe(n = 6): Promise<void> {
    for (let i = 0; i < n; i++) await new Promise(r => realTimeout(r, 1));
}
async function until(fn: () => boolean): Promise<void> {
    for (let i = 0; i < 3000; i++) {
        if (fn()) return;
        await breathe(2);
    }
    throw new Error('never came: ' + text().slice(0, 300));
}

/** What becomes of a request: the guard's own answer, none, none until the page gives up, busy, or held until the test lets it go (and lost then, if the road is down by that time). */
type Road = 'up' | 'down' | 'hang' | 'busy' | 'held';
let app: Booted | null = null;
let road: Road | ((op: GuardOp) => Road) = 'up';
let letGo: () => void = () => {};
/** Every request of the page: what it was, when by the test's clock (milliseconds), and its body. */
let log: { op: GuardOp; at: number; body: Record<string, unknown> }[] = [];

/** The gift the page was handed last. */
let handed = -1;

beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    setGuardJitterForTests(0, 0);
    road = 'up';
    log = [];
});
afterEach(() => {
    setGuardedLinksForTests(null);
    app?.stop();
    app = null;
    destroyCapsules();
    forgetGuarded();
    vi.useRealTimers();
    vi.restoreAllMocks();
    show('visible');
});

const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
const $ = <E extends HTMLElement>(sel: string): E | null => main().querySelector<E>(sel);
const text = (): string => main().textContent ?? '';
const title = (): string => $('.state-title')?.textContent ?? '';
const invited = (): boolean => $('.invite') !== null;
/** The line of a page that is asking; empty on any other screen. */
const loading = (): string => $('.loading')?.textContent ?? '';
/** Of the screen that says the guard could not be asked: the sentence under its title; empty on any other screen. */
const down = (): string => (title() === t('gd.down.title') ? $('.state-next')!.textContent! : '');
const dim = (): boolean => $('.plate--dim') !== null;
const figure = (): string => $('.timed-count')?.textContent ?? '';
/** What a screen that counts down says, all but its figure. */
function around(): string {
    const copy = main().cloneNode(true) as HTMLElement;
    copy.querySelector('.timed-count')!.remove();
    return copy.textContent ?? '';
}
const press = (): void => buttonByText(main(), t('common.retry')).click();
function show(state: 'visible' | 'hidden'): void {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
}
function comeBack(): void {
    show('hidden');
    show('visible');
}
const online = (): void => void window.dispatchEvent(new Event('online'));
const asks = (): typeof log => log.filter(x => x.op === 'ask');

/** The test's clock when the page is opened, in seconds: the guard's clock too. */
let t0 = 0;
/** Seconds since the page was opened. */
const sec = (): number => Math.round(Date.now() / 1000) - t0;
/** The seconds at which the page asked, a look and the ask that follows it being one; from the `from`th request on. */
const times = (from = 0): number[] => [...new Set(log.slice(from).map(x => Math.round(x.at / 1000) - t0))];
/** The test's clock moves on, a second at a time. */
async function pass(seconds: number): Promise<void> {
    for (let i = 0; i < seconds; i++) {
        const n = log.length;
        await vi.advanceTimersByTimeAsync(1000);
        if (log.length > n) await breathe();
    }
}
/** The same, all at once: for a stretch in which nothing is asked. */
async function idle(seconds: number): Promise<void> {
    const n = log.length;
    vi.advanceTimersByTime(seconds * 1000);
    await breathe();
    expect(log.length).toBe(n);
}

interface Rule {
    /** The moment of the link, in seconds after the page is opened; none: its gifts are there at once. */
    readonly in?: number;
    readonly when?: (t0: number) => RuleWhen;
    readonly windowSec?: number;
    readonly password?: string;
    readonly perNet?: number;
    readonly each?: 'round';
}
/** A guarded link of three gifts, all paid for, left with its guard. The test's clock stands from here on. */
async function world(o: Rule = {}): Promise<{ open(): void; frag: string; answer(change: (op: GuardOp) => unknown): void; take(i: number): void; guard: ReturnType<typeof fakeGuard> }> {
    const chain = createDemoChain();
    const guard = fakeGuard(chain);
    const k = newSecret();
    const m = newSecret();
    const keys = [0, 1, 2].map(i => deriveKey(m, i));
    t0 = (Math.floor(Date.now() / 60_000) + 1) * 60; // A link's time is a whole minute.
    const when: RuleWhen = o.when?.(t0) ?? (o.in === undefined ? { kind: 'now' } : { kind: 'at', t: t0 + o.in });
    const g = await makeGuarded(k, m, o.password, keys, { when, windowSec: o.windowSec ?? 0, perNet: o.perNet ?? 3, each: o.each });
    expect(await guard.send('new', JSON.stringify({ ...newToWire(g.body), rule: g.rule }))).toEqual({ ok: true });
    keys.forEach((key, i) => chain.fund(plainPlace(key).address, 100_000n, { txid: 'ab'.repeat(32), outIdx: i }));
    const real = guard.send;
    let forced: (op: GuardOp) => unknown = () => undefined;
    const send: GuardSend = async (op, body) => {
        log.push({ op, at: Date.now(), body: JSON.parse(body) as Record<string, unknown> });
        const r = typeof road === 'function' ? road(op) : road;
        if (r === 'hang') await new Promise(x => setTimeout(x, 15_000));
        if (r === 'down' || r === 'hang') throw new Error('not reached');
        if (r === 'busy') return { refused: 'busy' };
        if (r === 'held') {
            await new Promise<void>(x => (letGo = x));
            if (road === 'down') throw new Error('not reached');
        }
        const a = forced(op) ?? (await real(op, body));
        const gift = (a as { gift?: { i: number } }).gift;
        if (gift !== undefined) handed = gift.i;
        return a;
    };
    (guard as { send: GuardSend }).send = send;
    const url = encodeLink({ version: 1, secret: k, wrapper: 'signal', many: true, guarded: g.guarded }, location.origin);
    const frag = url.slice(url.indexOf('#'));
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], now: t0 * 1000 });
    return {
        frag,
        guard,
        take: i => chain.steal(plainPlace(keys[i]!).address),
        answer(change) {
            forced = change;
        },
        open() {
            history.replaceState(null, '', '/' + frag);
            app = boot(chain, { stay: true, guard });
        },
    };
}
/** The page opened at a link whose time is `s` seconds off, and waiting for it. */
async function waiting(s: number, o: Rule = {}): Promise<Awaited<ReturnType<typeof world>>> {
    const w = await world({ in: s, ...o });
    w.open();
    await until(() => figure() !== '');
    return w;
}

/** The seconds after the first failure at which the page tries again, to the last. */
const STEPS = ((): number[] => {
    const out: number[] = [];
    let at = 0;
    for (const w of [2, 4, 8, 16, ...Array<number>(16).fill(30), ...Array<number>(60).fill(60)]) out.push((at += w));
    return out;
})();

describe('a guard that cannot be reached', () => {
    it('is asked again after 2, 4, 8, 16 and then every 30 seconds, twenty times; sixty times once a minute; then no more', async () => {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        expect(loading()).toBe(t('gd.load'));
        await pass(1);
        expect(loading()).toBe(t('gd.load'));
        await pass(1);
        // The second in vain: said, and that the page goes on.
        expect(down()).toBe(t('gd.down.again'));
        expect(buttonByText(main(), t('common.retry'))).not.toBeNull();
        expect(text()).toContain(t('pkg.empty.scam'));
        const screen = $('.state-title');
        await pass(STEPS.at(-1)! - 3);
        // The tries after it left that very screen as it was.
        expect($('.state-title')).toBe(screen);
        expect(down()).toBe(t('gd.down.again'));
        await pass(1);
        expect(times()).toEqual([0, ...STEPS]);
        expect(log.length).toBe(81);
        expect(down()).toBe(t('gd.down.body'));
        await idle(24 * 3600);
        expect(down()).toBe(t('gd.down.body'));
    }, 120_000);

    it('a moment later by chance each time, so that not all ask at once', async () => {
        road = 'down';
        const w = await world();
        forgetGuarded();
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        w.open();
        await breathe();
        await pass(40);
        // Up to two seconds, and up to half as long again as the step.
        expect(times()).toEqual([0, 3, 8, 18, 38]);
    }, 30_000);

    it('the longer waits leave the moment alone too', async () => {
        for (const chance of [0.1, 0.5, 0.99]) {
            vi.useRealTimers();
            log = [];
            road = 'up';
            const w = await world({ in: 300 });
            forgetGuarded();
            const random = vi.spyOn(Math, 'random').mockReturnValue(chance);
            w.open();
            await until(() => figure() !== '');
            road = 'down';
            comeBack();
            await pass(299);
            const tries = times(2);
            expect(tries.length).toBeGreaterThan(6);
            expect(tries.at(-1), String(chance)).toBeLessThanOrEqual(285);
            road = 'up';
            const from = log.length;
            await pass(3);
            await until(invited);
            expect(times(from)).toEqual([Math.round(300 + 2 * chance)]);
            random.mockRestore();
            app!.stop();
            document.body.replaceChildren();
        }
    }, 60_000);

    it('reached again, the gift is there, and nothing more is asked', async () => {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        await pass(10);
        expect(down()).toBe(t('gd.down.again'));
        road = 'up';
        await pass(4);
        await until(invited);
        expect(asks().length).toBe(1);
        const n = log.length;
        comeBack();
        online();
        await pass(120);
        expect(log.length).toBe(n);
    }, 30_000);

    it('a request that brings no answer for ten seconds: said before it has ended, and its answer is still taken', async () => {
        road = 'held';
        const w = await world();
        w.open();
        await breathe();
        await pass(9);
        expect(loading()).toBe(t('gd.load'));
        await pass(1);
        expect(down()).toBe(t('gd.down.again'));
        expect(log.length).toBe(1);
        road = 'up';
        letGo();
        await until(invited);
    }, 30_000);
});

describe('a busy guard', () => {
    it('is counted with one that cannot be reached: one row of tries, and the busy words until the second sort of failure', async () => {
        let n = 0;
        road = () => (['busy', 'busy', 'down', 'busy', 'down'] as const)[n++ % 5]!;
        const w = await world();
        w.open();
        await breathe();
        expect(loading()).toBe(t('gd.busy'));
        await pass(2);
        expect(loading()).toBe(t('gd.busy'));
        await pass(4);
        expect(down()).toBe(t('gd.down.again'));
        await pass(8);
        expect(down()).toBe(t('gd.down.again'));
        await pass(50);
        expect(times()).toEqual([0, ...STEPS.slice(0, 5)]);
    }, 30_000);

    it('busy to the end: the page stops as it does for the other, with a way to go on', async () => {
        road = 'busy';
        const w = await world();
        w.open();
        await breathe();
        await pass(STEPS.at(-1)! - 1);
        expect(loading()).toBe(t('gd.busy'));
        await pass(1);
        expect(down()).toBe(t('gd.down.body'));
        expect(times()).toEqual([0, ...STEPS]);
        await idle(24 * 3600);
        road = 'up';
        press();
        await until(invited);
    }, 120_000);

    it('one whose look is answered and whose ask is not is counted all the same', async () => {
        road = op => (op === 'ask' ? 'busy' : 'up');
        const w = await world();
        w.open();
        await until(() => loading() === t('gd.busy'));
        await pass(62);
        expect(asks().map(x => Math.round(x.at / 1000) - t0)).toEqual([0, ...STEPS.slice(0, 5)]);
        // The look was made once.
        expect(log.filter(x => x.op === 'look').length).toBe(1);
    }, 30_000);

    it('an answer sets the count back to nought', async () => {
        await waiting(3000);
        const said = around();
        road = 'down';
        comeBack();
        await pass(20);
        expect(times(2)).toEqual([0, 2, 6, 14]);
        road = 'up';
        await pass(15);
        // Answered at 30: the countdown as before. The next failure starts from two seconds.
        expect(sec()).toBe(35);
        // (The page asks here because the device slept: no press, and no coming back, which set it back too.)
        road = 'down';
        const n = log.length;
        vi.setSystemTime(Date.now() + 5000);
        await pass(8);
        expect(times(n)).toEqual([41, 43, 47]);
        expect(around()).toBe(said);
    }, 30_000);

    it('a refusal sets it back too', async () => {
        road = 'down';
        const w = await world();
        w.answer(op => (op === 'ask' ? { refused: 'network', until: t0 + 600 } : undefined));
        w.open();
        await breathe();
        await pass(10);
        road = 'up';
        await pass(10);
        await until(() => title() === t('gd.net.title'));
        expect(times()).toEqual([0, 2, 6, 14]);
        road = 'down';
        const n = log.length;
        vi.setSystemTime(Date.now() + 5000);
        await pass(8);
        expect(times(n)).toEqual([26, 28, 32]);
    }, 30_000);
});

describe('a device that slept', () => {
    /** The device sleeps: its clock goes on and the page's own timer does not. */
    const sleep = (seconds: number): void => void vi.setSystemTime(Date.now() + seconds * 1000);

    it('past the moment, and wakes off line: no countdown that is behind, the page is asking, and goes on to the gift', async () => {
        await waiting(600);
        road = 'down';
        sleep(700);
        await pass(1);
        expect(loading()).toBe(t('gd.load'));
        await pass(2);
        expect(down()).toBe(t('gd.down.again'));
        road = 'up';
        await pass(4);
        await until(invited);
    }, 30_000);

    it('before the moment, and wakes off line: the time left is right, and the ask is made when it has come', async () => {
        await waiting(600);
        road = 'down';
        sleep(300);
        await pass(10);
        expect(figure()).toBe('04:50');
        await pass(280);
        road = 'up';
        const from = log.length;
        await pass(10);
        await until(invited);
        expect(times(from)).toEqual([600]);
    }, 30_000);

    it('a clock that was set back changes nothing', async () => {
        await waiting(600);
        road = 'down';
        sleep(-300);
        await pass(10);
        expect(figure()).toBe('09:50');
    }, 30_000);

    it('with a gift on the screen: "kept no longer" is not said before the guard was looked at, and not at all if it is kept still', async () => {
        const w = await world();
        w.open();
        await until(invited);
        await pass(1);
        const kept = (): boolean => $('.guard-held-box')?.hidden === false;
        expect(kept()).toBe(true);
        road = 'held';
        // Only this device's clock was set forward, an hour.
        sleep(3600);
        w.guard.skew -= 3600;
        await pass(3);
        expect(kept()).toBe(true);
        road = 'up';
        letGo();
        await breathe();
        await pass(3);
        expect(kept()).toBe(true);
        expect(text()).not.toContain(t('gd.held.over'));
        const at = $('.guard-held-count')!.textContent;
        await pass(2);
        expect($('.guard-held-count')!.textContent).not.toBe(at);
    }, 30_000);
});

describe('while a countdown runs', () => {
    it('something that goes wrong on the way leaves it as it is, and its moment too', async () => {
        await waiting(300);
        const screen = $('.state-title');
        vi.spyOn(Math, 'random').mockImplementationOnce(() => {
            throw new Error('anything');
        });
        comeBack();
        await until(() => asks().length === 2);
        await breathe();
        expect(title()).toBe(screen!.textContent);
        expect(figure()).not.toBe('');
        await idle(290);
        const from = log.length;
        await pass(10);
        await until(invited);
        expect(times(from)).toEqual([300]);
    }, 30_000);

    it('it stays, however often the guard gives no answer; at its moment the page asks, and no try stands in the way of it', async () => {
        await waiting(1200);
        const said = around();
        const screen = $('.state-title');
        let n = 0;
        road = () => (n++ % 3 === 0 ? 'busy' : 'down');
        comeBack();
        for (let i = 0; i < 1180; i += 10) {
            await pass(10);
            expect($('.state-title'), `at ${i}`).toBe(screen);
            expect(around()).toBe(said);
        }
        expect(times(2).slice(0, 5)).toEqual([0, 2, 6, 14, 30]);
        // By itself the page begins no try that could still be on its way at the moment.
        comeBack();
        await breathe();
        expect(times().at(-1)).toBe(1180);
        const from = log.length;
        await pass(19);
        expect(log.length).toBe(from + 1);
        expect(times(from)).toEqual([1182]);
        expect($('.state-title')).toBe(screen);
        road = 'up';
        await pass(1);
        await until(invited);
        expect(times(from)).toEqual([1182, 1200]);
    }, 60_000);

    it('off line for two hours, long before the moment: the tries stop, the countdown goes on, and at the moment the page asks', async () => {
        const eight = 8 * 3600;
        await waiting(eight);
        // The look that a wait of many hours takes on its way is set for the sixth hour.
        road = 'down';
        comeBack();
        await pass(STEPS.at(-1)! + 5);
        expect(times(2)).toEqual([0, ...STEPS]);
        await idle(2 * 3600 - sec());
        expect(down()).toBe('');
        expect(figure()).not.toBe('');
        // Back on line, and nothing says so to the page.
        road = 'up';
        const from = log.length;
        vi.advanceTimersByTime((eight - 1 - sec()) * 1000);
        await breathe();
        // Nobody was asked for a gift; at most the guard was looked at.
        expect(log.slice(from).filter(x => x.op === 'ask').length).toBe(0);
        vi.advanceTimersByTime(1000);
        await until(invited);
        expect(asks().at(-1)!.at).toBe((t0 + eight) * 1000);
    }, 120_000);

    it('a look on its way to a moment far off does not bring that moment back once the page was told something else', async () => {
        const w = await waiting(8 * 3600);
        let n = 0;
        road = () => (n++ === 0 ? 'held' : 'up');
        vi.advanceTimersByTime(6 * 3600 * 1000);
        await breathe();
        expect(n).toBe(1);
        w.answer(op => (op === 'ask' ? { none: true } : undefined));
        comeBack();
        await until(() => title() === t('pkg.many.none.short'));
        letGo();
        await breathe();
        await idle(3600);
        // Nor does a try in vain.
        road = 'down';
        buttonByText(main(), t('take.check')).click();
        await pass(5);
        expect(down()).toBe(t('gd.down.again'));
    }, 30_000);

    it('after the tries stopped, a failure at the moment is the first of a new row', async () => {
        await waiting(5040);
        road = 'down';
        comeBack();
        await pass(STEPS.at(-1)! + 5);
        await idle(5040 - sec() - 1);
        const from = log.length;
        await pass(1);
        expect(loading()).toBe(t('gd.load'));
        await pass(15);
        expect(times(from)).toEqual([0, 2, 6, 14].map(x => 5040 + x));
        expect(down()).toBe(t('gd.down.again'));
        road = 'up';
        await pass(16);
        await until(invited);
    }, 120_000);

    it('a network that has had its share: "try again" in vain comes back to its countdown, and the moment is kept', async () => {
        const w = await world();
        w.answer(op => (op === 'ask' ? { refused: 'network', until: t0 + 600 } : undefined));
        w.open();
        await until(() => title() === t('gd.net.title') && figure() !== '');
        road = 'held';
        press();
        expect(loading()).toBe(t('gd.load'));
        // No answer for ten seconds: the countdown, while that request is still on its way; then it is lost.
        await pass(11);
        expect(title()).toBe(t('gd.net.title'));
        road = 'down';
        press();
        expect(loading()).toBe(t('gd.load'));
        letGo();
        await breathe();
        await until(() => title() === t('gd.net.title'));
        expect(figure()).toMatch(/^(10:00|09:\d\d)$/);
        await pass(590 - sec());
        expect(title()).toBe(t('gd.net.title'));
        road = 'up';
        w.answer(() => undefined);
        const from = log.length;
        await pass(20);
        await until(invited);
        expect(times(from)).toEqual([600]);
    }, 60_000);

    it('one who has had a gift and waits for another: the countdown stays, with the way back, and its moment is kept', async () => {
        const w = await world({ when: now => ({ kind: 'drip', t: now, k: 1, everySec: 300 }), each: 'round', perNet: 1 });
        w.open();
        await until(invited);
        // Gone, and the page loaded again: the guard says from when there may be another.
        const had = handed;
        app!.stop();
        document.body.replaceChildren();
        forgetGuarded();
        forgetPackages();
        setGuardJitterForTests(0, 0);
        w.take(had);
        await vi.advanceTimersByTimeAsync(40_000);
        w.open();
        await until(() => title() === t('gd.had.title'));
        road = 'down';
        comeBack();
        await pass(250);
        expect(title()).toBe(t('gd.had.title'));
        expect(figure()).toBe('00:10');
        expect(buttonByText(main(), t('gd.had.back'))).not.toBeNull();
        await pass(12);
        expect(down()).toBe(t('gd.down.again'));
        expect(buttonByText(main(), t('gd.had.back'))).not.toBeNull();
        road = 'up';
        await pass(4);
        await until(invited);
        expect(handed).not.toBe(had);
    }, 60_000);

    it('drawn again in another language: the countdown at once, off line too, and its moment is kept', async () => {
        await waiting(900);
        road = 'down';
        comeBack();
        await pass(100);
        road = 'hang';
        setLang('vi');
        const vi_ = tables_forTest().vi;
        await until(() => text().includes(vi_['gd.wait.auto']));
        expect(figure()).not.toBe('');
        expect(text()).not.toContain(vi_['gd.load']);
        await pass(16);
        road = 'down';
        await pass(684);
        expect(text()).toContain(vi_['gd.wait.auto']);
        road = 'up';
        const from = log.length;
        await pass(100);
        await until(invited);
        // A try that was answered "not yet", and the ask at the moment.
        expect(asks().length).toBe(3);
        expect(times(from).at(-1)).toBe(900);
        setLang('en');
    }, 60_000);
});

describe('when the moment has come', () => {
    it('no answer: "asking", then that it could not be asked, and the page goes on until the gift is there', async () => {
        await waiting(60);
        await pass(59);
        road = 'down';
        const from = log.length;
        await pass(1);
        expect(loading()).toBe(t('gd.load'));
        await pass(1);
        expect(loading()).toBe(t('gd.load'));
        await pass(1);
        expect(down()).toBe(t('gd.down.again'));
        await pass(4);
        road = 'up';
        await pass(8);
        await until(invited);
        expect(times(from)).toEqual([60, 62, 66, 74]);
    }, 30_000);

    it('a request that hangs: no figure that stands at nought, "asking" for ten seconds, then that it could not be asked', async () => {
        await waiting(60);
        road = 'hang';
        await pass(61);
        expect(figure()).toBe('00:00');
        await pass(3);
        expect(loading()).toBe(t('gd.load'));
        await pass(8);
        expect(loading()).toBe(t('gd.load'));
        await pass(2);
        expect(down()).toBe(t('gd.down.again'));
        // The request ends in vain at 75; the next, two seconds later, finds the guard.
        road = 'up';
        await pass(1);
        expect(down()).toBe(t('gd.down.again'));
        await pass(2);
        await until(invited);
    }, 30_000);

    it('an answer that comes soon changes the screen once: "asking" is not shown on the way', async () => {
        await waiting(60);
        const seen = new Set<string>();
        road = () => {
            seen.add(loading());
            return 'up';
        };
        await pass(60);
        await until(invited);
        expect([...seen]).toEqual(['']);
    }, 30_000);

    it('busy at the moment: the busy words, and the page goes on', async () => {
        await waiting(60);
        road = 'busy';
        await pass(70);
        expect(loading()).toBe(t('gd.busy'));
        road = 'up';
        await pass(8);
        await until(invited);
    }, 30_000);

    it('the end of a draw: "reading the result", then that it could not be asked; the page goes on to the gift', async () => {
        await waiting(0, { windowSec: 30 });
        expect(title()).toBe(t('gd.draw.title'));
        road = 'down';
        const from = log.length;
        await pass(30);
        expect(loading()).toBe(t('gd.draw.reading'));
        await pass(2);
        expect(down()).toBe(t('gd.down.again'));
        road = 'up';
        await pass(4);
        await until(invited);
        expect(times(from)).toEqual([30, 32, 36]);
    }, 30_000);

    it('in rounds: each round\'s moment is asked at, whatever happened at the one before', async () => {
        // A gift each minute; the first two are handed to others before this page is answered.
        const w = await world({ when: now => ({ kind: 'drip', t: now, k: 1, everySec: 60 }) });
        let turn = 60;
        w.answer(op => (op === 'ask' && sec() < 120 ? { wait: t0 + turn } : undefined));
        w.open();
        await until(() => title() === t('gd.turn.title'));
        road = 'down';
        await pass(64);
        expect(down()).toBe(t('gd.down.again'));
        road = 'up';
        turn = 120;
        await pass(10);
        expect(title()).toBe(t('gd.turn.title'));
        expect(figure()).toMatch(/^00:4\d$/);
        road = 'down';
        comeBack();
        const from = log.length;
        await pass(30);
        expect(title()).toBe(t('gd.turn.title'));
        road = 'up';
        await pass(120 - sec());
        await until(invited);
        expect(times(from).at(-1)).toBe(120);
    }, 30_000);
});

describe('what asks at once', () => {
    /** A page whose tries have stopped. */
    async function stopped(): Promise<void> {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        await pass(STEPS.at(-1)! + 1);
        expect(down()).toBe(t('gd.down.body'));
    }

    it('stopped, then the device is back on line: asked at once, and tried again as at first if that was too soon', async () => {
        await stopped();
        await idle(3600);
        const from = log.length;
        const at = sec();
        online();
        await breathe();
        expect(down()).toBe(t('gd.down.again'));
        road = 'up';
        await pass(2);
        await until(invited);
        expect(times(from)).toEqual([at, at + 2]);
    }, 120_000);

    it('stopped, then back on the screen, or a press: "asking", and tried again as at first', async () => {
        await stopped();
        for (const ask of [comeBack, press]) {
            const from = log.length;
            const at = sec();
            ask();
            expect(loading()).toBe(t('gd.load'));
            await breathe();
            expect(loading()).toBe(t('gd.load'));
            await pass(7);
            expect(down()).toBe(t('gd.down.again'));
            expect(times(from)).toEqual([at, at + 2, at + 6]);
        }
    }, 120_000);

    it('between two tries, and during "asking": one request, and one row of tries after it', async () => {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        await pass(1);
        // "Asking" stands, the next try a second off.
        comeBack();
        await breathe();
        expect(times()).toEqual([0, 1]);
        await pass(40);
        // Two, four, eight and sixteen seconds on from there: the try that was set before it is not made too.
        expect(times()).toEqual([0, 1, 3, 7, 15, 31]);
        online();
        online();
        await breathe();
        await pass(15);
        expect(times()).toEqual([0, 1, 3, 7, 15, 31, 41, 43, 47, 55]);
    }, 30_000);

    it('a countdown: back on line the guard is asked, once, a little later by chance, and the screen stays', async () => {
        await waiting(600);
        setGuardJitterForTests(5000, 0);
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const screen = $('.state-title');
        // Not again so soon after it asked.
        await pass(9);
        online();
        await pass(6);
        expect(log.length).toBe(2);
        for (let i = 0; i < 5; i++) online();
        await pass(2);
        online();
        expect(log.length).toBe(2);
        await pass(10);
        expect(log.slice(2).map(x => x.op)).toEqual(['look', 'ask']);
        expect(log[2]!.at).toBe((t0 + 15) * 1000 + 2500);
        expect($('.state-title')).toBe(screen);
        // Not when it could still be on its way at the moment.
        await pass(600 - 12 - sec());
        online();
        const from = log.length;
        await pass(16);
        await until(invited);
        // The ask at the moment, with the chance every ask at a moment has; the guard tells its clock in whole seconds.
        expect(log.slice(from).filter(x => x.op === 'ask').map(x => x.at)).toEqual([(t0 + 600) * 1000 + 3000]);
    }, 30_000);

    it('a countdown left just after the device came back on line: nothing is asked', async () => {
        await waiting(600);
        await pass(20);
        setGuardJitterForTests(5000, 0);
        vi.spyOn(Math, 'random').mockReturnValue(0.9);
        // Asked meanwhile for another reason: that one will do.
        online();
        comeBack();
        await breathe();
        const n = log.length;
        await idle(10);
        expect(log.length).toBe(n);
        const before = vi.getTimerCount();
        online();
        expect(vi.getTimerCount()).toBe(before + 1);
        app!.stop();
        expect(vi.getTimerCount()).toBe(0);
        await idle(3600);
    }, 30_000);

    it('back on line just after a try: asked two seconds later, or at the next try if that comes first; a little later, asked at once', async () => {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        await pass(7);
        expect(times()).toEqual([0, 2, 6]);
        online();
        await pass(1);
        expect(times()).toEqual([0, 2, 6]);
        online();
        await pass(3);
        expect(times()).toEqual([0, 2, 6, 8, 10]);
        online();
        await pass(3);
        expect(times()).toEqual([0, 2, 6, 8, 10, 13]);
    }, 30_000);

    it('back on line the moment the tries stopped: asked at once, and a new row of tries', async () => {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        await pass(STEPS.at(-1)!);
        expect(down()).toBe(t('gd.down.body'));
        const from = log.length;
        online();
        await breathe();
        expect(log.length).toBe(from + 1);
        await pass(2);
        expect(log.length).toBe(from + 2);
    }, 30_000);

    it('back on line while the last try is on its way: it is the first of a new row', async () => {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        await pass(STEPS.at(-1)! - 1);
        road = 'hang';
        await pass(3);
        online();
        const from = log.length;
        await pass(15);
        expect(down()).toBe(t('gd.down.again'));
        expect(log.length).toBe(from + 1);
    }, 30_000);

    it('gifts not paid for yet: coming back and back on line both ask', async () => {
        const w = await world();
        w.answer(op => (op === 'ask' ? { refused: 'unfunded' } : undefined));
        w.open();
        await until(() => title() === t('pkg.empty'));
        online();
        await until(() => asks().length === 2);
        await breathe();
        expect(title()).toBe(t('pkg.empty'));
        w.answer(() => undefined);
        comeBack();
        await until(invited);
        expect(asks().length).toBe(3);
    }, 30_000);

    it('"asking" that a new row of tries begins under still ends', async () => {
        road = 'held';
        const w = await world();
        w.open();
        await breathe();
        await pass(5);
        road = 'down';
        letGo();
        await breathe();
        road = 'held';
        await pass(2);
        // The second is on its way since the seventh second. Back on the screen: it counts as the first.
        comeBack();
        await pass(3);
        expect(loading()).toBe(t('gd.load'));
        await pass(3);
        expect(down()).toBe(t('gd.down.again'));
        expect(log.length).toBe(2);
    }, 30_000);

    it('an answer in words this page does not know ends it: nothing is asked by time, and no countdown comes back', async () => {
        const w = await waiting(300);
        w.answer(op => (op === 'ask' ? { granted: true } : undefined));
        comeBack();
        await until(() => app!.root.querySelector('.screen-invalid') !== null);
        online();
        comeBack();
        await idle(60);
        road = 'held';
        const vi_ = tables_forTest().vi;
        setLang('vi');
        await until(() => loading() === vi_['gd.load']);
        expect(figure()).toBe('');
        road = 'up';
        letGo();
        await until(() => app!.root.querySelector('.screen-invalid') !== null);
        await idle(3600);
        setLang('en');
    }, 30_000);

    it('a press while a try is on its way: "asking" at once, no second request, and that try\'s answer', async () => {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        await pass(5);
        road = 'held';
        await pass(1);
        expect(down()).toBe(t('gd.down.again'));
        const n = log.length;
        press();
        expect(loading()).toBe(t('gd.load'));
        await breathe();
        expect(log.length).toBe(n);
        road = 'up';
        letGo();
        await until(invited);
        // The look that was on its way, and the ask it leads to.
        expect(log.length).toBe(n + 1);
    }, 30_000);

    it('a screen that is left asks no more, by time or by any of these', async () => {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        for (const on of [1, 10]) {
            await pass(on);
            const n = log.length;
            const off = vi.spyOn(window, 'removeEventListener');
            app!.stop();
            expect(off.mock.calls.map(c => c[0] as string)).toContain('online');
            comeBack();
            online();
            await idle(2 * 3600);
            expect(log.length).toBe(n);
            document.body.replaceChildren();
            w.open();
            await breathe();
        }
    }, 30_000);

    it('a link that is not the guard\'s is not asked for again', async () => {
        const w = await world();
        w.answer(() => ({ refused: 'unknown' }));
        w.open();
        await until(() => title() === t('gd.unknown.title'));
        const n = log.length;
        online();
        comeBack();
        await idle(3600);
        expect(log.length).toBe(n);
    }, 30_000);
});

describe('drawn again', () => {
    it('while it could not be asked: asked again in the new language, one row of tries', async () => {
        road = 'down';
        const w = await world();
        w.open();
        await breathe();
        await pass(10);
        setLang('vi');
        await until(() => times().includes(10));
        await pass(8);
        expect(down()).toBe(tables_forTest().vi['gd.down.again']);
        expect(times()).toEqual([0, 2, 6, 10, 12, 16]);
        setLang('en');
    }, 30_000);
});

describe('a password', () => {
    async function typed(w: { open(): void }, opens = true): Promise<void> {
        if (opens) w.open();
        await until(() => title() === t('gd.pw.title'));
        type($('#gd-pw') as HTMLInputElement, 'tet2027');
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }
    it('one the guard has not accepted is not sent again by time or by coming on line; a press and coming back send it', async () => {
        const w = await world({ password: 'tet2027' });
        road = op => (op === 'ask' ? 'down' : 'up');
        await typed(w);
        await until(() => down() !== '');
        // Not "by itself": the page does not.
        expect(down()).toBe(t('gd.down.body'));
        expect(asks().length).toBe(1);
        await idle(3600);
        const n = log.length;
        online();
        await breathe();
        await idle(3600);
        expect(log.length).toBe(n);
        press();
        await until(() => asks().length === 2 && down() !== '');
        expect(down()).toBe(t('gd.down.body'));
        comeBack();
        await until(() => asks().length === 3 && down() !== '');
        await idle(3600);
        road = 'up';
        press();
        await until(invited);
        expect(asks().every(x => typeof x.body.pwProof === 'string')).toBe(true);
    }, 60_000);

    it('the guard busy: one it has not accepted is sent again five times, with the busy words; not by coming on line', async () => {
        const w = await world({ password: 'tet2027' });
        road = op => (op === 'ask' ? 'busy' : 'up');
        await typed(w);
        await until(() => loading() === t('gd.busy'));
        await pass(3);
        online();
        await pass(56);
        expect(loading()).toBe(t('gd.busy'));
        await pass(1);
        expect(down()).toBe(t('gd.down.body'));
        expect(times().slice(-6)).toEqual([0, ...STEPS.slice(0, 5)]);
        expect(asks().length).toBe(6);
        online();
        await breathe();
        await idle(3600);
        expect(asks().length).toBe(6);
        // Pressed: as at first; and not once the guard cannot be reached.
        press();
        await until(() => loading() === t('gd.busy'));
        await pass(3);
        expect(asks().length).toBe(8);
        road = 'down';
        await pass(4);
        expect(down()).toBe(t('gd.down.body'));
        const n = log.length;
        await idle(3600);
        expect(log.length).toBe(n);
        road = 'up';
        press();
        await until(invited);
    }, 60_000);

    it('tries before the form are not counted to those after it', async () => {
        road = 'down';
        const w = await world({ password: 'tet2027' });
        w.open();
        await breathe();
        await pass(10);
        road = 'up';
        await pass(4);
        road = 'busy';
        await typed(w, false);
        await until(() => loading() === t('gd.busy'));
        const at = sec();
        await pass(6);
        expect(asks().map(x => Math.round(x.at / 1000) - t0)).toEqual([at, at + 2, at + 6]);
    }, 60_000);

    /** The page waits for a moment 300 seconds off, its password accepted; and the guard then says "too many wrong tries" until `u`. */
    async function lockedOut(u: number): Promise<Awaited<ReturnType<typeof world>>> {
        const w = await world({ password: 'tet2027', in: 300 });
        await typed(w);
        await until(() => figure() !== '');
        w.answer(op => (op === 'ask' ? { refused: 'password', until: t0 + u } : undefined));
        comeBack();
        await until(() => asks().length === 2);
        await breathe();
        return w;
    }

    it('one that is right, where others on the network tried too often: the countdown stands, and its moment', async () => {
        const w = await lockedOut(200);
        expect(figure()).not.toBe('');
        expect(title()).not.toBe(t('gd.lock.title'));
        await pass(290);
        w.answer(() => undefined);
        await pass(10);
        await until(invited);
        expect(asks().length).toBe(3);
    }, 60_000);

    it('the same, still locked out at the moment: told until when, and then the page asks by itself, or when it comes back after it', async () => {
        for (const how of ['by time', 'coming back', 'busy', 'no answer']) {
            const w = await lockedOut(600);
            await pass(300);
            expect(title()).toBe(t('gd.lock.title'));
            comeBack();
            await breathe();
            expect(asks().length).toBe(3);
            w.answer(() => undefined);
            if (how === 'coming back') {
                vi.setSystemTime(Date.now() + 400_000);
                comeBack();
            } else if (how === 'by time') await pass(300);
            else {
                await pass(295);
                road = how === 'busy' ? 'busy' : 'down';
                await pass(5);
                expect(loading()).toBe(t(how === 'busy' ? 'gd.busy' : 'gd.load'));
                await pass(2);
                road = 'down';
                await pass(4);
                expect(down()).toBe(t('gd.down.again'));
                road = 'up';
                await pass(8);
            }
            await until(invited);
            app!.stop();
            vi.useRealTimers();
            resetPage('en');
            setGuardJitterForTests(0, 0);
            log = [];
        }
    }, 90_000);

    it('one it had accepted and then calls wrong: the form', async () => {
        const w = await world({ password: 'tet2027', in: 300 });
        await typed(w);
        await until(() => figure() !== '');
        w.answer(op => (op === 'ask' ? { refused: 'password' } : undefined));
        comeBack();
        await until(() => title() === t('gd.pw.title'));
        const n = log.length;
        await idle(3600);
        expect(log.length).toBe(n);
    }, 60_000);

    it('a draw that is full accepts it: at its end the page asks, and goes on by itself', async () => {
        const w = await world({ password: 'tet2027' });
        w.answer(op => (op === 'ask' ? { refused: 'full', until: t0 + 60 } : undefined));
        await typed(w);
        await until(() => title() === t('gd.turn.title'));
        w.answer(() => undefined);
        road = 'down';
        await pass(63);
        expect(down()).toBe(t('gd.down.again'));
        road = 'up';
        await pass(5);
        await until(invited);
    }, 60_000);

    it('a press in vain that takes long: that it could not be asked, with no word of going on', async () => {
        const w = await world({ password: 'tet2027' });
        road = op => (op === 'ask' ? 'down' : 'up');
        await typed(w);
        await until(() => down() !== '');
        road = 'hang';
        press();
        await pass(11);
        expect(down()).toBe(t('gd.down.body'));
        await pass(10);
        const n = log.length;
        await idle(3600);
        expect(log.length).toBe(n);
    }, 60_000);

    it('one the guard has accepted is sent again by the page itself, also after the screen was drawn in another language', async () => {
        const w = await world({ password: 'tet2027', in: 300 });
        await typed(w);
        await until(() => figure() !== '');
        expect(asks().length).toBe(1);
        setLang('vi');
        await until(() => asks().length === 2);
        await breathe();
        setLang('en');
        await until(() => asks().length === 3);
        await breathe();
        road = 'down';
        await pass(309);
        expect(down()).toBe(t('gd.down.again'));
        const from = log.length;
        online();
        await breathe();
        expect(log.length).toBe(from + 1);
        road = 'up';
        await pass(2);
        await until(invited);
        expect(asks().every(x => typeof x.body.pwProof === 'string')).toBe(true);
    }, 60_000);

    it('a refusal that is not about the password accepts it: the page goes on by itself', async () => {
        for (const reason of ['network', 'unfunded']) {
            const w = await world({ password: 'tet2027' });
            w.answer(op => (op === 'ask' ? { refused: reason } : undefined));
            await typed(w);
            await until(() => dim());
            road = 'down';
            [...main().querySelectorAll<HTMLButtonElement>('.below button.btn-secondary')].at(-1)!.click();
            await pass(5);
            expect(down(), reason).toBe(t('gd.down.again'));
            road = 'up';
            w.answer(() => undefined);
            await pass(5);
            await until(invited);
            app!.stop();
            vi.useRealTimers();
            resetPage('en');
            setGuardJitterForTests(0, 0);
        }
    }, 60_000);

    it('before one was typed the link is looked at again by itself, to the form', async () => {
        road = 'down';
        const w = await world({ password: 'tet2027' });
        w.open();
        await breathe();
        await pass(5);
        expect(down()).toBe(t('gd.down.again'));
        road = 'up';
        await pass(1);
        await until(() => title() === t('gd.pw.title'));
        expect(asks().length).toBe(0);
        // The form is left alone.
        const n = log.length;
        online();
        comeBack();
        await idle(3600);
        expect(log.length).toBe(n);
    }, 30_000);
});
