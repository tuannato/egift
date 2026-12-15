import type { NoteDef, SoundDef } from '../stage/format';
import { TUNE_TRIM_MAX_DB } from '../wrappers/tuneLevel';
import { STORY_LIMITS, type StoryDef } from './format';
import { STORY_TUNE_LEVEL } from './tuneLevel.gen';

/**
 * How loud a story's figures are played. A story is brought to the same standard as every wrapper's tune
 * (src/wrappers/tuneLevel.ts): its figures, as one piece, are measured once (scripts/tune-levels.mjs) and given the
 * trim that brings their loudest 0.4 s to the standard. It is then played under that standard: by this much when it
 * was opened by a press, and a little further under when it opened by itself.
 */
export const STORY_LEVEL_DB = { pressed: -6, auto: -10 } as const;

/**
 * A story's figures as one piece: each figure after the one before, as soon as any language may start it (the
 * shortest a caption stands), so the piece is as dense as the story can ever sound. What its loudness is measured on,
 * and what the signature of a trim is taken of. Null for a story without sound.
 */
export function storyTune(def: Pick<StoryDef, 'sound' | 'beats'>): SoundDef | null {
    if (!def.sound) return null;
    const score: NoteDef[] = [];
    let at = 0;
    for (const beat of def.beats)
        for (const figure of beat.figures ?? []) {
            for (const n of figure) score.push({ ...n, at: n.at + at });
            at += STORY_LIMITS.captionMs[0];
        }
    return { v: 1, inst: def.sound.inst, tonic: def.sound.tonic, score };
}

/** The gain a story's figures are played with: its trim (none if never measured), then its level under the standard. */
export function storyGain(id: string, auto: boolean): number {
    const e = Object.prototype.hasOwnProperty.call(STORY_TUNE_LEVEL, id) ? STORY_TUNE_LEVEL[id] : undefined;
    const trim = e ? Math.max(-TUNE_TRIM_MAX_DB, Math.min(TUNE_TRIM_MAX_DB, e.trim)) : 0;
    return 10 ** ((trim + (auto ? STORY_LEVEL_DB.auto : STORY_LEVEL_DB.pressed)) / 20);
}
