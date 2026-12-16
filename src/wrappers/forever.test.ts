/**
 * A link that was sent must open for as long as the page exists.
 *
 * These are promises, not behaviours to improve: a wrapper id that has gone
 * out in links is never removed or renamed, a version-1 link is always read
 * the way it was written, the same link always names the same address, and
 * a look a giver chose (a recipe) always dresses the gift the same way.
 * If one of these fails, the change that broke it is wrong — never "fix" the
 * expected values here.
 */
import { describe, expect, it } from 'vitest';
import { BATCH_MAX, STAMP_ALL_MAX_OUTPUTS, batchOpReturnRaw, stampAllOpReturnRaw, stampOpReturnRaw, DEFAULT_WRAPPER, decodeFragment, deriveKey, encodeLink, placeOf, readFragment, unlockKey } from '../core';
import { wrapperProblems as problems } from '../stage';
import { WRAPPERS, wrapperById } from './index';
import { isScene } from './scenes';
import { shelfById } from './shelf';
import { ACCENTS, dressed } from './looks';
import { giftNumber, pickOf, picked } from './picks';
import { formatRecipe, parseRecipe } from '../core/recipe';

/** Every wrapper id that has ever shipped. Add to it; never take from it. */
const SHIPPED = [
    'lixi', 'mecha', 'signal', 'fold', 'cake', 'letter', 'inkwash', 'snowbox', 'fireworks', 'dopaper', 'lantern', 'bouquet',
    'lace', 'cloudmoon', 'diploma', 'wreath', 'skyline', 'basket', 'latte', 'dawn', 'pumpkin', 'rangoli', 'paperbag', 'archmoon',
    'vinyl', 'bottle', 'seeds', 'crane', 'cradle', 'orbit',
    'curtain', 'medal', 'neon', 'sakura', 'compass', 'cylinder',
    'airmail', 'beacon', 'lotus', 'keys', 'domino', 'chest',
    'aurora', 'pop', 'flap', 'drone', 'stars', 'umbrella', 'starship', 'terminal',
    'hanukkiah', 'harvest', 'bauble', 'shutters', 'fir',
    'midnight', 'balldrop', 'confetti',
    'candybox', 'papercut', 'firecrackers',
    'fanous', 'diya',
    'wish', 'balloons', 'rings', 'aisle',
    'wafer', 'bauhaus',
    'claw', 'plushies', 'echan',
    'ecash',
] as const;

describe('links are forever', () => {
    it('every wrapper that ever shipped is still here, under the same id, and still valid', () => {
        for (const id of SHIPPED) {
            const def = wrapperById(id);
            expect(def, id).toBeDefined();
            expect(def!.id).toBe(id);
            expect(problems(def!), id).toEqual([]);
            // Its scene can be fetched, and the shelf knows it before that.
            expect(isScene(id), id).toBe(true);
            expect(shelfById(id)?.id, id).toBe(id);
        }
        expect(WRAPPERS.length).toBeGreaterThanOrEqual(SHIPPED.length);
    });

    // Set to `signal` on 2026-11-14, before the page went out. Changed to `bauhaus` on 2026-12-13, and to `ecash`
    // on 2026-12-16, by the owner. Only the look changes: no link names its fallback, and no address or stamp reads it.
    it('the wrapper a gift falls back to has not changed', () => {
        expect(DEFAULT_WRAPPER).toBe('ecash');
        expect(wrapperById(DEFAULT_WRAPPER)).toBeDefined();
    });

    it('a link is written with its wrapper as the path, and a wrapper id never collides with a folder the site serves', () => {
        const url = encodeLink({ version: 1, secret: new Uint8Array(16), wrapper: 'snowbox' }, 'https://egift.cash');
        expect(url).toBe('https://egift.cash/snowbox/#1.0.AAAAAAAAAAAAAAAAAAAAAA.snowbox');
        // The page reads the fragment only: with the path or without it, the same gift.
        expect(decodeFragment(new URL(url).hash)).toEqual(decodeFragment('#1.0.AAAAAAAAAAAAAAAAAAAAAA.snowbox'));
        for (const taken of ['assets', 'wrappers', 'og', 'thumbs', 'door', 'dev', 'src', 'lock', 'stories', 'api']) expect(wrapperById(taken), taken).toBeUndefined();
    });

    it('a plain link written in November 2026 still names the same address', async () => {
        const link = decodeFragment('#1.0.AwoRGB8mLTQ7QklQV15lbA.snowbox');
        expect(link).not.toBeNull();
        expect(link!.wrapper).toBe('snowbox');
        expect(placeOf(link!, await unlockKey(link!)).address).toBe('ecash:qrftx36cgunlvaggpvlcq727sul092l9eusnplqk07');
    });

    it('a link with a wish and a riddle still reads the same, and the same answer still opens it', async () => {
        const link = decodeFragment('#1.12.AwoRGB8mLTQ7QklQV15lbA.inkwash.Q2jDumMgbeG7q25nIQ.Q29uIGfDrCBrw6p1IG1lbyBtZW8_');
        expect(link).not.toBeNull();
        expect(link!.wrapper).toBe('inkwash');
        expect(link!.wish).toBe('Chúc mừng!');
        expect(link!.riddle).toBe('Con gì kêu meo meo?');
        // The answer is folded the way it always was: marks and case do not matter.
        expect(placeOf(link!, await unlockKey(link!, 'Mèo')).address).toBe('ecash:qqtfwlhe3eevf9xpzx9j4tfezzwkcx78dqvv853ujj');
        expect(placeOf(link!, await unlockKey(link!, ' MEO ')).address).toBe('ecash:qqtfwlhe3eevf9xpzx9j4tfezzwkcx78dqvv853ujj');
    }, 30000);

    // The first timed link: the secret 00 01 … 0f, locked until 1 Jan 2027, 00:00 UTC. Its time is part of its
    // address: the same key with no time, or with another, is another address, and this one must stay this one.
    it('a timed link written in November 2026 still names the same address, and the same lock', async () => {
        const link = decodeFragment('#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA');
        expect(link).not.toBeNull();
        expect(link!.wrapper).toBe('snowbox');
        expect(link!.opensAt).toBe(1798761600);
        const place = placeOf(link!, await unlockKey(link!));
        expect(place.address).toBe('ecash:pzzd86xy5rks5vfqz2p9ehum5fu7gam48cff9dea0s');
        expect([...place.redeem!].map(b => b.toString(16).padStart(2, '0')).join('')).toBe('0480ec366bb1752102dbee19bce4d087a38c108cb8565cfc392795cf3c8b06ecfa08e85dde2995b5a5ac');
        // Written again, it is the same link: the time is never dropped on the way.
        expect(encodeLink(link!, 'https://egift.cash')).toBe('https://egift.cash/snowbox/#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA');
        // The same link with its time cut off is a plain link to another address, which this gift was never at.
        const cut = decodeFragment('#1.0.AAECAwQFBgcICQoLDA0ODw.snowbox');
        expect(placeOf(cut!, await unlockKey(cut!)).address).toBe('ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e');
        // A link that carries something only a later page knows is refused as such, never read as far as it goes.
        expect(readFragment('#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA_wEA')).toEqual({ kind: 'newer' });
        expect(decodeFragment('#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA_wEA')).toBeNull();
    });

    // "Show the amount first" (tag 0x03, December 2026) is the page's manner, never part of a key or an address: the
    // same link with and without it names the very same places.
    it('a link with the mark that shows its amount first names the same address as the link without it: riddle, timed, shared', async () => {
        // The riddle link above, with the mark (flags + 64, and the one record 03 00).
        const riddle = decodeFragment('#1.76.AwoRGB8mLTQ7QklQV15lbA.inkwash.Q2jDumMgbeG7q25nIQ.Q29uIGfDrCBrw6p1IG1lbyBtZW8_.AwA');
        expect(riddle!.showAmount).toBe(true);
        expect(placeOf(riddle!, await unlockKey(riddle!, 'Mèo')).address).toBe('ecash:qqtfwlhe3eevf9xpzx9j4tfezzwkcx78dqvv853ujj');
        // The first timed link, with the mark after its time.
        const timed = decodeFragment('#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyAAwA');
        expect(timed!.showAmount).toBe(true);
        expect(timed!.opensAt).toBe(1798761600);
        expect(placeOf(timed!, await unlockKey(timed!)).address).toBe('ecash:pzzd86xy5rks5vfqz2p9ehum5fu7gam48cff9dea0s');
        // A shared link without a question, with and without the mark: every one of its gifts at the same place.
        const plainMany = decodeFragment('#1.32.AAECAwQFBgcICQoLDA0ODw.snowbox');
        const shownMany = decodeFragment('#1.96.AAECAwQFBgcICQoLDA0ODw.snowbox.AwA');
        expect(plainMany!.many).toBe(true);
        expect(shownMany!.showAmount).toBe(true);
        for (let i = 0; i < BATCH_MAX; i++) expect(placeOf(shownMany!, deriveKey(shownMany!.secret, i)).address).toBe(placeOf(plainMany!, deriveKey(plainMany!.secret, i)).address);
        expect(placeOf(shownMany!, deriveKey(shownMany!.secret, 0)).address).toBe('ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e');
    }, 30000);

    // Links of more than nine gifts (tag 0x04 "count", 2 December 2026): one link for all, no riddle. Frozen here as
    // they were first written: the same bytes must always name the same gifts, and the first nine of them are the very
    // places the nine-gift link of the same secret names.
    it('a link of 12 and of 45 gifts written in December 2026 still reads the same and names the same addresses', () => {
        const nine = decodeFragment('#1.32.AAECAwQFBgcICQoLDA0ODw.snowbox')!;
        const cases = [
            ['#1.96.AAECAwQFBgcICQoLDA0ODw.snowbox.BAEM', 12, 'ecash:qptszven57dndw4z8cxy725yml97uha3w5ey9630pz'],
            ['#1.96.AAECAwQFBgcICQoLDA0ODw.snowbox.BAEt', 45, 'ecash:qq765esv3nfsdeathjy4vw284xt5c2dj6s0ypxcyf5'],
        ] as const;
        for (const [frag, n, last] of cases) {
            const link = decodeFragment(frag);
            expect(link).not.toBeNull();
            expect(link!.many).toBe(true);
            expect(link!.count).toBe(n);
            expect(encodeLink(link!, 'https://egift.cash')).toBe('https://egift.cash/snowbox/' + frag);
            expect(placeOf(link!, deriveKey(link!.secret, 9)).address).toBe('ecash:qquge34fmlrg98yw6pc7kcyg9h29nu66huymxet902');
            expect(placeOf(link!, deriveKey(link!.secret, n - 1)).address).toBe(last);
            for (let i = 0; i < BATCH_MAX; i++) expect(placeOf(link!, deriveKey(link!.secret, i)).address).toBe(placeOf(nine, deriveKey(nine.secret, i)).address);
        }
        // Timed and showing its amount: the time comes first, then the mark, then the count.
        const timed = decodeFragment('#1.96.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyAAwAEAS0')!;
        expect([timed.opensAt, timed.showAmount, timed.count]).toEqual([1798761600, true, 45]);
        expect(placeOf(timed, deriveKey(timed.secret, 44)).address).toBe('ecash:ppypp3rsvlr88kvlmxqxzwcyltal92juxq4xjm405n');
    });

    // The shared accents, as they went out on 15 November 2026. A recipe names an accent by its place here
    // (`ca` the first): add new ones after the last line, never move one, never change a shade.
    it('the shared accents keep their places and their shades', () => {
        expect(ACCENTS.slice(0, 14)).toEqual([
            ['#17181C', '#FFFFFF', '#F3F1EC', '#15161A'],
            ['#435B70', '#FFFFFF', '#AFC7DD', '#081520'],
            ['#25397E', '#FFFFFF', '#9FB6F2', '#0E1321'],
            ['#0074C2', '#FFFFFF', '#76B6F7', '#091521'],
            ['#006580', '#FFFFFF', '#7ACAE9', '#03171E'],
            ['#006566', '#FFFFFF', '#72D0D0', '#021818'],
            ['#4C6340', '#FFFFFF', '#B4CDA7', '#0E1709'],
            ['#686722', '#FFFFFF', '#C9C984', '#151505'],
            ['#9A4825', '#FFFFFF', '#EEA285', '#1F0F09'],
            ['#7E1E35', '#FFFFFF', '#F09DA6', '#1F0E10'],
            ['#984260', '#FFFFFF', '#F3A3BB', '#1F0E13'],
            ['#852E6D', '#FFFFFF', '#E79BCE', '#1D0E18'],
            ['#5E4065', '#FFFFFF', '#CFB2D6', '#1A0F1C'],
            ['#5E3D9E', '#FFFFFF', '#BCA9F7', '#151120'],
        ]);
    });

    // Which toy a gift gives goes by its number and by where a toy stands in the list: neither ever changes.
    it('a gift of a wrapper that has several pictures gives the same one for ever', () => {
        const toys = ['bear', 'rabbit', 'capy', 'fox', 'panda', 'cat', 'octopus', 'penguin', 'frog', 'elephant', 'owl', 'whale'].map(k => `toy-${k}.svg`);
        for (const id of ['claw', 'plushies']) {
            const lists = wrapperById(id)!.layers.flatMap(l => (l.picks ? [l.picks] : []));
            expect(lists.length, id).toBeGreaterThan(0);
            for (const l of lists) expect(l, id).toEqual(toys);
        }
        const list = (id: string): readonly string[] => wrapperById('echan')!.layers.find(l => l.id === id)!.picks!;
        const photos = list('photo');
        expect(photos).toEqual(['celebrate-2', 'happy', 'shy-3', 'celebrate-3', 'happy-2', 'studying', 'shy-2', 'observing', 'neutral-2', 'celebrate', 'alert-2', 'studying-2'].map(k => `photo-${k}.webp`));
        // The word under each picture is the mood in its name, and so is its firework.
        const mood = photos.map(p => /^photo-([a-z]+)/.exec(p)![1]);
        expect(list('mood')).toEqual(mood.map(m => `mood-${m}.svg`));
        expect(list('rays')).toEqual(mood.map(m => `rays-${m}.svg`));
        expect(list('fly-a')).toEqual(mood.map(m => `bit-${m}-a.svg`));
        expect(list('fly-b')).toEqual(mood.map(m => `bit-${m}-b.svg`));
        expect(list('fall').map((b, i) => [b, list('rise')[i]].filter(x => x !== 'bit-none.svg'))).toEqual(mood.map(m => [`bit-${m}-c.svg`]));
        expect(giftNumber('ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e')).toBe(524803029);
        expect(pickOf(picked(wrapperById('claw')!, giftNumber('ecash:qqw8yh5y4zsyl8wlfg7uaysqq88c3zc2vcdtn9ym4e', 3)))).toBe((524803029 + 3) % 12);
    });

    it('a dressed link written in November 2026 still reads the same and dresses the gift the same way', () => {
        // The fourth accent, the tech face, no opening tune.
        const recipe = formatRecipe({ accent: 3, face: 'tech', quiet: true });
        expect(recipe).toBe('1cdftsq');
        const url = encodeLink({ version: 1, secret: new Uint8Array(16), wrapper: 'snowbox', recipe }, 'https://egift.cash');
        expect(url).toBe('https://egift.cash/snowbox/#1.2.AAAAAAAAAAAAAAAAAAAAAA.snowbox.1cdftsq');
        const link = decodeFragment(new URL(url).hash);
        expect(link!.wrapper).toBe('snowbox');
        expect(link!.recipe).toBe('1cdftsq');
        expect(parseRecipe(link!.recipe)).toEqual({ accent: 3, face: 'tech', quiet: true });
        const plain = wrapperById('snowbox')!;
        const look = dressed(plain, link!.recipe);
        // Snowbox is a light capsule: the light shade of the fourth accent, white written on it.
        expect(look.theme).toEqual({ ...plain.theme, accent: '#0074C2', onAccent: '#FFFFFF', face: 'tech' });
        expect(look.sound).toEqual({ v: 1, inst: plain.sound!.inst, tonic: plain.sound!.tonic });
        expect(look.id).toBe('snowbox');
        expect(look.layers).toBe(plain.layers);
        expect(problems(look)).toEqual([]);
        // A recipe is not signed. One that asks for what the page does not have changes nothing, and never fails.
        for (const odd of ['1cz', '1c9', 'zzz', '1']) {
            const l = decodeFragment(`#1.2.AAAAAAAAAAAAAAAAAAAAAA.snowbox.${odd}`);
            expect(l, odd).not.toBeNull();
            expect(dressed(plain, l!.recipe), odd).toBe(plain);
        }
    });
});

describe('stamps are forever', () => {
    it('the three stamp markers keep their bytes, and 0x12 keeps its cap of 103 outputs', () => {
        const a = new Uint8Array(20).fill(0xaa);
        const b = new Uint8Array(20).fill(0xbb);
        // A higher cap, or any other meaning, is a new action byte: never a change to these.
        expect(stampOpReturnRaw('mecha', a)).toBe('0445474946020010056d6563686114' + 'aa'.repeat(20));
        expect(batchOpReturnRaw('mecha', [a, b])).toBe('0445474946020011056d6563686114' + 'aa'.repeat(20) + '14' + 'bb'.repeat(20));
        expect(stampAllOpReturnRaw('mecha')).toBe('0445474946020012056d65636861');
        expect(STAMP_ALL_MAX_OUTPUTS).toBe(103);
        expect(BATCH_MAX).toBe(9);
    });
});
