import type { IdleStep, LayerDef, Step } from '../stage/format';
import { together, tune } from '../wrappers/tune';
import type { BeatDef, StoryDef } from './format';

/**
 * The eCash story: what eCash is, in five beats, drawn in the same two-ink print as the wrapper `ecash` (ivory paper,
 * eCash blue and cyan a little off register, a deep third tone where they overprint, one warm ink) and on the same
 * network. The warm ink is what holds value all story long. One wallet all through: a bifold seen flat from the front,
 * in the cyan plate, with a dashed seam; closed, its fold side rounder and its open side showing both leaves' edges.
 * A wallet is locked with its owner's key, its bow a plain ring; the seal pressed on the middle of the closed wallet is
 * a solid disc with that key on it. Yours is a navy seal with a light key, theirs a light seal with a navy key. The
 * seal lands with a little give, the wallet shakes once and a short note sounds. The coin is the official mark in white,
 * untouched, on a disc in the warm ink inside a separate rim.
 *
 * 1. The mark comes up on its paper disc in the lattice's clearing; three small plain discs in the warm ink slide out
 *    from under it onto the lattice's nodes: eCash, and its unit.
 * 2. Your wallet, open and large: your key stands in its right leaf, bow above the edge. A coin comes down into the
 *    right leaf's slot; the left leaf folds over; the closed wallet comes to the middle and your seal is pressed on.
 *    The bow still shows above it.
 * 3. Your sealed wallet in one corner, another, sealed with another key, in the far one, the lattice between: the coin
 *    leaves your wallet's mouth and runs one straight line to the other's mouth, through the empty clearing; a very
 *    small disc leaves it for a lattice node. The coin rests at their mouth.
 * 4. The network takes the payment in: the line is printed as a strut of the front plane, the lattice closes over the
 *    clearing along it and takes ink in three waves, the strut's two nodes close on it as the coin goes into their
 *    wallet, and one warm ring spreads once round it.
 * 5. One coin stands in the centre of the inked lattice; your wallet lies open, low on the right. Three coins come
 *    into it from lattice nodes, one by one; it folds, your seal is pressed on and it sinks into the corner, still in
 *    view. Then the centre coin opens as the wrapper does: the white mark gives way to the gradient mark at one size,
 *    a paper disc grows out from the centre over the warm one, and they grow evenly to the wrapper's open picture, its
 *    halo coming up.
 *
 * A coin that goes into a pocket grows smaller and fades at its mouth: it is never cut by the pocket's edge.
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
const r2 = (v: number): number => Math.round(v * 100) / 100;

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

/* ---- the wallet, the key, the seal and the coin, as the generator draws them ---- */

/**
 * The wallet's pictures are drawn for beat 2's open wallet, its right leaf's top left corner at LEAF; a wallet
 * elsewhere is the same pictures, their boxes moved so that corner is at `x, y` and scaled by `s`.
 */
const LEAF = { x: 180, y: 235, w: 150, h: 120 };
interface Place {
    readonly x: number;
    readonly y: number;
    readonly s: number;
}
const placed = (b: Box, p: Place): Box => [r2(p.x + p.s * (b[0] - LEAF.x)), r2(p.y + p.s * (b[1] - LEAF.y)), r2(p.s * b[2]), r2(p.s * b[3])];
/** The right leaf open, the slots over the key, the left leaf open, the front once closed, the wallet closed whole. */
const RINSIDE: Box = [175, 230, 163, 132];
const RSLOTS: Box = [184, 297, 145, 55];
const LINSIDE: Box = [25, 230, 171, 132];
const WOUTER: Box = [179, 234, 151, 124];
const WCLOSED: Box = [175, 230, 163, 132];
/** Your key and theirs; your seal and theirs (one box, the same place on the front). */
const KEY: Box = [201, 204, 46, 119];
const KEYB: Box = [267, 204, 46, 119];
const SEAL: Box = [224, 266, 60, 60];
/** The seal's centre, in the middle of the closed front, and where that is in its box: it is pressed on about it. */
const SEAL_C = { x: 253.25, y: 295 };
const SEAL_ORIGIN: LayerDef['origin'] = [(SEAL_C.x - SEAL[0]) / SEAL[2], (SEAL_C.y - SEAL[1]) / SEAL[3]];
/**
 * The seal is pressed on: it comes in larger and lands with a little give (`back`), and as it lands the wallet gives
 * one small shake sideways. `PRESS.hit` is when it first reaches its size, from the start of its press.
 */
const PRESS = { from: 1.35, dur: 360, hit: 130, shake: { dur: 280, amp: 2, times: 2 } };
const pressed = (seal: string, at: number, wallet: readonly string[]): Step[] => [
    { kind: 'move', layer: seal, at, dur: 80, to: { opacity: 1 } },
    { kind: 'move', layer: seal, at, dur: PRESS.dur, ease: 'back', to: { sx: 1, sy: 1 } },
    ...[...wallet, seal].map((layer): Step => ({ kind: 'shake', layer, at: at + PRESS.hit, dur: PRESS.shake.dur, amp: PRESS.shake.amp, times: PRESS.shake.times })),
];
/** The left leaf folds over about the fold (x 180); the front comes over about it. */
const LINSIDE_ORIGIN: LayerDef['origin'] = [(LEAF.x - LINSIDE[0]) / LINSIDE[2], 0.5];
const WOUTER_ORIGIN: LayerDef['origin'] = [(LEAF.x - WOUTER[0]) / WOUTER[2], 0.5];
/** The first slot's mouth in the right leaf, from the leaf's top, and where a coin goes in along it. */
const MOUTH = { y: 64, x: 0.7 };

/** The coin, drawn round (285, 140) with a radius of 22; the mark's width on it. */
const COIN: Box = [262, 117, 49, 48];
const COIN_C = { x: 285, y: 140, r: 22, mark: 23.21 };
const COIN_ORIGIN: LayerDef['origin'] = [(COIN_C.x - COIN[0]) / COIN[2], (COIN_C.y - COIN[1]) / COIN[3]];
/** The coin with its centre at x, y and a radius of r. */
const coinAt = (x: number, y: number, r: number): Box => {
    const s = r / COIN_C.r;
    return [r2(x + s * (COIN[0] - COIN_C.x)), r2(y + s * (COIN[1] - COIN_C.y)), r2(s * COIN[2]), r2(s * COIN[3])];
};
/** A coin going into a pocket: it goes a little further down as it grows smaller and fades at the mouth. */
const goesIn = (layer: string, at: number, from: { x: number; y: number }): Step => ({ kind: 'move', layer, at, dur: 240, ease: 'in', to: { x: from.x, y: from.y + 12, sx: 0.4, sy: 0.4, opacity: 0 } });

/* ---- beat 2: your wallet holds your key; a coin goes in; it is closed and sealed with your seal ---- */

/** The open wallet where it is drawn; closed, it comes this far to stand in the middle. */
const BIG: Place = { x: LEAF.x, y: LEAF.y, s: 1 };
const TO_MIDDLE = -75;
/** The coin waits above the right leaf and comes down until its centre is just above the slot's mouth. */
const DROP = LEAF.y + MOUTH.y - 8 - COIN_C.y;
/** When your seal is pressed on. */
const SEALED_AT = 2650;

const beat2: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        mid,
        // Behind your wallet, the network whole.
        fill1,
        fill2,
        front,
        { id: 'rinside', art: 'rinside.svg', box: placed(RINSIDE, BIG) },
        { id: 'key', art: 'key.svg', box: placed(KEY, BIG) },
        { id: 'rslots', art: 'rslots.svg', box: placed(RSLOTS, BIG) },
        // Over the slots, so that it is never cut by their edge.
        { id: 'coin', art: 'coin.svg', box: COIN, origin: COIN_ORIGIN },
        { id: 'linside', art: 'linside.svg', box: placed(LINSIDE, BIG), origin: LINSIDE_ORIGIN },
        { id: 'wouter', art: 'wouter.svg', box: placed(WOUTER, BIG), origin: WOUTER_ORIGIN, start: { sx: 0 } },
        // Drawn where the closed wallet ends, in the middle.
        { id: 'seal', art: 'seal.svg', box: placed(SEAL, { ...BIG, x: BIG.x + TO_MIDDLE }), origin: SEAL_ORIGIN, start: { sx: PRESS.from, sy: PRESS.from, opacity: 0 } },
    ],
    open: [
        // The coin comes down to the right leaf's first slot and goes in.
        { kind: 'move', layer: 'coin', at: 300, dur: 700, ease: 'inout', to: { y: DROP } },
        goesIn('coin', 1000, { x: 0, y: DROP }),
        // The left leaf folds over the right one about the fold, flat: its inside goes, its outside comes.
        { kind: 'move', layer: 'linside', at: 1400, dur: 300, ease: 'in', to: { sx: 0 } },
        { kind: 'move', layer: 'wouter', at: 1700, dur: 300, ease: 'out', to: { sx: 1 } },
        // Closed, it comes to the middle, the key's bow still above it.
        ...['rinside', 'key', 'rslots', 'wouter'].map((layer): Step => ({ kind: 'move', layer, at: 2100, dur: 500, ease: 'inout', to: { x: TO_MIDDLE } })),
        // Your seal is pressed on.
        ...pressed('seal', SEALED_AT, ['rinside', 'key', 'rslots', 'wouter']),
    ],
    figures: [
        // A low, warm note as the coin comes down; two notes that settle; one short note as the seal lands.
        together(tune(BPM, '-/8 C4/4. G4/8 E4/4.', { gain: 0.5 }), tune(BPM, 'G4/16', { start: SEALED_AT + PRESS.hit, gain: 0.4 })),
        // The same two a step lower, left unresolved.
        tune(BPM, 'F4/8 D4/4.', { gain: 0.42 }),
    ],
};

/* ---- beats 3 and 4: from your wallet to another ---- */

/** The two small wallets, closed: yours low on the left, theirs high on the right. */
const SMALL = 2 / 3;
const YOURS: Place = { x: 24, y: 318, s: SMALL };
const THEIRS: Place = { x: 226, y: 96, s: SMALL };
const smallWallets: LayerDef[] = [
    { id: 'keya', art: 'key.svg', box: placed(KEY, YOURS) },
    { id: 'walleta', art: 'wclosed.svg', box: placed(WCLOSED, YOURS) },
    { id: 'seala', art: 'seal.svg', box: placed(SEAL, YOURS) },
    { id: 'keyb', art: 'keyb.svg', box: placed(KEYB, THEIRS) },
    { id: 'walletb', art: 'wclosed.svg', box: placed(WCLOSED, THEIRS) },
    { id: 'sealb', art: 'sealb.svg', box: placed(SEAL, THEIRS) },
];
/** The mouths: on your wallet's top edge away from your key's bow, on theirs near its fold side. The coin runs between. */
const FROM = { x: 96, y: 318 }, TO = { x: 238, y: 96 };
const RUN_COIN_R = 16;
/** The straight line from mouth to mouth. Its box starts where it starts. */
const TRAIL: Box = [94, 94, 146, 226];
const trailOrigin: LayerDef['origin'] = [(FROM.x - TRAIL[0]) / TRAIL[2], (FROM.y - TRAIL[1]) / TRAIL[3]];
/** Where the fee leaves the coin (at 45 % of the way, in the clearing) and the node at the clearing's rim it settles on. */
const FEE = { box: [269, 254, 11, 11], from: { x: r2(159.9 - 274.9), y: r2(218.1 - 259) } } as const;
const fee: LayerDef = { id: 'fee', art: 'fee.svg', box: FEE.box };

const RUN_AT = 700, RUN_MS = 2000;
/** When the coin is 45 % of the way along: the run eases in and out (`inout`, 4t³ in its first half). */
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
        ...smallWallets,
        { id: 'coin', art: 'coin.svg', box: coinAt(FROM.x, FROM.y, RUN_COIN_R), origin: COIN_ORIGIN, start: { sx: 0.4, sy: 0.4, opacity: 0 } },
    ],
    open: [
        // The coin comes out of your wallet's mouth.
        { kind: 'move', layer: 'coin', at: 400, dur: 80, to: { opacity: 1 } },
        { kind: 'move', layer: 'coin', at: 400, dur: 300, ease: 'out', to: { sx: 1, sy: 1 } },
        // One straight line, mouth to mouth; the trail grows with it.
        { kind: 'move', layer: 'coin', at: RUN_AT, dur: RUN_MS, ease: 'inout', to: { x: TO.x - FROM.x, y: TO.y - FROM.y } },
        { kind: 'move', layer: 'trail', at: RUN_AT, dur: RUN_MS, ease: 'inout', to: { sx: 1, sy: 1 } },
        // The fee: a very small disc leaves it and settles on a lattice node.
        { kind: 'move', layer: 'fee', at: SPLIT_AT, dur: 60, to: { opacity: 1 } },
        { kind: 'move', layer: 'fee', at: SPLIT_AT, dur: 800, ease: 'out', to: { x: 0, y: 0 } },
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
        { id: 'pathink', art: 'pathink.svg', box: [85, 99, 164, 211], start: { opacity: 0 } },
        ...lit(false),
        front,
        // The line, printed as a strut of the front plane, the warm line held in it, and the strut's two nodes.
        { id: 'strut', art: 'strut.svg', box: [85, 85, 168, 247], start: { opacity: 0 } },
        { id: 'trail', art: 'trail.svg', box: TRAIL },
        { id: 'rivet1', art: 'rivet1.svg', box: [122, 235, 36, 35], start: { sx: 0, sy: 0 } },
        { id: 'rivet2', art: 'rivet2.svg', box: [182, 150, 30, 28], start: { sx: 0, sy: 0 } },
        fee,
        { id: 'echo', art: 'echo.svg', box: [212, 74, 125, 124], start: { sx: 0.7, sy: 0.7, opacity: 0 } },
        ...smallWallets,
        { id: 'coin', art: 'coin.svg', box: coinAt(TO.x, TO.y, RUN_COIN_R), origin: COIN_ORIGIN },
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
        // The strut's nodes close on it, and the coin goes into their wallet: it is held.
        { kind: 'move', layer: 'rivet1', at: 1300, dur: 360, ease: 'back', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'rivet2', at: 1400, dur: 360, ease: 'back', to: { sx: 1, sy: 1 } },
        goesIn('coin', 1300, { x: 0, y: 0 }),
        // One ring, once, round the wallet that received.
        { kind: 'move', layer: 'echo', at: 1550, dur: 80, to: { opacity: 0.9 } },
        { kind: 'move', layer: 'echo', at: 1550, dur: 1100, ease: 'out', to: { sx: 1.3, sy: 1.3 } },
        { kind: 'move', layer: 'echo', at: 1630, dur: 1020, ease: 'inout', to: { opacity: 0 } },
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

/** Your wallet, open and smaller, low on the right; closed, it sinks this far, so the frame cuts its foot. */
const HELD: Place = { x: 222, y: 318, s: 118 / 150 };
const SINK = 50;
/** The coin in the centre, and the three that come into your wallet from lattice nodes (the generator's output). */
const CENTRE_R = 40, SMALL_R = 13;
const ARRIVALS = [
    { x: 287.4, y: 225.4, at: 0, ms: 360 },
    { x: 306.4, y: 146.3, at: 380, ms: 460 },
    { x: 240.5, y: 124.9, at: 760, ms: 520 },
] as const;
/** Where a coin goes in: its centre just above the right leaf's first slot's mouth. */
const MOUTH5 = { x: r2(HELD.x + MOUTH.x * LEAF.w * HELD.s), y: r2(HELD.y + MOUTH.y * HELD.s - 6) };
const HELD_LAYERS = ['rinside', 'key', 'rslots', 'wouter', 'seal'];
/** When your seal is pressed on here: it lands with the figure's last note. */
const SEALED_AT5 = 2240;
/** The centre coin opens as the wrapper's disc does, from this moment: the gradient mark (108 wide open) comes in at
 *  the white mark's size, and the paper disc (88 open) grows to the coin's own size. */
const OPEN_AT = 2800;
const DISC_AT = CENTRE_R / 88, MARK_AT = (COIN_C.mark * CENTRE_R) / COIN_C.r / 108;

const beat5: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        mid,
        ...lit(true),
        front,
        halo,
        { id: 'rinside', art: 'rinside.svg', box: placed(RINSIDE, HELD) },
        { id: 'key', art: 'key.svg', box: placed(KEY, HELD) },
        { id: 'rslots', art: 'rslots.svg', box: placed(RSLOTS, HELD) },
        ...ARRIVALS.map((p, i): LayerDef => ({ id: `coin${i + 1}`, art: 'coin.svg', box: coinAt(p.x, p.y, SMALL_R), origin: COIN_ORIGIN })),
        { id: 'linside', art: 'linside.svg', box: placed(LINSIDE, HELD), origin: LINSIDE_ORIGIN },
        { id: 'wouter', art: 'wouter.svg', box: placed(WOUTER, HELD), origin: WOUTER_ORIGIN, start: { sx: 0 } },
        { id: 'seal', art: 'seal.svg', box: placed(SEAL, HELD), origin: SEAL_ORIGIN, start: { sx: PRESS.from, sy: PRESS.from, opacity: 0 } },
        // The coin in the centre; the paper disc and the gradient mark come over it at its own size.
        { id: 'centre', art: 'coin.svg', box: coinAt(CX, CY, CENTRE_R), origin: COIN_ORIGIN },
        { ...disc, start: { sx: 0, sy: 0 } },
        { ...mark, start: { sx: MARK_AT, sy: MARK_AT, opacity: 0 } },
    ],
    open: [
        // Three coins come into your wallet, one by one, and go into its first slot.
        ...ARRIVALS.flatMap((p, i): Step[] => {
            const to = { x: r2(MOUTH5.x - p.x), y: r2(MOUTH5.y - p.y) };
            return [{ kind: 'move', layer: `coin${i + 1}`, at: p.at, dur: p.ms, ease: 'inout', to }, goesIn(`coin${i + 1}`, p.at + p.ms, to)];
        }),
        // It folds, your seal is pressed on, and it sinks into the corner, still in view.
        { kind: 'move', layer: 'linside', at: 1560, dur: 260, ease: 'in', to: { sx: 0 } },
        { kind: 'move', layer: 'wouter', at: 1820, dur: 260, ease: 'out', to: { sx: 1 } },
        ...pressed('seal', SEALED_AT5, ['rinside', 'key', 'rslots', 'wouter']),
        ...HELD_LAYERS.map((layer): Step => ({ kind: 'move', layer, at: 2500, dur: 300, ease: 'inout', to: { y: SINK } })),
        // The centre coin opens as the wrapper does: the gradient mark comes over the white one at its size; then a
        // paper disc grows out from the centre, under the mark, over the warm disc to the coin's edge; then the paper
        // and the mark grow evenly to their open size, the halo with them.
        { kind: 'move', layer: 'mark', at: OPEN_AT, dur: 120, ease: 'inout', to: { opacity: 1 } },
        { kind: 'move', layer: 'disc', at: OPEN_AT + 100, dur: 180, ease: 'out', to: { sx: DISC_AT, sy: DISC_AT } },
        { kind: 'move', layer: 'disc', at: OPEN_AT + 280, dur: 520, ease: 'out', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'mark', at: OPEN_AT + 280, dur: 520, ease: 'out', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'halo', at: OPEN_AT + 210, dur: 590, ease: 'out', to: { sx: 1, sy: 1, opacity: 1 } },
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
