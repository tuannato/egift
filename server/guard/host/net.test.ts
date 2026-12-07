// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { netOf } from './net';

/*
 * The spelling of a network's name is permanent: a record keeps a keyed hash of it for as long as its link lives.
 * A row of this table is never changed; rows are only added.
 */
const NAMED: readonly (readonly [address: string, name: string])[] = [
    // IPv4, whole.
    ['1.2.3.4', '1.2.3.4'],
    ['203.0.113.7', '203.0.113.7'],
    ['255.255.255.255', '255.255.255.255'],
    ['0.0.0.1', '0.0.0.1'],
    ['10.0.0.0', '10.0.0.0'],
    ['127.0.0.1', '127.0.0.1'],
    ['192.168.1.200', '192.168.1.200'],
    ['100.99.9.0', '100.99.9.0'],
    // IPv6, the first four groups.
    ['2001:db8:0:1:2:3:4:5', '2001:db8:0:1::/64'],
    ['2001:0db8:0000:0001:0002:0003:0004:0005', '2001:db8:0:1::/64'],
    ['2001:DB8:0:1:AAAA:BBBB:CCCC:DDDD', '2001:db8:0:1::/64'],
    ['2001:Db8::1:0:0:0:1', '2001:db8:0:1::/64'],
    ['2001:db8::', '2001:db8:0:0::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['2001:db8:0:0:0:0:0:1', '2001:db8:0:0::/64'],
    ['2001:db8:1:2:3:4:5::', '2001:db8:1:2::/64'],
    ['::2:3:4:5:6:7:8', '0:2:3:4::/64'],
    ['1:2:3:4:5:6:7::', '1:2:3:4::/64'],
    ['1::8', '1:0:0:0::/64'],
    ['1:2:3::8', '1:2:3:0::/64'],
    ['fe80::1', 'fe80:0:0:0::/64'],
    ['FE80:0000:0000:0000:0202:B3FF:FE1E:8329', 'fe80:0:0:0::/64'],
    ['2a02:a03f:0abc:00de:1:2:3:4', '2a02:a03f:abc:de::/64'],
    ['ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'ffff:ffff:ffff:ffff::/64'],
    ['::1', '0:0:0:0::/64'],
    ['0:0:0:0:0:0:0:1', '0:0:0:0::/64'],
    ['1::', '1:0:0:0::/64'],
    ['2001:db8:5:6::9', '2001:db8:5:6::/64'],
    // A dotted quad in the last 32 bits.
    ['2001:db8:1:2:3:4:1.2.3.4', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::1.2.3.4', '2001:db8:1:2::/64'],
    ['2001:db8::0.0.0.0', '2001:db8:0:0::/64'],
    // IPv4 written as IPv6, in both spellings and in full.
    ['::ffff:1.2.3.4', '1.2.3.4'],
    ['::FFFF:1.2.3.4', '1.2.3.4'],
    ['::ffff:102:304', '1.2.3.4'],
    ['::ffff:0102:0304', '1.2.3.4'],
    ['0:0:0:0:0:ffff:102:304', '1.2.3.4'],
    ['0000:0000:0000:0000:0000:ffff:1.2.3.4', '1.2.3.4'],
    ['0:0:0:0:0:FFFF:203.0.113.7', '203.0.113.7'],
    ['::ffff:cb00:7107', '203.0.113.7'],
    ['::ffff:255.255.255.255', '255.255.255.255'],
    ['::ffff:0:1', '0.0.0.1'],
    // Other ways an IPv4 address sits inside an IPv6 one stay IPv6.
    ['::1.2.3.4', '0:0:0:0::/64'],
    ['::102:304', '0:0:0:0::/64'],
    ['64:ff9b::1.2.3.4', '64:ff9b:0:0::/64'],
    ['64:ff9b::102:304', '64:ff9b:0:0::/64'],
    ['2002:102:304::1', '2002:102:304:0::/64'],
    ['2001:0:102:304::1', '2001:0:102:304::/64'],
    ['::ffff:0:1.2.3.4', '0:0:0:0::/64'],
    ['0:0:0:0:ffff:ffff:102:304', '0:0:0:0::/64'],
];

const REFUSED: readonly string[] = [
    '',
    ' ',
    '0.0.0.0',
    '::',
    '0:0:0:0:0:0:0:0',
    '0000:0000:0000:0000:0000:0000:0000:0000',
    '::0.0.0.0',
    '::ffff:0.0.0.0',
    '::ffff:0:0',
    // IPv4 that is not a strict dotted quad.
    '1.2.3',
    '1.2.3.4.5',
    '01.2.3.4',
    '1.2.3.04',
    '1.2.3.256',
    '1.2.3.1000',
    '1.2.3.',
    '.1.2.3',
    '1..2.3',
    '0x7f.0.0.1',
    '0x7f.1',
    '16909060',
    '1.2.3.4a',
    '1.2.3.-4',
    '1.2.3.+4',
    '1.2.3.4e0',
    '１.2.3.4',
    // A port, brackets, a zone, a list, blanks.
    '1.2.3.4:80',
    '[2001:db8::1]',
    '[2001:db8::1]:443',
    'fe80::1%eth0',
    'fe80::1%25eth0',
    '1.2.3.4, 5.6.7.8',
    '1.2.3.4,5.6.7.8',
    '2001:db8::1, 2001:db8::2',
    ' 1.2.3.4',
    '1.2.3.4 ',
    '1.2.3.4\n',
    '\t2001:db8::1',
    '2001:db8::1 ',
    '2001:db8:: 1',
    '1.2.3.4/32',
    '2001:db8::/64',
    '2001:db8::1/128',
    // IPv6 that is not legal.
    ':',
    ':::',
    '1:2:3:4:5:6:7',
    '1:2:3:4:5:6:7:8:9',
    '1:2:3:4:5:6:7:8::',
    '::1:2:3:4:5:6:7:8',
    '1:2:3:4::5:6:7:8',
    '1::2::3',
    '1:::2',
    ':1:2:3:4:5:6:7',
    '1:2:3:4:5:6:7:',
    ':1::2',
    '1::2:',
    '12345::1',
    '00001::1',
    '2001:db8::g',
    '2001:db8::-1',
    '2001:db8::0x1',
    '1:2:3:4:5:6:7:1.2.3.4',
    '1:2:3:4:5:1.2.3.4',
    '1.2.3.4::',
    '1.2.3.4::1',
    '::1.2.3.4:5',
    '::1.2.3',
    '::ffff:1.2.3.256',
    '::ffff:01.2.3.4',
    '::ffff:1.2.3.4.5',
    '2001:db8:1:2:3:4:5:6:1.2.3.4',
    // Too long, or not an address at all.
    '0000:0000:0000:0000:0000:ffff:192.168.100.200a',
    '0000:0000:0000:0000:0000:0000:0000:0000:0000:0000',
    'localhost',
    'unknown',
    'null',
    'example.com',
];

describe('netOf: the name of a network', () => {
    it.each(NAMED)('%s is %s', (address, name) => {
        expect(netOf(address)).toBe(name);
    });

    it.each(REFUSED.map(a => [JSON.stringify(a), a] as const))('%s has no name', (_shown, address) => {
        expect(netOf(address)).toBeNull();
    });

    it('holds at least forty rows', () => {
        expect(NAMED.length + REFUSED.length).toBeGreaterThanOrEqual(40);
        expect(new Set(NAMED.map(r => r[0])).size).toBe(NAMED.length);
        expect(new Set(REFUSED).size).toBe(REFUSED.length);
    });

    it('has no name for nothing, or for something that is not text', () => {
        expect(netOf(null)).toBeNull();
        expect(netOf(undefined)).toBeNull();
        expect(netOf(16909060 as unknown as string)).toBeNull();
        expect(netOf(['1.2.3.4'] as unknown as string)).toBeNull();
    });

    it('reads an address of the greatest length and none longer', () => {
        const longest = '0000:0000:0000:0000:0000:ffff:192.168.100.200';
        expect(longest.length).toBe(45);
        expect(netOf(longest)).toBe('192.168.100.200');
        expect(netOf('0' + longest)).toBeNull();
    });

    it('gives every name a form the guard takes, and keeps the two kinds apart', () => {
        for (const [, name] of NAMED) {
            expect(name.length).toBeGreaterThan(0);
            expect(name.length).toBeLessThanOrEqual(64);
            const v4 = /^(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){3}$/.test(name);
            const v6 = /^(0|[1-9a-f][0-9a-f]{0,3})(:(0|[1-9a-f][0-9a-f]{0,3})){3}::\/64$/.test(name);
            expect(v4 !== v6).toBe(true);
        }
    });

    it('gives one name to every spelling of one address', () => {
        const spellings = ['2001:db8:0:1::5', '2001:DB8:0:1::5', '2001:0db8:0000:0001:0000:0000:0000:0005', '2001:db8:0:1:0:0:0:5', '2001:db8:0:1::0.0.0.5'];
        expect(new Set(spellings.map(netOf))).toEqual(new Set(['2001:db8:0:1::/64']));
    });

    it('names a name of its own making as nothing', () => {
        expect(netOf('2001:db8:0:1::/64')).toBeNull();
    });
});
