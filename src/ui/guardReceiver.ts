/*
 * A guarded link, as the people it was posted to see it.
 *
 * The posted link carries a secret K that is the key of no gift. The gifts' keys are sealed and kept by the guard, a
 * small server on the page's own domain (`guardClient.ts`), which hands one sealed key to one seat (`guardSeat.ts`)
 * by the giver's rule: at a set time, in rounds, by a draw among those who were there, so many to one network, with
 * a password. This file asks the guard, says what it answered in the page's words, and once a sealed key is handed
 * over opens it with K (and the password), holds the key that comes out against the place the guard named, and gives
 * it to the screen every gift has (`screens/package.ts`), which is not copied here.
 *
 * Fetched only when a guarded link is opened (`guardedGate`), and nothing a giver alone needs is in it.
 *
 * Nothing of the link, the password or a key is ever stored. What this tab remembers (the keys made from a typed
 * password, the gift it was handed) lasts as long as the page, so that a screen drawn again (a change of language)
 * neither asks for the password twice nor asks the guard again.
 *
 * Time: every moment the guard names is a moment of the guard's clock. The page counts down by that clock (told in
 * each `look`), never by the device's, which may be minutes off. A page in the background is not woken on time by a
 * phone, so the page asks again whenever it comes back to the screen, and says to keep it on the screen.
 */
import { placeOfHash } from '../core';
import type { Chain, PackageKey, PackageLink, PackageState } from '../core';
import { guardKeys, openGiftWith } from '../core/guard/gifts';
import type { GuardKeys } from '../core/guard/gifts';
import { HOLD_SEC } from '../core/guard/rule';
import type { RuleWhen } from '../core/guard/rule';
import { PKH_BYTES, canSeal, giftFromWire, lidOf, seatOf } from '../core/guard/seal';
import type { SealedGift } from '../core/guard/seal';
import { b64urlDecode, b64urlEncode } from '../core/link';
import { getLang, localeOf, t } from '../i18n';
import type { BarRow } from './barList';
import { boardEntryFor, closeBoardFor, mineNow } from './boardEntry';
import type { BoardEntry, BoardGift } from './boardEntry';
import { destroyCapsules } from './capsule';
import type { Ctx } from './ctx';
import { clear, h } from './dom';
import type { Dispose } from './dom';
import { guardCall } from './guardClient';
import type { GuardFail } from './guardClient';
import { seatRoot } from './guardSeat';
import { fmtDraw } from './guardWords';
import { layout } from './layout';
import { plate } from './plate';
import type { GuardKit, SharedPart } from './screens/package';
import { makeGroup } from './screens/switch';
import { takeHolds, takenHere, wentToEntered } from './screens/takeHome';
import type { Group } from './screens/switch';
import { stageCard } from './stageCard';
import type { StageCard } from './stageCard';
import { statusBar } from './statusBar';
import { fmtLeft } from './timed';
import { fmtClock } from './timedText';

/** What `look` answers with, read and checked (`server/guard/guard.ts`, `Look`). */
interface Look {
    readonly when: RuleWhen;
    readonly windowSec: number;
    readonly perNet: number;
    readonly password: boolean;
    readonly count: number;
    readonly left: number;
    readonly exact: boolean;
    /** The guard's own clock when it answered. */
    readonly now: number;
    /** The gifts the giver lets everyone see, when the rule has a board. */
    readonly board?: readonly { readonly pkh: Uint8Array; readonly given: boolean }[];
}

/** What `ask` answers with when it does not refuse. */
type Asked =
    | { readonly kind: 'gift'; readonly gift: SealedGift; readonly places: readonly string[]; readonly held: number | null }
    | { readonly kind: 'wait'; readonly t: number; readonly draw: boolean }
    | { readonly kind: 'none' }
    | { readonly kind: 'lost' };

const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

function readWhen(x: unknown): RuleWhen | undefined {
    if (x === null || typeof x !== 'object') return undefined;
    const w = x as { kind?: unknown; t?: unknown; k?: unknown; everySec?: unknown };
    if (w.kind === 'now') return { kind: 'now' };
    if (w.kind === 'at' && isCount(w.t)) return { kind: 'at', t: w.t };
    if (w.kind === 'drip' && isCount(w.t) && isCount(w.k) && w.k > 0 && isCount(w.everySec) && w.everySec > 0) return { kind: 'drip', t: w.t, k: w.k, everySec: w.everySec };
    return undefined;
}

/** A look, or undefined for an answer that is not one: said as a link a newer page made, never guessed at. */
function readLook(a: Record<string, unknown>): Look | undefined {
    const x = a.look;
    if (x === null || typeof x !== 'object') return undefined;
    const l = x as Record<string, unknown>;
    const when = readWhen(l.when);
    if (when === undefined || !isCount(l.windowSec) || !isCount(l.perNet) || typeof l.password !== 'boolean' || !isCount(l.count) || !isCount(l.left) || typeof l.exact !== 'boolean' || !isCount(l.now)) return undefined;
    let board: { pkh: Uint8Array; given: boolean }[] | undefined;
    if (l.board !== undefined) {
        if (!Array.isArray(l.board)) return undefined;
        board = [];
        // A board that marks none of its gifts shows only those handed out: every one on it is such a gift.
        const marks = l.board.some(g => g !== null && typeof g === 'object' && typeof (g as { given?: unknown }).given === 'boolean');
        for (const g of l.board as unknown[]) {
            if (g === null || typeof g !== 'object') return undefined;
            const { pkh, given } = g as { pkh?: unknown; given?: unknown };
            const hash = typeof pkh === 'string' ? b64urlDecode(pkh) : null;
            if (hash === null || hash.length !== PKH_BYTES) return undefined;
            board.push({ pkh: hash, given: marks ? given === true : true });
        }
        // A board never holds more gifts than the link has: one that does is no answer of this guard.
        if (board.length > l.count) return undefined;
    }
    return { when, windowSec: l.windowSec, perNet: l.perNet, password: l.password, count: l.count, left: l.left, exact: l.exact, now: l.now, ...(board !== undefined ? { board } : {}) };
}

function readAsk(a: Record<string, unknown>): Asked | undefined {
    if (a.none === true) return { kind: 'none' };
    // `draw`: the guard entered this seat in a draw that ends then. Said by the guard alone, never worked out here.
    if (isCount(a.wait)) return { kind: 'wait', t: a.wait, draw: a.draw === true };
    if (typeof a.lost === 'string') return { kind: 'lost' };
    if (a.gift === undefined) return undefined;
    const gift = giftFromWire(a.gift);
    if (gift === null || !Array.isArray(a.places)) return undefined;
    const places: string[] = [];
    for (const p of a.places as unknown[]) {
        const hash = typeof p === 'string' ? b64urlDecode(p) : null;
        if (hash === null || hash.length !== PKH_BYTES) return undefined;
        places.push(placeOfHash({}, hash).address);
    }
    return { kind: 'gift', gift, places, held: isCount(a.held) ? a.held : null };
}

/** The gift this tab was handed: its key, opened and held against its place. */
interface Held {
    readonly gift: SealedGift;
    readonly key: PackageKey;
    readonly places: readonly string[];
    /** Until when the guard keeps it for this seat alone (the guard's clock); null: it said no such time. */
    readonly held: number | null;
    /** The gift's screen is the first one of the link this person sees: the line about the server stands on it. */
    readonly first: boolean;
    /** Handed in the stead of a gift that went to somebody else: a line under its slide says why another gift is there. */
    readonly again: boolean;
}

/** The gifts the giver lets everyone see, in the order the guard first named them, and what this page read at their places. */
interface Board {
    readonly gifts: BoardGift[];
    readonly at: Map<string, number>;
    readonly given: boolean[];
    readonly states: (PackageState | null)[];
    readonly queue: number[];
    readonly busy: Set<number>;
    /** Read once more already since the last look: a place that cannot be read is left "not known". */
    readonly again: Set<number>;
    changed: () => void;
}

/** What this tab remembers of one guarded link, under the link as the router holds it. No part of it is ever stored. */
interface Memory {
    keys?: GuardKeys;
    look?: { readonly look: Look; readonly at: number };
    gift?: Held;
    /** The gifts this tab already told the guard were gone: asked once each. */
    readonly lostAsked: Set<number>;
    /** The gifts this tab itself read as there, on the chain: only such a gift can be said lost from here (`lostToAnother`). */
    readonly funded: Set<number>;
    /** A screen before the gift's already carried the line about the server. */
    serverSaid: boolean;
    readonly board: Board;
}
let memories = new WeakMap<PackageLink, Memory>();

/** The longest the page waits, by chance, before it asks at a moment everyone waits for: so that all do not ask in one instant. */
const JITTER_MS = 2000;
let jitterMs = JITTER_MS;
/** A look older than this is made again before the next ask: the clock and the counts are fresh on the screen that follows. */
const LOOK_OLD_MS = 10 * 60_000;
/** A moment further off than this is waited for in steps, with a look at each: a timer of days is not kept to the second. */
const FAR_MS = 6 * 3600_000;
/** Places of the board read at once. */
const READS_AT_ONCE = 3;
/** The device's clock and the page's own timer a second apart by more than this: the device slept, and the countdown is behind. */
const SLEPT_MS = 2000;
/** No hold is longer than HOLD_SEC: a moment named further off than that and this much is not said to the reader. */
const HELD_SLACK_SEC = 86_400;

/** For tests: nothing remembered, and the wait by chance as it is on a real page. */
export function forgetGuarded(): void {
    memories = new WeakMap();
    jitterMs = JITTER_MS;
}
/** For tests: the longest wait by chance before an ask, in milliseconds. */
export function setGuardJitterForTests(ms: number): void {
    jitterMs = ms;
}

/** A moment as the hour and minute, with its day when that is not today. */
function fmtAt(sec: number): string {
    const d = new Date(sec * 1000);
    const today = new Date();
    if (d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()) return fmtClock(sec);
    try {
        return `${fmtClock(sec)}, ${new Intl.DateTimeFormat(localeOf(getLang()), { day: 'numeric', month: 'long' }).format(d)}`;
    } catch {
        return fmtClock(sec);
    }
}

function pump(b: Board, chain: Chain): void {
    while (b.busy.size < READS_AT_ONCE && b.queue.length > 0) {
        const i = b.queue.shift()!;
        b.busy.add(i);
        void chain
            .read(b.gifts[i]!.place.address)
            .then(
                s => {
                    b.states[i] = s;
                },
                () => {
                    if (b.again.has(i)) return;
                    b.again.add(i);
                    b.queue.push(i);
                },
            )
            .then(() => {
                b.busy.delete(i);
                b.changed();
                pump(b, chain);
            });
    }
}

type Timed = 'draw' | 'turn' | 'full';
type Scene =
    | { readonly s: 'load'; readonly text: 'gd.load' | 'gd.busy' | 'gd.draw.reading' }
    | { readonly s: 'pw'; readonly wrong: boolean }
    | { readonly s: 'lock'; readonly until: number }
    /** `bar`: the gifts are known to be paid for, so their count is said. */
    | { readonly s: 'before'; readonly t: number; readonly bar: boolean }
    | { readonly s: Timed; readonly t: number }
    | { readonly s: 'network' | 'none' | 'unfunded' | 'unknown' | 'down' | 'cannot' };

export function mountGuarded(root: HTMLElement, ctx: Ctx, link: PackageLink, kit: GuardKit): Dispose {
    const K = link.secret;
    let lid: Uint8Array;
    try {
        lid = lidOf(K);
    } catch {
        return kit.invalid(root, ctx, false);
    }
    const lidText = b64urlEncode(lid);
    let mem = memories.get(link);
    if (mem === undefined) {
        mem = { lostAsked: new Set(), funded: new Set(), serverSaid: false, board: { gifts: [], at: new Map(), given: [], states: [], queue: [], busy: new Set(), again: new Set(), changed: () => {} } };
        memories.set(link, mem);
    }
    const m = mem;
    const b = m.board;

    let gone = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ticker: ReturnType<typeof setInterval> | undefined;
    let leadTimer: ReturnType<typeof setTimeout> | undefined;
    /** Asks in a row that the guard was too busy for. */
    let busyTries = 0;
    /** What was typed as the password, while the form is on screen: put back after a wrong try, and nowhere else. */
    let typed = '';

    let plain: { readonly card: StageCard; readonly plateEl: HTMLElement; readonly below: HTMLElement } | null = null;
    let scene: Scene | null = null;
    let giftOff: Dispose | null = null;
    let grp: Group | null = null;
    let otherOff: Dispose | null = null;
    /** The gift on screen is gone: the bar that says how many are left stands beside it. */
    let barOn = false;

    const bar = statusBar({ live: false });
    bar.hide();
    let entry: BoardEntry | null = null;

    /** The guard's clock now, as far as this page knows it: what the last look said, and the time gone by here since. */
    const serverNow = (): number => (m.look === undefined ? Date.now() / 1000 : m.look.look.now + (performance.now() - m.look.at) / 1000);

    // --- The bar and the board: what a look says of the link's gifts.
    const rows = (): BarRow[] | null =>
        b.gifts.length === 0
            ? null
            : b.gifts.map((g, i): BarRow => {
                  const k = b.states[i]?.kind;
                  // Read, and nothing was ever there: said as not funded, which is known, and not as "not known".
                  return { address: g.place.address, st: k === 'funded' ? 'there' : k === 'taken' ? 'taken' : 'unknown', sats: null, given: b.given[i] === true, unpaid: k === 'empty' };
              });
    function paintBar(): void {
        const l = m.look?.look;
        if (gone || l === undefined || !barOn) return;
        const list = rows();
        bar.set(l.left > 0 ? { g: 'left', k: l.left, n: l.count, about: !l.exact, list } : { g: 'none', list });
        bar.setTab(entry?.tab ?? null);
        bar.fit();
    }
    const enqueue = (i: number): void => {
        if (!b.busy.has(i) && !b.queue.includes(i)) b.queue.push(i);
    };
    b.changed = () => {
        if (gone) return;
        entry?.update();
        paintBar();
    };
    function noteBoard(): void {
        const l = m.look?.look;
        if (l?.board === undefined) return;
        b.again.clear();
        for (const g of l.board) {
            const id = b64urlEncode(g.pkh);
            let i = b.at.get(id);
            if (i === undefined) {
                i = b.gifts.length;
                b.at.set(id, i);
                b.gifts.push({ place: placeOfHash({}, g.pkh), named: true });
                b.states.push(null);
                b.given.push(g.given);
            } else b.given[i] = g.given;
            // Read what was never read; and again a gift somebody was handed, which may have been taken home since.
            const s = b.states[i];
            if (s === null || s === undefined || (g.given && s.kind !== 'taken')) enqueue(i);
        }
        if (b.gifts.length > 0 && entry === null) {
            entry = boardEntryFor(b, () => ({
                // The board draws its nicknames from the link's public name: the posted secret is never handed on.
                link: { ...link, secret: lid },
                chain: ctx.chain,
                gifts: b.gifts,
                state: i => b.states[i] ?? null,
                partial: false,
                pageReads: () => true,
                pageBusy: i => b.busy.has(i) || b.queue.includes(i),
                reread() {
                    b.again.clear();
                    b.states.forEach((s, i) => {
                        if (s === null) enqueue(i);
                    });
                    pump(b, ctx.chain);
                },
            }));
        }
        pump(b, ctx.chain);
        entry?.update();
    }

    // --- The screens before a gift.
    function leaveAll(): void {
        clearInterval(ticker);
        clearTimeout(leadTimer);
        if (grp !== null) grp.view = null;
        grp = null;
        giftOff?.();
        giftOff = null;
        otherOff?.();
        otherOff = null;
        plain?.card.destroy();
        plain = null;
        destroyCapsules();
        clear(root);
    }
    function ensurePlain(): NonNullable<typeof plain> {
        if (plain !== null) return plain;
        leaveAll();
        const def = kit.cover(link);
        const card = stageCard(def);
        const plateEl = plate(card, def);
        const below = h('div', { class: 'below', 'aria-live': 'polite' });
        root.append(h('section', { class: 'screen screen-package' }, layout({ kind: 'package', plate: plateEl, body: [below] })));
        plain = { card, plateEl, below };
        return plain;
    }
    function invalid(): void {
        clearTimeout(timer);
        leaveAll();
        scene = null;
        otherOff = kit.invalid(root, ctx, true);
    }

    const scam = (): HTMLElement => h('p', { class: 'warning danger scam' }, t('pkg.empty.scam'));
    type Key = Parameters<typeof t>[0];
    const title = (key: Key, vars?: Record<string, string | number>): HTMLElement => h('p', { class: 'state-title' }, t(key, vars));
    const next = (key: Key, vars?: Record<string, string | number>): HTMLElement => h('p', { class: 'state-next' }, t(key, vars));
    const button = (key: Key, press: () => void): HTMLElement => h('div', null, h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: press }, t(key)));
    const serverLine = (): HTMLElement => h('p', { class: 'note' }, t('gd.server'));
    const barBlock = (): HTMLElement => h('div', { class: 'many-head' }, bar.el);
    const fresh = (): void => void round({ fresh: true });
    /** The look says of a password what the link itself says: one that does not is no answer about this link. */
    const fits = (l: Look): boolean => l.password === (link.guarded?.password === true);

    /** A block that counts down to `to` on the guard's clock. Only its figure changes as the seconds pass. */
    function countdown(to: number, label: string, certain: string, around: string): HTMLElement {
        const figure = h('p', { class: 'timed-count', role: 'timer', 'aria-live': 'off' });
        const paint = (): void => {
            const left = Math.max(0, Math.ceil(to - serverNow()));
            const two = (n: number): string => String(n).padStart(2, '0');
            const text = left < 3600 ? `${two(Math.floor(left / 60))}:${two(left % 60)}` : fmtLeft(left);
            if (figure.textContent === text) return;
            figure.textContent = text;
            // On one line whatever its length, as the figure of a timed gift is.
            figure.style.setProperty('--chars', String(Math.max(8, [...text].length)));
        };
        paint();
        clearInterval(ticker);
        // The guard's clock is counted on from the last look by the page's own timer (`serverNow`), which stands
        // still while a device sleeps: the figure would then be behind by the length of the sleep, and the moment
        // missed. The device's clock does not stand still, so a second in which the two moved apart is such a sleep
        // (or a clock that was set): the guard is looked at afresh, which sets the count right, and asked.
        let wall = Date.now();
        let mono = performance.now();
        ticker = setInterval(() => {
            const w = Date.now();
            const p = performance.now();
            const apart = Math.abs(w - wall - (p - mono));
            wall = w;
            mono = p;
            if (apart > SLEPT_MS) void round({ fresh: true, quiet: true });
            paint();
        }, 1000);
        return h('div', { class: 'stack timed' }, h('p', { class: 'label timed-label' }, label), figure, h('p', { class: 'strong timed-certain' }, certain), h('p', { class: 'note timed-around' }, around));
    }

    function passwordForm(look: Look, wrong: boolean): HTMLElement[] {
        const input = h('input', {
            id: 'gd-pw',
            class: wrong ? 'input input--bad' : 'input',
            type: 'text',
            autocomplete: 'off',
            autocapitalize: 'off',
            autocorrect: 'off',
            spellcheck: 'false',
            enterkeyhint: 'go',
            'aria-describedby': 'gd-pw-wrong',
        });
        input.value = typed;
        const said = h('p', { id: 'gd-pw-wrong', class: 'field-msg field-msg--bad riddle-wrong', role: 'alert' }, wrong ? t('gd.pw.wrong') : '');
        const go = h('button', { type: 'submit', class: 'btn btn-primary' }, t('pkg.riddle.submit'));
        const form = h('form', { class: 'riddle-form', novalidate: '' }, h('div', { class: 'field' }, h('label', { class: 'label', for: 'gd-pw' }, t('guard.pw.label')), input, said), scam(), go);
        input.addEventListener('input', () => {
            typed = input.value;
        });
        form.addEventListener('submit', e => {
            e.preventDefault();
            if (running || go.disabled) return;
            typed = input.value;
            go.disabled = true;
            go.textContent = t('gd.pw.working');
            void guardKeys(K, typed).then(
                keys => {
                    if (gone) return;
                    m.keys = keys;
                    void round({ quiet: true });
                },
                // Too short to be a password of this page: wrong, and the guard is not asked.
                () => {
                    if (!gone) put({ s: 'pw', wrong: true });
                },
            );
        });
        const w = look.when;
        const body = w.kind !== 'now' && serverNow() < w.t ? next('gd.pw.body.at', { time: fmtAt(w.t) }) : next('gd.pw.body');
        return [title('gd.pw.title'), body, form, serverLine()];
    }

    /** Put a screen. The same one again (the guard said the same as before) is left as it stands. */
    function put(sc: Scene): void {
        if (gone) return;
        const same = plain !== null && scene !== null && sc.s !== 'load' && sc.s !== 'pw' && JSON.stringify(scene) === JSON.stringify(sc);
        scene = sc;
        if (same) return paintBar();
        const p = ensurePlain();
        clearInterval(ticker);
        const look = m.look?.look;
        const dim = sc.s === 'lock' || sc.s === 'network' || sc.s === 'none' || sc.s === 'unfunded' || sc.s === 'unknown' || sc.s === 'cannot';
        p.plateEl.classList.toggle('plate--dim', dim);
        barOn = false;
        let nodes: HTMLElement[];
        const keep = t('gd.wait.auto');
        switch (sc.s) {
            case 'load':
                nodes = [h('p', { class: 'loading' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), h('span', null, t(sc.text)))];
                break;
            case 'pw':
                m.serverSaid = true;
                nodes = look === undefined ? [] : passwordForm(look, sc.wrong);
                break;
            case 'lock':
                nodes = [title('gd.lock.title'), next('gd.lock.body', { time: fmtAt(sc.until) }), scam()];
                break;
            case 'before': {
                m.serverSaid = true;
                // Before its time nothing is handed out, so the guard has read no place: until it was told what paid
                // for the gifts and saw every one paid, its count is of keys, not of gifts that are there. No figure
                // is said of gifts that may not be paid for.
                barOn = sc.bar;
                const len = look?.windowSec ?? 0;
                nodes = [
                    title(look?.when.kind === 'drip' ? 'gd.wait.title.drip' : 'gd.wait.title', { time: fmtAt(sc.t) }),
                    countdown(sc.t, t('gd.left.label'), len > 0 ? t('gd.wait.draw', { len: fmtDraw(len) }) : t('gd.wait.first'), keep),
                    ...(sc.bar ? [barBlock()] : []),
                    serverLine(),
                    scam(),
                ];
                break;
            }
            case 'draw':
                nodes = [title('gd.draw.title'), countdown(sc.t, t('gd.draw.label'), t('gd.draw.in'), t('gd.draw.same', { len: fmtDraw(look?.windowSec ?? 0) })), scam()];
                break;
            case 'turn':
                barOn = true;
                nodes = [title('gd.turn.title'), countdown(sc.t, t('gd.turn.label'), t('gd.turn.taken'), t('gd.turn.next', { min: HOLD_SEC / 60 })), barBlock(), scam()];
                break;
            case 'full':
                nodes = [title('gd.turn.title'), countdown(sc.t, t('gd.turn.label'), t('gd.full.taken'), t('gd.full.next')), scam()];
                break;
            case 'network':
                barOn = true;
                nodes = [title('gd.net.title'), next('gd.net.body', { n: look?.perNet ?? 1 }), barBlock(), h('p', { class: 'note' }, t('gd.net.try')), button('common.retry', fresh), scam()];
                break;
            case 'none':
                nodes = [title('pkg.many.none.short'), next('gd.none.body'), button('take.check', fresh), scam()];
                break;
            case 'unfunded':
                nodes = [title('pkg.empty'), next('pkg.empty.next'), button('take.check', fresh), scam()];
                break;
            case 'unknown':
                nodes = [title('gd.unknown.title'), next('gd.unknown.body'), scam()];
                break;
            case 'down':
                nodes = [title('gd.down.title'), next('gd.down.body'), button('common.retry', fresh), scam()];
                break;
            case 'cannot':
                // Nothing to press: asking again from this browser cannot end otherwise.
                nodes = [title('gd.cannot.title'), next('gd.cannot.body'), scam()];
                break;
        }
        if (!barOn) bar.hide();
        p.below.replaceChildren(...nodes);
        paintBar();
        if (sc.s === 'pw') p.below.querySelector<HTMLInputElement>('#gd-pw')?.focus({ preventScroll: true });
    }

    // --- Asking the guard.
    /**
     * What a wait until `t` is: the seat is in a draw that ends then, the link's time has not come, or it is not its
     * turn yet. A draw is one only when the guard says this seat is in it: the end of a draw and the lapse of
     * somebody's promise can be the same moment, and a seat told "you are in this draw" must be in one.
     */
    function waitScene(look: Look, a: { readonly t: number; readonly draw: boolean }): Scene {
        const w = look.when;
        if (a.draw) return { s: 'draw', t: a.t };
        if (w.kind !== 'now' && a.t === w.t) return { s: 'before', t: a.t, bar: look.exact };
        return { s: 'turn', t: a.t };
    }

    /** Ask again at `at` on the guard's clock, a moment later by chance. */
    function schedule(at: number, then: () => void): void {
        clearTimeout(timer);
        const ms = (at - serverNow()) * 1000;
        if (ms > FAR_MS) {
            timer = setTimeout(() => void refresh().then(() => !gone && schedule(at, then)), FAR_MS);
            return;
        }
        // A moment that is already past (the guard named it a moment ago): not asked again in the same instant.
        timer = setTimeout(then, (ms > 0 ? ms : 2000) + Math.random() * jitterMs);
    }

    /** A look alone: the clock, the counts and the board. What cannot be asked now is left as it was. */
    async function refresh(): Promise<void> {
        const r = await guardCall(ctx.guard, 'look', JSON.stringify({ lid: lidText }), readLook);
        if (gone || !r.ok || !fits(r.value)) return;
        m.look = { look: r.value, at: performance.now() };
        noteBoard();
        // The gifts became known as paid for (or no longer are) while the page waits for the time: the bar follows.
        if (scene?.s === 'before' && scene.bar !== r.value.exact) put({ ...scene, bar: r.value.exact });
        paintBar();
    }

    function failed(r: GuardFail, o: Opts): void {
        if (r.why === 'unreachable') return put({ s: 'down' });
        if (r.why === 'strange') return invalid();
        if (r.why === 'busy') {
            if (o.quiet !== true || scene === null) put({ s: 'load', text: 'gd.busy' });
            const wait = Math.min(30_000, 2000 * 2 ** busyTries++) + Math.random() * jitterMs;
            clearTimeout(timer);
            timer = setTimeout(() => void round({ ...o, fresh: false }), wait);
            return;
        }
        if (r.why !== 'refused') return;
        switch (r.reason) {
            case 'password':
                // A link whose guard asks no password never refuses for one: an answer this page does not know.
                if (m.look?.look.password !== true) return invalid();
                if (r.until !== undefined) {
                    const until = r.until;
                    // The wait over, the form comes back with what was typed in it, and the person sends it: the page
                    // does not ask by itself, so that every try of a password is one a person made.
                    delete m.keys;
                    put({ s: 'lock', until });
                    return schedule(until, () => put({ s: 'pw', wrong: false }));
                }
                delete m.keys;
                return put({ s: 'pw', wrong: true });
            case 'network':
                return put({ s: 'network' });
            case 'unfunded':
                return put({ s: 'unfunded' });
            case 'unknown':
                return put({ s: 'unknown' });
            case 'full': {
                if (r.until === undefined) return invalid();
                put({ s: 'full', t: r.until });
                return schedule(r.until, () => void round({ quiet: true }));
            }
            default:
                return invalid();
        }
    }

    interface Opts {
        /** Look first, whatever the age of the last look. */
        readonly fresh?: boolean;
        /** Leave the screen as it is while the guard is asked. */
        readonly quiet?: boolean;
        /** The ask follows the end of a draw: said as reading its result. */
        readonly draw?: boolean;
    }
    const askBody = (keys: GuardKeys, password: boolean, lost?: number): string =>
        JSON.stringify({ lid: lidText, kProof: b64urlEncode(keys.kProof), seat: b64urlEncode(seatOf(seatRoot(), lid)), ...(password ? { pwProof: b64urlEncode(keys.pwProof) } : {}), ...(lost !== undefined ? { lost } : {}) });

    /** One round: a look when one is due, then one ask, and the screen its answer calls for. Never two at once. */
    async function round(o: Opts): Promise<void> {
        if (gone || running || m.gift !== undefined) return;
        running = true;
        clearTimeout(timer);
        try {
            await run(o);
        } catch {
            // Whatever went wrong on the way, "asking the server" must not stand for good: said as not asked, with a
            // way to try again.
            if (!gone && m.gift === undefined) put({ s: 'down' });
        } finally {
            running = false;
        }
    }

    /**
     * The gift of an answer, as this tab holds it: its key opened and held against its place, its link's places noted.
     * Null for a sealed key that does not open or opens to another place's key, and for places that do not hold the
     * gift's own: nothing of such an answer is shown, and nothing is ever signed with what came out of it.
     */
    async function adopt(keys: GuardKeys, a: Extract<Asked, { kind: 'gift' }>, again: boolean): Promise<Held | null> {
        const key = await openGiftWith(keys, a.gift);
        if (key === null || !kit.avoid(a.places, placeOfHash({}, a.gift.pkh).address)) return null;
        // A hold ends HOLD_SEC after the gift was handed out. A moment far beyond that is not one this guard names:
        // the gift is shown as kept for nobody, rather than a promise put on screen that no guard made.
        const held = a.held !== null && a.held <= serverNow() + HOLD_SEC + HELD_SLACK_SEC ? a.held : null;
        return { gift: a.gift, key, places: a.places, held, first: !again && !m.serverSaid, again };
    }
    async function run(o: Opts): Promise<void> {
        if (o.quiet !== true || scene === null) put({ s: 'load', text: o.draw === true ? 'gd.draw.reading' : 'gd.load' });
        if (o.fresh === true || m.look === undefined || performance.now() - m.look.at > LOOK_OLD_MS) {
            const r = await guardCall(ctx.guard, 'look', JSON.stringify({ lid: lidText }), readLook);
            if (gone) return;
            if (!r.ok) return failed(r, o);
            // A link that says it has a password and a guard that asks none (or the other way round): not this link's guard.
            if (!fits(r.value)) return invalid();
            m.look = { look: r.value, at: performance.now() };
            noteBoard();
        }
        const look = m.look!.look;
        if (look.password && m.keys === undefined) return put({ s: 'pw', wrong: false });
        if (m.keys === undefined) {
            m.keys = await guardKeys(K);
            if (gone) return;
        }
        const keys = m.keys;
        const r = await guardCall(ctx.guard, 'ask', askBody(keys, look.password), readAsk);
        if (gone) return;
        if (!r.ok) return failed(r, o);
        busyTries = 0;
        const a = r.value;
        if (a.kind === 'none') return put({ s: 'none' });
        if (a.kind === 'lost') return invalid();
        if (a.kind === 'wait') {
            const sc = waitScene(look, a);
            put(sc);
            return schedule(a.t, () => void round({ quiet: sc.s !== 'draw', draw: sc.s === 'draw' }));
        }
        const held = await adopt(keys, a, false);
        if (gone) return;
        // An answer this page can do nothing with, and asking again would bring the same: said as a link a newer page
        // made, not as a connection to check.
        if (held === null) return invalid();
        typed = '';
        m.gift = held;
        showGift();
    }

    // --- The gift.
    function showGift(): void {
        const g = m.gift;
        if (gone || g === undefined) return;
        clearTimeout(timer);
        leaveAll();
        scene = null;
        barOn = false;
        bar.hide();
        const own = placeOfHash({}, g.gift.pkh).address;
        // The gift is never sent to another gift of its own link. (Checked when the gift was adopted; noted again for a
        // screen drawn again.)
        kit.avoid(g.places, own);
        const lead = h('p', { class: 'lead' });
        /** The line with the small print that says until when the gift is kept, while it is on screen. */
        let fine: HTMLElement | null = null;
        const kept = (): boolean => g.held !== null && serverNow() < g.held;
        const paintLead = (): void => {
            lead.textContent = kept() ? t('gd.held', { time: fmtAt(g.held!) }) : t('gd.held.over');
        };
        paintLead();
        if (kept()) {
            const flip = (): void => {
                if (gone) return;
                if (kept()) leadTimer = setTimeout(flip, Math.min(FAR_MS, Math.max(1000, (g.held! - serverNow()) * 1000)));
                else {
                    paintLead();
                    // The hold is over on the open gift too: the line that named its end goes.
                    fine?.remove();
                    fine = null;
                }
            };
            leadTimer = setTimeout(flip, Math.max(1000, (g.held! - serverNow()) * 1000));
        }
        const part: SharedPart = {
            lead,
            bar,
            more: h('div', { hidden: true }),
            none: () => false,
            opens: () => false,
            onState(kind, state) {
                if (gone) return;
                if (kind === 'funded') m.funded.add(g.gift.i);
                if (kind !== 'taken') {
                    barOn = false;
                    return bar.hide();
                }
                // Gone: how many are left stands beside it, and the guard is told, once, in case it has another for
                // this seat; but only of a gift that went to somebody else.
                barOn = true;
                paintBar();
                void refresh();
                if (!m.lostAsked.has(g.gift.i) && lostToAnother(g, own, state)) {
                    m.lostAsked.add(g.gift.i);
                    void askLost(g, 0);
                }
            },
            check() {
                void refresh();
            },
            hold() {},
            board: () => entry?.compact() ?? null,
            note(open) {
                if (!open) return g.again ? h('p', { class: 'note' }, t('gd.again')) : g.first ? serverLine() : null;
                fine = kept() ? h('p', { class: 'note' }, t('gd.held.note', { time: fmtAt(g.held!) })) : null;
                return fine;
            },
        };
        const group = makeGroup(ctx.chain, [g.key], [placeOfHash({}, g.gift.pkh)], false);
        // One gift, so nothing ever takes its place from here: another gift comes only from the guard (`askLost`).
        group.view = { moveTo() {}, ended: () => showGift(), none() {} };
        grp = group;
        giftOff = kit.gift(root, ctx, link, g.key, part, { grp: group, gi: 0 });
    }

    /**
     * The gift on screen is taken: did it go to somebody else? Only then is the guard told "lost". The page speaks
     * only of what it read itself: where it cannot know, it does not ask.
     *
     * Not asked for a gift taken home from this tab (or whose take from here is still under way), nor for one that
     * went to an address this browser knows as the reader's own. And not for a gift this tab never read as there:
     * a link opened again after its gift went home shows that gift already taken, and no memory of the take is left
     * (nothing of a gift is ever stored).
     */
    function lostToAnother(g: Held, address: string, state: PackageState): boolean {
        if (takenHere(address) !== null || takeHolds(address) || wentToEntered(address)) return false;
        if (state.takenBy !== undefined && mineNow().has(state.takenBy.script)) return false;
        return m.funded.has(g.gift.i);
    }

    /**
     * The gift on screen is gone. The guard is told which, and gives another only where it made the race itself (it
     * had offered the same gift to a second seat), once for a seat. Anything else leaves the screen as it is.
     */
    async function askLost(g: Held, tries: number): Promise<void> {
        const look = m.look?.look;
        if (gone || m.gift !== g || m.keys === undefined || look === undefined) return;
        const keys = m.keys;
        const r = await guardCall(ctx.guard, 'ask', askBody(keys, look.password, g.gift.i), readAsk);
        if (gone || m.gift !== g) return;
        const later = (ms: number): void => {
            clearTimeout(timer);
            timer = setTimeout(() => void askLost(g, tries + 1), ms + Math.random() * jitterMs);
        };
        if (!r.ok) {
            if ((r.why === 'busy' || r.why === 'unreachable') && tries < 3) later(4000 * 2 ** tries);
            return;
        }
        // A draw is open: nothing is handed out until it ends.
        if (r.value.kind === 'wait') return tries < 3 ? later(Math.max(1000, (r.value.t - serverNow()) * 1000)) : undefined;
        if (r.value.kind !== 'gift') return;
        const held = await adopt(keys, r.value, true);
        if (gone || m.gift !== g || held === null) return;
        m.gift = held;
        showGift();
    }

    // A phone does not wake a page in the background on time: back on the screen, the page asks at once.
    const onVisible = (): void => {
        if (gone || document.visibilityState !== 'visible' || m.gift !== undefined || scene === null) return;
        const s = scene.s;
        if (s === 'lock') {
            const until = scene.until;
            void refresh().then(() => {
                if (gone || scene?.s !== 'lock' || serverNow() < until) return;
                clearTimeout(timer);
                put({ s: 'pw', wrong: false });
            });
            return;
        }
        if (s === 'down') return void round({ fresh: true });
        if (s === 'before' || s === 'draw' || s === 'turn' || s === 'full' || s === 'unfunded' || (s === 'load' && scene.text === 'gd.busy')) void round({ fresh: true, quiet: true });
    };
    document.addEventListener('visibilitychange', onVisible);

    if (m.gift !== undefined) {
        // A screen drawn again: the gift this tab was handed, with no new ask.
        showGift();
        void refresh();
    } else if (!canSeal()) {
        // A sealed key is opened by the browser's own cipher and by nothing else. Without it no gift could be opened,
        // so none is asked for (an ask would hand this seat a gift it cannot open and keep it from others for the
        // hold), and it is said as what it is, not as a connection to check.
        put({ s: 'cannot' });
    } else void round({ fresh: true });

    return () => {
        gone = true;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', onVisible);
        closeBoardFor(b);
        b.changed = () => {};
        leaveAll();
        bar.destroy();
    };
}
