// Generator for the "claw" wrapper art: a claw machine in an alley at night, in flat shapes with one stepped shade.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas), but for the twelve
// toys, which are drawn in their own units (TOY below) and shown at two sizes.
// Run: node scripts/art/claw.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORDER, bounds, toys } from './plush.mjs';
import { sanitizeSvg } from '../svg-allow.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'claw');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* Twelve colours in all. Every other tone is one of them laid over another. */
const C = {
    ink: '#14142E',
    violet: '#5B4A9C',
    cream: '#FFEFD6',
    caramel: '#D2945A',
    brown: '#A87453',
    rose: '#F2A097',
    coral: '#FF6B5E',
    orange: '#F08A4B',
    mustard: '#FFC46B',
    sage: '#8DBB8B',
    slate: '#7C93D6',
    teal: '#3FA79E',
};
/** [under, over, how much]: what stands for a tone between two. */
const DEEP = [C.ink, C.violet, 0.2], MID = [C.ink, C.violet, 0.52], METAL = [C.violet, C.cream, 0.5], DARK = [C.violet, C.cream, 0.14];
const PAL = { ...C, white: C.cream, ink2: [C.ink, C.cream, 0.14], grey: METAL };

const n1 = n => String(Math.round(n * 10) / 10);
const paints = f => (Array.isArray(f) ? [[f[0], 1], [f[1], f[2]]] : [[f, 1]]);
const alpha = (a, what = 'fill') => (a < 1 ? ` ${what}-opacity="${Math.round(a * 100) / 100}"` : '');
const path = (d, f, a = 1, x = '') => paints(f).map(([c, k]) => `<path d="${d}" fill="${c}"${alpha(k * a)}${x}/>`).join('');
const rect = (x, y, w, h, f, r = 0, a = 1) => paints(f).map(([c, k]) => `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}"${r ? ` rx="${r}"` : ''} fill="${c}"${alpha(k * a)}/>`).join('');
const circ = (x, y, r, f, a = 1) => paints(f).map(([c, k]) => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="${c}"${alpha(k * a)}/>`).join('');
const oval = (x, y, rx, ry, f, a = 1) => `<ellipse cx="${n1(x)}" cy="${n1(y)}" rx="${n1(rx)}" ry="${n1(ry)}" fill="${f}"${alpha(a)}/>`;
const line = (d, c, w, a = 1) => paints(c).map(([col, k]) => `<path d="${d}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${alpha(k * a, 'stroke')}/>`).join('');
/** Many small round dots of one radius as one path. */
const dots = (pts, r, f, a = 1) => path(pts.map(([x, y]) => `M${n1(x - r)} ${n1(y)}a${r} ${r} 0 1 0 ${n1(2 * r)} 0a${r} ${r} 0 1 0 ${n1(-2 * r)} 0z`).join(''), f, a);
const radial = (id, stops) => `<radialGradient id="${id}">${stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</radialGradient>`;
let seed = 3;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

let total = 0;
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    const out = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
    if (out.problems.length > 0) throw new Error(`${name}: ${out.problems.join(' ')}`);
    total += out.svg.length;
    writeFileSync(join(OUT, `${name}.svg`), out.svg);
}

/** The machine's window. */
const W = { x: 74, y: 104, w: 212, h: 196 };
/** Where the claw hangs, closed: its hub. It is drawn at this scale. */
const HUB = [180, 146], K = 0.62;

/* ---- the alley, and all that stands still inside the machine ---- */
{
    let s = rect(-6, -6, 372, 462, DEEP);
    const bricks = [[], [], []];
    for (let y = 0; y < 400; y += 16) for (let x = -20 + (y % 32 ? 16 : 0); x < 370; x += 32) if (rnd() < 0.5) bricks[Math.floor(rnd() * 3)].push(`M${x} ${y}h30v14h-30z`);
    s += path(bricks[0].join(''), C.violet, 0.14) + path(bricks[1].join(''), C.violet, 0.26) + path(bricks[2].join(''), C.ink, 0.4);
    s += radial('a', [[0, C.coral, 0.55], [0.55, C.violet, 0.35], [1, C.violet, 0]]) + `<ellipse cx="180" cy="200" rx="250" ry="260" fill="url(#a)"/>`;
    // A lit window, pipes, a string of lamps.
    s += rect(-8, 58, 42, 92, C.ink, 3) + rect(-8, 64, 36, 80, C.mustard, 2, 0.85) + rect(-8, 118, 36, 4, C.ink) + path('M-8 64h36v12q-18 8 -36 4z', C.coral) + rect(-12, 150, 52, 6, MID, 2);
    s += rect(336, -10, 9, 420, C.ink) + rect(331, 70, 19, 8, MID, 2) + rect(331, 250, 19, 8, MID, 2) + rect(350, 150, 4, 260, MID);
    s += line('M-10 8Q180 26 370 8', C.ink, 2.5);
    [18, 62, 106, 150, 210, 254, 298, 342].forEach((x, i) => {
        const k = (x + 10) / 380, y = 8 + 36 * k * (1 - k), c = [C.mustard, C.coral, C.teal][i % 3];
        s += circ(x, y + 9, 14, c, 0.14) + circ(x, y + 9, 9, c, 0.2) + rect(x - 2.5, y - 1, 5, 6, C.ink, 1) + circ(x, y + 9, 5.2, c);
    });
    // The pavement, with the machine's light on it.
    s += rect(-10, 404, 380, 60, C.ink) + line('M-10 404H370', C.violet, 2, 0.7);
    for (const [x, y, w, c, a] of [[66, 416, 80, C.mustard, 0.5], [120, 425, 130, C.coral, 0.45], [206, 415, 70, C.mustard, 0.4], [90, 434, 90, C.teal, 0.35], [196, 440, 100, C.mustard, 0.3], [20, 428, 40, C.violet, 0.6], [300, 432, 60, C.violet, 0.6], [140, 446, 60, C.coral, 0.4]]) s += rect(x, y, w, 3.4, c, 1.7, a);
    // Its neighbours, cut by the frame: a capsule machine, a plant in a pot.
    s += rect(318, 246, 60, 166, MID, 8) + rect(326, 256, 60, 70, C.ink, 6);
    for (let i = 0; i < 13; i++) {
        const x = 334 + (i % 3) * 15 + rnd() * 4, y = 318 - Math.floor(i / 3) * 13;
        s += circ(x, y, 7, [C.coral, C.mustard, C.teal, C.slate][i % 4]) + path(`M${n1(x - 7)} ${y}a7 7 0 0 1 14 0z`, C.cream, 0.75);
    }
    s += rect(318, 338, 60, 8, C.teal) + circ(348, 368, 12, C.ink) + rect(340, 365, 20, 6, C.mustard, 3) + rect(328, 388, 60, 24, C.ink, 4);
    s += path('M-10 372h44l-5 48h-34z', C.coral) + path('M-10 372h45v9h-45z', C.ink, 0.25);
    for (const [a, l] of [[-64, 50], [-38, 62], [-12, 66], [14, 58], [38, 48], [60, 40]]) s += `<g transform="translate(14 374) rotate(${a})">${path(`M0 0Q-11 ${n1(-l * 0.55)} 0 ${-l}Q11 ${n1(-l * 0.55)} 0 0Z`, C.teal)}${line(`M0 -4V${n1(-l * 0.8)}`, C.ink, 1.2, 0.5)}</g>`;
    // Inside the machine: a dotted back wall lit from the middle, the rail, the toys at the back.
    const wall = [];
    for (let y = 0; y < 9; y++) for (let x = 0; x < 12; x++) wall.push([84 + x * 18 + (y % 2) * 9, 126 + y * 18]);
    const back = toys('flat', PAL, 'k');
    s += `<clipPath id="w"><rect x="${W.x}" y="${W.y}" width="${W.w}" height="${W.h}"/></clipPath><g clip-path="url(#w)">` + rect(W.x, W.y, W.w, W.h, C.coral) + dots(wall, 3.4, C.cream, 0.3);
    s += radial('h', [[0, C.cream, 0.85], [1, C.mustard, 0]]) + `<circle cx="180" cy="196" r="130" fill="url(#h)"/>`;
    s += rect(W.x, W.y, W.w, 15, DEEP) + rect(W.x, W.y + 6, W.w, 3, METAL) + rect(W.x, W.y + 12, W.w, 2, METAL, 0, 0.5);
    s += rect(76, 252, 58, 50, C.ink, 0, 0.55) + back.put('owl', 160, 238, -8, 0.56) + back.put('elephant', 206, 240, 2, 0.56) + back.put('rabbit', 254, 246, 8, 0.56) + '</g>';
    svg('alley', [-6, -6, 372, 462], s);
}

/* ---- the claw: a trolley on the rail, the cable with its hub and the finger behind, and two fingers
   that turn about the hub, over the toy they hold ---- */
{
    const claw = inner => `<g transform="translate(${HUB}) scale(${K})">${inner}</g>`;
    const mirror = inner => `<g transform="scale(-1 1)">${inner}</g>`;
    const finger = 'M6 -2C34 2 47 22 45 46C44 66 37 80 25 90';
    const end = circ(25, 90, 6.4, C.ink) + circ(25, 90, 4.8, C.coral);
    const whole = line(finger, C.ink, 11) + line(finger, METAL, 7.5) + line('M10 -1C33 4 42 22 41 44', C.cream, 2) + end + circ(36, 14, 4.5, C.ink) + circ(36, 14, 2.6, C.cream);
    const cable = [];
    for (let y = -42; y > -150; y -= 8) cable.push(`M-2.4 ${y}l4.8 -4`);
    const hub =
        rect(-3, -158, 6, 130, C.ink) + line(cable.join(''), C.cream, 1.3) + path('M-13 -34h26l5 12h-36z', C.ink) + rect(-23, -24, 46, 28, C.ink, 9) + rect(-20, -21, 40, 22, C.mustard, 7) + rect(-20, -13, 40, 6, C.coral) + circ(0, 3, 9, C.ink) + circ(0, 3, 6, METAL) + circ(0, 3, 2, C.ink);
    const behind = line('M0 -2Q3 30 0 46', C.ink, 10) + line('M0 -2Q3 30 0 46', DARK, 6.5) + circ(0, 48, 5.5, C.ink) + circ(0, 48, 3.8, C.coral);
    svg('trolley', [160, 104, 40, 18], rect(162, 105, 36, 14, C.ink, 4) + rect(168, 107, 24, 6, C.coral, 2));
    svg('hub', [164, 48, 32, 134], claw(behind + hub));
    svg('finger-r', [180, 140, 34, 66], claw(whole));
    svg('finger-l', [146, 140, 34, 66], claw(mirror(whole)));
}

/* ---- the toys in front, and the chute ---- */
{
    const heap = toys('flat', PAL, 'h');
    let s = `<clipPath id="w"><rect x="${W.x}" y="${W.y}" width="${W.w}" height="${W.h}"/></clipPath><g clip-path="url(#w)">`;
    // Only what shows: the legs of those behind are under those in front.
    const upper = p => !p.oval || p.oval[1] < 120;
    for (const [k, x, y, t, z] of [['penguin', 270, 272, 8, 0.6], ['bear', 168, 276, -8, 0.6], ['cat', 218, 278, 5, 0.6], ['octopus', 150, 306, -12, 0.56], ['panda', 192, 308, 4, 0.58], ['fox', 238, 306, -6, 0.58], ['frog', 282, 306, 12, 0.58]]) s += heap.put(k, x, y, t, z, upper);
    s += '</g>';
    svg('heap', [104, 218, 184, 84], s);
    svg('chute', [70, 244, 70, 60], rect(76, 254, 56, 50, C.ink, 0, 0.5) + path('M82 262l46 40h-46z', C.violet, 0.5) + rect(130, 254, 5, 50, C.mustard) + rect(72, 246, 66, 8, C.mustard, 3));
}

/* ---- the machine's face, with its window cut out ---- */
{
    let s = `<path fill-rule="evenodd" fill="${C.teal}" d="M60 60h240a12 12 0 0 1 12 12v330a10 10 0 0 1-10 10H58a10 10 0 0 1-10-10V72a12 12 0 0 1 12-12zM${W.x} ${W.y}v${W.h}h${W.w}v${-W.h}z"/>` + rect(48, 300, 264, 8, C.ink, 0, 0.3) + path('M300 60a12 12 0 0 1 12 12v330a10 10 0 0 1-10 10h-12V60z', C.ink, 0.22);
    s += line(`M${W.x - 5} ${W.y - 5}v${W.h + 10}h${W.w + 10}v${-W.h - 10}z`, C.ink, 2.4) + line(`M${W.x} ${W.y}v${W.h}h${W.w}v${-W.h}z`, C.mustard, 5);
    // The glass.
    s += path(`M${W.x + 18} ${W.y}h34l-40 136h-12v-40z`, C.cream, 0.12) + path(`M${W.x + 64} ${W.y}h12l-70 ${W.h}h-6v-18z`, C.cream, 0.1) + path(`M${W.x + W.w} ${W.y + 92}v46l-62 58h-26z`, C.cream, 0.1);
    // The sign: an awning of scallops, no word.
    s += path('M44 44h272l8 40h-288z', C.coral);
    for (let i = 1; i < 9; i += 2) s += path(`M${n1(44 + i * 30.2)} 44h30.2L${36 + (i + 1) * 32} 84h-32z`, C.cream);
    for (let i = 0; i < 9; i++) s += path(`M${36 + i * 32} 84a16 13 0 0 0 32 0z`, i % 2 ? C.cream : C.coral);
    s += path(Array.from({ length: 9 }, (_, i) => `M${36 + i * 32} 84a16 13 0 0 0 32 0z`).join(''), C.ink, 0.14) + rect(40, 36, 280, 12, C.ink, 6) + rect(40, 36, 280, 5, MID, 3);
    // The panel: a stick and three buttons; under it the door a toy comes out of, and a speaker.
    s += path('M52 308h256l10 26h-276z', DEEP) + path('M42 334h276v7h-276z', C.ink) + oval(112, 322, 17, 6, C.ink) + rect(109.5, 312, 5, 10, METAL, 2) + circ(112, 312, 8.5, C.coral);
    s += oval(176, 322, 17, 7.5, C.ink) + oval(176, 319, 14, 6, C.mustard) + oval(232, 322, 10, 5, C.ink) + oval(232, 320, 8, 3.8, C.sage) + oval(264, 322, 10, 5, C.ink) + oval(264, 320, 8, 3.8, C.slate);
    s += rect(66, 350, 92, 50, C.ink, 6) + rect(176, 350, 118, 50, C.ink, 6, 0.28);
    const holes = [];
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) if (Math.hypot(x - 2, y - 2) < 2.4) holes.push([219 + x * 8, 359 + y * 8]);
    s += dots(holes, 2.2, C.ink, 0.55) + rect(50, 404, 260, 10, C.ink, 4);
    const at = bulbs();
    s += dots(at, 3.6, DEEP);
    svg('face', [34, 34, 292, 382], s);
    svg('bulbs', [60, 100, 240, 204], dots(at, 9, C.mustard, 0.3) + dots(at, 3.6, C.cream));
    svg('door', [70, 354, 84, 42], rect(70, 354, 84, 42, C.mustard, 4) + rect(70, 354, 84, 7, C.ink, 3, 0.25) + rect(96, 380, 32, 5, C.ink, 2.5, 0.5));
}
function bulbs() {
    const out = [];
    for (let i = 0; i < 8; i++) out.push([W.x - 2.5, W.y + 10 + i * 25], [W.x + W.w + 2.5, W.y + 10 + i * 25]);
    return out;
}

/* ---- the end: the alley dims, a light behind the toy, scraps of paper ---- */
svg('dusk', [0, 0, 10, 10], rect(0, 0, 10, 10, C.ink));
svg('glow', [28, 128, 304, 312], radial('g', [[0, C.cream, 0.9], [0.5, C.mustard, 0.28], [1, C.coral, 0]]) + '<circle cx="180" cy="280" r="152" fill="url(#g)"/>' + oval(180, 427, 92, 11, C.ink, 0.8));
svg('scrap-a', [175, 266, 10, 6], rect(175, 266, 10, 6, C.coral, 1));
svg('scrap-b', [175, 266, 10, 6], rect(175, 266, 10, 6, C.mustard, 1));
svg('scrap-c', [176, 265, 8, 8], circ(180, 269, 4, C.cream));
svg('scrap-d', [175, 266, 10, 6], rect(175, 266, 10, 6, C.teal, 1));
svg('scrap-e', [176, 265, 8, 8], circ(180, 269, 4, C.slate));

/* ---- the twelve toys, one file each, all in one box: the middle about x 0 (a tail is let
   half out of it), the feet on y 152 ---- */
export const TOY = [-104, -52, 208, 210];
for (const kind of ORDER) {
    const t = toys('flat', PAL, 't');
    const [left, top, right, bottom] = bounds(kind);
    // The frog's long legs and the rabbit's tall ear, brought to the others' height.
    const k = Math.min(1, 190 / (bottom - top), 152 / bottom);
    svg(`toy-${kind}`, TOY, `<g transform="translate(${n1(-0.25 * (left + right))} ${n1(152 - bottom * k)})${k < 1 ? ` scale(${k.toFixed(3)})` : ''}">${t.edge(kind, 'cream', 3.4)}${t.toy(kind)}</g>`);
}
console.log(`claw: ${(total / 1024).toFixed(0)} kB`);
