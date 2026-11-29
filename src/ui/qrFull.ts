/**
 * The QR on the whole screen, for holding the phone up to the person opposite. Only a giver who presses for it
 * needs this: the link box fetches the file then (`lazy.full` in `linkBox.ts`).
 */
import { h } from './dom';
import { t } from '../i18n';
import { qrDenseNote, qrMatrix, qrSvg } from './screens/qr';

/** The mark on the history entry that stands for the open page, so that Back closes it. */
const MARK = 'qrFull';

interface Sentinel {
    release(): Promise<void>;
}

/** The page that is open now: there is one at a time. */
let open: { layer: HTMLElement; shut: () => void } | null = null;

/**
 * Lay a white page with the QR of `text` over everything. `from` gets the focus back when it closes. Returns the
 * way to close it. Not a navigation and not a new window: an element of this page, announced as a dialog.
 */
export function openQrFull(text: string, from: HTMLElement | null = null): () => void {
    // A second press while it is open (two quick taps on a slow connection) changes nothing.
    if (open?.layer.isConnected) return open.shut;
    open?.shut();
    const close = h('button', { type: 'button', class: 'qr-full-close' }, t('qr.close'));
    const mid = h('div', { class: 'qr-full-mid' });
    try {
        const qr = qrMatrix(text);
        mid.append(h('div', { class: 'qr-full-code' }, qrSvg(qr)), h('p', { class: 'qr-full-line' }, t('qr.scan')));
        const dense = qrDenseNote(qr);
        if (dense) mid.append(dense);
    } catch {
        mid.append(h('p', { class: 'qr-full-line' }, t('qr.fail')));
    }
    const layer = h('div', { class: 'qr-full', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('link.qr.full') }, close, mid);

    // Everything else on the page is out of reach while this is open, for a keyboard and for a screen reader alike.
    const behind = [...document.body.children].filter(el => !el.hasAttribute('inert'));
    for (const el of behind) el.setAttribute('inert', '');
    document.documentElement.classList.add('qr-full-on');
    document.body.append(layer);

    // The screen is kept awake while the code is held up, where the browser allows it. A refusal changes nothing.
    let lock: Sentinel | null = null;
    let gone = false;
    const wake = (): void => {
        if (gone || document.visibilityState === 'hidden') return;
        try {
            const asked = (navigator as { wakeLock?: { request(kind: 'screen'): Promise<Sentinel> } }).wakeLock?.request('screen');
            void asked?.then(
                got => {
                    if (gone) void got.release().catch(() => undefined);
                    else lock = got;
                },
                () => undefined,
            );
        } catch {
            /* no wake lock here */
        }
    };
    // The browser lets the lock go when the page is hidden: it is asked for again when the page is back.
    document.addEventListener('visibilitychange', wake);
    wake();

    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            e.preventDefault();
            shut();
        } else if (e.key === 'Tab') {
            // One control: the focus stays on it.
            e.preventDefault();
            close.focus();
        }
    };
    document.addEventListener('keydown', onKey, true);

    // Back closes the page and goes nowhere: the entry added here has the same address and the same state as the
    // one under it (the app's own Back handling finds nothing changed), plus the mark.
    let entry = false;
    try {
        history.pushState({ ...((history.state as Record<string, unknown> | null) ?? {}), [MARK]: true }, '');
        entry = true;
    } catch {
        /* no history to add to: Back is left alone */
    }
    const onPop = (): void => {
        entry = false;
        shut();
    };
    window.addEventListener('popstate', onPop);

    function shut(): void {
        if (gone) return;
        gone = true;
        if (open?.layer === layer) open = null;
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('visibilitychange', wake);
        window.removeEventListener('popstate', onPop);
        void lock?.release().catch(() => undefined);
        for (const el of behind) el.removeAttribute('inert');
        document.documentElement.classList.remove('qr-full-on');
        layer.remove();
        // Closed by its own control: the entry added for it is taken back out, if it is still the one in front.
        if (entry && (history.state as Record<string, unknown> | null)?.[MARK] === true) history.back();
        if (from?.isConnected) from.focus({ preventScroll: true });
    }
    close.addEventListener('click', shut);
    open = { layer, shut };
    close.focus({ preventScroll: true });
    return shut;
}
