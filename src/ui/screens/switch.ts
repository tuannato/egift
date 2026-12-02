import { FLOOR_SATS, cryptoRandom, holdings, lostFor, shuffled } from '../../core';
import type { Chain, OutPointRef, PackageKey, PackageState, Place } from '../../core';
import type { WrapperDef } from '../../stage';
import { markLost, pressedHere, previewSweep } from './takeHome';

/**
 * One link, several gifts: the gift on screen may go to someone else, and another of the same link take its place
 * without the person having to start again (`package.ts`, `sharedPage` and a shared riddle's answer).
 *
 * (a) The gift on screen is taken while the person is looking and has pressed nothing: another gift still there takes
 *     its place, quietly (`seenTaken`).
 * (b) The person pressed "take it home" and lost the race: another gift goes to the SAME address, without a press, at
 *     most `MAX_BROADCASTS` takes in all (`lostAt`). Only on proof: the other transaction is final (`lostFor`).
 *
 * Money first. A chain of automatic takes stops at the first answer that is not a proved lost race (done, pending,
 * any error), never sends anywhere but the address the person confirmed, never carries a token the person did not
 * agree to (`strictToken`), and reads only the gift it is about to try (no look at every gift of the link).
 * It lives here, not in a screen: a screen drawn again (a change of language) finds it running and shows it.
 */

/** What another gift's screen is handed when it takes the place of the one on screen. */
export interface Carry {
    /** The wrapper the first gift was shown in: the same link, the same giver (a paid one is not looked for again). */
    readonly def?: WrapperDef;
    /** The first gift was open: the next one is shown open, without its slide or its reveal. */
    readonly opened?: boolean;
    /** The take panel was open. */
    readonly take?: boolean;
    /** What was typed in its address box (only that: no choice of token, no press). */
    readonly draft?: string;
    /** (a) The amount had been on screen: it is said that this is another gift, with its amount. */
    readonly notice?: boolean;
    /** (a) The amount that was on screen (sats): the new figure counts from it (`swapAmount`). */
    readonly from?: bigint;
    /** (b) Take it home at once to this address with this token (null: XEC only). */
    readonly auto?: { readonly to: string; readonly asked: string | null };
}

/** The screen that shows a group's gifts. */
export interface GroupView {
    /** Put gift `i` on screen in place of the one there. */
    moveTo(i: number, carry: Carry): void;
    /** A chain ended at gift `i` (a lost race): it is drawn again as it is now. */
    ended(i: number): void;
    /** (a) found every other gift gone. */
    none(): void;
}

/** Automatic takes after a lost race: one chain at a time per group. */
interface Run {
    readonly to: string;
    readonly asked: string | null;
    readonly def: WrapperDef | undefined;
    /** The gift pressed for held a token and next to no XEC: the next must be one of those too. */
    readonly tokenOnly: boolean;
    /** Takes sent so far, the press included. */
    broadcasts: number;
    /** Gifts read to find the next one. */
    probes: number;
    /** Gifts tried, or found gone, in this chain: never tried again. */
    readonly tried: Set<number>;
    /** The gift the chain is at. */
    at: number;
    /** When it moved there (`Date.now()`): an automatic take not started within a minute is not started at all. */
    movedAt: number;
    /** Moved to a gift whose screen has not made its automatic take yet. */
    waiting: boolean;
}

/** The gifts that may take each other's place: those of a shared link, or of one answer to a shared riddle. */
export interface Group {
    readonly chain: Chain;
    readonly keys: readonly PackageKey[];
    readonly places: readonly Place[];
    /** What was last read at each gift (null: not read, or not known). Kept up to date by the screen and by this file. */
    readonly last: (PackageState | null)[];
    /** The ticket (`ticket()`) of the read that wrote each `last`: an older read never writes over a newer one. */
    readonly wrote: number[];
    /** Gifts not read yet are worth a try too (a riddle's answer, whose slots after the first gift were never read). */
    readonly unreadToo: boolean;
    view: GroupView | null;
    run?: Run;
    /** (a) is looking for another gift. */
    peeking?: boolean;
}

export const MAX_BROADCASTS = 3;
const PROBES_PER_SWITCH = 3;
const PROBES_PER_CHAIN = 6;
const AUTO_STALE_MS = 60_000;

let jitter: readonly [number, number] = [300, 1200];
/** For tests: the pause before another gift is tried, as [least, most] ms. */
export function setSwitchJitterForTests(least: number, most: number): void {
    jitter = [least, most];
}

export function makeGroup(chain: Chain, keys: readonly PackageKey[], places: readonly Place[], unreadToo: boolean, last?: readonly (PackageState | null)[]): Group {
    return { chain, keys, places, last: places.map((_, i) => last?.[i] ?? null), wrote: places.map(() => 0), unreadToo, view: null };
}

let tickets = 0;
/** Taken when a read starts (or when something is known without one): later is newer. */
export const ticket = (): number => ++tickets;
/** What gift `i` was read as, by a read that took ticket `t`: kept unless a newer read has written there. */
export function note(g: Group, i: number, t: number, s: PackageState): void {
    if (t < g.wrote[i]!) return;
    g.wrote[i] = t;
    g.last[i] = s;
}
const TAKEN: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true };

/**
 * A chain of automatic takes is running: the screen moves nothing of its own meanwhile. A chain left waiting for a
 * screen that never made its take (the person went elsewhere) is over after a minute: it holds nothing up for ever.
 */
export function switching(g: Group | undefined): boolean {
    const r = g?.run;
    if (r === undefined) return false;
    if (r.waiting && Date.now() - r.movedAt >= AUTO_STALE_MS) g!.run = undefined;
    return g!.run !== undefined;
}

const there = (s: PackageState | null): boolean => s !== null && s.kind === 'funded' && s.xecSats >= FLOOR_SATS;

/**
 * Read a few gifts, in an order drawn by chance among those last seen there (and, for `unreadToo`, those not read),
 * until one that `fits` is found. Each read is one gift's own address: never the whole link.
 */
async function probe(g: Group, skip: ReadonlySet<number>, budget: number, fits: (i: number, s: PackageState) => boolean, spent: () => void): Promise<{ i: number; state: PackageState } | 'none' | 'unread'> {
    const pool = shuffled(
        // Never a gift this tab already pressed for or signed for: what became of that one is its own screen's to say.
        g.places.map((_, i) => i).filter(i => !skip.has(i) && !pressedHere(g.places[i]!.address) && (there(g.last[i]!) || (g.unreadToo && g.last[i] === null))),
        cryptoRandom,
    );
    let unread = false;
    for (const i of pool.slice(0, Math.max(0, budget))) {
        spent();
        const t = ticket();
        let s: PackageState;
        try {
            s = await g.chain.read(g.places[i]!.address);
        } catch {
            unread = true;
            continue;
        }
        note(g, i, t, s);
        if (there(s) && fits(i, s)) return { i, state: s };
    }
    // Every gift that could still be there was asked about and none was, and no gift is unknown: none is left.
    const unknown = g.places.some((_, i) => !skip.has(i) && g.last[i] === null);
    return unread || unknown || pool.length > budget ? 'unread' : 'none';
}

/**
 * (a) The gift `from` was seen there and is now gone, and nothing was pressed for it here. Another one still there
 * takes its place. 'moved': it did; 'none': no other is left; 'unread': none could be found now (the plain screen).
 */
export async function seenTaken(g: Group, from: number, carry: () => Carry): Promise<'moved' | 'none' | 'unread'> {
    if (g.run !== undefined || g.peeking === true || pressedHere(g.places[from]!.address)) return 'unread';
    g.peeking = true;
    try {
        const s = g.last[from];
        note(g, from, ticket(), s?.kind === 'taken' ? s : TAKEN);
        const found = await probe(g, new Set([from]), PROBES_PER_SWITCH, () => true, () => {});
        // Pressed meanwhile, or a chain started: that press decides, not this look.
        const pressed = g.run !== undefined || pressedHere(g.places[from]!.address);
        if (typeof found === 'string' || pressed || g.view === null) {
            if (found === 'none' && !pressed) g.view?.none();
            return typeof found === 'string' && !pressed ? found : 'unread';
        }
        g.view.moveTo(found.i, carry());
        return 'moved';
    } finally {
        g.peeking = false;
    }
}

/** May gift `i`, as read (`s`), be taken without a press of its own, by what the person agreed to at their press? */
function fits(g: Group, r: Run, i: number, s: PackageState): boolean {
    if (r.asked === null) {
        // XEC only: from a gift that holds no token at all, so nothing is left behind and nothing unasked goes.
        if (s.hasToken) return false;
    } else {
        // The very token agreed to, all of it, with the XEC.
        if (!holdings(s.coins).some(x => x.tokenId === r.asked)) return false;
        if (r.tokenOnly !== (s.xecSats <= FLOOR_SATS)) return false;
    }
    const p = previewSweep(g.keys[i]!, g.places[i]!, s, r.to, r.asked);
    return !('code' in p) && p.tokenLeft !== true;
}

const pause = (): Promise<void> => new Promise(res => setTimeout(res, jitter[0] + (jitter[1] > jitter[0] ? cryptoRandom() % (jitter[1] - jitter[0]) : 0)));

/**
 * The chain ends at gift `at`: said as a lost race there (or, `mine`, as gone to the address the person entered, never
 * as lost and never with how many were tried), drawn again. Nothing more is sent.
 */
function end(g: Group, r: Run, at: number, mine = false): void {
    if (g.run !== r) return;
    g.run = undefined;
    markLost(g.places[at]!.address, mine ? 0 : r.broadcasts > 1 ? r.broadcasts : 0, mine);
    g.view?.ended(at);
}

/** One step of a chain: what the lost race at `from` means, and then the next gift, if any. */
async function step(g: Group, r: Run, from: number, lost: { readonly txid?: string; readonly spent?: readonly OutPointRef[] }): Promise<void> {
    let v: 'gone' | 'mine' | 'unsure';
    try {
        v = await lostFor(g.chain, g.places[from]!.address, lost, r.to);
    } catch {
        v = 'unsure';
    }
    if (g.run !== r) return;
    note(g, from, ticket(), TAKEN);
    // Not proved, or it went to this very address, or no screen is left to show another: nothing more is taken.
    if (v !== 'gone' || r.broadcasts >= MAX_BROADCASTS || g.view === null) return end(g, r, from, v === 'mine');
    // Several people who lost the same race do not all reach for the same next gift at the same moment.
    await pause();
    if (g.run !== r) return;
    const found = await probe(g, r.tried, Math.min(PROBES_PER_SWITCH, PROBES_PER_CHAIN - r.probes), (i, s) => fits(g, r, i, s), () => void r.probes++);
    if (g.run !== r) return;
    if (typeof found === 'string' || g.view === null) return end(g, r, from);
    r.tried.add(found.i);
    r.at = found.i;
    r.movedAt = Date.now();
    r.waiting = true;
    // The gift that was lost is said lost (its screen is about to go).
    markLost(g.places[from]!.address);
    g.view.moveTo(found.i, { ...(r.def ? { def: r.def } : {}), opened: true, take: true, auto: { to: r.to, asked: r.asked } });
}

/**
 * (b) The take of gift `from` lost the race (`TakeHomeOpts.onLost`). A first loss starts a chain; a loss of a gift the
 * chain itself was taking goes on with it. `def`, `tokenOnly`: of the gift pressed for.
 */
export function lostAt(g: Group, from: number, lost: { readonly txid?: string; readonly spent?: readonly OutPointRef[] }, ask: { readonly to: string; readonly asked: string | null; readonly auto?: boolean }, def: WrapperDef | undefined, tokenOnly: boolean): void {
    let r = g.run;
    if (r === undefined && ask.auto === true) {
        // A take made without a press, whose chain is over (it was pending, and a "check again" found it lost): it
        // starts no chain of its own. Only a press does.
        markLost(g.places[from]!.address);
        g.view?.ended(from);
        return;
    }
    if (r === undefined) {
        r = { to: ask.to, asked: ask.asked, def, tokenOnly, broadcasts: 1, probes: 0, tried: new Set([from]), at: from, movedAt: Date.now(), waiting: false };
        g.run = r;
    } else if (r.at !== from || r.to !== ask.to || r.asked !== ask.asked) {
        // Not the gift, the address or the token of the chain that runs: nothing goes on from here.
        markLost(g.places[from]!.address);
        g.view?.ended(from);
        return;
    }
    void step(g, r, from, lost);
}

/** The automatic take of gift `i` may be made now: its chain still runs, is at it, and is not a minute old. */
export function autoLive(g: Group, i: number): boolean {
    return switching(g) && g.run!.at === i && g.run!.waiting;
}

/** The automatic take of gift `i` was sent: one more of the few a chain may make. */
export function autoStarted(g: Group, i: number): void {
    if (g.run === undefined || g.run.at !== i) return;
    g.run.broadcasts++;
    g.run.waiting = false;
}

/**
 * The automatic take of gift `i` was not made (any doubt): the chain ends, and the gift's form stays for a press. Only
 * a chain still waiting for that take: one whose take was sent goes on, or ends, by its verdict.
 */
export function autoFailed(g: Group, i: number): void {
    if (g.run !== undefined && g.run.at === i && g.run.waiting) g.run = undefined;
}

/**
 * Gift `i` was found gone by its own first read, before its automatic take: someone was quicker between the look and
 * the screen. A lost race with nothing signed: the chain goes on (`lostFor` decides).
 */
export function goneAtMount(g: Group, i: number): void {
    const r = g.run;
    if (r === undefined || r.at !== i) return;
    r.waiting = false;
    void step(g, r, i, {});
}

/** A take of gift `i` ended other than in a lost race (done, pending, an error): a chain at it is over. */
export function settledAt(g: Group, i: number): void {
    if (g.run !== undefined && g.run.at === i) g.run = undefined;
}
