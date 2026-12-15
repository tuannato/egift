/**
 * Dev-only story preview. Never part of a production build (Vite builds only `index.html`).
 *
 *   /dev/story.html                                  links to every view below
 *   ?sheet=1&lang=vi                                 contact sheet: each beat in motion and settled, with its captions
 *   ?beat=3&t=1500&cap=2&lang=vi                     one beat frozen at 1500 ms, in a stand-in of the sheet, caption 2
 *   ?beat=3&t=end&still=1                            the still version: the beat as reduced motion shows it
 *   ?end=1&lang=vi                                   the end card
 *   ?play=1&lang=vi&level=pressed|auto[&still=1]     the whole story, live; sound after a press on "Sound"
 *   ?strip=2&ts=600,1200,end                          one beat at several moments side by side
 *   ?times=1                                         every language's times against the limit
 *   ?player=1&lang=vi[&row=take|open|guard|over|second][&left=872][&still=1][&auto=1][&go=1]
 *                                                    the player itself, as the page opens it, in the wrapper's theme:
 *                                                    a press on "Open" (sound woken by it), or at once with go=1
 *   &id=ecash                                        which story (default: the first)
 *
 * The frame round the picture in the other views is a stand-in for the player's sheet, to judge the pictures and the
 * captions' fit. `?player=1` opens the player itself, handed the story and the words loaded here, as the page's entry
 * hands them.
 */
import '../src/styles/fonts.css';
import { mountStage, type StageHandle, type WrapperDef } from '../src/stage';
import { STORIES } from '../src/stories';
import { STORY_ART_VERSION } from '../src/stories/artVersion.gen';
import { STORY_LIMITS, beatMs, captionMs, motionEnd, storyMs, type BeatDef, type StoryDef, type StoryWords } from '../src/stories/format';
import { STORY_LEVEL_DB, storyGain } from '../src/stories/tuneLevel';
import { BEAT_NAME, storyProblems, wordsProblems } from '../src/stories/validate';
import { WORDS } from '../src/ui/storyWords';
import { isOn, score, setOn, wake } from '../src/ui/sound';
import { loadLang, setLang, t } from '../src/i18n';
import { setLowGraphics } from '../src/ui/calm';
import { storyPop } from '../src/ui/innerEntry';
import { applyTheme } from '../src/ui/theme';
import { ecash } from '../src/wrappers/ecash';

type Lang = keyof (typeof WORDS)[string];
const LANGS = Object.keys(Object.values(WORDS)[0]!) as Lang[];

const q = new URLSearchParams(location.search);
const root = document.getElementById('root')!;
const lang = (LANGS.includes(q.get('lang') as Lang) ? q.get('lang') : 'vi') as Lang;
const vi = lang === 'vi';
/**
 * The frames that show each beat's movement at its telling moments: the network waking and the coins appearing on its
 * nodes; the network stepping back, the coin going into the slot and the seal being pressed on; the lane opening and
 * the coin on its way; the ink coming and the coin going in as the strut's nodes close; the coins arriving, the centre
 * coin opening and the close.
 */
const MOMENTS = [[600, 2300], [450, 1120, 2720], [600, 1700], [700, 1450], [1000, 3100, 4420]];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
}

function fail(message: string): void {
    root.replaceChildren(el('pre', 'err', message));
}

/** A beat as the player wraps it: a wrapper with the story's id and size, revealed when its movement ends, no sound. */
function wrapped(def: StoryDef, beat: BeatDef): WrapperDef {
    return {
        id: def.id,
        name: { vi: BEAT_NAME, en: BEAT_NAME },
        size: def.size,
        backdrop: beat.backdrop,
        layers: beat.layers,
        open: beat.open,
        ...(beat.afterglow ? { afterglow: beat.afterglow } : {}),
        revealAt: motionEnd(beat.open),
    };
}

function mount(host: HTMLElement, def: StoryDef, i: number, still: boolean): StageHandle {
    const v = STORY_ART_VERSION[def.id];
    return mountStage(host, wrapped(def, def.beats[i]!), { assetBase: `/stories/${def.id}/`, assetQuery: v ? `?v=${v}` : '', reducedMotion: still });
}

/** One beat frozen at `ms` (Infinity: settled), or played as the still version shows it. */
function frame(host: HTMLElement, def: StoryDef, i: number, ms: number, still = false): StageHandle {
    const s = mount(host, def, i, still);
    if (still) void s.open();
    else s.seek(ms);
    return s;
}

/* ---- the stand-in of the sheet: a top row, the picture, the caption band, and the end card's line and buttons ---- */

const SPEAKER = 'M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z';
function speaker(): HTMLButtonElement {
    const b = el('button', 'spk');
    b.setAttribute('aria-label', 'sound');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', SPEAKER);
    svg.append(p);
    b.append(svg);
    return b;
}

interface Sheet {
    readonly pic: HTMLElement;
    readonly band: HTMLParagraphElement;
    readonly marks: HTMLElement[];
    readonly foot: HTMLElement;
}
function sheet(def: StoryDef, words: StoryWords, at: number): Sheet {
    const box = el('div', 'sheet');
    const top = el('div', 'top');
    const marks = el('div', 'marks');
    const list = def.beats.map((_, i) => {
        const m = el('i', i < at ? 'mark done' : i === at ? 'mark now' : 'mark');
        marks.append(m);
        return m;
    });
    top.append(speaker(), marks, el('button', 'btn quiet', words.close));
    const pic = el('div', 'pic');
    const band = el('p', 'band');
    const foot = el('div', 'foot');
    box.append(top, pic, band, foot);
    root.replaceChildren(box);
    return { pic, band, marks: list, foot };
}
function endCard(s: Sheet, words: StoryWords): void {
    s.band.textContent = words.end ?? '';
    s.band.classList.add('end');
    const row = el('div', 'btns');
    row.append(el('button', 'btn', words.replay), el('button', 'btn main', words.open ?? ''), el('button', 'btn', words.close));
    s.foot.replaceChildren(row);
}

/* ---- the views ---- */

function viewBeat(def: StoryDef, words: StoryWords): void {
    const i = Math.max(0, Math.min(def.beats.length - 1, Number(q.get('beat') ?? 1) - 1));
    const t = q.get('t');
    const ms = t === 'end' || t === null ? Infinity : Number(t) || 0;
    const caps = words.captions[i] ?? [];
    const k = Math.max(0, Math.min(caps.length - 1, Number(q.get('cap') ?? 1) - 1));
    const s = sheet(def, words, i);
    frame(s.pic, def, i, ms, q.has('still'));
    s.band.textContent = caps[k] ?? '';
}

function viewEnd(def: StoryDef, words: StoryWords): void {
    const last = def.beats.length - 1;
    const s = sheet(def, words, def.beats.length);
    frame(s.pic, def, last, Infinity);
    endCard(s, words);
}

function viewSheet(def: StoryDef, words: StoryWords): void {
    const grid = el('div', 'contact');
    const label = (i: number, what: 'mid' | 'end', ms: number): string =>
        vi ? `Cảnh ${i + 1} · ${what === 'mid' ? `đang chuyển động, ${ms} ms` : `khung dừng (cũng là bản tĩnh)`}` : `Beat ${i + 1} · ${what === 'mid' ? `in motion, ${ms} ms` : 'settled (also the still version)'}`;
    def.beats.forEach((b, i) => {
        const row = el('div', 'row');
        const moments = (MOMENTS[i] ?? [motionEnd(b.open) / 2]).map(ms => ['mid', ms] as const);
        for (const [what, ms] of [...moments, ['end', Infinity] as const]) {
            const cell = el('div', 'cell');
            const host = el('div', 'host');
            cell.append(host, el('div', 'cap', label(i, what, ms)));
            row.append(cell);
            frame(host, def, i, ms);
        }
        const text = el('div', 'text');
        const times = (words.captions[i] ?? []).map(c => captionMs(c, words.msPerChar));
        text.append(el('div', 'head', vi ? `Cảnh ${i + 1} · ${(beatMs(b, times) / 1000).toFixed(1)} giây` : `Beat ${i + 1} · ${(beatMs(b, times) / 1000).toFixed(1)} s`));
        (words.captions[i] ?? []).forEach((c, k) => text.append(el('p', 'line', `${String.fromCharCode(97 + k)}. ${c}`)));
        row.append(text);
        grid.append(row);
    });
    const row = el('div', 'row');
    const cell = el('div', 'cell');
    const host = el('div', 'host');
    cell.append(host, el('div', 'cap', vi ? 'Màn cuối: hình cảnh 5 đứng yên' : 'End card: beat 5, still'));
    frame(host, def, def.beats.length - 1, Infinity);
    const text = el('div', 'text');
    text.append(el('div', 'head', vi ? 'Màn cuối' : 'End card'), el('p', 'line', words.end ?? ''), el('p', 'line', `[${words.replay}]  [${words.open ?? ''}]  [${words.close}]`));
    const total = storyMs(def.beats, words);
    text.append(el('p', 'line total', vi ? `Tổng: ${(total / 1000).toFixed(1)} giây (giới hạn ${STORY_LIMITS.storyMs / 1000} giây)` : `Total: ${(total / 1000).toFixed(1)} s (limit ${STORY_LIMITS.storyMs / 1000} s)`));
    row.append(cell, text);
    grid.append(row);
    root.replaceChildren(grid);
}

function viewStrip(def: StoryDef): void {
    const i = Math.max(0, Math.min(def.beats.length - 1, Number(q.get('strip')) - 1));
    const row = el('div', 'row strip');
    for (const t of (q.get('ts') ?? '0,1000,2000,end').split(',')) {
        const cell = el('div', 'cell');
        const host = el('div', 'host');
        cell.append(host, el('div', 'cap', `${i + 1} · ${t}`));
        row.append(cell);
        frame(host, def, i, t === 'end' ? Infinity : Number(t));
    }
    root.replaceChildren(row);
}

async function viewTimes(def: StoryDef): Promise<void> {
    const table = el('table', 'times');
    const head = el('tr', '');
    for (const h of ['lang', 'ms/char', ...def.beats.map((_, i) => `beat ${i + 1}`), 'total', 'problems']) head.append(el('th', '', h));
    table.append(head);
    for (const l of LANGS) {
        const w = await WORDS[def.id]![l]();
        const tr = el('tr', '');
        tr.append(el('td', '', l), el('td', '', String(w.msPerChar)));
        def.beats.forEach((b, i) => {
            const times = (w.captions[i] ?? []).map(c => captionMs(c, w.msPerChar));
            tr.append(el('td', '', `${(beatMs(b, times) / 1000).toFixed(1)} (${times.map(t => (t / 1000).toFixed(1)).join(' + ')})`));
        });
        const total = storyMs(def.beats, w);
        tr.append(el('td', total > STORY_LIMITS.storyMs ? 'over' : '', `${(total / 1000).toFixed(1)} s`));
        tr.append(el('td', '', wordsProblems(w, l as never, def).join(' ') || 'none'));
        table.append(tr);
    }
    root.replaceChildren(table);
}

function viewIndex(): void {
    const ul = el('ul', 'index');
    const links: [string, string][] = [
        ['?sheet=1&lang=vi', 'contact sheet, Vietnamese'],
        ['?play=1&lang=vi&level=pressed', 'play, opened by a press'],
        ['?play=1&lang=vi&level=auto', 'play, the level of an auto-open'],
        ['?play=1&lang=vi&still=1', 'play, the still version'],
        ['?end=1&lang=vi', 'end card'],
        ['?times=1', 'times in every language'],
        ['?player=1&lang=vi', 'the player, nothing held'],
        ['?player=1&lang=vi&row=take', 'the player over an open gift'],
        ['?player=1&lang=de&row=guard', 'the player over a guarded gift, its hold running'],
        ['?player=1&lang=vi&still=1', 'the player, the still version'],
    ];
    for (const [href, text] of links) {
        const li = el('li', '');
        const a = el('a', '', text);
        a.href = href;
        li.append(a);
        ul.append(li);
    }
    root.replaceChildren(ul);
}

/** The whole story, live: the timeline as the player will run it, with the figures if sound is on. */
function viewPlay(def: StoryDef, words: StoryWords): void {
    const still = q.has('still');
    const auto = q.get('level') === 'auto';
    const s = sheet(def, words, 0);
    const bar = el('div', 'dev');
    const sound = el('button', 'btn', 'Sound');
    const level = el('span', 'lvl', `level: ${auto ? 'auto' : 'pressed'} (${auto ? STORY_LEVEL_DB.auto : STORY_LEVEL_DB.pressed} dB against the standard, gain ${storyGain(def.id, auto).toFixed(3)})`);
    const again = el('button', 'btn', words.replay);
    bar.append(sound, again, level);
    root.append(bar);
    sound.addEventListener('click', () => setOn(!isOn()));

    let timers: number[] = [];
    let stages: StageHandle[] = [];
    const later = (ms: number, fn: () => void): void => void timers.push(window.setTimeout(fn, ms));
    const play = (notes: BeatDef['figures'], k: number): void => {
        const fig = notes?.[k];
        if (fig && def.sound && isOn()) score.start(fig, def.sound.inst, storyGain(def.id, auto));
    };
    function run(): void {
        for (const t of timers) clearTimeout(t);
        timers = [];
        score.stop();
        for (const st of stages) st.destroy();
        stages = [];
        s.pic.replaceChildren();
        s.foot.replaceChildren();
        s.band.classList.remove('end');
        let at = 0;
        def.beats.forEach((b, i) => {
            const caps = words.captions[i] ?? [];
            const times = caps.map(c => captionMs(c, words.msPerChar));
            later(at, () => {
                const host = el('div', 'layer');
                s.pic.append(host);
                const st = mount(host, def, i, still);
                stages.push(st);
                void st.open();
                requestAnimationFrame(() => host.classList.add('in'));
                window.setTimeout(() => {
                    const old = stages.slice(0, -1);
                    for (const o of old) o.destroy();
                    stages = stages.slice(-1);
                    while (s.pic.children.length > 1) s.pic.firstElementChild!.remove();
                }, STORY_LIMITS.crossFadeMs + 50);
                s.marks.forEach((m, j) => (m.className = j < i ? 'mark done' : j === i ? 'mark now' : 'mark'));
            });
            let c = at;
            caps.forEach((cap, k) => {
                later(c, () => {
                    s.band.textContent = cap;
                    play(b.figures, k);
                });
                c += times[k]!;
            });
            at += beatMs(b, times) + STORY_LIMITS.crossFadeMs;
        });
        later(at - STORY_LIMITS.crossFadeMs, () => {
            s.marks.forEach(m => (m.className = 'mark done'));
            endCard(s, words);
        });
    }
    again.addEventListener('click', run);
    run();
}

/**
 * The player, as the page opens it: in the wrapper's theme, over a stand-in of a gift's screen. The standing row's
 * hold is a stand-in too: `guard` counts down from `left` seconds, `over` has run out, `second` was handed on second.
 */
async function viewPlayer(def: StoryDef, words: StoryWords): Promise<void> {
    await Promise.all([import('../src/styles/frame.css'), import('../src/styles/theatre.css'), import('../src/styles/capsule.css')]);
    await loadLang(lang);
    setLang(lang);
    applyTheme(ecash);
    setLowGraphics(q.has('still'));
    // The page's router asks the story first on every Back: so does this page.
    window.addEventListener('popstate', () => void storyPop());
    const { openStory } = await import('../src/ui/story');
    const row = q.get('row');
    const started = Date.now();
    const left0 = Number(q.get('left') ?? 872);
    const said = el('p', 'dev-said');
    const hold =
        row === 'guard' || row === 'over' || row === 'second'
            ? () => {
                  const left = row === 'over' ? 0 : Math.max(0, left0 - Math.floor((Date.now() - started) / 1000));
                  return { left, runs: left > 0 && left <= 900, second: row === 'second' };
              }
            : undefined;
    const held = row ? { label: row === 'open' ? ('open' as const) : ('take' as const), go: () => (said.textContent = `go: ${t(row === 'open' ? 'pkg.open' : 'pkg.take')}`), ...(hold ? { hold } : {}) } : undefined;
    const open = el('button', 'btn main', 'Open');
    root.replaceChildren(el('div', 'player-under'));
    root.firstElementChild!.append(open, said);
    const go = (): void => void openStory({ def, words, from: open, auto: q.has('auto'), ...(held ? { held } : {}) });
    /** A press opens the player as the page's own controls will: the sound is woken inside the press, first. */
    function press(): void {
        wake();
        go();
    }
    open.addEventListener('click', press);
    if (q.has('go')) go();
}

async function main(): Promise<void> {
    const id = q.get('id') ?? Object.keys(STORIES)[0]!;
    if (!Object.prototype.hasOwnProperty.call(STORIES, id)) return fail('no such story');
    const def = await STORIES[id]!();
    const problems = storyProblems(def);
    if (problems.length > 0) return fail(problems.join('\n'));
    if (q.has('times')) return viewTimes(def);
    if (q.has('strip')) return viewStrip(def);
    const words = await WORDS[id]![lang]();
    if (q.has('sheet')) return viewSheet(def, words);
    if (q.has('beat')) return viewBeat(def, words);
    if (q.has('end')) return viewEnd(def, words);
    if (q.has('play')) return viewPlay(def, words);
    if (q.has('player')) return viewPlayer(def, words);
    viewIndex();
}

main().catch(e => fail(String(e instanceof Error ? (e.stack ?? e.message) : e)));
