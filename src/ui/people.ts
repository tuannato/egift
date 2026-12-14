import { FLOOR_SATS, GIFTS_MAX, REQUEST_MAX, cryptoRandom, formatXec, normaliseAnswer, parseXec, splitEven, splitRandom } from '../core';
import { getLang, t } from '../i18n';
import { h } from './dom';
import { draft, resetGuard } from './draft';
import { bigGuarded, guardedLinks } from '../core/gate';
import type { GuardState } from './guardGiver';
import { oneLinkPref, setOneLinkPref } from './prefs';
import { NAME_MAX } from './kept';
import { typing as inField } from './capsule';

/**
 * "Several people": a table of who gets how much, in place of the one amount on the create step.
 *
 * Closed, the create step is as it always was. Opened, each row is one gift: a name (the giver's own word for it,
 * optional), an amount, and, when the gifts are locked with a riddle, an answer of its own (optional: a row
 * without one opens with the answer all share). Money comes first: the total, which is always the sum of the rows and
 * can be shared out over them, evenly or by chance; the count; the rows; what they cost. Under them stands one question
 * with three answers (a link each, one link that anyone who has it can open, or one guarded link, whose choices unfold
 * under it; `guardGiver.ts`).
 * Nothing here makes a key: the rows are only what the giver typed, kept in `draft` so that a language switch does
 * not empty them.
 */
export interface Person {
    name: string;
    amount: string;
    answer: string;
}

export interface PeopleBlock {
    readonly el: HTMLElement;
    /** The table is open: the gifts are its rows, not the one amount. */
    active(): boolean;
    rows(): readonly Person[];
    /** One link for all is chosen (plain or guarded), and there are rows enough for it to mean something. */
    one(): boolean;
    /** That one link is a guarded one. */
    guarded(): boolean;
    /** The giver's choices for the guarded link as they stand, or what is missing; null when the link is not guarded. */
    guardState(): GuardState | null;
    /** The reminder that the guarded link's hand-out is near, for the read-back (hidden while it is not); null with no panel. */
    guardSoon(): HTMLElement | null;
    /** The giver's piece of the page, once it has arrived (it is asked for when the guarded answer is chosen). */
    guardKit(): typeof import('./guardGiver') | null;
    /** Why a guarded link cannot be chosen now (a riddle, a set time), in words; null when it can. */
    guardWhyNot(): string | null;
    /** Where what the gifts cost is said: under the rows, above the question of how they are sent. */
    readonly feeSlot: HTMLElement;
    /** Choose the guarded answer and bring the question into view, the focus on that answer. False when it cannot be chosen. */
    chooseGuard(): boolean;
    /** The screen is put away: nothing that arrives later may touch it. */
    stop(): void;
    /** Open the table (two rows to start with, sharing the amount already typed), as a press on its own toggle would. */
    open(): void;
    /** Empty the table and close it: the gift is one gift again. */
    clear(): void;
    /** Put the caret in the last row (where rows are removed from, when there are too many for a riddle). */
    focusLast(): void;
    /** Draw the rows again from what is kept (after something outside emptied a field of theirs). */
    redraw(): void;
    /** Hold every row at this amount (a gift that is only a token), or let the rows go again with what they held before. */
    fix(amount: string | null): void;
    /**
     * More than `GIFTS_MAX` gifts behind one guarded link: no row is drawn (they are still kept, as data), and a box
     * says what they come to. Only a guarded link of XEC alone may be so many.
     */
    big(): boolean;
    /** A row's amount or answer box, or (no row named) the box of the total: where a reason under Create points. */
    field(what: 'amount' | 'answer' | 'total', i?: number): HTMLElement | null;
    /** Repaint for what changed outside: the riddle switched on or off, the form busy, a row's amount found wrong. */
    /** `tried`: Create was pressed, so a row that lacks its answer is marked whether or not it was touched. */
    sync(o: { riddleOn: boolean; working: boolean; badAmounts: ReadonlySet<number>; badAnswers: ReadonlySet<number>; tried?: boolean; shared?: string; timedOn?: boolean }): void;
}

/** The fewest gifts the count may be set to (a row can still be taken off by its own ×, down to one). */
const COUNT_MIN = 2;
/** Above this many rows, the rows sit in a box of their own height that scrolls, so the create step does not grow. */
const SCROLL_FROM = 6;

/** An amount as the page writes it into a box: plain digits, which read one way only. */
const plain = (sats: bigint): string => String(sats / 100n) + (sats % 100n === 0n ? '' : '.' + String(sats % 100n).padStart(2, '0'));

export function peopleBlock(opts: { firstAmount: () => string; onChange: () => void }): PeopleBlock {
    let riddleOn = false;
    let timedOn = false;
    let working = false;
    let shared = '';
    /** The rows whose answer box the giver has been in: an empty box is not called wrong before that. */
    const touched = new WeakSet<Person>();
    let tried = false;
    /** The total is being typed into right now. */
    let typing = false;
    /** What the box of the total says under it is about a figure typed into it that could not be shared out. */
    let typedBad = false;
    const list = h('div', { class: 'people-rows' });

    // ---- One question, three answers: a link each, one link anyone who has it can open, or one guarded link ----
    type Mode = 'each' | 'one' | 'guard';
    const MODES: readonly Mode[] = ['each', 'one', 'guard'];
    const modeNow = (): Mode => (draft.guarded ? 'guard' : draft.oneLink ? 'one' : 'each');
    /**
     * A guarded link is several gifts with nothing else to hold them back: a riddle guards by its answers already,
     * and a set time is one of the guard's own choices. Said in a line under the question, never hidden.
     */
    const guardWhyNot = (): string | null => (riddleOn ? t('guard.not.riddle') : timedOn ? t('guard.not.timed') : null);
    const part = (m: Mode): HTMLButtonElement =>
        h(
            'button',
            {
                type: 'button',
                class: 'seg-part',
                role: 'radio',
                'data-mode': m,
                'aria-checked': 'false',
                onclick: () => setMode(m),
                onkeydown: (e: KeyboardEvent) => {
                    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                    if (!d) return;
                    e.preventDefault();
                    const open = MODES.filter(x => !modeParts[x].disabled && !modeParts[x].hidden);
                    const to = open[(open.indexOf(m) + d + open.length) % open.length];
                    if (to === undefined) return;
                    setMode(to);
                    modeParts[to].focus();
                },
            },
            t(m === 'guard' ? 'people.guard' : m === 'one' ? 'people.one' : 'people.each'),
        );
    const modeParts: Record<Mode, HTMLButtonElement> = { each: part('each'), one: part('one'), guard: part('guard') };
    // The question has its name above it, in words, and is read out by that name.
    const modeLabel = h('p', { id: 'f-mode-label', class: 'label people-mode-label' }, t('people.mode'));
    const mode = h('div', { class: 'seg people-mode', role: 'radiogroup', 'aria-labelledby': 'f-mode-label' }, modeParts.each, modeParts.one, modeParts.guard);
    const guardNot = h('p', { class: 'note people-guard-not', hidden: true });
    // The guarded link's choices unfold here. They are a piece only a giver fetches, asked for at the first choice.
    const guardHost = h('div', { class: 'people-guard', hidden: true }, h('p', { class: 'note' }, t('pkg.loading')));
    let kit: typeof import('./guardGiver') | null = null;
    let panel: import('./guardGiver').GuardPanel | null = null;
    // Above `GIFTS_MAX` gifts, the box that says what they come to stands where the rows would be (after `lead`). It comes with the panel.
    let box: import('./bigGiver').BigBox | null = null;
    const boxHost = h('div', { class: 'people-big' });
    let kitAsked = false;
    let kitFailed = false;
    let gone = false;
    function loadGuard(): void {
        // After a failed fetch, only the giver's own press on Retry asks again (not every repaint).
        if (panel !== null || kitAsked || kitFailed) return;
        if (kit !== null) {
            panel = kit.guardPanel({ onChange: opts.onChange });
            guardHost.replaceChildren(panel.el);
            return;
        }
        kitAsked = true;
        void import('./guardGiver').then(
            m => {
                kitAsked = false;
                if (gone) return;
                kit = m;
                panel = m.guardPanel({ onChange: opts.onChange });
                guardHost.replaceChildren(panel.el);
                // None while this page makes no big links (`core/gate.ts`): then a guarded link holds 100 at most.
                box = m.bigBox(boxHost);
                applyHeld(true);
                opts.onChange();
            },
            () => {
                kitAsked = false;
                held = null;
                if (gone) return;
                kitFailed = true;
                guardHost.replaceChildren(h('p', { class: 'warning' }, t('pkg.neterr')), h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => ((kitFailed = false), loadGuard()) }, t('common.retry')));
                opts.onChange();
            },
        );
    }
    // What one shared link costs is said in view, never behind a press, right under the switch. With no riddle: that
    // whoever has the link can take part after part. With one: that an answer known, or guessed, is all it takes.
    const oneWarn = h('p', { class: 'warning people-one-warn', hidden: true }, t('people.one.warn'));
    // Without a riddle: how the parts are handed out, and that anyone with the link can look them up.
    const oneOpen = h('p', { class: 'note people-one-open', hidden: true }, t('people.one.open'));
    // With a riddle: what the link will let anyone who has it see, and where to switch that off.
    const oneStatus = h('p', { class: 'note people-one-status', hidden: true }, t('people.one.status'));
    // Rows with the same answer are several gifts for that answer: what that means is said as soon as it is so.
    const sameWarn = h('p', { class: 'warning people-same-warn', hidden: true }, t('people.one.same'));

    // ---- The total: always the sum of the rows, and a way to share it out over them ----
    const total = h('input', { id: 'f-total', class: 'input mono people-total', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', 'aria-describedby': 'f-total-msg' });
    const totalMsg = h('p', { id: 'f-total-msg', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const evenBtn = h('button', { type: 'button', class: 'btn btn-secondary btn-small people-split', 'data-split': 'even' }, t('people.split.even'));
    const randomBtn = h('button', { type: 'button', class: 'btn btn-secondary btn-small people-split', 'data-split': 'random' }, t('people.split.random'));
    const totalBlock = h(
        'div',
        { class: 'people-total-block' },
        h('label', { class: 'label', for: 'f-total' }, t('people.total.label')),
        h('div', { class: 'people-total-line' }, h('span', { class: 'people-amount-box' }, total, h('span', { class: 'people-unit', 'aria-hidden': 'true' }, 'XEC')), h('span', { class: 'people-splits' }, evenBtn, randomBtn)),
        totalMsg,
    );

    // How many rows there may be: up to `GIFTS_MAX` gifts, and nine with a riddle (said under the button when that is why it is off).
    const lead = h('p', { class: 'note people-lead' }, t('people.lead', { max: GIFTS_MAX }));
    const capNote = h('p', { class: 'note people-cap-note', hidden: true }, t('people.riddle.max', { max: REQUEST_MAX }));

    // ---- How many gifts: a number above the rows, with a step down and a step up ----
    // Typed, it is taken when the box is left (or Enter, or Done), never on each key: "1" on the way to "12" does not
    // drop ten rows. A smaller number that would drop rows with something typed in them asks first.
    const count = h('input', { id: 'f-count', class: 'input mono people-count', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', enterkeyhint: 'done', maxlength: '3', autocomplete: 'off', 'aria-describedby': 'f-count-msg f-count-sum' });
    const dec = h('button', { type: 'button', class: 'btn btn-secondary btn-small people-step people-dec', 'aria-label': t('people.count.dec'), 'aria-controls': 'f-count' }, h('span', { 'aria-hidden': 'true' }, '−'));
    const inc = h('button', { type: 'button', class: 'btn btn-secondary btn-small people-step people-inc', 'aria-label': t('people.count.inc'), 'aria-controls': 'f-count' }, h('span', { 'aria-hidden': 'true' }, '+'));
    const countSum = h('span', { id: 'f-count-sum', class: 'people-count-sum' });
    const countMsg = h('p', { id: 'f-count-msg', class: 'field-msg people-count-msg', role: 'status', 'aria-live': 'polite' });
    // After − or +: the new count, said once to a screen reader (the line beside the box changes with every amount typed,
    // so it is not a live region itself).
    const countSaid = h('span', { class: 'sr-only', 'aria-live': 'polite' });
    // More than `GIFTS_MAX` typed while the link is not a guarded one: the number is held at the most, and a line under
    // it goes to the one answer that holds more. Pressed, that answer is chosen and the number typed is asked for again
    // once the giver's piece has come. It is held only while nothing else changes: another answer, another count, or a
    // piece that could not be fetched lets it go.
    let over: number | null = null;
    let held: number | null = null;
    /** The number held is being asked for now; `l1Ask`: the question that waits was opened that way. */
    let byL1 = false;
    let l1Ask = false;
    const bigGo = h(
        'button',
        {
            type: 'button',
            class: 'reason-go people-big-go',
            hidden: true,
            onclick: () => {
                held = over;
                toGuard();
            },
        },
        h('span', { class: 'reason-arrow', 'aria-hidden': 'true' }, '↓'),
        h('span', { class: 'reason-text' }, t('people.big.pick', { max: GIFTS_MAX })),
    );
    /**
     * Choose the guarded answer (from the line under the count, or from the read-back) and bring the question into view
     * with the focus on that answer, never in a text field. A question about rows that would go stands instead, where
     * the press was.
     */
    function toGuard(): boolean {
        clampSaid = '';
        setMode('guard');
        if (!draft.guarded) return false;
        applyHeld();
        if (pending === null) {
            modeLabel.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
            modeParts.guard.focus({ preventScroll: true });
        }
        return true;
    }
    /** The number held, asked for once the giver's piece is here: not when a guarded link still holds only `GIFTS_MAX`, nor (`late`) while a text field is in use. */
    function applyHeld(late?: boolean): void {
        if (box === null) return;
        const v = held;
        held = null;
        if (v === null || most() <= GIFTS_MAX || (late && inField())) return;
        count.value = String(v);
        byL1 = true;
        takeTyped();
        byL1 = false;
    }
    /** After the question: the caret back in the count box, or (a question opened for the held number) on the guarded answer. */
    const back = (): void => (l1Ask ? modeParts.guard : count).focus({ preventScroll: true });
    const askText = h('p', { id: 'f-count-ask', class: 'people-ask-text' });
    const dropBtn = h('button', { type: 'button', class: 'btn btn-secondary btn-small people-drop' });
    const keepBtn = h('button', { type: 'button', class: 'btn btn-secondary btn-small people-keep' });
    const ask = h('div', { class: 'people-ask', role: 'alertdialog', 'aria-labelledby': 'f-count-ask', hidden: true }, askText, h('div', { class: 'people-ask-btns' }, dropBtn, keepBtn));
    const countBar = h(
        'div',
        { class: 'people-countbar' },
        h('label', { class: 'label', for: 'f-count' }, t('people.count.label')),
        h('div', { class: 'people-count-line' }, h('div', { class: 'people-count-grp' }, dec, count, inc), countSum),
        countMsg,
        bigGo,
        countSaid,
        ask,
    );
    // What several gifts come to and who pays their fees: put here by the create step, under the rows.
    const feeSlot = h('div', { class: 'people-fee' });
    // Money first: the total, how many, the rows, what it all costs; then how it is sent, and under that the guarded
    // link's own choices when it is the one chosen.
    const body = h('div', { class: 'people-body', hidden: !draft.peopleOpen }, totalBlock, countBar, capNote, lead, boxHost, list, feeSlot, modeLabel, mode, oneWarn, guardNot, oneOpen, oneStatus, sameWarn, guardHost);
    /** The most rows: nine with a riddle, else `GIFTS_MAX`, or more for a guarded link once the giver's piece has come (`BigBox.most`). */
    const most = (): number => (riddleOn ? REQUEST_MAX : (box?.most() ?? GIFTS_MAX));
    /** The gifts are too many to list: one guarded link of more than `GIFTS_MAX`. */
    const isBig = (): boolean => draft.people.length > GIFTS_MAX;
    const mark = h('span', { class: 'people-mark', 'aria-hidden': 'true' }, draft.peopleOpen ? '−' : '+');
    const toggle = h(
        'button',
        { type: 'button', class: 'people-toggle', 'aria-expanded': String(draft.peopleOpen), 'aria-controls': 'f-people' },
        mark,
        h('span', { class: 'people-text' }, h('span', { class: 'people-title' }, t('people.title')), h('span', { class: 'people-sub' }, t('people.sub'))),
    );
    body.id = 'f-people';
    const el = h('div', { class: 'people', 'data-open': draft.peopleOpen ? 'yes' : 'no' }, toggle, body);

    /** The rows are held at one amount (a gift that is only a token): the total and the split have no part then. */
    const fixed = (): boolean => draft.peopleWas !== null;
    /** What the rows come to: the sum of every row that holds an amount. */
    const sum = (): bigint => draft.people.reduce((a, p) => a + (parseXec(p.amount.trim()) ?? 0n), 0n);
    const least = (n: number): string => formatXec(FLOOR_SATS * BigInt(n), getLang());
    /** Say under the total why it cannot be shared out, or (nothing given) take that away. */
    function totalSays(msg = '', typed = false): void {
        typedBad = typed && msg !== '';
        totalMsg.textContent = msg;
        totalMsg.classList.toggle('field-msg--bad', msg !== '');
        total.classList.toggle('input--bad', msg !== '');
        total.setAttribute('aria-invalid', String(msg !== ''));
    }
    const tooLittle = (n: number): string => t('people.total.low', { min: formatXec(FLOOR_SATS, getLang()), n, least: least(n) });
    /** Share `sats` out over `n` rows, evenly or by chance. Null when it gives less than the least gift to each. */
    const parts = (sats: bigint, n: number, how: 'even' | 'random'): bigint[] | null => (how === 'even' ? splitEven(sats, n) : splitRandom(sats, n, cryptoRandom));
    /** Write a split into the rows. False (and nothing written) when the total cannot be shared out. */
    function share(sats: bigint, how: 'even' | 'random'): boolean {
        const got = parts(sats, draft.people.length, how);
        if (got === null) return false;
        draft.people.forEach((p, i) => (p.amount = plain(got[i]!)));
        draft.split = how;
        return true;
    }

    /** The parts of each row that are repainted from outside, in the order of the rows. */
    let rowParts: { name: HTMLInputElement; amount: HTMLInputElement; remove: HTMLButtonElement; answer: HTMLInputElement; answerBox: HTMLElement }[] = [];
    function row(p: Person, i: number): HTMLElement {
        // The hint is the name the gift gets when none is typed: short enough to be read whole in a narrow column.
        const name = h('input', { class: 'input people-name', type: 'text', autocomplete: 'off', maxlength: String(NAME_MAX), placeholder: t('people.nth', { n: i + 1 }), 'aria-label': t('people.name.label', { n: i + 1 }) });
        name.value = p.name;
        name.addEventListener('input', () => {
            p.name = name.value;
            opts.onChange();
        });
        const amount = h('input', { class: 'input mono people-amount', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', 'aria-label': t('people.amount.label', { n: i + 1 }) });
        amount.value = p.amount;
        amount.addEventListener('input', () => {
            p.amount = amount.value;
            // Typed by hand: the rows are no longer a split of the total, and the total follows them.
            draft.split = null;
            totalSays();
            opts.onChange();
        });
        // The unit stays in view beside the figure, typed or not.
        const amountBox = h('span', { class: 'people-amount-box' }, amount, h('span', { class: 'people-unit', 'aria-hidden': 'true' }, 'XEC'));
        const remove = h('button', { type: 'button', class: 'people-remove', 'aria-label': t('people.remove', { n: i + 1 }) }, h('span', { 'aria-hidden': 'true' }, '×'));
        remove.addEventListener('click', () => {
            // Still an untouched split: the same total is shared out again, the same way, over the rows that are left.
            const was = sum();
            const how = draft.split;
            draft.people.splice(i, 1);
            clampSaid = '';
            held = null;
            // Held at one amount: what the rows held before loses this row too, and is a split of nothing any more.
            if (draft.peopleWas !== null) draft.peopleWas = { amounts: draft.peopleWas.amounts.filter((_, j) => j !== i), split: null };
            if (how !== null && !fixed() && !share(was, how)) draft.split = null;
            totalSays();
            paintRows();
            opts.onChange();
        });
        const answer = h('input', { class: 'input people-answer', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': t('people.answer.label', { n: i + 1 }) });
        answer.value = p.answer;
        answer.addEventListener('input', () => {
            p.answer = answer.value;
            touched.add(p);
            opts.onChange();
        });
        // Left empty after being in it: from then on the box may say so.
        answer.addEventListener('blur', () => {
            if (touched.has(p)) return;
            touched.add(p);
            opts.onChange();
        });
        // What the box is for is written above it, so it is still there once something is typed.
        const answerBox = h('span', { class: 'people-answer-box' }, h('span', { class: 'people-cap', 'aria-hidden': 'true' }, t('people.answer.opt')), answer);
        rowParts[i] = { name, amount, remove, answer, answerBox };
        return h('div', { class: 'people-row', 'data-i': String(i) }, name, amountBox, remove, answerBox);
    }
    function paintRows(): void {
        // Drawn again: where the box of rows was scrolled to stays (a removed row does not throw the giver to the top).
        const top = list.scrollTop;
        rowParts = [];
        // Too many to list: none is drawn (`big`).
        list.replaceChildren(...(isBig() ? [] : draft.people.map(row)));
        list.scrollTop = top;
        // Whatever a pending question was about, the rows it named may be other rows now: it is not asked any more.
        closeAsk(false);
        paintState();
    }
    /** The first row marked wrong when Create was pressed, last time it was looked at: the box scrolls to it once. */
    let firstBadSeen = -1;
    /** What was last said to be wrong (`sync`): a repaint from inside keeps it until the next word from outside. */
    let lastBad: ReadonlySet<number> = new Set();
    let lastBadAnswers: ReadonlySet<number> = new Set();
    function paintState(bad: ReadonlySet<number> = lastBad, badAnswers: ReadonlySet<number> = lastBadAnswers): void {
        lastBad = bad;
        lastBadAnswers = badAnswers;
        const n = draft.people.length;
        paintCount(n);
        lead.textContent = t('people.lead', { max: most() });
        // A guarded link that may be big: what the lead, the rows and the box say (`BigBox.show`). Above `GIFTS_MAX`
        // gifts only the guarded link holds them: the two other answers are greyed, and `only` says why.
        const only = box?.show({ lead, list, count, max: most() }) ?? null;
        // Off because of the riddle (not because `GIFTS_MAX` is the most there is): said why, under the button.
        capNote.hidden = !(riddleOn && n >= REQUEST_MAX);
        // A line above already says the most: the lead does not say it a second time (a guarded link's lead says more).
        lead.hidden = most() <= GIFTS_MAX && (countMsg.textContent !== '' || !capNote.hidden);
        // A guarded link that can no longer be one (a riddle or a time was switched on, or one row is left) gives way
        // to the answer that stood before it; why is said under the question.
        const whyNot = guardWhyNot();
        // Switched off for this page (`core/gate.ts`): the third answer is not there at all, and nothing of it is fetched.
        const offered = guardedLinks();
        if (draft.guarded && (!offered || whyNot !== null || n < 2)) draft.guarded = false;
        if (!draft.guarded) held = null;
        // One link for all is a choice about several gifts: one row is one gift with its one link.
        const one = (draft.oneLink || draft.guarded) && n >= 2;
        modeLabel.hidden = mode.hidden = n < 2;
        const now = modeNow();
        for (const m of MODES) {
            modeParts[m].setAttribute('aria-checked', String(m === now));
            modeParts[m].tabIndex = m === now ? 0 : -1;
            modeParts[m].disabled = working || (m === 'guard' && whyNot !== null) || (m !== 'guard' && only !== null);
        }
        modeParts.guard.hidden = !offered;
        const notSaid = only ?? whyNot;
        guardNot.hidden = !offered || n < 2 || notSaid === null;
        guardNot.textContent = notSaid ?? '';
        guardHost.hidden = !(draft.guarded && n >= 2);
        if (draft.guarded) loadGuard();
        panel?.sync({ working, gifts: n });
        // A guarded link says what it is in its own panel; the plain one, what it costs, right under the question.
        oneWarn.hidden = !one || draft.guarded;
        oneWarn.textContent = t(riddleOn ? 'people.one.lock' : 'people.one.warn');
        oneOpen.hidden = !one || riddleOn || draft.guarded;
        oneStatus.hidden = !one || !riddleOn || draft.riddleHide;
        // The answer a row opens with: its own, or the one all share (whatever that will be). Two rows with one answer
        // are two gifts behind it: someone who knows it can take them all.
        const opensWith = draft.people.map(p => normaliseAnswer(p.answer) || normaliseAnswer(shared));
        sameWarn.hidden = !(one && riddleOn && new Set(opensWith).size < opensWith.length);
        // The total is the sum of the rows, whatever they hold; while it is being typed its box is left to the giver.
        totalBlock.hidden = n < 2 || fixed();
        const s = sum();
        if (!typing) {
            total.value = s > 0n ? plain(s) : '';
            // The box is back to what the rows come to: what was said of the figure typed before goes with it.
            if (typedBad) totalSays();
        }
        randomBtn.textContent = t(draft.split === 'random' ? 'people.split.again' : 'people.split.random');
        for (const f of [total, evenBtn, randomBtn]) f.disabled = working;
        rowParts.forEach(({ name, amount, remove, answer, answerBox }, i) => {
            for (const f of [name, answer]) f.disabled = working;
            amount.disabled = working || fixed();
            if (amount.value !== draft.people[i]!.amount) amount.value = draft.people[i]!.amount;
            remove.disabled = working || n <= 1;
            amount.classList.toggle('input--bad', bad.has(i));
            // An answer of its own is for telling several gifts apart: one gift has the one answer, typed twice below.
            answerBox.hidden = !riddleOn || n < 2;
            answer.classList.toggle('input--bad', badAnswers.has(i) && (tried || touched.has(draft.people[i]!)));
        });
        // Create was pressed and a row is wrong: that row is brought into the box's view, once (not again while the
        // giver scrolls or types elsewhere). Only the box scrolls here: the page is the reason line's to move.
        const shownBad = [...bad, ...(riddleOn && n >= 2 ? [...badAnswers].filter(i => tried || touched.has(draft.people[i]!)) : [])];
        const first = tried && shownBad.length > 0 ? Math.min(...shownBad) : -1;
        if (first !== firstBadSeen) {
            firstBadSeen = first;
            const r = list.children[first] as HTMLElement | undefined;
            if (r !== undefined && list.classList.contains('people-rows--scroll')) {
                const at = r.offsetTop; // the box is the row's offset parent (it is positioned)
                if (at < list.scrollTop || at + r.offsetHeight > list.scrollTop + list.clientHeight) {
                    list.scrollTop = Math.max(0, at - 8);
                }
            }
        }
    }
    /** The count box, its steps, the line beside it and what is said under it. */
    function paintCount(n: number): void {
        const max = most();
        list.classList.toggle('people-rows--scroll', n > SCROLL_FROM);
        // While a smaller number waits for its answer, the box shows that number; while it is typed in, it is the giver's.
        if (pending !== null) count.value = String(pending);
        else if (!editing) count.value = String(n);
        count.classList.toggle('people-count--pending', pending !== null);
        count.disabled = working;
        const at = pending ?? n;
        dec.disabled = working || at <= COUNT_MIN;
        inc.disabled = working || at >= max;
        dropBtn.disabled = working;
        keepBtn.disabled = working;
        const s = sum();
        const lang = getLang();
        countSum.textContent =
            n < 2 ? '' : s === 0n || fixed() ? t('people.count.sum', { n }) : t(draft.split === 'even' ? 'people.count.sum.even' : draft.split === 'random' ? 'people.count.sum.random' : 'people.count.sum.typed', { n, total: formatXec(s, lang) });
        // Why the number is not what was typed, else (quietly) that the most there is has been reached. The most a
        // riddle allows is said under the rows already (`capNote`).
        const say = clampSaid !== '' ? clampSaid : !riddleOn && n >= max ? t('people.count.max', { max }) : '';
        // A live region: written only when what it says changes, so it is not read again on every repaint.
        if (countMsg.textContent !== say) countMsg.textContent = say;
        bigGo.hidden = !(clampSaid !== '' && over !== null && !draft.guarded && !draft.withToken && !draft.tokenOnly && guardedLinks() && bigGuarded() && guardWhyNot() === null);
        bigGo.disabled = working;
    }
    function setMode(m: Mode): void {
        if (working || modeNow() === m) return;
        if (m === 'guard') {
            if (!guardedLinks() || guardWhyNot() !== null) return;
            // Not remembered: the next gift starts from the choice between the two plain answers.
            draft.guarded = true;
        } else {
            draft.guarded = false;
            if (draft.oneLink !== (m === 'one')) {
                draft.oneLink = m === 'one';
                // Kept for the next gift: what was chosen last is where the switch starts.
                setOneLinkPref(draft.oneLink);
            }
        }
        paintState();
        opts.onChange();
    }

    // A total typed by hand is shared out evenly at once; one that cannot be is said so, and the rows stay.
    total.addEventListener('input', () => {
        const raw = total.value.trim();
        const sats = parseXec(raw);
        const n = draft.people.length;
        if (sats === null) totalSays(raw === '' ? tooLittle(n) : t('create.err.nan'), true);
        else if (!share(sats, 'even')) totalSays(tooLittle(n), true);
        else totalSays();
        // The box is the giver's while it is typed in: its text is not written over under the caret.
        typing = true;
        paintState();
        opts.onChange();
        typing = false;
    });
    // Left: the box says what the rows come to, in the page's own spelling, whatever was typed and could not be shared out.
    total.addEventListener('blur', () => {
        totalSays();
        paintState();
        opts.onChange();
    });
    for (const [btn, how] of [[evenBtn, 'even'], [randomBtn, 'random']] as const) {
        btn.addEventListener('click', () => {
            totalSays();
            if (!share(sum(), how)) totalSays(tooLittle(draft.people.length));
            paintState();
            opts.onChange();
        });
    }

    toggle.addEventListener('click', () => {
        draft.peopleOpen = !draft.peopleOpen;
        // Opened for the first time: two rows that share the amount already typed, which becomes the total.
        if (draft.peopleOpen && draft.people.length === 0) {
            draft.people.push({ name: '', amount: '', answer: '' }, { name: '', amount: '', answer: '' });
            draft.split = null;
            const first = parseXec(opts.firstAmount());
            // Too little for two gifts: it stays whole in the first row, and the second asks for its own.
            if (first !== null && first > 0n && !share(first, 'even')) draft.people[0]!.amount = plain(first);
        }
        body.hidden = !draft.peopleOpen;
        el.dataset.open = draft.peopleOpen ? 'yes' : 'no';
        toggle.setAttribute('aria-expanded', String(draft.peopleOpen));
        mark.textContent = draft.peopleOpen ? '−' : '+';
        totalSays();
        paintRows();
        opts.onChange();
        // The panel is brought into view by the capsule (`cap:show`): the focus moves without a scroll of its own.
        if (draft.peopleOpen) (list.querySelector('.people-name') as HTMLInputElement | null)?.focus({ preventScroll: true });
    });
    // ---- The count ----
    /** The number the box shows while the question about dropping rows waits; null when nothing is asked. */
    let pending: number | null = null;
    /** Why the number last asked for is not what was typed (clamped), said under the box until the count moves again. */
    let clampSaid = '';
    /** Something is being typed in the count box and not taken yet: the box is the giver's, not repainted. */
    let editing = false;
    /** Something typed in a row that would be lost with it: a name, an answer, or an amount typed by hand. */
    const typedIn = (p: Person): boolean => p.name.trim() !== '' || p.answer.trim() !== '' || (draft.split === null && !fixed() && p.amount.trim() !== '');
    /** Make it `target` rows (already within the limits): rows added or taken off at the end, nothing asked. */
    function setRows(target: number): void {
        const n = draft.people.length;
        if (target === n) return;
        // Still an untouched split: the same total is shared out again, the same way, over the rows there will be.
        // Once a row was typed by hand, new rows come empty and the total follows the rows.
        const was = sum();
        // Too many to list from now on: no name, answer or amount typed by hand is kept (the giver was asked first), and
        // the total is shared out, evenly unless it was by chance. Back to a list: a split by chance is drawn again.
        const how = box ? box.cross(n, target) : draft.split;
        // The rows on screen are the rows kept, one node each: only then are rows added or taken off one by one.
        const aligned = rowParts.length === n && list.childElementCount === n && Math.max(n, target) <= GIFTS_MAX;
        if (target > n) {
            const held = draft.peopleWas !== null ? plain(FLOOR_SATS) : '';
            for (let i = n; i < target; i++) draft.people.push({ name: '', amount: held, answer: '' });
            // Held at one amount: the new rows held nothing before, and will be empty when the rows are let go.
            if (draft.peopleWas !== null) draft.peopleWas = { amounts: [...draft.peopleWas.amounts, ...new Array<string>(target - n).fill('')], split: null };
        } else {
            draft.people.splice(target);
            if (draft.peopleWas !== null) draft.peopleWas = { amounts: draft.peopleWas.amounts.slice(0, target), split: null };
        }
        if (how !== null && !fixed() && !share(was, how)) draft.split = null;
        totalSays();
        // One node per row added or taken off; every row is drawn again only if the screen and the rows disagree.
        if (aligned) {
            if (target > n) for (let i = n; i < target; i++) list.append(row(draft.people[i]!, i));
            else {
                while (list.childElementCount > target) list.lastElementChild!.remove();
                rowParts.length = target;
            }
            // The box of rows stays where it is: nothing on the screen moves by itself when the count changes.
            paintState();
        } else paintRows();
        opts.onChange();
    }
    /** Ask for `target` rows: within the limits (said why when not), and asked first when typed rows would go. */
    function askRows(target: number, clampWhy = '', stay: HTMLButtonElement | null = null): void {
        if (working) return;
        held = null;
        // A step pressed while the question waits: the question is asked again about the new number, in place.
        if (stay === null || pending === null) closeAsk(false);
        clampSaid = clampWhy;
        const n = draft.people.length;
        const said = question(target);
        if (said !== null) {
            const opening = pending === null;
            pending = target;
            const k = n - target;
            // Each sentence on a line of its own: a list of names has no full stop to end it in every language.
            askText.replaceChildren(...said.map(x => h('span', { class: 'people-ask-line' }, x)));
            dropBtn.textContent = target > n ? box!.go(target) : k === 1 ? t('people.count.drop.one') : t('people.count.drop', { k });
            keepBtn.textContent = t('people.count.keep', { n });
            ask.hidden = false;
            paintState();
            // The safe choice has the focus when the question comes up: Enter or Space by habit keeps the rows. A step
            // pressed while it waits keeps the focus where it is (the question changes under it).
            if (opening) l1Ask = byL1;
            // Opened for the held number: the capsule brings it into view, the focus moves without a scroll of its own.
            if (byL1) {
                countBar.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
                keepBtn.focus({ preventScroll: true });
            } else if (opening || stay === null) keepBtn.focus();
            else if (stay.disabled) count.focus({ preventScroll: true });
            return;
        }
        if (pending !== null) closeAsk(false);
        setRows(target);
        // The box says the number there is now (it may differ from what was typed).
        count.value = String(draft.people.length);
        if (target === n) paintState();
    }
    /**
     * What to ask before the count goes down to `target`, read from the rows as they are now; null when nothing typed
     * would be lost. Names are listed; amounts or answers typed in the same rows are said too; and when the rows were
     * typed by hand (so the total follows them), the total that would be left.
     */
    function question(target: number): string[] | null {
        const n = draft.people.length;
        // Going above `GIFTS_MAX`: the rows are no longer listed, so whatever was typed in them goes (`BigBox.question`).
        const big = box?.question(n, target, typedIn);
        if (big !== undefined) return big;
        const lost = draft.people.slice(target).filter(typedIn);
        if (target >= n || lost.length === 0) return null;
        const k = n - target;
        const one = k === 1;
        const names = lost.map(p => p.name.trim()).filter(x => x !== '');
        const shown = names.length > 4 ? names.slice(0, 4).join(', ') + ', …' : names.join(', ');
        const otherTyped = lost.some(p => p.answer.trim() !== '' || (draft.split === null && !fixed() && p.amount.trim() !== ''));
        const parts = [
            names.length > 0
                ? t(one ? 'people.count.ask.names.one' : 'people.count.ask.names', { k, a: target + 1, b: n, names: shown })
                : t(one ? 'people.count.ask.typed.one' : 'people.count.ask.typed', { k, a: target + 1, b: n }),
        ];
        if (names.length > 0 && otherTyped) parts.push(t('people.count.ask.more'));
        if (draft.split === null && !fixed()) {
            const left = draft.people.slice(0, target).reduce((a, p) => a + (parseXec(p.amount.trim()) ?? 0n), 0n);
            parts.push(t('people.count.ask.total', { total: formatXec(left, getLang()) }));
        }
        return parts;
    }
    /** Put the question away; `refocus`: the caret goes back to the count box. */
    function closeAsk(refocus: boolean): void {
        if (pending === null && ask.hidden) return;
        pending = null;
        ask.hidden = true;
        count.value = String(draft.people.length);
        if (refocus) back();
    }
    /** What was typed in the count box, taken: empty is the number there was; out of the limits is brought into them. */
    function takeTyped(): void {
        editing = false;
        const raw = count.value.replace(/[^0-9]/g, '');
        // Typed while a question waits: the question goes, and what was typed is what counts.
        closeAsk(false);
        const n = draft.people.length;
        if (raw === '') {
            count.value = String(n);
            return;
        }
        const v = Number(raw);
        const max = most();
        over = v > max && !riddleOn ? v : null;
        // The same reason twice is said twice: the live line is emptied first.
        if (v > max || v < COUNT_MIN) {
            clampSaid = '';
            countMsg.textContent = '';
        }
        if (v > max) return askRows(max, t(riddleOn ? 'people.count.clamp.riddle' : 'people.count.clamp.max', { max }));
        if (v < COUNT_MIN) return askRows(COUNT_MIN, t('people.count.clamp.min', { min: COUNT_MIN }));
        if (v === n) {
            count.value = String(n);
            return;
        }
        askRows(v);
    }
    // Only digits go in; the number is taken when the box is left, or with Enter (which would otherwise send the form).
    count.addEventListener('input', () => {
        editing = true;
        const d = count.value.replace(/[^0-9]/g, '');
        if (d !== count.value) count.value = d;
    });
    // Taken once: a change that comes after Enter (the box loses the focus to the question) finds it already taken. A
    // value put in without any typing (autofill) is still taken, as it differs from the number the box stands for.
    count.addEventListener('change', () => {
        if (editing || count.value !== String(pending ?? draft.people.length)) takeTyped();
    });
    // Left with nothing new in it (no change): the box shows the rows there are again.
    count.addEventListener('blur', () => {
        if (editing) takeTyped();
    });
    count.addEventListener('keydown', e => {
        // Escape with a question waiting keeps the rows, from the box as from the question.
        if (e.key === 'Escape' && pending !== null) {
            e.preventDefault();
            editing = false;
            keepBtn.click();
            return;
        }
        if (e.key !== 'Enter') return;
        e.preventDefault();
        takeTyped();
    });
    /** Say the count there is now, once, after a step (not when a question was asked instead). */
    const sayCount = (): void => {
        if (pending !== null) return;
        countSaid.textContent = t('people.count.sum', { n: draft.people.length });
    };
    dec.addEventListener('click', () => {
        const n = pending ?? draft.people.length;
        if (working || n <= COUNT_MIN) return;
        // Asked about going above `GIFTS_MAX`: a step either way keeps the rows there are, nothing lost.
        if (n > draft.people.length) return keepBtn.click();
        askRows(n - 1, '', pending !== null ? dec : null);
        sayCount();
    });
    inc.addEventListener('click', () => {
        const n = draft.people.length;
        if (working) return;
        // A question waits: one more than the number asked about, and back at the rows there are, nothing is dropped.
        if (pending !== null) {
            if (pending + 1 >= n) {
                closeAsk(false);
                clampSaid = '';
                paintState();
            } else askRows(pending + 1, '', inc);
            return;
        }
        if (n >= most()) return;
        askRows(n + 1);
        sayCount();
    });
    dropBtn.addEventListener('click', () => {
        if (working || pending === null) return;
        // Something typed in the rows since the question was put (a name in a row that would go): asked again, as it now is.
        const now = question(pending);
        if (now !== null && now.join('') !== askText.textContent) {
            askRows(pending, clampSaid);
            return;
        }
        const target = pending;
        pending = null;
        ask.hidden = true;
        setRows(target);
        count.value = String(draft.people.length);
        // The question's buttons are gone: the focus goes back, without scrolling.
        back();
    });
    keepBtn.addEventListener('click', () => {
        closeAsk(true);
        clampSaid = '';
        paintState();
    });
    ask.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        keepBtn.click();
    });
    paintRows();

    return {
        el,
        active: () => draft.peopleOpen && draft.people.length > 0,
        rows: () => draft.people,
        focusLast() {
            // Pressed by the giver (the reason under the riddle's button): the box of rows goes to its end, and the capsule
            // brings the row into view (`cap:show`); the focus moves without a scroll of its own.
            list.scrollTop = list.scrollHeight;
            const last = rowParts[rowParts.length - 1]?.name;
            last?.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
            last?.focus({ preventScroll: true });
        },
        one: () => draft.peopleOpen && (draft.oneLink || draft.guarded) && draft.people.length >= 2,
        guarded: () => guardedLinks() && draft.peopleOpen && draft.guarded && draft.people.length >= 2,
        guardState() {
            if (!(guardedLinks() && draft.peopleOpen && draft.guarded && draft.people.length >= 2)) return null;
            // Not here yet (or it could not be fetched): nothing is made until the choices can be read.
            return panel !== null ? panel.state() : { why: t(kitFailed ? 'pkg.neterr' : 'pkg.loading'), field: null };
        },
        guardSoon: () => panel?.soon ?? null,
        guardKit: () => kit,
        guardWhyNot,
        feeSlot,
        chooseGuard: toGuard,
        stop() {
            gone = true;
            panel?.stop();
        },
        open() {
            if (!draft.peopleOpen) toggle.click();
        },
        clear() {
            draft.people.length = 0;
            draft.oneLink = oneLinkPref();
            // The choices go with the table, and the panel that showed them is built again when asked for.
            resetGuard();
            panel?.stop();
            panel = null;
            kitFailed = false;
            clampSaid = '';
            over = null;
            guardHost.replaceChildren(h('p', { class: 'note' }, t('pkg.loading')));
            draft.split = null;
            draft.peopleWas = null;
            totalSays();
            if (draft.peopleOpen) toggle.click();
            else paintRows();
        },
        redraw: () => paintRows(),
        fix(amount) {
            if ((amount !== null) === fixed() || draft.people.length === 0) return;
            if (amount !== null) {
                draft.peopleWas = { amounts: draft.people.map(p => p.amount), split: draft.split };
                for (const p of draft.people) p.amount = amount;
                draft.split = null;
            } else {
                // Each row gets back what it held before; a row added since comes back empty. No amount is made up here.
                const was = draft.peopleWas!;
                draft.peopleWas = null;
                draft.people.forEach((p, i) => (p.amount = was.amounts[i] ?? ''));
                draft.split = was.split;
            }
            totalSays();
        },
        big: () => draft.peopleOpen && isBig(),
        field: (what, i = 0) => (what === 'total' ? (totalBlock.hidden ? (rowParts[0]?.amount ?? null) : total) : (rowParts[i]?.[what] ?? null)),
        sync(o) {
            riddleOn = o.riddleOn;
            timedOn = o.timedOn === true;
            working = o.working;
            tried = o.tried === true;
            shared = o.shared ?? '';
            toggle.disabled = working;
            paintState(o.badAmounts, o.badAnswers);
        },
    };
}
