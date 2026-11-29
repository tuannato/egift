import type { IdleStep, LayerDef, Step, WrapperDef } from '../stage/format';
import { scaled, together, tune } from './tune';

/**
 * Flower arch (Cổng hoa) — the wedding wrapper, in flat BOTANICAL GOUACHE:
 * blush, sage, white and warm cream, a little gold. A garden aisle in
 * perspective: a white runner strewn with petals runs between small lanterns
 * and rows of white chairs, walled by clipped hedges with big trees behind,
 * to a plain white arch with a vine on one post; a blush ribbon is tied
 * across the aisle in the foreground between two flowered pillars, with a bow.
 * Opening: the bow comes undone and the two halves of the ribbon swing down
 * and fall away; the arch blooms from its feet to its crown, tier after tier,
 * the left side fuller; light opens behind the arch, a pale sun low in the
 * gap with rays and a warm glow; petals scatter from the crown. Afterwards
 * the blossoms sway a little and the light breathes. No text: the frame
 * shows the gift.
 *
 * The stage scales whole layers, so a tier of blossoms "blooms" by growing
 * from where it holds to the frame; nothing parts sideways.
 *
 * Canvas 360x450. Horizon at y 206, vanishing point x 180; the arch's feet
 * are at y 296, its crown's centre at (180, 200), outer half-width 72. The
 * art is generated in canvas coordinates (scripts/art/aisle.gen.mjs): each
 * SVG's viewBox is its box. The boxes and pivots below are copied by hand
 * from what the generator prints.
 */

type Box = readonly [number, number, number, number];
const BOX: Readonly<Record<string, { box: Box; origin?: readonly [number, number] }>> = {
    sky: { box: [-6, -6, 372, 222] },
    'trees-l': { box: [-53, -53, 185, 294], origin: [0.503, 0.997] },
    'trees-r': { box: [235, -41, 180, 288], origin: [0.472, 0.976] },
    ground: { box: [-6, 190, 372, 266] },
    glow: { box: [48, 74, 264, 264], origin: [0.5, 0.5] },
    arch: { box: [95, 127, 162, 173] },
    'bloom-l1': { box: [87, 237, 46, 78], origin: [0.565, 0.5] },
    'bloom-r1': { box: [229, 249, 37, 62], origin: [0.486, 0.501] },
    'bloom-l2': { box: [89, 188, 43, 78], origin: [0.558, 0.487] },
    'bloom-r2': { box: [230, 203, 35, 58], origin: [0.486, 0.5] },
    'bloom-l3': { box: [86, 117, 77, 84], origin: [0.499, 0.542] },
    'bloom-r3': { box: [213, 135, 52, 59], origin: [0.481, 0.534] },
    crown: { box: [113, 110, 113, 47], origin: [0.51, 0.503] },
    'front-l': { box: [-19, 329, 93, 142], origin: [0.376, 0.641] },
    'front-r': { box: [286, 327, 93, 144], origin: [0.624, 0.646] },
    'ribbon-l': { box: [34, 355, 147, 33], origin: [0.027, 0.212] },
    'ribbon-r': { box: [179, 353, 147, 34], origin: [0.973, 0.206] },
    'loop-l': { box: [115, 342, 62, 38], origin: [0.984, 0.842] },
    'loop-r': { box: [183, 342, 62, 38], origin: [0.016, 0.842] },
    tails: { box: [142, 375, 74, 61], origin: [0.514, 0.016] },
    knot: { box: [171, 365, 18, 18], origin: [0.5, 0.5] },
    petal: { box: [169, 127, 13, 7] },
};

/** The tiers of blossoms, feet to crown: [left, right, when it starts]. The crown is its own last tier. */
const TIERS = [['bloom-l1', 'bloom-r1', 900], ['bloom-l2', 'bloom-r2', 1260], ['bloom-l3', 'bloom-r3', 1620]] as const;
const BLOOMS = ['bloom-l1', 'bloom-r1', 'bloom-l2', 'bloom-r2', 'bloom-l3', 'bloom-r3', 'crown'] as const;
const CROWN_AT = 1980;
/** A tier before it opens: almost nothing, turned a little back toward the frame. */
const SHUT = { opacity: 0, sx: 0.06, sy: 0.06 } as const;

const grow = (layer: string, at: number, dur = 760): Step[] => [
    { kind: 'move', layer, at, dur: 220, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer, at, dur, ease: 'back', to: { sx: 1, sy: 1, turn: 0 } },
];

const open: Step[] = [
    // 1. The bow comes undone: the loops draw into the knot, the tails slip down, the knot is gone.
    { kind: 'move', layer: 'loop-l', at: 0, dur: 460, ease: 'in', to: { sx: 0.12, sy: 0.5, turn: 14 } },
    { kind: 'move', layer: 'loop-r', at: 40, dur: 460, ease: 'in', to: { sx: 0.12, sy: 0.5, turn: -14 } },
    { kind: 'move', layer: 'loop-l', at: 300, dur: 180, to: { opacity: 0 } },
    { kind: 'move', layer: 'loop-r', at: 340, dur: 180, to: { opacity: 0 } },
    { kind: 'move', layer: 'tails', at: 220, dur: 700, ease: 'in', to: { y: 70, turn: 8 } },
    { kind: 'move', layer: 'tails', at: 560, dur: 360, to: { opacity: 0 } },
    { kind: 'move', layer: 'knot', at: 400, dur: 220, ease: 'in', to: { opacity: 0, sx: 0.5, sy: 0.5 } },
    // 2. The two halves of the ribbon swing down from their pillars and fall away.
    { kind: 'move', layer: 'ribbon-l', at: 380, dur: 900, ease: 'in', to: { turn: 64, y: 30 } },
    { kind: 'move', layer: 'ribbon-r', at: 430, dur: 900, ease: 'in', to: { turn: -64, y: 30 } },
    { kind: 'move', layer: 'ribbon-l', at: 960, dur: 320, to: { opacity: 0 } },
    { kind: 'move', layer: 'ribbon-r', at: 1010, dur: 320, to: { opacity: 0 } },
    // 3. Light opens behind the arch.
    { kind: 'move', layer: 'glow', at: 900, dur: 1900, ease: 'out', to: { opacity: 1, sx: 1, sy: 1 } },
    // 4. The arch blooms from its feet to its crown, the left side a beat ahead.
    ...TIERS.flatMap(([l, r, at]): Step[] => [...grow(l, at), ...grow(r, at + 90)]),
    ...grow('crown', CROWN_AT, 860),
    // 5. One scatter of petals from the crown.
    { kind: 'scatter', layer: 'petal', at: 2300, dur: 2300, count: 28, spread: 150, fall: 160 },
];

/** The garden is never quite still: the trees lean a little against each other. */
const garden: IdleStep[] = [
    { layer: 'trees-l', field: 'turn', amp: 0.5, period: 6800 },
    { layer: 'trees-r', field: 'turn', amp: 0.45, period: 6100, phase: 0.4 },
];

const idle: IdleStep[] = [
    ...garden,
    // The bow breathes; a faint light waits behind the arch.
    { layer: 'loop-l', field: 'sy', amp: 0.04, period: 3600 },
    { layer: 'loop-r', field: 'sy', amp: 0.04, period: 3600, phase: 0.5 },
    { layer: 'tails', field: 'turn', amp: 1.5, period: 4200 },
    { layer: 'glow', field: 'opacity', amp: 0.08, period: 4400 },
];

const afterglow: IdleStep[] = [
    ...garden,
    // The blossoms sway about where they hold to the frame; the light breathes.
    ...BLOOMS.map((layer, i): IdleStep => ({ layer, field: 'turn', amp: layer === 'crown' ? 0.8 : 1.6, period: 4600 + (i % 3) * 600, phase: (i * 0.17) % 1 })),
    { layer: 'glow', field: 'opacity', amp: 0.1, period: 4200 },
    { layer: 'glow', field: 'sx', amp: 0.03, period: 4200 },
    { layer: 'glow', field: 'sy', amp: 0.03, period: 4200 },
];

/** Parallax: far to near. */
const DEPTH: Readonly<Record<string, number>> = {
    sky: 0.03, 'trees-l': 0.1, 'trees-r': 0.1, ground: 0.18, glow: 0.22, arch: 0.26,
    'front-l': 0.6, 'front-r': 0.6, 'ribbon-l': 0.7, 'ribbon-r': 0.7, 'loop-l': 0.72, 'loop-r': 0.72, tails: 0.72, knot: 0.72,
};

const layer = (id: string, more: Partial<LayerDef> = {}): LayerDef => {
    const b = BOX[id]!;
    const depth = DEPTH[id] ?? (id.startsWith('bloom') || id === 'crown' ? 0.26 : undefined);
    return { id, art: `${id}.svg`, box: b.box, ...(b.origin ? { origin: b.origin } : {}), ...(depth !== undefined ? { depth } : {}), ...more };
};

export const aisle: WrapperDef = {
    id: 'aisle',
    name: { vi: 'Cổng hoa', en: 'Flower arch' },
    ambient: ['#F0C6C3', '#B7C9A3', '#D9AD5E'],
    blurb: {
        vi: 'Lối đi trong vườn cưới. Nơ ruy băng tuột ra, cổng hoa nở từ chân lên đỉnh, và ánh sáng mở ra sau cổng.',
        en: 'A garden aisle for a wedding. The bow comes undone, the arch blooms from its feet to its crown, and light opens behind it.',
    },
    // The cream of the runner as a light plate, the garden's deep green for the words, the wine-rose for the one loud colour.
    theme: { ground: '#2B4637', surface: '#F6EEDF', ink: '#2B4637', accent: '#A64B5E', onAccent: '#FFFCF5', material: 'plate', corner: 'round', face: 'serif', voice: 'chime' },
    focus: [0.5, 0.47],
    size: [360, 450],
    backdrop: '#F6EEDF',
    layers: [
        layer('sky'),
        layer('trees-l'),
        layer('trees-r'),
        layer('ground'),
        layer('glow', { start: { opacity: 0.22, sx: 0.5, sy: 0.5 } }),
        layer('arch'),
        ...BLOOMS.map(id => layer(id, { start: { ...SHUT, turn: id.includes('-l') ? -24 : id.includes('-r') ? 24 : 0 } })),
        layer('front-l'),
        layer('front-r'),
        layer('ribbon-l'),
        layer('ribbon-r'),
        layer('tails'),
        layer('loop-l'),
        layer('loop-r'),
        layer('knot'),
        layer('petal'),
    ],
    idle,
    afterglow,
    open,
    revealAt: 2600,
    // A harp: a rising figure, plucked, over a held pad, and home.
    sound: {
        v: 1,
        inst: 'pluck',
        tonic: 65,
        score: scaled(0.58, together(
            tune(150, 'F4/8 A4/8 C5/8 F5/8 A5/8 G5/8 E5/8 C5/8 | D5/8 F5/8 A5/8 C6/8 Bb5/8 G5/8 E5/8 G5/8 | F5/1!'),
            tune(150, '[F3 C4]/1 | [Bb2 F3]/2 [C3 G3]/2 | [F3 A3]/1', { inst: 'pad', gain: 0.3 }),
        )),
    },
};
