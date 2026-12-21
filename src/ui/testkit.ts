/** Helpers for the UI tests. Not part of the app: nothing imports this but tests. */
import { createDemoChain, forgetSweeps, placeOfHash, setAbsentWaitForTests, setLostWaitForTests } from '../core';
import { b64urlDecode } from '../core/link';
import { parseEcashAddress } from '../core/address';
import { PROJECT_ADDRESS } from '../core/project';
import { makeGuard, type Answer } from '../../server/guard/guard';
import { MemoryEntries, MemoryMarks, MemoryStore, type Chain as GuardChain } from '../../server/guard/ports';
import type { GuardOp, GuardSend } from './guardClient';
import { setSwitchJitterForTests } from './screens/switch';
import { madeBodies } from './guardMade';
import { forgetTakes } from './screens/takeHome';
import { forgetPackages } from './screens/package';
import { forgetGuarded } from './guardReceiver';
import { forgetSeat } from './guardSeat';
import { resetCreate } from './screens/create';
import { resetHome } from './screens/home';
import { resetSound } from './sound';
import { resetStoryEntry, setStoryLoaders, type StoryLoaders } from './storyEntry';
import { resetLowGraphics } from './calm';
import { resetPace } from './pace';
import { resetBusy } from './busy';
import { setReloadForTests } from './staleBuild';
import { resetFolds } from './layout';
import type { DemoChain } from '../core';
import { setSceneWaitForTests, startApp } from './app';
import * as ALL from './screens/all';
import { clearBatch, clearMade } from './session';
import { LOCK_WRAPPER, wrapperById } from '../wrappers';
import { forgetScenes, setSceneLoader } from '../wrappers/scenes';
import '../i18n/all';
import { initLang, setLang } from '../i18n';
import type { Lang } from '../i18n';

export const flush = async (n = 6): Promise<void> => {
    for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0));
};

/**
 * The guard of guarded links, for a screen test: the guard's own rules (`server/guard`), with its stores in memory
 * and the test's pretend chain as its chain, behind the same road a page takes to the real one. Nothing is faked
 * but the wire: what a screen is answered is what the real guard would answer.
 */
export interface FakeGuard {
    readonly send: GuardSend;
    /**
     * Every request, in order: the operation and the body as it was sent, and how long it would be waited for when not
     * the usual time. `own`: the page said in its address that it can have a new link's first gift sign for it.
     */
    readonly calls: { op: GuardOp; body: string; wait?: number; own?: true }[];
    /** The guard cannot be reached: every request fails as a broken connection does. */
    down: boolean;
    /** Answer every request with this instead of asking the guard (a refusal, say); null asks the guard. */
    force: unknown;
    /** Ask the guard directly, as another page would (a receiver's, in a later step). */
    ask(op: string, body: unknown, net?: string): Promise<Answer>;
    /** The network the page's own requests come from. */
    net: string;
    /** Seconds the guard's clock stands ahead of this machine's (behind, when negative): a test moves the guard's time with it. */
    skew: number;
    /** Run before each of the page's requests is answered: a test holds an answer back with it, or changes the world first. */
    before: ((op: GuardOp) => void | Promise<void>) | null;
    /** What the guard keeps, as it keeps it: read by a test that must know what the guard drew by chance. */
    readonly store: MemoryStore;
}

export function fakeGuard(chain: DemoChain, more: { readonly proof?: 'try' | 'must'; readonly later?: (work: () => Promise<void>) => void } = {}): FakeGuard {
    const clock = { now: (): number => Math.floor(Date.now() / 1000) + fake.skew };
    /** The places of every link the guard was given, and the coins seen at them by transaction: what `spentOf` answers from. */
    const places = new Set<string>();
    /** The places of the link a `new` on its way names: read for its payments before the guard holds it. */
    let pending: readonly string[] = [];
    const seen = new Map<string, Map<string, string>>();
    /** What each output seen was: its amount and whether it held a token. */
    const held = new Map<string, { sats: bigint; token: boolean }>();
    const projectScript = `76a914${[...parseEcashAddress(PROJECT_ADDRESS)!.hash].map(x => x.toString(16).padStart(2, '0')).join('')}88ac`;
    const addressOf = (pkh: Uint8Array): string => placeOfHash({}, pkh).address;
    const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    const unhex = (s: string): Uint8Array => new Uint8Array(s.match(/../g)!.map(x => parseInt(x, 16)));
    const guardChain: GuardChain = {
        async at(pkh) {
            try {
                const s = await chain.read(addressOf(pkh));
                return { sats: s.coins.reduce((a, c) => a + c.sats, 0n), token: s.hasToken };
            } catch {
                return 'unknown';
            }
        },
        // The pretend chain keeps no outputs by script, so a transaction's outputs are gathered from the coins at the
        // places the guard holds: one seen there is unspent, one seen there before and gone is spent.
        async spentOf(txid) {
            try {
                const now = new Set<string>();
                for (const pkh of places) {
                    const s = await chain.read(addressOf(unhex(pkh)));
                    for (const c of s.coins) {
                        if (c.txid !== txid || c.token) continue;
                        now.add(`${pkh}:${c.outIdx}`);
                        let of = seen.get(txid);
                        if (!of) seen.set(txid, (of = new Map()));
                        of.set(`${pkh}:${c.outIdx}`, pkh);
                    }
                }
                const of = seen.get(txid);
                if (!of) return 'unknown';
                return [...of].map(([key, pkh]) => ({ pkh: unhex(pkh), spent: !now.has(key) }));
            } catch {
                return 'unknown';
            }
        },
        // The same reading, whole: each output's amount and token, whether all of it is final, and what the
        // transaction's own detail says it paid the project.
        async tx(txid) {
            try {
                const now = new Set<string>();
                let final = true;
                for (const pkh of new Set([...places, ...pending])) {
                    const s = await chain.read(addressOf(unhex(pkh)));
                    for (const c of s.coins) {
                        if (c.txid !== txid) continue;
                        if (!c.final) final = false;
                        const key = `${pkh}:${c.outIdx}`;
                        now.add(key);
                        held.set(key, { sats: c.sats, token: c.token });
                        let of = seen.get(txid);
                        if (!of) seen.set(txid, (of = new Map()));
                        of.set(key, pkh);
                    }
                }
                const of = seen.get(txid);
                const d = await chain.detail?.(txid);
                const project = (d?.outputs ?? []).filter(o => o.script === projectScript).map(o => ({ pkh: unhex(projectScript.slice(6, 46)), spent: false, sats: o.sats, token: false }));
                if (!of && project.length === 0) return 'unknown';
                const outputs = [...(of ?? [])].map(([key, pkh]) => ({ pkh: unhex(pkh), spent: !now.has(key), sats: held.get(key)?.sats ?? 0n, token: held.get(key)?.token ?? false }));
                return { final, outputs: [...outputs, ...project] };
            } catch {
                return 'unknown';
            }
        },
    };
    const store = new MemoryStore();
    const guard = makeGuard({ store, marks: new MemoryMarks(clock), entries: new MemoryEntries(), chain: guardChain, clock, random: { bytes: n => crypto.getRandomValues(new Uint8Array(n)) }, salt: new Uint8Array(32).fill(9),
        // A receiver's test leaves a link with the guard the way a giver's page did before links were taken only
        // once paid, and funds it afterwards; a giver's page here sends its payments with the link, as it does now.
        unpaidNew: true, ...more });
    const fake: FakeGuard = {
        calls: [],
        down: false,
        force: null,
        net: 'giver-net',
        skew: 0,
        before: null,
        store,
        ask: (op, body, net = 'other-net') => guard.handle(op, body, net),
        async send(asked, body, wait) {
            // The address of a request may say more than its operation (`?own=1`), as the host reads it.
            const [name, query] = asked.split('?') as [GuardOp, string | undefined];
            const op = name;
            const own = query === 'own=1';
            fake.calls.push({ op, body, ...(wait !== undefined ? { wait } : {}), ...(own ? { own: true as const } : {}) });
            if (fake.before !== null) await fake.before(op);
            if (fake.down) throw new Error('the guard cannot be reached');
            if (fake.force !== null) return fake.force;
            if (op === 'new') {
                try {
                    pending = (JSON.parse(body) as { gifts: { pkh: string }[] }).gifts.map(g => hex(b64urlDecode(g.pkh)!));
                } catch {
                    pending = [];
                }
            }
            const answer = await guard.handleText(op, body, fake.net, own ? { own: true } : undefined);
            if (op === 'new' && 'ok' in answer) for (const g of (JSON.parse(body) as { gifts: { pkh: string }[] }).gifts) places.add(hex(b64urlDecode(g.pkh)!));
            // As it travels: through JSON, like the real answer.
            return JSON.parse(JSON.stringify(answer)) as unknown;
        },
    };
    return fake;
}

export interface Booted {
    root: HTMLElement;
    chain: DemoChain;
    guard: FakeGuard;
    stop: () => void;
}

/**
 * The tests' own way to the wrappers' scenes: a scene is here at once, but only once a screen (or its gate) asks for
 * it (`need`). Nothing is put here ahead: a screen that draws a scene nobody asked for draws the shelf's look instead,
 * and a test that looks at the wrapper sees that.
 */
export function scenesAsAsked(): void {
    forgetScenes();
    setSceneLoader(id => (id === LOCK_WRAPPER.id ? LOCK_WRAPPER : wrapperById(id)));
}

/**
 * The story's files as the tests have them unless a test asks for the real ones: asked for, and never answering. So a
 * test that presses or reaches a story fetches nothing, shows no sheet and leaves the page as it was.
 */
export const NEVER_STORY: StoryLoaders = {
    player: () => new Promise(() => {}),
    story: () => new Promise(() => {}),
    words: () => new Promise(() => {}),
};

/**
 * A link with `download` hands its file over and leaves the page where it is, as a browser does. The test DOM would
 * follow it as a plain link, and the page's address would then be the file's for every test after.
 */
const keepsAddress = new WeakSet<Document>();
function downloadsStayOnPage(): void {
    if (keepsAddress.has(document)) return;
    keepsAddress.add(document);
    document.addEventListener('click', e => {
        if (e.target instanceof Element && e.target.closest('a[download]') !== null) e.preventDefault();
    });
}

export function resetPage(lang: Lang = 'en'): void {
    downloadsStayOnPage();
    scenesAsAsked();
    setSceneWaitForTests(null);
    madeBodies(true);
    try {
        localStorage.clear();
        sessionStorage.clear();
        // Most tests were written for a giver who makes a link each for several gifts: that is the choice remembered
        // here. A new visitor starts on one link for all; the tests of that default clear this word themselves.
        localStorage.setItem('gift.links', 'each');
    } catch {
        /* ignore */
    }
    // No test reaches a network: the page's own picture files (the keepsake art) are simply not there.
    (globalThis as { fetch?: unknown }).fetch = async () => {
        throw new Error('no network in tests');
    };
    clearMade();
    clearBatch();
    forgetTakes();
    forgetPackages();
    forgetGuarded();
    forgetSeat();
    resetCreate();
    resetHome();
    resetStoryEntry();
    setStoryLoaders(NEVER_STORY);
    resetSound();
    resetLowGraphics();
    resetPace();
    forgetSweeps();
    setAbsentWaitForTests(0);
    setLostWaitForTests(0);
    setSwitchJitterForTests(0, 0);
    resetBusy();
    setReloadForTests(null);
    resetFolds();
    history.replaceState(null, '', '/');
    document.body.replaceChildren();
    for (const k of Object.keys(document.documentElement.dataset)) delete document.documentElement.dataset[k];
    initLang();
    // Not stored: the language is forced for the test without touching storage rules.
    if (lang !== 'en') setLang(lang);
    else setLang('en');
    try {
        localStorage.clear();
    } catch {
        /* ignore */
    }
}

/**
 * Start the app. With no gift link in the address bar it opens on the shop;
 * most tests are about what comes after, so by default this steps through the
 * shop's one button to the create screen. `{ stay: true }` stays in the shop.
 */
export function boot(chain: DemoChain = createDemoChain(), opts: { stay?: boolean; guard?: FakeGuard } = {}): Booted {
    const root = document.createElement('div');
    root.id = 'app';
    document.body.append(root);
    // `guard`: a guard made before the page (a link is left with it first, as its giver did), or kept across a reload.
    const guard = opts.guard ?? fakeGuard(chain);
    const stop = startApp(root, chain, undefined, ALL, guard.send);
    if (!opts.stay) (root.querySelector('.screen-home .home-go') as HTMLButtonElement | null)?.click();
    return { root, chain, guard, stop };
}

export function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
    const b = [...root.querySelectorAll('button')].find(x => (x.textContent ?? '').trim() === text);
    if (!b) throw new Error('no button: ' + text);
    return b as HTMLButtonElement;
}

export function type(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Drive the create form: amount, optional wish, press Create. */
export async function createGift(root: HTMLElement, amount = '10', wish = ''): Promise<void> {
    type(root.querySelector('#f-amount') as HTMLInputElement, amount);
    type(root.querySelector('#f-wish') as HTMLTextAreaElement, wish);
    (root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
}

export function stubClipboard(): { written: string[] } {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (s: string) => void written.push(s), readText: async () => '' },
    });
    return { written };
}

/**
 * Every link element under `root`, each as its address, target, rel, text and the class of what holds it. A screen
 * that shows a gift may carry one link only: the fixed one in the line under an XEC amount (`XEC_LINK`).
 */
export function linksIn(root: ParentNode): string[] {
    return [...root.querySelectorAll('a')].map(a => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel'), a.textContent, a.parentElement?.className].join(' | '));
}
export const XEC_LINK = 'https://e.cash | _blank | noopener noreferrer | eCash | note xec-about';

/** The history as a browser keeps it, for a test: the entries up to the one in front, and those Forward would go to. */
export interface FakeHistory {
    /** Each entry's state, the one in front last. */
    readonly states: unknown[];
    /** The entries Back left, the next one for Forward first. */
    readonly ahead: unknown[];
    /** The page's own history again. */
    restore(): void;
}

/**
 * Back and Forward as a browser has them: each moves one entry and says so (`popstate`) a little later, never inside
 * the call; a new entry drops those Forward would have gone to. A reload is a new start of the app on the same
 * entries (stop it, then `boot` again): these stay as they are.
 */
export function fakeHistory(): FakeHistory {
    const proto = Object.getPrototypeOf(history) as History;
    const push = proto.pushState.bind(history);
    const replace = proto.replaceState.bind(history);
    const states: unknown[] = [history.state];
    const ahead: unknown[] = [];
    const said = (): void => queueMicrotask(() => window.dispatchEvent(new PopStateEvent('popstate', { state: history.state })));
    const own: Partial<History> = {
        pushState(s: unknown, u: string, url?: string | URL | null) {
            push(s, u, url);
            states.push(history.state);
            ahead.length = 0;
        },
        replaceState(s: unknown, u: string, url?: string | URL | null) {
            replace(s, u, url);
            states[states.length - 1] = history.state;
        },
        back() {
            if (states.length < 2) return;
            ahead.unshift(states.pop());
            replace(states.at(-1), '');
            said();
        },
        forward() {
            if (ahead.length === 0) return;
            replace(ahead.shift(), '');
            states.push(history.state);
            said();
        },
    };
    for (const [k, f] of Object.entries(own)) Object.defineProperty(history, k, { configurable: true, writable: true, value: f });
    return {
        states,
        ahead,
        restore() {
            for (const k of Object.keys(own)) delete (history as unknown as Record<string, unknown>)[k];
        },
    };
}
