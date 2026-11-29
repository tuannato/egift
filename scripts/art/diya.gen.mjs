// Generator for the "diya" wrapper art: river steps (a ghat) at dusk on Diwali, seen from a boat on
// the river: the stone steps come down to the water between two plastered bastions, plain flat
// rooftops stand along the top against a sky that still holds the last light, a marigold garland
// with mango leaves hangs across the top of the frame. Clay oil lamps stand on the steps in five
// groups; each group's flames, with their warm pool, are their own layer, and so is each group's
// reflection on the water. Flat gouache shapes; the only gradients are the sky, the water and alpha
// fades of light. No outline art, no filter, no blend mode. Every colour is in the palette `C`.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas).
// Run: node scripts/art/diya.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'diya');
if (!OUT.endsWith('wrappers/diya')) throw new Error('out dir must be public/wrappers/diya');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: two night violets, the dusk rose, two river teals, sandstone in light and shade,
   terracotta, marigold orange and yellow, the flame's cream, the mango leaf's green. */
const C = {
    night: '#1C1433',
    violet: '#3A2A5C',
    rose: '#B8587A',
    teal: '#1F6B72',
    tealDeep: '#113C47',
    stone: '#D19D7E',
    stoneLo: '#6E4459',
    clay: '#B04A2C',
    marigold: '#F28A22',
    yellow: '#FFC640',
    cream: '#FFF0C8',
    leaf: '#2E7A4E',
};

const f = n => String(Math.round(n * 100) / 100);
/** One decimal: for the many small shapes (marigold heads, strokes of reflection). */
const f1 = n => String(Math.round(n * 10) / 10);
const pt = ([x, y]) => `${f(x)} ${f(y)}`;
const pt1 = ([x, y]) => `${f1(x)} ${f1(y)}`;
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(pt).join('L')}Z" fill="${fill}"${extra}/>`;
const path = (d, fill, extra = '') => `<path d="${d}" fill="${fill}"${extra}/>`;
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${extra}/>`;
const circle = (cx, cy, r, fill, extra = '') => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra}/>`;
const ellipse = (cx, cy, rx, ry, fill, extra = '') => `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}"${extra}/>`;
const stop = (o, c, a) => `<stop offset="${f(o)}" stop-color="${c}" stop-opacity="${f(a)}"/>`;
const op = a => ` opacity="${f(a)}"`;
const BOXES = {};
const ORIGINS = {};
function svg(name, box, inner) {
    const [x, y, w, h] = box.map(v => Math.round(v));
    BOXES[name] = [x, y, w, h];
    writeFileSync(join(OUT, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
    return [x, y, w, h];
}
/** A fixed run of numbers in 0..1 from a seed: the art is the same on every run. */
function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let z = a;
        z = Math.imul(z ^ (z >>> 15), z | 1);
        z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
        return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
    };
}
/** A marigold head: a ruffled rosette (lobes of uneven depth), with one shade shape on its lower side. */
function marigold(cx, cy, r, fill, shade, seed) {
    const rnd = seeded(seed);
    const n = 11;
    const rot = rnd() * Math.PI;
    const pts = [];
    for (let i = 0; i < n * 2; i += 1) {
        const a = rot + (i / (n * 2)) * Math.PI * 2;
        const rr = i % 2 === 0 ? r * (0.98 + rnd() * 0.08) : r * (0.74 + rnd() * 0.08);
        pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
    // Lobes as quadratic bumps through the deep points.
    let d = `M${pt1(pts[1])}`;
    for (let i = 1; i < pts.length; i += 2) d += `Q${pt1(pts[(i + 1) % pts.length])} ${pt1(pts[(i + 2) % pts.length])}`;
    let s = path(d + 'Z', fill);
    s += path(`M${f1(cx - r * 0.82)} ${f1(cy + r * 0.05)}Q${f1(cx)} ${f1(cy + r * 0.5)} ${f1(cx + r * 0.82)} ${f1(cy + r * 0.05)}Q${f1(cx + r * 0.6)} ${f1(cy + r * 0.86)} ${f1(cx)} ${f1(cy + r * 0.9)}Q${f1(cx - r * 0.6)} ${f1(cy + r * 0.86)} ${f1(cx - r * 0.82)} ${f1(cy + r * 0.05)}Z`, shade);
    s += `<circle cx="${f1(cx + r * 0.05)}" cy="${f1(cy - r * 0.08)}" r="${f1(r * 0.22)}" fill="${shade}" opacity="0.7"/>`;
    return s;
}
/** A mango leaf hanging from (x, y), pointing down and a little to `lean`: one face, its midrib, a shade half. */
function mangoLeaf(x, y, len, lean) {
    const w = len * 0.2;
    const tip = [x + lean, y + len];
    const d = `M${f(x)} ${f(y)}Q${f(x - w * 1.3)} ${f(y + len * 0.45)} ${pt(tip)}Q${f(x + w * 1.3 + lean * 0.4)} ${f(y + len * 0.45)} ${f(x)} ${f(y)}Z`;
    const half = `M${f(x)} ${f(y)}Q${f(x + w * 1.3 + lean * 0.4)} ${f(y + len * 0.45)} ${pt(tip)}Q${f(x + lean * 0.5 + w * 0.1)} ${f(y + len * 0.5)} ${f(x)} ${f(y)}Z`;
    return path(d, C.leaf) + path(half, C.night, op(0.28)) + `<path d="M${f(x)} ${f(y)}Q${f(x + lean * 0.45)} ${f(y + len * 0.5)} ${pt(tip)}" fill="none" stroke="${C.night}" stroke-width="0.8" stroke-opacity="0.35"/>`;
}

/* ---- the plan of the picture ---- */
/** The steps run between the bastions; the tops of the risers, from the top step down to the water. */
const SX0 = 46, SX1 = 314;
const RISERS = [12, 14, 15, 17, 19, 21, 24, 28];
const Y = [172];
for (const h of RISERS) Y.push(Y[Y.length - 1] + h);
const WATER = Y[RISERS.length];
const treadH = k => 3 + k * 0.55;
/** Where a lamp on step k stands. */
const seat = k => Y[k] + treadH(k) * 0.8;

/** The lamp stand at the focus: a terracotta column on a foot, three trays and a cup at the top, all holding lamps. */
const STAND = { x: 180, foot: seat(4), trays: [[212, 42, 5], [184, 32, 4], [157, 22, 3]], cup: 133 };
/** Lamps along one step: [x, spout side]. Spouts never face each other, so no two wicks cross. */
const row = (k, s, list) => list.map(([x, dir]) => ({ x, base: seat(k), dir, s }));
/** The lamps of the stand: on each tray, spread across it, the left ones spouting left; one in the cup on top. */
const standLamps = () => {
    const out = [];
    for (const [y, r, n] of STAND.trays) {
        for (let i = 0; i < n; i += 1) {
            const x = STAND.x - r * 0.72 + (n === 1 ? r * 0.72 : (i * r * 1.44) / (n - 1));
            out.push({ x, base: y - 1, dir: x < STAND.x - 1 ? -1 : 1, s: 0.8 });
        }
    }
    out.push({ x: STAND.x, base: STAND.cup, dir: 1, s: 0.92 });
    return out;
};
/** The five groups of lamps, in the order they are lit. The last, the stand, is at the focus. */
const GROUPS = [
    { id: 'lamps-1', s: 1.1, lamps: row(6, 1.1, [[72, -1], [92, -1], [113, 1], [133, 1]]) },
    { id: 'lamps-2', s: 1.08, lamps: row(5, 1.08, [[230, -1], [250, 1], [270, 1], [290, 1]]) },
    { id: 'lamps-3', s: 1.0, lamps: row(2, 1.0, [[64, -1], [83, -1], [102, 1], [121, 1]]) },
    { id: 'lamps-4', s: 0.98, lamps: row(1, 0.98, [[234, -1], [253, 1], [271, 1], [290, 1]]) },
    { id: 'lamps-5', s: 1.15, stand: true, lamps: standLamps() },
];

/** One clay lamp, side view: a shallow bowl, a pinched spout to one side, oil in the cup. Returns art and where the flame stands. */
function diya(x, base, dir, s) {
    const yr = base - 6 * s;
    const hw = 8 * s;
    let a = '';
    // A little shadow on what it stands on.
    a += ellipse(x, base + 0.4, hw + 1.5, 1.6 * s, C.night, op(0.35));
    // The spout first, then the bowl over its root.
    a += poly([[x + dir * 4 * s, yr - 0.4 * s], [x + dir * 11.5 * s, yr - 2.4 * s], [x + dir * 6.5 * s, yr + 2.8 * s]], C.clay);
    a += path(`M${f(x - hw)} ${f(yr)}Q${f(x - hw * 0.92)} ${f(base + 0.6)} ${f(x)} ${f(base)}Q${f(x + hw * 0.92)} ${f(base + 0.6)} ${f(x + hw)} ${f(yr)}Z`, C.clay);
    // One shade shape: the underside of the bowl.
    a += path(`M${f(x - hw * 0.9)} ${f(yr + 2.6 * s)}Q${f(x)} ${f(yr + 4.4 * s)} ${f(x + hw * 0.9)} ${f(yr + 2.6 * s)}Q${f(x + hw * 0.62)} ${f(base + 0.2)} ${f(x)} ${f(base)}Q${f(x - hw * 0.62)} ${f(base + 0.2)} ${f(x - hw * 0.9)} ${f(yr + 2.6 * s)}Z`, C.night, op(0.3));
    // The oil in the cup, and the tip of the wick in the spout.
    a += ellipse(x, yr, hw * 0.94, 1.5 * s, C.stoneLo);
    a += circle(x + dir * 10.2 * s, yr - 2.6 * s, 0.9 * s, C.night);
    return { art: a, flame: [x + dir * 10.6 * s, yr - 3.2 * s], oil: [x, yr, hw * 0.8, 1.2 * s] };
}
/** A flame standing on (fx, fy), `s` its scale: a yellow drop with a cream heart. */
function flame(fx, fy, s, lean = 0) {
    const h = 13 * s, w = 3.1 * s;
    const outer = `M${f(fx - w)} ${f(fy - h * 0.12)}Q${f(fx - w * 1.05)} ${f(fy - h * 0.55)} ${f(fx + lean)} ${f(fy - h)}Q${f(fx + w * 1.05)} ${f(fy - h * 0.55)} ${f(fx + w)} ${f(fy - h * 0.12)}Q${f(fx)} ${f(fy + h * 0.14)} ${f(fx - w)} ${f(fy - h * 0.12)}Z`;
    const h2 = h * 0.56, w2 = w * 0.55;
    const inner = `M${f(fx - w2)} ${f(fy - h2 * 0.15)}Q${f(fx - w2)} ${f(fy - h2 * 0.6)} ${f(fx + lean * 0.5)} ${f(fy - h2)}Q${f(fx + w2)} ${f(fy - h2 * 0.6)} ${f(fx + w2)} ${f(fy - h2 * 0.15)}Q${f(fx)} ${f(fy + h2 * 0.12)} ${f(fx - w2)} ${f(fy - h2 * 0.15)}Z`;
    return path(outer, C.yellow) + path(inner, C.cream);
}

/* ---- sky: night violet high up, the dusk rose and a band of marigold light low behind the roofs.
   Diwali falls on the night of no moon: no moon, a few faint early stars as plain dots. ---- */
{
    const box = [-6, -6, 372, 186];
    let s = `<defs><linearGradient id="k" gradientUnits="userSpaceOnUse" x1="0" y1="-6" x2="0" y2="180">${stop(0, C.night, 1)}${stop(0.4, C.violet, 1)}${stop(0.76, C.rose, 1)}${stop(1, C.marigold, 1)}</linearGradient></defs>`;
    s += rect(-6, -6, 372, 186, 'url(#k)');
    // Long flat bars of evening cloud, lit from below.
    s += rect(-6, 92, 150, 5, C.rose, ' rx="2.5"' + op(0.75)) + rect(40, 101, 90, 3, C.rose, ' rx="1.5"' + op(0.6));
    s += rect(214, 84, 152, 6, C.rose, ' rx="3"' + op(0.7)) + rect(250, 95, 76, 3, C.marigold, ' rx="1.5"' + op(0.45));
    s += rect(120, 120, 120, 3, C.marigold, ' rx="1.5"' + op(0.4));
    const rnd = seeded(7);
    for (let i = 0; i < 14; i += 1) {
        const x = 10 + rnd() * 340, y = 52 + rnd() * 34;
        s += circle(x, y, 0.7 + rnd() * 0.6, C.cream, op(0.35 + rnd() * 0.4));
    }
    svg('sky', box, s);
}

/* ---- town: plain flat-roofed houses along the top of the steps, a far row in violet and a near row
   in the shade of the dusk, a few windows lit. No domes, no spires. ---- */
{
    const box = [-6, 98, 372, 102];
    const rnd = seeded(31);
    let s = '';
    // Far row.
    let x = -6;
    while (x < 366) {
        const w = 20 + rnd() * 30, top = 112 + rnd() * 26;
        s += rect(x, top, w + 1, 200 - top, C.violet);
        if (rnd() < 0.35) s += rect(x + w * 0.2, top - 6, w * 0.35, 6, C.violet);
        x += w;
    }
    // Near row: each house has a parapet slab, sometimes a room on the roof, sometimes a balcony.
    x = 40;
    const near = [];
    while (x < 330) {
        const w = 26 + rnd() * 26, top = 128 + rnd() * 24;
        near.push([x, w, top]);
        x += w + (rnd() < 0.3 ? 4 : 0);
    }
    for (const [hx, w, top] of near) {
        s += rect(hx, top, w, 174 - top, C.stoneLo);
        s += rect(hx - 1.5, top - 2.5, w + 3, 3.5, C.stone, op(0.9));
        if (rnd() < 0.4) {
            const rw = w * (0.3 + rnd() * 0.2);
            s += rect(hx + w - rw - 4, top - 11, rw, 9, C.stoneLo) + rect(hx + w - rw - 5, top - 12.5, rw + 2, 2.2, C.stone, op(0.9));
        }
        // One shade shape: the side of the house away from the light.
        s += rect(hx + w - 4, top + 1, 4, 174 - top - 1, C.night, op(0.25));
        // Windows: a few, placed by hand of the generator, never a grid.
        const rows = Math.floor((174 - top - 10) / 12);
        for (let r = 0; r < rows; r += 1) {
            const n = rnd() < 0.5 ? 1 : 2;
            for (let i = 0; i < n; i += 1) {
                if (rnd() < 0.25) continue;
                const wx = hx + 5 + (i * (w - 16)) / Math.max(1, n - 1) * (n > 1 ? 1 : 0) + (n === 1 ? (w - 16) * rnd() : 0);
                const wy = top + 7 + r * 12;
                const lit = rnd() < 0.28;
                s += rect(wx, wy, 5, 7, lit ? C.yellow : C.night, lit ? op(0.95) : op(0.75));
            }
        }
        if (rnd() < 0.3) s += rect(hx + 3, top + 18, w - 10, 2.2, C.stone, op(0.7));
    }
    svg('town', box, s);
}

/* ---- the ghat: the bastions, the steps and the lamps on them, unlit; a straw parasol on the right. ---- */
const LAMPS = GROUPS.map(g => g.lamps.map(l => ({ ...diya(l.x, l.base, l.dir, l.s), ...l })));
{
    const box = [-6, 124, 372, 210];
    const rnd = seeded(53);
    let s = '';
    // The landing at the top, under the houses.
    s += rect(SX0, 164, SX1 - SX0, 8, C.stone) + rect(SX0, 170, SX1 - SX0, 2, C.night, op(0.25));
    // The steps: a light tread over a shaded riser, deeper toward the water.
    for (let k = 0; k < RISERS.length; k += 1) {
        const y = Y[k], h = RISERS[k], t = treadH(k);
        s += rect(SX0, y, SX1 - SX0, h, C.stoneLo);
        s += rect(SX0, y, SX1 - SX0, t, C.stone);
        // Joints between the blocks of the riser, few and staggered.
        let jx = SX0 + 10 + rnd() * 30;
        while (jx < SX1 - 8) {
            s += rect(jx, y + t + 1, 1.1, h - t - 2, C.night, op(0.3));
            jx += 48 + rnd() * 60;
        }
        // Worn chips in the tread's edge.
        for (let i = 0; i < 2; i += 1) {
            const cx = SX0 + 20 + rnd() * (SX1 - SX0 - 40), cw = 6 + rnd() * 12;
            s += rect(cx, y + t - 1, cw, 1.4, C.stoneLo, op(0.8));
        }
    }
    // The shadow the left bastion lays across the upper steps.
    s += poly([[SX0, 164], [SX0 + 46, 164], [SX0 + 12, 250], [SX0, 262]], C.night, op(0.2));
    // The lowest steps are wet.
    s += rect(SX0, WATER - 12, SX1 - SX0, 12, C.teal, op(0.55)) + rect(SX0, WATER - 12, SX1 - SX0, 1.2, C.stone, op(0.5));
    // Left bastion: plastered terracotta, a stone parapet, one shade face, a recessed panel.
    s += rect(-6, 134, 54, WATER + 10 - 134, C.clay);
    s += rect(-8, 126, 58, 9, C.stone) + rect(-8, 133, 58, 2, C.night, op(0.25));
    s += rect(38, 135, 10, WATER + 10 - 135, C.night, op(0.3));
    s += rect(6, 160, 22, 44, C.stoneLo, op(0.5)) + rect(6, 222, 22, 44, C.stoneLo, op(0.5));
    s += rect(-6, 286, 54, 2.5, C.stone, op(0.7));
    s += rect(-6, WATER - 20, 54, 30, C.tealDeep, op(0.45));
    // Right bastion, lower, with a wooden platform and a straw parasol on it.
    s += rect(314, 204, 58, WATER + 10 - 204, C.clay);
    s += rect(312, 196, 60, 9, C.stone) + rect(312, 203, 60, 2, C.night, op(0.25));
    s += rect(314, 205, 8, WATER + 10 - 205, C.night, op(0.3));
    s += rect(330, 230, 26, 48, C.stoneLo, op(0.5));
    s += rect(314, WATER - 20, 58, 30, C.tealDeep, op(0.45));
    // The platform, the parasol's pole and its canopy: a wide low cone, scalloped, ribs in the shade side.
    s += rect(318, 188, 50, 8, C.stoneLo) + rect(322, 194, 3, 4, C.stoneLo) + rect(360, 194, 3, 4, C.stoneLo);
    s += rect(339.5, 150, 2.4, 40, C.night);
    const cx = 341, ay = 140, l = 286, r = 396, by = 166;
    let scal = `M${l} ${by}`;
    for (let i = 0; i < 11; i += 1) {
        const x0 = l + ((r - l) * i) / 11, x1 = l + ((r - l) * (i + 1)) / 11;
        scal += `Q${f((x0 + x1) / 2)} ${by + 5} ${f(x1)} ${by}`;
    }
    s += path(`M${cx} ${ay}L${l} ${by}${scal.slice(scal.indexOf('Q'))}Z`, C.stone);
    s += poly([[cx, ay], [r, by], [cx + 10, by + 2]], C.stoneLo, op(0.55));
    for (const tx of [300, 318, 364, 382]) s += `<path d="M${cx} ${ay}L${tx} ${by + 1}" stroke="${C.stoneLo}" stroke-width="0.9" stroke-opacity="0.6"/>`;
    // A basket of marigolds and two clay water pots by the parasol and at the top of the steps.
    s += path(`M318 188L338 188L335 180L321 180Z`, C.clay) + rect(318, 186, 20, 2, C.night, op(0.3));
    s += marigold(323, 178.5, 4.2, C.marigold, C.clay, 501) + marigold(331, 177.5, 4.4, C.yellow, C.marigold, 502) + marigold(327, 174.5, 3.8, C.marigold, C.clay, 503);
    const pot = (px, py, pr) => circle(px, py - pr, pr, C.clay) + path(`M${f(px - pr)} ${f(py - pr)}A${f(pr)} ${f(pr)} 0 0 0 ${f(px + pr)} ${f(py - pr)}Z`, C.night, op(0.25)) + rect(px - pr * 0.45, py - pr * 2 - 3, pr * 0.9, 3.5, C.clay) + rect(px - pr * 0.6, py - pr * 2 - 3.6, pr * 1.2, 1.4, C.stone, op(0.8));
    s += pot(62, 168, 6.5) + pot(76, 168.5, 5);
    // The lamp stand: a stepped foot, a tapering column with collars, three trays and a cup on top.
    {
        const { x, foot, trays, cup } = STAND;
        s += ellipse(x, foot + 0.5, 26, 2.6, C.night, op(0.35));
        s += poly([[x - 22, foot], [x + 22, foot], [x + 16, foot - 9], [x - 16, foot - 9]], C.clay) + rect(x - 17, foot - 11.5, 34, 2.8, C.stone, op(0.9));
        s += poly([[x + 2, foot], [x + 22, foot], [x + 16, foot - 9], [x + 2, foot - 9]], C.night, op(0.3));
        s += poly([[x - 6.5, foot - 11.5], [x + 6.5, foot - 11.5], [x + 3.4, cup + 2], [x - 3.4, cup + 2]], C.clay);
        s += poly([[x + 1.4, foot - 11.5], [x + 6.5, foot - 11.5], [x + 3.4, cup + 2], [x + 0.8, cup + 2]], C.night, op(0.3));
        for (const [y, r] of trays) {
            // A shallow dish: its underside a low cone into the column, its rim a flat ellipse.
            s += poly([[x - r, y], [x + r, y], [x + 6, y + 9], [x - 6, y + 9]], C.clay);
            s += poly([[x + 2, y], [x + r, y], [x + 6, y + 9], [x + 1.5, y + 9]], C.night, op(0.3));
            s += ellipse(x, y, r, 3, C.stone) + ellipse(x, y + 0.7, r - 3, 1.8, C.stoneLo);
            s += rect(x - 7, y + 9, 14, 2.6, C.stone, op(0.9));
        }
        s += path(`M${x - 8} ${cup - 2}Q${x - 8} ${cup + 4} ${x} ${cup + 4}Q${x + 8} ${cup + 4} ${x + 8} ${cup - 2}Z`, C.clay);
    }
    // The lamps, unlit.
    for (const group of LAMPS) for (const lamp of group) s += lamp.art;
    svg('ghat', box, s);
}

/* ---- water: the river below the steps, teal into deep teal, the steps' dark reflection broken by
   ripples, ripples lit by the dusk, a few marigold heads floating. ---- */
{
    const box = [-6, WATER - 4, 372, 456 - WATER + 4];
    const rnd = seeded(97);
    let s = `<defs><linearGradient id="w" gradientUnits="userSpaceOnUse" x1="0" y1="${WATER}" x2="0" y2="456">${stop(0, C.teal, 1)}${stop(1, C.tealDeep, 1)}</linearGradient></defs>`;
    s += rect(-6, WATER - 4, 372, 456 - WATER + 4, 'url(#w)');
    // The steps upside down, in broken bands.
    s += rect(SX0, WATER - 4, SX1 - SX0, 9, C.tealDeep, op(0.45));
    for (let i = 0; i < 3; i += 1) {
        const y = WATER + 9 + i * 9 + rnd() * 3;
        let x = SX0 + rnd() * 30;
        while (x < SX1 - 10) {
            const w = 14 + rnd() * 46;
            s += rect(x, y, Math.min(w, SX1 - x), 2.6 - i * 0.5, C.tealDeep, ' rx="1"' + op(0.5 - i * 0.12));
            x += w + 14 + rnd() * 40;
        }
    }
    // The bastions' terracotta, broken.
    for (const [x0, x1] of [[-6, 48], [314, 366]]) {
        for (let i = 0; i < 6; i += 1) {
            const y = WATER + 4 + i * 6;
            s += rect(x0 + rnd() * 8, y, x1 - x0 - rnd() * 16, 2.6, C.clay, op(0.42 - i * 0.05));
        }
    }
    // Ripples catching the dusk.
    for (let i = 0; i < 46; i += 1) {
        const y = WATER + 44 + rnd() * (450 - WATER - 44);
        const w = 8 + rnd() * 34;
        const x = -6 + rnd() * 372;
        s += rect(x, y, w, 1.4, i % 3 === 0 ? C.stone : C.rose, ' rx="0.7"' + op(0.22 + rnd() * 0.25));
    }
    // Marigold heads floating, each with a short broken reflection.
    for (const [x, y, r, c, seed] of [[150, 352, 4.6, C.marigold, 11], [312, 372, 4.2, C.yellow, 12], [40, 404, 5, C.yellow, 13], [208, 440, 5.4, C.marigold, 14], [118, 436, 4.4, C.marigold, 15]]) {
        s += rect(x - r, y + r * 0.8, r * 2, 1.2, c, op(0.4)) + rect(x - r * 0.6, y + r * 0.8 + 3, r * 1.2, 1.1, c, op(0.25));
        s += marigold(x, y, r, c, c === C.yellow ? C.marigold : C.clay, seed);
    }
    svg('water', box, s);
}

/* ---- warm: the light of all the lamps on the whole scene, an alpha wash brought up during the opening ---- */
{
    const box = [-6, -6, 372, 462];
    const s = `<defs><linearGradient id="a" gradientUnits="userSpaceOnUse" x1="0" y1="-6" x2="0" y2="456">${stop(0, C.marigold, 0)}${stop(0.3, C.marigold, 0.06)}${stop(0.52, C.yellow, 0.2)}${stop(0.72, C.marigold, 0.16)}${stop(1, C.marigold, 0.06)}</linearGradient></defs>` + rect(-6, -6, 372, 462, 'url(#a)');
    svg('warm', box, s);
}

/* ---- halo: the round of warm light that opens over the middle of the steps when the last group is lit ---- */
const FOCUS = [180, 196];
{
    const R = 130;
    const s = `<defs><radialGradient id="h">${stop(0, C.cream, 0.75)}${stop(0.16, C.yellow, 0.6)}${stop(0.45, C.marigold, 0.26)}${stop(1, C.marigold, 0)}</radialGradient></defs>` + ellipse(FOCUS[0], FOCUS[1], R, R * 0.86, 'url(#h)');
    svg('halo', [FOCUS[0] - R, FOCUS[1] - R * 0.86, 2 * R, 2 * R * 0.86], s);
}

/** Bounds of what is drawn, to make tight boxes. */
const bounds = () => {
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    b.add = (x0, y0, x1, y1) => {
        b.x0 = Math.min(b.x0, x0); b.y0 = Math.min(b.y0, y0); b.x1 = Math.max(b.x1, x1); b.y1 = Math.max(b.y1, y1);
    };
    b.box = () => [Math.floor(b.x0), Math.floor(b.y0), Math.ceil(b.x1) - Math.floor(b.x0), Math.ceil(Math.min(b.y1, 456)) - Math.floor(b.y0)];
    return b;
};

/* ---- each group's reflection: a wavering column of broken strokes under each lamp on the steps (one
   broad column for the whole stand), yellow near the top, going to marigold and fading as it goes down ---- */
GROUPS.forEach((g, gi) => {
    const rnd = seeded(200 + gi);
    let s = `<defs><radialGradient id="r">${stop(0, C.yellow, 0.3)}${stop(1, C.yellow, 0)}</radialGradient></defs>`;
    const bb = bounds();
    const floorLamps = g.stand ? [] : LAMPS[gi];
    const columns = [];
    for (let i = 0; i < floorLamps.length; i += 2) {
        const pair = floorLamps.slice(i, i + 2);
        columns.push({ fx: pair.reduce((a, l) => a + l.flame[0], 0) / pair.length, fy: pair[0].flame[1], k: pair[0].s, spread: 1.5 });
    }
    if (g.stand) columns.push({ fx: STAND.x, fy: 214, k: 1.2, spread: 3 });
    for (const { fx, fy, k, spread } of columns) {
        const above = WATER - fy;
        const top = WATER + 3 + above * 0.14;
        const len = 22 + above * 0.46 * (spread > 1 ? 1.3 : 1);
        const phase = rnd() * 6;
        s += ellipse(fx, top + len * 0.45, 8 * k * spread, len * 0.55, 'url(#r)');
        for (let y = top, i = 0; y < top + len; y += 4.6 + i * 0.3 + rnd() * 1.6, i += 1) {
            const t = (y - top) / len;
            const w = (3 + rnd() * 8) * k * spread * (1 - 0.5 * t);
            const dx = Math.sin(phase + t * 11) * (2 + t * 4) + (rnd() - 0.5) * 3;
            const c = t < 0.3 ? (i % 2 ? C.cream : C.yellow) : t < 0.7 ? C.yellow : C.marigold;
            s += `<rect x="${f1(fx + dx - w / 2)}" y="${f1(y)}" width="${f1(w)}" height="1.7" fill="${c}" rx="0.85" opacity="${f(0.95 - 0.6 * t)}"/>`;
        }
        bb.add(fx - 12 * k * spread, top - 2, fx + 12 * k * spread, top + len + 6);
    }
    svg(`refl-${gi + 1}`, bb.box(), s);
    ORIGINS[`refl-${gi + 1}`] = [0.5, 0];
});

/* ---- each group's flames, with the glow of air round each and the warm pool on the step and the riser;
   for the stand, a pool of light on each tray as well ---- */
GROUPS.forEach((g, gi) => {
    const lamps = LAMPS[gi];
    const bb = bounds();
    let s = `<defs><radialGradient id="p">${stop(0, C.yellow, 0.55)}${stop(0.45, C.marigold, 0.24)}${stop(1, C.marigold, 0)}</radialGradient><radialGradient id="q">${stop(0, C.yellow, 0.3)}${stop(1, C.yellow, 0)}</radialGradient><radialGradient id="g">${stop(0, C.cream, 0.6)}${stop(0.45, C.yellow, 0.24)}${stop(1, C.yellow, 0)}</radialGradient></defs>`;
    const glow = (cx, cy, rx, ry, id) => {
        s += ellipse(cx, cy, rx, ry, `url(#${id})`);
        bb.add(cx - rx, cy - ry, cx + rx, cy + ry);
    };
    // A group on a step lights the step round it; the stand lights the step round its foot.
    const xs = g.stand ? [STAND.x - 26, STAND.x + 26] : lamps.map(l => l.x);
    const left = Math.min(...xs), right = Math.max(...xs), low = g.stand ? STAND.foot : lamps[0].base;
    const mid = (left + right) / 2, span = right - left;
    // The light thrown up the riser behind, and the pool on the tread.
    glow(mid, low - 16 * g.s, span / 2 + 20, 20 * g.s, 'q');
    glow(mid, low - 1, span / 2 + 24, 8 * g.s, 'p');
    if (g.stand) for (const [y, r] of STAND.trays) glow(STAND.x, y - 4, r + 12, 12, 'q');
    for (const lamp of lamps) {
        const [fx, fy] = lamp.flame;
        const [ox, oy, orx, ory] = lamp.oil;
        s += ellipse(ox, oy, orx, ory, C.yellow, op(0.85));
        glow(fx, fy - 6 * lamp.s, 11 * lamp.s, 11 * lamp.s, 'g');
        s += flame(fx, fy, lamp.s, (Math.round(lamp.x) % 3) - 1);
    }
    const box = svg(g.id, bb.box(), s);
    // Each group on a step sways and stands up about the line its flames stand on.
    const baseLine = low - 9.2 * g.s;
    ORIGINS[g.id] = [0.5, Math.round(((baseLine - box[1]) / box[3]) * 1000) / 1000];
});

/* ---- the lamps set on the river: a cup of leaf (a small boat) holding a lamp and two marigolds, a
   short reflection under it. Drawn where they end; they start small at the foot of the steps. ---- */
const FLOATS = { 'float-a': [96, 398, 1.15], 'float-b': [232, 380, 1.0], 'float-c': [168, 428, 1.3] };
for (const [name, [x, y, s]] of Object.entries(FLOATS)) {
    const rnd = seeded(name.length * 13 + x);
    let a = `<defs><radialGradient id="g">${stop(0, C.cream, 0.6)}${stop(0.45, C.yellow, 0.26)}${stop(1, C.yellow, 0)}</radialGradient></defs>`;
    // Reflection under it.
    for (let i = 0; i < 5; i += 1) {
        const w = (12 - i * 1.8) * s * (0.8 + rnd() * 0.4);
        a += rect(x + Math.sin(i * 1.7) * 1.8 - w / 2, y + 5 * s + i * 3.4 * s, w, 1.5 * s, i < 2 ? C.yellow : C.marigold, ' rx="0.7"' + op(0.85 - i * 0.15));
    }
    // Glow of the flame.
    a += circle(x + 2 * s, y - 15 * s, 13 * s, 'url(#g)');
    // The leaf cup: a shallow boat, pointed at both ends, a midrib, one shade shape.
    const L = 17 * s, top = y - 4 * s;
    a += path(`M${f(x - L)} ${f(top - 2 * s)}Q${f(x - L * 0.6)} ${f(y + 6 * s)} ${f(x)} ${f(y + 5 * s)}Q${f(x + L * 0.6)} ${f(y + 6 * s)} ${f(x + L)} ${f(top - 2 * s)}Q${f(x)} ${f(top + 2 * s)} ${f(x - L)} ${f(top - 2 * s)}Z`, C.leaf);
    a += path(`M${f(x - L * 0.8)} ${f(top + 1.5 * s)}Q${f(x)} ${f(y + 7 * s)} ${f(x + L * 0.8)} ${f(top + 1.5 * s)}Q${f(x + L * 0.4)} ${f(y + 5.5 * s)} ${f(x)} ${f(y + 5 * s)}Q${f(x - L * 0.4)} ${f(y + 5.5 * s)} ${f(x - L * 0.8)} ${f(top + 1.5 * s)}Z`, C.night, op(0.3));
    // Two marigolds and the lamp in it.
    a += marigold(x - 9 * s, top - 2 * s, 4.4 * s, C.marigold, C.clay, x + 1) + marigold(x + 10 * s, top - 1.6 * s, 4 * s, C.yellow, C.marigold, x + 2);
    const bw = 6 * s;
    a += path(`M${f(x - bw)} ${f(top - 5 * s)}Q${f(x - bw)} ${f(top + 0.5 * s)} ${f(x)} ${f(top + 0.5 * s)}Q${f(x + bw)} ${f(top + 0.5 * s)} ${f(x + bw)} ${f(top - 5 * s)}Z`, C.clay);
    a += poly([[x + 3 * s, top - 5 * s], [x + 9 * s, top - 7 * s], [x + 5 * s, top - 2.5 * s]], C.clay);
    a += ellipse(x, top - 5 * s, bw * 0.9, 1.2 * s, C.yellow, op(0.9));
    a += flame(x + 8.4 * s, top - 7.4 * s, s * 0.92, 0.5);
    const bx = x - L - 2, by = y - 30 * s, bw2 = 2 * L + 4, bh = y + 5 * s + 5 * 3.4 * s + 2 - by;
    svg(name, [bx, by, bw2, bh], a);
}

/* ---- near: a moored boat's bow coming in from the right, a bamboo mooring post on the left ---- */
{
    const box = [-6, 300, 372, 156];
    let s = '';
    // Post: a bamboo pole with lashed bands and a rope going out of the frame.
    s += rect(16, 306, 9, 150, C.stoneLo) + rect(22, 306, 3, 150, C.night, op(0.3));
    for (const y of [318, 352, 396]) s += rect(14.5, y, 12, 3, C.clay);
    s += `<path d="M24 322Q4 336 -8 332" fill="none" stroke="${C.stone}" stroke-width="1.6" stroke-opacity="0.85"/>`;
    s += ellipse(20.5, 446, 14, 2.5, C.tealDeep, op(0.7));
    // The boat: a dark hull rising to a bow on the left, a terracotta stripe at the gunwale,
    // the violet planks inside seen a little from above.
    s += path('M366 418L262 418Q244 416 232 402Q242 430 268 444L366 452Z', C.night);
    s += path('M366 418L262 418Q244 416 232 402Q246 412 264 412L366 410Z', C.violet);
    s += path('M366 421L262 421Q245 419 234 406Q240 418 262 424L366 425Z', C.clay);
    s += rect(296, 412, 3, 6, C.stoneLo) + rect(334, 411, 3, 7, C.stoneLo);
    // Its dark reflection.
    s += path('M366 452L268 444Q258 450 262 456L366 456Z', C.tealDeep, op(0.8));
    svg('near', box, s);
}

/* ---- garland: a string of mango leaves straight across the top, marigolds in two swags over it, a
   pendant in the middle and a strand down each side ---- */
{
    const box = [-6, -6, 372, 138];
    let s = '';
    // The leaves hang from a cord along the very top.
    s += rect(-6, 1, 372, 1.6, C.stoneLo);
    const rnd = seeded(401);
    for (let x = -2, i = 0; x < 366; x += 13 + rnd() * 3, i += 1) s += mangoLeaf(x, 2, 22 + rnd() * 8, (rnd() - 0.5) * 6);
    // Two swags of heads, a little uneven in size, orange and yellow, now and then a deeper one.
    const swag = (x0, y0, x1, y1, sag, seed) => {
        const r2 = seeded(seed);
        let o = '';
        const n = Math.round((x1 - x0) / 10.5);
        for (let i = 0; i <= n; i += 1) {
            const t = i / n;
            const x = x0 + (x1 - x0) * t;
            const y = y0 + (y1 - y0) * t + sag * 4 * t * (1 - t);
            const pick = r2();
            const fill = pick < 0.55 ? C.marigold : C.yellow;
            o += marigold(x, y, 6.2 + r2() * 1.8, fill, fill === C.yellow ? C.marigold : C.clay, seed * 100 + i);
        }
        return o;
    };
    s += swag(-4, 6, 180, 10, 36, 3) + swag(180, 10, 364, 6, 36, 4);
    // Pendant in the middle and the side strands.
    const strand = (x, y0, n, seed) => {
        const r2 = seeded(seed);
        let o = `<path d="M${x} ${y0}L${x} ${y0 + n * 11}" stroke="${C.stoneLo}" stroke-width="1.2"/>`;
        for (let i = 0; i < n; i += 1) {
            const fill = i % 2 ? C.yellow : C.marigold;
            o += marigold(x + (r2() - 0.5) * 1.5, y0 + 6 + i * 11, 5.6 + r2() * 1.2, fill, fill === C.yellow ? C.marigold : C.clay, seed * 100 + i);
        }
        o += mangoLeaf(x - 1, y0 + n * 11 + 2, 14, -3) + mangoLeaf(x + 1, y0 + n * 11 + 2, 13, 3);
        return o;
    };
    s += strand(180, 14, 3, 7) + strand(6, 10, 8, 8) + strand(354, 10, 8, 9);
    svg('garland', box, s);
}

/* ---- spark: the small sparks that fly from the middle group when it takes ---- */
svg('spark', [FOCUS[0] - 4, FOCUS[1] - 4, 8, 8], poly([[FOCUS[0], FOCUS[1] - 4], [FOCUS[0] + 2.6, FOCUS[1]], [FOCUS[0], FOCUS[1] + 4], [FOCUS[0] - 2.6, FOCUS[1]]], C.yellow));

const area = Object.values(BOXES).reduce((a, b) => a + b[2] * b[3], 0) / (360 * 450);
console.log(Object.entries(BOXES).map(([k, b]) => `${k}: [${b.join(', ')}]${ORIGINS[k] ? ` origin [${ORIGINS[k].join(', ')}]` : ''}`).join('\n'));
console.log('files', Object.keys(BOXES).length, 'area', area.toFixed(2), 'canvases');
console.log('waterline', WATER, 'steps', Y.join(' '));
