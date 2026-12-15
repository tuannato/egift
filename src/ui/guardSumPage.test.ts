import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { madeBodies } from './guardMade';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { setBigGuardedForTests } from '../core/gate';
import { t } from '../i18n';
import '../i18n/all';
import { ruleSum, type SumRow } from './guardPanel';
import { readRule, type Rule } from '../core/guard/rule';
import { resetCreate } from './screens/create';
import { clearBatch } from './session';
import { whenValue } from './timedPanel';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

/* The summary on the real create step, against what the read-back says and what is sent to the guard. */

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
});
afterEach(() => {
    setGuardedLinksForTests(null);
    setBigGuardedForTests(null);
    app?.stop();
    app = null;
    clearBatch();
    resetCreate();
    document.body.replaceChildren();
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
const pick = (id: string, value: string): void => {
    const m = $<HTMLElement>(`#${id}`);
    if (m instanceof HTMLSelectElement) {
        m.value = value;
        m.dispatchEvent(new Event('change', { bubbles: true }));
    } else m.querySelector<HTMLButtonElement>(`[role="radio"][data-v="${value}"], [data-sec="${value}"]`)!.click();
};
const submit = (): void => void $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

async function guarded(n: number): Promise<void> {
    app = boot();
    await flush();
    type($('#f-amount'), String(n * 1000));
    $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
    while (all('.people-row').length < n) $<HTMLButtonElement>('.people-inc').click();
    $<HTMLButtonElement>('.people-mode [data-mode="guard"]').click();
    await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
}

const rows = (): { key: string; said: boolean; value: string; sub: string }[] =>
    all('#f-guard-sum .guard-sum-row').map(r => ({ key: r.dataset.fact!, said: r.dataset.said === 'yes', value: r.querySelector('.guard-sum-val')!.textContent!, sub: r.querySelector('.guard-sum-sub')?.textContent ?? '' }));
const plain = (r: SumRow): { key: string; said: boolean; value: string; sub: string } => ({ key: r.key, said: r.said, value: r.value, sub: r.sub });

const at = (min: number): number => Math.ceil((Date.now() / 1000 + min * 60) / 60) * 60;

const CASES: { name: string; n: number; set: () => void }[] = [
    { name: 'right away, as a new gift starts', n: 10, set: () => undefined },
    {
        name: 'a set time, a draw, a password, every gift shown, a short hold, an end of a day',
        n: 6,
        set: () => {
            pick('f-guard-when', 'at');
            type($('#f-guard-at'), whenValue(at(120)));
            pick('f-guard-window', '30');
            pick('f-guard-hold', '180');
            pick('f-guard-end', '1d');
            pick('f-guard-board', 'all');
            pick('f-guard-pw-on', 'yes');
            type($('#f-guard-pw'), 'open sesame');
            type($('#f-guard-pw2'), 'open sesame');
        },
    },
    {
        name: 'rounds counted each, free after, no limit for a browser',
        n: 10,
        set: () => {
            pick('f-guard-when', 'drip');
            type($('#f-guard-at'), whenValue(at(60)));
            type($('#f-guard-k'), '3');
            type($('#f-guard-pernet'), '2');
            pick('f-guard-each', 'round');
            pick('f-guard-after', 'free');
            pick('f-guard-seat', 'any');
            pick('f-guard-board', 'given');
        },
    },
    {
        name: 'rounds that stop, a date and time that is no preset length',
        n: 8,
        set: () => {
            pick('f-guard-when', 'drip');
            type($('#f-guard-at'), whenValue(at(60)));
            type($('#f-guard-k'), '2');
            pick('f-guard-after', 'stop');
            pick('f-guard-window', '600');
        },
    },
    {
        name: 'a set time with its own end, three gifts (one network may take them all)',
        n: 3,
        set: () => {
            pick('f-guard-when', 'at');
            type($('#f-guard-at'), whenValue(at(120)));
            pick('f-guard-end', 'pick');
            type($('#f-guard-end-at'), whenValue(at(120 + 5 * 60)));
        },
    },
];

describe('the summary on the create step', () => {
    for (const c of CASES)
        it(`${c.name}: the rows are the read-back's parts, and the rule sent is the one summed`, async () => {
            await guarded(c.n);
            c.set();
            await flush();
            const shown = rows();
            const warned = !$('#f-guard-sum-warn').hidden;
            submit();
            await until(() => all('.confirm-rule').length > 0);
            // The read-back's parts, but when the gifts go out (the cards say it), are the rows the rule holds.
            const back = all('.confirm-rule').map(p => p.dataset.fact!);
            expect(back[0]).toBe('when');
            expect(
                shown
                    .filter(r => r.said)
                    .map(r => r.key)
                    .sort(),
            ).toEqual(back.slice(1).sort());
            // Held to the end: the very rule sent is the rule the summary was made from.
            const hold = buttonByText(app!.root, t('create.confirm.hold'));
            app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
            app!.guard.force = { refused: 'busy' };
            hold.click();
            hold.click();
            await until(() => app!.root.querySelector('.guard-fail') !== null);
            const sent = readRule(JSON.parse(madeBodies()[0]!).rule) as Rule;
            expect(sent).not.toBeNull();
            expect(shown).toEqual(ruleSum(sent, { gifts: c.n, offers: true, nowSec: Date.now() / 1000 }).rows.map(plain));
            expect(warned).toBe(sent.perNet * (sent.each !== undefined && sent.when.kind === 'drip' ? Math.ceil(c.n / sent.when.k) : 1) >= c.n);
        }, 60_000);

    it('"back to the defaults" on the create step: Create follows it, and the rule sent is the new one, with no password', async () => {
        await guarded(10);
        pick('f-guard-hold', '180');
        type($('#f-guard-pernet'), '5');
        pick('f-guard-pw-on', 'yes');
        await flush();
        // A password wanted and not typed: Create is off.
        const create = $<HTMLButtonElement>('button[type=submit]');
        expect(create.disabled).toBe(true);
        $<HTMLButtonElement>('#f-guard-sum-reset').click();
        await flush();
        expect(create.disabled).toBe(false);
        submit();
        await until(() => all('.confirm-rule').length > 0);
        expect(all('.confirm-rule').map(p => p.dataset.fact)).toEqual(['when', 'pernet', 'end', 'hold', 'board']);
        const hold = buttonByText(app!.root, t('create.confirm.hold'));
        app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
        app!.guard.force = { refused: 'busy' };
        hold.click();
        hold.click();
        await until(() => app!.root.querySelector('.guard-fail') !== null);
        const sent = readRule(JSON.parse(madeBodies()[0]!).rule) as Rule;
        expect(sent).toEqual({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end: expect.any(Number) });
    }, 60_000);

    it('above a hundred gifts: no draw, and the row says why; the board as the counts only', async () => {
        setBigGuardedForTests(true);
        await guarded(2);
        pick('f-guard-when', 'at');
        type($('#f-guard-at'), whenValue(at(120)));
        pick('f-guard-window', '60');
        pick('f-guard-board', 'all');
        const count = $<HTMLInputElement>('#f-count');
        type(count, '150');
        count.dispatchEvent(new Event('change', { bubbles: true }));
        await until(() => rows().find(r => r.key === 'window')?.sub === t('guard.big.window', { max: 100 }));
        expect(rows().find(r => r.key === 'window')!.value).toBe(t('guard.window.off'));
        expect(rows().find(r => r.key === 'board')).toBeUndefined();
        expect(all('#f-guard-sum .guard-sum-quiet [data-fact]').map(x => x.dataset.fact)).toEqual(['pw', 'board']);
        // Switched off by the page, not by the giver: no mark.
        expect($('#f-guard-sum [data-fact="window"]').dataset.edited).toBe('no');
    }, 60_000);
});
