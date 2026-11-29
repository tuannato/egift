import type { IdleStep, Step, WrapperDef } from '../stage/format';
import { scaled, together } from './tune';

/**
 * Painted egg — an Easter egg in the manner of the wax-resist eggs of Eastern
 * Europe (pysanka), drawn as a flat folk print in deep red, beeswax yellow,
 * soot black, linen white and a little green.
 *
 * Closed: a small table under linen, seen low. A near-black egg stands in a
 * red wooden cup in front of a folk plate propped against a red wall; its
 * pattern shows only as dark lines under the wax. Round it: a lit beeswax
 * candle in a clay candlestick, pussy-willow in a black jug, a dish of dye, a
 * wax stylus and a cake of wax, and an embroidered runner folded over the
 * table's edge.
 * Opening: the flame leans toward the egg and its warm air follows; the wax
 * melts away and the colours come, band by band from the middle outward (the
 * endless line, then the triangles and the wheat, then the rosette and the
 * waves), while a warm light opens behind the egg; one glint catches, a few
 * flecks of wax fly. The egg is never broken and nothing hatches.
 * After: the flame sways, the glint breathes.
 *
 * Motifs: eight-petal rosettes, wheat ears, waves, triangles, the endless
 * line, pine sprigs. No emblem of any kind, no letters.
 *
 * Canvas 360x450. The art is generated in canvas coordinates
 * (scripts/art/egg.gen.mjs): each SVG's viewBox is its box. The boxes below
 * are copied by hand from what the generator prints.
 */

/** When each band of colour comes, from the middle outward. */
const BANDS = [
    ['band-mid', 900],
    ['band-up', 1250],
    ['band-lo', 1420],
    ['band-top', 1780],
    ['band-bot', 1950],
] as const;
/** The last band is in, the egg is whole: the glint catches. */
const PAYOFF = 2350;

const open: Step[] = [
    // 1. The flame flickers, then leans toward the egg, drawn out; its warm air follows it over.
    { kind: 'shake', layer: 'flame', at: 0, dur: 280, amp: 1.2, times: 2 },
    { kind: 'move', layer: 'flame', at: 200, dur: 700, ease: 'inout', to: { turn: -32, sy: 1.25 } },
    { kind: 'move', layer: 'warm', at: 200, dur: 900, ease: 'inout', to: { x: -62, y: 14, sx: 1.7, sy: 1.5, opacity: 1 } },
    // 2. The wax melts away: the bands of colour come in, from the middle outward, as warm light opens behind.
    ...BANDS.map(([layer, at]): Step => ({ kind: 'move', layer, at, dur: 480, ease: 'out', to: { opacity: 1 } })),
    { kind: 'move', layer: 'bloom', at: 900, dur: 1700, ease: 'out', to: { opacity: 0.9, sx: 1, sy: 1 } },
    // 3. The egg is whole: one warm glint, a few flecks of wax.
    { kind: 'move', layer: 'glint', at: PAYOFF, dur: 160, to: { opacity: 1 } },
    { kind: 'move', layer: 'glint', at: PAYOFF, dur: 520, ease: 'back', to: { sx: 1, sy: 1 } },
    { kind: 'scatter', layer: 'fleck', at: PAYOFF, dur: 1300, count: 14, spread: 150, fall: 56 },
    // 4. The flame stands back up; its air settles near it.
    { kind: 'move', layer: 'flame', at: 2300, dur: 900, ease: 'inout', to: { turn: -4, sy: 1 } },
    { kind: 'move', layer: 'warm', at: 2300, dur: 1000, ease: 'inout', to: { x: -14, y: 4, sx: 1.2, sy: 1.15, opacity: 0.9 } },
];

const candle: IdleStep[] = [
    { layer: 'flame', field: 'turn', amp: 4, period: 2300 },
    { layer: 'flame', field: 'sy', amp: 0.06, period: 1700, phase: 0.3 },
    { layer: 'warm', field: 'opacity', amp: 0.12, period: 2300, phase: 0.2 },
    { layer: 'willow', field: 'turn', amp: 0.5, period: 7400 },
];

const idle: IdleStep[] = candle;

const afterglow: IdleStep[] = [
    ...candle,
    { layer: 'glint', field: 'opacity', amp: 0.25, period: 3600 },
    { layer: 'glint', field: 'sx', amp: 0.06, period: 3600 },
    { layer: 'glint', field: 'sy', amp: 0.06, period: 3600 },
    { layer: 'bloom', field: 'opacity', amp: 0.08, period: 5200, phase: 0.4 },
];

export const egg: WrapperDef = {
    id: 'egg',
    name: { vi: 'Trứng vẽ sáp', en: 'Painted egg' },
    ambient: ['#7A1A16', '#EEB43A', '#F4EBDA'],
    blurb: {
        vi: 'Theo lối trứng pysanka vẽ sáp. Nến nghiêng về quả trứng đen, sáp tan, từng dải màu hiện ra từ giữa.',
        en: 'In the manner of the pysanka wax-resist egg. The candle leans, the wax melts, and the bands of colour come from the middle out.',
    },
    // Linen for the surface, soot for the words, the egg's red for the one loud colour.
    theme: { ground: '#1B1416', surface: '#F4EBDA', ink: '#1B1416', accent: '#C8321F', onAccent: '#FFF0C2', material: 'plate', corner: 'soft', face: 'slab', voice: 'chime' },
    focus: [0.5, 0.47],
    size: [360, 450],
    backdrop: '#7A1A16',
    layers: [
        { id: 'wall', art: 'wall.svg', box: [-6, -6, 372, 316], depth: 0.04 },
        { id: 'bloom', art: 'bloom.svg', box: [30, 64, 300, 300], start: { opacity: 0, sx: 0.45, sy: 0.45 }, depth: 0.12 },
        { id: 'warm', art: 'warm.svg', box: [262, 84, 124, 124], start: { opacity: 0.8 }, depth: 0.12 },
        { id: 'table', art: 'table.svg', box: [-6, 304, 372, 152], depth: 0.3 },
        // The willow sways about the jug's mouth.
        { id: 'willow', art: 'willow.svg', box: [-8, 16, 324, 298], origin: [68 / 324, 216 / 298], depth: 0.3 },
        { id: 'runner', art: 'runner.svg', box: [128, 305, 104, 151], depth: 0.3 },
        { id: 'candle', art: 'candle.svg', box: [289, 160, 70, 161], depth: 0.3 },
        // The flame leans and sways about its root on the wick.
        { id: 'flame', art: 'flame.svg', box: [315, 126, 18, 38], origin: [0.5, 34 / 38], depth: 0.3 },
        { id: 'dish', art: 'dish.svg', box: [18, 316, 118, 30], depth: 0.3 },
        { id: 'egg', art: 'egg.svg', box: [114, 123, 132, 178], depth: 0.3 },
        { id: 'band-mid', art: 'band-mid.svg', box: [114, 191, 132, 48], start: { opacity: 0 }, depth: 0.3 },
        { id: 'band-up', art: 'band-up.svg', box: [117, 152, 126, 46], start: { opacity: 0 }, depth: 0.3 },
        { id: 'band-lo', art: 'band-lo.svg', box: [114, 232, 132, 40], start: { opacity: 0 }, depth: 0.3 },
        { id: 'band-top', art: 'band-top.svg', box: [128, 123, 104, 41], start: { opacity: 0 }, depth: 0.3 },
        { id: 'band-bot', art: 'band-bot.svg', box: [122, 262, 116, 39], start: { opacity: 0 }, depth: 0.3 },
        { id: 'shade', art: 'shade.svg', box: [114, 123, 68, 178], depth: 0.3 },
        { id: 'stand', art: 'stand.svg', box: [150, 286, 60, 33], depth: 0.3 },
        { id: 'glint', art: 'glint.svg', box: [194, 150, 52, 62], origin: [26 / 52, 26 / 62], start: { opacity: 0, sx: 0.2, sy: 0.2 }, depth: 0.3 },
        { id: 'tools', art: 'tools.svg', box: [232, 312, 128, 28], depth: 0.3 },
        { id: 'fleck', art: 'fleck.svg', box: [177, 207, 6, 6], depth: 0.3 },
    ],
    idle,
    afterglow,
    open,
    revealAt: 2600,
    // Wood taps as the flame leans and with each band of colour, climbing; a bell rings home as the glint catches.
    sound: {
        v: 1,
        inst: 'bell',
        tonic: 67,
        score: scaled(0.67, together(
            [
                { at: 0, pitch: 74, dur: 120, gain: 0.5, inst: 'wood' },
                { at: 280, pitch: 74, dur: 120, gain: 0.4, inst: 'wood' },
                ...BANDS.map(([, at], i) => ({ at, pitch: [79, 81, 83, 86, 88][i]!, dur: 140, gain: 0.55, inst: 'wood' as const })),
            ],
            [
                { at: 900, pitch: 74, dur: 420, gain: 0.45 },
                { at: 1420, pitch: 71, dur: 420, gain: 0.45 },
                { at: 1950, pitch: 74, dur: 360, gain: 0.5 },
                { at: PAYOFF, pitch: 79, dur: 2200, gain: 0.7 },
            ],
            [{ at: PAYOFF, pitch: 55, dur: 2000, gain: 0.3, inst: 'pad' }],
        )),
    },
};
