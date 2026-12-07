/*
 * The network name of a client address, for the hosted guard (`../ports.ts`, point 12). The guard counts by this
 * name, and a record keeps a keyed hash of it for as long as the link lives, so every address has exactly one
 * name and the spelling made here never changes: `net.test.ts` pins it with a table.
 *
 * An IPv4 address is its own name, `a.b.c.d`. An IPv6 address is named by its first 64 bits: its first four
 * groups in lower-case hexadecimal without leading zeros, and the fixed ending `::/64`. An IPv4 address written
 * as IPv6 (`::ffff:a.b.c.d`) has the IPv4 name. The ending keeps the two kinds of name apart. Anything that is
 * not one plain address has no name (null), and the handler then answers without asking the guard.
 */

/** The longest text an address can be (IPv6 in full with a dotted quad at its end). */
const ADDRESS_MAX = 45;
/** The ending of every IPv6 name. */
const V6_ENDING = '::/64';

/** One decimal octet as it is written in a dotted quad: 0 to 255, with no leading zero. */
function octetOf(text: string): number | null {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(text)) return null;
    const n = Number(text);
    return n <= 255 ? n : null;
}

/** The four octets of a strict dotted quad, or null. */
function quadOf(text: string): [number, number, number, number] | null {
    const parts = text.split('.');
    if (parts.length !== 4) return null;
    const a = octetOf(parts[0]!);
    const b = octetOf(parts[1]!);
    const c = octetOf(parts[2]!);
    const d = octetOf(parts[3]!);
    return a === null || b === null || c === null || d === null ? null : [a, b, c, d];
}

/** The IPv4 name, or null for the address of all zeros, which is nobody's. */
function v4Name(q: readonly [number, number, number, number]): string | null {
    return q[0] === 0 && q[1] === 0 && q[2] === 0 && q[3] === 0 ? null : `${q[0]}.${q[1]}.${q[2]}.${q[3]}`;
}

/**
 * One side of an IPv6 address (all of it, or what stands before or after `::`) as 16-bit groups. Only the very
 * end of an address may be a dotted quad, which is two groups: `quadAtEnd` says whether this side holds that end.
 */
function groupsOf(side: string, quadAtEnd: boolean): number[] | null {
    if (side === '') return [];
    const parts = side.split(':');
    const groups: number[] = [];
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i]!;
        if (quadAtEnd && i === parts.length - 1 && part.includes('.')) {
            const q = quadOf(part);
            if (q === null) return null;
            groups.push(q[0] * 256 + q[1], q[2] * 256 + q[3]);
        } else {
            if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null;
            groups.push(parseInt(part, 16));
        }
    }
    return groups;
}

/** The eight groups of an IPv6 address in any legal spelling, or null. */
function v6Of(text: string): number[] | null {
    const sides = text.split('::');
    if (sides.length > 2) return null;
    if (sides.length === 1) {
        const all = groupsOf(text, true);
        return all !== null && all.length === 8 ? all : null;
    }
    const head = groupsOf(sides[0]!, false);
    const tail = groupsOf(sides[1]!, true);
    if (head === null || tail === null) return null;
    // `::` stands for one group of zeros at the least.
    const zeros = 8 - head.length - tail.length;
    if (zeros < 1) return null;
    return [...head, ...new Array<number>(zeros).fill(0), ...tail];
}

/**
 * The network name of a client address, or null when the text is not one plain IPv4 or IPv6 address: with a
 * zone, brackets, a port, a list, a blank, too long, or the address of all zeros.
 */
export function netOf(address: string | null | undefined): string | null {
    if (typeof address !== 'string' || address.length === 0 || address.length > ADDRESS_MAX) return null;
    if (!address.includes(':')) {
        const q = quadOf(address);
        return q === null ? null : v4Name(q);
    }
    const g = v6Of(address);
    if (g === null) return null;
    if (g.every(n => n === 0)) return null;
    // An IPv4 address written as IPv6: eighty bits of zeros, sixteen of ones, then the address.
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
        return v4Name([g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255]);
    }
    return `${g[0]!.toString(16)}:${g[1]!.toString(16)}:${g[2]!.toString(16)}:${g[3]!.toString(16)}${V6_ENDING}`;
}
