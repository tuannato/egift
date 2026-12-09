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
import { BIG_GIFTS_MAX, GIFTS_MAX, decodeFragment, encodeLink, fundingPlaces, newSecret } from '../core';
import type { PackageKey } from '../core';
import { bigGuarded } from '../core/gate';
import { guardedAgrees, makeGuarded, type Guarded } from '../core/guard/gifts';
import { TXIDS_MAX, freeFrom, readRule, type Rule } from '../core/guard/rule';
import { LID_BYTES, canSeal, giftFromWire, giverProofOf, newToWire, type GuardNew } from '../core/guard/seal';
import { b64urlDecode, b64urlEncode } from '../core/link';
import { rescueLine } from '../core/rescue';
import { t } from '../i18n';
import { h } from './dom';
import type { Child } from './dom';
import { bigScreen } from './bigGiver';
import { guardCall, type GuardFail, type GuardResult, type GuardSend } from './guardClient';
import { LOOK_AGAIN_MS, cannotWhy, fmtDay, forgetAtOf, honestWords, ruleWords, type GuardPick } from './guardPanel';
import { ruleShort, withStrong } from './guardWords';
import { track } from './busy';
import { isInAppBrowser } from './inapp';
import { copyText, linkButtons } from './linkBox';
import { qrPanel } from './screens/qr';
import type { GuardedBatch, MadeBatch } from './session';

export { bigBox, bigCount, bigFileLines, bigLow, bigPace, bigSummary, bigToken } from './bigGiver';
export { guardPanel, ruleOf, ruleWords, honestWords, fmtDay, forgetAtOf, cannotWhy, GUARD_KEEP_DAYS, WINDOW_STEPS, EVERY_STEPS } from './guardPanel';
export type { GuardPanel, GuardPick, GuardState } from './guardPanel';

/** A proof's hash is a SHA-256: this many bytes. */
const HASH_BYTES = 32;

// ---- What only a giver asks of the guard ----

const done = (a: Record<string, unknown>): true | undefined => (a.ok === true ? true : undefined);

/** How long the guard is waited for when it is given a big link: its body is many times longer, and so is its work. */
export const NEW_BIG_WAIT_MS = 60_000;

/**
 * Leave a new link's sealed keys and rule with the guard. `body` is the text the giver's page made once: a second
 * try sends that very text, and the guard answers a body it already holds as it did the first time. `waitMs`: how long
 * the answer is waited for, when not the usual time.
 */
export const guardNew = (send: GuardSend, body: string, waitMs?: number): Promise<GuardResult<true>> => guardCall(send, 'new', body, done, waitMs);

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

/** A guarded link sealed, written and checked, not yet with the guard. `send` may be called again: it sends the same body. */
export interface GuardAttempt {
    send(road: GuardSend): Promise<{ readonly ok: true; readonly made: GuardedBatch } | MakeFail>;
    /**
     * Ask the guard to forget this link, when the giver gives it up after a request that may have arrived. Never
     * waited for: a guard that holds nothing refuses, and one that cannot be told forgets an unpaid link by itself.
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
    const lid = b64urlEncode(sealed.body.lid);
    const giverProof = b64urlEncode(giverProofOf(o.m));
    const forgetAt = forgetAtOf(Date.now());
    return {
        async send(road) {
            // A big link: the guard is given a minute for it.
            const told = await guardNew(road, body, o.keys.length > GIFTS_MAX ? NEW_BIG_WAIT_MS : undefined);
            if (!told.ok) return told;
            return { ok: true, made: { posted, rule: sealed.rule, forgetAt, lid, giverProof, kit: KIT } };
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
    return [
        t('guard.file.rescue'),
        rescueLine(batch.link!),
        '',
        t('guard.file.posted'),
        withPosted ? g.posted : t('guard.file.later'),
        '',
        t('guard.file.rule'),
        ...ruleWords(g.rule),
        t('guard.forget', { date: fmtDay(g.forgetAt) }),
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
    // Two sentences, the warning, the line and its two presses, one note: the rule and the date are said elsewhere
    // (the read-back, the step that posts the link, the file).
    return [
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
 * whether a draw is on or not; and once what is left is free for all (`gifts`: how many the link has), that it is.
 */
export function lateSays(rule: Rule, nowMs: number, gifts: number): string {
    const w = rule.when;
    if (w.kind === 'now' || nowMs < w.t * 1000) return '';
    if (w.kind === 'drip') return t(rule.after !== undefined && nowMs >= freeFrom(w, gifts) * 1000 ? 'guard.posted.free' : 'guard.posted.drip');
    if (rule.windowSec === 0) return t('guard.posted.at');
    return t(nowMs < (w.t + rule.windowSec) * 1000 ? 'guard.posted.draw' : 'guard.posted.drawn');
}

function postedStep(o: { batch: MadeBatch; gifts: readonly string[]; send: GuardSend; waits?: readonly number[] }): PostedStep {
    const g = o.batch.guarded!;
    const waits = o.waits ?? FUNDED_WAITS_MS;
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
        if (gone || !shown() || w.kind === 'now') return;
        // The next moment at which what is said changes: the time itself, then the end of the draw, or the end of the rounds.
        const next = [w.t, w.t + g.rule.windowSec, ...(w.kind === 'drip' && g.rule.after !== undefined ? [freeFrom(w, o.batch.gifts.length)] : [])].find(x => x * 1000 > now);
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
    const again = h(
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
        h('p', { class: 'note guard-note' }, ...withStrong(t(g.rule.each !== undefined || g.rule.after !== undefined ? 'guard.posted.body.rounds' : 'guard.posted.body', { rule: ruleShort(g.rule, ', ', false), date: fmtDay(g.forgetAt) }), 'server', t('guard.server'))),
        again,
        againSaid,
        qr,
        qrHost,
    );
    const key = (): string => txids.join(',');
    const told = (): boolean => g.told !== undefined && g.told === key();
    const waiting = (): boolean => flying || timer !== null;
    const shown = (): boolean => ready && !waiting() && (told() || failed);
    const paint = (): void => {
        telling.hidden = !(ready && waiting());
        say(telling, telling.hidden ? '' : t('guard.posted.telling'));
        untold.hidden = !(ready && !waiting() && failed && !told());
        say(untoldSays, untold.hidden ? '' : t('guard.posted.untold'));
        // With no transaction seen there is nothing to send again.
        retry.hidden = txids.length === 0;
        // Shown once the guard knows the payments; or, when it could not be told, with the line that says what that costs.
        if (shown()) fill();
        link.hidden = !shown();
        paintLate();
    };
    const rest = (): void => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
    };
    function tell(): void {
        if (gone || flying || txids.length === 0) return;
        rest();
        const sent = key();
        const list = [...txids];
        flying = true;
        failed = false;
        paint();
        void guardFunded(o.send, { lid: g.lid, giverProof: g.giverProof, txids: list }).then(r => {
            flying = false;
            if (gone) return;
            if (r.ok) {
                g.told = sent;
                tries = 0;
            } else if (key() === sent) {
                // Busy, or out of reach: tried again by itself a few times, further apart each time. Any other
                // answer, or the last of those tries, is put to the giver.
                const wait = r.why === 'busy' || r.why === 'unreachable' ? waits[tries] : undefined;
                tries++;
                if (wait === undefined) failed = true;
                else
                    timer = setTimeout(() => {
                        timer = null;
                        tell();
                    }, wait);
            }
            paint();
            // The payments seen changed while this was on its way (a gift left out, then paid): the new list is told.
            if (ready && key() !== sent && !waiting()) tell();
        });
    }
    return {
        el: [telling, untold, link],
        shown,
        sync(s) {
            const was = key();
            ready = s.ready;
            if (!ready) readyRound = null;
            else readyRound ??= s.rounds;
            // The guard reads no more than this many: the first seen are the ones sent.
            txids = s.txids.slice(0, TXIDS_MAX);
            if (key() !== was) {
                // Another list is another thing to tell: what failed for the old one says nothing about it.
                failed = false;
                tries = 0;
                rest();
            }
            if (ready && !waiting() && !failed && !told()) {
                // Funded, and no transaction of it seen even a whole round after: nothing to tell the guard with.
                if (txids.length > 0) tell();
                else if (s.rounds > readyRound!) failed = true;
            }
            paint();
        },
        stop() {
            gone = true;
            rest();
            if (turn !== null) clearTimeout(turn);
        },
    };
}

/**
 * The read-back's lines about a guarded link: how the gifts will be handed out, in words; that its time is near, if it
 * is (`soon`, which the panel keeps right); and what it does and does not promise.
 */
export function readBack(rule: Rule, soon: HTMLElement | null): HTMLElement[] {
    return [h('p', { class: 'label confirm-guard-title' }, t('people.guard')), ...ruleWords(rule).map(x => h('p', { class: 'note confirm-rule' }, x)), ...(soon !== null ? [soon] : []), h('p', { class: 'warning' }, honestWords(rule, fmtDay(forgetAtOf(Date.now()))))];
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
        const says = why === 'seal' ? cannotWhy() : t(why === 'refused' ? 'guard.fail.refused' : why === 'busy' ? 'guard.fail.busy' : why === 'unreachable' ? 'guard.fail.unreachable' : why === 'agree' ? 'guard.fail.agree' : 'guard.fail.strange');
        const btn = (cls: string, text: string, go: () => void): HTMLButtonElement => h('button', { type: 'button', class: cls, onclick: go }, text);
        const retry = btn('btn btn-primary guard-retry', t('common.retry'), () => {
            o.host.replaceChildren(h('p', { class: 'btn-reason', role: 'status' }, t('guard.sending')));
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
