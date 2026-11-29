import type { IdleStep, Step, WrapperDef } from '../stage/format';
import { scaled, together, tune } from './tune';

/**
 * Two rings — for a wedding, an engagement or an anniversary, in the manner
 * of a jewellery advertisement seen from above: a closed ring box of deep
 * moss velvet with a gold hairline, on an ivory napkin laid askew over
 * linen; sprigs of leaves and small white flowers round it, a blush silk
 * ribbon running under it, the corner of a sealed envelope, a few petals.
 * Opening: the lid flips back (a scale through zero at its hinge, then its
 * satin inside takes over, seen short as it leans back); two gold rings lying
 * apart on the cushion rise, slide together and interlock; light gathers
 * where they meet, three glints come one after another, and one scatter of
 * petals falls. Once open the glints breathe and the ribbon's end sways.
 *
 * Unlike `lace` (white-on-white cut paper, a card that opens like gates) and
 * `letter` (an envelope in a dark room, a card rising), this is a still life
 * from above whose one event is the rings meeting. Unlike `pop`, nothing
 * bursts: the move is quiet and exact.
 *
 * Each ring is split into an upper and a lower arc on separate layers: the
 * left ring's upper arc lies over the right ring's, and the right ring's
 * lower arc over the left's, so as they slide together they pass through
 * each other. The four arcs of the two rings share each ring's box and pivot
 * (the ring's centre), so a ring's halves move as one.
 *
 * Canvas 360x450. The art is generated in canvas coordinates
 * (scripts/art/rings.gen.mjs): each SVG's viewBox is its box. The boxes
 * below are copied by hand from what the generator prints.
 */

/** Ring boxes (the generator's `ringBox`), and their pivot: the ring's centre. */
const RING_L: readonly [number, number, number, number] = [105, 170, 100, 108];
const RING_R: readonly [number, number, number, number] = [155, 170, 100, 108];
const RING_PIVOT: readonly [number, number] = [50 / 100, 56 / 108];
/** Lying on the cushion: apart, lower and smaller than where they meet. */
const APART = 23;
const LYING = { y: 10, sx: 0.72, sy: 0.72 } as const;
const LEFT = ['ring-l-lo', 'ring-l-up'] as const;
const RIGHT = ['ring-r-up', 'ring-r-lo'] as const;
const RINGS = [...LEFT, ...RIGHT];
/** Everything on the box moves together under the pointer. */
const D = 0.32;

const glintIn = (layer: string, at: number): Step => ({ kind: 'move', layer, at, dur: 340, ease: 'back', to: { opacity: 1, sx: 1, sy: 1 } });

const open: Step[] = [
    // 1. The catch gives: a small tremor in the lid.
    { kind: 'shake', layer: 'lid', at: 0, dur: 240, amp: 1.2, times: 2 },
    // 2. The lid flips back about its hinge: the top closes to the hinge line, then its satin inside opens above it.
    { kind: 'move', layer: 'lid', at: 220, dur: 380, ease: 'in', to: { sy: 0 } },
    { kind: 'move', layer: 'lid-in', at: 600, dur: 420, ease: 'out', to: { sy: 1 } },
    // 3. The rings rise from the cushion and come up to size.
    ...RINGS.map((layer): Step => ({ kind: 'move', layer, at: 900, dur: 620, ease: 'out', to: { y: 0, sx: 1, sy: 1 } })),
    // 4. They slide together and interlock at the focus.
    ...LEFT.map((layer): Step => ({ kind: 'move', layer, at: 1400, dur: 900, ease: 'inout', to: { x: 0 } })),
    ...RIGHT.map((layer): Step => ({ kind: 'move', layer, at: 1400, dur: 900, ease: 'inout', to: { x: 0 } })),
    // 5. Light gathers where they meet; one scatter of petals; three glints, one after another.
    { kind: 'move', layer: 'halo', at: 1900, dur: 900, ease: 'out', to: { opacity: 1 } },
    { kind: 'scatter', layer: 'petal', at: 2250, dur: 1500, count: 16, spread: 130, fall: 80 },
    glintIn('glint-c', 2300),
    glintIn('glint-a', 2800),
    glintIn('glint-b', 3300),
];

const sway: IdleStep[] = [
    { layer: 'ribbon-end', field: 'turn', amp: 2.4, period: 4200 },
    { layer: 'sprig-l', field: 'turn', amp: 0.5, period: 6800, phase: 0.2 },
    { layer: 'sprig-r', field: 'turn', amp: 0.6, period: 6000, phase: 0.6 },
    { layer: 'sprig-front', field: 'turn', amp: 0.9, period: 5200, phase: 0.4 },
];

const idle: IdleStep[] = [...sway];

const afterglow: IdleStep[] = [
    ...sway,
    { layer: 'halo', field: 'opacity', amp: 0.15, period: 4800 },
    ...([['glint-a', 0], ['glint-b', 0.33], ['glint-c', 0.66]] as const).flatMap(([layer, phase]): IdleStep[] => [
        { layer, field: 'opacity', amp: 0.3, period: 3000, phase },
        { layer, field: 'sx', amp: 0.2, period: 3000, phase },
        { layer, field: 'sy', amp: 0.2, period: 3000, phase },
    ]),
];

export const rings: WrapperDef = {
    id: 'rings',
    name: { vi: 'Hai chiếc nhẫn', en: 'Two rings' },
    ambient: ['#2E4A36', '#D4AC5B', '#EDC2B8'],
    blurb: {
        vi: 'Hộp nhẫn nhung xanh rêu trên khăn lanh, giữa cành lá và hoa nhỏ. Nắp lật mở, hai chiếc nhẫn vàng trượt lại và lồng vào nhau.',
        en: 'A moss velvet ring box on linen among leaves and small flowers. The lid flips open; two gold rings slide together and interlock.',
    },
    // Ivory linen for the plate, deep moss ink, the box's velvet for the one loud colour.
    theme: { ground: '#1B2D21', surface: '#F3ECDD', ink: '#1B2D21', accent: '#2E4A36', onAccent: '#FCF8F0', material: 'plate', corner: 'round', face: 'serif', voice: 'glass' },
    focus: [0.5, 0.5],
    size: [360, 450],
    backdrop: '#F3ECDD',
    layers: [
        { id: 'table', art: 'table.svg', box: [-6, -6, 372, 462], depth: 0.04 },
        { id: 'envelope', art: 'envelope.svg', box: [224, -6, 142, 124], depth: 0.1 },
        { id: 'ribbon', art: 'ribbon.svg', box: [-6, 160, 372, 274], depth: 0.14 },
        { id: 'ribbon-end', art: 'ribbon-end.svg', box: [190, 300, 76, 122], origin: [16 / 76, 12 / 122], depth: 0.14 },
        { id: 'sprig-l', art: 'sprig-l.svg', box: [-6, -6, 140, 308], origin: [0, 0.5], depth: 0.2 },
        { id: 'sprig-r', art: 'sprig-r.svg', box: [262, 222, 104, 234], origin: [1, 0.5], depth: 0.2 },
        { id: 'shadow', art: 'shadow.svg', box: [68, 148, 244, 208], depth: D },
        { id: 'base', art: 'base.svg', box: [80, 156, 200, 166], depth: D },
        { id: 'lid-in', art: 'lid-in.svg', box: [80, 68, 200, 94], origin: [0.5, 90 / 94], start: { sy: 0 }, depth: D },
        { id: 'halo', art: 'halo.svg', box: [96, 160, 168, 132], start: { opacity: 0 }, depth: D },
        { id: 'ring-l-lo', art: 'ring-l-lo.svg', box: RING_L, origin: RING_PIVOT, start: { ...LYING, x: -APART }, depth: D },
        { id: 'ring-r-up', art: 'ring-r-up.svg', box: RING_R, origin: RING_PIVOT, start: { ...LYING, x: APART }, depth: D },
        { id: 'ring-l-up', art: 'ring-l-up.svg', box: RING_L, origin: RING_PIVOT, start: { ...LYING, x: -APART }, depth: D },
        { id: 'ring-r-lo', art: 'ring-r-lo.svg', box: RING_R, origin: RING_PIVOT, start: { ...LYING, x: APART }, depth: D },
        { id: 'lid', art: 'lid.svg', box: [80, 156, 200, 158], origin: [0.5, 2 / 158], depth: D },
        { id: 'glint-a', art: 'glint-a.svg', box: [195, 169, 28, 28], start: { opacity: 0, sx: 0, sy: 0 }, depth: D },
        { id: 'glint-b', art: 'glint-b.svg', box: [111, 199, 22, 22], start: { opacity: 0, sx: 0, sy: 0 }, depth: D },
        { id: 'glint-c', art: 'glint-c.svg', box: [171, 243, 20, 20], start: { opacity: 0, sx: 0, sy: 0 }, depth: D },
        { id: 'sprig-front', art: 'sprig-front.svg', box: [4, 298, 124, 152], origin: [0.1, 1], depth: 0.5 },
        { id: 'petal', art: 'petal.svg', box: [174, 218, 12, 16] },
    ],
    idle,
    afterglow,
    open,
    revealAt: 2300,
    // Glassy notes climb over a held pad as the lid lifts and the rings come together; the last glint rings on home.
    sound: {
        v: 1,
        inst: 'glassy',
        tonic: 62,
        score: scaled(1.45, together(
            tune(120, 'A4/8 D5/8 F#5/8 A5/8 F#5/4 E5/4', { gain: 0.5 }),
            // One note for each glint, the rings' meeting first; the last is home, an octave up, let ring.
            tune(120, 'D5/4 F#5/4 A5/4 D6/2', { start: 2300, gain: 0.5 }),
            tune(120, '[G2 D3]/2 [A2 E3]/2', { inst: 'pad', gain: 0.28 }),
            tune(120, '[D3 A3]/1.', { start: 2000, inst: 'pad', gain: 0.28 }),
        )),
    },
};
