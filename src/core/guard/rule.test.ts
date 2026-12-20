import { describe, expect, it } from 'vitest';
import { GIFTS_MAX, LOCK_MAX_TIME, LOCK_MIN_TIME } from '../limits';
import { T_2027 } from '../testkit';
import { DRIP_K_MAX, EARLY_STEPS, END_AHEAD_DAYS, END_MIN_SEC, GUARD_GIFTS_MAX, GUARD_GIFTS_MIN, HOLD_SEC, HOLD_STEPS, KEEP_ENDED_SEC, KEEP_SEC, PER_NET_MAX, RULE_TEXT_MAX, WINDOW_DEFAULT_SEC, WINDOW_MAX_SEC, WINDOW_MIN_SEC, comeBackOf, endMinOf, fitsCount, forgetOf, freeFrom, holdOf, isRule, netMost, newerRule, parseRule, readRule, roundsOf, ruleJson, safeAfterStop, stopAtOf, type Rule } from './rule';

const base: Rule = { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 2, password: false };

describe('the rule of a guarded link', () => {
    it('the numbers the guard shares', () => {
        expect(HOLD_SEC).toBe(900);
        expect([WINDOW_MIN_SEC, WINDOW_DEFAULT_SEC, WINDOW_MAX_SEC]).toEqual([10, 30, 600]);
        expect(PER_NET_MAX).toBe(1000);
        expect(DRIP_K_MAX).toBe(1000);
        expect(GUARD_GIFTS_MIN).toBe(2);
        // A number of its own: a guarded link holds up to a thousand, every other package up to a hundred.
        expect(GUARD_GIFTS_MAX).toBe(1000);
        expect(GIFTS_MAX).toBe(100);
    });

    it('every kind of rule is read, and written in one spelling whatever order its fields came in', () => {
        const whens: Rule['when'][] = [{ kind: 'now' }, { kind: 'at', t: T_2027 }, { kind: 'drip', t: T_2027, k: 1, everySec: 60 }, { kind: 'drip', t: LOCK_MIN_TIME + 40, k: GIFTS_MAX, everySec: 86400 }];
        let n = 0;
        for (const when of whens) {
            for (const windowSec of [0, 10, 30, 59, 600]) {
                for (const perNet of [1, 2, 30, 100]) {
                    for (const password of [false, true]) {
                        const rule: Rule = { v: 1, when, windowSec, perNet, password };
                        // A window goes with a set time only, and is over before a drip's next round.
                        const ok = windowSec === 0 || when.kind === 'at' || (when.kind === 'drip' && windowSec < when.everySec);
                        expect(isRule(rule), JSON.stringify(rule)).toBe(ok);
                        if (!ok) {
                            expect(() => ruleJson(rule)).toThrow();
                            continue;
                        }
                        n++;
                        const text = ruleJson(rule);
                        expect(parseRule(text)).toEqual(rule);
                        // The same rule with its fields the other way round is the same string.
                        const turned = Object.fromEntries(Object.entries({ ...rule, when: Object.fromEntries(Object.entries(when).reverse()) }).reverse());
                        expect(JSON.stringify(turned)).not.toBe(text);
                        expect(ruleJson(turned as unknown as Rule)).toBe(text);
                        expect(parseRule(JSON.stringify(turned))).toBeNull();
                    }
                }
            }
        }
        // Now: no window. At: all five. A drip every minute: up to 59. A drip every day: all five.
        expect(n).toBe((1 + 5 + 4 + 5) * 4 * 2);
    });

    it('the spelling is pinned', () => {
        expect(ruleJson(base)).toBe('{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false}');
        expect(ruleJson({ v: 1, when: { kind: 'at', t: T_2027 }, windowSec: 30, perNet: 1, password: true })).toBe('{"v":1,"when":{"kind":"at","t":1798761600},"windowSec":30,"perNet":1,"password":true}');
        expect(ruleJson({ v: 1, when: { kind: 'drip', t: T_2027, k: 3, everySec: 600 }, windowSec: 120, perNet: 30, password: false })).toBe(
            '{"v":1,"when":{"kind":"drip","t":1798761600,"k":3,"everySec":600},"windowSec":120,"perNet":30,"password":false}',
        );
    });

    it('the cap per network is the giver\'s number, from one to every gift, whatever the rest of the rule', () => {
        for (const perNet of [1, 2, 3, 29, 30, 100, 101, 1000]) {
            expect(isRule({ ...base, perNet }), String(perNet)).toBe(true);
            expect(isRule({ ...base, perNet, when: { kind: 'at', t: T_2027 } })).toBe(true);
            expect(isRule({ ...base, perNet, when: { kind: 'drip', t: T_2027, k: 2, everySec: 300 }, windowSec: 60 })).toBe(true);
        }
        for (const perNet of [0, -1, 1001, 1.5, '2', null, undefined, Infinity, Number.NaN]) expect(isRule({ ...base, perNet }), String(perNet)).toBe(false);
    });

    it('a window is 0 or ten seconds to ten minutes, only with a set time, and shorter than a drip\'s round', () => {
        const at = { ...base, when: { kind: 'at', t: T_2027 } };
        const drip = { ...base, when: { kind: 'drip', t: T_2027, k: 2, everySec: 300 } };
        for (const windowSec of [10, 30, 299, 600]) {
            expect(isRule({ ...base, windowSec }), String(windowSec)).toBe(false);
            expect(isRule({ ...at, windowSec })).toBe(true);
            expect(isRule({ ...drip, windowSec })).toBe(windowSec < 300);
        }
        expect(isRule({ ...drip, windowSec: 300 })).toBe(false);
        for (const windowSec of [9, 601, -30, 30.5, true, false, '30', null, undefined]) expect(isRule({ ...at, windowSec }), String(windowSec)).toBe(false);
    });

    it('anything else is not a rule', () => {
        const drip = { kind: 'drip', t: T_2027, k: 2, everySec: 300 };
        const bad: unknown[] = [
            null, undefined, 1, 'x', [], [base], JSON.stringify(base),
            { ...base, v: 2 }, { ...base, v: '1' }, { ...base, v: undefined },
            { ...base, extra: 1 }, { ...base, turnstile: false },
            { v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 2 },
            { v: 1, when: { kind: 'now' }, windowSec: 0, password: false },
            { v: 1, when: { kind: 'now' }, perNet: 2, password: false },
            { ...base, window: false }, { v: 1, when: { kind: 'now' }, window: false, perNet: 2, password: false },
            { ...base, password: 1 }, { ...base, password: null },
            { ...base, when: null }, { ...base, when: 'now' }, { ...base, when: {} }, { ...base, when: { kind: 'draw' } }, { ...base, when: ['now'] },
            { ...base, when: { kind: 'now', t: T_2027 } },
            { ...base, when: { kind: 'at' } }, { ...base, when: { kind: 'at', t: T_2027, k: 1 } },
            { ...base, when: { kind: 'at', t: T_2027 + 1 } }, { ...base, when: { kind: 'at', t: T_2027 + 0.5 } }, { ...base, when: { kind: 'at', t: String(T_2027) } },
            { ...base, when: { kind: 'at', t: LOCK_MIN_TIME - 20 } }, { ...base, when: { kind: 'at', t: LOCK_MAX_TIME } }, { ...base, when: { kind: 'at', t: 2_147_483_700 } },
            { ...base, when: { ...drip, k: 0 } }, { ...base, when: { ...drip, k: DRIP_K_MAX + 1 } }, { ...base, when: { ...drip, k: 1.5 } },
            { ...base, when: { ...drip, everySec: 59 } }, { ...base, when: { ...drip, everySec: 86401 } }, { ...base, when: { ...drip, everySec: 60.5 } },
            { ...base, when: { ...drip, t: T_2027 + 30 } }, { ...base, when: { ...drip, more: 1 } },
            { ...base, when: { kind: 'drip', t: T_2027, k: 2 } },
        ];
        for (const x of bad) {
            expect(readRule(x), JSON.stringify(x)).toBeNull();
            expect(isRule(x)).toBe(false);
        }
        // A field that is only inherited is not the rule's own.
        expect(readRule(Object.create(base))).toBeNull();
        // The limits themselves are within.
        expect(isRule({ ...base, when: { kind: 'at', t: LOCK_MIN_TIME + 40 } })).toBe(true);
        expect(isRule({ ...base, when: { kind: 'at', t: LOCK_MAX_TIME - 7 } })).toBe(true);
    });

    it('a string is a rule only in the one spelling', () => {
        const text = ruleJson(base);
        expect(parseRule(text)).toEqual(base);
        for (const other of [' ' + text, text + '\n', text.replace('":1', '": 1'), text.replace('"v":1', '"v":1.0'), text.replace('"v":1,', '"v":1,"v":1,'), '', 'null', '{', text.replace('false}', 'false,"x":1}')]) {
            expect(parseRule(other), other).toBeNull();
        }
        expect(parseRule(1 as unknown as string)).toBeNull();
    });

    it('a board is one of two kinds, written last; a rule without one is spelled as it always was', () => {
        const whens: Rule['when'][] = [{ kind: 'now' }, { kind: 'at', t: T_2027 }, { kind: 'drip', t: T_2027, k: GIFTS_MAX, everySec: 86400 }];
        for (const when of whens) {
            for (const password of [false, true]) {
                const plain: Rule = { v: 1, when, windowSec: 0, perNet: 100, password };
                const text = ruleJson(plain);
                expect(text).not.toContain('board');
                expect(Object.keys(parseRule(text)!)).toEqual(['v', 'when', 'windowSec', 'perNet', 'password']);
                for (const board of ['given', 'all'] as const) {
                    const rule: Rule = { ...plain, board };
                    expect(isRule(rule)).toBe(true);
                    // The same rule's text with the board put behind it, and nothing else changed.
                    expect(ruleJson(rule)).toBe(`${text.slice(0, -1)},"board":"${board}"}`);
                    expect(parseRule(ruleJson(rule))).toEqual(rule);
                    expect(parseRule(ruleJson(rule))).not.toEqual(plain);
                    // Whatever order its fields came in, one spelling.
                    const turned = Object.fromEntries(Object.entries(rule).reverse());
                    expect(ruleJson(turned as unknown as Rule)).toBe(ruleJson(rule));
                    expect(parseRule(JSON.stringify(turned))).toBeNull();
                }
            }
        }
        expect(ruleJson({ ...base, board: 'given' })).toBe('{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false,"board":"given"}');
        expect(ruleJson({ ...base, board: 'all' })).toBe('{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false,"board":"all"}');
        // The longest rule there is still fits what `parseRule` reads.
        const longest = ruleJson({ v: 1, when: { kind: 'drip', t: LOCK_MAX_TIME - 7, k: GIFTS_MAX, everySec: 86400 }, windowSec: 600, perNet: 100, password: false, board: 'given' });
        expect(longest.length).toBeLessThanOrEqual(200);
        expect(parseRule(longest)).not.toBeNull();
    });

    it('a board not chosen, held as a field with no value, is no board: the rule and its text are the plain ones', () => {
        const r = readRule({ ...base, board: undefined })!;
        expect(r).toEqual(base);
        expect(Object.keys(r)).toEqual(Object.keys(base));
        expect(ruleJson({ ...base, board: undefined })).toBe(ruleJson(base));
    });

    it('a board of any other kind is not a rule, and is never read as no board', () => {
        for (const board of ['none', 'counts', 'taken', 'ALL', 'Given', ' all', '', null, true, false, 0, 1, ['all'], { kind: 'all' }]) {
            expect(readRule({ ...base, board }), JSON.stringify(board)).toBeNull();
            expect(isRule({ ...base, board })).toBe(false);
            expect(() => ruleJson({ ...base, board } as unknown as Rule)).toThrow();
        }
        const text = ruleJson({ ...base, board: 'all' });
        for (const other of [text.replace('"all"', '"some"'), text.replace('"all"', 'null'), text.replace(',"board":"all"', ',"board":"all","board":"all"'), text.replace('"password":false,"board":"all"', '"board":"all","password":false')]) {
            expect(parseRule(other), other).toBeNull();
        }
        // A board does not stand in for a field the rule must have, nor let another field in beside it.
        expect(readRule({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 2, board: 'all' })).toBeNull();
        expect(readRule({ ...base, board: 'all', extra: 1 })).toBeNull();
        // A board that does not show among the fields makes no room for a field that is not the rule's: counting
        // fields would take the hidden one and the unknown one for the five and the board.
        const hidden = (more: Record<string, unknown>, value: unknown = 'all'): unknown => Object.defineProperty({ ...base, ...more }, 'board', { value, enumerable: false });
        expect(readRule(hidden({ extra: 1 }))).toBeNull();
        expect(readRule(hidden({ extra: 1 }, undefined))).toBeNull();
        expect(readRule(hidden({ o: 'AAAAAAAAAAAAAAAAAAAAAA' }))).toBeNull();
        expect(isRule(hidden({ extra: 1 }))).toBe(false);
        // The same in the time: no field hides another there either.
        expect(readRule({ ...base, when: Object.defineProperty({ kind: 'now', extra: 1 }, 'hidden', { value: 1, enumerable: false }) })).toBeNull();
        expect(readRule({ ...base, when: Object.defineProperty({ kind: 'now' }, 'hidden', { value: 1, enumerable: false }) })).toBeNull();
        expect(readRule({ ...base, [Symbol('extra')]: 1 })).toBeNull();
        // Hidden or not, a board that is the rule's own field is its board, and is spelled like any other.
        expect(readRule(hidden({}))).toEqual({ ...base, board: 'all' });
        expect(ruleJson(hidden({}) as Rule)).toBe(ruleJson({ ...base, board: 'all' }));
        expect(readRule(Object.assign(Object.create({ board: 'all' }), base))).toEqual(base);
    });

    it('a hold is one of the listed lengths, written after the board; the usual one is no field', () => {
        expect([...HOLD_STEPS]).toEqual([60, 180, 1800, 3600]);
        expect((HOLD_STEPS as readonly number[]).includes(HOLD_SEC)).toBe(false);
        const whens: Rule['when'][] = [{ kind: 'now' }, { kind: 'at', t: T_2027 }, { kind: 'drip', t: T_2027, k: GIFTS_MAX, everySec: 86400 }];
        for (const when of whens) {
            for (const board of [undefined, 'given', 'all'] as const) {
                const plain: Rule = { v: 1, when, windowSec: when.kind === 'now' ? 0 : 30, perNet: 3, password: true, ...(board !== undefined ? { board } : {}) };
                const text = ruleJson(plain);
                expect(text).not.toContain('holdSec');
                for (const holdSec of HOLD_STEPS) {
                    const rule: Rule = { ...plain, holdSec };
                    expect(isRule(rule)).toBe(true);
                    // The same rule's text with the hold put behind it, and nothing else changed.
                    expect(ruleJson(rule)).toBe(`${text.slice(0, -1)},"holdSec":${holdSec}}`);
                    expect(parseRule(ruleJson(rule))).toEqual(rule);
                    expect(holdOf(parseRule(ruleJson(rule))!)).toBe(holdSec);
                    // Whatever order its fields came in, one spelling.
                    const turned = Object.fromEntries(Object.entries(rule).reverse());
                    expect(ruleJson(turned as unknown as Rule)).toBe(ruleJson(rule));
                    expect(parseRule(JSON.stringify(turned))).toBeNull();
                }
            }
        }
        expect(ruleJson({ ...base, holdSec: 60 })).toBe('{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false,"holdSec":60}');
        expect(ruleJson({ ...base, board: 'all', holdSec: 1800 })).toBe('{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false,"board":"all","holdSec":1800}');
        // The longest rule there is still fits what `parseRule` reads.
        const longest = ruleJson({ v: 1, when: { kind: 'drip', t: LOCK_MAX_TIME - 7, k: GIFTS_MAX, everySec: 86400 }, windowSec: 600, perNet: 100, password: false, board: 'given', holdSec: 1800 });
        expect(longest.length).toBeLessThanOrEqual(200);
        expect(parseRule(longest)).not.toBeNull();
    });

    it('a rule made before there was a choice of hold is spelled as it always was', () => {
        // The texts pinned above, once more and to the byte: nothing of the hold is in them.
        expect(ruleJson(base)).toBe('{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false}');
        expect(ruleJson({ ...base, board: 'given' })).toBe('{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false,"board":"given"}');
        const old = '{"v":1,"when":{"kind":"drip","t":1798761600,"k":3,"everySec":600},"windowSec":120,"perNet":30,"password":false}';
        expect(ruleJson(parseRule(old)!)).toBe(old);
        expect(Object.keys(parseRule(old)!)).toEqual(['v', 'when', 'windowSec', 'perNet', 'password']);
        expect(holdOf(parseRule(old)!)).toBe(HOLD_SEC);
        // A hold not chosen, held as a field with no value, is the usual one: the rule and its text are the plain ones.
        expect(readRule({ ...base, holdSec: undefined })).toEqual(base);
        expect(Object.keys(readRule({ ...base, holdSec: undefined })!)).toEqual(Object.keys(base));
        expect(ruleJson({ ...base, holdSec: undefined } as unknown as Rule)).toBe(ruleJson(base));
    });

    it('the usual hold written out, and any length not listed, is not a rule', () => {
        for (const holdSec of [900, 0, 1, 59, 61, 300, 7200, 21600, 86400, -60, 60.5, '60', '1800', null, true, false, [60], { n: 60 }, Infinity, Number.NaN]) {
            expect(readRule({ ...base, holdSec }), JSON.stringify(holdSec)).toBeNull();
            expect(isRule({ ...base, holdSec })).toBe(false);
            expect(() => ruleJson({ ...base, holdSec } as unknown as Rule)).toThrow();
        }
        const text = ruleJson({ ...base, holdSec: 180 });
        for (const other of [text.replace(':180}', ':900}'), text.replace(':180}', ':181}'), text.replace(':180}', ':"180"}'), text.replace(',"holdSec":180', ',"holdSec":180,"holdSec":180'), text.replace('"password":false,"holdSec":180', '"holdSec":180,"password":false'), text.replace('"holdSec"', '"claimSec"')]) {
            expect(parseRule(other), other).toBeNull();
        }
        // Before the board is another spelling, and so no rule's text.
        expect(parseRule('{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false,"holdSec":60,"board":"all"}')).toBeNull();
        // A hold does not stand in for a field the rule must have, nor let another field in beside it.
        expect(readRule({ v: 1, when: { kind: 'now' }, windowSec: 0, perNet: 2, holdSec: 60 })).toBeNull();
        expect(readRule({ ...base, holdSec: 60, extra: 1 })).toBeNull();
        // One from a prototype is not the rule's own.
        expect(readRule(Object.assign(Object.create({ holdSec: 60 }), base))).toEqual(base);
    });

    it('the hold of anything that is not a listed length is the usual one', () => {
        expect(holdOf(base)).toBe(900);
        for (const holdSec of HOLD_STEPS) expect(holdOf({ ...base, holdSec })).toBe(holdSec);
        for (const junk of [900, 0, -1, 61, 86400, 1e9, '60', null, undefined, {}, [], true, Number.NaN, Infinity]) expect(holdOf({ ...base, holdSec: junk } as never), JSON.stringify(junk)).toBe(900);
        expect(holdOf(null)).toBe(900);
        expect(holdOf(undefined)).toBe(900);
        expect(holdOf(Object.create({ holdSec: 60 }) as never)).toBe(900);
    });

    it('the two choices about rounds go with rounds only, written last, each left out for what a link always did', () => {
        const drip: Rule = { ...base, when: { kind: 'drip', t: T_2027, k: 5, everySec: 600 } };
        const plain = ruleJson(drip);
        expect(ruleJson({ ...drip, each: 'round' })).toBe(plain.slice(0, -1) + ',"each":"round"}');
        expect(ruleJson({ ...drip, after: 'free' })).toBe(plain.slice(0, -1) + ',"after":"free"}');
        const full = ruleJson({ ...drip, after: 'free', each: 'round', holdSec: 180, board: 'all' });
        expect(full).toBe(plain.slice(0, -1) + ',"board":"all","holdSec":180,"each":"round","after":"free"}');
        expect(parseRule(full)).toEqual({ ...drip, board: 'all', holdSec: 180, each: 'round', after: 'free' });
        // A field with no value is a choice not made: the plain rule and its plain text.
        expect(ruleJson({ ...drip, each: undefined, after: undefined } as unknown as Rule)).toBe(plain);
        // One spelling.
        expect(parseRule(plain.slice(0, -1) + ',"after":"free","each":"round"}')).toBeNull();
        // Any other value, and any other "when", is not a rule.
        for (const each of ['link', '', null, true, 1, 'ROUND']) expect(readRule({ ...drip, each }), String(each)).toBeNull();
        for (const after of ['stay', '', null, true, 1, 'round']) expect(readRule({ ...drip, after }), String(after)).toBeNull();
        for (const when of [{ kind: 'now' }, { kind: 'at', t: T_2027 }]) {
            expect(readRule({ ...base, when, each: 'round' })).toBeNull();
            expect(readRule({ ...base, when, after: 'free' })).toBeNull();
        }
        // The longest rule there is still reads back.
        const most: Rule = { v: 1, when: { kind: 'drip', t: T_2027, k: GIFTS_MAX, everySec: 86400 }, windowSec: 600, perNet: 100, password: false, board: 'given', holdSec: 1800, each: 'round', after: 'free' };
        expect(parseRule(ruleJson(most))).toEqual(most);
    });

    it('"stop" after the rounds goes with rounds only, in the same place as "free"', () => {
        const drip: Rule = { ...base, when: { kind: 'drip', t: T_2027, k: 5, everySec: 600 } };
        const plain = ruleJson(drip);
        expect(ruleJson({ ...drip, after: 'stop' })).toBe(plain.slice(0, -1) + ',"after":"stop"}');
        expect(parseRule(ruleJson({ ...drip, each: 'round', after: 'stop' }))).toEqual({ ...drip, each: 'round', after: 'stop' });
        for (const when of [{ kind: 'now' }, { kind: 'at', t: T_2027 }]) expect(readRule({ ...base, when, after: 'stop' })).toBeNull();
        for (const after of ['STOP', 'stopped', 'end']) expect(readRule({ ...drip, after }), after).toBeNull();
    });

    it('no limit per browser goes with any "when", is written last, and only where a network may have more than one', () => {
        const whens: Rule['when'][] = [{ kind: 'now' }, { kind: 'at', t: T_2027 }, { kind: 'drip', t: T_2027, k: 5, everySec: 600 }];
        for (const when of whens) {
            const rule: Rule = { ...base, when, perNet: 3 };
            const plain = ruleJson(rule);
            expect(ruleJson({ ...rule, seat: 'any' })).toBe(plain.slice(0, -1) + ',"seat":"any"}');
            expect(parseRule(plain.slice(0, -1) + ',"seat":"any"}')).toEqual({ ...rule, seat: 'any' });
            // With one per network it would say nothing more: one rule, one spelling.
            expect(readRule({ ...rule, perNet: 1, seat: 'any' })).toBeNull();
            for (const seat of ['one', 'ANY', '', null, true, 2]) expect(readRule({ ...rule, seat }), String(seat)).toBeNull();
        }
        const drip: Rule = { ...base, perNet: 3, when: { kind: 'drip', t: T_2027, k: 5, everySec: 600 } };
        expect(ruleJson({ ...drip, seat: 'any', after: 'stop', each: 'round', holdSec: 60 })).toBe(ruleJson(drip).slice(0, -1) + ',"holdSec":60,"each":"round","after":"stop","seat":"any"}');
        // One spelling: written before the rounds' choices, it is not the rule.
        expect(parseRule(ruleJson(drip).slice(0, -1) + ',"seat":"any","each":"round"}')).toBeNull();
        // Rules made before these choices keep their text, and need no new question of an older server.
        expect(newerRule(drip)).toBe(false);
        expect(newerRule({ ...drip, after: 'free', each: 'round' })).toBe(false);
        expect(newerRule({ ...drip, after: 'stop' })).toBe(true);
        expect(newerRule({ ...drip, seat: 'any' })).toBe(true);
    });

    it('the longest rule there can be reads back, within what is read', () => {
        const most: Rule = { v: 1, when: { kind: 'drip', t: LOCK_MAX_TIME - 7, k: GUARD_GIFTS_MAX, everySec: 86400 }, windowSec: 600, perNet: PER_NET_MAX, password: false, board: 'given', holdSec: 1800, each: 'round', after: 'stop', seat: 'any' };
        const text = ruleJson(most);
        expect(text.length).toBeLessThanOrEqual(RULE_TEXT_MAX - 50);
        expect(parseRule(text)).toEqual(most);
        expect(parseRule(text + ' '.repeat(RULE_TEXT_MAX))).toBeNull();
    });

    it('how many rounds there are, and when the time after them begins', () => {
        const w = { kind: 'drip', t: T_2027, k: 5, everySec: 600 } as const;
        expect([1, 5, 6, 30, 31].map(n => roundsOf(w, n))).toEqual([1, 1, 2, 6, 7]);
        // One gap after the last round began.
        expect(freeFrom(w, 30)).toBe(T_2027 + 6 * 600);
        expect(freeFrom(w, 31)).toBe(T_2027 + 7 * 600);
    });

    it('the most gifts one network can be handed: its number, its number each round, or every gift once what is left is free for all', () => {
        expect(netMost(base, 10)).toBe(2);
        expect(netMost({ ...base, seat: 'any' }, 10)).toBe(2);
        const drip: Rule = { ...base, when: { kind: 'drip', t: T_2027, k: 3, everySec: 60 } };
        expect(netMost(drip, 10)).toBe(2);
        expect(netMost({ ...drip, after: 'stop' }, 10)).toBe(2);
        // Four rounds of three (the last of one): two in each.
        expect(netMost({ ...drip, each: 'round' }, 10)).toBe(8);
        expect(netMost({ ...drip, after: 'free' }, 10)).toBe(10);
        expect(netMost({ ...drip, each: 'round', after: 'free' }, 10)).toBe(10);
    });

    it('what is read is a fresh object, not the one given', () => {
        const given = { v: 1, when: { kind: 'at', t: T_2027 }, windowSec: 0, perNet: 1, password: false };
        const r = readRule(given)!;
        expect(r).toEqual(given);
        expect(r).not.toBe(given);
        expect(r.when).not.toBe(given.when);
    });

    describe('an end', () => {
        const at: Rule = { v: 1, when: { kind: 'at', t: T_2027 }, windowSec: 30, perNet: 2, password: false };
        const drip: Rule = { v: 1, when: { kind: 'drip', t: T_2027, k: 2, everySec: 600 }, windowSec: 0, perNet: 2, password: false };

        it('the numbers the page and the guard share', () => {
            expect(END_MIN_SEC).toBe(3600);
            expect(END_AHEAD_DAYS).toBe(60);
            expect(KEEP_ENDED_SEC).toBe(7 * 86400);
        });

        it('goes with "now" and "at", is written last, and reads back', () => {
            for (const rule of [{ ...base, end: T_2027 }, { ...at, end: T_2027 + 3600 }, { ...base, seat: 'any', end: T_2027 } as Rule, { ...at, board: 'all', holdSec: 60, seat: 'any', end: T_2027 + 86400 } as Rule]) {
                const text = ruleJson(rule);
                expect(text.endsWith(`,"end":${rule.end}}`)).toBe(true);
                expect(parseRule(text)).toEqual(rule);
            }
            expect(ruleJson({ ...base, seat: 'any', end: T_2027 })).toBe(`{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false,"seat":"any","end":${T_2027}}`);
        });

        it('a rule without one is spelled as it always was', () => {
            expect(ruleJson(at)).toBe(`{"v":1,"when":{"kind":"at","t":${T_2027}},"windowSec":30,"perNet":2,"password":false}`);
            // A screen's state may hold the field with no value: no end.
            expect(readRule({ ...at, end: undefined })).toEqual(at);
        });

        it('is refused with rounds, off a whole minute, at or before the set time, or of another kind', () => {
            expect(isRule({ ...drip, end: T_2027 + 86400 })).toBe(false);
            expect(isRule({ ...drip, after: 'stop', end: T_2027 + 86400 })).toBe(false);
            expect(isRule({ ...base, end: T_2027 + 30 })).toBe(false);
            expect(isRule({ ...at, end: T_2027 })).toBe(false);
            expect(isRule({ ...at, end: T_2027 - 60 })).toBe(false);
            for (const end of ['1', null, 1.5, -60, LOCK_MAX_TIME + 60, true]) expect(isRule({ ...base, end }), String(end)).toBe(false);
        });

        it('is never held to the least or the most length: a rule kept by a page keeps reading', () => {
            // One minute after the set time: the page and the guard's quote refuse it, the rule does not.
            expect(isRule({ ...at, end: T_2027 + 60 })).toBe(true);
            expect(isRule({ ...at, end: T_2027 + 400 * 86400 })).toBe(true);
        });

        it('makes the rule a newer one, shown to the guard before anything is paid', () => {
            expect(newerRule(at)).toBe(false);
            expect(newerRule({ ...at, end: T_2027 + 3600 })).toBe(true);
            expect(newerRule({ ...base, end: T_2027 })).toBe(true);
        });

        it('the longest rule with an end reads back, within what is read', () => {
            const most: Rule = { v: 1, when: { kind: 'at', t: LOCK_MAX_TIME - 3600 * 2 - 7 }, windowSec: 600, perNet: PER_NET_MAX, password: true, board: 'given', holdSec: 1800, seat: 'any', end: LOCK_MAX_TIME - 7 };
            const text = ruleJson(most);
            expect(text.length).toBeLessThanOrEqual(200);
            expect(parseRule(text)).toEqual(most);
        });

        it('when the link stops handing out: the end, the end of the rounds with "stop", or never', () => {
            expect(stopAtOf({ ...at, end: T_2027 + 3600 }, 5)).toBe(T_2027 + 3600);
            expect(stopAtOf(at, 5)).toBeNull();
            expect(stopAtOf({ ...drip, after: 'stop' }, 5)).toBe(freeFrom({ t: T_2027, k: 2, everySec: 600 }, 5));
            expect(stopAtOf({ ...drip, after: 'free' }, 5)).toBeNull();
        });

        it('from when taking back is safe: two holds after the stop, or a draw\'s winner and its hold, whichever is later', () => {
            expect(safeAfterStop({ ...at, end: T_2027 + 3600 }, 5)).toBe(T_2027 + 3600 + 2 * HOLD_SEC);
            expect(safeAfterStop({ ...at, holdSec: 60, end: T_2027 + 3600 }, 5)).toBe(T_2027 + 3600 + 120);
            // A set time with a draw and the least end: the draw's winner has come and gone before the end.
            expect(safeAfterStop({ ...at, windowSec: 600, holdSec: 1800, end: T_2027 + END_MIN_SEC }, 5)).toBe(T_2027 + END_MIN_SEC + 3600);
            const stop = freeFrom({ t: T_2027, k: 2, everySec: 600 }, 5);
            expect(safeAfterStop({ ...drip, after: 'stop' }, 5)).toBe(stop + 2 * HOLD_SEC);
            expect(safeAfterStop({ ...drip, windowSec: 300, after: 'stop' }, 5)).toBe(stop + 2 * HOLD_SEC);
            expect(safeAfterStop(at, 5)).toBeNull();
            expect(safeAfterStop({ ...drip, after: 'free' }, 5)).toBeNull();
        });

        it('an older reader takes no rule with an end: its fields were these, and an end is not among them', () => {
            // The fields a rule might have before the end came (the reader of 03b5118), kept here as they were.
            const OLD = new Set(['v', 'when', 'windowSec', 'perNet', 'password', 'board', 'holdSec', 'each', 'after', 'seat']);
            const withEnd = JSON.parse(ruleJson({ ...at, end: T_2027 + 3600 })) as Record<string, unknown>;
            expect(Object.keys(withEnd).filter(k => !OLD.has(k))).toEqual(['end']);
            expect(Object.keys(JSON.parse(ruleJson(at)) as object).every(k => OLD.has(k))).toBe(true);
        });

        it('a link with an end is forgotten a week and one hold after it; any other, KEEP_SEC after it is made', () => {
            const made = (T_2027 - 86400) * 1000;
            expect(forgetOf({ ...at, end: T_2027 + 3600 }, made)).toBe(T_2027 + 3600 + HOLD_SEC + KEEP_ENDED_SEC);
            expect(forgetOf({ ...at, holdSec: 1800, end: T_2027 + 3600 }, made)).toBe(T_2027 + 3600 + 1800 + KEEP_ENDED_SEC);
            expect(forgetOf(at, made)).toBe(T_2027 - 86400 + KEEP_SEC);
            // "Stop" after the rounds keeps the link as long as any other.
            expect(forgetOf({ ...drip, after: 'stop' }, made)).toBe(T_2027 - 86400 + KEEP_SEC);
        });
    });

    describe('a hold of an hour', () => {
        const at: Rule = { v: 1, when: { kind: 'at', t: T_2027 }, windowSec: 30, perNet: 2, password: false };

        it('goes with any rule, written where every hold is, and reads back', () => {
            for (const rule of [{ ...base, holdSec: 3600 } as Rule, { ...at, holdSec: 3600 } as Rule, { ...at, board: 'given', holdSec: 3600, seat: 'any', end: T_2027 + 86400 } as Rule]) {
                expect(parseRule(ruleJson(rule))).toEqual(rule);
                expect(holdOf(rule)).toBe(3600);
            }
            expect(ruleJson({ ...base, holdSec: 3600 })).toBe('{"v":1,"when":{"kind":"now"},"windowSec":0,"perNet":2,"password":false,"holdSec":3600}');
        });

        it('makes the rule a newer one; every other length does not', () => {
            expect(newerRule({ ...base, holdSec: 3600 })).toBe(true);
            for (const holdSec of [60, 180, 1800] as const) expect(newerRule({ ...base, holdSec })).toBe(false);
            expect(newerRule(base)).toBe(false);
        });
    });

    describe('the least end', () => {
        it('an hour, or the draw at the set time and its hold where they are longer', () => {
            expect(endMinOf({ windowSec: 0 })).toBe(END_MIN_SEC);
            expect(endMinOf({ windowSec: 600, holdSec: 1800 })).toBe(END_MIN_SEC);
            expect(endMinOf({ windowSec: 30, holdSec: 3600 })).toBe(3630);
            expect(endMinOf({ windowSec: 600, holdSec: 3600 })).toBe(4200);
            // A hold that is no listed length is the usual one, as everywhere.
            expect(endMinOf({ windowSec: 600, holdSec: 7200 })).toBe(END_MIN_SEC);
        });

        it('an end at the least of a draw of ten minutes and an hour\'s hold comes after its winners and their gifts', () => {
            const rule: Rule = { v: 1, when: { kind: 'at', t: T_2027 }, windowSec: 600, perNet: 2, password: false, holdSec: 3600 };
            const end = T_2027 + endMinOf(rule);
            expect(safeAfterStop({ ...rule, end }, 5)).toBe(end + 2 * 3600);
        });
    });

    describe('names taken ahead', () => {
        const at: Rule = { v: 1, when: { kind: 'at', t: T_2027 }, windowSec: 30, perNet: 2, password: false };

        it('the lengths a giver may choose', () => {
            expect([...EARLY_STEPS]).toEqual([1800, 3600, 7200, 10800, 21600, 43200, 86400]);
        });

        it('go with a set time and a draw, are written last, and read back', () => {
            for (const early of EARLY_STEPS) {
                const rule: Rule = { ...at, early };
                const text = ruleJson(rule);
                expect(text).toBe(`${ruleJson(at).slice(0, -1)},"early":${early}}`);
                expect(parseRule(text)).toEqual(rule);
            }
            const most: Rule = { ...at, board: 'all', holdSec: 3600, seat: 'any', end: T_2027 + 86400, early: 7200 };
            expect(ruleJson(most)).toBe(`{"v":1,"when":{"kind":"at","t":${T_2027}},"windowSec":30,"perNet":2,"password":false,"board":"all","holdSec":3600,"seat":"any","end":${T_2027 + 86400},"early":7200}`);
            expect(parseRule(ruleJson(most))).toEqual(most);
            // Whatever order its fields came in, one spelling; before the end is another, and no rule's text.
            expect(ruleJson(Object.fromEntries(Object.entries(most).reverse()) as unknown as Rule)).toBe(ruleJson(most));
            expect(parseRule(ruleJson(most).replace(`,"end":${T_2027 + 86400},"early":7200`, `,"early":7200,"end":${T_2027 + 86400}`))).toBeNull();
        });

        it('a rule without them is spelled as it always was', () => {
            expect(ruleJson(at)).toBe(`{"v":1,"when":{"kind":"at","t":${T_2027}},"windowSec":30,"perNet":2,"password":false}`);
            expect(readRule({ ...at, early: undefined })).toEqual(at);
            expect(Object.keys(readRule({ ...at, early: undefined })!)).toEqual(Object.keys(at));
        });

        it('are refused without a set time, without a draw, for a length not listed, or of another kind', () => {
            expect(isRule({ ...base, early: 3600 })).toBe(false);
            expect(isRule({ ...at, windowSec: 0, early: 3600 })).toBe(false);
            expect(isRule({ v: 1, when: { kind: 'drip', t: T_2027, k: 2, everySec: 600 }, windowSec: 30, perNet: 2, password: false, early: 3600 })).toBe(false);
            for (const early of [0, 60, 900, 1799, 1801, 5400, 172800, -3600, 3600.5, '3600', null, true, [3600], Infinity, Number.NaN]) {
                expect(readRule({ ...at, early }), JSON.stringify(early)).toBeNull();
                expect(() => ruleJson({ ...at, early } as unknown as Rule)).toThrow();
            }
            // One from a prototype is not the rule's own.
            expect(readRule(Object.assign(Object.create({ early: 3600 }), at))).toEqual(at);
        });

        it('make the rule a newer one, shown to the guard before anything is paid', () => {
            expect(newerRule(at)).toBe(false);
            for (const early of EARLY_STEPS) expect(newerRule({ ...at, early })).toBe(true);
        });

        it('never go with a big link, which has no draw', () => {
            expect(fitsCount({ ...at, early: 3600 }, GIFTS_MAX)).toBe(true);
            expect(fitsCount({ ...at, early: 3600 }, GIFTS_MAX + 1)).toBe(false);
        });

        it('an older reader takes no rule with them: its fields were these, and names ahead are not among them', () => {
            const OLD = new Set(['v', 'when', 'windowSec', 'perNet', 'password', 'board', 'holdSec', 'each', 'after', 'seat', 'end']);
            expect(Object.keys(JSON.parse(ruleJson({ ...at, early: 3600 })) as object).filter(k => !OLD.has(k))).toEqual(['early']);
        });

        it('the longest rule with them reads back, within what is read', () => {
            const most: Rule = { v: 1, when: { kind: 'at', t: LOCK_MAX_TIME - 3600 * 3 - 7 }, windowSec: 600, perNet: PER_NET_MAX, password: true, board: 'given', holdSec: 3600, seat: 'any', end: LOCK_MAX_TIME - 7, early: 86400 };
            const text = ruleJson(most);
            expect(text.length).toBeLessThanOrEqual(220);
            expect(text.length).toBeLessThan(RULE_TEXT_MAX);
            expect(parseRule(text)).toEqual(most);
        });

        it('when one whose name was taken comes back: from the end of the draw to the end of a winner\'s hold, in whole minutes', () => {
            const ahead: Rule = { ...at, early: 7200 };
            expect(comeBackOf(ahead)).toEqual({ from: T_2027, to: T_2027 + HOLD_SEC });
            expect(comeBackOf({ ...at, windowSec: 600, holdSec: 3600 })).toEqual({ from: T_2027 + 600, to: T_2027 + 4200 });
            expect(comeBackOf({ ...at, windowSec: 90, holdSec: 60 })).toEqual({ from: T_2027 + 60, to: T_2027 + 120 });
            // Over midnight: a set time five minutes before it, a draw of ten minutes and an hour's hold.
            const t = T_2027 - 300;
            expect(comeBackOf({ ...at, when: { kind: 'at', t }, windowSec: 600, holdSec: 3600 })).toEqual({ from: T_2027 + 300, to: T_2027 + 3900 });
            expect(new Date(t * 1000).getUTCDate()).not.toBe(new Date((T_2027 + 300) * 1000).getUTCDate());
            expect(comeBackOf(base)).toBeNull();
            expect(comeBackOf({ ...base, when: { kind: 'drip', t: T_2027, k: 1, everySec: 600 }, windowSec: 30 })).toBeNull();
        });
    });
});
