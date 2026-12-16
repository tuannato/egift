import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* The stage, stood in for. While `art.hold` is set, each stage drawn carries a picture that has not arrived yet, so the
   sheet waits for it until a test lets it arrive. */
const art = vi.hoisted(() => ({ hold: false, imgs: [] as HTMLImageElement[] }));
vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return {
        ...real,
        mountStage: (host: HTMLElement, def: unknown, opts: { onReveal?: () => void }) => {
            if (art.hold) {
                const img = document.createElement('img');
                Object.defineProperty(img, 'complete', { value: false });
                host.append(img);
                art.imgs.push(img);
            }
            return fakeMountStage(host, def, opts);
        },
    };
});
/* The page's sound, its calls seen: what is woken, and when. */
const order = vi.hoisted(() => [] as string[]);
vi.mock('./sound', async orig => {
    const real = await orig<typeof import('./sound')>();
    return {
        ...real,
        wake: vi.fn(() => {
            order.push('wake');
            return real.wake();
        }),
    };
});

import '../i18n/all';
import { ALL_LANGS, setLang, t } from '../i18n';
import { STORIES } from '../stories';
import { story as ecash } from '../stories/beats-ecash';
import { SHELF } from '../wrappers/shelf';
import { forgetScenes, setSceneLoader } from '../wrappers/scenes';
import { OPEN_STORY, STORY_CTA, storyAfter, storyOf } from '../wrappers/meta';
import { setReloadForTests, type Ask } from './staleBuild';
import { LIVE, closeStory, isStoryOpen, setStoryLoaders, storyMay, watchStory, type Kind, type Step, type StoryEnv, type StoryFacts, type StoryLoaders, type StoryMay } from './storyEntry';
import { words as en } from './storyWords/storyWords-ecash-en';
import { words as vi_ } from './storyWords/storyWords-ecash-vi';
import { boot, createGift, flush, resetPage, type Booted } from './testkit';
import { STORY_KEY } from './innerEntry';
import { encodeLink, newSecret } from '../core';
import * as sound from './sound';
import * as player from './story';

/* ------------------------------------------------------------------ the table */

const BASE: StoryFacts = {
    kind: 'plain',
    addr: 'ecash:qa',
    state: 'funded',
    opened: false,
    revealed: false,
    finished: false,
    whole: false,
    tookHere: false,
    locked: false,
    autoTake: false,
    final: true,
    token: false,
    named: 'ecash',
    drawn: 'ecash',
};
const OPEN = { opened: true, revealed: true };

const OFF: StoryMay = { control: 'off', mode: 'free', row: null, auto: false };
const ON: StoryMay = { control: 'on', mode: 'free', row: null, auto: false };
const DIS: StoryMay = { control: 'disabled', mode: 'free', row: null, auto: false };

/** Each state of a gift's screen, and what it gives when its kind of link is live. `done` marks the one "done" row. */
const STATES: readonly { name: string; facts: StoryFacts | null; row: StoryMay; done?: true }[] = [
    { name: '1 no gift state (question, waiting room, guard scene)', facts: null, row: ON },
    { name: '3 being read', facts: { ...BASE, state: 'loading' }, row: ON },
    { name: '3 no answer', facts: { ...BASE, state: 'unread' }, row: ON },
    { name: '4 empty', facts: { ...BASE, state: 'empty' }, row: ON },
    { name: '4 taken', facts: { ...BASE, state: 'taken' }, row: ON },
    { name: '5 deposit not final', facts: { ...BASE, final: false }, row: OFF },
    { name: '6 done', facts: { ...BASE, ...OPEN, finished: true, whole: true, tookHere: true, locked: true }, row: { ...ON, auto: true }, done: true },
    { name: '7 home, something left', facts: { ...BASE, ...OPEN, finished: true, whole: false, tookHere: true }, row: DIS },
    { name: '8 a take running', facts: { ...BASE, ...OPEN, locked: true }, row: DIS },
    { name: '9 a take about to start by itself', facts: { ...BASE, ...OPEN, autoTake: true }, row: DIS },
    { name: '10 the opening playing', facts: { ...BASE, opened: true, revealed: false }, row: DIS },
    { name: '11 wrapped', facts: BASE, row: { control: 'on', mode: 'held', row: 'open', auto: false } },
    { name: '12 open, not home', facts: { ...BASE, ...OPEN }, row: { control: 'on', mode: 'held', row: 'take', auto: false } },
    // A gift that holds a token is like any other, but its story never opens by itself.
    { name: 'a token gift, wrapped', facts: { ...BASE, token: true }, row: { control: 'on', mode: 'held', row: 'open', auto: false } },
    { name: 'a token gift, open', facts: { ...BASE, ...OPEN, token: true }, row: { control: 'on', mode: 'held', row: 'take', auto: false } },
    { name: 'a token gift, done', facts: { ...BASE, ...OPEN, token: true, finished: true, whole: true, tookHere: true, locked: true }, row: ON, done: true },
    { name: 'a token gift, deposit not final', facts: { ...BASE, token: true, final: false }, row: OFF },
];
const KINDS: readonly Kind[] = ['plain', 'shared', 'guarded'];
/** The live steps at each stage of the work. */
const STAGES: Readonly<Record<string, readonly Step[]>> = {
    none: [],
    doneOnly: ['done:plain', 'done:shared'],
    plain: ['done:plain', 'done:shared', 'plain'],
    shared: ['done:plain', 'done:shared', 'plain', 'shared'],
    all: ['done:plain', 'done:shared', 'plain', 'shared', 'guarded', 'done:guarded'],
};
const env = (live: Iterable<Step>, more: Partial<StoryEnv> = {}): StoryEnv => ({ live: new Set(live), still: false, hidden: false, seen: false, tried: new Set(), ...more });

describe('storyMay: the state table', () => {
    for (const [stage, live] of Object.entries(STAGES)) {
        for (const kind of KINDS) {
            it(`${stage}, ${kind} links`, () => {
                for (const s of STATES) {
                    const facts = s.facts === null ? null : { ...s.facts, kind };
                    const want = live.includes(kind) ? s.row : s.done && live.includes(`done:${kind}`) ? s.row : OFF;
                    expect(storyMay(kind, facts, env(live)), s.name).toEqual(want);
                }
            });
        }
    }

    it('as the page is now: every screen of a plain link, and the "done" screen of a shared link; every other cell is hidden', () => {
        expect(new Set(LIVE)).toEqual(new Set(STAGES.plain));
        for (const kind of KINDS)
            for (const s of STATES) {
                const want = kind === 'plain' ? s.row : s.done && kind === 'shared' ? s.row : OFF;
                expect(storyMay(kind, s.facts && { ...s.facts, kind }, { ...env([]), live: LIVE }), `${kind} ${s.name}`).toEqual(want);
            }
    });

    it('opens by itself only when every condition holds', () => {
        const done = STATES.find(s => s.done)!.facts!;
        const all = env(STAGES.all!);
        expect(storyMay('plain', done, all).auto).toBe(true);
        expect(storyMay('plain', { ...done, drawn: 'wafer' }, all).auto).toBe(false);
        expect(storyMay('plain', { ...done, named: 'wafer', drawn: 'wafer' }, all).auto).toBe(false);
        expect(storyMay('plain', { ...done, named: 'constructor', drawn: 'constructor' }, all).auto).toBe(false);
        expect(storyMay('plain', done, { ...all, still: true }).auto).toBe(false);
        expect(storyMay('plain', done, { ...all, hidden: true }).auto).toBe(false);
        expect(storyMay('plain', done, { ...all, seen: true }).auto).toBe(false);
        expect(storyMay('plain', done, { ...all, tried: new Set([done.addr]) }).auto).toBe(false);
        expect(storyMay('plain', done, { ...all, tried: new Set(['ecash:qb']) }).auto).toBe(true);
        // Whatever stops it, the control stays.
        expect(storyMay('plain', done, { ...all, seen: true }).control).toBe('on');
    });
});

/* ------------------------------------------------------------------ the wrappers' stories */

describe('which wrapper carries which story', () => {
    it('every story named is in the list of stories; every wrapper that carries one is on the shelf; each has its words', () => {
        const ids = SHELF.map(w => w.id);
        const carrying = ids.filter(id => storyOf({ id }) !== undefined);
        expect(carrying).toEqual(['ecash']);
        for (const id of carrying) expect(Object.keys(STORIES)).toContain(storyOf({ id })!.story);
        expect(Object.keys(STORIES)).toContain(OPEN_STORY);
        for (const id of Object.keys(STORIES)) {
            expect(STORY_CTA[id], id).toBeDefined();
            for (const l of ALL_LANGS) {
                setLang(l);
                expect(t(STORY_CTA[id]!).trim(), `${id} ${l}`).not.toBe('');
            }
        }
        setLang('en');
    });

    it('reads its own keys only, and after the take falls back to the page\'s own story', () => {
        expect(storyOf({ id: 'constructor' })).toBeUndefined();
        expect(storyOf({ id: '__proto__' })).toBeUndefined();
        expect(storyAfter('ecash')).toBe('ecash');
        expect(storyAfter('wafer')).toBe(OPEN_STORY);
        expect(storyAfter(undefined)).toBe(OPEN_STORY);
    });

    it('the words of the control, in every language: short, the same as the sheet\'s title, never the gift\'s own buttons', () => {
        for (const l of ALL_LANGS) {
            setLang(l);
            const s = t('story.cta.ecash');
            expect(s.length, l).toBeLessThanOrEqual(24);
            expect(s, l).not.toBe(t('pkg.take'));
            expect(s, l).not.toBe(t('pkg.open'));
        }
        setLang('vi');
        expect(t('story.cta.ecash')).toBe(vi_.title);
        setLang('en');
        expect(t('story.cta.ecash')).toBe(en.title);
    });
});

/* ------------------------------------------------------------------ opening a story */

/** Loaders whose every call is seen, answered when a test says so. */
function spyLoaders(): StoryLoaders & { calls: string[]; opened: ReturnType<typeof vi.fn>; answer(ok: boolean): void } {
    const opened = vi.fn((o: Parameters<typeof player.openStory>[0]) => player.openStory(o));
    const waiting: { ok: () => void; bad: (e: unknown) => void }[] = [];
    const later = <T>(name: string, value: () => T): Promise<T> => {
        order.push(name);
        l.calls.push(name);
        return new Promise<T>((ok, bad) => waiting.push({ ok: () => ok(value()), bad }));
    };
    const l = {
        calls: [] as string[],
        player: () => later('player', () => ({ openStory: opened })),
        opened,
        story: (id: string) => later(`story ${id}`, () => ecash),
        words: (id: string, lang: string) => later(`words ${id} ${lang}`, () => (lang === 'vi' ? vi_ : en)),
        answer(ok: boolean) {
            for (const w of waiting.splice(0)) {
                if (ok) w.ok();
                else w.bad(new TypeError(`Failed to fetch dynamically imported module: ${location.origin}/assets/story-OLD1.js`));
            }
        },
    };
    return l;
}

const cta = (a: Booted): HTMLButtonElement | null => a.root.querySelector('.home-title .home-title-story');
const say = (a: Booted): string => a.root.querySelector('.home-story-say')?.textContent ?? '';
const sheet = (): HTMLElement | null => document.querySelector('.story');

let app: Booted | null = null;
let entryTag: HTMLScriptElement | null = null;
beforeEach(() => {
    resetPage('en');
    art.hold = false;
    art.imgs.length = 0;
    order.length = 0;
    vi.mocked(sound.wake).mockClear();
});
afterEach(() => {
    closeStory();
    app?.stop();
    app = null;
    entryTag?.remove();
    entryTag = null;
    setReloadForTests(null);
    setStoryLoaders(null);
    setLang('en');
});

describe('watchStory', () => {
    it('opening from anywhere wakes the sound itself, before the three files are asked for in the same moment', () => {
        const l = spyLoaders();
        setStoryLoaders(l);
        void watchStory({ from: null });
        expect(order).toEqual(['wake', 'player', 'story ecash', 'words ecash en']);
        void watchStory({ from: null, story: 'ecash' });
        expect(order.length).toBe(4);
    });

    it('the language changes while the files come, wherever the press was: the player is not even asked', async () => {
        const l = spyLoaders();
        setStoryLoaders(l);
        const p = watchStory({ from: null });
        setLang('de');
        l.answer(true);
        expect(await p).toBeNull();
        expect(l.opened).not.toHaveBeenCalled();
        expect(isStoryOpen()).toBe(false);
    });

    it('while its pictures come the sheet counts as open; closed then, it is closed', async () => {
        const l = spyLoaders();
        const close = vi.fn();
        l.opened.mockImplementation(() => Object.assign(new Promise(() => {}), { close }));
        setStoryLoaders(l);
        void watchStory({ from: null });
        l.answer(true);
        await flush();
        expect(l.opened).toHaveBeenCalledTimes(1);
        expect(isStoryOpen()).toBe(true);
        closeStory();
        expect(close).toHaveBeenCalled();
    });
});

describe('"What is eCash?" on the home page', () => {
    it("the title's word eCash is a button that opens the story, named \"What is eCash?\"; no link to e.cash there; gone while a wrapper is worn", async () => {
        app = boot(undefined, { stay: true });
        await flush();
        const b = cta(app)!;
        expect(b).not.toBeNull();
        expect(b.tagName).toBe('BUTTON');
        expect(b.type).toBe('button');
        expect(b.textContent).toBe('eCash');
        expect(b.getAttribute('aria-label')).toBe(t('story.cta.ecash'));
        expect(b.classList.contains('ecash')).toBe(true);
        const title = app.root.querySelector('.home-title')!;
        expect(title.textContent).toBe(t('home.title'));
        expect(title.querySelector('a')).toBeNull();
        expect(app.root.querySelector('.home-story, .home-story-row')).toBeNull();
        // Nothing stands between the lead and the hint any more.
        const lead = app.root.querySelector('.home-body .lead')!;
        expect(lead.previousElementSibling!.classList.contains('home-head')).toBe(true);
        expect(lead.nextElementSibling!.classList.contains('home-hint')).toBe(true);
        (app.root.querySelector('.door[data-id="wafer"] .door-btn') as HTMLButtonElement).click();
        await flush();
        expect(cta(app)).toBeNull();
        expect(app.root.querySelector('.home-title')).toBeNull();
    });

    it('in every language the title keeps its words, and its eCash is the button, named in that language', async () => {
        for (const l of ALL_LANGS) {
            resetPage(l);
            app = boot(undefined, { stay: true });
            await flush();
            expect(app.root.querySelector('.home-title')!.textContent, l).toBe(t('home.title'));
            expect(cta(app)!.getAttribute('aria-label'), l).toBe(t('story.cta.ecash'));
            app.stop();
            app = null;
        }
        resetPage('vi');
        app = boot(undefined, { stay: true });
        await flush();
        expect(cta(app)!.getAttribute('aria-label')).toBe(vi_.title);
    });

    it('nothing of a story is fetched before a press; the press wakes the sound first, then asks for the three files at once', async () => {
        const l = spyLoaders();
        setStoryLoaders(l);
        app = boot(undefined, { stay: true });
        await flush();
        expect(l.calls).toEqual([]);
        expect(sound.wake).not.toHaveBeenCalled();
        cta(app)!.click();
        // In the press itself, before any answer: woken, then all three asked. (The counter's own press wakes it too.)
        expect(order.slice(-4)).toEqual(['wake', 'player', 'story ecash', 'words ecash en']);
        expect(isStoryOpen()).toBe(true);
        // A second press while they come asks for nothing more.
        cta(app)!.click();
        expect(l.calls.length).toBe(3);
        l.answer(true);
        await vi.waitFor(() => expect(sheet()).not.toBeNull());
        expect(document.querySelector('.story-row')).toBeNull();
        expect(isStoryOpen()).toBe(true);
    });

    it('the real files: the sheet opens, closes, and the focus goes back to the button', async () => {
        setStoryLoaders(null);
        app = boot(undefined, { stay: true });
        await flush();
        const b = cta(app)!;
        b.click();
        await vi.waitFor(() => expect(sheet()).not.toBeNull(), { timeout: 4000 });
        expect(document.querySelector('.story-cap')!.textContent).toBe(en.captions[0]![0]);
        expect(app.root.hasAttribute('inert')).toBe(true);
        (document.querySelector('.story-close') as HTMLButtonElement).click();
        expect(sheet()).toBeNull();
        expect(isStoryOpen()).toBe(false);
        expect(document.activeElement).toBe(b);
    });

    it('the language changes while the files come: nothing is shown', async () => {
        const l = spyLoaders();
        setStoryLoaders(l);
        app = boot(undefined, { stay: true });
        await flush();
        cta(app)!.click();
        setLang('de');
        l.answer(true);
        await flush(10);
        expect(sheet()).toBeNull();
        expect(isStoryOpen()).toBe(false);
    });

    it('closed while the files come: nothing is shown', async () => {
        const l = spyLoaders();
        setStoryLoaders(l);
        app = boot(undefined, { stay: true });
        await flush();
        cta(app)!.click();
        closeStory();
        l.answer(true);
        await flush(10);
        expect(l.opened).not.toHaveBeenCalled();
        expect(sheet()).toBeNull();
        expect(isStoryOpen()).toBe(false);
    });

    it('a failed fetch says so; the next press tries again; only the second failure asks whether a newer page is out', async () => {
        const dom = (window as unknown as { happyDOM?: { settings: { disableJavaScriptFileLoading: boolean; handleDisabledFileLoadingAsSuccess: boolean } } }).happyDOM;
        if (dom) Object.assign(dom.settings, { disableJavaScriptFileLoading: true, handleDisabledFileLoadingAsSuccess: true });
        entryTag = document.createElement('script');
        entryTag.type = 'module';
        entryTag.setAttribute('src', '/assets/index-OLD1.js');
        document.head.append(entryTag);
        const asked: string[] = [];
        const ask: Ask = async url => {
            asked.push(url);
            const main = new URL(url, location.href).pathname === '/';
            return main
                ? new Response('<!doctype html><script type="module" src="/assets/index-NEW2.js"></script>', { status: 200, headers: { 'content-type': 'text/html' } })
                : new Response('gone', { status: 404, headers: { 'content-type': 'text/html' } });
        };
        setReloadForTests(() => undefined, ask);
        const l = spyLoaders();
        setStoryLoaders(l);
        app = boot(undefined, { stay: true });
        await flush();
        cta(app)!.click();
        l.answer(false);
        await flush();
        expect(say(app)).toBe(t('pkg.neterr'));
        expect(asked).toEqual([]);
        expect(isStoryOpen()).toBe(false);
        cta(app)!.click();
        expect(l.calls.length).toBe(6);
        expect(say(app)).toBe('');
        l.answer(false);
        await vi.waitFor(() => expect(app!.root.querySelector('.home-head .newer-box')).not.toBeNull());
        expect(asked.length).toBeGreaterThan(0);
        expect(sheet()).toBeNull();
    });

    it('a failed fetch with no newer page out keeps the button, and the note goes after four seconds', async () => {
        setReloadForTests(() => undefined, () => Promise.reject(new TypeError('Failed to fetch')));
        const l = spyLoaders();
        setStoryLoaders(l);
        app = boot(undefined, { stay: true });
        await flush();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            for (let i = 0; i < 2; i++) {
                cta(app)!.click();
                l.answer(false);
                await vi.advanceTimersByTimeAsync(0);
                await vi.advanceTimersByTimeAsync(0);
            }
            expect(say(app)).toBe(t('pkg.neterr'));
            await vi.advanceTimersByTimeAsync(4000);
            expect(say(app)).toBe('');
        } finally {
            vi.useRealTimers();
        }
        await flush();
        expect(cta(app)).not.toBeNull();
        expect(app.root.querySelector('.newer-box')).toBeNull();
    });
});

/* ------------------------------------------------------------------ beside the preview: the shop and the picker */

const wear = async (a: Booted, id: string): Promise<void> => {
    (a.root.querySelector(`.door[data-id="${id}"] .door-btn`) as HTMLButtonElement).click();
    await flush();
};
const watchBtn = (a: Booted): HTMLButtonElement | null => a.root.querySelector('.home-watch');
const pickStory = (a: Booted): HTMLButtonElement => a.root.querySelector('.btn-story') as HTMLButtonElement;
const choose = async (a: Booted, id: string): Promise<void> => {
    (a.root.querySelector(`.pick.case[data-id="${id}"]`) as HTMLButtonElement).click();
    await flush();
};
/** A wrapper on the shelf that carries no story. */
const PLAIN = SHELF.find(d => storyOf(d) === undefined)!.id;
const CSS = (name: string): string => readFileSync(join(process.cwd(), 'src/styles', name), 'utf8');

describe('the shelf: a wrapper that carries a story wears an open book beside its name', () => {
    it('the book is in the tag beside the name, named for screen readers on the door\'s button; other doors have none', async () => {
        app = boot(undefined, { stay: true });
        await flush();
        for (const def of SHELF) {
            const door = app.root.querySelector(`.door[data-id="${def.id}"]`)!;
            const mark = door.querySelector('.door-tag .door-named > .door-story');
            const btn = door.querySelector('.door-btn')!;
            if (storyOf(def) === undefined) {
                expect(door.querySelector('.door-story'), def.id).toBeNull();
                expect(btn.hasAttribute('aria-describedby'), def.id).toBe(false);
                continue;
            }
            expect(mark, def.id).not.toBeNull();
            expect(mark!.previousElementSibling?.classList.contains('door-name')).toBe(true);
            expect(mark!.getAttribute('role')).toBe('img');
            expect(mark!.getAttribute('aria-label')).toBe(t('story.tag'));
            expect(btn.getAttribute('aria-describedby')).toBe(mark!.id);
            expect(document.getElementById(mark!.id)).toBe(mark);
            // A thin book: lines only, no play mark and no word.
            expect(mark!.getAttribute('fill')).toBe('none');
            expect(mark!.querySelectorAll('path').length).toBe(2);
            expect(door.querySelector('.door-tag')!.textContent).toBe(door.querySelector('.door-tag .door-name')!.textContent! + (door.querySelector('.door-price')?.textContent ?? ''));
        }
    });

    it('the words of the book and of the story button, in every language: short, and none the same as another control\'s', () => {
        for (const lang of ALL_LANGS) {
            setLang(lang);
            const watch = t('story.watch');
            expect(watch.length, lang).toBeGreaterThan(0);
            expect([...watch].length, lang).toBeLessThanOrEqual(12);
            expect(t('story.tag').length, lang).toBeGreaterThan(0);
            for (const k of ['home.preview.play', 'home.preview.reset', 'create.preview.play', 'create.preview.reset', 'home.all', 'story.cta.ecash'] as const) expect(watch, `${lang} ${k}`).not.toBe(t(k));
        }
    });
});

describe('the shop: the worn wrapper\'s story beside "watch it open"', () => {
    it('in the same row, right after it, with the open book; gone on a wrapper with no story', async () => {
        app = boot(undefined, { stay: true });
        await flush();
        await wear(app, 'ecash');
        const b = watchBtn(app)!;
        expect(b).not.toBeNull();
        expect(b.textContent).toBe(t('story.watch'));
        expect(b.previousElementSibling?.classList.contains('home-play')).toBe(true);
        expect(b.parentElement!.classList.contains('home-row')).toBe(true);
        expect(b.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
        expect(b.querySelectorAll('svg path').length).toBe(2);
        // "What is eCash?" stands only where no wrapper is worn.
        expect(cta(app)).toBeNull();
        await wear(app, PLAIN);
        expect(watchBtn(app)).toBeNull();
    });

    it('a press wakes the sound, then asks for the player, the story and its words at once; the sheet opens over the shop and closes back onto the button', async () => {
        const l = spyLoaders();
        setStoryLoaders(l);
        app = boot(undefined, { stay: true });
        await flush();
        await wear(app, 'ecash');
        expect(l.calls).toEqual([]);
        order.length = 0;
        const b = watchBtn(app)!;
        b.click();
        // In the press itself, before any answer: woken, then all three asked. (The counter's own press wakes it too.)
        expect(order.slice(-4)).toEqual(['wake', 'player', 'story ecash', 'words ecash en']);
        expect(order.slice(0, -4).every(n => n === 'wake')).toBe(true);
        l.answer(true);
        await vi.waitFor(() => expect(sheet()).not.toBeNull());
        expect(app.root.hasAttribute('inert')).toBe(true);
        (document.querySelector('.story-close') as HTMLButtonElement).click();
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(b);
        expect(watchBtn(app)).toBe(b);
    });

    it('a failed fetch says so beside it, for four seconds; the next press tries again; no newer page is ever asked about', async () => {
        const asked: string[] = [];
        setReloadForTests(() => undefined, async url => {
            asked.push(url);
            return new Response('<!doctype html><script type="module" src="/assets/index-NEW2.js"></script>', { status: 200, headers: { 'content-type': 'text/html' } });
        });
        const l = spyLoaders();
        setStoryLoaders(l);
        app = boot(undefined, { stay: true });
        await flush();
        await wear(app, 'ecash');
        const note = (): string => app!.root.querySelector('.home-watch-say')?.textContent ?? '';
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            for (let i = 0; i < 2; i++) {
                watchBtn(app)!.click();
                expect(note()).toBe('');
                l.answer(false);
                await vi.advanceTimersByTimeAsync(0);
                await vi.advanceTimersByTimeAsync(0);
                expect(note()).toBe(t('pkg.neterr'));
            }
            expect(l.calls.length).toBe(6);
            await vi.advanceTimersByTimeAsync(4000);
            expect(note()).toBe('');
        } finally {
            vi.useRealTimers();
        }
        await flush();
        expect(asked).toEqual([]);
        expect(app.root.querySelector('.newer-box')).toBeNull();
        expect(watchBtn(app)).not.toBeNull();
    });

    it('"watch it open" keeps the width of its longer label: the other one stands unseen under it, and they swap when it is pressed', async () => {
        app = boot(undefined, { stay: true });
        await flush();
        await wear(app, 'ecash');
        const play = app.root.querySelector('.home-play:not(.home-watch)') as HTMLButtonElement;
        const text = play.querySelector('.home-play-text') as HTMLElement;
        play.hidden = false;
        expect([text.textContent, text.dataset.alt]).toEqual([t('home.preview.play'), t('home.preview.reset')]);
        play.click();
        expect([text.textContent, text.dataset.alt]).toEqual([t('home.preview.reset'), t('home.preview.play')]);
        expect(play.textContent).toBe(t('home.preview.reset'));
        const css = CSS('home.css');
        expect(css).toMatch(/\.home-play-text \{ display: inline-flex; flex-direction: column; \}/);
        expect(css).toMatch(/\.home-play-text::after \{ content: attr\(data-alt\); height: 0; overflow: hidden; visibility: hidden; \}/);
        expect(css).toMatch(/\.home-row \{[^}]*flex-wrap: wrap/);
    });
});

describe('the picker: the chosen wrapper\'s story beside the preview', () => {
    it('in one row with the preview, which wraps; shown only while a wrapper with a story is chosen', async () => {
        app = boot();
        await flush();
        await choose(app, 'ecash');
        const b = pickStory(app);
        const row = b.parentElement!;
        expect(row.classList.contains('pick-try')).toBe(true);
        expect(row.firstElementChild!.classList.contains('btn-preview')).toBe(true);
        expect(b.hidden).toBe(false);
        expect(b.textContent).toBe(t('story.watch'));
        expect(b.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
        // It opens a sheet over the form, so it carries the book and no forward arrow.
        expect(b.classList.contains('btn-back')).toBe(true);
        await choose(app, PLAIN);
        expect(pickStory(app).hidden).toBe(true);
        expect(row.hidden).toBe(false);
        await choose(app, 'ecash');
        expect(pickStory(app).hidden).toBe(false);
        expect(CSS('capsule.css')).toMatch(/\.pick-try \{ display: flex; flex-wrap: wrap;/);
    });

    it('no scene to preview and no story: the row itself is hidden, so it leaves no gap in the picker', async () => {
        forgetScenes();
        setSceneLoader(() => undefined);
        app = boot();
        await flush();
        await choose(app, PLAIN);
        const row = app.root.querySelector('.pick-try') as HTMLElement;
        expect((app.root.querySelector('.btn-preview') as HTMLElement).hidden).toBe(true);
        expect(pickStory(app).hidden).toBe(true);
        expect(row.hidden).toBe(true);
        await choose(app, 'ecash');
        expect((app.root.querySelector('.btn-preview') as HTMLElement).hidden).toBe(true);
        expect([pickStory(app).hidden, row.hidden]).toEqual([false, false]);
    });

    it('the preview keeps the width of its longer label, its arrow\'s room included, when it is pressed', async () => {
        app = boot();
        await flush();
        const pv = app.root.querySelector('.btn-preview') as HTMLButtonElement;
        const text = pv.querySelector('.btn-preview-text') as HTMLElement;
        expect([text.textContent, text.dataset.alt]).toEqual([t('create.preview.play'), t('create.preview.reset')]);
        pv.hidden = false;
        pv.click();
        await flush();
        const now = app.root.querySelector('.btn-preview .btn-preview-text') as HTMLElement;
        expect(now.dataset.alt === t('create.preview.play') || now.dataset.alt === t('create.preview.reset')).toBe(true);
        expect(now.dataset.alt).not.toBe(now.textContent);
        const css = CSS('capsule.css');
        expect(css).toMatch(/\.btn-preview-text \{ display: inline-flex; flex-direction: column; \}/);
        expect(css).toMatch(/\.btn-preview-text::after \{ content: attr\(data-alt\); height: 0; overflow: hidden; visibility: hidden; \}/);
        expect(css).toMatch(/\.btn-preview\.btn-back::after \{ content: "→"; visibility: hidden; \}/);
    });

    for (const way of ['Close', 'Escape'] as const) {
        it(`opened and closed by ${way} over a filled form: the form is the same, the draft stays, the focus comes back`, async () => {
            setStoryLoaders(null);
            app = boot();
            await flush();
            await choose(app, 'ecash');
            const form = app.root.querySelector('form')!;
            const amount = app.root.querySelector('#f-amount') as HTMLInputElement;
            const wish = app.root.querySelector('#f-wish') as HTMLTextAreaElement;
            amount.value = '1234';
            amount.dispatchEvent(new Event('input', { bubbles: true }));
            wish.value = 'A wish kept';
            wish.dispatchEvent(new Event('input', { bubbles: true }));
            const b = pickStory(app);
            b.click();
            await vi.waitFor(() => expect(sheet()).not.toBeNull(), { timeout: 4000 });
            expect(app.root.hasAttribute('inert')).toBe(true);
            if (way === 'Close') (document.querySelector('.story-close') as HTMLButtonElement).click();
            else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            await flush();
            expect(sheet()).toBeNull();
            expect(app.root.querySelector('form')).toBe(form);
            expect((app.root.querySelector('#f-amount') as HTMLInputElement).value).toBe('1234');
            expect((app.root.querySelector('#f-wish') as HTMLTextAreaElement).value).toBe('A wish kept');
            expect(document.activeElement).toBe(b);
            expect(app.root.querySelector('.pick.case[data-id="ecash"]')!.getAttribute('aria-checked')).toBe('true');
        });
    }

    it('a failed fetch says so for four seconds and the next press tries again; no newer page is ever offered', async () => {
        const asked: string[] = [];
        setReloadForTests(() => undefined, async url => {
            asked.push(url);
            return new Response('<!doctype html><script type="module" src="/assets/index-NEW2.js"></script>', { status: 200, headers: { 'content-type': 'text/html' } });
        });
        const l = spyLoaders();
        setStoryLoaders(l);
        app = boot();
        await flush();
        await choose(app, 'ecash');
        const note = (): string => app!.root.querySelector('.pick-try-say')?.textContent ?? '';
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            for (let i = 0; i < 3; i++) {
                pickStory(app).click();
                l.answer(false);
                await vi.advanceTimersByTimeAsync(0);
                await vi.advanceTimersByTimeAsync(0);
                expect(note()).toBe(t('pkg.neterr'));
            }
            expect(l.calls.length).toBe(9);
            await vi.advanceTimersByTimeAsync(4000);
            expect(note()).toBe('');
        } finally {
            vi.useRealTimers();
        }
        await flush();
        expect(asked).toEqual([]);
        expect(document.querySelector('.newer-box, .screen-newer')).toBeNull();
    });

    it('never on the screens after Create', async () => {
        app = boot();
        await flush();
        await choose(app, 'ecash');
        await createGift(app.root, '25');
        await vi.waitFor(() => expect(app!.root.querySelector('.screen-create')).toBeNull());
        await flush();
        expect(app.root.querySelector('.btn-story, .home-watch, .home-story, .door-story')).toBeNull();
        expect(app.root.textContent).not.toContain(t('story.watch'));
    });
});

/* ------------------------------------------------------------------ the source */

describe('"What is eCash?": the page is left while a press is on its way', () => {
    /** Three ways off the shelf: a wrapper worn, the "how" page opened, a gift link arriving in the address. */
    const WAYS = {
        wear: (a: Booted): void => (a.root.querySelector('.door[data-id="wafer"] .door-btn') as HTMLButtonElement).click(),
        how: (a: Booted): void => [...a.root.querySelectorAll<HTMLButtonElement>('.home-tab')].find(b => b.textContent === t('home.nav.how'))!.click(),
        link: (): void => {
            const link = encodeLink({ version: 1, secret: newSecret(), wrapper: 'lixi' }, location.origin);
            history.replaceState(null, '', '/' + link.slice(link.indexOf('#')));
            window.dispatchEvent(new HashChangeEvent('hashchange'));
        },
    } as const;

    /** Nothing of the sheet is left: none on the page, nothing inert, no story entry in the history. */
    function nothingLeft(entries: number): void {
        expect(sheet()).toBeNull();
        expect(document.querySelectorAll('[inert]').length).toBe(0);
        expect((history.state as Record<string, unknown> | null)?.[STORY_KEY]).not.toBe(true);
        expect(history.length).toBe(entries);
        expect(isStoryOpen()).toBe(false);
    }

    for (const phase of ['files', 'pictures'] as const) {
        for (const way of Object.keys(WAYS) as (keyof typeof WAYS)[]) {
            it(`${way}, while the ${phase} come: no sheet is ever shown`, async () => {
                const l = spyLoaders();
                setStoryLoaders(l);
                art.hold = phase === 'pictures';
                app = boot(undefined, { stay: true });
                await flush();
                const entries = history.length;
                cta(app)!.click();
                if (phase === 'pictures') {
                    l.answer(true);
                    await flush();
                    expect(l.opened).toHaveBeenCalledTimes(1);
                    expect(art.imgs.length).toBeGreaterThan(0);
                    expect(sheet()).toBeNull();
                }
                WAYS[way](app);
                await flush();
                // Once the shelf itself is gone, the sheet on its way goes with it at once.
                if (way === 'link' && phase === 'pictures') expect(isStoryOpen()).toBe(false);
                if (phase === 'files') l.answer(true);
                else for (const img of art.imgs) img.dispatchEvent(new Event('load'));
                await flush(10);
                nothingLeft(entries);
                if (way === 'wear') expect(cta(app)).toBeNull();
            });
        }
    }

    for (const way of Object.keys(WAYS) as (keyof typeof WAYS)[]) {
        it(`${way}, then the files fail: nothing is said off the shelf, and no newer page is asked about`, async () => {
            const asked: string[] = [];
            setReloadForTests(() => undefined, async url => {
                asked.push(url);
                return new Response('gone', { status: 404, headers: { 'content-type': 'text/html' } });
            });
            const l = spyLoaders();
            setStoryLoaders(l);
            app = boot(undefined, { stay: true });
            await flush();
            // One failure on the shelf first, so the next one would ask about a newer page.
            cta(app)!.click();
            l.answer(false);
            await flush();
            expect(say(app)).toBe(t('pkg.neterr'));
            const note = app.root.querySelector('.home-story-say')!;
            cta(app)!.click();
            WAYS[way](app);
            await flush();
            l.answer(false);
            await flush(10);
            expect(note.textContent).toBe('');
            expect([...document.querySelectorAll('.home-story-say')].map(e => e.textContent)).not.toContain(t('pkg.neterr'));
            expect(asked).toEqual([]);
            expect(document.querySelector('.newer-box')).toBeNull();
        });
    }
});

describe('in the source', () => {
    const SRC = join(process.cwd(), 'src');
    const pageModules = (d = ''): string[] =>
        readdirSync(join(SRC, d)).flatMap(n => {
            const p = join(d, n);
            return statSync(join(SRC, p)).isDirectory() ? pageModules(p) : n.endsWith('.ts') && !n.endsWith('.test.ts') ? [p] : [];
        });
    const read = (f: string): string => readFileSync(join(SRC, f), 'utf8');

    it('among the page\'s modules only the entry imports the player, the list of stories and the list of words', () => {
        const all = pageModules().filter(f => f !== 'ui/testkit.ts');
        const player = all.filter(f => /import\(['"]\.\/story['"]\)|^import (?!type)[^;]*from ['"](?:\.\.?\/)+(?:ui\/)?story['"]/m.test(read(f)));
        expect(player).toEqual(['ui/storyEntry.ts']);
        const stories = all.filter(f => f !== 'stories/index.ts' && /from '[./]*(?:stories)(?:\/index)?'|import\('[./]*(?:stories)(?:\/index)?'\)|beats-[a-z0-9-]+'/.test(read(f)));
        expect(stories).toEqual(['ui/storyEntry.ts']);
        const words = all.filter(f => !f.startsWith('ui/storyWords/') && /from '[./]*(?:ui\/)?storyWords(?:\/index)?'|import\('[./]*(?:ui\/)?storyWords(?:\/index)?'\)/.test(read(f)));
        expect(words).toEqual(['ui/storyEntry.ts']);
    });

    it('the entry never reaches the reload', () => {
        expect(read('ui/storyEntry.ts')).not.toMatch(/staleBuild|offerReload|mayOfferReload/);
    });
});
