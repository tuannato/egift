import type { IdleStep, LayerDef, NoteDef, Step, WrapperDef } from '../stage/format';
import { scaled } from './tune';

/**
 * Balloons — for a birthday. A dense bunch of matte balloons in muted tones
 * (champagne, dusty rose, terracotta, sage, ink) nearly fills a warm, light
 * room with a tall arched window; each balloon leans toward its string, and
 * every string is gathered to one knot on the bow of a small ink box standing
 * on the floor. Opening: the bunch tugs, then carries the box up into the
 * middle of the frame; the knot lets go and the balloons drift apart, to both
 * sides and off the top, three of them stopping at the edges, upright, their
 * strings hanging; the lid lifts, a warm light comes out of the box, and one
 * scatter of paper bits falls and settles on the floor.
 *
 * The stage moves, turns and scales whole layers. Each balloon and its string
 * are one layer pivoting on the knot, so a balloon sways about where it is
 * held and its string travels with it. The box (body and lid) grows about one
 * point as it rises: each layer's start pose is worked out below so that both
 * parts and the knot move as one, and the strings stay on the bow.
 *
 * Canvas 360x450. The art is generated in canvas coordinates
 * (scripts/art/balloons.gen.mjs): each SVG's viewBox is its box. The boxes and
 * pivots below are the ones the generator prints (copied by hand).
 */

type Box = readonly [number, number, number, number];

/** The knot where the strings are gathered, closed, and where it is once the box has risen. */
const KNOT = [180, 365.6] as const;
const KNOT_UP = 208;
/** The box grows about this point, from this scale, and starts this far below where it ends. */
const GROW = { x: 180, y: 270, from: 0.6, drop: 132.8 } as const;
/** The tug before the lift. */
const TUG = -8;
/** How far the bunch rises with the box. */
const LIFT = KNOT_UP - KNOT[1];
/** The carry: when the box and the bunch rise together. */
const CARRY = { at: 260, dur: 1040 } as const;

interface Balloon {
    readonly id: string;
    readonly box: Box;
    readonly origin: readonly [number, number];
    /** Its centre, closed. */
    readonly c: readonly [number, number];
    /** How far its string slants from upright (degrees; the generator's lean / 0.7). */
    readonly slant: number;
    /** Where it ends: off the top (`x` sideways and `turn`), or, for the three that stay, the centre it ends at. */
    readonly off?: { readonly x: number; readonly turn: number; readonly at: number };
    readonly stay?: readonly [number, number];
}

/** Back to front, as the generator draws them. */
const BUNCH: readonly Balloon[] = [
    { id: 'b-sage-tl', box: [-17, -11, 199, 379], origin: [0.9899, 0.9937], c: [40, 48], slant: 23.79, off: { x: -190, turn: 10, at: 1050 } },
    { id: 'b-champ-top', box: [110, -32, 116, 400], origin: [0.6034, 0.994], c: [168, 30], slant: 2.05, stay: [318, 40] },
    { id: 'b-sage-tr', box: [178, -9, 181, 377], origin: [0.011, 0.9936], c: [302, 50], slant: -21.13, off: { x: 180, turn: -9, at: 1100 } },
    { id: 'b-terra-l', box: [-59, 113, 241, 255], origin: [0.9917, 0.9906], c: [-6, 168], slant: 43.27, off: { x: -200, turn: 6, at: 1160 } },
    { id: 'b-ink-l', box: [45, 70, 137, 298], origin: [0.9854, 0.9919], c: [104, 132], slant: 18.02, stay: [36, 74] },
    { id: 'b-rose-m', box: [173, 64, 118, 304], origin: [0.0593, 0.9921], c: [232, 126], slant: -12.24, stay: [338, 232] },
    { id: 'b-champ-r', box: [178, 115, 239, 253], origin: [0.0084, 0.9905], c: [362, 172], slant: -43.23, off: { x: 190, turn: -6, at: 1200 } },
    { id: 'b-champ-l', box: [3, 204, 179, 164], origin: [0.9888, 0.9854], c: [52, 254], slant: 48.92, off: { x: -170, turn: 8, at: 1260 } },
    { id: 'b-terra-m', box: [114, 162, 108, 206], origin: [0.6111, 0.9883], c: [168, 220], slant: 4.71, off: { x: -60, turn: 12, at: 1300 } },
    { id: 'b-ink-r', box: [178, 189, 163, 179], origin: [0.0123, 0.9866], c: [288, 244], slant: -41.61, off: { x: 170, turn: -8, at: 1340 } },
    { id: 'b-rose-l', box: [79, 264, 103, 104], origin: [0.9806, 0.9769], c: [118, 304], slant: 45.19, off: { x: -130, turn: 10, at: 1400 } },
    { id: 'b-champ-f', box: [178, 262, 97, 106], origin: [0.0206, 0.9774], c: [234, 304], slant: -41.24, off: { x: 120, turn: -10, at: 1440 } },
];
/** How far the leaving balloons rise in all: string and all, well off the top. */
const RISE = -660;

/** Where a balloon's pose ends when it stays: turned upright about the knot, then moved so its centre is at `stay`. */
function stayPose(b: Balloon): { x: number; y: number; turn: number } {
    const turn = b.slant;
    const a = (turn * Math.PI) / 180;
    const vx = b.c[0] - KNOT[0], vy = b.c[1] - KNOT[1];
    const cx = KNOT[0] + vx * Math.cos(a) - vy * Math.sin(a);
    const cy = KNOT[1] + vx * Math.sin(a) + vy * Math.cos(a);
    return { x: Math.round((b.stay![0] - cx) * 10) / 10, y: Math.round((b.stay![1] - cy) * 10) / 10, turn };
}

/** The pose a part of the box starts in, so it sits where the whole box would be at the small scale, low down. */
function grown(box: Box, origin: readonly [number, number] = [0.5, 0.5], extraY = 0) {
    const px = box[0] + box[2] * origin[0], py = box[1] + box[3] * origin[1];
    const k = 1 - GROW.from;
    return { x: Math.round((GROW.x - px) * k * 100) / 100, y: Math.round((GROW.drop + (GROW.y - py) * k + extraY) * 100) / 100, sx: GROW.from, sy: GROW.from };
}

const BODY: Box = [122, 236, 116, 90];
const LID: Box = [114, 186, 132, 58];

const open: Step[] = [
    // 1. The tug: the bunch and the box lift a little, together.
    ...BUNCH.map((b): Step => ({ kind: 'move', layer: b.id, at: 0, dur: 240, ease: 'out', to: { y: TUG } })),
    { kind: 'move', layer: 'body', at: 0, dur: 240, ease: 'out', to: { y: grown(BODY, undefined, TUG).y } },
    { kind: 'move', layer: 'lid', at: 0, dur: 240, ease: 'out', to: { y: grown(LID, undefined, TUG).y } },
    // 2. The carry: the bunch takes the box up into the middle of the frame; it grows as it comes, and
    //    its shadow on the floor shrinks.
    ...BUNCH.map((b): Step => ({ kind: 'move', layer: b.id, ...CARRY, ease: 'inout', to: { y: LIFT } })),
    { kind: 'move', layer: 'body', ...CARRY, ease: 'inout', to: { x: 0, y: 0, sx: 1, sy: 1 } },
    { kind: 'move', layer: 'lid', ...CARRY, ease: 'inout', to: { x: 0, y: 0, sx: 1, sy: 1 } },
    { kind: 'move', layer: 'shadow', ...CARRY, ease: 'inout', to: { sx: 0.62, sy: 0.7, opacity: 0.5 } },
    // 3. The knot lets go: the balloons drift apart, sideways first, then rising faster and off the top;
    //    three stop at the edges, upright, their strings hanging straight.
    ...BUNCH.flatMap((b): Step[] => {
        if (b.stay) {
            const p = stayPose(b);
            return [{ kind: 'move', layer: b.id, at: 1150, dur: 1500, ease: 'inout', to: p }];
        }
        const o = b.off!;
        return [
            { kind: 'move', layer: b.id, at: o.at, dur: 1500, ease: 'inout', to: { x: o.x, turn: o.turn } },
            { kind: 'move', layer: b.id, at: o.at, dur: 1900, ease: 'in', to: { y: LIFT + RISE } },
        ];
    }),
    // 4. The lid lifts and tips; a warm light comes up behind the box and out of it; paper bits fly.
    { kind: 'move', layer: 'lid', at: 2050, dur: 560, ease: 'back', to: { x: 16, y: -58, turn: 12 } },
    { kind: 'move', layer: 'glow', at: 2050, dur: 700, ease: 'out', to: { opacity: 1, sx: 1, sy: 1 } },
    { kind: 'move', layer: 'beam', at: 2120, dur: 640, ease: 'out', to: { opacity: 1, sy: 1 } },
    { kind: 'scatter', layer: 'bit-a', at: 2120, dur: 1500, count: 16, spread: 120, fall: 150 },
    { kind: 'scatter', layer: 'bit-b', at: 2170, dur: 1500, count: 16, spread: 110, fall: 165 },
    // 5. The bits that fell lie on the floor.
    { kind: 'move', layer: 'settled', at: 3100, dur: 600, ease: 'out', to: { opacity: 1 } },
];

/** While closed, the bunch sways about the knot, each balloon in its own time. */
const idle: IdleStep[] = BUNCH.map((b, i): IdleStep => ({ layer: b.id, field: 'turn', amp: 0.9 + (i % 3) * 0.35, period: 4200 + (i % 4) * 700, phase: (i * 0.137) % 1 }));

const STAY = BUNCH.filter(b => b.stay);
/** Once open, the three that stayed sway and bob; the box hovers; its light breathes. */
const afterglow: IdleStep[] = [
    ...STAY.flatMap((b, i): IdleStep[] => [
        { layer: b.id, field: 'turn', amp: 1.2, period: 5200 + i * 900, phase: i * 0.3 },
        { layer: b.id, field: 'y', amp: 3, period: 4400 + i * 600, phase: 0.2 + i * 0.25 },
    ]),
    ...(['body', 'lid', 'beam'] as const).map((layer): IdleStep => ({ layer, field: 'y', amp: 3, period: 4800 })),
    { layer: 'lid', field: 'turn', amp: 1.5, period: 4800, phase: 0.25 },
    { layer: 'glow', field: 'opacity', amp: 0.16, period: 4000 },
    { layer: 'beam', field: 'opacity', amp: 0.12, period: 4000, phase: 0.15 },
    { layer: 'shadow', field: 'sx', amp: 0.04, period: 4800, phase: 0.5 },
];

const layers: LayerDef[] = [
    { id: 'window', art: 'window.svg', box: [26, 40, 124, 272], depth: 0.04 },
    { id: 'floor', art: 'floor.svg', box: [0, 402, 360, 48], depth: 0.06 },
    { id: 'settled', art: 'settled.svg', box: [28, 404, 306, 44], start: { opacity: 0 }, depth: 0.06 },
    { id: 'shadow', art: 'shadow.svg', box: [120, 424, 120, 20], depth: 0.06 },
    { id: 'glow', art: 'glow.svg', box: [30, 100, 300, 300], start: { opacity: 0, sx: 0.5, sy: 0.5 }, depth: 0.2 },
    // The light out of the box grows up from its mouth.
    { id: 'beam', art: 'beam.svg', box: [68, 60, 224, 178], origin: [0.5, 1], start: { opacity: 0, sy: 0.2 }, depth: 0.3 },
    ...BUNCH.map((b, i): LayerDef => ({ id: b.id, art: `${b.id}.svg`, box: b.box, origin: b.origin, depth: 0.25 + (i / BUNCH.length) * 0.35 })),
    { id: 'body', art: 'body.svg', box: BODY, start: grown(BODY), depth: 0.4 },
    { id: 'lid', art: 'lid.svg', box: LID, start: grown(LID), depth: 0.4 },
    { id: 'bit-a', art: 'bit-a.svg', box: [176, 230, 8, 10], depth: 0.5 },
    { id: 'bit-b', art: 'bit-b.svg', box: [176, 230, 8, 10], depth: 0.5 },
];

/** A plucked figure: two notes for the tug, an arpeggio climbing as the bunch carries the box up, a slow
 *  fall as the balloons drift apart; a bell as the lid lifts; home held, with a bell over it. */
const P = (at: number, pitch: number, dur = 170, gain = 0.5): NoteDef => ({ at, pitch, dur, gain });
const B = (at: number, pitch: number, dur: number, gain: number): NoteDef => ({ at, pitch, dur, gain, inst: 'bell' });
const score: NoteDef[] = [
    P(0, 74, 140, 0.42), P(130, 79, 150, 0.46),
    P(300, 71), P(500, 74), P(700, 79), P(900, 83), P(1100, 86, 220, 0.55),
    P(1380, 83, 200), P(1600, 81, 200, 0.46), P(1820, 79, 200, 0.44), P(2000, 78, 180, 0.42),
    B(2050, 86, 700, 0.42),
    P(2300, 79, 1800, 0.56), P(2300, 55, 1600, 0.36), B(2300, 91, 1200, 0.34),
];

export const balloons: WrapperDef = {
    id: 'balloons',
    name: { vi: 'Chùm bóng bay', en: 'Balloons' },
    ambient: ['#F3EADF', '#D29B92', '#E2C39A'],
    blurb: {
        vi: 'Chùm bóng bay màu trầm nâng chiếc hộp lên giữa khung rồi tản ra hai bên; nắp hộp bật mở, ánh sáng ấm và giấy vụn rơi.',
        en: 'A bunch of muted balloons lifts a small box into the middle, then drifts apart; the lid lifts, warm light rises and paper falls.',
    },
    // The room's ivory for the plate, the balloons' ink for the words, the deep terracotta for the one loud colour.
    theme: { ground: '#2B2A35', surface: '#F3EADF', ink: '#2B2A35', accent: '#A2503B', onAccent: '#F3EADF', material: 'plate', corner: 'round', face: 'serif', voice: 'chime' },
    focus: [0.5, 0.56],
    size: [360, 450],
    backdrop: '#F3EADF',
    layers,
    idle,
    afterglow,
    open,
    revealAt: 2300,
    sound: { v: 1, inst: 'pluck', tonic: 67, score: scaled(0.57, score) },
};
