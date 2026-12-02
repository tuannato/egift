/**
 * The page's door to the signing library. `vite.config.ts` points every `import … from 'ecash-lib'` here (TypeScript
 * still reads the package's own types), so the bundle carries only the library files the page uses, not the whole
 * package index (PSBT, HD wallets, mnemonics, payment requests, blind Schnorr, Pedersen, signed messages, …).
 *
 * The order is the library's own: its `index.js` first runs `initWasm.js` (load the compiled core, then hand it to
 * `ecc.js`, `hash.js` and `publicKeyCrypto.js`), and only then reads anything else. The first line here does the
 * same, before any of the files below is evaluated. The package marks `initWasm.js` as its one file with side
 * effects, so the bundler keeps this bare import. Each name comes from the one file that defines it, the same
 * file `index.js` takes it from, so a class here is the very class the library's own files use (`instanceof` holds).
 *
 * A name the page imports from 'ecash-lib' and this file lacks fails the build and the tests; `ecashLib.test.ts`
 * also checks the list against every such import in `src`.
 */
import 'ecash-lib/dist/initWasm.js';

export { Address } from 'ecash-lib/dist/address/address.js';
export { Ecc } from 'ecash-lib/dist/ecc.js';
export { sha256d, shaRmd160 } from 'ecash-lib/dist/hash.js';
export { fromHex, toHex, toHexRev } from 'ecash-lib/dist/io/hex.js';
export { strToBytes } from 'ecash-lib/dist/io/str.js';
export { pushBytesOp, pushNumberOp } from 'ecash-lib/dist/op.js';
export { OP_CHECKLOCKTIMEVERIFY, OP_CHECKSIG, OP_DROP, OP_RETURN } from 'ecash-lib/dist/opcode.js';
export { Script } from 'ecash-lib/dist/script.js';
export { ALL_BIP143 } from 'ecash-lib/dist/sigHashType.js';
export { P2PKHSignatory, flagSignature } from 'ecash-lib/dist/signatories.js';
export type { Signatory } from 'ecash-lib/dist/signatories.js';
export { alpSend } from 'ecash-lib/dist/token/alp.js';
export { parseAlp } from 'ecash-lib/dist/token/alp.parse.js';
export { emppScript, parseEmppScript } from 'ecash-lib/dist/token/empp.js';
export { slpSend } from 'ecash-lib/dist/token/slp.js';
export { parseSlp } from 'ecash-lib/dist/token/slp.parse.js';
export { Tx } from 'ecash-lib/dist/tx.js';
export { TxBuilder, calcTxFee } from 'ecash-lib/dist/txBuilder.js';
