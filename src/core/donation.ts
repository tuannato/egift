/*
 * Where a voluntary donation to eGift goes: read only by the support page on the shop (`ui/support.ts`). In a file of
 * its own, apart from `project.ts`, so that it ships only with that page and never in the page every visitor loads
 * first. It is a different address from the project's (`project.ts`), and nothing that reads prices or fees ever reads
 * it: a donation is never a price, a fee or a stamp, and it unlocks nothing. README.md and docs/security.md name the
 * same address, and a test holds all three together, so that changing it is a visible edit in three places.
 */
export const SUPPORT_ADDRESS = 'ecash:qpx5prg4egjlzyke989u3n8vj46996y59cavnw7vzp';
