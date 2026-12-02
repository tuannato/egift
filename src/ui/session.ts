import type { PackageKey, Place } from '../core';

/**
 * The package this page made, held ONLY in memory. A reload loses it, on
 * purpose: the Fund button exists only in the session that made the key.
 * Never written to any storage.
 */
export interface Made {
    readonly secret: Uint8Array;
    readonly key: PackageKey;
    /**
     * Where the create step means the gift to be, made from the values it held. The screen that funds the gift reads
     * the written link back and holds its place against this one before it offers anything to fund (`core/funding.ts`).
     */
    readonly place: Place;
    readonly link: string;
    readonly sats: bigint;
    readonly wrapper: string;
    /** How the giver dressed the wrapper: the recipe that is in the link. Absent for the wrapper as it is. */
    readonly recipe?: string;
    /** The giver's words, as typed: for the giver's own record of the gift. */
    readonly wish?: string;
    /** The question of the riddle lock, when the gift has one. The answer is not kept. */
    readonly riddle?: string;
    /** The giver means to give a token: the XEC is only what the recipient needs to take it home. */
    readonly tokenOnly?: boolean;
    /** The giver added this much on top of the gift, so the recipient's network fee is paid for. */
    readonly feeCovered?: bigint;
    /** The giver said the gift will also carry a token. */
    readonly withToken?: boolean;
    /** What the giver calls this gift, for their own record. Never in the link. */
    readonly name?: string;
    saved: boolean;
    /** The one chance to remember this gift without a press was spent: a record taken back out stays out. */
    autoSent?: boolean;
}

let made: Made | null = null;

export function setMade(m: Made): void {
    batch = null;
    made = m;
}
export function getMade(): Made | null {
    return made;
}
export function markSaved(): void {
    if (made) made.saved = true;
}
export function clearMade(): void {
    made = null;
}

/** One gift of a batch: its own key and amount, and what the giver calls it. */
export interface BatchGift {
    /** The giver's name for it, or '' (then its number stands for it). */
    readonly name: string;
    readonly key: PackageKey;
    /** Where the create step means this gift to be: held against what the written link gives before anything is funded. */
    readonly place: Place;
    /** What this gift is funded with (the fee the giver covers included). */
    readonly sats: bigint;
    /** Its own link. Absent when the whole batch shares one link (`MadeBatch.link`). */
    readonly link?: string;
    /** Locked with an answer of its own rather than the one all share. Only that it is so: never the answer. */
    readonly own?: boolean;
}

/**
 * Several gifts made by one press, held ONLY in memory, like `Made`. Three kinds:
 * - `links`: each gift has its own secret and its own link;
 * - `answers`: one secret and ONE link for all, locked with a riddle; each gift's key comes from that secret and
 *   the answer that opens it (its own, or the one all share), rows with one answer being that answer's gifts in turn;
 * - `open`: one secret and ONE link for all, with no riddle; the gifts are that secret's keys in the order listed,
 *   which is the order they are opened in.
 * The answers are not kept, here or anywhere.
 */
export interface MadeBatch {
    readonly kind: 'links' | 'answers' | 'open';
    readonly gifts: readonly BatchGift[];
    /** The one link of an `answers` or `open` batch. */
    readonly link?: string;
    readonly wrapper: string;
    readonly recipe?: string;
    readonly wish?: string;
    /** The question of the riddle lock, when the gifts have one. */
    readonly riddle?: string;
    /** What the giver added to EACH gift for the recipient's fee. */
    readonly feeCovered?: bigint;
    /** The giver said the gifts will also carry a token. */
    readonly withToken?: boolean;
    /** The giver means to give a token to each: the XEC of every gift is only what its recipient needs to take it home. */
    readonly tokenOnly?: boolean;
    /** When the batch was made: one time for all its records. */
    readonly at: number;
    saved: boolean;
    /** A wallet was opened with the request to fund the whole batch (one payment), and when, last. */
    opened: boolean;
    openedAt?: number;
    /** The token request a wallet was last opened with (token id and quantity), so the same one is asked about before it is sent again. */
    tokenSent?: string;
    /** More than `TOKEN_REQUEST_MAX` gifts: the same for each token request, by their order. */
    tokenSentParts?: (string | undefined)[];
    /**
     * The giver split the one payment into payments of up to nine (`SPLIT_MAX`), after a wallet refused it: for good.
     * Which of those a wallet was opened with, by their order, is `openedPays`.
     */
    split?: boolean;
    openedPays?: boolean[];
}

let batch: MadeBatch | null = null;

/** A batch takes the place of a single gift, and the other way round: one thing is "being made" at a time. */
export function setBatch(b: MadeBatch): void {
    made = null;
    batch = b;
}
export function getBatch(): MadeBatch | null {
    return batch;
}
export function clearBatch(): void {
    batch = null;
}
/** Something made in this tab is still held: its screen is the only way back to its keys. */
export function hasMade(): boolean {
    return made !== null || batch !== null;
}
