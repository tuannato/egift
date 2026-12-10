/*
 * The giver's screens for a big link: a guarded link of more than `GIFTS_MAX` gifts, up to `BIG_GIFTS_MAX`. Part of
 * the piece only a giver fetches (`guardGiver.ts`): a receiver's page carries none of it.
 *
 * Above `GIFTS_MAX` the page lists no gift. On the create step and in the read-back, one box says what the gifts come
 * to: shared evenly, how much each is (and how many get one XEC more, so that the total comes out exact); by chance,
 * the smallest and the largest. The screen that funds is the batch's own (`screens/createdBatch.ts`); what it takes
 * from here: where the gifts are (`bigPlaces`), one payment for them all (`bigFundLinks`), reading many places in one
 * question (`bigRead`), the request copied (`bigCopy`), the file's lines and the giver's one record of the link.
 *
 * Nothing here is stored but the giver's one record of the link (`bigSent.ts`): never a key, never a link.
 */
import { BIG_GIFTS_MAX, FLOOR_SATS, GIFTS_MAX, bigFundLinks, decodeFragment, deriveKey, formatXec, isSoundPlace, parseXec, plainPlace, splitEven } from '../core';
import type { Coin, FundLinks, PackageState, Place, WrapperOffer } from '../core';
import type { ManyReader } from '../core/takeAll';
import { chronikMany } from '../core/chain/chronikMany';
import { bigGuarded } from '../core/gate';
import { draft } from './draft';
import { ruleJson } from '../core/guard/rule';
import { getLang, t } from '../i18n';
import { forgetBig, rememberBig } from './bigSent';
import { linkMark } from '../core/linkMark';
import type { Ctx } from './ctx';
import { h } from './dom';
import { dressOf } from './kept';
import { copyText } from './linkBox';
import type { MadeBatch } from './session';
import '../styles/big.css';

/** How a big link's amounts were shared out of the total: evenly, by chance, or (never for a big link) by hand. */
export type Split = 'even' | 'random' | null;

const xec = (sats: bigint): string => `${formatXec(sats, getLang())} XEC`;

/**
 * The amounts in a few lines: what the box says, the read-back, and the giver's file. Shared evenly (the parts are
 * exactly `splitEven`'s): one figure for each, then how many get one XEC more and the cents that ride on one. Else the
 * smallest and the largest. `hint`: say how to draw again (the create step, where the button is).
 */
export function bigWords(amounts: readonly bigint[], split: Split, hint = false): { how: string; head: string | null; range: readonly [string, string] | null; lines: string[] } {
    const n = amounts.length;
    const total = amounts.reduce((a, b) => a + b, 0n);
    if (split === 'even' && isEven(amounts)) {
        const whole = total / 100n;
        const base = (whole / BigInt(n)) * 100n;
        const extra = Number(whole % BigInt(n));
        const cents = total % 100n;
        return {
            how: t('people.split.even'),
            head: t('people.big.each', { amount: formatXec(base, getLang()) }),
            range: null,
            lines: [...(extra > 0 ? [t('people.big.more', { amount: formatXec(base + 100n, getLang()), k: extra })] : []), ...(cents > 0n ? [t('people.big.cents', { cents: formatXec(cents, getLang()) })] : [])],
        };
    }
    const min = amounts.reduce((a, b) => (b < a ? b : a));
    const max = amounts.reduce((a, b) => (b > a ? b : a));
    return {
        how: t(split === 'random' ? 'people.split.random' : 'people.count.sum.typed', { n, total: formatXec(total, getLang()) }),
        head: null,
        range: [xec(min), xec(max)],
        // A total that only just covers the least gift leaves chance nothing to share: said, so that the giver is not puzzled.
        lines: min === max && split === 'random' ? [t('people.big.flat', { min: formatXec(min, getLang()) })] : hint && split === 'random' ? [t('people.big.again', { again: t('people.split.again') })] : [],
    };
}

/** The same lines as plain text, for the giver's file. */
export function bigFileLines(amounts: readonly bigint[], split: Split): string[] {
    const w = bigWords(amounts, split);
    const total = amounts.reduce((a, b) => a + b, 0n);
    return [t('people.count.sum.typed', { n: amounts.length, total: formatXec(total, getLang()) }), ...(w.head !== null ? [w.head] : []), ...(w.range !== null ? [`${t('people.big.min')}: ${w.range[0]}`, `${t('people.big.max')}: ${w.range[1]}`] : []), ...w.lines];
}

export interface BigBox {
    readonly el: HTMLElement;
    /** The most gifts: `BIG_GIFTS_MAX` for a guarded link of XEC alone (gifts with a token, or only a token: `GIFTS_MAX`). */
    most(): number;
    /**
     * Paint the create step for the count there is: the count box takes as many digits as `max`; a lead that says how
     * big a guarded link may be; above `GIFTS_MAX` gifts no row and this box. Returns why the two other link kinds are
     * greyed (above `GIFTS_MAX` only a guarded link holds the gifts), or null.
     */
    show(o: { lead: HTMLElement; list: HTMLElement; count: HTMLInputElement; max: number }): string | null;
    /** The count goes from `n` to `target`: crossing above `GIFTS_MAX`, the rows keep no name or answer. How the total is then shared. */
    cross(n: number, target: number): Split;
    /** The question asked before crossing above `GIFTS_MAX` (null: nothing typed to lose); undefined when not crossing. */
    question(n: number, target: number, typed: (row: { name: string; amount: string; answer: string }) => boolean): string[] | null | undefined;
    /** The press that goes on to `n` gifts. */
    go(n: number): string;
    /**
     * Say what these amounts come to (as typed, or as read); null, or amounts that are not each a gift yet: the box is
     * put away.
     */
    paint(amounts: readonly (bigint | string)[] | null, split: Split): void;
}

/**
 * The box that stands where the rows would be: an outlined card, so that it is not taken for a field. With `host`
 * (the create step's place for it), it is put there, and says how to draw again (`hint` of `bigWords`). Its figures
 * are read out when they change. Null while the page makes no big links (`core/gate.ts`).
 */
export function bigBox(host?: HTMLElement): BigBox | null {
    if (!bigGuarded()) return null;
    const hint = host !== undefined;
    const el = h('div', { class: 'big-box', hidden: true, role: 'status', 'aria-live': 'polite' });
    host?.append(el);
    let said = '';
    return {
        el,
        most: () => (draft.guarded && !draft.withToken && !draft.tokenOnly ? BIG_GIFTS_MAX : GIFTS_MAX),
        show({ lead, list, count, max }) {
            count.maxLength = String(max).length;
            if (max > GIFTS_MAX) lead.textContent = t('people.lead.big', { max, list: GIFTS_MAX });
            const big = draft.people.length > GIFTS_MAX;
            list.hidden = big;
            this.paint(big ? draft.people.map(p => p.amount) : null, draft.split);
            return big && draft.guarded ? t('people.big.only', { max: GIFTS_MAX }) : null;
        },
        cross(n, target) {
            if (target <= GIFTS_MAX || n > GIFTS_MAX) return draft.split;
            for (const r of draft.people) Object.assign(r, { name: '', answer: '' });
            return draft.split ?? 'even';
        },
        question: (n, target, typed) => (target > GIFTS_MAX && n <= GIFTS_MAX ? (draft.people.some(typed) ? [t('people.big.ask', { list: GIFTS_MAX, n: target })] : null) : undefined),
        go: n => t('people.big.go', { n }),
        paint(given, split) {
            const amounts = (given ?? []).map(x => (typeof x === 'string' ? parseXec(x.trim()) : x));
            const whole = amounts.length > 0 && amounts.every(x => x !== null && x >= FLOOR_SATS);
            el.hidden = !whole;
            if (!whole) return;
            const w = bigWords(amounts as bigint[], split, hint);
            // Drawn again only when what it says changes: the form repaints it at every keystroke.
            const now = JSON.stringify(w);
            if (now === said) return;
            said = now;
            el.replaceChildren(
                h('p', { class: 'label big-box-how' }, w.how),
                ...(w.head !== null ? [h('p', { class: 'big-box-head' }, w.head)] : []),
                ...(w.range !== null
                    ? [
                          h('p', { class: 'big-box-range' }, h('span', { class: 'big-box-k' }, t('people.big.min')), h('span', { class: 'big-box-v mono' }, w.range[0])),
                          h('p', { class: 'big-box-range' }, h('span', { class: 'big-box-k' }, t('people.big.max')), h('span', { class: 'big-box-v mono' }, w.range[1])),
                      ]
                    : []),
                ...w.lines.map(x => h('p', { class: 'note big-box-line' }, x)),
            );
        },
    };
}

/** A guarded link may be made of `n` gifts above `GIFTS_MAX`: this page makes big links, and `n` is at most `BIG_GIFTS_MAX`. */
export const bigCount = (n: number): boolean => bigGuarded() && n <= BIG_GIFTS_MAX;

/** Making a big link's gifts: every fiftieth, the page is let breathe, so that it stays alive and the count is seen to move. */
export const bigPace = (i: number): Promise<void> | undefined => (i % 50 === 49 ? new Promise(r => setTimeout(r, 0)) : undefined);

/** What a total too small for every gift of a big link is told: the least each gift needs, and what that comes to. */
export function bigLow(): string {
    const n = draft.people.length;
    return t('people.total.low', { min: formatXec(FLOOR_SATS, getLang()), n, least: formatXec(FLOOR_SATS * BigInt(n), getLang()) });
}

/**
 * The token button of the create step: above `GIFTS_MAX` gifts it is greyed, with why said under it (made the first
 * time it is needed). Until then it is left as it is.
 */
export function bigToken(btn: HTMLButtonElement, big: boolean, open: boolean, working: boolean): void {
    let el = document.getElementById('f-token-not');
    if (!big && el === null) return;
    if (el === null) {
        el = h('p', { id: 'f-token-not', class: 'note opt-btn--row' }, t('people.big.token', { max: GIFTS_MAX }));
        btn.parentElement?.append(el);
    }
    el.hidden = !big || open;
    btn.disabled = working || big;
    if (big) btn.setAttribute('aria-describedby', el.id);
    else btn.removeAttribute('aria-describedby');
}

/** The box, painted once with these amounts: the read-back's. */
export function bigSummary(amounts: readonly bigint[], split: Split): HTMLElement {
    const box = bigBox()!;
    box.paint(amounts, split);
    return box.el;
}

/**
 * The record of a big link (`bigSent.ts`): count, total, smallest, largest and when it was made, written once its gifts
 * are seen paid; with its rule and the day the server forgets it once the server took it (`taken`). Written again, it
 * is the same record.
 */
export function keepBig(batch: MadeBatch, taken = true): void {
    const g = batch.guarded!;
    const sats = batch.gifts.map(x => x.sats);
    rememberBig({
        at: batch.at,
        n: sats.length,
        sats: String(sats.reduce((a, b) => a + b, 0n)),
        min: String(sats.reduce((a, b) => (b < a ? b : a))),
        max: String(sats.reduce((a, b) => (b > a ? b : a))),
        wrapper: batch.wrapper,
        ...(dressOf(batch.recipe) !== undefined ? { dress: dressOf(batch.recipe)! } : {}),
        ...(taken ? { rule: ruleJson(g.rule), until: g.forgetAt } : {}),
        mark: linkMark(batch.gifts[0]!.place.script),
    });
}

/**
 * Where the gifts of a big batch are, read from its written root link and nothing else: the link must name a big link
 * of exactly these gifts (tag 0x06, no riddle, no time), each gift's key the root secret's own at its index and its
 * place that key's plain place. The posted link must read as a guarded link, with a secret of its own. Null for anything that does not agree:
 * then nothing is offered to pay.
 */
export function bigPlaces(batch: MadeBatch): readonly Place[] | null {
    try {
        const n = batch.gifts.length;
        const g = batch.guarded;
        if (g === undefined || batch.kind !== 'open' || batch.link === undefined || g.posted === batch.link || n <= GIFTS_MAX || n > BIG_GIFTS_MAX) return null;
        const root = decodeFragment(batch.link.slice(batch.link.indexOf('#')));
        const posted = decodeFragment(g.posted.slice(g.posted.indexOf('#')));
        if (root === null || posted === null || posted.guarded === undefined || root.rootCount !== n || root.many !== true || root.guarded !== undefined || root.riddle !== undefined || root.opensAt !== undefined || root.item !== undefined) return null;
        const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
        // The posted link is another link, with a secret of its own.
        if (same(posted.secret, root.secret)) return null;
        const places: Place[] = [];
        for (let i = 0; i < n; i++) {
            const own = deriveKey(root.secret, i);
            const gift = batch.gifts[i]!;
            if (!same(own.sk, gift.key.sk) || !same(own.pk, gift.key.pk)) return null;
            const p = plainPlace(own);
            if (!isSoundPlace(p) || p.address !== gift.place.address) return null;
            places.push(p);
        }
        return new Set(places.map(p => p.address)).size === n ? places : null;
    } catch {
        return null;
    }
}

/** How many places one question asks about, where the node can answer for many. */
const READ_MANY = 500;
/**
 * Read many places at once where the chain can answer so (`core/takeAll.ts`), in questions of `READ_MANY`: what each
 * holds now, or null for one no answer came for. (A place read so is "empty" or "funded": whether it was taken is not
 * asked. The screen counts a gift funded also from the transaction that pays it.)
 */
export async function bigRead(chain: Ctx['chain'], addresses: readonly string[]): Promise<(PackageState | null)[]> {
    const asMany = chain as ManyReader;
    const reader: ManyReader = typeof asMany.readMany === 'function' ? asMany : chronikMany();
    const out: (PackageState | null)[] = addresses.map(() => null);
    for (let at = 0; at < addresses.length; at += READ_MANY) {
        const part = addresses.slice(at, at + READ_MANY);
        try {
            const rows: readonly (readonly Coin[])[] = await reader.readMany!(part);
            if (!Array.isArray(rows) || rows.length !== part.length) continue;
            rows.forEach((coins: readonly Coin[], j: number) => {
                const xec = coins.filter(c => !c.token);
                const xecSats = xec.reduce((a, c) => a + c.sats, 0n);
                out[at + j] = { kind: xecSats > 0n ? 'funded' : 'empty', coins, xecSats, hasToken: coins.some(c => c.token), allFinal: xec.every(c => c.final) };
            });
        } catch {
            /* these stay unknown */
        }
    }
    return out;
}

/**
 * The second way to pay a big link: its request copied, to paste into Cashtab Web. The button is made by the screen
 * (`fundBtn`), so that a copy counts as an opening, asked about before a second one like any other, and joins the
 * payment's buttons (`btns`). Returned: the button, where the copy is said done, and where the request is put out to
 * copy by hand when the clipboard says no.
 */
export function bigCopy(req: string, fundBtn: (text: string, url: () => string) => HTMLButtonElement, btns: HTMLButtonElement[]): HTMLElement[] {
    const msg = h('p', { class: 'small', role: 'status', 'aria-live': 'polite' });
    const box = h('textarea', { class: 'linkbox big-request', readonly: true, rows: 4, spellcheck: 'false', hidden: true, 'aria-label': t('batch.big.copy') });
    const done = (ok: boolean): void => {
        msg.textContent = t(ok ? 'batch.big.copied' : 'batch.big.copyfail');
        box.hidden = ok;
        if (!ok) {
            box.value = req;
            box.select();
        }
    };
    // No address to open (the screen opens only an https one): the press copies.
    const btn = fundBtn(t('batch.big.copy'), () => {
        void copyText(req).then(done, () => done(false));
        return '';
    });
    btns.push(btn);
    return [btn, msg, box];
}

/** What the giver's file says of a big batch's gifts, as typed (before the fee added to each): how many and what they come to. */
export function bigFileOf(batch: MadeBatch): string[] {
    const typed = batch.gifts.map(x => x.sats - (batch.feeCovered ?? 0n));
    return bigFileLines(typed, splitOf(typed));
}

/**
 * The amounts are an even split of their total, in any order (the gifts of one link are put in an order by chance when
 * they are made).
 */
function isEven(amounts: readonly bigint[]): boolean {
    const even = splitEven(amounts.reduce((a, b) => a + b, 0n), amounts.length);
    const order = (x: readonly bigint[]): bigint[] => [...x].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const want = even === null ? null : order(even);
    return want !== null && order(amounts).every((x, i) => x === want[i]);
}

/** How amounts were shared: evenly when they are an even split of their total, else by chance. */
const splitOf = (sats: readonly bigint[]): Split => (isEven(sats) ? 'even' : 'random');

/** A big link's gift still empty counts as left out only this long after the payment is first seen. */
const SETTLE_MS = 30_000;

/**
 * What the batch screen (`screens/createdBatch.ts`) does differently for a big link, given by the giver's piece of the
 * page so that a receiver's page carries none of it. Null when the link does not agree with its gifts (`bigPlaces`):
 * then nothing is offered to pay. Its record (`keepBig`) is written once the server took the link (`postedStep`).
 */
export interface BigScreen {
    /** Where the gifts are, read from the root link. */
    readonly places: readonly Place[];
    /** The request for more than `GIFTS_MAX` gifts (`bigFundLinks`): one; with `paid`, the wrapper's price in it once. */
    links(list: readonly { readonly place: Place; readonly sats: bigint }[], paid?: { readonly wrapper: string; readonly offer: WrapperOffer }, fee?: bigint): FundLinks;
    /** The lines of the giver's file: how many and what they come to, not each gift. */
    file(): string[];
    /** The second way to pay: the request copied (`bigCopy`). */
    copy: typeof bigCopy;
    /** Read these gifts in few questions (`bigRead`); `seen` is told what each holds, or null. True when every one was read. */
    read(chain: Ctx['chain'], todo: readonly number[], seen: (i: number, s: PackageState | null) => void): Promise<boolean>;
    /**
     * A round that began at `began` may say what was left out: only `SETTLE_MS` after the payment was first seen (a
     * wallet may send it in parts, one after another). Asked the first time a gift is seen funded, it sets `again` for then.
     */
    settled(began: number, again: () => unknown): boolean;
    /** Start over before any payment: the record goes too. */
    forget(): void;
}
export function bigScreen(batch: MadeBatch): BigScreen | null {
    const places = bigPlaces(batch);
    if (places === null) return null;
    let seenAt = -1;
    return {
        places,
        links: (list, paid, fee) => bigFundLinks({ gifts: list, ...(paid ? { paid } : {}), ...(fee !== undefined && fee > 0n ? { fee } : {}) }),
        file: () => bigFileOf(batch),
        copy: bigCopy,
        async read(chain, todo, seen) {
            const got = await bigRead(chain, todo.map(i => places[i]!.address));
            got.forEach((s, j) => seen(todo[j]!, s));
            return got.every(s => s !== null);
        },
        settled(began, again) {
            if (seenAt < 0) {
                seenAt = Date.now();
                setTimeout(again, SETTLE_MS + 1000);
            }
            return began - seenAt >= SETTLE_MS;
        },
        forget: () => forgetBig(batch.at),
    };
}
