// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { END_MIN_SEC, type Rule } from '../../src/core/guard/rule';
import { RULE, T0, world, type World } from './testkit';

/*
 * Names taken ahead of a draw at a set time (`rule.early`), and what comes with them: a hold of an hour, and an end
 * that comes no sooner than the draw and its hold.
 */

const T = T0 + 7 * 86400;
const DAY = 86400;

describe('a quote with an end, after a draw and its hold', () => {
    const quote = (w: World, rule: Rule, start?: number): Promise<unknown> => w.guard.handle('quote', { count: 4, rule, ...(start !== undefined ? { start } : {}) }, 'giver-net');
    const OK = { quote: { full: false } };
    const at = (rule: Partial<Rule>, end: number): Rule => ({ ...RULE, when: { kind: 'at', t: T }, ...rule, end });

    it('a draw of ten minutes and an hour\'s hold: the end comes after both, not an hour after the set time', async () => {
        const w = world();
        const long = { windowSec: 600, holdSec: 3600 } as const;
        expect(await quote(w, at(long, T + 4200), T)).toMatchObject(OK);
        expect(await quote(w, at(long, T + 4200 - 60), T)).toEqual({ refused: 'bad' });
        expect(await quote(w, at(long, T + END_MIN_SEC), T)).toEqual({ refused: 'bad' });
        expect(await quote(w, at(long, T + END_MIN_SEC + 60 * DAY), T)).toMatchObject(OK);
    });

    it('a shorter draw and hold: an hour after the set time, as ever', async () => {
        const w = world();
        for (const rule of [{ windowSec: 600, holdSec: 1800 }, { windowSec: 30 }, {}] as const) {
            expect(await quote(w, at(rule, T + END_MIN_SEC), T)).toMatchObject(OK);
            expect(await quote(w, at(rule, T + END_MIN_SEC - 60), T)).toEqual({ refused: 'bad' });
        }
    });

    it('"now" with an hour\'s hold: half an hour after the guard\'s own now, as with every hold', async () => {
        const w = world();
        expect(await quote(w, { ...RULE, holdSec: 3600, end: T0 + END_MIN_SEC / 2 })).toMatchObject(OK);
        expect(await quote(w, { ...RULE, holdSec: 3600, end: T0 + END_MIN_SEC / 2 - 60 })).toEqual({ refused: 'bad' });
    });

    it('names taken ahead are a rule the guard takes, with a set time and a draw only', async () => {
        const w = world();
        expect(await quote(w, at({ windowSec: 30, early: 7200 }, T + END_MIN_SEC), T)).toMatchObject(OK);
        expect(await w.guard.handle('quote', { count: 4, rule: { ...RULE, when: { kind: 'at', t: T }, windowSec: 30, early: 7200 }, start: T }, 'giver-net')).toMatchObject(OK);
        expect(await w.guard.handle('quote', { count: 4, rule: { ...RULE, when: { kind: 'at', t: T }, early: 7200 }, start: T }, 'giver-net')).toEqual({ refused: 'bad' });
        expect(await w.guard.handle('quote', { count: 4, rule: { ...RULE, early: 7200 } }, 'giver-net')).toEqual({ refused: 'bad' });
    });
});
