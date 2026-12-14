/**
 * Everything beyond the shop, as one piece the page fetches on its own: the
 * screen that opens and sweeps a gift, the signing library and the chain
 * client. The shop (the shelf of wrappers) needs none of it, and a visitor
 * who only looks never waits for it. The giver's screens (the create step and
 * the screen after it) are a piece of their own, fetched from here only when
 * a gift is being made: a gift's recipient never downloads them.
 */
export { createChronikChain } from './core/chain/chronik';
export { mountPackage } from './ui/screens/package';
// The giver's screens, fetched from here so that what they share with this piece stays in it and only their own code
// is a second file. Asked for through this piece only (`src/main.ts`), never imported by the shop's own files.
export const giver = (): Promise<typeof import('./ui/screens/giver')> => import('./ui/screens/giver');
// The recovery file's download button, for the card of a guarded batch sent: named in one place only (`timedFund.ts`).
export { recoveryGet } from './ui/timedFund';
// The giver's take-all on "Gifts sent", in a file of its own: fetched from here, so that what it shares with this piece
// stays here and only its own code is a second file, which a gift's recipient never fetches.
export const sentTakeAll = (): Promise<typeof import('./ui/sentTakeAll')> => import('./ui/sentTakeAll');
// Nothing reads this export. It keeps the payment request's file whole: the roads of a payment request (`core/roads.ts`)
// are then needed by this piece itself, and the bundler keeps them in one file with the QR and copying code, the file
// the support page shares (`vite.config.ts`). Without it that file splits in two, and the build's budget fails on the
// support page and the receivers' boards.
export { roads } from './core/roads';
