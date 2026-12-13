import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROJECT_ADDRESS } from './project';
import { SUPPORT_ADDRESS } from './donation';
import { parseEcashAddress } from './address';
import { offerOf } from '../wrappers/meta';
import { SHELF } from '../wrappers/shelf';
import { PROJECT_PKH_HEX } from '../../server/guard/fee';

const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

describe('the donation address', () => {
    it('is pinned, and is a plain key address in its one spelling', () => {
        expect(SUPPORT_ADDRESS).toBe('ecash:qpx5prg4egjlzyke989u3n8vj46996y59cavnw7vzp');
        const parsed = parseEcashAddress(SUPPORT_ADDRESS);
        expect(parsed).not.toBeNull();
        expect(parsed!.type).toBe('p2pkh');
        expect(parsed!.address).toBe(SUPPORT_ADDRESS);
    });

    it('is never the address that receives prices and fees: by its hash, not only by its spelling', () => {
        const support = parseEcashAddress(SUPPORT_ADDRESS)!;
        const project = parseEcashAddress(PROJECT_ADDRESS)!;
        expect(hex(support.hash)).not.toBe(hex(project.hash));
        // The server knows the fee's address by its hash: that is not the donation address either.
        expect(hex(support.hash)).not.toBe(PROJECT_PKH_HEX);
        // No wrapper's price is paid to it.
        for (const def of SHELF) {
            const offer = offerOf(def);
            if (offer.kind === 'paid') expect(hex(parseEcashAddress(offer.payTo)!.hash), def.id).not.toBe(hex(support.hash));
        }
    });

    it('the README and the security notes name the same address, so a copy of the page with another one can be caught', () => {
        for (const doc of ['README.md', 'docs/security.md']) {
            // The passage about donations (up to the next blank line or list item), not the whole document: another
            // address may be named honestly elsewhere, for another purpose.
            const text = readFileSync(join(process.cwd(), doc), 'utf8');
            const at = text.search(/donation/i);
            expect(at, doc).toBeGreaterThan(-1);
            const start = text.lastIndexOf('\n- ', at);
            const next = text.slice(at).search(/\n(?:- |\n)/);
            const passage = text.slice(start, next < 0 ? undefined : at + next);
            const named = passage.match(/ecash:q[0-9a-z]{41}/g) ?? [];
            expect(named, doc).toEqual([SUPPORT_ADDRESS]);
        }
    });
});
