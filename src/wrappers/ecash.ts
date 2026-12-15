import type { IdleStep, Step, WrapperDef } from '../stage/format';
import { scaled, together, tune } from './tune';

/**
 * eCash — a two-ink print of a network, pulled a little off register: halftone-dot
 * fields behind, a turned triangular lattice across the middle, a few heavy struts
 * and nodes cropped by the frame in front; eCash blue and cyan on ivory paper, a
 * deep third tone where the two inks overprint, and one warm ink.
 * Closed: a navy disc carries the official eCash mark in white; a warm point waits
 * on a patch of clear paper in the top right dot field. Opening: the point runs one straight line to the
 * centre and its track fades; as the disc takes the point in, it turns into clear paper carrying the mark in
 * its official blue gradient, at the size it has closed and one plate at a time: the blue plate lifts and
 * leaves cyan, the white mark gives way to the gradient mark (at one size, so the mark is never stretched),
 * then the cyan lifts; then one thin warm ring leaves the paper disc's edge, spreads once under the
 * lattice and is gone before it reaches the frame; a halftone halo comes up round the mark, and under it the
 * paper disc and the mark grow evenly to their open size; the lattice's facets take ink in three passes from
 * the centre outwards. A small warm node stays on the point's line.
 *
 * Canvas 360x450. Art generated in canvas coordinates
 * (scripts/art/ecash.gen.mjs); the boxes below are copied from its output.
 */

/** The white mark is 86 wide and the gradient mark 108: the gradient mark comes in at the white mark's size. */
const DOWN = 86 / 108;
/**
 * The paper disc (88 open) comes in a little wider than the navy disc (70, its cyan rim to 72.6), so it covers every
 * edge under it, and still well inside the lattice's nearest lines (80).
 */
const PAPER = 73 / 88;
/** How hard the tune is played, levelled against the shelf. */
const K = 1.35;
const open: Step[] = [
    // The point runs its straight line; the track grows from where it waited, at the same pace.
    { kind: 'move', layer: 'point', at: 0, dur: 700, ease: 'inout', to: { x: -120, y: 147 } },
    { kind: 'move', layer: 'bed', at: 0, dur: 240, ease: 'out', to: { opacity: 0 } },
    { kind: 'move', layer: 'track', at: 0, dur: 700, ease: 'inout', to: { sx: 1, sy: 1 } },
    // Over the disc the point shrinks and fades, so it is gone before it would lie on the mark.
    { kind: 'move', layer: 'point', at: 330, dur: 130, ease: 'in', to: { sx: 0.4, sy: 0.4, opacity: 0 } },
    // As the disc takes the point in, it turns to paper at the size it has closed, one plate at a time, so it never
    // passes through a grey: the blue plate lifts and leaves a cyan disc (the white mark stays on it); on the cyan the
    // white mark gives way to the gradient mark, at one size; then the cyan lifts too and leaves clear paper under it.
    // The paper comes up at an even pace, not slowly at first: the gradient mark's lower part is the cyan's own
    // colour, and it needs the paper under it soon to be seen.
    { kind: 'move', layer: 'cyan', at: 520, dur: 130, ease: 'inout', to: { opacity: 1 } },
    { kind: 'move', layer: 'white', at: 620, dur: 140, ease: 'inout', to: { opacity: 0 } },
    { kind: 'move', layer: 'mark', at: 620, dur: 140, ease: 'inout', to: { opacity: 1 } },
    { kind: 'move', layer: 'navy', at: 650, dur: 130, ease: 'linear', to: { opacity: 0 } },
    { kind: 'move', layer: 'disc', at: 660, dur: 140, ease: 'linear', to: { opacity: 1 } },
    { kind: 'move', layer: 'cyan', at: 800, dur: 30, ease: 'linear', to: { opacity: 0 } },
    // The track is gone before the ring shows.
    { kind: 'move', layer: 'track', at: 560, dur: 200, ease: 'out', to: { opacity: 0 } },
    // One ring, once, when the disc is already clear paper: it leaves the disc's edge, fades as it grows, ends well
    // inside the frame and is gone before the halo comes up.
    { kind: 'move', layer: 'ring', at: 800, dur: 80, ease: 'linear', to: { opacity: 0.75 } },
    { kind: 'move', layer: 'ring', at: 800, dur: 300, ease: 'out', to: { sx: 1.24, sy: 1.24 } },
    { kind: 'move', layer: 'ring', at: 860, dur: 220, ease: 'inout', to: { opacity: 0 } },
    // Only once the halo is half up do the paper disc and the mark grow to their open size together: the disc's edge
    // reaches the lattice's nearest lines under the halo's dots, so no line is ever seen cut short.
    { kind: 'move', layer: 'disc', at: 1170, dur: 540, ease: 'out', to: { sx: 1, sy: 1 } },
    { kind: 'move', layer: 'mark', at: 1170, dur: 540, ease: 'out', to: { sx: 1, sy: 1 } },
    // The halo, then the ink in three passes; the small warm node settles on the point's line.
    { kind: 'move', layer: 'halo', at: 1080, dur: 520, ease: 'out', to: { sx: 1, sy: 1, opacity: 1 } },
    { kind: 'move', layer: 'lit1', at: 1400, dur: 450, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: 'rest', at: 1450, dur: 360, ease: 'back', to: { sx: 1, sy: 1, opacity: 1 } },
    { kind: 'move', layer: 'lit2', at: 1750, dur: 450, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: 'lit3', at: 2100, dur: 500, ease: 'out', to: { opacity: 1 } },
];

export const ecash: WrapperDef = {
    id: 'ecash',
    name: { vi: 'eCash', en: 'eCash' },
    ambient: ['#273498', '#00ABE7', '#F5F0E4'],
    blurb: {
        vi: 'Bản in hai màu mực của một tấm lưới. Một điểm sáng chạy thẳng vào giữa, chiếc đĩa mở thành biểu tượng eCash, rồi mực lan dần khắp lưới.',
        en: 'A two-ink print of a network. One bright point runs to the centre, the disc opens into the eCash mark, and ink spreads through the mesh.',
    },
    // A dark capsule on purpose: the picture is ivory, and a capsule of the paper's own colour would stand on it by its outline alone.
    theme: { ground: '#0B1030', surface: '#141B4D', ink: '#F5F0E4', accent: '#00ABE7', onAccent: '#0B1030', material: 'lacquer', corner: 'soft', face: 'grotesk', voice: 'glass' },
    focus: [0.5, 0.478],
    size: [360, 450],
    backdrop: '#F5F0E4',
    layers: [
        { id: 'paper', art: 'paper.svg', box: [0, 0, 360, 450] },
        { id: 'ring', art: 'ring.svg', box: [79, 114, 202, 202], start: { sx: 0.73, sy: 0.73, opacity: 0 }, depth: 0.15 },
        { id: 'mid', art: 'mid.svg', box: [0, 0, 360, 450], depth: 0.2 },
        { id: 'lit1', art: 'lit1.svg', box: [26, 60, 305, 234], start: { opacity: 0 }, depth: 0.2 },
        { id: 'lit2', art: 'lit2.svg', box: [0, 0, 360, 450], start: { opacity: 0 }, depth: 0.2 },
        { id: 'lit3', art: 'lit3.svg', box: [0, 0, 265, 450], start: { opacity: 0 }, depth: 0.2 },
        { id: 'front', art: 'front.svg', box: [0, 0, 360, 450], depth: 0.5 },
        { id: 'halo', art: 'halo.svg', box: [38, 73, 284, 284], start: { sx: 0.88, sy: 0.88, opacity: 0 }, depth: 0.3 },
        { id: 'bed', art: 'bed.svg', box: [284, 52, 32, 32], depth: 0.3 },
        { id: 'track', art: 'track.svg', box: [180, 68, 120, 147], origin: [1, 0], start: { sx: 0, sy: 0 }, depth: 0.3 },
        { id: 'rest', art: 'rest.svg', box: [254, 102.1, 20, 20], start: { sx: 0.4, sy: 0.4, opacity: 0 }, depth: 0.3 },
        { id: 'navy', art: 'navy.svg', box: [109, 144, 145, 144], depth: 0.3 },
        { id: 'cyan', art: 'cyan.svg', box: [109, 144, 142, 142], start: { opacity: 0 }, depth: 0.3 },
        { id: 'white', art: 'white.svg', box: [137, 166.84, 86, 96.32], depth: 0.3 },
        { id: 'disc', art: 'disc.svg', box: [92, 127, 176, 176], start: { sx: PAPER, sy: PAPER, opacity: 0 }, depth: 0.3 },
        { id: 'mark', art: 'mark.svg', box: [126, 154.52, 108, 120.96], start: { sx: DOWN, sy: DOWN, opacity: 0 }, depth: 0.3 },
        { id: 'point', art: 'point.svg', box: [289, 57, 22, 22], depth: 0.3 },
    ],
    // Before the tap: the point breathes, evenly.
    idle: [
        { layer: 'point', field: 'sx', amp: 0.09, period: 2600 },
        { layer: 'point', field: 'sy', amp: 0.09, period: 2600 },
    ] satisfies IdleStep[],
    // After: the halo breathes a little and the small warm node with it. The mark stands still.
    afterglow: [
        { layer: 'halo', field: 'opacity', amp: 0.1, period: 5200 },
        { layer: 'rest', field: 'sx', amp: 0.08, period: 3400 },
        { layer: 'rest', field: 'sy', amp: 0.08, period: 3400 },
    ] satisfies IdleStep[],
    open,
    revealAt: 1400,
    sound: {
        v: 1,
        inst: 'glassy',
        tonic: 72,
        // One note as the point leaves, the fifth as the disc turns to paper; then a third, a fifth and the high
        // home note, one for each pass of ink, the last left to ring. A low home note under it, opening to a fifth
        // at the reveal.
        score: scaled(K, together(
            tune(171.43, 'C5/4. G5/4. | -/4 E5/4? G5/4? C6/4 | ~/2'),
            tune(171.43, 'C3/1 | [C3 G3]/1', { inst: 'pad', gain: 0.3 }),
        )),
    },
};
