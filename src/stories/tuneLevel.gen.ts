// Written by scripts/tune-levels.mjs from the stories' figures. Do not edit by hand.

/** Per story: the trim in dB that brings its figures to the standard, and the signature of the figures it was measured on. */
export const STORY_TUNE_LEVEL: Readonly<Record<string, { readonly trim: number; readonly sig: string }>> = {
    "ecash": { trim: 0.4, sig: "1735e9f3" },
};
