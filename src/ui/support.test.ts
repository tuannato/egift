/**
 * "Support eGift": the card on the shop's home page, the page it opens, the payment request it builds, and where it
 * must never be (a gift's own screens, the shop's first load).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
vi.mock('./screens/qr', async orig => {
    const real = await orig<typeof import('./screens/qr')>();
    return { ...real, qrPanel: vi.fn(real.qrPanel) };
});

import { createDemoChain, encodeLink, newSecret } from '../core';
import { SUPPORT_ADDRESS } from '../core/donation';
import '../i18n/all';
import { getLang, t, tables_forTest } from '../i18n';
import { qrPanel } from './screens/qr';
import { resetSupport, supportView } from './support';
import { boot, buttonByText, flush, resetPage, stubClipboard, type, type Booted } from './testkit';
import { plainGift } from '../core/testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    resetSupport();
    vi.clearAllMocks();
});
afterEach(() => {
    app?.stop();
    app = null;
    vi.restoreAllMocks();
});

const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
const WEB_1000 = 'https://cashtab.com/#/send?bip21=ecash:qpx5prg4egjlzyke989u3n8vj46996y59cavnw7vzp?amount=1000.00';
async function until(fn: () => boolean, ms = 8000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
/** The shop, then its support page, once the page's own file has arrived. */
async function openSupport(): Promise<HTMLElement> {
    app = boot(undefined, { stay: true });
    buttonByText(main(app), t('support.open')).click();
    await until(() => main(app!).querySelector('#s-amount') !== null);
    return main(app);
}
const amountOf = (root: ParentNode) => root.querySelector('#s-amount') as HTMLInputElement;
const sendOf = (root: ParentNode) => buttonByText(root, t('support.send'));
const appOf = (root: ParentNode) => buttonByText(root, t('created.fund.app'));
const qrOf = (root: ParentNode) => buttonByText(root, t('created.fund.qr'));
const copyOf = (root: ParentNode) => buttonByText(root, t('support.copy'));
/** Every word and every attribute of what is drawn: where a button or an address could hide. */
function everything(root: Element): string {
    const parts = [root.textContent ?? ''];
    for (const el of root.querySelectorAll('*')) for (const a of el.getAttributeNames()) parts.push(el.getAttribute(a) ?? '');
    return parts.join('\n');
}
/** Nothing of the support page is on screen. */
function noSupport(root: Element): void {
    const all = everything(root);
    expect(all).not.toContain(SUPPORT_ADDRESS);
    expect(all).not.toContain(t('support.open'));
    expect(all).not.toContain(t('support.title'));
    expect(all).not.toContain(t('support.send'));
    expect(root.querySelector('.chip--support, #s-amount')).toBeNull();
}

describe('the card on the home page', () => {
    it('stands after "Things to remember" and before what is not built yet, claims nothing free beyond the wrappers, and opens its page', async () => {
        app = boot(undefined, { stay: true });
        const titles = [...main(app).querySelectorAll('.home-cards .home-card-title')].map(x => x.textContent);
        const at = titles.indexOf(t('support.title'));
        expect(at).toBeGreaterThan(0);
        expect(titles[at - 1]).toBe(t('home.card.safe'));
        expect(titles[at + 1]).toBe(t('home.soon'));
        const card = main(app).querySelectorAll('.home-cards .home-card')[at] as HTMLElement;
        expect(card.textContent).toContain(t('support.card.line'));
        expect(t('support.card.line')).not.toMatch(/eGift is free/i);
        // The page is not there until it is asked for.
        expect(main(app).querySelector('#s-amount')).toBeNull();
        buttonByText(card, t('support.open')).click();
        expect(main(app).querySelector('.home-title')!.textContent).toBe(t('support.title'));
        await until(() => main(app!).querySelector('#s-amount') !== null);
        // And back to the shelf, the way every page of the counter goes back.
        (main(app).querySelector('.home-back') as HTMLButtonElement).click();
        expect(main(app).querySelector('#s-amount')).toBeNull();
        expect(main(app).textContent).toContain(t('home.title'));
    });
});

describe('the support page', () => {
    it('renders: the lead, the warning against scams, the amount and its three presets, the roads, the whole address', async () => {
        const m = await openSupport();
        expect(m.textContent).toContain(t('support.lead'));
        const warn = m.querySelector('.warning.danger.scam') as HTMLElement;
        expect(warn.textContent).toBe(t('support.scam'));
        expect(m.querySelector('label[for="s-amount"]')).not.toBeNull();
        expect(amountOf(m).getAttribute('inputmode')).toBe('decimal');
        expect(amountOf(m).getAttribute('aria-describedby')).toBe('s-amount-msg');
        const chips = [...m.querySelectorAll('.chip--support')];
        // The figure alone on the chip, so that three fit on one row of a narrow phone; the unit is heard all the same.
        expect(chips.map(c => c.textContent)).toEqual(['1,000', '10,000', '100,000']);
        expect(chips.map(c => c.getAttribute('aria-label'))).toEqual(['1,000 XEC', '10,000 XEC', '100,000 XEC']);
        expect(chips[0]!.closest('[role="group"]')!.getAttribute('aria-label')).toBe(t('support.chips.label'));
        // The web wallet is the first road here; the others stack under it, full width, so no label breaks mid-phrase.
        expect(sendOf(m).className).toBe('btn btn-primary');
        for (const b of [appOf(m), qrOf(m), copyOf(m)]) {
            expect(b.className).toBe('btn btn-secondary btn-small');
            expect(b.parentElement!.className).toBe('btn-col');
        }
        expect(qrOf(m).getAttribute('aria-controls')).toBe(m.querySelector('.qr-host')!.id);
        expect(m.querySelector('.support-addr')!.textContent).toBe(SUPPORT_ADDRESS);
        expect(m.textContent).toContain(t('support.nothing'));
        // Nothing typed yet: nothing can be sent, and the reason is said in words; the address can still be copied.
        expect(sendOf(m).disabled).toBe(true);
        expect(appOf(m).disabled).toBe(true);
        expect(qrOf(m).disabled).toBe(true);
        expect(copyOf(m).disabled).toBe(false);
        expect(m.querySelector('#s-why')!.textContent).toBe(t('support.err.empty'));
    });

    it('a preset puts its figure in the field as plain digits, is shown pressed, and sends exactly that amount', async () => {
        const m = await openSupport();
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const chips = [...m.querySelectorAll('.chip--support')] as HTMLButtonElement[];
        const want = ['1000', '10000', '100000'];
        for (const [i, chip] of chips.entries()) {
            chip.click();
            expect(amountOf(m).value).toBe(want[i]);
            expect(chips.map(c => c.getAttribute('aria-pressed'))).toEqual(chips.map((_, j) => String(j === i)));
            expect(sendOf(m).disabled).toBe(false);
            sendOf(m).click();
            expect(open).toHaveBeenLastCalledWith(`https://cashtab.com/#/send?bip21=${SUPPORT_ADDRESS}?amount=${want[i]}.00`, '_blank', 'noopener,noreferrer');
        }
    });

    it('a preset, tapped or pressed from a keyboard, fills the field and keeps the focus on itself, shown pressed: no focus goes to the field, so no keyboard comes up', async () => {
        const m = await openSupport();
        const chips = [...m.querySelectorAll('.chip--support')] as HTMLButtonElement[];
        for (const how of [new MouseEvent('click', { bubbles: true, detail: 1 }), new MouseEvent('click', { bubbles: true, detail: 0 })]) {
            chips[0]!.focus();
            chips[0]!.dispatchEvent(how);
            expect(amountOf(m).value).toBe('1000');
            expect(document.activeElement).toBe(chips[0]);
            expect(chips[0]!.getAttribute('aria-pressed')).toBe('true');
            type(amountOf(m), '');
        }
    });

    it('1,000 XEC: the web road is exactly the one request, opened in the same press (iOS opens nothing after a wait)', async () => {
        const m = await openSupport();
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        type(amountOf(m), '1000');
        sendOf(m).click();
        // Nothing awaited between the press and the window.
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(WEB_1000, '_blank', 'noopener,noreferrer');
        // Thanks, without saying anything arrived.
        expect(m.textContent).toContain(t('support.thanks'));
        const said = [...m.querySelectorAll('p')].find(p => p.textContent === t('support.thanks'))!;
        expect(said.getAttribute('role')).toBe('status');
        // The sum is said in the page's own way of writing numbers, beside the button.
        expect(m.textContent).toContain(t('support.sum', { amount: '1,000' }));
        // The app road carries the same request (with no `b` away from Android).
        appOf(m).click();
        expect(open).toHaveBeenLastCalledWith(`https://pay.e.cash/?bip21=${SUPPORT_ADDRESS}?amount=1000.00`, '_blank', 'noopener,noreferrer');
    });

    it('a bad amount disables sending and says why; copying the address stays possible', async () => {
        const m = await openSupport();
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const cases: [string, string][] = [
            ['5', t('support.err.min', { min: '5.46' })],
            ['5.45', t('support.err.min', { min: '5.46' })],
            ['20000000', t('support.err.max', { max: '10,000,000' })],
            ['abc', t('create.err.nan')],
            ['10.1234', t('create.err.decimals')],
            ['1,000', t('create.err.ambiguous', { plain: '1000' })],
            // Past the whole supply: said as this page's ceiling, not as "not an amount".
            ['999999999999999', t('support.err.max', { max: '10,000,000' })],
        ];
        for (const [typed, why] of cases) {
            type(amountOf(m), typed);
            for (const b of [sendOf(m), appOf(m), qrOf(m)]) expect(b.disabled, typed).toBe(true);
            expect(copyOf(m).disabled).toBe(false);
            expect(m.querySelector('#s-amount-msg')!.textContent, typed).toBe(why);
            // Said once, under the field: the line under the buttons speaks only for an empty field.
            expect(m.querySelector('#s-why')!.textContent, typed).toBe('');
            expect(sendOf(m).getAttribute('aria-describedby')).toBe('s-amount-msg s-why');
            expect(amountOf(m).getAttribute('aria-invalid')).toBe('true');
            sendOf(m).click();
        }
        expect(open).not.toHaveBeenCalled();
        // The least amount a wallet sends is enough.
        type(amountOf(m), '5.46');
        expect(sendOf(m).disabled).toBe(false);
        sendOf(m).click();
        expect(open).toHaveBeenCalledWith(`https://cashtab.com/#/send?bip21=${SUPPORT_ADDRESS}?amount=5.46`, '_blank', 'noopener,noreferrer');
    });

    it('in Vietnamese: the presets send exactly their amount, "10.000" is refused as ambiguous, "10,5" is ten and a half', async () => {
        resetPage('vi');
        expect(getLang()).toBe('vi');
        const m = await openSupport();
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const chips = [...m.querySelectorAll('.chip--support')] as HTMLButtonElement[];
        expect(chips.map(c => c.textContent)).toEqual(['1.000', '10.000', '100.000']);
        for (const [i, sats] of ['1000', '10000', '100000'].entries()) {
            chips[i]!.click();
            sendOf(m).click();
            expect(open).toHaveBeenLastCalledWith(`https://cashtab.com/#/send?bip21=${SUPPORT_ADDRESS}?amount=${sats}.00`, '_blank', 'noopener,noreferrer');
        }
        type(amountOf(m), '10.000');
        expect(sendOf(m).disabled).toBe(true);
        expect(m.querySelector('#s-amount-msg')!.textContent).toBe(t('create.err.ambiguous', { plain: '10000' }));
        type(amountOf(m), '10,5');
        sendOf(m).click();
        expect(open).toHaveBeenLastCalledWith(`https://cashtab.com/#/send?bip21=${SUPPORT_ADDRESS}?amount=10.50`, '_blank', 'noopener,noreferrer');
        expect(m.textContent).toContain(t('support.thanks'));
    });

    it('the QR holds the request itself, is drawn again when the amount changes, and is put away when it is not an amount', async () => {
        const m = await openSupport();
        type(amountOf(m), '1000');
        qrOf(m).click();
        expect(qrOf(m).getAttribute('aria-expanded')).toBe('true');
        expect(vi.mocked(qrPanel)).toHaveBeenLastCalledWith({ text: `${SUPPORT_ADDRESS}?amount=1000.00`, title: t('support.qr.title') });
        expect(m.querySelector('.qr-host .qr-svg')).not.toBeNull();
        // Typing: drawn again once the typing rests, with the new amount.
        type(amountOf(m), '2500');
        await until(() => vi.mocked(qrPanel).mock.lastCall?.[0].text === `${SUPPORT_ADDRESS}?amount=2500.00`);
        expect(m.querySelectorAll('.qr-host .qr-panel').length).toBe(1);
        // A preset redraws at once.
        (m.querySelector('.chip--support') as HTMLButtonElement).click();
        expect(vi.mocked(qrPanel).mock.lastCall?.[0].text).toBe(`${SUPPORT_ADDRESS}?amount=1000.00`);
        // Not an amount: the code is put away at once, never left showing the old request.
        type(amountOf(m), '1.000');
        expect(m.querySelector('.qr-host')!.childElementCount).toBe(0);
        expect(qrOf(m).getAttribute('aria-expanded')).toBe('false');
        await new Promise(r => setTimeout(r, 200));
        expect(m.querySelector('.qr-host')!.childElementCount).toBe(0);
    });

    it('copies the whole address, whatever the amount says', async () => {
        const clip = stubClipboard();
        const m = await openSupport();
        type(amountOf(m), 'nonsense');
        copyOf(m).click();
        await until(() => (m.querySelector('.ref-said')?.textContent ?? '') !== '');
        expect(m.querySelector('.ref-said')!.textContent).toBe(t('link.copied'));
        expect(clip.written).toEqual([SUPPORT_ADDRESS]);
    });

    it('keeps what was typed for the visit only, in memory: back to the shelf and in again, the figure is still there', async () => {
        const m = await openSupport();
        type(amountOf(m), '4242');
        (m.querySelector('.home-back') as HTMLButtonElement).click();
        buttonByText(main(app!), t('support.open')).click();
        expect(amountOf(main(app!)).value).toBe('4242');
        expect(sendOf(main(app!)).disabled).toBe(false);
    });

    it('on Android the app takes the request first, and asks to come back to the browser', () => {
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const host = document.createElement('div');
        document.body.append(host);
        host.append(...supportView('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36'));
        expect(appOf(host).className).toBe('btn btn-primary');
        expect(sendOf(host).className).toBe('btn btn-secondary btn-small');
        type(amountOf(host), '1000');
        appOf(host).click();
        expect(open).toHaveBeenCalledWith(`https://pay.e.cash/?bip21=${SUPPORT_ADDRESS}?amount=1000.00&b=1`, '_blank', 'noopener,noreferrer');
        expect(host.textContent).not.toContain(t('support.inapp'));
    });

    it('inside another app\'s browser, copying the address comes first, with a line that says why', () => {
        const host = document.createElement('div');
        document.body.append(host);
        host.append(...supportView('Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36 Zalo iOS/1.0'));
        expect(copyOf(host).className).toBe('btn btn-primary');
        expect(sendOf(host).className).toBe('btn btn-secondary btn-small');
        expect(host.textContent).toContain(t('support.inapp'));
        // Copy is never held back, so the reason stands under the roads it is about, not under Copy.
        const why = host.querySelector('#s-why')!;
        expect(why.textContent).toBe(t('support.err.empty'));
        expect(copyOf(host).parentElement!.contains(why)).toBe(false);
        expect(why.previousElementSibling!.className).toBe('btn-col');
    });
});

describe('the warning against scams, in every language', () => {
    it('opens with the very sentence a gift\'s receiver reads, and stays short', () => {
        for (const [lang, table] of Object.entries(tables_forTest())) {
            const receiver = table['pkg.empty.scam'];
            // Thai marks the end of a sentence with a space; the others with a full stop.
            const first = lang === 'th' ? receiver.split(' ')[0]! : receiver.split(/(?<=[.。])\s*/)[0]!;
            expect(table['support.scam'].startsWith(first), lang).toBe(true);
            expect(table['support.scam'].length, lang).toBeLessThan(220);
        }
    });
});

describe('where the support page never is', () => {
    it('a gift link: closed, opened and taken home, no screen of the receiver names the donation or its address', async () => {
        const secret = newSecret();
        const key = plainGift(secret);
        const url = encodeLink({ version: 1, secret, wrapper: 'lixi' }, location.origin);
        const chain = createDemoChain({ delayMs: 5 });
        chain.fund(key.address, 50_000n);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(chain);
        await until(() => app!.root.querySelector('.tap') !== null);
        noSupport(app.root);
        (app.root.querySelector('.tap') as HTMLButtonElement).click();
        await flush(12);
        [...app.root.querySelectorAll('button')].find(b => b.textContent === t('common.skip'))?.click();
        await flush(12);
        noSupport(app.root);
        buttonByText(main(app), t('pkg.take')).click();
        await flush();
        expect(main(app).querySelector('#th-addr')).not.toBeNull();
        noSupport(app.root);
    });

    it('a gift link with nothing in it: the warning against paying is there, and no way to pay', async () => {
        const secret = newSecret();
        const url = encodeLink({ version: 1, secret, wrapper: 'lixi' }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(createDemoChain({ delayMs: 5 }));
        await until(() => (app!.root.textContent ?? '').includes(t('pkg.empty.scam')));
        noSupport(app.root);
    });
});

describe('the support page in the source', () => {
    const src = (f: string): string => readFileSync(join(process.cwd(), 'src', f), 'utf8');
    /** The modules a file loads at once: every `import … from` that is not for types only. */
    const staticImports = (s: string): string[] => [...s.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)].map(m => m[1]!);
    /** What would pull the signing library, or the whole core, into a file the shop loads. */
    const HEAVY = /(?:^|\/)(?:core|core\/index|core\/bip21|core\/tx|core\/lock|core\/stamp|ecash-lib|linkBox|copyRef|screens\/qr|support)$/;

    it('the shop loads the support page only when it is opened: home.ts names it in a dynamic import and nowhere else', () => {
        const home = src('ui/screens/home.ts');
        expect(staticImports(home).filter(m => HEAVY.test(m))).toEqual([]);
        expect(home).toContain("import('../support')");
        // No other file of the page loads it at all.
        const all = [...src('main.ts').matchAll(/from '([^']+)'/g)].map(m => m[1]);
        expect(all.some(m => /support/.test(m!))).toBe(false);
        for (const f of ['ui/app.ts', 'heavy.ts', 'ui/screens/all.ts', 'ui/screens/package.ts', 'ui/screens/takeHome.ts', 'ui/screens/switch.ts', 'ui/guardReceiver.ts', 'ui/receiverBoard.ts', 'ui/screens/created.ts', 'ui/screens/createdBatch.ts', 'ui/screens/giver.ts']) {
            const s = src(f);
            expect(/['/]support['.]|SUPPORT_ADDRESS/.test(s), f).toBe(false);
        }
    });

    it('the support page and what it reads never reach the signing library or the whole core', () => {
        expect(staticImports(src('ui/support.ts')).filter(m => HEAVY.test(m) && m !== './screens/qr')).toEqual([]);
        // What it shares with the gift screens imports nothing at run time.
        expect(staticImports(src('core/roads.ts'))).toEqual([]);
        expect(staticImports(src('ui/copy.ts'))).toEqual([]);
        // The QR file it draws with reads only the QR library, the page's builder and its words.
        expect(staticImports(src('ui/screens/qr.ts')).sort()).toEqual(['../../i18n', '../dom', 'qrcode-generator']);
        // Its request names the donation address and an amount, with no data and no second output.
        const s = src('ui/support.ts');
        expect(s).toContain('roads(`${SUPPORT_ADDRESS}?amount=${bip21Amount(sats)}`)');
        expect(/op_return|&addr=/.test(s)).toBe(false);
    });

    it('nothing that reads prices or fees reads the donation address', () => {
        for (const f of ['core/bip21.ts', 'wrappers/meta.ts', 'ui/guardGiver.ts', 'ui/screens/created.ts', 'ui/screens/createdBatch.ts', 'ui/screens/giver.ts']) expect(src(f), f).not.toContain('SUPPORT_ADDRESS');
        const fee = readFileSync(join(process.cwd(), 'server/guard/fee.ts'), 'utf8');
        expect(fee).not.toContain('SUPPORT_ADDRESS');
        expect(fee).not.toContain('qpx5prg4egjlzyke989u3n8vj46996y59cavnw7vzp');
    });
});
