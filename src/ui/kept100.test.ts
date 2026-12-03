/*
 * The place of a gift in a batch ("k/n") as the record keeps it, up to the most a page may make (100 since 3 Dec
 * 2026, `GIFTS_MAX`): the rule reaches 100, and the page's own most holds it there.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadSent, partOf, rememberSentMany } from './kept';
import { plainGift } from '../core/testkit';

beforeEach(() => localStorage.clear());

describe('a place in a batch of up to 100', () => {
    it('"k/n" from 1/2 to 100/100, k no greater than n, no leading zero; nothing past 100', () => {
        for (const p of ['1/2', '9/10', '45/45', '46/46', '99/100', '100/100', '1/100', '50/99']) expect(partOf(p), p).not.toBeNull();
        expect(partOf('100/100')).toEqual({ k: 100, n: 100 });
        for (const p of ['101/101', '1/101', '0/100', '100/99', '010/100', '1/0100', '1/1', '200/200', '1000/1000']) expect(partOf(p), p).toBeNull();
    });
    it('a batch of 100 is remembered with every place, in one write', () => {
        const set = vi.spyOn(localStorage, 'setItem');
        const recs = Array.from({ length: 100 }, (_, i) => ({ address: plainGift(Uint8Array.from({ length: 16 }, (_, j) => (j === 0 ? 5 : j === 1 ? i : 0))).address, at: 1_000 + i, wrapper: 'lixi', sats: '1000', part: `${i + 1}/100` }));
        expect(rememberSentMany(recs)).toBe(true);
        expect(set.mock.calls.filter(c => c[0] === 'gift.sent')).toHaveLength(1);
        expect(loadSent().map(k => k.part).sort()).toEqual(recs.map(r => r.part).sort());
    });
});
