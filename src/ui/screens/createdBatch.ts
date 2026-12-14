import { DEFAULT_WRAPPER, GIFTS_MAX, SPLIT_MAX, TOKEN_REQUEST_MAX, batchFundLinks, batchTokenFundLinks, entitlement, formatXec, fundLinks, fundingPlaces, paymentSizes, sameFunding, splitHeads, stampedFundLinks, takeFeeEstimate, tokenFundLinks } from '../../core';
import type { FundLinks, PackageState, Place, TokenMeta, TxDetail } from '../../core';
import { cutTokenText, tokenIcon, tokenIdRef } from '../tokens';
import { autoKeep, dressOf, rememberSentMany } from '../kept';
import type { Sent } from '../kept';
import { lookOf } from '../../wrappers/scenes';
import { offerOf } from '../../wrappers/meta';
import { shelfById } from '../../wrappers/shelf';
import { appRoad, isInAppBrowser, isPhone } from '../inapp';
import { dressed } from '../../wrappers/looks';
import { stageCard } from '../stageCard';
import { h, openOut } from '../dom';
import { copyRef } from '../copyRef';
import { shortId } from '../amount';
import type { Dispose } from '../dom';
import type { Ctx } from '../ctx';
import { getLang, t } from '../../i18n';
import { clearBatch, getBatch, setBatch } from '../session';
import type { BatchGift } from '../session';
import { copyText, linkBox, linkButtons, qrActions } from '../linkBox';
import { qrPanel } from './qr';
import { plate } from '../plate';
import { fold, layout, stepRow } from '../layout';
import { recoveryFold, timedFunding } from '../timedFund';
import { ruleJson } from '../../core/guard/rule';
import { amountBlock } from '../amount';
import { setUserText } from '../text';

/** A QR of a longer request is too dense for a phone's camera at arm's length: then the QR is not offered. */
export const FUND_QR_MAX_CHARS = 420;
/**
 * A longer request is not offered to the Cashtab app: without the app installed, pay.e.cash is a web server, and
 * servers refuse a request line much over 8 kB. Cashtab Web carries the request after `#`, which no server sees.
 */
export const APP_URI_MAX = 6000;
/** The roads a request is offered by, for the main request and a top-up alike. */
export const roadsOf = (l: FundLinks): { qr: boolean; app: boolean } => ({ qr: l.bip21.length <= FUND_QR_MAX_CHARS, app: l.appBack.length <= APP_URI_MAX });
/** Splitting a big payment by hand waits this long after its wallet was last opened, and for a whole clean read begun after that. */
export const SPLIT_WAIT_MS = 90_000;
/** A second press on the split counts only this long after the first: a quick double tap is one press. */
const SPLIT_ARM_MS = 1000;
/** How often every gift is asked about again while the screen is up (the first gift is also watched live). */
const POLL_MS = 20_000;
/** Once every gift is funded, the waits between reads: each longer than the last, the last one kept. */
const QUIET_MS = [60_000, 120_000, 300_000] as const;
/** More gifts than this: the list shows this many rows, and as many more at each press. */
export const ROWS_STEP = 20;

/**
 * Screen B for several gifts made by one press. Only reachable in the session that made the keys.
 *
 * One request funds them all, up to `GIFTS_MAX` (and pays a paid wrapper once): there is no funding of one gift by itself,
 * except for a gift the wallet left out. A wallet that refuses so long a request: the giver may split it, for good,
 * into requests of up to nine (`SPLIT_MAX`), each a block of its own with its own lock, warning, top-up and wrapper
 * price. The gifts are a list of rows; a row holds its own link (or, when all share one
 * link, nothing to send: the link is one, above, with or without a riddle). Nothing here is written to storage but the giver's own record of
 * each gift once it is seen funded: where it is, what was meant to go in, and the name the giver gave it.
 */
export function mountCreatedBatch(root: HTMLElement, ctx: Ctx): Dispose {
    // Split: the screen is drawn again from the batch, in blocks. Everything it knew is read again.
    let stop: Dispose = () => {};
    const split = (): void => {
        stop();
        root.replaceChildren();
        stop = mountBatch(root, ctx, split);
    };
    stop = mountBatch(root, ctx, split);
    return () => stop();
}

function mountBatch(root: HTMLElement, ctx: Ctx, resplit: () => void): Dispose {
    const batch = getBatch();
    if (!batch) {
        ctx.nav.toCreate();
        return () => {};
    }
    /** A big link: a guarded batch of more than `GIFTS_MAX` gifts, funded here like the others, with what it needs beside them from `bigGiver.ts`. */
    const huge = batch.guarded !== undefined && batch.gifts.length > GIFTS_MAX;
    const hb = huge ? batch.guarded!.kit.bigScreen(batch) : null;
    /** One link for all the gifts: locked with a riddle (`answers`) or not (`open`). */
    const one = batch.kind !== 'links';
    // Money is only ever asked to go where the LINKS say the gifts are. Each written link is read back, as a
    // receiver's page will read it (the one link of all, or each gift's own), and the places it gives are held against
    // the ones the create step meant, gift for gift. They cannot differ; if they ever do, the batch is let go
    // before there is anything to press: no request to pay, no address to copy.
    const each = one ? null : batch.gifts.map(g => fundingPlaces(g.link ?? '', [g.key]));
    // A big link's root link names its gifts by a count (`bigPlaces`): every place is checked against it all the same.
    const named: readonly Place[] | null = huge ? (hb?.places ?? null) : one ? fundingPlaces(batch.link ?? '', batch.gifts.map(g => g.key)) : each!.every(x => x !== null) ? each!.map(x => x![0]!) : null;
    if (!sameFunding(named, batch.gifts.map(g => g.place))) {
        clearBatch();
        ctx.nav.toCreate();
        return () => {};
    }
    // A guarded batch: the gifts are those of the root link, checked above like any shared link's, and funded the
    // same way. The posted link is another link, whose secret gives no gift's key: it must read as a guarded link
    // and name no place, or the batch is let go like one whose places differ. (That every sealed key opens with it
    // was seen on the create step, before this batch was kept at all.)
    // (`postedOk` in `guardGiver.ts`.)
    const guarded = batch.guarded;
    if (guarded !== undefined && !guarded.kit.postedOk(batch)) {
        clearBatch();
        ctx.nav.toCreate();
        return () => {};
    }
    /** Where a gift is: every address this screen shows, reads or funds is the place its written link gives. */
    const placeOfGift = (g: BatchGift): Place => named![batch.gifts.indexOf(g)]!;
    const lang = getLang();
    const n = batch.gifts.length;
    // Never waited for: its scene is drawn when here (it was, on the create step), else the shelf's look of it.
    const chosen = lookOf(batch.wrapper);
    const def = chosen ? dressed(chosen, batch.recipe) : lookOf(DEFAULT_WRAPPER);
    const card = stageCard(def);
    // The price, the wrapper the stamps name and the one the payment is asked about come from the batch's own wrapper id
    // on the shelf, never from its scene (which is for drawing only). An id not on the shelf is free.
    const shelf = shelfById(batch.wrapper);
    const offer = shelf ? offerOf({ id: shelf.id }) : ({ kind: 'free' } as const);
    const giftSum = batch.gifts.reduce((s, g) => s + g.sats, 0n);
    /** More than nine gifts: read as a crowd (one socket for what is missing, three reads at a time), and may be split. */
    const big = n > SPLIT_MAX;
    /** How the gifts are funded: one payment, or (split by the giver) one for each group of up to nine. */
    const sizes = paymentSizes(n, big && batch.split === true ? SPLIT_MAX : n);
    const many = sizes.length > 1;
    /** A paid wrapper's price, paid once in every payment (each payment carries its own marker). */
    const price = offer.kind === 'paid' ? offer.sats : 0n;
    /** A guarded batch: the server's fee, when its quote asked one. Paid once, in the first payment, never in a top-up. */
    const feeDue = batch.guarded?.fee ?? 0n;
    const total = giftSum + price * BigInt(sizes.length) + feeDue;
    const label = (g: BatchGift, i: number): string => (g.name !== '' ? g.name : t('people.nth', { n: i + 1 }));

    /**
     * The one request that funds every gift, and pays the wrapper once when it has a price (`top`: a top-up). `fee`:
     * the guard's fee, in the first payment only (with the price in its one output, or right after the first gift).
     */
    const fundAll = (gifts: readonly BatchGift[], top = false, fee = 0n): FundLinks => {
        const list = gifts.map(g => ({ place: placeOfGift(g), sats: g.sats }));
        // A big link: only its first payment stamps the gifts; more than `GIFTS_MAX`, one request all the same (`bigFundLinks`).
        const paid = offer.kind === 'paid' && shelf && !(top && hb) ? { wrapper: shelf.id, offer } : undefined;
        if (gifts.length > GIFTS_MAX) return hb!.links(list, paid, fee);
        if (gifts.length === 1) return paid ? stampedFundLinks({ ...list[0]!, ...paid }) : fundLinks(list[0]!.place, list[0]!.sats);
        return batchFundLinks({ gifts: list, ...(paid ? { paid } : {}), ...(fee > 0n ? { fee } : {}) });
    };

    // ---- What the chain says of each gift ----
    const states: (PackageState | null)[] = batch.gifts.map(() => null);
    /** Seen funded at least once: a gift that was then taken stays "funded" for the count of what the giver paid in. */
    const seenFunded: boolean[] = batch.gifts.map(() => false);
    const recorded: boolean[] = batch.gifts.map(() => false);
    const fundedCount = (): number => seenFunded.filter(Boolean).length;
    /**
     * The funding transactions read whole (`chain.detail`), by txid: every gift one of them pays in full is funded,
     * whatever a lagging read of its address says. A gift is called left out only when every such transaction was
     * read and none pays it (`txAll`): a read that answers "empty" alone never asks the giver to pay again.
     */
    const txRead = new Set<string>();
    let txAll = false;
    /** The transaction each gift was seen funded by: what the guard of a guarded batch counts the gifts left from. */
    const fundTx: (string | undefined)[] = batch.gifts.map(() => undefined);
    const fundTxids = (): string[] => [...new Set(fundTx.filter((x): x is string => x !== undefined && /^[0-9a-f]{64}$/.test(x)))];
    const paidBy = (d: TxDetail): void => {
        named!.forEach((p, i) => {
            const pays = d.outputs.some(o => o.script === p.script && o.sats >= batch.gifts[i]!.sats);
            if (pays && d.txid !== undefined) fundTx[i] ??= d.txid;
            if (!seenFunded[i] && pays) {
                seenFunded[i] = true;
                record(i);
            }
        });
        // Every gift one transaction funds is remembered in one write, not one write each.
        flush();
    };
    // Gifts that are only a token are not ready when their XEC is in: each has to hold its token too. Whoever opened
    // one before that would take the XEC, and the token sent afterwards would be stuck at an emptied address.
    const tokenOnly = batch.tokenOnly === true;
    /** Seen holding a token at least once (a gift taken afterwards still counts: it went out whole). */
    const seenToken: boolean[] = batch.gifts.map(() => false);
    /** Everything the giver meant to put in is in: the XEC of every gift, and for token-only gifts the token of every gift. */
    const ready = (): boolean => fundedCount() === n && (!tokenOnly || seenToken.every(Boolean));

    // ---- Step 1: save ----
    const lines = (): string =>
        one
            ? [batch.link!, '', ...batch.gifts.map((g, i) => `${i + 1}. ${label(g, i)} — ${formatXec(g.sats, lang)} XEC`)].join('\n')
            : batch.gifts.map((g, i) => `${i + 1}. ${label(g, i)} — ${formatXec(g.sats, lang)} XEC\n${g.link!}`).join('\n\n');
    const saveMsg = h('p', { class: 'small', role: 'status', 'aria-live': 'polite' });
    /** The payments (filled in step 2), and how many of a payment's gifts are seen funded. */
    const pays: Pay[] = [];
    const fundedIn = (pay: Pay): number => pay.idx.filter(i => seenFunded[i]).length;
    // One time for all the gifts of a batch. They are funded as timed gifts only while that time is still far enough
    // away, by a clock the giver did not set: held against it again at every press (`timedFund.ts`).
    const opensAt = named![0]!.opensAt;
    const gate = opensAt !== undefined ? timedFunding(opensAt, { funded: () => ready() && !(batch.withToken === true && !seenToken.every(Boolean)), onChange: () => syncFund() }) : null;
    const canFund = (): boolean => batch.saved && (gate === null || gate.ok());
    /** The split's controls exist (the gate may speak before they do). */
    let splitDrawn = false;
    function syncFund(): void {
        // The token request is held by the same gate, funded or not; so is the split.
        paintTok();
        if (splitDrawn) paintSplit();
        for (const pay of pays) {
            if (fundedIn(pay) > 0) continue;
            pay.fundBtns.forEach(b => (b.disabled = !canFund()));
            if (gate !== null && !gate.ok()) {
                // The QR is put away as a press on its button would put it away: the next press shows it again.
                pay.qrOpen = false;
                pay.qrBtn?.setAttribute('aria-expanded', 'false');
                pay.qrHost.replaceChildren();
            }
        }
    }
    let keptSinceFunded = false;
    // What reloading costs matters once there is something to press: said with the funding controls, when they open.
    // A guarded batch: what a closed tab costs is the link to post, which is shown nowhere else.
    const keepOpen = h('p', { class: 'warning', hidden: batch.saved !== true }, t(guarded !== undefined ? 'guard.keepopen' : 'created.keepopen'));
    const unlock = (): void => {
        keepOpen.hidden = false;
        batch.saved = true;
        download.classList.replace('btn-primary', 'btn-secondary');
        if (fundedCount() > 0) keptSinceFunded = true;
        for (const pay of pays) {
            if (fundedIn(pay) > 0) continue;
            pay.fundBtns.forEach(b => (b.disabled = !canFund()));
            pay.fundHint.hidden = true;
        }
        skip.hidden = true;
        skipAsk.hidden = true;
        paintTok();
        paintSplit();
    };
    // The whole list in one piece: a file, or one copy. A copy of one row is not a saved batch (the clipboard holds
    // one thing; the next copy replaces it).
    const allBox = h('textarea', { class: 'linkbox batch-all', readonly: true, rows: 5, spellcheck: 'false', 'aria-label': t('batch.save.all') });
    // A guarded batch's root link is written out nowhere but in its rescue line: this box stays empty for one.
    if (guarded === undefined) allBox.value = lines();
    allBox.hidden = true;
    const tick = h('input', { type: 'checkbox', class: 'check-box' });
    const manual = h('label', { class: 'check', hidden: true }, tick, h('span', null, t('link.manual')));
    tick.addEventListener('change', () => {
        if (tick.checked) unlock();
    });
    const byHand = (): void => {
        allBox.hidden = false;
        allBox.select();
        manual.hidden = false;
        saveMsg.textContent = t('link.copyfail');
    };
    const download = h(
        'button',
        {
            type: 'button',
            // The thing to press first, until something is saved.
            class: 'btn btn-primary',
            onclick: () => {
                try {
                    const url = URL.createObjectURL(new Blob([lines() + '\n'], { type: 'text/plain;charset=utf-8' }));
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'gift-links.txt';
                    document.body.append(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 10_000);
                    // Inside another app's browser a download often does nothing and says nothing.
                    if (isInAppBrowser()) return byHand();
                    unlock();
                    saveMsg.textContent = t('batch.save.downloaded');
                } catch {
                    byHand();
                }
            },
        },
        t('batch.save.download'),
    );
    const copyAll = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary',
            onclick: () => {
                const done = (ok: boolean): void => {
                    if (!ok) return byHand();
                    unlock();
                    saveMsg.textContent = t('batch.save.copied');
                };
                void copyText(lines()).then(done, () => done(false));
            },
        },
        t('batch.save.copy'),
    );
    // Not saving is the giver's own risk to take, said in full first; the choice is for this batch only.
    const skipAsk = h(
        'div',
        { class: 'batch-skip-ask', hidden: true },
        h('p', { class: 'warning danger' }, t('batch.skip.warn')),
        h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => unlock() }, t('batch.skip.yes')),
    );
    const skip = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-quiet btn-small batch-skip',
            // More than nine: the links must be saved first. A tab lost before a payment that is split, or a top-up,
            // would lose every gift already funded and leave the others to be funded blind.
            // A guarded link: the rescue line is the only way to what the guard does not hand out, and is always kept first.
            hidden: big || guarded !== undefined,
            onclick: () => {
                skipAsk.hidden = false;
                skip.hidden = true;
            },
        },
        t('batch.skip'),
    );
    /** The gifts as the giver's file of a guarded batch lists them. */
    // A big link's file says how many and what they come to, not each gift.
    const giftList = (): string[] => hb ? hb.file() : batch.gifts.map((g, i) => `${i + 1}. ${label(g, i)} — ${formatXec(g.sats, lang)} XEC`);
    const saveStep =
        guarded !== undefined
            ? // The root link is never shown as a link: its rescue line, with Copy and Download only (`guardGiver.ts`).
              guarded.kit.rescueStep({ batch, gifts: giftList(), onSaved: () => unlock(), funded: () => posted?.shown() === true })
            : one
            ? [
                  h('p', null, t('batch.one.body', { n })),
                  linkBox({ link: batch.link!, onSaved: unlock, primary: batch.saved !== true }),
                  // What one link for all costs is said where the link is taken from: with no riddle, that whoever has it
                  // can take part after part; with one, that an answer known or guessed is all it takes.
                  h('p', { class: 'warning batch-one-warn' }, t(batch.kind === 'open' ? 'people.one.warn' : 'people.one.lock')),
              ]
            : [h('p', null, t('batch.save.body', { n })), h('p', { class: 'warning' }, t('batch.save.warn', { n })), h('div', { class: 'btn-row btn-row--equal' }, download, copyAll), saveMsg, allBox, manual];

    // ---- Step 2: the payments. Nine gifts or fewer: one request for all. More: one request for each group of up to
    // nine (`paymentSizes`), each with its own buttons, its own lock and its own "do not send it again" ----
    interface Pay {
        /** Its place among the payments, from 0. */
        readonly at: number;
        /** The gifts it funds, by their place in the batch. */
        readonly idx: readonly number[];
        readonly gifts: readonly BatchGift[];
        readonly links: FundLinks;
        readonly fundBtns: HTMLButtonElement[];
        readonly openAsk: HTMLElement;
        readonly fundHint: HTMLElement;
        readonly qrHost: HTMLElement;
        qrBtn: HTMLButtonElement | null;
        qrOpen: boolean;
        readonly topUpHost: HTMLElement;
        readonly stampNote: HTMLElement;
        stampAsked: boolean;
        /** A whole round of reads, none failed, that began after one of its gifts was already seen funded: only then is "left out" known. */
        settled: boolean;
        readonly el: (HTMLElement | null)[];
    }
    /** A wallet was opened with this payment's request (one payment: the batch's own mark, as it always was). */
    const wasOpened = (pay: Pay): boolean => (many ? batch.openedPays?.[pay.at] === true : batch.opened);
    const markOpened = (pay: Pay): void => {
        if (many) (batch.openedPays ??= [])[pay.at] = true;
        else {
            batch.opened = true;
            batch.openedAt = Date.now();
            // Opened again: a split armed before must be asked for again, after the wait.
            armedAt = -1;
            splitBtn.textContent = t('batch.split');
            paintSplit();
        }
    };
    // ---- The way out when a wallet refuses the one long request: split it, for good, into payments of up to nine.
    // Never while the long one may still arrive: not before SPLIT_WAIT_MS after a wallet was last opened with it, and
    // a whole read begun after that found nothing. Should it land anyway, every block is locked (`fundedIn`) ----
    /** When the latest whole read that found nothing funded, and failed nowhere, began (-1: none yet). */
    let cleanAt = -1;
    /** How late the clean read a split waits for must have begun. */
    const cleanFrom = (): number => (batch.opened ? (batch.openedAt ?? Infinity) + SPLIT_WAIT_MS : 0);
    const splitOk = (): boolean => canFund() && fundedCount() === 0 && cleanAt >= cleanFrom();
    /** The split could be asked for now but for a whole clean read begun late enough: the next round is whole. */
    const needClean = (): boolean => !many && batch.saved && fundedCount() === 0 && cleanAt < cleanFrom() && Date.now() >= cleanFrom();
    // Said only when a wallet was opened with the long request: then the wait, and the warning to close that wallet's tab.
    const splitWait = h('p', { class: 'btn-reason' }, t('batch.split.wait'));
    const splitWarn = h('p', { class: 'warning' }, t('batch.split.warn'));
    // A paid wrapper is paid in every payment of a split: its real cost said above the button, always (also before any
    // wallet was opened), and the split then always takes two presses. `splitK` is the count `resplit` makes.
    const paidSplit = offer.kind === 'paid';
    const splitK = paymentSizes(n, SPLIT_MAX).length;
    const splitCost = paidSplit ? h('p', { class: 'note batch-split-cost' }, t('batch.split.cost', { k: splitK, sum: formatXec(price * BigInt(splitK), lang), once: formatXec(price, lang) })) : null;
    /** The long request was opened, or the wrapper is paid: a first press arms, a second one at least `SPLIT_ARM_MS` later splits. */
    let armedAt = -1;
    const splitBtn = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary',
            disabled: true,
            onclick: () => {
                if (!splitOk()) return;
                // The long request may still be open in a wallet: the warning stands in view, and the split takes a
                // second, unhurried press (never a dialog: some apps' browsers answer every dialog "no").
                if ((batch.opened || paidSplit) && (armedAt < 0 || Date.now() - armedAt < SPLIT_ARM_MS)) {
                    if (armedAt < 0) armedAt = Date.now();
                    splitBtn.textContent = batch.opened ? t('batch.split.sure') : t('batch.split.sure.paid', { k: splitK });
                    return;
                }
                batch.split = true;
                resplit();
            },
        },
        t('batch.split'),
    );
    const splitBox = h('div', { class: 'stack batch-split', hidden: true }, splitWarn, splitCost, splitBtn, splitWait);
    function paintSplit(): void {
        splitBox.hidden = many || fundedCount() > 0 || !batch!.saved;
        splitBtn.disabled = !splitOk();
        splitWarn.hidden = !batch!.opened;
        splitWait.hidden = !batch!.opened || !splitBtn.disabled;
    }
    splitDrawn = true;

    let offset = 0;
    for (const [at, size] of sizes.entries()) {
        const idx = Array.from({ length: size }, (_, j) => offset + j);
        offset += size;
        const gifts = idx.map(i => batch.gifts[i]!);
        let links: FundLinks;
        try {
            links = fundAll(gifts, false, at === 0 ? feeDue : 0n);
        } catch {
            // Cannot be: the create step refuses what the request cannot hold. If it ever is, the keys are let go rather than the screen stuck.
            card.destroy();
            clearBatch();
            ctx.nav.toCreate();
            return () => {};
        }
        const openAsk = h('p', { class: 'warning', hidden: true }, t('batch.fund.again'));
        const fundHint = h('p', { class: 'btn-reason' }, t('batch.step2.locked'));
        const pay: Pay = { at, idx, gifts, links, fundBtns: [], openAsk, fundHint, qrHost: h('div', { class: 'qr-host' }), qrBtn: null, qrOpen: false, topUpHost: h('div', { class: 'stack batch-topup', hidden: true }), stampNote: h('p', { class: 'note batch-stamp', hidden: true }), stampAsked: false, settled: false, el: [] };
        const fundBtn = (text: string, url: () => string): HTMLButtonElement => {
            const b = h('button', { type: 'button', class: 'btn btn-primary', disabled: !canFund() }, text);
            let armed = false;
            b.addEventListener('click', () => {
                // Once any gift of this payment is funded its request is never sent again (the buttons are also put away).
                if (!canFund() || fundedIn(pay) > 0) return;
                // A second press of the same request would fund its gifts twice: asked first, every time.
                if (wasOpened(pay) && !armed) {
                    armed = true;
                    openAsk.hidden = false;
                    b.textContent = t('batch.fund.sure');
                    return;
                }
                armed = false;
                b.textContent = text;
                openAsk.hidden = true;
                markOpened(pay);
                // Synchronous: iOS blocks window.open after an await.
                openOut(url());
            });
            return b;
        };
        const webBtn = fundBtn(t('created.fund.web'), () => links.web);
        // A request too long to scan is not offered as a QR at all; one too long for a server, not to the app.
        const can = roadsOf(links);
        const appBtn = can.app ? fundBtn(t('created.fund.app'), () => appRoad(links)) : null;
        pay.fundBtns.push(webBtn);
        if (appBtn) pay.fundBtns.push(appBtn);
        // A big link's request is too long for the app and for a QR, and may be too long for a browser's address: it
        // can also be copied, to paste into Cashtab Web. A copy counts as an opening (asked about before a second).

        const qrBtn =
            can.qr
                ? h(
                      'button',
                      {
                          type: 'button',
                          class: 'btn btn-secondary',
                          disabled: !canFund(),
                          'aria-expanded': 'false',
                          onclick: () => {
                              if (!canFund() || fundedIn(pay) > 0) return;
                              pay.qrOpen = !pay.qrOpen;
                              qrBtn?.setAttribute('aria-expanded', String(pay.qrOpen));
                              // A wallet may pay from the QR: the buttons then ask before opening one again.
                              if (pay.qrOpen) markOpened(pay);
                              pay.qrHost.replaceChildren(...(pay.qrOpen ? [qrPanel({ text: links.bip21, title: t('batch.fund.qr.title', { n: size }) })] : []));
                          },
                      },
                      t('created.fund.qr'),
                  )
                : null;
        pay.qrBtn = qrBtn;
        if (qrBtn) pay.fundBtns.push(qrBtn);
        let demoBtn: HTMLButtonElement | null = null;
        if (import.meta.env.DEV && ctx.demo) {
            const demo = ctx.demo;
            demoBtn = h(
                'button',
                {
                    type: 'button',
                    class: 'btn btn-demo',
                    disabled: !canFund(),
                    onclick: () => {
                        if (canFund()) for (const g of gifts) demo.chain.fund(placeOfGift(g).address, g.sats);
                    },
                },
                t('created.fund.demo'),
            );
            pay.fundBtns.push(demoBtn);
        }
        if (!many) {
            // One payment: the step reads as it always has.
            // A free wrapper only: with a paid one Cashtab Web stays the way, as a split pays the wrapper in every payment.
            if (!can.app && isPhone() && !paidSplit) splitBtn.classList.replace('btn-secondary', 'btn-primary');
            pay.el.push(
                h('p', null, t('batch.step2.body', { n, total: formatXec(total, lang) })),
                keepOpen,
                ...(gate?.warn ? [gate.warn] : []),
                webBtn,
                fundHint,
                h('div', { class: 'btn-row btn-row--equal', hidden: !appBtn && !qrBtn }, appBtn, qrBtn),
                can.qr ? null : h('p', { class: 'note batch-noqr' }, t('batch.fund.noqr')),
                can.app ? null : h('p', { class: 'note batch-webonly' }, t('batch.fund.webonly')),
                openAsk,
                ...(hb?.copy(links.bip21, fundBtn, pay.fundBtns) ?? []),
                skip,
                skipAsk,
                pay.qrHost,
                demoBtn,
                pay.topUpHost,
                big && !hb ? splitBox : null,
            );
        } else {
            const first = idx[0]! + 1;
            const last = idx[idx.length - 1]! + 1;
            const sum = gifts.reduce((a, g) => a + g.sats, 0n) + price;
            pay.el.push(
                h(
                    'section',
                    { class: 'batch-pay', 'aria-label': t('batch.pay.title', { i: at + 1, k: sizes.length, from: first, to: last }) },
                    h('p', { class: 'label batch-pay-title' }, t('batch.pay.title', { i: at + 1, k: sizes.length, from: first, to: last })),
                    h('p', { class: 'batch-pay-sum mono' }, `${formatXec(sum, lang)} XEC`),
                    webBtn,
                    fundHint,
                    h('div', { class: 'btn-row btn-row--equal' }, appBtn, qrBtn),
                    openAsk,
                    pay.qrHost,
                    demoBtn,
                    pay.stampNote,
                    pay.topUpHost,
                ),
            );
        }
        pays.push(pay);
    }

    // ---- One token for all the gifts (optional): its own request, since a wallet sends tokens and XEC apart, once
    // every gift holds its XEC. More than 18 gifts: requests of up to 18 (`TOKEN_REQUEST_MAX`), each asked about
    // before it is sent twice ----
    /** The token requests: which gifts each sends to, by their place in the batch. */
    const tokParts = paymentSizes(n, TOKEN_REQUEST_MAX).map((size, at, all) => ({ at, idx: Array.from({ length: size }, (_, j) => all.slice(0, at).reduce((a, b) => a + b, 0) + j) }));
    const tokMany = tokParts.length > 1;
    const tokId = h('input', { id: 'f-btok-id', class: 'input mono', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'f-btok-msg' });
    const tokQty = h('input', { id: 'f-btok-qty', class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-describedby': 'f-btok-msg' });
    const tokMsg = h('p', { id: 'f-btok-msg', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    // What the token id names, read from the chain as soon as the id is whole. A stranger's text: `setUserText`.
    const tokName = h('p', { class: 'token-found', role: 'status', 'aria-live': 'polite', hidden: true });
    let tokMeta: TokenMeta | null | undefined;
    let metaSeq = 0;
    const tokIdValue = (): string | null => {
        const id = tokId.value.trim().toLowerCase();
        return /^[0-9a-f]{64}$/.test(id) ? id : null;
    };
    type TokPart = (typeof tokParts)[number];
    /** The request that sends this token to every gift of a part, or null while the id or the quantity is not one. */
    const tokLinks = (part: TokPart): FundLinks | null => {
        const id = tokIdValue();
        // Not for an id the chain does not know, nor for more decimals than the token has: Cashtab would refuse both.
        if (id === null || tokMeta === null) return null;
        const qty = tokQty.value.trim();
        if (tokMeta !== undefined && (qty.split('.')[1] ?? '').length > tokMeta.decimals) return null;
        try {
            return part.idx.length === 1 ? tokenFundLinks({ place: named![part.idx[0]!]!, tokenId: id, qty }) : batchTokenFundLinks({ gifts: part.idx.map(i => ({ place: named![i]!, qty })), tokenId: id });
        } catch {
            return null;
        }
    };
    async function lookupToken(): Promise<void> {
        const mine = ++metaSeq;
        const id = tokIdValue();
        tokMeta = undefined;
        tokName.hidden = true;
        tokName.replaceChildren();
        if (id === null) return paintTok();
        let meta: TokenMeta | null | undefined;
        try {
            meta = await ctx.chain.tokenMeta?.(id);
        } catch {
            meta = undefined;
        }
        if (disposed || mine !== metaSeq) return;
        tokMeta = meta;
        tokName.hidden = false;
        if (meta === undefined) tokName.textContent = t('created.tok.unread');
        else if (meta === null) tokName.textContent = t('created.tok.notfound');
        else {
            const ticker = h('span', { class: 'token-ticker' });
            setUserText(ticker, cutTokenText(meta.ticker));
            const name = h('span', { class: 'token-name' });
            setUserText(name, cutTokenText(meta.name));
            tokName.append(tokenIcon(id) ?? '', ticker, ' ', name, h('span', { class: 'note' }, tokenIdRef(id, ' · ')));
        }
        paintTok();
    }
    /** The request as it would be sent now: what a second opening is held against. */
    const tokSig = (): string => `${tokIdValue() ?? ''}|${tokQty.value.trim()}`;
    const tokSent = (part: TokPart): string | undefined => (tokMany ? batch.tokenSentParts?.[part.at] : batch.tokenSent);
    /** A token request was opened for any part: the list waits for the token at the usual pace. */
    const anyTokSent = (): boolean => tokParts.some(p => tokSent(p) !== undefined);
    interface TokRow {
        readonly part: TokPart;
        readonly web: HTMLButtonElement;
        readonly app: HTMLButtonElement;
        readonly ask: HTMLElement;
    }
    const tokRows: TokRow[] = tokParts.map(part => {
        const ask = h('p', { class: 'strong', hidden: true }, t('batch.fund.again'));
        const tokBtn = (text: string, url: (l: FundLinks) => string): HTMLButtonElement => {
            const b = h('button', { type: 'button', class: 'btn btn-secondary', disabled: true }, text);
            let armed = false;
            b.addEventListener('click', () => {
                const l = tokLinks(part);
                // A token goes into timed gifts only while their time is still far enough away, like the XEC.
                if (gate !== null && !gate.ok()) return;
                if (!batch.saved || l === null) {
                    tokMsg.textContent = t('created.tok.bad');
                    return;
                }
                tokMsg.textContent = '';
                // The same request twice sends the token twice: asked first. (Kept with the batch, so a change of
                // language does not forget it.)
                if (tokSent(part) === tokSig() && !armed) {
                    armed = true;
                    ask.hidden = false;
                    b.textContent = t('batch.fund.sure');
                    return;
                }
                armed = false;
                b.textContent = text;
                ask.hidden = true;
                if (tokMany) (batch.tokenSentParts ??= [])[part.at] = tokSig();
                else batch.tokenSent = tokSig();
                openOut(url(l));
            });
            return b;
        };
        return { part, web: tokBtn(t('batch.tok.open', { n: part.idx.length }), l => l.web), app: tokBtn(t('created.fund.app'), l => appRoad(l)), ask };
    });
    const tokHint = h('p', { class: 'btn-reason' }, t('batch.tok.locked'));
    function paintTok(): void {
        // After the XEC of every gift: a gift needs it for the token to be taken home, and the request for the XEC
        // must not be mistaken for this one.
        let any = false;
        for (const r of tokRows) {
            const ready = batch!.saved && fundedCount() === n && tokLinks(r.part) !== null && (gate === null || gate.ok());
            r.web.disabled = !ready;
            r.app.disabled = !ready;
            any ||= !ready;
        }
        tokHint.hidden = !any;
    }
    tokId.addEventListener('input', () => void lookupToken());
    tokQty.addEventListener('input', () => {
        tokMsg.textContent = '';
        paintTok();
    });
    /** The buttons of the token step: one pair as it always was, or one block for each part. */
    const tokButtons: (HTMLElement | null)[] = !tokMany
        ? [tokRows[0]!.web, tokRows[0]!.app, tokHint, tokRows[0]!.ask]
        : [
              ...tokRows.map(r =>
                  h(
                      'div',
                      { class: 'stack batch-tok-pay' },
                      h('p', { class: 'label' }, t('batch.pay.title', { i: r.part.at + 1, k: tokParts.length, from: r.part.idx[0]! + 1, to: r.part.idx[r.part.idx.length - 1]! + 1 })),
                      r.web,
                      r.app,
                      r.ask,
                  ),
              ),
              tokHint,
          ];
    // Open from the start when the giver said, on the create step, that the gifts would carry a token. For gifts that
    // are only a token it is not a thing one may leave out, and its title does not call it so.
    /** All the gifts of a batch share one time, or none has one: a timed batch costs a little more to take home. */
    const timedBatch = batch.gifts.some(g => g.place.opensAt !== undefined);
    const tokStep = fold(
        t(tokenOnly ? 'batch.tok.title.must' : 'batch.tok.title'),
        { id: 'batch.tok', open: batch.withToken === true },
        h('p', null, t(tokMany ? 'batch.tok.body.per' : 'batch.tok.body')),
        h('p', { class: 'note' }, t('batch.tok.one')),
        // A token sent into a timed gift waits for the same time.
        opensAt !== undefined ? h('p', { class: 'note' }, t('created.timed.token')) : null,
        // Taking a token home costs more: said when the fee the giver covered does not reach it. (Gifts that are only
        // a token hold their XEC for that fee and nothing else.)
        batch.tokenOnly !== true && (batch.feeCovered ?? 0n) < takeFeeEstimate(true, timedBatch) ? h('p', { class: 'note' }, t('created.tok.feenote', { fee: formatXec(takeFeeEstimate(true, timedBatch), lang) })) : null,
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'f-btok-id' }, t('batch.tok.id')), tokId, tokName),
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'f-btok-qty' }, t('batch.tok.qty')), tokQty),
        ...tokButtons,
        tokMsg,
    );

    // ---- The count, and the gift a wallet left out ----
    const statusText = h('span', null, t('batch.status.waiting'));
    const title = h('h1', null, '');
    const status = h('p', { class: 'status status--waiting', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), statusText);
    // A gift with two kinds of token in it: the recipient can take one kind home, the other stays stuck. Said in
    // view, above the list, naming the gifts.
    const twoKinds = h('p', { class: 'warning batch-two', role: 'status', hidden: true });
    /** How many kinds of token a gift holds (mint batons are not a gift's token). */
    const kindsIn = (s: PackageState | null | undefined): number =>
        s === null || s === undefined ? 0 : new Set(s.coins.filter(c => c.token && c.tokenInfo !== undefined && !c.tokenInfo.baton).map(c => c.tokenInfo!.tokenId)).size;
    // Funded: what is left to do is to send, said where the status is.
    const nextStep = h('p', { class: 'strong batch-next', hidden: true }, t(guarded !== undefined ? 'guard.next.wait' : batch.kind === 'open' ? 'batch.next.open' : one ? 'batch.next.one' : 'batch.next.links'));
    /** A guarded batch says the link is here only once it is on show; until the server took it, that it comes here then. */
    function paintNext(): void {
        if (posted === null) return;
        const text = t(posted.shown() ? 'guard.next' : 'guard.next.wait');
        if (nextStep.textContent !== text) nextStep.textContent = text;
    }
    // A guarded batch sends the posted link, never the root: shown once the guard knows which payments funded the gifts.
    const posted =
        guarded !== undefined
            ? guarded.kit.postedStep({
                  batch,
                  gifts: giftList(),
                  send: ctx.guard,
                  chain: ctx.chain,
                  // A hundred gifts or fewer: the gifts are one plain link instead, and the screen is drawn again for it.
                  ...(batch.gifts.length <= GIFTS_MAX
                      ? {
                            plain: () => {
                                const { guarded: _, ...plainBatch } = batch;
                                setBatch({ ...plainBatch, wasGuarded: true });
                                resplit();
                            },
                        }
                      : {}),
                  painted: () => paintNext(),
                  registered: () => {
                      // The server took the link: the gifts' records say so now, with its rule and day.
                      for (let i = 0; i < n; i++) if (recorded[i]) queued.push(sentOf(i));
                      flush();
                  },
              })
            : null;
    // Step 3, the last: send the link(s), as on the screen of one gift. Not there until every gift holds what was
    // meant for it; then it is brought to where the giver is looking, once. One link for all is sent from here; a
    // link each is in the list of gifts, as it always was.
    const sendStep = stepRow(
        3,
        t('home.how.3.t'),
        nextStep,
        // Made plain after it was paid as a guarded link: the rescue line saved in step 1 is this same link now.
        posted === null && batch.wasGuarded === true && one && batch.link ? h('p', { class: 'warning guard-plain-saved' }, t('guard.plain.saved')) : null,
        ...(posted !== null ? posted.el : [one && batch.link ? linkButtons({ link: batch.link, onSaved: unlock, primary: true }) : null]),
    );
    sendStep.hidden = true;
    sendStep.classList.add('step--send');
    let shownSend = false;
    let firstPaint = true;
    // Token-only gifts with their XEC in and a token still to come: what to do now, and that nothing is sent out yet.
    const tokenNext = h('p', { class: 'strong batch-token-next', hidden: true }, t('batch.tokenonly.next'));
    function paintTopUp(): void {
        const left: BatchGift[] = [];
        for (const pay of pays) {
            const missing = pay.idx.filter(i => states[i] !== null && !seenFunded[i]).map(i => batch!.gifts[i]!);
            // A gift already seen funded need not be read again for this: only those not seen funded must be known.
            const known = txAll && pay.settled && pay.idx.every(i => seenFunded[i] || states[i] !== null);
            // Only once some gift of this payment is funded, every one of its gifts was read afterwards, and every
            // transaction that funds them was read whole and pays none of these: a payment still arriving, or a read
            // that lags, leaves nothing out. A payment not sent at all is no top-up: it has its own buttons.
            if (!known || fundedIn(pay) === 0 || missing.length === 0) {
                pay.topUpHost.hidden = true;
                continue;
            }
            left.push(...missing);
            const sig = missing.map(g => placeOfGift(g).address).join(',');
            if (pay.topUpHost.dataset.sig === sig) continue;
            pay.topUpHost.dataset.sig = sig;
            // At most the gifts of one payment; offered by the same roads as the payment itself would be.
            const more = fundAll(missing, true);
            const can = roadsOf(more);
            // The same care as the main request: once a wallet was opened with it, a second opening is asked about first.
            let topOpened = false;
            const ask = h('p', { class: 'warning', hidden: true }, t('batch.fund.again'));
            const topBtn = (text: string, url: () => string): HTMLButtonElement => {
                const b = h('button', { type: 'button', class: 'btn btn-secondary' }, text);
                let armed = false;
                b.addEventListener('click', () => {
                    // Timed gifts left out are funded only while the time is still far enough away, like the others.
                    if (gate !== null && !gate.ok()) return;
                    if (topOpened && !armed) {
                        armed = true;
                        ask.hidden = false;
                        b.textContent = t('batch.fund.sure');
                        return;
                    }
                    armed = false;
                    b.textContent = text;
                    ask.hidden = true;
                    topOpened = true;
                    openOut(url());
                });
                return b;
            };
            // Which gifts, by place and name: a row past the first ones shown in the list is still named here.
            const who = h('p', { class: 'note batch-topup-who' });
            setUserText(who, missing.map(g => `${batch!.gifts.indexOf(g) + 1}/${n} ${label(g, batch!.gifts.indexOf(g))}`).join(', '));
            pay.topUpHost.replaceChildren(
                h('p', { class: 'warning' }, t(offer.kind !== 'paid' ? 'batch.topup.body' : huge ? 'batch.big.topup' : 'batch.topup.paid', { n: missing.length })),
                who,
                h('div', { class: 'btn-row btn-row--equal' }, topBtn(t('created.fund.web'), () => more.web), can.app ? topBtn(t('created.fund.app'), () => appRoad(more)) : null),
                ...(can.app ? [] : [h('p', { class: 'note' }, t('batch.fund.webonly'))]),
                ask,
            );
            pay.topUpHost.hidden = false;
        }
        // The gifts left out are funded by a request of their own: each is watched, so its arrival is seen at once.
        const sig = left.map(g => placeOfGift(g).address).join(',');
        if (sig !== watchedSig) watchMissing(left);
    }

    /** The screen's timer (`next`) is set and has not fired. */
    let armed = false;
    /**
     * What a watch says. News reads at once. The slow beat alone does not: the screen's own timer reads at its pace
     * (and far less often once every gift is funded); a beat only sets that timer again should it not be set.
     */
    function heard(beat?: boolean): void {
        if (beat !== true) void refresh();
        else if (!armed) next();
    }
    let unwatchMissing: (() => void)[] = [];
    let watchedSig = '';
    function watchMissing(missing: readonly BatchGift[]): void {
        for (const u of unwatchMissing) u();
        unwatchMissing = [];
        watchedSig = missing.map(g => placeOfGift(g).address).join(',');
        if (missing.length === 0) return;
        try {
            // Nine or fewer: a watch for each, as ever. More: one socket for all of them.
            if (!big) for (const g of missing) unwatchMissing.push(ctx.chain.watch(placeOfGift(g).address, heard));
            else unwatchMissing.push(ctx.chain.watch(missing.map(g => placeOfGift(g).address), heard));
        } catch {
            /* the timer still asks */
        }
    }

    // ---- The list ----
    // More than nine gifts: a row's body (its link box, buttons, QR) is built only when the row is first opened, and
    // past ROWS_STEP rows the rest come at a press. Nine or fewer: every row whole from the start, as ever. The file
    // and the copy of all links (step 1) are made from the batch itself, never from the rows: they hold every gift.
    interface Row {
        readonly el: HTMLDetailsElement;
        readonly state: HTMLElement;
    }
    const makeRow = (g: BatchGift, i: number): Row => {
        const state = h('span', { class: 'batch-state' }, t('batch.row.waiting'));
        const sent = h('span', { class: 'batch-sent' }, '');
        const who = h('span', { class: 'batch-who' });
        setUserText(who, label(g, i));
        const head = h(
            'summary',
            { class: 'batch-sum' },
            h('span', { class: 'label batch-n' }, `${i + 1}/${n}`),
            who,
            h('span', { class: 'batch-amt mono' }, `${formatXec(g.sats, lang)} XEC`),
            state,
        );
        const body = h('div', { class: 'stack batch-body' });
        const el = h('details', { class: 'batch-row' }, head, body);
        const fill = (): void => {
            if (g.link !== undefined) {
                const box = h('p', { class: 'linkbox batch-link mono' });
                setUserText(box, g.link);
                const markSent = (): void => {
                    sent.textContent = t('batch.row.copied');
                };
                // The link as a QR, for handing a gift over face to face: drawn only when asked for.
                const qrHost = h('div', { class: 'qr-host' });
                let qrShown = false;
                const link = g.link;
                const qr = h('button', { type: 'button', class: 'btn btn-quiet', 'aria-expanded': 'false' }, t('link.qr.show'));
                qr.addEventListener('click', () => {
                    qrShown = !qrShown;
                    qr.setAttribute('aria-expanded', String(qrShown));
                    qr.textContent = t(qrShown ? 'link.qr.hide' : 'link.qr.show');
                    qr.classList.toggle('btn-back', qrShown);
                    qrHost.replaceChildren(...(qrShown ? [qrPanel({ text: link, title: t('qr.title.link'), warning: t('link.qr.warn'), print: true })] : []));
                });
                // The card and the full-screen QR of this gift, with its name on the card. Neither marks the link as sent.
                body.append(box, linkButtons({ link: g.link, onSaved: markSent }), sent, qrActions({ link: g.link, name: g.name }), qr, qrHost);
            } else {
                // Through the one link: by this gift's own answer, by the answer all share, or (no riddle) in its turn.
                body.append(h('p', { class: 'note' }, t(guarded !== undefined ? 'guard.row' : batch.kind === 'open' ? 'batch.row.open' : g.own === true ? 'batch.row.answer' : 'batch.row.common')));
            }
            // Where this gift is on the chain: public, and a press copies it.
            body.append(h('p', { class: 'note batch-ref' }, `${t('gift.ref.label')} `, copyRef(placeOfGift(g).address, shortId(placeOfGift(g).address))));
            // Which answer opens it, never the answer itself: the page does not keep answers.
            if (batch.riddle !== undefined && batch.kind === 'links') body.append(h('p', { class: 'note' }, t(g.own === true ? 'batch.row.own' : 'batch.row.shared')));
        };
        if (!big) fill();
        else {
            // Built before the row opens (a press, or Enter or Space on its summary), so that a screen reader never
            // meets an open, empty panel; `toggle` is the way in for anything else that opens it.
            let filled = false;
            const once = (): void => {
                if (filled) return;
                filled = true;
                fill();
            };
            head.addEventListener('click', once);
            head.addEventListener('keydown', e => {
                if (e.key === 'Enter' || e.key === ' ') once();
            });
            el.addEventListener('toggle', () => {
                if (el.open) once();
            });
        }
        return { el, state };
    };
    /** The rows built so far, in order: all of them for nine or fewer. */
    const rows: Row[] = [];
    const rowList = h('section', { class: 'batch-list', 'aria-label': t('batch.list.label') }, h('p', { class: 'label' }, t('batch.list.label')));
    const moreRows = h('button', { type: 'button', class: 'btn btn-quiet btn-small batch-more', hidden: true });
    /** Build and show rows up to `upto`; the new ones are painted at once. */
    const showRows = (upto: number): void => {
        const from = rows.length;
        for (let i = from; i < Math.min(upto, n); i++) {
            rows.push(makeRow(batch.gifts[i]!, i));
            rowList.append(rows[i]!.el);
        }
        paintRows(from);
        moreRows.hidden = rows.length >= n;
        moreRows.textContent = t('sent.group.more', { n: Math.min(ROWS_STEP, n - rows.length) });
    };
    moreRows.addEventListener('click', () => {
        const from = rows.length;
        showRows(from + ROWS_STEP);
        // The first new row takes the keyboard, so that the list goes on where the press was.
        rows[from]?.el.querySelector('summary')?.focus({ preventScroll: true });
    });
    /** Each built row from `from` on says what the chain says of its gift. */
    function paintRows(from = 0): void {
        for (let i = from; i < rows.length; i++) {
            const r = rows[i]!;
            const s = states[i];
            const key = s?.kind === 'taken' ? 'batch.row.taken' : seenFunded[i] ? 'batch.row.funded' : 'batch.row.waiting';
            r.state.textContent = t(key) + (s !== null && s !== undefined && s.hasToken ? ' · ' + t(kindsIn(s) > 1 ? 'batch.row.tokens' : 'batch.row.token') : '');
            r.el.dataset.state = key.slice('batch.row.'.length);
        }
    }

    function paint(): void {
        const k = fundedCount();
        paintRows();
        const all = k === n;
        const full = ready();
        // Ready is said only once every gift has all that was meant for it: until then these are links to packages
        // that are empty, or (token-only gifts with their XEC in) that hold nothing but the fee.
        title.textContent = full ? t(one ? 'batch.title.one' : 'batch.title', { n }) : k > 0 ? t('created.many.some', { k, n }) : t(one ? 'created.many.one.empty' : 'created.many.empty', { n });
        const mixed = batch!.gifts.map((g, i) => (kindsIn(states[i]) > 1 ? label(g, i) : '')).filter(x => x !== '');
        twoKinds.hidden = mixed.length === 0;
        if (mixed.length > 0) setUserText(twoKinds, t('batch.tok.two', { who: mixed.join(', ') }));
        nextStep.hidden = !full;
        paintNext();
        sendStep.hidden = !full;
        if (full && !shownSend) {
            shownSend = true;
            if (!firstPaint) sendStep.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
        }
        tokenNext.hidden = !(all && !full);
        posted?.sync({ ready: full, txids: fundTxids(), rounds: roundsDone });
        paintTok();
        status.className = 'status ' + (all ? 'status--ok' : 'status--waiting');
        statusText.textContent = k === 0 ? t('batch.status.waiting') : t(all ? 'batch.status.all' : 'batch.status.some', { k, n });
        // Funded: the request is not to be sent again. (More than one payment: each payment for itself.)
        for (const pay of pays) {
            const got = fundedIn(pay);
            if (got === 0) continue;
            pay.fundBtns.forEach(b => (b.disabled = true));
            pay.fundHint.hidden = false;
            pay.fundHint.textContent = t(got === pay.idx.length ? (many ? 'batch.pay.done' : 'batch.fund.done') : 'batch.fund.partial');
            pay.openAsk.hidden = true;
            pay.qrHost.replaceChildren();
        }
        paintTopUp();
        paintSplit();
        gate?.refresh();
    }

    // The giver's own record of each gift, once it is seen funded: never a link, never an answer. Queued, and written
    // in one go (`flush`): at the end of each round, of each funding transaction read, and when the page is put away.
    const queued: Sent[] = [];
    function record(i: number): void {
        if (recorded[i] || !autoKeep() || huge) return;
        recorded[i] = true;
        queued.push(sentOf(i));
    }
    /** The record of gift `i`: a guarded batch's rule, day and name only once the server took the link. */
    function sentOf(i: number): Sent {
        const g = batch!.gifts[i]!;
        return {
            address: placeOfGift(g).address,
            // A timed gift's record keeps its time, so that the list can say why it is not taken yet.
            ...(placeOfGift(g).opensAt !== undefined ? { opensAt: placeOfGift(g).opensAt! } : {}),
            at: batch!.at + i,
            wrapper: batch!.wrapper,
            ...(dressOf(batch!.recipe) !== undefined ? { dress: dressOf(batch!.recipe)! } : {}),
            sats: String(g.sats),
            ...(batch!.wish ? { wish: batch!.wish } : {}),
            ...(g.name !== '' ? { name: g.name } : {}),
            ...(batch!.tokenOnly === true ? { tokenOnly: true } : {}),
            part: `${i + 1}/${n}`,
            // A guarded batch: its rule and the day the server forgets it, so that the sent card can say both and
            // show the way back to what nobody took (never the posted link, never the rescue line).
            ...(guarded !== undefined && guarded.registered === true ? { rule: ruleJson(guarded.rule), until: guarded.forgetAt } : {}),
        };
    }
    /** Write what is queued, in one write. The queue is let go only once the write was tried. */
    function flush(): void {
        if (queued.length === 0) return;
        const these = queued.slice();
        try {
            rememberSentMany(these);
        } finally {
            queued.splice(0, these.length);
        }
    }

    let disposed = false;
    let reading = false;
    /** Rounds of reading finished: a guarded batch's step 3 gives a funding transaction one whole round to be seen. */
    let roundsDone = 0;
    let again = false;
    /**
     * Whether a gift is worth a read this round (more than nine). Until every gift holds what was meant for it, only
     * the gifts not yet seen funded (a gift once funded, by its own read or by the transaction that pays it, stays
     * counted as funded), and those still waiting for their token; then every gift, at the slow pace, to see who has
     * taken theirs. `wide`: this round reads every gift (it began with all ready, or it is a full round).
     */
    const worthReading = (i: number, wide: boolean): boolean => wide || !seenFunded[i] || ((tokenOnly || anyTokSent()) && !seenToken[i]);
    /** Rounds so far: every fourth reads every gift, so that one taken (or emptied) before the rest are funded is seen. */
    let rounds = 0;
    /** The gifts a thin round reads: the first of each block the package is (or would be) split into. */
    const probes = splitHeads(n);
    /** What one gift's read says. */
    function seen(i: number, s: PackageState): void {
        states[i] = s;
        if (s.kind === 'funded' || s.kind === 'taken') {
            seenFunded[i] = true;
            record(i);
        }
        // The transaction of the largest plain coin (a small top-up beside it funds no gift alone); a token-only gift
        // whose one coin is its token (read as "taken": no plain coin) by that coin's: its output pays the gift's
        // address all the same, which is what the guard counts by.
        const plain = s.coins.filter(c => !c.token).reduce<(typeof s.coins)[number] | undefined>((a, c) => (a === undefined || c.sats > a.sats ? c : a), undefined);
        if (s.kind === 'funded' || (tokenOnly && s.kind === 'taken')) fundTx[i] ??= (plain ?? s.coins.find(c => c.token))?.txid;
        if (s.hasToken) seenToken[i] = true;
    }
    /** Read one gift; false when it could not be read. */
    async function readOne(i: number): Promise<boolean> {
        try {
            const s = await ctx.chain.read(named![i]!.address);
            if (!disposed) seen(i, s);
            return true;
        } catch {
            // Not known now: an old answer must not stand for "still empty".
            states[i] = null;
            return false;
        }
    }
    async function refresh(): Promise<void> {
        if (disposed) return;
        if (reading) {
            // Something changed while a round was under way: what it read first may already be old. Asked once more.
            again = true;
            return;
        }
        reading = true;
        const fundedAtStart = pays.map(p => fundedIn(p) > 0);
        const startedAt = Date.now();
        let clean = true;
        /** No gift was left unread this round (a thin round leaves most of them). */
        let whole = true;
        /** Read these gifts, three at a time. */
        const readAll = async (todo: readonly number[]): Promise<void> => {
            // A big link: many places in one question, not one question each (`bigRead`).
            // A big link: many places in one question, not one question each (`BigScreen.read`).
            if (hb) return void (clean = (await hb.read(ctx.chain, todo, (i, s) => (s ? seen(i, s) : (states[i] = null)))) && clean);
            let at = 0;
            const worker = async (): Promise<void> => {
                while (at < todo.length && !disposed) if (!(await readOne(todo[at++]!))) clean = false;
            };
            await Promise.all([worker(), worker(), worker()]);
        };
        /** Every transaction behind a gift's coins not yet read whole, read whole once: what it pays is funded (`txRead`). True when none failed. */
        const readTxs = async (): Promise<boolean> => {
            let whole = true;
            for (const id of new Set(states.flatMap(x => (x ? x.coins.filter(c => !c.token && !txRead.has(c.txid)).map(c => c.txid) : [])))) {
                const d = await ctx.chain.detail?.(id).catch(() => null);
                if (disposed) return whole;
                if (!d) whole = false;
                else {
                    txRead.add(id);
                    paidBy(d);
                }
            }
            return whole;
        };
        try {
            if (!big) {
                // One after another: nine questions at once is nine connections on a phone.
                for (let i = 0; i < n; i++) {
                    if (disposed) return;
                    if (!(await readOne(i))) clean = false;
                }
                // What this pass found funded is written now: a tab killed later loses at most one pass.
                flush();
            } else {
                // More than nine: the first gift of each payment first (one request pays them all, so it tells of the
                // whole payment), then the transaction that funds it, read whole; then only what is still worth asking.
                // A gift seen funded is not asked about again until a wide round, so a node that lags behind and still
                // answers "empty" for it is not even asked; were it asked, the gift stays funded (and is never topped up).
                const full = rounds % 4 === 3;
                // Nothing funded yet: a round other than the first of this screen, every fourth, and the one a split
                // waits for reads only the first gift of each block (and, split, every gift of a payment a wallet was
                // opened with). Any of them funded, and the round reads everything after all.
                const thin = rounds > 0 && !full && fundedCount() === 0 && !needClean();
                rounds++;
                const wide = ready() || full;
                const heads = pays.map(p => p.idx[0]!).filter(i => worthReading(i, wide));
                await readAll(heads);
                flush();
                if (disposed) return;
                txAll = await readTxs();
                if (disposed) return;
                // What the first reads found is said at once; the rest of the round follows.
                paint();
                let rest = batch!.gifts.map((_, i) => i).filter(i => !heads.includes(i) && worthReading(i, wide));
                if (thin && clean && fundedCount() === 0) {
                    const more = probes.filter(i => !heads.includes(i));
                    await readAll(more);
                    flush();
                    if (disposed) return;
                    if (clean && fundedCount() === 0) {
                        // A gift whose last read failed is read again all the same: "not known" is never left standing.
                        const opened = many ? pays.filter(wasOpened).flatMap(p => p.idx) : [];
                        rest = rest.filter(i => !more.includes(i) && (opened.includes(i) || states[i] === null));
                        whole = rest.length + heads.length + more.length === n;
                    } else {
                        txAll = await readTxs();
                        if (disposed) return;
                        paint();
                        // Gifts the transaction was read to pay are not asked about again; those it left out still are.
                        rest = rest.filter(i => !more.includes(i) && worthReading(i, wide));
                    }
                }
                await readAll(rest);
                flush();
            }
            if (disposed) return;
            txAll = await readTxs();
            if (disposed) return;
            // Nothing funded anywhere, every gift read (none failed): a split may follow once it began late enough.
            if (whole && clean && fundedCount() === 0 && !again) cleanAt = startedAt;
            pays.forEach((pay, p) => {
                if (fundedIn(pay) === 0) pay.settled = false;
                // A big link's payment may come in parts: what is left out is known only a while after it is first seen.
                else if ((hb?.settled(startedAt, refresh) ?? true) && whole && clean && fundedAtStart[p] && !again) pay.settled = true;
            });
            paint();
            // Counted after this round's last paint: every paint of a round says how many rounds came before it.
            roundsDone++;
            // The first paint that knows what the chain holds: a batch found funded already (a reload, a change of
            // language) shows its last step where it stands; only funding that arrives while the screen is open
            // brings it into view.
            firstPaint = false;
            // Funding was first seen in this very round: one more round, soon, settles what (if anything) was left out.
            if (pays.some(p => !p.settled && fundedIn(p) > 0 && fundedIn(p) < p.idx.length) && !again) setTimeout(() => void refresh(), 1500);
            // A paid wrapper: say once for each payment whether its price is seen (read from its first gift's coins).
            for (const pay of pays) {
                const first = states[pay.idx[0]!];
                if (pay.stampAsked || offer.kind !== 'paid' || !shelf || !first || first.kind !== 'funded') continue;
                pay.stampAsked = true;
                const e = await entitlement({ chain: ctx.chain, coins: first.coins, wrapper: shelf.id, place: named![pay.idx[0]!]!, offer, budgetMs: 8000 }).catch(() => 'unknown' as const);
                if (disposed) return;
                if (e === 'unknown') pay.stampAsked = false;
                pay.stampNote.hidden = e === 'unknown';
                pay.stampNote.textContent = e === 'paid' || e === 'owned' ? t('created.stamp.paid') : e === 'unpaid' ? t('batch.stamp.unpaid') : '';
            }
        } finally {
            reading = false;
            flush();
            if (again && !disposed) {
                again = false;
                void refresh();
            }
        }
    }
    let unwatch: () => void = () => {};
    try {
        // One request funds all the gifts of a payment, so its first gift's address tells of the whole payment. Split:
        // one socket for the first address of each block (the first of them is also the long request's).
        unwatch = ctx.chain.watch(many ? pays.map(p => named![p.idx[0]!]!.address) : named![0]!.address, heard);
    } catch {
        /* the list then updates on the timer only */
    }
    // The list is read again on a timer, since only the first gift's address is watched. Not while the tab is out of
    // sight (it is read at once when it comes back), and less and less often once every gift is funded: what is left
    // to learn then is who has taken theirs, which nothing here waits on.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let quiet = -1;
    function next(fired = false): void {
        clearTimeout(timer);
        armed = false;
        if (disposed || document.hidden) return;
        // A token on its way to the gifts is waited for at the usual pace: only the first gift is watched live.
        const tokenDue = anyTokSent() && !states.every(s => s !== null && s !== undefined && (s.hasToken || s.kind === 'taken'));
        // Token-only gifts are waited on the same way until each holds its token, whoever sends it and from where.
        const calm = ready() && !tokenDue;
        // Each calm wait that ran its course makes the next one longer; anything else starts over.
        quiet = !calm ? -1 : fired ? Math.min(quiet + 1, QUIET_MS.length - 1) : Math.max(quiet, 0);
        armed = true;
        timer = setTimeout(() => {
            armed = false;
            void refresh();
            next(true);
        }, calm ? QUIET_MS[quiet]! : POLL_MS);
    }
    // A "visible" counts only after a real hide (a tab opened in the background starts hidden): a stray one is not a
    // return, and the page has just read on its own.
    let hid = document.hidden;
    const onSight = (): void => {
        // Put out of sight: what is queued is written now (a phone may close a hidden tab without a word).
        if (document.hidden) {
            hid = true;
            flush();
        } else if (hid) {
            hid = false;
            void refresh();
        } else return;
        next();
    };
    document.addEventListener('visibilitychange', onSight);
    // `beforeunload` is not to be counted on (iOS); `pagehide` is.
    window.addEventListener('pagehide', flush);
    void refresh();
    next();

    // Closing the tab erases the only copy of these keys: asked first, until every gift is funded and saved after that.
    const onLeave = (e: BeforeUnloadEvent): void => {
        if (getBatch() !== batch || (fundedCount() === n && keptSinceFunded)) return;
        e.preventDefault();
        e.returnValue = '';
    };
    window.addEventListener('beforeunload', onLeave);

    const startOver = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-quiet',
            onclick: () => {
                const k = fundedCount();
                const ask = !batch.saved ? t('batch.startover.unsaved', { n }) : k > 0 && !keptSinceFunded ? t('batch.startover.funded', { k }) : t('batch.startover.confirm', { n });
                if (!window.confirm(ask)) return;
                // A big link never paid nor opened in a wallet: its record goes with it.
                if (!batch.opened && k === 0) hb?.forget();
                clearBatch();
                ctx.nav.toCreate();
            },
        },
        t('batch.startover'),
    );

    let riddleNote: HTMLElement | null = null;
    if (batch.riddle !== undefined) {
        const q = h('blockquote', { class: 'riddle-q' });
        setUserText(q, batch.riddle);
        riddleNote = h('div', { class: 'riddle-note' }, h('p', { class: 'label' }, t('created.riddle.label')), q, h('p', { class: 'warning' }, t(one ? 'batch.riddle.one' : 'batch.riddle.body')));
    }

    showRows(n > ROWS_STEP ? ROWS_STEP : n);
    if (batch.saved) unlock();
    root.append(
        h(
            'section',
            { class: 'screen screen-created screen-batch' },
            layout({
                kind: 'created',
                head: [title],
                plate: plate(card, def, { tag: t('created.preview') }),
                body: [
                    amountBlock({ text: formatXec(total, lang), label: t('batch.total.label'), size: 'small' }),
                    // A paid wrapper: its price once for each payment, said in figures (more than nine gifts: k payments, k prices).
                    offer.kind === 'paid'
                        ? h('p', { class: 'note' }, many ? t('batch.total.price.per', { gifts: formatXec(giftSum, lang), price: formatXec(offer.sats, lang), k: sizes.length, all: formatXec(price * BigInt(sizes.length), lang) }) : t('batch.total.price', { gifts: formatXec(giftSum, lang), price: formatXec(offer.sats, lang) }))
                        : null,
                    // A guarded batch: the server's fee, when one is due, in the same total; and what a closed tab costs then.
                    feeDue > 0n ? h('p', { class: 'note guard-fee-line' }, t('guard.fee.line', { fee: formatXec(feeDue, lang) })) : null,
                    feeDue > 0n ? h('p', { class: 'warning guard-fee-lost' }, t('guard.fee.lost')) : null,
                    guarded !== undefined ? h('p', { class: 'note guard-after' }, t('guard.posted.after')) : null,
                    gate?.note,
                    h('div', { class: 'state-block' }, h('div', { class: 'status-wrap' }, h('p', { class: 'label' }, t('created.status.label')), status), many ? null : pays[0]!.stampNote, twoKinds, tokenNext),
                    stepRow(1, t(guarded !== undefined ? 'guard.rescue.title' : one ? 'created.step1.title' : 'batch.step1.title'), ...saveStep, riddleNote),
                    stepRow(
                        2,
                        t(many ? 'batch.step2.title.per' : 'batch.step2.title', { k: sizes.length }),
                        ...(many ? [h('p', null, t('batch.step2.body.per', { n, k: sizes.length, total: formatXec(total, lang) })), keepOpen, gate?.warn ?? null, h('p', { class: 'warning' }, t('batch.pay.once')), h('p', { class: 'warning batch-pay-lost' }, t('batch.pay.lost'))] : []),
                        ...pays.flatMap(p => p.el),
                        recoveryFold({ guarded: guarded !== undefined }),
                    ),
                    // A big link lists no gift (`bigGiver.ts`), and has no token (the create step offers none above `GIFTS_MAX`).
                    ...(huge ? [sendStep] : [tokStep, sendStep, rowList, moreRows]),
                    h('div', { class: 'startover' }, startOver),
                ],
            }),
        ),
    );
    paint();

    return () => {
        disposed = true;
        flush();
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', onSight);
        window.removeEventListener('pagehide', flush);
        unwatch();
        watchMissing([]);
        window.removeEventListener('beforeunload', onLeave);
        gate?.stop();
        posted?.stop();
        card.destroy();
    };
}
