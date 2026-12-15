import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STORIES } from './index';
import type { StoryDef } from './format';

/**
 * What a story's art may cost a phone. A beat is played as a wrapper is, one after another: each beat keeps to the
 * rules a wrapper drawn today keeps to (src/wrappers/artRules.test.ts), and a story's folder of pictures to the same
 * weight as one wrapper's.
 *
 * Not tested here, and as binding: each beat's last frame says its captions on its own, since the still version
 * shows only it.
 */
// Set on 2026-12-15, with the first story.
const RULES = { filtered: 4, blended: 4, area: 8, layers: 24, steps: 80, particles: 120, kB: 400 } as const;

const ART = join(process.cwd(), 'public/stories');
const all = async (): Promise<StoryDef[]> => Promise.all(Object.values(STORIES).map(load => load()));

describe("what a story's art may cost", () => {
    it('each beat: at most 4 files with a filter, 4 blend modes, layers of 8 canvases in all, 24 layers, 80 steps, 120 particles', async () => {
        for (const def of await all()) {
            const text = (f: string): string => readFileSync(join(ART, def.id, f), 'utf8');
            def.beats.forEach((b, i) => {
                const where = `${def.id} beat ${i + 1}`;
                const files = [...new Set(b.layers.map(l => l.art))].map(text);
                expect(files.filter(t => /<filter\b/.test(t)).length, `${where}: files with a filter`).toBeLessThanOrEqual(RULES.filtered);
                expect(files.filter(t => /mix-blend-mode/.test(t)).length + b.layers.filter(l => l.blend !== undefined).length, `${where}: blend modes`).toBeLessThanOrEqual(RULES.blended);
                // Every layer is its own picture in memory while a beat plays: their areas add up.
                expect(b.layers.reduce((s, l) => s + l.box[2] * l.box[3], 0) / (def.size[0] * def.size[1]), `${where}: layer area`).toBeLessThanOrEqual(RULES.area);
                expect(b.layers.length, `${where}: layers`).toBeLessThanOrEqual(RULES.layers);
                expect(b.open.length, `${where}: steps`).toBeLessThanOrEqual(RULES.steps);
                expect(b.open.reduce((s, st) => s + (st.kind === 'scatter' ? st.count : 0), 0), `${where}: particles`).toBeLessThanOrEqual(RULES.particles);
            });
        }
    });

    it("each story's folder of pictures: at most 400 kB", async () => {
        for (const def of await all()) {
            const dir = join(ART, def.id);
            const bytes = readdirSync(dir).reduce((s, f) => s + Buffer.byteLength(readFileSync(join(dir, f))), 0);
            expect(bytes / 1024, def.id).toBeLessThanOrEqual(RULES.kB);
        }
    });
});
