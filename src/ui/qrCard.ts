/**
 * The saved "QR card": one picture, the wrapper's still on top and the gift's QR under it on white, drawn on a
 * canvas here in the browser. Only a giver who presses for it needs this: the link box fetches the file then
 * (`lazy.card` in `linkBox.ts`), and a receiver's page never does.
 *
 * The picture is never shown through an `<img>`: the page's own rules let pictures come from the page's address
 * only, not from a `blob:` or `data:` one. It goes straight to the share sheet or to a download.
 */
import { aroundOf, fmtWhen } from './timedText';
import { DEFAULT_WRAPPER, decodeFragment } from '../core';
import { shelfLook } from '../wrappers/shelf';
import { dressed } from '../wrappers/looks';
import { thumbUrl } from '../wrappers/artUrl';
import { t } from '../i18n';
import { cleanUserText } from './text';
import { QR_QUIET, qrMatrix } from './screens/qr';

export const CARD_W = 1080;
export const CARD_H = 1350;
/** The file the card is saved as. */
export const CARD_FILE = 'egift-qr.png';
/** Where the gift opens: the one line that is not translated. */
const SITE = 'egift.cash';

/** The still's band at the top. */
const BAND_H = 556;
/** How wide the QR is meant to be, its quiet zone included. */
const QR_W = 470;
/** Under this many pixels to a square the code is dense, and is given all the room the card has. */
const SMALL_SQUARE = 6;
const GAP = 16;
const PAD_TOP = 24;
const PAD_BOTTOM = 36;
const INK = '#14151a';
const QUIET_INK = '#6b7080';
const NAME = { size: 54, line: 66, weight: 600 };
const SCAN = { size: 44, line: 58, weight: 500 };
const MARK = { size: 33, line: 44, weight: 500 };
/** How long the still and the fonts are waited for before the card is drawn without them. */
const WAIT_MS = 4000;

export interface CardAsk {
    /** The gift's link: what the QR holds, and where the wrapper is read from. */
    readonly link: string;
    /** Whom the card is for, as the giver named them. Left out when empty. */
    readonly name?: string;
}

const wait = (ms: number): Promise<null> => new Promise(res => setTimeout(() => res(null), ms));

/** The wrapper's small still, or null when it does not arrive. */
function loadStill(url: string): Promise<HTMLImageElement | null> {
    const got = new Promise<HTMLImageElement | null>(res => {
        const img = new Image();
        img.onload = () => res(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
        img.onerror = () => res(null);
        img.src = url;
    });
    return Promise.race([got, wait(WAIT_MS)]);
}

/** The page's own faces, as its stylesheet names them, each with a system face behind it. */
function faces(): { text: string; mono: string } {
    let text = '';
    let mono = '';
    try {
        const css = getComputedStyle(document.documentElement);
        text = css.getPropertyValue('--text').trim();
        mono = css.getPropertyValue('--mono').trim();
    } catch {
        /* no styles to read: the system faces */
    }
    return { text: text || 'system-ui, sans-serif', mono: mono || 'ui-monospace, monospace' };
}

/** A canvas draws with a face only once it has arrived: ask for each, and do not wait for ever. */
async function fontsReady(fonts: readonly (readonly [string, string])[]): Promise<void> {
    try {
        const set = document.fonts;
        if (!set) return;
        await Promise.race([Promise.all(fonts.map(([font, sample]) => set.load(font, sample))).then(() => set.ready), wait(WAIT_MS)]);
    } catch {
        /* a face that cannot be had: the system one is drawn */
    }
}

/** The side of one square of the code, in whole pixels, for a code `total` squares wide (quiet zone included) in `room` pixels. */
export function squarePx(total: number, room: number): number {
    const most = Math.max(1, Math.floor(room / total));
    const meant = Math.max(1, Math.round(QR_W / total));
    // A dense code takes all the room there is: larger squares are what a camera needs.
    return meant < SMALL_SQUARE ? most : Math.min(meant, most);
}

/** Cut `s` to what fits in `max` pixels in the face now set, with an ellipsis for what is left out. */
function fit(ctx: CanvasRenderingContext2D, s: string, max: number): string {
    if (ctx.measureText(s).width <= max) return s;
    const chars = [...s];
    while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > max) chars.pop();
    return chars.join('').trimEnd() + '…';
}

/** Draw the card. The text is in the page's language. Throws when the browser has no canvas or the link no QR. */
export async function drawQrCard(o: CardAsk): Promise<HTMLCanvasElement> {
    const qr = qrMatrix(o.link);
    const link = decodeFragment(o.link.slice(o.link.indexOf('#') + 1));
    // An id this page does not know opens in the default wrapper: the card shows that one. The card reads only the
    // wrapper's id and colours, which the shelf has: no scene is fetched for it.
    const plain = shelfLook(link?.wrapper ?? '') ?? shelfLook(DEFAULT_WRAPPER);
    const def = plain ? dressed(plain, link?.recipe) : undefined;
    const name = cleanUserText(o.name ?? '').replace(/\s+/g, ' ');
    const to = name === '' ? '' : t('link.card.to', { name });
    const scan = t('qr.scan');
    // A timed gift's card says when it opens: read from the link itself, like everything else on the card.
    const opens = link?.opensAt !== undefined ? t('timed.opens', { time: fmtWhen(aroundOf(link.opensAt)) }) : '';

    const face = faces();
    const font = (f: { size: number; weight: number }, family: string): string => `${f.weight} ${f.size}px ${family}`;
    const [still] = await Promise.all([
        def ? loadStill(thumbUrl(def.id)) : null,
        fontsReady([
            [font(NAME, face.text), to],
            [font(SCAN, face.text), scan],
            [font(MARK, face.text), opens],
            [font(MARK, face.mono), SITE],
        ]),
    ]);

    const canvas = document.createElement('canvas');
    canvas.width = CARD_W;
    canvas.height = CARD_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, CARD_W, CARD_H);

    // The band: the still, scaled to cover it, a little above its middle (where a wrapper's subject stands).
    ctx.fillStyle = def && /^#[0-9a-f]{6}$/i.test(def.backdrop) ? def.backdrop : INK;
    ctx.fillRect(0, 0, CARD_W, BAND_H);
    if (still) {
        const scale = Math.max(CARD_W / still.naturalWidth, BAND_H / still.naturalHeight);
        const sw = CARD_W / scale;
        const sh = BAND_H / scale;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(still, (still.naturalWidth - sw) * 0.5, (still.naturalHeight - sh) * 0.42, sw, sh, 0, 0, CARD_W, BAND_H);
    }

    // Under it, one column, centred in the white: the name (when there is one), the code, the line, the address.
    const total = qr.n + QR_QUIET * 2;
    const words = (to === '' ? 0 : NAME.line + GAP) + GAP + SCAN.line + (opens === '' ? 0 : MARK.line) + MARK.line;
    const px = squarePx(total, CARD_H - BAND_H - PAD_TOP - PAD_BOTTOM - words);
    const side = px * total;
    let y = BAND_H + PAD_TOP + Math.round((CARD_H - BAND_H - PAD_TOP - PAD_BOTTOM - words - side) / 2);
    const mid = CARD_W / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const line = (s: string, f: { size: number; line: number; weight: number }, family: string, colour: string): void => {
        ctx.font = font(f, family);
        ctx.fillStyle = colour;
        ctx.fillText(fit(ctx, s, CARD_W - 120), mid, y + f.line / 2);
        y += f.line;
    };
    if (to !== '') {
        line(to, NAME, face.text, INK);
        y += GAP;
    }
    // The code: every square a whole number of pixels, at a whole pixel, so that no edge is blurred.
    const left = Math.round((CARD_W - side) / 2);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < qr.n; r++) {
        for (let c = 0; c < qr.n; c++) {
            if (!qr.dark(r, c)) continue;
            // A run of dark squares in a row is one rectangle: fewer of them, and no seam between two.
            let run = 1;
            while (c + run < qr.n && qr.dark(r, c + run)) run++;
            ctx.fillRect(left + (c + QR_QUIET) * px, y + (r + QR_QUIET) * px, run * px, px);
            c += run - 1;
        }
    }
    y += side + GAP;
    line(scan, SCAN, face.text, INK);
    if (opens !== '') line(opens, MARK, face.text, INK);
    try {
        // Spaced out, as the page writes its small labels. A browser without this draws it unspaced.
        (ctx as { letterSpacing?: string }).letterSpacing = '4px';
    } catch {
        /* unspaced */
    }
    line(SITE, MARK, face.mono, QUIET_INK);
    return canvas;
}

/** The card as a PNG file's bytes. */
export async function makeQrCard(o: CardAsk): Promise<Blob> {
    const canvas = await drawQrCard(o);
    const png = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/png'));
    if (!png) throw new Error('no picture');
    return png;
}

function download(png: Blob): void {
    // The same steps, in the same order, as the link's own download in `linkBox.ts`: the address is let go only
    // long after the press, because a phone may start the download late.
    const url = URL.createObjectURL(png);
    const a = document.createElement('a');
    a.href = url;
    a.download = CARD_FILE;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A device held in the hand: there a picture is handed over through the share sheet (to the photo library, to a chat). */
function isPhone(): boolean {
    try {
        return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    } catch {
        return false;
    }
}

/** How the card left the page: through the share sheet, as a download, or not at all (the person closed the sheet). */
export type CardGiven = 'shared' | 'downloaded' | 'closed';

/** Hand the picture to the person: the share sheet on a phone that takes files, a download anywhere else. */
export async function giveQrCard(png: Blob): Promise<CardGiven> {
    if (isPhone() && typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
        const files = [new File([png], CARD_FILE, { type: 'image/png' })];
        let can = false;
        try {
            can = navigator.canShare({ files });
        } catch {
            /* cannot say: a download */
        }
        if (can) {
            try {
                await navigator.share({ files });
                return 'shared';
            } catch (e) {
                if ((e as { name?: string } | null)?.name === 'AbortError') return 'closed';
                // Refused for another reason (the press was too long ago for this browser): the download still works.
            }
        }
    }
    download(png);
    return 'downloaded';
}
