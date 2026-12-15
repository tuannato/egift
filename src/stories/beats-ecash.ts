import type { IdleStep, LayerDef, Step } from '../stage/format';
import { together, tune } from '../wrappers/tune';
import type { BeatDef, StoryDef } from './format';

/**
 * The eCash story: what eCash is, in five beats, drawn in the same two-ink print as the wrapper `ecash` (ivory paper,
 * eCash blue and cyan a little off register, a deep third tone where they overprint, one warm ink) and on the same
 * network. The warm ink is only for what moves: a coin's track, the fee leaving it, a ring spreading once.
 *
 * The characters stand out from the network: a wide clearing of paper under the front plane, so the lattice steps back
 * from them; a narrow bed of clear paper round each; a soft shadow printed as a halftone in the deep ink; and a deep
 * plate a little off its own edge. One wallet all through: a bifold seen flat from the front, in the cyan plate, with a
 * dashed seam; closed, its fold side rounder and its open side showing both leaves' edges. Open, it holds its owner's
 * key, its bow a plain ring; the key goes into the pocket before the wallet is closed, and the closed wallet shows only
 * its seal, a solid disc pressed on its middle with that key on it. Yours is a navy seal with a light key, theirs a
 * light seal with a navy key. The seal lands with a little give, the wallet shakes once and a short note sounds. The
 * coin is the wrapper's disc made small: the official mark in its blue gradient, untouched, on a face of clear paper
 * inside a deep-navy rim.
 *
 * The network is never still and never the same twice: each beat has its own state of it. Its deep ink is never shown
 * faded or veiled (it would turn lavender): where the network steps back, only its light lattice does, and the deep ink
 * is printed on whole or left out.
 * 1. The network comes alive: the light lattice inks up from faint, a glow spreads out from the clearing over its
 *    nodes, the mark comes up on its paper disc in the clearing, and the front plane and the deep facet are printed on;
 *    then four coins of the mark appear, one by one, on lattice nodes round it: eCash, and its unit.
 * 2. The network steps back as a stage: the front plane is left out, and a veil of paper comes over the light lattice,
 *    thickest round your wallet. The wallet lies open and large: your key stands in its right leaf, bow above the edge.
 *    A coin comes down into the right leaf's slot and the key goes into the pocket; the left leaf folds over; the
 *    closed wallet comes to the middle and your seal is pressed on.
 * 3. Your sealed wallet low on the left, another, sealed with another key, high on the right, both large: a lane of
 *    two dotted rails opens across the clearing from yours to theirs, and the coin leaves your wallet's mouth and runs
 *    straight along it to theirs, leaving a warm track; a very small warm disc leaves it for a lattice node. The coin
 *    rests at their mouth. The network breathes once, a little nearer and back.
 * 4. The network takes the payment in: the lane is printed as a strut of the front plane, the lattice closes over the
 *    clearing along it and takes ink in three waves, the fee sinks into its node, the strut's two nodes close on it as
 *    the coin goes into their wallet, and one warm ring spreads once round it.
 * 5. The inked network; one coin stands in the centre; your wallet lies open, low on the right. Three coins come into
 *    it from lattice nodes, one by one, and the key goes into the pocket; it folds, your seal is pressed on and it
 *    sinks into the corner, still in view.
 *    The glow gathers in from the edges towards the centre, and the centre coin opens into the wrapper's own picture:
 *    its paper face grows over its rim to the wrapper's paper disc, the mark with it, the halo coming up. Then the
 *    story closes: the halo is completed by an outer band, your seal catches the light once, and the network settles.
 *
 * A coin that goes into a pocket grows smaller and fades at its mouth: it is never cut by the pocket's edge.
 * Each beat's last frame says both its captions on its own: the still version shows only it. Every beat starts and
 * ends with the network where the one before left it, so no cross-fade shows it twice.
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
const r4 = (v: number): number => Math.round(v * 10000) / 10000;
/** A canvas point as the fractions of a box an origin is written in. */
const about = (b: Box, x: number, y: number): LayerDef['origin'] => [r4((x - b[0]) / b[2]), r4((y - b[1]) / b[3])];
const FULL: Box = [0, 0, 360, 450];

/** The network, as the wrapper prints it: paper, the lattice, the front plane's struts. */
const paper: LayerDef = { id: 'paper', art: 'paper.svg', box: FULL };
const mid: LayerDef = { id: 'mid', art: 'mid.svg', box: FULL };
/** The lattice without its one deep facet, for where it is faded or veiled; and that facet, printed on whole. */
const midlight: LayerDef = { id: 'midlight', art: 'midlight.svg', box: FULL };
const middeep: LayerDef = { id: 'middeep', art: 'middeep.svg', box: FULL };
const front: LayerDef = { id: 'front', art: 'front.svg', box: FULL };
/** The lattice fully inked (the light lattice and the three passes of ink, as one picture; its deep facet is apart). */
const inked: LayerDef = { id: 'inked', art: 'inked.svg', box: FULL };
/** A soft glow round about half the lattice's nodes. */
const glow: LayerDef = { id: 'glow', art: 'glow.svg', box: FULL };
/** The lattice over the clearing: along the line from wallet to wallet, and the rest. */
const fill1: LayerDef = { id: 'fill1', art: 'fill1.svg', box: [85, 99, 164, 211] };
const fill2: LayerDef = { id: 'fill2', art: 'fill2.svg', box: [63, 117, 247, 218] };
/** The ink the lattice takes in three passes, from the clearing outwards. */
const lit = (): LayerDef[] => [
    { id: 'lit1', art: 'lit1.svg', box: [26, 60, 305, 234], start: { opacity: 0 } },
    { id: 'lit2', art: 'lit2.svg', box: FULL, start: { opacity: 0 } },
    { id: 'lit3', art: 'lit3.svg', box: [0, 0, 265, 450], start: { opacity: 0 } },
];
/** The mark on its paper disc and its halftone halo: comes up evenly, never stretched. */
const halo: LayerDef = { id: 'halo', art: 'halo.svg', box: [38, 73, 284, 284], start: { sx: 0.88, sy: 0.88, opacity: 0 } };
const disc: LayerDef = { id: 'disc', art: 'disc.svg', box: [92, 127, 176, 176], start: { sx: 0.7, sy: 0.7, opacity: 0 } };
const mark: LayerDef = { id: 'mark', art: 'mark.svg', box: [126, 154.52, 108, 120.96], start: { sx: 0.7, sy: 0.7, opacity: 0 } };
const heroUp = (at: number): Step[] => [
    // The paper disc is opaque at once, so nothing under it shows through the mark as it comes up.
    { kind: 'move', layer: 'disc', at, dur: 200, to: { opacity: 1 } },
    { kind: 'move', layer: 'disc', at, dur: 700, ease: 'out', to: { sx: 1, sy: 1 } },
    // The mark's deep ink is never seen faded: it is there at once, and grows.
    { kind: 'move', layer: 'mark', at, dur: 140, to: { opacity: 1 } },
    { kind: 'move', layer: 'mark', at, dur: 900, ease: 'out', to: { sx: 1, sy: 1 } },
    { kind: 'move', layer: 'halo', at: at + 400, dur: 900, ease: 'out', to: { sx: 1, sy: 1, opacity: 1 } },
];

/**
 * The network breathes: its layers come a little nearer about one point (the front plane twice as far, so the planes
 * part) and settle back exactly where they were. `layers` are those of the lattice, which move as one.
 */
function breathe(layers: readonly LayerDef[], at: number, inMs: number, outMs: number, by: number): Step[] {
    return layers.flatMap((l): Step[] => {
        const s = l.id === 'front' ? 1 + 2 * by : 1 + by;
        return [
            { kind: 'move', layer: l.id, at, dur: inMs, ease: 'inout', to: { sx: s, sy: s } },
            { kind: 'move', layer: l.id, at: at + inMs, dur: outMs, ease: 'inout', to: { sx: 1, sy: 1 } },
        ];
    });
}
/** The same layers, breathing about the canvas point x, y. */
const aboutPoint = (layers: readonly LayerDef[], x: number, y: number): LayerDef[] => layers.map(l => ({ ...l, origin: about(l.box, x, y) }));
/** Once a beat's movement is over, the glow on the nodes breathes, slowly and unevenly. */
const glowBreath: IdleStep[] = [
    { layer: 'glow', field: 'opacity', amp: 0.16, period: 4700 },
    { layer: 'glow', field: 'opacity', amp: 0.08, period: 7300, phase: 0.4 },
];
/** Once up, the halo breathes a little. The mark stands still. */
const haloBreath: IdleStep[] = [{ layer: 'halo', field: 'opacity', amp: 0.1, period: 5200 }];

/* ---- the coin, the wallet, the key and the seal, as the generator draws them ---- */

/** The coin, drawn round (285, 140) with a radius of 22, its bed of paper 6 more; the mark's width on it. */
const COIN: Box = [257, 112, 56, 56];
const COIN_C = { x: 285, y: 140, r: 22, mark: 21.6 };
const COIN_ORIGIN: LayerDef['origin'] = about(COIN, COIN_C.x, COIN_C.y);
/** The coin with its centre at x, y and a radius of r. */
const coinAt = (x: number, y: number, r: number): Box => {
    const s = r / COIN_C.r;
    return [r2(x + s * (COIN[0] - COIN_C.x)), r2(y + s * (COIN[1] - COIN_C.y)), r2(s * COIN[2]), r2(s * COIN[3])];
};
/** A coin going into a pocket: it goes a little further down as it grows smaller and fades at the mouth. */
const goesIn = (layer: string, at: number, from: { x: number; y: number }): Step => ({ kind: 'move', layer, at, dur: 240, ease: 'in', to: { x: from.x, y: from.y + 12, sx: 0.4, sy: 0.4, opacity: 0 } });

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
/**
 * The right leaf open (with its bed of paper and its shadow), the slots over the key, the left leaf open (its own bed
 * and shadow with it), the front once closed; the wide clearing of paper round a closed wallet, which lies under the
 * front plane; for beats 3 and 4, each wallet closed whole, with its bed, its shadow and its seal.
 */
const RINSIDE: Box = [174, 229, 171, 143];
const RSLOTS: Box = [184, 297, 145, 55];
const LINSIDE: Box = [24, 229, 168, 143];
const WOUTER: Box = [179, 234, 151, 124];
const GROUND: Box = [139, 200, 232, 190];
const WALLET: Box = [174, 229, 171, 143];
/** Your key; your seal. */
const KEY: Box = [201, 204, 46, 119];
const SEAL: Box = [224, 266, 60, 60];
/** The seal's centre, in the middle of the closed front, and where that is in its box: it is pressed on about it. */
const SEAL_C = { x: 253.25, y: 295 };
const SEAL_ORIGIN: LayerDef['origin'] = about(SEAL, SEAL_C.x, SEAL_C.y);
/** The glint the seal catches at the end, on its upper left edge. */
const GLINT: Box = [218, 260, 37, 37];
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
const LINSIDE_ORIGIN: LayerDef['origin'] = [r4((LEAF.x - LINSIDE[0]) / LINSIDE[2]), 0.5];
const WOUTER_ORIGIN: LayerDef['origin'] = [r4((LEAF.x - WOUTER[0]) / WOUTER[2]), 0.5];
/** The first slot's mouth in the right leaf, from the leaf's top, and where a coin goes in along it. */
const MOUTH = { y: 64, x: 0.7 };
/**
 * The key goes into the pocket before the wallet is closed: it goes this far down behind the slots and fades, so the
 * closed wallet shows only its seal.
 */
const KEY_IN = { dur: 260, by: 28 };
const keyIn = (at: number, s: number): Step => ({ kind: 'move', layer: 'key', at, dur: KEY_IN.dur, ease: 'in', to: { y: r2(KEY_IN.by * s), opacity: 0 } });

/* ---- beat 1: eCash, and its unit ---- */

/** The four coins, each on a lattice node round the clearing (the generator's output), and the order they come in. */
const UNITS = [
    { x: 149.5, y: 80.5 },
    { x: 301.4, y: 188 },
    { x: 50.8, y: 287.4 },
    { x: 251, y: 340.9 },
] as const;
const UNIT_R = 18;
const UNIT_ORDER = [1, 2, 0, 3];
const UNITS_AT = 1700, UNITS_GAP = 330;
/** The network as it wakes: the lattice and its front plane settle about the centre as they ink up. */
const wake = aboutPoint([midlight, middeep, front], CX, CY);
/** When the front plane and the deep facet are printed on, whole, once the light lattice has inked up. */
const PRINT_AT = 1100;

const beat1: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        { ...wake[0]!, start: { opacity: 0.25, sx: 1.03, sy: 1.03 } },
        // The glow comes out from the clearing over the nodes.
        { ...glow, origin: about(FULL, CX, CY), start: { opacity: 0, sx: 0.93, sy: 0.93 } },
        { ...wake[1]!, start: { opacity: 0, sx: 1.03, sy: 1.03 } },
        { ...wake[2]!, start: { opacity: 0, sx: 1.06, sy: 1.06 } },
        halo,
        disc,
        mark,
        ...UNITS.map((u, i): LayerDef => ({ id: `unit${i + 1}`, art: 'coin.svg', box: coinAt(u.x, u.y, UNIT_R), origin: COIN_ORIGIN, start: { sx: 0.2, sy: 0.2, opacity: 0 } })),
    ],
    open: [
        // The network wakes: the light lattice inks up from faint and settles into place, a glow spreads out over the
        // nodes from the clearing, then rests, and the struts and the deep facet are printed on, at once and whole, as
        // they settle: deep ink is never seen part-way.
        { kind: 'move', layer: 'midlight', at: 0, dur: 1300, ease: 'inout', to: { opacity: 1 } },
        ...['midlight', 'middeep', 'front'].map((layer): Step => ({ kind: 'move', layer, at: 0, dur: 1900, ease: 'out', to: { sx: 1, sy: 1 } })),
        ...['middeep', 'front'].map((layer): Step => ({ kind: 'move', layer, at: PRINT_AT, dur: 0, to: { opacity: 1 } })),
        { kind: 'move', layer: 'glow', at: 250, dur: 900, ease: 'in', to: { opacity: 1 } },
        { kind: 'move', layer: 'glow', at: 250, dur: 1100, ease: 'out', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'glow', at: 1600, dur: 1300, ease: 'inout', to: { opacity: 0.6 } },
        ...heroUp(200),
        // Coins of the mark appear on the nodes, one by one: the unit.
        ...UNIT_ORDER.flatMap((u, k): Step[] => [
            { kind: 'move', layer: `unit${u + 1}`, at: UNITS_AT + k * UNITS_GAP, dur: 120, to: { opacity: 1 } },
            { kind: 'move', layer: `unit${u + 1}`, at: UNITS_AT + k * UNITS_GAP, dur: 460, ease: 'back', to: { sx: 1, sy: 1 } },
        ]),
    ],
    afterglow: [...haloBreath, ...glowBreath],
    figures: [
        // Two rising notes, then an open fifth held as the mark stands.
        tune(BPM, 'G4/8 C5/8 [C5 G5]/2.', { gain: 0.45 }),
        // One soft note, higher.
        tune(BPM, 'C6/2', { gain: 0.3 }),
    ],
};

/* ---- beat 2: your wallet holds your key; a coin goes in; it is closed and sealed with your seal ---- */

/** The open wallet where it is drawn; closed, it comes this far to stand in the middle. */
const BIG: Place = { x: LEAF.x, y: LEAF.y, s: 1 };
const TO_MIDDLE = -75;
/** The coin waits above the right leaf and comes down until its centre is just above the slot's mouth. */
const DROP = LEAF.y + MOUTH.y - 8 - COIN_C.y;
/** When your seal is pressed on. */
const SEALED_AT = 2650;
/** How far the light lattice steps back behind the wallet. */
const BACK = 0.62;

const beat2: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        // Behind your wallet, the light lattice whole; the front plane is left out.
        midlight,
        fill1,
        fill2,
        // The veil of paper that comes over the lattice as it steps back.
        { id: 'veil', art: 'veil.svg', box: FULL, start: { opacity: 0 } },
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
        // The network steps back as a stage: a veil of paper comes over the light lattice and its lines grow lighter.
        { kind: 'move', layer: 'veil', at: 0, dur: 900, ease: 'out', to: { opacity: 1 } },
        ...['midlight', 'fill1', 'fill2'].map((layer): Step => ({ kind: 'move', layer, at: 0, dur: 900, ease: 'out', to: { opacity: BACK } })),
        // The coin comes down to the right leaf's first slot and goes in; the key goes into the pocket after it.
        { kind: 'move', layer: 'coin', at: 300, dur: 700, ease: 'inout', to: { y: DROP } },
        goesIn('coin', 1000, { x: 0, y: DROP }),
        keyIn(1130, 1),
        // The left leaf folds over the right one about the fold, flat: its inside goes, its outside comes.
        { kind: 'move', layer: 'linside', at: 1400, dur: 300, ease: 'in', to: { sx: 0 } },
        { kind: 'move', layer: 'wouter', at: 1700, dur: 300, ease: 'out', to: { sx: 1 } },
        // Closed, it comes to the middle.
        ...['rinside', 'rslots', 'wouter'].map((layer): Step => ({ kind: 'move', layer, at: 2100, dur: 500, ease: 'inout', to: { x: TO_MIDDLE } })),
        // Your seal is pressed on.
        ...pressed('seal', SEALED_AT, ['rinside', 'rslots', 'wouter']),
    ],
    // Behind the stage, the lattice breathes a little.
    afterglow: [{ layer: 'veil', field: 'opacity', amp: 0.07, period: 6100 }],
    figures: [
        // A low, warm note as the coin comes down; two notes that settle; one short note as the seal lands.
        together(tune(BPM, '-/8 C4/4. G4/8 E4/4.', { gain: 0.5 }), tune(BPM, 'G4/16', { start: SEALED_AT + PRESS.hit, gain: 0.4 })),
        // The same two a step lower, left unresolved.
        tune(BPM, 'F4/8 D4/4.', { gain: 0.42 }),
    ],
};

/* ---- beats 3 and 4: from your wallet to another ---- */

/** The two wallets, closed and large: yours low on the left, theirs high on the right. */
const LARGE = 0.95;
const YOURS: Place = { x: 16, y: 302, s: LARGE };
const THEIRS: Place = { x: 202, y: 58, s: LARGE };
/** Under the front plane: each wallet's clearing. Over the line: each wallet, its seal on it. */
const grounds: LayerDef[] = [
    { id: 'grounda', art: 'ground.svg', box: placed(GROUND, YOURS) },
    { id: 'groundb', art: 'ground.svg', box: placed(GROUND, THEIRS) },
];
const wallets: LayerDef[] = [
    { id: 'walleta', art: 'walleta.svg', box: placed(WALLET, YOURS) },
    { id: 'walletb', art: 'walletb.svg', box: placed(WALLET, THEIRS) },
];
/** The mouths: on your wallet's top edge towards its open side, on theirs near its fold side. The coin runs between. */
const FROM = { x: 118.6, y: 302 }, TO = { x: 219.1, y: 58 };
const RUN_COIN_R = 18;
/** The straight line from mouth to mouth. Its box starts where it starts. */
const TRAIL: Box = [116, 56, 106, 248];
const trailOrigin = about(TRAIL, FROM.x, FROM.y);
/** The lane's two rails, either side of the line, each opening from its end at your wallet. */
const LANES = [
    { box: [103, 50, 110, 252] as Box, from: { x: 106.58, y: 297.05 } },
    { box: [127, 59, 110, 253] as Box, from: { x: 130.62, y: 306.95 } },
];
const lanes = (start: boolean): LayerDef[] => LANES.map((l, i): LayerDef => ({ id: `lane${i + 1}`, art: `lane${i + 1}.svg`, box: l.box, origin: about(l.box, l.from.x, l.from.y), ...(start ? {} : { start: { sx: 0, sy: 0 } }) }));
/** Where the fee leaves the coin (at 45 % of the way, in the clearing) and the node at the clearing's rim it settles on. */
const FEE = { box: [282, 220, 11, 11] as Box, from: { x: r2(163.82 - 287.44), y: r2(192.2 - 225.4) } };
const fee: LayerDef = { id: 'fee', art: 'fee.svg', box: FEE.box };

const RUN_AT = 700, RUN_MS = 2000;
/** When the coin is 45 % of the way along: the run eases in and out (`inout`, 4t³ in its first half). */
const SPLIT_AT = RUN_AT + Math.round(RUN_MS * Math.cbrt(0.45 / 4));
/** The middle of the line, where the network breathes about in beat 3. */
const RUN_MID = { x: (FROM.x + TO.x) / 2, y: (FROM.y + TO.y) / 2 };
const sending = aboutPoint([mid, glow, front], RUN_MID.x, RUN_MID.y);

const beat3: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        sending[0]!,
        { ...sending[1]!, start: { opacity: 0.6 } },
        ...grounds,
        sending[2]!,
        // Under the wallets: the lane, the line in it, and the fee.
        ...lanes(false),
        { id: 'trail', art: 'trail.svg', box: TRAIL, origin: trailOrigin, start: { sx: 0, sy: 0 } },
        { ...fee, start: { x: FEE.from.x, y: FEE.from.y, opacity: 0 } },
        ...wallets,
        { id: 'coin', art: 'coin.svg', box: coinAt(FROM.x, FROM.y, RUN_COIN_R), origin: COIN_ORIGIN, start: { sx: 0.4, sy: 0.4, opacity: 0 } },
    ],
    open: [
        // A lane opens across the clearing, from your wallet to theirs.
        { kind: 'move', layer: 'lane1', at: 250, dur: 900, ease: 'out', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'lane2', at: 340, dur: 900, ease: 'out', to: { sx: 1, sy: 1 } },
        // The coin comes out of your wallet's mouth.
        { kind: 'move', layer: 'coin', at: 400, dur: 80, to: { opacity: 1 } },
        { kind: 'move', layer: 'coin', at: 400, dur: 300, ease: 'out', to: { sx: 1, sy: 1 } },
        // One straight line, mouth to mouth; the trail grows with it.
        { kind: 'move', layer: 'coin', at: RUN_AT, dur: RUN_MS, ease: 'inout', to: { x: TO.x - FROM.x, y: TO.y - FROM.y } },
        { kind: 'move', layer: 'trail', at: RUN_AT, dur: RUN_MS, ease: 'inout', to: { sx: 1, sy: 1 } },
        // The fee: a very small disc leaves it and settles on a lattice node.
        { kind: 'move', layer: 'fee', at: SPLIT_AT, dur: 60, to: { opacity: 1 } },
        { kind: 'move', layer: 'fee', at: SPLIT_AT, dur: 800, ease: 'out', to: { x: 0, y: 0 } },
        // The network breathes once as it carries the coin: a little nearer, and back.
        ...breathe(sending, 0, 2700, 2700, 0.014),
    ],
    afterglow: [
        ...glowBreath,
        { layer: 'lane1', field: 'opacity', amp: 0.14, period: 4300 },
        { layer: 'lane2', field: 'opacity', amp: 0.14, period: 4300, phase: 0.5 },
    ],
    figures: [
        // One note as it leaves; its fifth exactly as it arrives.
        together(tune(BPM, 'C5/2 ~/8', { start: RUN_AT, gain: 0.45 }), tune(BPM, 'G5/8', { start: RUN_AT + RUN_MS, gain: 0.45 })),
        // One bare low note.
        tune(BPM, 'C4/2.', { gain: 0.4 }),
    ],
};

/** The ring that spreads once round the wallet that received. */
const ECHO: Box = [185, 29, 173, 172];

const beat4: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        mid,
        // The lattice that closes over the clearing: first along the line, then the rest.
        { ...fill1, start: { opacity: 0 } },
        { ...fill2, start: { opacity: 0 } },
        // Under the passes that carry deep ink, so no clearing of paper ever lies over it.
        ...grounds,
        { id: 'pathink', art: 'pathink.svg', box: [97, 99, 152, 202], start: { opacity: 0 } },
        ...lit(),
        front,
        // The lane, printed as a strut of the front plane: the warm line held in it, and the strut's two nodes.
        ...lanes(true),
        { id: 'strut', art: 'strut.svg', box: [107, 47, 127, 269], start: { opacity: 0 } },
        { id: 'trail', art: 'trail.svg', box: TRAIL },
        { id: 'rivet1', art: 'rivet1.svg', box: [132, 212, 36, 36], start: { sx: 0, sy: 0 } },
        { id: 'rivet2', art: 'rivet2.svg', box: [174, 123, 29, 28], start: { sx: 0, sy: 0 } },
        fee,
        { id: 'echo', art: 'echo.svg', box: ECHO, start: { sx: 0.7, sy: 0.7, opacity: 0 } },
        ...wallets,
        { id: 'coin', art: 'coin.svg', box: coinAt(TO.x, TO.y, RUN_COIN_R), origin: COIN_ORIGIN },
    ],
    open: [
        // The lane is printed: as the rails go, a strut of the network's own is printed on, whole, under the warm line
        // and holds it.
        { kind: 'move', layer: 'lane1', at: 150, dur: 500, ease: 'inout', to: { opacity: 0 } },
        { kind: 'move', layer: 'lane2', at: 150, dur: 500, ease: 'inout', to: { opacity: 0 } },
        { kind: 'move', layer: 'strut', at: 400, dur: 0, to: { opacity: 1 } },
        // Three waves of ink, from near to far: the lattice closes over the clearing along the line, then the rest. The
        // passes that carry deep ink are printed on, whole; the light ones come up.
        { kind: 'move', layer: 'fill1', at: 450, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'pathink', at: 450, dur: 0, to: { opacity: 1 } },
        { kind: 'move', layer: 'lit1', at: 450, dur: 0, to: { opacity: 1 } },
        { kind: 'move', layer: 'fill2', at: 800, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'lit2', at: 800, dur: 450, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'lit3', at: 1150, dur: 500, ease: 'out', to: { opacity: 1 } },
        // The fee is taken in by its node as the ink reaches it.
        { kind: 'move', layer: 'fee', at: 850, dur: 380, ease: 'in', to: { sx: 0.2, sy: 0.2, opacity: 0 } },
        // The strut's nodes close on it, and the coin goes into their wallet: it is held.
        { kind: 'move', layer: 'rivet1', at: 1300, dur: 360, ease: 'back', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'rivet2', at: 1400, dur: 360, ease: 'back', to: { sx: 1, sy: 1 } },
        goesIn('coin', 1300, { x: 0, y: 0 }),
        // One ring, once, round the wallet that received.
        { kind: 'move', layer: 'echo', at: 1550, dur: 80, to: { opacity: 0.9 } },
        { kind: 'move', layer: 'echo', at: 1550, dur: 1100, ease: 'out', to: { sx: 1.3, sy: 1.3 } },
        { kind: 'move', layer: 'echo', at: 1630, dur: 1020, ease: 'inout', to: { opacity: 0 } },
    ],
    // The light ink breathes, one pass against the other.
    afterglow: [
        { layer: 'lit2', field: 'opacity', amp: 0.12, period: 5600 },
        { layer: 'lit3', field: 'opacity', amp: 0.1, period: 4700, phase: 0.5 },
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
const HELD_LAYERS = ['ground', 'rinside', 'rslots', 'wouter', 'seal'];
/** When your seal is pressed on here: it lands with the figure's last note. */
const SEALED_AT5 = 2240;
/**
 * The centre coin opens into the wrapper's picture from this moment: its paper face grows to the wrapper's paper disc
 * (88 open) and its mark with it (108 open). The coin's face is 1.63 times its mark, as the disc is: both start at the
 * same scale, the face's.
 */
const OPEN_AT = 2800;
const FACE_AT = r4((0.8 * CENTRE_R) / 88);
/** The close: the halo is completed, your seal catches the light once, the network settles. */
const CLOSE_AT = 3950;
const settled = aboutPoint([inked, middeep, front], CX, CY);

const beat5: BeatDef = {
    backdrop: PAPER,
    layers: [
        paper,
        settled[0]!,
        // The glow comes in from beyond the frame, towards the centre.
        { ...glow, origin: about(FULL, CX, CY), start: { opacity: 0, sx: 1.3, sy: 1.3 } },
        // Your wallet's clearing, under the deep facet and the front plane.
        { id: 'ground', art: 'ground.svg', box: placed(GROUND, HELD) },
        settled[1]!,
        settled[2]!,
        halo,
        { id: 'halo2', art: 'halo2.svg', box: [6, 41, 348, 348], start: { sx: 0.94, sy: 0.94, opacity: 0 } },
        { id: 'rinside', art: 'rinside.svg', box: placed(RINSIDE, HELD) },
        { id: 'key', art: 'key.svg', box: placed(KEY, HELD) },
        { id: 'rslots', art: 'rslots.svg', box: placed(RSLOTS, HELD) },
        ...ARRIVALS.map((p, i): LayerDef => ({ id: `coin${i + 1}`, art: 'coin.svg', box: coinAt(p.x, p.y, SMALL_R), origin: COIN_ORIGIN })),
        { id: 'linside', art: 'linside.svg', box: placed(LINSIDE, HELD), origin: LINSIDE_ORIGIN },
        { id: 'wouter', art: 'wouter.svg', box: placed(WOUTER, HELD), origin: WOUTER_ORIGIN, start: { sx: 0 } },
        { id: 'seal', art: 'seal.svg', box: placed(SEAL, HELD), origin: SEAL_ORIGIN, start: { sx: PRESS.from, sy: PRESS.from, opacity: 0 } },
        // Where the seal ends, once sunk.
        { id: 'glint', art: 'glint.svg', box: placed(GLINT, { ...HELD, y: HELD.y + SINK }), start: { sx: 0, sy: 0, turn: -40 } },
        // The coin in the centre; the paper disc and the mark come over its face at its own size.
        { id: 'centre', art: 'coin.svg', box: coinAt(CX, CY, CENTRE_R), origin: COIN_ORIGIN },
        { ...disc, start: { sx: FACE_AT, sy: FACE_AT } },
        { ...mark, start: { sx: FACE_AT, sy: FACE_AT } },
    ],
    open: [
        // Three coins come into your wallet, one by one, and go into its first slot.
        ...ARRIVALS.flatMap((p, i): Step[] => {
            const to = { x: r2(MOUTH5.x - p.x), y: r2(MOUTH5.y - p.y) };
            return [{ kind: 'move', layer: `coin${i + 1}`, at: p.at, dur: p.ms, ease: 'inout', to }, goesIn(`coin${i + 1}`, p.at + p.ms, to)];
        }),
        // The key goes into the pocket; it folds, your seal is pressed on, and it sinks into the corner, still in view.
        keyIn(1300, HELD.s),
        { kind: 'move', layer: 'linside', at: 1560, dur: 260, ease: 'in', to: { sx: 0 } },
        { kind: 'move', layer: 'wouter', at: 1820, dur: 260, ease: 'out', to: { sx: 1 } },
        ...pressed('seal', SEALED_AT5, ['rinside', 'rslots', 'wouter']),
        ...HELD_LAYERS.map((layer): Step => ({ kind: 'move', layer, at: 2500, dur: 300, ease: 'inout', to: { y: SINK } })),
        // The glow gathers in from the edges towards the centre as the network comes a little nearer.
        { kind: 'move', layer: 'glow', at: 2150, dur: 500, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: 'glow', at: 2150, dur: 1000, ease: 'out', to: { sx: 1, sy: 1 } },
        ...breathe(settled, 1800, 1700, 1500, 0.012),
        // The centre coin opens as the wrapper does: its paper face grows over its rim and on to the wrapper's paper
        // disc, the mark with it, evenly; the halo comes up under them, not yet whole.
        { kind: 'move', layer: 'disc', at: OPEN_AT, dur: 700, ease: 'out', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'mark', at: OPEN_AT, dur: 700, ease: 'out', to: { sx: 1, sy: 1 } },
        { kind: 'move', layer: 'halo', at: OPEN_AT + 150, dur: 650, ease: 'out', to: { sx: 0.96, sy: 0.96, opacity: 0.75 } },
        // The close. The halo is made whole by its outer band, the glow on the nodes comes to rest, and your seal, low
        // in the corner, catches the light once.
        { kind: 'move', layer: 'halo', at: CLOSE_AT, dur: 700, ease: 'inout', to: { sx: 1, sy: 1, opacity: 1 } },
        { kind: 'move', layer: 'halo2', at: CLOSE_AT, dur: 800, ease: 'out', to: { sx: 1, sy: 1, opacity: 1 } },
        { kind: 'move', layer: 'glow', at: 3300, dur: 1600, ease: 'inout', to: { opacity: 0.55 } },
        { kind: 'move', layer: 'glint', at: CLOSE_AT + 300, dur: 220, ease: 'out', to: { sx: 1, sy: 1, turn: 0 } },
        { kind: 'move', layer: 'glint', at: CLOSE_AT + 520, dur: 380, ease: 'in', to: { sx: 0, sy: 0, turn: 25 } },
    ],
    afterglow: [...haloBreath, { layer: 'halo2', field: 'opacity', amp: 0.1, period: 6400, phase: 0.5 }, ...glowBreath],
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
