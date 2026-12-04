/*
 * The shape of one language's nickname list (`nick-<lang>.ts`), fetched with the receivers' board, one language at a
 * time. Types only: nothing here is code the page runs.
 *
 * A nickname is an adjective and an animal, in the language's own order and with the adjective's form that agrees
 * with the animal. The lists are in the same order in every language (`ANIMALS` in `../nicknames.ts`), so one wallet
 * is the same animal, with the same emoji, whatever the language.
 */

/** The panel's own words in this language (the board's other words are in the page's tables). */
export interface PanelWords {
    /** "{k} of {n} taken". */
    readonly taken: string;
    /** "{n} receivers", "1 receiver", "at least {n} receivers". */
    readonly many: string;
    readonly one: string;
    readonly least: string;
    /** The order of the rows: by amount ("largest first") or as taken (a link that hides its amounts). */
    readonly big: string;
    readonly order: string;
    /** The column of the nicknames. */
    readonly col: string;
    /** The mark on the reader's own row. */
    readonly you: string;
    /** While what some gifts' histories say is still being read. */
    readonly reading: string;
    /** A riddle link that does not list every gift: the board covers the gifts behind the answer only. */
    readonly riddle: string;
}

export interface NickWords {
    /**
     * The animals, in the shared order. A language whose adjectives agree with the noun writes its gender after a colon:
     * `:m`, `:f` or `:n` (none: the first form).
     */
    readonly animals: readonly string[];
    /** The adjectives, in the shared order: one form, or the forms for m/f(/n) apart by `/`. */
    readonly adjectives: readonly string[];
    /** `an`: adjective first ("Lazy Fox"); `na`: the animal first ("Cáo Lười", "Renard paresseux"). */
    readonly order: 'an' | 'na';
    /** What stands between the two words: a space, or nothing (th, ja, zh). */
    readonly join: string;
    readonly ui: PanelWords;
}
