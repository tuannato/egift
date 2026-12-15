import type { IdleStep, Step, WrapperDef } from '../stage/format';
import { scaled, together, tune } from './tune';

/**
 * Bauhaus — a Swiss / Bauhaus geometric print pulled
 * on a risograph: flat circles, triangles, a quarter-disc and one long
 * diagonal in brand blues, magenta and black on off-white, each ink grainy and
 * a little off register. Closed: the shapes stand apart, pushed to the edges,
 * the eCash mark small and whole in the empty middle. Opening: each shape
 * snaps into a tight composition in one quick move, the magenta circle locks
 * in behind the centre, and the mark scales up on its off-white disc.
 *
 * Canvas 360x450. Art generated in canvas coordinates
 * (scripts/art/bauhaus.gen.mjs); the boxes below are copied from its output.
 */

const SNAP = 300;
/** How hard the tune is played, levelled against the shelf (between crane and compass). */
const K = 0.9;
const open: Step[] = [
    { kind: 'move', layer: 'sun', at: 0, dur: SNAP, ease: 'back', to: { x: 0, y: 0 } },
    { kind: 'move', layer: 'spire', at: 120, dur: SNAP, ease: 'back', to: { x: 0, y: 0 } },
    { kind: 'move', layer: 'wedge', at: 240, dur: SNAP, ease: 'back', to: { x: 0, y: 0, turn: 0 } },
    { kind: 'move', layer: 'quarter', at: 360, dur: SNAP, ease: 'back', to: { x: 0, y: 0, turn: 0 } },
    { kind: 'move', layer: 'rule', at: 480, dur: SNAP, ease: 'back', to: { x: 0, y: 0, turn: 0 } },
    { kind: 'move', layer: 'bits', at: 600, dur: SNAP, ease: 'back', to: { x: 0, y: 0 } },
    { kind: 'move', layer: 'halo', at: 640, dur: 260, ease: 'out', to: { sx: 1.25, sy: 1.25, opacity: 0 } },
    // The magenta circle locks in behind the centre; the off-white disc opens with it.
    { kind: 'move', layer: 'ring', at: 760, dur: 380, ease: 'back', to: { x: 0, y: 0, sx: 1, sy: 1 } },
    { kind: 'move', layer: 'disc', at: 900, dur: 320, ease: 'out', to: { sx: 1, sy: 1 } },
    { kind: 'shake', layer: 'quarter', at: 1140, dur: 200, amp: 2, times: 2 },
    // Payoff: the mark scales up onto the disc.
    { kind: 'move', layer: 'mark', at: 1150, dur: 560, ease: 'back', to: { sx: 1, sy: 1 } },
];

export const bauhaus: WrapperDef = {
    id: 'bauhaus',
    name: { vi: 'Bauhaus', en: 'Bauhaus' },
    ambient: ['#E5307E', '#0074C2', '#F2EDE3'],
    blurb: {
        vi: 'Bản in riso kiểu Bauhaus. Hình tròn, tam giác, đường chéo đứng rời rồi khớp lại trong tích tắc, nâng dấu hiệu lên đĩa trắng.',
        en: 'A Bauhaus riso print. Circles, triangles and one diagonal stand apart, then snap together and lift the mark onto a white disc.',
    },
    theme: { ground: '#1C1C22', surface: '#F2EDE3', ink: '#1C1C22', accent: '#273498', onAccent: '#F2EDE3', material: 'plate', corner: 'soft', face: 'poster', voice: 'pulse' },
    focus: [0.5, 0.48],
    size: [360, 450],
    backdrop: '#F2EDE3',
    layers: [
        { id: 'paper', art: 'paper.svg', box: [0, 0, 360, 450] },
        { id: 'fill', art: 'fill.svg', box: [168, 0, 98, 50], depth: 0.1 },
        { id: 'sun', art: 'sun.svg', box: [-56, -28, 246, 244], start: { x: -34, y: -26 }, depth: 0.15 },
        { id: 'spire', art: 'spire.svg', box: [279, -8, 89, 248], start: { x: 40, y: -60 }, depth: 0.2 },
        { id: 'wedge', art: 'wedge.svg', box: [-8, 231, 192, 227], start: { x: -36, y: 30, turn: -8 }, depth: 0.25 },
        { id: 'rule', art: 'rule.svg', box: [20, 25, 332, 427], start: { x: 96, y: 24, turn: 8 }, depth: 0.3 },
        { id: 'ring', art: 'ring.svg', box: [116, 54, 231, 230], start: { x: 66, y: -96, sx: 0.42, sy: 0.42 }, depth: 0.35 },
        { id: 'quarter', art: 'quarter.svg', box: [184, 275, 182, 181], origin: [1, 1], start: { x: 46, y: 40, turn: 10 }, depth: 0.45 },
        { id: 'bits', art: 'bits.svg', box: [24, 192, 326, 260], start: { y: 30 }, depth: 0.55 },
        { id: 'disc', art: 'disc.svg', box: [83, 123, 189, 189], start: { sx: 0.86, sy: 0.86 }, depth: 0.5 },
        { id: 'halo', art: 'halo.svg', box: [92, 117, 186, 186], start: { sx: 0.86, sy: 0.86 }, depth: 0.5 },
        { id: 'mark', art: 'mark.svg', box: [124, 152.28, 112, 125.44], start: { sx: 0.78, sy: 0.78 }, depth: 0.5 },
    ],
    // Before the tap: only the black quarter-disc rocks, a hair, on its corner.
    idle: [{ layer: 'quarter', field: 'turn', amp: 1.2, period: 6400 }] satisfies IdleStep[],
    afterglow: [
        // One quarter-disc rocks slowly on its corner; the disc and the mark breathe together, never apart.
        { layer: 'quarter', field: 'turn', amp: 1.5, period: 5200 },
        { layer: 'disc', field: 'y', amp: 1.5, period: 4800 },
        { layer: 'mark', field: 'y', amp: 1.5, period: 4800 },
    ] satisfies IdleStep[],
    open,
    revealAt: 1500,
    sound: {
        v: 1,
        inst: 'wood',
        tonic: 60,
        // Six quick knocks, one for each shape snapping in (every 120 ms), a fifth as the disc opens,
        // and the high home note as the mark lands; a low open fifth under the payoff.
        score: scaled(K, together(
            tune(250, 'C5/8 E5/8 G5/8 C5/8 E5/8 G5/8 | -/4 G5/8 -/8 C6/2!'),
            tune(250, 'C3/2. | -/2 [C3 G3]/2', { inst: 'pad', gain: 0.3 }),
        )),
    },
};
