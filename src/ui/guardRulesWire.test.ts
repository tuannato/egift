import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { setSeatStopChoicesForTests } from '../core/gate';
import { setLang, t } from '../i18n';
import '../i18n/all';
import { draft } from './draft';
import { madeBodies } from './guardMade';
import { resetCreate } from './screens/create';
import { clearBatch } from './session';
import { parseWhen, whenValue } from './timedPanel';
import { readRule, type Rule } from '../core/guard/rule';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';

/*
 * The rules page changes nothing of what is made, and each kind starts with the rule written out below. Each case is
 * made twice, with the same clock and the same random bytes: once with every field set where it stands, the rules page
 * never opened; once as a person would set it: a field of the rules page with the page opened by its button (and the
 * language changed while it is open), a field of the create step with the page closed first, in turn by Escape, by
 * Back and by its Done. The two bodies the page writes for the guard must be the same, byte for byte, the choices the
 * form holds the same, and the rule in them the one written out for the case.
 */

/** The moment every case runs at: 03:00 UTC on 14 December 2026. */
const NOW = 1_797_217_200_000;
/** A whole minute two days ahead: the set time and the first round. */
const AT = NOW / 1000 + 2 * 86400 + 17 * 60;

/** The same bytes on every run: a small generator in place of the browser's. */
function seeded(seed: number): (n: number) => number {
    let s = seed >>> 0 || 1;
    return () => {
        s ^= s << 13;
        s >>>= 0;
        s ^= s >>> 17;
        s ^= s << 5;
        s >>>= 0;
        return s;
    };
}

/** The random bytes and the chance in use: the same again from the start for each making of a case (`seed`). */
let bytes = seeded(20261214);
let chance = seeded(7);
function seed(): void {
    bytes = seeded(20261214);
    chance = seeded(7);
}

let app: Booted | null = null;
/** The history as the browser keeps it: each entry's state, the last in front. Back takes the front one out, then says so. */
let states: unknown[] = [];
beforeEach(() => {
    states = [history.state];
    const push = history.pushState.bind(history);
    const replace = history.replaceState.bind(history);
    vi.spyOn(history, 'pushState').mockImplementation((s, u, url) => {
        push(s, u, url);
        states.push(history.state);
    });
    vi.spyOn(history, 'replaceState').mockImplementation((s, u, url) => {
        replace(s, u, url);
        states[states.length - 1] = history.state;
    });
    vi.spyOn(history, 'back').mockImplementation(() => {
        if (states.length < 2) return;
        states.pop();
        replace(states.at(-1), '');
        queueMicrotask(() => window.dispatchEvent(new PopStateEvent('popstate', { state: history.state })));
    });
    resetPage('en');
    setGuardedLinksForTests(true);
    setSeatStopChoicesForTests(true);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(a: T): T => {
        const v = a as unknown as ArrayBufferView;
        const out = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        for (let i = 0; i < out.length; i++) out[i] = bytes(0) & 0xff;
        return a;
    });
    vi.spyOn(Math, 'random').mockImplementation(() => chance(0) / 2 ** 32);
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setGuardedLinksForTests(null);
    setSeatStopChoicesForTests(null);
    app?.stop();
    app = null;
    clearBatch();
    resetCreate();
    document.body.replaceChildren();
});

const $ = <T extends HTMLElement>(sel: string): T => app!.root.querySelector(sel) as T;
const all = <T extends HTMLElement>(sel: string): T[] => [...app!.root.querySelectorAll<T>(sel)];
async function until(fn: () => boolean, tries = 4000): Promise<void> {
    for (let i = 0; !fn(); i++) {
        if (i > tries) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 5));
    }
}
/** Choose an answer, as a person does: a menu by `change`, a group of answers by a press on the one answer. */
function set(id: string, value: string): void {
    const m = $<HTMLElement>(`#${id}`);
    if (m instanceof HTMLSelectElement) {
        m.value = value;
        m.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (m instanceof HTMLInputElement) type(m, value);
    else {
        const part = m.querySelector<HTMLButtonElement>(`[role="radio"][data-v="${value}"], [role="radio"][data-sec="${value}"]`);
        if (part === null) throw new Error(`#${id} has no answer ${value}`);
        part.click();
    }
}

type Step = readonly [string, string];
/** One way of making a link: how many gifts, then the steps in order. A step on `f-guard-at` takes a unix time. */
const CASES: Record<string, { gifts: number; steps: readonly Step[] }> = {
    now: { gifts: 4, steps: [] },
    at: { gifts: 4, steps: [['f-guard-when', 'at'], ['f-guard-at', String(AT)]] },
    drip: { gifts: 4, steps: [['f-guard-when', 'drip'], ['f-guard-at', String(AT)], ['f-guard-k', '2']] },
    dripOneRound: { gifts: 4, steps: [['f-guard-when', 'drip'], ['f-guard-at', String(AT)], ['f-guard-k', '4']] },
    atMore: { gifts: 5, steps: [['f-guard-when', 'at'], ['f-guard-at', String(AT)], ['f-guard-window', '30'], ['f-guard-pernet', '1'], ['f-guard-board', 'given'], ['f-guard-hold', '180'], ['f-guard-end', '1d']] },
    dripMore: { gifts: 6, steps: [['f-guard-when', 'drip'], ['f-guard-at', String(AT)], ['f-guard-k', '2'], ['f-guard-every', '5'], ['f-guard-window', '60'], ['f-guard-pernet', '2'], ['f-guard-each', 'round'], ['f-guard-after', 'free'], ['f-guard-seat', 'any'], ['f-guard-pw-on', 'yes'], ['f-guard-pw', 'open sesame'], ['f-guard-pw2', 'open sesame']] },
    nowMore: { gifts: 3, steps: [['f-guard-end', 'none'], ['f-guard-pernet', '2'], ['f-guard-seat', 'any'], ['f-guard-board', 'all'], ['f-guard-hold', '1800']] },
    // The counts only, chosen: the rule has no board, as every link had before every gift was the default.
    atCount: { gifts: 4, steps: [['f-guard-when', 'at'], ['f-guard-at', String(AT)], ['f-guard-board', 'count']] },
    // Round the three, with what each left in the form: the rule is the last one's alone.
    roundTrip: { gifts: 4, steps: [['f-guard-when', 'drip'], ['f-guard-at', String(AT)], ['f-guard-k', '2'], ['f-guard-window', '30'], ['f-guard-when', 'at'], ['f-guard-when', 'now']] },
    roundTripAt: { gifts: 4, steps: [['f-guard-when', 'drip'], ['f-guard-at', String(AT)], ['f-guard-k', '2'], ['f-guard-after', 'free'], ['f-guard-when', 'now'], ['f-guard-when', 'at']] },
};

/** The form's choices, the times as moments (the fields hold this device's local time). */
const form = (): Record<string, unknown> => {
    const g = draft.guard;
    return { ...g, at: parseWhen(g.at), endAt: parseWhen(g.endAt) };
};

/** Make a case's link: through the rules page as a person would, or (`direct`) each field set where it stands. */
async function make(c: { gifts: number; steps: readonly Step[] }, direct = false): Promise<{ body: string; form: Record<string, unknown> }> {
    seed();
    app = boot();
    await flush();
    type($('#f-amount'), '1000');
    $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
    while (all('.people-row').length < c.gifts) $<HTMLButtonElement>('.people-inc').click();
    $<HTMLButtonElement>('.people-mode [data-mode="guard"]').click();
    await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
    const MAIN = new Set(['f-guard-when', 'f-guard-at', 'f-guard-k', 'f-guard-every']);
    const isOpen = (): boolean => !$<HTMLElement>('#f-guard-rules').hidden;
    let closes = 0;
    // Closed in turn by Escape, by Back, and by the Done at the page's top.
    const close = async (): Promise<void> => {
        const how = closes++ % 3;
        if (how === 0) (document.activeElement ?? document).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        else if (how === 1) history.back();
        else $<HTMLButtonElement>('#f-guard-rules .guard-rules-back').click();
        await flush();
        await flush();
        if (isOpen()) throw new Error(`the page did not close (${how})`);
    };
    for (const [id, v] of c.steps) {
        if (direct) {
            set(id, id === 'f-guard-at' ? whenValue(Number(v)) : v);
            continue;
        }
        if (MAIN.has(id) && isOpen()) await close();
        if (!MAIN.has(id) && !isOpen()) {
            $<HTMLButtonElement>('#f-guard-rules-open').click();
            await flush();
            if (!isOpen()) throw new Error('the page did not open');
            // The language changed and changed back while the page is open: it is open again, with all it held.
            setLang('vi');
            await flush();
            await flush();
            setLang('en');
            await flush();
            await flush();
            if (!isOpen()) throw new Error('the page closed with the language');
        }
        set(id, id === 'f-guard-at' ? whenValue(Number(v)) : v);
    }
    if (direct) expect(isOpen()).toBe(false);
    if (!direct && isOpen()) {
        setLang('de');
        await flush();
        await flush();
        setLang('en');
        await flush();
        await close();
    }
    if (!direct) {
        setLang('ru');
        await flush();
        setLang('en');
        await flush();
    }
    const shape = form();
    app!.guard.force = { refused: 'busy' };
    $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const hold = buttonByText(app!.root, t('create.confirm.hold'));
    app!.root.querySelector<HTMLInputElement>('#f-wrote')?.click();
    hold.click();
    hold.click();
    await until(() => app!.root.querySelector('.guard-fail') !== null);
    await flush();
    const bodies = madeBodies();
    expect(bodies.length).toBe(1);
    return { body: bodies[0]!, form: shape };
}

/** A day, in seconds. */
const DAY = 86400;
/** The rule each case must make, written out: a new link's defaults for each kind, and every choice the steps make. */
const RULES: Record<keyof typeof CASES, Rule> = {
    // As a new link starts: no draw for any kind; right away and a set time with an end three days on, rounds with
    // none; rounds in one round are a set time; receivers see every gift.
    now: { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end: NOW / 1000 + 3 * DAY },
    at: { v: 1, when: { kind: 'at', t: AT }, windowSec: 0, perNet: 3, password: false, board: 'all', end: AT + 3 * DAY },
    drip: { v: 1, when: { kind: 'drip', t: AT, k: 2, everySec: 600 }, windowSec: 0, perNet: 3, password: false, board: 'all' },
    dripOneRound: { v: 1, when: { kind: 'at', t: AT }, windowSec: 0, perNet: 3, password: false, board: 'all' },
    atMore: { v: 1, when: { kind: 'at', t: AT }, windowSec: 30, perNet: 1, password: false, board: 'given', holdSec: 180, end: AT + DAY },
    dripMore: { v: 1, when: { kind: 'drip', t: AT, k: 2, everySec: 300 }, windowSec: 60, perNet: 2, password: true, board: 'all', each: 'round', after: 'free', seat: 'any' },
    nowMore: { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 2, password: false, board: 'all', holdSec: 1800, seat: 'any' },
    atCount: { v: 1, when: { kind: 'at', t: AT }, windowSec: 0, perNet: 3, password: false, end: AT + 3 * DAY },
    roundTrip: { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 3, password: false, board: 'all', end: NOW / 1000 + 3 * DAY },
    roundTripAt: { v: 1, when: { kind: 'at', t: AT }, windowSec: 0, perNet: 3, password: false, board: 'all', end: AT + 3 * DAY },
};

describe('the same link, made through the rules page', () => {
    for (const [name, c] of Object.entries(CASES)) {
        it(`${name}: the same body for the guard, byte for byte, and the same choices in the form; the rule written out`, async () => {
            const page = await make(c);
            const tidy = (): void => {
                app!.stop();
                app = null;
                clearBatch();
                resetCreate();
                document.body.replaceChildren();
                resetPage('en');
                vi.setSystemTime(NOW);
            };
            tidy();
            const plain = await make(c, true);
            tidy();
            expect(page.body).toBe(plain.body);
            expect(page.form).toEqual(plain.form);
            expect(readRule((JSON.parse(page.body) as { rule: unknown }).rule)).toEqual(RULES[name as keyof typeof CASES]);
            // What the body holds besides the rule, in its order, and a sealed gift and its place for each gift.
            const body = JSON.parse(page.body) as { gifts: object[] };
            expect(Object.keys(body)).toEqual(['lid', 'kHash', 'pwHash', 'giverHash', 'gifts', 'rule']);
            expect(body.gifts.map(g => Object.keys(g))).toEqual(Array.from({ length: c.gifts }, () => ['sealed', 'pkh']));
        }, 60_000);
    }

    it('the cases cover every kind, each kind left for another, and every rule part a kind changes', () => {
        const rules = Object.values(RULES);
        expect(new Set(rules.map(r => r.when.kind))).toEqual(new Set(['now', 'at', 'drip']));
        expect(rules.some(r => r.windowSec > 0)).toBe(true);
        expect(rules.some(r => r.each !== undefined)).toBe(true);
        expect(rules.some(r => r.after !== undefined)).toBe(true);
        // Each kind as a new link starts it: no draw; the giver turns it on among the less used rules.
        expect([RULES.now.windowSec, RULES.at.windowSec, RULES.drip.windowSec]).toEqual([0, 0, 0]);
        // Each kind as a new link starts it: receivers see every gift; the counts only and the gifts handed out are choices.
        expect([RULES.now.board, RULES.at.board, RULES.drip.board]).toEqual(['all', 'all', 'all']);
        expect(new Set(rules.map(r => r.board))).toEqual(new Set(['all', 'given', undefined]));
    });
});
