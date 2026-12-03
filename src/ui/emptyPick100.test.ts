/*
 * A shared link of more than nine gifts opened while it holds nothing yet, then funded in one payment (step 4c, R1,
 * 3 Dec 2026). The screen stood on gift 0 ("nothing here yet"); when the gifts arrive, the gift that opens is chosen
 * by chance among those there, as on arrival, not gift 0 for everyone who waited. On the real chain client with a
 * fake node a few ms away: the bug only shows with read latency (gift 0's own screen reads one place, the link reads
 * a hundred).
 *
 * Never moved: a gift the person began to open (or anything else begun on it), nor while another gift is being taken.
 * Links of nine or fewer open the first gift there, as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WsMsgClient } from 'chronik-client';

const force = vi.hoisted(() => ({ switching: false }));

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: fakeMountStage };
});
vi.mock('./screens/switch', async orig => {
    const real = await orig<typeof import('./screens/switch')>();
    return { ...real, switching: (g: Parameters<typeof real.switching>[0]) => force.switching || real.switching(g) };
});

import { createChronikChain, encodeLink, formatXec, newSecret } from '../core';
import type { Chain, DemoChain } from '../core';
import type { ChronikLike, ChronikTxLike, ChronikUtxoLike, ChronikWsConfigLike } from '../core/chain/chronik';
import { setLang, t } from '../i18n';
import { boot, resetPage, type Booted } from './testkit';
import { plainGift } from '../core/testkit';

let app: Booted | null = null;
afterEach(() => {
    app?.stop();
    app = null;
    force.switching = false;
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const main = (a: Booted) => a.root.querySelector('main') as HTMLElement;
const shown = (a: Booted): string => {
    const copy = main(a).cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[hidden]').forEach(x => x.remove());
    return copy.textContent ?? '';
};
const hex = (n: number, salt: number): string => (n * 7919 + salt).toString(16).padStart(8, '0').repeat(8);
/** Gift i holds this much: the amount shown once it is opened says which gift it is. */
const sats = (i: number): bigint => 5_000n + BigInt(i) * 100n;

describe('an empty large shared link, funded while it is looked at', () => {
    beforeEach(() => {
        resetPage('en');
        vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    });
    async function until(fn: () => boolean, ms = 20_000): Promise<void> {
        for (let waited = 0; !fn(); waited += 10) {
            if (waited > ms) throw new Error('timed out');
            await vi.advanceTimersByTimeAsync(10);
        }
    }

    /** A node far away (4 ms, or `delay` per address); `fund` pays every place in one transaction. */
    function node(scripts: readonly string[], addresses: readonly string[]) {
        const utxos = new Map<string, ChronikUtxoLike[]>();
        const past = new Map<string, ChronikTxLike[]>();
        const txs = new Map<string, ChronikTxLike>();
        const sockets: { config: ChronikWsConfigLike; subs: Set<string> }[] = [];
        const ctl = { delay: (_a: string): number => 4 };
        const later = <T>(ms: number, v: () => T): Promise<T> => new Promise((ok, no) => setTimeout(() => {
            try {
                ok(v());
            } catch (e) {
                no(e);
            }
        }, ms));
        const client: ChronikLike = {
            address: a => ({
                utxos: () => later(ctl.delay(a), () => ({ utxos: utxos.get(a) ?? [] })),
                history: () => later(4, () => ({ txs: past.get(a) ?? [], numTxs: (past.get(a) ?? []).length })),
            }),
            broadcastTx: async () => {
                throw new Error('not here');
            },
            tx: id => later(4, () => {
                const tx = txs.get(id);
                if (!tx) throw new Error(`Failed getting /tx/${id}: 404: Transaction ${id} not found in the index`);
                return tx;
            }),
            ws: config => {
                const sock = { config, subs: new Set<string>() };
                sockets.push(sock);
                return { waitForOpen: async () => {}, subscribeToAddress: a => void sock.subs.add(a), close: () => void sockets.splice(sockets.indexOf(sock), 1) };
            },
        };
        let seq = 0;
        /** One transaction paying these places (all, by default). */
        const fund = (idx: readonly number[] = addresses.map((_, i) => i)): string => {
            const tx: ChronikTxLike = { txid: hex(++seq, 7), isFinal: true, timeFirstSeen: 1_700_000_000, inputs: [{ prevOut: { txid: hex(seq, 9), outIdx: 0 }, outputScript: '76a914' + '00'.repeat(20) + '88ac' }], outputs: idx.map(i => ({ sats: sats(i), outputScript: scripts[i]! })) };
            txs.set(tx.txid, tx);
            idx.forEach((i, o) => {
                const a = addresses[i]!;
                past.set(a, [tx, ...(past.get(a) ?? [])]);
                utxos.set(a, [{ outpoint: { txid: tx.txid, outIdx: o }, sats: sats(i), isFinal: true }]);
            });
            return tx.txid;
        };
        /** What a live socket hears of the payment, at every place. */
        const tell = (txid: string): void => {
            for (const s of [...sockets]) if ([...s.subs].some(a => addresses.includes(a))) s.config.onMessage?.({ type: 'Tx', msgType: 'TX_ADDED_TO_MEMPOOL', txid } as WsMsgClient);
        };
        /** The payment is gone from the node as if it never was (dropped from the mempool). */
        const drop = (txid: string): void => {
            txs.delete(txid);
            for (const [a, list] of past) past.set(a, list.filter(x => x.txid !== txid));
            for (const [a, list] of utxos) utxos.set(a, list.filter(u => u.outpoint.txid !== txid));
        };
        return { client, fund, tell, drop, ctl };
    }

    async function open(N: number) {
        resetPage('en');
        const secret = newSecret();
        const keys = Array.from({ length: N }, (_, i) => plainGift(secret, i));
        const n = node(
            keys.map(k => k.place.script),
            keys.map(k => k.address),
        );
        const chain: Chain = createChronikChain({ client: n.client });
        const reads: string[] = [];
        const read = chain.read.bind(chain);
        chain.read = async adr => (reads.push(adr), read(adr));
        const url = encodeLink({ version: 1, secret, wrapper: 'signal', many: true, ...(N > 9 ? { count: N } : {}), showAmount: true }, location.origin);
        history.replaceState(null, '', '/' + url.slice(url.indexOf('#')));
        app = boot(chain as unknown as DemoChain);
        const a = app;
        await until(() => shown(a).includes(t('pkg.empty')));
        await vi.advanceTimersByTimeAsync(2_000);
        return { a, n, keys, reads };
    }
    const tap = (a: Booted): HTMLButtonElement | null => main(a).querySelector('.tap');
    const figure = (a: Booted): string => main(a).querySelector('.amount-block .amount')?.textContent ?? '';
    /** Open the gift on screen and say which one it is, by its amount. */
    async function opened(a: Booted, N: number): Promise<number> {
        tap(a)!.click();
        await until(() => figure(a) !== '');
        const i = Array.from({ length: N }, (_, j) => j).find(j => figure(a) === formatXec(sats(j), 'en'));
        expect(i).toBeDefined();
        return i!;
    }
    /** The funding is seen; the screen has settled on a gift (closed, nothing pressed). */
    async function funded(a: Booted, n: ReturnType<typeof node>, how: 'dead' | 'news'): Promise<void> {
        const txid = n.fund();
        if (how === 'news') n.tell(txid);
        else await vi.advanceTimersByTimeAsync(25_000);
        await until(() => tap(a) !== null && !shown(a).includes(t('pkg.empty')));
        // The look of every gift that chooses (a hundred reads, three at a time).
        await vi.advanceTimersByTimeAsync(3_000);
    }

    it('100 gifts, opened empty and funded in one payment: the gift that opens is one by chance, not gift 0 every time', async () => {
        const got: number[] = [];
        const counts: number[] = [];
        for (let run = 0; run < 8; run++) {
            const { a, n, reads } = await open(100);
            const r0 = reads.length;
            await funded(a, n, run % 2 === 0 ? 'dead' : 'news');
            // One look of every gift chooses; then the chosen gift's own screen reads its place (a dead socket: plus
            // the beat's read of gift 0 that saw the payment).
            counts.push(reads.length - r0);
            got.push(await opened(a, 100));
            a.stop();
            app = null;
        }
        console.log(`[R1] gifts opened after waiting on an empty 100-link: ${got.join(', ')}; reads from the payment to the choice: ${counts.join(', ')}`);
        expect(new Set(got).size).toBeGreaterThan(1);
        expect(got.filter(i => i === 0).length).toBeLessThan(got.length);
    }, 120_000);

    it('100 gifts: a language changed while waiting, and again while the gift is chosen, still opens one by chance', async () => {
        const got: number[] = [];
        for (let run = 0; run < 4; run++) {
            const { a, n, keys } = await open(100);
            setLang('de');
            await vi.advanceTimersByTimeAsync(500);
            setLang('en');
            await vi.advanceTimersByTimeAsync(500);
            expect(shown(a)).toContain(t('pkg.empty'));
            // The other places answer slowly: the language changes while the look that chooses is under way.
            n.ctl.delay = adr => (adr === keys[0]!.address ? 4 : 400);
            const txid = n.fund();
            n.tell(txid);
            await until(() => tap(a) !== null);
            setLang('de');
            await vi.advanceTimersByTimeAsync(50);
            setLang('en');
            n.ctl.delay = () => 4;
            await vi.advanceTimersByTimeAsync(60_000);
            got.push(await opened(a, 100));
            a.stop();
            app = null;
        }
        console.log(`[R1] with a language change: ${got.join(', ')}`);
        expect(new Set(got).size).toBeGreaterThan(1);
    }, 180_000);

    it('100 gifts: gift 0 shown funded and opened by the person before the choice is made is never moved', async () => {
        const { a, n, keys } = await open(100);
        // Gift 0's own screen reads its place fast; every other read (the link's look) is slow.
        let first = true;
        n.ctl.delay = adr => (adr === keys[0]!.address && first ? ((first = false), 4) : 3_000);
        const txid = n.fund();
        n.tell(txid);
        await until(() => tap(a) !== null, 2_000);
        expect(await opened(a, 100)).toBe(0);
        n.ctl.delay = () => 4;
        await vi.advanceTimersByTimeAsync(400_000);
        expect(figure(a)).toBe(formatXec(sats(0), 'en'));
    }, 60_000);

    it('100 gifts: gift 0 shown funded while another gift is being taken home is not moved', async () => {
        const { a, n, keys } = await open(100);
        let first = true;
        n.ctl.delay = adr => (adr === keys[0]!.address && first ? ((first = false), 4) : 1_000);
        const txid = n.fund();
        n.tell(txid);
        await until(() => tap(a) !== null, 2_000);
        force.switching = true;
        await vi.advanceTimersByTimeAsync(20_000);
        force.switching = false;
        n.ctl.delay = () => 4;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(await opened(a, 100)).toBe(0);
    }, 60_000);

    /** Every gift screen that showed a closed gift ready to open, in the order they were seen. */
    async function watchTaps(a: Booted, ms: number): Promise<Element[]> {
        const seen: Element[] = [];
        for (let waited = 0; waited < ms; waited += 10) {
            const at = tap(a)?.closest('section');
            if (at && !seen.includes(at)) seen.push(at);
            await vi.advanceTimersByTimeAsync(10);
        }
        return seen;
    }

    it('100 gifts, news: the link\'s look answers before gift 0\'s own read: gift 0 is never shown ready to open, the gift is one by chance', async () => {
        const got: number[] = [];
        for (let run = 0; run < 6; run++) {
            const { a, n, keys } = await open(100);
            n.ctl.delay = adr => (adr === keys[0]!.address ? 150 : 100);
            n.tell(n.fund());
            const taps = await watchTaps(a, 3_000);
            // One screen ready to open, the chosen one: never gift 0's first, then a swap.
            expect(taps).toHaveLength(1);
            got.push(await opened(a, 100));
            a.stop();
            app = null;
        }
        console.log(`[R1] race (gift 0 slower than the look): ${got.join(', ')}`);
        expect(new Set(got).size).toBeGreaterThan(1);
    }, 120_000);

    it('100 gifts: the slide of gift 0 moved (and let go) while the gift is chosen: gift 0 stays', async () => {
        const { a, n, keys } = await open(100);
        let first = true;
        n.ctl.delay = adr => (adr === keys[0]!.address && first ? ((first = false), 4) : 3_000);
        n.tell(n.fund());
        await until(() => tap(a) !== null, 2_000);
        const screen0 = tap(a)!.closest('section');
        const knob = main(a).querySelector('.invite .slide-knob') as HTMLButtonElement;
        const at = (kind: string, x: number): Event => Object.assign(new Event(kind, { bubbles: true }), { clientX: x, button: 0, pointerId: 1 });
        knob.dispatchEvent(at('pointerdown', 10));
        knob.dispatchEvent(at('pointermove', 12));
        knob.dispatchEvent(at('pointercancel', 10));
        n.ctl.delay = () => 4;
        const taps = await watchTaps(a, 400_000);
        expect(taps).toEqual([screen0]);
        expect(await opened(a, 100)).toBe(0);
    }, 60_000);

    it('100 gifts: a look asked for while another gift is being taken gives up the choice: gift 0 stays, then and later', async () => {
        const { a, n, keys } = await open(100);
        let first = true;
        // The choosing look's first answers come at 3 s; the watch's follow-up look of the news comes at 2 s.
        n.ctl.delay = adr => (adr === keys[0]!.address && first ? ((first = false), 4) : 3_000);
        n.tell(n.fund());
        await until(() => tap(a) !== null, 2_000);
        const screen0 = tap(a)!.closest('section');
        await vi.advanceTimersByTimeAsync(1_000);
        // Another gift is being taken from 1 s to 2.5 s: the follow-up look is not made, and the choice is given up.
        force.switching = true;
        await vi.advanceTimersByTimeAsync(1_500);
        force.switching = false;
        n.ctl.delay = () => 4;
        const taps = await watchTaps(a, 400_000);
        expect(taps).toEqual([screen0]);
        expect(await opened(a, 100)).toBe(0);
    }, 60_000);

    it('100 gifts: the payment dropped while the gift is chosen: the screen waits again, and a later gift (57) is shown', async () => {
        const { a, n, keys } = await open(100);
        let first = true;
        n.ctl.delay = adr => (adr === keys[0]!.address && first ? ((first = false), 4) : 1_000);
        const txid = n.fund();
        n.tell(txid);
        await until(() => tap(a) !== null, 2_000);
        n.drop(txid);
        n.ctl.delay = adr => (adr === keys[0]!.address ? 4 : 1_000);
        // Gift 0's own beat reads it empty again.
        await until(() => shown(a).includes(t('pkg.empty')), 30_000);
        n.ctl.delay = () => 4;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(shown(a)).toContain(t('pkg.empty'));
        // Gift 57 alone is paid, with no word from the socket: the link's own look finds it (every 4th beat).
        n.fund([57]);
        await vi.advanceTimersByTimeAsync(110_000);
        await until(() => tap(a) !== null, 5_000);
        expect(await opened(a, 100)).toBe(57);
    }, 60_000);

    it('9 gifts, opened empty and funded: gift 0, the first there, opens as before', async () => {
        for (let run = 0; run < 3; run++) {
            const { a, n } = await open(9);
            await funded(a, n, run % 2 === 0 ? 'dead' : 'news');
            expect(await opened(a, 9)).toBe(0);
            a.stop();
            app = null;
        }
    }, 60_000);
});
