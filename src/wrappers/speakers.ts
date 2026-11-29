import type { IdleStep, NoteDef, Step, WrapperDef } from '../stage/format';
import { scaled } from './tune';

/**
 * Speaker — for a party, a concert, someone who loves music. One big
 * loudspeaker seen straight on, drawn like a screen-printed concert poster in
 * three inks and a hot pink: an electric blue baffle with a halftone printed
 * over it, the driver's dark flange and cream bolts, a cream surround, a dark
 * cone, a pink dust cap at the centre; dark corner caps with screws, and a
 * cable plugged into a jack low on the right.
 *
 * Opening: the cone pumps four times, harder each time, with a small shake,
 * and at each pump a ring of thin arcs flies out from the centre and fades.
 * On the fifth beat the dust cap pops forward, a light opens at the centre,
 * one scatter of paper bits goes off and a ring of sound settles round the
 * light. Once open, the cone breathes slowly and the light breathes with it.
 *
 * The stage scales whole layers, so a pump is the cone and its cap scaling
 * about the centre of the driver; the flange and the bolts stay on the
 * cabinet, and do not move.
 *
 * Canvas 360x450. The art is generated in canvas coordinates
 * (scripts/art/speakers.gen.mjs): each SVG's viewBox is its box. The boxes
 * below are copied by hand from what the generator prints.
 */

/** The beats: when each pump lands, and how far the cone swings out on it. */
const BEATS: readonly (readonly [number, number])[] = [[0, 1.04], [340, 1.055], [680, 1.07], [1020, 1.085]];
/** The fifth beat: the cap pops and the light opens. */
const POP = 1360;
const WAVES = ['wave-a', 'wave-b', 'wave-c', 'wave-d'] as const;
/** What pumps, and how much of each swing it takes: the surround only gives a little, so it never covers the bolts. */
const DRIVER: readonly (readonly [string, number])[] = [['surround', 0.25], ['cone', 1], ['cap', 1]];
const swing = (k: number, part: number): number => Math.round((1 + (k - 1) * part) * 1000) / 1000;

const open: Step[] = [
    // 1. Four pumps: the cone and its cap swing out and back, tremble, and send a ring of sound out.
    ...BEATS.flatMap(([at, k], i): Step[] => [
        ...DRIVER.map(([layer, part]): Step => ({ kind: 'move', layer, at, dur: 110, ease: 'out', to: { sx: swing(k, part), sy: swing(k, part) } })),
        ...DRIVER.map(([layer, part]): Step => ({ kind: 'move', layer, at: at + 110, dur: 210, ease: 'inout', to: { sx: swing(0.98, part), sy: swing(0.98, part) } })),
        ...DRIVER.map(([layer]): Step => ({ kind: 'shake', layer, at, dur: 220, amp: 1 + i * 0.4, times: 2 })),
        { kind: 'move', layer: WAVES[i]!, at, dur: 120, ease: 'out', to: { opacity: 1 } },
        { kind: 'move', layer: WAVES[i]!, at, dur: 1400, ease: 'out', to: { sx: 2.9, sy: 2.9 } },
        { kind: 'move', layer: WAVES[i]!, at: at + 500, dur: 900, ease: 'in', to: { opacity: 0 } },
    ]),
    // 2. The fifth beat: the hardest pump, the cabinet thumps, the cap pops forward.
    ...DRIVER.map(([layer, part]): Step => ({ kind: 'move', layer, at: POP, dur: 120, ease: 'out', to: { sx: swing(1.1, part), sy: swing(1.1, part) } })),
    { kind: 'move', layer: 'surround', at: POP + 120, dur: 700, ease: 'inout', to: { sx: 1, sy: 1 } },
    { kind: 'move', layer: 'cone', at: POP + 120, dur: 700, ease: 'inout', to: { sx: 1, sy: 1 } },
    { kind: 'move', layer: 'cap', at: POP + 120, dur: 620, ease: 'back', to: { sx: 1.42, sy: 1.42 } },
    { kind: 'shake', layer: 'cabinet', at: POP, dur: 320, amp: 2.2, times: 3 },
    ...DRIVER.map(([layer]): Step => ({ kind: 'shake', layer, at: POP, dur: 320, amp: 2.6, times: 3 })),
    // 3. The light opens at the centre, the bits fly, a ring of sound settles round the light.
    { kind: 'move', layer: 'glow', at: POP + 40, dur: 260, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: 'glow', at: POP + 40, dur: 1000, ease: 'out', to: { sx: 1, sy: 1 } },
    { kind: 'move', layer: 'glow', at: POP + 1100, dur: 900, ease: 'inout', to: { opacity: 0.86 } },
    { kind: 'scatter', layer: 'bit-a', at: POP + 40, dur: 1700, count: 18, spread: 170, fall: 140 },
    { kind: 'scatter', layer: 'bit-b', at: POP + 60, dur: 1700, count: 16, spread: 150, fall: 120 },
    { kind: 'move', layer: 'halo', at: POP + 420, dur: 900, ease: 'out', to: { opacity: 0.92, sx: 1, sy: 1 } },
];

const idle: IdleStep[] = [
    // A slow breath of the cone while it waits.
    { layer: 'cone', field: 'sx', amp: 0.007, period: 2400 },
    { layer: 'cone', field: 'sy', amp: 0.007, period: 2400 },
    { layer: 'cap', field: 'sx', amp: 0.012, period: 2400 },
    { layer: 'cap', field: 'sy', amp: 0.012, period: 2400 },
];

const afterglow: IdleStep[] = [
    { layer: 'cone', field: 'sx', amp: 0.014, period: 2600 },
    { layer: 'cone', field: 'sy', amp: 0.014, period: 2600 },
    { layer: 'cap', field: 'sx', amp: 0.03, period: 2600 },
    { layer: 'cap', field: 'sy', amp: 0.03, period: 2600 },
    { layer: 'glow', field: 'opacity', amp: 0.12, period: 3400 },
    { layer: 'glow', field: 'sx', amp: 0.04, period: 3400, phase: 0.25 },
    { layer: 'glow', field: 'sy', amp: 0.04, period: 3400, phase: 0.25 },
    { layer: 'halo', field: 'sx', amp: 0.025, period: 2600, phase: 0.15 },
    { layer: 'halo', field: 'sy', amp: 0.025, period: 2600, phase: 0.15 },
    { layer: 'halo', field: 'turn', amp: 5, period: 9000 },
];

/** How hard the whole tune is played: levelled against the other wrappers' tunes. */
const LEVEL = 0.54;
/** A kick: a low thud of noise falling in pitch, with a soft knock under it. */
const kick = (at: number, gain: number): NoteDef[] => [
    { at, pitch: 43, dur: 120, gain, inst: 'noise', bend: -7 },
    { at, pitch: 36, dur: 90, gain: Math.round(gain * 70) / 100, inst: 'wood', bend: -5 },
];
/** A synth line in eighths over the four pumps, landing on home on the fifth beat; a pad under the landing. */
const score: NoteDef[] = [
    ...BEATS.flatMap(([at], i) => kick(at, 0.5 + i * 0.06)),
    ...kick(POP, 0.7),
    ...[74, 77, 81, 77, 84, 81, 76, 79].map((pitch, i): NoteDef => ({ at: i * 170, pitch, dur: 140, gain: 0.42 + (i % 2 === 0 ? 0.08 : 0) })),
    { at: POP, pitch: 50, dur: 1800, gain: 0.32, inst: 'pad' },
    { at: POP, pitch: 57, dur: 1800, gain: 0.26, inst: 'pad' },
    { at: POP, pitch: 74, dur: 1500, gain: 0.6 },
];

export const speakers: WrapperDef = {
    id: 'speakers',
    name: { vi: 'Loa', en: 'Speaker' },
    ambient: ['#2B4BF2', '#FF3D7F', '#0E0F16'],
    blurb: {
        vi: 'Một chiếc loa lớn kiểu poster hòa nhạc. Màng loa nhịp bốn lần, sóng âm lan ra, nắp loa bật lên và ánh sáng mở ở giữa.',
        en: 'One big speaker, concert-poster style. The cone pumps four times, rings of sound fly out, the cap pops and a light opens.',
    },
    // Poster paper for the islands, near-black ink for the words, the baffle's electric blue for the one loud colour.
    theme: { ground: '#0E0F16', surface: '#F3EBDA', ink: '#0E0F16', accent: '#2B4BF2', onAccent: '#F3EBDA', material: 'plate', corner: 'soft', face: 'poster', voice: 'pulse' },
    focus: [0.5, 0.458],
    size: [360, 450],
    backdrop: '#0E0F16',
    layers: [
        { id: 'cabinet', art: 'cabinet.svg', box: [-6, -6, 372, 462], depth: 0.05 },
        { id: 'surround', art: 'surround.svg', box: [31, 57, 298, 298], depth: 0.2 },
        { id: 'cone', art: 'cone.svg', box: [56, 82, 248, 248], depth: 0.22 },
        { id: 'wave-a', art: 'wave-a.svg', box: [77, 103, 206, 206], start: { opacity: 0, sx: 0.5, sy: 0.5 }, depth: 0.4 },
        { id: 'wave-b', art: 'wave-b.svg', box: [77, 103, 206, 206], start: { opacity: 0, sx: 0.5, sy: 0.5, turn: 20 }, depth: 0.4 },
        { id: 'wave-c', art: 'wave-c.svg', box: [77, 103, 206, 206], start: { opacity: 0, sx: 0.5, sy: 0.5, turn: -15 }, depth: 0.4 },
        { id: 'wave-d', art: 'wave-d.svg', box: [77, 103, 206, 206], start: { opacity: 0, sx: 0.5, sy: 0.5, turn: 35 }, depth: 0.4 },
        { id: 'halo', art: 'halo.svg', box: [95, 121, 170, 170], start: { opacity: 0, sx: 0.7, sy: 0.7 }, depth: 0.34 },
        { id: 'cap', art: 'cap.svg', box: [134, 160, 92, 92], depth: 0.3 },
        // The light lies over the cap: it opens out of it.
        { id: 'glow', art: 'glow.svg', box: [60, 86, 240, 240], start: { opacity: 0, sx: 0.2, sy: 0.2 }, depth: 0.3 },
        { id: 'bit-a', art: 'bit-a.svg', box: [175, 203, 10, 6] },
        { id: 'bit-b', art: 'bit-b.svg', box: [176, 202, 8, 8] },
    ],
    idle,
    afterglow,
    open,
    revealAt: 1600,
    sound: { v: 1, inst: 'brass', tonic: 62, score: scaled(LEVEL, score) },
};
