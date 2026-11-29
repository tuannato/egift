// Generator for the "balloons" wrapper art: a dense bunch of matte balloons in muted tones
// (champagne, dusty rose, terracotta, sage, ink) on a warm light room, their strings gathered to
// one knot on the bow of a small ink box. Flat: each balloon is one translucent fill and one
// hard-edged shade crescent in ink, no highlight, no outline, no filter, no blend mode. Every
// balloon leans along its own string, as a tethered balloon does. Each balloon and its string are
// one layer, so the string travels with it.
// Every colour is in the palette `C`.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas),
// and prints the layer boxes and pivots the definition (src/wrappers/balloons.ts) copies.
// Run: node scripts/art/balloons.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'balloons');
if (!OUT.endsWith('wrappers/balloons')) throw new Error('out dir must be public/wrappers/balloons');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: the room's warm ivory, its shade and the window's pale; five balloon tones; the deep
   terracotta that is also the theme's accent. */
const C = {
    ivory: '#F3EADF',
    wall: '#E6D7C6',
    pale: '#FBF6EE',
    champagne: '#E2C39A',
    rose: '#D29B92',
    terra: '#B8654D',
    sage: '#9DAE95',
    ink: '#2B2A35',
    deep: '#A2503B',
};

const f = n => String(Math.round(n * 100) / 100);
const pt = ([x, y]) => `${f(x)} ${f(y)}`;
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(pt).join('L')}Z" fill="${fill}"${extra}/>`;
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${extra}/>`;
const ellipse = (cx, cy, rx, ry, fill, extra = '') => `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}"${extra}/>`;
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    writeFileSync(join(OUT, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
}
const table = {};
const note = (id, box, origin) => (table[id] = origin ? { box, origin: origin.map(v => Math.round(v * 10000) / 10000) } : { box });

/* ---- where things are ---- */
/** The knot every string is gathered to in the closed picture: the top of the bow. */
const K = [180, 365.6];

/* ---- the room: the warm ivory wall is the backdrop; a tall arched window on the left, and a floor
   with the window's light lying on it ---- */
{
    const W = { x: 34, y: 40, w: 108, h: 262 };
    const arch = (x, y, w, h) => `M${f(x)} ${f(y + h)}L${f(x)} ${f(y + w / 2)}A${f(w / 2)} ${f(w / 2)} 0 0 1 ${f(x + w)} ${f(y + w / 2)}L${f(x + w)} ${f(y + h)}Z`;
    let s = `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="${W.y}" x2="0" y2="${W.y + W.h}"><stop offset="0" stop-color="${C.pale}"/><stop offset="1" stop-color="${C.champagne}" stop-opacity="0.55"/></linearGradient></defs>`;
    s += `<path d="${arch(W.x, W.y, W.w, W.h)}" fill="${C.wall}"/>`;
    s += `<path d="${arch(W.x + 8, W.y + 8, W.w - 16, W.h - 8)}" fill="url(#g)"/>`;
    s += rect(W.x + W.w / 2 - 2, W.y + 8, 4, W.h - 8, C.wall);
    s += rect(W.x - 8, W.y + W.h, W.w + 16, 7, C.wall) + rect(W.x - 8, W.y + W.h + 7, W.w + 16, 3, C.ink, ' opacity="0.12"');
    const box = [W.x - 8, W.y, W.w + 16, W.h + 10];
    svg('window', box, s);
    note('window', box);
}
{
    // The floor, a shade deeper, with a hairline skirting; the window's light lies on it, slanting right.
    let s = `<defs><linearGradient id="l" gradientUnits="userSpaceOnUse" x1="0" y1="404" x2="0" y2="450"><stop offset="0" stop-color="${C.champagne}" stop-opacity="0.7"/><stop offset="1" stop-color="${C.champagne}" stop-opacity="0.15"/></linearGradient></defs>`;
    s += rect(0, 404, 360, 46, C.wall) + rect(0, 402, 360, 2.5, C.ink, ' opacity="0.22"');
    s += poly([[40, 404], [140, 404], [210, 450], [70, 450]], 'url(#l)');
    svg('floor', [0, 402, 360, 48], s);
    note('floor', [0, 402, 360, 48]);
}

/* ---- the balloons ---- */
/**
 * The bunch, back to front: centre, radius, tone, and for the three that stay at the edges once
 * open, where their centre ends (they stand upright there, the string hanging straight down).
 */
const BUNCH = [
    { id: 'b-sage-tl', c: [40, 48], r: 54, tone: 'sage' },
    { id: 'b-champ-top', c: [168, 30], r: 56, tone: 'champagne', stay: [330, 26] },
    { id: 'b-sage-tr', c: [302, 50], r: 54, tone: 'sage' },
    { id: 'b-terra-l', c: [-6, 168], r: 50, tone: 'terra' },
    { id: 'b-ink-l', c: [104, 132], r: 56, tone: 'ink', stay: [26, 44] },
    { id: 'b-rose-m', c: [232, 126], r: 56, tone: 'rose', stay: [352, 196] },
    { id: 'b-champ-r', c: [362, 172], r: 52, tone: 'champagne' },
    { id: 'b-champ-l', c: [52, 254], r: 46, tone: 'champagne' },
    { id: 'b-terra-m', c: [168, 220], r: 52, tone: 'terra' },
    { id: 'b-ink-r', c: [288, 244], r: 50, tone: 'ink' },
    { id: 'b-rose-l', c: [118, 304], r: 36, tone: 'rose' },
    { id: 'b-champ-f', c: [234, 304], r: 38, tone: 'champagne' },
];
/** The egg of a balloon in its own frame: centre at 0, axis down +y, the tie at the bottom. Cubic segments. */
const EGG = [
    ['M', [0, -1.06]],
    ['C', [0.58, -1.06], [1, -0.62], [1, -0.08]],
    ['C', [1, 0.44], [0.52, 0.92], [0.07, 1.06]],
    ['L', [0.15, 1.2]],
    ['L', [-0.15, 1.2]],
    ['L', [-0.07, 1.06]],
    ['C', [-0.52, 0.92], [-1, 0.44], [-1, -0.08]],
    ['C', [-1, -0.62], [-0.58, -1.06], [0, -1.06]],
];
function eggPath(c, r, a, shift = [0, 0]) {
    const T = ([u, v]) => [c[0] + shift[0] + r * (u * Math.cos(a) - v * Math.sin(a)), c[1] + shift[1] + r * (u * Math.sin(a) + v * Math.cos(a))];
    return EGG.map(([cmd, ...ps]) => cmd + ps.map(p => pt(T(p))).join(' ')).join('') + 'Z';
}
/** Points along the egg's outline, to size the layer's box. */
function eggPoints(c, r, a) {
    const out = [];
    for (let i = 0; i < 64; i += 1) {
        const t = (i / 64) * Math.PI * 2;
        const u = Math.sin(t), v = -Math.cos(t) * 1.06;
        out.push([c[0] + r * (u * Math.cos(a) - v * Math.sin(a)), c[1] + r * (u * Math.sin(a) + v * Math.cos(a))]);
    }
    return out;
}
const pivots = {};
BUNCH.forEach((b, i) => {
    const [cx, cy] = b.c, r = b.r;
    // The balloon leans toward its string, a little less than the string slants.
    const a = 0.7 * Math.atan2(-(K[0] - cx), K[1] - cy);
    const tie = [cx - Math.sin(a) * 1.2 * r, cy + Math.cos(a) * 1.2 * r];
    // The string: from the tie to the knot, a slow S, a little different for each.
    const dx = K[0] - tie[0], dy = K[1] - tie[1], len = Math.hypot(dx, dy);
    const nx = -dy / len, ny = dx / len, w = (i % 2 ? 1 : -1) * Math.min(9, len * 0.05);
    const c1 = [tie[0] + dx * 0.33 + nx * w, tie[1] + dy * 0.33 + ny * w], c2 = [tie[0] + dx * 0.68 - nx * w, tie[1] + dy * 0.68 - ny * w];
    const string = `<path d="M${pt(tie)}C${pt(c1)} ${pt(c2)} ${pt(K)}" fill="none" stroke="${C.ink}" stroke-width="1.1" stroke-opacity="0.55" stroke-linecap="round"/>`;
    // The body: one matte, slightly see-through fill; one hard-edged shade crescent on the side away
    // from the window (lower right), made of the egg and the same egg moved up and to the left.
    const body = eggPath(b.c, r, a);
    const shade = body + eggPath(b.c, r * 1.02, a, [-0.2 * r, -0.16 * r]);
    const inner = `<defs><clipPath id="c"><path d="${body}"/></clipPath></defs>` + string + `<path d="${body}" fill="${C[b.tone]}" fill-opacity="0.92"/>` + `<path d="${shade}" fill="${C.ink}" fill-opacity="${b.tone === 'ink' ? 0.3 : 0.13}" fill-rule="evenodd" clip-path="url(#c)"/>`;
    // The box: the egg, the string and the knot, two units of room.
    const all = [...eggPoints(b.c, r, a), tie, c1, c2, K];
    const x0 = Math.floor(Math.min(...all.map(p => p[0])) - 2), y0 = Math.floor(Math.min(...all.map(p => p[1])) - 2);
    const x1 = Math.ceil(Math.max(...all.map(p => p[0])) + 2), y1 = Math.ceil(Math.max(...all.map(p => p[1])) + 2);
    const box = [x0, y0, x1 - x0, y1 - y0];
    svg(b.id, box, inner);
    // Pivot: the knot, so a balloon sways about where its string is held.
    note(b.id, box, [(K[0] - x0) / box[2], (K[1] - y0) / box[3]]);
    pivots[b.id] = { lean: Math.round((-a * 180) / Math.PI * 100) / 100, c: b.c, stay: b.stay };
});

/* ---- the box, drawn where it ends: at the focus, open-ready, 112 across. Ink, a champagne ribbon. ---- */
{
    // Body: deep terracotta, the lid's shadow just under it, the champagne ribbon, and one hard-edged
    // shade over the right half of the front (the side away from the window).
    let s = rect(124, 238, 112, 86, C.deep) + rect(124, 238, 112, 6, C.ink, ' opacity="0.28"');
    s += rect(170, 238, 20, 86, C.champagne);
    s += rect(190, 244, 46, 80, C.ink, ' opacity="0.16"');
    svg('body', [122, 236, 116, 90], s);
    note('body', [122, 236, 116, 90]);
}
{
    // Lid, a little wider than the body, with the ribbon over it and its right half in the same shade;
    // the bow on top: two long pointed loops leaning out, and a small ink knot where the strings meet.
    let s = rect(116, 216, 128, 26, C.deep) + rect(170, 216, 20, 26, C.champagne) + rect(190, 216, 54, 26, C.ink, ' opacity="0.16"');
    const loop = k => `<path d="M180 216C${f(180 + k * 8)} 200 ${f(180 + k * 30)} 186 ${f(180 + k * 44)} 190C${f(180 + k * 50)} 195 ${f(180 + k * 38)} 211 180 216Z" fill="${C.champagne}"/>`;
    s += loop(-1) + loop(1);
    s += rect(174, 208, 12, 11, C.ink, ' rx="2.5"');
    svg('lid', [114, 186, 132, 58], s);
    note('lid', [114, 186, 132, 58]);
}

/* ---- the glow behind the open box: a flat champagne disc in a soft halo of the same colour ---- */
{
    let s = `<defs><radialGradient id="r"><stop offset="0.6" stop-color="${C.champagne}" stop-opacity="0.5"/><stop offset="1" stop-color="${C.champagne}" stop-opacity="0"/></radialGradient></defs>`;
    s += ellipse(180, 250, 150, 150, 'url(#r)') + ellipse(180, 250, 98, 98, C.champagne, ' opacity="0.75"');
    svg('glow', [30, 100, 300, 300], s);
    note('glow', [30, 100, 300, 300]);
}

/* ---- the light out of the open box: a fan from its mouth, fading upward to nothing ---- */
{
    let s = `<defs><linearGradient id="b" gradientUnits="userSpaceOnUse" x1="0" y1="238" x2="0" y2="60"><stop offset="0" stop-color="${C.pale}" stop-opacity="0.95"/><stop offset="0.5" stop-color="${C.pale}" stop-opacity="0.4"/><stop offset="1" stop-color="${C.pale}" stop-opacity="0"/></linearGradient></defs>`;
    s += poly([[128, 238], [232, 238], [292, 60], [68, 60]], 'url(#b)');
    s += poly([[150, 238], [210, 238], [244, 60], [116, 60]], 'url(#b)');
    svg('beam', [68, 60, 224, 178], s);
    note('beam', [68, 60, 224, 178], [0.5, 1]);
}

/* ---- the shadow on the floor under the box ---- */
svg('shadow', [120, 424, 120, 20], ellipse(180, 434, 58, 8, C.ink, ' opacity="0.16"'));
note('shadow', [120, 424, 120, 20]);

/* ---- paper bits: two scatter sources at the box's mouth, and those that have settled on the floor ---- */
svg('bit-a', [176, 230, 8, 10], poly([[177, 231], [183, 232.5], [182.5, 239], [176.5, 238]], C.deep));
note('bit-a', [176, 230, 8, 10]);
svg('bit-b', [176, 230, 8, 10], poly([[176.5, 232], [183.5, 231], [183, 238.5], [177, 239]], C.ink));
note('bit-b', [176, 230, 8, 10]);
{
    // A loose, uneven spill on the floor, never in a row.
    const BITS = [
        [62, 418, 20, 'deep'], [88, 436, -35, 'champagne'], [118, 424, 60, 'rose'], [146, 441, 10, 'sage'],
        [212, 438, -20, 'deep'], [238, 421, 45, 'champagne'], [268, 440, -60, 'rose'], [296, 426, 25, 'sage'],
        [104, 410, 75, 'champagne'], [254, 411, -10, 'deep'], [326, 436, 35, 'champagne'], [36, 440, -45, 'rose'],
    ];
    let s = '';
    for (const [x, y, deg, tone] of BITS) {
        const a = (deg * Math.PI) / 180, w = 3.4, h = 2.2;
        const P = ([u, v]) => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)];
        s += poly([[-w, -h], [w, -h * 0.7], [w * 0.9, h], [-w * 0.8, h * 0.9]].map(P), C[tone]);
    }
    svg('settled', [28, 404, 306, 44], s);
    note('settled', [28, 404, 306, 44]);
}

const area = Object.values(table).reduce((s, t) => s + t.box[2] * t.box[3], 0) / (360 * 450);
process.stdout.write(JSON.stringify({ table, pivots }, null, 0).replace(/\},"/g, '},\n"') + `\narea ${area.toFixed(2)} canvases\n`);
