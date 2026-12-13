/**
 * "Support eGift": a voluntary donation in XEC, from the shop's home page only. The page fetches this file when the
 * view is opened (`home.ts`), never on its first load, and a gift's recipient never fetches it: no screen of a gift
 * link names it.
 *
 * It only builds a payment request for the donor's own wallet: an amount, the donation address, nothing else. The
 * page sends the amount to no server of its own, reads nothing from the chain and keeps nothing: what was typed is
 * held in memory for the visit.
 * So it never says a donation arrived, only thanks the donor for pressing.
 *
 * Nothing here may pull in the signing library: the roads come from `core/roads.ts`, the copy from `copy.ts`, and a
 * test holds this file and `home.ts` to that.
 */
import { getLang, t } from '../i18n';
import { clear, h, openOut } from './dom';
import { formatXec, parseXec, whyNotXec } from '../core/money';
import { DUST_SATS } from '../core/limits';
import { SUPPORT_ADDRESS } from '../core/donation';
import { bip21Amount, roads } from '../core/roads';
import type { FundLinks } from '../core/types';
import { qrPanel } from './screens/qr';
import { copyText } from './copy';
import { appRoad, isInAppBrowser } from './inapp';

/** The three amounts offered with one press, in sats: 1,000, 10,000 and 100,000 XEC. Any other amount can be typed. */
export const SUPPORT_PRESETS: readonly bigint[] = [100_000n, 1_000_000n, 10_000_000n];
/** The least a wallet will send to one address: the network's dust limit. */
export const SUPPORT_MIN_SATS = DUST_SATS;
/** The most this page asks for at once: 10,000,000 XEC. A figure past it is most likely a slip of the finger. */
export const SUPPORT_MAX_SATS = 1_000_000_000n;
/** How long typing rests before an open QR is drawn again. */
const QR_REDRAW_MS = 150;

/** What the donor typed, in memory only: kept across a change of language or a step back to the shelf, gone on reload. */
let typed = '';

/** For tests. */
export function resetSupport(): void {
    typed = '';
}

/** The Cashtab roads for a donation of `sats`: the donation address and the amount, nothing more. */
export function supportLinks(sats: bigint): FundLinks {
    return roads(`${SUPPORT_ADDRESS}?amount=${bip21Amount(sats)}`);
}

/** The amount typed, in sats, or why it cannot be sent. */
export function readSupport(raw: string, lang: string): { sats: bigint; why: null } | { sats: null; why: string } {
    const s = raw.trim();
    if (s === '') return { sats: null, why: t('support.err.empty') };
    const sats = parseXec(s);
    if (sats === null) {
        // Said precisely, as on the create screen: `10.000` could be ten thousand or ten.
        const refusal = whyNotXec(s);
        // A figure past the whole supply is past this page's ceiling too: said as the ceiling, not as "not an amount".
        if (refusal === 'too-large') return { sats: null, why: t('support.err.max', { max: formatXec(SUPPORT_MAX_SATS, lang) }) };
        const why = refusal === 'ambiguous-separator' ? t('create.err.ambiguous', { plain: s.replace(/[.,]/, '') }) : refusal === 'too-many-decimals' ? t('create.err.decimals') : t('create.err.nan');
        return { sats: null, why };
    }
    if (sats < SUPPORT_MIN_SATS) return { sats: null, why: t('support.err.min', { min: formatXec(SUPPORT_MIN_SATS, lang) }) };
    if (sats > SUPPORT_MAX_SATS) return { sats: null, why: t('support.err.max', { max: formatXec(SUPPORT_MAX_SATS, lang) }) };
    return { sats, why: null };
}

/** The support view's content, under the home page's title and its way back. */
export function supportView(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): Node[] {
    const lang = getLang();
    const inApp = isInAppBrowser(ua);
    const android = !inApp && /Android/i.test(ua);

    // ---- The amount ----
    const input = h('input', {
        id: 's-amount',
        class: 'input input--amount',
        type: 'text',
        inputmode: 'decimal',
        autocomplete: 'off',
        'aria-describedby': 's-amount-msg',
    });
    input.value = typed;
    const msg = h('p', { id: 's-amount-msg', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const chips = SUPPORT_PRESETS.map(sats =>
        h(
            'button',
            {
                type: 'button',
                class: 'chip chip--support',
                'aria-pressed': 'false',
                'data-sats': sats.toString(),
                // The figure alone fits three to a row on a narrow phone; the field beside it shows the unit, and a
                // screen reader hears it here.
                'aria-label': `${formatXec(sats, lang)} XEC`,
                // The focus stays on the chip, which says it is pressed: no focus goes to the field, so no keyboard comes up.
                onclick: () => {
                    // Plain digits: a written `10.000` is refused as ambiguous, the figure itself is not.
                    input.value = String(sats / 100n);
                    changed();
                },
            },
            formatXec(sats, lang),
        ),
    );
    const field = h(
        'div',
        { class: 'field' },
        h('label', { class: 'label', for: 's-amount' }, t('support.amount.label')),
        h('div', { class: 'input-unit' }, input, h('span', { class: 'input-unit-tag', 'aria-hidden': 'true' }, 'XEC')),
        msg,
    );
    const chipRow = h('div', { class: 'chips chips--support', role: 'group', 'aria-label': t('support.chips.label') }, ...chips);

    // ---- The roads ----
    // Each press reads the field as it is now and opens the wallet in the same press, with nothing waited for:
    // iOS opens no window after a wait.
    const thanks = h('p', { class: 'note', role: 'status', 'aria-live': 'polite' });
    const go = (pick: (l: FundLinks) => string) => (): void => {
        const r = readSupport(input.value, lang);
        if (r.sats === null) return;
        openOut(pick(supportLinks(r.sats)));
        thanks.textContent = t('support.thanks');
    };
    // Why a button is held back: the red line under the field for a bad amount, the line under the buttons for none.
    const held = 's-amount-msg s-why';
    const send = h('button', { type: 'button', class: 'btn btn-secondary btn-small', 'aria-describedby': held, onclick: go(l => l.web) }, t('support.send'));
    const app = h('button', { type: 'button', class: 'btn btn-secondary btn-small', 'aria-describedby': held, onclick: go(l => appRoad(l, ua)) }, t('created.fund.app'));
    const qrHost = h('div', { id: 's-qr', class: 'qr-host' });
    let qrOpen = false;
    const paintQr = (): void => {
        clear(qrHost);
        const r = readSupport(input.value, lang);
        if (!qrOpen || r.sats === null) return;
        qrHost.append(qrPanel({ text: supportLinks(r.sats).bip21, title: t('support.qr.title') }));
    };
    const qr = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            'aria-expanded': 'false',
            'aria-controls': 's-qr',
            'aria-describedby': held,
            onclick: () => {
                if (readSupport(input.value, lang).sats === null) return;
                qrOpen = !qrOpen;
                qr.setAttribute('aria-expanded', String(qrOpen));
                paintQr();
            },
        },
        t('created.fund.qr'),
    );
    // The address does not depend on the amount: copying it is never held back.
    const copied = h('span', { class: 'ref-said', role: 'status', 'aria-live': 'polite' });
    let back: ReturnType<typeof setTimeout> | undefined;
    const copy = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            onclick: () => {
                void copyText(SUPPORT_ADDRESS).then(ok => {
                    clearTimeout(back);
                    copied.textContent = t(ok ? 'link.copied' : 'ref.copyfail');
                    back = setTimeout(() => (copied.textContent = ''), ok ? 2500 : 4000);
                });
            },
        },
        t('support.copy'),
    );
    // The first road is the one most likely to work here: inside another app's browser, Cashtab would open without
    // the donor's wallet, so the address is copied; on Android the app takes the request itself; anywhere else, the
    // web wallet.
    const first = inApp ? copy : android ? app : send;
    first.className = 'btn btn-primary';
    const rest = [send, app, qr, copy].filter(b => b !== first);
    const why = h('p', { id: 's-why', class: 'btn-reason' });
    const sum = h('p', { class: 'note' });

    let redraw: ReturnType<typeof setTimeout> | undefined;
    /** Everything that follows the amount: the buttons, the reason, the sum, the chip that matches, an open QR. */
    function sync(): void {
        const r = readSupport(input.value, lang);
        const bad = r.sats === null;
        for (const b of [send, app, qr]) b.disabled = bad;
        // An empty field is not a mistake yet: it is said under the buttons, not in red under the field.
        const empty = input.value.trim() === '';
        msg.textContent = bad && !empty ? r.why : '';
        msg.classList.toggle('field-msg--bad', bad && !empty);
        input.setAttribute('aria-invalid', String(bad && !empty));
        // Said once: a bad amount in red under the field, an empty one here.
        why.textContent = bad && empty ? r.why : '';
        sum.textContent = r.sats === null ? '' : t('support.sum', { amount: formatXec(r.sats, lang) });
        for (const c of chips) c.setAttribute('aria-pressed', String(r.sats !== null && c.dataset.sats === r.sats.toString()));
        // An open QR always shows the amount in the field: put away while it is not an amount, drawn anew once typing rests.
        clearTimeout(redraw);
        if (bad && qrOpen) {
            qrOpen = false;
            qr.setAttribute('aria-expanded', 'false');
            clear(qrHost);
        }
    }
    function changed(): void {
        typed = input.value;
        sync();
        if (qrOpen) paintQr();
    }
    input.addEventListener('input', () => {
        typed = input.value;
        sync();
        if (qrOpen) redraw = setTimeout(paintQr, QR_REDRAW_MS);
    });
    sync();

    const nodes: (HTMLElement | null)[] = [
        h('p', { class: 'lead' }, t('support.lead')),
        h('p', { class: 'warning danger scam' }, t('support.scam')),
        field,
        chipRow,
        inApp ? h('p', { class: 'warning' }, t('support.inapp')) : null,
        // The other roads stack full width: their labels never break mid-phrase on a narrow phone. When copying comes
        // first (it is never held back), the reason goes under the roads it is about, not under Copy.
        h('div', { class: 'stack' }, h('div', null, first, first === copy ? null : why), sum, h('div', { class: 'btn-col' }, ...rest), first === copy ? why : null, copied, thanks),
        qrHost,
        h('div', { class: 'field' }, h('p', { class: 'label' }, t('support.address')), h('p', { class: 'mono support-addr' }, SUPPORT_ADDRESS)),
        h('p', { class: 'note' }, t('support.nothing')),
    ];
    return nodes.filter((x): x is HTMLElement => x !== null);
}
