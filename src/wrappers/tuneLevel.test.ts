import { describe, expect, it } from 'vitest';
import { LOCK_WRAPPER, WRAPPERS } from './index';

/** Every wrapper that can be worn with its tune: the shelf, and the lock a riddle gift wears. */
const ALL = [...WRAPPERS, LOCK_WRAPPER];
import { TUNE_LEVEL } from './tuneLevel.gen';
import { TUNE_STANDARD_DB, TUNE_TRIM_MAX_DB, tuneGain, tuneSig } from './tuneLevel';

const AGAIN = 'Measure it again: start the dev server (pnpm dev) and run `node scripts/tune-levels.mjs`.';

describe('every tune is brought to one loudness', () => {
    it('each wrapper with a tune has a trim, measured on the tune as it is written now', () => {
        for (const w of ALL) {
            if (!w.sound?.score?.length) continue;
            const e = TUNE_LEVEL[w.id];
            expect(e, `${w.id} has no measured trim. ${AGAIN}`).toBeDefined();
            expect(e!.sig, `${w.id}'s tune changed since it was measured. ${AGAIN}`).toBe(tuneSig(w.sound));
        }
    });

    it('no trim is left for a wrapper that is gone, and none is beyond the limit', () => {
        const ids = new Set(ALL.map(w => w.id));
        for (const [id, e] of Object.entries(TUNE_LEVEL)) {
            expect(ids.has(id), `${id} is not a wrapper any more. ${AGAIN}`).toBe(true);
            expect(Math.abs(e.trim), `${id}'s tune needs ${e.trim} dB: rewrite it rather than push it so far.`).toBeLessThanOrEqual(TUNE_TRIM_MAX_DB);
        }
    });

    it('the gain is the trim in decibels, and 1 for a wrapper never measured', () => {
        const [id, e] = Object.entries(TUNE_LEVEL)[0]!;
        expect(tuneGain(id)).toBeCloseTo(10 ** (e.trim / 20), 6);
        expect(tuneGain('no-such-wrapper')).toBe(1);
        expect(tuneGain(undefined)).toBe(1);
        expect(TUNE_STANDARD_DB).toBeLessThan(0);
    });

    it('the signature follows every part of a tune that sets its loudness, and nothing else', () => {
        const s = { v: 1 as const, inst: 'tine' as const, tonic: 72, score: [{ at: 0, pitch: 72, dur: 200, gain: 0.5 }] };
        expect(tuneSig(s)).toBe(tuneSig({ ...s }));
        expect(tuneSig(s)).not.toBe(tuneSig({ ...s, score: [{ ...s.score[0]!, gain: 0.6 }] }));
        expect(tuneSig(s)).not.toBe(tuneSig({ ...s, inst: 'bell' }));
        expect(tuneSig(s)).toMatch(/^[0-9a-f]{8}$/);
    });
});
