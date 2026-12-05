// Generator for the "bauhaus" wrapper art: a Swiss / Bauhaus geometric print, pulled on a
// risograph. Flat shapes in brand blues, magenta and black on off-white paper; every ink carries its
// own riso grain (paper specks knocked out of the ink, denser on one side, so each shape has a toner
// fade) and a second ink printed a little off register at low opacity. The official eCash mark is
// copied exactly (path and gradient) and sits on an off-white disc, never touched by magenta, never
// textured.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas).
// Run: node scripts/art/bauhaus.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'bauhaus');
if (!OUT.endsWith('wrappers/bauhaus')) throw new Error('out dir must be public/wrappers/bauhaus');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: paper, black ink, fluorescent magenta, the brand's solid blue, and the mark's three stops
   (two of which, the deep and the middle blue, are also inks of the print). */
const C = {
    paper: '#F2EDE3',
    ink: '#1C1C22',
    magenta: '#E5307E',
    blue: '#01A0E0',
    deep: '#273498',
    mid: '#0074C2',
};

const f = n => String(Math.round(n * 10) / 10);
const boxes = {};
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    boxes[name] = box;
    writeFileSync(join(OUT, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
}

/* Deterministic random numbers, one stream per call site. */
function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Riso grain: `n` specks inside `inside(x, y)` within the bounds, as ONE path of many small squares.
 * `bias(x, y)` in 0..1 is the chance a speck is kept: the toner thins out towards one side.
 */
function grain(seed, n, [x0, y0, x1, y1], inside, fill, opacity, bias = () => 1, size = [0.8, 1.8]) {
    const r = rng(seed);
    let d = '';
    let made = 0;
    for (let tries = 0; made < n && tries < n * 40; tries++) {
        const x = x0 + r() * (x1 - x0);
        const y = y0 + r() * (y1 - y0);
        if (!inside(x, y) || r() > bias(x, y)) continue;
        const s = f(size[0] + r() * (size[1] - size[0]));
        d += `M${f(x)} ${f(y)}h${s}v${s}h-${s}z`;
        made++;
    }
    return `<path d="${d}" fill="${fill}" fill-opacity="${opacity}"/>`;
}

const circle = (cx, cy, r, fill, extra = '') => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra}/>`;
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z" fill="${fill}"${extra}/>`;
const inCircle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
/** Point in triangle. */
const inTri = ([a, b, c]) => (x, y) => {
    const s = (p, q) => (x - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (y - q[1]);
    const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
/** Toner fade: the chance of a speck rises along the direction (dx, dy) across a span. */
const fade = (x0, y0, dx, dy, span, lo = 0.08) => (x, y) => Math.min(1, Math.max(lo, ((x - x0) * dx + (y - y0) * dy) / span));

/* ---- paper: off-white, with sparse black toner dust and a few stray blue specks ---- */
{
    const all = () => true;
    let s = `<rect x="0" y="0" width="360" height="450" fill="${C.paper}"/>`;
    s += grain(11, 700, [0, 0, 360, 450], all, C.ink, 0.22, () => 1, [0.6, 1.4]);
    s += grain(12, 160, [0, 0, 360, 450], all, C.mid, 0.25, () => 1, [0.6, 1.2]);
    svg('paper', [0, 0, 360, 450], s);
}

/* ---- sun: a big mid-blue circle in the top left, cropped by the frame; magenta off register ---- */
{
    const [cx, cy, r] = [64, 92, 118];
    let s = circle(cx + 7, cy + 6, r, C.magenta, ' fill-opacity="0.3"') + circle(cx, cy, r, C.mid);
    s += grain(21, 520, [cx - r, cy - r, cx + r, cy + r], inCircle(cx, cy, r - 1), C.paper, 0.55, fade(cx + r, cy + r, -1, -1, 2.4 * r));
    svg('sun', [-56, -28, 246, 244], s);
}

/* ---- wedge: a big deep-blue triangle rising from the bottom left; solid blue off register ---- */
{
    const T = [[-8, 458], [-8, 236], [178, 458]];
    let s = poly(T.map(([x, y]) => [x + 6, y - 5]), C.blue, ' fill-opacity="0.4"') + poly(T, C.deep);
    s += grain(31, 420, [-8, 236, 178, 458], inTri(T), C.paper, 0.5, fade(-8, 458, 1, -1, 260));
    svg('wedge', [-8, 231, 192, 227], s);
}

/* ---- spire: a tall thin solid-blue triangle down the right edge ---- */
{
    const T = [[284, -8], [368, -8], [368, 236]];
    let s = poly(T.map(([x, y]) => [x - 5, y + 4]), C.deep, ' fill-opacity="0.35"') + poly(T, C.blue);
    s += grain(41, 200, [284, -8, 368, 236], inTri(T), C.paper, 0.5, fade(368, -8, 0, 1, 240));
    svg('spire', [279, -8, 89, 248], s);
}

/* ---- rule: one long black diagonal, corner to corner; magenta a hair off register ---- */
{
    const [ax, ay, bx, by, w] = [26, 446, 346, 30, 7];
    const len = Math.hypot(bx - ax, by - ay);
    const nx = (-(by - ay) / len) * (w / 2), ny = ((bx - ax) / len) * (w / 2);
    const bar = (ox, oy) => [[ax + nx + ox, ay + ny + oy], [bx + nx + ox, by + ny + oy], [bx - nx + ox, by - ny + oy], [ax - nx + ox, ay - ny + oy]];
    const s = poly(bar(3, 3), C.magenta, ' fill-opacity="0.45"') + poly(bar(0, 0), C.ink);
    svg('rule', [20, 25, 332, 427], s);
}

/* ---- ring: the magenta circle that locks in behind the centre, off-centre; deep blue off register ---- */
const MC = [234, 166, 112];
{
    const [cx, cy, r] = MC;
    let s = circle(cx - 6, cy + 5, r, C.deep, ' fill-opacity="0.32"') + circle(cx, cy, r, C.magenta);
    s += grain(51, 560, [cx - r, cy - r, cx + r, cy + r], inCircle(cx, cy, r - 1), C.paper, 0.5, fade(cx - r, cy - r, 1, 1, 2.4 * r));
    svg('ring', [116, 54, 231, 230], s);
}

/* ---- fill: a black half-disc hanging from the top edge; it holds the paper the scattered shapes leave empty ---- */
{
    const [cx, cy, r] = [214, 0, 44];
    let s = `<path d="M${cx - r + 5} ${cy}A${r} ${r} 0 0 0 ${cx + r + 5} ${cy}Z" fill="${C.mid}" fill-opacity="0.4" transform="translate(0 5)"/>`;
    s += `<path d="M${cx - r} ${cy}A${r} ${r} 0 0 0 ${cx + r} ${cy}Z" fill="${C.ink}"/>`;
    s += grain(81, 90, [cx - r, 0, cx + r, r], (x, y) => inCircle(cx, cy, r - 1)(x, y), C.paper, 0.4, fade(cx, 0, 0, 1, r));
    svg('fill', [168, 0, 98, 50], s);
}

/* ---- halo: a black ring printed off register round the closed disc; it lifts away as the print snaps ---- */
{
    const s = `<circle cx="185" cy="210" r="92" fill="none" stroke="${C.ink}" stroke-width="1.6" stroke-opacity="0.85"/>`;
    svg('halo', [92, 117, 186, 186], s);
}

/* ---- quarter: a black quarter-disc in the bottom right, pivoting on the corner; mid blue off register ---- */
{
    const [cx, cy, r] = [366, 456, 176];
    const q = (ox, oy) => `M${f(cx + ox)} ${f(cy + oy)}L${f(cx - r + ox)} ${f(cy + oy)}A${r} ${r} 0 0 1 ${f(cx + ox)} ${f(cy - r + oy)}Z`;
    let s = `<path d="${q(-6, -5)}" fill="${C.mid}" fill-opacity="0.4"/><path d="${q(0, 0)}" fill="${C.ink}"/>`;
    s += grain(61, 380, [cx - r, cy - r, cx, cy], (x, y) => inCircle(cx, cy, r - 1)(x, y) && x < cx && y < cy, C.paper, 0.4, fade(cx - r, cy - r, 1, 1, 1.6 * r));
    svg('quarter', [184, 275, 182, 181], s);
}

/* ---- bits: small deliberate details: a black dot, a small magenta right triangle (its long side parallel to the
   diagonal rule, so it reads as a cut corner, never as a pointer), a blue half-disc cut by the bottom edge ---- */
{
    let s = circle(334, 258, 13, C.blue, ' fill-opacity="0.4"') + circle(331, 261, 13, C.ink);
    const T = [[26, 266], [68, 266], [68, 224]];
    s += poly(T.map(([x, y]) => [x + 3, y - 3]), C.deep, ' fill-opacity="0.35"') + poly(T, C.magenta);
    s += `<path d="M198 452A34 34 0 0 1 266 452Z" fill="${C.blue}"/>`;
    s += grain(71, 60, [198, 418, 266, 452], (x, y) => inCircle(232, 452, 33)(x, y), C.paper, 0.5);
    svg('bits', [24, 192, 326, 260], s);
}

/* ---- disc: the off-white disc that always sits between the mark and any magenta; its blue print a hair off ---- */
const DC = [180, 215, 92];
{
    const [cx, cy, r] = DC;
    const s = circle(cx - 5, cy + 5, r, C.blue, ' fill-opacity="0.45"') + circle(cx, cy, r, C.paper);
    svg('disc', [83, 123, 189, 189], s);
}

/* ---- mark: the official eCash icon (Blue Gradient), path and gradient copied exactly; 112 wide at the centre ---- */
{
    const W = 112;
    const s = W / 226.37;
    const H = 253.53 * s;
    const x = 180 - W / 2, y = 215 - H / 2;
    const box = [Math.round(x * 100) / 100, Math.round(y * 100) / 100, W, Math.round(H * 100) / 100];
    const grad = '<linearGradient id="ecash-blue" x1="40.73" y1="-42.34" x2="163.57" y2="245.29" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#273498"/><stop offset="0.53" stop-color="#0074c2"/><stop offset="1" stop-color="#00abe7"/></linearGradient>';
    const d = 'M58.19,86.51c15.68-9.09,31.51-18.17,47.19-27.26a15,15,0,0,1,15.25,0l23.3,13.34a2.06,2.06,0,0,1,0,3.52l-57,32.83a4.68,4.68,0,0,0-2.34,4.1V140.6a4.45,4.45,0,0,0,2.34,4l23.9,13.78a4.23,4.23,0,0,0,4.54,0l98.49-56.72c16.71-9.68,16.71-37.52,0-47.2l-88.52-51a23.66,23.66,0,0,0-24.48,0l-88.53,51A24.2,24.2,0,0,0,0,75.67c0,34.15.15,68.15,0,102.15a24.22,24.22,0,0,0,12.31,21.26l88.53,51.15a24.4,24.4,0,0,0,24.48,0l88.52-51.15A23.92,23.92,0,0,0,226,177.82V133.41l-105.38,61a15,15,0,0,1-15.25,0l-47-27.27a14.91,14.91,0,0,1-7.62-13.19V99.56a15,15,0,0,1,7.48-13Z';
    svg('mark', box, `<defs>${grad}</defs><path fill-rule="evenodd" fill="url(#ecash-blue)" transform="translate(${box[0]} ${box[1]}) scale(${Math.round(s * 1e5) / 1e5})" d="${d}"/>`);
}

console.log(JSON.stringify(boxes));
