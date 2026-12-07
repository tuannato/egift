import type { IdleStep, LayerDef, Step, WrapperDef } from '../stage/format';
import { scaled, together, tune } from './tune';

/**
 * Plushies: a claw over a heap of plush toys, seen from so close that they fill the picture, all of it cut from felt and
 * sewn. Opening: the claw plunges into the heap, the toys jostle, and it comes up with one of them; the heap sinks
 * back, a flower of felt opens behind the toy, and buttons and ends of thread fly. Which toy it is goes by the gift
 * (`picks.ts`): the same twelve as the claw machine's, all as likely.
 *
 * The stage only moves whole layers. The cable with its hub, the two fingers and the toy all turn about the hub, so the
 * same moves carry them together. The toy waits, unseen, behind the first row of the heap and before the second.
 *
 * Canvas 360x450. The art is generated (scripts/art/plushies.gen.mjs): each SVG's viewBox is its box, but for the toys.
 */
const TOYS = ['bear', 'rabbit', 'capy', 'fox', 'panda', 'cat', 'octopus', 'penguin', 'frog', 'elephant', 'owl', 'whale'].map(k => `toy-${k}.svg`);

/** The claw's hub, closed. */
const HUB = [180, 64] as const;
const hubOf = (box: readonly [number, number, number, number]): readonly [number, number] => [(HUB[0] - box[0]) / box[2], (HUB[1] - box[1]) / box[3]];
const HUB_BOX = [148, -210, 64, 346] as const;
const FINGER_R = [178, 52, 74, 140] as const;
const FINGER_L = [108, 52, 74, 140] as const;
/** A toy's picture is 208x224 of its own units, its top left at -104, -52; it hangs from a point a little under the hub. */
const SIZE = 1.24;
const TOY_BOX = [180 - 104 * SIZE, 88 - 52 * SIZE, 208 * SIZE, 224 * SIZE] as const;

/** How far the fingers stand open: waiting, wide, and closed on a toy. */
const REST = 14, WIDE = 24, SHUT = 2;
const DOWN = 154, UP = -6;
/** How far each row of the heap sinks when the toy has gone. */
const SINK = { 'heap-3': 92, 'heap-2': 74, 'heap-1': 46 } as const;

const CLAW = ['hub', 'finger-l', 'finger-r'] as const;
const all = (layers: readonly string[], at: number, dur: number, ease: 'in' | 'out' | 'inout', y: number): Step[] => layers.map(layer => ({ kind: 'move', layer, at, dur, ease, to: { y } }));
const grip = (at: number, dur: number, ease: 'in' | 'out' | 'inout', by: number): Step[] => [
    { kind: 'move', layer: 'finger-r', at, dur, ease, to: { turn: -by } },
    { kind: 'move', layer: 'finger-l', at, dur, ease, to: { turn: by } },
];

const open: Step[] = [
    // 1. A breath up, its fingers wide, and down into the heap.
    ...all(CLAW, 0, 380, 'out', -16),
    ...grip(120, 420, 'inout', WIDE),
    ...all(CLAW, 380, 640, 'in', DOWN),
    // 2. The heap jostles; the claw closes.
    { kind: 'shake', layer: 'heap-1', at: 960, dur: 760, amp: 5, times: 3 },
    { kind: 'shake', layer: 'heap-2', at: 1000, dur: 760, amp: 4, times: 3 },
    { kind: 'shake', layer: 'heap-3', at: 1060, dur: 700, amp: 2, times: 3 },
    ...grip(1060, 260, 'in', SHUT),
    { kind: 'move', layer: 'toy', at: 1000, dur: 20, to: { opacity: 1 } },
    { kind: 'move', layer: 'toy', at: 1020, dur: 400, ease: 'out', to: { y: DOWN } },
    // 3. Up it comes, and the heap sinks back.
    ...all([...CLAW, 'toy'], 1440, 820, 'inout', UP),
    { kind: 'move', layer: 'toy', at: 1440, dur: 820, ease: 'inout', to: { sx: 1, sy: 1 } },
    ...Object.entries(SINK).flatMap(([row, y]) => all([row], 1560, 820, 'inout', y)),
    // 4. A flower of felt opens behind it; buttons and thread fly in front.
    { kind: 'move', layer: 'flower', at: 1880, dur: 60, to: { opacity: 1 } },
    { kind: 'move', layer: 'flower', at: 1880, dur: 680, ease: 'back', to: { sx: 1, sy: 1, turn: 0 } },
    ...(['button-a', 'thread-a', 'button-b', 'thread-b', 'button-c'] as const).map((layer, i): Step => ({ kind: 'scatter', layer, at: 2180 + i * 25, dur: 2000, count: 8, spread: 200, fall: 140 })),
];

const swing = (amp: number, period: number): IdleStep[] => CLAW.map(layer => ({ layer, field: 'turn', amp, period }));
const idle: IdleStep[] = [...swing(2.2, 4200), ...CLAW.map((layer): IdleStep => ({ layer, field: 'y', amp: 4, period: 3400 }))];
const afterglow: IdleStep[] = [...swing(1.5, 4200), { layer: 'toy', field: 'turn', amp: 1.5, period: 4200 }, { layer: 'flower', field: 'turn', amp: 4, period: 9000 }];

const layers: LayerDef[] = [
    { id: 'booth', art: 'booth.svg', box: [-6, -6, 372, 462] },
    { id: 'flower', art: 'flower.svg', box: [20, 22, 320, 320], start: { opacity: 0, sx: 0.15, sy: 0.15, turn: -40 } },
    { id: 'heap-3', art: 'heap-3.svg', box: [-50, 124, 460, 236] },
    { id: 'heap-2', art: 'heap-2.svg', box: [-54, 206, 468, 200] },
    { id: 'hub', art: 'hub.svg', box: HUB_BOX, origin: hubOf(HUB_BOX) },
    { id: 'toy', art: TOYS[0]!, picks: TOYS, box: TOY_BOX, origin: hubOf(TOY_BOX), start: { opacity: 0, y: DOWN + 225, sx: 0.9, sy: 0.9 } },
    { id: 'finger-l', art: 'finger-l.svg', box: FINGER_L, origin: hubOf(FINGER_L), start: { turn: REST } },
    { id: 'finger-r', art: 'finger-r.svg', box: FINGER_R, origin: hubOf(FINGER_R), start: { turn: -REST } },
    { id: 'heap-1', art: 'heap-1.svg', box: [-60, 300, 480, 190] },
    { id: 'button-a', art: 'button-a.svg', box: [174, 172, 12, 12] },
    { id: 'button-b', art: 'button-b.svg', box: [174, 172, 12, 12] },
    { id: 'button-c', art: 'button-c.svg', box: [174, 172, 12, 12] },
    { id: 'thread-a', art: 'thread-a.svg', box: [171, 173, 18, 10] },
    { id: 'thread-b', art: 'thread-b.svg', box: [171, 173, 18, 10] },
];

export const plushies: WrapperDef = {
    id: 'plushies',
    name: { vi: 'Đống thú bông', en: 'Plush pile' },
    ambient: ['#1B6A6A', '#FF6B5E', '#FFC46B'],
    blurb: {
        vi: 'Cắt từ nỉ và khâu tay. Càng thọc vào đống thú bông, kéo lên một trong mười hai con, bông hoa nỉ nở phía sau.',
        en: 'Cut from felt and sewn by hand. The claw plunges into a heap of plush toys and lifts out one of twelve.',
    },
    // The flower's plum for the panel, the thread's cream for the words, the flower's yellow for the one loud colour.
    theme: { ground: '#0F2A2D', surface: '#3B2450', ink: '#FFEFD6', accent: '#FFC46B', onAccent: '#0F2A2D', material: 'glass', corner: 'round', face: 'grotesk', voice: 'chime' },
    focus: [0.5, 0.44],
    size: [360, 450],
    backdrop: '#12464A',
    layers,
    idle,
    afterglow,
    open,
    revealAt: 2350,
    // A small waltz on plucked strings.
    sound: {
        v: 1,
        inst: 'pluck',
        tonic: 67,
        score: scaled(0.6, together(
            tune(172, 'D5/4 | G5/4 B5/8 A5/8 G5/4 | C6/4 B5/8 A5/8 F#5/4 | G5/2.!', { beats: 3 }),
            tune(172, '-/4 | G3/4 [B3 D4]/4 [B3 D4]/4 | D3/4 [A3 C4]/4 [A3 C4]/4 | [G3 D4]/2.', { beats: 3, inst: 'wood', gain: 0.36 }),
        )),
    },
};
