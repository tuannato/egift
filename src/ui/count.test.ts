/*
 * The count of gifts in "several people" (owner, 2 Dec 2026, C1c): a number with − / + where the add button was,
 * taken on change, kept within 2 … 100 (9 with a riddle) with the reason said, and asked first before rows with
 * something typed in them go. Past six rows the rows sit in a box that scrolls.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { formatXec } from '../core';
import { setLang, t } from '../i18n';
import { WRAPPERS, setOfferForDev } from '../wrappers';
import { draft } from './draft';
import { boot, flush, resetPage, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    for (const w of WRAPPERS) setOfferForDev(w.id, null);
    app?.stop();
    app = null;
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string): T[] => [...app!.root.querySelectorAll<T>(sel)];
const rows = (): number => all('.people-row').length;
const count = (): HTMLInputElement => $<HTMLInputElement>('#f-count');
const inc = (): HTMLButtonElement => $<HTMLButtonElement>('.people-inc');
const dec = (): HTMLButtonElement => $<HTMLButtonElement>('.people-dec');
const msg = (): string => $('#f-count-msg').textContent ?? '';
const amounts = (): string[] => all<HTMLInputElement>('.people-amount').map(a => a.value);
/** Type a number into the count box and leave it (a change), as a person would. */
function setCount(v: string): void {
    const f = count();
    f.focus();
    type(f, v);
    f.dispatchEvent(new Event('change', { bubbles: true }));
}
async function open(amount = '888'): Promise<void> {
    app = boot();
    await flush();
    type($<HTMLInputElement>('#f-amount'), amount);
    $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
}
function riddleOn(): void {
    const box = $<HTMLInputElement>('#f-riddle');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('the count of gifts', () => {
    it('stands where the add button was: no add button, a labelled box with steps and a line on what the rows come to', async () => {
        await open();
        expect(app!.root.querySelector('.people-add')).toBeNull();
        expect(app!.root.textContent).not.toContain('+ Add a person');
        const body = [...$('.people-body').children];
        // Under the total and above the rows.
        expect(body.indexOf($('.people-countbar'))).toBe(body.indexOf($('.people-total-block')) + 1);
        expect(body.indexOf($('.people-countbar'))).toBeLessThan(body.indexOf($('.people-rows')));
        const f = count();
        expect(f.value).toBe('2');
        expect(f.getAttribute('inputmode')).toBe('numeric');
        expect(f.getAttribute('enterkeyhint')).toBe('done');
        expect($(`label[for="f-count"]`).textContent).toBe(t('people.count.label'));
        expect(f.getAttribute('aria-describedby')).toContain('f-count-msg');
        expect(dec().getAttribute('aria-label')).toBe(t('people.count.dec'));
        expect(inc().getAttribute('aria-label')).toBe(t('people.count.inc'));
        expect(dec().disabled).toBe(true);
        expect($('#f-count-sum').textContent).toBe(t('people.count.sum.even', { n: 2, total: formatXec(88_800n, 'en') }));
    });

    it('typed: taken on change, not on each key; non-digits are dropped; empty goes back; − / + one row at a time without drawing the others again', async () => {
        await open();
        const f = count();
        f.focus();
        type(f, '1');
        expect(rows()).toBe(2);
        type(f, '12a');
        expect(f.value).toBe('12');
        expect(rows()).toBe(2);
        f.dispatchEvent(new Event('change', { bubbles: true }));
        expect(rows()).toBe(12);
        expect(f.value).toBe('12');
        expect(draft.people).toHaveLength(12);
        // The total is shared out again over the rows, evenly as it was.
        expect(amounts().every(a => a === '74')).toBe(true);
        expect($('#f-count-sum').textContent).toBe(t('people.count.sum.even', { n: 12, total: formatXec(88_800n, 'en') }));
        setCount('');
        expect(f.value).toBe('12');
        expect(rows()).toBe(12);
        // Enter takes it too, and does not send the form.
        f.focus();
        type(f, '10');
        const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        f.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(true);
        expect(rows()).toBe(10);
        const first = $('.people-row');
        inc().click();
        expect(rows()).toBe(11);
        expect($('.people-row')).toBe(first);
        dec().click();
        expect(rows()).toBe(10);
        expect($('.people-row')).toBe(first);
    });

    it('kept within 2 … 100: more is set to 100, fewer to 2, each with the reason; + is off at 100 with a quiet line', async () => {
        await open();
        setCount('120');
        expect(rows()).toBe(100);
        expect(count().value).toBe('100');
        expect(msg()).toBe(t('people.count.clamp.max', { max: 100 }));
        expect(inc().disabled).toBe(true);
        inc().click();
        expect(rows()).toBe(100);
        dec().click();
        expect(rows()).toBe(99);
        expect(msg()).toBe('');
        inc().click();
        expect(msg()).toBe(t('people.count.max', { max: 100 }));
        setCount('1');
        expect(rows()).toBe(2);
        expect(msg()).toBe(t('people.count.clamp.min', { min: 2 }));
        expect(dec().disabled).toBe(true);
    });

    it('with a riddle: nine at most, said so when more is typed; + off at nine', async () => {
        await open();
        riddleOn();
        expect(draft.riddleOn).toBe(true);
        setCount('20');
        expect(rows()).toBe(9);
        expect(count().value).toBe('9');
        expect(msg()).toBe(t('people.count.clamp.riddle', { max: 9 }));
        expect(inc().disabled).toBe(true);
        inc().click();
        expect(rows()).toBe(9);
    });

    it('fewer rows than have names typed: asked first, the safe choice focused; kept, nothing goes; dropped, the rows go', async () => {
        await open();
        setCount('12');
        const names = ['Lan', 'Bao', '', '', '', 'Ha', '', 'Khoa', '', '', 'Vy', ''];
        names.forEach((n, i) => n && type(all<HTMLInputElement>('.people-name')[i]!, n));
        setCount('5');
        // Nothing dropped yet: the question, with the rows and the names.
        expect(rows()).toBe(12);
        const ask = $('.people-ask');
        expect(ask.hidden).toBe(false);
        expect(ask.textContent).toContain(t('people.count.ask.names', { k: 7, a: 6, b: 12, names: 'Ha, Khoa, Vy' }));
        expect(document.activeElement).toBe($('.people-keep'));
        expect($('.people-keep').textContent).toBe(t('people.count.keep', { n: 12 }));
        expect($('.people-drop').textContent).toBe(t('people.count.drop', { k: 7 }));
        $<HTMLButtonElement>('.people-keep').click();
        expect(ask.hidden).toBe(true);
        expect(rows()).toBe(12);
        expect(count().value).toBe('12');
        expect(draft.people.map(p => p.name)).toEqual(names);
        expect(document.activeElement).toBe(count());
        // Asked again, and this time the rows go.
        setCount('5');
        $<HTMLButtonElement>('.people-drop').click();
        expect(rows()).toBe(5);
        expect(draft.people.map(p => p.name)).toEqual(['Lan', 'Bao', '', '', '']);
        expect(ask.hidden).toBe(true);
        // − on a last row with a name asks too (one row).
        type(all<HTMLInputElement>('.people-name')[4]!, 'Mai');
        dec().click();
        expect(rows()).toBe(5);
        expect($('.people-ask').textContent).toContain(t('people.count.ask.names.one', { a: 5, names: 'Mai' }));
        // Escape keeps.
        $('.people-ask').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(rows()).toBe(5);
        expect($('.people-ask').hidden).toBe(true);
    });

    it('rows with only an answer, or an amount typed by hand, are asked about too; empty rows go without a word; the row × stays', async () => {
        await open();
        setCount('6');
        setCount('4');
        expect(rows()).toBe(4);
        expect($('.people-ask').hidden).toBe(true);
        // An amount typed by hand: the rows are no longer a split, and what was typed is not dropped unasked.
        type(all<HTMLInputElement>('.people-amount')[3]!, '50');
        setCount('3');
        expect(rows()).toBe(4);
        expect($('.people-ask').textContent).toContain(t('people.count.ask.typed.one', { a: 4 }));
        $<HTMLButtonElement>('.people-keep').click();
        expect(all('.people-remove')).toHaveLength(4);
        all<HTMLButtonElement>('.people-remove')[3]!.click();
        expect(rows()).toBe(3);
        expect(count().value).toBe('3');
    });

    it('past six rows the rows sit in a box that scrolls; Tab reaches every row; the first wrong row is scrolled to when Create is pressed', async () => {
        await open('');
        expect($('.people-rows').classList.contains('people-rows--scroll')).toBe(false);
        setCount('7');
        const box = $('.people-rows');
        expect(box.classList.contains('people-rows--scroll')).toBe(true);
        // Every row's fields are in the page and none is taken out of the Tab order.
        const fields = all<HTMLInputElement>('.people-rows .people-name, .people-rows .people-amount');
        expect(fields.length).toBe(14);
        expect(fields.every(f => f.tabIndex >= 0 && !f.hidden)).toBe(true);
        expect(box.getAttribute('tabindex')).toBeNull();
        // The box was scrolled away from the first row; Create is pressed with every row empty: back to it.
        box.scrollTop = 400;
        expect(box.scrollTop).toBe(400);
        $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        expect(box.scrollTop).toBe(0);
        // Drawn again (a row taken off): where it was scrolled to stays.
        box.scrollTop = 120;
        all<HTMLButtonElement>('.people-remove')[6]!.click();
        expect(box.scrollTop).toBe(120);
        setCount('6');
        expect(box.classList.contains('people-rows--scroll')).toBe(false);
    });

    it('the box of rows does not move by itself: it starts at the first row, and stays there as the count grows by + or by a typed number', async () => {
        await open();
        setCount('6');
        const box = $('.people-rows');
        const sets: number[] = [];
        let top = 0;
        // The page has no layout here: the box is given a height of content, and every scroll written to it is seen.
        Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => 999 });
        Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { sets.push(v); top = v; } });
        inc().click();
        expect(rows()).toBe(7);
        expect(box.classList.contains('people-rows--scroll')).toBe(true);
        setCount('20');
        expect(rows()).toBe(20);
        dec().click();
        expect(rows()).toBe(19);
        expect(top).toBe(0);
        expect(sets.every(v => v === 0)).toBe(true);
    });

    it('Enter takes the number once: the change that follows (the focus goes to the question) does not ask again; autofill without typing is taken', async () => {
        await open();
        setCount('8');
        type(all<HTMLInputElement>('.people-name')[7]!, 'Vy');
        const f = count();
        f.focus();
        type(f, '5');
        const keep = $<HTMLButtonElement>('.people-keep');
        const focus = vi.spyOn(keep, 'focus');
        f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        expect($('.people-ask').hidden).toBe(false);
        // The box lost the focus to the question: the browser's own change comes now.
        f.dispatchEvent(new Event('change', { bubbles: true }));
        expect(focus).toHaveBeenCalledTimes(1);
        expect($('.people-ask').hidden).toBe(false);
        expect(rows()).toBe(8);
        $<HTMLButtonElement>('.people-keep').click();
        // A value put in with no typing at all (autofill): still taken.
        f.value = '10';
        f.dispatchEvent(new Event('change', { bubbles: true }));
        expect(rows()).toBe(10);
    });

    it('the question says the rest of what would go, and the total left when the rows were typed by hand; a name typed after it was put is asked about again', async () => {
        await open();
        setCount('6');
        // Typed by hand: the split is gone, the total follows the rows.
        all<HTMLInputElement>('.people-amount').forEach(a => type(a, '100'));
        type(all<HTMLInputElement>('.people-name')[4]!, 'Ha');
        setCount('3');
        const text = $('.people-ask').textContent ?? '';
        expect(text).toContain(t('people.count.ask.names', { k: 3, a: 4, b: 6, names: 'Ha' }));
        expect(text).toContain(t('people.count.ask.more'));
        expect(text).toContain(t('people.count.ask.total', { total: formatXec(30_000n, 'en') }));
        // A name typed into a row that would go, while the question waits: Remove asks again, and nothing goes yet.
        type(all<HTMLInputElement>('.people-name')[5]!, 'Vy');
        $<HTMLButtonElement>('.people-drop').click();
        expect(rows()).toBe(6);
        expect($('.people-ask').textContent).toContain(t('people.count.ask.names', { k: 3, a: 4, b: 6, names: 'Ha, Vy' }));
        $<HTMLButtonElement>('.people-drop').click();
        expect(rows()).toBe(3);
    });

    it('− while the question waits keeps the focus on −; Escape in the count box keeps the rows; the count after a step is said once', async () => {
        await open();
        setCount('6');
        type(all<HTMLInputElement>('.people-name')[5]!, 'Vy');
        dec().focus();
        dec().click();
        expect(document.activeElement).toBe($('.people-keep'));
        dec().focus();
        dec().click();
        expect(count().value).toBe('4');
        expect(document.activeElement).toBe(dec());
        expect($('.people-ask').textContent).toContain(t('people.count.ask.names', { k: 2, a: 5, b: 6, names: 'Vy' }));
        count().focus();
        count().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect($('.people-ask').hidden).toBe(true);
        expect(rows()).toBe(6);
        inc().click();
        expect($('.people-countbar .sr-only').textContent).toBe(t('people.count.sum', { n: 7 }));
        // The group adds no second name to the box: its label is its own <label>.
        expect($('.people-count-grp').getAttribute('aria-label')).toBeNull();
    });

    it('the live line under the box is not written again while the rows are typed in', async () => {
        await open();
        setCount('100');
        inc();
        dec().click();
        inc().click();
        expect(msg()).toBe(t('people.count.max', { max: 100 }));
        // The changes are read back at once (`takeRecords`), not waited for: nothing here depends on when they arrive.
        let writes = 0;
        const seen = new MutationObserver(m => (writes += m.length));
        seen.observe($('#f-count-msg'), { childList: true, characterData: true, subtree: true });
        const written = (): number => (writes += seen.takeRecords().length);
        type(all<HTMLInputElement>('.people-name')[0]!, 'Lan');
        type(all<HTMLInputElement>('.people-amount')[0]!, '30');
        expect(written()).toBe(0);
        // A clamp is said; the same clamp again is said again (the line is emptied, then written).
        setCount('120');
        expect(written()).toBeGreaterThan(0);
        expect(msg()).toBe(t('people.count.clamp.max', { max: 100 }));
        const before = written();
        setCount('130');
        expect(written()).toBeGreaterThan(before);
        seen.disconnect();
        expect(msg()).toBe(t('people.count.clamp.max', { max: 100 }));
    });

    it('speaks every language: the label and the line in German', async () => {
        await setLang('de');
        await open();
        expect($(`label[for="f-count"]`).textContent).toBe(t('people.count.label'));
        expect($('#f-count-sum').textContent).toBe(t('people.count.sum.even', { n: 2, total: formatXec(88_800n, 'de') }));
    });
});
