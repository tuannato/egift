/*
 * A gift without a lock time is, byte for byte, what it was before timed gifts.
 *
 * `before-timed.fixture.json` was written by the code as it stood on 30 Nov 2026, the commit before places and lock
 * times came in: keys and their addresses, links, signed sweeps (with and without a token), funding requests and
 * stamp scripts, all from fixed inputs. This test makes the same things with the code as it is now and holds them
 * against that file. Never edit the file to make this pass: a difference means gifts already sent have changed.
 */
import { describe, expect, it } from 'vitest';
import { toHex } from 'ecash-lib';
import before from './before-timed.fixture.json';
import { deriveKey } from './keys';
import { placeOfHash, plainPlace } from './lock';
import { encodeLink } from './link';
import { buildSweep, takeFeeEstimate } from './tx';
import { buildGiftSweep } from './tokenTx';
import { fundLinks, stampedFundLinks, batchFundLinks, tokenFundLinks, batchTokenFundLinks } from './bip21';
import { stampScript, batchStampScript, stampOpReturnRaw, batchOpReturnRaw } from './stamp';
import { riddleRoot } from './riddle';
import type { Coin } from './types';

const s0 = Uint8Array.from({ length: 16 }, (_, i) => i);
const s1 = new Uint8Array(16).fill(0x2a);
const s7 = new Uint8Array(16).fill(7);
const O = 'https://egift.cash';
const TOKEN = 'a1'.repeat(32);

describe('a gift without a lock time is what it was before timed gifts', () => {
    it('keys, addresses, links, sweeps, funding requests and stamps, against the values of 30 Nov 2026', async () => {
        const out: Record<string, unknown> = {};
        const k0 = deriveKey(s0);
        const p0 = plainPlace(k0);
        const home = plainPlace(deriveKey(s7)).address;
        out.keys = [s0, s1, s7].map(s =>
            [0, 1, 2].map(i => {
                const k = deriveKey(s, i);
                return { sk: toHex(k.sk), pk: toHex(k.pk), pkh: toHex(plainPlace(k).hash), address: plainPlace(k).address };
            }),
        );
        const root = await riddleRoot(s0, 'Mèo');
        const kr = [0, 1].map(i => plainPlace(deriveKey(root, i)));
        out.riddle = { root: toHex(root), keys: kr.map(p => ({ pkh: toHex(p.hash), address: p.address })) };
        // What `addressOfPkh` gave: the address a link's `spot` names.
        out.addressOfPkh = placeOfHash({}, p0.hash).address;
        out.links = {
            plain: encodeLink({ version: 1, secret: s0, wrapper: 'snowbox' }, O),
            wish: encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', wish: 'Happy birthday' }, O),
            recipe: encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', recipe: '1cdft' }, O),
            item: encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', item: { tokenId: 'ab'.repeat(32), maxSats: 123456n } }, O),
            riddle: encodeLink({ version: 1, secret: s0, wrapper: 'inkwash', riddle: 'What says meow?' }, O),
            riddleSpot: encodeLink({ version: 1, secret: s0, wrapper: 'inkwash', wish: 'Hi', riddle: 'What says meow?', spot: kr[0]!.hash }, O),
            manyOpen: encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', many: true }, O),
            manyRiddle: encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', riddle: 'What says meow?', many: true }, O),
            manySpots: encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', riddle: 'What says meow?', many: true, spots: kr.map(p => p.hash) }, O),
            all: encodeLink({ version: 1, secret: s0, wrapper: 'snowbox', item: { tokenId: 'ab'.repeat(32), maxSats: 1n }, recipe: 'x', wish: 'w', riddle: 'r', spot: kr[0]!.hash }, O),
        };
        const coin = (sats: bigint, n: number, extra: Partial<Coin> = {}): Coin => ({ txid: n.toString(16).padStart(2, '0').repeat(32), outIdx: n % 3, sats, token: false, final: true, ...extra });
        const tok = (kind: 'alp' | 'slp' | 'nft', atoms: bigint, n: number): Coin => coin(546n, n, { token: true, tokenInfo: { tokenId: TOKEN, kind, atoms, baton: false } });
        const sweep = (p: Omit<Parameters<typeof buildSweep>[0], 'key' | 'place' | 'to'>) => {
            const s = buildSweep({ key: k0, place: p0, to: home, ...p });
            return { raw: toHex(s.raw), txid: s.txid, fee: s.feeSats.toString(), sent: s.sentSats.toString() };
        };
        const gsweep = (p: Omit<Parameters<typeof buildGiftSweep>[0], 'key' | 'place' | 'to' | 'tokenId'>) => {
            const s = buildGiftSweep({ key: k0, place: p0, to: home, tokenId: TOKEN, ...p });
            return { raw: toHex(s.raw), txid: s.txid, fee: s.feeSats.toString(), sent: s.sentSats.toString(), fused: s.token?.fused === true };
        };
        out.sweeps = {
            one: sweep({ coins: [coin(10000n, 0x11)], marker: null }),
            oneAgain: sweep({ coins: [coin(10000n, 0x11)], marker: null }),
            marked: sweep({ coins: [coin(10000n, 0x11)], marker: 'home' }),
            three: sweep({ coins: [coin(10000n, 0x11), coin(2000n, 0x12), coin(700n, 0x13), tok('alp', 5n, 0x14)], marker: null }),
            alp: gsweep({ coins: [coin(10000n, 0x11), tok('alp', 12550n, 0x14)], marker: null }),
            alpMarked: gsweep({ coins: [coin(10000n, 0x11), tok('alp', 12550n, 0x14)], marker: 'home' }),
            slp: gsweep({ coins: [coin(10000n, 0x11), tok('slp', 12550n, 0x14)], marker: null }),
            nft: gsweep({ coins: [coin(10000n, 0x11), tok('nft', 1n, 0x14)], marker: null }),
            fused: gsweep({ coins: [coin(1000n, 0x11), tok('alp', 12550n, 0x14)], marker: null }),
        };
        out.fees = { plain: takeFeeEstimate().toString(), token: takeFeeEstimate(true).toString() };
        const offer = { sats: 50000n, payTo: home };
        const p1 = plainPlace(deriveKey(s0, 1));
        const p2 = plainPlace(deriveKey(s0, 2));
        out.requests = {
            fund: fundLinks(p0, 8888n),
            stamped: stampedFundLinks({ place: p0, sats: 8888n, wrapper: 'snowbox', offer }),
            batch: batchFundLinks({ gifts: [p0, p1, p2].map((place, i) => ({ place, sats: 1000n * BigInt(i + 1) })) }),
            batchPaid: batchFundLinks({ gifts: [p0, p1, p2].map((place, i) => ({ place, sats: 1000n * BigInt(i + 1) })), paid: { wrapper: 'snowbox', offer } }),
            token: tokenFundLinks({ place: p0, tokenId: TOKEN, qty: '12.5' }),
            batchToken: batchTokenFundLinks({ gifts: [p0, p1].map(place => ({ place, qty: '3' })), tokenId: TOKEN }),
        };
        out.stamps = {
            script: toHex(stampScript('snowbox', p0.hash).bytecode),
            raw: stampOpReturnRaw('snowbox', p0.hash),
            batch: toHex(batchStampScript('snowbox', [p0.hash, p1.hash, p2.hash]).bytecode),
            batchRaw: batchOpReturnRaw('snowbox', [p0.hash, p1.hash, p2.hash]),
        };
        // Part by part first, so that a difference is named; then the whole.
        for (const part of Object.keys(before) as (keyof typeof before)[]) expect(out[part], part).toEqual(before[part]);
        expect(JSON.parse(JSON.stringify(out))).toEqual(before);
    });
});
