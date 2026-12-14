import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOOR_SATS, takeFeeEstimate } from '../core';
import { t } from '../i18n';
import { draft } from './draft';
import { getMade } from './session';
import { boot, buttonByText, createGift, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    app?.stop();
    app = null;
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string): T[] => [...app!.root.querySelectorAll<T>(sel)];
const btn = (id: string): HTMLButtonElement => $<HTMLButtonElement>(`.opt-btn[data-opt="${id}"]`);
const panel = (id: string): HTMLElement => $(`.opt-panel[data-opt="${id}"]`);
const cancel = (id: string): void => (panel(id).querySelector('.opt-cancel') as HTMLButtonElement).click();
async function toCreate(): Promise<void> {
    app = boot();
    await flush();
    type($<HTMLInputElement>('#f-amount'), '50');
    type($<HTMLTextAreaElement>('#f-wish'), 'For you');
}

describe('the amount chips on the create step', () => {
    it('a chip, tapped or pressed from a keyboard, fills the amount, keeps the focus and says it is pressed; no focus goes to the field, so no keyboard comes up', async () => {
        await toCreate();
        const chips = all<HTMLButtonElement>('.chips .chip:not(.chip--token)');
        expect(chips.map(c => c.getAttribute('aria-pressed'))).toEqual(chips.map(() => 'false'));
        for (const how of [new MouseEvent('click', { bubbles: true, detail: 1 }), new MouseEvent('click', { bubbles: true, detail: 0 })]) {
            type($<HTMLInputElement>('#f-amount'), '50');
            chips[1]!.focus();
            chips[1]!.dispatchEvent(how);
            expect($<HTMLInputElement>('#f-amount').value).toBe('888');
            expect(document.activeElement).toBe(chips[1]);
            expect(chips.map(c => c.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false', 'false']);
        }
        // Typed by hand to another figure: no chip is pressed any more.
        type($<HTMLInputElement>('#f-amount'), '889');
        expect(chips.map(c => c.getAttribute('aria-pressed'))).toEqual(chips.map(() => 'false'));
    });

    it('an option panel that is opened moves the focus without a scroll of its own (the capsule brings the panel into view)', async () => {
        await toCreate();
        const focus = vi.spyOn(HTMLElement.prototype, 'focus');
        btn('riddle').click();
        expect(focus).toHaveBeenCalled();
        for (const c of focus.mock.calls) expect(c).toEqual([{ preventScroll: true }]);
    });
});

describe('the three options on the create step', () => {
    it('are buttons, each closed (a fourth sets a time); a press opens its panel in the button\'s place, and the others stay below', async () => {
        await toCreate();
        for (const id of ['people', 'token', 'riddle']) {
            expect(btn(id).hidden).toBe(false);
            expect(panel(id).hidden).toBe(true);
        }
        // The boxes that hold the choices are out of sight and out of reach of a keyboard.
        expect($<HTMLInputElement>('#f-riddle').hidden).toBe(true);
        expect($<HTMLInputElement>('#f-withtoken').hidden).toBe(true);
        btn('riddle').click();
        expect(panel('riddle').hidden).toBe(false);
        expect(btn('riddle').hidden).toBe(true);
        expect(draft.riddleOn).toBe(true);
        // The panels come before the buttons that are left.
        const order = [...$('.opts').children];
        expect(order.indexOf(panel('riddle'))).toBeLessThan(order.indexOf($('.opt-btns')));
        btn('people').click();
        btn('token').click();
        // The fourth option, a time, is still closed: its button is the one left.
        expect($('.opt-btns').hidden).toBe(false);
        expect(btn('timed').hidden).toBe(false);
        btn('timed').click();
        expect($('.opt-btns').hidden).toBe(true);
        // Nothing here has made a key.
        expect(getMade()).toBeNull();
    });

    it('cancelling the riddle empties the question, both answers and the rows\' own answers, and leaves the amount and the note', async () => {
        await toCreate();
        btn('people').click();
        btn('riddle').click();
        type($<HTMLInputElement>('#f-riddle-q'), 'Our cat?');
        type($<HTMLInputElement>('#f-riddle-a'), 'miu');
        type($<HTMLInputElement>('#f-riddle-a2'), 'miu');
        type(all<HTMLInputElement>('.people-answer')[1]!, 'own');
        $<HTMLButtonElement>('.people-mode [data-mode="one"]').click();
        expect(draft.oneLink).toBe(true);
        cancel('riddle');
        expect(draft.riddleOn).toBe(false);
        expect(draft.question).toBe('');
        expect(draft.answer).toBe('');
        expect(draft.people.map(p => p.answer)).toEqual(['', '']);
        // One link for all stands with or without a riddle.
        expect(draft.oneLink).toBe(true);
        expect(panel('riddle').hidden).toBe(true);
        expect(btn('riddle').hidden).toBe(false);
        expect([$<HTMLInputElement>('#f-riddle-q').value, $<HTMLInputElement>('#f-riddle-a').value, $<HTMLInputElement>('#f-riddle-a2').value]).toEqual(['', '', '']);
        // Opened again, it starts empty.
        btn('riddle').click();
        expect(all<HTMLInputElement>('.people-answer').map(i => i.value)).toEqual(['', '']);
        expect($<HTMLTextAreaElement>('#f-wish').value).toBe('For you');
        expect(draft.people.map(p => p.amount)).toEqual(['25', '25']);
    });

    it('cancelling several people empties the table and brings the one amount back as it was', async () => {
        await toCreate();
        btn('people').click();
        expect($('#f-amount').closest<HTMLElement>('.field')!.hidden).toBe(true);
        type(all<HTMLInputElement>('.people-name')[0]!, 'Hai');
        type(all<HTMLInputElement>('.people-amount')[1]!, '70');
        // The total and who pays the fees are said with the rows.
        expect(panel('people').contains($('.fee-note'))).toBe(true);
        cancel('people');
        expect(draft.peopleOpen).toBe(false);
        expect(draft.people).toEqual([]);
        expect($('#f-amount').closest<HTMLElement>('.field')!.hidden).toBe(false);
        expect($<HTMLInputElement>('#f-amount').value).toBe('50');
        expect(panel('people').contains($('.fee-note'))).toBe(false);
        // Opened again: two fresh rows that share the amount.
        btn('people').click();
        expect(all<HTMLInputElement>('.people-name').map(i => i.value)).toEqual(['', '']);
        expect(all<HTMLInputElement>('.people-amount').map(i => i.value)).toEqual(['25', '25']);
    });

    it('the token panel is the switch: open is "with a token" and the higher fee, cancelled is neither; it never stands empty', async () => {
        await toCreate();
        btn('token').click();
        expect(draft.withToken).toBe(true);
        expect(panel('token').textContent).toContain(t('create.fee.token'));
        expect($('.fee-note').textContent).toContain((Number(takeFeeEstimate(true)) / 100).toFixed(2));
        // A gift that is only a token: offered here, for one gift and for several (each row is then the least amount).
        expect(buttonByText(panel('token'), t('create.tokenonly')).closest<HTMLElement>('.opt-row')!.hidden).toBe(false);
        btn('people').click();
        expect(buttonByText(panel('token'), t('create.tokenonly')).closest<HTMLElement>('.opt-row')!.hidden).toBe(false);
        expect(panel('token').textContent).toContain(t('create.fee.token'));
        cancel('people');
        cancel('token');
        expect(draft.withToken).toBe(false);
        expect(draft.tokenOnly).toBe(false);
        expect(panel('token').hidden).toBe(true);
        expect($('.fee-note').textContent).toContain((Number(takeFeeEstimate(false)) / 100).toFixed(2));
    });

    it('"token only" is a switch: on, it shows pressed and holds the least amount; off or cancelled, the amount typed before is back', async () => {
        await toCreate();
        const amount = $<HTMLInputElement>('#f-amount');
        const least = String(FLOOR_SATS / 100n);
        btn('token').click();
        const only = buttonByText(panel('token'), t('create.tokenonly'));
        expect(only.getAttribute('aria-pressed')).toBe('false');
        only.click();
        expect(draft.tokenOnly).toBe(true);
        expect(amount.value).toBe(least);
        expect(only.getAttribute('aria-pressed')).toBe('true');
        // A second press puts back what was typed.
        only.click();
        expect(draft.tokenOnly).toBe(false);
        expect(amount.value).toBe('50');
        expect(draft.amount).toBe('50');
        expect(only.getAttribute('aria-pressed')).toBe('false');
        // So does cancelling the panel.
        only.click();
        expect(amount.value).toBe(least);
        cancel('token');
        expect(amount.value).toBe('50');
        expect(draft.tokenOnly).toBe(false);
        expect($<HTMLButtonElement>('button[type=submit]').disabled).toBe(false);
        // The pressed state is kept across a redraw (a change of language), and so is the amount to go back to.
        btn('token').click();
        buttonByText(panel('token'), t('create.tokenonly')).click();
        app!.stop();
        app = boot();
        await flush();
        const redrawn = buttonByText(panel('token'), t('create.tokenonly'));
        expect(redrawn.getAttribute('aria-pressed')).toBe('true');
        redrawn.click();
        expect($<HTMLInputElement>('#f-amount').value).toBe('50');
        // An amount typed by hand while it is on is the giver's own: nothing is put back over it.
        redrawn.click();
        type($<HTMLInputElement>('#f-amount'), '70');
        expect(redrawn.getAttribute('aria-pressed')).toBe('false');
        cancel('token');
        expect($<HTMLInputElement>('#f-amount').value).toBe('70');
    });

    it('the quiet buttons that go back or close carry no forward arrow; the ones that go on keep it', async () => {
        await toCreate();
        // "Preview the opening" goes on; the same button, while it reads "close it again", goes back.
        const preview = $<HTMLButtonElement>('.btn-preview');
        expect(preview.classList.contains('btn-quiet')).toBe(true);
        expect(preview.classList.contains('btn-back')).toBe(false);
        preview.click();
        expect(preview.textContent).toBe(t('create.preview.reset'));
        expect(preview.classList.contains('btn-back')).toBe(true);
        preview.click();
        expect(preview.textContent).toBe(t('create.preview.play'));
        expect(preview.classList.contains('btn-back')).toBe(false);
        // The read-back's way out: "go back and edit".
        const ask = $<HTMLInputElement>('#f-confirm');
        ask.checked = true;
        ask.dispatchEvent(new Event('change', { bubbles: true }));
        $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        const back = buttonByText(app!.root, t('create.confirm.cancel'));
        expect(back.classList.contains('btn-quiet')).toBe(true);
        expect(back.classList.contains('btn-back')).toBe(true);
    });

    it('an option left open does not follow the giver to the next gift', async () => {
        app = boot();
        await flush();
        btn('token').click();
        await createGift(app.root);
        expect(getMade()!.withToken).toBe(true);
        expect(draft.withToken).toBe(false);
    });

    it('a panel opened later stands under those opened before it, and a cancelled one leaves its place; several people stands at the top of the step', async () => {
        await toCreate();
        const order = (): string[] => [...$('.opts').children].filter(el => el.classList.contains('opt-panel') && !(el as HTMLElement).hidden).map(el => (el as HTMLElement).dataset.opt!);
        const people = $('.opt-panel[data-opt="people"]');
        // Above the wrapper and the one amount, whenever it was opened, and never among the other panels.
        const atTop = (): void => {
            expect(people.hidden).toBe(false);
            expect($('.opts').contains(people)).toBe(false);
            expect(people.compareDocumentPosition($('.picks-wrap')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(people.compareDocumentPosition($('#f-amount')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        };
        btn('riddle').click();
        btn('people').click();
        expect(order()).toEqual(['riddle']);
        atTop();
        btn('token').click();
        expect(order()).toEqual(['riddle', 'token']);
        atTop();
        cancel('people');
        expect(people.hidden).toBe(true);
        expect(order()).toEqual(['riddle', 'token']);
        btn('people').click();
        expect(order()).toEqual(['riddle', 'token']);
        atTop();
        // The buttons left are always under the panels.
        expect($('.opts').lastElementChild).toBe($('.opt-btns'));
    });
});

describe('the wrapper picker on the create step', () => {
    it('fetches each case\'s small picture itself: none is left to the browser\'s lazy loading', async () => {
        // Without an observer every case is filled at once, as it is when a case nears the view.
        vi.stubGlobal('IntersectionObserver', undefined);
        try {
            await toCreate();
        } finally {
            vi.unstubAllGlobals();
        }
        const stills = all<HTMLImageElement>('.case-art img');
        expect(stills.length).toBeGreaterThan(10);
        // A lazy picture with no height yet stands outside its case's window and is never fetched.
        for (const img of stills) expect(img.getAttribute('loading')).toBeNull();
    });
});
