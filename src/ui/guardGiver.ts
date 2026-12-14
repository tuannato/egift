/*
 * The giver's side of a guarded link, as one piece only a giver fetches (the create step asks for it when the
 * guarded answer is chosen): the panel of choices, the making of the link, and what the screen that funds shows for
 * it. A receiver's page carries none of it.
 *
 * A guarded link is two links. The ROOT link is today's shared link of the root secret M: the gifts are its gifts,
 * it is what the giver funds, and it is the giver's rescue. It is never posted, and is shown only as a line of text
 * (`core/rescue.ts`). The POSTED link carries another secret, K, made fresh at each press of Create; the gifts' keys
 * are sealed under it and left with the guard, which hands them out by the giver's rule (`core/guard`).
 *
 * Nothing here is stored or logged: K, M, the password and the proofs live in memory, and leave the page only as
 * the body of a request to the guard, which holds no secret (`core/guard/seal.ts`).
 */
import { BIG_GIFTS_MAX, GIFTS_MAX, decodeFragment, encodeLink, feeFundLinks, formatXec, fundingPlaces, newSecret } from '../core';
import type { FundLinks, PackageKey } from '../core';
import { parseEcashAddress } from '../core/address';
import { PROJECT_ADDRESS } from '../core/project';
import type { Chain } from '../core/types';
import { bigGuarded } from '../core/gate';
import { guardedAgrees, makeGuarded, type Guarded } from '../core/guard/gifts';
import { END_MIN_SEC, START_AHEAD_DAYS, TXIDS_MAX, forgetOf, freeFrom, newerRule, readRule, safeAfterStop, stopAtOf, type Rule } from '../core/guard/rule';
import { LID_BYTES, canSeal, giftFromWire, giverProofOf, newToWire, type GuardNew } from '../core/guard/seal';
import { ownOf, type Own } from '../core/guard/ownSign';
import { b64urlDecode, b64urlEncode } from '../core/link';
import { rescueLine } from '../core/rescue';
import { getLang, t } from '../i18n';
import { h, openOut } from './dom';
import type { Child } from './dom';
import { bigScreen, keepBig } from './bigGiver';
import { noteMade } from './guardMade';
import { guardCall, type GuardFail, type GuardResult, type GuardSend } from './guardClient';
import { LOOK_AGAIN_MS, cannotWhy, factWords, fmtDay, honestWords, ruleFacts, ruleWords, type GuardPick } from './guardPanel';
import { ruleShort, withStrong } from './guardWords';
import { fmtEnd, fmtWhen } from './timedText';
import { track } from './busy';
import { appRoad, isInAppBrowser } from './inapp';
import { copyText, linkButtons } from './linkBox';
import { qrPanel } from './screens/qr';
import type { GuardedBatch, MadeBatch } from './session';

export { bigBox, bigCount, bigFileLines, bigLow, bigPace, bigSummary, bigToken } from './bigGiver';
export { guardPanel, guardTruths, ruleOf, ruleWords, ruleSum, takesAll, honestWords, fmtDay, forgetAtOf, cannotWhy, GUARD_KEEP_DAYS, WINDOW_STEPS, EVERY_STEPS } from './guardPanel';
export type { GuardPanel, GuardPick, GuardState } from './guardPanel';

/** A proof's hash is a SHA-256: this many bytes. */
const HASH_BYTES = 32;

// ---- What only a giver asks of the guard ----

const done = (a: Record<string, unknown>): true | undefined => (a.ok === true ? true : undefined);

/** How long the guard is waited for when it is given a big link: its body is many times longer, and so is its work. */
export const NEW_BIG_WAIT_MS = 60_000;

/**
 * Leave a new link's sealed keys and rule with the guard, with the transactions that paid its gifts: the guard takes
 * a link only once they are paid. `body` is the text the giver's page made once; every try sends that very text with
 * the payments seen, and the guard answers a link it already holds as it did the first time. `waitMs`: how long the
 * answer is waited for, when not the usual time.
 */
export async function guardNew(send: GuardSend, body: string, txids: readonly string[], waitMs?: number, signed?: Signed): Promise<GuardResult<true>> {
    const go = (own?: Own): Promise<GuardResult<true>> => guardCall(send, 'new', withTxids(body, txids, own), done, waitMs);
    // What the first gift says for the link goes only where the guard asked for it.
    const r = await go(signed?.asked ? signed.own : undefined);
    if (signed === undefined || r.ok || r.why !== 'refused' || r.reason !== 'bad') return r;
    // A guard that does not read it (one from before it, or switched back) refuses the body whole: sent again without it.
    if (signed.asked) return go();
    // A guard that asks for it since the quote: asked once more, and sent once more with it where it now asks.
    const q = await guardCall(send, 'quote?own=1', signed.quote, quoted);
    return q.ok && q.value.own === true ? go(signed.own) : r;
}

/** What the link's first gift says for it; whether the quote asked for it; the quote's body, to ask it again. */
export interface Signed {
    readonly own: Own;
    readonly asked: boolean;
    readonly quote: string;
}

/** The body of `new` with the payments named in it, and what the first gift says for the link where it was asked for. */
function withTxids(body: string, txids: readonly string[], own?: Own): string {
    return JSON.stringify({ ...(JSON.parse(body) as object), txids: [...txids], ...(own !== undefined ? { own } : {}) });
}

/**
 * The most fee this page asks a giver to pay, in sats (1,000,000 XEC), whatever the server says: a figure above it is
 * read as an answer this page does not understand, and nothing is asked.
 */
export const FEE_MOST_SATS = 100_000_000n;

/** What the guard asks of a new link of this many gifts: its fee in sats (0 when none), or that it takes none now. */
export interface GuardQuote {
    readonly fee: bigint;
    readonly full: boolean;
    /** The guard asks that the link's first gift sign for it when it is registered. */
    readonly own?: true;
}
const quoted = (a: Record<string, unknown>): GuardQuote | undefined => {
    const q = a.quote as { fee?: unknown; full?: unknown } | undefined;
    if (q === null || typeof q !== 'object' || typeof q.full !== 'boolean') return undefined;
    const fee = q.fee;
    if (typeof fee !== 'number' || !Number.isSafeInteger(fee) || fee < 0 || BigInt(fee) > FEE_MOST_SATS) return undefined;
    return { fee: BigInt(fee), full: q.full, ...((q as { own?: unknown }).own === true ? { own: true as const } : {}) };
};

/**
 * Ask the guard, before anything is paid, whether it would take a link of `count` gifts now, and for what fee; `start`:
 * when a timed link starts (unix seconds), which may be too far ahead for a guarded link. Nothing is kept. `rule`: the
 * rule, shown only where it uses a choice an older guard would not know (`newerRule`): such a guard then says no now,
 * before anything is paid, and every other rule is asked about as it always was.
 */
export const guardQuote = (send: GuardSend, count: number, start?: number, rule?: Rule): Promise<GuardResult<GuardQuote>> =>
    guardCall(send, 'quote?own=1', quoteBody(count, start, rule), quoted);
const quoteBody = (count: number, start?: number, rule?: Rule): string =>
    JSON.stringify({ count, ...(start === undefined ? {} : { start }), ...(rule !== undefined && newerRule(rule) ? { rule } : {}) });

/** Tell the guard which transactions paid for a link's gifts, so that it can count what is left exactly. */
export const guardFunded = (send: GuardSend, o: { readonly lid: string; readonly giverProof: string; readonly txids: readonly string[] }): Promise<GuardResult<true>> =>
    guardCall(send, 'funded', JSON.stringify({ lid: o.lid, giverProof: o.giverProof, txids: o.txids }), done);

/** Have the guard forget a link: only its giver can ask. */
export const guardDrop = (send: GuardSend, o: { readonly lid: string; readonly giverProof: string }): Promise<GuardResult<true>> => guardCall(send, 'drop', JSON.stringify({ lid: o.lid, giverProof: o.giverProof }), done);

/**
 * Why a guarded link was not made. `seal`: this browser cannot seal a key, or the sealing failed. `agree`: what was
 * written, read back, did not open every sealed key to its own gift; nothing was sent. The rest are the guard's
 * (`guardClient.ts`).
 */
export type MakeFail = GuardFail | { readonly ok: false; readonly why: 'seal' | 'agree' | 'count' };

/**
 * A guarded link sealed, written and checked, not yet with the guard. `send` asks the guard what it would ask of the
 * link (`quote`); the link itself is left with it only after its gifts are paid (`postedStep`). `send` may be called again.
 */
export interface GuardAttempt {
    send(road: GuardSend): Promise<{ readonly ok: true; readonly made: GuardedBatch } | MakeFail>;
    /**
     * Ask the guard to forget this link, when the giver gives it up after a request that may have arrived. Never
     * waited for: a guard that holds nothing refuses.
     */
    drop(road: GuardSend): void;
}

/**
 * The body of `new` read back from its text, as the guard will read it: the sealed gifts in their order, the four
 * byte strings at their lengths, and the rule. Null for anything else.
 */
export function newFromText(text: string): { body: GuardNew; rule: Rule } | null {
    try {
        const w = JSON.parse(text) as { lid?: unknown; kHash?: unknown; pwHash?: unknown; giverHash?: unknown; gifts?: unknown; rule?: unknown };
        const bytes = (x: unknown, n: number): Uint8Array | null => {
            const b = typeof x === 'string' ? b64urlDecode(x) : null;
            return b !== null && b.length === n ? b : null;
        };
        const lid = bytes(w.lid, LID_BYTES);
        const kHash = bytes(w.kHash, HASH_BYTES);
        const pwHash = bytes(w.pwHash, HASH_BYTES);
        const giverHash = bytes(w.giverHash, HASH_BYTES);
        const rule = readRule(w.rule);
        if (!lid || !kHash || !pwHash || !giverHash || rule === null || !Array.isArray(w.gifts)) return null;
        const gifts = w.gifts.map((g: unknown, i) => giftFromWire({ ...(g as object), i }));
        if (gifts.some(g => g === null)) return null;
        return { body: { lid, kHash, pwHash, giverHash, gifts: gifts.map(g => g!) }, rule };
    } catch {
        return null;
    }
}

/**
 * Do the two texts a giver's page is about to let go of agree: the body for the guard, and the link to post? Both
 * are read back from their written form, as the guard and a receiver's page will read them, and every sealed key
 * must open with the link's secret (and the password) to the root secret's own key at its place, `gifts` of them.
 * Never throws.
 */
export async function textsAgree(bodyText: string, posted: string, m: Uint8Array, password: string | undefined, gifts: number): Promise<boolean> {
    try {
        const sent = newFromText(bodyText);
        const read = decodeFragment(posted.slice(posted.indexOf('#')));
        // As many gifts as the root link has: one left out would open to nobody.
        if (sent === null || sent.body.gifts.length !== gifts || read === null || read.guarded === undefined || read.many !== true) return false;
        return await guardedAgrees(read.secret, m, password, { body: sent.body, rule: sent.rule, guarded: read.guarded });
    } catch {
        return false;
    }
}

/**
 * Seal the gifts of a root secret under a posted secret made here and now, write the posted link and the body for
 * the guard, and check the two texts against each other before anything is sent. `m` and `keys` are the root
 * link's own (`keys[i]` is `deriveKey(m, i)`). Every call makes a new K: one is never used for two links, nor for
 * two presses.
 */
export async function prepareGuarded(o: {
    readonly m: Uint8Array;
    readonly keys: readonly PackageKey[];
    readonly password: string | undefined;
    readonly choice: GuardPick;
    readonly link: { readonly wrapper: string; readonly recipe?: string | undefined; readonly wish?: string | undefined };
    readonly origin: string;
}): Promise<GuardAttempt | { readonly ok: false; readonly why: 'seal' | 'agree' | 'count' }> {
    let sealed: Guarded;
    let posted: string;
    let body: string;
    try {
        // No guarded link holds more than this: 100, or a big link's most where this page makes big links (`core/gate.ts`).
        if (o.keys.length > (bigGuarded() ? BIG_GIFTS_MAX : GIFTS_MAX)) return { ok: false, why: 'count' };
        if (!canSeal()) return { ok: false, why: 'seal' };
        const k = newSecret();
        sealed = await makeGuarded(k, o.m, o.password, o.keys, o.choice);
        posted = encodeLink({ version: 1, secret: k, wrapper: o.link.wrapper, recipe: o.link.recipe, wish: o.link.wish, many: true, guarded: sealed.guarded }, o.origin);
        // Written once: a second try sends this very text, and the guard knows a body it already holds.
        body = JSON.stringify({ ...newToWire(sealed.body), rule: sealed.rule });
    } catch {
        return { ok: false, why: 'seal' };
    }
    // Before the guard is told anything: the text for it and the link to post, read back, must open every gift.
    if (!(await textsAgree(body, posted, o.m, o.password, o.keys.length))) return { ok: false, why: 'agree' };
    noteMade(body);
    // What the first gift says for the link, made now, before anything is paid, and sent only if the guard asks for it.
    let own: Own | null = null;
    try {
        own = ownOf(o.keys[0]!, sealed.body, sealed.rule);
    } catch {
        /* this browser cannot sign: said only to a guard that asks */
    }
    const lid = b64urlEncode(sealed.body.lid);
    const giverProof = b64urlEncode(giverProofOf(o.m));
    // A link with an end is forgotten sooner: the day the giver is told is the guard's own.
    const forgetAt = forgetOf(sealed.rule, Date.now());
    return {
        async send(road) {
            const w = sealed.rule.when;
            const start = w.kind === 'now' ? undefined : w.t;
            const q = await guardQuote(road, o.keys.length, start, sealed.rule);
            if (!q.ok) return q;
            // No room now: said as a busy server is, before anything is paid.
            if (q.value.full) return { ok: false, why: 'busy' };
            // Asked for a signature this browser could not make: said now, before anything is paid.
            if (q.value.own === true && own === null) return { ok: false, why: 'seal' };
            return { ok: true, made: { posted, rule: sealed.rule, forgetAt, lid, giverProof, body, fee: q.value.fee, kit: KIT, ...(own !== null ? { signed: { own, asked: q.value.own === true, quote: quoteBody(o.keys.length, start, sealed.rule) } } : {}) } };
        },
        drop(road) {
            void guardDrop(road, { lid, giverProof });
        },
    };
}

/**
 * What the giver's file holds: the rescue line, the rule in words, the date, and the gifts (for a big link, how many
 * and what they come to, never a list: `bigFileLines`). The link to post is
 * written only when `withPosted`, once the gifts are paid: the link is posted only when every gift holds what it
 * is meant to.
 */
export function rescueFile(batch: MadeBatch, gifts: readonly string[], withPosted: boolean): string {
    const g = batch.guarded!;
    // After an end or a stop, when taking back what is left takes no gift a receiver was handed just before.
    const safe = safeAfterStop(g.rule, batch.gifts.length);
    return [
        t('guard.file.rescue'),
        rescueLine(batch.link!),
        '',
        t('guard.file.posted'),
        withPosted ? g.posted : t('guard.file.later'),
        '',
        t('guard.file.rule'),
        ...ruleWords(g.rule),
        // With an end, what is left opens with the rescue line alone from the end on.
        g.rule.end !== undefined ? t('guard.forget.end', { time: fmtWhen(g.rule.end), date: fmtDay(g.forgetAt) }) : t('guard.forget', { date: fmtDay(g.forgetAt) }),
        ...(safe !== null ? [t('guard.file.wait', { until: fmtWhen(safe) })] : []),
        '',
        ...gifts,
    ].join('\n');
}

/**
 * Hand the giver's file to the browser as a download (`gift-rescue.txt`, an English name in every language; what is
 * in it follows the page). False when the browser would not, or where a download often does nothing and says
 * nothing (inside another app's browser): then the line is to be copied by hand.
 */
function downloadRescue(batch: MadeBatch, gifts: readonly string[], withPosted: boolean): boolean {
    try {
        const url = URL.createObjectURL(new Blob([rescueFile(batch, gifts, withPosted) + '\n'], { type: 'text/plain;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'gift-rescue.txt';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        return !isInAppBrowser();
    } catch {
        return false;
    }
}

/**
 * Step 1 of the screen that funds a guarded batch: the rescue line, as text, with Copy and Download and nothing
 * else. No QR, no share, never a link to tap: the line is the root link, and whoever has it has every gift.
 * `gifts`: the list of gifts as the file of any batch writes it (a big link's: its few lines). `onSaved` when the line is known to be kept.
 * `funded`: is the link to post on show yet; only then does the file hold it.
 */
function rescueStep(o: { batch: MadeBatch; gifts: readonly string[]; onSaved: () => void; funded: () => boolean }): Child[] {
    const line = rescueLine(o.batch.link!);
    const box = h('textarea', { class: 'linkbox guard-rescue', readonly: true, rows: Math.min(9, Math.max(3, Math.ceil(line.length / 34))), spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': t('guard.rescue.label') });
    box.value = line;
    box.addEventListener('focus', () => box.select());
    const msg = h('p', { class: 'small', role: 'status', 'aria-live': 'polite' });
    const tick = h('input', { type: 'checkbox', class: 'check-box' });
    const manual = h('label', { class: 'check', hidden: true }, tick, h('span', null, t('guard.rescue.manual')));
    const saved = (): void => {
        copy.classList.replace('btn-primary', 'btn-secondary');
        o.onSaved();
    };
    tick.addEventListener('change', () => {
        if (tick.checked) saved();
    });
    const byHand = (): void => {
        box.select();
        manual.hidden = false;
        msg.textContent = t('guard.rescue.copyfail');
    };
    const copy: HTMLButtonElement = h(
        'button',
        {
            type: 'button',
            class: o.batch.saved ? 'btn btn-secondary' : 'btn btn-primary',
            onclick: () => {
                const done = (ok: boolean): void => {
                    if (!ok) return byHand();
                    saved();
                    msg.textContent = t('guard.rescue.copied');
                };
                void copyText(line).then(done, () => done(false));
            },
        },
        t('guard.rescue.copy'),
    );
    const download = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary',
            onclick: () => {
                if (!downloadRescue(o.batch, o.gifts, o.funded())) return byHand();
                saved();
                msg.textContent = t('batch.save.downloaded');
            },
        },
        t('guard.rescue.download'),
    );
    // An end already near while the gifts are not paid: paid now, the link would hand out for a short while, or not
    // at all. Said, so that the giver makes a new link rather than pay for this one. Looked at again each minute while
    // the screen stands and nothing is paid.
    const end = o.batch.guarded!.rule.end;
    const near = h('p', { class: 'warning guard-end-near', role: 'status', hidden: true });
    let seen = false;
    const look = (): void => {
        if (end === undefined || (seen && !near.isConnected)) return;
        seen ||= near.isConnected;
        const left = end * 1000 - Date.now();
        near.hidden = o.funded() || left >= (END_MIN_SEC / 2) * 1000;
        near.textContent = near.hidden ? '' : t('guard.end.near', { time: fmtEnd(end) });
        if (!o.funded() && left > 0) setTimeout(look, 60_000);
    };
    // Once the screen around it is made: what says whether the gifts are paid is made after this step.
    setTimeout(look, 0);
    // Two sentences, the warning, the line and its two presses, one note: the rule and the date are said elsewhere
    // (the read-back, the step that posts the link, the file).
    return [
        near,
        h('p', null, ...withStrong(t('guard.rescue.body', { n: o.batch.gifts.length }), 'line', t('guard.rescue.name'))),
        h('p', { class: 'warning danger guard-rescue-keep' }, t('guard.rescue.keep')),
        box,
        h('div', { class: 'btn-row btn-row--equal' }, copy, download),
        msg,
        manual,
        // A big link's file lists no gift: it says so.
        h('p', { class: 'note' }, t(o.batch.gifts.length > GIFTS_MAX ? 'guard.rescue.file.big' : 'guard.rescue.file')),
    ];
}

/** How long to wait before telling the guard again, by itself, after it was busy or out of reach: then the giver is asked. */
export const FUNDED_WAITS_MS: readonly number[] = [3_000, 8_000, 20_000, 60_000];
/**
 * After the gifts are paid, a `new` answered busy (the payment not final yet, or the server busy) is tried this many
 * times more, at the last of the waits apart (about a quarter of an hour in all), while the page says it is waiting
 * for the network. Then the giver is asked.
 */
export const NEW_BUSY_MORE = 12;

/** Step 3 of that screen: the posted link, once the gifts are funded and the guard was told which payments funded them. */
export interface PostedStep {
    readonly el: Child[];
    /**
     * Called at every paint: are all the gifts funded, and by which transactions, as far as the page has seen.
     * `rounds`: how many rounds of reading the chain the screen has finished. A transaction may come a round after
     * the gifts were seen funded, so "no transaction seen" is said only once a whole round has passed since.
     */
    sync(o: { ready: boolean; txids: readonly string[]; rounds: number }): void;
    /** Is the link to post on show. */
    shown(): boolean;
    stop(): void;
}

/**
 * What to say beside the link to post once the time the giver set is past, at `nowMs`; nothing before it, or with no
 * time. It says what the server then does (`server/guard`). At a set time: a gift to each who comes; but while the draw
 * lasts nothing is handed out, and who comes is put in it. In rounds: every round due and not yet handed out goes as one,
 * whether a draw is on or not; and once what is left is free for all (`gifts`: how many the link has), that it is, or
 * that nothing more is handed out where the giver chose to stop. Past the end the giver set, that nothing more is.
 * After a stop or an end, until nothing handed before it is still kept for anybody (`safeAfterStop`), when to take
 * back what is left: the same moment "Gifts sent" says.
 */
export function lateSays(rule: Rule, nowMs: number, gifts: number): string {
    const w = rule.when;
    const stop = stopAtOf(rule, gifts);
    if (stop !== null && nowMs >= stop * 1000) {
        const safe = safeAfterStop(rule, gifts)!;
        // An end is said in short, as the rule's line says it; the end of rounds in full.
        const when = rule.end !== undefined ? fmtEnd : fmtWhen;
        if (nowMs < safe * 1000) return t(rule.end !== undefined ? 'sent.all.ended.wait' : 'sent.all.stopped.wait', { time: when(stop), until: when(safe) });
        return t(rule.end !== undefined ? 'guard.posted.end' : 'guard.posted.stop');
    }
    if (w.kind === 'now' || nowMs < w.t * 1000) return '';
    if (w.kind === 'drip') return t(rule.after === 'free' && nowMs >= freeFrom(w, gifts) * 1000 ? 'guard.posted.free' : 'guard.posted.drip');
    if (rule.windowSec === 0) return t('guard.posted.at');
    return t(nowMs < (w.t + rule.windowSec) * 1000 ? 'guard.posted.draw' : 'guard.posted.drawn');
}

/**
 * What the funding screen gives the step that posts the link, beside the batch. `chain`: to find the payment of a fee
 * asked for after the gifts were paid. `plain`: for a link of at most `GIFTS_MAX` gifts, make the gifts one plain link
 * instead (the screen is drawn again without the guard). `registered`: the server took the link.
 */
export interface PostedOptions {
    readonly batch: MadeBatch;
    readonly gifts: readonly string[];
    readonly send: GuardSend;
    readonly waits?: readonly number[];
    readonly chain?: Pick<Chain, 'read'> & Partial<Pick<Chain, 'detail'>>;
    readonly plain?: () => void;
    readonly registered?: () => void;
    /** How often the chain is read for the fee's payment, in ms. */
    readonly feeEveryMs?: number;
    /** Called after every paint of the step: whether the link is on show may have changed (`PostedStep.shown`). */
    readonly painted?: () => void;
}

/** How often the chain is read for the payment of a fee asked for after the gifts were paid. */
export const FEE_LOOK_MS = 5_000;

function postedStep(o: PostedOptions): PostedStep {
    const g = o.batch.guarded!;
    const waits = o.waits ?? FUNDED_WAITS_MS;
    const big = o.batch.gifts.length > GIFTS_MAX;
    let gone = false;
    let flying = false;
    let failed = false;
    let ready = false;
    let txids: readonly string[] = [];
    /** The round of reading in which the gifts were first seen funded: null until then. */
    let readyRound: number | null = null;
    /** How many times the list now in hand was sent and not taken; and the wait before the next try, when one runs. */
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    /** Before the server took the link: why the last `new` was not taken, once the page stopped trying by itself. */
    let refusedWhy: GuardFail | null = null;
    /** The last `new` was answered busy: the payment is not final yet, or the server is busy. */
    let waitingBusy = false;
    /** The fee the server asked for after the gifts were paid, in sats: null when it asked none. */
    let feeAsked: bigint | null = null;
    /** A big link's record was written by this step. */
    let keptBig = false;
    // The live regions get their words as they are shown: a region is read out when its text arrives, not when it is
    // un-hidden. Set only when they change, since the same words put in again may be read out again.
    const say = (el: HTMLElement, text: string): void => {
        if (el.textContent !== text) el.textContent = text;
    };
    const telling = h('p', { class: 'note guard-telling', role: 'status', 'aria-live': 'polite', hidden: true });
    const retry = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            onclick: () => {
                tries = 0;
                tell();
            },
        },
        t('common.retry'),
    );
    const untoldSays = h('p', { class: 'warning', role: 'status' });
    const untold = h('div', { class: 'stack guard-untold', hidden: true }, untoldSays, retry);

    // ---- Before the server took the link: what to do when it did not ----
    const refusedSays = h('p', { class: 'warning', role: 'alert' });
    const again = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-primary guard-retry',
            onclick: () => {
                tries = 0;
                refusedWhy = null;
                // Asked again without the fee: the network's hour may have turned meanwhile. A fee asked again is asked again.
                if (feeAsked !== null) {
                    feeAsked = null;
                    if (feeTimer !== null) clearTimeout(feeTimer);
                    feeTimer = null;
                }
                tell();
            },
        },
        t('common.retry'),
    );
    const plainBtn =
        !big && o.plain !== undefined
            ? h(
                  'button',
                  {
                      type: 'button',
                      class: 'btn btn-secondary guard-plain',
                      onclick: () => {
                          // A request may have arrived whatever came back: the server is asked to forget the link.
                          void guardDrop(o.send, { lid: g.lid, giverProof: g.giverProof });
                          stopAll();
                          // A fee asked for is not paid any more: its request goes away with the link.
                          feeAsked = null;
                          feeBox.hidden = true;
                          o.plain!();
                      },
                  },
                  t('guard.fail.plain'),
              )
            : null;
    const backHost = h('div', { class: 'stack take-all', hidden: true });
    const backBtn = big
        ? h(
              'button',
              {
                  type: 'button',
                  class: 'btn btn-secondary guard-takeback',
                  onclick: () => {
                      backBtn!.hidden = true;
                      backHost.hidden = false;
                      openTakeBack();
                  },
              },
              t('guard.new.takeback'),
          )
        : null;
    const openTakeBack = (): void => {
        if (o.chain === undefined) return;
        const chain = o.chain as Chain;
        backHost.replaceChildren(h('p', { class: 'note' }, t('sent.status.reading')));
        void import('../heavy')
            .then(m => m.sentTakeAll())
            .then(
                m => {
                    if (gone) return;
                    backHost.replaceChildren();
                    m.mountTakeAll(backHost, { chain, alive: () => !gone, id: `guard-back-${g.lid}` });
                },
                () => {
                    if (gone) return;
                    backHost.replaceChildren(h('p', { class: 'note' }, t('pkg.neterr')));
                    if (backBtn !== null) backBtn.hidden = false;
                },
            );
    };
    const refused = h(
        'div',
        { class: 'stack guard-new-fail', hidden: true },
        refusedSays,
        h('p', { class: 'note' }, t('guard.new.safe')),
        again,
        ...(plainBtn !== null ? [h('p', { class: 'note' }, t('guard.fail.plain.why')), plainBtn] : []),
        ...(backBtn !== null ? [backBtn, backHost] : []),
    );
    const refusedWords = (f: GuardFail): string => {
        if (f.why === 'refused' && f.reason === 'unfunded') return t('guard.new.unfunded');
        if (f.why === 'refused' && f.reason === 'full') return t('guard.new.full');
        if (f.why === 'refused' && f.reason === 'far') return t('guard.need.ahead', { days: START_AHEAD_DAYS });
        if (f.why === 'busy' || f.why === 'unreachable') return t('guard.new.unreachable');
        return t('guard.new.refused');
    };

    // ---- A fee the server asked for after the gifts were paid ----
    // The same ways to pay as the gifts had: Cashtab Web, the app, and a QR for a wallet on another device.
    const feeSays = h('p', { class: 'warning' });
    const feeWait = h('p', { class: 'note', role: 'status', 'aria-live': 'polite' });
    const feeBtns = h('div', { class: 'stack' });
    const feeAgain = h('p', { class: 'warning guard-fee-again', hidden: true }, t('guard.fee.again'));
    const feeQr = h('div', { class: 'qr-host' });
    // What a closed tab costs once a fee is paid: put in only when a fee is asked.
    const feeLost = h('div', null);
    const feeBox = h('div', { class: 'stack guard-fee-pay', hidden: true }, feeSays, feeBtns, feeAgain, feeQr, feeWait, feeLost);
    let feeTimer: ReturnType<typeof setTimeout> | null = null;
    /** A wallet was opened (or the QR shown) with this fee: a second press asks first, as one more payment is one more fee. */
    let feeOpened = false;
    const askFee = (fee: bigint): void => {
        const first = o.batch.gifts[0]!.place;
        let links: FundLinks;
        try {
            links = feeFundLinks({ fee, place: first });
        } catch {
            refusedWhy = { ok: false, why: 'strange' };
            return;
        }
        if (feeAsked !== fee) feeOpened = false;
        feeAsked = fee;
        say(feeSays, t('guard.fee.asked', { fee: formatXec(fee, getLang()) }));
        const payBtn = (text: string, primary: boolean, go: () => void): HTMLButtonElement => {
            let armed = false;
            const b = h('button', { type: 'button', class: primary ? 'btn btn-primary' : 'btn btn-secondary' }, text);
            b.addEventListener('click', () => {
                if (feeOpened && !armed) {
                    armed = true;
                    feeAgain.hidden = false;
                    b.textContent = t('batch.fund.sure');
                    return;
                }
                armed = false;
                b.textContent = text;
                feeAgain.hidden = true;
                feeOpened = true;
                go();
            });
            return b;
        };
        let qrOpen = false;
        const qrBtn = h('button', { type: 'button', class: 'btn btn-secondary', 'aria-expanded': 'false' }, t('created.fund.qr'));
        qrBtn.addEventListener('click', () => {
            qrOpen = !qrOpen;
            qrBtn.setAttribute('aria-expanded', String(qrOpen));
            // A wallet may pay from the QR: the buttons then ask before opening one again.
            if (qrOpen) feeOpened = true;
            feeQr.replaceChildren(...(qrOpen ? [qrPanel({ text: links.bip21 })] : []));
        });
        feeQr.replaceChildren();
        feeAgain.hidden = true;
        feeBtns.replaceChildren(
            // Synchronous: iOS blocks window.open after an await.
            payBtn(t('created.fund.web'), true, () => openOut(links.web)),
            h('div', { class: 'btn-row btn-row--equal' }, payBtn(t('created.fund.app'), false, () => openOut(appRoad(links))), qrBtn),
        );
        say(feeWait, t('guard.fee.waiting'));
        if (feeLost.childElementCount === 0) feeLost.append(h('p', { class: 'warning guard-fee-lost' }, t('guard.fee.lost')));
        lookForFee();
    };
    /** Read the first gift's place for the payment of the fee: a few satoshis there, in a transaction that pays the project the fee. */
    const lookForFee = (): void => {
        if (feeTimer !== null) clearTimeout(feeTimer);
        feeTimer = null;
        if (gone || feeAsked === null || o.chain === undefined) return;
        const fee = feeAsked;
        const chain = o.chain;
        const first = o.batch.gifts[0]!.place;
        // The project's output script, as a transaction's detail writes it: a plain payment to its hash.
        const project = `76a914${[...parseEcashAddress(PROJECT_ADDRESS)!.hash].map(b => b.toString(16).padStart(2, '0')).join('')}88ac`;
        void (async (): Promise<string | null> => {
            const s = await chain.read(first.address);
            for (const c of s.coins) {
                if (c.txid === undefined || txids.includes(c.txid) || c.sats >= o.batch.gifts[0]!.sats) continue;
                const d = await chain.detail?.(c.txid);
                if (d && d.outputs.some(x => x.script === project && x.sats >= fee)) return c.txid;
            }
            return null;
        })()
            .catch(() => null)
            .then(found => {
                if (gone || feeAsked === null) return;
                if (found === null) {
                    feeTimer = setTimeout(lookForFee, o.feeEveryMs ?? FEE_LOOK_MS);
                    return;
                }
                g.feeTx = found;
                feeAsked = null;
                tries = 0;
                tell();
            });
    };

    // Empty until the link is shown: the link to post is in the page only once it may be posted.
    const box = h('textarea', { class: 'linkbox guard-posted', readonly: true, rows: Math.min(9, Math.max(3, Math.ceil(g.posted.length / 34))), spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': t('guard.posted.label') });
    box.addEventListener('focus', () => box.select());
    /** Where Copy and Share go, made when the link is first shown. */
    const buttonsHost = h('div', { hidden: true });
    let filled = false;
    const fill = (): void => {
        if (filled) return;
        filled = true;
        box.value = g.posted;
        // Copying it is the next thing to do here: the solid button.
        buttonsHost.replaceWith(linkButtons({ link: g.posted, onSaved: () => {}, select: () => box.select(), primary: true }));
    };
    // The time the giver set is past: said when the link is shown, or at that moment if the link stands there already.
    const late = h('p', { class: 'warning guard-posted-late', role: 'status', hidden: true });
    let turn: ReturnType<typeof setTimeout> | null = null;
    const paintLate = (): void => {
        if (turn !== null) clearTimeout(turn);
        turn = null;
        const now = Date.now();
        const says = shown() ? lateSays(g.rule, now, o.batch.gifts.length) : '';
        late.hidden = says === '';
        say(late, says);
        const w = g.rule.when;
        const n = o.batch.gifts.length;
        const stop = stopAtOf(g.rule, n);
        const end = stop !== null ? [stop, safeAfterStop(g.rule, n)!] : [];
        if (gone || !shown() || (w.kind === 'now' && end.length === 0)) return;
        // The next moment at which what is said changes: the time itself, then the end of the draw, the end of the
        // rounds, or the stop and the moment from when taking back is safe.
        const next = [...(w.kind !== 'now' ? [w.t, w.t + g.rule.windowSec] : []), ...(w.kind === 'drip' && g.rule.after !== undefined ? [freeFrom(w, n)] : []), ...end].sort((a, b) => a - b).find(x => x * 1000 > now);
        if (next !== undefined) turn = setTimeout(paintLate, Math.min(next * 1000 - now, LOOK_AGAIN_MS));
    };
    const qrHost = h('div', { class: 'qr-host' });
    let qrOpen = false;
    const qr = h('button', { type: 'button', class: 'btn btn-quiet', 'aria-expanded': 'false' }, t('link.qr.show'));
    qr.addEventListener('click', () => {
        qrOpen = !qrOpen;
        qr.setAttribute('aria-expanded', String(qrOpen));
        qr.textContent = t(qrOpen ? 'link.qr.hide' : 'link.qr.show');
        qr.classList.toggle('btn-back', qrOpen);
        // Said as it is: this link is not the gifts, it is the way to ask the guard for one.
        qrHost.replaceChildren(...(qrOpen ? [qrPanel({ text: g.posted, title: t('guard.posted.label'), warning: t('guard.posted.qr'), print: true })] : []));
    });
    // The file of step 1 again, now with the link to post in it: storage never holds a link, so after this screen
    // the link is only where the giver put it.
    const againSaid = h('p', { class: 'small', role: 'status', 'aria-live': 'polite' });
    const fileAgain = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-quiet guard-again',
            onclick: () => {
                againSaid.textContent = t(downloadRescue(o.batch, o.gifts, true) ? 'batch.save.downloaded' : 'guard.posted.againfail');
            },
        },
        t('guard.posted.again'),
    );
    const link = h(
        'div',
        { class: 'linkbox-wrap guard-posted-wrap', hidden: true },
        box,
        buttonsHost,
        late,
        // People who open the link stop at the password: the giver is reminded to tell it (never shown here).
        g.rule.password ? h('p', { class: 'warning guard-posted-pw' }, t('guard.posted.pw')) : null,
        // One gift at a time where a choice about rounds is made, or a browser may have several.
        h('p', { class: 'note guard-note' }, ...withStrong(t(g.rule.each !== undefined || g.rule.after !== undefined || g.rule.seat !== undefined ? 'guard.posted.body.rounds' : 'guard.posted.body', { rule: ruleShort(g.rule, ', ', false), date: fmtDay(g.forgetAt) }), 'server', t('guard.server'))),
        fileAgain,
        againSaid,
        qr,
        qrHost,
    );
    /** The payments named to the server: the fee's own first, so that it is among those it reads. */
    const named = (): string[] => [...new Set([...(g.feeTx !== undefined && g.registered !== true ? [g.feeTx] : []), ...txids])].slice(0, TXIDS_MAX);
    const key = (): string => txids.join(',');
    const told = (): boolean => g.told !== undefined && g.told === key();
    const waiting = (): boolean => flying || timer !== null;
    const taken = (): boolean => g.registered === true;
    const shown = (): boolean => ready && taken() && !waiting() && (told() || failed);
    const paint = (): void => {
        telling.hidden = !(ready && waiting());
        say(telling, telling.hidden ? '' : t(taken() ? 'guard.posted.telling' : waitingBusy ? 'guard.posted.confirming' : 'guard.sending'));
        untold.hidden = !(ready && taken() && !waiting() && failed && !told());
        say(untoldSays, untold.hidden ? '' : t('guard.posted.untold'));
        // With no transaction seen there is nothing to send again.
        retry.hidden = txids.length === 0;
        // The ways out stand under a fee asked for too: the giver who will not pay it is not left without one.
        refused.hidden = !(ready && !taken() && !waiting() && (refusedWhy !== null || feeAsked !== null));
        refusedSays.hidden = refusedWhy === null;
        say(refusedSays, refused.hidden || refusedWhy === null ? '' : refusedWords(refusedWhy));
        feeBox.hidden = !(ready && !taken() && feeAsked !== null);
        // Under the fee box, whose wallet button is the one solid button, Try again is a quiet one.
        again.classList.toggle('btn-primary', feeBox.hidden);
        again.classList.toggle('btn-secondary', !feeBox.hidden);
        // Shown once the guard knows the payments; or, when it could not be told, with the line that says what that costs.
        if (shown()) fill();
        link.hidden = !shown();
        paintLate();
        o.painted?.();
    };
    const rest = (): void => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
    };
    const stopAll = (): void => {
        gone = true;
        rest();
        if (turn !== null) clearTimeout(turn);
        if (feeTimer !== null) clearTimeout(feeTimer);
    };
    /** Try again by itself, a few times further apart, when the answer may change in a moment. True when it will. */
    const later = (r: GuardFail): boolean => {
        // A busy answer to the paid link goes on a while longer at the last wait: the payment may not be final yet.
        const more = !taken() && r.why === 'busy' && tries < waits.length + NEW_BUSY_MORE ? waits[waits.length - 1] : undefined;
        const wait = r.why === 'busy' || r.why === 'unreachable' ? (waits[tries] ?? more) : undefined;
        tries++;
        if (wait === undefined) return false;
        timer = setTimeout(() => {
            timer = null;
            tell();
        }, wait);
        return true;
    };
    function tell(): void {
        if (gone || flying || txids.length === 0 || feeAsked !== null) return;
        rest();
        const sent = key();
        flying = true;
        failed = false;
        paint();
        if (!taken()) {
            // The server takes the link now, with the payments that paid its gifts.
            void guardNew(o.send, g.body, named(), big ? NEW_BIG_WAIT_MS : undefined, g.signed).then(r => {
                flying = false;
                if (gone) return;
                waitingBusy = !r.ok && r.why === 'busy';
                if (r.ok) {
                    g.registered = true;
                    g.told = sent;
                    tries = 0;
                    refusedWhy = null;
                    // A big link's one record is written now: before, the server might never have taken it.
                    if (big) keepBig(o.batch);
                    o.registered?.();
                } else if (r.why === 'refused' && r.reason === 'fee' && r.fee !== undefined && BigInt(r.fee) <= FEE_MOST_SATS && g.feeTx === undefined) {
                    askFee(BigInt(r.fee));
                } else if (key() === sent && !later(r)) {
                    refusedWhy = r;
                }
                paint();
                if (taken() && ready && key() !== sent && !waiting()) tell();
            });
            return;
        }
        const list = [...txids];
        void guardFunded(o.send, { lid: g.lid, giverProof: g.giverProof, txids: list }).then(r => {
            flying = false;
            if (gone) return;
            if (r.ok) {
                g.told = sent;
                tries = 0;
            } else if (key() === sent) {
                // Busy, or out of reach: tried again by itself a few times, further apart each time. Any other
                // answer, or the last of those tries, is put to the giver.
                if (!later(r)) failed = true;
            }
            paint();
            // The payments seen changed while this was on its way (a gift left out, then paid): the new list is told.
            if (ready && key() !== sent && !waiting()) tell();
        });
    }
    return {
        el: [telling, feeBox, refused, untold, link],
        shown,
        sync(s) {
            const was = key();
            // A big link's record on "Gifts sent" is written as soon as its gifts are seen paid, so that a tab closed
            // before the server took the link still leaves a card with the way back; once taken, with its rule.
            if (big && s.ready && !keptBig) {
                keptBig = true;
                keepBig(o.batch, taken());
            }
            ready = s.ready;
            if (!ready) readyRound = null;
            else readyRound ??= s.rounds;
            // The guard reads no more than this many: the first seen are the ones sent.
            txids = s.txids.slice(0, TXIDS_MAX);
            if (key() !== was) {
                // Another list is another thing to tell: what failed for the old one says nothing about it.
                failed = false;
                if (taken()) tries = 0;
                rest();
            }
            if (ready && !waiting() && !failed && refusedWhy === null && !told()) {
                // Funded, and no transaction of it seen even a whole round after: nothing to tell the guard with.
                if (txids.length > 0) tell();
                else if (s.rounds > readyRound!) {
                    if (taken()) failed = true;
                    else refusedWhy = { ok: false, why: 'refused', reason: 'unfunded' };
                }
            }
            paint();
        },
        stop() {
            stopAll();
        },
    };
}

/**
 * The read-back's lines about a guarded link: how the gifts will be handed out, in words; that its time is near, if it
 * is (`soon`, which the panel keeps right); and what it does and does not promise.
 */
export function readBack(rule: Rule, soon: HTMLElement | null): HTMLElement[] {
    return [h('p', { class: 'label confirm-guard-title' }, t('people.guard')), ...ruleFacts(rule).map(f => h('p', { class: 'note confirm-rule', 'data-fact': f.key }, factWords(f))), ...(soon !== null ? [soon] : []), h('p', { class: 'warning' }, honestWords(rule, fmtDay(forgetOf(rule, Date.now()))))];
}

/**
 * Leave the sealed keys with the guard; only once it holds them, and the posted link agrees, is there a batch to fund
 * (`made`, with the guarded link on it). Anything else is said in words in `host`, in place of the Create button, with
 * what can be done. Tried again only where a moment may change the answer (a busy guard, or one out of reach), with
 * the very same body; a refusal, an answer not understood, or a link that did not come out right would come back the
 * same, so the plain link these gifts already are is offered first. Above `GIFTS_MAX` gifts there is no plain link:
 * try again, or go back. Giving the link up (plain, or back) tells the guard, since a request that went out may have
 * arrived whatever came back. `gone`: the screen was put away; nothing is drawn then.
 */
export async function guardStep(o: { attempt: Promise<GuardAttempt | MakeFail>; plain: MadeBatch; road: GuardSend; gone: () => boolean; host: HTMLElement; made: (b: MadeBatch) => void; failed: () => void; back: () => void }): Promise<void> {
    const first = await o.attempt;
    if (o.gone()) return;
    const attempt = 'send' in first ? first : null;
    const send = async (a: GuardAttempt): Promise<void> => {
        const res = await track(a.send(o.road)).catch(() => ({ ok: false, why: 'unreachable' }) as const);
        if (o.gone()) return;
        if (!res.ok) return fail(res);
        o.made({ ...o.plain, guarded: res.made });
    };
    const letGo = (): void => {
        if (attempt !== null) attempt.drop(o.road);
    };
    const fail = (f: MakeFail): void => {
        const why = f.why;
        const again = attempt !== null && (why === 'busy' || why === 'unreachable');
        const plainOk = o.plain.gifts.length <= GIFTS_MAX;
        // In the page's words, never the guard's: its reason is a word for programs.
        const says = why === 'seal' ? cannotWhy() : f.why === 'refused' && f.reason === 'far' ? t('guard.need.ahead', { days: START_AHEAD_DAYS }) : t(why === 'refused' ? 'guard.fail.refused' : why === 'busy' ? 'guard.fail.busy' : why === 'unreachable' ? 'guard.fail.unreachable' : why === 'agree' ? 'guard.fail.agree' : 'guard.fail.strange');
        const btn = (cls: string, text: string, go: () => void): HTMLButtonElement => h('button', { type: 'button', class: cls, onclick: go }, text);
        const retry = btn('btn btn-primary guard-retry', t('common.retry'), () => {
            o.host.replaceChildren(h('p', { class: 'btn-reason', role: 'status' }, t('guard.asking')));
            void send(attempt!);
        });
        const without = btn('btn btn-secondary guard-plain', t('guard.fail.plain'), () => {
            letGo();
            o.made(o.plain);
        });
        const back = btn('btn btn-quiet btn-back', t('create.confirm.cancel'), () => {
            letGo();
            o.back();
        });
        o.host.replaceChildren(
            h(
                'div',
                { class: 'confirm-step guard-fail', role: 'group', 'aria-label': t('people.guard') },
                h('p', { class: 'label' }, t('people.guard')),
                h('p', { class: 'warning', role: 'alert' }, says),
                ...(plainOk ? [h('p', { class: 'note' }, t('guard.fail.plain.why'))] : []),
                ...(again ? [retry] : []),
                ...(plainOk ? [without] : []),
                back,
            ),
        );
        o.failed();
        (again ? retry : plainOk ? without : back).focus();
    };
    if (attempt === null) return fail(first as MakeFail);
    await send(attempt);
}

/**
 * A guarded batch's links agree: the gifts are those of the root link (a shared link with no riddle), and the posted
 * link is another link, whose secret gives no gift's key: it reads as a guarded link and names no place.
 */
export function postedOk(batch: MadeBatch): boolean {
    const posted = batch.guarded!.posted;
    const read = decodeFragment(posted.slice(posted.indexOf('#')));
    return batch.kind === 'open' && batch.link !== undefined && posted !== batch.link && read !== null && read.guarded !== undefined && fundingPlaces(posted, batch.gifts.map(g => g.key)) === null;
}

/**
 * What the screen that funds draws for a guarded batch. It reaches that screen on the batch itself (`session.ts`). A
 * big link is funded on the same screen; what it needs beside the rest is here too (`bigGiver.ts`).
 */
export interface GuardKit {
    rescueStep: typeof rescueStep;
    postedStep: typeof postedStep;
    postedOk: typeof postedOk;
    bigScreen: typeof bigScreen;
}
const KIT: GuardKit = { rescueStep, postedStep, postedOk, bigScreen: b => (postedOk(b) ? bigScreen(b) : null) };
