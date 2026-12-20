import { DEFAULT_WRAPPER, FIRST_WRAPPER } from '../core/limits';
import { SHELF as WRAPPERS } from '../wrappers/shelf';
import { coversFee, oneLinkPref, showAmountPref } from './prefs';

/** The answers of a guarded link's end: none, a length after the start (`END_PRESETS`), or a date and time. */
export type EndChoice = 'none' | '1h' | '3h' | '1d' | '3d' | '7d' | 'pick';

/**
 * The giver's choices for a guarded link, as they stand in the form: when the gifts go out (`at` is what stands in the
 * date-and-time field; `k` gifts every `every` minutes for rounds), the draw at the start (`window` seconds, 0 for
 * none), how many gifts one network may have, how long a handed gift is kept for its receiver (`hold` seconds; the
 * usual 900 is the rule's field left out), the password (asked for when `pwOn`), and what anyone with the posted
 * link may see of the gifts (`board`: every gift unless the giver chooses fewer; `count` is the counts only, the rule's
 * field left out, as it is on a link too big for a board). Texts are kept as typed.
 * `each`, `after`: with rounds, the number for a network counted for each round, and what is left after them free for
 * all, or handed to nobody new. `seat`: one gift for a browser, or no limit beside the number per network.
 * `end`: without rounds, when nobody new is handed a gift: none, a length after the start, or the date and time that
 * stands in `endAt`. It starts at three days for every new link, and is never kept for the next one.
 * `early`: at a set time with a draw, how many seconds ahead of it names are taken; 0 for none.
 * `fresh`: nothing chosen yet for this gift, so the panel may start from the choices the giver kept last time.
 */
export const freshGuard = (): { when: 'now' | 'at' | 'drip'; at: string; k: string; every: string; window: number; perNet: string; hold: 60 | 180 | 900 | 1800 | 3600; pwOn: boolean; password: string; board: 'count' | 'given' | 'all'; each: 'link' | 'round'; after: 'stay' | 'free' | 'stop'; seat: 'one' | 'any'; end: EndChoice; endAt: string; early: 0 | 1800 | 3600 | 7200 | 10800 | 21600 | 43200 | 86400; fresh: boolean } => ({ when: 'now', at: '', k: '3', every: '10', window: 0, perNet: '3', hold: 900, pwOn: false, password: '', board: 'all', each: 'link', after: 'stay', seat: 'one', end: '3d', endAt: '', early: 0, fresh: true });

/**
 * What the person has typed on the create step, kept so a language switch does not empty the form. Never the secret.
 * `coverFee` starts as the giver last left it (`prefs.ts`): on, unless they switched it off.
 * `recipe` is how they dressed the chosen wrapper (`core/recipe.ts`), in its one spelling; empty for the wrapper as it is.
 * `people` are the rows of "several people" (a name, an amount, an answer of their own), `peopleOpen` whether that
 * table stands in for the one amount, `oneLink` whether all of them share one link, `split` how the rows' amounts were
 * last shared out of the total (null once a row was typed by hand). `guarded` and `guard`: the one link is handed out by
 * the guard, and how.
 */
export const draft = {
    amount: '',
    wish: '',
    wrapper: '',
    riddleOn: false,
    riddleHide: false,
    /** "Show the amount before opening": the link carries tag 0x03. Each new gift starts from the giver's remembered choice (`gift.show`), off by default. */
    showAmount: showAmountPref(),
    question: '',
    answer: '',
    tokenOnly: false,
    /** The amount that stood in the box when "token only" was switched on, to put back when it is switched off. */
    amountWas: null as string | null,
    coverFee: coversFee(),
    withToken: false,
    recipe: '',
    people: [] as { name: string; amount: string; answer: string }[],
    peopleOpen: false,
    oneLink: oneLinkPref(),
    /** The one link is a guarded one (`core/guard`). Never remembered between visits: each gift starts without it. */
    guarded: false,
    guard: freshGuard(),
    split: null as 'even' | 'random' | null,
    /** The rows' amounts as they stood when "token only" fixed them at the least amount, to put back when it is switched off. */
    peopleWas: null as { amounts: string[]; split: 'even' | 'random' | null } | null,
    /** The options open on the create step, in the order they were opened: their panels stand in that order. */
    optOrder: [] as ('people' | 'token' | 'riddle' | 'timed')[],
    /** "Open at a set time" is on; `when` is what stands in its date-and-time field; `riddleWaits` the giver's choice that a riddle is asked only once the time has come. */
    timedOn: false,
    when: '',
    riddleWaits: false,
};

/**
 * The password's repeat as typed in its second box: memory only, never in storage, so that a new drawing of the screen
 * (a change of language) does not empty the box. Forgotten with the password (emptied, "no", back to the defaults) and
 * when a new gift starts.
 */
export const guardRepeat = { text: '' };

/** Put the guarded link's choices back as a new gift starts with them. The object stays the same one: a panel holds it. */
export function resetGuard(): void {
    draft.guarded = false;
    Object.assign(draft.guard, freshGuard());
    guardRepeat.text = '';
}

/** The wrapper the shop handed over (or the last one picked on the create step). */
export function chooseWrapper(id: string): void {
    if (!WRAPPERS.some(w => w.id === id)) return;
    // A look was chosen on a wrapper, seen on it: another wrapper starts as its maker left it.
    if (draft.wrapper !== id) draft.recipe = '';
    draft.wrapper = id;
}
export function chosenWrapper(): string {
    return draft.wrapper && WRAPPERS.some(w => w.id === draft.wrapper) ? draft.wrapper : (WRAPPERS.some(w => w.id === FIRST_WRAPPER) ? FIRST_WRAPPER : (WRAPPERS[0]?.id ?? DEFAULT_WRAPPER));
}
