// Generator for the "ecash" wrapper art: a two-ink print of a network, pulled a little off register.
// Ivory stippled paper. Three planes: halftone-dot fields in two corners behind; a turned triangular lattice
// across the middle, its nodes halftone dots, some facets inked flat or screened at different dot sizes; a few
// oversize struts running straight through oversize nodes in front, cropped by the frame. The inks are eCash
// blue and cyan; the cyan plate sits a little off the blue one, and where the two overprint the tone is a
// third, deep blue. One warm ink: the travelling point, its track, one thin ring, and the small node the
// point leaves behind.
// The hero is the official eCash mark, copied exactly (path and gradient): white on a navy disc while closed,
// the blue gradient on clear paper inside a halftone halo once open. It is always in register and never
// textured, turned or cropped.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas), in the art
// gate's own serialisation (scripts/svg-allow.mjs).
// Run: node scripts/art/ecash.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeSvg } from '../svg-allow.mjs';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'ecash');
if (!OUT.endsWith('wrappers/ecash')) throw new Error('out dir must be public/wrappers/ecash');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: paper and its specks, the two inks, their overprint (also the mark's deep stop), the warm ink. */
const C = { paper: '#F5F0E4', speck: '#6F6553', blue: '#0074C2', cyan: '#00ABE7', deep: '#273498', warm: '#FF5A36' };
const W = 360, H = 450, CX = 180, CY = 215;
/** How far the cyan plate sits off the blue one: on the lattice, on the inked facets that overprint, on the front plane. */
const REG = [2.1, 1.5], OREG = [4.4, 3.1], FREG = [3.2, 2.3];
/**
 * Where the travelling point waits, and where it leaves a small node behind: on its own straight line to the centre.
 * The node stands higher than the large front node on the left: two round nodes level either side of the hero
 * read as eyes.
 */
const PT = [300, 68], REST = [264, 112.1];

const f = n => String(Math.round(n * 10) / 10);
const dist = (x, y) => Math.hypot(x - CX, y - CY);
const clamp = v => Math.max(0, Math.min(1, v));
const inFrame = (x, y, m = 12) => x > -m && x < W + m && y > -m && y < H + m;

const boxes = {};
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    boxes[name] = box;
    const { svg: clean, problems } = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
    if (clean === undefined) throw new Error(`${name}: ${problems.join('; ')}`);
    writeFileSync(join(OUT, `${name}.svg`), clean);
}

/* Deterministic random numbers. */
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
const r = rng(21);

/** Paper grain: stipple as ONE path of small squares. */
function grain(n, fill, opacity, size) {
    let d = '';
    for (let i = 0; i < n; i++) {
        const x = r() * W, y = r() * H, s = f(size[0] + r() * (size[1] - size[0]));
        d += `M${f(x)} ${f(y)}h${s}v${s}h-${s}z`;
    }
    return `<path d="${d}" fill="${fill}" fill-opacity="${opacity}"/>`;
}
/** Dots of many sizes: one path a size step, each dot a zero-length stroke with a round cap. */
function dots(list, colour, off = [0, 0], opacity = 1) {
    const by = new Map();
    for (const p of list) {
        if (p.r < 0.3 || !inFrame(p.x, p.y, p.r + 3)) continue;
        const k = Math.round(p.r * 4) / 2;
        by.set(k, (by.get(k) ?? '') + `M${f(p.x + off[0])} ${f(p.y + off[1])}h0`);
    }
    let s = '';
    for (const [k, d] of [...by].sort((a, b) => a[0] - b[0])) s += `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${k}" stroke-linecap="round"${opacity < 1 ? ` stroke-opacity="${opacity}"` : ''}/>`;
    return s;
}
function lines(segs, colour, width, off = [0, 0], opacity = 1) {
    let d = '';
    for (const [a, b] of segs) d += `M${f(a.x + off[0])} ${f(a.y + off[1])}L${f(b.x + off[0])} ${f(b.y + off[1])}`;
    return d ? `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round"${opacity < 1 ? ` stroke-opacity="${opacity}"` : ''}/>` : '';
}
const polyD = (cells, off = [0, 0]) => cells.map(c => 'M' + c.map(p => `${f(p.x + off[0])} ${f(p.y + off[1])}`).join('L') + 'Z').join('');
const facets = (cells, colour, off = [0, 0]) => (cells.length ? `<path d="${polyD(cells, off)}" fill="${colour}"/>` : '');
const circleD = (x, y, rr) => `M${f(x - rr)} ${f(y)}a${f(rr)} ${f(rr)} 0 1 0 ${f(2 * rr)} 0a${f(rr)} ${f(rr)} 0 1 0 ${f(-2 * rr)} 0Z`;
/** Two plates printed one over the other: cyan, blue, and the deep tone where the blue shapes cover the cyan ones. */
const overprint = (id, cyanD, blueD) => (blueD ? `<defs><clipPath id="${id}"><path d="${blueD}"/></clipPath></defs><path d="${cyanD}" fill="${C.cyan}"/><path d="${blueD}" fill="${C.blue}"/><path d="${cyanD}" fill="${C.deep}" clip-path="url(#${id})"/>` : '');

/** A halftone screen turned by `deg`: dot radius from `size(x, y)`. */
function screen(pitch, deg, size) {
    const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), out = [];
    for (let i = -90; i <= 90; i++)
        for (let j = -90; j <= 90; j++) {
            const x = CX + (i * ca - j * sa) * pitch, y = CY + (i * sa + j * ca) * pitch;
            if (!inFrame(x, y, 4)) continue;
            const rr = size(x, y);
            if (rr > 0.3) out.push({ x, y, r: rr });
        }
    return out;
}
const inside = (c, x, y) => {
    let sign = 0;
    for (let i = 0; i < c.length; i++) {
        const a = c[i], b = c[(i + 1) % c.length], z = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
        if (z !== 0) {
            if (sign && Math.sign(z) !== sign) return false;
            sign = Math.sign(z);
        }
    }
    return true;
};
/** The dots of a screen that fall inside any of the cells. */
function halftone(cells, pitch, deg, rr) {
    if (!cells.length) return [];
    const bb = cells.map(c => [Math.min(...c.map(p => p.x)), Math.min(...c.map(p => p.y)), Math.max(...c.map(p => p.x)), Math.max(...c.map(p => p.y))]);
    return screen(pitch, deg, () => rr).filter(d => cells.some((c, k) => d.x >= bb[k][0] && d.x <= bb[k][2] && d.y >= bb[k][1] && d.y <= bb[k][3] && inside(c, d.x, d.y)));
}

/** A jittered triangular lattice turned by `deg` about the centre: the cells `keep` lets stay, their edges and nodes. */
function lattice(P, jit, deg, keep) {
    const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), rowH = P * 0.866, n = Math.ceil(420 / P) + 2, grid = [];
    for (let i = -n; i <= n; i++) {
        const row = [];
        for (let j = -n; j <= n; j++) {
            const u = (j + (i & 1 ? 0.5 : 0)) * P + (r() - 0.5) * 2 * jit * P, v = i * rowH + (r() - 0.5) * 2 * jit * P;
            row.push({ x: CX + u * ca - v * sa, y: CY + u * sa + v * ca, k: `${i},${j}` });
        }
        grid.push(row);
    }
    const at = (i, j) => grid[i + n]?.[j + n];
    const cells = [];
    for (let i = -n; i < n; i++)
        for (let j = -n; j < n; j++) {
            const o = i & 1 ? 1 : 0, p = at(i, j), dl = at(i + 1, j - 1 + o), dr = at(i + 1, j + o), right = at(i, j + 1);
            for (const c of [[p, dl, dr], [p, dr, right]]) {
                if (c.some(q => !q) || !c.some(q => inFrame(q.x, q.y, 2))) continue;
                const m = { x: (c[0].x + c[1].x + c[2].x) / 3, y: (c[0].y + c[1].y + c[2].y) / 3 };
                if (keep(m)) cells.push(Object.assign(c, { m }));
            }
        }
    // A cell that shares at most one edge with the rest stands out of the lattice as a spike (a chevron, or a fork
    // where it meets a line): inside the frame, such cells are left out.
    const key = (p, q) => (p.k < q.k ? p.k + '|' + q.k : q.k + '|' + p.k);
    const uses = new Map();
    for (const c of cells) for (let i = 0; i < 3; i++) uses.set(key(c[i], c[(i + 1) % 3]), (uses.get(key(c[i], c[(i + 1) % 3])) ?? 0) + 1);
    const lone = c => c.every(q => inFrame(q.x, q.y, -10)) && [0, 1, 2].filter(i => uses.get(key(c[i], c[(i + 1) % 3])) > 1).length <= 1;
    cells.splice(0, cells.length, ...cells.filter(c => !lone(c)));
    const edges = new Map(), nodes = new Map();
    for (const c of cells)
        for (let i = 0; i < 3; i++) {
            const p = c[i], q = c[(i + 1) % 3];
            edges.set(p.k < q.k ? p.k + '|' + q.k : q.k + '|' + p.k, [p, q]);
            nodes.set(p.k, p);
        }
    return { cells, edges: [...edges.values()], nodes: [...nodes.values()] };
}

/* ---- the composition ---- */
/** Signed distance from the lattice band's axis (top left to bottom right, through the centre): positive towards the top right. */
const band = (x, y) => ((x - CX) * 1.1 - (y - CY)) / 1.487;
/** The back plane's cyan dots: a full field in the top right; in the bottom left a lighter one, a step smaller. */
const field = (x, y) => (band(x, y) > 0 ? 3.3 * clamp((band(x, y) - 128) / 165) : 1.8 * clamp((-band(x, y) - 128) / 165));
/** A coarser blue screen over the far top right corner only. */
const field2 = (x, y) => 1.9 * clamp((band(x, y) - 195) / 85);

/* ---- paper: ivory, stippled; the back plane's halftone fields printed on it ---- */
{
    let s = `<rect x="0" y="0" width="${W}" height="${H}" fill="${C.paper}"/>` + grain(800, C.speck, 0.2, [0.5, 1.2]) + grain(250, '#FFFFFF', 0.7, [0.6, 1.3]);
    s += dots(screen(6.2, 30, field), C.cyan, REG, 0.8) + dots(screen(8.4, 62, field2), C.blue, [0, 0], 0.9);
    svg('paper', [0, 0, W, H], s);
}

/* ---- ring: the one thin warm ring; it lies under the lattice ---- */
svg('ring', [CX - 101, CY - 101, 202, 202], `<circle cx="${CX}" cy="${CY}" r="100" fill="none" stroke="${C.warm}" stroke-width="1.1"/>`);

/* ---- mid: the lattice. Blue lines with their cyan twin off register; halftone nodes; a few facets already inked.
   The clearing round the hero is round and ragged: each cell decides for itself. ---- */
const mesh = lattice(40, 0.12, -14, m => dist(m.x, m.y) > 95 + r() * 12 && Math.abs(band(m.x, m.y)) < 168 + r() * 24 && r() > 0.035);
for (const p of mesh.nodes) p.r = 1.2 + 2.6 * clamp(dist(p.x, p.y) / 280) * (0.5 + r() * 0.7);
/**
 * The facets printed solid so far, and those printed with both plates. Solid facets never touch (two of them tip to
 * tip are a figure of their own), and the dark ones stand well apart.
 */
const solid = [], both = [];
const apart = (list, c, d) => list.every(o => Math.hypot(o.x - c.m.x, o.y - c.m.y) > d);
/**
 * The facet nearest to a place. A dark facet is a figure of its own, so for one of those the facet must also be
 * turned neither tip nor side to the centre (such tips round the hero read as rays): its nearest corner lies about
 * 30 degrees off the line to the centre. The nearest facet so turned, within reach of the place.
 */
function near(cells, [x, y], turned) {
    const offTurn = c => {
        const toCentre = Math.atan2(CY - c.m.y, CX - c.m.x);
        const off = Math.min(...c.map(p => Math.abs(((Math.atan2(p.y - c.m.y, p.x - c.m.x) - toCentre + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)));
        return Math.abs(off - Math.PI / 6);
    };
    // Two facets side by side are turned the same way to the centre, so a facet turned right is looked for a little
    // further out (the way a facet is turned changes with its direction from the centre).
    const d = c => Math.hypot(c.m.x - x, c.m.y - y);
    const c = (turned ? cells.filter(c => d(c) < 48 && offTurn(c) < 0.2) : cells.filter(c => d(c) < 30)).sort((a, b) => d(a) - d(b))[0];
    if (!c) throw new Error(`no facet near ${x},${y}`);
    return c;
}
/**
 * Ink for some of the facets (`share` of them), a few of each kind: flat cyan, cyan screens of three dot sizes,
 * a blue screen, and both plates flat, which gives the deep tone with a cyan and a blue edge. The facets asked for
 * by place (`placed`: [x, y, 'deep' | 'flat']) take theirs first; `chance` says whether any others may print deep.
 */
function ink(id, cells, share, placed = [], chance = true) {
    const asked = { deep: [], flat: [] };
    for (const [x, y, k] of placed) {
        const c = near(cells.filter(c => !asked.deep.includes(c) && !asked.flat.includes(c)), [x, y], k === 'deep');
        asked[k].push(c);
        solid.push(c.m);
        if (k === 'deep') both.push(c.m);
    }
    cells = cells.filter(c => !asked.deep.includes(c) && !asked.flat.includes(c));
    const kind = cells.map(() => r());
    const pick = (lo, hi) => cells.filter((c, i) => kind[i] >= lo * share && kind[i] < hi * share);
    const over = chance ? pick(0.86, 1).filter(c => apart(both, c, 84) && apart(solid, c, 50) && both.push(c.m) && solid.push(c.m)) : [];
    const flat = pick(0, 0.32).filter(c => apart(solid, c, 50) && solid.push(c.m)), fine = pick(0.32, 0.48), coarse = pick(0.48, 0.62), mid = pick(0.62, 0.72), blue = pick(0.72, 0.86);
    flat.push(...asked.flat);
    over.push(...asked.deep);
    let s = facets(flat, C.cyan, REG) + dots(halftone(fine, 3.3, 30, 0.95), C.cyan, REG) + dots(halftone(coarse, 6.6, 30, 2.1), C.cyan, REG) + dots(halftone(mid, 4.6, 15, 1.3), C.cyan, REG);
    s += dots(halftone(blue, 4.6, 62, 1.15), C.blue) + overprint(id, polyD(over, OREG), polyD(over));
    const used = [...flat, ...fine, ...coarse, ...mid, ...blue, ...over];
    return { s, n: used.length, used };
}
/**
 * Facets inked by place. Closed: one deep facet below right of the hero and one flat cyan one above left, so the ink
 * is not all on one side. Open: two more deep ones, on the side the point came from and where a phone keeps the
 * picture in view; no others are printed deep, so the dark facets never stand in a ring round the hero.
 */
const PLACED_CLOSED = [[262, 318, 'deep'], [100, 112, 'flat']], DEEP_OPEN = [[214, 78, 'deep'], [306, 206, 'deep']];
const first = ink('o0', mesh.cells.filter(c => dist(c.m.x, c.m.y) > 125), 0.09, PLACED_CLOSED);
svg('mid', [0, 0, W, H], first.s + lines(mesh.edges, C.cyan, 1, REG, 0.8) + dots(mesh.nodes, C.cyan, REG, 0.8) + lines(mesh.edges, C.blue, 1) + dots(mesh.nodes, C.blue));

/* ---- lit: the ink that arrives in three passes from the centre outwards. It favours the upper part of the picture
   (the part a gift's page keeps in view once open) and leaves the lower third quiet; with the first facets, never
   more than a third of the lattice ---- */
{
    const zones = [[0, 150], [150, 222], [222, 999]];
    let lit = first.n;
    zones.forEach(([lo, hi], i) => {
        const all = mesh.cells.filter(c => dist(c.m.x, c.m.y) >= lo && dist(c.m.x, c.m.y) < hi);
        const z = all.filter(c => r() < (c.m.y > 305 ? 0.3 : c.m.y > 255 ? 0.65 : 1));
        const deep = DEEP_OPEN.filter(([x, y]) => dist(x, y) >= lo && dist(x, y) < hi);
        // A facet asked for by place takes ink even where the lower part is thinned out.
        for (const at of deep) {
            const c = near(all, at, true);
            if (!z.includes(c)) z.push(c);
        }
        const k = ink(`o${i + 1}`, z, 0.27, deep, false);
        lit += k.n;
        // The layer's box: the inked facets, the cyan plate's offset and a dot's reach, inside the canvas.
        const xs = k.used.flat().map(p => p.x), ys = k.used.flat().map(p => p.y);
        const x0 = Math.max(0, Math.floor(Math.min(...xs) - 3)), y0 = Math.max(0, Math.floor(Math.min(...ys) - 3));
        const x1 = Math.min(W, Math.ceil(Math.max(...xs) + OREG[0] + 3)), y1 = Math.min(H, Math.ceil(Math.max(...ys) + OREG[1] + 3));
        svg(`lit${i + 1}`, [x0, y0, x1 - x0, y1 - y0], k.s);
    });
    if (lit * 3 > mesh.cells.length) throw new Error(`too many facets take ink: ${lit} of ${mesh.cells.length}`);
    console.log(`facets inked when open: ${lit} of ${mesh.cells.length}`);
}

/* ---- front: oversize struts and nodes, cropped by the frame. Every strut is one straight line that runs THROUGH
   its nodes and on out of the frame (nothing forks); its weight steps down at each node. Both plates print it,
   so it is deep, with a cyan edge on one side and a blue one on the other ---- */
{
    /** A straight strut from `a` to `b` through `nodes` ([distance along it 0..1, radius]); `w` is its width on each stretch. */
    const strut = (a, b, nodes, w) => {
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l / 2, ny = (b[0] - a[0]) / l / 2;
        const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const stops = [0, ...nodes.map(n => n[0]), 1];
        let d = '';
        w.forEach((wd, i) => {
            const p = at(stops[i]), q = at(stops[i + 1]);
            d += `M${f(p[0] + nx * wd)} ${f(p[1] + ny * wd)}L${f(q[0] + nx * wd)} ${f(q[1] + ny * wd)}L${f(q[0] - nx * wd)} ${f(q[1] - ny * wd)}L${f(p[0] - nx * wd)} ${f(p[1] - ny * wd)}Z`;
        });
        for (const [t, rr] of nodes) d += circleD(...at(t), rr);
        return d;
    };
    const plate = ([ox, oy]) =>
        // top left: a heavy strut through two nodes, and a lighter one beside it through one
        strut([-24 + ox, 196 + oy], [150 + ox, -26 + oy], [[0.24, 13], [0.735, 8]], [7.5, 5.5, 4]) +
        strut([-24 + ox, 92 + oy], [78 + ox, -26 + oy], [[0.745, 6.5]], [4.5, 4]) +
        // bottom right: the same, the other way up, at other distances
        strut([384 + ox, 262 + oy], [176 + ox, 478 + oy], [[0.26, 8], [0.635, 15]], [4, 6, 8]) +
        strut([384 + ox, 372 + oy], [300 + ox, 478 + oy], [[0.62, 7]], [4.5, 4]);
    svg('front', [0, 0, W, H], overprint('f', plate(FREG), plate([0, 0])));
}

/* ---- halo: a cyan halftone ring that comes up round the clear paper as the mark opens; mid-tone where it is nearest ---- */
{
    const halo = screen(5.4, 30, (x, y) => { const d = dist(x, y); return d < 80 || d > 140 ? 0 : 2.5 * clamp(1 - (d - 92) / 48) * clamp((d - 78) / 6); });
    svg('halo', [CX - 142, CY - 142, 284, 284], dots(halo, C.cyan, REG));
}

/* ---- the warm ink: the track the point leaves, the small node that stays on it, and the point ---- */
svg('track', [CX, PT[1], PT[0] - CX, CY - PT[1]], `<path d="M${PT[0]} ${PT[1]}L${CX} ${CY}" fill="none" stroke="${C.warm}" stroke-width="2"/>`);
svg('rest', [REST[0] - 10, REST[1] - 10, 20, 20], `<circle cx="${REST[0]}" cy="${REST[1]}" r="9.4" fill="${C.paper}"/><circle cx="${REST[0]}" cy="${REST[1]}" r="6" fill="${C.warm}"/>`);
// The point waits on a patch of clear paper, so it reads on the dot field; the patch is a layer of its own and goes as the point leaves.
svg('bed', [PT[0] - 16, PT[1] - 16, 32, 32], `<circle cx="${PT[0]}" cy="${PT[1]}" r="15.5" fill="${C.paper}"/>`);
svg('point', [PT[0] - 11, PT[1] - 11, 22, 22], `<circle cx="${PT[0]}" cy="${PT[1]}" r="10" fill="${C.warm}"/>`);

/* ---- the hero. Closed: a navy disc (both plates, so a hair of cyan at its rim) carrying the official mark in white.
   Opening: the blue plate lifts first, leaving a cyan disc; then the cyan lifts too, leaving clear paper.
   Open: clear paper carrying the official mark in its blue gradient. Path and gradient are copied exactly ---- */
const GRAD = '<linearGradient id="ecash-blue" x1="40.73" y1="-42.34" x2="163.57" y2="245.29" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#273498"/><stop offset="0.53" stop-color="#0074c2"/><stop offset="1" stop-color="#00abe7"/></linearGradient>';
const MARK_D = 'M58.19,86.51c15.68-9.09,31.51-18.17,47.19-27.26a15,15,0,0,1,15.25,0l23.3,13.34a2.06,2.06,0,0,1,0,3.52l-57,32.83a4.68,4.68,0,0,0-2.34,4.1V140.6a4.45,4.45,0,0,0,2.34,4l23.9,13.78a4.23,4.23,0,0,0,4.54,0l98.49-56.72c16.71-9.68,16.71-37.52,0-47.2l-88.52-51a23.66,23.66,0,0,0-24.48,0l-88.53,51A24.2,24.2,0,0,0,0,75.67c0,34.15.15,68.15,0,102.15a24.22,24.22,0,0,0,12.31,21.26l88.53,51.15a24.4,24.4,0,0,0,24.48,0l88.52-51.15A23.92,23.92,0,0,0,226,177.82V133.41l-105.38,61a15,15,0,0,1-15.25,0l-47-27.27a14.91,14.91,0,0,1-7.62-13.19V99.56a15,15,0,0,1,7.48-13Z';
/** The mark, `w` wide, centred on the focus. */
function mark(name, w, white) {
    const s = w / 226.37, h = 253.53 * s;
    const box = [Math.round((CX - w / 2) * 100) / 100, Math.round((CY - h / 2) * 100) / 100, w, Math.round(h * 100) / 100];
    svg(name, box, `${white ? '' : `<defs>${GRAD}</defs>`}<path fill-rule="evenodd" fill="${white ? '#FFFFFF' : 'url(#ecash-blue)'}" transform="translate(${box[0]} ${box[1]}) scale(${Math.round(s * 1e5) / 1e5})" d="${MARK_D}"/>`);
}
svg('navy', [CX - 71, CY - 71, 145, 144], `<circle cx="${CX + REG[0]}" cy="${CY + REG[1]}" r="70" fill="${C.cyan}"/><circle cx="${CX}" cy="${CY}" r="70" fill="${C.deep}"/>`);
// A hair wider than the navy disc, so no dark edge of it is left round the cyan.
svg('cyan', [CX - 71, CY - 71, 142, 142], `<circle cx="${CX}" cy="${CY}" r="71" fill="${C.cyan}"/>`);
mark('white', 86, true);
svg('disc', [CX - 88, CY - 88, 176, 176], `<circle cx="${CX}" cy="${CY}" r="88" fill="${C.paper}"/>`);
mark('mark', 108, false);

console.log(JSON.stringify(boxes));
