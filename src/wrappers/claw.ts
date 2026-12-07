import type { IdleStep, LayerDef, Step, WrapperDef } from '../stage/format';
import { scaled, together, tune } from './tune';

/**
 * Claw: a claw machine lit up in an alley at night, full of plush toys. Flat shapes with one stepped shade. Opening:
 * the claw goes along its rail, down into the heap, closes, and comes up with a toy; it carries it over the chute and
 * lets go; the door flaps, and the toy jumps out, large, in front of the machine, in a burst of paper. Which toy it
 * is goes by the gift (`picks.ts`): twelve of them, all as likely.
 *
 * The stage only moves whole layers. The claw is a trolley, a cable with its hub, and two fingers; the last three turn
 * about the hub, so the same moves carry them together and the fingers open and close besides. Nothing is clipped: the
 * machine's face, with its window cut out, lies over all that is inside. The toy is there twice: small, between the
 * hub and the fingers and behind the heap, and large, in front of everything.
 *
 * Canvas 360x450. The art is generated (scripts/art/claw.gen.mjs): each SVG's viewBox is its box, but for the toys.
 */
const TOYS = ['bear', 'rabbit', 'capy', 'fox', 'panda', 'cat', 'octopus', 'penguin', 'frog', 'elephant', 'owl', 'whale'].map(k => `toy-${k}.svg`);

/** The claw's hub, closed. */
const HUB = [180, 146] as const;
/** A toy's own units: its picture's box, the middle of its head over x 0, its feet on y 152. */
const TOY = { x: -104, y: -52, w: 208, h: 210 } as const;
/** A layer that shows the toy at this scale with its x 0, y 0 at this point, turning about `at`. */
function toy(id: string, px: number, py: number, k: number, at: readonly [number, number], start: LayerDef['start']): LayerDef {
    const box = [px + TOY.x * k, py + TOY.y * k, TOY.w * k, TOY.h * k] as const;
    return { id, art: TOYS[0]!, picks: TOYS, box, origin: [(at[0] - box[0]) / box[2], (at[1] - box[1]) / box[3]], start };
}
const hubOf = (box: readonly [number, number, number, number]): readonly [number, number] => [(HUB[0] - box[0]) / box[2], (HUB[1] - box[1]) / box[3]];

const HUB_BOX = [164, 48, 32, 134] as const;
const FINGER_R = [180, 140, 34, 66] as const;
const FINGER_L = [146, 140, 34, 66] as const;

/** How far the fingers stand open: waiting, wide, and closed on a toy. */
const REST = 17, WIDE = 24, SHUT = 5;
/** Over the toy; down on it; up again; over the chute. */
const OVER = 28, DOWN = 52, UP = -4, CHUTE = -62;

const CLAW = ['hub', 'finger-l', 'finger-r'] as const;
const all = (layers: readonly string[], at: number, dur: number, ease: 'in' | 'out' | 'inout', to: { x?: number; y?: number }): Step[] => layers.map(layer => ({ kind: 'move', layer, at, dur, ease, to }));
const grip = (at: number, dur: number, ease: 'in' | 'out' | 'inout', by: number): Step[] => [
    { kind: 'move', layer: 'finger-r', at, dur, ease, to: { turn: -by } },
    { kind: 'move', layer: 'finger-l', at, dur, ease, to: { turn: by } },
];

const open: Step[] = [
    // 1. Along the rail, and down with its fingers wide.
    ...all(['trolley', ...CLAW], 100, 480, 'inout', { x: OVER }),
    ...grip(560, 300, 'inout', WIDE),
    ...all(CLAW, 600, 540, 'inout', { y: DOWN }),
    // 2. It closes; the heap shakes; the toy comes up into it from behind the heap.
    { kind: 'move', layer: 'held', at: 1100, dur: 40, to: { opacity: 1 } },
    ...grip(1150, 240, 'in', SHUT),
    { kind: 'shake', layer: 'heap', at: 1180, dur: 520, amp: 2.4, times: 3 },
    { kind: 'move', layer: 'held', at: 1140, dur: 300, ease: 'out', to: { y: DOWN } },
    // 3. Up, across to the chute, and let go.
    ...all([...CLAW, 'held'], 1440, 560, 'inout', { y: UP }),
    ...all(['trolley', ...CLAW, 'held'], 2000, 520, 'inout', { x: CHUTE }),
    { kind: 'move', layer: 'held', at: 2040, dur: 260, ease: 'out', to: { turn: 7 } },
    { kind: 'move', layer: 'held', at: 2300, dur: 260, ease: 'inout', to: { turn: -4 } },
    ...grip(2560, 130, 'out', WIDE),
    { kind: 'move', layer: 'held', at: 2600, dur: 340, ease: 'in', to: { y: 168, turn: 18 } },
    { kind: 'move', layer: 'held', at: 2940, dur: 40, to: { opacity: 0 } },
    // 4. The door flaps up and the toy jumps out of it.
    { kind: 'move', layer: 'door', at: 2940, dur: 170, ease: 'out', to: { sy: 0.1 } },
    { kind: 'move', layer: 'door', at: 3640, dur: 260, ease: 'in', to: { sy: 1 } },
    { kind: 'move', layer: 'dusk', at: 3000, dur: 520, to: { opacity: 0.34 } },
    { kind: 'move', layer: 'lit', at: 3060, dur: 420, to: { opacity: 1 } },
    { kind: 'move', layer: 'glow', at: 3060, dur: 560, ease: 'out', to: { opacity: 1, sx: 1, sy: 1 } },
    { kind: 'move', layer: 'won', at: 3030, dur: 40, to: { opacity: 1 } },
    { kind: 'move', layer: 'won', at: 3030, dur: 600, ease: 'out', to: { x: 0, turn: 0 } },
    { kind: 'move', layer: 'won', at: 3030, dur: 600, ease: 'back', to: { sx: 1, sy: 1 } },
    { kind: 'move', layer: 'won', at: 3030, dur: 380, ease: 'out', to: { y: -42 } },
    { kind: 'move', layer: 'won', at: 3410, dur: 240, ease: 'in', to: { y: 0 } },
    // It lands: a little squash, about its feet.
    { kind: 'move', layer: 'won', at: 3650, dur: 90, ease: 'out', to: { sx: 1.05, sy: 0.94 } },
    { kind: 'move', layer: 'won', at: 3740, dur: 260, ease: 'back', to: { sx: 1, sy: 1 } },
    // The paper flies in front of it.
    ...(['scrap-a', 'scrap-b', 'scrap-c', 'scrap-d', 'scrap-e'] as const).map((layer, i): Step => ({ kind: 'scatter', layer, at: 3420 + i * 25, dur: 2100, count: 10, spread: 215, fall: 110 })),
];

const idle: IdleStep[] = [
    { layer: 'bulbs', field: 'opacity', amp: 0.18, period: 2400 },
    // The claw waits, going a little to and fro on its rail.
    ...['trolley', ...CLAW].map((layer): IdleStep => ({ layer, field: 'x', amp: 7, period: 5200 })),
];

const afterglow: IdleStep[] = [
    { layer: 'lit', field: 'opacity', amp: 0.3, period: 2400 },
    { layer: 'won', field: 'turn', amp: 1.4, period: 3600 },
    { layer: 'won', field: 'sy', amp: 0.01, period: 2600 },
];

export const claw: WrapperDef = {
    id: 'claw',
    name: { vi: 'Máy gắp thú', en: 'Claw machine' },
    ambient: ['#5B4A9C', '#FF6B5E', '#FFC46B'],
    blurb: {
        vi: 'Máy gắp thú sáng đèn trong ngõ đêm. Càng hạ xuống, gắp lên một trong mười hai con thú bông.',
        en: 'A claw machine lit up in an alley at night. The claw drops and comes up with a plush toy, one of twelve.',
    },
    // The alley's night for the panel, the bulbs' yellow for the one loud colour.
    theme: { ground: '#14142E', surface: '#211F49', ink: '#FFEFD6', accent: '#FFC46B', onAccent: '#14142E', material: 'glass', corner: 'round', face: 'grotesk', voice: 'chime' },
    focus: [0.5, 0.56],
    size: [360, 450],
    backdrop: '#14142E',
    layers: [
        { id: 'alley', art: 'alley.svg', box: [-6, -6, 372, 462] },
        { id: 'trolley', art: 'trolley.svg', box: [160, 104, 40, 18] },
        { id: 'hub', art: 'hub.svg', box: HUB_BOX, origin: hubOf(HUB_BOX) },
        toy('held', 180, 159, 0.52, HUB, { opacity: 0, x: OVER, y: 104 }),
        { id: 'finger-l', art: 'finger-l.svg', box: FINGER_L, origin: hubOf(FINGER_L), start: { turn: REST } },
        { id: 'finger-r', art: 'finger-r.svg', box: FINGER_R, origin: hubOf(FINGER_R), start: { turn: -REST } },
        { id: 'heap', art: 'heap.svg', box: [104, 218, 184, 84] },
        { id: 'chute', art: 'chute.svg', box: [70, 244, 70, 60] },
        { id: 'face', art: 'face.svg', box: [34, 34, 292, 382] },
        { id: 'bulbs', art: 'bulbs.svg', box: [60, 100, 240, 204], start: { opacity: 0.82 } },
        { id: 'door', art: 'door.svg', box: [70, 354, 84, 42], origin: [0.5, 0] },
        // A small picture of one colour, drawn over the whole canvas.
        { id: 'dusk', art: 'dusk.svg', box: [135, 180, 90, 90], start: { opacity: 0, sx: 4, sy: 4 } },
        { id: 'lit', art: 'bulbs.svg', box: [60, 100, 240, 204], start: { opacity: 0 } },
        { id: 'glow', art: 'glow.svg', box: [28, 128, 304, 312], start: { opacity: 0, sx: 0.4, sy: 0.4 } },
        // It stands on its feet, and turns and lands about them.
        toy('won', 180, 196, 1.5, [180, 424], { opacity: 0, x: -68, y: -34, sx: 0.16, sy: 0.16, turn: -24 }),
        { id: 'scrap-a', art: 'scrap-a.svg', box: [175, 266, 10, 6] },
        { id: 'scrap-b', art: 'scrap-b.svg', box: [175, 266, 10, 6] },
        { id: 'scrap-c', art: 'scrap-c.svg', box: [176, 265, 8, 8] },
        { id: 'scrap-d', art: 'scrap-d.svg', box: [175, 266, 10, 6] },
        { id: 'scrap-e', art: 'scrap-e.svg', box: [176, 265, 8, 8] },
    ],
    idle,
    afterglow,
    open,
    revealAt: 3500,
    // A little fairground turn while the claw is at work, a held breath over the chute, and the prize.
    sound: {
        v: 1,
        inst: 'tine',
        tonic: 72,
        score: scaled(0.6, together(
            tune(150, 'G4/8 C5/8 | E5/8 C5/8 G5/8 E5/8 C5/8 E5/8 F5/8 D5/8 | A5/8 F5/8 D5/8 F5/8 E5/4 -/8 G5/16 G5/16 | C6/8! E5/8 G5/8 C6/2!', { start: 100, beats: 4 }),
            tune(150, '-/4 | C4/4 G3/4 C4/4 G3/4 | D4/4 A3/4 G3/4 -/4 | [C3 G3]/2', { start: 100, inst: 'wood', gain: 0.4 }),
        )),
    },
};
