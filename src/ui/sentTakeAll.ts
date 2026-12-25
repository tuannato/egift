/*
 * The giver's way back on "Gifts sent" for a guarded link: a box to paste the rescue line, what is left at the link's
 * places, one press that takes it all home to one address (`core/takeAll.ts`), and, for a link of at most `GIFTS_MAX`
 * gifts, the same gift by gift. Fetched by the giver's page only when the giver opens the way back (`heavy.ts` names
 * it, so it is never part of what a gift's recipient fetches).
 *
 * Where the places hold tokens the page can move, a switch right above the button brings them home with the rest. It is
 * off whenever the box is drawn or a line is pasted. Tokens that wait for XEC to pay their way are said before the
 * press, with a way to pay it in.
 *
 * Nothing here is stored: the pasted line, the keys it opens and the coins read live in this box's memory for as
 * long as the card is on the page, and the box is emptied once a take is tried. The line must be the card's own: a
 * line of another link is said so, and nothing is taken with it.
 */
import '../styles/takeall.css';
import { parseEcashAddress } from '../core/address';
import { chronikMany } from '../core/chain/chronikMany';
import { batchFundLinks, fundLinks } from '../core/bip21';
import { GIFTS_MAX } from '../core/limits';
import { formatXec } from '../core/money';
import { guardedRootGifts, readLeft, settleTakeAll, takeAll, takeAllEstimate, takeOnItsWay, takeRunning, topUps, type LeftReading, type ManyReader, type RootGift, type TakeAllResult, type TakeEstimate, type TakeTxResult } from '../core/takeAll';
import type { Chain, FundLinks, PackageLink } from '../core/types';
import { getLang, t } from '../i18n';
import type { Key } from '../i18n';
import { h, openOut } from './dom';
import { explorerRef } from './explorer';
import { shortDest, shortId } from './amount';
import { linkMark } from '../core/linkMark';
import { fmtDay } from './guardWords';
import { fmtEnd, fmtWhen } from './timedText';
import { fold } from './layout';
import { recoveryGet } from './timedFund';

/** What a card of "Gifts sent" knows of its link: enough to tell its own rescue line from another link's. */
export interface CardOfLink {
    /** The places of the gifts the card holds (a link of at most `GIFTS_MAX` gifts): each must be one of the line's. */
    readonly addresses?: readonly string[];
    /** A big link's count of gifts (its record keeps no place): the line's own count must be the same. */
    readonly count?: number;
    /** A big link's mark (`core/linkMark.ts`), when its record has one: the line's own mark must be the same. */
    readonly mark?: string;
    /** How many gifts the link was made with, for "k/n left". */
    readonly n: number;
    /** The day the server forgets the link, unix seconds: until then it may still hand gifts out. */
    readonly until?: number;
    /**
     * Where the giver set an end (`kind` 'end'), or chose to stop after the rounds ('rounds'): when the server stops
     * handing gifts to anybody new, and from when no gift handed before (or promised by a draw) is kept for its receiver
     * any more (unix seconds).
     */
    readonly stops?: { readonly at: number; readonly safe: number; readonly kind: 'rounds' | 'end' };
}

export interface TakeAllOpts {
    readonly chain: Chain;
    /** The card this box belongs to. Absent for the box at the top of the page, which takes any guarded link's line. */
    readonly card?: CardOfLink;
    /** This box is still on the page: a list drawn anew or a screen left ends it. */
    readonly alive: () => boolean;
    /** Unique among the boxes on the page, for the ids of its fields. */
    readonly id: string;
}

/** Is the pasted link the card's own? */
export function sameLink(card: CardOfLink | undefined, link: PackageLink, gifts: readonly RootGift[]): boolean {
    if (card === undefined) return true;
    if (card.count !== undefined) return link.rootCount === card.count && gifts.length > 0 && (card.mark === undefined || linkMark(gifts[0]!.place.script) === card.mark);
    if (card.addresses === undefined || card.addresses.length === 0) return false;
    const places = new Set(gifts.map(g => g.place.address));
    return card.addresses.every(a => places.has(a));
}

/** What one transaction of a take says, in words. */
function stateWords(r: TakeTxResult): string {
    switch (r.state) {
        case 'sent':
            return t('take.settling');
        case 'final':
            return t('take.done.title');
        case 'lost':
            return t('sent.all.tx.lost');
        case 'unknown':
            return t('take.pending');
        case 'refused':
            if (r.why === 'token') return t(r.token !== undefined ? 'sent.all.tok.refused' : 'take.err.token');
            if (r.why === 'conflict') return t('sent.all.tx.lost');
            return t(`take.err.${r.why ?? 'rejected'}` as Key);
    }
}

/** The payment that lets tokens short of XEC travel: the core's places and amounts (`topUps`). `all`: it pays for them all. */
export function topUp(gifts: readonly RootGift[], short: TakeEstimate['short']): { readonly links: FundLinks; readonly sats: bigint; readonly all: boolean } | null {
    const pays = topUps(gifts, short).map(x => ({ place: x.gift.place, sats: x.sats }));
    if (pays.length === 0) return null;
    const links = pays.length === 1 ? fundLinks(pays[0]!.place, pays[0]!.sats) : batchFundLinks({ gifts: pays });
    return { links, sats: pays.reduce((s, x) => s + x.sats, 0n), all: pays.length === short.txs };
}

/** Why nothing was sent, in words. */
function errorWords(code: Extract<TakeAllResult, { kind: 'error' }>['code']): string {
    switch (code) {
        case 'bad-address':
            return t('take.addr.bad');
        case 'nothing':
            return t('sent.all.none');
        case 'dust':
            return t('take.err.dust');
        case 'token':
            return t('take.err.token');
        case 'offline':
        case 'rejected':
        case 'early':
        case 'disagree':
            return t(`take.err.${code}`);
        case 'conflict':
            return t('sent.all.rebuilt');
    }
}

export function mountTakeAll(host: HTMLElement, o: TakeAllOpts): void {
    const lang = getLang();
    const xec = (sats: bigint): string => formatXec(sats, lang);
    const asMany = o.chain as ManyReader;
    const many: ManyReader = typeof asMany.readMany === 'function' ? asMany : chronikMany();

    const line = h('textarea', {
        id: `${o.id}-line`,
        class: 'input textarea mono take-all-line',
        rows: 3,
        autocomplete: 'off',
        autocapitalize: 'off',
        autocorrect: 'off',
        spellcheck: 'false',
        placeholder: 'egift-rescue:…',
        'aria-describedby': `${o.id}-said`,
    });
    const said = h('p', { id: `${o.id}-said`, class: 'note take-all-said', role: 'status', 'aria-live': 'polite' });
    const retry = h('button', { type: 'button', class: 'btn btn-quiet btn-small', hidden: true }, t('common.retry'));

    const head = h('p', { class: 'take-all-head' });
    const notes = h('div', { class: 'stack take-all-notes' });
    const leftBox = h('div', { class: 'take-all-left' }, head);
    // Under the address it is worked out for, next to the button that sends it.
    const net = h('p', { class: 'note take-all-net' });
    const addr = h('input', { id: `${o.id}-addr`, class: 'input mono', type: 'text', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'ecash:…', 'aria-describedby': `${o.id}-addr-msg` });
    const addrMsg = h('p', { id: `${o.id}-addr-msg`, class: 'field-msg', role: 'alert' });
    const go = h('button', { type: 'button', class: 'btn btn-primary take-all-go' }, t('sent.all.go'));
    // The tokens too: right above the button, and off until it is pressed.
    const withTokens = h('input', { id: `${o.id}-tokens`, class: 'check-box', type: 'checkbox', role: 'switch' });
    const walletSays = h('span', { class: 'check-why' });
    const tokensRow = h('label', { class: 'check take-all-tokens', for: `${o.id}-tokens`, hidden: true }, withTokens, h('span', null, h('span', null, t('sent.all.tok.switch')), walletSays));
    // Tokens that wait for XEC: what they need, a way to pay it in, and one to read the places again.
    const shortSays = h('div', { class: 'stack take-all-short-says' });
    let pay: FundLinks | null = null;
    const payBtn = h('button', { type: 'button', class: 'btn btn-secondary btn-small take-all-pay', onclick: () => pay !== null && openOut(pay.web) }, t('created.fund.web'));
    const again = h('button', { type: 'button', class: 'btn btn-secondary btn-small take-all-reread', onclick: () => void readNow() }, t('board.again'));
    const shortBox = h('div', { class: 'stack take-all-short', hidden: true }, shortSays, h('div', { class: 'btn-row' }, payBtn, again));
    const stops = o.card?.stops;
    // A link that stops after its rounds hands out nothing new from then on: it is live only until then.
    const until = stops !== undefined ? Math.min(stops.at, o.card?.until ?? stops.at) : o.card?.until;
    const isLive = (): boolean => until !== undefined && until * 1000 > Date.now();
    // An end is said in short, as the rule's line says it; the end of rounds in full.
    const when = stops?.kind === 'end' ? fmtEnd : fmtWhen;
    const liveSays = (): string => (stops !== undefined ? t('sent.all.stops', { time: when(stops.at) }) : t('sent.all.live', { date: fmtDay(until!) }));
    /**
     * After the stop, a note and no question: whoever was handed a gift just before may still take it home for as
     * long as it is kept for them, and taking everything back before then would take theirs too.
     */
    const waitSays = (): string | null => (stops !== undefined && !isLive() && stops.safe * 1000 > Date.now() ? t(stops.kind === 'end' ? 'sent.all.ended.wait' : 'sent.all.stopped.wait', { time: when(stops.at), until: when(stops.safe) }) : null);
    const stopped = (): HTMLElement | null => {
        if (stops === undefined || isLive()) return null;
        const wait = waitSays();
        return h('p', { class: wait !== null ? 'warning take-all-live' : 'note take-all-live' }, wait ?? t(stops.kind === 'end' ? 'sent.all.ended' : 'sent.all.stopped', { time: when(stops.at) }));
    };
    // A card knows the day its server forgets the link; the box at the top does not, and says what may be so.
    const live = isLive() ? h('p', { class: 'warning take-all-live' }, liveSays()) : o.card === undefined ? h('p', { class: 'note take-all-live' }, t('sent.all.live.maybe')) : stopped();
    const field = h('div', { class: 'field' }, h('label', { class: 'label', for: `${o.id}-addr` }, t('take.addr.label')), addr, addrMsg);
    const form = h('div', { class: 'stack take-all-form' }, field, net, tokensRow, go, shortBox, live);
    const txList = h('ul', { class: 'take-all-txs' });
    const after = h('div', { class: 'stack take-all-after' });
    const check = h('button', { type: 'button', class: 'btn btn-secondary btn-small', hidden: true }, t('take.check'));
    const eachList = h('ul', { class: 'take-all-each' });
    const each = fold(t('sent.all.each'), null, eachList);
    each.classList.add('take-all-each-fold');
    const work = h('div', { class: 'stack take-all-work', hidden: true }, leftBox, notes, form, txList, after, check, each);
    const file = recoveryGet();

    host.replaceChildren(
        h('label', { class: 'label', for: `${o.id}-line` }, t('guard.rescue.label')),
        line,
        h('p', { class: 'note' }, `${t('guard.rescue.keep')} ${t('sent.all.nostore')}`),
        said,
        retry,
        work,
        h('div', { class: 'take-all-file' }, file.button, h('p', { class: 'note' }, t('sent.all.file.note')), file.said),
    );

    /** The link the pasted line opens, while it is the card's own. */
    let gifts: readonly RootGift[] | null = null;
    let n: number | null = null;
    let left: LeftReading | null = null;
    let busy = false;
    /** A later read or line wins: an earlier one that comes back after it says nothing. */
    let gen = 0;
    /** The latest take: what an earlier take's follow-up finds once it is over is not painted over a newer one. */
    let takeNo = 0;
    /** The address typed, once it is one money may go to (checked as it is typed), else null. */
    let dest: string | null = null;

    /** The tokens are asked for, and there are some to bring. */
    const tokensOn = (): boolean => withTokens.checked && left !== null && left.tokensReady > 0;
    /** The tokens are asked for, and some are not final yet: "Read again" stays, though nothing else may be left to press. */
    const tokensAwaited = (): boolean => withTokens.checked && left !== null && left.tokensArriving > 0;
    /** A take was made, or tried and nothing was found for it, from the line pasted last. */
    let taken = false;
    /** "Read again" is there for what a later reading may find: after a take, for the places not read and the XEC still arriving too. */
    const canReread = (): boolean => tokensAwaited() || (taken && left !== null && (left.unread.length > 0 || left.arriving > 0));
    /** A press would send something, as last painted (`paintNet`). */
    let sends = false;
    /** The take button can be pressed, or can be once what runs now is over. */
    const canPress = (): boolean => sends && dest !== null && !form.hidden && !go.hidden;
    /** What the latest take says of itself. Said anew with every painting: it asks for another press only where one can be made. */
    let sayAfter: (() => void) | null = null;

    const setBusy = (on: boolean): void => {
        busy = on;
        go.disabled = on || left === null || dest === null || !sends;
        withTokens.disabled = on;
        again.disabled = on;
        addr.disabled = on;
        line.disabled = on;
        for (const b of eachList.querySelectorAll('button')) (b as HTMLButtonElement).disabled = on || dest === null;
    };

    const paragraphs = (host: HTMLElement, says: readonly (string | null)[]): void => host.replaceChildren(...says.filter((x): x is string => x !== null).map(x => h('p', { class: 'note' }, x)));

    /**
     * What the reading found that needs a word: places not read, coins still arriving, and the token coins, by the
     * switch. With no XEC left the heading counts nothing: the token coins still there are counted right under it.
     */
    const paintNotes = (r: LeftReading, est: TakeEstimate): void => {
        const onlyTokens = r.giftsLeft === 0 && r.tokenCoins > 0;
        const tokens = tokensOn()
            ? [
                  est.tokenCoins > 0 ? t('sent.all.tok.come', { n: est.tokenCoins }) : null,
                  r.tokensArriving > 0 ? t('sent.all.tok.arriving', { n: r.tokensArriving }) : null,
                  r.tokensStuck > 0 ? t('sent.all.tok.stuck', { n: r.tokensStuck }) : null,
              ]
            : [r.tokenCoins > 0 && !onlyTokens ? t('sent.all.token', { n: r.tokenCoins }) : null, r.tokensReady > 0 ? t('sent.all.tok.left') : null, tokensAwaited() ? t('sent.all.tok.arriving', { n: r.tokensArriving }) : null];
        paragraphs(notes, [
            onlyTokens ? t('sent.all.tok.there', { n: r.tokenCoins }) : null,
            r.unread.length > 0 ? t('sent.all.unread', { n: r.unread.length }) : null,
            r.arriving > 0 ? t('sent.all.arriving', { n: r.arriving }) : null,
            ...tokens,
            // Not while a place was not read: something may be left there.
            r.giftsLeft === 0 && r.tokenCoins === 0 && r.unread.length === 0 ? t('sent.all.none') : null,
        ]);
    };

    /** The tokens that cannot pay their way yet. XEC already on its way is waited for: nobody is asked to pay it twice. */
    const paintShort = (est: TakeEstimate): void => {
        const top = gifts !== null ? topUp(gifts, est.short) : null;
        pay = top?.links ?? null;
        payBtn.hidden = pay === null;
        shortBox.hidden = est.short.txs === 0 && est.waiting === 0 && !canReread();
        paragraphs(shortSays, [
            est.waiting > 0 ? t('sent.all.tok.wait', { n: est.waiting }) : null,
            est.short.coins > 0 ? t('sent.all.tok.short', { n: est.short.coins }) : null,
            top !== null ? t('sent.all.tok.pay', { amount: xec(top.sats) }) : null,
            top !== null ? t('sent.all.tok.then', { again: t('board.again') }) : null,
            top !== null && !top.all ? t('sent.all.tok.rounds') : null,
        ]);
    };

    /**
     * What a press would bring home, said before it: with an address that is one, where it goes (its start and its
     * end, enough to tell a wrong paste from the right one at a glance) and the amount after the fee to that address.
     * With it everything that follows the switch and the address: the notes, what is short, and the button.
     */
    const paintNet = (): void => {
        if (left === null) return;
        const on = tokensOn();
        const est = takeAllEstimate(left, dest ?? undefined, undefined, { tokens: on });
        sends = est.sentSats > 0n;
        const nothingToGo = est.coins === 0 && left.tokensReady === 0;
        form.hidden = nothingToGo && !canReread();
        for (const x of [field, go, live]) if (x !== null) x.hidden = nothingToGo;
        tokensRow.hidden = left.tokensReady === 0;
        walletSays.textContent = on ? t('take.token.wallet') : '';
        // Too little to send is not said where the switch is on: the tokens may go, or are said to be short.
        const sum = est.mixed === true ? t('take.err.disagree') : sends ? t('take.confirm', { amount: xec(est.sentSats), fee: xec(est.feeSats) }) : est.coins > 0 && !on ? t('take.err.dust') : null;
        net.hidden = sum === null;
        // The sats a token coin sits on are in the amount, and a wallet does not show them as XEC.
        net.textContent = [dest !== null && sends ? t('take.confirm.to', { to: shortDest(dest) }) : null, sum, est.tokenCoins > 0 ? t('sent.all.tok.sits') : null].filter(x => x !== null).join(' ');
        // Tokens go only with the whole take.
        each.hidden = eachList.childElementCount === 0 || on;
        paintNotes(left, est);
        paintShort(est);
        setBusy(busy);
        sayAfter?.();
    };
    withTokens.addEventListener('change', paintNet);

    const paintLeft = (): void => {
        if (left === null || gifts === null) return;
        const r = left;
        if (r.unread.length >= gifts.length) {
            // No node answered for any place: one sentence, and a way to ask again.
            work.hidden = true;
            said.textContent = t('take.err.offline');
            retry.hidden = false;
            return;
        }
        said.textContent = '';
        retry.hidden = true;
        work.hidden = false;
        const amount = xec(r.xecSats);
        head.textContent = n !== null ? t('sent.all.left', { k: r.giftsLeft, n, amount }) : t('sent.all.left.some', { k: r.giftsLeft, amount });
        // Gift by gift, for a link of at most a hundred gifts: each gift that holds XEC, with its own press.
        const rows = gifts.length <= GIFTS_MAX ? r.holdings.filter(x => x.coins.some(c => c.final === true)) : [];
        eachList.replaceChildren(
            ...rows.map(x => {
                const g = gifts!.find(y => y.index === x.index)!;
                const sats = x.coins.filter(c => c.final === true).reduce((s, c) => s + c.sats, 0n);
                return h(
                    'li',
                    { class: 'take-all-row', 'data-index': String(x.index) },
                    h('span', null, `${t('people.nth', { n: x.index + 1 })} · ${xec(sats)} XEC`),
                    h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => void take(g) }, t('take.go')),
                );
            }),
        );
        checkAddr();
    };

    const readNow = async (): Promise<void> => {
        if (gifts === null) return;
        const mine = ++gen;
        const of = gifts;
        retry.hidden = true;
        said.textContent = t('sent.all.reading', { k: 0, n: of.length });
        const r = await readLeft(o.chain, many, of, (done, all) => {
            if (mine === gen && o.alive()) said.textContent = t('sent.all.reading', { k: done, n: all });
        });
        if (mine !== gen || !o.alive()) return;
        left = r;
        paintLeft();
    };
    retry.addEventListener('click', () => void readNow());

    const paintTxs = (txs: readonly TakeTxResult[]): void => {
        let i = 0;
        txList.replaceChildren(
            ...txs.map(r => {
                if (r.token !== undefined) {
                    // The token by its id alone, which opens the explorer. The blank left in the sentence is where it stands.
                    const [before, tail] = (r.earlier === true ? t('sent.all.tok.tx.earlier') : t('sent.all.tok.tx', { i: ++i })).split('{id}');
                    return h('li', { class: 'take-all-tx', 'data-state': r.state }, h('span', null, before, explorerRef('token', r.token.tokenId, shortId(r.token.tokenId)), `${tail ?? ''} · ${stateWords(r)} `), explorerRef('tx', r.txid, shortId(r.txid)));
                }
                const label = r.earlier === true ? t('sent.all.tx.earlier', { amount: xec(r.sentSats) }) : t('sent.all.tx', { i: ++i, amount: xec(r.sentSats) });
                return h('li', { class: 'take-all-tx', 'data-state': r.state }, h('span', null, `${label} · ${stateWords(r)} `), explorerRef('tx', r.txid, shortId(r.txid)));
            }),
        );
    };

    /** Follow what may still be on its way until the network says, then read again what is left: only for the latest take. */
    const settle = async (txs: readonly TakeTxResult[], mine: number): Promise<void> => {
        if (gifts === null) return;
        const of = gifts;
        check.hidden = true;
        const settled = await settleTakeAll(o.chain, of, txs);
        if (!o.alive() || gifts !== of || mine !== takeNo) return;
        paintTxs(settled);
        const open = settled.filter(x => x.state === 'sent' || x.state === 'unknown');
        check.hidden = open.length === 0;
        check.onclick = () => void settle(settled, mine);
        await readNow();
    };

    /** Check the address as it is typed: `dest` is set only for one money may go to; why not is said under the field. */
    const checkAddr = (): void => {
        const text = addr.value.trim();
        addrMsg.classList.remove('field-msg--bad');
        addrMsg.textContent = '';
        const p = parseEcashAddress(text);
        const bad = (k: Key): void => {
            dest = null;
            // Nothing typed yet is no mistake.
            if (text === '') return;
            addrMsg.textContent = t(k);
            addrMsg.classList.add('field-msg--bad');
        };
        if (p === null) bad('take.addr.bad');
        else if (gifts?.some(g => g.place.address === p.address)) bad('take.addr.link');
        else dest = p.address;
        paintNet();
    };
    addr.addEventListener('input', checkAddr);

    /** Take everything (or one gift's coins, `only`) home to the address typed. */
    const take = async (only?: RootGift): Promise<void> => {
        if (busy || gifts === null) return;
        checkAddr();
        const to = dest;
        if (to === null) return;
        const of = gifts;
        // A take to another address waits while an earlier one is under way or may still be out there: two could race.
        const away = takeRunning(of) ?? takeOnItsWay(of);
        if (away !== null && away !== to) {
            sayAfter = null;
            after.replaceChildren(h('p', { class: 'warning' }, t('sent.all.elsewhere', { to: away })));
            return;
        }
        // Everything, while the server may still hand gifts out, or a gift handed just before the stop may still be
        // kept for its receiver: asked once more, in words, before anything goes.
        const ask = only === undefined ? (isLive() ? liveSays() : waitSays()) : null;
        if (ask !== null && !window.confirm(ask)) return;
        const tokens = only === undefined && tokensOn();
        const mine = ++takeNo;
        setBusy(true);
        ++gen;
        sayAfter = null;
        after.replaceChildren();
        said.textContent = t('take.working');
        let r: TakeAllResult;
        try {
            const part = only === undefined ? undefined : await readLeft(o.chain, many, [only]);
            r = await takeAll({ chain: o.chain, many, gifts: of, to, left: part, tokens, onSent: so => o.alive() && paintTxs(so) });
        } catch {
            r = { kind: 'error', code: 'offline', message: '' };
        }
        if (!o.alive() || gifts !== of) return;
        setBusy(false);
        said.textContent = '';
        const goneSince = r.kind === 'error' && only === undefined && (r.code === 'nothing' || (tokens && r.code === 'dust')) && left !== null && left.tokensReady > 0;
        const unreadBeside = r.kind === 'error' && r.code === 'nothing' && left !== null && left.unread.length > 0;
        if (goneSince || unreadBeside) {
            // The XEC went since the reading, and tokens may still be there, or gifts at places not read: what is left now is read and said.
            taken = true;
            await readNow();
            if (!o.alive() || gifts !== of || mine !== takeNo) return;
            sayAfter = () => paragraphs(after, [canPress() ? t('sent.all.again') : left !== null && left.giftsLeft === 0 && left.tokenCoins > 0 && !tokens ? t('sent.all.token', { n: left.tokenCoins }) : null]);
            sayAfter();
            return;
        }
        if (r.kind === 'error') {
            const elsewhere = takeRunning(of) ?? takeOnItsWay(of);
            after.replaceChildren(h('p', { class: 'warning' }, elsewhere !== null && elsewhere !== to ? t('sent.all.elsewhere', { to: elsewhere }) : errorWords(r.code)));
            return;
        }
        // The line has done its work: out of the box, kept in this box's memory only for pressing again.
        line.value = '';
        taken = true;
        paintTxs(r.txs);
        const rest = r.arriving > 0 || (tokens && r.tokensArriving > 0) || r.unread.length > 0 || r.txs.some(x => x.state === 'refused' || x.state === 'lost');
        sayAfter = () =>
            paragraphs(after, [
                r.rebuilt > 0 ? t('sent.all.rebuilt') : null,
                r.txs.some(x => x.state !== 'refused') ? t('take.confirm.to', { to: r.to }) : null,
                tokens && r.xecDust > 0 ? t('sent.all.tok.dust') : null,
                rest && canPress() ? t('sent.all.again') : null,
            ]);
        sayAfter();
        await settle(r.txs, mine);
    };
    go.addEventListener('click', () => void take());

    const onLine = (): void => {
        if (busy) return;
        const text = line.value.trim();
        ++gen;
        gifts = null;
        left = null;
        withTokens.checked = false;
        taken = false;
        work.hidden = true;
        retry.hidden = true;
        txList.replaceChildren();
        sayAfter = null;
        after.replaceChildren();
        if (text === '') {
            said.textContent = '';
            return;
        }
        const r = guardedRootGifts(text);
        if (r === null) {
            said.textContent = t('sent.all.notline');
            return;
        }
        if (!sameLink(o.card, r.link, r.gifts)) {
            said.textContent = t('sent.all.other');
            return;
        }
        gifts = r.gifts;
        n = o.card?.n ?? r.link.rootCount ?? r.link.count ?? null;
        checkAddr();
        void readNow();
    };
    line.addEventListener('input', onLine);
}
