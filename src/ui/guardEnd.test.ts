/**
 * A guarded link with an end, on the receiver's screens (`guardReceiver.ts`): until when it hands out, the time to the
 * end in its last hour for one who waits on gifts held by others, and after the end that it stopped, with no count of
 * what is left. As in `guardReceiver.test.ts`, the answers are the guard's own (`server/guard`), on the test's pretend
 * chain.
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
import { t } from '../i18n';
import '../i18n/all';
import { destroyCapsules } from './capsule';
import type { GuardOp, GuardSend } from './guardClient';
import { END_NEAR_SEC, endNear, forgetGuarded, setGuardJitterForTests } from './guardReceiver';
import { fmtEnd } from './timedText';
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

/** A whole minute well ahead of this machine's clock: the guard's clock is set around it by each test. */
const T = (Math.floor(Date.now() / 60_000) + 600) * 60;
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
async function world(o: { n?: number; perNet?: number; seat?: 'any'; when?: 'now' | 'at'; end?: number; at: number }): Promise<World> {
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
    const g = await makeGuarded(k, m, undefined, keys, { when: o.when === 'now' ? { kind: 'now' } : { kind: 'at', t: T }, windowSec: 0, perNet: o.perNet ?? 3, seat: o.seat, end: o.end });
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

/** The line that says until when the link hands out, where it stands. */
const untilLine = (end: number): boolean => [...main().querySelectorAll('p.note')].some(p => p.textContent === t('gd.end.until', { time: fmtEnd(end) }));
/** The second time on the screen of one who waits on gifts held by others: the one to the end. Null when it is not shown. */
const endClock = (): string | null => {
    const line = [...main().querySelectorAll<HTMLElement>('.guard-wait-line')].find(l => l.textContent!.startsWith(t('gd.end.left')));
    return line === undefined || line.hidden ? null : line.querySelector('.guard-wait-count')!.textContent;
};

describe('a link with an end, before it', () => {
    it('waiting for the set time: one line says until when the link hands out', async () => {
        const end = T + 3 * 86400;
        const w = await world({ end, at: T - 600 });
        open(w);
        await until(() => untilLine(end));
        // Under the time to the start, as the rounds' "stop" is.
        expect($('.timed .timed-count')).not.toBeNull();
        expect($('.timed')!.contains([...main().querySelectorAll('p.note')].find(p => p.textContent === t('gd.end.until', { time: fmtEnd(end) }))!)).toBe(true);
        expect(endClock()).toBeNull();
    }, 60_000);

    it('far from it, one who waits on gifts held by others sees the line and no second time', async () => {
        const end = T + 3 * 86400;
        const w = await world({ n: 2, end, at: T + 5 });
        expect(await w.other(1, 'x')).toHaveProperty('gift');
        expect(await w.other(2, 'y')).toHaveProperty('gift');
        open(w);
        await until(() => title() === t('gd.kept.title'));
        expect(untilLine(end)).toBe(true);
        expect(endClock()).toBeNull();
        expect(text()).toContain(t('gd.kept.may'));
    }, 60_000);

    it('in its last hour, one who waits on gifts held by others also sees the time to the end', async () => {
        const end = T + 3600;
        const w = await world({ n: 2, end, at: T + 5 });
        expect(await w.other(1, 'x')).toHaveProperty('gift');
        expect(await w.other(2, 'y')).toHaveProperty('gift');
        open(w);
        await until(() => title() === t('gd.kept.title') && endClock() !== null);
        expect(untilLine(end)).toBe(true);
        // Under an hour: minutes and seconds, as every other time under an hour.
        expect(endClock()).toMatch(/^59:5\d$/);
    }, 60_000);

    it('one who waits on gifts held past the end: the page asks again at the end, and then says it stopped', async () => {
        const end = T + 3600;
        const w = await world({ n: 2, end, at: end - 4 });
        expect(await w.other(1, 'x')).toHaveProperty('gift');
        expect(await w.other(2, 'y')).toHaveProperty('gift');
        open(w);
        await until(() => title() === t('gd.kept.title'));
        // The time on the screen is the one to the end, not to the holds' end; the second time is not shown.
        expect($('.guard-wait-count')!.textContent).toMatch(/^00:0[0-4]$/);
        expect(endClock()).toBeNull();
        // No gift is promised for then.
        expect(text()).not.toContain(t('gd.kept.may'));
        await until(() => title() === t('gd.stop.title'), 20_000);
        expect($('.state-next')!.textContent).toBe(t('gd.end.body', { time: fmtEnd(end) }));
    }, 60_000);

    it('the last hour begins below an hour, and ends at the end', () => {
        expect(END_NEAR_SEC).toBe(3600);
        expect([3601, 3600, 3599, 1, 0, -5].map(endNear)).toEqual([false, false, true, true, false, false]);
    });
});

describe('a link with an end, after it', () => {
    it('a newcomer is told when it stopped and that the rest stays with the sender, with no count of what is left', async () => {
        const end = T + 3600;
        const w = await world({ end, at: end + 5 });
        open(w);
        await until(() => title() === t('gd.stop.title'));
        expect($('.state-next')!.textContent).toBe(t('gd.end.body', { time: fmtEnd(end) }));
        expect(text()).toContain(t('pkg.empty.scam'));
        expect(invited()).toBe(false);
        // The bar of what is left is not on this screen: none of it is for anybody new.
        const bar = main().querySelector<HTMLElement>('.sbar');
        expect(bar === null || bar.hidden || bar.closest('[hidden]') !== null).toBe(true);
        expect(text()).not.toContain(t('gd.stop.body'));
    }, 60_000);

    it('one who may have another is told, once the end has passed, that nothing more comes, with no press', async () => {
        const end = T + 3600;
        const w = await world({ when: 'now', perNet: 3, seat: 'any', end, at: end - 30 });
        open(w);
        await takeHome(w, end + 5);
        await until(() => $('.guard-more') !== null && $('.guard-more')!.closest('[hidden]') === null && ($('.guard-more')!.textContent ?? '').includes(t('gd.end.had')));
        expect($('.guard-more button')!.hidden).toBe(true);
    }, 60_000);
});
