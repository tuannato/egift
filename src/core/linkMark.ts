import { sha256 } from '@noble/hashes/sha2.js';

/**
 * A short mark of a guarded link, made from public data only: the first gift's place script (on the chain once that
 * gift is funded). Eight hexadecimal characters: enough for a giver's page to tell two of its own links of the same
 * size apart. It opens nothing, and nothing can be found from it that the chain does not already show.
 */
export function linkMark(firstScriptHex: string): string {
    const hex = firstScriptHex.toLowerCase();
    const bytes = new Uint8Array(hex.length >> 1);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
    return [...sha256(bytes).slice(0, 4)].map(b => b.toString(16).padStart(2, '0')).join('');
}
