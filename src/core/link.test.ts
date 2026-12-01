import { describe, expect, it } from 'vitest';
import { decodeFragment, encodeLink, newSecret, readFragment, wishBytes } from './link';
import { LOCK_MAX_TIME, LOCK_MIN_TIME, RIDDLE_MAX_BYTES, WISH_MAX_BYTES } from './limits';
import type { PackageLink } from './types';

const secret = Uint8Array.from({ length: 16 }, (_, i) => i * 7);
const tokenId = 'ab'.repeat(32);
const origin = 'https://egift.cash';

function frag(link: PackageLink): string {
    const url = encodeLink(link, origin);
    return url.slice(url.indexOf('#') + 1);
}

/** Tiny deterministic PRNG so a failing fuzz case can be replayed. */
function rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

describe('newSecret', () => {
    it('gives 16 fresh bytes', () => {
        const a = newSecret();
        const b = newSecret();
        expect(a).toBeInstanceOf(Uint8Array);
        expect(a.length).toBe(16);
        expect(a).not.toEqual(b);
    });
});

describe('encodeLink / decodeFragment', () => {
    it('writes the documented grammar', () => {
        const url = encodeLink({ version: 1, secret: new Uint8Array(16), wrapper: 'lixi' }, origin + '/');
        expect(url).toBe('https://egift.cash/lixi/#1.0.AAAAAAAAAAAAAAAAAAAAAA.lixi');
    });

    it('round-trips every combination of optional fields', () => {
        for (let flags = 0; flags < 8; flags++) {
            const link: PackageLink = {
                version: 1,
                secret,
                wrapper: 'red-envelope-2',
                ...(flags & 1 ? { item: { tokenId, maxSats: 2_100_000_000_000_000n } } : {}),
                ...(flags & 2 ? { recipe: 'Ab_9-z' } : {}),
                ...(flags & 4 ? { wish: 'Chúc mừng năm mới 🧧' } : {}),
            };
            const f = frag(link);
            expect(f.split('.')[1]).toBe(String(flags));
            const back = decodeFragment('#' + f);
            expect(back).toEqual(link);
            expect(decodeFragment(f)).toEqual(link);
            expect(frag(back!)).toBe(f);
        }
    });

    it('stores the wish trimmed and NFC-normalised', () => {
        const nfd = '  Chu\u0301c  \n';
        const back = decodeFragment(frag({ version: 1, secret, wrapper: 'lixi', wish: nfd }));
        expect(back?.wish).toBe('Chúc');
        expect(back?.wish).toBe('Chu\u0301c'.normalize('NFC'));
    });

    it('the-wish-is-capped-by-encoded-bytes', () => {
        // 60 three-byte characters = 180 bytes: fits; one more ASCII byte does not.
        const atLimit = 'ệ'.repeat(WISH_MAX_BYTES / 3);
        expect(atLimit.length).toBe(60);
        expect(wishBytes(atLimit)).toBe(WISH_MAX_BYTES);
        expect(() => encodeLink({ version: 1, secret, wrapper: 'lixi', wish: atLimit }, origin)).not.toThrow();
        expect(() => encodeLink({ version: 1, secret, wrapper: 'lixi', wish: atLimit + 'a' }, origin)).toThrow();
        // 61 characters only, but 183 bytes: the bytes decide, not the characters.
        expect(() => encodeLink({ version: 1, secret, wrapper: 'lixi', wish: 'ệ'.repeat(61) }, origin)).toThrow();
        // Emoji: 4 bytes each.
        expect(wishBytes('🧧'.repeat(45))).toBe(180);
        expect(() => encodeLink({ version: 1, secret, wrapper: 'lixi', wish: '🧧'.repeat(46) }, origin)).toThrow();
        // Counting happens after trim, so surrounding blanks do not count.
        expect(wishBytes('  ' + atLimit + '  ')).toBe(WISH_MAX_BYTES);
        // NFD input that is over the limit raw but under it after NFC is accepted.
        const nfd = 'e\u0323\u0302'.repeat(60); // 5 bytes each raw, 3 bytes after NFC
        expect(new TextEncoder().encode(nfd).length).toBe(300);
        expect(wishBytes(nfd)).toBe(180);
        // A hand-made fragment over the limit is refused on read too.
        const over = btoa('a'.repeat(WISH_MAX_BYTES + 1)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
        const base = frag({ version: 1, secret, wrapper: 'lixi' }).replace(/^1\.0\./, '1.4.');
        expect(decodeFragment(`${base}.${over}`)).toBeNull();
    });

    it('refuses invalid fields with an error that does not carry the secret', () => {
        const bad: PackageLink[] = [
            { version: 1, secret: new Uint8Array(15), wrapper: 'lixi' },
            { version: 1, secret: new Uint8Array(17), wrapper: 'lixi' },
            { version: 1, secret, wrapper: 'Lixi' },
            { version: 1, secret, wrapper: '' },
            { version: 1, secret, wrapper: 'a'.repeat(25) },
            { version: 1, secret, wrapper: 'li.xi' },
            { version: 1, secret, wrapper: 'lixi', wish: '' },
            { version: 1, secret, wrapper: 'lixi', wish: '   \n ' },
            { version: 1, secret, wrapper: 'lixi', recipe: '' },
            { version: 1, secret, wrapper: 'lixi', recipe: 'a.b' },
            { version: 1, secret, wrapper: 'lixi', recipe: 'a'.repeat(65) },
            { version: 1, secret, wrapper: 'lixi', item: { tokenId: 'AB'.repeat(32), maxSats: 1n } },
            { version: 1, secret, wrapper: 'lixi', item: { tokenId, maxSats: 0n } },
            { version: 1, secret, wrapper: 'lixi', item: { tokenId, maxSats: 2_100_000_000_000_001n } },
            { version: 2 as 1, secret, wrapper: 'lixi' },
        ];
        const secretB64 = frag({ version: 1, secret, wrapper: 'lixi' }).split('.')[2]!;
        for (const link of bad) {
            let msg = '';
            expect(() => {
                try {
                    encodeLink(link, origin);
                } catch (e) {
                    msg = (e as Error).message;
                    throw e;
                }
            }).toThrow();
            expect(msg).not.toContain(secretB64);
        }
    });

    it('decodes known-good fragments', () => {
        const f = '1.0.AAAAAAAAAAAAAAAAAAAAAA.lixi';
        expect(decodeFragment(f)).toEqual({ version: 1, secret: new Uint8Array(16), wrapper: 'lixi' });
        expect(decodeFragment('#' + f)?.wrapper).toBe('lixi');
    });

    it('rejects specific deviations', () => {
        const ok = frag({ version: 1, secret, wrapper: 'lixi', item: { tokenId, maxSats: 5000n }, recipe: 'r', wish: 'hi' });
        expect(decodeFragment(ok)).not.toBeNull();
        const p = ok.split('.');
        expect(p[2]!.endsWith('Q')).toBe(true); // byte 15 = 105: low bits 01 -> 'Q'
        const with_ = (i: number, v: string): string => p.map((x, j) => (j === i ? v : x)).join('.');
        const cases = [
            '',
            '#',
            '2' + ok.slice(1), // version
            with_(1, '07'), // non-canonical flags
            with_(1, '8'),
            with_(1, '6'), // flag count mismatch
            ok + '.extra',
            p.slice(0, -1).join('.'),
            with_(2, p[2]!.slice(0, 21)), // short secret
            with_(2, p[2]! + 'A'),
            with_(2, p[2]!.slice(0, 21) + (p[2]!.endsWith('Q') ? 'R' : 'B')), // non-zero padding bits: non-canonical
            with_(2, p[2]! + '=='), // padding
            with_(2, p[2]!.replace(/./, '+')), // standard base64 alphabet
            with_(3, 'LIXI'),
            with_(3, ''),
            with_(4, `${tokenId}-05000`), // leading zero
            with_(4, `${tokenId}-0`),
            with_(4, `${tokenId}-2100000000000001`), // cap + 1
            with_(4, `${tokenId}-99999999999999999`),
            with_(4, `${tokenId.toUpperCase()}-5000`),
            with_(4, `${tokenId}5000`),
            with_(4, `${tokenId}--5000`),
            with_(5, 'a b'),
            with_(6, '_w'), // invalid utf-8 (0xff...)
            with_(6, 'IGhp'), // " hi": leading blank is not the stored form
            with_(6, ''),
            ok + ' ',
            ' ' + ok,
            ok.replace(/\./g, '..'),
            '1.0.' + 'A'.repeat(600),
        ];
        cases.forEach((c, i) => expect(decodeFragment(c), `case ${i}: ${c}`).toBeNull());
        expect(decodeFragment(with_(4, `${tokenId}-2100000000000000`))).not.toBeNull();
    });

    it('a-malformed-fragment-decodes-to-null-and-never-throws', () => {
        const r = rng(20261112);
        const valid = [
            frag({ version: 1, secret, wrapper: 'lixi' }),
            frag({ version: 1, secret, wrapper: 'lixi', item: { tokenId, maxSats: 1000n }, recipe: 'abc', wish: 'Chúc 🧧' }),
            frag({ version: 1, secret, wrapper: 'x', wish: 'a' }),
        ];
        const alphabet = 'Aa0-_.#%=+/ \u0000\uffff\ud800é🧧';
        const pick = (s: string): string => {
            const chars = [...s];
            return chars[Math.floor(r() * chars.length)]!;
        };
        let decodedOk = 0;
        for (let n = 0; n < 5000; n++) {
            let s: string;
            const mode = n % 4;
            const base = valid[n % valid.length]!;
            if (mode === 0) {
                // fully random
                s = Array.from({ length: Math.floor(r() * 80) }, () => pick(alphabet)).join('');
            } else {
                const chars = [...base];
                const edits = 1 + Math.floor(r() * 4);
                for (let e = 0; e < edits; e++) {
                    const at = Math.floor(r() * (chars.length + 1));
                    const op = Math.floor(r() * 3);
                    if (op === 0) chars.splice(at, 1);
                    else if (op === 1) chars.splice(at, 0, pick(alphabet));
                    else chars[at] = pick(alphabet);
                }
                s = chars.join('');
                if (mode === 3) s = s.repeat(1 + Math.floor(r() * 12));
            }
            let out: PackageLink | null = null;
            expect(() => {
                out = decodeFragment(s);
            }).not.toThrow();
            if (out !== null) {
                decodedOk++;
                // Anything accepted must be canonical: re-encoding gives the same text.
                expect(frag(out)).toBe(s.startsWith('#') ? s.slice(1) : s);
            }
        }
        // Non-string garbage from a caller is also null, not an exception.
        for (const g of [undefined, null, 42, {}, [], Symbol('x')]) {
            expect(decodeFragment(g as unknown as string)).toBeNull();
        }
        expect(decodedOk).toBeLessThan(5000);
    });
});

describe('the spot of a riddle link', () => {
    const origin = 'https://egift.cash';
    const spot = Uint8Array.from({ length: 20 }, (_, i) => 200 - i * 3);
    const base = { version: 1 as const, secret: Uint8Array.from({ length: 16 }, (_, i) => i * 7), wrapper: 'lixi' };

    it('rides last, only with a riddle, and comes back byte for byte', () => {
        const url = encodeLink({ ...base, wish: 'hi', riddle: 'Which cafe?', spot }, origin);
        const f = url.slice(url.indexOf('#') + 1).split('.');
        expect(f[1]).toBe('28');
        expect(f).toHaveLength(7);
        expect(f[6]).toHaveLength(27);
        const back = decodeFragment(url.slice(url.indexOf('#')))!;
        expect(back.spot).toEqual(spot);
        expect(back.riddle).toBe('Which cafe?');
        expect(encodeLink(back, origin)).toBe(url);
        // With everything: flags 31.
        const all = encodeLink({ ...base, item: { tokenId: 'ab'.repeat(32), maxSats: 5000n }, recipe: '1cd', wish: 'hi', riddle: 'q', spot }, origin);
        expect(all.split('#')[1]!.split('.')[1]).toBe('31');
        expect(decodeFragment('#' + all.split('#')[1]!)!.spot).toEqual(spot);
    });

    it('one link shared by several: a mark and nothing more, on a link that names no one address', () => {
        const url = encodeLink({ ...base, wish: 'hi', riddle: 'Your word?', many: true }, origin);
        const f = url.slice(url.indexOf('#') + 1).split('.');
        // Wish 4 + riddle 8 + shared 32; the mark adds no field.
        expect(f[1]).toBe('44');
        expect(f).toHaveLength(6);
        const back = decodeFragment(url.slice(url.indexOf('#')))!;
        expect(back.many).toBe(true);
        expect(back.spot).toBeUndefined();
        expect(encodeLink(back, origin)).toBe(url);
        // The same link without the mark is another link, and reads as one that is not shared.
        const plain = encodeLink({ ...base, wish: 'hi', riddle: 'Your word?' }, origin);
        expect(decodeFragment(plain.slice(plain.indexOf('#')))!.many).toBeUndefined();
        // Never with a spot: written or read.
        expect(() => encodeLink({ ...base, riddle: 'q', spot: new Uint8Array(20).fill(7), many: true }, origin)).toThrow();
        expect(() => encodeLink({ ...base, riddle: 'q', many: false as unknown as true }, origin)).toThrow();
        expect(decodeFragment('#1.40.AAAAAAAAAAAAAAAAAAAAAA.lixi.cQ')!.many).toBe(true);
        expect(decodeFragment('#1.56.AAAAAAAAAAAAAAAAAAAAAA.lixi.cQ.' + 'A'.repeat(27))).toBeNull();
        // Without a riddle: several gifts whose keys the secret itself gives. The mark alone, and no field for it.
        const open = encodeLink({ ...base, wish: 'hi', many: true }, origin);
        const of = open.slice(open.indexOf('#') + 1).split('.');
        expect(of[1]).toBe('36');
        expect(of).toHaveLength(5);
        const openBack = decodeFragment(open.slice(open.indexOf('#')))!;
        expect(openBack.many).toBe(true);
        expect(openBack.riddle).toBeUndefined();
        expect(openBack.spots).toBeUndefined();
        expect(encodeLink(openBack, origin)).toBe(open);
        expect(decodeFragment('#1.32.AAAAAAAAAAAAAAAAAAAAAA.lixi')!.many).toBe(true);
        // Such a link names no addresses: there is nothing to name that the secret does not give.
        expect(() => encodeLink({ ...base, many: true, spots: [new Uint8Array(20).fill(1), new Uint8Array(20).fill(2)] }, origin)).toThrow();
        expect(decodeFragment('#1.48.AAAAAAAAAAAAAAAAAAAAAA.lixi.' + 'A'.repeat(54))).toBeNull();
        // Every flags value from 32 up: 32..39 (no riddle, no spot) and 40..47 (a riddle, no spot) can be a link at all.
        const tail = ['ab'.repeat(32) + '-5000', '1cd', 'aGk', 'cQ', 'A'.repeat(27)];
        for (let f = 32; f < 64; f++) {
            const fields = tail.filter((_, bit) => (f >> bit) & 1);
            const got = decodeFragment(['#1', String(f), 'AAAAAAAAAAAAAAAAAAAAAA', 'lixi', ...fields].join('.'));
            if (f >= 32 && f <= 47) {
                expect(got?.many, String(f)).toBe(true);
                expect(encodeLink(got!, origin).split('#')[1], String(f)).toBe(['1', String(f), 'AAAAAAAAAAAAAAAAAAAAAA', 'lixi', ...fields].join('.'));
            } else expect(got, String(f)).toBeNull();
        }
        // From 64 up the flags promise one more field (see "the last field" below): without it this is no link.
        expect(decodeFragment('#1.64.AAAAAAAAAAAAAAAAAAAAAA.lixi')).toBeNull();
        expect(decodeFragment('#1.072.AAAAAAAAAAAAAAAAAAAAAA.lixi.cQ')).toBeNull();
    });

    it('a shared link may name where all its gifts are: two to nine, none twice, in one field', () => {
        const pk = (n: number) => new Uint8Array(20).fill(n);
        const url = encodeLink({ ...base, riddle: 'Your word?', many: true, spots: [pk(1), pk(2), pk(3)] }, origin);
        const f = url.slice(url.indexOf('#') + 1).split('.');
        // Riddle 8 + spot 16 + shared 32.
        expect(f[1]).toBe('56');
        expect(f).toHaveLength(6);
        expect(f[5]).toHaveLength(80);
        const back = decodeFragment(url.slice(url.indexOf('#')))!;
        expect(back.many).toBe(true);
        expect(back.spot).toBeUndefined();
        expect(back.spots).toEqual([pk(1), pk(2), pk(3)]);
        expect(encodeLink(back, origin)).toBe(url);
        // Nine at the most, with the longest wish and question: still one link that reads back.
        const nine = Array.from({ length: 9 }, (_, i) => pk(i + 1));
        const long = encodeLink({ ...base, wish: 'w'.repeat(180), riddle: 'q'.repeat(120), many: true, spots: nine }, origin);
        expect(decodeFragment(long.slice(long.indexOf('#')))!.spots).toEqual(nine);
        // What is refused, written or read.
        expect(() => encodeLink({ ...base, riddle: 'q', many: true, spots: [pk(1)] }, origin)).toThrow();
        expect(() => encodeLink({ ...base, riddle: 'q', many: true, spots: [...nine, pk(10)] }, origin)).toThrow();
        expect(() => encodeLink({ ...base, riddle: 'q', many: true, spots: [pk(1), pk(1)] }, origin)).toThrow();
        expect(() => encodeLink({ ...base, riddle: 'q', many: true, spots: [pk(1), new Uint8Array(19)] }, origin)).toThrow();
        expect(() => encodeLink({ ...base, riddle: 'q', spots: [pk(1), pk(2)] }, origin)).toThrow();
        const frag = (bytes: number[]) => '#1.56.AAAAAAAAAAAAAAAAAAAAAA.lixi.cQ.' + Buffer.from(bytes).toString('base64url');
        expect(decodeFragment(frag([...pk(1), ...pk(2)]))!.spots).toHaveLength(2);
        expect(decodeFragment(frag([...pk(1)]))).toBeNull();
        expect(decodeFragment(frag([...pk(1), ...pk(1)]))).toBeNull();
        expect(decodeFragment(frag([...pk(1), ...pk(2), 7]))).toBeNull();
        expect(decodeFragment(frag(Array.from({ length: 200 }, (_, i) => i)))).toBeNull();
        // A link that is not shared still has one spot of twenty bytes, as ever.
        expect(decodeFragment('#1.24.AAAAAAAAAAAAAAAAAAAAAA.lixi.cQ.' + Buffer.from([...pk(1), ...pk(2)]).toString('base64url'))).toBeNull();
    });

    it('a riddle link written before there was a spot still reads the same, and has none', () => {
        const old = decodeFragment('#1.8.AAAAAAAAAAAAAAAAAAAAAA.lixi.cQ');
        expect(old).not.toBeNull();
        expect(old!.riddle).toBe('q');
        expect(old!.spot).toBeUndefined();
    });

    it('is refused without a riddle, at the wrong length, or in a spelling that is not the one', () => {
        expect(() => encodeLink({ ...base, spot }, origin)).toThrow();
        expect(() => encodeLink({ ...base, riddle: 'q', spot: new Uint8Array(19) }, origin)).toThrow();
        const url = encodeLink({ ...base, riddle: 'q', spot }, origin);
        const p = url.slice(url.indexOf('#') + 1).split('.');
        const with_ = (i: number, v: string): string => '#' + p.map((x, j) => (j === i ? v : x)).join('.');
        for (const bad of [
            with_(1, '16'), // a spot and no riddle: the count of fields is off
            '#' + [p[0], '16', p[2], p[3], p[5]].join('.'), // a spot, no riddle, the right count
            with_(1, '32'),
            with_(1, '024'),
            with_(5, p[5]!.slice(0, 26)),
            with_(5, p[5]! + 'A'),
            with_(5, p[5]!.replace(/.$/, '=')),
            '#' + p.slice(0, 5).join('.'), // the flag says spot, the field is missing
        ]) {
            expect(decodeFragment(bad), bad).toBeNull();
        }
    });
});

describe('the last field, and the lock time of a timed gift', () => {
    const origin = 'https://egift.cash';
    const base = { version: 1 as const, secret: Uint8Array.from({ length: 16 }, (_, i) => i), wrapper: 'snowbox' };
    /** 1 Jan 2027, 00:00:00 UTC. */
    const T = 1_798_761_600;
    const T_FIRST = Math.ceil(LOCK_MIN_TIME / 60) * 60;
    const T_LAST = Math.floor(LOCK_MAX_TIME / 60) * 60;
    const fragOf = (link: PackageLink): string => encodeLink(link, origin).split('#')[1]!;
    /** A fragment whose last field is these bytes. */
    const withMore = (bytes: number[], head = '1.64.AAECAwQFBgcICQoLDA0ODw.snowbox'): string => `#${head}.${Buffer.from(bytes).toString('base64url')}`;
    const be = (t: number): number[] => [Math.floor(t / 0x1000000) % 256, Math.floor(t / 0x10000) % 256, Math.floor(t / 0x100) % 256, t % 256];

    it('the fixed fixture: flags 64, and one record of tag 1, length 4, the time big-endian', () => {
        const url = encodeLink({ ...base, opensAt: T }, origin);
        expect(url).toBe('https://egift.cash/snowbox/#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA');
        // Worked out by hand: 1798761600 = 0x6B36EC80; the six bytes 01 04 6B 36 EC 80 in base64url.
        expect(T.toString(16)).toBe('6b36ec80');
        expect(Buffer.from([1, 4, 0x6b, 0x36, 0xec, 0x80]).toString('base64url')).toBe('AQRrNuyA');
        const back = decodeFragment('#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA');
        expect(back).toEqual({ ...base, opensAt: T });
        expect(readFragment('1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA')).toEqual({ kind: 'link', link: { ...base, opensAt: T } });
        // Written again from what was read (as the receiver's page does for its QR), the time is still there.
        expect(encodeLink(back!, origin)).toBe(url);
    });

    it('rides last with every other field, and a link without a time is exactly what it was', () => {
        const spot = new Uint8Array(20).fill(7);
        const spots = [new Uint8Array(20).fill(1), new Uint8Array(20).fill(2)];
        const shapes: PackageLink[] = [
            base,
            { ...base, wish: 'hi' },
            { ...base, recipe: '1cd', wish: 'hi' },
            { ...base, item: { tokenId, maxSats: 5000n }, recipe: '1cd', wish: 'hi', riddle: 'q', spot },
            { ...base, riddle: 'q' },
            { ...base, riddle: 'q', spot },
            { ...base, many: true },
            { ...base, wish: 'hi', riddle: 'q', many: true },
            { ...base, riddle: 'q', many: true, spots },
        ];
        for (const shape of shapes) {
            const plain = fragOf(shape);
            const timed = fragOf({ ...shape, opensAt: T });
            const p = plain.split('.');
            const q = timed.split('.');
            // The same link, with 64 more in its flags and one field more at the end.
            expect(Number(q[1])).toBe(Number(p[1]) + 64);
            expect(q.slice(2, -1)).toEqual(p.slice(2));
            expect(q[q.length - 1]).toBe('AQRrNuyA');
            // Nine characters more, or ten when the flags gain a digit.
            expect(timed.length - plain.length).toBe(9 + (q[1]!.length - p[1]!.length));
            expect(decodeFragment(timed)).toEqual({ ...shape, opensAt: T });
            expect(fragOf(decodeFragment(timed)!)).toBe(timed);
            // Without a time: no `opensAt` at all, and the very text it always had.
            const back = decodeFragment(plain)!;
            expect('opensAt' in back).toBe(false);
            expect(back).toEqual(shape);
            expect(fragOf(back)).toBe(plain);
        }
        // The longest link there can be still fits.
        const nine = Array.from({ length: 9 }, (_, i) => new Uint8Array(20).fill(i + 1));
        const long = fragOf({ ...base, wrapper: 'w'.repeat(24), item: { tokenId, maxSats: 2_100_000_000_000_000n }, recipe: 'r'.repeat(64), wish: 'w'.repeat(WISH_MAX_BYTES), riddle: 'q'.repeat(RIDDLE_MAX_BYTES), many: true, spots: nine, opensAt: T_LAST });
        expect(long.length).toBeLessThanOrEqual(1024);
        expect(decodeFragment(long)!.opensAt).toBe(T_LAST);
    });

    it('every whole minute within the limits, written and read; nothing else, either way', () => {
        for (const t of [T_FIRST, T_FIRST + 60, T, T + 60, 2_000_000_040, T_LAST - 60, T_LAST]) {
            const f = fragOf({ ...base, opensAt: t });
            expect(f).toBe(withMore([1, 4, ...be(t)]).slice(1));
            expect(decodeFragment(f)!.opensAt).toBe(t);
            // Always eight characters, and never ending in the `-` or `_` a chat app likes to cut off a link: a
            // whole minute is a multiple of four, so the last character is one of every fourth in the alphabet.
            expect(f.split('.')[4]).toMatch(/^[A-Za-z0-9_-]{7}[A-Za-z0-9]$/);
        }
        // A large time has its first byte's top bits set: read by multiplication, it stays positive.
        expect(be(T_LAST)).toEqual([0x7f, 0xff, 0xff, 0xf8]);
        expect(decodeFragment(withMore([1, 4, 0x7f, 0xff, 0xff, 0xf8]))!.opensAt).toBe(2_147_483_640);
        for (const t of [0, 59, 60, 499_999_980, 500_000_040, T_FIRST - 60, LOCK_MIN_TIME, T + 1, T + 30, T + 59, T + 0.5, T_LAST + 60, LOCK_MAX_TIME, 2 ** 31, 2 ** 32 + T, -T, Number.NaN, Infinity]) {
            expect(() => encodeLink({ ...base, opensAt: t }, origin), String(t)).toThrow();
            if (Number.isInteger(t) && t >= 0 && t < 2 ** 32) expect(decodeFragment(withMore([1, 4, ...be(t)])), String(t)).toBeNull();
        }
        expect(() => encodeLink({ ...base, opensAt: '1798761600' as unknown as number }, origin)).toThrow();
        // A first byte of 128 and more would be a negative number if shifted: it is simply over the limit.
        expect(decodeFragment(withMore([1, 4, 0x80, 0x00, 0x00, 0x00]))).toBeNull();
        expect(decodeFragment(withMore([1, 4, 0xff, 0xff, 0xff, 0xc4]))).toBeNull();
    });

    it('a time long past still decodes: the decoder never looks at today', () => {
        // 14 Nov 2023: three years before this test was written.
        expect(new Date(T_FIRST * 1000).toISOString()).toBe('2023-11-14T22:14:00.000Z');
        expect(decodeFragment(withMore([1, 4, ...be(T_FIRST)]))!.opensAt).toBe(T_FIRST);
        const realNow = Date.now;
        try {
            // Whatever the clock says, the same text gives the same link.
            for (const now of [0, T_FIRST * 1000 - 1, T * 1000, 4_000_000_000_000]) {
                Date.now = () => now;
                expect(decodeFragment(withMore([1, 4, ...be(T)]))!.opensAt).toBe(T);
                expect(decodeFragment(withMore([1, 4, ...be(T_LAST)]))!.opensAt).toBe(T_LAST);
            }
        } finally {
            Date.now = realNow;
        }
    });

    it('one spelling only: what is not exactly what the encoder writes is no link', () => {
        const t = be(T);
        const bad: string[] = [
            '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox', // the flags promise a field that is not there
            '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.', // an empty field: no record at all
            '#1.0.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA', // a field the flags do not announce
            '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA.AQRrNuyA', // twice
            '#1.064.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA',
            '#1.128.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA', // flags stop at 127
            '#1.192.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA',
            '#1.80.AAECAwQFBgcICQoLDA0ODw.snowbox.AAAAAAAAAAAAAAAAAAAAAAAAAAA.AQRrNuyA', // a spot and no riddle, as ever
            '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyB', // loose bits at the end of the base64
            '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA=',
            '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuy',
            withMore([1]), // a tag and nothing after it
            withMore([1, 4]),
            withMore([1, 4, ...t.slice(0, 3)]), // a length the bytes do not fill
            withMore([1, 3, ...t.slice(0, 3)]), // the time in three bytes
            withMore([1, 5, 0, ...t]), // or in five
            withMore([1, 0]),
            withMore([1, 4, ...t, 1, 4, ...t]), // the same tag twice
            withMore([1, 4, ...t, 0, 0]), // a tag that does not rise
            withMore([1, 4, ...t, 1]),
        ];
        for (const b of bad) {
            expect(decodeFragment(b), b).toBeNull();
            expect(readFragment(b), b).toEqual({ kind: 'none' });
        }
        expect(decodeFragment(withMore([1, 4, ...t]))).not.toBeNull();
    });

    it('a tag this page does not know: the link is refused as one made by a newer page, never read as far as it goes', () => {
        const t = be(T);
        const newer: string[] = [
            withMore([0xff, 1, 0]), // an unknown tag alone
            withMore([0, 0]),
            withMore([1, 4, ...t, 0xff, 1, 0]), // after the time
            withMore([1, 4, ...t, 0xff]), // whatever shape it has: it is not skipped, so its shape is not this page's business
            withMore([1, 4, ...t, 0x80, 0]), // no class of tags that may be passed over
            withMore([0x80, 2, 9, 9]),
            withMore([0xff]),
            withMore([0xff, 200]),
            withMore([1, 4, ...t, 0xff, 1, 0], '1.76.AAECAwQFBgcICQoLDA0ODw.snowbox.aGk.cQ'), // with a wish and a riddle
            withMore([1, 4, ...t, 2, 0, 3, 0, 0xff, 0], '1.72.AAECAwQFBgcICQoLDA0ODw.snowbox.cQ'), // after the two tags this page knows
        ];
        for (const n of newer) {
            expect(readFragment(n), n).toEqual({ kind: 'newer' });
            // To every caller that only knows "a link or not", it is not a link.
            expect(decodeFragment(n), n).toBeNull();
        }
        // "Newer" is only said of what is otherwise a link: with anything else wrong, it is simply not one.
        for (const n of [
            withMore([0xff, 1, 0], '1.64.AAECAwQFBgcICQoLDA0OD.snowbox'), // a short secret
            withMore([0xff, 1, 0], '1.64.AAECAwQFBgcICQoLDA0ODw.SNOWBOX'),
            withMore([0xff, 1, 0], '2.64.AAECAwQFBgcICQoLDA0ODw.snowbox'),
            withMore([0xff, 1, 0], '1.68.AAECAwQFBgcICQoLDA0ODw.snowbox'), // a wish announced and missing
            withMore([0xff, 1, 0], '1.0.AAECAwQFBgcICQoLDA0ODw.snowbox'),
            withMore([1, 4, ...be(T + 1), 0xff, 1, 0]), // a bad time before the unknown tag
            withMore([0xff, 1, 0, 1, 4, ...t]).replace(/.$/, '='),
        ]) {
            expect(readFragment(n), n).toEqual({ kind: 'none' });
        }
        // What readFragment says of the ordinary cases.
        expect(readFragment('#1.0.AAAAAAAAAAAAAAAAAAAAAA.lixi')).toEqual({ kind: 'link', link: { version: 1, secret: new Uint8Array(16), wrapper: 'lixi' } });
        for (const g of ['', '#', 'hello', '#1.0.AAAA.lixi', undefined, null, 42, {}]) expect(readFragment(g as unknown as string)).toEqual({ kind: 'none' });
    });

    it('tag 0x02, the riddle that waits for the time: no value, and only beside a lock time and a riddle', () => {
        const t = be(T);
        const riddled = '1.72.AAECAwQFBgcICQoLDA0ODw.snowbox.cQ';
        const link: PackageLink = { ...base, riddle: 'q', opensAt: T, riddleWaits: true };
        const f = fragOf(link);
        // The same link as without it, with two bytes more in the last field.
        expect('#' + f).toBe(withMore([1, 4, ...t, 2, 0], riddled));
        expect(decodeFragment(f)).toEqual(link);
        expect(fragOf(decodeFragment(f)!)).toBe(f);
        // Absent: no such field at all, and the text a timed riddle link always had.
        const any = decodeFragment(withMore([1, 4, ...t], riddled))!;
        expect('riddleWaits' in any).toBe(false);
        expect('#' + fragOf(any)).toBe(withMore([1, 4, ...t], riddled));
        // With a spot, and behind one link for several: it rides along and changes nothing else.
        const spot = new Uint8Array(20).fill(7);
        for (const extra of [{ spot }, { many: true as const }, { many: true as const, spots: [spot, new Uint8Array(20).fill(8)] }]) {
            const l: PackageLink = { ...base, riddle: 'q', opensAt: T, riddleWaits: true, ...extra };
            expect(decodeFragment(fragOf(l))).toEqual(l);
        }
        // It changes no address: the two links name the same time, and nothing else of a place is in a link.
        expect(decodeFragment(f)!.opensAt).toBe(any.opensAt);
        for (const bad of [
            withMore([1, 4, ...t, 2, 0]), // a time and no riddle
            withMore([2, 0], riddled), // a riddle and no time
            withMore([2, 0]),
            withMore([2, 0, 1, 4, ...t], riddled), // out of order
            withMore([1, 4, ...t, 2, 1, 0], riddled), // a value
            withMore([1, 4, ...t, 2], riddled), // no length
            withMore([1, 4, ...t, 2, 0, 2, 0], riddled), // twice
            withMore([1, 4, ...t, 2, 200], riddled),
        ]) {
            expect(readFragment(bad), bad).toEqual({ kind: 'none' });
        }
        expect(() => encodeLink({ ...base, opensAt: T, riddleWaits: true }, origin)).toThrow();
        expect(() => encodeLink({ ...base, riddle: 'q', riddleWaits: true }, origin)).toThrow();
        expect(() => encodeLink({ ...base, riddle: 'q', opensAt: T, riddleWaits: false as unknown as true }, origin)).toThrow();
    });

    it('decode(encode(x)) = x and encode(decode(s)) = s, with and without a time, and no mutated link ever throws', () => {
        const r = rng(20261130);
        const pick = <X>(xs: readonly X[]): X => xs[Math.floor(r() * xs.length)]!;
        const bytes = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
        const made: string[] = [];
        for (let n = 0; n < 600; n++) {
            const riddle = r() < 0.5;
            const many = r() < 0.4;
            const link: PackageLink = {
                version: 1,
                secret: bytes(16),
                wrapper: pick(['lixi', 'snowbox', 'red-envelope-2', 'x']),
                ...(r() < 0.3 ? { item: { tokenId, maxSats: BigInt(1 + Math.floor(r() * 1e9)) } } : {}),
                ...(r() < 0.4 ? { recipe: pick(['1cd', 'Ab_9-z', 'x']) } : {}),
                ...(r() < 0.5 ? { wish: pick(['hi', 'Chúc mừng năm mới 🧧', 'a']) } : {}),
                ...(riddle ? { riddle: pick(['q', 'Con gì kêu meo meo?']) } : {}),
                ...(riddle && !many && r() < 0.6 ? { spot: bytes(20) } : {}),
                ...(many ? { many: true as const } : {}),
                ...(riddle && many && r() < 0.6 ? { spots: Array.from({ length: 2 + Math.floor(r() * 8) }, () => bytes(20)) } : {}),
                ...(r() < 0.6 ? { opensAt: T_FIRST + 60 * Math.floor(r() * ((T_LAST - T_FIRST) / 60 + 1)) } : {}),
            };
            // Half of the timed riddles wait for the time.
            if (link.riddle !== undefined && link.opensAt !== undefined && r() < 0.5) (link as { riddleWaits?: true }).riddleWaits = true;
            const f = fragOf(link);
            const back = decodeFragment(f);
            expect(back, f).toEqual(link);
            expect(fragOf(back!)).toBe(f);
            expect(Number(f.split('.')[1]) >= 64).toBe(link.opensAt !== undefined);
            made.push(f);
        }
        // Mutations of timed links: never a throw, and whatever is accepted is in its one spelling.
        const alphabet = 'Aa0-_.#%=+/ \u0000￿é🧧QRrNuy';
        let accepted = 0;
        for (let n = 0; n < 4000; n++) {
            const chars = [...made[n % made.length]!];
            for (let e = 1 + Math.floor(r() * 3); e > 0; e--) {
                const at = Math.floor(r() * (chars.length + 1));
                const op = Math.floor(r() * 3);
                if (op === 0) chars.splice(at, 1);
                else if (op === 1) chars.splice(at, 0, pick([...alphabet]));
                else chars[at] = pick([...alphabet]);
            }
            const s = chars.join('');
            let out: PackageLink | null = null;
            expect(() => {
                out = decodeFragment(s);
                readFragment(s);
            }).not.toThrow();
            if (out !== null) {
                accepted++;
                expect(fragOf(out)).toBe(s.startsWith('#') ? s.slice(1) : s);
                const t = (out as PackageLink).opensAt;
                if (t !== undefined) expect(Number.isInteger(t) && t % 60 === 0 && t >= LOCK_MIN_TIME && t <= LOCK_MAX_TIME).toBe(true);
            }
        }
        expect(accepted).toBeLessThan(4000);
    });
});

describe('tag 0x03: the amount shown before the gift is opened', () => {
    const base = { version: 1 as const, secret: Uint8Array.from({ length: 16 }, (_, i) => i), wrapper: 'snowbox' };
    /** 1 Jan 2027, 00:00:00 UTC. */
    const T = 1_798_761_600;
    const be = (t: number): number[] => [Math.floor(t / 0x1000000) % 256, Math.floor(t / 0x10000) % 256, Math.floor(t / 0x100) % 256, t % 256];
    const fragOf = (link: PackageLink): string => encodeLink(link, origin).split('#')[1]!;
    /** The fragment with its last field replaced by these bytes. */
    const lastField = (f: string, bytes: number[]): string => `#${f.slice(0, f.lastIndexOf('.'))}.${Buffer.from(bytes).toString('base64url')}`;
    const spot = new Uint8Array(20).fill(7);
    const spots = [new Uint8Array(20).fill(1), new Uint8Array(20).fill(2)];
    const shapes: PackageLink[] = [
        { ...base, riddle: 'Who?' },
        { ...base, riddle: 'Who?', spot },
        { ...base, opensAt: T },
        { ...base, opensAt: T, riddle: 'Who?', spot, riddleWaits: true },
        { ...base, many: true },
        { ...base, many: true, riddle: 'Who?', spots },
        { ...base, many: true, opensAt: T, wish: 'hi' },
    ];

    it('rides with a riddle, a time, or several gifts; read back it is the same link, and written again the same text', () => {
        for (const shape of shapes) {
            const link: PackageLink = { ...shape, showAmount: true };
            const url = encodeLink(link, origin);
            const back = decodeFragment(url.slice(url.indexOf('#')));
            expect(back, url).toEqual(link);
            expect(readFragment(url.slice(url.indexOf('#')))).toEqual({ kind: 'link', link });
            // Written again from what was read (the receiver's page does so for its QR): the mark is still there.
            expect(encodeLink(back!, origin)).toBe(url);
            // The same link without it is the link it always was, and reads back without it.
            const plain = encodeLink(shape, origin);
            expect(plain).not.toBe(url);
            expect(decodeFragment(plain.slice(plain.indexOf('#')))!.showAmount).toBeUndefined();
        }
    });

    it('the record is last, after the time and the waiting riddle, with no value', () => {
        const f = fragOf({ ...base, riddle: 'Who?', opensAt: T, riddleWaits: true, showAmount: true });
        const bytes = [...Buffer.from(f.slice(f.lastIndexOf('.') + 1), 'base64url')];
        expect(bytes).toEqual([1, 4, ...be(T), 2, 0, 3, 0]);
        // A riddle alone: the mark is the only record, and the last field is "AwA" (bytes 3, 0).
        expect(fragOf({ ...base, riddle: 'Who?', showAmount: true }).split('.').pop()).toBe('AwA');
    });

    it('the encoder refuses it on a plain link, and anything but true', () => {
        expect(() => encodeLink({ ...base, showAmount: true }, origin)).toThrow();
        expect(() => encodeLink({ ...base, wish: 'hi', showAmount: true }, origin)).toThrow();
        expect(() => encodeLink({ ...base, riddle: 'Who?', showAmount: false as unknown as true }, origin)).toThrow();
        expect(() => encodeLink({ ...base, opensAt: T, showAmount: 'yes' as unknown as true }, origin)).toThrow();
        expect(() => encodeLink({ ...base, many: true, showAmount: 1 as unknown as true }, origin)).toThrow();
    });

    it('the decoder: on a plain link it is no link; with a value it is no link; before the time it is no link; a riddle alone may carry it', () => {
        const riddle = fragOf({ ...base, riddle: 'Who?', showAmount: true });
        const timed = fragOf({ ...base, opensAt: T });
        // A plain link (flags say only "more"): nothing to hold back, so not what any page writes.
        expect(readFragment('#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AwA')).toEqual({ kind: 'none' });
        expect(decodeFragment('#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AwA')).toBeNull();
        // A length other than zero.
        expect(readFragment(lastField(riddle, [3, 1, 0]))).toEqual({ kind: 'none' });
        expect(readFragment(lastField(riddle, [3]))).toEqual({ kind: 'none' });
        expect(readFragment(lastField(timed, [1, 4, ...be(T), 3, 2, 0, 0]))).toEqual({ kind: 'none' });
        // Without a time: a riddle link may carry it alone.
        expect(decodeFragment(lastField(riddle, [3, 0]))).toEqual({ ...base, riddle: 'Who?', showAmount: true });
        // Before the time, or twice: one order only.
        expect(readFragment(lastField(timed, [3, 0, 1, 4, ...be(T)]))).toEqual({ kind: 'none' });
        expect(readFragment(lastField(timed, [1, 4, ...be(T), 3, 0, 3, 0]))).toEqual({ kind: 'none' });
        // After it, as written.
        expect(decodeFragment(lastField(timed, [1, 4, ...be(T), 3, 0]))).toEqual({ ...base, opensAt: T, showAmount: true });
        // A tag after it that this page does not know: a newer page's link.
        expect(readFragment(lastField(timed, [1, 4, ...be(T), 3, 0, 0xff, 0]))).toEqual({ kind: 'newer' });
    });
});
