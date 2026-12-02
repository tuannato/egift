/*
 * A link shared by several, on the receiver: news of a few transactions reads only the places they touch (I3, plan of
 * 2026-12-02, step 3). The bar, its total and its Details list stay live; which gift opens is still chosen from a read
 * of every gift; whatever cannot be told for sure reads every gift.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});

import { buildSweep, createDemoChain, encodeLink, formatXec, newSecret } from '../core';
import type { DemoChain, PackageState, TxDetail } from '../core';
import { t } from '../i18n';
import { WRAPPERS, setOfferForDev } from '../wrappers';
import { boot, flush, resetPage, type Booted } from './testkit';
import { plainGift } from '../core/testkit';
import { makeGroup, note, ticket } from './screens/switch';

let app: Booted | null = null;
beforeEach(() => {
    resetPage('en');
    vi.clearAllMocks();
});
afterEach(() => {
    for (const w of WRAPPERS) setOfferForDev(w.id, null);
    app?.stop();
    app = null;
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    vi.restoreAllMocks();
});

const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
async function until(fn: () => boolean, ms = 10_000): Promise<void> {
    const end = Date.now() + ms;
    while (!fn()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
}
const pillSays = (a: Booted): string | null => {
    const p = main(a).querySelector('.sbar') as HTMLElement | null;
    return p && !p.hidden ? (p.querySelector('.sbar-words')!.textContent ?? '') : null;
};
const left = (k: number, n: number): string => t('pkg.many.left.short', { k, n });
const dest = plainGift(newSecret());

/** A shared link of `n` gifts, each funded; `n` above nine says its count. Reads and details are counted. */
function setup(n: number, funded: (i: number) => boolean = () => true) {
    const chain = createDemoChain({ delayMs: 5 });
    const secret = newSecret();
    const keys = Array.from({ length: n }, (_, i) => plainGift(secret, i));
    keys.forEach((k, i) => funded(i) && chain.fund(k.address, 2_000n + BigInt(i) * 100n));
    const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, ...(n > 9 ? { count: n } : {}), showAmount: true }, location.origin);
    const real = { read: chain.read.bind(chain), detail: chain.detail!.bind(chain) };
    const reads: string[] = [];
    const details: string[] = [];
    chain.read = async (address: string) => {
        reads.push(address);
        return real.read(address);
    };
    chain.detail = async (id: string) => {
        details.push(id);
        return real.detail(id);
    };
    history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
    return { chain, keys, reads, details, real };
}
async function open(chain: DemoChain, n: number, reads: string[]): Promise<{ a: Booted; opened: number; keysLeft: number }> {
    app = boot(chain);
    const a = app;
    await until(() => pillSays(a) === left(n, n));
    await flush(20);
    // The gift on screen reads its own place once more: the place read twice.
    const tally = new Map<string, number>();
    for (const r of reads) tally.set(r, (tally.get(r) ?? 0) + 1);
    const opened = [...tally.entries()].sort((x, y) => y[1] - x[1])[0]![0];
    return { a, opened: [...tally.keys()].indexOf(opened), keysLeft: n };
}
/** Someone else takes gift `i` home: a real sweep, broadcast. */
async function takeOf(s: ReturnType<typeof setup>, i: number): Promise<string> {
    const k = s.keys[i]!;
    const st = await s.real.read(k.address);
    const sweep = buildSweep({ key: k, place: k.place, coins: st.coins, to: dest.address, marker: 'home' });
    return s.chain.broadcast(sweep.raw);
}
/** The opened gift's index among the keys. */
const openedAt = (s: ReturnType<typeof setup>): number => {
    const tally = new Map<string, number>();
    for (const r of s.reads) tally.set(r, (tally.get(r) ?? 0) + 1);
    const top = [...tally.entries()].sort((x, y) => y[1] - x[1])[0]![0];
    return s.keys.findIndex(k => k.address === top);
};

/** Measured: what `takes` takes by others cost one viewer whose bar is on the page. */
async function measure(n: number, takes = 5): Promise<{ reads: number; details: number; opened: number }> {
    const s = setup(n);
    const { a } = await open(s.chain, n, s.reads);
    const opened = openedAt(s);
    const r0 = s.reads.length;
    const d0 = s.details.length;
    const victims = s.keys.map((_, i) => i).filter(i => i !== opened).slice(0, takes);
    let k = n;
    for (const i of victims) {
        await takeOf(s, i);
        k--;
        await until(() => pillSays(a) === left(k, n));
        await flush(20);
    }
    return { reads: s.reads.length - r0, details: s.details.length - d0, opened };
}

describe('news of a take reads the places it touched, and the bar stays live', () => {
    it('measured on the demo chain: a take by someone else costs one read and one detail per viewer (9 and 45 gifts)', async () => {
        const out: string[] = [];
        const got: { reads: number; details: number; opened: number }[] = [];
        for (const n of [9, 45]) {
            const m = await measure(n);
            got.push(m);
            out.push(`N=${n}: ${m.reads} reads, ${m.details} details for 5 takes (${m.reads / 5} reads + ${m.details / 5} detail per take per viewer)`);
            app?.stop();
            app = null;
            resetPage('en');
        }
        console.log('[measured reads]', out.join(' | '));
        // One read of the place the take emptied; one look at the take itself.
        for (const m of got) expect(m).toEqual({ reads: 5, details: 5, opened: m.opened });
    });

    it('whatever cannot be told for sure reads every gift: a detail that fails, is not known, touches no place of the link, or a steal with no detail', async () => {
        const n = 9;
        const cases: [string, (s: ReturnType<typeof setup>) => void, (s: ReturnType<typeof setup>, i: number) => Promise<unknown>][] = [
            ['throws', s => void (s.chain.detail = async () => Promise.reject(new Error('offline'))), takeOf],
            ['null', s => void (s.chain.detail = async () => null), takeOf],
            ['touches none', s => void (s.chain.detail = async (): Promise<TxDetail> => ({ inputs: ['76a914' + '11'.repeat(20) + '88ac'], outputs: [{ sats: 1n, script: '76a914' + '22'.repeat(20) + '88ac' }] })), takeOf],
            ['an unknown script beside a known one', s => void (s.chain.detail = async id => {
                const d = await s.real.detail(id);
                return d && { ...d, inputs: [...d.inputs, ''] };
            }), takeOf],
            ['a steal', () => {}, async (s, i) => s.chain.steal(s.keys[i]!.address)],
        ];
        for (const [why, rig, act] of cases) {
            const s = setup(n);
            const { a } = await open(s.chain, n, s.reads);
            const opened = openedAt(s);
            rig(s);
            const r0 = s.reads.length;
            await act(s, opened === 1 ? 2 : 1);
            await until(() => pillSays(a) === left(n - 1, n));
            await flush(20);
            const asked = new Set(s.reads.slice(r0));
            expect(asked.size, why).toBe(n);
            app?.stop();
            app = null;
            resetPage('en');
        }
    });

    it('"at least" does not stick: news while the first look is under way still ends with every place read', async () => {
        const n = 45;
        const s = setup(n);
        let open3 = 3;
        let release: () => void = () => {};
        const gate = new Promise<void>(r => (release = r));
        const counted = s.chain.read;
        s.chain.read = async (address: string) => {
            // A place read once is answered at once (the gift's own screen reads its own place again).
            if (!s.reads.includes(address) && open3-- <= 0) await gate;
            return counted(address);
        };
        app = boot(s.chain);
        const a = app;
        await until(() => pillSays(a) === t('pkg.bar.left.least', { k: 1 }));
        // Someone takes a gift while most places are still being read: the news supersedes the first look.
        const first = s.keys.findIndex(k => s.reads.includes(k.address));
        const other = s.keys.findIndex((k, i) => i !== first && !s.reads.includes(k.address));
        await takeOf(s, other);
        await flush(10);
        release();
        await until(() => pillSays(a) === left(n - 1, n));
        // Every place was read, and none twice over by the superseded look beyond those it had begun.
        expect(new Set(s.reads)).toEqual(new Set(s.keys.map(k => k.address)));
    });

    it('a superseded look begins no new read: at most six reads at once, and it stops where it was', async () => {
        const n = 45;
        const s = setup(n);
        const { a } = await open(s.chain, n, s.reads);
        let inFlight = 0;
        let most = 0;
        let hold = true;
        const counted = s.chain.read;
        s.chain.read = async (address: string) => {
            inFlight++;
            most = Math.max(most, inFlight);
            try {
                while (hold) await new Promise(r => setTimeout(r, 5));
                return await counted(address);
            } finally {
                inFlight--;
            }
        };
        // A take whose detail cannot be read: a look of every gift begins; a second one supersedes it.
        const opened = openedAt(s);
        s.chain.detail = async () => null;
        const r0 = s.reads.length;
        await takeOf(s, opened === 3 ? 4 : 3);
        await flush(5);
        expect(inFlight).toBe(3);
        await takeOf(s, opened === 5 ? 6 : 5);
        await flush(5);
        hold = false;
        await until(() => pillSays(a) === left(n - 2, n));
        await flush(20);
        expect(most).toBeLessThanOrEqual(6);
        // The first look read only the three it had begun; the second read every place (two looks of 45 would be 90).
        expect(s.reads.length - r0).toBeLessThanOrEqual(3 + 45);
    });

    it('a look of every gift superseded by a narrow one: the places it had not read yet are read by the narrow one', async () => {
        const n = 9;
        const s = setup(n);
        const { a } = await open(s.chain, n, s.reads);
        const opened = openedAt(s);
        const [z, y] = [7, 5].map(i => (i === opened ? 8 : i)) as [number, number];
        // Z's take cannot be read: every gift is looked at (and held at its first three reads).
        const zk = s.keys[z]!;
        const zSweep = buildSweep({ key: zk, place: zk.place, coins: (await s.real.read(zk.address)).coins, to: dest.address, marker: 'home' });
        s.chain.detail = async id => (id === zSweep.txid ? null : s.real.detail(id));
        let hold = true;
        let started = 0;
        const counted = s.chain.read;
        s.chain.read = async (address: string) => {
            started++;
            while (hold) await new Promise(r => setTimeout(r, 5));
            return counted(address);
        };
        const r0 = s.reads.length;
        await s.chain.broadcast(zSweep.raw);
        await flush(5);
        expect(started).toBe(3);
        // Y's take, told plainly, supersedes it.
        await takeOf(s, y);
        await flush(10);
        hold = false;
        await until(() => pillSays(a) === left(n - 2, n), 3_000);
        expect(s.reads.slice(r0)).toContain(zk.address);
    });

    it('an older read that ends after a newer one never writes over what the newer one saw', async () => {
        const n = 9;
        const s = setup(n);
        const { a } = await open(s.chain, n, s.reads);
        const opened = openedAt(s);
        const [x, y] = s.keys.map((_, i) => i).filter(i => i !== opened) as [number, number];
        const X = s.keys[x]!;
        // A top-up of X, whose read is slow and comes back with what X held before it is taken.
        const before = await s.real.read(X.address);
        let slow: (() => void) | undefined;
        const counted = s.chain.read;
        let firstX = true;
        s.chain.read = async (address: string) => {
            if (address === X.address && firstX) {
                firstX = false;
                const was: PackageState = before;
                await new Promise<void>(r => (slow = r));
                return was;
            }
            return counted(address);
        };
        s.chain.fund(X.address, 1_000n, { tx: { inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: [{ sats: 1_000n, script: X.place.script }] } });
        await until(() => slow !== undefined);
        // X is taken; a newer look reads it taken.
        await takeOf(s, x);
        await until(() => pillSays(a) === left(n - 1, n));
        // The older read now comes back, saying "funded".
        slow!();
        await flush(20);
        // Another take reads only its own place: X is as the newest read saw it.
        await takeOf(s, y);
        await until(() => pillSays(a) === left(n - 2, n), 3_000);
        await flush(20);
        expect(pillSays(a)).toBe(left(n - 2, n));
    });

    it('per-place tickets: a read begun earlier never writes over one begun later (switch.ts helper)', () => {
        const s = setup(3);
        const g = makeGroup(s.chain, [], s.keys.map(k => k.place), false);
        const older = ticket();
        const newer = ticket();
        const taken: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
        const funded: PackageState = { kind: 'funded', coins: [], xecSats: 5_000n, hasToken: false, allFinal: true };
        note(g, 0, newer, taken);
        note(g, 0, older, funded);
        expect(g.last[0]).toBe(taken);
        note(g, 0, ticket(), funded);
        expect(g.last[0]).toBe(funded);
    });

    it('news let pass while the page is hidden is read by the next look, however narrow', async () => {
        const n = 9;
        const s = setup(n);
        const { a } = await open(s.chain, n, s.reads);
        const opened = openedAt(s);
        const [x, y] = s.keys.map((_, i) => i).filter(i => i !== opened) as [number, number];
        // Hidden (no event, so no read on return): the news of X's take is let pass.
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        const r0 = s.reads.length;
        await takeOf(s, x);
        await flush(20);
        expect(s.reads.length).toBe(r0);
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        // The next news, of Y alone, reads X too: the bar says both went.
        await takeOf(s, y);
        await until(() => pillSays(a) !== left(n, n), 3_000);
        await flush(20);
        expect(pillSays(a)).toBe(left(n - 2, n));
        expect(new Set(s.reads.slice(r0))).toEqual(new Set([s.keys[x]!.address, s.keys[y]!.address]));
    });

    /** A funding whose detail names the place it pays: its news reads that place alone. */
    const fundSaying = (s: ReturnType<typeof setup>, i: number, sats: bigint, txid?: string): void =>
        s.chain.fund(s.keys[i]!.address, sats, { ...(txid ? { txid } : {}), tx: { inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: [{ sats, script: s.keys[i]!.place.script }] } });

    it('which gift opens is chosen from a read of every gift: news of gift 3 alone, gift 0 funded unheard, opens gift 0', async () => {
        const n = 9;
        const s = setup(n, () => false);
        // The news of gift 0's funding never reaches the page (a message lost on the way).
        const lost = 'ab'.repeat(32);
        const watch = s.chain.watch.bind(s.chain);
        s.chain.watch = (at, onChange) => watch(at, (beat, news) => (news?.txids.includes(lost) ? undefined : onChange(beat, news)));
        app = boot(s.chain);
        const a = app;
        await until(() => main(a).querySelector('.screen-package') !== null && s.reads.length >= n);
        await flush(20);
        const r0 = s.reads.length;
        fundSaying(s, 0, 7_000n, lost);
        fundSaying(s, 3, 3_000n);
        await until(() => main(a).querySelector('.tap') !== null);
        await flush();
        (main(a).querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        expect(main(a).querySelector('.amount-block .amount')?.textContent).toBe(formatXec(7_000n, 'en'));
        expect(new Set(s.reads.slice(r0))).toEqual(new Set(s.keys.map(k => k.address)));
    });

    it('news let pass while a press looks is read by the next look; a place that could not be read is read again by it', async () => {
        const n = 9;
        const s = setup(n, i => i === 0 || i === 1 || i === 5);
        const { a } = await open(s.chain, 3, s.reads);
        // Someone else takes the gift on screen, and no other can be read just then: the taken screen stays, with the
        // slide to the next gift once a later look finds one.
        let failing = true;
        const before = s.chain.read;
        s.chain.read = async (address: string) => {
            if (failing && (address === s.keys[1]!.address || address === s.keys[5]!.address)) throw new Error('offline');
            return before(address);
        };
        await takeOf(s, 0);
        await until(() => main(a).querySelector('.state-title') !== null);
        await flush(20);
        failing = false;
        fundSaying(s, 2, 3_000n);
        await until(() => pillSays(a) === left(3, 4) && main(a).querySelector('.many-more:not([hidden]) .slide-knob') !== null);
        await flush(20);
        // The press's look: gift 1 cannot be read; gift 5 is read as it was before someone takes it; all held a moment.
        const was5 = await s.real.read(s.keys[5]!.address);
        let hold = true;
        let pressed = true;
        const counted = s.chain.read;
        s.chain.read = async (address: string) => {
            if (!pressed) return counted(address);
            while (hold) await new Promise(r => setTimeout(r, 5));
            if (address === s.keys[1]!.address) throw new Error('offline');
            return address === s.keys[5]!.address ? was5 : counted(address);
        };
        (main(a).querySelector('.many-more .slide-knob') as HTMLElement).click();
        await flush(5);
        await takeOf(s, 5);
        await flush(20);
        hold = false;
        await until(() => (main(a).textContent ?? '').includes(t('pkg.neterr')));
        pressed = false;
        await flush(10);
        // News of another place only: the next look reads it, gift 5 let pass and gift 1 not read.
        const r0 = s.reads.length;
        fundSaying(s, 8, 3_000n);
        await until(() => pillSays(a) === left(3, 5), 3_000);
        const asked = new Set(s.reads.slice(r0));
        expect(asked.has(s.keys[5]!.address)).toBe(true);
        expect(asked.has(s.keys[1]!.address)).toBe(true);
    });

    it('a detail that is not known is not kept: the same txid told again is asked about again, and then read narrowly', async () => {
        const n = 9;
        const s = setup(n);
        const { a } = await open(s.chain, n, s.reads);
        const opened = openedAt(s);
        const i = opened === 4 ? 6 : 4;
        const id = 'cd'.repeat(32);
        let first = true;
        const real = s.chain.detail!;
        s.chain.detail = async x => {
            if (x === id && first) {
                first = false;
                return null;
            }
            return real(x);
        };
        let r0 = s.reads.length;
        fundSaying(s, i, 1_000n, id);
        await until(() => s.reads.length - r0 >= n);
        await flush(20);
        expect(pillSays(a)).toBe(left(n, n));
        // The same transaction told again (a follow-up): this time its detail is known.
        r0 = s.reads.length;
        s.chain.fund(s.keys[i]!.address, 1_000n, { txid: id, outIdx: 1, tx: { inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: [{ sats: 1_000n, script: s.keys[i]!.place.script }] } });
        await until(() => s.reads.length > r0);
        await flush(20);
        expect(s.reads.slice(r0)).toEqual([s.keys[i]!.address]);
    });

    it('news of several transactions, one of which names no place of the link: every gift is read', async () => {
        const n = 9;
        const s = setup(n);
        const { a } = await open(s.chain, n, s.reads);
        const opened = openedAt(s);
        const [x, y] = s.keys.map((_, i) => i).filter(i => i !== opened) as [number, number];
        // Let pass while hidden: a payment to X whose detail names some other script (not understood).
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        s.chain.fund(s.keys[x]!.address, 1_000n, { tx: { inputs: ['76a914' + '00'.repeat(20) + '88ac'], outputs: [{ sats: 1_000n, script: '76a914' + '33'.repeat(20) + '88ac' }] } });
        await flush(20);
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        const r0 = s.reads.length;
        await takeOf(s, y);
        await until(() => pillSays(a) === left(n - 1, n), 3_000);
        await flush(20);
        expect(new Set(s.reads.slice(r0)).size).toBe(n);
    });

    it('a place read taken by an older read than the newest is not set aside as taken: a later take there is still read', async () => {
        const n = 45;
        const s = setup(n);
        const { a } = await open(s.chain, n, s.reads);
        const opened = openedAt(s);
        const x = opened === 7 ? 8 : 7;
        const X = s.keys[x]!;
        // The first read of X after this is slow, and says "taken" (an answer from a node that lags the other way).
        const taken: PackageState = { kind: 'taken', coins: [], xecSats: 0n, hasToken: false, allFinal: true };
        let slow: (() => void) | undefined;
        let once = true;
        const counted = s.chain.read;
        s.chain.read = async (address: string) => {
            if (address === X.address && once) {
                once = false;
                await new Promise<void>(r => (slow = r));
                return taken;
            }
            return counted(address);
        };
        fundSaying(s, x, 1_000n);
        await until(() => slow !== undefined);
        // A newer look reads X as it is: funded.
        fundSaying(s, x, 1_000n);
        await flush(30);
        slow!();
        await flush(20);
        expect(pillSays(a)).toBe(left(n, n));
        // X is taken: its news is read.
        await takeOf(s, x);
        await until(() => pillSays(a) === left(n - 1, n), 3_000);
    });
});
