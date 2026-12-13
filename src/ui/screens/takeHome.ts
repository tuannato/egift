import { buildGiftSweep, buildSweep, formatXec, holdings, isValidDestination, plainPlace, signedHere, takeHome } from '../../core';
import type { Chain, OutPointRef, PackageKey, PackageState, Place, SweepErrorCode, ChainErrorCode, TakeResult } from '../../core';
import { clear, h, openOut } from '../dom';
import { explorerButton } from '../explorer';
import { fold } from '../layout';
import { track } from '../busy';
import { getLang, t } from '../../i18n';
import { amountBlock, shortDest } from '../amount';
import { stopwatch, tick } from '../stopwatch';
import { cue } from '../sound';
import { forgetDest, keepsDest, rememberDest, savedDest, setKeepsDest } from '../dest';

export const CASHTAB_URL = 'https://cashtab.com';

/** A plain sentence for each reason a take can fail. */
export function errorText(code: SweepErrorCode | ChainErrorCode): string {
    switch (code) {
        case 'dust':
            return t('take.err.dust');
        case 'token':
            return t('take.err.token');
        case 'offline':
            return t('take.err.offline');
        case 'rejected':
            return t('take.err.rejected');
        case 'nothing':
            return t('take.err.nothing');
        case 'bad-address':
            return t('take.err.bad-address');
        case 'conflict':
            return t('take.lost');
        case 'disagree':
            return t('take.err.disagree');
        case 'early':
            // A timed gift the network does not let go yet: never an error to be alarmed by, never "lost".
            return t('take.err.early');
        default:
            return t('take.err.generic');
    }
}

/** What would arrive and what the fee is, read from a sweep that is never broadcast. `place`: where the gift is, as for the take itself. */
export function previewSweep(key: PackageKey, place: Place, state: PackageState, to: string, tokenId: string | null = null): { sentSats: bigint; feeSats: bigint; tokenLeft?: boolean; fused?: boolean } | { code: SweepErrorCode } {
    try {
        if (tokenId !== null) {
            try {
                const g = buildGiftSweep({ key, place, coins: state.coins, to, marker: null, tokenId });
                return { sentSats: g.sentSats, feeSats: g.feeSats, ...(g.token?.fused === true ? { fused: true } : {}) };
            } catch (e) {
                // The package cannot pay to move the token: the XEC goes alone, exactly as `takeHome` will do.
                if ((e as { code?: unknown }).code !== 'dust') throw e;
                const alone = buildSweep({ key, place, coins: state.coins, to, marker: null });
                return { sentSats: alone.sentSats, feeSats: alone.feeSats, tokenLeft: true };
            }
        }
        const s = buildSweep({ key, place, coins: state.coins, to, marker: null });
        return { sentSats: s.sentSats, feeSats: s.feeSats };
    } catch (e) {
        const code = (e as { code?: unknown }).code;
        const known: SweepErrorCode[] = ['nothing', 'dust', 'bad-address', 'token'];
        return { code: known.includes(code as SweepErrorCode) ? (code as SweepErrorCode) : 'nothing' };
    }
}

export interface TakeHomeOpts {
    chain: Chain;
    key: PackageKey;
    /** Where the gift is (`placeOf(link, key)`): what is read, swept and remembered goes by its address. */
    place: Place;
    state: PackageState;
    /** The token that goes home with the XEC, in the same transaction; null or absent: XEC only. */
    tokenId?: string | null;
    /** The other places of the same link (a timed gift's plain address, or the reverse; the other gifts of a link shared by several): never a destination. */
    avoid?: readonly string[];
    /** The link holds several gifts: an address in `avoid` other than the gift's own key's is said to be one of the link's (`take.addr.link`). */
    several?: boolean;
    /** True while a send is in flight or unsettled: the screen stops re-reading and hides the other actions. */
    onBusy(busy: boolean): void;
    /** The gift arrived and the network settled it. `left` > 0: coins remain for another round. `tokenLeft`: a token is still at the package. */
    /** `more`: the fee when it is the one that was shown, and the token that went home with the XEC. */
    onDone(sentSats: bigint, left: number, tokenLeft: boolean, more: { txid?: string; fee?: bigint; token?: { tokenId: string; atoms: bigint } }): void;
    /**
     * One of several gifts behind a link: a lost race is handed on here, and the panel says it is taking another gift
     * home to the same address (`switch.ts`). The panel stays busy until that ends. Absent: the plain "lost".
     */
    onLost?(lost: { readonly txid?: string; readonly spent?: readonly OutPointRef[] }, ask: { readonly to: string; readonly asked: string | null; readonly auto: boolean }): void;
    /** Every verdict that ends a take here (a lost race handed on to `onLost` is not one). */
    onSettled?(kind: TakeResult['kind']): void;
    /**
     * Take this gift home without a press of its own, once, to exactly this address and with exactly this token
     * (`asked`): the next gift of a lost race. Any doubt (the address is refused here, the token is not the one, a
     * token would stay behind, a token is there that nobody agreed to) sends nothing: `failed`, and the form stays.
     * `live`: the chain that asked is still the one running.
     */
    auto?: { readonly to: string; readonly asked: string | null; started(): void; failed(): void; live(): boolean };
    /** The gift on screen has just taken the place of another: the button waits a moment before it can be pressed. */
    hold?: boolean;
    /** A link of several gifts: the receivers' board's compact button, for the explorer button's line once it is done. */
    board?: () => HTMLElement | null;
}

type TakePhase = 'form' | 'working' | 'pending' | 'done' | 'lost' | 'error' | 'switching';

/**
 * A take-home in progress, kept in memory per package address so that a
 * re-render (a language switch, a chain update) re-attaches to it instead of
 * orphaning it. Never written to storage. Holds no secret: the address typed
 * and what happened.
 */
interface TakeSession {
    draft: string;
    sweptTo: string;
    /** The transaction that took the gift home, once it is final: public, shown as a way to the explorer. */
    txid?: string;
    /** Where the money really went, once it is done (memory only: the receivers' board marks that row "You"). */
    wentTo?: string;
    phase: TakePhase;
    t0: number;
    /** A node has accepted the transaction: the watch runs from then. */
    sent?: boolean;
    onSent?: () => void;
    /** A fresh press (true), or a "check again" of something already sent (false). */
    timed: boolean;
    sats?: bigint;
    /** The fee and the amount of the sweep last previewed, to say the fee again once it is done. */
    fee?: bigint;
    feeFor?: bigint;
    left: number;
    err?: string;
    /** The person chose to leave the token behind after it could not be moved. */
    xecOnly?: boolean;
    /** The token the press asked for (null: none), fixed at the press so a later "check again" asks for the very same thing. */
    asked?: string | null;
    /** Coins of the carried token that did not fit this round. */
    tokenRest?: number;
    /** The token went home too. */
    tokenHome?: boolean;
    /** The token stayed at the package. */
    tokenLeft?: boolean;
    /** The panel currently on screen, told when the answer arrives. `tell`: the answer is news, to be brought into view. */
    view?: { o: TakeHomeOpts; paint(tell?: boolean): void };
    /** This take was made without a press of its own (`TakeHomeOpts.auto`): done, it says it took another gift. */
    auto?: boolean;
    /** The automatic take was tried once (made, or refused): never again. */
    autoTried?: boolean;
    /** The automatic takes of a lost race ended here after this many tries. */
    tried?: number;
    /** The race ended with the gift gone to the very address entered here (`lostFor`: `mine`). */
    mine?: boolean;
    /** Not pressed before this moment (`performance.now()`): the gift on screen has just changed. */
    holdUntil?: number;
}

const takes = new Map<string, TakeSession>();

/** The reader picked another token (or none): an earlier "XEC only" choice no longer stands. */
export function resetTakeChoice(address: string): void {
    const s = takes.get(address);
    if (s && s.phase !== 'working' && s.phase !== 'pending' && s.phase !== 'switching') s.xecOnly = false;
}

/** For tests. */
export function forgetTakes(): void {
    takes.clear();
}

/** True while this package's take-home holds the screen (in flight, unsettled or finished). */
export function takeHolds(address: string): boolean {
    const s = takes.get(address);
    return !!s && (s.phase === 'working' || s.phase === 'pending' || s.phase === 'done' || s.phase === 'switching');
}

/**
 * This tab did something about this gift: a take was pressed (whatever came of it) or a sweep of it was signed. Such a
 * gift is never left for another one without a word when it turns out taken (`switch.ts`): it may be ours.
 */
export function pressedHere(address: string): boolean {
    const s = takes.get(address);
    return (s !== undefined && (s.phase !== 'form' || s.asked !== undefined)) || signedHere(address);
}

/** A lost race that is over: said as lost, after `tried` automatic takes when there were some. Nothing is sent. */
export function markLost(address: string, tried = 0, mine = false): void {
    const s = session(address);
    s.phase = 'lost';
    if (tried > 0) s.tried = tried;
    if (mine) s.mine = true;
}

/**
 * The gift at this address was taken home from this tab: where to and how much arrived. Null otherwise. Memory only,
 * for the receivers' board (the row of the reader's own wallet, and the gift just taken before the chain says so).
 */
export function takenHere(address: string): { readonly to: string; readonly sats: bigint } | null {
    const s = takes.get(address);
    return s?.phase === 'done' && s.wentTo !== undefined && s.wentTo !== '' ? { to: s.wentTo, sats: s.sats ?? 0n } : null;
}

/** Every address a gift was taken home to from this tab (memory only). */
export function homesHere(): string[] {
    return [...new Set([...takes.values()].flatMap(s => (s.phase === 'done' && s.wentTo ? [s.wentTo] : [])))];
}

/** The race here ended with the gift gone to the address entered here: not said as lost (it may be the person's own). */
export function wentToEntered(address: string): boolean {
    return takes.get(address)?.mine === true;
}

/** How many gifts the automatic takes of a lost race ending here tried, all told (0: none). */
export function lostTries(address: string): number {
    return takes.get(address)?.tried ?? 0;
}

/** What is typed in the address box of a gift. */
export function takeDraft(address: string): string {
    return takes.get(address)?.draft ?? '';
}

/** Another gift takes the place of one on screen: what was typed comes along (only that: no choice, no press). */
export function giveDraft(address: string, draft: string): void {
    const s = session(address);
    if (s.phase === 'form' && s.draft.trim() === '') s.draft = draft;
}

/** This tab pressed take-home for this package, and another transaction won. Memory only: a reload does not know. */
export function takeLost(address: string): boolean {
    return takes.get(address)?.phase === 'lost';
}

function session(address: string): TakeSession {
    let s = takes.get(address);
    if (!s) {
        s = { draft: '', sweptTo: '', phase: 'form', t0: 0, timed: false, left: 0 };
        takes.set(address, s);
    }
    return s;
}

/** One round: `takeHome` with the same arguments every time. Core resolves an earlier sweep first and never signs a second. */
function run(s: TakeSession, o: TakeHomeOpts, timed: boolean): void {
    s.phase = 'working';
    s.t0 = performance.now();
    s.sent = false;
    s.timed = timed;
    s.err = undefined;
    s.view?.o.onBusy(true);
    s.view?.paint();
    const wanted = s.asked ?? null;
    const settle = (r: TakeResult) => {
        const cur = s.view?.o ?? o;
        if (r.kind === 'done') {
            s.phase = 'done';
            s.sats = r.sentSats;
            s.left = r.leftCoins ?? 0;
            s.tokenHome = r.token !== undefined;
            s.tokenRest = r.token?.leftCoins ?? 0;
            // Left behind: by the dust rule, by the person's own choice, or because none was asked for.
            // Read from what was at the package when the panel was built, minus what this sweep carried.
            const had = holdings(o.state.coins);
            s.tokenLeft = r.tokenLeft === true || s.tokenRest > 0 || had.some(x => x.tokenId !== r.token?.tokenId);
            // The carried token is home: another round ("take the rest") is for XEC, or for its own leftovers.
            if (r.token !== undefined && s.tokenRest === 0) s.asked = null;
            // The address the money really went to (core says which: not always the one in the box now) is kept
            // for the next gift, unless the person switched that off.
            if (r.to !== undefined) rememberDest(r.to);
            s.wentTo = r.to ?? s.sweptTo;
            tick();
            cue.final();
            s.txid = r.txid;
            cur.onDone(r.sentSats, s.left, s.tokenLeft, {
                txid: r.txid,
                ...(s.fee !== undefined && s.feeFor === r.sentSats ? { fee: s.fee } : {}),
                ...(r.token !== undefined ? { token: { tokenId: r.token.tokenId, atoms: r.token.atoms } } : {}),
            });
        } else if (r.kind === 'pending') {
            s.phase = 'pending';
        } else if (r.kind === 'lost') {
            // One of several gifts: another may go to the same address. The panel stays busy and says so.
            if (cur.onLost) {
                s.phase = 'switching';
                s.view?.paint();
                cur.onLost(r, { to: s.sweptTo, asked: s.asked ?? null, auto: s.auto === true });
                return;
            }
            s.phase = 'lost';
            cur.onBusy(false);
        } else {
            s.phase = 'error';
            s.err = errorText(r.code);
            cur.onBusy(false);
        }
        s.view?.paint(true);
        cur.onSettled?.(r.kind);
    };
    // One function for the life of the session: "check again" is `takeHome` with the very same arguments.
    s.onSent ??= (): void => {
        s.t0 = performance.now();
        s.sent = true;
        s.view?.paint();
    };
    const onSent = s.onSent;
    // A take made without a press carries exactly what was agreed to, or nothing (`strictToken`); so does its "check again".
    track(takeHome({ chain: o.chain, key: o.key, place: o.place, to: s.sweptTo, marker: null, tokenId: wanted, onSent, ...(o.avoid ? { avoid: o.avoid } : {}), ...(s.auto === true ? { strictToken: true } : {}) })).then(settle, () =>
        settle({ kind: 'error', code: 'offline', message: '' }),
    );
}


export function takeHomePanel(o: TakeHomeOpts): HTMLElement {
    const lang = getLang();
    const s = session(o.place.address);
    /** The plain address of the gift's own key (a timed gift's other place): made only when an address of the link is typed. */
    const plainOf = (): string => {
        try {
            return plainPlace(o.key).address;
        } catch {
            return '';
        }
    };
    const input = h('input', {
        id: 'th-addr',
        class: 'input mono',
        type: 'text',
        autocapitalize: 'off',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'ecash:…',
        'aria-describedby': 'th-msg',
    });
    input.value = s.draft;
    const msg = h('p', { id: 'th-msg', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const confirm = h('p', { class: 'confirm', 'aria-live': 'polite' });
    const go = h('button', { type: 'button', class: 'btn btn-primary', disabled: true }, t('take.go'));
    // Why the button cannot be pressed yet, in one short line under it.
    const goWhy = h('p', { class: 'btn-reason' }, t('take.need.addr'));
    // The title can take the focus (not the tab order): the panel opens on it, so a screen reader starts here.
    const title = h('h2', { class: 'panel-title', tabindex: '-1' }, t('take.title'));
    const result = h('div', { class: 'result', role: 'status', 'aria-live': 'polite', tabindex: '-1' });
    const form = h('div', { class: 'stack' });

    /** The token this press would carry: the gift's, unless the person chose to leave it. */
    const wants = (): string | null => (s.xecOnly === true ? null : (o.tokenId ?? null));
    const tokenNote = h('p', { class: 'warning', hidden: wants() === null }, t('take.token.wallet'));
    // The way back from "XEC only": said and offered for as long as that choice stands.
    const withToken = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-quiet btn-small',
            hidden: !(s.xecOnly === true && (o.tokenId ?? null) !== null),
            onclick: () => {
                if (s.phase === 'working' || s.phase === 'pending') return;
                s.xecOnly = false;
                tokenNote.hidden = false;
                withToken.hidden = true;
                validate();
            },
        },
        t('take.withtoken'),
    );

    /** The preview of the take the button would make now: null while it cannot be pressed. */
    let preview: { sentSats: bigint; feeSats: bigint; tokenLeft?: boolean; fused?: boolean } | null = null;
    function validate(): void {
        preview = null;
        const to = input.value.trim();
        s.draft = input.value;
        // The kept address is offered only while the box is empty: it never replaces what the person typed.
        keptBox.hidden = kept === null || to !== '';
        go.disabled = true;
        goWhy.hidden = false;
        goWhy.textContent = to === '' ? t('take.need.addr') : t('take.need.fix');
        confirm.textContent = '';
        msg.textContent = '';
        msg.classList.remove('field-msg--bad');
        if (to === '') return;
        let ok = false;
        try {
            ok = isValidDestination(to);
        } catch {
            ok = false;
        }
        // One of the gift's own addresses: it would only move from one of its places to another. Another place of the
        // same link (another gift of a link shared by several): whoever has the link could take it from there.
        const spell = (a: string): string => (a.trim().toLowerCase().includes(':') ? a.trim().toLowerCase() : 'ecash:' + a.trim().toLowerCase());
        const at = ok ? [o.place.address, ...(o.avoid ?? [])].findIndex(a => spell(a) === spell(to)) : -1;
        const own = at === 0 || (at > 0 && (o.several !== true || spell(plainOf()) === spell(to)));
        if (at >= 0) ok = false;
        if (!ok) {
            msg.textContent = t(own ? 'take.addr.own' : at > 0 ? 'take.addr.link' : 'take.addr.bad');
            msg.classList.add('field-msg--bad');
            return;
        }
        const p = previewSweep(o.key, o.place, o.state, to, wants());
        if ('code' in p) {
            msg.textContent = errorText(p.code);
            msg.classList.add('field-msg--bad');
            return;
        }
        s.sweptTo = to;
        s.fee = p.feeSats;
        s.feeFor = p.sentSats;
        // Where it goes is said again beside what arrives: the start and the end of the address, enough to tell a
        // wrong paste from the right one at a glance.
        confirm.textContent =
            t('take.confirm.to', { to: shortDest(to) }) +
            ' ' +
            t('take.confirm', { amount: formatXec(p.sentSats, lang), fee: formatXec(p.feeSats, lang) }) +
            ' ' +
            // What happens to a token is always said before the press: it goes along, or it stays.
            (wants() !== null ? t(p.tokenLeft === true ? 'take.confirm.tokenleft' : p.fused === true ? 'take.confirm.fused' : 'take.confirm.token') : holdings(o.state.coins).length > 0 ? t('take.confirm.tokenstay') : '');
        preview = p;
        goWhy.hidden = true;
        // Another gift has just taken the place of the one on screen: a press meant for that one waits a moment.
        const wait = (s.holdUntil ?? 0) - performance.now();
        if (wait > 0) {
            setTimeout(() => s.view?.o === o && s.phase === 'form' && validate(), wait + 10);
            return;
        }
        go.disabled = false;
    }
    input.addEventListener('input', validate);

    const paste = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            onclick: () => {
                if (!navigator.clipboard?.readText) {
                    msg.textContent = t('take.paste.fail');
                    return;
                }
                navigator.clipboard.readText().then(
                    v => {
                        // An answer that comes after the press must not change where a sweep in flight is said to go.
                        if (s.phase !== 'form' && s.phase !== 'error') return;
                        input.value = v.trim();
                        validate();
                    },
                    () => {
                        msg.textContent = t('take.paste.fail');
                    },
                );
            },
        },
        t('take.paste'),
    );

    // An address kept from an earlier gift is shown (shortened, as every address is), never typed in by the page: the
    // person presses to use it, and the box then holds the whole of it.
    let kept = savedDest();
    const keptBox = h('div', { class: 'stack saved-dest', hidden: kept === null || s.draft.trim() !== '' });
    // What goes with keeping an address (what to check before using one, forgetting it, the switch) is folded
    // away under one line: the address and its button stay in view.
    const keptWarn = h('p', { class: 'strong', hidden: kept === null }, t('take.saved.warn'));
    const forget = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-quiet btn-small btn-back',
            hidden: kept === null,
            onclick: () => {
                forgetDest();
                kept = null;
                keptBox.hidden = true;
                keptWarn.hidden = true;
                forget.hidden = true;
                // The pressed button is gone: the focus goes on to the field, without scrolling the page under the finger.
                input.focus({ preventScroll: true });
            },
        },
        t('take.saved.forget'),
    );
    if (kept !== null) {
        const mine = kept;
        const use = h(
            'button',
            {
                type: 'button',
                class: 'btn btn-secondary btn-small',
                onclick: () => {
                    if (s.phase !== 'form' && s.phase !== 'error') return;
                    input.value = mine;
                    validate();
                    // This button's box is now hidden: the focus goes to "Paste" beside the field, which opens no
                    // keyboard. The confirm line under the field says where the gift goes, and is read out.
                    paste.focus({ preventScroll: true });
                },
            },
            t('take.saved.use'),
        );
        keptBox.append(h('p', null, t('take.saved.title')), h('p', { class: 'mono saved-dest-addr' }, shortDest(mine)), use);
    }
    const keepBox = h('input', {
        type: 'checkbox',
        class: 'check-box',
        checked: keepsDest(),
        onchange: () => {
            setKeepsDest(keepBox.checked);
            if (!keepBox.checked) {
                kept = null;
                keptBox.hidden = true;
                keptWarn.hidden = true;
                forget.hidden = true;
            }
        },
    }) as HTMLInputElement;
    const keptFold = fold(t('take.saved.sum'), { id: 'take-saved' }, keptWarn, h('label', { class: 'check' }, keepBox, h('span', null, t('take.save.auto'))), forget);

    go.addEventListener('click', () => {
        if (go.disabled || s.phase === 'working') return;
        s.asked = wants();
        run(s, o, true);
    });

    /**
     * The way to the explorer, and beside it on the same line the receivers' board of a link that holds several gifts
     * (`board`): it shares the line and never adds one, so the giver's words below stay where they were.
     */
    function doneOut(): HTMLElement | null {
        const out = s.txid !== undefined ? explorerButton('tx', s.txid, t('take.done.explorer')) : null;
        const rb = out === null ? null : (o.board?.() ?? null);
        return out === null || rb === null ? out : h('div', { class: 'done-out' }, out, h('span', { class: 'done-out-div', 'aria-hidden': 'true' }), rb);
    }
    function paint(tell = false): void {
        clear(result);
        // A take that failed says so where it can be seen: the screen was drawn again from its top, so the capsule
        // brings the message back into view and the focus goes to it.
        if (tell && s.phase === 'error')
            setTimeout(() => {
                if (!result.isConnected) return;
                result.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
                result.focus({ preventScroll: true });
            }, 0);
        const busy = s.phase === 'working';
        // "Take it home" is something to do: once it is done the heading would read as a task still open.
        title.hidden = s.phase === 'done';
        form.hidden = !(s.phase === 'form' || s.phase === 'error');
        input.disabled = busy;
        paste.disabled = busy;
        if (s.phase === 'working') {
            stopWatch?.cancel();
            stopWatch = null;
            // The watch counts the network's time only: it starts once a node has accepted the transaction.
            if (s.sent !== true) {
                result.append(h('div', { class: 'working' }, h('p', null, t(s.timed ? 'take.working' : 'take.checking'))));
                return;
            }
            const sw = stopwatch(s.t0);
            result.append(h('div', { class: 'working' }, h('p', null, t('take.settling')), sw.el));
            // The watch stops itself when the panel is repainted.
            stopWatch = sw;
            return;
        }
        stopWatch?.cancel();
        stopWatch = null;
        if (s.phase === 'done') {
            const rest = s.left > 0;
            result.append(
                h(
                    'div',
                    { class: 'done' },
                    // Not the gift that was pressed for: said first, with what arrived.
                    s.auto === true ? h('p', { class: 'strong', role: 'status' }, t('take.switched', { amount: formatXec(s.sats ?? 0n, lang) }) + (s.tokenHome === true ? ' ' + t('take.switched.tokensame') : '')) : null,
                    h('p', { class: 'done-head' }, h('span', { class: 'done-mark', 'aria-hidden': 'true' }, '✓'), h('span', { class: 'done-title' }, t('take.done.title'))),
                    amountBlock({ text: formatXec(s.sats ?? 0n, lang), size: 'small' }),
                    // The fee is said only when it is the one that was shown before the press.
                    s.fee !== undefined && s.sats !== undefined && s.feeFor === s.sats ? h('p', null, t('take.done.fee', { amount: formatXec(s.sats, lang), fee: formatXec(s.fee, lang) })) : null,
                    h('p', null, t('take.done.body')),
                    doneOut(),
                    s.tokenHome === true ? h('p', { class: 'strong' }, t('take.done.token')) : null,
                    s.tokenLeft === true ? h('p', { class: 'warning' }, t((s.tokenRest ?? 0) > 0 ? 'take.done.tokenrest' : 'take.done.tokenleft')) : null,
                    rest ? h('p', { class: 'warning' }, t('rest.left', { n: s.left })) : null,
                    rest ? h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => run(s, o, true) }, t('rest.take')) : null,
                ),
            );
        } else if (s.phase === 'switching') {
            result.append(h('div', { class: 'working' }, h('p', null, t('take.switching'))));
        } else if (s.phase === 'pending') {
            result.append(
                h('p', { class: 'warning' }, t('take.pending')),
                h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => run(s, o, false) }, t('take.check')),
            );
        } else if (s.phase === 'lost') {
            result.append(h('p', { class: 'warning' }, t('take.lost')));
        } else if (s.phase === 'error' && s.err) {
            result.append(h('p', { class: 'warning' }, s.err));
            // The token could not be moved: the XEC can still go on its own, said with what that costs.
            if (wants() !== null) {
                result.append(
                    h('p', { class: 'note' }, t('take.xeconly.warn')),
                    h(
                        'button',
                        {
                            type: 'button',
                            class: 'btn btn-secondary btn-small',
                            onclick: () => {
                                s.xecOnly = true;
                                s.phase = 'form';
                                s.err = undefined;
                                tokenNote.hidden = true;
                                withToken.hidden = false;
                                paint();
                                validate();
                            },
                        },
                        t('take.xeconly'),
                    ),
                );
            }
            validate();
        }
    }
    let stopWatch: ReturnType<typeof stopwatch> | null = null;

    form.append(
        h(
            'ol',
            { class: 'steps' },
            h('li', null, h('p', null, t('take.s1')), h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => openOut(CASHTAB_URL) }, t('take.s1.btn'))),
            h('li', null, h('p', null, t('take.s2'))),
            h('li', null, h('p', null, t('take.s3'))),
        ),
        keptBox,
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'th-addr' }, t('take.addr.label')), h('div', { class: 'input-row' }, input, paste), msg),
        keptFold,
        tokenNote,
        confirm,
        withToken,
        go,
        goWhy,
    );
    s.view = { o, paint };
    if (o.hold === true && s.phase === 'form' && s.holdUntil === undefined) s.holdUntil = performance.now() + 1000;
    if (s.phase === 'form' && s.draft.trim() !== '') validate();
    paint();
    const auto = o.auto;
    if (auto !== undefined) {
        // After this panel is on the page (a press made from inside its own drawing would draw the screen twice over).
        setTimeout(() => {
            // Drawn again meanwhile (a change of language): the panel on the page now decides, once.
            // Off the page (the person went elsewhere): nothing is taken without a screen that shows it.
            if (s.view?.o !== o || !input.isConnected || !auto.live()) return;
            // Tried already, or something is under way here: never a second take, and the chain does not wait on it.
            if (s.autoTried === true || s.phase !== 'form') return auto.failed();
            s.autoTried = true;
            input.value = auto.to;
            validate();
            const p = preview;
            // Exactly the address and the token agreed to at the press, all of it, or nothing at all.
            if (p === null || go.disabled || s.sweptTo !== auto.to || wants() !== auto.asked || p.tokenLeft === true || (auto.asked === null && o.state.hasToken)) return auto.failed();
            s.asked = auto.asked;
            s.auto = true;
            auto.started();
            run(s, o, true);
        }, 0);
    }
    return h('div', { class: 'panel stack panel-take' }, title, form, result);
}
