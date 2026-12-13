/*
 * The create step's panel for a gift that opens at a set time. Only a giver ever needs it, so it is a piece of its
 * own, fetched when the option is opened: a receiver's page does not carry it.
 *
 * The giver picks `X`, the time the gift should open. The lock is `T = X - LAG` (`timed.ts`): the network lets
 * nobody move the gift before `T`, and then usually needs about that long for the six blocks. Both are read back
 * under the field as the link will say them.
 */
import { isLockTime } from '../core';
import type { Chain, ChainTime } from '../core';
import { t } from '../i18n';
import { h } from './dom';
import { AHEAD_MAX_SECONDS, AHEAD_MIN_SECONDS, LAG_SECONDS, aroundLine, blocksLine, fmtWhen, trustedClock } from './timed';
import type { Now } from './timed';

const pad = (n: number): string => String(n).padStart(2, '0');
/** A moment as the date-and-time field spells it, in the device's own zone. */
export const whenValue = (sec: number): string => {
    const d = new Date(sec * 1000);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * What was typed, read by its pattern into numbers and made a moment of the device's zone: unix seconds. `gap`: a
 * time that does not exist on that day (the clocks go forward over it); it is asked for again, never moved to the
 * nearest time that does exist. Null: not a date and time.
 */
export function parseWhen(value: string): number | 'gap' | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value.trim());
    if (!m) return null;
    const [y, mo, d, hh, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
    if (y < 2000 || mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mi > 59) return null;
    const date = new Date(y, mo - 1, d, hh, mi, 0, 0);
    if (Number.isNaN(date.getTime())) return null;
    // Read back from the moment that was made: a day the month does not have is no date; an hour the day does not
    // have is the gap.
    if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
    if (date.getHours() !== hh || date.getMinutes() !== mi) return 'gap';
    return Math.floor(date.getTime() / 1000);
}

/** Why a picked time will not do, or the lock time it gives. */
export type WhenVerdict = { readonly opensAt: number } | { readonly bad: 'noclock' | 'empty' | 'gap' | 'early' | 'late' };

/** Hold what was typed against the limits, by a clock the giver did not set. */
export function judgeWhen(value: string, now: number | null): WhenVerdict {
    if (now === null) return { bad: 'noclock' };
    const x = parseWhen(value);
    if (x === null) return { bad: 'empty' };
    if (x === 'gap') return { bad: 'gap' };
    if (x - now < AHEAD_MIN_SECONDS) return { bad: 'early' };
    if (x - now > AHEAD_MAX_SECONDS) return { bad: 'late' };
    const opensAt = Math.floor((x - LAG_SECONDS) / 60) * 60;
    return isLockTime(opensAt) ? { opensAt } : { bad: 'late' };
}

/** The quick choices, as moments of the device's zone, from a trusted "now". Only those the limits allow are offered. */
export function quickTimes(now: number): { readonly id: '2h' | 'tonight' | 'morning' | 'newyear'; readonly at: number }[] {
    const d = new Date(now * 1000);
    const local = (y: number, m: number, day: number, hh: number): number => Math.floor(new Date(y, m, day, hh, 0, 0, 0).getTime() / 1000);
    const all = [
        // Two hours from now, on the next whole five minutes.
        { id: '2h' as const, at: Math.ceil((now + 7200) / 300) * 300 },
        { id: 'tonight' as const, at: local(d.getFullYear(), d.getMonth(), d.getDate(), 20) },
        { id: 'morning' as const, at: local(d.getFullYear(), d.getMonth(), d.getDate() + 1, 8) },
        // The turn of the year: midnight at the end of 31 December.
        { id: 'newyear' as const, at: local(d.getFullYear() + 1, 0, 1, 0) },
    ];
    return all.filter(q => 'opensAt' in judgeWhen(whenValue(q.at), now));
}

export interface TimedPanel {
    readonly el: HTMLElement;
    /** The field the "what is missing" line goes to. */
    readonly field: HTMLElement;
    /** The lock time the panel gives right now (held against the limits at this very moment), or why there is none. */
    state(): { readonly opensAt: number | null; readonly why: string | null };
    /** The chain's tip as last read, for the block line. */
    tip(): ChainTime | null;
    /** Read the tip again (at Create). */
    readTip(): void;
    sync(o: { riddleOn: boolean; working: boolean }): void;
    stop(): void;
}

export function timedPanel(o: { chain: Chain; value: string; riddleWaits: boolean; onValue: (v: string) => void; onRiddleWaits: (waits: boolean) => void; onChange: () => void }): TimedPanel {
    let now: Now | null = null;
    let asked = false;
    let ct: ChainTime | null = null;
    let stopped = false;

    const field = h('input', { id: 'f-when', class: 'input timed-when', type: 'datetime-local', step: '60', 'aria-describedby': 'f-when-msg f-when-limits' });
    field.value = o.value;
    const chips = h('div', { class: 'chips timed-chips', role: 'group', 'aria-label': t('create.timed.quick') });
    const msg = h('p', { id: 'f-when-msg', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const retry = h('button', { type: 'button', class: 'btn btn-secondary btn-small', hidden: true, onclick: () => void readClock() }, t('common.retry'));
    const around = h('p', { class: 'strong timed-around' });
    const certain = h('p', { class: 'timed-certain' });
    const blocks = h('p', { class: 'note mono timed-blocks' });
    const summary = h('div', { class: 'stack timed-summary', hidden: true }, around, certain, blocks);

    // With a riddle: when it may be answered. It is the page's manner only, and the words promise no more than that.
    const radio = (id: string, waits: boolean, label: string): HTMLElement => {
        const box = h('input', { id, class: 'check-box', type: 'radio', name: 'f-when-riddle' });
        box.checked = o.riddleWaits === waits;
        box.addEventListener('change', () => {
            if (box.checked) o.onRiddleWaits(waits);
            o.onChange();
        });
        return h('label', { class: 'check', for: id }, box, h('span', null, label));
    };
    const riddleRow = h('div', { class: 'stack timed-riddle', role: 'radiogroup', 'aria-labelledby': 'f-when-riddle-label', hidden: true }, h('p', { id: 'f-when-riddle-label', class: 'label' }, t('create.timed.riddle.label')), radio('f-when-any', false, t('create.timed.riddle.any')), radio('f-when-wait', true, t('create.timed.riddle.wait')));

    const el = h(
        'div',
        { class: 'stack timed-panel' },
        chips,
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'f-when' }, t('create.timed.label')), field, msg, retry),
        h('p', { id: 'f-when-limits', class: 'note' }, t('create.timed.limits')),
        summary,
        riddleRow,
        // What cannot be undone, said before the gift exists.
        h('p', { class: 'warning' }, t('create.timed.warn')),
    );

    const verdict = (): WhenVerdict => judgeWhen(field.value, now ? now() : null);
    function paint(): void {
        if (stopped) return;
        const v = verdict();
        const ok = 'opensAt' in v;
        // A field left empty says nothing; "no clock" is said only once the clock was asked for and could not be had.
        const text = ok || v.bad === 'empty' ? '' : v.bad === 'noclock' ? (asked ? t('create.timed.err.noclock') : '') : t(`create.timed.err.${v.bad}`);
        msg.textContent = text;
        msg.classList.toggle('field-msg--bad', text !== '');
        retry.hidden = !(asked && now === null);
        summary.hidden = !ok;
        if (ok) {
            around.textContent = aroundLine(v.opensAt);
            certain.textContent = t('timed.certain.you', { time: fmtWhen(v.opensAt) });
            blocks.hidden = ct === null;
            if (ct) blocks.textContent = blocksLine(ct, v.opensAt, now ? now() : null);
        }
        const quick = now ? quickTimes(now()) : [];
        chips.hidden = quick.length === 0;
        // The chips are drawn again with every change: a chip that had the focus hands it to the new one of the same time.
        const had = chips.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.quick : undefined;
        chips.replaceChildren(
            ...quick.map(q =>
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'chip',
                        'data-quick': q.id,
                        // Pressed while the field holds this chip's time: a screen reader hears that the press worked.
                        // No focus goes to the field, so no picker or keyboard comes up.
                        'aria-pressed': String(field.value === whenValue(q.at)),
                        onclick: () => {
                            field.value = whenValue(q.at);
                            o.onValue(field.value);
                            o.onChange();
                        },
                    },
                    t(`create.timed.q.${q.id}`),
                ),
            ),
        );
        if (had) chips.querySelector<HTMLElement>(`[data-quick="${had}"]`)?.focus({ preventScroll: true });
    }
    field.addEventListener('input', () => {
        o.onValue(field.value);
        o.onChange();
    });
    field.addEventListener('change', () => {
        o.onValue(field.value);
        o.onChange();
    });

    async function readClock(): Promise<void> {
        const c = await trustedClock();
        if (stopped) return;
        now = c;
        asked = true;
        if (c) {
            // The picker itself offers nothing outside the limits.
            field.min = whenValue(c() + AHEAD_MIN_SECONDS + 60);
            field.max = whenValue(c() + AHEAD_MAX_SECONDS);
        }
        o.onChange();
    }
    function readTip(): void {
        if (!o.chain.chainTime) return;
        o.chain.chainTime().then(
            got => {
                if (stopped) return;
                ct = got;
                paint();
            },
            () => {
                /* the block line is left out; the time lines stand */
            },
        );
    }
    void readClock();
    readTip();
    paint();

    return {
        el,
        field,
        state() {
            const v = verdict();
            if ('opensAt' in v) return { opensAt: v.opensAt, why: null };
            return { opensAt: null, why: v.bad === 'noclock' ? t(asked ? 'create.timed.err.noclock' : 'create.timed.checking') : v.bad === 'empty' ? t('create.timed.need') : t(`create.timed.err.${v.bad}`) };
        },
        tip: () => ct,
        readTip,
        sync(s) {
            riddleRow.hidden = !s.riddleOn;
            field.disabled = s.working;
            for (const b of el.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type="radio"]')) b.disabled = s.working;
            paint();
        },
        stop() {
            stopped = true;
        },
    };
}
