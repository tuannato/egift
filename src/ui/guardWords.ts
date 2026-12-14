/*
 * A guarded link's rule in words, for the few places that say it: the giver's panel and screens (`guardGiver.ts`)
 * and the card of a batch sent on the home screen. Small and with nothing of the giver's piece in it, because the
 * home screen is part of the shop: it reads the rule kept with a sent batch, and needs no more than these words.
 */
import { HOLD_SEC, holdOf, type Rule, type RuleWhen } from '../core/guard/rule';
import { getLang, localeOf, t } from '../i18n';
import type { Child } from './dom';
import { h } from './dom';
import { fmtEnd, fmtWhen } from './timedText';

/** A day, written out in the page's language. */
export function fmtDay(sec: number): string {
    const d = new Date(sec * 1000);
    try {
        return new Intl.DateTimeFormat(localeOf(getLang()), { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
    } catch {
        return d.toDateString();
    }
}

/** A length of time in the shortest words: seconds, minutes, hours or days, whichever is whole. */
export function fmtSpan(sec: number): string {
    if (sec === 86400) return t('guard.dur.day');
    if (sec % 86400 === 0) return t('guard.dur.days', { n: sec / 86400 });
    if (sec % 3600 === 0) return t('guard.dur.h', { n: sec / 3600 });
    if (sec % 60 === 0) return t('guard.dur.m', { n: sec / 60 });
    return t('guard.dur.s', { n: sec });
}

/**
 * A draw's length. A minute is said as sixty seconds: "the first 1 min" reads badly in every language, and the
 * lengths around it (30 s, 2 min) are said in their own units anyway.
 */
export const fmtDraw = (sec: number): string => (sec === 60 ? t('guard.dur.s', { n: sec }) : fmtSpan(sec));

/** "Every minute", "every hour", "every day": a gap of one whole unit, said without the number; null for any other. */
function everyOne(sec: number): string | null {
    if (sec === 60) return t('guard.every.m1');
    if (sec === 3600) return t('guard.every.h1');
    if (sec === 86400) return t('guard.every.day');
    return null;
}

/**
 * The rule in its short words, the parts joined by `sep`: what the step that posts the link and the sent card say.
 * `noPassword`: say "no password" too, where nothing else says it.
 */
export function ruleShort(rule: Rule, sep: string, noPassword: boolean): string {
    const parts = [whenShort(rule.when)];
    // The end, right after when the hand-out starts.
    if (rule.end !== undefined) parts.push(t('guard.short.end', { time: fmtEnd(rule.end) }));
    if (rule.windowSec > 0) parts.push(t('guard.short.window', { len: fmtDraw(rule.windowSec) }));
    parts.push(t(rule.each !== undefined ? 'guard.short.pernet.each' : 'guard.short.pernet', { n: rule.perNet }));
    if (rule.seat !== undefined) parts.push(t('guard.short.seat.any'));
    if (rule.after !== undefined) parts.push(t(rule.after === 'stop' ? 'guard.short.stop' : 'guard.short.free'));
    // Only a length the giver chose: the usual one goes without saying.
    if (holdOf(rule) !== HOLD_SEC) parts.push(t('guard.short.hold', { len: fmtSpan(holdOf(rule)) }));
    if (rule.password) parts.push(t('guard.short.pw'));
    else if (noPassword) parts.push(t('guard.short.nopw'));
    if (rule.board !== undefined) parts.push(t(rule.board === 'all' ? 'guard.short.board.all' : 'guard.short.board.given'));
    return parts.join(sep);
}

/** When the gifts go out, in short words. Rounds say when the first one is, as "at a set time" says its time. */
export function whenShort(w: RuleWhen): string {
    if (w.kind === 'now') return t('guard.short.now');
    if (w.kind === 'at') return t('guard.short.at', { time: fmtWhen(w.t) });
    const one = everyOne(w.everySec);
    return one !== null ? t('guard.short.drip.one', { k: w.k, every: one, time: fmtWhen(w.t) }) : t('guard.short.drip', { k: w.k, every: fmtSpan(w.everySec), time: fmtWhen(w.t) });
}

/** The first letter as a capital, for short words that begin a line (a no-op in a script without capitals). */
export const capFirst = (s: string): string => (s === '' ? s : s.charAt(0).toLocaleUpperCase(localeOf(getLang())) + s.slice(1));

/**
 * A sentence with one phrase in bold: `text` holds `{slot}` where `strong` goes. Each language places the phrase
 * where its grammar wants it; a sentence without the slot is said as it is.
 */
export function withStrong(text: string, slot: string, strong: string): Child[] {
    const at = text.indexOf(`{${slot}}`);
    if (at < 0) return [text];
    return [text.slice(0, at), h('span', { class: 'strong' }, strong), text.slice(at + slot.length + 2)];
}
