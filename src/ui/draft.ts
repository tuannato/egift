import { DEFAULT_WRAPPER, FIRST_WRAPPER } from '../core/limits';
import { SHELF as WRAPPERS } from '../wrappers/shelf';
import { coversFee, oneLinkPref, showAmountPref } from './prefs';

/**
 * What the person has typed on the create step, kept so a language switch does not empty the form. Never the secret.
 * `coverFee` starts as the giver last left it (`prefs.ts`): on, unless they switched it off.
 * `recipe` is how they dressed the chosen wrapper (`core/recipe.ts`), in its one spelling; empty for the wrapper as it is.
 * `people` are the rows of "several people" (a name, an amount, an answer of their own), `peopleOpen` whether that
 * table stands in for the one amount, `oneLink` whether all of them share one link, `split` how the rows' amounts were
 * last shared out of the total (null once a row was typed by hand).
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
