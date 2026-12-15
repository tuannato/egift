import type { IdleStep, LayerDef, Step } from '../stage/format';
import { together, tune } from '../wrappers/tune';
import type { BeatDef, StoryDef } from './format';

/**
 * The eCash story: what eCash is, in five beats, drawn in the same two-ink print as the wrapper `ecash` (ivory paper,
 * eCash blue and cyan a little off register, a deep third tone where they overprint, one warm ink) and on the same
 * network. The warm ink is what holds value all story long: a wallet's snap in warm ink holds eCash. One wallet shape
 * all through: a snap wallet seen flat from the front, its flap hinged on top, the snap at the middle of its curved
 * edge.
 *
 * 1. The mark comes up on its paper disc in the lattice's clearing; three small plain discs in the warm ink slide out
 *    from under it onto the lattice's nodes: eCash, and its unit.
 * 2. Your wallet, large and cropped by the frame: the flap turns up about its hinge, flat, and shows its lining; the
 *    key rises out of the pocket; its copy, printed as dots alone, comes out from behind it and is tucked into the
 *    pocket beside it. Nothing leaves the wallet.
 * 3. Your wallet in one corner, another in the far one, the lattice between: the warm point leaves your wallet's snap
 *    and runs one straight line to the other's, through the empty clearing; a very small disc leaves it for a lattice
 *    node. Your snap is empty now, theirs warm.
 * 4. The network takes the payment in: the line is printed as a strut of the front plane, the lattice closes over the
 *    clearing along it and takes ink in three waves, the strut's two nodes close on it, and one warm ring spreads once
 *    round the wallet that received.
 * 5. The mark comes back on its paper disc in the inked lattice; your wallet from beat 2, closed, its snap warm, comes
 *    up into the lower right corner: yours, held by you.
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

type Box = LayerDef['box'];

/** The network, as the wrapper prints it: paper, the lattice, the front plane's struts. */
const paper: LayerDef = { id: 'paper', art: 'paper.svg', box: [0, 0, 360, 450] };
const mid: LayerDef = { id: 'mid', art: 'mid.svg', box: [0, 0, 360, 450] };
const front: LayerDef = { id: 'front', art: 'front.svg', box: [0, 0, 360, 450] };
/** The lattice over the clearing: along the line from wallet to wallet, and the rest. */
const fill1: LayerDef = { id: 'fill1', art: 'fill1.svg', box: [75, 99, 201, 236] };
const fill2: LayerDef = { id: 'fill2', art: 'fill2.svg', box: [63, 99, 247, 236] };
/** The ink the lattice takes in three passes, from the clearing outwards. */
const lit = (start: boolean): LayerDef[] => [
    { id: 'lit1', art: 'lit1.svg', box: [26, 60, 305, 234], ...(start ? {} : { start: { opacity: 0 } }) },
    { id: 'lit2', art: 'lit2.svg', box: [0, 0, 360, 450], ...(start ? {} : { start: { opacity: 0 } }) },
    { id: 'lit3', art: 'lit3.svg', box: [0, 0, 265, 450], ...(start ? {} : { start: { opacity: 0 } }) },
];
/** The mark on its paper disc and its halftone halo: comes up evenly, never stretched. */
const halo: LayerDef = { id: 'halo', art: 'halo.svg', box: [38, 73, 284, 284], start: { sx: 0.88, sy: 0.88, opacity: 0 } };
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
    { box: [142, 73, 15, 15], at: [149.5, 80.5] },
    { box: [294, 181, 15, 14], at: [301.4, 188] },
    { box: [64, 339, 15, 15], at: [71.4, 346.3] },
] as const;
/** The order they come out in: not round the circle. */
const UNIT_ORDER = [1, 2, 0];

const beat1: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        mid,
        front,
        halo,
        // Under the disc, so each comes out from under it.
        ...UNITS.map((u, i): LayerDef => ({ id: `unit${i + 1}`, art: `unit${i + 1}.svg`, box: u.box, start: { x: CX - u.at[0], y: CY - u.at[1], opacity: 0 } })),
        disc,
        mark,
    ],
    open: [
        ...heroUp(0),
        ...UNIT_ORDER.flatMap((u, k): Step[] => [
            { kind: 'move', layer: `unit${u + 1}`, at: 1200 + k * 220, dur: 60, to: { opacity: 1 } },
            { kind: 'move', layer: `unit${u + 1}`, at: 1200 + k * 220, dur: 900, ease: 'out', to: { x: 0, y: 0 } },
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

/* ---- beat 2: your wallet holds your key, and the key's copy stays in it ---- */

/** Your wallet, as beat 2 draws it: its centre and its hinge (the body's top edge). */
const WALLET = { cx: 180, cy: 352, hinge: 271 };
const LINING: Box = [30, 160, 304, 111];
const BACK: Box = [30, 271, 304, 171];
const POCKET: Box = [36, 340, 292, 96];
const FLAP: Box = [34, 271, 296, 110];
const CLASP: Box = [166, 347, 30, 30];
/** The key's box; its copy is drawn in the same box. */
const KEY: Box = [65, 266, 204, 49];
/** How far down the key starts, out of sight in the pocket. */
const KEY_DOWN = 76;
/** How far the flap turns up: it leans back past upright, so its lining shows foreshortened. */
const LEANS = 1;
/** Where the copy comes to rest beside the key: lower and to the right, its lower edge in the pocket. */
const COPY_AT = { x: 30, y: 32 };

const beat2: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        mid,
        // Behind your wallet, the network whole.
        fill1,
        fill2,
        front,
        // The flap's lining, drawn turned up above the hinge: it grows out of the hinge as the flap passes it.
        { id: 'wlining', art: 'wlining.svg', box: LINING, origin: [0.5, (WALLET.hinge - LINING[1]) / LINING[3]], start: { sy: 0 } },
        { id: 'wback', art: 'wback.svg', box: BACK },
        // Behind the key, so it comes out from behind it.
        { id: 'copy', art: 'copy.svg', box: KEY, start: { y: KEY_DOWN, opacity: 0 } },
        { id: 'key', art: 'key.svg', box: KEY, start: { y: KEY_DOWN } },
        { id: 'wpocket', art: 'wpocket.svg', box: POCKET },
        // Drawn closed; its box's top edge is the hinge, and it folds up over it.
        { id: 'wflap', art: 'wflap.svg', box: FLAP, origin: [0.5, (WALLET.hinge - FLAP[1]) / FLAP[3]] },
        { id: 'clasp', art: 'clasp.svg', box: CLASP },
    ],
    open: [
        // The flap folds up over its hinge, flat: its face goes, its lining comes.
        { kind: 'move', layer: 'wflap', at: 300, dur: 350, ease: 'in', to: { sy: 0 } },
        { kind: 'move', layer: 'wlining', at: 650, dur: 380, ease: 'out', to: { sy: LEANS } },
        // The key rises out of the pocket, its copy hidden behind it.
        { kind: 'move', layer: 'key', at: 950, dur: 900, ease: 'out', to: { y: 0 } },
        { kind: 'move', layer: 'copy', at: 950, dur: 900, ease: 'out', to: { y: 0 } },
        // The copy comes out from behind the key and is tucked into the pocket beside it.
        { kind: 'move', layer: 'copy', at: 1950, dur: 80, to: { opacity: 1 } },
        { kind: 'move', layer: 'copy', at: 2000, dur: 950, ease: 'inout', to: { x: COPY_AT.x, y: COPY_AT.y } },
    ],
    figures: [
        // A low, warm note as the flap folds up; two notes that settle.
        tune(BPM, '-/8 C4/4. G4/8 E4/4.', { gain: 0.5 }),
        // The same two a step lower, left unresolved.
        tune(BPM, 'F4/8 D4/4.', { gain: 0.42 }),
    ],
};

/* ---- beats 3 and 4: from your wallet to another ---- */

const walletA: LayerDef = { id: 'walleta', art: 'walleta.svg', box: [24, 317, 118, 72] };
const walletB: LayerDef = { id: 'walletb', art: 'walletb.svg', box: [222, 57, 118, 72] };
/** The warm snaps: which wallet holds the eCash. */
const claspA: LayerDef = { id: 'claspa', art: 'claspa.svg', box: [76, 349, 12, 12] };
const claspB: LayerDef = { id: 'claspb', art: 'claspb.svg', box: [274, 89, 12, 12] };
/** The straight line from snap to snap. Its box starts where it starts: at the first snap. */
const TRAIL: Box = [80, 93, 202, 265];
const trailOrigin: LayerDef['origin'] = [2 / 202, 262.3 / 265];
/** The way from the one snap to the other. */
const RUN = { x: 198, y: -260 };
/** Where the fee leaves the point (at 45 % of the way, in the clearing) and the node at the clearing's rim it settles on. */
const FEE = { box: [220, 309, 11, 11], from: { x: 171.1 - 225.6, y: 238.3 - 314.3 } } as const;
const fee: LayerDef = { id: 'fee', art: 'fee.svg', box: FEE.box };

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
        { id: 'mover', art: 'mover.svg', box: [73, 346, 18, 19], start: { sx: 0.6, sy: 0.6, opacity: 0 } },
    ],
    open: [
        // The warm snap of your wallet becomes the point, which leaves it.
        { kind: 'move', layer: 'mover', at: 400, dur: 80, to: { opacity: 1 } },
        { kind: 'move', layer: 'mover', at: 400, dur: 300, ease: 'out', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'claspa', at: 450, dur: 250, ease: 'out', to: { opacity: 0 } },
        // One straight line, snap to snap; the trail grows with it.
        { kind: 'move', layer: 'mover', at: RUN_AT, dur: RUN_MS, ease: 'inout', to: { x: RUN.x, y: RUN.y } },
        { kind: 'move', layer: 'trail', at: RUN_AT, dur: RUN_MS, ease: 'inout', to: { sx: 1, sy: 1 } },
        // The fee: a very small disc leaves it and settles on a lattice node.
        { kind: 'move', layer: 'fee', at: SPLIT_AT, dur: 60, to: { opacity: 1 } },
        { kind: 'move', layer: 'fee', at: SPLIT_AT, dur: 800, ease: 'out', to: { x: 0, y: 0 } },
        // It goes into the other wallet's snap.
        { kind: 'move', layer: 'mover', at: RUN_AT + RUN_MS, dur: 250, ease: 'in', to: { sx: 0.6, sy: 0.6 } },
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
        // The lattice that closes over the clearing: first along the line, then the rest.
        { ...fill1, start: { opacity: 0 } },
        { ...fill2, start: { opacity: 0 } },
        { id: 'pathink', art: 'pathink.svg', box: [85, 120, 191, 215], start: { opacity: 0 } },
        ...lit(false),
        front,
        // The line, printed as a strut of the front plane, the warm line held in it, and the strut's two nodes.
        { id: 'strut', art: 'strut.svg', box: [71, 84, 224, 285], start: { opacity: 0 } },
        { id: 'trail', art: 'trail.svg', box: TRAIL },
        { id: 'rivet1', art: 'rivet1.svg', box: [125, 261, 36, 35], start: { sx: 0, sy: 0 } },
        { id: 'rivet2', art: 'rivet2.svg', box: [208, 160, 29, 29], start: { sx: 0, sy: 0 } },
        fee,
        { id: 'echo', art: 'echo.svg', box: [230, 45, 100, 101], start: { sx: 0.7, sy: 0.7, opacity: 0 } },
        walletA,
        walletB,
        claspB,
    ],
    open: [
        // The line is printed: a strut of the network's own comes up under the warm line and holds it.
        { kind: 'move', layer: 'strut', at: 150, dur: 550, ease: 'inout', to: { opacity: 1 } },
        // Three waves of ink, from near to far: the lattice closes over the clearing along the line, then the rest.
        { kind: 'move', layer: 'fill1', at: 450, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'pathink', at: 450, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'lit1', at: 450, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'fill2', at: 800, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'lit2', at: 800, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'lit3', at: 1150, dur: 500, ease: 'out', to: { opacity: 1 } },
        // The strut's nodes close on it: it is held.
        { kind: 'move', layer: 'rivet1', at: 1300, dur: 360, ease: 'back', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'rivet2', at: 1400, dur: 360, ease: 'back', to: { sx: 1, sy: 1 } },
        // One ring, once, round the wallet that received.
        { kind: 'move', layer: 'echo', at: 1500, dur: 80, to: { opacity: 0.9 } },
        { kind: 'move', layer: 'echo', at: 1500, dur: 1100, ease: 'out', to: { sx: 1.35, sy: 1.35 } },
        { kind: 'move', layer: 'echo', at: 1580, dur: 1020, ease: 'inout', to: { opacity: 0 } },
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

/** Your wallet from beat 2, closed, smaller, in the lower right corner, low enough that the frame cuts its lower
 *  edge and corner while its clasp stays well inside: its pictures drawn into boxes moved there. */
const HELD = { x: 296, y: 406, s: 0.67 };
const held = (b: Box): Box => {
    const r = (v: number): number => Math.round(v * 100) / 100;
    return [r(HELD.x + HELD.s * (b[0] - WALLET.cx)), r(HELD.y + HELD.s * (b[1] - WALLET.cy)), r(HELD.s * b[2]), r(HELD.s * b[3])];
};
/** How far below its place it starts: out of the frame. */
const HELD_DOWN = 120;
const HELD_LAYERS: [string, Box][] = [
    ['wback', BACK],
    ['wpocket', POCKET],
    ['wflap', FLAP],
    ['clasp', CLASP],
];

const beat5: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        mid,
        ...lit(true),
        front,
        halo,
        ...HELD_LAYERS.map(([id, box]): LayerDef => ({ id, art: `${id}.svg`, box: held(box), start: { y: HELD_DOWN } })),
        disc,
        mark,
    ],
    open: [
        ...heroUp(0),
        // Your wallet comes up into its corner, closed, its snap warm from the first: it holds yours.
        ...HELD_LAYERS.map(([id]): Step => ({ kind: 'move', layer: id, at: 500, dur: 1000, ease: 'out', to: { y: 0 } })),
    ],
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
