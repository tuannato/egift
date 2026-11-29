import qrcode from 'qrcode-generator';
import { h, svg } from '../dom';
import { t } from '../../i18n';

/** The empty band around a QR, in squares: what a reader needs to find the code. */
export const QR_QUIET = 4;

/** The squares of a QR: `n` to a side, `dark(row, column)` for each. */
export interface QrMatrix {
    readonly n: number;
    dark(row: number, column: number): boolean;
}

/** The squares of the QR of `text`: error correction M, the smallest size that holds it. Throws when no QR can. */
export function qrMatrix(text: string): QrMatrix {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return { n: qr.getModuleCount(), dark: (r, c) => qr.isDark(r, c) };
}

/**
 * How wide a dense code should be printed, in whole centimetres; null for a code that needs no such advice.
 *
 * The rule: one square printed 0.5 mm wide is what a phone's camera reads with ease from an ordinary printer, so
 * the code, its quiet zone included, is asked to be that many half millimetres wide, rounded up to a whole
 * centimetre. A code that fits into 4 cm that way is not called dense: a QR is rarely printed smaller. In squares:
 * 73 to a side and more, which is a link of about 330 characters (a long message together with a riddle).
 */
export function qrPrintCm(n: number): number | null {
    const mm = (n + QR_QUIET * 2) * 0.5;
    return mm > 40 ? Math.ceil(mm / 10) : null;
}

/** Draw a QR as an inline SVG, with its quiet zone. Built with createElementNS only. */
export function qrSvg(text: string | QrMatrix): SVGElement {
    const qr = typeof text === 'string' ? qrMatrix(text) : text;
    const n = qr.n;
    const quiet = QR_QUIET;
    let d = '';
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
            if (qr.dark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
        }
    }
    const size = n + quiet * 2;
    return svg(
        'svg',
        { class: 'qr-svg', viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': t('qr.alt'), 'shape-rendering': 'crispEdges' },
        svg('rect', { width: size, height: size, fill: '#ffffff' }),
        svg('path', { d, fill: '#000000' }),
    );
}

/** The line that says a code is dense and how wide to print it, or null for a code that is not. */
export function qrDenseNote(qr: QrMatrix): HTMLElement | null {
    const cm = qrPrintCm(qr.n);
    return cm === null ? null : h('p', { class: 'note qr-dense' }, t('qr.dense', { cm }));
}

/**
 * A panel with a QR and an optional line above it. `print`: the code may end up on paper (a giver's link), so a
 * dense one says how wide to print it.
 */
export function qrPanel(opts: { text: string; title?: string; warning?: string; print?: boolean }): HTMLElement {
    const box = h('div', { class: 'panel qr-panel' });
    if (opts.title) box.append(h('h3', { class: 'panel-title' }, opts.title));
    if (opts.warning) box.append(h('p', { class: 'warning' }, opts.warning));
    try {
        const qr = qrMatrix(opts.text);
        box.append(h('div', { class: 'qr-wrap' }, qrSvg(qr)));
        const dense = opts.print === true ? qrDenseNote(qr) : null;
        if (dense) box.append(dense);
    } catch {
        box.append(h('p', { class: 'note' }, t('qr.fail')));
    }
    return box;
}
