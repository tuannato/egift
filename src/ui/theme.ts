/**
 * The frame wears the gift.
 *
 * The page has no look of its own beyond a neutral dark glass. Whatever
 * wrapper is on stage hands the frame a theme — five colours and four choices
 * (`ThemeDef`) — and the capsule, the islands, every control, the type and
 * the sounds follow it.
 *
 * A wrapper brings data, never styles: the frame owns how each material,
 * corner and face is built (`capsule.css`), derives the quiet text colours
 * itself so they stay readable on any surface, and keeps the colours of a
 * warning, an error and a success for itself.
 */
import type { ThemeDef, WrapperDef } from '../stage';
import { READABLE_FLOOR, SIGNALS, contrast, mix, readableOn, surfaceTone } from '../stage';
import { setSound, setVoice } from './sound';
import { tuneGain } from '../wrappers/tuneLevel';

/** The look when no wrapper is on stage. */
export const NEUTRAL: ThemeDef = {
    ground: '#060607',
    surface: '#141417',
    ink: '#F5F5F2',
    accent: '#F5F5F2',
    onAccent: '#060607',
    material: 'glass',
    corner: 'round',
    face: 'grotesk',
    voice: 'glass',
};

export { READABLE_FLOOR };

export interface ThemeTokens extends ThemeDef {
    /** Secondary text: readable, a step quieter than ink. */
    readonly dim: string;
    /** The quietest running text: still at least 4.5:1. */
    readonly mute: string;
    /** Marks, placeholders and dots only: never running text. */
    readonly faint: string;
    readonly danger: string;
    readonly warn: string;
    readonly ok: string;
    /** Whether the surface is a light or a dark one. */
    readonly tone: 'light' | 'dark';
    /**
     * The colour of a text button in a panel on a card ("Show more" in a list of gifts). The accent is the art's colour,
     * never checked as text: on a light surface it is taken toward ink, four in a hundred at a time, until it reads at
     * 4.5:1 on the card's fill at its most ink (`cardFill`). On a dark surface it is `bareLink`.
     */
    readonly link: string;
    /**
     * Secondary and quietest text in a panel on a card (`.kept-card`): on a light surface, `dim` and `mute` taken toward
     * ink the same way. On a dark one, `dim` itself and `bareMute`.
     */
    readonly cardDim: string;
    readonly cardMute: string;
    /**
     * The quietest text, small words in the accent ("eCash"), and the words of an error, a caution and a success on the
     * bare card: each taken toward ink only as far as its own ground asks (`grounds`), five steps at most. The quietest
     * text never passes `dim`, which is not moved at all.
     */
    readonly bareMute: string;
    readonly bareLink: string;
    readonly bareDanger: string;
    readonly bareWarn: string;
    readonly bareOk: string;
    /** The words of an error in the status bar, which is tinted in the error's own colour. */
    readonly barDanger: string;
}

/** The quietest mix of ink into the surface that still has `floor` contrast, starting from `from`. */
function quiet(ink: string, surface: string, from: number, floor: number): string {
    for (let p = from; p < 1; p += 0.02) {
        const c = mix(ink, surface, p);
        if (contrast(c, surface) >= floor) return c;
    }
    return ink;
}

/** A strongly coloured surface makes the most saturated signal colours vibrate against it: start from the plainer ones. */
function signal(kind: keyof typeof SIGNALS, surface: string): string {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(surface.slice(i, i + 2), 16)) as [number, number, number];
    const max = Math.max(r, g, b);
    const saturated = max > 60 && (max - Math.min(r, g, b)) / max > 0.6;
    return readableOn(saturated ? SIGNALS[kind].slice(1) : SIGNALS[kind], surface);
}

/**
 * The fill a card's text may stand on with the most ink in it: a card (6.5% ink over the capsule), a button on it (5%
 * more) or the panel that unfolds from it (4% more): about 12% ink over the surface. A capsule one sees through (glass,
 * wire) lets the scene behind it darken a light surface by about as much again as half of that: measured on the stills
 * of the light wrappers, the panel in a card stood at 16% ink. Wire tints its fills with its accent. Lacquer fades from
 * its surface into a near-black body down the card (`--lacquer`), so on a dark one the ink stands over a darker base:
 * the stills of the lacquer wrappers call for 13% over three quarters of the surface.
 */
export function cardFill(th: ThemeDef): string {
    if (th.material === 'lacquer' && surfaceTone(th.surface) === 'dark') return mix(th.ink, mix('#000000', th.surface, 0.25), 0.13);
    const through = th.material === 'glass' || th.material === 'wire';
    return mix(th.ink, th.material === 'wire' ? mix(th.accent, th.surface, 0.07) : th.surface, through ? 0.18 : 0.12);
}

/** What `capsule.css` paints a card with, as figures: `cardWords.test.ts` holds the two together. */
export const PAINT = {
    /** Light glass: black over the surface, `mid` of it at `midAt` of the way down, `foot` at the foot. */
    light: { mid: 0.04, midAt: 0.6, foot: 0.1 },
    /** Plate: the surface down to `flatTo`, then toward `grey`, `foot` of it at the foot. */
    plate: { grey: '#5b6470', flatTo: 0.7, foot: 0.12 },
    /** The light on the head of a dark glass or wire card: `white` at its edge, gone `reach` px below it. */
    sheen: { white: 0.13, reach: 84 },
    /** The status bar's own colour in its fill. */
    tint: 0.14,
} as const;

/** The paint of a light card, `at` of the way from its head (0) to its foot (1). */
function lightPaint(th: ThemeDef, at: number): string {
    if (th.material === 'plate') return mix(PAINT.plate.grey, th.surface, PAINT.plate.foot * Math.max(0, (at - PAINT.plate.flatTo) / (1 - PAINT.plate.flatTo)));
    const { mid, midAt, foot } = PAINT.light;
    return mix('#000000', th.surface, at <= midAt ? (mid * at) / midAt : mid + ((foot - mid) * (at - midAt)) / (1 - midAt));
}

/**
 * Where small words stand on the bare card, by its kind. The quietest text runs to the very foot of a light card; the
 * other colours were found no lower than `at` 0.72 on the stills, and the status bar about half way down. One word goes
 * lower, the accent in a card's last line: it takes the stronger accent of a panel (`capsule.css`). On a dark card
 * one sees through, the light on its head has faded to about a quarter where the first such word stands, and to about
 * 5% white where the bar can. A scene brighter than that behind the glass is for the card's paint, not for its words.
 */
export function grounds(th: ThemeDef): { readonly mute: string; readonly words: string; readonly bar: string } {
    if (surfaceTone(th.surface) === 'light') return { mute: mix(th.ink, lightPaint(th, 1), 0.04), words: lightPaint(th, 0.72), bar: lightPaint(th, 0.5) };
    const fill = cardFill(th);
    if (th.material === 'lacquer') return { mute: fill, words: th.surface, bar: mix('#000000', th.surface, 0.25) };
    const under = (px: number): string => mix('#ffffff', th.surface, PAINT.sheen.white * (1 - px / PAINT.sheen.reach));
    return { mute: fill, words: under(62), bar: under(52) };
}

/** One step toward ink. */
const STEP = 0.04;

/** `from` taken toward `ink`, four in a hundred at a time, until it has `floor` contrast on `fill` or `most` steps are done: `from` itself when it reads. */
function towardInk(from: string, ink: string, fill: string, floor: number, most = 25): string {
    for (let step = 0; step < most; step++) {
        const c = mix(ink, from, step * STEP);
        if (contrast(c, fill) >= floor) return c;
    }
    return mix(ink, from, most * STEP);
}

/** The most steps a colour goes on the bare card; the quietest text on a dark card one sees through, one fewer. */
export const MOST_STEPS = 5;

/** Everything the frame needs to wear a wrapper. Pure. A wrapper without a theme gets the neutral one. */
export function themeTokens(def: Pick<WrapperDef, 'theme'> | undefined): ThemeTokens {
    const th = def?.theme ?? NEUTRAL;
    const dim = quiet(th.ink, th.surface, 0.66, 6);
    const mute = quiet(th.ink, th.surface, 0.5, READABLE_FLOOR);
    const tone = surfaceTone(th.surface);
    const light = tone === 'light';
    const fill = cardFill(th);
    const on = grounds(th);
    const [danger, warn, ok] = [signal('danger', th.surface), signal('warn', th.surface), signal('ok', th.surface)];
    const bare = (from: string, ground = on.words): string => (contrast(from, ground) >= READABLE_FLOOR ? from : towardInk(from, th.ink, ground, READABLE_FLOOR, MOST_STEPS));
    const bareLink = bare(th.accent);
    const through = !light && th.material !== 'lacquer';
    const nearer = towardInk(mute, th.ink, on.mute, READABLE_FLOOR, through ? MOST_STEPS - 1 : MOST_STEPS);
    const bareMute = contrast(nearer, th.surface) > contrast(dim, th.surface) ? dim : nearer;
    return {
        ...th,
        dim,
        mute,
        faint: quiet(th.ink, th.surface, 0.3, 2.2),
        danger,
        warn,
        ok,
        tone,
        link: light ? towardInk(th.accent, th.ink, fill, READABLE_FLOOR) : bareLink,
        cardDim: light ? towardInk(dim, th.ink, fill, READABLE_FLOOR) : dim,
        cardMute: light ? towardInk(mute, th.ink, fill, READABLE_FLOOR) : bareMute,
        bareMute,
        bareLink,
        bareDanger: bare(danger),
        bareWarn: bare(warn),
        bareOk: bare(ok),
        barDanger: bare(danger, mix(danger, on.bar, PAINT.tint)),
    };
}

/**
 * Dress an element — the page by default — in a wrapper's theme: colours as
 * custom properties, the four choices as data attributes. On the page it also
 * sets the voice the capsule sounds in.
 */
export function applyTheme(def: Pick<WrapperDef, 'theme' | 'id' | 'sound'> | undefined, el: HTMLElement = document.documentElement): ThemeTokens {
    const tk = themeTokens(def);
    const set = (k: string, v: string) => el.style.setProperty(k, v);
    set('--th-ground', tk.ground);
    set('--th-surface', tk.surface);
    set('--th-ink', tk.ink);
    set('--th-accent', tk.accent);
    set('--th-on-accent', tk.onAccent);
    set('--th-dim', tk.dim);
    set('--th-mute', tk.mute);
    set('--th-faint', tk.faint);
    set('--th-link', tk.link);
    set('--th-card-dim', tk.cardDim);
    set('--th-card-mute', tk.cardMute);
    set('--th-bare-mute', tk.bareMute);
    set('--th-bare-link', tk.bareLink);
    set('--th-bare-danger', tk.bareDanger);
    set('--th-bare-warn', tk.bareWarn);
    set('--th-bare-ok', tk.bareOk);
    set('--th-bar-danger', tk.barDanger);
    set('--danger', tk.danger);
    set('--warn', tk.warn);
    set('--ok', tk.ok);
    el.dataset.material = tk.material;
    el.dataset.corner = tk.corner;
    el.dataset.face = tk.face;
    el.dataset.tone = tk.tone;
    if (el === document.documentElement) {
        el.dataset.wears = def?.theme ? (def.id ?? '') : '';
        setVoice(tk.voice);
        setSound(def?.sound, tuneGain(def?.id));
    }
    return tk;
}
