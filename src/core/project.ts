/*
 * The project's own address: every paid wrapper's price is paid here (`src/wrappers/prices.ts`), and so is the server's
 * fee for a guarded link where one is due (`bip21.ts`). In a file of its own, with nothing imported, so that the page,
 * the price table and the server read the one spelling. The server keeps its 20-byte hash
 * (`server/guard/fee.ts`), and a test holds the two against each other.
 */
export const PROJECT_ADDRESS = 'ecash:qr38yephwnwfv5pp0r6w7hxcp25607keg5uratxner';
