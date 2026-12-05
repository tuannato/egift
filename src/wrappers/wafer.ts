import type { IdleStep, Step, WrapperDef } from '../stage/format';
import { tune } from './tune';

/**
 * Wafer — a chip in the making. Photolithography as a flat graphic: one chip site on a silicon
 * wafer under an amber safelight, thin-film colour in stepped flat bands, organic copper and silver
 * routing whose first level already outlines the eCash mark's band. Opening: three tinted mask
 * sheets slide a short way in, register and fade, each leaving a new level (a gold band, copper
 * lanes, then the brand-blue fill, which completes the bar); a sheen of stepped tones passes over the chip.
 *
 * Free, for any occasion: the wrapper a new gift starts with.
 *
 * Canvas 360x450. Art from scripts/art/wafer.gen.mjs; boxes copied by hand from the generator.
 */

/**
 * One mask pass: the sheet slides a short way in along its axis, unseen until it is nearly in register (it fades
 * in only over the last part of the slide, so it never reads as a second copy of the mark beside the first), lands
 * in register, the level appears under it, and the sheet fades away in place.
 */
const pass = (mask: string, level: string, at: number): Step[] => [
    { kind: 'move', layer: mask, at: at + 260, dur: 160, to: { opacity: 1 } },
    { kind: 'move', layer: mask, at, dur: 440, ease: 'out', to: { x: 0, y: 0 } },
    { kind: 'move', layer: level, at: at + 400, dur: 220, ease: 'out', to: { opacity: 1 } },
    { kind: 'move', layer: mask, at: at + 560, dur: 240, ease: 'in', to: { opacity: 0 } },
];

const open: Step[] = [
    ...pass('mask1', 'l1', 0),
    ...pass('mask2', 'l2', 640),
    ...pass('mask3', 'l3', 1280),
    { kind: 'move', layer: 'sheen', at: 1980, dur: 120, to: { opacity: 1 } },
    { kind: 'move', layer: 'sheen', at: 1980, dur: 620, ease: 'inout', to: { x: 330 } },
    { kind: 'move', layer: 'sheen', at: 2480, dur: 120, to: { opacity: 0 } },
];

/** Closed: only the safelight breathes, a little. */
const idle: IdleStep[] = [{ layer: 'glow', field: 'opacity', amp: 0.08, period: 5600 }];

/** Open: the safelight breathes, and the finished mark brightens and settles very slightly, out of step with it. */
const afterglow: IdleStep[] = [
    { layer: 'glow', field: 'opacity', amp: 0.12, period: 5600 },
    { layer: 'l3', field: 'opacity', amp: 0.04, period: 4200, phase: 0.5 },
];

export const wafer: WrapperDef = {
    id: 'wafer',
    name: { vi: 'Vi mạch', en: 'Wafer' },
    ambient: ['#262033', '#F2A33A', '#0074C2'],
    blurb: {
        vi: 'Một con chip đang thành hình. Ba tấm mặt nạ lần lượt trượt qua, mỗi tấm để lại một lớp; lớp xanh cuối cùng hoàn tất biểu tượng.',
        en: 'A chip in the making. Three mask sheets slide over, each leaving a level; the last, in blue, completes the mark.',
    },
    theme: { ground: '#16121F', surface: '#F4EEE2', ink: '#16121F', accent: '#0074C2', onAccent: '#FFFFFF', material: 'glass', corner: 'cut', face: 'tech', voice: 'glass' },
    focus: [0.5, 0.46],
    size: [360, 450],
    backdrop: '#16121F',
    layers: [
        { id: 'wafer', art: 'wafer.svg', box: [0, 0, 360, 450], depth: 0.05 },
        { id: 'glow', art: 'glow.svg', box: [120, 0, 240, 260], depth: 0.05 },
        // The blue level lies under the gold band and the copper lanes, though it arrives last.
        { id: 'l3', art: 'l3.svg', box: [67, 79, 226, 252], start: { opacity: 0 }, depth: 0.05 },
        { id: 'l1', art: 'l1.svg', box: [67, 79, 226, 252], start: { opacity: 0 }, depth: 0.05 },
        { id: 'l2', art: 'l2.svg', box: [67, 79, 226, 252], start: { opacity: 0 }, depth: 0.05 },
        { id: 'sheen', art: 'sheen.svg', box: [0, 40, 120, 380], start: { opacity: 0, x: -60 }, depth: 0.05 },
        // Sheets come in from 50 units off, and only show once they are a few units from register.
        { id: 'mask3', art: 'mask3.svg', box: [57, 69, 246, 272], start: { opacity: 0, y: -50 }, depth: 0.05 },
        { id: 'mask2', art: 'mask2.svg', box: [57, 69, 246, 272], start: { opacity: 0, x: 50 }, depth: 0.05 },
        { id: 'mask1', art: 'mask1.svg', box: [57, 69, 246, 272], start: { opacity: 0, x: -50 }, depth: 0.05 },
    ],
    idle,
    afterglow,
    open,
    revealAt: 2200,
    sound: {
        v: 1,
        inst: 'glassy',
        tonic: 69,
        // One note as each mask registers (about every 640 ms), then the home chord, held, as the sheen passes.
        score: tune(94, 'A4/4 C#5/4 E5/4 | [A4 E5 A5]/2.'),
    },
};
