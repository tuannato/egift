/** The rounds of a guarded link, as a line and a sentence (`guardRounds.ts`). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_LANGS, setLang, t } from '../i18n';
import { roundsLine, roundsOf, roundsView } from './guardRounds';
import type { RoundsIn, RoundsNow } from './guardRounds';
import { fmtClock } from './timedText';
import { resetPage } from './testkit';

const T = 1_800_000_000;
const E = 600;
const at = (o: Partial<RoundsIn> & { k?: number } = {}): RoundsIn => ({
    rule: { kind: 'drip', t: T, k: o.k ?? 3, everySec: E },
    count: 12,
    now: T - 60,
    until: T,
    show: 'next',
    seen: T - 120,
    fits: () => true,
    ...o,
});
const drawn = (o: RoundsIn): string => roundsView(o)!.stations.map(s => `${s.j}${s.s[0]}`).join(' ');
/** A screen that waits for round `n` (from 0), `sec` seconds before it. */
const before = (n: number, sec = 60): Partial<RoundsIn> => ({ now: T + n * E - sec, until: T + n * E });

describe('which rounds are drawn', () => {
    it('how many rounds hand out all the gifts: the last may be a small one', () => {
        expect([roundsOf({ k: 3 }, 12), roundsOf({ k: 5 }, 12), roundsOf({ k: 12 }, 12), roundsOf({ k: 100 }, 12), roundsOf({ k: 1 }, 100)]).toEqual([4, 3, 1, 1, 100]);
    });

    it('a single round has no line', () => {
        expect(roundsView(at({ k: 12 }))).toBeNull();
        expect(roundsView(at({ k: 100 }))).toBeNull();
        expect(roundsView(at({ k: 11 }))!.total).toBe(2);
    });

    it('up to six rounds, each has its station at equal steps, after the start of the line', () => {
        const v = roundsView(at(before(2)))!;
        expect(v).toMatchObject({ n: 2, t: T + 2 * E, total: 4, gap: null });
        expect(v.stations.map(s => [s.j, s.x, s.s])).toEqual([[-1, 0, 'start'], [0, 25, 'done'], [1, 50, 'done'], [2, 75, 'mark'], [3, 100, 'ahead']]);
        expect(v.stations.slice(1).map(s => s.t)).toEqual([T, T + E, T + 2 * E, T + 3 * E]);
        expect(drawn(at({ k: 2, ...before(0) }))).toBe('-1s 0m 1a 2a 3a 4a 5a');
    });

    it('more than six, or too narrow for so many: the one before, this one, the next and the last, with how many are left out', () => {
        const v = roundsView(at({ k: 1, count: 100, ...before(36) }))!;
        expect(v.stations.map(s => [s.j, s.x, s.s])).toEqual([[35, 8, 'done'], [36, 36, 'mark'], [37, 58, 'ahead'], [99, 100, 'ahead']]);
        expect(v.gap).toEqual({ n: 61, x: 78 });
        expect(v).toMatchObject({ n: 36, total: 100 });
        // Before the first round the line starts with its start.
        expect(roundsView(at({ k: 1, ...before(0) }))!.stations.map(s => [s.j, s.x])).toEqual([[-1, 0], [0, 36], [1, 58], [11, 100]]);
        // Six rounds in a narrow place are drawn the same way.
        expect(drawn(at({ k: 2, ...before(1), fits: n => n < 6 }))).toBe('0d 1m 2a 5a');
    });

    it('one round left out is drawn instead of counted; at the end of the line nothing is left out', () => {
        const of = (n: number): string => drawn(at({ k: 1, ...before(n) }));
        expect(of(7)).toBe('6d 7m 8a 11a');
        expect(of(8)).toBe('7d 8m 9a 10a 11a');
        expect(of(9)).toBe('8d 9m 10a 11a');
        expect(of(10)).toBe('9d 10m 11a');
        expect(of(11)).toBe('10d 11m');
        for (const n of [8, 9, 10, 11]) expect(roundsView(at({ k: 1, ...before(n) }))!.gap, String(n)).toBeNull();
        // Wherever it is, every station is on the line, in order, the last at its end.
        for (let n = 0; n < 12; n++) {
            const xs = roundsView(at({ k: 1, ...before(n) }))!.stations.map(s => s.x);
            expect([...xs].sort((a, b) => a - b)).toEqual(xs);
            expect(xs.at(-1)).toBe(100);
        }
    });

    it('at the moment waited for and after it, until the guard has answered, the same round is pointed at', () => {
        for (const late of [0, 1, 20]) {
            const v = roundsView(at({ now: T + E + late, until: T + E }))!;
            expect(v.n, String(late)).toBe(1);
            expect(v.fill, String(late)).toBe(50);
        }
        // The same at the last round, after which there would be none.
        expect(roundsView(at({ now: T + 3 * E + 5, until: T + 3 * E }))!.n).toBe(3);
    });

    it('waiting for a moment that is no round: the round to come is the rule\'s, and after the last there is no line', () => {
        // The time a winner has to come ends twenty seconds into the second round's gap.
        expect(roundsView(at({ now: T + E + 5, until: T + E + 20 }))).toMatchObject({ n: 2, t: T + 2 * E });
        expect(roundsView(at({ now: T + 3 * E + 5, until: T + 3 * E + 20 }))).toBeNull();
    });

    it('in a draw it is the round under way, the last one too', () => {
        const draw = (n: number): RoundsIn => at({ show: 'now', now: T + n * E + 5, until: T + n * E + 30 });
        expect([0, 1, 2, 3].map(n => roundsView(draw(n))!.n)).toEqual([0, 1, 2, 3]);
        // All of the way to it has passed.
        expect(roundsView(draw(1))!.fill).toBe(50);
        expect(roundsView(draw(3))!.fill).toBe(100);
    });

    it('the line fills from one round to the next; before the first, from when the page first saw the link', () => {
        expect(roundsView(at({ now: T + E / 2, until: T + E }))!.fill).toBe(37.5);
        const first = (now: number, seen: number): number => roundsView(at({ now, seen }))!.fill;
        expect(first(T - 120, T - 120)).toBe(0);
        expect(first(T - 60, T - 120)).toBe(12.5);
        expect(first(T, T - 120)).toBe(25);
        // A clock that went back, and a link first seen after its time: never off the line.
        expect(first(T - 200, T - 120)).toBe(0);
        expect(Number.isFinite(first(T - 1, T + 5))).toBe(true);
    });
});

describe('the line on the page', () => {
    beforeEach(() => resetPage('en'));
    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.replaceChildren();
    });
    const now = (o: Partial<RoundsNow> & { k?: number } = {}): RoundsNow => ({ ...at(o), say: v => `round ${v.n + 1} of ${v.total}`, more: () => '3 gifts each round', ...o });
    const line = (read: () => RoundsNow | null): ReturnType<typeof roundsLine> => {
        const l = roundsLine(read);
        document.body.append(l.el);
        l.tick();
        return l;
    };

    it('the drawing is for the eye alone; the sentence says it', () => {
        const l = line(() => now(before(1)));
        expect(l.el.hidden).toBe(false);
        expect(l.el.querySelector('.rounds-box')!.getAttribute('aria-hidden')).toBe('true');
        expect(l.el.querySelector('.rounds-say')!.textContent).toBe('round 2 of 4 3 gifts each round');
        expect([...l.el.querySelectorAll('.rounds-lb')].map(x => x.firstChild!.textContent)).toEqual([0, 1, 2, 3].map(j => fmtClock(T + j * E)));
        expect(l.el.querySelector('.rounds-lb--mark')!.firstChild!.textContent).toBe(fmtClock(T + E));
        expect(l.el.innerHTML).not.toContain('<a ');
        l.stop();
    });

    it('none to show: hidden, and shown when there is one', () => {
        let o: RoundsNow | null = null;
        const l = line(() => o);
        expect(l.el.hidden).toBe(true);
        o = now({ k: 12 });
        l.tick();
        expect(l.el.hidden).toBe(true);
        o = now();
        l.tick();
        expect(l.el.hidden).toBe(false);
        l.stop();
    });

    it('as the seconds pass only the filled part changes: no word and no station is put in again', async () => {
        let sec = 300;
        const l = line(() => now(before(1, sec)));
        const seen: MutationRecord[] = [];
        const ob = new MutationObserver(r => void seen.push(...r));
        ob.observe(l.el, { childList: true, characterData: true, subtree: true });
        const was = (l.el.querySelector('.rounds-fill') as HTMLElement).style.getPropertyValue('width');
        for (; sec > 0; sec -= 10) l.tick();
        await new Promise(r => setTimeout(r, 0));
        seen.push(...ob.takeRecords());
        expect(seen.length).toBe(0);
        expect((l.el.querySelector('.rounds-fill') as HTMLElement).style.getPropertyValue('width')).not.toBe(was);
        ob.disconnect();
        l.stop();
    });

    it('many rounds: how many are not drawn is said', () => {
        const l = line(() => now({ k: 1, count: 100, ...before(36) }));
        expect([...l.el.querySelectorAll('.rounds-lb')].map(x => x.textContent)).toContain(t('gd.rounds.more', { n: 61 }));
        expect(l.el.querySelectorAll('.rounds-st').length).toBe(4);
        l.stop();
    });

    describe('the days', () => {
        /** Noon of a day, on this machine's clock; and a first round at noon of the next. */
        const noon = new Date(2026, 11, 10, 12).getTime() / 1000;
        const daily = { rule: { kind: 'drip', t: noon + 86400, k: 3, everySec: 86400 } as const, now: noon, until: noon + 86400, seen: noon };
        const days = (el: HTMLElement): (string | null)[] => [...el.querySelectorAll('.rounds-lb')].map(x => x.querySelector('.rounds-day')?.textContent ?? null);
        beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: noon * 1000 }));
        afterEach(() => void vi.useRealTimers());

        it('a time on another day than the one before it says its day; the line that stands past midnight is drawn again', () => {
            const l = line(() => now(daily));
            expect(days(l.el)).toEqual(['11/12', '12/12', '13/12', '14/12']);
            expect(l.el.classList.contains('rounds--days')).toBe(true);
            vi.setSystemTime((noon + 43_200) * 1000);
            l.tick();
            expect(days(l.el)).toEqual([null, '12/12', '13/12', '14/12']);
            l.stop();
        });

        it('a day that is only that of the round the sentence names is not said twice', () => {
            const l = line(() => now({ ...daily, rule: { ...daily.rule, everySec: 600 } }));
            expect(days(l.el)).toEqual([null, null, null, null]);
            expect(l.el.classList.contains('rounds--days')).toBe(false);
            l.stop();
        });

        it('in every language a day takes no more room than its time does', () => {
            for (const lang of ALL_LANGS) {
                setLang(lang);
                const l = line(() => now(daily));
                for (const d of days(l.el)) expect(d, lang).toMatch(/^\d\d[./-]\d\d$/);
                l.stop();
            }
        });
    });

    it('what watches its width ends with it', () => {
        const live = new Set<object>();
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe(): void {
                    live.add(this);
                }
                disconnect(): void {
                    live.delete(this);
                }
            },
        );
        const l = line(() => now());
        expect(live.size).toBe(1);
        l.stop();
        expect(live.size).toBe(0);
    });
});
