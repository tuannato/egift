import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, encodeLink } from '../core';
import { SAFETY_KEYS, setLang, t } from '../i18n';
import { lazy, linkBox, qrActions } from './linkBox';
import { QR_QUIET, qrMatrix, qrPanel, qrPrintCm } from './screens/qr';
import { mountCreated } from './screens/all';
import { getBatch, getMade, setBatch, setMade } from './session';
import type { Ctx } from './ctx';
import { buttonByText, flush, resetPage } from './testkit';
import { plainGift } from '../core/testkit';

const SECRET = new Uint8Array(16).fill(0x2a);
const ORIGIN = 'https://egift.cash';
const bareLink = (): string => encodeLink({ version: 1, secret: SECRET, wrapper: 'signal' }, ORIGIN);
const riddleLink = (): string => encodeLink({ version: 1, secret: SECRET, wrapper: 'signal', riddle: 'What says meow?' }, ORIGIN);
/** The longest link a giver can make: a message and a riddle at their limits, and nine gifts named. */
const longLink = (): string =>
    encodeLink(
        {
            version: 1,
            secret: SECRET,
            wrapper: 'signal',
            wish: 'w'.repeat(180),
            riddle: 'r'.repeat(120),
            many: true,
            spots: Array.from({ length: 9 }, (_, i) => new Uint8Array(20).fill(i + 1)),
        },
        ORIGIN,
    );

/** The longest link to ONE gift: a message and a riddle at their limits, and the gift's own place named. */
const longOwnLink = (): string => encodeLink({ version: 1, secret: SECRET, wrapper: 'signal', wish: 'w'.repeat(180), riddle: 'r'.repeat(120), spot: plainGift(SECRET).pkh }, ORIGIN);

type CardModule = Awaited<ReturnType<typeof lazy.card>>;
/** Stand in for the card's file: nothing is drawn, and what was asked of it is kept. */
function fakeCard(given: 'shared' | 'downloaded' | 'closed' | Error = 'downloaded') {
    const png = new Blob(['png'], { type: 'image/png' });
    const makeQrCard = vi.fn(async (_o: { link: string; name?: string }) => png);
    const giveQrCard = vi.fn(async (_png: Blob) => {
        if (given instanceof Error) throw given;
        return given;
    });
    const load = vi.spyOn(lazy, 'card').mockImplementation(async () => ({ makeQrCard, giveQrCard }) as unknown as CardModule);
    return { load, makeQrCard, giveQrCard, png };
}

const ctx = (): Ctx => ({ chain: createDemoChain(), guard: async () => ({ refused: 'busy' }), nav: { toHome() {}, toCreate() {}, toCreated() {} } });
let stop: (() => void) | null = null;
function mount(): HTMLElement {
    const root = document.createElement('div');
    root.id = 'app';
    document.body.append(root);
    stop = mountCreated(root, ctx());
    return root;
}
function oneGift(link: string): HTMLElement {
    const key = plainGift(SECRET);
    setMade({ secret: SECRET, key, place: key.place, link, sats: 8888n, wrapper: 'signal', saved: false });
    return mount();
}
function twoGifts(): HTMLElement {
    const gifts = ['Minh', ''].map((name, i) => {
        const secret = new Uint8Array(16).fill(i + 1);
        const key = plainGift(secret);
        return { name, key, place: key.place, sats: 2000n, link: encodeLink({ version: 1, secret, wrapper: 'signal' }, ORIGIN) };
    });
    setBatch({ kind: 'links', gifts, wrapper: 'signal', at: 1, saved: false, opened: false });
    return mount();
}
const full = (): HTMLElement | null => document.body.querySelector<HTMLElement>('.qr-full');

beforeEach(() => {
    resetPage('en');
    // No new tab unless a test gives one: the QR is then laid over the page, which the tests below look at.
    vi.spyOn(window, 'open').mockReturnValue(null);
});
afterEach(() => {
    stop?.();
    stop = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    document.documentElement.classList.remove('qr-full-on');
});

describe('the two QR buttons of a link', () => {
    it('stand in the link box under copy / share / download and above the quiet QR toggle, and mark nothing as saved', async () => {
        const card = fakeCard();
        const root = oneGift(riddleLink());
        const wrap = root.querySelector('.linkbox-wrap') as HTMLElement;
        const kids = [...wrap.children];
        const row = wrap.querySelector('.qr-actions') as HTMLElement;
        expect([...row.querySelectorAll('.btn-row')[0]!.children].map(b => b.textContent)).toEqual([t('link.card.save'), t('link.qr.full')]);
        expect(kids.indexOf(row)).toBe(kids.indexOf(wrap.querySelector('.link-buttons')!) + 1);
        expect(kids.indexOf(buttonByText(wrap, t('link.qr.show')))).toBe(kids.indexOf(row) + 1);

        buttonByText(wrap, t('link.card.save')).click();
        buttonByText(wrap, t('link.qr.full')).click();
        // Both come from a file fetched at the press: wait for them rather than for a fixed number of turns.
        for (let i = 0; i < 200 && (full() === null || card.giveQrCard.mock.calls.length === 0); i++) await new Promise(r => setTimeout(r, 5));
        expect(card.giveQrCard).toHaveBeenCalledTimes(1);
        expect(full()).not.toBeNull();
        // Only a copy, a share or a download of the link itself saves it.
        expect(getMade()!.saved).toBe(false);
        expect(buttonByText(wrap, t('link.copy')).classList.contains('btn-primary')).toBe(true);
    });

    it('stand in each row of several gifts, with the row\'s name for the card, and mark no row as sent', async () => {
        const card = fakeCard();
        const root = twoGifts();
        const rows = [...root.querySelectorAll<HTMLElement>('.batch-row')];
        expect(rows.length).toBe(2);
        for (const row of rows) {
            buttonByText(row, t('link.card.save'));
            buttonByText(row, t('link.qr.full'));
        }
        // These links have no riddle: the warning first, then the card.
        buttonByText(rows[0]!, t('link.card.save')).click();
        buttonByText(rows[0]!, t('link.card.go')).click();
        await flush();
        expect(card.makeQrCard).toHaveBeenCalledWith({ link: getBatch()!.gifts[0]!.link, name: 'Minh' });
        expect(card.giveQrCard).toHaveBeenCalledTimes(1);
        buttonByText(rows[1]!, t('link.qr.full')).click();
        await flush();
        expect(full()).not.toBeNull();
        expect(rows.map(r => r.querySelector('.batch-sent')!.textContent)).toEqual(['', '']);
        expect(getBatch()!.saved).toBe(false);
    });

    it('call a saved link saved no sooner: the box says nothing to its owner', async () => {
        fakeCard();
        const onSaved = vi.fn();
        const box = linkBox({ link: riddleLink(), onSaved });
        document.body.append(box);
        buttonByText(box, t('link.card.save')).click();
        buttonByText(box, t('link.qr.full')).click();
        await flush();
        expect(onSaved).not.toHaveBeenCalled();
    });
});

describe('the QR on the whole screen', () => {
    it('opens as a labelled modal dialog over the page, takes the focus, and closes on its control: gone, the focus back on the button', async () => {
        const root = oneGift(bareLink());
        const btn = buttonByText(root, t('link.qr.full'));
        btn.focus();
        btn.click();
        await flush();
        const layer = full()!;
        expect(layer.parentElement).toBe(document.body);
        expect(layer.getAttribute('role')).toBe('dialog');
        expect(layer.getAttribute('aria-modal')).toBe('true');
        expect(layer.getAttribute('aria-label')).toBe(t('link.qr.full'));
        expect(layer.querySelector('.qr-svg')).not.toBeNull();
        expect(layer.textContent).toContain(t('qr.scan'));
        // The page behind: out of reach, and it does not scroll.
        expect(root.hasAttribute('inert')).toBe(true);
        expect(document.documentElement.classList.contains('qr-full-on')).toBe(true);
        const close = buttonByText(layer, t('qr.close'));
        expect(document.activeElement).toBe(close);

        close.click();
        expect(full()).toBeNull();
        expect(root.hasAttribute('inert')).toBe(false);
        expect(document.documentElement.classList.contains('qr-full-on')).toBe(false);
        expect(document.activeElement).toBe(btn);
    });

    it('closes on Escape and on Back, and keeps the focus on its one control', async () => {
        const root = oneGift(bareLink());
        const btn = buttonByText(root, t('link.qr.full'));
        btn.click();
        await flush();
        const close = buttonByText(full()!, t('qr.close'));
        const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        close.dispatchEvent(tab);
        expect(tab.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(close);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect(full()).toBeNull();
        expect(document.activeElement).toBe(btn);

        btn.click();
        await flush();
        expect(full()).not.toBeNull();
        window.dispatchEvent(new PopStateEvent('popstate'));
        expect(full()).toBeNull();
        // Nothing of it is left listening: a later Escape or Back finds nothing to close and breaks nothing.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        window.dispatchEvent(new PopStateEvent('popstate'));
        expect(root.hasAttribute('inert')).toBe(false);
    });

    it('two quick presses open one page, and it stays open', async () => {
        const root = oneGift(bareLink());
        const btn = buttonByText(root, t('link.qr.full'));
        btn.click();
        btn.click();
        await flush();
        expect(document.body.querySelectorAll('.qr-full').length).toBe(1);
        buttonByText(full()!, t('qr.close')).click();
        expect(full()).toBeNull();
        expect(root.hasAttribute('inert')).toBe(false);
    });

    it('asks for the screen to stay awake where the browser can, lets go on closing, and takes a refusal silently', async () => {
        const release = vi.fn(async () => undefined);
        const request = vi.fn(async (_kind: string) => ({ release }));
        Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
        const { openQrFull } = await lazy.full();
        const shut = openQrFull(bareLink());
        await flush();
        expect(request).toHaveBeenCalledWith('screen');
        shut();
        expect(release).toHaveBeenCalledTimes(1);

        request.mockImplementation(async () => {
            throw new DOMException('no', 'NotAllowedError');
        });
        const again = openQrFull(bareLink());
        await flush();
        expect(full()).not.toBeNull();
        again();
        expect(full()).toBeNull();
        Reflect.deleteProperty(navigator, 'wakeLock');
        // A browser that has no such thing at all.
        openQrFull(bareLink())();
        expect(full()).toBeNull();
    });

    it('is white and black whatever the wrapper wears, and is not part of what a receiver waits for', () => {
        const css = readFileSync(join(process.cwd(), 'src/styles/frame.css'), 'utf8');
        const rule = css.slice(css.indexOf('.qr-full {'), css.indexOf('}', css.indexOf('.qr-full {')));
        expect(rule).toContain('background: #ffffff');
        expect(rule).toContain('position: fixed');
        expect(css).toContain(':root.qr-full-on, :root.qr-full-on body { overflow: hidden; }');
        // The page and the card are named in the link box only as files to fetch at a press.
        const box = readFileSync(join(process.cwd(), 'src/ui/linkBox.ts'), 'utf8');
        expect(box).toContain("import('./qrCard')");
        expect(box).toContain("import('./qrFull')");
        for (const file of ['linkBox.ts', 'screens/qr.ts', 'screens/package.ts', 'screens/created.ts', 'screens/createdBatch.ts', 'screens/all.ts', 'screens/giver.ts']) {
            const src = readFileSync(join(process.cwd(), 'src/ui', file), 'utf8');
            expect(/from\s+'[^']*qr(Card|Full)'/.test(src), file).toBe(false);
        }
    });
});

describe('saving the QR card', () => {
    it('fetches the card\'s file only at the press of its own button', async () => {
        const card = fakeCard();
        const root = oneGift(riddleLink());
        await flush();
        expect(card.load).not.toHaveBeenCalled();
        buttonByText(root, t('link.qr.show')).click();
        buttonByText(root, t('link.qr.full')).click();
        await flush();
        expect(card.load).not.toHaveBeenCalled();
        buttonByText(full()!, t('qr.close')).click();
        buttonByText(root, t('link.card.save')).click();
        await flush();
        expect(card.load).toHaveBeenCalledTimes(1);
    });

    it('a link with a riddle is saved at once, with no warning, and says so', async () => {
        const card = fakeCard('downloaded');
        const root = oneGift(riddleLink());
        const box = root.querySelector('.qr-actions') as HTMLElement;
        buttonByText(box, t('link.card.save')).click();
        expect((box.querySelector('.qr-ask') as HTMLElement).hidden).toBe(true);
        await flush();
        expect(card.makeQrCard).toHaveBeenCalledWith({ link: riddleLink() });
        expect(card.giveQrCard).toHaveBeenCalledWith(card.png);
        expect(box.querySelector('[role="status"]')!.textContent).toBe(t('link.card.done'));
        // The picture is drawn once for a box: a second press hands the same one over.
        buttonByText(box, t('link.card.save')).click();
        await flush();
        expect(card.makeQrCard).toHaveBeenCalledTimes(1);
        expect(card.giveQrCard).toHaveBeenCalledTimes(2);
    });

    it('a link without a riddle is warned about first, in the open; cancel saves nothing, continue saves', async () => {
        const card = fakeCard('shared');
        const root = oneGift(bareLink());
        const box = root.querySelector('.qr-actions') as HTMLElement;
        const ask = box.querySelector('.qr-ask') as HTMLElement;
        const save = buttonByText(box, t('link.card.save'));
        expect(ask.hidden).toBe(true);
        save.click();
        await flush();
        expect(ask.hidden).toBe(false);
        expect(ask.querySelector('.warning')!.textContent).toBe(t('link.card.warn'));
        // Never folded away.
        expect(ask.closest('details')).toBeNull();
        expect(card.giveQrCard).not.toHaveBeenCalled();

        buttonByText(ask, t('link.card.cancel')).click();
        await flush();
        expect(ask.hidden).toBe(true);
        expect(card.giveQrCard).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(save);
        expect(box.querySelector('[role="status"]')!.textContent).toBe('');

        save.click();
        buttonByText(ask, t('link.card.go')).click();
        await flush();
        expect(ask.hidden).toBe(true);
        expect(card.giveQrCard).toHaveBeenCalledTimes(1);
        expect(box.querySelector('[role="status"]')!.textContent).toBe(t('link.shared'));
        expect(getMade()!.saved).toBe(false);
    });

    it('several gifts behind one link without a riddle are warned about too; an unreadable link is treated as a gift itself', async () => {
        fakeCard();
        const many = qrActions({ link: encodeLink({ version: 1, secret: SECRET, wrapper: 'signal', many: true }, ORIGIN) });
        const odd = qrActions({ link: 'https://egift.cash/#not-a-link' });
        document.body.append(many, odd);
        for (const box of [many, odd]) {
            buttonByText(box, t('link.card.save')).click();
            expect((box.querySelector('.qr-ask') as HTMLElement).hidden).toBe(false);
        }
        await flush();
    });

    it('a closed share sheet says nothing; a failure says so and the next press tries again', async () => {
        const closed = fakeCard('closed');
        const a = qrActions({ link: riddleLink() });
        document.body.append(a);
        buttonByText(a, t('link.card.save')).click();
        await flush();
        expect(closed.giveQrCard).toHaveBeenCalledTimes(1);
        expect(a.querySelector('[role="status"]')!.textContent).toBe('');
        vi.restoreAllMocks();

        vi.spyOn(lazy, 'card').mockRejectedValueOnce(new Error('offline'));
        const b = qrActions({ link: riddleLink() });
        document.body.append(b);
        buttonByText(b, t('link.card.save')).click();
        await flush();
        expect(b.querySelector('[role="status"]')!.textContent).toBe(t('link.card.fail'));
        const again = fakeCard('downloaded');
        buttonByText(b, t('link.card.save')).click();
        await flush();
        expect(again.giveQrCard).toHaveBeenCalledTimes(1);
        expect(b.querySelector('[role="status"]')!.textContent).toBe(t('link.card.done'));
    });

    it('the warning is a safety sentence every language must carry', () => {
        expect(SAFETY_KEYS).toContain('link.card.warn');
        setLang('vi');
        expect(t('link.card.warn')).toBe('Thiệp này chứa chính món quà. Ảnh đã lưu nằm trong thư viện ảnh và bản sao lưu của máy; ai xem được ảnh là lấy được quà.');
        expect(t('link.card.save')).toBe('Lưu thiệp QR');
        expect(t('link.qr.full')).toBe('QR toàn màn hình');
    });
});

describe('a dense code says so', () => {
    it('the rule: half a millimetre to a square, quiet zone included, up to a whole centimetre; nothing up to 4 cm', () => {
        expect(qrPrintCm(21)).toBeNull();
        expect(qrPrintCm(69)).toBeNull();
        expect(qrPrintCm(72)).toBeNull();
        expect(qrPrintCm(73)).toBe(5);
        expect(qrPrintCm(92)).toBe(5);
        expect(qrPrintCm(93)).toBe(6);
        expect(qrPrintCm(125)).toBe(7);
        expect(QR_QUIET).toBe(4);
    });

    it('a long link shows the line under the QR of the link box and on the full screen, with the figure of its own code', async () => {
        // A link to one gift, as long as one can be: the screen of one gift shows only a link that names that gift.
        const link = longOwnLink();
        const cm = qrPrintCm(qrMatrix(link).n)!;
        expect(cm).toBeGreaterThanOrEqual(5);
        const root = oneGift(link);
        buttonByText(root, t('link.qr.show')).click();
        const line = root.querySelector('.qr-panel .qr-dense') as HTMLElement;
        expect(line.textContent).toBe(t('qr.dense', { cm }));
        expect(line.previousElementSibling!.classList.contains('qr-wrap')).toBe(true);
        buttonByText(root, t('link.qr.full')).click();
        await flush();
        expect(full()!.querySelector('.qr-dense')!.textContent).toBe(t('qr.dense', { cm }));
        setLang('vi');
        expect(t('qr.dense', { cm: 6 })).toBe('Mã này dày. Nên in rộng từ 6 cm để dễ quét.');
    });

    it('a short link shows no such line, and neither does a panel that is not for printing', async () => {
        const root = oneGift(bareLink());
        buttonByText(root, t('link.qr.show')).click();
        expect(root.querySelector('.qr-panel .qr-svg')).not.toBeNull();
        expect(root.querySelector('.qr-dense')).toBeNull();
        buttonByText(root, t('link.qr.full')).click();
        await flush();
        expect(full()!.querySelector('.qr-dense')).toBeNull();
        expect(qrPanel({ text: longLink() }).querySelector('.qr-dense')).toBeNull();
        // The error correction stays at M: the same text gives the same size as before.
        expect(qrMatrix('x'.repeat(70)).n).toBe(37);
    });

    it('a row of several gifts says it under its own QR', () => {
        const gifts = [0, 1].map(i => {
            const secret = new Uint8Array(16).fill(i + 1);
            const key = plainGift(secret);
            // The spot is the gift's own: the screen funds nothing whose link names another place.
            const link = encodeLink({ version: 1, secret, wrapper: 'signal', wish: 'w'.repeat(180), riddle: 'r'.repeat(120), spot: key.pkh }, ORIGIN);
            return { name: '', key, place: key.place, sats: 2000n, link };
        });
        setBatch({ kind: 'links', gifts, wrapper: 'signal', riddle: 'r'.repeat(120), at: 1, saved: false, opened: false });
        const root = mount();
        const row = root.querySelector('.batch-row') as HTMLElement;
        buttonByText(row, t('link.qr.show')).click();
        expect(row.querySelector('.qr-dense')!.textContent).toBe(t('qr.dense', { cm: qrPrintCm(qrMatrix(gifts[0]!.link).n)! }));
    });
});

describe('the card, drawn', () => {
    type Call = { op: string; args: unknown[]; fill: string; font: string };
    /** A 2D context that draws nothing and keeps what it was asked to draw. */
    function fakeCanvas(): { calls: Call[]; blobs: number } {
        const out = { calls: [] as Call[], blobs: 0 };
        const ctx: Record<string, unknown> = { fillStyle: '', font: '', textAlign: '', textBaseline: '' };
        for (const op of ['fillRect', 'drawImage', 'fillText']) {
            ctx[op] = (...args: unknown[]) => void out.calls.push({ op, args, fill: String(ctx.fillStyle), font: String(ctx.font) });
        }
        // Eleven pixels to a letter: enough to tell a line that fits from one that does not.
        ctx.measureText = (s: string) => ({ width: [...s].length * 11 });
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as unknown as HTMLCanvasElement['getContext']);
        HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback, type?: string) {
            out.blobs++;
            cb(new Blob(['png'], { type: type ?? 'image/png' }));
        };
        return out;
    }
    /** The wrapper's still: arrives (320 x 400, as the files are) or fails. */
    function fakeStill(ok: boolean): { asked: string[] } {
        const asked: string[] = [];
        vi.stubGlobal(
            'Image',
            class {
                onload: (() => void) | null = null;
                onerror: (() => void) | null = null;
                naturalWidth = 320;
                naturalHeight = 400;
                set src(v: string) {
                    asked.push(v);
                    queueMicrotask(() => (ok ? this.onload?.() : this.onerror?.()));
                }
            },
        );
        return { asked };
    }
    const rects = (calls: Call[]): Call[] => calls.filter(c => c.op === 'fillRect' && c.fill === '#000000');

    it('is 1080 x 1350: the still across the top, then the name, the code in whole pixels, the line and the address', async () => {
        const { drawQrCard, CARD_W, CARD_H } = await import('./qrCard');
        const drawn = fakeCanvas();
        const still = fakeStill(true);
        const link = bareLink();
        const canvas = await drawQrCard({ link, name: 'Minh' });
        expect([CARD_W, CARD_H]).toEqual([1080, 1350]);
        expect([canvas.width, canvas.height]).toEqual([1080, 1350]);
        // White first, over the whole card.
        expect(drawn.calls[0]).toMatchObject({ op: 'fillRect', args: [0, 0, 1080, 1350], fill: '#ffffff' });
        // The wrapper's own small still, cut to cover the band.
        expect(still.asked).toEqual([expect.stringMatching(/^\/thumbs\/signal\.webp/)]);
        const img = drawn.calls.find(c => c.op === 'drawImage')!;
        expect(img.args.slice(5)).toEqual([0, 0, 1080, 556]);
        const [, sx, sy, sw, sh] = img.args as number[];
        expect(sw! / sh!).toBeCloseTo(1080 / 556, 5);
        expect(sx).toBeGreaterThanOrEqual(0);
        expect(sy! + sh!).toBeLessThanOrEqual(400);

        // The code: the same squares as the QR on the page, each a whole number of pixels at a whole pixel.
        const qr = qrMatrix(link);
        const total = qr.n + QR_QUIET * 2;
        const px = Math.round(470 / total);
        const dark = rects(drawn.calls);
        let squares = 0;
        for (const r of dark) {
            const [x, y, w, hgt] = r.args as number[];
            for (const v of [x, y, w, hgt]) expect(Number.isInteger(v)).toBe(true);
            expect(hgt).toBe(px);
            expect(w! % px).toBe(0);
            squares += w! / px;
        }
        let want = 0;
        for (let r = 0; r < qr.n; r++) for (let c = 0; c < qr.n; c++) if (qr.dark(r, c)) want++;
        expect(squares).toBe(want);
        // About 470 pixels wide with its quiet zone, in the middle of the card, under the band.
        const side = px * total;
        expect(Math.abs(side - 470)).toBeLessThanOrEqual(total / 2);
        const xs = dark.map(r => r.args[0] as number);
        const ys = dark.map(r => r.args[1] as number);
        expect(Math.min(...xs)).toBe(Math.round((1080 - side) / 2) + QR_QUIET * px);
        expect(Math.min(...ys)).toBeGreaterThan(556 + QR_QUIET * px);
        expect(Math.max(...ys) + px + QR_QUIET * px).toBeLessThan(1350);

        // The words, top to bottom, centred.
        const text = drawn.calls.filter(c => c.op === 'fillText');
        expect(text.map(c => c.args[0])).toEqual([t('link.card.to', { name: 'Minh' }), t('qr.scan'), 'egift.cash']);
        for (const c of text) expect(c.args[1]).toBe(540);
        const at = text.map(c => c.args[2] as number);
        expect(at[0]!).toBeGreaterThan(556);
        expect(at[0]!).toBeLessThan(Math.min(...ys));
        expect(at[1]!).toBeGreaterThan(Math.max(...ys) + px);
        expect(at[2]!).toBeGreaterThan(at[1]!);
        expect(at[2]!).toBeLessThan(1350);
        expect(text[0]!.font).toContain('54px');
        expect(text[2]!.font).toContain('33px');
    });

    it('the card of a timed gift prints when it opens, read from the link itself; a gift with no time prints no such line', async () => {
        const { drawQrCard } = await import('./qrCard');
        const { fmtWhen, aroundOf } = await import('./timedText');
        const drawn = fakeCanvas();
        fakeStill(true);
        const T = 1_798_761_600;
        await drawQrCard({ link: encodeLink({ version: 1, secret: SECRET, wrapper: 'signal', opensAt: T }, ORIGIN), name: 'Minh' });
        const lines = drawn.calls.filter(c => c.op === 'fillText').map(c => c.args[0]);
        expect(lines).toEqual([t('link.card.to', { name: 'Minh' }), t('qr.scan'), t('timed.opens', { time: fmtWhen(aroundOf(T)) }), 'egift.cash']);
        // The time the gift is said to open around: fifty minutes after its lock time, with the year.
        expect(aroundOf(T)).toBe(T + 3000);
        expect(lines[2]).toContain('2027');
        // Everything still stands on the card.
        const at = drawn.calls.filter(c => c.op === 'fillText').map(c => c.args[2] as number);
        expect(Math.max(...at)).toBeLessThan(1350);
        drawn.calls.length = 0;
        await drawQrCard({ link: bareLink(), name: 'Minh' });
        expect(drawn.calls.filter(c => c.op === 'fillText').map(c => c.args[0])).toEqual([t('link.card.to', { name: 'Minh' }), t('qr.scan'), 'egift.cash']);
    });

    it('speaks the page\'s language, leaves the name line out when there is no name, and cuts a name too long for the card', async () => {
        const { drawQrCard } = await import('./qrCard');
        const drawn = fakeCanvas();
        fakeStill(true);
        setLang('vi');
        await drawQrCard({ link: bareLink(), name: ' Minh ' });
        expect(drawn.calls.filter(c => c.op === 'fillText').map(c => c.args[0])).toEqual(['Gửi Minh', 'Quét mã để mở quà', 'egift.cash']);
        drawn.calls.length = 0;
        await drawQrCard({ link: bareLink() });
        expect(drawn.calls.filter(c => c.op === 'fillText').map(c => c.args[0])).toEqual(['Quét mã để mở quà', 'egift.cash']);
        drawn.calls.length = 0;
        await drawQrCard({ link: bareLink(), name: 'N'.repeat(200) });
        const name = drawn.calls.find(c => c.op === 'fillText')!.args[0] as string;
        expect(name.endsWith('…')).toBe(true);
        expect([...name].length * 11).toBeLessThanOrEqual(960);
    });

    it('a still that does not arrive leaves a band in the wrapper\'s own backdrop colour', async () => {
        const { drawQrCard } = await import('./qrCard');
        const drawn = fakeCanvas();
        fakeStill(false);
        await drawQrCard({ link: bareLink() });
        expect(drawn.calls.some(c => c.op === 'drawImage')).toBe(false);
        expect(drawn.calls[1]).toMatchObject({ op: 'fillRect', args: [0, 0, 1080, 556], fill: '#060A12' });
    });

    it('the longest link still fits: larger than the usual width, whole pixels, inside the card', async () => {
        const { drawQrCard, squarePx } = await import('./qrCard');
        const drawn = fakeCanvas();
        fakeStill(true);
        const link = longLink();
        const qr = qrMatrix(link);
        const total = qr.n + QR_QUIET * 2;
        await drawQrCard({ link });
        const dark = rects(drawn.calls);
        const px = dark[0]!.args[3] as number;
        expect(px).toBeGreaterThanOrEqual(4);
        expect(px * total).toBeGreaterThan(470);
        const ys = dark.map(r => r.args[1] as number);
        expect(Math.min(...ys) - QR_QUIET * px).toBeGreaterThanOrEqual(556);
        const words = drawn.calls.filter(c => c.op === 'fillText').map(c => c.args[2] as number);
        expect(Math.max(...ys) + px + QR_QUIET * px).toBeLessThanOrEqual(words[0]!);
        expect(words[1]!).toBeLessThan(1350 - 22);
        // The rule by itself: the meant width when squares stay large, all the room when they would be small.
        expect(squarePx(45, 600)).toBe(10);
        expect(squarePx(109, 616)).toBe(5);
        expect(squarePx(109, 534)).toBe(4);
        expect(squarePx(400, 300)).toBe(1);
    });

    it('goes to the share sheet on a phone that takes files, and is a download named egift-qr.png anywhere else', async () => {
        const { giveQrCard, makeQrCard } = await import('./qrCard');
        const drawn = fakeCanvas();
        fakeStill(true);
        const png = await makeQrCard({ link: bareLink() });
        expect(drawn.blobs).toBe(1);
        expect(png.type).toBe('image/png');

        const clicked: { name: string; href: string }[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            // In the page when pressed, as a phone needs it.
            expect(this.isConnected).toBe(true);
            clicked.push({ name: this.download, href: this.getAttribute('href') ?? '' });
        });
        URL.createObjectURL = vi.fn(() => 'blob:card');
        URL.revokeObjectURL = vi.fn();
        const share = vi.fn(async (_data: { files?: File[] }) => undefined);
        const canShare = vi.fn((_data: { files?: File[] }) => true);
        const coarse = (yes: boolean): void => void vi.stubGlobal('matchMedia', (q: string) => ({ matches: yes && q === '(pointer: coarse)' }));
        Object.defineProperty(navigator, 'share', { configurable: true, value: share });
        Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

        // A desk: a download, whatever the browser could share.
        coarse(false);
        expect(await giveQrCard(png)).toBe('downloaded');
        expect(share).not.toHaveBeenCalled();
        expect(clicked).toEqual([{ name: 'egift-qr.png', href: 'blob:card' }]);
        expect(document.querySelector('a')).toBeNull();
        expect(document.querySelector('img')).toBeNull();

        // A phone: the file alone, and never the link as text beside it.
        coarse(true);
        expect(await giveQrCard(png)).toBe('shared');
        const data = share.mock.calls[0]![0];
        expect(Object.keys(data)).toEqual(['files']);
        expect(data.files![0]!.name).toBe('egift-qr.png');
        expect(data.files![0]!.type).toBe('image/png');
        expect(clicked.length).toBe(1);

        // The sheet closed by the person: nothing is saved, nothing is downloaded behind their back.
        share.mockRejectedValueOnce(new DOMException('closed', 'AbortError'));
        expect(await giveQrCard(png)).toBe('closed');
        expect(clicked.length).toBe(1);
        // Refused by the browser: the download still works.
        share.mockRejectedValueOnce(new DOMException('too late', 'NotAllowedError'));
        expect(await giveQrCard(png)).toBe('downloaded');
        expect(clicked.length).toBe(2);
        // A phone that shares no files.
        canShare.mockReturnValue(false);
        expect(await giveQrCard(png)).toBe('downloaded');
        expect(clicked.length).toBe(3);
        Reflect.deleteProperty(navigator, 'share');
        Reflect.deleteProperty(navigator, 'canShare');
    });

    it('never shows the picture through an <img>, and is drawn without a library', () => {
        const src = readFileSync(join(process.cwd(), 'src/ui/qrCard.ts'), 'utf8');
        expect(src).not.toMatch(/createElement\('img'\)|h\('img'/);
        expect(src).not.toContain('toDataURL');
        // The one picture it loads is the wrapper's own still, from the page's own address.
        expect(src.match(/\.src = /g)).toEqual(['.src = ']);
        const imports = [...src.matchAll(/from '([^']+)'/g)].map(m => m[1]!);
        expect(imports.every(p => p.startsWith('.'))).toBe(true);
    });
});

describe('the QR in a tab of its own', () => {
    /** A blank tab as a browser would hand one over: a document of its own, and a way to close it. */
    function fakeTab() {
        const doc = document.implementation.createHTMLDocument('');
        const tab = { document: doc, closed: false, close: vi.fn(() => void (tab.closed = true)) };
        return tab;
    }

    it('is asked for in the press itself and drawn there: the page behind is left as it was, and the link is in no address', async () => {
        const tab = fakeTab();
        const open = vi.mocked(window.open).mockReturnValue(tab as unknown as Window);
        const root = oneGift(riddleLink());
        const wrap = root.querySelector('.linkbox-wrap') as HTMLElement;
        buttonByText(wrap, t('link.qr.full')).click();
        // Asked for before anything was waited for, blank, in a new tab; the link is not part of what was asked.
        expect(open).toHaveBeenCalledTimes(1);
        expect(open.mock.calls[0]).toEqual(['', '_blank']);
        for (let i = 0; i < 200 && tab.document.querySelector('.qr-full') === null; i++) await new Promise(r => setTimeout(r, 5));
        const page = tab.document.querySelector('.qr-full') as HTMLElement;
        expect(page.querySelector('svg')).not.toBeNull();
        expect(page.textContent).toContain(t('qr.scan'));
        expect(tab.document.title).toBe(t('link.qr.full'));
        // Nothing is laid over the gift's own page, and nothing of it is made unreachable.
        expect(full()).toBeNull();
        expect(document.documentElement.classList.contains('qr-full-on')).toBe(false);
        expect([...document.body.children].some(el => el.hasAttribute('inert'))).toBe(false);
        expect(getMade()!.saved).toBe(false);
        // Its one control, and Escape, close the tab.
        (page.querySelector('.qr-full-close') as HTMLButtonElement).click();
        expect(tab.close).toHaveBeenCalledTimes(1);
        tab.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(tab.close).toHaveBeenCalledTimes(2);
    });

    it('where the browser gives no tab, the QR is laid over the page as before', async () => {
        const root = oneGift(riddleLink());
        buttonByText(root.querySelector('.linkbox-wrap') as HTMLElement, t('link.qr.full')).click();
        for (let i = 0; i < 200 && full() === null; i++) await new Promise(r => setTimeout(r, 5));
        expect(full()).not.toBeNull();
        expect(full()!.getAttribute('role')).toBe('dialog');
    });
});

