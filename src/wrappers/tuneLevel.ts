import { TUNE_LEVEL } from './tuneLevel.gen';
import type { SoundDef } from '../stage';
import { INSTRUMENTS } from '../ui/synth';

/**
 * The standard every wrapper's tune is brought to: its loudest 0.4 s, played as written, averages −38 dB (RMS, full
 * scale). The page then plays all tunes 18 dB louder (`MUSIC_GAIN` in src/ui/sound.ts), so they are heard at about
 * −20 dB, the level of quiet music on a phone at half volume. A tune is written by hand and its loudness is not; each
 * one is measured once (scripts/tune-levels.mjs renders it the way the page plays it) and given the trim that brings it
 * to the standard.
 */
export const TUNE_STANDARD_DB = -38;
/** A trim is never more than this, either way: a tune that would need more is to be rewritten, not pushed. */
export const TUNE_TRIM_MAX_DB = 8;

/**
 * The signature of what a trim was measured on: the tune as it is written, the recipe of every instrument it plays
 * (a changed instrument changes the loudness of every tune on it), and the standard itself. When any of these
 * changes the tune must be measured again (the test of this file says so). FNV-1a over their JSON, 32 bits, hex.
 */
export function tuneSig(s: SoundDef): string {
    const used = [...new Set([s.inst, ...(s.score ?? []).map(n => n.inst ?? s.inst)])].sort();
    const text = JSON.stringify({ v: s.v, inst: s.inst, tonic: s.tonic, score: s.score ?? [], recipes: used.map(i => [i, INSTRUMENTS[i]]), standard: TUNE_STANDARD_DB });
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
}

/** The gain a wrapper's tune is played with to meet the standard: 1 when it has no measured trim. */
export function tuneGain(id: string | undefined): number {
    const e = id === undefined ? undefined : TUNE_LEVEL[id];
    if (!e) return 1;
    const db = Math.max(-TUNE_TRIM_MAX_DB, Math.min(TUNE_TRIM_MAX_DB, e.trim));
    return 10 ** (db / 20);
}
