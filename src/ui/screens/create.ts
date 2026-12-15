import { applyTheme } from '../theme';
import type { WrapperDef } from '../../stage';
import type { Recipe, RecipeFace } from '../../core';
import { coversFee, oneLinkPref, setCoversFee, setShowAmountPref, showAmountPref } from '../prefs';
import { CAP_SATS, CONFIRM_SATS, DEFAULT_WRAPPER, FIRST_WRAPPER, FLOOR_SATS, GIFTS_MAX, REQUEST_MAX, RIDDLE_MAX_BYTES, WISH_MAX_BYTES, cryptoRandom, deriveKey, placeOf, encodeLink, formatRecipe, formatXec, newSecret, parseRecipe, shuffled, takeFeeEstimate, normaliseAnswer, parseXec, riddleBytes, riddleRoot, whyNotXec, wishBytes } from '../../core';
import { need, sceneIfHere } from '../../wrappers/scenes';
import { offerOf, inLang, storyOf } from '../../wrappers/meta';
import { bookMark, closeStory, watchStory } from '../storyEntry';
import { nextPick } from '../../wrappers/picks';
import { thumbUrl } from '../../wrappers/artUrl';
import { SHELF as WRAPPERS, shelfById, shelfLook, type ShelfDef } from '../../wrappers/shelf';
import { ACCENTS, COLOURWAYS, accentFor, colourwaysOf, dressed } from '../../wrappers/looks';
import { plate } from '../plate';
import { stageCard, prefersReducedMotion, type StageCard } from '../stageCard';
import { h } from '../dom';
import type { Dispose } from '../dom';
import type { Ctx } from '../ctx';
import { getLang, t } from '../../i18n';
import { setBatch, setMade } from '../session';
import type { BatchGift, MadeBatch } from '../session';
import { peopleBlock } from '../people';
import { keepableName } from '../kept';
import { layout, label, fold } from '../layout';
import { loadLooks, removeLook, saveLook } from '../looks';
import { cue, score } from '../sound';
import { figureWidth } from '../amount';
import { holdButton } from '../hold';
import { track } from '../busy';
import { guardedLinks, timedGifts } from '../../core';
import { aroundLine, blocksLine, fmtWhen } from '../timed';
import type { TimedPanel } from '../timedPanel';

import { draft, chooseWrapper, chosenWrapper, resetGuard } from '../draft';
export { chooseWrapper, chosenWrapper };

/**
 * The giver's own choice to be asked before creating, for this visit. Kept in
 * memory only: nothing but the language is ever written to storage.
 */
let wantConfirm = false;

/** For tests. */
export function resetCreate(): void {
    wantConfirm = false;
    draft.amount = '';
    draft.tokenOnly = false;
    draft.amountWas = null;
    draft.coverFee = false;
    draft.withToken = false;
    draft.wish = '';
    draft.wrapper = '';
    draft.recipe = '';
    draft.riddleOn = false;
    draft.riddleHide = false;
    draft.showAmount = showAmountPref();
    draft.question = '';
    draft.answer = '';
    draft.people = [];
    draft.peopleOpen = false;
    draft.oneLink = oneLinkPref();
    resetGuard();
    draft.split = null;
    draft.peopleWas = null;
    draft.timedOn = false;
    draft.when = '';
    draft.riddleWaits = false;
    draft.optOrder = [];
}

/** Amounts people like to give, in sats: 88, 888, 8,888 and 88,888 XEC. */
const QUICK = [8_800n, 88_800n, 888_800n, 8_888_800n] as const;

/** The faces a giver may set the headings and figures in, in the order the chips stand. */
const FACES: readonly RecipeFace[] = ['grotesk', 'tech', 'mono', 'serif', 'poster', 'slab'];
/** Two colours a glance cannot tell apart (distance in sRGB, of 442): a shared accent this near the wrapper's own is not offered twice. */
const NEAR = 40;
/** A read-back of more gifts than this shows this many rows first, then `READBACK_STEP` more at each press. */
export const READBACK_FIRST = 10;
const READBACK_STEP = 25;
function near(a: string, b: string): boolean {
    const ch = (c: string, i: number): number => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
    return Math.hypot(ch(a, 0) - ch(b, 0), ch(a, 1) - ch(b, 1), ch(a, 2) - ch(b, 2)) < NEAR;
}

/** How soon after a choice a scene that arrives late still slides in as the choice did, in ms. */
const LATE_SLIDE_MS = 150;

/**
 * Screen A, a showroom: the stage is the picker (swipe it, or use the names
 * under it), the amount is typed straight into the monumental figure, then
 * the wish. One form; no key exists until Create is pressed — and, from
 * 1,000,000 XEC or whenever the giver asks for it, until the hold is completed.
 */
/** A wrapper's name in the page's language, or nothing when there is no such wrapper. */
const nameOf = (def: { readonly name: Readonly<Record<'vi' | 'en', string>> } | undefined): string => (def ? inLang(def.name, getLang()) : '');

export function mountCreate(root: HTMLElement, ctx: Ctx): Dispose {
    const lang = getLang();
    if (!draft.wrapper || !WRAPPERS.some(w => w.id === draft.wrapper)) {
        draft.wrapper = WRAPPERS.some(w => w.id === FIRST_WRAPPER) ? FIRST_WRAPPER : (WRAPPERS[0]?.id ?? DEFAULT_WRAPPER);
        draft.recipe = '';
    }

    // ---- Amount: the giant figure is the input ----
    const amount = h('input', {
        id: 'f-amount',
        class: 'giant',
        type: 'text',
        inputmode: 'decimal',
        autocomplete: 'off',
        enterkeyhint: 'next',
        placeholder: t('create.amount.placeholder'),
        'aria-describedby': 'f-amount-msg',
    });
    amount.value = draft.amount;
    const amountMsg = h('p', { id: 'f-amount-msg', class: 'field-msg', role: 'status', 'aria-live': 'polite' });
    const amountField = h('div', { class: 'field field--giant' }, h('div', { class: 'giant-head' }, h('label', { class: 'label', for: 'f-amount' }, t('create.amount.label'))), amount);
    const chips = h(
        'div',
        { class: 'chips', role: 'group', 'aria-label': t('create.chips.label') },
        ...QUICK.map(sats =>
            h(
                'button',
                {
                    type: 'button',
                    class: 'chip',
                    // Pressed while the amount is this chip's figure (set in `validate`): a screen reader hears that the
                    // press worked, and the focus stays on the chip. No focus goes to the field, so no keyboard comes up.
                    'aria-pressed': 'false',
                    'data-sats': String(sats),
                    onclick: () => {
                        // Plain digits: a typed `8.888` would be ambiguous, the figure itself is not.
                        amount.value = String(sats / 100n);
                        draft.amount = amount.value;
                        validate();
                    },
                },
                formatXec(sats, lang),
            ),
        ),
    );
    // A gift that is a token: the package holds only the least XEC, which pays the recipient's way home.
    // A switch: on, it puts that least amount in the box and remembers what stood there; off, it puts that back.
    const tokenOnlyOff = (): void => {
        if (draft.tokenOnly && draft.amountWas !== null) amount.value = draft.amount = draft.amountWas;
        draft.tokenOnly = false;
    };
    const tokenOnlyBtn = h(
        'button',
        {
            type: 'button',
            class: 'chip chip--token',
            'aria-pressed': 'false',
            onclick: () => {
                if (draft.tokenOnly) tokenOnlyOff();
                else {
                    draft.amountWas = amount.value;
                    amount.value = String(FLOOR_SATS / 100n);
                    draft.amount = amount.value;
                    draft.tokenOnly = true;
                }
                validate();
            },
        },
        t('create.tokenonly'),
    );
    // Several people: a table of who gets how much, in place of the one amount. Closed, nothing here changes.
    // Opened, its rows share the amount already typed (the one that stood before "token only" took the box, if it did).
    const people = peopleBlock({ firstAmount: () => (draft.tokenOnly && draft.amountWas !== null ? draft.amountWas : amount.value).trim(), onChange: () => validate() });
    // The network fee, said before the gift exists: what the recipient will get, and a way for the giver to pay it.
    // A gift that will also carry a token costs more to take home, and so does a gift that waits for a time (its lock
    // goes with every coin taken out): the giver says so here, so the figures are right.
    const fee = (): bigint => takeFeeEstimate(draft.withToken, draft.timedOn);
    const tokBox = h('input', { id: 'f-withtoken', class: 'check-box', type: 'checkbox' });
    tokBox.checked = draft.withToken;
    // The box holds the choice out of sight; the token panel being open is what shows it, with this sentence in it.
    tokBox.hidden = true;
    const tokRow = h('p', { class: 'note opt-token-say' }, tokBox, t('create.fee.token'));
    tokBox.addEventListener('change', () => {
        draft.withToken = tokBox.checked;
        validate();
    });
    const feeNote = h('p', { class: 'note fee-note', hidden: true, role: 'status', 'aria-live': 'polite' });
    const feeBox = h('input', { id: 'f-fee', class: 'check-box', type: 'checkbox' });
    feeBox.checked = draft.coverFee;
    const feeLabel = h('span', null, '');
    const feeRow = h('label', { class: 'check check--fee', for: 'f-fee', hidden: true }, feeBox, feeLabel);
    feeBox.addEventListener('change', () => {
        draft.coverFee = feeBox.checked;
        // The choice is the giver's standing one: the next gift starts with it.
        setCoversFee(feeBox.checked);
        validate();
    });
    /** What the giver funds: the gift, plus the recipient's fee when the giver pays it. */
    const funded = (sats: bigint): bigint => (draft.coverFee && !draft.tokenOnly ? sats + fee() : sats);
    // Where the token comes from is said in the panel itself. (The "token only" note says it too, so this one steps aside for it.)
    const tokenNext = h('p', { class: 'note' }, t('create.token.next'));
    const tokenOnlyNote = h('p', { class: 'note', hidden: true }, t('create.tokenonly.note', { min: formatXec(FLOOR_SATS, lang) }));

    // ---- Wish ----
    const wish = h('textarea', { id: 'f-wish', class: 'input textarea textarea--wish', rows: 3, spellcheck: 'false', 'aria-describedby': 'f-wish-count' });
    wish.value = draft.wish;
    const wishCount = h('p', { id: 'f-wish-count', class: 'field-msg', 'aria-live': 'polite' });
    const meterFill = h('span', { class: 'meter-fill' });
    // The length of the note as a line that fills; words only when it is nearly or too long.
    const meter = h('div', { class: 'meter', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(WISH_MAX_BYTES), 'aria-label': t('create.wish.label') }, meterFill);

    // ---- The riddle lock (optional): a question in the link, an answer nowhere ----
    const riddleBox = h('input', { id: 'f-riddle', class: 'check-box', type: 'checkbox' });
    riddleBox.checked = draft.riddleOn;
    const question = h('input', { id: 'f-riddle-q', class: 'input', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: t('create.riddle.q.placeholder'), 'aria-describedby': 'f-riddle-msg' });
    question.value = draft.question;
    const answer = h('input', { id: 'f-riddle-a', class: 'input', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-describedby': 'f-riddle-hint' });
    answer.value = draft.answer;
    // Typed twice: a slip here would lock the gift for everyone, the giver included.
    const answer2 = h('input', { id: 'f-riddle-a2', class: 'input', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-describedby': 'f-riddle-a2-msg' });
    const answer2Msg = h('p', { id: 'f-riddle-a2-msg', class: 'field-msg', 'aria-live': 'polite' });
    const riddleMsg = h('p', { id: 'f-riddle-msg', class: 'field-msg', 'aria-live': 'polite' });
    /** Said, never enforced: an answer of a few digits, or a very short one, is the easiest kind to guess. */
    const answerWeak = h('p', { id: 'f-riddle-weak', class: 'field-msg field-msg--bad', 'aria-live': 'polite', hidden: true }, t('create.riddle.a.weak'));
    const isWeakAnswer = (raw: string): boolean => {
        const a = normaliseAnswer(raw).replace(/\s+/g, '');
        if (a === '') return false;
        return [...a].length <= 3 || (/^\d+$/.test(a) && a.length <= 8);
    };
    /**
     * Said, never enforced: the wish and the question ride in the link in plain sight, so an answer written into either
     * opens the gift for anyone who has the link. Very short answers are left to the notice above: they are in every text.
     */
    const answerShown = h('p', { id: 'f-riddle-shown', class: 'warning', 'aria-live': 'polite', hidden: true }, t('create.riddle.a.shown'));
    const isShownAnswer = (raw: string, ...texts: string[]): boolean => {
        const a = normaliseAnswer(raw);
        return [...a.replace(/\s+/g, '')].length >= 3 && texts.some(x => normaliseAnswer(x).includes(a));
    };
    // The link of a locked gift names the gift's address, so that the page can say "still here" or "already taken"
    // before anyone answers. The giver may leave that out: then nothing is known until the right answer.
    const hideBox = h('input', { id: 'f-riddle-hide', class: 'check-box', type: 'checkbox' });
    hideBox.checked = draft.riddleHide;
    hideBox.addEventListener('change', () => {
        draft.riddleHide = hideBox.checked;
        // The table says what a shared link will show: it follows this switch.
        validate();
    });
    const hideRow = h('label', { class: 'check check--riddle', for: 'f-riddle-hide' }, hideBox, h('span', null, h('span', null, t('create.riddle.hide')), h('span', { class: 'check-why' }, ' ' + t('create.riddle.hide.why'))));
    // ---- "Show the amount before opening": the link says what the gift holds, to everyone who sees it ----
    const showBox = h('input', { id: 'f-show', class: 'check-box', type: 'checkbox', role: 'switch' });
    const showWhy = h('span', { class: 'check-why' });
    const showRow = h('label', { class: 'check check--confirm check--show', for: 'f-show', hidden: true }, showBox, h('span', null, h('span', null, t('create.show.label')), showWhy));
    showBox.addEventListener('change', () => {
        if (showBox.disabled) return;
        draft.showAmount = showBox.checked;
        // Remembered for the next gift, as the fee and the one-link choice are.
        setShowAmountPref(showBox.checked);
        validate();
    });
    /** Something to hold back: a riddle, a time, or several gifts on one link. Without one the first screen is the open screen. */
    // A guarded link holds nothing back by itself (the guard says what is left): the switch is not offered with it.
    const showOffered = (): boolean => draft.riddleOn || draft.timedOn || (people.one() && !people.guarded());
    /** A riddle whose status is hidden names no address, so there is nothing the page could read the amount from. */
    const showBlocked = (): boolean => draft.riddleOn && draft.riddleHide;
    /** What the link will carry: the switch, where it stands and is not blocked. */
    const showsAmount = (): boolean => draft.showAmount && showOffered() && !showBlocked();
    // For several gifts the answer typed here is the one all share: a row may have its own instead.
    const answerLabel = h('label', { class: 'label', for: 'f-riddle-a' }, t('create.riddle.a.label'));
    const answer2Label = h('label', { class: 'label', for: 'f-riddle-a2' }, t('create.riddle.a2.label'));
    const riddleFields = h(
        'div',
        { class: 'riddle-fields' },
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'f-riddle-q' }, t('create.riddle.q.label')), question, riddleMsg),
        h('div', { class: 'field' }, answerLabel, answer, h('p', { id: 'f-riddle-hint', class: 'field-msg' }, t('create.riddle.a.hint')), answerWeak, answerShown),
        h('div', { class: 'field' }, answer2Label, answer2, answer2Msg),
        hideRow,
        // Two honest limits, said before the gift exists.
        h('p', { class: 'warning' }, t('create.riddle.limit')),
        h('p', { class: 'warning danger' }, t('create.riddle.forget')),
    );
    riddleFields.hidden = !draft.riddleOn;
    /** More rows than a riddle may have: the riddle is refused, with the reason and the rows to remove. */
    const tooManyForRiddle = (): number => (people.active() ? Math.max(0, people.rows().length - REQUEST_MAX) : 0);
    const riddleCap = h('p', { class: 'field-msg field-msg--bad riddle-cap', role: 'alert', hidden: true });
    riddleBox.addEventListener('change', () => {
        if (riddleBox.checked && tooManyForRiddle() > 0) {
            riddleBox.checked = false;
            riddleCap.textContent = t('people.riddle.remove', { max: REQUEST_MAX, k: tooManyForRiddle() });
            riddleCap.hidden = false;
            people.focusLast();
            return;
        }
        riddleCap.hidden = true;
        draft.riddleOn = riddleBox.checked;
        riddleFields.hidden = !draft.riddleOn;
        validate();
    });
    question.addEventListener('input', () => {
        draft.question = question.value;
        validate();
    });
    answer.addEventListener('input', () => {
        draft.answer = answer.value;
        validate();
    });
    answer2.addEventListener('input', () => validate());

    // ---- Options: three quiet buttons under the note. Each opens a panel of its own, with a way to cancel it ----
    // A closed option is one button in a row with the others; an open one is its panel, above the buttons that are
    // left. Cancelling empties what was typed there and puts the button back. The boxes that hold each choice
    // (`f-riddle`, `f-withtoken`) stay in the page, out of sight: a panel being open is what says it.
    riddleBox.hidden = true;
    const optPanel = (id: string, title: string, onCancel: () => void, ...content: (Node | null)[]): HTMLElement =>
        h(
            'section',
            { class: 'opt-panel', 'data-opt': id, hidden: true, 'aria-label': title },
            h('div', { class: 'opt-head' }, h('p', { class: 'opt-title' }, title), h('button', { type: 'button', class: 'btn btn-quiet btn-small opt-cancel', onclick: onCancel }, t('create.opt.cancel'))),
            ...content,
        );
    const optButton = (id: string, label: string, onOpen: () => void): HTMLButtonElement =>
        h('button', { type: 'button', class: 'opt-btn', 'data-opt': id, onclick: onOpen }, h('span', { class: 'opt-plus', 'aria-hidden': 'true' }, '+'), h('span', null, label));
    const reveal = (panel: HTMLElement, focus?: HTMLElement | null): void => {
        validate();
        panel.dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
        // The capsule brings the panel into view itself: the focus moves without a scroll of its own.
        focus?.focus({ preventScroll: true });
    };
    const peoplePanel = optPanel('people', t('people.title'), () => {
        people.clear();
        validate();
        peopleBtn.focus();
    }, people.el, riddleCap);
    const tokenOnlyRow = h('div', { class: 'opt-row' }, tokenOnlyBtn);
    const tokenPanel = optPanel(
        'token',
        t('create.opt.token'),
        () => {
            draft.withToken = false;
            tokenOnlyOff();
            tokBox.checked = false;
            validate();
            tokenBtn.focus();
        },
        tokRow,
        tokenOnlyRow,
        tokenNext,
        tokenOnlyNote,
    );
    const riddlePanel = optPanel(
        'riddle',
        t('create.riddle.toggle'),
        () => {
            for (const f of [question, answer, answer2]) f.value = '';
            draft.question = '';
            draft.answer = '';
            for (const row of draft.people) row.answer = '';
            people.redraw();
            draft.riddleHide = false;
            // The switch is not cleared here: a time or several people on one link may still offer it (`validate`
            // clears it once nothing does).
            hideBox.checked = false;
            if (riddleBox.checked) riddleBox.click();
            validate();
            riddleBtn.focus();
        },
        riddleBox,
        h('p', { class: 'note' }, t('create.riddle.why')),
        riddleFields,
    );
    // ---- Open at a set time: the panel's own logic is a piece only a giver fetches (`timedPanel.ts`) ----
    let timed: TimedPanel | null = null;
    const timedHost = h('div', { class: 'timed-host' }, h('p', { class: 'note' }, t('create.timed.checking')));
    const loadTimed = (): void => {
        if (timed !== null) return;
        void import('../timedPanel').then(
            m => {
                if (disposed || timed !== null || !draft.timedOn) return;
                timed = m.timedPanel({ chain: ctx.chain, value: draft.when, riddleWaits: draft.riddleWaits, onValue: v => (draft.when = v), onRiddleWaits: w => (draft.riddleWaits = w), onChange: () => validate() });
                timedHost.replaceChildren(timed.el);
                validate();
            },
            () => {
                if (!disposed) timedHost.replaceChildren(h('p', { class: 'warning' }, t('pkg.neterr')));
            },
        );
    };
    const timedOff = (): void => {
        draft.timedOn = false;
        draft.when = '';
        draft.riddleWaits = false;
        timed?.stop();
        timed = null;
        timedHost.replaceChildren(h('p', { class: 'note' }, t('create.timed.checking')));
    };
    const timedPanelEl = optPanel(
        'timed',
        t('create.timed.toggle'),
        () => {
            timedOff();
            validate();
            timedBtn.focus();
        },
        timedHost,
    );
    const timedBtn = optButton('timed', t('create.timed.toggle'), () => {
        draft.timedOn = true;
        loadTimed();
        // The fee to take a timed gift home is a little higher: the figures beside the amount follow at once.
        validate();
        reveal(timedPanelEl, timedPanelEl.querySelector<HTMLElement>('.opt-cancel'));
    });
    // On a row of its own, under the other three.
    timedBtn.classList.add('opt-btn--row');
    // Not offered at all while timed gifts are switched off (`core/gate.ts`).
    const timedOffered = timedGifts();
    if (!timedOffered) draft.timedOn = false;
    /** The lock time of what this step makes, held against the limits at this very moment: none for a gift with no time, null while a time is still missing. */
    const lockTime = (): number | undefined | null => (!draft.timedOn ? undefined : (timed?.state().opensAt ?? null));
    const peopleBtn = optButton('people', t('people.title'), () => {
        people.open();
        reveal(peoplePanel);
    });
    const tokenBtn = optButton('token', t('create.opt.token'), () => {
        draft.withToken = true;
        tokBox.checked = true;
        reveal(tokenPanel, tokenPanel.querySelector<HTMLElement>('.opt-cancel'));
    });
    const riddleBtn = optButton('riddle', t('create.riddle.toggle'), () => {
        if (!riddleBox.checked) riddleBox.click();
        // Refused (more than nine rows): the reason stands under the buttons and the caret is in the rows.
        if (!riddleBox.checked) return;
        reveal(riddlePanel, question);
    });
    const amountBeat = h('div', { class: 'beat' }, amountField, chips, amountMsg, feeNote, feeRow);
    // A guarded link is chosen: the two options it is not used with are greyed, and why is said right under them, on a
    // row of its own as the last button is.
    const optNot = h('p', { id: 'f-opt-not', class: 'note opt-btn--row', hidden: true }, t('create.opt.guard'));
    // Above `GIFTS_MAX` gifts the token is greyed too, for a reason of its own: said in a line the giver's piece adds here (`bigToken`).
    const optButtons = h('div', { class: 'opt-btns', role: 'group', 'aria-label': t('create.opt.label') }, peopleBtn, tokenBtn, riddleBtn, timedOffered ? timedBtn : null, optNot);
    // Several people's panel is not among them: open, it stands at the top of the step, in place of the one amount.
    const options = h('div', { class: 'beat opts' }, tokenPanel, riddlePanel, timedOffered ? timedPanelEl : null, optButtons);
    const OPTS = timedOffered ? (['people', 'token', 'riddle', 'timed'] as const) : (['people', 'token', 'riddle'] as const);
    /** Which options are open, from what the giver has chosen: called by every repaint. */
    const paintOptions = (working: boolean): void => {
        const open = { people: draft.peopleOpen, token: draft.withToken || draft.tokenOnly, riddle: draft.riddleOn, timed: draft.timedOn };
        peoplePanel.hidden = !open.people;
        tokenPanel.hidden = !open.token;
        riddlePanel.hidden = !open.riddle;
        timedPanelEl.hidden = !open.timed;
        // The panels stand in the order they were opened: one opened later comes under those opened before it.
        // Only a panel out of place is moved, so a panel being typed in keeps its focus.
        draft.optOrder = draft.optOrder.filter(id => open[id]);
        for (const id of OPTS) if (open[id] && !draft.optOrder.includes(id)) draft.optOrder.push(id);
        const panels = { people: peoplePanel, token: tokenPanel, riddle: riddlePanel, timed: timedPanelEl };
        const want = [...draft.optOrder.map(id => panels[id]), ...OPTS.filter(id => !open[id]).map(id => panels[id])].filter(el => el !== peoplePanel);
        if (want.some((el, i) => options.children[i] !== el)) for (const el of want) options.insertBefore(el, optButtons);
        peopleBtn.hidden = open.people;
        tokenBtn.hidden = open.token;
        riddleBtn.hidden = open.riddle;
        timedBtn.hidden = open.timed;
        optButtons.hidden = open.people && open.token && open.riddle && (open.timed || !timedOffered);
        timed?.sync({ riddleOn: draft.riddleOn, working });
        for (const b of [peopleBtn, tokenBtn, riddleBtn, timedBtn, tokenOnlyBtn, ...options.querySelectorAll<HTMLButtonElement>('.opt-cancel')]) b.disabled = working;
        // Never both ways at once: with one of the two on, `people.sync` just before this has let the guarded link go.
        const guardOn = people.guarded();
        optNot.hidden = !guardOn;
        for (const b of [riddleBtn, timedBtn]) {
            b.disabled = working || guardOn;
            if (guardOn) b.setAttribute('aria-describedby', optNot.id);
            else b.removeAttribute('aria-describedby');
        }
        // Above `GIFTS_MAX` gifts the token is greyed, and why is said (`bigToken`).
        people.guardKit()?.bigToken(tokenBtn, people.big(), open.token, working);
        // What several gifts come to, and who pays their fees, is said under the rows; for one gift, under its amount.
        const home = open.people ? people.feeSlot : amountBeat;
        if (feeNote.parentElement !== home) home.append(feeNote, feeRow);
    };

    // ---- Confirmation: the giver's choice below a million, always on from a million ----
    const confirmBox = h('input', { id: 'f-confirm', class: 'check-box', type: 'checkbox' });
    confirmBox.checked = wantConfirm;
    const confirmWhy = h('span', { class: 'check-why' });
    const confirmRow = h('label', { class: 'check check--confirm', for: 'f-confirm' }, confirmBox, h('span', null, h('span', null, t('create.confirm.toggle')), confirmWhy));
    confirmBox.addEventListener('change', () => {
        if (confirmBox.disabled) return;
        wantConfirm = confirmBox.checked;
    });

    const backBtn = h('button', { type: 'button', class: 'btn btn-quiet create-back', onclick: () => ctx.nav.toHome() }, h('span', { 'aria-hidden': 'true' }, '← '), t('create.back'));
    // What the chosen wrapper costs, said before the gift exists. Free wrappers say nothing.
    const priceNote = h('p', { class: 'note price-note', hidden: true });
    /** The chosen wrapper's price, beside the picker's label: seen before anything is typed. */
    const priceChip = h('span', { class: 'home-price pick-price' });
    // The picker folded into one line: a small still of the chosen wrapper and its name. One picture, fetched at once.
    const pickThumb = h('img', { class: 'pick-thumb', alt: '', decoding: 'async', draggable: 'false' });
    const pickName = h('span', { class: 'pick-name' });
    const priceOf = (w: { readonly id: string }): string => {
        const offer = offerOf({ id: w.id });
        return offer.kind === 'paid' ? `${formatXec(offer.sats, lang)} XEC` : t('home.price.free');
    };
    // What a busy button is doing, said under it.
    const submitWhy = h('p', { class: 'btn-reason' });
    // Why the button cannot be pressed: the one thing still missing, named, as a quiet line that goes to it when pressed.
    // `show`: the field's own way into view, where its panel holds it somewhere this screen does not know.
    type Why = { readonly text: string; readonly field: () => HTMLElement | null; readonly show?: () => void; readonly away?: boolean };
    let why: Why | null = null;
    const whyText = h('span', { class: 'reason-text' });
    // Up to a field above, or on to a field on another page (a guarded link's rules): the arrow says which.
    const whyArrow = h('span', { class: 'reason-arrow', 'aria-hidden': 'true' }, '↑');
    const whyBtn = h(
        'button',
        {
            type: 'button',
            id: 'f-why',
            class: 'reason-go',
            hidden: true,
            onclick: () => {
                if (why?.show) return why.show();
                const field = why?.field();
                if (!field) return;
                // The capsule makes room and brings the field's own block into view; the field takes the caret.
                (field.closest('.people-row, .people-total-block, .field') ?? field).dispatchEvent(new CustomEvent('cap:show', { bubbles: true }));
                field.focus({ preventScroll: true });
            },
        },
        whyArrow,
        whyText,
    );
    const errBox = h('p', { class: 'field-msg field-msg--bad', role: 'alert' });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary', 'aria-describedby': 'f-why' }, t('create.submit'));
    const finishHost = h('div', { class: 'finish-host' }, submit, whyBtn, submitWhy);

    function needsConfirm(sats: bigint): boolean {
        // A timed gift is always read back first: its time cannot be changed once it is made.
        return sats >= CONFIRM_SATS || wantConfirm || draft.timedOn;
    }

    let working = false;
    /** Create was pressed: from then on every row that still lacks its answer is marked, touched or not. */
    let tried = false;
    /** The screen was left: a derivation still running must not make a gift behind the giver's back. */
    let disposed = false;
    /** The amount of the one gift this form makes: the big figure, or the only row of the table. Null for several, or none. */
    const oneAmount = (v: { sats: bigint | null; rowSats: readonly bigint[] | null; multi: boolean }): bigint | null => (v.multi ? (v.rowSats !== null && v.rowSats.length === 1 ? v.rowSats[0]! : null) : v.sats);
    /**
     * What the table as it stands would make, to compare with what was confirmed: every amount and answer, and
     * everything that changes what each gift is funded with (who pays the fee, and the larger fee of a gift with a token).
     */
    const tableSig = (): string =>
        JSON.stringify([
            people.one(),
            draft.oneLink,
            // A guarded link: every choice of its rule, and the password, as read back.
            people.guardState(),
            draft.tokenOnly,
            draft.withToken,
            draft.coverFee,
            String(draft.coverFee && !draft.tokenOnly ? fee() : 0n),
            draft.riddleOn,
            draft.riddleHide,
            showsAmount(),
            lockTime() ?? '',
            draft.timedOn && draft.riddleOn && draft.riddleWaits,
            draft.wrapper,
            draft.recipe,
            question.value.trim(),
            wish.value.trim(),
            normaliseAnswer(answer.value),
            people.rows().map(r => [r.name.trim(), r.amount.trim(), normaliseAnswer(r.answer)]),
        ]);
    // The first two say what a link is. A guarded link is no key in itself: while it is chosen, the giver's piece says
    // the rule and the rescue line in their place (`guardTruths`), and the plain lines again when another answer is.
    const truth1 = h('li', null, t('create.truth.1'));
    const truth2 = h('li', null, t('create.truth.2'));
    const truths = h('div', { class: 'truths-wrap' }, h('p', { class: 'label' }, t('create.truth.label')), h('ul', { class: 'truths' }, truth1, truth2, h('li', null, t('create.truth.3'))));
    function validate(): { sats: bigint | null; wishOk: boolean; riddleOk: boolean; rowSats: bigint[] | null; multi: boolean; opensAt: number | undefined | null; guardOk: boolean } {
        const raw = amount.value.trim();
        let sats: bigint | null = null;
        let msg = '';
        if (raw !== '') {
            const p = parseXec(raw);
            if (p === null) {
                // Say why, specifically: `100.000` could be a hundred thousand or a hundred.
                const why = whyNotXec(raw);
                if (why === 'ambiguous-separator') msg = t('create.err.ambiguous', { plain: raw.replace(/[.,]/, '') });
                else if (why === 'too-many-decimals') msg = t('create.err.decimals');
                else msg = t('create.err.nan');
            } else if (p < FLOOR_SATS) msg = t('create.err.floor', { min: formatXec(FLOOR_SATS, lang), fee: formatXec(takeFeeEstimate(false, draft.timedOn), lang) });
            else sats = p;
        }
        for (const c of chips.children) c.setAttribute('aria-pressed', String((c as HTMLElement).dataset.sats === String(sats)));
        // "Token only" holds while the amount is the least one; any other figure is an ordinary gift again.
        if (sats !== FLOOR_SATS) draft.tokenOnly = false;
        // The amount that stood before is kept only for as long as the switch is on.
        if (!draft.tokenOnly) draft.amountWas = null;
        // Several people: each row is a gift of its own; the big figure and what belongs to one gift step aside.
        const multi = people.active();
        let rowSats: bigint[] | null = null;
        const badAmounts = new Set<number>();
        /** The rows are each an amount, but together they are more than one gift may hold. */
        let overCap = false;
        if (multi) {
            // Gifts that are only a token each hold the least amount, every one of them: the rows are not typed then.
            people.fix(draft.tokenOnly ? String(FLOOR_SATS / 100n) : null);
            const parsed = people.rows().map(r => parseXec(r.amount.trim()));
            parsed.forEach((x, i) => {
                if (x === null || x < FLOOR_SATS) badAmounts.add(i);
            });
            rowSats = badAmounts.size === 0 ? (parsed as bigint[]) : null;
            // All of them together are held to the cap of one gift (with the fee the giver may add to each).
            if (rowSats !== null && rowSats.reduce((a, b) => a + b + fee(), 0n) > CAP_SATS) {
                rowSats.forEach((_, i) => badAmounts.add(i));
                rowSats = null;
                overCap = true;
            }
            msg = '';
        }
        amountField.hidden = multi;
        chips.hidden = multi;
        amountMsg.hidden = multi;
        tokenOnlyBtn.setAttribute('aria-pressed', String(draft.tokenOnly));
        tokenOnlyNote.hidden = !draft.tokenOnly;
        tokenNext.hidden = draft.tokenOnly;
        // An ordinary gift says what arrives. (A token-only gift's XEC is all fee; its own note says so.)
        const showFee = !draft.tokenOnly && (multi ? rowSats !== null : sats !== null);
        // Several gifts always say what they come to, token only or not: the giver funds them in one payment.
        feeNote.hidden = !(showFee || (multi && rowSats !== null));
        feeRow.hidden = !showFee;
        const FEE = fee();
        // Several gifts: the fee is paid for each of them, so the switch says what one costs and what they all come to.
        const gifts = multi ? people.rows().length : 1;
        feeLabel.textContent = gifts > 1 ? t('people.fee.toggle', { fee: formatXec(FEE, lang), total: formatXec(FEE * BigInt(gifts), lang) }) : t('create.fee.toggle', { fee: formatXec(FEE, lang) });
        if (multi && rowSats !== null) {
            const sum = rowSats.reduce((a, b) => a + b, 0n);
            const fees = FEE * BigInt(rowSats.length);
            feeNote.textContent = draft.coverFee && !draft.tokenOnly
                ? t('people.fee.on', { total: formatXec(sum + fees, lang), n: rowSats.length, fee: formatXec(fees, lang) })
                : t('people.fee.off', { total: formatXec(sum, lang), n: rowSats.length, fee: formatXec(FEE, lang) });
        } else if (sats !== null && showFee)
            feeNote.textContent = draft.coverFee
                ? t('create.fee.on', { total: formatXec(sats + FEE, lang), amount: formatXec(sats, lang), fee: formatXec(FEE, lang) })
                : t('create.fee.off', { net: formatXec(sats - FEE, lang), fee: formatXec(FEE, lang) });
        amountMsg.textContent = msg;
        amountMsg.classList.toggle('field-msg--bad', msg !== '');
        amount.classList.toggle('giant--bad', msg !== '');
        amount.setAttribute('aria-invalid', String(msg !== ''));
        // The figure fills the width whatever its length.
        amount.style.setProperty('--chars', String(figureWidth(raw === '' ? '0' : raw)));

        // From a million up the question is always asked; the toggle shows it and cannot be switched off.
        // Several gifts are always read back before they are made: the amounts, the names, the answers.
        const several = multi && people.rows().length >= 2;
        const forced = several || draft.timedOn || (multi ? rowSats !== null && rowSats.length === 1 && funded(rowSats[0]!) >= CONFIRM_SATS : sats !== null && funded(sats) >= CONFIRM_SATS);
        confirmBox.disabled = forced;
        confirmBox.checked = forced || wantConfirm;
        confirmWhy.textContent = !forced ? '' : several ? ' ' + t('people.confirm.forced') : draft.timedOn ? ' ' + t('create.timed.forced') : ' ' + t('create.confirm.forced', { min: formatXec(CONFIRM_SATS, lang) });

        const n = wishBytes(wish.value.trim());
        const wishOk = n <= WISH_MAX_BYTES;
        wishCount.textContent = !wishOk ? t('create.wish.over') : n > WISH_MAX_BYTES * 0.85 ? t('create.wish.near') : '';
        meter.setAttribute('aria-valuenow', String(n));
        meter.setAttribute('aria-valuetext', t('create.wish.count', { n, max: WISH_MAX_BYTES }));
        wishCount.classList.toggle('field-msg--bad', !wishOk);
        meterFill.style.setProperty('--fill', String(Math.min(1, n / WISH_MAX_BYTES)));
        meterFill.classList.toggle('meter-fill--over', !wishOk);
        // The lock needs both halves: a question to show, and an answer that is something once normalised.
        const qBytes = riddleBytes(question.value);
        const qOver = qBytes > RIDDLE_MAX_BYTES;
        const norm = normaliseAnswer(answer.value);
        const same = norm !== '' && normaliseAnswer(answer2.value) === norm;
        // A row may have an answer of its own; without one it takes the answer all share. So the lock is whole when
        // the shared answer is given (twice, the same), or when every row has its own and no shared one is begun.
        // (Through one link, rows that end up with one answer are several gifts behind it, opened one at a time.)
        const own = several ? people.rows().map(r => normaliseAnswer(r.answer)) : [];
        const noShared = answer.value.trim() === '' && answer2.value.trim() === '';
        const badAnswers = new Set<number>();
        // Some rows answer for themselves and nothing is shared: the rows left without an answer are what is missing.
        if (draft.riddleOn && noShared && own.some(a => a !== '')) own.forEach((a, i) => (a === '' ? badAnswers.add(i) : undefined));
        const allOwn = several && own.every(a => a !== '');
        const sharedOk = same || (allOwn && noShared);
        // A riddle holds at most nine gifts (the rows cannot grow past that while it is on; this is the last word on it).
        const riddleRows = draft.riddleOn && multi && people.rows().length > REQUEST_MAX;
        if (!riddleRows || tooManyForRiddle() === 0) riddleCap.hidden = true;
        const riddleOk = !draft.riddleOn || (qBytes > 0 && !qOver && sharedOk && !riddleRows);
        answerLabel.textContent = t(several ? 'create.riddle.a.shared' : 'create.riddle.a.label');
        answer2Label.textContent = t(several ? 'create.riddle.a2.shared' : 'create.riddle.a2.label');
        people.sync({ riddleOn: draft.riddleOn, working, badAmounts, badAnswers, tried, shared: answer.value, timedOn: draft.timedOn });
        // A guarded link needs its choices whole (a time, a number, a password typed the same twice).
        const guard = people.guardState();
        const guardOk = guard === null || 'choice' in guard;
        people.guardKit()?.guardTruths(truth1, truth2, people.guarded());
        paintOptions(working);
        // The choice is the giver's remembered one: it shows wherever something offers it, and is sent only there
        // and only when not blocked by a hidden status (then it shows greyed). The read-back always says it.
        showRow.hidden = !showOffered();
        showBox.checked = showsAmount();
        showBox.disabled = working || showBlocked();
        showWhy.textContent = ' ' + t(showBlocked() ? 'create.show.blocked' : 'create.show.why');
        const mismatch = draft.riddleOn && answer2.value.trim() !== '' && !same;
        answer2Msg.textContent = mismatch ? t('create.riddle.a2.diff') : '';
        answerWeak.hidden = !(draft.riddleOn && isWeakAnswer(answer.value));
        answerShown.hidden = !(draft.riddleOn && isShownAnswer(answer.value, wish.value, question.value));
        answer2Msg.classList.toggle('field-msg--bad', mismatch);
        for (const f of [question, answer, answer2, riddleBox, hideBox, tokBox, feeBox]) f.disabled = working;
        riddleMsg.textContent = draft.riddleOn && qOver ? t('create.riddle.over') : '';
        riddleMsg.classList.toggle('field-msg--bad', draft.riddleOn && qOver);
        // A gift with a time needs one the limits allow, by a clock the giver did not set.
        const opensAt = lockTime();
        submit.disabled = working || (multi ? rowSats === null : sats === null) || !wishOk || !riddleOk || opensAt === null || !guardOk;
        submitWhy.textContent = working ? t('create.working') : '';
        submitWhy.hidden = !working;
        // The first thing still missing, in the order the form is read, and the field it is typed in.
        const missing = (): Why | null => {
            const min = formatXec(FLOOR_SATS, lang);
            if (working) return null;
            if (multi && rowSats === null) {
                if (overCap) return { text: t('people.need.cap'), field: () => people.field('total') };
                // Too many to list: the total is what is typed, so it is what is missing.
                if (people.big()) return { text: people.guardKit()!.bigLow(), field: () => people.field('total') };
                const i = Math.min(...badAmounts);
                const typed = people.rows()[i]?.amount.trim() ?? '';
                return { text: t(typed === '' ? 'people.need.amount' : parseXec(typed) === null ? 'people.need.fix' : 'people.need.floor', { n: i + 1, min }), field: () => people.field('amount', i) };
            }
            if (!multi && sats === null) {
                const refused = whyNotXec(raw);
                return { text: t(raw === '' ? 'create.need.amount' : refused === 'too-large' ? 'create.need.large' : refused !== null ? 'create.need.fix' : 'create.need.floor', { min }), field: () => amount };
            }
            if (guard !== null && 'why' in guard) return { text: guard.why, field: () => guard.field, show: guard.show, away: guard.away };
            if (!wishOk) return { text: t('create.need.wish'), field: () => wish };
            if (riddleOk) return opensAt === null ? { text: timed?.state().why ?? t('create.timed.checking'), field: () => timed?.field ?? null } : null;
            if (riddleRows) return { text: t('people.riddle.remove', { max: REQUEST_MAX, k: people.rows().length - REQUEST_MAX }), field: () => people.field('amount', people.rows().length - 1) };
            if (qBytes === 0 || qOver) return { text: t(qOver ? 'create.need.question.long' : 'create.need.question'), field: () => question };
            const lacks = Math.min(...badAnswers);
            if (badAnswers.size > 0) return { text: t('people.need.answer', { n: lacks + 1 }), field: () => people.field('answer', lacks) };
            if (norm === '') return { text: t('create.need.answer'), field: () => answer };
            return { text: t(answer2.value.trim() === '' ? 'create.need.answer2' : 'create.need.same'), field: () => answer2 };
        };
        why = missing();
        whyText.textContent = why?.text ?? '';
        whyBtn.hidden = why === null;
        const away = why?.away === true;
        whyArrow.textContent = away ? '›' : '↑';
        whyArrow.classList.toggle('reason-arrow--on', away);
        backBtn.disabled = working;
        // The chosen wrapper's price and name are read from its id on the shelf, not from its scene.
        const chosen = shelfById(draft.wrapper);
        const offer = chosen ? offerOf({ id: chosen.id }) : ({ kind: 'free' } as const);
        priceNote.hidden = offer.kind !== 'paid';
        // Several gifts are funded in one payment, and a paid wrapper is paid once in it.
        priceNote.textContent = offer.kind !== 'paid' ? '' : t(several ? 'people.price.once' : 'create.price', { price: formatXec(offer.sats, lang) });
        priceChip.textContent = chosen ? priceOf(chosen) : '';
        priceChip.hidden = !chosen;
        // The folded picker's one line follows the choice, however it was made (a case, an arrow, a swipe of the stage).
        pickName.textContent = nameOf(chosen);
        const still = chosen ? thumbUrl(chosen.id) : '';
        if (pickThumb.getAttribute('src') !== still) pickThumb.setAttribute('src', still);
        return { sats, wishOk, riddleOk, rowSats, multi, opensAt, guardOk };
    }
    amount.addEventListener('input', () => {
        draft.amount = amount.value;
        validate();
    });
    wish.addEventListener('input', () => {
        draft.wish = wish.value;
        validate();
    });

    // ---- The stage is the picker ----
    const stageHost = h('div', { class: 'showroom-stage' });
    let show: StageCard | null = null;
    let previewing = false;
    // Its label is as wide as the longer of its two, so that nothing beside it moves when it is pressed.
    const previewText = h('span', { class: 'btn-preview-text' });
    const previewBtn = h('button', { type: 'button', class: 'btn btn-quiet btn-preview' }, previewText);
    const previewLabel = (): void => {
        previewText.textContent = t(previewing ? 'create.preview.reset' : 'create.preview.play');
        previewText.dataset.alt = t(previewing ? 'create.preview.play' : 'create.preview.reset');
    };
    previewLabel();
    // The chosen wrapper's story, beside the preview, when the wrapper carries one: a quiet button with an open book. It
    // opens over the form, which stays as it is. A fetch that fails says so beside it for a few seconds; the next press
    // tries again.
    const storyBtn = h('button', { type: 'button', class: 'btn btn-quiet btn-back btn-story' }, bookMark('btn-story-mark'), h('span', null, t('story.watch')));
    const storySay = h('span', { class: 'pick-try-say', role: 'status' });
    let storyNote: ReturnType<typeof setTimeout> | undefined;
    const pickTry = h('div', { class: 'pick-try' }, previewBtn, storyBtn, storySay);
    /** The story's button follows the chosen wrapper; the row is hidden when neither of its buttons is shown. */
    const storyHere = (): void => {
        storyBtn.hidden = storyOf({ id: draft.wrapper }) === undefined;
        pickTry.hidden = previewBtn.hidden && storyBtn.hidden;
    };
    storyBtn.addEventListener('click', () => {
        const id = draft.wrapper;
        const story = storyOf({ id })?.story;
        if (story === undefined) return;
        const here = (): boolean => !disposed && storyBtn.isConnected && draft.wrapper === id;
        clearTimeout(storyNote);
        storySay.textContent = '';
        watchStory({ story, from: storyBtn, may: here }).catch(() => {
            if (!here()) return;
            storySay.textContent = t('pkg.neterr');
            storyNote = setTimeout(() => (storySay.textContent = ''), 4000);
        });
    });
    const tabs: HTMLButtonElement[] = [];
    /** The little cases of the picker. A case's scene is put up (as a still) only when the case comes into view. */
    const cases: { def: ShelfDef; art: HTMLElement; card: StageCard | null }[] = [];
    const fillCase = (c: (typeof cases)[number]): void => {
        if (c.card || disposed) return;
        // A small picture of the wrapper, closed: 24 mounted scenes are more than a phone's browser will hold.
        // Fetched at once: the case is filled only when it nears the view (`seen`), which is all the waiting there
        // is to do. The browser's own lazy loading must not be asked for here. Until the picture has arrived its box
        // has no height and stands above the case's window, where the browser takes it for out of sight for good.
        c.card = { el: h('div', { class: 'stage-card' }, h('img', { class: 'door-still', src: thumbUrl(c.def.id), alt: '', decoding: 'async', draggable: 'false' })), handle: null, overlay: h('div', null), destroy() {} };
        c.art.append(c.card.el);
    };
    const seen =
        typeof IntersectionObserver === 'function'
            ? new IntersectionObserver(
                  entries => {
                      for (const e of entries) {
                          if (!e.isIntersecting) continue;
                          const c = cases.find(x => x.art === e.target);
                          if (c) fillCase(c);
                          seen?.unobserve(e.target);
                      }
                  },
                  { rootMargin: '0px 160px' },
              )
            : null;

    // ---- The look: an accent, a face, quiet. Three closed choices, written into the link as a recipe ----
    // What the look is chosen from (the wrapper's colours, faces, colourways, whether it has a tune) is on the shelf:
    // a look is never dropped because a scene is not here. Only the stage draws the scene.
    const base = (): WrapperDef | undefined => shelfLook(draft.wrapper);
    /** Whether the chosen wrapper has a tune of its own, which "quiet" leaves out. */
    const hasTune = (): boolean => shelfById(draft.wrapper)?.tune === true;
    /** The chosen wrapper's scene, when it is here. */
    const sceneOf = (): WrapperDef | undefined => sceneIfHere(draft.wrapper);
    /** The chosen wrapper as the giver has dressed it: its scene when here, else the shelf's look of it. */
    const worn = (): WrapperDef | undefined => {
        const b = sceneOf() ?? base();
        return b && dressed(b, draft.recipe);
    };
    /** A look as the chosen wrapper can wear it, in its one spelling: its own face, an accent the list lacks, a tune it does not have are not written. */
    const fit = (r: Recipe | null): string => {
        const b = base();
        const th = b?.theme;
        if (!r || !b) return '';
        return (
            formatRecipe({
                ...(th && r.accent !== undefined && accentFor(th, r.accent) ? { accent: r.accent } : {}),
                ...(th && r.face !== undefined && r.face !== th.face ? { face: r.face } : {}),
                ...(r.quiet && hasTune() ? { quiet: true as const } : {}),
                ...(r.art !== undefined && colourwaysOf(b.id)[r.art] ? { art: r.art } : {}),
            }) ?? ''
        );
    };
    draft.recipe = fit(parseRecipe(draft.recipe));
    const look = (): Recipe => parseRecipe(draft.recipe) ?? {};
    function setLook(next: Recipe): void {
        const before = look().art;
        draft.recipe = fit(next);
        // The frame is dressed again where it stands. The stage is left alone unless the art itself changes colourway:
        // then its pictures are other files, and the swatches start from another colour of the wrapper's own.
        // (Quiet changes the sound the frame wears, and with it a tune that was playing ends.)
        if (look().art !== before) {
            mountShow();
            buildDress();
            return;
        }
        const def = worn();
        if (def) applyTheme(def);
        syncDress();
    }
    /** A look without its colourway: what is saved, since a colourway belongs to one wrapper and a saved look to all. */
    const plainOf = (recipe: string): string => formatRecipe({ ...(parseRecipe(recipe) ?? {}), art: undefined }) ?? '';
    /** A round sample of a colour. */
    const dot = (colour: string): HTMLElement => {
        const d = h('span', { class: 'swatch-dot', 'aria-hidden': 'true' });
        d.style.setProperty('--sw', colour);
        return d;
    };
    /** The figure "20" set in a face: what the face looks like, without a word. */
    const figure = (face: string): HTMLElement => h('span', { class: 'face-fig', 'data-face': face, 'aria-hidden': 'true' }, '20');
    /** One of a row of radios: the arrow keys move the choice along the ones in view. */
    const radio = (row: HTMLElement, cls: string, name: string, pick: () => void, child: HTMLElement): HTMLButtonElement =>
        h(
            'button',
            {
                type: 'button',
                class: cls,
                role: 'radio',
                'aria-label': name,
                'aria-checked': 'false',
                onclick: pick,
                onkeydown: (e: KeyboardEvent) => {
                    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                    if (!d) return;
                    e.preventDefault();
                    const all = [...row.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter(b => !b.hidden);
                    const to = all[(all.indexOf(e.currentTarget as HTMLButtonElement) + d + all.length) % all.length];
                    to?.focus();
                    to?.click();
                },
            },
            child,
        );
    const swatchRow = h('div', { class: 'dress-row swatches', role: 'radiogroup', 'aria-labelledby': 'f-dress-label' });
    const faceRow = h('div', { class: 'dress-row faces', role: 'radiogroup', 'aria-labelledby': 'f-dress-label' });
    // The colourways of the art: only a few wrappers have any (`wrappers/looks.ts`).
    const artRow = h('div', { class: 'dress-row arts', role: 'radiogroup', 'aria-labelledby': 'f-dress-label' });
    let arts: { el: HTMLButtonElement; art: number | undefined }[] = [];
    /** A square sample of a colourway: the art's own colour that stands for it. */
    const tile = (colour: string): HTMLElement => {
        const d = h('span', { class: 'art-tile', 'aria-hidden': 'true' });
        d.style.setProperty('--sw', colour);
        return d;
    };
    // What the look does to the gift's card, shown as it is chosen: an amount in the face, the main button in the accent.
    // A picture of them, not the things: it cannot be pressed and says nothing to a screen reader.
    const sample = h(
        'div',
        { class: 'dress-sample', 'aria-hidden': 'true' },
        h('span', { class: 'dress-sample-fig' }, formatXec(123456n, lang)),
        h('span', { class: 'dress-sample-unit' }, 'XEC'),
        h('span', { class: 'dress-sample-btn' }, t('pkg.take')),
    );
    /** The wrapper's own accent first (`accent` undefined), then the shared ones in the shade this wrapper's tone selects. */
    let swatches: { el: HTMLButtonElement; accent: number | undefined; near: boolean }[] = [];
    const faces = FACES.map((face, i) => ({ face, el: radio(faceRow, 'face-chip', t('create.dress.face', { n: i + 1 }), () => setLook({ ...look(), face }), figure(face)) }));
    faceRow.append(...faces.map(f => f.el));
    const quietBox = h('input', { id: 'f-quiet', class: 'check-box', type: 'checkbox' });
    const quietRow = h('label', { class: 'check check--quiet', for: 'f-quiet' }, quietBox, h('span', null, t('create.dress.quiet')));
    quietBox.addEventListener('change', () => setLook({ ...look(), quiet: quietBox.checked ? true : undefined }));
    // Looks the person saved, by their own press, to wear again on any wrapper (`ui/looks.ts`).
    const saveBtn = h('button', { type: 'button', class: 'btn btn-secondary btn-small dress-save' }, t('create.dress.save'));
    const savedRow = h('div', { class: 'dress-row looks' });
    let saved: { el: HTMLButtonElement; recipe: string }[] = [];
    saveBtn.addEventListener('click', () => {
        const plain = plainOf(draft.recipe);
        if (plain !== '' && saveLook(plain)) buildSaved();
    });
    /** The theme the looks start from: the wrapper's, in the colourway chosen (its own accent is that colourway's). */
    const ownTheme = (): WrapperDef['theme'] => {
        const b = base();
        return (b && look().art !== undefined ? dressed(b, formatRecipe({ art: look().art })) : b)?.theme;
    };
    function buildSaved(): void {
        const th = ownTheme();
        saved = loadLooks().map((recipe, i) => {
            const r = parseRecipe(recipe)!;
            // Shown as this wrapper would wear it: the shade of its tone, its own accent and face where the look names none.
            const shade = th && r.accent !== undefined ? accentFor(th, r.accent) : undefined;
            const el = h(
                'button',
                { type: 'button', class: 'look', 'aria-label': t('create.dress.saved', { n: i + 1 }), 'aria-pressed': 'false', onclick: () => setLook({ ...r, art: look().art }) },
                dot(shade?.accent ?? th?.accent ?? ''),
                figure(r.face ?? th?.face ?? 'grotesk'),
                r.quiet ? h('span', { class: 'look-mute', 'aria-hidden': 'true' }, '♪') : null,
            );
            return { el, recipe };
        });
        savedRow.replaceChildren(
            ...saved.map((s, i) =>
                h(
                    'span',
                    { class: 'look-item' },
                    s.el,
                    h(
                        'button',
                        {
                            type: 'button',
                            class: 'look-x',
                            'aria-label': t('create.dress.remove', { n: i + 1 }),
                            onclick: () => {
                                removeLook(s.recipe);
                                buildSaved();
                                (saved[Math.min(i, saved.length - 1)]?.el ?? saveBtn).focus();
                            },
                        },
                        h('span', { 'aria-hidden': 'true' }, '×'),
                    ),
                ),
            ),
        );
        savedRow.hidden = saved.length === 0;
        syncDress();
    }
    /** The swatches of the chosen wrapper. Built when the wrapper changes; a choice only moves the marks. */
    function buildDress(): void {
        const b = base();
        const th = ownTheme();
        const ways = b ? colourwaysOf(b.id) : [];
        arts = ways.length
            ? [
                  { art: undefined, el: radio(artRow, 'art-chip', t('create.dress.art.own'), () => setLook({ ...look(), art: undefined }), tile(COLOURWAYS[b!.id]!.own)) },
                  ...ways.map((w, i) => ({ art: i, el: radio(artRow, 'art-chip', t('create.dress.art', { n: i + 1 }), () => setLook({ ...look(), art: i }), tile(w.chip)) })),
              ]
            : [];
        artRow.replaceChildren(...arts.map(a => a.el));
        artRow.hidden = arts.length === 0;
        swatches = [];
        if (th) {
            swatches.push({ accent: undefined, near: false, el: radio(swatchRow, 'swatch', t('create.dress.own'), () => setLook({ ...look(), accent: undefined }), dot(th.accent)) });
            ACCENTS.forEach((_, i) => {
                const shade = accentFor(th, i)!;
                swatches.push({ accent: i, near: near(shade.accent, th.accent), el: radio(swatchRow, 'swatch', t('create.dress.colour', { n: i + 1 }), () => setLook({ ...look(), accent: i }), dot(shade.accent)) });
            });
        }
        swatchRow.replaceChildren(...swatches.map(s => s.el));
        buildSaved();
    }
    function syncDress(): void {
        const b = base();
        const r = look();
        const mark = (el: HTMLButtonElement, on: boolean): void => {
            el.setAttribute('aria-checked', String(on));
            el.tabIndex = on ? 0 : -1;
        };
        for (const s of swatches) {
            mark(s.el, s.accent === r.accent);
            // Nearly the wrapper's own colour: not offered beside it (a look that already names it still shows it).
            s.el.hidden = s.near && s.accent !== r.accent;
        }
        for (const a of arts) mark(a.el, a.art === r.art);
        const face = r.face ?? b?.theme?.face;
        for (const f of faces) mark(f.el, f.face === face);
        quietBox.checked = r.quiet === true;
        // A wrapper with no tune has none to leave out.
        quietRow.hidden = !hasTune();
        for (const s of saved) {
            const on = plainOf(draft.recipe) !== '' && plainOf(fit(parseRecipe(s.recipe))) === plainOf(draft.recipe);
            s.el.setAttribute('aria-pressed', String(on));
            s.el.parentElement?.classList.toggle('is-on', on);
        }
        saveBtn.disabled = plainOf(draft.recipe) === '' || saved.some(s => s.recipe === plainOf(draft.recipe));
    }
    // Closed until asked for. `&dress=1` (the dev demo) opens it for stills.
    const dress = fold(h('span', { id: 'f-dress-label' }, t('create.dress.title')), { id: 'create.dress', open: import.meta.env.DEV && ctx.demo?.params.get('dress') === '1' }, sample, artRow, swatchRow, faceRow, quietRow, h('div', { class: 'dress-saved' }, saveBtn, savedRow));
    dress.classList.add('dress');

    let strip: HTMLElement | null = null;
    /** The last stage put up: a scene that arrives late is put up only for the stage that waited for it. */
    let showing = 0;
    function mountShow(dir: -1 | 0 | 1 = 0): void {
        // A preview's tune ends with its stage.
        if (previewing) score.stop();
        show?.destroy();
        const id = draft.wrapper;
        const here = sceneOf() !== undefined;
        const def = worn();
        // While the scene is on its way: the shelf's look, the wrapper's still picture in a frame of the scene's size.
        show = stageCard(def && (here ? nextPick(def) : def));
        const fig = plate(show, def);
        const ask = ++showing;
        if (!here) {
            // The scene is put up when it arrives, if this is still the stage that waited for it: the same wrapper, the
            // screen still up, no preview begun. Soon after the choice it slides in as the still did; later, it does not move.
            const asked = Date.now();
            void need([id]).then(() => {
                if (disposed || ask !== showing || draft.wrapper !== id || previewing || !sceneOf()) return;
                mountShow(Date.now() - asked <= LATE_SLIDE_MS ? dir : 0);
            });
        }
        if (dir !== 0 && !prefersReducedMotion()) fig.classList.add(dir > 0 ? 'car-in-next' : 'car-in-prev');
        stageHost.replaceChildren(fig);
        previewing = false;
        previewLabel();
        previewBtn.classList.remove('btn-back');
        previewBtn.hidden = !show.handle;
        storyHere();
    }
    function select(id: string, dir: -1 | 0 | 1 = 0, focus = false): void {
        const changed = draft.wrapper !== id;
        draft.wrapper = id;
        // The chosen wrapper's scene, and the scenes of its two neighbours, for the next swipe either way.
        const at = WRAPPERS.findIndex(w => w.id === id);
        void need([id, WRAPPERS[(at + WRAPPERS.length - 1) % WRAPPERS.length]?.id ?? id, WRAPPERS[(at + 1) % WRAPPERS.length]?.id ?? id]);
        // A look was chosen on one wrapper, seen on it: the next one starts as its maker left it.
        if (changed) draft.recipe = '';
        tabs.forEach(tab => {
            const on = tab.dataset.id === id;
            tab.setAttribute('aria-checked', String(on));
            tab.tabIndex = on ? 0 : -1;
            if (on && focus) tab.focus();
            // The chosen case is brought to the middle of the strip (sideways only: the page does not jump).
            if (on && strip && typeof strip.scrollTo === 'function') strip.scrollTo({ left: tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        });
        if (changed || !show) mountShow(changed ? dir : 0);
        if (changed) {
            buildDress();
            validate();
        }
    }
    function step(d: -1 | 1, focus = false): void {
        if (WRAPPERS.length < 2) return;
        const i = Math.max(0, WRAPPERS.findIndex(w => w.id === draft.wrapper));
        select(WRAPPERS[(i + d + WRAPPERS.length) % WRAPPERS.length]!.id, d, focus);
    }
    previewBtn.addEventListener('click', () => {
        if (!show?.handle) return;
        if (previewing) {
            // Back to the closed wrapper, idle loop and all: a fresh stage.
            mountShow();
            previewBtn.focus();
            return;
        }
        previewing = true;
        previewLabel();
        // Closing it again is a way back: it carries no forward arrow.
        previewBtn.classList.add('btn-back');
        // As the gift will sound: the wrapper's tune, or only the small opening sound when the giver chose quiet.
        cue.open();
        void show.handle.open().catch(() => {});
    });

    for (const def of WRAPPERS) {
        // A small glass case: a window onto the wrapper's own scene, wearing the wrapper's own colours, its name under it.
        const art = h('div', { class: 'case-art', 'aria-hidden': 'true' });
        art.style.setProperty('--ar', String(def.size[0] / def.size[1]));
        art.style.setProperty('--fx', String(def.focus?.[0] ?? 0.5));
        art.style.setProperty('--fy', String(def.focus?.[1] ?? 0.5));
        art.style.setProperty('--door-bg', def.backdrop);
        cases.push({ def, art, card: null });
        const tab = h(
            'button',
            {
                type: 'button',
                class: 'pick case',
                role: 'radio',
                'data-id': def.id,
                'aria-checked': 'false',
                onclick: () => {
                    const from = WRAPPERS.findIndex(w => w.id === draft.wrapper);
                    const to = WRAPPERS.findIndex(w => w.id === def.id);
                    select(def.id, to >= from ? 1 : -1);
                },
                onkeydown: (e: KeyboardEvent) => {
                    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                    if (!d) return;
                    e.preventDefault();
                    step(d, true);
                },
            },
            art,
            h('span', { class: 'case-name' }, inLang(def.name, lang)),
            // A wrapper that costs something says so under its name; a free one says nothing.
            offerOf(def).kind === 'paid' ? h('span', { class: 'case-price' }, priceOf(def)) : null,
        );
        applyTheme(def, tab);
        tabs.push(tab);
    }
    select(draft.wrapper);
    buildDress();

    // Swipe the stage to change wrapper. Vertical scrolling stays the page's.
    let downX = 0;
    let downY = 0;
    let tracking = false;
    const showroom = h(
        'div',
        {
            class: 'showroom',
            onpointerdown: (e: PointerEvent) => {
                tracking = true;
                downX = e.clientX;
                downY = e.clientY;
            },
            onpointerup: (e: PointerEvent) => {
                if (!tracking) return;
                tracking = false;
                const dx = e.clientX - downX;
                const dy = e.clientY - downY;
                if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) step(dx < 0 ? 1 : -1);
            },
            onpointercancel: () => {
                tracking = false;
            },
        },
        stageHost,
        WRAPPERS.length > 1 ? h('button', { type: 'button', class: 'car-nav car-prev', 'aria-label': t('create.pick.prev'), onclick: () => step(-1) }, h('span', { 'aria-hidden': 'true' }, '‹')) : null,
        WRAPPERS.length > 1 ? h('button', { type: 'button', class: 'car-nav car-next', 'aria-label': t('create.pick.next'), onclick: () => step(1) }, h('span', { 'aria-hidden': 'true' }, '›')) : null,
    );

    // The cases under the stage; the last one is the workshop's, not a control.
    for (const c of cases) {
        if (seen) seen.observe(c.art);
        else fillCase(c);
    }
    // Folded on arrival: one line that names the chosen wrapper. Its control opens the strip of cases, the preview and
    // the look under the line, and folds them again. `&pick=1` or `&dress=1` (the dev demo) opens it for stills.
    let pickOpen = import.meta.env.DEV && (ctx.demo?.params.get('pick') === '1' || ctx.demo?.params.get('dress') === '1');
    const pickWord = h('span', null, t(pickOpen ? 'create.pick.done' : 'create.pick.change'));
    const pickChange = h('button', { type: 'button', class: 'pick-change', 'aria-expanded': String(pickOpen), 'aria-controls': 'f-picks' }, pickWord, h('span', { class: 'pick-chev', 'aria-hidden': 'true' }));
    const pickMore = h('div', { id: 'f-picks', class: 'pick-more', hidden: !pickOpen });
    /** Bring the chosen case to the middle of the strip (sideways only: the page does not jump). */
    const centreChosen = (): void => {
        const on = tabs.find(tab => tab.getAttribute('aria-checked') === 'true');
        if (!disposed && on && strip && typeof strip.scrollTo === 'function') strip.scrollTo({ left: on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2, behavior: 'auto' });
    };
    pickChange.addEventListener('click', () => {
        pickOpen = !pickOpen;
        pickMore.hidden = !pickOpen;
        pickChange.setAttribute('aria-expanded', String(pickOpen));
        pickWord.textContent = t(pickOpen ? 'create.pick.done' : 'create.pick.change');
        if (!pickOpen) return;
        // The cases had no place on the page while the strip was folded: each one still empty is looked at afresh,
        // so the ones now near the view get their picture, and the chosen one is brought to the middle.
        for (const c of cases) {
            if (c.card || !seen) continue;
            seen.unobserve(c.art);
            seen.observe(c.art);
        }
        centreChosen();
    });
    const picker =
        WRAPPERS.length > 0
            ? h(
                  'div',
                  { class: 'picks-wrap' },
                  h('div', { class: 'pick-line' }, pickThumb, h('span', { class: 'pick-text' }, h('span', { id: 'f-wrapper-label', class: 'label' }, t('create.wrapper.label')), pickName), priceChip, pickChange),
                  priceNote,
                  pickMore,
              )
            : null;
    pickMore.append(
        (strip = h(
            'div',
            { class: 'picks-row cases' },
            h('div', { class: 'picks', role: 'radiogroup', 'aria-labelledby': 'f-wrapper-label' }, ...tabs),
            // The last case is not a wrapper: it stands for the ones that are not made yet.
            h(
                'span',
                { class: 'pick case pick--workshop', title: t('create.workshop.body') },
                h('span', { class: 'case-art case-art--soon', 'aria-hidden': 'true' }, '+'),
                h('span', { class: 'case-name' }, t('create.workshop.name'), h('span', { class: 'pick-soon' }, t('create.workshop.soon'))),
            ),
        )),
        pickTry,
        dress,
    );
    // The chosen case is brought into view once the strip is on the page (it was chosen before the strip existed).
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(centreChosen);

    /** What a timed gift's link says beside its time: that its riddle waits for the time, when the giver chose so. */
    const timedBody = (opensAt: number | undefined, riddle: string | undefined): { opensAt: number | undefined; riddleWaits?: true } => ({ opensAt, ...(opensAt !== undefined && riddle !== undefined && draft.riddleWaits ? { riddleWaits: true as const } : {}) });
    /** The mark that the first screen shows the amount, when the giver chose so and the link has something to hold back. */
    // A guarded link's gifts are made as a plain shared link's are, the giver's standing choice of this switch
    // included: the root link is then the very link "without the guard" would give.
    const shownBody = (): { showAmount?: true } => (showsAmount() || (people.guarded() && draft.showAmount && !showBlocked()) ? { showAmount: true as const } : {});
    const clearTimed = (): void => {
        timedOff();
    };

    /**
     * `sats` is what the package is funded with; `covered` the part of it added for the recipient's fee; `opensAt`
     * the lock time that was read back (none for a gift with no time): the link and the gift's place are both
     * written from this one value.
     */
    async function create(sats: bigint, covered: bigint, opensAt: number | undefined): Promise<void> {
        const tokenOnly = draft.tokenOnly && sats === FLOOR_SATS;
        errBox.textContent = '';
        try {
            // The key is made here, on the deliberate press, and nowhere earlier.
            const secret = newSecret();
            const wrapper = draft.wrapper || FIRST_WRAPPER;
            const text = wish.value.trim();
            const riddle = draft.riddleOn ? question.value.trim() : undefined;
            // The table with one row: one gift, with the name the giver gave it.
            const only = people.active() && people.rows().length === 1 ? people.rows()[0]! : null;
            const name = only !== null ? keepableName(only.name) : undefined;
            let root = secret;
            if (riddle !== undefined) {
                // A locked gift: the key comes from the secret and the answer, through a deliberately slow hash.
                working = true;
                showSubmit();
                root = await track(riddleRoot(secret, answer.value));
                if (disposed) return;
            }
            const key = deriveKey(root);
            // The look goes into the link in its one spelling, or not at all.
            const recipe = formatRecipe(parseRecipe(draft.recipe));
            // Everything the link will say apart from where the gift is; the place is made from this and the key, so
            // that what decides the address (a lock time, when there is one) is written once and used for both.
            const body = { version: 1 as const, secret, wrapper, recipe, wish: text === '' ? undefined : text, riddle, ...timedBody(opensAt, riddle), ...shownBody() };
            const place = placeOf(body, key);
            const link = encodeLink({ ...body, ...(riddle !== undefined && !draft.riddleHide ? { spot: place.hash } : {}) }, location.origin);
            setMade({ secret, key, place, link, sats, wrapper, riddle, ...(recipe !== undefined ? { recipe } : {}), ...(text !== '' ? { wish: text } : {}), ...(tokenOnly ? { tokenOnly: true } : {}), ...(covered > 0n ? { feeCovered: covered } : {}), ...(draft.withToken && !tokenOnly ? { withToken: true } : {}), ...(name !== undefined ? { name } : {}), saved: false });
        } catch {
            working = false;
            if (disposed) return;
            errBox.textContent = t('create.error');
            showSubmit();
            return;
        }
        working = false;
        draft.amount = '';
        draft.tokenOnly = false;
        draft.coverFee = coversFee();
        draft.withToken = false;
        draft.wish = '';
        draft.riddleOn = false;
        draft.riddleHide = false;
        draft.showAmount = showAmountPref();
        draft.question = '';
        draft.answer = '';
        draft.people = [];
        draft.peopleOpen = false;
        draft.oneLink = oneLinkPref();
        resetGuard();
        draft.split = null;
        draft.peopleWas = null;
        clearTimed();
        ctx.nav.toCreated();
    }

    /**
     * Several gifts by one press. `rowSats` are the gifts themselves; the fee the giver covers is added to each.
     * Each gift gets its own secret and link, or (one link for all) one secret for all of them: with a riddle a key
     * from the answer each row opens with, without one the secret's own keys, first, second, third.
     */
    async function createBatch(rowSats: readonly bigint[], opensAt: number | undefined): Promise<void> {
        errBox.textContent = '';
        const typed = people.rows().map((r, i) => ({ ...r, sats: rowSats[i]! }));
        const tokenOnly = draft.tokenOnly;
        const covered = draft.coverFee && !tokenOnly ? fee() : 0n;
        try {
            working = true;
            showSubmit();
            const wrapper = draft.wrapper || FIRST_WRAPPER;
            const text = wish.value.trim();
            const riddle = draft.riddleOn ? question.value.trim() : undefined;
            const recipe = formatRecipe(parseRecipe(draft.recipe));
            const one = people.one();
            // A guarded link: the giver's choices as they were read back, and the giver's piece of the page.
            const gs = people.guardState();
            const kit = people.guardKit();
            if (gs !== null && (!('choice' in gs) || kit === null || riddle !== undefined || opensAt !== undefined)) throw new Error('The guarded link is not whole');
            // A riddle holds at most nine gifts, a package at most `GIFTS_MAX`, and a guarded link at most what its
            // piece of the page allows (`bigCount`): never made otherwise, whatever the form said.
            const big = typed.length > GIFTS_MAX;
            if ((big && !(gs !== null && kit!.bigCount(typed.length))) || (riddle !== undefined && typed.length > REQUEST_MAX)) throw new Error('Too many gifts');
            // One link with no riddle: whoever opens it takes the next gift in line. The line is drawn by chance here,
            // once, so which gift comes first is luck and not the order the giver happened to type them in.
            const open = one && riddle === undefined;
            const rows = open ? shuffled(typed, cryptoRandom) : typed;
            const shared = one ? newSecret() : null;
            // One time for all the gifts of a batch.
            // (The root of a big link carries nothing else in its records: `core/link.ts`.)
            const common = { version: 1 as const, wrapper, recipe, wish: text === '' ? undefined : text, riddle, ...timedBody(opensAt, riddle), ...(big ? {} : shownBody()) };
            const gifts: BatchGift[] = [];
            // One link for all: the slow hash once for each different answer, and a slot for each row that uses it.
            const roots = new Map<string, Uint8Array>();
            const slots = new Map<string, number>();
            for (let i = 0; i < rows.length; i++) {
                const row = rows[i]!;
                submitWhy.textContent = t('people.making', { i: i + 1, n: rows.length });
                // Many gifts: the page is let breathe every so often, so that it stays alive and the count is seen to move.
                if (big) await kit!.bigPace(i);
                // The keys are made here, on the deliberate press, and nowhere earlier.
                const secret = shared ?? newSecret();
                let root = secret;
                // A locked gift: the slow hash, once for each (the salt is each gift's own secret, or the answer differs).
                // A row opens with its own answer, or with the one all share.
                const own = riddle !== undefined && normaliseAnswer(row.answer) !== '';
                const opensWith = own ? row.answer : answer.value;
                let slot = 0;
                if (open) slot = i;
                else if (one) {
                    const a = normaliseAnswer(opensWith);
                    const known = roots.get(a);
                    root = known ?? (await track(riddleRoot(secret, opensWith)));
                    roots.set(a, root);
                    slot = slots.get(a) ?? 0;
                    slots.set(a, slot + 1);
                } else if (riddle !== undefined) root = await track(riddleRoot(secret, opensWith));
                if (disposed) return;
                const key = deriveKey(root, slot);
                // Where this gift is: from the same values the link is written from (`common`), and its own key.
                const place = placeOf(common, key);
                const link = one ? undefined : encodeLink({ ...common, secret, ...(riddle !== undefined && !draft.riddleHide ? { spot: place.hash } : {}) }, location.origin);
                gifts.push({ name: keepableName(row.name) ?? '', key, place, sats: row.sats + covered, ...(link !== undefined ? { link } : {}), ...(own ? { own: true } : {}) });
            }
            // Two gifts at one address would be one gift: each row has its own secret, answer or slot, and it is refused if it ever happens.
            if (new Set(gifts.map(g => g.place.address)).size !== gifts.length) throw new Error('Two gifts share a key');
            const made: MadeBatch = {
                kind: open ? 'open' : one ? 'answers' : 'links',
                gifts,
                // One link for all carries no address: there are several.
                // Locked, and unless the giver hides it, the link names where every gift is, so that a page can say how
                // many are left. (With no riddle the link itself gives every gift's key: it has no need to name them.)
                // More than nine behind one link with no riddle: the link says how many (tag 0x04), and only then.
                ...(one ? { link: encodeLink({ ...common, secret: shared!, many: true, ...(open || draft.riddleHide ? {} : { spots: gifts.map(g => g.place.hash) }), ...(big ? { rootCount: gifts.length } : open && gifts.length > REQUEST_MAX ? { count: gifts.length } : {}) }, location.origin) } : {}),
                wrapper,
                ...(recipe !== undefined ? { recipe } : {}),
                ...(text !== '' ? { wish: text } : {}),
                ...(riddle !== undefined ? { riddle } : {}),
                ...(covered > 0n ? { feeCovered: covered } : {}),
                ...(draft.withToken || tokenOnly ? { withToken: true } : {}),
                ...(tokenOnly ? { tokenOnly: true } : {}),
                at: Date.now(),
                saved: false,
                opened: false,
            };
            if (gs !== null && 'choice' in gs && kit !== null) {
                // The gifts are the root link's, made above exactly as a plain shared link's are. Now a second
                // secret, fresh at this press, seals their keys for the guard (`guardGiver.ts`). Nothing is funded
                // before the guard holds them and the posted link is seen to open every one.
                submitWhy.textContent = t('guard.asking');
                // What went wrong is said in place of the Create button, with what can be done (`guardStep`).
                return void (await kit.guardStep({
                    attempt: track(kit.prepareGuarded({ m: shared!, keys: gifts.map(g => g.key), password: gs.password, choice: gs.choice, link: { wrapper, recipe, wish: text === '' ? undefined : text }, origin: location.origin })),
                    plain: made,
                    road: ctx.guard,
                    gone: () => disposed,
                    host: finishHost,
                    made: b => {
                        setBatch(b);
                        madeBatch();
                    },
                    failed: () => form.classList.add('is-confirming'),
                    back: () => {
                        working = false;
                        showSubmit();
                    },
                }));
            }
            setBatch(made);
        } catch {
            working = false;
            if (disposed) return;
            errBox.textContent = t('create.error');
            showSubmit();
            return;
        }
        madeBatch();
    }

    /** A batch is made and held (`setBatch`): the form is emptied and the screen that funds it comes up. */
    function madeBatch(): void {
        working = false;
        draft.amount = '';
        draft.tokenOnly = false;
        draft.amountWas = null;
        draft.coverFee = coversFee();
        draft.withToken = false;
        draft.wish = '';
        draft.riddleOn = false;
        draft.riddleHide = false;
        draft.showAmount = showAmountPref();
        draft.question = '';
        draft.answer = '';
        draft.people = [];
        draft.peopleOpen = false;
        draft.oneLink = oneLinkPref();
        resetGuard();
        draft.split = null;
        draft.peopleWas = null;
        clearTimed();
        ctx.nav.toCreated();
    }

    /** Several gifts, read back before they are made: who, how much, and each answer that is a row's own. */
    function showConfirmBatch(rowSats: readonly bigint[]): void {
        const sig = tableSig();
        const covered = draft.coverFee && !draft.tokenOnly ? fee() : 0n;
        const total = rowSats.reduce((a, b) => a + b + covered, 0n);
        const one = people.one();
        // A guarded link: how the gifts will be handed out, in words, and what it does and does not promise.
        const guarded = people.guarded();
        const gs = people.guardState();
        const kit = people.guardKit();
        const rule = guarded && kit !== null && gs !== null && 'choice' in gs ? kit.ruleOf(gs.choice, gs.password) : null;
        // That its time is near, if it is: the panel keeps this line right for as long as the read-back stands.
        const soon = people.guardSoon();
        const guardLines: HTMLElement[] = rule !== null && kit !== null ? kit.readBack(rule, soon) : [];
        const hold = holdButton({
            label: t('create.confirm.hold'),
            again: t('create.confirm.again'),
            twoPress: prefersReducedMotion(),
            onDone: () => {
                // Made from the form as it now stands: it must still be valid, and still what was read back.
                const v = validate();
                // (The time is in what was read back; held against the limits again at this press, it must still stand.)
                if (!v.multi || v.rowSats === null || v.rowSats.length < 2 || !v.wishOk || !v.riddleOk || v.opensAt === null || !v.guardOk || tableSig() !== sig) return showSubmit();
                void createBatch(v.rowSats, v.opensAt);
            },
        });
        const back = h('button', { type: 'button', class: 'btn btn-quiet btn-back', onclick: showSubmit }, t('create.confirm.cancel'));
        const anyOwn = draft.riddleOn && people.rows().some(r => normaliseAnswer(r.answer) !== '');
        /** The answer a row opens with: its own, or the one all share. */
        const opensWith = (r: { answer: string }): string => normaliseAnswer(r.answer) || normaliseAnswer(answer.value);
        /** How many rows open with this row's answer. */
        const sameAs = (i: number): number => people.rows().filter(r => opensWith(r) === opensWith(people.rows()[i]!)).length;
        // Too many to list: the read-back says what they come to in a few lines (`bigGiver.ts`), and lists no gift.
        const big = people.big() && kit !== null;
        const lines = (big ? [] : people.rows()).map((r, i) => {
            const own = draft.riddleOn && normaliseAnswer(r.answer) !== '';
            return h(
                'li',
                { class: 'confirm-row' },
                h('span', { class: 'confirm-who' }, keepableName(r.name) ?? t('people.nth', { n: i + 1 })),
                // The gift itself, as typed; the fee the giver adds is said once, with the total.
                h('span', { class: 'confirm-amt mono' }, `${formatXec(rowSats[i]!, lang)} XEC`),
                own ? h('span', { class: 'confirm-ans' }, t('people.confirm.answer', { answer: normaliseAnswer(r.answer) })) : draft.riddleOn ? h('span', { class: 'confirm-ans' }, t('people.confirm.shared')) : null,
                // One link for all: a row whose answer another row has too is one of several gifts behind that answer.
                one && draft.riddleOn && sameAs(i) > 1 ? h('span', { class: 'confirm-ans' }, t('people.confirm.slot', { n: sameAs(i) })) : null,
            );
        });
        // A long list is read back ten rows at first, then 25 more at each press. The count and the total (in the body
        // line and the last row), and the wrapper's price, are always in view; the press still holds every row
        // (`tableSig`), shown or not.
        const firstRows = lines.length > READBACK_FIRST ? READBACK_FIRST : lines.length;
        const moreLines = h('button', { type: 'button', class: 'btn btn-quiet btn-small confirm-more' });
        // While rows are folded away the read-back says so, under its first line: the giver knows there is more to read.
        const folded = h('p', { class: 'note confirm-folded' });
        const paintMore = (shown: number): void => {
            moreLines.hidden = shown >= lines.length;
            folded.hidden = moreLines.hidden;
            folded.textContent = moreLines.hidden ? '' : t(lines.length - shown === 1 ? 'people.confirm.folded1' : 'people.confirm.folded', { k: lines.length - shown });
            moreLines.textContent = t('sent.group.more', { n: Math.min(READBACK_STEP, lines.length - shown) });
        };
        let shownRows = firstRows;
        paintMore(shownRows);
        moreLines.addEventListener('click', () => {
            const from = shownRows;
            shownRows = Math.min(shownRows + READBACK_STEP, lines.length);
            for (const li of lines.slice(from, shownRows)) totalRow.before(li);
            paintMore(shownRows);
            // The keyboard goes on from the first new row (a list item takes focus only for this).
            lines[from]?.setAttribute('tabindex', '-1');
            lines[from]?.focus({ preventScroll: true });
        });
        const chosen = shelfById(draft.wrapper);
        const offer = chosen ? offerOf({ id: chosen.id }) : ({ kind: 'free' } as const);
        const totalRow = h(
            'li',
            { class: 'confirm-row confirm-total' },
            h('span', { class: 'confirm-who' }, t('people.confirm.total')),
            h('span', { class: 'confirm-amt mono' }, `${formatXec(total, lang)} XEC`),
            covered > 0n ? h('span', { class: 'confirm-ans' }, t('people.confirm.fee', { fee: formatXec(covered * BigInt(rowSats.length), lang) })) : null,
        );
        // Answers that are a row's own are shown here for the last time: the press waits for the giver to say they are written down.
        const wrote = h('input', { id: 'f-wrote', class: 'check-box', type: 'checkbox' });
        const wroteRow = anyOwn ? h('label', { class: 'check', for: 'f-wrote' }, wrote, h('span', null, t('people.confirm.wrote'))) : null;
        if (anyOwn) {
            hold.disabled = true;
            wrote.addEventListener('change', () => (hold.disabled = !wrote.checked));
        }
        finishHost.replaceChildren(
            h(
                'div',
                { class: 'confirm-step', role: 'group', 'aria-label': t('create.confirm.title') },
                label(t('create.confirm.title')),
                h('p', { class: 'confirm-body' }, t(big ? 'people.confirm.big' : 'people.confirm.body', { n: rowSats.length, total: formatXec(total, lang), wrapper: nameOf(shelfById(draft.wrapper)) })),
                folded,
                // What they come to, as typed: the box the rows' place holds on the create step.
                big ? kit!.bigSummary(rowSats, draft.split) : null,
                h('ol', { class: 'confirm-list' }, ...lines.slice(0, firstRows), totalRow),
                moreLines,
                // A paid wrapper: its price, once, beside the total of the gifts (the total above is the gifts and their fee).
                offer.kind === 'paid' ? h('p', { class: 'note confirm-price' }, t('people.confirm.price', { price: formatXec(offer.sats, lang), all: formatXec(total + offer.sats, lang) })) : null,
                // One link for all: what that costs is read once more before the press, and (with no riddle) how the gifts are handed out.
                one && !guarded ? h('p', { class: 'warning' }, t(draft.riddleOn ? 'people.one.lock' : 'people.one.warn')) : null,
                // Beside that warning, the way to a link the guard hands out: back to the options, with it chosen.
                // (Not at all where this page does not offer guarded links: `core/gate.ts`.)
                one && !guarded && guardedLinks() && people.guardWhyNot() === null
                    ? h(
                          'button',
                          {
                              type: 'button',
                              class: 'btn btn-secondary btn-small confirm-guard',
                              onclick: () => {
                                  // Back to the form first: the question and its answer are brought into view there.
                                  showSubmit();
                                  people.chooseGuard();
                              },
                          },
                          t('guard.switch'),
                      )
                    : null,
                one && draft.riddleOn && people.rows().some((_, i) => sameAs(i) > 1) ? h('p', { class: 'warning' }, t('people.one.same')) : null,
                one && !guarded && !draft.riddleOn ? h('p', { class: 'note' }, t('people.one.open')) : null,
                ...guardLines,
                // More than nine: how many payments, and a paid wrapper's price in each of them.
                draft.tokenOnly ? h('p', { class: 'note' }, t('create.tokenonly.note', { min: formatXec(FLOOR_SATS, lang) })) : null,
                ...timedLines(),
                ...shownLines(),
                anyOwn ? h('p', { class: 'warning danger' }, t('people.confirm.answers')) : null,
                wroteRow,
                hold,
                back,
            ),
        );
        form.classList.add('is-confirming');
        (anyOwn ? wrote : hold).focus();
    }

    /** The time of a timed gift, read back before the press: the two lines every screen says, and about which block. */
    function timedLines(): HTMLElement[] {
        const at = lockTime();
        if (at === undefined || at === null) return [];
        const tip = timed?.tip() ?? null;
        return [
            h('p', { class: 'confirm-timed strong' }, t('timed.certain.you', { time: fmtWhen(at) })),
            h('p', { class: 'note' }, aroundLine(at)),
            ...(tip ? [h('p', { class: 'note mono' }, blocksLine(tip, at))] : []),
            ...(draft.riddleOn ? [h('p', { class: 'note' }, `${t('create.timed.riddle.label')}: ${t(draft.riddleWaits ? 'create.timed.riddle.wait' : 'create.timed.riddle.any')}`)] : []),
        ];
    }

    /** One line of the read-back: that the link will show the amount to anyone who sees it. */
    function shownLines(): HTMLElement[] {
        return showsAmount() ? [h('p', { class: 'note confirm-show' }, t('create.show.read'))] : [];
    }

    function showSubmit(): void {
        finishHost.replaceChildren(submit, whyBtn, submitWhy);
        form.classList.remove('is-confirming');
        validate();
    }

    /** The question, in place of the Create button: the amount restated, the truths in view, and a held press. */
    function showConfirm(sats: bigint, covered: bigint): void {
        const name = nameOf(shelfById(draft.wrapper));
        const readBack = lockTime();
        const waits = draft.riddleWaits;
        const shown = showsAmount();
        const hold = holdButton({
            label: t('create.confirm.hold'),
            again: t('create.confirm.again'),
            twoPress: prefersReducedMotion(),
            onDone: () => {
                // The form stays editable under the question. The gift is made from the form as it now stands, so it must
                // still be valid (a changed riddle answer still matches its repeat) and the amount must be the one confirmed.
                const v = validate();
                const amt = oneAmount(v);
                // And the time must be the one read back, still within the limits at this press.
                if (amt === null || !v.wishOk || !v.riddleOk || funded(amt) !== sats || v.opensAt === null || v.opensAt !== readBack || draft.riddleWaits !== waits || showsAmount() !== shown) return showSubmit();
                void create(sats, covered, v.opensAt);
            },
        });
        const back = h('button', { type: 'button', class: 'btn btn-quiet btn-back', onclick: showSubmit }, t('create.confirm.cancel'));
        finishHost.replaceChildren(
            h(
                'div',
                { class: 'confirm-step', role: 'group', 'aria-label': t('create.confirm.title') },
                label(t('create.confirm.title')),
                h('p', { class: 'confirm-body' }, t('create.confirm.body', { amount: formatXec(sats, lang), wrapper: name })),
                // The figure is what will be paid in: when the giver covers the fee it is more than what was typed, and says why.
                covered > 0n ? h('p', { class: 'confirm-ans' }, t('people.confirm.fee', { fee: formatXec(covered, lang) })) : null,
                ...timedLines(),
                ...shownLines(),
                hold,
                back,
            ),
        );
        form.classList.add('is-confirming');
        hold.focus();
    }

    const form = h(
        'form',
        {
            class: 'create-form',
            novalidate: true,
            onsubmit: (e: Event) => {
                e.preventDefault();
                tried = true;
                const v = validate();
                if (working || !v.wishOk || !v.riddleOk || v.opensAt === null || !v.guardOk) return;
                // The block line of the read-back is made from the tip as it is now.
                timed?.readTip();
                // Two rows or more: several gifts, always read back first.
                if (v.multi && v.rowSats !== null && v.rowSats.length >= 2) return showConfirmBatch(v.rowSats);
                const sats = oneAmount(v);
                if (sats === null) return;
                const total = funded(sats);
                if (needsConfirm(total)) showConfirm(total, total - sats);
                else void create(total, total - sats, undefined);
            },
        },
        layout({
            kind: 'create',
            plate: showroom,
            head: [
                backBtn,
                h('h1', null, t('create.title')),
            ],
            body: [
                peoplePanel,
                picker,
                amountBeat,
                h('div', { class: 'beat field' }, h('label', { class: 'label', for: 'f-wish' }, t('create.wish.label')), wish, meter, wishCount),
                options,
                truths,
                showRow,
                confirmRow,
                errBox,
                finishHost,
            ],
        }),
    );
    root.append(h('section', { class: 'screen screen-create' }, form));
    // The option was open before the screen was drawn again (a change of language): its panel comes back.
    if (draft.timedOn) loadTimed();
    validate();
    return () => {
        disposed = true;
        clearTimeout(storyNote);
        closeStory();
        people.stop();
        timed?.stop();
        seen?.disconnect();
        for (const c of cases) c.card?.destroy();
        // The tune of a preview does not follow the giver to the next screen.
        if (previewing) score.stop();
        show?.destroy();
    };
}
