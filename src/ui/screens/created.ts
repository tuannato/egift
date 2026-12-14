import { copyRef } from '../copyRef';
import { shortId } from '../amount';
import { DEFAULT_WRAPPER, DUST_SATS, takeFeeEstimate, entitlement, formatAtoms, fundingPlaces, giftTokens, licenceOf, formatXec, fundLinks, sameFunding, stampedFundLinks, tokenFundLinks } from '../../core';
import type { FundLinks, GiftToken, PackageState, TokenMeta } from '../../core';
import { cutTokenText, tokenIcon, tokenIdRef } from '../tokens';
import { autoKeep, dressOf, forgetSent, isSentRemembered, rememberSent, setAutoKeep } from '../kept';
import { lookOf } from '../../wrappers/scenes';
import { offerOf, inLang } from '../../wrappers/meta';
import { shelfById } from '../../wrappers/shelf';
import { appRoad } from '../inapp';
import { dressed } from '../../wrappers/looks';
import { DEFAULT_CREDIT } from '../plate';
import { stageCard } from '../stageCard';
import { clear, h, openOut } from '../dom';
import type { Dispose } from '../dom';
import type { Ctx } from '../ctx';
import { getLang, t } from '../../i18n';
import { getMade, markSaved, clearMade } from '../session';
import { linkBox, linkButtons } from '../linkBox';
import { qrPanel } from './qr';
import { plate } from '../plate';
import { fold, layout, openFold, stepRow } from '../layout';
import { amountBlock } from '../amount';
import { cleanUserText, setUserText } from '../text';
import { recoveryFold, timedFunding } from '../timedFund';

/** Screen B. Only reachable in the session that made the key. */
export function mountCreated(root: HTMLElement, ctx: Ctx): Dispose {
    const made = getMade();
    if (!made) {
        ctx.nav.toCreate();
        return () => {};
    }
    // Money is only ever asked to go where the LINK says the gift is. The link is read back from its written form,
    // as a receiver's page will read it, and the place it gives is held against the one the create step meant. They
    // cannot differ; if they ever do, this gift is let go before there is anything to press: no request to pay, no
    // address to copy, no link to save that names another place than the one that would be funded.
    const named = fundingPlaces(made.link, [made.key], made.secret);
    if (!sameFunding(named, [made.place])) {
        clearMade();
        ctx.nav.toCreate();
        return () => {};
    }
    // Every address this screen shows, reads or funds is this one: the place the written link gives.
    const place = named![0]!;
    const lang = getLang();
    // The giver sees the gift as it will open: in the look they chose for this wrapper. Its scene is for drawing only.
    // Never waited for: its scene is drawn when here (it was, on the create step), else the shelf's look of it.
    const chosen = lookOf(made.wrapper);
    const def = chosen ? dressed(chosen, made.recipe) : lookOf(DEFAULT_WRAPPER);
    const card = stageCard(def);
    const amountText = formatXec(made.sats, lang);
    // What the made gift's wrapper is, costs and is called is read from its id on the shelf, never from its scene: the
    // stamp names the wrapper the gift was made in, at that wrapper's price. An id not on the shelf is free.
    const shelf = shelfById(made.wrapper);
    // A wrapper with a price is paid for inside the transaction that funds the gift (a stamp, `core/stamp.ts`).
    const offer = shelf ? offerOf({ id: shelf.id }) : ({ kind: 'free' } as const);
    const stamped = (sats: bigint): FundLinks =>
        offer.kind === 'paid' && shelf ? stampedFundLinks({ place, sats, wrapper: shelf.id, offer }) : fundLinks(place, sats);
    // A giver who owns the wrapper (its licence token is in their wallet) funds with the plain link and pays nothing more.
    const canOwn = offer.kind === 'paid' && licenceOf(offer) !== null;
    let owns = false;
    const links = (sats: bigint): FundLinks => (owns ? fundLinks(place, sats) : stamped(sats));

    // A timed gift is funded only while its time is still far enough away, by a clock the giver did not set: held
    // against it again at every press (`timedFund.ts`). A gift with no time has no such gate.
    let fundedOk = false;
    const fundBtns: HTMLButtonElement[] = [];
    // The same gate holds everything that asks for a payment into the gift or hands out its address: the token
    // controls, the wrapper paid for later, the address copied from the amount block. Its warning stays in view
    // for as long as anything is still due: the XEC, or a token the giver said would come.
    const tokenDueNow = (): boolean => (made.tokenOnly === true || made.withToken === true) && !tokenIn;
    const gate = place.opensAt !== undefined ? timedFunding(place.opensAt, { funded: () => fundedOk && !tokenDueNow(), onChange: () => syncFund() }) : null;
    const canFund = (): boolean => made.saved && (gate === null || gate.ok());
    /** Too late, or the time cannot be checked: nothing more goes into a timed gift. Never so for a gift with no time. */
    const held = (): boolean => gate !== null && !gate.ok();
    const refEl = copyRef(place.address, shortId(place.address));
    function syncFund(): void {
        fundBtns.forEach(b => (b.disabled = !canFund()));
        if (gate !== null) {
            for (const b of [tokQrBtn, tokOpen, tokOpenApp, tokCopy, stampLater, stampLaterApp, ...refEl.querySelectorAll('button')]) b.disabled = held();
            // A token QR on screen is the gift's address: put away with the rest.
            if (held() && tokQrOpen) {
                tokQrOpen = false;
                paintTokQr();
            }
        }
        // A request already on screen is put away with the buttons.
        if (gate !== null && !gate.ok() && !fundedOk && qrOpen) {
            qrOpen = false;
            qrBtn.setAttribute('aria-expanded', 'false');
            clear(qrHost);
        }
    }

    // Step 2 controls
    const fundHint = h('p', { class: 'btn-reason' }, t('created.step2.locked'));
    const fundBtn = (label: string, pick: 'web' | 'app') =>
        h(
            'button',
            {
                type: 'button',
                class: 'btn btn-primary',
                disabled: !canFund(),
                onclick: () => {
                    if (!canFund()) return;
                    // Synchronous: iOS blocks window.open after an await.
                    const l = links(made.sats);
                    openOut(pick === 'app' ? appRoad(l) : l.web);
                },
            },
            label,
        );
    const webBtn = fundBtn(t('created.fund.web'), 'web');
    const appBtn = fundBtn(t('created.fund.app'), 'app');
    appBtn.setAttribute('class', 'btn btn-secondary btn-small');
    const qrHost = h('div', { class: 'qr-host' });
    let qrOpen = false;
    const qrBtn = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            disabled: !canFund(),
            'aria-expanded': 'false',
            onclick: () => {
                if (!canFund()) return;
                qrOpen = !qrOpen;
                qrBtn.setAttribute('aria-expanded', String(qrOpen));
                clear(qrHost);
                if (qrOpen) qrHost.append(qrPanel({ text: links(made.sats).bip21, title: t('created.fund.qr.title') }));
                // Someone who pays by QR sends the token by QR too: the token step shows its own from now on.
                if (qrOpen && !tokQrOpen) {
                    tokQrOpen = true;
                    paintTokQr();
                }
                // And the token step is not left behind a press for them.
                if (qrOpen) showTok();
            },
        },
        t('created.fund.qr'),
    );
    fundBtns.push(webBtn, appBtn, qrBtn);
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
                    if (canFund()) demo.chain.fund(place.address, made.sats);
                },
            },
            t('created.fund.demo'),
        );
        fundBtns.push(demoBtn);
    }
    // Closing or reloading the tab erases this page's copy of the link, and the link is the only key to the gift.
    // So the browser is asked to check with the person before the tab goes: from the moment the gift is made until
    // it is funded AND its link was saved once more after that (a copy made before funding may have been replaced
    // on the clipboard on the way to the wallet). Once the person starts over, the gift is no longer this page's.
    let keptSinceFunded = false;
    const onLeave = (e: BeforeUnloadEvent): void => {
        if (getMade() !== made || (fundedOk && keptSinceFunded)) return;
        e.preventDefault();
        // Older browsers ask only when this is set.
        e.returnValue = '';
    };
    window.addEventListener('beforeunload', onLeave);
    // What reloading costs matters once there is something to press: said with the funding controls, when they open.
    const keepOpen = h('p', { class: 'warning', hidden: !made.saved }, t('created.keepopen'));
    const unlock = () => {
        keepOpen.hidden = false;
        markSaved();
        if (fundedOk) keptSinceFunded = true;
        syncFund();
        fundHint.hidden = true;
    };

    // Status
    const statusText = h('span', null, t('created.status.waiting'));
    const title = h('h1', null, t('created.title.empty'));
    const startText = h('span', null, t('created.startover'));
    const status = h('p', { class: 'status status--waiting', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), statusText);
    // Built only once funded: until then there is nothing here to press.
    const afterFunded = h('div', { class: 'stack after-funded', hidden: true });
    // Step 3, the last: send the link. Not there until the gift is ready; then it is where the giver is looking.
    let firstPaint = true;
    const sendStep = stepRow(3, t('home.how.3.t'), afterFunded);
    sendStep.hidden = true;
    sendStep.classList.add('step--send');
    // A token gift is not ready when its XEC is in: the token has to arrive too.
    const tokenOnly = made.tokenOnly === true;
    const tokenNext = h('p', { class: 'strong', hidden: true }, t('created.tokenonly.next'));
    let tokenIn = false;
    let taken = false;
    // A gift the giver said would carry a token: reminded, not held back, until the token is seen in the package.
    const withToken = made.withToken === true && !tokenOnly;
    const tokenDue = h('p', { class: 'strong', hidden: true }, t('created.withtoken.next'));
    let shownSend = false;
    const paintReady = (): void => {
        const ready = fundedOk && (!tokenOnly || tokenIn);
        tokenDue.hidden = !(ready && withToken && !tokenIn);
        sendStep.hidden = !ready;
        // The step appears where the giver is when the money arrives: brought into view once.
        if (ready && !shownSend) {
            shownSend = true;
            if (!firstPaint) sendStep.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
        }
        firstPaint = false;
        // The title says the gift is ready only once all of it is in the package: until then it is a link to a
        // package that is not full. A gift that is gone says so. The way out is named for what comes next only when
        // nothing is left to do here.
        title.textContent = t(taken ? 'pkg.taken' : ready ? 'created.title' : 'created.title.empty');
        startText.textContent = t(taken || ready ? 'created.startover.next' : 'created.startover');
        afterFunded.hidden = !(fundedOk && (!tokenOnly || tokenIn));
        tokenNext.hidden = !(fundedOk && tokenOnly && !tokenIn);
    };

    /**
     * The token the status sentence names beside the XEC ("12.5 CAFE"), or null: then the sentence says XEC only.
     * Set only from what the token step has already read (one kind of token, the giver's own, its decimals known);
     * kept across repaints until the next read says otherwise, so the sentence does not flicker on every poll.
     */
    let statusTok: string | null = null;
    /**
     * The coins `statusTok` was read from (every outpoint, not their finality). Any coin that comes or goes can
     * change what the token is or whose it is: the name is dropped until the next read.
     */
    let statusTokCoins = '';
    const coinsSig = (s: PackageState): string => s.coins.map(c => `${c.txid}:${c.outIdx}`).join(',');
    /** One of the "what is in the package" sentences, with the token added when one is known. */
    const holdsText = (key: 'created.status.holds' | 'created.status.more' | 'created.status.partial', got: string): string =>
        statusTok === null ? t(key, { got, want: amountText }) : t(`${key}.tok`, { got, want: amountText, tok: statusTok });
    function statusOf(s: PackageState | null): { msg: string; done: boolean; tone: 'waiting' | 'unfinal' | 'ok' | 'bad' } {
        let msg = t('created.status.waiting');
        let done = false;
        let tone: 'waiting' | 'unfinal' | 'ok' | 'bad' = 'waiting';
        if (s === null) {
            msg = t('created.status.error');
            tone = 'bad';
        } else if (s.kind === 'taken') {
            msg = t('created.status.taken');
            tone = 'bad';
        } else if (s.kind === 'funded') {
            if (!s.allFinal) {
                msg = t('created.status.unfinal');
                tone = 'unfinal';
            } else if (s.xecSats < made!.sats) {
                // Less than was meant: not "Funded ✓", and no "send the link now". (More is fine: a wrapper paid for later adds a little.)
                msg = holdsText('created.status.partial', formatXec(s.xecSats, lang));
                tone = 'unfinal';
            } else {
                msg = t('created.status.funded');
                // What is in the package now, all of it. More than was meant (funded again, or topped up while nobody
                // has taken it): the giver is also told that whoever opens the gift takes all of it.
                msg += ' ' + holdsText(s.xecSats > made!.sats ? 'created.status.more' : 'created.status.holds', formatXec(s.xecSats, lang));
                done = true;
                tone = 'ok';
            }
            if (!s.allFinal && s.xecSats < made!.sats) msg += ' ' + holdsText('created.status.partial', formatXec(s.xecSats, lang));
        }
        return { msg, done, tone };
    }

    function paint(s: PackageState | null): void {
        if (!(s !== null && s.kind === 'funded' && s.hasToken) || coinsSig(s) !== statusTokCoins) statusTok = null;
        const { msg, done, tone } = statusOf(s);
        statusText.textContent = msg;
        status.classList.toggle('status--ok', done);
        for (const k of ['waiting', 'unfinal', 'bad']) status.classList.toggle('status--' + k, tone === k);
        fundedOk = done;
        taken = s !== null && s.kind === 'taken';
        gate?.refresh();
        // Funded as meant: the gift is remembered, unless the giver switched that off. The one chance is spent
        // either way and is kept with the gift, not with this screen (a change of language builds the screen
        // again): a record the giver took back out, or a switch turned on later, never writes it behind their back.
        if (done && made!.autoSent !== true) {
            made!.autoSent = true;
            if (autoKeep()) {
                writeSent();
                paintRemembered();
            }
        }
        if (!(s !== null && s.kind === 'funded' && s.hasToken)) tokenIn = false;
        paintReady();
        paintHold(s, null);
        void paintStamp(s);
        tokenBox.hidden = !(s !== null && s.kind === 'funded');
        void paintToken(s);
        if (done && !afterFunded.firstChild) afterFunded.append(tokenDue, h('p', { class: 'strong' }, t('created.funded.send')), linkButtons({ link: made!.link, onSaved: unlock, primary: true }));
    }

    // A token or an NFT beside the XEC. Offered only once the gift holds XEC (a token cannot pay its own
    // way home) and, like every funding control, only after the link was saved.
    const tokId = h('input', { id: 'f-tok-id', class: 'input mono', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'f-tok-msg' });
    const tokQty = h('input', { id: 'f-tok-qty', class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-describedby': 'f-tok-msg' });
    const tokMsg = h('p', { id: 'f-tok-msg', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const tokSeen = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    // What the token id names, read from the chain as soon as the id is whole. A stranger's text: `setUserText`.
    const tokName = h('p', { class: 'token-found', role: 'status', 'aria-live': 'polite', hidden: true });
    /** What the chain said about the typed id: undefined = not known (yet), null = no such token. */
    let tokMeta: TokenMeta | null | undefined;
    let metaSeq = 0;
    const tokIdValue = (): string | null => {
        const id = tokId.value.trim().toLowerCase();
        return /^[0-9a-f]{64}$/.test(id) ? id : null;
    };
    /** The link that sends this token, or null while the id or the quantity is not one. */
    const tokLinks = (): FundLinks | null => {
        const id = tokIdValue();
        // Not for an id the chain does not know, nor for more decimals than the token has: Cashtab would refuse both.
        if (id === null || tokMeta === null) return null;
        const qty = tokQty.value.trim();
        if (tokMeta !== undefined && (qty.split('.')[1] ?? '').length > tokMeta.decimals) return null;
        try {
            // Nothing but a token id and a plain number ever reaches the link (`tokenFundLinks`).
            return tokenFundLinks({ place, tokenId: id, qty: tokQty.value.trim() });
        } catch {
            return null;
        }
    };
    async function lookupToken(): Promise<void> {
        const mine = ++metaSeq;
        const id = tokIdValue();
        tokMeta = undefined;
        tokName.hidden = true;
        clear(tokName);
        if (id === null) return;
        let meta: TokenMeta | null | undefined;
        try {
            meta = await ctx.chain.tokenMeta?.(id);
        } catch {
            meta = undefined;
        }
        if (disposed || mine !== metaSeq) return;
        tokMeta = meta;
        tokName.hidden = false;
        if (meta === undefined) {
            tokName.textContent = t('created.tok.unread');
        } else if (meta === null) {
            tokName.textContent = t('created.tok.notfound');
        } else {
            const ticker = h('span', { class: 'token-ticker' });
            setUserText(ticker, cutTokenText(meta.ticker));
            const name = h('span', { class: 'token-name' });
            setUserText(name, cutTokenText(meta.name));
            tokName.append(tokenIcon(id) ?? '', ticker, ' ', name, h('span', { class: 'note' }, tokenIdRef(id, ' · ')));
        }
    }
    // The QR of the token step: always the package address alone. A QR that also carries the token id and the
    // quantity is too dense to scan well; that send is what the button opens instead. Shown from the start for
    // someone who paid by QR; otherwise behind its own button.
    const tokQrHost = h('div', { class: 'qr-host' });
    let tokQrOpen = false;
    function paintTokQr(): void {
        tokQrBtn.setAttribute('aria-expanded', String(tokQrOpen));
        clear(tokQrHost);
        if (!tokQrOpen || !made!.saved) return;
        tokQrHost.append(qrPanel({ text: place.address, title: t('created.tok.qr.addr') }));
    }
    const tokQrBtn = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            'aria-expanded': 'false',
            onclick: () => {
                if (!made.saved || held()) return;
                tokQrOpen = !tokQrOpen;
                paintTokQr();
            },
        },
        t('created.tok.qr'),
    );
    tokId.addEventListener('input', () => {
        tokMsg.textContent = '';
        void lookupToken();
    });
    tokQty.addEventListener('input', () => {
        tokMsg.textContent = '';
    });
    const tokOpen = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary',
            onclick: () => {
                if (held()) return;
                if (!made.saved) return;
                tokMsg.textContent = '';
                const send = tokLinks();
                if (send === null) {
                    tokMsg.textContent = t('created.tok.bad');
                    tokMsg.classList.add('field-msg--bad');
                    return;
                }
                openOut(send.web);
            },
        },
        t('created.tok.open'),
    );
    // The same request for the Cashtab app, as the gift's own funding offers it.
    const tokOpenApp = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            onclick: () => {
                if (held()) return;
                if (!made.saved) return;
                tokMsg.textContent = '';
                const send = tokLinks();
                if (send === null) {
                    tokMsg.textContent = t('created.tok.bad');
                    tokMsg.classList.add('field-msg--bad');
                    return;
                }
                openOut(appRoad(send));
            },
        },
        t('created.fund.app'),
    );
    const tokCopy = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            onclick: () => {
                if (held()) return;
                if (!made.saved) return;
                void navigator.clipboard?.writeText(place.address).then(
                    () => {
                        tokCopy.textContent = t('created.tok.copied');
                    },
                    () => {},
                );
            },
        },
        t('created.tok.copy'),
    );
    // A gift meant to carry a token shows this step whole. For an ordinary gift it is an extra, behind one line.
    const tokMain = made.tokenOnly === true || made.withToken === true;
    const tokParts = [
        h('p', null, t('created.tok.body')),
        // A token sent into a timed gift waits for the same time.
        place.opensAt !== undefined ? h('p', { class: 'note' }, t('created.timed.token')) : null,
        h('ul', { class: 'token-ways' }, h('li', null, t('created.tok.how1')), h('li', null, t('created.tok.how2'))),
        // A giver who paid the recipient's fee is told that a token makes that fee bigger.
        made.feeCovered !== undefined && made.feeCovered < takeFeeEstimate(true, made.place.opensAt !== undefined) ? h('p', { class: 'note' }, t('created.tok.feenote', { fee: formatXec(takeFeeEstimate(true, made.place.opensAt !== undefined), lang) })) : null,
        // The fields first, the QR right under them: what is typed changes the QR in view.
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'f-tok-id' }, t('created.tok.id')), tokId, tokName),
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'f-tok-qty' }, t('created.tok.qty')), tokQty, tokMsg),
        tokQrHost,
        tokOpen,
        tokOpenApp,
        h('div', { class: 'btn-row btn-row--equal' }, tokCopy, tokQrBtn),
        tokSeen,
    ];
    const tokFold = tokMain ? null : fold(t('created.tok.title'), { id: 'created.tok:' + place.address }, ...tokParts);
    // `hidden` stays on the box itself, folded or not: nothing of the step shows before the gift holds XEC.
    const tokenBox = tokFold
        ? h('div', { class: 'token-box fold-box', hidden: true }, tokFold)
        : h('div', { class: 'stack token-box', hidden: true }, h('p', { class: 'label' }, t('created.tok.title.main')), ...tokParts);
    /** The folded token step opens itself when it has something to say. */
    function showTok(): void {
        if (tokFold) openFold(tokFold);
    }
    let seenSaid = '';
    /** What was seen of a token. Never said behind a closed fold: a new word opens it. */
    function saySeen(text: string): void {
        tokSeen.textContent = text;
        if (text !== '' && text !== seenSaid) showTok();
        seenSaid = text;
    }

    // What the package holds, always in view: the bar stays at the top of the capsule while the rest scrolls.
    const hold = h('div', { class: 'hold' });
    type Held = { tk: GiftToken; meta: TokenMeta | null };
    let lastState: PackageState | null = null;
    /** `held`: null while the tokens are being read, 'unread' when they could not be. */
    function paintHold(s: PackageState | null, held: readonly Held[] | null | 'unread'): void {
        lastState = s;
        clear(hold);
        hold.removeAttribute('data-many');
        hold.append(h('span', { class: 'label hold-label' }, t('created.hold.label')));
        const chip = (final: boolean, ...kids: (Node | string)[]): HTMLElement =>
            h('span', { class: 'hold-chip' + (final ? ' hold-chip--ok' : ' hold-chip--wait') }, ...kids, h('span', { class: 'hold-mark' }, final ? ' ✓' : ' · ' + t('created.hold.wait')));
        if (s === null || s.kind !== 'funded') {
            hold.append(h('span', { class: 'hold-chip hold-chip--none' }, t(s !== null && s.kind === 'taken' ? 'created.hold.taken' : 'created.hold.empty')));
            return;
        }
        hold.append(chip(s.allFinal, `${formatXec(s.xecSats, lang)} XEC`));
        if (held === null || held === 'unread') {
            if (s.hasToken) hold.append(h('span', { class: 'hold-chip hold-chip--wait' }, t('created.hold.token') + (held === null ? ' …' : '')));
            return;
        }
        for (const { tk, meta } of held.slice(0, 2)) {
            const what = t(tk.kind === 'nft' ? 'created.hold.nft' : 'created.hold.token');
            // An amount is said only when the token's decimals are known: atoms alone can be off by a million.
            if (meta === null) hold.append(chip(tk.final, what));
            else if (tk.origin === 'giver' && meta.ticker.trim() !== '') {
                const ticker = h('span', null);
                setUserText(ticker, cutTokenText(meta.ticker, 12));
                hold.append(chip(tk.final, formatAtoms(tk.atoms, meta.decimals, lang) + ' ', ticker));
            } else hold.append(chip(tk.final, `${formatAtoms(tk.atoms, meta.decimals, lang)} ${what}`));
        }
        if (held.length > 2) hold.append(h('span', { class: 'hold-chip' }, `+${held.length - 2}`));
        hold.toggleAttribute('data-many', hold.querySelectorAll('.hold-chip').length > 1);
    }
    /**
     * The status sentence names the token only when the page is sure of it: one kind, the giver's own, its
     * decimals known (as the holding bar does). Origin unknown, two kinds, or a token not read: XEC only.
     */
    function sayStatusTok(s: PackageState, one: Held | null): void {
        let tok: string | null = null;
        if (one !== null && one.tk.origin === 'giver' && one.meta !== null) {
            const { tk, meta } = one;
            // Chain text: cleaned and cut exactly as the holding bar does, and only ever set as textContent.
            // A token with no ticker is not named in the sentence ("12.5 token" reads badly): the bar still shows it.
            const ticker = cleanUserText(cutTokenText(meta.ticker, 12));
            if (ticker !== '') tok = `${formatAtoms(tk.atoms, meta.decimals, lang)} ${ticker}`;
        }
        statusTok = tok;
        statusTokCoins = coinsSig(s);
        if (lastState === s) statusText.textContent = statusOf(s).msg;
    }
    let tokSeq = 0;
    async function paintToken(s: PackageState | null): Promise<void> {
        const mine = ++tokSeq;
        if (!s || s.kind !== 'funded' || !s.hasToken) {
            saySeen('');
            return;
        }
        // Only the giver's own tokens are asked about, and few of them: strangers' tokens cost no lookups.
        const names = async (found: readonly GiftToken[]): Promise<Held[]> => {
            let asked = 0;
            return Promise.all(
                found.map(async tk => {
                    if (tk.origin !== 'giver' || asked >= 3) return { tk, meta: null };
                    asked++;
                    try {
                        return { tk, meta: (await ctx.chain.tokenMeta?.(tk.tokenId)) ?? null };
                    } catch {
                        return { tk, meta: null };
                    }
                }),
            );
        };
        let found: Awaited<ReturnType<typeof giftTokens>>;
        try {
            found = await giftTokens({ chain: ctx.chain, coins: s.coins, place });
        } catch {
            if (!disposed && mine === tokSeq) {
                saySeen('');
                if (lastState === s) paintHold(s, 'unread');
                sayStatusTok(s, null);
            }
            return;
        }
        if (disposed || mine !== tokSeq) return;
        const held = await names(found);
        if (disposed || mine !== tokSeq) return;
        if (lastState === s) paintHold(s, held);
        sayStatusTok(s, held.length === 1 ? held[0]! : null);
        tokenIn = found.length > 0;
        paintReady();
        gate?.refresh();
        saySeen(found.length === 0 ? '' : found.length > 1 ? t('created.tok.two') : t(found[0]!.origin === 'giver' ? 'created.tok.seen' : 'created.tok.seen.other'));
    }

    // The wrapper's stamp, read back from the chain once the gift is funded: paid, or not seen (then the default
    // wrapper will be shown, and the wrapper can still be paid for with one more small transaction).
    const stampText = h('span', null, '');
    const stampLater = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            hidden: true,
            onclick: () => {
                if (held()) return;
                if (made.saved) openOut(stamped(DUST_SATS).web);
            },
        },
        t('created.stamp.later'),
    );
    // The same payment through the Cashtab app.
    const stampLaterApp = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            hidden: true,
            onclick: () => {
                if (held()) return;
                if (made.saved) openOut(appRoad(stamped(DUST_SATS)));
            },
        },
        t('created.fund.app'),
    );
    const way = (mine: boolean, label: string): HTMLButtonElement => {
        const b = h(
            'button',
            {
                type: 'button',
                class: 'btn btn-secondary btn-small way',
                'aria-pressed': String(owns === mine),
                onclick: () => {
                    owns = mine;
                    for (const x of ways) x.setAttribute('aria-pressed', String(x === b));
                    ownNote.hidden = !owns;
                    if (totalLine) totalLine.hidden = owns;
                    // A QR already on screen would still carry the other link.
                    if (qrOpen) qrBtn.click();
                },
            },
            label,
        );
        return b;
    };
    const ways: HTMLButtonElement[] = [];
    const ownNote = h('p', { class: 'note', hidden: true }, t('created.own.note'));
    // What the wallet will really be asked for: the gift and the wrapper's price leave it together, so the
    // sum is said, with its two parts. Not shown for a free wrapper, or when the giver's wallet owns this one.
    const totalLine =
        offer.kind === 'paid' && made
            ? h('p', { class: 'fund-total' }, t('created.step2.total', { total: formatXec(made.sats + offer.sats, lang), amount: formatXec(made.sats, lang), price: formatXec(offer.sats, lang) }))
            : null;
    let waysRow: HTMLElement | null = null;
    if (canOwn && offer.kind === 'paid') {
        ways.push(way(false, t('created.own.pay', { price: formatXec(offer.sats, lang) })), way(true, t('created.own.mine')));
        const buyAt = offer.licence?.buyAt;
        const buy =
            typeof buyAt === 'string' && /^https:\/\//.test(buyAt)
                ? h('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: () => openOut(buyAt) }, t('created.own.buy'))
                : null;
        waysRow = h('div', { class: 'stack ways' }, h('div', { class: 'btn-row btn-row--equal' }, ...ways), ownNote, buy);
    }
    const stampBox =
        offer.kind === 'paid' && shelf
            ? h(
                  'div',
                  { class: 'stamp-box' },
                  h('p', { class: 'label' }, t('created.stamp.label')),
                  h('p', null, t('created.stamp.price', { name: inLang(shelf.name, lang), price: formatXec(offer.sats, lang), credit: shelf.credit ?? DEFAULT_CREDIT })),
                  h('p', { class: 'note' }, t('created.stamp.wallets')),
                  waysRow,
                  h('p', { class: 'status stamp-status', role: 'status', 'aria-live': 'polite' }, stampText),
                  stampLater,
                  stampLaterApp,
              )
            : null;
    let stampSeq = 0;
    async function paintStamp(s: PackageState | null): Promise<void> {
        if (offer.kind !== 'paid' || !shelf) return;
        const mine = ++stampSeq;
        if (!s || s.kind !== 'funded') {
            stampText.textContent = '';
            stampLater.hidden = true;
            stampLaterApp.hidden = true;
            return;
        }
        const e = await entitlement({ chain: ctx.chain, coins: s.coins, wrapper: shelf.id, place, offer });
        if (disposed || mine !== stampSeq) return;
        stampText.textContent = e === 'paid' ? t('created.stamp.paid') : e === 'owned' ? t('created.stamp.owned') : e === 'unpaid' ? t(owns ? 'created.stamp.notowned' : 'created.stamp.unpaid') : '';
        stampLater.hidden = e !== 'unpaid';
        stampLaterApp.hidden = stampLater.hidden;
    }

    let disposed = false;
    let seq = 0;
    let paintedSig: string | null = null;
    const refresh = () => {
        const mine = ++seq;
        ctx.chain.read(place.address).then(
            s => {
                if (disposed || mine !== seq) return;
                // The same package as last time (a follow-up read, most often): nothing to repaint or look up again.
                const sig = `${s.kind}|${s.xecSats}|${s.allFinal}|${s.coins.map(c => `${c.txid}:${c.outIdx}:${c.final ? 1 : 0}`).join(',')}`;
                if (sig === paintedSig) return;
                paintedSig = sig;
                paint(s);
            },
            () => {
                // One read that failed says nothing new about a package already read: what is on screen stays.
                if (!disposed && mine === seq && paintedSig === null) paint(null);
            },
        );
    };
    let unwatch: () => void = () => {};
    try {
        unwatch = ctx.chain.watch(place.address, refresh);
    } catch {
        /* the status then updates only on the first read */
    }
    refresh();

    const startOver = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-quiet',
            onclick: () => {
                // The link is the only key to this gift. Unless it was saved, leaving erases it: ask, funded or not.
                // And always ask: the button sits under the funding controls and is easy to press by mistake.
                const funded = status.classList.contains('status--ok');
                if (!made.saved) {
                    if (!window.confirm(t('created.startover.unsaved'))) return;
                } else if (!window.confirm(t(funded ? 'created.startover.funded' : 'created.startover.confirm'))) return;
                clearMade();
                ctx.nav.toCreate();
            },
        },
        startText,
    );

    // Remembering a gift: where its package is, never its link. Written once the gift is seen funded, unless the
    // giver switched that off. Whether it is there is said inside the fold only, with the way to take it back out
    // and the reminder that a remembered gift is not a saved link (the screen's own warnings about the link, in
    // steps 1 and 2, stay in view).
    const remembered = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const writeSent = (): boolean =>
        rememberSent({
            address: place.address,
            // A timed gift's record keeps its time, so that the list can say why it is not taken yet.
            ...(place.opensAt !== undefined ? { opensAt: place.opensAt } : {}),
            at: Date.now(),
            wrapper: made.wrapper,
            ...(dressOf(made.recipe) !== undefined ? { dress: dressOf(made.recipe)! } : {}),
            sats: String(made.sats),
            ...(made.wish ? { wish: made.wish } : {}),
            ...(made.tokenOnly === true ? { tokenOnly: true } : {}),
            ...(made.name !== undefined ? { name: made.name } : {}),
        });
    const remember = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            onclick: () => {
                const ok = writeSent();
                paintRemembered();
                if (!ok) remembered.textContent = t('kept.save.fail');
                if (!forget.hidden) forget.focus();
            },
        },
        t('sent.remember'),
    );
    const forget = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            onclick: () => {
                forgetSent(place.address);
                paintRemembered();
                if (!isSentRemembered(place.address)) remembered.textContent = t('keep.undone');
                if (!remember.hidden) remember.focus();
            },
        },
        t('keep.undo'),
    );
    function paintRemembered(): void {
        const has = isSentRemembered(place.address);
        remembered.textContent = has ? t('sent.remembered') : '';
        remember.hidden = has;
        forget.hidden = !has;
    }
    paintRemembered();
    const autoBox = h('input', { type: 'checkbox', class: 'check-box', checked: autoKeep(), onchange: () => setAutoKeep(autoBox.checked) }) as HTMLInputElement;
    const rememberBox = h(
        'div',
        { class: 'keep-box fold-box' },
        fold(
            t('sent.title'),
            { id: 'created.remember:' + place.address },
            // First thing in the fold: a remembered gift is not a saved link.
            h('p', { class: 'strong' }, t('sent.nolink')),
            h('p', { class: 'note' }, t('sent.body')),
            remember,
            forget,
            remembered,
            h('label', { class: 'check' }, autoBox, h('span', null, t('keep.auto'))),
        ),
    );

    if (made.saved) unlock();
    paintHold(null, null);

    // A locked gift: the question, and where the answer must not travel.
    let riddleNote: HTMLElement | null = null;
    if (made.riddle !== undefined) {
        const q = h('blockquote', { class: 'riddle-q' });
        setUserText(q, made.riddle);
        riddleNote = h('div', { class: 'riddle-note' }, h('p', { class: 'label' }, t('created.riddle.label')), q, h('p', { class: 'warning' }, t('created.riddle.body')));
    }

    root.append(
        h(
            'section',
            { class: 'screen screen-created' },
            layout({
                kind: 'created',
                head: [title],
                plate: plate(card, def, { tag: t('created.preview') }),
                body: [
                    hold,
                    // The giver's own gift: a press on its reference copies where it is.
                    amountBlock({ text: amountText, label: t('gift.amount.label'), address: place.address, refLabel: t('gift.ref.label'), size: 'small', ref: refEl }),
                    gate?.note,
                    // The state of the package, near the top: once funded, what to do next is in view without scrolling.
                    h('div', { class: 'state-block' }, h('div', { class: 'status-wrap' }, h('p', { class: 'label' }, t('created.status.label')), status), tokenNext),
                    stepRow(1, t('created.step1.title'), h('p', null, t('created.step1.body')), linkBox({ link: made.link, onSaved: unlock, primary: !made.saved }), riddleNote),
                    stepRow(
                        2,
                        t('created.step2.title'),
                        h(
                            'p',
                            null,
                            tokenOnly
                                ? t('created.step2.tokenonly', { amount: amountText })
                                : made.feeCovered !== undefined
                                  ? t('created.step2.body.fee', { amount: amountText, gift: formatXec(made.sats - made.feeCovered, lang), fee: formatXec(made.feeCovered, lang) })
                                  : t('created.step2.body', { amount: amountText }),
                        ),
                        totalLine,
                        // A money-loss condition: said before the buttons, as a warning.
                        keepOpen,
                        gate?.warn,
                        h(
                            'div',
                            { class: 'fund' },
                            webBtn,
                            fundHint,
                            h('div', { class: 'btn-row btn-row--equal' }, appBtn, qrBtn),
                            demoBtn,
                        ),
                        qrHost,
                        stampBox,
                        tokenBox,
                        recoveryFold(),
                    ),
                    sendStep,
                    rememberBox,
                    h('div', { class: 'startover' }, startOver),
                ],
            }),
        ),
    );
    return () => {
        disposed = true;
        window.removeEventListener('beforeunload', onLeave);
        gate?.stop();
        unwatch();
        card.destroy();
    };
}
