/**
 * Everything beyond the shop, as one piece the page fetches on its own: the
 * screens that make, fund, open and sweep a gift, the signing library and the
 * chain client. The shop (the shelf of wrappers) needs none of it, and a
 * visitor who only looks never waits for it.
 */
export { createChronikChain } from './core/chain/chronik';
export { mountCreate, mountCreated, mountPackage } from './ui/screens/all';
// The recovery file's download button, for the card of a guarded batch sent: named in one place only (`timedFund.ts`).
export { recoveryGet } from './ui/timedFund';
// The giver's take-all on "Gifts sent", in a file of its own: fetched from here, so that what it shares with this piece
// stays here and only its own code is a second file, which a gift's recipient never fetches.
export const sentTakeAll = (): Promise<typeof import('./ui/sentTakeAll')> => import('./ui/sentTakeAll');
