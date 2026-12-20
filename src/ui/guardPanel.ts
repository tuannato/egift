/*
 * The create step's panel for a guarded link: how the giver wants the gifts handed out. Only a giver ever needs it,
 * so it is part of a piece fetched when the guarded answer is chosen (`guardGiver.ts`): a receiver's page does not
 * carry it.
 *
 * On the create step: first the kind of hand-out, three cards one above another (right away, at a set time, in rounds),
 * each with one line on how it hands out, and under them the chosen kind's own fields (the set time; for rounds, how
 * many each round, the gap and the first round). Under them, the rule in short as it will be sent, the warning when
 * one network may take every gift, a button to the rules page, and one note on what the link needs.
 *
 * The rules page: a second page inside the same capsule, opened by that button (or by a line that points at a field of
 * it), closed by "Done", Escape or Back. Each field has one place, on the create step or on this page; what is said in
 * both places is only read (the kind, the warning). On it, one card of rows, a name on the left and its control on the
 * right: until when (a menu of lengths and "a date and time", only without rounds; a line under it says the moment and
 * what happens then), how long a handed gift is kept for the one it went to (five lengths side by side, the full
 * width), at a set time with a draw how long ahead of it names are taken (a menu of lengths and "off"; a line under it
 * says from when, and when those with a name come back), how many gifts one network may have (the app's own stepper), a
 * password (two answers side by side; the two boxes unfold under it). With more than one round there are two choices
 * more: whether a network's number is for the whole link or for each round (answers side by side, under a name of their
 * own), and whether what is left after the rounds keeps its limits, is free for all, or is handed to nobody new (three
 * answers, one above another). Where the page offers it (`core/gate.ts`), one more row: one gift for a browser, or no
 * limit beside the network's number. Then, under "used less often", the draw at the start (a menu of fixed lengths,
 * only where there is a moment everybody knows beforehand) and what receivers may see of the gifts (a menu of three; a
 * line under it says who sees the amounts); and a fold that says what a row cannot.
 *
 * What is chosen here becomes the rule the server is given (`core/guard/rule.ts`) and, for the password, what the
 * keys are sealed with. Nothing here makes a key or talks to the server. What is typed lives in `draft.guard`, so
 * that a change of language does not empty it; the password's repeat is typed again, as a riddle's answer is.
 */
import { normaliseAnswer } from '../core';
import { chosen, type GuardChoice } from '../core/guard/gifts';
import { DRIP_EVERY_MAX_SEC, DRIP_K_MAX as GUARD_K_MAX, EARLY_STEPS, END_AHEAD_DAYS, END_AHEAD_SEC, HOLD_SEC, HOLD_STEPS, KEEP_ENDED_SEC, KEEP_SEC, PER_NET_MAX as GUARD_PER_NET_MAX, START_AHEAD_DAYS, START_AHEAD_SEC, WINDOW_MAX_SEC, WINDOW_MIN_SEC, comeBackOf, endMinOf, freeFrom, holdOf, isEarlyStep, isHoldStep, readRule, roundsOf, type Board, type EarlyStep, type Rule, type RuleWhen } from '../core/guard/rule';
import { PASSWORD_MIN, canSeal } from '../core/guard/seal';
import { GIFTS_MAX, isLockTime } from '../core/limits';
import { getLang, t, type Key } from '../i18n';
import { guardFooter } from './guardFooter';
import { h, type Child } from './dom';
import { draft, freshGuard, guardRepeat, type EndChoice } from './draft';
import { capFirst, fmtDraw, fmtSpan, whenShort, withStrong } from './guardWords';
import { loadGuardPrefs, saveGuardPrefs } from './guardPrefs';
import { fold } from './layout';
import { guardedLinks, seatStopChoices } from '../core/gate';
import { RULES_KEY, onRulesEntry } from './innerEntry';
import { fmtClock, fmtEnd, fmtWhen } from './timed';
import { parseWhen, whenValue } from './timedPanel';
import '../styles/guardpanel.css';

/** What the panel offers for a link of up to `GIFTS_MAX` gifts. A big link's own count is its most (`capOf`). */
const DRIP_K_MAX = Math.min(GUARD_K_MAX, GIFTS_MAX);
const PER_NET_MAX = Math.min(GUARD_PER_NET_MAX, GIFTS_MAX);
/** The most a round, or one network, may be set to for a link of `gifts` gifts: the usual most, or a big link's own count. */
const capOf = (most: number, gifts: number): number => (gifts > GIFTS_MAX ? Math.min(most, gifts) : Math.min(most, GIFTS_MAX));

export { fmtDay, fmtSpan } from './guardWords';

/** How long the server keeps a link, in days: after that only the rescue line opens what is left. */
export const GUARD_KEEP_DAYS = KEEP_SEC / 86400;
/** The kinds of hand-out, in the order their cards stand: what `g.when` holds. */
const KINDS = ['now', 'at', 'drip'] as const;
type Kind = (typeof KINDS)[number];

/** The key on the history entry that stands for the open rules page: Back closes the page, and goes nowhere else. */
export const RULES_MARK = RULES_KEY;
/**
 * Memory only, across a new drawing of the screen (a change of language): whether the rules page was open, and where
 * the create step and the page were scrolled to. Never kept in storage.
 */
const memo = { open: false, mainTop: 0, pageTop: 0 };

/** The lengths of a draw the giver may pick, in seconds; 0 (off) comes before them. */
export const WINDOW_STEPS = [10, 30, 60, 120, 300, 600] as const;
/** The gaps between two rounds the giver may pick, in minutes: a few fixed steps of what the rule takes (1 to 1440). */
export const EVERY_STEPS = [1, 5, 10, 15, 30, 60, 120, 360, 720, 1440] as const;
/** The gap a round starts with, in minutes. */
export const EVERY_DEFAULT = 10;

/** The lengths after the start that an end may be set at, in seconds, by their answer in the menu. */
export const END_PRESETS = [
    ['1h', 3600],
    ['3h', 3 * 3600],
    ['1d', 86400],
    ['3d', 3 * 86400],
    ['7d', 7 * 86400],
] as const;

/** The lengths a handed gift may be kept for its receiver, in seconds: the rule's own, the usual one among them. */
const HOLD_CHOICES = [...HOLD_STEPS, HOLD_SEC].sort((a, b) => a - b);
/** A hold this short or shorter is enough only for somebody whose wallet is ready: the panel says so. */
const HOLD_SHORT = 180;

/** A hand-out nearer than this, in seconds, is said to be near: saving the line, paying and posting take a while. */
export const SOON_SEC = 600;
/** The longest a screen waits before it looks at the clock again: a timer cannot be set for weeks ahead. */
export const LOOK_AGAIN_MS = 3_600_000;

/** When the server forgets a link made at `nowMs`, in unix seconds. */
export const forgetAtOf = (nowMs: number): number => Math.floor(nowMs / 1000) + KEEP_SEC;

/**
 * One part of a rule, as the rule itself holds it: what the read-back says one line of, and what any other place that
 * shows the rule must take its values from, so that what is shown is what is posted. Each part carries its values and
 * no words; `factWords` says it.
 */
export type Fact =
    | { readonly key: 'when'; readonly when: RuleWhen }
    | { readonly key: 'window'; readonly sec: number }
    | { readonly key: 'pernet'; readonly n: number; readonly each: boolean; readonly seat: boolean }
    | { readonly key: 'seat' }
    | { readonly key: 'after'; readonly after: 'stop' | 'free'; readonly everySec: number }
    | { readonly key: 'end'; readonly at: number }
    | { readonly key: 'hold'; readonly sec: number }
    | { readonly key: 'early'; readonly sec: number; readonly t: number; readonly back: { readonly from: number; readonly to: number } }
    | { readonly key: 'pw' }
    | { readonly key: 'board'; readonly board: Board };

/** The parts of a rule, in the order the read-back says them: only those the rule has (a draw of 0 is none). */
export function ruleFacts(rule: Rule): Fact[] {
    const w = rule.when;
    const out: Fact[] = [{ key: 'when', when: w }];
    if (rule.windowSec > 0) out.push({ key: 'window', sec: rule.windowSec });
    const seat = rule.seat !== undefined;
    out.push({ key: 'pernet', n: rule.perNet, each: rule.each !== undefined, seat });
    if (seat) out.push({ key: 'seat' });
    if (w.kind === 'drip' && rule.after !== undefined) out.push({ key: 'after', after: rule.after, everySec: w.everySec });
    if (rule.end !== undefined) out.push({ key: 'end', at: rule.end });
    out.push({ key: 'hold', sec: holdOf(rule) });
    const back = comeBackOf(rule);
    if (rule.early !== undefined && w.kind === 'at' && back !== null) out.push({ key: 'early', sec: rule.early, t: w.t, back });
    if (rule.password) out.push({ key: 'pw' });
    if (rule.board !== undefined) out.push({ key: 'board', board: rule.board });
    return out;
}

/** One part of a rule in a sentence, as the read-back and the giver's file say it. */
export function factWords(f: Fact): string {
    switch (f.key) {
        case 'when': {
            const w = f.when;
            return w.kind === 'now' ? t('guard.rule.now') : w.kind === 'at' ? t('guard.rule.at', { time: fmtWhen(w.t) }) : t('guard.rule.drip', { k: w.k, every: fmtSpan(w.everySec), time: fmtWhen(w.t) });
        }
        case 'window':
            return t('guard.rule.window', { len: fmtDraw(f.sec) });
        // Where a browser may have several, the network's number is the only one, and nothing is said of one each.
        case 'pernet':
            return t(f.each ? (f.seat ? 'guard.rule.pernet.each.any' : 'guard.rule.pernet.each') : 'guard.rule.pernet', { n: f.n });
        case 'seat':
            return t('guard.rule.seat.any');
        case 'after':
            return t(f.after === 'stop' ? 'guard.rule.stop' : 'guard.rule.free', { every: fmtSpan(f.everySec) });
        case 'end':
            return t('guard.rule.end', { time: fmtEnd(f.at) });
        case 'hold':
            return t('guard.rule.hold', { len: fmtSpan(f.sec) });
        case 'early':
            return t('guard.rule.early', { time: clockBy(f.t - f.sec, f.t), from: clockBy(f.back.from, f.t), to: clockBy(f.back.to, f.t) });
        case 'pw':
            return t('guard.rule.pw');
        case 'board':
            return t(f.board === 'all' ? 'guard.rule.board.all' : 'guard.rule.board.given');
    }
}

/**
 * A moment near a set time `t`: the hour and minute where it falls on the same day, which the set time says beside it;
 * with its day where it does not.
 */
export const clockBy = (sec: number, t: number): string => (new Date(sec * 1000).toDateString() === new Date(t * 1000).toDateString() ? fmtClock(sec) : fmtEnd(sec));

/** A rule in words, one sentence to a line: for the read-back and the giver's file. Each line is one of `ruleFacts`. */
export const ruleWords = (rule: Rule): string[] => ruleFacts(rule).map(factWords);

/** The rows of the rule's summary on the create step, in the order they stand. */
export type SumKey = 'end' | 'window' | 'hold' | 'early' | 'pernet' | 'seat' | 'after' | 'pw' | 'board';

/**
 * One row of the summary: a name and its value, a line under the value where one is needed. `said`: the rule holds
 * this part (`ruleFacts` has it, and the read-back says it); false: the row says what the rule leaves out, which is
 * the usual answer (no end, no draw, one gift for a browser, the limits kept after the rounds) or the counts only of
 * what receivers see. `sig`: what is
 * compared to tell an answer the giver changed: the value, without the moment it falls at.
 */
export interface SumRow {
    readonly key: SumKey;
    readonly name: string;
    readonly value: string;
    readonly sub: string;
    readonly said: boolean;
    readonly sig: string;
}

/**
 * A rule as the summary shows it, made from `ruleFacts` and from nothing else: each of its parts but when the
 * gifts go out (the cards above say that) is a row; a part the rule leaves out is the row's usual answer, or, for
 * the password, and for what receivers see on a link too big for a board, a few words on one quiet line. `nowSec`: where an end of "right away"
 * is counted from; `offers`: the page offers the choice for a browser; `stale`: the rule is the nearest one while
 * something will not do, and the end says no moment nobody typed.
 */
export function ruleSum(rule: Rule, o: { gifts: number; offers: boolean; nowSec: number; stale?: boolean }): { rows: SumRow[]; quiet: { key: 'pw' | 'board'; text: string }[] } {
    const facts = ruleFacts(rule);
    const of = <K extends Fact['key']>(key: K): Extract<Fact, { key: K }> | undefined => facts.find((f): f is Extract<Fact, { key: K }> => f.key === key);
    const w = rule.when;
    const rows: SumRow[] = [];
    const quiet: { key: 'pw' | 'board'; text: string }[] = [];
    const row = (key: SumKey, label: Key, value: string, sub: string, said: boolean, sig = `${value}|${sub}`): void => void rows.push({ key, name: t(label), value, sub, said, sig });
    // An end only without rounds: a link in rounds ends by its last round.
    if (w.kind !== 'drip') {
        const e = of('end');
        if (e === undefined) row('end', 'guard.sum.end', t('guard.end.none'), '', false);
        else {
            // A length after the start is said as that length, and the moment it comes to under it; any other end as its moment.
            const from = w.kind === 'at' ? w.t : o.nowSec;
            const len = END_PRESETS.find(([, sec]) => Math.abs(e.at - from - sec) <= 60)?.[1];
            const time = fmtEnd(e.at);
            if (len === undefined) row('end', 'guard.sum.end', time, '', true);
            else row('end', 'guard.sum.end', fmtSpan(len), o.stale ? '' : t(w.kind === 'now' ? 'guard.sum.until.now' : 'guard.sum.until', { time }), true, fmtSpan(len));
        }
    }
    // A draw only where everybody knows the moment beforehand; above the most a draw may serve, none, and why.
    if (w.kind !== 'now') {
        const d = of('window');
        row('window', 'guard.window.label', d !== undefined ? fmtDraw(d.sec) : t('guard.window.off'), d === undefined && o.gifts > GIFTS_MAX ? t('guard.big.window', { max: GIFTS_MAX }) : '', d !== undefined);
    }
    row('hold', 'guard.hold.label', fmtSpan(of('hold')!.sec), '', true);
    // Names taken ahead only at a set time with a draw: how long ahead, and from when (at once, where that has passed).
    if (w.kind === 'at' && of('window') !== undefined) {
        const e = of('early');
        const from = e === undefined ? 0 : w.t - e.sec;
        const sub = e === undefined || o.stale ? '' : o.nowSec >= from ? t('guard.sum.early.now') : t('guard.sum.early', { time: clockBy(from, w.t) });
        row('early', 'guard.early.label', e !== undefined ? fmtSpan(e.sec) : t('guard.window.off'), sub, e !== undefined, e !== undefined ? fmtSpan(e.sec) : '');
    }
    const n = of('pernet')!;
    // In rounds: whether the number is for the whole link or for each round.
    row('pernet', 'guard.pernet.label', String(n.n), w.kind === 'drip' ? t(n.each ? 'guard.each.round' : 'guard.each.link') : '', true);
    if (o.offers) row('seat', 'guard.seat.label', t(n.seat ? 'guard.seat.any' : 'guard.seat.one'), n.each && !n.seat ? t('guard.each.round') : '', n.seat);
    if (w.kind === 'drip') {
        const a = of('after');
        row('after', 'guard.after.label', t(a === undefined ? 'guard.after.stay' : a.after === 'stop' ? 'guard.after.stop' : 'guard.after.free'), '', a !== undefined);
    }
    if (of('pw') !== undefined) row('pw', 'guard.pw.label', t('guard.pw.yes'), '', true);
    else quiet.push({ key: 'pw', text: t('guard.short.nopw') });
    // What receivers see is a row wherever the link may have a board, the counts only too: a giver who chose them
    // sees that answer marked as changed. Above the most a board may serve, the counts are all there is: a quiet line.
    const b = of('board');
    if (b !== undefined) row('board', 'guard.board.label', t(b.board === 'all' ? 'guard.board.all' : 'guard.board.given'), '', true);
    else if (o.gifts <= GIFTS_MAX) row('board', 'guard.board.label', t('guard.board.count'), '', false);
    else quiet.push({ key: 'board', text: t('guard.short.board.count') });
    return { rows, quiet };
}

/**
 * Whether one network can be handed every gift of the link under this rule: its number reaches the count (counted
 * for each round, the number times the rounds). Then one person with a tool that opens many browsers on one network
 * can take them all. What is left after the rounds, when it is free for all, is said by its own row.
 */
export function takesAll(rule: Rule, gifts: number): boolean {
    const w = rule.when;
    const rounds = w.kind === 'drip' && rule.each !== undefined ? roundsOf(w, gifts) : 1;
    return rule.perNet * rounds >= gifts;
}

/** What the giver chose beside the password: the name this screen has always had for the core's choice. */
export type GuardPick = GuardChoice;

/** The rule a choice and a password make, or null when they make none. */
export const ruleOf = (choice: GuardPick, password: string | undefined): Rule | null =>
    readRule({ v: 1, when: choice.when, windowSec: choice.windowSec, perNet: choice.perNet, password: password !== undefined, ...chosen(choice) });

/**
 * What the read-back warns of. While a rule makes a choice about rounds, its limits are those of the rounds. Where a
 * browser may have several, nothing is promised of one person: only the network's number.
 */
export function honestWords(rule: Rule, date: string): string {
    // With an end, what is left opens with the rescue line alone from the end on, not from the day the link is forgotten.
    if (rule.end !== undefined) return t(rule.seat !== undefined ? 'guard.honest.end.any' : 'guard.honest.end', { time: fmtEnd(rule.end), date });
    const rounds = rule.each !== undefined || rule.after !== undefined;
    if (rule.seat !== undefined) return t(rounds ? 'guard.honest.any.rounds' : 'guard.honest.any', { date });
    return t(rounds ? 'guard.honest.rounds' : 'guard.honest', { date });
}

/**
 * What the panel gives right now: the choice and the password (undefined: none), or the first thing missing and its
 * field. `show`, where the panel has a field to point at: brings that field into view and gives it the caret, however
 * the panel holds it; the create step calls it rather than reaching for the field itself.
 */
/** `away`: the field is on the rules page, not on the create step (the way to it opens that page). */
export type GuardState = { readonly choice: GuardPick; readonly password: string | undefined } | { readonly why: string; readonly field: HTMLElement | null; readonly show?: () => void; readonly away?: boolean };

export interface GuardPanel {
    readonly el: HTMLElement;
    /** The reminder that the hand-out is near, once more, for the read-back: kept as the panel's own is, hidden when there is none. */
    readonly soon: HTMLElement;
    state(): GuardState;
    sync(o: { working: boolean; gifts: number }): void;
    /** The panel is put away: nothing of it waits for a moment any more. */
    stop(): void;
}

const whole = (text: string, min: number, max: number): number | null => {
    const s = text.trim();
    if (!/^[0-9]{1,5}$/.test(s)) return null;
    const n = Number(s);
    return n >= min && n <= max ? n : null;
};

/**
 * Why this browser cannot seal a key. A page that is not served securely is told so, since that can be mended;
 * anything else is a browser without the means, and is not blamed on the address.
 */
export const cannotWhy = (): string => t((globalThis as { isSecureContext?: boolean }).isSecureContext === false ? 'guard.cannot' : 'guard.cannot.old');

/**
 * A menu of a few fixed answers, dressed as the app's field, with the fold's own mark beside it. `row`: it is a row's
 * own control, placed on the right of the row's name; a control inside a row's unfolded part is not.
 */
function pick(id: string, options: readonly (readonly [string, string])[], onPick: (value: string) => void, o: { describedBy?: string; row: boolean }): { box: HTMLElement; select: HTMLSelectElement; options: HTMLOptionElement[] } {
    const opts = options.map(([value, text]) => h('option', { value }, text));
    // `change`, not `input`: an older Safari tells a menu's choice by that alone.
    const select = h('select', { id, class: 'input guard-pick', 'aria-describedby': o.describedBy, onchange: () => onPick(select.value) }, ...opts);
    return { box: h('span', { class: o.row ? 'guard-pick-box guard-row-ctl' : 'guard-pick-box' }, select), select, options: opts };
}

/**
 * The app's stepper (`people.ts`): a number typed, or moved by one. `row` as for `pick`. `paint` greys the field and
 * both presses while the page works, and a press that would go past 1 or `max`, as the count of people does.
 */
function stepper(id: string, value: () => string, set: (v: string) => void, most: () => number, o: { describedBy?: string; row: boolean }): { box: HTMLElement; input: HTMLInputElement; paint: (working: boolean) => void } {
    const input = h('input', { id, class: 'input mono people-count', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: String(String(most()).length), autocomplete: 'off', 'aria-describedby': o.describedBy });
    input.value = value();
    input.addEventListener('input', () => set(input.value));
    const by = (d: number): void => {
        const max = most();
        const n = whole(value(), 1, max);
        // From nothing, or from what is not a number of the range, either press starts at the least: 1.
        const to = n === null ? 1 : Math.min(max, Math.max(1, n + d));
        input.value = String(to);
        set(input.value);
    };
    const step = (d: number): HTMLButtonElement =>
        h('button', { type: 'button', class: 'btn btn-secondary btn-small people-step', 'aria-label': t(d < 0 ? 'guard.step.dec' : 'guard.step.inc'), 'aria-controls': id, onclick: () => by(d) }, h('span', { 'aria-hidden': 'true' }, d < 0 ? '−' : '+'));
    const dec = step(-1);
    const inc = step(1);
    const paint = (working: boolean): void => {
        const max = most();
        const n = whole(value(), 1, max);
        input.maxLength = String(max).length;
        input.disabled = working;
        dec.disabled = working || n === 1;
        inc.disabled = working || n === max;
    };
    return { box: h('div', { class: o.row ? 'people-countbar guard-row-ctl' : 'people-countbar' }, h('div', { class: 'people-count-grp' }, dec, input, inc)), input, paint };
}

/**
 * Answers side by side, one of them chosen: one stop of the Tab key, and the arrow keys go round. `look`, for answers
 * that are more than a word: their class, what each holds, and what names and describes each.
 */
function radios(
    values: readonly (string | number)[],
    say: (v: string | number) => string,
    data: string,
    onPick: (v: string | number, e?: MouseEvent) => void,
    look?: { cls: string; inner: (v: string | number) => Child[]; props: (v: string | number) => Record<string, string> },
): { parts: HTMLButtonElement[]; paint(value: string | number, working: boolean, off?: string | number): void } {
    const parts: HTMLButtonElement[] = values.map((v, at) =>
        h(
            'button',
            {
                type: 'button',
                class: look?.cls ?? 'seg-part',
                role: 'radio',
                [data]: String(v),
                'aria-checked': 'false',
                ...look?.props(v),
                // The press is passed on: a click with no count of presses (`detail` 0) came from a key, not a tap.
                onclick: (e: MouseEvent) => onPick(v, e),
                onkeydown: (e: KeyboardEvent) => {
                    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                    if (!d) return;
                    e.preventDefault();
                    // Round the answers, past one that is greyed out.
                    let to = (at + d + values.length) % values.length;
                    if (parts[to]!.disabled) to = (to + d + values.length) % values.length;
                    if (to === at || parts[to]!.disabled) return;
                    onPick(values[to]!);
                    parts[to]!.focus();
                },
            },
            ...(look ? look.inner(v) : [say(v)]),
        ),
    );
    return {
        parts,
        paint(value, working, off) {
            parts.forEach((x, i) => {
                const on = values[i] === value;
                x.setAttribute('aria-checked', String(on));
                x.tabIndex = on ? 0 : -1;
                x.disabled = working || (off !== undefined && values[i] === off);
            });
        },
    };
}

/** Answers side by side under a row's name (`by`: its id), and what is said of the one chosen. `off`: an answer greyed out. */
function either(id: string, by: string, answers: readonly (readonly [string, string])[], onPick: (v: string) => void): { box: HTMLElement; says: HTMLElement; paint(value: string, says: string, working: boolean, off?: string): void } {
    const r = radios(answers.map(a => a[0]), v => answers.find(a => a[0] === v)![1], 'data-v', v => onPick(String(v)));
    const says = h('p', { id: `${id}-says`, class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    return {
        box: h('div', { id, class: 'seg', role: 'radiogroup', 'aria-labelledby': by, 'aria-describedby': `${id}-says` }, ...r.parts),
        says,
        paint(value, text, working, off) {
            r.paint(value, working, off);
            says.hidden = text === '';
            // Set only when it changes: the same words put in again may be read out again.
            if (says.textContent !== text) says.textContent = text;
        },
    };
}

/**
 * The row "kept for each person": how long a handed gift is kept for the one it went to. The five lengths stand side by
 * side, the whole width of the card, so that each is one press. Above them: what the time is for, and what may happen
 * after it. Under them, only where it applies: that the length is a short one; and where there is a draw, that this is
 * not the draw's own length, since both rows are lengths of time.
 */
function holdRow(onPick: (sec: number) => void): { el: HTMLElement; paint(o: { hold: number; draw: boolean; working: boolean }): void } {
    const choice = radios(HOLD_CHOICES, v => fmtSpan(Number(v)), 'data-sec', v => onPick(Number(v)));
    const parts = choice.parts;
    // In two groups: where the five do not fit on one line, they stand two and three.
    const pairs = [parts.slice(0, 2), parts.slice(2)].map(group => h('div', { class: `guard-seg-pair guard-seg-${group.length}`, role: 'presentation' }, ...group));
    const says = h('p', { id: 'f-guard-hold-says', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const el = h(
        'div',
        { class: 'guard-row guard-row--wide' },
        h('span', { id: 'f-guard-hold-name', class: 'guard-row-name' }, t('guard.hold.label')),
        h('p', { id: 'f-guard-hold-hint', class: 'guard-row-hint' }, t('guard.hold.why')),
        h('div', { id: 'f-guard-hold', class: 'seg guard-seg', role: 'radiogroup', 'aria-labelledby': 'f-guard-hold-name', 'aria-describedby': 'f-guard-hold-hint f-guard-hold-says' }, ...pairs),
        says,
    );
    return {
        el,
        paint(o) {
            choice.paint(o.hold, o.working);
            const text = [...(o.hold <= HOLD_SHORT ? [t('guard.hold.short')] : []), ...(o.draw ? [t('guard.hold.draw')] : [])].join(' ');
            // Set only when it changes: the same words put in again may be read out again.
            if (says.textContent !== text) says.textContent = text;
        },
    };
}

export function guardPanel(o: { onChange: () => void }): GuardPanel {
    // The form. Read through this name by every check below, so that the summary can ask the same checks about a copy
    // of it (`nearest`); it is the draft's own object at every other moment.
    let g = draft.guard;
    /** True only while `nearest` asks the checks about a copy: a password is then taken as typed, whatever it is. */
    let probing = false;
    let working = false;
    /** How many gifts the link will hold: a drip must have handed out its last round before the server forgets. */
    let gifts = 2;
    /** The most a round, and one network, may be set to now. */
    const kMax = (): number => capOf(GUARD_K_MAX, gifts);
    const netMax = (): number => capOf(GUARD_PER_NET_MAX, gifts);
    /** A big link: no draw and no board (`fitsCount`). What was chosen for them stays in the form, for fewer gifts. */
    const big = (): boolean => gifts > GIFTS_MAX;
    const everyMax = DRIP_EVERY_MAX_SEC / 60;
    /** A time a little ahead of now, in view, for the giver to change: where a set time starts. */
    const soon = (): string => whenValue(Math.ceil((Date.now() / 1000 + SOON_SEC) / 300) * 300);
    // A gift that starts with nothing chosen starts from what the giver chose last time (never a password, never a
    // time: a time needed starts a little ahead of now, as if just chosen).
    if (g.fresh) {
        g.fresh = false;
        const kept = loadGuardPrefs();
        if (kept.when !== undefined) g.when = kept.when;
        if (kept.window !== undefined) g.window = kept.window;
        if (kept.perNet !== undefined) g.perNet = String(kept.perNet);
        // A kept length no button offers (kept by a page that offered more) is not taken: the usual one stays.
        if (kept.hold !== undefined && HOLD_CHOICES.includes(kept.hold)) g.hold = kept.hold;
        if (kept.early !== undefined) g.early = kept.early;
        if (kept.k !== undefined) g.k = String(kept.k);
        if (kept.every !== undefined) g.every = String(kept.every);
        if (kept.pwOn !== undefined) g.pwOn = kept.pwOn;
        if (kept.board !== undefined) g.board = kept.board;
        if (g.when !== 'now' && g.at === '') g.at = soon();
    }
    /**
     * Keep the choices for the next gift: each field only as it stands whole (the password's words never). Called by
     * the handlers of every field but the two password boxes: a keystroke there changes nothing that is kept, and
     * nothing is written to storage while a password is typed.
     */
    const keep = (): void => {
        if (!guardedLinks()) return;
        // A big link's number is kept as no more than the usual most: what any link may start with.
        const n = (s: string, max: number, keep = max): number | undefined => {
            const v = whole(s, 1, max);
            return v === null ? undefined : Math.min(v, keep);
        };
        saveGuardPrefs({ when: g.when, window: g.window, perNet: n(g.perNet, netMax(), PER_NET_MAX), k: n(g.k, kMax(), DRIP_K_MAX), every: n(g.every, everyMax), pwOn: g.pwOn, ...(g.board !== 'all' ? { board: g.board } : {}), ...(g.hold !== HOLD_SEC ? { hold: g.hold } : {}), ...(g.early !== 0 ? { early: g.early } : {}) });
    };
    const changed = (): void => {
        hush();
        paint();
        keep();
        o.onChange();
    };
    /** "Back to the defaults" has been said once: the next change takes the line away. */
    const hush = (): void => {
        if (sumDone.textContent !== '') sumDone.textContent = '';
    };
    /** A keystroke in a password box: painted and told, never kept. */
    const typed = (): void => {
        hush();
        paint();
        o.onChange();
    };
    if (!(EVERY_STEPS as readonly number[]).includes(Number(g.every))) g.every = String(EVERY_DEFAULT);
    if (g.window !== 0 && !(WINDOW_STEPS as readonly number[]).includes(g.window)) g.window = 0;

    // ---- The kind of hand-out: right away, at a set time, or in rounds; a card each ----
    // A card chooses `g.when` and nothing else: what was set in the other rows stays as it was, whichever card is pressed.
    const when = radios(
        KINDS,
        v => t(`guard.when.${v as Kind}`),
        'data-v',
        v => {
            const to = v === 'at' || v === 'drip' ? v : 'now';
            // The card already chosen, pressed again: nothing changes, and nothing is written.
            if (to === g.when) return;
            g.when = to;
            // A time is needed from here on: the field starts a little ahead of now, in view, for the giver to change.
            if (g.when !== 'now' && g.at === '') at.value = g.at = soon();
            changed();
            if (g.when !== 'now') reveal();
        },
        {
            cls: 'guard-kind',
            // The name is the card's name; the line under it describes it, and is not read again on every arrow key.
            inner: v => [
                h('span', { class: 'guard-kind-dot', 'aria-hidden': 'true' }),
                h('span', { id: `f-guard-when-${v}-name`, class: 'guard-kind-name' }, t(`guard.when.${v as Kind}`)),
                h('span', { id: `f-guard-when-${v}-says`, class: 'guard-kind-says' }, t(`guard.when.${v as Kind}.says`)),
            ],
            props: v => ({ 'aria-labelledby': `f-guard-when-${v}-name`, 'aria-describedby': `f-guard-when-${v}-says` }),
        },
    );
    const at = h('input', { id: 'f-guard-at', class: 'input timed-when', type: 'datetime-local', step: '60', 'aria-describedby': 'f-guard-at-msg f-guard-at-soon' });
    at.value = g.at;
    at.addEventListener('input', () => {
        g.at = at.value;
        changed();
    });
    const atMsg = h('p', { id: 'f-guard-at-msg', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    // A time that is near is as good as any: what is said of it is a reminder, and blocks nothing.
    const atSoon = h('p', { id: 'f-guard-at-soon', class: 'field-msg', role: 'status', 'aria-live': 'polite', hidden: true });
    // Read with the rest of the read-back, so not a live line of its own: the panel's is the one that speaks up.
    const soonAgain = h('p', { class: 'warning confirm-soon', hidden: true });
    // The time's name: from when the gifts go out, or with rounds, when the first one opens (`paint` says which).
    const atLabel = h('label', { id: 'f-guard-at-name', class: 'guard-sub-name', for: 'f-guard-at' });
    const k = stepper('f-guard-k', () => g.k, v => ((g.k = v), changed()), kMax, { row: false });
    const every = pick(
        'f-guard-every',
        EVERY_STEPS.map(m => [String(m), fmtSpan(m * 60)] as const),
        v => {
            g.every = v;
            changed();
        },
        { row: false },
    );
    const drip = h(
        'div',
        { class: 'stack guard-drip' },
        h('div', { class: 'guard-sub' }, h('label', { class: 'guard-sub-name', for: 'f-guard-k' }, t('guard.drip.k')), k.box),
        h('div', { class: 'guard-sub' }, h('label', { class: 'guard-sub-name', for: 'f-guard-every' }, t('guard.drip.every')), every.box),
    );
    // The chosen kind's own fields, right under the cards; none for "right away".
    const whenMore = h('div', { class: 'guard-row-more guard-kind-more' }, drip, atLabel, at, atMsg, atSoon);
    // A card that opens fields: where the first of them ends below what the capsule shows, the capsule moves up by just
    // as much as brings it into view (and a little room under it), so the card pressed moves as little as it can. A
    // field already in view moves nothing.
    const reveal = (): void => {
        const scroller = kinds.closest<HTMLElement>('.cap-scroll');
        const first = g.when === 'drip' ? drip.firstElementChild : at;
        if (scroller === null || !(first instanceof HTMLElement)) return;
        const by = first.getBoundingClientRect().bottom + 14 - scroller.getBoundingClientRect().bottom;
        if (by <= 0) return;
        const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: scroller.scrollTop + by, behavior: still ? 'auto' : 'smooth' });
        else scroller.scrollTop += by;
    };
    const kinds = h(
        'div',
        { class: 'guard-kind-block' },
        h('p', { id: 'f-guard-when-name', class: 'label guard-kinds-name' }, t('guard.when.label')),
        h('div', { id: 'f-guard-when', class: 'guard-kinds', role: 'radiogroup', 'aria-labelledby': 'f-guard-when-name' }, ...when.parts),
        whenMore,
    );

    // ---- Until when: an end after which nobody new is handed a gift (only without rounds, which have "stop") ----
    const endPick = pick(
        'f-guard-end',
        [['none', t('guard.end.none')], ...END_PRESETS.map(([v, sec]) => [v, fmtSpan(sec)] as const), ['pick', t('guard.end.pick')]],
        v => {
            g.end = v === 'none' || v === 'pick' || END_PRESETS.some(p => p[0] === v) ? (v as EndChoice) : 'none';
            // A date and time is needed from here on: the field starts a day after the start, for the giver to change.
            if (g.end === 'pick' && g.endAt === '') {
                const from = endFrom();
                endAt.value = g.endAt = whenValue(Math.ceil(((from ?? Date.now() / 1000) + 86400) / 300) * 300);
            }
            changed();
        },
        { describedBy: 'f-guard-end-says', row: true },
    );
    const endAt = h('input', { id: 'f-guard-end-at', class: 'input timed-when', type: 'datetime-local', step: '60', 'aria-describedby': 'f-guard-end-at-msg' });
    endAt.value = g.endAt;
    endAt.addEventListener('input', () => {
        g.endAt = endAt.value;
        changed();
    });
    const endAtMsg = h('p', { id: 'f-guard-end-at-msg', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const endSays = h('p', { id: 'f-guard-end-says', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const endField = h('div', { class: 'stack' }, h('label', { class: 'guard-sub-name', for: 'f-guard-end-at' }, t('guard.end.at')), endAt, endAtMsg);
    const endMore = h('div', { class: 'guard-row-more' }, endField, endSays);
    const endRow = h('div', { class: 'guard-row guard-row--bare' }, h('label', { class: 'guard-row-name', for: 'f-guard-end' }, t('guard.end.label')), endPick.box, endMore);

    // ---- The draw at the start: only where everybody knows the moment beforehand ----
    const windowHint = h('p', { id: 'f-guard-window-hint', class: 'guard-row-hint' });
    const windowPick = pick(
        'f-guard-window',
        [['0', t('guard.window.off')], ...WINDOW_STEPS.map(sec => [String(sec), fmtDraw(sec)] as const)],
        v => {
            const n = Number(v);
            g.window = n >= WINDOW_MIN_SEC && n <= WINDOW_MAX_SEC ? n : 0;
            changed();
        },
        { describedBy: 'f-guard-window-hint', row: true },
    );
    const windowRow = h('div', { class: 'guard-row' }, h('label', { class: 'guard-row-name', for: 'f-guard-window' }, t('guard.window.label')), windowPick.box, windowHint);

    // ---- How long a handed gift is kept for the one it went to ----
    const hold = holdRow(sec => {
        g.hold = isHoldStep(sec) ? sec : HOLD_SEC;
        changed();
    });

    // ---- Names taken ahead of the draw: a row of the card, under the hold, only at a set time with a draw ----
    // Said under the menu: from when names are taken, and when those with a name come back.
    const earlySays = h('p', { id: 'f-guard-early-says', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const earlyPick = pick(
        'f-guard-early',
        [['0', t('guard.window.off')], ...EARLY_STEPS.map(sec => [String(sec), fmtSpan(sec)] as const)],
        v => {
            const n = Number(v);
            g.early = isEarlyStep(n) ? n : 0;
            changed();
        },
        { describedBy: 'f-guard-early-hint f-guard-early-says', row: true },
    );
    const earlyMore = h('div', { class: 'guard-row-more' }, earlySays);
    const earlyRow = h('div', { class: 'guard-row' }, h('label', { class: 'guard-row-name', for: 'f-guard-early' }, t('guard.early.label')), earlyPick.box, h('p', { id: 'f-guard-early-hint', class: 'guard-row-hint' }, t('guard.early.why')), earlyMore);

    // ---- WHO: how many gifts one network may have ----
    const perNet = stepper('f-guard-pernet', () => g.perNet, v => ((g.perNet = v), changed()), netMax, { describedBy: 'f-guard-pernet-hint f-guard-pernet-msg f-guard-pernet-warn', row: true });
    const netMsg = h('p', { id: 'f-guard-pernet-msg', class: 'field-msg field-msg--bad guard-row-bad', hidden: true });
    const perNetWarn = h('p', { id: 'f-guard-pernet-warn', class: 'warning', role: 'status', hidden: true });
    // With more than one round: that number for the whole link, or for each round.
    const each = either(
        'f-guard-each',
        'f-guard-pernet-name',
        [
            ['link', t('guard.each.link')],
            ['round', t('guard.each.round')],
        ],
        v => {
            g.each = v === 'round' ? v : 'link';
            changed();
        },
    );
    // The choice is named, as every row is: under the stepper it would otherwise read as a row of its own without a name.
    const eachName = h('span', { id: 'f-guard-each-name', class: 'guard-sub-name' }, t('guard.each.label'));
    each.box.setAttribute('aria-labelledby', 'f-guard-pernet-name f-guard-each-name');
    const perNetMore = h('div', { class: 'guard-row-more', hidden: true }, eachName, each.box, each.says, perNetWarn);
    const perNetRow = h(
        'div',
        { class: 'guard-row guard-row--hint-wide' },
        h('label', { id: 'f-guard-pernet-name', class: 'guard-row-name', for: 'f-guard-pernet' }, t('guard.pernet.label')),
        perNet.box,
        // What a network is, then what to do about it: a group on one wifi counts as one network.
        h('p', { id: 'f-guard-pernet-hint', class: 'guard-row-hint' }, h('span', null, t('guard.pernet.hint')), ' ', h('span', { class: 'guard-row-hint-more' }, t('guard.pernet.group'))),
        netMsg,
        perNetMore,
    );

    // ---- WHO, once more: one gift for a browser, or no limit beside the network's number (where the page offers it) ----
    const offers = seatStopChoices();
    const seat = either(
        'f-guard-seat',
        'f-guard-seat-name',
        [
            ['one', t('guard.seat.one')],
            ['any', t('guard.seat.any')],
        ],
        v => {
            g.seat = v === 'any' ? v : 'one';
            changed();
        },
    );
    const seatRow = h('div', { class: 'guard-row guard-row--bare' }, h('span', { id: 'f-guard-seat-name', class: 'guard-row-name' }, t('guard.seat.label')), h('div', { class: 'guard-row-more' }, seat.box, seat.says));

    // ---- What is left once the rounds are over: a row of the card only while there is more than one round ----
    const after = either(
        'f-guard-after',
        'f-guard-after-name',
        [
            ['stay', t('guard.after.stay')],
            ['free', t('guard.after.free')],
            ...(offers ? ([['stop', t('guard.after.stop')]] as const) : []),
        ],
        v => {
            g.after = v === 'free' || (v === 'stop' && offers) ? v : 'stay';
            changed();
        },
    );
    // Three answers, each a few words long: side by side they break inside their words, so they stand one above another.
    after.box.classList.add('seg--stack');
    const afterRow = h('div', { class: 'guard-row guard-row--bare' }, h('span', { id: 'f-guard-after-name', class: 'guard-row-name' }, t('guard.after.label')), h('div', { class: 'guard-row-more' }, after.box, after.says));

    // ---- A password: two boxes under the menu when it is on ----
    // Shown as it is typed, like a riddle's answer: it is said aloud to a room, and a slip would lock every gift.
    const pwProps = { class: 'input', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' };
    const pw = h('input', { id: 'f-guard-pw', ...pwProps, placeholder: t('guard.pw.label'), 'aria-label': t('guard.pw.label'), 'aria-describedby': 'f-guard-pw-hint' });
    pw.value = g.password;
    pw.addEventListener('input', () => {
        g.password = pw.value;
        typed();
    });
    const pw2 = h('input', { id: 'f-guard-pw2', ...pwProps, placeholder: t('guard.pw2.label'), 'aria-label': t('guard.pw2.label'), 'aria-describedby': 'f-guard-pw-hint' });
    // The repeat is kept in memory only (`guardRepeat`): after a new drawing of the screen it comes back while there is a
    // password for it to repeat.
    if (g.password === '') guardRepeat.text = '';
    pw2.value = guardRepeat.text;
    pw2.addEventListener('input', () => {
        guardRepeat.text = pw2.value;
        typed();
    });
    const pwHint = h('p', { id: 'f-guard-pw-hint', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    /** The fields of the rules page left once, or opened for: from then on, what is wrong in them is said at them. */
    const told = new Set<HTMLElement>();
    for (const f of [endAt, perNet.input, pw, pw2])
        f.addEventListener('focusout', () => {
            const k = f === pw2 ? pw : f;
            if (told.has(k)) return;
            told.add(k);
            paint();
        });
    // Two answers side by side, "no" and "yes": each one press, and both in view.
    const pwOn = radios(
        ['no', 'yes'],
        v => t(v === 'yes' ? 'guard.pw.yes' : 'guard.pw.no'),
        'data-v',
        (v, e) => {
            g.pwOn = v === 'yes';
            // Back to "no": both boxes are emptied, or the old text would silently make a password later.
            if (!g.pwOn) {
                pw.value = g.password = '';
                pw2.value = guardRepeat.text = '';
            }
            changed();
            // Said to a screen reader, since the focus stays where it is: the two boxes are open under the answers.
            const says = g.pwOn ? t('guard.pw.open') : '';
            if (pwSays.textContent !== says) pwSays.textContent = says;
            if (g.pwOn) {
                // The answer just pressed stays where it is. Only where the boxes end below what the capsule shows does
                // the capsule bring the whole row into view: its name and answers at the top, the boxes under them.
                const scroller = pwRow.closest<HTMLElement>('.cap-scroll');
                if (scroller !== null && pwMore.getBoundingClientRect().bottom > scroller.getBoundingClientRect().bottom) bring(pwRow);
                // A click that counts no press (`detail` 0) came from Enter or Space on "yes" already chosen, or from an
                // assistive tool: it carries the focus on to the first box, without a scroll of its own. A tap leaves the
                // focus on the answer, so that no keyboard opens unasked; an arrow key leaves it there too (it calls this
                // with no click at all), to go round the answers.
                if (e?.detail === 0) pw.focus({ preventScroll: true });
            }
        },
    );
    const pwOnBox = h('div', { id: 'f-guard-pw-on', class: 'seg guard-pw-on', role: 'radiogroup', 'aria-labelledby': 'f-guard-pw-name', 'aria-describedby': 'f-guard-pw-on-hint' }, ...pwOn.parts);
    // "Yes" names the two boxes it opens.
    pwOn.parts[1]!.setAttribute('aria-controls', 'f-guard-pw-more');
    // A polite line, for a screen reader only, as the other rows' lines under their answers are polite.
    const pwSays = h('p', { id: 'f-guard-pw-on-says', class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    const pwMore = h('div', { id: 'f-guard-pw-more', class: 'guard-row-more' }, pw, pw2, pwHint);
    const pwRow = h(
        'div',
        { class: 'guard-row' },
        h('span', { id: 'f-guard-pw-name', class: 'guard-row-name' }, t('guard.pw.label')),
        h('div', { class: 'guard-row-ctl' }, pwOnBox, pwSays),
        h('p', { id: 'f-guard-pw-on-hint', class: 'guard-row-hint' }, t('guard.pw.why')),
        pwMore,
    );

    // ---- What anyone with the posted link may see: the counts only, the gifts handed out, or every gift ----
    // Said under the menu in a whole sentence: the amounts are open to everybody, not only to those who took a gift.
    const boardSays = h('p', { id: 'f-guard-board-hint', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const boardPick = pick(
        'f-guard-board',
        [
            ['count', t('guard.board.count')],
            ['given', t('guard.board.given')],
            ['all', t('guard.board.all')],
        ],
        v => {
            g.board = v === 'given' || v === 'all' ? v : 'count';
            changed();
        },
        { describedBy: 'f-guard-board-hint', row: true },
    );
    const boardMore = h('div', { class: 'guard-row-more' }, boardSays);
    const boardRow = h('div', { class: 'guard-row guard-row--bare' }, h('label', { class: 'guard-row-name', for: 'f-guard-board' }, t('guard.board.label')), boardPick.box, boardMore);

    // ---- The rule in short, as it will be sent: a row for each part, the answers changed from a new gift's marked ----
    const sumName = h('p', { id: 'f-guard-sum-name', class: 'label guard-sum-name', tabindex: '-1' }, t('guard.sum.title'));
    const sumMod = h('span', { class: 'guard-sum-mod', hidden: true }, t('guard.sum.edited'));
    // While something on the create step will not do, the rows are greyed and say the nearest rule: this says why, under the title.
    const sumWhy = h('span', { class: 'guard-sum-why' });
    const sumRows = h('dl', { class: 'guard-sum-rows' });
    const sumQuiet = h('p', { class: 'guard-sum-quiet' });
    // What on the rules page will not do: how many, in a line that opens the page at the first of them.
    const sumFixText = h('span', { class: 'guard-sum-fix-text' });
    const sumFix = h(
        'button',
        { type: 'button', id: 'f-guard-sum-fix', class: 'guard-sum-fix', hidden: true, 'aria-controls': 'f-guard-rules', onclick: () => openRules(faults()[0]?.field) },
        h('span', { class: 'guard-sum-fix-mark', 'aria-hidden': 'true' }, '!'),
        sumFixText,
        h('span', { class: 'guard-chev', 'aria-hidden': 'true' }, '›'),
    );
    const sumReset = h('button', { type: 'button', id: 'f-guard-sum-reset', class: 'guard-sum-reset', hidden: true, onclick: () => resetRules() }, t('guard.sum.reset'));
    // Said once after the press, politely; empty (and no height) at every other moment.
    const sumDone = h('p', { id: 'f-guard-sum-done', class: 'guard-sum-done', role: 'status', 'aria-live': 'polite' });
    const sum = h('section', { id: 'f-guard-sum', class: 'guard-sum', 'aria-labelledby': 'f-guard-sum-name' }, h('div', { class: 'guard-sum-hd' }, sumName, sumMod, sumWhy), sumRows, sumQuiet, sumFix, h('div', { class: 'guard-sum-foot' }, sumReset, sumDone));
    // The same words as under the network's number, under the summary: not a live line, since the one by the number is.
    const sumWarn = h('p', { id: 'f-guard-sum-warn', class: 'warning guard-sum-warn', hidden: true });
    // The way to the rules page, under what it changes.
    const edit = h(
        'button',
        { type: 'button', id: 'f-guard-rules-open', class: 'btn btn-secondary guard-rules-open', 'aria-controls': 'f-guard-rules', onclick: () => openRules() },
        h('span', null, t('guard.rules.open')),
        h('span', { class: 'guard-chev', 'aria-hidden': 'true' }, '›'),
    );

    // ---- The rules page ----
    // At its top, and kept there while it scrolls: the way back, and its name.
    const rulesName = h('h2', { id: 'f-guard-rules-name', class: 'guard-rules-name', tabindex: '-1' }, t('guard.sum.title'));
    const back = h('button', { type: 'button', class: 'guard-rules-back', onclick: () => closeRules() }, h('span', { class: 'guard-chev', 'aria-hidden': 'true' }, '‹'), t('create.pick.done'));
    const rulesHead = h('div', { class: 'guard-rules-hd' }, back, rulesName);
    // The kind, read only: it is chosen on the create step, and said here so the rows are read with it.
    const kindName = h('p', { class: 'label guard-rules-kind-name' });
    const kindLine = h('p', { class: 'guard-rules-kind-line' });
    // What each part does, in a fold under the rows.
    const points = howList(offers);
    const how = fold(t('guard.how.sum'), null, points.el);
    how.classList.add('guard-how');
    const page = h(
        'section',
        {
            id: 'f-guard-rules',
            class: 'stack guard-rules',
            'aria-labelledby': 'f-guard-rules-name',
            hidden: true,
            // Enter in a field of the page does not make the gift: the button for that is on the create step.
            onkeydown: (e: KeyboardEvent) => {
                if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
            },
        },
        rulesHead,
        h('div', { class: 'guard-rules-kind' }, kindName, kindLine),
        h('div', { class: 'guard-card' }, endRow, hold.el, perNetRow, ...(offers ? [seatRow] : []), pwRow),
        h('div', { class: 'guard-rules-group', role: 'group', 'aria-labelledby': 'f-guard-rules-more' }, h('h3', { id: 'f-guard-rules-more', class: 'label guard-rules-more' }, t('guard.rules.more')), h('div', { class: 'guard-card' }, windowRow, boardRow)),
        how,
        h('button', { type: 'button', class: 'btn btn-secondary guard-rules-done', onclick: () => closeRules() }, t('create.pick.done')),
    );

    const choices = h(
        'div',
        { class: 'stack guard-choices' },
        kinds,
        sum,
        sumWarn,
        edit,
        h('p', { class: 'note guard-note' }, ...withStrong(t('guard.note'), 'server', t('guard.server'))),
    );
    // Its words are put in as it is shown: a live region is read out when its text arrives, not when it is un-hidden.
    const cannot = h('p', { class: 'warning guard-cannot', role: 'alert', hidden: true });
    const el = h('div', { class: 'stack guard-panel' }, cannot, choices, page);

    /** The rules page is open. */
    let open = false;
    /** What had the focus when the page opened: it has it again when the page closes, if it is still there to take it. */
    let opener: HTMLElement | null = null;
    const scrollerOf = (): HTMLElement | null => el.closest<HTMLElement>('.cap-scroll') ?? page.closest<HTMLElement>('.cap-scroll');
    const still = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    /**
     * Bring a row of the open page into view under its head: the capsule is lifted (`cap:show` on itself asks for no
     * scroll), and the page moves by as much as puts the row's top just under the head. On the create step, the
     * capsule's own way (`cap:show` on the row).
     */
    const bring = (row: HTMLElement, tail?: HTMLElement): void => {
        const scroller = scrollerOf();
        if (!open || scroller === null) return void row.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
        scroller.closest('.capsule')?.dispatchEvent(new CustomEvent('cap:show'));
        const from = scroller.scrollTop - scroller.getBoundingClientRect().top - rulesHead.offsetHeight;
        // `tail`, what is said under the field, ends within the upper part of what shows under the head (a keyboard
        // coming up for the field takes the lower part), even where the row's top then goes under the head.
        const room = scroller.clientHeight * 0.55 - rulesHead.offsetHeight;
        const top = Math.max(from + row.getBoundingClientRect().top - 8, tail === undefined ? 0 : from + tail.getBoundingClientRect().bottom - room);
        if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: Math.max(0, top), behavior: still() ? 'auto' : 'smooth' });
        else scroller.scrollTop = Math.max(0, top);
    };
    /**
     * The page's entry was asked out (`history.back`) and the browser has not done it yet. Never for long: if the
     * browser does not say it is done, the wait ends by itself (`settle`).
     */
    let backing = false;
    let backingEnd: ReturnType<typeof setTimeout> | null = null;
    const mark = (): void => {
        try {
            history.pushState({ ...((history.state as Record<string, unknown> | null) ?? {}), [RULES_MARK]: true }, '');
        } catch {
            /* no history to add to: Done and Escape still close it */
        }
    };
    /** The entry asked out is out (or the wait is over): a page opened again in the meantime gets its own entry now. */
    const settle = (): void => {
        backing = false;
        if (backingEnd !== null) clearTimeout(backingEnd);
        backingEnd = null;
        if (open && !gone && !onRulesEntry()) mark();
    };
    /**
     * Back or Forward, for the panel's whole life. Back off the page's entry closes the page; Forward onto it opens the
     * page again, with no entry added (it is there already).
     */
    const onHistory = (): void => {
        if (gone) return;
        if (backing) return settle();
        if (open && !onRulesEntry()) closeRules(true);
        else if (!open && onRulesEntry() && el.isConnected && el.closest('[hidden]') === null) openRules(undefined, 'forward');
    };
    /** Escape closes the page, unless what has the focus is something else in front of it (a question, a menu). */
    const onKey = (e: KeyboardEvent): void => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        const at = e.target;
        if (at instanceof Node && at !== document && at !== document.body && at !== document.documentElement && !page.contains(at)) return;
        e.preventDefault();
        closeRules();
    };
    /**
     * Open the rules page: the create step's other parts are put out of sight (a class on the capsule), the page stands
     * alone in the capsule, at its top, and its name takes the focus; or, with `field`, that field's row is brought under
     * the head and the field takes the caret. `how`: opened by a press (`new`, an entry is added); open before a new
     * drawing of the screen (`redraw`: its entry is still there, nothing is added, and the focus is left where the screen
     * put it); or Forward onto its entry (`forward`: nothing is added).
     */
    function openRules(field?: HTMLElement, how: 'new' | 'redraw' | 'forward' = 'new'): void {
        const scroller = scrollerOf();
        const again = how === 'redraw';
        if (field !== undefined) told.add(field === pw2 ? pw : field);
        if (!open) {
            open = memo.open = true;
            const active = document.activeElement;
            opener = again ? null : active instanceof HTMLElement && active !== document.body ? active : null;
            if (!again) memo.mainTop = scroller?.scrollTop ?? 0;
            const inner = el.closest('.cap-inner');
            // Alone in the capsule where there is one; in the panel's own place where there is none.
            if (inner !== null) {
                inner.append(page);
                inner.closest('.capsule')?.classList.add('guard-rules-on');
            } else choices.hidden = true;
            page.hidden = false;
            // While the entry of a page just closed is still on its way out, the new one is added after it (`settle`); an
            // entry of the page still in front (its way out never came) is the page's again.
            if (how === 'new' && !backing && !onRulesEntry()) mark();
            document.addEventListener('keydown', onKey);
            if (scroller !== null) scroller.scrollTop = again ? memo.pageTop : 0;
        }
        if (field !== undefined) {
            // Why it will not do is said first, then the row is brought under the head with that line in view.
            paint();
            const tail = field === endAt ? endAtMsg : field === endPick.select ? endSays : field === perNet.input ? netMsg : field === pw || field === pw2 ? pwHint : undefined;
            bring(field.closest<HTMLElement>('.guard-row') ?? field, tail);
            field.focus({ preventScroll: true });
        } else if (!again) rulesName.focus({ preventScroll: true });
    }
    /**
     * Close the rules page: the create step comes back as it was, scrolled where it was, and the focus goes back to what
     * opened the page (or, where that is gone, to the button to the page). `popped`: Back took the page's entry out
     * already; else it is taken out here, if it is still the one in front.
     */
    function closeRules(popped = false): void {
        if (!open) return;
        open = memo.open = false;
        document.removeEventListener('keydown', onKey);
        const scroller = scrollerOf();
        page.closest('.capsule')?.classList.remove('guard-rules-on');
        page.hidden = true;
        el.append(page);
        choices.hidden = !canSeal();
        if (scroller !== null) scroller.scrollTop = memo.mainTop;
        if (!popped && onRulesEntry()) {
            backing = true;
            backingEnd = setTimeout(settle, 1000);
            history.back();
        }
        const to = opener?.isConnected && opener.closest('[hidden]') === null && !(opener as HTMLButtonElement).disabled ? opener : edit;
        opener = null;
        // The button to the page may be out of view (the page was opened from far below it): then it is brought into view.
        to.focus({ preventScroll: to !== edit || scroller === null || inView(edit, scroller) });
    }
    const inView = (x: HTMLElement, scroller: HTMLElement): boolean => {
        const r = x.getBoundingClientRect();
        const s = scroller.getBoundingClientRect();
        return r.top >= s.top && r.bottom <= s.bottom;
    };

    /** The time in the field as the rule takes it, or why it will not do. */
    const time = (): number | string => {
        const x = parseWhen(g.at);
        if (x === 'gap') return t('create.timed.err.gap');
        const now = Date.now() / 1000;
        // In the future by this device's clock, and before the server forgets the link: a time it would never reach.
        if (x === null || !isLockTime(x) || x <= now || x >= forgetAtOf(Date.now()) - 86400) return t('guard.need.time', { days: START_AHEAD_DAYS });
        // A guarded link starts at most START_AHEAD_DAYS ahead; a plain timed link may start later.
        if (x > now + START_AHEAD_SEC) return t('guard.need.ahead', { days: START_AHEAD_DAYS });
        return x;
    };
    /** Where an end counts from: the set time, or now for "now"; null with rounds, or while the set time will not do. */
    const endFrom = (): number | null => {
        if (g.when === 'drip') return null;
        const from = g.when === 'at' ? time() : Date.now() / 1000;
        return typeof from === 'number' ? from : null;
    };
    /**
     * The end as the rule takes it: a moment, a whole minute; null for none (also with rounds, whatever stands in the
     * form, and while the set time will not do: that one's own words are said); or why the date and time will not do.
     * A length counts from the set time, or for "now" from this device's clock, rounded up to a minute: the guard
     * takes the link a little later, after it is paid, so such a link hands out a little less long.
     */
    const endNow = (): number | string | null => {
        const from = endFrom();
        if (from === null || g.end === 'none') return null;
        const len = END_PRESETS.find(p => p[0] === g.end)?.[1];
        // A length chosen before a longer draw or hold was: shorter than an end may now be, and said so.
        if (len !== undefined) return len < endLeast() ? t('guard.need.end', { min: fmtSpan(leastSaid()), days: END_AHEAD_DAYS }) : Math.ceil((from + len) / 60) * 60;
        const x = parseWhen(g.endAt);
        if (x === 'gap') return t('create.timed.err.gap');
        const least = endLeast();
        if (x === null || !isLockTime(x) || x < from + least || x > from + END_AHEAD_SEC) return t('guard.need.end', { min: fmtSpan(leastSaid()), days: END_AHEAD_DAYS });
        return x;
    };
    /** The least length of an end after the start, for the draw and the hold chosen now (`endMinOf`). */
    const endLeast = (): number => endMinOf({ windowSec: windowNow(), holdSec: g.hold });
    /** That least length as it is said: in whole minutes, as the date and time field takes it. */
    const leastSaid = (): number => Math.ceil(endLeast() / 60) * 60;
    /** The gap between rounds, in minutes: always one of the fixed steps. */
    const everyMin = (): number => whole(g.every, 1, everyMax) ?? EVERY_DEFAULT;
    /** The lengths a draw may have now: with rounds, shorter than the gap between two of them. */
    const fits = (sec: number): boolean => g.when !== 'drip' || sec < everyMin() * 60;
    /** With rounds, how many; null while the size of a round is no number. */
    const rounds = (): number | null => {
        const kk = whole(g.k, 1, kMax());
        return kk === null ? null : roundsOf({ k: kk }, gifts);
    };
    /** The two choices about rounds are offered: in rounds, and not all in one (which is a set time). */
    const inRounds = (): boolean => g.when === 'drip' && rounds() !== 1;
    /** What is left after the rounds, as it will be sent: "stop" only where the page offers it. */
    const afterNow = (): 'stay' | 'free' | 'stop' => (g.after === 'stop' && !offers ? 'stay' : g.after);
    /** No limit for a browser, as it will be sent: only where offered, and with more than one per network. */
    const seatNow = (net: number | null): boolean => offers && g.seat === 'any' && net !== null && net > 1;
    /** The draw as it will be sent: none with "now", and only a length that fits. */
    const windowNow = (): number => (g.when !== 'now' && g.window > 0 && fits(g.window) && !big() ? g.window : 0);
    /** Names taken ahead are offered: at a set time, with a draw (none on a big link). */
    const earlyOffered = (): boolean => g.when === 'at' && windowNow() > 0;
    /** How long ahead names are taken, as it will be sent: only where offered; undefined for none. */
    const earlyNow = (): EarlyStep | undefined => (earlyOffered() && g.early !== 0 ? g.early : undefined);
    /** The field that says an end will not do: the date and time, or the menu where a length was chosen. */
    const endField0 = (): HTMLElement => (g.end === 'pick' ? endAt : endPick.select);

    /**
     * What is missing, said with its field and the way to it: a field of the rules page opens the page at its row; any
     * other, the capsule brings into view (`cap:show`). The field takes the caret without a scroll of its own.
     */
    const lacks = (why: string, field: HTMLElement): GuardState => ({
        why,
        field,
        away: page.contains(field),
        show() {
            if (page.contains(field)) return openRules(field);
            field.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
            field.focus({ preventScroll: true });
        },
    });
    /**
     * The fields of the rules page that will not do, in the order the page holds them, by the row of the summary that
     * says them: the date and time of an end, the network's number, the password. `empty`: nothing typed in it.
     */
    function faults(): { key: SumKey; field: HTMLElement; empty: boolean; why: string }[] {
        const out: { key: SumKey; field: HTMLElement; empty: boolean; why: string }[] = [];
        const end = endNow();
        if (typeof end === 'string') out.push({ key: 'end', field: endField0(), empty: g.end === 'pick' && g.endAt === '', why: end });
        if (whole(g.perNet, 1, netMax()) === null) out.push({ key: 'pernet', field: perNet.input, empty: g.perNet.trim() === '', why: t('guard.need.pernet', { max: netMax() }) });
        if (g.pwOn) {
            const norm = normaliseAnswer(g.password);
            const short = [...norm].length < PASSWORD_MIN;
            const why = short ? t('guard.need.pw', { min: PASSWORD_MIN }) : t(pw2.value.trim() === '' ? 'guard.need.pw2' : 'guard.need.pw.same');
            if (short || normaliseAnswer(pw2.value) !== norm) out.push({ key: 'pw', field: short ? pw : pw2, empty: g.password.trim() === '', why });
        }
        return out;
    }
    /**
     * At each field of the rules page that will not do: why, in red under it, and the field marked as wrong for a screen
     * reader. Only once the field was left, or the page was opened for it: a field being typed in is not called wrong.
     */
    function paintFaults(): void {
        const bad = faults();
        const at = (f: HTMLElement) => bad.find(b => b.field === f || (f === pw && b.field === pw2));
        for (const f of [endAt, endPick.select, perNet.input, pw, pw2]) {
            const b = at(f === pw2 ? pw : f);
            const on = b !== undefined && b.field === f && (f === endAt || f === endPick.select || told.has(f === pw2 ? pw : f));
            if (on) f.setAttribute('aria-invalid', 'true');
            else f.removeAttribute('aria-invalid');
        }
        const net = at(perNet.input);
        const says = net !== undefined && told.has(perNet.input) ? net.why : '';
        netMsg.hidden = says === '';
        if (netMsg.textContent !== says) netMsg.textContent = says;
        const p = at(pw);
        if (p !== undefined && told.has(pw)) {
            if (pwHint.textContent !== p.why) pwHint.textContent = p.why;
            pwHint.classList.add('field-msg--bad');
        }
    }

    function state(): GuardState {
        // Asked first: where the browser cannot seal a key there is nothing to choose.
        if (!canSeal()) return { why: cannotWhy(), field: null };
        let rule: RuleWhen = { kind: 'now' };
        if (g.when !== 'now') {
            const at0 = time();
            if (typeof at0 === 'string') return lacks(at0, at);
            if (g.when === 'at') rule = { kind: 'at', t: at0 };
            else {
                const kk = whole(g.k, 1, kMax());
                if (kk === null) return lacks(t('guard.need.k', { max: kMax() }), k.input);
                const ee = everyMin();
                // One round for all of them is a set time, and is read back and kept as one. (What was chosen stays in the
                // fields, and is what is kept for next time: more gifts may be added.)
                rule = kk >= gifts ? { kind: 'at', t: at0 } : { kind: 'drip', t: at0, k: kk, everySec: ee * 60 };
                // The last round opens this long after the first: it too must come before the server forgets the link,
                // and so must the time after it, where what is left is then free for all, or handed to nobody new.
                const last = at0 + (Math.ceil(gifts / kk) - (inRounds() && afterNow() !== 'stay' ? 0 : 1)) * ee * 60;
                if (last >= forgetAtOf(Date.now()) - 86400) return lacks(t('guard.need.drip.end', { days: GUARD_KEEP_DAYS - 1 }), every.select);
            }
        }
        // Only without rounds: a hidden row sends nothing (a rule in one round is a set time, and has none either).
        const end = endNow();
        if (typeof end === 'string') return lacks(end, endField0());
        const net = whole(g.perNet, 1, netMax());
        if (net === null) return lacks(t('guard.need.pernet', { max: netMax() }), perNet.input);
        // "No": no password, whatever was typed once. "Yes": long enough, and typed the same twice.
        let password: string | undefined;
        if (g.pwOn && probing) password = '';
        else if (g.pwOn) {
            const norm = normaliseAnswer(g.password);
            if ([...norm].length < PASSWORD_MIN) return lacks(t('guard.need.pw', { min: PASSWORD_MIN }), pw);
            if (normaliseAnswer(pw2.value) !== norm) return lacks(t(pw2.value.trim() === '' ? 'guard.need.pw2' : 'guard.need.pw.same'), pw2);
            password = g.password;
        }
        const afterIs = inRounds() ? afterNow() : 'stay';
        const choice: GuardPick = {
            when: rule,
            windowSec: windowNow(),
            perNet: net,
            ...(g.board !== 'count' && !big() ? { board: g.board } : {}),
            ...(g.hold !== HOLD_SEC ? { holdSec: g.hold } : {}),
            ...(inRounds() && g.each === 'round' ? { each: g.each } : {}),
            ...(afterIs !== 'stay' ? { after: afterIs } : {}),
            // With one per network, no limit for a browser says nothing more: the field is left out (`readRule`).
            ...(seatNow(net) ? { seat: 'any' as const } : {}),
            ...(end !== null ? { end } : {}),
            ...(earlyNow() !== undefined ? { early: earlyNow() } : {}),
        };
        // The server reads the rule with the same function: what it would refuse is never sent.
        if (ruleOf(choice, password) === null) return lacks(t('guard.need.time', { days: START_AHEAD_DAYS }), at);
        return { choice, password };
    }

    /** The line under the time: when it is, or for rounds, how many there are and when the last one is. */
    function atSays(at0: number): string {
        if (g.when !== 'drip') return fmtWhen(at0);
        const kk = whole(g.k, 1, kMax());
        if (kk === null) return fmtWhen(at0);
        const rounds = Math.ceil(gifts / kk);
        if (rounds < 2) return t('guard.drip.sum.one', { n: gifts, time: fmtWhen(at0) });
        return t('guard.drip.sum', { n: gifts, k: kk, rounds, time: fmtWhen(at0 + (rounds - 1) * everyMin() * 60) });
    }

    let turn: ReturnType<typeof setTimeout> | null = null;
    let gone = false;
    /**
     * What is said under the time, and the wait for the moment at which it changes by itself: the time comes near,
     * then it is past. That moment repaints these lines alone, since the rest of the form may be in the middle of
     * being typed in.
     */
    function paintTime(): void {
        if (turn !== null) clearTimeout(turn);
        turn = null;
        if (gone) return;
        paintEnd();
        const at0 = g.when !== 'now' ? time() : null;
        const bad = typeof at0 === 'string' && g.at !== '';
        // Both set only when they change: the same words put in again may be read out again.
        const says = typeof at0 === 'number' ? atSays(at0) : bad ? at0 : '';
        if (atMsg.textContent !== says) atMsg.textContent = says;
        atMsg.classList.toggle('field-msg--bad', bad);
        const left = typeof at0 === 'number' ? at0 * 1000 - Date.now() : null;
        const near = left !== null && left < SOON_SEC * 1000;
        const soonSays = near ? t('guard.soon', { min: SOON_SEC / 60 }) : '';
        for (const x of [atSoon, soonAgain]) {
            x.hidden = !near;
            if (x.textContent !== soonSays) x.textContent = soonSays;
        }
        const opens = paintEarly(at0);
        // One thousandth past the moment it comes near: at ten minutes sharp it is not near yet. Where names are taken
        // ahead, at the moment that starts too: from then on it is said to start when the link is made.
        if (left !== null) turn = setTimeout(tick, Math.min(near ? left : left - SOON_SEC * 1000 + 1, opens !== null && opens > 0 ? opens + 1 : Infinity, LOOK_AGAIN_MS));
        // An end counted from now moves with the clock: its line is said again at each new minute.
        else if (g.when === 'now' && g.end !== 'none' && g.end !== 'pick') turn = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 1);
    }
    /**
     * The row of names taken ahead: in the card under the hold only where offered, and the line under its menu: from when
     * (at once, where that moment has passed), and when those with a name come back. The time to that moment, in
     * milliseconds; null where there is none.
     */
    function paintEarly(at0: number | string | null): number | null {
        const offered = earlyOffered();
        // Put into the card and taken out again: a row that is not offered is no row of the card.
        if (offered && earlyRow.parentElement === null) hold.el.after(earlyRow);
        else if (!offered) earlyRow.remove();
        earlyPick.select.value = String(offered ? g.early : 0);
        earlyPick.select.disabled = working;
        const lead = earlyNow();
        const back = lead !== undefined && typeof at0 === 'number' ? comeBackOf({ when: { kind: 'at', t: at0 }, windowSec: windowNow(), holdSec: g.hold }) : null;
        const from = lead !== undefined && typeof at0 === 'number' ? at0 - lead : null;
        const says = back === null || from === null || typeof at0 !== 'number' ? '' : t(Date.now() / 1000 >= from ? 'guard.early.now' : 'guard.early.says', { time: clockBy(from, at0), from: clockBy(back.from, at0), to: clockBy(back.to, at0) });
        earlyMore.hidden = says === '';
        // Set only when it changes: the same words put in again may be read out again.
        if (earlySays.textContent !== says) earlySays.textContent = says;
        return from === null ? null : from * 1000 - Date.now();
    }
    /** A moment came: the lines about time, and the summary, which says the same moments and may now be greyed. */
    function tick(): void {
        paintTime();
        paintSum();
        paintFaults();
    }

    /** The end's row: shown without rounds; the date and time field with "a date and time"; and the moment, with what it does. */
    function paintEnd(): void {
        endRow.hidden = g.when === 'drip';
        endPick.select.value = g.end;
        endField.hidden = g.end !== 'pick';
        // The picker offers only what the check takes, where the start is known.
        const from = endFrom();
        endAt.min = from !== null ? whenValue(Math.ceil((from + endLeast()) / 60) * 60) : '';
        endAt.max = from !== null ? whenValue(Math.floor((from + END_AHEAD_SEC) / 60) * 60) : '';
        // A length shorter than an end may be, for the draw and the hold chosen, is not offered; one chosen before stays,
        // and says why it will not do.
        const least = endLeast();
        for (const x of endPick.options) {
            const len = END_PRESETS.find(p => p[0] === x.value)?.[1];
            x.hidden = x.disabled = len !== undefined && len < least && x.value !== g.end;
        }
        const end = endNow();
        const bad = typeof end === 'string';
        const at0 = bad ? end : typeof end === 'number' ? fmtWhen(end) : '';
        // Each set only when it changes: the same words put in again may be read out again.
        if (endAtMsg.textContent !== at0) endAtMsg.textContent = at0;
        endAtMsg.classList.toggle('field-msg--bad', bad);
        const says = typeof end === 'number' ? t(g.when === 'now' && g.end !== 'pick' ? 'guard.end.hint.now' : 'guard.end.hint.at', { time: fmtEnd(end) }) : bad && g.end !== 'pick' ? end : '';
        endSays.classList.toggle('field-msg--bad', bad && g.end !== 'pick');
        endSays.hidden = says === '';
        if (endSays.textContent !== says) endSays.textContent = says;
        endMore.hidden = endField.hidden && endSays.hidden;
    }

    /** The form as it stood when it last made a rule: what the summary takes a field that will not do from. */
    let lastGood: typeof g | null = null;
    /** The fields a reason points at, by the field it names: what `nearest` takes from elsewhere in their stead. */
    const fieldsOf = new Map<HTMLElement, readonly (keyof typeof g)[]>([
        [at, ['at']],
        [k.input, ['k']],
        [every.select, ['every', 'k', 'at']],
        [endAt, ['end', 'endAt']],
        [endPick.select, ['end', 'endAt']],
        [perNet.input, ['perNet']],
    ]);
    /**
     * The rule `from` comes nearest to while something in it will not do: each field that will not do as it stood when
     * the form last made a rule (or, before it ever did or where that will not do either, as a new gift starts it),
     * every other field as it stands, and the password taken as typed. Made by `state` itself on a copy of the form:
     * nothing is written. Null when even so no rule comes of it.
     */
    function nearest(from: typeof g): Rule | null {
        const real = g;
        probing = true;
        try {
            let form = { ...from };
            // How often each reason's fields were taken from elsewhere: first from the last good form, then from a new gift's.
            const tries = new Map<string, number>();
            for (let i = 0; i < 8; i++) {
                g = form;
                const s = state();
                if ('choice' in s) return ruleOf(s.choice, s.password);
                const keys = s.field === null ? undefined : fieldsOf.get(s.field);
                if (keys === undefined) return null;
                const tag = keys.join();
                const n = tries.get(tag) ?? (lastGood === null ? 1 : 0);
                if (n > 1) return null;
                tries.set(tag, n + 1);
                const base = n === 0 && lastGood !== null ? lastGood : { ...freshGuard(), at: soon() };
                form = { ...form, ...Object.fromEntries(keys.map(f => [f, base[f]])) };
            }
            return null;
        } finally {
            g = real;
            probing = false;
        }
    }
    /** The fields of the rows a kind has, and so what "back to the defaults" sets: never the kind, its time or its rounds. */
    const ruleFields = (kind: Kind): (keyof typeof g)[] => ['hold', 'perNet', 'pwOn', 'board', ...(offers ? (['seat'] as const) : []), ...(kind !== 'drip' ? (['end'] as const) : []), ...(kind !== 'now' ? (['window'] as const) : []), ...(kind === 'at' ? (['early'] as const) : []), ...(kind === 'drip' ? (['each', 'after'] as const) : [])];
    /** The form with the chosen kind's rows as a new gift starts them, everything else as it stands. */
    const atDefaults = (): typeof g => {
        const fresh = freshGuard();
        return { ...g, ...Object.fromEntries(ruleFields(g.when).map(f => [f, fresh[f]])), password: '' };
    };
    /** What the summary drew last: the same again is not drawn again. */
    let sumDrawn = '';
    /**
     * The summary: the rule as `state` makes it and the read-back says it (`ruleSum`), or while something will not do the
     * nearest one, greyed; a mark on each row whose answer differs from the chosen kind's default, and the word for it
     * by the title; under it, the warning that one network may take every gift.
     */
    function paintSum(): void {
        if (gone) return;
        const s = state();
        const exact = 'choice' in s;
        if (exact) lastGood = { ...g };
        const rule = exact ? ruleOf(s.choice, s.password) : nearest(g);
        const base = nearest(atDefaults());
        const nowSec = Date.now() / 1000;
        const mine = rule !== null ? ruleSum(rule, { gifts, offers, nowSec, stale: !exact }) : null;
        const theirs = base !== null ? ruleSum(base, { gifts, offers, nowSec }) : null;
        // What on the rules page will not do: its rows say so in place of a value, and a line under them says how many.
        const bad = exact ? [] : faults();
        const badOf = (key: SumKey): { empty: boolean } | undefined => bad.find(f => f.key === key);
        // A row the defaults do not have (names ahead, with a draw chosen) is changed only where the rule holds that part.
        const edited = new Set((mine?.rows ?? []).filter(r => theirs !== null && (theirs.rows.find(b => b.key === r.key)?.sig ?? (r.said ? undefined : r.sig)) !== r.sig).map(r => r.key));
        // The reason under the title only for a field on the create step: one on the rules page is said by its row and the line.
        const why = exact || ('field' in s && s.field !== null && page.contains(s.field)) ? '' : s.why;
        const fix = bad.length === 0 ? '' : t(bad.length === 1 ? 'guard.sum.fix.one' : 'guard.sum.fix', { n: bad.length });
        // The kind, read on the rules page: its name, and the rule's own words for when the gifts go out.
        const w = rule?.when;
        const line = t('guard.rules.kind', { line: w === undefined || w.kind === 'now' ? t(`guard.when.${g.when}.says`) : capFirst(whenShort(w)) });
        const drawn = JSON.stringify([mine, [...edited], bad.map(f => [f.key, f.empty]), why, getLang(), line, g.when]);
        if (drawn !== sumDrawn) {
            sumDrawn = drawn;
            sum.hidden = mine === null;
            sum.dataset.stale = exact ? 'no' : 'yes';
            sumMod.hidden = edited.size === 0;
            if (sumWhy.textContent !== why) sumWhy.textContent = why;
            sumRows.replaceChildren(
                ...(mine?.rows ?? []).map(r => {
                    const mark = edited.has(r.key);
                    const no = badOf(r.key);
                    // A field that will not do says so in place of its value: "not typed yet", or "needs fixing"; the password, after its "yes".
                    const word = no === undefined ? r.value : t(no.empty ? 'guard.sum.bad.empty' : 'guard.sum.bad');
                    return h(
                        'div',
                        { class: 'guard-sum-row', 'data-fact': r.key, 'data-said': r.said ? 'yes' : 'no', 'data-edited': mark ? 'yes' : 'no', 'data-bad': no ? 'yes' : 'no' },
                        h('dt', { class: 'guard-sum-k' }, r.name),
                        h(
                            'dd',
                            { class: 'guard-sum-v' },
                            // The mark is drawn; the word is said: not by colour alone.
                            mark ? h('span', { class: 'guard-sum-dot', 'aria-hidden': 'true' }) : null,
                            h('span', { class: 'guard-sum-val' }, no !== undefined && r.key === 'pw' ? `${r.value} — ${word}` : word),
                            mark ? h('span', { class: 'sr-only' }, ` (${t('guard.sum.edited')})`) : null,
                        ),
                        // Under the pair, across both columns: a long line leaves the name its width.
                        r.sub !== '' ? h('dd', { class: 'guard-sum-sub' }, r.sub) : null,
                    );
                }),
            );
            sumQuiet.replaceChildren(...(mine?.quiet ?? []).flatMap((q, i) => [...(i > 0 ? [' · '] : []), h('span', { 'data-fact': q.key }, q.text)]));
            sumQuiet.hidden = (mine?.quiet.length ?? 0) === 0;
            sumFixText.textContent = fix;
            sumFix.hidden = fix === '';
            kindName.textContent = `${t('guard.when.label')} · ${t(`guard.when.${g.when}`)}`;
            kindLine.textContent = line;
        }
        sumFix.disabled = working;
        sumReset.hidden = edited.size === 0;
        sumReset.disabled = working;
        // Warned of where one network may be handed every gift of the link; the same words in two places. Only of the
        // rule that would be sent: while something will not do, nothing would be, and the warning is away.
        const loud = exact && rule !== null && takesAll(rule, gifts);
        const warn = loud ? t('guard.pernet.warn', { n: gifts }) : '';
        perNetMore.hidden = !loud && !inRounds();
        for (const x of [perNetWarn, sumWarn]) {
            x.hidden = !loud;
            // Empty when not said: a field that names it as its description would read it out though it is hidden.
            if (x.textContent !== warn) x.textContent = warn;
        }
    }

    /**
     * Back to the defaults: the chosen kind's rows as a new gift starts them, and both password boxes emptied, as the
     * answer "no" does. The kind, its time and rounds, the amounts and everything else on the screen stay. Kept for the
     * next gift as any change is. The summary stays where it is on the screen, and takes the focus.
     */
    function resetRules(): void {
        if (working) return;
        const scroller = sum.closest<HTMLElement>('.cap-scroll');
        const before = sumName.getBoundingClientRect().top;
        const fresh = freshGuard();
        Object.assign(g, Object.fromEntries(ruleFields(g.when).map(f => [f, fresh[f]])));
        pw.value = g.password = '';
        pw2.value = guardRepeat.text = '';
        if (pwSays.textContent !== '') pwSays.textContent = '';
        perNet.input.value = g.perNet;
        paint();
        keep();
        o.onChange();
        sumDone.textContent = t('guard.sum.reset.done');
        // Rows above that closed (the password's boxes, a date) move it: the capsule moves by as much, the other way.
        const by = sumName.getBoundingClientRect().top - before;
        if (scroller !== null && by !== 0) scroller.scrollTop += by;
        sumName.focus({ preventScroll: true });
    }

    function paint(): void {
        const can = canSeal();
        cannot.hidden = can;
        // Set only when it changes: the same words put in again may be read out again.
        const cannotSays = can ? '' : cannotWhy();
        if (cannot.textContent !== cannotSays) cannot.textContent = cannotSays;
        choices.hidden = !can;
        when.paint(g.when, working);
        const timed = g.when !== 'now';
        whenMore.hidden = !timed;
        drip.hidden = g.when !== 'drip';
        const atName = t(g.when === 'drip' ? 'guard.at.drip' : 'guard.at.label');
        if (atLabel.textContent !== atName) atLabel.textContent = atName;
        paintTime();
        every.select.value = String(everyMin());
        // A length that no longer fits between two rounds gives way to the longest that does.
        if (g.window > 0 && timed && !fits(g.window)) g.window = [...WINDOW_STEPS].reverse().find(fits) ?? 0;
        windowPick.select.value = String(windowNow());
        windowPick.select.disabled = working || !timed || big();
        windowRow.dataset.off = timed && !big() ? 'no' : 'yes';
        // Above a hundred gifts there is no draw, and that is why it is off.
        windowHint.textContent = big() ? t('guard.big.window', { max: GIFTS_MAX }) : t(timed ? 'guard.window.why' : 'guard.window.now');
        for (const x of windowPick.options) x.disabled = Number(x.value) > 0 && !fits(Number(x.value));
        const net = whole(g.perNet, 1, netMax());
        const two = inRounds();
        const perRound = two && g.each === 'round';
        const turns = rounds();
        // What one network gets, in all the rounds together where each is counted for itself: never more than the gifts there are.
        const most = net === null || (perRound && turns === null) ? null : Math.min(gifts, perRound ? net * turns! : net);
        each.box.hidden = eachName.hidden = !two;
        const any = seatNow(net);
        each.paint(g.each, perRound && most !== null ? t(any ? 'guard.each.hint.any' : 'guard.each.hint', { rounds: turns!, most, n: gifts }) : '', working);
        // With one per network, "no limit" is greyed out: it would be the same as one gift.
        seat.paint(any ? 'any' : 'one', net === 1 ? t('guard.seat.neednet') : any ? t('guard.seat.any.hint') : '', working, net === 1 ? 'any' : undefined);
        // Put into the card and taken out again: a row that is not offered is no row of the card.
        // Under the network's row, and under the browser's where the page offers it: who first, then what is left.
        if (two && afterRow.parentElement === null) (offers ? seatRow : perNetRow).after(afterRow);
        else if (!two) afterRow.remove();
        const afterIs = afterNow();
        const at0 = two && afterIs !== 'stay' ? time() : null;
        const kk = whole(g.k, 1, kMax());
        // "Free" and "stop" begin at the same moment: one gap after the last round began, as the guard counts it.
        const afterVars = typeof at0 === 'number' && kk !== null ? { time: fmtWhen(freeFrom({ t: at0, k: kk, everySec: everyMin() * 60 }, gifts)), every: fmtSpan(everyMin() * 60) } : null;
        after.paint(afterIs, afterVars === null ? '' : t(afterIs === 'stop' ? 'guard.after.stop.hint' : 'guard.after.hint', afterVars), working);
        const roundsChosen = two && (g.each === 'round' || afterIs !== 'stay');
        points.paint(any || roundsChosen, roundsChosen, two, g.when !== 'drip', g.when !== 'drip' && g.end !== 'none', earlyOffered());
        hold.paint({ hold: g.hold, draw: windowNow() > 0, working });
        pwOn.paint(g.pwOn ? 'yes' : 'no', working);
        pwMore.hidden = !g.pwOn;
        // The rule's own hint, until the two boxes differ: then that is what is said, in its place.
        const differ = pw2.value.trim() !== '' && normaliseAnswer(pw2.value) !== normaliseAnswer(g.password);
        pwHint.textContent = differ ? t('guard.need.pw.same') : t('guard.pw.hint', { min: PASSWORD_MIN });
        pwHint.classList.toggle('field-msg--bad', differ);
        boardPick.select.value = big() ? 'count' : g.board;
        boardRow.dataset.off = big() ? 'yes' : 'no';
        // Set only when it changes, as the line above the card: the same words put in again may be read out again.
        const says = big() ? t('guard.big.board', { max: GIFTS_MAX }) : boardHint(g.board, g.pwOn);
        boardMore.hidden = says === '';
        if (boardSays.textContent !== says) boardSays.textContent = says;
        for (const f of [at, endPick.select, endAt, every.select, pw, pw2, boardPick.select]) f.disabled = working;
        if (big()) boardPick.select.disabled = true;
        k.paint(working);
        perNet.paint(working);
        if (working) windowPick.select.disabled = true;
        paintSum();
        paintFaults();
    }

    paint();
    // Open before a new drawing of the screen (a change of language), with its entry still in front: open again, as it was,
    // once the panel stands in the capsule. (An entry left from a page that is gone, a reload, the app takes the key off
    // as it starts: `innerEntry.ts`.)
    window.addEventListener('popstate', onHistory);
    queueMicrotask(() => {
        if (gone || open) return;
        if (memo.open && onRulesEntry() && el.isConnected) return openRules(undefined, 'redraw');
        memo.open = false;
    });

    return {
        el,
        soon: soonAgain,
        state,
        stop() {
            gone = true;
            if (turn !== null) clearTimeout(turn);
            // The page stays open in memory, its entry in the history: the panel drawn next opens it again where it was.
            if (open) memo.pageTop = scrollerOf()?.scrollTop ?? 0;
            window.removeEventListener('popstate', onHistory);
            document.removeEventListener('keydown', onKey);
            if (backingEnd !== null) clearTimeout(backingEnd);
        },
        sync(s) {
            working = s.working;
            // Back to a hundred gifts or fewer from a big link: a number set above that is brought down to the most now.
            const fromBig = gifts > GIFTS_MAX && s.gifts <= GIFTS_MAX;
            gifts = s.gifts;
            if (fromBig) for (const [f, max] of [['k', kMax()], ['perNet', netMax()]] as const) if (Number(g[f]) > max) g[f] = String(max);
            paint();
        },
    };
}

/**
 * The first two lines of "before you create" on the create step: what a link is, or for a guarded link its rule and
 * its rescue line. Each set only when it changes, as the rest of the form's words are. The footer's first line
 * follows the same choice (`guardFooter`).
 */
export function guardTruths(first: HTMLElement, second: HTMLElement, guarded: boolean): void {
    for (const [el, key] of [
        [first, guarded ? 'create.truth.1.guard' : 'create.truth.1'],
        [second, guarded ? 'create.truth.2.guard' : 'create.truth.2'],
    ] as const) {
        const text = t(key);
        if (el.textContent !== text) el.textContent = text;
    }
    // The footer's first line follows the same choice.
    guardFooter(guarded);
}

/**
 * The line under the menu of what receivers may see: nothing for the counts only. With a password, it says the
 * amounts are open even to those who never typed it: the board is shown to whoever holds the link.
 */
export function boardHint(board: 'count' | Board, pwOn: boolean): string {
    if (board === 'count') return '';
    if (board === 'all') return t(pwOn ? 'guard.board.all.hint.pw' : 'guard.board.all.hint');
    return t(pwOn ? 'guard.board.given.hint.pw' : 'guard.board.given.hint');
}

/**
 * What a guarded link does, point by point: what a row's hint cannot say. Nothing in it is a warning. `offers`: the
 * page offers the choice for a browser and "stop" after the rounds, and says what they do.
 */
function howList(offers: boolean): { el: HTMLElement; paint(oneByOne: boolean, rounds: boolean, two: boolean, end: boolean, hasEnd: boolean, ahead: boolean): void } {
    const point = (title: string, body: string): HTMLElement[] => [h('dt', null, title), h('dd', null, body)];
    // Said only while the end's row is on the card: without rounds.
    const end = point(t('guard.end.label'), t('guard.how.end', { len: fmtSpan(END_PRESETS.find(p => p[0] === freshGuard().end)?.[1] ?? 0), days: KEEP_ENDED_SEC / 86400 }));
    // Said only while there is more than one round, as the row it speaks of.
    const stop = offers ? point(t('guard.after.label'), t('guard.how.stop')) : [];
    // Two points that say another thing where a choice about rounds is made.
    const one = point(t('guard.how.one.t'), t('guard.how.one'));
    const net = point(t('guard.pernet.label'), t('guard.how.pernet'));
    // How long the server keeps the link: sooner where the link being made has an end.
    const rescue = point(t('guard.how.rescue.t'), '');
    // Names taken ahead: a point of the list only while their row is on the card, right after the hold's, as the rows.
    const hold = point(t('guard.hold.label'), t('guard.how.hold'));
    const early = point(t('guard.early.label'), t('guard.how.early'));
    const el = h(
        'dl',
        null,
        ...one,
        ...point(t('guard.when.label'), t('guard.how.when')),
        ...end,
        ...point(t('guard.window.label'), t('guard.how.window', { from: fmtDraw(WINDOW_STEPS[0]), to: fmtDraw(WINDOW_STEPS[WINDOW_STEPS.length - 1]!) })),
        ...net,
        ...(offers ? point(t('guard.seat.label'), t('guard.how.seat')) : []),
        ...stop,
        ...hold,
        ...point(t('guard.pw.label'), t('guard.how.pw')),
        ...point(t('guard.board.label'), t('guard.how.board')),
        ...rescue,
        ...point(t('guard.how.server.t'), t('guard.how.server')),
    );
    return {
        el,
        paint(oneByOne, rounds, two, ends, hasEnd, ahead) {
            if (ahead && early[0]!.parentElement === null) hold[1]!.after(...early);
            else if (!ahead) for (const x of early) x.remove();
            for (const x of stop) x.hidden = !two;
            rescue[1]!.textContent = hasEnd ? t('guard.how.rescue.end', { days: KEEP_ENDED_SEC / 86400 }) : t('guard.how.rescue', { days: GUARD_KEEP_DAYS });
            for (const x of end) x.hidden = !ends;
            // One gift after another: by a choice about rounds, or where a browser may have several.
            one[0]!.textContent = t(oneByOne ? 'guard.how.one.t.rounds' : 'guard.how.one.t');
            one[1]!.textContent = t(oneByOne ? 'guard.how.one.rounds' : 'guard.how.one');
            net[1]!.textContent = t(rounds ? 'guard.how.pernet.rounds' : 'guard.how.pernet');
        },
    };
}
