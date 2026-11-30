import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: vi.fn(fakeMountStage) };
});

import { deriveKey, encodeLink, formatXec, newSecret, riddleRoot, takeFeeEstimate } from '../core';
import { t } from '../i18n';
import { mountStage } from '../stage';
import { CALM_PARALLAX } from './stageCard';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => resetPage('en'));
afterEach(() => {
    app?.stop();
    app = null;
    vi.restoreAllMocks();
});

const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
function openAt(frag: string): Booted {
    history.replaceState(null, '', '/' + frag);
    app = boot();
    return app;
}
function plainLink() {
    const secret = newSecret();
    const key = deriveKey(secret);
    const link = encodeLink({ version: 1, secret, wrapper: 'lixi', wish: 'hi' }, location.origin);
    return { key, frag: link.slice(link.indexOf('#')) };
}
const until = async (ok: () => boolean): Promise<void> => {
    for (let i = 0; i < 300 && !ok(); i++) await new Promise(r => setTimeout(r, 10));
};

describe('small things said or put right', () => {
    it('a gift screen plays a share of the wrapper\'s parallax; the create step plays all of it', async () => {
        const asked = (): (number | undefined)[] => vi.mocked(mountStage).mock.calls.map(c => c[2].parallax);
        vi.mocked(mountStage).mockClear();
        const l = plainLink();
        const a = openAt(l.frag);
        a.chain.fund(l.key.address, 8888n);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(asked().length).toBeGreaterThan(0);
        expect(asked().every(p => p === CALM_PARALLAX)).toBe(true);
        expect(CALM_PARALLAX).toBeGreaterThan(0);
        expect(CALM_PARALLAX).toBeLessThan(0.5);
        a.stop();
        vi.mocked(mountStage).mockClear();
        history.replaceState(null, '', '/');
        app = boot();
        await flush();
        expect(asked().length).toBeGreaterThan(0);
        expect(asked().every(p => p === undefined)).toBe(true);
    });

    it('the token option says where the token comes from; "token only" says it in its own note instead', async () => {
        app = boot();
        await flush();
        (app.root.querySelector('.opt-btn[data-opt="token"]') as HTMLButtonElement).click();
        const panel = app.root.querySelector('.opt-panel[data-opt="token"]') as HTMLElement;
        const next = [...panel.querySelectorAll('p')].find(p => p.textContent === t('create.token.next')) as HTMLElement;
        expect(next.hidden).toBe(false);
        buttonByText(panel, t('create.tokenonly')).click();
        expect(next.hidden).toBe(true);
        expect(panel.textContent).toContain(t('create.tokenonly.note', { min: '10' }).slice(0, 20));
    });

    it('the read-back of one gift says the fee is in its figure when the giver covers it', async () => {
        app = boot();
        await flush();
        const submit = (): void => (app!.root.querySelector('button[type=submit]') as HTMLButtonElement).click();
        const feeLine = t('people.confirm.fee', { fee: formatXec(takeFeeEstimate(), 'en') });
        type(app.root.querySelector('#f-amount') as HTMLInputElement, '888');
        const cover = app.root.querySelector('#f-fee') as HTMLInputElement;
        if (!cover.checked) cover.click();
        expect(cover.checked).toBe(true);
        (app.root.querySelector('#f-confirm') as HTMLInputElement).click();
        submit();
        const step = app.root.querySelector('.confirm-step') as HTMLElement;
        expect(step.textContent).toContain(t('create.confirm.body', { amount: formatXec(88800n + takeFeeEstimate(), 'en'), wrapper: 'Transmission' }));
        expect(step.textContent).toContain(feeLine);
        // Without the fee covered the figure is the one typed, and nothing is said of a fee.
        buttonByText(step, t('create.confirm.cancel')).click();
        cover.click();
        submit();
        const plain = app.root.querySelector('.confirm-step') as HTMLElement;
        expect(plain.textContent).toContain(t('create.confirm.body', { amount: '888', wrapper: 'Transmission' }));
        expect(plain.textContent).not.toContain(feeLine);
    });

    it('a gift that is not funded yet can be looked at again by a press, and shows once the money is in', async () => {
        const l = plainLink();
        const a = openAt(l.frag);
        await flush();
        expect(main(a).textContent).toContain(t('pkg.empty'));
        const again = buttonByText(main(a), t('take.check'));
        a.chain.fund(l.key.address, 8888n);
        again.click();
        await until(() => main(a).querySelector('.tap') !== null);
        expect(main(a).querySelector('.tap')).not.toBeNull();
        expect(main(a).textContent).not.toContain(t('pkg.empty.next'));
    });

    it('a locked gift that is not funded yet has the same press', async () => {
        const secret = newSecret();
        const key = deriveKey(await riddleRoot(secret, 'cat'));
        const link = encodeLink({ version: 1, secret, wrapper: 'lixi', riddle: 'q?', spot: key.pkh }, location.origin);
        const a = openAt(link.slice(link.indexOf('#')));
        await until(() => main(a).textContent!.includes(t('pkg.empty.next')));
        const read = vi.spyOn(a.chain, 'read');
        buttonByText(main(a), t('take.check')).click();
        await until(() => read.mock.calls.length > 0);
        expect(read).toHaveBeenCalledWith(key.address);
        // Funded: the question comes back.
        a.chain.fund(key.address, 8888n);
        buttonByText(main(a), t('take.check')).click();
        await until(() => main(a).querySelector('#rd-answer') !== null);
        expect(main(a).querySelector('#rd-answer')).not.toBeNull();
    });

    it('opening the take-home panel puts the focus on its title; once the gift is home the title is gone and what was remembered is said before the way to undo it', async () => {
        const l = plainLink();
        const a = openAt(l.frag);
        a.chain.fund(l.key.address, 8888n);
        await flush();
        (a.root.querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        const title = main(a).querySelector('.panel-take .panel-title') as HTMLElement;
        expect(title.hidden).toBe(false);
        expect(document.activeElement).toBe(title);
        // No field has the focus: no keyboard comes up.
        expect(document.activeElement).not.toBe(main(a).querySelector('#th-addr'));

        type(main(a).querySelector('#th-addr') as HTMLInputElement, deriveKey(newSecret()).address);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main(a).querySelector('.done-mark') !== null);
        expect((main(a).querySelector('.panel-take .panel-title') as HTMLElement).hidden).toBe(true);
        const box = main(a).querySelector('.keep-box') as HTMLElement;
        const kids = [...box.children];
        expect(kids.indexOf(box.querySelector('.status')!)).toBeLessThan(kids.indexOf(box.querySelector('.btn-col')!));
        const undo = buttonByText(box, t('keep.undo'));
        expect(undo.classList.contains('btn-quiet')).toBe(true);
        expect(undo.classList.contains('btn-secondary')).toBe(false);
    });
});
