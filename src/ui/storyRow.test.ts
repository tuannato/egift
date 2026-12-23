import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WRAPPERS } from '../wrappers';
import { ACCENTS, colourwaysOf, dressed } from '../wrappers/looks';
import { formatRecipe } from '../core/recipe';
import { contrast, mix } from '../stage';
import type { ThemeTokens } from './theme';
import { READABLE_FLOOR, themeTokens } from './theme';

const css = (f: string): string => readFileSync(join(process.cwd(), 'src/styles', f), 'utf8');

/** Every look of a wrapper: its own and each of its colourways, each in its own accent and in every shared one. */
function* looks(): Generator<readonly [string, ThemeTokens]> {
    for (const w of WRAPPERS) {
        for (const art of [undefined, ...colourwaysOf(w.id).keys()]) {
            for (const accent of [undefined, ...ACCENTS.keys()]) {
                const look = art === undefined && accent === undefined ? '' : formatRecipe({ ...(art === undefined ? {} : { art }), ...(accent === undefined ? {} : { accent }) });
                yield [`${w.id} ${look}`, themeTokens(dressed(w, look))];
            }
        }
    }
}

describe('the row over the eCash story', () => {
    it('reads on the ground in every look: Close and the speaker at 4.5:1, the marks at 3:1; a dark wrapper keeps its own colours', () => {
        const story = css('story.css');
        expect(story).toMatch(/:root\[data-tone="light"\] \.story-top \{\s*--ink: var\(--surface\); --mute: color-mix\(in srgb, var\(--surface\) 70%, var\(--void\)\); --accent: var\(--surface\); --signal: var\(--surface\);\s*--story-wait: 50%; --story-done: 70%;\s*\}/);
        expect(story).toMatch(/\.story-mark \{[^}]*color-mix\(in srgb, var\(--ink, #f5f5f2\) var\(--story-wait, 25%\), transparent\)/);
        expect(story).toMatch(/\.story-mark\.is-done \{[^}]*color-mix\(in srgb, var\(--ink, #f5f5f2\) var\(--story-done, 60%\), transparent\)/);
        expect(story).toMatch(/\.story-mark\.is-now \{ background: var\(--accent, #f5f5f2\); \}/);
        expect(story).toMatch(/\.story-close \{[^}]*color: var\(--ink, #f5f5f2\)/);
        for (const [at, tk] of looks()) {
            const light = tk.tone === 'light', ink = light ? tk.surface : tk.ink;
            const on = (c: string): number => contrast(c, tk.ground);
            expect(on(ink), `${at} close`).toBeGreaterThanOrEqual(READABLE_FLOOR);
            // The speaker's own disc is a tenth of the same colour.
            expect(contrast(ink, mix(ink, tk.ground, 0.1)), `${at} speaker`).toBeGreaterThanOrEqual(READABLE_FLOOR);
            const now = light ? tk.surface : tk.accent;
            expect(on(now), `${at} now`).toBeGreaterThanOrEqual(3);
            expect(on(mix(ink, tk.ground, light ? 0.7 : 0.6)), `${at} done`).toBeGreaterThanOrEqual(3);
            if (light) {
                expect(on(mix(ink, tk.ground, 0.7)), `${at} speaker off`).toBeGreaterThanOrEqual(READABLE_FLOOR);
                expect(on(mix(ink, tk.ground, 0.5)), `${at} waiting`).toBeGreaterThanOrEqual(3);
                // The mark now playing is not duller than one that waits.
                expect(on(now), `${at} now against waiting`).toBeGreaterThanOrEqual(on(mix(ink, tk.ground, 0.5)));
            }
        }
    });

    it('its colours end with the row: the caption and the button under the picture stand on the card', () => {
        const story = css('story.css');
        expect(story.match(/data-tone/g)).toHaveLength(1);
        expect(story).toMatch(/\.story-band \{[^}]*color: var\(--ink, #f5f5f2\)/);
    });
});
