import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, deriveKey, formatXec, lockedPlace, plainPlace } from '../core';
import type { DemoChain } from '../core';
import { ripemd160, hash160, plainOfTimed } from '../core/safetyNet';
import type { GiftTakes } from '../core/receivers';
import type { PackageState, TxDetail } from '../core/types';
import { t } from '../i18n';
import { rememberSentMany } from './kept';
import { BOARD_FIRST_ROWS, fillTable, sentBoard, type TableLine } from './sentBoard';
import { boot, buttonByText, flush, resetPage, type Booted } from './testkit';
import { T_2027, plainGift } from '../core/testkit';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    app?.stop();
    app = null;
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
const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const wallet = (b: number): string => '76a914' + b.toString(16).padStart(2, '0').repeat(20) + '88ac';

/** `n` gifts made together (the batch was made with `of`), remembered by this browser, each funded with 2,000 XEC. */
function batch(chain: DemoChain, n: number, of = n, seed = 40) {
    const at = Date.now() - 60_000;
    const keys = Array.from({ length: n }, (_, i) => plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? seed : i))));
    expect(rememberSentMany(keys.map((k, i) => ({ address: k.address, at: at + i, wrapper: 'lixi', sats: '200000', part: `${i + 1}/${of}` })))).toBe(true);
    for (const k of keys) chain.fund(k.address, 200_000n);
    return keys;
}
const summary = (): HTMLButtonElement => $<HTMLButtonElement>('.sent-sum');
const sumText = (): string => $('.sent-sum-text').textContent ?? '';
async function openSent(chain: DemoChain): Promise<void> {
    app = boot(chain, { stay: true });
    await flush();
    buttonByText(app.root, t('sent.nav')).click();
}

describe('the summary of a batch on "Gifts sent"', () => {
    it('says what the states tell: taken, wallets, and the most one wallet received; no history read, opened or not', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 5);
        chain.steal(keys[0]!.address, { to: [wallet(0xa1)] });
        chain.steal(keys[1]!.address, { to: [wallet(0xa1)] });
        chain.steal(keys[2]!.address, { to: [wallet(0xb2)] });
        chain.steal(keys[4]!.address, { to: [wallet(0xc3)] });
        const past = vi.spyOn(chain, 'past');
        await openSent(chain);
        const want = `${t('sent.sum.taken', { k: 4, n: 5 })} · ${t('board.wallets', { n: 3 })} · ${t('board.most.one', { m: 2 })}`;
        await until(() => sumText() === want);
        expect(summary().getAttribute('aria-expanded')).toBe('false');
        expect($('.sent-board').hidden).toBe(true);
        summary().click();
        expect(summary().getAttribute('aria-expanded')).toBe('true');
        expect($('.sent-board').hidden).toBe(false);
        await flush();
        // Every taken gift said where it went: nothing more is read, opened or not.
        expect(past).not.toHaveBeenCalled();
        const rows = all('.board-table tbody tr');
        expect(rows).toHaveLength(3);
        expect(rows.map(r => r.querySelector('.board-r')!.textContent)).toEqual(['1', '2', '3']);
        // The wallet that received two is first, with both gifts' XEC.
        expect(rows[0]!.querySelector('.board-n')!.textContent).toBe('2');
        expect(rows[0]!.dataset.many).toBe('yes');
        // Shortened, never the whole address.
        expect(rows[0]!.querySelector('th')!.textContent).toMatch(/^q[a-z0-9]{3}…[a-z0-9]{4}$/);
        expect([...app!.root.querySelectorAll('.board-table th[scope="col"]')].map(x => x.textContent)).toEqual(['#' + t('board.col.rank'), t('board.col.wallet'), t('board.col.gifts'), 'XEC']);
        expect($('.sent-board').textContent).toContain(t('board.note'));
        // The closing lines that are shown: one gift waiting; nothing unread, nothing missing from this browser.
        expect(all('.board-foot > span').filter(x => !x.hidden).map(x => x.textContent)).toEqual([t('board.waiting.one')]);
        expect(app!.root.querySelector('.sent-board a')).toBeNull();
    });

    it('a batch where no wallet received two says no "most"; the summary folds the board away again', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 3);
        chain.steal(keys[0]!.address, { to: [wallet(0xa1)] });
        await openSent(chain);
        await until(() => sumText() === `${t('sent.sum.taken', { k: 1, n: 3 })} · ${t('board.wallets.one')}`);
        summary().click();
        summary().click();
        expect(summary().getAttribute('aria-expanded')).toBe('false');
        expect($('.sent-board').hidden).toBe(true);
    });
});

describe('the board reads histories only once opened, a few at a time', () => {
    it('none before it is opened; then three at a time, and the rows fill in', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 9);
        // Hand sweeps paying two wallets each: one read of the state cannot say where they went.
        keys.forEach((k, i) => chain.steal(k.address, { to: [wallet(0x50 + i), wallet(0x70 + i)] }));
        const real = chain.past!.bind(chain);
        let now = 0;
        let most = 0;
        const past = vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (a: string) => {
            now++;
            most = Math.max(most, now);
            await new Promise(r => setTimeout(r, 15));
            now--;
            return real(a);
        });
        await openSent(chain);
        await until(() => sumText() === `${t('sent.sum.taken', { k: 9, n: 9 })} · ${t('board.later')}`);
        await new Promise(r => setTimeout(r, 50));
        expect(past).not.toHaveBeenCalled();
        summary().click();
        expect(sumText()).toContain(t('board.reading'));
        await until(() => past.mock.calls.length === 9 && now === 0);
        expect(most).toBe(3);
        await until(() => !sumText().includes(t('board.reading')));
        // Each take paid two wallets: unsure, set apart under its label, never ranked.
        expect(sumText()).toBe(`${t('sent.sum.taken', { k: 9, n: 9 })} · ${t('board.wallets', { n: 9 })}`);
        expect(all('.board-asidehead').map(x => x.textContent)).toEqual([t('board.aside.unsure')]);
        expect(all('.board-aside tr[data-n] .board-r').every(c => c.textContent === '')).toBe(true);
        // Eight rows, then the rest at one press.
        expect(all('tr[data-n]')).toHaveLength(BOARD_FIRST_ROWS);
        const more = buttonByText($('.sent-board'), t('sent.group.more', { n: 18 - BOARD_FIRST_ROWS }));
        more.click();
        expect(all('tr[data-n]')).toHaveLength(18);
        expect(more.hidden).toBe(true);
    });

    it('opened with gifts not shown in the list: their states are read then, through the same queue', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 12);
        chain.steal(keys[11]!.address, { to: [wallet(0xa1)] });
        const read = vi.spyOn(chain, 'read');
        await openSent(chain);
        await until(() => sumText().startsWith(t('sent.sum.taken.least', { k: 0, n: 12 })));
        expect(read).toHaveBeenCalledTimes(9);
        summary().click();
        await until(() => sumText() === `${t('sent.sum.taken', { k: 1, n: 12 })} · ${t('board.wallets.one')}`);
        expect(read).toHaveBeenCalledTimes(12);
        expect(all('tr[data-n]')).toHaveLength(1);
        expect($('.sent-board').textContent).toContain(t('board.waiting', { n: 11 }));
    });
});

describe('the board says what it does not know', () => {
    it('"N of M gifts this browser remembers" when records are missing', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 3, 5);
        chain.steal(keys[0]!.address, { to: [wallet(0xa1)] });
        await openSent(chain);
        await until(() => sumText().startsWith(t('sent.sum.taken', { k: 1, n: 3 })));
        summary().click();
        expect($('.sent-board').textContent).toContain(t('board.remembers', { n: 3, m: 5 }));
    });

    it('a history that cannot be read: "not read yet" and "Read again", never "not taken"', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 3);
        chain.steal(keys[0]!.address, { to: [wallet(0xa1), wallet(0xa2)] });
        chain.steal(keys[1]!.address, { to: [wallet(0xb1)] });
        const real = chain.past!.bind(chain);
        let down = true;
        const past = vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (a: string) => {
            if (down) throw new Error('down');
            return real(a);
        });
        await openSent(chain);
        await until(() => sumText().endsWith(t('board.later')), 3000).catch(e => {
            throw new Error(`${String(e)}: ${sumText()}`);
        });
        summary().click();
        await until(() => sumText().endsWith(t('board.unread', { n: 1 })), 3000).catch(e => {
            throw new Error(`${String(e)}: ${sumText()}`);
        });
        expect(sumText()).toBe(`${t('sent.sum.taken', { k: 2, n: 3 })} · ${t('board.wallets.least.one')} · ${t('board.unread', { n: 1 })}`);
        const foot = $('.board-foot');
        expect(foot.textContent).toContain(t('board.unread', { n: 1 }));
        expect(foot.textContent).toContain(t('board.waiting.one'));
        // One way to read again at a time: the board's while it is open, the card's while it is folded.
        const agains = (): string[] =>
            all<HTMLButtonElement>('button')
                .filter(b => !b.hidden && b.closest('[hidden]') === null && (b.textContent === t('board.again') || b.textContent === t('sent.status.read')))
                .map(b => b.textContent ?? '');
        expect(agains()).toEqual([t('board.again')]);
        summary().click();
        await flush();
        expect(agains()).toEqual([t('sent.status.read')]);
        summary().click();
        await flush();
        expect(agains()).toEqual([t('board.again')]);
        // The summary is said to a screen reader from outside the button, once whole.
        expect($('.sent-sum [role="status"]')).toBeNull();
        expect($('.sent-group > [role="status"]').textContent).toBe(sumText().trim());
        down = false;
        buttonByText(foot, t('board.again')).click();
        await until(() => sumText() === `${t('sent.sum.taken', { k: 2, n: 3 })} · ${t('board.wallets', { n: 2 })}`, 3000).catch(e => {
            throw new Error(`${String(e)}: ${sumText()}`);
        });
        expect(past).toHaveBeenCalledTimes(2);
        expect(all('.board-grp').every(x => x.hidden)).toBe(true);
    });
});

describe('what the summary leaves out, and when the board stops', () => {
    it('gifts back to the wallet that paid are never "wallets" nor "1 wallet received N"; no wallet part when there is none', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 3);
        // The demo's funding is paid from the wallet of twenty zero bytes: each take pays it and one more wallet.
        for (const k of keys) chain.steal(k.address, { to: [wallet(0x00), wallet(0xa1)] });
        await openSent(chain);
        await until(() => sumText().endsWith(t('board.later')));
        summary().click();
        await until(() => !sumText().includes(t('board.reading')));
        expect(sumText()).toBe(t('sent.sum.taken', { k: 3, n: 3 }));
        expect(all('.board-asidehead').map(x => x.textContent)).toEqual([t('board.aside.unsure'), t('board.aside.payer')]);
    });

    it('a plain take back to the wallet that paid: set apart, and never one of the wallets; its funding read once', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 3);
        // The demo's funding is paid from the wallet of twenty zero bytes.
        chain.steal(keys[0]!.address, { to: [wallet(0x00)] });
        chain.steal(keys[1]!.address, { to: [wallet(0xa1)] });
        chain.steal(keys[2]!.address, { to: [wallet(0x00)] });
        const detail = vi.spyOn(chain as Required<DemoChain>, 'detail');
        const past = vi.spyOn(chain as Required<DemoChain>, 'past');
        await openSent(chain);
        // Folded, once every state is read: the wallet part counts the receiver alone.
        await until(() => sumText() === `${t('sent.sum.taken', { k: 3, n: 3 })} · ${t('board.wallets.one')}`);
        // Each gift of the demo is funded on its own: one read for each funding, and none twice.
        expect(new Set(detail.mock.calls.map(c => c[0])).size).toBe(detail.mock.calls.length);
        expect(detail.mock.calls).toHaveLength(3);
        summary().click();
        await flush();
        expect(all('.board-asidehead').map(x => x.textContent)).toEqual([t('board.aside.payer')]);
        expect(all('tr[data-n] .board-n').map(x => x.textContent)).toEqual(['1', '2']);
        expect(detail).toHaveBeenCalledTimes(3);
        expect(past).not.toHaveBeenCalled();
    });

    it('a funding that cannot be read: the take ranks as its state says', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 2);
        chain.steal(keys[0]!.address, { to: [wallet(0x00)] });
        chain.steal(keys[1]!.address, { to: [wallet(0x00)] });
        vi.spyOn(chain as Required<DemoChain>, 'detail').mockRejectedValue(new Error('offline'));
        await openSent(chain);
        await until(() => sumText() === `${t('sent.sum.taken', { k: 2, n: 2 })} · ${t('board.wallets.one')} · ${t('board.most.one', { m: 2 })}`);
    });

    it('a folded card of more gifts than it shows reads no funding', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 12);
        for (const k of keys) chain.steal(k.address, { to: [wallet(0xa1)] });
        const detail = vi.spyOn(chain as Required<DemoChain>, 'detail');
        await openSent(chain);
        await until(() => sumText().endsWith(t('board.later')));
        await new Promise(r => setTimeout(r, 50));
        expect(detail).not.toHaveBeenCalled();
    });

    it('once opened, the states it reads make "Still in the packages" exact', async () => {
        const chain = createDemoChain();
        batch(chain, 12);
        await openSent(chain);
        const total = (): string => $('.sent-total').textContent ?? '';
        await until(() => total() === t('sent.group.holds.least', { amount: formatXec(9n * 200_000n, 'en') }));
        summary().click();
        await until(() => total() === t('sent.group.holds', { amount: formatXec(12n * 200_000n, 'en') }));
    });

    it('a card that is gone reads nothing more: queued histories are never asked of the chain', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 9);
        keys.forEach((k, i) => chain.steal(k.address, { to: [wallet(0x50 + i), wallet(0x70 + i)] }));
        const real = chain.past!.bind(chain);
        const past = vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (a: string) => {
            await new Promise(r => setTimeout(r, 40));
            return real(a);
        });
        await openSent(chain);
        await until(() => sumText().endsWith(t('board.later')));
        summary().click();
        await until(() => past.mock.calls.length === 3);
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        buttonByText(app!.root, t('sent.group.forget')).click();
        await new Promise(r => setTimeout(r, 300));
        expect(past).toHaveBeenCalledTimes(3);
    });
});

describe('a card drawn anew while its board reads', () => {
    it('45 gifts: away to the shelf and back mid-read: nothing "not read yet", and hardly a read more than needed', async () => {
        const chain = createDemoChain();
        const keys = batch(chain, 45, 45, 60);
        // Every other gift taken by a hand sweep (its history must be read), the rest by one wallet each.
        keys.forEach((k, i) => chain.steal(k.address, { to: i % 2 === 0 ? [wallet(0x10 + i), wallet(0x90 + i)] : [wallet(0x10 + i)] }));
        const realRead = chain.read.bind(chain);
        const realPast = chain.past!.bind(chain);
        const slow = (ms: number) => new Promise(r => setTimeout(r, ms));
        const read = vi.spyOn(chain, 'read').mockImplementation(async (a: string) => {
            await slow(40);
            return realRead(a);
        });
        const past = vi.spyOn(chain as Required<DemoChain>, 'past').mockImplementation(async (a: string) => {
            await slow(5);
            return realPast(a);
        });
        await openSent(chain);
        await until(() => sumText().startsWith(t('sent.sum.taken.least', { k: 9, n: 45 })));
        summary().click();
        await until(() => read.mock.calls.length >= 12);
        // Mid-read: to the shelf and back. The old card is gone; the new one opens its board again.
        $<HTMLButtonElement>('.home-back').click();
        await flush();
        buttonByText(app!.root, t('sent.nav')).click();
        await until(() => $('.sent-sum') !== null);
        summary().click();
        await until(() => sumText() === `${t('sent.sum.taken', { k: 45, n: 45 })} · ${t('board.wallets', { n: 45 })}`, 15_000).catch(e => {
            throw new Error(`${String(e)}: ${sumText()}`);
        });
        expect(sumText()).not.toContain(t('board.unread', { n: 1 }).replace('1', ''));
        expect(all('.board-grp').every(x => x.hidden)).toBe(true);
        expect(all<HTMLButtonElement>('button').filter(b => b.textContent === t('sent.status.read') && !b.hidden)).toHaveLength(0);
        // The new card asks again only what the old one had not begun (and re-reads its own nine rows once).
        expect(read.mock.calls.length).toBeLessThanOrEqual(45 + 9 + 3);
        expect(past.mock.calls.length).toBeLessThanOrEqual(23 + 3);
    }, 30_000);
});

describe('a timed gift: both of its places, from the key its take revealed', () => {
    const key = deriveKey(new Uint8Array(16).fill(77));
    const lock = lockedPlace(key, T_2027);
    const plain = plainPlace(key);
    const PAYER = wallet(0x11);
    const ALICE = wallet(0xa1);
    const id = (n: number): string => n.toString(16).padStart(64, '0');
    const push = (b: Uint8Array): string => b.length.toString(16).padStart(2, '0') + hex(b);
    const sig = new Uint8Array(65).fill(0x30);
    // Paid at its lock place by the giver, and by mistake at its plain address too; taken from both in one go.
    const f1: TxDetail = { txid: id(1), time: 100, inputs: [PAYER], prevOuts: [null], outputs: [{ sats: 10_000n, script: lock.script }] };
    const f2: TxDetail = { txid: id(2), time: 101, inputs: [PAYER], prevOuts: [null], outputs: [{ sats: 5_000n, script: plain.script }] };
    const take: TxDetail = {
        txid: id(3),
        time: 200,
        inputs: [lock.script, plain.script],
        prevOuts: [
            { txid: id(1), outIdx: 0 },
            { txid: id(2), outIdx: 0 },
        ],
        unlocks: [push(sig) + push(lock.redeem!), push(sig) + push(key.pk)],
        outputs: [{ sats: 14_700n, script: ALICE }],
    };

    it('the plain address is found from the lock script the take revealed, and checked against the lock place', async () => {
        expect(await plainOfTimed([take, f1], lock.script)).toBe(plain.script);
        // A lock script that is not this place's is not believed.
        const other = lockedPlace(deriveKey(new Uint8Array(16).fill(78)), T_2027);
        expect(await plainOfTimed([{ ...take, unlocks: [push(sig) + push(other.redeem!), ''] }], lock.script)).toBeNull();
        expect(await plainOfTimed([{ ...take, unlocks: undefined } as TxDetail], lock.script)).toBeNull();
        expect(await plainOfTimed([f1], lock.script)).toBeNull();
        // No hashing in this browser (`crypto.subtle` is missing off https): the lock place is read alone.
        vi.stubGlobal('crypto', {});
        try {
            expect(await plainOfTimed([take, f1], lock.script)).toBeNull();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('both histories are merged: the take from both places is one normal take, ranked', async () => {
        const histories = new Map<string, TxDetail[]>([
            [lock.address, [take, f1]],
            [plain.address, [take, f2]],
        ]);
        const past = vi.fn(async (a: string) => histories.get(a) ?? []);
        const known = new Map<string, PackageState | null>([[lock.address, { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true, takenAt: 200 }]]);
        const button = document.createElement('button');
        const words = document.createElement('span');
        const panel = document.createElement('div');
        panel.hidden = true;
        sentBoard(button, words, panel, { gifts: [{ address: lock.address, timed: true }], total: 1, known, read: async () => known.get(lock.address)!, past, takes: new Map<string, Promise<GiftTakes>>(), changed: () => {}, alive: () => true });
        expect(words.textContent).toBe(` · ${t('board.later')}`);
        expect(past).not.toHaveBeenCalled();
        button.click();
        for (let i = 0; i < 50 && words.textContent!.includes(t('board.reading')); i++) await new Promise(r => setTimeout(r, 10));
        expect(past.mock.calls.map(c => c[0])).toEqual([lock.address, plain.address]);
        expect(words.textContent).toBe(` · ${t('board.wallets.one')}`);
        const rows = [...panel.querySelectorAll('tr[data-n]')];
        expect(rows).toHaveLength(1);
        expect(rows[0]!.querySelector('.board-r')!.textContent).toBe('1');
        expect(rows[0]!.querySelector('.board-x')!.textContent).toBe(formatXec(14_700n, 'en'));
        expect(panel.querySelector('.board-aside')).toBeNull();
    });
});

describe('gifts taken together, on the board of one batch', () => {
    const PAYER = wallet(0x11);
    const GIVER = wallet(0xd1);
    const ALICE = wallet(0xa1);
    const id = (n: number): string => n.toString(16).padStart(64, '0');
    const places = [0, 1, 2, 3].map(i => plainPlace(deriveKey(new Uint8Array(16).fill(90 + i))));
    const fund = (i: number): TxDetail => ({ txid: id(10 + i), time: 100 + i, inputs: [PAYER], prevOuts: [null], outputs: [{ sats: 10_000n, script: places[i]!.script }] });
    // Three gifts in one transaction to one wallet, and the fourth taken alone to another.
    const sweep: TxDetail = {
        txid: id(20),
        time: 300,
        inputs: [0, 1, 2].map(i => places[i]!.script),
        prevOuts: [0, 1, 2].map(i => ({ txid: id(10 + i), outIdx: 0 })),
        outputs: [{ sats: 29_500n, script: GIVER }],
    };
    const alone: TxDetail = { txid: id(21), time: 200, inputs: [places[3]!.script], prevOuts: [{ txid: id(13), outIdx: 0 }], outputs: [{ sats: 9_800n, script: ALICE }] };
    const histories = new Map<string, TxDetail[]>([...[0, 1, 2].map(i => [places[i]!.address, [sweep, fund(i)]] as [string, TxDetail[]]), [places[3]!.address, [alone, fund(3)]]]);
    const takenState: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true, takenAt: 300 };

    async function open(most?: number, h = histories): Promise<{ words: HTMLElement; panel: HTMLElement }> {
        const known = new Map<string, PackageState | null>(places.map(p => [p.address, takenState]));
        const button = document.createElement('button');
        const words = document.createElement('span');
        const panel = document.createElement('div');
        panel.hidden = true;
        document.body.append(button, panel);
        sentBoard(button, words, panel, {
            gifts: places.map(p => ({ address: p.address, timed: false })),
            total: 4,
            most,
            known,
            read: async a => known.get(a)!,
            past: async a => h.get(a) ?? [],
            takes: new Map<string, Promise<GiftTakes>>(),
            changed: () => {},
            alive: () => true,
        });
        button.click();
        for (let i = 0; i < 50 && words.textContent!.includes(t('board.reading')); i++) await new Promise(r => setTimeout(r, 10));
        return { words, panel };
    }
    const heads = (panel: HTMLElement): string[] => [...panel.querySelectorAll('.board-asidehead')].map(x => x.textContent ?? '');
    const rowsOf = (panel: HTMLElement): string[][] => [...panel.querySelectorAll('tr[data-n]')].map(r => [r.querySelector('.board-r')!.textContent!, r.querySelector('.board-n')!.textContent!, r.querySelector('.board-x')!.textContent!]);

    it('of a guarded batch: set apart under their own head, counted once, and for no wallet', async () => {
        const { words, panel } = await open(2);
        expect(words.textContent).toBe(` · ${t('board.wallets.one')}`);
        expect(heads(panel)).toEqual([t('board.aside.sweep')]);
        // Each gift is credited with its own money the transaction moved, as on any board.
        expect(rowsOf(panel)).toEqual([
            ['1', '1', formatXec(9_800n, 'en')],
            ['', '3', formatXec(30_000n, 'en')],
        ]);
        // The head of a group of rows.
        expect(panel.querySelector('.board-asidehead')!.getAttribute('scope')).toBe('rowgroup');
    });

    it('of a guarded batch, taken together back to the wallet that paid: set apart as that, as the gift link\'s own board says', async () => {
        const back: TxDetail = { ...sweep, outputs: [{ sats: 29_500n, script: PAYER }] };
        const { words, panel } = await open(2, new Map([...histories].map(([a, x]) => [a, x[0] === sweep ? [back, x[1]!] : x])));
        expect(heads(panel)).toEqual([t('board.aside.payer')]);
        expect(rowsOf(panel).map(r => r[1])).toEqual(['1', '3']);
        expect(words.textContent).toBe(` · ${t('board.wallets.one')}`);
    });

    it('of any other batch, or of a guarded one whose rule hands one network as many: as before, unsure, and its wallet counted', async () => {
        for (const most of [undefined, 3]) {
            const { words, panel } = await open(most);
            expect(words.textContent).toBe(` · ${t('board.wallets', { n: 2 })} · ${t('board.most.one', { m: 3 })}`);
            expect(heads(panel)).toEqual([t('board.aside.unsure')]);
            expect(rowsOf(panel).map(r => r[1])).toEqual(['1', '3']);
        }
    });
    it('the keyboard stays on the same wallet when an answer moves its row', async () => {
        const BOB = wallet(0xb2);
        // The first gift's state says where it went; the next two only their histories tell, both to BOB, who will rank first.
        const toBob = (i: number): TxDetail => ({ txid: id(30 + i), time: 200, inputs: [places[i]!.script], prevOuts: [{ txid: id(10 + i), outIdx: 0 }], outputs: [{ sats: 9_900n, script: BOB }] });
        const known = new Map<string, PackageState | null>([
            [places[0]!.address, { ...takenState, takenBy: { script: ALICE, sats: 9_800n } }],
            [places[1]!.address, takenState],
            [places[2]!.address, takenState],
        ]);
        let go: () => void = () => {};
        const gate = new Promise<void>(r => (go = r));
        const button = document.createElement('button');
        const words = document.createElement('span');
        const panel = document.createElement('div');
        panel.hidden = true;
        document.body.append(button, panel);
        sentBoard(button, words, panel, {
            gifts: places.slice(0, 3).map(p => ({ address: p.address, timed: false })),
            total: 3,
            known,
            read: async a => known.get(a)!,
            past: async a => {
                await gate;
                const i = places.findIndex(p => p.address === a);
                return [toBob(i), fund(i)];
            },
            takes: new Map<string, Promise<GiftTakes>>(),
            changed: () => {},
            alive: () => true,
        });
        button.click();
        const rows = (): HTMLElement[] => [...panel.querySelectorAll<HTMLElement>('tr[data-n]')];
        expect(rows()).toHaveLength(1);
        const name = rows()[0]!.querySelector('th')!.textContent;
        rows()[0]!.focus();
        go();
        for (let i = 0; i < 50 && rows().length < 2; i++) await new Promise(r => setTimeout(r, 10));
        await new Promise(r => setTimeout(r, 30));
        const at = (document.activeElement as HTMLElement).closest('tr')!;
        expect(at.querySelector('th')!.textContent).toBe(name);
        expect(at.dataset.n).toBe('1');
    });
});

describe('the fundings a batch\'s states name', () => {
    it('are asked as soon as the card says its last state is read, not at the next frame', () => {
        const [x, y] = [plainGift(new Uint8Array(16).fill(7)), plainGift(new Uint8Array(16).fill(8))];
        const taken = (from: string): PackageState => ({ kind: 'taken', xecSats: 0n, hasToken: false, allFinal: true, coins: [], takenBy: { script: wallet(0xa1), sats: 1_000n, from } });
        const known = new Map<string, PackageState | null>([[x.address, taken('aa'.repeat(32))]]);
        const funding = vi.fn(async (_txid: string) => new Set<string>());
        const ctl = sentBoard(document.createElement('button'), document.createElement('span'), document.createElement('div'), {
            gifts: [x, y].map(k => ({ address: k.address, timed: false })),
            total: 2,
            known,
            read: async a => known.get(a)!,
            past: async () => [],
            funding,
            takes: new Map<string, Promise<GiftTakes>>(),
            changed: () => {},
            alive: () => true,
        });
        expect(funding).not.toHaveBeenCalled();
        known.set(y.address, taken('bb'.repeat(32)));
        ctl.refresh();
        expect(funding.mock.calls.map(c => c[0])).toEqual(['aa'.repeat(32), 'bb'.repeat(32)]);
    });
});

describe('the rows of a receivers\' table, drawn again', () => {
    const line = (script: string, rank: number | null, head?: string): TableLine => ({ script, rank, many: false, cells: () => [], ...(head === undefined ? {} : { head }) });
    const A = wallet(0xa1);
    const B = wallet(0xb2);

    it('the keyboard stays on the same wallet when its row moves under another head, and on the same row of a wallet in two', () => {
        const table = document.createElement('table');
        const head = document.createElement('thead');
        document.body.append(table);
        const keys = new WeakMap<Element, string>();
        const focused = (): string => keys.get((document.activeElement as HTMLElement).closest('tr')!)!;
        fillTable(table, head, [line(B, 1), line(A, null, 'Unsure')], 9, 2, keys);
        table.querySelectorAll<HTMLElement>('tr[data-n]')[1]!.focus();
        // Its history read: ranked now.
        fillTable(table, head, [line(A, 1), line(B, 2)], 9, 2, keys);
        expect(focused()).toBe(`:${A}`);
        // In two places, the second focused: it stays there.
        fillTable(table, head, [line(A, 1), line(A, null, 'Unsure')], 9, 2, keys);
        table.querySelectorAll<HTMLElement>('tr[data-n]')[1]!.focus();
        fillTable(table, head, [line(B, 1), line(A, 2), line(A, null, 'Unsure')], 9, 2, keys);
        expect(focused()).toBe(`Unsure:${A}`);
        table.remove();
    });
});

describe('hashing for the safety net', () => {
    it('RIPEMD-160 of the standard vectors, and HASH160 of a key is its plain address hash', async () => {
        const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
        expect(hex(ripemd160(enc('')))).toBe('9c1185a5c5e9fc54612808977ee8f548b2258d31');
        expect(hex(ripemd160(enc('abc')))).toBe('8eb208f7e05d987a9b044a8e98c6b087f15a0bfc');
        expect(hex(ripemd160(enc('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe('12a053384a9c0c88e405a06c27dcf49ada62eb2b');
        expect(hex(ripemd160(enc('1234567890'.repeat(8))))).toBe('9b752e45573d4b39f4dbd3323cab82bf63326bfb');
        const k = deriveKey(new Uint8Array(16).fill(5));
        expect(hex(await hash160(k.pk))).toBe(hex(plainPlace(k).hash));
        expect(hex(await hash160(lockedPlace(k, T_2027).redeem!))).toBe(hex(lockedPlace(k, T_2027).hash));
    });
});
