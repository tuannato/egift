import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { setSeatStopChoicesForTests } from '../core/gate';
import { START_AHEAD_DAYS, readRule, ruleJson, type Rule } from '../core/guard/rule';
import { plainGift } from '../core/testkit';
import { t } from '../i18n';
import '../i18n/all';
import { draft } from './draft';
import { honestWords, rescueFile, ruleWords } from './guardGiver';
import { madeBodies } from './guardMade';
import { fmtDay, fmtSpan, ruleShort } from './guardWords';
import { rememberSentMany } from './kept';
import { resetCreate } from './screens/create';
import { clearBatch, getBatch } from './session';
import { fmtWhen } from './timedText';
import { whenValue } from './timedPanel';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

/* The giver's two choices about rounds: a share for each round, and what is left once the rounds are over. */

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
    setGuardedLinksForTests(true);
});
afterEach(() => {
    vi.useRealTimers();
    setGuardedLinksForTests(null);
    setSeatStopChoicesForTests(null);
    app?.stop();
    app = null;
    clearBatch();
    resetCreate();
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
const box = (id: string): HTMLInputElement => $<HTMLInputElement>(`#${id}`);
/** Choose an answer: a menu by `change`, a group of answers (the kinds of hand-out) by a press on the one answer. */
const pick = (id: string, value: string): void => {
    const m = $<HTMLElement>(`#${id}`);
    if (m instanceof HTMLSelectElement) {
        m.value = value;
        m.dispatchEvent(new Event('change', { bubbles: true }));
        return;
    }
    const part = m.querySelector<HTMLButtonElement>(`[role="radio"][data-v="${value}"]`);
    if (part === null) throw new Error(`#${id} has no answer ${value}`);
    part.click();
};
const createBtn = (): HTMLButtonElement => $<HTMLButtonElement>('button[type=submit]');
const submit = (): void => void $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
// The guard is asked only for its quote on the create step: the rule is read as the page sealed it.
const rule = (): Rule => (JSON.parse(madeBodies().at(-1)!) as { rule: Rule }).rule;

/** A whole minute, a month ahead. */
const AT = Math.floor(Date.now() / 60_000) * 60 + 30 * 86400;
/** The panel with `n` gifts, handed out `k` to a round of ten minutes. */
async function inRounds(n: number, k: number): Promise<void> {
    app = boot();
    await flush();
    type(box('f-amount'), '1000');
    $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
    while (all('.people-row').length < n) $<HTMLButtonElement>('.people-inc').click();
    $<HTMLButtonElement>('.people-mode [data-mode="guard"]').click();
    await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
    pick('f-guard-when', 'drip');
    type(box('f-guard-at'), whenValue(AT));
    type(box('f-guard-k'), String(k));
}
/** Create, held; waits for `done`. */
async function press(done: () => boolean): Promise<void> {
    submit();
    const hold = buttonByText(app!.root, t('create.confirm.hold'));
    app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
    hold.click();
    hold.click();
    await until(done);
    await flush();
}
/** Create, at a guard that takes no link: what was sent is what the choices make, and the giver is back at them. */
async function sends(): Promise<Rule> {
    app!.guard.force = { refused: 'busy' };
    await press(() => app!.root.querySelector('.guard-fail') !== null);
    const r = rule();
    buttonByText($('.guard-fail'), t('create.confirm.cancel')).click();
    return r;
}
// In view, or in view once the rules page is open: these tests are about its rows, not the page.
const seen = (sel: string): boolean => app!.root.querySelector(sel) !== null && $(sel).closest('[hidden]:not(#f-guard-rules)') === null;
const part = (id: string, v: string): HTMLButtonElement => $<HTMLButtonElement>(`#${id} [data-v="${v}"]`);
const said = (id: string): string => (seen(`#${id}-says`) ? ($(`#${id}-says`).textContent ?? '') : '');
const chosen = (id: string): string[] => all(`#${id} [aria-checked="true"]`).map(x => x.dataset.v!);

describe('the two choices about rounds, in the panel', () => {
    it('are there only with more than one round, and start as a link always was', async () => {
        await inRounds(30, 5);
        expect(seen('#f-guard-each') && seen('#f-guard-after')).toBe(true);
        expect([chosen('f-guard-each'), chosen('f-guard-after')]).toEqual([['link'], ['stay']]);
        expect([said('f-guard-each'), said('f-guard-after')]).toEqual(['', '']);
        // The row for a browser comes right after the network's, the row of what is left after it, and the share inside
        // the network's row.
        expect($('#f-guard-each').closest('.guard-row')).toBe(box('f-guard-pernet').closest('.guard-row'));
        expect(box('f-guard-pernet').closest('.guard-row')!.nextElementSibling).toBe($('#f-guard-seat').closest('.guard-row'));
        expect($('#f-guard-seat').closest('.guard-row')!.nextElementSibling).toBe($('#f-guard-after').closest('.guard-row'));
        expect(chosen('f-guard-seat')).toEqual(['one']);
        // What a network is, then, on a line of its own, what a group on one wifi should do.
        expect([...$('#f-guard-pernet-hint').children].map(x => x.textContent)).toEqual([t('guard.pernet.hint'), t('guard.pernet.group')]);
        for (const when of ['now', 'at']) {
            pick('f-guard-when', when);
            expect(seen('#f-guard-each') || seen('#f-guard-after'), when).toBe(false);
        }
        pick('f-guard-when', 'drip');
        expect(seen('#f-guard-each') && seen('#f-guard-after')).toBe(true);
        expect(await sends()).toEqual({ v: 1, when: { kind: 'drip', t: AT, k: 5, everySec: 600 }, windowSec: 0, perNet: 3, password: false, board: 'all' });
    }, 60_000);

    it('chosen: what comes of them, in figures; and the rule has them', async () => {
        await inRounds(30, 5);
        part('f-guard-each', 'round').click();
        expect(chosen('f-guard-each')).toEqual(['round']);
        expect(said('f-guard-each')).toBe(t('guard.each.hint', { rounds: 6, most: 18, n: 30 }));
        part('f-guard-after', 'free').click();
        // Six rounds of ten minutes: an hour after the first.
        expect(said('f-guard-after')).toBe(t('guard.after.hint', { time: fmtWhen(AT + 3600), every: fmtSpan(600) }));
        type(box('f-guard-pernet'), '8');
        expect(said('f-guard-each')).toBe(t('guard.each.hint', { rounds: 6, most: 30, n: 30 }));
        type(box('f-guard-pernet'), '3');
        expect(await sends()).toEqual({ v: 1, when: { kind: 'drip', t: AT, k: 5, everySec: 600 }, windowSec: 0, perNet: 3, password: false, board: 'all', each: 'round', after: 'free' });
        // Each by itself.
        part('f-guard-each', 'link').click();
        expect(said('f-guard-each')).toBe('');
        expect('each' in (await sends())).toBe(false);
        expect(rule().after).toBe('free');
        part('f-guard-after', 'stay').click();
        part('f-guard-each', 'round').click();
        expect(await sends()).toMatchObject({ each: 'round' });
        expect('after' in rule()).toBe(false);
    }, 90_000);

    it('one round for every gift: neither is offered, and the rule has neither, whatever was chosen', async () => {
        await inRounds(6, 2);
        part('f-guard-each', 'round').click();
        part('f-guard-after', 'free').click();
        type(box('f-guard-k'), '6');
        expect(seen('#f-guard-each') || seen('#f-guard-after')).toBe(false);
        expect(await sends()).toEqual({ v: 1, when: { kind: 'at', t: AT }, windowSec: 0, perNet: 3, password: false, board: 'all' });
        // And another "when" the same.
        type(box('f-guard-k'), '2');
        pick('f-guard-when', 'now');
        // With "now" the end a new link starts with is sent; with rounds, never.
        expect(await sends()).toEqual({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end: expect.any(Number) });
        // Rounds again: as they were chosen.
        pick('f-guard-when', 'drip');
        expect([chosen('f-guard-each'), chosen('f-guard-after')]).toEqual([['round'], ['free']]);
    }, 90_000);

    it('are not remembered for the next gift', async () => {
        await inRounds(6, 2);
        part('f-guard-each', 'round').click();
        part('f-guard-after', 'free').click();
        expect(Object.keys(JSON.parse(localStorage.getItem('gift.guard')!)).sort()).toEqual(['every', 'k', 'perNet', 'pwOn', 'v', 'when', 'window']);
        app!.stop();
        app = null;
        resetCreate();
        document.body.replaceChildren();
        expect([draft.guard.each, draft.guard.after]).toEqual(['link', 'stay']);
        await inRounds(6, 2);
        expect([chosen('f-guard-each'), chosen('f-guard-after')]).toEqual([['link'], ['stay']]);
    }, 60_000);

    it('counted for each round, the line says what one network gets in all of them, and never more than the gifts', async () => {
        await inRounds(6, 2);
        expect(seen('#f-guard-pernet-warn')).toBe(false);
        part('f-guard-each', 'round').click();
        expect(said('f-guard-each')).toBe(t('guard.each.hint', { rounds: 3, most: 6, n: 6 }));
        // Every gift there is: warned of.
        expect($('#f-guard-pernet-warn').textContent).toBe(t('guard.pernet.warn', { n: 6 }));
        expect(seen('#f-guard-pernet-warn')).toBe(true);
        type(box('f-guard-pernet'), '1');
        expect(seen('#f-guard-pernet-warn')).toBe(false);
        expect(said('f-guard-each')).toBe(t('guard.each.hint', { rounds: 3, most: 3, n: 6 }));
    }, 60_000);

    it('the first round starts at most sixty days ahead, whatever comes after it', async () => {
        await inRounds(4, 2);
        pick('f-guard-every', '1440');
        const minute = Math.floor(Date.now() / 60_000) * 60;
        type(box('f-guard-at'), whenValue(minute + START_AHEAD_DAYS * 86400 - 3600));
        part('f-guard-after', 'free').click();
        expect(createBtn().disabled).toBe(false);
        type(box('f-guard-at'), whenValue(minute + START_AHEAD_DAYS * 86400 + 3600));
        expect(createBtn().disabled).toBe(true);
    }, 60_000);

    it('each answer is one stop of the Tab key, and the arrows go round', async () => {
        await inRounds(6, 2);
        const [a, b] = [part('f-guard-each', 'link'), part('f-guard-each', 'round')];
        expect([a.tabIndex, b.tabIndex]).toEqual([0, -1]);
        a.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        expect(chosen('f-guard-each')).toEqual(['round']);
        expect([a.tabIndex, b.tabIndex]).toEqual([-1, 0]);
        expect($('#f-guard-each').getAttribute('aria-labelledby')).toBe('f-guard-pernet-name f-guard-each-name');
    }, 60_000);

    it('the fold that explains a guarded link says another thing on those points', async () => {
        await inRounds(6, 2);
        const points = (): string => $('.guard-how dl').textContent!;
        expect(points()).toContain(t('guard.how.one'));
        part('f-guard-after', 'free').click();
        for (const k of ['guard.how.one.t.rounds', 'guard.how.one.rounds', 'guard.how.pernet.rounds'] as const) expect(points()).toContain(t(k));
        expect(points()).not.toContain(t('guard.how.one'));
        // Nine points, two more on the choices for a browser and "stop" (in view, as rounds are chosen), and one on the
        // end (out of view with rounds).
        expect(all('.guard-how dt').length).toBe(12);
        expect(all('.guard-how dd').length).toBe(12);
        expect(all<HTMLElement>('.guard-how dt').find(d => d.textContent === t('guard.end.label'))!.hidden).toBe(true);
        const titles = all('.guard-how dt').map(d => d.textContent);
        for (const [title, body] of [
            ['guard.seat.label', 'guard.how.seat'],
            ['guard.after.label', 'guard.how.stop'],
        ] as const) {
            const i = titles.indexOf(t(title));
            expect(i, title).toBeGreaterThanOrEqual(0);
            expect(all('.guard-how dd')[i]!.textContent).toBe(t(body));
            expect(all('.guard-how dt')[i]!.hidden || all('.guard-how dd')[i]!.hidden, title).toBe(false);
        }
        // Right after the network's point, as their rows.
        expect(titles.indexOf(t('guard.seat.label'))).toBe(titles.indexOf(t('guard.pernet.label')) + 1);
        expect(titles.indexOf(t('guard.after.label'))).toBe(titles.indexOf(t('guard.pernet.label')) + 2);
        // One round: the point on "stop" is out of view with its row.
        type(box('f-guard-k'), '6');
        expect(seen('#f-guard-after')).toBe(false);
        const stop = titles.indexOf(t('guard.after.label'));
        expect([all('.guard-how dt')[stop]!.hidden, all('.guard-how dd')[stop]!.hidden]).toEqual([true, true]);
        type(box('f-guard-k'), '2');
        part('f-guard-after', 'stay').click();
        expect(points()).toContain(t('guard.how.one'));
        expect(points()).toContain(t('guard.how.pernet'));
    }, 60_000);
});

describe('what the giver reads of them', () => {
    const base = { v: 1, when: { kind: 'drip', t: AT, k: 2, everySec: 600 }, windowSec: 0, perNet: 3, password: false };
    const plain = readRule(base)!;
    const both = readRule({ ...base, each: 'round', after: 'free' })!;

    it('the rule in words, long and short; a rule without them reads as ever', () => {
        expect(ruleWords(both)).toContain(t('guard.rule.pernet.each', { n: 3 }));
        expect(ruleWords(both)).toContain(t('guard.rule.free', { every: fmtSpan(600) }));
        expect(ruleShort(both, ', ', false)).toContain(t('guard.short.pernet.each', { n: 3 }));
        expect(ruleShort(both, ', ', false)).toContain(t('guard.short.free'));
        expect(ruleWords(plain)).toContain(t('guard.rule.pernet', { n: 3 }));
        expect(ruleWords(plain).join()).not.toContain(t('guard.rule.free', { every: fmtSpan(600) }));
        expect(ruleShort(plain, ', ', false)).not.toContain(t('guard.short.free'));
        expect(honestWords(plain, 'D')).toBe(t('guard.honest', { date: 'D' }));
        expect(honestWords(both, 'D')).toBe(t('guard.honest.rounds', { date: 'D' }));
    });

    it('the read-back, the rescue file, the posted link', async () => {
        await inRounds(4, 2);
        part('f-guard-each', 'round').click();
        part('f-guard-after', 'free').click();
        submit();
        const lines = all('.confirm-rule').map(x => x.textContent);
        expect(lines).toContain(t('guard.rule.pernet.each', { n: 3 }));
        expect(lines).toContain(t('guard.rule.free', { every: fmtSpan(600) }));
        expect(all('.warning').map(x => x.textContent)).toContain(t('guard.honest.rounds', { date: fmtDay(Math.floor(Date.now() / 1000) + 400 * 86400) }));
        await press(() => getBatch() !== null);
        const b = getBatch()!;
        expect(b.guarded!.rule).toMatchObject({ each: 'round', after: 'free' });
        const file = rescueFile(b, ['a'], true);
        expect(file).toContain(t('guard.rule.pernet.each', { n: 3 }));
        // The posted step's own line.
        const s = b.guarded!.kit.postedStep({ batch: b, gifts: ['a'], send: async () => ({ ok: true }) });
        const line = (s.el as HTMLElement[]).map(x => x.textContent).join(' ');
        expect(line).toContain(t('guard.posted.body.rounds', { rule: ruleShort(b.guarded!.rule, ', ', false), date: fmtDay(b.guarded!.forgetAt) }).replace('{server}', t('guard.server')));
        s.stop();
    }, 60_000);

    it('the list of gifts sent', async () => {
        const until0 = Math.floor(Date.now() / 1000) + 400 * 86400;
        expect(rememberSentMany([{ address: plainGift(new Uint8Array(16).fill(9)).address, at: Date.now() - 60_000, wrapper: 'lixi', sats: '200000', part: '1/2', rule: ruleJson(both), until: until0 }])).toBe(true);
        app = boot(undefined, { stay: true });
        await flush();
        buttonByText(app.root, t('sent.nav')).click();
        await flush();
        const line = $('.guard-sent-rule').textContent!;
        expect(line).toContain(t('guard.short.pernet.each', { n: 3 }));
        expect(line).toContain(t('guard.short.free'));
    }, 60_000);

    it('paid after the free time began, beside the link: that whoever opens it may have more', async () => {
        await inRounds(4, 2);
        part('f-guard-after', 'free').click();
        await press(() => getBatch() !== null);
        const b = getBatch()!;
        const now = Math.ceil(Date.now() / 60_000) * 60;
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: now * 1000 });
        // Two rounds of ten minutes: the first a quarter of an hour ago.
        const s = b.guarded!.kit.postedStep({ batch: { ...b, guarded: { ...b.guarded!, rule: readRule({ ...b.guarded!.rule, when: { kind: 'drip', t: now - 900, k: 2, everySec: 600 } })! } }, gifts: ['a'], send: async () => ({ ok: true }) });
        s.sync({ ready: true, txids: ['ab'.repeat(32)], rounds: 0 });
        for (let i = 0; i < 20 && !s.shown(); i++) await vi.advanceTimersByTimeAsync(0);
        const late = (s.el as HTMLElement[]).map(x => x.querySelector<HTMLElement>('.guard-posted-late')).find(x => x)!;
        expect(late.textContent).toBe(t('guard.posted.drip'));
        vi.advanceTimersByTime(300_000 - 1);
        expect(late.textContent).toBe(t('guard.posted.drip'));
        vi.advanceTimersByTime(1);
        expect(late.textContent).toBe(t('guard.posted.free'));
        s.stop();
    }, 60_000);
});

describe('one gift per browser or no limit, and stop after the rounds', () => {
    afterEach(() => setSeatStopChoicesForTests(null));

    it('not offered while the page holds them back: no row, no third answer, and the rule as before', async () => {
        setSeatStopChoicesForTests(false);
        await inRounds(30, 5);
        expect(app!.root.querySelector('#f-guard-seat')).toBeNull();
        expect(app!.root.querySelector('#f-guard-after [data-v="stop"]')).toBeNull();
        // The older panel: what is left comes right after the network's row, and the fold has nine points, none on them.
        expect(box('f-guard-pernet').closest('.guard-row')!.nextElementSibling).toBe($('#f-guard-after').closest('.guard-row'));
        expect(all('.guard-card > .guard-row').length).toBe(7);
        expect(all('.guard-how dt').length).toBe(10);
        expect(all('.guard-how dd').length).toBe(10);
        expect($('.guard-how dl').textContent).not.toContain(t('guard.how.seat'));
        expect($('.guard-how dl').textContent).not.toContain(t('guard.how.stop'));
        expect(await sends()).toEqual({ v: 1, when: { kind: 'drip', t: AT, k: 5, everySec: 600 }, windowSec: 0, perNet: 3, password: false, board: 'all' });
    }, 60_000);

    it('offered: one gift per browser at first; no limit is greyed out with one per network', async () => {
        setSeatStopChoicesForTests(true);
        await inRounds(30, 5);
        expect(chosen('f-guard-seat')).toEqual(['one']);
        expect(said('f-guard-seat')).toBe('');
        expect(box('f-guard-pernet').closest('.guard-row')!.nextElementSibling).toBe($('#f-guard-seat').closest('.guard-row'));
        part('f-guard-seat', 'any').click();
        expect(said('f-guard-seat')).toBe(t('guard.seat.any.hint'));
        part('f-guard-each', 'round').click();
        expect(said('f-guard-each')).toBe(t('guard.each.hint.any', { rounds: 6, most: 18, n: 30 }));
        expect(await sends()).toEqual({ v: 1, when: { kind: 'drip', t: AT, k: 5, everySec: 600 }, windowSec: 0, perNet: 3, password: false, board: 'all', each: 'round', seat: 'any' });
        type(box('f-guard-pernet'), '1');
        expect(part('f-guard-seat', 'any').disabled).toBe(true);
        expect(chosen('f-guard-seat')).toEqual(['one']);
        expect(said('f-guard-seat')).toBe(t('guard.seat.neednet'));
        expect('seat' in (await sends())).toBe(false);
        // Back to more than one: as it was chosen.
        type(box('f-guard-pernet'), '3');
        expect(chosen('f-guard-seat')).toEqual(['any']);
    }, 90_000);

    it('offered: no limit with any "when"; the quote names a rule an older guard would not know', async () => {
        setSeatStopChoicesForTests(true);
        await inRounds(6, 2);
        pick('f-guard-when', 'now');
        part('f-guard-seat', 'any').click();
        expect(await sends()).toEqual({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', seat: 'any', end: expect.any(Number) });
        const quote = app!.guard.calls.filter(c => c.op === 'quote').at(-1)!;
        expect(JSON.parse(quote.body)).toMatchObject({ count: 6, rule: { seat: 'any' } });
        part('f-guard-seat', 'one').click();
        // With no end either, nothing an older guard would not know: no rule with the quote.
        pick('f-guard-end', 'none');
        await sends();
        expect('rule' in JSON.parse(app!.guard.calls.filter(c => c.op === 'quote').at(-1)!.body)).toBe(false);
    }, 90_000);

    it('offered: stop after the rounds, with when that is; the rule and its words have it', async () => {
        setSeatStopChoicesForTests(true);
        await inRounds(30, 5);
        part('f-guard-after', 'stop').click();
        expect(said('f-guard-after')).toBe(t('guard.after.stop.hint', { time: fmtWhen(AT + 3600), every: fmtSpan(600) }));
        const r = await sends();
        expect(r).toEqual({ v: 1, when: { kind: 'drip', t: AT, k: 5, everySec: 600 }, windowSec: 0, perNet: 3, password: false, board: 'all', after: 'stop' });
        expect(ruleWords(r)).toContain(t('guard.rule.stop', { every: fmtSpan(600) }));
        expect(ruleShort(r, ', ', false)).toContain(t('guard.short.stop'));
        expect(ruleShort(r, ', ', false)).not.toContain(t('guard.short.free'));
    }, 60_000);

    it('the giver reads what no limit means, long and short, and in the honest line', () => {
        const any = readRule({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, seat: 'any' })!;
        expect(ruleWords(any)).toContain(t('guard.rule.seat.any'));
        expect(ruleShort(any, ', ', false)).toContain(t('guard.short.seat.any'));
        expect(honestWords(any, 'D')).toBe(t('guard.honest.any', { date: 'D' }));
        const each = readRule({ v: 1, when: { kind: 'drip', t: AT, k: 2, everySec: 600 }, windowSec: 0, perNet: 3, password: false, each: 'round', seat: 'any' })!;
        expect(ruleWords(each)).toContain(t('guard.rule.pernet.each.any', { n: 3 }));
        expect(honestWords(each, 'D')).toBe(t('guard.honest.any.rounds', { date: 'D' }));
    });
});
