import { readFileSync, existsSync } from 'node:fs';
import { madeBodies } from './guardMade';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

vi.mock('../core', async orig => {
    const real = await orig<typeof import('../core')>();
    return { ...real, newSecret: vi.fn(real.newSecret), shuffled: vi.fn(real.shuffled), encodeLink: vi.fn(real.encodeLink) };
});

import { decodeFragment, deriveKey, encodeLink, fundingPlaces, newSecret, setGuardedLinksForTests, shuffled } from '../core';
import { b64urlEncode } from '../core/link';
import { formatXec } from '../core';
import { parseEcashAddress } from '../core/address';
import { PROJECT_ADDRESS } from '../core/project';
import { lidOf } from '../core/guard/seal';
import { setBigGuardedForTests } from '../core/gate';
import { RESCUE_PREFIX, fromRescue, rescueLine } from '../core/rescue';
import { findGifts } from '../recover/recover';
import { KEEP_SEC as SERVER_KEEP_SEC, TXIDS_MAX as SERVER_TXIDS_MAX } from '../../server/guard/guard';
import { HOLD_SEC, HOLD_STEPS, KEEP_ENDED_SEC, KEEP_SEC, START_AHEAD_DAYS, TXIDS_MAX } from '../core/guard/rule';
import { setLang, t, tables_forTest } from '../i18n';
import '../i18n/all';
import { loadSent, rememberSentMany } from './kept';
import { loadGuardPrefs, saveGuardPrefs } from './guardPrefs';
import { fmtDay, fmtDraw, fmtSpan, ruleShort } from './guardWords';
import { fmtEnd, fmtWhen } from './timedText';
import { freeFrom, readRule, type Rule } from '../core/guard/rule';
import { plainGift } from '../core/testkit';
import { parseRule } from '../core/guard/rule';
import { draft } from './draft';
import type { GuardSend } from './guardClient';
import { FEE_MOST_SATS, FUNDED_WAITS_MS, GUARD_KEEP_DAYS, honestWords, lateSays, ruleOf, ruleWords, guardDrop, guardFunded, guardNew, newFromText, prepareGuarded, rescueFile, textsAgree } from './guardGiver';
import { resetCreate } from './screens/create';
import { clearBatch, getBatch } from './session';
import { whenValue } from './timedPanel';
import { factWords, ruleFacts } from './guardPanel';
import { boot, buttonByText, flush, resetPage, stubClipboard, type, type Booted } from './testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
    // Guarded links ship switched off (`core/gate.ts`): these tests are about them, so they switch them on.
    setGuardedLinksForTests(true);
});
afterEach(() => {
    setGuardedLinksForTests(null);
    app?.stop();
    app = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.mocked(newSecret).mockReset();
    vi.mocked(shuffled).mockReset();
    vi.mocked(encodeLink).mockReset();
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
const mode = (which: 'each' | 'one' | 'guard'): HTMLButtonElement => $<HTMLButtonElement>(`.people-mode [data-mode="${which}"]`);
const opt = (id: string): HTMLButtonElement => $<HTMLButtonElement>(`.opt-btn[data-opt="${id}"]`);
const createBtn = (): HTMLButtonElement => $<HTMLButtonElement>('button[type=submit]');
const submit = (): void => void $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const box = (id: string): HTMLInputElement => $<HTMLInputElement>(`#${id}`);
const menu = (id: string): HTMLSelectElement => $<HTMLSelectElement>(`#${id}`);
/**
 * Choose an answer of one of the panel's choices, as a person does: a menu says so with `change`; answers side by side
 * (a group of radios) by a press on the one answer.
 */
const pick = (id: string, value: string): void => {
    const m = $<HTMLElement>(`#${id}`);
    if (m instanceof HTMLSelectElement) {
        m.value = value;
        m.dispatchEvent(new Event('change', { bubbles: true }));
        return;
    }
    if (m.getAttribute('role') !== 'radiogroup') throw new Error(`#${id} is neither a menu nor a group of answers`);
    const part = m.querySelector<HTMLButtonElement>(`[role="radio"][data-v="${value}"]`);
    if (part === null) throw new Error(`#${id} has no answer ${value}`);
    part.click();
};
/** The answer chosen in one of the panel's choices: a menu's value, or the checked answer of a group. */
const picked = (id: string): string => {
    const m = $<HTMLElement>(`#${id}`);
    if (m instanceof HTMLSelectElement) return m.value;
    return m.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.dataset.v ?? '';
};
/** A password wanted, typed twice. */
const password = (text: string, again = text): void => {
    pick('f-guard-pw-on', 'yes');
    type(box('f-guard-pw'), text);
    type(box('f-guard-pw2'), again);
};
const stored = (): string => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
const ALLOWED = ['gift.lang', 'gift.kept', 'gift.sent', 'gift.auto', 'gift.fav', 'gift.looks', 'gift.dest', 'gift.cover', 'gift.links', 'gift.show', 'gift.gfx', 'gift.wrap', 'gift.guard', 'gift.seat', 'gift.big'];
interface NewBody {
    lid: string;
    rule: { v: number; when: { kind: string; t?: number; k?: number; everySec?: number }; windowSec: number; perNet: number; password: boolean; board?: string; holdSec?: number; end?: number };
    gifts: unknown[];
}
// The guard is told a body only after the gifts are paid: what the create step wrote is read where the page notes it.
const news = (): NewBody[] => madeBodies().map(b => JSON.parse(b) as NewBody);

/** The page with an amount typed, "several people" open with `n` rows, and the guarded link chosen with its choices in view. */
async function guarded(n = 3, amount = '1000'): Promise<void> {
    app = boot();
    await flush();
    type(box('f-amount'), amount);
    opt('people').click();
    while (all('.people-row').length < n) $<HTMLButtonElement>('.people-inc').click();
    mode('guard').click();
    await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
}
/** The read-back and the held press; then waits for `done`. */
async function press(done: () => boolean): Promise<void> {
    submit();
    const hold = buttonByText(app!.root, t('create.confirm.hold'));
    app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
    hold.click();
    hold.click();
    await until(done);
    await flush();
}
const made = (): Promise<void> => press(() => getBatch() !== null);
const failed = (): Promise<void> => press(() => app!.root.querySelector('.guard-fail') !== null);
const back = (): void => buttonByText($('.guard-fail'), t('create.confirm.cancel')).click();
const fundBtns = (): HTMLButtonElement[] => all<HTMLButtonElement>('button').filter(b => b.textContent === t('created.fund.web'));
const fundAll = (): void => {
    const b = getBatch()!;
    // One payment for them all, as the wallet makes it: one transaction, an output for each gift.
    b.gifts.forEach((g, i) => app!.chain.fund(g.place.address, g.sats, { txid: 'ab'.repeat(32), outIdx: i }));
};

describe('several people: a link each, one link, or one guarded link', () => {
    it('is one question of three answers; the guarded one is not remembered and leaves the remembered choice as it was', async () => {
        await guarded(3);
        expect($('.people-mode').getAttribute('role')).toBe('radiogroup');
        expect(['each', 'one', 'guard'].map(m => mode(m as 'each').getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
        expect(mode('guard').textContent).toBe(t('people.guard'));
        expect(draft.guarded).toBe(true);
        expect($('.people-guard').hidden).toBe(false);
        // What the link needs stands in view, the server in bold; what each part does is in a fold, closed.
        expect($('.guard-note').textContent).toBe(t('guard.note').replace('{server}', t('guard.server')));
        expect($('.guard-note .strong').textContent).toBe(t('guard.server'));
        const how = $<HTMLDetailsElement>('details.fold.guard-how');
        expect(how.open).toBe(false);
        expect(how.querySelector('summary')!.textContent).toBe(t('guard.how.sum'));
        // Nine points, two on the choices for a browser and "stop" after the rounds (that last one out of view, with its
        // row, while there are no rounds), and one on the end, right after when.
        expect(how.querySelectorAll('dt').length).toBe(12);
        expect(how.querySelectorAll('dd').length).toBe(12);
        const titles = [...how.querySelectorAll('dt')].map(d => d.textContent);
        const seatAt = titles.indexOf(t('guard.seat.label'));
        expect(seatAt).toBe(titles.indexOf(t('guard.pernet.label')) + 1);
        expect(how.querySelectorAll('dd')[seatAt]!.textContent).toBe(t('guard.how.seat'));
        expect((how.querySelectorAll('dt')[seatAt] as HTMLElement).hidden).toBe(false);
        const stopAt = titles.indexOf(t('guard.after.label'));
        expect(stopAt).toBe(seatAt + 1);
        expect(how.querySelectorAll('dd')[stopAt]!.textContent).toBe(t('guard.how.stop'));
        expect((how.querySelectorAll('dt')[stopAt] as HTMLElement).hidden).toBe(true);
        // Nothing in the fold is a warning.
        expect(how.querySelector('.warning')).toBeNull();
        // From "one link": the guarded answer writes nothing, and what was remembered stays.
        mode('one').click();
        expect(draft.guarded).toBe(false);
        expect(draft.oneLink).toBe(true);
        expect($('.people-guard').hidden).toBe(true);
        const one = localStorage.getItem('gift.links');
        mode('guard').click();
        expect(localStorage.getItem('gift.links')).toBe(one);
        // And from "a link each".
        mode('each').click();
        expect(localStorage.getItem('gift.links')).toBe('each');
        mode('guard').click();
        expect(draft.guarded).toBe(true);
        expect(localStorage.getItem('gift.links')).toBe('each');
        expect(stored()).not.toContain('guard');
        mode('each').click();
        expect(draft.guarded).toBe(false);
        expect(draft.oneLink).toBe(false);
    });

    it('cannot be chosen with a riddle or a lock time, and says why in a line', async () => {
        await guarded(3);
        const not = $('.people-guard-not');
        expect(not.hidden).toBe(true);
        mode('one').click();
        opt('riddle').click();
        expect(draft.guarded).toBe(false);
        expect(mode('guard').disabled).toBe(true);
        expect(not.hidden).toBe(false);
        expect(not.textContent).toBe(t('guard.not.riddle'));
        // Not hidden: the answer stays where it was, greyed, with its reason.
        expect(mode('guard').hidden).toBe(false);
        mode('guard').click();
        expect(draft.guarded).toBe(false);
        // The time in the riddle's place: the same, with its own reason.
        $<HTMLButtonElement>('.opt-panel[data-opt="riddle"] .opt-cancel').click();
        expect(mode('guard').disabled).toBe(false);
        opt('timed').click();
        expect(mode('guard').disabled).toBe(true);
        expect(not.textContent).toBe(t('guard.not.timed'));
        $<HTMLButtonElement>('.opt-panel[data-opt="timed"] .opt-cancel').click();
        mode('guard').click();
        expect(draft.guarded).toBe(true);
    });

    /** The two options a guarded link is not used with: greyed, with the reason in view and tied to each; or neither. */
    const greyed = (on: boolean, where: string): void => {
        const not = $('#f-opt-not');
        expect(not.hidden, where).toBe(!on);
        for (const id of ['riddle', 'timed']) {
            expect(opt(id).disabled, `${where} ${id}`).toBe(on);
            expect(opt(id).getAttribute('aria-describedby'), `${where} ${id}`).toBe(on ? 'f-opt-not' : null);
        }
        expect(opt('token').disabled, where).toBe(false);
    };

    it('chosen, the riddle and the set time are greyed, with why and what to do in view; another answer brings them back', async () => {
        await guarded(3);
        greyed(true, 'guard');
        const not = $('#f-opt-not');
        expect(not.textContent).toBe(t('create.opt.guard'));
        expect(not.closest('.opt-btns')).not.toBeNull();
        expect(not.closest('details')).toBeNull();
        // A press on either changes nothing.
        opt('riddle').click();
        opt('timed').click();
        expect([draft.riddleOn, draft.timedOn, draft.guarded]).toEqual([false, false, true]);
        mode('each').click();
        greyed(false, 'each');
        mode('guard').click();
        greyed(true, 'guard again');
        mode('one').click();
        greyed(false, 'one');
        // Not before several people are asked about, either.
        $<HTMLButtonElement>('.opt-panel[data-opt="people"] .opt-cancel').click();
        greyed(false, 'closed');
    });

    it('one row left, or the panel of several people closed, brings the two options back, and they work', async () => {
        await guarded(2);
        greyed(true, 'two rows');
        $<HTMLButtonElement>('.people-remove').click();
        expect(all('.people-row').length).toBe(1);
        greyed(false, 'one row');
        opt('riddle').click();
        expect(draft.riddleOn).toBe(true);
        $<HTMLButtonElement>('.opt-panel[data-opt="riddle"] .opt-cancel').click();
        $<HTMLButtonElement>('.people-inc').click();
        mode('guard').click();
        greyed(true, 'two rows again');
        $<HTMLButtonElement>('.opt-panel[data-opt="people"] .opt-cancel').click();
        greyed(false, 'closed');
        opt('timed').click();
        expect(draft.timedOn).toBe(true);
    });

    it('a form that arrives with both on is never greyed on both sides: the guarded link gives way, and its reason can be cancelled', async () => {
        for (const id of ['riddle', 'timed'] as const) {
            Object.assign(draft, { peopleOpen: true, people: Array.from({ length: 3 }, () => ({ name: '', amount: '1000', answer: '' })), guarded: true, riddleOn: id === 'riddle', timedOn: id === 'timed' });
            app = boot();
            await flush();
            expect(draft.guarded, id).toBe(false);
            expect(mode('guard').disabled, id).toBe(true);
            expect($('#f-opt-not').hidden, id).toBe(true);
            // The option that is on has its way out, and the other one is not greyed.
            const other = id === 'riddle' ? 'timed' : 'riddle';
            expect(opt(other).disabled, id).toBe(false);
            const cancel = $<HTMLButtonElement>(`.opt-panel[data-opt="${id}"] .opt-cancel`);
            expect(cancel.disabled, id).toBe(false);
            cancel.click();
            expect(mode('guard').disabled, id).toBe(false);
            mode('guard').click();
            greyed(true, id);
            app.stop();
            app = null;
            resetCreate();
            document.body.replaceChildren();
        }
    });

    it('the reason under the two options names the answers by the very words on their buttons, in every language', () => {
        for (const [lang, table] of Object.entries(tables_forTest())) for (const k of ['people.guard', 'guard.when.at', 'guard.when.label'] as const) expect(table['create.opt.guard'].includes(table[k]), `${lang} ${k}`).toBe(true);
        // And the line beside the answer greyed by a set time: the kinds' own name and the card to press.
        for (const [lang, table] of Object.entries(tables_forTest())) for (const k of ['guard.when.at', 'guard.when.label'] as const) expect(table['guard.not.timed'].includes(table[k]), `${lang} ${k}`).toBe(true);
    });

    it('a password wanted by Enter or Space (a click that counts no press): the boxes open where they are, and the focus goes to the first without a scroll of its own', async () => {
        await guarded(3);
        const shows: EventTarget[] = [];
        const on = (e: Event): number => shows.push(e.target!);
        document.addEventListener('cap:show', on);
        const focus = vi.spyOn(HTMLElement.prototype, 'focus');
        pick('f-guard-pw-on', 'yes');
        document.removeEventListener('cap:show', on);
        // Inside what the capsule shows, so nothing is scrolled.
        expect(shows).toEqual([]);
        expect(document.activeElement).toBe($('#f-guard-pw'));
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
        focus.mockRestore();
    });

    it('needs its choices to be whole: a count per network of 1..100, a password of six typed twice when one is wanted', async () => {
        await guarded(3);
        expect(createBtn().disabled).toBe(false);
        for (const bad of ['0', '101', '', 'x']) {
            type(box('f-guard-pernet'), bad);
            expect(createBtn().disabled, bad).toBe(true);
        }
        type(box('f-guard-pernet'), '3');
        pick('f-guard-pw-on', 'yes');
        // Wanted and not typed: not whole.
        expect(createBtn().disabled).toBe(true);
        type(box('f-guard-pw'), 'abc');
        expect(createBtn().disabled).toBe(true);
        type(box('f-guard-pw'), 'open sesame');
        expect(createBtn().disabled).toBe(true);
        type(box('f-guard-pw2'), 'open sesam');
        expect(createBtn().disabled).toBe(true);
        expect($('#f-guard-pw-hint').textContent).toBe(t('guard.need.pw.same'));
        expect($('#f-guard-pw-hint').classList.contains('field-msg--bad')).toBe(true);
        type(box('f-guard-pw2'), 'open sesame');
        expect(createBtn().disabled).toBe(false);
        // Shown as typed: said aloud to a room, a slip would lock every gift.
        expect(box('f-guard-pw').type).toBe('text');
        for (const bad of ['0', '101', '']) {
            pick('f-guard-when', 'drip');
            type(box('f-guard-k'), bad);
            expect(createBtn().disabled, bad).toBe(true);
        }
        type(box('f-guard-k'), '3');
        expect(createBtn().disabled).toBe(false);
        // A time gone by is not a time to open at.
        type(box('f-guard-at'), '2020-01-01T10:00');
        expect(createBtn().disabled).toBe(true);
    });
});

describe('the panel of a guarded link', () => {
    const row = (id: string): HTMLElement => box(id).closest('.guard-row') as HTMLElement;

    it('starts at its defaults: now, no draw (shown, off, with its reason), three per network with no warning (for more than three gifts), no password', async () => {
        await guarded(5);
        expect(picked('f-guard-when')).toBe('now');
        // The kind of hand-out first: three cards, each its name and one line on how it hands out, above the card of rows.
        expect(all('#f-guard-when [role="radio"]').map(c => [c.dataset.v, c.querySelector('.guard-kind-name')!.textContent, c.querySelector('.guard-kind-says')!.textContent])).toEqual([
            ['now', t('guard.when.now'), t('guard.when.now.says')],
            ['at', t('guard.when.at'), t('guard.when.at.says')],
            ['drip', t('guard.when.drip'), t('guard.when.drip.says')],
        ]);
        expect($('#f-guard-when').closest('.guard-card')).toBeNull();
        // Under the kinds, the rule in short; the rows are on the rules page.
        expect($('#f-guard-when').closest('.guard-kind-block')!.nextElementSibling).toBe($('#f-guard-sum'));
        expect($('.guard-card').closest('#f-guard-rules')).not.toBeNull();
        // No field of its own for "right away".
        expect($('.guard-kind-more').hidden).toBe(true);
        // Every row is a name and its control, in two cards: until when, the hold, the network's number, then the
        // browser's right after it, the password; under "used less often", the draw and the board.
        const cards = all('.guard-card');
        expect(cards.map(c => [...c.children].filter(x => x.classList.contains('guard-row')).length)).toEqual([5, 2]);
        expect(cards[0]!.firstElementChild).toBe(row('f-guard-end'));
        expect(row('f-guard-end').nextElementSibling).toBe(row('f-guard-hold'));
        expect(row('f-guard-hold').nextElementSibling).toBe(row('f-guard-pernet'));
        expect(row('f-guard-pernet').nextElementSibling).toBe($('#f-guard-seat').closest('.guard-row'));
        expect($('#f-guard-seat').closest('.guard-row')!.nextElementSibling).toBe(row('f-guard-pw-on'));
        expect(cards[0]!.previousElementSibling).toBe($('.guard-rules-kind'));
        expect(cards[1]!.previousElementSibling!.textContent).toBe(t('guard.rules.more'));
        expect([...cards[1]!.children]).toEqual([row('f-guard-window'), row('f-guard-board')]);
        // The draw: in view, off, greyed, and why.
        expect(menu('f-guard-window').disabled).toBe(true);
        expect(menu('f-guard-window').value).toBe('0');
        expect(row('f-guard-window').dataset.off).toBe('yes');
        expect($('#f-guard-window-hint').textContent).toBe(t('guard.window.now'));
        expect([...menu('f-guard-window').options].map(o => o.value)).toEqual(['0', '10', '30', '60', '120', '300', '600']);
        // Three per network, and a press for each more.
        expect(box('f-guard-pernet').value).toBe('3');
        expect(box('f-guard-pernet').classList.contains('people-count')).toBe(true);
        expect(row('f-guard-pernet').querySelectorAll('.people-step').length).toBe(2);
        row('f-guard-pernet').querySelectorAll<HTMLButtonElement>('.people-step')[1]!.click();
        expect(box('f-guard-pernet').value).toBe('4');
        row('f-guard-pernet').querySelectorAll<HTMLButtonElement>('.people-step')[0]!.click();
        expect(box('f-guard-pernet').value).toBe('3');
        // No password: the menu says no, and its two boxes are not in view.
        expect(picked('f-guard-pw-on')).toBe('no');
        expect(box('f-guard-pw').closest('.guard-row-more')!.hasAttribute('hidden')).toBe(true);
        expect(createBtn().disabled).toBe(false);
        // Until when: three days, with the moment and what it does under it; no field for a date and time.
        expect(menu('f-guard-end').value).toBe('3d');
        expect([...menu('f-guard-end').options].map(o => o.textContent)).toEqual([t('guard.end.none'), fmtSpan(3600), fmtSpan(3 * 3600), fmtSpan(86400), fmtSpan(3 * 86400), fmtSpan(7 * 86400), t('guard.end.pick')]);
        expect(fmtSpan(3 * 86400)).toBe(t('guard.dur.days', { n: 3 }));
        expect(box('f-guard-end-at').closest('.stack')!.hasAttribute('hidden')).toBe(true);
        const until = Math.ceil((Date.now() / 1000 + 3 * 86400) / 60) * 60;
        expect($('#f-guard-end-says').textContent).toBe(t('guard.end.hint.now', { time: fmtEnd(until) }));
        app!.guard.force = { refused: 'busy' };
        await failed();
        expect(news()[0]!.rule).toEqual({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end: expect.any(Number) });
        expect(Math.abs(news()[0]!.rule.end! - until)).toBeLessThanOrEqual(60);
    }, 40_000);

    it('warns of the number for one network only where that is every gift of the link', async () => {
        const warn = (): string | null => ($('#f-guard-pernet-warn').hidden ? null : $('#f-guard-pernet-warn').textContent);
        for (const [n, loud] of [
            [2, true],
            [3, true],
            [4, false],
        ] as const) {
            await guarded(n);
            expect(box('f-guard-pernet').value).toBe('3');
            expect(warn(), String(n)).toBe(loud ? t('guard.pernet.warn', { n }) : null);
            // Hidden, it says nothing: the field names it as its description, and that is read even when hidden.
            if (!loud) expect($('#f-guard-pernet-warn').textContent).toBe('');
            app!.stop();
            app = null;
            resetCreate();
            document.body.replaceChildren();
        }
        await guarded(5);
        type(box('f-guard-pernet'), '4');
        expect(warn()).toBe(null);
        type(box('f-guard-pernet'), '10');
        expect(warn()).toBe(t('guard.pernet.warn', { n: 5 }));
        // A gift more, and the warning follows the count.
        $<HTMLButtonElement>('.people-inc').click();
        expect(warn()).toBe(t('guard.pernet.warn', { n: 6 }));
    }, 40_000);

    it('a stepper starts at 1 from nothing, whichever press; − is greyed at 1, + at the most', async () => {
        await guarded(5);
        const steps = (): HTMLButtonElement[] => [...row('f-guard-pernet').querySelectorAll<HTMLButtonElement>('.people-step')];
        for (const which of [0, 1]) {
            type(box('f-guard-pernet'), '');
            expect(steps().every(b => !b.disabled)).toBe(true);
            steps()[which]!.click();
            expect(box('f-guard-pernet').value, String(which)).toBe('1');
            expect(steps()[0]!.disabled).toBe(true);
            expect(steps()[1]!.disabled).toBe(false);
        }
        type(box('f-guard-pernet'), 'x');
        steps()[1]!.click();
        expect(box('f-guard-pernet').value).toBe('1');
        type(box('f-guard-pernet'), '99');
        expect(steps()[1]!.disabled).toBe(false);
        steps()[1]!.click();
        expect(box('f-guard-pernet').value).toBe('100');
        expect(steps()[1]!.disabled).toBe(true);
        expect(steps()[0]!.disabled).toBe(false);
        // The round's stepper the same.
        pick('f-guard-when', 'drip');
        const kSteps = [...box('f-guard-k').closest('.people-countbar')!.querySelectorAll<HTMLButtonElement>('.people-step')];
        type(box('f-guard-k'), '1');
        expect(kSteps[0]!.disabled).toBe(true);
        expect(kSteps[1]!.disabled).toBe(false);
        // Only the rows' own controls sit on the right of a row; the round's two are under the kinds, in their own well.
        expect(box('f-guard-k').closest('.people-countbar')!.classList.contains('guard-row-ctl')).toBe(false);
        expect(menu('f-guard-every').parentElement!.classList.contains('guard-row-ctl')).toBe(false);
        expect(box('f-guard-pernet').closest('.people-countbar')!.classList.contains('guard-row-ctl')).toBe(true);
    }, 40_000);

    it('a keystroke in a password box writes nothing to storage; the other choices are kept as they change', async () => {
        await guarded(3);
        const set = vi.spyOn(localStorage, 'setItem');
        const writes = (): number => set.mock.calls.filter(c => c[0] === 'gift.guard').length;
        pick('f-guard-pw-on', 'yes');
        const after = writes();
        expect(after).toBeGreaterThan(0);
        type(box('f-guard-pw'), 'Open Sesame');
        type(box('f-guard-pw2'), 'Open Sesame');
        expect(writes()).toBe(after);
        type(box('f-guard-pernet'), '5');
        expect(writes()).toBe(after + 1);
        expect(localStorage.getItem('gift.guard')).not.toMatch(/sesame/i);
        expect($('#f-guard-pw-hint').getAttribute('role')).toBe('status');
    }, 40_000);

    it('"at a set time": the time field, read back under it; the draw opens; the rule says both', async () => {
        await guarded(3);
        pick('f-guard-when', 'at');
        expect(box('f-guard-at').closest('.guard-row-more')!.hasAttribute('hidden')).toBe(false);
        // Started a little ahead of now, for the giver to change.
        expect(box('f-guard-at').value).not.toBe('');
        expect(box('f-guard-at').classList.contains('timed-when')).toBe(true);
        // Named in words above it, as the round's first time is.
        expect($(`label[for="f-guard-at"]`).textContent).toBe(t('guard.at.label'));
        expect($(`label[for="f-guard-at"]`).closest('[hidden]')).toBeNull();
        expect(box('f-guard-at').hasAttribute('aria-label')).toBe(false);
        expect($('#f-guard-at-msg').textContent).not.toBe('');
        // Not "rounds": their two lines stay out of view.
        expect($('.guard-drip').hidden).toBe(true);
        expect(menu('f-guard-window').disabled).toBe(false);
        expect(row('f-guard-window').dataset.off).toBe('no');
        expect($('#f-guard-window-hint').textContent).toBe(t('guard.window.why'));
        const at = Math.floor(Date.now() / 1000 / 60) * 60 + 30 * 86400;
        type(box('f-guard-at'), whenValue(at));
        pick('f-guard-window', '30');
        app!.guard.force = { refused: 'busy' };
        await failed();
        // The end a new link starts with: three days after the set time.
        expect(news()[0]!.rule).toEqual({ v: 1, when: { kind: 'at', t: at }, windowSec: 30, perNet: 3, password: false, board: 'all', end: at + 3 * 86400 });
        back();
        // Back to "now": no draw is sent, whatever the menu held.
        pick('f-guard-when', 'now');
        expect(menu('f-guard-window').disabled).toBe(true);
        expect(menu('f-guard-window').value).toBe('0');
        await failed();
        expect(news()[1]!.rule).toEqual({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end: expect.any(Number) });
    }, 40_000);

    it('"in rounds": a stepper for a round, a menu of fixed gaps, the first round\'s time and how many rounds; a draw as long as a gap is not offered', async () => {
        await guarded(20);
        pick('f-guard-when', 'drip');
        expect($('.guard-drip').hidden).toBe(false);
        expect(box('f-guard-k').value).toBe('3');
        expect(menu('f-guard-every').value).toBe('10');
        expect([...menu('f-guard-every').options].map(o => o.value)).toEqual(['1', '5', '10', '15', '30', '60', '120', '360', '720', '1440']);
        expect(menu('f-guard-every').options[9]!.textContent).toBe(t('guard.dur.day'));
        const at = Math.floor(Date.now() / 1000 / 60) * 60 + 30 * 86400;
        type(box('f-guard-at'), whenValue(at));
        // Twenty gifts, three a round: seven rounds, the last an hour after the first.
        expect($('#f-guard-at-msg').textContent).toContain(t('guard.drip.sum', { n: 20, k: 3, rounds: 7, time: '' }).split(':')[0]!);
        // As many to a round as there are gifts, or more: one round, said so.
        for (const k of ['20', '100']) {
            type(box('f-guard-k'), k);
            expect($('#f-guard-at-msg').textContent, k).toContain(t('guard.drip.sum.one', { n: 20, time: fmtWhen(at) }));
        }
        type(box('f-guard-k'), '3');
        // Every length shorter than the gap is offered; with a gap of one minute, only 10 and 30 seconds.
        pick('f-guard-every', '1');
        const open = (): string[] => [...menu('f-guard-window').options].filter(o => !o.disabled).map(o => o.value);
        expect(open()).toEqual(['0', '10', '30']);
        pick('f-guard-every', '5');
        expect(open()).toEqual(['0', '10', '30', '60', '120']);
        pick('f-guard-window', '120');
        // A gap made shorter than the draw: the draw gives way to the longest that fits.
        pick('f-guard-every', '1');
        expect(menu('f-guard-window').value).toBe('30');
        box('f-guard-k').closest('.people-countbar')!.querySelectorAll<HTMLButtonElement>('.people-step')[1]!.click();
        expect(box('f-guard-k').value).toBe('4');
        app!.guard.force = { refused: 'busy' };
        await failed();
        expect(news()[0]!.rule).toEqual({ v: 1, when: { kind: 'drip', t: at, k: 4, everySec: 60 }, windowSec: 30, perNet: 3, password: false, board: 'all' });
    }, 40_000);

    it('"password: yes": two boxes and the rule\'s hint unfold; back to "no" empties both, and no password is sent', async () => {
        await guarded(3);
        password('Open Sesame');
        expect(box('f-guard-pw').closest('.guard-row-more')!.hasAttribute('hidden')).toBe(false);
        expect($('#f-guard-pw-hint').textContent).toBe(t('guard.pw.hint', { min: 6 }));
        expect(createBtn().disabled).toBe(false);
        app!.guard.force = { refused: 'busy' };
        await failed();
        expect(news()[0]!.rule.password).toBe(true);
        back();
        pick('f-guard-pw-on', 'no');
        expect(box('f-guard-pw').value).toBe('');
        expect(box('f-guard-pw2').value).toBe('');
        expect(draft.guard.password).toBe('');
        // Yes again: the boxes come back empty, and an empty password is not whole.
        pick('f-guard-pw-on', 'yes');
        expect(box('f-guard-pw').value).toBe('');
        expect(createBtn().disabled).toBe(true);
        pick('f-guard-pw-on', 'no');
        expect(createBtn().disabled).toBe(false);
        await failed();
        expect(news()[1]!.rule.password).toBe(false);
    }, 40_000);

    it('the choices are kept for the next gift, never the password nor a time; what is kept wrong is read as the defaults', async () => {
        await guarded(3);
        pick('f-guard-when', 'drip');
        type(box('f-guard-k'), '5');
        pick('f-guard-every', '30');
        pick('f-guard-window', '60');
        type(box('f-guard-pernet'), '7');
        password('Open Sesame');
        const raw = localStorage.getItem('gift.guard')!;
        expect(JSON.parse(raw)).toEqual({ v: 2, when: 'drip', window: 60, perNet: 7, k: 5, every: 30, pwOn: true });
        // Never the password, never a time, never anything of a gift.
        expect(stored()).not.toMatch(/Open Sesame|open sesame/i);
        expect(raw).not.toMatch(/at"|T\d\d:|20\d\d-/);
        // A new gift starts from them; the password's boxes are empty, the time a little ahead of now.
        app!.stop();
        resetCreate();
        document.body.replaceChildren();
        await guarded(3);
        expect(picked('f-guard-when')).toBe('drip');
        expect(box('f-guard-k').value).toBe('5');
        expect(menu('f-guard-every').value).toBe('30');
        expect(menu('f-guard-window').value).toBe('60');
        expect(box('f-guard-pernet').value).toBe('7');
        expect(picked('f-guard-pw-on')).toBe('yes');
        expect(box('f-guard-pw').value).toBe('');
        const at = new Date(box('f-guard-at').value).getTime() / 1000;
        expect(at).toBeGreaterThan(Date.now() / 1000);
        expect(at).toBeLessThan(Date.now() / 1000 + 3600);
        // Kept wrong, or by a later page with a field this one does not know: each field stands or falls alone.
        for (const [bad, want] of [
            ['not json', { when: 'now', window: '0', perNet: '3', k: '3' }],
            [JSON.stringify({ when: 'soon', window: 45, perNet: 0, k: 101, every: 7, pwOn: 'yes', shown: 'all' }), { when: 'now', window: '0', perNet: '3', k: '3' }],
            [JSON.stringify({ when: 'at', perNet: 12, shown: 'all' }), { when: 'at', window: '0', perNet: '12', k: '3' }],
            [JSON.stringify([1, 2]), { when: 'now', window: '0', perNet: '3', k: '3' }],
        ] as const) {
            app!.stop();
            resetCreate();
            document.body.replaceChildren();
            localStorage.setItem('gift.guard', bad);
            await guarded(3);
            expect([picked('f-guard-when'), menu('f-guard-window').value, box('f-guard-pernet').value, box('f-guard-k').value], bad).toEqual([want.when, want.window, want.perNet, want.k]);
            expect(picked('f-guard-pw-on'), bad).toBe('no');
        }
    }, 60_000);

    it('switched off for the page, nothing guarded is offered, fetched or kept', async () => {
        setGuardedLinksForTests(false);
        const before = stored();
        app = boot();
        await flush();
        type(box('f-amount'), '1000');
        opt('people').click();
        while (all('.people-row').length < 3) $<HTMLButtonElement>('.people-inc').click();
        // The third answer is not there; a press that reaches it anyway does nothing.
        expect(mode('guard').hidden).toBe(true);
        mode('guard').click();
        expect(draft.guarded).toBe(false);
        expect($('.people-guard').hidden).toBe(true);
        expect(app!.root.querySelector('.guard-panel')).toBeNull();
        expect($('.people-guard-not').hidden).toBe(true);
        // Nor does the read-back of one plain link offer the way to it.
        mode('one').click();
        submit();
        expect(app!.root.querySelector('.confirm-guard')).toBeNull();
        expect(app!.guard.calls).toEqual([]);
        expect(localStorage.getItem('gift.guard')).toBeNull();
        expect(stored().replace(/"gift\.links":"[^"]*",?/, '')).toBe(before.replace(/"gift\.links":"[^"]*",?/, ''));
    });
});

describe('Create with the guard', () => {
    it('the rule sent is the one chosen, for each way of choosing; every press makes a new secret and a new body', async () => {
        await guarded(3);
        // A minute of a day a month ahead: inside the time the guard keeps a link.
        const at = Math.floor(Date.now() / 1000 / 60) * 60 + 30 * 86400;
        app!.guard.force = { refused: 'busy' };
        // Now, three for a network, no password.
        await failed();
        back();
        // At a time, with the draw at 30 seconds, one for a network.
        pick('f-guard-when', 'at');
        type(box('f-guard-at'), whenValue(at));
        pick('f-guard-window', '30');
        type(box('f-guard-pernet'), '1');
        await failed();
        back();
        // In rounds, the draw of 10 seconds, a password.
        pick('f-guard-when', 'drip');
        type(box('f-guard-k'), '2');
        pick('f-guard-every', '120');
        pick('f-guard-window', '10');
        type(box('f-guard-pernet'), '7');
        password('Open Sesame');
        await failed();
        const sent = news();
        // Each starts with an end three days after its start, but rounds have none.
        expect(sent.map(b => b.rule)).toEqual([
            { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end: expect.any(Number) },
            { v: 1, when: { kind: 'at', t: at }, windowSec: 30, perNet: 1, password: false, board: 'all', end: at + 3 * 86400 },
            { v: 1, when: { kind: 'drip', t: at, k: 2, everySec: 7200 }, windowSec: 10, perNet: 7, password: true, board: 'all' },
        ]);
        expect(sent.every(b => b.gifts.length === 3)).toBe(true);
        // A fresh secret each press: another link id, another body. Nothing was kept, nothing can be funded.
        expect(new Set(sent.map(b => b.lid)).size).toBe(3);
        expect(new Set(madeBodies()).size).toBe(3);
        // Before anything is paid the guard is only asked for its quote: no body goes to it.
        expect(app!.guard.calls.some(c => c.op === 'new')).toBe(false);
        // Each link given up was named to the guard, to be forgotten.
        expect(app!.guard.calls.filter(c => c.op === 'drop').length).toBe(2);
        expect(getBatch()).toBeNull();
        expect(stored()).not.toMatch(/Open Sesame|open sesame/);
    }, 60_000);

    it('one round for every gift is a set time: read back as one, sent as one; what was chosen is kept', async () => {
        await guarded(3);
        const at = Math.floor(Date.now() / 1000 / 60) * 60 + 30 * 86400;
        pick('f-guard-when', 'drip');
        type(box('f-guard-at'), whenValue(at));
        app!.guard.force = { refused: 'busy' };
        for (const k of ['3', '100']) {
            type(box('f-guard-k'), k);
            expect($('#f-guard-at-msg').textContent, k).toBe(t('guard.drip.sum.one', { n: 3, time: fmtWhen(at) }));
            await failed();
            expect(all('.confirm-rule').map(p => p.textContent), k).toEqual([]);
            back();
        }
        submit();
        const said = all('.confirm-rule').map(p => p.textContent);
        expect(said).toContain(t('guard.rule.at', { time: fmtWhen(at) }));
        expect(said.join()).not.toContain(t('guard.rule.drip', { k: 100, every: fmtSpan(600), time: fmtWhen(at) }));
        expect(news().map(b => b.rule.when)).toEqual([{ kind: 'at', t: at }, { kind: 'at', t: at }]);
        expect(JSON.parse(localStorage.getItem('gift.guard')!)).toMatchObject({ when: 'drip', k: 100 });
    }, 60_000);

    it('a guard that cannot be reached: said, nothing made; trying again sends the very same body and goes on', async () => {
        await guarded(2);
        app!.guard.down = true;
        await failed();
        expect($('.guard-fail').textContent).toContain(t('guard.fail.unreachable'));
        // Out of reach may pass: trying again is offered, and first.
        expect(document.activeElement).toBe($('.guard-retry'));
        expect(getBatch()).toBeNull();
        app!.guard.down = false;
        $<HTMLButtonElement>('.guard-retry').click();
        await until(() => getBatch() !== null);
        const calls = app!.guard.calls;
        // Only the quote is asked on the create step; the body is the one written at the press.
        expect(calls.map(c => c.op)).toEqual(['quote', 'quote']);
        expect(calls[1]!.body).toBe(calls[0]!.body);
        expect(madeBodies()).toHaveLength(1);
        expect(getBatch()!.guarded!.body).toBe(madeBodies()[0]);
        const b = getBatch()!;
        expect(b.guarded).toBeDefined();
        // The posted link carries the secret whose id the guard was given; the root link funds the gifts, the posted one none.
        const read = decodeFragment(b.guarded!.posted.slice(b.guarded!.posted.indexOf('#')))!;
        expect(read.guarded).toEqual({ password: false });
        expect(b64urlEncode(lidOf(read.secret))).toBe(news()[0]!.lid);
        expect(b.guarded!.lid).toBe(news()[0]!.lid);
        expect(fundingPlaces(b.link!, b.gifts.map(g => g.key))).not.toBeNull();
        expect(fundingPlaces(b.guarded!.posted, b.gifts.map(g => g.key))).toBeNull();
        expect(b.guarded!.posted).not.toContain(b.link!.slice(b.link!.indexOf('#') + 1).split('.')[2]!);
    }, 40_000);

    it('a guard that refuses: said in the page\'s words; "without the guard" is the very link the plain path makes from the same secret', async () => {
        const m = new Uint8Array(16).map((_x, i) => i * 7 + 3);
        const first = async (how: 'one' | 'guard'): Promise<void> => {
            vi.mocked(newSecret).mockReturnValueOnce(m.slice());
            vi.mocked(shuffled).mockImplementation(<T>(x: readonly T[]): T[] => [...x]);
            app = boot();
            await flush();
            type(box('f-amount'), '1000');
            opt('people').click();
            while (all('.people-row').length < 3) $<HTMLButtonElement>('.people-inc').click();
            mode(how).click();
        };
        // The plain path, with "show the amount first" on: remembered, as the page remembers it.
        await first('one');
        if (!box('f-show').checked) box('f-show').click();
        await made();
        const plain = getBatch()!;
        expect(decodeFragment(plain.link!.slice(plain.link!.indexOf('#')))!.showAmount).toBe(true);
        app!.stop();
        clearBatch();
        resetCreate();
        document.body.replaceChildren();
        // The guarded path from the same secret, refused, then made without the guard.
        await first('guard');
        await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
        app!.guard.force = { refused: 'exists' };
        await failed();
        const said = $('.guard-fail [role=alert]').textContent!;
        expect(said).toBe(t('guard.fail.refused'));
        expect(said).not.toContain('exists');
        // A refusal would come back the same: no "try again", and the plain link is what the keyboard is on.
        expect(app!.root.querySelector('.guard-retry')).toBeNull();
        expect(document.activeElement).toBe($('.guard-plain'));
        $<HTMLButtonElement>('.guard-plain').click();
        await until(() => getBatch() !== null);
        const b = getBatch()!;
        expect(b.guarded).toBeUndefined();
        expect(b.kind).toBe(plain.kind);
        expect(b.link).toBe(plain.link);
        expect(b.gifts.map(g => [...g.key.sk])).toEqual(plain.gifts.map(g => [...g.key.sk]));
        expect(b.gifts.map(g => g.place.address)).toEqual(plain.gifts.map(g => g.place.address));
        expect(b.gifts.map(g => g.sats)).toEqual(plain.gifts.map(g => g.sats));
        expect(app!.root.querySelector('.guard-rescue')).toBeNull();
        // The request may have arrived: the guard is asked to forget the link that was given up.
        await until(() => app!.guard.calls.some(c => c.op === 'drop'));
        expect(app!.guard.calls.map(c => c.op)).toEqual(['quote', 'drop']);
        expect((JSON.parse(app!.guard.calls[1]!.body) as { lid: string }).lid).toBe(news()[0]!.lid);
    }, 60_000);

    it('going back after a request that got no answer asks the guard to forget the link; an answer it does not know is said apart', async () => {
        await guarded(2);
        app!.guard.down = true;
        await failed();
        back();
        await until(() => app!.guard.calls.some(c => c.op === 'drop'));
        expect(getBatch()).toBeNull();
        app!.guard.down = false;
        app!.guard.force = { refused: 'a-word-of-tomorrow' };
        await failed();
        expect($('.guard-fail [role=alert]').textContent).toBe(t('guard.fail.strange'));
        expect($('.guard-fail').textContent).not.toContain('a-word-of-tomorrow');
        expect(app!.root.querySelector('.guard-retry')).toBeNull();
        expect(document.activeElement).toBe($('.guard-plain'));
        // Busy: worth another try in a moment.
        back();
        app!.guard.force = { refused: 'busy' };
        await failed();
        expect($('.guard-fail [role=alert]').textContent).toBe(t('guard.fail.busy'));
        expect(document.activeElement).toBe($('.guard-retry'));
    }, 40_000);

    it('a posted link that does not open the gifts: found by the real check on the written texts, before anything is sent', async () => {
        await guarded(2);
        // The link to post comes out with another secret than the one the keys were sealed under.
        const real = (await vi.importActual<typeof import('../core')>('../core')).encodeLink;
        vi.mocked(encodeLink).mockImplementation((link, origin) => real(link.guarded !== undefined ? { ...link, secret: new Uint8Array(16).fill(5) } : link, origin));
        await failed();
        expect($('.guard-fail').textContent).toContain(t('guard.fail.agree'));
        // Nothing went to the guard, so there is nothing to try again and nothing left there.
        expect(app!.guard.calls).toEqual([]);
        expect(app!.root.querySelector('.guard-retry')).toBeNull();
        expect(getBatch()).toBeNull();
        expect(app!.root.querySelector('.screen-created')).toBeNull();
        back();
        await flush();
        expect(app!.guard.calls).toEqual([]);
    }, 40_000);

    it('the check reads the two texts: true for what was written, false once either is another thing', async () => {
        await guarded(3);
        password('Open Sesame');
        await made();
        const b = getBatch()!;
        const body = b.guarded!.body;
        const m = decodeFragment(b.link!.slice(b.link!.indexOf('#')))!.secret;
        const posted = b.guarded!.posted;
        expect(await textsAgree(body, posted, m, 'Open Sesame', 3)).toBe(true);
        expect(await textsAgree(body, posted, m, 'open  sesame ', 3)).toBe(true);
        expect(await textsAgree(body, posted, m, 'Open Sesame!', 3)).toBe(false);
        expect(await textsAgree(body, posted, m, undefined, 3)).toBe(false);
        expect(await textsAgree(body, b.link!, m, 'Open Sesame', 3)).toBe(false);
        expect(await textsAgree(body, posted, new Uint8Array(16).fill(1), 'Open Sesame', 3)).toBe(false);
        const w = JSON.parse(body) as { gifts: unknown[]; rule: { perNet: number } };
        expect(await textsAgree(JSON.stringify({ ...w, gifts: [w.gifts[1], w.gifts[0], w.gifts[2]] }), posted, m, 'Open Sesame', 3)).toBe(false);
        expect(await textsAgree(JSON.stringify({ ...w, gifts: w.gifts.slice(0, 2) }), posted, m, 'Open Sesame', 3)).toBe(false);
        expect(await textsAgree(JSON.stringify({ ...w, rule: { ...w.rule, password: false } }), posted, m, 'Open Sesame', 3)).toBe(false);
        expect(await textsAgree(JSON.stringify({ ...w, rule: { ...w.rule, perNet: 0 } }), posted, m, 'Open Sesame', 3)).toBe(false);
        expect(await textsAgree('not json', posted, m, 'Open Sesame', 3)).toBe(false);
        expect(await textsAgree(body, posted, m, 'Open Sesame', 4)).toBe(false);
        expect(newFromText(body)!.body.gifts.length).toBe(3);
    }, 60_000);

    it('a browser that cannot seal: said, with no word of https where the page is served securely; the other answers still work', async () => {
        vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: crypto.randomUUID.bind(crypto) });
        app = boot();
        await flush();
        type(box('f-amount'), '1000');
        opt('people').click();
        mode('guard').click();
        await until(() => app!.root.querySelector('.guard-cannot') !== null);
        await flush();
        expect($('.guard-cannot').hidden).toBe(false);
        expect($('.guard-cannot').textContent).toBe(t((globalThis as { isSecureContext?: boolean }).isSecureContext === false ? 'guard.cannot' : 'guard.cannot.old'));
        expect($('.guard-choices').hidden).toBe(true);
        expect(createBtn().disabled).toBe(true);
        // Made anyway, by a caller that did not ask first: refused before anything is sealed or sent.
        const key = deriveKey(new Uint8Array(16).fill(2), 0);
        expect(await prepareGuarded({ m: new Uint8Array(16).fill(2), keys: [key, deriveKey(new Uint8Array(16).fill(2), 1)], password: undefined, choice: { when: { kind: 'now' }, windowSec: 0, perNet: 2 }, link: { wrapper: 'w' }, origin: 'https://x.test' })).toEqual({ ok: false, why: 'seal' });
        mode('one').click();
        expect(createBtn().disabled).toBe(false);
    });

    it('more than a hundred gifts while big links are off (more than a thousand while on), or one alone, is no guarded link: nothing is sealed', async () => {
        const m = new Uint8Array(16).fill(4);
        const keys = (n: number) => Array.from({ length: n }, (_x, i) => deriveKey(m, i));
        const ask = (n: number) => prepareGuarded({ m, keys: keys(n), password: undefined, choice: { when: { kind: 'now' }, windowSec: 0, perNet: 2 }, link: { wrapper: 'plain' }, origin: 'https://x.test' });
        setBigGuardedForTests(false);
        expect(await ask(101)).toEqual({ ok: false, why: 'count' });
        setBigGuardedForTests(true);
        expect(await ask(1001)).toEqual({ ok: false, why: 'count' });
        expect('send' in (await ask(101))).toBe(true);
        setBigGuardedForTests(null);
        expect(await ask(1)).toEqual({ ok: false, why: 'seal' });
        expect('send' in (await ask(100))).toBe(true);
    }, 40_000);

    it('gifts that carry a token can be behind a guarded link', async () => {
        await guarded(2, '100');
        opt('token').click();
        expect(draft.guarded).toBe(true);
        await made();
        const b = getBatch()!;
        expect(b.withToken).toBe(true);
        expect(b.guarded).toBeDefined();
        expect(app!.root.querySelector('.guard-rescue')).not.toBeNull();
        expect(app!.root.textContent).toContain(t('batch.tok.title'));
    }, 40_000);

    it('a guarded link starts at most sixty days ahead; a later date is pointed to a plain timed link', async () => {
        await guarded(4);
        pick('f-guard-when', 'at');
        const minute = Math.floor(Date.now() / 60_000) * 60;
        type(box('f-guard-at'), whenValue(minute + START_AHEAD_DAYS * 86400 + 3600));
        expect(createBtn().disabled).toBe(true);
        expect($('#f-guard-at-msg').textContent).toBe(t('guard.need.ahead', { days: START_AHEAD_DAYS }));
        type(box('f-guard-at'), whenValue(minute + START_AHEAD_DAYS * 86400 - 3600));
        expect(createBtn().disabled).toBe(false);
        // In rounds too: the first round is the start.
        pick('f-guard-when', 'drip');
        type(box('f-guard-k'), '1');
        pick('f-guard-every', '1440');
        expect(createBtn().disabled).toBe(false);
        type(box('f-guard-at'), whenValue(minute + START_AHEAD_DAYS * 86400 + 3600));
        expect(createBtn().disabled).toBe(true);
    });

    it('the read-back of a plain shared link offers the guarded one, and takes the giver back to its choices', async () => {
        app = boot();
        await flush();
        type(box('f-amount'), '1000');
        opt('people').click();
        mode('one').click();
        submit();
        const to = $<HTMLButtonElement>('.confirm-guard');
        expect(to.textContent).toBe(t('guard.switch'));
        to.click();
        await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
        expect(draft.guarded).toBe(true);
        expect($('form').classList.contains('is-confirming')).toBe(false);
        expect(app!.guard.calls).toEqual([]);
    });
});

describe('the screen that funds a guarded batch', () => {
    it('step 1 is the rescue line, as text with Copy and Download only; paying is locked until it is kept', async () => {
        const clip = stubClipboard();
        await guarded(3);
        await made();
        const b = getBatch()!;
        const line = $<HTMLTextAreaElement>('.guard-rescue').value;
        expect(line).toBe(RESCUE_PREFIX + b.link!.slice(b.link!.indexOf('#') + 1));
        expect(line).toBe(rescueLine(b.link!));
        expect($('.guard-rescue-keep').textContent).toBe(t('guard.rescue.keep'));
        // Never something to tap, scan or share.
        const screen = $('.screen-created');
        expect([...screen.querySelectorAll('a')].some(a => (a.getAttribute('href') ?? '').includes(line.slice(RESCUE_PREFIX.length)))).toBe(false);
        expect(screen.querySelector('.batch-skip:not([hidden])')).toBeNull();
        expect(screen.textContent).not.toContain(t('link.qr.warn'));
        expect(b.saved).toBeFalsy();
        expect(fundBtns().length).toBeGreaterThan(0);
        expect(fundBtns().every(x => x.disabled)).toBe(true);
        buttonByText(screen, t('guard.rescue.copy')).click();
        await flush();
        expect(clip.written).toEqual([line]);
        expect(b.saved).toBe(true);
        expect(fundBtns().every(x => !x.disabled)).toBe(true);
        // The root link is written nowhere on the screen but in that line.
        expect(all<HTMLTextAreaElement>('textarea').filter(x => x.value.includes(line.slice(RESCUE_PREFIX.length))).map(x => x.className)).toEqual(['linkbox guard-rescue']);
        // The file: the line, the rule in words, the gifts, the day the guard forgets; the link to post only once paid.
        const file = rescueFile(b, ['one', 'two', 'three'], false);
        expect(file).toContain(line);
        expect(file).not.toContain(b.guarded!.posted);
        expect(file).toContain(t('guard.file.later'));
        expect(file).toContain('two');
        expect(rescueFile(b, ['one'], true)).toContain(b.guarded!.posted);
        // Made with the end a new link starts with: forgotten a week and one hold after it, and the file says from when
        // only the rescue line opens what is left.
        const end = b.guarded!.rule.end!;
        expect(Math.abs(end - (Date.now() / 1000 + 3 * 86400))).toBeLessThan(120);
        expect(b.guarded!.forgetAt).toBe(end + HOLD_SEC + KEEP_ENDED_SEC);
        expect(file).toContain(t('guard.forget.end', { time: fmtWhen(end), date: fmtDay(b.guarded!.forgetAt) }));
        expect(file).toContain(t('guard.rule.end', { time: fmtEnd(end) }));
        // And from when taking back what is left takes no gift handed just before the end: two holds after it.
        expect(file).toContain(t('guard.file.wait', { until: fmtWhen(end + 2 * HOLD_SEC) }));
        // Far from the end, nothing is said of it on this step.
        expect($('.guard-end-near').hidden).toBe(true);
    }, 40_000);

    it('the posted link is not shown before the gifts are funded and the guard was told which payment funded them', async () => {
        stubClipboard();
        await guarded(3);
        await made();
        const b = getBatch()!;
        buttonByText($('.screen-created'), t('guard.rescue.copy')).click();
        await flush();
        const wrap = (): HTMLElement => $('.guard-posted-wrap');
        expect(wrap().hidden).toBe(true);
        // Two of three paid: still not shown, the guard not told.
        b.gifts.slice(0, 2).forEach((g, i) => app!.chain.fund(g.place.address, g.sats, { txid: 'ab'.repeat(32), outIdx: i }));
        await flush(20);
        expect(wrap().hidden).toBe(true);
        expect(app!.guard.calls.some(c => c.op === 'funded' || c.op === 'new')).toBe(false);
        app!.chain.fund(b.gifts[2]!.place.address, b.gifts[2]!.sats, { txid: 'ab'.repeat(32), outIdx: 2 });
        await until(() => !wrap().hidden);
        // The server is given the link now, with the payment that paid it, and takes it.
        const told = app!.guard.calls.filter(c => c.op === 'new').map(c => JSON.parse(c.body) as { lid: string; txids: string[] });
        expect(b.guarded!.registered).toBe(true);
        expect(told.at(-1)).toMatchObject({ lid: b.guarded!.lid, txids: ['ab'.repeat(32)] });
        expect(b.guarded!.told).toBe('ab'.repeat(32));
        expect($('.guard-untold').hidden).toBe(true);
        expect($<HTMLTextAreaElement>('.guard-posted').value).toBe(b.guarded!.posted);
        // Not "the link is the gift": that is the root's truth, not this link's.
        expect(wrap().textContent).not.toContain(t('link.qr.warn'));
        expect(wrap().textContent).not.toContain(b.link!.slice(b.link!.indexOf('#') + 1));
    }, 40_000);

    it('Download saves the file: before the gifts are paid without the link to post, afterwards with it; and it unlocks paying', async () => {
        const blobs: Blob[] = [];
        vi.spyOn(URL, 'createObjectURL').mockImplementation(b => (blobs.push(b as Blob), 'blob:x'));
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        await guarded(2);
        await made();
        const b = getBatch()!;
        const save = (): HTMLButtonElement => buttonByText($('.screen-created'), t('guard.rescue.download'));
        expect(fundBtns().every(x => x.disabled)).toBe(true);
        save().click();
        await flush();
        expect(b.saved).toBe(true);
        expect(fundBtns().every(x => !x.disabled)).toBe(true);
        const before = await blobs[0]!.text();
        expect(before).toContain(rescueLine(b.link!));
        expect(before).not.toContain(b.guarded!.posted);
        expect(before).not.toContain(b.guarded!.posted.slice(b.guarded!.posted.indexOf('#') + 1).split('.')[2]!);
        expect(before).toContain(t('guard.file.later'));
        expect(before).toContain(t('guard.forget', { date: '' }).trim().split(' ')[0]!);
        expect(before).toMatch(/1\. .*XEC/);
        fundAll();
        await until(() => !$('.guard-posted-wrap').hidden);
        save().click();
        await flush();
        const after = await blobs[1]!.text();
        expect(after).toContain(rescueLine(b.link!));
        expect(after).toContain(b.guarded!.posted);
        expect(after).not.toContain(t('guard.file.later'));
    }, 40_000);

    it('token-only gifts whose one coin is their token: the guard is told that coin\'s transaction, and no warning is shown', async () => {
        stubClipboard();
        await guarded(2);
        opt('token').click();
        buttonByText(app!.root, t('create.tokenonly')).click();
        await made();
        const b = getBatch()!;
        expect(b.tokenOnly).toBe(true);
        buttonByText($('.screen-created'), t('guard.rescue.copy')).click();
        await flush();
        // The test's guard reads plain coins only (its chain is gathered from the pretend chain's coins, `testkit.ts`);
        // a real node lists a token output with the address it pays, which is all the guard counts by. So the guard
        // is answered for here, and what is checked is what the page sends.
        app!.guard.force = { ok: true };
        const tok = { token: true, tokenInfo: { tokenId: 'a1'.repeat(32), kind: 'alp' as const, atoms: 5n, baton: false } };
        // One transaction: an output for each gift, its token and its XEC in one coin. Such a gift reads as "taken"
        // (no plain coin), and is counted as funded.
        b.gifts.forEach((g, i) => app!.chain.fund(g.place.address, g.sats, { ...tok, txid: 'cd'.repeat(32), outIdx: i }));
        await until(() => !$('.guard-posted-wrap').hidden);
        const told = app!.guard.calls.filter(c => c.op === 'new').map(c => (JSON.parse(c.body) as { txids: string[] }).txids);
        expect(told.at(-1)).toEqual(['cd'.repeat(32)]);
        expect(b.guarded!.told).toBe('cd'.repeat(32));
        expect($('.guard-untold').hidden).toBe(true);
    }, 40_000);

    describe('telling the guard which payments funded the gifts', () => {
        const tx = (i: number): string => i.toString(16).padStart(2, '0').repeat(32);
        /** The step by itself, on a batch the screens made, with a road of the test's own and no waiting between tries. */
        async function step(answers: unknown[], waits: readonly number[] = [0, 0]) {
            await guarded(2);
            await made();
            const b = getBatch()!;
            // These are the payments told once the server took the link (`new`, tested on its own below).
            b.guarded!.registered = true;
            const sent: string[][] = [];
            const send: GuardSend = async (op, body) => {
                expect(op).toBe('funded');
                sent.push((JSON.parse(body) as { txids: string[] }).txids);
                const a = answers.length > 1 ? answers.shift() : answers[0];
                if (a === 'throw') throw new Error('down');
                return a;
            };
            const s = b.guarded!.kit.postedStep({ batch: b, gifts: ['one', 'two'], send, waits });
            const [, , , untold, link] = s.el as HTMLElement[];
            return { b, s, sent, untold: untold!, link: link! };
        }
        const idle = (): Promise<void> => new Promise(r => setTimeout(r, 30));

        it('busy, then taken: tried again by itself, and the link shows with no warning', async () => {
            const x = await step([{ refused: 'busy' }, 'throw', { ok: true }]);
            x.s.sync({ ready: true, txids: [tx(1)], rounds: 0 });
            await until(() => x.b.guarded!.told !== undefined);
            await idle();
            expect(x.sent).toEqual([[tx(1)], [tx(1)], [tx(1)]]);
            expect(x.s.shown()).toBe(true);
            expect(x.link.hidden).toBe(false);
            expect(x.untold.hidden).toBe(true);
            // The same list again is not told again.
            x.s.sync({ ready: true, txids: [tx(1)], rounds: 0 });
            await idle();
            expect(x.sent.length).toBe(3);
            x.s.stop();
        }, 40_000);

        it('several payments are all named; more than the guard reads are cut to its number; another list is told again', async () => {
            const x = await step([{ ok: true }]);
            x.s.sync({ ready: false, txids: [tx(1)], rounds: 0 });
            await idle();
            expect(x.sent).toEqual([]);
            expect(x.link.hidden).toBe(true);
            x.s.sync({ ready: true, txids: [tx(1), tx(2), tx(3)], rounds: 0 });
            await until(() => x.b.guarded!.told !== undefined);
            expect(x.sent).toEqual([[tx(1), tx(2), tx(3)]]);
            const many = Array.from({ length: 14 }, (_v, i) => tx(i + 1));
            x.s.sync({ ready: true, txids: many, rounds: 0 });
            await until(() => x.sent.length === 2);
            await idle();
            expect(x.sent[1]).toEqual(many.slice(0, TXIDS_MAX));
            expect(x.b.guarded!.told).toBe(many.slice(0, TXIDS_MAX).join(','));
            expect(x.s.shown()).toBe(true);
            x.s.stop();
        }, 40_000);

        it('out of reach every time: after the tries the giver is told what that costs, with the link and a press to try again; a new list starts afresh', async () => {
            const x = await step(['throw']);
            x.s.sync({ ready: true, txids: [tx(1)], rounds: 0 });
            await until(() => !x.untold.hidden);
            // The first try and one for each wait.
            expect(x.sent.length).toBe(3);
            expect(x.untold.textContent).toContain(t('guard.posted.untold'));
            expect(x.link.hidden).toBe(false);
            expect(x.b.guarded!.told).toBeUndefined();
            await idle();
            expect(x.sent.length).toBe(3);
            // A payment more is seen: what failed for the old list says nothing of the new one.
            x.s.sync({ ready: true, txids: [tx(1), tx(2)], rounds: 0 });
            expect(x.untold.hidden).toBe(true);
            await until(() => !x.untold.hidden);
            expect(x.sent.length).toBe(6);
            expect(x.sent[5]).toEqual([tx(1), tx(2)]);
            buttonByText(x.untold, t('common.retry')).click();
            await until(() => x.sent.length === 9);
            x.s.stop();
        }, 40_000);

        it('its live lines get their words as they are shown; the link to post is not in the page before it is shown', async () => {
            const x = await step(['throw']);
            const telling = (x.s.el as HTMLElement[])[0]!;
            const copyShown = (): boolean => [...x.link.querySelectorAll('button')].some(b => b.textContent === t('link.copy'));
            expect(telling.textContent).toBe('');
            expect(x.untold.textContent).not.toContain(t('guard.posted.untold'));
            expect(x.link.querySelector<HTMLTextAreaElement>('.guard-posted')!.value).toBe('');
            expect(copyShown()).toBe(false);
            x.s.sync({ ready: true, txids: [tx(1)], rounds: 0 });
            expect(telling.hidden).toBe(false);
            expect(telling.textContent).toBe(t('guard.posted.telling'));
            await until(() => !x.untold.hidden);
            expect(telling.textContent).toBe('');
            expect(x.untold.textContent).toContain(t('guard.posted.untold'));
            expect(x.link.querySelector<HTMLTextAreaElement>('.guard-posted')!.value).toBe(x.b.guarded!.posted);
            expect(copyShown()).toBe(true);
            x.s.stop();
        }, 40_000);

        it('funded with no transaction seen: nothing is said until a whole round of reading has passed, and a transaction that comes then is told', async () => {
            const x = await step([{ ok: true }]);
            // Seen funded in round 3: its paints, and the rest of that round, say nothing.
            x.s.sync({ ready: true, txids: [], rounds: 3 });
            x.s.sync({ ready: true, txids: [], rounds: 3 });
            expect(x.untold.hidden).toBe(true);
            expect(x.link.hidden).toBe(true);
            x.s.sync({ ready: true, txids: [tx(1)], rounds: 4 });
            await until(() => x.b.guarded!.told !== undefined);
            await idle();
            expect(x.sent).toEqual([[tx(1)]]);
            expect(x.untold.hidden).toBe(true);
            expect(x.link.hidden).toBe(false);
            x.s.stop();
            // None by the end of the next round: said, with no press to try again (there is nothing to send).
            const y = await step([{ ok: true }]);
            y.s.sync({ ready: true, txids: [], rounds: 0 });
            expect(y.untold.hidden).toBe(true);
            y.s.sync({ ready: true, txids: [], rounds: 1 });
            expect(y.untold.hidden).toBe(false);
            expect(buttonByText(y.untold, t('common.retry')).hidden).toBe(true);
            expect(y.sent).toEqual([]);
            y.s.stop();
        }, 40_000);

        it('a refusal is not tried again by itself; the waits the page ships are a few, further apart each time', async () => {
            const x = await step([{ refused: 'bad' }]);
            x.s.sync({ ready: true, txids: [tx(1)], rounds: 0 });
            await until(() => !x.untold.hidden);
            await idle();
            expect(x.sent.length).toBe(1);
            expect(FUNDED_WAITS_MS.length).toBeGreaterThanOrEqual(3);
            expect([...FUNDED_WAITS_MS].sort((a, b) => a - b)).toEqual([...FUNDED_WAITS_MS]);
            x.s.stop();
        }, 40_000);
    });

    it('nothing secret reaches storage, the title, the address bar, the console or the clipboard unasked: no secret of either link, no password, no proof', async () => {
        const clip = stubClipboard();
        const said = (['log', 'info', 'warn', 'error', 'debug'] as const).map(k => vi.spyOn(console, k).mockImplementation(() => {}));
        await guarded(3);
        password('Open Sesame');
        await made();
        const b = getBatch()!;
        buttonByText($('.screen-created'), t('guard.rescue.copy')).click();
        fundAll();
        await until(() => !$('.guard-posted-wrap').hidden);
        const secrets = [b.link!, b.guarded!.posted].map(l => l.slice(l.indexOf('#') + 1).split('.')[2]!);
        const seen = stored() + document.title + location.href;
        for (const s of [...secrets, b.guarded!.giverProof, b.guarded!.lid, 'Open Sesame', 'open sesame', RESCUE_PREFIX]) expect(seen, s).not.toContain(s);
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
        expect(sessionStorage.length).toBe(0);
        // The guard is sent proofs and sealed keys, never a secret of a link nor the password.
        for (const spy of said) expect(spy).not.toHaveBeenCalled();
        // The clipboard holds what the giver pressed Copy on, and nothing else: the rescue line, once.
        expect(clip.written).toEqual([rescueLine(b.link!)]);
        const wire = app!.guard.calls.map(c => c.body).join('\n');
        for (const s of [...secrets, 'Open Sesame', 'open sesame']) expect(wire, s).not.toContain(s);
    }, 60_000);
});

describe('the steps of a guarded batch, in their words', () => {
    it('step 1 says what the line is in two sentences and the warning; Copy is the solid button, Download beside it; no rule and no date here', async () => {
        stubClipboard();
        await guarded(3);
        await made();
        const step = $('.guard-rescue').closest('.step') as HTMLElement;
        const body = step.querySelector('.guard-rescue')!.parentElement!;
        expect(body.textContent).toContain(t('guard.rescue.body', { n: 3 }).replace('{line}', t('guard.rescue.name')));
        expect(body.querySelector('p .strong')!.textContent).toBe(t('guard.rescue.name'));
        expect($('.guard-rescue-keep').textContent).toBe(t('guard.rescue.keep'));
        const row = $('.guard-rescue').nextElementSibling as HTMLElement;
        expect(row.className).toBe('btn-row btn-row--equal');
        expect([...row.querySelectorAll('button')].map(b => [b.textContent, b.className])).toEqual([
            [t('guard.rescue.copy'), 'btn btn-primary'],
            [t('guard.rescue.download'), 'btn btn-secondary'],
        ]);
        expect(body.textContent).toContain(t('guard.rescue.file'));
        expect(body.querySelector('.guard-rule')).toBeNull();
        expect(body.textContent).not.toContain(t('guard.file.rule'));
        // The way back to the gifts on this screen says where its way in is: the rescue file, not the link.
        expect(app!.root.textContent).toContain(t('guard.recover'));
        expect(app!.root.textContent).not.toContain(t('recover.body'));
    }, 40_000);

    it('step 3: the link with a solid Copy, the server and the rule in one note, the date; the password reminder only with a password; the file again, now with the link', async () => {
        const blobs: Blob[] = [];
        vi.spyOn(URL, 'createObjectURL').mockImplementation(b => (blobs.push(b as Blob), 'blob:x'));
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        stubClipboard();
        for (const pw of [false, true]) {
            await guarded(3);
            if (pw) password('Open Sesame');
            await made();
            const b = getBatch()!;
            buttonByText($('.screen-created'), t('guard.rescue.copy')).click();
            fundAll();
            await until(() => !$('.guard-posted-wrap').hidden);
            const wrap = $('.guard-posted-wrap');
            expect(buttonByText(wrap, t('link.copy')).classList.contains('btn-primary')).toBe(true);
            expect($('.guard-posted').getAttribute('aria-label')).toBe(t('guard.posted.label'));
            const note = wrap.querySelector('.guard-note')!;
            expect(note.querySelector('.strong')!.textContent).toBe(t('guard.server'));
            expect(note.textContent).toContain(pw ? t('guard.short.pw') : t('guard.short.now'));
            expect(note.textContent).not.toContain(t('guard.short.nopw'));
            expect(wrap.querySelector('.guard-posted-pw') !== null, String(pw)).toBe(pw);
            if (pw) expect(wrap.querySelector('.guard-posted-pw')!.textContent).toBe(t('guard.posted.pw'));
            expect(wrap.textContent).not.toMatch(/Open Sesame/i);
            expect(app!.root.querySelector('.step--send .batch-next')!.textContent).toBe(t('guard.next'));
            const n = blobs.length;
            buttonByText(wrap, t('guard.posted.again')).click();
            await flush();
            expect(blobs.length).toBe(n + 1);
            const file = await blobs[n]!.text();
            expect(file).toContain(b.guarded!.posted);
            expect(file).toContain(rescueLine(b.link!));
            // The sent record keeps the rule and the date, never a link nor the line.
            const mine = (): ReturnType<typeof loadSent> => loadSent().filter(k => b.gifts.some(g => g.place.address === k.address));
            await until(() => mine().length === 3);
            const kept = mine();
            expect(kept.every(k => k.rule !== undefined && parseRule(k.rule) !== null && k.until === b.guarded!.forgetAt)).toBe(true);
            expect(parseRule(kept[0]!.rule!)!.password).toBe(pw);
            // Made with the end a new link starts with: the kept rule has it, and so do the file and the posted step.
            const end = parseRule(kept[0]!.rule!)!.end!;
            expect(end).toBe(b.guarded!.rule.end);
            expect(b.guarded!.forgetAt).toBe(end + HOLD_SEC + KEEP_ENDED_SEC);
            expect(note.textContent).toContain(t('guard.short.end', { time: fmtEnd(end) }));
            expect(file).toContain(t('guard.rule.end', { time: fmtEnd(end) }));
            expect(file).toContain(t('guard.forget.end', { time: fmtWhen(end), date: fmtDay(b.guarded!.forgetAt) }));
            app!.stop();
            app = null;
            clearBatch();
            resetCreate();
            document.body.replaceChildren();
        }
    }, 60_000);

    it('every word of these steps and of the panel is said in all thirteen languages', () => {
        const keys = ['guard.rescue.body', 'guard.rescue.name', 'guard.rescue.keep', 'guard.rescue.copy', 'guard.rescue.download', 'guard.rescue.file', 'guard.posted.body', 'guard.posted.pw', 'guard.posted.again', 'guard.next', 'guard.note', 'guard.server', 'guard.how.sum', 'guard.sent.rule', 'guard.sent.sum', 'guard.sent.body', 'sent.all.go', 'sent.all.nostore', 'guard.recover'] as const;
        const all = tables_forTest();
        expect(Object.keys(all).length).toBe(13);
        for (const [lang, table] of Object.entries(all)) for (const k of keys) expect(typeof table[k] === 'string' && table[k].trim() !== '', `${lang} ${k}`).toBe(true);
        // Copy is the first way to keep the line: the way back speaks of the line first, of the file only as where it may also be.
        for (const [lang, table] of Object.entries(all)) {
            const body = table['guard.sent.body']!;
            expect(body.indexOf('gift-rescue.txt'), lang).toBeGreaterThan(0);
        }
        expect(all.en['guard.posted.again']).not.toMatch(/again/i);
        // The rescue line's one name, in English and in Vietnamese: no "rescue" of another kind, no "guard" for the server.
        for (const [lang, table] of [['en', all.en], ['vi', all.vi]] as const) {
            const text = Object.entries(table).filter(([k]) => k.startsWith('guard.')).map(([, v]) => v).join('\n');
            if (lang === 'vi') {
                expect(text).not.toMatch(/cứu hộ|rút thăm|nhà mạng|người tặng|quyết tâm/);
                // "người gác" only in the answer's own name, quoted, and in the fold's title.
                const gac = Object.entries(table).filter(([k, v]) => k.startsWith('guard.') && v.includes('người gác')).map(([k]) => k);
                for (const k of gac) expect(['guard.how.sum', 'guard.switch', 'guard.not.riddle', 'guard.not.timed', 'guard.cannot', 'guard.cannot.old'], k).toContain(k);
            } else expect(text).not.toMatch(/the guard\b|determined attacker/);
        }
    });
});

/** The page's clock and its timers in the test's hand, from a whole minute on. Promises still go on by themselves. */
function holdClock(): number {
    const now = Math.ceil(Date.now() / 60_000) * 60_000;
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now });
    return now / 1000;
}

describe('a hand-out that is near', () => {
    afterEach(() => vi.useRealTimers());
    const line = (): HTMLElement => $('#f-guard-at-soon');
    const said = (): string => t('guard.soon', { min: 10 });
    const near = (on: boolean, where: string): void => {
        expect(line().hidden, where).toBe(!on);
        expect(line().textContent, where).toBe(on ? said() : '');
    };

    it('under ten minutes away is said under the time, calmly, and blocks nothing; ten or more is not; nor is no time at all', async () => {
        await guarded(3);
        const now = holdClock();
        for (const when of ['at', 'drip'] as const) {
            pick('f-guard-when', when);
            for (const [min, on] of [[9, true], [10, false], [11, false], [1, true]] as const) {
                type(box('f-guard-at'), whenValue(now + min * 60));
                near(on, `${when} ${min}`);
                expect(createBtn().disabled, `${when} ${min}`).toBe(false);
                expect($('#f-guard-at-msg').classList.contains('field-msg--bad'), `${when} ${min}`).toBe(false);
            }
        }
        expect(line().classList.contains('field-msg--bad')).toBe(false);
        expect(line().getAttribute('role')).toBe('status');
        expect(box('f-guard-at').getAttribute('aria-describedby')).toContain('f-guard-at-soon');
        pick('f-guard-when', 'now');
        near(false, 'now');
        // A time that is past is an error of its own, not a near one.
        pick('f-guard-when', 'at');
        type(box('f-guard-at'), whenValue(now - 60));
        near(false, 'past');
        expect($('#f-guard-at-msg').classList.contains('field-msg--bad')).toBe(true);
    }, 40_000);

    it('the time the panel itself starts with is not near, whatever the minute', async () => {
        await guarded(3);
        const now = holdClock();
        for (let m = 0; m < 5; m++) {
            vi.setSystemTime((now + m * 60) * 1000);
            draft.guard.at = '';
            pick('f-guard-when', 'now');
            pick('f-guard-when', 'at');
            near(false, `${m}`);
        }
    }, 40_000);

    it('comes by itself as the time draws near, is put in once, and goes when the time is past; a longer wait is waited out', async () => {
        await guarded(3);
        const now = holdClock();
        pick('f-guard-when', 'at');
        type(box('f-guard-at'), whenValue(now + 11 * 60));
        near(false, 'eleven');
        vi.advanceTimersByTime(60_000);
        near(false, 'ten sharp');
        vi.advanceTimersByTime(10);
        near(true, 'a moment under ten');
        // Repainted over and over: the words of both lines stand as they are, and are not put in again.
        const marks = [line().firstChild, $('#f-guard-at-msg').firstChild];
        type(box('f-guard-pernet'), '2');
        pick('f-guard-window', '30');
        vi.advanceTimersByTime(60_000);
        expect([line().firstChild, $('#f-guard-at-msg').firstChild].every((x, i) => x !== null && x === marks[i])).toBe(true);
        near(true, 'nine');
        vi.advanceTimersByTime(9 * 60_000);
        near(false, 'past');
        expect($('#f-guard-at-msg').textContent).toBe(t('guard.need.time', { days: START_AHEAD_DAYS }));
        // Two months ahead, further than one timer can be set for: nothing is said before its moment.
        const far = now + 60 * 86400;
        vi.setSystemTime(now * 1000);
        type(box('f-guard-at'), whenValue(far));
        vi.advanceTimersByTime(60 * 86400_000 - 600_000);
        near(false, 'far, ten sharp');
        vi.advanceTimersByTime(10);
        near(true, 'far, near');
    }, 40_000);

    it('nothing of it waits once the panel is put away: several people cancelled, another rule, or the screen left', async () => {
        await guarded(3);
        // No end: an end counted from now waits for each new minute, which is not what this is about.
        pick('f-guard-end', 'none');
        const now = holdClock();
        const waits = (): number => vi.getTimerCount();
        const none = waits();
        pick('f-guard-when', 'at');
        type(box('f-guard-at'), whenValue(now + 30 * 60));
        expect(waits()).toBe(none + 1);
        pick('f-guard-when', 'now');
        expect(waits()).toBe(none);
        pick('f-guard-when', 'at');
        expect(waits()).toBe(none + 1);
        $<HTMLButtonElement>('.opt-panel[data-opt="people"] .opt-cancel').click();
        expect(waits()).toBe(none);
        opt('people').click();
        mode('guard').click();
        pick('f-guard-when', 'at');
        // (What the page itself waits for as it brings the panel into view is over in a moment.)
        vi.advanceTimersByTime(1000);
        expect(waits()).toBe(none + 1);
        app!.stop();
        app = null;
        expect(waits()).toBe(none);
    }, 40_000);

    it('is said again in the read-back if it holds then, or once it comes to hold there; not a live line there', async () => {
        await guarded(3);
        const now = holdClock();
        pick('f-guard-when', 'at');
        const again = (): HTMLElement => $('.confirm-step .confirm-soon');
        type(box('f-guard-at'), whenValue(now + 9 * 60));
        submit();
        expect(again().hidden).toBe(false);
        expect(again().textContent).toBe(said());
        expect(again().getAttribute('role')).toBeNull();
        expect(again().closest('details')).toBeNull();
        buttonByText($('.confirm-step'), t('create.confirm.cancel')).click();
        type(box('f-guard-at'), whenValue(now + 11 * 60));
        submit();
        expect(again().hidden).toBe(true);
        expect(again().textContent).toBe('');
        vi.advanceTimersByTime(61_000);
        expect(again().hidden).toBe(false);
        expect(again().textContent).toBe(said());
        buttonByText($('.confirm-step'), t('create.confirm.cancel')).click();
        pick('f-guard-when', 'now');
        submit();
        expect(again().hidden).toBe(true);
        // A link each has no such line at all.
        buttonByText($('.confirm-step'), t('create.confirm.cancel')).click();
        mode('each').click();
        submit();
        expect(app!.root.querySelector('.confirm-soon')).toBeNull();
    }, 40_000);
});

describe('the link to post, once its time has passed', () => {
    afterEach(() => vi.useRealTimers());
    const MIN = 60;

    /** The step that posts the link, for a batch the screens made, given this rule; its time is `at` (seconds) from now. */
    async function posted(rule: (now: number) => Rule['when'], windowSec = 0) {
        await guarded(2);
        await made();
        const b = getBatch()!;
        const now = holdClock();
        // The rule made, with another time and no end.
        const { end: _end, ...plain } = b.guarded!.rule;
        const full = readRule({ ...plain, when: rule(now), windowSec });
        expect(full).not.toBeNull();
        const none = vi.getTimerCount();
        const s = b.guarded!.kit.postedStep({ batch: { ...b, guarded: { ...b.guarded!, rule: full! } }, gifts: ['one', 'two'], send: async () => ({ ok: true }) });
        const link = (s.el as HTMLElement[])[4];
        const late = link!.querySelector<HTMLElement>('.guard-posted-late')!;
        const show = async (): Promise<void> => {
            s.sync({ ready: true, txids: ['ab'.repeat(32)], rounds: 0 });
            for (let i = 0; i < 20 && !s.shown(); i++) await vi.advanceTimersByTimeAsync(0);
            expect(s.shown()).toBe(true);
        };
        return { s, late, show, waits: () => vi.getTimerCount() - none };
    }
    const reads = (el: HTMLElement): string | null => (el.hidden ? null : el.textContent);

    it('at a set time: nothing before it; as it passes on screen, one sentence, put in once', async () => {
        const x = await posted(now => ({ kind: 'at', t: now + 2 * MIN }));
        expect(reads(x.late)).toBeNull();
        await x.show();
        expect(reads(x.late)).toBeNull();
        expect(x.late.textContent).toBe('');
        expect(x.late.getAttribute('role')).toBe('status');
        vi.advanceTimersByTime(2 * MIN * 1000 - 1);
        expect(reads(x.late)).toBeNull();
        vi.advanceTimersByTime(1);
        expect(reads(x.late)).toBe(t('guard.posted.at'));
        const mark = x.late.firstChild;
        x.s.sync({ ready: true, txids: ['ab'.repeat(32)], rounds: 1 });
        expect(x.late.firstChild).toBe(mark);
        // Nothing more to wait for; and the link is as it was.
        expect(x.waits()).toBe(0);
        x.s.stop();
    }, 40_000);

    it('already past when the link is first shown: said then, and not before', async () => {
        const x = await posted(now => ({ kind: 'at', t: now - 5 * MIN }));
        expect(reads(x.late)).toBeNull();
        expect(x.late.textContent).toBe('');
        await x.show();
        expect(reads(x.late)).toBe(t('guard.posted.at'));
        x.s.stop();
    }, 40_000);

    it('with a draw: while it lasts, that who comes is in it; once it is over, that its time has passed too', async () => {
        const x = await posted(now => ({ kind: 'at', t: now + MIN }), 30);
        await x.show();
        expect(reads(x.late)).toBeNull();
        vi.advanceTimersByTime(MIN * 1000);
        expect(reads(x.late)).toBe(t('guard.posted.draw'));
        vi.advanceTimersByTime(30_000 - 1);
        expect(reads(x.late)).toBe(t('guard.posted.draw'));
        vi.advanceTimersByTime(1);
        expect(reads(x.late)).toBe(t('guard.posted.drawn'));
        x.s.stop();
        const y = await (async () => {
            vi.useRealTimers();
            app!.stop();
            clearBatch();
            resetCreate();
            document.body.replaceChildren();
            return posted(now => ({ kind: 'at', t: now - MIN }), 30);
        })();
        await y.show();
        expect(reads(y.late)).toBe(t('guard.posted.drawn'));
        y.s.stop();
    }, 40_000);

    it('in rounds: from the first round on, with a draw or without, that the rounds due go out together', async () => {
        for (const draw of [0, 30]) {
            const x = await posted(now => ({ kind: 'drip', t: now + MIN, k: 1, everySec: 600 }), draw);
            await x.show();
            expect(reads(x.late), String(draw)).toBeNull();
            for (const wait of [MIN, 15, 60, 600]) {
                vi.advanceTimersByTime(wait * 1000);
                expect(reads(x.late), `${draw} ${wait}`).toBe(t('guard.posted.drip'));
            }
            x.s.stop();
            vi.useRealTimers();
            app!.stop();
            clearBatch();
            resetCreate();
            document.body.replaceChildren();
        }
    }, 40_000);

    it('handed out from the start, nothing is ever said; put away, nothing waits', async () => {
        const x = await posted(() => ({ kind: 'now' }));
        await x.show();
        expect(x.waits()).toBe(0);
        vi.advanceTimersByTime(3600_000);
        expect(reads(x.late)).toBeNull();
        x.s.stop();
        vi.useRealTimers();
        app!.stop();
        clearBatch();
        resetCreate();
        document.body.replaceChildren();
        const y = await posted(now => ({ kind: 'at', t: now + 60 * 86400 }));
        await y.show();
        expect(y.waits()).toBe(1);
        y.s.stop();
        expect(y.waits()).toBe(0);
    }, 40_000);
});

describe('the rule in short words', () => {
    // A whole minute, as a lock time is.
    const at = Math.floor(Date.now() / 60_000) * 60 + 86400;
    const drip = (everySec: number, windowSec: number): Rule => readRule({ v: 1, when: { kind: 'drip', t: at, k: 3, everySec }, windowSec, perNet: 3, password: false })!;
    it('rounds say when the first one is; a gap of one whole unit, or a draw of a minute, is said without "1"', () => {
        expect(ruleShort(drip(600, 0), ', ', false)).toContain(t('guard.short.drip', { k: 3, every: fmtSpan(600), time: fmtWhen(at) }));
        for (const [sec, key] of [
            [60, 'guard.every.m1'],
            [3600, 'guard.every.h1'],
            [86400, 'guard.every.day'],
        ] as const) {
            const said = ruleShort(drip(sec, 0), ', ', false);
            expect(said).toContain(t('guard.short.drip.one', { k: 3, every: t(key), time: fmtWhen(at) }));
            expect(said).not.toMatch(/\b1 (min|h|day)\b/);
        }
        expect(ruleShort(drip(600, 60), ', ', false)).toContain(t('guard.short.window', { len: t('guard.dur.s', { n: 60 }) }));
        expect(ruleWords(drip(600, 60)).join('\n')).not.toMatch(/first 1 min/);
        expect(fmtDraw(120)).toBe(fmtSpan(120));
        const all = tables_forTest();
        for (const [lang, table] of Object.entries(all)) {
            for (const k of ['guard.short.drip.one', 'guard.every.m1', 'guard.every.h1', 'guard.every.day'] as const) expect(typeof table[k] === 'string' && table[k].trim() !== '', `${lang} ${k}`).toBe(true);
            expect(table['guard.short.drip'], lang).toContain('{time}');
            expect(table['guard.short.drip.one'], lang).toContain('{time}');
        }
        // The Vietnamese of a failure says "nạp", never "trả tiền".
        for (const [k, v] of Object.entries(all.vi)) if (k.startsWith('guard.fail.')) expect(v, k).not.toContain('trả tiền');
    });
});

describe('the card of a guarded batch on "Gifts sent"', () => {
    it('says the rule and the date in one line; the way back is folded, closed, and opened it fetches a box for the rescue line and the recovery file\'s button', async () => {
        const rule = JSON.stringify({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false });
        const forget = Math.floor(Date.now() / 1000) + 400 * 86400;
        const at = Date.now() - 60_000;
        const addr = (i: number): string => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 91 : i))).address;
        expect(rememberSentMany([0, 1].map(i => ({ address: addr(i), at: at + i, wrapper: 'lixi', sats: '200000', part: `${i + 1}/2`, rule, until: forget })))).toBe(true);
        app = boot(undefined, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        await flush();
        const card = $('.sent-group');
        const line = card.querySelector('.guard-sent-rule')!;
        expect(line.textContent).toBe(t('guard.sent.rule', { rule: 'Handed out at once · at most 3 per network · no password', date: fmtDay(forget) }));
        const fold = card.querySelector<HTMLDetailsElement>('details.fold.guard-sent-fold')!;
        expect(fold.open).toBe(false);
        expect(fold.querySelector('summary')!.textContent).toBe(t('guard.sent.sum'));
        expect(fold.querySelector('.fold-body > p.note')!.textContent).toBe(t('guard.sent.body'));
        // Nothing of the way back is fetched while the fold is closed.
        expect(fold.querySelector('input, textarea')).toBeNull();
        expect(fold.querySelector('button')).toBeNull();
        fold.open = true;
        fold.dispatchEvent(new Event('toggle'));
        await until(() => fold.querySelector('.take-all-file button') !== null, 20_000);
        // A box for the rescue line, which no browser fills in, corrects or remembers.
        const box = fold.querySelector<HTMLTextAreaElement>('textarea.take-all-line')!;
        expect(box.getAttribute('autocomplete')).toBe('off');
        expect(box.getAttribute('spellcheck')).toBe('false');
        expect(box.getAttribute('autocorrect')).toBe('off');
        expect(box.getAttribute('autocapitalize')).toBe('off');
        expect(fold.querySelector(`label[for="${box.id}"]`)!.textContent).toBe(t('guard.rescue.label'));
        // Nothing to take until a line is pasted.
        expect(fold.querySelector<HTMLElement>('.take-all-work')!.hidden).toBe(true);
        const get = fold.querySelector<HTMLButtonElement>('.take-all-file button')!;
        expect(get.textContent).toBe(t('recover.get'));
        expect(get.className).toBe('btn btn-secondary btn-small');
        // Before the date line and "forget".
        expect(card.lastElementChild!.previousElementSibling!.previousElementSibling).toBe(fold);
    }, 40_000);

    it('the way back stays open across a repaint, its button fetched with no toggle; one record left of the batch shows the same part', async () => {
        const rule = JSON.stringify({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false });
        const forget = Math.floor(Date.now() / 1000) + 400 * 86400;
        const at = Date.now() - 60_000;
        const addr = (i: number): string => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 71 : i))).address;
        rememberSentMany([0, 1].map(i => ({ address: addr(i), at: at + i, wrapper: 'lixi', sats: '200000', part: `${i + 1}/2`, rule, until: forget })));
        app = boot(undefined, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        await flush();
        const fold = $<HTMLDetailsElement>('.guard-sent-fold');
        fold.open = true;
        fold.dispatchEvent(new Event('toggle'));
        await until(() => fold.querySelector('.take-all-file button') !== null, 20_000);
        // Another language paints the list again: the fold comes back open, and its button is fetched for it.
        (app.root.querySelector('.lang-item[data-lang="vi"]') as HTMLButtonElement).click();
        await flush();
        const again = $<HTMLDetailsElement>('.guard-sent-fold');
        expect(again).not.toBe(fold);
        expect(again.open).toBe(true);
        await until(() => again.querySelector('.take-all-file button') !== null, 20_000);
        expect(again.querySelector('.take-all-file button')!.textContent).toBe(t('recover.get'));
        app.stop();
        app = null;
        document.body.replaceChildren();
        // One gift of the batch is forgotten: the one left is a card of its own, with the rule and the way back.
        resetPage('en');
        rememberSentMany([{ address: addr(1), at: at + 1, wrapper: 'lixi', sats: '200000', part: '2/2', rule, until: forget }]);
        app = boot(undefined, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        await flush();
        expect(app.root.querySelector('.sent-group')).toBeNull();
        const card = $('.guard-sent-rule').closest('.kept-card')!;
        expect(card.querySelector('.guard-sent-rule')!.textContent).toBe(t('guard.sent.rule', { rule: 'Handed out at once · at most 3 per network · no password', date: fmtDay(forget) }));
        expect(card.querySelector('details.guard-sent-fold')).not.toBeNull();
    }, 40_000);

    it('a day the server forgets is kept only where it could be: from the record\'s time to the server\'s keep and a day', () => {
        const rule = JSON.stringify({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false });
        const at = Date.now() - 60_000;
        const sec = Math.floor(at / 1000);
        const addr = (i: number): string => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 61 : i))).address;
        const cases = [
            [sec + KEEP_SEC, true],
            [sec + KEEP_SEC + 86400, true],
            [sec + KEEP_SEC + 2 * 86400, false],
            [sec - 86400, false],
            [Number.MAX_SAFE_INTEGER, false],
            [sec + KEEP_SEC + 0.5, false],
        ] as const;
        rememberSentMany(cases.map(([until], i) => ({ address: addr(i), at: at + i, wrapper: 'lixi', sats: '200000', rule, until })));
        const kept = loadSent();
        cases.forEach(([until, ok], i) => {
            const k = kept.find(x => x.address === addr(i))!;
            expect(k, String(i)).toBeDefined();
            expect(k.until, String(i)).toBe(ok ? until : undefined);
            expect(k.rule !== undefined, String(i)).toBe(ok);
        });
    });

    it('a plain batch has neither the line nor the fold; a rule kept wrong is dropped with its date', async () => {
        const at = Date.now() - 60_000;
        const addr = (i: number): string => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 81 : i))).address;
        rememberSentMany([0, 1].map(i => ({ address: addr(i), at: at + i, wrapper: 'lixi', sats: '200000', part: `${i + 1}/2`, rule: '{"v":2}', until: 5 })));
        expect(loadSent().every(k => k.rule === undefined && k.until === undefined)).toBe(true);
        app = boot(undefined, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        await flush();
        expect(app.root.querySelector('.guard-sent-rule')).toBeNull();
        expect(app.root.querySelector('.guard-sent-fold')).toBeNull();
    });
});

describe('how long a gift is kept for the one it went to', () => {
    const says = (): string => $('#f-guard-hold-says').textContent!;
    const group = (): HTMLElement => $('#f-guard-hold');
    const radios = (): HTMLButtonElement[] => [...group().querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const chosen = (): string[] => radios().filter(x => x.getAttribute('aria-checked') === 'true').map(x => x.dataset.sec!);
    const choose = (sec: string): void => radios().find(x => x.dataset.sec === sec)!.click();
    const options = [
        ['60', '1 min'],
        ['180', '3 min'],
        ['900', '15 min'],
        ['1800', '30 min'],
        ['3600', '1 h'],
    ];
    const restart = async (): Promise<void> => {
        app!.stop();
        resetCreate();
        document.body.replaceChildren();
        await guarded(3);
    };

    it('is one choice of five lengths that starts at the usual one, named and explained in view', async () => {
        await guarded(3);
        expect(radios().map(x => [x.dataset.sec, x.textContent])).toEqual(options);
        expect(chosen()).toEqual(['900']);
        expect(group().getAttribute('role')).toBe('radiogroup');
        expect($(`#${group().getAttribute('aria-labelledby')!}`).textContent).toBe(t('guard.hold.label'));
        // What it means is read with the choice, and is not inside a fold.
        for (const id of group().getAttribute('aria-describedby')!.split(' ')) expect($(`#${id}`).closest('details')).toBeNull();
        expect($('#f-guard-hold-hint').textContent).toBe(t('guard.hold.why'));
        expect(says()).toBe('');
        for (const [sec, short] of [['60', true], ['180', true], ['900', false], ['1800', false], ['3600', false]] as const) {
            choose(sec);
            expect(says().includes(t('guard.hold.short')), sec).toBe(short);
            expect(chosen(), sec).toEqual([sec]);
        }
    }, 40_000);

    it('is one stop of the Tab key, and the arrow keys go round the five lengths', async () => {
        await guarded(3);
        const stops = (): (string | undefined)[] => radios().filter(x => x.tabIndex === 0).map(x => x.dataset.sec);
        expect(stops()).toEqual(['900']);
        const key = (k: string): void => void (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
        radios()[2]!.focus();
        for (const [k, sec] of [['ArrowRight', '1800'], ['ArrowDown', '3600'], ['ArrowDown', '60'], ['ArrowUp', '3600'], ['ArrowUp', '1800'], ['ArrowLeft', '900'], ['Home', '900']] as const) {
            key(k);
            expect([chosen(), stops(), (document.activeElement as HTMLElement).dataset.sec], k).toEqual([[sec], [sec], sec]);
        }
    }, 30_000);

    it('with a draw says that it is not the draw\'s own length, and only with a draw', async () => {
        await guarded(3);
        expect(says()).not.toContain(t('guard.hold.draw'));
        pick('f-guard-when', 'at');
        expect(says()).not.toContain(t('guard.hold.draw'));
        pick('f-guard-window', '60');
        expect(says()).toContain(t('guard.hold.draw'));
        // The two are told apart: changing one leaves the other.
        choose('180');
        expect(menu('f-guard-window').value).toBe('60');
        pick('f-guard-window', '0');
        expect(says()).not.toContain(t('guard.hold.draw'));
        expect(chosen()).toEqual(['180']);
        // No draw is sent with "now", whatever was chosen for one before: nothing is said of it.
        pick('f-guard-window', '60');
        pick('f-guard-when', 'now');
        expect(says()).not.toContain(t('guard.hold.draw'));
    }, 40_000);

    it('reaches the rule that is sent, and the read-back says it, the usual length too; that one is sent as no field', async () => {
        await guarded(3);
        app!.guard.force = { refused: 'busy' };
        for (const sec of ['900', '60', '180', '1800', '900']) {
            choose(sec);
            submit();
            expect(all('.confirm-rule').map(p => p.textContent), sec).toContain(t('guard.rule.hold', { len: fmtSpan(Number(sec)) }));
            const hold = buttonByText(app!.root, t('create.confirm.hold'));
            app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
            hold.click();
            hold.click();
            await until(() => app!.root.querySelector('.guard-fail') !== null);
            await flush();
            back();
        }
        const plain = { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end: expect.any(Number) };
        expect(news().map(n => n.rule)).toEqual([plain, { ...plain, holdSec: 60 }, { ...plain, holdSec: 180 }, { ...plain, holdSec: 1800 }, plain]);
        expect(madeBodies()[0]).not.toContain('holdSec');
        expect(ruleOf({ when: { kind: 'now' }, windowSec: 0, perNet: 3, holdSec: 60 }, undefined)!.holdSec).toBe(60);
    }, 60_000);

    it('a link made with it is taken by the guard, and is said with the link to post, in the rescue file and on the card of gifts sent', async () => {
        stubClipboard();
        await guarded(3);
        choose('60');
        await made();
        const b = getBatch()!;
        expect(b.guarded!.rule.holdSec).toBe(60);
        expect(rescueFile(b, ['one', 'two', 'three'], false)).toContain(t('guard.rule.hold', { len: '1 min' }));
        buttonByText($('.screen-created'), t('guard.rescue.copy')).click();
        fundAll();
        await until(() => !$('.guard-posted-wrap').hidden);
        expect($('.guard-posted-wrap .guard-note').textContent).toContain(t('guard.short.hold', { len: '1 min' }));
        const mine = (): ReturnType<typeof loadSent> => loadSent().filter(k => b.gifts.some(g => g.place.address === k.address));
        await until(() => mine().length === 3);
        expect(mine().every(k => parseRule(k.rule!)?.holdSec === 60)).toBe(true);
    }, 60_000);

    it('is kept for the next gift as one of the lengths, the usual one as nothing; what is kept wrong is read as the usual one', async () => {
        await guarded(3);
        choose('1800');
        expect(JSON.parse(localStorage.getItem('gift.guard')!).hold).toBe(1800);
        await restart();
        expect(chosen()).toEqual(['1800']);
        choose('900');
        expect('hold' in JSON.parse(localStorage.getItem('gift.guard')!)).toBe(false);
        await restart();
        expect(chosen()).toEqual(['900']);
        for (const bad of [900, 0, 61, 86400, '60', null, true, [60]]) {
            localStorage.setItem('gift.guard', JSON.stringify({ perNet: 5, hold: bad }));
            expect(loadGuardPrefs(), String(bad)).toEqual({ perNet: 5 });
        }
        await restart();
        expect(chosen()).toEqual(['900']);
        saveGuardPrefs({ hold: 61 as 60 });
        expect(JSON.parse(localStorage.getItem('gift.guard')!)).toEqual({ v: 2 });
    }, 60_000);

    it('a kept length that no button offers is not taken: the usual one is chosen, and the rule carries no hold', async () => {
        await guarded(3);
        for (const sec of HOLD_STEPS) {
            localStorage.setItem('gift.guard', JSON.stringify({ v: 2, hold: sec }));
            await restart();
            const offered = radios().some(x => x.dataset.sec === String(sec));
            expect(chosen(), String(sec)).toEqual([offered ? String(sec) : '900']);
        }
        localStorage.setItem('gift.guard', JSON.stringify({ v: 2, hold: Math.max(...HOLD_STEPS) }));
        await restart();
        app!.guard.force = { refused: 'busy' };
        submit();
        const hold = buttonByText(app!.root, t('create.confirm.hold'));
        app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
        hold.click();
        hold.click();
        await until(() => app!.root.querySelector('.guard-fail') !== null);
        const sent = news().at(-1)!.rule as { holdSec?: number };
        expect(sent.holdSec === undefined || radios().some(x => x.dataset.sec === String(sent.holdSec))).toBe(true);
    }, 60_000);

    it('the rule in words always says it; in short words only when it is not the usual one', () => {
        const base: Rule = { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false };
        expect(ruleWords(base)).toContain(t('guard.rule.hold', { len: '15 min' }));
        expect(ruleWords({ ...base, holdSec: 1800 })).toContain(t('guard.rule.hold', { len: '30 min' }));
        expect(ruleShort(base, ', ', false)).toBe([t('guard.short.now'), t('guard.short.pernet', { n: 3 })].join(', '));
        expect(ruleShort({ ...base, holdSec: 180 }, ', ', false)).toBe([t('guard.short.now'), t('guard.short.pernet', { n: 3 }), t('guard.short.hold', { len: '3 min' })].join(', '));
    });

    it('the fold names no length as a fact, in any language', async () => {
        await guarded(3);
        const how = $<HTMLDetailsElement>('details.fold.guard-how');
        const i = [...how.querySelectorAll('dt')].map(d => d.textContent).indexOf(t('guard.hold.label'));
        expect(i).toBeGreaterThanOrEqual(0);
        expect(how.querySelectorAll('dd')[i]!.textContent).toBe(t('guard.how.hold'));
        for (const [lang, table] of Object.entries(tables_forTest())) expect(table['guard.how.hold'], lang).not.toMatch(/\d/);
        // Named by what the time is for: taking the gift to a wallet.
        expect(tables_forTest().vi!['guard.hold.label']).toBe('Thời gian để mang về ví');
    }, 40_000);
});

describe('what receivers may see of the gifts (the board)', () => {
    const row = (): HTMLElement => menu('f-guard-board').closest('.guard-row') as HTMLElement;
    const hint = (): HTMLElement => $('#f-guard-board-hint');

    it('is a row of the rules page under "used less often", after the draw, built as the other menus, starting at every gift with its line under it', async () => {
        await guarded(3);
        const rows = all('.guard-card > .guard-row');
        expect(rows.length).toBe(7);
        expect(rows[6]).toBe(row());
        expect(rows[5]).toBe(menu('f-guard-window').closest('.guard-row'));
        expect(rows[4]).toBe(menu('f-guard-pw-on').closest('.guard-row'));
        expect(rows[3]).toBe($('#f-guard-seat').closest('.guard-row'));
        expect(row().className).toBe('guard-row guard-row--bare');
        expect(row().querySelector('label.guard-row-name')!.textContent).toBe(t('guard.board.label'));
        expect(row().querySelector('label.guard-row-name')!.getAttribute('for')).toBe('f-guard-board');
        expect(menu('f-guard-board').className).toBe('input guard-pick');
        expect(menu('f-guard-board').parentElement!.className).toBe('guard-pick-box guard-row-ctl');
        expect(menu('f-guard-board').getAttribute('aria-describedby')).toBe('f-guard-board-hint');
        expect([...menu('f-guard-board').options].map(o => [o.value, o.textContent])).toEqual([
            ['count', t('guard.board.count')],
            ['given', t('guard.board.given')],
            ['all', t('guard.board.all')],
        ]);
        expect(menu('f-guard-board').value).toBe('all');
        expect(hint().textContent).toBe(t('guard.board.all.hint'));
        expect(hint().closest('.guard-row-more')!.hasAttribute('hidden')).toBe(false);
    }, 40_000);

    it('the line under it changes with the choice, and says more with a password', async () => {
        await guarded(3);
        pick('f-guard-board', 'given');
        expect(hint().textContent).toBe(t('guard.board.given.hint'));
        expect(hint().closest('.guard-row-more')!.hasAttribute('hidden')).toBe(false);
        pick('f-guard-board', 'all');
        expect(hint().textContent).toBe(t('guard.board.all.hint'));
        pick('f-guard-pw-on', 'yes');
        expect(hint().textContent).toBe(t('guard.board.all.hint.pw'));
        pick('f-guard-board', 'given');
        expect(hint().textContent).toBe(t('guard.board.given.hint.pw'));
        pick('f-guard-pw-on', 'no');
        expect(hint().textContent).toBe(t('guard.board.given.hint'));
        pick('f-guard-board', 'count');
        expect(hint().textContent).toBe('');
        expect(hint().closest('.guard-row-more')!.hasAttribute('hidden')).toBe(true);
        // In Vietnamese, the words chosen for it.
        const vi = tables_forTest().vi!;
        expect(vi['guard.board.label']).toBe('Người nhận xem được');
        expect(vi['guard.board.given.hint.pw']).toBe(`${vi['guard.board.given.hint']} Kể cả người chưa nhập mật khẩu.`);
        expect(vi['guard.board.all.hint.pw']).toBe(`${vi['guard.board.all.hint']} Kể cả người chưa nhập mật khẩu.`);
    }, 40_000);

    it('a new link shows every gift; the counts only send no board at all; each choice reaches the rule sent with "new", and the read-back says it', async () => {
        await guarded(3);
        app!.guard.force = { refused: 'busy' };
        for (const b of ['', 'count', 'given', 'all'] as const) {
            if (b !== '') pick('f-guard-board', b);
            submit();
            const said = all('.confirm-rule').map(p => p.textContent);
            for (const w of ['given', 'all'] as const) expect(said.includes(t(`guard.rule.board.${w}`)), `${b} ${w}`).toBe(w === (b === '' ? 'all' : b));
            const hold = buttonByText(app!.root, t('create.confirm.hold'));
            app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
            hold.click();
            hold.click();
            await until(() => app!.root.querySelector('.guard-fail') !== null);
            await flush();
            back();
        }
        const bodies = madeBodies();
        expect(bodies[1]).not.toContain('board');
        const end = expect.any(Number);
        expect(news().map(n => n.rule)).toEqual([
            { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end },
            { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, end },
            { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'given', end },
            { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end },
        ]);
        // The field comes after the password, as the guard spells it; only the end is later. The default and the
        // same answer chosen are one body.
        expect(bodies[0]).toMatch(/"password":false,"board":"all","end":\d+\}/);
        expect(bodies[3]).toMatch(/"password":false,"board":"all","end":\d+\}/);
        expect(ruleOf({ when: { kind: 'now' }, windowSec: 0, perNet: 3 }, undefined)).toEqual({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false });
        expect(ruleOf({ when: { kind: 'now' }, windowSec: 0, perNet: 3, board: 'given' }, 'secret words')!.board).toBe('given');
    }, 60_000);

    it('is kept for the next gift as one of three words, every gift as nothing; what is kept wrong is read as every gift', async () => {
        await guarded(3);
        pick('f-guard-board', 'count');
        expect(JSON.parse(localStorage.getItem('gift.guard')!)).toMatchObject({ v: 2, board: 'count' });
        pick('f-guard-board', 'all');
        expect('board' in JSON.parse(localStorage.getItem('gift.guard')!)).toBe(false);
        pick('f-guard-board', 'given');
        expect(JSON.parse(localStorage.getItem('gift.guard')!).board).toBe('given');
        app!.stop();
        resetCreate();
        document.body.replaceChildren();
        await guarded(3);
        expect(menu('f-guard-board').value).toBe('given');
        expect(hint().textContent).toBe(t('guard.board.given.hint'));
        // Kept by an earlier page (no mark): the counts only were never a word there, and anything else is no choice.
        for (const bad of ['count', 'none', 'ALL', 1, null, true, ['all']]) {
            app!.stop();
            resetCreate();
            document.body.replaceChildren();
            localStorage.setItem('gift.guard', JSON.stringify({ perNet: 5, board: bad }));
            expect(loadGuardPrefs(), String(bad)).toEqual({ perNet: 5 });
            await guarded(3);
            expect(menu('f-guard-board').value, String(bad)).toBe('all');
            expect(box('f-guard-pernet').value, String(bad)).toBe('5');
        }
        // Written only as the reading makes it: a value of another kind never reaches storage.
        saveGuardPrefs({ pwOn: false, board: 'everything' as 'all' });
        expect(JSON.parse(localStorage.getItem('gift.guard')!)).toEqual({ v: 2, pwOn: false });
        saveGuardPrefs({ board: 'all' });
        expect(loadGuardPrefs()).toEqual({ board: 'all' });
        saveGuardPrefs({ board: 'count' });
        expect(loadGuardPrefs()).toEqual({ board: 'count' });
    }, 60_000);

    it('a link made as a new one starts: the rescue file and the words posted with the link say every gift', async () => {
        stubClipboard();
        await guarded(3);
        await made();
        const b = getBatch()!;
        expect(b.guarded!.rule.board).toBe('all');
        expect(rescueFile(b, ['one', 'two', 'three'], false)).toContain(t('guard.rule.board.all'));
        buttonByText($('.screen-created'), t('guard.rescue.copy')).click();
        fundAll();
        await until(() => !$('.guard-posted-wrap').hidden);
        expect($('.guard-posted-wrap .guard-note').textContent).toContain(t('guard.short.board.all'));
    }, 60_000);

    it('the rule in words says the level when it is more than the counts', () => {
        const base: Rule = { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: true };
        const words = (r: Rule): string => ruleWords(r).join('\n');
        expect(words(base)).not.toContain(t('guard.rule.board.given'));
        expect(words(base)).not.toContain(t('guard.rule.board.all'));
        expect(ruleWords({ ...base, board: 'given' }).at(-1)).toBe(t('guard.rule.board.given'));
        expect(ruleWords({ ...base, board: 'all' }).at(-1)).toBe(t('guard.rule.board.all'));
        expect(ruleShort(base, ', ', false)).toBe([t('guard.short.now'), t('guard.short.pernet', { n: 3 }), t('guard.short.pw')].join(', '));
        expect(ruleShort({ ...base, board: 'given' }, ', ', false)).toBe([t('guard.short.now'), t('guard.short.pernet', { n: 3 }), t('guard.short.pw'), t('guard.short.board.given')].join(', '));
        expect(ruleShort({ ...base, password: false, board: 'all' }, ' · ', true)).toBe([t('guard.short.now'), t('guard.short.pernet', { n: 3 }), t('guard.short.nopw'), t('guard.short.board.all')].join(' · '));
        const vi = tables_forTest().vi!;
        expect([vi['guard.rule.board.given'], vi['guard.rule.board.all'], vi['guard.short.board.given'], vi['guard.short.board.all']]).toEqual([
            'Người nhận xem được các quà đã phát.',
            'Người nhận xem được mọi quà.',
            'xem được quà đã phát',
            'xem được mọi quà',
        ]);
        // Every new word in all thirteen languages.
        const keys = ['guard.board.label', 'guard.board.count', 'guard.board.given', 'guard.board.all', 'guard.board.given.hint', 'guard.board.given.hint.pw', 'guard.board.all.hint', 'guard.board.all.hint.pw', 'guard.how.board', 'guard.rule.board.given', 'guard.rule.board.all', 'guard.short.board.given', 'guard.short.board.all'] as const;
        const tables = tables_forTest();
        expect(Object.keys(tables).length).toBe(13);
        for (const [lang, table] of Object.entries(tables)) for (const k of keys) expect(typeof table[k] === 'string' && table[k].trim() !== '' && !/\{/.test(table[k]), `${lang} ${k}`).toBe(true);
    });

    it('the fold has a point for it, which also says the order is each link\'s own', async () => {
        await guarded(3);
        const how = $<HTMLDetailsElement>('details.fold.guard-how');
        const dts = [...how.querySelectorAll('dt')].map(d => d.textContent);
        const i = dts.indexOf(t('guard.board.label'));
        expect(i).toBeGreaterThan(dts.indexOf(t('guard.pw.label')));
        expect(how.querySelectorAll('dd')[i]!.textContent).toBe(t('guard.how.board'));
        expect(tables_forTest().vi!['guard.how.board']).toContain('Quà được phát theo một thứ tự ngẫu nhiên riêng của mỗi link.');
    }, 40_000);

    it('a sent record keeps the rule with its board; step 3 and the card on "Gifts sent" say it', async () => {
        stubClipboard();
        await guarded(3);
        pick('f-guard-board', 'all');
        await made();
        const b = getBatch()!;
        expect(b.guarded!.rule.board).toBe('all');
        buttonByText($('.screen-created'), t('guard.rescue.copy')).click();
        fundAll();
        await until(() => !$('.guard-posted-wrap').hidden);
        expect($('.guard-posted-wrap .guard-note').textContent).toContain(t('guard.short.board.all'));
        const mine = (): ReturnType<typeof loadSent> => loadSent().filter(k => b.gifts.some(g => g.place.address === k.address));
        await until(() => mine().length === 3);
        expect(mine().every(k => parseRule(k.rule!)?.board === 'all')).toBe(true);
        app!.stop();
        app = null;
        clearBatch();
        resetCreate();
        document.body.replaceChildren();
        // A record made elsewhere, with "the gifts handed out": read and said on the card.
        resetPage('en');
        const rule = JSON.stringify({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'given' });
        expect(parseRule(rule)!.board).toBe('given');
        const forget = Math.floor(Date.now() / 1000) + 400 * 86400;
        const at = Date.now() - 60_000;
        const addr = (i: number): string => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 51 : i))).address;
        expect(rememberSentMany([0, 1].map(i => ({ address: addr(i), at: at + i, wrapper: 'lixi', sats: '200000', part: `${i + 1}/2`, rule, until: forget })))).toBe(true);
        expect(loadSent().every(k => k.rule === rule)).toBe(true);
        app = boot(undefined, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        await flush();
        expect($('.sent-group .guard-sent-rule').textContent).toBe(t('guard.sent.rule', { rule: 'Handed out at once · at most 3 per network · no password · gifts handed out visible', date: fmtDay(forget) }));
    }, 60_000);
});

describe('the rescue line', () => {
    it('pasted where a link goes, opens the root link: the page and the recovery tool read it as the link it is', async () => {
        stubClipboard();
        await guarded(2);
        await made();
        const b = getBatch()!;
        const frag = b.link!.slice(b.link!.indexOf('#'));
        const line = rescueLine(b.link!);
        expect(fromRescue(line)).toBe(frag);
        expect(fromRescue('#' + line)).toBe(frag);
        expect(fromRescue(frag)).toBe(frag);
        expect(fromRescue(b.guarded!.posted)).toBe(b.guarded!.posted);
        const viaLine = await findGifts(line);
        const viaLink = await findGifts(b.link!);
        expect(viaLine.kind).toBe(viaLink.kind);
        expect(JSON.stringify(viaLine, (_k, v) => (typeof v === 'bigint' ? String(v) : (v as unknown)))).toBe(JSON.stringify(viaLink, (_k, v) => (typeof v === 'bigint' ? String(v) : (v as unknown))));
        // The page: the line in the address bar shows what the root link shows.
        const chain = app!.chain;
        const shown = async (hash: string): Promise<string> => {
            app!.stop();
            document.body.replaceChildren();
            history.replaceState(null, '', '/' + hash);
            app = boot(chain, { stay: true });
            await flush(20);
            return [...app.root.querySelectorAll('section.screen')].map(s => s.className).join('|') + '\n' + (app.root.querySelector('h1')?.textContent ?? '');
        };
        // The posted link dressed as a rescue line is still the posted link: no gift is looked for under it.
        const posted = b.guarded!.posted;
        const dressed = RESCUE_PREFIX + posted.slice(posted.indexOf('#') + 1);
        // The recovery tool asks for the rescue line in its place.
        expect((await findGifts(dressed)).kind).toBe('posted');
        expect((await findGifts(posted)).kind).toBe('posted');
        const root = await shown(frag);
        expect(root).toContain('screen-package');
        expect(root).not.toContain(t('pkg.newer.title'));
        expect(await shown('#' + line)).toBe(root);
        // With guarded links on, the page opens the posted link as its receivers see it (`guardReceiver.ts`): a gift's
        // screen that asks the guard, and no gift derived from the posted secret.
        for (const hash of ['#' + dressed, posted.slice(posted.indexOf('#'))]) {
            const seen = await shown(hash);
            expect(seen).toContain('screen-package');
            expect(seen).not.toContain(t('pkg.newer.title'));
        }
        // Switched off, it is a link a newer page made, however it is dressed.
        setGuardedLinksForTests(false);
        expect(await shown('#' + dressed)).toContain(t('pkg.newer.title'));
        expect(await shown(posted.slice(posted.indexOf('#')))).toContain(t('pkg.newer.title'));
        setGuardedLinksForTests(true);
    }, 40_000);
});

describe('the guard client', () => {
    it('folds what comes back into a small answer: taken, refused with its word, busy, not reached, or not understood', async () => {
        const body = '{}';
        expect(await guardNew(async () => ({ ok: true }), body, [])).toMatchObject({ ok: true });
        expect(await guardNew(async () => ({ refused: 'exists' }), body, [])).toEqual({ ok: false, why: 'refused', reason: 'exists' });
        expect(await guardNew(async () => ({ refused: 'busy' }), body, [])).toMatchObject({ ok: false, why: 'busy' });
        expect(await guardNew(async () => ({ refused: 'full', until: 1700000000 }), body, [])).toEqual({ ok: false, why: 'refused', reason: 'full', until: 1700000000 });
        // Something answered, in words this page does not know: not the same as no answer.
        expect(await guardNew(async () => ({ refused: 'made-up' }), body, [])).toEqual({ ok: false, why: 'strange' });
        expect(await guardNew(async () => 'nonsense', body, [])).toEqual({ ok: false, why: 'strange' });
        expect(await guardNew(async () => ({}), body, [])).toEqual({ ok: false, why: 'strange' });
        expect(
            await guardNew(async () => {
                throw new Error('down');
            }, body, []),
        ).toEqual({ ok: false, why: 'unreachable' });
        const sent: string[] = [];
        const road = async (op: string, text: string): Promise<unknown> => (sent.push(op + ' ' + text), { ok: true });
        await guardFunded(road, { lid: 'L', giverProof: 'P', txids: ['aa'] });
        await guardDrop(road, { lid: 'L', giverProof: 'P' });
        expect(sent).toEqual(['funded {"lid":"L","giverProof":"P","txids":["aa"]}', 'drop {"lid":"L","giverProof":"P"}']);
    });

    it('the numbers the page repeats from the guard are the guard\'s own', () => {
        expect(GUARD_KEEP_DAYS * 86400).toBe(KEEP_SEC);
        expect(SERVER_KEEP_SEC).toBe(KEEP_SEC);
        expect(SERVER_TXIDS_MAX).toBe(TXIDS_MAX);
    });
});

describe('what is shipped', () => {
    /** Every file reached from `entry` by an import, static or dynamic, inside the project. */
    function graph(entry: string): Set<string> {
        const seen = new Set<string>();
        const todo = [entry];
        while (todo.length > 0) {
            const f = todo.pop()!;
            if (seen.has(f)) continue;
            seen.add(f);
            const src = readFileSync(f, 'utf8');
            for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]/g)) {
                const base = resolve(dirname(f), m[1]!);
                const hit = [base, base + '.ts', join(base, 'index.ts')].find(p => existsSync(p) && p.endsWith('.ts'));
                if (hit) todo.push(hit);
            }
        }
        return seen;
    }
    const cwd = process.cwd();

    it('the page and the recovery tool reach neither the dev guard nor the guard\'s own code', () => {
        for (const entry of ['src/main.ts', 'src/recover/main.ts'].map(p => join(cwd, p)).filter(existsSync)) {
            const g = graph(entry);
            expect(g.size).toBeGreaterThan(20);
            for (const f of g) {
                expect(f.startsWith(join(cwd, 'dev')), f).toBe(false);
                expect(f.startsWith(join(cwd, 'server')), f).toBe(false);
                expect(/testkit|\.test\.ts$/.test(f), f).toBe(false);
            }
        }
        expect(graph(join(cwd, 'src/main.ts')).has(join(cwd, 'src/ui/guardGiver.ts'))).toBe(true);
        // The dev guard answers only while Vite serves: it is not part of a build.
        const dev = readFileSync(join(cwd, 'dev/guard.ts'), 'utf8');
        expect(dev).toContain("apply: 'serve'");
    });

    it('the giver\'s guard code is reached only by imports that wait: never loaded with the page of someone who opens a gift', () => {
        const files = [...graph(join(cwd, 'src/main.ts'))];
        for (const f of files) {
            const src = readFileSync(f, 'utf8').replace(/import\s+type\s[^;]+;/g, '');
            if (/guardGiver\.ts$|guardPanel\.ts$|guardPrefs\.ts$|bigGiver\.ts$|bigSent\.ts$/.test(f)) continue;
            expect(/from\s+['"][^'"]*\/(guard(Giver|Panel|Prefs)|big(Giver|Sent))['"]/.test(src), f).toBe(false);
            if (!/app\.ts$/.test(f)) continue;
            expect(/from\s+['"]\.\/guardClient['"]/.test(src), f).toBe(false);
        }
        // What every page may load of the guard is the asking alone: nothing only a giver sends.
        const client = readFileSync(join(cwd, 'src/ui/guardClient.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
        expect(/giverProof|guardNew|guardFunded|guardDrop|txids/.test(client)).toBe(false);
        expect(readFileSync(join(cwd, 'src/ui/guardGiver.ts'), 'utf8')).not.toMatch(/ForTests/);
    });
});

describe('the server takes a guarded link only once its gifts are paid', () => {
    const FEE = 1_000_000n;
    const tx = (i: number): string => i.toString(16).padStart(2, '0').repeat(32);
    const idle = (): Promise<void> => new Promise(r => setTimeout(r, 30));

    it('the create step only asks the quote; a fee it names is in the total, said in one line, with what a closed tab costs', async () => {
        await guarded(2);
        app!.guard.force = { quote: { fee: Number(FEE), full: false } };
        await made();
        app!.guard.force = null;
        const b = getBatch()!;
        expect(app!.guard.calls.map(c => c.op)).toEqual(['quote']);
        // The end a new link starts with is shown to the guard with the quote: one that does not know it says no now.
        expect(JSON.parse(app!.guard.calls[0]!.body)).toEqual({ count: 2, rule: b.guarded!.rule });
        expect(b.guarded!.fee).toBe(FEE);
        expect($('.guard-fee-line').textContent).toBe(t('guard.fee.line', { fee: '10,000' }));
        expect($('.guard-fee-lost').textContent).toBe(t('guard.fee.lost'));
        expect($('.guard-after').textContent).toBe(t('guard.posted.after'));
        const gifts = b.gifts.reduce((a, g) => a + g.sats, 0n);
        expect($('.screen-batch').textContent).toContain(formatXec(gifts + FEE, 'en'));
    }, 40_000);

    it('no fee due: no fee line and no line about it; a server with no room is told as busy, before anything is paid', async () => {
        await guarded(2);
        await made();
        expect(getBatch()!.guarded!.fee).toBe(0n);
        expect(app!.root.querySelector('.guard-fee-line')).toBeNull();
        expect(app!.root.querySelector('.guard-fee-lost')).toBeNull();
        app!.stop();
        clearBatch();
        resetCreate();
        document.body.replaceChildren();
        await guarded(2);
        app!.guard.force = { quote: { fee: 0, full: true } };
        await failed();
        expect($('.guard-fail [role=alert]').textContent).toBe(t('guard.fail.busy'));
        expect(app!.root.querySelector('.guard-plain')).not.toBeNull();
        expect(getBatch()).toBeNull();
        // A fee above what this page ever asks is an answer it does not understand.
        back();
        app!.guard.force = { quote: { fee: Number(FEE_MOST_SATS) + 1, full: false } };
        await failed();
        expect($('.guard-fail [role=alert]').textContent).toBe(t('guard.fail.strange'));
    }, 60_000);

    it('paid: the link is given with its payment, the cards are plain until the server took it, and then say its rule', async () => {
        stubClipboard();
        await guarded(2);
        await made();
        const b = getBatch()!;
        buttonByText($('.screen-created'), t('guard.rescue.copy')).click();
        await flush();
        app!.guard.force = { refused: 'unfunded' };
        fundAll();
        await until(() => !$('.guard-new-fail').hidden);
        expect($('.guard-new-fail [role=alert]').textContent).toBe(t('guard.new.unfunded'));
        expect($('.guard-new-fail').textContent).toContain(t('guard.new.safe'));
        expect($('.guard-posted-wrap').hidden).toBe(true);
        expect($<HTMLTextAreaElement>('.guard-posted').value).toBe('');
        const cards = loadSent();
        expect(cards).toHaveLength(2);
        expect(cards.every(c => c.rule === undefined && c.until === undefined)).toBe(true);
        // Try again: taken this time.
        app!.guard.force = null;
        buttonByText($('.guard-new-fail'), t('common.retry')).click();
        await until(() => !$('.guard-posted-wrap').hidden);
        const sent = JSON.parse(app!.guard.calls.filter(c => c.op === 'new').at(-1)!.body) as { lid: string; txids: string[] };
        expect(sent).toMatchObject({ lid: b.guarded!.lid, txids: ['ab'.repeat(32)] });
        expect(b.guarded!.registered).toBe(true);
        const after = loadSent();
        expect(after.every(c => c.rule !== undefined && c.until === b.guarded!.forgetAt)).toBe(true);
        expect(stored()).not.toContain(b.guarded!.lid);
    }, 40_000);

    it('not taken after payment: the plain link of the same gifts, the record at the server asked to go', async () => {
        stubClipboard();
        await guarded(2);
        await made();
        const b = getBatch()!;
        buttonByText($('.screen-created'), t('guard.rescue.copy')).click();
        await flush();
        app!.guard.force = { refused: 'full' };
        fundAll();
        await until(() => !$('.guard-new-fail').hidden);
        expect($('.guard-new-fail [role=alert]').textContent).toBe(t('guard.new.full'));
        // No link on show: the line says it comes once the server takes the link, and Try again is the solid button.
        expect($('.step--send .batch-next').textContent).toBe(t('guard.next.wait'));
        expect($('.guard-new-fail .guard-retry').classList.contains('btn-primary')).toBe(true);
        // No way to take everything back for a link of a hundred or fewer: its plain link is that.
        expect(app!.root.querySelector('.guard-takeback')).toBeNull();
        app!.guard.force = null;
        buttonByText($('.guard-new-fail'), t('guard.fail.plain')).click();
        await until(() => app!.guard.calls.some(c => c.op === 'drop'));
        await until(() => app!.root.querySelector('.guard-rescue') === null);
        const plain = getBatch()!;
        expect(plain.guarded).toBeUndefined();
        expect(plain.link).toBe(b.link);
        expect(plain.wasGuarded).toBe(true);
        // The rescue line saved in step 1 is that same link now: said where the link is sent from.
        expect(app!.root.querySelector('.guard-plain-saved')!.textContent).toBe(t('guard.plain.saved'));
        expect((JSON.parse(app!.guard.calls.find(c => c.op === 'drop')!.body) as { lid: string }).lid).toBe(b.guarded!.lid);
    }, 40_000);

    /** The step by itself, before the server took the link, with a road of the test's own. */
    async function before(answers: unknown[], o: { chain?: unknown; waits?: readonly number[] } = {}) {
        await guarded(2);
        await made();
        const b = getBatch()!;
        const sent: { op: string; txids: string[] }[] = [];
        const send: GuardSend = async (op, body) => {
            sent.push({ op, txids: (JSON.parse(body) as { txids?: string[] }).txids ?? [] });
            const a = answers.length > 1 ? answers.shift() : answers[0];
            if (a === 'throw') throw new Error('down');
            return a;
        };
        let taken = 0;
        const s = b.guarded!.kit.postedStep({ batch: b, gifts: ['one', 'two'], send, waits: o.waits ?? [0, 0], chain: o.chain as never, feeEveryMs: 5, registered: () => taken++ });
        const [telling, feeBox, refused, , link] = s.el as HTMLElement[];
        return { b, s, sent, telling: telling!, refused: refused!, feeBox: feeBox!, link: link!, taken: () => taken };
    }

    it('not final yet: waited for by itself, said as the network confirming, then taken; later payments are told as before', async () => {
        let said = '';
        const x = await before([{ refused: 'busy' }, { ok: true }, { ok: true }], { waits: [40] });
        x.s.sync({ ready: true, txids: [tx(1)], rounds: 0 });
        await idle();
        said = x.telling.textContent ?? '';
        expect(said).toBe(t('guard.posted.confirming'));
        await until(() => x.s.shown());
        expect(x.taken()).toBe(1);
        expect(x.sent.map(s => s.op)).toEqual(['new', 'new']);
        x.s.sync({ ready: true, txids: [tx(1), tx(2)], rounds: 1 });
        await until(() => x.sent.length === 3);
        expect(x.sent[2]).toEqual({ op: 'funded', txids: [tx(1), tx(2)] });
        x.s.stop();
    }, 40_000);

    it('a fee asked after payment: its own request, found on the chain, named first with the gifts\' payment', async () => {
        const feeTx = tx(9);
        const project = `76a914${[...parseEcashAddress(PROJECT_ADDRESS)!.hash].map(v => v.toString(16).padStart(2, '0')).join('')}88ac`;
        let paidFee = false;
        const chain = {
            read: async () => ({ coins: paidFee ? [{ txid: feeTx, outIdx: 1, sats: 546n, token: false }] : [] }),
            detail: async (id: string) => (id === feeTx ? { txid: feeTx, inputs: [], outputs: [{ sats: FEE, script: project }, { sats: 546n, script: '' }] } : null),
        };
        const x = await before([{ refused: 'fee', fee: Number(FEE) }, { ok: true }], { chain });
        x.s.sync({ ready: true, txids: [tx(1)], rounds: 0 });
        await until(() => !x.feeBox.hidden);
        expect(x.feeBox.textContent).toContain(t('guard.fee.asked', { fee: '10,000' }));
        expect(x.feeBox.textContent).toContain(t('guard.fee.waiting'));
        expect(x.feeBox.textContent).toContain(t('guard.fee.lost'));
        // The same ways to pay as the gifts had: the web wallet, the app, and a QR.
        for (const k of ['created.fund.web', 'created.fund.app', 'created.fund.qr'] as const) expect(buttonByText(x.feeBox, t(k))).toBeTruthy();
        // The ways out stand under it, with no refusal said.
        expect(x.refused.hidden).toBe(false);
        expect(x.refused.querySelector<HTMLElement>('[role=alert]')!.hidden).toBe(true);
        expect(x.refused.querySelector('.guard-retry')!.classList.contains('btn-secondary')).toBe(true);
        expect(x.refused.querySelector('.guard-retry')!.classList.contains('btn-primary')).toBe(false);
        expect(x.link.hidden).toBe(true);
        paidFee = true;
        await until(() => x.s.shown());
        expect(x.sent.map(s => s.txids)).toEqual([[tx(1)], [feeTx, tx(1)]]);
        expect(x.b.guarded!.feeTx).toBe(feeTx);
        expect(x.feeBox.hidden).toBe(true);
        expect(x.refused.hidden).toBe(true);
        x.s.stop();
    }, 40_000);

    it('a fee asked after payment can be left: trying again asks without the fee, and a second press of a wallet asks first', async () => {
        const chain = { read: async () => ({ coins: [] }), detail: async () => null };
        const x = await before([{ refused: 'fee', fee: Number(FEE) }, { ok: true }], { chain });
        x.s.sync({ ready: true, txids: [tx(1)], rounds: 0 });
        await until(() => !x.feeBox.hidden);
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const web = buttonByText(x.feeBox, t('created.fund.web'));
        web.click();
        expect(open).toHaveBeenCalledTimes(1);
        web.click();
        expect(open).toHaveBeenCalledTimes(1);
        expect(x.feeBox.querySelector<HTMLElement>('.guard-fee-again')!.hidden).toBe(false);
        open.mockRestore();
        buttonByText(x.refused, t('common.retry')).click();
        await until(() => x.s.shown());
        expect(x.sent.map(s => s.txids)).toEqual([[tx(1)], [tx(1)]]);
        expect(x.feeBox.hidden).toBe(true);
        x.s.stop();
    }, 40_000);

    it('a paid link the server answers busy is tried again a while longer, said as the network confirming', async () => {
        const x = await before([...Array.from({ length: 6 }, () => ({ refused: 'busy' })), { ok: true }], { waits: [0, 0] });
        x.s.sync({ ready: true, txids: [tx(1)], rounds: 0 });
        await until(() => x.s.shown());
        expect(x.sent.filter(s => s.op === 'new')).toHaveLength(7);
        x.s.stop();
    }, 40_000);

    it('the fee this page asks at the most is the server\'s; a fee refusal names its amount, or is not understood', async () => {
        // 1,000,000 XEC: the most the server takes a fee setting as (`FEE_MOST_XEC` in its settings, held there to the same figure).
        expect(FEE_MOST_SATS).toBe(100_000_000n);
        expect(await guardNew(async () => ({ refused: 'fee', fee: 5000 }), '{}', [])).toEqual({ ok: false, why: 'refused', reason: 'fee', fee: 5000 });
        expect(await guardNew(async () => ({ refused: 'fee' }), '{}', [])).toEqual({ ok: false, why: 'strange' });
        expect(await guardNew(async () => ({ refused: 'far' }), '{}', [])).toEqual({ ok: false, why: 'refused', reason: 'far' });
        expect(await guardNew(async () => ({ refused: 'fee', fee: 1.5 }), '{}', [])).toEqual({ ok: false, why: 'strange' });
        // The payments go in the body, after what the page wrote.
        let body = '';
        await guardNew(async (_op, b) => ((body = b), { ok: true }), JSON.stringify({ lid: 'x' }), [tx(1)]);
        expect(JSON.parse(body)).toEqual({ lid: 'x', txids: [tx(1)] });
    });
});

describe('an end for the hand-out ("hand out until")', () => {
    const row = (): HTMLElement => menu('f-guard-end').closest('.guard-row') as HTMLElement;
    const says = (): HTMLElement => $('#f-guard-end-says');
    const field = (): HTMLElement => box('f-guard-end-at').closest('.stack') as HTMLElement;
    /** A minute a month ahead: the set time. */
    const AT = (): number => Math.floor(Date.now() / 1000 / 60) * 60 + 30 * 86400;
    const send = async (): Promise<NewBody['rule']> => {
        app!.guard.force = { refused: 'busy' };
        await failed();
        const r = news().at(-1)!.rule;
        back();
        return r;
    };

    it('is the first row of the rules page, offered with "now" and "at", never with rounds; rounds send none', async () => {
        await guarded(6);
        // The first row of the page's card, right under what the page says of the kind of hand-out.
        expect(row().previousElementSibling).toBeNull();
        expect(row().parentElement!.previousElementSibling).toBe($('.guard-rules-kind'));
        expect(row().hidden).toBe(false);
        pick('f-guard-when', 'at');
        type(box('f-guard-at'), whenValue(AT()));
        expect(row().hidden).toBe(false);
        expect((await send()).end).toBe(AT() + 3 * 86400);
        // Rounds: the row goes, its fold point too, and the rule has no end; the link can be made.
        pick('f-guard-when', 'drip');
        type(box('f-guard-k'), '2');
        expect(row().hidden).toBe(true);
        expect(all<HTMLElement>('.guard-how dt').find(d => d.textContent === t('guard.end.label'))!.hidden).toBe(true);
        expect(createBtn().disabled).toBe(false);
        const drip = await send();
        expect(drip.when.kind).toBe('drip');
        expect('end' in drip).toBe(false);
        // One round for every gift is a set time, but still chosen as rounds: no end either.
        type(box('f-guard-k'), '6');
        const one = await send();
        expect(one.when.kind).toBe('at');
        expect('end' in one).toBe(false);
    }, 90_000);

    it('"no end" sends no field: the rule is spelled as it always was', async () => {
        await guarded(3);
        pick('f-guard-end', 'none');
        expect(says().hidden).toBe(true);
        expect(field().hidden).toBe(true);
        expect(await send()).toEqual({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all' });
        expect(madeBodies().at(-1)).not.toContain('"end"');
        // Nothing new for an older guard: the quote goes without the rule.
        expect('rule' in JSON.parse(app!.guard.calls.filter(c => c.op === 'quote').at(-1)!.body)).toBe(false);
    }, 40_000);

    it('a length counts from the set time, and moves with it', async () => {
        await guarded(3);
        pick('f-guard-when', 'at');
        const at = AT();
        type(box('f-guard-at'), whenValue(at));
        for (const [v, sec] of [['1h', 3600], ['3h', 3 * 3600], ['1d', 86400], ['3d', 3 * 86400], ['7d', 7 * 86400]] as const) {
            pick('f-guard-end', v);
            expect(says().textContent, v).toBe(t('guard.end.hint.at', { time: fmtEnd(at + sec) }));
            expect((await send()).end, v).toBe(at + sec);
        }
        type(box('f-guard-at'), whenValue(at + 3600));
        expect((await send()).end).toBe(at + 3600 + 7 * 86400);
    }, 90_000);

    it('with "now", from this device\'s clock, rounded up to a whole minute, said as "about", and said again each minute', async () => {
        await guarded(3);
        pick('f-guard-end', 'none');
        const now = holdClock();
        try {
            vi.setSystemTime(now * 1000 + 15_000);
            pick('f-guard-end', '1h');
            expect(says().textContent).toBe(t('guard.end.hint.now', { time: fmtEnd(now + 60 + 3600) }));
            vi.advanceTimersByTime(60_000);
            expect(says().textContent).toBe(t('guard.end.hint.now', { time: fmtEnd(now + 120 + 3600) }));
        } finally {
            vi.useRealTimers();
        }
        const end = (await send()).end!;
        expect(end % 60).toBe(0);
        expect(Math.abs(end - (Date.now() / 1000 + 3600))).toBeLessThanOrEqual(60);
    }, 40_000);

    it('a date and time: a field that starts a day after the start, with the moment under it, held to the least and the most', async () => {
        await guarded(3);
        pick('f-guard-when', 'at');
        const at = AT();
        type(box('f-guard-at'), whenValue(at));
        pick('f-guard-end', 'pick');
        expect(field().hidden).toBe(false);
        expect(field().querySelector('label')!.textContent).toBe(t('guard.end.at'));
        // A day after the start, on the next five minutes.
        const pre = Math.ceil((at + 86400) / 300) * 300;
        expect(box('f-guard-end-at').value).toBe(whenValue(pre));
        expect($('#f-guard-end-at-msg').textContent).toBe(fmtWhen(pre));
        expect(says().textContent).toBe(t('guard.end.hint.at', { time: fmtEnd(pre) }));
        expect((await send()).end).toBe(pre);
        const need = t('guard.need.end', { min: fmtSpan(3600), days: 60 });
        for (const bad of [at + 3540, at, at - 3600, at + 60 * 86400 + 60]) {
            type(box('f-guard-end-at'), whenValue(bad));
            expect($('#f-guard-end-at-msg').textContent, String(bad - at)).toBe(need);
            expect($('#f-guard-end-at-msg').classList.contains('field-msg--bad')).toBe(true);
            expect(says().hidden).toBe(true);
            expect(createBtn().disabled).toBe(true);
        }
        for (const good of [at + 3600, at + 60 * 86400]) {
            type(box('f-guard-end-at'), whenValue(good));
            expect(createBtn().disabled).toBe(false);
            expect((await send()).end).toBe(good);
        }
        // With "now", a date and time counts from this device's clock, and is said without "about".
        pick('f-guard-when', 'now');
        const soon = Math.ceil(Date.now() / 1000 / 60) * 60 + 2 * 86400;
        type(box('f-guard-end-at'), whenValue(soon));
        expect(says().textContent).toBe(t('guard.end.hint.at', { time: fmtEnd(soon) }));
        type(box('f-guard-end-at'), whenValue(Math.ceil(Date.now() / 1000 / 60) * 60 + 1800));
        expect(createBtn().disabled).toBe(true);
    }, 90_000);

    it('is never kept: the next gift starts at three days again', async () => {
        await guarded(3);
        pick('f-guard-end', 'none');
        pick('f-guard-board', 'given');
        expect(loadGuardPrefs()).not.toHaveProperty('end');
        expect(stored()).not.toContain('"end"');
        app!.stop();
        app = null;
        resetCreate();
        await guarded(3);
        expect(menu('f-guard-end').value).toBe('3d');
        expect(draft.guard.end).toBe('3d');
    }, 40_000);

    it('the read-back says it, with when only the rescue line opens what is left and the day the guard forgets the link', async () => {
        await guarded(3);
        pick('f-guard-when', 'at');
        const at = AT();
        type(box('f-guard-at'), whenValue(at));
        submit();
        const end = at + 3 * 86400;
        expect(all('.confirm-rule').map(p => p.textContent)).toContain(t('guard.rule.end', { time: fmtEnd(end) }));
        const rule = readRule({ v: 1, when: { kind: 'at', t: at }, windowSec: 0, perNet: 3, password: false, end })!;
        expect(all('.confirm-step .warning').map(p => p.textContent)).toContain(honestWords(rule, fmtDay(end + HOLD_SEC + KEEP_ENDED_SEC)));
        expect(honestWords(rule, 'D')).toBe(t('guard.honest.end', { time: fmtEnd(end), date: 'D' }));
        expect(honestWords({ ...rule, perNet: 3, seat: 'any' }, 'D')).toBe(t('guard.honest.end.any', { time: fmtEnd(end), date: 'D' }));
    }, 40_000);

    it('near its end before the gifts are paid, the funding step says not to pay for this link', async () => {
        await guarded(3);
        pick('f-guard-end', '1h');
        await made();
        await flush();
        expect($('.guard-end-near').hidden).toBe(true);
        const end = getBatch()!.guarded!.rule.end!;
        const real = Date.now;
        try {
            Date.now = () => (end - 1799) * 1000;
            setLang('de');
            setLang('en');
            await flush();
            expect($('.guard-end-near').hidden).toBe(false);
            expect($('.guard-end-near').textContent).toBe(t('guard.end.near', { time: fmtEnd(end) }));
            Date.now = () => (end - 1800) * 1000;
            setLang('de');
            setLang('en');
            await flush();
            expect($('.guard-end-near').hidden).toBe(true);
        } finally {
            Date.now = real;
        }
    }, 40_000);

    it('the fold says how long the server keeps a link with an end, and without one', async () => {
        await guarded(3);
        const keep = (): string => all('.guard-how dd')[all('.guard-how dt').map(d => d.textContent).indexOf(t('guard.how.rescue.t'))]!.textContent!;
        expect(keep()).toBe(t('guard.how.rescue.end', { days: 7 }));
        pick('f-guard-end', 'none');
        expect(keep()).toBe(t('guard.how.rescue', { days: 400 }));
        pick('f-guard-end', '1d');
        pick('f-guard-when', 'drip');
        expect(keep()).toBe(t('guard.how.rescue', { days: 400 }));
    }, 40_000);

    it('the fold says what an end does, and that a new link starts with three days', async () => {
        await guarded(3);
        const titles = all('.guard-how dt').map(d => d.textContent);
        const at = titles.indexOf(t('guard.end.label'));
        expect(at).toBe(titles.indexOf(t('guard.when.label')) + 1);
        expect(all('.guard-how dd')[at]!.textContent).toBe(t('guard.how.end', { len: fmtSpan(3 * 86400), days: 7 }));
    }, 40_000);

    it('in words: the short rule says it right after when, the link to post says it is past', () => {
        const at = 1_900_000_020;
        const rule: Rule = { v: 1, when: { kind: 'at', t: at }, windowSec: 0, perNet: 2, password: false, end: at + 3600 };
        expect(ruleShort(rule, ' · ', true)).toBe([t('guard.short.at', { time: fmtWhen(at) }), t('guard.short.end', { time: fmtEnd(at + 3600) }), t('guard.short.pernet', { n: 2 }), t('guard.short.nopw')].join(' · '));
        const { end: _e, ...plain } = rule;
        expect(ruleShort(plain, ' · ', true)).not.toContain(t('guard.short.end', { time: fmtEnd(at + 3600) }));
        expect(ruleWords(rule)).toContain(t('guard.rule.end', { time: fmtEnd(at + 3600) }));
        expect(lateSays(rule, (at + 3599) * 1000, 2)).toBe(t('guard.posted.at'));
        // From the end until two holds after it: when to take back, as "Gifts sent" says; then that it has passed.
        const wait = t('sent.all.ended.wait', { time: fmtEnd(at + 3600), until: fmtEnd(at + 3600 + 2 * HOLD_SEC) });
        expect(lateSays(rule, (at + 3600) * 1000, 2)).toBe(wait);
        expect(lateSays(rule, (at + 3600 + 2 * HOLD_SEC) * 1000 - 1, 2)).toBe(wait);
        expect(lateSays(rule, (at + 3600 + 2 * HOLD_SEC) * 1000, 2)).toBe(t('guard.posted.end'));
        expect(lateSays({ ...rule, holdSec: 60, end: at + 3600 }, (at + 3720) * 1000, 2)).toBe(t('guard.posted.end'));
        expect(lateSays({ ...rule, when: { kind: 'now' }, end: at }, at * 1000, 2)).toBe(t('sent.all.ended.wait', { time: fmtEnd(at), until: fmtEnd(at + 2 * HOLD_SEC) }));
        expect(lateSays({ ...rule, when: { kind: 'now' }, end: at }, at * 1000 - 1, 2)).toBe('');
        // "Stop" after the rounds: the same two steps, with the stop said in full.
        const stop: Rule = { v: 1, when: { kind: 'drip', t: at, k: 2, everySec: 600 }, windowSec: 0, perNet: 2, password: false, after: 'stop' };
        const from = freeFrom({ t: at, k: 2, everySec: 600 }, 4);
        expect(lateSays(stop, (from - 1) * 1000, 4)).toBe(t('guard.posted.drip'));
        expect(lateSays(stop, from * 1000, 4)).toBe(t('sent.all.stopped.wait', { time: fmtWhen(from), until: fmtWhen(from + 2 * HOLD_SEC) }));
        expect(lateSays(stop, (from + 2 * HOLD_SEC) * 1000, 4)).toBe(t('guard.posted.stop'));
    });
});

describe('one source for the rule, and the way to a missing field', () => {
    // A whole minute, as a lock time is.
    const at = Math.floor(Date.now() / 60_000) * 60 + 86400;
    it('the read-back is the rule part by part: each line is one of its facts, in the same order, with the rule\'s own values', () => {
        const drip = readRule({ v: 1, when: { kind: 'drip', t: at, k: 3, everySec: 600 }, windowSec: 30, perNet: 4, password: true, board: 'all', holdSec: 1800, each: 'round', after: 'stop', seat: 'any' })!;
        const facts = ruleFacts(drip);
        expect(facts.map(f => f.key)).toEqual(['when', 'window', 'pernet', 'seat', 'after', 'hold', 'pw', 'board']);
        expect(facts).toContainEqual({ key: 'pernet', n: 4, each: true, seat: true });
        expect(facts).toContainEqual({ key: 'hold', sec: 1800 });
        expect(facts).toContainEqual({ key: 'after', after: 'stop', everySec: 600 });
        expect(ruleWords(drip)).toEqual(facts.map(factWords));
        // Said word for word, in the read-back's order.
        expect(ruleWords(drip)).toEqual([
            t('guard.rule.drip', { k: 3, every: fmtSpan(600), time: fmtWhen(at) }),
            t('guard.rule.window', { len: fmtDraw(30) }),
            t('guard.rule.pernet.each.any', { n: 4 }),
            t('guard.rule.seat.any'),
            t('guard.rule.stop', { every: fmtSpan(600) }),
            t('guard.rule.hold', { len: fmtSpan(1800) }),
            t('guard.rule.pw'),
            t('guard.rule.board.all'),
        ]);
        // Without rounds: an end, no draw where it is 0, the usual hold said as it is.
        const now = readRule({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, end: at + 3600 })!;
        expect(ruleFacts(now)).toEqual([{ key: 'when', when: { kind: 'now' } }, { key: 'pernet', n: 3, each: false, seat: false }, { key: 'end', at: at + 3600 }, { key: 'hold', sec: HOLD_SEC }]);
        expect(ruleWords(now)).toEqual([t('guard.rule.now'), t('guard.rule.pernet', { n: 3 }), t('guard.rule.end', { time: fmtEnd(at + 3600) }), t('guard.rule.hold', { len: fmtSpan(HOLD_SEC) })]);
    });

    it('the reason under Create that points into the rules page opens the page at that field: the caret, without a scroll of its own', async () => {
        await guarded(3);
        type(box('f-guard-pernet'), '');
        const why = $<HTMLButtonElement>('#f-why');
        expect(why.hidden).toBe(false);
        expect(why.textContent).toContain(t('guard.need.pernet', { max: 100 }));
        const shows: EventTarget[] = [];
        const on = (e: Event): number => shows.push(e.target!);
        document.addEventListener('cap:show', on);
        const focus = vi.spyOn(HTMLElement.prototype, 'focus');
        why.click();
        document.removeEventListener('cap:show', on);
        // The page is opened by the panel itself: no field asks the capsule to scroll to where it stood on the create step.
        expect(shows).toEqual([]);
        expect($('#f-guard-rules').hidden).toBe(false);
        expect(document.activeElement).toBe(box('f-guard-pernet'));
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
        focus.mockRestore();
    });

    it('a password remembered but not typed: the reason under Create takes the caret to the first box, then to the second', async () => {
        saveGuardPrefs({ pwOn: true });
        await guarded(3);
        const why = $<HTMLButtonElement>('#f-why');
        expect(why.textContent).toContain(t('guard.need.pw', { min: 6 }));
        why.click();
        expect(document.activeElement).toBe(box('f-guard-pw'));
        type(box('f-guard-pw'), 'Open Sesame');
        expect(why.textContent).toContain(t('guard.need.pw2'));
        why.click();
        expect(document.activeElement).toBe(box('f-guard-pw2'));
    });

    it('the tests choose a menu\'s answer and an answer side by side alike', async () => {
        await guarded(6);
        pick('f-guard-when', 'drip');
        type(box('f-guard-k'), '2');
        expect(picked('f-guard-when')).toBe('drip');
        expect(picked('f-guard-after')).toBe('stay');
        pick('f-guard-after', 'free');
        expect(picked('f-guard-after')).toBe('free');
        expect(() => pick('f-guard-after', 'none')).toThrow();
    });
});

describe('the fixed words of the create step, by kind of link', () => {
    it('the footer keeps the page\'s usual first line, and says a small server hands the gifts out only while the guarded link is chosen', async () => {
        const first = (): string => $('.footer p')!.textContent!;
        app = boot();
        await flush();
        expect(first()).toBe(t('app.footer.1'));
        const all = tables_forTest();
        expect(all.en['app.footer.1']).toBe('No account, and no server keeps your data.');
        expect(all.en['app.footer.1.guard']).toBe("No account needed. A small server on this site hands out this link's gifts.");
        app.stop();
        document.body.replaceChildren();
        await guarded(3);
        expect(first()).toBe(t('app.footer.1.guard'));
        mode('one').click();
        expect(first()).toBe(t('app.footer.1'));
        mode('guard').click();
        expect(first()).toBe(t('app.footer.1.guard'));
        // The page drawn again in another language keeps the guarded line, in that language.
        setLang('vi');
        await until(() => first() === all.vi['app.footer.1.guard']);
        setLang('en');
        await until(() => first() === t('app.footer.1.guard'));
        // Back to the shop: the usual line.
        history.replaceState(null, '', '/');
        window.dispatchEvent(new PopStateEvent('popstate'));
        await until(() => app!.root.querySelector('.screen-home') !== null);
        expect(first()).toBe(t('app.footer.1'));
    });

    it('"before you create" speaks of the rule and the rescue line while the guarded link is chosen, and of the link otherwise', async () => {
        await guarded(3);
        const items = (): string[] => all('.truths li').map(x => x.textContent!);
        expect(items()).toEqual([t('create.truth.1.guard'), t('create.truth.2.guard'), t('create.truth.3')]);
        mode('one').click();
        expect(items()).toEqual([t('create.truth.1'), t('create.truth.2'), t('create.truth.3')]);
        mode('guard').click();
        expect(items()[1]).toBe(t('create.truth.2.guard'));
        for (const [lang, table] of Object.entries(tables_forTest())) for (const k of ['create.truth.1.guard', 'create.truth.2.guard'] as const) expect(table[k].trim() !== '' && table[k] !== table['create.truth.2'], `${lang} ${k}`).toBe(true);
    });

    it('with rounds, the network\'s choice of "whole link | each round" has a name of its own; without, neither shows', async () => {
        await guarded(6);
        expect($('#f-guard-each-name').hidden).toBe(true);
        pick('f-guard-when', 'drip');
        type(box('f-guard-k'), '2');
        expect($('#f-guard-each-name').hidden).toBe(false);
        expect($('#f-guard-each-name').textContent).toBe(t('guard.each.label'));
        expect($('#f-guard-each').getAttribute('aria-labelledby')).toBe('f-guard-pernet-name f-guard-each-name');
        // Right above the two answers, inside the network's row.
        expect($('#f-guard-each-name').nextElementSibling).toBe($('#f-guard-each'));
        pick('f-guard-when', 'now');
        expect($('#f-guard-each-name').hidden).toBe(true);
    });

    it('"stop" after the rounds is said with the end\'s own name, in every language', () => {
        for (const [lang, table] of Object.entries(tables_forTest())) expect(table['guard.after.stop.hint'], lang).toContain(table['guard.end.label']);
    });

    it('a switch\'s reason stands on a line of its own under its name', () => {
        const css = readFileSync(resolve(dirname(new URL(import.meta.url).pathname), '../styles/theatre.css'), 'utf8');
        expect(css).toMatch(/^\.check-why \{[^}]*display: block;/m);
    });
});

describe('the panel\'s rows, easier to read', () => {
    it('what is left after the rounds: three answers one above another, each a whole line, and the arrow keys go down and up', async () => {
        await guarded(6);
        pick('f-guard-when', 'drip');
        type(box('f-guard-k'), '2');
        const group = $('#f-guard-after');
        expect(group.classList.contains('seg--stack')).toBe(true);
        const parts = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
        expect(parts.map(p => p.dataset.v)).toEqual(['stay', 'free', 'stop']);
        parts[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(picked('f-guard-after')).toBe('free');
        parts[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        expect(picked('f-guard-after')).toBe('stay');
        // Only this row stands so: the rows of two answers stay side by side.
        for (const id of ['f-guard-each', 'f-guard-seat']) expect($(`#${id}`).classList.contains('seg--stack'), id).toBe(false);
        const css = readFileSync(resolve(dirname(new URL(import.meta.url).pathname), '../styles/guardpanel.css'), 'utf8');
        expect(css).toMatch(/^\.seg--stack \{ flex-direction: column; \}/m);
        // The panel's own styles come with its piece, not with the page every receiver loads.
        expect(readFileSync(resolve(dirname(new URL(import.meta.url).pathname), 'guardPanel.ts'), 'utf8')).toContain("import '../styles/guardpanel.css';");
    });

    it('the time a gift is kept is named by what it is for, in every place that names it', async () => {
        await guarded(3);
        expect($('#f-guard-hold-name').textContent).toBe(t('guard.hold.label'));
        expect($('#f-guard-hold-hint').textContent).toBe(t('guard.hold.why'));
        const all = tables_forTest();
        expect(all.vi['guard.hold.label']).toBe('Thời gian để mang về ví');
        expect(all.en['guard.hold.label']).toBe('Time to take a gift home');
        // The fold names the time as the row does, in every language: no longer "kept for them".
        expect(all.en['guard.how.stop']).toContain('their time to take it home');
        expect(all.en['guard.how.end']).toContain('their time to take it home');
        // The Vietnamese no longer says "giữ quà" for it anywhere the giver reads about it.
        for (const k of ['guard.hold.label', 'guard.hold.why', 'guard.rule.hold', 'guard.short.hold', 'guard.how.stop', 'guard.how.end'] as const) expect(all.vi[k], k).not.toMatch(/giữ quà/i);
        // The hint keeps "may": the gift is handed on only if nobody else's is free.
        expect(all.vi['guard.hold.why']).toContain('có thể');
        expect(all.en['guard.hold.why']).toContain('may');
    });

    it('the network\'s row says, under what a network is, what a group on one wifi should do; the row keeps its name', async () => {
        await guarded(3);
        expect($('#f-guard-pernet-name').textContent).toBe(t('guard.pernet.label'));
        expect(tables_forTest().vi['guard.pernet.label']).toContain('mạng');
        expect($('#f-guard-pernet-hint .guard-row-hint-more').textContent).toBe(t('guard.pernet.group'));
        expect(tables_forTest().vi['guard.pernet.group']).toBe('Cả nhóm ngồi chung một wifi? Đặt số cao hơn.');
        expect(box('f-guard-pernet').getAttribute('aria-describedby')).toContain('f-guard-pernet-hint');
        // From 380 px up the hint runs the whole width under the name and the stepper, not in a column beside it.
        expect($('#f-guard-pernet-hint').parentElement!.classList.contains('guard-row--hint-wide')).toBe(true);
        const css = readFileSync(resolve(dirname(new URL(import.meta.url).pathname), '../styles/guardpanel.css'), 'utf8');
        const wide = css.slice(css.indexOf('@media (min-width: 380px)'));
        expect(wide).toContain('.guard-row--hint-wide > .guard-row-ctl { grid-row: 1; }');
        expect(wide).toContain('.guard-row--hint-wide > .guard-row-hint { grid-column: 1 / -1;');
    });

    it('a password is "no | yes", two answers side by side, named by the row; a tap on "yes" opens the boxes in place and leaves the focus on it', async () => {
        await guarded(3);
        const group = $('#f-guard-pw-on');
        expect(group.getAttribute('role')).toBe('radiogroup');
        expect(group.getAttribute('aria-labelledby')).toBe('f-guard-pw-name');
        expect($('#f-guard-pw-name').textContent).toBe(t('guard.pw.label'));
        expect([...group.querySelectorAll('[role="radio"]')].map(x => x.textContent)).toEqual([t('guard.pw.no'), t('guard.pw.yes')]);
        expect(picked('f-guard-pw-on')).toBe('no');
        const more = box('f-guard-pw').closest<HTMLElement>('.guard-row-more')!;
        expect(more.hidden).toBe(true);
        const yes = group.querySelector<HTMLButtonElement>('[data-v="yes"]')!;
        expect(yes.getAttribute('aria-controls')).toBe(more.id);
        yes.focus();
        const shows: EventTarget[] = [];
        const on = (e: Event): number => shows.push(e.target!);
        document.addEventListener('cap:show', on);
        // A tap (a click that counts one press), with the boxes inside what the capsule shows: nothing moves.
        yes.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        expect(picked('f-guard-pw-on')).toBe('yes');
        expect(more.hidden).toBe(false);
        expect(shows).toEqual([]);
        expect(document.activeElement).toBe(yes);
        // A screen reader hears that the boxes are open, the focus staying where it is.
        expect($('#f-guard-pw-on-says').textContent).toBe(t('guard.pw.open'));
        expect($('#f-guard-pw-on-says').getAttribute('aria-live')).toBe('polite');
        // Arrow keys go round the two and keep the focus on the answers; "no" empties the boxes and the line.
        type(box('f-guard-pw'), 'Open Sesame');
        yes.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        expect(picked('f-guard-pw-on')).toBe('no');
        expect(document.activeElement).toBe(group.querySelector('[data-v="no"]'));
        expect(box('f-guard-pw').value).toBe('');
        expect($('#f-guard-pw-on-says').textContent).toBe('');
        // The boxes would end below what the capsule shows: the capsule brings the whole row into view, name and
        // answers at its top, and the answer pressed stays in sight.
        const scroller = yes.closest<HTMLElement>('.cap-scroll')!;
        expect(scroller).not.toBeNull();
        const rect = (bottom: number): DOMRect => ({ top: bottom - 100, bottom, left: 0, right: 300, width: 300, height: 100, x: 0, y: bottom - 100, toJSON: () => ({}) }) as DOMRect;
        vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(rect(500));
        vi.spyOn(more, 'getBoundingClientRect').mockReturnValue(rect(700));
        yes.focus();
        yes.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        document.removeEventListener('cap:show', on);
        expect(shows).toEqual([group.closest('.guard-row')]);
        expect(document.activeElement).toBe(yes);
    });

    it('a password chosen by the arrow keys, as a keyboard reaches "yes": the boxes open, the focus stays on "yes", and the first box is the next stop of the Tab key', async () => {
        await guarded(3);
        const group = $('#f-guard-pw-on');
        const [no, yes] = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
        expect([no!.tabIndex, yes!.tabIndex]).toEqual([0, -1]);
        no!.focus();
        no!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        expect(picked('f-guard-pw-on')).toBe('yes');
        expect(document.activeElement).toBe(yes);
        expect(box('f-guard-pw').closest<HTMLElement>('.guard-row-more')!.hidden).toBe(false);
        expect($('#f-guard-pw-on-says').textContent).toBe(t('guard.pw.open'));
        // Next in the row, past "yes" (the only stop of the group now), the first box, then the second.
        const stops = [...group.closest('.guard-row')!.querySelectorAll<HTMLElement>('button, input')].filter(x => x.tabIndex >= 0 && !x.hidden && !(x as HTMLButtonElement).disabled);
        expect(stops).toEqual([yes, box('f-guard-pw'), box('f-guard-pw2')]);
    });
});
