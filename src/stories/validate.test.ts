import { describe, expect, it } from 'vitest';
import { STORY_LIMITS, beatMs, captionMs, charsOf, storyMs, type StoryDef, type StoryWords } from './format';
import { storyProblems, wordsProblems } from './validate';

/* The story format's own rules, each on a small made-up story: what passes, and what each rule refuses. */

const beat = (n: number): StoryDef['beats'][number] => ({
    backdrop: '#f4efe3',
    layers: [
        { id: 'mesh', art: `mesh-${n}.svg`, box: [0, 0, 360, 450] },
        { id: 'disc', art: 'disc.svg', box: [130, 175, 100, 100] },
    ],
    open: [{ kind: 'move', layer: 'disc', at: 0, dur: 1200, ease: 'out', to: { y: -20 } }],
    afterglow: [{ layer: 'disc', field: 'y', amp: 2, period: 3000 }],
    figures: [[{ at: 0, pitch: 64, dur: 600 }, { at: 600, pitch: 71, dur: 1400, gain: 0.4 }], [{ at: 0, pitch: 76, dur: 800 }]],
});

const STORY: StoryDef = { id: 'sample', size: [360, 450], sound: { inst: 'tine', tonic: 64 }, beats: [beat(1), beat(2), { ...beat(3), figures: [[{ at: 0, pitch: 64, dur: 2000 }]] }], link: 'ecash', fixed: ['eCash', 'XEC'] };

const WORDS: StoryWords = {
    msPerChar: 85,
    replay: 'Play again',
    close: 'Close',
    title: 'What is eCash?',
    captions: [['eCash is a kind of money.', 'Its unit is XEC.'], ['A wallet holds your own keys.', 'Keep them to yourself.'], ['eCash in your wallet is yours.']],
    end: 'Learn more at e.cash.',
    open: 'Open e.cash',
};

const clone = <T>(v: T): any => JSON.parse(JSON.stringify(v));
const bad = (mutate: (d: any) => void): string => {
    const d = clone(STORY);
    mutate(d);
    return storyProblems(d).join(' ');
};
const badWords = (mutate: (w: any) => void, lang: Parameters<typeof wordsProblems>[1] = 'en', story: any = STORY): string => {
    const w = clone(WORDS);
    mutate(w);
    return wordsProblems(w, lang, story).join(' ');
};

describe('a story', () => {
    it('the sample story and its words pass', () => {
        expect(storyProblems(STORY)).toEqual([]);
        expect(wordsProblems(WORDS, 'en', STORY)).toEqual([]);
    });

    it('carries only the fields of the format, as data', () => {
        expect(bad(d => (d.extra = 1))).toMatch(/unknown field "extra"/);
        expect(bad(d => (d.beats[0].idle = []))).toMatch(/beat 1 has an unknown field "idle"/);
        expect(bad(d => (d.beats[0].revealAt = 0))).toMatch(/unknown field "revealAt"/);
        expect(bad(d => (d.beats[0].sound = {}))).toMatch(/unknown field "sound"/);
        expect(bad(d => (d.sound.score = []))).toMatch(/unknown field "score"/);
        const getter = clone(STORY);
        Object.defineProperty(getter, 'link', { enumerable: true, get: () => 'ecash' });
        expect(storyProblems(getter).join(' ')).toMatch(/getter or setter/);
        expect(storyProblems(null)).toEqual(['A story must be a plain object.']);
        expect(storyProblems(new Proxy({}, { ownKeys: () => { throw new Error('no'); } }))).toEqual(['The story could not be read safely (a hostile or broken object).']);
    });

    it('has an id of the wrappers\' kind and a canvas', () => {
        expect(bad(d => (d.id = 'Ecash'))).toMatch(/story id/);
        expect(bad(d => (d.id = 'a'.repeat(25)))).toMatch(/story id/);
        expect(bad(d => (d.size = [360]))).toMatch(/size/);
        expect(bad(d => (d.size = [360, 50]))).toMatch(/size/);
    });

    it(`has ${STORY_LIMITS.beats[0]} to ${STORY_LIMITS.beats[1]} beats`, () => {
        expect(bad(d => (d.beats = d.beats.slice(0, 1)))).toMatch(/2 to 8 beats/);
        expect(bad(d => (d.beats = Array.from({ length: 9 }, () => d.beats[0])))).toMatch(/2 to 8 beats/);
        expect(bad(d => (d.beats = Array.from({ length: 8 }, () => d.beats[0])))).toBe('');
    });

    it('holds each beat to every rule of a wrapper\'s opening', () => {
        // A movement of at most 6000 ms.
        expect(bad(d => (d.beats[1].open[0].dur = 6001))).toMatch(/beat 2: The opening lasts 6001 ms; the most allowed is 6000 ms/);
        expect(bad(d => (d.beats[1].open[0].dur = 5999))).toBe('');
        // At most 24 layers, a known move, a layer that exists, a loop no faster than the wrappers'.
        expect(bad(d => (d.beats[0].layers = Array.from({ length: 25 }, (_, i) => ({ id: `l${i}`, art: 'a.svg', box: [0, 0, 1, 1] }))))).toMatch(/beat 1: A wrapper needs 1 to 24 layers/);
        expect(bad(d => (d.beats[0].open[0].kind = 'fly'))).toMatch(/beat 1: step 0 has an unknown kind/);
        expect(bad(d => (d.beats[0].open[0].layer = 'none'))).toMatch(/names a layer that does not exist/);
        expect(bad(d => (d.beats[0].afterglow[0].period = 600))).toMatch(/afterglow 0 period/);
        expect(bad(d => (d.beats[2].layers[0].art = '../x.svg'))).toMatch(/beat 3: layer 0 art/);
        expect(bad(d => (d.beats[0].backdrop = 'red'))).toMatch(/beat 1: The backdrop/);
        // A beat with no movement at all is a still picture: allowed.
        expect(bad(d => (d.beats[0].open = []))).toBe('');
    });

    it('a beat is checked under a plain name: no name of the house is needed or allowed', () => {
        expect(bad(d => (d.id = 'ecash'))).toBe('');
    });

    it('a figure is short notes on the story\'s one instrument, over before the shortest caption ends', () => {
        const limit = STORY_LIMITS.figureEndMs;
        expect(bad(d => (d.beats[0].figures[0] = [{ at: 0, pitch: 64, dur: limit }]))).toBe('');
        expect(bad(d => (d.beats[0].figures[0] = [{ at: 1, pitch: 64, dur: limit }]))).toMatch(/beat 1 figure 1: the figure ends at 3201 ms; a figure must be over by 3200 ms/);
        // The last beat's may ring on into the end card.
        expect(bad(d => (d.beats[2].figures[0] = [{ at: 0, pitch: 64, dur: 4000 }, { at: 2000, pitch: 71, dur: 4000 }]))).toBe('');
        expect(bad(d => (d.beats[2].figures[0] = [{ at: 2001, pitch: 71, dur: 4000 }]))).toMatch(/beat 3 figure 1: .*6000 ms/);
        expect(bad(d => (d.beats[1].figures[0] = [{ at: 2001, pitch: 71, dur: 4000 }]))).toMatch(/beat 2 figure 1/);
        // Notes, pitch and strength as a wrapper's tune; at most 16 notes.
        expect(bad(d => (d.beats[0].figures[0] = Array.from({ length: 17 }, (_, i) => ({ at: i * 100, pitch: 64, dur: 50 }))))).toMatch(/1 to 16 notes/);
        expect(bad(d => (d.beats[0].figures[0] = Array.from({ length: 16 }, (_, i) => ({ at: i * 100, pitch: 64, dur: 50 }))))).toBe('');
        expect(bad(d => (d.beats[0].figures[0] = []))).toMatch(/1 to 16 notes/);
        expect(bad(d => (d.beats[0].figures[0][0].pitch = 120))).toMatch(/the figure\[0\]\.pitch must be between 36 and 96/);
        expect(bad(d => (d.beats[0].figures[0] = Array.from({ length: 7 }, () => ({ at: 0, pitch: 64, dur: 500, gain: 0.3 }))))).toMatch(/notes at once/);
        expect(bad(d => (d.beats[0].figures[0][0].src = 'x.mp3'))).toMatch(/unknown field "src"/);
        // At most one figure per caption, and a caption has at most two.
        expect(bad(d => d.beats[0].figures.push([{ at: 0, pitch: 64, dur: 100 }]))).toMatch(/at most 2 figures/);
        // Notes need the story's sound, from the closed list of instruments.
        expect(bad(d => delete d.sound)).toMatch(/no sound to play them on/);
        expect(bad(d => (d.sound.inst = 'kazoo'))).toMatch(/sound\.inst/);
        expect(bad(d => (d.sound.tonic = 100))).toMatch(/sound\.tonic/);
        expect(bad(d => {
            delete d.sound;
            for (const b of d.beats) delete b.figures;
        })).toBe('');
    });

    it('its end card links only from a closed list, and its fixed names are plain words', () => {
        expect(bad(d => (d.link = 'https://example.com'))).toMatch(/link must be "ecash"/);
        expect(bad(d => delete d.link)).toBe('');
        expect(bad(d => (d.fixed = ['e.cash']))).toMatch(/fixed name/);
        expect(bad(d => (d.fixed = Array.from({ length: 9 }, () => 'XEC')))).toMatch(/at most 8 names/);
    });
});

describe("a story's words", () => {
    it('one list of one or two captions per beat; at most one figure per caption', () => {
        expect(badWords(w => w.captions.pop())).toMatch(/3 lists, one per beat/);
        expect(badWords(w => w.captions[2].push('Two.', 'Three.'))).toMatch(/beat 3 must have 1 or 2 captions/);
        expect(badWords(w => (w.captions[1] = []))).toMatch(/beat 2 must have 1 or 2 captions/);
        // Beat 1 has two figures: it needs two captions.
        expect(badWords(w => w.captions[0].pop())).toMatch(/beat 1 has 2 figures of notes and 1 captions/);
    });

    it('a caption is one plain line, never empty', () => {
        expect(badWords(w => (w.captions[0][0] = ''))).toMatch(/beat 1 caption 1 must be a line of words/);
        expect(badWords(w => (w.captions[0][0] = '   '))).toMatch(/must be a line of words/);
        expect(badWords(w => (w.captions[0][0] = 7))).toMatch(/must be a line of words/);
        expect(badWords(w => (w.captions[0][0] = 'Two\nlines.'))).toMatch(/line break/);
        expect(badWords(w => (w.captions[0][0] = 'Some <b>bold</b>.'))).toMatch(/markup/);
        expect(badWords(w => (w.captions[0][0] = 'Hidden\u200bspace.'))).toMatch(/invisible/);
        expect(badWords(w => (w.captions[0][0] = ' Leading.'))).toMatch(/spaces/);
        expect(badWords(w => (w.captions[0][0] = 'Two  spaces.'))).toMatch(/spaces/);
        expect(badWords(w => (w.captions[0][0] = { text: 'x' }))).toMatch(/must be a line of words/);
    });

    it('a caption names no place to go and no one to write to; the end card may name the story\'s own site', () => {
        for (const c of ['See e.cash.', 'Go to https://x.org', 'www.example', 'Ask @someone', 'ecash:qp3wjpa3tjlj04', 'Join t.me now', 'Visit cashtab.com'])
            expect(badWords(w => (w.captions[1][0] = c)), c).toMatch(/web address, a handle or a wallet address/);
        expect(badWords(w => (w.captions[1][0] = 'The fee is about 2 XEC. It is final.'))).toBe('');
        expect(badWords(w => (w.end = 'Learn more at cashtab.com.'))).toMatch(/end holds a web address/);
        expect(badWords(w => (w.end = 'Learn more at e.cash or x.org.'))).toMatch(/end holds a web address/);
        expect(badWords(w => (w.open = 'Open e.cash.org'))).toMatch(/open holds a web address/);
        // Without a link, the site may not be named, and there is no button to it.
        const plain = { ...STORY, link: undefined };
        expect(badWords(w => delete w.open, 'en', plain)).toMatch(/end holds a web address/);
        expect(badWords(w => delete w.end, 'en', plain)).toMatch(/open is a button to the story's link/);
        expect(badWords(w => {
            delete w.end;
            delete w.open;
        }, 'en', plain)).toBe('');
        // With a link, its button needs a name.
        expect(badWords(w => delete w.open)).toMatch(/open must be a line of words/);
    });

    it('a caption is at most 90 characters, 70 in Vietnamese, 40 in Japanese, Korean and Chinese; marks are not counted', () => {
        const of = (n: number): string => 'a'.repeat(n);
        expect(badWords(w => (w.captions[2][0] = of(90)))).toBe('');
        expect(badWords(w => (w.captions[2][0] = of(91)))).toMatch(/at most 90 characters, not 91/);
        expect(badWords(w => (w.captions[2][0] = of(71)), 'vi')).toMatch(/at most 70 characters/);
        expect(badWords(w => (w.captions[2][0] = of(70)), 'vi')).toBe('');
        for (const lang of ['ja', 'ko', 'zh-Hans', 'zh-Hant'] as const) {
            expect(badWords(w => (w.captions[2][0] = of(41)), lang), lang).toMatch(/at most 40 characters/);
            expect(badWords(w => (w.captions[2][0] = of(40)), lang), lang).toBe('');
        }
        // A Thai caption: the marks stacked on its letters are not characters of their own.
        expect(charsOf('ที่นี่')).toBe(2);
        expect(charsOf('chìa khoá')).toBe(9);
        expect(charsOf('chìa khoá')).toBe(9);
        // A Korean syllable is one character, however it was typed.
        expect(charsOf('지갑')).toBe(2);
        expect(charsOf('지갑'.normalize('NFD'))).toBe(2);
    });

    it('the names kept in every language are written exactly so', () => {
        expect(badWords(w => (w.captions[0][1] = 'Its unit is xec.'))).toMatch(/writes "xec"; the name is spelled "XEC"/);
        expect(badWords(w => (w.captions[0][0] = 'ECash is a kind of money.'))).toMatch(/writes "ECash"/);
    });

    it('the buttons and the dialog have names; the pace of reading is from 70 to 300 ms a character', () => {
        expect(badWords(w => (w.replay = ''))).toMatch(/replay must be a line of words/);
        expect(badWords(w => delete w.close)).toMatch(/close must be a line of words/);
        expect(badWords(w => (w.title = 'x'.repeat(41)))).toMatch(/title must be at most 40/);
        expect(badWords(w => (w.msPerChar = 69))).toMatch(/msPerChar/);
        expect(badWords(w => (w.msPerChar = 301))).toMatch(/msPerChar/);
        expect(badWords(w => (w.msPerChar = '85'))).toMatch(/msPerChar/);
        expect(badWords(w => (w.extra = 'x'))).toMatch(/unknown field "extra"/);
        expect(wordsProblems(null, 'en', STORY)).toEqual(['The words must be a plain object.']);
    });

    it('the whole story, in any language, runs at most 90 seconds', () => {
        const long = (w: any): void => {
            w.captions = [['a'.repeat(90), 'a'.repeat(90)], ['a'.repeat(90), 'a'.repeat(90)], ['a'.repeat(90)]];
        };
        // Five captions of at most 9.2 s each, three beats: under the limit.
        expect(badWords(long)).toBe('');
        const eight = { ...STORY, beats: Array.from({ length: 8 }, (_, i) => beat(i)) };
        const many = (w: any): void => {
            w.captions = Array.from({ length: 8 }, () => ['a'.repeat(80), 'a'.repeat(80)]);
        };
        expect(badWords(many, 'en', eight)).toMatch(/The story runs 135\.6 s in this language; at most 90 s/);
    });
});

describe('the time of a caption, a beat and a story', () => {
    it('a caption stands 1.5 s and the reading of its characters, from 3.5 s to 9.2 s', () => {
        expect(captionMs('a'.repeat(30), 85)).toBe(1500 + 30 * 85);
        expect(captionMs('a', 85)).toBe(3500);
        expect(captionMs('a'.repeat(200), 85)).toBe(9200);
        expect(captionMs('ที่นี่', 100)).toBe(3500);
    });

    it('a beat stands for its captions, and never less than its movement and its last figure need', () => {
        const b = { open: [{ kind: 'move' as const, layer: 'a', at: 0, dur: 1000, to: {} }] };
        expect(beatMs(b, [4000, 3500])).toBe(7500);
        expect(beatMs({ open: [{ kind: 'move' as const, layer: 'a', at: 2000, dur: 4000, to: {} }] }, [3500])).toBe(6500);
        // The second figure starts with the second caption.
        expect(beatMs({ open: [], figures: [[{ at: 0, pitch: 60, dur: 100 }], [{ at: 0, pitch: 60, dur: 3200 }]] }, [3500, 3500])).toBe(3500 + 3200 + 300);
        // A figure that outlasts its caption: the beat waits for it.
        expect(beatMs({ open: [], figures: [[{ at: 0, pitch: 60, dur: 6000 }]] }, [3500])).toBe(6000 + 300);
        expect(beatMs({ open: [], figures: [[], [{ at: 0, pitch: 60, dur: 6000 }]] }, [3500, 3500])).toBe(3500 + 6000 + 300);
    });

    it('a story is its beats one after another, with a cross-fade of 400 ms between two', () => {
        const words = { msPerChar: 85, captions: [['a'], ['a', 'a'], ['a']] };
        const beats = [{ open: [] }, { open: [] }, { open: [] }];
        expect(storyMs(beats, words)).toBe(3500 + 7000 + 3500 + 2 * 400);
    });
});
