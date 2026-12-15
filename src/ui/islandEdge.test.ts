/**
 * The two light islands at the top (the mark, and the sound and settings) are edged by a thin deep-navy line, not a
 * light halo, on every wrapper (owner, 2026-12-15). Their face, their place and the other light panels are unchanged.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../styles/capsule.css'), 'utf8');
/** The declarations of the first rule whose selector is exactly `sel`. */
const rule = (sel: string): string => {
    const at = css.indexOf(sel + ' {');
    expect(at).toBeGreaterThanOrEqual(0);
    return css.slice(at + sel.length + 2, css.indexOf('}', at));
};
const shadow = (body: string): string => /(?:^|[;\s])box-shadow:\s*([^;]+);/.exec(body)?.[1]?.trim() ?? '';
const ISLANDS = ':root:root:root :is(.wordmark, .topbar-tools)';
const LINE = '0 0 0 1px rgba(11, 16, 48, 0.85)';

describe('the islands at the top', () => {
    it('a 1 px deep-navy line outside the edge, at 85%, and their drop shadow; no light halo', () => {
        const s = shadow(rule(ISLANDS));
        expect(s).toBe(`${LINE}, 0 14px 30px -10px rgba(0, 0, 0, 0.85)`);
        expect(s).not.toContain('244, 241, 234');
    });

    it('under the pointer the face lights up and the line stays; no halo grows', () => {
        const body = rule(ISLANDS + ':hover');
        expect(body).toContain('background: #ffffff');
        expect(shadow(body)).toBe(`${LINE}, 0 16px 34px -10px rgba(0, 0, 0, 0.9)`);
    });

    it('the same face on every wrapper: no rule for one wrapper or one material repaints their edge', () => {
        const others = [...css.matchAll(/([^{}]*\.(?:wordmark|topbar-tools)[^{}]*)\{([^}]*)\}/g)].filter(m => /box-shadow/.test(m[2]!) && !m[1]!.includes(':root:root:root'));
        // Those that do are weaker than the islands' own rule (three times `:root`), so it is the one that holds.
        for (const m of others) expect((m[1]!.match(/:root/g) ?? []).length).toBeLessThan(3);
        const body = rule(ISLANDS);
        // Their face and shape are as they were.
        for (const d of ['background: #f4f1ea', 'border-radius: 999px', 'color: #14151a']) expect(body).toContain(d);
    });

    it('the other light panels keep their light halo', () => {
        expect(shadow(rule(':root:root:root .banner'))).toContain('0 0 0 5px rgba(244, 241, 234, 0.18)');
        expect(shadow(rule(':root:root:root .lang-menu'))).toContain('0 0 0 5px rgba(244, 241, 234, 0.18)');
        expect(shadow(rule('.leave'))).toContain('0 0 0 5px rgba(244, 241, 234, 0.18)');
    });
});
