import type { IdleStep, Step, WrapperDef } from '../stage/format';

/**
 * Disco — a mirror ball, for a party or a night out. A flat 1970s poster of
 * a dance hall: a violet wall with a sunburst behind the ball, velvet drapes
 * gathered at the sides, a dance floor of square panels in perspective that
 * glow magenta, orange and gold in a checker, two speaker cabinets and the
 * striped edge of a DJ booth in front. The ball hangs from a truss at the top
 * centre: a disc of small square tiles in three silver tones on dark grout,
 * with no shading and no highlight. Opening: the spotlight in the top left
 * corner comes on and its beam swings up off the floor onto the ball; the
 * tiles flash in three waves across the ball, away from the lamp; the ball
 * throws a fan of light spots that turns about it and sweeps the walls and
 * the floor; the floor comes up, a halo and a pool of light open under the
 * ball, and one handful of sparkles flies.
 *
 * The stage cannot spin a sphere: the ball stays still, its flashes are three
 * layers of tiles lit cream, and the spots are one layer turning about the
 * ball's centre. Once open the spots sway back and forth (never round), and
 * the two sets of floor panels breathe against each other.
 *
 * Canvas 360x450. The art is generated in canvas coordinates
 * (scripts/art/disco.gen.mjs): each SVG's viewBox is its box. The boxes below
 * are the ones the generator prints (copied by hand).
 */

/** The beam's turn when it lies on the ball, as the generator prints it; and where it starts, on the floor. */
const AIM = 24.93;
const FLOOR_AIM = 76;
/** The three flashes: peaks 450 ms apart (a little over two a second), each falling back to a glimmer. */
const FLASH = [1250, 1700, 2150] as const;
const GLIMMER = 0.32;

const open: Step[] = [
    // 1. The spotlight comes on; its beam shows on the floor and swings up onto the ball.
    { kind: 'move', layer: 'lamp', at: 0, dur: 320, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: 'beam', at: 120, dur: 380, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: 'beam', at: 320, dur: 860, ease: 'inout', to: { turn: AIM } },
    // 2. The ball takes the light: the halo opens, the tiles flash in three waves away from the lamp.
    { kind: 'move', layer: 'halo', at: 1120, dur: 1300, ease: 'out', to: { opacity: 1, sx: 1, sy: 1 } },
    ...(['flash-a', 'flash-b', 'flash-c'] as const).flatMap((layer, i): Step[] => [
        { kind: 'move', layer, at: FLASH[i] - 130, dur: 130, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer, at: FLASH[i], dur: 300, ease: 'in', to: { opacity: GLIMMER } },
    ]),
    // 3. The ball throws its spots: they come up and sweep round the room about the ball.
    { kind: 'move', layer: 'spots', at: 1150, dur: 500, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: 'spots', at: 1150, dur: 2500, ease: 'out', to: { turn: 0 } },
    // 4. The other half of the floor comes on, a pool of light opens under the ball, one handful of sparkles flies.
    { kind: 'move', layer: 'floor-a', at: 1500, dur: 900, ease: 'inout', to: { opacity: 1 } },
    { kind: 'move', layer: 'floor-b', at: 1600, dur: 900, ease: 'inout', to: { opacity: 1 } },
    { kind: 'move', layer: 'pool', at: 1900, dur: 900, ease: 'out', to: { opacity: 1, sx: 1 } },
    { kind: 'scatter', layer: 'sparkle', at: 2150, dur: 1400, count: 18, spread: 120, fall: 60 },
    // 5. The floor settles a little, so that it can breathe both ways.
    { kind: 'move', layer: 'floor-a', at: 2800, dur: 800, ease: 'inout', to: { opacity: 0.9 } },
    { kind: 'move', layer: 'floor-b', at: 2800, dur: 800, ease: 'inout', to: { opacity: 0.9 } },
];

const idle: IdleStep[] = [
    // Half the floor is lit, in a checker, and breathes.
    { layer: 'floor-a', field: 'opacity', amp: 0.08, period: 4200 },
    // Now and then a few tiles catch a little light.
    { layer: 'flash-b', field: 'opacity', amp: 0.16, period: 5200 },
];

const afterglow: IdleStep[] = [
    // The spots sway back and forth about the ball.
    { layer: 'spots', field: 'turn', amp: 9, period: 7600 },
    { layer: 'floor-a', field: 'opacity', amp: 0.1, period: 2700 },
    { layer: 'floor-b', field: 'opacity', amp: 0.1, period: 2700, phase: 0.5 },
    { layer: 'flash-a', field: 'opacity', amp: 0.24, period: 2600 },
    { layer: 'flash-b', field: 'opacity', amp: 0.24, period: 3100, phase: 0.33 },
    { layer: 'flash-c', field: 'opacity', amp: 0.24, period: 3700, phase: 0.66 },
    { layer: 'halo', field: 'sx', amp: 0.04, period: 4400 },
    { layer: 'halo', field: 'sy', amp: 0.04, period: 4400 },
    { layer: 'pool', field: 'opacity', amp: 0.14, period: 2700, phase: 0.25 },
];

export const disco: WrapperDef = {
    id: 'disco',
    name: { vi: 'Quả cầu gương', en: 'Mirror ball' },
    ambient: ['#2B1055', '#E0338F', '#F2B53A'],
    blurb: {
        vi: 'Sàn nhảy thập niên 70, màu phẳng. Đèn rọi quay lên quả cầu gương, các ô gương lóe sáng, đốm sáng xoay khắp phòng.',
        en: 'A 1970s dance floor in flat colour. The spotlight swings onto the mirror ball, its tiles flash, and spots of light sweep the room.',
    },
    // The room's night for the surface, the ball's silver for the words, the floor's gold for the one loud colour.
    theme: { ground: '#170833', surface: '#170833', ink: '#E9E6F2', accent: '#F2B53A', onAccent: '#170833', material: 'lacquer', corner: 'round', face: 'poster', voice: 'pulse' },
    focus: [0.5, 0.5],
    size: [360, 450],
    backdrop: '#2B1055',
    layers: [
        { id: 'room', art: 'room.svg', box: [0, 0, 360, 450] },
        { id: 'floor-b', art: 'floor-b.svg', box: [0, 262, 360, 188], start: { opacity: 0 }, depth: 0.1 },
        { id: 'floor-a', art: 'floor-a.svg', box: [0, 262, 360, 188], start: { opacity: 0.92 }, depth: 0.1 },
        { id: 'pool', art: 'pool.svg', box: [50, 298, 260, 76], start: { opacity: 0, sx: 0.5 }, depth: 0.12 },
        { id: 'halo', art: 'halo.svg', box: [62, 0, 236, 236], start: { opacity: 0, sx: 0.3, sy: 0.3 }, depth: 0.2 },
        // The beam turns about its source, the spotlight's mouth.
        { id: 'beam', art: 'beam.svg', box: [38, 8, 250, 88], origin: [0, 0.5], start: { opacity: 0, turn: FLOOR_AIM }, depth: 0.2 },
        { id: 'drape-l', art: 'drape-l.svg', box: [0, 16, 82, 434], depth: 0.3 },
        { id: 'drape-r', art: 'drape-r.svg', box: [278, 16, 82, 434], depth: 0.3 },
        { id: 'rig', art: 'rig.svg', box: [0, 16, 360, 44], depth: 0.2 },
        { id: 'lamp', art: 'lamp.svg', box: [20, 34, 36, 36], start: { opacity: 0 }, depth: 0.2 },
        { id: 'spk-l', art: 'spk-l.svg', box: [10, 338, 60, 112], depth: 0.45 },
        { id: 'spk-r', art: 'spk-r.svg', box: [290, 338, 60, 112], depth: 0.45 },
        { id: 'booth', art: 'booth.svg', box: [88, 415, 184, 35], depth: 0.55 },
        // The spots turn about the ball's centre (180, 118).
        { id: 'spots', art: 'spots.svg', box: [-40, 20, 440, 424], origin: [220 / 440, 98 / 424], start: { opacity: 0, turn: -80 }, depth: 0.25 },
        { id: 'ball', art: 'ball.svg', box: [118, 56, 124, 124], depth: 0.2 },
        { id: 'flash-a', art: 'flash-a.svg', box: [112, 48, 136, 140], start: { opacity: 0 }, depth: 0.2 },
        { id: 'flash-b', art: 'flash-b.svg', box: [112, 48, 136, 140], start: { opacity: 0 }, depth: 0.2 },
        { id: 'flash-c', art: 'flash-c.svg', box: [112, 48, 136, 140], start: { opacity: 0 }, depth: 0.2 },
        { id: 'sparkle', art: 'sparkle.svg', box: [176, 186, 8, 10] },
    ],
    idle,
    afterglow,
    open,
    revealAt: 2150,
    // Four synth notes on the flashes, falling through a minor chord to home, over a soft four-on-the-floor of noise.
    sound: {
        v: 1,
        inst: 'brass',
        tonic: 67,
        score: [
            { at: 0, pitch: 74, dur: 420, gain: 0.84 },
            { at: 1250, pitch: 77, dur: 300, gain: 0.84 },
            { at: 1700, pitch: 82, dur: 300, gain: 0.84 },
            { at: 2150, pitch: 79, dur: 1500, gain: 0.92 },
            ...[1250, 1700, 2150, 2600].map(at => ({ at, pitch: 48, dur: 120, gain: 0.5, inst: 'noise' as const })),
            ...[1475, 1925, 2375].map(at => ({ at, pitch: 86, dur: 60, gain: 0.2, inst: 'noise' as const })),
        ],
    },
};
