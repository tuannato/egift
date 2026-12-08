import type { IdleStep, LayerDef, Step, WrapperDef } from '../stage/format';
import { scaled, together, tune } from './tune';

/**
 * eChan: a foil pack on a lit stand. Opening: the top is torn off, a card slides up out of the pack, the pack drops
 * away, and the card turns over: eChan, the eCash community's mascot, with the name of the mood under the picture,
 * and the mood's own firework about it. Which of the twelve it is goes by the gift (`picks.ts`), all as likely.
 *
 * The stage only moves whole layers. The card's face is four of them, one over the other, that turn and rise together:
 * all stand about the middle of the canvas, so the same scale across turns them as one.
 *
 * Canvas 360x450. The art is generated (scripts/art/echan.gen.mjs): each SVG's viewBox is its box, but for the light.
 */
/** The pictures, and the mood each one is: fixed, like every list a link's look goes by. */
const PICTURES = [
    ['celebrate-2', 'celebrate'], ['happy', 'happy'], ['shy-3', 'shy'], ['celebrate-3', 'celebrate'], ['happy-2', 'happy'], ['studying', 'studying'],
    ['shy-2', 'shy'], ['observing', 'observing'], ['neutral-2', 'neutral'], ['celebrate', 'celebrate'], ['alert-2', 'alert'], ['studying-2', 'studying'],
] as const;
const PHOTOS = PICTURES.map(([p]) => `photo-${p}.webp`);
const MOODS = PICTURES.map(([, m]) => `mood-${m}.svg`);
/** Each mood's own firework: what opens behind the card, two kinds of bit that fly out, and a third that falls or rises. */
const RAYS = PICTURES.map(([, m]) => `rays-${m}.svg`);
const bits = (kind: 'a' | 'b' | 'c', of: (mood: string) => boolean = () => true): readonly string[] => PICTURES.map(([, m]) => (of(m) ? `bit-${m}-${kind}.svg` : 'bit-none.svg'));
const falls = (mood: string): boolean => mood === 'celebrate' || mood === 'neutral' || mood === 'alert';
const FLY_A = bits('a'), FLY_B = bits('b'), FALL = bits('c', falls), RISE = bits('c', m => !falls(m));

const CARD = [78, 72, 204, 238] as const;
/** Where the pack is torn: it sways about the middle of that line. */
const PACK = [80, 84, 200, 314] as const, STRIP = [80, 48, 200, 52] as const, CUT = 92;

const FACE = ['card', 'photo', 'mood', 'gloss'] as const;
const each = (layers: readonly string[], at: number, dur: number, ease: 'in' | 'out' | 'inout' | 'bounce', to: Extract<Step, { kind: 'move' }>['to']): Step[] => layers.map(layer => ({ kind: 'move', layer, at, dur, ease, to }));

const open: Step[] = [
    // 1. The pack rattles, and its top is torn off from one side.
    { kind: 'shake', layer: 'pack', at: 0, dur: 520, amp: 5, times: 4 },
    { kind: 'shake', layer: 'strip', at: 0, dur: 520, amp: 5, times: 4 },
    { kind: 'move', layer: 'strip', at: 540, dur: 320, ease: 'inout', to: { turn: 13, x: 10, y: -14 } },
    { kind: 'move', layer: 'strip', at: 860, dur: 620, ease: 'in', to: { turn: 96, x: 250, y: -150 } },
    { kind: 'move', layer: 'strip', at: 1200, dur: 260, to: { opacity: 0 } },
    { kind: 'scatter', layer: 'foil-a', at: 700, dur: 1100, count: 7, spread: 110, fall: 120 },
    { kind: 'scatter', layer: 'foil-b', at: 740, dur: 1100, count: 7, spread: 110, fall: 120 },
    // 2. Light out of it, and the card comes up.
    { kind: 'move', layer: 'glow', at: 760, dur: 500, ease: 'out', to: { opacity: 0.85, sx: 1.5, sy: 1.5 } },
    ...each(['back'], 980, 720, 'out', { y: -44 }),
    // 3. The pack drops away; the card takes its place, grown to its size.
    ...each(['pack'], 1580, 620, 'in', { y: 400, turn: -7 }),
    ...each(['pack'], 2200, 20, 'out', { opacity: 0 }),
    { kind: 'move', layer: 'back', at: 1640, dur: 640, ease: 'inout', to: { y: 0, sx: 1, sy: 1 } },
    // 4. A breath, and it turns over.
    { kind: 'move', layer: 'back', at: 2360, dur: 260, ease: 'in', to: { sx: 0, y: -14 } },
    ...each(['back'], 2600, 20, 'out', { opacity: 0 }),
    ...each(['card', 'photo', 'mood'], 2600, 20, 'out', { opacity: 1 }),
    ...each(['gloss'], 2600, 20, 'out', { opacity: 0.8 }),
    ...each(FACE, 2620, 320, 'out', { sx: 1 }),
    ...each(FACE, 2620, 560, 'bounce', { y: 0 }),
    { kind: 'move', layer: 'rays', at: 2620, dur: 160, to: { opacity: 1 } },
    { kind: 'move', layer: 'rays', at: 2620, dur: 620, ease: 'back', to: { sx: 1, sy: 1 } },
    { kind: 'move', layer: 'glow', at: 2560, dur: 500, ease: 'out', to: { opacity: 1, sx: 2.1, sy: 2.1 } },
    { kind: 'scatter', layer: 'fly-a', at: 2640, dur: 2000, count: 11, spread: 220, fall: 60 },
    { kind: 'scatter', layer: 'fly-b', at: 2690, dur: 2000, count: 11, spread: 210, fall: 60 },
    { kind: 'scatter', layer: 'fall', at: 2640, dur: 2500, count: 12, spread: 200, fall: 360 },
    { kind: 'scatter', layer: 'rise', at: 2640, dur: 2500, count: 12, spread: 170, fall: -360 },
];

const idle: IdleStep[] = [...(['pack', 'strip'] as const).flatMap((layer): IdleStep[] => [{ layer, field: 'turn', amp: 1.6, period: 3800 }, { layer, field: 'y', amp: 3, period: 2900 }])];
const afterglow: IdleStep[] = [
    ...FACE.map((layer): IdleStep => ({ layer, field: 'y', amp: 4, period: 3600 })),
    { layer: 'rays', field: 'turn', amp: 14, period: 16000 },
    { layer: 'gloss', field: 'opacity', amp: 0.3, period: 3200 },
];

/** Unseen as well as edge on: which picture it is may not be known yet. */
const turned = { sx: 0, y: -14, opacity: 0 } as const;
const layers: LayerDef[] = [
    { id: 'room', art: 'room.svg', box: [-6, -6, 372, 462] },
    { id: 'rays', art: RAYS[0]!, picks: RAYS, box: [-40, -29, 440, 440], start: { opacity: 0, sx: 0.3, sy: 0.3 } },
    { id: 'glow', art: 'glow.svg', box: [80, 91, 200, 200], start: { opacity: 0, sx: 0.6, sy: 0.6 } },
    { id: 'back', art: 'back.svg', box: CARD, start: { y: 66, sx: 0.8, sy: 0.8 } },
    { id: 'card', art: 'card.svg', box: CARD, start: turned },
    { id: 'photo', art: PHOTOS[0]!, picks: PHOTOS, box: [90, 84, 180, 180], start: turned },
    { id: 'mood', art: MOODS[0]!, picks: MOODS, box: [90, 266, 180, 34], start: turned },
    { id: 'gloss', art: 'gloss.svg', box: CARD, start: turned },
    { id: 'pack', art: 'pack.svg', box: PACK, origin: [0.5, (CUT - PACK[1]) / PACK[3]] },
    { id: 'strip', art: 'strip.svg', box: STRIP, origin: [0.5, (CUT - STRIP[1]) / STRIP[3]] },
    { id: 'foil-a', art: 'foil-a.svg', box: [174, 86, 12, 9] },
    { id: 'foil-b', art: 'foil-b.svg', box: [175, 86, 10, 10] },
    { id: 'fly-a', art: FLY_A[0]!, picks: FLY_A, box: [171, 182, 18, 18], start: { opacity: 0 } },
    { id: 'fly-b', art: FLY_B[0]!, picks: FLY_B, box: [171, 182, 18, 18], start: { opacity: 0 } },
    { id: 'fall', art: FALL[0]!, picks: FALL, box: [171, 40, 18, 18], start: { opacity: 0 } },
    { id: 'rise', art: RISE[0]!, picks: RISE, box: [171, 330, 18, 18], start: { opacity: 0 } },
];

export const echan: WrapperDef = {
    id: 'echan',
    name: { vi: 'Thẻ ảnh eChan', en: 'eChan photocard' },
    ambient: ['#3E8BFF', '#B9A2FF', '#FF8FD8'],
    blurb: {
        vi: 'Xé gói giấy bạc, một tấm thẻ trượt lên rồi lật mặt: eChan, linh vật của cộng đồng eCash, với một trong mười hai tấm ảnh.',
        en: 'Tear the foil, and a card slides up and turns over: eChan, the eCash community\'s mascot, in one of twelve pictures.',
    },
    // The room's night for the panel, the visor's light for the one loud colour.
    theme: { ground: '#0E1538', surface: '#1A1F55', ink: '#F4F6FF', accent: '#7EF0FF', onAccent: '#0E1538', material: 'glass', corner: 'round', face: 'grotesk', voice: 'glass' },
    focus: [0.5, 0.49],
    size: [360, 450],
    backdrop: '#161B4E',
    layers,
    idle,
    afterglow,
    open,
    revealAt: 2700,
    // Bright and quick, like something switched on.
    sound: {
        v: 1,
        inst: 'glassy',
        tonic: 76,
        score: scaled(0.6, together(
            tune(138, 'E5/8 G#5/8 B5/8 E6/8 D#6/8 B5/8 C#6/4 | B5/8 C#6/8 E6/4 E6/2!'),
            tune(138, 'E3/4 B3/4 A3/4 E4/4 | B3/4 [G#3 B3]/4 [E3 B3 E4]/2', { inst: 'pluck', gain: 0.4 }),
        )),
    },
};
