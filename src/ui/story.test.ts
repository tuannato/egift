import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../stage', async orig => {
    const real = await orig<typeof import('../stage')>();
    const { fakeMountStage } = await import('./fakestage');
    return { ...real, mountStage: vi.fn(fakeMountStage) };
});

/* The levels are told apart here, so that the level a figure is played at can be seen even while the two are equal. */
vi.mock('../stories/tuneLevel', async orig => {
    const real = await orig<typeof import('../stories/tuneLevel')>();
    return { ...real, storyGain: (id: string, auto: boolean) => real.storyGain(id, auto) * (auto ? 0.5 : 1) };
});

/* The page's sound, stood in for: on or off as a test sets it, every call seen. */
const snd = vi.hoisted(() => ({ on: true, listeners: new Set<() => void>() }));
vi.mock('./sound', () => ({
    isOn: () => snd.on,
    isOffByHand: () => false,
    onSoundChange: (fn: () => void) => {
        snd.listeners.add(fn);
        return () => void snd.listeners.delete(fn);
    },
    wake: vi.fn(),
    setOn: vi.fn((on: boolean) => {
        snd.on = on;
        for (const fn of [...snd.listeners]) fn();
    }),
    setSound: vi.fn(),
    score: { start: vi.fn(() => true), stop: vi.fn() },
}));

import '../i18n/all';
import { setLang, t } from '../i18n';
import { mountStage } from '../stage';
import { story as ecash } from '../stories/beats-ecash';
import { STORY_LIMITS, beatMs, captionMs, storyMs, type StoryWords } from '../stories/format';
import { STORY_LEVEL_DB, storyGain } from '../stories/tuneLevel';
import { resetLowGraphics, setLowGraphics } from './calm';
import { STORY_KEY, storyPop, storyStart } from './innerEntry';
import * as sound from './sound';
import { openStory, type StoryHandle, type StoryHeld, type StoryHold } from './story';
import { words as de } from './storyWords/storyWords-ecash-de';
import { words as ja } from './storyWords/storyWords-ecash-ja';
import { words as ru } from './storyWords/storyWords-ecash-ru';
import { words as th } from './storyWords/storyWords-ecash-th';
import { words as vi_ } from './storyWords/storyWords-ecash-vi';

const sheet = (): HTMLElement | null => document.querySelector('.story');
const caption = (): string => document.querySelector('.story-cap')?.textContent ?? '';
const endsShown = (): boolean => document.querySelector<HTMLElement>('.story-ends')?.hidden === false;
const start = vi.mocked(sound.score.start);
const stop = vi.mocked(sound.score.stop);

let page: HTMLElement;
let from: HTMLButtonElement;
let open: StoryHandle | null = null;

async function play(o: { words?: StoryWords; auto?: boolean; held?: StoryHeld } = {}): Promise<StoryHandle> {
    const p = openStory({ def: ecash, words: o.words ?? vi_, from, auto: o.auto ?? false, ...(o.held ? { held: o.held } : {}) });
    await vi.advanceTimersByTimeAsync(0);
    open = await p;
    return open;
}

/** When each caption starts, and when the end card comes, as the format says. */
function times(words: StoryWords): { at: number; text: string; beat: number; cap: number }[] {
    const out: { at: number; text: string; beat: number; cap: number }[] = [];
    let at = 0;
    ecash.beats.forEach((b, i) => {
        const ms = words.captions[i]!.map(c => captionMs(c, words.msPerChar));
        let c = at;
        words.captions[i]!.forEach((text, k) => {
            out.push({ at: c, text, beat: i, cap: k });
            c += ms[k]!;
        });
        at += beatMs(b, ms) + STORY_LIMITS.crossFadeMs;
    });
    return out;
}

const key = (k: string, shift = false): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(e);
    return e;
};

beforeEach(() => {
    vi.useFakeTimers();
    history.replaceState(null, '', '/');
    storyStart();
    document.body.replaceChildren();
    document.documentElement.className = '';
    localStorage.clear();
    resetLowGraphics();
    setLang('en');
    snd.on = true;
    snd.listeners.clear();
    vi.mocked(sound.wake).mockClear();
    vi.mocked(sound.setOn).mockClear();
    vi.mocked(sound.setSound).mockClear();
    start.mockClear();
    stop.mockClear();
    vi.mocked(mountStage).mockClear();
    page = document.createElement('main');
    from = document.createElement('button');
    page.append(from);
    document.body.append(page);
    from.focus();
});

afterEach(() => {
    open?.close();
    open = null;
    vi.useRealTimers();
});

describe('the story sheet, as a dialog', () => {
    it('is a modal dialog named by the story, described by its caption, with the focus on Close and the page out of reach', async () => {
        const before = document.createElement('div');
        before.setAttribute('inert', '');
        document.body.append(before);
        await play();
        const s = sheet()!;
        expect(s.getAttribute('role')).toBe('dialog');
        expect(s.getAttribute('aria-modal')).toBe('true');
        expect(s.getAttribute('aria-label')).toBe(vi_.title);
        const cap = document.getElementById(s.getAttribute('aria-describedby')!)!;
        expect(cap.classList.contains('story-cap')).toBe(true);
        expect(cap.getAttribute('aria-live')).toBe('polite');
        expect(cap.getAttribute('aria-atomic')).toBe('true');
        expect(s.querySelector('.story-pic')!.getAttribute('aria-hidden')).toBe('true');
        expect(page.hasAttribute('inert')).toBe(true);
        expect(s.hasAttribute('inert')).toBe(false);
        expect(document.activeElement).toBe(s.querySelector('.story-close'));
        expect((history.state as Record<string, unknown>)[STORY_KEY]).toBe(true);

        (s.querySelector('.story-close') as HTMLButtonElement).click();
        expect(sheet()).toBeNull();
        expect(page.hasAttribute('inert')).toBe(false);
        // What was out of reach before the sheet stays so.
        expect(before.hasAttribute('inert')).toBe(true);
        expect(document.documentElement.classList.contains('story-on')).toBe(false);
        expect(document.activeElement).toBe(from);
    });

    it('keeps Tab inside: speaker, Close, the end card, the row, and round again', async () => {
        await play({ held: { label: 'take', go: () => undefined } });
        const s = sheet()!;
        const spk = s.querySelector<HTMLButtonElement>('.story-spk')!;
        const go = s.querySelector<HTMLButtonElement>('.story-go')!;
        go.focus();
        const e = key('Tab');
        expect(e.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(spk);
        const back = key('Tab', true);
        expect(back.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(go);
        // Between the first and the last, the browser's own Tab.
        spk.focus();
        expect(key('Tab').defaultPrevented).toBe(false);
        // A focus that strayed out of the sheet is brought back in.
        from.focus();
        key('Tab');
        expect(document.activeElement).toBe(spk);
    });

    it('closes on Escape and on Back, the focus going back where it came from; nothing of it is left listening', async () => {
        await play();
        key('Escape');
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(from);
        // The step back the sheet asked for on closing comes.
        expect(storyPop()).toBe(true);

        await play();
        window.dispatchEvent(new PopStateEvent('popstate'));
        // The page's router asks the story first on every Back.
        expect(storyPop()).toBe(true);
        expect(sheet()).toBeNull();
        expect(page.hasAttribute('inert')).toBe(false);
        expect(document.activeElement).toBe(from);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(page.hasAttribute('inert')).toBe(false);
    });

    it('closed from outside, it leaves the focus where the page puts it, and is never left half open', async () => {
        const h = await play();
        const other = document.createElement('button');
        page.append(other);
        h.close();
        other.focus();
        expect(sheet()).toBeNull();
        expect(page.hasAttribute('inert')).toBe(false);
        expect(document.activeElement).toBe(other);
        h.close();
        expect(document.activeElement).toBe(other);
    });

    it('one sheet at a time: asked again while open, the open one is given back', async () => {
        const a = await play();
        const b = await play();
        expect(b).toBe(a);
        expect(document.querySelectorAll('.story').length).toBe(1);
    });

    it('closed while its pictures are awaited, it is never shown, nothing is put out of reach, and no entry is added', async () => {
        const inert = vi.spyOn(Element.prototype, 'setAttribute');
        const p = openStory({ def: ecash, words: vi_, from, auto: false });
        p.close();
        await vi.advanceTimersByTimeAsync(2000);
        await p;
        expect(sheet()).toBeNull();
        expect(inert.mock.calls.filter(c => c[0] === 'inert')).toEqual([]);
        expect(page.hasAttribute('inert')).toBe(false);
        expect(document.documentElement.classList.contains('story-on')).toBe(false);
        expect(history.state).toBeNull();
        expect(document.activeElement).toBe(from);
        vi.advanceTimersByTime(60_000);
        expect(start).not.toHaveBeenCalled();
        inert.mockRestore();
        // The next one opens as usual.
        await play();
        expect(sheet()).not.toBeNull();
    });

    it('asked once more before it is shown: a page that changed meanwhile gets no sheet', async () => {
        const inert = vi.spyOn(Element.prototype, 'setAttribute');
        const may = vi.fn(() => false);
        const p = openStory({ def: ecash, words: vi_, from, auto: true, may });
        await vi.advanceTimersByTimeAsync(2000);
        await p;
        expect(may).toHaveBeenCalledTimes(1);
        expect(sheet()).toBeNull();
        expect(inert.mock.calls.filter(c => c[0] === 'inert')).toEqual([]);
        expect(history.state).toBeNull();
        vi.advanceTimersByTime(60_000);
        expect(start).not.toHaveBeenCalled();
        inert.mockRestore();
        const yes = vi.fn(() => true);
        const q = openStory({ def: ecash, words: vi_, from, auto: true, may: yes });
        await vi.advanceTimersByTimeAsync(0);
        open = await q;
        expect(yes).toHaveBeenCalledTimes(1);
        expect(sheet()).not.toBeNull();
    });

    it('words that are missing open no sheet', async () => {
        await expect(openStory({ def: ecash, words: undefined as unknown as StoryWords, from, auto: false })).rejects.toThrow();
        await expect(openStory({ def: ecash, words: { ...vi_, captions: vi_.captions.slice(1) }, from, auto: true })).rejects.toThrow();
        expect(sheet()).toBeNull();
        expect(page.hasAttribute('inert')).toBe(false);
        expect(history.state).toBeNull();
        expect(mountStage).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
    });
});

describe('the story runs by itself', () => {
    for (const [lang, words] of [['vi', vi_], ['de', de], ['ru', ru], ['th', th], ['ja', ja]] as const) {
        it(`shows each caption at its time, then the end card (${lang})`, async () => {
            await play({ words });
            let now = 0;
            const to = (ms: number): void => {
                vi.advanceTimersByTime(ms - now);
                now = ms;
            };
            const list = times(words);
            list.forEach((c, i) => {
                to(c.at + 150);
                expect(caption(), `${lang} ${c.beat}.${c.cap}`).toBe(c.text);
                const marks = [...document.querySelectorAll('.story-mark')];
                expect(marks[c.beat]!.classList.contains('is-now')).toBe(true);
                const next = list[i + 1]?.at ?? storyMs(ecash.beats, words);
                to(next - 150);
                expect(caption()).toBe(c.text);
                expect(endsShown()).toBe(false);
            });
            to(storyMs(ecash.beats, words) + 150);
            expect(caption()).toBe(words.end);
            expect(endsShown()).toBe(true);
            const ends = [...document.querySelectorAll('.story-ends button')].map(b => b.textContent);
            // Replay and the way to e.cash; the top row's Close is the only Close.
            expect(ends).toEqual([words.replay, words.open]);
            expect([...document.querySelectorAll('.story-mark')].every(m => m.classList.contains('is-done'))).toBe(true);
            // It never loops.
            to(now + 120_000);
            expect(caption()).toBe(words.end);
            expect(mountStage).toHaveBeenCalledTimes(ecash.beats.length);
        });
    }

    it('counts at most 250 ms a step: a page frozen without notice does not skip a beat, nor stand still', async () => {
        await play();
        const first = captionMs(vi_.captions[0]![0]!, vi_.msPerChar);
        // Each step comes after the clock jumped a minute: each counts 250 ms, no more and no less.
        const frozen = (): void => {
            vi.setSystemTime(Date.now() + 60_000);
            vi.advanceTimersByTime(100);
        };
        const steps = Math.floor((first - 1) / 250);
        for (let i = 0; i < steps; i++) frozen();
        expect(caption()).toBe(vi_.captions[0]![0]);
        expect(document.querySelectorAll('.story-mark')[0]!.classList.contains('is-now')).toBe(true);
        frozen();
        expect(caption()).toBe(vi_.captions[0]![1]);
    });

    it('Replay plays it again from the first beat, with sound, fetching nothing again', async () => {
        await play({ auto: true });
        vi.advanceTimersByTime(storyMs(ecash.beats, vi_) + 500);
        expect(endsShown()).toBe(true);
        start.mockClear();
        const mounts = vi.mocked(mountStage).mock.calls.length;
        const replay = [...document.querySelectorAll<HTMLButtonElement>('.story-ends button')].find(b => b.textContent === vi_.replay)!;
        replay.focus();
        replay.click();
        expect(document.activeElement).toBe(document.querySelector('.story-close'));
        expect(sound.wake).toHaveBeenCalledTimes(1);
        expect(endsShown()).toBe(false);
        expect(caption()).toBe(vi_.captions[0]![0]);
        expect(vi.mocked(mountStage).mock.calls.length).toBe(mounts + 1);
        expect(vi.mocked(mountStage).mock.calls.at(-1)![1].layers).toBe(ecash.beats[0]!.layers);
        expect(start).toHaveBeenCalledWith(ecash.beats[0]!.figures![0], ecash.sound!.inst, storyGain(ecash.id, false));
    });

    it('a hidden page stops the sound and the clock; shown again, the beat plays again from its first caption', async () => {
        await play();
        const list = times(vi_);
        const second = list.find(c => c.beat === 1 && c.cap === 1)!;
        vi.advanceTimersByTime(second.at + 300);
        expect(caption()).toBe(second.text);
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        stop.mockClear();
        start.mockClear();
        document.dispatchEvent(new Event('visibilitychange'));
        expect(stop).toHaveBeenCalled();
        vi.advanceTimersByTime(30_000);
        expect(caption()).toBe(second.text);
        expect(start).not.toHaveBeenCalled();
        hidden.mockReturnValue(false);
        document.dispatchEvent(new Event('visibilitychange'));
        expect(caption()).toBe(vi_.captions[1]![0]);
        expect(start).toHaveBeenCalledWith(ecash.beats[1]!.figures![0], ecash.sound!.inst, storyGain(ecash.id, false));
        expect(document.querySelectorAll('.story-mark')[1]!.classList.contains('is-now')).toBe(true);
        hidden.mockRestore();
    });

    it('a page put away and brought back (pagehide, pageshow) does the same', async () => {
        await play();
        vi.advanceTimersByTime(times(vi_)[1]!.at + 300);
        stop.mockClear();
        window.dispatchEvent(new Event('pagehide'));
        expect(stop).toHaveBeenCalled();
        vi.advanceTimersByTime(30_000);
        expect(caption()).toBe(vi_.captions[0]![1]);
        window.dispatchEvent(new Event('pageshow'));
        expect(caption()).toBe(vi_.captions[0]![0]);
    });
});

describe('the still version', () => {
    it('with light graphics every beat is mounted still, on the same times, and sounds when the sound is on', async () => {
        setLowGraphics(true);
        await play();
        vi.advanceTimersByTime(storyMs(ecash.beats, vi_) + 500);
        const calls = vi.mocked(mountStage).mock.calls;
        expect(calls.length).toBe(ecash.beats.length);
        for (const c of calls) expect(c[2].reducedMotion).toBe(true);
        expect(start).toHaveBeenCalled();
        expect(caption()).toBe(vi_.end);
    });

    it('under reduced motion too', async () => {
        const mm = vi.spyOn(window, 'matchMedia').mockImplementation(q => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
        await play();
        expect(vi.mocked(mountStage).mock.calls[0]![2].reducedMotion).toBe(true);
        mm.mockRestore();
    });

    it('in full motion, not', async () => {
        await play();
        expect(vi.mocked(mountStage).mock.calls[0]![2].reducedMotion).toBe(false);
    });
});

describe("the story's sound", () => {
    const figures = ecash.beats.reduce((n, b, i) => n + Math.min(b.figures?.length ?? 0, vi_.captions[i]!.length), 0);

    it('plays one figure per caption that has one, at the level of how it was opened', async () => {
        await play();
        vi.advanceTimersByTime(storyMs(ecash.beats, vi_) + 500);
        expect(start).toHaveBeenCalledTimes(figures);
        for (const c of start.mock.calls) expect(c[2]).toBe(storyGain(ecash.id, false));
    });

    it('opened by itself, at the auto level (the standard, as a pressed one: 0 dB both), until Replay', async () => {
        expect(STORY_LEVEL_DB).toEqual({ pressed: 0, auto: 0 });
        await play({ auto: true });
        expect(storyGain(ecash.id, true)).not.toBe(storyGain(ecash.id, false));
        expect(start.mock.calls[0]![2]).toBe(storyGain(ecash.id, true));
    });

    it('starts nothing while the sound is off; captions and times are the same without it', async () => {
        snd.on = false;
        await play();
        const seen: string[] = [];
        for (let ms = 0; ms < storyMs(ecash.beats, vi_) + 500; ms += 100) {
            vi.advanceTimersByTime(100);
            if (seen.at(-1) !== caption()) seen.push(caption());
        }
        expect(start).not.toHaveBeenCalled();
        expect(seen).toEqual([...vi_.captions.flat(), vi_.end]);
    });

    it('opening never wakes the sound, by itself or after a press: the press does that itself, before any fetch', async () => {
        await play({ auto: true });
        open!.close();
        await play();
        expect(sound.wake).not.toHaveBeenCalled();
    });

    it("the dev page's press wakes the sound first, then opens the player", () => {
        const dev = readFileSync(join(process.cwd(), 'dev/story.ts'), 'utf8');
        expect(dev).toMatch(/function press\(\): void \{\s*wake\(\);\s*go\(\);\s*\}/);
        expect(dev).toContain("open.addEventListener('click', press);");
    });

    it('the speaker wakes the sound in its press and switches the page\'s one switch', async () => {
        await play({ auto: true });
        const spk = document.querySelector<HTMLButtonElement>('.story-spk')!;
        expect(spk.getAttribute('aria-pressed')).toBe('true');
        expect(spk.getAttribute('aria-label')).toBe(t('sound.on'));
        spk.click();
        expect(sound.wake).toHaveBeenCalledTimes(1);
        expect(sound.setOn).toHaveBeenLastCalledWith(false);
        expect(spk.getAttribute('aria-pressed')).toBe('false');
        spk.click();
        expect(sound.setOn).toHaveBeenLastCalledWith(true);
        expect(sound.setSound).not.toHaveBeenCalled();
    });

    const ways: [string, (h: StoryHandle) => void][] = [
        ['Close', () => document.querySelector<HTMLButtonElement>('.story-close')!.click()],
        ['Escape', () => key('Escape')],
        ['Back', () => void storyPop()],
        ['the row', () => document.querySelector<HTMLButtonElement>('.story-go')!.click()],
        ['the page', h => h.close()],
    ];
    for (const [way, shut] of ways) {
        it(`every way out ends the figure at once, and none sounds after the sheet is gone (${way})`, async () => {
            const h = await play({ held: { label: 'take', go: () => undefined } });
            vi.advanceTimersByTime(1000);
            stop.mockClear();
            start.mockClear();
            shut(h);
            expect(sheet()).toBeNull();
            expect(stop).toHaveBeenCalled();
            vi.advanceTimersByTime(120_000);
            expect(start).not.toHaveBeenCalled();
            expect(sound.setSound).not.toHaveBeenCalled();
            open = null;
        });

        it(`nothing of the sheet is left reading or listening after it is gone (${way})`, async () => {
            const hold = vi.fn((): StoryHold => ({ left: 600, runs: true, second: false }));
            const h = await play({ held: { label: 'take', go: () => undefined, hold } });
            vi.advanceTimersByTime(2000);
            expect(hold).toHaveBeenCalled();
            expect(snd.listeners.size).toBe(1);
            shut(h);
            open = null;
            hold.mockClear();
            vi.advanceTimersByTime(10_000);
            // The hold is no longer read.
            expect(hold).not.toHaveBeenCalled();
            // The sound's switch has no listener of the sheet's.
            expect(snd.listeners.size).toBe(0);
            // A page hidden and shown again finds nothing to stop or play.
            stop.mockClear();
            start.mockClear();
            const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
            document.dispatchEvent(new Event('visibilitychange'));
            hidden.mockReturnValue(false);
            document.dispatchEvent(new Event('visibilitychange'));
            hidden.mockRestore();
            vi.advanceTimersByTime(10_000);
            expect(stop).not.toHaveBeenCalled();
            expect(start).not.toHaveBeenCalled();
        });
    }
});

describe('the standing row', () => {
    it('says "take it home" over an open gift and "open the gift" over a wrapped one; the one filled button on the sheet', async () => {
        await play({ held: { label: 'take', go: () => undefined } });
        expect(document.querySelector('.story-go')!.textContent).toBe(t('pkg.take'));
        vi.advanceTimersByTime(storyMs(ecash.beats, vi_) + 500);
        expect(document.querySelectorAll('.story .is-main').length).toBe(0);
        open!.close();
        await play({ held: { label: 'open', go: () => undefined } });
        expect(document.querySelector('.story-go')!.textContent).toBe(t('pkg.open'));
        open!.close();
        // With no row, the way to e.cash is the filled button.
        await play();
        vi.advanceTimersByTime(storyMs(ecash.beats, vi_) + 500);
        expect([...document.querySelectorAll('.story .is-main')].map(b => b.textContent)).toEqual([vi_.open]);
        expect(document.querySelector('.story-row')).toBeNull();
    });

    it('its button closes the sheet first, then hands over, once for two quick presses', async () => {
        const order: string[] = [];
        const go = vi.fn(() => order.push(sheet() === null && !page.hasAttribute('inert') ? 'go after close' : 'go too early'));
        await play({ held: { label: 'take', go } });
        const btn = document.querySelector<HTMLButtonElement>('.story-go')!;
        btn.click();
        btn.click();
        expect(go).toHaveBeenCalledTimes(1);
        expect(order).toEqual(['go after close']);
        // The gift's screen places the focus: the sheet does not put it back.
        expect(document.activeElement).not.toBe(from);
        open = null;
    });

    const holding = async (now: () => StoryHold | null): Promise<{ clock: HTMLElement; fig: HTMLElement; say: HTMLElement }> => {
        await play({ words: de, held: { label: 'take', go: () => undefined, hold: now } });
        const row = document.querySelector('.story-row')!;
        return { clock: row.querySelector<HTMLElement>('.story-hold')!, fig: row.querySelector<HTMLElement>('[role="timer"]')!, say: row.querySelector<HTMLElement>('.story-say')! };
    };

    it('a running hold shows the label and the figure, at most 15 minutes, read once a second', async () => {
        setLang('de');
        let left = 872;
        const r = await holding(() => ({ left, runs: true, second: false }));
        expect(r.clock.hidden).toBe(false);
        expect(r.clock.textContent).toContain(t('gd.held.run.label'));
        expect(r.fig.textContent).toBe('14:32');
        expect(r.fig.getAttribute('aria-live')).toBe('off');
        left = 871;
        vi.advanceTimersByTime(1000);
        expect(r.fig.textContent).toBe('14:31');
        left = 2000;
        vi.advanceTimersByTime(1000);
        expect(r.fig.textContent).toBe('15:00');
        expect(r.say.textContent).toBe('');
    });

    it('a hold that does not run yet shows no figure', async () => {
        const r = await holding(() => ({ left: 5000, runs: false, second: false }));
        expect(r.clock.hidden).toBe(true);
        expect(r.say.textContent).toBe('');
    });

    it('a hold that runs out turns into the warning, said once, and the story goes on', async () => {
        let left = 2;
        const r = await holding(() => ({ left, runs: left > 0, second: false }));
        expect(r.say.getAttribute('aria-live')).toBe('polite');
        left = 0;
        vi.advanceTimersByTime(1000);
        expect(r.clock.hidden).toBe(true);
        expect(r.say.textContent).toBe(t('gd.held.over'));
        const node = r.say.firstChild;
        vi.advanceTimersByTime(5000);
        expect(r.say.firstChild).toBe(node);
        expect(sheet()).not.toBeNull();
        vi.advanceTimersByTime(times(de)[2]!.at);
        expect(caption()).not.toBe(de.captions[0]![0]);
    });

    it('one handed the gift second sees that sentence and no figure', async () => {
        const r = await holding(() => ({ left: 300, runs: true, second: true }));
        expect(r.clock.hidden).toBe(true);
        expect(r.say.textContent).toBe(t('gd.held.second'));
    });

    it('while the screen is not sure of the hold (null), the button alone: no figure, no warning', async () => {
        let now: StoryHold | null = null;
        const r = await holding(() => now);
        expect(r.clock.hidden).toBe(true);
        expect(r.say.textContent).toBe('');
        vi.advanceTimersByTime(3000);
        expect(r.say.textContent).toBe('');
        now = { left: 600, runs: true, second: false };
        vi.advanceTimersByTime(1000);
        expect(r.fig.textContent).toBe('10:00');
        now = null;
        vi.advanceTimersByTime(1000);
        expect(r.clock.hidden).toBe(true);
        // Once the warning is shown it stays, as on the gift's screen: a hold that ran out is over for good.
        now = { left: 0, runs: false, second: false };
        vi.advanceTimersByTime(1000);
        expect(r.say.textContent).toBe(t('gd.held.over'));
        now = null;
        vi.advanceTimersByTime(1000);
        expect(r.say.textContent).toBe(t('gd.held.over'));
    });

    it("a guarded row keeps the warning's room from the start, out of reach of a screen reader", async () => {
        const r = await holding(() => ({ left: 600, runs: true, second: false }));
        const ghosts = [...document.querySelectorAll('.story-ghost')];
        expect(ghosts.map(g => g.textContent)).toEqual([t('gd.held.over')]);
        for (const g of ghosts) expect(g.getAttribute('aria-hidden')).toBe('true');
        expect(r.say.parentElement).toBe(ghosts[0]!.parentElement);
        open!.close();
        await play({ held: { label: 'take', go: () => undefined } });
        expect(document.querySelector('.story-ghost')).toBeNull();
    });
});

describe("the player's source", () => {
    const src = readFileSync(join(process.cwd(), 'src/ui/story.ts'), 'utf8');
    const css = readFileSync(join(process.cwd(), 'src/styles/story.css'), 'utf8');
    const imports = [...src.matchAll(/^import[^;]*?from\s+'([^']+)'|^import\s+'([^']+)'/gm)].map(m => m[1] ?? m[2]);

    it('is handed the story and its words: it reads neither the list of stories nor the list of words', () => {
        for (const from of imports) {
            expect(from).not.toMatch(/stories(?:\/index)?$/);
            expect(from).not.toMatch(/storyWords/);
            expect(from).not.toMatch(/beats-/);
        }
        expect(src).not.toMatch(/import\(/);
    });

    it('loads only what the shop already has, and the stories\' own small files', () => {
        expect(imports.sort()).toEqual(
            ['../i18n', '../stage', '../stories/artVersion.gen', '../stories/format', '../stories/tuneLevel', '../styles/story.css', './calm', './dom', './ecash', './innerEntry', './pace', './sound'].sort(),
        );
    });

    it('names no scene file, builds no markup from text, and sets no style by hand', () => {
        expect(src).not.toContain('scene-');
        expect(src).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|\.style\b|cssText/);
        expect(css).not.toContain('scene-');
    });
});
