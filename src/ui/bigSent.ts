/*
 * The giver's record of a big link (a guarded link of more than `GIFTS_MAX` gifts): ONE record for the whole link, in
 * place of a record for each gift. It holds what the giver may want to see again on "Gifts sent": how many gifts,
 * what they come to, the smallest and the largest, the rule the server hands them out by, when it was made and the day
 * the server forgets it. Never a key, a link, the rescue line, the posted link or a gift's address: the record type
 * has no field that could carry one, and every field is read back on its own.
 *
 * Written once its gifts are seen paid, and again with its rule once the server took it, unless the giver switched
 * records off (`autoKeep`). Only the giver's piece of
 * the page uses this file.
 */
import { BIG_GIFTS_MAX, GIFTS_MAX } from '../core/limits';
import { KEEP_SEC, parseRule } from '../core/guard/rule';
import { autoKeep, dressOf } from './kept';

const BIG_KEY = 'gift.big';
/** The most records kept; the oldest go first. */
export const BIG_KEPT_MAX = 20;

export interface BigSent {
    /** When the link was made, ms since 1970: also what tells one record from another. */
    readonly at: number;
    /** How many gifts the link has. */
    readonly n: number;
    /** What every gift comes to, the fee the giver added included, in sats, as digits. The wrapper's price is not in it. */
    readonly sats: string;
    /** The smallest gift and the largest, in sats, as digits. */
    readonly min: string;
    readonly max: string;
    readonly wrapper: string;
    /** How the giver dressed the wrapper (a recipe in its one spelling). */
    readonly dress?: string;
    /**
     * The rule the server hands the gifts out by, in its one spelling (`ruleJson`), and the day the server forgets the
     * link, unix seconds. Both absent while this page has not seen the server take the link (the gifts were paid, and
     * the tab may have closed before): the card then offers only the way back.
     */
    readonly rule?: string;
    readonly until?: number;
    /**
     * A short mark of the link (`core/linkMark.ts`): eight hexadecimal characters made from public data, so that a
     * pasted rescue line of another link of the same size is told apart. Absent in a record written before it.
     */
    readonly mark?: string;
}

const DIGITS = /^\d{1,30}$/;
const MARK = /^[0-9a-f]{8}$/;

/** One record read back from storage, or null for anything that is not one. Storage is not trusted. */
function cleanBig(x: unknown): BigSent | null {
    if (typeof x !== 'object' || x === null || Array.isArray(x)) return null;
    const r = x as Record<string, unknown>;
    if (typeof r.at !== 'number' || !Number.isSafeInteger(r.at) || r.at <= 0) return null;
    if (typeof r.n !== 'number' || !Number.isInteger(r.n) || r.n <= GIFTS_MAX || r.n > BIG_GIFTS_MAX) return null;
    for (const f of [r.sats, r.min, r.max]) if (typeof f !== 'string' || !DIGITS.test(f)) return null;
    const [sats, min, max] = [BigInt(r.sats as string), BigInt(r.min as string), BigInt(r.max as string)];
    // The figures of one link: the smallest no larger than the largest, and every gift together no more or less than they allow.
    if (min > max || sats < min * BigInt(r.n) || sats > max * BigInt(r.n)) return null;
    // A rule and a day together, or neither (a link this page did not see taken).
    const taken = r.rule !== undefined || r.until !== undefined;
    if (taken && (typeof r.rule !== 'string' || parseRule(r.rule) === null)) return null;
    // The day the server forgets it: no earlier than the link was made, and no later than the server keeps one from then.
    if (taken && (typeof r.until !== 'number' || !Number.isSafeInteger(r.until) || r.until < Math.floor(r.at / 1000) || r.until > r.at / 1000 + KEEP_SEC + 86400)) return null;
    const dress = dressOf(r.dress);
    return {
        at: r.at,
        n: r.n,
        sats: r.sats as string,
        min: r.min as string,
        max: r.max as string,
        wrapper: typeof r.wrapper === 'string' ? [...r.wrapper].slice(0, 40).join('') : '',
        ...(dress !== undefined ? { dress } : {}),
        ...(taken ? { rule: r.rule as string, until: r.until as number } : {}),
        ...(typeof r.mark === 'string' && MARK.test(r.mark) ? { mark: r.mark } : {}),
    };
}

/** The records of big links, newest first. Empty when there are none or storage cannot be read. */
export function loadBig(): BigSent[] {
    try {
        const raw = localStorage.getItem(BIG_KEY);
        const list: unknown = raw === null ? [] : JSON.parse(raw);
        return (Array.isArray(list) ? list : [])
            .map(cleanBig)
            .filter((k): k is BigSent => k !== null)
            .sort((a, b) => b.at - a.at)
            .slice(0, BIG_KEPT_MAX);
    } catch {
        return [];
    }
}

/** Write the list as it is given (already read through `cleanBig`), or take the key away when it is empty. */
function writeBig(list: readonly BigSent[]): boolean {
    try {
        if (list.length === 0) localStorage.removeItem(BIG_KEY);
        else localStorage.setItem(BIG_KEY, JSON.stringify(list));
        return true;
    } catch {
        return false;
    }
}

/**
 * Remember a big link: one record, which replaces one made at the same moment (a screen drawn again writes the same
 * record again). Nothing is written while records are switched off. False when nothing was written.
 */
export function rememberBig(record: BigSent): boolean {
    const k = cleanBig(record);
    if (k === null || !autoKeep()) return false;
    return writeBig([k, ...loadBig().filter(x => x.at !== k.at)].slice(0, BIG_KEPT_MAX));
}

/** Forget the record of the big link made at `at`. */
export function forgetBig(at: number): void {
    writeBig(loadBig().filter(x => x.at !== at));
}
