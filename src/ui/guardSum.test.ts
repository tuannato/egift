import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { setSeatStopChoicesForTests } from '../core/gate';
import { holdOf, roundsOf, type Rule } from '../core/guard/rule';
import { GIFTS_MAX } from '../core/limits';
import { contrast } from '../stage';
import { formatRecipe } from '../core/recipe';
import { t, setLang } from '../i18n';
import '../i18n/all';
import { draft, freshGuard } from './draft';
import { END_PRESETS, guardPanel, ruleFacts, ruleOf, ruleSum, takesAll, type GuardPanel } from './guardPanel';
import { readBack } from './guardGiver';
import { fmtDraw, fmtSpan } from './guardWords';
import { fmtEnd } from './timed';
import { whenValue } from './timedPanel';
import { themeTokens } from './theme';
import { WRAPPERS } from '../wrappers/index';
import { ACCENTS, dressed } from '../wrappers/looks';

/* The rule in short under the guarded link's card of rows: what it says, what it marks as changed, the way back to
   the defaults, and the warning that one network may be handed every gift. */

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
    setSeatStopChoicesForTests(null);
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string): T[] => [...document.querySelectorAll<T>(sel)];
// Shown, or shown once the rules page is open: the page itself is closed in these tests.
const shown = (el: HTMLElement): boolean => el.closest('[hidden]:not(#f-guard-rules)') === null;

type Form = Partial<Omit<typeof draft.guard, 'fresh'>> & { pw2?: string };

/** The panel on its own, in a scroller as the capsule holds it, with the form as given and `gifts` gifts. */
function mount(form: Form, gifts: number): GuardPanel {
    const { pw2, ...rest } = form;
    Object.assign(draft.guard, rest);
    panel?.stop();
    document.body.replaceChildren();
    panel = guardPanel({ onChange: () => panel?.sync({ working: false, gifts }) });
    const scroller = document.createElement('div');
    scroller.className = 'cap-scroll';
    scroller.append(panel.el);
    document.body.append(scroller);
    if (pw2 !== undefined) {
        const box = $<HTMLInputElement>('#f-guard-pw2');
        box.value = pw2;
    }
    panel.sync({ working: false, gifts });
    return panel;
}

/** What the summary shows: each row by its part, whether the rule holds it, its value and its line; the quiet line's parts. */
function summary(): { rows: { key: string; said: boolean; edited: boolean; value: string; sub: string }[]; quiet: string[] } {
    return {
        rows: all('#f-guard-sum .guard-sum-row').map(r => ({
            key: r.dataset.fact!,
            said: r.dataset.said === 'yes',
            edited: r.dataset.edited === 'yes',
            value: r.querySelector('.guard-sum-val')!.textContent!,
            sub: r.querySelector('.guard-sum-sub')?.textContent ?? '',
        })),
        quiet: all('#f-guard-sum .guard-sum-quiet [data-fact]').map(x => x.dataset.fact!),
    };
}

const ahead = (min: number): string => whenValue(Math.ceil((Date.now() / 1000 + min * 60) / 60) * 60);

/** Every rule the panel can make, as fields of the form: a value of each field for each kind, and a spread of mixes. */
function cases(): { form: Form; gifts: number; offers: boolean }[] {
    const kinds = ['now', 'at', 'drip'] as const;
    const fields: Record<string, readonly unknown[]> = {
        end: ['none', ...END_PRESETS.map(p => p[0]), 'pick'],
        window: [0, 10, 30, 60, 120, 300, 600],
        hold: [60, 180, 900, 1800, 3600],
        perNet: ['1', '2', '3', '6', '10'],
        each: ['link', 'round'],
        after: ['stay', 'free', 'stop'],
        seat: ['one', 'any'],
        pwOn: [false, true],
        board: ['count', 'given', 'all'],
        k: ['1', '3', '10'],
        every: ['1', '10', '60'],
    };
    const base = (when: (typeof kinds)[number]): Form => ({ ...freshGuard(), when, at: ahead(60), endAt: ahead(60 * 30), password: 'open sesame', pw2: 'open sesame' });
    const out: { form: Form; gifts: number; offers: boolean }[] = [];
    for (const when of kinds)
        for (const gifts of [2, 3, 6, 10, GIFTS_MAX, GIFTS_MAX + 1, 150])
            for (const offers of [true, false])
                for (const [f, values] of Object.entries(fields)) for (const v of values) out.push({ form: { ...base(when), [f]: v }, gifts, offers });
    // Mixes: a seeded walk through every field at once.
    let seed = 7;
    const rnd = (n: number): number => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    for (let i = 0; i < 600; i++) {
        const when = kinds[rnd(3)]!;
        const form: Form = base(when);
        for (const [f, values] of Object.entries(fields)) (form as Record<string, unknown>)[f] = values[rnd(values.length)];
        out.push({ form, gifts: [2, 3, 5, 6, 10, 40, GIFTS_MAX, GIFTS_MAX + 1, 300][rnd(9)]!, offers: rnd(4) !== 0 });
    }
    return out;
}

describe('the summary of the rules', () => {
    it('for every rule the panel can make, says each part the read-back says, the same values, and nothing the rule does not hold', () => {
        let n = 0;
        // One panel for each answer of the page about a browser, its form changed from case to case as the giver
        // changes it: what is drawn follows the form, not the order the cases come in.
        const panels = new Map<boolean, GuardPanel>();
        for (const c of cases()) {
            setSeatStopChoicesForTests(c.offers);
            if (!panels.has(c.offers)) {
                // Made as `mount` makes it, without putting away the other one.
                panel = null;
                panels.set(c.offers, mount({}, c.gifts));
            }
            const p = panels.get(c.offers)!;
            if (panel !== p) {
                document.body.replaceChildren(p.el.closest('.cap-scroll')!);
                panel = p;
            }
            const { pw2, ...form } = c.form;
            Object.assign(draft.guard, form);
            $<HTMLInputElement>('#f-guard-pw2').value = pw2 ?? '';
            p.sync({ working: false, gifts: c.gifts });
            const st = p.state();
            const at = `${JSON.stringify(c.form)} gifts ${c.gifts} offers ${c.offers}`;
            // An end of an hour after a set time with a draw, and a hold of an hour, is shorter than the draw and its hold:
            // the panel makes no rule of it, and says why at the end's row.
            if (c.form.when === 'at' && c.form.end === '1h' && c.form.hold === 3600 && (c.form.window ?? 0) > 0 && c.gifts <= GIFTS_MAX) {
                expect('choice' in st, at).toBe(false);
                continue;
            }
            expect('choice' in st, at).toBe(true);
            if (!('choice' in st)) continue;
            const rule = ruleOf(st.choice, st.password)!;
            const s = summary();
            const w = rule.when;
            // (a) The same parts as the read-back: every line of it (but when the gifts go out, which the cards say) is a
            // row the rule holds, and every such row is a line of it.
            const back = readBack(rule, null)
                .map(x => x.dataset.fact)
                .filter((k): k is string => k !== undefined);
            expect(back, at).toEqual(ruleFacts(rule).map(f => f.key));
            expect(
                s.rows
                    .filter(r => r.said)
                    .map(r => r.key)
                    .sort(),
                at,
            ).toEqual(back.filter(k => k !== 'when').sort());
            // (b) Each value, read from the rule itself.
            const row = (k: string) => s.rows.find(r => r.key === k);
            expect(row('hold')?.value, at).toBe(fmtSpan(holdOf(rule)));
            expect(row('pernet')?.value, at).toBe(String(rule.perNet));
            expect(row('pernet')?.sub, at).toBe(w.kind === 'drip' ? t(rule.each !== undefined ? 'guard.each.round' : 'guard.each.link') : '');
            if (w.kind === 'drip') expect(row('end'), at).toBeUndefined();
            else if (rule.end === undefined) expect(row('end')?.value, at).toBe(t('guard.end.none'));
            else expect(`${row('end')!.value} ${row('end')!.sub}`, at).toContain(fmtEnd(rule.end));
            if (w.kind === 'now') expect(row('window'), at).toBeUndefined();
            else expect(row('window')?.value, at).toBe(rule.windowSec > 0 ? fmtDraw(rule.windowSec) : t('guard.window.off'));
            // Above the most a draw serves there is none, and the row says why.
            if (w.kind !== 'now') expect(row('window')!.sub, at).toBe(c.gifts > GIFTS_MAX ? t('guard.big.window', { max: GIFTS_MAX }) : '');
            if (c.gifts > GIFTS_MAX) expect([rule.windowSec, rule.board], at).toEqual([0, undefined]);
            if (c.offers) expect(row('seat')?.value, at).toBe(t(rule.seat !== undefined ? 'guard.seat.any' : 'guard.seat.one'));
            // "Each round" under the browser's row only where a browser has its one gift each round, never under "no limit".
            if (c.offers) expect(row('seat')?.sub, at).toBe(rule.each !== undefined && rule.seat === undefined ? t('guard.each.round') : '');
            else expect([row('seat'), rule.seat], at).toEqual([undefined, undefined]);
            if (w.kind === 'drip') expect(row('after')?.value, at).toBe(t(rule.after === 'free' ? 'guard.after.free' : rule.after === 'stop' ? 'guard.after.stop' : 'guard.after.stay'));
            else expect([row('after'), rule.after, rule.each], at).toEqual([undefined, undefined, undefined]);
            expect(row('pw')?.value, at).toBe(rule.password ? t('guard.pw.yes') : undefined);
            // What receivers see is a row wherever the link may have a board (the counts only too, not said by the
            // read-back); above that, the counts only are a few quiet words.
            const big = c.gifts > GIFTS_MAX;
            expect(row('board')?.value, at).toBe(rule.board !== undefined ? t(rule.board === 'all' ? 'guard.board.all' : 'guard.board.given') : big ? undefined : t('guard.board.count'));
            expect(row('board')?.said, at).toBe(rule.board !== undefined ? true : big ? undefined : false);
            expect(s.quiet, at).toEqual([...(rule.password ? [] : ['pw']), ...(rule.board === undefined && big ? ['board'] : [])]);
            // (c) When the gifts go out is said by the cards: the chosen one is the rule's kind, or rounds of one round, a set time.
            const card = draft.guard.when;
            expect(w.kind === card || (card === 'drip' && w.kind === 'at' && Number(draft.guard.k) >= c.gifts), at).toBe(true);
            // (d) Nothing greyed: the rule is the form's own.
            expect($('#f-guard-sum').dataset.stale, at).toBe('no');
            // (e) The warning, under the summary and by the network's number, exactly where one network may be handed every gift.
            // (This restates `takesAll`: it pins the page to the function; the boundary test below is the independent one.)
            const rounds = w.kind === 'drip' ? roundsOf(w, c.gifts) : 1;
            const all_ = rule.perNet * (rule.each !== undefined ? rounds : 1) >= c.gifts;
            expect(takesAll(rule, c.gifts), at).toBe(all_);
            for (const id of ['#f-guard-sum-warn', '#f-guard-pernet-warn']) {
                expect(shown($(id)), `${id} ${at}`).toBe(all_);
                expect($(id).textContent, at).toBe(all_ ? t('guard.pernet.warn', { n: c.gifts }) : '');
            }
            n++;
        }
        for (const p of panels.values()) p.stop();
        expect(n).toBeGreaterThan(2000);
    }, 240_000);

    it('a rule summed alone: an end that is a length after the start is that length, with its moment under it', () => {
        const t0 = Math.ceil(Date.now() / 1000 / 60) * 60 + 3600;
        const r = (o: Partial<Rule>): Rule => ({ v: 1, when: { kind: 'at', t: t0 }, windowSec: 0, perNet: 3, password: false, ...o });
        for (const [, sec] of END_PRESETS) {
            const row = ruleSum(r({ end: t0 + sec }), { gifts: 5, offers: true, nowSec: 0 }).rows.find(x => x.key === 'end')!;
            expect([row.value, row.sub]).toEqual([fmtSpan(sec), t('guard.sum.until', { time: fmtEnd(t0 + sec) })]);
        }
        // Any other moment: the moment itself.
        const odd = ruleSum(r({ end: t0 + 5 * 3600 }), { gifts: 5, offers: true, nowSec: 0 }).rows.find(x => x.key === 'end')!;
        expect([odd.value, odd.sub]).toEqual([fmtEnd(t0 + 5 * 3600), '']);
        // Greyed (the nearest rule while something will not do): the length, no moment nobody typed.
        expect(ruleSum(r({ end: t0 + 86400 }), { gifts: 5, offers: true, nowSec: 0, stale: true }).rows.find(x => x.key === 'end')!.sub).toBe('');
        expect(ruleSum(r({ end: t0 + 5 * 3600 }), { gifts: 5, offers: true, nowSec: 0, stale: true }).rows.find(x => x.key === 'end')!.value).toBe(fmtEnd(t0 + 5 * 3600));
        // In rounds counted each round: a browser's one gift is each round; "no limit" has no round to name.
        const dr = (o: Partial<Rule>): Rule => ({ v: 1, when: { kind: 'drip', t: t0, k: 2, everySec: 600 }, windowSec: 0, perNet: 2, password: false, each: 'round', ...o });
        const seat = (rule: Rule): string | undefined => ruleSum(rule, { gifts: 6, offers: true, nowSec: 0 }).rows.find(x => x.key === 'seat')?.sub;
        expect(seat(dr({}))).toBe(t('guard.each.round'));
        expect(seat(dr({ seat: 'any' }))).toBe('');
        expect(seat(dr({ each: undefined }))).toBe('');
        // Right away: about that moment, counted from now.
        const now = Date.now() / 1000;
        const soon = ruleSum({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, end: Math.ceil((now + 86400) / 60) * 60 }, { gifts: 5, offers: true, nowSec: now }).rows.find(x => x.key === 'end')!;
        expect(soon.value).toBe(fmtSpan(86400));
        expect(soon.sub).toBe(t('guard.sum.until.now', { time: fmtEnd(Math.ceil((now + 86400) / 60) * 60) }));
    });

    it('stands right under the kinds, above the way to the rules page and the note, is not read out as it changes, and names itself', () => {
        mount({ when: 'now' }, 10);
        const sum = $('#f-guard-sum');
        expect(sum.previousElementSibling).toBe($('.guard-kind-block'));
        expect(sum.nextElementSibling).toBe($('#f-guard-sum-warn'));
        expect($('#f-guard-sum-warn').nextElementSibling).toBe($('#f-guard-rules-open'));
        expect($('#f-guard-rules-open').nextElementSibling!.classList.contains('guard-note')).toBe(true);
        // The rows are on the rules page, closed.
        expect($('.guard-card').closest<HTMLElement>('#f-guard-rules')!.hidden).toBe(true);
        expect(sum.getAttribute('aria-labelledby')).toBe('f-guard-sum-name');
        expect($('#f-guard-sum-name').textContent).toBe(t('guard.sum.title'));
        // Not live: the controls above speak for themselves; only the line after "back to the defaults" is.
        expect(sum.getAttribute('aria-live')).toBeNull();
        expect(all('#f-guard-sum [aria-live]').map(x => x.id)).toEqual(['f-guard-sum-done']);
        expect($('#f-guard-sum-warn').getAttribute('role')).toBeNull();
        expect($('#f-guard-sum-warn').getAttribute('aria-live')).toBeNull();
        // The defaults of "right away": nothing marked, no word, no way back shown.
        expect(summary().rows.map(r => [r.key, r.value, r.edited])).toEqual([
            ['end', fmtSpan(3 * 86400), false],
            ['hold', fmtSpan(900), false],
            ['pernet', '3', false],
            ['seat', t('guard.seat.one'), false],
            ['board', t('guard.board.all'), false],
        ]);
        expect(summary().quiet).toEqual(['pw']);
        expect($('.guard-sum-quiet').textContent).toBe(t('guard.short.nopw'));
        expect(shown($('.guard-sum-mod'))).toBe(false);
        expect(shown($('#f-guard-sum-reset'))).toBe(false);
        expect($('#f-guard-sum-done').textContent).toBe('');
    });

    it('follows the clock: an end counted from now is said again at the next minute', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date('2027-03-01T10:00:30Z'));
            mount({ when: 'now' }, 10);
            const before = summary().rows.find(r => r.key === 'end')!.sub;
            vi.advanceTimersByTime(60_000);
            const after = summary().rows.find(r => r.key === 'end')!.sub;
            expect(before).not.toBe(after);
            expect(after).toBe(t('guard.sum.until.now', { time: fmtEnd(Math.ceil((Date.now() / 1000 + 3 * 86400) / 60) * 60) }));
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('"changed" and the way back to the defaults', () => {
    const edited = (): string[] => summary().rows.filter(r => r.edited).map(r => r.key);
    const press = (id: string, v: string): void => $<HTMLButtonElement>(`#${id} [data-v="${v}"], #${id} [data-sec="${v}"]`).click();
    const choose = (id: string, v: string): void => {
        const m = $<HTMLSelectElement>(`#${id}`);
        m.value = v;
        m.dispatchEvent(new Event('change'));
    };
    const typeIn = (id: string, v: string): void => {
        const f = $<HTMLInputElement>(`#${id}`);
        f.value = v;
        f.dispatchEvent(new Event('input'));
    };

    it('marks exactly the rows whose answer differs from the chosen kind\'s default, with a word by the title and on each row for a screen reader', () => {
        for (const kind of ['now', 'at', 'drip'] as const) {
            mount({ when: kind, at: ahead(60) }, 10);
            expect(edited(), kind).toEqual([]);
            press('f-guard-hold', '180');
            expect(edited(), kind).toEqual(['hold']);
            typeIn('f-guard-pernet', '5');
            expect(edited(), kind).toEqual(['hold', 'pernet']);
            expect(shown($('.guard-sum-mod'))).toBe(true);
            expect($('.guard-sum-mod').textContent).toBe(t('guard.sum.edited'));
            const hold = $('#f-guard-sum [data-fact="hold"]');
            expect(hold.querySelector('.guard-sum-dot')!.getAttribute('aria-hidden')).toBe('true');
            expect(hold.querySelector('.sr-only')!.textContent).toBe(` (${t('guard.sum.edited')})`);
            expect($('#f-guard-sum [data-fact="end"], #f-guard-sum [data-fact="seat"]').querySelector('.guard-sum-dot')).toBeNull();
            // Back by hand to the default: no mark, no word.
            press('f-guard-hold', '900');
            typeIn('f-guard-pernet', '3');
            expect(edited(), kind).toEqual([]);
            expect(shown($('.guard-sum-mod'))).toBe(false);
        }
    });

    it('counts the rows each kind has: the end without rounds, the draw with a moment, the two choices about rounds in rounds; never the kind, its time, its rounds', () => {
        mount({ when: 'now' }, 10);
        choose('f-guard-end', '1d');
        expect(edited()).toEqual(['end']);
        // A draw is not a row of "right away": what stands in its menu is not counted.
        draft.guard.window = 60;
        panel!.sync({ working: false, gifts: 10 });
        expect(edited()).toEqual(['end']);
        $<HTMLButtonElement>('#f-guard-when [data-v="at"]').click();
        expect(edited()).toEqual(['end', 'window']);
        $<HTMLButtonElement>('#f-guard-when [data-v="drip"]').click();
        // In rounds there is no end: only the draw is still changed.
        expect(edited()).toEqual(['window']);
        // The kind's own fields are not rows: a time, a round's size and the gap change no mark.
        typeIn('f-guard-at', ahead(200));
        typeIn('f-guard-k', '2');
        choose('f-guard-every', '60');
        expect(edited()).toEqual(['window']);
        press('f-guard-each', 'round');
        press('f-guard-after', 'free');
        expect(edited()).toEqual(['window', 'pernet', 'seat', 'after']);
        // The password becomes a row, marked; what receivers see is one already, and marked once it is less than every gift.
        press('f-guard-pw-on', 'yes');
        choose('f-guard-board', 'count');
        expect(edited()).toEqual(['window', 'pernet', 'seat', 'after', 'pw', 'board']);
    });

    it('a returning giver sees the mark only where what was kept differs from the default, never as an error', () => {
        localStorage.setItem('gift.guard', JSON.stringify({ when: 'at', window: 0, perNet: 3, hold: 180, pwOn: false }));
        Object.assign(draft.guard, freshGuard());
        mount({}, 10);
        expect(draft.guard.when).toBe('at');
        expect(edited()).toEqual(['hold']);
        expect($('#f-guard-sum').dataset.stale).toBe('no');
        expect(all('#f-guard-sum .field-msg--bad, #f-guard-sum [role="alert"]')).toEqual([]);
        // What was kept and is the default: nothing at all.
        localStorage.setItem('gift.guard', JSON.stringify({ when: 'drip', window: 0, perNet: 3, k: 2, every: 5 }));
        Object.assign(draft.guard, freshGuard());
        mount({}, 10);
        expect(edited()).toEqual([]);
        expect(shown($('.guard-sum-mod'))).toBe(false);
    });

    it('with a kept "password: yes" and no password typed yet, the rows say the nearest rule, greyed; the password\'s row and a line under the rows say what is missing', () => {
        localStorage.setItem('gift.guard', JSON.stringify({ when: 'now', pwOn: true }));
        Object.assign(draft.guard, freshGuard());
        mount({}, 10);
        const st = panel!.state();
        expect('why' in st).toBe(true);
        expect($('#f-guard-sum').dataset.stale).toBe('yes');
        // The field is on the rules page: its row and the line say it, not a reason under the title.
        expect($('#f-guard-sum .guard-sum-why').textContent).toBe('');
        expect(summary().rows.map(r => [r.key, r.value, r.edited])).toEqual([
            ['end', fmtSpan(3 * 86400), false],
            ['hold', fmtSpan(900), false],
            ['pernet', '3', false],
            ['seat', t('guard.seat.one'), false],
            ['pw', `${t('guard.pw.yes')} — ${t('guard.sum.bad.empty')}`, true],
            ['board', t('guard.board.all'), false],
        ]);
        expect(all('#f-guard-sum [data-bad="yes"]').map(r => r.dataset.fact)).toEqual(['pw']);
        expect(shown($('#f-guard-sum-fix'))).toBe(true);
        expect($('#f-guard-sum-fix').textContent).toContain(t('guard.sum.fix.one'));
        // Typed: the same rows, no longer greyed, and no reason.
        typeIn('f-guard-pw', 'open sesame');
        typeIn('f-guard-pw2', 'open sesame');
        expect($('#f-guard-sum').dataset.stale).toBe('no');
        expect($('#f-guard-sum .guard-sum-why').textContent).toBe('');
    });

    it('while a field will not do, the warning is away: nothing would be sent, and a guessed rule is not warned of', () => {
        mount({ when: 'now' }, 10);
        typeIn('f-guard-pernet', '10');
        expect(shown($('#f-guard-sum-warn'))).toBe(true);
        expect(shown($('#f-guard-pernet-warn'))).toBe(true);
        typeIn('f-guard-pernet', '');
        expect($('#f-guard-sum').dataset.stale).toBe('yes');
        // The number's row says it is empty; neither warning stands, and neither keeps its words.
        expect(summary().rows.find(r => r.key === 'pernet')!.value).toBe(t('guard.sum.bad.empty'));
        for (const id of ['#f-guard-sum-warn', '#f-guard-pernet-warn']) expect([shown($(id)), $(id).textContent]).toEqual([false, '']);
        typeIn('f-guard-pernet', '10');
        expect(shown($('#f-guard-sum-warn'))).toBe(true);
    });

    it('while a field will not do, a row keeps its last good value and the others follow the form; a field of the rules page says it will not do', () => {
        mount({ when: 'now' }, 10);
        typeIn('f-guard-pernet', '4');
        typeIn('f-guard-pernet', '');
        expect($('#f-guard-sum').dataset.stale).toBe('yes');
        // The network's number is on the rules page: its row says it is empty, and the line under the rows counts it.
        expect(summary().rows.find(r => r.key === 'pernet')!.value).toBe(t('guard.sum.bad.empty'));
        expect($('#f-guard-sum-fix').textContent).toContain(t('guard.sum.fix.one'));
        typeIn('f-guard-pernet', '0');
        expect(summary().rows.find(r => r.key === 'pernet')!.value).toBe(t('guard.sum.bad'));
        press('f-guard-hold', '60');
        expect(summary().rows.find(r => r.key === 'hold')!.value).toBe(fmtSpan(60));
        // The form is not touched by the summary's reading of it.
        expect(draft.guard.perNet).toBe('0');
        expect($<HTMLInputElement>('#f-guard-pernet').value).toBe('0');
        // A field of the create step (the size of a round): the rows keep the last good rule, and the reason is under the title.
        mount({ when: 'drip', at: ahead(60), k: '2', perNet: '4' }, 10);
        typeIn('f-guard-k', '');
        expect($('#f-guard-sum').dataset.stale).toBe('yes');
        expect(summary().rows.find(r => r.key === 'pernet')!.value).toBe('4');
        expect($('#f-guard-sum .guard-sum-why').textContent).toBe(t('guard.need.k', { max: GIFTS_MAX }));
        expect(shown($('#f-guard-sum-fix'))).toBe(false);
        press('f-guard-hold', '60');
        expect(summary().rows.find(r => r.key === 'hold')!.value).toBe(fmtSpan(60));
        expect(draft.guard.k).toBe('');
    });

    it('"back to the defaults" sets the chosen kind\'s rows as a new gift starts them, empties both password boxes, and nothing else', () => {
        mount({ when: 'drip', at: ahead(90), k: '2', every: '5', endAt: ahead(3000) }, 10);
        choose('f-guard-window', '60');
        press('f-guard-hold', '60');
        typeIn('f-guard-pernet', '7');
        press('f-guard-seat', 'any');
        press('f-guard-each', 'round');
        press('f-guard-after', 'stop');
        press('f-guard-pw-on', 'yes');
        typeIn('f-guard-pw', 'open sesame');
        typeIn('f-guard-pw2', 'open sesame');
        choose('f-guard-board', 'given');
        // A field "right away" has, changed earlier: rounds have no end, so it is not theirs to set back.
        draft.guard.end = '7d';
        const keep = { when: draft.guard.when, at: draft.guard.at, k: draft.guard.k, every: draft.guard.every, end: draft.guard.end, endAt: draft.guard.endAt };
        expect(edited()).toEqual(['window', 'hold', 'pernet', 'seat', 'after', 'pw', 'board']);
        const reset = $<HTMLButtonElement>('#f-guard-sum-reset');
        expect(shown(reset)).toBe(true);
        expect(reset.textContent).toBe(t('guard.sum.reset'));
        reset.click();
        const fresh = freshGuard();
        expect(draft.guard).toMatchObject({ ...keep, window: fresh.window, hold: fresh.hold, perNet: fresh.perNet, seat: fresh.seat, each: fresh.each, after: fresh.after, pwOn: false, password: '', board: fresh.board });
        expect($<HTMLInputElement>('#f-guard-pw').value).toBe('');
        expect($<HTMLInputElement>('#f-guard-pw2').value).toBe('');
        expect($<HTMLInputElement>('#f-guard-pernet').value).toBe('3');
        expect($<HTMLInputElement>('#f-guard-k').value).toBe('2');
        expect(edited()).toEqual([]);
        expect(shown($('.guard-sum-mod'))).toBe(false);
        expect(shown(reset)).toBe(false);
        // Said once, politely, and the focus on the summary's title.
        expect($('#f-guard-sum-done').textContent).toBe(t('guard.sum.reset.done'));
        expect($('#f-guard-sum-done').getAttribute('aria-live')).toBe('polite');
        expect(document.activeElement).toBe($('#f-guard-sum-name'));
        // Kept for the next gift as any change is: the kind and its rounds stay, the rows are the defaults.
        expect(JSON.parse(localStorage.getItem('gift.guard')!)).toEqual({ v: 2, when: 'drip', window: 0, perNet: 3, k: 2, every: 5, pwOn: false });
        // The next change takes the line away.
        press('f-guard-hold', '180');
        expect($('#f-guard-sum-done').textContent).toBe('');
        expect(shown(reset)).toBe(true);
    });

    it('for "right away", sets back what that kind has and leaves the draw a set time would use', () => {
        mount({ when: 'now', window: 60 }, 10);
        choose('f-guard-end', 'none');
        $<HTMLButtonElement>('#f-guard-sum-reset').click();
        expect([draft.guard.end, draft.guard.window]).toEqual([freshGuard().end, 60]);
    });

    it('is greyed and does nothing while the page works', () => {
        const p = mount({ when: 'now', hold: 60 }, 10);
        p.sync({ working: true, gifts: 10 });
        const reset = $<HTMLButtonElement>('#f-guard-sum-reset');
        expect(reset.disabled).toBe(true);
        reset.dispatchEvent(new MouseEvent('click'));
        expect(draft.guard.hold).toBe(60);
    });

    it('keeps the summary where it is on the screen when rows above it close', () => {
        mount({ when: 'now' }, 10);
        press('f-guard-pw-on', 'yes');
        const scroller = $('.cap-scroll');
        // happy-dom has no layout: the title is found at 500 px before the press and 120 px higher after it.
        const tops = [500, 380];
        vi.spyOn($('#f-guard-sum-name'), 'getBoundingClientRect').mockImplementation(() => ({ top: tops.shift() ?? 380 }) as DOMRect);
        let at = 1000;
        const writes: number[] = [];
        Object.defineProperty(scroller, 'scrollTop', { get: () => at, set: (v: number) => (writes.push(v), (at = v)), configurable: true });
        $<HTMLButtonElement>('#f-guard-sum-reset').click();
        // The capsule moves by just as much, the other way: one write, 120 px up.
        expect(writes).toEqual([880]);
    });
});

describe('the warning that one network may take every gift', () => {
    it('both sides of each boundary: the number against the gifts, counted for each round', () => {
        const at = Math.ceil(Date.now() / 1000 / 60) * 60 + 3600;
        const now: Rule = { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false };
        expect(takesAll(now, 3)).toBe(true);
        expect(takesAll(now, 4)).toBe(false);
        expect(takesAll({ ...now, perNet: 4 }, 4)).toBe(true);
        const drip = (k: number, o: Partial<Rule> = {}): Rule => ({ v: 1, when: { kind: 'drip', t: at, k, everySec: 600 }, windowSec: 0, perNet: 2, password: false, ...o });
        // 10 gifts, 3 a round: 4 rounds. Counted for each round, 2 × 4 = 8 < 10; 3 × 4 = 12 ≥ 10.
        expect(takesAll(drip(3, { each: 'round' }), 10)).toBe(false);
        expect(takesAll(drip(3, { each: 'round', perNet: 3 }), 10)).toBe(true);
        // 3 a round: 4 gifts are 2 rounds, 2 × 2 = 4, every gift; 5 gifts are 2 rounds too, 4 < 5.
        expect(takesAll(drip(3, { each: 'round' }), 4)).toBe(true);
        expect(takesAll(drip(3, { each: 'round' }), 5)).toBe(false);
        // For the whole link, the rounds do not multiply it.
        expect(takesAll(drip(2), 10)).toBe(false);
        expect(takesAll(drip(2, { perNet: 10 }), 10)).toBe(true);
        // What is left after the rounds, free for all or stopped, does not change it: its own row says it.
        expect(takesAll(drip(2, { perNet: 1, after: 'free' }), 100)).toBe(false);
        expect(takesAll(drip(2, { perNet: 1, after: 'stop' }), 100)).toBe(false);
        expect(takesAll(drip(2, { perNet: 10, after: 'free' }), 10)).toBe(true);
        // Neither a password, a browser's choice, a draw nor an end changes it.
        for (const o of [{ password: true }, { seat: 'any' as const }, { windowSec: 30, when: { kind: 'at' as const, t: at } }, { end: at + 86400 }]) {
            expect(takesAll({ ...now, ...o }, 3), JSON.stringify(o)).toBe(true);
            expect(takesAll({ ...now, ...o }, 4), JSON.stringify(o)).toBe(false);
        }
    });

    it('says the number in every language, in the same words in both places, and names every gift', () => {
        mount({ when: 'now' }, 3);
        for (const lang of ['vi', 'en', 'de', 'ru', 'th', 'ja'] as const) {
            setLang(lang);
            panel!.sync({ working: false, gifts: 3 });
            const text = t('guard.pernet.warn', { n: 3 });
            expect(text.split('3').length - 1, lang).toBe(2);
            expect($('#f-guard-sum-warn').textContent, lang).toBe(text);
            expect($('#f-guard-pernet-warn').textContent, lang).toBe(text);
        }
    });
});

describe('the look of the summary', () => {
    it('on every wrapper, in every accent: the caution mark and word, the greyed values and the way back are readable', () => {
        for (const w of WRAPPERS) {
            for (let a = -1; a < ACCENTS.length; a++) {
                const th = themeTokens(a < 0 ? w : dressed(w, formatRecipe({ accent: a, face: 'grotesk' })));
                const at = `${w.id} ${a}`;
                // The word "changed": the caution colour on the surface itself, in a ring of it.
                expect(contrast(th.warn, th.surface), at).toBeGreaterThanOrEqual(4.5);
                // The dot beside a changed value: a mark, 3:1.
                expect(contrast(th.warn, th.surface), at).toBeGreaterThanOrEqual(3);
                // Greyed values and the quiet line; the way back is ink.
                expect(contrast(th.mute, th.surface), at).toBeGreaterThanOrEqual(4.5);
                expect(contrast(th.dim, th.surface), at).toBeGreaterThanOrEqual(4.5);
                expect(contrast(th.ink, th.surface), at).toBeGreaterThanOrEqual(4.5);
            }
        }
    });

    it('every language has the summary\'s words', async () => {
        const { tables_forTest } = await import('../i18n');
        for (const [lang, table] of Object.entries(tables_forTest())) {
            for (const k of ['guard.sum.title', 'guard.sum.edited', 'guard.sum.reset', 'guard.sum.reset.done', 'guard.sum.until', 'guard.sum.until.now', 'guard.short.board.count'] as const) expect(table[k]?.trim(), `${lang} ${k}`).toBeTruthy();
            for (const k of ['guard.sum.until', 'guard.sum.until.now'] as const) expect(table[k], `${lang} ${k}`).toContain('{time}');
            expect(table['guard.pernet.warn']!.split('{n}').length - 1, lang).toBe(2);
        }
    });
});
