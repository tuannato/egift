import type { IdleStep, LayerDef, Step } from '../stage/format';
import { together, tune } from '../wrappers/tune';
import type { BeatDef, StoryDef } from './format';

/**
 * The eCash story: what eCash is, in five beats, drawn in the same two-ink print as the wrapper `ecash` (ivory paper,
 * eCash blue and cyan a little off register, a deep third tone where they overprint, one warm ink) and on the same
 * network. The warm ink is what holds value all story long: a wallet's clasp in warm ink holds eCash.
 *
 * 1. The mark comes up on its paper disc in the lattice's clearing; five small plain discs in the warm ink slide out
 *    from under it onto the lattice's nodes: eCash, and its unit.
 * 2. Your wallet, close and cropped by the frame: the flap folds up over its hinge, flat, and the key rises out of the
 *    pocket; the key's copy, printed as dots alone, goes into an envelope, which is closed and sealed.
 * 3. Your wallet in one corner, another in the far one, the lattice between: the warm point runs one straight line
 *    from the one clasp to the other, through the empty clearing; a very small disc leaves it for a lattice node.
 * 4. The line is printed with both plates, the lattice takes ink in three waves, one thin ring spreads once round the
 *    wallet that received.
 * 5. The mark comes back on its paper disc in the inked lattice, with both wallets in their corners, each clasp warm:
 *    each wallet holds its own.
 *
 * Each beat's last frame says both its captions on its own: the still version shows only it.
 *
 * One instrument for the whole story, in the wrapper's key, slow, single notes and open fifths: one short figure per
 * caption. Art: scripts/art/story-ecash.gen.mjs writes public/stories/ecash/; the boxes below are copied from its
 * output.
 */

/** The canvas's centre, where the mark stands. */
const CX = 180, CY = 215;
/** The story's pace: about 76 quarter notes a minute. */
const BPM = 76;

const PAPER = '#F5F0E4';

/** The network, as the wrapper prints it: paper, the lattice, the front plane's struts. */
const paper: LayerDef = { id: 'paper', art: 'paper.svg', box: [0, 0, 360, 450] };
const mid: LayerDef = { id: 'mid', art: 'mid.svg', box: [0, 0, 360, 450] };
const front: LayerDef = { id: 'front', art: 'front.svg', box: [0, 0, 360, 450] };
/** The ink the lattice takes in three passes, from the clearing outwards. */
const lit = (start: boolean): LayerDef[] => [
    { id: 'lit1', art: 'lit1.svg', box: [26, 60, 305, 234], ...(start ? {} : { start: { opacity: 0 } }) },
    { id: 'lit2', art: 'lit2.svg', box: [0, 0, 360, 450], ...(start ? {} : { start: { opacity: 0 } }) },
    { id: 'lit3', art: 'lit3.svg', box: [0, 0, 265, 450], ...(start ? {} : { start: { opacity: 0 } }) },
];
/** The mark on its paper disc and its halftone halo: comes up evenly, never stretched. */
const hero: LayerDef[] = [
    { id: 'halo', art: 'halo.svg', box: [38, 73, 284, 284], start: { sx: 0.88, sy: 0.88, opacity: 0 } },
];
const disc: LayerDef = { id: 'disc', art: 'disc.svg', box: [92, 127, 176, 176], start: { sx: 0.7, sy: 0.7, opacity: 0 } };
const mark: LayerDef = { id: 'mark', art: 'mark.svg', box: [126, 154.52, 108, 120.96], start: { sx: 0.7, sy: 0.7, opacity: 0 } };
const heroUp = (at: number): Step[] => [
    // The paper disc is opaque at once, so nothing under it shows through the mark as it comes up.
    { kind: 'move', layer: 'disc', at, dur: 200, to: { opacity: 1 } },
    { kind: 'move', layer: 'disc', at, dur: 700, ease: 'out', to: { sx: 1, sy: 1 } },
    { kind: 'move', layer: 'mark', at, dur: 900, ease: 'out', to: { sx: 1, sy: 1, opacity: 1 } },
    { kind: 'move', layer: 'halo', at: at + 400, dur: 900, ease: 'out', to: { sx: 1, sy: 1, opacity: 1 } },
];
/** Once up, the halo breathes a little. The mark stands still. */
const breath: IdleStep[] = [{ layer: 'halo', field: 'opacity', amp: 0.1, period: 5200 }];

/* ---- beat 1: eCash, and its unit ---- */

/** Where each small disc rests, on a lattice node round the clearing (the generator's output). */
const UNITS = [
    { box: [31, 163, 27, 26], at: [43.1, 174.6] },
    { box: [138, 68, 27, 27], at: [149.5, 80.5] },
    { box: [268, 102, 27, 27], at: [279.6, 114.4] },
    { box: [295, 282, 27, 26], at: [306.5, 294.1] },
    { box: [91, 325, 27, 27], at: [103.1, 337.2] },
] as const;
/** The order they come out in: not round the circle. */
const UNIT_ORDER = [2, 0, 4, 1, 3];

const beat1: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        mid,
        front,
        ...hero,
        // Under the disc, so each comes out from under it.
        ...UNITS.map((u, i): LayerDef => ({ id: `unit${i + 1}`, art: `unit${i + 1}.svg`, box: u.box, start: { x: CX - u.at[0], y: CY - u.at[1], opacity: 0 } })),
        disc,
        mark,
    ],
    open: [
        ...heroUp(0),
        ...UNIT_ORDER.flatMap((u, k): Step[] => [
            { kind: 'move', layer: `unit${u + 1}`, at: 1200 + k * 170, dur: 60, to: { opacity: 1 } },
            { kind: 'move', layer: `unit${u + 1}`, at: 1200 + k * 170, dur: 900, ease: 'out', to: { x: 0, y: 0 } },
        ]),
    ],
    afterglow: breath,
    figures: [
        // Two rising notes, then an open fifth held as the mark stands.
        tune(BPM, 'G4/8 C5/8 [C5 G5]/2.', { gain: 0.45 }),
        // One soft note, higher.
        tune(BPM, 'C6/2', { gain: 0.3 }),
    ],
};

/* ---- beat 2: your wallet holds your key; its copy is sealed away ---- */

/** The key's box; its copy is printed in the same box. */
const KEY: LayerDef['box'] = [22, 288, 190, 52];
/** Where the copy of the key goes: into the envelope's mouth, at half its size. */
const INTO = { x: 159, y: -184, s: 0.5 };

const beat2: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        { ...mid, start: { opacity: 0.3 } },
        { id: 'wback', art: 'wback.svg', box: [0, 288, 220, 162] },
        { id: 'key', art: 'key.svg', box: KEY, start: { y: 58 } },
        { id: 'wpocket', art: 'wpocket.svg', box: [0, 333, 220, 117] },
        // Its box's top edge is the hinge: it folds up over it, flat, and shows its inside.
        { id: 'wflap', art: 'wflap.svg', box: [-36, 290, 286, 70], origin: [0.5, 0] },
        { id: 'envback', art: 'envback.svg', box: [208, 94, 136, 92] },
        { id: 'ghost', art: 'ghost.svg', box: KEY, start: { opacity: 0 } },
        { id: 'envfront', art: 'envfront.svg', box: [212, 98, 131, 86] },
        // Drawn closed; it starts turned up through its top edge, where it is hinged.
        { id: 'envflap', art: 'envflap.svg', box: [212, 99, 128, 54], origin: [0.5, 1 / 54], start: { sy: -1 } },
        { id: 'seal', art: 'seal.svg', box: [264, 134, 24, 25], start: { sx: 0, sy: 0 } },
    ],
    open: [
        // The flap folds up over its hinge.
        { kind: 'move', layer: 'wflap', at: 300, dur: 700, ease: 'inout', to: { sy: -1 } },
        // The key rises out of the pocket.
        { kind: 'move', layer: 'key', at: 900, dur: 900, ease: 'out', to: { y: 0 } },
        // Its copy lifts off, clear of the flap, and goes into the envelope.
        { kind: 'move', layer: 'ghost', at: 2000, dur: 120, to: { opacity: 1 } },
        { kind: 'move', layer: 'ghost', at: 2000, dur: 450, ease: 'out', to: { x: 8, y: -112 } },
        { kind: 'move', layer: 'ghost', at: 2500, dur: 900, ease: 'inout', to: { x: INTO.x, y: INTO.y, sx: INTO.s, sy: INTO.s } },
        // The envelope is closed and sealed.
        { kind: 'move', layer: 'envflap', at: 3400, dur: 500, ease: 'inout', to: { sy: 1 } },
        { kind: 'move', layer: 'seal', at: 3900, dur: 400, ease: 'back', to: { sx: 1, sy: 1 } },
    ],
    figures: [
        // A low, warm note as the flap folds up; two notes that settle.
        tune(BPM, '-/8 C4/4. G4/8 E4/4.', { gain: 0.5 }),
        // The same two a step lower, left unresolved.
        tune(BPM, 'F4/8 D4/4.', { gain: 0.42 }),
    ],
};

/* ---- beats 3 to 5: from one wallet to another ---- */

const walletA: LayerDef = { id: 'walleta', art: 'walleta.svg', box: [34, 317, 107, 70] };
const walletB: LayerDef = { id: 'walletb', art: 'walletb.svg', box: [232, 57, 107, 70] };
/** The warm clasps: which wallet holds the eCash. */
const claspA: LayerDef = { id: 'claspa', art: 'claspa.svg', box: [121, 332, 12, 12] };
const claspB: LayerDef = { id: 'claspb', art: 'claspb.svg', box: [319, 72, 12, 12] };
/** The straight line from clasp to clasp, and the same line printed. Its box starts where it starts: at the first clasp. */
const TRAIL: LayerDef['box'] = [125, 75, 203, 265];
const trailOrigin: LayerDef['origin'] = [2.2 / 203, 262.6 / 265];
/** The way from the one clasp to the other. */
const RUN = { x: 198, y: -260 };
/** Where the fee leaves the point (at 45 % of the way, in the clearing) and the node at the clearing's rim it settles on. */
const FEE = { box: [267, 252, 15, 15], from: { x: 216.3 - 274.9, y: 220.6 - 259 } } as const;
const fee: LayerDef = { id: 'fee', art: 'fee.svg', box: FEE.box };
const printed: LayerDef = { id: 'printed', art: 'printed.svg', box: [125, 75, 205, 267] };

const RUN_AT = 700, RUN_MS = 2000;
/** When the point is 45 % of the way along: the run eases in and out (`inout`, 4t³ in its first half). */
const SPLIT_AT = RUN_AT + Math.round(RUN_MS * Math.cbrt(0.45 / 4));

const beat3: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        mid,
        front,
        // Under the wallets: the line comes out from under the one and goes in under the other.
        { id: 'trail', art: 'trail.svg', box: TRAIL, origin: trailOrigin, start: { sx: 0, sy: 0 } },
        { ...fee, start: { x: FEE.from.x, y: FEE.from.y, opacity: 0 } },
        walletA,
        walletB,
        claspA,
        { ...claspB, start: { opacity: 0 } },
        { id: 'mover', art: 'mover.svg', box: [118, 328, 19, 19], start: { sx: 0.45, sy: 0.45, opacity: 0 } },
    ],
    open: [
        // The warm clasp of your wallet becomes the point, which leaves it.
        { kind: 'move', layer: 'mover', at: 400, dur: 80, to: { opacity: 1 } },
        { kind: 'move', layer: 'mover', at: 400, dur: 300, ease: 'out', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'claspa', at: 450, dur: 250, ease: 'out', to: { opacity: 0 } },
        // One straight line, clasp to clasp; the trail grows with it.
        { kind: 'move', layer: 'mover', at: RUN_AT, dur: RUN_MS, ease: 'inout', to: { x: RUN.x, y: RUN.y } },
        { kind: 'move', layer: 'trail', at: RUN_AT, dur: RUN_MS, ease: 'inout', to: { sx: 1, sy: 1 } },
        // The fee: a very small disc leaves it and settles on a lattice node.
        { kind: 'move', layer: 'fee', at: SPLIT_AT, dur: 60, to: { opacity: 1 } },
        { kind: 'move', layer: 'fee', at: SPLIT_AT, dur: 800, ease: 'out', to: { x: 0, y: 0 } },
        // It goes into the other wallet's clasp.
        { kind: 'move', layer: 'mover', at: RUN_AT + RUN_MS, dur: 250, ease: 'in', to: { sx: 0.45, sy: 0.45 } },
        { kind: 'move', layer: 'claspb', at: RUN_AT + RUN_MS + 100, dur: 200, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'mover', at: RUN_AT + RUN_MS + 180, dur: 100, to: { opacity: 0 } },
    ],
    figures: [
        // One note as it leaves; its fifth exactly as it arrives.
        together(tune(BPM, 'C5/2 ~/8', { start: RUN_AT, gain: 0.45 }), tune(BPM, 'G5/8', { start: RUN_AT + RUN_MS, gain: 0.45 })),
        // One bare low note.
        tune(BPM, 'C4/2.', { gain: 0.4 }),
    ],
};

const beat4: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        mid,
        ...lit(false),
        front,
        { id: 'trail', art: 'trail.svg', box: TRAIL },
        { ...printed, start: { opacity: 0 } },
        fee,
        { id: 'echo', art: 'echo.svg', box: [233, 45, 94, 94], start: { sx: 0.75, sy: 0.75, opacity: 0 } },
        walletA,
        walletB,
        claspB,
    ],
    open: [
        // The line is printed: once settled, it is in the ink.
        { kind: 'move', layer: 'printed', at: 200, dur: 600, ease: 'inout', to: { opacity: 1 } },
        { kind: 'move', layer: 'trail', at: 500, dur: 400, ease: 'out', to: { opacity: 0 } },
        // One thin ring, once, round the wallet that received.
        { kind: 'move', layer: 'echo', at: 300, dur: 80, to: { opacity: 0.75 } },
        { kind: 'move', layer: 'echo', at: 300, dur: 1000, ease: 'out', to: { sx: 1.35, sy: 1.35 } },
        { kind: 'move', layer: 'echo', at: 380, dur: 920, ease: 'inout', to: { opacity: 0 } },
        // The lattice takes ink in three waves, from near to far.
        { kind: 'move', layer: 'lit1', at: 450, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'lit2', at: 800, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'lit3', at: 1150, dur: 500, ease: 'out', to: { opacity: 1 } },
    ],
    figures: [
        // Three notes widening with the three waves, then the home note held with the ring.
        together(
            tune(BPM, 'E5/8', { start: 450, gain: 0.4 }),
            tune(BPM, 'G5/8', { start: 800, gain: 0.4 }),
            tune(BPM, 'C6/8', { start: 1150, gain: 0.36 }),
            tune(BPM, 'C5/2', { start: 1500, gain: 0.45 }),
        ),
        // The home note, low and short.
        tune(BPM, 'C4/4', { gain: 0.42 }),
    ],
};

/* ---- beat 5: yours, held by you ---- */

const beat5: BeatDef = {
    backdrop: PAPER,
    // Both clasps warm: each wallet holds its own. The printed line runs on under the disc.
    layers: [paper, mid, ...lit(true), front, printed, ...hero, fee, walletA, walletB, claspA, claspB, disc, mark],
    open: heroUp(0),
    afterglow: breath,
    figures: [
        // The opening's reveal, slower: the home note, the third, the fifth and the home note above, each held on, left
        // to ring into the end card.
        together(
            tune(BPM, 'C5/1 ~/8.', { gain: 0.36 }),
            tune(BPM, 'E5/1 ~/4', { start: 790, gain: 0.34 }),
            tune(BPM, 'G5/1 ~/8', { start: 1580, gain: 0.34 }),
            tune(BPM, 'C6/1', { start: 2370, gain: 0.3 }),
        ),
    ],
};

export const story: StoryDef = {
    id: 'ecash',
    size: [360, 450],
    sound: { inst: 'glassy', tonic: 72 },
    beats: [beat1, beat2, beat3, beat4, beat5],
    link: 'ecash',
    fixed: ['eCash', 'XEC'],
};
