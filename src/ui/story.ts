/**
 * The story player: a sheet over the whole page that plays a story from its first beat to its end card.
 *
 * It is handed the story and its words, already fetched, and fetches nothing of its own but the pictures of the beats.
 * Each beat is drawn by the page's own stage, wrapped as a wrapper. The captions stand for as long as the language
 * reads them (`captionMs`); a beat stands for as long as its captions, its movement and its notes need (`beatMs`); a
 * 400 ms cross-fade leads into the next; after the last beat the end card stays. It never loops, and there is no
 * Next, Back or Pause: Close, Escape and Back close it, Replay plays it again from the first beat.
 *
 * The time it has played is counted by the player itself, a step of at most 250 ms at a time, and only while the page
 * is shown: a page frozen without notice never skips a beat. A page hidden and shown again plays the beat it was on
 * again from its first caption.
 *
 * Under reduced motion or light graphics each beat comes as its finished picture (the stage's still opening), on the
 * same times and with the same sound.
 *
 * Sound: one short figure of notes per caption, played through the page's one tune (`score`), and only while the
 * page's sound is on. Opening the sheet never wakes the sound: a press that opens it wakes it itself, inside the press
 * and before anything is fetched. Replay and the sheet's speaker wake it inside their own presses.
 * Every way the sheet goes ends the figure at once.
 *
 * `held`: the gift under the sheet is not home yet. A standing row at the foot carries one button that closes the
 * sheet and hands the person back to the gift; on a guarded gift it also carries the hold, read once a second.
 */
import '../styles/story.css';
import { mountStage, type StageHandle } from '../stage';
import { STORY_ART_VERSION } from '../stories/artVersion.gen';
import { STORY_LIMITS, beatMs, beatWrapper, captionMs, type StoryDef, type StoryWords } from '../stories/format';
import { storyGain } from '../stories/tuneLevel';
import { t } from '../i18n';
import { lowGraphics } from './calm';
import { h, openOut, svg } from './dom';
import { ECASH_URL } from './ecash';
import { storyClosed, storyOpened } from './innerEntry';
import { paceSettle } from './pace';
import { isOffByHand, isOn, onSoundChange, score, setOn, wake } from './sound';

/** What a guarded gift's hold says, as the gift's own screen says it; null while the screen is not sure. */
export interface StoryHold {
    readonly left: number;
    readonly runs: boolean;
    readonly second: boolean;
}

export interface StoryHeld {
    /** The row's button: "open the gift" while it is wrapped, "take it home" once it is open. */
    readonly label: 'open' | 'take';
    /** Called once the sheet has closed, when the row's button is pressed. */
    go(): void;
    /** A guarded gift's hold. */
    hold?(): StoryHold | null;
}

export interface StoryOptions {
    readonly def: StoryDef;
    readonly words: StoryWords;
    /** Gets the focus back when the person closes the sheet. */
    readonly from: HTMLElement | null;
    /** The sheet opened by itself, not by a press. */
    readonly auto: boolean;
    readonly held?: StoryHeld;
    /**
     * Asked once more when the pictures are here, just before the sheet is shown: false, and nothing is shown. The page
     * under it may have changed while the pictures came.
     */
    may?(): boolean;
}

export interface StoryHandle {
    /** Close the sheet from outside: the focus is left where the page puts it. Before it is shown, it never will be. */
    close(): void;
}

/** The sheet on its way: it resolves once shown (or given up), and may be closed at once, before it is shown. */
export type StoryOpening = Promise<StoryHandle> & StoryHandle;

/** The longest a step of the player's clock may be, in ms. */
const STEP_MOST_MS = 250;
/** How often the clock is stepped, in ms. */
const TICK_MS = 100;
/** How long the first beat's pictures are waited for before the sheet opens anyway. */
const ART_WAIT_MS = 1500;
/** A hold with this many seconds left or fewer is shown as a running figure, never more than this. */
const RUN_SEC = 15 * 60;

const two = (n: number): string => String(n).padStart(2, '0');
const fmtRun = (sec: number): string => `${two(Math.floor(sec / 60))}:${two(sec % 60)}`;

function reducedMotion(): boolean {
    try {
        return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return false;
    }
}

/** Resolves when every picture under `host` has arrived or failed, or after `ms`. */
function pictures(host: HTMLElement, ms: number): Promise<void> {
    const waiting = [...host.querySelectorAll('img')].filter(img => !img.complete);
    if (waiting.length === 0) return Promise.resolve();
    return new Promise(done => {
        let left = waiting.length;
        const timer = setTimeout(done, ms);
        const one = (): void => {
            left -= 1;
            if (left > 0) return;
            clearTimeout(timer);
            done();
        };
        for (const img of waiting) {
            img.addEventListener('load', one, { once: true });
            img.addEventListener('error', one, { once: true });
        }
    });
}

interface Cue {
    readonly at: number;
    readonly beat: number;
    /** The caption's place in its beat; -1 for the beat's own start (its picture). */
    readonly cap: number;
}

/** When each beat and each caption starts, from the story's start, and when the end card comes. */
function timeline(def: StoryDef, words: StoryWords): { cues: Cue[]; starts: number[]; end: number } {
    const cues: Cue[] = [];
    const starts: number[] = [];
    let at = 0;
    def.beats.forEach((beat, i) => {
        const caps = words.captions[i] ?? [];
        const times = caps.map(c => captionMs(c, words.msPerChar));
        starts.push(at);
        cues.push({ at, beat: i, cap: -1 });
        let c = at;
        times.forEach((ms, k) => {
            cues.push({ at: c, beat: i, cap: k });
            c += ms;
        });
        at += beatMs(beat, times) + STORY_LIMITS.crossFadeMs;
    });
    return { cues, starts, end: at - STORY_LIMITS.crossFadeMs };
}

let current: { handle: StoryHandle; ready: StoryOpening } | null = null;

/**
 * Open the sheet over the page. Resolves once the first beat's pictures are here (or after 1.5 s) and the sheet is
 * shown. Rejects, and shows nothing, when the words do not fit the story. One sheet at a time: asked again while one
 * is open or on its way, that one is returned. Closed while its pictures are awaited, it is never shown.
 */
export function openStory(o: StoryOptions): StoryOpening {
    if (current) return current.ready;
    const { def, words, held } = o;
    if (!words || !Array.isArray(words.captions) || words.captions.length !== def.beats.length) return Object.assign(Promise.reject(new Error('These words do not fit this story.')), { close: () => undefined });

    const still = reducedMotion() || lowGraphics();
    const plan = timeline(def, words);
    const version = STORY_ART_VERSION[def.id];
    const query = version ? `?v=${version}` : '';
    const base = `/stories/${def.id}/`;
    /** The figures are played at the level of a sheet that opened by itself until the person presses Replay. */
    let autoLevel = o.auto;

    /* ---- the sheet ---- */

    const wave = svg('path', { class: 'story-wave', d: 'M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12' });
    const cross = svg('path', { class: 'story-cross', d: 'M16.5 9.5l5 5M21.5 9.5l-5 5' });
    const icon = svg('svg', { viewBox: '0 0 24 24', width: '22', height: '22', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4z' }), wave, cross);
    const speaker = h('button', { type: 'button', class: 'story-spk' }, icon);
    const marks = def.beats.map(() => h('i', { class: 'story-mark' }));
    const closeBtn = h('button', { type: 'button', class: 'story-close' }, words.close);
    const top = h('div', { class: 'story-top' }, speaker, h('div', { class: 'story-marks', 'aria-hidden': 'true' }, ...marks), closeBtn);

    const pic = h('div', { class: 'story-pic', 'aria-hidden': 'true' });
    const caption = h('p', { class: 'story-cap', id: 'story-cap', 'aria-live': 'polite', 'aria-atomic': 'true' });
    const replay = h('button', { type: 'button', class: 'story-btn' }, words.replay);
    // While the standing row shows, its button is the one filled button on the sheet: the way out to e.cash is quiet.
    const link = def.link === 'ecash' && words.open ? h('button', { type: 'button', class: held ? 'story-btn' : 'story-btn is-main' }, words.open) : null;
    const ends = h('div', { class: 'story-ends', hidden: true }, replay, link);
    const band = h('div', { class: 'story-band' }, caption, ends);
    const mid = h('div', { class: 'story-mid' }, pic, band);

    let row: HTMLElement | null = null;
    let goBtn: HTMLButtonElement | null = null;
    let readHold: (() => void) | null = null;
    if (held) {
        goBtn = h('button', { type: 'button', class: 'story-go' }, t(held.label === 'take' ? 'pkg.take' : 'pkg.open'));
        const line = h('div', { class: 'story-line' });
        row = h('div', { class: 'story-row' });
        const hold = held.hold;
        if (hold) {
            // The row keeps the warning's room from the start, so it does not grow when a hold runs out while the
            // story plays. (One handed the gift second is told so from the first reading, and the sentence stays.)
            const say = h('p', { class: 'story-say', 'aria-live': 'polite' });
            const room = h('div', { class: 'story-room' }, h('p', { class: 'story-ghost', 'aria-hidden': 'true' }, t('gd.held.over')), say);
            const figure = h('span', { class: 'story-fig', role: 'timer', 'aria-live': 'off' });
            const clock = h('div', { class: 'story-hold', hidden: true }, h('span', { class: 'story-hold-l' }, t('gd.held.run.label')), figure);
            line.append(clock);
            row.append(room);
            readHold = () => {
                const now = hold();
                if (now === null) {
                    // The gift's screen is not sure of the hold yet: the button alone.
                    clock.hidden = true;
                    return;
                }
                const says = now.second ? t('gd.held.second') : now.left === 0 ? t('gd.held.over') : '';
                // Set only when it changes, so it is announced once. A sentence once shown stays, whatever a later
                // reading says: as on the gift's own screen, a hold that has run out is over for good.
                if (says !== '' && say.textContent !== says) say.textContent = says;
                const runs = !now.second && now.left > 0 && now.runs;
                clock.hidden = !runs;
                if (runs) figure.textContent = fmtRun(Math.min(now.left, RUN_SEC));
            };
        }
        line.append(goBtn);
        row.append(line);
    }

    const layer = h('div', { class: 'story', role: 'dialog', 'aria-modal': 'true', 'aria-label': words.title, 'aria-describedby': 'story-cap' }, top, mid, row);

    /* ---- the pictures ---- */

    let stages: { st: StageHandle; host: HTMLElement }[] = [];
    let timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number, fn: () => void): void => void timers.push(setTimeout(fn, ms));

    function mount(i: number): { st: StageHandle; host: HTMLElement } {
        const host = h('div', { class: 'story-beat' });
        pic.append(host);
        const st = mountStage(host, beatWrapper(def, def.beats[i]!), { assetBase: base, assetQuery: query, reducedMotion: still });
        return { st, host };
    }

    /** The next beat's pictures are asked for while this one plays. */
    function askFor(i: number): void {
        for (const l of def.beats[i]?.layers ?? []) new Image().src = base + l.art + query;
    }

    function dropStages(keep: number): void {
        while (stages.length > keep) {
            const s = stages.shift()!;
            s.st.destroy();
            s.host.remove();
        }
    }

    /* ---- the clock ---- */

    let played = 0;
    let next = 0;
    let last = Date.now();
    let beatNow = 0;
    let tick: ReturnType<typeof setInterval> | undefined;
    let gone = false;
    let shown = !document.hidden;

    /** The first beat's stage, mounted before the sheet opens so that its pictures can be waited for. */
    let prepared: { st: StageHandle; host: HTMLElement } | null = null;

    function showBeat(i: number): void {
        beatNow = i;
        // Every beat but the very first comes in over the one before.
        const fade = prepared === null;
        const s = prepared ?? mount(i);
        prepared = null;
        stages.push(s);
        dropStages(fade ? 2 : 1);
        void s.st.open();
        if (fade) {
            requestAnimationFrame(() => s.host.classList.add('is-in'));
            later(STORY_LIMITS.crossFadeMs + 50, () => dropStages(1));
        } else s.host.classList.add('is-in');
        marks.forEach((m, j) => (m.className = j < i ? 'story-mark is-done' : j === i ? 'story-mark is-now' : 'story-mark'));
        askFor(i + 1);
        // The page's own count of slow frames is not fed by a sheet that changes its picture.
        paceSettle((plan.starts[i + 1] ?? plan.end) - plan.starts[i]! + STORY_LIMITS.crossFadeMs);
    }

    function say(text: string): void {
        caption.textContent = text;
        caption.classList.remove('is-fresh');
        void caption.offsetWidth;
        caption.classList.add('is-fresh');
    }

    function playFigure(i: number, k: number): void {
        const figure = def.beats[i]?.figures?.[k];
        if (!figure || !def.sound || !isOn()) return;
        score.start(figure, def.sound.inst, storyGain(def.id, autoLevel));
    }

    function endCard(): void {
        marks.forEach(m => (m.className = 'story-mark is-done'));
        say(words.end ?? '');
        ends.hidden = false;
        stop();
    }

    function fire(c: Cue): void {
        if (c.cap < 0) showBeat(c.beat);
        else {
            say(words.captions[c.beat]![c.cap]!);
            playFigure(c.beat, c.cap);
        }
    }

    function step(): void {
        if (gone || !shown) return;
        const now = Date.now();
        played += Math.min(STEP_MOST_MS, Math.max(0, now - last));
        last = now;
        while (next < plan.cues.length && plan.cues[next]!.at <= played) fire(plan.cues[next++]!);
        if (next >= plan.cues.length && played >= plan.end) endCard();
    }

    function stop(): void {
        clearInterval(tick);
        tick = undefined;
    }

    function run(): void {
        stop();
        last = Date.now();
        step();
        if (!gone && tick === undefined && !(next >= plan.cues.length && played >= plan.end)) tick = setInterval(step, TICK_MS);
    }

    /** Play from the start of beat `i`: its picture, its first caption and its first figure. */
    function from(i: number): void {
        score.stop();
        played = plan.starts[i]!;
        next = plan.cues.findIndex(c => c.beat === i && c.cap === -1);
        ends.hidden = true;
        run();
    }

    /* ---- the controls ---- */

    function paintSpeaker(): void {
        speaker.setAttribute('aria-pressed', String(isOn()));
        speaker.setAttribute('aria-label', isOn() ? t('sound.on') : isOffByHand() ? t('sound.muted') : t('sound.off'));
    }
    paintSpeaker();
    const offSound = onSoundChange(paintSpeaker);
    speaker.addEventListener('click', () => {
        const on = isOn();
        // Inside the press: a stopped audio clock may start again only here.
        wake();
        setOn(!on);
    });
    replay.addEventListener('click', () => {
        wake();
        autoLevel = false;
        for (const tm of timers) clearTimeout(tm);
        timers = [];
        from(0);
        // Replay is hidden with the end card: the focus goes to Close rather than being lost.
        closeBtn.focus({ preventScroll: true });
    });
    link?.addEventListener('click', () => openOut(ECASH_URL));
    closeBtn.addEventListener('click', () => shut(true));
    goBtn?.addEventListener('click', () => {
        if (gone) return;
        shut(false);
        held!.go();
    });

    const focusable = (): HTMLButtonElement[] => [...layer.querySelectorAll('button')].filter(b => !b.disabled && b.closest('[hidden]') === null);
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            e.preventDefault();
            shut(true);
        } else if (e.key === 'Tab') {
            const list = focusable();
            if (list.length === 0) return;
            const at = list.indexOf(document.activeElement as HTMLButtonElement);
            const to = at < 0 ? (e.shiftKey ? list.length - 1 : 0) : e.shiftKey && at === 0 ? list.length - 1 : !e.shiftKey && at === list.length - 1 ? 0 : -1;
            if (to < 0) return;
            e.preventDefault();
            list[to]!.focus();
        }
    };

    function hide(): void {
        if (!shown) return;
        shown = false;
        score.stop();
    }
    function reshow(): void {
        if (shown || gone) return;
        shown = true;
        if (next >= plan.cues.length && played >= plan.end) return;
        from(beatNow);
    }
    const onVisibility = (): void => (document.hidden ? hide() : reshow());

    /* ---- open and close ---- */

    let behind: Element[] = [];
    let holdTimer: ReturnType<typeof setInterval> | undefined;

    /** `person`: closed by the person (Close, Escape, Back), so the focus goes back where it came from. */
    function shut(person: boolean): void {
        if (gone) return;
        gone = true;
        stop();
        for (const tm of timers) clearTimeout(tm);
        timers = [];
        clearInterval(holdTimer);
        score.stop();
        if (prepared) stages.push(prepared);
        prepared = null;
        dropStages(0);
        offSound();
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pagehide', hide);
        window.removeEventListener('pageshow', reshow);
        for (const el of behind) el.removeAttribute('inert');
        behind = [];
        document.documentElement.classList.remove('story-on');
        layer.remove();
        if (current?.handle === handle) current = null;
        storyClosed();
        if (person && o.from?.isConnected) o.from.focus({ preventScroll: true });
    }
    const handle: StoryHandle = { close: () => shut(false) };

    prepared = mount(0);
    const opening = pictures(pic, ART_WAIT_MS).then(() => {
        if (gone) return handle;
        if (o.may && !o.may()) {
            shut(false);
            return handle;
        }
        behind = [...document.body.children].filter(el => !el.hasAttribute('inert'));
        for (const el of behind) el.setAttribute('inert', '');
        document.documentElement.classList.add('story-on');
        document.body.append(layer);
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('pagehide', hide);
        window.addEventListener('pageshow', reshow);
        storyOpened(() => shut(true));
        closeBtn.focus({ preventScroll: true });
        if (readHold) {
            readHold();
            holdTimer = setInterval(() => readHold!(), 1000);
        }
        shown = !document.hidden;
        run();
        return handle;
    });
    const ready: StoryOpening = Object.assign(opening, handle);
    current = { handle, ready };
    return ready;
}
