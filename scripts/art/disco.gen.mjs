// Generator for the "disco" wrapper art: a mirror ball in a 1970s dance hall, as a flat poster.
// Deep violet room, velvet drapes at the sides, a dance floor of square panels in perspective that
// glow magenta, orange and gold, two speaker cabinets and the edge of a DJ booth in front. The
// ball is a disc of small square tiles in three silver tones on dark grout: no shading gradient,
// no highlight. No outline, no filter, no blend mode. The only gradients are alpha fades of one
// colour: the spotlight beam (thinning to nothing along its length), the lamp, the halo, the pool.
// Every colour is in the palette `C`.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas)
// and prints the boxes the definition (src/wrappers/disco.ts) copies.
// Run: node scripts/art/disco.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'disco');
if (!OUT.endsWith('wrappers/disco')) throw new Error('out dir must be public/wrappers/disco');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: three violets for the room, the velvet in two, two warm lights, a cream, three silvers. */
const C = {
    night: '#170833',
    violet: '#2B1055',
    plum: '#4A1D7A',
    velvet: '#9C1F6E',
    magenta: '#E0338F',
    orange: '#F2762E',
    gold: '#F2B53A',
    cream: '#FFF4D6',
    silver: '#E9E6F2',
    steel: '#A7A3C2',
    slate: '#5E5A86',
};

const f = n => String(Math.round(n * 100) / 100);
const pt = ([x, y]) => `${f(x)} ${f(y)}`;
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(pt).join('L')}Z" fill="${fill}"${extra}/>`;
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${extra}/>`;
const circle = (cx, cy, r, fill, extra = '') => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra}/>`;
const boxes = {};
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    boxes[name] = box;
    writeFileSync(join(OUT, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
}
/** A quad pulled toward its centre by `k` (1 = as is): panels and tiles with a seam of grout between. */
function shrink(pts, k) {
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    return pts.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);
}
/** A fixed hash of two integers to 0..1: the same art on every run. */
const hash = (a, b) => {
    let h = Math.imul(a * 374761393 + b * 668265263 + 1013904223, 1274126177);
    h ^= h >>> 13;
    h = Math.imul(h, 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** A four-ray glint: thin rays, a little longer up and down. */
const glint = (x, y, k, fill, extra = '') => poly([[x, y - k * 1.25], [x + k * 0.2, y - k * 0.2], [x + k, y], [x + k * 0.2, y + k * 0.2], [x, y + k * 1.25], [x - k * 0.2, y + k * 0.2], [x - k, y], [x - k * 0.2, y - k * 0.2]], fill, extra);

/* Where things are. */
const B = [180, 118]; // the ball's centre
const R = 60; // its radius
const WALL = 262; // where the back wall meets the floor
const V = [180, 150]; // where the floor's seams meet
const S = [38, 52]; // the mouth of the spotlight, top left
const AIM = (Math.atan2(B[1] - S[1], B[0] - S[0]) * 180) / Math.PI; // the beam's turn when it lies on the ball

/* ---- the floor's panels, shared by the room (unlit) and the two lit layers ---- */
const FLOOR_BOTTOM = 470;
const rowsY = (() => {
    const zEnd = (WALL - V[1]) / (FLOOR_BOTTOM - V[1]);
    const n = 6;
    return Array.from({ length: n + 1 }, (_, k) => V[1] + (WALL - V[1]) / (1 - (k * (1 - zEnd)) / n));
})();
const COL = 44; // a panel's width along the wall's foot
const xAt = (xw, y) => V[0] + (xw - V[0]) * ((y - V[1]) / (WALL - V[1]));
const panels = [];
for (let r = 0; r < rowsY.length - 1; r += 1) {
    for (let c = -5; c <= 5; c += 1) {
        const x0 = V[0] + (c - 0.5) * COL, x1 = V[0] + (c + 0.5) * COL;
        const y0 = rowsY[r], y1 = rowsY[r + 1];
        const q = [[xAt(x0, y0), y0], [xAt(x1, y0), y0], [xAt(x1, y1), y1], [xAt(x0, y1), y1]];
        if (q[1][0] < -10 || q[0][0] > 370) continue;
        panels.push({ r, c, q });
    }
}
const LIT = [C.magenta, C.gold, C.orange];
/** The lit picture of one set of panels (the two sets make a checker and breathe against each other). */
function litFloor(set) {
    let s = '';
    for (const { r, c, q } of panels) {
        if ((((r + c) % 2) + 2) % 2 !== set) continue;
        const col = LIT[(((c - r) % 3) + 3) % 3];
        s += poly(shrink(q, 0.9), col) + poly(shrink(q, 0.5), C.cream, ' opacity="0.3"');
    }
    return s;
}

/* ---- room: the wall in violet with a 1970s sunburst behind the ball, the unlit floor, the ceiling ---- */
{
    let s = rect(0, 0, 360, 450, C.violet);
    // The sunburst: broad wedges from the ball's centre, every other one a shade lighter.
    const N = 22;
    for (let i = 0; i < N; i += 2) {
        const a0 = (i / N) * Math.PI * 2 + 0.06, a1 = ((i + 1) / N) * Math.PI * 2 + 0.06, L = 420;
        s += poly([B, [B[0] + Math.cos(a0) * L, B[1] + Math.sin(a0) * L], [B[0] + Math.cos(a1) * L, B[1] + Math.sin(a1) * L]], C.plum, ' opacity="0.5"');
    }
    // A skirting of night along the wall's foot.
    s += rect(0, WALL - 12, 360, 12, C.night, ' opacity="0.7"');
    // The floor: night under everything, the panels unlit.
    s += rect(0, WALL, 360, 450 - WALL, C.night);
    for (const { q } of panels) s += poly(shrink(q, 0.9), C.plum);
    // The ceiling.
    s += rect(0, 0, 360, 16, C.night);
    svg('room', [0, 0, 360, 450], s);
}

/* ---- the floor's two lit sets ---- */
svg('floor-a', [0, WALL, 360, 450 - WALL], litFloor(0));
svg('floor-b', [0, WALL, 360, 450 - WALL], litFloor(1));

/* ---- a pool of light on the floor under the ball ---- */
{
    const [cx, cy, rx, ry] = [180, 336, 130, 38];
    svg('pool', [cx - rx, cy - ry, 2 * rx, 2 * ry], `<defs><radialGradient id="p"><stop offset="0" stop-color="${C.cream}" stop-opacity="0.55"/><stop offset="0.5" stop-color="${C.gold}" stop-opacity="0.22"/><stop offset="1" stop-color="${C.gold}" stop-opacity="0"/></radialGradient></defs><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#p)"/>`);
}

/* ---- the halo round the ball once it is lit ---- */
{
    const H = 118;
    svg('halo', [B[0] - H, B[1] - H, 2 * H, 2 * H], `<defs><radialGradient id="h"><stop offset="0.4" stop-color="${C.cream}" stop-opacity="0.5"/><stop offset="0.62" stop-color="${C.gold}" stop-opacity="0.2"/><stop offset="1" stop-color="${C.gold}" stop-opacity="0"/></radialGradient></defs>${circle(B[0], B[1], H, 'url(#h)')}`);
}

/* ---- the spotlight's beam: drawn level, from its source to the right; the stage turns it about the source ---- */
{
    const L = 250, w0 = 4, w1 = 44;
    const grad = (id, a) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${S[0]}" y1="0" x2="${S[0] + L}" y2="0"><stop offset="0" stop-color="${C.cream}" stop-opacity="${a}"/><stop offset="0.6" stop-color="${C.gold}" stop-opacity="${f(a * 0.4)}"/><stop offset="1" stop-color="${C.gold}" stop-opacity="0"/></linearGradient>`;
    let s = `<defs>${grad('a', 0.42)}${grad('b', 0.4)}</defs>`;
    s += poly([[S[0], S[1] - w0], [S[0] + L, S[1] - w1], [S[0] + L, S[1] + w1], [S[0], S[1] + w0]], 'url(#a)');
    s += poly([[S[0], S[1] - 1.5], [S[0] + L, S[1] - w1 * 0.4], [S[0] + L, S[1] + w1 * 0.4], [S[0], S[1] + 1.5]], 'url(#b)');
    svg('beam', [S[0], S[1] - w1, L, 2 * w1], s);
}

/* ---- the lamp lit: a small glow at the spotlight's mouth ---- */
{
    const r = 18;
    svg('lamp', [S[0] - r, S[1] - r, 2 * r, 2 * r], `<defs><radialGradient id="l"><stop offset="0" stop-color="${C.cream}" stop-opacity="0.95"/><stop offset="0.3" stop-color="${C.cream}" stop-opacity="0.6"/><stop offset="1" stop-color="${C.gold}" stop-opacity="0"/></radialGradient></defs>${circle(S[0], S[1], r, 'url(#l)')}${circle(S[0], S[1], 4.5, C.cream)}`);
}

/* ---- velvet drapes at the sides: gathered by a gold tie, spreading again to the floor ---- */
{
    /** The drape's inner edge at height y, from the outer edge (0). */
    const edge = y => {
        const tie = 236;
        if (y <= tie) {
            const t = (y - 16) / (tie - 16);
            return 74 - 40 * (t * t * (3 - 2 * t));
        }
        const t = (y - tie) / (450 - tie);
        return 34 + 30 * Math.sin((t * Math.PI) / 2);
    };
    const ys = Array.from({ length: 44 }, (_, i) => 16 + (i * (450 - 16)) / 43);
    /** The strip between fractions s0 and s1 of the width. */
    const strip = (s0, s1, fill) => poly([...ys.map(y => [edge(y) * s0, y]), ...ys.slice().reverse().map(y => [edge(y) * s1, y])], fill);
    let s = strip(-0.1, 1, C.velvet);
    for (const [a, b, col] of [[0.16, 0.3, C.magenta], [0.44, 0.56, C.plum], [0.66, 0.8, C.magenta], [0.9, 1, C.plum]]) s += strip(a, b, col);
    // The hem: a scalloped edge where the cloth meets the floor.
    // The tie: a gold band across the waist and a short tassel.
    const tieY = 236, tw = edge(tieY);
    s += poly([[-4, tieY - 6], [tw + 4, tieY - 4], [tw + 4, tieY + 4], [-4, tieY + 6]], C.gold);
    s += poly([[tw - 4, tieY + 4], [tw + 2, tieY + 4], [tw + 6, tieY + 30], [tw - 8, tieY + 30]], C.gold) + rect(tw - 8, tieY + 26, 14, 4, C.orange);
    // A valance along the top: a band of velvet with a gold cord under it.
    s += rect(-4, 16, 80, 14, C.velvet) + rect(-4, 30, 80, 3, C.gold);
    const l = `<g>${s}</g>`;
    svg('drape-l', [0, 16, 82, 434], l);
    // The right drape is the left one mirrored about the middle of the canvas.
    svg('drape-r', [278, 16, 82, 434], `<g transform="translate(360 0) scale(-1 1)">${s}</g>`);
}

/* ---- the rig: a truss across the ceiling, two spotlights, the ball's rod ---- */
{
    let s = rect(0, 16, 360, 9, C.slate) + rect(0, 16, 360, 2, C.steel);
    // The rod and its cap.
    s += rect(B[0] - 1.5, 25, 3, B[1] - R - 25 + 2, C.steel) + rect(B[0] - 7, B[1] - R - 4, 14, 6, C.slate, ' rx="2"');
    /** A spotlight hanging from the truss at x, its mouth at m, aimed along the angle a (radians). */
    const can = (x, m, a, mouth) => {
        const [ux, uy] = [Math.cos(a), Math.sin(a)], [nx, ny] = [-uy, ux];
        const back = [m[0] - ux * 26, m[1] - uy * 26];
        const P = (p, along, across) => [p[0] + ux * along + nx * across, p[1] + uy * along + ny * across];
        let c = poly([[x - 3, 25], [x + 3, 25], [x + 2, 40], [x - 2, 40]], C.slate);
        c += poly([P(back, 0, -7), P(back, 22, -9), P(back, 22, 9), P(back, 0, 7)], C.slate);
        c += poly([P(back, 0, -7), P(back, 22, -9), P(back, 22, -3), P(back, 0, -2)], C.steel);
        c += poly([P(back, 21, -10), P(back, 26, -10), P(back, 26, 10), P(back, 21, 10)], mouth);
        return c;
    };
    const a = (AIM * Math.PI) / 180;
    s += can(S[0] - 6, S, a, C.steel);
    s += can(360 - S[0] + 6, [360 - S[0], S[1]], Math.PI - a, C.slate);
    svg('rig', [0, 16, 360, B[1] - R - 14], s);
}

/* ---- speaker cabinets on the floor at the sides, in front of the drapes ---- */
{
    const W = 60, TOP = 338;
    const cab = (x) => {
        let s = rect(x, TOP, W, 450 - TOP + 4, C.night, ' rx="3"') + rect(x, TOP, W, 3, C.plum);
        const cx = x + W / 2;
        // The big cone below, the small horn above: one column.
        s += circle(cx, 408, 23, C.slate) + circle(cx, 408, 19, C.night) + circle(cx, 408, 14, C.plum) + circle(cx, 408, 5.5, C.slate);
        s += rect(cx - 15, 354, 30, 16, C.slate, ' rx="8"') + rect(cx - 10, 357.5, 20, 9, C.night, ' rx="4.5"');
        return s;
    };
    svg('spk-l', [10, TOP, W, 450 - TOP], cab(10));
    svg('spk-r', [360 - 10 - W, TOP, W, 450 - TOP], cab(360 - 10 - W));
}

/* ---- the edge of the DJ booth across the foot of the frame, its front in three warm stripes ---- */
{
    const x0 = 92, x1 = 268, top = 418;
    let s = poly([[x0, top], [x1, top], [x1 + 4, 450], [x0 - 4, 450]], C.night);
    s += rect(x0 - 2, top - 3, x1 - x0 + 4, 4, C.steel, ' rx="2"');
    // A curved 1970s stripe: three bands that sweep up in the middle.
    const band = (y, h, col) => `<path d="M${x0} ${y + 10}C${x0 + 50} ${y + 10} ${x0 + 60} ${y} ${f((x0 + x1) / 2)} ${y}C${x1 - 60} ${y} ${x1 - 50} ${y + 10} ${x1} ${y + 10}L${x1} ${y + 10 + h}C${x1 - 50} ${y + 10 + h} ${x1 - 60} ${y + h} ${f((x0 + x1) / 2)} ${y + h}C${x0 + 60} ${y + h} ${x0 + 50} ${y + 10 + h} ${x0} ${y + 10 + h}Z" fill="${col}"/>`;
    s += band(424, 4, C.magenta) + band(430, 4, C.orange) + band(436, 4, C.gold);
    svg('booth', [x0 - 4, top - 3, x1 - x0 + 8, 450 - top + 3], s);
}

/* ---- the spots the ball throws: small squares on a fan below and beside the ball ---- */
const SPOTS = { r0: 78, r1: 300, a0: -22, a1: 202 };
{
    let s = '';
    let n = 0;
    const rings = 9;
    for (let k = 0; k < rings; k += 1) {
        const rr = SPOTS.r0 + ((SPOTS.r1 - SPOTS.r0) * (k + 0.5)) / rings;
        const count = Math.round(7 + rr / 15);
        for (let j = 0; j < count; j += 1) {
            const jitterA = (hash(k, j) - 0.5) * 0.8, jitterR = (hash(j, k + 50) - 0.5) * 18;
            const deg = SPOTS.a0 + ((SPOTS.a1 - SPOTS.a0) * (j + 0.5 + jitterA)) / count;
            const a = (deg * Math.PI) / 180, r = rr + jitterR;
            const x = B[0] + Math.cos(a) * r, y = B[1] + Math.sin(a) * r;
            if (y < 26 || y > 438 || x < -36 || x > 396) continue;
            const size = 1.5 + r / 150 + hash(k + 9, j) * 1.1;
            const h = hash(j + 3, k + 7);
            const col = h < 0.74 ? C.cream : h < 0.88 ? C.gold : C.silver;
            const [ux, uy] = [Math.cos(a), Math.sin(a)];
            // A small square, a little longer along the ray, as a spot thrown at a slant is.
            const L = size * 1.15, W = size * 0.85;
            const P = (along, across) => [x + ux * along - uy * across, y + uy * along + ux * across];
            s += poly([P(-L, -W), P(L, -W), P(L, W), P(-L, W)], col, h < 0.3 ? ' opacity="0.75"' : '');
            n += 1;
        }
    }
    const box = [-40, 20, 440, 424];
    svg('spots', box, s);
    console.log(`spots: ${n}`);
}

/* ---- the mirror ball: rows of square tiles over a disc of dark grout ---- */
const tiles = [];
{
    const rows = 15;
    for (let i = 0; i < rows; i += 1) {
        const p0 = -90 + (180 * i) / rows, p1 = -90 + (180 * (i + 1)) / rows;
        const pm = ((p0 + p1) / 2) * (Math.PI / 180);
        const around = Math.max(4, Math.round(30 * Math.cos(pm)));
        const step = 360 / around, off = (i % 2) * step * 0.5;
        for (let j = 0; j < around; j += 1) {
            const l0 = -180 + off + j * step, l1 = l0 + step;
            if (l1 <= -90 || l0 >= 90) continue;
            const L0 = Math.max(-90, l0), L1 = Math.min(90, l1);
            const P = (lat, lon) => {
                const a = (lat * Math.PI) / 180, b = (lon * Math.PI) / 180;
                return [B[0] + R * Math.cos(a) * Math.sin(b), B[1] + R * Math.sin(a)];
            };
            const q = [P(p0, L0), P(p0, L1), P(p1, L1), P(p1, L0)];
            const w = Math.abs(q[1][0] - q[0][0]) + Math.abs(q[2][0] - q[3][0]);
            if (w < 1.2) continue;
            const cx = (q[0][0] + q[2][0]) / 2, cy = (q[0][1] + q[2][1]) / 2;
            tiles.push({ i, j, q, cx, cy });
        }
    }
    let s = circle(B[0], B[1], R + 1.5, C.night);
    for (const t of tiles) {
        const h = hash(t.i + 11, t.j + 23);
        const col = h < 0.4 ? C.steel : h < 0.72 ? C.silver : C.slate;
        s += poly(shrink(t.q, 0.84), col);
    }
    svg('ball', [B[0] - R - 2, B[1] - R - 2, 2 * R + 4, 2 * R + 4], s);
    console.log(`tiles: ${tiles.length}`);
}

/* ---- the ball's flashes: three groups of tiles lit cream, a wave across the ball away from the lamp ---- */
{
    const wave = (k) => {
        let s = '';
        for (const t of tiles) {
            // Distance along the beam's direction across the ball, 0..1 from the lamp's side to the far side.
            const d = ((t.cx - B[0]) * 0.9 + (t.cy - B[1]) * 0.42) / (R * 1.0) * 0.5 + 0.5;
            const band = Math.min(2, Math.max(0, Math.floor(d * 3)));
            if (band !== k) continue;
            if (hash(t.i + 101, t.j + 7 * k) > 0.62) continue;
            s += poly(shrink(t.q, 0.84), C.cream);
        }
        // Two small glints on the brightest tiles of the group.
        const picks = tiles.filter(t => {
            const d = ((t.cx - B[0]) * 0.9 + (t.cy - B[1]) * 0.42) / R * 0.5 + 0.5;
            return Math.floor(d * 3) === k && Math.hypot(t.cx - B[0], t.cy - B[1]) < R * 0.8;
        });
        for (const m of [0.25, 0.75]) {
            const t = picks[Math.floor(picks.length * m)];
            if (t) s += glint(t.q[0][0], t.q[0][1], 7, C.cream);
        }
        return s;
    };
    for (const [k, name] of [[0, 'flash-a'], [1, 'flash-b'], [2, 'flash-c']]) svg(name, [B[0] - R - 8, B[1] - R - 10, 2 * R + 16, 2 * R + 20], wave(k));
}

/* ---- sparkle: one small glint, scattered once from just under the ball ---- */
svg('sparkle', [176, 186, 8, 10], glint(180, 191, 4, C.cream));

for (const [k, v] of Object.entries(boxes)) console.log(`${k}: [${v.join(', ')}]`);
console.log(`beam aim: ${f(AIM)}`);
