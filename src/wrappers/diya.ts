import type { IdleStep, LayerDef, Step, WrapperDef } from '../stage/format';
import { scaled, together } from './tune';

/**
 * River of lamps — Diwali on the river steps at dusk, seen from a boat: the
 * SIDE view of a ghat (the `rangoli` wrapper is the floor seen from above).
 * Warm flat gouache: terracotta, marigold orange and yellow, night violet,
 * river teal.
 *
 * Closed: stone steps come down to the river between two plastered
 * bastions; plain flat-roofed houses stand along the top against a sky that
 * still holds the last rose and marigold light (it is the night of no moon);
 * a straw parasol stands on the right bastion. Clay lamps wait on the steps,
 * unlit. A marigold garland with mango leaves hangs across the top of the
 * frame; a moored boat's bow and a bamboo post stand in the water in front.
 * Opening: the lamps are lit group by group, from the outside in (this is the
 * ritual: here the lights coming on one after another ARE the opening): each
 * group's flames stand up with a warm pool on the step, and their
 * reflections run down the water as wavering streaks. The scene warms; the
 * last group, in the middle of the steps, opens a round of light with a
 * scatter of sparks, and three lamps on leaf boats float out on the river.
 * After: flames sway, reflections breathe, floating lamps bob.
 *
 * The stage moves, scales and fades whole layers, so each group's flames
 * (with their pool) are one layer standing up from the line the flames stand
 * on, and each group's reflection is one layer growing down from its top.
 *
 * Canvas 360x450. The art is generated in canvas coordinates
 * (scripts/art/diya.gen.mjs): each SVG's viewBox is its box. The boxes and
 * pivots below are copied by hand from what the generator prints.
 */

/** Each layer's box on the canvas, as scripts/art/diya.gen.mjs prints it. */
const BOX: Readonly<Record<string, LayerDef['box']>> = {
    sky: [-6, -6, 372, 186],
    town: [-6, 98, 372, 102],
    ghat: [-6, 124, 372, 210],
    water: [-6, 318, 372, 138],
    warm: [-6, -6, 372, 462],
    halo: [50, 84, 260, 224],
    'refl-1': [50, 330, 105, 66],
    'refl-2': [220, 333, 91, 78],
    'refl-3': [44, 341, 97, 108],
    'refl-4': [225, 343, 84, 113],
    'refl-5': [136, 338, 88, 95],
    'lamps-1': [48, 235, 109, 48],
    'lamps-2': [206, 214, 108, 48],
    'lamps-3': [40, 165, 105, 44],
    'lamps-4': [210, 151, 104, 43],
    'lamps-5': [126, 108, 108, 135],
    'float-a': [74, 364, 43, 62],
    'float-b': [213, 350, 38, 54],
    'float-c': [144, 389, 48, 70],
    near: [-6, 300, 372, 156],
    garland: [-6, -6, 372, 138],
    spark: [176, 192, 8, 8],
};
/** Where each group of flames stands (the pivot it stands up and sways about), as the generator prints it. */
const LAMP_ORIGIN = [0.623, 0.618, 0.615, 0.624, 0.856] as const;

const GROUPS = [1, 2, 3, 4, 5] as const;
/** When each group is lit: outside in, left and right in turn, the middle last. Under 3 a second. */
const LIT_AT = [300, 750, 1200, 1650, 2150] as const;
const PAYOFF = LIT_AT[4];
/** How warm the scene is once each group burns. */
const WARMTH = [0.2, 0.36, 0.52, 0.66, 1] as const;

/** The lamps set on the river: where they start, at the foot of the steps, relative to where they end. */
const FLOATS = [
    { id: 'float-a', at: PAYOFF + 350, from: { x: 30, y: -60 } },
    { id: 'float-b', at: PAYOFF + 600, from: { x: -40, y: -44 } },
    { id: 'float-c', at: PAYOFF + 850, from: { x: 12, y: -92 } },
] as const;
const FLOAT_START = { opacity: 0, sx: 0.5, sy: 0.5 } as const;

const open: Step[] = [
    // 1. The groups are lit one after another: the flames show and stand up, the pool comes with them,
    //    the reflection runs down the water a moment later, and the scene warms a step.
    //    The stand's flames stand at many heights, so they only show (a scale would lift them off their wicks).
    ...GROUPS.flatMap((n, i): Step[] => [
        { kind: 'move', layer: `lamps-${n}`, at: LIT_AT[i], dur: n === 5 ? 320 : 160, to: { opacity: 1 } },
        ...(n === 5 ? [] : [{ kind: 'move', layer: `lamps-${n}`, at: LIT_AT[i], dur: 460, ease: 'back', to: { sx: 1, sy: 1 } } as const]),
        { kind: 'move', layer: `refl-${n}`, at: LIT_AT[i] + 140, dur: 420, ease: 'out', to: { opacity: 0.95 } },
        { kind: 'move', layer: `refl-${n}`, at: LIT_AT[i] + 140, dur: 800, ease: 'out', to: { sy: 1, sx: 1 } },
        { kind: 'move', layer: 'warm', at: LIT_AT[i], dur: i === 4 ? 1000 : 420, ease: 'out', to: { opacity: WARMTH[i] } },
    ]),
    // 2. The payoff: the middle group opens a round of light over the steps, and sparks fly.
    { kind: 'move', layer: 'halo', at: PAYOFF, dur: 600, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: 'halo', at: PAYOFF, dur: 1200, ease: 'out', to: { sx: 1, sy: 1 } },
    { kind: 'scatter', layer: 'spark', at: PAYOFF + 60, dur: 1300, count: 16, spread: 120, fall: 44 },
    // 3. Three lamps on leaf boats are set on the water at the foot of the steps and float out.
    ...FLOATS.flatMap((fl): Step[] => [
        { kind: 'move', layer: fl.id, at: fl.at, dur: 260, to: { opacity: 1 } },
        { kind: 'move', layer: fl.id, at: fl.at, dur: 2000, ease: 'out', to: { x: 0, y: 0, sx: 1, sy: 1 } },
    ]),
];

/** The river and what is on it never stop: the garland stirs, the water slides, the boat rocks. */
const river: IdleStep[] = [
    { layer: 'garland', field: 'turn', amp: 0.3, period: 6400 },
    { layer: 'garland', field: 'y', amp: 0.8, period: 5200, phase: 0.3 },
    { layer: 'water', field: 'x', amp: 2.5, period: 7600 },
    { layer: 'near', field: 'y', amp: 1.2, period: 4800, phase: 0.2 },
];

const afterglow: IdleStep[] = [
    ...river,
    // The flames on the steps sway and stretch, no two groups in step; the stand's flicker in strength.
    ...GROUPS.slice(0, 4).flatMap((n, i): IdleStep[] => [
        { layer: `lamps-${n}`, field: 'sy', amp: 0.06, period: 1500 + i * 190, phase: (i * 0.37) % 1 },
        { layer: `lamps-${n}`, field: 'turn', amp: 1.2, period: 2300 + i * 270, phase: (i * 0.61) % 1 },
    ]),
    { layer: 'lamps-5', field: 'opacity', amp: 0.1, period: 1700 },
    // The reflections breathe: wider and narrower, brighter and dimmer.
    ...GROUPS.flatMap((n, i): IdleStep[] => [
        { layer: `refl-${n}`, field: 'sx', amp: 0.1, period: 2600 + i * 230, phase: (i * 0.29) % 1 },
        { layer: `refl-${n}`, field: 'opacity', amp: 0.12, period: 3200 + i * 310, phase: (i * 0.53) % 1 },
    ]),
    // The floating lamps bob and rock.
    ...FLOATS.flatMap((fl, i): IdleStep[] => [
        { layer: fl.id, field: 'y', amp: 1.8, period: 3400 + i * 500, phase: i * 0.3 },
        { layer: fl.id, field: 'turn', amp: 3, period: 4200 + i * 400, phase: i * 0.45 },
    ]),
    { layer: 'halo', field: 'opacity', amp: 0.08, period: 4600 },
    { layer: 'halo', field: 'sx', amp: 0.03, period: 4600 },
    { layer: 'halo', field: 'sy', amp: 0.03, period: 4600 },
];

const DEPTH = { sky: 0.03, town: 0.08, ghat: 0.2, water: 0.24, near: 0.6, garland: 0.75 } as const;

export const diya: WrapperDef = {
    id: 'diya',
    name: { vi: 'Đèn diya bên sông', en: 'River of lamps' },
    ambient: ['#3A2A5C', '#F28A22', '#1F6B72'],
    blurb: {
        vi: 'Bậc đá bên sông lúc chạng vạng. Từng cụm đèn dầu được thắp, bóng lửa lung linh trên nước, đèn lá trôi ra sông.',
        en: 'River steps at dusk on Diwali. The clay lamps are lit group by group, their light runs on the water, and lamps float out.',
    },
    // The night violet for the room and the surface, the flame's cream for the words, marigold for the one loud colour.
    theme: { ground: '#1C1433', surface: '#3A2A5C', ink: '#FFF0C8', accent: '#F28A22', onAccent: '#1C1433', material: 'glass', corner: 'soft', face: 'serif', voice: 'chime' },
    focus: [0.5, 0.5],
    size: [360, 450],
    backdrop: '#1C1433',
    layers: [
        { id: 'sky', art: 'sky.svg', box: BOX.sky!, depth: DEPTH.sky },
        { id: 'town', art: 'town.svg', box: BOX.town!, depth: DEPTH.town },
        { id: 'ghat', art: 'ghat.svg', box: BOX.ghat!, depth: DEPTH.ghat },
        { id: 'water', art: 'water.svg', box: BOX.water!, depth: DEPTH.water },
        { id: 'warm', art: 'warm.svg', box: BOX.warm!, start: { opacity: 0 } },
        { id: 'halo', art: 'halo.svg', box: BOX.halo!, start: { opacity: 0, sx: 0.35, sy: 0.35 }, depth: DEPTH.ghat },
        // Each reflection grows down the water from its top.
        ...GROUPS.map((n): LayerDef => ({ id: `refl-${n}`, art: `refl-${n}.svg`, box: BOX[`refl-${n}`]!, origin: [0.5, 0], start: { opacity: 0, sy: 0.25, sx: 0.7 }, depth: DEPTH.water })),
        // Each group of flames stands up from the line its flames stand on.
        ...GROUPS.map((n, i): LayerDef => ({ id: `lamps-${n}`, art: `lamps-${n}.svg`, box: BOX[`lamps-${n}`]!, origin: [0.5, LAMP_ORIGIN[i]!], start: n === 5 ? { opacity: 0 } : { opacity: 0, sx: 0.85, sy: 0.2 }, depth: DEPTH.ghat })),
        ...FLOATS.map((fl): LayerDef => ({ id: fl.id, art: `${fl.id}.svg`, box: BOX[fl.id]!, start: { ...FLOAT_START, ...fl.from }, depth: 0.4 })),
        { id: 'near', art: 'near.svg', box: BOX.near!, depth: DEPTH.near },
        { id: 'garland', art: 'garland.svg', box: BOX.garland!, origin: [0.5, 0], depth: DEPTH.garland },
        { id: 'spark', art: 'spark.svg', box: BOX.spark! },
    ],
    idle: river,
    afterglow,
    open,
    revealAt: 2400,
    // A plucked figure climbing with the lamps over a low drone, a bell as the middle takes, home at the end.
    sound: {
        v: 1,
        inst: 'pluck',
        tonic: 62,
        score: scaled(0.93, together(
            [
                { at: 300, pitch: 69, dur: 380, gain: 0.55 },
                { at: 750, pitch: 71, dur: 380, gain: 0.55 },
                { at: 1200, pitch: 74, dur: 200, gain: 0.55 },
                { at: 1400, pitch: 76, dur: 220, gain: 0.5 },
                { at: 1650, pitch: 76, dur: 420, gain: 0.6, bend: 2 },
                { at: 2150, pitch: 74, dur: 1800, gain: 0.7 },
            ],
            [
                { at: 2150, pitch: 86, dur: 1200, gain: 0.32, inst: 'bell' },
                { at: 2700, pitch: 81, dur: 1000, gain: 0.22, inst: 'bell' },
            ],
            [
                { at: 0, pitch: 50, dur: 2300, gain: 0.2, inst: 'pad' },
                { at: 0, pitch: 57, dur: 2300, gain: 0.16, inst: 'pad' },
            ],
        )),
    },
};
