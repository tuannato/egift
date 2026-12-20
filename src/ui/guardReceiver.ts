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
 *
 * A guard that is busy or cannot be reached is asked again by the page itself (`tryAgain`), and the ask at a moment the
 * page counts down to is made whatever happened before it.
 *
 * Names taken ahead (`Look.early`): before a set time with a draw, a press puts this browser's seat in that draw, and
 * the person comes back once it is drawn, with the same browser. Only where the browser keeps the seat is the press
 * offered (`guardCheckin.ts`); the guard says on return whether the seat was in the draw (`in`), and whether a win it
 * held for it lapsed (`lapsed`).
 */
import { FLOOR_SATS, placeOfHash, tokenOnly } from '../core';
import type { Chain, PackageKey, PackageLink, PackageState } from '../core';
import { guardKeys, openGiftWith } from '../core/guard/gifts';
import type { GuardKeys } from '../core/guard/gifts';
import { HOLD_SEC, comeBackOf, freeFrom } from '../core/guard/rule';
import type { RuleWhen } from '../core/guard/rule';
import { PKH_BYTES, canSeal, giftFromWire, lidOf, seatOf } from '../core/guard/seal';
import type { SealedGift } from '../core/guard/seal';
import { b64urlDecode, b64urlEncode } from '../core/link';
import { getLang, localeOf, t } from '../i18n';
import type { BarRow } from './barList';
import { boardEntryFor, closeBoardFor, mineNow } from './boardEntry';
import type { BoardEntry, BoardGift } from './boardEntry';
import { destroyCapsules } from './capsule';
import type { StoryHold } from './story';
import { isStoryOpen, storyScreen } from './storyEntry';
import type { Ctx } from './ctx';
import { clear, h, svg } from './dom';
import type { Dispose } from './dom';
import { appOf, icsOf, keepsName, saveIcs } from './guardCheckin';
import { GUARD_WAIT_MS, guardCall } from './guardClient';
import type { GuardFail } from './guardClient';
import { roundsLine, roundsOf } from './guardRounds';
import type { RoundsLine } from './guardRounds';
import { seatKept, seatRoot } from './guardSeat';
import { fmtDraw, fmtSpan } from './guardWords';
import { layout } from './layout';
import { plate } from './plate';
import type { GuardKit, SharedPart } from './screens/package';
import { makeGroup } from './screens/switch';
import { takeHolds, takenHere, wentToEntered } from './screens/takeHome';
import type { Group } from './screens/switch';
import { stageCard } from './stageCard';
import type { StageCard } from './stageCard';
import { statusBar } from './statusBar';
import type { BarState } from './statusBar';
import { fmtLeft } from './timed';
import { fmtClock, fmtEnd } from './timedText';
import { waitRoom } from './waitRoom';

/** What `look` answers with, read and checked (`server/guard/guard.ts`, `Look`). */
interface Look {
    readonly when: RuleWhen;
    readonly windowSec: number;
    readonly perNet: number;
    readonly password: boolean;
    readonly count: number;
    readonly left: number;
    readonly exact: boolean;
    /** Of those left, how many nobody was handed yet, where the guard says it. */
    readonly free?: number;
    /** The guard's own clock when it answered. */
    readonly now: number;
    /** The gifts the giver lets everyone see, when the rule has a board. */
    readonly board?: readonly { readonly pkh: Uint8Array; readonly given: boolean }[];
    /** How long a handed gift is kept for its receiver, and a draw's winner has to come, in seconds. */
    readonly holdSec: number;
    /** With rounds: a share is counted for each round; and what is left after them is free for all, or handed to nobody new. */
    readonly each: boolean;
    readonly after: boolean;
    readonly stop: boolean;
    /** A browser may have one gift after another, within the number per network. */
    readonly seat: boolean;
    /** The end the giver set, on the guard's clock: from then on nobody new is handed a gift. */
    readonly end?: number;
    /** The wrapper the guard read as paid for in the link's own payment, where it says one: what the plain screen may wear. */
    readonly wrapper?: string;
    /** Names are taken ahead of the set time's draw, from this many seconds before it (`rule.early`). */
    readonly early?: number;
}

/** A wrapper's id, as a link spells one. */
const WRAPPER_ID = /^[a-z0-9-]{1,24}$/;

/**
 * A draw in numbers, as the guard tells it with a wait that follows the draw and with a gift its promise hands: when its
 * window ended (`end`, the moment its seats were told to ask at), how many seats it drew among (`entries`), how many
 * gifts it had room for (`gifts`), and how many gifts are in somebody's hands at that answer (`holding`).
 */
interface Drawn {
    readonly end: number;
    readonly entries: number;
    readonly gifts: number;
    readonly holding: number;
}

/** What `ask` answers with when it does not refuse. */
type Asked =
    | { readonly kind: 'gift'; readonly gift: SealedGift; readonly places: readonly string[]; readonly held: number | null; readonly second: boolean; readonly gone: boolean; readonly more: number | null; readonly drawn?: Drawn; readonly in: boolean }
    /** `in`: where names are taken ahead, the seat was in the draw whose numbers come with it (said by the guard alone). */
    | { readonly kind: 'wait'; readonly t: number; readonly draw: boolean; readonly kept: boolean; readonly drawn?: Drawn; readonly in: boolean }
    /**
     * `over`: the link's end has passed, or the rounds are over, and it hands out nothing more. `lapsed`: where names
     * are taken ahead, this seat won the draw and did not come while its gift was kept for it.
     */
    | { readonly kind: 'none'; readonly over: boolean; readonly lapsed: boolean }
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
    // Said only when the giver chose another length than the usual one. Words on a screen hang on it and nothing else,
    // so one that cannot be right is passed over: it is no reason to refuse the link.
    const holdSec = isCount(l.holdSec) && l.holdSec >= 60 && l.holdSec <= HOLD_MOST_SEC ? l.holdSec : HOLD_SEC;
    // Only a picture hangs on the wrapper: one that is not an id is passed over, never a reason to refuse the look.
    const wrapper = typeof l.wrapper === 'string' && WRAPPER_ID.test(l.wrapper) ? l.wrapper : undefined;
    // Only a set time with a draw takes names ahead: said of any other link, it is passed over.
    const early = isCount(l.early) && l.early > 0 && when.kind === 'at' && l.windowSec > 0 && l.early < when.t ? l.early : undefined;
    return { when, windowSec: l.windowSec, perNet: l.perNet, password: l.password, count: l.count, left: l.left, exact: l.exact, now: l.now, holdSec, each: l.each === 'round', after: l.after === 'free', stop: l.after === 'stop', seat: l.seat === 'any', ...(isCount(l.end) ? { end: l.end } : {}), ...(isCount(l.free) ? { free: l.free } : {}), ...(board !== undefined ? { board } : {}), ...(wrapper !== undefined ? { wrapper } : {}), ...(early !== undefined ? { early } : {}) };
}

/**
 * A draw's numbers, or undefined. Only words on a screen hang on them: four counts or nothing, and never a reason to
 * refuse the answer they came with (a guard from before them sends none).
 */
function readDrawn(x: unknown): Drawn | undefined {
    if (x === null || typeof x !== 'object') return undefined;
    const d = x as Record<string, unknown>;
    return isCount(d.end) && isCount(d.entries) && isCount(d.gifts) && isCount(d.holding) ? { end: d.end, entries: d.entries, gifts: d.gifts, holding: d.holding } : undefined;
}

function readAsk(a: Record<string, unknown>): Asked | undefined {
    if (a.none === true) return { kind: 'none', over: a.over === true, lapsed: a.lapsed === true };
    const drawn = readDrawn(a.drawn);
    // `draw`: the guard entered this seat in a draw that ends then. Said by the guard alone, never worked out here.
    // `kept`: every gift is handed out, and then the first of them is no longer kept for its receiver alone.
    if (isCount(a.wait)) return { kind: 'wait', t: a.wait, draw: a.draw === true, kept: a.kept === true, ...(drawn !== undefined ? { drawn } : {}), in: drawn !== undefined && a.in === true };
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
    // The one a gift was first handed to is always told until when it was kept for them, unless the gift is gone. Told
    // neither, this person was handed a gift somebody else had been handed before.
    return { kind: 'gift', gift, places, held: isCount(a.held) ? a.held : null, second: a.held === undefined && a.gone !== true, gone: a.gone === true, more: a.gone === true && isCount(a.more) ? a.more : null, ...(drawn !== undefined ? { drawn } : {}), in: drawn !== undefined && a.in === true };
}

/** The gift this tab was handed: its key, opened and held against its place. */
interface Held {
    readonly gift: SealedGift;
    readonly key: PackageKey;
    readonly places: readonly string[];
    /** Until when the guard keeps it for this seat alone (the guard's clock); null: it said no such time. */
    readonly held: number | null;
    /** Somebody else was handed it before, and has not taken it home: nothing is kept for this seat. */
    readonly second: boolean;
    /** The gift's screen is the first one of the link this person sees: the line about the server stands on it. */
    readonly first: boolean;
    /** Handed in the stead of a gift that went to somebody else: a line under its slide says why another gift is there. */
    readonly again: boolean;
    /** The guard said from when this seat may be handed another (its clock); null: it did not, or never. */
    readonly more: number | null;
    /** When it was handed over, as far as this page knows (the guard's clock). */
    readonly at: number;
    /** The guard already read it as gone when it handed it to this page (a link opened again after the take). */
    readonly gone: boolean;
    /** Won in a draw this page was in, among more seats than there were gifts: how many (`ownDraw`). */
    readonly drawn?: number;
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
    /** What each gift was last read to hold, for the row of a gift taken home since. */
    readonly held: Map<number, bigint>;
    changed: () => void;
}

/** What this tab remembers of one guarded link, under the link as the router holds it. No part of it is ever stored. */
interface Memory {
    keys?: GuardKeys;
    /** The keys whose password the guard has accepted: only such keys does the page send again by itself. */
    proved?: GuardKeys;
    /** The screen that counts down to the moment the page will ask at, until it has asked then or was told something else. */
    due?: TimedScene;
    /** The guard's last look, when it came by the page's own timer (`at`), and by the device's clock (`wall`). */
    look?: { readonly look: Look; readonly at: number; readonly wall: number };
    /** The guard's clock at the first look. */
    seen?: number;
    gift?: Held;
    /** The gift this person had before, read as taken by the page itself, while they wait for another. */
    had?: Held;
    /** They went back to look at it: the page leaves it on screen until they press to go on. */
    stay?: boolean;
    /** The gifts this tab already told the guard were gone: asked once each. */
    readonly lostAsked: Set<number>;
    /** The gifts this tab itself read as there, on the chain: only such a gift can be said lost from here (`lostToAnother`). */
    readonly funded: Set<number>;
    /** A screen before the gift's already carried the line about the server. */
    serverSaid: boolean;
    readonly board: Board;
    /** The end of the last draw this page was told it is in: a draw's numbers are its own only when they name it. */
    drew?: number;
    /** Gifts in somebody's hands, as the last answer counted them; none where it came without a draw's numbers. */
    holding?: number;
    /** Names are taken ahead, and the guard said its list is full when this page asked to be put in it. */
    listFull?: boolean;
}
let memories = new WeakMap<PackageLink, Memory>();

/** The longest the page waits, by chance, before it asks at a moment everyone waits for: so that all do not ask in one instant. */
const JITTER_MS = 2000;
let jitterMs = JITTER_MS;
/**
 * The same where every gift is handed out and some are still kept for others: longer, because at such a moment all who
 * wait are told the next one, and gifts handed out together stop being kept together. For the same reason the page
 * then asks no sooner than KEPT_GAP_MS after it last asked.
 */
const KEPT_JITTER_MS = 5000;
let keptJitterMs = KEPT_JITTER_MS;
const KEPT_GAP_MS = 10_000;
let keptGapMs = KEPT_GAP_MS;
/** A guard that gave no answer is asked again after 2, 4, 8, 16 and then every 30 seconds, so often; then once a minute, so often; then no more. */
const QUICK_TRIES = 20;
const MINUTE_TRIES = 60;
/** The same with a password the guard has not accepted yet, and only while it says that it is busy. */
const PASSWORD_TRIES = 5;
/** Back on line, the page does not ask sooner than this after it last began to: where it counts down, and where it is trying already. */
const ONLINE_GAP_MS = 10_000;
const ONLINE_TRYING_MS = 2000;
/** "Asking the server" stands this long with no answer, and no longer. */
const ASKING_MS = 10_000;
/** At its moment a countdown stands this long while the guard is asked: most answers come sooner, and the screen changes once. */
const AT_NOUGHT_MS = 2000;
/** A look older than this is made again before the next ask: the clock and the counts are fresh on the screen that follows. */
const LOOK_OLD_MS = 10 * 60_000;
/** A moment further off than this is waited for in steps, with a look at each: a timer of days is not kept to the second. */
const FAR_MS = 6 * 3600_000;
/** A guard that still reads a gift as there which the page read as taken is asked again this often, after this long and twice as long each time. */
const STILL_TRIES = 4;
const STILL_MS = 3000;
let stillMs = STILL_MS;
/** A moment this near has come, for one who may have another gift. */
const COME_SEC = 2;
/** Places of the board read at once. */
const READS_AT_ONCE = 3;
/** The device's clock and the page's own timer a second apart by more than this: the device slept, and the countdown is behind. */
const SLEPT_MS = 2000;
/** The longest hold a guard may be thought to keep. */
const HOLD_MOST_SEC = 86_400;
/** A moment named further off than the usual hold and the longest together is not said to the reader. */
const HELD_MOST_SEC = HOLD_SEC + HOLD_MOST_SEC;
/** Up to so many gifts each is a part of its own in the strip; more would be too thin to tell apart. */
const STRIP_MOST = 20;
/** With this much of a hold left or less, the time left is said as it runs; with more, the hour and minute it ends at. */
const RUN_SEC = 15 * 60;
/**
 * The page's copy of the guard's clock is behind by as long as the look took to come, so a hold just begun may seem
 * longer than it is. One of RUN_SEC or less runs from the start all the same, when it seems longer by up to this much.
 */
const BEHIND_SEC = 30;

/** For tests: nothing remembered, and the wait by chance as it is on a real page. */
export function forgetGuarded(): void {
    memories = new WeakMap();
    jitterMs = JITTER_MS;
    keptJitterMs = KEPT_JITTER_MS;
    keptGapMs = KEPT_GAP_MS;
    stillMs = STILL_MS;
}
/** For tests: the longest wait by chance before any ask (and the first before an ask made again), and the least time between two asks for a gift kept for another, in milliseconds. */
export function setGuardJitterForTests(ms: number, gap: number = KEPT_GAP_MS): void {
    jitterMs = keptJitterMs = ms;
    keptGapMs = gap;
    stillMs = ms;
}

/** How near its end a link must be, in seconds, for one waiting on gifts held by others to be shown the time to it. */
export const END_NEAR_SEC = 3600;
/** Is an end this many seconds away near enough to count down to? */
export const endNear = (rest: number): boolean => rest > 0 && rest < END_NEAR_SEC;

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

/** Seconds as minutes and seconds, two figures each. */
function fmtRun(sec: number): string {
    const two = (n: number): string => String(n).padStart(2, '0');
    return `${two(Math.floor(sec / 60))}:${two(sec % 60)}`;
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
                    if (s.kind === 'funded' && s.xecSats >= FLOOR_SATS && !tokenOnly(s)) b.held.set(i, s.xecSats);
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

/**
 * The screens that count down to a moment of the link, with the link's gifts above the time: before its time, in a draw
 * or at one that is full, and between two turns.
 */
type Waits = 'before' | 'draw' | 'turn' | 'full' | 'had';
const waits = (s: Scene['s']): s is Waits => s === 'before' || s === 'draw' || s === 'turn' || s === 'full' || s === 'had';
/**
 * Whether a screen that waits says a figure of the gifts (their count, and the rounds, which are counted from it).
 * Until every gift is known to be paid for, a count is of keys; only between two turns is it said even so, as "about":
 * there, and for one who had a gift, gifts have been handed out.
 */
const counts = (s: Waits, l: Look): boolean => s === 'turn' || s === 'had' || l.exact;

type Timed = 'draw' | 'turn' | 'full' | 'kept' | 'had';
/** How many seats the page's own draw drew among (`n`), for how many gifts (`k`). */
interface DrawCount {
    readonly n: number;
    readonly k: number;
}
type Scene =
    | { readonly s: 'load'; readonly text: 'gd.load' | 'gd.busy' | 'gd.draw.reading' }
    | { readonly s: 'pw'; readonly wrong: boolean }
    | { readonly s: 'lock'; readonly until: number }
    /**
     * `bar`: the gifts are known to be paid for, so their count is said. `ahead`, where names are taken ahead of the
     * draw: before they are (`soon`), while they are (`open`), or the list was full when this page asked (`full`).
     */
    | { readonly s: 'before'; readonly t: number; readonly bar: boolean; readonly ahead?: 'soon' | 'open' | 'full' }
    | { readonly s: Exclude<Timed, 'turn' | 'draw'>; readonly t: number }
    /** `ahead`: the seat's name was taken ahead, and the set time has not come. */
    | { readonly s: 'draw'; readonly t: number; readonly ahead?: true }
    /**
     * `drawn`: after a draw this page was in, with more seats than gifts, how many of each; said in place of "every gift
     * has somebody". Only these two numbers, so that the same answer asked again makes the same screen (`put`).
     */
    | { readonly s: 'turn'; readonly t: number; readonly drawn?: DrawCount; readonly other?: true }
    /** `t`: when this network may have more, where the guard says so. */
    | { readonly s: 'network'; readonly t?: number }
    /** `again`: the page goes on asking by itself. */
    | { readonly s: 'down'; readonly again: boolean }
    | { readonly s: 'none' | 'over' | 'unfunded' | 'unknown' | 'cannot' }
    /** Where names are taken ahead: this seat's win lapsed, and nothing is left for it (`over`: the link hands out nothing more). */
    | { readonly s: 'lapsed'; readonly over: boolean };
/** A screen that counts down to a moment at which the page asks. */
type TimedScene = Scene & { readonly t: number };
const timed = (sc: Scene | null): sc is TimedScene => sc !== null && 't' in sc && sc.t !== undefined;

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
        mem = { lostAsked: new Set(), funded: new Set(), serverSaid: false, board: { gifts: [], at: new Map(), given: [], states: [], queue: [], busy: new Set(), again: new Set(), held: new Map(), changed: () => {} } };
        memories.set(link, mem);
    }
    const m = mem;
    const b = m.board;

    let gone = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Set while the page is about to ask because the device is back on line: beside `timer`, which holds the ask at the moment. */
    let soon: ReturnType<typeof setTimeout> | undefined;
    let ticker: ReturnType<typeof setInterval> | undefined;
    let leadTimer: ReturnType<typeof setInterval> | undefined;
    /** When the ask under way began, by the page's own timer. */
    let started = 0;
    /** Asks in a row that brought no answer: the guard was busy, or not reached. */
    let tries = 0;
    /** Asks in a row answered with a gift that the page itself read as taken. */
    let stillTries = 0;
    /** What was typed as the password, while the form is on screen: put back after a wrong try, and nowhere else. */
    let typed = '';
    /** The password form on screen and how it says "wrong" in place; null before the first is drawn. */
    let pwLive: { readonly form: HTMLElement; wrong(): void } | null = null;

    let plain: { readonly card: StageCard; readonly plateEl: HTMLElement; readonly below: HTMLElement } | null = null;
    /** The id of the wrapper the plain screen wears. */
    let worn: string | undefined;
    let scene: Scene | null = null;
    let giftOff: Dispose | null = null;
    let grp: Group | null = null;
    let otherOff: Dispose | null = null;
    /** The bar that says how many are left is on the screen. */
    let barOn = false;
    /** What else on the screen shows a count of the last look: painted again when there is a new one. */
    let counted: (() => void)[] = [];
    /** What a screen started that must end with it. */
    let ends: Dispose[] = [];
    const endScreen = (): void => {
        for (const end of ends) end();
        ends = [];
        counted = [];
    };
    /** When the guard last said there is none: a look from before may count gifts that were gone by then. */
    let noneAt = 0;

    const bar = statusBar({ live: false });
    bar.hide();
    let entry: BoardEntry | null = null;

    /**
     * The guard's clock now, as far as this page knows it: what the last look said, and the time gone by here since. That
     * is told by the page's own timer, or, where that stood still while the device slept, by the device's clock.
     */
    function serverNow(): number {
        if (m.look === undefined) return Date.now() / 1000;
        const own = performance.now() - m.look.at;
        const wall = Date.now() - m.look.wall;
        return m.look.look.now + (wall - own > SLEPT_MS ? wall : own) / 1000;
    }

    // --- The bar and the board: what a look says of the link's gifts.
    const rows = (): BarRow[] | null =>
        b.gifts.length === 0
            ? null
            : b.gifts.map((g, i): BarRow => {
                  const k = b.states[i]?.kind;
                  // A gift on the board is one the giver lets everyone see, its amount with it: what it holds, or for a
                  // gift taken home what it held when last read here.
                  const sats = k === 'funded' || k === 'taken' ? (b.held.get(i) ?? null) : null;
                  // Read, and nothing was ever there: said as not funded, which is known, and not as "not known".
                  return { address: g.place.address, st: k === 'funded' ? 'there' : k === 'taken' ? 'taken' : 'unknown', sats, given: b.given[i] === true, unpaid: k === 'empty' };
              });
    function paintBar(): void {
        const l = m.look?.look;
        if (gone) return;
        if (l !== undefined && barOn) {
            bar.set(barState(l));
            bar.setTab(entry?.tab ?? null);
            bar.fit();
        }
        // The bar is not drawn while the gift is on screen: its small count on the gift's panel still says how many are
        // left, as the guard counts them (the gift handed here among them).
        else if (l !== undefined && scene === null) bar.count(barState(l));
        for (const paint of counted) paint();
    }
    /**
     * The count, with the button of the list; or that button alone, where the screen has the count in words of its own
     * (`kept`, and `none` while a gift is still with its holders: "two left" under "no gift left" would be no answer;
     * or where it has no list to open, and would only say its title again), and in a draw whose gifts are not known to be paid for (`counts`).
     * Between two turns after a draw, how many gifts are in somebody's hands (`Memory.holding`): the look's count of
     * gifts not taken home would say they are all still to be had.
     */
    function barState(l: Look): BarState {
        const list = rows();
        const s = scene?.s;
        if (s === 'kept' || ((s === 'none' || s === 'lapsed') && (l.left > 0 || list === null)) || ((s === 'draw' || s === 'full') && !counts(s, l))) return { g: 'list', list };
        if (s === 'turn' && m.holding !== undefined && m.holding > 0) return { g: 'held', k: m.holding, list };
        return l.left > 0 ? { g: 'left', k: l.left, n: l.count, about: !l.exact, list } : { g: 'none', list };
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
    function stopSoon(): void {
        clearTimeout(soon);
        soon = undefined;
    }
    function leaveAll(): void {
        endScreen();
        stopSoon();
        clearInterval(ticker);
        clearInterval(leadTimer);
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
        // A screen of the guard's own, with no gift on it yet: the control that opens the story may show.
        storyScreen();
        const def = kit.cover(link, m.look?.look.wrapper);
        worn = def?.id;
        const card = stageCard(def);
        const plateEl = plate(card, def);
        const below = h('div', { class: 'below', 'aria-live': 'polite' });
        root.append(h('section', { class: 'screen screen-package' }, layout({ kind: 'package', plate: plateEl, body: [below] })));
        plain = { card, plateEl, below };
        return plain;
    }
    /**
     * A look that names the link's paid wrapper, after the plain screen was drawn without it: the wrapper is changed in
     * place, and what is under it (and the focus) stays as it is. The guard names it from the link's making on, so this
     * happens once at the most.
     */
    function redress(): void {
        const p = plain;
        if (p === null) return;
        const def = kit.cover(link, m.look?.look.wrapper);
        if (def?.id === worn) return;
        worn = def?.id;
        const card = stageCard(def);
        const plateEl = plate(card, def);
        plateEl.classList.toggle('plate--dim', p.plateEl.classList.contains('plate--dim'));
        p.plateEl.replaceWith(plateEl);
        p.card.destroy();
        plain = { card, plateEl, below: p.below };
    }
    function stopTimer(): void {
        clearTimeout(timer);
        timer = undefined;
    }
    function invalid(): void {
        stopTimer();
        leaveAll();
        scene = null;
        delete m.due;
        otherOff = kit.invalid(root, ctx, true);
    }

    const scam = (): HTMLElement => h('p', { class: 'warning danger scam' }, t('pkg.empty.scam'));
    type Key = Parameters<typeof t>[0];
    const title = (key: Key, vars?: Record<string, string | number>): HTMLElement => h('p', { class: 'state-title' }, t(key, vars));
    const next = (key: Key, vars?: Record<string, string | number>): HTMLElement => h('p', { class: 'state-next' }, t(key, vars));
    const button = (key: Key, press: () => void): HTMLElement => h('div', null, h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: press }, t(key)));
    const serverLine = (): HTMLElement => h('p', { class: 'note' }, t('gd.server'));
    const barBlock = (): HTMLElement => h('div', { class: 'many-head' }, bar.el);
    /** A press that asks now; while the page is asking already, that ask's answer is the one waited for. */
    const fresh = (): void => {
        tries = 0;
        if (running) put({ s: 'load', text: 'gd.load' });
        else void round({ fresh: true });
    };
    /** The look says of a password what the link itself says: one that does not is no answer about this link. */
    const fits = (l: Look): boolean => l.password === (link.guarded?.password === true);

    // --- Names taken ahead of the draw.
    /**
     * Where the link takes names ahead of its set time's draw: from when (`from`), the set time (`t`), and the span its
     * winners come back in (`back`). Null for any other link.
     */
    const aheadOf = (l: Look | undefined): { readonly from: number; readonly t: number; readonly back: { readonly from: number; readonly to: number } } | null => {
        if (l?.early === undefined || l.when.kind !== 'at') return null;
        const back = comeBackOf(l);
        return back === null ? null : { from: l.when.t - l.early, t: l.when.t, back };
    };
    /** A wait for the set time, where names are taken ahead and it has not come: before they are, while they are, or with the list full. */
    const aheadNow = (l: Look): { ahead?: 'soon' | 'open' | 'full' } => {
        const a = aheadOf(l);
        const now = serverNow();
        if (a === null || now >= a.t) return {};
        return { ahead: m.listFull === true ? 'full' : now < a.from ? 'soon' : 'open' };
    };
    /** The app whose own browser the page is open in: the lines say its name, and no calendar file is offered there. */
    const app = appOf();
    /** The press that puts the name in was made: the line that says it is in takes the focus. */
    let pressed = false;
    /** Pressed while another ask was under way: asked once that one is answered. */
    let queued = false;
    /** The day of a moment, by this device's calendar. */
    const dayOf = (sec: number): string => new Date(sec * 1000).toDateString();
    /**
     * A line that says the span to come back in. Its end has its day where that is not today, and its start too where it
     * is another day than its end. Two times of today stay together on one line.
     */
    function backLine(key: Key, b: { readonly from: number; readonly to: number }, vars: Record<string, string> = {}): (string | HTMLElement)[] {
        const to = fmtAt(b.to);
        const from = dayOf(b.from) === dayOf(b.to) ? fmtClock(b.from) : fmtAt(b.from);
        const text = t(key, { ...vars, from, to });
        const range = `${from}–${to}`;
        const at = text.indexOf(range);
        return at < 0 || to !== fmtClock(b.to) ? [text] : [text.slice(0, at), h('span', { class: 'ck-range' }, range), text.slice(at + range.length)];
    }
    /** A note to be read first: in the colour of the words, not of the notes. */
    const firstNote = (words: (string | HTMLElement)[], cls = ''): HTMLElement => h('p', { class: `note timed-around ck-same${cls}` }, h('b', null, ...words));
    /** The press that puts this seat's name in the draw: a round of its own, which says it asks. */
    const checkIn = (): void => {
        if (gone) return;
        pressed = true;
        tries = 0;
        if (!running) return void round({ checkin: true });
        queued = true;
        put({ s: 'load', text: 'gd.load' });
    };
    /**
     * The line that says the name is in, after a check: where it is taken, until when to come back. Only at the
     * narrowest does it say the browser too, in place of the note under the warning (`.ck-wide`, `.ck-narrow`).
     */
    function inLine(b: { readonly from: number; readonly to: number }): HTMLElement {
        const wide = h('span', { class: 'ck-wide' }, ...backLine('gd.ck.in', b));
        const narrow = h('span', { class: 'ck-narrow' }, ...backLine(app === null ? 'gd.ck.in.here' : 'gd.ck.in.app', b, app === null ? {} : { app }));
        return h('p', { class: 'strong timed-certain timed-certain--mark ck-in', tabindex: '-1' }, checkMark(), h('span', null, wide, narrow));
    }
    /** A calendar in a frame, for the eye only. */
    const calMark = (): SVGElement =>
        svg(
            'svg',
            { viewBox: '0 0 24 24', focusable: 'false', 'aria-hidden': 'true' },
            svg('rect', { x: 3.5, y: 5, width: 17, height: 15.5, rx: 2.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }),
            svg('path', { d: 'M3.5 10 H20.5 M8 3 V7 M16 3 V7 M12 12.5 V18 M9.25 15.25 H14.75', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }),
        );
    /** The press that makes a calendar entry of the span to come back in, on this page alone. */
    const calendar = (b: { readonly from: number; readonly to: number }): HTMLElement =>
        h(
            'div',
            { class: 'ck-row' },
            h(
                'button',
                {
                    type: 'button',
                    class: 'btn btn-secondary btn-small ck-ics',
                    onclick: () => {
                        const uid = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
                        saveIcs(icsOf({ from: b.from, to: b.to, what: t('gd.ck.ics.what'), lang: localeOf(getLang()), uid, now: Math.floor(Date.now() / 1000) }));
                    },
                },
                calMark(),
                h('span', null, t('gd.ck.ics')),
                h('span', { class: 'sr-only' }, t('gd.ck.ics.sr')),
            ),
        );
    /**
     * The screens of a wait for the set time while names are taken ahead: before they are, the time to then, and then the
     * press (on this page's own clock: nothing is asked for it); while they are, the press, or where this browser keeps
     * nothing, why there is none; and the list full.
     */
    function aheadScreen(sc: Extract<Scene, { s: 'before' }>, a: NonNullable<ReturnType<typeof aheadOf>>): HTMLElement[] {
        const look = m.look!.look;
        const head = [title('gd.wait.title', { time: fmtAt(sc.t) }), ...(sc.bar ? [barBlock()] : [])];
        if (sc.ahead === 'full') return [title('gd.ck.full'), next('gd.ck.full.next', { to: fmtAt(a.back.to) }), ...(sc.bar ? [barBlock()] : []), scam()];
        if (sc.ahead === 'soon') {
            reach(a.from, () => scene === sc && put({ ...sc, ahead: 'open' }));
            const note = h('p', { class: 'note timed-around' }, ...backLine('gd.ck.soon.note', a.back, { len: fmtDraw(look.windowSec) }));
            return [...head, ...countdown({ s: 'before', t: a.from }, t('gd.ck.soon.label'), t('gd.ck.soon', { time: fmtAt(a.from) }), note), serverLine()];
        }
        if (!keepsName(seatKept())) return [...head, ...countdown(sc, t('gd.ck.label'), t('gd.ck.nostore'), t('gd.ck.nostore.note', { time: fmtAt(a.t) })), serverLine()];
        const go = h('button', { type: 'button', class: 'btn btn-primary timed-go ck-go', onclick: checkIn }, t('gd.ck.go'));
        return [...head, ...countdown(sc, t('gd.ck.label'), go, firstNote(backLine(app === null ? 'gd.ck.back' : 'gd.ck.back.app', a.back, app === null ? {} : { app }))), serverLine()];
    }

    /**
     * Calls `then` once the guard's clock (`serverNow`) has come to `at`, for as long as the screen stands, with nothing
     * asked. A moment further off than FAR_MS is waited for in steps (a timer of more than about 24 days would go off at
     * once), and at each the clock is read again: `then` is called only once it says the moment has come.
     */
    function reach(at: number, then: () => void): void {
        const arm = (): void => {
            const ms = (at - serverNow()) * 1000;
            if (ms <= 0) return then();
            step = setTimeout(arm, Math.min(ms, FAR_MS));
        };
        // Never at once, even for a moment that has come: the screen is put first.
        let step = setTimeout(arm, Math.min(Math.max(0, (at - serverNow()) * 1000), FAR_MS));
        ends.push(() => clearTimeout(step));
    }

    /**
     * Whether the device slept since this was last asked. Its clock does not stand still in a sleep and the page's own
     * timer may: the two moved apart is such a sleep (or a clock that was set).
     */
    function sleeps(): () => boolean {
        let wall = Date.now();
        let mono = performance.now();
        return () => {
            const w = Date.now();
            const p = performance.now();
            const apart = Math.abs(w - wall - (p - mono));
            wall = w;
            mono = p;
            return apart > SLEPT_MS;
        };
    }

    /** Counts down to `to` on the guard's clock, for as long as the screen stands: `show` is told the seconds left, and the same as a figure. */
    function ticking(to: number, show: (left: number, figure: string) => void): void {
        const paint = (): void => {
            const left = Math.max(0, Math.ceil(to - serverNow()));
            show(left, left < 3600 ? fmtRun(left) : fmtLeft(left));
        };
        paint();
        clearInterval(ticker);
        // The page's own timer stands still while a device sleeps, and with it the one set for the moment, which would
        // be missed: the guard is looked at afresh and asked, and whatever comes of that sets the timer anew.
        const slept = sleeps();
        ticker = setInterval(() => {
            if (slept()) void round({ fresh: true, quiet: true });
            // The moment has come and the guard takes its time: said, rather than a figure that stands at nought.
            if (running && serverNow() >= to && performance.now() - started > AT_NOUGHT_MS) return put({ s: 'load', text: 'gd.load' });
            paint();
        }, 1000);
    }

    /** The rounds of a link handed out in rounds, on a screen that waits: the one to come, or in a draw the one it is of. */
    function rounds(sc: { readonly s: Waits; readonly t: number }): RoundsLine {
        const drawing = sc.s === 'draw' || sc.s === 'full';
        return roundsLine(() => {
            const l = m.look?.look;
            if (l === undefined || l.when.kind !== 'drip' || !counts(sc.s, l)) return null;
            // A wait for the time after the rounds: no round brings what is waited for.
            const free = freeTime();
            if (free !== null && sc.t >= free) return null;
            const { k } = l.when;
            const { count, exact } = l;
            return {
                rule: l.when,
                count,
                now: serverNow(),
                until: sc.t,
                show: drawing ? 'now' : 'next',
                seen: m.seen ?? l.now,
                say: v => (drawing ? t('gd.rounds.now', { n: v.n + 1, total: v.total }) : t('gd.rounds.next', { n: v.n + 1, total: v.total, time: fmtAt(v.t) })),
                // Not of a last round that has fewer.
                more: v => (!exact || (v.n + 1) * k > count ? '' : k === 1 ? t('gd.rounds.each.one') : t('gd.rounds.each', { k })),
            };
        });
    }

    /**
     * The block of a screen that waits: it counts down to the screen's moment (`ticking`), with the rounds under the
     * figure. As the seconds pass only the figure and the line of the rounds change.
     *
     * Then the warning, and only under it the words that can wait (and the line about the server): on a phone the
     * warning is to be in view with the time, in every language.
     *
     * `certain` and `around` are words, or what stands in their place, made by the screen (a press, a line with a check).
     */
    function countdown(sc: { readonly s: Waits; readonly t: number }, label: string, certain: string | HTMLElement, around: string | HTMLElement, mark = false): [HTMLElement, HTMLElement, HTMLElement] {
        const figure = h('p', { class: 'timed-count', role: 'timer', 'aria-live': 'off' });
        const name = h('p', { class: 'label timed-label' }, label);
        const line = rounds(sc);
        // `mark`: a still check before the words, for the eye only (the words say it).
        const sure = typeof certain !== 'string' ? certain : mark ? h('p', { class: 'strong timed-certain timed-certain--mark' }, checkMark(), h('span', null, certain)) : h('p', { class: 'strong timed-certain' }, certain);
        const block = h('div', { class: 'stack timed' }, name, figure, line.el, sure);
        // Where the giver chose to stop after the rounds, that is said under them; where the giver set an end, until when.
        const l = m.look?.look;
        if (l?.stop === true && l.when.kind === 'drip') block.append(h('p', { class: 'note' }, t('gd.rounds.stop')));
        if (l?.end !== undefined) block.append(endLine(l.end));
        const room = waitRoom(block, name, figure);
        counted.push(line.tick);
        ends.push(line.stop, room.stop);
        ticking(sc.t, (_, text) => {
            line.tick();
            if (figure.textContent === text) return;
            figure.textContent = text;
            // On one line whatever its length, as the figure of a timed gift is.
            figure.style.setProperty('--chars', String(Math.max(8, [...text].length)));
            room.changed();
        });
        return [block, scam(), typeof around === 'string' ? h('p', { class: 'note timed-around' }, around) : around];
    }
    /** A check in a ring, standing still: hidden from screen readers. */
    const checkMark = (): HTMLElement =>
        h(
            'span',
            { class: 'timed-mark', 'aria-hidden': 'true' },
            svg('svg', { viewBox: '0 0 24 24', focusable: 'false' }, svg('path', { d: 'M5 12.5 L10 17.5 L19 7', fill: 'none', stroke: 'currentColor', 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })),
        );
    /**
     * A screen that waits with the link's gifts under its title. The list's button by itself would be read as the
     * title's there: then the time comes before it. (The time is what is moved: the button's list may be open.)
     */
    function countThen([time, ...under]: HTMLElement[]): HTMLElement[] {
        const count = giftsBlock(() => null);
        counted.push(() => {
            const alone = bar.el.dataset.alone === 'yes';
            if (alone && time!.nextElementSibling !== count) count.before(time!);
            if (!alone && count.nextElementSibling !== time) count.after(time!);
        });
        return [count, time!, ...under];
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
        const line = (bad: boolean): HTMLElement => h('p', { id: 'gd-pw-wrong', class: 'field-msg field-msg--bad riddle-wrong', role: 'alert' }, bad ? t('gd.pw.wrong') : '');
        let said = line(wrong);
        const go = h('button', { type: 'submit', class: 'btn btn-primary' }, t('pkg.riddle.submit'));
        const form = h('form', { class: 'riddle-form', novalidate: '' }, h('div', { class: 'field' }, h('label', { class: 'label', for: 'gd-pw' }, t('guard.pw.label')), input, said), scam(), go);
        pwLive = {
            form,
            // Wrong again: the same field stays, with what was typed, its caret and its keyboard. The red line is put anew
            // (a new alert is read out each time), and the button can be pressed again.
            wrong() {
                input.className = 'input input--bad';
                const fresh = line(true);
                said.replaceWith(fresh);
                said = fresh;
                go.disabled = false;
                go.textContent = t('pkg.riddle.submit');
                // The focus goes back to the field wherever it went (some browsers drop it when the pressed button is
                // put out of use, some keep it there), as when the form was drawn anew. The line above the form is
                // not drawn again: if it named a time that has passed, it is put right at the next screen. Under a
                // story's sheet the focus stays in the sheet.
                if (document.activeElement !== input && !isStoryOpen()) input.focus({ preventScroll: true });
            },
        };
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

    /**
     * How many gifts were taken home and how many are in somebody's hands, where that is known: the guard counts them
     * from what paid for them, and nothing is free (on these screens nothing is; a look from before may say otherwise).
     */
    function giftsHeld(): { taken: number; held: number } | null {
        const l = m.look?.look;
        if (l === undefined || !l.exact || l.left < 1 || l.left > l.count || (l.free ?? 0) > 0) return null;
        return { taken: l.count - l.left, held: l.left };
    }
    /** The link's gifts as a strip, those taken home first: one part for each gift, or for many gifts two parts in proportion. The numbers are said in words under it. */
    function giftStrip(g: { taken: number; held: number }): [HTMLElement, HTMLElement] {
        const solid = g.taken + g.held > STRIP_MOST;
        const of = (n: number, held: boolean): HTMLElement[] =>
            Array.from({ length: solid ? Math.min(n, 1) : n }, () => {
                const el = h('span', { class: held ? 'guard-wait-part guard-wait-part--held' : 'guard-wait-part' });
                if (solid) el.style.setProperty('flex-grow', String(n));
                return el;
            });
        const said = (n: number, held: boolean): HTMLElement => h('span', { class: held ? 'guard-wait-n guard-wait-n--held' : 'guard-wait-n' }, t(held ? (n === 1 ? 'gd.kept.held.one' : 'gd.kept.held') : n === 1 ? 'gd.kept.taken.one' : 'gd.kept.taken', { n }));
        return [
            h('div', { class: 'guard-wait-strip', 'aria-hidden': 'true' }, ...of(g.taken, false), ...of(g.held, true)),
            h('p', { class: 'guard-wait-said' }, ...(g.taken > 0 ? [said(g.taken, false), ' '] : []), said(g.held, true)),
        ];
    }
    /**
     * The link's gifts, where the count has no place in the bar or may have none: the strip and its numbers when
     * `figures` knows them (`shows` is told whether it does), and the bar, which at the end of the numbers is the button
     * of the list alone (`barState`). The bar stays where it is while the numbers change around it: its list may be open.
     */
    function giftsBlock(figures: () => { taken: number; held: number } | null, shows: (known: boolean) => void = () => {}): HTMLElement {
        const line = h('div', { class: 'guard-wait-foot' }, bar.el);
        const el = h('div', null, line);
        let shown = '';
        let drawn: HTMLElement[] = [];
        counted.push(() => {
            const g = figures();
            el.hidden = g === null && bar.el.hidden;
            shows(g !== null);
            const now = g === null ? '' : `${g.taken} ${g.held}`;
            if (now === shown) return;
            shown = now;
            for (const x of drawn) x.remove();
            drawn = [];
            if (g === null) return;
            const [strip, said] = giftStrip(g);
            line.before(strip);
            line.prepend(said);
            drawn = [strip, said];
        });
        return el;
    }
    /**
     * The screen of somebody who came while every gift is handed out and some are still kept for others: the time to
     * the next ask, and with it the link's gifts where their count is known, or else a bar of how much of a hold is
     * left. Never both: two bars one above the other would be read as one thing.
     */
    function keptScreen(to: number): HTMLElement[] {
        const figure = h('span', { class: 'guard-wait-count', role: 'timer', 'aria-live': 'off' });
        const part = h('span', { class: 'guard-wait-bar-part' });
        const time = h('div', { class: 'guard-wait-bar', 'aria-hidden': 'true' }, part);
        // Where the giver set an end: within its last hour, a second time, to the end itself (`END_NEAR_SEC`).
        const end = m.look?.look.end;
        const endFigure = h('span', { class: 'guard-wait-count', role: 'timer', 'aria-live': 'off' });
        const endTime = h('div', { class: 'guard-wait-line', hidden: true }, h('span', null, t('gd.end.left')), endFigure);
        ticking(to, (left, text) => {
            figure.textContent = text;
            part.style.setProperty('width', `${Math.min(1, left / (m.look?.look.holdSec ?? HOLD_SEC)) * 100}%`);
            if (end === undefined) return;
            const rest = end - serverNow();
            // Not where the page asks again at the end itself: the first time says it.
            endTime.hidden = !endNear(rest) || end <= to;
            endFigure.textContent = fmtRun(Math.max(0, Math.ceil(rest)));
        });
        return [
            title('gd.kept.title'),
            h(
                'div',
                { class: 'guard-wait' },
                giftsBlock(giftsHeld, known => {
                    time.hidden = known;
                }),
                h('div', null, h('div', { class: 'guard-wait-line' }, h('span', null, t('gd.kept.label')), figure), time, endTime),
            ),
            // Where the page asks again at the giver's end, no gift is promised for then: the end comes first.
            h('div', { class: 'stack timed' }, end !== undefined && end <= to ? null : h('p', { class: 'strong timed-certain' }, t('gd.kept.may')), h('p', { class: 'note timed-around' }, t('gd.kept.note')), ...(end !== undefined ? [endLine(end)] : [])),
            scam(),
        ];
    }

    /** What may come next for one whose turn it is not: a round, while there are more; and where there is a draw, a gift its winner did not come for. */
    function turnNext(look: Look | undefined): string {
        if (look === undefined || look.windowSec === 0) return t('gd.turn.next.round');
        const w = look.when;
        const more = w.kind === 'drip' && (Math.floor((serverNow() - w.t) / w.everySec) + 1) * w.k < look.count;
        return t(more ? 'gd.turn.next' : 'gd.turn.next.win', { len: fmtSpan(look.holdSec) });
    }

    /** Put a screen. The same one again (the guard said the same as before) is left as it stands. */
    function put(sc: Scene): void {
        if (gone) return;
        const same = plain !== null && scene !== null && sc.s !== 'load' && sc.s !== 'pw' && JSON.stringify(scene) === JSON.stringify(sc);
        scene = sc;
        if (timed(sc)) m.due = sc;
        else if (sc.s !== 'load' && sc.s !== 'down') delete m.due;
        if (same) return paintBar();
        // A wrong password while its form is still on screen: told in that form, which is not drawn again.
        if (sc.s === 'pw' && sc.wrong && pwLive !== null && plain?.below.contains(pwLive.form)) return pwLive.wrong();
        const p = ensurePlain();
        clearInterval(ticker);
        endScreen();
        const look = m.look?.look;
        const dim = sc.s === 'lock' || sc.s === 'network' || sc.s === 'none' || sc.s === 'over' || sc.s === 'lapsed' || sc.s === 'unfunded' || sc.s === 'unknown' || sc.s === 'cannot';
        // After the press that puts the name in, the line that says it is in takes the focus; any other screen ends it.
        const stamped = pressed && sc.s === 'draw' && sc.ahead === true;
        if (sc.s !== 'load') pressed = false;
        p.plateEl.classList.toggle('plate--dim', dim);
        p.below.classList.toggle('below--wait', waits(sc.s) || (sc.s === 'network' && sc.t !== undefined));
        // The bar's button goes on into the new screen: a keyboard that stood on it stays on it (drawing the screen already moves it).
        const at = document.activeElement;
        const had = at instanceof HTMLElement && p.below.contains(at) ? at : null;
        barOn = false;
        let nodes: HTMLElement[];
        const keep = t('gd.wait.auto');
        // A screen that waits: the title, how many gifts there are, and the time with what is under it (`countdown`).
        switch (sc.s) {
            case 'load':
                nodes = [h('p', { class: 'loading' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), h('span', null, t(sc.text)))];
                if (sc.text !== 'gd.busy') {
                    // Still no answer: said so. (An ask made again for another reason, begun only now, is given its time.)
                    const since = performance.now();
                    const slow = setInterval(() => {
                        if (performance.now() - since >= ASKING_MS && (tries > 0 || (running && performance.now() - started > ASKING_MS / 2))) put(counting() ?? { s: 'down', again: !unproved() });
                    }, 1000);
                    ends.push(() => clearInterval(slow));
                }
                break;
            case 'pw':
                m.serverSaid = true;
                nodes = look === undefined ? [] : passwordForm(look, sc.wrong);
                break;
            case 'lock':
                nodes = [title('gd.lock.title'), next('gd.lock.body', { time: fmtAt(sc.until) }), scam()];
                break;
            case 'before': {
                const a = sc.ahead !== undefined ? aheadOf(look) : null;
                if (a !== null) {
                    barOn = sc.bar;
                    if (sc.ahead !== 'full') m.serverSaid = true;
                    nodes = aheadScreen(sc, a);
                    break;
                }
                m.serverSaid = true;
                // Before its time nothing is handed out, so the guard has read no place: until it was told what paid
                // for the gifts and saw every one paid, its count is of keys, not of gifts that are there. No figure
                // is said of gifts that may not be paid for.
                barOn = sc.bar;
                const len = look?.windowSec ?? 0;
                // One round is no "first round".
                const inRounds = look?.when.kind === 'drip' && roundsOf(look.when, look.count) > 1;
                nodes = [
                    title(inRounds ? 'gd.wait.title.drip' : 'gd.wait.title', { time: fmtAt(sc.t) }),
                    ...(sc.bar ? [barBlock()] : []),
                    ...countdown(sc, t('gd.left.label'), len > 0 ? t('gd.wait.draw', { len: fmtDraw(len) }) : t('gd.wait.first'), keep),
                    serverLine(),
                ];
                break;
            }
            case 'draw': {
                const a = aheadOf(look);
                if (a !== null && sc.ahead === true) {
                    // The name is in, and the set time has not come: the same screen as before it, the press now a line that
                    // says when to come back. At the set time it is the draw's own, on this page's clock.
                    barOn = look!.exact;
                    reach(a.t, () => scene === sc && put({ s: 'draw', t: sc.t }));
                    const only = app === null ? firstNote([t('gd.ck.only')], ' ck-wide') : firstNote([t('gd.ck.only.app', { app })], ' ck-wide');
                    nodes = [title('gd.wait.title', { time: fmtAt(a.t) }), ...(look!.exact ? [barBlock()] : []), ...countdown({ s: 'draw', t: sc.t }, t('gd.draw.label'), inLine(a.back), only), ...(app === null ? [calendar(a.back)] : [])];
                    break;
                }
                barOn = true;
                // Where names were taken ahead, nobody need stay: a win is kept for its seat until the end of the span.
                const around = a !== null ? t('gd.ck.stay', { to: fmtAt(a.back.to) }) : t('gd.draw.same', { len: fmtDraw(look?.windowSec ?? 0) });
                nodes = [title('gd.draw.title'), ...countThen(countdown({ s: 'draw', t: sc.t }, t('gd.draw.label'), t('gd.draw.in'), around, true))];
                break;
            }
            case 'turn': {
                barOn = true;
                const a = aheadOf(look);
                // A draw whose names were taken ahead, without this browser's: it may have been put in from another.
                if (sc.other === true && a !== null) {
                    nodes = [title('gd.turn.title'), barBlock(), ...countdown({ s: 'turn', t: sc.t }, t('gd.turn.label'), t('gd.ck.not'), t('gd.ck.other', { to: fmtAt(a.back.to) }))];
                    break;
                }
                // After its own draw, how many names for how many gifts says why every gift has somebody.
                const d = sc.drawn;
                const taken = d === undefined ? t('gd.turn.taken') : d.k === 1 ? t('gd.drawn.one', { n: d.n }) : t('gd.drawn', { n: d.n, k: d.k });
                nodes = [title('gd.turn.title'), barBlock(), ...countdown({ s: 'turn', t: sc.t }, t('gd.turn.label'), taken, turnNext(look))];
                break;
            }
            case 'had': {
                barOn = true;
                // Counted for each round, it is the round's share they had; else their share of the link.
                const free = freeTime();
                nodes = [
                    // Where a browser may have several, it is the network's share that was had.
                    title(look?.seat === true ? 'gd.net.title' : look?.each === true ? 'gd.had.title' : 'gd.had.title.link'),
                    barBlock(),
                    ...countdown({ s: 'had', t: sc.t }, t(free !== null && sc.t >= free ? 'gd.more.free.label' : 'gd.had.label'), t('gd.had.auto'), t('gd.had.note')),
                ];
                break;
            }
            case 'kept':
                barOn = true;
                nodes = keptScreen(sc.t);
                break;
            case 'full':
                barOn = true;
                nodes = [title('gd.turn.title'), ...countThen(countdown({ s: 'full', t: sc.t }, t('gd.turn.label'), t('gd.full.taken'), t('gd.full.next')))];
                break;
            case 'network': {
                barOn = true;
                const netBody = look?.each === true ? 'gd.net.body.round' : 'gd.net.body';
                if (sc.t === undefined) nodes = [title('gd.net.title'), next(netBody, { n: look?.perNet ?? 1 }), barBlock(), h('p', { class: 'note' }, t('gd.net.try')), button('common.retry', fresh), scam()];
                // With a time to wait for, the time and the warning come before the words that can wait.
                else nodes = [title('gd.net.title'), barBlock(), ...countdown({ s: 'turn', t: sc.t }, t('gd.turn.label'), t('gd.net.then'), t(netBody, { n: look?.perNet ?? 1 })), h('p', { class: 'note' }, t('gd.net.try')), button('common.retry', fresh)];
                break;
            }
            case 'none':
                barOn = true;
                // A gift may still be where it was, with as many holders as it may have. How many is said only from a
                // look made after the guard's answer.
                nodes = [title('pkg.many.none.short'), next('gd.none.body'), giftsBlock(() => (m.look !== undefined && m.look.at >= noneAt ? giftsHeld() : null)), button('take.check', fresh), scam()];
                break;
            case 'lapsed': {
                // A win kept for this seat until the end of the span, and nothing left for it now. Said only where the
                // guard says this seat's win lapsed: the end of the span is the link's own.
                const to = fmtAt(aheadOf(look)?.back.to ?? serverNow());
                barOn = !sc.over;
                nodes = sc.over
                    ? [title('gd.ck.lapsed'), next('gd.ck.lapsed.over', { to }), scam()]
                    : [title('gd.ck.lapsed'), next('gd.ck.lapsed.none', { to }), giftsBlock(() => (m.look !== undefined && m.look.at >= noneAt ? giftsHeld() : null)), button('take.check', fresh), scam()];
                break;
            }
            case 'over': {
                // The end the giver set has passed, or the rounds are over and the giver chose to hand out nothing more:
                // what is left stays with them. Past an end, when it was is said, and not how many are left: none of
                // them is for anybody new.
                const end = look?.end;
                barOn = end === undefined;
                nodes = end !== undefined ? [title('gd.stop.title'), next('gd.end.body', { time: fmtEnd(end) }), scam()] : [title('gd.stop.title'), next('gd.stop.body'), barBlock(), scam()];
                break;
            }
            case 'unfunded':
                nodes = [title('pkg.empty'), next('pkg.empty.next'), button('take.check', fresh), scam()];
                break;
            case 'unknown':
                nodes = [title('gd.unknown.title'), next('gd.unknown.body'), scam()];
                break;
            case 'down':
                nodes = [title('gd.down.title'), next(sc.again ? 'gd.down.again' : 'gd.down.body'), button('common.retry', fresh), scam()];
                break;
            case 'cannot':
                // Nothing to press: asking again from this browser cannot end otherwise.
                nodes = [title('gd.cannot.title'), next('gd.cannot.body'), scam()];
                break;
        }
        if (m.had !== undefined && sc.s !== 'load') nodes.push(h('div', null, h('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: back }, t('gd.had.back'))));
        if (!barOn) bar.hide();
        p.below.replaceChildren(...nodes);
        paintBar();
        // Under a story's sheet the focus stays in the sheet.
        if (!isStoryOpen()) {
            if (had !== null && had !== document.activeElement && p.below.contains(had)) had.focus({ preventScroll: true });
            if (sc.s === 'pw') p.below.querySelector<HTMLInputElement>('#gd-pw')?.focus({ preventScroll: true });
            if (stamped) p.below.querySelector<HTMLElement>('.ck-in')?.focus({ preventScroll: true });
        }
    }

    // --- Another gift for one who has had one.
    /** The rounds of a link whose rule makes a choice about them; null for any other. */
    const chosenRounds = (): { w: Extract<RuleWhen, { kind: 'drip' }>; l: Look } | null => {
        const l = m.look?.look;
        return l !== undefined && l.when.kind === 'drip' && (l.each || l.after) ? { w: l.when, l } : null;
    };
    /** Whether this person may have another gift once theirs is gone: a choice about rounds, or a browser may have several. */
    const canMore = (): boolean => chosenRounds() !== null || m.look?.look.seat === true;
    /** From when the link hands out nothing more, on the guard's clock: its end, or with "stop" the end of the rounds; null where the giver chose neither. */
    const stopTime = (): number | null => {
        const l = m.look?.look;
        return l === undefined ? null : (l.end ?? (l.stop && l.when.kind === 'drip' ? freeFrom(l.when, l.count) : null));
    };
    /** The line that says until when the link hands out gifts, where the giver set an end. */
    function endLine(end: number): HTMLElement {
        return h('p', { class: 'note' }, t('gd.end.until', { time: fmtEnd(end) }));
    }
    /** Whether a moment the guard named for another gift has come. It names whole seconds, and this page's clock is a little behind it. */
    const come = (at: number): boolean => at <= serverNow() + COME_SEC;
    /** From when what is left is free for all, on the guard's clock. */
    const freeTime = (): number | null => {
        const r = chosenRounds();
        return r !== null && r.l.after ? freeFrom(r.w, r.l.count) : null;
    };
    /**
     * Go on from a gift that is gone to the next: wait for `t`, or ask now. Asked now, it is for another gift at once:
     * the guard reads the one they had afresh then, and a guard whose look tells the rule's choice knows the question.
     */
    function goOn(g: Held, t?: number): void {
        if (gone) return;
        m.had = t === undefined && g.more === null && canMore() ? { ...g, more: serverNow() } : g;
        m.stay = false;
        delete m.gift;
        stillTries = 0;
        if (t === undefined) return void round({});
        put({ s: 'had', t });
        askAt(t);
    }
    /** Back to the gift this person had. */
    function back(): void {
        if (gone || m.had === undefined) return;
        m.gift = m.had;
        delete m.had;
        m.stay = true;
        showGift();
    }
    /**
     * The box under a gift that is gone, where this person may have another: the time to the next round or to the time
     * when what is left is free for all, and a press that goes there; or, when that has come, the press alone. Where a
     * browser may have several and there are no rounds to wait for, the press at once: the guard says if the network
     * has had its share. Once the link hands out nothing more, that is said, with no press.
     */
    function moreBox(g: Held): { el: HTMLElement; paint(): void } {
        const name = h('span');
        const figure = h('span', { class: 'guard-held-count', role: 'timer', 'aria-live': 'off' });
        const line = h('div', { class: 'guard-more-line' }, name, figure);
        const note = h('p', { class: 'note' });
        let to: number | undefined;
        const go = h('button', { type: 'button', class: 'btn', onclick: () => goOn(g, to) });
        const el = h('div', { class: 'guard-more', hidden: true }, line, note, go);
        const set = (x: HTMLElement, text: string): void => {
            if (x.textContent !== text) x.textContent = text;
        };
        /** When this box first stood on the screen: how many are left is asked afresh then, and nothing is said before the answer. */
        let asked: number | undefined;
        return {
            el,
            paint() {
                const r = chosenRounds();
                el.hidden = true;
                if (!canMore()) return;
                if (asked === undefined && el.isConnected) {
                    asked = performance.now();
                    void refresh();
                }
                if (asked === undefined || m.look!.at < asked) return;
                // Only gifts nobody was handed are for one who has had one.
                const l = m.look!.look;
                const n = l.free ?? 0;
                const now = serverNow();
                const stop = stopTime();
                let says: [string, string, string] | null;
                to = undefined;
                if (stop !== null && now >= stop) says = [t(l.end !== undefined ? 'gd.end.had' : 'gd.stop.had'), '', ''];
                else if (n === 0) return;
                // No rounds, and a browser may have several: the press, unless the guard, reading this gift as gone
                // already, named no moment for another (the network has had its number).
                else if (r === null) says = g.more !== null || !g.gone ? [t('gd.seat.more'), '', t('gd.more.next')] : null;
                else says = inRounds(r.w, r.l, now);
                if (says === null) return;
                el.hidden = false;
                const left = to === undefined ? null : Math.max(0, Math.ceil(to - now));
                set(name, says[0]);
                name.classList.toggle('strong', left === null);
                set(figure, left === null ? '' : left < 3600 ? fmtRun(left) : fmtLeft(left));
                set(note, says[1]);
                note.hidden = says[1] === '';
                set(go, says[2]);
                go.hidden = says[2] === '';
                // A press that asks now is the thing to do; one that only waits is not.
                go.classList.toggle('btn-primary', left === null);
                go.classList.toggle('btn-secondary', left !== null);
            },
        };
        /** What the box says on a link handed out in rounds: the round under way, the next one, or the time after them. */
        function inRounds(w: Extract<RuleWhen, { kind: 'drip' }>, l: Look, now: number): [string, string, string] | null {
            const n = l.free ?? 0;
            const total = roundsOf(w, l.count);
            const at = (s: number): number => Math.min(total - 1, Math.floor((s - w.t) / w.everySec));
            const free = freeTime();
            const j = at(now);
            let says: [string, string, string] | null;
            if (free !== null && now >= free) says = [t(n === 1 ? 'gd.more.left.one' : 'gd.more.left', { n }), t('gd.more.now'), t('gd.more.next')];
            // Where a browser may have several, the round under way may have more for it: the guard says if not.
            // (Unless the guard named a later moment for it: then the countdown to that is shown below.)
            else if ((l.seat && (g.more === null || g.more <= now)) || (g.more !== null && g.more <= now) || (l.each && at(g.at) < j)) says = [t('gd.more.on', { n: j + 1, total }), '', t('gd.more.next')];
            else if (l.each && j < total - 1) {
                to = w.t + (j + 1) * w.everySec;
                says = [t('gd.more.round', { n: j + 2, total }), t('gd.more.round.note'), t('gd.more.round.go')];
            } else if (free !== null) {
                to = free;
                says = [t('gd.more.free.label'), t('gd.more.free.note'), t('gd.more.free.go')];
            } else if (stopTime() !== null) says = [t('gd.rounds.stop'), '', ''];
            // The last round, and nothing after it: nothing to say, and no box.
            else says = null;
            return says;
        }
    }

    // --- Asking the guard.
    /**
     * What a wait until `t` is: the seat is in a draw that ends then, every gift is handed out and the first may be
     * free again then, the link's time has not come, or it is not its turn yet. A draw is one only when the guard says this
     * seat is in it: the end of a draw and the lapse of somebody's promise can be the same moment, and a seat told "you
     * are in this draw" must be in one.
     */
    function waitScene(look: Look, a: { readonly t: number; readonly draw: boolean; readonly kept: boolean; readonly drawn?: Drawn; readonly in?: boolean }): Scene {
        const w = look.when;
        const ahead = aheadOf(look);
        // A seat whose name was taken ahead is in the draw from the press on: until the set time, said as such.
        if (a.draw) return ahead !== null && serverNow() < ahead.t ? { s: 'draw', t: a.t, ahead: true } : { s: 'draw', t: a.t };
        // Before the moment is held against the link's time: on the guard's word alone, as a draw is. Where the giver's
        // end comes first, the page asks again at the end: from then on nobody new is handed a gift.
        if (a.kept) return { s: 'kept', t: Math.min(a.t, look.end ?? a.t) };
        // Where names are taken ahead, a page that asked before they are is told from when: still a wait for the set time.
        if (w.kind !== 'now' && (a.t === w.t || (ahead !== null && a.t === ahead.from))) return { s: 'before', t: w.t, bar: look.exact, ...aheadNow(look) };
        const d = a.drawn;
        if (ownDraw(d, a.in === true)) return { s: 'turn', t: a.t, drawn: { n: d.entries, k: d.gifts } };
        // A draw whose names were taken ahead, and this seat was not in it: unless this page was refused a place in it.
        const other = ahead !== null && a.drawn !== undefined && a.in !== true && a.drawn.end !== m.drew && m.listFull !== true;
        return other ? { s: 'turn', t: a.t, other: true } : { s: 'turn', t: a.t };
    }
    /**
     * Whether a draw's numbers are worth saying to this page: the draw is the one it was told it is in (`Memory.drew`),
     * or where names are taken ahead the guard says this seat was in it (`told`: a page loaded again knows nothing of
     * the draw), and it drew among more seats than it had gifts for. Where every seat won, "among so many" would claim a contest
     * there was not; a page that came after the draw, or was in another, was not among them.
     */
    function ownDraw(d: Drawn | undefined, told = false): d is Drawn {
        return d !== undefined && (told || (m.drew !== undefined && d.end === m.drew)) && d.gifts >= 1 && d.entries > d.gifts;
    }

    /** Ask again at `at` on the guard's clock, a moment later by chance (`chance` at the most, in milliseconds). */
    function schedule(at: number, then: () => void, chance: number = jitterMs): void {
        stopTimer();
        const ms = (at - serverNow()) * 1000;
        if (ms > FAR_MS) {
            const mine = setTimeout(() => void refresh().then(() => timer === mine && schedule(at, then, chance)), FAR_MS);
            timer = mine;
            return;
        }
        // A moment that is already past (the guard named it a moment ago): not asked again in the same instant.
        timer = setTimeout(then, (ms > 0 ? ms : 2000) + Math.random() * chance);
    }

    /** Ask for a gift at the moment the screen counts down to. */
    function askAt(at: number): void {
        const draw = scene?.s === 'draw';
        schedule(at, () => void round({ quiet: !draw, draw }), scene?.s === 'kept' ? keptJitterMs : jitterMs);
    }

    /** A look alone: the clock, the counts and the board. What cannot be asked now is left as it was. */
    async function refresh(): Promise<void> {
        const r = await guardCall(ctx.guard, 'look', JSON.stringify({ lid: lidText }), readLook);
        if (gone || !r.ok || !fits(r.value)) return;
        m.look = { look: r.value, at: performance.now(), wall: Date.now() };
        redress();
        noteBoard();
        // The gifts became known as paid for (or no longer are) while the page waits for the time: the bar follows.
        if (scene?.s === 'before' && scene.bar !== r.value.exact) put({ ...scene, bar: r.value.exact });
        paintBar();
    }

    /** A password was typed that the guard has not accepted yet: every try of it is one a person made. */
    const unproved = (): boolean => link.guarded?.password === true && m.keys !== undefined && m.keys !== m.proved;
    /** The screen whose moment is still to come. */
    const counting = (): TimedScene | undefined => (m.due !== undefined && m.due.t > serverNow() ? m.due : undefined);

    /**
     * The guard gave no answer (it is busy, or was not reached): what stands on the screen, and when the page asks again.
     *
     * A countdown stays as it is until its moment, and then the page asks, whatever came of the tries before. Once the
     * moment has come (or where there is none) the page is asking, and after a second try in vain says that it could not
     * and goes on trying; that screen stays until there is an answer, or the tries are over.
     */
    function tryAgain(busy: boolean, o: Opts): void {
        const wait = counting();
        if (wait === undefined && m.due !== undefined) {
            // The moment has come since: however many tries there were before it, this is the first of a new row.
            delete m.due;
            tries = 0;
        }
        tries++;
        const over = tries > (unproved() ? (busy ? PASSWORD_TRIES : 0) : QUICK_TRIES + MINUTE_TRIES);
        const step = tries > QUICK_TRIES ? 60_000 : Math.min(30_000, 1000 * 2 ** tries);
        // By chance up to half as long again: pages that were refused together do not all come back together.
        const ms = step + Math.random() * (jitterMs && Math.max(jitterMs, step / 2));
        if (wait !== undefined) {
            put(wait);
            // Nor is a try begun that could still be on its way when the moment comes.
            if (over || ms > (wait.t - serverNow()) * 1000 - GUARD_WAIT_MS) return askAt(wait.t);
        } else if (over) return put({ s: 'down', again: false });
        else if (scene?.s === 'down' || (!busy && tries > 1)) put({ s: 'down', again: true });
        else if (busy) {
            if (scene?.s !== 'unfunded' && !(scene?.s === 'load' && scene.text === 'gd.busy')) put({ s: 'load', text: 'gd.busy' });
        } else if (timed(scene) || scene?.s === 'lock') put({ s: 'load', text: 'gd.load' });
        stopTimer();
        timer = setTimeout(() => void round({ ...o, quiet: true }), ms);
    }

    function failed(r: GuardFail, o: Opts): void {
        if (r.why === 'unreachable' || r.why === 'busy') return tryAgain(r.why === 'busy', o);
        tries = 0;
        if (r.why !== 'refused') return invalid();
        switch (r.reason) {
            case 'password':
                // A link whose guard asks no password never refuses for one: an answer this page does not know.
                if (m.look?.look.password !== true) return invalid();
                if (r.until !== undefined) {
                    const until = r.until;
                    if (m.keys !== undefined && !unproved()) {
                        // Others on this network tried too often; the password of this page is known to be right. What
                        // it waits for stands, and it asks then; with nothing to wait for, when it may be asked again.
                        const wait = counting();
                        put(wait ?? { s: 'lock', until });
                        return askAt(wait?.t ?? until);
                    }
                    // The wait over, the form comes back with what was typed in it, and the person sends it: the page
                    // does not ask by itself, so that every try of a password is one a person made.
                    delete m.keys;
                    put({ s: 'lock', until });
                    return schedule(until, () => put({ s: 'pw', wrong: false }));
                }
                delete m.keys;
                return put({ s: 'pw', wrong: true });
            case 'network': {
                const until = r.until;
                if (until === undefined) return put({ s: 'network' });
                put({ s: 'network', t: until });
                return askAt(until);
            }
            case 'unfunded':
                return put({ s: 'unfunded' });
            case 'unknown':
                return put({ s: 'unknown' });
            case 'full': {
                if (r.until === undefined) return invalid();
                // The list of names taken ahead is full: said so, and the page asks at the set time as anybody there does.
                const ahead = o.checkin === true ? aheadOf(m.look?.look) : null;
                if (ahead !== null && serverNow() < ahead.t) {
                    m.listFull = true;
                    put({ s: 'before', t: ahead.t, bar: m.look!.look.exact, ahead: 'full' });
                    return askAt(ahead.t);
                }
                put({ s: 'full', t: r.until });
                return askAt(r.until);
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
        /** Put this seat's name in the draw of the set time, where names are taken ahead (`checkIn`). */
        readonly checkin?: boolean;
    }
    const askBody = (keys: GuardKeys, password: boolean, about: { readonly lost?: number; readonly more?: number; readonly checkin?: true } = {}): string =>
        JSON.stringify({ lid: lidText, kProof: b64urlEncode(keys.kProof), seat: b64urlEncode(seatOf(seatRoot(), lid)), ...(password ? { pwProof: b64urlEncode(keys.pwProof) } : {}), ...about });

    /** One round: a look when one is due, then one ask, and the screen its answer calls for. Never two at once. */
    async function round(o: Opts): Promise<void> {
        if (gone || running || m.gift !== undefined) return;
        running = true;
        started = performance.now();
        stopTimer();
        stopSoon();
        try {
            await run(o);
        } catch {
            // Whatever went wrong on the way, "asking the server" must not stand for good: said as not asked, with a
            // way to try again; or, while a countdown runs, left to its moment.
            if (gone || m.gift !== undefined) return;
            const wait = counting();
            // Drawn anew, whatever is there of it.
            scene = null;
            put(wait ?? { s: 'down', again: false });
            if (wait !== undefined) askAt(wait.t);
        } finally {
            running = false;
        }
        // The name was asked to be put in while that ask was under way: asked now.
        if (queued && !gone && m.gift === undefined) {
            queued = false;
            void round({ checkin: true });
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
        // A hold ends a while after the gift was handed out. A moment far beyond the longest is not one this guard
        // names: the gift is shown as kept for nobody, rather than a promise put on screen that no guard made.
        const held = a.held !== null && a.held <= serverNow() + HELD_MOST_SEC ? a.held : null;
        const at = held === null ? serverNow() : held - (m.look?.look.holdSec ?? HOLD_SEC);
        // Won in this page's own draw: how many names it was drawn from goes with the gift, for as long as it is on screen.
        // That draw handed this page its gift: its numbers are not said later under "not your turn yet".
        const d = a.drawn;
        const won = ownDraw(d, a.in) ? { drawn: d.entries } : {};
        if (d?.end === m.drew) delete m.drew;
        return { gift: a.gift, key, places: a.places, held, second: a.second, first: !again && !m.serverSaid, again, more: a.more, at, gone: a.gone, ...won };
    }
    async function run(o: Opts): Promise<void> {
        if (o.quiet !== true || scene === null) put({ s: 'load', text: o.draw === true ? 'gd.draw.reading' : 'gd.load' });
        // Asked by a page that waits for a gift kept for somebody else, with no look of its own.
        let waited = scene?.s === 'kept';
        // A look from before the device slept no longer tells the guard's time (`serverNow`): one is made afresh.
        const slept = m.look !== undefined && Math.abs(Date.now() - m.look.wall - (performance.now() - m.look.at)) > SLEPT_MS;
        if (o.fresh === true || m.look === undefined || slept || performance.now() - m.look.at > LOOK_OLD_MS) {
            waited = false;
            const r = await guardCall(ctx.guard, 'look', JSON.stringify({ lid: lidText }), readLook);
            if (gone) return;
            // Back at the gift they had, while the guard was looked at: nothing more is asked.
            if (m.gift !== undefined) return;
            if (!r.ok) return failed(r, o);
            // A link that says it has a password and a guard that asks none (or the other way round): not this link's guard.
            if (!fits(r.value)) return invalid();
            m.look = { look: r.value, at: performance.now(), wall: Date.now() };
            m.seen ??= r.value.now;
            redress();
            noteBoard();
        }
        const look = m.look!.look;
        if (look.password && m.keys === undefined) {
            tries = 0;
            return put({ s: 'pw', wrong: false });
        }
        if (m.keys === undefined) {
            m.keys = await guardKeys(K);
            if (gone || m.gift !== undefined) return;
        }
        const keys = m.keys;
        const askedAt = performance.now();
        // Another gift is asked for, naming the one this person had, only where the guard itself offered it (or its look
        // says that the time for it has come: `goOn`), and only once the page has read that gift as taken.
        const had = m.had;
        const more = had !== undefined && had.more !== null && come(had.more) ? had.gift.i : undefined;
        const r = await guardCall(ctx.guard, 'ask', askBody(keys, look.password, more !== undefined ? { more } : o.checkin === true ? { checkin: true } : {}), readAsk);
        if (gone) return;
        // A refusal for another reason than the password is an answer to one who gave the right one.
        if (r.ok || (r.why === 'refused' && (r.reason === 'network' || r.reason === 'full' || r.reason === 'unfunded'))) m.proved = keys;
        // Back at the gift they had, while the guard was asked.
        if (had !== undefined && m.had !== had) return;
        // The look is not made again for it: it was answered.
        if (!r.ok) return failed(r, { ...o, fresh: false });
        tries = 0;
        const a = r.value;
        // What the bar says between two turns after a draw follows every answer: gone once an answer comes without it.
        m.holding = a.kind === 'wait' || a.kind === 'gift' ? a.drawn?.holding : undefined;
        if (had !== undefined && (a.kind === 'lost' || (a.kind === 'gift' && a.gift.i === had.gift.i))) {
            if (a.kind === 'gift' && a.gone) {
                // The gift they had, and from when they may have another: never, later, or now.
                if (a.more === null) return back();
                m.had = { ...had, more: a.more };
                if (!come(a.more)) {
                    put({ s: 'had', t: a.more });
                    return askAt(a.more);
                }
                if (more === undefined) return run({ ...o, fresh: false });
            } else if (a.kind === 'lost') m.had = { ...had, more: null };
            // The guard still reads it as there, or speaks of another gift by now: asked again a few times, quietly.
            if (stillTries >= STILL_TRIES) return back();
            stopTimer();
            timer = setTimeout(() => void round({ quiet: true }), stillMs * 2 ** stillTries++ + Math.random() * jitterMs);
            return;
        }
        if (a.kind === 'none') {
            noneAt = performance.now();
            put(a.lapsed && aheadOf(look) !== null ? { s: 'lapsed', over: a.over } : { s: a.over ? 'over' : 'none' });
            // The last look still counts some: the next says whether that is so. One that counts none already agrees.
            if (look.left > 0) void refresh();
            return;
        }
        if (a.kind === 'lost') return invalid();
        if (a.kind === 'wait') {
            // Asked for a moment before the time had come (`come`): the screen stays as it is until it has.
            if (more !== undefined && !a.kept && a.draw !== true && come(a.t)) return askAt(a.t);
            // For a gift kept for somebody else, not before KEPT_GAP_MS have passed since this ask: the countdown is to
            // the moment the page will ask.
            const at = a.kept ? Math.max(a.t, serverNow() + (askedAt + keptGapMs - performance.now()) / 1000) : a.t;
            // The draw this page is in, by the moment it ends: its numbers, told later, are known by it.
            if (a.draw) m.drew = a.t;
            const sc = waitScene(look, { ...a, t: at });
            put(sc);
            // A wait for gifts kept for others asks again at the giver's end, where that comes first (`waitScene`).
            askAt(sc.s === 'kept' || sc.s === 'before' ? sc.t : at);
            // Told to wait once more: gifts were taken home meanwhile, and the screen says how many.
            if (a.kept && waited) void refresh();
            return;
        }
        const held = await adopt(keys, a, false);
        if (gone) return;
        // An answer this page can do nothing with, and asking again would bring the same: said as a link a newer page
        // made, not as a connection to check.
        if (held === null) return invalid();
        typed = '';
        delete m.had;
        m.stay = false;
        m.gift = held;
        showGift();
    }

    // --- The gift.
    /** The box of the one a gift was first handed to: the time left as it runs. Only its figure changes, and it is not read out each time. */
    function holdBox(): { el: HTMLElement; paint(sec: number): void } {
        const figure = h('span', { class: 'guard-held-count', role: 'timer', 'aria-live': 'off' });
        return {
            el: h('div', { class: 'guard-held-box', hidden: true }, h('span', null, t('gd.held.run.label')), figure),
            paint(sec) {
                figure.textContent = fmtRun(sec);
            },
        };
    }
    /** In `line`, the same in a sentence: the small print of the open gift. */
    function runningLine(line: HTMLElement, sec: number): void {
        let figure = line.querySelector<HTMLElement>('[role="timer"]');
        if (figure === null) {
            figure = h('span', { class: 'guard-held-figure', role: 'timer', 'aria-live': 'off' });
            const [before, after] = t('gd.held.note.run').split('{left}');
            line.replaceChildren(before ?? '', figure, after ?? '');
        }
        figure.textContent = fmtRun(sec);
    }
    /** In `box`, the sentence for one who was handed a gift that somebody else had been handed before. */
    function secondHolder(box: HTMLElement): void {
        box.textContent = t('gd.held.second');
    }
    function showGift(): void {
        const g = m.gift;
        if (gone || g === undefined) return;
        stopTimer();
        leaveAll();
        scene = null;
        delete m.due;
        barOn = false;
        bar.hide();
        const own = placeOfHash({}, g.gift.pkh).address;
        // The gift is never sent to another gift of its own link. (Checked when the gift was adopted; noted again for a
        // screen drawn again.)
        kit.avoid(g.places, own);
        const lead = h('p', { class: 'lead' });
        const box = holdBox();
        /** The line with the small print that says until when the gift is kept, while it is on screen. */
        let fine: HTMLElement | null = null;
        /** How many seconds it is still kept for this person alone; 0 when it is not, or not any more. */
        const left = (): number => (g.held === null ? 0 : Math.max(0, Math.ceil(g.held - serverNow())));
        /** What the screen says of the hold now: the seconds left, whether they are shown running, and a second holder. */
        const holdNow = (): StoryHold => {
            const n = left();
            return { left: n, runs: n > 0 && n <= RUN_SEC + ((m.look?.look.holdSec ?? HOLD_SEC) <= RUN_SEC ? BEHIND_SEC : 0), second: g.second };
        };
        /** Looks at the guard after a sleep still under way: nothing is said of the hold meanwhile. */
        let looks = 0;
        const paintHold = (): void => {
            const { left: n, runs } = holdNow();
            const shown = Math.min(n, RUN_SEC);
            box.el.hidden = g.second || !runs;
            box.paint(shown);
            if (g.second) secondHolder(lead);
            else {
                const says = n === 0 ? t('gd.held.over') : runs ? t('gd.held.run') : t('gd.held', { time: fmtAt(g.held!) });
                // Set only when it changes: the same words put in again may be read out again.
                if (lead.textContent !== says) lead.textContent = says;
            }
            if (fine === null) return;
            // The hold is over on the open gift too: the line that named its end goes.
            if (n === 0) {
                fine.remove();
                fine = null;
            } else if (!runs) fine.textContent = t('gd.held.note', { time: fmtAt(g.held!) });
            else runningLine(fine, shown);
        };
        paintHold();
        /** Whether the hold is still counted down here. */
        let counting = left() > 0;
        const slept = sleeps();
        // After a sleep the guard is looked at afresh: the time left is counted by its clock (`serverNow`), and nothing
        // is said of it until that look is over ("over" is said for good). Whichever reads the hold first notices.
        const woke = (): void => {
            if (!counting || !slept()) return;
            looks++;
            void refresh().finally(() => looks--);
        };
        if (counting) {
            leadTimer = setInterval(() => {
                woke();
                if (looks > 0) return;
                paintHold();
                if (left() === 0) {
                    counting = false;
                    clearInterval(leadTimer);
                }
            }, 1000);
        }
        const more = moreBox(g);
        if (canMore()) {
            counted.push(more.paint);
            const slept = sleeps();
            ticker = setInterval(() => {
                if (slept()) void refresh();
                more.paint();
            }, 1000);
        }
        const part: SharedPart = {
            lead: h('div', { class: 'guard-held' }, box.el, lead),
            bar,
            more: more.el,
            keeps: canMore,
            none: () => false,
            opens: () => false,
            onState(kind, state) {
                if (gone) return;
                if (kind === 'funded') m.funded.add(g.gift.i);
                if (kind !== 'taken') {
                    barOn = false;
                    return bar.hide();
                }
                // Opened again by one whose gift is gone, and the guard offers another, now or later: on to that. (A gift
                // this tab saw there went from under the reader's eyes: that is said, with the box under it.) Where a
                // browser may have several, a second holder whose gift the first took goes on this way too: it is
                // handed a gift counted for its network, not the one owed in the stead of the gift it lost.
                if (g.more !== null && m.stay !== true && !m.funded.has(g.gift.i)) {
                    const to = come(g.more) ? undefined : g.more;
                    return void Promise.resolve().then(() => m.gift === g && goOn(g, to));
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
            held: () => {
                woke();
                return looks > 0 ? null : holdNow();
            },
            board: () => entry?.compact() ?? null,
            invite: () => (g.drawn === undefined ? null : t('gd.drawn.won', { n: g.drawn })),
            note(open) {
                if (!open) return g.again ? h('p', { class: 'note' }, t('gd.again')) : g.first ? serverLine() : null;
                fine = left() > 0 ? h('p', { class: 'note' }) : null;
                paintHold();
                return fine;
            },
        };
        const group = makeGroup(ctx.chain, [g.key], [placeOfHash({}, g.gift.pkh)], false);
        // One gift, so nothing ever takes its place from here: another gift comes only from the guard (`askLost`).
        group.view = { moveTo() {}, ended: () => showGift(), none() {} };
        grp = group;
        giftOff = kit.gift(root, ctx, link, g.key, part, { grp: group, gi: 0, all: g.places }, m.look?.look.wrapper === link.wrapper);
        if (m.look !== undefined) bar.count(barState(m.look.look));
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
        const r = await guardCall(ctx.guard, 'ask', askBody(keys, look.password, { lost: g.gift.i }), readAsk);
        if (gone || m.gift !== g) return;
        const later = (ms: number): void => {
            stopTimer();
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

    // A phone does not wake a page in the background on time: back on the screen, the page asks at once; so too when the
    // device is back on line. To come back counts as a press. The tries start anew with either.
    const onWake = (e: Event): void => {
        const online = e.type === 'online';
        if (gone || m.gift !== undefined || scene === null || (!online && document.visibilityState !== 'visible')) return;
        const s = scene.s;
        if (s === 'lock') {
            const until = scene.until;
            void refresh().then(() => {
                if (gone || scene?.s !== 'lock' || serverNow() < until) return;
                // Keys are left only where their password is known to be right.
                if (m.keys !== undefined) return void round({ quiet: true });
                stopTimer();
                put({ s: 'pw', wrong: false });
            });
            return;
        }
        if (s === 'down' && !online) return fresh();
        if (s !== 'down' && s !== 'unfunded' && !timed(scene) && !(s === 'load' && tries > 0)) return;
        const ask = (): void => {
            tries = 0;
            void round({ fresh: true, quiet: true });
        };
        if (!online) return ask();
        if (unproved()) return;
        // An ask under way is the first of a new row of tries: it may have been sent before the device was on line.
        if (running) tries = 0;
        else if (timed(scene)) {
            // Whoever was cut off together is back together: a little later by chance. Not where it could still be on its
            // way when the moment comes: the ask at the moment is set already, as it is (or a try) whenever this is passed
            // over.
            const ms = Math.random() * keptJitterMs;
            if (soon !== undefined || performance.now() - started < ONLINE_GAP_MS || ms >= (scene.t - serverNow()) * 1000 - GUARD_WAIT_MS) return;
            soon = setTimeout(ask, ms);
        } else if (timer === undefined || performance.now() - started >= ONLINE_TRYING_MS) ask();
        else soon ??= setTimeout(ask, ONLINE_TRYING_MS);
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);

    if (m.gift !== undefined) {
        // A screen drawn again: the gift this tab was handed, with no new ask.
        showGift();
        void refresh();
    } else if (!canSeal()) {
        // A sealed key is opened by the browser's own cipher and by nothing else. Without it no gift could be opened,
        // so none is asked for (an ask would hand this seat a gift it cannot open and keep it from others for the
        // hold), and it is said as what it is, not as a connection to check.
        put({ s: 'cannot' });
    } else {
        // Drawn again while it counts down: the countdown is put back at once, and stands whatever the guard answers now.
        const wait = counting();
        if (wait !== undefined) put(wait);
        void round({ fresh: true, quiet: wait !== undefined });
    }

    return () => {
        gone = true;
        stopTimer();
        document.removeEventListener('visibilitychange', onWake);
        window.removeEventListener('online', onWake);
        closeBoardFor(b);
        b.changed = () => {};
        leaveAll();
        bar.destroy();
    };
}
