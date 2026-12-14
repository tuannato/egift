/**
 * Every screen beyond the shop in one place, for the tests that draw any of them. The page itself never loads this
 * file: it fetches the recipient's screen with the heavy piece and the giver's screens as a piece of their own
 * (`src/heavy.ts`, `src/main.ts`).
 */
export { mountCreate, mountCreated } from './giver';
export { mountPackage } from './package';
