import { FLOOR_SATS, GIFTS_MAX, REQUEST_MAX, cryptoRandom, paymentSizes, formatXec, normaliseAnswer, parseXec, splitEven, splitRandom } from '../core';
import { getLang, t } from '../i18n';
import { h } from './dom';
import { draft } from './draft';
import { oneLinkPref, setOneLinkPref } from './prefs';
import { NAME_MAX } from './kept';

/**
 * "Several people": a table of who gets how much, in place of the one amount on the create step.
 *
 * Closed, the create step is as it always was. Opened, each row is one gift: a name (the giver's own word for it,
 * optional), an amount, and, when the gifts are locked with a riddle, an answer of its own (optional: a row
 * without one opens with the answer all share). Above the rows stand a switch (a link each, or one link for all)
 * and the total, which is always the sum of the rows and can be shared out over them, evenly or by chance.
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
    /** One link for all is chosen, and there are rows enough for it to mean something. */
    one(): boolean;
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
    /** A row's amount or answer box, or (no row named) the box of the total: where a reason under Create points. */
    field(what: 'amount' | 'answer' | 'total', i?: number): HTMLElement | null;
    /** Repaint for what changed outside: the riddle switched on or off, the form busy, a row's amount found wrong. */
    /** `tried`: Create was pressed, so a row that lacks its answer is marked whether or not it was touched. */
    sync(o: { riddleOn: boolean; working: boolean; badAmounts: ReadonlySet<number>; badAnswers: ReadonlySet<number>; tried?: boolean; shared?: string }): void;
}

/** An amount as the page writes it into a box: plain digits, which read one way only. */
const plain = (sats: bigint): string => String(sats / 100n) + (sats % 100n === 0n ? '' : '.' + String(sats % 100n).padStart(2, '0'));

export function peopleBlock(opts: { firstAmount: () => string; onChange: () => void }): PeopleBlock {
    let riddleOn = false;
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
    const add = h('button', { type: 'button', class: 'btn btn-secondary btn-small people-add' }, t('people.add'));

    // ---- A link each, or one link for all: a switch of two parts ----
    const part = (one: boolean): HTMLButtonElement =>
        h(
            'button',
            {
                type: 'button',
                class: 'seg-part',
                role: 'radio',
                'data-mode': one ? 'one' : 'each',
                'aria-checked': 'false',
                onclick: () => setOne(one),
                onkeydown: (e: KeyboardEvent) => {
                    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) return;
                    e.preventDefault();
                    setOne(!one);
                    (one ? eachBtn : oneBtn).focus();
                },
            },
            t(one ? 'people.one' : 'people.each'),
        );
    const eachBtn = part(false);
    const oneBtn = part(true);
    const mode = h('div', { class: 'seg people-mode', role: 'radiogroup', 'aria-label': t('people.mode') }, eachBtn, oneBtn);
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

    // How many rows there may be: up to 45 gifts, and nine with a riddle (said under the button when that is why it is off).
    const lead = h('p', { class: 'note people-lead' }, t('people.lead', { max: GIFTS_MAX }));
    const capNote = h('p', { class: 'note people-cap-note', hidden: true }, t('people.riddle.max', { max: REQUEST_MAX }));
    // More than nine: funded in several payments of up to nine, said as soon as it is so.
    const paysNote = h('p', { class: 'note people-pays', hidden: true });
    const body = h('div', { class: 'people-body', hidden: !draft.peopleOpen }, mode, oneWarn, totalBlock, lead, list, add, capNote, paysNote, oneOpen, oneStatus, sameWarn);
    /** The most rows: nine with a riddle, else 45. */
    const most = (): number => (riddleOn ? REQUEST_MAX : GIFTS_MAX);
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
        rowParts = [];
        list.replaceChildren(...draft.people.map(row));
        paintState();
    }
    function paintState(bad: ReadonlySet<number> = new Set(), badAnswers: ReadonlySet<number> = new Set()): void {
        const n = draft.people.length;
        add.disabled = working || n >= most();
        lead.textContent = t('people.lead', { max: most() });
        // Off because of the riddle (not because 45 is the most there is): said why, under the button.
        capNote.hidden = !(riddleOn && n >= REQUEST_MAX);
        const k = paymentSizes(n).length;
        paysNote.hidden = k < 2;
        if (k >= 2) paysNote.textContent = t('people.pays', { n, k });
        // One link for all is a choice about several gifts: one row is one gift with its one link.
        const one = draft.oneLink && n >= 2;
        mode.hidden = n < 2;
        for (const [b, on] of [[eachBtn, !draft.oneLink], [oneBtn, draft.oneLink]] as const) {
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
            b.disabled = working;
        }
        oneWarn.hidden = !one;
        oneWarn.textContent = t(riddleOn ? 'people.one.lock' : 'people.one.warn');
        oneOpen.hidden = !one || riddleOn;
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
    }
    function setOne(one: boolean): void {
        if (working || draft.oneLink === one) return;
        draft.oneLink = one;
        // Kept for the next gift: what was chosen last is where the switch starts.
        setOneLinkPref(one);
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
        if (draft.peopleOpen) (list.querySelector('.people-name') as HTMLInputElement | null)?.focus();
    });
    add.addEventListener('click', () => {
        if (draft.people.length >= most()) return;
        // Still an untouched split: the same total is shared out again, the same way, with the new row in it.
        // Once a row was typed by hand, a new row comes empty and the total follows the rows.
        const was = sum();
        const how = draft.split;
        const held = draft.peopleWas !== null ? plain(FLOOR_SATS) : '';
        draft.people.push({ name: '', amount: held, answer: '' });
        // Held at one amount: the new row held nothing before, and will be empty when the rows are let go.
        if (draft.peopleWas !== null) draft.peopleWas = { amounts: [...draft.peopleWas.amounts, ''], split: null };
        else if (how !== null && !share(was, how)) draft.split = null;
        totalSays();
        paintRows();
        opts.onChange();
        (list.lastElementChild?.querySelector('.people-name') as HTMLInputElement | null)?.focus();
    });
    paintRows();

    return {
        el,
        active: () => draft.peopleOpen && draft.people.length > 0,
        rows: () => draft.people,
        focusLast() {
            rowParts[rowParts.length - 1]?.name.focus();
        },
        one: () => draft.peopleOpen && draft.oneLink && draft.people.length >= 2,
        open() {
            if (!draft.peopleOpen) toggle.click();
        },
        clear() {
            draft.people.length = 0;
            draft.oneLink = oneLinkPref();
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
        field: (what, i = 0) => (what === 'total' ? (totalBlock.hidden ? (rowParts[0]?.amount ?? null) : total) : (rowParts[i]?.[what] ?? null)),
        sync(o) {
            riddleOn = o.riddleOn;
            working = o.working;
            tried = o.tried === true;
            shared = o.shared ?? '';
            toggle.disabled = working;
            paintState(o.badAmounts, o.badAnswers);
        },
    };
}
