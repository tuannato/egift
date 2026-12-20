import { END_AHEAD_SEC, GUARD_GIFTS_MAX, GUARD_GIFTS_MIN, HOLD_SEC, KEEP_ENDED_SEC, KEEP_SEC, START_AHEAD_SEC, TXIDS_MAX, endMinOf, fitsCount, freeFrom, holdOf, isBig, readRule, roundsOf, ruleJson, type Rule, type RuleWhen } from '../../src/core/guard/rule';
import { FLOOR_SATS, GIFTS_MAX } from '../../src/core/limits';
import { FundsTaken, StoreFull, marginOf, type Entry, type GuardDeps, type Place, type Stored, type Timer, type TxOutput, type TxRead, type Usage } from './ports';
import { FEE_BIG_SATS, FEE_SMALL_SATS, IDLE_AT, SURGE_AT, isProject } from './fee';
import { loadChecker, ownDigest, ownShape, placeOfPub, type Checker } from './own';
import { paidWrapper } from './stamp';
import { HASH_BYTES, LID_BYTES, PKH_BYTES, PROOF_BYTES, SEALED_BYTES, SEAT_BYTES, b64, bodyMaxOf, fields, hex, isB64, isTxid, mac, proofHash, unb64, utf8 } from './wire';

/*
 * The guard of a guarded link: it holds the sealed keys of a link's gifts, which it cannot open, and hands them out
 * one at a time by the rule the giver chose. This file is the whole of its judgement and knows no platform: the
 * store, the counts, the windows' entries, the chain, the clock, chance and the caller's network are given to it
 * (`ports.ts`).
 *
 * How a request is answered. What the guard keeps for a link is one record. Every decision is made on the record
 * as it is at that instant, in one go, with nothing awaited between reading it and writing it back (`commit`):
 * the write is a compare-and-swap, and requests of one guard on one link take turns, so a decision is never made
 * on a record somebody else changed. The chain is far away and slow, so it is never asked in the middle of a
 * decision: a decision that needs to know whether a gift is there says which gifts it wants read (`Step.read`),
 * the chain is asked, and the decision is made again from the start on the record as it is by then. A gift that
 * went to somebody else in the meantime is simply not chosen the second time.
 *
 * What it never does: keep a network as it came (only a keyed hash of it), answer with anything secret, log a
 * body, or throw at the caller. Only seats that were handed a gift are kept in the record, so the record stays
 * small, and those who wait in a window are counted against their network before they are let in.
 *
 * The line. When many ask in the same moment only one write of them wins. One who lost the write that would have
 * handed it a gift is listed in the link's line for a short while (`Line`), and whoever next writes the record for a
 * gift of its own hands one, in that same write, to those who stand there, each by the same decision an ask of its own
 * would have met (`serveLine`). They read the record again, as whoever lost a write does, and find their gift.
 *
 * The order gifts go in. Every link hands its gifts out in an order of its own, made by chance when the link is
 * made and never shown (`Rec.o`, `orderOf`), not in the order of their numbers: which gift comes next is the
 * link's own secret, and chance decides who gets the large one. A big link (more than a hundred gifts) keeps the
 * order itself, made by chance once (`Rec.ord`), so that no ask works it out again. Only a record written before
 * there was such an order has none, and goes by its gifts' numbers as it always did.
 *
 * Big links. A guarded link of more than a hundred gifts has neither a board nor a window (`fitsCount`), keeps its
 * order in its record, is counted apart when it is made (BIG_PER_HOUR, and a cap on how many are live, kept by the
 * store), and, where the adapter allows it, has a lighter line (`GuardDeps.light`): one who stands in it looks at a
 * one-row answer until it is served, instead of reading and writing the whole record each time.
 *
 * Names taken ahead. A link with a set time and a draw may take names for the draw before the set time
 * (`rule.early`): a seat that asks with `checkin` in that span is entered in the window of the set time, under the one
 * chance that window ever has, and those who come at the set time are entered beside it as ever. Such a link keeps its
 * window's seats after the draw, so that a seat may be told whether it was in it (`in`), and a little longer the seats
 * whose promise lapsed (`lapsed`); its timed run clears both once nothing more is told of them (`clearAtOf`). Every
 * other link answers and writes as it did before there were names ahead.
 *
 * The board. A giver may let whoever looks see the places of the link's gifts (`rule.board`): those handed out, or
 * all of them. A place is the hash of a public key and opens nothing; the page reads amounts and takers from the
 * chain by it. The board is a list of gifts by their number, with no seat, no network and no time in it, so it
 * never says who was handed which. No request names the gift it wants (`lost` and `more` are about the seat's own
 * gift only), and the share of a network is the same with or without a board.
 */

const DAY = 86400;
const HOUR = 3600;
/**
 * A link whose gifts are all known gone is forgotten this long after the last one went: late visitors of a post
 * still read that nothing is left for a few days, and a reading of "gone" from a node that lags can be put right.
 */
export const KEEP_GONE_SEC = 3 * DAY;
/** How often the timed run looks at a link whose gifts are not all known gone, to forget it once they are. */
export const KEEP_LOOK_SEC = 30 * DAY;
// How long any link is kept, how long one with an end is kept after it, and how many transactions a giver may name:
// shared with the page (`core/guard/rule.ts`).
export { KEEP_ENDED_SEC, KEEP_SEC, TXIDS_MAX };
/**
 * A link nobody paid for (one made before links were registered after their payment) is forgotten once it is this
 * old and every gift was read as not there.
 */
export const KEEP_UNFUNDED_SEC = 2 * HOUR;
/** How often one call decides again (after a chain read, or a write that lost a race) before it says 'busy'. */
export const LOOP_MAX = 50;
/** How many gifts one call may read as not there before it gives up. A gift read as there is never counted. */
export const CHAIN_TRIES = 5;
/** How long a reading of "this gift is there" stands for everybody, so that a crowd does not ask the chain as one. */
export const FRESH_SEC = 20;
/** How old the reading of the funding transactions may be when a look is answered. */
export const LOOK_FRESH_SEC = 30;
/** The most places one step asks the chain about at once, reached only when asks crowd one another. */
export const BATCH_MAX = 16;
/**
 * The same for gifts that have a holder already. What is read of those is never shared between asks (`seek`), so each
 * of a crowd would ask about the same places: two at a time serves the most people with the fewest questions.
 */
export const BATCH_HELD = 2;
/** The most seats one window gathers. Those beyond wait with the others and are served first come afterwards. */
export const ENTRANTS_MAX = 1000;
/** Wrong proofs of one network within a minute, after which it is told 'busy'. */
export const WRONG_PER_MIN = 10;
/** New links of one network within an hour that pay no fee for being made by that network. */
export const NEW_PER_HOUR = 20;
/** Tries at a new link of one network within an hour, counted before the chain is read for any of them. */
export const NEW_TRIES_PER_HOUR = 120;
/**
 * The gifts of a new link that may be read place by place, because no transaction it names pays them (a token, or
 * several top-ups): more than this and the link is not taken.
 */
export const NEW_PLACE_READS = 8;
/** When a cap is nearly full, a link nobody opened is forgotten this long after its start. */
export const IDLE_SEC = 7 * DAY;
/** How often the timed run looks again at a link nobody opened, once its IDLE_SEC are over, to see whether a cap is nearly full. */
export const IDLE_LOOK_SEC = 7 * DAY;
/** A link registered after its payment has its transactions read again by the timed run this long after it was made. */
export const CHECKS_SEC: readonly number[] = [HOUR, DAY, 7 * DAY];
/** Wrong passwords of one network at one link: this many in ten minutes, and this many in six hours. */
export const PW_SHORT = 10;
export const PW_SHORT_SEC = 600;
export const PW_LONG = 30;
export const PW_LONG_SEC = 21600;
/** How long a reading of "not there" stands for a gift nobody was handed: such gifts are not asked about by every ask. */
export const EMPTY_SEC = 60;
/** How long the chain and the store are waited for, when the adapter does not say: then the chain is 'unknown' and the store 'busy'. */
export const CHAIN_MS = 4500;
export const STORE_MS = 5000;
/**
 * After a write that lost to another guard's, the record is read again only after a short wait, made by chance
 * and longer with each loss: between AGAIN_MS and twice as much the first time, four times the second, and never
 * more than AGAIN_MOST_MS. Guards that lost together then come back one after another and not all at once, so
 * that most of them write at their next try. AGAIN_ALL_MS is per decision: each decision on a record (one
 * `commit`) waits no longer than that in all its tries together, which is less than the guard waits for a
 * single call to the store; past it, that decision reads again at once as before. A request that makes several
 * decisions may wait that long for each.
 */
export const AGAIN_MS = 20;
export const AGAIN_MOST_MS = 150;
export const AGAIN_ALL_MS = 2000;
/**
 * The line of a link: how long one who joined stands in it, in seconds, and the most one write reads of it and so
 * hands a gift to. Both keep the work of one write small, whoever asks.
 */
export const LINE_SEC = 20;
export const LINE_SERVE = 25;
/** The same most for a big link with the lighter line: one write hands out more, so that a crowd of a thousand is served in a few. */
export const LINE_SERVE_BIG = 100;
/**
 * The lighter line of a big link. One who stands in it looks, before it reads the record, at whether it still stands
 * there and whether the record was written (`Line.peek`): every LOOK_MS and a part of it more by chance (up to four
 * times as much as the looks go on), at most LOOKS_MOST times in a row and LOOKS_ALL times in one request. It reads
 * the record when it has left the line (it was served, or passed over), or when the record was not written for
 * LOOK_STILL looks in a row: whoever is served is out of the line by then, and it tries a write of its own.
 * LOOK_ALL_SEC after the request came, it looks no more and tries one write, and a write of it that loses after then
 * is answered "busy", so that the answer reaches the page while it still waits (GUARD_WAIT_MS on the page is 15
 * seconds).
 */
export const LOOK_MS = 200;
export const LOOKS_MOST = 12;
export const LOOKS_ALL = 20;
export const LOOK_STILL = 2;
export const LOOK_ALL_SEC = 9;
/** New big links of one network within an hour (beside NEW_PER_HOUR, which counts them too). */
export const BIG_PER_HOUR = 3;
/**
 * The gifts of a big link never seen paid that are read before it is forgotten: the first ones. Its one payment pays
 * them in the order of their numbers, so a link whose first ten are not there was never paid.
 */
export const UNPAID_BIG_READ = 10;
/** The most requests that wait their turn at one link; one more is told 'busy'. */
export const QUEUE_MAX = 500;
/** How long a reading of the giver's transactions that failed is not tried again. */
export const TX_FAIL_SEC = 30;
/**
 * How old the reading of the giver's transactions may be when a seat says its gift is lost: within this floor the
 * transactions are read once for the link, and the gift's own place is asked instead, which is one question and is
 * always asked of the chain itself. So "lost" is always answered from the chain as it is now, at a small cost.
 */
export const LOST_FRESH_SEC = 3;
/**
 * How long a reading of "not there" stands for a gift that was handed out and that no transaction of the giver
 * answers for. After this long the place is read again by an ask that looks for a gift to hand out, so that one
 * reading from a node that lags is put right while the people of a link are still coming. Ten minutes, because
 * most gifts called gone are truly gone and stay so: each then costs a link one question in that time at the most.
 */
export const GONE_AGAIN_SEC = 600;
/** How long a day's count of registrations is kept (`d:` of `Marks`): eight days, so that a whole week can be read. */
export const DAY_COUNT_SEC = 8 * 86400;
/**
 * What the guard counts by day about new links, where a first gift's signature is asked for (`GuardDeps.proof`):
 * a link made; a signature right, missing, wrong, or one the checker could not judge; and a link the rules of binding
 * that go with the signature refuse (or, under 'try', would refuse), for want of a payment to bind it to, or of a fee
 * payment of its own.
 */
export type DayWord = 'taken' | 'proof-ok' | 'proof-none' | 'proof-wrong' | 'proof-error' | 'bind-unfunded' | 'bind-fee';
/** How long the chance of a link's order is (`Rec.o`). */
const ORDER_BYTES = 16;

export type Refused = 'bad' | 'unknown' | 'exists' | 'password' | 'network' | 'busy' | 'unfunded' | 'full' | 'fee' | 'far';

/** One gift as it is handed out: which, its sealed key, its place. */
export interface WireGift {
    readonly i: number;
    readonly sealed: string;
    readonly pkh: string;
}

export interface Look {
    readonly when: RuleWhen;
    /** How long a window lasts, 0 for none; and when the one that is open now ends, or null. */
    readonly windowSec: number;
    readonly windowEnd: number | null;
    readonly perNet: number;
    readonly password: boolean;
    /** How many gifts the link was made with. */
    readonly count: number;
    /** Gifts that are still there. `exact`: read from the transactions that paid for them; else as far as the guard has learned. */
    readonly left: number;
    readonly exact: boolean;
    /**
     * Gifts nobody was handed yet (and that are not known gone); with `each` or `after`, less those a draw promised. 0
     * once the link hands out nothing more (`after` 'stop', or past its end): what is left is the giver's.
     */
    readonly free: number;
    /** The next moment something happens (the set time, the next round, the end of a window), or null. */
    readonly next: number | null;
    /**
     * The guard's own clock at this answer, in whole seconds. Every moment the guard names (`next`, `windowEnd`, a
     * `wait`, an `until`, a `held`) is a moment of this clock: a page counts down to them by it, never by its
     * device's, which may be minutes off and would then ask before the time or miss a short window.
     */
    readonly now: number;
    /** Only when the giver's rule has a board: the gifts it shows, by their number. Never there otherwise. */
    readonly board?: readonly BoardGift[];
    /**
     * Only when the giver chose another length than the usual one (HOLD_SEC): how long a handed gift is kept for its
     * receiver, and a draw's winner has to come. A length of the rule and no moment: it says nothing of any gift.
     */
    readonly holdSec?: number;
    /** The rule's two choices about rounds, and its choice for a browser, each only when the rule has it. */
    readonly each?: 'round';
    readonly after?: 'free' | 'stop';
    readonly seat?: 'any';
    /**
     * Only when the rule has one: its end, from which nobody new is handed a gift. A moment of its own: `next` never
     * counts down to it, so that a page that does not know the field reads the look as it always did.
     */
    readonly end?: number;
    /** Only when the rule takes names ahead: how long before the set time it takes them, in seconds (`rule.early`). */
    readonly early?: number;
    /**
     * Only when the guard read it: the priced wrapper whose stamp it read in the link's own payment when the link was
     * made (`stamp.ts`). The page shows it before a gift is handed out when it is the link's wrapper; the gift's own
     * screen still reads the chain.
     */
    readonly wrapper?: string;
}

/**
 * One gift on the board: its number and its place, and nothing else of it. `given` comes only where the rule shows
 * every gift (`all`), to tell those handed to somebody from the others; where only the gifts handed out are shown
 * (`given`), every one listed is such a gift and the field is left out.
 */
export interface BoardGift {
    readonly i: number;
    readonly pkh: string;
    readonly given?: boolean;
}

/**
 * Every answer of the guard. `refused`: 'bad' a body that is not one; 'unknown' no such link, or a wrong proof (one
 * answer for both, and for a link that was forgotten or dropped); 'exists' another body for a link's name that is
 * or was taken; 'password' a wrong password, or a network that has to wait after too many (`until`); 'network' this
 * network has had its share (`until`, only on a link whose rule has `each` or `after`: when it may have more); 'busy' try again in a moment; 'unfunded' the gifts are not there (not paid for yet);
 * 'full' the window that is open holds as many as it can, and this seat is not in its draw (`until`: its end); for
 * `new` and `quote`, the server holds as many links as it may; 'fee' a new link is taken only with the server's fee
 * paid, `fee` sats, which its transactions do not pay; 'far' a new link would start further ahead than a guarded
 * link may (`START_AHEAD_SEC`). `quote`: whether a new link of so many gifts would be taken
 * now (`full`), and the fee it would pay (0 for none).
 * `gift` comes with every place of the link (the page must never send a gift to another gift of the same link),
 * and with `gone` when the guard reads that this seat's gift is no longer there. `held`: until when the gift is
 * kept for this seat alone (the moment it was first handed out and the link's hold, `holdOf`), told only to the
 * seat it was first handed to and only while the gift is not read as gone; a second holder, who was never promised
 * it, is told none. The moment may be past: the hold is then over. `more`, only on a link whose rule has `each` or
 * `after`, or `seat`, and only with `gone`: from when this seat may be handed another (now: at once); left out, never.
 * `wait`: ask again at that moment; with `draw` when the seat was entered in the draw of the window that ends then;
 * with `kept` when every gift is handed out and the moment is the first at which one of them, still there, is no
 * longer kept for its receiver alone (always a moment after this answer; it promises nothing: the receiver may take
 * the gift home before, and whoever asks first then is served). No gift is named, and no other moment.
 * `lost`: 'taken' the gift is gone and there is no other for this seat (nobody else was offered it: the seat itself
 * took it or the giver took it back; or the one other gift there is for it, or for this seat, was given); 'there' it
 * is not lost at all; 'unheld' this seat was never handed that gift.
 * `none` comes with `over` once the link hands out nothing more to anybody new (`after` 'stop', or past the rule's `end`).
 * `drawn`: the counts of the newest draw (`Drawn`), on an answer that follows it: on every `wait` without `draw`, while
 * that draw's winners may still come for their gifts and no newer window has opened; and on a gift handed by that
 * draw's promise. Never on a look, a refusal, `none`, a gift handed first come, or a gift handed before.
 * Only on a link whose rule takes names ahead (`rule.early`): `in`, with `drawn`, on a wait or a gift of the seat that
 * was in that draw (never on a wait of one that was not, nor where the guard could not read it: the numbers are then
 * left out); and `lapsed`, on `none` to a seat whose promise of that draw was let lapse, for one hold after it lapsed.
 */
export type Answer =
    | { readonly ok: true }
    | { readonly refused: Refused; readonly until?: number; readonly fee?: number }
    | { readonly quote: { readonly fee: number; readonly full: boolean; readonly own?: true } }
    | { readonly look: Look }
    | { readonly gift: WireGift; readonly places: readonly string[]; readonly gone?: true; readonly held?: number; readonly more?: number; readonly drawn?: Drawn; readonly in?: true }
    | { readonly wait: number; readonly draw?: true; readonly kept?: true; readonly drawn?: Drawn; readonly in?: true }
    | { readonly none: true; readonly over?: true; readonly lapsed?: true }
    | { readonly lost: 'taken' | 'there' | 'unheld' };

/**
 * What a draw comes to, in numbers alone: no seat, no network, no rank and no order. `end`: the end of its window, the
 * moment its seats were told to ask again at (a page knows its own draw by it). `entries`: the seats it drew among,
 * each once (a window lets a network in only as often as it could still be handed a gift, and holds ENTRANTS_MAX).
 * `gifts`: how many it could promise, by the room there was when it was made. `holding`: gifts in somebody's hands at
 * this answer, counted for it: handed to a seat and not known gone, or promised by a draw and still kept.
 */
export interface Drawn {
    readonly end: number;
    readonly entries: number;
    readonly gifts: number;
    readonly holding: number;
}

/** What a request says beside its body. `own`: the page can have a new link's first gift sign for it (`own.ts`). */
export interface Asked {
    readonly own?: boolean;
}

export interface Guard {
    /** One request: which operation, the body as it was parsed from JSON, and the caller's network. Never throws. */
    handle(op: string, body: unknown, net: string, how?: Asked): Promise<Answer>;
    /** The same from the body's text: too long, or not JSON, is 'bad' before anything else is done. */
    handleText(op: string, text: string, net: string, how?: Asked): Promise<Answer>;
    /**
     * For the host's own timed run, never for a request: apply to one link the rules by which the guard forgets
     * (a link 400 days old; one whose last gift has been known gone for thirty days; one never seen paid, old
     * enough, and read as not there gift by gift), exactly as a request that came by would, so that a link nobody
     * asks about ends when its time has come. Nothing is proved and nothing of the link is told; nothing is handed
     * out or promised. 'gone' when no record is kept under the name (it was deleted now or before, or never was).
     * Otherwise the moment, by the guard's clock in seconds, at which it is next worth calling for this link: the
     * earliest at which one of the rules could newly apply (a day from now where that cannot be told). What is left
     * of a forgotten link keeps its name taken and is answered with the moment its 400 days end. A chain or a
     * store that fails or is late changes nothing and is answered with an hour from now. Never throws.
     */
    tidy(lid: string): Promise<'gone' | number>;
}

/*
 * The record of one link, as JSON. The names are short because it is written whole on every hand-out.
 * Gift i is `sealed[i]`, `pkh[i]` and `st[i]`. A gift's state: `a` when it was first handed out; `h` the seats it
 * was handed to (one, or two once the first let the link's hold pass; numbers into `seats`); `x` when it is read as gone
 * (taken off again when it is read as there); `y` when the place of a gift that was handed out was last read as
 * empty (such a reading is made again once it is GONE_AGAIN_SEC old); `s` when it was last read as there; `m` when a gift nobody was handed
 * was last read as not there; `c` when one of the giver's transactions pays it; `t` when those transactions say it
 * is spent and nobody was handed it (its place is read once before it is called gone); `u` when its place holds a
 * coin those transactions do not explain (it is then read place by place); `r` once a seat that lost it was given
 * another in its stead.
 * A seat: its name, its network (a number into `nets`: the one it was first handed a gift on, the only one it is
 * ever counted against), the gift it holds now, how many gifts count against its network, and a mark once it was
 * given a gift in the stead of one it lost. Where the rule counts each round for itself (`each`), also the round of
 * the last gift it was handed (a draw's winner: the round of the draw); no other row has that field. Where a browser
 * may have one gift after another as well (`seat`), also how many gifts counted against its network it had in that
 * round; a row without it had one.
 */
interface GiftState {
    a?: number;
    h?: number[];
    x?: 1;
    y?: number;
    s?: number;
    m?: number;
    c?: 1;
    t?: 1;
    u?: 1;
    r?: 1;
}
type SeatRow = [id: string, net: number, gift: number, counted: number, replaced?: 0 | 1, round?: number, inRound?: number];
type Slot = [seat: string, net: string];
/** What a draw promised: gifts kept for `s` until `u`, and counted against their networks until `d`. */
interface Win {
    u: number;
    d: number;
    s: Slot[];
}
interface Rec {
    v: 1;
    made: number;
    k: string;
    p: string;
    g: string;
    rule: Rule;
    sealed: string[];
    pkh: string[];
    st: GiftState[];
    seats: SeatRow[];
    nets: string[];
    /** When a gift was first read as there; 0 before. */
    f: number;
    /** When the last gift became known gone; 0 while one is not. */
    z: number;
    /** Where the search for a free gift starts: it moves past gifts read as not there, so they hold nobody up. */
    q: number;
    /** The window that is open, or closed and not yet drawn: its moment and its chance. Who waits is in `Entries`. */
    rel?: { t: number; seed: string };
    /**
     * The moment of the newest window this link has opened. A window is opened once and never after a newer one,
     * so a window has one chance for as long as the record lives, and every seat in it is ranked under that one.
     */
    rw?: number;
    wins?: Win[];
    /**
     * The newest draw in numbers (`Drawn`), kept from its `settle` on: the end of its window (`e`), how many seats it
     * drew among (`n`) and how many gifts it had room for (`k`). Written over by the next draw and never taken off: it
     * is told only while that draw's winners may come (`withDrawn`), and a stale one matches no window a page was in.
     */
    dr?: { e: number; n: number; k: number };
    /**
     * Only where names are taken ahead (`rule.early`): the seats whose promise of the draw lapsed uncalled for, kept
     * without their networks until their timed clear (`clearAtOf`), so that each may be told so (`Answer.lapsed`). `cl`:
     * the window's seats and these were cleared.
     */
    lw?: string[];
    cl?: 1;
    /** The transactions the giver named as paying for the gifts, and when they were last read. */
    tx?: string[];
    rt?: number;
    /** On a link never seen paid and old enough to forget: how many gifts were read as not there, from the first. */
    e?: number;
    /**
     * The chance the link's gifts are put in order by, to be handed out (`orderOf`): 16 bytes, made with the link.
     * Never shown. Only a record written before every link had one is without it, and a big link, which has `ord`.
     */
    o?: string;
    /**
     * A big link's order itself: the gifts' numbers in the order they are handed out in, made by chance once with the
     * link (`orderOf`). Never shown.
     */
    ord?: number[];
    /** The priced wrapper the link's payment was read as stamped for when the link was made (`paidWrapper`). Never changed after. */
    w?: string;
}
/** What is left of a link that was dropped or forgotten: its name stays taken until the link would have ended. */
interface Dead {
    v: 1;
    dead: 1;
    made: number;
}

type Fact = 'funded' | 'empty' | 'unknown';
/** One reading of a place: what it said, and when it was made (a reading kept in memory is as old as it is). */
interface Seen {
    readonly fact: Fact;
    readonly at: number;
    /** The chain itself was asked for this reading while this call waited: it is not one remembered from before. */
    readonly real?: true;
}

/** One reading of a record on its way to an answer: `dirty` once it must be written back, `kill` to end the link. */
interface Ctx {
    readonly rec: Rec;
    readonly now: number;
    dirty: boolean;
    kill: boolean;
}

/** What a request brings to a decision, beside the record. */
interface Query {
    readonly seat: string;
    readonly tag: string;
    readonly lost: number | null;
    /** The gift this seat had and is done with: it asks for another. */
    readonly more: number | null;
    /** This call has itself read the giver's transactions, just now, and the record holds what they said. */
    readonly txNow: boolean;
    /** What this call has read on the chain, by gift. */
    readonly known: ReadonlyMap<number, Seen>;
    /** Those who waited in the window of `t`, once this call has fetched them. */
    readonly draw: { readonly t: number; readonly list: readonly (readonly [string, string])[] } | null;
    /** How many gifts to ask the chain about in one step. */
    readonly batch: number;
    /** How many gifts this call has read as not there. */
    readonly spent: number;
    readonly seed: () => string;
    /** Where each gift stands in the order they are handed out in. Null (an old record only): by their numbers. */
    readonly order: readonly number[] | null;
    /** The same the other way about: the gifts, in that order. */
    readonly turns: readonly number[] | null;
    /** For one who stands in the line: only a gift nobody was handed, never one that has a holder. */
    readonly freeOnly?: true;
    /** A seat that puts its name in the draw of the set time, while names are taken ahead of it (`aheadOf`). */
    readonly checkin?: true;
}

/**
 * What a decision comes to: an answer, or what it must know first. `won`: the answer hands a gift a draw promised to
 * this seat, and this is the moment of that draw (`drawOf`).
 */
type Step =
    | { readonly answer: Answer; readonly enter?: { readonly t: number; readonly end: number; readonly most: number; readonly rank: string; readonly net: string }; readonly won?: number }
    | { readonly read: number[]; readonly real?: true }
    | { readonly draw: number };

const BAD: Answer = { refused: 'bad' };
const BUSY: Answer = { refused: 'busy' };
const UNKNOWN: Answer = { refused: 'unknown' };
const NONE: Answer = { none: true };
const OVER: Answer = { none: true, over: true };
const NETWORK: Answer = { refused: 'network' };
const OK: Answer = { ok: true };

const own = (o: object, f: string): boolean => Object.prototype.hasOwnProperty.call(o, f);

/** A gift nobody was handed, and not known gone; and how many of them a link has. */
const unhanded = (s: GiftState): boolean => !s.x && !s.h;
// Plain loops: a write that serves the line of a big link counts a thousand gifts once for each seat it serves.
function freeCount(rec: Rec): number {
    let n = 0;
    for (const s of rec.st) if (!s.x && !s.h) n++;
    return n;
}
function handedEver(rec: Rec): number {
    let n = 0;
    for (const s of rec.st) if (s.a !== undefined) n++;
    return n;
}
/** Gifts a draw promised and that are still kept for their winners. */
const reserved = (rec: Rec, now: number): number => (rec.wins ?? []).reduce((n, w) => n + (w.u > now ? w.s.length : 0), 0);
/**
 * Gifts in somebody's hands now: handed to a seat and not known gone (its hold may be over: nobody took it home that
 * the guard knows of), and those a draw promised and still keeps for their winners.
 */
function holding(rec: Rec, now: number): number {
    let n = 0;
    for (const s of rec.st) if (s.h !== undefined && !s.x) n++;
    return n + reserved(rec, now);
}

/** When a record ends, whatever it holds: a link, or what is left of one that was forgotten. */
const endsAt = (rec: { made: number }): number => rec.made + KEEP_SEC;

/**
 * From when a link never seen paid is read gift by gift, to be forgotten if none is there: from when it was made, for
 * a timed link too. Such a record was made before links were registered after their payment; none is made now.
 */
function unpaidAt(rec: Rec): number {
    return rec.made + KEEP_UNFUNDED_SEC;
}

/** Does a link that starts at `t` start further ahead of `now` than a guarded link may? A day more is allowed for a clock that is off. */
const tooFar = (t: number, now: number): boolean => t > now + START_AHEAD_SEC + DAY;

/** When a link's gifts may first be handed out: its set time, or when it was made. */
const startOf = (rec: Rec): number => (rec.rule.when.kind === 'now' ? rec.made : Math.max(rec.made, rec.rule.when.t));

/**
 * The giver took every gift back before anyone was handed one: no gift was ever handed out, every gift is paid by
 * the giver's named transactions, and every such output is spent. Nobody holds any gift's key then, and the record
 * is ended.
 */
function takenBack(rec: Rec): boolean {
    return rec.tx !== undefined && rec.st.length > 0 && rec.st.every(s => s.a === undefined && s.c === 1 && !s.u && (s.t === 1 || s.x === 1));
}

/**
 * Has anyone opened the link: was a gift handed out and then taken from its place? A gift handed out whose place the
 * giver's transactions do not cover (it was read place by place) counts as taken, since nothing here would see it go.
 */
function opened(rec: Rec): boolean {
    return rec.st.some(s => s.a !== undefined && (s.x === 1 || s.c !== 1));
}

/** From when a paid link nobody opened (`opened`) may be forgotten while a cap is nearly full; never once it was opened. */
function idleFrom(rec: Rec): number {
    if (rec.f === 0 || opened(rec)) return Infinity;
    return startOf(rec) + IDLE_SEC;
}

/** Is the cap of this kind of link more than IDLE_AT percent full (for a big link, either cap)? */
function nearlyFull(u: Usage, big: boolean): boolean {
    const over = (n: number, most: number): boolean => most > 0 && Number.isFinite(most) && n * 100 > most * IDLE_AT;
    return over(u.live, u.liveMost) || (big && over(u.big, u.bigMost));
}

/**
 * A seat's place in a window's draw: the keyed hash of the seat under the window's own chance, as 64 hexadecimal
 * characters. Smaller comes first. Null when either is not what it must be (a damaged record).
 */
function rankOf(seed: string, seat: string): string | null {
    const key = unb64(seed, 16);
    const name = unb64(seat, SEAT_BYTES);
    return key && name ? hex(mac(key, name)) : null;
}

/**
 * Where each gift of a link stands in the order its gifts are handed out in (`order`), and the gifts in that order
 * (`turns`): the gifts' numbers ranked by a keyed hash under a value made by chance for this link and kept in its
 * record alone (`Rec.o`), or, for a big link, the order made by chance and kept as it is (`Rec.ord`). The order comes
 * from that chance and nothing else: not from the link's name, its places or anything a holder of the link has. The
 * next gift to go is, to everyone, any of those left.
 *
 * Null for a record that has no such value at all: it was written before links had an order, and its gifts go by
 * their numbers, as they did when it was made (where its search stands, `Rec.q`, is counted by number too).
 * 'broken' for a value that is there and is not 16 bytes, or a kept order that is not every gift's number once: the
 * record was damaged. Nothing is handed out by the numbers instead, so that the order stays the link's own secret:
 * the caller is told to try again.
 */
function orderOf(rec: Rec): { order: number[]; turns: number[] } | null | 'broken' {
    const n = rec.pkh.length;
    if (rec.ord !== undefined) {
        const turns = rec.ord;
        if (!Array.isArray(turns) || turns.length !== n) return 'broken';
        const order = new Array<number>(n);
        for (let k = 0; k < n; k++) {
            const i = turns[k];
            if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= n || order[i] !== undefined) return 'broken';
            order[i] = k;
        }
        return { order, turns: [...turns] };
    }
    if (rec.o === undefined) return null;
    const key = unb64(rec.o, ORDER_BYTES);
    if (!key) return 'broken';
    const ranked = rec.pkh.map((_, i) => ({ i, rank: hex(mac(key, utf8(String(i)))) }));
    ranked.sort((x, y) => (x.rank < y.rank ? -1 : x.rank > y.rank ? 1 : x.i - y.i));
    const order = new Array<number>(n);
    ranked.forEach((r, k) => (order[r.i] = k));
    return { order, turns: ranked.map(r => r.i) };
}

/**
 * The board of a link, as its rule allows, or undefined when the rule has none. "Handed out" is one thing only: the
 * gift was handed to a seat (`h`, set with `a` and never taken off again). So a gift stays on the board when its
 * hold has lapsed (it is still its first seat's, and at most offered to a second), when it was read as gone, and
 * when its seat was given another in its stead (then both are handed out). A promise of a draw is no gift yet and
 * is not on it: which gift a winner gets is decided when it comes for it. A gift nobody was handed and read as gone
 * (not paid for, or taken back by the giver) is not handed out either: the chain says what became of it.
 * Against the counts of the same answer: the gifts handed out are `count` less `free` less the gifts nobody was
 * handed that are taken for gone; `left` counts handed and unhanded alike and is not read off the board.
 *
 * What is in it: the gift's number and its place, in the order of the numbers, and nothing else. No seat and no
 * network, so it cannot say who was handed which; no time and no order of handing. The numbers are the giver's
 * shuffled ones and say nothing of the order still to come (`orderOf`). Never a sealed key: the board is for
 * anyone, and a sealed key is for the one seat it is handed to.
 */
function boardOf(rec: Rec): BoardGift[] | undefined {
    const kind = rec.rule.board;
    if (kind === undefined) return undefined;
    const out: BoardGift[] = [];
    rec.st.forEach((s, i) => {
        const given = s.h !== undefined;
        if (kind === 'all') out.push({ i, pkh: rec.pkh[i]!, given });
        else if (given) out.push({ i, pkh: rec.pkh[i]! });
    });
    return out;
}

/** The rule's rounds, where it makes one of the two choices about them (`each`, `after`); null on every other link. */
function chosenRounds(rec: Rec): Extract<RuleWhen, { kind: 'drip' }> | null {
    const { when, each, after } = rec.rule;
    return when.kind === 'drip' && (each !== undefined || after !== undefined) ? when : null;
}

/** The round of a moment, from 0, on a link that counts each round for itself; the last one goes on. Null on any other. */
function roundAt(rec: Rec, s: number): number | null {
    const w = chosenRounds(rec);
    return w === null || rec.rule.each === undefined ? null : Math.min(roundsOf(w, rec.sealed.length) - 1, Math.floor((s - w.t) / w.everySec));
}

/** From when what is left is free for all, or null when the rule says no such thing. */
function freeAt(rec: Rec): number | null {
    const w = chosenRounds(rec);
    return w === null || rec.rule.after !== 'free' ? null : freeFrom(w, rec.sealed.length);
}
/**
 * From when nobody new is handed a gift, or null when the rule says no such thing: the end the giver set, or, with
 * "stop" after the rounds, one gap after the last round began, the moment "free" would be, so that the last round
 * lasts as long as every other. A rule has at most one of the two (`readRule`).
 */
function stopAt(rec: Rec): number | null {
    if (rec.rule.end !== undefined) return rec.rule.end;
    const w = chosenRounds(rec);
    return w === null || rec.rule.after !== 'stop' ? null : freeFrom(w, rec.sealed.length);
}
/** When a link with an end is forgotten: one hold and KEEP_ENDED_SEC after the end; null for a link without one. */
const forgetEndedAt = (rec: Rec): number | null => (rec.rule.end !== undefined ? rec.rule.end + holdOf(rec.rule) + KEEP_ENDED_SEC : null);
const isStopped = (rec: Rec, now: number): boolean => {
    const at = stopAt(rec);
    return at !== null && now >= at;
};
/** A seat that has had a gift may ask for another: the rule makes a choice about rounds, or lets a browser have several. */
const canMore = (rec: Rec): boolean => chosenRounds(rec) !== null || rec.rule.seat !== undefined;
const isFree = (rec: Rec, now: number): boolean => {
    const at = freeAt(rec);
    return at !== null && now >= at;
};

/** The next moment at which somebody who has had their share may have more: the next round, or the free time; null when none is to come. */
function nextShare(rec: Rec, now: number): number | null {
    const w = chosenRounds(rec);
    if (w === null) return null;
    const round = rec.rule.each !== undefined ? nextRound(w, rec.sealed.length, now) : null;
    const free = freeAt(rec);
    return round ?? (free !== null && free > now ? free : null);
}

/**
 * From when a seat whose gift is gone may be handed another (`now`: at once), or null for never. It is only ever
 * handed a gift nobody was handed: with none of those left there is nothing to come for, nor once the link hands out
 * nothing more. Where a browser may have several (`seat`), it is its network's number that says whether it may have
 * one now: other seats on the same network share it.
 */
function moreAt(rec: Rec, row: SeatRow, now: number): number | null {
    if (!canMore(rec) || freeCount(rec) === 0 || isStopped(rec, now)) return null;
    if (isFree(rec, now)) return now;
    if (rec.rule.seat !== undefined) return netCount(rec, rec.nets[row[1]]!, now) < rec.rule.perNet ? now : nextShare(rec, now);
    const round = roundAt(rec, now);
    return round !== null && row[5] !== round ? now : nextShare(rec, now);
}

/** The moment of the draw a promise came from. */
const drawOf = (rec: Rec, w: Win): number => w.u - rec.rule.windowSec - holdOf(rec.rule);

/** A link that takes names ahead of its set time (`rule.early`): from when, and the set time; null for any other. */
function aheadOf(rec: Rec): { readonly from: number; readonly t: number } | null {
    const w = rec.rule.when;
    return rec.rule.early !== undefined && w.kind === 'at' && rec.rule.windowSec > 0 ? { from: w.t - rec.rule.early, t: w.t } : null;
}

/**
 * When a link that takes names ahead has its window's seats cleared, and those whose promise lapsed: two holds after
 * its draw, once every promise, and the word that one lapsed, is over. Null for any other link, and once they are.
 */
function clearAtOf(rec: Rec): number | null {
    const ahead = aheadOf(rec);
    return ahead === null || rec.cl !== undefined ? null : ahead.t + rec.rule.windowSec + 2 * holdOf(rec.rule);
}

/**
 * How many gifts a network has been handed, and has been promised by a draw (a promise let lapse counts a while
 * longer). Where each round is counted for itself, those of the round of the moment `s`: a seat counts the gifts it
 * had in that round (one, unless the rule lets a browser have several), and a promise not called for counts in the
 * round of its draw and in one more.
 */
function netCount(rec: Rec, tag: string, s: number): number {
    const at = rec.nets.indexOf(tag);
    const round = roundAt(rec, s);
    let n = 0;
    if (at >= 0) for (const x of rec.seats) if (x[1] === at) n += round === null ? x[3] : x[5] === round ? (x[6] ?? 1) : 0;
    for (const w of rec.wins ?? []) {
        if (round !== null && round - roundAt(rec, drawOf(rec, w))! > 1) continue;
        for (const e of w.s) if (e[1] === tag) n++;
    }
    return n;
}

/** Refused as a network that has had its share, with when it may have more where that is to come. */
function fullNet(rec: Rec, now: number): Answer {
    const until = nextShare(rec, now);
    return until === null ? NETWORK : { refused: 'network', until };
}

/** How many gifts a drip has let out by now. */
function released(w: Extract<RuleWhen, { kind: 'drip' }>, count: number, now: number): number {
    if (now < w.t) return 0;
    return Math.min(count, w.k * (Math.floor((now - w.t) / w.everySec) + 1));
}

/** When a drip's next round comes that still brings a gift, or null. */
function nextRound(w: RuleWhen, count: number, now: number): number | null {
    if (w.kind !== 'drip') return null;
    if (now < w.t) return w.t;
    const j = Math.floor((now - w.t) / w.everySec);
    return (j + 1) * w.k < count ? w.t + (j + 1) * w.everySec : null;
}

/**
 * The window that is open now: its release moment and its end, or null. A set time releases then; a drip releases
 * at each round that still brings a gift. A window is shorter than a round (the rule says so), so two are never
 * open at once.
 */
function openWindow(rec: Rec, now: number): { t: number; end: number } | null {
    const len = rec.rule.windowSec;
    const w = rec.rule.when;
    if (len === 0 || w.kind === 'now' || now < w.t) return null;
    let t = w.t;
    if (w.kind === 'drip') {
        const j = Math.floor((now - w.t) / w.everySec);
        if (j * w.k >= rec.sealed.length) return null;
        t = w.t + j * w.everySec;
    }
    return now < t + len ? { t, end: t + len } : null;
}

/** How many gifts may newly leave the free ones now: what is free, within what a drip has let out, less what a draw promised. */
function room(rec: Rec, now: number): number {
    const free = freeCount(rec);
    const w = rec.rule.when;
    const budget = w.kind === 'drip' ? released(w, rec.sealed.length, now) - handedEver(rec) : free;
    return Math.min(free, budget) - reserved(rec, now);
}

/**
 * Keep `z`, the moment the last gift went, in step with the gifts. A gift nobody was handed counts as gone once the
 * giver's own transactions show its coins spent: nobody else holds its key.
 */
function fixGone(c: Ctx): void {
    const all = c.rec.st.every(s => s.x || (s.a === undefined && s.c === 1 && !s.u && s.t === 1));
    if (all && c.rec.z === 0) c.rec.z = c.now;
    else if (!all && c.rec.z !== 0) c.rec.z = 0;
    else return;
    c.dirty = true;
}

/**
 * Write what this call read on the chain into the record. A gift read as there is there for everybody for a
 * while (`s`: the moment of the reading itself, never later), and is no longer gone if it was; a gift that was
 * handed out and is read as empty is gone, until it is read as there again: one empty reading from a node that
 * lags is not for ever (its own seat asks again whenever it comes, and `seek` once the reading is old). A gift
 * nobody was handed and read as empty is only remembered as such for a minute.
 */
function absorb(c: Ctx, known: ReadonlyMap<number, Seen>): void {
    const { rec, now } = c;
    for (const [i, { fact, at }] of known) {
        const st = rec.st[i];
        if (!st) continue;
        if (fact === 'funded') {
            if (st.s === undefined || at > st.s) {
                st.s = at;
                c.dirty = true;
            }
            if (st.x || st.m !== undefined || st.y !== undefined) {
                delete st.x;
                delete st.y;
                delete st.m;
                c.dirty = true;
            }
            if (st.t) {
                // The transactions say spent and the place holds a coin: it was paid again by one they do not name.
                delete st.t;
                delete st.c;
                st.u = 1;
                c.dirty = true;
            }
            if (rec.f === 0) {
                rec.f = now;
                delete rec.e;
                c.dirty = true;
            }
        } else if (fact === 'empty') {
            if (st.s !== undefined) {
                delete st.s;
                c.dirty = true;
            }
            if (st.a !== undefined || st.t) {
                if (!st.x || st.t || st.m !== undefined) {
                    st.x = 1;
                    delete st.t;
                    delete st.m;
                    c.dirty = true;
                }
                // When the place of a handed-out gift said so: the reading is made again once it is old (`seek`).
                // The moment is written anew only then: asking after a gone gift again writes nothing.
                if (st.a !== undefined && !within(now, st.y, GONE_AGAIN_SEC)) {
                    st.y = at;
                    c.dirty = true;
                }
            } else if (st.m === undefined || at > st.m) {
                st.m = at;
                c.dirty = true;
            }
        }
    }
    fixGone(c);
}

const within = (now: number, at: number | undefined, span: number): boolean => at !== undefined && now >= at && now - at < span;

/**
 * A reading kept in the record, made less than FRESH_SEC before this request's moment or after it. Requests of one
 * crowd read their clocks a second or so apart and finish in any order, so one may find what another, begun a little
 * later, has just read: that stands for it too. Bounded both ways, so that a reading dated far ahead never counts.
 */
const fresh = (now: number, at: number | undefined): boolean => at !== undefined && Math.abs(now - at) < FRESH_SEC;

/** What is known of gift i right now without asking the chain, or undefined when it must be asked. */
function fact(c: Ctx, q: Query, i: number): Fact | undefined {
    const known = q.known.get(i);
    if (known) return known.fact;
    const st = c.rec.st[i]!;
    if (fresh(c.now, st.s)) return 'funded';
    if (st.a === undefined && within(c.now, st.m, EMPTY_SEC)) return 'empty';
    // A gift the giver's transactions pay, whose output was read as spent a moment ago, is gone without another look.
    if (st.c && st.x && fresh(c.now, c.rec.rt)) return 'empty';
    return undefined;
}

/**
 * The same for a seat that says its gift is lost: only what the chain said in this very call counts (a reading
 * of the place itself, or of the giver's transactions), never what was remembered: "lost" is about this very
 * moment. Where this call did not read the transactions itself (they were read for the link
 * within LOST_FRESH_SEC), the place is asked.
 */
function factNow(c: Ctx, q: Query, i: number): Fact | undefined {
    const known = q.known.get(i);
    if (known) return known.fact;
    const st = c.rec.st[i]!;
    if (st.c && q.txNow && c.rec.rt === c.now) return st.x ? 'empty' : 'funded';
    return undefined;
}

/**
 * A gift that can be handed to this seat now, known to be there: its number, the gifts the chain must be asked
 * about first, or why there is none. Free gifts first, in the link's own order (`orderOf`) from where the search
 * stands; `Rec.q` is a position in that order, not a gift's number (on a record from before links had an order the
 * two are the same). `keep` of them are promised to a draw's winners and are not for others. Only when no gift
 * is free, and only where `held` allows it, a gift that one seat was handed the link's hold ago or longer and that
 * is not known gone, the longest held first: it then has two holders, and never a third. When this call has read as
 * many free gifts as not there as it may, it is told that the gifts are not there, not to try again at once.
 * Gifts with a holder are another matter: 'none' ends the link for a page, so while one of those is neither known gone
 * nor asked about, the answer is 'busy'. That comes to an end: such a call read CHAIN_TRIES gifts as not there, each of
 * which the record then holds as gone (or, nobody having been handed it, as not there for EMPTY_SEC), so the next call
 * starts after them.
 *
 * A gift that has a holder is handed to a second seat only on what the chain says of its place in this very call
 * (`Seen.real`): its holder may have taken it home a moment ago, and what was remembered would not say so. So such a
 * gift is always asked about first (`real`), whatever is remembered of it.
 *
 * `kept`: no gift can be handed now, and every gift is in somebody's hands. The moment is when the first of those
 * still kept for their receiver alone stops being so (`keptUntil`).
 */
function seek(c: Ctx, q: Query, keep: number, held: boolean): number | { read: number[]; real?: true } | { kept: number } | 'none' | 'busy' | 'unfunded' {
    const { rec, now } = c;
    const n = rec.st.length;
    const free = freeCount(rec);
    const need: number[] = [];
    const at = (i: number): number => (q.order ? q.order[i]! : i);
    if (free > 0) {
        if (free - keep <= 0) return 'none';
        // Once round the link's order, from where the search stands.
        const from = rec.q > 0 && rec.q < n ? rec.q : 0;
        for (let k = 0; k < n; k++) {
            const turn = (from + k) % n;
            const i = q.turns ? q.turns[turn]! : turn;
            if (!unhanded(rec.st[i]!)) continue;
            const f = fact(c, q, i);
            if (f === undefined) {
                need.push(i);
                if (need.length >= q.batch) break;
            } else if (need.length > 0) {
                break;
            } else if (f === 'funded') {
                return i;
            } else if (f === 'unknown') {
                return 'busy';
            } else if (rec.q !== (turn + 1) % n) {
                // Read as not there, and never handed out: not paid for yet, or taken back. The search moves on.
                rec.q = (turn + 1) % n;
                c.dirty = true;
            }
        }
        if (need.length > 0) return q.spent >= CHAIN_TRIES ? 'unfunded' : { read: need };
        // Every free gift was read as not there.
        if (rec.f === 0) return 'unfunded';
    }
    if (!held || q.freeOnly) return 'none';
    const hold = holdOf(rec.rule);
    const old = rec.st
        // A gift called gone by an old reading of its place stands in the line too: it is read again, and is
        // chosen only if that reading says it is there after all. Not one the giver's transactions answer for:
        // those are read with every ask.
        .flatMap((s, g) =>
            (!s.x || (!s.c && !within(now, s.y, GONE_AGAIN_SEC))) && s.h?.length === 1 && s.a! + hold <= now && rec.seats[s.h[0]!]![0] !== q.seat ? [g] : [],
        )
        // Gifts handed out in the same second stand as they did when they were free: in the link's order. Those
        // called gone come after all the others, so that asking about them never holds up a gift that is there.
        .sort((x, y) => (rec.st[x]!.x ?? 0) - (rec.st[y]!.x ?? 0) || rec.st[x]!.a! - rec.st[y]!.a! || at(x) - at(y));
    for (const i of old) {
        // Only what the chain said of the place in this call: never a reading remembered, by the record or the guard.
        const seen = q.known.get(i);
        const f = seen?.real ? seen.fact : undefined;
        if (f === undefined) {
            need.push(i);
            if (need.length >= Math.min(q.batch, BATCH_HELD)) break;
        } else if (need.length > 0) {
            break;
        } else if (f === 'funded') {
            return i;
        } else if (f === 'unknown') {
            if (!rec.st[i]!.x) return 'busy';
            // A gift called gone that could not be asked about stays gone, and nothing stands behind it but
            // others of its kind: none of them is for this seat, and the chain is not asked about each in turn.
            break;
        }
    }
    // The gifts whose hold is over come first, and are asked about before anything is said of a later moment.
    if (need.length > 0 && q.spent < CHAIN_TRIES) return { read: need, real: true };
    // One of them was not asked about, and this call may ask no more: it may well be there, so it is not said that
    // there is none. Only for those not known gone: the others are read again now and then, and nobody waits for that.
    if (need.some(i => !rec.st[i]!.x)) return 'busy';
    return keptUntil(c, q, hold);
}

/**
 * No gift can be handed to this seat now. When one is still kept for the seat it was handed to, the moment that
 * ends is worth coming back at: the gift may be handed on then, if it was not taken home. The first such moment is
 * answered, or 'none' when there is no gift to wait for.
 *
 * A gift counts only when it was handed to one seat and no second, that seat is not the one asking, the gift is not
 * known gone, its hold ends after now (never at this very second or before: a moment named is always still to
 * come, so an ask made at it finds the hold over and is not sent back to the same moment), and it is there. "There"
 * is what `fact` says: a reading of this call, or one made for the link within FRESH_SEC. A gift nothing is known
 * of is asked about first, one at a time and within what a call may read as not there (CHAIN_TRIES); one read as
 * not there is passed over. When the chain could not be asked about one, or this call may ask no more, nothing is
 * known: no moment is named, and "none", which a page shows as the end of the link, is not said either. The answer is
 * 'busy', as it is for a gift whose hold is over: a page asks again after a short wait that grows.
 *
 * Only called once every gift whose hold is over has been dealt with (`seek`), so nothing read here is in the way
 * of handing one of those.
 */
function keptUntil(c: Ctx, q: Query, hold: number): { read: number[] } | { kept: number } | 'none' | 'busy' {
    const { rec, now } = c;
    const line = rec.st
        .flatMap((s, g) => (!s.x && s.h?.length === 1 && s.a !== undefined && s.a + hold > now && rec.seats[s.h[0]!]?.[0] !== q.seat ? [g] : []))
        .sort((x, y) => rec.st[x]!.a! - rec.st[y]!.a! || x - y);
    for (const i of line) {
        const f = fact(c, q, i);
        if (f === 'funded') return { kept: rec.st[i]!.a! + hold };
        if (f === 'unknown') return 'busy';
        if (f === undefined) return q.spent < CHAIN_TRIES ? { read: [i] } : 'busy';
    }
    return 'none';
}

/**
 * Gift i as it is answered to `seat`. The seat it was first handed to is told until when it is kept for it alone:
 * a page says that moment to its reader, and after a reload it can only know it from here (it keeps nothing of a
 * link). It says nothing new to that seat, which was there when the gift was handed to it.
 */
function giftAnswer(rec: Rec, i: number, gone: boolean, seat: string): Answer {
    const gift: WireGift = { i, sealed: rec.sealed[i]!, pkh: rec.pkh[i]! };
    if (gone) return { gift, places: rec.pkh, gone: true };
    const st = rec.st[i]!;
    const first = st.a !== undefined && st.h !== undefined && rec.seats[st.h[0]!]?.[0] === seat;
    // Never a moment after the link itself is forgotten.
    return first ? { gift, places: rec.pkh, held: Math.min(st.a! + holdOf(rec.rule), endsAt(rec)) } : { gift, places: rec.pkh };
}

/**
 * Hand gift i to a seat: a seat the record does not hold yet is written with the network it is counted against.
 * `counted` is false for the one gift given in the stead of a gift the guard itself offered to two. `round`: the round
 * a counted gift is of, where each is counted for itself.
 */
function give(c: Ctx, i: number, seat: string, tag: string, counted: boolean, round: number | null): Answer {
    const { rec, now } = c;
    let at = rec.seats.findIndex(s => s[0] === seat);
    if (at < 0) {
        let net = rec.nets.indexOf(tag);
        if (net < 0) net = rec.nets.push(tag) - 1;
        at = rec.seats.push([seat, net, i, 0]) - 1;
    }
    const row = rec.seats[at]!;
    row[2] = i;
    if (counted) {
        row[3]++;
        if (round !== null) {
            row[4] ??= 0;
            // How many this seat had in the gift's round, counted before the round is written over (`netCount`).
            if (rec.rule.seat !== undefined) row[6] = row[5] === round ? (row[6] ?? 1) + 1 : 1;
            row[5] = round;
        }
    }
    const st = rec.st[i]!;
    if (st.h) st.h.push(at);
    else {
        st.h = [at];
        st.a = now;
    }
    c.dirty = true;
    return giftAnswer(rec, i, false, seat);
}

/**
 * Close a window: take those who waited in the order made by chance (the keyed hash of the seat under the release's
 * own random value, so the order has nothing to do with who asked first) and promise a gift to as many as there is
 * room for and their networks allow. The order is not made here: each seat was ranked when it entered (`rankOf`,
 * in `grant`) and `Entries.all` gives the seats by their ranks, so closing a window costs no hash and no sorting
 * however many waited. A seat is counted once, the first time it comes in the list, and a line that is no entry is
 * passed over. A promise is no gift yet: the winner is handed one, known to be there at that
 * moment, when it asks again. A promise not called for within the link's hold (`holdOf`: the same length a handed
 * gift is kept for) lapses, and then still counts against its
 * network until the window of the next release has closed, so that a network's share holds from one round to the
 * next.
 */
function settle(c: Ctx, list: readonly (readonly [string, string])[]): void {
    const { rec, now } = c;
    const rel = rec.rel!;
    delete rec.rel;
    // A record written before windows were marked as opened is marked here: this window is never opened again.
    if (!(rec.rw !== undefined && rec.rw >= rel.t)) rec.rw = rel.t;
    c.dirty = true;
    const until = rel.t + rec.rule.windowSec + holdOf(rec.rule);
    if (now >= until) return;
    const line: Slot[] = [];
    const seen = new Set<string>();
    for (const e of list) {
        if (!isB64(e[0], SEAT_BYTES) || typeof e[1] !== 'string' || seen.has(e[0])) continue;
        seen.add(e[0]);
        line.push([e[0], e[1]]);
    }
    const most = room(rec, now);
    const won: Slot[] = [];
    const more = new Map<string, number>();
    for (const e of line) {
        if (won.length >= most) break;
        const n = more.get(e[1]) ?? 0;
        if (netCount(rec, e[1], rel.t) + n >= rec.rule.perNet) continue;
        more.set(e[1], n + 1);
        won.push(e);
    }
    // The draw in numbers, in the write that makes it (no write of its own), and kept when nobody won too: how many
    // seats it drew among and how many gifts it had room for, never who. Not above, where the draw comes after its
    // winners could have come for their gifts and nothing of it is ever told.
    rec.dr = { e: rel.t + rec.rule.windowSec, n: line.length, k: Math.max(0, most) };
    if (won.length === 0) return;
    let debt = until;
    const w = rec.rule.when;
    if (w.kind === 'drip') {
        const j = Math.floor((until - w.t) / w.everySec) + 1;
        if (j * w.k < rec.sealed.length) debt = w.t + j * w.everySec + rec.rule.windowSec;
        // Each round counted for itself: to the end of the round after the draw's.
        if (rec.rule.each !== undefined) debt = Math.max(until, rel.t + 2 * w.everySec);
    }
    (rec.wins ??= []).push({ u: until, d: debt, s: won });
}

const word = (r: { read: number[]; real?: true } | { kept: number } | 'none' | 'busy' | 'unfunded'): Step =>
    typeof r === 'string' ? { answer: r === 'none' ? NONE : { refused: r } } : 'kept' in r ? { answer: { wait: r.kept, kept: true } } : r;

/** A draw's promise to this seat that still stands. */
const winOf = (rec: Rec, seat: string, now: number): Win | undefined => rec.wins?.find(x => x.u > now && x.s.some(e => e[0] === seat));

/** Whether a seat holds a gift at the link: one it was handed, or one a draw's promise still keeps for it. */
const holds = (rec: Rec, seat: string, now: number): boolean => rec.seats.some(s => s[0] === seat) || winOf(rec, seat, now) !== undefined;

/**
 * A seat that wants a gift it does not have: by the rule's time, its window, its network's share, and what is
 * free. `instead` is the gift this seat lost in a race the guard made: the gift it is given then is not counted
 * against its network, is the only one given for that lost gift and the only one this seat is ever given so, and
 * comes from the free gifts alone: what another seat holds stays that seat's. `again`: this seat has had a gift, which
 * is gone, and may have another (`moreAt`): it too comes only from those nobody was handed, by a draw's promise as well,
 * so that nobody who has had one is ever a second holder. A promise that cannot be kept so is over.
 */
function grant(c: Ctx, q: Query, tag: string, instead: number | null, again = false): Step {
    const { rec, now } = c;
    const w = rec.rule.when;
    const handed = (i: number, net: string, at: number): { readonly answer: Answer } => {
        const answer = give(c, i, q.seat, net, instead === null, roundAt(rec, at));
        if (instead !== null) {
            rec.st[instead]!.r = 1;
            rec.seats.find(s => s[0] === q.seat)![4] = 1;
        }
        return { answer };
    };

    // A draw's winner is past every other question: its place was counted when it won.
    const win = instead === null ? winOf(rec, q.seat, now) : undefined;
    if (win) {
        const r = seek(c, q, 0, !again);
        const over = again && r === 'none';
        if (typeof r !== 'number' && !over) return word(r);
        const entry = win.s.find(e => e[0] === q.seat)!;
        win.s = win.s.filter(e => e !== entry);
        rec.wins = rec.wins!.filter(x => x.s.length > 0);
        if (rec.wins.length === 0) delete rec.wins;
        // Marked as the draw's: its counts may go with this gift (`withDrawn`).
        if (typeof r === 'number') return { ...handed(r, entry[1], drawOf(rec, win)), won: drawOf(rec, win) };
        c.dirty = true;
        return { answer: NONE };
    }

    // The link's end has passed, or the rounds are over and the giver chose to stop: nobody new is handed a gift. What a draw promised (above), and
    // the one gift owed in the stead of one the guard itself offered twice, are still handed: the latter for one hold
    // after the stop, and not later.
    if (isStopped(rec, now) && (instead === null || now >= stopAt(rec)! + holdOf(rec.rule))) return { answer: OVER };
    // Before the set time nothing is handed out. A seat that puts its name in, while names are taken ahead of it, is
    // entered in the set time's window as if it were open: the same window, the same chance, the same draw.
    const ahead = q.checkin === true && instead === null ? aheadOf(rec) : null;
    if (w.kind !== 'now' && now < w.t && (ahead === null || now < ahead.from)) return { answer: { wait: ahead === null ? w.t : ahead.from } };
    const open = openWindow(rec, now) ?? (ahead !== null && now < ahead.t ? { t: ahead.t, end: ahead.t + rec.rule.windowSec } : null);
    if (open) {
        // Nothing is handed out while a window is open; one who lost a gift waits for its end like everyone.
        if (instead !== null) return { answer: { wait: open.end } };
        // A network is let into a window only as often as it could still be handed a gift.
        const most = rec.rule.perNet - netCount(rec, tag, now);
        if (most <= 0) return { answer: fullNet(rec, now) };
        if (rec.rel?.t !== open.t) {
            // A window is opened once, and never one that is not newer than every window opened before: its
            // chance is made here and stays its only one, so all its seats are ranked under the same chance. A
            // request that read the clock before the record moved on is told to ask again.
            const newest = rec.rw ?? rec.rel?.t;
            if (newest !== undefined && open.t <= newest) return { answer: BUSY };
            rec.rel = { t: open.t, seed: q.seed() };
            rec.rw = open.t;
            c.dirty = true;
        }
        // The seat's place in the draw is made now, by the request that brings the seat, from the chance of the
        // very window it enters: the one in the record this decision is made on and written with.
        const rank = rankOf(rec.rel.seed, q.seat);
        if (rank === null) return { answer: BUSY };
        // `draw`: this seat is in the draw of this window (the answer is given only once it is entered). Every other
        // wait (the set time, the next round, a promise that lapses) is without it, and a page says "you are in
        // this draw" on this word alone: it cannot tell the kinds of wait apart by their moments.
        return { answer: { wait: open.end, draw: true }, enter: { t: open.t, end: open.end, most, rank, net: tag } };
    }

    if (instead === null && !isFree(rec, now) && netCount(rec, tag, now) >= rec.rule.perNet) return { answer: fullNet(rec, now) };
    if (freeCount(rec) > 0 && room(rec, now) <= 0) {
        // Gifts are there, and not for this seat yet: the next round brings more, or a promise lapses.
        const lapse = (rec.wins ?? []).reduce<number | null>((t, x) => (x.u > now && (t === null || x.u < t) ? x.u : t), null);
        const round = nextRound(w, rec.sealed.length, now);
        const next = lapse === null ? round : round === null ? lapse : Math.min(lapse, round);
        return { answer: next !== null ? { wait: next } : NONE };
    }
    const r = seek(c, q, reserved(rec, now), instead === null && !again);
    return typeof r === 'number' ? handed(r, tag, now) : word(r);
}

/** What an ask with good proofs comes to, on one reading of the record. */
function decide(c: Ctx, q: Query): Step {
    const { rec, now } = c;
    absorb(c, q.known);
    if (rec.wins) {
        const live = rec.wins.filter(x => x.d > now);
        if (live.length !== rec.wins.length) {
            c.dirty = true;
            // Where names are taken ahead, the seats a lapsed promise still named are kept a while, without their
            // networks, so that each may be told its promise lapsed (`Answer.lapsed`): only until the timed clear,
            // and never once it was made, so that what it cleared does not come back.
            const clearAt = clearAtOf(rec);
            if (clearAt !== null && now < clearAt) for (const x of rec.wins) if (x.d <= now) for (const e of x.s) if (!(rec.lw ??= []).includes(e[0])) rec.lw.push(e[0]);
            if (live.length > 0) rec.wins = live;
            else delete rec.wins;
        }
    }
    if (rec.rel && now >= rec.rel.t + rec.rule.windowSec) {
        if (q.draw?.t !== rec.rel.t) return { draw: rec.rel.t };
        settle(c, q.draw.list);
    }

    const row = rec.seats.find(s => s[0] === q.seat);
    if (q.lost !== null) {
        if (!row || row[2] !== q.lost) return { answer: { lost: 'unheld' } };
        // The chain is asked now, whatever was read a moment ago: "lost" is about this moment.
        const f = factNow(c, q, q.lost);
        if (f === undefined) return { read: [q.lost], real: true };
        if (f === 'unknown') return { answer: BUSY };
        if (f === 'funded') return { answer: { lost: 'there' } };
        // Another gift only where the guard itself made the race: it offered this gift to a second seat. A gift
        // that went while one seat held it was taken by that seat, or by the giver with the root link. And one
        // other gift only, for the gift and for the seat.
        const st = rec.st[q.lost]!;
        if ((st.h?.length ?? 0) < 2 || st.r || row[4]) return { answer: { lost: 'taken' } };
        return grant(c, q, rec.nets[row[1]]!, q.lost);
    }
    // The network of a seat that has a row is the one in that row.
    const net = row ? rec.nets[row[1]]! : q.tag;
    if (q.more !== null) {
        if (!row || row[2] !== q.more) return { answer: { lost: 'unheld' } };
        // As for "lost": a seat's gift is let go of only on what the chain says of it in this call.
        const f = factNow(c, q, q.more);
        if (f === undefined) return { read: [q.more], real: true };
        if (f === 'unknown') return { answer: BUSY };
        if (f === 'funded') return { answer: giftAnswer(rec, q.more, false, q.seat) };
        const at = winOf(rec, q.seat, now) ? now : moreAt(rec, row, now);
        if (at !== null && at > now) return { answer: { wait: at } };
        // Where a browser may have several, the rule of every other ask says why not (its network's share, the end,
        // nothing left): `grant` answers it.
        if (at === null && rec.rule.seat === undefined) return { answer: isStopped(rec, now) ? OVER : NONE };
        return grant(c, q, net, null, true);
    }
    if (row) {
        // A seat that won a draw after its gift was gone is handed what it won, before anything else is said.
        if (canMore(rec) && winOf(rec, q.seat, now)) {
            const f = factNow(c, q, row[2]);
            if (f === undefined) return { read: [row[2]], real: true };
            const step = f === 'empty' ? grant(c, q, net, null, true) : null;
            if (step !== null && (!('answer' in step) || 'gift' in step.answer || ('refused' in step.answer && step.answer.refused === 'busy'))) return step;
        }
        // The same seat is given the same gift, and told when the guard reads that it is gone.
        const f = fact(c, q, row[2]);
        if (f === undefined) return { read: [row[2]] };
        const gone = f === 'unknown' ? rec.st[row[2]]!.x === 1 : f === 'empty';
        const answer = giftAnswer(rec, row[2], gone, q.seat);
        const at = gone ? moreAt(rec, row, now) : null;
        return { answer: at === null ? answer : { ...answer, more: at } as Answer };
    }
    return grant(c, q, q.tag, null);
}

/**
 * The newest draw's counts (`Answer.drawn`), added to the answer of a decision, on the record it was made on; or the
 * step as it was. Only while that draw's winners may still come for their gifts (`holdOf` after its window), and only
 * to an answer that follows it:
 *  - a wait that is no draw's (one that says when a promise lapses, or `kept`), while no newer window has opened (the
 *    newest the record marks is the draw's own, and no window is open now): in a later window, or after it, the counts
 *    would be of a draw the seat was not in;
 *  - a gift handed by that very draw's promise (`Step.won`): that moment says which draw it was, whatever opened since.
 * Never a draw's own wait, a refusal, `none`, a gift handed first come or handed before: a page knows its draw by the
 * end of the window it was told to wait for, and shows the counts only then. `holding` is counted for this answer, and
 * nothing is written for any of it.
 */
function withDrawn(rec: Rec, now: number, step: Step): Step {
    const dr = rec.dr;
    if (dr === undefined || !('answer' in step) || now >= dr.e + holdOf(rec.rule)) return step;
    const a = step.answer;
    const len = rec.rule.windowSec;
    const follows =
        'wait' in a
            ? a.draw !== true && rec.rw !== undefined && rec.rw + len === dr.e && openWindow(rec, now) === null
            : 'gift' in a && step.won !== undefined && step.won + len === dr.e;
    if (!follows) return step;
    const drawn: Drawn = { end: dr.e, entries: dr.n, gifts: dr.k, holding: holding(rec, now) };
    return { ...step, answer: { ...a, drawn } };
}

/**
 * What a link that takes names ahead adds to a decision's answer from its record alone: `in` on a gift a draw's
 * promise hands to this seat, and `lapsed` on `none` to a seat whose promise lapsed, until one hold after it did.
 * Any other link's answer is left as it was.
 */
function withAhead(rec: Rec, now: number, seat: string, step: Step): Step {
    const ahead = aheadOf(rec);
    if (ahead === null || !('answer' in step)) return step;
    const a = step.answer;
    if ('gift' in a && step.won !== undefined) return { ...step, answer: { ...a, in: true } };
    const lapsedUntil = ahead.t + rec.rule.windowSec + 2 * holdOf(rec.rule);
    if ('none' in a && now < lapsedUntil && rec.lw?.includes(seat) === true) return { ...step, answer: { ...a, lapsed: true } };
    return step;
}

/**
 * Hand a gift to those who stand in the link's line, the oldest first, within the write of a request that is handed
 * one itself. Each is decided on as an ask of its own would be, on the record as it stands after those before it, so
 * its network's share, the round and the gifts left are judged anew each time; and it is only ever handed a gift nobody
 * has. The decision keeps the time the request came at (`c.now`), but the hold of a gift handed here starts now (`at`),
 * since the one it is for has waited in between. One whose network has had its share is passed over; anything else that
 * is no gift (nothing left, not yet, the chain must be asked first) is the same for all behind, and ends it.
 *
 * Gives back the seats that leave the line with this write: those handed a gift, those passed over, and those the
 * record holds already. A request that began in an earlier round than now's serves nobody: what it hands out is
 * counted in that round.
 */
function serveLine(c: Ctx, q: Query, line: readonly Entry[], at: number): string[] {
    const { rec, now } = c;
    const leave: string[] = [];
    if (roundAt(rec, at) !== roundAt(rec, now)) return leave;
    for (const [seat, tag] of line) {
        if (isB64(seat, SEAT_BYTES) && !rec.seats.some(s => s[0] === seat)) {
            const step = decide(c, { ...q, seat, tag, lost: null, more: null, txNow: false, draw: null, freeOnly: true });
            if (!('answer' in step)) break;
            if ('gift' in step.answer) rec.st[step.answer.gift.i]!.a = at;
            else if (!('refused' in step.answer && step.answer.refused === 'network')) break;
        }
        leave.push(seat);
    }
    return leave;
}

/**
 * What a place holds, as the guard judges it: a gift is there when the place holds a token or at least the least a
 * gift may be. An adapter reads the same judgement from here when it stops reading a place's answer at the first coins that make a gift.
 */
export function judge(p: Place | 'unknown'): Fact {
    try {
        if (p === 'unknown' || p === null || typeof p !== 'object' || typeof p.token !== 'boolean') return 'unknown';
        const raw = p.sats;
        let sats: bigint;
        if (typeof raw === 'bigint') sats = raw;
        else if (typeof raw === 'number' && Number.isSafeInteger(raw)) sats = BigInt(raw);
        else if (typeof raw === 'string' && /^[0-9]{1,20}$/.test(raw)) sats = BigInt(raw);
        else return 'unknown';
        if (sats < 0n) return 'unknown';
        // Dust alone is no gift: a place holds a gift only with a token or a gift's least amount, so a taken gift reads as taken.
        return p.token || sats >= FLOOR_SATS ? 'funded' : 'empty';
    } catch {
        return 'unknown';
    }
}

/**
 * One output as the guard uses it: the place it pays, as text, whether it is spent, and where the chain said so its
 * satoshis and token; the bytes of a data output where the chain gave them.
 */
interface Out {
    readonly pkh: string | null;
    readonly spent: boolean;
    readonly sats?: bigint;
    readonly token?: boolean;
    readonly data?: Uint8Array;
}

/** The bytes of a data output, when they are that: anything else is left out, and the output is read as before. */
const dataOf = (x: TxOutput): { data?: Uint8Array } => {
    try {
        const d = x.data;
        return d instanceof Uint8Array && d.length > 0 && d[0] === 0x6a ? { data: d } : {};
    } catch {
        return {};
    }
};

/** A transaction's outputs as the guard uses them; or null. */
function outputs(o: readonly TxOutput[] | 'unknown'): Out[] | null {
    try {
        if (!Array.isArray(o)) return null;
        const out: Out[] = [];
        for (const x of o as readonly TxOutput[]) {
            if (x === null || typeof x !== 'object' || typeof x.spent !== 'boolean') return null;
            if (x.pkh !== null && !(x.pkh instanceof Uint8Array && x.pkh.length === PKH_BYTES)) return null;
            if (x.sats !== undefined && (typeof x.sats !== 'bigint' || x.sats < 0n)) return null;
            if (x.token !== undefined && typeof x.token !== 'boolean') return null;
            out.push({ pkh: x.pkh === null ? null : b64(x.pkh), spent: x.spent, ...(x.sats !== undefined ? { sats: x.sats } : {}), ...(x.token !== undefined ? { token: x.token } : {}), ...dataOf(x) });
        }
        return out;
    } catch {
        return null;
    }
}

/** A whole transaction as the guard uses it, or null. */
function txRead(t: TxRead | 'unknown'): { final: boolean; outs: Out[]; project: bigint } | null {
    try {
        if (t === 'unknown' || t === null || typeof t !== 'object' || typeof t.final !== 'boolean') return null;
        const outs = outputs(t.outputs);
        if (outs === null || outs.length === 0 || outs.some(o => o.sats === undefined || o.token === undefined)) return null;
        let project = 0n;
        t.outputs.forEach((o, i) => {
            if (o.pkh !== null && isProject(o.pkh)) project += outs[i]!.sats!;
        });
        return { final: t.final, outs, project };
    } catch {
        return null;
    }
}

/** An output that pays a gift: any token, or at least a gift's least amount. Where the chain gave no amount, any output, as before. */
const fundsAGift = (o: Out): boolean => o.sats === undefined || o.token === true || o.sats >= FLOOR_SATS;

/** Forget what an earlier list of transactions said: which gifts it paid, and that gifts nobody was handed were gone by it. */
function forgetReading(c: Ctx): void {
    for (const st of c.rec.st) {
        delete st.c;
        delete st.t;
        delete st.u;
        if (st.a === undefined) delete st.x;
    }
    delete c.rec.rt;
    c.dirty = true;
    fixGone(c);
}

/**
 * Write a reading of the giver's transactions into the record. A gift with a funding output unspent is there, as
 * of now. A gift that was handed out and whose every funding output is spent is gone, with no look at its place.
 * A gift nobody was handed and whose outputs are spent is only marked (`t`): its place is read once before it is
 * called gone, since the giver may have paid it again with a transaction it did not name. Gifts the transactions
 * do not pay, or that hold a coin they do not explain, are left to be read place by place.
 */
function applyReading(c: Ctx, tx: readonly string[], outs: readonly (readonly Out[])[]): void {
    const { rec, now } = c;
    if (!rec.tx || rec.tx.join() !== tx.join()) return;
    const paid = new Map<string, boolean>();
    // A few satoshis sent to a gift's place (as the payment of the fee alone sends) do not make a gift.
    for (const list of outs) for (const o of list) if (o.pkh !== null && fundsAGift(o)) paid.set(o.pkh, (paid.get(o.pkh) ?? false) || !o.spent);
    let any = false;
    rec.pkh.forEach((pkh, i) => {
        const st = rec.st[i]!;
        const unspent = paid.get(pkh);
        if (unspent === undefined || st.u) {
            delete st.c;
            delete st.t;
            if (unspent !== undefined) any = true;
            return;
        }
        any = true;
        st.c = 1;
        if (unspent) {
            delete st.x;
            delete st.y;
            delete st.t;
            delete st.m;
            st.s = now;
        } else if (st.a !== undefined) {
            st.x = 1;
            delete st.s;
        } else if (!st.x) {
            st.t = 1;
            delete st.s;
        }
    });
    rec.rt = now;
    if (any && rec.f === 0) {
        rec.f = now;
        delete rec.e;
    }
    c.dirty = true;
    fixGone(c);
}

/** What a body's first gift said for its link: a key and a signature, something that is neither ('bad'), or nothing. */
type Shown = { readonly pub: Uint8Array; readonly sig: Uint8Array } | 'bad' | null;

/** How often a new link under 'must' passes over a payment bound to another link for the next one. */
export const BIND_TRIES = 3;

/**
 * Under 'must', the payments a new link may be bound to, by their number among those kept. `mains`: each pays the first
 * gift's place an unspent gift, those that fund the most of the link's gifts first, then in the order named. `fees`, when
 * a fee is due: each pays the project the whole fee by itself and pays the first gift's place, unspent, in the order named.
 */
function choicesOf(first: string, txs: readonly { readonly outs: readonly Out[]; readonly project: bigint }[], fee: number, places: ReadonlySet<string>): { mains: number[]; fees: number[] } {
    const paysFirst = (outs: readonly Out[], gift: boolean): boolean => outs.some(o => o.pkh === first && !o.spent && (!gift || fundsAGift(o)));
    const funded = txs.map(r => new Set(r.outs.filter(o => o.pkh !== null && places.has(o.pkh) && !o.spent && fundsAGift(o)).map(o => o.pkh)).size);
    const mains = txs.map((_, i) => i).filter(i => paysFirst(txs[i]!.outs, true));
    mains.sort((a, b) => funded[b]! - funded[a]! || a - b);
    const fees = fee > 0 ? txs.map((_, i) => i).filter(i => txs[i]!.project >= BigInt(fee) && paysFirst(txs[i]!.outs, false)) : [];
    return { mains, fees };
}

/**
 * The payments to bind under 'must', none of them in `taken`: the first main payment, and the first fee payment where a
 * fee is due and the main one does not carry it. 'unfunded' or 'fee' for the one that cannot be had.
 */
function bindingOf(c: { readonly mains: readonly number[]; readonly fees: readonly number[] }, ids: readonly string[], taken: ReadonlySet<string>, feeDue: boolean): readonly string[] | 'unfunded' | 'fee' {
    const main = c.mains.find(i => !taken.has(ids[i]!));
    if (main === undefined) return 'unfunded';
    if (!feeDue || c.fees.includes(main)) return [ids[main]!];
    const fee = c.fees.find(i => !taken.has(ids[i]!));
    return fee === undefined ? 'fee' : [ids[main]!, ids[fee]!];
}

/**
 * A network as one link keeps it, in its record (for 400 days), in its windows and in its password counts: the keyed
 * hash, under the server's salt, of the link's name and the network together. One network has another name at every
 * link, so the store does not say that two links were asked from one network. The link's name goes first as its 16
 * bytes, always that long, so no two pairs of link and network are ever the same message. The guard names a network
 * by this alone, so whatever else reads a record's names reads them with this same function.
 */
export function linkTag(salt: Uint8Array, lid: string, net: string): string {
    const name = unb64(lid, LID_BYTES);
    if (name === null) throw new Error('Not the name of a link');
    const text = utf8(net);
    const message = new Uint8Array(name.length + text.length);
    message.set(name);
    message.set(text, name.length);
    return b64(mac(salt, message).slice(0, 16));
}

export function makeGuard(deps: GuardDeps): Guard {
    if (!(deps.salt instanceof Uint8Array) || deps.salt.length < 16) throw new Error('The salt must be at least 16 bytes');

    /**
     * A network as the guard counts it across links: half of its keyed hash under the server's salt. The network
     * itself goes nowhere. This name is the same at every link, so it is used only where a count must be: for wrong
     * proofs and new links (`k:` and `n:` of `Marks`), which live a minute and an hour. It is never written into a
     * record or a window.
     */
    const tagOf = (net: string): string => b64(mac(deps.salt, utf8(net)).slice(0, 16));
    /** A network as one link keeps it (`linkTag`), under this guard's salt. */
    const tagAt = (lid: string, net: string): string => linkTag(deps.salt, lid, net);

    /**
     * Nothing far away is waited for without an end, so that a link's turn always passes to the next request. A
     * store that is late is a store that failed (the caller is told to try again); a chain that is late could not
     * be asked.
     */
    const timer: Timer = deps.timer ?? {
        after(ms, fn) {
            const id = setTimeout(fn, ms);
            return () => clearTimeout(id);
        },
    };
    const chainMs = deps.chainMs ?? CHAIN_MS;
    const storeMs = deps.storeMs ?? STORE_MS;
    function within<T>(ms: number, fn: () => Promise<T>): Promise<T> {
        return new Promise<T>((done, fail) => {
            const stop = timer.after(ms, () => fail(new Error('late')));
            new Promise<T>(start => start(fn())).then(
                v => {
                    stop();
                    done(v);
                },
                (e: unknown) => {
                    stop();
                    fail(e instanceof Error ? e : new Error('failed'));
                },
            );
        });
    }
    const fees = deps.fees ?? { small: FEE_SMALL_SATS, big: FEE_BIG_SATS };
    const surgeAt = deps.surgeAt === undefined ? SURGE_AT : deps.surgeAt;
    const store = {
        get: (lid: string) => within(storeMs, () => deps.store.get(lid)),
        put: (lid: string, data: string, expect: number | null, big?: boolean) => within(storeMs, () => (big === true ? deps.store.put(lid, data, expect, true) : deps.store.put(lid, data, expect))),
        /** Which of these payments are bound to another link; none, where the store cannot say. */
        bound: (lid: string, txids: readonly string[]) => within(storeMs, async () => (deps.store.bound ? await deps.store.bound(lid, txids) : [])),
        /** A new record with what it brings (`NewRecord`). */
        make: (lid: string, data: string, big: boolean, funds: readonly string[], margin: boolean, tidy: number) =>
            within(storeMs, () => deps.store.put(lid, data, null, big, { funds, tidy, ...(margin ? { margin } : {}) })),
        usage: () =>
            within(storeMs, async (): Promise<Usage> => {
                if (deps.store.usage === undefined) throw new Error('The store cannot say how full it is');
                return deps.store.usage();
            }),
        end: (lid: string, data: string, expect: number) => within(storeMs, () => deps.store.end(lid, data, expect)),
        delete: (lid: string, expect: number) => within(storeMs, () => deps.store.delete(lid, expect)),
    };
    const bump = (key: string, spanSec: number, by: 1 | 0 = 1) => within(storeMs, () => deps.marks.bump(key, spanSec, by));
    const bumpUnder = (key: string, spanSec: number, most: number) => within(storeMs, () => deps.marks.bumpUnder(key, spanSec, most));

    /** Whether a new link's first gift signs for it: null when not ('off', the guard as it was before). */
    const proof = deps.proof === 'try' || deps.proof === 'must' ? deps.proof : null;
    /** The checker, loaded once it is first needed and not before; a load that failed is tried again next time. */
    let checking: Promise<Checker> | null = null;
    const checker = (): Promise<Checker> =>
        (checking ??= new Promise<Checker>(start => start((deps.checker ?? loadChecker)())).catch((e: unknown) => {
            checking = null;
            throw e;
        }));
    /**
     * One more under the day's count of `word`. Kept a little over a week; it names no network and no link. A count
     * that could not be written changes nothing: it never throws.
     */
    async function tally(word: DayWord): Promise<void> {
        try {
            const day = new Date(deps.clock.now() * 1000).toISOString().slice(0, 10).replace(/-/g, '');
            await bump(`d:${day}:${word}`, DAY_COUNT_SEC);
        } catch {
            /* a day's count is no reason to answer otherwise */
        }
    }
    /**
     * What a body's first gift said for its link: nothing; something that is not a key and a signature, a key of
     * another place than the first gift's, or a signature that does not sign the link; a right one; or one the
     * checker could not judge (it did not load, not in the time a chain is waited for, or it threw). Never throws.
     */
    async function proofOf(shown: Shown, place: string, digest: () => Uint8Array): Promise<Extract<DayWord, `proof-${string}`>> {
        if (shown === null) return 'proof-none';
        if (shown === 'bad' || b64(placeOfPub(shown.pub)) !== place) return 'proof-wrong';
        try {
            const check = await within(chainMs, checker);
            return (await within(chainMs, async () => check(shown.pub, shown.sig, digest()))) === true ? 'proof-ok' : 'proof-wrong';
        } catch {
            return 'proof-error';
        }
    }
    const entries = {
        add: (lid: string, t: number, seat: string, net: string, rank: string, mostOfNet: number) =>
            within(storeMs, () => deps.entries.add(lid, t, seat, net, rank, mostOfNet, ENTRANTS_MAX)),
        all: (lid: string, t: number) => within(storeMs, () => deps.entries.all(lid, t)),
        clear: (lid: string, t: number) => within(storeMs, () => deps.entries.clear(lid, t)),
        has: (lid: string, t: number, seat: string) => within(storeMs, () => deps.entries.has(lid, t, seat)),
    };
    /** The line, where the adapter has one; without it every request is on its own. */
    const port = deps.line;
    const line = port && {
        get: (lid: string, most: number) => within(storeMs, () => port.get(lid, deps.clock.now() - LINE_SEC, most)),
        join: (lid: string, seat: string, tag: string, most: number) =>
            within(storeMs, () => {
                const at = deps.clock.now();
                return port.join(lid, seat, tag, at, at - LINE_SEC, most);
            }),
        put: (lid: string, data: string, expect: number, leave: readonly string[]) => within(storeMs, () => port.put(lid, data, expect, leave)),
        peek: (lid: string, seat: string) => within(storeMs, () => port.peek(lid, seat, deps.clock.now() - LINE_SEC)),
    };
    /** The lighter line of big links (`GuardDeps.light`), and from how many in it a newcomer joins at once (`GuardDeps.early`). */
    const light = deps.light === true;
    const early = typeof deps.early === 'number' && Number.isSafeInteger(deps.early) && deps.early > 0 ? deps.early : 0;

    /**
     * One at a time under a name. Requests of this guard on one link take turns at the record, so that none of
     * them decides on a record another is about to change: a crowd then costs no retries at all. No more than
     * QUEUE_MAX wait for one link: one more is told to try again, so that what the guard holds in memory has a bound.
     */
    const turns = new Map<string, Promise<unknown>>();
    const waiting = new Map<string, number>();
    function inTurn<T>(name: string, fn: () => Promise<T>): Promise<T | 'busy'> {
        const n = waiting.get(name) ?? 0;
        if (n >= QUEUE_MAX) return Promise.resolve('busy');
        waiting.set(name, n + 1);
        const go = async (): Promise<T> => {
            try {
                return await fn();
            } finally {
                const left = waiting.get(name)! - 1;
                if (left > 0) waiting.set(name, left);
                else waiting.delete(name);
            }
        };
        const run = (turns.get(name) ?? Promise.resolve()).then(go, go);
        const tail = run.then(
            () => undefined,
            () => undefined,
        );
        turns.set(name, tail);
        void tail.then(() => {
            if (turns.get(name) === tail) turns.delete(name);
        });
        return run;
    }

    /** One question to the chain at a time per place or transaction: a crowd asking the same thing shares the answer. */
    const flying = new Map<string, Promise<unknown>>();
    function shared<T>(key: string, fn: () => Promise<T>): Promise<T> {
        let p = flying.get(key) as Promise<T> | undefined;
        if (!p) {
            p = fn().finally(() => flying.delete(key));
            flying.set(key, p);
        }
        return p;
    }
    /**
     * Places read as "there", and when: such a reading stands for FRESH_SEC for every request of this guard on
     * the same link, so that a crowd waiting its turn at the record does not each ask the chain about the same
     * gift. It is kept by link and place: a link's readings are its own. What is given back carries the moment of
     * the reading itself, so the record never takes an
     * old reading for a new one. Only "there" is remembered; `real` asks the chain whatever is remembered.
     */
    const there = new Map<string, number>();
    const placeOf = async (lid: string, pkh: string, real = false): Promise<Seen> => {
        const now = deps.clock.now();
        const key = `${lid}:${pkh}`;
        const at = there.get(key);
        if (!real && at !== undefined && now >= at && now - at < FRESH_SEC) return { fact: 'funded', at };
        const fact = await shared(`p:${pkh}`, async (): Promise<Fact> => {
            try {
                return judge(await within(chainMs, () => deps.chain.at(unb64(pkh, PKH_BYTES)!)));
            } catch {
                // A chain that fails or is late is a chain that could not be asked: never "empty".
                return 'unknown';
            }
        });
        if (fact === 'funded') {
            if (there.size >= 10_000) there.clear();
            there.set(key, now);
        } else there.delete(key);
        return { fact, at: now, real: true };
    };
    const outputsOf = (txid: string): Promise<Out[] | null> =>
        shared(`t:${txid}`, async () => {
            try {
                return outputs(await within(chainMs, () => deps.chain.spentOf(txid)));
            } catch {
                return null;
            }
        });
    /** A transaction whole, for a new link; null when the chain could not say. */
    const wholeTx = (txid: string): Promise<ReturnType<typeof txRead>> =>
        shared(`w:${txid}`, async () => {
            try {
                const tx = deps.chain.tx;
                if (tx === undefined) return null;
                return txRead(await within(chainMs, () => tx.call(deps.chain, txid)));
            } catch {
                return null;
            }
        });
    /** Links whose transactions could not be read, and when: they are not read again with every request. */
    const txFailed = new Map<string, number>();

    /**
     * A wrong proof, or a link that is not there: one answer for both, counted, and never a write of a record. The
     * count adds only while it is under its limit: a network that has used its minute up is told 'busy', and
     * nothing is written.
     */
    async function wrong(tag: string): Promise<Answer> {
        return (await bumpUnder(`k:${tag}`, 60, WRONG_PER_MIN)) === null ? BUSY : UNKNOWN;
    }

    /** End a link: its name stays taken, so that a name only ever means the one link it was made for. */
    async function bury(lid: string, rec: Rec, version: number): Promise<boolean> {
        const dead: Dead = { v: 1, dead: 1, made: rec.made };
        // Said to the store as an end, not as a plain write: a store that counts its live links stops counting this one.
        if (!(await store.end(lid, JSON.stringify(dead), version))) return false;
        // A window still waiting for its draw; where names are taken ahead, its window until it was cleared.
        const release = rec.rel?.t ?? (clearAtOf(rec) !== null ? aheadOf(rec)!.t : undefined);
        if (release !== undefined) {
            try {
                await entries.clear(lid, release);
            } catch {
                /* what waits in a window of a dead link is only litter */
            }
        }
        return true;
    }

    /**
     * A link's record; `dead` (with when it was made) for a link that was dropped or forgotten (it is forgotten
     * here when its time has come); null when the name is free. `sure` is false when a write that should have
     * ended it found the record changed meanwhile: the record stays, and is answered as dead this once. Nothing is
     * asked of the chain. `cur` is what the store holds, for whoever has just read it.
     */
    async function read(lid: string, now: number, cur?: Stored | null): Promise<{ rec: Rec; version: number } | { dead: number; sure: boolean } | null> {
        if (cur === undefined) cur = await store.get(lid);
        if (!cur) return null;
        const rec = JSON.parse(cur.data) as Rec | Dead;
        if (now >= endsAt(rec)) {
            // Whatever it was, its time is over, and the name is free again. A record that changed meanwhile stays.
            return (await store.delete(lid, cur.version)) ? null : { dead: rec.made, sure: false };
        }
        if ('dead' in rec) return { dead: rec.made, sure: true };
        // Forgotten sooner: a link whose gifts are all known gone, a few days after; one with an end, a week after it.
        const ended = forgetEndedAt(rec);
        if ((rec.z > 0 && now >= rec.z + KEEP_GONE_SEC) || (ended !== null && now >= ended)) {
            return { dead: rec.made, sure: await bury(lid, rec, cur.version) };
        }
        return { rec, version: cur.version };
    }

    /** The same as every operation of the wire reads it: a record, 'dead', or null. */
    async function load(lid: string, now: number, cur?: Stored | null): Promise<{ rec: Rec; version: number } | 'dead' | null> {
        const held = await read(lid, now, cur);
        return held !== null && 'dead' in held ? 'dead' : held;
    }

    /** How long to wait after the `lost`-th write in a row that lost: by chance, within a span that grows (AGAIN_MS). */
    function again(lost: number): number {
        const most = Math.min(AGAIN_MOST_MS, AGAIN_MS * 2 ** Math.min(lost, 8));
        const chance = deps.random.bytes(2);
        return AGAIN_MS + Math.floor(((chance[0]! * 256 + chance[1]!) / 65536) * (most - AGAIN_MS + 1));
    }
    const pause = (ms: number): Promise<void> => new Promise(done => timer.after(ms, done));

    /** What an ask's decisions have to do with the link's line. */
    interface Queue<T> {
        readonly seat: string;
        readonly tag: string;
        /** This request stands in the line: it joins once. */
        joined: boolean;
        /** The most of the line one write reads and hands a gift to. */
        readonly most: number;
        /** The lighter line: while it stands in the line it looks (`Line.peek`) before it reads the record. */
        readonly light: boolean;
        /** How often it has looked so far, in this request. */
        looks: number;
        /** When the request came, by the guard's clock: it looks for LOOK_ALL_SEC from then at the most. */
        readonly since: number;
        /** Its time to look is over: one more write, and "busy" if that loses. */
        late: boolean;
        /** Whether a decision whose write lost is one to join the line for. */
        joins(out: T): boolean;
        /** The seats that leave the line with a decision's write. */
        leave(out: T): readonly string[];
    }

    /**
     * Decide on a link's record as it is now and write the outcome back, as one step: nothing is awaited between
     * the reading and the writing but the store itself, and a write that finds the record changed reads it again,
     * after a short wait (`again`). 'none' when there is no such link.
     *
     * With `queue`, the link's line is read in one step with the record and given to the decision; after a lost write
     * the request joins it, if the decision that lost says so, as it reads again; and those the decision says have
     * left it are taken out in one step with the write. Every try is a new decision on a new reading: nothing of one
     * whose write lost is kept, but that the request stands in the line.
     */
    /**
     * The lighter line: one who stands in it looks at the one-row answer (`Line.peek`) until it has left the line, or
     * the record was not written for LOOK_STILL looks in a row, or it has looked as often as it may, or for as long
     * as it may (`late`).
     */
    async function lookInLine<T>(lid: string, queue: Queue<T>): Promise<void> {
        let last: number | null = null;
        let still = 0;
        for (let k = 0; k < LOOKS_MOST && queue.looks < LOOKS_ALL; k++) {
            const left = queue.since + LOOK_ALL_SEC - deps.clock.now();
            if (left <= 0) {
                queue.late = true;
                return;
            }
            const chance = deps.random.bytes(1)[0]! / 256;
            await pause(Math.min(left * 1000, LOOK_MS + Math.floor(chance * LOOK_MS * Math.min(4, 1 + k))));
            queue.looks++;
            const seen = await line!.peek(lid, queue.seat);
            if (seen === null || !seen.here) return;
            if (seen.version !== last) {
                last = seen.version;
                still = 0;
            } else if (++still >= LOOK_STILL) return;
        }
    }

    function commit<T>(lid: string, now: number, fn: (c: Ctx, inLine: readonly Entry[]) => T, queue?: Queue<T>): Promise<{ out: T } | 'none' | 'busy'> {
        return inTurn<{ out: T } | 'none' | 'busy'>(lid, async () => {
            let waited = 0;
            let join = false;
            /** It has just joined the line of its own accord: it looks at once, with no wait for a lost write. */
            let joinedNow = false;
            for (let n = 0; n < LOOP_MAX; n++) {
                // The write before this one lost: the others who lost with it are given the time to go first or after.
                if (n > 0 && !joinedNow && waited < AGAIN_ALL_MS) {
                    const ms = Math.min(again(n), AGAIN_ALL_MS - waited);
                    waited += ms;
                    await pause(ms);
                }
                joinedNow = false;
                // Standing in the lighter line: the record is read once it has been served, or nobody else writes.
                if (line && queue?.light && queue.joined && !join) await lookInLine(lid, queue);
                if (join) queue!.joined = true;
                const seen = line && queue ? await (join ? line.join(lid, queue.seat, queue.tag, queue.most) : line.get(lid, queue.most)) : undefined;
                const cur = await load(lid, now, seen?.record);
                if (cur === null || cur === 'dead') return 'none';
                const c: Ctx = { rec: cur.rec, now, dirty: false, kill: false };
                const out = fn(c, seen?.line ?? []);
                if (c.kill) {
                    if (await bury(lid, c.rec, cur.version)) return { out };
                } else {
                    if (!c.dirty) return { out };
                    // In the lighter line, one who would join after a lost write joins at once where `early` or more
                    // stand there already: its write would most likely lose to theirs.
                    if (line && queue?.light && early > 0 && !queue.joined && (seen?.line.length ?? 0) >= early && queue.joins(out)) {
                        queue.joined = true;
                        await line.join(lid, queue.seat, queue.tag, queue.most);
                        joinedNow = true;
                        continue;
                    }
                    const leave = queue?.leave(out) ?? [];
                    const data = JSON.stringify(c.rec);
                    if (await (line && leave.length > 0 ? line.put(lid, data, cur.version, leave) : store.put(lid, data, cur.version))) return { out };
                    // Past its time, a request in the lighter line does not try again.
                    if (queue?.light && (queue.late || deps.clock.now() - queue.since >= LOOK_ALL_SEC)) return 'busy';
                    join = queue !== undefined && !queue.joined && queue.joins(out);
                }
            }
            return 'busy';
        });
    }

    /**
     * Read the giver's transactions again when the last reading is older than `age`, and write what they say. A
     * chain that does not answer changes nothing, and is not asked again for this link for TX_FAIL_SEC. A reading of
     * this very second or a little later, written by another request meanwhile, is left as it is: a crowd that reads
     * the same transactions writes what they say once. One dated further ahead than a reading stands is written over.
     * The record after it, and whether it holds this call's own reading (`own`); null when nothing was read.
     */
    async function refresh(lid: string, rec: Rec, now: number, age: number): Promise<{ rec: Rec; own: boolean; ended?: true } | null> {
        const tx = rec.tx;
        if (!tx || (rec.rt !== undefined && now >= rec.rt && now - rec.rt < age)) return null;
        const failed = txFailed.get(lid);
        if (failed !== undefined && now >= failed && now - failed < TX_FAIL_SEC) return null;
        const outs = await Promise.all(tx.map(outputsOf));
        if (outs.some(o => o === null)) {
            if (txFailed.size >= 10_000) txFailed.clear();
            txFailed.set(lid, now);
            return null;
        }
        txFailed.delete(lid);
        const done = await commit(lid, now, (c): { rec: Rec; own: boolean; ended?: true } => {
            const same = c.rec.tx?.join() === tx.join();
            if (same && c.rec.rt !== undefined && c.rec.rt >= now && c.rec.rt - now < FRESH_SEC) return { rec: c.rec, own: false };
            applyReading(c, tx, outs as Out[][]);
            // Every gift taken back before anyone was handed one: the link is over.
            if (same && takenBack(c.rec)) {
                c.kill = true;
                return { rec: c.rec, own: true, ended: true };
            }
            return { rec: c.rec, own: same };
        });
        return typeof done === 'object' ? done.out : null;
    }

    /**
     * A link never seen paid for, and old enough to forget: read its gifts, a few with each ask, from the first to
     * the last. One read as there and the link stays for good; all read as not there and it is forgotten. What is
     * read is given back so that the ask does not read it twice. From when a link is old enough: `unpaidAt`.
     */
    async function sweep(lid: string, rec: Rec, now: number): Promise<Map<number, Seen>> {
        const known = new Map<number, Seen>();
        if (rec.f !== 0 || now < unpaidAt(rec)) return known;
        const start = rec.e ?? 0;
        // A big link is paid in the order of its gifts' numbers (`bigFundLinks`): its first few say whether it was paid.
        const last = isBig(rec.pkh.length) ? Math.min(UNPAID_BIG_READ, rec.pkh.length) : rec.pkh.length;
        const which = rec.pkh.map((_, i) => i).slice(start, Math.min(start + CHAIN_TRIES, last));
        const seen = await Promise.all(which.map(i => placeOf(lid, rec.pkh[i]!)));
        which.forEach((i, at) => known.set(i, seen[at]!));
        await commit(lid, now, c => {
            if (c.rec.f !== 0 || (c.rec.e ?? 0) !== start) return;
            absorb(c, known);
            if (c.rec.f !== 0 || seen.some(x => x.fact !== 'empty')) return;
            c.rec.e = start + which.length;
            c.dirty = true;
            if (c.rec.e >= last) c.kill = true;
        });
        return known;
    }

    /**
     * The numbers 0 to n - 1 in an order made by chance (`Random`), every order as likely as every other: each swap
     * takes four bytes of chance, and a value that would favour some numbers is drawn again. Throws if chance keeps
     * giving such values (it does not, from a source of chance), so that nothing is made from it.
     */
    function shuffled(n: number): number[] {
        const out = Array.from({ length: n }, (_, i) => i);
        let pool = deps.random.bytes(4 * n);
        let at = 0;
        let redrawn = 0;
        const below = (k: number): number => {
            const limit = Math.floor(0x100000000 / k) * k;
            for (;;) {
                if (at + 4 > pool.length) {
                    pool = deps.random.bytes(4 * n);
                    at = 0;
                }
                const u = pool[at]! * 0x1000000 + pool[at + 1]! * 0x10000 + pool[at + 2]! * 0x100 + pool[at + 3]!;
                at += 4;
                if (u < limit) return u % k;
                if (++redrawn > 64) throw new Error('No chance to draw from');
            }
        };
        for (let i = n - 1; i > 0; i--) {
            const j = below(i + 1);
            [out[i], out[j]] = [out[j]!, out[i]!];
        }
        return out;
    }

    /**
     * What a new link of this kind pays and whether it is taken at all, by how full the store is and how many links
     * this network made in the last hour. `full`: past the cap on live links (or on big ones) by more than a link that
     * paid the fee may go (`marginOf`), or big links are not taken at all. A fee is due when the network has made its
     * free share this hour, when a cap is more than `surgeAt` percent full, or when a cap is reached. Nothing is counted.
     */
    async function quoteOf(tag: string, big: boolean, usage: Usage): Promise<{ fee: number; full: boolean }> {
        const past = (n: number, most: number, extra: number): boolean => !(n < most + extra);
        const full = past(usage.live, usage.liveMost, marginOf(usage.liveMost)) || (big && past(usage.big, usage.bigMost, marginOf(usage.bigMost)));
        if (full) return { fee: 0, full: true };
        const over = (n: number, most: number, at: number): boolean => most > 0 && n * 100 > most * at;
        const surge = surgeAt !== null && (over(usage.live, usage.liveMost, surgeAt) || (big && over(usage.big, usage.bigMost, surgeAt)));
        const capped = usage.live >= usage.liveMost || (big && usage.big >= usage.bigMost);
        let due = surge || capped;
        if (!due) {
            const [made, madeBig] = await Promise.all([bump(`n:${tag}`, 3600, 0), big ? bump(`b:${tag}`, 3600, 0) : Promise.resolve(0)]);
            due = made >= NEW_PER_HOUR || (big && madeBig >= BIG_PER_HOUR);
        }
        return { fee: due ? (big ? fees.big : fees.small) : 0, full: false };
    }

    /**
     * Would a new link of `count` gifts be taken now, and for what fee? Read only: nothing is counted or written. A page
     * may show the rule too (`rule`): one this guard would not take is refused here, before anything is paid.
     */
    async function opQuote(body: unknown, net: string, how?: Asked): Promise<Answer> {
        // Where a first gift's signature is asked for, a page that cannot give one is told no now, before anything is
        // paid ('must'); one that can is told it is asked for (`own`). Otherwise the answer is what it always was.
        const signs = proof !== null && how?.own === true;
        if (proof === 'must' && !signs) return BAD;
        const f = fields(body, ['count'], ['start', 'rule']);
        if (!f) return BAD;
        const count = f.count;
        if (typeof count !== 'number' || !Number.isInteger(count) || count < GUARD_GIFTS_MIN || count > GUARD_GIFTS_MAX) return BAD;
        // A timed link says when it starts: one that starts too far ahead is refused before anything is paid.
        if (own(f, 'start')) {
            const start = f.start;
            if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0) return BAD;
            if (tooFar(start, deps.clock.now())) return { refused: 'far' };
        }
        if (own(f, 'rule')) {
            const rule = readRule(f.rule);
            if (rule === null || !fitsCount(rule, count)) return BAD;
            // An end comes at least its least length after the start (`endMinOf`: an hour, or the draw at the set time
            // and its hold where they are longer), and at most END_AHEAD_SEC after it (a day more, for a clock that is
            // off). The start is the set time, or the guard's own now: never a device's clock. From the guard's now,
            // half the least length is asked, since the page counted from its own clock.
            if (rule.end !== undefined) {
                const w = rule.when;
                const from = w.kind === 'at' ? w.t : deps.clock.now();
                if (rule.end < from + (w.kind === 'at' ? endMinOf(rule) : endMinOf(rule) / 2) || rule.end > from + END_AHEAD_SEC + DAY) return BAD;
            }
        }
        const usage = await store.usage();
        const quote = await quoteOf(tagOf(net), isBig(count), usage);
        return signs ? { quote: { ...quote, own: true } } : { quote };
    }

    async function opNew(body: unknown, net: string): Promise<Answer> {
        const f = fields(body, ['lid', 'kHash', 'pwHash', 'giverHash', 'rule', 'gifts'], proof === null ? ['txids'] : ['txids', 'own']);
        if (!f) return BAD;
        // A link is taken only with the transactions that paid for its gifts.
        const paidFirst = own(f, 'txids');
        if (!paidFirst && deps.unpaidNew !== true) return BAD;
        // What the first gift says for the link comes with the payments, and only with them. Under 'must' one that is
        // not a key and a signature is refused before anything is read; under 'try' it is only counted, later.
        let shown: Shown = null;
        if (own(f, 'own')) {
            if (!paidFirst) return BAD;
            shown = ownShape(f.own) ?? 'bad';
            if (shown === 'bad' && proof === 'must') return BAD;
        }
        if (!isB64(f.lid, LID_BYTES) || !isB64(f.kHash, HASH_BYTES) || !isB64(f.pwHash, HASH_BYTES) || !isB64(f.giverHash, HASH_BYTES)) return BAD;
        // Three proofs of three different things: two alike is a page that mixed them up.
        if (f.kHash === f.pwHash || f.kHash === f.giverHash || f.pwHash === f.giverHash) return BAD;
        const rule = readRule(f.rule);
        if (!rule) return BAD;
        const gifts = f.gifts;
        if (!Array.isArray(gifts) || gifts.length < GUARD_GIFTS_MIN || gifts.length > GUARD_GIFTS_MAX) return BAD;
        // A big link has neither a board nor a window.
        if (!fitsCount(rule, gifts.length)) return BAD;
        const big = isBig(gifts.length);
        const sealed: string[] = [];
        const pkh: string[] = [];
        const places = new Set<string>();
        for (const g of gifts as unknown[]) {
            const gf = fields(g, ['sealed', 'pkh']);
            if (!gf || !isB64(gf.sealed, SEALED_BYTES) || !isB64(gf.pkh, PKH_BYTES)) return BAD;
            // One place twice would be one gift handed out as two.
            if (places.has(gf.pkh)) return BAD;
            places.add(gf.pkh);
            sealed.push(gf.sealed);
            pkh.push(gf.pkh);
        }
        const tx: string[] = [];
        if (paidFirst) {
            const txids = f.txids;
            if (!Array.isArray(txids) || txids.length < 1 || txids.length > TXIDS_MAX) return BAD;
            for (const t of txids as unknown[]) {
                if (!isTxid(t) || tx.includes(t)) return BAD;
                tx.push(t);
            }
        }
        const now = deps.clock.now();
        const lid = f.lid;
        const fresh: Rec = { v: 1, made: now, k: f.kHash, p: f.pwHash, g: f.giverHash, rule, sealed, pkh, st: sealed.map(() => ({})), seats: [], nets: [], f: 0, z: 0, q: 0 };
        const same = (r: Rec): boolean =>
            r.k === fresh.k && r.p === fresh.p && r.g === fresh.g && ruleJson(r.rule) === ruleJson(rule) && r.sealed.join() === sealed.join() && r.pkh.join() === pkh.join();
        if (!paidFirst) return oldNew(lid, fresh, same, big, net);

        // The same body again is the page trying again: it is told what it was told, and nothing is counted again.
        const first = await load(lid, now);
        if (first === 'dead') return { refused: 'exists' };
        if (first) return same(first.rec) ? OK : { refused: 'exists' };
        const tag = tagOf(net);
        // A guarded link starts at most START_AHEAD_SEC ahead; links already made are not asked again (above).
        if (rule.when.kind !== 'now' && tooFar(rule.when.t, now)) return { refused: 'far' };
        // Every try is counted before the chain is read for it, while the count is under its limit: a network that
        // has used its hour up is told 'busy', and nothing is written.
        if ((await bumpUnder(`c:${tag}`, 3600, NEW_TRIES_PER_HOUR)) === null) return BUSY;
        // The link is not there yet: under 'must' its first gift must have signed for it, before the chain is read.
        // A checker that could not judge is a server to try again, never a link refused.
        const digest = (): Uint8Array => ownDigest(unb64(lid, LID_BYTES)!, unb64(fresh.k, HASH_BYTES)!, unb64(fresh.p, HASH_BYTES)!, unb64(fresh.g, HASH_BYTES)!, rule);
        if (proof === 'must') {
            const said = await proofOf(shown, pkh[0]!, digest);
            // A refusal is counted as it is given; a right signature only with the link it made (below).
            if (said !== 'proof-ok') {
                await tally(said);
                return said === 'proof-error' ? BUSY : BAD;
            }
        }

        // The named transactions, whole: final, and paying this link's gifts.
        const read = await Promise.all(tx.map(wholeTx));
        // One the chain does not know, or that is not final yet, is passed over when the others pay for everything.
        // While anything is left unpaid, or the fee is not carried, without it, the page asks again in a moment:
        // whatever would be refused is then answered "busy" instead (`no`).
        const ready: number[] = [];
        read.forEach((r, at) => {
            if (r !== null && r.final) ready.push(at);
        });
        if (ready.length === 0) return BUSY;
        const passed = ready.length < tx.length;
        const no = (a: Answer): Answer => (passed ? BUSY : a);
        const named = ready.map(at => tx[at]!);
        const txs = ready.map(at => read[at]!);
        const paid = new Set<string>();
        let project = 0n;
        const feeOf = big ? fees.big : fees.small;
        // The transactions the link is taken with and bound to: those that fund a gift or pay a whole fee.
        const kept: string[] = [];
        const keptTxs: (typeof txs)[number][] = [];
        txs.forEach((r, at) => {
            let funds = false;
            for (const o of r.outs) {
                if (o.pkh !== null && places.has(o.pkh) && !o.spent && fundsAGift(o)) {
                    paid.add(o.pkh);
                    funds = true;
                }
            }
            // One that funds no gift counts when it is the payment of the fee alone: a whole fee of its kind to the
            // project. Any other (a small top-up of a gift) is passed over: it is neither counted nor bound.
            if (!funds && (feeOf <= 0 || r.project < BigInt(feeOf))) return;
            kept.push(named[at]!);
            keptTxs.push(r);
            project += r.project;
        });
        // Every transaction named pays one of this link's own places: one that pays none is not its funding.
        if (txs.some(r => !r.outs.some(o => o.pkh !== null && places.has(o.pkh)))) return no({ refused: 'unfunded' });
        if (kept.length === 0) return no({ refused: 'unfunded' });
        // A gift no named transaction funds is read at its place, a few at the most, and only when the giver named as
        // many transactions as a link may name: the page names every one it saw, up to that many.
        const rest = pkh.filter(p => !paid.has(p));
        if (rest.length > 0 && (passed || rest.length > NEW_PLACE_READS || tx.length < TXIDS_MAX)) return no({ refused: 'unfunded' });
        const seen = await Promise.all(rest.map(p => placeOf(lid, p, true)));
        if (seen.some(x => x.fact === 'unknown')) return BUSY;
        if (seen.some(x => x.fact !== 'funded')) return { refused: 'unfunded' };

        // The fee, where one is due, paid to the project by the named transactions together.
        const quote = await quoteOf(tag, big, await store.usage());
        if (quote.full) return no({ refused: 'full' });
        const feeRefused: Answer = { refused: 'fee', fee: quote.fee };
        // What the link is bound to. Before a first gift signed (and under 'try'): every payment kept, and the fee is
        // what they pay the project together. Under 'must': the payment of the first gift that funds the most of the
        // link's gifts, and the one payment that carries the whole fee and pays the first gift's place (`bindingOf`).
        const choice = proof === 'must' ? choicesOf(pkh[0]!, keptTxs, quote.fee, places) : null;
        let funds: readonly string[] = kept;
        if (choice !== null) {
            const b = bindingOf(choice, kept, new Set(), quote.fee > 0);
            if (typeof b === 'string') {
                await tally(`bind-${b}`);
                return no(b === 'fee' ? feeRefused : { refused: 'unfunded' });
            }
            funds = b;
        } else if (quote.fee > 0 && project < BigInt(quote.fee)) return no(feeRefused);

        // The record is born paid: what the transactions say is in it, and what was read place by place.
        const c: Ctx = { rec: { ...fresh, tx: kept, f: now }, now, dirty: false, kill: false };
        // The wrapper the payment was stamped for, when every gift is: shown while the link's receivers wait.
        const w = paidWrapper({ txs: keptTxs.map(r => r.outs), gifts: pkh, fee: quote.fee, project });
        if (w !== null) c.rec.w = w;
        applyReading(c, kept, keptTxs.map(r => r.outs));
        absorb(c, new Map(rest.map((p, at) => [pkh.indexOf(p), seen[at]!] as const)));
        // Every link hands its gifts out in an order of its own (`orderOf`), made here once. A big link keeps the order itself.
        if (big) c.rec.ord = shuffled(pkh.length);
        else c.rec.o = b64(deps.random.bytes(ORDER_BYTES));
        const data = JSON.stringify(c.rec);
        let chosen = 0;
        for (let attempt = 0; attempt < LOOP_MAX; attempt++) {
            try {
                // One payment funds one link: the store binds the transactions to this one in the same step.
                // Its first look by the timed run is the first reading again of its transactions (`CHECKS_SEC`).
                // First looked at by the timed run an hour on, or when a draw's names taken ahead are cleared if sooner.
                if (await store.make(lid, data, big, funds, quote.fee > 0, Math.min(now + CHECKS_SEC[0]!, clearAtOf(fresh) ?? Infinity))) break;
            } catch (e) {
                if (e instanceof StoreFull) return { refused: 'full' };
                if (!(e instanceof FundsTaken)) throw e;
                // Under 'must', a payment bound to another link is passed over for the next that may be chosen, a few
                // times at the most; otherwise, and when none is left, the link is not taken.
                if (choice === null || ++chosen > BIND_TRIES) return no({ refused: 'unfunded' });
                const b = bindingOf(choice, kept, new Set(await store.bound(lid, kept)), quote.fee > 0);
                if (typeof b === 'string') {
                    await tally(`bind-${b}`);
                    return no(b === 'fee' ? feeRefused : { refused: 'unfunded' });
                }
                funds = b;
                continue;
            }
            // A name taken meanwhile: the same body is the same link.
            const held = await load(lid, now);
            if (held === 'dead') return { refused: 'exists' };
            if (held) return same(held.rec) ? OK : { refused: 'exists' };
            if (attempt === LOOP_MAX - 1) return BUSY;
        }
        // Counted against the network's free share only once it was made.
        try {
            await bump(`n:${tag}`, 3600);
            if (big) await bump(`b:${tag}`, 3600);
        } catch {
            /* the link is made; a count that failed is only a free link more */
        }
        // By day, where a signature is asked for: after every count of the hour, never ahead of one.
        if (proof === 'must') await tally('taken');
        // Under 'try' the answer is the one given without a signature, with the same calls before it. The link made, what
        // the signature says, and what 'must' would have answered are counted only after the answer is given (`later`):
        // nothing of it is loaded or run before, and whatever becomes of it leaves the link and its answer as they are.
        if (proof === 'try' && deps.later !== undefined) {
            const first = pkh[0]!;
            const fee = quote.fee;
            deps.later(async () => {
                try {
                    await tally('taken');
                    await tally(await proofOf(shown, first, digest));
                    const b = bindingOf(choicesOf(first, keptTxs, fee, places), kept, new Set(), fee > 0);
                    if (typeof b === 'string') await tally(`bind-${b}`);
                } catch {
                    /* counted or not, nothing else depends on it */
                }
            });
        }
        return OK;
    }

    /** A `new` without the transactions that paid for it, as it was taken before (`GuardDeps.unpaidNew`, tests only). */
    async function oldNew(lid: string, fresh: Rec, same: (r: Rec) => boolean, big: boolean, net: string): Promise<Answer> {
        const now = fresh.made;
        let counted = false;
        for (let attempt = 0; attempt < LOOP_MAX; attempt++) {
            const held = await load(lid, now);
            if (held === 'dead') return { refused: 'exists' };
            if (held) return same(held.rec) ? OK : { refused: 'exists' };
            if (!counted) {
                counted = true;
                if ((await bump(`n:${tagOf(net)}`, 3600)) > NEW_PER_HOUR) return BUSY;
                if (big && (await bump(`b:${tagOf(net)}`, 3600)) > BIG_PER_HOUR) return BUSY;
                if (big) fresh.ord = shuffled(fresh.pkh.length);
                else fresh.o = b64(deps.random.bytes(ORDER_BYTES));
            }
            if (await store.put(lid, JSON.stringify(fresh), null, big)) return OK;
        }
        return BUSY;
    }

    async function opLook(body: unknown): Promise<Answer> {
        const f = fields(body, ['lid']);
        if (!f || !isB64(f.lid, LID_BYTES)) return BAD;
        const now = deps.clock.now();
        const held = await load(f.lid, now);
        if (held === null || held === 'dead') return UNKNOWN;
        // A look asks the chain only about the giver's transactions, and only when what it knows of them is old.
        const read = await refresh(f.lid, held.rec, now, LOOK_FRESH_SEC);
        if (read?.ended) return UNKNOWN;
        const rec = read?.rec ?? held.rec;
        const w = rec.rule.when;
        const windowEnd = openWindow(rec, now)?.end ?? null;
        // The board, where the rule has one, is read off the record already in hand: no store, no chain. It is
        // given without a proof of the password, as the counts are: a place is no secret of the link (it is on
        // the chain), and a password is judged in one place only, the ask, where every try is counted.
        const board = boardOf(rec);
        const hold = holdOf(rec.rule);
        return {
            look: {
                when: w,
                windowSec: rec.rule.windowSec,
                windowEnd,
                perNet: rec.rule.perNet,
                password: rec.rule.password,
                count: rec.sealed.length,
                // A gift nobody was handed and whose paying output is spent is taken for gone until its place says otherwise.
                left: rec.st.filter(s => !s.x && !s.t).length,
                exact: rec.rt !== undefined && rec.st.every(s => s.c),
                // Once the link hands out nothing more, nothing is free: what is left is the giver's.
                free: isStopped(rec, now) ? 0 : Math.max(0, rec.st.filter(s => unhanded(s) && !s.t).length - (chosenRounds(rec) !== null ? reserved(rec, now) : 0)),
                next: windowEnd ?? (w.kind !== 'now' && now < w.t ? w.t : nextRound(w, rec.sealed.length, now)),
                now,
                ...(board !== undefined ? { board } : {}),
                // Left out for the usual length, as the rule leaves it out: such a look is what it always was.
                ...(hold !== HOLD_SEC ? { holdSec: hold } : {}),
                ...(rec.rule.each !== undefined ? { each: rec.rule.each } : {}),
                ...(rec.rule.after !== undefined ? { after: rec.rule.after } : {}),
                ...(rec.rule.seat !== undefined ? { seat: rec.rule.seat } : {}),
                ...(rec.rule.end !== undefined ? { end: rec.rule.end } : {}),
                ...(rec.rule.early !== undefined ? { early: rec.rule.early } : {}),
                ...(typeof rec.w === 'string' ? { wrapper: rec.w } : {}),
            },
        };
    }

    /**
     * The password of one network at one link. A right try only reads the counts, so people in one room who send
     * the right password at once are never in each other's way. A wrong try's first step is a count, each count one
     * step that no other can come between, in whichever guard it lands, and each adding only while the count is
     * under its limit: a count at its limit is left as it is, and the try goes no further. Whoever has used an
     * allowance up is refused, right or wrong alike and in the same words, until the ten minutes (or the six hours)
     * are over; where both are used up, the later end is told. So no more than PW_SHORT tries in ten minutes and
     * PW_LONG in six hours are ever told whether they were right. A count that cannot be written or read refuses
     * the try without a word about it (the caller says 'busy'). Null when the password is right and may be used.
     *
     * Any other seat: the ten minutes first, then the six hours. A try past the ten minutes' allowance is not counted
     * against the six hours: it was told nothing. While only the six hours are used up, wrong tries still fill the
     * ten minutes' count to its limit and no further.
     *
     * A seat that holds a gift at the link (`holder`) came in by the password, and only the six hours hold it up. Its
     * right try reads the six hours alone; its wrong try is counted in the six hours first, as the first step of
     * the try, so that a right try sent with it is judged on the same count; then in the ten minutes, up to their
     * limit, as anyone's. So its tries too are within PW_LONG in six hours, with the network's other tries.
     */
    async function password(lid: string, tag: string, now: number, right: boolean, holder: boolean): Promise<Answer | null> {
        const short = Math.floor(now / PW_SHORT_SEC);
        const long = Math.floor(now / PW_LONG_SEC);
        const shortKey = `p:${lid}:${tag}:${short}`;
        const longKey = `P:${lid}:${tag}:${long}`;
        /** The wait for the counts that are used up, until the later of their ends; null while neither is. */
        const wait = (shortUp: boolean, longUp: boolean): Answer | null =>
            shortUp || longUp ? { refused: 'password', until: Math.max(shortUp ? (short + 1) * PW_SHORT_SEC : 0, longUp ? (long + 1) * PW_LONG_SEC : 0) } : null;
        if (holder) {
            if (right) return wait(false, (await bump(longKey, PW_LONG_SEC, 0)) >= PW_LONG);
            const nl = await bumpUnder(longKey, PW_LONG_SEC, PW_LONG);
            if (nl === null) return wait(false, true);
            await bumpUnder(shortKey, PW_SHORT_SEC, PW_SHORT);
            return wait(false, nl >= PW_LONG) ?? { refused: 'password' };
        }
        if (right) {
            const [ns, nl] = await Promise.all([bump(shortKey, PW_SHORT_SEC, 0), bump(longKey, PW_LONG_SEC, 0)]);
            return wait(ns >= PW_SHORT, nl >= PW_LONG);
        }
        const ns = await bumpUnder(shortKey, PW_SHORT_SEC, PW_SHORT);
        // Past the ten already: told to wait, exactly as a right password would be now.
        if (ns === null) return wait(true, (await bump(longKey, PW_LONG_SEC, 0)) >= PW_LONG);
        const nl = await bumpUnder(longKey, PW_LONG_SEC, PW_LONG);
        // The try that uses an allowance up is told how long the network now waits.
        return wait(ns >= PW_SHORT, nl === null || nl >= PW_LONG) ?? { refused: 'password' };
    }

    async function opAsk(body: unknown, net: string): Promise<Answer> {
        const f = fields(body, ['lid', 'kProof', 'seat'], ['pwProof', 'lost', 'more', 'checkin']);
        if (!f) return BAD;
        // A name put in ahead of the set time is about no gift.
        const checkin = own(f, 'checkin');
        if (checkin && (f.checkin !== true || own(f, 'lost') || own(f, 'more'))) return BAD;
        const kProof = unb64(f.kProof, PROOF_BYTES);
        if (!isB64(f.lid, LID_BYTES) || !kProof || !isB64(f.seat, SEAT_BYTES)) return BAD;
        const pwProof = own(f, 'pwProof') ? unb64(f.pwProof, PROOF_BYTES) : null;
        if (own(f, 'pwProof') && !pwProof) return BAD;
        /** The gift the seat speaks of: one it lost, or one it is done with; never both. */
        let about: number | null = null;
        if (own(f, 'lost') && own(f, 'more')) return BAD;
        if (own(f, 'lost') || own(f, 'more')) {
            const i = own(f, 'lost') ? f.lost : f.more;
            if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= GUARD_GIFTS_MAX) return BAD;
            about = i;
        }
        const lost = own(f, 'lost') ? about : null;
        const more = own(f, 'more') ? about : null;
        const lid = f.lid;
        const seat = f.seat;
        const now = deps.clock.now();
        // The network's name at this link, and no other: what the record, the window and the password counts keep.
        const tag = tagAt(lid, net);
        const held = await load(lid, now);
        // A gift's number past a hundred is one only a big link has: for any other, the request is bad, as it always was.
        if (about !== null && about >= GIFTS_MAX && (held === null || held === 'dead' || !isBig(held.rec.pkh.length))) return BAD;
        // The record holds the hash of each proof: what is compared is two hashes, which tell nothing by how long it takes.
        if (held === null || held === 'dead' || held.rec.k !== b64(proofHash(kProof))) return wrong(tagOf(net));
        const first = held.rec;
        // A link whose rule makes no choice about rounds, and holds a browser to one gift, knows no such question.
        if (more !== null && !canMore(first)) return BAD;
        // Nor one that takes no names ahead.
        const ahead = aheadOf(first);
        if (checkin && ahead === null) return BAD;
        if (!first.rule.password) {
            if (pwProof) return BAD;
        } else {
            if (!pwProof) return { refused: 'password' };
            // Whether the seat holds a gift is looked up for every try, right or wrong, so both take the same steps.
            const refused = await password(lid, tag, now, first.p === b64(proofHash(pwProof)), holds(first, seat, now));
            if (refused) return refused;
        }

        // Made once and never changed, so the record read first says it for every round of this call. A record
        // whose order cannot be read is not handed out by its numbers instead: nothing is decided on it.
        const ordered = orderOf(first);
        if (ordered === 'broken') return BUSY;
        const order = ordered?.order ?? null;
        const turns = ordered?.turns ?? null;

        // "Lost" (or "more") from a seat that holds no such gift is answered from the record in hand, before the chain is asked
        // anything and with nothing written: the chain is asked only about a gift the seat holds.
        if (about !== null) {
            const row = first.seats.find(s => s[0] === seat);
            if (!row || row[2] !== about) return { lost: 'unheld' };
        }

        // A name put in before names are taken is told when they are, with nothing read or written. One put in at the
        // set time or after it is an ask like any other.
        if (checkin && now < ahead!.from) return { wait: ahead!.from };
        const putIn = checkin && now < ahead!.t;

        // What can be learned of the chain before deciding is learned first.
        // One who says a gift is lost, or asks for more, is answered from what the chain says now, not twenty seconds ago: the
        // transactions are read again unless they were read for this link a moment ago (LOST_FRESH_SEC), and then
        // the gift's own place is asked instead (`factNow`).
        // A name put in ahead hands nothing out, and reads nothing: a gift taken back meanwhile is seen at the next ask.
        const read = putIn ? null : await refresh(lid, first, now, about === null ? FRESH_SEC : LOST_FRESH_SEC);
        if (read?.ended) return UNKNOWN;
        const txNow = about !== null && read?.own === true;
        const known = await sweep(lid, first, now);
        let draw: Query['draw'] = null;
        /** The window whose draw this call has seen written into the record: by itself, or by another before it. */
        let settled: number | null = null;
        let reads = 0;
        // The link's line, on a link without draws. Only for a seat that has no gift yet and would be handed one that
        // nobody had: such an ask joins when its write lost to another's.
        interface Decided {
            readonly step: Step;
            readonly joins: boolean;
            readonly leave: readonly string[];
        }
        // A big link's line is the lighter one where the adapter allows it, and hands out more with one write.
        const lighter = light && isBig(first.pkh.length);
        const queue: Queue<Decided> | undefined =
            line && first.rule.windowSec === 0
                ? { seat, tag, joined: false, most: lighter ? LINE_SERVE_BIG : LINE_SERVE, light: lighter, looks: 0, since: now, late: false, joins: d => d.joins, leave: d => d.leave }
                : undefined;
        try {
            for (let round = 0; round < LOOP_MAX; round++) {
                let spent = 0;
                for (const k of known.values()) if (k.fact === 'empty') spent++;
                // One gift is asked about; when another ask took it meanwhile, twice as many the next time, so
                // that a crowd is served in a few steps. Past a gift read as not there, never beyond the limit.
                const batch = spent === 0 ? Math.min(BATCH_MAX, 2 ** reads) : Math.max(1, Math.min(2 ** reads, CHAIN_TRIES - spent));
                const q: Query = { seat, tag, lost, more, txNow, known, draw, batch, spent, seed: () => b64(deps.random.bytes(16)), order, turns, ...(putIn ? { checkin: true as const } : {}) };
                // Said anew by every decision, so that it speaks of the one whose record was written (or read
                // unchanged): the window this call fetched is no longer waiting for its draw there.
                let made = false;
                const done = await commit<Decided>(
                    lid,
                    now,
                    (c, inLine) => {
                        const had = c.rec.seats.some(s => s[0] === seat);
                        // A draw's counts go with the answer here, once, and not in `decide`: the line is decided on by
                        // it too, and those answers are never sent.
                        const step = withAhead(c.rec, c.now, seat, withDrawn(c.rec, c.now, decide(c, q)));
                        made = q.draw !== null && c.rec.rel?.t !== q.draw.t;
                        if (!c.dirty || !('answer' in step) || !('gift' in step.answer)) return { step, joins: false, leave: [] };
                        const joins = !had && c.rec.st[step.answer.gift.i]!.h?.length === 1;
                        const leave = queue ? serveLine(c, q, inLine, deps.clock.now()) : [];
                        // Its own place in the line is given up with the write, wherever in the line it stood.
                        if (queue?.joined && !leave.includes(seat)) leave.push(seat);
                        return { step, joins, leave };
                    },
                    queue,
                );
                if (done === 'none') return UNKNOWN;
                if (done === 'busy') return BUSY;
                if (made) settled = draw!.t;
                const { step } = done.out;
                if ('answer' in step) {
                    if (!step.enter) return ahead === null ? step.answer : await ownName(step.answer, ahead);
                    const entered = await entries.add(lid, step.enter.t, seat, step.enter.net, step.enter.rank, step.enter.most);
                    if (entered === 'in') return step.answer;
                    if (entered === 'net') return fullNet(first, now);
                    // Not in the draw: a window that holds all it can says so, and one whose draw was made
                    // meanwhile says to ask again, which then finds the window over.
                    return entered === 'full' ? { refused: 'full', until: step.enter.end } : BUSY;
                }
                if ('read' in step) {
                    const real = step.real === true;
                    const seen = await Promise.all(step.read.map(i => placeOf(lid, first.pkh[i]!, real)));
                    step.read.forEach((i, at) => known.set(i, seen[at]!));
                    reads++;
                } else {
                    draw = { t: step.draw, list: await entries.all(lid, step.draw) };
                }
            }
            return BUSY;
        } finally {
            // Where names are taken ahead, the window's seats are kept for `in` until the timed run clears them.
            if (draw && settled === draw.t && ahead === null) {
                // The draw of that window is made and written (by this call or another): who waited in it is no
                // longer needed. Only then: a call that fetched them and then failed (a write that lost, a store
                // that was late or threw) leaves the record still waiting for its draw, and the next ask finds
                // them, so that a draw is always made among those who waited. Left alone, they go with the
                // adapter's own expiry.
                try {
                    await entries.clear(lid, draw.t);
                } catch {
                    /* litter */
                }
            }
        }

        /**
         * On a link that takes names ahead, what this seat's own name in the draw adds to an answer, read from the
         * window's seats (one read): a wait for the set time, while names are taken, is the draw's own wait for a seat
         * that put its name in; a wait that says a draw's numbers says whether the seat was in it (`in`). A read that
         * fails is "busy" for the first, nothing having been written, and takes the numbers off the second rather
         * than say the seat was not in the draw.
         */
        async function ownName(a: Answer, at: { readonly from: number; readonly t: number }): Promise<Answer> {
            if (!('wait' in a) || a.draw === true || a.in === true) return a;
            if (now >= at.from && now < at.t && a.wait === at.t) {
                try {
                    return (await entries.has(lid, at.t, seat)) ? { wait: at.t + first.rule.windowSec, draw: true } : a;
                } catch {
                    return BUSY;
                }
            }
            if (a.drawn === undefined) return a;
            try {
                return (await entries.has(lid, at.t, seat)) ? { ...a, in: true } : a;
            } catch {
                const { drawn: _, ...rest } = a;
                return rest;
            }
        }
    }

    async function opDrop(body: unknown, net: string): Promise<Answer> {
        const f = fields(body, ['lid', 'giverProof']);
        if (!f) return BAD;
        const proof = unb64(f.giverProof, PROOF_BYTES);
        if (!isB64(f.lid, LID_BYTES) || !proof) return BAD;
        const now = deps.clock.now();
        const held = await load(f.lid, now);
        if (held === null || held === 'dead' || held.rec.g !== b64(proofHash(proof))) return wrong(tagOf(net));
        const done = await commit(f.lid, now, c => {
            c.kill = true;
        });
        return done === 'busy' ? BUSY : OK;
    }

    /**
     * The giver's page says which transactions paid for the gifts. From then on what is left is read from those
     * few transactions (each output names its spender), not place by place. The same list again changes nothing;
     * another list takes its place.
     */
    async function opFunded(body: unknown, net: string): Promise<Answer> {
        const f = fields(body, ['lid', 'giverProof', 'txids']);
        if (!f) return BAD;
        const proof = unb64(f.giverProof, PROOF_BYTES);
        const txids = f.txids;
        if (!isB64(f.lid, LID_BYTES) || !proof || !Array.isArray(txids) || txids.length < 1 || txids.length > TXIDS_MAX) return BAD;
        const tx: string[] = [];
        for (const t of txids as unknown[]) {
            if (!isTxid(t) || tx.includes(t)) return BAD;
            tx.push(t);
        }
        const lid = f.lid;
        const now = deps.clock.now();
        const held = await load(lid, now);
        if (held === null || held === 'dead' || held.rec.g !== b64(proofHash(proof))) return wrong(tagOf(net));
        const outs = await Promise.all(tx.map(outputsOf));
        // A list is taken only once the chain has shown every transaction of it: the page tries again. The same
        // list is then never taken while the chain is away and refused when it is back.
        if (outs.some(o => o === null)) return BUSY;
        const read = outs as Out[][];
        // Transactions that pay none of the link's gifts are not its funding: a slip, and nothing to count by.
        if (!read.some(list => list.some(o => o.pkh !== null && held.rec.pkh.includes(o.pkh)))) return BAD;
        const done = await commit(lid, now, c => {
            if (c.rec.tx?.join() !== tx.join()) {
                forgetReading(c);
                c.rec.tx = tx;
            }
            applyReading(c, tx, read);
            if (takenBack(c.rec)) c.kill = true;
        });
        if (done === 'none') return UNKNOWN;
        if (done === 'busy') return BUSY;
        txFailed.delete(lid);
        return OK;
    }

    /**
     * The guard's forgetting, for one link nobody may be asking about (`Guard.tidy`). It does what an ask does
     * before it decides, and nothing after: the record is read (which ends a link whose time is over, `read`) and
     * a link never seen paid is read on the chain a few gifts at a time (`sweep`). No rule is written here a
     * second time; only the moments at which those rules next apply are worked out, from the same values.
     * Every call to the store and the chain has the end every other operation gives it.
     */
    async function tidy(lid: string): Promise<'gone' | number> {
        let now = 0;
        try {
            now = deps.clock.now();
            // A name no link can have was never there, and the store is not asked about it.
            if (!isB64(lid, LID_BYTES)) return 'gone';
            let held = await read(lid, now);
            if (held !== null && 'rec' in held) {
                const known = await sweep(lid, held.rec, now);
                if (known.size > 0) {
                    // A chain that could not be asked forgets nothing: later, not at once.
                    for (const k of known.values()) if (k.fact === 'unknown') return now + HOUR;
                    held = await read(lid, now);
                    // Still not seen paid and still kept: there are more gifts to read, a few with each call.
                    if (held !== null && 'rec' in held && held.rec.f === 0) return now;
                }
            }
            if (held !== null && 'rec' in held) {
                const rec = held.rec;
                // The giver's transactions are read again a few times after the link was made, so that a link taken
                // back before anyone came is forgotten even when nobody asks about it.
                const due = rec.tx !== undefined ? CHECKS_SEC.map(x => rec.made + x).filter(at => at <= now && (rec.rt === undefined || rec.rt < at)) : [];
                if (due.length > 0) {
                    const r = await refresh(lid, rec, now, 0);
                    if (r === null) return now + HOUR;
                    held = await read(lid, now);
                }
            }
            if (held !== null && 'rec' in held && idleFrom(held.rec) <= now) {
                // A link nobody opened, a week after its start, while a cap is nearly full: forgotten. The giver's
                // transactions are read first, so that a gift taken since the last reading is seen.
                const usage = await store.usage();
                if (nearlyFull(usage, isBig(held.rec.pkh.length))) {
                    if (held.rec.tx !== undefined) {
                        await refresh(lid, held.rec, now, HOUR);
                        held = await read(lid, now);
                        // Transactions that could not be read forget nothing: later, not at once.
                        if (held !== null && 'rec' in held && held.rec.tx !== undefined && (held.rec.rt === undefined || now - held.rec.rt >= HOUR)) return now + HOUR;
                    }
                    if (held !== null && 'rec' in held && idleFrom(held.rec) <= now) {
                        const done = await commit(lid, now, c => {
                            if (!opened(c.rec)) c.kill = true;
                        });
                        if (done === 'busy') return now + HOUR;
                        held = await read(lid, now);
                    }
                }
            }
            if (held !== null && 'rec' in held) {
                // Where names were taken ahead: the window's seats, and those whose promise lapsed, once nothing more
                // is told of them. Cleared first, then marked so in the record, in one write.
                const at = clearAtOf(held.rec);
                if (at !== null && at <= now) {
                    await entries.clear(lid, aheadOf(held.rec)!.t);
                    const done = await commit(lid, now, c => {
                        if (clearAtOf(c.rec) === null) return;
                        delete c.rec.lw;
                        c.rec.cl = 1;
                        c.dirty = true;
                    });
                    if (done === 'busy') return now + HOUR;
                    held = await read(lid, now);
                }
            }
            if (held === null) return 'gone';
            let next: number;
            if ('dead' in held) {
                // A write that lost to another leaves the record as it was: it is looked at again soon.
                if (!held.sure) return now + HOUR;
                // What is left of a forgotten link keeps the name taken until the link would have ended.
                next = endsAt({ made: held.dead });
            } else {
                const rec = held.rec;
                // The days begin when the last gift is known gone; while one is not, the link is looked at now and then.
                next = Math.min(endsAt(rec), rec.z > 0 ? rec.z + KEEP_GONE_SEC : now + KEEP_LOOK_SEC, forgetEndedAt(rec) ?? Infinity);
                if (rec.f === 0) next = Math.min(next, unpaidAt(rec));
                if (rec.tx !== undefined) for (const x of CHECKS_SEC) if (rec.made + x > now) next = Math.min(next, rec.made + x);
                // Nobody opened it: looked at a week after its start, then every IDLE_LOOK_SEC while it stays so.
                const idle = idleFrom(rec);
                if (idle !== Infinity) next = Math.min(next, idle > now ? idle : now + IDLE_LOOK_SEC);
                next = Math.min(next, clearAtOf(rec) ?? Infinity);
            }
            return Number.isSafeInteger(next) && next > now ? next : now + DAY;
        } catch {
            // Whatever went wrong stays here, as with a request: nothing was forgotten that should not be.
            return now + HOUR;
        }
    }

    async function handle(op: string, body: unknown, net: string, how?: Asked): Promise<Answer> {
        try {
            // The network is the adapter's to give: without one nothing can be counted, so nothing is done.
            if (typeof net !== 'string' || net.length === 0 || net.length > 64) return BUSY;
            if (op === 'new') return await opNew(body, net);
            if (op === 'quote') return await opQuote(body, net, how);
            if (op === 'look') return await opLook(body);
            if (op === 'ask') return await opAsk(body, net);
            if (op === 'drop') return await opDrop(body, net);
            if (op === 'funded') return await opFunded(body, net);
            return BAD;
        } catch {
            // Whatever went wrong stays here: the caller is told to try again and nothing else.
            return BUSY;
        }
    }

    async function handleText(op: string, text: string, net: string, how?: Asked): Promise<Answer> {
        // In bytes, as the body came: a character may be several, and the count in characters is the cheaper test.
        const most = bodyMaxOf(op);
        if (typeof text !== 'string' || text.length > most || utf8(text).length > most) return BAD;
        let body: unknown;
        try {
            body = JSON.parse(text);
        } catch {
            return BAD;
        }
        return handle(op, body, net, how);
    }

    return { handle, handleText, tidy };
}
