/*
 * The figures and the wording of time that every screen of a timed gift shares. It leans on nothing but the page's
 * language, so the shop (the list of gifts sent) can say a gift's time without fetching the signing library.
 */
import { getLang, localeOf } from '../i18n';

/**
 * From the lock time to the moment a gift can usually be taken, in seconds: fifty minutes. Measured on the 4,000
 * blocks of 2 to 29 November 2026 (half of 38,995 lock times were open 52 minutes after; `private/timelock-measure`).
 * It is part of what a link means on screen: changed, old links name a slightly different "around" time, and lock
 * and open exactly as before.
 */
export const LAG_SECONDS = 50 * 60;
/** The usual range of the same wait, from the same measurement: 35 minutes to 1 hour 50 minutes after the lock time. */
export const USUAL_FROM_SECONDS = 35 * 60;
export const USUAL_TO_SECONDS = 110 * 60;
/** A gift is funded as a timed one only while its lock time is at least this far away: ten minutes. */
export const FUND_MARGIN_SECONDS = 10 * 60;
/** The opening time a giver may pick: from an hour and a half ahead (the lock is then forty minutes ahead) to 92 days. */
export const AHEAD_MIN_SECONDS = 90 * 60;
export const AHEAD_MAX_SECONDS = 92 * 86400;
/** The time a gift is said to open around, from its lock time. */
export const aroundOf = (opensAt: number): number => opensAt + LAG_SECONDS;

/**
 * A moment in full, in the reader's own zone: the hour and minute, the weekday, the date with its year, and the
 * zone's name ("20:00 Thursday, 24/12/2026 (GMT+7)"). Always made from the number of seconds itself.
 */
export function fmtWhen(sec: number): string {
    const d = new Date(sec * 1000);
    try {
        const locale = localeOf(getLang());
        const day = new Intl.DateTimeFormat(locale, { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
        const zone = new Intl.DateTimeFormat(locale, { hour: '2-digit', timeZoneName: 'short' }).formatToParts(d).find(p => p.type === 'timeZoneName')?.value ?? '';
        return `${fmtClock(sec)} ${day}${zone === '' ? '' : ` (${zone})`}`;
    } catch {
        return d.toString();
    }
}

/**
 * A moment in short: the hour and minute, the weekday and the day and month ("20:00 Monday, 14/12"), in the reader's
 * own zone. For the end of a guarded link, which is never far from its start.
 */
export function fmtEnd(sec: number): string {
    try {
        return `${fmtClock(sec)} ${new Intl.DateTimeFormat(localeOf(getLang()), { weekday: 'long', day: '2-digit', month: '2-digit' }).format(new Date(sec * 1000))}`;
    } catch {
        return fmtClock(sec);
    }
}

/** The hour and minute alone, for the ends of a range that stands beside a full date. */
export function fmtClock(sec: number): string {
    try {
        return new Intl.DateTimeFormat(localeOf(getLang()), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(sec * 1000));
    } catch {
        return '';
    }
}
