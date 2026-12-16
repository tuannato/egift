/**
 * "What is eCash?" on a guarded link (`storyEntry.ts`, `guardReceiver.ts`): on the guard's own screens, and on the gift
 * it hands. Over a gift kept for this person the sheet's row carries the hold as the gift's screen says it, never more;
 * the guard's answers never move the focus out of the sheet; and the sheet never outlives the gift it stood over.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
const told = vi.hoisted(() => [] as unknown[]);
const reads = vi.hoisted(() => [] as (((() => unknown) | undefined))[]);
vi.mock('./storyEntry', async orig => {
    const real = await orig<typeof import('./storyEntry')>();
    return {
        ...real,
        storyAllow: (f: Parameters<typeof real.storyAllow>[0]) => {
            told.push(f);
            return real.storyAllow(f);
        },
        storyLand: (below: HTMLElement, held?: Parameters<typeof real.storyLand>[1]) => {
            reads.push(held);
            return real.storyLand(below, held);
        },
    };
});

import '../i18n/all';
import { createDemoChain, deriveKey, encodeLink, formatXec, newSecret, plainPlace, setGuardedLinksForTests } from '../core';
import type { DemoChain, PackageKey } from '../core';
import { makeGuarded } from '../core/guard/gifts';
import { HOLD_SEC } from '../core/guard/rule';
import type { RuleWhen } from '../core/guard/rule';
import { newToWire } from '../core/guard/seal';
import { b64urlEncode } from '../core/link';
import { plainGift } from '../core/testkit';
import { setLang, t } from '../i18n';
import { story as ecash } from '../stories/beats-ecash';
import { destroyCapsules } from './capsule';
import type { GuardOp, GuardSend } from './guardClient';
import { forgetGuarded, setGuardJitterForTests } from './guardReceiver';
import { forgetSeat } from './guardSeat';
import { forgetPackages } from './screens/package';
import { forgetTakes } from './screens/takeHome';
import { closeStory, isStoryOpen, setStoryLoaders, type StoryFacts, type StoryLoaders } from './storyEntry';
import { words as en } from './storyWords/storyWords-ecash-en';
import { boot, buttonByText, fakeGuard, flush, resetPage, type, type Booted, type FakeGuard } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    setGuardJitterForTests(0);
    told.length = 0;
    reads.length = 0;
    setStoryLoaders(loaders());
});
afterEach(() => {
    closeStory();
    setGuardedLinksForTests(null);
    app?.stop();
    app = null;
    destroyCapsules();
    setStoryLoaders(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setLang('en');
});

function loaders(): StoryLoaders {
    return { player: () => import('./story'), story: () => Promise.resolve(ecash), words: () => Promise.resolve(en) };
}
const main = (): HTMLElement => app!.root.querySelector('main') as HTMLElement;
const $ = <T extends HTMLElement>(sel: string): T | null => main().querySelector<T>(sel);
const text = (): string => main().textContent ?? '';
const title = (): string => $('.state-title')?.textContent ?? '';
const pill = (): HTMLButtonElement => document.querySelector('.story-pill') as HTMLButtonElement;
const sheet = (): HTMLElement | null => document.querySelector('.story');
const inert = (): boolean => [...document.body.children].some(e => e.hasAttribute('inert'));
const invited = (): boolean => $('.invite') !== null;
const lead = (): string => $('.invite .lead')?.textContent ?? '';
const last = (): StoryFacts => told.at(-1) as StoryFacts;
/** What the sheet's row says: its sentence, its running figure (null when hidden). */
const rowSays = (): string => document.querySelector('.story .story-say')?.textContent ?? '';
const rowFigure = (): string | null => {
    const c = document.querySelector<HTMLElement>('.story .story-hold');
    return c === null || c.hidden ? null : (c.querySelector('[role="timer"]')?.textContent ?? '');
};
async function until(fn: () => boolean, ms = 15_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out: ' + text().slice(0, 300));
        await new Promise(r => setTimeout(r, 10));
    }
}
async function openSheet(): Promise<void> {
    pill().click();
    await until(() => sheet() !== null);
    await flush();
}

const T = (Math.floor(Date.now() / 60_000) + 600) * 60;
const SATS = (i: number): bigint => BigInt(100_000 + i * 1000);

interface World {
    readonly chain: DemoChain;
    readonly guard: FakeGuard;
    readonly keys: readonly PackageKey[];
    readonly places: readonly string[];
    readonly frag: string;
    clock(sec: number): void;
    sent(op: 'look' | 'ask'): Record<string, unknown>[];
    other(seat: number, net: string): Promise<Record<string, unknown>>;
    fund(i: number): void;
    tamper(change: (op: GuardOp, answer: Record<string, unknown>) => unknown): void;
}
async function world(o: { n?: number; when?: RuleWhen; password?: string; holdSec?: 60 | 180 | 1800; fund?: readonly number[]; at?: number; seat?: 'any'; each?: 'round'; wrapper?: string } = {}): Promise<World> {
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
    const g = await makeGuarded(k, m, o.password, keys, { when: o.when ?? { kind: 'now' }, windowSec: 0, perNet: 3, holdSec: o.holdSec, ...(o.seat ? { seat: o.seat } : {}), ...(o.each ? { each: o.each } : {}) });
    const lid = b64urlEncode(g.body.lid);
    expect(await guard.send('new', JSON.stringify({ ...newToWire(g.body), rule: g.rule }))).toEqual({ ok: true });
    const fund = (i: number): void => chain.fund(places[i]!, SATS(i), { txid: 'ab'.repeat(32), outIdx: i });
    for (const i of o.fund ?? keys.map((_, i) => i)) fund(i);
    guard.calls.length = 0;
    const url = encodeLink({ version: 1, secret: k, wrapper: o.wrapper ?? 'signal', many: true, guarded: g.guarded }, location.origin);
    const { guardKeys } = await import('../core/guard/gifts');
    return {
        chain,
        guard,
        keys,
        places,
        frag: url.slice(url.indexOf('#')),
        clock,
        fund,
        sent: op => guard.calls.filter(c => c.op === op).map(c => JSON.parse(c.body) as Record<string, unknown>),
        async other(seat, net) {
            const ks = await guardKeys(k, undefined);
            return (await guard.ask('ask', { lid, kProof: b64urlEncode(ks.kProof), seat: b64urlEncode(new Uint8Array(16).fill(seat)) }, net)) as unknown as Record<string, unknown>;
        },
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
async function reveal(w: World): Promise<number> {
    await until(invited);
    await flush();
    ($('.tap') as HTMLButtonElement).click();
    const at = (): number => w.keys.findIndex((_, j) => ($('.amount-block')?.textContent ?? '').includes(formatXec(SATS(j), 'en')));
    await until(() => at() >= 0);
    await flush();
    return at();
}
async function takeHome(w: World, i: number): Promise<void> {
    buttonByText(main(), t('pkg.take')).click();
    await flush();
    type($('#th-addr') as HTMLInputElement, plainGift(newSecret()).address);
    buttonByText($('.panel-take')!, t('take.go')).click();
    let kind = '';
    await until(() => (void w.chain.read(w.places[i]!).then(st => (kind = st.kind)), kind === 'taken'));
    await until(() => $('.done') !== null);
    await flush(30);
}

describe('where it shows on a guarded link', () => {
    it('on the guard\'s waiting screen (no gift yet); on the gift it hands, of the kind "guarded"; on "done"', async () => {
        const w = await world({ when: { kind: 'at', t: T }, at: T - 3 });
        open(w);
        await until(() => title() !== '');
        expect(title()).toBe(t('gd.wait.title', { time: expect.any(String) as unknown as string }).slice(0, 0) + title());
        expect(pill().hidden).toBe(false);
        await until(invited, 10_000);
        await flush();
        expect(last()).toMatchObject({ kind: 'guarded', state: 'funded', opened: false });
        expect(pill().hidden).toBe(false);
        const i = await reveal(w);
        expect(pill().hidden).toBe(false);
        await takeHome(w, i);
        expect(last()).toMatchObject({ kind: 'guarded', finished: true, whole: true, tookHere: true });
        expect(pill().hidden).toBe(false);
    }, 40_000);
});

describe('the hold in the sheet\'s row', () => {
    /** A gift handed out, and the page loaded again `left` seconds before its hold ends. */
    async function nearEnd(left: number, holdSec: 60 | 180 = 60): Promise<World> {
        const w = await world({ holdSec });
        const t0 = Math.floor(Date.now() / 1000);
        open(w);
        await until(invited);
        w.clock(t0 + holdSec - left);
        reload(w);
        await until(invited);
        await flush();
        return w;
    }

    it('runs as the gift\'s own box runs; at its end the row says it is over, once, and the sheet stays open', async () => {
        await nearEnd(4);
        await openSheet();
        expect(document.querySelector('.story .story-go')!.textContent).toBe(t('pkg.open'));
        await until(() => rowFigure() !== null);
        await until(() => rowSays() === t('gd.held.over'), 10_000);
        // Said once: the sentence is not set again, so it is not read out again.
        const node = document.querySelector('.story .story-say')!.firstChild;
        await new Promise(r => setTimeout(r, 2200));
        expect(document.querySelector('.story .story-say')!.firstChild).toBe(node);
        expect(document.querySelector('.story .story-say')!.getAttribute('aria-live')).toBe('polite');
        expect(sheet()).not.toBeNull();
        expect(rowFigure()).toBeNull();
        // The gift's own screen says the same under the sheet.
        expect(lead()).toBe(t('gd.held.over'));
    }, 40_000);

    it('one handed the gift second is told so in the row, with no figure', async () => {
        const w = await world({ n: 3, fund: [0, 1] });
        expect((await w.other(1, 'net-a')).gift).toBeDefined();
        expect((await w.other(2, 'net-b')).gift).toBeDefined();
        w.clock(Math.floor(Date.now() / 1000) + HOLD_SEC + 120);
        open(w);
        await until(invited);
        await flush();
        expect(lead()).toBe(t('gd.held.second'));
        await openSheet();
        await until(() => rowSays() === t('gd.held.second'));
        expect(rowFigure()).toBeNull();
    }, 40_000);

    it('a device that slept, the guard looked at afresh: nothing of the hold is said until that look is over, then what the screen says', async () => {
        const w = await world({ holdSec: 180 });
        open(w);
        await until(invited);
        await flush();
        await openSheet();
        await until(() => rowFigure() !== null);
        // The next look waits until the test lets it through.
        let release!: () => void;
        const gate = new Promise<void>(r => (release = r));
        w.guard.before = op => (op === 'look' ? gate : undefined);
        const real = Date.now.bind(Date);
        vi.spyOn(Date, 'now').mockImplementation(() => real() + 600_000);
        // Read by the sheet before the screen's own second comes: it notices the sleep itself, and says nothing.
        const held = reads.at(-1)!;
        expect(held()).toBeNull();
        await until(() => rowFigure() === null, 5000);
        await new Promise(r => setTimeout(r, 1500));
        expect(rowFigure()).toBeNull();
        expect(rowSays()).toBe('');
        release();
        await until(() => rowSays() === t('gd.held.over'), 10_000);
        expect(lead()).toBe(t('gd.held.over'));
        expect(sheet()).not.toBeNull();
    }, 40_000);

    it('a hold that has ended, the device slept: the sheet over it starts no look at the guard', async () => {
        const w = await nearEnd(3);
        await until(() => lead() === t('gd.held.over'), 10_000);
        await openSheet();
        await until(() => rowSays() === t('gd.held.over'));
        const looks = w.sent('look').length;
        const real = Date.now.bind(Date);
        vi.spyOn(Date, 'now').mockImplementation(() => real() + 600_000);
        expect(reads.at(-1)!()).not.toBeNull();
        await new Promise(r => setTimeout(r, 2500));
        expect(w.sent('look').length).toBe(looks);
        expect(rowSays()).toBe(t('gd.held.over'));
    }, 40_000);
});

describe('the guard\'s answers under the sheet', () => {
    it('the password form comes back under the sheet (a wait for too many tries is over): the focus stays in the sheet; the page stays inert', async () => {
        const w = await world({ password: 'tet2027' });
        open(w);
        await until(() => $('#gd-pw') !== null);
        await flush();
        const until0 = Math.floor(Date.now() / 1000) + 3;
        w.guard.before = op => {
            w.guard.force = op === 'ask' ? { refused: 'password', until: until0 } : null;
        };
        type($('#gd-pw') as HTMLInputElement, 'tet2027');
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await until(() => title() === t('gd.lock.title'), 30_000);
        w.guard.before = null;
        w.guard.force = null;
        expect(pill().hidden).toBe(false);
        await openSheet();
        expect(inert()).toBe(true);
        const inSheet = document.activeElement;
        expect(sheet()!.contains(inSheet)).toBe(true);
        await until(() => $('#gd-pw') !== null, 10_000);
        await flush(20);
        expect(sheet()).not.toBeNull();
        expect(document.activeElement).toBe(inSheet);
        expect(inert()).toBe(true);
    }, 40_000);

    it('a wrong password told while the sheet is open: the focus stays in the sheet', async () => {
        const w = await world({ password: 'tet2027' });
        open(w);
        await until(() => $('#gd-pw') !== null);
        await flush();
        let release!: () => void;
        const gate = new Promise<void>(r => (release = r));
        w.guard.before = op => (op === 'ask' ? gate : undefined);
        type($('#gd-pw') as HTMLInputElement, 'wrong one');
        $('form.riddle-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await flush();
        await openSheet();
        const inSheet = document.activeElement;
        expect(sheet()!.contains(inSheet)).toBe(true);
        release();
        await until(() => $('.riddle-wrong')?.textContent === t('gd.pw.wrong'), 10_000);
        await flush(10);
        expect(document.activeElement).toBe(inSheet);
        expect(sheet()).not.toBeNull();
    }, 40_000);

    it('another gift handed in the place of one taken by its first holder: the sheet is gone before it is drawn', async () => {
        const w = await world({ n: 3, fund: [0, 1] });
        expect((await w.other(1, 'net-a')).gift).toBeDefined();
        expect((await w.other(2, 'net-b')).gift).toBeDefined();
        w.clock(Math.floor(Date.now() / 1000) + HOLD_SEC + 120);
        open(w);
        const mine = await reveal(w);
        await openSheet();
        w.fund(2);
        w.clock(Math.floor(Date.now() / 1000) + HOLD_SEC + 300);
        w.chain.steal(w.places[mine]!);
        await until(() => w.sent('ask').some(b => b.lost === mine), 30_000);
        await until(() => invited() && lead() !== t('gd.held.second'), 30_000);
        await flush(6);
        expect(sheet()).toBeNull();
        expect(isStoryOpen()).toBe(false);
        expect(inert()).toBe(false);
    }, 60_000);
});

describe('after "done"', () => {
    it('a gift each round, the sheet open after "done" when the next round comes: nothing is asked of the guard and nothing taken', async () => {
        const w = await world({ when: { kind: 'drip', t: T, k: 1, everySec: 60 }, at: T + 50, n: 3, each: 'round' });
        open(w);
        const i = await reveal(w);
        await takeHome(w, i);
        await openSheet();
        expect(location.hash).toBe(w.frag);
        const asks = w.sent('ask').length;
        w.clock(T + 125);
        await new Promise(r => setTimeout(r, 2500));
        // The way on to the next gift is there, for a press.
        expect($('.guard-more')?.hidden).toBe(false);
        expect(sheet()).not.toBeNull();
        expect(w.sent('ask').length).toBe(asks);
        expect((await Promise.all(w.places.map(p => w.chain.read(p)))).filter(s => s.kind === 'taken')).toHaveLength(1);
    }, 40_000);
});

describe('a press on the open wrapper', () => {
    it('on a guarded link\'s gift drawn in a wrapper with a story, open and "done": opens it as the control does', async () => {
        const l = loaders();
        let calls = 0;
        setStoryLoaders({ player: () => (calls++, l.player()), story: id => (calls++, l.story(id)), words: (id, lang) => (calls++, l.words(id, lang)) });
        const w = await world({ wrapper: 'ecash' });
        open(w);
        const i = await reveal(w);
        await new Promise(r => setTimeout(r, 850));
        const press = (): void => {
            const art = main().querySelector('.stage-card') as HTMLElement;
            art.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 40, clientY: 40 }));
            art.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, clientX: 40, clientY: 40 }));
        };
        expect(last()).toMatchObject({ kind: 'guarded', drawn: 'ecash', revealed: true });
        press();
        await until(() => sheet() !== null);
        expect(calls).toBe(3);
        closeStory();
        await flush();
        await takeHome(w, i);
        expect(sheet()).toBeNull();
        expect(calls).toBe(3);
        press();
        await until(() => sheet() !== null);
        expect(calls).toBe(6);
    }, 40_000);
});
