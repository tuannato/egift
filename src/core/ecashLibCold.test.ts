/**
 * A cold start: this file imports nothing that reaches the signing library at load, so the first thing that does is
 * the import inside the test, as on the page when the heavy piece arrives. The first sweep signed after it must be
 * the recorded one (`golden.fixture.json`), which needs the compiled core started before any signing file is used.
 */
import { describe, expect, it } from 'vitest';
import fixture from './golden.fixture.json';

describe('ecash-lib cold start', () => {
    it('signs right on first use after the import', async () => {
        const { buildSweep } = await import('./tx');
        const { deriveKey } = await import('./keys');
        const { plainPlace } = await import('./lock');
        const key = deriveKey(Uint8Array.from({ length: 16 }, (_, i) => i * 17 + 3), 0);
        const to = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
        const s = buildSweep({ key, place: plainPlace(key), coins: [{ txid: (0x1234567).toString(16).padStart(64, '0'), outIdx: 0, sats: 100_000n, token: false, final: true }], to, marker: null });
        const hex = [...s.raw].map(b => b.toString(16).padStart(2, '0')).join('');
        expect(`${s.txid} ${s.feeSats} ${s.sentSats} ${hex}`).toBe(fixture['sweep.plain.one']);
    });
});
