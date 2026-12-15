import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { setBigGuardedForTests } from '../core/gate';
import { DRIP_EVERY_MAX_SEC, DRIP_EVERY_MIN_SEC, DRIP_K_MAX as GUARD_K_MAX, PER_NET_MAX as GUARD_PER_NET_MAX, WINDOW_MAX_SEC, WINDOW_MIN_SEC, isHoldStep, readRule, type HoldStep, type Rule } from '../core/guard/rule';
import { GIFTS_MAX } from '../core/limits';
import { t } from '../i18n';
import '../i18n/all';
import { draft, freshGuard } from './draft';
import { madeBodies } from './guardMade';
import { ruleWords } from './guardPanel';
import { loadGuardPrefs, saveGuardPrefs, type GuardPrefs } from './guardPrefs';
import { resetCreate } from './screens/create';
import { clearBatch } from './session';
import { whenValue } from './timedPanel';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

/*
 * What receivers may see of the gifts starts at every gift for a new link, of every kind, wherever the link may have a
 * board (a hundred gifts or fewer). Wherever the page says what the link will do (the summary and its mark, the rules
 * page's menu and the line under it, the read-back before Create, the rule's words) it says the same answer, and that
 * answer is the one in the rule sent. A giver who kept choices on an earlier page, where the counts only were kept as
 * nothing at all, starts at every gift too; one who chooses the counts only on this page keeps them.
 */

const KEY = 'gift.guard';

/*
 * The reading and the writing of the choices as the page before this one did them (commit d41c574,
 * `src/ui/guardPrefs.ts`, lines 14-71 there, copied as they stand but for the names: `cleanPrefs` → `cleanBefore`,
 * `loadGuardPrefs` → `loadBefore`, `saveGuardPrefs` → `saveBefore`, `GuardPrefs` → `PrefsBefore`). A tab opened
 * before a new page is served keeps running these.
 */
const DRIP_K_MAX = Math.min(GUARD_K_MAX, GIFTS_MAX);
const PER_NET_MAX = Math.min(GUARD_PER_NET_MAX, GIFTS_MAX);
const GUARD_KEY = 'gift.guard';
interface PrefsBefore {
    readonly when?: 'now' | 'at' | 'drip';
    readonly window?: number;
    readonly perNet?: number;
    readonly k?: number;
    readonly every?: number;
    readonly pwOn?: boolean;
    readonly board?: 'given' | 'all';
    readonly hold?: HoldStep;
}
const within = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
function cleanBefore(x: unknown): PrefsBefore {
    if (x === null || typeof x !== 'object' || Array.isArray(x)) return {};
    const r = x as Record<string, unknown>;
    return {
        ...(r.when === 'now' || r.when === 'at' || r.when === 'drip' ? { when: r.when } : {}),
        ...(r.window === 0 || within(r.window, WINDOW_MIN_SEC, WINDOW_MAX_SEC) ? { window: r.window } : {}),
        ...(within(r.perNet, 1, PER_NET_MAX) ? { perNet: r.perNet } : {}),
        ...(within(r.k, 1, DRIP_K_MAX) ? { k: r.k } : {}),
        ...(within(r.every, DRIP_EVERY_MIN_SEC / 60, DRIP_EVERY_MAX_SEC / 60) ? { every: r.every } : {}),
        ...(typeof r.pwOn === 'boolean' ? { pwOn: r.pwOn } : {}),
        ...(r.board === 'given' || r.board === 'all' ? { board: r.board } : {}),
        ...(isHoldStep(r.hold) ? { hold: r.hold } : {}),
    };
}
function loadBefore(): PrefsBefore {
    try {
        const raw = localStorage.getItem(GUARD_KEY);
        return raw === null ? {} : cleanBefore(JSON.parse(raw));
    } catch {
        return {};
    }
}
function saveBefore(p: PrefsBefore): void {
    try {
        localStorage.setItem(GUARD_KEY, JSON.stringify(cleanBefore(p)));
    } catch {
        /* nothing to store it in: the choices last as long as the page */
    }
}
/** What the earlier panel held for the board after reading its choices: the counts only unless one of two words was kept. */
const boardBefore = (p: PrefsBefore): 'count' | 'given' | 'all' => p.board ?? 'count';
/** What the earlier panel wrote on a change, for a board it held: the counts only as no field (its `keep`). */
const keepBefore = (p: PrefsBefore, board: 'count' | 'given' | 'all'): void => {
    const { board: _, ...rest } = p;
    saveBefore({ ...rest, ...(board !== 'count' ? { board } : {}) });
};
/** What this panel holds for the board after reading its choices. */
const boardNow = (p: GuardPrefs): 'count' | 'given' | 'all' => p.board ?? freshGuard().board;
/** What this panel writes on a change (its `keep`): every gift as no field. */
const keepNow = (p: GuardPrefs, board: 'count' | 'given' | 'all'): void => {
    const { board: _, ...rest } = p;
    saveGuardPrefs({ ...rest, ...(board !== 'all' ? { board } : {}) });
};

/** Every other field, kept at a value that is not its default: none of them may move with the board. */
const OTHERS = { when: 'drip', window: 60, perNet: 5, k: 4, every: 30, pwOn: true, hold: 180 } as const;

beforeEach(() => {
    localStorage.clear();
});

describe('the choices kept: a mark for the way they are kept, and the counts only of an earlier page given way once', () => {
    it('a giver who kept nothing starts at every gift', () => {
        expect(freshGuard().board).toBe('all');
        expect(loadGuardPrefs()).toEqual({});
        expect(boardNow(loadGuardPrefs())).toBe('all');
    });

    it('kept by an earlier page (no mark): no board, which was the counts only, is every gift now; the two words stand; every other field is read as it was', () => {
        const rows: [unknown, 'count' | 'given' | 'all'][] = [
            [undefined, 'all'],
            ['given', 'given'],
            ['all', 'all'],
            // Never written by the earlier page, nor any other word: no choice.
            ['count', 'all'],
            ['none', 'all'],
            [null, 'all'],
        ];
        for (const [board, want] of rows) {
            localStorage.setItem(KEY, JSON.stringify({ ...OTHERS, ...(board !== undefined ? { board } : {}) }));
            const p = loadGuardPrefs();
            expect(boardNow(p), String(board)).toBe(want);
            const { board: _, ...rest } = p;
            expect(rest, String(board)).toEqual(OTHERS);
            // Reading writes nothing: the old object stands until the giver's next change.
            expect(JSON.parse(localStorage.getItem(KEY)!).v, String(board)).toBeUndefined();
        }
    });

    it('kept with the mark (a whole number from 2): every answer stands, the counts only included', () => {
        for (const v of [2, 3, 40])
            for (const board of ['count', 'given', 'all'] as const) {
                localStorage.setItem(KEY, JSON.stringify({ v, ...OTHERS, board }));
                expect(loadGuardPrefs(), `${v} ${board}`).toEqual({ ...OTHERS, board });
            }
        // Missing with the mark: this page's default.
        localStorage.setItem(KEY, JSON.stringify({ v: 2, ...OTHERS }));
        expect(loadGuardPrefs()).toEqual(OTHERS);
    });

    it('anything else as the mark is no mark', () => {
        for (const v of [1, 0, -2, '2', 2.5, null, true, [2], 2 ** 53, 1e300]) {
            localStorage.setItem(KEY, JSON.stringify({ v, ...OTHERS, board: 'count' }));
            expect(loadGuardPrefs(), String(v)).toEqual(OTHERS);
        }
    });

    it('every save writes the mark, first; the counts only and the gifts handed out as their words, every gift as nothing', () => {
        const head = '{"v":2,"when":"drip","window":60,"perNet":5,"k":4,"every":30,"pwOn":true,';
        keepNow(OTHERS, 'count');
        expect(localStorage.getItem(KEY)).toBe(`${head}"board":"count","hold":180}`);
        keepNow(OTHERS, 'given');
        expect(localStorage.getItem(KEY)).toBe(`${head}"board":"given","hold":180}`);
        keepNow(OTHERS, 'all');
        expect(localStorage.getItem(KEY)).toBe(`${head}"hold":180}`);
        // A mark handed in is not copied: the page writes its own.
        saveGuardPrefs({ v: 9, perNet: 4 } as GuardPrefs);
        expect(localStorage.getItem(KEY)).toBe(JSON.stringify({ v: 2, perNet: 4 }));
    });
});

describe('a tab of the earlier page, still open, and this page: one key for both', () => {
    it('the earlier tab reads what this page writes: the same answer for the counts only and the gifts handed out; every gift as its own default; every other field the same', () => {
        for (const board of ['count', 'given', 'all'] as const) {
            keepNow(OTHERS, board);
            const p = loadBefore();
            const { board: _, ...rest } = p;
            expect(rest, board).toEqual(OTHERS);
            // Every gift is written as nothing: the earlier tab holds the counts only, its own default, for it.
            expect(boardBefore(p), board).toBe(board === 'all' ? 'count' : board);
        }
    });

    it('the earlier tab writes after this page: its answer comes back as it was written, but the counts only, which give way to every gift once', () => {
        for (const mine of ['count', 'given', 'all'] as const)
            for (const theirs of ['count', 'given', 'all'] as const) {
                keepNow(OTHERS, mine);
                // The earlier tab read the key when its panel opened, then the giver changed something there.
                keepBefore(loadBefore(), theirs);
                expect(JSON.parse(localStorage.getItem(KEY)!).v, `${mine} ${theirs}`).toBeUndefined();
                const p = loadGuardPrefs();
                const { board: _, ...rest } = p;
                expect(rest, `${mine} ${theirs}`).toEqual(OTHERS);
                expect(boardNow(p), `${mine} ${theirs}`).toBe(theirs === 'count' ? 'all' : theirs);
            }
    });

    it('the earlier tab writes first, this page after: what this page writes stands for itself', () => {
        keepBefore(OTHERS, 'count');
        expect(boardNow(loadGuardPrefs())).toBe('all');
        keepNow(loadGuardPrefs(), 'count');
        expect(loadGuardPrefs()).toEqual({ ...OTHERS, board: 'count' });
        keepNow(loadGuardPrefs(), 'given');
        expect(loadBefore()).toEqual({ ...OTHERS, board: 'given' });
    });
});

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
async function again(n: number): Promise<void> {
    app!.stop();
    app = null;
    clearBatch();
    resetCreate();
    document.body.replaceChildren();
    await guarded(n);
}
function kind(k: 'now' | 'at' | 'drip'): void {
    pick('f-guard-when', k);
    if (k !== 'now') type($('#f-guard-at'), whenValue(at(120)));
    if (k === 'drip') type($('#f-guard-k'), '2');
}

/** What the page says of the board everywhere it says it, and the rule it sends. */
async function says(): Promise<{ menu: string; hint: string; hintShown: boolean; row: string | null; said: boolean; marked: boolean; edited: boolean; quiet: string[]; back: string[]; words: string[]; sent: Rule['board'] }> {
    await flush();
    const row = app!.root.querySelector<HTMLElement>('#f-guard-sum .guard-sum-row[data-fact="board"]');
    const out = {
        menu: $<HTMLSelectElement>('#f-guard-board').value,
        hint: $('#f-guard-board-hint').textContent ?? '',
        hintShown: !$('#f-guard-board-hint').closest<HTMLElement>('.guard-row-more')!.hidden,
        row: row?.querySelector('.guard-sum-val')?.textContent ?? null,
        said: row?.dataset.said === 'yes',
        marked: row?.dataset.edited === 'yes',
        edited: !$('.guard-sum-mod').hidden,
        quiet: all('#f-guard-sum .guard-sum-quiet [data-fact]').map(x => x.dataset.fact!),
    };
    submit();
    await until(() => all('.confirm-rule').length > 0);
    const back = all('.confirm-rule').map(p => p.textContent!);
    const hold = buttonByText(app!.root, t('create.confirm.hold'));
    app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
    app!.guard.force = { refused: 'busy' };
    hold.click();
    hold.click();
    await until(() => app!.root.querySelector('.guard-fail') !== null);
    const rule = readRule(JSON.parse(madeBodies().at(-1)!).rule) as Rule;
    return { ...out, back, words: ruleWords(rule), sent: rule.board };
}

describe('what receivers see, on the create step, the rules page, the read-back and the rule sent', () => {
    it('a new link shows every gift, for every kind: said on every part of the page, the line under the menu shown, nothing marked', async () => {
        for (const k of ['now', 'at', 'drip'] as const) {
            if (app !== null) await again(6);
            else await guarded(6);
            kind(k);
            const s = await says();
            expect(s, k).toMatchObject({ menu: 'all', hint: t('guard.board.all.hint'), hintShown: true, row: t('guard.board.all'), said: true, marked: false, edited: false, quiet: ['pw'], sent: 'all' });
            expect(s.back, k).toContain(t('guard.rule.board.all'));
            expect(s.words, k).toContain(t('guard.rule.board.all'));
        }
        // With a password: the line says the amounts are open to those who never typed it.
        await again(6);
        pick('f-guard-pw-on', 'yes');
        expect($('#f-guard-board-hint').textContent).toBe(t('guard.board.all.hint.pw'));
    }, 90_000);

    it('the counts only, chosen: a row of its own, marked as changed; no board sent nor said; kept for the next gift; "back to the defaults" gives every gift again', async () => {
        await guarded(6);
        kind('at');
        pick('f-guard-board', 'count');
        const s = await says();
        expect(s).toMatchObject({ menu: 'count', hint: '', hintShown: false, row: t('guard.board.count'), said: false, marked: true, edited: true, quiet: ['pw'], sent: undefined });
        expect(s.back.some(l => l === t('guard.rule.board.all') || l === t('guard.rule.board.given'))).toBe(false);
        expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ v: 2, board: 'count' });
        // The next gift starts with it, marked again.
        await again(6);
        kind('at');
        await flush();
        expect($<HTMLSelectElement>('#f-guard-board').value).toBe('count');
        expect(all('#f-guard-sum [data-edited="yes"]').map(r => r.dataset.fact)).toEqual(['board']);
        $<HTMLButtonElement>('#f-guard-sum-reset').click();
        const r = await says();
        expect(r).toMatchObject({ menu: 'all', row: t('guard.board.all'), marked: false, edited: false, sent: 'all' });
        expect('board' in JSON.parse(localStorage.getItem(KEY)!)).toBe(false);
    }, 90_000);

    it('the gifts handed out, chosen: marked, said and sent', async () => {
        await guarded(6);
        pick('f-guard-board', 'given');
        const s = await says();
        expect(s).toMatchObject({ menu: 'given', hint: t('guard.board.given.hint'), row: t('guard.board.given'), said: true, marked: true, sent: 'given' });
        expect(s.back).toContain(t('guard.rule.board.given'));
    }, 60_000);

    it('a returning giver whose choices an earlier page kept (the counts only, as nothing) starts at every gift, unmarked; the rest of what was kept stands; the next change writes the mark', async () => {
        localStorage.setItem(KEY, JSON.stringify({ when: 'at', window: 0, perNet: 2, hold: 180, pwOn: false }));
        await guarded(6);
        type($('#f-guard-at'), whenValue(at(120)));
        await flush();
        expect(draft.guard).toMatchObject({ when: 'at', perNet: '2', hold: 180, board: 'all' });
        expect(all('#f-guard-sum [data-edited="yes"]').map(r => r.dataset.fact)).toEqual(['hold', 'pernet']);
        pick('f-guard-hold', '60');
        expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ v: 2, when: 'at', window: 0, perNet: 2, pwOn: false, hold: 60, k: 3, every: 10 });
        const s = await says();
        expect(s).toMatchObject({ menu: 'all', row: t('guard.board.all'), marked: false, sent: 'all' });
        // The gifts handed out, kept by the earlier page, stand and are marked.
        localStorage.setItem(KEY, JSON.stringify({ perNet: 3, board: 'given' }));
        await again(6);
        await flush();
        expect($<HTMLSelectElement>('#f-guard-board').value).toBe('given');
        expect(all('#f-guard-sum [data-edited="yes"]').map(r => r.dataset.fact)).toEqual(['board']);
    }, 60_000);

    it('above a hundred gifts there is no board, whatever was chosen: nothing sent, the menu at the counts only and off, the quiet line, nothing marked; fewer gifts again give every gift back', async () => {
        setBigGuardedForTests(true);
        await guarded(2);
        kind('at');
        const count = $<HTMLInputElement>('#f-count');
        type(count, '150');
        count.dispatchEvent(new Event('change', { bubbles: true }));
        await until(() => $('#f-guard-board-hint').textContent === t('guard.big.board', { max: GIFTS_MAX }));
        expect($<HTMLSelectElement>('#f-guard-board').value).toBe('count');
        expect($<HTMLSelectElement>('#f-guard-board').disabled).toBe(true);
        expect(app!.root.querySelector('#f-guard-sum .guard-sum-row[data-fact="board"]')).toBeNull();
        expect(all('#f-guard-sum .guard-sum-quiet [data-fact]').map(x => x.dataset.fact)).toEqual(['pw', 'board']);
        expect($('#f-guard-sum .guard-sum-quiet [data-fact="board"]').textContent).toBe(t('guard.short.board.count'));
        expect(all('#f-guard-sum [data-edited="yes"]')).toEqual([]);
        // What was chosen stays in the form, for fewer gifts.
        expect(draft.guard.board).toBe('all');
        type(count, '50');
        count.dispatchEvent(new Event('change', { bubbles: true }));
        await until(() => $('#f-guard-board-hint').textContent === t('guard.board.all.hint'));
        expect($<HTMLSelectElement>('#f-guard-board').value).toBe('all');
        expect($('#f-guard-sum .guard-sum-row[data-fact="board"] .guard-sum-val').textContent).toBe(t('guard.board.all'));
    }, 60_000);

    it('above a hundred gifts the rule sent has no board', async () => {
        setBigGuardedForTests(true);
        await guarded(2);
        const count = $<HTMLInputElement>('#f-count');
        type(count, '150');
        count.dispatchEvent(new Event('change', { bubbles: true }));
        await until(() => $('#f-guard-board-hint').textContent === t('guard.big.board', { max: GIFTS_MAX }));
        submit();
        await until(() => all('.confirm-rule').length > 0);
        expect(all('.confirm-rule').map(p => p.dataset.fact)).not.toContain('board');
    }, 60_000);
});
