import type { IdleStep, LayerDef, Step, WrapperDef } from '../stage/format';

/**
 * Make a wish — a birthday, close up and at night, in flat chiaroscuro:
 * plum-black, a warm flame, creams and one soft rose. One striped candle
 * stands in a slice of layered cake, centred on its plate. While it burns
 * the room is dark: only the flame's warm pool lights the cake, the plate and
 * the nearest things; the garland of notched paper flags, the two glasses,
 * the wrapped box and the confetti on the cloth are shadow shapes.
 * Opening: the flame leans and goes out and a thin curl of smoke rises;
 * then the lights come on and the room shows its colours, paper tassels and
 * corkscrew streamers drop in from the ceiling and swing, confetti bursts
 * and rains down, and four big pieces drift down and land on the table.
 * Once open, the tassels and streamers sway and a few foil pieces glint.
 *
 * The stage cannot change a layer's colour, so the room is drawn in its lit
 * colours and the dark is two pictures over it: a veil over everything behind
 * the cake (a gradient of the plum-black, clear round the flame) and a shade
 * over the plate and the slice in their own outlines. Both fade away together.
 *
 * Canvas 360x450. The art is generated in canvas coordinates
 * (scripts/art/wish.gen.mjs): each SVG's viewBox is its box. The boxes and
 * pivots below are copied by hand from what the generator prints.
 */

/** The breath reaches the flame, the flame is out, the lights come on. */
const BLOW = 120, OUT = 820, LIGHTS = 1150;

/** What drops in from the ceiling: when, and which way it swings as it comes. */
const HANGING = [
    { layer: 'tassel-l', at: LIGHTS + 150, lift: 210, swing: 12 },
    { layer: 'streamer-r', at: LIGHTS + 230, lift: 150, swing: -10 },
    { layer: 'tassel-r', at: LIGHTS + 310, lift: 224, swing: -12 },
    { layer: 'streamer-l', at: LIGHTS + 390, lift: 166, swing: 10 },
] as const;

/** The big pieces of confetti: when each starts to fall, from how far up and to the side, how much it turns. */
const BIG = [
    { layer: 'big-1', box: [50, 404, 40, 24], at: LIGHTS + 250, x: 40, spin: 320 },
    { layer: 'big-2', box: [290, 396, 22, 22], at: LIGHTS + 450, x: -36, spin: -280 },
    { layer: 'big-3', box: [218, 424, 30, 18], at: LIGHTS + 650, x: 30, spin: 240 },
    { layer: 'big-4', box: [104, 360, 30, 22], at: LIGHTS + 850, x: -28, spin: -300 },
] as const;

const open: Step[] = [
    // 1. The breath: the flame shivers, leans away and goes out; its warm pool goes with it.
    { kind: 'shake', layer: 'flame', at: 0, dur: 360, amp: 1.2, times: 3 },
    { kind: 'move', layer: 'flame', at: BLOW, dur: 520, ease: 'in', to: { turn: -32, sx: 0.8, sy: 0.86 } },
    { kind: 'move', layer: 'flame', at: 560, dur: OUT - 560, ease: 'in', to: { sx: 0.25, sy: 0.08, opacity: 0 } },
    { kind: 'move', layer: 'glow', at: 480, dur: 700, ease: 'out', to: { opacity: 0 } },
    // 2. A thin curl of smoke stands up from the wick, rises and thins away.
    { kind: 'move', layer: 'smoke', at: OUT - 120, dur: 260, ease: 'out', to: { opacity: 0.9 } },
    { kind: 'move', layer: 'smoke', at: OUT - 120, dur: 900, ease: 'out', to: { sy: 1 } },
    { kind: 'move', layer: 'smoke', at: OUT + 100, dur: 1900, ease: 'out', to: { y: -48, x: 4 } },
    { kind: 'move', layer: 'smoke', at: LIGHTS + 300, dur: 1300, ease: 'inout', to: { opacity: 0 } },
    // 3. The lights come on: the dark goes from the room and from the cake together.
    { kind: 'move', layer: 'veil', at: LIGHTS, dur: 550, ease: 'out', to: { opacity: 0 } },
    { kind: 'move', layer: 'shade', at: LIGHTS, dur: 550, ease: 'out', to: { opacity: 0 } },
    { kind: 'move', layer: 'garland', at: LIGHTS + 200, dur: 600, ease: 'out', to: { sy: 1.06, x: 3 } },
    { kind: 'move', layer: 'garland', at: LIGHTS + 800, dur: 900, ease: 'inout', to: { sy: 1, x: 0 } },
    // 4. Tassels and streamers drop in from the ceiling, overshoot, and swing to rest.
    ...HANGING.flatMap(({ layer, at, swing }): Step[] => [
        { kind: 'move', layer, at, dur: 700, ease: 'back', to: { y: 0 } },
        { kind: 'move', layer, at, dur: 700, ease: 'out', to: { turn: -swing / 2 } },
        { kind: 'move', layer, at: at + 700, dur: 1100, ease: 'inout', to: { turn: 0 } },
    ]),
    // 5. Confetti bursts over the room and rains down; four big pieces drift down and land on the table.
    { kind: 'scatter', layer: 'conf-a', at: LIGHTS + 100, dur: 2400, count: 36, spread: 170, fall: 260 },
    { kind: 'scatter', layer: 'conf-b', at: LIGHTS + 160, dur: 2400, count: 34, spread: 170, fall: 260 },
    { kind: 'scatter', layer: 'conf-c', at: LIGHTS + 240, dur: 2300, count: 30, spread: 160, fall: 220 },
    ...BIG.map(({ layer, at }): Step => ({ kind: 'move', layer, at, dur: 1700, ease: 'inout', to: { x: 0, y: 0, turn: 0 } })),
    // 6. Foil pieces on the cloth catch the light.
    { kind: 'move', layer: 'glints-a', at: LIGHTS + 1900, dur: 700, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: 'glints-b', at: LIGHTS + 2200, dur: 700, ease: 'out', to: { opacity: 1 } },
];

const sway: IdleStep[] = [
    { layer: 'garland', field: 'x', amp: 1.6, period: 4600 },
    { layer: 'garland', field: 'sy', amp: 0.025, period: 5400, phase: 0.3 },
];

const idle: IdleStep[] = [
    ...sway,
    // The flame never stands quite still; its light breathes with it.
    { layer: 'flame', field: 'turn', amp: 3.5, period: 1500 },
    { layer: 'flame', field: 'sy', amp: 0.05, period: 1300, phase: 0.4 },
    { layer: 'glow', field: 'opacity', amp: 0.06, period: 1700, phase: 0.2 },
];

const afterglow: IdleStep[] = [
    ...sway,
    // Each hanging thing swings about its point on the ceiling, no two in step.
    ...HANGING.map(({ layer }, i): IdleStep => ({ layer, field: 'turn', amp: 2.6 + (i % 2), period: 3400 + i * 450, phase: (i * 0.29) % 1 })),
    { layer: 'glints-a', field: 'opacity', amp: 0.45, period: 1900 },
    { layer: 'glints-b', field: 'opacity', amp: 0.45, period: 2300, phase: 0.5 },
];

/** A hanging layer waits above the canvas, turned to one side; it swings about the top of its box. */
const hanging = (id: string, box: LayerDef['box']): LayerDef => {
    const h = HANGING.find(x => x.layer === id)!;
    return { id, art: `${id}.svg`, box, origin: [0.5, 0], start: { y: -h.lift, turn: h.swing }, depth: 0.25 };
};

export const wish: WrapperDef = {
    id: 'wish',
    name: { vi: 'Nến và điều ước', en: 'Make a wish' },
    ambient: ['#7A5878', '#FFB347', '#E7899A'],
    blurb: {
        vi: 'Một ngọn nến trên miếng bánh trong phòng tối. Nến tắt, đèn bật sáng, tua rua rơi xuống và giấy màu tung bay khắp phòng.',
        en: 'One candle on a slice of cake in a dark room. The flame goes out, the lights come on, and tassels and confetti rain down.',
    },
    // The room's plums for the ground and the surface, the cream for the words, the flame for the one loud colour.
    theme: { ground: '#0E0B12', surface: '#2A1E33', ink: '#FFF1D6', accent: '#FFB347', onAccent: '#0E0B12', material: 'glass', corner: 'round', face: 'serif', voice: 'glass' },
    // The plate and the cake, between the flame and the slice.
    focus: [0.5, 0.58],
    size: [360, 450],
    backdrop: '#0E0B12',
    layers: [
        { id: 'room', art: 'room.svg', box: [-6, -6, 372, 462], depth: 0.04 },
        { id: 'garland', art: 'garland.svg', box: [-6, -6, 372, 92], origin: [0.5, 0], depth: 0.1 },
        { id: 'veil', art: 'veil.svg', box: [-6, -6, 372, 462], depth: 0.04 },
        { id: 'cake', art: 'cake.svg', box: [18, 200, 320, 186], depth: 0.3 },
        { id: 'shade', art: 'shade.svg', box: [18, 200, 320, 186], depth: 0.3 },
        { id: 'glow', art: 'glow.svg', box: [30, 72, 300, 300], depth: 0.3 },
        // The flame leans and shrinks about the top of the wick (180, 219); the smoke grows up from it.
        { id: 'flame', art: 'flame.svg', box: [154, 176, 52, 52], origin: [0.5, 43 / 52], depth: 0.3 },
        { id: 'smoke', art: 'smoke.svg', box: [166, 96, 36, 120], origin: [14 / 36, 1], start: { opacity: 0, sy: 0.15 }, depth: 0.3 },
        hanging('tassel-l', [76, -6, 60, 200]),
        hanging('tassel-r', [234, -6, 62, 214]),
        hanging('streamer-l', [138, -6, 26, 156]),
        hanging('streamer-r', [200, -6, 26, 138]),
        // A big piece waits above the canvas and off to one side, turned.
        ...BIG.map(({ layer, box, x, spin }): LayerDef => ({ id: layer, art: `${layer}.svg`, box, start: { x, y: -(box[1] + box[3] + 20), turn: spin }, depth: 0.35 })),
        { id: 'glints-a', art: 'glints-a.svg', box: [30, 384, 300, 50], start: { opacity: 0 }, depth: 0.35 },
        { id: 'glints-b', art: 'glints-b.svg', box: [12, 388, 290, 52], start: { opacity: 0 }, depth: 0.35 },
        { id: 'conf-a', art: 'conf-a.svg', box: [116, 94, 10, 6] },
        { id: 'conf-b', art: 'conf-b.svg', box: [236, 94, 10, 6] },
        { id: 'conf-c', art: 'conf-c.svg', box: [174, 146, 12, 8] },
    ],
    idle,
    afterglow,
    open,
    revealAt: 2000,
    // A soft breath, then glassy notes climbing as the lights come on, home at the end, held.
    sound: {
        v: 1,
        inst: 'glassy',
        tonic: 67,
        score: [
            { at: 0, pitch: 91, dur: 560, gain: 0.5, inst: 'noise', bend: -12 },
            { at: 1100, pitch: 55, dur: 2900, gain: 0.5, inst: 'pad' },
            { at: 1150, pitch: 74, dur: 300, gain: 0.76 },
            { at: 1400, pitch: 79, dur: 300, gain: 0.8 },
            { at: 1650, pitch: 83, dur: 300, gain: 0.86 },
            { at: 1900, pitch: 86, dur: 420, gain: 0.92 },
            { at: 2300, pitch: 81, dur: 300, gain: 0.8 },
            { at: 2600, pitch: 79, dur: 1700, gain: 0.95 },
        ],
    },
};
