import { shortId } from '../amount';
import { aroundOf, fmtWhen } from '../timedText';
import { explorerRef } from '../explorer';
import { rich } from '../ecash';
import { anyBigKept, downloadKeepsake, forgetSent, forgetSentMany, keptRef, keptTokenText, keptWhen, loadKept, loadSent, partOf, removeKept } from '../kept';
import type { Sent } from '../kept';
import type { BigSent } from '../bigSent';
import type { CardOfLink } from '../sentTakeAll';
import { keepsakeLook } from '../keepsakeArt';
import type { KeepsakeLook } from '../keepsakeArt';
import { isHoliday, offerOf, inLang, OPEN_STORY, STORY_CTA, storyOf } from '../../wrappers/meta';
import { SHELF as WRAPPERS, shelfById as wrapperById, type ShelfDef } from '../../wrappers/shelf';
import { fullWrapper, need, scene, sceneIfHere } from '../../wrappers/scenes';
import { picked } from '../../wrappers/picks';
import { doorUrl, thumbUrl } from '../../wrappers/artUrl';
import { formatXec } from '../../core/money';
import { tokenOnly } from '../../core/limits';
import type { PackageState, TxDetail } from '../../core';
import type { GiftTakes } from '../../core/receivers';
import type { BoardControl } from '../sentBoard';
import { readQueue } from '../readQueue';
import type { Lane, QueueOptions } from '../readQueue';
import { h, svg } from '../dom';
import { newerParts, offerReload } from '../staleBuild';
import type { Dispose } from '../dom';
import type { Ctx } from '../ctx';
import { getLang, t } from '../../i18n';
import type { Key } from '../../i18n';
import { stageCard, type StageCard } from '../stageCard';
import { makeCapsule } from '../capsule';
import { applyTheme, themeTokens } from '../theme';
import { setAmbient } from '../ambient';
import { setUserText } from '../text';
import { fold } from '../layout';
import { netMost, parseRule, safeAfterStop, stopAtOf } from '../../core/guard/rule';
import { capFirst, fmtDay, ruleShort } from '../guardWords';
import { isFav, loadFavs, toggleFav } from '../fav';
import { ribbon } from '../ribbon';
import { cue, score } from '../sound';
import { DEFAULT_CREDIT } from '../plate';
import { chooseWrapper, chosenWrapper } from '../draft';
import { bookMark, closeStory, watchStory } from '../storyEntry';

type View = 'shelf' | 'how' | 'about' | 'workshop' | 'market' | 'kept' | 'sent' | 'support';

/**
 * What the shop remembers for the visit, in memory only: the wrapper being
 * tried on (none at first: the whole shelf is in view) and the page of the
 * capsule that is open.
 */
/** Cards on one page of the lists of gifts received and sent. */
export const PAGE_ROWS = 6;
/** The rows of gifts made together shown at first, and added at each press of "show more". */
export const SENT_GROUP_STEP = 9;
/** Out of sight for this long, what the list of gifts sent read from the chain is asked for again. */
const SENT_STALE_MS = 10_000;
/** How many of the sent list's questions to the chain are under way at once: a page of batches is up to fifty-four. */
const SENT_READS_AT_ONCE = 3;
/** A read called off because the card that asked for it is gone: never a failure of the gift itself. */
class CardGone extends Error {
    override readonly name = 'CardGone';
}

let worn: string | null = null;
let view: View = 'shelf';
/** The page in view of each list: kept across a change of language, like the view itself. */
const listPage = { kept: 0, sent: 0 };

/**
 * What "Gifts sent" read from the chain, kept for as long as the page is loaded: a list drawn anew, a change of
 * language (the shop is drawn anew) or the view left and come back to asks none of it again for the summary of every
 * batch. The cards' reads write it as well as the summary's; a read that failed never takes the place of what was read
 * before it. Nothing of it is stored: a reload starts it empty. A gift forgotten is taken out of it.
 */
export interface SentSnap {
    /** Each gift's state, by address, as last read. */
    readonly states: Map<string, PackageState>;
    /** Where each taken gift went, as its history said. */
    readonly takes: Map<string, GiftTakes>;
    /** The input scripts of each funding transaction read, by txid. */
    readonly fundings: Map<string, ReadonlySet<string>>;
    /** What could not be read at the last ask (addresses; a funding as `f:<txid>`, a history as `p:<address>`): asked again only on a press. */
    readonly failed: Set<string>;
    /** When the summary's last reading ended, ms. */
    readAt: number | null;
    /** How many of the newest gifts the summary reads: none until it first did, once in the page's life. */
    window: number;
}
const snap: SentSnap = { states: new Map(), takes: new Map(), fundings: new Map(), failed: new Set(), readAt: null, window: 0 };
/** A state read: kept, and what was found of the gift's takes let go when the gift is no longer as it was. */
function keepState(address: string, st: PackageState): void {
    const was = snap.states.get(address);
    if (was !== undefined && (was.kind !== st.kind || was.takenAt !== st.takenAt)) snap.takes.delete(address);
    snap.states.set(address, st);
    snap.failed.delete(address);
}
/** How often each gift was forgotten in the page's life: a read begun before the last time keeps nothing of it. */
const forgets = new Map<string, number>();
/** A gift forgotten: nothing of it is kept, nor of a read of it still under way. */
function forgetSnap(address: string): void {
    forgets.set(address, (forgets.get(address) ?? 0) + 1);
    snap.states.delete(address);
    snap.takes.delete(address);
    snap.failed.delete(address);
    snap.failed.delete(`p:${address}`);
}

/**
 * The gifts of a batch, guarded when every one of them this browser remembers carries its rule (`Sent.rule`): the most of
 * them one network can be handed (`netMost`). Undefined for any other batch.
 */
function mostOf(ks: readonly Sent[]): number | undefined {
    const rule = ks.every(k => k.rule !== undefined) ? parseRule(ks[0]!.rule!) : null;
    return rule === null ? undefined : netMost(rule, partOf(ks[0]!.part)?.n ?? ks.length);
}

/** For tests: what "Gifts sent" read and keeps. */
export const sentSnapForTests = (): SentSnap => snap;

/** For tests. */
export function resetHome(): void {
    worn = null;
    view = 'shelf';
    listPage.kept = 0;
    listPage.sent = 0;
    snap.states.clear();
    snap.takes.clear();
    snap.fundings.clear();
    snap.failed.clear();
    snap.readAt = null;
    snap.window = 0;
    forgets.clear();
}

interface Door {
    /** What the shelf knows of the wrapper. Its scene is fetched (`fullWrapper`) only when the door is worn. */
    readonly def: ShelfDef;
    readonly el: HTMLElement;
    readonly art: HTMLElement;
    readonly btn: HTMLButtonElement;
    card: StageCard;
    /** The door's scene is mounted. A door far along the shelf has none: twenty-four scenes at once is more than a phone should run. */
    live: boolean;
    /** The door is meant to carry its scene (it is worn): set at once, the scene follows when its definition is here. */
    want: boolean;
    /** Counts the asks for a scene, so that only the last one mounts it. */
    asked: number;
}

/**
 * The shop window. Every wrapper is a door — a tall slice of its living
 * scene. Touch a door and it opens wide, the others step back to slivers,
 * and the whole page puts that wrapper on: the capsule, the islands, the
 * type, the sounds. The capsule under them is the counter: what the wrapper
 * is, what it costs, and the one button that wraps a gift in it — or, on its
 * other pages, how the thing works, what it is, the workshop, and how
 * wrappers will be bought.
 */
/** A wrapper's name in the page's language, or nothing when there is no such wrapper. */
const nameOf = (def: { readonly name: Readonly<Record<'vi' | 'en', string>> } | undefined): string => (def ? inLang(def.name, getLang()) : '');
/** Anything on "Gifts sent": a gift's record, or a big link's one record. */
const anySent = (): boolean => loadSent().length > 0 || anyBigKept();
/** The giver's file that reads a big link's record (`bigSent.ts`): fetched the first time "Gifts sent" has one to show. */
let bigKept: typeof import('../bigSent') | null = null;
/** The support page's file (`support.ts`): fetched the first time its page is opened, never with the shop. */
let supportFile: typeof import('../support') | null = null;

export function mountHome(root: HTMLElement, ctx: Ctx): Dispose {
    const lang = getLang();
    if (worn !== null && !wrapperById(worn)) worn = null;
    // Development stills: `?demo&wear=<id>&view=how|about|workshop|market|support`.
    if (import.meta.env.DEV && ctx.demo) {
        const w = ctx.demo.params.get('wear');
        const v = ctx.demo.params.get('view');
        if (w && wrapperById(w)) worn = w;
        if (v === 'how' || v === 'about' || v === 'workshop' || v === 'market' || v === 'support') view = v;
    }
    let previewing = false;
    /** The "watch it open" button on the counter, while it is in view: shown once the worn door's scene is mounted. */
    let playBtn: HTMLButtonElement | null = null;
    let disposed = false;
    /** The presses on "What is eCash?" whose files could not be fetched, while this page is up. */
    let storyFails = 0;
    let storyNote: ReturnType<typeof setTimeout> | undefined;
    /** The note of a failed fetch beside the worn wrapper's story button. */
    let watchNote: ReturnType<typeof setTimeout> | undefined;
    /**
     * The boxes of the way back on "Gifts sent", by their fold's key, for as long as this page is up: a list drawn
     * again (a page come back to after a while, a forgotten card, a record that arrived) puts the same box back, with
     * what was pasted, read and taken in it, instead of an empty one. A box whose card is not drawn is let go.
     */
    const takeBoxes = new Map<string, { readonly host: HTMLElement; readonly lang: string; readonly id: string; asked: boolean }>();
    let boxIds = 0;
    const boxesUsed = new Set<string>();
    /** The box at the top of "Gifts sent" is wanted open: its door on the shop was pressed. */
    let pasteOpen = false;
    /** The price on a door and on the counter: what the shelf says the wrapper costs to send with. */
    const price = (def: ShelfDef): string => {
        const offer = offerOf(def);
        return offer.kind === 'free' ? t('home.price.free') : `${formatXec(offer.sats, lang)} XEC`;
    };

    // ---- Favourites: a heart on the wrapper that is worn, and a filter that leaves only the hearts on the shelf ----
    const heart = (): SVGElement =>
        svg('svg', { viewBox: '0 0 24 24', width: 18, height: 18, class: 'heart', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M12 20.4s-7.6-4.7-7.6-10.1A4.3 4.3 0 0 1 12 7.5a4.3 4.3 0 0 1 7.6 2.8c0 5.4-7.6 10.1-7.6 10.1z' }));
    /**
     * What the shelf is narrowed to. Each part narrows on its own: hearts only, holiday wrappers only, and free
     * or paid. Not kept anywhere: a fresh visit shows everything.
     */
    type Price = 'all' | 'free' | 'paid';
    interface Narrow {
        readonly fav: boolean;
        readonly holiday: boolean;
        readonly price: Price;
    }
    let narrow: Narrow = { fav: false, holiday: false, price: 'all' };
    const narrowed = (f: Narrow = narrow): boolean => f.fav || f.holiday || f.price !== 'all';
    const fits = (def: ShelfDef, f: Narrow, favs: ReadonlySet<string>): boolean =>
        (!f.fav || favs.has(def.id)) && (!f.holiday || isHoliday(def)) && (f.price === 'all' || (offerOf(def).kind === 'free') === (f.price === 'free'));
    const countOf = (f: Narrow, favs: ReadonlySet<string> = new Set(loadFavs())): number => WRAPPERS.filter(def => fits(def, f, favs)).length;

    // ---- The doors ----
    // A door at rest is a small picture of its wrapper, closed (public/thumbs, drawn by scripts/og-cards.mjs): one
    // image, fetched when it nears the view. Only the door that is worn carries the live scene. A shelf of live
    // scenes is more than a phone's browser will hold.
    // A door is a narrow window onto the scene, so its picture is the middle of the still, cut out and sharper
    // (`doorUrl`). When few doors are on the shelf they grow wider than that cut: then the whole still is used.
    let roomy = false;
    const dressStill = (img: HTMLElement, def: ShelfDef): void => {
        img.className = roomy ? 'door-still' : 'door-still door-still--cut';
        img.setAttribute('src', roomy ? thumbUrl(def.id) : doorUrl(def.id));
    };
    const still = (def: ShelfDef): StageCard => {
        const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
        dressStill(img, def);
        return { el: h('div', { class: 'stage-card' }, img), handle: null, overlay: h('div', null), destroy() {} };
    };
    const doors: Door[] = WRAPPERS.map(def => {
        const card = still(def);
        const art = h('div', { class: 'door-art' }, card.el);
        art.style.setProperty('--ar', String(def.size[0] / def.size[1]));
        const name = h('span', { class: 'door-name' });
        setUserText(name, inLang(def.name, lang));
        // A wrapper that carries a story wears an open book beside its name. The tag is hidden from screen readers: the
        // door's button is described by the mark's words instead.
        const tagMark = storyOf(def) !== undefined ? bookMark('door-story', t('story.tag')) : null;
        if (tagMark) tagMark.id = `door-story-${def.id}`;
        const tag = h('div', { class: 'door-tag', 'aria-hidden': 'true' }, tagMark ? h('span', { class: 'door-named' }, name, tagMark) : name, offerOf(def).kind === 'free' ? null : h('span', { class: 'door-price' }, price(def)), h('span', { class: 'door-heart' }, heart()));
        // Only a wrapper with a price carries a tag: "free" on every other door was noise.
        // A name with a very long word is set a little smaller, so that the word is not broken in two.
        if (inLang(def.name, lang).split(/[\s-]+/).some(word => [...word].length >= 11)) tag.dataset.long = 'yes';
        const btn = h('button', {
            type: 'button',
            class: 'door-btn',
            'aria-pressed': 'false',
            'aria-label': t('home.door.try', { name: inLang(def.name, lang) }),
            'aria-describedby': tagMark ? tagMark.id : null,
            onclick: () => wear(def.id),
        });
        const el = h('div', { class: 'door', 'data-id': def.id }, art, tag, btn);
        // A door carries its own theme, so its tag is a small piece of that world whatever the page wears.
        applyTheme(def, el);
        el.style.setProperty('--door-bg', def.backdrop);
        return { def, el, art, btn, card, live: false, want: false, asked: 0 };
    });
    // The last door is not a wrapper: it stands for the ones that are not here yet.
    const soon = h(
        'button',
        {
            type: 'button',
            class: 'door door--soon',
            onclick: () => {
                view = 'workshop';
                renderBody();
            },
        },
        h('span', { class: 'door-plus', 'aria-hidden': 'true' }, '+'),
        h('span', { class: 'door-soon-name' }, t('home.soon.door')),
        h('span', { class: 'door-soon-tag' }, t('home.soon')),
    );
    const doorsEl = h('div', { class: 'doors', role: 'group', 'aria-label': t('home.shelf.label') }, ...doors.map(d => d.el), soon);

    // ---- Walking the shelf without a finger: two arrows at its ends (shown where there is a pointer that hovers),
    //      and the left and right keys while a door has the focus. ----
    const calmScroll = (): ScrollBehavior => (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
    const walk = (dir: -1 | 1): void => {
        if (typeof doorsEl.scrollBy === 'function') doorsEl.scrollBy({ left: dir * Math.max(240, doorsEl.clientWidth * 0.7), behavior: calmScroll() });
    };
    const arrow = (dir: -1 | 1): HTMLButtonElement =>
        h('button', { type: 'button', class: `shelf-arrow shelf-arrow--${dir < 0 ? 'prev' : 'next'}`, 'aria-label': t(dir < 0 ? 'home.shelf.prev' : 'home.shelf.next'), onclick: () => walk(dir) }, h('span', { class: 'shelf-chevron', 'aria-hidden': 'true' }));
    const prev = arrow(-1), next = arrow(1);
    /** An arrow is offered only when there is more shelf that way. */
    const ends = (): void => {
        const max = doorsEl.scrollWidth - doorsEl.clientWidth;
        prev.hidden = doorsEl.scrollLeft <= 4;
        next.hidden = max <= 4 || doorsEl.scrollLeft >= max - 4;
    };
    doorsEl.addEventListener('scroll', ends, { passive: true });
    doorsEl.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        // Only the doors that are on the shelf now: a filter takes some off.
        const inView = doors.filter(d => !d.el.hidden);
        const at = inView.findIndex(d => d.btn === document.activeElement);
        if (at < 0) return;
        const to = inView[at + (e.key === 'ArrowRight' ? 1 : -1)];
        if (!to) return;
        e.preventDefault();
        to.btn.focus({ preventScroll: true });
        if (typeof to.el.scrollIntoView === 'function') to.el.scrollIntoView({ behavior: calmScroll(), inline: 'center', block: 'nearest' });
    });

    /**
     * Give a door its live scene (again, when it already has one). Each wrapper's scene is fetched on its own the first
     * time it is needed; until it is here the door keeps its picture. Asked again before it arrives, it is mounted
     * once. The scenes of the doors on either side are fetched too, so that the next door worn is live at once.
     */
    function remount(d: Door): void {
        d.want = true;
        const ask = ++d.asked;
        const at = doors.indexOf(d);
        void need([doors[at - 1], doors[at + 1]].flatMap(n => (n ? [n.def.id] : [])));
        void fullWrapper(d.def.id).then(full => {
            if (disposed || !d.want || ask !== d.asked || full === undefined) return;
            d.card.destroy();
            d.card = stageCard(full);
            d.live = true;
            d.art.replaceChildren(d.card.el);
            // The scene is what "watch it open" plays, and the wrapper's own tune is part of the page it dresses.
            if (worn === d.def.id) {
                applyTheme(full);
                if (playBtn) playBtn.hidden = !d.card.handle;
            }
        });
    }
    /** Take a door's scene down: back to its picture. */
    function rest(d: Door): void {
        d.want = false;
        d.asked++;
        if (!d.live) return;
        d.card.destroy();
        d.card = still(d.def);
        d.live = false;
        d.art.replaceChildren(d.card.el);
    }

    /**
     * The worn door still stands on its picture (its scene could not be fetched: a network that dropped, a tab opened
     * before a new version went up): ask again. Asked twice, it is still mounted once (`remount` counts the asks).
     */
    function retry(): void {
        const d = doors.find(x => x.def.id === worn);
        if (d && !d.live) remount(d);
    }
    window.addEventListener('online', retry);

    /** Put a wrapper on (or take it off: `null` shows the whole shelf). */
    function wear(id: string | null): void {
        // The door that is already open: pressed again, it tries once more for a scene it does not have yet.
        if (id === worn) return retry();
        const apply = (): void => {
            if (previewing) {
                const was = doors.find(d => d.def.id === worn);
                if (was) remount(was);
                previewing = false;
                score.stop();
            }
            worn = id;
            if (id) chooseWrapper(id);
            view = 'shelf';
            sync();
            cue.touch();
        };
        // The skin changes at once. A transition over the whole page costs a snapshot of all of it, twice.
        apply();
    }

    /** What the network said of each remembered gift, asked once while this page is up. */
    const sentStates = new Map<string, Promise<PackageState>>();
    /** Where each taken gift went, as its history said (the receivers' board), asked once while this page is up. */
    const sentTakes = new Map<string, Promise<GiftTakes>>();
    /** Tells apart the boards of the cards on the page (`aria-controls`). */
    let boardIds = 0;
    /** Counts the drawings of the page's body: a card of an earlier one is gone, and its board reads nothing more. */
    let sentGen = 0;
    /**
     * The reads of the cache above whose turn in the queue has not come yet, asked by a board: dropped from the cache
     * when the page's body is drawn anew (their card is gone, and they would be called off), so that the new card asks
     * afresh. A read under way or done stays, and is used again.
     */
    const notStarted = new WeakSet<Promise<unknown>>();
    /** Gifts whose history a board began to read (`sentTakes`): what is under way stays when the body is drawn anew. */
    const takesBegun = new Set<string>();
    /** Drop from the caches what a gone card asked for and nobody started: the next card would get only its refusal. */
    function dropUnstarted(): void {
        for (const [a, p] of sentStates) if (notStarted.has(p)) sentStates.delete(a);
        for (const a of sentTakes.keys()) if (!takesBegun.has(a)) sentTakes.delete(a);
    }
    // The sent list's questions to the chain wait their turn: a few at once, however many cards the page has, the
    // cards' first (`readQueue.ts`).
    const queue = readQueue(SENT_READS_AT_ONCE);
    function inTurn<T>(ask: () => Promise<T>, lane?: Lane, opts?: QueueOptions): Promise<T> {
        return queue.inTurn(ask, lane, opts);
    }
    /** The fundings asked (`Chain.detail`), by txid, until answered: a second ask gets the same answer. */
    const sentFundings = new Map<string, Promise<ReadonlySet<string> | null>>();
    /**
     * Read a funding's input scripts, once, in `lane`: kept for the page (`snap`) once read, since a transaction never
     * changes. Null when it could not be read: noted, and asked again at the next ask. A card that needs one the
     * summary of every batch is waiting for hurries it.
     */
    function askFunding(txid: string, lane: Lane): Promise<ReadonlySet<string> | null> {
        const had = snap.fundings.get(txid);
        if (had !== undefined) return Promise.resolve(had);
        const under = sentFundings.get(txid);
        if (under !== undefined) {
            if (lane === 'first') queue.hurry(`f:${txid}`);
            return under;
        }
        const p: Promise<ReadonlySet<string> | null> = inTurn(
            () =>
                ctx.chain.detail!(txid).then(
                    tx => (tx === null ? null : new Set(tx.inputs.filter(x => x !== ''))),
                    () => null,
                ),
            lane,
            {
                key: `f:${txid}`,
                drop: () => {
                    if (sentFundings.get(txid) === p) sentFundings.delete(txid);
                },
            },
        );
        sentFundings.set(txid, p);
        p.then(
            r => {
                if (sentFundings.get(txid) === p) sentFundings.delete(txid);
                if (r === null) snap.failed.add(`f:${txid}`);
                else {
                    snap.fundings.set(txid, r);
                    snap.failed.delete(`f:${txid}`);
                }
            },
            () => {
                /* called off: asked again when it is wanted */
            },
        );
        return p;
    }
    /**
     * The summary of every batch's read of a place's history, for a gift: in the later lane, known by the gift (a card
     * that needs it hurries it). Once begun, it is kept for the next card (`takesBegun`); called off before, the gift's
     * takes are let go, so that a card asks afresh.
     */
    function everyPast(gift: string, place: string): Promise<readonly TxDetail[]> {
        return inTurn(
            () => {
                takesBegun.add(gift);
                return ctx.chain.past ? ctx.chain.past(place) : Promise.resolve([]);
            },
            'later',
            {
                key: gift,
                // A timed gift's second place follows on from its first: hurried with it.
                then: place !== gift,
                drop: () => {
                    if (!takesBegun.has(gift)) sentTakes.delete(gift);
                },
            },
        );
    }
    /**
     * A read of a state, once it comes: kept for the page (`snap`). A failed one keeps nothing, and is noted (the summary
     * of every batch asks it again only on a press); one called off is not a failure.
     */
    const keepRead = (address: string, p: Promise<PackageState>): void => {
        const n = forgets.get(address);
        void p.then(
            st => {
                if (forgets.get(address) === n) keepState(address, st);
            },
            (e: unknown) => {
                if (!(e instanceof CardGone) && forgets.get(address) === n) snap.failed.add(address);
            },
        );
    };
    /**
     * The summary of every batch's read of a state: in the later lane, behind every card's read, and shared with the
     * cards (a card that needs it hurries it). Called off when the summary is not on the page any more: first taken out
     * of the cache, so that a card asks afresh.
     */
    function everyState(address: string, fresh: boolean): Promise<PackageState> {
        if (fresh) sentStates.delete(address);
        const had = sentStates.get(address);
        if (had) return had;
        const p: Promise<PackageState> = inTurn(() => ctx.chain.read(address), 'later', {
            key: address,
            drop: () => {
                if (sentStates.get(address) === p) sentStates.delete(address);
            },
        });
        sentStates.set(address, p);
        keepRead(address, p);
        p.catch(() => {
            if (sentStates.get(address) === p) sentStates.delete(address);
        });
        return p;
    }

    // ---- The counter ----
    const body = h('div', { class: 'home-body' });
    const cap = makeCapsule([body], 'home');

    /**
     * The counter's cards, under the way to wrap a gift: what is mine here, how it works, what to remember,
     * and what is not built yet. Each opens its page; nothing unfinished stands level with what works.
     */
    function cards(): HTMLElement {
        const open = (v: View, key: Key, cls = 'btn btn-quiet btn-small home-tab') =>
            h(
                'button',
                {
                    type: 'button',
                    class: cls,
                    onclick: () => {
                        view = v;
                        // A list is opened at its first page, where the newest gift is.
                        if (v === 'kept' || v === 'sent') listPage[v] = 0;
                        renderBody();
                    },
                },
                t(key),
            );
        const card = (title: string, ...content: (Node | null)[]) => h('section', { class: 'home-card' }, h('h2', { class: 'label home-card-title' }, title), ...content);
        const mine = loadKept().length > 0 || anySent();
        // A quiet way in for a giver who has a rescue line, always there: a browser that forgot every record still
        // reaches the box at the top of "Gifts sent".
        const rescue = h(
            'button',
            {
                type: 'button',
                class: 'btn btn-quiet btn-small home-tab home-rescue',
                onclick: () => {
                    view = 'sent';
                    listPage.sent = 0;
                    pasteOpen = true;
                    renderBody();
                },
            },
            t('sent.paste.nav'),
        );
        return h(
            'nav',
            { class: 'home-cards', 'aria-label': t('home.nav.label') },
            // Only for someone who kept something here: nobody else sees the card.
            mine
                ? card(
                      t('home.card.mine'),
                      h('div', { class: 'home-card-row' }, loadKept().length > 0 ? open('kept', 'kept.nav') : null, anySent() ? open('sent', 'sent.nav') : null, rescue),
                  )
                : null,
            card(
                t('home.how.title'),
                h('ol', { class: 'home-brief' }, h('li', null, t('home.how.1.t')), h('li', null, t('home.how.2.t')), h('li', null, t('home.how.3.t'))),
                // Buying a wrapper runs now: its page sits with how the thing works, not with what is to come.
                h('div', { class: 'home-card-row' }, open('how', 'home.nav.how'), open('market', 'home.nav.market'), mine ? null : rescue),
            ),
            card(
                t('home.card.safe'),
                h('ul', { class: 'home-points' }, h('li', null, t('create.truth.1')), h('li', null, t('create.truth.2')), h('li', null, t('home.about.4'))),
                h('div', { class: 'home-card-row' }, open('about', 'home.nav.about')),
            ),
            // A voluntary donation, low on the page: never above the shelf or the way to wrap a gift.
            card(t('support.title'), h('p', { class: 'note' }, t('support.card.line')), h('div', { class: 'home-card-row' }, open('support', 'support.open'))),
            h('section', { class: 'home-card home-card--soon' }, h('h2', { class: 'label home-card-title' }, t('home.soon')), h('div', { class: 'home-card-row' }, open('workshop', 'home.nav.workshop'))),
        );
    }

    function go(): void {
        chooseWrapper(worn ?? chosenWrapper());
        ctx.nav.toCreate();
    }

    /** The heart of the wrapper that is worn. */
    function favButton(def: ShelfDef): HTMLElement {
        const on = isFav(def.id);
        const b = h('button', { type: 'button', class: 'home-fav', 'aria-pressed': String(on), 'aria-label': t(on ? 'home.fav.remove' : 'home.fav.add') }, heart());
        b.addEventListener('click', () => {
            toggleFav(def.id);
            cue.touch();
            // A heart taken off under the hearts-only filter may leave nothing: an empty shelf helps nobody.
            if (narrow.fav && countOf(narrow) === 0) narrow = { ...narrow, fav: false };
            sync();
        });
        return b;
    }
    /**
     * The filter: one closed line under the main button, for whoever wants it. Opened, it offers hearts only
     * (not offered until there is a heart), holiday wrappers only, and free or paid. A choice that would leave
     * the shelf empty cannot be pressed.
     */
    const filterMark = (): SVGElement =>
        svg(
            'svg',
            { viewBox: '0 0 24 24', width: 18, height: 18, class: 'home-filter-mark', 'aria-hidden': 'true', focusable: 'false' },
            svg('path', { d: 'M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }),
            svg('circle', { cx: 15, cy: 7, r: 2, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }),
            svg('circle', { cx: 9, cy: 12, r: 2, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }),
            svg('circle', { cx: 17, cy: 17, r: 2, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }),
        );
    function shelfFilter(): HTMLElement {
        const favs: ReadonlySet<string> = new Set(loadFavs());
        // The panel is built again on every press: the switch that was pressed gets the focus back, by its name.
        const set = (next: Narrow, name: string): void => {
            narrow = next;
            cue.touch();
            sync();
            body.querySelector<HTMLElement>(`[data-switch="${name}"]`)?.focus({ preventScroll: true });
        };
        const chip = (name: string, label: Node | string, on: boolean, next: Narrow, cls = ''): HTMLButtonElement => {
            const b = h('button', { type: 'button', class: `chip home-filter-chip${cls}`, 'aria-pressed': String(on), 'data-switch': name }, label);
            // Pressing what is already on (for a switch) always works; anything else must leave a wrapper on the shelf.
            b.disabled = !on && countOf(next, favs) === 0;
            b.addEventListener('click', () => set(next, name));
            return b;
        };
        const hearts = loadFavs().filter(id => wrapperById(id) !== undefined).length;
        const favChip =
            hearts === 0
                ? null
                : chip('fav', h('span', { class: 'home-filter-fav' }, heart(), h('span', null, t('home.fav.only', { n: String(hearts) }))), narrow.fav, { ...narrow, fav: !narrow.fav }, ' home-fav-only');
        const price = (p: Price, key: Key): HTMLButtonElement => chip(p, t(key), narrow.price === p, { ...narrow, price: p });
        const on = narrowed();
        const names = [narrow.fav ? t('home.fav.only', { n: String(hearts) }) : '', narrow.holiday ? t('home.filter.holiday') : '', narrow.price === 'free' ? t('home.price.free') : narrow.price === 'paid' ? t('home.filter.paid') : ''].filter(x => x !== '');
        const clear = h('button', { type: 'button', class: 'chip home-filter-clear', onclick: () => set({ fav: false, holiday: false, price: 'all' }, 'all') }, t('home.filter.clear'));
        // What is on the shelf now: what fits, and the wrapper that is worn even when it does not.
        const inView = doors.filter(d => !d.el.hidden).length;
        const el = fold(
            // A small mark of three sliders before the words, so the line is seen for what it is.
            [filterMark(), h('span', { class: 'home-filter-word' }, t('home.filter')), ...(on ? [h('span', { class: 'home-filter-on' }, names.join(', '))] : [])],
            { id: 'home.filter', still: true },
            h('div', { class: 'chips home-filter-row' }, favChip, chip('holiday', t('home.filter.holiday'), narrow.holiday, { ...narrow, holiday: !narrow.holiday })),
            h('div', { class: 'chips home-filter-row', role: 'group', 'aria-label': t('home.filter.price') }, price('all', 'home.filter.any'), price('free', 'home.price.free'), price('paid', 'home.filter.paid')),
            h('div', { class: 'home-filter-foot', hidden: !on }, h('p', { class: 'note home-filter-shown', 'aria-live': 'polite' }, t('home.filter.shown', { n: String(inView), total: String(WRAPPERS.length) })), clear),
        );
        el.classList.add('home-filter');
        return el;
    }

    /**
     * The shop's title. Its word "eCash" is a button that opens the page's own story ("What is eCash?" to a screen
     * reader). A fetch that fails says so under the title for a few seconds, and the next press tries again; from the
     * second failure a newer page, if one is out, is offered there.
     */
    function shelfTitle(): HTMLElement {
        const say = h('span', { class: 'home-story-say', role: 'status' });
        const btn = h('button', { type: 'button', class: 'ecash home-title-story', 'aria-label': t(STORY_CTA[OPEN_STORY]!) }, 'eCash');
        const [before, ...after] = t('home.title').split('eCash');
        const title = h('h1', { class: 'home-title' }, ...(after.length > 0 ? [before ?? '', btn, after.join('eCash')] : [t('home.title')]));
        const head = h('div', { class: 'home-head' }, title, say);
        const here = (): boolean => !disposed && view === 'shelf' && worn === null && btn.isConnected;
        btn.addEventListener('click', () => {
            clearTimeout(storyNote);
            say.textContent = '';
            watchStory({ from: btn, may: here }).catch((err: unknown) => {
                storyFails += 1;
                if (!here()) return;
                say.textContent = t('pkg.neterr');
                storyNote = setTimeout(() => (say.textContent = ''), 4000);
                if (storyFails < 2) return;
                // A newer page may be out (`staleBuild.ts`): then a reload, which lands on the shop, is offered instead.
                void offerReload(err).then(newer => {
                    if (newer && here() && !head.querySelector('.newer-box')) head.append(h('div', { class: 'newer-box', role: 'alert' }, ...newerParts()));
                });
            });
        });
        return head;
    }

    /**
     * The worn wrapper's story, beside "watch it open", when the wrapper carries one: a quiet button with an open book.
     * A fetch that fails says so beside it for a few seconds; the next press tries again.
     */
    function watchParts(def: ShelfDef): HTMLElement[] {
        const story = storyOf(def)?.story;
        if (story === undefined) return [];
        const say = h('span', { class: 'home-watch-say', role: 'status' });
        const btn = h('button', { type: 'button', class: 'home-play home-watch' }, bookMark('home-watch-mark'), h('span', null, t('story.watch')));
        const here = (): boolean => !disposed && view === 'shelf' && worn === def.id && btn.isConnected;
        btn.addEventListener('click', () => {
            clearTimeout(watchNote);
            say.textContent = '';
            watchStory({ story, from: btn, may: here }).catch(() => {
                if (!here()) return;
                say.textContent = t('pkg.neterr');
                watchNote = setTimeout(() => (say.textContent = ''), 4000);
            });
        });
        return [btn, say];
    }

    function shelf(): Node[] {
        const def = worn ? wrapperById(worn) : undefined;
        if (!def) {
            return [
                shelfTitle(),
                h('p', { class: 'lead' }, t('home.lead')),
                h('p', { class: 'guide home-hint' }, ribbon('bow'), h('span', null, t('home.hint'))),
                h('button', { type: 'button', class: 'btn btn-primary home-go', onclick: go }, t('home.go')),
                shelfFilter(),
                cards(),
            ];
        }
        const door = doors.find(d => d.def.id === def.id)!;
        const n = WRAPPERS.findIndex(w => w.id === def.id) + 1;
        const name = h('h1', { class: 'home-name' });
        setUserText(name, inLang(def.name, lang));
        const blurb = h('p', { class: 'home-blurb' });
        setUserText(blurb, (def.blurb ? inLang(def.blurb, lang) : ''));
        const by = h('span', { class: 'home-by' });
        setUserText(by, t('home.by', { credit: def.credit ?? DEFAULT_CREDIT }));
        // "Watch it open": a button in its own right, smaller than the one that wraps a gift. Its mark is a play
        // triangle, and a square while the opening is on show (a press then puts the wrapper back).
        // Its label is as wide as the longer of its two, so that nothing beside it moves when it is pressed.
        const playText = h('span', { class: 'home-play-text' });
        const label = (): void => {
            playText.textContent = previewing ? t('home.preview.reset') : t('home.preview.play');
            playText.dataset.alt = previewing ? t('home.preview.play') : t('home.preview.reset');
        };
        label();
        const playMark = svg('svg', { viewBox: '0 0 24 24', width: 16, height: 16, class: 'home-play-mark', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { class: 'home-play-go', d: 'M8 5.5v13l11-6.5z' }), svg('path', { class: 'home-play-back', d: 'M7 7h10v10H7z' }));
        const play = h('button', { type: 'button', class: 'home-play', 'data-on': previewing ? 'yes' : 'no' }, playMark, playText);
        play.hidden = !door.card.handle;
        playBtn = play;
        play.addEventListener('click', () => {
            if (previewing) {
                // Back to the closed wrapper, idle loop and all: a fresh stage. Its tune ends with it.
                score.stop();
                remount(door);
                previewing = false;
            } else {
                previewing = true;
                cue.open();
                void door.card.handle?.open().catch(() => {});
            }
            label();
            play.dataset.on = previewing ? 'yes' : 'no';
        });
        return [
            // The number is the wrapper's place on the whole shelf: it is left out while the shelf is narrowed.
            h('p', { class: 'label home-kicker' }, h('span', null, narrowed() ? '' : t('home.index', { n, total: WRAPPERS.length })), h('span', { class: 'home-kicker-end' }, favButton(def), h('span', { class: 'home-price' }, price(def)))),
            name,
            def.blurb ? blurb : null,
            h('button', { type: 'button', class: 'btn btn-primary home-go', onclick: go }, t('home.use')),
            h('div', { class: 'home-row' }, play, ...watchParts(def), h(
                    'button',
                    {
                        type: 'button',
                        class: 'btn btn-quiet home-all',
                        // The whole shelf is the whole shelf: a filter that is on goes off with it.
                        onclick: () => {
                            narrow = { fav: false, holiday: false, price: 'all' };
                            wear(null);
                        },
                    },
                    t('home.all'),
                ), by),
            shelfFilter(),
            cards(),
        ].filter((x): x is HTMLElement => x !== null);
    }

    function page(title: string, ...content: (Node | null)[]): Node[] {
        const back = h(
            'button',
            {
                type: 'button',
                class: 'btn btn-quiet home-back',
                onclick: () => {
                    view = 'shelf';
                    renderBody();
                },
            },
            h('span', { 'aria-hidden': 'true' }, '← '),
            t('home.back'),
        );
        return [back, h('h1', { class: 'home-title' }, title), ...content.filter((x): x is Node => x !== null)];
    }

    function how(): Node[] {
        const step = (n: number, title: Key, text: Key) =>
            h('li', { class: 'home-step' }, h('span', { class: 'home-step-n', 'aria-hidden': 'true' }, String(n)), h('div', null, h('h2', null, t(title)), h('p', null, t(text))));
        return page(
            t('home.how.title'),
            h('ol', { class: 'home-steps' }, step(1, 'home.how.1.t', 'home.how.1.b'), step(2, 'home.how.2.t', 'home.how.2.b'), step(3, 'home.how.3.t', 'home.how.3.b')),
            h('ul', { class: 'truths' }, h('li', null, t('create.truth.1')), h('li', null, t('create.truth.2'))),
            h('button', { type: 'button', class: 'btn btn-primary home-go', onclick: go }, worn ? t('home.use') : t('home.go')),
        );
    }

    function about(): Node[] {
        return page(
            t('home.about.title'),
            h('ul', { class: 'home-points' }, h('li', null, t('home.about.1')), h('li', null, ...rich('home.about.2')), h('li', null, ...rich('home.about.3')), h('li', null, t('home.about.4'))),
            h('div', { class: 'home-small' }, h('span', null, t('app.footer.2')), h('span', null, ...rich('app.footer.3'))),
        );
    }

    /** The theme being worn, laid out as what it is: five colours and four choices. */
    function anatomy(): HTMLElement {
        const def = worn ? wrapperById(worn) : undefined;
        const tk = themeTokens(def);
        const sw = (hex: string) => {
            const el = h('span', { class: 'home-sw', title: hex });
            el.style.setProperty('--sw', hex);
            return el;
        };
        const row = (label: Key, value: string) => h('div', { class: 'home-spec' }, h('dt', null, t(label)), h('dd', null, value));
        return h(
            'div',
            { class: 'home-anatomy' },
            h('p', { class: 'label' }, t('home.workshop.theme')),
            def ? null : h('p', { class: 'note' }, t('home.workshop.none')),
            h(
                'dl',
                { class: 'home-specs' },
                h('div', { class: 'home-spec' }, h('dt', null, t('home.theme.colours')), h('dd', { class: 'home-sws' }, sw(tk.ground), sw(tk.surface), sw(tk.ink), sw(tk.accent), sw(tk.onAccent))),
                row('home.theme.material', t(`theme.material.${tk.material}` as Key)),
                row('home.theme.corner', t(`theme.corner.${tk.corner}` as Key)),
                row('home.theme.face', t(`theme.face.${tk.face}` as Key)),
                row('home.theme.voice', t(`theme.voice.${tk.voice}` as Key)),
            ),
        );
    }

    function workshop(): Node[] {
        return page(
            t('home.workshop.title'),
            h('p', null, t('home.workshop.1')),
            anatomy(),
            h('p', { class: 'home-status' }, h('span', { class: 'home-soon' }, t('home.soon')), h('span', null, t('home.workshop.2'))),
        );
    }

    function market(): Node[] {
        return page(
            t('home.market.title'),
            h('ul', { class: 'home-points' }, h('li', null, t('home.market.1')), h('li', null, t('home.market.2')), h('li', null, t('home.market.3'))),
            h('p', { class: 'note' }, t('home.market.status')),
        );
    }

    /**
     * The support page. Its file is fetched when the page is first opened: until it is here the page says it is on
     * its way, and if it cannot be fetched (no connection) it says so, with a way to try again.
     */
    function support(): Node[] {
        if (supportFile !== null) return page(t('support.title'), ...supportFile.supportView());
        // The status line goes in empty and is filled a moment later: a screen reader announces a change to a live
        // region, not one that arrives already written.
        const loading = h('p', { class: 'note', role: 'status', 'aria-live': 'polite' });
        setTimeout(() => (loading.textContent = t('support.loading')), 0);
        const host = h('div', { class: 'stack' }, loading);
        const gen = sentGen;
        const here = (): boolean => !disposed && gen === sentGen && view === 'support';
        void import('../support').then(
            m => {
                supportFile = m;
                if (here()) renderBody();
            },
            err => {
                if (!here()) return;
                // A newer page may be out (`staleBuild.ts`): then a reload, which lands on the shop, is offered instead.
                void offerReload(err).then(newer => {
                    if (!here()) return;
                    if (newer) host.replaceChildren(h('div', { class: 'newer-box', role: 'alert' }, ...newerParts()));
                    else host.replaceChildren(h('p', { class: 'field-msg field-msg--bad', role: 'alert' }, t('support.loadfail')), h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => renderBody() }, t('common.retry')));
                });
            },
        );
        return page(t('support.title'), host);
    }

    /** The page in view of each list, kept in range: removing the last card of the last page steps back one. */
    function pageAt(which: 'kept' | 'sent', count: number): number {
        listPage[which] = Math.max(0, Math.min(listPage[which], Math.ceil(count / PAGE_ROWS) - 1));
        return listPage[which];
    }
    /** "Previous · page 2 of 7 · Next", or nothing for a list that fits on one page. */
    function pager(which: 'kept' | 'sent', count: number): HTMLElement | null {
        const pages = Math.ceil(count / PAGE_ROWS);
        if (pages <= 1) return null;
        const at = listPage[which];
        const go = (to: number) => (): void => {
            listPage[which] = to;
            renderBody();
            // The new page starts at its top; the keyboard stays at the pager, which says the page out loud.
            (body.querySelector('.pager-at') as HTMLElement | null)?.focus({ preventScroll: true });
            // Only the capsule's own scroller moves: nothing around it is shifted.
            const scroller = body.closest('.cap-scroll') as HTMLElement | null;
            if (scroller) scroller.scrollTop = 0;
        };
        return h(
            'nav',
            { class: 'pager', 'aria-label': t('list.pager') },
            h('button', { type: 'button', class: 'btn btn-quiet btn-small pager-prev', disabled: at === 0, onclick: go(at - 1) }, t('list.prev')),
            // Figures only, so the row fits a narrow screen in every language; the words are there for a screen reader.
            h('span', { class: 'pager-at label', tabindex: '-1', role: 'status', 'aria-label': t('list.page', { p: at + 1, n: pages }) }, `${at + 1}/${pages}`),
            h('button', { type: 'button', class: 'btn btn-quiet btn-small', disabled: at >= pages - 1, onclick: go(at + 1) }, t('list.next')),
        );
    }

    /** The gifts kept in this browser. Every word in a record is a stranger's text. */
    function kept(): Node[] {
        const all = loadKept();
        const at = pageAt('kept', all.length);
        const list = all.slice(at * PAGE_ROWS, (at + 1) * PAGE_ROWS);
        const cards = list.map(k => {
            const plain = wrapperById(k.wrapper);
            const name = nameOf(plain);
            const card = h('li', { class: 'kept-card' });
            // The wrapper's still picture, made ready before any press: the download itself must not wait. The record
            // wears what the gift wore, so the wrapper's scene is fetched and dressed in the record's look first.
            let look: KeepsakeLook | null = null;
            const dressedDef = plain
                ? Promise.all([scene(plain.id), import('../../wrappers/looks')]).then(([full, looks]) => (full ? picked(looks.dressed(full, k.dress), k.pick ?? 0) : undefined))
                : Promise.resolve(undefined);
            void dressedDef.then(keepsakeLook).then(
                l => (look = l),
                () => {
                    /* no picture: the download carries the words alone */
                },
            );
            if (k.wish) {
                const wish = h('blockquote', { class: 'wish-text kept-wish' });
                setUserText(wish, k.wish);
                card.append(wish);
            }
            const line = h('p', { class: 'kept-line' }, h('span', { class: 'kept-amount' }, `${formatXec(BigInt(k.sats), lang)} XEC`));
            if (k.token) {
                const tk = h('span', { class: 'kept-token' });
                setUserText(tk, keptTokenText(k.token, lang));
                line.append(' · ', tk);
            }
            card.append(
                line,
                h('p', { class: 'note' }, [keptWhen(k, lang), name, `${t('gift.ref.label')} ${keptRef(k)}`, k.fee !== undefined ? `${t('kept.row.fee')}: ${formatXec(BigInt(k.fee), lang)} XEC` : ''].filter(x => x !== '').join(' · ')),
                h(
                    'div',
                    { class: 'btn-row' },
                    h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => void downloadKeepsake(k, lang, name, look) }, t('kept.download')),
                    h(
                        'button',
                        {
                            type: 'button',
                            class: 'btn btn-quiet btn-small btn-back',
                            onclick: () => {
                                if (!window.confirm(t('kept.remove.confirm'))) return;
                                removeKept(k.ref);
                                if (loadKept().length === 0) view = 'shelf';
                                renderBody();
                            },
                        },
                        t('kept.remove'),
                    ),
                ),
            );
            return card;
        });
        return page(t('kept.page.title'), h('p', { class: 'note' }, t('kept.page.lead')), h('ul', { class: 'kept-list' }, ...cards), pager('kept', all.length), fold(t('kept.warn.sum'), { id: 'home.kept.warn' }, h('p', { class: 'note' }, t('kept.warn'))));
    }

    /**
     * The gifts this browser was asked to remember, each with what the network says of it now. A record holds
     * the package's address, never its link: nothing here can open a gift or take it back.
     */
    function sent(): Node[] {
        const list = loadSent();
        /** The batch a record belongs to, from its place ("3/9", "12/45") and its time: gifts made by one press are a millisecond apart. */
        const batchOf = (k: Sent): string | null => {
            const p = partOf(k.part);
            return p ? `${k.at - (p.k - 1)}|${p.n}|${k.wrapper}` : null;
        };
        /** Its place in its batch, as a number. */
        const nth = (k: Sent): number => partOf(k.part)?.k ?? 0;
        const read = (address: string, fresh: boolean): Promise<PackageState> => {
            if (fresh) sentStates.delete(address);
            let p = sentStates.get(address);
            if (!p) {
                p = inTurn(() => ctx.chain.read(address));
                sentStates.set(address, p);
                keepRead(address, p);
            } else queue.hurry(address);
            return p;
        };
        /** The amount a gift was made with, as this browser keeps it. */
        const stored = (k: Sent): string => `${formatXec(BigInt(k.sats), lang)} XEC`;
        /** A timed gift's time, from its record: why it is "not taken" until then. */
        const opens = (k: Sent): HTMLElement | null => (k.opensAt === undefined ? null : h('p', { class: 'note sent-opens' }, t('timed.opens', { time: fmtWhen(aroundOf(k.opensAt)) })));
        /**
         * The way back for a guarded link: a fold that, when first opened, fetches the giver's take-all piece through the
         * funding screens' piece (`heavy.ts`), which puts there a box to paste the rescue line, the take, and the recovery
         * file's button. Nothing of it is fetched while the fold stays closed. The fold is known by `key` (a batch's time and
         * size, a gift's public address or a big record's time; never a link), so a repaint keeps it as it was.
         */
        const wayBack = (summary: string, key: string, lead: string, card: CardOfLink | undefined, openNow = false): HTMLDetailsElement => {
            let box = takeBoxes.get(key);
            if (box === undefined || box.lang !== lang) {
                box = { host: h('div', { class: 'stack take-all' }), lang, id: `take-all-${++boxIds}`, asked: false };
                takeBoxes.set(key, box);
            }
            boxesUsed.add(key);
            const { host } = box;
            const mine = box;
            const back = fold(summary, { id: key }, h('p', { class: 'note' }, lead), host);
            const alive = (): boolean => !disposed && takeBoxes.get(key) === mine;
            const get = (): void => {
                if (mine.asked) return;
                mine.asked = true;
                host.replaceChildren(h('p', { class: 'note' }, t('sent.status.reading')));
                void import('../../heavy')
                    .then(m => m.sentTakeAll())
                    .then(
                        m => {
                            if (!alive()) return;
                            m.mountTakeAll(host, { chain: ctx.chain, ...(card === undefined ? {} : { card }), alive, id: mine.id });
                        },
                        err => {
                            // Asked again only once the site has been asked whether a newer page is out (`staleBuild.ts`).
                            void offerReload(err).then(newer => {
                                mine.asked = false;
                                if (!alive()) return;
                                if (newer) host.replaceChildren(h('div', { class: 'newer-box', role: 'alert' }, ...newerParts()));
                                else host.replaceChildren(h('p', { class: 'note' }, t('pkg.neterr')), h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: get }, t('common.retry')));
                            });
                        },
                    );
            };
            back.addEventListener('toggle', () => {
                if (back.open) get();
            });
            if (openNow && !back.open) back.open = true;
            // Open since before the repaint (or asked for open): its box is wanted now, with no toggle to come.
            if (back.open) get();
            return back;
        };
        /** A batch behind a guarded link: its rule in one line, and, folded away, the way back to what nobody took home. */
        const guardPart = (k: { readonly rule?: string | undefined; readonly until?: number | undefined }, key: string, card: CardOfLink): HTMLElement[] => {
            const rule = k.rule !== undefined ? parseRule(k.rule) : null;
            if (rule === null || k.until === undefined) return [];
            // Where the giver set an end, or chose to stop after the rounds, the box says when that is (for rounds, one
            // gap after the last round began, as the server counts it), and until when a gift handed before it may
            // still be taken home (`safeAfterStop`).
            const at = stopAtOf(rule, card.n);
            const stops = at !== null ? { at, safe: safeAfterStop(rule, card.n)!, kind: rule.end !== undefined ? ('end' as const) : ('rounds' as const) } : undefined;
            const back = wayBack(t('guard.sent.sum'), `home.sent.guard.${key}`, t('guard.sent.body'), { ...card, until: k.until, ...(stops !== undefined ? { stops } : {}) });
            back.classList.add('guard-sent-fold');
            return [h('p', { class: 'note guard-sent-rule' }, t('guard.sent.rule', { rule: capFirst(ruleShort(rule, ' · ', true)), date: fmtDay(k.until) })), back];
        };
        /** Gifts made together, as one card: how many are still there, and a line for each. */
        const group = (ks: readonly Sent[]): HTMLElement => {
            const sorted = [...ks].sort((a, b) => nth(a) - nth(b));
            const n = partOf(sorted[0]!.part)?.n ?? sorted.length;
            const item = h('li', { class: 'kept-card sent-group' });
            if (sorted[0]!.wish) {
                const wish = h('blockquote', { class: 'wish-text kept-wish' });
                setUserText(wish, sorted[0]!.wish);
                item.append(wish);
            }
            const readBtn = h(
                'button',
                {
                    type: 'button',
                    class: 'btn btn-quiet btn-small',
                    hidden: true,
                    onclick: () => {
                        ask(true);
                        boardCtl?.again();
                    },
                },
                t('sent.status.read'),
            );
            // The summary of the batch, a button that unfolds who received the gifts (`sentBoard.ts`, its own file,
            // fetched with the card). What the states read say of the taken gifts is written here; the wallet facts
            // are the board's to write.
            /** What was read of each gift: its state, or null when the read failed. Shared with the board. */
            const known = new Map<string, PackageState | null>();
            const takenWords = h('span', null, t('sent.group.reading'));
            const walletWords = h('span', { class: 'sent-sum-more' }, '');
            const boardId = `sent-board-${++boardIds}`;
            const sumBtn = h(
                'button',
                { type: 'button', class: 'sent-sum', 'aria-expanded': 'false', 'aria-controls': boardId },
                h('span', { class: 'sent-sum-text' }, takenWords, walletWords),
                svg('svg', { viewBox: '0 0 12 12', width: 12, height: 12, class: 'sent-sum-chev', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M2.5 4.5 6 8l3.5-3.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })),
            );
            const boardPanel = h('div', { class: 'sent-board', id: boardId, hidden: true });
            /** The summary, said to a screen reader once it is whole (`sentBoard.ts`): outside the button. */
            const sumLive = h('p', { class: 'sr-only', role: 'status' });
            /** This card is still the one on the page: a list drawn anew, a forgotten batch or a screen left ends it. */
            const gen = sentGen;
            const alive = (): boolean => !disposed && gen === sentGen;
            /** A read the card is gone before its turn comes is never asked of the chain. */
            const gone = (): Promise<never> => Promise.reject(new CardGone());
            let busy = true;
            /** The rows shown that could not be read at the last ask. */
            let failedRows = false;
            /** One way to read again at a time: the board's own once it is open, this one while it is folded. */
            const syncRead = (): void => {
                const open = sumBtn.getAttribute('aria-expanded') === 'true';
                readBtn.hidden = open || busy || !(failedRows || (boardCtl?.unread() ?? 0) > 0);
            };
            /** Pressed before the board's file arrived: it opens as soon as it is here. */
            let openWhenHere = false;
            sumBtn.addEventListener('click', () => {
                if (boardCtl === null) openWhenHere = !openWhenHere;
                queueMicrotask(syncRead);
            });
            const sayTaken = (): void => {
                let read = 0;
                let k = 0;
                for (const x of sorted) {
                    const st = known.get(x.address);
                    if (st === undefined || st === null) continue;
                    read++;
                    if (st.kind === 'taken') k++;
                }
                takenWords.textContent = read === 0 && busy ? t('sent.group.reading') : t(read === sorted.length ? 'sent.sum.taken' : 'sent.sum.taken.least', { k, n: sorted.length });
            };
            let boardCtl: BoardControl | null = null;
            const told = (): void => {
                sayTaken();
                sayTotal();
                boardCtl?.refresh();
            };
            void import('../sentBoard').then(
                m => {
                    if (disposed) return;
                    boardCtl = m.sentBoard(sumBtn, walletWords, boardPanel, {
                        gifts: sorted.map(k => ({ address: k.address, timed: k.opensAt !== undefined })),
                        total: n,
                        most: mostOf(sorted),
                        known,
                        read: a => {
                            if (!alive()) return gone();
                            const had = sentStates.get(a);
                            if (had) {
                                queue.hurry(a);
                                return had;
                            }
                            // In the same queue as every read of the list, and dropped there once the card is gone.
                            let begun = false;
                            let mine: Promise<PackageState> | undefined;
                            const p = inTurn(() => {
                                begun = true;
                                if (mine !== undefined) notStarted.delete(mine);
                                return alive() ? ctx.chain.read(a) : gone();
                            });
                            mine = p;
                            // Its turn may have come at once (the queue was free): then it is under way already.
                            if (!begun) notStarted.add(p);
                            sentStates.set(a, p);
                            keepRead(a, p);
                            p.catch(() => {
                                if (sentStates.get(a) === p) sentStates.delete(a);
                            });
                            return p;
                        },
                        past: a =>
                            alive()
                                ? inTurn(() => {
                                      if (!alive()) return gone();
                                      // A history under way (the gift's own place first) is kept for the next card.
                                      takesBegun.add(a);
                                      return ctx.chain.past ? ctx.chain.past(a) : Promise.resolve([]);
                                  })
                                : gone(),
                        ...(ctx.chain.tokenMeta ? { tokenMeta: (id: string) => (alive() ? ctx.chain.tokenMeta!(id) : gone()) } : {}),
                        ...(ctx.chain.detail
                            ? {
                                  // Read once for the page: one the summary of every batch is waiting for goes first.
                                  funding: (txid: string) => (alive() ? askFunding(txid, 'first') : gone()),
                              }
                            : {}),
                        takes: sentTakes,
                        // Not once the card is gone: a gift forgotten meanwhile is not kept again (the next card finds it in `sentTakes`).
                        found: (a, r) => {
                            if (alive()) snap.takes.set(a, r);
                        },
                        hurry: a => queue.hurry(a),
                        changed: () => {
                            sayTaken();
                            sayTotal();
                            syncRead();
                        },
                        alive,
                        live: sumLive,
                    });
                    if (openWhenHere) sumBtn.click();
                },
                () => {
                    /* no board: the summary still says what was read */
                },
            );
            const rows = sorted.map(k => {
                const who = h('span', { class: 'sent-row-who' });
                setUserText(who, k.name ?? t('people.nth', { n: nth(k) }));
                const state = h('span', { class: 'sent-row-state' }, t('sent.row.unknown'));
                const amt = h('span', { class: 'sent-row-amt mono' }, stored(k));
                const el = h('li', { class: 'sent-row' }, h('span', { class: 'label sent-row-n' }, k.part!), who, amt, state, h('span', { class: 'sent-row-ref' }, explorerRef('address', k.address, shortId(k.address))));
                /** What the network last said the package holds, while it is there (others may have added to it). */
                return { k, el, state, amt, chain: null as bigint | null };
            });
            // The sum of what the gifts still there hold, as read (by the rows shown, or by the board once it is open):
            // "at least" until every gift of the batch is read.
            const total = h('p', { class: 'kept-line sent-total', hidden: true });
            const sayTotal = (): void => {
                let sum = 0n;
                let any = false;
                let all = !busy;
                for (const k of sorted) {
                    const st = known.get(k.address);
                    if (st === undefined || st === null) {
                        all = false;
                        continue;
                    }
                    if (st.kind === 'funded' && !tokenOnly(st)) {
                        sum += st.xecSats;
                        any = true;
                    }
                }
                total.hidden = !any;
                if (!total.hidden) total.textContent = t(all ? 'sent.group.holds' : 'sent.group.holds.least', { amount: formatXec(sum, lang) });
            };
            // Nine rows at first, then nine more at each press: only the rows shown are asked about.
            let shown = Math.min(SENT_GROUP_STEP, rows.length);
            const list = h('ul', { class: 'sent-rows' }, ...rows.slice(0, shown).map(r => r.el));
            const moreBtn = h('button', { type: 'button', class: 'btn btn-quiet btn-small sent-more', hidden: shown >= rows.length }, t('sent.group.more', { n: Math.min(SENT_GROUP_STEP, rows.length - shown) }));
            moreBtn.addEventListener('click', () => {
                const from = shown;
                shown = Math.min(shown + SENT_GROUP_STEP, rows.length);
                list.append(...rows.slice(from, shown).map(r => r.el));
                moreBtn.hidden = shown >= rows.length;
                moreBtn.textContent = t('sent.group.more', { n: Math.min(SENT_GROUP_STEP, rows.length - shown) });
                // The first new row takes the keyboard, so that the list goes on where the press was.
                (rows[from]?.el.querySelector('a, button') as HTMLElement | null)?.focus({ preventScroll: true });
                ask(false);
            });
            /** A later ask wins: an earlier one that comes back after it says nothing. */
            let asked = 0;
            const ask = (fresh: boolean): void => {
                const mine = ++asked;
                busy = true;
                syncRead();
                // One after another, and only the rows shown: a batch is up to `GIFTS_MAX` questions. While they are
                // asked, nothing the page reads beyond its cards begins, not even between two rows (`readQueue.ts`).
                const done = queue.asking();
                void (async () => {
                    let failed = false;
                    const upTo = shown;
                    for (const r of rows.slice(0, upTo)) {
                        // Nor once the card is gone (a forgotten batch): its gifts are not read again for it.
                        if (mine !== asked || !alive()) return;
                        let p = read(r.k.address, fresh);
                        try {
                            let st: PackageState;
                            try {
                                st = await p;
                            } catch (e) {
                                // Asked by a board whose card is gone: not a failure of this gift, so it is read once more.
                                if (!(e instanceof CardGone)) throw e;
                                if (sentStates.get(r.k.address) === p) sentStates.delete(r.k.address);
                                p = read(r.k.address, false);
                                st = await p;
                            }
                            if (mine !== asked) return;
                            known.set(r.k.address, st);
                            const kind = st.kind === 'taken' ? 'taken' : st.kind === 'funded' ? 'there' : 'empty';
                            r.state.textContent = t(`sent.row.${kind}`);
                            r.el.dataset.state = kind;
                            // A gift still there shows what it holds now; taken or not funded, the amount it was made with.
                            r.chain = kind === 'there' && !tokenOnly(st) ? st.xecSats : null;
                        } catch {
                            // An earlier ask that fails after a later one began changes nothing of the later one (nor
                            // drops the later one's read).
                            if (mine !== asked) return;
                            if (sentStates.get(r.k.address) === p) sentStates.delete(r.k.address);
                            failed = true;
                            r.chain = null;
                            known.set(r.k.address, null);
                        }
                        r.amt.textContent = r.chain === null ? stored(r.k) : `${formatXec(r.chain, lang)} XEC`;
                        told();
                    }
                    if (mine !== asked) return;
                    busy = false;
                    failedRows = failed;
                    told();
                    // A gift that could not be read says so in the summary ("not read yet"); this asks again.
                    syncRead();
                })().finally(done);
            };
            ask(false);
            item.append(
                h('p', { class: 'kept-line' }, t('sent.group.title', { n: sorted.length === n ? n : sorted.length })),
                opens(sorted[0]!) ?? '',
                total,
                sumBtn,
                sumLive,
                boardPanel,
                readBtn,
                list,
                moreBtn,
                ...guardPart(sorted[0]!, batchOf(sorted[0]!) ?? sorted[0]!.address, { addresses: sorted.map(k => k.address), n }),
                h('p', { class: 'note' }, [keptWhen(sorted[0]!, lang), nameOf(wrapperById(sorted[0]!.wrapper))].filter(x => x !== '').join(' · ')),
                h(
                    'div',
                    { class: 'btn-row' },
                    h(
                        'button',
                        {
                            type: 'button',
                            class: 'btn btn-quiet btn-small btn-back',
                            onclick: () => {
                                if (!window.confirm(t('sent.group.forget.confirm', { n: sorted.length }))) return;
                                // One write for the whole group, not one per gift.
                                forgetSentMany(sorted.map(k => k.address));
                                for (const k of sorted) {
                                    sentStates.delete(k.address);
                                    sentTakes.delete(k.address);
                                    takesBegun.delete(k.address);
                                    forgetSnap(k.address);
                                }
                                if (!anySent()) view = 'shelf';
                                renderBody();
                            },
                        },
                        t('sent.group.forget'),
                    ),
                ),
            );
            return item;
        };
        const single = (k: Sent): HTMLElement => {
            const name = nameOf(wrapperById(k.wrapper));
            const item = h('li', { class: 'kept-card' });
            if (k.wish) {
                const wish = h('blockquote', { class: 'wish-text kept-wish' });
                setUserText(wish, k.wish);
                item.append(wish);
            }
            const status = h('p', { class: 'status' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), h('span', null, ''));
            const say = (text: string, tone: 'ok' | 'unfinal' | 'bad' | 'waiting'): void => {
                status.lastElementChild!.textContent = text;
                for (const x of ['ok', 'unfinal', 'bad', 'waiting']) status.classList.toggle('status--' + x, x === tone);
            };
            const readBtn = h('button', { type: 'button', class: 'btn btn-quiet btn-small', hidden: true, onclick: () => ask(true) }, t('sent.status.read'));
            const show = (st: PackageState): void => {
                readBtn.hidden = true;
                const amount = formatXec(st.xecSats, lang);
                if (st.kind === 'taken') say(t('sent.status.taken') + (st.takenAt ? ' ' + t('pkg.taken.at', { time: keptWhen({ at: st.takenAt * 1000 }, lang) }) : ''), 'waiting');
                else if (st.kind !== 'funded') say(t('sent.status.empty'), 'waiting');
                else if (!st.allFinal) say(t('sent.status.unfinal', { amount }), 'unfinal');
                else if (k.tokenOnly) say(t(st.hasToken ? 'sent.status.token' : 'sent.status.notoken', { amount }), st.hasToken ? 'ok' : 'unfinal');
                else if (st.xecSats < BigInt(k.sats)) say(t('sent.status.short', { amount, want: formatXec(BigInt(k.sats), lang) }), 'unfinal');
                else say(t(st.hasToken ? 'sent.status.token' : 'sent.status.funded', { amount }), 'ok');
            };
            // One read per gift for as long as this page is up: coming back to the list, or dropping an item, asks nothing again.
            const ask = (fresh: boolean): void => {
                const p = read(k.address, fresh);
                say(t('sent.status.reading'), 'waiting');
                readBtn.hidden = true;
                p.then(show, () => {
                    sentStates.delete(k.address);
                    say(t('sent.status.error'), 'bad');
                    readBtn.hidden = false;
                });
            };
            ask(false);
            item.append(
                h('p', { class: 'kept-line' }, h('span', { class: 'kept-amount' }, k.tokenOnly ? t('create.tokenonly') : `${formatXec(BigInt(k.sats), lang)} XEC`)),
                opens(k) ?? '',
                status,
                readBtn,
                // The giver's own name for it and its place in a batch come first: they are what tells nine gifts apart.
                // One gift left of a guarded batch still has the batch's rule and its way back.
                ...guardPart(k, batchOf(k) ?? k.address, { addresses: [k.address], n: partOf(k.part)?.n ?? 1 }),
                h('p', { class: 'note' }, [k.name ?? '', k.part ?? '', keptWhen(k, lang), name, `${t('gift.ref.label')} `].filter(x => x !== '').join(' · '), explorerRef('address', k.address, shortId(k.address))),
                h(
                    'div',
                    { class: 'btn-row' },
                    h(
                        'button',
                        {
                            type: 'button',
                            class: 'btn btn-quiet btn-small btn-back',
                            onclick: () => {
                                if (!window.confirm(t('sent.forget.confirm'))) return;
                                forgetSent(k.address);
                                sentStates.delete(k.address);
                                forgetSnap(k.address);
                                if (!anySent()) view = 'shelf';
                                renderBody();
                            },
                        },
                        t('sent.forget'),
                    ),
                ),
            );
            return item;
        };
        /**
         * A big link (more than a hundred gifts): its one record, as one card. Its figures, its rule and the way back;
         * no row for each gift, and nothing is read until the rescue line is pasted (the record keeps no place).
         */
        /**
         * A big link's way back: with its rule and day once this page saw the server take it; else only the way
         * back, with a line that says the page did not see it taken.
         */
        const bigBack = (b: BigSent): HTMLElement[] => {
            const card = { count: b.n, n: b.n, ...(b.mark !== undefined ? { mark: b.mark } : {}) };
            if (b.rule !== undefined) return guardPart(b, `big.${b.at}`, card);
            const back = wayBack(t('guard.sent.sum'), `home.sent.guard.big.${b.at}`, t('guard.sent.body'), card);
            back.classList.add('guard-sent-fold');
            return [h('p', { class: 'note guard-sent-rule' }, t('sent.big.untaken')), back];
        };
        const bigCard = (b: BigSent): HTMLElement => {
            const item = h('li', { class: 'kept-card sent-big' });
            const [total, min, max] = [formatXec(BigInt(b.sats), lang), formatXec(BigInt(b.min), lang), formatXec(BigInt(b.max), lang)];
            item.append(
                h('p', { class: 'kept-line' }, t('sent.group.title', { n: b.n })),
                h('p', { class: 'kept-line sent-big-sum' }, b.min === b.max ? t('sent.big.even', { total, each: min }) : t('sent.big.sum', { total, min, max })),
                ...bigBack(b),
                h('p', { class: 'note' }, [keptWhen(b, lang), nameOf(wrapperById(b.wrapper))].filter(x => x !== '').join(' · ')),
                h(
                    'div',
                    { class: 'btn-row' },
                    h(
                        'button',
                        {
                            type: 'button',
                            class: 'btn btn-quiet btn-small btn-back',
                            onclick: () => {
                                if (!window.confirm(t('sent.group.forget.confirm', { n: b.n }))) return;
                                bigKept?.forgetBig(b.at);
                                if (!anySent()) view = 'shelf';
                                renderBody();
                            },
                        },
                        t('sent.group.forget'),
                    ),
                ),
            );
            return item;
        };
        // Gifts made together stand as one card, where the first of them was in the list; the others one by one. A big
        // link's record stands where its time puts it among them.
        const groups = new Map<string, Sent[]>();
        const order: (Sent | string | BigSent)[] = [];
        // The records of big links come with their file: the list is drawn again once it is here.
        const bigs = bigKept?.loadBig() ?? [];
        const bigCount = { links: bigs.length, gifts: bigs.reduce((n, b) => n + b.n, 0) };
        if (bigKept === null && anyBigKept()) {
            const gen = sentGen;
            void import('../bigSent').then(
                m => {
                    bigKept = m;
                    if (!disposed && gen === sentGen && view === 'sent') renderBody();
                },
                () => {
                    /* the other cards are drawn; the big ones wait for the next visit */
                },
            );
        }
        for (const k of list) {
            while (bigs.length > 0 && bigs[0]!.at >= k.at) order.push(bigs.shift()!);
            const key = batchOf(k);
            if (key === null) order.push(k);
            else {
                if (!groups.has(key)) {
                    groups.set(key, []);
                    order.push(key);
                }
                groups.get(key)!.push(k);
            }
        }
        // Only the cards of the page in view are built, and only they are asked about: a long list is not a flood of
        // requests. Gifts made together are one card, however many they are.
        order.push(...bigs);
        const at = pageAt('sent', order.length);
        const every = at === 0 ? everyCard(list.filter(k => batchOf(k) !== null), new Set(list.map(batchOf).filter(k => k !== null)).size, bigCount, batchOf) : null;
        const items = order.slice(at * PAGE_ROWS, (at + 1) * PAGE_ROWS).map(x => {
            if (typeof x !== 'string') return 'address' in x ? single(x) : bigCard(x);
            const ks = groups.get(x)!;
            return ks.length > 1 ? group(ks) : single(ks[0]!);
        });
        // A rescue line whose card this browser no longer shows (a list the browser forgot): pasted at the top.
        const lost = wayBack(t('sent.paste.sum'), 'home.sent.paste', t('sent.paste.body'), undefined, pasteOpen);
        pasteOpen = false;
        lost.classList.add('sent-paste-fold');
        return page(t('sent.page.title'), h('p', { class: 'note' }, t('sent.page.lead')), every, lost, h('ul', { class: 'kept-list' }, ...items), pager('sent', order.length), fold(t('sent.warn.sum'), { id: 'home.sent.warn' }, h('p', { class: 'note' }, t('sent.warn'))));
    }

    /**
     * The summary of every batch, on the first page of "Gifts sent" once this browser remembers two batches or more (a
     * big link keeps no gift's place: it counts for neither). Its label and title are here; the rest is its own file's
     * (`sentEvery.ts`), fetched with it.
     */
    function everyCard(gifts: readonly Sent[], batches: number, bigs: { links: number; gifts: number }, batchOf: (k: Sent) => string | null): HTMLElement | null {
        if (batches < 2) return null;
        const byBatch = new Map<string, Sent[]>();
        for (const k of gifts) byBatch.set(batchOf(k)!, [...(byBatch.get(batchOf(k)!) ?? []), k]);
        const most = new Map([...byBatch].map(([b, ks]) => [b, mostOf(ks)]));
        const id = `sent-every-${++boardIds}`;
        const card = h(
            'section',
            { class: 'kept-card sent-every', 'aria-labelledby': id },
            h('h2', { class: 'label sent-every-label', id }, t('sent.every.label')),
            h('p', { class: 'kept-line sent-every-title' }, t('sent.every.title', { n: gifts.length, b: batches })),
            // On a narrow screen, one line says both what is counted and what this browser remembers.
            h('p', { class: 'kept-line sent-every-merged' }, t('sent.every.merged', { n: gifts.length, b: batches })),
        );
        const gen = sentGen;
        const alive = (): boolean => !disposed && gen === sentGen && view === 'sent';
        void import('../sentEvery').then(
            m => {
                if (!alive()) return;
                m.sentEvery(card, {
                    gifts: gifts.map(k => ({ address: k.address, ...(k.opensAt === undefined ? {} : { opensAt: k.opensAt }), batch: batchOf(k)!, most: most.get(batchOf(k)!) })),
                    batches,
                    bigs,
                    snap,
                    state: everyState,
                    past: everyPast,
                    ...(ctx.chain.detail ? { funding: (txid: string) => askFunding(txid, 'later') } : {}),
                    takes: sentTakes,
                    alive,
                });
            },
            () => {
                /* no summary: the cards say what they read */
            },
        );
        return card;
    }

    function renderBody(): void {
        sentGen++;
        dropUnstarted();
        // What the summary of every batch asked and nobody began is called off: it asks again once it is drawn.
        queue.callOff(() => new CardGone());
        boxesUsed.clear();
        const nodes = view === 'kept' ? kept() : view === 'sent' ? sent() : view === 'how' ? how() : view === 'about' ? about() : view === 'workshop' ? workshop() : view === 'market' ? market() : view === 'support' ? support() : shelf();
        // A box whose card is not drawn any more is let go, with whatever it held.
        for (const k of [...takeBoxes.keys()]) if (!boxesUsed.has(k)) takeBoxes.delete(k);
        body.replaceChildren(...nodes);
        body.dataset.view = view;
    }

    /**
     * Whole still or its cut? The cut is the middle 30% of the scene. A door wider than that (few doors on the
     * shelf, or a screen so short that the scene itself is small) shows the whole still instead.
     */
    function fitStills(): void {
        const shown = doors.filter(d => !d.el.hidden);
        const one = shown.find(d => d.el.dataset.state === 'even');
        const sceneW = one ? one.art.getBoundingClientRect().width : 0;
        const wide = one !== undefined && sceneW > 0 && one.el.getBoundingClientRect().width > sceneW * 0.3 - 1;
        const next = shown.length <= 5 || wide;
        if (next === roomy) return;
        roomy = next;
        for (const d of doors) {
            const img = d.live ? null : d.art.querySelector<HTMLElement>('img.door-still');
            if (img) dressStill(img, d.def);
        }
    }
    window.addEventListener('resize', fitStills);

    /** Doors, theme and counter, from `worn`. */
    function sync(): void {
        const def = worn ? wrapperById(worn) : undefined;
        doorsEl.dataset.worn = worn ? 'yes' : 'no';
        const favs = new Set(loadFavs());
        const some = narrowed();
        doorsEl.dataset.narrowed = some ? 'yes' : 'no';
        // The door that stands for wrappers to come is not one of any kind.
        soon.hidden = some;
        for (const d of doors) {
            const on = d.def.id === worn;
            d.el.dataset.state = worn === null ? 'even' : on ? 'open' : 'spine';
            const fav = favs.has(d.def.id);
            d.el.dataset.fav = fav ? 'yes' : 'no';
            // Under a filter only what fits stays on the shelf, and the wrapper that is worn whatever it is.
            d.el.hidden = some && !on && !fits(d.def, narrow, favs);
            d.btn.setAttribute('aria-pressed', String(on));
            // The door that is worn is always mounted: its scene is what "see it open" plays.
            if (on && !d.live) remount(d);
            else if (!on) rest(d);
        }
        fitStills();
        // The whole definition, when it is already here, carries the wrapper's own sound: the page keeps it across
        // a repaint (a heart, a filter), and a wrapper put on sounds its own instrument under the finger at once.
        applyTheme((worn ? sceneIfHere(worn) : undefined) ?? def);
        setAmbient(def);
        renderBody();
        // The shelf runs on sideways: the door just touched is put in the middle of it, at once. The doors
        // change width in one step and the shelf is moved in the same step, so nothing slides across the
        // view on the way (a door that slides through is mounted for nothing, and the page stutters).
        const open = doors.find(d => d.def.id === worn);
        if (open) {
            const left = open.el.offsetLeft - (doorsEl.clientWidth - open.el.offsetWidth) / 2;
            if (typeof doorsEl.scrollTo === 'function') doorsEl.scrollTo({ left: Math.max(0, left), behavior: 'instant' as ScrollBehavior });
            else doorsEl.scrollLeft = Math.max(0, left);
        }
        ends();
    }

    ends();
    requestAnimationFrame(ends);
    root.append(h('section', { class: 'screen screen-home' }, h('div', { class: 'layout layout--home' }, doorsEl, prev, next, cap.el)));
    sync();
    // The list of gifts sent says what the chain said when it was asked. Come back to after a while out of sight
    // (a phone that slept), it asks again: what was read before is forgotten and the list is drawn anew.
    let awayAt: number | undefined;
    const onSight = (): void => {
        if (document.visibilityState === 'hidden') {
            awayAt ??= Date.now();
            return;
        }
        const away = awayAt === undefined ? 0 : Date.now() - awayAt;
        awayAt = undefined;
        if (away < SENT_STALE_MS) return;
        // Forgotten whatever is on screen, so the list opened later asks afresh too.
        sentStates.clear();
        sentTakes.clear();
        takesBegun.clear();
        if (view === 'sent') renderBody();
    };
    document.addEventListener('visibilitychange', onSight);
    return () => {
        disposed = true;
        queue.callOff(() => new CardGone());
        clearTimeout(storyNote);
        clearTimeout(watchNote);
        closeStory();
        document.removeEventListener('visibilitychange', onSight);
        window.removeEventListener('online', retry);
        score.stop();
        window.removeEventListener('resize', fitStills);
        for (const d of doors) d.card.destroy();
    };
}
