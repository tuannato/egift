import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    return { ...real, newSecret: vi.fn(real.newSecret), shuffled: vi.fn(real.shuffled) };
});

import { FIRST_WRAPPER, FLOOR_SATS, batchFundLinks, decodeFragment, formatXec, newSecret, parseXec, riddleRoot, shuffled, takeFeeEstimate } from '../core';
import { SAFETY_KEYS, setLang, t } from '../i18n';
import { resetCreate } from './screens/create';
import { WRAPPERS, inLang, offerOf, setOfferForDev } from '../wrappers';
import { thumbUrl } from '../wrappers/artUrl';
import { draft } from './draft';
import { loadSent } from './kept';
import { getBatch, getMade } from './session';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { plainGift } from '../core/testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    for (const w of WRAPPERS) setOfferForDev(w.id, null);
    app?.stop();
    app = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string): T[] => [...app!.root.querySelectorAll<T>(sel)];
async function until(fn: () => boolean, ms = 20_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const createBtn = (): HTMLButtonElement => $<HTMLButtonElement>('button[type=submit]');
const submit = (): void => void $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const opt = (id: string): HTMLButtonElement => $<HTMLButtonElement>(`.opt-btn[data-opt="${id}"]`);
const cancel = (id: string): void => $<HTMLButtonElement>(`.opt-panel[data-opt="${id}"] .opt-cancel`).click();
const amounts = (): string[] => all<HTMLInputElement>('.people-amount').map(a => a.value);
const totalBox = (): HTMLInputElement => $<HTMLInputElement>('#f-total');
const mode = (which: 'each' | 'one'): HTMLButtonElement => $<HTMLButtonElement>(`.people-mode [data-mode="${which}"]`);
const split = (how: 'even' | 'random'): HTMLButtonElement => $<HTMLButtonElement>(`.people-split[data-split="${how}"]`);
const sats = (text: string): bigint => parseXec(text) ?? 0n;
/** The page with an amount typed and "several people" opened by its button. */
async function several(amount = '1000'): Promise<void> {
    app = boot();
    await flush();
    type($<HTMLInputElement>('#f-amount'), amount);
    opt('people').click();
}
/** Rows up to `rows.length`, each filled. An amount left out keeps what the split gave the row. */
function fill(rows: { name?: string; amount?: string; answer?: string }[]): void {
    while (all('.people-row').length < rows.length) $<HTMLButtonElement>('.people-inc').click();
    rows.forEach((r, i) => {
        if (r.name !== undefined) type(all<HTMLInputElement>('.people-name')[i]!, r.name);
        if (r.amount !== undefined) type(all<HTMLInputElement>('.people-amount')[i]!, r.amount);
        if (r.answer !== undefined) type(all<HTMLInputElement>('.people-answer')[i]!, r.answer);
    });
}
function riddle(question: string, shared?: string, again = shared): void {
    if (!draft.riddleOn) opt('riddle').click();
    type($<HTMLInputElement>('#f-riddle-q'), question);
    if (shared !== undefined) type($<HTMLInputElement>('#f-riddle-a'), shared);
    if (again !== undefined) type($<HTMLInputElement>('#f-riddle-a2'), again);
}
const feeOff = (): void => {
    const box = $<HTMLInputElement>('#f-fee');
    if (box.checked) box.click();
};
/** The read-back, then the two presses that stand for a held press where nothing moves. */
async function confirmBatch(): Promise<void> {
    submit();
    const hold = buttonByText(app!.root, t('create.confirm.hold'));
    const wrote = app!.root.querySelector<HTMLInputElement>('#f-wrote');
    if (wrote) wrote.click();
    hold.click();
    hold.click();
    await until(() => getBatch() !== null);
    await flush();
}
/** Everything the page has put in storage, as one text. */
const stored = (): string => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
const ALLOWED = ['gift.lang', 'gift.kept', 'gift.sent', 'gift.auto', 'gift.fav', 'gift.looks', 'gift.dest', 'gift.cover', 'gift.links', 'gift.show', 'gift.gfx', 'gift.wrap', 'gift.story'];

describe('the wrapper picker folded into one line', () => {
    it('arrives folded: the chosen wrapper\'s still, name and price in one line; its control opens the strip and folds it again', async () => {
        app = boot();
        await flush();
        const chosen = WRAPPERS.find(w => w.id === draft.wrapper)!;
        const line = $('.pick-line');
        const more = $('.pick-more');
        const change = $<HTMLButtonElement>('.pick-change');
        expect(more.hidden).toBe(true);
        expect(change.getAttribute('aria-expanded')).toBe('false');
        expect(change.getAttribute('aria-controls')).toBe(more.id);
        expect(change.textContent).toBe(t('create.pick.change'));
        expect(line.textContent).toContain(t('create.wrapper.label'));
        expect($('.pick-name').textContent).toBe(inLang(chosen.name, 'en'));
        expect($('.pick-price').textContent).toBe(t('home.price.free'));
        // One small picture, fetched at once: never left to the browser's lazy loading.
        const thumb = $<HTMLImageElement>('.pick-thumb');
        expect(thumb.getAttribute('src')).toBe(thumbUrl(chosen.id));
        expect(thumb.getAttribute('loading')).toBeNull();
        // The line comes before the amount; the strip, the preview and the look are what the control opens.
        const order = [...app.root.querySelectorAll('.pick-line, #f-amount, .pick-more')];
        expect(order.map(el => el.className.split(' ')[0])).toEqual(['pick-line', 'pick-more', 'giant']);
        for (const sel of ['.picks-row', '.btn-preview', '.dress']) expect(more.querySelector(sel), sel).not.toBeNull();
        // The picker is still a group of radios named by the line's label.
        const group = more.querySelector('[role="radiogroup"]')!;
        expect(line.querySelector('#' + group.getAttribute('aria-labelledby'))!.textContent).toBe(t('create.wrapper.label'));
        expect(group.querySelectorAll('[role="radio"]').length).toBe(WRAPPERS.length);
        expect(group.querySelectorAll('[role="radio"][aria-checked="true"]').length).toBe(1);
        change.click();
        expect(more.hidden).toBe(false);
        expect(change.getAttribute('aria-expanded')).toBe('true');
        expect(change.textContent).toBe(t('create.pick.done'));
        change.click();
        expect(more.hidden).toBe(true);
        expect(change.getAttribute('aria-expanded')).toBe('false');
        expect(change.textContent).toBe(t('create.pick.change'));
        // What stood beside the picker stays: the way back to the shop, and the stage's two arrows.
        expect($('.create-back')).not.toBeNull();
        expect(all('.car-nav').length).toBe(2);
        // A language switch draws the step again: folded, as on arrival.
        change.click();
        app.stop();
        app = boot();
        await flush();
        expect($('.pick-more').hidden).toBe(true);
    });

    it('the cases are filled when the strip opens: each one still empty is looked at afresh, and none is left to lazy loading', async () => {
        /** An observer that says nothing until the test makes it speak. */
        class FakeObserver {
            static made: FakeObserver[] = [];
            watched: Element[] = [];
            constructor(readonly tell: (entries: { isIntersecting: boolean; target: Element }[]) => void) {
                FakeObserver.made.push(this);
            }
            observe(el: Element): void {
                this.watched.push(el);
            }
            unobserve(el: Element): void {
                this.watched = this.watched.filter(x => x !== el);
            }
            disconnect(): void {}
        }
        vi.stubGlobal('IntersectionObserver', FakeObserver);
        app = boot();
        await flush();
        const cases = all('.picks .case-art');
        expect(cases.length).toBe(WRAPPERS.length);
        const io = FakeObserver.made.find(o => o.watched.includes(cases[0]!))!;
        // Folded, nothing is near any view: no case has fetched its picture.
        expect(all('.case-art img').length).toBe(0);
        io.watched = [];
        $<HTMLButtonElement>('.pick-change').click();
        // Every case is asked about again now that it has a place on the page.
        expect(new Set(io.watched)).toEqual(new Set(cases));
        // The ones that near the view get their picture; the others wait their turn.
        io.tell(cases.slice(0, 5).map(target => ({ isIntersecting: true, target })));
        const filled = all<HTMLImageElement>('.case-art img');
        expect(filled.length).toBe(5);
        for (const img of filled) {
            expect(img.getAttribute('loading')).toBeNull();
            expect(img.getAttribute('src')).toContain('/thumbs/');
        }
        // A case filled once is not asked about again when the strip is folded and opened once more.
        $<HTMLButtonElement>('.pick-change').click();
        io.watched = [];
        $<HTMLButtonElement>('.pick-change').click();
        expect(io.watched.length).toBe(cases.length - 5);
    });

    it('the line follows the choice however it is made: a stage arrow while folded, a case, the arrow keys; and says a price', async () => {
        const maker = plainGift(new Uint8Array(16).fill(9));
        const start = WRAPPERS.findIndex(w => w.id === FIRST_WRAPPER);
        const next = WRAPPERS[(start + 1) % WRAPPERS.length]!;
        const after = WRAPPERS[(start + 2) % WRAPPERS.length]!;
        setOfferForDev(next.id, { sats: 50_000n, payTo: maker.address });
        app = boot();
        await flush();
        expect(draft.wrapper).toBe(FIRST_WRAPPER);
        // Folded: the stage's arrow changes the wrapper, and the line says which, with its picture and its price.
        $<HTMLButtonElement>('.car-next').click();
        expect(draft.wrapper).toBe(next.id);
        expect($('.pick-name').textContent).toBe(inLang(next.name, 'en'));
        expect($<HTMLImageElement>('.pick-thumb').getAttribute('src')).toBe(thumbUrl(next.id));
        expect(offerOf(next).kind).toBe('paid');
        expect($('.pick-price').textContent).toBe(`${formatXec(50_000n, 'en')} XEC`);
        // What a paid wrapper costs is said in full under the line, folded or not.
        expect($('.price-note').hidden).toBe(false);
        expect($('.price-note').closest('.pick-more')).toBeNull();
        // Open: a press on a case, then an arrow key on it.
        $<HTMLButtonElement>('.pick-change').click();
        $<HTMLButtonElement>(`.case[data-id="${after.id}"]`).click();
        expect($('.pick-name').textContent).toBe(inLang(after.name, 'en'));
        expect($('.pick-price').textContent).toBe(t('home.price.free'));
        expect($('.price-note').hidden).toBe(true);
        $<HTMLButtonElement>(`.case[data-id="${after.id}"]`).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
        expect(draft.wrapper).toBe(next.id);
        expect($('.pick-name').textContent).toBe(inLang(next.name, 'en'));
        expect($(`.case[data-id="${next.id}"]`).getAttribute('aria-checked')).toBe('true');
    });
});

describe('the reason under a Create button that cannot be pressed', () => {
    /** The line says `text`; pressed, it asks the capsule to show the field's block and gives the field the caret. */
    function points(text: string, field: HTMLElement): void {
        const why = $<HTMLButtonElement>('#f-why');
        expect(createBtn().disabled, text).toBe(true);
        expect(why.hidden, text).toBe(false);
        expect(why.querySelector('.reason-text')!.textContent).toBe(text);
        expect(why.querySelector('.reason-arrow')!.getAttribute('aria-hidden')).toBe('true');
        const shown: EventTarget[] = [];
        const hear = (e: Event): void => void shown.push(e.target!);
        app!.root.addEventListener('cap:show', hear);
        why.click();
        app!.root.removeEventListener('cap:show', hear);
        expect(shown.length, text).toBe(1);
        expect((shown[0] as HTMLElement).contains(field), text).toBe(true);
        expect(document.activeElement, text).toBe(field);
        (document.activeElement as HTMLElement).blur();
    }
    const ready = (): void => {
        expect(createBtn().disabled).toBe(false);
        expect($('#f-why').hidden).toBe(true);
        expect($('#f-why').textContent).toBe('↑');
    };

    it('one gift: names the amount, the note or the half of the riddle that is missing, each pointing at its own field', async () => {
        app = boot();
        await flush();
        const amount = $<HTMLInputElement>('#f-amount');
        const wish = $<HTMLTextAreaElement>('#f-wish');
        // The button is described by the line, for whoever cannot see it.
        expect(createBtn().getAttribute('aria-describedby')).toBe('f-why');
        expect($('#f-why').tagName).toBe('BUTTON');
        expect($('#f-why').getAttribute('type')).toBe('button');
        points(t('create.need.amount'), amount);
        for (const typed of ['abc', '100.000', '1.2345']) {
            type(amount, typed);
            points(t('create.need.fix'), amount);
        }
        type(amount, '5');
        points(t('create.need.floor', { min: '10' }), amount);
        type(amount, '99999999999999999999');
        points(t('create.need.large'), amount);
        type(amount, '88');
        ready();
        type(wish, 'x'.repeat(400));
        points(t('create.need.wish'), wish);
        type(wish, 'For you');
        ready();
        // The riddle: the question, then the answer, then the answer once more, then the two being the same.
        opt('riddle').click();
        points(t('create.need.question'), $('#f-riddle-q'));
        type($<HTMLInputElement>('#f-riddle-q'), 'q'.repeat(300));
        points(t('create.need.question.long'), $('#f-riddle-q'));
        type($<HTMLInputElement>('#f-riddle-q'), 'Our cat?');
        points(t('create.need.answer'), $('#f-riddle-a'));
        type($<HTMLInputElement>('#f-riddle-a'), 'miu miu');
        points(t('create.need.answer2'), $('#f-riddle-a2'));
        type($<HTMLInputElement>('#f-riddle-a2'), 'miu mi');
        points(t('create.need.same'), $('#f-riddle-a2'));
        type($<HTMLInputElement>('#f-riddle-a2'), 'Miu  Miu');
        ready();
        // The first thing missing is the one named: the amount comes before the riddle.
        type(amount, '');
        type($<HTMLInputElement>('#f-riddle-a2'), 'no');
        points(t('create.need.amount'), amount);
        // Nothing here has made a key.
        expect(newSecret).not.toHaveBeenCalled();
        expect(getMade()).toBeNull();
    });

    it('several gifts: names the row whose amount or answer is missing, and a total that is too large', async () => {
        await several('1000');
        fill([{}, {}, {}]);
        const amount = (i: number): HTMLInputElement => all<HTMLInputElement>('.people-amount')[i]!;
        const answer = (i: number): HTMLInputElement => all<HTMLInputElement>('.people-answer')[i]!;
        expect($('#f-why').hidden).toBe(true);
        type(amount(1), '');
        points(t('people.need.amount', { n: 2 }), amount(1));
        type(amount(1), 'x1');
        points(t('people.need.fix', { n: 2 }), amount(1));
        type(amount(1), '3');
        points(t('people.need.floor', { n: 2, min: '10' }), amount(1));
        // Two rows wrong: the first of them is named.
        type(amount(0), '');
        points(t('people.need.amount', { n: 1 }), amount(0));
        type(amount(0), '20');
        type(amount(1), '20');
        expect($('#f-why').hidden).toBe(true);
        // Each row an amount, but more together than one gift may hold: the total is what is wrong.
        type(amount(0), '20000000000000');
        type(amount(1), '20000000000000');
        points(t('people.need.cap'), totalBox());
        type(amount(0), '20');
        type(amount(1), '20');
        // A riddle: with no shared answer begun, a row with its own leaves the other rows lacking theirs.
        riddle('Our cat?');
        points(t('create.need.answer'), $('#f-riddle-a'));
        type(answer(1), 'bong');
        points(t('people.need.answer', { n: 1 }), answer(0));
        type(answer(0), 'kite');
        points(t('people.need.answer', { n: 3 }), answer(2));
        // The shared answer stands in for the rows without one, once it is typed twice the same.
        type($<HTMLInputElement>('#f-riddle-a'), 'miu');
        points(t('create.need.answer2'), $('#f-riddle-a2'));
        type($<HTMLInputElement>('#f-riddle-a2'), 'miu');
        expect(createBtn().disabled).toBe(false);
        expect($('#f-why').hidden).toBe(true);
        // While the gifts are being made the line is gone and the plain words say what is going on.
        expect(newSecret).not.toHaveBeenCalled();
    });

    it('the old general sentences are gone from every language, and each reason is a short line with no full stop', async () => {
        const { tables_forTest } = await import('../i18n');
        const reasons = ['create.need.amount', 'create.need.fix', 'create.need.large', 'create.need.floor', 'create.need.wish', 'create.need.question', 'create.need.question.long', 'create.need.answer', 'create.need.answer2', 'create.need.same', 'people.need.amount', 'people.need.fix', 'people.need.floor', 'people.need.cap', 'people.need.answer'] as const;
        for (const [lang, table] of Object.entries(tables_forTest())) {
            const keys = Object.keys(table);
            for (const gone of ['create.need.riddle', 'people.need.amounts', 'people.one.hint', 'people.one.why', 'people.answer.own']) expect(keys, `${lang} ${gone}`).not.toContain(gone);
            for (const k of reasons) {
                expect(/[.。！!]$/.test(table[k].trim()), `${lang} ${k}`).toBe(false);
                expect([...table[k]].length, `${lang} ${k}`).toBeLessThan(64);
            }
        }
    });
});

describe('a link each, or one link for all', () => {
    it('is a switch of two parts under the money, named in words above it, offered with or without a riddle; one link says what it costs right under it', async () => {
        await several('90');
        const group = $('.people-mode');
        expect(group.getAttribute('role')).toBe('radiogroup');
        // Its name is the line just above it, and the group is read out by that name.
        const name = group.previousElementSibling as HTMLElement;
        expect(name.textContent).toBe(t('people.mode'));
        expect(group.getAttribute('aria-labelledby')).toBe(name.id);
        // The total, the count, the rows and what they cost come first.
        const body = [...$('.people-body').children];
        for (const sel of ['.people-total-block', '.people-countbar', '.people-rows', '.people-fee']) expect(body.indexOf($(sel)), sel).toBeLessThan(body.indexOf(group));
        expect([mode('each').textContent, mode('one').textContent]).toEqual([t('people.each'), t('people.one')]);
        const checked = (): string[] => [mode('each'), mode('one')].map(b => b.getAttribute('aria-checked')!);
        const warn = $('.people-one-warn');
        // On arrival: a link each, and nothing to warn about.
        expect(checked()).toEqual(['true', 'false']);
        expect(warn.hidden).toBe(true);
        expect($('.people-one-open').hidden).toBe(true);
        // One link for all, with no riddle: the warning stands right under the switch, in view.
        mode('one').click();
        expect(draft.oneLink).toBe(true);
        expect(checked()).toEqual(['false', 'true']);
        expect(warn.hidden).toBe(false);
        expect(warn.textContent).toBe(t('people.one.warn'));
        expect(warn.classList.contains('warning')).toBe(true);
        expect(group.nextElementSibling).toBe(warn);
        expect(warn.closest('details')).toBeNull();
        expect(SAFETY_KEYS).toContain('people.one.warn');
        // How the parts are handed out, and that they can be looked up: no word of a riddle, none of secrecy.
        expect($('.people-one-open').hidden).toBe(false);
        expect($('.people-one-open').textContent).toBe(t('people.one.open'));
        expect($('.people-one-status').hidden).toBe(true);
        expect(createBtn().disabled).toBe(false);
        // The arrow keys move the choice, as in any group of radios; only the chosen part is in the tab order.
        mode('one').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
        expect(checked()).toEqual(['true', 'false']);
        expect(document.activeElement).toBe(mode('each'));
        expect([mode('each').tabIndex, mode('one').tabIndex]).toEqual([0, -1]);
        expect(warn.hidden).toBe(true);
        mode('each').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        expect(checked()).toEqual(['false', 'true']);
        // With a riddle the same switch, and the warning that belongs to a riddle: an answer known, or guessed, is
        // all it takes. (The sentence about opening again would be wrong for a row with its own answer.)
        riddle('Our cat?');
        expect(group.hidden).toBe(false);
        expect(checked()).toEqual(['false', 'true']);
        expect(warn.hidden).toBe(false);
        expect(warn.textContent).toBe(t('people.one.lock'));
        expect(warn.textContent).not.toBe(t('people.one.warn'));
        expect(group.nextElementSibling).toBe(warn);
        expect(SAFETY_KEYS).toContain('people.one.lock');
        // Two rows that will open with the one shared answer are two gifts behind it: who knows it can take both.
        const same = $('.people-same-warn');
        expect(same.hidden).toBe(false);
        expect(same.textContent).toBe(t('people.one.same'));
        expect(same.classList.contains('warning')).toBe(true);
        expect(same.closest('details')).toBeNull();
        // Each row its own answer, and different: nothing is shared, and that warning steps aside.
        fill([{ answer: 'kite' }, { answer: 'hill' }]);
        expect(same.hidden).toBe(true);
        fill([{ answer: '' }, { answer: '' }]);
        expect(same.hidden).toBe(false);
        expect($('.people-one-open').hidden).toBe(true);
        expect($('.people-one-status').hidden).toBe(false);
        $<HTMLInputElement>('#f-riddle-hide').click();
        expect($('.people-one-status').hidden).toBe(true);
        // The riddle taken away again: one link for all stays chosen, and the warning is the one for no riddle.
        cancel('riddle');
        expect(draft.oneLink).toBe(true);
        expect(warn.hidden).toBe(false);
        expect(warn.textContent).toBe(t('people.one.warn'));
        expect($('.people-same-warn').hidden).toBe(true);
        // The old hint that sent the giver to the riddle is gone.
        expect(app!.root.querySelector('.people-one-hint')).toBeNull();
        // One row is one gift with its one link: there is nothing to choose.
        all<HTMLButtonElement>('.people-remove')[1]!.click();
        expect(group.hidden).toBe(true);
        expect(warn.hidden).toBe(true);
        expect(newSecret).not.toHaveBeenCalled();
    });

    it('one link with no riddle, end to end: one secret, its keys in an order drawn once, one request that names every gift, nothing kept that opens one', async () => {
        const opened: string[] = [];
        vi.spyOn(window, 'open').mockImplementation(((u: string) => void opened.push(u)) as unknown as typeof window.open);
        await several('90');
        fill([{ name: 'An', amount: '20' }, { name: 'Binh', amount: '30' }, { name: '', amount: '40' }]);
        type($<HTMLTextAreaElement>('#f-wish'), 'Happy new year');
        feeOff();
        mode('one').click();
        submit();
        // Read back first, with what one link costs and how the parts are handed out; no key yet.
        const read = $('.confirm-step');
        expect(read.textContent).toContain(t('people.one.warn'));
        expect(read.textContent).toContain(t('people.one.open'));
        expect(read.querySelector('.warning')!.closest('details')).toBeNull();
        expect(read.textContent).not.toContain(t('people.confirm.shared'));
        expect(newSecret).not.toHaveBeenCalled();
        expect(shuffled).not.toHaveBeenCalled();
        await confirmBatch();
        const b = getBatch()!;
        expect(getMade()).toBeNull();
        expect(b.kind).toBe('open');
        expect(b.riddle).toBeUndefined();
        expect(newSecret).toHaveBeenCalledTimes(1);
        // The line was drawn once, at the press: the gifts stand in the order it gave, each name with its own amount.
        expect(shuffled).toHaveBeenCalledTimes(1);
        const drawn = vi.mocked(shuffled).mock.results[0]!.value as { name: string; sats: bigint }[];
        expect(b.gifts.map(g => [g.name, g.sats])).toEqual(drawn.map(r => [r.name, r.sats]));
        expect(b.gifts.map(g => `${g.name}:${g.sats}`).sort()).toEqual([':4000', 'An:2000', 'Binh:3000']);
        // One link, no link of its own for any gift; it says it is shared, and carries no riddle and no address.
        expect(b.gifts.every(g => g.link === undefined && g.own === undefined)).toBe(true);
        const link = decodeFragment(b.link!.slice(b.link!.indexOf('#')))!;
        expect(link.many).toBe(true);
        expect(link.riddle).toBeUndefined();
        expect(link.spot).toBeUndefined();
        expect(link.spots).toBeUndefined();
        expect(link.wish).toBe('Happy new year');
        // The gifts are the secret's own keys: the first, the second, the third.
        b.gifts.forEach((g, i) => expect(g.place.address).toBe(plainGift(link.secret, i).address));
        expect(new Set(b.gifts.map(g => g.place.address)).size).toBe(3);
        // The names are the giver's own: none is in the link.
        expect(b.link).not.toContain('Binh');

        // The created step: a link with no answers. Save the link, fund, send the link.
        expect(app!.root.querySelector('h1')!.textContent).toBe(t('created.many.one.empty', { n: 3 }));
        const text = (): string => app!.root.textContent ?? '';
        expect(all('.step-title').map(x => x.textContent)).toEqual([t('created.step1.title'), t('batch.step2.title'), t('home.how.3.t')]);
        // Step 3, sending the link, is there to come: out of sight until every gift is funded.
        const send = $('.step--send');
        expect(send.hidden).toBe(true);
        expect(text()).toContain(t('batch.one.body', { n: 3 }));
        expect($('.batch-one-warn').textContent).toBe(t('people.one.warn'));
        expect($('.batch-one-warn').classList.contains('warning')).toBe(true);
        expect(text()).not.toContain(t('people.one.lock'));
        expect(read.textContent).not.toContain(t('people.one.lock'));
        expect(all('.screen-batch .warning').every(w => w.closest('details') === null || w.closest('.batch-row') !== null)).toBe(true);
        expect(app!.root.querySelector('.riddle-note')).toBeNull();
        for (const key of ['batch.riddle.one', 'batch.riddle.body', 'batch.row.answer', 'batch.row.common', 'batch.row.own', 'batch.row.shared', 'batch.save.body'] as const) expect(text(), key).not.toContain(t(key));
        expect(all('.batch-row').length).toBe(3);
        for (const row of all('.batch-row')) expect(row.textContent).toContain(t('batch.row.open'));
        expect(app!.root.querySelector('.batch-link')).toBeNull();
        // One request for all of them, naming every address with its amount.
        buttonByText(app!.root, t('batch.skip')).click();
        buttonByText(app!.root, t('batch.skip.yes')).click();
        const want = batchFundLinks({ gifts: b.gifts.map(g => ({ place: g.place, sats: g.sats })) });
        buttonByText(app!.root, t('created.fund.web')).click();
        expect(opened).toEqual([want.web]);
        for (const g of b.gifts) expect(want.bip21).toContain(g.place.address.replace(/^ecash:/, ''));
        // Funded: the title says ready, and what is left is to send the link. No answer is spoken of.
        // Step 3 is brought into view once, when the money arrives while the screen is open.
        const shown: EventTarget[] = [];
        app!.root.addEventListener('cap:show', e => void shown.push(e.target!));
        for (const g of b.gifts) app!.chain.fund(g.place.address, g.sats);
        await until(() => text().includes(t('batch.status.all', { n: 3 })));
        expect(app!.root.querySelector('h1')!.textContent).toBe(t('batch.title.one', { n: 3 }));
        expect($('.batch-next').hidden).toBe(false);
        expect($('.batch-next').textContent).toBe(t('batch.next.open'));
        // Step 3 is shown, with the line and the ways to send the one link, as the screen of one gift has them.
        expect(send.hidden).toBe(false);
        expect(send.contains($('.batch-next'))).toBe(true);
        expect([...send.querySelectorAll('button')].map(x => x.textContent)).toContain(t('link.copy'));
        expect(shown.filter(x => x === send)).toHaveLength(1);
        // The screen drawn again over a batch already funded (a change of language): the step stands where it is.
        shown.length = 0;
        setLang('vi');
        await until(() => app!.root.querySelector('.step--send') !== null && !(app!.root.querySelector('.step--send') as HTMLElement).hidden);
        await flush(10);
        expect(shown.filter(x => (x as HTMLElement).classList?.contains('step--send'))).toHaveLength(0);
        setLang('en');
        await flush(10);
        // The giver's record of each gift: where it is and its place. Never the link, the secret or a key.
        const sent = loadSent();
        expect(sent.map(s => s.part).sort()).toEqual(['1/3', '2/3', '3/3']);
        expect(sent.map(s => s.address).sort()).toEqual(b.gifts.map(g => g.place.address).sort());
        const kept = stored();
        const fragment = b.link!.slice(b.link!.indexOf('#') + 1);
        expect(kept).not.toContain(fragment.slice(4, 24));
        expect(kept).not.toContain(fragment.slice(-20));
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
        // The form is empty again for the next batch, and starts on the giver's last choice: one link.
        expect(draft.people).toEqual([]);
        expect(draft.oneLink).toBe(true);
        expect(draft.split).toBeNull();
    });

    it('one link with a riddle: the shared answer opens the rows that have none of their own, in turn; a row may still have its own', async () => {
        await several('200');
        fill([{ name: 'An', amount: '20' }, { name: 'Binh', amount: '30', answer: 'bông' }, { name: 'Chi', amount: '40' }, { name: 'Dung', amount: '50', answer: ' MIU  miu ' }]);
        feeOff();
        mode('one').click();
        riddle('Our cat?');
        // For several gifts the riddle's own two boxes are the answer all share, and they are in use.
        expect($('label[for="f-riddle-a"]').textContent).toBe(t('create.riddle.a.shared'));
        expect($('label[for="f-riddle-a2"]').textContent).toBe(t('create.riddle.a2.shared'));
        expect($('#f-riddle-a').closest<HTMLElement>('.field')!.hidden).toBe(false);
        // A row's own answer is optional, and says so.
        expect(all('.people-cap').map(c => c.textContent)).toEqual(Array(4).fill(t('people.answer.opt')));
        expect(all('.people-answer-box').every(box => !box.hidden)).toBe(true);
        // Not every row has its own, and nothing is shared yet: not enough.
        expect(createBtn().disabled).toBe(true);
        riddle('Our cat?', 'miu miu');
        expect(createBtn().disabled).toBe(false);
        // A row whose own answer is the shared one is one more gift behind that answer: said in view.
        expect($('.people-same-warn').hidden).toBe(false);
        submit();
        const lines = all('.confirm-row').map(li => li.textContent ?? '');
        expect(lines[0]).toContain(t('people.confirm.shared'));
        expect(lines[1]).toContain(t('people.confirm.answer', { answer: 'bong' }));
        expect(lines[2]).toContain(t('people.confirm.shared'));
        expect(lines[3]).toContain(t('people.confirm.answer', { answer: 'miu miu' }));
        // Three rows open with "miu miu" (two by the shared answer, one by its own): each says so. The fourth stands alone.
        for (const i of [0, 2, 3]) expect(lines[i]).toContain(t('people.confirm.slot', { n: 3 }));
        expect(lines[1]).not.toContain(t('people.confirm.slot', { n: 1 }));
        // The riddle's own warnings are read once more before the press, in view: a guessable answer, and rows that share one.
        const readBack = $('.confirm-step');
        expect(readBack.textContent).toContain(t('people.one.lock'));
        expect(readBack.textContent).toContain(t('people.one.same'));
        expect([...readBack.querySelectorAll('.warning')].every(w => w.closest('details') === null)).toBe(true);
        expect(readBack.textContent).not.toContain(t('people.one.warn'));
        expect(readBack.textContent).not.toContain(t('people.one.open'));
        await confirmBatch();
        const b = getBatch()!;
        expect(b.kind).toBe('answers');
        expect(newSecret).toHaveBeenCalledTimes(1);
        // A riddle link is not shuffled: the rows keep their order, and their slots follow it.
        expect(shuffled).not.toHaveBeenCalled();
        expect(b.gifts.map(g => g.name)).toEqual(['An', 'Binh', 'Chi', 'Dung']);
        expect(b.gifts.map(g => g.own === true)).toEqual([false, true, false, true]);
        const link = decodeFragment(b.link!.slice(b.link!.indexOf('#')))!;
        expect(link.many).toBe(true);
        expect(link.riddle).toBe('Our cat?');
        expect(link.spots!.map(x => [...x])).toEqual(b.gifts.map(g => [...g.place.hash]));
        const shared = await riddleRoot(link.secret, 'Miu Miu');
        const own = await riddleRoot(link.secret, 'bong');
        expect(b.gifts.map(g => g.place.address)).toEqual([plainGift(shared, 0).address, plainGift(own, 0).address, plainGift(shared, 1).address, plainGift(shared, 2).address]);
        expect(new Set(b.gifts.map(g => g.place.address)).size).toBe(4);
        // The created step says which answer opens each row, never the answer.
        const rows = all('.batch-row').map(r => r.textContent ?? '');
        expect(rows[0]).toContain(t('batch.row.common'));
        expect(rows[1]).toContain(t('batch.row.answer'));
        expect(rows[2]).toContain(t('batch.row.common'));
        expect(rows[3]).toContain(t('batch.row.answer'));
        expect(app!.root.textContent).toContain(t('batch.riddle.one'));
        expect(app!.root.textContent).toContain(t('batch.next.one'));
        expect($('.batch-one-warn').textContent).toBe(t('people.one.lock'));
        expect($('.batch-one-warn').closest('details')).toBeNull();
        expect(app!.root.textContent).not.toContain(t('people.one.warn'));
        expect(app!.root.textContent).not.toContain(t('batch.row.open'));
        // No answer is anywhere in what the page holds or keeps.
        // (As typed, or as the page reads it: without accents, capitals or extra spaces.)
        const ANSWERS = /miu miu|MIU {2}miu|bông|bong/;
        expect(JSON.stringify(b, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toMatch(ANSWERS);
        for (const g of b.gifts) app!.chain.fund(g.place.address, g.sats);
        await until(() => (app!.root.textContent ?? '').includes(t('batch.status.all', { n: 4 })));
        expect(stored()).not.toMatch(ANSWERS);
        expect(stored()).not.toContain(b.link!.slice(b.link!.indexOf('#') + 5, b.link!.indexOf('#') + 25));
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
    });

    it('one link with a riddle and no shared answer: every row its own, as before', async () => {
        await several('60');
        fill([{ amount: '20', answer: 'red kite' }, { amount: '40', answer: 'green hill' }]);
        feeOff();
        mode('one').click();
        riddle('Your word?');
        expect(createBtn().disabled).toBe(false);
        expect($('.people-same-warn').hidden).toBe(true);
        // A shared answer begun and not finished is not left hanging: it must be typed twice or taken out.
        type($<HTMLInputElement>('#f-riddle-a'), 'x-ray');
        expect(createBtn().disabled).toBe(true);
        type($<HTMLInputElement>('#f-riddle-a'), '');
        expect(createBtn().disabled).toBe(false);
        submit();
        expect($('.confirm-step').textContent).toContain(t('people.one.lock'));
        expect($('.confirm-step').textContent).not.toContain(t('people.one.same'));
        buttonByText(app!.root, t('create.confirm.cancel')).click();
        await confirmBatch();
        const b = getBatch()!;
        const link = decodeFragment(b.link!.slice(b.link!.indexOf('#')))!;
        expect(b.gifts[0]!.place.address).toBe(plainGift(await riddleRoot(link.secret, 'Red Kite'), 0).address);
        expect(b.gifts[1]!.place.address).toBe(plainGift(await riddleRoot(link.secret, 'green hill'), 0).address);
        expect(all('.batch-row').every(r => (r.textContent ?? '').includes(t('batch.row.answer')))).toBe(true);
    });
});

describe('the choice of one link or a link each is remembered', () => {
    it('a new visitor starts on one link for all; a link each, once chosen, is where the next gift starts; one word is stored, and only for that', async () => {
        localStorage.removeItem('gift.links');
        resetCreate();
        app = boot();
        await flush();
        expect(draft.oneLink).toBe(true);
        $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
        await flush();
        const mode = (m: string) => $<HTMLButtonElement>(`.people-mode [data-mode="${m}"]`);
        expect(mode('one').getAttribute('aria-checked')).toBe('true');
        // The default carries its warning, in view at once: whoever has the link can open it again.
        expect($('.people-one-warn').hidden).toBe(false);
        expect($('.people-one-warn').textContent).toBe(t('people.one.warn'));
        expect(localStorage.getItem('gift.links')).toBeNull();
        mode('each').click();
        expect(draft.oneLink).toBe(false);
        expect(localStorage.getItem('gift.links')).toBe('each');
        // Another visit: the switch starts where it was left.
        app.stop();
        resetCreate();
        app = boot();
        await flush();
        expect(draft.oneLink).toBe(false);
        $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
        await flush();
        mode('one').click();
        expect(draft.oneLink).toBe(true);
        // Back to the default: nothing is stored.
        expect(localStorage.getItem('gift.links')).toBeNull();
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
    });
});

describe('the remembered choice, where the browser keeps nothing', () => {
    it('storage that refuses: the page starts on one link and the switch still moves', async () => {
        localStorage.removeItem('gift.links');
        const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('refused');
        });
        const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('refused');
        });
        const rem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
            throw new Error('refused');
        });
        try {
            resetCreate();
            app = boot();
            await flush();
            expect(draft.oneLink).toBe(true);
            $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
            await flush();
            $<HTMLButtonElement>('.people-mode [data-mode="each"]').click();
            expect(draft.oneLink).toBe(false);
            $<HTMLButtonElement>('.people-mode [data-mode="one"]').click();
            expect(draft.oneLink).toBe(true);
        } finally {
            get.mockRestore();
            set.mockRestore();
            rem.mockRestore();
        }
    });
});

describe('a total and a split', () => {
    /** The one figure on screen: the box of the total is the sum of the rows. */
    const holds = (): void => expect(sats(totalBox().value), `${totalBox().value} = ${amounts().join(' + ')}`).toBe(amounts().reduce((a, x) => a + sats(x), 0n));

    it('the amount typed before becomes the total, shared out evenly over the rows; cancelling gives the one amount back', async () => {
        await several('1000');
        expect($('#f-amount').closest<HTMLElement>('.field')!.hidden).toBe(true);
        expect(totalBox().value).toBe('1000');
        expect(amounts()).toEqual(['500', '500']);
        expect($('label[for="f-total"]').textContent).toBe(t('people.total.label'));
        expect([split('even').textContent, split('random').textContent]).toEqual([t('people.split.even'), t('people.split.random')]);
        // The total stands above the rows.
        const body = [...$('.people-body').children];
        expect(body.indexOf($('.people-total-block'))).toBeLessThan(body.indexOf($('.people-rows')));
        holds();
        // What does not divide goes to the first rows, one XEC at a time.
        $<HTMLButtonElement>('.people-inc').click();
        expect(amounts()).toEqual(['334', '333', '333']);
        holds();
        // The fee the giver covers stays on top of the total, and the note says what will be paid.
        const fee = (await import('../core')).takeFeeEstimate(false);
        expect($('.people-body').parentElement!.parentElement!.contains($('.fee-note'))).toBe(true);
        $<HTMLInputElement>('#f-fee').click();
        expect($('.fee-note').textContent).toBe(t('people.fee.on', { total: formatXec(100_000n + fee * 3n, 'en'), n: 3, fee: formatXec(fee * 3n, 'en') }));
        cancel('people');
        expect($('#f-amount').closest<HTMLElement>('.field')!.hidden).toBe(false);
        expect($<HTMLInputElement>('#f-amount').value).toBe('1000');
        expect(draft.amount).toBe('1000');
        expect(draft.people).toEqual([]);
        expect(draft.split).toBeNull();
        // Opened again with another amount: a fresh split of that one.
        type($<HTMLInputElement>('#f-amount'), '50.50');
        opt('people').click();
        expect(amounts()).toEqual(['25.50', '25']);
        expect(totalBox().value).toBe('50.50');
        holds();
        cancel('people');
        // Too little for two gifts: it stays whole in the first row, the second asks for its own.
        type($<HTMLInputElement>('#f-amount'), '15');
        opt('people').click();
        expect(amounts()).toEqual(['15', '']);
        expect(totalBox().value).toBe('15');
        expect($('#f-why').textContent).toContain(t('people.need.amount', { n: 2 }));
        cancel('people');
        // Nothing typed before: empty rows, and a total of nothing.
        type($<HTMLInputElement>('#f-amount'), '');
        opt('people').click();
        expect(amounts()).toEqual(['', '']);
        expect(totalBox().value).toBe('');
        expect(newSecret).not.toHaveBeenCalled();
    });

    it('the total is always the sum of the rows: a total typed is shared out at once, a row typed moves the total, one that cannot be shared out says why', async () => {
        await several('1000');
        $<HTMLButtonElement>('.people-inc').click();
        const total = totalBox();
        // A total typed: an even split at once, and the box is left as it was typed.
        total.focus();
        type(total, '900');
        expect(amounts()).toEqual(['300', '300', '300']);
        expect(total.value).toBe('900');
        expect(total.classList.contains('input--bad')).toBe(false);
        holds();
        type(total, '1 000,50');
        expect(amounts()).toEqual(['334.50', '333', '333']);
        expect(total.value).toBe('1 000,50');
        holds();
        // Left: the box says the same sum in the page's own spelling.
        total.dispatchEvent(new Event('blur'));
        expect(total.value).toBe('1000.50');
        holds();
        // Too little for three gifts of ten: the rows stay, the box is marked and says why; on leaving it goes back.
        const before = amounts();
        total.focus();
        type(total, '20');
        expect(amounts()).toEqual(before);
        expect(total.classList.contains('input--bad')).toBe(true);
        expect(total.getAttribute('aria-invalid')).toBe('true');
        expect($('#f-total-msg').textContent).toBe(t('people.total.low', { min: '10', n: 3, least: '30' }));
        expect($('#f-total-msg').closest('details')).toBeNull();
        type(total, 'ab');
        expect(amounts()).toEqual(before);
        expect($('#f-total-msg').textContent).toBe(t('create.err.nan'));
        // The rows were never touched by it, so Create is still as it was.
        expect(createBtn().disabled).toBe(false);
        total.dispatchEvent(new Event('blur'));
        expect(total.value).toBe('1000.50');
        expect(total.classList.contains('input--bad')).toBe(false);
        expect($('#f-total-msg').textContent).toBe('');
        holds();
        // The same figure, then Enter (the form is asked to create): the box is reset to the sum, and what was said of
        // the figure goes with it. Nothing is left under a box that is right.
        total.focus();
        type(total, '5');
        expect($('#f-total-msg').textContent).toBe(t('people.total.low', { min: '10', n: 3, least: '30' }));
        submit();
        expect(total.value).toBe('1000.50');
        expect($('#f-total-msg').textContent).toBe('');
        expect(total.classList.contains('input--bad')).toBe(false);
        expect(total.getAttribute('aria-invalid')).toBe('false');
        buttonByText(app!.root, t('create.confirm.cancel')).click();
        holds();
        // A row typed by hand: the total follows it, whatever it is.
        type(all<HTMLInputElement>('.people-amount')[0]!, '100');
        expect(total.value).toBe('766');
        holds();
        type(all<HTMLInputElement>('.people-amount')[1]!, '');
        expect(total.value).toBe('433');
        holds();
        type(all<HTMLInputElement>('.people-amount')[1]!, '67');
        expect(total.value).toBe('500');
        holds();
    });

    it('split evenly, or by chance: the same total, another way; adding or removing a row keeps an untouched split and leaves a typed one alone', async () => {
        await several('1000');
        fill([{}, {}, {}, {}, {}]);
        expect(amounts()).toEqual(['200', '200', '200', '200', '200']);
        // By chance: the same total, every part at least ten, and the button now offers another draw.
        split('random').click();
        expect(draft.split).toBe('random');
        expect(split('random').textContent).toBe(t('people.split.again'));
        expect(totalBox().value).toBe('1000');
        holds();
        const first = amounts();
        expect(first.every(a => sats(a) >= FLOOR_SATS && sats(a) % 100n === 0n)).toBe(true);
        expect(new Set(first).size).toBeGreaterThan(1);
        const draws = new Set<string>();
        for (let i = 0; i < 12; i++) {
            split('random').click();
            expect(totalBox().value).toBe('1000');
            holds();
            draws.add(amounts().join(','));
        }
        expect(draws.size).toBeGreaterThan(6);
        // Still an untouched split: a new row, or one row fewer, and the same total is drawn again the same way.
        $<HTMLButtonElement>('.people-inc').click();
        expect(amounts().length).toBe(6);
        expect(amounts().every(a => sats(a) >= FLOOR_SATS)).toBe(true);
        expect(totalBox().value).toBe('1000');
        expect(split('random').textContent).toBe(t('people.split.again'));
        all<HTMLButtonElement>('.people-remove')[0]!.click();
        all<HTMLButtonElement>('.people-remove')[0]!.click();
        expect(amounts().length).toBe(4);
        expect(totalBox().value).toBe('1000');
        holds();
        // Evenly again: equal parts, and the other button is back to its first name.
        split('even').click();
        expect(amounts()).toEqual(['250', '250', '250', '250']);
        expect(split('random').textContent).toBe(t('people.split.random'));
        all<HTMLButtonElement>('.people-remove')[3]!.click();
        expect(amounts()).toEqual(['334', '333', '333']);
        holds();
        // A row typed by hand: from now on a new row comes empty, a removed one takes its amount with it, the total follows.
        type(all<HTMLInputElement>('.people-amount')[2]!, '66');
        expect(draft.split).toBeNull();
        expect(totalBox().value).toBe('733');
        $<HTMLButtonElement>('.people-inc').click();
        expect(amounts()).toEqual(['334', '333', '66', '']);
        expect(totalBox().value).toBe('733');
        all<HTMLButtonElement>('.people-remove')[0]!.click();
        expect(amounts()).toEqual(['333', '66', '']);
        expect(totalBox().value).toBe('399');
        holds();
        // A press on a split takes what the rows come to and shares it out over all of them, the empty one too.
        split('even').click();
        expect(amounts()).toEqual(['133', '133', '133']);
        holds();
        // Too little to go round (nine rows, forty XEC): refused, said why, and the rows stay.
        cancel('people');
        type($<HTMLInputElement>('#f-amount'), '40');
        opt('people').click();
        expect(amounts()).toEqual(['20', '20']);
        for (let i = 0; i < 7; i++) $<HTMLButtonElement>('.people-inc').click();
        // The split stopped being kept when it could no longer go round: four rows of ten, then empty ones.
        expect(amounts().slice(0, 4)).toEqual(['10', '10', '10', '10']);
        expect(amounts().slice(4)).toEqual(['', '', '', '', '']);
        holds();
        for (const how of ['even', 'random'] as const) {
            split(how).click();
            expect($('#f-total-msg').textContent).toBe(t('people.total.low', { min: '10', n: 9, least: '90' }));
            expect(amounts().slice(0, 4)).toEqual(['10', '10', '10', '10']);
            holds();
        }
        expect(newSecret).not.toHaveBeenCalled();
    });

    it('gifts that are only a token: every row is held at the least amount, and the total and the split step aside', async () => {
        await several('1000');
        $<HTMLButtonElement>('.people-inc').click();
        type(all<HTMLInputElement>('.people-amount')[0]!, '400');
        expect(amounts()).toEqual(['400', '333', '333']);
        opt('token').click();
        const only = buttonByText($('.opt-panel[data-opt="token"]'), t('create.tokenonly'));
        expect(only.closest<HTMLElement>('.opt-row')!.hidden).toBe(false);
        only.click();
        const least = String(FLOOR_SATS / 100n);
        expect(draft.tokenOnly).toBe(true);
        expect(amounts()).toEqual([least, least, least]);
        expect(all<HTMLInputElement>('.people-amount').every(a => a.disabled)).toBe(true);
        expect($('.people-total-block').hidden).toBe(true);
        // No fee is added on top: the XEC of such a gift is the fee. What they come to is still said.
        expect($('label[for="f-fee"]').hidden).toBe(true);
        expect($('.fee-note').hidden).toBe(false);
        expect($('.fee-note').textContent).toContain(formatXec(FLOOR_SATS * 3n, 'en'));
        $<HTMLButtonElement>('.people-inc').click();
        expect(amounts()).toEqual([least, least, least, least]);
        all<HTMLButtonElement>('.people-remove')[3]!.click();
        expect(createBtn().disabled).toBe(false);
        // Switched off with the same rows: what they held before is back, and the total with it.
        only.click();
        expect(draft.tokenOnly).toBe(false);
        expect($('.people-total-block').hidden).toBe(false);
        expect(all<HTMLInputElement>('.people-amount').every(a => !a.disabled)).toBe(true);
        expect(amounts()).toEqual(['400', '333', '333']);
        expect(totalBox().value).toBe('1066');
        // Made as token-only gifts: the least amount each, nothing on top, and the token step is what comes next.
        only.click();
        await confirmBatch();
        const b = getBatch()!;
        expect(b.gifts.map(g => g.sats)).toEqual([FLOOR_SATS, FLOOR_SATS, FLOOR_SATS]);
        expect(b.feeCovered).toBeUndefined();
        expect(b.tokenOnly).toBe(true);
        expect(b.withToken).toBe(true);
        expect(draft.tokenOnly).toBe(false);
        expect(draft.peopleWas).toBeNull();
    });

    it('"token only" switched on before the table is opened: the rows start held, and come back as a split of the amount that stood before', async () => {
        app = boot();
        await flush();
        type($<HTMLInputElement>('#f-amount'), '888');
        opt('token').click();
        const only = buttonByText($('.opt-panel[data-opt="token"]'), t('create.tokenonly'));
        only.click();
        opt('people').click();
        expect(amounts()).toEqual(['10', '10']);
        expect($('.people-total-block').hidden).toBe(true);
        only.click();
        expect(amounts()).toEqual(['444', '444']);
        expect(totalBox().value).toBe('888');
        expect($<HTMLInputElement>('#f-amount').value).toBe('888');
    });

    it('"token only" switched off after a row was added or removed: each row gets back what it held, a new row comes back empty, no amount is made up', async () => {
        await several('100');
        fill([{ amount: '500' }, { amount: '700' }]);
        opt('token').click();
        const only = buttonByText($('.opt-panel[data-opt="token"]'), t('create.tokenonly'));
        only.click();
        $<HTMLButtonElement>('.people-inc').click();
        expect(amounts()).toEqual(['10', '10', '10']);
        only.click();
        // Not 34/33/33 out of the 100 that stood in the amount box long ago.
        expect(amounts()).toEqual(['500', '700', '']);
        expect(totalBox().value).toBe('1200');
        expect(draft.split).toBeNull();
        expect(createBtn().disabled).toBe(true);
        expect($('#f-why').textContent).toContain(t('people.need.amount', { n: 3 }));
        // A row removed while they were held: the rows that are left get back their own amounts, not their neighbours'.
        type(all<HTMLInputElement>('.people-amount')[2]!, '300');
        only.click();
        all<HTMLButtonElement>('.people-remove')[0]!.click();
        expect(amounts()).toEqual(['10', '10']);
        only.click();
        expect(amounts()).toEqual(['700', '300']);
        expect(totalBox().value).toBe('1000');
        expect(newSecret).not.toHaveBeenCalled();
    });

    it('a change under the read-back that moves what is funded drops the read-back: the token option opened there is asked about again', async () => {
        await several('100');
        fill([{ amount: '50' }, { amount: '50' }]);
        $<HTMLInputElement>('#f-fee').click();
        const plain = takeFeeEstimate(false);
        const more = takeFeeEstimate(true);
        expect(more > plain).toBe(true);
        submit();
        expect($('.confirm-step').textContent).toContain(formatXec(10_000n + plain * 2n, 'en'));
        // Under the read-back the giver says the gifts will carry a token: each now costs more than was read back.
        opt('token').click();
        const hold = buttonByText(app!.root, t('create.confirm.hold'));
        hold.click();
        hold.click();
        await flush();
        expect(getBatch()).toBeNull();
        expect(newSecret).not.toHaveBeenCalled();
        expect(app!.root.querySelector('.confirm-step')).toBeNull();
        // Asked again, with the new figure; then made at that figure.
        submit();
        expect($('.confirm-step').textContent).toContain(formatXec(10_000n + more * 2n, 'en'));
        // So do "token only" and who pays the fee, switched under the read-back.
        $<HTMLInputElement>('#f-fee').click();
        const again = buttonByText(app!.root, t('create.confirm.hold'));
        again.click();
        again.click();
        await flush();
        expect(getBatch()).toBeNull();
        submit();
        buttonByText($('.opt-panel[data-opt="token"]'), t('create.tokenonly')).click();
        const third = buttonByText(app!.root, t('create.confirm.hold'));
        third.click();
        third.click();
        await flush();
        expect(getBatch()).toBeNull();
        expect(newSecret).not.toHaveBeenCalled();
        buttonByText($('.opt-panel[data-opt="token"]'), t('create.tokenonly')).click();
        $<HTMLInputElement>('#f-fee').click();
        await confirmBatch();
        const b = getBatch()!;
        expect(b.withToken).toBe(true);
        expect(b.feeCovered).toBe(more);
        expect(b.gifts.map(g => g.sats)).toEqual([5_000n + more, 5_000n + more]);
    });

    it('token-only gifts are not called ready, and nothing says to send a link, until every gift holds its token; the token step is not optional', async () => {
        const token = (tokenId: string) => ({ token: true, tokenInfo: { tokenId, kind: 'alp' as const, atoms: 525n, baton: false } });
        const ID = 'ab'.repeat(32);
        await several('100');
        opt('token').click();
        buttonByText($('.opt-panel[data-opt="token"]'), t('create.tokenonly')).click();
        await confirmBatch();
        const b = getBatch()!;
        expect(b.tokenOnly).toBe(true);
        const text = (): string => app!.root.textContent ?? '';
        const h1 = (): string => app!.root.querySelector('h1')!.textContent ?? '';
        // The token step stands open and is not called optional.
        const step = [...app!.root.querySelectorAll<HTMLDetailsElement>('details.fold')].find(d => d.querySelector('#f-btok-id'))!;
        expect(step.open).toBe(true);
        expect(step.querySelector('summary')!.textContent).toBe(t('batch.tok.title.must'));
        expect(text()).not.toContain(t('batch.tok.title'));
        // The XEC of every gift arrives: funded, but not ready. No word of sending a link; what to do now is said in view.
        buttonByText(app!.root, t('batch.skip')).click();
        buttonByText(app!.root, t('batch.skip.yes')).click();
        for (const g of b.gifts) app!.chain.fund(g.place.address, g.sats);
        await until(() => text().includes(t('batch.status.all', { n: 2 })));
        expect(h1()).not.toBe(t('batch.title', { n: 2 }));
        expect(h1()).toBe(t('created.many.some', { k: 2, n: 2 }));
        expect($('.batch-next').hidden).toBe(true);
        const next = $('.batch-token-next');
        expect(next.hidden).toBe(false);
        expect(next.textContent).toBe(t('batch.tokenonly.next'));
        expect(next.closest('details')).toBeNull();
        // One gift has its token, the other not yet: still not ready.
        app!.chain.fund(b.gifts[0]!.place.address, 546n, token(ID));
        await until(() => all('.batch-row')[0]!.textContent!.includes(t('batch.row.token')));
        expect(h1()).toBe(t('created.many.some', { k: 2, n: 2 }));
        expect($('.batch-next').hidden).toBe(true);
        expect(next.hidden).toBe(false);
        // Every gift holds its token: now they are ready, and the next thing is to send the links.
        app!.chain.fund(b.gifts[1]!.place.address, 546n, token(ID));
        await until(() => h1() === t('batch.title', { n: 2 }), 30_000);
        expect($('.batch-next').hidden).toBe(false);
        expect(next.hidden).toBe(true);
        // The record of each such gift says it is a token gift, as one made alone would.
        expect(loadSent().length).toBe(2);
        expect(loadSent().every(x => x.tokenOnly === true)).toBe(true);
    }, 40_000);

    it('gifts that merely carry a token are ready when their XEC is in: the token step keeps its "optional"', async () => {
        await several('100');
        opt('token').click();
        await confirmBatch();
        const b = getBatch()!;
        expect(b.tokenOnly).toBeUndefined();
        expect(app!.root.textContent).toContain(t('batch.tok.title'));
        for (const g of b.gifts) app!.chain.fund(g.place.address, g.sats);
        await until(() => app!.root.querySelector('h1')!.textContent === t('batch.title', { n: 2 }));
        expect($('.batch-next').hidden).toBe(false);
        expect($('.batch-token-next').hidden).toBe(true);
    });

    it('nothing typed on the way is kept: no amount, name, answer, key or link in storage before or after', async () => {
        await several('1000');
        fill([{ name: 'An' }, { name: 'Binh', answer: 'bông' }, { name: 'Chi' }]);
        split('random').click();
        mode('one').click();
        riddle('Our cat?', 'miu miu');
        $<HTMLButtonElement>('.pick-change').click();
        $<HTMLButtonElement>('#f-why').click();
        expect(stored()).not.toMatch(/Binh|miu miu|bông|Our cat/);
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
        // A language switch draws the step again: what was typed is still there, the split still remembered.
        const was = amounts();
        app!.stop();
        app = boot();
        await flush();
        expect(amounts()).toEqual(was);
        expect(split('random').textContent).toBe(t('people.split.again'));
        expect(mode('one').getAttribute('aria-checked')).toBe('true');
        expect(newSecret).not.toHaveBeenCalled();
        // (The answer's repeat is never kept, even for a redraw: it is typed once more.)
        type($<HTMLInputElement>('#f-riddle-a2'), 'miu miu');
        await confirmBatch();
        expect(stored()).not.toMatch(/Binh|miu miu|bông|Our cat/);
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
    });
});

describe('the switch that shows the amount first, for several people', () => {
    const row = (): HTMLElement => $<HTMLElement>('.check--show');
    const show = (): HTMLInputElement => $<HTMLInputElement>('#f-show');

    it('offered for one link for all, not for a link each with no riddle and no time; a choice not offered stays the giver\'s and comes back with the switch', async () => {
        await several('100');
        fill([{ amount: '50' }, { amount: '50' }]);
        mode('each').click();
        await flush();
        expect(row().hidden).toBe(true);
        mode('one').click();
        await flush();
        expect(row().hidden).toBe(false);
        expect(show().checked).toBe(false);
        show().click();
        expect(draft.showAmount).toBe(true);
        // A link each: nothing is held back and the switch goes; the choice stays the giver's (remembered), and is
        // not sent. Back to one link, the switch is back as it was left.
        mode('each').click();
        await flush();
        expect(row().hidden).toBe(true);
        expect(draft.showAmount).toBe(true);
        mode('one').click();
        await flush();
        expect(row().hidden).toBe(false);
        expect(show().checked).toBe(true);
        show().click();
        expect(show().checked).toBe(false);
        // A link each with a riddle holds something back: offered there.
        mode('each').click();
        riddle('Our café?', 'Giảng');
        await flush();
        expect(row().hidden).toBe(false);
    });

    it('the read-back says it; switched under the read-back, the hold makes nothing; made, the one link carries it, the choice is remembered as one word and the next gift starts with it on', async () => {
        await several('100');
        fill([{ amount: '50' }, { amount: '50' }]);
        mode('one').click();
        feeOff();
        await flush();
        expect(localStorage.getItem('gift.show')).toBeNull();
        show().click();
        expect(localStorage.getItem('gift.show')).toBe('on');
        submit();
        expect($('.confirm-step').textContent).toContain(t('create.show.read'));
        // Switched off under the read-back: what was read back is not what would be made.
        show().click();
        const hold = buttonByText(app!.root, t('create.confirm.hold'));
        hold.click();
        hold.click();
        await flush();
        expect(getBatch()).toBeNull();
        expect(app!.root.querySelector('.confirm-step')).toBeNull();
        // Read back again, without it: no line; on again, the line is back, and the link is made with the mark.
        submit();
        expect($('.confirm-step').textContent).not.toContain(t('create.show.read'));
        show().click();
        const again = buttonByText(app!.root, t('create.confirm.hold'));
        again.click();
        again.click();
        await flush();
        expect(getBatch()).toBeNull();
        submit();
        expect($('.confirm-step').textContent).toContain(t('create.show.read'));
        await confirmBatch();
        const b = getBatch()!;
        expect(decodeFragment(b.link!.slice(b.link!.indexOf('#')))!.showAmount).toBe(true);
        // Remembered: the next gift starts with it on. Only the one word is kept, nothing about the gift.
        expect(draft.showAmount).toBe(true);
        expect(localStorage.getItem('gift.show')).toBe('on');
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
    });

    it('switched off, the word is removed: the default (off) is never stored', async () => {
        await several('100');
        fill([{ amount: '50' }, { amount: '50' }]);
        mode('one').click();
        await flush();
        show().click();
        expect(localStorage.getItem('gift.show')).toBe('on');
        show().click();
        expect(localStorage.getItem('gift.show')).toBeNull();
        expect(draft.showAmount).toBe(false);
    });
});
