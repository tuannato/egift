/*
 * What every screen of a timed gift says about its time, in one place.
 *
 * A link carries the lock time `T`: before it the network lets nobody move the gift. After it the network still
 * needs six blocks stamped later than `T` (the median of eleven must pass it), which most often takes about fifty
 * minutes. So the time a giver types, and the time every screen names as "opens around", is `X = T + LAG`; `T`
 * itself is said as the one certain thing: nobody before it.
 */
import { blocksNeeded, isOpen } from '../core';
import type { Chain, ChainTime } from '../core';
import { getLang, localeOf, t } from '../i18n';
import { h } from './dom';
import { USUAL_FROM_SECONDS, USUAL_TO_SECONDS, aroundOf, fmtClock, fmtWhen } from './timedText';
import { waitRoom } from './waitRoom';

export * from './timedText';

const BLOCK_SECONDS = 600;
/** Further off than this (three hours), the countdown is said in whole hours. */
const ROUND_HOURS_MINUTES = 180;
/** No new block for this long (thirty minutes, about one block in twenty) once the time has come: the screen says the network is slow. */
const SLOW_SECONDS = 1800;
/** Further off than this, by the chain's own time, a lock was not made by this page: 93 days. */
const FAR_SECONDS = 93 * 86400;

const fmtNum = (n: number): string => {
    try {
        return new Intl.NumberFormat(localeOf(getLang())).format(n);
    } catch {
        return String(n);
    }
};

/**
 * "3 days 4 hours", "5 hours", "2 hours 12 minutes", "40 minutes": never seconds. Far off the figure is rounded, so it
 * claims no more than an estimate knows: over a day, days and hours; over three hours, hours; under an hour, minutes.
 */
export function fmtLeft(seconds: number): string {
    const unit = (n: number, u: 'day' | 'hour' | 'minute'): string => {
        try {
            return new Intl.NumberFormat(localeOf(getLang()), { ['style']: 'unit', unit: u, unitDisplay: 'long' }).format(n);
        } catch {
            return `${n} ${u[0]}`;
        }
    };
    const mins = Math.max(1, Math.ceil(seconds / 60));
    if (mins < 60) return unit(mins, 'minute');
    if (mins > ROUND_HOURS_MINUTES) {
        const hours = Math.round(mins / 60);
        const d = Math.floor(hours / 24);
        return [d > 0 ? unit(d, 'day') : '', d === 0 || hours % 24 > 0 ? unit(hours % 24, 'hour') : ''].filter(x => x !== '').join(' ');
    }
    const d = Math.floor(mins / 1440);
    const hrs = Math.floor((mins % 1440) / 60);
    return [d > 0 ? unit(d, 'day') : '', d > 0 || hrs > 0 ? unit(hrs, 'hour') : '', unit(mins % 60, 'minute')].filter(x => x !== '').join(' ');
}

/** "Opens around 08:00 Thursday … (usually between 07:45 and 09:00)." */
export const aroundLine = (opensAt: number): string => t('timed.around', { time: fmtWhen(aroundOf(opensAt)), from: fmtClock(opensAt + USUAL_FROM_SECONDS), to: fmtClock(opensAt + USUAL_TO_SECONDS) });

/**
 * The block figures beside the time, never instead of it: where the chain is, and about where the gift opens. The
 * block is the time it opens around, at one block every ten minutes from `now` (the newest block's time when "now" is
 * not known), so it agrees with the countdown.
 */
export function blocksLine(ct: ChainTime, opensAt: number, now?: number | null): string {
    const from = now ?? ct.time;
    const at = ct.height + Math.max(0, Math.round((aroundOf(opensAt) - from) / BLOCK_SECONDS));
    return t('timed.blocks', { at: fmtNum(at), now: fmtNum(ct.height), n: fmtNum(at - ct.height) });
}

// ---- The trusted clock ----

/** Unix seconds, now. */
export type Now = () => number;

let source: (() => Promise<number | null>) | null = null;
/** Tests and the dev demo: where "now" comes from in place of the page's own host (unix seconds, or null for "not known"). `null` puts the host back. */
export function setClockSource(fn: (() => Promise<number | null>) | null): void {
    source = fn;
}

/** The `Date` header of this page's own host: a clock the device's owner did not set. */
async function hostTime(): Promise<number | null> {
    const res = await fetch('/', { method: 'HEAD', cache: 'no-store' });
    const ms = Date.parse(res.headers.get('date') ?? '');
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * A clock to hold a lock time against: the host's, carried on by the time that has passed on this page since it was
 * read. The device's own clock is used only when the two agree within two minutes (it then says the seconds the
 * header leaves out). Null when the host's time cannot be had: then nothing that needs "now" is decided.
 */
export async function trustedClock(): Promise<Now | null> {
    const at = performance.now();
    let host: number | null;
    try {
        host = await (source ?? hostTime)();
    } catch {
        host = null;
    }
    if (host === null || !Number.isFinite(host) || host <= 0) return null;
    const base = host;
    if (Math.abs(Date.now() / 1000 - base) <= 120) return () => Math.floor(Date.now() / 1000);
    return () => Math.floor(base + (performance.now() - at) / 1000);
}

// ---- The receiver's view of a gift that waits ----

/** The chain's clock as this tab last read it: a screen drawn again (a change of language) starts from it. Memory only. */
let lastClock: ChainTime | null = null;
/** For tests. */
export function forgetClock(): void {
    lastClock = null;
}

/**
 * The part of a screen that says when a timed gift opens, kept true by itself: one countdown to the estimated
 * opening, the certain line, the block figures, the gate of six blocks once the time has come (drawn by the status bar), and the safety sentence.
 */
export interface TimedWatch {
    /** The heading: "opens at a set time", then "the time has come". */
    readonly title: HTMLElement;
    readonly el: HTMLElement;
    /** The chain's clock has passed the lock time: the gift can be taken. Never true from the device's clock. */
    readonly open: boolean;
    /** Called after every repaint, and once when the gift opens. */
    listen(fn: () => void): void;
    /**
     * The gate of the status bar: how many of the six blocks the network has stamped past the lock time (0 to 5),
     * once the time has come and the chain is not open yet. Null before that, and when it is open.
     */
    gate(): number | null;
    /**
     * The lock time is still more than `NEAR_SECONDS` ahead of "now" (`nowS`) and of every block stamp read (one stamped
     * past it means the gate): nobody can take the gift for a while yet. False whenever either clock is not known, so a
     * doubt reads as "near".
     */
    far(): boolean;
    /** Put a node right under the countdown (after the line of blocks still needed), above the rest. */
    underCount(node: Node): void;
    stop(): void;
}

/** Nearer the lock time than this (15 minutes), a waiting screen reads at its usual pace again. */
const NEAR_SECONDS = 900;

/**
 * Whether the gift is open is decided by the chain's clock alone (`isOpen`). The device's clock only paints the
 * countdown, and only where the trusted clock or the newest block's time bears it out.
 */
export function timedWatch(chain: Chain, opensAt: number): TimedWatch {
    const title = h('h1', null, t('pkg.timed.title'));
    const label = h('p', { class: 'label timed-label' }, t('pkg.timed.left'));
    const figure = h('p', { class: 'timed-count', role: 'timer' });
    const need = h('p', { class: 'timed-need', role: 'status', 'aria-live': 'polite', hidden: true });
    const slow = h('p', { class: 'note timed-slow', role: 'status', hidden: true }, t('pkg.timed.slow'));
    const certain = h('p', { class: 'strong timed-certain' }, t('timed.certain', { time: fmtWhen(opensAt) }));
    const around = h('p', { class: 'note timed-around' }, aroundLine(opensAt));
    const blocks = h('p', { class: 'note mono timed-blocks', hidden: true });
    const retry = h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => void read() }, t('common.retry'));
    const unread = h('div', { class: 'stack', hidden: true }, h('p', { class: 'warning' }, t('pkg.timed.unread')), h('div', null, retry));
    // Never folded, on both faces of the screen: a balance that cannot be taken yet is what a bait looks like.
    const safety = h('p', { class: 'warning danger timed-safety' }, t('pkg.timed.safety'));
    // A lock further off than this page ever makes one (92 days at the most): said, and nothing is held back for it.
    const far = h('p', { class: 'warning timed-far', hidden: true }, t('pkg.timed.far', { time: fmtWhen(aroundOf(opensAt)) }));
    const el = h('div', { class: 'stack timed' }, label, figure, need, slow, certain, around, blocks, far, unread, safety);
    const room = waitRoom(el, label, figure);

    let ct: ChainTime | null = lastClock;
    let now: Now | null = null;
    /** The newest block this page knows, and since when it has been the newest (this page's steady seconds). */
    let tipHeight = -1;
    let tipSince = 0;
    const steady = (): number => performance.now() / 1000;
    let open = false;
    /** Blocks done while the chain is not open yet (see `gate`). */
    let gateBlocks: number | null = null;
    let stopped = false;
    /** The first read of the chain's clock has come back, with an answer or without: only then is "could not be read" said. */
    let tried = false;
    const listeners: (() => void)[] = [];
    const tell = (): void => listeners.forEach(fn => fn());

    /** "Now" for the countdown: the trusted clock, else the device's when the newest block's time bears it out (within two hours). */
    const nowS = (): number | null => {
        if (now) return now();
        const dev = Math.floor(Date.now() / 1000);
        return ct && Math.abs(dev - ct.time) <= 7200 ? dev : null;
    };

    function paint(): void {
        if (stopped || open) return;
        const n = nowS();
        const k = ct ? blocksNeeded(ct.times, opensAt) : null;
        // The time has come: by the clock, or by a block already stamped later than it.
        const come = (n !== null && n >= opensAt) || (k !== null && k < 6);
        title.textContent = t(come ? 'pkg.timed.title.wait' : 'pkg.timed.title');
        around.hidden = come;
        gateBlocks = come && k !== null ? Math.max(0, Math.min(5, 6 - k)) : null;
        need.hidden = gateBlocks === null;
        unread.hidden = ct !== null || !tried;
        far.hidden = !(ct !== null && opensAt - ct.time > FAR_SECONDS);
        blocks.hidden = ct === null;
        let left: number | null = null;
        if (!come) left = n === null ? null : aroundOf(opensAt) - n;
        else if (k !== null && ct) {
            need.textContent = t('pkg.timed.need', { k, min: k * 10 });
            blocks.textContent = t('timed.blocks.after', { now: fmtNum(ct.height), at: fmtNum(ct.height + k) });
            // Blocks times ten minutes, held until the next block: a block keeps no memory of the wait, so the next
            // one is still about ten minutes off however long it has been. The figure never runs out on its own.
            left = k * BLOCK_SECONDS;
        }
        // No new block for half an hour once the time has come: said, beside a figure that stays as it is. Only where
        // the chain's ticks tell this page of new blocks; without them it cannot know.
        slow.hidden = !(come && k !== null && ticks && tipHeight >= 0 && steady() - tipSince >= SLOW_SECONDS);
        if (!come && ct) blocks.textContent = blocksLine(ct, opensAt, n);
        // Never a negative figure. Neither phase runs out today (before the time the figure is at least fifty minutes;
        // after it, blocks times ten minutes, at least one block): the words stay as a guard should that ever change.
        label.hidden = left === null || left <= 0;
        figure.hidden = left === null;
        figure.textContent = left === null ? '' : left <= 0 ? t('pkg.timed.soon') : fmtLeft(left);
        // The figure fills the width whatever its length, as the amount does.
        figure.style.setProperty('--chars', String(Math.max(8, [...(figure.textContent ?? '')].length)));
        figure.classList.toggle('timed-count--soon', left !== null && left <= 0);
        room.changed();
        tell();
    }

    /**
     * A new newest block: the wait for the next starts now. Only the block already newest when the page opens has no
     * arrival seen here: its wait starts at its stamp, as far as "now" bears it out (0 to 2 hours). A block seen to
     * arrive is never back-dated, so a stamp or a clock that is off cannot call the network slow beside a fresh block.
     */
    function noteTip(got: ChainTime): void {
        if (got.height === tipHeight) return;
        const first = tipHeight < 0;
        tipHeight = got.height;
        const n = first ? nowS() : null;
        tipSince = steady() - (n === null ? 0 : Math.min(7200, Math.max(0, n - got.time)));
    }
    let reading = 0;
    async function read(): Promise<void> {
        if (stopped || open) return;
        if (!chain.chainTime) {
            tried = true;
            return paint();
        }
        const mine = ++reading;
        let got: ChainTime | null = null;
        try {
            got = await chain.chainTime();
        } catch {
            got = null;
        }
        if (stopped || open || mine !== reading) return;
        tried = true;
        if (got !== null) {
            ct = got;
            lastClock = got;
            noteTip(got);
            if (isOpen(got.times, opensAt)) return opened();
        }
        paint();
    }
    function opened(): void {
        open = true;
        stop();
        tell();
    }

    let off: () => void = () => {};
    /** The chain's ticks started: they already read when the page or the network comes back, so the page does not. */
    let ticks = false;
    try {
        const o = chain.onBlock?.(() => void read());
        if (o !== undefined) {
            off = o;
            ticks = true;
        }
    } catch {
        /* no ticks: the page still reads when it is come back to */
    }
    // Once a minute is all a countdown without seconds needs.
    const beat = setInterval(paint, 60_000);
    // A "visible" counts only after a real hide: a page opened out of sight starts hidden, so its first view reads.
    let hid = document.visibilityState === 'hidden';
    const back = (e?: Event): void => {
        if (document.visibilityState === 'hidden') {
            hid = true;
            return;
        }
        if (e?.type === 'visibilitychange' && !hid) return;
        hid = false;
        void read();
    };
    if (!ticks) {
        document.addEventListener('visibilitychange', back);
        window.addEventListener('online', back);
    }
    function stop(): void {
        stopped = true;
        clearInterval(beat);
        room.stop();
        off();
        document.removeEventListener('visibilitychange', back);
        window.removeEventListener('online', back);
    }

    // A clock this tab read before says "open" for good: the chain's clock does not go back.
    if (ct !== null && isOpen(ct.times, opensAt)) opened();
    else {
        paint();
        void read();
        void trustedClock().then(c => {
            if (stopped || c === null) return;
            now = c;
            paint();
        });
    }
    return {
        title,
        el,
        get open() {
            return open;
        },
        listen: fn => void listeners.push(fn),
        gate: () => (open ? null : gateBlocks),
        far: () => {
            const n = nowS();
            return ct !== null && n !== null && opensAt - Math.max(n, ...ct.times, ct.time) > NEAR_SECONDS;
        },
        underCount: node => need.after(node),
        stop,
    };
}
