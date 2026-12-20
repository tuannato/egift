import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { comeBackOf, newerRule, type Rule } from '../core/guard/rule';
import { GIFTS_MAX } from '../core/limits';
import { ALL_LANGS, setLang, t } from '../i18n';
import '../i18n/all';
import { draft, freshGuard } from './draft';
import { END_PRESETS, clockBy, guardPanel, ruleOf, ruleWords, type GuardPanel } from './guardPanel';
import { madeBodies } from './guardMade';
import { loadGuardPrefs, saveGuardPrefs } from './guardPrefs';
import { fmtDraw, fmtSpan } from './guardWords';
import { resetCreate } from './screens/create';
import { clearBatch } from './session';
import { fmtClock } from './timed';
import { whenValue } from './timedPanel';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

/* At a set time with a draw, the giver may have names taken ahead of it: the row on the rules page, what is said of
   it, the rule it makes, and the hold of an hour that came with it. */

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string): T[] => [...document.querySelectorAll<T>(sel)];
/** A whole minute this many minutes ahead. */
const ahead = (min: number): number => Math.ceil((Date.now() / 1000 + min * 60) / 60) * 60;

describe('names taken ahead, on the rules page', () => {
    let panel: GuardPanel | null = null;
    beforeEach(() => {
        setLang('en');
        setGuardedLinksForTests(true);
        localStorage.clear();
        Object.assign(draft.guard, freshGuard(), { fresh: false });
    });
    afterEach(() => {
        panel?.stop();
        panel = null;
        setGuardedLinksForTests(null);
        document.body.replaceChildren();
        vi.restoreAllMocks();
    });

    /** The panel on its own, in a scroller as the capsule holds it, with the form as given and `gifts` gifts. */
    function mount(form: Partial<typeof draft.guard>, gifts = 4): GuardPanel {
        Object.assign(draft.guard, form);
        panel?.stop();
        document.body.replaceChildren();
        panel = guardPanel({ onChange: () => panel?.sync({ working: false, gifts }) });
        const scroller = document.createElement('div');
        scroller.className = 'cap-scroll';
        scroller.append(panel.el);
        document.body.append(scroller);
        panel.sync({ working: false, gifts });
        return panel;
    }
    const menu = (id: string): HTMLSelectElement => $<HTMLSelectElement>(`#${id}`);
    const choose = (id: string, value: string): void => {
        const m = menu(id);
        m.value = value;
        m.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const row = (id: string): HTMLElement => $(`#${id}`).closest<HTMLElement>('.guard-row')!;
    const choice = (): Rule => {
        const s = panel!.state();
        if (!('choice' in s)) throw new Error(s.why);
        return ruleOf(s.choice, s.password)!;
    };
    const sumRow = (key: string): HTMLElement | null => document.querySelector<HTMLElement>(`#f-guard-sum .guard-sum-row[data-fact="${key}"]`);
    const points = (): string[] => all('.guard-how dt').map(d => d.textContent ?? '');

    it('is a row of the card right under the hold only at a set time with a draw, on a link that may have one', () => {
        const at = whenValue(ahead(600));
        mount({ when: 'now' });
        expect(document.querySelector('#f-guard-early')).toBeNull();
        expect(points()).not.toContain(t('guard.early.label'));
        mount({ when: 'at', at });
        expect(document.querySelector('#f-guard-early')).toBeNull();
        mount({ when: 'drip', at, window: 30 }, 6);
        expect(document.querySelector('#f-guard-early')).toBeNull();
        mount({ when: 'at', at, window: 30 }, GIFTS_MAX + 1);
        expect(document.querySelector('#f-guard-early')).toBeNull();
        mount({ when: 'at', at, window: 30 });
        expect(row('f-guard-hold').nextElementSibling).toBe(row('f-guard-early'));
        expect(row('f-guard-early').nextElementSibling).toBe(row('f-guard-pernet'));
        // Its name, what it is for, and a menu: off first, then half an hour to a day.
        expect(row('f-guard-early').querySelector('label')!.textContent).toBe(t('guard.early.label'));
        expect(row('f-guard-early').querySelector('label')!.htmlFor).toBe('f-guard-early');
        expect($('#f-guard-early-hint').textContent).toBe(t('guard.early.why'));
        expect([...menu('f-guard-early').options].map(o => [o.value, o.textContent])).toEqual([
            ['0', t('guard.window.off')],
            ...[1800, 3600, 7200, 10800, 21600, 43200, 86400].map(s => [String(s), fmtSpan(s)]),
        ]);
        expect(menu('f-guard-early').value).toBe('0');
        expect(menu('f-guard-early').getAttribute('aria-describedby')).toBe('f-guard-early-hint f-guard-early-says');
        // Its point in the fold, right after the hold's, as the rows.
        expect(points().indexOf(t('guard.early.label'))).toBe(points().indexOf(t('guard.hold.label')) + 1);
        // Off, nothing is sent and nothing is said under it; the summary says it is off, as no change.
        expect('early' in choice()).toBe(false);
        expect($('#f-guard-early-says').closest<HTMLElement>('.guard-row-more')!.hidden).toBe(true);
        expect([sumRow('early')!.dataset.said, sumRow('early')!.dataset.edited, sumRow('early')!.querySelector('.guard-sum-val')!.textContent]).toEqual(['no', 'no', t('guard.window.off')]);
        // The draw off: the row goes, and so does what was chosen in it from the rule.
        choose('f-guard-early', '7200');
        expect(choice().early).toBe(7200);
        choose('f-guard-window', '0');
        expect(document.querySelector('#f-guard-early')).toBeNull();
        expect(sumRow('early')).toBeNull();
        expect('early' in choice()).toBe(false);
        // Back on: as it was chosen.
        choose('f-guard-window', '30');
        expect(menu('f-guard-early').value).toBe('7200');
        expect(choice().early).toBe(7200);
    });

    it('says from when names are taken and when those with a name come back; the rule, the summary and the read-back say the same', () => {
        const t0 = ahead(600);
        mount({ when: 'at', at: whenValue(t0), window: 30 });
        choose('f-guard-early', '7200');
        const back = comeBackOf({ when: { kind: 'at', t: t0 }, windowSec: 30, holdSec: 900 })!;
        const words = { time: clockBy(t0 - 7200, t0), from: clockBy(back.from, t0), to: clockBy(back.to, t0) };
        expect($('#f-guard-early-says').textContent).toBe(t('guard.early.says', words));
        expect($('#f-guard-early-says').closest<HTMLElement>('.guard-row-more')!.hidden).toBe(false);
        const rule = choice();
        expect(rule).toMatchObject({ when: { kind: 'at', t: t0 }, windowSec: 30, early: 7200 });
        expect(newerRule(rule)).toBe(true);
        // The read-back: right after the hold's line.
        const lines = ruleWords(rule);
        expect(lines[lines.indexOf(t('guard.rule.hold', { len: fmtSpan(900) })) + 1]).toBe(t('guard.rule.early', words));
        // The summary: right after the hold, the length, from when, marked as changed.
        const r = sumRow('early')!;
        expect(r.previousElementSibling).toBe(sumRow('hold'));
        expect([r.dataset.said, r.dataset.edited, r.querySelector('.guard-sum-val')!.textContent, r.querySelector('.guard-sum-sub')!.textContent]).toEqual(['yes', 'yes', fmtSpan(7200), t('guard.sum.early', { time: words.time })]);
        // Two times of the set time's day are said as the hour alone.
        if (new Date((t0 - 7200) * 1000).toDateString() === new Date(t0 * 1000).toDateString()) expect(words.time).toBe(fmtClock(t0 - 7200));
    });

    it('where that moment has passed, says that names are taken from when the link is made', () => {
        const t0 = ahead(90);
        mount({ when: 'at', at: whenValue(t0), window: 60 });
        choose('f-guard-early', '7200');
        const back = comeBackOf({ when: { kind: 'at', t: t0 }, windowSec: 60, holdSec: 900 })!;
        expect($('#f-guard-early-says').textContent).toBe(t('guard.early.now', { time: clockBy(t0 - 7200, t0), from: clockBy(back.from, t0), to: clockBy(back.to, t0) }));
        expect(sumRow('early')!.querySelector('.guard-sum-sub')!.textContent).toBe(t('guard.sum.early.now'));
        expect(choice().early).toBe(7200);
    });

    it('a day ahead names the day of the moment it opens', () => {
        const t0 = ahead(600);
        mount({ when: 'at', at: whenValue(t0), window: 30 });
        choose('f-guard-early', '86400');
        expect(clockBy(t0 - 86400, t0)).not.toBe(fmtClock(t0 - 86400));
        expect($('#f-guard-early-says').textContent).toContain(clockBy(t0 - 86400, t0));
    });

    it('is kept for the next gift, back to the defaults takes it off, and a kept value the rule does not know is left out', () => {
        mount({ when: 'at', at: whenValue(ahead(600)), window: 30 });
        choose('f-guard-early', '3600');
        expect(loadGuardPrefs().early).toBe(3600);
        Object.assign(draft.guard, freshGuard());
        mount({});
        expect(draft.guard.early).toBe(3600);
        $<HTMLButtonElement>('#f-guard-sum-reset').click();
        expect(draft.guard.early).toBe(0);
        expect(loadGuardPrefs().early).toBeUndefined();
        localStorage.setItem('gift.guard', JSON.stringify({ v: 2, early: 5400 }));
        expect(loadGuardPrefs()).toEqual({});
        saveGuardPrefs({ early: 86400 });
        expect(loadGuardPrefs()).toEqual({ early: 86400 });
    });

    it('a hold of an hour: an end of an hour after a set time with a draw is too short, not offered, and one chosen before says so', () => {
        const t0 = ahead(600);
        mount({ when: 'at', at: whenValue(t0), window: 30, end: '1h' });
        expect(choice().end).toBe(t0 + 3600);
        $<HTMLButtonElement>('#f-guard-hold [data-sec="3600"]').click();
        expect(draft.guard.hold).toBe(3600);
        // An end before the draw and its hold are over will not do: why, at the menu, which takes the caret.
        const s = panel!.state();
        expect('why' in s && s.why).toBe(t('guard.need.end', { min: fmtSpan(3660), days: 60 }));
        expect('field' in s && s.field).toBe(menu('f-guard-end'));
        expect($('#f-guard-end-says').textContent).toBe(t('guard.need.end', { min: fmtSpan(3660), days: 60 }));
        expect($('#f-guard-end-says').classList.contains('field-msg--bad')).toBe(true);
        expect(menu('f-guard-end').getAttribute('aria-invalid')).toBe('true');
        // Still in the menu while chosen; once another is chosen, gone from it.
        const hour = [...menu('f-guard-end').options].find(o => o.value === '1h')!;
        expect(hour.hidden).toBe(false);
        choose('f-guard-end', '3h');
        expect([hour.hidden, hour.disabled]).toEqual([true, true]);
        expect(choice().end).toBe(t0 + 3 * 3600);
        expect(menu('f-guard-end').hasAttribute('aria-invalid')).toBe(false);
        // Without the draw, an hour is enough again: offered.
        choose('f-guard-window', '0');
        expect([hour.hidden, hour.disabled]).toEqual([false, false]);
        // Right away, an hour always is.
        mount({ when: 'now', end: '1h', hold: 3600 });
        expect(choice().holdSec).toBe(3600);
        expect(choice().end).toBeGreaterThan(Date.now() / 1000 + 3500);
        expect(END_PRESETS[0]).toEqual(['1h', 3600]);
    });

    it('the five lengths of the hold stand in two groups, two and three', () => {
        mount({});
        const groups = all('#f-guard-hold > .guard-seg-pair');
        expect(groups.map(g => [g.className, [...g.children].map(x => (x as HTMLElement).dataset.sec)])).toEqual([
            ['guard-seg-pair guard-seg-2', ['60', '180']],
            ['guard-seg-pair guard-seg-3', ['900', '1800', '3600']],
        ]);
    });

    it('says its words in every language, with no blank left', () => {
        const t0 = ahead(600);
        for (const lang of ALL_LANGS) {
            setLang(lang);
            mount({ when: 'at', at: whenValue(t0), window: 30, early: 10800 });
            const said = [row('f-guard-early').textContent ?? '', sumRow('early')!.textContent ?? '', ruleWords(choice()).join(' ')].join(' ');
            expect(said, lang).not.toMatch(/[{}]/);
            expect($('#f-guard-early-says').textContent, lang).toContain(clockBy(comeBackOf({ when: { kind: 'at', t: t0 }, windowSec: 30, holdSec: 900 })!.to, t0));
            expect(row('f-guard-early').querySelector('label')!.textContent, lang).toBe(t('guard.early.label'));
            expect(fmtDraw(30), lang).not.toBe('');
        }
        setLang('en');
    });
});

describe('names taken ahead, in the link that is made', () => {
    let app: Booted | null = null;
    beforeEach(() => {
        resetPage('en');
        setGuardedLinksForTests(true);
    });
    afterEach(() => {
        setGuardedLinksForTests(null);
        app?.stop();
        app = null;
        clearBatch();
        resetCreate();
    });
    const in$ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
    async function until(fn: () => boolean, ms = 20_000): Promise<void> {
        const end = Date.now() + ms;
        while (!fn()) {
            if (Date.now() > end) throw new Error('timed out');
            await new Promise(r => setTimeout(r, 10));
        }
    }
    const pick = (id: string, value: string): void => {
        const m = in$<HTMLElement>(`#${id}`);
        if (m instanceof HTMLSelectElement) {
            m.value = value;
            m.dispatchEvent(new Event('change', { bubbles: true }));
            return;
        }
        m.querySelector<HTMLButtonElement>(`[role="radio"][data-v="${value}"]`)!.click();
    };

    it('is in the rule sealed for the guard, and the quote shows the rule first, since an older guard would not know it', async () => {
        const t0 = ahead(24 * 60);
        app = boot();
        await flush();
        type(in$<HTMLInputElement>('#f-amount'), '1000');
        in$<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
        while (app.root.querySelectorAll('.people-row').length < 4) in$<HTMLButtonElement>('.people-inc').click();
        in$<HTMLButtonElement>('.people-mode [data-mode="guard"]').click();
        await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
        pick('f-guard-when', 'at');
        type(in$<HTMLInputElement>('#f-guard-at'), whenValue(t0));
        pick('f-guard-window', '30');
        pick('f-guard-early', '21600');
        app.guard.force = { refused: 'busy' };
        in$<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        const hold = buttonByText(app.root, t('create.confirm.hold'));
        app.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
        hold.click();
        hold.click();
        await until(() => app!.root.querySelector('.guard-fail') !== null);
        const rule = (JSON.parse(madeBodies().at(-1)!) as { rule: Rule }).rule;
        expect(rule).toMatchObject({ when: { kind: 'at', t: t0 }, windowSec: 30, early: 21600 });
        const quote = app.guard.calls.filter(c => c.op === 'quote').at(-1)!;
        expect(JSON.parse(quote.body)).toMatchObject({ count: 4, rule: { early: 21600 } });
    }, 90_000);
});
