/*
 * The funding screen of a big package (45 and 100 gifts) while nothing is funded: thin rounds (step 4c, 3 Dec 2026).
 * The first round of a screen, every fourth round and the round the split waits for read every gift; the others read
 * only the first gift of each block the package would be split into (12 at 100, 5 at 45), and, once split, every gift
 * of a payment a wallet was opened with. Anything funded makes the round whole. The watch's slow beat starts no
 * round (the screen's own timer reads); news does. Fake timers, a demo chain whose socket is dead unless told.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { createDemoChain, deriveKey, encodeLink, newSecret, paymentSizes, plainPlace, splitHeads } from '../core';
import type { DemoChain } from '../core';
import { t } from '../i18n';
import type { Ctx } from './ctx';
import { mountCreated } from './screens/all';
import { setBatch } from './session';
import type { BatchGift, MadeBatch } from './session';
import { buttonByText, resetPage } from './testkit';

let stop: (() => void) | null = null;
let root: HTMLElement | null = null;
beforeEach(() => {
    resetPage('en');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
});
afterEach(() => {
    stop?.();
    stop = null;
    root?.remove();
    root = null;
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/** Let every read and paint that is due finish, without moving the clock. */
const settle = async (): Promise<void> => {
    for (let i = 0; i < 30; i++) await vi.advanceTimersByTimeAsync(0);
};
const text = (): string => root!.textContent ?? '';
const giver = '76a914' + '11'.repeat(20) + '88ac';
let txSeq = 0;

interface Screen {
    chain: DemoChain;
    gifts: BatchGift[];
    batch: MadeBatch;
    /** Every gift read, by its index, in order. */
    reads: number[];
    /** What the screen's watches would hear: the slow beat (true) or news (false). */
    hear: (beat: boolean) => void;
    /** Read a gift fails while this says so. */
    failing: Set<number>;
    /** The reads of the next timer round (`ms` of the clock moved on). */
    round: (ms?: number) => Promise<number[]>;
}

/** A batch of `n` on one link, saved, its screen mounted. The socket hears nothing: `hear` says what it would. */
async function screen(n: number, extra: Partial<MadeBatch> = {}): Promise<Screen> {
    const secret = newSecret();
    const gifts: BatchGift[] = Array.from({ length: n }, (_, i) => {
        const key = deriveKey(secret, i);
        return { name: '', key, place: plainPlace(key), sats: 2_000n };
    });
    const link = encodeLink({ version: 1, secret, wrapper: 'snowbox', many: true, count: n }, location.origin);
    const batch: MadeBatch = { kind: 'open', gifts, link, wrapper: 'snowbox', at: 1, saved: true, opened: false, ...extra };
    setBatch(batch);
    const chain = createDemoChain();
    const told: ((beat?: boolean, news?: { txids: string[] }) => void)[] = [];
    chain.watch = (_at, fn) => (told.push(fn), () => void told.splice(told.indexOf(fn), 1));
    const at = new Map(gifts.map((g, i) => [g.place.address, i]));
    const reads: number[] = [];
    const failing = new Set<number>();
    const read = chain.read.bind(chain);
    chain.read = async (address: string) => {
        const i = at.get(address) ?? -1;
        reads.push(i);
        if (failing.has(i)) throw new Error('down');
        return read(address);
    };
    root = document.createElement('div');
    document.body.append(root);
    stop = mountCreated(root, { chain, nav: { toHome() {}, toCreate() {}, toCreated() {} } } as unknown as Ctx);
    await settle();
    const hear = (beat: boolean): void => [...told].forEach(fn => (beat ? fn(true) : fn(false, { txids: ['ee'.repeat(32)] })));
    const round = async (ms = 20_000): Promise<number[]> => {
        const r0 = reads.length;
        await vi.advanceTimersByTimeAsync(ms);
        await settle();
        return reads.slice(r0);
    };
    return { chain, gifts, batch, reads, hear, failing, round };
}

/** One transaction paying these gifts in full, as a wallet sends one request (the detail names every output). */
function payOnce(chain: DemoChain, gifts: readonly BatchGift[]): void {
    const txid = (++txSeq).toString(16).padStart(64, 'e');
    const tx = { inputs: [giver], outputs: [...gifts.map(g => ({ sats: g.sats, script: g.place.script })), { sats: 9_999n, script: giver }], height: 900_000 };
    gifts.forEach((g, i) => chain.fund(g.place.address, g.sats, { tx, height: 900_000, txid, outIdx: i }));
}
const sorted = (xs: readonly number[]): number[] => [...xs].sort((a, b) => a - b);

describe('splitHeads', () => {
    it('the first gift of each block of nine at most', () => {
        expect(splitHeads(100)).toEqual([0, 9, 18, 27, 36, 44, 52, 60, 68, 76, 84, 92]);
        expect(splitHeads(45)).toEqual([0, 9, 18, 27, 36]);
        expect(splitHeads(12)).toEqual([0, 6]);
        expect(splitHeads(9)).toEqual([0]);
        expect(splitHeads(0)).toEqual([]);
        // Each head is where a block of paymentSizes(n, 9) begins.
        let at = 0;
        expect(paymentSizes(100, 9).map(s => ((at += s), at - s))).toEqual(splitHeads(100));
    });
});

describe('the funding screen of a big package, nothing funded yet', () => {
    it.each([
        [100, 12],
        [45, 5],
    ])('%i gifts: the first round reads all; then the heads of the blocks (%i), and every 4th round all again', async (n, h) => {
        const s = await screen(n);
        expect(s.reads).toHaveLength(n);
        const counts: number[] = [];
        for (let r = 1; r <= 8; r++) {
            const got = await s.round();
            counts.push(got.length);
            if (got.length === h) expect(sorted(got)).toEqual(splitHeads(n));
            else expect(sorted(got)).toEqual(Array.from({ length: n }, (_, i) => i));
        }
        expect(counts).toEqual([h, h, n, h, h, h, n, h]);
        console.log(`[measured reads, giver, ${n} gifts, nothing funded] first ${n}; rounds every 20 s: ${counts.join(', ')}`);
    });

    it('a watch beat starts no round; news starts one at once; a beat while the timer is not set sets it again', async () => {
        const s = await screen(100);
        const r0 = s.reads.length;
        s.hear(true);
        await settle();
        expect(s.reads.length).toBe(r0);
        s.hear(false);
        await settle();
        // Round 1 of this screen: thin.
        expect(s.reads.length - r0).toBe(12);
        // Put out of sight: the timer is let go, and nothing reads for a minute.
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        const r1 = s.reads.length;
        await vi.advanceTimersByTimeAsync(60_000);
        await settle();
        expect(s.reads.length).toBe(r1);
        // In sight again without the event (it may be missed): the next beat sets the timer, which then reads.
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        s.hear(true);
        await settle();
        expect(s.reads.length).toBe(r1);
        expect((await s.round()).length).toBeGreaterThan(0);
    });

    it('the timer survives a hide and a show: read at once on return, then every 20 s', async () => {
        const s = await screen(100);
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        expect((await s.round(100_000)).length).toBe(0);
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        const r0 = s.reads.length;
        document.dispatchEvent(new Event('visibilitychange'));
        await settle();
        expect(s.reads.length - r0).toBe(12);
        expect((await s.round()).length).toBe(12);
        expect((await s.round()).length).toBe(100);
    });

    it('one payment that left out gift 0: seen as "some" in the round it lands, though that round began thin; then gift 1/100 is the top-up; the split stays shut', async () => {
        const s = await screen(100);
        expect((await s.round()).length).toBe(12);
        payOnce(s.chain, s.gifts.slice(1));
        const got = await s.round();
        expect(text()).toContain(t('batch.status.some', { k: 99, n: 100 }));
        // Gift 0 (a head, read first) empty, 9 found funded: the transaction is read whole, and the round does not go on
        // to the 88 other gifts it pays. Gift 0, which it does not pay, was read in this round.
        expect(sorted(got)).toEqual(splitHeads(100));
        // The round soon after (1.5 s) settles it: gift 1/100 asked for alone.
        await vi.advanceTimersByTimeAsync(1_500);
        await settle();
        const top = root!.querySelector('.batch-topup') as HTMLElement;
        expect(top.hidden).toBe(false);
        expect(top.textContent).toContain(t('batch.topup.body', { n: 1 }));
        expect(top.querySelector('.batch-topup-who')!.textContent).toBe('1/100 ' + t('people.nth', { n: 1 }));
        expect((root!.querySelector('.batch-split') as HTMLElement).hidden).toBe(true);
        expect(buttonByText(root!, t('batch.split')).disabled).toBe(true);
    });

    it('one payment that left out gift 5 (no head): the round it lands in reads gift 5 too, and the top-up names it', async () => {
        const s = await screen(100);
        expect((await s.round()).length).toBe(12);
        payOnce(s.chain, s.gifts.filter((_, i) => i !== 5));
        const got = await s.round();
        // Gift 0 found funded: no probes; the transaction read whole pays all but gift 5, which alone is read on.
        expect(sorted(got)).toEqual([0, 5]);
        expect(text()).toContain(t('batch.status.some', { k: 99, n: 100 }));
        await vi.advanceTimersByTimeAsync(1_500);
        await settle();
        expect(root!.querySelector('.batch-topup-who')!.textContent).toBe('6/100 ' + t('people.nth', { n: 6 }));
    });

    it('a gift whose read failed (in a full round) is read again by the next thin round', async () => {
        const s = await screen(100);
        await s.round();
        await s.round();
        s.failing.add(57);
        await s.round();
        s.failing.clear();
        const got = await s.round();
        expect(got).toContain(57);
        expect(sorted(got)).toEqual(sorted([...splitHeads(100), 57]));
    });

    it('an outsider pays gift 57 (no head) before anything else: seen by the 4th round at the latest', async () => {
        const s = await screen(100);
        s.chain.fund(s.gifts[57]!.place.address, 2_000n);
        let seenAt = -1;
        for (let r = 1; r <= 4 && seenAt < 0; r++) {
            await s.round();
            if (text().includes(t('batch.status.some', { k: 1, n: 100 }))) seenAt = r;
        }
        expect(seenAt).toBe(3);
    });
});

describe('the split waits for a whole clean read: thin rounds never stand for one', () => {
    it('opened at once: clean thin rounds keep the split shut; the first round after the 90 s wait is whole and opens it', async () => {
        const s = await screen(100, { opened: true, openedAt: Date.now() });
        const split = buttonByText(root!, t('batch.split'));
        const counts: number[] = [];
        // 20, 40, 60 (the 4th round: whole, but begun before the wait was over), 80 s.
        for (let r = 1; r <= 4; r++) counts.push((await s.round()).length);
        expect(counts).toEqual([12, 12, 100, 12]);
        expect(split.disabled).toBe(true);
        // 100 s: the wait is over, so this round is whole, though it would have been thin.
        expect((await s.round()).length).toBe(100);
        expect(split.disabled).toBe(false);
        // The split may be asked for now: back to thin rounds.
        expect((await s.round()).length).toBe(12);
        expect(split.disabled).toBe(false);
    });

    it('one read failed in the round after the wait: still shut; the next round is whole again and opens it', async () => {
        const s = await screen(100, { opened: true, openedAt: Date.now() });
        const split = buttonByText(root!, t('batch.split'));
        for (let r = 1; r <= 4; r++) await s.round();
        s.failing.add(50);
        expect((await s.round()).length).toBe(100);
        expect(split.disabled).toBe(true);
        s.failing.clear();
        expect((await s.round()).length).toBe(100);
        expect(split.disabled).toBe(false);
    });
});

describe('split into payments of up to nine', () => {
    const blocks = (): HTMLElement[] => [...root!.querySelectorAll<HTMLElement>('.batch-pay')];
    const webOf = (b: HTMLElement): HTMLButtonElement => buttonByText(b, t('created.fund.web'));

    it('a thin round reads the heads and every gift of each payment a wallet was opened with (block 3 here)', async () => {
        const s = await screen(100, { split: true, openedPays: [false, false, true] });
        expect(blocks()).toHaveLength(12);
        const got = await s.round();
        expect(sorted(got)).toEqual(sorted([...splitHeads(100), ...Array.from({ length: 8 }, (_, j) => 19 + j)]));
    });

    it('the long payment lands late, leaving out gift 0: the round turns whole and every block is locked, block 1 too', async () => {
        const s = await screen(100, { split: true });
        expect((await s.round()).length).toBe(12);
        payOnce(s.chain, s.gifts.slice(1));
        await s.round();
        await vi.advanceTimersByTimeAsync(1_500);
        await settle();
        expect(text()).toContain(t('batch.status.some', { k: 99, n: 100 }));
        for (const b of blocks()) expect(webOf(b).disabled).toBe(true);
    });
});

describe('every gift funded: the beat reads nothing, the quiet timer does', () => {
    it('beats for a minute read nothing; the 60 s wait then reads all 100, the next one after 120 s', async () => {
        const s = await screen(100);
        payOnce(s.chain, s.gifts);
        s.hear(false);
        await settle();
        expect(text()).toContain(t('batch.status.all', { n: 100 }));
        // The 20 s timer set before funding fires once more; then the calm waits.
        await s.round();
        const r0 = s.reads.length;
        for (let i = 0; i < 2; i++) {
            s.hear(true);
            await vi.advanceTimersByTimeAsync(25_000);
            await settle();
        }
        s.hear(true);
        await vi.advanceTimersByTimeAsync(9_000);
        await settle();
        expect(s.reads.length).toBe(r0);
        expect((await s.round(1_000)).length).toBe(100);
        // The next wait is 120 s, beats or not.
        for (let i = 0; i < 4; i++) {
            s.hear(true);
            await vi.advanceTimersByTimeAsync(25_000);
            await settle();
        }
        expect(s.reads.length).toBe(r0 + 100);
        expect((await s.round(20_000)).length).toBe(100);
    });
});
