import { DEFAULT_WRAPPER, FLOOR_SATS, MAX_SWEEP_INPUTS, tokenOnly, numberMarks, placeOf, placeOfHash, plainPlace, timedGifts, guardedLinks, deriveKey, encodeLink, entitlement, stampedIn, formatXec, holdings, normaliseAnswer, unlockKey, riddleRoot, BATCH_MAX, giftsOf, shuffled, cryptoRandom } from '../../core';
import type { Chain, GiftToken, PackageKey, PackageLink, PackageState, Place, TokenMeta, TxDetail, WatchNews } from '../../core';
import { otherTokens, tokenCard } from '../tokens';
import { lockOf, lookOf, scene, sceneIfHere } from '../../wrappers/scenes';
import { offerOf, inLang } from '../../wrappers/meta';
import { giftNumber, pickAt, pickOf, picked, picksOf } from '../../wrappers/picks';
import { dressed } from '../../wrappers/looks';
import { artUrl } from '../../wrappers/artUrl';
import { isBare, shelfById } from '../../wrappers/shelf';
import type { WrapperDef } from '../../stage';
import { stageCard, prefersReducedMotion } from '../stageCard';
import { clear, h, svg } from '../dom';
import { newerParts, offerReload } from '../staleBuild';
import type { Dispose } from '../dom';
import type { Ctx } from '../ctx';
import { getLang, localeOf, t } from '../../i18n';
import { cleanUserText, setUserText } from '../text';
import { ribbon } from '../ribbon';
import type { RibbonShape } from '../ribbon';
import { qrPanel } from './qr';
import { plate } from '../plate';
import { layout, enter, fold } from '../layout';
import { amountBlock, sealedBlock, shortId, swapAmount } from '../amount';
import { aboutXec } from '../ecash';
import { explorerRef } from '../explorer';
import { tick } from '../stopwatch';
import { cue, score } from '../sound';
import { track } from '../busy';
import { destroyCapsules } from '../capsule';
import { followStep, slideToOpen } from '../slide';
import { autoKeep, downloadKeepsake, dressOf, isKept, keep, keepableWish, keptId, removeKept, setAutoKeep } from '../kept';
import type { Kept, KeptToken } from '../kept';
import { keepsakeLook } from '../keepsakeArt';
import type { KeepsakeLook } from '../keepsakeArt';
import { giveDraft, lostTries, pressedHere, previewSweep, resetTakeChoice, takeDraft, takeHolds, takeHomePanel, takeLost, takenHere, wentToEntered } from './takeHome';
import { autoFailed, autoLive, autoStarted, goneAtMount, lostAt, makeGroup, note, seenTaken, settledAt, switching, ticket } from './switch';
import type { Carry, Group, GroupView } from './switch';
import { forgetClock, timedWatch } from '../timed';
import { barFeed, sharedView } from '../barFeed';
import { boardEntryFor, closeBoardFor } from '../boardEntry';
import { STORY_KEY, onStoryEntry } from '../innerEntry';
import type { StoryHold } from '../story';
import { isStoryOpen, kindOf, storyAllow, storyLand, storyLeave, storyScreen, storyWrapperPress } from '../storyEntry';
import type { BoardEntry, BoardGift, BoardSource } from '../boardEntry';
import type { SharedView } from '../barFeed';
import type { BarState, StatusBar } from '../statusBar';
import { cachedGiftTokens, cachedMeta, coinSig, forgetBarTokens } from '../barToken';
import type { TimedWatch } from '../timed';

type PanelKind = 'take' | 'qr';

/** Where the never-sent preview sweep is addressed: the all-zero P2PKH address. Only its size matters. */
const PREVIEW_TO = 'ecash:qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7ratqfx';

/** The package whose gift was already opened in this tab, so a language switch does not close it again. Not the secret: the address. */
let openedFor: string | null = null;

/**
 * What the screen showed for a package, kept in memory by its address so a
 * remount (a language switch) comes back exactly where it was: the open panel,
 * a finished take-home, and the last funded state while an operation holds
 * the screen. Never in storage; no secret.
 */
interface PkgMemory {
    panel: PanelKind | null;
    finished: boolean;
    lastFunded: PackageState | null;
    /** What arrived, once the gift is home: the record a person may choose to keep. Never the link or the wallet. */
    receipt?: Kept;
    /** Nothing is left at the package: the receipt is the whole gift. */
    whole?: boolean;
    /** The record was written once without a press: not again, so that taking it back out holds. */
    autoKept?: boolean;
    /** This tab saw the gift there: if it is then gone without a take from here, it went from somewhere else just now. */
    seen?: boolean;
    /** The fragment the gift's screen took out of the address once the gift was home. */
    doneHash?: string;
}
const memory = new Map<string, PkgMemory>();

/**
 * Riddle gifts answered in this tab, by their link secret, so a language
 * switch does not ask again. Memory only; gone with the tab.
 */
const unlocked = new Map<string, PackageKey>();
const secretId = (secret: Uint8Array): string => [...secret].map(b => b.toString(16).padStart(2, '0')).join('');

/**
 * The other places of the same link, by address: a timed gift's plain address and the reverse, and the other gifts of
 * a shared link. A gift is never sent to one of them (`takeHomePanel`, `avoid`). Public addresses only; memory only.
 */
const sameLink = new Map<string, readonly string[]>();
/**
 * `keys`: gifts of the link known here (`places`: their places, when the caller has made them already). Each key's place,
 * for a timed link its plain address too, and the places the link names by hash. What was noted before for any of
 * them is kept: one set per link, which only grows (every address in it is a place of the same secret).
 */
function noteSameLink(link: PackageLink, keys: readonly PackageKey[], places?: readonly Place[]): void {
    const add = new Set<string>();
    // Each address on its own: one that cannot be made leaves out only itself, never the others.
    const put = (make: () => string): void => {
        try {
            add.add(make());
        } catch {
            /* a place that cannot be made is refused where it is used */
        }
    };
    keys.forEach((k, i) => {
        put(() => (places?.[i] ?? placeOf(link, k)).address);
        if (link.opensAt !== undefined) put(() => plainPlace(k).address);
    });
    for (const s of [...(link.spots ?? []), ...(link.spot ? [link.spot] : [])]) {
        try {
            add.add(placeOfHash(link, s).address);
        } catch {
            /* a hash that names no place names nothing to avoid */
        }
    }
    for (const a of [...add]) for (const b of sameLink.get(a) ?? []) add.add(b);
    const all = [...add];
    for (const a of all) sameLink.set(a, all);
}
/**
 * The places of a guarded link, as its server named them with the gift it handed out (`guardReceiver.ts`): the page
 * holds one key of the link and none of the others, so the places come as addresses. Noted as one set, like the
 * gifts of any shared link: the gift is never sent to another gift of its own link.
 */
function notePlaces(addresses: readonly string[], own: string): boolean {
    // The gift's own place is one of its link's places. A list without it is not this link's list: nothing is noted
    // from it and the caller shows nothing of the gift, since the list is all that keeps a gift from being sent to
    // another gift of its own link.
    if (!addresses.includes(own)) return false;
    const all = [...new Set(addresses)];
    for (const a of all) sameLink.set(a, all);
    return true;
}
/** The same link with no time in it: where money sent to the plain address of a gift's key would be. */
function plainLinkOf(link: PackageLink): PackageLink {
    const { opensAt: _t, riddleWaits: _w, showAmount: _a, spot: _s, spots: _ss, ...rest } = link;
    return rest;
}
/**
 * The keys of one answer to a link shared by several (one in each slot), as far as the link names them: what the
 * safety net looks behind once the answer is known. Any of them may be where the giver's money went by mistake.
 */
function slotKeysOf(link: PackageLink, from: Uint8Array): PackageKey[] {
    const named = new Set((link.spots ?? []).map(s => s.join(',')));
    const out: PackageKey[] = [];
    for (let slot = 0; slot < BATCH_MAX; slot++) {
        const k = deriveKey(from, slot);
        if (named.size === 0 || named.has(placeOf(link, k).hash.join(','))) out.push(k);
    }
    return out;
}

/** For tests. */
export function forgetPackages(): void {
    memory.clear();
    forgetBarTokens();
    unlocked.clear();
    sameLink.clear();
    openedFor = null;
    forgetClock();
}

function fmtTime(sec: number): string {
    try {
        return new Intl.DateTimeFormat(localeOf(getLang()), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(sec * 1000));
    } catch {
        return '';
    }
}

/** Parse a fragment the way the router does. Exposed for the router. */
function invalidPage(root: HTMLElement, ctx: Ctx, newer = false): Dispose {
    // An empty plate: no wrapper, nothing to open.
    const card = stageCard(undefined);
    root.append(
        h(
            'section',
            { class: 'screen screen-invalid' },
            layout({
                kind: 'invalid',
                plate: plate(card, undefined, { caption: false }),
                body: [
                    // A link with something in it that only a later page knows: never read as far as it goes. The way on
                    // is the up-to-date page, which a reload fetches.
                    h('h1', null, t(newer ? 'pkg.newer.title' : 'pkg.invalid.title')),
                    h('p', { class: 'lead' }, t(newer ? 'pkg.newer.body' : 'pkg.invalid.body')),
                    newer
                        ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => location.reload() }, t('pkg.newer.cta'))
                        : h('button', { type: 'button', class: 'btn btn-primary', onclick: () => ctx.nav.toCreate() }, t('pkg.invalid.cta')),
                ],
            }),
        ),
    );
    return () => card.destroy();
}

/**
 * While a timed gift's time is far (`TimedWatch.far`), the watch's slow beat (25 s) reads only every 24th time: about
 * ten minutes (every 4th, ~100 s, while the gift is not there yet). Nothing can be taken before the time, news still
 * reads at once, and so does a place left unread.
 */
const FAR_BEATS = 24;
/** Looks in a row that may leave a plain address of the safety net unanswered and still read on every beat (~8 min). */
const NET_FAST = 20;

/**
 * A locked gift, before the answer: a lock, closed, and the giver's question.
 *
 * A link that names the gift's address (its spot; the default) lets the page
 * look before anyone answers. A gift already taken, or not funded yet, says so
 * at once and asks for no answer (a timed gift not funded yet keeps its question:
 * see `keepsAsking`). For a gift that is there, the page learns
 * whether its wrapper was paid for and fetches that wrapper's pictures, so the
 * right answer leads straight to the gift as it was wrapped. An answer is then
 * right exactly when its key is the key of that address: nothing is asked of
 * the network to tell a wrong one.
 *
 * A link without a spot (the giver chose to hide the gift's status, or the
 * link is an older one) names no address. An answer becomes a key; the key
 * names an address; what the network holds there says the rest:
 *
 * - money: the answer was right — on to the gift;
 * - a history and no money: right too, but the gift was already taken home;
 * - nothing at all: "not this one" (a wrong answer, or a gift not funded yet —
 *   the two cannot be told apart, and the screen says so).
 */
function lockedPage(root: HTMLElement, ctx: Ctx, link: PackageLink, onUnlocked: (key: PackageKey, root?: Uint8Array, seen?: ReadonlyMap<string, PackageState>) => void, timed?: TimedWatch): Dispose {
    /** The answer's own root, for a link with several gifts: which of its gifts is opened is looked at again when a timed gift opens. */
    let answerRoot: Uint8Array | undefined;
    /** What the answer's slots read, by address: another of its gifts is looked for among those not known gone (`switch.ts`). */
    const seen = new Map<string, PackageState>();
    // Every locked gift wears the same wrapper before the answer, a lock: the giver's own comes after it.
    const def = lockOf();
    const card = stageCard(def);
    storyScreen();
    let disposed = false;
    let working = false;
    /** News the watch brought while an answer was being tried: looked at once the try is over. */
    let missed: (() => void) | null = null;
    // Where the gift is, when the link says. Nobody signs a link: this is only ever used to look, and an answer's
    // own key is held against it.
    // (The hash a link names is spelled as the link's kind of gift spells its address: `placeOfHash`.)
    let spotPlace: Place | undefined;
    try {
        spotPlace = link.spot ? placeOfHash(link, link.spot) : undefined;
    } catch {
        spotPlace = undefined;
    }
    const spotAddress = spotPlace?.address;
    const spot = spotPlace !== undefined ? link.spot : undefined;
    const atSpot = (hash: Uint8Array): boolean => spot !== undefined && hash.length === spot.length && hash.every((b, i) => b === spot[i]);
    // A timed gift whose place reads empty may have been funded at the plain address of its key by mistake. Only a
    // right answer gives that key, so the question stays on the page beside "nothing here yet": answered, the gift's
    // screens look there once (the safety net). Without a time, an empty gift asks for no answer, as ever.
    const keepsAsking = link.opensAt !== undefined;

    // A link with several gifts may name where each of them is: used only to look, and to tell an answer of this
    // link from one that is not, without asking the network.
    const spotsHex: ReadonlySet<string> = new Set((link.many === true ? (link.spots ?? []) : []).map(s => [...s].map(b => b.toString(16).padStart(2, '0')).join('')));
    const hexOf = (pkh: Uint8Array): string => [...pkh].map(b => b.toString(16).padStart(2, '0')).join('');
    // The status bar: "3 of 9 gifts are still here", when the link says where they are, and (when the giver chose so)
    // what they hold. While the network is asked it says "checking" (a link to one gift: one gift; shared: how many),
    // and only while nothing is known yet: a later look changes nothing on screen until it has an answer.
    const feed = barFeed(ctx.chain, link, timed ? () => (timed.open ? null : timed.gate()) : undefined);
    const left = feed.bar.el;
    let known = false;
    /** The look at one gift has said "checking" once: a later look is quiet. */
    let looked = false;
    /**
     * One count at a time, as on the timed page: a count asked for while one is under way owes the places whose read had
     * begun before it, read again narrowly once it ends and merged into what it found (never shown alone).
     */
    let counting = false;
    let cBegun = new Set<number>();
    const cOwed = new Set<number>();
    let cOwedAsk = false;
    let cOwedRound = 0;
    /** A count asked for during a narrow count (or what it says after): every place is read again. */
    let cOwedAll = false;
    /** The pass under way is narrow (or is being said). */
    let cNarrow = false;
    /** Every place as the last count left it. */
    let cLast: (PackageState | null)[] | null = null;
    let cPass = 0;
    let countAgain: ReturnType<typeof setTimeout> | undefined;
    let cEarly: { found(): void; end(): void } | null = null;
    /**
     * A watch that reads on its own slow beat, and when the page or the network comes back (`Chain.watchBeats`): the
     * page then sets no beat of its own and does not read again on return, so one beat is all there is.
     */
    let beats = false;
    /** The last look could not read everything: a beat is worth a read. (Settled, only news is.) */
    let unsure = true;
    /** Beats let pass while settled: every 4th still reads (~100 s), in case the socket died without a word. */
    let quiet = 0;
    /** Beats since the last read, while a timed gift's time is far (`FAR_BEATS`). */
    let gap = 0;
    /** "Look again in a while", unless the watch's beat already does. */
    const later = (fn: () => void, count = false): void => {
        // The count and the look at one gift each keep their own timer: neither cancels the other's.
        if (count) {
            if (countAgain !== undefined) clearTimeout(countAgain);
            countAgain = beats ? undefined : setTimeout(fn, 15000);
            return;
        }
        if (again !== undefined) clearTimeout(again);
        again = beats ? undefined : setTimeout(fn, 15000);
    };
    async function countLeft(round = 0): Promise<void> {
        if (link.many !== true || link.spots === undefined || disposed) return;
        if (counting) {
            // During the first, full count: the places begun before it. During a narrow one: every place, since those
            // the full count read before this news are not in the narrow one's list.
            if (cNarrow) cOwedAll = true;
            else cBegun.forEach(i => cOwed.add(i));
            cOwedAsk = true;
            cOwedRound = round;
            return;
        }
        if (countAgain !== undefined) clearTimeout(countAgain);
        countAgain = undefined;
        if (!known) feed.reading(true);
        let places: Place[];
        try {
            places = link.spots.map(s => placeOfHash(link, s));
        } catch {
            // Not a place: nothing can be said, and "checking" is not left standing.
            if (!known) feed.clear();
            return;
        }
        counting = true;
        try {
            let only: number[] | null = null;
            let r = round;
            for (;;) {
                cOwedAsk = false;
                cNarrow = only !== null && cLast !== null;
                const states = await countPass(places, only);
                if (disposed) return;
                counted(places, states, r);
                if (!cOwedAsk || (cOwed.size === 0 && !cOwedAll)) return;
                only = cOwedAll ? null : [...cOwed].sort((a, b) => a - b);
                cOwed.clear();
                cOwedAll = false;
                r = cOwedRound;
            }
        } finally {
            counting = false;
            cNarrow = false;
        }
    }
    /** Read every place (`only` null), or those, merged into the last count; a full count says "at least" meanwhile. */
    async function countPass(places: readonly Place[], only: readonly number[] | null): Promise<(PackageState | null)[]> {
        const mine = ++cPass;
        const full = only === null || cLast === null;
        const idx = full ? places.map((_, i) => i) : only!;
        if (full) cOwed.clear();
        if (full) cOwedAll = false;
        cBegun = new Set();
        const got: (PackageState | null)[] = places.map(() => null);
        cEarly?.end();
        // Only the page's first count says "at least" as it goes: a later one keeps what the bar says until its own
        // count (else a place that keeps failing would make the count start over from 1 at every look).
        cEarly =
            full && places.length > 1 && cLast === null
                ? earlyGives(
                      () => {
                          known = true;
                          feed.give(places, [...got], undefined, true);
                      },
                      () => !disposed && mine === cPass,
                  )
                : null;
        const bar = cEarly;
        // A few at a time: nine questions at once is nine connections on a phone.
        const res = await readParts(
            ctx.chain,
            idx.map(i => places[i]!),
            (j, st) => {
                if (disposed || !full) return;
                got[j] = st;
                if (st !== null && st.kind === 'funded' && st.xecSats >= FLOOR_SATS) bar?.found();
            },
            () => disposed,
            j => cBegun.add(idx[j]!),
        );
        bar?.end();
        if (full) return res;
        const states = [...cLast!];
        idx.forEach((i, j) => {
            if (res[j] !== null) states[i] = res[j]!;
            else cOwed.add(i);
        });
        return states;
    }
    function counted(places: readonly Place[], states: (PackageState | null)[], round: number): void {
        cLast = states;
        unsure = states.some(x => x === null) || cOwed.size > 0;
        const never = states.filter(x => x?.kind === 'empty').length;
        // Not known now: nothing is said rather than something wrong (what was known before stays).
        if (states.every(x => x === null)) {
            if (!known) feed.clear();
            // A screen that is waiting for the gifts keeps looking.
            if (waiting && round < 20) later(() => void countLeft(round + 1), true);
            return;
        }
        // Nothing was ever put at any of them: the gifts are not funded yet, which is not "all taken". The screen says
        // what a link to one gift says then, and looks again now and then, quietly, for five minutes.
        if (never === states.length) {
            known = true;
            feed.clear();
            showGone('empty');
            if (round < 20) later(() => void countLeft(round + 1), true);
            return;
        }
        const v = sharedView(states);
        known = true;
        // None is left: there is nothing to answer for, so the question steps aside as it does for one gift taken.
        if (v.unknown === 0) showGone(v.there.length === 0 ? 'taken' : null);
        feed.give(places, states);
    }

    const q = h('blockquote', { class: 'riddle-q' });
    setUserText(q, link.riddle ?? '');
    const answer = h('input', { id: 'rd-answer', class: 'input', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', 'aria-describedby': 'rd-wrong rd-msg' });
    // A wrong answer is said right under the box it was typed in, and the box takes a red edge: both go as soon as
    // the text changes. Everything else the screen has to say of an answer stands under the button.
    const wrong = h('p', { id: 'rd-wrong', class: 'field-msg field-msg--bad riddle-wrong', role: 'alert' });
    const unsay = (): void => {
        answer.classList.remove('input--bad');
        answer.removeAttribute('aria-invalid');
        wrong.textContent = '';
    };
    const msg = h('div', { id: 'rd-msg', class: 'riddle-msg', role: 'alert' });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, t('pkg.riddle.submit'));

    const say = (...nodes: HTMLElement[]): void => {
        msg.replaceChildren(...nodes);
        if (nodes.length) setTimeout(() => msg.isConnected && msg.dispatchEvent(new CustomEvent('cap:show', { bubbles: true })), 0);
    };

    async function attempt(): Promise<void> {
        if (working) return;
        if (normaliseAnswer(answer.value) === '') {
            say(h('p', { class: 'field-msg field-msg--bad' }, t('pkg.riddle.need')));
            return;
        }
        working = true;
        submit.disabled = true;
        submit.textContent = t('pkg.riddle.working');
        say();
        unsay();
        let outcome: 'right' | 'wrong' | 'taken' | 'gone' | 'offline' = 'offline';
        let key: PackageKey | null = null;
        try {
            if (link.many === true) {
                // One link with several gifts: an answer may have several gifts behind it, one in each slot. The
                // slow hash runs once; each slot is another key from its result. Nothing ever in the first two slots:
                // not an answer of this link, and the network is asked no more (two questions, so that a gift whose
                // first slot a wallet left out is still found). Otherwise the first slot that holds a gift is opened;
                // a slot with only crumbs in it (less than the least gift) is passed over, so it cannot block the rest.
                const root = await track(riddleRoot(link.secret, answer.value));
                answerRoot = root;
                seen.clear();
                let taken: PackageKey | null = null;
                /** Some slot so far was funded at some time: this is an answer of the link, and every slot is looked at. */
                let used = false;
                /** A timed link that names its gifts: the first key of this answer that is one of them, funded or not. */
                let matched: PackageKey | null = null;
                outcome = 'wrong';
                for (let slot = 0; slot < BATCH_MAX; slot++) {
                    const k = deriveKey(root, slot);
                    // Where this key's gift is, by this link: its own lock time is part of the address.
                    const at = placeOf(link, k);
                    // The link names its gifts: a key that is none of them is not asked about at all.
                    if (spotsHex.size > 0 && !spotsHex.has(hexOf(at.hash))) continue;
                    if (keepsAsking && spotsHex.size > 0) matched = matched ?? k;
                    const state = await track(ctx.chain.read(at.address));
                    seen.set(at.address, state);
                    if (state.kind === 'funded' && state.xecSats >= FLOOR_SATS) {
                        key = k;
                        outcome = 'right';
                        break;
                    }
                    if (state.kind !== 'empty') {
                        used = true;
                        if (state.kind === 'taken') taken = taken ?? k;
                    } else if (slot >= 1 && !used) break;
                }
                if (outcome !== 'right' && taken !== null) {
                    key = taken;
                    outcome = 'taken';
                }
                // A timed link and nothing at the places of its locks: the answer is right when the link names one of
                // its gifts, or (a link that names none) when money stands at the plain address of its first slots.
                // Its screen then says it waits, and the safety net looks behind every slot of the answer.
                if (keepsAsking && outcome === 'wrong' && !used) {
                    if (matched !== null) key = matched;
                    else if (spotsHex.size === 0) {
                        const plain = await track(readParts(ctx.chain, [0, 1].map(i => plainPlace(deriveKey(root, i)))));
                        const i = plain.findIndex(x => x?.kind === 'funded');
                        if (i >= 0) key = deriveKey(root, i);
                    }
                    if (key !== null) outcome = 'gone';
                }
            } else if (((key = await track(unlockKey(link, answer.value))), spot && !atSpot(placeOf(link, key).hash))) {
                // Not the key of the address the link names: a wrong answer, and the network is not asked.
                outcome = 'wrong';
            } else {
                const state = await track(ctx.chain.read(placeOf(link, key).address));
                // With a spot the answer is right whatever the address holds now; without one, an empty address is "not this one".
                if (spot) outcome = state.kind === 'funded' ? 'right' : 'gone';
                else outcome = state.kind === 'empty' ? 'wrong' : state.kind === 'taken' ? 'taken' : 'right';
                // A timed gift that names no spot, empty behind its lock: right after all when its key's plain address
                // holds money (one more question, of a timed link only). Its screen says so (the safety net).
                if (keepsAsking && !spot && state.kind === 'empty' && (await track(ctx.chain.read(plainPlace(key).address).catch(() => null)))?.kind === 'funded') outcome = 'gone';
            }
        } catch {
            outcome = 'offline';
        }
        if (disposed) return;
        working = false;
        missed?.();
        missed = null;
        submit.disabled = false;
        submit.textContent = t('pkg.riddle.submit');
        if (deferred !== undefined) {
            const kind = deferred;
            deferred = undefined;
            showGone(kind);
            // The gift is not there to be opened and the form is gone: a wrong answer has nothing to be told on.
            if ((kind === 'taken' || (kind === 'empty' && !keepsAsking)) && outcome !== 'right' && outcome !== 'gone') return;
        }
        if (outcome === 'gone' && key) {
            // The right answer to a gift that is no longer (or not yet) there: on to its own screen, which says so.
            // (Not for a link with several gifts: the next person to open it must be asked again.)
            if (link.many !== true) unlocked.set(secretId(link.secret), key);
            onUnlocked(key, answerRoot, seen);
            return;
        }
        if (outcome === 'right' && key) {
            // Not for a link with several gifts: the answer was this person's, the next one must be asked again.
            if (link.many !== true) unlocked.set(secretId(link.secret), key);
            // The lock turns and opens (a second and a half at most), then the gift's own wrapper takes the stage.
            cue.open();
            try {
                // While the lock plays, the look ahead (was the wrapper paid for?) is given the same time to finish.
                await Promise.all([
                    Promise.race([card.handle?.open() ?? Promise.resolve(), new Promise(res => setTimeout(res, 2200))]),
                    Promise.race([looking ?? Promise.resolve(), new Promise(res => setTimeout(res, 2200))]),
                ]);
            } catch {
                /* the gift is shown whether or not the lock could be played */
            }
            if (disposed) return;
            onUnlocked(key, answerRoot, seen);
            return;
        }
        if (outcome === 'taken' && key) {
            // A gift in a paid wrapper that was really funded here carries its payment in the address's history:
            // nobody sets that up to mislead (it costs the wrapper's price). Such a gift is shown as what it is,
            // taken home, in its own wrapper.
            const named = namedOnShelf(link);
            const offer = offerById(named);
            // (Not for a link with several gifts: "taken" there is said of the answer, not shown as one gift.)
            if (link.many !== true && named !== undefined && offer.kind === 'paid' && ctx.chain.past) {
                try {
                    const at = placeOf(link, key);
                    const txs = await ctx.chain.past(at.address);
                    if (disposed) return;
                    if (stampedIn(txs, named, at, offer)) {
                        unlocked.set(secretId(link.secret), key);
                        onUnlocked(key, answerRoot);
                        return;
                    }
                } catch {
                    /* the history could not be read: the plain "taken" below stands */
                }
            }
        }
        // A gift of this answer has gone since the page counted: the count is read again. (Not after a wrong answer:
        // that would be nine questions to the network for every guess.)
        if (link.many === true && outcome === 'taken') void countLeft();
        if (outcome === 'taken') {
            // An address with a history and no money: this answer's gift is gone. It is not remembered as "the" answer:
            // someone who has the link but not the answer could have set this up, so another answer may still be tried.
            say(h('p', { class: 'state-title' }, t('pkg.taken')), h('p', { class: 'state-next' }, t(link.many === true ? 'pkg.riddle.taken.many' : 'pkg.riddle.taken.next')));
            answer.select?.();
            return;
        }
        if (outcome === 'offline') {
            say(h('p', { class: 'warning' }, t('pkg.neterr')));
            return;
        }
        cue.deny();
        answer.classList.add('input--bad');
        answer.setAttribute('aria-invalid', 'true');
        // One line. A link with several gifts that names them knows the answer is wrong, and says so; one that
        // hides them only knows that no gift is behind this answer (it is wrong, or its gifts are gone). A link to
        // one gift that hides its status adds that the gift may not be funded yet. Two sentences are set side by
        // side as the language writes them: with a space, or with none.
        const gap = /^(ja|zh)/.test(getLang()) ? '' : ' ';
        wrong.textContent =
            link.many === true ? t(spotsHex.size > 0 ? 'pkg.riddle.wrong.named' : 'pkg.riddle.wrong.many') : t('pkg.riddle.wrong') + gap + t(spot ? 'pkg.riddle.again' : 'pkg.riddle.wrong.next');
        // The answer stays, selected: what is typed next takes its place.
        answer.select?.();
    }
    answer.addEventListener('input', unsay);

    const form = h(
        'form',
        {
            class: 'riddle-form',
            novalidate: true,
            onsubmit: (e: Event) => {
                e.preventDefault();
                void attempt();
            },
        },
        h('div', { class: 'field' }, h('p', { class: 'label' }, t('pkg.riddle.q.label')), q),
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'rd-answer' }, t('pkg.riddle.a.label')), answer, wrong),
        // The question is a stranger's words on this page: what nobody may ask for is said before any answer is sent,
        // in view between the box and the button, and no longer between the question and where it is answered.
        h('p', { class: 'warning danger scam' }, t('pkg.empty.scam')),
        submit,
        msg,
    );
    const title = h('h1', null, t('pkg.riddle.title'));
    // One link given to several people: said before anything is typed, so nobody compares answers and thinks theirs is wrong.
    const lead = h('p', { class: 'lead' }, t(link.many === true ? 'pkg.riddle.lead.many' : 'pkg.riddle.lead'));
    // A timed gift whose riddle may be answered before its time: what the time is stands above the question until
    // the gift opens, with the word that an answer may be given now. Then the screen is the one every riddle has.
    const timedWrap = timed ? h('div', { class: 'stack timed-wrap' }, timed.el, h('p', { class: 'note' }, t('pkg.timed.riddle.now'))) : null;
    // On a phone the time and its warnings fill the first screen and the question lies under them, out of sight: a
    // press right under the countdown brings the question into view and puts the cursor in the answer box. Nothing
    // above or below it moves. It lives inside the time's own block, so it is shown exactly while that block is, and
    // only while the question is on the page to go to.
    const jump = timed
        ? h(
              'button',
              {
                  type: 'button',
                  class: 'btn btn-secondary timed-go',
                  onclick: () => {
                      if (!slot.contains(form)) return;
                      const calm = prefersReducedMotion();
                      // In the capsule: it rises and its own scroller brings the form up (`cap:show`). Elsewhere the page scrolls.
                      if (form.closest('.cap-scroll')) form.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
                      else if (typeof form.scrollIntoView === 'function') form.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
                      answer.focus({ preventScroll: true });
                  },
              },
              t('pkg.timed.riddle.go'),
              // The arrow is seen, not read out.
              h('span', { 'aria-hidden': 'true' }, ' ↓'),
          )
        : null;
    if (timed && jump) timed.underCount(jump);
    const syncJump = (): void => {
        if (jump) jump.hidden = !slot.contains(form);
    };
    const syncTimed = (): void => {
        if (!timed || !timedWrap) return;
        const on = !timed.open;
        timedWrap.hidden = !on;
        // The heading is the time's while the gift is there to wait for; one that is gone or not there yet says that.
        timed.title.hidden = !(on && shown === null);
        title.hidden = on && shown === null;
        lead.hidden = shown !== null || on;
    };
    /** The lock is shown as it is after its opening. */
    let standsOpen = false;
    // What stands in place of the question when the gift is not there to be opened: no field, no button, and the
    // warning an empty package always carries.
    const slot = h('div', { class: 'riddle-slot' }, form);
    /** A look that came back while an answer was being tried: shown once the try is over. */
    let deferred: 'taken' | 'empty' | null | undefined;
    /** The screen says "nothing here yet": worth another look when the page comes back or the network does. */
    let waiting = false;
    /** What the screen says now: the question (null), or that the gift is gone or not there yet. */
    let shown: 'taken' | 'empty' | null = null;
    const showGone = (kind: 'taken' | 'empty' | null): void => {
        if (working) {
            deferred = kind;
            return;
        }
        waiting = kind === 'empty';
        // The same answer as before: nothing on the page is touched, so nothing is said a second time.
        if (kind === shown) return;
        shown = kind;
        lead.hidden = kind !== null;
        syncTimed();
        // The heading says what is true now: a gift that is gone is not "locked". (Of a link with several, all are gone.)
        title.textContent = t(kind === 'taken' ? (link.many === true ? 'pkg.many.none' : 'pkg.taken') : kind === 'empty' ? 'pkg.empty' : 'pkg.riddle.title');
        // A gift taken home was opened: the lock stands open. Any other state has it closed.
        if ((kind === 'taken') !== standsOpen) {
            standsOpen = kind === 'taken';
            try {
                if (standsOpen) card.handle?.skip();
                else card.handle?.seek(0);
            } catch {
                /* the stage is optional */
            }
        }
        if (kind === null) {
            // The question comes back after the gift was away: what was said of an earlier answer is not said of this one.
            if (!slot.contains(form)) unsay();
            // (A timed gift kept its question under "nothing here yet": only those lines go.)
            if (slot.childNodes.length !== 1 || slot.firstChild !== form) slot.replaceChildren(form);
            syncJump();
            return;
        }
        // The form is taken off the page, not hidden: there is nothing here to press.
        const gone: HTMLElement[] = [h('p', { class: 'riddle-gone', role: 'status' }, t(kind === 'taken' ? 'pkg.taken.next' : 'pkg.empty.next'))];
        // Not funded yet: the page looks again by itself for a while and then stops. A press looks at once, any time.
        if (kind === 'empty') gone.push(h('div', null, h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => void (link.many === true ? countLeft() : lookAhead()) }, t('take.check'))));
        // A timed gift keeps its question (see `keepsAsking`); the form carries the same warning.
        if (kind === 'empty' && keepsAsking) {
            if (!slot.contains(form)) unsay();
            slot.replaceChildren(...gone, form);
            syncJump();
            return;
        }
        gone.push(h('p', { class: 'warning danger scam' }, t('pkg.empty.scam')));
        slot.replaceChildren(...gone);
        syncJump();
    };
    /** The wrapper's pictures, asked for ahead of the answer and held so that the browser keeps them. */
    const warmed: HTMLImageElement[] = [];
    let again: ReturnType<typeof setTimeout> | undefined;
    /** A later look wins: an earlier one that comes back after it paints nothing. */
    let lookSeq = 0;
    /** Whether the wrapper was paid for has been asked (once a page: a verdict does not change with each look). */
    let dressAsked = false;
    /** Look at the address the link names: is the gift there, was its wrapper paid for. */
    async function lookAhead(n = 0): Promise<void> {
        if (!spotAddress || !spot || !spotPlace) return;
        if (again !== undefined) clearTimeout(again);
        again = undefined;
        const mine = ++lookSeq;
        // A link to one gift that names its address: the bar says the network is being asked, then what it said.
        const single = link.many !== true;
        // Only the first look says "checking": a look made again every few seconds must not blink the bar on and off.
        if (single && !looked) feed.reading(false);
        looked = true;
        let state: Awaited<ReturnType<typeof ctx.chain.read>>;
        try {
            state = await ctx.chain.read(spotAddress);
        } catch {
            if (disposed || mine !== lookSeq) return;
            if (single) unsure = true;
            if (single && !known) feed.clear();
            // The network could not say. What is shown stands; a screen that is waiting for the gift keeps looking.
            if (waiting && n < 20) later(() => void lookAhead(n + 1));
            return;
        }
        if (disposed || mine !== lookSeq) return;
        if (single) unsure = false;
        if (single) {
            // The gift is there: said in the bar. Gone or not funded yet: the screen itself says so, the bar steps aside.
            known = state.kind === 'funded' && state.xecSats >= FLOOR_SATS;
            if (known) feed.give([spotPlace], [state]);
            else feed.clear();
        }
        if (state.kind !== 'funded') {
            showGone(state.kind === 'taken' ? 'taken' : 'empty');
            // "Not funded yet" can change: the page looks again now and then, quietly, for five minutes.
            if (state.kind === 'empty' && n < 20) later(() => void lookAhead(n + 1));
            return;
        }
        showGone(null);
        const named = namedOnShelf(link);
        if (named === undefined || warmed.length || dressAsked) return;
        dressAsked = true;
        const offer = offerById(named);
        if (offer.kind === 'paid') {
            let paid = false;
            let asked = false;
            try {
                const e = await entitlement({ chain: ctx.chain, coins: state.coins, wrapper: named, place: spotPlace, offer, budgetMs: 8000 });
                paid = e === 'paid' || e === 'owned';
                asked = true;
            } catch {
                paid = false;
            }
            // A look that failed may be made again by a later look; a verdict is not asked for again on this page.
            if (!asked) dressAsked = false;
            // Not paid for, or not known in time: nothing is fetched, and the gift's own screen asks again after the answer.
            if (disposed || !paid) return;
            ENTITLED.add(paidFor(spotAddress, named));
        }
        // The pictures are the scene's: warmed only when it is here.
        const wanted = sceneIfHere(named);
        if (!wanted || typeof Image !== 'function') return;
        for (const l of picked(dressed(wanted, link.recipe), giftNumber(spotAddress)).layers) {
            const img = new Image();
            img.decoding = 'async';
            img.src = artUrl(wanted.id, l.art);
            warmed.push(img);
        }
    }
    root.append(
        h(
            'section',
            { class: 'screen screen-package screen-locked' },
            layout({
                kind: 'locked',
                plate: plate(card, def),
                head: [title, timed?.title, lead, left],
                body: [timedWrap, slot, h('p', { class: 'warning danger recovery' }, t('pkg.recovery'))],
            }),
        ),
    );
    // On a short screen the button would lie under the edge: the capsule rises just as far as shows it, with the
    // warning above it, and the lock keeps the room that is left. The slot ends at the button (or, when the gift is
    // not there to be opened, at the warning that stands in its place; or at what is said under the button).
    slot.dispatchEvent(new CustomEvent('cap:fit', { bubbles: true }));
    syncTimed();
    timed?.listen(() => {
        syncTimed();
        // The gate of the bar follows the time's own blocks.
        feed.repaint();
    });
    // A transaction at a gift's address changes what the bar says: it is read again as soon as the chain tells of one
    // (the socket throttles itself). One socket for all the addresses a link names. Set up before the first looks,
    // so that they know whether the watch's beat stands in for their own.
    let unwatch: () => void = () => {};
    /** The look under way that an answer waits for (the wrapper's pictures): the newest, whoever started it. */
    let looking: Promise<void> | null = null;
    try {
        const at = link.many === true ? (link.spots ?? []).map(sp => placeOfHash(link, sp).address) : spotAddress ? [spotAddress] : [];
        if (at.length > 0) {
            const news = (beat?: boolean): void => {
                if (disposed || document.visibilityState === 'hidden') return;
                if (working) return void (missed = () => news(beat));
                // The slow beat reads only while something may be stale: a screen that waits, or a read that failed.
                // Far from the time, a beat reads every ten minutes at most, every 4th while waiting (as `timedGate` does).
                if (beat === true && !unsure && (timed?.far() ? ++gap < (waiting ? 4 : FAR_BEATS) : !waiting && ++quiet % 4)) return;
                gap = 0;
                if (link.many === true) void countLeft();
                else looking = lookAhead();
            };
            unwatch = ctx.chain.watch(at, news);
            beats = ctx.chain.watchBeats === true;
        }
    } catch {
        /* no live updates: the looks above, and the ones when the page is come back to, still say it */
    }
    looking = lookAhead();
    void countLeft();
    // A page that says "nothing here yet" looks again when it is come back to, or when the network returns (unless
    // the watch does that already: one read on return, not two).
    const relook = (): void => {
        if (beats || disposed || document.visibilityState === 'hidden') return;
        if (waiting && !working) looking = lookAhead();
        // How many gifts are left behind a shared link may have changed while the page was out of sight.
        void countLeft();
    };
    document.addEventListener('visibilitychange', relook);
    window.addEventListener('online', relook);
    return () => {
        disposed = true;
        if (again !== undefined) clearTimeout(again);
        if (countAgain !== undefined) clearTimeout(countAgain);
        cEarly?.end();
        document.removeEventListener('visibilitychange', relook);
        window.removeEventListener('online', relook);
        unwatch();
        feed.destroy();
        card.destroy();
        // The time's block goes on to the next screen (the gift waits, answered): this press does not.
        jump?.remove();
    };
}

/**
 * Open the gift in the wrapper it is entitled to. A free wrapper is shown at
 * once. A paid one is shown only after the transactions behind the gift's
 * coins have been read and one of them is its stamp; until then, and whenever
 * there is no stamp or the chain cannot be asked, the default wrapper stands
 * in. Either way the gift opens: the money never waits on a wrapper, and this
 * screen never offers to pay for one. The wrapper the link names wears the
 * look the giver chose for it (`wrappers/looks.ts`); a stand-in never does.
 */
/** Gifts this page has already seen paid for (by address): a language change, or the gift being taken, does not undress them. Memory only. */
const ENTITLED = new Set<string>();
/** The name a paid gift is remembered under: its address and the wrapper that was paid for. */
const paidFor = (address: string, wrapper: string): string => `${address} ${wrapper}`;
/**
 * The wrapper a link names, by its id, when the shelf has it; else undefined (the default wrapper stands in, free).
 * Its price and the payment asked about are read from this id, never from the wrapper's scene, which is for drawing.
 */
const namedOnShelf = (link: PackageLink): string | undefined => (shelfById(link.wrapper) !== undefined ? link.wrapper : undefined);
/** The price of a wrapper on the shelf, by its id. */
const offerById = (id: string | undefined): ReturnType<typeof offerOf> => (id !== undefined ? offerOf({ id }) : { kind: 'free' });
/** A screen drawn again in another wrapper from what was shown reads the gift again this long after (`Turn.seed`). */
const SEED_REREAD_MS = 800;
/** A press on the open wrapper counts only this long after its opening finished, and only if it moved less than this. */
const WRAPPER_PRESS_AFTER_MS = 800;
const WRAPPER_PRESS_SLOP = 10;
/** After the first answer, how long to wait before each further look when the chain could not say. */
const ENTITLE_RETRIES_MS = [2000, 6000, 15000];

/**
 * Between `entitledPackage` and the gift's screen it mounts. The screen writes `now` (the state it shows), `reading` and `began`
 * (the person moved the slide, opened, or asked to look at the wrapper). `funded`: told of every funded state the
 * screen applies. `seed`: a state already on screen, shown at once in place of a first read (a change of wrapper).
 */
interface Turn {
    began: boolean;
    now: PackageState | null;
    /** Reads of the gift under way: while there is one, what is shown may be about to change. */
    reading: number;
    readonly funded?: (s: PackageState) => void;
    readonly seed?: PackageState;
}

/** A gift that is one of a group that may take each other's place (`switch.ts`): which, and what it was handed. */
export interface Member {
    readonly grp: Group;
    readonly gi: number;
    readonly carry?: Carry;
    /** The addresses of its link's gifts, in their order, where `grp` does not hold them all (a guarded link). */
    readonly all?: readonly string[];
}

/** This gift's number among the gifts of its link (`wrappers/picks.ts`): which picture a wrapper that has several gives it. */
function giftNumberOf(link: PackageLink, key: PackageKey, m?: Member): number {
    const own = placeOf(link, key).address;
    // The gifts of its link, in an order that is the same for everyone: those the link names, or the group it is one of.
    const all = m?.all ?? link.spots?.map(s => placeOfHash(link, s).address) ?? m?.grp.places.map(p => p.address) ?? [];
    const i = all.indexOf(own);
    return i < 0 ? giftNumber(own) : giftNumber(all[0]!, i);
}

/** A wrapper that gives each gift a picture of its own, wearing this gift's (`wrappers/picks.ts`). Any other: itself. */
function wornBy(def: WrapperDef, link: PackageLink, key: PackageKey, m?: Member): WrapperDef {
    if (picksOf(def) === 0) return def;
    return picked(def, giftNumberOf(link, key, m));
}

/**
 * `net`: the keys whose plain addresses the safety net of a timed gift looks at (by default, the gift's own key).
 * `m.carry.def`: another gift of the same link takes the place of one on screen and is shown in the same wrapper: the
 * first look (a paid wrapper's included) stands for the link, and is not asked for again (nor noted as paid for here).
 */
function entitledPackage(root: HTMLElement, ctx: Ctx, link: PackageLink, key: PackageKey, part?: SharedPart, net?: readonly PackageKey[], m?: Member, paid?: boolean): Dispose {
    // Already open, its picture has been seen: the gift that takes its place keeps it. Still closed, it wears its own.
    if (m?.carry?.def !== undefined) return openPackage(root, ctx, link, key, m.carry.opened === true ? m.carry.def : wornBy(m.carry.def, link, key, m), part, net, m);
    const named = namedOnShelf(link);
    const offer = offerById(named);
    // What is drawn: the wrapper's scene when here, else the shelf's look of it (the bare ribbon in its own frame).
    const wanted = named !== undefined ? lookOf(named) : undefined;
    // The look the giver chose (the link's recipe) dresses the wrapper the link names, and only that one: the
    // default wrapper standing in for it, below, is shown as it is. The recipe is not signed; what it cannot
    // mean changes nothing.
    const worn = wanted ? wornBy(dressed(wanted, link.recipe), link, key, m) : undefined;
    if (named === undefined || offer.kind === 'free') return openPackage(root, ctx, link, key, worn ?? lookOf(DEFAULT_WRAPPER), part, net, m);
    // Where the gift is: the link's lock time, when it has one, is part of the address.
    const place = placeOf(link, key);
    if (ENTITLED.has(paidFor(place.address, named))) return openPackage(root, ctx, link, key, worn, part, net, m);
    const fallback = lookOf(DEFAULT_WRAPPER);
    // While the chain is asked: the wrapper the guard read as paid for (`paid`), else the default one. The chain decides.
    const first = paid === true ? worn : fallback;
    const card = stageCard(first);
    root.append(
        h(
            'section',
            { class: 'screen screen-package' },
            layout({ kind: 'package', plate: plate(card, first), body: [h('p', { class: 'loading' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), h('span', null, t('pkg.loading')))] }),
        ),
    );
    let gone = false;
    let inner: Dispose = () => card.destroy();
    let timer: ReturnType<typeof setTimeout> | undefined;
    /**
     * `paid`, `unpaid` (a verdict: stop asking), `unknown` (the chain could not say in time), or `empty` (nothing
     * there yet to learn from: not a verdict, and not asked again by a timer; the screen tells when the gift arrives).
     */
    const ask = async (budgetMs: number): Promise<'paid' | 'unpaid' | 'unknown' | 'empty'> => {
        try {
            const s = await ctx.chain.read(place.address);
            // A gift already taken home has no coins to read a payment from, but its history still holds the
            // funding: a wrapper that was paid for stays on the gift after it is gone.
            if (s.kind === 'taken' && ctx.chain.past) {
                const txs = await Promise.race([ctx.chain.past(place.address), new Promise<null>(res => setTimeout(() => res(null), budgetMs))]);
                if (txs === null) return 'unknown';
                return stampedIn(txs, named, place, offer) ? 'paid' : 'unpaid';
            }
            // An empty package has nothing to learn from yet.
            if (s.kind === 'empty') return 'empty';
            if (s.kind !== 'funded') return 'unpaid';
            return await asked(s, budgetMs);
        } catch {
            return 'unknown';
        }
    };
    /** The question itself, of a gift seen funded. */
    const asked = async (s: PackageState, budgetMs: number): Promise<'paid' | 'unpaid' | 'unknown'> => {
        try {
            const e = await entitlement({ chain: ctx.chain, coins: s.coins, wrapper: named, place, offer, budgetMs });
            return e === 'paid' || e === 'owned' ? 'paid' : e === 'unpaid' ? 'unpaid' : 'unknown';
        } catch {
            return 'unknown';
        }
    };
    /**
     * What passes between this and the gift's screen: what it shows now, whether anything was begun on it, and (while
     * the default wrapper stands in for a gift seen empty) word of it arriving.
     */
    let turn: Turn = { began: false, now: null, reading: 0 };
    /** The gift was seen empty: when the screen sees it funded, the question is asked once more (`arrived`). */
    let sawEmpty = false;
    let turnAsked = false;
    const show = (def: WrapperDef | undefined): void => {
        // A screen that already shows the gift funded, and is not reading it again, is drawn again from what it shows:
        // no "reading", no second read.
        const seed = turn.now?.kind === 'funded' && turn.reading === 0 ? turn.now : undefined;
        inner();
        destroyCapsules();
        clear(root);
        turn = { began: false, now: null, reading: 0, ...(seed !== undefined ? { seed } : {}), ...(def === fallback ? { funded: arrived } : {}) };
        inner = openPackage(root, ctx, link, key, def, part, net, m, turn);
    };
    /** The gift is still closed and nothing has been pressed: changing its wrapper now interrupts nobody. */
    const untouched = (): boolean => root.querySelector('.slide:not(.is-done)') !== null;
    /**
     * As `untouched`, and nothing at all was begun on it: no slide moved, no look, no take, nothing typed; no other
     * gift of its group is being taken home for the person meanwhile; and no story stands over it.
     */
    const unbegun = (): boolean =>
        !isStoryOpen() &&
        untouched() &&
        root.querySelector('.slide.is-dragging') === null &&
        !turn.began &&
        openedFor !== place.address &&
        !takeHolds(place.address) &&
        !pressedHere(place.address) &&
        takeDraft(place.address).trim() === '' &&
        !(m !== undefined && switching(m.grp));
    const paidNow = (): void => {
        ENTITLED.add(paidFor(place.address, named));
        // Shown at once while the gift is still closed; otherwise from the next time this screen is drawn. A paid
        // wrapper whose scene is not here does not take the place of a default one that is drawn.
        if (unbegun() && (!isBare(worn) || isBare(fallback))) show(worn);
    };
    const again = (n: number): void => {
        const wait = ENTITLE_RETRIES_MS[n];
        if (gone || wait === undefined) return;
        timer = setTimeout(() => {
            void ask(12000).then(v => {
                if (gone) return;
                if (v === 'paid') paidNow();
                else if (v === 'unknown') again(n + 1);
                // Empty after all: asked again when the screen sees the gift arrive.
                else if (v === 'empty') sawEmpty = true;
            });
        }, wait);
    };
    /**
     * The gift on screen, seen empty, is funded now: the question is asked once more, of the coins the screen read (no
     * read of the gift's own). Paid: the wrapper the link names, if nothing was begun on the gift meanwhile.
     */
    function arrived(s: PackageState): void {
        if (gone || !sawEmpty || turnAsked || s.kind !== 'funded') return;
        turnAsked = true;
        void asked(s, 12000).then(v => {
            if (gone) return;
            if (v === 'paid') paidNow();
            else if (v === 'unknown') again(0);
        });
    }
    void (async () => {
        // Four seconds at most before something is shown: the gift never waits long on a wrapper.
        const v = await ask(4000);
        if (gone) return;
        if (v === 'paid') ENTITLED.add(paidFor(place.address, named));
        if (v === 'empty') sawEmpty = true;
        show(v === 'paid' ? worn : fallback);
        // A slow network is not a verdict: the page looks again a few times, quietly.
        if (v === 'unknown') again(0);
    })();
    return () => {
        gone = true;
        if (timer !== undefined) clearTimeout(timer);
        inner();
    };
}

/** Screen C: the same screen for everyone who has the link. It never assumes who is reading. */
/** A wrapper's name in the page's language, or nothing when there is no such wrapper. */
const nameOf = (def: { readonly name: Readonly<Record<'vi' | 'en', string>> } | undefined): string => (def ? inLang(def.name, getLang()) : '');

export function mountPackage(root: HTMLElement, ctx: Ctx, link: PackageLink | null | 'newer'): Dispose {
    const off = mountPackageInner(root, ctx, link);
    // What the status bar found out about the tokens is kept for the gift's own screen while this one stands, and not after.
    return () => {
        off();
        forgetBarTokens();
    };
}
function mountPackageInner(root: HTMLElement, ctx: Ctx, link: PackageLink | null | 'newer'): Dispose {
    if (link === 'newer') return invalidPage(root, ctx, true);
    if (!link) return invalidPage(root, ctx);
    // A guarded link (`core/guard`): its secret is the root of no gift, so none of the screens below may ever be given
    // it to look for gifts under. Its gifts are asked of the guard, by a piece of the page fetched only for such a
    // link. With guarded links switched off (`core/gate.ts`) it is said as a link a newer page made, as the router does.
    if (link.guarded !== undefined) return guardedLinks() ? guardedGate(root, ctx, link) : invalidPage(root, ctx, true);
    // A timed gift while timed gifts are switched off (`core/gate.ts`): refused like a link that cannot be read.
    if (link.opensAt !== undefined && !timedGifts()) return invalidPage(root, ctx);
    return link.opensAt !== undefined ? timedGate(root, ctx, link) : untimed(root, ctx, link);
}

/** What the guarded link's piece (`guardReceiver.ts`) is handed of this file: the gift's own screen, and what stands around it. */
export interface GuardKit {
    /**
     * The screen of one gift, as a gift of any shared link has it: `key` at its plain place, with the link's wrapper,
     * wish and look. `paid`: the guard read the link's wrapper as paid for, so it is worn while the chain is asked.
     */
    gift(root: HTMLElement, ctx: Ctx, link: PackageLink, key: PackageKey, part: SharedPart, m: Member, paid?: boolean): Dispose;
    /** The screen of a link this page cannot read (`newer`: made by a later page). */
    invalid(root: HTMLElement, ctx: Ctx, newer: boolean): Dispose;
    /**
     * The wrapper shown before any gift is on screen: the link's own when it is free, or when `paid` (what the guard
     * read as paid for, `look`) is the link's own; else the default one.
     */
    cover(link: PackageLink, paid?: string): WrapperDef | undefined;
    /**
     * The places of the link, as addresses: never a destination of its gifts (`notePlaces`). `own`: the place of the
     * gift about to be shown. False: the list does not hold it, and the gift must not be shown.
     */
    avoid(addresses: readonly string[], own: string): boolean;
}
const guardKit: GuardKit = {
    gift: (root, ctx, link, key, part, m, paid) => entitledPackage(root, ctx, link, key, part, undefined, m, paid),
    invalid: (root, ctx, newer) => invalidPage(root, ctx, newer),
    cover(link, paid) {
        const named = namedOnShelf(link);
        const wanted = named !== undefined && (paid === named || offerById(named).kind === 'free') ? lookOf(named) : undefined;
        return wanted ? dressed(wanted, link.recipe) : lookOf(DEFAULT_WRAPPER);
    },
    avoid: notePlaces,
};

/**
 * A guarded link. Everything that asks its server is in a piece of its own (`guardReceiver.ts`), fetched here and
 * nowhere else: a visitor who opens any other gift never carries it. While it is on its way the screen says that the
 * gift is being read, as every gift's does; a fetch that fails can be tried again.
 */
function guardedGate(root: HTMLElement, ctx: Ctx, link: PackageLink): Dispose {
    let gone = false;
    let inner: Dispose = () => {};
    const wait = (...body: HTMLElement[]): void => {
        inner();
        destroyCapsules();
        clear(root);
        const def = guardKit.cover(link);
        const card = stageCard(def);
        root.append(h('section', { class: 'screen screen-package' }, layout({ kind: 'package', plate: plate(card, def), body })));
        inner = () => card.destroy();
    };
    const fetchIt = (): void => {
        wait(h('p', { class: 'loading' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), h('span', null, t('pkg.loading'))));
        void import('../guardReceiver').then(
            m => {
                if (gone) return;
                inner();
                destroyCapsules();
                clear(root);
                inner = m.mountGuarded(root, ctx, link, guardKit);
            },
            err => {
                if (gone) return;
                // A newer page may be out (`staleBuild.ts`): the reload keeps the link in the address, and the gift.
                void offerReload(err).then(newer => {
                    if (gone) return;
                    if (newer) wait(...newerParts({ gift: true }));
                    else wait(h('p', { class: 'warning' }, t('pkg.neterr')), h('div', null, h('button', { type: 'button', class: 'btn btn-secondary', onclick: fetchIt }, t('common.retry'))));
                });
            },
        );
    };
    fetchIt();
    return () => {
        gone = true;
        inner();
    };
}

/**
 * The gifts of one answer to a link shared by several, as a group that may take each other's place (`switch.ts`): its
 * slots the link names (or all of them), at their own places (a timed link's lock places; never the plain addresses
 * of the safety net). `seen`: what the answer's slots read when it was given. A person's own answer has no other gift
 * behind it, so nothing ever takes its place. `put`: gift `k` on screen.
 */
function answerGroup(ctx: Ctx, link: PackageLink, from: Uint8Array, key: PackageKey, seen: ReadonlyMap<string, PackageState> | undefined, put: (k: PackageKey, m: Member) => void): Member | undefined {
    let keys: PackageKey[];
    let places: Place[];
    let at: number;
    try {
        keys = slotKeysOf(link, from);
        places = keys.map(k => placeOf(link, k));
        const own = placeOf(link, key).address;
        at = places.findIndex(p => p.address === own);
    } catch {
        return undefined;
    }
    if (at < 0) return undefined;
    const grp = makeGroup(ctx.chain, keys, places, true, places.map(p => seen?.get(p.address) ?? null));
    grp.view = {
        moveTo: (i, carry) => put(keys[i]!, { grp, gi: i, carry }),
        ended: i => put(keys[i]!, { grp, gi: i }),
        none: () => {},
    };
    return { grp, gi: at };
}

/** A gift with no time to wait for, or whose time has come: the screens every gift has. */
function untimed(root: HTMLElement, ctx: Ctx, link: PackageLink): Dispose {
    if (link.riddle !== undefined) {
        // One link shared by several: the secret names no one gift, so an answer given here is not remembered for it.
        // (The next person to open the same link in this tab must not land in the first person's gift.)
        const known = link.many === true ? undefined : unlocked.get(secretId(link.secret));
        if (known) return entitledPackage(root, ctx, link, known);
        // The locked screen hands over to the gift's own screen in place, once the answer has opened it.
        let grp: Group | undefined;
        let inner: Dispose = lockedPage(root, ctx, link, (key, from, seen) => {
            inner();
            destroyCapsules();
            clear(root);
            // A link shared by several: the gift is never sent to another of the answer's gifts (or one the link names).
            if (link.many === true && from !== undefined) noteSameLink(link, slotKeysOf(link, from));
            // A timed gift found empty looks at the plain address of every key of the answer (the safety net).
            const net = link.opensAt !== undefined && from !== undefined ? slotKeysOf(link, from) : undefined;
            // Another gift of the same answer may take this one's place (`switch.ts`).
            const put = (k: PackageKey, m: Member): void => {
                inner();
                destroyCapsules();
                clear(root);
                inner = entitledPackage(root, ctx, link, k, undefined, net, m);
            };
            const m = link.many === true && from !== undefined ? answerGroup(ctx, link, from, key, seen, put) : undefined;
            grp = m?.grp;
            inner = entitledPackage(root, ctx, link, key, undefined, net, m);
        });
        return () => {
            if (grp !== undefined) grp.view = null;
            inner();
        };
    }
    // Several gifts and no question: the secret gives a key for each of them.
    if (link.many === true) return sharedPage(root, ctx, link);
    let key: PackageKey;
    try {
        key = deriveKey(link.secret);
        // Made here once, so that a link whose place cannot be made is refused whole rather than part-way in.
        placeOf(link, key);
    } catch {
        return invalidPage(root, ctx);
    }
    return entitledPackage(root, ctx, link, key);
}

/**
 * A timed gift. Until the chain's clock has passed its time (`TimedWatch.open`) nothing of it can be taken, so
 * nothing of it is shown: the wrapper stays sealed, with when it opens, and neither the amount nor the giver's words
 * are on the page. Once it is open the screens are the ones every gift has.
 *
 * With a riddle, the link says which way round (`riddleWaits`): the question is asked at once and the gift then
 * waits, answered; or the question itself waits for the time.
 */
function timedGate(root: HTMLElement, ctx: Ctx, link: PackageLink): Dispose {
    const watch = timedWatch(ctx.chain, link.opensAt!);
    if (watch.open) return untimed(root, ctx, link);
    let gone = false;
    let inner: Dispose = () => {};
    const swap = (mount: () => Dispose): void => {
        inner();
        destroyCapsules();
        clear(root);
        inner = mount();
    };
    /** The key, once it is known: at once without a riddle, after the right answer with one. Not for a link with several gifts. */
    let key: PackageKey | undefined;
    try {
        if (link.riddle === undefined && link.many !== true) placeOf(link, (key = deriveKey(link.secret)));
        else if (link.riddle !== undefined && link.many !== true) key = unlocked.get(secretId(link.secret));
    } catch {
        watch.stop();
        return invalidPage(root, ctx);
    }
    const plainLink = (): PackageLink => plainLinkOf(link);
    /** The root of an answer given before the time to a link with several gifts: which gift it opens is looked at again at the opening. */
    let answerRoot: Uint8Array | undefined;
    const named: ReadonlySet<string> = new Set((link.spots ?? []).map(s => [...s].join(',')));
    /** The first gift of that answer that is still there, as the untimed flow picks it at answer time. Null: none, or not known. */
    async function pickSlot(from: Uint8Array): Promise<PackageKey | null> {
        try {
            for (let slot = 0; slot < BATCH_MAX; slot++) {
                const k = deriveKey(from, slot);
                const at = placeOf(link, k);
                if (named.size > 0 && !named.has([...at.hash].join(','))) continue;
                const s = await ctx.chain.read(at.address);
                if (s.kind === 'funded' && s.xecSats >= FLOOR_SATS) return k;
            }
        } catch {
            /* not known: the gift that was answered for stands */
        }
        return null;
    }

    /** The keys the safety net looks behind: the gift's own, or every slot of the answer to a link shared by several. */
    const netOf = (keys: readonly PackageKey[]): readonly PackageKey[] => (answerRoot !== undefined ? slotKeysOf(link, answerRoot) : keys);
    /** The answer's gifts as a group, once its gift is on screen (`answerGroup`). */
    let grp: Group | undefined;
    /** The answered gift's own screen, now that it is open: one of its answer's group when the link is shared by several. */
    const gift = (k: PackageKey, seen?: ReadonlyMap<string, PackageState>): Dispose => {
        if (grp !== undefined) grp.view = null;
        const m = answerRoot !== undefined ? answerGroup(ctx, link, answerRoot, k, seen, (k2, m2) => swap(() => entitledPackage(root, ctx, link, k2, undefined, netOf([k2]), m2))) : undefined;
        grp = m?.grp;
        return entitledPackage(root, ctx, link, k, undefined, netOf([k]), m);
    };

    /** The sealed wrapper and the time. `k`: the gift's key, when known; then the page also looks whether the gift is there. */
    const waitPage = (k: PackageKey | undefined): Dispose => {
        storyScreen();
        const keys = k !== undefined ? [k] : link.riddle === undefined && link.many === true ? Array.from({ length: giftsOf(link) }, (_, i) => deriveKey(link.secret, i)) : [];
        const netKeys = netOf(keys);
        noteSameLink(link, netKeys);
        // Where the gift is, when that is known before it opens: its key's place, the places of a shared link's
        // gifts, or the spot(s) a riddle link names. A riddle link that hides its spot names none until answered.
        let known: Place[] = [];
        try {
            known = keys.length > 0 ? keys.map(x => placeOf(link, x)) : link.spot ? [placeOfHash(link, link.spot)] : (link.spots ?? []).map(s => placeOfHash(link, s));
        } catch {
            known = [];
        }
        // What nobody has to pay for: the link's wrapper when it is free (or was seen paid for), else the default one.
        const named = namedOnShelf(link);
        const offer = offerById(named);
        const seenPaid = named !== undefined && known.some(p => ENTITLED.has(paidFor(p.address, named)));
        const wanted = named !== undefined ? lookOf(named) : undefined;
        // A riddle not answered yet keeps its wrapper hidden, as every locked gift does: it wears the lock.
        const locked = link.riddle !== undefined && k === undefined;
        const def = locked ? lockOf() : wanted && (offer.kind === 'free' || seenPaid) ? dressed(wanted, link.recipe) : lookOf(DEFAULT_WRAPPER);
        /** The wrapper on stage: the paid one takes its place where it stands (`dress`). */
        let card = stageCard(def);
        let fig = plate(card, def);
        const said = h('div', { class: 'stack timed-state', role: 'status', 'aria-live': 'polite' });
        // The status bar: the gift's state (and, when the giver chose so, its amount) before the time, and the blocks the
        // network still needs once the time has come. A link with several gifts says so right under the title: it is what
        // such a link is about, and on a phone the time and its warnings would push it below the first screen.
        const feed = barFeed(ctx.chain, link, () => (watch.open ? null : watch.gate()));
        const many = h('div', { class: 'many-head', hidden: true });
        // Shown first and filled after: a live region that appears already filled is not read out.
        many.append(...(keys.length > 1 || (keys.length === 0 && known.length > 1) ? [h('p', { class: 'lead' }, t('pkg.many.lead'))] : []), feed.bar.el);
        let stopped = false;
        let again: ReturnType<typeof setTimeout> | undefined;
        /** Keys (indices into `netKeys`) whose plain address has not answered yet: the safety net asks only these. */
        let netLeft = netKeys.map((_, i) => i);
        /** Looks that left one unanswered: the first `NET_FAST` read on every beat, later ones at the usual pace. */
        let netMiss = 0;
        /**
         * A paid wrapper, waited for as the opened gift waits for it: the funding's stamp, or the owner's licence, of
         * the first place found funded (`at`, with its coins, when a look already read it). Asked once, beside
         * everything else, and never before anything: found, the paid wrapper takes the default one's place where it
         * stands (the page is not drawn again: that would read every place once more, and blank the bar meanwhile);
         * not found, or not read, the default wrapper stays. Nothing about the money waits on it.
         */
        let dressAsked = !(named !== undefined && offer.kind === 'paid' && !seenPaid && known.length > 0);
        async function dress(at?: { place: Place; state: PackageState }): Promise<void> {
            if (locked || dressAsked || named === undefined || offer.kind !== 'paid') return;
            dressAsked = true;
            try {
                let found = at;
                for (const p of at ? [] : known) {
                    const s = await ctx.chain.read(p.address);
                    if (stopped) return;
                    if (s.kind === 'funded') {
                        found = { place: p, state: s };
                        break;
                    }
                }
                if (!found || found.state.kind !== 'funded') return;
                const e = await entitlement({ chain: ctx.chain, coins: found.state.coins, wrapper: named, place: found.place, offer, budgetMs: 8000 });
                if (stopped || (e !== 'paid' && e !== 'owned')) return;
                ENTITLED.add(paidFor(found.place.address, named));
                // The paid wrapper takes the default one's place only when its scene is here to draw.
                const full = sceneIfHere(named);
                if (!full) return;
                const worn = dressed(full, link.recipe);
                const next = stageCard(worn);
                const nextFig = plate(next, worn);
                fig.replaceWith(nextFig);
                card.destroy();
                card = next;
                fig = nextFig;
            } catch {
                /* not known: the default wrapper stays */
            }
        }
        // The heading may have been put away by the question's screen (a gift not there yet, then the right answer).
        watch.title.hidden = false;
        /** The pass of reads under way (a full look, or the narrow one after it): a late bar update of an older one does nothing. */
        let pass = 0;
        /**
         * One look at a time. A look asked for while one is under way (news, a beat, a press) does not start another:
         * it owes the places whose read had begun before it (`owed`), read again narrowly once the look ends. A place
         * whose read begins after the news reads what the news was about anyway.
         */
        let running = false;
        let begun = new Set<number>();
        const owed = new Set<number>();
        let owedAsk = false;
        let owedRound = 0;
        /** A look asked for during a narrow pass (or while it is said): every place is read again. */
        let owedAll = false;
        /** The pass under way is narrow (or is being said). */
        let narrow = false;
        /** Every place as the last pass left it: a narrow pass is merged into it, never shown alone. */
        let last: (PackageState | null)[] | null = null;
        let early: { found(): void; end(): void } | null = null;
        /** The watch reads on its own slow beat (`Chain.watchBeats`): the page sets none of its own. */
        let beats = false;
        /** The last look could not read everything, or found nothing yet: a beat is worth a read. */
        let unsure = true;
        /** Beats let pass while settled: every 4th still reads (~100 s), in case the socket died without a word. */
        let quiet = 0;
        /** The last look left a place unread (or the safety net unasked): beats read at once, whenever the time is. */
        let blind = true;
        /** Beats since the last read, while the time is far (`FAR_BEATS`). */
        let gap = 0;
        /**
         * What `said` shows now. A live region is touched only when this changes: the same words written again are
         * read out again. `plain`: the gift found at the plain address of a key (`plainAt`, its index in `netKeys`),
         * remembered so every later empty look shows that offer again, not "nothing here yet".
         */
        let saying: 'none' | 'empty' | 'plain' = 'none';
        let plainAt = -1;
        const sayPlain = (): void => {
            if (saying === 'plain') return;
            saying = 'plain';
            const there = netKeys[plainAt]!;
            const open = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => {
                watch.stop();
                swap(() => (link.riddle !== undefined && k !== undefined ? entitledPackage(root, ctx, plainLink(), there) : untimed(root, ctx, plainLink())));
            } }, t('pkg.open'));
            said.replaceChildren(h('p', { class: 'strong' }, t('pkg.timed.plain')), h('div', null, open));
        };
        // No key to look with (a riddle that waits for the time): the places the link names are read for the bar alone.
        const lookAt = keys.length > 0 ? keys.map(x => placeOf(link, x)) : known;
        // One key (a shared riddle answered before its time): that gift alone, "still here", never "1 of 1".
        const one = keys.length === 0 ? undefined : keys.length === 1;
        async function look(round = 0): Promise<void> {
            const places = lookAt;
            if (places.length === 0 || stopped) return;
            if (running) {
                // During the full pass (or while it is said): the places begun before this. During a narrow one:
                // every place, since those the full pass read before this are not in the narrow one's list.
                if (narrow) owedAll = true;
                else begun.forEach(i => owed.add(i));
                owedAsk = true;
                owedRound = round;
                return;
            }
            if (again !== undefined) clearTimeout(again);
            again = undefined;
            running = true;
            try {
                let only: number[] | null = null;
                let r = round;
                for (;;) {
                    owedAsk = false;
                    narrow = only !== null && last !== null;
                    const states = await readPass(places, only);
                    if (stopped) return;
                    await settle(places, states, r);
                    if (stopped || !owedAsk || (owed.size === 0 && !owedAll)) return;
                    only = owedAll ? null : [...owed].sort((a, b) => a - b);
                    owed.clear();
                    owedAll = false;
                    r = owedRound;
                }
            } finally {
                running = false;
                narrow = false;
            }
        }
        /**
         * Read every place (`only` null), or those, merged into what the last pass left. A full pass says on the bar
         * what it has found so far ("at least"), and asks for the paid wrapper as soon as the first funded place is
         * known to be the first (every place before it read, and not funded): the same place the whole look would pick.
         */
        async function readPass(places: readonly Place[], only: readonly number[] | null): Promise<(PackageState | null)[]> {
            const mine = ++pass;
            const full = only === null || last === null;
            const idx = full ? places.map((_, i) => i) : only!;
            if (full) {
                owed.clear();
                owedAll = false;
            }
            begun = new Set();
            const got: (PackageState | null | undefined)[] = places.map(() => undefined);
            let lo = 0;
            early?.end();
            // Only the page's first look says "at least" as it goes: a later one keeps what the bar says until its own
            // count (else a place that keeps failing would make the count start over from 1 at every look).
            early =
                full && places.length > 1 && last === null
                    ? earlyGives(
                          () => {
                              feed.give(places, got.map(x => x ?? null), one, true);
                              many.hidden = false;
                          },
                          () => !stopped && mine === pass,
                      )
                    : null;
            const bar = early;
            const res = await readParts(
                ctx.chain,
                idx.map(i => places[i]!),
                (j, st) => {
                    if (stopped || !full) return;
                    got[j] = st;
                    if (keys.length > 0 && !dressAsked) {
                        while (lo < places.length && got[lo] !== undefined && got[lo] !== null && got[lo]!.kind !== 'funded') lo++;
                        const at = got[lo];
                        if (at?.kind === 'funded') void dress({ place: places[lo]!, state: at });
                    }
                    if (st !== null && st.kind === 'funded' && st.xecSats >= FLOOR_SATS) bar?.found();
                },
                () => stopped,
                j => begun.add(idx[j]!),
            );
            bar?.end();
            if (full) return res;
            // Narrow: merged into the last pass. A place that could not be read stays as last seen, and stays owed.
            const states = [...last!];
            idx.forEach((i, j) => {
                if (res[j] !== null) states[i] = res[j]!;
                else owed.add(i);
            });
            return states;
        }
        /** What a pass found, said: the bar, the wrapper, the gift's state, and the safety net. */
        async function settle(places: readonly Place[], states: (PackageState | null)[], round: number): Promise<void> {
            last = states;
            // Settled once every place was read and a gift is there: keys never funded stay "empty" for good. A place
            // a narrow pass could not read again is still to read.
            blind = states.some(x => x === null) || owed.size > 0;
            unsure = blind || !states.some(x => x?.kind === 'funded');
            const later = (): void => {
                if (again !== undefined) clearTimeout(again);
                again = undefined;
                if (round < 20 && !beats) again = setTimeout(() => void look(round + 1), 15000);
            };
            if (keys.length === 0) {
                feed.give(places, states);
                many.hidden = feed.current() === null && watch.gate() === null;
                if (blind) later();
                return;
            }
            if (states.some(x => x?.kind === 'funded')) {
                // Not asked yet (a read before the first funded place failed): the first one found, as ever.
                const i = states.findIndex(x => x?.kind === 'funded');
                void dress({ place: placeOf(link, keys[i]!), state: states[i]! });
                // There: nothing of it is said before its time, but whether it is, how many gifts a shared link still holds,
                // and (when the giver chose so) what they hold.
                feed.give(places, states, one);
                many.hidden = false;
                if (saying !== 'none') said.replaceChildren();
                saying = 'none';
                if (owed.size > 0) later();
                return;
            }
            // Not known now: nothing is said rather than something wrong.
            if (blind) return later();
            // Gone already (it cannot be by the network's rule before the time, but the page says what it reads):
            // never "nothing here yet". The gift's own screens say "taken", as for any gift.
            if (states.some(x => x?.kind === 'taken')) {
                watch.stop();
                return swap(() => (link.riddle !== undefined && k !== undefined ? entitledPackage(root, ctx, link, k) : untimed(root, ctx, link)));
            }
            // Found at the plain address before: that offer stands, on every later look that finds the place empty.
            if (plainAt >= 0) return sayPlain();
            if (saying !== 'empty') {
                saying = 'empty';
                const check = h('div', null, h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => void look() }, t('take.check')));
                said.replaceChildren(h('p', { class: 'state-title' }, t('pkg.empty')), h('p', { class: 'state-next' }, t('pkg.empty.next')), check);
            }
            // The safety net, once it has an answer: the same key has a plain address too, and money put there by
            // mistake is not behind the lock. It is said plainly, and can be opened and taken like any gift. A key
            // not answered is asked by every look until it is.
            if (netLeft.length > 0) {
                const asked = netLeft;
                const plain = await readParts(ctx.chain, asked.map(i => plainPlace(netKeys[i]!)), undefined, () => stopped);
                if (stopped) return;
                netLeft = asked.filter((_, j) => plain[j] === null);
                const j = plain.findIndex(x => x?.kind === 'funded');
                if (j >= 0) return (plainAt = asked[j]!), sayPlain();
                // A plain address that never answers does not keep the page reading every beat for good.
                if (netLeft.length > 0 && ++netMiss <= NET_FAST) blind = true;
            }
            later();
        }
        root.append(
            h(
                'section',
                { class: 'screen screen-package screen-timed' },
                layout({
                    kind: 'package',
                    plate: fig,
                    body: [
                        watch.title,
                        many,
                        watch.el,
                        // With a riddle: answered already, or the question is still to come.
                        link.riddle === undefined ? null : h('p', { class: 'note' }, t(k !== undefined ? 'pkg.timed.answered' : 'pkg.timed.riddle.later')),
                        said,
                        h('p', { class: 'warning danger scam' }, t('pkg.empty.scam')),
                    ],
                }),
            ),
        );
        // Live: a transaction at the gift's address is read as soon as the chain tells of it. Set up before the first
        // look, so that it knows whether the watch's beat stands in for its own.
        let unwatch: () => void = () => {};
        try {
            const at = (keys.length > 0 ? keys.map(x => placeOf(link, x)) : known).map(p => p.address);
            if (at.length > 0) {
                unwatch = ctx.chain.watch(at, beat => {
                    if (stopped || document.visibilityState === 'hidden') return;
                    // The slow beat reads only while something may be stale (a place unread or not funded yet); news always.
                    // Far from the time, a beat reads every ten minutes at most (nothing can be taken yet, and news still
                    // reads); a gift not there yet every 4th (~100 s), so a funding missed by a dead socket shows soon.
                    // More than nine places and nothing there yet: near the time too, every 4th beat reads them all.
                    if (beat === true && !blind && (watch.far() ? ++gap < (unsure ? 4 : FAR_BEATS) : (!unsure || at.length > 9) && ++quiet % 4)) return;
                    gap = 0;
                    void look();
                });
                beats = ctx.chain.watchBeats === true;
            }
        } catch {
            /* no live updates: the slow look below still says it */
        }
        void look();
        // No key to look with (a riddle that waits for the time and names its spot): the places it names are read for the wrapper alone.
        if (keys.length === 0) void dress();
        // The gate: the blocks follow the time's own repaints (and the bar shows them even before the gift is read).
        watch.listen(() => {
            if (stopped) return;
            feed.repaint();
            many.hidden = feed.current() === null && watch.gate() === null;
        });
        feed.repaint();
        many.hidden = feed.current() === null && watch.gate() === null;
        return () => {
            stopped = true;
            if (again !== undefined) clearTimeout(again);
            early?.end();
            unwatch();
            feed.destroy();
            card.destroy();
        };
    };

    /** The question stands on the page: it stays there when the gift opens, and only what is said of the time goes. */
    let asking = false;
    const first = (): Dispose => {
        if (link.riddle === undefined || link.riddleWaits === true || key !== undefined) return waitPage(key);
        asking = true;
        return lockedPage(
            root,
            ctx,
            link,
            (answered, from, seen) => {
                asking = false;
                // Open by now: on to the gift. Else the gift waits, answered.
                answerRoot = link.many === true ? from : undefined;
                if (watch.open) swap(() => gift(answered, seen));
                else {
                    key = answered;
                    swap(() => waitPage(answered));
                }
            },
            watch,
        );
    };
    watch.title.hidden = false;
    inner = first();
    watch.listen(() => {
        if (gone || !watch.open || asking) return;
        // The time has come by the chain's clock: the gift's own screens take over. (An answer given before is kept.)
        const k = key;
        const show = (with_: PackageKey | undefined): void =>
            swap(() => (link.riddle !== undefined && with_ !== undefined ? gift(with_) : untimed(root, ctx, link)));
        // One link for several, answered before the time: the answerer is not held to the gift that was first then.
        // The first gift of that answer still there is looked for again now, as an answer given now would find it.
        if (answerRoot !== undefined) {
            void pickSlot(answerRoot).then(now => {
                if (!gone) show(now ?? k);
            });
            return;
        }
        show(k);
    });
    return () => {
        gone = true;
        if (grp !== undefined) grp.view = null;
        watch.stop();
        inner();
    };
}

/** What a gift's screen is handed when the gift is one of several behind a link without a question (`sharedPage`). */
export interface SharedPart {
    /** The line that says the link holds several gifts, and the status bar that says how many are left: over a gift still closed. */
    readonly lead: HTMLElement;
    readonly bar: StatusBar;
    /** The way on to another gift, a slide (a guarded link: a box): beside a gift that is gone, while one is left. Hidden otherwise. */
    readonly more: HTMLElement;
    /** The link may hand this person another gift after this one: it stays in the address bar. Left out: it does not. */
    keeps?(): boolean;
    /** Every gift was gone when the link was opened: the heading says that of all of them. */
    none(): boolean;
    /** The person slid to this gift from one that was gone: it opens as a slide on it would open it. True once. */
    opens(): boolean;
    /** What the network says of the gift on screen, each time it says so: its kind, and the whole of what was read. */
    onState(kind: PackageState['kind'], state: PackageState): void;
    /** The person asked to look again (the gift on screen holds nothing yet): every gift of the link is read. */
    check(): void;
    /** The person began to open the gift on screen (its slide moved, or it opened): it is theirs to keep on screen. */
    hold(): void;
    /** The gift on screen was taken home from here: its own place is read again, and the count with it. */
    took?(): void;
    /** A guarded link: its own receivers' board (what its server shows), in place of one made from the gifts of this page. */
    board?(): HTMLButtonElement | null;
    /**
     * A guarded link: a line of its own beside the gift. Closed (`open` false): under the slide. Open: with the small
     * print under the way home. Null: none.
     */
    note?(open: boolean): HTMLElement | null;
    /** A guarded link: how long the gift is still kept for this person, as the screen says it; null while it is not sure. */
    held?(): StoryHold | null;
    /**
     * A guarded link: the line over the closed gift in place of the invitation, said beside a check that stands still
     * (a draw's winner is told how many names it was drawn from). Null, or left out: the invitation.
     */
    invite?(): string | null;
}

/**
 * What this tab remembers of a shared link without a question: which of its gifts is on screen and what was last
 * known of them. Kept under the link as the router holds it, so that a screen drawn again (a change of language)
 * stays on its gift, while the link opened again is looked at afresh. No secret in it; never in storage.
 */
interface SharedMemory {
    slot: number;
    kind?: PackageState['kind'];
    /** How many gifts were still there at the last look that could read them all. */
    k?: number;
    none?: boolean;
    /** What the status bar said last: drawn again at once by a screen that is drawn again. */
    bar?: BarState;
    /** What the gift on screen was handed when it took another's place: handed again to a screen drawn again. */
    carry?: Carry;
}
const sharedAt = new WeakMap<PackageLink, SharedMemory>();
/** The link's gifts as a group that may take each other's place (`switch.ts`): kept with the link, as `sharedAt` is. */
const groups = new WeakMap<PackageLink, Group>();
/** The relook a change of the gift on screen asks for: at most once in this long, and only while the bar is on the page. */
const RELOOK_GAP_MS = 30_000;

/** How many of a shared link's gifts are asked about at once: nine questions at once is nine connections on a phone. */
const PARTS_AT_ONCE = 3;
/** News of more transactions than this at once reads every gift of a shared link. */
const NEWS_MAX = 16;
/** Transactions a shared link's page keeps what it read of (what places they touch). */
const TX_SEEN_MAX = 64;

/**
 * Ask about every gift a shared link may hold, a few at a time. A question that fails is asked once more; if that
 * fails too its answer is "not known" (null), which is never read as "nothing there".
 */
async function readParts(
    chain: Chain,
    places: readonly Place[],
    onRead?: (i: number, state: PackageState | null, t: number) => void,
    stop?: () => boolean,
    onAsk?: (i: number) => void,
): Promise<(PackageState | null)[]> {
    const out: (PackageState | null)[] = places.map(() => null);
    let next = 0;
    const ask = (address: string): Promise<PackageState> => Promise.resolve().then(() => chain.read(address));
    const worker = async (): Promise<void> => {
        // `stop`: the reads are no longer wanted (a later look, or the screen gone): no new one is begun.
        while (next < places.length && stop?.() !== true) {
            const i = next++;
            onAsk?.(i);
            const address = places[i]!.address;
            // The ticket of the read that answered: a second try is a newer read.
            let t = ticket();
            out[i] = await ask(address)
                .catch(() => ((t = ticket()), ask(address)))
                .catch(() => null);
            onRead?.(i, out[i]!, t);
        }
    };
    await Promise.all(Array.from({ length: PARTS_AT_ONCE }, worker));
    return out;
}

/** While a long look is under way, the bar's "at least" count is said again at most this often (a polite live region). */
const BAR_EVERY_MS = 3000;

/**
 * The bar's count while a look of many places is under way: said at the first gift found, then at most once every
 * `BAR_EVERY_MS`, and never once `live` says no (a later pass, or the screen gone). Only a page's first look uses it.
 */
function earlyGives(give: () => void, live: () => boolean): { found(): void; end(): void } {
    let gave = false;
    let at = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const now = (): void => {
        timer = undefined;
        if (!live()) return;
        gave = true;
        at = Date.now();
        give();
    };
    return {
        found() {
            if (!gave) return now();
            timer ??= setTimeout(now, Math.max(0, at + BAR_EVERY_MS - Date.now()));
        },
        end() {
            if (timer !== undefined) clearTimeout(timer);
            timer = undefined;
        },
    };
}

/** What a read says of a gift, as one string: two reads that say the same are one. */
const stateSig = (s: PackageState | null): string =>
    s === null
        ? ''
        : `${s.kind}|${s.xecSats}|${coinSig(s.coins)}|${s.takenAt ?? ''}|${s.takenBy === undefined ? '' : JSON.stringify(s.takenBy, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))}`;

/** The reads of a shared link's page now, by its group (`sharedPage`): what the board asks of them. */
const pageReads = new WeakMap<Group, { busy(i: number): boolean; reread(): void }>();

/**
 * The receivers' board of a group of gifts (`boardEntry.ts`), made once per group: what it covers is the group's gifts,
 * with their keys (a timed gift's plain address too), as the page last read them. A riddle link that names every gift
 * (`spots`) covers them all, the answer's own with their keys; one that does not, only the answer's (and says so).
 */
function boardOf(chain: Chain, link: PackageLink, grp: Group): BoardEntry {
    return boardEntryFor(grp, () => {
        const ofGroup = (p: Place): number => grp.places.findIndex(q => q.address === p.address);
        if (link.riddle !== undefined && (link.spots?.length ?? 0) > 0) {
            try {
                const named = link.spots!.map(sp => placeOfHash(link, sp));
                const at = named.map(ofGroup);
                const gifts: BoardGift[] = named.map((p, i) => (at[i]! >= 0 ? { place: grp.places[at[i]!]!, key: grp.keys[at[i]!]!, named: true } : { place: p, named: true }));
                return { link, chain, gifts, state: i => (at[i]! >= 0 ? (grp.last[at[i]!] ?? null) : null), partial: false };
            } catch {
                /* a spot that names no place: the answer's gifts alone, as for a link that names none */
            }
        }
        const gifts: BoardGift[] = grp.places.map((place, i) => ({ place, key: grp.keys[i]!, named: link.count !== undefined }));
        const src: BoardSource = { link, chain, gifts, state: i => grp.last[i] ?? null, partial: link.riddle !== undefined };
        if (link.riddle !== undefined) return src;
        // A shared link without a question: its page reads every gift for the bar, and the board waits for those reads
        // (never one of its own beside them). A riddle's answer reads its slots only until it finds a gift: the board
        // reads the rest itself, and the spots outside the answer.
        return {
            ...src,
            pageReads: () => true,
            pageBusy: i => pageReads.get(grp)?.busy(i) ?? false,
            reread: () => pageReads.get(grp)?.reread(),
        };
    });
}

/**
 * One link, several gifts, no question (`many` without a riddle). The gifts are the keys the secret gives at index
 * 0, 1, 2 …; whoever has the link can open every one of them. The page looks at all the places a gift may be and
 * opens the first one still there, in their order (not one at random: opened again, the link leads to the same
 * gift for as long as it is there). From there on it is that gift's own screen, as for a link to one gift, with a
 * line and a status bar that say there are several.
 *
 * Nothing is taken without a press, and the page moves to another gift by itself only from a screen that had
 * nothing to press (the gifts were not funded yet). Nothing about the link is stored, and this page keeps no note
 * of having taken a gift: the link opened again gives the next one.
 */
function sharedPage(root: HTMLElement, ctx: Ctx, link: PackageLink): Dispose {
    let keys: PackageKey[];
    /** Where each gift is, by this link: looked at here, and the same places the gifts' own screens work with. */
    let places: Place[];
    try {
        keys = Array.from({ length: giftsOf(link) }, (_, i) => deriveKey(link.secret, i));
        places = keys.map(k => placeOf(link, k));
    } catch {
        return invalidPage(root, ctx);
    }
    const feed = barFeed(ctx.chain, link);
    const grp = groups.get(link) ?? makeGroup(ctx.chain, keys, places, false);
    groups.set(link, grp);
    /** Who received the gifts: counted from the same reads as the bar, its board fetched only when pressed. */
    const board = boardOf(ctx.chain, link, grp);
    // Its board is the Details card's second tab.
    feed.bar.setTab(board.tab);
    /**
     * A link of more than nine gifts (it says its count). Up to `GIFTS_MAX` places, and as many people opening it at once: the
     * page opens a gift chosen by chance among those there (not the first, which everyone would race for), as soon as
     * one is found while the others are still read (the bar then says "at least"); places known taken are not read
     * again. A link of nine or fewer is read and opened as it always was: the first gift still there.
     */
    const large = link.count !== undefined;
    /** Places of a large link seen taken: a gift taken stays taken, and is not asked about again. */
    const takenAt = new Set<number>();
    /** A gift that is there, by the link's own rule: the first (nine or fewer), or one by chance (more). */
    const openOf = (v: SharedView): number => (!large ? v.open : v.there.length === 0 ? -1 : v.there[cryptoRandom() % v.there.length]!);
    const hasOpen = (v: SharedView): boolean => (large ? v.there.length > 0 : v.open >= 0);
    const lead = h('p', { class: 'lead' }, t('pkg.many.lead'));
    const said = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const more = h('div', { class: 'stack many-more', hidden: true });
    /** The person slid on from a gift that was gone: the gift that is mounted next opens itself, once. */
    let opening = false;
    /**
     * A large link: the gift on screen stood in while nothing was there (slot 0, "nothing here yet") and has just been
     * seen funded. It is not settled on: a look of every gift chooses the gift that opens, as on arrival (else everyone
     * who waited would open gift 0). Meanwhile `mem.kind` stays 'empty', so a screen drawn again chooses too.
     */
    let picking = false;
    /** The person began to open the gift on screen (`SharedPart.hold`): it stays. */
    let held = false;
    const mem: SharedMemory = sharedAt.get(link) ?? { slot: -1 };
    /** The link's places were noted as one (`noteSameLink`). */
    let noted = false;
    let gone = false;
    let inner: Dispose = () => {};
    /** What is on the page: the first look under way, a look that could not be made, or a gift's own screen. */
    let screen: 'wait' | 'unread' | 'part' = 'wait';
    let seq = 0;
    let again: ReturnType<typeof setTimeout> | undefined;
    /**
     * A look the person asked for (the slide) is under way. Looks made without a press (the watch, a return to the
     * page) neither start meanwhile nor supersede it: the press would come back to nothing and open nothing.
     */
    let pressing = false;
    /** The watch reads on its own slow beat, and on return (`Chain.watchBeats`): the page sets neither of its own. */
    let beats = false;
    /** The last look could not read every place, or news was let pass: a beat is worth a read. (Settled, only news is.) */
    let unsure = true;
    /** Beats let pass while settled: every 4th still reads (~100 s), in case the socket died without a word. */
    let quiet = 0;
    /**
     * What looks still owe: everything (a full look superseded, or news of anything let pass), places (a narrow look
     * superseded or let pass), transactions (news let pass before it was known what it touched). The next look reads
     * them; a look takes them over when it begins, and hands them back when it is superseded.
     */
    let owedFull = false;
    const owedPlaces = new Set<number>();
    const owedTx = new Set<string>();
    /** The places the look under way has still to read. */
    let flight: Set<number> | null = null;
    /**
     * What the board asks of these reads (`boardOf`): which gifts a look is reading now, and a look of those not read,
     * asked from its "Read again" (none while a look is under way, or another gift is being taken home).
     */
    const reads = {
        busy: (i: number): boolean => flight?.has(i) === true,
        reread(): void {
            if (gone || flight !== null || pressing || switching(grp)) return;
            // Only the places not read: never a look of every gift (what is owed beyond them, the page's next look reads).
            const unread = new Set(places.flatMap((_, i) => (grp.last[i] === null ? [i] : [])));
            if (unread.size === 0) return;
            const mine = seq + 1;
            void look(false, undefined, unread, true).catch(() => {
                if (seq === mine) flight = null;
                board.update();
            });
        },
    };
    pageReads.set(grp, reads);
    const owe = (only?: ReadonlySet<number>): void => {
        if (only === undefined) owedFull = true;
        else only.forEach(i => owedPlaces.add(i));
        unsure = true;
    };
    /** News let pass: what it was about is read by the next look. A beat says nothing new and is let go. */
    const oweNews = (beat?: boolean, news?: WatchNews): void => {
        if (beat === true) return;
        if (news === undefined) return owe();
        news.txids.forEach(id => owedTx.add(id));
        if (owedTx.size > NEWS_MAX) owe();
        unsure = true;
    };
    /** The transactions this page has read, by txid: what they touch never changes. Only answers are kept. */
    const txSeen = new Map<string, Promise<TxDetail | null>>();
    const detailOf = (id: string): Promise<TxDetail | null> => {
        const had = txSeen.get(id);
        if (had !== undefined) return had;
        const p = Promise.resolve().then(() => ctx.chain.detail!(id));
        const drop = (): void => void (txSeen.get(id) === p && txSeen.delete(id));
        p.then(d => d === null && drop(), drop);
        txSeen.set(id, p);
        if (txSeen.size > TX_SEEN_MAX) txSeen.delete(txSeen.keys().next().value!);
        return p;
    };
    /**
     * The link's places these transactions pay or spend from; null when that cannot be told for sure (no detail, a
     * script not known, or none of the places touched): then the whole link is read.
     */
    async function touchedBy(txids: readonly string[]): Promise<Set<number> | null> {
        if (ctx.chain.detail === undefined || txids.length === 0) return null;
        try {
            const out = new Set<number>();
            for (const d of await Promise.all(txids.map(detailOf))) {
                if (d === null) return null;
                const scripts = [...d.inputs, ...d.outputs.map(o => o.script)];
                const hit = places.flatMap((p, i) => (scripts.includes(p.script) ? [i] : []));
                // Each transaction must name what it touched here: one that names none was not understood.
                if (scripts.includes('') || hit.length === 0) return null;
                hit.forEach(i => out.add(i));
            }
            return out;
        } catch {
            return null;
        }
    }

    const paintBar = (): void => feed.restore(mem.bar ?? null);
    /**
     * Ask about the gifts: every one, or (`only`) those places, the places never read, and what earlier looks owe; the
     * others are as last read. What comes back is said in the status bar. Null: the screen has gone, a later look is
     * under way, or (`pressed` false) a pressed one is. Which gift opens is only ever chosen from a look of every gift.
     */
    async function look(pressed = false, early?: (slot: number) => void, only?: ReadonlySet<number>, exact = false): Promise<SharedView | null> {
        if (!pressed && pressing) {
            owe(only);
            return null;
        }
        const mine = ++seq;
        // A look still under way is superseded: what it had still to read is this one's to read.
        if (flight !== null) owe(flight);
        // `exact` (the board's "Read again"): those places and no more; what is owed stays owed to the page's next look.
        const full = !exact && (only === undefined || owedFull);
        const want = new Set<number>(full ? places.keys() : exact ? only! : [...only!, ...owedPlaces]);
        if (!full && !exact) grp.last.forEach((st, i) => st === null && want.add(i));
        if (!exact) {
            owedFull = false;
            owedPlaces.clear();
        }
        // What was owed when an exact look began: only those may be settled by it (news owed since is the page's).
        const owedBefore = exact ? new Set(owedPlaces) : null;
        if (full) owedTx.clear();
        // A large link: in an order drawn by chance, and not the places known taken: the first gift found there is a
        // gift by chance, and it may be opened before the rest are read.
        const base = [...want].filter(i => !takenAt.has(i));
        const todo = large ? shuffled(base, cryptoRandom) : base;
        const left = new Set(base);
        flight = left;
        const states: (PackageState | null)[] = places.map((_, i) => (want.has(i) && !takenAt.has(i) ? null : grp.last[i]!));
        let found = false;
        const stale = (): boolean => gone || mine !== seq;
        await readParts(
            ctx.chain,
            todo.map(i => places[i]!),
            (j, st, t) => {
                const i = todo[j]!;
                states[i] = st;
                if (st === null) return;
                left.delete(i);
                // While the bar still says "checking" (no gift found there yet): how far the look has gone.
                if (!stale()) feed.progress(places.length - left.size, places.length);
                // What each gift was last seen as: where another gift is looked for when one is lost (`switch.ts`).
                const was = grp.last[i] ?? null;
                note(grp, i, t, st);
                // The board shown now draws what came, only when it changed (a look again of the same costs no
                // drawing); a board that fails never stops the look.
                if (grp.last[i] !== was && stateSig(grp.last[i] ?? null) !== stateSig(was)) {
                    try {
                        board.answered();
                    } catch {
                        /* the look goes on; its end counts again */
                    }
                }
                // Known taken only by the newest read of the place: an older one may have been overtaken by a refill.
                if (large && st.kind === 'taken' && grp.wrote[i] === t) takenAt.add(i);
                if (found || early === undefined || stale() || st.kind !== 'funded' || st.xecSats < FLOOR_SATS) return;
                found = true;
                // What is known so far: the bar says "at least" until every place is read. Early: the token waits for
                // the look's own count, so one gift's sum is never shown as the link's.
                feed.give(places, [...states], undefined, true);
                mem.bar = feed.current() ?? undefined;
                board.update();
                early(i);
            },
            stale,
        );
        if (stale()) return null;
        flight = null;
        // A place that could not be read is read again by the next look, however narrow.
        left.forEach(i => owedPlaces.add(i));
        if (owedBefore !== null) base.forEach(i => !left.has(i) && owedBefore.has(i) && owedPlaces.delete(i));
        // Each place as the newest read saw it (this look's, or one begun after it); those not read, as last seen.
        states.forEach((st, i) => {
            if (st !== null || !left.has(i)) states[i] = grp.last[i]!;
        });
        const v = sharedView(states);
        if (v.unknown === 0) mem.k = v.there.length;
        unsure = v.unknown > 0 || owedFull || owedPlaces.size + owedTx.size > 0;
        // What is read says what the bar says; a read that can say nothing leaves what was known before (and, with
        // nothing known, the bar stays away rather than say something wrong).
        feed.give(places, states);
        mem.bar = feed.current() ?? undefined;
        board.update();
        // Beside a gift that is gone: the way on shows while a gift is left, and stays as it is when that is not known.
        if (v.there.length > 0 || v.unknown === 0) more.hidden = !(mem.kind === 'taken' && v.there.length > 0);
        return v;
    }

    // Until a gift is chosen the stage shows what nobody has to pay for: the link's wrapper when it is free, else the default one.
    const named = namedOnShelf(link);
    const wanted = named !== undefined && offerById(named).kind === 'free' ? lookOf(named) : undefined;
    const free = wanted ? dressed(wanted, link.recipe) : lookOf(DEFAULT_WRAPPER);
    const plain = (kind: 'wait' | 'unread', ...body: HTMLElement[]): void => {
        inner();
        destroyCapsules();
        clear(root);
        storyScreen();
        screen = kind;
        const card = stageCard(free);
        root.append(h('section', { class: 'screen screen-package' }, layout({ kind: 'package', plate: plate(card, free), body })));
        inner = () => card.destroy();
    };
    const mount = (slot: number, kind: PackageState['kind'], carry?: Carry): void => {
        inner();
        destroyCapsules();
        clear(root);
        screen = 'part';
        picking = false;
        held = false;
        mem.slot = slot;
        mem.kind = kind;
        mem.carry = carry;
        sharedAt.set(link, mem);
        more.hidden = !(kind === 'taken' && (mem.k ?? 0) > 0);
        said.textContent = '';
        setSlide();
        // Whoever has the link can take every one of its gifts: none is ever sent to another's place. Made once, from
        // the places already made, when a gift is first shown (not before the first paint).
        if (!noted) noteSameLink(link, keys, places);
        noted = true;
        inner = entitledPackage(root, ctx, link, keys[slot]!, part, undefined, { grp, gi: slot, ...(carry !== undefined ? { carry } : {}) });
    };
    /** What the gifts were last seen as, said in the bar: no read. */
    const giveLast = (): void => {
        feed.give(places, grp.last);
        mem.bar = feed.current() ?? undefined;
        board.update();
        const v = sharedView(grp.last);
        if (v.unknown === 0) mem.k = v.there.length;
    };
    const view: GroupView = {
        moveTo(i, carry) {
            if (gone) return;
            giveLast();
            mem.none = false;
            mount(i, 'funded', carry);
        },
        ended(i) {
            if (gone) return;
            giveLast();
            mount(i, 'taken');
        },
        none() {
            mem.none = true;
            giveLast();
        },
    };
    grp.view = view;
    /** Show what a look found: the first gift still there; or that every gift is gone; or that none was ever there. */
    const show = (v: SharedView): void => {
        const at = openOf(v);
        if (at >= 0) {
            mem.none = false;
            return mount(at, 'funded');
        }
        // Some place could not be asked about, and no gift was seen or the one seen stands after it: neither "all
        // taken" nor "not funded yet" may be said, and a later gift is not opened in place of an earlier one.
        if (v.unknown > 0)
            return plain(
                'unread',
                h('p', { class: 'warning' }, t('pkg.neterr')),
                h('div', null, h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => void arrive() }, t('common.retry'))),
            );
        mem.none = v.taken.length > 0;
        // All gone: the screen of the gift that went last. Never funded: the screen a link to one gift shows then.
        mount(mem.none ? v.last : 0, mem.none ? 'taken' : 'empty');
    };
    /**
     * The gift that stood in for an empty large link may still give way to one chosen by chance: nothing was pressed
     * or begun on it (not opened, no slide moved, no take, nothing typed), and no other gift is being taken meanwhile.
     */
    const still = (): boolean => {
        if (gone || held || pressing || opening || screen !== 'part' || switching(grp) || mem.carry !== undefined) return false;
        const at = places[mem.slot]?.address;
        return at !== undefined && openedFor !== at && !pressedHere(at) && !takeHolds(at) && takeDraft(at).trim() === '';
    };
    /** The choice by chance is given up: the gift on screen, seen funded, is the one shown. */
    const settle = (): void => {
        if (!picking) return;
        picking = false;
        mem.kind = 'funded';
        mem.none = false;
        more.hidden = true;
    };
    /**
     * A look made without a press. The status bar follows it; the screen changes only where it says "nothing here yet",
     * which has nothing to press: a gift that has arrived is shown. That screen looks again now and then, quietly,
     * for five minutes. (Or where the gift standing in for an empty large link was just seen funded, and nothing was
     * pressed on it: `picking`.)
     */
    async function relook(round = 0, only?: ReadonlySet<number>): Promise<void> {
        if (again !== undefined) clearTimeout(again);
        again = undefined;
        // Another gift is being taken home for the person: nothing on screen moves meanwhile (and what this look was
        // to read is owed to the next).
        if (switching(grp)) {
            settle();
            return owe(only);
        }
        // A large link waiting for its gifts: the first gift found there opens at once, as on arrival, whether or not
        // the gift standing in has already seen it funded (its own read may answer after this look's first). Not over
        // anything begun on that one.
        const early =
            large && only === undefined && mem.kind === 'empty'
                ? (slot: number): void => {
                      if (mem.kind !== 'empty') return;
                      if (!still()) return settle();
                      if (slot === mem.slot && picking) return settle();
                      mem.none = false;
                      mount(slot, 'funded');
                  }
                : undefined;
        let v: SharedView | null;
        try {
            v = await look(false, early, only);
        } catch {
            v = null;
            flight = null;
        }
        // Superseded: the later look decides. With none under way, the gift on screen stays.
        if (!v) return void (flight === null && settle());
        if (mem.kind !== 'empty') return;
        if (switching(grp)) return settle();
        // A narrow look never chooses the gift that opens: a look of every gift does.
        if (only !== undefined) return relook(round);
        if (picking) {
            // Chosen among the gifts there, the one on screen included; seen nowhere (a look that could not read them
            // all), or begun on meanwhile: the one on screen, which is funded.
            if (!still() || !hasOpen(v)) return settle();
            const at = openOf(v);
            if (at === mem.slot) return settle();
            mem.none = false;
            return mount(at, 'funded');
        }
        if (hasOpen(v) || (v.unknown === 0 && v.taken.length > 0)) return show(v);
        if (round < 20 && !beats) again = setTimeout(() => void relook(round + 1), 15000);
    }
    /** The first look, with the status bar saying that the network is asked. */
    async function arrive(): Promise<void> {
        feed.reading(true);
        feed.bar.live(true);
        plain('wait', h('div', { class: 'many-head' }, lead, feed.bar.el));
        // A large link: the first gift found there is opened at once, while the rest are still read.
        let early = false;
        const v = await look(
            false,
            large
                ? slot => {
                      if (screen !== 'wait') return;
                      early = true;
                      mem.none = false;
                      mount(slot, 'funded');
                  }
                : undefined,
        );
        if (!v) return;
        if (!early) show(v);
        if (mem.kind === 'empty' && screen === 'part' && !beats) again = setTimeout(() => void relook(1), 15000);
    }

    let relookedAt = -Infinity;
    let trailing: ReturnType<typeof setTimeout> | undefined;
    const gatedRelook = (): void => {
        if (gone || !feed.bar.el.isConnected) return;
        const wait = relookedAt + RELOOK_GAP_MS - Date.now();
        if (wait > 0) {
            trailing ??= setTimeout(() => {
                trailing = undefined;
                gatedRelook();
            }, wait);
            return;
        }
        relookedAt = Date.now();
        void relook();
    };
    const part: SharedPart = {
        lead,
        bar: feed.bar,
        more,
        none: () => mem.none === true,
        opens() {
            const yes = opening;
            opening = false;
            return yes;
        },
        onState(kind) {
            // Only a gift that is there is opened by the slide that led to it.
            if (kind !== 'funded') opening = false;
            // Funded no longer (the payment dropped) while the gift that opens was being chosen: waiting again.
            if (picking && kind !== 'funded') picking = false;
            if (picking && kind === 'funded') return;
            if (kind === mem.kind) return;
            // A large link: the gift that stood in while nothing was there is funded now. Which gift opens is chosen as
            // on arrival, by a look of every gift (the one under way, if any), unless something was begun on this one.
            if (kind === 'funded' && large && mem.kind === 'empty' && still()) {
                picking = true;
                relookedAt = Date.now();
                if (flight === null) void relook();
                return;
            }
            picking = false;
            mem.kind = kind;
            if (kind !== 'taken') more.hidden = true;
            // The gift on screen arrived, or went: how many are left has changed with it. Gone: read at once, so that the
            // slide to the next gift is there without delay. Otherwise read again only while the bar that says so is on
            // the page (looked at once the screen is drawn), and not more than once in a while. (This path only: the
            // link's own watch, below, still reads on each of its events while the bar is on the page: the places the
            // event touched, or every gift.)
            if (kind === 'taken') {
                relookedAt = Date.now();
                void relook();
            } else setTimeout(gatedRelook, 0);
        },
        check() {
            if (!gone && !pressing) void relook();
        },
        hold() {
            held = true;
            settle();
        },
        took() {
            // The gift's own place alone, as the board's "Read again" reads it: one or two asks, never every gift. Not
            // held back by a switch under way (an automatic take after a lost race ends here before the switch does).
            if (!gone && flight === null) void look(false, undefined, new Set([mem.slot]), true).catch(() => void (flight = null));
        },
    };
    /**
     * The way on from a gift that is gone: the slide that opens a gift, for the next one. Slid (or its knob
     * pressed), the page looks again and the first gift still there takes the screen and opens, with the
     * wrapper's own opening, as a slide on it would have opened it. It shows its amount; taking it home is the
     * person's own press. A slide is spent once it is slid, so a fresh one is set each time.
     */
    const setSlide = (): void => {
        more.replaceChildren(
            slideToOpen({
                hint: t('pkg.many.slide'),
                label: t('pkg.many.next'),
                // There is no scene to pull along yet: the next gift's own is played once it is on stage.
                onScrub: p => cue.scrub(p),
                onCancel: () => cue.scrubEnd(),
                onCommit: () => {
                    cue.scrubEnd();
                    said.textContent = '';
                    if (switching(grp)) return setSlide();
                    pressing = true;
                    void track(look(true)).then(v => {
                        pressing = false;
                        if (gone) return;
                        // Superseded after all (it should not be): the slide is set again rather than left spent.
                        if (!v) return setSlide();
                        if (hasOpen(v) && !switching(grp)) {
                            opening = true;
                            return show(v);
                        }
                        // The look could not be made: said here, and the slide is there to be slid again. (None left:
                        // the status bar says so and the way on has stepped aside; the look did both.)
                        setSlide();
                        if (v.unknown > 0) said.textContent = t('pkg.neterr');
                    });
                },
            }),
            said,
        );
    };
    setSlide();

    /**
     * Whether a look without a press is worth its reads: the screen waits for the gifts, or the bar is on the page.
     * While the gift is open or being taken home the bar is not, and that gift's own screen watches its own address
     * (a change there comes back here through `onState`): the link's nine are not read on every beat meanwhile.
     */
    const worth = (): boolean => screen === 'part' && (mem.kind === 'empty' || feed.bar.el.isConnected);
    // Live: a transaction at any of the link's addresses is read as soon as the chain tells of it, so that the state
    // and the total the bar shows are the latest. One socket for all of them. Set up before the first look, so that
    // it knows whether the watch's beat stands in for its own.
    let unwatch: () => void = () => {};
    try {
        unwatch = ctx.chain.watch(places.map(p => p.address), (beat, news) => {
            if (gone) return;
            if (document.visibilityState === 'hidden') return oweNews(beat, news);
            // The slow beat reads the nine only while something may be stale; news always. A large link that holds
            // nothing yet is read in full on every 4th beat too (the gift on screen reads its own place on each).
            if (beat === true && (large || mem.kind !== 'empty') && !unsure && ++quiet % 4) return;
            if (!worth()) return oweNews(beat, news);
            // The beat, news of anything, and a screen that may still open a gift read every gift. News of a few
            // transactions reads only the places they touch (and what is owed): the bar stays live at a few reads.
            // (`worth()` holds: the screen is a gift's.)
            if (news === undefined || beat === true || mem.kind === 'empty') return void relook();
            const ids = [...new Set([...owedTx, ...news.txids])];
            owedTx.clear();
            if (ids.length > NEWS_MAX) return void relook();
            void touchedBy(ids).then(only => {
                if (gone) return;
                // Out of sight, or no longer worth a read, meanwhile: owed, not lost.
                if (document.visibilityState === 'hidden' || !worth()) return owe(only ?? undefined);
                void relook(0, only ?? undefined);
            });
        });
        beats = ctx.chain.watchBeats === true;
    } catch {
        /* no live updates: the looks when the page is come back to still say it */
    }
    if (mem.slot >= 0) {
        // Drawn again (a change of language): the same gift, and what was known of the others.
        paintBar();
        mount(mem.slot, mem.kind ?? 'funded', mem.carry);
        if (mem.kind === 'empty' && !beats) again = setTimeout(() => void relook(1), 15000);
    } else void arrive();
    // Come back to, or the network returned: a screen that could not read the gifts asks again; one that waits for
    // them, or says how many are left, looks again (unless the watch does that already: one read on return, not two).
    const back = (): void => {
        if (gone || document.visibilityState === 'hidden') return;
        if (screen === 'unread') void arrive();
        else if (!beats && worth()) void relook();
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', back);
    return () => {
        gone = true;
        if (grp.view === view) grp.view = null;
        if (again !== undefined) clearTimeout(again);
        if (trailing !== undefined) clearTimeout(trailing);
        document.removeEventListener('visibilitychange', back);
        window.removeEventListener('online', back);
        unwatch();
        if (pageReads.get(grp) === reads) pageReads.delete(grp);
        board.close();
        feed.destroy();
        inner();
    };
}

function openPackage(root: HTMLElement, ctx: Ctx, link: PackageLink, key: PackageKey, def: WrapperDef | undefined, part?: SharedPart, behind?: readonly PackageKey[], m?: Member, turn?: Turn): Dispose {
    const lang = getLang();
    // Where the gift is. Everything this screen reads, watches, remembers, shows as a reference or takes home goes
    // by this place, never by the key alone: a timed gift is not at its key's plain address.
    const place = placeOf(link, key);
    /**
     * The picture this gift wore, for its record: read from the wrapper drawn when its scene was here; when not, worked
     * out from the shelf (how many pictures the wrapper gives from) and this gift's number, as the scene would give it.
     */
    const pickShown = (): number | undefined => {
        const own = pickOf(def);
        if (own !== undefined || def === undefined || !isBare(def)) return own;
        const count = shelfById(def.id)?.picks ?? 0;
        return count > 0 ? pickAt(count, giftNumberOf(link, key, m)) : undefined;
    };
    // A gift is never sent to another place of its own link: for a timed gift, at the least, the plain address of its key.
    // (The keys the safety net looks behind are of the same link too: every slot of a shared riddle's answer.)
    const netKeys = behind !== undefined && behind.length > 0 ? behind : [key];
    if (link.opensAt !== undefined && (behind !== undefined || !sameLink.has(place.address))) noteSameLink(link, netKeys);
    /** The safety net of a timed gift found empty (see where the empty state is drawn). */
    const netBox = h('div', { class: 'stack timed-state' });
    /** Keys (indices into `netKeys`) whose plain address has not answered yet, and whether a read of them is out. */
    let netLeft = netKeys.map((_, i) => i);
    let netAsking = false;
    /** Reads that left one unanswered; past `NET_FAST`, a slow beat asks only every 4th time (`netSkip`). */
    let openMiss = 0;
    let netSkip = 0;
    /** The plain gift's own screen, once the person went on to it from here. */
    let onward: Dispose | null = null;

    /** The fragment this screen was opened with: the only one it may ever remove from the address bar. */
    const mountedHash = location.hash;
    /** The sweeps already counted into the receipt. */
    const counted = new Set<string>();
    const mem: PkgMemory = memory.get(place.address) ?? { panel: null, finished: false, lastFunded: null };
    memory.set(place.address, mem);
    const grp = m?.grp;
    const gi = m?.gi ?? -1;
    const carry = m?.carry;
    // Another gift of the same link has taken the place of the one on screen: shown as that one was (open, with its
    // panel), and what was typed in its address box comes along.
    if (carry?.opened === true) openedFor = place.address;
    if (carry?.take === true && mem.panel === null) mem.panel = 'take';
    if (carry?.draft !== undefined && carry.draft !== '') giveDraft(place.address, carry.draft);
    /** Its automatic take waits for this screen's first read of the gift (`switch.ts`). */
    let autoWait = carry?.auto !== undefined && grp !== undefined;
    /** Found gone before its automatic take: the chain decides what comes next, this screen shows nothing more. */
    let parked = false;
    /** (a) was asked once for this screen: a gift seen gone is shown gone after that. */
    let peeked = false;
    const holds = takeHolds(place.address);
    let opened = openedFor === place.address;
    let revealed = opened;
    /** When the opening last finished on this screen (0: it was already open when the screen was drawn). */
    let revealedAt = 0;
    const markRevealed = (): boolean => {
        if (revealed) return false;
        revealed = true;
        revealedAt = performance.now();
        return true;
    };
    let locked = holds; // a send is in flight or unsettled
    let frozen = holds; // ignore chain updates
    let finished = mem.finished; // the gift arrived in the person's wallet
    // While an operation holds the screen, the chain shows the package moving: keep showing what was there.
    let state: PackageState | null = holds && opened ? mem.lastFunded : null;
    let loading = state === null;
    let panel: PanelKind | null = opened ? mem.panel : null;
    let cache: Partial<Record<PanelKind, HTMLElement>> = {};
    const setPanel = (p: PanelKind | null) => {
        // Closing the take panel ends a "XEC only" choice made in it: opened again, it carries the token again.
        if (panel === 'take' && p !== 'take' && !locked) {
            resetTakeChoice(place.address);
            delete cache.take;
        }
        panel = p;
        mem.panel = p;
    };
    let lastSig = '';
    /** The last preview of a take, kept so that a repaint does not sign every coin again. */
    let net: ReturnType<typeof previewSweep> | null = null;
    let netFor: string | null = null;
    let firstApply = true;
    let revealPlayed = opened; // the reveal moment plays once, and not again after a language switch
    /** When the switched-in figure began to count (`swapAmount`): it plays once, from then on. */
    let swapAt: number | undefined;
    /** (a) Shown in place of a gift taken from under the person: "take it home" waits a second from the switch, so a
     *  press meant for the gift that was there does not land on this one. */
    const heldUntil = carry?.notice === true ? performance.now() + 1000 : 0;
    let disposed = false;
    let seq = 0;

    // The tokens at the package, read after the package itself: whose they are, and what the giver's calls itself.
    let tokens: GiftToken[] = [];
    const metas = new Map<string, TokenMeta | null>();
    let tokenSig = '';
    let tokensReady = true;
    /** undefined: the default (the giver's token). A token id or null: the reader's own choice. */
    let pick: string | null | undefined = carry?.auto !== undefined ? carry.auto.asked : undefined;
    const chosen = (): string | null => {
        if (pick !== undefined && (pick === null || tokens.some(tk => tk.tokenId === pick))) return pick;
        return tokens.find(tk => tk.origin === 'giver')?.tokenId ?? null;
    };
    /** The tokens could not be read (or not in time): none is named, and the screen says so. */
    let tokensUnread = false;
    async function loadTokens(s: PackageState, sig: string): Promise<void> {
        let found: GiftToken[] | null = null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            // Four seconds at most: a token never keeps the XEC waiting.
            const late = new Promise<null>(res => {
                timer = setTimeout(() => res(null), 4000);
            });
            const look = (async (): Promise<GiftToken[]> => {
                const list = await cachedGiftTokens(ctx.chain, s.coins, place);
                // Only the giver's token is ever named, so only its name is asked for.
                for (const tk of list.filter(x => x.origin === 'giver').slice(0, 3)) {
                    if (metas.has(tk.tokenId)) continue;
                    metas.set(tk.tokenId, await cachedMeta(ctx.chain, tk.tokenId));
                }
                return list;
            })();
            look.catch(() => {});
            found = await Promise.race([look, late]);
        } catch {
            found = null;
        } finally {
            clearTimeout(timer);
        }
        if (disposed || sig !== tokenSig) return;
        tokensUnread = found === null;
        // Unread: every token is of unknown origin. It can still be picked; the XEC can still go.
        tokens = found ?? holdings(s.coins).map(x => ({ tokenId: x.tokenId, kind: x.kind, atoms: x.atoms, coins: x.coins, final: x.final, origin: 'other' as const }));
        tokensReady = true;
        if (!locked) cache = {};
        renderBelow();
    }

    const card = stageCard(def, {
        onReveal: () => {
            markRevealed();
            if (state) renderBelow();
        },
    });
    const below = h('div', { class: 'below', 'aria-live': 'polite' });
    // The button that lets the wrapper be looked at large (see where the screen is put together, below).
    const lookBtn = h(
        'button',
        { type: 'button', class: 'look-btn', 'aria-pressed': 'false', 'aria-label': t('pkg.look') },
        svg('svg', { viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6' })),
    );
    let lookHost: HTMLElement | null = null;
    /** Whether the capsule was last asked to keep the open gift's middle clear (`syncLook`). */
    let clearing = false;
    const capOf = (host: HTMLElement | null): Element | null => host?.querySelector('.capsule') ?? null;
    const plateEl = plate(card, def);

    // ---- A press on the open wrapper opens its story, as the control beside it would. Pointer only: the control is the
    //      way in for a keyboard or a screen reader. A drag, a scroll or a press begun before the opening finished does
    //      not count, nor one just after it finished (the second half of a double tap).
    let downAt: { x: number; y: number; sy: number; t: number } | null = null;
    card.el.addEventListener('pointerdown', e => {
        downAt = e.button === 0 ? { x: e.clientX, y: e.clientY, sy: window.scrollY, t: performance.now() } : null;
    });
    card.el.addEventListener('pointercancel', () => (downAt = null));
    card.el.addEventListener('click', e => {
        const d = downAt;
        downAt = null;
        if (d === null || !revealed || d.t < revealedAt || performance.now() - revealedAt < WRAPPER_PRESS_AFTER_MS) return;
        if (e.target instanceof Element && e.target.closest('button, a, input')) return;
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > WRAPPER_PRESS_SLOP || Math.abs(window.scrollY - d.sy) > WRAPPER_PRESS_SLOP) return;
        storyWrapperPress();
    });

    function syncOverlay(): void {
        clear(card.overlay);
        if (state?.kind === 'funded' && !opened) {
            card.overlay.append(h('button', { type: 'button', class: 'tap', 'aria-label': t('pkg.tap'), onclick: tapToOpen }));
        }
    }

    // ---- The scene follows the thumb on the slide, at no more than its own pace and a half (`followStep`) ----
    /** Where the thumb asks the opening to be, and where it is, in ms. */
    let followTo = 0;
    let followAt = 0;
    let followLast = 0;
    let followRaf = 0;
    const calm = prefersReducedMotion();
    const seekScene = (ms: number): void => {
        try {
            card.handle?.seek(ms <= 0 ? 0 : Math.max(1, ms));
        } catch {
            /* the stage is optional */
        }
    };
    const stopFollow = (): void => {
        if (followRaf !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(followRaf);
        followRaf = 0;
    };
    const followFrame = (now: number): void => {
        followRaf = 0;
        if (disposed || opened) return;
        // A frame that came late (a busy page, a tab in the background) counts for no more than a slow one.
        const dt = Math.min(64, Math.max(0, now - followLast));
        followLast = now;
        followAt = followStep(followAt, followTo, dt);
        seekScene(followAt);
        if (Math.abs(followTo - followAt) > 0.5) followRaf = requestAnimationFrame(followFrame);
    };
    const follow = (to: number): void => {
        followTo = to;
        if (calm || typeof requestAnimationFrame !== 'function') {
            // No motion wanted, or no frames to be had: the scene is simply put where the thumb is.
            followAt = to;
            seekScene(to);
            return;
        }
        if (followRaf !== 0) return;
        followLast = typeof performance !== 'undefined' ? performance.now() : 0;
        followRaf = requestAnimationFrame(followFrame);
    };

    function tapToOpen(): void {
        if (opened) return;
        part?.hold();
        if (turn) turn.began = true;
        // The opening plays on from where the scene stands, not from where the thumb got to.
        stopFollow();
        opened = true;
        openedFor = place.address;
        // Heard only if a touch on the capsule has woken sound: the slide is one.
        cue.scrubEnd();
        cue.open();
        syncOverlay();
        const hd = card.handle;
        const done = () => {
            if (!markRevealed()) return;
            renderBelow();
        };
        renderBelow();
        if (!hd) return done();
        hd.open().then(done, done);
    }

    /** `still`: the glyph is there from the first frame, never drawn in. */
    function guide(shape: RibbonShape, text: string, still = false): HTMLElement {
        return h('p', { class: still ? 'guide guide--still' : 'guide' }, ribbon(shape), h('span', null, text));
    }

    /**
     * Slide to open: the gift's own opening follows the thumb, up to just
     * before the reveal — as fast as a slow hand, never faster than its own
     * pace and a half, so a flick does not skip it. Let go early and it closes.
     * The knob is a button: pressed (a keyboard, a screen reader), it opens.
     */
    function openBtn(): HTMLElement {
        const scrubMs = Math.max(0, (def?.revealAt ?? 0) * 0.82);
        return slideToOpen({
            hint: t('pkg.slide'),
            label: t('pkg.open'),
            onScrub: p => {
                part?.hold();
                if (turn) turn.began = true;
                cue.scrub(p);
                follow(Math.max(1, p * scrubMs));
            },
            onCancel: () => {
                cue.scrubEnd();
                follow(0);
            },
            onCommit: tapToOpen,
        });
    }

    function panelEl(kind: PanelKind): HTMLElement {
        const s = state!;
        const made = cache[kind];
        if (made) return made;
        const busy = (b: boolean) => {
            locked = b;
            frozen = b;
            renderBelow();
            if (!b) void load(true);
        };
        let el: HTMLElement;
        if (kind === 'take') {
            el = takeHomePanel({
                chain: ctx.chain,
                key,
                place,
                state: s,
                tokenId: chosen(),
                ...(sameLink.has(place.address) ? { avoid: sameLink.get(place.address)!.filter(a => a !== place.address) } : {}),
                ...(link.many === true ? { several: true } : {}),
                ...(grp !== undefined ? takeLinks(grp, s) : {}),
                ...(carry?.notice === true ? { hold: true } : {}),
                // A link of several gifts: who received them, beside the way to the explorer once this one is taken.
                ...(link.many === true && grp !== undefined ? { board: () => (part?.board !== undefined ? part.board() : boardOf(ctx.chain, link, grp).compact()) } : {}),
                onBusy: busy,
                onDone: (sats, left, tokenLeft, more) => {
                    finished = true;
                    mem.finished = true;
                    // Several rounds ("take the rest") add up to one gift; the same round is never counted twice.
                    const ref = keptId(place.address);
                    if (ref !== null && !(more.txid !== undefined && counted.has(more.txid))) {
                        if (more.txid !== undefined) counted.add(more.txid);
                        const before = mem.receipt;
                        const tk = more.token;
                        const meta = tk ? metas.get(tk.tokenId) : undefined;
                        const named = tk !== undefined && tokens.some(x => x.tokenId === tk.tokenId && x.origin === 'giver') && meta != null;
                        // The fee is kept only when every round's fee is known: a part of it is not "the fee".
                        const fee = more.fee !== undefined && (before === undefined || before.fee !== undefined) ? String(BigInt(before?.fee ?? '0') + more.fee) : undefined;
                        const wish = keepableWish(link.wish);
                        // One token per record: more of the same adds up, a different one does not replace it.
                        const sameToken = tk !== undefined && before?.token !== undefined && (before.token.tokenId === undefined || before.token.tokenId === tk.tokenId);
                        const token: KeptToken | undefined =
                            tk === undefined || (before?.token !== undefined && !sameToken)
                                ? before?.token
                                : {
                                      nft: tokens.find(x => x.tokenId === tk.tokenId)?.kind === 'nft',
                                      atoms: String(BigInt(sameToken ? before!.token!.atoms : '0') + tk.atoms),
                                      // A token's id and name are kept only where the screen itself showed them: the giver's own token.
                                      ...(named ? { tokenId: tk.tokenId, decimals: meta.decimals, ticker: meta.ticker, name: meta.name } : {}),
                                  };
                        mem.receipt = {
                            ref,
                            at: before?.at ?? Date.now(),
                            wrapper: link.wrapper ?? '',
                            // The look is kept only when it was worn: the wrapper shown was the one the link names (drawn
                            // from its scene, or from the shelf when its scene was not here).
                            ...(def?.id === link.wrapper && dressOf(link.recipe) !== undefined ? { dress: dressOf(link.recipe)! } : {}),
                            ...(def?.id === link.wrapper && pickShown() !== undefined ? { pick: pickShown()! } : {}),
                            ...(wish !== undefined ? { wish } : {}),
                            sats: String(BigInt(before?.sats ?? '0') + sats),
                            ...(fee !== undefined ? { fee } : {}),
                            ...(token !== undefined ? { token } : {}),
                        };
                    }
                    // Offered once nothing is left at the package: a record of half a gift would be a wrong record.
                    mem.whole = left === 0 && !tokenLeft;
                    locked = true;
                    frozen = true;
                    // The fragment (the secret) leaves the address bar once the gift is home, and nothing is left behind.
                    // While a token is still at the package the link is still its only key: it stays.
                    // So it does where the link may hand this person another gift: the page loaded again is still that link's.
                    // Only this gift's own link, and only while this screen is the one on the page.
                    // A story's entry in front keeps its key, so a later Forward onto it is stepped back out to "Done".
                    if (left === 0 && !tokenLeft && !disposed && part?.keeps?.() !== true && location.hash === mountedHash) {
                        history.replaceState(onStoryEntry() ? { [STORY_KEY]: true } : null, '', location.pathname + location.search);
                        mem.doneHash = mountedHash;
                    }
                    renderBelow();
                    // "Done" is read from its top: where the take panel was scrolled to is not kept.
                    const scroller = below.closest<HTMLElement>('.cap-scroll');
                    if (scroller !== null) scroller.scrollTop = 0;
                    // One of several gifts: the count on the panel's edge says one fewer (`took`). A guarded link's has
                    // no such read: its count is the guard's, which may still count this gift (see `renderBelow`).
                    part?.took?.();
                },
            });
        } else {
            el = qrPanel({ text: encodeLink(link, location.origin), title: t('qr.title.link'), warning: t('link.qr.warn') });
        }
        cache[kind] = enter(el);
        // The capsule lifts and brings this panel into view once it is on the page.
        setTimeout(() => {
            if (el.isConnected) el.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
        }, 0);
        return el;
    }

    /** One of a group: a lost race goes on to another gift (`switch.ts`), and this gift may be the one it goes on to. */
    function takeLinks(g: Group, s: PackageState): Pick<Parameters<typeof takeHomePanel>[0], 'onLost' | 'onSettled' | 'auto'> {
        const a = carry?.auto;
        return {
            onLost: (lost, ask) => lostAt(g, gi, lost, ask, def, tokenOnly(s)),
            onSettled: () => settledAt(g, gi),
            ...(a !== undefined
                ? {
                      auto: {
                          to: a.to,
                          asked: a.asked,
                          live: () => autoLive(g, gi),
                          started: () => autoStarted(g, gi),
                          failed: () => {
                              autoFailed(g, gi);
                              // The form now waits for a press: the story's control is told so.
                              tellStory();
                          },
                      },
                  }
                : {}),
        };
    }

    /** The take button, off until the second after a switch is over (`heldUntil`), then as the tokens allow. */
    function held(b: HTMLButtonElement): HTMLButtonElement {
        const wait = heldUntil - performance.now();
        if (wait > 0)
            setTimeout(() => {
                if (b.isConnected && !disposed) b.disabled = !tokensReady;
            }, wait);
        return b;
    }
    function actions(): HTMLElement {
        const btn = (kind: PanelKind, label: string, cls: string, off: boolean) =>
            h(
                'button',
                {
                    type: 'button',
                    class: 'btn ' + cls,
                    disabled: off,
                    'aria-expanded': String(panel === kind),
                    onclick: () => {
                        setPanel(panel === kind ? null : kind);
                        renderBelow();
                        // The pressed button is drawn again, so the focus would fall to the top of the page. It goes to
                        // the panel's title, not to a field: no keyboard comes up on a phone.
                        if (panel === kind) (below.querySelector('.panel-title[tabindex]') as HTMLElement | null)?.focus({ preventScroll: true });
                    },
                },
                label,
            );
        // One clear way forward. While its panel is open, the trigger steps aside: the panel's own button says the same.
        return h(
            'div',
            { class: 'btn-col actions' },
            panel === 'take' ? null : held(btn('take', t('pkg.take'), 'btn-primary', !tokensReady || performance.now() < heldUntil)),
            // While the QR is on show the same button puts it away, and says so.
            // A guarded link's gift has no link of its own to show: the address bar holds the posted link, which hands
            // a gift to whoever opens it, so the QR's warning (whoever photographs it can take the gift) would be untrue.
            link.guarded !== undefined ? null : panel === 'qr' ? btn('qr', t('link.qr.hide'), 'btn-quiet btn-back', false) : btn('qr', t('pkg.qr'), 'btn-quiet', false),
        );
    }

    /** The sender's words. A stranger's text: `setUserText`. */
    function wishBlock(): HTMLElement | null {
        if (!link.wish) return null;
        const text = h('blockquote', { class: 'wish-text' });
        setUserText(text, link.wish);
        // Words that name money, an address or a site get the scam line right under them. The words are judged as
        // they are shown (`cleanUserText`), so what draws nothing on the screen changes nothing here either.
        const asks = /ecash:|etoken:|https?:|www\.|\bxec\b|usdt|usdc|\bbtc\b|[qp][a-z0-9]{41}|\.(com|net|org|io|cash|xyz|app|vn)\b|chuyển\s*khoản|số\s*tài\s*khoản|\bstk\b|bank|@\w{3,}|\d{9,}/i.test(cleanUserText(link.wish));
        return h('div', { class: 'wish' }, h('h2', { class: 'label wish-title' }, t('pkg.note.title')), text, asks ? h('p', { class: 'warning danger scam' }, t('pkg.empty.scam')) : null);
    }
    /** What stays readable once the gift is gone: the words, and the package's reference. */
    function keepsake(): HTMLElement[] {
        const w = wishBlock();
        const ref = h('p', { class: 'note keepsake-ref' }, `${t('gift.ref.label')} `, explorerRef('address', place.address, shortId(place.address)));
        return w ? [w, ref] : [ref];
    }

    /** Two ways to keep what came with the gift: a file, and this browser (on its own, unless the person switched that off). */
    function keepBox(): HTMLElement | null {
        const rec = mem.receipt;
        if (!rec || mem.whole !== true) return null;
        const said = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
        const name = nameOf(shelfById(rec.wrapper));
        // The wrapper's still picture, made ready before any press: the download itself must not wait. Its scene is
        // fetched for it when it is not here; without it the record carries the words alone.
        let look: KeepsakeLook | null = null;
        void (shelfById(rec.wrapper) !== undefined ? scene(rec.wrapper) : Promise.resolve(undefined))
            .then(kplain => keepsakeLook(kplain ? picked(dressed(kplain, rec.dress), rec.pick ?? 0) : undefined))
            .then(
                l => (look = l),
                () => {},
            );
        const file = h(
            'button',
            {
                type: 'button',
                class: 'btn btn-secondary',
                onclick: () => {
                    said.textContent = t(downloadKeepsake(rec, lang, name, look) ? 'kept.downloaded' : 'kept.download.fail');
                },
            },
            t('kept.download'),
        );
        const here = h(
            'button',
            {
                type: 'button',
                class: 'btn btn-secondary',
                onclick: () => {
                    said.textContent = t(keep(rec) ? 'kept.saved' : 'kept.save.fail');
                    paintKept();
                    if (!undo.hidden) undo.focus();
                },
            },
            t('kept.save'),
        );
        // The way back out of a record, whether it was written by a press or on its own.
        const undo = h(
            'button',
            {
                type: 'button',
                class: 'btn btn-quiet btn-small btn-back',
                onclick: () => {
                    removeKept(rec.ref);
                    paintKept();
                    if (!isKept(rec)) said.textContent = t('keep.undone');
                    if (!here.hidden) here.focus();
                },
            },
            t('keep.undo'),
        );
        const paintKept = (): void => {
            const kept = isKept(rec);
            here.hidden = kept;
            undo.hidden = !kept;
        };
        // One chance for a gift, spent whatever the switch says: a record the person took back out stays out, and
        // a switch turned on later writes nothing behind their back.
        if (mem.autoKept !== true) {
            mem.autoKept = true;
            if (autoKeep()) keep(rec);
        }
        if (isKept(rec)) said.textContent = t('kept.saved');
        paintKept();
        const auto = h('input', { type: 'checkbox', class: 'check-box', checked: autoKeep(), onchange: () => setAutoKeep(auto.checked) }) as HTMLInputElement;
        return h('div', { class: 'stack keep-box' }, h('p', { class: 'label' }, t('kept.title')), h('p', null, t('kept.body')),
            // Said plainly when the words are left out of the record.
            link.wish && rec.wish === undefined ? h('p', { class: 'note' }, t('kept.wish.left')) : null,
            // What was done comes first; the way to undo it follows, quietly.
            said, h('div', { class: 'btn-col' }, file, here, undo), h('label', { class: 'check' }, auto, h('span', null, t('keep.auto'))),
            fold(t('kept.warn.sum'), { id: 'pkg.kept.warn' }, h('p', { class: 'note' }, t('kept.warn'))));
    }

    function renderFunded(s: PackageState): void {
        if (!revealed) {
            below.append(sealedBlock({ label: t('gift.amount.label'), address: place.address, refLabel: t('gift.ref.label'), mark: numberMarks(lang)[1] }));
            // One of several gifts behind the link: said, with how many are left, between the invitation and the slide.
            if (!opened) {
                const won = part?.invite?.() ?? null;
                const head = won === null ? guide('bow', t('pkg.invite')) : guide('check', won, true);
                below.append(h('div', { class: 'invite' }, head, part ? h('div', { class: 'many-head' }, part.lead, (part.bar.live(false), part.bar.el)) : null, openBtn()));
                // Moved into a new box: fitted again to the width it has there. It says the count: the badge steps aside.
                part?.bar.fit();
                part?.bar.count();
                const under = part?.note?.(false);
                if (under) below.append(under);
            } else if (card.handle) below.append(h('div', { class: 'invite' }, h('button', { type: 'button', class: 'btn btn-quiet', onclick: () => {
                // Skipped: the tune is cut, and the reveal's own sound takes over.
                score.stop();
                card.handle?.skip();
            } }, t('common.skip'))));
            return;
        }
        const animate = !revealPlayed;
        if (animate) {
            revealPlayed = true;
            if (opened) {
                tick();
                cue.reveal();
            }
        }
        if (finished) {
            below.append(guide('check', t('pkg.guide.done')));
            if (panel === 'take') below.append(panelEl('take'));
            // A guarded link that hands this person another, now or later: said under what they took home.
            if (part && link.guarded !== undefined && mem.whole === true) below.append(part.more);
            // The gift is home, but what came with it is still here to read: the sender's words and which package it was.
            below.append(...keepsake());
            const kb = keepBox();
            if (kb) below.append(kb);
            return;
        }
        const gift = h('div', { class: 'gift' });
        // Not the gift that was on screen a moment ago: said, with what this one holds.
        if (carry?.notice === true || carry?.auto !== undefined)
            gift.append(h('p', { class: 'strong swap-note', role: 'status' }, h('span', { class: 'swap-chip', 'aria-hidden': 'true' }, '⇄'), h('span', null, t('pkg.many.switched', { amount: formatXec(s.xecSats, lang) }))));
        // A gift that is a token: the package holds only the least XEC, there to pay the way home. Then the
        // token leads and the XEC is the small print. Read from the chain alone; the link says nothing of it.
        const lead = s.hasToken && s.xecSats <= FLOOR_SATS ? (tokensReady ? tokens.find(tk => tk.tokenId === chosen() && tk.origin === 'giver') : null) : undefined;
        const amt =
            lead === undefined
                ? amountBlock({ text: formatXec(s.xecSats, lang), label: t('gift.amount.label'), address: place.address, refLabel: t('gift.ref.label'), reveal: animate })
                : amountBlock({ text: formatXec(s.xecSats, lang), label: t('gift.amount.fee'), address: place.address, refLabel: t('gift.ref.label'), size: 'small' });
        gift.append(amt);
        // An XEC amount says in one line what XEC is (a token gift's small XEC is only its fee: no line there).
        if (lead === undefined) aboutXec(amt);
        // (a) Another gift took the place of the one on screen: its figure counts from the one that was there. Once
        // per screen; drawn again during it (a read, the tokens), it carries on from where it was.
        if (carry?.notice === true && carry.from !== undefined && lead === undefined) {
            // The first drawing starts at the very figure that was there; a later one carries on from the time gone by.
            const elapsed = swapAt === undefined ? 0 : performance.now() - swapAt;
            swapAt ??= performance.now();
            swapAmount(amt, carry.from, s.xecSats, v => formatXec(v, lang), elapsed);
        }
        if (!s.allFinal) gift.append(h('p', { class: 'note unfinal' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), h('span', null, t('pkg.unfinal'))));
        if (s.hasToken && !tokensReady) gift.append(h('p', { class: 'note token' }, t('pkg.tok.loading')));
        else if (s.hasToken) {
            const id = chosen();
            const mine = tokens.find(tk => tk.tokenId === id);
            if (mine) {
                const card = tokenCard(mine, metas.get(mine.tokenId), lead != null);
                if (lead) gift.insertBefore(card, amt);
                else gift.append(card);
            }
            const others = otherTokens({
                tokens,
                metas,
                picked: id,
                locked,
                onPick: next => {
                    if (locked) return;
                    pick = next;
                    resetTakeChoice(place.address);
                    cache = {};
                    renderBelow();
                },
            });
            if (others) gift.append(others);
            if (tokensUnread) {
                gift.append(
                    h('p', { class: 'warning' }, t('pkg.tok.unread')),
                    h(
                        'button',
                        {
                            type: 'button',
                            class: 'btn btn-secondary btn-small',
                            disabled: locked,
                            onclick: () => {
                                if (locked || !state) return;
                                tokensReady = false;
                                renderBelow();
                                void loadTokens(state, tokenSig);
                            },
                        },
                        t('common.retry'),
                    ),
                );
            }
            // A token of a kind this page does not move (or a right to mint more): it stays where it is.
            if (holdings(s.coins).reduce((n, x) => n + x.coins, 0) < s.coins.filter(c => c.token).length) gift.append(h('p', { class: 'note token' }, t('pkg.token')));
        }
        // Said before any button: what will arrive, and what the network takes. Read from a sweep that is never sent.
        // Only where it is the whole story: not while a take is under way, not when the token changes what
        // the figure means, not when one round cannot carry everything.
        if (!locked && (!s.hasToken || tokensReady) && s.coins.length <= MAX_SWEEP_INPUTS) {
            const want = chosen();
            const sig = `${lastSig}|${want}`;
            if (netFor !== sig) {
                netFor = sig;
                net = previewSweep(key, place, s, PREVIEW_TO, want);
            }
            if (net && !('code' in net) && net.fused !== true && net.tokenLeft !== true)
                gift.append(h('p', { class: 'note net' }, t('pkg.net', { net: formatXec(net.sentSats, lang), fee: formatXec(net.feeSats, lang) })));
        }
        const w = wishBlock();
        if (w) gift.append(w);
        gift.append(h('p', { class: 'warning danger recovery' }, t('pkg.recovery')));
        below.append(gift);
        // Until the tokens are read, nothing that moves the gift is on screen: a panel built now would
        // carry no token and leave the giver's behind.
        if (s.hasToken && !tokensReady) return;
        const rest: HTMLElement[] = [];
        // A new re-key link, once it exists, stays on screen until the person leaves.
        const shown: PanelKind[] = [];
        if (panel) shown.push(panel);
        if (locked) {
            if (takeHolds(place.address) && !shown.includes('take')) shown.unshift('take');
            for (const k of shown) if (k !== 'qr') below.append(panelEl(k));
            return;
        }
        // One clear way forward needs no caption.
        rest.push(h('div', { class: 'next' }, actions()));
        for (const k of shown) rest.push(panelEl(k));
        rest.push(h('div', { class: 'fine' }, part?.note?.(true) ?? null, h('p', { class: 'note' }, t(link.guarded !== undefined ? 'gd.temp' : 'pkg.temp')), h('p', { class: 'note' }, t('pkg.notpaid'))));
        if (animate) {
            rest.forEach((el, i) => enter(el, 120 + i * 60));
            // The amount block plays its own moment; what follows it fades up.
            [...gift.children].slice(1).forEach((el, i) => enter(el as HTMLElement, 80 + i * 50));
        }
        below.append(...rest);
    }

    function syncLook(): void {
        // Only beside a gift that is open: an empty or taken package carries no control at all.
        const look = !loading && !!state && state.kind === 'funded' && revealed;
        if (look && lookHost && !lookBtn.isConnected) lookHost.append(lookBtn);
        else if (!look && lookBtn.isConnected) {
            capOf(lookHost)?.dispatchEvent(new CustomEvent('cap:low', { detail: { on: false } }));
            lookBtn.remove();
        }
        // Beside a gift that is open, the capsule rests where it leaves the gift's middle in view (`cap:clear`).
        const cap = capOf(lookHost);
        if (cap && look !== clearing) {
            clearing = look;
            cap.dispatchEvent(new CustomEvent('cap:clear', { detail: { art: look ? plateEl : null } }));
        }
    }

    /**
     * The safety net of a timed gift found empty: each key's plain address is read until it answers, then never again
     * (nor any once one is found funded). Asked when the empty state is drawn and on every read that finds it empty;
     * a slow `beat`, after `NET_FAST` reads that missed one, every 4th time only (a press, a return, news: always).
     */
    function askNet(beat = false): void {
        if (link.opensAt === undefined || disposed || parked || state?.kind !== 'empty' || netLeft.length === 0 || netAsking) return;
        if (beat && openMiss >= NET_FAST && ++netSkip % 4 !== 0) return;
        const asked = netLeft;
        const places = asked.map(i => plainPlace(netKeys[i]!));
        netAsking = true;
        void readParts(ctx.chain, places).then(found => {
            netAsking = false;
            const j = found.findIndex(s => s?.kind === 'funded');
            netLeft = j >= 0 ? [] : asked.filter((_, n) => found[n] === null);
            if (netLeft.length > 0) openMiss++;
            if (disposed || j < 0) return;
            const there = netKeys[asked[j]!]!;
            const open = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => {
                leave();
                destroyCapsules();
                clear(root);
                onward = entitledPackage(root, ctx, plainLinkOf(link), there);
            } }, t('pkg.open'));
            netBox.replaceChildren(h('p', { class: 'strong' }, t('pkg.timed.plain')), h('div', null, open));
        });
    }

    /** The lines under the gift, drawn again; the story's control is told first. */
    function renderBelow(): void {
        tellStory();
        drawBelow();
        storyLand(below, part?.held);
    }
    /** What the story's control is told each time the screen draws: what this screen knows of its gift. */
    function tellStory(): void {
        storyAllow({
            kind: kindOf(link),
            addr: place.address,
            state: loading ? 'loading' : state === null ? 'unread' : state.kind,
            opened,
            revealed,
            finished,
            whole: mem.whole === true,
            tookHere: takenHere(place.address) !== null,
            locked: locked || (!finished && takeHolds(place.address)) || (grp !== undefined && switching(grp)),
            autoTake: carry?.auto !== undefined && grp !== undefined && autoLive(grp, gi),
            final: state?.allFinal !== false,
            token: state?.hasToken === true,
            named: link.wrapper ?? '',
            drawn: def?.id ?? '',
            ...(mem.doneHash !== undefined ? { doneHash: mem.doneHash } : {}),
        });
    }

    function drawBelow(): void {
        // A slide torn down mid-drag never hears the thumb leave: stop its note here.
        cue.scrubEnd();
        clear(below);
        // The status bar is off the panel now: its small count on the panel's edge may show (put back below, it goes).
        part?.bar.count();
        // A guarded link's gift taken home: the guard may still count it as left, so its count is not shown here.
        if (finished && link.guarded !== undefined) part?.bar.badge.remove();
        syncLook();
        // An empty or taken package: the wrapper steps back, dimmed by the frame around the stage.
        plateEl.classList.toggle('plate--dim', !loading && !!state && state.kind !== 'funded' && !locked && !finished);
        if (disposed) return;
        if (loading) {
            below.append(h('p', { class: 'loading' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), h('span', null, t('pkg.loading'))));
            return;
        }
        if (!state) {
            below.append(
                h('p', { class: 'warning' }, t('pkg.neterr')),
                h('div', null, h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => { loading = true; renderBelow(); void load(true); } }, t('common.retry'))),
            );
            return;
        }
        if (state.kind === 'empty') {
            below.append(
                h('p', { class: 'state-title' }, t('pkg.empty')),
                h('p', { class: 'state-next' }, t('pkg.empty.next')),
                // The giver may be funding it this minute: a press looks again, without a reload of the page.
                h('div', null, h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => { loading = true; renderBelow(); void load(true); part?.check(); } }, t('take.check'))),
                h('p', { class: 'warning danger scam' }, t('pkg.empty.scam')),
            );
            if (state.hasToken) below.append(h('p', { class: 'note token' }, t('pkg.token')));
            // The safety net, also once the time has come: a timed gift that is not at its lock's address may have
            // been funded at the plain address of the same key (`askNet`). Said plainly; opened like any gift.
            if (link.opensAt !== undefined) {
                below.append(netBox);
                askNet();
            }
        } else if (state.kind === 'taken') {
            // Losing a race is said where the page knows it. This tab pressed take-home and another transaction won:
            // someone else took it first. This tab saw the gift there and then saw it gone without a press here: it
            // has just been taken from somewhere else (which may be the reader's own other device, so not "by
            // someone else"). Found already gone when the page loaded: the plain heading, as ever. Kept in this
            // tab's memory only, so a reload is the plain case. (Of a shared link found with every gift gone, it
            // says that.)
            const how = wentToEntered(place.address) ? 'take.mine' : part?.none() ? 'pkg.many.none' : takeLost(place.address) ? 'pkg.taken.lost' : mem.seen === true && !mem.finished ? 'pkg.taken.elsewhere' : 'pkg.taken';
            below.append(h('p', { class: 'state-title' }, t(how)), h('p', { class: 'state-next' }, t('pkg.taken.next')));
            // Other gifts were tried for the same address after the race was lost, and were all taken first too.
            const tried = lostTries(place.address);
            if (tried > 0) below.append(h('p', { class: 'note' }, t('take.lost.tried', { n: tried })));
            // One of several gifts behind a link without a question: how many are left, and the slide that opens the
            // next while there is one. The next one is opened and shown: nothing is taken without a press.
            if (part) {
                below.append((part.bar.live(false), part.bar.el), part.more);
                part.bar.fit();
                part.bar.count();
            }
            // One link with several gifts: this one went to someone quicker, another may be left for the same answer.
            else if (link.many === true)
                below.append(h('p', { class: 'strong' }, t('pkg.many.again')), h('div', null, h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => location.reload() }, t('pkg.many.retry'))));
            if (state.takenAt) below.append(h('p', { class: 'note' }, t('pkg.taken.at', { time: fmtTime(state.takenAt) })));
            // The words came in the link, not in the package: they can still be read after the gift has gone.
            below.append(...keepsake());
            // A token with no XEC beside it cannot move. No payment control here, ever: "pay a little to
            // unlock your prize" is exactly what a scam looks like.
            if (state.hasToken) below.append(h('p', { class: 'note token' }, t('pkg.token.stuck')), h('p', { class: 'warning danger scam' }, t('pkg.token.stuck.scam')));
            // Always: a link to an emptied package, with words asking for money, is a known trick.
            below.append(h('p', { class: 'warning danger scam' }, t('pkg.empty.scam')));
        } else renderFunded(state);
    }

    function apply(s: PackageState): void {
        // What the screen stands on, whatever it does with it next (a gift seen gone may be held while the link decides).
        if (turn) turn.now = s;
        if (grp !== undefined && autoWait) {
            autoWait = false;
            // The gift the chain moved to was taken between its look and this read: the chain goes on, and this screen
            // shows nothing meanwhile (the next gift, or this one said lost, takes its place).
            if (s.kind !== 'funded' && autoLive(grp, gi)) {
                parked = true;
                goneAtMount(grp, gi);
                return;
            }
        }
        if (parked) return;
        // (a) Seen there, now gone, and nothing pressed for it here: another gift of the link takes its place.
        if (s.kind === 'taken' && grp !== undefined && !peeked && mem.seen === true && !finished && !frozen && carry?.auto === undefined && !switching(grp) && !pressedHere(place.address)) {
            peeked = true;
            frozen = true;
            const now = (): Carry => ({
                ...(def !== undefined ? { def } : {}),
                opened,
                take: panel === 'take',
                draft: takeDraft(place.address),
                // The amount was on screen: the next one's is said with the switch.
                notice: revealed && state?.kind === 'funded',
                // The figure that was on screen, for the new one to count from.
                ...(revealed && state?.kind === 'funded' ? { from: state.xecSats } : {}),
            });
            void seenTaken(grp, gi, now).then(r => {
                if (disposed || r === 'moved') return;
                // A press made meanwhile holds the screen: its own answer says what became of the gift.
                // (None left: a link without a question says so of all its gifts, `GroupView.none`. A riddle's answer never
                // does: other people's answers may still have theirs.)
                frozen = locked;
                if (locked) return;
                apply(s);
            });
            return;
        }
        const tsig = s.kind === 'funded' ? s.coins.filter(c => c.token).map(c => `${c.txid}:${c.outIdx}:${c.final}`).sort().join(',') : '';
        const sig = `${s.kind}|${s.xecSats}|${s.allFinal}|${s.hasToken}|${tsig}`;
        const changed = sig !== lastSig;
        lastSig = sig;
        state = s;
        // A look pressed for ("check") drew "reading": the same answer draws the state again (a funded one is drawn
        // only when it changed, so that nothing typed in an open panel is lost).
        const was = loading && s.kind !== 'funded';
        loading = false;
        if (tsig !== tokenSig) {
            tokenSig = tsig;
            if (tsig === '') {
                tokens = [];
                tokensReady = true;
            } else {
                tokensReady = false;
                void loadTokens(s, tsig);
            }
        }
        if (s.kind === 'funded') {
            mem.lastFunded = s;
            mem.seen = true;
        }
        if (changed) cache = {};
        if (s.kind === 'taken') {
            try {
                card.handle?.seek(Infinity);
            } catch {
                /* the stage is optional */
            }
        }
        syncOverlay();
        part?.onState(s.kind, s);
        if (firstApply) {
            firstApply = false;
            if (import.meta.env.DEV && ctx.demo) demoStart(ctx.demo.params);
            else if (opened && s.kind === 'funded') card.handle?.seek(Infinity);
        }
        if (changed || was) renderBelow();
        // Slid to from a gift of the same link that was gone: this one opens as its own slide would open it.
        if (s.kind === 'funded' && !opened && part?.opens()) tapToOpen();
        if (s.kind === 'funded') turn?.funded?.(s);
    }

    /** Development stills: `&still=<ms>` and `&panel=take|qr`. */
    function demoStart(params: URLSearchParams): void {
        const still = params.get('still');
        const p = params.get('panel');
        if (state?.kind !== 'funded') return;
        if (p === 'take' || p === 'qr') {
            opened = true;
            openedFor = place.address;
            revealed = true;
            setPanel(p);
            card.handle?.seek(Infinity);
            syncOverlay();
        } else if (still !== null && still !== '') {
            const ms = Number(still);
            if (!Number.isNaN(ms)) {
                if (ms > 0) {
                    opened = true;
                    syncOverlay();
                }
                try {
                    card.handle?.seek(ms);
                } catch {
                    /* the stage is optional */
                }
                if (ms >= (def?.revealAt ?? 1)) revealed = true;
            }
        }
    }

    async function load(silent: boolean, beat = false): Promise<void> {
        const mine = ++seq;
        if (!silent) {
            loading = true;
            renderBelow();
        }
        if (turn) turn.reading++;
        try {
            let s = await ctx.chain.read(place.address);
            // "Empty" or "taken" on one node's word is not shown: someone might throw away a link that is still
            // good. When the answer is that, and it is news, the nodes are asked together.
            if (s.kind !== 'funded' && state?.kind !== s.kind && ctx.chain.readChecked) {
                try {
                    s = await ctx.chain.readChecked(place.address);
                } catch {
                    /* no agreement to be had: the one answer there is */
                }
            }
            if (disposed || mine !== seq || (frozen && state)) return;
            apply(s);
            askNet(beat);
        } catch {
            if (disposed || mine !== seq || (frozen && state)) return;
            if (!state || loading) {
                loading = false;
                renderBelow();
            }
        } finally {
            if (turn) turn.reading--;
        }
    }

    let unwatch: () => void = () => {};
    try {
        unwatch = ctx.chain.watch(place.address, beat => {
            if (!frozen) void load(true, beat === true);
        });
    } catch {
        /* no live updates: the first read still shows the state */
    }

    // ---- Look at the wrapper: on a phone the card takes most of the screen once the gift is open, and the wrapper
    //      stands small above it. One press steps the card down to a strip, and the wrapper grows; another brings it back.
    const section = h('section', { class: 'screen screen-package' }, layout({ kind: 'package', plate: plateEl, body: [below] }));
    lookHost = section;
    syncLook();
    const capEl = section.querySelector('.capsule');
    // A gift of a shared link: how many are left, small on the panel's top edge, where the bar is not there to say it.
    // First in the capsule, so a screen reader reaches it before the card (it stands over the panel, absolute).
    if (part) capEl?.prepend(part.bar.badge);
    lookBtn.addEventListener('click', () => {
        part?.hold();
        if (turn) turn.began = true;
        if (!capEl) return;
        const on = lookBtn.getAttribute('aria-pressed') !== 'true';
        const funded = state?.kind === 'funded';
        const take = funded ? [...below.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === t('pkg.take') && !b.disabled) : undefined;
        capEl.dispatchEvent(
            new CustomEvent('cap:low', {
                detail: {
                    on,
                    text: funded && state ? `${formatXec(state.xecSats, getLang())} XEC` : '',
                    ...(take ? { label: t('pkg.take'), run: () => [...below.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === t('pkg.take'))?.click() } : {}),
                },
            }),
        );
    });
    section.addEventListener('cap:lowchange', e => {
        const on = (e as CustomEvent<{ on: boolean }>).detail?.on === true;
        lookBtn.setAttribute('aria-pressed', String(on));
        lookBtn.setAttribute('aria-label', t(on ? 'pkg.look.back' : 'pkg.look'));
    });
    root.append(section);
    if (state && opened) {
        // Back from a remount while an operation holds the screen: the wrapper stays open.
        firstApply = false;
        try {
            card.handle?.seek(Infinity);
        } catch {
            /* the stage is optional */
        }
    }
    renderBelow();
    // Drawn again in another wrapper over a gift already shown funded: what was shown stands, and is read again quietly a
    // moment later. The screen it replaced may have had a read owed (news held back by the watch's throttle, or its
    // follow-ups), which went with its watch; the new watch's socket may miss news while it opens. Not at once: a node a
    // step behind could still say "empty" just after the funding.
    let reread: ReturnType<typeof setTimeout> | undefined;
    if (turn?.seed !== undefined) {
        apply(turn.seed);
        reread = setTimeout(() => void load(true), SEED_REREAD_MS);
    } else void load(true);
    function leave(): void {
        storyLeave();
        disposed = true;
        // The receivers' board opened from this screen (a riddle's answer has no shared page to close it) goes with it.
        if (grp !== undefined) closeBoardFor(grp);
        if (reread !== undefined) clearTimeout(reread);
        cue.scrubEnd();
        score.stop();
        unwatch();
        card.destroy();
    }
    return () => (onward ? onward() : leave());
}
