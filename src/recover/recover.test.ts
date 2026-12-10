/**
 * The recovery tool is held to the same fixed vectors as the page's core: for one link of each kind, the address it
 * finds is the pinned one, and the transaction it signs is, byte for byte, the one the core signs.
 *
 * - plain, riddle and shared links: against `before-timed.fixture.json`, written by the code as it stood before
 *   timed gifts (addresses, and the sweep `one`);
 * - a timed link: against the first timed link's address and lock script (`forever.test.ts`, `lock.test.ts`), and
 *   a sweep pinned here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import before from '../core/before-timed.fixture.json';
import { buildGiftSweep, buildSweep, decodeFragment, deriveKey, encodeLink, lockedPlace, plainPlace, riddleRoot } from '../core';
import type { Coin } from '../core';
import { T_2027, readRawTx } from '../core/testkit';
import { createDemoChain } from '../core/chain/demo';
import { rescueLine } from '../core/rescue';
import { buildTakeAll, readLeft } from '../core/takeAll';
import { findGuardedRoot, findGifts, namedByLink, namedPlaces, parseCoins, summaryOf, sweepOf, toHex } from './recover';
import type { Found } from './recover';

const s0 = Uint8Array.from({ length: 16 }, (_, i) => i);
const home = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
const coin = (sats: bigint, n: number, extra: Partial<Coin> = {}): Coin => ({ txid: n.toString(16).padStart(2, '0').repeat(32), outIdx: n % 3, sats, token: false, final: true, ...extra });
const TIMED = 'https://egift.cash/snowbox/#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA';
/** The timed link's sweep of one coin of 10,000 sats to `home`: written by this code on 30 Nov 2026, and held here. */
const TIMED_SWEEP_TXID = '59526a937810a6c1b89dceddbb68c2f33197dd3ecd98c88b5834f96a64a74770';
const TIMED_SWEEP_RAW = '02000000011111111111111111111111111111111111111111111111111111111111111111020000006d41cb98eaa4965594d3f3baa3ce8e70531f61d33336376dcc4c3a69bcf618d1430934d91d3f2c25e5fad8894abfe1fda8e562d6ddc5488871b7a1c842cf86ac03e8412a0480ec366bb1752102dbee19bce4d087a38c108cb8565cfc392795cf3c8b06ecfa08e85dde2995b5a5acfeffffff014e260000000000001976a91488b3cc3b2e591c6424c44f2ee87f7983fbe9af1588ac80ec366b';

async function gifts(link: string, answer?: string): Promise<readonly Found[]> {
    const r = await findGifts(link, answer);
    if (r.kind !== 'gifts') throw new Error('no gifts: ' + r.kind);
    return r.found;
}

describe('the recovery tool, against the fixed vectors', () => {
    it('a plain link: the pinned address, and the very bytes of the core\'s sweep', async () => {
        const found = await gifts(before.links.plain);
        expect(found.map(f => [f.kind, f.place.address])).toEqual([['plain', 'ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e']]);
        const s = sweepOf(found[0]!, [coin(10000n, 0x11)], home);
        expect(toHex(s.raw)).toBe(before.sweeps.one.raw);
        expect(s.txid).toBe(before.sweeps.one.txid);
        // With a token beside the XEC: the core's token sweep, as the page would send it.
        const tok = coin(546n, 0x14, { token: true, tokenInfo: { tokenId: 'a1'.repeat(32), kind: 'alp', atoms: 12550n, baton: false } });
        expect(toHex(sweepOf(found[0]!, [coin(10000n, 0x11), tok], home).raw)).toBe(before.sweeps.alp.raw);
        // The link pasted with or without its address, or as the fragment alone.
        for (const form of [before.links.plain.slice(before.links.plain.indexOf('#')), ' ' + before.links.plain + '\n', before.links.plain.slice(before.links.plain.indexOf('#') + 1)]) {
            expect((await gifts(form))[0]!.place.address).toBe('ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e');
        }
    });

    it('a timed link: the pinned address and lock script, its plain address beside it, and a sweep that carries the lock time', async () => {
        const found = await gifts(TIMED);
        expect(found.map(f => [f.kind, f.place.address])).toEqual([
            ['timed', 'ecash:pzzd86xy5rks5vfqz2p9ehum5fu7gam48cff9dea0s'],
            ['plain', 'ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e'],
        ]);
        expect(toHex(found[0]!.place.redeem!)).toBe('0480ec366bb1752102dbee19bce4d087a38c108cb8565cfc392795cf3c8b06ecfa08e85dde2995b5a5ac');
        const s = sweepOf(found[0]!, [coin(10000n, 0x11)], home);
        // The core's own bytes for the same place, coin and destination.
        const key = deriveKey(s0);
        expect(toHex(s.raw)).toBe(toHex(buildSweep({ key, place: lockedPlace(key, T_2027), coins: [coin(10000n, 0x11)], to: home, marker: null }).raw));
        expect(s.txid).toBe(TIMED_SWEEP_TXID);
        expect(toHex(s.raw)).toBe(TIMED_SWEEP_RAW);
        const tx = readRawTx(s.raw);
        expect(tx.locktime).toBe(T_2027);
        expect(tx.inputs.every(i => i.sequence === 0xfffffffe)).toBe(true);
        expect(s.raw.length).toBe(194);
        // Money at the plain address of the same key is swept as a plain gift: the fixture's sweep.
        expect(toHex(sweepOf(found[1]!, [coin(10000n, 0x11)], home).raw)).toBe(before.sweeps.one.raw);
        // It refuses nothing on account of time: the transaction is made long before the lock time, and the network decides.
        expect(Date.now() / 1000).toBeLessThan(T_2027 + 20 * 365 * 86400);
    });

    it('a riddle link: no place without the answer; with it, the pinned address; a wrong answer is told from the link alone when it names its gift', async () => {
        expect((await findGifts(before.links.riddle)).kind).toBe('answer');
        expect((await findGifts(before.links.riddle, '  ')).kind).toBe('answer');
        const found = await gifts(before.links.riddle, 'Mèo');
        expect(found.map(f => f.place.address)).toEqual([before.riddle.keys[0]!.address]);
        // The answer is folded as the page folds it.
        expect((await gifts(before.links.riddle, ' MEO '))[0]!.place.address).toBe(before.riddle.keys[0]!.address);
        const key = deriveKey(Uint8Array.from(before.riddle.root.match(/../g)!.map(h => parseInt(h, 16))));
        expect(toHex(sweepOf(found[0]!, [coin(10000n, 0x11)], home).raw)).toBe(toHex(buildSweep({ key, place: plainPlace(key), coins: [coin(10000n, 0x11)], to: home, marker: null }).raw));
        const spot = await findGifts(before.links.riddleSpot, 'Mèo');
        const wrong = await findGifts(before.links.riddleSpot, 'dog');
        if (spot.kind !== 'gifts' || wrong.kind !== 'gifts') throw new Error('no gifts');
        expect(spot.found.filter(f => namedByLink(spot.link, f)).map(f => f.place.address)).toEqual([before.riddle.keys[0]!.address]);
        expect(wrong.found.filter(f => namedByLink(wrong.link, f))).toEqual([]);
    }, 60000);

    it('one link for several: every place the link may use, in order, with and without a riddle', async () => {
        const open = await gifts(before.links.manyOpen);
        expect(open.length).toBe(9);
        expect(open.slice(0, 3).map(f => f.place.address)).toEqual(before.keys[0]!.map(k => k.address));
        expect(open.map(f => f.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
        expect(toHex(sweepOf(open[0]!, [coin(10000n, 0x11)], home).raw)).toBe(before.sweeps.one.raw);
        const locked = await findGifts(before.links.manySpots, 'Mèo');
        if (locked.kind !== 'gifts') throw new Error('no gifts');
        expect(locked.found.filter(f => namedByLink(locked.link, f)).map(f => f.place.address)).toEqual(before.riddle.keys.map(k => k.address));
    }, 60000);

    it('a link of more than nine gifts lists exactly the places its count says (timed: each with its plain address); one without a count, nine', async () => {
        for (const n of [10, 12, 45, 46, 100]) {
            const link = encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', many: true, count: n }, 'https://egift.cash');
            const found = await gifts(link);
            expect(found.length).toBe(n);
            expect(found.map(f => f.index)).toEqual(Array.from({ length: n }, (_, i) => i));
            expect(found.map(f => f.place.address)).toEqual(Array.from({ length: n }, (_, i) => plainPlace(deriveKey(s0, i)).address));
            // The first three are the very addresses the nine-gift link of the same secret names.
            expect(found.slice(0, 3).map(f => f.place.address)).toEqual(before.keys[0]!.map(k => k.address));
            const timed = await gifts(encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', many: true, count: n, opensAt: T_2027 }, 'https://egift.cash'));
            expect(timed.length).toBe(2 * n);
            expect(timed.filter(f => f.kind === 'timed').map(f => f.place.address)).toEqual(Array.from({ length: n }, (_, i) => lockedPlace(deriveKey(s0, i), T_2027).address));
        }
        expect((await gifts(before.links.manyOpen)).length).toBe(9);
        // A count this tool does not know is a newer page's link: said so, never read as far as it goes.
        const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        expect((await findGifts(`https://egift.cash/#1.96.${b64(s0)}.snowbox.${b64(Uint8Array.from([4, 1, 101]))}`)).kind).toBe('newer');
        expect((await findGifts(`https://egift.cash/#1.96.${b64(s0)}.snowbox.${b64(Uint8Array.from([4, 1, 255]))}`)).kind).toBe('newer');
    }, 60000);

    it('never to a place of the same link: the timed address when the plain one is swept, the reverse, and another gift of a shared link', async () => {
        const found = await gifts(TIMED);
        const code = (run: () => unknown): string => {
            try {
                run();
                return 'signed';
            } catch (e) {
                return (e as { code?: string }).code ?? 'threw';
            }
        };
        const c = [coin(10000n, 0x11)];
        // The plain place swept to the timed address of the same key: the money would go back behind the lock.
        expect(code(() => sweepOf(found[1]!, c, found[0]!.place.address, found))).toBe('bad-address');
        expect(code(() => sweepOf(found[0]!, c, found[1]!.place.address, found))).toBe('bad-address');
        expect(code(() => sweepOf(found[0]!, c, found[0]!.place.address, found))).toBe('bad-address');
        // However the address is spelled.
        expect(code(() => sweepOf(found[1]!, c, found[0]!.place.address.toUpperCase().replace('ECASH:', ''), found))).toBe('bad-address');
        const many = await gifts(before.links.manyOpen);
        expect(code(() => sweepOf(many[0]!, c, many[4]!.place.address, many))).toBe('bad-address');
        expect(code(() => sweepOf(many[0]!, c, home, many))).toBe('signed');
        // A link of 100 (its count, the most): every other gift of it.
        const big = await gifts(encodeLink({ version: 1, secret: s0, wrapper: 'signal', many: true, count: 100 }, 'https://egift.cash'));
        expect(big).toHaveLength(100);
        for (const g of big.slice(1)) expect(code(() => sweepOf(big[0]!, c, g.place.address, big))).toBe('bad-address');
        // A riddle link shared by several that names its gifts: a gift of another answer is one of the link's too.
        const one = await riddleRoot(s0, 'cat');
        const other = await riddleRoot(s0, 'dog');
        const spots = [plainPlace(deriveKey(one, 0)), plainPlace(deriveKey(other, 0))];
        const riddle = encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', riddle: 'Who?', many: true, spots: spots.map(p => p.hash) }, 'https://egift.cash');
        const r = await findGifts(riddle, 'cat');
        if (r.kind !== 'gifts') throw new Error(r.kind);
        expect(namedPlaces(r.link)).toEqual(spots.map(p => p.address));
        expect(code(() => sweepOf(r.found[0]!, c, spots[1]!.address, r.found, namedPlaces(r.link)))).toBe('bad-address');
        expect(code(() => sweepOf(r.found[0]!, c, home, r.found, namedPlaces(r.link)))).toBe('signed');
    }, 60000);

    it('what a signed transaction does is said in figures: XEC, fee, the token it carries; a token coin typed as a plain one shows as "no token"', async () => {
        const [f] = await gifts(before.links.plain);
        const id = 'a1'.repeat(32);
        const whole = parseCoins(`${'11'.repeat(32)}:2:10000\n${'14'.repeat(32)}:2:546:${id}:alp:12550`)!;
        const s = sweepOf(f!, whole, home);
        expect(summaryOf(s, whole, home)).toEqual({ sentSats: s.sentSats, feeSats: s.feeSats, to: home, token: { tokenId: id, atoms: 12550n }, coins: 2, tokenCoins: 1 });
        // The same token coin typed without its token data: spent as XEC, and the summary carries no token.
        const slip = parseCoins(`${'11'.repeat(32)}:2:10000\n${'14'.repeat(32)}:2:546`)!;
        const burnt = summaryOf(sweepOf(f!, slip, home), slip, home);
        expect(burnt.token).toBeUndefined();
        expect(burnt.tokenCoins).toBe(0);
        expect(burnt.coins).toBe(2);
        expect(burnt.sentSats + burnt.feeSats).toBe(10546n);
        // The tool says so in every language (English and Vietnamese checked here), in the offline note and beside the hex.
        const page = readFileSync(join(__dirname, 'main.ts'), 'utf8');
        expect(page.match(/say\('burn'\)/g)?.length).toBe(2);
        const words = readFileSync(join(__dirname, 'text.ts'), 'utf8');
        expect(words).toContain('DESTROYED');
        expect(words).toContain('HUỶ vĩnh viễn');
        expect(page).toContain("code === 'bad-address' ? say('toSelf')");
    });

    it('a link made now that shows its amount first (tag 0x03) is read, and names the very addresses the same link without it names', async () => {
        const timed = await gifts(TIMED);
        const shown = await gifts('https://egift.cash/snowbox/#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyAAwA');
        expect(shown.map(f => [f.kind, f.place.address])).toEqual(timed.map(f => [f.kind, f.place.address]));
        // A shared link without a riddle, with and without the mark: the same places, every one of them.
        const many = await gifts('https://egift.cash/snowbox/#1.96.AAECAwQFBgcICQoLDA0ODw.snowbox.AwA');
        const manyPlain = await gifts('https://egift.cash/snowbox/#1.32.AAECAwQFBgcICQoLDA0ODw.snowbox');
        expect(many.length).toBeGreaterThan(1);
        expect(many.map(f => [f.index, f.kind, f.place.address])).toEqual(manyPlain.map(f => [f.index, f.kind, f.place.address]));
        // A riddle link with the mark: the same answer, the same pinned address.
        const riddle = decodeFragment(before.links.riddle.slice(before.links.riddle.indexOf('#')))!;
        const marked = encodeLink({ ...riddle, showAmount: true }, 'https://egift.cash');
        expect(marked).not.toBe(before.links.riddle);
        expect((await findGifts(marked)).kind).toBe('answer');
        expect((await gifts(marked, 'Mèo')).map(f => f.place.address)).toEqual([before.riddle.keys[0]!.address]);
    }, 30000);

    it('what is not a link, and a link a newer page made, are said as that', async () => {
        expect((await findGifts('hello')).kind).toBe('none');
        expect((await findGifts('')).kind).toBe('none');
        expect((await findGifts('https://egift.cash/snowbox/#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA_wEA')).kind).toBe('newer');
        // A guarded link (tag 0x05), with and without a password: its secret is the root of no gift, so nothing is
        // looked for under it, and the screen asks for its rescue line. The same link without the mark is read as before.
        expect(await findGifts('https://egift.cash/snowbox/#1.96.AAECAwQFBgcICQoLDA0ODw.snowbox.BQEA')).toEqual({ kind: 'posted' });
        expect(await findGifts('https://egift.cash/snowbox/#1.96.AAECAwQFBgcICQoLDA0ODw.snowbox.BQEB')).toEqual({ kind: 'posted' });
        expect((await findGifts('https://egift.cash/snowbox/#1.32.AAECAwQFBgcICQoLDA0ODw.snowbox')).kind).toBe('gifts');
        // The root of a big link (tag 0x06, here 101 and 1000 gifts): read by a reader of its own (`findGuardedRoot`), which the screen asks first.
        expect(await findGifts('https://egift.cash/snowbox/#1.96.AAECAwQFBgcICQoLDA0ODw.snowbox.BgIAZQ')).toEqual({ kind: 'newer' });
        expect(await findGifts('https://egift.cash/snowbox/#1.96.AAECAwQFBgcICQoLDA0ODw.snowbox.BgID6A')).toEqual({ kind: 'newer' });
    });

    it('coins typed by hand: one to a line, XEC or token; anything else is refused whole', () => {
        const id = '11'.repeat(32);
        expect(parseCoins(`${id}:2:10000`)).toEqual([{ txid: id, outIdx: 2, sats: 10000n, token: false, final: true }]);
        expect(parseCoins(`\n ${id.toUpperCase()} 2 10000 \n${id}:0:546:${'a1'.repeat(32)}:alp:12550\n`)).toEqual([
            { txid: id, outIdx: 2, sats: 10000n, token: false, final: true },
            { txid: id, outIdx: 0, sats: 546n, token: true, final: true, tokenInfo: { tokenId: 'a1'.repeat(32), kind: 'alp', atoms: 12550n, baton: false } },
        ]);
        for (const bad of ['', 'abc', `${id}:2`, `${id}:2:0`, `${id}:2:1.5`, `${id}:-1:10`, `${id.slice(2)}:2:10`, `${id}:2:10:${id}:xyz:5`, `${id}:2:10:${id}:alp`, `${id}:2:10\nnonsense`]) {
            expect(parseCoins(bad), bad).toBeNull();
        }
        // Typed coins sign the same transaction as coins read from the chain.
        const typed = parseCoins(`${'11'.repeat(32)}:2:10000`)!;
        const key = deriveKey(s0);
        expect(toHex(sweepOf({ index: 0, kind: 'plain', place: plainPlace(key), key }, typed, home).raw)).toBe(before.sweeps.one.raw);
        // A token coin alone cannot pay its way: nothing is signed.
        const tok = parseCoins(`${id}:0:546:${'a1'.repeat(32)}:alp:12550`)!;
        expect(() => sweepOf({ index: 0, kind: 'plain', place: plainPlace(key), key }, tok, home)).toThrow();
        expect(() => buildGiftSweep({ key, place: plainPlace(key), coins: tok, to: home, marker: null, tokenId: 'a1'.repeat(32) })).toThrow();
    });
});

describe('a guarded link in the recovery tool', () => {
    const m = Uint8Array.from({ length: 16 }, (_, i) => 90 + i);
    const rootLink = encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, rootCount: 300 }, 'https://egift.cash');

    it('is "newer" to the gift-by-gift reader, and its gifts are the core\'s, from the rescue line or the link', async () => {
        expect((await findGifts(rescueLine(rootLink))).kind).toBe('newer');
        for (const pasted of [rescueLine(rootLink), rootLink, ` ${rootLink.slice(rootLink.indexOf('#'))} `]) {
            const big = findGuardedRoot(pasted);
            expect(big?.gifts.length).toBe(300);
            expect(big!.gifts[299]!.place).toEqual(plainPlace(deriveKey(m, 299)));
        }
        expect(findGuardedRoot(before.links.plain)).toBeNull();
        expect(findGuardedRoot(rescueLine(before.links.plain))).toBeNull();
        expect(findGuardedRoot('nothing')).toBeNull();
        // A guarded link of forty: its rescue line gives its forty gifts; the same link pasted as a link is a plain link.
        const forty = encodeLink({ version: 1, secret: m, wrapper: 'signal', many: true, count: 40 }, 'https://egift.cash');
        expect(findGuardedRoot(rescueLine(forty))?.gifts.map(g => g.place)).toEqual(Array.from({ length: 40 }, (_, i) => plainPlace(deriveKey(m, i))));
        expect(findGuardedRoot(forty)).toBeNull();
    });

    it('signs, through the core, one take of everything left to one address', async () => {
        const gifts = findGuardedRoot(rescueLine(rootLink))!.gifts;
        const d = createDemoChain({ delayMs: 5 });
        gifts.forEach((g, i) => d.fund(g.place.address, 1000n, { txid: (i + 1).toString(16).padStart(64, '0'), outIdx: 0 }));
        d.steal(gifts[17]!.place.address);
        const left = await readLeft(d, { readMany: a => d.readMany(a) }, gifts);
        expect(left.giftsLeft).toBe(299);
        const plan = buildTakeAll({ gifts, left, to: home });
        expect(plan.txs.length).toBe(1);
        expect(plan.txs[0]!.sentSats + plan.txs[0]!.feeSats).toBe(299_000n);
    });
});
