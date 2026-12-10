/*
 * The server's fee for a new guarded link, where one is due. It is paid to the project's address
 * (`src/core/project.ts`), in the payment that funds the link's gifts. The guard knows the address by its hash only,
 * as it knows every place; a test holds this hash against the address itself.
 */
import { hex } from './wire';

/** The 20-byte hash of the project's address (`PROJECT_ADDRESS`), in hexadecimal. */
export const PROJECT_PKH_HEX = 'e272643774dc96502178f4ef5cd80aa9a7fad945';

/** The fee when no setting says otherwise, in XEC: for a link of 100 gifts or fewer, and for a bigger one. */
export const FEE_SMALL_XEC = 10_000;
export const FEE_BIG_XEC = 100_000;
/** The same in sats (1 XEC is 100 sats). */
export const FEE_SMALL_SATS = FEE_SMALL_XEC * 100;
export const FEE_BIG_SATS = FEE_BIG_XEC * 100;
/** From how full a cap, in percent, every new link of its kind pays the fee, when no setting says otherwise. */
export const SURGE_AT = 80;
/** From how full a cap, in percent, a link nobody opened (`opened` in guard.ts) a week after its start is forgotten. */
export const IDLE_AT = 80;

/** Is this hash the project's address? */
export const isProject = (pkh: Uint8Array): boolean => pkh.length === 20 && hex(pkh) === PROJECT_PKH_HEX;
