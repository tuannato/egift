import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { setBigGuardedForTests } from '../core/gate';
import { readRule, type Rule } from '../core/guard/rule';
import { t } from '../i18n';
import '../i18n/all';
import { draft, freshGuard } from './draft';
import { ruleWords } from './guardPanel';
import { madeBodies } from './guardMade';
import { fmtDraw } from './guardWords';
import { resetCreate } from './screens/create';
import { clearBatch } from './session';
import { whenValue } from './timedPanel';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

/*
 * The draw at the start is off for a new link, of every kind; a giver turns it on among the less used rules of the
 * rules page. Wherever the page says what the link will do (the summary and its mark, the rules page, the read-back
 * before Create, the rescue file's words) it says the same draw, and that draw is the one in the rule sent.
 */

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
const at = (min: number): number => Math.ceil((Date.now() / 1000 + min * 60) / 60) * 60;

async function guarded(n: number): Promise<void> {
    app = boot();
    await flush();
    type($('#f-amount'), String(n * 1000));
    $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
    while (all('.people-row').length < n) $<HTMLButtonElement>('.people-inc').click();
    $<HTMLButtonElement>('.people-mode [data-mode="guard"]').click();
    await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
}
/** A new gift in the same tab: what a giver meets next time. */
async function again(n: number): Promise<void> {
    app!.stop();
    app = null;
    clearBatch();
    resetCreate();
    document.body.replaceChildren();
    await guarded(n);
}
/** The kind chosen, and its time typed where it has one. */
function kind(k: 'now' | 'at' | 'drip'): void {
    pick('f-guard-when', k);
    if (k !== 'now') type($('#f-guard-at'), whenValue(at(120)));
    if (k === 'drip') type($('#f-guard-k'), '2');
}

/** What the page says of the draw everywhere it says it, and the rule it sends. */
async function says(): Promise<{ menu: string; row: string | null; marked: boolean; edited: boolean; back: string[]; words: string[]; sent: number }> {
    await flush();
    const row = app!.root.querySelector<HTMLElement>('#f-guard-sum [data-fact="window"]');
    const out = {
        menu: $<HTMLSelectElement>('#f-guard-window').value,
        row: row?.querySelector('.guard-sum-val')?.textContent ?? null,
        marked: row?.dataset.edited === 'yes',
        edited: !$('.guard-sum-mod').hidden,
    };
    submit();
    await until(() => all('.confirm-rule').length > 0);
    const back = all('.confirm-rule').map(p => p.dataset.fact!);
    const hold = buttonByText(app!.root, t('create.confirm.hold'));
    app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
    app!.guard.force = { refused: 'busy' };
    hold.click();
    hold.click();
    await until(() => app!.root.querySelector('.guard-fail') !== null);
    const rule = readRule(JSON.parse(madeBodies().at(-1)!).rule) as Rule;
    return { ...out, back, words: ruleWords(rule), sent: rule.windowSec };
}
const drawWords = (sec: number): string => ruleWords({ v: 1, when: { kind: 'at', t: at(120) }, windowSec: sec, perNet: 3, password: false }).find(w => w.includes(fmtDraw(sec)))!;

describe('the draw on the create step, the rules page, the read-back and the rule sent', () => {
    it('a new link has no draw, for every kind, and nothing is marked', async () => {
        expect(freshGuard().window).toBe(0);
        await guarded(6);
        for (const k of ['now', 'at', 'drip'] as const) {
            kind(k);
            await flush();
            expect($<HTMLSelectElement>('#f-guard-window').value, k).toBe('0');
            expect($('.guard-sum-mod').hidden, k).toBe(true);
        }
        const s = await says();
        expect(s).toMatchObject({ row: t('guard.window.off'), marked: false, edited: false, sent: 0 });
        expect(s.back).not.toContain('window');
    }, 60_000);

    it('turned on with a set time and with rounds: said the same on every part of the page, marked as changed, and sent', async () => {
        for (const k of ['at', 'drip'] as const) {
            if (app !== null) await again(6);
            else await guarded(6);
            kind(k);
            pick('f-guard-window', '30');
            const s = await says();
            expect(s, k).toMatchObject({ menu: '30', row: fmtDraw(30), marked: true, edited: true, sent: 30 });
            expect(s.back, k).toContain('window');
            expect(s.words, k).toContain(drawWords(30));
        }
    }, 60_000);

    it('right away has no draw, whatever was chosen for one before', async () => {
        await guarded(6);
        kind('at');
        pick('f-guard-window', '60');
        kind('now');
        const s = await says();
        expect(s).toMatchObject({ row: null, edited: false, sent: 0 });
        expect(s.back).not.toContain('window');
    }, 60_000);

    it('"back to the defaults" turns the draw off again', async () => {
        await guarded(6);
        kind('at');
        pick('f-guard-window', '120');
        expect(all('#f-guard-sum [data-edited="yes"]').map(r => r.dataset.fact)).toEqual(['window']);
        $<HTMLButtonElement>('#f-guard-sum-reset').click();
        const s = await says();
        expect(s).toMatchObject({ menu: '0', row: t('guard.window.off'), marked: false, edited: false, sent: 0 });
    }, 60_000);

    it('above a hundred gifts there is no draw, whatever was chosen, and the page says why rather than marking it', async () => {
        setBigGuardedForTests(true);
        await guarded(2);
        kind('at');
        pick('f-guard-window', '60');
        const count = $<HTMLInputElement>('#f-count');
        type(count, '150');
        count.dispatchEvent(new Event('change', { bubbles: true }));
        await until(() => app!.root.querySelector<HTMLElement>('#f-guard-sum [data-fact="window"] .guard-sum-sub')?.textContent === t('guard.big.window', { max: 100 }));
        expect($('#f-guard-sum [data-fact="window"] .guard-sum-val').textContent).toBe(t('guard.window.off'));
        expect($('#f-guard-sum [data-fact="window"]').dataset.edited).toBe('no');
        // What was chosen stays in the form, for fewer gifts.
        expect(draft.guard.window).toBe(60);
    }, 60_000);
});
