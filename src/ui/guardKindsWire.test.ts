import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { setGuardedLinksForTests } from '../core';
import { setSeatStopChoicesForTests } from '../core/gate';
import { t } from '../i18n';
import '../i18n/all';
import { draft } from './draft';
import { madeBodies } from './guardMade';
import { resetCreate } from './screens/create';
import { clearBatch } from './session';
import { parseWhen, whenValue } from './timedPanel';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { BEFORE } from './guardKindsWire.fixture';

/*
 * How the kind of hand-out is chosen changes nothing of what is made. Each case below makes a guarded link the same
 * way, with the same clock and the same random bytes, and the body the page writes for the guard, and the choices the
 * form holds, are compared with those the earlier way of choosing (a menu) wrote for the same steps, kept in
 * `guardKindsWire.fixture.ts`. Run with GOLDEN=write to write that file again.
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

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    setGuardedLinksForTests(true);
    setSeatStopChoicesForTests(true);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const next = seeded(20261214);
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(a: T): T => {
        const v = a as unknown as ArrayBufferView;
        const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        for (let i = 0; i < bytes.length; i++) bytes[i] = next(0) & 0xff;
        return a;
    });
    const r = seeded(7);
    vi.spyOn(Math, 'random').mockImplementation(() => r(0) / 2 ** 32);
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
    // Round the three, with what each left in the form: the rule is the last one's alone.
    roundTrip: { gifts: 4, steps: [['f-guard-when', 'drip'], ['f-guard-at', String(AT)], ['f-guard-k', '2'], ['f-guard-window', '30'], ['f-guard-when', 'at'], ['f-guard-when', 'now']] },
    roundTripAt: { gifts: 4, steps: [['f-guard-when', 'drip'], ['f-guard-at', String(AT)], ['f-guard-k', '2'], ['f-guard-after', 'free'], ['f-guard-when', 'now'], ['f-guard-when', 'at']] },
};

/** The form's choices, the times as moments (the fields hold this device's local time). */
const form = (): Record<string, unknown> => {
    const g = draft.guard;
    return { ...g, at: parseWhen(g.at), endAt: parseWhen(g.endAt) };
};

async function make(c: { gifts: number; steps: readonly Step[] }): Promise<{ body: string; form: Record<string, unknown> }> {
    app = boot();
    await flush();
    type($('#f-amount'), '1000');
    $<HTMLButtonElement>('.opt-btn[data-opt="people"]').click();
    while (all('.people-row').length < c.gifts) $<HTMLButtonElement>('.people-inc').click();
    $<HTMLButtonElement>('.people-mode [data-mode="guard"]').click();
    await until(() => app!.root.querySelector('#f-guard-pernet') !== null);
    for (const [id, v] of c.steps) set(id, id === 'f-guard-at' ? whenValue(Number(v)) : v);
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

describe('the kind of hand-out, however it is chosen, makes the same link', () => {
    const got: Record<string, { body: string; form: Record<string, unknown> }> = {};
    for (const [name, c] of Object.entries(CASES)) {
        it(`${name}: the same body for the guard, byte for byte, and the same choices in the form`, async () => {
            const out = await make(c);
            got[name] = out;
            app!.stop();
            app = null;
            clearBatch();
            resetCreate();
            document.body.replaceChildren();
            resetPage('en');
            vi.setSystemTime(NOW);
            if (process.env.GOLDEN === 'write') return;
            const before = (BEFORE as Record<string, { body: string; form: Record<string, unknown> }>)[name];
            expect(before, name).toBeDefined();
            expect(out.body).toBe(before!.body);
            expect(out.form).toEqual(before!.form);
        }, 60_000);
    }
    it('the cases cover every kind, each kind left for another, and every rule part a kind changes', () => {
        if (process.env.GOLDEN === 'write') {
            const text = `/* What the earlier way of choosing the kind of hand-out wrote for the cases of guardKindsWire.test.ts. Written by that test with GOLDEN=write; never edited by hand. */\nexport const BEFORE = ${JSON.stringify(got, null, 4)} as const;\n`;
            writeFileSync(join(process.cwd(), 'src/ui/guardKindsWire.fixture.ts'), text);
            return;
        }
        const rules = Object.values(BEFORE as Record<string, { body: string }>).map(b => (JSON.parse(b.body) as { rule: { when: { kind: string }; windowSec: number; each?: unknown; after?: unknown } }).rule);
        expect(new Set(rules.map(r => r.when.kind))).toEqual(new Set(['now', 'at', 'drip']));
        expect(rules.some(r => r.windowSec > 0)).toBe(true);
        expect(rules.some(r => r.each !== undefined)).toBe(true);
        expect(rules.some(r => r.after !== undefined)).toBe(true);
    });
});
