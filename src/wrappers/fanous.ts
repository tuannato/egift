import type { IdleStep, LayerDef, Step, WrapperDef } from '../stage/format';
import { scaled, together, tune } from './tune';

/**
 * Ramadan lantern — a narrow street of old Cairo at blue hour in the weeks
 * before Ramadan, seen straight down the street. Plastered house fronts with
 * wooden lattice balconies; strung between them, a band of khayamiya (the
 * tentmakers' appliqué: lotus, rosette and leaf shapes on cream) and two
 * strings of cut-paper flags; below, a vendor's pole hung with seven tin
 * lanterns of different shapes and sizes, a big one in the middle, all still
 * out. Each lantern (fanous) is a tin frame with coloured glass, a pierced cap,
 * a ring to hang it by and one candle standing inside.
 * Opening: the candle in the big lantern takes, its glass lights from the
 * flame out; then the others light in pairs, outward from the middle; the
 * pierced tin sprinkles small dots of light on the walls, the cloth overhead
 * warms, a round of light grows about the big lantern and a few paper flecks
 * fly. After, the lanterns sway on their hooks and the flames flicker.
 *
 * The stage cannot recolour a layer, so each lantern is two layers laid
 * exactly over each other: the closed drawing, and its lit glass (with its
 * flame and its warm air) that fades in over it. The two always share their
 * box, their pivot (the hook) and their sway, so they move as one. The big
 * lantern's flame is its own layer, hung from the same hook.
 *
 * Canvas 360x450. The art is generated in canvas coordinates
 * (scripts/art/fanous.gen.mjs): each SVG's viewBox is its box. The boxes
 * below are copied by hand from what the generator prints.
 */

type Box = readonly [number, number, number, number];

/** Each lantern: its box (shared by the closed and the lit drawing), and how it sways on its hook. */
const LANTERNS: readonly { id: string; box: Box; sway: number; period: number; phase: number; depth: number }[] = [
    { id: 'l3', box: [93, 147, 54, 83], sway: 2.4, period: 3900, phase: 0.2, depth: 0.36 },
    { id: 'r3', box: [205, 147, 70, 87], sway: 2.2, period: 4300, phase: 0.65, depth: 0.36 },
    { id: 'l2', box: [-13, 147, 94, 120], sway: 1.8, period: 4400, phase: 0.1, depth: 0.42 },
    { id: 'r2', box: [281, 147, 92, 122], sway: 1.9, period: 4100, phase: 0.55, depth: 0.42 },
    { id: 'l1', box: [18, 147, 148, 196], sway: 1.4, period: 5000, phase: 0.4, depth: 0.46 },
    { id: 'r1', box: [197, 147, 146, 183], sway: 1.5, period: 4700, phase: 0.85, depth: 0.46 },
    { id: 'c', box: [130, 147, 100, 209], sway: 0.7, period: 5600, phase: 0, depth: 0.5 },
];
/** The hook every lantern hangs from: 3 units under the top of its box, in the middle. */
const HOOK_DY = 3;
const lanternLayers = (): LayerDef[] =>
    LANTERNS.flatMap(({ id, box, depth }) => {
        const origin = [0.5, HOOK_DY / box[3]] as const;
        return [
            { id: `fanous-${id}`, art: `fanous-${id}.svg`, box, origin, depth },
            { id: `lit-${id}`, art: `lit-${id}.svg`, box, origin, start: { opacity: 0 }, depth },
        ];
    });

/** The big lantern's flame layer hangs from the same hook as the lantern. */
const FLAME_BOX: Box = [154, 147, 52, 123];

/** When the big candle takes; when each pair of the others lights, outward from the middle. */
const FLAME_AT = 200;
const WAVE = [
    { at: 1100, ids: ['l3', 'r3'] },
    { at: 1400, ids: ['l1', 'r1'] },
    { at: 1700, ids: ['l2', 'r2'] },
] as const;
/** When everything burns and the light opens. */
const PAYOFF = 1950;

const open: Step[] = [
    // 1. The candle in the big lantern takes: the flame stands up from the wick.
    { kind: 'move', layer: 'flame', at: FLAME_AT, dur: 160, to: { opacity: 1 } },
    { kind: 'move', layer: 'flame', at: FLAME_AT, dur: 460, ease: 'back', to: { sx: 1 } },
    // 2. Its glass lights from the flame out; a first warmth gathers round it; its pierced tin throws dots on the far fronts.
    { kind: 'move', layer: 'lit-c', at: FLAME_AT + 180, dur: 700, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: 'halo', at: FLAME_AT + 180, dur: 900, ease: 'out', to: { opacity: 0.5, sx: 0.6, sy: 0.6 } },
    { kind: 'move', layer: 'dots-back', at: 700, dur: 1000, ease: 'out', to: { opacity: 1, sx: 1, sy: 1 } },
    // 3. The others light in pairs, outward from the middle.
    ...WAVE.flatMap(({ at, ids }): Step[] => ids.map((id): Step => ({ kind: 'move', layer: `lit-${id}`, at, dur: 420, ease: 'out', to: { opacity: 1 } }))),
    { kind: 'move', layer: 'dots-side', at: 1700, dur: 900, ease: 'out', to: { opacity: 1 } },
    // 4. The cloth overhead warms; the round of light opens wide about the big lantern; paper flecks fly.
    { kind: 'move', layer: 'band-warm', at: 1450, dur: 1200, ease: 'inout', to: { opacity: 1 } },
    { kind: 'move', layer: 'halo', at: PAYOFF, dur: 1000, ease: 'out', to: { opacity: 1, sx: 1, sy: 1 } },
    { kind: 'scatter', layer: 'fleck', at: PAYOFF, dur: 1500, count: 18, spread: 150, fall: 70 },
];

/** The lanterns sway on their hooks, no two in step; each lit drawing and its lantern move as one. */
const sway: IdleStep[] = [
    ...LANTERNS.flatMap(({ id, sway: amp, period, phase }): IdleStep[] => [
        { layer: `fanous-${id}`, field: 'turn', amp, period, phase },
        { layer: `lit-${id}`, field: 'turn', amp, period, phase },
    ]),
    { layer: 'flame', field: 'turn', amp: 0.7, period: 5600 },
];
/** The paper strings and the cloth move a little in the air of the street. */
const air: IdleStep[] = [
    { layer: 'paper-a', field: 'turn', amp: 0.35, period: 6400 },
    { layer: 'paper-a', field: 'y', amp: 1.2, period: 5200, phase: 0.3 },
    { layer: 'paper-b', field: 'turn', amp: 0.4, period: 5800, phase: 0.5 },
    { layer: 'paper-b', field: 'y', amp: 1.4, period: 4600, phase: 0.1 },
    { layer: 'band', field: 'y', amp: 1, period: 7000 },
    { layer: 'band-warm', field: 'y', amp: 1, period: 7000 },
];

const afterglow: IdleStep[] = [
    ...sway,
    ...air,
    // The flames flicker: the big one narrows and brightens; the lit glass of each breathes a little, out of step.
    { layer: 'flame', field: 'sx', amp: 0.1, period: 1300 },
    { layer: 'flame', field: 'opacity', amp: 0.12, period: 1700, phase: 0.3 },
    ...LANTERNS.map(({ id }, i): IdleStep => ({ layer: `lit-${id}`, field: 'opacity', amp: 0.08, period: 1500 + i * 170, phase: (i * 0.37) % 1 })),
    // The round of light breathes; the dots on the walls shimmer.
    { layer: 'halo', field: 'opacity', amp: 0.08, period: 4600 },
    { layer: 'halo', field: 'sx', amp: 0.03, period: 4600 },
    { layer: 'halo', field: 'sy', amp: 0.03, period: 4600 },
    { layer: 'dots-back', field: 'opacity', amp: 0.14, period: 3000 },
    { layer: 'dots-side', field: 'opacity', amp: 0.14, period: 3400, phase: 0.5 },
];

export const fanous: WrapperDef = {
    id: 'fanous',
    name: { vi: 'Đèn Ramadan', en: 'Ramadan lantern' },
    ambient: ['#1C2856', '#F2A93B', '#3D6BC2'],
    blurb: {
        vi: 'Phố cổ Cairo trước tháng Ramadan. Nến trong chiếc đèn thiếc lớn bén lửa, rồi cả dãy đèn kính màu sáng dần ra hai bên.',
        en: 'An old Cairo street before Ramadan. The candle in the big tin lantern takes, then the row of coloured-glass lanterns lights outward.',
    },
    // The evening blue for the room and the surface, cream for the words, the lamplight's amber for the one loud colour.
    theme: { ground: '#0D1230', surface: '#1C2856', ink: '#F7E6C1', accent: '#F2A93B', onAccent: '#0D1230', material: 'lacquer', corner: 'soft', face: 'serif', voice: 'chime' },
    focus: [0.5, 0.54],
    size: [360, 450],
    backdrop: '#0D1230',
    layers: [
        { id: 'street', art: 'street.svg', box: [-6, -6, 372, 462], depth: 0.04 },
        { id: 'halo', art: 'halo.svg', box: [30, 94, 300, 300], start: { opacity: 0, sx: 0.25, sy: 0.25 }, depth: 0.12 },
        // The dots on the far fronts spread out from the big lantern as they come.
        { id: 'dots-back', art: 'dots-back.svg', box: [54, 206, 252, 86], origin: [126 / 252, 37.8 / 86], start: { opacity: 0, sx: 0.72, sy: 0.72 }, depth: 0.08 },
        { id: 'dots-side', art: 'dots-side.svg', box: [-6, 136, 372, 148], start: { opacity: 0 }, depth: 0.1 },
        { id: 'paper-a', art: 'paper-a.svg', box: [-6, 0, 372, 53], depth: 0.3 },
        { id: 'band', art: 'band.svg', box: [32, 40, 298, 66], depth: 0.24 },
        { id: 'band-warm', art: 'band-warm.svg', box: [32, 40, 298, 66], start: { opacity: 0 }, depth: 0.24 },
        { id: 'paper-b', art: 'paper-b.svg', box: [-6, 102, 372, 43], depth: 0.34 },
        // The paper flecks fly out from behind the big lantern.
        { id: 'fleck', art: 'fleck.svg', box: [177, 240, 6, 8] },
        ...lanternLayers(),
        { id: 'flame', art: 'flame.svg', box: FLAME_BOX, origin: [0.5, HOOK_DY / FLAME_BOX[3]], start: { opacity: 0, sx: 0.05 }, depth: 0.5 },
    ],
    idle: [...sway, ...air],
    afterglow,
    open,
    revealAt: 2500,
    // A plucked line in maqam Hijaz on D over a held drone: up from the fifth as the candle takes, a step for each
    // pair of lanterns, down through the augmented second, home on D as the gift shows.
    sound: {
        v: 1,
        inst: 'pluck',
        tonic: 62,
        score: scaled(0.62, together(
            [
                { at: 200, pitch: 69, dur: 240, gain: 0.55 },
                { at: 330, pitch: 74, dur: 240, gain: 0.6 },
                { at: 460, pitch: 75, dur: 200, gain: 0.55 },
                { at: 600, pitch: 78, dur: 440, gain: 0.65 },
                { at: 1100, pitch: 79, dur: 240, gain: 0.62 },
                { at: 1250, pitch: 78, dur: 140, gain: 0.5 },
                { at: 1400, pitch: 81, dur: 260, gain: 0.66 },
                { at: 1550, pitch: 82, dur: 140, gain: 0.55 },
                { at: 1700, pitch: 81, dur: 380, gain: 0.68 },
                { at: 1950, pitch: 79, dur: 200, gain: 0.58 },
                { at: 2100, pitch: 78, dur: 200, gain: 0.56 },
                { at: 2250, pitch: 75, dur: 240, gain: 0.58, bend: -0.3 },
                { at: 2380, pitch: 78, dur: 110, gain: 0.45 },
                { at: 2500, pitch: 74, dur: 1700, gain: 0.8 },
            ],
            tune(60, 'D3/1', { inst: 'pad', gain: 0.3, hold: 1 }),
            tune(60, 'A3/1', { inst: 'pad', gain: 0.22, hold: 0.7, start: 1100 }),
        )),
    },
};
